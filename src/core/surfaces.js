// Made things and loose things: timber, poles, crates, driftwood, logs, rope, sailcloth, dressed stone, sawn ends, husks and lianas.
// Each surface is synthesised once on the GPU as two textures that hold every shading channel:
//   A  rgb = colour, a = height 0..1 (the displacement map)
//   N  rg = slope (the normal map), b = roughness, a = cavity (how deep a point lies below what surrounds it)
// surface(ctx, mat, 'timber') dresses a MeshStandardMaterial with them: relief walked along the view ray and own shadow from core/relief.js, at the depth and reach of the level in use.
// The mesh needs `uv`. Nothing here is stored as a file, and no tangents are needed (Mikkelsen 2010, see docs/CREDITS.md).
import * as THREE from 'three';
import { patch } from './shaderlib.js';
import { RELIEF, reliefUniform, reliefDefines } from './relief.js';

/** l = id in the shader; m = metres that one repeat covers (along u, along v); d = depth in metres, valley to peak; piv = height that lies on the mesh; walk = deep enough to walk */
const S = {
  timber: { l: 0, m: [1.15, 1.15], d: 0.009, piv: 0.74, walk: 1 }, crate: { l: 1, m: [1.1, 1.1], d: 0.010, piv: 0.74, walk: 1 }, drift: { l: 2, m: [1.4, 1.1], d: 0.016, piv: 0.72, walk: 1 },
  pole: { l: 3, m: [1.3, 1.05], d: 0.012, piv: 0.62, walk: 1 }, log: { l: 4, m: [1.4, 0.95], d: 0.034, piv: 0.66, walk: 1 }, rope: { l: 5, m: [0.22, 0.13], d: 0.008, piv: 0.7, walk: 0 },
  sail: { l: 6, m: [1, 1], d: 0.003, piv: 0.5, walk: 0 }, stone: { l: 7, m: [1.6, 1.6], d: 0.030, piv: 0.70, walk: 1 }, ends: { l: 8, m: [0.56, 0.56], d: 0.010, piv: 0.7, walk: 1 },
  husk: { l: 9, m: [0.8, 0.4], d: 0.006, piv: 0.6, walk: 0 }, vine: { l: 10, m: [0.7, 0.35], d: 0.016, piv: 0.6, walk: 0 },
};
const LIB = /* glsl */`
precision highp float; precision highp int; varying vec2 vUv; uniform int uL;
#define TAU 6.2831853
vec3 h3(ivec2 c,int s){ uvec3 v=uvec3(uint(c.x+977),uint(c.y+3331),uint(s+71))*1664525u+1013904223u; v.x+=v.y*v.z;v.y+=v.z*v.x;v.z+=v.x*v.y; v^=v>>16u; v.x+=v.y*v.z;v.y+=v.z*v.x;v.z+=v.x*v.y; return vec3(v>>8u)/16777215.; }
// gradient noise that repeats after n cells, with its own cell count on each axis (n.x small, n.y large = long fibres)
float an(vec2 uv,vec2 n,int s){ vec2 p=uv*n,i=floor(p),f=p-i,u=f*f*f*(f*(f*6.-15.)+10.); vec4 r; for(int k=0;k<4;k++){ vec2 o=vec2(k&1,k>>1); float a=h3(ivec2(mod(i+o+.01,n)),s).x*TAU; r[k]=dot(vec2(cos(a),sin(a)),f-o); } return 1.5*mix(mix(r.x,r.y,u.x),mix(r.z,r.w,u.x),u.y); }
float fb(vec2 uv,vec2 n,int oct,int s){ float a=.5,r=0.; for(int i=0;i<7;i++){ if(i>=oct) break; r+=a*an(uv,n,s+i); n*=2.; a*=.5; } return r; }
vec4 vor(vec2 p,vec2 n,int s,float jit){ vec2 i=floor(p),f=p-i,mg,mr; float md=9.; vec2 id; for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){ vec2 g=vec2(x,y); vec3 r=h3(ivec2(mod(i+g+.01,n)),s); vec2 d=g+.5+(r.xy-.5)*jit-f; float q=dot(d,d); if(q<md){ md=q; mr=d; mg=g; id=r.zx; } }
  float b=9.; for(int y=-2;y<=2;y++)for(int x=-2;x<=2;x++){ vec2 g=mg+vec2(x,y); vec3 r=h3(ivec2(mod(i+g+.01,n)),s); vec2 d=g+.5+(r.xy-.5)*jit-f; if(dot(mr-d,mr-d)>1e-5) b=min(b,dot(.5*(mr+d),normalize(d-mr))); } return vec4(sqrt(md),b,id); }
float line(float n,float w){ return smoothstep(w,0.,abs(n)); }
// drying cracks: long and straight, each on its own row, opening and closing along the grain. n = rows, w = half width in rows
float checks(vec2 p,float n,float along,float w,float much,int s){ float y=p.y*n,c=0.; for(int k=-1;k<=1;k++){ float i=floor(y)+float(k),j=mod(i+.01,n); vec3 r=h3(ivec2(int(j),5),s); float u=p.x*along+r.x*along,wn=an(vec2(u/along,(j+.5)/n),vec2(along*2.,n),s+3); float open=smoothstep(1.-much,1.35-much,.5+.75*an(vec2(u/along,(j+.5)/n),vec2(along,n),s+1)+.35*(r.z-.5)); c=max(c,open*smoothstep(1.,.35,abs(y-i-.5-.5*(r.y-.5)-.16*wn)/(w*(.35+.65*open)))); } return c; }
vec2 near(vec2 a,vec2 b){ return fract(a-b+.5)-.5; }
`;
// x = height, yzw = whatever the colour pass wants to know
const HEIGHT = LIB + /* glsl */`
// sawn or weathered wood, grain along u. age 0 = planed, 1 = years in the surf
vec4 wood(vec2 uv,float age,int s){ float w=.012*fb(uv,vec2(2.,4.),3,s),knot=0.,kr=0.; 
  for(int i=0;i<5;i++){ vec3 r=h3(ivec2(i,3),s); vec2 d=near(uv,r.xy)*vec2(.42,1.); float R=.010+.018*r.z,q=length(d)/R; w+=.021*exp(-q*q*.22)*sign(d.y)*(1.-exp(-abs(d.y)/R*2.)); float k=smoothstep(1.3,.75,q); if(k>knot){ knot=k; kr=q; } }
  vec2 p=uv+vec2(0.,w); float ph=(p.y)*(30.+6.*0.)+.55*fb(uv,vec2(1.,3.),2,s+9)*2.; float ring=fract(ph),late=smoothstep(.0,.12,ring)*smoothstep(1.,.45,ring);   // hard late wood stands, soft early wood weathers away
  float fib=an(p,vec2(5.,150.),s+20),fin=an(p,vec2(14.,256.),s+21),wide=fb(p,vec2(2.,14.),3,s+24);
  float chk=max(checks(p,15.,3.,.10+.05*age,.36+.16*age,s+31),.7*checks(p,37.,5.,.16,.34+.14*age,s+37));
  float splint=smoothstep(.28,.5,an(p,vec2(6.,60.),s+36)); float saw=.5+.5*sin(TAU*(uv.x*53.+1.1*an(uv,vec2(3.,6.),s+40)));
  float h=.70+.13*wide+(.08+.12*age)*(late-.5)+(.06+.05*age)*fib+.05*fin+.10*splint-.012*saw*(1.-age)*(.4+.9*smoothstep(-.1,.3,wide))-.55*chk; h=mix(h,.80-.10*smoothstep(.25,.0,abs(kr-1.))+.04*sin(kr*22.),knot);
  if(age>.7){ vec4 v=vor(uv*vec2(26.,22.),vec2(26.,22.),s+44,1.); float hole=smoothstep(.16,.10,v.x)*step(.86,v.z); h=mix(h,.12,hole); chk=max(chk,hole); }
  return vec4(h,late*.6+.4*(.5+.5*fib),chk,knot); }
void main(){ vec2 uv=vUv; vec4 o=vec4(0.);
  if(uL==0) o=wood(uv,.12,100); else if(uL==1) o=wood(uv,.45,200); else if(uL==2) o=wood(uv,1.,300);
  else if(uL==3){ // a pole with the bark peeled off: fibres, knots, a few strips of bast left on
    float w=.035*fb(uv,vec2(3.,3.),3,1); vec2 p=uv+vec2(0.,w); float f=an(p,vec2(4.,60.),4),g=an(p,vec2(9.,150.),5),r=1.-abs(an(p,vec2(2.,13.),6))*2.,b=fb(p,vec2(2.,6.),4,12),strip=smoothstep(.06,.10,b),chk=checks(p,9.,2.,.09,.5,16);
    o=vec4(.52+.13*r+.11*f+.05*g+strip*(.24+.14*an(p,vec2(12.,36.),8))-.42*chk*(1.-strip),.5+.5*f,chk,strip); }
  else if(uL==4){ // log bark: long plates that split along the trunk, each one flaking in steps
    vec2 q=uv+vec2(.050,.024)*vec2(fb(uv,vec2(5.,9.),4,1),fb(uv,vec2(4.,7.),4,5)); vec4 v=vor(q*vec2(4.,15.),vec2(4.,15.),9,1.),u=vor(q*vec2(11.,34.),vec2(11.,34.),13,1.); float fur=smoothstep(.00,.17,v.y-.03+.09*fb(uv,vec2(14.,44.),4,20)),fl=fb(uv,vec2(9.,26.),4,24),st=floor(clamp(.5+fl*1.2,0.,.99)*4.)/4.; float sub=smoothstep(.0,.10,u.y);
    float h=.10+.10*fb(uv,vec2(20.,50.),3,28)+fur*(.38+.20*v.z+.16*st+.10*fl)-.10*fur*(1.-sub)+.05*an(uv,vec2(60.,120.),31); o=vec4(h,st,fur,smoothstep(.05,.3,fb(uv,vec2(4.,4.),4,40)+.15*fl)); }
  else if(uL==5){ // laid rope: three round strands, yarns twisted the other way, loose fibres
    float a=uv.x*6.+uv.y,x=fract(a)*2.-1.,round_=sqrt(max(0.,1.-x*x*.96)); float y=abs(sin(TAU*.5*(uv.x*34.-uv.y*4.+x*.55))),fz=an(uv,vec2(40.,40.),3); o=vec4(.12+.62*round_+.16*y*round_+.07*fz,y,round_,.5+.5*fz); }
  else if(uL==6){ // sailcloth: over and under, seams with two rows of stitches, old creases
    vec2 t=uv*64.; float a=sin(TAU*.5*t.x),b=sin(TAU*.5*t.y),ck=mod(floor(t.x)+floor(t.y),2.),wv=mix(abs(b)*(.55+.45*abs(a)),abs(a)*(.55+.45*abs(b)),ck); float sv=abs(fract(uv.y*3.)-.5)/3.,seam=smoothstep(.020,.017,sv),st=smoothstep(.004,.002,abs(sv-.013))*step(.35,fract(uv.x*48.)); float cr=line(fb(uv,vec2(3.,3.),3,7),.03);
    o=vec4(.25+.30*wv+.25*seam+.14*st+.3*fb(uv,vec2(3.,3.),3,14)-.10*cr,seam,st,.5+.8*fb(uv,vec2(4.,4.),4,20)); }
  else if(uL==7){ // dressed stone: worked flat with a point chisel, chipped, pitted, one or two cracks
    float w=fb(uv,vec2(5.,5.),3,1); vec4 v=vor(uv*vec2(9.)+.8*vec2(w,fb(uv,vec2(5.,5.),3,2)),vec2(9.),3,1.); float ax=v.z*TAU,face=dot(vec2(cos(ax),sin(ax)),vec2(fb(uv,vec2(7.,7.),2,60),fb(uv,vec2(7.,7.),2,61)));
    float row=uv.y*46.+uv.x*11.*0.+uv.x*8.+.9*w*2.,ch=abs(fract(row)-.5)*2.,dash=smoothstep(-.1,.25,an(uv,vec2(14.,46.),8)),tool=ch*dash; float chip=smoothstep(.10,.22,fb(uv,vec2(4.,4.),5,12)),few=smoothstep(-.10,.28,fb(uv,vec2(4.,4.),3,26)),pit=few*(.8*smoothstep(.42,.66,an(uv,vec2(52.,52.),20))+smoothstep(.50,.72,an(uv,vec2(23.,23.),21))); float cr=line(fb(uv,vec2(3.,3.),5,30),.012)*smoothstep(-.02,.12,an(uv,vec2(3.,3.),36));
    float h=.70+.13*w+.10*face+.17*(tool-.5)*(1.-chip)-chip*(.20+.16*fb(uv,vec2(13.,13.),4,40))-.22*pit-.45*cr+.035*an(uv,vec2(120.,120.),44); o=vec4(h,chip,clamp(pit*.6+cr,0.,1.),smoothstep(.06,.17,fb(uv,vec2(5.,5.),5,50))); }
  else if(uL==8){ // the sawn end of a log: rings, drying cracks from the heart, a rim of bark
    vec2 c=uv-.5; float a=atan(c.y,c.x),r=length(c)*2.+.05*fb(uv,vec2(3.,3.),3,1),rg=fract(r*11.+.25*sin(a*3.)),late=smoothstep(0.,.15,rg)*smoothstep(1.,.5,rg); float cr=0.; for(int i=0;i<5;i++){ vec3 q=h3(ivec2(i,1),7); float da=abs(fract((a/TAU-q.x)+.5+.012*an(uv,vec2(18.,18.),9))-.5)*TAU*r; cr=max(cr,smoothstep(.030,.008,da/(.35+r))*smoothstep(.05,.18,r)*smoothstep(.55+.4*q.y,.4+.4*q.y,r)); }
    float rim=smoothstep(.86,.92,r),saw=.5+.5*sin(TAU*(uv.x*60.+uv.y*9.)); o=vec4(mix(.66+.12*late+.06*saw+.08*an(uv,vec2(70.,70.),12)-.6*cr,.66+.3*fb(uv,vec2(16.,16.),3,20),rim),late,cr,rim); }
  else if(uL==9){ float f=an(uv,vec2(90.,5.),1),g=an(uv+vec2(.02*an(uv,vec2(3.,3.),9),0.),vec2(34.,3.),2),k=smoothstep(.2,.45,an(uv,vec2(60.,6.),4)); o=vec4(.5+.28*f+.26*g+.18*k,.5+.5*g,k,0.); }
  else { float w=.10*fb(uv,vec2(3.,2.),3,1),r=1.-abs(sin((uv.y*5.+uv.x+w*3.)*TAU*.5)),f=an(uv+vec2(0.,w),vec2(6.,40.),4),node=line(fract(uv.x*3.+.2*an(uv,vec2(4.,4.),6))-.5,.05); o=vec4(.34+.42*(1.-r*r)+.16*f+.16*node-.05*an(uv,vec2(60.,60.),8),.5+.5*f,r,node); }
  gl_FragColor=vec4(clamp(o.x,.0,1.),o.yzw); }`;
