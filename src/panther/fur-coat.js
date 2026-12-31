// The full coat: thousands of parent hairs, each with a family of thin child hairs that fill the space around it, like the scalp of the Skyboard rider.
//   1. PARENTS are spread evenly over the whole body. Once a frame a tiny pass works out for each where its root is now, which way the skin faces and how the hair bends
//      (from its three nearest simulated guides), and keeps that in three small textures. This costs one point per parent, however many children there are.
//   2. CHILDREN are locks of hairs that read their parent there, sit at their own place on the skin around it (following its curve) and take the blue of that very place.
//      A lock is one narrow strip; the single hairs in it are cut out in the pixel shader, each with its own length and shade.
// So the physics stays with the guides, and the coat is as full as the strips are many. `share` thins them out with distance while the rest grow wider: the coat never gets bare.
import * as THREE from 'three';
import { clamp } from '../core/util.js';

const W = 128;
/** Even spread over the skin, coarse to fine, so any first part of the list is an even spread too. `want(v)` = how dense at vertex v. -> { n, tri, u, v, r } r = reach of a family in metres */
export function scatter(geo, len, want, count, rand) {
  const P = geo.attributes.position.array, ix = geo.index.array, nt = ix.length / 3, cum = new Float64Array(nt); let A = 0, real = 0;
  for (let t = 0; t < nt; t++) { const i0 = ix[t * 3], i1 = ix[t * 3 + 1], i2 = ix[t * 3 + 2], a = i0 * 3, b = i1 * 3, c = i2 * 3, x1 = P[b] - P[a], y1 = P[b + 1] - P[a + 1], z1 = P[b + 2] - P[a + 2], x2 = P[c] - P[a], y2 = P[c + 1] - P[a + 1], z2 = P[c + 2] - P[a + 2]; if (Math.max(len[i0], len[i1], len[i2]) > 0.0012) { const s = Math.hypot(y1 * z2 - z1 * y2, z1 * x2 - x1 * z2, x1 * y2 - y1 * x2) / 2; A += s * want(i0); real += s; } cum[t] = A; }
  const M = count * 5, C = { t: new Uint32Array(M), u: new Float32Array(M), v: new Float32Array(M), p: new Float32Array(M * 3), w: new Float32Array(M) };
  for (let i = 0, t = 0; i < M; i++) { const r = (i + rand()) / M * A; while (t < nt - 1 && cum[t] < r) t++; let u = rand(), v = rand(); if (u + v > 1) { u = 1 - u; v = 1 - v; } const a = ix[t * 3] * 3, b = ix[t * 3 + 1] * 3, c = ix[t * 3 + 2] * 3, w = 1 - u - v; C.t[i] = t; C.u[i] = u; C.v[i] = v; C.w[i] = 1 / Math.sqrt(want(ix[t * 3])); for (let e = 0; e < 3; e++) C.p[i * 3 + e] = P[a + e] * w + P[b + e] * u + P[c + e] * v; }
  const order = new Uint32Array(M); for (let i = 0; i < M; i++) order[i] = i; for (let i = M - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)), q = order[i]; order[i] = order[j]; order[j] = q; }
  const mean = Math.sqrt(A / count), out = [], used = new Uint8Array(M); // spacing of an even spread where want = 1
  for (let R = mean * 4.2; out.length < count && R > mean * 0.12; R *= 0.84) { // darts, with less and less room asked for
    const cell = R * 1.6, grid = new Map(), key = (x, y, z) => (Math.floor(x / cell) + 64) * 65536 + (Math.floor(y / cell) + 64) * 256 + Math.floor(z / cell) + 128, put = (i) => { const k = key(C.p[i * 3], C.p[i * 3 + 1], C.p[i * 3 + 2]), l = grid.get(k); if (l) l.push(i); else grid.set(k, [i]); }; for (const i of out) put(i);
    for (let q = 0; q < M && out.length < count; q++) { const i = order[q]; if (used[i]) continue; const x = C.p[i * 3], y = C.p[i * 3 + 1], z = C.p[i * 3 + 2], d2 = Math.min(cell, R * C.w[i]) ** 2; let ok = true; for (let a = -1; a <= 1 && ok; a++) for (let b = -1; b <= 1 && ok; b++) for (let c = -1; c <= 1 && ok; c++) { const l = grid.get(key(x + a * cell, y + b * cell, z + c * cell)); if (l) for (const j of l) if ((C.p[j * 3] - x) ** 2 + (C.p[j * 3 + 1] - y) ** 2 + (C.p[j * 3 + 2] - z) ** 2 < d2) { ok = false; break; } } if (ok) { used[i] = 1; out.push(i); put(i); } }
  }
  return { n: out.length, area: real, tri: out.map((i) => C.t[i]), u: out.map((i) => C.u[i]), v: out.map((i) => C.v[i]), r: out.map((i) => mean * C.w[i] * 0.72) };
}

