// Reads assets/trees.bin (baked by tools/bake-trees.py): per species one watertight bark mesh in 3-4 LODs, the limb curves that
// physics uses, spring data, leaf-spray placements and a radius table of the drawn trunk.
import * as THREE from 'three';
import { clamp, lerp } from '../core/util.js';

export const KINDS = ['broad', 'palm', 'ivy', 'vine'];
export const NO = 255; // "no spring" id

/** n rows of k 16-bit columns: low bytes, then high bytes, zigzag differences to the row before. */
function rows(buf, at, n, k) { const b = new Uint8Array(buf, at, n * k * 2), o = new Int16Array(n * k); for (let c = 0; c < k; c++) { let v = 0; const lo = c * 2 * n, hi = lo + n; for (let i = 0, e = c; i < n; i++, e += k) { const z = b[lo + i] | (b[hi + i] << 8); v += (z >>> 1) ^ -(z & 1); o[e] = v; } } return o; }
function geometry(buf, base, m) {
  const g = new THREE.BufferGeometry(), n = m.nv, q = rows(buf, base + m.pos, n, 3), P = new Float32Array(n * 3), o = rows(buf, base + m.nor, n, 2), N = new Int16Array(n * 4);
  const a = rows(buf, base + m.ma, n, 3), b = rows(buf, base + m.mb, n, 3), c = new Uint8Array(buf, base + m.misc, n * 8), A = new Int16Array(n * 4), B = new Int16Array(n * 4), W = new Uint8Array(n * 4), I = new Uint8Array(n * 4);
  const ib = new Uint8Array(buf, base + m.idx, m.ni * 2), ix = new Uint16Array(m.ni); for (let i = 0, top = 0; i < m.ni; i++) { const v = top - (ib[i] | (ib[m.ni + i] << 8)); ix[i] = v; if (v === top) top++; }
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < 3; k++) { P[i * 3 + k] = m.lo[k] + (q[i * 3 + k] / 32767) * (m.hi[k] - m.lo[k]); A[i * 4 + k] = a[i * 3 + k] * 2; B[i * 4 + k] = b[i * 3 + k] * 2; }
    let x = o[i * 2] / 1023, y = o[i * 2 + 1] / 1023; const z = 1 - Math.abs(x) - Math.abs(y), t = Math.max(-z, 0); x += x >= 0 ? -t : t; y += y >= 0 ? -t : t; const l = 32767 / Math.hypot(x, y, z); N[i * 4] = x * l; N[i * 4 + 1] = y * l; N[i * 4 + 2] = z * l;
    const f = i * 4; A[f + 3] = c[i]; W[f] = c[n + i]; W[f + 1] = c[2 * n + i]; W[f + 2] = c[6 * n + i]; W[f + 3] = c[7 * n + i]; I[f] = c[3 * n + i]; I[f + 1] = c[4 * n + i]; I[f + 2] = c[5 * n + i];
  }
  g.setAttribute('position', new THREE.BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.BufferAttribute(N, 4, true));
  g.setAttribute('aMapA', new THREE.BufferAttribute(A, 4)); g.setAttribute('aMapB', new THREE.BufferAttribute(B, 4)); // mm: cross-section x,y and distance along the grain; A.w = blend toward B (0..255)
  g.setAttribute('aWood', new THREE.BufferAttribute(W, 4, true)); g.setAttribute('aIds', new THREE.BufferAttribute(I, 4));  // occlusion, moss, spring weights /1.5; layer, spring ids
  g.setIndex(new THREE.BufferAttribute(ix, 1)); g.boundingBox = new THREE.Box3(new THREE.Vector3(...m.lo), new THREE.Vector3(...m.hi)); g.boundingSphere = g.boundingBox.getBoundingSphere(new THREE.Sphere()); g.boundingSphere.radius += 0.8; return g;
}

