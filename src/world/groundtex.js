// Eight tiling ground/rock texture sets, synthesised on the GPU at load into two texture arrays.
//   albedo array: rgb = sqrt(linear albedo), a = height 0..1
//   normal array: rg = tangent normal xy, b = moment, a = cavity AO.  moment*MOMENT = roughness^4 + |normal.xy|^2: it filters linearly through the mips, so
//                 ROUGH(texel) = (moment*MOMENT - |mean normal.xy|^2)^(1/4) gives far ground the roughness of all the bumps that no longer resolve (nothing sparkles)
//   height array: r8 copy of the height, for relief marching (a quarter of the bandwidth)
//   micro array:  five close-up layers at about 0.3 mm per texel. rg = normal xy, b = brightness (0.5 = unchanged, exact mean), a = tint (0 warm .. 1 cool)
// Used by terrain.js and rocks.js through ctx.groundTex (created on first call).
import * as THREE from 'three';

export const LAYER = { sand: 0, grass: 1, litter: 2, dirt: 3, cliff: 4, gravel: 5, granite: 6, moss: 7 };
/** metres covered by one repeat of each layer */
export const TILE = [2.6, 1.9, 2.1, 2.6, 7.0, 2.4, 2.2, 1.3];
/** bump depth of each layer in metres (peak to valley) */
export const DEPTH = [0.013, 0.045, 0.035, 0.032, 0.42, 0.045, 0.03, 0.035];
/** mean height 0..1 of each layer: this level of the relief lies on the mesh surface, where the paws stand */
export const PIVOT = [0.55, 0.62, 0.60, 0.42, 0.42, 0.40, 0.60, 0.55];
export const MICRO = { sand: 0, soil: 1, leaf: 2, rock: 3, moss: 4 };
/** metres covered by one repeat of each micro layer */
export const MTILE = [0.30, 0.36, 0.30, 0.42, 0.28];
/** bump depth of the micro layers in metres */
const MDEPTH = [0.0010, 0.0020, 0.0007, 0.0014, 0.0016];
export const MOMENT = 1.75;
/** texels across one repeat that the GPU really reads: Medium and Low sit on the half-size mip level (pipeline._sharp), and textureLod counts from there */
export const texelsRead = (res, q) => (res * (q.tex < 1 && res >= 512 ? 0.5 : 1)).toFixed(1);
/** GLSL: turns a normal-array texel into xy = normal -1..1, z = roughness, w = AO */
export const NRM_DECODE = `vec4 gtN(vec4 n){ n.xy=n.xy*2.-1.; n.z=sqrt(sqrt(clamp(n.z*${MOMENT.toFixed(2)}-dot(n.xy,n.xy),.004,1.))); return n; }`;

