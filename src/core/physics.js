// Collision world. Two halves that share the same shapes:
//  1. Signed-distance statics: used by the panther, the camera and AI (resolve, raycast by sphere tracing, ground).
//  2. cannon-es rigid bodies: coconuts, logs, crates, seesaw, gate... They hit each other, the ground, the statics and the panther.
import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { height, normal, waterLevel } from '../world/layout.js';
import { clamp } from './util.js';

const V = () => new THREE.Vector3(); const t1 = V(), t2 = V(), t3 = V(), t4 = V();
const CELL = 4, MARGIN = 1.5;         // statics are indexed 1.5 m beyond their box, so near() sees everything a 1.5 m step can reach
const HG = 0.5, HN = 801, HO = 200;   // lazy height cache for rays: 0.5 m cells over +-200 m
export const GROUP = { WORLD: 1, PANTHER: 2, LOOSE: 4 }; // cannon collision groups: statics+default, the panther's kinematic spheres, bodies that carry a solid proxy

/** Does the segment o + dir*[0,max] touch the box grown by r? */
function rayBox(o, d, max, r, bb) {
  let a = 0, b = max, k, u, v; const m = bb.min, M = bb.max;
  if (Math.abs(d.x) < 1e-7) { if (o.x < m.x - r || o.x > M.x + r) return false; } else { k = 1 / d.x; u = (m.x - r - o.x) * k; v = (M.x + r - o.x) * k; if (u > v) { const w = u; u = v; v = w; } if (u > a) a = u; if (v < b) b = v; if (a > b) return false; }
  if (Math.abs(d.y) < 1e-7) { if (o.y < m.y - r || o.y > M.y + r) return false; } else { k = 1 / d.y; u = (m.y - r - o.y) * k; v = (M.y + r - o.y) * k; if (u > v) { const w = u; u = v; v = w; } if (u > a) a = u; if (v < b) b = v; if (a > b) return false; }
  if (Math.abs(d.z) < 1e-7) return o.z >= m.z - r && o.z <= M.z + r; k = 1 / d.z; u = (m.z - r - o.z) * k; v = (M.z + r - o.z) * k; if (u > v) { const w = u; u = v; v = w; } return Math.max(a, u) <= Math.min(b, v);
}
const NONE = [], GN = [0, 1, 0], GP = V();

