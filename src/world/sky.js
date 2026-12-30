// Sky: analytic atmosphere -> sky map, volumetric clouds ray-marched into an octahedral hemisphere map a tile per frame,
// the dome that shows them (sun, moon, stars, milky way, rainbow), and an equirect + PMREM copy for image based light.
// Used only by weather.js, which owns the parameters (see `sky.p`).
import * as THREE from 'three';
import { HAZE, NOISE } from '../core/shaderlib.js';
import { clamp } from '../core/util.js';

// ---------- atmosphere, the same maths in GLSL and JS (km units, Earth sized) ----------
const RE = 6360, HR = 8, HM = 1.2, BR = [5.802e-3, 13.558e-3, 33.1e-3], BM = 3.996e-3, OZ = [0.0098, 0.0282, 0.0013], TOP = 60, MS = 0.075;
const ATMO = /* glsl */`
const float RE=6360.,HR=8.,HM=1.2,TOP=60.; const vec3 BR=vec3(5.802,13.558,33.1)*1e-3, OZ=vec3(.0098,.0282,.0013);
float chap(float X,float h,float c){ float s=sqrt(X+h); if(c>=0.) return s/(s*c+1.)*exp(-h); float x0=sqrt(max(1.-c*c,0.))*(X+h); return max(2.*sqrt(x0)*exp(min(X-x0,12.))-s/(1.-s*c)*exp(-h),0.); }
vec3 sunTau(float h,float mu,float mie){ float s=sqrt(max(1.-mu*mu,0.))*(RE+h)/(RE+max(h,25.)); float am=1./sqrt(max(1.-s*s,.004)); return BR*HR*chap(RE/HR,h/HR,mu)+vec3(4.44e-3*mie*HM*chap(RE/HM,h/HM,mu))+OZ*am*clamp((40.-h)/25.,0.,1.); }
vec3 atmosphere(vec3 d,vec3 s,float mie){ float y=max(d.y,.0005); float tm=-RE*y+sqrt(RE*RE*y*y+2.*RE*TOP+TOP*TOP); float c=dot(d,s); float pr=.0597*(1.+c*c); float g=.78; float pm=.0796*(1.-g*g)*(1.+c*c)*1.5/((2.+g*g)*pow(1.+g*g-2.*g*c,1.5));
  vec3 tau=vec3(0.),L=vec3(0.); for(int i=0;i<16;i++){ float a=(float(i)+.5)/16.; float t=tm*a*a, dt=tm*(2.*a)/16.; float r=sqrt(RE*RE+2.*RE*t*y+t*t), h=max(r-RE,0.); float mu=(RE*s.y+t*c)/r; float dr=exp(-h/HR), dm=exp(-h/HM)*mie;
    vec3 ext=BR*dr+vec3(4.44e-3*dm); vec3 st=exp(-(tau+ext*dt*.5)); tau+=ext*dt; vec3 ts=sunTau(h,mu,mie); vec3 T=exp(-ts);
    L+=st*dt*((BR*dr*pr+vec3(3.996e-3*dm*pm))*T+(BR*dr+vec3(3.996e-3*dm))*${MS}*exp(-ts*.45)); } return L; }
`;
const chap = (X, h, c) => { const s = Math.sqrt(X + h); if (c >= 0) return (s / (s * c + 1)) * Math.exp(-h); const x0 = Math.sqrt(Math.max(1 - c * c, 0)) * (X + h); return Math.max(2 * Math.sqrt(x0) * Math.exp(Math.min(X - x0, 12)) - (s / (1 - s * c)) * Math.exp(-h), 0); };
function sunTau(h, mu, mie, o) { const s = (Math.sqrt(Math.max(1 - mu * mu, 0)) * (RE + h)) / (RE + Math.max(h, 25)), am = (1 / Math.sqrt(Math.max(1 - s * s, 0.004))) * clamp((40 - h) / 25), r = HR * chap(RE / HR, h / HR, mu), m = 4.44e-3 * mie * HM * chap(RE / HM, h / HM, mu); for (let i = 0; i < 3; i++) o[i] = BR[i] * r + m + OZ[i] * am; return o; }
const _t = [0, 0, 0];
/** Transmittance from height h (km) to the sun, written into out (Color). */
export function sunTransmit(h, sunY, mie, out) { sunTau(h, sunY, mie, _t); return out.setRGB(Math.exp(-_t[0]), Math.exp(-_t[1]), Math.exp(-_t[2])); }
/** Sky radiance in direction d for sun s (unit scale: multiply by gain). Adds w * L to out (Color). */
export function skyRadiance(dx, dy, dz, s, mie, w, out) {
  const y = Math.max(dy, 0.0005), tm = -RE * y + Math.sqrt(RE * RE * y * y + 2 * RE * TOP + TOP * TOP), c = dx * s.x + dy * s.y + dz * s.z, pr = 0.0597 * (1 + c * c), g = 0.78, pm = (0.0796 * (1 - g * g) * (1 + c * c) * 1.5) / ((2 + g * g) * Math.pow(1 + g * g - 2 * g * c, 1.5)); let t0 = 0, t1 = 0, t2 = 0, L0 = 0, L1 = 0, L2 = 0;
  for (let i = 0; i < 16; i++) { const a = (i + 0.5) / 16, t = tm * a * a, dt = (tm * 2 * a) / 16, r = Math.sqrt(RE * RE + 2 * RE * t * y + t * t), h = Math.max(r - RE, 0), mu = (RE * s.y + t * c) / r, dr = Math.exp(-h / HR), dm = Math.exp(-h / HM) * mie, em = 4.44e-3 * dm, sm = 3.996e-3 * dm; sunTau(h, mu, mie, _t);
    const e0 = BR[0] * dr + em, e1 = BR[1] * dr + em, e2 = BR[2] * dr + em;
    L0 += Math.exp(-(t0 + e0 * dt * 0.5)) * dt * ((BR[0] * dr * pr + sm * pm) * Math.exp(-_t[0]) + (BR[0] * dr + sm) * MS * Math.exp(-_t[0] * 0.45));
    L1 += Math.exp(-(t1 + e1 * dt * 0.5)) * dt * ((BR[1] * dr * pr + sm * pm) * Math.exp(-_t[1]) + (BR[1] * dr + sm) * MS * Math.exp(-_t[1] * 0.45));
    L2 += Math.exp(-(t2 + e2 * dt * 0.5)) * dt * ((BR[2] * dr * pr + sm * pm) * Math.exp(-_t[2]) + (BR[2] * dr + sm) * MS * Math.exp(-_t[2] * 0.45)); t0 += e0 * dt; t1 += e1 * dt; t2 += e2 * dt; }
  out.r += L0 * w; out.g += L1 * w; out.b += L2 * w; return out;
}