const LIB = /* glsl */`
precision highp float; precision highp int; varying vec2 vUv; uniform int uL;
#define TAU 6.2831853
vec3 h3(ivec2 c,int s){ uvec3 v=uvec3(uint(c.x+977),uint(c.y+3331),uint(s+71))*1664525u+1013904223u; v.x+=v.y*v.z;v.y+=v.z*v.x;v.z+=v.x*v.y; v^=v>>16u; v.x+=v.y*v.z;v.y+=v.z*v.x;v.z+=v.x*v.y; return vec3(v>>8u)/16777215.; }
ivec2 wr(vec2 c,float n){ return ivec2(mod(c+.01,n)); }
float gn(vec2 p,float n,int s){ vec2 i=floor(p),f=p-i,u=f*f*f*(f*(f*6.-15.)+10.); vec4 r;
  for(int k=0;k<4;k++){ vec2 o=vec2(k&1,k>>1); float a=h3(wr(i+o,n),s).x*TAU; r[k]=dot(vec2(cos(a),sin(a)),f-o); } return 1.5*mix(mix(r.x,r.y,u.x),mix(r.z,r.w,u.x),u.y); }
float fb(vec2 uv,float n,int oct,int s){ float a=.5,r=0.; for(int i=0;i<8;i++){ if(i>=oct) break; r+=a*gn(uv*n,n,s+i); n*=2.; a*=.5; } return r; }
float rdg(vec2 uv,float n,int oct,int s){ float a=.5,r=0.; for(int i=0;i<7;i++){ if(i>=oct) break; r+=a*(1.-abs(gn(uv*n,n,s+i))*1.6); n*=2.; a*=.5; } return r; }
// voronoi: x=F1, y=distance to cell border, zw=random id
vec4 vor(vec2 p,vec2 n,int s,float jit){ vec2 i=floor(p),f=p-i,mg,mr; float md=9.; vec2 id; for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){ vec2 g=vec2(x,y); vec3 r=h3(ivec2(mod(i+g+.01,n)),s); vec2 d=g+.5+(r.xy-.5)*jit-f; float q=dot(d,d); if(q<md){ md=q; mr=d; mg=g; id=r.zx; } }
  float b=9.; for(int y=-2;y<=2;y++)for(int x=-2;x<=2;x++){ vec2 g=mg+vec2(x,y); vec3 r=h3(ivec2(mod(i+g+.01,n)),s); vec2 d=g+.5+(r.xy-.5)*jit-f; if(dot(mr-d,mr-d)>1e-5) b=min(b,dot(.5*(mr+d),normalize(d-mr))); } return vec4(sqrt(md),b,id); }
`;
const HEIGHT = LIB + /* glsl */`
// grass blades / needles: keeps the topmost one. m = (id, t along, edge)
void blades(vec2 uv,float n,int s,float len,float wid,float lift,inout float h,inout vec3 m){ vec2 p=uv*n+fract(float(s)*vec2(.377,.619)),i=floor(p); for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){ vec2 c=i+vec2(x,y); vec3 r=h3(wr(c,n),s),q=h3(wr(c,n),s+91); vec2 d=p-c-.12-.76*r.xy; float a=r.z*TAU,ca=cos(a),sa=sin(a); d=vec2(ca*d.x+sa*d.y,-sa*d.x+ca*d.y); float L=len*(.65+.5*q.z),t=d.x/L+.5; if(t<0.||t>1.) continue; float yy=d.y+(q.x-.5)*.9*(t-.4)*(t-.4)*L; float w=wid*pow(1.-t,.6)*smoothstep(0.,.12,t); float e=abs(yy)/max(w,1e-4); if(e>1.) continue; float hh=lift*(.35+.65*q.y)+.32*sin(t*2.6)+.05*(1.-e*e); if(hh>h){ h=hh; m=vec3(q.x*.5+r.x*.5,t,e); } } }
void leaves(vec2 uv,float n,int s,float len,float asp,float lift,inout float h,inout vec3 m){ vec2 p=uv*n+fract(float(s)*vec2(.377,.619)),i=floor(p); for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){ vec2 c=i+vec2(x,y); vec3 r=h3(wr(c,n),s),q=h3(wr(c,n),s+57); vec2 d=p-c-.12-.76*r.xy; float a=r.z*TAU,ca=cos(a),sa=sin(a); d=vec2(ca*d.x+sa*d.y,-sa*d.x+ca*d.y); float L=len*(.6+.5*q.z),t=d.x/L+.5; if(t<-.12||t>1.) continue; float yy=d.y+(q.x-.5)*.5*(t-.5)*(t-.5)*L; float w=t<0.?.012:asp*L*pow(sin(3.14159*pow(clamp(t,0.,1.),.72)),.85)*(1.+.05*sin(t*60.)); float e=abs(yy)/max(w,1e-4); if(e>1.) continue;
   float hh=lift*q.y+.16*e*e*(q.x-.2)+.10*sin(t*3.1+q.z*3.)+.05*smoothstep(.12,0.,abs(yy)/(asp*L))-.02*smoothstep(.55,1.,sin((t*14.-e*3.5)*TAU*.5)); if(hh>h){ h=hh; m=vec3(q.x*.6+r.y*.4,t,e); } } }
void main(){ vec2 uv=vUv; float h=0.; vec3 m=vec3(0.); vec3 g=h3(ivec2(gl_FragCoord.xy),5);
  if(uL==0){ // beach sand: wind ripples, footworn lumps, grains, shell grit
    float w=fb(uv,4.,4,1); float ph=uv.y*17.+uv.x*4.+w*2.1; float s=sin(TAU*ph); float rip=pow(.5+.5*sin(TAU*ph+.75*s),1.25); float mk=smoothstep(-.22,.3,fb(uv,2.,3,9)); rip*=.35+.65*mk;
    float ph2=uv.x*23.-uv.y*6.+fb(uv,5.,3,14)*2.; rip+=.22*(1.-mk)*(.5+.5*sin(TAU*ph2));
    h=.30+.34*rip+.42*fb(uv,3.,5,20)+.10*fb(uv,48.,3,33)+.055*(g.x-.5);
    vec4 v=vor(uv*46.,vec2(46.),3,1.); float r=.18+.2*v.w; if(v.z>.955&&v.x<r){ float k=sqrt(max(0.,1.-v.x*v.x/r/r)); h+=.28*k; m=vec3(1.,v.w,k); } m.z=max(m.z,rip*.5); if(m.x<.5) m.y=g.y;
  } else if(uL==1){ // short grass and soil
    float soil=.10+.12*fb(uv,8.,5,2)+.03*g.x; h=soil; m=vec3(0.,-1.,0.); float d=.5+.9*fb(uv,3.,3,40);
    blades(uv,11.,100,1.25,.055,.22+.1*d,h,m); blades(uv,13.,110,1.25,.06,.32+.12*d,h,m); blades(uv,17.,120,1.3,.07,.38+.16*d,h,m); blades(uv,19.,130,1.3,.075,.46+.2*d,h,m); blades(uv,23.,140,1.3,.085,.46+.25*d,h,m); blades(uv,21.,145,1.3,.09,.40+.25*d,h,m); blades(uv,26.,147,1.3,.1,.34+.2*d,h,m); blades(uv,29.,150,1.3,.1,.5+.25*d,h,m); blades(uv,15.,160,1.3,.055,.6+.2*d,h,m);
    if(m.y>=0.) m.y=.02+.98*m.y; h=h*.85;
  } else if(uL==2){ // leaf litter
    h=.05+.1*fb(uv,10.,5,2)+.03*g.x; m=vec3(0.,-1.,0.); leaves(uv,17.,200,1.25,.2,.16,h,m); leaves(uv,13.,210,1.3,.17,.26,h,m); leaves(uv,11.,220,1.25,.24,.36,h,m); leaves(uv,9.,230,1.25,.15,.46,h,m); leaves(uv,8.,240,1.2,.21,.56,h,m);
    vec3 b=vec3(-1.); float t=0.; blades(uv,4.,250,1.5,.018,.35,t,b); if(b.x>=0.&&t+.25>h){ h=t+.25; m=vec3(2.+b.x,b.y,b.z); }
  } else if(uL==3){ // trodden dirt with grit and small stones
    float c=smoothstep(.06,.0,vor(uv*7.+.35*vec2(fb(uv,7.,3,60),fb(uv,7.,3,66)),vec2(7.),8,1.).y)*smoothstep(-.05,.25,fb(uv,3.,3,71));
    h=.36+.40*fb(uv,3.,6,3)+.05*(g.x-.5)-.24*c; m=vec3(0.,c,g.y);
    vec4 v=vor(uv*21.,vec2(21.),13,.9); float r=(.16+.2*v.w)*(1.+.35*gn(uv*63.,63.,90)); if(v.z>.86&&v.x<r){ float k=sqrt(1.-v.x*v.x/r/r); float hh=h+.42*k*r/.4; h=hh; m=vec3(1.,v.w,k); } v=vor(uv*52.,vec2(52.),17,.9); r=.2+.22*v.w; if(m.x<.5&&v.z>.6&&v.x<r){ float k=sqrt(1.-v.x*v.x/r/r); h+=.17*k; m=vec3(1.,v.w,k); }
  } else if(uL==4){ // layered sea-cliff rock. v axis = up
    vec2 w=vec2(fb(uv,3.,4,5),fb(uv,4.,5,6)); float y=uv.y*8.+w.y*1.1+w.x*.5; float bi=floor(y),bf=y-bi; vec3 r=h3(ivec2(0,int(mod(bi,8.))),4),r1=h3(ivec2(0,int(mod(bi+1.,8.))),4); float ed=smoothstep(.72,1.,bf+.25*fb(uv,24.,3,46)); float led=mix(r.x,r1.x,ed);
    float y2=uv.y*30.+w.y*4.+.5*fb(uv,10.,3,47); float b2=floor(y2),f2=y2-b2; float t0=h3(ivec2(3,int(mod(b2,30.))),6).x,t1=h3(ivec2(3,int(mod(b2+1.,30.))),6).x; float fine=mix(t0,t1,smoothstep(.65,1.,f2));
    vec4 v=vor(vec2(uv.x*5.,uv.y*8.)+w*1.3,vec2(5.,8.),11,.9),v2=vor(vec2(uv.x*13.,uv.y*30.)+w*vec2(2.2,4.),vec2(13.,30.),12,.95); float cm=smoothstep(-.12,.22,fb(uv,4.,4,48)); float ck=smoothstep(.028,0.,v.y)*cm,ck2=smoothstep(.05,0.,v2.y)*smoothstep(-.05,.25,fb(uv,6.,3,49));
    float rg=rdg(uv,6.,7,30),f=fb(uv,5.,7,31); h=.12+.36*led+.13*fine*(.4+r.y)+.10*v.z+.07*v2.z+.26*(rg-.62)+.24*f-.20*ck-.08*ck2+.03*(g.x-.5); m=vec3(mix(r.y,r1.y,ed)*.65+.35*fine,clamp(ck+ck2*.45,0.,1.),fb(uv,7.,5,44)*.5+.5);
  } else if(uL==5){ // rounded beach gravel, three sizes
    h=.12+.1*fb(uv,9.,4,2)+.05*g.x; m=vec3(0.,0.,-1.); for(int k=0;k<3;k++){ float n=k==0?34.:(k==1?19.:9.); vec4 v=vor(uv*n+.12*vec2(gn(uv*n*2.,n*2.,80+k),gn(uv*n*2.,n*2.,83+k)),vec2(n),70+k,.95); float th=k==0?.1:(k==1?.45:.68); if(v.z<th) continue; float R=.40+.17*v.w; float e=min(clamp(v.y/(.20+.12*v.w),0.,1.),clamp((R-v.x)/(R*.75),0.,1.)); e=mix(e,e*(1.+.0*v.z),1.); float k2=sqrt(e*(2.-e)); float hh=(.12+.14*float(k))+k2*(.16+.13*float(k)); if(e>.03&&hh>h){ h=hh; m=vec3(v.w,v.z,k2); } }
  } else if(uL==6){ // weathered granite
    vec2 w=vec2(fb(uv,3.,4,5),fb(uv,3.,4,8)); vec4 v=vor(uv*3.+w*.8,vec2(3.),21,.95); float ck=smoothstep(.03,0.,v.y)*smoothstep(-.1,.2,fb(uv,2.,3,60)); float pit=smoothstep(.34,.1,vor(uv*30.,vec2(30.),23,1.).x)*smoothstep(0.,.3,fb(uv,5.,3,61));
    h=.55+.42*fb(uv,2.,7,3)+.16*(rdg(uv,8.,5,30)-.62)-.34*ck-.14*pit+.05*(g.x-.5); m=vec3(ck,pit,fb(uv,6.,5,77)*.5+.5);
  } else { // cushion moss
    vec4 v=vor(uv*9.+.3*vec2(fb(uv,9.,3,1),fb(uv,9.,3,4)),vec2(9.),31,.9),q=vor(uv*24.,vec2(24.),32,.95); float d=1.-clamp(v.x/.75,0.,1.); h=.22+.42*sqrt(d)+.16*(1.-q.x)+.2*fb(uv,40.,3,9); m=vec3(v.z,q.z,0.); float hb=h; vec3 mb=m; float t=0.; vec3 b=vec3(-1.); blades(uv,37.,300,1.3,.1,.5,t,b); if(b.x>=0.){ h+=.13*t; m.z=t; }
  }
  gl_FragColor=vec4(h,m); }`;
