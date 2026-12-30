// Fine contact surfaces: what the panther's tail, paws and belly really touch.
// The colliders in physics.js are rough bodies (capsules, ellipsoids): right for moving about, too coarse for a tail lying on bark.
// This is Justin's Tessera projection idea, written new for the game: keep the rough body, and where something comes near, project it
// onto the DRAWN surface, tessellated finer than it is drawn. Only the few triangles in reach get the fine treatment:
//   1. index    the triangles of a drawn mesh go into a grid once, in small slices, while she is still a few metres away
//   2. project  a point goes to its nearest drawn triangle, one per closed shell (trunk, each limb), in the mesh's own rest space, so a swaying tree needs no rebuild
//   3. refine   that triangle becomes a patch of up to 12 x 12 smaller ones on the round surface its vertex normals describe. How fine follows from
//               how far the round surface strays from the flat triangle (a flat one stays as it is). Patches live in a small recycled pool.
// Nobody needs to know which mesh is there: a module that draws something solid calls addMesh() or addBatch(), and whatever geometry (LOD) is on screen is used.
import * as THREE from 'three';

const V = () => new THREE.Vector3(), MAXN = 12, VERTS = (MAXN + 1) * (MAXN + 2) / 2, SLOTS = 220, STRAY = 0.0006; // STRAY: metres the fine patch may miss the round surface by
const BIAS = 1 << 9, KEY = 1 << 10, REACH = 1.7; // cells -512..511 per axis

