// Coral's eyeballs: real cornea over a sunken iris, seen through refraction, with pupil, wet lower lid and the shadow of the lids.
// The shape is made here from three numbers, so a new head only has to say where the eyes sit:
//   bones eyeL/eyeR (skeleton.js) = centre of each ball, eye.r = radius of the socket's ball, eye.gaze = resting direction of the LEFT eye (panther.bin header).
import * as THREE from 'three';
import { BONES, BONE_INDEX } from './skeleton.js';
import { patch } from '../core/shaderlib.js';

/** Lids are shells that turn about the eye bone's X axis. Elevation of their rims at rest, and how far they turn to meet (radians). */
export const LID = { up: 0.345, lo: -0.593, closeUp: 0.88, closeLo: -0.36, arch: 0.17 }; // arch: how much higher the upper rim stands in the middle than in the corners
const LIMBUS = 0.80, BALL = 0.872, BULGE = 0.087;                // angle of the iris edge; radii as parts of eye.r

/** Axes of the left eye: right (toward the outer corner), up, gaze. The right eye is its mirror image. */
export function eyeFrame(eye) { const g = new THREE.Vector3(...eye.gaze).normalize(), r = new THREE.Vector3(0, 1, 0).cross(g).normalize(); return { r, u: new THREE.Vector3().crossVectors(g, r), g }; }