const COLOR = LIB + /* glsl */`
uniform sampler2D tH; uniform float uTexel,uSlope,uBlur;
vec3 ramp(float t,vec3 a,vec3 b,vec3 c){ return t<.5?mix(a,b,t*2.):mix(b,c,t*2.-1.); }
uniform int uOut;
void main(){ vec2 uv=vUv; vec4 q=texture2D(tH,uv); float h=q.x; vec3 m=q.yzw; vec3 g=h3(ivec2(gl_FragCoord.xy),7);
  float hx=texture2D(tH,uv+vec2(uTexel,0.)).x-texture2D(tH,uv-vec2(uTexel,0.)).x,hy=texture2D(tH,uv+vec2(0.,uTexel)).x-texture2D(tH,uv-vec2(0.,uTexel)).x;
  float blur=0.,b2=0.; for(int i=0;i<8;i++){ float a=float(i)*.7854; vec2 d=vec2(cos(a),sin(a)); blur+=texture2D(tH,uv+d*uBlur*5.).x; b2+=texture2D(tH,uv+d*uBlur*16.).x; } float cav=clamp(1.-(max(0.,blur/8.-h)*2.6+max(0.,b2/8.-h)*1.6),0.,1.);
  if(uOut==1){ vec2 n=-vec2(hx,hy)*uSlope; vec3 N=normalize(vec3(n,1.)); float r=.9;
    if(uL==0) r=m.x>.5?.55:.93; else if(uL==1) r=m.y<0.?.96:.72; else if(uL==2) r=m.y<0.?.95:.74; else if(uL==3) r=m.x>.5?.75:.93; else if(uL==4) r=.86-.12*m.z; else if(uL==5) r=m.z<0.?.95:.62+.15*m.x; else if(uL==6) r=.80+.1*m.z; else r=.95;
    gl_FragColor=vec4(N.xy*.5+.5,(r*r*r*r+dot(N.xy,N.xy))/${MOMENT.toFixed(2)},cav); return; }
  if(uOut==2){ gl_FragColor=vec4(clamp(h,0.,1.)); return; }
  vec3 c; float lo=fb(uv,3.,4,120),mi=fb(uv,14.,4,130);
  if(uL==0){ c=ramp(clamp(.5+lo*.55+mi*.4,0.,1.),vec3(.55,.435,.285),vec3(.655,.54,.375),vec3(.735,.63,.465)); float s=g.x; c*=.90+.20*g.y; if(s>.972) c*=vec3(.60,.54,.49); else if(s>.94) c=mix(c,vec3(.86,.80,.70),.45); c*=.86+.26*m.z; if(m.x>.5) c=ramp(m.y,vec3(.74,.62,.50),vec3(.80,.77,.70),vec3(.42,.33,.28))*(.75+.25*m.z); }
  else if(uL==1){ if(m.y<0.) c=mix(vec3(.085,.058,.034),vec3(.16,.11,.065),clamp(.5+mi,0.,1.))*(.7+.6*g.x); else { float id=m.x; c=ramp(id,vec3(.095,.140,.020),vec3(.170,.225,.036),vec3(.285,.320,.072)); if(id>.86) c=vec3(.30,.235,.095); else if(id<.12) c=vec3(.15,.12,.05); c*=.55+.75*m.y; c*=1.-.35*smoothstep(.25,0.,m.z)*0.-.28*m.z; c*=.85+.5*(lo+.3); } c*=.72+.5*h; }
  else if(uL==2){ if(m.y<-.5) c=mix(vec3(.075,.050,.030),vec3(.14,.092,.054),clamp(.5+mi,0.,1.))*(.7+.6*g.x); else if(m.x>=2.) c=vec3(.13,.095,.065)*(.6+.7*(1.-m.z))*(.8+.4*g.x); else { float id=m.x; c=ramp(id,vec3(.085,.046,.022),vec3(.20,.105,.040),vec3(.33,.20,.082)); if(id>.86) c=vec3(.40,.29,.12); if(id<.09) c=vec3(.10,.13,.03); float rib=smoothstep(.09,.02,m.z); c*=1.+.35*rib; c*=.78+.4*fb(uv,30.,3,140)+.12; c*=1.-.25*smoothstep(.7,1.,m.z); } c*=.5+.75*h; }
  else if(uL==3){ c=ramp(clamp(.5+lo*.7+mi*.5,0.,1.),vec3(.15,.092,.052),vec3(.235,.152,.088),vec3(.33,.235,.145))*(.82+.36*g.x); c*=1.-.45*m.y*step(m.x,.5); if(m.x>.5) c=ramp(m.y,vec3(.135,.10,.074),vec3(.205,.16,.12),vec3(.30,.245,.19))*(.42+.62*m.z)*(.9+.2*g.x); }
  else if(uL==4){ c=ramp(m.x,vec3(.20,.165,.13),vec3(.285,.235,.18),vec3(.36,.285,.19)); c=mix(c,vec3(.23,.222,.21),.35+.35*lo); c*=.80+.55*(m.z-.35); float st=fb(vec2(uv.x,uv.y*.0+.3),16.,4,150)+.6*fb(uv,6.,4,155); c*=1.-.42*smoothstep(.12,.5,st); float ox=smoothstep(.18,.5,fb(uv,5.,5,160)); c=mix(c,vec3(.36,.19,.075),ox*.42); c*=1.-.5*m.y; c*=.93+.14*g.x; float li=smoothstep(.30,.42,fb(uv,11.,5,170)); c=mix(c,vec3(.46,.45,.36),li*.35); c*=.62+.62*h; }
  else if(uL==5){ if(m.z<0.) c=vec3(.42,.335,.225)*(.6+.6*g.x); else { float id=m.x; c=ramp(fract(id*7.3),vec3(.13,.12,.115),vec3(.25,.215,.175),vec3(.38,.33,.265)); if(fract(id*13.7)>.92) c=vec3(.25,.155,.11); if(fract(id*5.1)>.95) c=vec3(.52,.49,.44); c*=.8+.5*(fb(uv,40.,3,180)+.4); c*=.35+.65*m.z; } }
  else if(uL==6){ vec4 a=vor(uv*88.,vec2(88.),41,1.),b=vor(uv*140.,vec2(140.),43,1.); c=ramp(a.z,vec3(.27,.25,.235),vec3(.375,.345,.31),vec3(.47,.42,.365)); if(b.z>.86) c=vec3(.085,.08,.08); else if(b.z<.12) c=vec3(.53,.50,.46); c=mix(vec3(.34,.315,.285),c,.62); c*=.80+.5*(m.z-.25); c=mix(c,c*vec3(1.12,.93,.74),smoothstep(-.05,.4,lo)); c*=1.-.65*m.x; c*=1.-.35*m.y; float li=smoothstep(.27,.33,fb(uv,7.,5,190)); c=mix(c,vec3(.50,.51,.42)*(.8+.4*g.x),li*.55); float bl=smoothstep(.25,.36,fb(uv,9.,5,195)); c=mix(c,vec3(.10,.098,.09),bl*.5); }
  else { c=ramp(m.x,vec3(.050,.082,.012),vec3(.088,.135,.018),vec3(.155,.195,.030)); c*=.62+.75*m.z; c*=.35+1.1*h; c*=.85+.3*g.x; }
  if(uL==1) c*=vec3(1.0,1.04,1.1); if(uL==2) c*=1.12; c*=mix(1.,cav,uL==1?.25:.5); gl_FragColor=vec4(sqrt(clamp(c,0.,1.)),clamp(h,0.,1.)); }`;