// Upper hemisphere <-> unit square (octahedral, horizon on the border: best resolution where players look).
const OCT = /* glsl */`
vec2 octUv(vec3 d){ vec2 p=d.xz/(abs(d.x)+abs(d.z)+max(d.y,0.)); return vec2(p.x+p.y,p.x-p.y)*.5+.5; }
vec3 octDir(vec2 u){ u=u*2.-1.; vec2 p=vec2(u.x+u.y,u.x-u.y)*.5; return normalize(vec3(p.x,max(1.-abs(p.x)-abs(p.y),1e-4),p.y)); }
`;
const VS = 'varying vec2 vUv; void main(){ vUv=uv; gl_Position=vec4(position.xy,0.,1.); }';

// ---------- tiling 3D noise: r = perlin-worley, g = worley fbm, b = finer worley fbm, a = smooth perlin fbm ----------
const NOISE3D = /* glsl */`
precision highp float; varying vec2 vUv; uniform float uZ;
vec3 hash(vec3 p,float f){ p=mod(p,f); p=fract(p*vec3(.1031,.1030,.0973)); p+=dot(p,p.yxz+33.33); return fract((p.xxy+p.yxx)*p.zyx); }
float worley(vec3 p,float f){ p*=f; vec3 i=floor(p),q=p-i; float m=1.; for(int x=-1;x<2;x++)for(int y=-1;y<2;y++)for(int z=-1;z<2;z++){ vec3 o=vec3(x,y,z); vec3 r=o+hash(i+o,f)-q; m=min(m,dot(r,r)); } return 1.-sqrt(m); }
float perlin(vec3 p,float f){ p*=f; vec3 i=floor(p),q=p-i,u=q*q*q*(q*(q*6.-15.)+10.); float r=0.; for(int x=0;x<2;x++)for(int y=0;y<2;y++)for(int z=0;z<2;z++){ vec3 o=vec3(x,y,z); vec3 g=hash(i+o,f)*2.-1.; vec3 w=mix(1.-u,u,o); r+=w.x*w.y*w.z*dot(g,q-o); } return r; }
float rm(float v,float a,float b,float c,float d){ return c+(v-a)/(b-a)*(d-c); }
void main(){ vec3 p=vec3(vUv,uZ); float pf=0.,a=.5; float f=4.; for(int i=0;i<4;i++){ pf+=a*perlin(p,f); f*=2.; a*=.5; } pf=clamp(pf*1.1+.5,0.,1.);
  float w4=worley(p,4.),w8=worley(p+.13,8.),w16=worley(p+.37,16.),w28=worley(p+.71,28.); float wl=w4*.6+w8*.28+w16*.12; float wm=w8*.6+w16*.3+w28*.1;
  gl_FragColor=vec4(clamp(rm(pf,0.,1.,wl,1.),0.,1.),wm,w16*.62+w28*.38,pf); }`;