/** Triangles of one geometry (or one range of a batched geometry) in a uniform grid. Built by calling step(ms) until ready. */
let until = 0; const late = () => performance.now() > until;
class Index {
  constructor(geo, start = 0, count = Infinity) { this.geo = geo; this.ready = false; const p = geo.attributes.position, n = geo.attributes.normal, ix = geo.index; this.start = start; this.count = Math.min(count, (ix ? ix.count : p.count) - start); this.nt = Math.floor(this.count / 3); this.P = plain(p); this.N = n ? plain(n) : null; this.I = ix ? ix.array : null; this.job = this.build(); }
  step(ms) { if (!this.ready) { until = performance.now() + ms; if (this.job.next().done) { this.ready = true; this.job = null; } } return this.ready; }
  *build() {
    const { P, I, start, nt } = this, T = (this.T = new Uint32Array(nt * 3)); let lo = Infinity, hi = 0, len = 0, m = 0;
    for (let t = 0; t < nt; t++) { for (let k = 0; k < 3; k++) { const v = (T[t * 3 + k] = I ? I[start + t * 3 + k] : start + t * 3 + k); if (v < lo) lo = v; if (v > hi) hi = v; } if (t % 7 === 0) { const a = T[t * 3] * 3, b = T[t * 3 + 1] * 3; len += Math.hypot(P[a] - P[b], P[a + 1] - P[b + 1], P[a + 2] - P[b + 2]); m++; } }
    this.cell = Math.min(0.5, Math.max(0.12, (2.5 * len) / Math.max(1, m))); if (late()) yield;
    // closed shells: a trunk and limbs that start inside it are separate skins, and a point must be outside every one of them. Corners that share a place (texture seams) are one corner here,
    // or a one-piece tree would fall apart into its texture patches
    const nv = hi - lo + 1, up = new Int32Array(nv); let hs = 16; while (hs < nv * 2) hs *= 2; { const at = new Int32Array(hs).fill(-1), q = (x) => Math.round(x * 5000);
      for (let i = 0; i < nv; i++) { const o = (lo + i) * 3, x = P[o], y = P[o + 1], z = P[o + 2]; let h = hash(q(x), q(y), q(z)) & (hs - 1); for (;;) { const j = at[h]; if (j < 0) { at[h] = i; up[i] = i; break; } const e = (lo + j) * 3; if (Math.abs(P[e] - x) < 1e-4 && Math.abs(P[e + 1] - y) < 1e-4 && Math.abs(P[e + 2] - z) < 1e-4) { up[i] = j; break; } h = (h + 1) & (hs - 1); } if ((i & 255) === 255 && late()) yield; } }
    const find = (i) => { while (up[i] !== i) { up[i] = up[up[i]]; i = up[i]; } return i; };
    for (let t = 0; t < nt; t++) { const a = find(T[t * 3] - lo); up[find(T[t * 3 + 1] - lo)] = a; up[find(T[t * 3 + 2] - lo)] = a; if ((t & 255) === 255 && late()) yield; }
    const S = (this.S = new Int32Array(nt)); for (let t = 0; t < nt; t++) S[t] = find(T[t * 3] - lo); if (late()) yield;
    // cells: count, then fill, all in flat arrays
    const c = this.cell, f = (x) => Math.floor(x / c), box = new Int32Array(6), span = (t) => { const i = T[t * 3] * 3, j = T[t * 3 + 1] * 3, k = T[t * 3 + 2] * 3; for (let e = 0; e < 3; e++) { const x = P[i + e], y = P[j + e], z = P[k + e]; box[e] = f(x < y ? (x < z ? x : z) : y < z ? y : z); box[e + 3] = f(x > y ? (x > z ? x : z) : y > z ? y : z); } };
    const big = (this.big = new Set()); /* blocks of 4 x 4 x 4 cells with anything in them */ let size = 1024, n = 0, keys = new Float64Array(size).fill(-1), cnt = new Uint32Array(size), sum = 0; const slot = (q) => { let h = mixKey(q) & (size - 1); while (keys[h] !== q && keys[h] !== -1) h = (h + 1) & (size - 1); return h; };
    const grow = () => { const k0 = keys, c0 = cnt; size *= 2; keys = new Float64Array(size).fill(-1); cnt = new Uint32Array(size); for (let i = 0; i < k0.length; i++) if (k0[i] !== -1) { const h = slot(k0[i]); keys[h] = k0[i]; cnt[h] = c0[i]; } };
    for (let t = 0; t < nt; t++) { span(t); const [x0, y0, z0, x1, y1, z1] = box; for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) { const q = key(x, y, z), h = slot(q); if (keys[h] === -1) { keys[h] = q; n++; big.add(key(x >> 2, y >> 2, z >> 2)); } cnt[h]++; sum++; if (n * 2 > size) grow(); } if ((t & 127) === 127 && late()) yield; }
    const from = new Uint32Array(size + 1); for (let i = 0; i < size; i++) from[i + 1] = from[i] + cnt[i]; const fill = from.slice(0, size), list = new Uint32Array(sum); this.keys = keys; this.size = size; this.from = from; this.list = list; if (late()) yield;
    for (let t = 0; t < nt; t++) { span(t); const [x0, y0, z0, x1, y1, z1] = box; for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) list[fill[slot(key(x, y, z))]++] = t; if ((t & 127) === 127 && late()) yield; }
    this.mark = new Uint32Array(nt); this.stamp = 0; this.slot = new Int16Array(nt).fill(-1);
  }
  any(x0, y0, z0, x1, y1, z1) { const B = this.big; for (let x = x0 >> 2; x <= x1 >> 2; x++) for (let y = y0 >> 2; y <= y1 >> 2; y++) for (let z = z0 >> 2; z <= z1 >> 2; z++) if (B.has(key(x, y, z))) return true; return false; }
  /** Slot of a cell, or -1 when no triangle is there: its triangles are list[from[s] .. from[s + 1]]. */
  at(x, y, z) { const q = key(x, y, z), K = this.keys, m = this.size - 1; let h = mixKey(q) & m; for (;;) { const k = K[h]; if (k === q) return h; if (k === -1) return -1; h = (h + 1) & m; } }
}
const hash = (x, y, z) => (Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791)) >>> 0, mixKey = (q) => { const l = q % 4294967296, h = (q - l) / 4294967296; let x = Math.imul((l | 0) ^ Math.imul(h, 40503), 0x9e3779b1); return (x ^ (x >>> 15)) >>> 0; };
const key = (x, y, z) => ((x + BIAS) * KEY + y + BIAS) * KEY + z + BIAS;
const plain = (a) => { if (!a.isInterleavedBufferAttribute && a.array instanceof Float32Array && a.itemSize === 3) return a.array; let o = PLAIN.get(a); if (o) return o; o = new Float32Array(a.count * 3); for (let i = 0; i < a.count; i++) { o[i * 3] = a.getX(i); o[i * 3 + 1] = a.getY(i); o[i * 3 + 2] = a.getZ(i); } PLAIN.set(a, o); return o; }, PLAIN = new WeakMap(); // packed normals, unpacked once for the whole batch