/** Pass 1. `head` is the shared part of fur.js that bends a hair (hairAt, pressed). */
export function createRoots(ctx, { skeleton, group, head, uniforms, near }) {
  const inv = new THREE.Matrix4(), mat = new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, depthTest: false, depthWrite: false, blending: THREE.NoBlending, defines: { FUR_NEAR: near, FUR_BLOW: '2.2' }, uniforms: { ...uniforms, uBones: { value: null }, uInv: { value: inv }, uCapA: { value: null }, uCapB: { value: null }, uCapM: { value: null }, uRows: { value: 1 } },
    vertexShader: `${head}
in vec4 aBone,aWeight; in float aLay; uniform highp sampler2D uBones; uniform mat4 uInv; uniform float uRows; flat out uvec4 o0,o1,o2; vec3 objectNormal;
mat4 bone(float i){ int s=textureSize(uBones,0).x, j=int(i+.5)*4, x=j%s, y=j/s; return mat4(texelFetch(uBones,ivec2(x,y),0),texelFetch(uBones,ivec2(x+1,y),0),texelFetch(uBones,ivec2(x+2,y),0),texelFetch(uBones,ivec2(x+3,y),0)); }
void main(){ mat4 M=uInv*(bone(aBone.x)*aWeight.x+bone(aBone.y)*aWeight.y+bone(aBone.z)*aWeight.z+bone(aBone.w)*aWeight.w); vec3 p=(M*vec4(position,1.)).xyz;
  furN=normalize((M*vec4(normal,0.)).xyz); furT=(M*vec4(aFur.xyz,0.)).xyz; furT=normalize(furT-furN*dot(furT,furN)); float L=hairLen(aFur.w)*pressed(position); vLen=L; vWet=0.; vNap=0.;
  vec3 a=hairAt(p,8,L), b=hairAt(p,16,L), c=hairAt(p,24,L); { float k=1.-mix(aLay,1.,uStand); a-=furN*dot(a,furN)*k; b-=furN*dot(b,furN)*k; c-=furN*dot(c,furN)*k; } /* combed down */ float nap=dot(gAir,cross(furN,furT)-furN*.8);
  o0=uvec4(floatBitsToUint(p),floatBitsToUint(L)); o1=uvec4(packHalf2x16(furN.xy),packHalf2x16(vec2(furN.z,furT.x)),packHalf2x16(furT.yz),packHalf2x16(vec2(gBend.w,nap)));
  o2=uvec4(packHalf2x16(a.xy*32.),packHalf2x16(vec2(a.z,b.x)*32.),packHalf2x16(b.yz*32.),packHalf2x16(c.xy*32.)); o0.w=(o0.w&0xffff0000u)|(packHalf2x16(vec2(c.z*32.,0.))&0xffffu); // the length keeps the upper half of its bits
  int i=gl_VertexID; gl_Position=vec4((float(i%${W})+.5)/${W / 2}.-1.,(float(i/${W})+.5)/uRows*2.-1.,0.,1.); gl_PointSize=1.; }`,
    fragmentShader: `precision highp float; precision highp int; flat in uvec4 o0,o1,o2; layout(location=0) out uvec4 a; layout(location=1) out uvec4 b; layout(location=2) out uvec4 c; void main(){ a=o0; b=o1; c=o2; }` });
  const scene = new THREE.Scene(), cam = new THREE.Camera(); scene.matrixWorldAutoUpdate = cam.matrixWorldAutoUpdate = false; let pts = null, rt = null; const tex = [{ value: null }, { value: null }, { value: null }];
  return { tex, material: mat, stats: { parents: 0 },
    /** The parents of one quality level: a geometry with one vertex each. */
    use(geo, n, near) { if (mat.defines.FUR_NEAR !== near) { mat.defines.FUR_NEAR = near; mat.needsUpdate = true; }
      if (pts) scene.remove(pts); pts = new THREE.Points(geo, mat); pts.frustumCulled = false; pts.matrixAutoUpdate = false; scene.add(pts); const rows = Math.ceil(n / W);
      if (!rt || rt.height !== rows) { rt?.dispose(); rt = new THREE.WebGLRenderTarget(W, rows, { count: 3, type: THREE.UnsignedIntType, format: THREE.RGBAIntegerFormat, internalFormat: 'RGBA32UI', minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: false, generateMipmaps: false }); rt.textures.forEach((t, i) => (tex[i].value = t)); mat.uniforms.uRows.value = rows; } this.stats.parents = n;
    },
    /** Once a frame, after the skeleton and the guides have gone to the GPU. */
    render(r, caps, count) { if (!pts) return; pts.geometry.setDrawRange(0, count); inv.copy(group.matrixWorld).invert(); const u = mat.uniforms; u.uBones.value = skeleton.boneTexture; u.uCapA = caps.uCapA; u.uCapB = caps.uCapB; u.uCapM = caps.uCapM; const old = r.getRenderTarget(), au = r.autoClear; r.setRenderTarget(rt); r.autoClear = false; r.render(scene, cam); r.autoClear = au; r.setRenderTarget(old); } };
}