// ---------- cloud march ----------
const CLOUD = (N, NL) => /* glsl */`
precision highp float; precision highp sampler3D; varying vec2 vUv; uniform sampler3D tNoise; uniform sampler2D tSky; uniform vec3 uDrift,uL,uSunC,uAmbT,uAmbB; uniform float uCov,uDens,uCir,uSeed,uSkyGain,uTowers; ${OCT}
const float R=6360.; const float B=1.35;
float rm(float v,float a,float b){ return clamp((v-a)/(b-a),0.,1.); }
float cover(vec3 p){ float a=textureLod(tNoise,vec3(p.xz*.021+uDrift.xz*.021,.37),0.).a, b=textureLod(tNoise,vec3(p.zx*.067+uDrift.zx*.067,.81),0.).a; float n=(a*.55+b*.45-.5)*2.1+.5; return clamp(uCov*1.55-.42+(n-.5)*(1.25-uCov*.75),0.,1.); }
float dens(vec3 p,float h,float cv,bool fine){ vec3 q=(p+uDrift)*.235; q.y+=uDrift.y; vec4 n=textureLod(tNoise,q,0.); float top=mix(.32,1.,cv*cv)*mix(.75,1.,uTowers);
  float g=smoothstep(0.,.07,h)*smoothstep(top,top*.35,h); float b=rm(n.r*.72+n.g*.28,.30,.92)*1.12; float d=rm(b*g,1.-cv,1.); if(d<=0.) return 0.; d=mix(d,sqrt(d),.35);
  if(fine){ vec4 e=textureLod(tNoise,q*3.7+vec3(0.,uDrift.y*2.,0.),0.); float er=mix(e.b,1.-e.b,clamp(h*3.,0.,1.)); er=er*.6+.4*(1.-e.g); d=rm(d,er*.68*(1.-d*.6),1.); } return d*(.55+h*1.1); }
float hg(float c,float g){ return .0796*(1.-g*g)/pow(1.+g*g-2.*g*c,1.5); }
void main(){ vec3 d=octDir(vUv); if(d.y<.012){ gl_FragColor=vec4(0.); return; }
  float th=mix(1.5,2.6,uCov); float y=d.y; float t0=-R*y+sqrt(R*R*y*y+2.*R*B+B*B), H=B+th, t1=-R*y+sqrt(R*R*y*y+2.*R*H+H*H); t1=min(t1,t0+mix(16.,5.,smoothstep(0.,.35,y)));
  float c=dot(d,uL); vec3 ph=vec3(mix(hg(c,.62),hg(c,-.22),.38)+.35*hg(c,.9),mix(hg(c,.35),hg(c,-.12),.4),.085);
  float T=1.,wd=0.,ws=0.; vec3 L=vec3(0.); float DT=(t1-t0)/float(${N})*1.55, j=fract(52.9829*fract(dot(gl_FragCoord.xy+uSeed*5.588,vec2(.06711,.00584)))); float t=t0+DT*j*.35, dt=DT, va=-1.; int fine=0;
  // long steps through clear air; on a hit step back and walk in short steps until the cloud ends
  if(uCov>.02) for(int i=0;i<${N};i++){ if(t>t1) break; vec3 p=vec3(d.x*t,0.,d.z*t); float alt=sqrt(R*R+2.*R*t*y+t*t)-R; float h=(alt-B)/th; p.y=alt; float cv=cover(p); float s=cv<=0.?0.:dens(p,h,cv,fine>0)*uDens;
    if(fine==0){ if(s>.004){ fine=5; t-=DT*.72; continue; } t+=DT; continue; } dt=DT*.28; t+=dt; if(s<=.004){ fine--; continue; } fine=5;
    float od=0.; float st=.11; float lp=st*.5; for(int k=0;k<${NL};k++){ vec3 q=p+uL*lp; float hh=h+uL.y*lp/th; if(hh<1.&&hh>0.) od+=dens(q,hh,cv,false)*st; st*=1.75; lp+=st*.8; } od*=uDens*15.;
    vec3 sun=uSunC*(ph.x*exp(-od)+ph.y*.62*exp(-od*.32)+ph.z*.55*exp(-od*.09)); sun*=1.-.55*exp(-s*9.)*(1.-max(c,0.));
    if(va<0.){ va=textureLod(tNoise,vec3(p.xz*.05+uDrift.xz*.05,.63),0.).a*.6+textureLod(tNoise,vec3(p.xz*.14+uDrift.xz*.14,.23),0.).r*.4; va=max(1.+uTowers*uCov*uCov*(va-.52)*4.2,.25); }
    vec3 amb=va*mix(uAmbB,uAmbT,smoothstep(0.,.9,h))*(.35+.65*exp(-uDens*max(.9-h,0.)*cv*1.5));
    float ex=s*17.; float a=1.-exp(-ex*dt); vec3 S=sun*9.+amb; L+=T*a*S; wd+=T*a*t; ws+=T*a; T*=1.-a; if(T<.015){ T=0.; break; } }
  // thin ice clouds far above, one stretched sample
  float A=1.-T; float ti=9./(y+.09); vec2 cp=(d.xz*ti*.5+uDrift.xz*.35); vec2 w=vec2(textureLod(tNoise,vec3(cp*.021,.2),0.).a,textureLod(tNoise,vec3(cp*.017,.6),0.).a)-.5; vec2 rp=vec2(cp.x*.8+cp.y*.6,(cp.y*.8-cp.x*.6)*2.6)+w*4.5; float ci=textureLod(tNoise,vec3(rp*.034,.5),0.).a*.6+textureLod(tNoise,vec3(rp*.094,.1),0.).a*.4; float big=textureLod(tNoise,vec3(cp*.011,.9),0.).a; ci=smoothstep(.45,.86,ci+(big-.5)*.9)*uCir*.62;
  vec3 cc=uSunC*(hg(c,.7)*5.+.62)+uAmbT*.55; float hz=smoothstep(.03,.22,y); L+=T*ci*hz*cc; float ac=T*ci*hz; 
  float k=ws>0.?exp(-max(wd/ws-5.,0.)/26.):1.; float f=smoothstep(.012,.06,y); L*=mix(k,1.,ac/max(A+ac,1e-4))*f; A=(A*k+ac)*f; gl_FragColor=vec4(min(L,vec3(24.)),A); }`;

