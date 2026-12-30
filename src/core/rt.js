// Software ray tracing for WebGL2. No RT hardware is reachable from the web, so every ray is a loop in a fragment shader.
// What the rays hit:
//   - two distance-field volumes around the player, drawn slice by slice on the GPU from the physics colliders and the terrain heights
//     (near: 32x16x32 m at 25 cm, far: 128x48x128 m at 1 m). Channels: r distance, g leaf density, b material. Rebuilt in the background.
//   - the panther as 14 capsules, always exact and in front of the volumes
//   - the depth buffer for the first half metre (paws, pebbles, roots) and for reflections
//   - the terrain height map for what is further away, the sun shadow map for light at the hit point, the sky for rays that leave.
// Passes, all at half resolution: G (depth + normal + sun share + gloss) -> trace + reproject history -> 2-3 edge-aware blurs -> reflections.
// The pipeline's composite then multiplies the sun part of each pixel by the traced shadow and the sky part by the traced light.
import * as THREE from 'three';
import { CLIMB_TREES, height } from '../world/layout.js';

const DIM = [[128, 64, 128, 0.25, 4, 3], [128, 48, 128, 1, 8, 6]]; // voxels x,y,z, metres per voxel, metres per list cell, furthest distance stored
const LW = 256, LH = [48, 96], NCAT = 14;
const VS = 'out vec2 vUv; void main(){ vUv=uv; gl_Position=vec4(position.xy,0.,1.); }';
const PALETTE = ['.10,.12,.05', '.02,.07,.09', '.20,.15,.10', '.27,.26,.24', '.30,.20,.11', '.33,.32,.30', '.075,.115,.04', '.02,.22,.62']; // ground (looked up instead), water, bark, rock, wood, stone, leaves, panther
export const MAT = { ground: 0, water: 1, bark: 2, rock: 3, wood: 4, stone: 5, leaf: 6, cat: 7 };

/** 64x64 blue noise by void and cluster, `n` independent channels. */
function blueNoise(rand, S = 64) {
  const N = S * S, out = new Uint8Array(N * 4), K = new Float32Array(N); for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { const dx = Math.min(x, S - x), dy = Math.min(y, S - y); K[y * S + x] = Math.exp(-(dx * dx + dy * dy) / 3.6); }
  const near = []; for (let y = -7; y <= 7; y++) for (let x = -7; x <= 7; x++) near.push([x, y, K[((y + S) % S) * S + ((x + S) % S)]]);
  for (let c = 0; c < 4; c++) { const E = new Float32Array(N), used = new Uint8Array(N); for (let i = 0; i < N; i++) E[i] = rand() * 1e-3; // fill the largest void, 4096 times. Bucketed by rows so it stays cheap
    const rowMin = new Float32Array(S), rowAt = new Int32Array(S), scan = (y) => { let m = 1e9, a = 0; for (let x = 0; x < S; x++) { const i = y * S + x; if (!used[i] && E[i] < m) { m = E[i]; a = i; } } rowMin[y] = m; rowAt[y] = a; }; for (let y = 0; y < S; y++) scan(y);
    for (let k = 0; k < N; k++) { let b = 0; for (let y = 1; y < S; y++) if (rowMin[y] < rowMin[b]) b = y; const i = rowAt[b], ix = i % S, iy = (i / S) | 0; used[i] = 1; out[i * 4 + c] = (k * 256 / N) | 0; for (const [dx, dy, w] of near) E[((iy + dy + S) % S) * S + ((ix + dx + S) % S)] += w; for (let dy = -7; dy <= 7; dy++) scan((iy + dy + S) % S); } }
  const t = new THREE.DataTexture(out, S, S); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.needsUpdate = true; return t;
}

