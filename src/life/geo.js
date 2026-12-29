// Small procedural mesh builder + instancing helpers shared by the files in src/life.
import * as THREE from 'three';

/** Collects vertices with: position, fold position (birds), 4 free animation weights, colour. */
export class Mesher {
  constructor() { this.p = []; this.f = []; this.w = []; this.c = []; this.i = []; this.col = [1, 1, 1]; this.wt = [0, 0, 0, 0]; }
  get n() { return this.p.length / 3; }
  color(hex) { const c = new THREE.Color(hex); this.col = [c.r, c.g, c.b]; return this; }
  weight(...w) { this.wt = w; return this; }
  v(x, y, z, w = this.wt, fold = null) { const k = this.n; this.p.push(x, y, z); this.w.push(w[0], w[1], w[2], w[3]); this.c.push(...this.col); this.f.push(...(fold || [x, y, z])); return k; }
  tri(a, b, c) { this.i.push(a, b, c); }
  quad(a, b, c, d) { this.i.push(a, b, c, a, c, d); }
  /** Tube through rings [{x,y,z,rx,ry,w?,wf?(angle)->w,col?}] ordered along +Z (faces point outwards). */
  loft(rings, seg = 8, { capA = true, capB = true } = {}) {
    const ids = rings.map((r) => { const row = []; for (let k = 0; k < seg; k++) { const a = (k / seg) * Math.PI * 2, s = Math.sin(a), c = Math.cos(a); if (r.col !== undefined) this.color(r.col); if (r.colf) this.color(r.colf(c)); row.push(this.v((r.x || 0) + s * r.rx, (r.y || 0) + c * r.ry, r.z, r.wf ? r.wf(c, s) : r.w || this.wt)); } return row; });
    for (let i = 0; i < rings.length - 1; i++) for (let k = 0; k < seg; k++) { const k2 = (k + 1) % seg; this.quad(ids[i][k], ids[i + 1][k], ids[i + 1][k2], ids[i][k2]); }
    const cap = (row, r, flip) => { const m = this.v(r.x || 0, r.y || 0, r.z, r.wf ? r.wf(0, 0) : r.w || this.wt); for (let k = 0; k < seg; k++) { const k2 = (k + 1) % seg; flip ? this.tri(m, row[k2], row[k]) : this.tri(m, row[k], row[k2]); } };
    if (capA) cap(ids[0], rings[0], false); if (capB) cap(ids[ids.length - 1], rings[rings.length - 1], true); return this;
  }
  /** Tapered limb from a to b (arrays), n sides. */
  limb(a, b, ra, rb, n = 4, wa = this.wt, wb = this.wt) {
    const d = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]).normalize(), u = Math.abs(d.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0), x = u.cross(d).normalize(), y = d.clone().cross(x), A = [], B = [];
    for (let k = 0; k < n; k++) { const t = (k / n) * 6.2832, c = Math.cos(t), s = Math.sin(t), o = [x.x * c + y.x * s, x.y * c + y.y * s, x.z * c + y.z * s]; A.push(this.v(a[0] + o[0] * ra, a[1] + o[1] * ra, a[2] + o[2] * ra, wa)); B.push(this.v(b[0] + o[0] * rb, b[1] + o[1] * rb, b[2] + o[2] * rb, wb)); }
    for (let k = 0; k < n; k++) { const j = (k + 1) % n; this.quad(A[k], A[j], B[j], B[k]); } return this;
  }
  /** Low-poly ball. */
  ball(x, y, z, rx, ry = rx, rz = rx, seg = 6, rows = 4) { const r = []; for (let i = 1; i < rows; i++) { const a = (i / rows) * Math.PI; r.push({ x, y, z: z - Math.cos(a) * rz, rx: Math.sin(a) * rx, ry: Math.sin(a) * ry }); } const s0 = this.n; this.loft(r, seg); this.p[(s0 + (rows - 1) * seg) * 3 + 2] = z - rz; this.p[(s0 + (rows - 1) * seg + 1) * 3 + 2] = z + rz; this.f.splice(s0 * 3, Infinity, ...this.p.slice(s0 * 3)); return this; }
  build({ fold = false } = {}) {
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3)); g.setIndex(this.i); g.computeVertexNormals();
    if (fold) { const h = new THREE.BufferGeometry(); h.setAttribute('position', new THREE.Float32BufferAttribute(this.f, 3)); h.setIndex(this.i); h.computeVertexNormals(); g.setAttribute('aFoldP', h.attributes.position); g.setAttribute('aFoldN', h.attributes.normal); }
    g.setAttribute('aW', new THREE.Float32BufferAttribute(this.w, 4)); g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3)); return g;
  }
}

/** InstancedMesh with two extra vec4 instance attributes (aA, aB) for shader animation. */
export function swarm(geo, mat, n) {
  const m = new THREE.InstancedMesh(geo, mat, n); m.frustumCulled = false; m.count = 0; m.matrixAutoUpdate = false;
  m.A = new Float32Array(n * 4); m.B = new Float32Array(n * 4); const mk = (a) => { const b = new THREE.InstancedBufferAttribute(a, 4); b.setUsage(THREE.DynamicDrawUsage); return b; };
  geo.setAttribute('aA', mk(m.A)); geo.setAttribute('aB', mk(m.B)); m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); m.max = n;
  m.flush = (count) => { m.count = count; m.visible = count > 0; if (!count) return; for (const a of [m.instanceMatrix, geo.attributes.aA, geo.attributes.aB]) { a.clearUpdateRanges(); a.addUpdateRange(0, count * a.itemSize); a.needsUpdate = true; } };
  return m;
}
/** Write matrix i: R = Ry(yaw) Rx(-pitch) Rz(roll), nose = +Z, pitch>0 = nose up. */
export function place(m, i, x, y, z, yaw, pitch, roll, s) {
  const e = m.instanceMatrix.array, o = i * 16, cy = Math.cos(yaw), sy = Math.sin(yaw), cx = Math.cos(pitch), sx = -Math.sin(pitch), cz = Math.cos(roll), sz = Math.sin(roll);
  e[o] = (cy * cz + sy * sx * sz) * s; e[o + 1] = cx * sz * s; e[o + 2] = (-sy * cz + cy * sx * sz) * s; e[o + 3] = 0;
  e[o + 4] = (-cy * sz + sy * sx * cz) * s; e[o + 5] = cx * cz * s; e[o + 6] = (sy * sz + cy * sx * cz) * s; e[o + 7] = 0;
  e[o + 8] = sy * cx * s; e[o + 9] = -sx * s; e[o + 10] = cy * cx * s; e[o + 11] = 0; e[o + 12] = x; e[o + 13] = y; e[o + 14] = z; e[o + 15] = 1;
}
export const set4 = (a, i, x, y, z, w) => { i *= 4; a[i] = x; a[i + 1] = y; a[i + 2] = z; a[i + 3] = w; };