// Everything seen by dome and equirect: sky map + night sky + clouds.
const SKYCOMMON = /* glsl */`
precision highp float; precision highp sampler3D; uniform sampler2D tSky,tCloudA,tCloudB; uniform float uMix,uSkyGain,uOver; uniform vec3 uNightZ,uNightH,uGrey,uFlashPos,uTint,uVault; uniform float uFlashK; ${OCT}
vec3 skyBase(vec3 d){ float y=max(d.y,0.); vec3 c=texture2D(tSky,octUv(d)).rgb*uSkyGain*mix(uVault,uTint,exp(-y*3.5)); c/=1.+max(max(c.r,c.g)-.55,0.)*.6; return mix(c,uGrey,uOver*.75)+mix(uNightZ,uNightH,exp(-y*3.6)); }
vec4 clouds(vec3 d){ vec2 u=octUv(d); return mix(texture2D(tCloudA,u),texture2D(tCloudB,u),uMix); }
vec3 flashGlow(vec3 d,float a){ float c=max(dot(d,uFlashPos),0.); return vec3(.62,.72,1.)*uFlashK*(a*(.25+1.8*pow(c,6.))+.9*pow(c,40.)); }
`;
const DOME = /* glsl */`
${SKYCOMMON} ${NOISE} ${HAZE}
varying vec3 vDir; uniform sampler3D tNoise; uniform sampler2D tStars; uniform vec3 uSunD,uMoonD,uSunDisc,uDrift,uBow,uPhase; uniform float uNight,uMoon,uTimeS; uniform mat3 uStarM;
vec3 stars(vec3 d){ vec3 q=uStarM*d; vec3 a=abs(q); vec2 f; float s; if(a.x>a.y&&a.x>a.z){ f=q.yz/a.x; s=1.+step(0.,q.x); } else if(a.y>a.z){ f=q.xz/a.y; s=3.+step(0.,q.y); } else { f=q.xy/a.z; s=5.+step(0.,q.z); }
  vec3 mw=texture2D(tStars,vec2(atan(q.z,q.x)/6.28319+.5,asin(clamp(q.y,-1.,1.))/3.14159+.5)).rgb; vec3 r=mw*mw*.20; float dens=.925-.17*mw.b;
  for(int k=0;k<2;k++){ float n=k==0?46.:95.; vec2 g=f*n+s*37.+float(k)*13.; vec2 i=floor(g),u=fract(g); vec2 o=.2+.6*h22(i); float m=h21(i+7.7); if(m>dens){ float b=(m-dens)/(1.-dens); b=pow(b,7.); float dd=length(u-o)/n; float w=max(fwidth(f.x)*.95,.0008); float tw=.75+.25*sin(uTimeS*(2.+m*5.)+m*90.); vec3 col=mix(vec3(1.,.78,.58),vec3(.66,.8,1.),h21(i+3.1)); r+=col*exp(-dd*dd/(w*w)*1.2)*(k==0?b*3.4+.035:b*.9+.018)*tw; } } return r; }
vec3 moon(vec3 d,out float cover){ float c=dot(d,uMoonD); cover=0.; const float r=.033; vec3 g=vec3(.55,.7,1.)*(.07*pow(max(c,0.),300.)+.016*pow(max(c,0.),24.)); if(c<cos(r*1.06)) return g; vec3 X=normalize(cross(uMoonD,vec3(.2,1.,.1))),Y=cross(X,uMoonD); vec2 p=vec2(dot(d,X),dot(d,Y))/r; float l=length(p); float e=smoothstep(1.03,.97,l); vec3 n=vec3(p,sqrt(max(1.-l*l,0.)));
  float m=fbm(p*1.7+4.3)*.75+fbm(p*5.+9.)*.25; float cr=vnoise(p*9.+2.); float al=mix(.95,.5,smoothstep(.4,.62,m))*(.9+.18*cr); float li=smoothstep(-.12,.35,dot(n,uPhase)); cover=e; return g+e*vec3(1.,.96,.88)*(al*li*1.5+.01); }
void main(){ vec3 d=normalize(vDir); vec3 dd=d; d.y=max(d.y,0.); d=normalize(d); vec3 c=skyBase(d); vec4 cl=clouds(d);
  { // sharpen the map: break cloud edges with fine noise the map is too coarse to hold
    float a=cl.a, e=a*(1.-a)*4.; if(e>.03){ vec2 q=d.xz/(d.y+.12)*1.5+uDrift.xz*.9; float n=texture(tNoise,vec3(q*.55,uDrift.y+.3)).b*.6+texture(tNoise,vec3(q*1.45,.6)).b*.4; float k=clamp(1.+(n-.52)*1.6*e*e*smoothstep(.03,.2,d.y),0.,1.25); cl*=min(k,1./max(a,1e-3)); } }
  float o=1.-cl.a; float mc; vec3 add=vec3(0.);
  if(uNight>.01){ vec3 m=moon(d,mc)*uMoon; vec3 s=stars(d)*uNight*smoothstep(.02,.35,d.y)*(1.-mc)*(1.-uOver); c=c*(1.-mc*.7)+m+s*o*o; }
  float cs=dot(d,uSunD); const float sr=.0105; float disc=smoothstep(cos(sr*1.12),cos(sr*.9),cs); float ld=sqrt(max(1.-min(acos(min(cs,1.))/sr,1.)*.8,0.)); c+=uSunDisc*(disc*(.55+.45*ld)*min(1.,o*1.4)+.012*pow(max(cs,0.),900.)+.0022*pow(max(cs,0.),90.));
  c=c*o+cl.rgb; c+=uSunDisc*.006*pow(max(cs,0.),260.)*cl.a*o;
  if(uFlashK>.001) c+=flashGlow(d,cl.a);
  if(uBow.x>.002){ float a=acos(clamp(-dot(dd,uSunD),-1.,1.))*57.2958; vec3 q=(a-vec3(42.1,41.2,40.2))/vec3(.62,.6,.62); vec3 b=exp(-q*q)*vec3(1.,.8,1.15); vec3 q2=(a-vec3(50.3,51.6,53.))/1.1; b+=exp(-q2*q2)*.28; b+=vec3(.12)*smoothstep(41.,34.,a)*step(a,41.); c+=b*uBow.x*uBow.yzz*smoothstep(-.02,.06,dd.y); }
  gl_FragColor=vec4(haze(c,cameraPosition+vec3(dd.x,max(dd.y,0.),dd.z)*2e4,cameraPosition),1.); }`;