export class Physics {
  constructor(ctx) {
    this.ctx = ctx; this.statics = []; this.grid = new Map(); this.gridB = new Map(); /* only statics with a cannon body */ this.dynamics = []; this.CANNON = CANNON; this._hg = new Float32Array(HN * HN).fill(NaN); this._acc = 0; this._hits = []; this._pool = []; this._cand = []; this._ray = 0;
    const w = (this.world = new CANNON.World({ gravity: new CANNON.Vec3(0, -9.81, 0) }));
    w.allowSleep = true; w.broadphase = new CANNON.NaiveBroadphase(); w.broadphase.collisionPairs = (wd, p1, p2) => this._pairs(wd, p1, p2); w.solver.iterations = 8;
    w.collisionMatrix = new CANNON.ObjectCollisionMatrix(); w.collisionMatrixPrevious = new CANNON.ObjectCollisionMatrix(); // sparse: the default one copies 430 x 430 / 2 numbers every step
    w.defaultContactMaterial.friction = 0.45; w.defaultContactMaterial.restitution = 0.15;
    // Terrain: a stand-in shape whose contacts come straight from groundY(). cannon's own heightfield builds convex prisms per
    // contact and cost ~3 ms a frame; this is one height + normal per sphere, or per box corner.
    const hs = new CANNON.Heightfield([[0, 0], [0, 0]], { elementSize: 1 }); hs.boundingSphereRadius = 1e9; hs.updateBoundingSphereRadius = () => {}; const hf = new CANNON.Body({ mass: 0 }); hf.addShape(hs); hf.boundingRadius = 1e9; w.addBody(hf); this.ground = hf;
    const np = w.narrowphase, own = (k, f) => Object.defineProperty(np, k, { value: f }), n = new CANNON.Vec3(), v = new CANNON.Vec3(), slope = (x, z) => { const e = 0.3; n.set(this.groundY(x - e, z) - this.groundY(x + e, z), 2 * e, this.groundY(x, z - e) - this.groundY(x, z + e)); n.normalize(); };
    own(CANNON.Shape.types.SPHERE | CANNON.Shape.types.HEIGHTFIELD, (si, sj, xi, xj, qi, qj, bi, bj, rsi, rsj, test) => { if (test) return false; const g = xi.y - this.groundY(xi.x, xi.z); if (g > si.radius * 1.6 + 0.05) return false; slope(xi.x, xi.z); const d = g * n.y; if (d > si.radius) return false; const c = np.createContactEquation(bi, bj, si, sj, rsi, rsj); n.negate(c.ni); c.ni.scale(si.radius, c.ri); c.ri.vadd(xi, c.ri); c.ri.vsub(bi.position, c.ri); c.ni.scale(d, c.rj); c.rj.vadd(xi, c.rj); c.rj.vsub(bj.position, c.rj); np.result.push(c); np.createFrictionEquationsFromContact(c, np.frictionResult); return false; });
    own(CANNON.Shape.types.BOX | CANNON.Shape.types.HEIGHTFIELD, (si, sj, xi, xj, qi, qj, bi, bj, rsi, rsj, test) => { if (test) return false; const h = si.halfExtents; for (let k = 0; k < 8; k++) { v.set(k & 1 ? h.x : -h.x, k & 2 ? h.y : -h.y, k & 4 ? h.z : -h.z); qi.vmult(v, v); v.vadd(xi, v); const g = v.y - this.groundY(v.x, v.z); if (g > 0) continue; slope(v.x, v.z); const c = np.createContactEquation(bi, bj, si, sj, rsi, rsj); n.negate(c.ni); v.vsub(bi.position, c.ri); n.scale(-g * n.y, c.rj); c.rj.vadd(v, c.rj); c.rj.vsub(bj.position, c.rj); np.result.push(c); np.createFrictionEquationsFromContact(c, np.frictionResult); } return false; });
  }

  /** Broadphase over what can move: moving pairs, plus each awake dynamic body against the ground and the statics of its own grid cell. */
  _pairs(world, p1, p2) {
    const bp = world.broadphase; if (this._nb !== world.bodies.length) { this._nb = world.bodies.length; /* not bp.dirty: cannon sets that on every step */ const reg = new Set(this.statics.map((s) => s.body)); this._movers = world.bodies.filter((b) => b.type !== 2); this._loose = world.bodies.filter((b) => b.type === 2 && !reg.has(b) && b.collisionFilterMask !== 0); }
    const M = this._movers; for (let i = 0; i < M.length; i++) { const a = M[i]; const ap = a.position, ar = a.boundingRadius; for (let j = i + 1; j < M.length; j++) { const b = M[j], q = ar + b.boundingRadius + 0.1, bq = b.position; if (Math.abs(ap.x - bq.x) < q && Math.abs(ap.z - bq.z) < q && bp.needBroadphaseCollision(a, b)) bp.intersectionTest(a, b, p1, p2); }
      if (a.type !== 1 || a.sleepState === 2) continue; for (const b of this._loose) if (bp.needBroadphaseCollision(a, b)) bp.intersectionTest(a, b, p1, p2); for (const s of this.gridB.get(Math.floor(a.position.x / CELL) * 4096 + Math.floor(a.position.z / CELL)) || NONE) if (s.body && s.enabled && bp.needBroadphaseCollision(a, s.body)) bp.intersectionTest(a, s.body, p1, p2); }
  }

