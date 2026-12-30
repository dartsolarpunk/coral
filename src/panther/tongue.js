// Coral's tongue: one closed, flexible body that is anchored in the throat and free everywhere else. Four joints (tongue1..4 in skeleton.js) bend it.
// Made here from the joints, so a new head only moves those; WIDTH and HEIGHT are half sizes in metres from the root (0) to the tip (1).
import * as THREE from 'three';
import { BONES, BONE_INDEX, TIPS } from './skeleton.js';
import { patch } from '../core/shaderlib.js';

export const JOINTS = ['tongue1', 'tongue2', 'tongue3', 'tongue4'];
const WIDTH = [[-0.3, 0.0165], [0, 0.0180], [0.25, 0.0178], [0.5, 0.0160], [0.72, 0.0142], [1, 0.0126]];
const HEIGHT = [[-0.3, 0.0085], [0, 0.0078], [0.25, 0.0066], [0.5, 0.0052], [0.75, 0.0038], [1, 0.0028]];
const lut = (T, x) => { for (let i = 1; i < T.length; i++) if (x <= T[i][0]) { const u = (x - T[i - 1][0]) / (T[i][0] - T[i - 1][0]); return T[i - 1][1] + (T[i][1] - T[i - 1][1]) * u * u * (3 - 2 * u); } return T.at(-1)[1]; };
const round = (t, from) => Math.sqrt(Math.max(0, 1 - Math.max(0, (t - from) / (1 - from)) ** 2)); // the rounded tip

function geometry(rings = 40, seg = 26) {
  const at = (n) => new THREE.Vector3(...BONES[BONE_INDEX[n]].slice(2)), J = [...JOINTS.map(at), new THREE.Vector3(...TIPS.tongue)], root = J[0].clone().add(new THREE.Vector3(0, -0.014, -0.030)); // the root dives into the floor of the throat
  const line = new THREE.CatmullRomCurve3([root, ...J], false, 'centripetal'), P = [], UV = [], si = [], sw = [], I = [], c = new THREE.Vector3(), d = new THREE.Vector3(), up = new THREE.Vector3();
  const cut = J.map((j) => (j.z - J[0].z) / (J[4].z - J[0].z)), jaw = BONE_INDEX.jaw, B = JOINTS.map((n) => BONE_INDEX[n]);
  for (let i = 0; i <= rings; i++) {
    const u = i / rings, e = 1 - (1 - u) ** 1.35; line.getPoint(e, c); line.getTangent(Math.min(e, 0.999), d); up.set(0, d.z, -d.y).normalize(); const t = Math.max(-0.3, (c.z - J[0].z) / (J[4].z - J[0].z)), w = lut(WIDTH, t) * round(t, 0.86), h = lut(HEIGHT, t) * round(t, 0.93);
    for (let j = 0; j <= seg; j++) { const a = (j / seg) * Math.PI * 2, x = Math.cos(a), y = Math.sin(a), X = Math.sign(x) * Math.abs(x) ** 0.86, top = y > 0; // flat, thick-rimmed oval; a shallow groove down the middle of the top
      const groove = top ? 0.34 * Math.exp(-((x / 0.2) ** 2)) * Math.min(1, Math.max(0, t * 1.4 + 0.15)) * (1 - Math.max(0, t - 0.8) * 3.5) : 0, Y = y * (top ? 1 - groove + 0.12 * Math.abs(x) : 0.92);
      P.push(c.x + X * w, c.y + up.y * Y * h, c.z + up.z * Y * h); UV.push(t, a / (Math.PI * 2));
      // each joint hands over to the next one across a soft stretch; behind the first the flesh belongs to the jaw, so the root never moves
      const W = [0, 0, 0, 0, 0]; let left = 1; for (let k = 3; k >= 0; k--) { const m = k ? (cut[k] - cut[k - 1]) * 0.55 : 0.16, f = Math.min(1, Math.max(0, (t - cut[k] + m) / (2 * m))), g = f * f * (3 - 2 * f) * left; W[k + 1] = g; left -= g; } W[0] = left;
      const top4 = W.map((q, k) => [q, k ? B[k - 1] : jaw]).sort((p, q) => q[0] - p[0]).slice(0, 4), s = top4.reduce((p, q) => p + q[0], 0); for (const [q, b] of top4) { si.push(b); sw.push(q / s); } }
  }
  for (let i = 0; i < rings; i++) for (let j = 0; j < seg; j++) { const a = i * (seg + 1) + j, b = a + seg + 1; I.push(a, a + 1, b, a + 1, b + 1, b); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(UV, 2)); g.setAttribute('skinIndex', new THREE.Uint8BufferAttribute(si, 4)); g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(sw, 4)); g.setIndex(I); g.computeVertexNormals();
  const N = g.attributes.normal; for (let i = 0; i <= rings; i++) { const a = i * (seg + 1), b = a + seg; c.fromBufferAttribute(N, a).add(d.fromBufferAttribute(N, b)).normalize(); N.setXYZ(a, c.x, c.y, c.z); N.setXYZ(b, c.x, c.y, c.z); } return g;
}