const EQUI = /* glsl */`
${SKYCOMMON} varying vec2 vUv; uniform vec3 uFogColor,uGround;
void main(){ float ph=(vUv.x-.5)*6.28319, th=(vUv.y-.5)*3.14159; vec3 d=vec3(cos(th)*cos(ph),sin(th),cos(th)*sin(ph)); vec3 u=normalize(vec3(d.x,max(d.y,.004),d.z)); vec3 c=skyBase(u); vec4 k=clouds(u); c=c*(1.-k.a)+k.rgb+(uFlashK>.001?flashGlow(u,k.a):vec3(0.)); c=mix(c,uFogColor,exp(-max(d.y,0.)*22.)*.85); c=min(c,vec3(5.)); c=mix(c,uGround,smoothstep(.0,-.16,d.y)); gl_FragColor=vec4(c,1.); }`;
const STARS = /* glsl */`
${NOISE} varying vec2 vUv; float f5(vec3 p){ float a=.5,r=0.; for(int i=0;i<5;i++){ r+=a*vnoise3(p); p=p*2.07+11.3; a*=.5; } return r; }
void main(){ float ph=(vUv.x-.5)*6.28319, th=(vUv.y-.5)*3.14159; vec3 d=vec3(cos(th)*cos(ph),sin(th),cos(th)*sin(ph)); vec3 n=normalize(vec3(.35,.45,.82)); float b=dot(d,n)+ (f5(d*2.3)-.5)*.16; vec3 t=normalize(cross(n,vec3(0.,1.,0.))); float along=dot(d,t); float core=exp(-pow(along-.75,2.)*2.2); float w=mix(.13,.23,core); float m=exp(-b*b/(w*w))*(.45+.9*core); float cl=f5(d*7.+3.); m*=.45+cl*1.1; float dust=smoothstep(.44,.66,f5(d*5.2+20.)+.17*exp(-b*b*900.)-abs(b)*.9); m*=1.-dust*.82; vec3 c=mix(vec3(.5,.62,1.),vec3(1.,.82,.66),core*.75)*m; c+=vec3(.9,.3,.45)*.12*smoothstep(.68,.8,f5(d*9.+40.))*m; gl_FragColor=vec4(sqrt(clamp(c,0.,1.)),1.); }`;