export class Touch {
  constructor(ctx) {
    this.ctx = ctx; this.items = []; this.live = []; this.byGeo = new WeakMap(); this.frame = 0; this.stats = { patches: 0, finest: 1, live: 0 };
    this.pool = new Float32Array(SLOTS * VERTS * 6); this.own = new Array(SLOTS).fill(null); this.tri = new Int32Array(SLOTS); this.lev = new Uint8Array(SLOTS); this.used = new Uint32Array(SLOTS); this.hand = 0;
    this.near = Array.from({ length: 12 }, () => ({ s: 0, t: 0, d2: 0, u: 0, v: 0, x: 0, y: 0, z: 0 })); this.lone = new Int8Array(12); this.queue = []; this.f = { x: 0, y: 0, z: 0, nx: 0, ny: 0, nz: 0 };
  }
  /** A solid thing drawn as one mesh. Follows mesh.geometry, mesh.visible and mesh.matrixWorld. tag = the collider tag it belongs to. moves: its place changes while she is near (matrixWorld is read every frame). */
  addMesh(mesh, tag = 'rock', { moves = false } = {}) { mesh.updateWorldMatrix(true, false); this.items.push({ mesh, tag, moves, i: -1, geo: null, ix: null, old: null, far: 0, m: new THREE.Matrix4(), mi: new THREE.Matrix4(), s: 1, c: V(), r: -1 }); }
  /** It is gone, or has become something else. */
  remove(mesh) { this.items = this.items.filter((q) => q.mesh !== mesh); }
  /** Instances of a THREE.BatchedMesh. bend(i, p) moves a world point of the resting instance to where the shader draws it. step = instances per thing, the first one counts. */
  addBatch(batch, count, bend = null, tag = 'tree', step = 1) { const at = batch.geometry.attributes; if (at.normal) plain(at.normal); plain(at.position); for (let i = 0; i < count * step; i += step) this.items.push({ mesh: batch, tag, i, bend, geo: null, ix: null, old: null, far: 0, m: new THREE.Matrix4(), mi: new THREE.Matrix4(), s: 1, c: V(), r: -1 }); }

