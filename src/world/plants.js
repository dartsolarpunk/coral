// Plants runtime: placement, tree and limb springs + colliders, leaf-spray LOD selection, wind and touch shaders, falling leaves.
// Wood: every tree is ONE watertight mesh (treegen.js). It bends as a whole (trunk spring) and limb by limb (one spring per first- and
// second-order limb); vertices, leaf sprays, colliders and perches all go through the same formula, on the GPU and on the CPU.
// Leaves: sprays of ~38 little leaf meshes. Spray, limb and tree data live in float textures; each frame the CPU picks a level of
// detail per group of sprays and writes one float per visible instance. That is the whole draw list.
import * as THREE from 'three';
import { clamp, lerp, smoothstep, rng, noise2 } from '../core/util.js';
import { patch, NOISE } from '../core/shaderlib.js';
import { RELIEF, reliefUniform, reliefDefines } from '../core/relief.js';
import { foliageTexture, barkTextures, foliageKinds } from './trees.js';
import { loadTrees, NO } from './treegen.js';
import { registerLimbs, climbable, climbTop } from './limbs.js';
import { createLantern } from './treegen-lantern.js';
import { createGrass } from './grass.js';
import { createFlora } from './flora/flora.js';
import { leafTextures } from './flora/leaftex.js';
import { HOME, CANS, RAT, BIRD_SPOTS } from '../story/data.js';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const TREE_W = 512, TREE_H = 9, CLU_W = 1024, LIMB_W = 64, DIST_W = 128; // data texture widths
const NB = 6;                            // spheres that stand for the panther's body

// ---- the trunk bend, once in JS and once in GLSL. p' = p + B h^2, tilted so branches rotate with the trunk. B = tip offset in metres.
function bendPoint(p, bx, by, bz, H, Bx, Bz) { const y = Math.max(0, p.y - by), h = Math.min(y / H, 1.25), dx = Bx * h * h, dz = Bz * h * h, k = (2 * h) / H, ox = p.x - bx, oz = p.z - bz; p.x += dx; p.z += dz; p.y -= k * (Bx * ox + Bz * oz) + ((Bx * Bx + Bz * Bz) * 0.6667 * h * h * h) / H; return p; }
const SWAY = /* glsl */`
uniform highp sampler2D uTreeTex,uLimbTex; uniform float uTime;
vec4 treeRow(int i,int k){ return texelFetch(uTreeTex,ivec2(i,k),0); }
vec4 limbRow(int i){ return texelFetch(uLimbTex,ivec2(i%${LIMB_W},i/${LIMB_W}),0); }             // xyz = how far the limb's tip is out of place (m), w = agitation
vec3 treeBend(vec3 p, vec4 b, vec2 B){ float y=max(p.y-b.y,0.), h=min(y/b.w,1.25); vec2 d=B*h*h, o=p.xz-b.xz; return vec3(p.x+d.x, p.y-2.*h/b.w*dot(B,o)-dot(B,B)*.6667*h*h*h/b.w, p.z+d.y); }
`;
const FOLIAGE_VS = SWAY + /* glsl */`
uniform highp sampler2D uCluTex,uDistTex; uniform vec3 uPlayer; uniform vec4 uCat[${NB}]; uniform float uStrip,uDroop;
attribute float aInst; attribute vec3 aUv,aHinge; attribute vec4 aLeaf;
varying vec3 vFuv; varying vec4 vFtint; flat varying float vFade; flat varying float vLh; varying float vOcc; vec3 gP,gN;
vec4 cluRow(int i,int k){ int x=i*4+k; return texelFetch(uCluTex,ivec2(x%${CLU_W},x/${CLU_W}),0); }
vec3 qrot(vec4 q,vec3 v){ return v+2.*cross(q.xyz,cross(q.xyz,v)+q.w*v); }
void foliage(){
  float ai=abs(aInst); int id=int(ai)-1; float f=fract(ai)*1.0025; vFade=aInst>0.?f:-f-1e-4;
  vec4 c0=cluRow(id,0), q=cluRow(id,1), c2=cluRow(id,2), sw=cluRow(id,3); int ti=int(c2.x+.5);
  vec4 T0=treeRow(ti,0), T1=treeRow(ti,1), T2=treeRow(ti,2), T3=treeRow(ti,3), ds=texelFetch(uDistTex,ivec2(id%${DIST_W},id/${DIST_W}),0);
  vec4 L1=limbRow(int(sw.x+.5)), L2=limbRow(int(sw.y+.5)); vec2 W=T3.xy; float l=length(W), S=c0.w, fx=aLeaf.w;
  vec3 hb=c0.xyz+qrot(q,aHinge*S), dv=qrot(q,(position-aHinge)*S), n=qrot(q,normal), rest=hb+dv; float len=length(dv), ph=aLeaf.x*43.+float(id)*1.713, fr=fract(ph*1.37), agit=T0.z*.6+L1.w*sw.z+L2.w*sw.w+ds.w;
  // which leaves this level shows: they shrink into their twig one after the other instead of being dithered
  vLh=fract(ph*3.31+.137); float g=vFade>=0.?smoothstep(0.,.12,vFade*1.12-vLh):smoothstep(0.,.12,vLh*1.12-(-vFade)*1.12+.12);
  #ifdef CARDS
    g=1.;
  #endif
  if(fr<uStrip*T3.z&&len>0.) g=0.;                                                        // torn off by a storm
  // the leaf on its hinge: every one has its own weight, stiffness and beat. v = direction it is pushed to, in leaf lengths
  float mass=.7+.6*fract(ph*5.13), soft=.018/mass; vec3 v=vec3(W.x,-.25*l,W.y)*soft*(.6+fr);
  float beat=uTime*(4.2+5.*fr)/mass+ph, am=.035+min(l,16.)*.016+agit*.55; v+=n*sin(beat)*am+cross(n,vec3(0,1,0))*cos(beat*.83+ph)*am*.6; v.y-=(uDroop+T0.w)/mass*1.2;
  // the twig: leans with the wind, trembles, and carries the spring that the panther's body winds up
  vec2 st=W*c2.w*fx*S; hb.xz+=st; hb.y-=dot(st,st)*.22+uDroop*fx*c2.w*14.*S; float tw=(l*.0022+agit*.05)*fx*S; hb+=tw*vec3(sin(uTime*3.1+ph*.02+c0.x),1.3*sin(uTime*3.7+c0.z*2.),cos(uTime*2.7+c0.y*3.)); hb+=ds.xyz*fx;
  hb+=L1.xyz*sw.z+L2.xyz*sw.w; hb=treeBend(hb,T1,T0.xy);
  // touch: no leaf stays inside the cat
  #ifdef TOUCH
  vec3 pc=hb-uCat[1].xyz; if(dot(pc,pc)<7.) { for(int k=0;k<${NB};k++){ vec3 a=hb+dv*.55-uCat[k].xyz; float d=length(a)+1e-4, pen=uCat[k].w-d; if(pen>0.){ a/=d; hb+=a*pen*min(fx*1.4,.9); v+=a*pen/(len+.05)*1.6; } } }
  #endif
  dv=len>0.?normalize(dv+v*len)*len:dv;
  vOcc=0.;
  #ifdef STANDARD
  { vec3 a=hb-cameraPosition, d=uPlayer+vec3(0.,.6,0.)-cameraPosition; float L2d=dot(d,d), s=dot(a,d)/L2d; vOcc=smoothstep(1.3,.55,length(a)); if(L2d<81.&&s>0.&&s<.93) vOcc=max(vOcc,smoothstep(1.05,.4,length(a-d*s))*.95); } // leaves that hide the panther or touch the lens fold away
    #ifndef CARDS
      g*=1.-smoothstep(vLh*.7,vLh*.7+.3,vOcc);
    #endif
  #endif
  gP=hb+dv*g; vec4 T5=treeRow(ti,5),lq=vec4(0.); if(T5.w>.5){ lq=treeRow(ti,7); gP=qrot(lq,gP)+treeRow(ti,8).xyz; }   // cut off: rides on its fallen limb (laser/parts.js)
  vec3 cr=(rest-T2.xyz)/T2.w; float d=length(cr*vec3(1.,1.2,1.)); vec3 cn=normalize(cr*vec3(1.,1.3,1.)+vec3(0.,.22,0.));
  gN=normalize(n*.7+cn*.55); if(aLeaf.z>5.5&&aLeaf.z<6.5) { gN=n; d=2.; } if(T5.w>.5) gN=qrot(lq,gN); float ao=mix(.52,1.,smoothstep(.1,.9,d+cr.y*.4))*aUv.z;
  float ly=aLeaf.z<.5?c2.z:aLeaf.z<3.5&&aLeaf.z>2.5?3.+c2.z:aLeaf.z; vFuv=vec3(aUv.xy,ly); vFtint=vec4(c2.y,ao,fract(ph*2.17),T3.w);
}
`;
const IGN = `float ign(vec2 p){ return fract(52.9829189*fract(dot(p,vec2(.06711056,.00583715)))); }`;
const FOLIAGE_FS = /* glsl */`
uniform mediump sampler2DArray uFol; uniform float uFolS,uCold,uHeat; float gLeafHot; varying vec3 vFuv; varying vec4 vFtint; flat varying float vFade; flat varying float vLh; varying float vOcc;
${IGN}
#ifdef CARDS
vec4 folTex(){ if(vOcc>.4&&ign(gl_FragCoord.xy+7.)*.16+.42<vOcc) discard; /* a clean cut: a wide band of dots looks like holes on a coarse picture */ float d=vLh*.78+ign(gl_FragCoord.xy)*.22; if(vFade>=0.?d>vFade:d<-vFade) discard; vec4 t=texture(uFol,vFuv); vec2 q=fwidth(vFuv.xy)*uFolS; t.a*=1.+.2*max(0.,log2(max(max(q.x,q.y),1e-3))); if(t.a<.46) discard; return t; }
#else
vec4 folTex(){ return texture(uFol,vFuv); }
#endif
`;
const BARK_VS = SWAY + /* glsl */`
attribute vec4 aMapA,aMapB,aWood,aIds; varying vec4 vMa,vMb,vWood; flat varying vec2 vBid; varying vec3 vBw;
#ifndef USE_BATCHING
attribute float aTi;                                                                                                                                   // a tree the laser has cut: its own mesh in world space (laser/parts.js)
#endif
void wood(inout vec3 p,mat4 bm){
  #ifdef USE_BATCHING
  int ii=int(getIndirectIndex(gl_DrawID)+.5);
  #else
  int ii=int(aTi+.5)*2;
  #endif
  int ti=ii/2; vec4 T0=treeRow(ti,0), T1=treeRow(ti,1), T3=treeRow(ti,3), T4=treeRow(ti,4), T5=treeRow(ti,5); float s=T5.y;
  p=(bm*vec4(p,1.)).xyz; vBw=p; vec2 o=p.xz-T1.xz; if(T1.w>1e6) vBw+=T4.xyz;                                        // loose wood keeps the pattern of the place where it grew
  #ifdef USE_BATCHING
  p.y+=dot(o,T4.xy)*(1.-smoothstep(.35,2.,(p.y-T1.y)/T4.z));
  #endif
                                         // roots lie on the slope
  if(aIds.y<254.5){ int b=int(T5.x+.5); p+=limbRow(b+int(aIds.y+.5)).xyz*aWood.z*1.5; if(aIds.z<254.5) p+=limbRow(b+int(aIds.z+.5)).xyz*aWood.w*1.5; }
  p=treeBend(p,T1,T0.xy); vMa=vec4(aMapA.xyz*.001*s,aMapA.w/255.); vMb=vec4(aMapB.xyz*.001*s,T3.w); { float ch=mod(T4.w,2.); vWood=vec4(aWood.xy,T1.w>1e6?ch:clamp(ch*1.7-.7*clamp((p.y-T1.y)/T1.w,0.,1.),0.,1.),floor(T4.w*.5)/15.); } vBid=vec2(aIds.x,(ii&1)==0?T5.z:-T5.z-1e-4); }
`;
const BARK_FS = /* glsl */`
uniform mediump sampler2DArray uBarkC,uBarkN; varying vec4 vMa,vMb,vWood; flat varying vec2 vBid; varying vec3 vBw; vec2 gDh; float gMoss,gRough; vec3 gEmit; uniform float uTime;
${IGN}
${RELIEF}
/** One look-up that never repeats: slow noise cuts the bark into patches, each patch reads another part of the tile, and where two meet the higher ridge wins. */
void tap(vec2 u,vec2 dx,vec2 dy,float L,float w,inout vec4 c,inout vec4 n,inout vec2 dh){
  float q=vnoise(u*vec2(.75,.5)+vMb.w*37.)*9.+vMb.w*11., i=floor(q), f=q-i; vec2 o=fract(vec2(.618,.7549)*i+.13); vec4 a=textureGrad(uBarkC,vec3(u+o,L),dx,dy), b=textureGrad(uBarkN,vec3(u+o,L),dx,dy);
  if(f>.62){ o=fract(vec2(.618,.7549)*(i+1.)+.13); vec4 a2=textureGrad(uBarkC,vec3(u+o,L),dx,dy), b2=textureGrad(uBarkN,vec3(u+o,L),dx,dy); f=(f-.62)/.38; f=smoothstep(.2,.8,f+(b2.z-b.z)*.5*f*(1.-f)*4.); a=mix(a,a2,f); b=mix(b,b2,f); }
  c+=a*w; n+=b*w; vec2 s=b.xy*2.-1.; dh+=vec2(dot(s,dx),dot(s,dy))*w; }
/** Depth of the bark: the ridges are walked along the view ray and shade each other (core/relief.js). Works on the strongest flat projection: u on it, ux and uy = its steps on the screen, sure = how alone it is there.
 *  Returns how far the surface seen has slid, in screen steps, so that every projection can slide along. */
vec2 bU,bD; vec3 bUV; float bLod,bDep,bSh=1.,bCav=1.;
#ifndef FAR
float barkH(vec2 u){ return (textureLod(uBarkN,vec3(u,bUV.z),bLod).z-.62)*bDep; }
#define BARKH(e) barkH(bU+bD*(e))
vec2 barkRelief(vec2 u,vec2 ux,vec2 uy,float L,float dep,float sure,vec3 view,vec3 N,vec3 sun){
  float cd=length(view); vec2 slid=vec2(0.); if(cd>uRelief.y) return slid; vec3 V=-view/cd,px=dFdx(view),py=dFdy(view); float nv=dot(V,N);
  float p=vnoise(u*vec2(.75,.5)+vMb.w*37.)*9.+vMb.w*11.,i=floor(p),f=p-i; f=max(f-.62,0.)/.38; if(f>.5) i+=1.; bUV=vec3(0.,0.,L); u+=fract(vec2(.618,.7549)*i+.13);
  sure*=1.-.7*(1.-abs(f*2.-1.))*step(.001,f); bDep=dep*sure; if(bDep<.001) return slid; bLod=max(log2(sqrt(min(dot(ux,ux),dot(uy,uy)))*BRES)+.3,0.); float e=0.,near=smoothstep(uRelief.x,uRelief.x*.58,cd),full=bDep; bU=u;
#if POM > 0
  if(near>0.&&nv>.02){ vec2 s=reliefScreen(V/max(nv,.3),px,py,N); bD=s.x*ux+s.y*uy; bDep*=near*min(1.,.3+nv*1.4); float ln=length(bD)*bDep; if(ln<.4){ RELIEF_WALK(BARKH,.38*bDep,-.62*bDep,ln*BRES*exp2(-bLod)*.28,e) bU+=bD*e; slid=s*e; e*=full/max(bDep,1e-4); } bDep=full; }
  else
#endif
  e=BARKH(0.);
#if POM > 8
  if(near>.5&&nv<.36){ // the outline: a ray that only grazes the trunk gets through where a groove is deeper than the graze
    vec3 T=V-N*nv; float tl=length(T); if(tl>.1){ T/=tl; vec2 s=reliefScreen(T,px,py,N); float R=clamp(1./max(length(s.x*dFdx(N)+s.y*dFdy(N)),.3),.05,2.); if(barkH(u-(s.x*ux+s.y*uy)*R*nv)<-R*nv*nv*.5-.001) discard; } }
#endif
  bLod+=.5; float fd=smoothstep(uRelief.y,uRelief.y*.6,cd); { float h=e/bDep+.62,hb=textureLod(uBarkN,vec3(bU,L),max(bLod,1.)+3.5).z; bCav=mix(1.,clamp(1.+(h-hb)*1.3,.5,1.2),fd*sure); }
  float nl=dot(N,sun); if(nl>.02){ vec2 s=reliefScreen(sun/max(nl,.2),px,py,N); bD=s.x*ux+s.y*uy; float lk=reliefLooks(cd),rise=max(.38*bDep-e,.0005); if(length(bD)*rise<.4){ RELIEF_SUN(BARKH,e,lk>1.?rise:rise*.5,lk,bSh) bSh=mix(1.,bSh,fd); } }
  return slid; }
#endif
void barkColor(inout vec4 diffuse,vec3 view,vec3 N,vec3 sun){
  if(abs(vBid.y)<.999){ float d=ign(gl_FragCoord.xy); if(vBid.y>=0.?d>vBid.y:d<-vBid.y) discard; }                                                                 // cross-fade between levels of detail
  gEmit=vec3(0.); if(vBid.x>8.5){ // a face the laser left: toasted wood with its year rings, black at the edge, glowing for a moment. vMa.xy = place on it, vMa.w = 0 middle .. 1 rim, vMb.x = when
    vec2 q=vMa.xy; float R=length(q)+.012*vnoise(q*9.)+.02*vnoise(q*2.3+vMb.w*9.), w=fwidth(R)*70., ring=mix(.5+.5*sin(R*230.+vnoise(q*4.)*3.),.5,smoothstep(.8,2.4,w)), g=vnoise(q*vec2(140.,133.)), a=atan(q.y,q.x), ray=smoothstep(.75,1.,sin(a*37.+vnoise(q*7.)*5.)), scorch=clamp(.42+.5*vnoise(q*13.)-.25*vnoise(q*31.)+.55*smoothstep(.72,1.,vMa.w),0.,1.);
    vec3 k=mix(vec3(.33,.185,.085),vec3(.52,.33,.17),ring*.8+.2*g)*(1.-.2*ray); diffuse.rgb=mix(k,vec3(.022,.016,.012),scorch); gRough=mix(.7,.95,scorch); gMoss=0.; gDh=vec2(dFdx(ring),dFdy(ring))*.0012+vec2(dFdx(g),dFdy(g))*.0015; float t=max(uTime-vMb.x,0.), h=exp(-t*.55)*(.35+.9*vnoise(q*17.+t*.4))*smoothstep(.2,.9,scorch+.25*exp(-t)); gEmit=vec3(1.,.17,.015)*h*h*4.+vec3(1.,.5,.12)*pow(h,6.)*6.; return; }
  float L=vBid.x; vec4 c=vec4(0.),n=vec4(0.); vec2 dh=vec2(0.),e; float k=L<.5?1.05:L<1.5?.82:L<2.5?1.25:.8, hgt=L<.5?.030:L<1.5?.050:L<2.5?.016:.04; 

  if(L>2.5){ e=vMa.xz*k*4.3; vec3 g=abs(normalize(cross(dFdx(vBw),dFdy(vBw)))); g=pow(g,vec3(6.)); g/=g.x+g.y+g.z; tap(vBw.zy*k,dFdx(vBw.zy)*k,dFdy(vBw.zy)*k,3.,g.x,c,n,dh); tap(vBw.xz*k,dFdx(vBw.xz)*k,dFdy(vBw.xz)*k,3.,g.y,c,n,dh); tap(vBw.xy*k,dFdx(vBw.xy)*k,dFdy(vBw.xy)*k,3.,g.z,c,n,dh); }
  else { // bark on a straightened limb: flat projections along the grain, across x and across y, for this limb and for the one it grows out of. The strongest of the four and the next one are read, what the third would add is taken off, so nothing jumps
    vec3 ax=dFdx(vMa.xyz),ay=dFdy(vMa.xyz),bx=dFdx(vMb.xyz),by=dFdy(vMb.xyz); bool B=vMa.w>.5; vec4 q=vec4(vMa.xy,vMb.xy); q*=q; vec2 r=vec2(q.x/(q.x+q.y+1e-6),q.z/(q.z+q.w+1e-6)); if(B) r=r.yx; bvec2 X=greaterThan(r,vec2(.5)); r=max(r,1.-r); float lw=max(vMa.w,1.-vMa.w); vec2 S=smoothstep(.34,.66,r);
    float w1=lw*S.x,wb=lw*(1.-S.x),wc=(1.-lw)*S.y,w3=max(min(wb,wc),min(wc,(1.-lw)*(1.-S.y))); bool limb=wc>wb; float t=(max(wb,wc)-w3)/max(w1+max(wb,wc)-2.*w3,1e-4);
    vec3 m=B?vMb.xyz:vMa.xyz,mx=B?bx:ax,my=B?by:ay; const vec2 o=vec2(.37,0.); vec2 u=X.x?m.yz*k:m.xz*k+o,ux=(X.x?mx.yz:mx.xz)*k,uy=(X.x?my.yz:my.xz)*k,v,vx,vy;
    if(limb){ m=B?vMa.xyz:vMb.xyz; mx=B?ax:bx; my=B?ay:by; } bool Y=limb?X.y:!X.x; v=Y?m.yz*k:m.xz*k+o; vx=(Y?mx.yz:mx.xz)*k; vy=(Y?my.yz:my.xz)*k;
#ifndef FAR
    { vec2 s=barkRelief(u,ux,uy,L,hgt,smoothstep(.5,.85,lw)*smoothstep(.5,.8,r.x),view,N,sun); u+=s.x*ux+s.y*uy; v+=s.x*vx+s.y*vy; }
#endif
    e=u*4.3; tap(u,ux,uy,L,1.,c,n,dh); if(t>.004){ vec4 c2=vec4(0.),n2=vec4(0.); vec2 d2=vec2(0.); tap(v,vx,vy,L,1.,c2,n2,d2); if(limb) t=smoothstep(.2,.8,t+(n2.z-n.z)*.35*min(1.,t*8.)); c=mix(c,c2,t); n=mix(n,n2,t); dh=mix(dh,d2,t); } }
  vec4 mi=texture(uBarkN,vec3(e,L)); float nearK=smoothstep(7.,2.,length(vBw-cameraPosition)); c.rgb*=mix(1.,.62+.62*mi.z,nearK*.8);
  float ns=vnoise(vBw.xz*2.1+vBw.y*1.3)*.55+vnoise(vBw.zy*6.)*.45, fine=vnoise(vBw.xy*46.+vBw.z*31.); float mb=vnoise(vBw.xz*.9+vBw.y*.7+3.)*.6+vnoise(vBw.xz*2.7-vBw.y*1.9)*.4; gMoss=smoothstep(.50,.80,vWood.y*.54+mb*.95+ns*.34-.50+(n.z-.5)*.30);
  vec3 mc=mix(vec3(.022,.032,.010),vec3(.082,.102,.030),clamp(fine*.5+vnoise(vBw.xy*9.+vBw.z*7.)*.6-.08,0.,1.));
  c.rgb*=.70+.60*(vnoise(vec2(vBw.x+vBw.z,vBw.y*.45)*1.3)*.6+ns*.4); // large, soft patches: the tile must not show
  diffuse.rgb=mix(c.rgb*(.84+.3*vMb.w),mc,gMoss*.93)*mix(.66,1.06,n.w)*mix(1.,bCav,.4);
  if(vWood.z>.002){ // burnt (mayhem/fire.js): black scales, embers in the cracks between them while it burns
    float bk=smoothstep(0.,.3,vWood.z*1.3-ns*.55-(1.-n.z)*.2), cr=smoothstep(.62,.30,n.z+.25*fine-.10); diffuse.rgb=mix(diffuse.rgb,vec3(.014,.012,.011)*(.45+1.5*n.z),bk); gMoss*=1.-bk; float g=bk*vWood.w*(cr*(.35+.65*vnoise(vBw.xy*3.1+vBw.z*2.3+uTime*.7))+bk*(1.-bk)*2.2); gEmit+=vec3(1.,.13,.012)*g*3.6+vec3(1.,.46,.09)*g*g*g*4.; }
 gRough=mix(.97-.2*n.z,.98,gMoss); gDh=dh*128.*hgt*mix(1.,.45,gMoss)+vec2(dFdx(fine),dFdy(fine))*.012*gMoss*nearK;
}
vec3 bump(vec3 p,vec3 N,vec2 dH){ vec3 sx=dFdx(p),sy=dFdy(p),r1=cross(sy,N),r2=cross(N,sx); float det=dot(sx,r1); vec3 g=sign(det)*(dH.x*r1+dH.y*r2); return normalize(abs(det)*N-g+N*1e-9); }
`;