export function createSky(ctx) {
  const { renderer: r, uniforms: U } = ctx; const V3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z), C = (x = 0, y = x, z = x) => new THREE.Color(x, y, z);
  const HF = { type: THREE.HalfFloatType, format: THREE.RGBAFormat, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false, depthBuffer: false };
  const q = new THREE.Mesh(new THREE.PlaneGeometry(2, 2)), qs = new THREE.Scene(), qc = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1); q.frustumCulled = false; qs.add(q); qs.matrixAutoUpdate = false;
  const pass = (m, rt, layer = 0) => { const o = r.getRenderTarget(); q.material = m; r.setRenderTarget(rt, layer); r.render(qs, qc); r.setRenderTarget(o); };
  const mat = (fs, uniforms) => new THREE.ShaderMaterial({ vertexShader: VS, fragmentShader: fs, uniforms, depthTest: false, depthWrite: false, toneMapped: false });
  // --- one-off bakes
  const N3 = 64, noise = new THREE.WebGL3DRenderTarget(N3, N3, N3, { format: THREE.RGBAFormat, type: THREE.UnsignedByteType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false, depthBuffer: false });
  noise.texture.wrapS = noise.texture.wrapT = noise.texture.wrapR = THREE.RepeatWrapping;
  { const m = mat(NOISE3D, { uZ: { value: 0 } }); for (let i = 0; i < N3; i++) { m.uniforms.uZ.value = (i + 0.5) / N3; m.uniformsNeedUpdate = true; pass(m, noise, i); } m.dispose(); }
  const stars = new THREE.WebGLRenderTarget(1024, 512, { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false, depthBuffer: false }); stars.texture.wrapS = THREE.RepeatWrapping; { const m = mat(STARS, {}); pass(m, stars); m.dispose(); }
  // --- targets
  const skyRT = new THREE.WebGLRenderTarget(160, 160, HF); let size = 0, tiles = 6, rts = [], eq, pm = new THREE.PMREMGenerator(r), envRT = null;
  const u = { // shared by dome, equirect and the cloud march
    tSky: { value: skyRT.texture }, tCloudA: { value: null }, tCloudB: { value: null }, uMix: { value: 1 }, uSkyGain: { value: 9.5 }, uOver: { value: 0 }, uTint: { value: V3(1, 1, 1) }, uVault: { value: V3(1, 1, 1) }, uGrey: { value: C(0.3) }, uNightZ: { value: C(0) }, uNightH: { value: C(0) }, uFlashPos: { value: V3(0, 1, 0) }, uFlashK: { value: 0 },
    tNoise: { value: noise.texture }, tStars: { value: stars.texture }, uSunD: { value: V3(0, 1, 0) }, uMoonD: { value: V3(0, -1, 0) }, uSunDisc: { value: C(40) }, uDrift: { value: V3() }, uBow: { value: V3(0, 1, 1) }, /** where the sun lights the moon's face from: its phase */ uPhase: { value: V3(-0.62, 0.3, 0.72).normalize() }, uNight: { value: 0 }, uMoon: { value: 0 }, uTimeS: U.uTime, uStarM: { value: new THREE.Matrix3() },
    uFogColor: U.uFogColor, uFogDensity: U.uFogDensity, uSunDir: U.uSunDir, uSunColor: U.uSunColor, uGround: { value: C(0.1) },
  };
  const cu = { tNoise: u.tNoise, tSky: u.tSky, uSkyGain: u.uSkyGain, uDrift: { value: V3() }, uL: { value: V3(0, 1, 0) }, uSunC: { value: C(1) }, uAmbT: { value: C(0.4) }, uAmbB: { value: C(0.2) }, uCov: { value: 0.3 }, uDens: { value: 1 }, uCir: { value: 0.3 }, uSeed: { value: 0 }, uTowers: { value: 0 } };
  const mSky = mat(`precision highp float; varying vec2 vUv; uniform vec3 uS; uniform float uMie; ${OCT} ${ATMO} void main(){ gl_FragColor=vec4(atmosphere(octDir(vUv),uS,uMie),1.); }`, { uS: { value: V3(0, 1, 0) }, uMie: { value: 1 } });
  let mCloud = null; const mEqui = mat(EQUI, u);
  const dome = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({ uniforms: u, depthWrite: false, depthTest: true, depthFunc: THREE.LessEqualDepth, side: THREE.DoubleSide, toneMapped: false, fragmentShader: DOME,
    vertexShader: 'varying vec3 vDir; void main(){ vec3 v=vec3((position.x+projectionMatrix[2][0])/projectionMatrix[0][0],(position.y+projectionMatrix[2][1])/projectionMatrix[1][1],-1.); vDir=transpose(mat3(viewMatrix))*v; gl_Position=vec4(position.xy,1.,1.); }' }));
  dome.frustumCulled = false; dome.renderOrder = 1e6; dome.name = 'sky'; ctx.scene.add(dome);

  function setQuality(tier) {
    const S = { low: [448, 5, 36, 3], medium: [704, 6, 54, 4], high: [896, 7, 72, 5] }[tier] || [704, 6, 54, 4]; if (size === S[0]) return; size = S[0]; tiles = S[1]; rts.forEach((t) => t.dispose()); rts = [0, 1, 2].map(() => new THREE.WebGLRenderTarget(size, size, HF)); mCloud?.dispose(); mCloud = mat(CLOUD(S[2], S[3]), cu); eq?.dispose();
    const w = tier === 'high' ? 512 : 256; eq = new THREE.WebGLRenderTarget(w, w / 2, { ...HF, minFilter: THREE.LinearMipmapLinearFilter, generateMipmaps: true }); eq.texture.wrapS = THREE.RepeatWrapping; eq.texture.mapping = THREE.EquirectangularReflectionMapping; (U.uSkyTex ||= { value: null }).value = eq.texture; if (envRT) { envRT.dispose(); envRT = null; pm.dispose(); pm = new THREE.PMREMGenerator(r); } tile = -1; first = true;
  }
  /** Weather writes these, the sky copies them when it starts a new cloud snapshot. */
  const p = { cov: 0.3, dens: 1, cirrus: 0.3, towers: 0, mie: 1, light: V3(0, 1, 0), sunC: C(1), ambT: C(0.4), ambB: C(0.2), drift: u.uDrift.value };
  let tile = -1, first = true, seed = 0, snap = -1; const lastSun = V3(0, -2, 0); let lastMie = -1;
  const begin = () => { tile = 0; seed = (seed + 1) % 8; cu.uSeed.value = seed; cu.uDrift.value.copy(p.drift); cu.uL.value.copy(p.light); cu.uSunC.value.copy(p.sunC); cu.uAmbT.value.copy(p.ambT); cu.uAmbB.value.copy(p.ambB); cu.uCov.value = p.cov; cu.uDens.value = p.dens; cu.uCir.value = p.cirrus; cu.uTowers.value = p.towers; };
  const draw = (n) => { const T = tiles * tiles, s = Math.ceil(size / tiles), rt = rts[2]; for (let i = 0; i < n && tile < T; i++, tile++) { const x = (tile % tiles) * s, y = Math.floor(tile / tiles) * s; rt.scissorTest = true; rt.scissor.set(x, y, Math.min(s, size - x), Math.min(s, size - y)); pass(mCloud, rt); } };
  const swap = () => { rts.unshift(rts.pop()); u.tCloudB.value = rts[0].texture; u.tCloudA.value = rts[1].texture; u.uMix.value = 0; }; // rts[0] newest, [1] previous, [2] being built
  function sky(force) { if (!force && lastSun.dot(u.uSunD.value) > 0.999996 && Math.abs(lastMie - p.mie) < 0.03) return; lastSun.copy(u.uSunD.value); lastMie = p.mie; mSky.uniforms.uS.value.copy(lastSun); mSky.uniforms.uMie.value = p.mie; pass(mSky, skyRT); }
  function env() { pass(mEqui, eq); envRT = pm.fromEquirectangular(eq.texture, envRT); ctx.scene.environment = envRT.texture; }
  return {
    u, p, dome, setQuality, noise: noise.texture, env,
    /** speed: tiles per frame. force: rebuild everything now (start, hard cuts). */
    update(speed = 1, force = false) {
      sky(force); const T = tiles * tiles;
      if (force || first) { begin(); draw(T); swap(); begin(); draw(T); swap(); u.uMix.value = 1; tile = -1; first = false; env(); }
      if (tile < 0) begin(); draw(speed); u.uMix.value = Math.min(1, tile / T + 0.0001); if (tile >= T) { swap(); tile = -1; snap++; return true; } return false; // true = a fresh snapshot
    },
  };
}