  /** Terrain height from a lazily filled 0.5 m grid. Cheap; for rays and rough tests (use layout.height for feet). */
  groundY(x, z) {
    const u = (x + HO) / HG, v = (z + HO) / HG, i = Math.floor(u), j = Math.floor(v); if (i < 0 || j < 0 || i >= HN - 1 || j >= HN - 1) return height(x, z);
    const g = this._hg, a = this._h(g, i, j), b = this._h(g, i + 1, j), c = this._h(g, i, j + 1), d = this._h(g, i + 1, j + 1), fx = u - i, fz = v - j; return (a + (b - a) * fx) * (1 - fz) + (c + (d - c) * fx) * fz;
  }
  _h(g, i, j) { const k = j * HN + i; let h = g[k]; if (h !== h) h = g[k] = height(i * HG - HO, j * HG - HO); return h; }
  /** Water surface here including waves when the ocean module offers ctx.water.heightAt, or -Infinity. */
  waterAt(x, z) { const l = waterLevel(x, z); if (l === -Infinity) return l; const h = this.ctx?.water?.heightAt?.(x, z); return Number.isFinite(h) ? h : l; }

  /** Register a static collider. Shapes (all in world space):
   *  {type:'capsule', a:Vector3, b:Vector3, r, r2?}   r2 = radius at b (tapered trunk)
   *  {type:'ellipsoid', c:Vector3, radii:Vector3, q:Quaternion}
   *  {type:'sphere', c, r}      {type:'box', c, half:Vector3, q}
   *  {type:'field', c:Vector3, box:Box3, dist(p) -> signed metres}   any shape, e.g. a sea stack; never moves, does not block cannon bodies
   *  opts: {climbable:bool, tag:string, ref:any, rigid:true (also blocks cannon bodies), walkable:true} */
  addStatic(shape, opts = {}) {
    const s = { climbable: false, rigid: true, walkable: true, tag: '', ref: null, enabled: true, ...opts, ...shape };
    if (s.type === 'capsule') s.r2 ??= s.r; if (s.type === 'ellipsoid' || s.type === 'box') { s.q ??= new THREE.Quaternion(); s.qi = s.q.clone().invert(); }
    s.bb = new THREE.Box3(); this._bounds(s);
    this.statics.push(s); this._index(s);
    if (s.rigid && s.type !== 'field') this._rigidStatic(s);
    return s;
  }
  _bounds(s) {
    const bb = s.bb;
    if (s.type === 'field') bb.copy(s.box);
    else if (s.type === 'capsule') { const a = s.a, b = s.b, r = Math.max(s.r, s.r2); bb.min.set(Math.min(a.x, b.x) - r, Math.min(a.y, b.y) - r, Math.min(a.z, b.z) - r); bb.max.set(Math.max(a.x, b.x) + r, Math.max(a.y, b.y) + r, Math.max(a.z, b.z) + r); }
    else if (s.type === 'sphere') bb.setFromCenterAndSize(s.c, t1.setScalar(s.r * 2));
    else if (s.type === 'ellipsoid') { const r = s.radii; t2.set(r.x, 0, 0).applyQuaternion(s.q); t3.set(t2.x * t2.x, t2.y * t2.y, t2.z * t2.z); t2.set(0, r.y, 0).applyQuaternion(s.q); t3.x += t2.x * t2.x; t3.y += t2.y * t2.y; t3.z += t2.z * t2.z; t2.set(0, 0, r.z).applyQuaternion(s.q); t3.x += t2.x * t2.x; t3.y += t2.y * t2.y; t3.z += t2.z * t2.z; t2.set(Math.sqrt(t3.x), Math.sqrt(t3.y), Math.sqrt(t3.z)); bb.min.copy(s.c).sub(t2); bb.max.copy(s.c).add(t2); } // exact box, so bb.max.y is the true top
    else { const h = s.half; t2.set(0, 0, 0); for (let k = 0; k < 4; k++) { t1.set(h.x, k & 1 ? h.y : -h.y, k & 2 ? h.z : -h.z).applyQuaternion(s.q); t2.set(Math.max(t2.x, Math.abs(t1.x)), Math.max(t2.y, Math.abs(t1.y)), Math.max(t2.z, Math.abs(t1.z))); } bb.min.copy(s.c).sub(t2); bb.max.copy(s.c).add(t2); }
  }
  _index(s) { // a little slack past the margin, so a swaying branch does not hop between cells
    if (s.cells) this._unindex(s); const m = MARGIN + 0.4, b = s.bb, c = [Math.floor((b.min.x - m) / CELL), Math.floor((b.max.x + m) / CELL), Math.floor((b.min.z - m) / CELL), Math.floor((b.max.z + m) / CELL)];
    s.cells = c; for (let i = c[0]; i <= c[1]; i++) for (let j = c[2]; j <= c[3]; j++) { const k = i * 4096 + j; let l = this.grid.get(k); if (!l) this.grid.set(k, (l = [])); l.push(s); if (s.body) { l = this.gridB.get(k); if (!l) this.gridB.set(k, (l = [])); l.push(s); } }
  }
  _unindex(s) { const c = s.cells; if (!c) return; for (let i = c[0]; i <= c[1]; i++) for (let j = c[2]; j <= c[3]; j++) { for (const g of [this.grid, this.gridB]) { const l = g.get(i * 4096 + j), k = l ? l.indexOf(s) : -1; if (k >= 0) l.splice(k, 1); } } s.cells = null; }
  removeStatic(s) { this.statics = this.statics.filter((x) => x !== s); this._unindex(s); if (s.body) { this.world.removeBody(s.body); this._nb = -1; } }
  /** Move a static (gate, seesaw plank, swaying branch). Pass new c/q or a/b (or mutate them and pass {}). Cheap; call every frame if needed. */
  moveStatic(s, patch) {
    if (patch) Object.assign(s, patch); if (s.q) s.qi.copy(s.q).invert(); this._bounds(s); const c = s.cells;
    if (!c || Math.floor((s.bb.min.x - MARGIN) / CELL) < c[0] || Math.floor((s.bb.max.x + MARGIN) / CELL) > c[1] || Math.floor((s.bb.min.z - MARGIN) / CELL) < c[2] || Math.floor((s.bb.max.z + MARGIN) / CELL) > c[3]) this._index(s);
    if (s.body && s.c) { s.body.position.copy(s.c); if (s.q) s.body.quaternion.copy(s.q); s.body.aabbNeedsUpdate = true; }
  }
  _rigidStatic(s) {
    const b = new CANNON.Body({ mass: 0 }); const cv = (v) => new CANNON.Vec3(v.x, v.y, v.z);
    if (s.type === 'sphere') { b.addShape(new CANNON.Sphere(s.r)); b.position.copy(s.c); }
    else if (s.type === 'box') { b.addShape(new CANNON.Box(cv(s.half))); b.position.copy(s.c); b.quaternion.copy(s.q); }
    else if (s.type === 'ellipsoid') { // a few spheres along the longest axis
      const r = s.radii, ax = r.x >= r.z ? 'x' : 'z', m = Math.min(r.x, r.y, r.z), L = Math.max(0, r[ax] - m); for (const k of [-1, 0, 1]) b.addShape(new CANNON.Sphere(m), new CANNON.Vec3(ax === 'x' ? k * L : 0, 0, ax === 'z' ? k * L : 0)); b.position.copy(s.c); b.quaternion.copy(s.q);
    } else { const len = s.a.distanceTo(s.b), n = Math.min(8, Math.max(1, Math.ceil(Math.min(len, 4) / Math.max(s.r, 0.3)))); for (let i = 0; i <= n; i++) { const t = (i / n) * Math.min(1, 4 / len); t1.lerpVectors(s.a, s.b, t); b.addShape(new CANNON.Sphere(s.r + (s.r2 - s.r) * t), cv(t1)); } }
    this.world.addBody(b); s.body = b; this._nb = -1; if (s.cells) { this._unindex(s); this._index(s); }
  }