// One mesh for everything in the socket. aKind: 0 = ball (turns with eyeL/R), 1 = moist bed between ball and socket (stays with the head), 2 = lids (turn with lidUp/lidLo)
const step = (a, b, x) => { const k = Math.min(1, Math.max(0, (x - a) / (b - a))); return k * k * (3 - 2 * k); };
function geometry(eye) {
  const F = eyeFrame(eye), P = [], N = [], E = [], S = [], K = [], si = [], I = [], v = new THREE.Vector3(), n = new THREE.Vector3(), a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  /** Grid of nu x nv points on the left eye, f(iu, iv, out) in units of eye.r round the centre of the ball, mirrored for the right eye. */
  const grid = (kind, bone, nu, nv, f, frame) => { for (const side of [1, -1]) {
    const base = P.length / 3, id = BONE_INDEX[bone === 'head' ? bone : bone + (side > 0 ? 'L' : 'R')], C = BONES[BONE_INDEX['eyeL']], at = (i, j, o) => { f(i, j, o); if (frame) o.set(F.r.x * o.x + F.u.x * o.y + F.g.x * o.z, F.r.y * o.x + F.u.y * o.y + F.g.y * o.z, F.r.z * o.x + F.u.z * o.y + F.g.z * o.z); return o; };
    for (let i = 0; i <= nu; i++) for (let j = 0; j <= nv; j++) { at(i, j, v); const h = 0.02; at(i - h, j, a); at(i + h, j, b).sub(a); at(i, j - h, a); at(i, j + h, c).sub(a); n.crossVectors(b, c); if (n.lengthSq() < 1e-14) n.copy(v); n.normalize(); if (n.dot(kind === 1 ? F.g : v) < 0) n.negate();
      P.push((C[2] + v.x * eye.r) * side, C[3] + v.y * eye.r, C[4] + v.z * eye.r); N.push(n.x * side, n.y, n.z); E.push(v.dot(F.r) / BALL, v.dot(F.u) / BALL, v.dot(F.g) / BALL); S.push(side); K.push(kind); si.push(id, 0, 0, 0); }
    at(nu * 0.6, nv * 0.4, v); at(nu * 0.6 + 0.1, nv * 0.4, a).sub(v); at(nu * 0.6, nv * 0.4 + 0.1, b).sub(v); const flip = a.cross(b).dot(kind === 1 ? F.g : v) < 0 !== side < 0; for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) { const p = base + i * (nv + 1) + j, q = p + nv + 1; if (flip) I.push(p, p + 1, q, p + 1, q + 1, q); else I.push(p, q, p + 1, p + 1, q, q + 1); } } };
  const rad = (t) => BALL + BULGE * Math.max(0, 1 - (t / (LIMBUS * 0.99)) ** 2) ** 1.25, TAU = Math.PI * 2;
  grid(0, 'eye', 24, 40, (i, j, o) => { const t = i < 18 ? (Math.max(1e-4, i) / 18) * 1.0 : 1.0 + ((i - 18) / 6) * 1.05, w = (j / 40) * TAU, r = rad(t); o.set(r * Math.sin(t) * Math.cos(w), r * Math.sin(t) * Math.sin(w), r * Math.cos(t)); }, true);
  // the bed hugs the ball and rises to the rim of the socket; toward the nose it reaches further in: that is a cat's third eyelid
  grid(1, 'head', 9, 44, (i, j, o) => { const w = (j / 44) * TAU, x = Math.cos(w), y = Math.sin(w), t0 = 1.17 - 0.17 * Math.max(0, -x) ** 6 * (1 + 0.3 * y) - 0.02 * Math.abs(y), k = Math.max(0, i) / 9, t = t0 + (i < 1 ? 0.14 * (1 - i) : k * 0.62), r = i < 1 ? BALL - 0.012 + 0.050 * Math.sqrt(Math.max(0, i)) : BALL + 0.038 + 0.10 * ((k - 1 / 9) / (8 / 9));
    const corner = step(0.15, 0.85, -x) + 0.3 * step(0.86, 1, x), p = r * Math.sin(t), z = r * Math.cos(t), r1 = BALL + 0.03, p1 = i < 1 ? p : r1 * Math.sin(t0) + 0.42 * k, z1 = i < 1 ? z : r1 * Math.cos(t0) + 0.62 * k ** 0.9; o.set((p + (p1 - p) * corner) * x, (p + (p1 - p) * corner) * y, z + (z1 - z) * corner); }, true); // in the corners it climbs to the skin
  // lids: lunes about the bone's X axis, so both rims meet along their whole length. The first rows roll over the edge
  for (const [bone, e0, e1] of [['lidUp', LID.up, 2.1], ['lidLo', LID.lo, -2.05]]) grid(2, bone, 11, 30, (i, j, o) => { const d = Math.sign(e1 - e0), w = 0.07 + (j / 30) * 3.0, k = Math.min(1, i / 3), top = bone === 'lidUp', lift = top ? LID.arch * Math.sin(w) ** 4 * (1 - Math.max(0, i) / 11) : 0, el = lift + (i < 3 ? e0 + d * 0.055 * (1 - Math.cos((k * Math.PI) / 2)) : e0 + d * 0.055 + (e1 - e0 - d * 0.055) * ((i - 3) / 8) ** 1.4), r = (top ? 0.972 : 0.968) + 0.020 * Math.sin((k * Math.PI) / 2); o.set(r * Math.cos(w), r * Math.sin(w) * Math.sin(el), r * Math.sin(w) * Math.cos(el)); }, false);
  const g = new THREE.BufferGeometry(), set = (k, A, d) => g.setAttribute(k, new THREE.Float32BufferAttribute(A, d)); set('position', P, 3); set('normal', N, 3); set('aEye', E, 3); set('aSide', S, 1); set('aKind', K, 1);
  g.setAttribute('skinIndex', new THREE.Uint8BufferAttribute(si, 4)); set('skinWeight', si.map((_, i) => (i % 4 ? 0 : 1)), 4); g.setIndex(I); return g;
}

