// Native half of tools/sculpt/sculpt.py: lays every hair of the coat on the UV atlas as a height field, plus padding helpers.
#include <cstdint>
#include <cstdlib>
#include <cmath>
#include <vector>
#include <unordered_map>
#include <algorithm>
#include <cstring>
using namespace std; typedef float f;
struct Rng{uint64_t s;f operator()(){s^=s<<13;s^=s>>7;s^=s<<17;return (s>>40)*(1.f/16777216.f);} };
static inline f dot(const f*a,const f*b){return a[0]*b[0]+a[1]*b[1]+a[2]*b[2];}
extern "C" {
// triangles -> per texel position, normal, triangle id
void raster(int S,int nt,const f*uv,const f*P,const f*N,f*oP,f*oN,int*id){
  for(int t=0;t<nt;t++){ const f*u=uv+t*6; f x[3],y[3]; for(int k=0;k<3;k++){x[k]=u[k*2]*S-.5f;y[k]=u[k*2+1]*S-.5f;} f D=(x[1]-x[0])*(y[2]-y[0])-(x[2]-x[0])*(y[1]-y[0]); if(fabsf(D)<1e-9f)continue;
    int x0=max(0,(int)ceilf(min({x[0],x[1],x[2]})-.02f)),x1=min(S-1,(int)floorf(max({x[0],x[1],x[2]})+.02f)),y0=max(0,(int)ceilf(min({y[0],y[1],y[2]})-.02f)),y1=min(S-1,(int)floorf(max({y[0],y[1],y[2]})+.02f));
    for(int j=y0;j<=y1;j++)for(int i=x0;i<=x1;i++){ f b1=((i-x[0])*(y[2]-y[0])-(x[2]-x[0])*(j-y[0]))/D,b2=((x[1]-x[0])*(j-y[0])-(i-x[0])*(y[1]-y[0]))/D,b0=1-b1-b2; if(b0<-1e-3f||b1<-1e-3f||b2<-1e-3f)continue; size_t o=(size_t)j*S+i; id[o]=t; for(int c=0;c<3;c++){oP[o*3+c]=b0*P[t*9+c]+b1*P[t*9+3+c]+b2*P[t*9+6+c];oN[o*3+c]=b0*N[t*9+c]+b1*N[t*9+3+c]+b2*N[t*9+6+c];} f l=1/sqrtf(dot(oN+o*3,oN+o*3)+1e-20f); for(int c=0;c<3;c++)oN[o*3+c]*=l; } } }
// grow valid texels outward n times, averaging valid neighbours. C channels.
void dilate(int S,int C,f*A,uint8_t*m,int n){ vector<uint8_t> q(m,m+(size_t)S*S); vector<size_t> fr; for(int it=0;it<n;it++){ fr.clear(); for(int y=0;y<S;y++)for(int x=0;x<S;x++){size_t o=(size_t)y*S+x; if(m[o])continue; f s[8]={0};int k=0; for(int b=-1;b<=1;b++)for(int a=-1;a<=1;a++){int X=x+a,Y=y+b;if(X<0||Y<0||X>=S||Y>=S)continue;size_t p=(size_t)Y*S+X;if(!m[p])continue;k++;for(int c=0;c<C;c++)s[c]+=A[p*C+c];} if(k){for(int c=0;c<C;c++)A[o*C+c]=s[c]/k;q[o]=1;fr.push_back(o);} } for(size_t o:fr)m[o]=q[o]; if(fr.empty())break; } }
// The coat. Clumps ("locks") of hairs, each walked over the skin along the flow and across chart borders.
// fl = flow direction (unit, tangent), len = hair length (m, 0 = bare), nz = 2 low-frequency noises (curl, tone). Out: H height above skin (m), T tone, R = root texel of the visible hair, K position along the hair.
long strands(int S,const int*id,const f*P,const f*N,int nt,const f*uv,const f*TP,const f*fl,const f*len,const f*nz,f clumpMM,int per,f density,f*H,f*T,int*R,f*K,uint64_t seed){
  Rng r{seed}; size_t SS=(size_t)S*S; vector<f> G(nt*6); // du,dv gradients (texels per metre) for each triangle
  vector<f> area(nt); for(int t=0;t<nt;t++){ f a[3],b[3]; for(int c=0;c<3;c++){a[c]=TP[t*9+3+c]-TP[t*9+c];b[c]=TP[t*9+6+c]-TP[t*9+c];} f g11=dot(a,a),g12=dot(a,b),g22=dot(b,b),D=g11*g22-g12*g12+1e-24f; const f*u=uv+t*6; f a0=(u[2]-u[0])*S,a1=(u[3]-u[1])*S,b0=(u[4]-u[0])*S,b1=(u[5]-u[1])*S; for(int c=0;c<3;c++){ f ga=(g22*a[c]-g12*b[c])/D,gb=(g11*b[c]-g12*a[c])/D; G[t*6+c]=a0*ga+b0*gb; G[t*6+3+c]=a1*ga+b1*gb; } area[t]=.5f*sqrtf(max(D,0.f)); }
  // border texels in a 3D hash, to hop between charts
  const f cell=.0011f; auto key=[&](f x,f y,f z){return ((int64_t)floorf(x/cell)+4096)*(1LL<<40)+((int64_t)floorf(y/cell)+4096)*(1LL<<20)+((int64_t)floorf(z/cell)+4096);}; unordered_map<int64_t,vector<int>> hs;
  for(int y=2;y<S-2;y++)for(int x=2;x<S-2;x++){size_t o=(size_t)y*S+x; if(id[o]<0)continue; if(id[o-2]<0||id[o+2]<0||id[o-2*S]<0||id[o+2*S]<0){const f*p=P+o*3; hs[key(p[0],p[1],p[2])].push_back((int)o);} }
  long cnt=0; f spacing=clumpMM*.001f; vector<f> cdf(nt); double acc=0; for(int t=0;t<nt;t++){acc+=area[t];cdf[t]=acc;} const f KMIN=.30f; long nc=(long)(acc/(spacing*spacing)*density/(KMIN*KMIN));
  for(long q=0;q<nc;q++){ int t=lower_bound(cdf.begin(),cdf.end(),(f)(acc*((q+r())/nc)))-cdf.begin(); if(t>=nt)t=nt-1; f a=r(),b=r(); if(a+b>1){a=1-a;b=1-b;} const f*u=uv+t*6; int cx=(int)((u[0]*(1-a-b)+u[2]*a+u[4]*b)*S),cy=(int)((u[1]*(1-a-b)+u[3]*a+u[5]*b)*S); if(cx<0||cy<0||cx>=S||cy>=S)continue; size_t co=(size_t)cy*S+cx; if(id[co]<0)continue; f L0=len[co]; if(L0<=.0003f)continue;
    f k=max(KMIN,min(1.f,L0/.0095f)); if(r()>KMIN*KMIN/(k*k))continue; f spr=spacing*.62f*k, tq=.45f+.55f*k, tone=1+(.80f+.40f*r()-1)*tq, lift=.7f+.6f*r(), bend=(r()-.5f)*.55f, wave=(r()-.5f)*.9f; int np=max(9,(int)(per*k*k*1.25f));
    for(int h=0;h<np;h++){ f g1=sqrtf(-2*logf(r()+1e-7f))*cosf(6.2831853f*r())*.55f, al=(r()*2-1)*spr*1.4f, c0=g1*spr; // root offset inside the lock
      f x=cx+.5f,y=cy+.5f; size_t o=co; { const f*F=fl+o*3,*n=N+o*3; f Bv[3]={n[1]*F[2]-n[2]*F[1],n[2]*F[0]-n[0]*F[2],n[0]*F[1]-n[1]*F[0]}; const f*g=&G[id[o]*6]; x+=al*dot(g,F)+c0*dot(g,Bv); y+=al*dot(g+3,F)+c0*dot(g+3,Bv); } int X=(int)x,Y=(int)y; if(X<1||Y<1||X>=S-2||Y>=S-2)continue; o=(size_t)Y*S+X; if(id[o]<0)continue; f L=len[o]; if(L<=.0003f)continue; L*=.75f+.45f*r(); int root=(int)o; f ht=.55f+.9f*r(), tn=tone*(.86f+.28f*r()), wob=(r()-.5f)*.35f; cnt++;
      f s=0; int guard=0; while(s<1&&guard++<400){ const f*F=fl+o*3,*n=N+o*3; const f*g=&G[id[o]*6]; f Bv[3]={n[1]*F[2]-n[2]*F[1],n[2]*F[0]-n[0]*F[2],n[0]*F[1]-n[1]*F[0]};
          f lat=(-c0*1.05f*powf(s,.6f)/max(L,.002f)+bend*(1-1.2f*s)+wave*sinf(s*5.f+tone*20)*.25f+wob+nz[o*2]*.55f); f d[3]; for(int c=0;c<3;c++)d[c]=F[c]+Bv[c]*lat; f dl=1/sqrtf(dot(d,d)); f du=dot(g,d)*dl,dv=dot(g+3,d)*dl,sp=sqrtf(du*du+dv*dv)+1e-9f; f st=.7f/sp; // 0.7 texel
          f z=L*(.030f+lift*ht*.095f*sinf(min(1.f,s*1.12f)*2.75f)); f w=.95f*(1-.75f*s*s); int ix=(int)floorf(x-.5f),iy=(int)floorf(y-.5f);
          for(int b2=0;b2<2;b2++)for(int a2=0;a2<2;a2++){ int qx=ix+a2,qy=iy+b2; if(qx<0||qy<0||qx>=S||qy>=S)continue; size_t p=(size_t)qy*S+qx; if(id[p]<0)continue; f dx=qx+.5f-x,dy=qy+.5f-y,perp=fabsf(dx*dv-dy*du)/sp; f cv=1-perp/(w+.05f); if(cv<=0)continue; f v=z*(.72f+.28f*sqrtf(cv))-(cv<.35f?.00012f*(1-cv/.35f):0); if(v>H[p]){H[p]=v;T[p]=tn*(.78f+.42f*s)*(.9f+.1f*cv);R[p]=root;K[p]=s;} }
          x+=du*st;y+=dv*st;s+=st/L; int X=(int)x,Y=(int)y; bool out=(X<1||Y<1||X>=S-2||Y>=S-2); size_t no=out?0:(size_t)Y*S+X; if(out||id[no]<0){ // hop to the neighbouring chart
            const f*p0=P+o*3; f q3[3]; for(int c=0;c<3;c++)q3[c]=p0[c]+d[c]*dl*st*1.5f; if(q3[0]<0)break; int best=-1; f bd=1e9f; for(int i=-1;i<=1;i++)for(int j=-1;j<=1;j++)for(int l=-1;l<=1;l++){auto it=hs.find(key(q3[0]+i*cell,q3[1]+j*cell,q3[2]+l*cell)); if(it==hs.end())continue; for(int e:it->second){ const f*pe=P+(size_t)e*3; f d2=0;for(int c=0;c<3;c++)d2+=(pe[c]-q3[c])*(pe[c]-q3[c]); int ex=e%S,ey=e/S; if(abs(ex-(int)x)+abs(ey-(int)y)<8)continue; if(dot(N+(size_t)e*3,N+o*3)<.3f)continue; if(d2<bd){bd=d2;best=e;} } } if(best<0||bd>1.2e-6f)break; o=best; x=best%S+.5f; y=best/S+.5f; continue; }
          o=no; if(len[o]<=.00005f&&s<.9f){s+=.25f;} } } }
  return cnt; }
}