  /** Signed distance from p to a static. */
  sdf(s, p) {
    switch (s.type) {
      case 'sphere': return p.distanceTo(s.c) - s.r;
      case 'field': return s.dist(p);
      case 'capsule': { if (s.skin) return s.skin(s, p); /* a trunk that is not round brings its own distance */ t1.subVectors(s.b, s.a); t2.subVectors(p, s.a); const h = clamp(t2.dot(t1) / t1.lengthSq()); return t2.addScaledVector(t1, -h).length() - (s.r + (s.r2 - s.r) * h); }
      case 'ellipsoid': { t1.subVectors(p, s.c).applyQuaternion(s.qi); const r = s.radii, k0 = Math.hypot(t1.x / r.x, t1.y / r.y, t1.z / r.z), k1 = Math.hypot(t1.x / (r.x * r.x), t1.y / (r.y * r.y), t1.z / (r.z * r.z)); return k1 < 1e-6 ? -Math.min(r.x, r.y, r.z) : (k0 * (k0 - 1)) / k1; }
      case 'box': { t1.subVectors(p, s.c).applyQuaternion(s.qi); const x = Math.abs(t1.x) - s.half.x, y = Math.abs(t1.y) - s.half.y, z = Math.abs(t1.z) - s.half.z; return Math.hypot(Math.max(x, 0), Math.max(y, 0), Math.max(z, 0)) + Math.min(Math.max(x, y, z), 0); }
    }
    return 1e9;
  }
  sdfNormal(s, p, out = V()) {
    if (s.type === 'capsule' && !s.skin) { t1.subVectors(s.b, s.a); t2.subVectors(p, s.a); t2.addScaledVector(t1, -clamp(t2.dot(t1) / t1.lengthSq())); const l = t2.length(); if (l > 1e-5) return out.copy(t2).multiplyScalar(1 / l); }
    const e = s.type === 'field' ? 0.14 : s.skin ? 0.05 : 0.01, q = t3; /* rough rock: the slope a paw feels, not every grain */ const f = (x, y, z) => this.sdf(s, q.set(p.x + x, p.y + y, p.z + z)); return out.set(f(e, 0, 0) - f(-e, 0, 0), f(0, e, 0) - f(0, -e, 0), f(0, 0, e) - f(0, 0, -e)).normalize(); }
  /** Statics whose cell contains x,z. Do not mutate. */
  near(x, z) { return this.grid.get(Math.floor(x / CELL) * 4096 + Math.floor(z / CELL)) || NONE; }