const OCT = /* glsl */`
vec2 octE(vec3 n){ n/=abs(n.x)+abs(n.y)+abs(n.z); return n.y>=0.?n.xz:(1.-abs(n.zx))*vec2(n.x>=0.?1.:-1.,n.z>=0.?1.:-1.); }
vec3 octD(vec2 e){ vec3 n=vec3(e.x,1.-abs(e.x)-abs(e.y),e.y); if(n.y<0.) n.xz=(1.-abs(n.zx))*vec2(n.x>=0.?1.:-1.,n.z>=0.?1.:-1.); return normalize(n); }`;
/** alpha of the scene target: 1 = unknown, else 2 + share of sunlight (0..61) + 64 * gloss (0..30, 31 = grass or leaf). Written by every opaque standard material (see shaderlib). -> share, gloss, leaf */
export const UNPACK = /* glsl */`
vec3 unpackA(float a){ if(a<1.5) return vec3(.5,0.,0.); a=floor(a-1.5); float g=floor(a/64.); return vec3((a-g*64.)/61.,g>30.5?0.:g/30.,step(30.5,g)); }`;
/** One tap of the sun shadow map at a world point: 1 lit, 0 shaded, -1 outside the map. */
export const SHADOW_AT = /* glsl */`
#include <packing>
uniform highp sampler2DShadow tSh; uniform mat4 uShM; uniform float uShOn;
float shadowAt(vec3 p){ vec4 c=uShM*vec4(p,1.); if(uShOn<.5||max(abs(c.x-.5),abs(c.y-.5))>.49||c.z>1.) return -1.; return texture(tSh,vec3(c.xy,c.z-.0011)); }`;
/** Everything a shader needs to trace the scene. Uniforms: rt.uniforms. */
const SCENE = (TERRAIN) => /* glsl */`
precision highp float; precision highp sampler2D; precision highp sampler3D;
${SHADOW_AT}
uniform sampler3D tV0,tV1; uniform vec3 uV0,uV1,uAmb,uSunRad,uSunDir; uniform sampler2D tSplat; uniform float uSnow; uniform vec4 uCat[${NCAT * 2}]; uniform vec4 uCatB;
${TERRAIN}
const vec3 X0=vec3(32.,16.,32.), X1=vec3(128.,48.,128.);
const vec3 PAL[8]=vec3[8](${PALETTE.map((p) => `vec3(${p})`).join(',')});
vec4 s0(vec3 q){ return textureLod(tV0,q.xzy,0.); } vec4 s1(vec3 q){ return textureLod(tV1,q.xzy,0.); } // stored x,z,y
bool inBox(vec3 q){ vec3 a=abs(q-.5); return max(a.x,max(a.y,a.z))<.49; }
float floorAt(vec2 p){ vec2 q=p-vec2(30.,12.); return max(terrainH(p),dot(q,q)<256.?3.1:(dot(p,p)>3600.?0.:-99.)); }
/** March o+d*t. Returns distance or -1. T = light that got through leaves, m = material. */
float march(vec3 o,vec3 d,float t,float tmax,int steps,out float T,out int m){
  T=1.; m=0; bool free=false; float t0=t;
  for(int i=0;i<40;i++){ if(i>=steps||t>tmax) return -1.; vec3 p=o+d*t, q=(p-uV0)/X0; float h,v,s; vec4 c;
    if(inBox(q)){ c=s0(q); h=c.r*4.-1.; v=.25; }
    else { q=(p-uV1)/X1; if(inBox(q)){ c=s1(q); h=c.r*8.-2.; v=1.; } else { if(p.y>44.) return -1.; c=vec4(0.); h=p.y-floorAt(p.xz); v=2.; } }
    if(h>v*.7||t-t0>v*2.5) free=true;                              // a ray that starts inside its own (rougher) collider first has to get out
    if(free&&h<v*.3){ m=v<1.5?int((v<.5?texelFetch(tV0,ivec3(q.xzy*vec3(128.,128.,64.)),0):texelFetch(tV1,ivec3(q.xzy*vec3(128.,128.,48.)),0)).b*15.+.5):0; if(m>1) return t; h=p.y-floorAt(p.xz); if(h<.05+t*.002){ if(m==0&&terrainH(p.xz)<p.y-.4) m=1; return t; } } // ground and water are checked against the exact height, or low rays would stick to them
    s=max(h*.96,v*.55); T*=exp(-c.g*.62*s*smoothstep(.4,1.6,t)); if(T<.04) { m=6; return t; } t+=s; }
  return -1.; }
float cap(vec3 ro,vec3 rd,vec4 A,vec4 B){ vec3 ba=B.xyz-A.xyz,oa=ro-A.xyz; float r=A.w, bb=dot(ba,ba),bd=dot(ba,rd),bo=dot(ba,oa),rdoa=dot(rd,oa),oo=dot(oa,oa); { vec3 q=oa-ba*clamp(bo/bb,0.,1.); if(dot(q,q)<r*r*1.7) return -1.; }
  float a=bb-bd*bd,b=bb*rdoa-bo*bd,c=bb*oo-bo*bo-r*r*bb,h=b*b-a*c; if(h>=0.){ float t=(-b-sqrt(h))/max(a,1e-6), y=bo+t*bd; if(y>0.&&y<bb) return t; vec3 oc=y<=0.?oa:ro-B.xyz; b=dot(rd,oc); c=dot(oc,oc)-r*r; h=b*b-c; if(h>0.) return -b-sqrt(h); } return -1.; }
float catHit(vec3 o,vec3 d){ vec3 c=uCatB.xyz-o; float k=max(dot(c,d),0.); if(length(c-d*k)>uCatB.w) return -1.; float t=1e9; for(int i=0;i<${NCAT};i++){ float h=cap(o,d,uCat[i*2],uCat[i*2+1]); if(h>0.) t=min(t,h); } return t<1e8?t:-1.; }
vec3 groundCol(vec3 p,float ny){ vec4 S=texture(tSplat,(p.xz+128.25)/256.); vec3 c=mix(vec3(.085,.125,.035),vec3(.13,.08,.045),S.g); c=mix(c,vec3(.24,.165,.10),S.b); c=mix(c,vec3(.25,.24,.21),max(S.a,smoothstep(.8,.68,ny))); return mix(c,vec3(.60,.50,.36),S.r); }
/** Light leaving the hit point toward the ray. */
vec3 shadeHit(vec3 p,int m){ vec3 n,q=(p-uV0)/X0;
  vec3 A; if(m==0){ n=terrainN(p.xz); A=groundCol(p,n.y); } else { A=PAL[m]; if(m==1||m==6) n=vec3(0.,1.,0.); else if(inBox(q)){ const vec2 k=vec2(.012,0.); const float y=.024; n=normalize(vec3(s0(q+k.xyy).r-s0(q-k.xyy).r,s0(q+vec3(0.,y,0.)).r-s0(q-vec3(0.,y,0.)).r,s0(q+k.yyx).r-s0(q-k.yyx).r)+1e-4); } else n=normalize(vec3(uSunDir.x,.4,uSunDir.z)); }
  if(n.y>.4) A=mix(A,vec3(.8),uSnow*step(.1,p.y)); float s=shadowAt(p+n*.2); if(s<0.) s=.8; float k=m==6?.55:max(dot(n,uSunDir),0.); return A*(uSunRad*k*s+uAmb*(.55+.35*n.y)); }
`;