/** The strips of one family: `kids` of them with `seg` segments. aKid = place in the family (x along the lie, y across, unit disc), two random numbers; aRow = segment, side. Children come in an order in which any first part is an even spread. */
export function family(kids, seg, rand) {
  const k = [], row = [], id = []; for (let i = 0; i < kids; i++) { const top = 1, a = i * 2.39996 + 0.7, r = Math.sqrt((((i * 0.618034) % 1) + 0.02 + i / kids) / 2), x = Math.cos(a) * r, y = Math.sin(a) * r, p = rand(), q = rand(), b = i * (seg + 1) * 2; for (let s = 0; s <= seg; s++) { for (const e of [-1, 1]) { k.push(x, y, p, q + top); row.push(s / seg, e); } if (s < seg) id.push(b + s * 2, b + s * 2 + 1, b + s * 2 + 2, b + s * 2 + 1, b + s * 2 + 3, b + s * 2 + 2); } }
  const g = new THREE.InstancedBufferGeometry(); g.setAttribute('aKid', new THREE.BufferAttribute(new Float32Array(k), 4)); g.setAttribute('aRow', new THREE.BufferAttribute(new Float32Array(row), 2)); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(row.length / 2 * 3), 3)); g.setIndex(id); g.userData = { kids, seg }; return g;
}

/** Vertex shader parts of the strips. */
export const CARD_HEAD = /* glsl */`
precision highp usampler2D; uniform usampler2D uR0,uR1,uR2; uniform sampler2D uHairMap;
#ifdef FUR_RELIEF
uniform sampler2D uRelief;
#endif
 uniform float uCardW,uReach,uPixel,uAir,uTime,uStand; attribute vec4 aKid; attribute vec2 aRow; attribute vec4 aSpot,aJac,aCurl; varying float vLen,vWet,vNap; varying vec3 vStrand,vBlue; varying vec4 vRib; varying vec2 vEdge; bool hidden; float cardH; vec3 cardN,cardP,cardN0; vec4 cardK;`;