  /** Push a sphere out of every static. Mutates pos. Returns [{s, n:Vector3, depth}], valid until the next call. */
  resolveSphere(pos, r, filter) {
    const hits = this._hits; hits.length = 0; for (let it = 0; it < 3; it++) { let any = false; for (const s of this.near(pos.x, pos.z)) { const bb = s.bb; if (pos.y - r > bb.max.y || pos.y + r < bb.min.y || pos.x - r > bb.max.x || pos.x + r < bb.min.x || pos.z - r > bb.max.z || pos.z + r < bb.min.z || !s.enabled || (filter && !filter(s))) continue; const d = this.sdf(s, pos) - r; if (d < 0) { let h = it === 0 || hits.length < 8 ? (this._pool[hits.length] ||= { s: null, n: V(), depth: 0 }) : null; const n = h ? h.n : t4; this.sdfNormal(s, pos, n); pos.addScaledVector(n, -d); if (h) { h.s = s; h.depth = -d; if (it === 0 || !hits.some((q) => q.s === s)) hits.push(h); } any = true; } } if (!any) break; } return hits;
  }
  /** Highest walkable support at x,z at or below y+step. {y, n:Vector3, s:static|null}. Pass your own out in hot code. */
  groundAt(x, z, y = 1e3, step = 0.45, out = { y: 0, n: V(), s: null }, filter) {
    out.y = height(x, z); out.s = null; const n = normal(x, z, 0.35, GN); out.n.set(n[0], n[1], n[2]); const p = GP;
    for (const s of this.near(x, z)) {
      if (x < s.bb.min.x || x > s.bb.max.x || z < s.bb.min.z || z > s.bb.max.z || y + step < s.bb.min.y || !s.enabled || !s.walkable || (filter && !filter(s))) continue;
      p.set(x, Math.min(s.bb.max.y + 0.05, y + step), z); let d = 0; if (p.y <= out.y) continue;
      for (let i = 0; i < 24; i++) { d = this.sdf(s, p); if (d < 0.01) break; p.y -= Math.max(d, 0.01); if (p.y < out.y) break; }
      if (d < 0.02 && p.y > out.y && d > -0.05) { const nn = this.sdfNormal(s, p, t4); if (nn.y > 0.25) { out.y = p.y; out.n.copy(nn); out.s = s; } }
    }
    return out;
  }
  /** Ray (thick by r) against terrain + statics by sphere tracing. dir normalised. Returns {t, point, s|null} or null. Pass out to avoid garbage. */
  raycast(o, dir, max, r = 0.05, filter, out) {
    const p = out?.point || V(), C = this._cand; let t = 0, n = 0, last = NaN; const id = ++this._ray;
    // gather what the thick ray can touch at all, then trace only that
    for (let q = 0; ; q = Math.min(q + 0.9, max)) { const x = o.x + dir.x * q, z = o.z + dir.z * q, k = Math.floor(x / CELL) * 4096 + Math.floor(z / CELL); if (k !== last) { last = k; const l = this.grid.get(k); if (l) for (let i = 0; i < l.length; i++) { const s = l[i]; if (s._ray === id) continue; s._ray = id; if (!s.enabled || !rayBox(o, dir, max, r + 0.02, s.bb) || (filter && !filter(s))) continue; C[n++] = s; } } if (q >= max) break; }
    for (let i = 0; i < 90 && t < max; i++) { p.copy(o).addScaledVector(dir, t); let d = (p.y - this.groundY(p.x, p.z)) * 0.6, hit = null; for (let k = 0; k < n; k++) { const q = this.sdf(C[k], p); if (q < d) { d = q; hit = C[k]; } } if (d < r) { if (!out) return { t, point: p, s: hit }; out.t = t; out.s = hit; return out; } t += Math.max(0.03, Math.min(d - r * 0.5, 1.4)); }
    return null;
  }