export function createEyes(ctx, eye) {
  const F = eyeFrame(eye), U = ctx.uniforms, q = () => new THREE.Vector4(0, 0, 0, 1);
  const uni = { uNight: U.uNight, uSunE: U.uSunDir, uPupil: { value: 0.25 }, uEyeQ: { value: [q(), q()] }, uLid: { value: [new THREE.Vector2(LID.up, LID.lo), new THREE.Vector2(LID.up, LID.lo)] }, uAxR: { value: F.r }, uAxU: { value: F.u }, uAxG: { value: F.g },
    uIris: { value: new THREE.Color(0.10, 0.56, 0.86) }, uIrisIn: { value: new THREE.Color(0.20, 0.66, 0.92) }, uIrisOut: { value: new THREE.Color(0.012, 0.16, 0.40) }, uLidTint: { value: new THREE.Color(0.005, 0.045, 0.13) }, uLidShut: { value: new THREE.Color(0.010, 0.120, 0.215) } }; // a lid shows more of her coat the further it comes down
  const mat = new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.42, specularIntensity: 0.35, clearcoat: 1, clearcoatRoughness: 0.015, envMapIntensity: 1.25 });
  patch(mat, 'coralEye2', uni, (s) => {
    s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>
      attribute vec3 aEye; attribute float aSide,aKind; uniform vec3 uAxR,uAxU,uAxG,uSunE; uniform vec4 uEyeQ[2]; varying vec3 vE,vEV,vEL,vHead; varying float vSide,vKind;
      vec3 eq(vec4 q,vec3 v){return v+2.*cross(q.xyz,cross(q.xyz,v)+q.w*v);}`)
      .replace('#include <project_vertex>', `#include <project_vertex>
      { mat3 bm=mat3(bindMatrixInverse*getBoneMatrix(skinIndex.x)*bindMatrix); vec3 f=vec3(aSide,1.,1.);          // everything below lives in the left eye's own axes, whichever eye it is
        vec3 v=transpose(mat3(modelViewMatrix)*bm)*normalize(-mvPosition.xyz)*f, l=transpose(mat3(modelMatrix)*bm)*uSunE*f; mat3 A=transpose(mat3(uAxR,uAxU,uAxG));
        vE=aEye; vEV=A*v; vEL=A*l; vSide=aSide; vKind=aKind; vHead=aKind>.5?uAxR*aEye.x+uAxU*aEye.y+uAxG*aEye.z:eq(uEyeQ[aSide>0.?0:1],uAxR*aEye.x+uAxU*aEye.y+uAxG*aEye.z); }`);
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
      varying vec3 vE,vEV,vEL,vHead; varying float vSide,vKind; uniform float uNight,uPupil; uniform vec3 uIris,uIrisIn,uIrisOut,uAxR,uAxU,uAxG; uniform vec2 uLid[2]; uniform vec3 uLidTint,uLidShut; float eyeShine,eyeShade,eyeTear,eyeWet;
      float eH(vec2 p){vec3 q=fract(vec3(p.xyx)*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
      float eN(float a,float n,float b){a*=n;vec2 i=floor(vec2(a,b)),f=fract(vec2(a,b));f=f*f*(3.-2.*f);float j=mod(i.x+1.,n);i.x=mod(i.x,n);return mix(mix(eH(i),eH(vec2(j,i.y)),f.x),mix(eH(i+vec2(0,1)),eH(vec2(j,i.y+1.)),f.x),f.y);} // a in 0..1 wraps round`)
      .replace('#include <map_fragment>', `
      { vec3 P=vE,V=normalize(vEV),L=normalize(vEL); float sr=length(P.xy); if(P.z<0.)sr=2.-sr;
        // --- through the cornea: bend the view ray, meet the iris, which lies like a shallow bowl behind it
        vec3 Nc=normalize(P-vec3(0,0,.34)); vec3 R=refract(-V,Nc,1./1.336); float rz=min(R.z,-.15), t0=(.58-P.z)/rz; vec2 h=P.xy+R.xy*t0; t0=(.58+.14*dot(h,h)-P.z)/rz; h=P.xy+R.xy*t0;
        float r=length(h)/.80, a=atan(h.y,h.x)/6.2831853+.5;
        float pu=mix(.15,.70,uPupil), pr=length(h*vec2(1.,.94))/.80, wob=(eN(a,23.,1.)-.5)*.008, pup=smoothstep(pu-.02,pu+.02,pr+wob);
        float q=clamp((r-pu)/(1.-pu),0.,1.);                                                                             // 0 at the pupil, 1 at the rim: the fibres stretch with it
        float w=(eN(a,17.,q*2.)-.5)*.022, f1=eN(fract(a+w),64.,q*2.2), f2=eN(fract(a+w*1.6),150.,q*3.5+7.), f3=eN(a,31.,q*1.3+3.), fib=f1*.45+f2*.35+f3*.2;
        float col=smoothstep(.10,.30,q+(f3-.5)*.16);                                                                       // ragged inner ring
        vec3 iris=mix(uIrisIn,uIris,col); iris=mix(iris,uIrisOut,smoothstep(.42,1.02,q+(f1-.5)*.30)); iris*=.52+.95*fib; iris=mix(iris,uIrisOut*.5,smoothstep(.60,.78,eN(a,29.,q*2.6+11.))*.45*smoothstep(.2,.5,q)*smoothstep(1.,.75,q)); // crypts
        iris*=1.-.35*exp(-pow((q-.24)/.05,2.))*(.4+f1);
        float lz=max(L.z,0.), side=dot(h/.80,-L.xy); iris*=mix(.72,1.,lz)*(1.+1.35*smoothstep(-.1,.9,side)*(1.-uNight)*sqrt(max(0.,1.-L.z*L.z))*smoothstep(-.35,.25,L.z)); // light gathered by the cornea falls on the far side
        iris*=mix(.45,1.,smoothstep(0.,.16,q))*mix(1.,.30,smoothstep(.80,1.,q));
        vec3 c=mix(vec3(.0025),iris,pup);
        // --- white of the eye, mostly hidden in a cat: dark, dim, veined
        float vein=smoothstep(.70,.9,eN(a,40.,sr*9.+eN(a,12.,sr*4.)*2.))*smoothstep(.8,1.,sr); vec3 scl=mix(vec3(.030,.060,.095),vec3(.020,.024,.040),vein*.5)*smoothstep(1.5,.75,sr);
        float limb=smoothstep(.735,.82,sr); c=mix(c,vec3(.010,.007,.006),smoothstep(.68,.775,sr)*.92); c=mix(c,scl,smoothstep(.82,.89,sr));
        // --- what stays with the head while the ball turns: the shade of the lids, the tear line, the moist bed, the lids themselves
        vec3 H=normalize(vHead); vec2 lid=vSide>0.?uLid[0]:uLid[1]; float el=atan(H.y,H.z), cw=sqrt(max(0.,1.-H.x*H.x)), up=(lid.x+${LID.arch.toFixed(3)}*cw*cw*cw*cw-el)*cw, lo=(el-lid.y)*cw, hx=dot(H,uAxR);
        eyeShade=mix(.30,1.,smoothstep(-.02,.30,up))*mix(.55,1.,smoothstep(0.,.16,lo))*mix(.45,1.,smoothstep(1.02,.74,abs(hx))); eyeTear=exp(-pow((lo-.035)/.022,2.)); eyeWet=1.;
        if(vKind>.5){ float g=eN(fract(H.y*.5+.5),60.,hx*22.); c=mix(vec3(.012,.016,.026),vec3(.006,.007,.012),clamp(smoothstep(-.62,-.86,hx)+smoothstep(.66,.88,hx),0.,1.))*(.75+.5*g); pup=1.; eyeTear=.35*g; }
        if(vKind>1.5){ float edge=min(abs(up),abs(lo)); c=mix(vec3(.0025,.0035,.008),mix(uLidTint,uLidShut,smoothstep(.15,-.22,lid.x)),smoothstep(.015,mix(.42,.12,smoothstep(.15,-.22,lid.x)),edge))*(.8+.4*eN(fract(H.x*.5+.5),90.,el*30.)); c*=mix(1.,.30,smoothstep(.35,.95,abs(hx+.05)))*mix(.45,1.,smoothstep(.62,.18,edge)); eyeShade=1.; eyeTear=0.; eyeWet=.14*smoothstep(.10,.0,edge); }
        diffuseColor.rgb=c*eyeShade; eyeShine=(1.-pup)*(1.-limb)*eyeShade; }`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n if(vKind>1.5)roughnessFactor=.82;')
      .replace('#include <clearcoat_normal_fragment_maps>', `#include <clearcoat_normal_fragment_maps>
        clearcoatNormal=normalize(clearcoatNormal+eyeTear*(viewMatrix*vec4(0.,.75,0.,0.)).xyz);`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        totalEmissiveRadiance+=diffuseColor.rgb*(.20+.54*uNight)+vec3(.55,.95,.45)*eyeShine*uNight*.34*pow(max(normalize(vEV).z,0.),5.)*(1.15-1.0*smoothstep(0.,.62,length(vE.xy-vec2(.05,-.08)))); // at night the back of the eye throws the light back`)
      .replace('#include <aomap_fragment>', `#include <aomap_fragment>
        reflectedLight.directDiffuse*=eyeShade; clearcoatSpecularIndirect*=mix(.25,1.,eyeShade)*eyeWet*1.7; clearcoatSpecularDirect*=smoothstep(.3,.75,eyeShade)*eyeWet;`);
  });
  return { geometry: geometry(eye), material: mat, uniforms: uni, frame: F };
}