/** Goes where three.js works out the normal; everything else follows from it. */
export const CARD_ROOT = /* glsl */`
ivec2 at=ivec2(gl_InstanceID%${W},gl_InstanceID/${W}); uvec4 r0=texelFetch(uR0,at,0), r1=texelFetch(uR1,at,0), r2=texelFetch(uR2,at,0); vec3 root=uintBitsToFloat(r0.xyz); vLen=uintBitsToFloat(r0.w&0xffff0000u);
vec2 h1=unpackHalf2x16(r1.y), h3=unpackHalf2x16(r1.w), q1=unpackHalf2x16(r2.y); vec3 N=vec3(unpackHalf2x16(r1.x),h1.x), T=vec3(h1.y,unpackHalf2x16(r1.z)), B=cross(N,T), ka=vec3(unpackHalf2x16(r2.x),q1.x)/32., kb=vec3(q1.y,unpackHalf2x16(r2.z))/32., kc=vec3(unpackHalf2x16(r2.w),unpackHalf2x16(r0.w&0xffffu).x)/32.; vWet=h3.x; vNap=h3.y;
float s0=aRow.x, turn=aSpot.w*6.2832, ca=cos(turn), sa=sin(turn); vec2 d=mat2(ca,sa,-sa,ca)*aKid.xy*aSpot.z*uReach; vec2 kd=vec2(aCurl.x*d.x+aCurl.y*d.y,aCurl.y*d.x+aCurl.z*d.y); cardP=root+T*d.x+B*d.y-N*.5*dot(d,kd); cardN0=normalize(N+T*kd.x+B*kd.y); { float x=d.x+s0*vLen*.8; cardN=normalize(N+T*(aCurl.x*x+aCurl.y*d.y)+B*(aCurl.y*x+aCurl.z*d.y)); } // its own place on the curved skin, lit like the skin it lies along
float id=fract(aKid.z+aSpot.w*7.31), layer=floor(aKid.w), id2=fract(aKid.w+aSpot.w*3.77), id3=fract(id*57.3+id2*13.1); vec2 cuv=aSpot.xy+vec2(aJac.x*d.x+aJac.y*d.y,aJac.z*d.x+aJac.w*d.y)*min(1.,aCurl.w/uReach);
hidden=dot(normalize(normalMatrix*cardN0),normalize(-(modelViewMatrix*vec4(cardP,1.)).xyz))<-.30||vLen<.0026+.0034*id2||aSpot.z<=0.;
#ifdef FUR_RELIEF
if(!hidden){ vec2 q=textureLod(uRelief,cuv,1.5).xy*2.-1.; cardN=normalize(cardN+(T*q.x+B*sign(aJac.w)*q.y)*.85); } // lit by the same folds and muscles as the underfur
#endif
vec3 objectNormal=cardN;`;
export const CARD_BODY = /* glsl */`
{ float s=aRow.x, s2=s*s, L=vLen; cardH=0.; vec3 toEye=normalize(-(modelViewMatrix*vec4(cardP,1.)).xyz); vRib.w=dot(normalize(normalMatrix*cardN),toEye); vRib.xyz=vec3(id2,id*.98+layer,s); vEdge=vec2(aRow.y,0.); vStrand=T; vBlue=vec3(0.); transformed=cardP;
  if(!hidden){ vec3 k1=ka*3., k2=kb*1.5, c1=3.*k1-3.*k2+kc, c2=(-5.*k1+8.*k2-3.*kc)*1.5, c3=(k1-2.*k2+kc)*4.5; float dry=1.-.8*vWet, len=.78+.42*id3+.34*id*id; // the parent's curve, as long as this lock is
    vec3 o=s*(c1+s*(c2+s*c3)), tan1=c1+s*(2.*c2+3.*s*c3); float up=clamp(dot(kc,cardN)/L*2.6,0.,1.), lift=(.10*(id2-.45)+.26*pow(id2,24.)*layer)*dry; /* a coat pressed flat cannot sink into the skin */ vec3 side=cross(cardN,T);
    lift+=clamp(vNap,-.25,.7)*.45*dry; vec3 add=cardN0*L*lift*s*(1.-.35*s)+side*L*((id-.5)*.15*s*mix(1.,.4,vWet)+.03*sin(s*4.+id3*6.28)*s)+(side*sin(uTime*(7.+7.*id)+id3*40.-s*2.5)+cardN*.6*sin(uTime*(6.+6.*id3)+id*70.-s*2.))*L*s2*uAir*.12*dry+(side*(id3-.5)*.6+cardN*.25*id)*L*uStand*s;
    { vec3 e=(o+add)*len; float x=dot(e,T), y=dot(e,B), q=.5*(aCurl.x*(x*x+2.*d.x*x)+2.*aCurl.y*(x*y+d.x*y+d.y*x)+aCurl.z*(y*y+2.*d.y*y)); float c=clamp(q,-.10*L,.7*L)*(1.-uStand); transformed-=N*c; cardH=q-c; } // it follows the curve of the body instead of sticking out over it
    vec3 e=(o+add)*len+cardN0*(mix(-.0005,.0010,min(s*2.5,1.))+.0010*(1.-up)*s); cardH+=dot(e,cardN0); transformed+=e; { float j=floor(aKid.z*4.), w1=fract(aSpot.w*91.7+j*.37), aj=(j+w1)*1.5708, r1=.62*aSpot.z*uReach, tuft=max(.92*vWet,.6*uStand)*s*(2.-s); vec2 to=vec2(cos(aj),sin(aj))*r1-d; transformed+=(T*to.x+B*to.y)*tuft+(side*(w1-.5)*.42+T*(.10+.35*fract(w1*17.)))*L*s*vWet*(1.-.5*uStand); } /* wet hair clings together: each family falls into four pointed locks */ vStrand=normalMatrix*normalize(tan1+cardN*L*lift*(1.-.7*s)+side*L*(id-.5)*.2+T*1e-5); vBlue=textureLod(uHairMap,cuv,0.).rgb; } }`;