const OUT = LIB + /* glsl */`
uniform sampler2D tH; uniform vec2 uStep; uniform vec2 uSlope; uniform int uOut;
vec3 L(float r,float g,float b){ return pow(vec3(r,g,b),vec3(2.2)); }
void main(){ vec2 uv=vUv; vec4 q=texture2D(tH,uv); float h=q.x,c=clamp(.5+(h-textureLod(tH,uv,4.).x)*1.5+(h-textureLod(tH,uv,2.5).x)*1.3,0.,1.); vec3 k=vec3(0.); float R=.85; vec3 g=h3(ivec2(gl_FragCoord.xy),3);
  float n=fb(uv,vec2(3.,4.),4,900),n2=fb(uv,vec2(9.,9.),3,910);
  if(uL<3){ vec3 a=uL==0?L(.50,.37,.25):uL==1?L(.43,.31,.20):L(.47,.44,.39),b=uL==0?L(.78,.635,.47):uL==1?L(.79,.64,.45):L(.86,.82,.75); k=mix(a,b,clamp(.18+.62*q.y+.35*n+.5*(h-.6),0.,1.)); k=mix(k,L(.62,.585,.52),clamp(.25+.9*n+.5*n2,0.,1.)*(uL==0?.45:uL==1?.35:.2)); k=mix(k,L(.30,.185,.11),q.w*(uL==2?.35:.62)); k*=1.-(uL==0?.45:.6)*q.z; R=uL==0?.68+.16*(1.-h)-.06*n:uL==1?.80+.12*(1.-h):.90; }
  else if(uL==3){ k=mix(L(.42,.32,.22),L(.72,.60,.45),clamp(.25+.5*q.y+.7*(h-.5)+.5*n,0.,1.)); k=mix(k,mix(L(.24,.17,.12),L(.44,.33,.24),q.y),q.w*.9); k*=1.-.55*q.z; R=.78+.14*q.w; }
  else if(uL==4){ k=mix(L(.20,.145,.105),mix(L(.42,.335,.26),L(.62,.525,.425),q.y+.3*n),smoothstep(.02,.70,h)); k=mix(k,mix(L(.22,.28,.10),L(.42,.48,.20),h),q.w*.55*smoothstep(.2,.6,h+n2)); R=.93-.06*q.y; }
  else if(uL==5){ k=mix(L(.26,.19,.11),L(.78,.655,.45),clamp(h*1.05-.12+.25*(q.w-.5),0.,1.)); k*=.72+.28*q.z; R=.94; }
  else if(uL==6){ k=mix(L(.70,.645,.54),L(.91,.88,.80),clamp(q.w+.25*(h-.5),0.,1.)); k*=1.-.16*q.y; k=mix(k,L(.55,.47,.34),q.z*.6); R=.95; }
  else if(uL==7){ k=mix(L(.45,.435,.405),L(.775,.745,.675),clamp(.42+.9*n+.35*n2+.7*(h-.6),0.,1.)); k=mix(k,L(.80,.785,.73),q.y*.35); k*=.93+.14*g.x*(.6+.4*g.y); vec3 li=mix(L(.50,.545,.33),L(.70,.70,.55),smoothstep(-.1,.2,n2)); k=mix(k,li,q.w*.5*(1.-.7*q.y)); k*=1.-.45*q.z; R=.86-.05*q.y+.06*q.w; }
  else if(uL==8){ k=mix(L(.44,.31,.185),L(.78,.62,.41),.28+.62*(1.-q.y)+.4*n2); k=mix(k,L(.16,.105,.07),max(q.z*.85,q.w*.9)); R=.86; }
  else if(uL==9){ k=mix(L(.27,.165,.09),L(.64,.47,.30),clamp(h+.3*n,0.,1.)); R=.94; }
  else { k=mix(L(.27,.215,.14),L(.68,.60,.44),clamp(h*1.1-.1+.3*n,0.,1.)); R=.9; }
  if(uOut==0){ gl_FragColor=vec4(k,h); return; }
  vec2 s=-vec2(texture2D(tH,uv+vec2(uStep.x,0.)).x-texture2D(tH,uv-vec2(uStep.x,0.)).x,texture2D(tH,uv+vec2(0.,uStep.y)).x-texture2D(tH,uv-vec2(0.,uStep.y)).x)*uSlope; s/=sqrt(1.+dot(s,s)); gl_FragColor=vec4(s*.5+.5,clamp(R+.12*(.5-c),0.05,1.),c); }`;