  /** Dynamic rigid body tied to an Object3D. shapes: [{type:'sphere',r,offset?}|{type:'box',half,offset?}]. Bodies float, feel wind and wake on touch.
   *  opts: {mass, buoyancy=1.2 (>1 floats), windArea=0, friction, linearDamping, onHit(impactSpeed, otherBody), tag,
   *    solid: {type:'box',half,at?} (at = its middle, when that is not where the body turns) | {type:'capsule',a,b,r} in body space -> also a moving static (rigid:false, s.dyn=body) so the panther, rays and feet touch it} -> body (body.mesh = object) */
  addDynamic(object, shapes, opts = {}) {
    const o = { mass: 1, buoyancy: 1.2, windArea: 0, linearDamping: 0.06, angularDamping: 0.12, ...opts };
    const b = new CANNON.Body({ mass: o.mass, linearDamping: o.linearDamping, angularDamping: o.angularDamping }); let rad = 0;
    for (const s of shapes) { const off = s.offset ? new CANNON.Vec3(s.offset.x, s.offset.y, s.offset.z) : undefined; if (s.type === 'sphere') { b.addShape(new CANNON.Sphere(s.r), off); rad = Math.max(rad, s.r); } else { b.addShape(new CANNON.Box(new CANNON.Vec3(s.half.x, s.half.y, s.half.z)), off); rad = Math.max(rad, s.half.y); } }
    b.position.copy(object.position); b.initPosition.copy(b.position); b.quaternion.copy(object.quaternion); b.allowSleep = true; b.sleepSpeedLimit = 0.15; b.sleepTimeLimit = 0.8; b.floatR = rad; b.opts = o; b.mesh = object; b.tag = o.tag;
    b.collisionFilterGroup = o.solid ? GROUP.LOOSE : GROUP.WORLD; b.collisionFilterMask = o.solid ? GROUP.WORLD | GROUP.LOOSE : -1;
    if (o.solid) { const q = o.solid, c = object.position, base = { rigid: false, tag: o.tag || 'loose', climbable: false, dyn: b }; b.proxy = q.type === 'box' ? this.addStatic({ type: 'box', c: q.at ? q.at.clone().applyQuaternion(object.quaternion).add(c) : c.clone(), half: q.half.clone(), q: object.quaternion.clone() }, base) : this.addStatic({ type: 'capsule', a: q.a.clone().applyQuaternion(object.quaternion).add(c), b: q.b.clone().applyQuaternion(object.quaternion).add(c), r: q.r }, base); b.proxy.vel = V(); }
    if (o.onHit) b.addEventListener('collide', (e) => { const v = Math.abs(e.contact.getImpactVelocityAlongNormal()); if (v > 0.8) o.onHit(v, e.body); });
    this.world.addBody(b); this._nb = -1; this.dynamics.push(b); return b;
  }
  removeDynamic(b) { this.world.removeBody(b); this._nb = -1; if (b.proxy) this.removeStatic(b.proxy); this.dynamics = this.dynamics.filter((x) => x !== b); }