/** Leaf crowns as soft ellipsoids [x, y, z, rx, ry, rz, density]: climbing trees from the blueprint, forest trees from plants.js. Also used by core/sunmaps.js. */
export function crowns(ctx) { if (ctx.plants?.crowns) return ctx.plants.crowns; // the baked trees know where their leaves are
 
  const out = []; for (const t of CLIMB_TREES) { const y = height(t.x, t.z); if (t.kind === 'elder') out.push([t.x + 0.3, y + t.h * 0.66, t.z, 9.5, 5.6, 9.5, 0.55]); else if (t.kind === 'palm') out.push([t.x + t.h * t.lean, y + t.h * 0.97, t.z, 2.7, 1.1, 2.7, 0.45]); else if (t.kind === 'giant') { const d = t.deck ?? y + t.h * 0.6; out.push([t.x, (d + y + t.h) / 2 + 1, t.z, 8.5, (y + t.h - d) * 0.55, 8.5, 0.5]); } else out.push([t.x + t.h * t.lean * 0.7, y + t.h * 0.78, t.z, t.h * 0.36, t.h * 0.24, t.h * 0.36, 0.62]); }
  for (const s of ctx.physics.statics) if (s.crown) out.push(s.crown); // forest trees: plants.js hangs [x, y, z, rx, ry, rz, density] on the lowest piece of each trunk
  return out;
}