/** Draws the surfaces that are asked for, each one once. Two renders of 512 px (Low: 256) apiece, a frame apart from each other. */
function bakery(ctx) {
  const r = ctx.renderer, N = ctx.quality.tier === 'low' ? 256 : 512, scene = new THREE.Scene(), cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1), done = {}, REP = { wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: true, depthBuffer: false };
  const mk = (fs, u) => new THREE.ShaderMaterial({ vertexShader: 'varying vec2 vUv; void main(){ vUv=uv; gl_Position=vec4(position.xy,0.,1.); }', fragmentShader: fs, uniforms: u, depthTest: false, depthWrite: false, toneMapped: false });
  const hrt = new THREE.WebGLRenderTarget(N, N, { ...REP, type: THREE.HalfFloatType }), mH = mk(HEIGHT, { uL: { value: 0 } }), mO = mk(OUT, { uL: { value: 0 }, uOut: { value: 0 }, tH: { value: hrt.texture }, uStep: { value: new THREE.Vector2(1 / N, 1 / N) }, uSlope: { value: new THREE.Vector2() } }), quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mH); quad.frustumCulled = false; scene.add(quad);
  return (name) => { if (done[name]) return done[name]; const s = S[name], ac = r.autoClear, old = r.getRenderTarget(), aniso = Math.min(ctx.quality.aniso || 3, r.capabilities.getMaxAnisotropy()); r.autoClear = false; quad.material = mH; mH.uniforms.uL.value = mO.uniforms.uL.value = s.l; r.setRenderTarget(hrt); r.render(scene, cam); mO.uniforms.uSlope.value.set(s.d * N / 2 / s.m[0], s.d * N / 2 / s.m[1]); quad.material = mO;
    const [A, B] = [0, 1].map((k) => { const t = new THREE.WebGLRenderTarget(N, N, REP); t.texture.anisotropy = aniso; if (!k) t.texture.colorSpace = THREE.SRGBColorSpace; mO.uniforms.uOut.value = k; r.setRenderTarget(t); r.render(scene, cam); return t; }); r.setRenderTarget(old); r.autoClear = ac; return (done[name] = { A: A.texture, N: B.texture, size: N }); };
}
const PARS = /* glsl */`
varying vec2 vSf; uniform sampler2D tSfA,tSfN; uniform vec4 uSf; uniform float uSfPx; ${RELIEF}
float sfSh=1.,sfCav=1.,sfR=1.; vec3 sfG=vec3(0.);
`;
// uSf = metres per repeat along u and v, depth, pivot. `bump` in sfG is subtracted from the normal further down.
const BODY = (walk, fine) => /* glsl */`
{ vec3 sfV=normalize(vViewPosition),sfN=normalize(vNormal)*(gl_FrontFacing?1.:-1.),px=dFdx(-vViewPosition),py=dFdy(-vViewPosition); vec2 ux=dFdx(vSf),uy=dFdy(vSf),uv=vSf; float cd=length(vViewPosition),dep=uSf.z,e=0.,lod=max(0.,.5*log2(max(max(dot(ux,ux),dot(uy,uy)),1e-12))+uSfPx);
#define SFH(t) ((textureLod(tSfA,vSf+sfD*(t),lod).a-uSf.w)*dep)
  vec2 sfD=vec2(0.); vec2 rch=uRelief.xy*min(1.,.3+dep*24.);   // a groove of 9 mm is gone from sight long before one of 3 cm
#if POM > 0 && ${walk}
  float nv=dot(sfN,sfV),near_=1.-smoothstep(rch.x*.55,rch.x,cd); if(near_>0.&&nv>.04){ vec2 s=reliefScreen(sfV/max(nv,.22),px,py,sfN); sfD=s.x*ux+s.y*uy; dep*=near_; float sl=length(sfD*dep)*exp2(uSfPx-lod); if(sl>.7){ RELIEF_WALK(SFH,(1.-uSf.w)*dep,-uSf.w*dep,sl*.4+1.,e) uv+=sfD*e; } }
#endif
  vec4 a=texture2D(tSfA,uv),n=texture2D(tSfN,uv);
  // (plain reads: at an edge the relief jumps by a few texels at most)
  vec2 sl2=n.xy*2.-1.; float cav=n.w;
#if ${fine}
  float mk=1.-smoothstep(1.2,3.6,cd); if(mk>0.){ vec2 fu=uv*vec2(3.,5.)+.37; vec4 f=textureLod(tSfN,fu,lod+1.6); sl2+=(f.xy*2.-1.)*.42*mk; cav=mix(cav,clamp(cav+(f.w-.5)*.55,0.,1.),mk); }
#endif
  vec3 r1=cross(py,sfN),r2=cross(sfN,px); float dt=dot(px,r1); if(abs(dt)>1e-12){ vec2 g=sl2*uSf.xy; vec3 gg=(dot(ux,g)*r1+dot(uy,g)*r2)/dt; float gl=length(gg); sfG=gg*(min(gl,1.6)/max(gl,1e-5)); }
#if NUM_DIR_LIGHTS > 0
  vec3 sun=directionalLights[0].direction; float nl=dot(sfN,sun),fd=1.-smoothstep(rch.y*.6,rch.y,cd); if(nl>.02&&fd>0.){ vec2 s=reliefScreen(sun/max(nl,.2),px,py,sfN); dep=uSf.z; float h0=(textureLod(tSfA,uv,lod).a-uSf.w)*dep,rise=max((1.-uSf.w)*dep-h0,.0004),lk=reliefLooks(cd); sfD=s.x*ux+s.y*uy; vec2 b=uv; if(length(sfD*rise)*exp2(uSfPx-lod)>.4){
#undef SFH
#define SFH(t) ((textureLod(tSfA,b+sfD*(t),lod).a-uSf.w)*dep)
    RELIEF_SUN(SFH,h0,lk>1.?rise:rise*.5,lk,sfSh) sfSh=mix(1.,sfSh,fd); } }
#endif
#undef SFH
  sfCav=mix(1.,.45+1.1*cav,1.-smoothstep(30.,60.,cd)); sfR=n.z; diffuseColor.rgb*=a.rgb*mix(1.,sfCav,.45); }
`;
/** Dress `mat` as surface `name`. Must come before ctx.weatherize and any patch that paints on top (moss, blood, frost). opt.m overrides metres per repeat, opt.fine = false leaves out the close-up layer. */
export function surface(ctx, mat, name, { m = null, d = null, fine = true } = {}) {
  const s = S[name], bake = (ctx.bakeSurface ??= bakery(ctx)), T = bake(name), r = reliefUniform(ctx), [mu, mv] = m || s.m;
  mat.roughness = 1; const set = () => { const q = ctx.quality.relief; reliefDefines(mat, { relief: { pom: Math.max(5, Math.round(q.pom * 0.65)), shadow: Math.max(1, Math.round(q.shadow * 0.6)) } }); }; /* shallow, so two thirds of the looks are plenty */ set(); ctx.events.on('quality', set);
  return patch(mat, 'surf' + (s.walk ? 1 : 0) + (fine ? 1 : 0), { tSfA: { value: T.A }, tSfN: { value: T.N }, uSf: { value: new THREE.Vector4(mu, mv, d ?? s.d, s.piv) }, uSfPx: { value: Math.log2(T.size) }, uRelief: r }, (sh) => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vSf;').replace('#include <uv_vertex>', '#include <uv_vertex>\nvSf=uv;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\n' + PARS).replace('#include <map_fragment>', BODY(s.walk, fine ? 1 : 0) + '#include <map_fragment>').replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor=sfR;')
      .replace('#include <normal_fragment_maps>', 'normal=normalize(normal-sfG);\n#include <normal_fragment_maps>')
      .replace('#include <aomap_fragment>', '#include <aomap_fragment>\n{ float c=min(sfCav,1.); reflectedLight.indirectDiffuse*=c; reflectedLight.indirectSpecular*=c*c; reflectedLight.directDiffuse*=sfSh*mix(1.,c,.3); reflectedLight.directSpecular*=sfSh*c; }');
  });
}