  /** Buoyancy, water drag and wind. Runs before every fixed step because cannon clears forces after each one. */
  _forces(h) {
    const w = this.ctx?.env;
    for (const b of this.dynamics) {
      if (b.sleepState === 2) continue; const x = b.position.x, z = b.position.z, wl = b.position.y < 5 ? this.waterAt(x, z) : -Infinity, dep = wl - (b.position.y - b.floatR);
      if (dep > 0) { const k = clamp(dep / (2 * b.floatR)); b.force.y += b.mass * 9.81 * b.opts.buoyancy * k; b.velocity.scale(1 - 1.6 * k * h, b.velocity); b.angularVelocity.scale(1 - 1.5 * k * h, b.angularVelocity); }
      if (w && b.opts.windArea) { const v = w.windAt ? w.windAt(x, z, this._wv ||= { x: 0, z: 0 }) : w.wind; const rx = v.x - b.velocity.x, rz = v.z - b.velocity.z, k = Math.hypot(rx, rz) * 0.6 * b.opts.windArea; b.force.x += rx * k; b.force.z += rz * k; }
      if (b.load) { b.applyForce(b.load.f, b.load.at); } // weight or push of the panther, set by game/controller.js
    }
  }
  update(dt) {
    const w = this.world, h = 1 / 60; this._acc = Math.min(this._acc + dt, h * 3.5); let n = 0;
    while (this._acc >= h && n < 3) { this._forces(h); w.step(h); this._acc -= h; n++; }
    const k = this._acc / h, P = this.ctx?.player?.pos;
    for (const b of this.dynamics) {
      if (b.proxy) b.proxy.enabled = !b.carried; if (b.carried) continue; // whoever holds it moves it (game/carry.js)
      // nothing far away is worth simulating: freeze beyond 75 m, carry on within 65 m
      if (P) { const d = (b.position.x - P.x) ** 2 + (b.position.z - P.z) ** 2; if (b._far) { if (d < 4225) { b._far = false; if (!b._on) b.wakeUp(); } } else if (d > 5625) { b._far = true; b.sleep(); } }
      if (b.sleepState !== 2 || b._was !== 2) { b.previousPosition.lerp(b.position, k, b.interpolatedPosition); b.previousQuaternion.slerp(b.quaternion, k, b.interpolatedQuaternion); if (b.sleepState === 2) { b.interpolatedPosition.copy(b.position); b.interpolatedQuaternion.copy(b.quaternion); }
        b.mesh.position.copy(b.interpolatedPosition); b.mesh.quaternion.copy(b.interpolatedQuaternion);
        if (b.proxy) { const s = b.proxy, q = b.opts.solid; if (s.type === 'box') { if (q.at) s.c.copy(q.at).applyQuaternion(b.mesh.quaternion).add(b.mesh.position); else s.c.copy(b.mesh.position); s.q.copy(b.mesh.quaternion); } else { s.a.copy(q.a).applyQuaternion(b.mesh.quaternion).add(b.mesh.position); s.b.copy(q.b).applyQuaternion(b.mesh.quaternion).add(b.mesh.position); } this.moveStatic(s); } }
      b._was = b.sleepState;
      if (b.position.y < -14 || !(b.position.y === b.position.y)) { b.position.set(b.initPosition.x, b.initPosition.y + 1, b.initPosition.z); b.velocity.setZero(); b.angularVelocity.setZero(); b.quaternion.set(0, 0, 0, 1); }
    }
  }
}
