// Small skinned animals built in code: a bone list, soft-weighted lofts, one material, one draw call.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { NOISE, patch } from '../core/shaderlib.js';
import { lerp } from '../core/util.js';

const C = new THREE.Color(), V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
export class Rig {
  /** bones: [name, parent, x, y, z] in model space, parents first. Every bone has no turn at rest. */
  constructor(bones) { this.list = []; this.bone = {}; this.index = {}; this.rest = {}; bones.forEach(([n, p, x, y, z], i) => { const b = new THREE.Bone(); b.name = n; const q = p ? this.rest[p] : V(); b.position.set(x - q.x, y - q.y, z - q.z); this.bone[n] = b; this.index[n] = i; this.rest[n] = V(x, y, z); this.list.push(b); if (p) this.bone[p].add(b); }); this.geos = []; }
  /** Add a plain geometry. w(x, y, z) -> [boneA, boneB, share of B] or a bone name. col(x, y, z) -> colour or a colour. gloss 0..1, fluff 0..1. */
  add(g, w, col, { gloss = 0, fluff = 1, smooth = true } = {}) {
    for (const k of Object.keys(g.attributes)) if (k !== 'position') g.deleteAttribute(k); if (!g.index) { const n = g.attributes.position.count; g.setIndex(Array.from({ length: n }, (_, i) => i)); } if (smooth) g.computeVertexNormals(); const P = g.attributes.position, n = P.count, c = new Float32Array(n * 3), si = new Uint16Array(n * 4), sw = new Float32Array(n * 4), f = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) { const x = P.getX(i), y = P.getY(i), z = P.getZ(i), q = typeof w === 'function' ? w(x, y, z) : w; if (Array.isArray(q)) { const t = Math.min(1, Math.max(0, q[2])); si[i * 4] = this.index[q[0]]; si[i * 4 + 1] = this.index[q[1]]; sw[i * 4] = 1 - t; sw[i * 4 + 1] = t; } else { si[i * 4] = this.index[q]; sw[i * 4] = 1; } C.set(typeof col === 'function' ? col(x, y, z) : col); c[i * 3] = C.r; c[i * 3 + 1] = C.g; c[i * 3 + 2] = C.b; f[i * 2] = gloss; f[i * 2 + 1] = fluff; }
    g.setAttribute('color', new THREE.BufferAttribute(c, 3)); g.setAttribute('skinIndex', new THREE.BufferAttribute(si, 4)); g.setAttribute('skinWeight', new THREE.BufferAttribute(sw, 4)); g.setAttribute('aCoat', new THREE.BufferAttribute(f, 2)); this.geos.push(g); return this;
  }
  /** Tube through rings [{z|p:[x,y,z], rx, ry}] along +Z (or any path when p is given). */
  static loft(rings, seg = 14) {
    const p = [], idx = []; rings.forEach((r, i) => { const c = r.p || [r.x || 0, r.y || 0, r.z], a = rings[Math.max(0, i - 1)], b = rings[Math.min(rings.length - 1, i + 1)], A = a.p || [a.x || 0, a.y || 0, a.z], B = b.p || [b.x || 0, b.y || 0, b.z], d = V(B[0] - A[0], B[1] - A[1], B[2] - A[2]).normalize(), u = Math.abs(d.y) > 0.92 ? V(0, 0, 1) : V(0, 1, 0), s = V().crossVectors(u, d).normalize(), t = V().crossVectors(d, s); for (let k = 0; k < seg; k++) { const an = (k / seg) * Math.PI * 2, cs = Math.cos(an) * r.ry, sn = Math.sin(an) * r.rx; p.push(c[0] + s.x * sn + t.x * cs, c[1] + s.y * sn + t.y * cs, c[2] + s.z * sn + t.z * cs); } });
    const n = rings.length; for (let i = 0; i < n - 1; i++) for (let k = 0; k < seg; k++) { const a = i * seg + k, b = i * seg + (k + 1) % seg, c = a + seg, d = b + seg; idx.push(a, c, b, b, c, d); } for (const [e, f] of [[0, 0], [n - 1, 1]]) { const r = rings[e], c = r.p || [r.x || 0, r.y || 0, r.z], m = p.length / 3; p.push(...c); for (let k = 0; k < seg; k++) { const a = e * seg + k, b = e * seg + (k + 1) % seg; f ? idx.push(a, m, b) : idx.push(a, b, m); } }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setIndex(idx); return g;
  }
  static ball(x, y, z, rx, ry = rx, rz = rx, n = 14) { return new THREE.SphereGeometry(1, n, Math.ceil(n * 0.7)).scale(rx, ry, rz).translate(x, y, z); }
  build(ctx, key, { fur = 130, rough = 0.85 } = {}) {
    const g = mergeGeometries(this.geos), m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: rough, side: THREE.DoubleSide });
    patch(m, 'rig' + key, { uSunDir: ctx.uniforms.uSunDir, uSunCol: ctx.uniforms.uSunColor }, (s) => { s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute vec2 aCoat; varying vec2 vCo; varying vec3 vRo;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvCo=aCoat; vRo=position;');
      s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\n${NOISE.replace(/\b(h11|h21|h22|h31|vnoise3|vnoise|fbm)\(/g, 'r_$1(')} varying vec2 vCo; varying vec3 vRo; uniform vec3 uSunDir,uSunCol;`).replace('#include <color_fragment>', `#include <color_fragment>\n float ft=r_vnoise3(vRo*vec3(${fur.toFixed(1)},${fur.toFixed(1)},${(fur * 0.3).toFixed(1)})); diffuseColor.rgb*=mix(1.,.72+.5*ft,vCo.y); if(!gl_FrontFacing) diffuseColor.rgb*=.85;`).replace('#include <roughnessmap_fragment>', 'float roughnessFactor=mix(roughness,.12,vCo.x);')
        .replace('#include <emissivemap_fragment>', `{ vec3 vd=normalize(vViewPosition); float rim=pow(1.-abs(dot(normalize(normal),vd)),3.); totalEmissiveRadiance+=diffuseColor.rgb*rim*vCo.y*(uSunCol*.35+.05); }`); });
    const mesh = new THREE.SkinnedMesh(g, ctx.weatherize(m, { snow: 0 })); mesh.add(this.list[0]); mesh.updateMatrixWorld(true); mesh.bind(new THREE.Skeleton(this.list)); mesh.castShadow = true; mesh.receiveShadow = true; mesh.frustumCulled = false; mesh.name = key; this.mesh = mesh; return mesh;
  }
}
/** Weight helper: along axis (0 x, 1 y, 2 z) between bones [[name, at], ...] sorted by `at`. */
export const chain = (ax, list) => (x, y, z) => { const q = ax === 0 ? x : ax === 1 ? y : z; if (q <= list[0][1]) return list[0][0]; for (let i = 1; i < list.length; i++) if (q <= list[i][1]) return [list[i - 1][0], list[i][0], (q - list[i - 1][1]) / (list[i][1] - list[i - 1][1])]; return list[list.length - 1][0]; };
export const mixCol = (a, b, t) => { const A = new THREE.Color(a), B = new THREE.Color(b); return A.lerp(B, Math.min(1, Math.max(0, t))); };
export { lerp };