export async function createPlants(ctx) {
  const { physics, layout: L, env, scene, events, uniforms: U, camera } = ctx; let q = ctx.quality; const pause = () => new Promise((r) => setTimeout(r)), T0 = performance.now(), lap = [], mark = (n) => lap.push(n + ':' + Math.round(performance.now() - T0));
  const S = q.tier === 'low' ? 256 : 512, protos = await loadTrees(ctx); mark('trees'); const folTex = await foliageTexture(S, pause); mark('leaves'); const bark = await barkTextures(ctx, pause); mark('bark'); const kinds = foliageKinds(q); await pause(); mark('kinds');

  // ================================================================ place everything
  const plants = [], slope = (x, z, r = 1.2) => [(L.height(x + r, z) - L.height(x - r, z)) / (2 * r), (L.height(x, z + r) - L.height(x, z - r)) / (2 * r)];
  const addPlant = (proto, x, y, z, yaw, s, o) => { const p = { proto, x, y, z, yaw, cy: Math.cos(yaw), sy: Math.sin(yaw), s, H: proto.H * s, Bx: 0, Bz: 0, vx: 0, vz: 0, shake: 0, wx: 0, wz: 0, wl: 0, tint: 0, gx: 0, gz: 0, l0: 0, ...o }; if (proto.limbs && !p.flat) [p.gx, p.gz] = slope(x, z); plants.push(p); return p; };
  /** local rest point of a plant -> world rest point, roots following the slope */
  const place = (p, v, o = V()) => { const x = v.x * p.s, y = v.y * p.s, z = v.z * p.s; o.set(p.x + x * p.cy + z * p.sy, p.y + y, p.z - x * p.sy + z * p.cy); if (p.gx || p.gz) o.y += ((o.x - p.x) * p.gx + (o.z - p.z) * p.gz) * (1 - smoothstep(0.35, 2, y / p.s)); return o; };
  const MASTS = [2, 5, 8, 9], TURN = { 1: 1.22, 2: -2.06, 3: 5.63, 4: 0.18, 5: 2.1, 10: 0.4 } /* Whisper Grove: boughs that reach for the next tree, so she can leap from crown to crown */, FAMED = ['broadB', 'broadA', 'broadC', 'oak', 'twin', 'broadB', 'broadD', 'oak', 'broadA', 'broadD'], GIANT = { giant21: 'giantA', giant22: 'giantB', giant23: 'giantC', giant24: 'giantD' }, // the four that carry the loft are grown for their place, boards and views kept free
    climb = L.CLIMB_TREES.map((t, i) => { const elder = t.kind === 'elder', palm = t.kind === 'palm', pr = elder ? protos.elder : palm ? protos.palmA : t.kind === 'giant' ? protos[GIANT[t.id]] : t.h > 20 ? protos.broadE : MASTS.includes(i) ? (TURN[i] ? protos.mastB : protos.mast) /* a swinging vine hangs 12 m up in these */ : protos[FAMED[i % FAMED.length]]; const yaw = elder || t.r > 0.8 ? 0 : palm ? -Math.atan2(t.z, t.x) : i === 9 ? 3.15 /* its vine limb reaches over the pond */ : TURN[i] ?? (i * 2.39996) % 6.2832; return addPlant(pr, t.x, L.height(t.x, t.z), t.z, yaw, MASTS.includes(i) ? 0.93 + 0.02 * (i % 5) : t.h / pr.H, { kind: t.kind, spec: t, big: t.r > 0.8 && !elder, flat: elder || t.kind === 'giant', tint: ((i * 0.37) % 1) * 1.2 - 0.6, sp: elder ? 1 : t.kind === 'giant' ? i % 2 : i % 3 }); }); // palms lean out to sea

  // ---- where things may grow
  const R = rng(2024), P = L.PLACES, spots = L.CLIMB_TREES.map((t) => [t.x, t.z, t.kind === 'elder' ? 7 : t.kind === 'palm' ? 1.6 : t.r > 0.8 ? 4.4 : 2.7]);
  const near = (x, z, p) => Math.hypot(x - p.x, z - p.z);
  const forest = (x, z) => clamp(Math.max(1.25 * Math.exp(-((near(x, z, P.grove) / 21) ** 2)), 1.25 * Math.exp(-((near(x, z, P.jungle) / 19) ** 2)), 0.75 * smoothstep(0.05, 0.5, noise2(x * 0.035 + 9, z * 0.035, 7)) * smoothstep(96, 80, Math.hypot(x, z))));
  const sightline = (x, z) => { const a = L.SPAWN, b = P.lookout, ux = b.x - a.x, uz = b.z - a.z, t = clamp(((x - a.x) * ux + (z - a.z) * uz) / (ux * ux + uz * uz)); return Math.hypot(x - a.x - ux * t, z - a.z - uz * t); };
  const free = (x, z, r, path = 1.9) => { if (L.pathDistance(x, z) < path + r * 0.5 || near(x, z, P.yard) < 13.5 + r || near(x, z, P.crystals) < 6.5 + r || near(x, z, P.lookout) < 7 + r || near(x, z, P.beach) < 8 + r || near(x, z, P.pond) < P.pond.r + 1.2) return false; for (const b of L.BOULDERS) if (near(x, z, b) < Math.max(b.rx, b.rz) + 0.35 + r) return false; for (const s of spots) if (Math.hypot(x - s[0], z - s[1]) < s[2] + r) return false; for (const s of L.SHARDS) if (s.where === 'ground' && near(x, z, s) < 1.6 + r) return false; for (const s of keepOut) if (Math.hypot(x - s[0], z - s[1]) < s[2] + r) return false; return true; };
  const keepOut = [[HOME.x, HOME.z, 9], [RAT.x, RAT.z, 1.6], ...CANS.map(([x, z]) => [x, z, 1]), ...BIRD_SPOTS.filter((b) => !b.plane).map((b) => [b.x, b.z, 1]), ...L.TREASURES.map((t) => [t.x, t.z, 1])]; // things people left behind stay in the open
  /** Scatter n of something with weight(x,z) in 0..1, own radius r, ground kinds. */
  const scatter = (n, r, weight, put, { path, ground = 'grass', box = 96 } = {}) => { let got = 0; for (let i = 0; i < n * 60 && got < n; i++) { const x = R.range(-box, box), z = R.range(-box, box); if (R() > weight(x, z) || !free(x, z, r, path)) continue; const sf = L.surface(x, z); if (!ground.includes(sf)) continue; spots.push([x, z, r]); put(x, L.height(x, z), z, got++); } return got; };
  const area = (p, rad) => (x, z) => Math.exp(-((near(x, z, p) / rad) ** 2));
  const counts = { trees: 0, palms: 0, logs: 0 };
  // The forest. Every stand has its own mix (slow noise picks what does well there), few old trees keep their distance, the young ones crowd round them,
  // and no two share age, turn and size: the same solid meshes everywhere, 11 species.
  const open = (x, z) => (sightline(x, z) < 4.5 ? 0 : 1), stand = (x, z) => 0.5 + 0.5 * clamp(noise2(x * 0.045 + 40, z * 0.045, 23) * 1.9, -1, 1), loft = (x, z) => near(x, z, P.loft), old = [];
  const grow = (name, x, y, z, s, yaw = R() * 6.28, dead) => { counts.trees++; addPlant(protos[name], x, y, z, yaw, s, { kind: 'small', tint: clamp(R.range(-0.7, 0.7) + stand(x, z) * 1.2 - 0.6, -1, 1), sp: SPEC[name] }); if (!dead) old.push([x, z]); };
  const SPEC = { broadA: 0, broadB: 1, broadC: 2, broadD: 0, oak: 1, mast: 2, mastB: 2, lean: 0, twin: 2, youngA: 0, youngB: 2, snag: 0 };
  scatter(7, 3.6, (x, z) => open(x, z) * forest(x, z) * (loft(x, z) < 18 ? 0 : 1), (x, y, z) => grow('oak', x, y, z, R.range(0.74, 1.12)), { path: 4.4 });
  scatter(8, 2.2, (x, z) => open(x, z) * forest(x, z) * (loft(x, z) < 24 || near(x, z, P.elder) < 17 ? 0 : 1), (x, y, z) => grow('mast', x, y, z, R.range(0.72, 1.06)), { path: 3.6 });
  scatter(11, 1.8, (x, z) => open(x, z) * smoothstep(64, 80, Math.hypot(x, z)) * smoothstep(98, 88, Math.hypot(x, z)), (x, y, z) => grow('lean', x, y, z, R.range(0.6, 1.15), -Math.atan2(-z, -x) + R.range(-0.6, 0.6)), { path: 3.3, ground: 'grass sand' }); // the sea wind bends them inland
  scatter(4, 1.9, (x, z) => open(x, z) * (0.12 + 0.5 * forest(x, z)) * (loft(x, z) < 14 ? 0 : 1), (x, y, z) => grow('snag', x, y, z, R.range(0.7, 1.1), undefined, true), { path: 3.3 });
  scatter(33, 1.7, (x, z) => open(x, z) * forest(x, z) ** 1.3, (x, y, z) => { const k = stand(x, z) + R.range(-0.22, 0.22); grow(k < 0.24 ? 'broadD' : k < 0.45 ? 'broadA' : k < 0.62 ? 'twin' : k < 0.8 ? 'broadC' : 'broadB', x, y, z, 0.46 + 0.52 * R() ** 1.5); }, { path: 3.3 });
  scatter(54, 0.95, (x, z) => { let d = 99; for (const o of old) d = Math.min(d, Math.hypot(x - o[0], z - o[1])); return open(x, z) * Math.max(forest(x, z) ** 1.3, 0.12) * (0.25 + 0.75 * smoothstep(8, 3, d)); }, (x, y, z) => grow(stand(x, z) + R.range(-0.4, 0.4) < 0.5 ? 'youngA' : 'youngB', x, y, z, 0.62 + 0.85 * R() ** 1.4), { path: 2.6 });
  counts.palms = scatter(20, 1.4, (x, z) => (sightline(x, z) < 5 ? 0 : 0.9 * smoothstep(66, 80, Math.hypot(x, z))), (x, y, z, i) => { const k = i % 3; addPlant(protos[k ? 'palmB' : 'palmA'], x, y, z, k ? R() * 6.28 : -Math.atan2(z, x) + R.range(-0.6, 0.6), [0.62, 0.85, 0.42][k] * R.range(0.88, 1.12), { kind: 'mini', tint: R.range(-0.6, 0.8) }); }, { ground: 'grass sand' });
  scatter(7, 2.6, (x, z) => forest(x, z), (x, y, z, i) => { const l = i % 2 ? protos.logA : protos.logB, yaw = R() * 3.14, c = Math.cos(yaw), s = Math.sin(yaw), h = l.L * 0.45, ya = L.height(x - c * h, z + s * h), yb = L.height(x + c * h, z - s * h); if (Math.abs(ya - yb) > 1.6) return; counts.logs++; addPlant(l, x, (ya + yb) / 2, z, yaw, 1, { kind: 'log', flat: true, H: 50, pitch: Math.atan2(yb - ya, 2 * h) }); physics.addStatic({ type: 'capsule', a: V(x - c * h, ya + l.R * 0.7, z + s * h), b: V(x + c * h, yb + l.R * 0.7, z - s * h), r: l.R, r2: l.R * 0.8 }, { tag: 'log', walkable: true }); });
  addPlant({ bark: protos.elder.rockGeo, H: 50, groups: [], springs: [], bound: [0, 0.4, 0, 6] }, climb[0].x, climb[0].y, climb[0].z, 0, 1, { kind: 'log', flat: true });
  protos.elder.rocks.forEach(([x, y, z, a, b, c], i) => physics.addStatic({ type: 'ellipsoid', c: V(climb[0].x + x, climb[0].y + y, climb[0].z + z), radii: V(a * 0.93, b * 0.93, c * 0.93) }, { tag: 'rock', walkable: true, climbable: true, ref: { id: 'elderrock' + i, x: climb[0].x + x, z: climb[0].z + z } }));
  const nBark = plants.length;
  const facing = (d, up = V(0, 1, 0)) => { const z = d.clone().normalize(), x = V().crossVectors(up, z).normalize(), y = V().crossVectors(z, x); return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z)); };
  // ferns, bushes, flowers, broad leaves, reeds and ground cover: src/world/flora (every plant grown leaf by leaf). It also grows the vines that hang where a limb hardly moves; the others swing with their limb
  const hanging = []; for (const p of climb) for (const g of p.proto.groups) if (g.list[0].kind === 'vine') { g.list = g.list.filter((c) => { if (c.w1 > 0.22) return true; const o = place(p, c.p); hanging.push([o.x, o.y, o.z, 3.1 * c.s * p.s]); return false; }); } for (const p of climb) p.proto.groups = p.proto.groups.filter((g) => g.list.length);
  mark('scatter');

  // ================================================================ pack into textures
  const N = plants.length; if (N > TREE_W) throw new Error('too many plants'); let nClu = 0, nGrp = 0, nS = 1; for (const p of plants) { for (const g of p.proto.groups) { nClu += g.list.length + (g.list[0].kind === 'broad' ? 1 : 0); nGrp++; } if (p.proto.springs.length) { p.l0 = nS; nS += p.proto.springs.length; } }
  const cluH = Math.ceil((nClu * 4) / CLU_W), clu = new Float32Array(CLU_W * cluH * 4), tre = new Float32Array(TREE_W * TREE_H * 4), limH = Math.ceil(nS / LIMB_W), lim = new Float32Array(LIMB_W * limH * 4), disH = Math.ceil(nClu / DIST_W), dis = new Float32Array(DIST_W * disH * 4);
  const gx = new Float32Array(nGrp), gy = new Float32Array(nGrp), gz = new Float32Array(nGrp), gr = new Float32Array(nGrp), gStart = new Int32Array(nGrp), gCount = new Uint8Array(nGrp), gFar = new Int32Array(nGrp).fill(-1), gs = new Float32Array(nGrp), gKind = new Array(nGrp), gOff = new Uint8Array(nGrp) /* 1 = no longer on the tree (laser) */; const kindNames = Object.keys(kinds), cap = Object.fromEntries(kindNames.map((k) => [k, [0, 0]]));
  const STREAM = { broad: 0.012, palm: 0.075, vine: 0.05, ivy: 0 };
  let ci = 0, gi = 0; const qy = new THREE.Quaternion(), qa = new THREE.Quaternion(), pv = V(), r3 = rng(9), upv = V(0, 1, 0), tip = V();
  const slot = (p, l) => (l === NO ? 0 : p.l0 + l), put = (c, p, ti, sp) => { place(p, c.p, pv); qa.copy(qy).multiply(c.q); const o = ci * 16; clu.set([pv.x, pv.y, pv.z, c.s * p.s, qa.x, qa.y, qa.z, qa.w, ti, clamp(p.tint * 0.7 + r3.range(-0.35, 0.35) - (c.old ? 2.2 : 0), -2.4, 1.2), sp, STREAM[c.kind], slot(p, c.l1), slot(p, c.l2), c.w1, c.w2], o); return ci++; };
  plants.forEach((p, ti) => { const pr = p.proto, sp = p.sp ?? pr.species ?? (p.kind === 'elder' ? 1 : 0); qy.setFromAxisAngle(upv, p.yaw); const cr = place(p, pv.set(...(pr.crown || [0, 1, 0, 1]).slice(0, 3)), V()), b = place(p, pv.set(...pr.bound.slice(0, 3)), V()); p.bx = b.x; p.by = b.y; p.bz = b.z; p.br = pr.bound[3] * p.s + 1;
    p.g0 = gi; for (const g of pr.groups) { const k = g.list[0].kind, K = kinds[k]; gStart[gi] = ci; gCount[gi] = g.list.length; gKind[gi] = K; let mx = 0, my = 0, mz = 0, s = 0; for (const c of g.list) { const i = put(c, p, ti, sp); cap[k][0]++; tip.set(0, k === 'vine' ? -1.6 : 0, k === 'broad' ? 0.45 : k === 'palm' ? 1.4 : 0).multiplyScalar(c.s * p.s).applyQuaternion(qa).add(pv); c._t = tip.clone(); mx += tip.x; my += tip.y; mz += tip.z; s += c.s * p.s; }
      const n = g.list.length; gx[gi] = mx / n; gy[gi] = my / n; gz[gi] = mz / n; gs[gi] = (p.big ? 1.25 : 1) / clamp(s / n, 0.55, 1.6); let rr = 0; for (const c of g.list) rr = Math.max(rr, Math.hypot(c._t.x - gx[gi], c._t.y - gy[gi], c._t.z - gz[gi])); gr[gi] = rr + (k === 'palm' ? 2.2 : k === 'vine' ? 1.7 : 0.6) * (s / n);
      if (K.far) { const c = g.list[0], F = { kind: k, p: V(), q: facing(V(r3.range(-1, 1), 0, r3.range(-1, 1))), s: clamp((rr * 0.88 + 0.38 * (s / n)) / p.s, 0.45, 2.4), l1: c.l1, l2: c.l2, w1: c.w1, w2: c.w2 }; const id = put(F, p, ti, sp); clu[id * 16] = gx[gi]; clu[id * 16 + 1] = gy[gi]; clu[id * 16 + 2] = gz[gi]; gFar[gi] = id; cap[k][1]++; } gi++; } p.g1 = gi;
    tre.set([p.x, p.y, p.z, p.H], (TREE_W + ti) * 4); tre.set([cr.x, cr.y, cr.z, (pr.crown?.[3] ?? 1) * p.s], (TREE_W * 2 + ti) * 4); tre.set([0, 0, ['broad', 'small', 'elder', 'giant'].includes(p.kind) ? 1 : 0, r3()], (TREE_W * 3 + ti) * 4); tre.set([p.gx, p.gz, p.s, 0], (TREE_W * 4 + ti) * 4); tre.set([p.l0, p.s, 1, 0], (TREE_W * 5 + ti) * 4); });
  const fTex = (d, w, h) => { const t = new THREE.DataTexture(d, w, h, THREE.RGBAFormat, THREE.FloatType); t.needsUpdate = true; return t; }, cluTex = fTex(clu, CLU_W, cluH), treeTex = fTex(tre, TREE_W, TREE_H), limbTex = fTex(lim, LIMB_W, limH), distTex = fTex(dis, DIST_W, disH);

  // ================================================================ materials
  const cat = Array.from({ length: NB }, () => new THREE.Vector4(0, -99, 0, 0.1));
  const uni = { uTreeTex: { value: treeTex }, uCluTex: { value: cluTex }, uLimbTex: { value: limbTex }, uDistTex: { value: distTex }, uCat: { value: cat }, uFol: { value: folTex }, uFolS: { value: S }, uStrip: { value: 0 }, uDroop: { value: 0 }, uCold: { value: 0 }, uHeat: { value: 0 }, uTime: U.uTime, uPlayer: U.uPlayer, uBarkC: { value: bark.col }, uBarkN: { value: bark.nrm }, uRelief: reliefUniform(ctx) };
  const vsFol = (s) => { s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>\n${FOLIAGE_VS}`).replace('void main() {', 'void main() {\nfoliage();').replace('#include <beginnormal_vertex>', 'vec3 objectNormal=gN;').replace('#include <begin_vertex>', 'vec3 transformed=gP;'); };
  const leafMat = (cards, touch) => { const m = patch(new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, roughness: 0.58, metalness: 0, defines: cards ? { STANDARD: '', CARDS: '' } : touch ? { STANDARD: '', TOUCH: '' } : { STANDARD: '' } }), 'leaf' + cards, uni, (s) => { vsFol(s); s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\n${FOLIAGE_FS}`)
    .replace('#include <map_fragment>', /* glsl */`vec4 ft=folTex(); vec3 lc=ft.rgb; float tn=vFtint.x;
      #ifdef CARDS
      if(vFuv.z>2.5&&vFuv.z<5.5) lc*=clamp(dot(lc,vec3(.3,.59,.11))*6.5,.3,1.15); // the depth between the leaves of a far clump
      #endif
      { float t=clamp(tn+(vFtint.z-.5)*.6,-1.,1.); lc*=t<0.?mix(vec3(1.),vec3(.70,.86,.72),-t):mix(vec3(1.),vec3(1.34,1.10,.68),t); if(tn<-1.2) lc=mix(lc,vec3(.36,.25,.11),.75);
        if(vFtint.z>.972&&vFuv.z<2.5) lc=mix(lc,vec3(.44,.27,.06),.7); float g=dot(lc,vec3(.3,.59,.11)); lc=mix(lc,vec3(g*1.05,g*.95,g*.72),uCold*.62); lc=mix(lc,vec3(g*1.35,g*1.12,g*.5),uHeat*.4); }
      gLeafHot=0.; if(tn<-3.){ float b=(-tn-3.)*.3333, e=b*1.35-fract(vFuv.x*3.1+vFuv.y*2.3+vFtint.z*5.)*.35; lc=mix(lc*vec3(1.,.72,.45),vec3(.012,.010,.009),smoothstep(.0,.55,e)); gLeafHot=smoothstep(.12,.3,e)*smoothstep(.75,.4,e); } // on fire (laser/green.js)
      diffuseColor.rgb=lc*vFtint.y*1.12;`)
    .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n totalEmissiveRadiance+=vec3(1.,.22,.03)*gLeafHot*3.;')
    .replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\n normal=normalize(vNormal); nonPerturbedNormal=normal;')
    .replace('#include <lights_fragment_begin>', /* glsl */`#include <lights_fragment_begin>
      #if NUM_DIR_LIGHTS > 0
      { float nl=dot(normal,directLight.direction), thru=pow(saturate(dot(geometryViewDir,-normalize(directLight.direction+normal*.25))),4.)*2.4 + .42*saturate(.35-nl); reflectedLight.directDiffuse+=directLight.color*diffuseColor.rgb*vec3(1.25,1.05,.45)*thru*RECIPROCAL_PI*(1.-wxSnow)*(.35+.65*vFtint.y); }
      #endif`); }); ctx.weatherize(m, { snow: 0.65, wet: 0.55 }); return m; };
  const mLeaf = leafMat(0, true), mFar = leafMat(0), mCard = leafMat(1); // only the nearest level can be brushed by the cat
  const leafDepth = (cards) => patch(new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, side: THREE.DoubleSide }), 'leafD' + cards, uni, (s) => { vsFol(s); if (cards) { s.vertexShader = '#define CARDS\n' + s.vertexShader; s.fragmentShader = '#define CARDS\n' + s.fragmentShader.replace('#include <common>', `#include <common>\n${FOLIAGE_FS}`).replace('#include <map_fragment>', 'folTex(); if(ign(gl_FragCoord.yx+31.)<.25) discard;'); } });
  const mLeafD = leafDepth(0), mCardD = leafDepth(1);
  const vsBark = (s) => { s.vertexShader = s.vertexShader.replace('#include <batching_pars_vertex>', `#include <batching_pars_vertex>\n${BARK_VS}`).replace('#include <begin_vertex>', 'vec3 transformed=position;\n#ifdef USE_BATCHING\n wood(transformed,batchingMatrix); batchingMatrix=mat4(1.);\n#else\n wood(transformed,mat4(1.));\n#endif\n'); };
  const barkMat = (far) => { const mBark = patch(new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0 }), 'bark', uni, (s) => { vsBark(s); s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\n${BARK_FS}`)
    .replace('#include <map_fragment>', 'barkColor(diffuseColor,-vViewPosition,normalize(vNormal),\n#if NUM_DIR_LIGHTS > 0\n directionalLights[0].direction\n#else\n vec3(0.,1.,0.)\n#endif\n);').replace('#include <normal_fragment_maps>', 'roughnessFactor=gRough; normal=bump(-vViewPosition,normal,gDh);\n#include <normal_fragment_maps>')
    .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n totalEmissiveRadiance+=gEmit;')
    .replace('#include <aomap_fragment>', '#include <aomap_fragment>\n { float ao=vWood.x; reflectedLight.indirectDiffuse*=ao*ao; reflectedLight.indirectSpecular*=ao*ao; ao*=min(bCav,1.); reflectedLight.indirectDiffuse*=min(bCav,1.); reflectedLight.directDiffuse*=mix(1.,ao,.55)*bSh; reflectedLight.directSpecular*=ao*bSh; }'); });
  mBark.defines = { ...mBark.defines, BRES: bark.nrm.image.width.toFixed(1), ...(far ? { FAR: '', POM: 0, PSH: 0 } : {}) }; if (!far) { reliefDefines(mBark, q); events.on('quality', () => reliefDefines(mBark, ctx.quality)); }
  // vnoise comes from NOISE inside weatherize, which is patched in after this and lands above BARK_FS
  return ctx.weatherize(mBark, { snow: 1, wet: 1 }); }, mBark = barkMat(false), mBarkFar = barkMat(true); /* far = no relief code at all: past relief.lit metres and in mirrors */ const mBarkD = patch(new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking }), 'barkD', uni, (s) => vsBark(s));

  // ================================================================ draw objects
  const root = new THREE.Group(); root.name = 'plants'; scene.add(root);
  const used = [...new Set(plants.slice(0, nBark).map((p) => p.proto))]; let nv = 0, ni = 0; for (const pr of used) for (const g of pr.bark) { nv += g.attributes.position.count; ni += g.index.count; }
  const batch = new THREE.BatchedMesh(nBark * 2, nv, ni, mBark); batch.name = 'bark'; for (const pr of used) { pr.gid = pr.bark.map((g) => batch.addGeometry(g)); pr.tris = pr.bark.map((g) => g.index.count / 3); } const M = new THREE.Matrix4(), Qp = new THREE.Quaternion();
  for (let i = 0; i < nBark; i++) { const p = plants[i]; qy.setFromAxisAngle(upv, p.yaw); if (p.pitch) qy.multiply(Qp.setFromAxisAngle(V(0, 0, 1), p.pitch)); M.compose(V(p.x, p.y, p.z), qy, V(p.s, p.s, p.s)); p.lod = 0; p.fade = 1; for (const k of [0, 1]) { const id = batch.addInstance(p.proto.gid[0]); batch.setMatrixAt(id, M); if (id !== i * 2 + k) throw new Error('batch order'); if (k) batch.setVisibleAt(id, false); } } // two instances per plant: the level of detail in use, and the one fading out
  batch.castShadow = batch.receiveShadow = true; batch.customDepthMaterial = mBarkD; batch.frustumCulled = false; batch.sortObjects = true; root.add(batch);
  // Trees too far for relief are drawn by a twin of this batch, with the cheap bark. It owns nothing: same geometry, matrices and instances; whenever the batch has sorted its list, the far ones are moved over here.
  const twin = new THREE.BatchedMesh(nBark * 2, 3, 3, mBarkFar); twin.name = 'bark-far'; twin.receiveShadow = true; twin.frustumCulled = false; twin.renderOrder = 0.5; let inShadow = false; twin.onBeforeRender = twin.onBeforeShadow = () => {}; root.add(twin);
  batch.customSort = (list, cam) => { list.sort((a, b) => a.z - b.z); if (inShadow) return; const c = camera.position, all = cam !== camera, lit = uni.uRelief.value.y + 2, B = batch.geometry.index.array.BYTES_PER_ELEMENT, id = twin._indirectTexture.image.data; let n = 0, f = 0; twin.geometry = batch.geometry; twin._geometryInitialized = true; for (const k of ['_matricesTexture', '_colorsTexture', '_instanceInfo', '_geometryInfo']) twin[k] = batch[k];
    for (let i = 0; i < list.length; i++) { const e = list[i], p = plants[e.index >> 1]; if (!all && (Math.hypot(p.x - c.x, p.z - c.z) < lit || (c.y > p.y + 3 && Math.hypot(p.x - c.x, p.z - c.z) < lit + p.H * 0.7))) { const o = list[n]; list[n++] = e; list[i] = o; } else { twin._multiDrawStarts[f] = e.start * B; twin._multiDrawCounts[f] = e.count; id[f++] = e.index; } }
    list.length = n; twin._multiDrawCount = f; twin._indirectTexture.needsUpdate = true; };
  const shadowLists = batch.onBeforeShadow; batch.onBeforeShadow = function (...a) { for (let i = 0; i < nBark; i++) { const p = plants[i]; if (p.lod === 0 && !p.cut) batch.setGeometryIdAt(i * 2, p.proto.gid[1]); } inShadow = true; shadowLists.apply(this, a); inShadow = false; let t = 0; for (let k = 0; k < this._multiDrawCount; k++) t += this._multiDrawCounts[k]; stats.barkShadow = Math.round(t / 3); }; // the shadow needs a quarter of the triangles
  batch.onAfterShadow = () => { for (let i = 0; i < nBark; i++) { const p = plants[i]; if (p.lod === 0) batch.setGeometryIdAt(i * 2, p.proto.gid[0]); } };
  const lists = []; // every instanced foliage mesh
  const mkList = ({ g: geo, card }, capacity, shadow, name, far) => { const g = new THREE.InstancedBufferGeometry(); for (const k in geo.attributes) g.setAttribute(k, geo.attributes[k]); g.setIndex(geo.index); g.boundingSphere = geo.boundingSphere; const at = new THREE.InstancedBufferAttribute(new Float32Array(Math.max(1, capacity)), 1); at.setUsage(THREE.DynamicDrawUsage); g.setAttribute('aInst', at); g.instanceCount = 0; const m = new THREE.Mesh(g, card ? mCard : far ? mFar : mLeaf); m.frustumCulled = false; m.renderOrder = card ? 2 : 0; m.name = name; const l = { m, g, at, a: at.array, n: 0, tris: geo.userData.tris, shadow };
    if (shadow) { m.castShadow = true; m.customDepthMaterial = card ? mCardD : mLeafD; m.onBeforeShadow = () => { g.instanceCount = l.n; }; m.onAfterShadow = () => { g.instanceCount = 0; }; } else m.receiveShadow = true; root.add(m); lists.push(l); return l; };
  for (const k of kindNames) { const K = kinds[k], c = cap[k][0]; K.name = k; K.d1 = K.d.map((d) => d * 1.2); K.L = K.lod.map((g, i) => mkList(g, K.far && i === K.lod.length - 1 ? cap[k][1] : c, false, `${k}-${i}`, i > 0)); K.SH = K.shadowLod || K.shadow >= 0 ? mkList(K.shadowLod?.[0] || K.lod[K.shadow], c, true, `${k}-shadow`) : null; K.SF = K.shadowLod ? mkList(K.shadowLod[1], cap[k][1], true, `${k}-shadow-far`) : null; }

  // ================================================================ springs
  const SPRING = { giant: [0.2, 0.12, 0.03, 0.006, 0.018], elder: [0.2, 0.1, 0.05, 0.012, 0.03], broad: [0.36, 0.09, 0.2, 0.07, 0.12], palm: [0.42, 0.07, 1.5, 0.26, 0.3], small: [0.6, 0.1, 0.24, 0.1, 0.3], mini: [0.7, 0.1, 0.6, 0.2, 0.35], log: [1, 1, 0, 0, 0] }; // trunk: Hz, damping, tip metres at 10 m/s, max/H, push metres
  const sp = plants.map((p) => SPRING[p.kind]), tmp = V(), tmp2 = V(), tmp3 = V();
  // limbs: displacement of the tip D, velocity W (world), stiffness from thickness and length, how far wind and a cat move it
  const D = new Float32Array(nS * 3), W = new Float32Array(nS * 3), kw = new Float32Array(nS), kc = new Float32Array(nS), kt = new Float32Array(nS), kl = new Float32Array(nS), kmax = new Float32Array(nS), kh = new Float32Array(nS), kx = new Float32Array(nS), kz = new Float32Array(nS), kp = new Int32Array(nS), load = new Float32Array(nS), ag = new Float32Array(nS), kr = new Float32Array(nS), vx = new Float32Array(nS), vz = new Float32Array(nS);
  for (const p of plants) p.proto.springs.forEach((l, i) => { const k = p.l0 + i, Ls = l.L * p.s, r = Math.max(0.02, l.r * p.s), palm = p.kind === 'palm' || p.kind === 'mini', w = 6.2832 * (palm ? 1.5 : clamp((150 * r) / (Ls * Ls + 1.5), 0.42, 2.4)); kw[k] = w * w; kc[k] = 2 * w * (l.p < 0 ? 0.085 : 0.11); kt[k] = palm ? 0.02 : 0.045 * Ls * clamp(0.16 / (r + 0.06), 0.5, 1.6); kl[k] = palm ? 0 : 0.05 + 0.032 * Ls; kmax[k] = 0.15 * Ls; place(p, tmp.set(...l.m), tmp2); kx[k] = tmp2.x; kz[k] = tmp2.z; kh[k] = clamp((tmp2.y - p.y) / p.H) ** 2; kp[k] = l.p < 0 ? 0 : p.l0 + l.p; kr[k] = r3() * 6.28; });
  /** Where a rest point (world) that hangs on limb springs a and b with weights wa, wb is now. The very formula of the shaders. */
  const bend = (p, o, a, b, wa, wb) => { if (a) { a *= 3; o.x += D[a] * wa; o.y += D[a + 1] * wa; o.z += D[a + 2] * wa; } if (b) { b *= 3; o.x += D[b] * wb; o.y += D[b + 1] * wb; o.z += D[b + 2] * wb; } return bendPoint(o, p.x, p.y, p.z, p.H, p.Bx, p.Bz); };
  const near2 = (a, b) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2 + (a.z - b.z) ** 2;

  // ================================================================ trees for the game (climbing contract + limbs contract)
  /** Limb curves in world rest space; every point remembers its springs, so whoever holds the Vector3 can have it bent. */
  const limbsOf = (p, minR) => p.proto.limbs.map((l) => ({ root: l.root, order: l.order, parent: l.parent, pts: l.pts.map((v, i) => { const o = place(p, v); o.a = slot(p, l.l1); o.b = slot(p, l.l2); o.wa = l.w1[i]; o.wb = l.w2[i]; return o; }), r: l.r.map((r) => r * p.s) })).map((l) => { let n = l.r.length; while (n > 0 && l.r[n - 1] < minR) n--; return n < l.r.length ? { ...l, pts: l.pts.slice(0, n), r: l.r.slice(0, n) } : l; });
  const family = (all, list) => list.map((l) => { const k = list.indexOf(all[l.parent]); return { pts: l.pts, r: l.r, parent: k < 0 ? undefined : k }; }); // who grows from whom, for limbs.js
  const bender = (p, all) => (rest, out) => { let a = rest; if (a.a === undefined) { let bd = 1e9; for (const l of all) for (const v of l.pts) { const d = near2(v, rest); if (d < bd) { bd = d; a = v; } } rest.a = a.a; rest.b = a.b; rest.wa = a.wa; rest.wb = a.wb; } return bend(p, out.copy(rest), rest.a, rest.b, rest.wa, rest.wb); };
  const makeRef = (p, i, t) => { const pr = p.proto, H = p.H, ref = { id: t.id, index: i, kind: t.kind, x: t.x, z: t.z, h: H, r: t.kind === 'broad' ? pr.radius(1 / p.s) * p.s : t.r, topH: pr.topH, perches: [], plant: p,
      /** Trunk axis at height fraction h01 on the bent, swaying tree (world). */
      curve(h01, out = V()) { place(p, pr.axis((h01 * H) / p.s, tmp2), out); return bendPoint(out, p.x, p.y, p.z, H, p.Bx, p.Bz); },
      radiusAt(h01) { return pr.radius((h01 * H) / p.s) * p.s; },
      /** dir is horizontal, strength 1 = a panther landing. */
      push(dx, dz, s = 1) { const k = SPRING[p.kind], l = Math.hypot(dx, dz) || 1, dv = k[4] * s * k[0] * 6.283; dx /= l; dz /= l; p.vx += dx * dv; p.vz += dz * dv; p.shake = Math.min(1.6, p.shake + 0.45 * s); for (let j = p.l0, e = j + pr.springs.length; j < e; j++) { const v = s * kl[j] * 0.55 * (0.4 + 0.6 * kh[j]); W[j * 3] += dx * v; W[j * 3 + 2] += dz * v; W[j * 3 + 1] -= v * 0.7; } if (s > 0.25) burst(p, Math.round(3 + 7 * s)); } };
    if (pr.outline) ref.surface = (h01, ang) => pr.bodyline((h01 * H) / p.s, Math.atan2(Math.cos(ang), Math.sin(ang)) + p.yaw) * p.s; // drawn bark radius, ang as in atan2(x, z)
    return ref; };
  const slack = { elder: 0.4, giant: 0.4, broad: 1.3, palm: 3.3 };
  /** Trunk as capsules along the axis. `skin` replaces their round outline by the drawn one, flutes, burls and flare included. */
  function trunkBody(p, ref, kind, rigidTo = 1e9) {
    const pr = p.proto, cuts = kind === 'palm' ? [-0.03, 0.12, 0.3, 0.5, 0.74, 0.985] : kind === 'elder' ? [-0.03, 0.1, 0.18, 0.28, 0.38, 0.48, 0.58, pr.topH, 0.78, 0.86, 0.92] : kind === 'giant' ? [...[-0.03, 0.12, 0.3, 0.5, 0.75, 0.98].map((k) => k * pr.topH), 0.76, 0.84, 0.9] : [-0.04, 0.1, 0.25, 0.4, pr.topH, ref.topH, 0.66, 0.74, 0.82, 0.89].sort((a, b) => a - b).filter((k, i, l) => !i || k === pr.topH || k === ref.topH ? k !== l[i - 1] : k > l[i - 1] + 0.03); const c = V(); ref.caps = [];
    /** Distance to the drawn trunk between the heights of this piece: the bark's own outline around the bent axis, not a round one. */
    const yTop = pr.topH * pr.H * 0.999, skin = pr.outline && ((s, q2) => { const y = clamp((q2.y - p.y) / p.s, 0, yTop); place(p, pr.axis(y, tmp3), c); const h2 = (y / pr.H) ** 2, dx = q2.x - c.x - p.Bx * h2, dz = q2.z - c.z - p.Bz * h2; return Math.max((Math.hypot(dx, dz) - pr.outline(y, Math.atan2(dz, dx) + p.yaw) * p.s) * 0.94, q2.y - s.b.y - 0.02, s.a.y - q2.y - 0.02); });
    for (let k = 0; k < cuts.length - 1; k++) { const a = place(p, pr.axis(cuts[k] * pr.H, V())), b = place(p, pr.axis(cuts[k + 1] * pr.H, V())), r = pr.radius(Math.max(cuts[k], 0) * pr.H) * p.s, r2 = pr.radius(cuts[k + 1] * pr.H) * p.s, high = cuts[k] >= pr.topH - 1e-6, top = cuts[k] >= ref.topH * (kind === 'giant' ? 0.98 : 1) - 1e-6, z = slack[kind] * (p.spec ? 1 : p.s); const s = physics.addStatic({ type: 'capsule', a: a.clone(), b: b.clone(), r: r + z, r2: r2 + z }, { climbable: !top, tag: 'tree', ref, walkable: kind === 'palm' && k === cuts.length - 2, rigid: false }); s.r = r; s.r2 = r2; if (skin && !top && !high) s.skin = skin; if (!top && a.y - p.y < rigidTo) physics._rigidStatic(s); ref.caps.push({ s, a, b }); } // the slack only widens the broad-phase box so a bent tree stays inside it
  }
  /** Branches she can stand on, and the crown of a palm. */
  function perches(p, ref, kind) { const pr = p.proto;
    for (const q2 of pr.perch) { const rest = place(p, V(...q2.p)); rest.y += q2.r * p.s; const d = place(p, V(...q2.p).add(V(...q2.d))).sub(place(p, V(...q2.p))); d.y = 0; ref.perches.push({ pos: rest.clone(), rest, r: q2.r * p.s, h: q2.y / pr.H, dir: d.normalize(), len: (q2.end - q2.u) * p.s, limb: true, a: slot(p, pr.limbs[q2.l].l1), w: q2.w }); }
    if (kind === 'palm') { const rest = place(p, pr.axis(pr.H, V())), z = slack.palm * (p.spec ? 1 : p.s), R = 0.46 * Math.min(1, p.s * 1.3), s = physics.addStatic({ type: 'ellipsoid', c: rest.clone(), radii: V(R + z, 0.3 + z, R + z) }, { walkable: true, tag: 'perch', ref, rigid: false }); s.radii.set(R, 0.3, R); ref.nest = { s, rest }; const r2 = rest.clone(); r2.y += 0.3; ref.perches.push({ pos: r2.clone(), rest: r2, r: R, h: 0.95, dir: V(1, 0, 0), len: 0.9, limb: false }); } }
  const trees = climb.map((p, i) => { const t = p.spec, pr = p.proto, ref = makeRef(p, i, t); trunkBody(p, ref, t.kind);
    const all = limbsOf(p, 0.0249); ref.wood = all;
    perches(p, ref, t.kind);
    if (t.kind === 'giant') { ref.fort = t.fort; const d = 2.72, rest = V(t.x + Math.sin(t.hatch) * d, t.deck, t.z + Math.cos(t.hatch) * d); ref.perches.push({ pos: rest.clone(), rest, r: 0.6, h: pr.topH, dir: V(Math.sin(t.hatch), 0, Math.cos(t.hatch)), len: 1, limb: false }); } // the climb ends on the fort's boards
    // the thick starts of the roots belong to the trunk: whoever runs into them climbs the tree. Further out they are low limbs to walk over
    for (const l of all) if (l.root && l.order === 1 && l.pts.length > 2) { let e = 1; while (e < l.pts.length - 2 && Math.hypot(l.pts[e].x - p.x, l.pts[e].z - p.z) < pr.radius(0.2) * p.s * 1.55) e++; for (let k = 0; k < e; k++) { const s = physics.addStatic({ type: 'capsule', a: l.pts[k].clone(), b: l.pts[k + 1].clone(), r: l.r[k], r2: l.r[k + 1] }, { climbable: true, walkable: false, tag: 'tree', ref, rigid: false }); s.bb.max.y += 3; } l.pts = l.pts.slice(e); l.r = l.r.slice(e); }
    for (const l of all) if (l.root) { let a = 0; while (a < l.pts.length - 1) { let b = a + 1; while (b < l.pts.length - 1 && l.pts[b].distanceTo(l.pts[a]) < 0.34) b++; physics.addStatic({ type: 'capsule', a: l.pts[a].clone(), b: l.pts[b].clone(), r: l.r[a], r2: l.r[b] }, { climbable: false, walkable: true, tag: 'root', rigid: false }); a = b; } }
    if (t.kind !== 'palm') ref.solid = registerLimbs(ctx, ref, family(all, all.slice(1).filter((l) => l.pts.length > 1 && !l.root)), bender(p, all));
    // forks swell where limbs flow into each other: balls baked into the file fill them, each tied to its limb
    if (ref.solid) { const m = new Map(ref.solid.limbs.map((l) => [l, l.pts[0]])); ref.fill = pr.fill.map(([x, y, z, r, li, wa, wb, i1, i2]) => { const o = place(p, V(x, y, z)), L0 = all[li]; let lr = null, bd = 1e9; for (const [l, v] of m) { const d = near2(v, L0.pts[0]); if (d < bd) { bd = d; lr = l; } } const d = tmp.subVectors(L0.pts[1], L0.pts[0]).normalize().multiplyScalar(0.01), ax = place(p, pr.axis(y, tmp3), tmp2), bark = Math.hypot(o.x - ax.x, o.z - ax.z) - r * p.s * 0.5 < pr.radius(Math.min(y, pr.topH * pr.H)) * p.s * 1.5, s = physics.addStatic({ type: 'capsule', a: o.clone().sub(d), b: o.clone().add(d), r: r * p.s, r2: r * p.s }, { climbable: true, walkable: false, rigid: false, tag: bark ? 'tree' : 'limb', ref: bark ? ref : lr }); return { s, bark, o, d: d.clone(), a: slot(p, i1), b: slot(p, i2), wa, wb }; }); }
    return ref; });
  // fine contact for tail, paws and belly (core/touch.js): the drawn bark, bent like the drawn bark. The limb nearest to where she is decides for the whole call
  ctx.touch?.addBatch(batch, nBark, (id, v) => { const p = plants[id >> 1]; if (p.kind === 'log') return v; if (p.gx || p.gz) v.y += ((v.x - p.x) * p.gx + (v.z - p.z) * p.gz) * (1 - smoothstep(0.35, 2, (v.y - p.y) / p.s)); if (p.tf !== ctx.time.frame) { p.tf = ctx.time.frame; const w = p.wood ||= trees.find((t) => t.plant === p)?.wood || woods.find((t) => t.plant === p)?.wood || []; let bd = 1e9; p.tn = null; for (const l of w) if (!l.root) for (const o of l.pts) { const d = near2(o, v); if (d < bd) { bd = d; p.tn = o; } } } const o = p.tn; return o ? bend(p, v, o.a, o.b, o.wa, o.wb) : bendPoint(v, p.x, p.y, p.z, p.H, p.Bx, p.Bz); }, 'tree', 2);
  // the forest: every trunk that carries her is climbed like the named ones, branches thicker than 7 cm across are solid too. Rods are only in the way
  const woods = []; for (let i = climb.length; i < nBark; i++) { const p = plants[i], pr = p.proto; if (p.kind !== 'small' && p.kind !== 'mini') continue; const nearBodies = near(p.x, p.z, P.yard) < 26 || L.pathDistance(p.x, p.z) < 6, r1 = pr.radius(Math.min(1 / p.s, pr.H * 0.3)) * p.s, palm = p.kind === 'mini';
    const all = limbsOf(p, 0.035), ref = makeRef(p, i, { id: 'wood' + i, kind: p.kind, x: p.x, z: p.z, r: r1 }); ref.wood = all;
    if (climbable(r1, p.H)) { if (!pr.perch.length && !palm) ref.topH = Math.max(pr.topH, climbTop((k) => ref.radiusAt(k), 0.86)); trunkBody(p, ref, palm ? 'palm' : 'broad', nearBodies ? 3 : -1); perches(p, ref, palm ? 'palm' : 'broad'); }
    else if (p.H > 2) { const T = all[0]; ref.caps = []; let a = 0; while (a < T.pts.length - 1) { let b = Math.min(T.pts.length - 1, a + 1); while (b < T.pts.length - 1 && T.pts[b].distanceTo(T.pts[a]) < 0.9) b++; const s = physics.addStatic({ type: 'capsule', a: T.pts[a].clone(), b: T.pts[b].clone(), r: T.r[a], r2: T.r[b] }, { tag: 'trunk', walkable: false, rigid: nearBodies && T.pts[a].y - p.y < 3 }); ref.caps.push({ s, a: T.pts[a].clone(), b: T.pts[b].clone() }); a = b; } } else continue;
    if (!palm) ref.solid = registerLimbs(ctx, ref, family(all, all.slice(1).filter((l) => !l.root && l.pts.length > 1 && l.r[0] > 0.04)), bender(p, all), { range: 5 }); woods.push(ref); }
  const both = [...trees, ...woods];
  /** Leaf crowns as ellipsoids [x, y, z, rx, ry, rz, density] for the traced light (core/rt.js). */
  const crowns = plants.slice(0, nBark).filter((p) => p.g1 > p.g0).map((p) => { const cr = p.proto.crown, o = place(p, V(cr[0], cr[1], cr[2])), palm = p.kind === 'palm' || p.kind === 'mini', r = cr[3] * p.s * (palm ? 1.1 : 0.98); return [o.x, o.y, o.z, r, r * (palm ? 0.4 : 0.66), r, palm ? 0.45 : p.kind === 'elder' ? 0.55 : 0.6]; });
  const byId = new Map(trees.map((t) => [t.id, t])), resolveTree = (t) => (t == null ? null : typeof t === 'number' ? trees[t] : typeof t === 'string' ? byId.get(t) : t.push ? t : byId.get(t.id) || null);
  events.on('treeShake', ({ tree, dir, strength = 1 }) => resolveTree(tree)?.push(dir?.x ?? 1, dir?.z ?? 0, strength));
  const jolt = (pos, s) => { if (!pos) return; for (let i = 0; i < N; i++) { const p = plants[i]; if (p.kind === 'log') continue; const d = Math.hypot(pos.x - p.x, pos.z - p.z), r = (p.spec?.r ?? 0.3) + 0.9; if (d < r && pos.y < p.y + p.H + 1) { const k = sp[i], dv = (k[4] * s * 0.6 * k[0] * 6.283) / (d + 0.01); p.vx += (p.x - pos.x) * dv; p.vz += (p.z - pos.z) * dv; p.shake = Math.min(1.5, p.shake + 0.3 * s); } } };
  events.on('impact', ({ pos, strength = 1 }) => jolt(pos, Math.min(1.5, strength)));

  // ================================================================ the panther among the branches: weight on limbs, twigs pushed aside
  const BODY = [[0, 0.7, 0.82, 0.17], [0, 0.55, 0.36, 0.25], [0, 0.52, -0.04, 0.24], [0, 0.55, -0.42, 0.25], [0, 0.5, -0.95, 0.10], [0, 0.18, 0.36, 0.18]], bodyV = V(), onLimb = { ref: null, a: 0, b: 0, wa: 0, wb: 0, t: 0 }; // nose .. tail, front paws
  const active = new Map(); let rustleT = 0, brush = 0, landV = 0; // spray id -> [x,y,z, vx,vy,vz, agitation]
  events.on('land', ({ strength = 0.3 }) => { landV = Math.max(landV, strength); });
  events.on('catch', () => { landV = Math.max(landV, 0.55); });
  /** The limb under the feet, found on the live curves of trees close by. */
  function weigh(dt) { const pl = ctx.player, P2 = pl.pos; onLimb.t = 0; const hang = pl.mode === 'hang'; let best = hang ? 1.3 : 0.42; if (hang || (pl.mode === 'ground' && P2.y > L.height(P2.x, P2.z) + 0.7)) for (const t of both) { if (t.kind === 'palm' || t.kind === 'mini' || Math.hypot(P2.x - t.x, P2.z - t.z) > (t.kind === 'elder' ? 13 : t.plant.big ? 10 : 7)) continue; const p = t.plant; for (let li = 1; li < t.wood.length; li++) { const l = t.wood[li]; if (l.root || l.pts.length < 2 || l.r[0] < 0.06) continue; for (let k = 0; k < l.pts.length; k++) { const v = l.pts[k]; if (Math.abs(v.x - P2.x) > 1.2 || Math.abs(v.z - P2.z) > 1.2) continue; bend(p, tmp.copy(v), v.a, v.b, v.wa, v.wb); const d = Math.abs(tmp.distanceTo(P2) - l.r[k]); if (d < best) { best = d; onLimb.ref = t; onLimb.a = v.a; onLimb.b = v.b; onLimb.wa = v.wa; onLimb.wb = v.wb; onLimb.t = 1; } } } }
    if (onLimb.t) { const { a, b, wa, wb } = onLimb, s = landV > 0.12 ? landV * 2.6 : 0; if (a) { load[a] = kl[a] * Math.max(0.12, wa) * 1.2; if (s) { W[a * 3 + 1] -= s * kl[a] * (0.35 + wa) * Math.sqrt(kw[a]) * 0.5; ag[a] = Math.min(1.5, ag[a] + landV); } } if (b) { load[b] = kl[b] * Math.max(0.12, wb) * 1.4; if (s) { W[b * 3 + 1] -= s * kl[b] * (0.35 + wb) * Math.sqrt(kw[b]) * 0.5; ag[b] = Math.min(1.5, ag[b] + landV); } } if (s) { onLimb.ref.plant.shake = Math.min(1.5, onLimb.ref.plant.shake + landV * 0.4); burst(onLimb.ref.plant, Math.round(4 + landV * 8)); } }
    landV = 0; }
  function touch(dt) {
    const pl = ctx.player, g = pl.group; for (let k = 0; k < NB; k++) { const b = BODY[k], c = cat[k]; tmp.set(b[0], b[1], b[2]); if (g) tmp.applyQuaternion(g.quaternion).add(g.position); else tmp.applyAxisAngle(upv, pl.yaw).add(pl.pos); c.set(tmp.x, tmp.y, tmp.z, b[3] + 0.10); }
    bodyV.copy(pl.vel); const sp0 = bodyV.length(), cx = cat[2].x, cy = cat[2].y, cz = cat[2].z; brush *= Math.exp(-6 * dt); let any = active.size > 0;
    for (let i = 0; i < N; i++) { const p = plants[i]; if (p.g1 === p.g0) continue; const px = p.bx - cx, py = p.by - cy, pz = p.bz - cz, R2 = p.br + 1.8; if (px * px + py * py + pz * pz > R2 * R2) continue; for (let g2 = p.g0; g2 < p.g1; g2++) { const ex = gx[g2] - cx, ey = gy[g2] - cy, ez = gz[g2] - cz, r = gr[g2] + 1.9; if (gOff[g2] || ex * ex + ey * ey + ez * ez > r * r || gKind[g2].name === 'ivy') continue; const list = p.proto.groups[g2 - p.g0].list; for (let j = 0; j < list.length; j++) { const id = gStart[g2] + j; if (active.has(id)) continue; const o = id * 16, qx = clu[o] - cx, qyy = clu[o + 1] - cy, qz = clu[o + 2] - cz; if (qx * qx + qyy * qyy + qz * qz < 4.4) { active.set(id, new Float32Array(10)); any = true; } } } }
    if (!any) return; const n = Math.max(1, Math.ceil(dt / 0.017)), h = dt / n;
    for (const [id, s] of active) { const o = id * 16, Sc = clu[o + 3]; qa.set(clu[o + 4], clu[o + 5], clu[o + 6], clu[o + 7]); const kind = clu[o + 11]; tmp.set(0, kind === STREAM.vine ? -1.9 : 0, kind === STREAM.broad ? 0.6 : kind === STREAM.palm ? 1.8 : 0.1).multiplyScalar(Sc).applyQuaternion(qa); const pt = plants[clu[o + 8]]; tmp2.set(clu[o], clu[o + 1], clu[o + 2]); bend(pt, tmp2, clu[o + 12], clu[o + 13], clu[o + 14], clu[o + 15]);
      let tx = 0, ty = 0, tz = 0, hit = 0; for (const f of [0.45, 1]) { const x = tmp2.x + tmp.x * f + s[0] * f, y = tmp2.y + tmp.y * f + s[1] * f, z = tmp2.z + tmp.z * f + s[2] * f; for (let k = 0; k < NB; k++) { const c = cat[k], ax = x - c.x, ay = y - c.y, az = z - c.z, d = Math.hypot(ax, ay, az) + 1e-3, pen = c.w + 0.34 * Sc - d; if (pen > 0) { const w = pen / d / f; if (pen > hit) hit = pen; tx += ax * w * 0.55; ty += ay * w * 0.45; tz += az * w * 0.55; } } }
      if (hit) { tx += bodyV.x * 0.035 * Math.min(1, hit * 4); tz += bodyV.z * 0.035 * Math.min(1, hit * 4); const v = sp0 * Math.min(1, hit * 5); brush += v * dt * 3; s[6] = Math.min(1.4, s[6] + v * dt * 2.2); if (v > 2 && rf() < v * dt * 0.10) spawnAt(clu[o] + tmp.x, clu[o + 1] + tmp.y, clu[o + 2] + tmp.z, bodyV.x * 0.3, 0.6, bodyV.z * 0.3); }
      const lim = 0.75 * Sc, l = Math.hypot(tx, ty, tz); if (l > lim) { tx *= lim / l; ty *= lim / l; tz *= lim / l; } const w = hit ? 26 : 12.5 / (0.75 + 0.35 * Sc), w2 = w * w, c = hit ? 1.2 * w : 0.30 * w; // pushed: follows the body. Let go: swings back and overshoots a few times
      for (let q3 = 0; q3 < n; q3++) for (let k = 0; k < 3; k++) { s[3 + k] += (w2 * ((k === 0 ? tx + (hit ? s[0] * 0.35 : 0) : k === 1 ? ty + (hit ? s[1] * 0.35 : 0) : tz + (hit ? s[2] * 0.35 : 0)) - s[k]) - c * s[3 + k]) * h; s[k] += s[3 + k] * h; }
      s[6] *= Math.exp(-1.7 * dt); const e = id * 4; dis[e] = s[0]; dis[e + 1] = s[1]; dis[e + 2] = s[2]; dis[e + 3] = s[6];
      if (!hit && s[6] < 0.01 && Math.abs(s[0]) + Math.abs(s[1]) + Math.abs(s[2]) < 0.004 && near2(tmp2, cat[2]) > 5) { dis[e] = dis[e + 1] = dis[e + 2] = dis[e + 3] = 0; active.delete(id); } }
    distTex.needsUpdate = true; if ((rustleT -= dt) < 0 && brush > 0.35) { rustleT = 0.24 + 0.2 * rf(); events.emit('rustle', { pos: pl.pos, strength: clamp(brush * 0.35, 0.1, 1) }); } }
  events.on('rustle', (e) => ctx.audio?.play?.('rustle', e.pos, { gain: 0.10 + 0.3 * e.strength, rate: 0.9 + 0.4 * rf(), ref: 5 }));

  // ================================================================ leaves in the air, on the ground, on the water
  const FALL = q.tier === 'low' ? 120 : 240, fall = { p: new Float32Array(FALL * 3), v: new Float32Array(FALL * 3), a: new Float32Array(FALL * 4), life: new Float32Array(FALL), gnd: new Float32Array(FALL), wet: new Uint8Array(FALL), next: 0 }, fg = new THREE.InstancedBufferGeometry();
  fg.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 0.44, 0.03, 0.3, -0.44, 0.03, 0.3, 0.4, 0.05, 0.68, -0.4, 0.05, 0.68, 0, -0.06, 1], 3)); fg.setAttribute('normal', new THREE.Float32BufferAttribute(new Array(6).fill([0, 1, 0]).flat(), 3)); fg.setAttribute('aUv', new THREE.Float32BufferAttribute([0.5, 0, 0.94, 0.3, 0.06, 0.3, 0.9, 0.68, 0.1, 0.68, 0.5, 1], 2)); fg.setIndex([0, 2, 1, 1, 2, 4, 1, 4, 3, 3, 4, 5]);
  const fA = new THREE.InstancedBufferAttribute(new Float32Array(FALL * 4), 4), fB = new THREE.InstancedBufferAttribute(new Float32Array(FALL * 4), 4); fA.setUsage(THREE.DynamicDrawUsage); fB.setUsage(THREE.DynamicDrawUsage); fg.setAttribute('aPos', fA); fg.setAttribute('aRot', fB); fg.instanceCount = 0;
  const mFall = patch(new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, roughness: 0.7 }), 'fall', uni, (s) => { s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>\nattribute vec4 aPos,aRot; attribute vec2 aUv; varying vec3 vFuv; varying float vK; vec3 qr(vec4 q,vec3 v){ return v+2.*cross(q.xyz,cross(q.xyz,v)+q.w*v); }`).replace('#include <beginnormal_vertex>', 'vec3 objectNormal=qr(aRot,normal);').replace('#include <begin_vertex>', 'vK=fract(float(gl_InstanceID)*.377); vec3 transformed=aPos.xyz+qr(aRot,(position-vec3(0.,0.,.5))*vec3(.10,.14,.17)*(.75+.5*vK))*aPos.w; vFuv=vec3(aUv,float(gl_InstanceID%2));'); s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nuniform mediump sampler2DArray uFol; varying vec3 vFuv; varying float vK;').replace('#include <map_fragment>', 'vec4 ft=texture(uFol,vFuv); diffuseColor.rgb=mix(ft.rgb*1.15,mix(vec3(.40,.24,.05),vec3(.36,.12,.03),fract(vK*7.)),smoothstep(.35,.8,vK));'); });
  ctx.weatherize(mFall); const fallMesh = new THREE.Mesh(fg, mFall); fallMesh.frustumCulled = false; fallMesh.receiveShadow = true; fallMesh.name = 'falling'; root.add(fallMesh); const rf = rng(88), qf = new THREE.Quaternion(), qd = new THREE.Quaternion(), axis = V(); for (let i = 0; i < FALL; i++) fall.a[i * 4 + 3] = 1;
  function spawnAt(x, y, z, vx = 0, vy = 0, vz = 0) { const i = fall.next, o = i * 3; fall.next = (i + 1) % FALL; fall.p[o] = x; fall.p[o + 1] = y; fall.p[o + 2] = z; fall.v[o] = vx; fall.v[o + 1] = vy; fall.v[o + 2] = vz; fall.life[i] = 34; fall.wet[i] = 0; fall.gnd[i] = Math.max(L.height(x, z), L.waterLevel(x, z)); }
  function spawnLeaf(p) { if (p.g1 === p.g0 || p.proto.groups[0].list[0].kind !== 'broad') return; for (let k = 0; k < 4; k++) { const g = p.g0 + Math.floor(rf() * (p.g1 - p.g0)); if (gKind[g].name !== 'broad') continue; spawnAt(gx[g] + rf.range(-0.6, 0.6), gy[g] - 0.2, gz[g] + rf.range(-0.6, 0.6), p.vx * 0.5, 0, p.vz * 0.5); return; } }
  function burst(p, n) { for (let i = 0; i < n; i++) spawnLeaf(p); }
  let gustAcc = 0; const wv = { x: 0, z: 0 };
  function updateFalling(dt) {
    const wind = Math.hypot(env.wind.x, env.wind.z); gustAcc += dt * (0.7 + wind * (0.18 + 0.9 * env.gust)); while (gustAcc > 1) { gustAcc -= 1; for (let k = 0; k < 6; k++) { const p = plants[rf() < 0.25 ? 0 : Math.floor(rf() * nBark)]; if (Math.hypot(p.x - camera.position.x, p.z - camera.position.z) < 40) { spawnLeaf(p); break; } } }
    let n = 0; const A = fA.array, B = fB.array, pl = ctx.player; for (let i = 0; i < FALL; i++) { if (fall.life[i] <= 0) continue; const o = i * 3, k = i * 4; fall.life[i] -= dt; const P3 = fall.p, v = fall.v, down = P3[o + 1] <= fall.gnd[i] + 0.03;
      if (!down) { env.windAt(P3[o], P3[o + 2], wv); const f = 1 - Math.exp(-1.8 * dt), t = U.uTime.value, s = 0.8 + 0.6 * ((i * 0.37) % 1); v[o] += (wv.x * 0.75 + Math.sin(t * 2.3 * s + i) * 1.1 - v[o]) * f; v[o + 2] += (wv.z * 0.75 + Math.cos(t * 1.9 * s + i * 2) * 1.1 - v[o + 2]) * f; v[o + 1] += (-1.25 * s + 0.55 * Math.sin(t * 3.1 * s + i * 1.7) - v[o + 1]) * f; P3[o] += v[o] * dt; P3[o + 1] += v[o + 1] * dt; P3[o + 2] += v[o + 2] * dt; if ((ctx.time.frame + i) % 6 === 0) { const w = L.waterLevel(P3[o], P3[o + 2]), h = L.height(P3[o], P3[o + 2]); fall.gnd[i] = Math.max(h, w); fall.wet[i] = w > h ? 1 : 0; }
        axis.set(Math.sin(i * 3.1), 0.7, Math.cos(i * 1.7)).normalize(); qd.setFromAxisAngle(axis, dt * (1.6 + 2.2 * s)); qf.fromArray(fall.a, k).premultiply(qd).normalize().toArray(fall.a, k); }
      else { let y = fall.gnd[i]; if (fall.wet[i]) { env.windAt(P3[o], P3[o + 2], wv); P3[o] += wv.x * 0.035 * dt; P3[o + 2] += wv.z * 0.035 * dt; y = physics.waterAt(P3[o], P3[o + 2]); } // floats and drifts
        else { const dx = P3[o] - pl.pos.x, dz = P3[o + 2] - pl.pos.z, d2 = dx * dx + dz * dz, sp1 = Math.hypot(pl.vel.x, pl.vel.z); if (d2 < 0.5 && sp1 > 3.5 && Math.abs(pl.pos.y - y) < 0.5) { v[o] = pl.vel.x * 0.35 + dx * 2; v[o + 1] = 1.2 + sp1 * 0.12; v[o + 2] = pl.vel.z * 0.35 + dz * 2; P3[o + 1] = y + 0.06; } } // kicked up by a running cat
        if (P3[o + 1] <= y + 0.05) P3[o + 1] = y + 0.022; qd.setFromAxisAngle(upv, i); qf.fromArray(fall.a, k).slerp(qd, 1 - Math.exp(-8 * dt)).toArray(fall.a, k); if (fall.life[i] > 26) fall.life[i] = 26; }
      const e = n * 4; A[e] = P3[o]; A[e + 1] = P3[o + 1]; A[e + 2] = P3[o + 2]; A[e + 3] = clamp(fall.life[i] / 1.2); for (let c = 0; c < 4; c++) B[e + c] = fall.a[k + c]; n++; }
    fg.instanceCount = n; if (n) { fA.clearUpdateRanges(); fA.addUpdateRange(0, n * 4); fB.clearUpdateRanges(); fB.addUpdateRange(0, n * 4); fA.needsUpdate = fB.needsUpdate = true; } fallMesh.visible = n > 0; }

  mark('setup');
  const lantern = createLantern(ctx, { root, rest: place(climb[0], V(...protos.elder.lantern.p)), follow: (out) => bend(climb[0], out, climb[0].l0 + protos.elder.lantern.w[0], 0, protos.elder.lantern.w[1], 0), cat });
  const tex = await leafTextures(ctx, pause), grass = await createGrass(ctx, { root, trees: L.CLIMB_TREES, tex, forest }); await pause();
  const feet = []; for (const p of plants) { if (p.proto.rockGeo === undefined && !p.proto.name) continue; if (p.kind === 'log') for (const k of [-0.4, 0, 0.4]) feet.push([p.x + Math.cos(p.yaw) * k * p.proto.L, p.z - Math.sin(p.yaw) * k * p.proto.L, 0.35]); else feet.push([p.x, p.z, p.kind === 'elder' ? 2.9 : p.proto.radius(Math.min(0.5, p.proto.H * 0.1)) * p.s * 1.75]); } // what stands where, for the undergrowth
  const flora = await createFlora(ctx, { spots: feet, forest, tex, grass, hanging }); mark('flora');

  // ================================================================ per frame
  const fr = new THREE.Frustum(), pm = new THREE.Matrix4(), planes = fr.planes, inside = (x, y, z, r) => { for (let i = 0; i < 5; i++) { const p = planes[i]; if (p.normal.x * x + p.normal.y * y + p.normal.z * z + p.constant < -r) return false; } return true; };
  const emit = (l, id, f) => { l.a[l.n++] = f >= 0 ? id + 1 + Math.min(f, 0.997) : -(id + 1 + Math.min(-f, 0.997)); };
  const stats = { clusters: nClu, groups: nGrp, plants: N, springs: nS, counts, lists, load: 0 }, LIMB_R = { low: 24, medium: 34 }[q.tier] ?? 42; // beyond this limbs only follow the trunk
  function limbSprings(p, dt, ax, az, n, h) { // the limbs of one tree. ax, az = how the trunk accelerates: limbs lag behind and whip after it
    const t = U.uTime.value, storm = env.storm ?? 0, frame = ctx.time.frame; for (let k = p.l0, e = k + p.proto.springs.length; k < e; k++) { const o = k * 3, par = kp[k] * 3; if ((k + (frame >> 1)) % 4 === 0) { env.windAt(kx[k], kz[k], wv); vx[k] = wv.x; vz[k] = wv.z; } const l = Math.hypot(vx[k], vz[k]) + 1e-4, a = Math.min(kmax[k] * 0.8, kt[k] * Math.pow(l / 7, 1.6) * (1 + 0.4 * storm)), u = 0.75 + 0.45 * Math.sin(t * 1.3 + kr[k]) + 0.25 * Math.sin(t * 2.9 + kr[k] * 2.3), ex = (vx[k] / l) * a * u, ez = (vz[k] / l) * a * u, ey = -load[k] + a * 0.45 * Math.sin(t * 1.9 + kr[k] * 1.7) - a * 0.15, w2 = kw[k], c = kc[k], bx = ax * kh[k] * 0.7 + (par ? W[par] * 0.8 : 0), by = par ? W[par + 1] * 0.8 : 0, bz = az * kh[k] * 0.7 + (par ? W[par + 2] * 0.8 : 0);
      for (let s = 0; s < n; s++) { W[o] += (w2 * (ex - D[o]) - c * W[o] - bx) * h; W[o + 1] += (w2 * (ey - D[o + 1]) - c * W[o + 1] - by) * h; W[o + 2] += (w2 * (ez - D[o + 2]) - c * W[o + 2] - bz) * h; D[o] += W[o] * h; D[o + 1] += W[o + 1] * h; D[o + 2] += W[o + 2] * h; }
      const m = Math.hypot(D[o], D[o + 1], D[o + 2]); if (m > kmax[k]) { const f = kmax[k] / m; D[o] *= f; D[o + 1] *= f; D[o + 2] *= f; W[o] *= 0.7; W[o + 1] *= 0.7; W[o + 2] *= 0.7; } load[k] = 0; const v = Math.hypot(W[o], W[o + 1], W[o + 2]); ag[k] = Math.max(ag[k] * Math.exp(-1.6 * dt), Math.min(1, v * 0.35)); const q3 = k * 4; lim[q3] = D[o]; lim[q3 + 1] = D[o + 1]; lim[q3 + 2] = D[o + 2]; lim[q3 + 3] = ag[k]; } }
  function springs(dt) {
    const storm = env.storm ?? 0, n = Math.max(1, Math.ceil(dt / 0.02)), h = dt / n, pl = ctx.player, ps = Math.hypot(pl.vel.x, pl.vel.z), qx = camera.position.x, qz = camera.position.z; weigh(dt);
    for (let i = 0; i < N; i++) { const p = plants[i], k = sp[i]; if (!k[2]) continue; env.windAt(p.x, p.z, wv); p.wx = wv.x; p.wz = wv.z; const l = (p.wl = Math.hypot(wv.x, wv.z) + 1e-4), mx = k[3] * p.H, tp = mx * Math.tanh((k[2] * Math.pow(l / 10, 1.7) * (1 + 0.25 * storm)) / mx), ex = (wv.x / l) * tp, ez = (wv.z / l) * tp, w = k[0] * 6.283, c = 2 * k[1] * w, v0 = p.vx, v1 = p.vz;
      if (i >= nBark && ps > 0.3) { const dx = p.x - pl.pos.x, dz = p.z - pl.pos.z, d2 = dx * dx + dz * dz; if (d2 < 2.2 && Math.abs(pl.pos.y - p.y) < 1.5) { const d = Math.sqrt(d2) + 0.05, a = (1.5 - d) * ps * 6 * dt; p.vx += (dx / d) * a; p.vz += (dz / d) * a; p.shake = Math.min(0.9, p.shake + ps * dt * 0.7); } }
      for (let s = 0; s < n; s++) { p.vx += (w * w * (ex - p.Bx) - c * p.vx) * h; p.vz += (w * w * (ez - p.Bz) - c * p.vz) * h; p.Bx += p.vx * h; p.Bz += p.vz * h; }
      const m = Math.hypot(p.Bx, p.Bz), li = mx * 1.35; if (m > li) { p.Bx *= li / m; p.Bz *= li / m; p.vx *= 0.6; p.vz *= 0.6; } p.shake *= Math.exp(-1.5 * dt);
      if (p.proto.springs.length) { const away = Math.min(Math.hypot(p.x - qx, p.z - qz), Math.hypot(p.x - pl.pos.x, p.z - pl.pos.z)) - p.br * 0.5; if (away < 9 || (p.vis && away < 14)) limbSprings(p, dt, (p.vx - v0) / dt, (p.vz - v1) / dt, n, h); else if (p.vis && away < LIMB_R && ((ctx.time.frame + i) & 1)) limbSprings(p, dt * 2, (p.vx - v0) / dt, (p.vz - v1) / dt, n, Math.min(h * 2, 0.036)); }
      const o = i * 4; tre[o] = p.Bx; tre[o + 1] = p.Bz; tre[o + 2] = p.shake; tre[o + 3] = 0.1 * env.rain; const o3 = (TREE_W * 3 + i) * 4; tre[o3] = p.wx; tre[o3 + 1] = p.wz; }
    limbTex.needsUpdate = true;
    for (const t of both) { const p = t.plant, live = t.index < trees.length || Math.hypot(pl.pos.x - t.x, pl.pos.z - t.z) < 14; if (!live && !t.live && ctx.time.frame > 2) continue; t.live = live; for (const c of t.caps) { bendPoint(c.s.a.copy(c.a), p.x, p.y, p.z, p.H, p.Bx, p.Bz); bendPoint(c.s.b.copy(c.b), p.x, p.y, p.z, p.H, p.Bx, p.Bz); } for (const q2 of t.perches) bend(p, q2.pos.copy(q2.rest), q2.a || 0, 0, q2.w || 0, 0); if (t.nest) { bendPoint(t.nest.s.c.copy(t.nest.rest), p.x, p.y, p.z, p.H, p.Bx, p.Bz); t.perches[0].pos.copy(t.nest.s.c).y += 0.3; } if (t.index < trees.length) t.solid?.update(); if (t.fill && t.solid.live !== false) for (const f of t.fill) { bend(p, tmp.copy(f.o), f.a, f.b, f.wa, f.wb); f.s.a.copy(tmp).sub(f.d); f.s.b.copy(tmp).add(f.d); physics.moveStatic(f.s); if (f.bark) f.s.bb.max.y += 3; /* bumping into the collar means climbing the trunk, not hopping over a stone */ } }
    for (const t of woods) t.solid?.update();
  }
  const BLOD = { giant: [15, 34, 72], elder: [15, 34, 70], broad: [9, 21, 44], small: [7, 16, 34], palm: [10, 24, 50], mini: [8, 18, 38], log: [9, 22, 60] };
  function select(dt, keep = false) { // keep: another camera looks at the same frame (mirrors), levels stay as they are
    camera.updateMatrixWorld(); pm.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse); fr.setFromProjectionMatrix(pm); for (const l of lists) l.n = 0; const cx = camera.position.x, cy = camera.position.y, cz = camera.position.z;
    const K = q.trees * q.detail * (0.5543 / Math.tan((camera.fov * Math.PI) / 360)), sr = q.shadowRange, sd = env.sunDir, px = ctx.player.pos.x, py = ctx.player.pos.y, pz = ctx.player.pos.z; for (const n of kindNames) { const o = kinds[n].L[1]; if (o && o.m.material !== mCard) o.m.material = kinds[n].d[0] * K < 7.5 ? mLeaf : mFar; } /* a cat between two levels still parts the leaves */
    for (let i = 0; i < N; i++) { const p = plants[i], dx = p.bx - cx, dy = p.by - cy, dz = p.bz - cz, d = Math.sqrt(dx * dx + dy * dy + dz * dz), vis = inside(p.bx, p.by, p.bz, p.br); if (!keep) p.vis = vis;
      if (i < nBark && !keep && !p.cut) { // bark: switch levels with a short dithered cross-fade
        const B = BLOD[p.big ? 'giant' : p.kind], n = p.proto.gid.length, e = Math.max(Math.hypot(p.x - cx, p.z - cz) - (p.kind === 'elder' ? 3 : 0), d - p.br * 0.75) / K; let want = 0; while (want < n - 1 && e > B[want] * (p.lod > want ? 0.92 : 1)) want++;
        if (want !== p.lod && p.fade >= 1) { if (vis && Math.abs(want - p.lod) < 2) { /* a cut of the camera needs no fade */ batch.setGeometryIdAt(i * 2 + 1, p.proto.gid[p.lod]); batch.setVisibleAt(i * 2 + 1, true); p.fade = 0; } p.lod = want; batch.setGeometryIdAt(i * 2, p.proto.gid[want]); }
        if (p.fade < 1) { p.fade = Math.min(1, p.fade + dt * 3); if (p.fade >= 1) batch.setVisibleAt(i * 2 + 1, false); tre[(TREE_W * 5 + i) * 4 + 2] = p.fade; } }
      if (vis) for (let g = p.g0; g < p.g1; g++) { const G = gKind[g], ex = gx[g] - cx, ey = gy[g] - cy, ez = gz[g] - cz, e = (Math.sqrt(ex * ex + ey * ey + ez * ez) / K) * gs[g]; if (e > G.out || (e * K > gs[g] * gr[g] * 1.5 && !inside(gx[g], gy[g], gz[g], gr[g] + 0.7))) continue;
          const s = gStart[g], c = gCount[g], LL = G.L, last = LL.length - 1, D0 = G.d, D1 = G.d1; let lv = 0; while (lv < last && e > D1[lv]) lv++; let f = lv < last && e > D0[lv] ? 1 - (e - D0[lv]) / (D1[lv] - D0[lv]) : 1; if (e > G.out * 0.85) f = Math.min(f, (G.out - e) / (G.out * 0.15)); // f = share of leaves this level still shows, the next one shows the rest
          if (G.far && lv === last) emit(LL[last], gFar[g], 1); else { const A = LL[lv], both = lv < last && e > D0[lv], Z = both && !(G.far && lv + 1 === last) ? LL[lv + 1] : null; for (let j = s; j < s + c; j++) { emit(A, j, f); if (Z) emit(Z, j, -f); } if (both && !Z) emit(LL[last], gFar[g], -f); } }
      // shadow casters: anything whose shadow can fall inside the light box around the player, whether or not it is on screen
      if (p.g1 > p.g0) { const sx = p.bx - px, sy = p.by - py, sz = p.bz - pz, a = sx * sd.x + sy * sd.y + sz * sd.z, pr2 = sx * sx + sy * sy + sz * sz - a * a, li = sr * 1.25 + p.br; if (pr2 < li * li) for (let g = p.g0; g < p.g1; g++) { const G = gKind[g]; if (!G.SH) continue; const ex = gx[g] - px, ey = gy[g] - py, ez = gz[g] - pz, al = ex * sd.x + ey * sd.y + ez * sd.z, e2 = ex * ex + ey * ey + ez * ez - al * al; if (e2 > (sr * 1.42 + 2) ** 2) continue; if (G.SF && e2 > SH_NEAR2 * q.trees * q.trees * 0.75) emit(G.SF, gFar[g], 1); else for (let j = gStart[g]; j < gStart[g] + gCount[g]; j++) emit(G.SH, j, 1); } } }
    treeTex.needsUpdate = true; for (const l of lists) { if (!l.shadow) l.g.instanceCount = l.n; l.m.visible = l.n > 0; if (l.n) { l.at.clearUpdateRanges(); l.at.addUpdateRange(0, l.n); l.at.needsUpdate = true; } }
  }
  const SH_NEAR2 = 13 * 13; let strip = 0; const api = (ctx.plants = { trees, woods, crowns, stats, group: root, grass, lantern, bend, uni, active, springs: { D, W, kl, kw }, inner: { plants, nBark, N, batch, place, slot, clu, cluTex, tre, treeTex, TREE_W, CLU_W, gx, gy, gz, gr, gs, gStart, gCount, gFar, gKind, gOff, mBark, mBarkFar, mBarkD, spawnAt, sp } /* for laser/: what a cut has to change */, parts: { springs, touch, select, updateFalling, solid: () => { for (const t of trees) t.solid?.update(); for (const t of woods) t.solid?.update(); } },
    update(dt) { const wind = Math.hypot(env.wind.x, env.wind.z), T = env.temperature, goal = 0.3 * smoothstep(9, 17, wind * (1 + 0.3 * env.gust)); strip += (goal - strip) * (1 - Math.exp(-dt * (goal > strip ? 0.06 : 0.012))); uni.uStrip.value = strip; uni.uCold.value = smoothstep(12, -2, T); uni.uHeat.value = smoothstep(33, 42, T); uni.uDroop.value = 0.32 * uni.uCold.value + 0.12 * uni.uHeat.value + 0.18 * U.uSnow.value;
      springs(dt); touch(dt); select(dt); updateFalling(dt); lantern.update(dt); grass.update(dt); flora.update(dt); },
    /** Only list what ctx.camera sees now, nothing moves. For a second view in the same frame (world/mirror.js). */
    list() { select(0, true); grass.update(0); flora.list(0.5); },
    /** Triangles and instances drawn last frame, per list (for the bench). */
    report() { const o = {}; let t = 0, sh = 0; for (const l of lists) { if (!l.n) continue; o[l.m.name] = [l.n, l.n * l.tris]; if (l.shadow) sh += l.n * l.tris; else t += l.n * l.tris; } let b = 0, bv = 0; for (let i = 0; i < nBark; i++) { const p = plants[i], ti = p.proto.tris[p.lod]; if (inside(p.bx, p.by, p.bz, p.br)) { b += ti; bv++; } } o.bark = [bv, b]; o.grass = grass.report(); o.flora = flora.report(); o.total = { main: Math.round(t + b + o.grass.tris), shadowLeaves: sh, shadowBark: stats.barkShadow, strip: +strip.toFixed(3), touched: active.size }; return o; } });
  events.on('quality', (nq) => { q = nq; }); mark('grass'); stats.load = lap.join(' '); return api;
}