  _index(it) {
    const g = it.mesh.geometry; if (it.i < 0) { let ix = this.byGeo.get(g); if (!ix) this.byGeo.set(g, (ix = new Index(g))); return ix; }
    const id = it.mesh.getGeometryIdAt(it.i); let set = this.byGeo.get(g); if (!set) this.byGeo.set(g, (set = new Map())); let ix = set.get(id); if (!ix) { const r = it.mesh.getGeometryRangeAt(id); set.set(id, (ix = new Index(g, r.indexStart ?? r.start, r.indexCount ?? r.count))); } return ix;
  }
  /** Call once a frame before asking anything: c = middle of the panther, r = how far she can reach. */
  update(c, r = REACH) {
    this.frame++; const L = this.live, Q = this.queue; L.length = Q.length = 0;
    for (const it of this.items) {
      const me = it.mesh; if (it.i < 0 && !me.visible) continue; const g = it.i < 0 ? me.geometry : me.getGeometryIdAt(it.i);
      if (it.geo !== g || it.moves) { const swap = it.geo !== g; it.geo = g; if (it.i < 0) { if (!me.geometry.boundingSphere) me.geometry.computeBoundingSphere(); S0.copy(me.geometry.boundingSphere).applyMatrix4(me.matrixWorld); } else { me.getBoundingSphereAt(g, S0); me.getMatrixAt(it.i, M0); S0.applyMatrix4(M0); } it.c.copy(S0.center); it.r = S0.radius; if (swap) { if (it.ix?.ready) it.old = it.ix; it.ix = null; } }
      const far = (it.far = it.c.distanceTo(c) - it.r - r); if (far > 6) continue; it.ix ||= this._index(it); if (it.ix.ready) it.old = null; else { Q.push(it); if (!it.old) { if (far <= 0) L.push(it); continue; } } // a new level of detail: the old one still tells where the wood is
      if (far > 0) continue; if (it.i < 0) { if (it.fixed !== me.geometry || it.moves) { it.m.copy(me.matrixWorld); it.mi.copy(it.m).invert(); it.s = Math.cbrt(Math.abs(it.m.determinant())); it.fixed = me.geometry; } } else this._frame(it, c); L.push(it);
    }
    this.stats.live = L.length; if (!Q.length) return;
    // index what is not ready yet, nearest first: hurry when she can already touch it, a little a frame when she is only on the way
    Q.sort((p, q) => this._gap(p, c) - this._gap(q, c)); let left = Q[0].far <= 0 && !Q[0].old && this._gap(Q[0], c) < r + 1 ? 3 : 0.8; for (const it of Q) { const t = performance.now(); it.ix.step(left); left -= performance.now() - t; if (left < 0.1) break; }
  }
  /** Rough distance to the stem of a tall thing, or to the ball round a small one: what to index first. */
  _gap(it, c) { if (it.i < 0) return it.far; it.mesh.getMatrixAt(it.i, M0); const e = M0.elements; return Math.hypot(e[12] - c.x, e[14] - c.z); }
  /** Rest space <-> world for a bent instance: the bend is measured round c, so it is exact there and good to millimetres a tail length away. */
  _frame(it, c) {
    it.mesh.getMatrixAt(it.i, M0); it.m.copy(M0); if (it.bend) {
      a.copy(c); for (let k = 0; k < 4; k++) { b.copy(a); it.bend(it.i, b); a.x += c.x - b.x; a.y += c.y - b.y; a.z += c.z - b.z; } const h = 0.5, e = M1.elements; M1.identity();
      for (let k = 0; k < 3; k++) { b.copy(a); b.setComponent(k, a.getComponent(k) + h); it.bend(it.i, b); d.copy(a); d.setComponent(k, a.getComponent(k) - h); it.bend(it.i, d); e[k * 4] = (b.x - d.x) / (2 * h); e[k * 4 + 1] = (b.y - d.y) / (2 * h); e[k * 4 + 2] = (b.z - d.z) / (2 * h); }
      e[12] = c.x - (e[0] * a.x + e[4] * a.y + e[8] * a.z); e[13] = c.y - (e[1] * a.x + e[5] * a.y + e[9] * a.z); e[14] = c.z - (e[2] * a.x + e[6] * a.y + e[10] * a.z); it.m.premultiply(M1); }
    it.mi.copy(it.m).invert(); it.s = Math.cbrt(Math.abs(it.m.determinant()));
  }
  /** Is everything drawn with this tag round her indexed? Until then the rough collider is the best there is. */
  covers(tag) { let any = false; for (const it of this.live) if (it.tag === tag) { if (!it.ix?.ready && !it.old) return false; any = true; } return any; }