// ---- micro layers: x = height, y = brightness, z = tint
const MICRO_H = HEIGHT.slice(0, HEIGHT.indexOf('void main(){')) + /* glsl */`
/** cells without the border distance: a quarter of the work */
vec4 vor1(vec2 p,vec2 n,int s,float jit){ vec2 i=floor(p),f=p-i,id; float md=9.; for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){ vec2 g=vec2(x,y); vec3 r=h3(ivec2(mod(i+g+.01,n)),s); vec2 d=g+.5+(r.xy-.5)*jit-f; float q=dot(d,d); if(q<md){ md=q; id=r.zx; } } return vec4(sqrt(md),9.,id); }
float dome(float d,float r){ return sqrt(max(0.,1.-d*d/r/r)); }
void main(){ vec2 uv=vUv; float h=0.,l=1.,t=.5; vec3 g=h3(ivec2(gl_FragCoord.xy),5);
  if(uL==0){ // sand: every grain is a small stone of its own colour; coarse grains, dark minerals, shell flakes
    vec4 a=vor1(uv*250.,vec2(250.),1,1.),b=vor1(uv*164.,vec2(164.),2,1.); float cl=fb(uv,9.,4,3); h=.30*dome(a.x,.72)*(.5+.5*a.z)+.35*cl; l=mix(.72,1.22,a.z); t=a.w;
    if(a.z<.07) l=.30; else if(a.z>.93){ l=1.75; t=.75; } if(b.z>.62){ float k=dome(b.x,.60); if(k>0.&&.40*k+.30*cl>h-.12){ h=.18+.42*k*(.6+.4*b.w)+.35*cl; l=mix(.62,1.38,b.w)*(.72+.28*k); t=fract(b.z*17.); if(b.w<.10) l=.32; } }
    vec4 c=vor1(uv*52.,vec2(52.),4,1.); float r=.26+.2*c.w; if(c.z>.88&&c.x<r){ float k=dome(c.x,r); h=.32+.62*k; l=mix(.66,1.42,fract(c.z*31.))*(.62+.38*k); t=c.w; }
    vec4 s=vor1(uv*vec2(17.,14.)+.25*vec2(gn(uv*28.,28.,7),gn(uv*28.,28.,8)),vec2(17.,14.),6,.8); if(s.z>.945&&s.x<.30){ float k=smoothstep(.30,.24,s.x),e=.5+.5*sin(s.x*88.+s.w*20.); h=mix(h,.62+.22*(.3-s.x)/.3+.05*e+.12*s.w,k); l=mix(l,1.62-.42*e*s.w,k); t=mix(t,.35+.6*s.w,k); }
    l*=.72+.5*smoothstep(.0,.42,h);
  } else if(uL==1){ // soil: crumbs of four sizes, hairline cracks, root hairs
    float cl=fb(uv,7.,5,3); h=.25+.40*cl; l=.80+.3*cl; for(int k=0;k<4;k++){ float n=k==0?230.:(k==1?120.:(k==2?56.:24.)); vec4 v=vor1(uv*n+.20*vec2(gn(uv*n*2.,n*2.,20+k),gn(uv*n*2.,n*2.,24+k)),vec2(n),30+k,1.); float r=.30+.28*v.w,th=k==0?.15:(k==1?.52:(k==2?.76:.88)); if(v.z<th||v.x>r) continue; float q=dome(v.x,r)*(1.+.25*gn(uv*n*4.,n*4.,40+k)),hh=.20+.40*cl+(.10+.12*float(k))*q+.05*float(k); if(hh>h){ h=hh; l=mix(.66,1.34,fract(v.z*29.))*(.60+.40*q); t=v.w; if(fract(v.z*61.)>.93){ l*=1.5; t=.8; } } }
    float ck=smoothstep(.035,0.,vor(uv*9.+.5*vec2(fb(uv,9.,4,60),fb(uv,9.,4,66)),vec2(9.),8,1.).y)*smoothstep(-.1,.2,fb(uv,4.,3,71)); h-=.30*ck; l*=1.-.55*ck; vec3 m=vec3(-1.); float hr=0.; blades(uv,7.,250,1.6,.012,.5,hr,m); if(m.x>=0.&&hr+.12>h){ h=hr+.12; l=1.35; t=.3; }
  } else if(uL==2){ // leaf skin: vein net, pores, torn fibres
    vec2 w=vec2(fb(uv,8.,3,1),fb(uv,8.,3,2)); vec4 a=vor(uv*17.+w,vec2(17.),3,.9),b=vor(uv*48.+w*2.,vec2(48.),4,.95),c=vor(uv*120.+w*3.,vec2(120.),5,1.); float va=smoothstep(.12,.0,a.y),vb=smoothstep(.13,.0,b.y),vc=smoothstep(.18,.0,c.y); h=.40+.30*va+.17*vb+.09*vc+.16*fb(uv,30.,4,9)-.12*smoothstep(.2,.0,c.x); l=1.+.22*va+.14*vb+.07*vc+.35*fb(uv,14.,5,11)-.30*step(.93,c.z); t=.5+.5*fb(uv,6.,4,12);
  } else if(uL==3){ // rock: interlocking crystals with their own tilt, mica, pits, micro cracks
    vec2 w=vec2(fb(uv,12.,3,1),fb(uv,12.,3,2)); vec4 a=vor(uv*88.+w*1.8,vec2(88.),3,1.),b=vor1(uv*210.+w*3.,vec2(210.),4,1.); float A=a.w*TAU; h=.42+.30*fb(uv,5.,6,6)+.16*(a.z-.5)+.30*(1.-a.x)*cos(A*3.)*.5+.10*(b.z-.5)-.05*smoothstep(.09,0.,a.y);
    l=mix(.74,1.26,a.z)*mix(.86,1.14,b.z); t=fract(a.z*13.); if(fract(a.z*37.)>.90){ l=.34+.2*b.z; t=.6; h-=.05; } if(fract(b.z*41.)>.95) l=1.7; float ck=smoothstep(.030,0.,vor(uv*6.+.7*vec2(fb(uv,6.,5,60),fb(uv,6.,5,66)),vec2(6.),8,1.).y)*smoothstep(-.12,.12,fb(uv,3.,3,71)); float pit=smoothstep(.36,.05,vor1(uv*26.,vec2(26.),23,1.).x)*smoothstep(.0,.25,fb(uv,5.,3,61)); h-=.34*ck+.26*pit; l*=(1.-.55*ck)*(1.-.35*pit);
  } else { // moss: crowded leaflets
    h=.12+.2*fb(uv,8.,4,2); vec3 m=vec3(0.,-1.,0.); blades(uv,30.,1,1.2,.11,.20,h,m); blades(uv,36.,2,1.2,.12,.30,h,m); blades(uv,42.,3,1.2,.13,.42,h,m); blades(uv,33.,4,1.2,.12,.52,h,m); blades(uv,47.,5,1.2,.14,.60,h,m); blades(uv,39.,6,1.2,.15,.26,h,m); blades(uv,51.,7,1.2,.16,.36,h,m); blades(uv,55.,8,1.2,.16,.46,h,m); l=m.y<0.?.35:(.55+.95*m.y)*(.75+.5*m.x)*(1.-.25*m.z); t=m.x;
  }
  gl_FragColor=vec4(h,max(l*(.94+.12*g.x),0.),clamp(t,0.,1.),1.); }`;