export const CARD_PROJECT = /* glsl */`#include <project_vertex>
if(hidden){ gl_Position=vec4(0.,0.,2.,1.); } else { float px=-mvPosition.z*uPixel, w=uCardW*aSpot.z*uReach*(.8+.5*id3)*mix(1.25,1.,layer)*(.5+.5*smoothstep(0.,.35,s0))*(1.-.96*s0*s0)*1.12*mix(1.,mix(1.1,.22,s0),max(vWet*.9,uStand)), pw=max(w,px*.55); vec2 sd=normalize(vec2(-vStrand.y,vStrand.x)+1e-5); mvPosition.xy+=sd*aRow.y*pw; gl_Position=projectionMatrix*mvPosition; vEdge.y=px/pw;
  { float low=cardH<.0014?cardH:.0014+.05*(cardH-.0014); vec4 q=projectionMatrix*(mvPosition+modelViewMatrix*vec4(cardN*(low-cardH),0.)); gl_Position.z=q.z/q.w*gl_Position.w; } /* in depth the coat is one smooth surface just over the underfur: the traced light reads its shape from there, and single hairs would shade each other black */ }`;
/** Cuts the single hairs out of a strip. vEdge.x = -1..1 across it, vEdge.y = size of a pixel on that scale. */
export const CARD_CUT = /* glsl */`
{ hairTop=step(1.,vRib.y); float n=uHairs, x=(vEdge.x*.5+.5)*n+sin(vRib.z*3.+vRib.y*20.)*.22*vRib.z, f=n*.5*vEdge.y, i=floor(x), r=fract(sin(i*12.99+vRib.x*78.2)*43758.5), q=fract(r*7.7), end=mix(.62,.46,hairTop)+mix(.38,.54,hairTop)*r, thick=.5*(1.-smoothstep(.42,1.,vRib.z/end)); float d=abs(fract(x)-.5+(q-.5)*.25*vRib.z*vRib.z);
  thick=mix(thick,.5,smoothstep(.45,1.3,f)); if(vRib.z>mix(end,.7+.3*r,smoothstep(.6,2.,f))||(d>thick&&thick<.499)) discard; { float far=smoothstep(.8,2.5,f); hairId=mix(mix(r,vRib.x,.2),.45+.2*vRib.x,far*.8); } hairRound=(fract(x)-.5)*2.*(1.-smoothstep(.3,.8,f)); }`;
export const clampShare = (x) => clamp(x, 0.12, 1);