  /** The fine patch of triangle t: a lattice of level n on the round surface, positions and normals, in rest space. */
  _patch(ix, t) {
    let s = ix.slot[t]; if (s >= 0 && this.own[s] === ix && this.tri[s] === t) { this.used[s] = this.frame; return s; }
    s = this.hand; for (let k = 0; k < SLOTS; k++) { s = (this.hand + k) % SLOTS; if (!this.own[s] || this.used[s] < this.frame - 1) break; } this.hand = (s + 1) % SLOTS; if (this.own[s]) this.own[s].slot[this.tri[s]] = -1; else this.stats.patches++;
    this.own[s] = ix; this.tri[s] = t; this.used[s] = this.frame; ix.slot[t] = s;
    const { P, N, T } = ix, A = T[t * 3] * 3, B = T[t * 3 + 1] * 3, C = T[t * 3 + 2] * 3; let fx = (P[B + 1] - P[A + 1]) * (P[C + 2] - P[A + 2]) - (P[B + 2] - P[A + 2]) * (P[C + 1] - P[A + 1]), fy = (P[B + 2] - P[A + 2]) * (P[C] - P[A]) - (P[B] - P[A]) * (P[C + 2] - P[A + 2]), fz = (P[B] - P[A]) * (P[C + 1] - P[A + 1]) - (P[B + 1] - P[A + 1]) * (P[C] - P[A]); const l = Math.hypot(fx, fy, fz) || 1; fx /= l; fy /= l; fz /= l;
    if (N && (N[A] + N[B] + N[C]) * fx + (N[A + 1] + N[B + 1] + N[C + 1]) * fy + (N[A + 2] + N[B + 2] + N[C + 2]) * fz < 0) { fx = -fx; fy = -fy; fz = -fz; }
    // height of the round surface over the flat one: half the way to the corners' tangent planes, which is exact for a circle. Never below the drawn triangle
    const rise = (u, v, w, x, y, z) => { let h = 0; for (const [k, q] of [[A, u], [B, v], [C, w]]) h -= q * ((x - P[k]) * N[k] + (y - P[k + 1]) * N[k + 1] + (z - P[k + 2]) * N[k + 2]) * (N[k] * fx + N[k + 1] * fy + N[k + 2] * fz); return Math.max(0, h * 0.5); };
    const at = (u, v, w) => rise(u, v, w, P[A] * u + P[B] * v + P[C] * w, P[A + 1] * u + P[B + 1] * v + P[C + 1] * w, P[A + 2] * u + P[B + 2] * v + P[C + 2] * w);
    const n = N ? Math.min(MAXN, Math.max(1, Math.ceil(Math.sqrt(Math.max(at(0.5, 0.5, 0), at(0, 0.5, 0.5), at(0.5, 0, 0.5), at(1 / 3, 1 / 3, 1 / 3)) / STRAY)))) : 1; this.lev[s] = n; if (n > this.stats.finest) this.stats.finest = n;
    const O = this.pool; let o = s * VERTS * 6; for (let j = 0; j <= n; j++) for (let i = 0; i <= n - j; i++) { const v = i / n, w = j / n, u = 1 - v - w, x = P[A] * u + P[B] * v + P[C] * w, y = P[A + 1] * u + P[B + 1] * v + P[C + 1] * w, z = P[A + 2] * u + P[B + 2] * v + P[C + 2] * w, h = n > 1 ? rise(u, v, w, x, y, z) : 0; O[o++] = x + fx * h; O[o++] = y + fy * h; O[o++] = z + fz * h; if (N) { O[o++] = N[A] * u + N[B] * v + N[C] * w; O[o++] = N[A + 1] * u + N[B + 1] * v + N[C + 1] * w; O[o++] = N[A + 2] * u + N[B + 2] * v + N[C + 2] * w; } else { O[o++] = fx; O[o++] = fy; O[o++] = fz; } }
    return s;
  }
  /** Point and normal on the fine patch of triangle t at weights v (corner 2) and w (corner 3) -> this.f */
  _fine(ix, t, v, w) {
    const s = this._patch(ix, t), n = this.lev[s], O = this.pool, F = this.f, x = Math.min(v * n, n - 1e-6), y = Math.min(w * n, n - 1e-6); let i = Math.floor(x), j = Math.floor(y); if (i + j > n - 1) { if (i > 0) i = n - 1 - j; else j = n - 1; } let p = x - i, q = y - j; const row = (j2) => (j2 * (2 * n + 3 - j2)) / 2, base = s * VERTS * 6; let a0, a1, a2, w0;
    if (p + q <= 1 || i + j >= n - 1) { a0 = row(j) + i; a1 = a0 + 1; a2 = row(j + 1) + i; w0 = 1 - p - q; } else { a0 = row(j + 1) + i + 1; a1 = row(j + 1) + i; a2 = row(j) + i + 1; const p1 = 1 - p, q1 = 1 - q; p = p1; q = q1; w0 = 1 - p - q; }
    a0 = base + a0 * 6; a1 = base + a1 * 6; a2 = base + a2 * 6; F.x = O[a0] * w0 + O[a1] * p + O[a2] * q; F.y = O[a0 + 1] * w0 + O[a1 + 1] * p + O[a2 + 1] * q; F.z = O[a0 + 2] * w0 + O[a1 + 2] * p + O[a2 + 2] * q; const nx = O[a0 + 3] * w0 + O[a1 + 3] * p + O[a2 + 3] * q, ny = O[a0 + 4] * w0 + O[a1 + 4] * p + O[a2 + 4] * q, nz = O[a0 + 5] * w0 + O[a1 + 5] * p + O[a2 + 5] * q, l = Math.hypot(nx, ny, nz) || 1; F.nx = nx / l; F.ny = ny / l; F.nz = nz / l; return F;
  }