const MICRO_OUT = LIB + /* glsl */`
uniform sampler2D tH; uniform float uTexel,uSlope;
void main(){ vec4 q=texture2D(tH,vUv); float hx=texture2D(tH,vUv+vec2(uTexel,0.)).x-texture2D(tH,vUv-vec2(uTexel,0.)).x,hy=texture2D(tH,vUv+vec2(0.,uTexel)).x-texture2D(tH,vUv-vec2(0.,uTexel)).x; vec3 N=normalize(vec3(-vec2(hx,hy)*uSlope,1.));
  float mean=textureLod(tH,vec2(.5),20.).y; gl_FragColor=vec4(N.xy*.5+.5,clamp(.5*q.y/max(mean,.05),0.,1.),q.z); }`;

/** Renders the arrays once; returns {albedo, normal, height, micro, tile, res}. */
export async function groundTextures(ctx) {
  return (ctx.groundTex ||= paintGround(ctx)); // a promise: whoever asks while it is being painted waits for the same one
}
async function paintGround(ctx) {
  const r = ctx.renderer, N = { low: 512, medium: 1024, high: 1024 }[ctx.quality.tier] || 1024, /* Medium reads them at half size (pipeline._sharp), so that High is one tap away */ n = TILE.length;
  const scene = new THREE.Scene(), cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1), VS = 'varying vec2 vUv; void main(){ vUv=uv; gl_Position=vec4(position.xy,0.,1.); }';
  const hrt = new THREE.WebGLRenderTarget(N, N, { type: THREE.HalfFloatType, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, depthBuffer: false });
  const mk = (fs, u) => new THREE.ShaderMaterial({ vertexShader: VS, fragmentShader: fs, uniforms: u, depthTest: false, depthWrite: false, toneMapped: false });
  const mH = mk(HEIGHT, { uL: { value: 0 } }), mC = mk(COLOR, { uL: { value: 0 }, tH: { value: hrt.texture }, uTexel: { value: 1 / N }, uBlur: { value: 1 / N }, uSlope: { value: 1 }, uOut: { value: 0 } });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mH); quad.frustumCulled = false; scene.add(quad);
  const arr = (M = N, layers = n, format = THREE.RGBAFormat) => { const t = new THREE.WebGLArrayRenderTarget(M, M, layers, { format, depthBuffer: false, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, generateMipmaps: false }); t.texture.anisotropy = Math.min(/high|ultra/.test(ctx.quality.tier) ? 8 : 4, r.capabilities.getMaxAnisotropy()); return t; };
  const A = arr(), B = arr(), H = arr(N, n, THREE.RedFormat), MN = ctx.quality.tier === 'low' ? 512 : 1024, nm = MTILE.length, M = arr(MN, nm); H.texture.anisotropy = 1; if (MN < 1024) M.texture.anisotropy = 1; const ac = r.autoClear; r.autoClear = false; const yieldNow = () => new Promise((f) => setTimeout(f)), gl = r.getContext();
  /** Wait until the graphics chip has caught up, three seconds at most. */
  const settle = async () => { if (!gl.fenceSync) return yieldNow(); const s = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0), t = performance.now(); gl.flush(); do await yieldNow(); while (gl.clientWaitSync(s, 0, 0) === gl.TIMEOUT_EXPIRED && performance.now() - t < 3000); gl.deleteSync(s); };
  /** Draw in strips and wait after each: one long job can make a phone's driver restart, and then everything painted so far is gone. */
  const paint = async (t, layer, S, mips) => { const k = Math.max(1, Math.round((S * S) / 1048576)) * 2; for (let j = 0; j < k; j++) { t.scissorTest = true; t.scissor.set(0, (S / k) * j, S, S / k); if (mips && j === k - 1) t.texture.generateMipmaps = true; r.autoClear = false; r.setRenderTarget(t, layer); r.render(scene, cam); r.setRenderTarget(null); r.autoClear = ac; await settle(); } t.scissorTest = false; t.scissor.set(0, 0, S, S); };
  // layers with thin blades, leaves and twigs are drawn at twice the size and averaged down: no stair-step edges close up
  const FINE = new Set([LAYER.grass, LAYER.litter, LAYER.moss]), hrt2 = new THREE.WebGLRenderTarget(N * 2, N * 2, { type: THREE.HalfFloatType, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, depthBuffer: false }), crt = new THREE.WebGLRenderTarget(N * 2, N * 2, { depthBuffer: false });
  const mD = mk('varying vec2 vUv; uniform sampler2D t; void main(){ gl_FragColor=texture2D(t,vUv); }', { t: { value: crt.texture } }), C = mC.uniforms;
  for (let i = 0; i < n; i++) {
    const fine = FINE.has(i), S = fine ? N * 2 : N, h = fine ? hrt2 : hrt; quad.material = mH; mH.uniforms.uL.value = C.uL.value = i; await paint(h, 0, S);
    C.tH.value = h.texture; C.uTexel.value = 1 / S; C.uSlope.value = (DEPTH[i] / TILE[i]) * S * 0.5;
    for (const [k, t] of [A, B, H].entries()) { C.uOut.value = k; quad.material = mC; if (fine) { await paint(crt, 0, S); quad.material = mD; } await paint(t, i, N, i === n - 1); }
  }
  hrt2.dispose(); crt.dispose(); mD.dispose();
  const mrt = new THREE.WebGLRenderTarget(MN, MN, { type: THREE.HalfFloatType, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, minFilter: THREE.LinearMipmapLinearFilter, generateMipmaps: true, depthBuffer: false }), mM = mk(MICRO_H, { uL: { value: 0 } }), mO = mk(MICRO_OUT, { uL: { value: 0 }, tH: { value: mrt.texture }, uTexel: { value: 1 / MN }, uSlope: { value: 1 } });
  for (let i = 0; i < nm; i++) { r.autoClear = false; quad.material = mM; mM.uniforms.uL.value = i; await paint(mrt, 0, MN); r.autoClear = false; quad.material = mO; mO.uniforms.uSlope.value = (MDEPTH[i] / MTILE[i]) * MN * 0.5; if (i === nm - 1) M.texture.generateMipmaps = true; r.setRenderTarget(M, i); r.render(scene, cam); r.setRenderTarget(null); r.autoClear = ac; await settle(); }
  r.autoClear = ac; hrt.dispose(); mrt.dispose(); for (const m of [mH, mC, mM, mO]) m.dispose(); quad.geometry.dispose();
  const mb = (N * N * n * 9 + MN * MN * nm * 4) * (4 / 3) / 1e6;
  return ({ albedo: A.texture, normal: B.texture, height: H.texture, micro: M.texture, tile: TILE, res: N, microRes: MN, mb, layers: LAYER, targets: [A, B, H, M] });
}