export class RayTracer {
  constructor(ctx, pipe) {
    this.ctx = ctx; this.pipe = pipe; this.frame = 0; this.level = 0; const T = ctx.terrainMaps, P = pipe.uniforms, U = ctx.uniforms; const v3 = () => new THREE.Vector3(), HF = { type: THREE.HalfFloatType, depthBuffer: false, generateMipmaps: false }; this.HF = HF;
    const V = (d) => { const t = new THREE.WebGL3DRenderTarget(d[0], d[1], d[2], { type: THREE.UnsignedByteType, format: THREE.RGBAFormat, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false, depthBuffer: false }); return t; };
    // slices are drawn along y, but a 3D target's layers are its third axis: the volume is stored x,z,y and the shaders swizzle
    this.vol = DIM.map((d) => ({ d, rt: [0, 1].map(() => V([d[0], d[2], d[1]])), o: [v3(), v3()], cur: 0, slice: -1, at: new THREE.Vector3(1e9, 0, 0), age: 1e9, ready: false }));
    this.data = LH.map((h) => { const t = new THREE.DataTexture(new Float32Array(LW * h * 4), LW, h, THREE.RGBAFormat, THREE.FloatType); t.needsUpdate = true; return t; });
    this.noise = blueNoise(ctx.rng(11));
    /** Shared by every shader that traces. */
    this.uniforms = { tV0: { value: null }, tV1: { value: null }, uV0: { value: v3() }, uV1: { value: v3() }, uAmb: U.uAmbient, uSunRad: U.uSunRad, uSunDir: U.uSunDir, uSnow: U.uSnow, tSh: { value: null }, uShM: { value: new THREE.Matrix4() }, uShOn: { value: 0 }, tSplat: { value: T.splat }, ...T.uniforms, uCat: { value: Array.from({ length: NCAT * 2 }, () => new THREE.Vector4(0, -99, 0, 0.1)) }, uCatB: { value: new THREE.Vector4(0, -99, 0, 1) } };
    this.glsl = SCENE(T.glsl);
    const m = (fs, u, defines = {}) => new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: VS, fragmentShader: `precision highp float; precision highp sampler2D; precision highp sampler3D; in vec2 vUv;\n${fs}`, uniforms: u, defines, depthTest: false, depthWrite: false, toneMapped: false });
    this.make = m;

    // ---------------------------------------------------------------- volume slices
    this.mSlice = [0, 1].map((l) => m(`layout(location=0) out vec4 o0; uniform sampler2D tP; uniform vec3 uO; uniform float uY; ${T.glsl}
      const int LW=${LW}; const float VX=${DIM[l][3].toFixed(3)},CS=${DIM[l][4].toFixed(1)},FARD=${DIM[l][5].toFixed(1)}; const ivec3 NC=ivec3(${DIM[l].slice(0, 3).map((n) => (n * DIM[l][3]) / DIM[l][4]).join(',')});
      vec4 F(int i){ return texelFetch(tP,ivec2(i%LW,i/LW),0); } vec3 rot(vec4 q,vec3 v){ return v+2.*cross(q.xyz,cross(q.xyz,v)+q.w*v); }
      void main(){ vec3 r=vec3(gl_FragCoord.x,uY,gl_FragCoord.y)*VX, p=uO+r; vec4 h=terrainRaw(p.xz); float g=h.x+h.y, d=(p.y-g)*sqrt(max(.05,1.-h.z*h.z-h.w*h.w)), den=0., m=0.; { vec2 pd=p.xz-vec2(30.,12.); float w=dot(pd,pd)<256.?p.y-3.1:(dot(p.xz,p.xz)>3600.?p.y:1e3); if(w<d){ d=w; m=1.; } }
        ivec3 c=clamp(ivec3(r/CS),ivec3(0),NC-1); vec4 H=F(c.x+NC.x*(c.y+NC.y*c.z)); int n=int(H.y), at=int(H.x);
        for(int i=0;i<72;i++){ if(i>=n) break; int k=i+at; int id=int(F(k/4)[k%4]); vec4 A=F(id),B=F(id+1),C=F(id+2); int ty=int(A.w)%4; float mt=floor(A.w/4.), s;
          if(ty==0){ vec3 ba=B.xyz-A.xyz,pa=p-A.xyz; float u=clamp(dot(pa,ba)/dot(ba,ba),0.,1.); s=length(pa-ba*u)-mix(B.w,C.x,u); }
          else if(ty==1){ vec3 q=rot(C,p-A.xyz)/B.xyz; float k0=length(q),k1=length(q/B.xyz); s=k0*(k0-1.)/max(k1,1e-4); }
          else if(ty==2){ vec3 q=abs(rot(C,p-A.xyz))-B.xyz; s=length(max(q,0.))+min(max(q.x,max(q.y,q.z)),0.); }
          else { vec3 q=(p-A.xyz)/B.xyz; float e=length(q); den=max(den,B.w*smoothstep(1.1,.7,e)); s=1e3; }
          if(s<d){ d=s; m=mt; } }
        if(den>0.){ vec3 q=floor(p*${l ? '.7' : '1.1'}); den*=.25+1.5*fract(sin(dot(q,vec3(12.99,78.23,37.72)))*4375.85); } // clumps and gaps, so that crowns do not reflect as smooth balls
        o0=vec4(clamp((d+FARD/3.)/(FARD*4./3.),0.,1.),den,m/15.,1.); }`, { tP: { value: this.data[l] }, uO: { value: v3() }, uY: { value: 0 }, ...T.uniforms }));

    // ---------------------------------------------------------------- G: depth, normal, sun share + gloss at half resolution
    const W = { uInvProj: P.uInvProj, uInvView: P.uInvView, uProj: P.uProj, uView: P.uView };
    this.uDiv = { value: 2 }; /* full-size pixels across one traced pixel: 2, or 3 at the light level */ this.uGpx = { value: new THREE.Vector2() }; this.uFr = { value: 0 };
    this.mG = m(`layout(location=0) out vec4 o0; uniform sampler2D tDepth,tScene; uniform mat4 uProj,uInvProj,uInvView; uniform vec2 uRes; uniform int uDiv; ${OCT}
      float Z(ivec2 i){ return texelFetch(tDepth,clamp(i,ivec2(0),ivec2(uRes)-1),0).x; } vec3 vp(vec2 px,float z){ vec4 q=uInvProj*vec4(vec3(px/uRes,z)*2.-1.,1.); return q.xyz/q.w; }
      void main(){ ivec2 h=ivec2(gl_FragCoord.xy),b=h*uDiv,s=b; float z=Z(b); bool far=((h.x+h.y)&1)==1; for(int k=1;k<4;k++){ ivec2 i=b+ivec2(k&1,k>>1)*(uDiv-1); float q=Z(i); if(far?q>z:q<z){ z=q; s=i; } }
        if(z>.999999){ o0=vec4(3e4,0.,1.,1.); return; } vec2 c=vec2(s)+.5; vec3 p=vp(c,z); int k=clamp(int(.0021*uProj[1][1]*uRes.y/-p.z+.5),1,9); float w=float(k); // slopes are measured over 4 mm at least: up close the step from one hair of the coat to the next is not the shape of the body
        vec3 l=vp(c-vec2(w,0.),Z(s-ivec2(k,0))),r=vp(c+vec2(w,0.),Z(s+ivec2(k,0))),d=vp(c-vec2(0.,w),Z(s-ivec2(0,k))),u=vp(c+vec2(0.,w),Z(s+ivec2(0,k)));
        vec3 dx=abs(l.z-p.z)<abs(r.z-p.z)?p-l:r-p, dy=abs(d.z-p.z)<abs(u.z-p.z)?p-d:u-p; vec3 n=normalize(cross(dx,dy)); n=mat3(uInvView)*n; o0=vec4(-p.z,octE(n),texelFetch(tScene,s,0).a); }`, { tDepth: P.tDepth, tScene: P.tScene, uRes: P.uRes, uDiv: this.uDiv, ...W });

    // ---------------------------------------------------------------- trace + history
    const SCREEN = /* glsl */`
      uniform sampler2D tG,tDepth,tScene,tBN; uniform mat4 uProj,uInvProj,uView,uInvView; uniform float uFr; ${OCT} ${UNPACK}
      vec3 wpos(vec2 u,float z){ vec2 n=u*2.-1.; vec3 v=vec3((n.x+uProj[2][0])/uProj[0][0],(n.y+uProj[2][1])/uProj[1][1],-1.)*z; return (uInvView*vec4(v,1.)).xyz; }
      float lin(float d){ return uProj[3][2]/(d*2.-1.+uProj[2][2]); }
      vec4 bn(ivec2 i){ return fract(texelFetch(tBN,i&63,0)+uFr*vec4(.61803,.75488,.56984,.81917)+.002); }
      /** screen march in world units, thick surfaces. returns uv, hit in z */
      vec3 near(vec3 P,vec3 d,float t0,float gr,int n,float thick,float j){ vec4 a=uProj*(uView*vec4(P,1.)),b=uProj*(uView*vec4(d,0.)); float t=t0*(1.+(gr-1.)*j); for(int i=0;i<24;i++){ if(i>=n) break; vec4 c=a+b*t; if(c.w<.1) break; vec2 u=c.xy/c.w*.5+.5; if(u.x<0.||u.y<0.||u.x>1.||u.y>1.) break; float z=lin(textureLod(tDepth,u,0.).x),k=c.w-z; if(k>.006*c.w+.008&&k<thick+t*.25) return vec3(u,1.); t*=gr; } return vec3(0.); }`;
    this.hist = null; const H = (this.uH = { tHist: { value: null }, tLen: { value: null }, tPG: { value: null }, uPV: { value: new THREE.Matrix4() }, uPP: { value: new THREE.Matrix4() }, uHas: { value: 0 }, uMove: { value: 0 }, uSunR: { value: 0.022 } });
    this.uScreen = { tG: { value: null }, tDepth: P.tDepth, tScene: P.tScene, tBN: { value: this.noise }, uFr: this.uFr, ...W };
    this.mTrace = m(`layout(location=0) out vec4 o0; layout(location=1) out vec4 o1; ${this.glsl} ${SCREEN} uniform sampler2D tHist,tLen,tPG; uniform mat4 uPV,uPP; uniform float uHas,uMove,uSunR;
      vec3 light(vec3 P,vec3 N,float z,vec4 b,bool leafy){ float a=b.x*6.2832,y=b.y*2.-1.; vec3 d=normalize(N*1.002+vec3(sqrt(1.-y*y)*vec2(cos(a),sin(a)),y).xzy);
        vec3 s=leafy?vec3(0.):near(P+N*(.008+.002*z),d,.05+.004*z,1.75,NEARN,.18,b.z); if(s.z>.5) return min(textureLod(tScene,s.xy,0.).rgb/uAmb,vec3(4.));
        float T; int m; vec3 o=P+N*(.06+.003*z); float t=march(o,d,.12,34.,STEPS,T,m), c=catHit(o,d); if(c>0.&&(t<0.||c<t)){ t=c; m=7; }
        vec3 L=vec3(1.); if(t>0.){ vec3 p=o+d*t; vec4 q=uProj*(uView*vec4(p,1.)); vec2 u=q.xy/q.w*.5+.5; vec3 h; bool on=q.w>.2&&all(greaterThan(u,vec2(.01)))&&all(lessThan(u,vec2(.99))); if(on){ float zz=lin(textureLod(tDepth,u,0.).x); on=abs(zz-q.w)<.12+.03*q.w; }
            h=on?textureLod(tScene,u,0.).rgb:shadeHit(p,m); L=h/uAmb; }
        vec3 leaf=PAL[6]*(uSunRad*.5+uAmb)/uAmb+.12; return min(mix(leaf,L,T),vec3(4.)); }
      float sunRay(vec3 P,vec3 N,float z,vec4 b,bool leafy){ if(uSunDir.y<-.02) return 1.; float a=b.w*6.2832,r=sqrt(b.z)*uSunR; vec3 X=normalize(cross(uSunDir,vec3(.3,1.,.2))),d=normalize(uSunDir+(X*cos(a)+cross(uSunDir,X)*sin(a))*r);
        vec3 s=z<(leafy?8.:30.)?near(P+N*(.006+.0015*z),d,.022+.003*z,1.55,SUNN,leafy?.04:.10,b.y):vec3(0.); if(s.z>.5&&(z<18.||b.x>(z-18.)/12.)) return 0.;
        vec4 c=uShM*vec4(P,1.); vec2 e=abs(c.xy-.5); float k=smoothstep(.43,.49,max(e.x,e.y)); float v=1.;
        { float t=2.5,w=1.; for(int i=0;i<9;i++){ vec3 p=P+uSunDir*t; if(p.y>29.) break; w=min(w,(p.y-terrainH(p.xz)+.12)/t); t*=1.55; } v=smoothstep(-uSunR,uSunR*1.6,w); } // hills shade everything, the shadow map has no terrain in it
        if(b.x<k||uShOn<.5){ float T; int m; float t=march(P+N*.5,d,.9,80.,STEPS,T,m); v*=t>0.&&m!=6?0.:T; } return v; }
      void main(){ ivec2 ip=ivec2(gl_FragCoord.xy); vec4 g=texelFetch(tG,ip,0); float z=g.x; vec3 P=wpos(vUv,z); o1=vec4(0.); if(z>220.||P.y<-.3){ o0=vec4(1.); return; }
        vec3 N=octD(g.yz); vec4 b=bn(ip); bool leafy=unpackA(g.w).z>.5; vec3 L=light(P,N,z,b,leafy);
        #if RAYS>1
          L=.5*(L+light(P,N,z,fract(b.yzwx+.37),leafy));
        #endif
        float s=sunRay(P,N,z,b.zwxy,leafy); vec4 c=vec4(L,s); float n=0.;
        // history: the four nearest old pixels that saw the same surface
        if(uHas>.5){ vec4 q=uPV*vec4(P,1.); float pz=-q.z; vec4 h=uPP*q; vec2 u=h.xy/h.w*.5+.5; vec2 S=vec2(textureSize(tPG,0)); if(all(greaterThan(u,vec2(0.)))&&all(lessThan(u,vec2(1.)))){ vec2 f=u*S-.5; ivec2 i=ivec2(floor(f)); f-=vec2(i); vec4 A=vec4(0.); float w=0.,l=0.; for(int k=0;k<4;k++){ ivec2 o=ivec2(k&1,k>>1),j=clamp(i+o,ivec2(0),ivec2(S)-1); float zz=texelFetch(tPG,j,0).x; float e=(o.x==1?f.x:1.-f.x)*(o.y==1?f.y:1.-f.y)*step(abs(zz-pz),.04+.045*pz)+1e-6; if(abs(zz-pz)>.04+.045*pz) e=0.; A+=texelFetch(tHist,j,0)*e; l+=texelFetch(tLen,j,0).x*e; w+=e; }
            if(w>.02){ A/=w; n=min(l/w*64.,NMAX); float near2=1.-smoothstep(1.,2.6,distance(P,uCatB.xyz)); float ns=min(n,mix(NMAX*.6,4.,near2*uMove)); c=vec4(mix(A.rgb,c.rgb,1./(1.+mix(n,min(n,8.),near2*uMove))),mix(A.a,c.a,1./(1.+ns))); } } }
        if(!(c.r+c.g+c.b+c.a<1e4)) c=vec4(1.); o0=c; o1=vec4((n+1.)/64.,0.,0.,1.); }`, { ...this.uniforms, ...this.uScreen, ...H }, { RAYS: 1, STEPS: 18, NEARN: 5, SUNN: 7, NMAX: '28.' });

    // ---------------------------------------------------------------- edge-aware a-trous blur
    this.mBlur = m(`layout(location=0) out vec4 o0; uniform sampler2D tG,tC,tLen; uniform mat4 uProj; uniform int uStep; ${OCT}
      vec3 vp(ivec2 i,float z,vec2 S){ vec2 n=(vec2(i)+.5)/S*2.-1.; return vec3((n.x+uProj[2][0])/uProj[0][0],(n.y+uProj[2][1])/uProj[1][1],-1.)*z; } uniform mat4 uInvView;
      void main(){ ivec2 ip=ivec2(gl_FragCoord.xy); vec4 g=texelFetch(tG,ip,0),c=texelFetch(tC,ip,0); if(g.x>220.){ o0=c; return; } vec2 S=vec2(textureSize(tG,0)); ivec2 M=ivec2(S)-1; vec3 N=octD(g.yz),Nv=transpose(mat3(uInvView))*N,p=vp(ip,g.x,S); float l=texelFetch(tLen,ip,0).x*64.; float ks=1./mix(.55,.10,clamp(l/10.,0.,1.)),kp=1./(.012*g.x+.012),kl=1./mix(4.,.5,clamp(l/16.,0.,1.));
        vec4 A=c; vec2 w=vec2(1.); float lc=dot(c.rgb,vec3(.33)); for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){ if(x==0&&y==0) continue; ivec2 j=clamp(ip+ivec2(x,y)*uStep,ivec2(0),M); vec4 h=texelFetch(tG,j,0),q=texelFetch(tC,j,0); float e=(x==0||y==0)?.5:.25; e*=exp(-abs(dot(Nv,vp(j,h.x,S)-p))*kp)*pow(max(dot(N,octD(h.yz)),0.),6.)+.0005*step(abs(h.x-g.x),.03*g.x); float a=e*exp(-abs(dot(q.rgb,vec3(.33))-lc)*kl),b=e*exp(-abs(q.a-c.a)*ks); A+=vec4(q.rgb*a,q.a*b); w+=vec2(a,b); }
        o0=vec4(A.rgb/w.x,A.a/w.y); }`, { tG: this.uScreen.tG, tC: { value: null }, tLen: { value: null }, uProj: P.uProj, uInvView: P.uInvView, uStep: { value: 1 } });

    // ---------------------------------------------------------------- reflections: what the ray saw minus what the material already took from the sky map
    this.mRefl = m(`layout(location=0) out vec4 o0; ${this.glsl} ${SCREEN} uniform sampler2D tHistR,tPG,uSkyTex; uniform mat4 uPV,uPP; uniform float uHas,uEnvI;
      void main(){ ivec2 ip=ivec2(gl_FragCoord.xy); vec4 g=texelFetch(tG,ip,0); float gl=unpackA(g.w).y,z=g.x; o0=vec4(0.); if(gl<.04||z>90.) return; vec3 P=wpos(vUv,z),N=octD(g.yz),V=normalize(P-uInvView[3].xyz); vec4 b=bn(ip+23); float ro=.5*(1.-gl);
        vec3 H=normalize(N+(b.xyz*2.-1.)*ro*ro*1.1),R=reflect(V,H); if(dot(R,N)<.02) R=normalize(R+N*(.05-dot(R,N))); vec3 D=vec3(0.);
        vec2 su=vec2(atan(R.z,R.x)/6.28319+.5,asin(clamp(R.y,-1.,1.))/3.14159+.5); vec3 env=textureLod(uSkyTex,su,ro*7.).rgb*uEnvI;
        vec3 s=near(P+N*(.01+.002*z),R,.06+.008*z,1.42,RSS,.4,b.w); if(s.z>.5) D=min(textureLod(tScene,s.xy,0.).rgb,vec3(8.))-env;
        else { float T; int m; vec3 o=P+N*(.05+.003*z); float t=march(o,R,.3,60.,STEPS,T,m),c=catHit(o,R); if(c>0.&&(t<0.||c<t)){ t=c; m=7; } vec3 leaf=PAL[6]*(uSunRad*.3+uAmb*.8); D=t>0.?mix(leaf,shadeHit(o+R*t,m),T)-env:(1.-T)*(leaf-env); }
        vec4 c=vec4(D,1.); if(uHas>.5){ vec4 q=uPV*vec4(P,1.); float pz=-q.z; vec4 h=uPP*q; vec2 u=h.xy/h.w*.5+.5; if(all(greaterThan(u,vec2(0.)))&&all(lessThan(u,vec2(1.)))){ float zz=textureLod(tPG,u,0.).x; vec4 A=textureLod(tHistR,u,0.); if(abs(zz-pz)<.04+.05*pz&&A.a>.9) c.rgb=mix(A.rgb,c.rgb,.14); } }
        if(!(abs(c.r+c.g+c.b)<1e3)) c=vec4(0.); o0=c; }`, { ...this.uniforms, ...this.uScreen, tHistR: { value: null }, tPG: H.tPG, uPV: H.uPV, uPP: H.uPP, uHas: H.uHas, uSkyTex: { value: null }, uEnvI: { value: 1 } }, { STEPS: 16, RSS: 11 });

    /** What the composite pass reads. */
    this.out = { tGI: { value: null }, tRG: this.uScreen.tG, tRefl: { value: null } }; this._pv = new THREE.Matrix4(); this._pp = new THREE.Matrix4(); this._p = v3(); this._q = v3(); this._p2 = v3();
  }

  setLevel(l) { if (l === this.level) return; this.level = l; const t = this.mTrace.defines, r = this.mRefl.defines; Object.assign(t, l > 1 ? { RAYS: 2, STEPS: 26, NEARN: 6, SUNN: 9 } : l < 1 ? { RAYS: 1, STEPS: 14, NEARN: 4, SUNN: 6 } : { RAYS: 1, STEPS: 18, NEARN: 5, SUNN: 7 }); this.uDiv.value = l < 1 ? 3 : 2; Object.assign(r, l > 1 ? { STEPS: 24, RSS: 16 } : l < 1 ? { STEPS: 11, RSS: 8 } : { STEPS: 16, RSS: 11 }); this.mTrace.needsUpdate = this.mRefl.needsUpdate = true; this.uH.uHas.value = 0; }
  /** Half-resolution (a third at the light level) targets for an internal resolution of w x h. */
  resize(w, h) {
    const D = this.uDiv.value; w = Math.max(2, Math.floor(w / D)); h = Math.max(2, Math.floor(h / D)); if (this.w === w && this.h === h) return; this.w = w; this.h = h; this.free(); const HF = this.HF, near = { ...HF, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter }, lin = { ...HF, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter }, T = (o) => new THREE.WebGLRenderTarget(w, h, o);
    this.g = [T(near), T(near)]; this.tr = [0, 1].map(() => { const t = T({ ...near, count: 2 }); t.textures[1].type = THREE.UnsignedByteType; return t; }); this.bl = [T(near), T(near), T(near)]; this.rf = [T(lin), T(lin)]; this.uH.uHas.value = 0;
  }
  free() { for (const k of ['g', 'tr', 'bl', 'rf']) { this[k]?.forEach((t) => t.dispose()); this[k] = null; } }
  dispose() { this.free(); this.w = 0; for (const v of this.vol) { v.rt.forEach((t) => t.dispose()); v.ready = false; v.slice = -1; v.at.x = 1e9; } this.uH.uHas.value = 0; }

  // ---------------------------------------------------------------- volumes
  _crowns() { this._crownN = this.ctx.physics.statics.length; return (this.crowns = crowns(this.ctx)); }
  /** Pack the colliders near one volume into its data texture: cell heads, primitives, index lists. */
  _pack(l, o) {
    const [nx, ny, nz, vx, cs, far] = DIM[l], C = [nx, ny, nz].map((n) => (n * vx) / cs), a = this.data[l].image.data, nc = C[0] * C[1] * C[2], cap = LW * LH[l]; if (!this.crowns || Math.abs(this._crownN - this.ctx.physics.statics.length) > 40) this._crowns();
    const lists = (this._lists ||= [[], []])[l]; for (let i = 0; i < nc; i++) (lists[i] ||= []).length = 0; let at = nc; const lim = cap * 0.6; const minR = l ? 0.16 : 0.07;
    const add = (x0, y0, z0, x1, y1, z1, m, id) => { const i0 = Math.max(0, Math.floor((x0 - m - o.x) / cs)), i1 = Math.min(C[0] - 1, Math.floor((x1 + m - o.x) / cs)), j0 = Math.max(0, Math.floor((y0 - m - o.y) / cs)), j1 = Math.min(C[1] - 1, Math.floor((y1 + m - o.y) / cs)), k0 = Math.max(0, Math.floor((z0 - m - o.z) / cs)), k1 = Math.min(C[2] - 1, Math.floor((z1 + m - o.z) / cs)); if (i0 > i1 || j0 > j1 || k0 > k1) return false; for (let k = k0; k <= k1; k++) for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) { const c = lists[i + C[0] * (j + C[1] * k)]; if (c.length < 72) c.push(id); } return true; };
    for (const s of this.ctx.physics.statics) { if (at > lim) break; if (!s.enabled || s.tag === 'glass' || s.tag === 'panther') continue; const cp = s.type === 'capsule'; if (cp && Math.max(s.r, s.r2) < minR) continue; const b = s.bb; if (b.max.y < -0.8 || !add(b.min.x, b.min.y, b.min.z, b.max.x, b.max.y, b.max.z, far, at)) continue; const m = s.tag === 'rock' ? 3 : s.tag === 'stone' || s.tag === 'gate' ? 5 : cp && s.tag !== 'wood' ? 2 : 4; const i = at * 4; at += 3;
      if (cp) { a[i] = s.a.x; a[i + 1] = s.a.y; a[i + 2] = s.a.z; a[i + 3] = m * 4; a[i + 4] = s.b.x; a[i + 5] = s.b.y; a[i + 6] = s.b.z; a[i + 7] = s.r; a[i + 8] = s.r2; } else { const fd = s.type === 'field', h = fd ? b.getSize(this._q).multiplyScalar(0.52) : s.radii || s.half, c = fd ? b.getCenter(this._p2) : s.c; a[i] = c.x; a[i + 1] = c.y; a[i + 2] = c.z; a[i + 3] = m * 4 + (s.type === 'box' ? 2 : 1); a[i + 4] = h ? h.x : s.r; a[i + 5] = h ? h.y : s.r; a[i + 6] = h ? h.z : s.r; const q = s.qi; a[i + 8] = q ? q.x : 0; a[i + 9] = q ? q.y : 0; a[i + 10] = q ? q.z : 0; a[i + 11] = q ? q.w : 1; } }
    for (const c of this.crowns) { if (at > lim) break; if (!add(c[0] - c[3], c[1] - c[4], c[2] - c[5], c[0] + c[3], c[1] + c[4], c[2] + c[5], 0.6, at)) continue; const i = at * 4; at += 3; a[i] = c[0]; a[i + 1] = c[1]; a[i + 2] = c[2]; a[i + 3] = 27; a[i + 4] = c[3]; a[i + 5] = c[4]; a[i + 6] = c[5]; a[i + 7] = c[6]; }
    let w = at * 4; const end = cap * 4; for (let i = 0; i < nc; i++) { const c = lists[i]; const n = Math.min(c.length, end - w); a[i * 4] = w; a[i * 4 + 1] = n; for (let k = 0; k < n; k++) a[w++] = c[k]; } this.data[l].needsUpdate = true;
  }
  /** Draw a few slices of whichever volume needs it; swap when complete. n = slices this frame, all = finish now. */
  build(n, all = false) {
    const pp = this.ctx.player.pos, cam = this.ctx.camera, f = cam.getWorldDirection(this._q), want = this._p; let busy = false;
    for (let l = 0; l < 2; l++) { const v = this.vol[l], d = v.d, sn = l ? 16 : 4; v.age++; if (v.slice >= 0) continue; if (l) want.set(Math.round(pp.x / sn) * sn, 0, Math.round(pp.z / sn) * sn); else want.set(Math.round((pp.x + f.x * 5) / sn) * sn, Math.round((pp.y + 2.5) / 2) * 2, Math.round((pp.z + f.z * 5) / sn) * sn);
      const far = cam.position.distanceToSquared(pp) > 2500; if (far) want.set(Math.round(cam.position.x / sn) * sn, l ? 0 : Math.round(cam.position.y / 2) * 2, Math.round(cam.position.z / sn) * sn);
      if (v.ready && want.distanceToSquared(v.at) < 0.1 && v.age < (l ? 900 : 45)) continue; v.at.copy(want); v.slice = 0; const o = v.o[1 - v.cur]; o.set(want.x - d[0] * d[3] / 2, l ? -6 : want.y - d[1] * d[3] / 2, want.z - d[2] * d[3] / 2); this._pack(l, o); if (!all && v.ready) break; }
    const r = this.ctx.renderer; for (let l = 0; l < 2 && n > 0; l++) { const v = this.vol[l]; if (v.slice < 0) continue; const m = this.mSlice[l], k = all ? 999 : n; m.uniforms.uO.value.copy(v.o[1 - v.cur]); for (let i = 0; i < k && v.slice < v.d[1]; i++, v.slice++, n -= all ? 0 : 1) { m.uniforms.uY.value = v.slice + 0.5; m.uniformsNeedUpdate = true; this.pipe.quad.material = m; r.setRenderTarget(v.rt[1 - v.cur], v.slice); r.render(this.pipe.qs, this.pipe.qc); }
      if (v.slice >= v.d[1]) { v.cur = 1 - v.cur; v.slice = -1; v.age = 0; v.ready = true; const U = this.uniforms; (l ? U.tV1 : U.tV0).value = v.rt[v.cur].texture; (l ? U.uV1 : U.uV0).value.copy(v.o[v.cur]); } busy = true; }
    return busy;
  }

  // ---------------------------------------------------------------- the panther
  _cat() {
    const B = this.ctx.model?.bones, c = this.uniforms.uCat.value; if (!B) return; const S = (this._seg ||= [['hips', 'spine3', 0.15], ['spine3', 'chest', 0.17], ['chest', 'neck2', 0.13], ['neck3', 'head', 0.1], ['humerusL', 'radiusL', 0.075], ['radiusL', 'handToeL', 0.05], ['humerusR', 'radiusR', 0.075], ['radiusR', 'handToeR', 0.05], ['femurL', 'tibiaL', 0.095], ['tibiaL', 'footToeL', 0.05], ['femurR', 'tibiaR', 0.095], ['tibiaR', 'footToeR', 0.05], ['tail1', 'tail6', 0.035], ['tail6', 'tail11', 0.03]].map(([a, b, r]) => [B[a], B[b], r]));
    for (let i = 0; i < NCAT; i++) { const [a, b, r] = S[i], x = a.matrixWorld.elements, y = b.matrixWorld.elements; c[i * 2].set(x[12], x[13], x[14], r); c[i * 2 + 1].set(y[12], y[13], y[14], r); }
    const h = c[2]; this.uniforms.uCatB.value.set(h.x, h.y, h.z, 1.5);
  }

  render(dt) {
    const { camera, renderer: r, player, uniforms: G } = this.ctx, pipe = this.pipe, U = this.uniforms, H = this.uH, hi = this.level > 1, sun = this.ctx.weather?.sun; this.build(hi ? 5 : 3, !this.vol[0].ready); this._cat();
    U.tSh.value = sun?.shadow.map?.texture ?? null; U.uShOn.value = U.tSh.value ? 1 : 0; if (sun) U.uShM.value.copy(sun.shadow.matrix);
    { const e = camera.matrixWorld.elements, l = (this._last ||= [0, 0, 0]); if (Math.hypot(e[12] - l[0], e[13] - l[1], e[14] - l[2]) > 4) H.uHas.value = 0; l[0] = e[12]; l[1] = e[13]; l[2] = e[14]; } // a cut: forget the past
    this.frame++; this.uFr.value = this.frame % 1024; const a = this.frame & 1, b = 1 - a; const g = this.g[a], pg = this.g[b]; pipe._pass(this.mG, g); this.uScreen.tG.value = g.texture; H.tPG.value = pg.texture; H.uPV.value.copy(this._pv); H.uPP.value.copy(this._pp); H.uMove.value = Math.min(1, player.speed ? player.speed / 1.5 : 0);
    H.tHist.value = this.bl[0].texture; H.tLen.value = this.tr[b].textures[1]; pipe._pass(this.mTrace, this.tr[a]);
    const B = this.mBlur.uniforms, C = (src, dst, s) => { B.tC.value = src; B.uStep.value = s; pipe._pass(this.mBlur, dst); }; B.tLen.value = this.tr[a].textures[1]; C(this.tr[a].textures[0], this.bl[1], 1); C(this.bl[1].texture, this.bl[2], 2); [this.bl[0], this.bl[1]] = [this.bl[1], this.bl[0]]; let last = this.bl[2]; if (hi) { C(this.bl[2].texture, this.bl[1], 4); last = this.bl[1]; }
    this.out.tGI.value = last.texture;
    const R = this.mRefl.uniforms; R.uSkyTex.value = G.uSkyTex?.value ?? null; R.uEnvI.value = this.ctx.scene.environmentIntensity; R.tHistR.value = this.rf[b].texture; pipe._pass(this.mRefl, this.rf[a]); this.out.tRefl.value = this.rf[a].texture;
    this._pv.copy(camera.matrixWorldInverse); this._pp.copy(camera.projectionMatrix); H.uHas.value = 1;
  }
}