/** -> {elder, broadA..D, youngA/B, palmA/B, logA/B}: {name, H, topH, bark:[geometry per LOD], rocks?:[...], limbs, springs, clusters, groups, perch, axis(y,out), radius(y), skin(p, ...) ...} */
export async function loadTrees(ctx) {
  ctx.asset ??= async (n) => (await fetch('/assets/' + n)).arrayBuffer();
  let buf = await ctx.asset('trees.bin'); if (new Uint8Array(buf, 0, 1)[0] === 0x1f) buf = await new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer(); // the file is a gzip
  const dv = new DataView(buf); if (dv.getUint32(0, true) !== 0x54524545) throw new Error('trees.bin: bad header');
  const jl = dv.getUint32(4, true), head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 8, jl))), base = 8 + jl, out = {};
  for (const t of head.trees) {
    const pts = Float32Array.from(rows(buf, base + t.pts, t.npts, 6), (v, i) => (i % 6 < 3 ? v / 1000 : i % 6 === 3 ? v / 5000 : v / 20000)), T = { ...t }; out[t.name] = T; const all = t.mesh.map((m) => geometry(buf, base, m)); T.bark = all.filter((_, i) => !t.mesh[i].rock); T.rockGeo = all.filter((_, i) => t.mesh[i].rock);
    // limb curves: pts (local rest), r, spring ids and cantilever weights per point
    T.limbs = t.limbs.map((l) => { const L = { order: l.o, parent: l.p, root: !!l.k, l1: l.a[0], l2: l.a[1], pts: [], r: [], w1: [], w2: [] }; for (let i = l.at; i < l.at + l.n; i++) { const o = i * 6; L.pts.push(new THREE.Vector3(pts[o], pts[o + 1], pts[o + 2])); L.r.push(pts[o + 3]); L.w1.push(pts[o + 4]); L.w2.push(pts[o + 5]); } return L; });
    // leaf sprays, 28 bytes each
    const cb = new Uint8Array(t.nclu * 28), cs = new Uint8Array(buf, base + t.clu, t.nclu * 28); for (let k = 0, i = 0; k < 28; k++) for (let j = 0; j < t.nclu; j++) cb[j * 28 + k] = cs[i++]; const c = new DataView(cb.buffer), C = (T.clusters = []), G = (T.groups = []); const i16 = (o) => c.getInt16(o, true), u16 = (o) => c.getUint16(o, true);
    for (let i = 0; i < t.nclu; i++) { const o = i * 28, r = { kind: KINDS[c.getUint8(o + 22)], old: c.getUint8(o + 23), p: new THREE.Vector3(i16(o) / 1e3, i16(o + 2) / 1e3, i16(o + 4) / 1e3), s: i16(o + 6) / 1e3, q: new THREE.Quaternion(i16(o + 8) / 32e3, i16(o + 10) / 32e3, i16(o + 12) / 32e3, i16(o + 14) / 32e3).normalize(), w1: u16(o + 16) / 65535 * 1.5, w2: u16(o + 18) / 65535 * 1.5, l1: c.getUint8(o + 20), l2: c.getUint8(o + 21) }; C.push(r); const g = u16(o + 24); (G[g] ||= { list: [] }).list.push(r); }
    // trunk axis by height, mean radius, and the true outline
    const ax = t.axis; const seg = (y) => { let i = 1; while (i < ax.length - 1 && ax[i][1] < y) i++; return i; }; const last = ax[ax.length - 1];
    T.axis = (y, o = new THREE.Vector3()) => { if (y >= last[1]) return o.set(last[0], y, last[2]); const i = seg(y), a = ax[i - 1], b = ax[i], k = (y - a[1]) / (b[1] - a[1] || 1); return o.set(lerp(a[0], b[0], k), y, lerp(a[2], b[2], k)); };
    T.core = (y) => { const i = seg(y), a = ax[i - 1], b = ax[i], k = clamp((y - a[1]) / (b[1] - a[1] || 1)); return lerp(a[3], b[3], k); };
    if (t.skin >= 0) { const [nh, na, top] = t.skinN, S = Float32Array.from(new Uint16Array(buf, base + t.skin, nh * na), (v) => v / 2000), M = new Float32Array(nh); for (let i = 0; i < nh; i++) { let s = 0; for (let j = 0; j < na; j++) s += S[i * na + j]; M[i] = s / na; }
      // the same outline without the stubs of the limbs and softened: what a climbing body follows
      const Q = new Float32Array(nh * na), row = [], Q0 = new Float32Array(nh * na); for (let i = 0; i < nh; i++) { row.length = 0; for (let j = 0; j < na; j++) row.push(S[i * na + j]); row.sort((a, b) => a - b); const lim = row[na >> 1] * 1.14; for (let j = 0; j < na; j++) Q0[i * na + j] = Math.min(S[i * na + j], lim); }
      for (let i = 0; i < nh; i++) for (let j = 0; j < na; j++) { let a = 0, w = 0; for (let u = -2; u <= 2; u++) for (let v = -2; v <= 2; v++) { const k = 1 / (1 + u * u + v * v), r = clamp(i + u, 0, nh - 1); a += k * Q0[r * na + ((j + v + na) % na)]; w += k; } Q[i * na + j] = a / w; }
      T.outline = (y, ang) => sample(S, y, ang); T.bodyline = (y, ang) => sample(Q, y, ang);
      /** Drawn radius at height y and local angle atan2(z, x). */
      const sample = (S, y, ang) => { const u = clamp(y / top, 0, 0.9999) * (nh - 1), i = Math.floor(u), f = u - i; let v = (ang / 6.2831853) * na; v = ((v % na) + na) % na; const j = Math.floor(v) % na, g = v - Math.floor(v), k = (j + 1) % na; return lerp(lerp(S[i * na + j], S[i * na + k], g), lerp(S[(i + 1) * na + j], S[(i + 1) * na + k], g), f); };
      T.radius = (y) => { if (y >= top) return T.core(y); const u = clamp(y / top, 0, 0.9999) * (nh - 1), i = Math.floor(u); return lerp(M[i], M[i + 1], u - i); }; } else T.radius = T.core;
  }
  return out;
}