  /** Contact planes for a ball at world p, radius r. Fills out[o..] with up to K planes (nx, ny, nz, d: keep dot(n, p) >= d + r), deepest first; `slack` = how far off still counts, `deep` = how far inside she may already be and still find the way out. Returns how many. */
  contacts(p, r, slack, out, o, K, deep = 0.13) {
    let n = 0; const seek = r + Math.max(slack, deep);
    for (const it of this.live) {
      const ix = it.old || it.ix; if (!ix?.ready) continue; c0.copy(p).applyMatrix4(it.mi); const R = seek / it.s, m = this._nearest(ix, c0, R);
      for (let k = 0; k < m; k++) {
        const q = this.near[k], F = this._fine(ix, q.t, q.u, q.v); let dx = c0.x - F.x, dy = c0.y - F.y, dz = c0.z - F.z; const l = Math.hypot(dx, dy, dz), side = dx * F.nx + dy * F.ny + dz * F.nz; let nx = F.nx, ny = F.ny, nz = F.nz;
        if (this.lone[k] && (side < 0.9 * l || l < 1e-4)) continue; // another part of the same skin (a root beside the trunk, both walls of a groove) counts only where it really faces the ball
        if (side > 0 && l > 1e-4) { const cs = side / l; if (cs < 0.97) { const e = Math.min(1, (0.97 - cs) / 0.2); nx += (dx / l - nx) * e; ny += (dy / l - ny) * e; nz += (dz / l - nz) * e; } } // past a rim or a sharp ridge: straight away from it
        w0.set(nx, ny, nz).transformDirection(it.m); w1.set(F.x, F.y, F.z).applyMatrix4(it.m); const D = w0.dot(w1), gap = w0.dot(p) - D - r; if (gap > slack) continue; n = put(out, o, n, K, w0.x, w0.y, w0.z, D, gap);
      }
    }
    return n;
  }
  /** Nearest triangle per shell within R of rest-space point q, plus the nearest ones in clearly other directions while q is outside that shell -> this.near[0..n) with weights u, v of corners 2 and 3; lone[k] = 1 for the extra ones. */
  _nearest(ix, q, R) {
    const { P, T, S, cell, mark, from, list, N } = ix, st = ++ix.stamp, f = (x) => Math.floor(x / cell), x1 = f(q.x + R), y1 = f(q.y + R), z1 = f(q.z + R), y0 = f(q.y - R), z0 = f(q.z - R), H = this.near, X = this.lone; let n = 0; const x0 = f(q.x - R); if (!ix.any(x0, y0, z0, x1, y1, z1)) return 0;
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) { const g = ix.at(x, y, z); if (g >= 0) for (let i = from[g]; i < from[g + 1]; i++) { const t = list[i]; if (mark[t] === st) continue; mark[t] = st;
      const A = T[t * 3] * 3, B = T[t * 3 + 1] * 3, C = T[t * 3 + 2] * 3, d2 = closest(P, A, B, C, q.x, q.y, q.z); if (!(d2 <= R * R)) continue; /* also drops a triangle without area */ const u = W.u, v = W.v, w = 1 - u - v, l = 1 / (Math.sqrt(d2) + 1e-9), dx = (q.x - P[A] * w - P[B] * u - P[C] * v) * l, dy = (q.y - P[A + 1] * w - P[B + 1] * u - P[C + 1] * v) * l, dz = (q.z - P[A + 2] * w - P[B + 2] * u - P[C + 2] * v) * l, s = S[t];
      let k = 0; while (k < n && (H[k].s !== s || H[k].x * dx + H[k].y * dy + H[k].z * dz < 0.7)) k++; if (k === n) { if (n === H.length) { k = 0; for (let j = 1; j < n; j++) if (H[j].d2 > H[k].d2) k = j; if (H[k].d2 <= d2) continue; } else n++; H[k].d2 = 1e9; } const h = H[k]; if (d2 < h.d2) { h.s = s; h.d2 = d2; h.t = t; h.u = u; h.v = v; h.x = dx; h.y = dy; h.z = dz; } } }
    // the nearest of a shell says whether q is inside it; from inside, the other directions mean nothing
    for (let k = 0; k < n; k++) X[k] = 0; for (let k = 0; k < n; k++) for (let j = 0; j < n; j++) if (j !== k && H[j].s === H[k].s && (H[j].d2 < H[k].d2 || (H[j].d2 === H[k].d2 && j < k))) { X[k] = 1; break; }
    if (N) for (let k = 0; k < n; k++) if (!X[k]) { const h = H[k], t = h.t, w = 1 - h.u - h.v, A = T[t * 3] * 3, B = T[t * 3 + 1] * 3, C = T[t * 3 + 2] * 3; if (h.x * (N[A] * w + N[B] * h.u + N[C] * h.v) + h.y * (N[A + 1] * w + N[B + 1] * h.u + N[C + 1] * h.v) + h.z * (N[A + 2] * w + N[B + 2] * h.u + N[C + 2] * h.v) < 0) for (let j = 0; j < n; j++) if (j !== k && H[j].s === h.s) X[j] = 2; }
    let m = 0; for (let k = 0; k < n; k++) if (X[k] < 2) { if (k !== m) { const h = H[m]; H[m] = H[k]; H[k] = h; X[m] = X[k]; } m++; } return m;
  }
  /** Feel along a line: from p + up * reach down to p - up * depth. Returns the height of the first outer surface over p, or null. n = its normal (world). */
  feel(p, up, reach, depth, n) {
    let best = null;
    for (const it of this.live) {
      const ix = it.old || it.ix; if (!ix?.ready) continue; a.copy(p).addScaledVector(up, reach).applyMatrix4(it.mi); b.copy(p).addScaledVector(up, -depth).applyMatrix4(it.mi).sub(a); const { P, T, cell, mark, from, list } = ix, st = ++ix.stamp, f = (x) => Math.floor(x / cell); let bt = 1, tri = -1, bu = 0, bv = 0;
      const k = Math.max(1, Math.ceil(b.length() / cell * 1.5)); let lx = 1e9, ly = 0, lz = 0; const step = (x, y, z) => { const g = ix.at(x, y, z); if (g >= 0) for (let i = from[g]; i < from[g + 1]; i++) { const t = list[i]; if (mark[t] === st) continue; mark[t] = st; const h = pierce(P, T[t * 3] * 3, T[t * 3 + 1] * 3, T[t * 3 + 2] * 3, ix.N, a, b); if (h >= 0 && h < bt) { bt = h; tri = t; bu = W.u; bv = W.v; } } };
      for (let i = 0; i <= k; i++) { const s = i / k, x = f(a.x + b.x * s), y = f(a.y + b.y * s), z = f(a.z + b.z * s); if (x === lx && y === ly && z === lz) continue; if (lx !== 1e9 && (x !== lx) + (y !== ly) + (z !== lz) > 1) { step(x, ly, lz); step(lx, y, lz); step(lx, ly, z); step(x, y, lz); step(x, ly, z); step(lx, y, z); } step(x, y, z); lx = x; ly = y; lz = z; }
      if (tri < 0) continue; const F = this._fine(ix, tri, bu, bv); w1.set(F.x, F.y, F.z).applyMatrix4(it.m).sub(p); const h = w1.dot(up); if (best === null || h > best) { best = h; n.set(F.nx, F.ny, F.nz).transformDirection(it.m); }
    }
    return best;
  }
}
const a = V(), b = V(), d = V(), c0 = V(), w0 = V(), w1 = V(), M0 = new THREE.Matrix4(), M1 = new THREE.Matrix4(), S0 = new THREE.Sphere(), W = { u: 0, v: 0 };
/** Insert a plane into out (stride 5: n, d, gap), deepest first, dropping one that says nearly the same as a deeper one. */
export function put(out, o, n, K, x, y, z, D, gap) {
  let k = 0; while (k < n && out[o + k * 5 + 4] <= gap) { const q = o + k * 5; if (out[q] * x + out[q + 1] * y + out[q + 2] * z > 0.995) return n; k++; } if (k >= K) return n;
  for (let j = Math.min(n, K - 1); j > k; j--) for (let e = 0; e < 5; e++) out[o + j * 5 + e] = out[o + (j - 1) * 5 + e]; const q = o + k * 5; out[q] = x; out[q + 1] = y; out[q + 2] = z; out[q + 3] = D; out[q + 4] = gap; return Math.min(K, n + 1);
}
/** Squared distance from (x,y,z) to a triangle; W = weights of its 2nd and 3rd corner at the nearest point. Edges first, then the face. */
function closest(P, A, B, C, x, y, z) {
  const ax = P[A], ay = P[A + 1], az = P[A + 2], ux = P[B] - ax, uy = P[B + 1] - ay, uz = P[B + 2] - az, vx = P[C] - ax, vy = P[C + 1] - ay, vz = P[C + 2] - az, px = x - ax, py = y - ay, pz = z - az;
  const uu = ux * ux + uy * uy + uz * uz, uv = ux * vx + uy * vy + uz * vz, vv = vx * vx + vy * vy + vz * vz, pu = px * ux + py * uy + pz * uz, pv = px * vx + py * vy + pz * vz, det = uu * vv - uv * uv; let s = det > 1e-18 ? (vv * pu - uv * pv) / det : -1, t = det > 1e-18 ? (uu * pv - uv * pu) / det : -1;
  if (s < 0 || t < 0 || s + t > 1) { // nearest point of the outline
    const d2 = (i, j) => { const ex = px - ux * i - vx * j, ey = py - uy * i - vy * j, ez = pz - uz * i - vz * j; return ex * ex + ey * ey + ez * ez; }, c = (q) => (q > 0 ? (q < 1 ? q : 1) : 0); const s0 = c(pu / uu), t0 = c(pv / vv), g = c((pv - pu + uu - uv) / (uu - 2 * uv + vv)), a1 = d2(s0, 0), a2 = d2(0, t0), a3 = d2(1 - g, g);
    if (a1 <= a2 && a1 <= a3) { W.u = s0; W.v = 0; return a1; } if (a2 <= a3) { W.u = 0; W.v = t0; return a2; } W.u = 1 - g; W.v = g; return a3; }
  W.u = s; W.v = t; const ex = px - ux * s - vx * t, ey = py - uy * s - vy * t, ez = pz - uz * s - vz * t; return ex * ex + ey * ey + ez * ez;
}
/** Where the segment o + t*e enters the triangle from outside (against its vertex normals), or -1. */
function pierce(P, A, B, C, N, o, e) {
  const ax = P[A], ay = P[A + 1], az = P[A + 2], ux = P[B] - ax, uy = P[B + 1] - ay, uz = P[B + 2] - az, vx = P[C] - ax, vy = P[C + 1] - ay, vz = P[C + 2] - az; let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx; const dn = nx * e.x + ny * e.y + nz * e.z; if (dn > -1e-14 && dn < 1e-14) return -1;
  const out = N ? (N[A] + N[B] + N[C]) * nx + (N[A + 1] + N[B + 1] + N[C + 1]) * ny + (N[A + 2] + N[B + 2] + N[C + 2]) * nz : 1; if ((out < 0 ? -dn : dn) > 0) return -1;
  const px = o.x - ax, py = o.y - ay, pz = o.z - az, t = -(px * nx + py * ny + pz * nz) / dn; if (t < 0 || t > 1) return -1; const qx = px + e.x * t, qy = py + e.y * t, qz = pz + e.z * t, uu = ux * ux + uy * uy + uz * uz, uv = ux * vx + uy * vy + uz * vz, vv = vx * vx + vy * vy + vz * vz, qu = qx * ux + qy * uy + qz * uz, qv = qx * vx + qy * vy + qz * vz, det = uu * vv - uv * uv, s = (vv * qu - uv * qv) / det, w = (uu * qv - uv * qu) / det;
  if (s < -1e-5 || w < -1e-5 || s + w > 1.00001) return -1; W.u = s < 0 ? 0 : s; W.v = w < 0 ? 0 : w; return t;
}