export function createTongue(ctx) {
  const uni = { uOpen: { value: 0 }, uCup: { value: 0 } }; // how far the mouth is open (a shut mouth is dark); how far the edges roll up (+) or down (-)
  const mat = new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.52, clearcoat: 0.75, clearcoatRoughness: 0.2, envMapIntensity: 0.9, side: THREE.DoubleSide });
  patch(mat, 'coralTongue', uni, (s) => {
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vT; varying vec3 vTp; uniform float uCup;')
      .replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\nfloat cupK=uCup*58.*smoothstep(.12,.75,uv.x); objectNormal=normalize(objectNormal-vec3(2.*cupK*position.x*objectNormal.y,0.,0.));')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvT=uv; vTp=position; transformed.y+=cupK*position.x*position.x; transformed.x*=1.-abs(uCup)*.18;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
      varying vec2 vT; varying vec3 vTp; uniform float uOpen; float tBump,tDark;
      float tH(vec2 p){vec3 q=fract(vec3(p.xyx)*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
      /** Papillae: little hooks in staggered rows, all pointing to the throat. Bigger towards the root. */
      float papil(vec2 p){float row=floor(p.y);p.x+=.5*mod(row,2.);vec2 i=floor(p),f=fract(p)-.5;float r=tH(i);f+=(vec2(r,tH(i+7.))-.5)*.3;float d=length(f*vec2(1.15,.8)+vec2(0.,.12));return (.55+.45*r)*smoothstep(.46,.05,d);}`)
      .replace('#include <map_fragment>', `
      { float top=smoothstep(-.02,.10,sin(vT.y*6.2831853)), t=clamp(vT.x,-.2,1.); vec2 g=vec2(vTp.x,vTp.z)*mix(560.,820.,smoothstep(.2,.9,t)); float fade=1.-smoothstep(.25,.9,length(fwidth(g)));
        float hp=papil(g)*top*(1.-.75*smoothstep(.86,.99,t)); tBump=hp*fade; float mid=exp(-pow(vTp.x/.0022,2.))*top*smoothstep(-.1,.2,t)*smoothstep(1.,.8,t);
        vec3 c=mix(vec3(.50,.085,.105),vec3(.80,.24,.255),smoothstep(-.05,.75,t)); c=mix(c,vec3(.62,.12,.16),(1.-top)*.8); c*=1.-.28*mid; c=mix(c,c*1.18+.03,hp*mix(.5,1.,fade)); c*=.92+.16*tH(floor(vTp.xz*260.));
        tDark=mix(.05,1.,smoothstep(-.12,.55,t+uOpen*.35))*mix(.35,1.,smoothstep(0.,.35,uOpen)); diffuseColor.rgb=c*tDark; }`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        { vec3 dx=dFdx(-vViewPosition),dy=dFdy(-vViewPosition); float bx=dFdx(tBump),by=dFdy(tBump); vec3 r1=cross(dy,normal),r2=cross(normal,dx); float det=dot(dx,r1); normal=normalize(abs(det)*normal-.00042*sign(det)*(bx*r1+by*r2)); }`)
      .replace('#include <clearcoat_normal_fragment_maps>', '#ifdef USE_CLEARCOAT\n clearcoatNormal=normalize(mix(nonPerturbedNormal,normal,.55));\n#endif')
      .replace('#include <aomap_fragment>', `#include <aomap_fragment>
        clearcoatSpecularIndirect*=tDark; clearcoatSpecularDirect*=tDark; reflectedLight.indirectSpecular*=tDark;
        totalEmissiveRadiance+=vec3(.9,.10,.07)*tDark*dot(reflectedLight.directDiffuse+reflectedLight.indirectDiffuse,vec3(.22)); // light that has gone through the flesh comes out red`);
  });
  return { geometry: geometry(), material: mat, uniforms: uni };
}
