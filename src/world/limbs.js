// Branches as collision bodies. A tree hands over its limbs as rest curves + radii and a bend function; every limb becomes a chain of
// tapered static capsules that follows the wind. The controller reads the live curves for walking, hanging, pulling up and jump help.
//
//   registerLimbs(ctx, treeRef, limbs, bendPoint, {range}) -> {limbs, update()}      call update() once a frame, after the tree's bend is known
//   limbs = [{pts:[Vector3 rest world points], r:[radius per point], standable?:bool, parent?:index in this list}]
//   bendPoint(rest, out) = where a rest point is now. `rest` is the very Vector3 that was passed in, so extra fields on it survive.
//   limbRef = {tree, id, index, parent, pts (live), r:[...], len, curve(t,out), radiusAt(t), dirAt(t,out), standable, stand:[t0,t1], caps}
// Only trees near the player are updated; ctx.limbTrees lists every registered tree for look-ups.
import * as THREE from 'three';
import { clamp, lerp } from '../core/util.js';

const SOLID = 0.025;                      // thinner than 5 cm across: leaves and twigs, no body
export const STAND_R = 0.085, STAND_EL = 0.84; // a panther stands on a limb at least this thick (radius) and at most this steep (rad)

/** Which trunks carry her weight, by size alone: r = radius about a metre above the ground, h = height of the tree, metres. 16 cm across is enough, half her own width;
 *  below that a trunk is a sapling: solid, but nothing to climb (the ones that fold under her live in saplings.js). Used by plants.js for every tree of the forest. */
export const climbable = (r, h) => r >= 0.08 && h >= 3;
/** Height fraction up to which a trunk is strong enough to hang on: thicker than 10 cm, never into the last twigs. radiusAt(h01) in metres. */
export function climbTop(radiusAt, max = 0.88) { let t = 0.2; for (let i = 5; i <= 40; i++) { const k = i / 40; if (k > max || radiusAt(k) < 0.05) break; t = k; } return t; }
/** Slim trunks (thinner than her chest) are climbed when she means it, never by brushing past one in a leap or on a run. */
export const slim = (ref) => (ref._slim ??= !!ref.radiusAt && ref.kind !== 'palm' && ref.radiusAt(clamp(1.2 / (ref.h || 6), 0.02, 0.5)) < 0.17);

class Limb {
  constructor(tree, index, pts, r) { this.tree = tree; this.index = index; this.id = tree.id + ':l' + index; this.kind = 'limb'; this.pts = pts; this.r = r; this.parent = null; this.caps = []; const u = [0]; let l = 0; for (let i = 1; i < pts.length; i++) u.push((l += pts[i].distanceTo(pts[i - 1]))); this.len = l; this.u = u.map((x) => x / l); this.x = tree.x; this.z = tree.z; this.stand = null; this.mid = pts.length >> 1; }
  _seg(t) { const u = this.u; let i = 1; while (i < u.length - 1 && t > u[i]) i++; return i; }
  /** Point on the axis, t = 0 at the trunk, 1 at the tip. */
  curve(t, out) { t = clamp(t); const i = this._seg(t), u = this.u; return out.lerpVectors(this.pts[i - 1], this.pts[i], (t - u[i - 1]) / (u[i] - u[i - 1])); }
  radiusAt(t) { t = clamp(t); const i = this._seg(t), u = this.u; return lerp(this.r[i - 1], this.r[i], (t - u[i - 1]) / (u[i] - u[i - 1])); }
  dirAt(t, out) { const i = this._seg(clamp(t)); return out.subVectors(this.pts[i], this.pts[i - 1]).normalize(); }
  /** t of the axis point nearest to p; flat = measure in the horizontal plane. */
  near(p, flat = false) { let best = 1e9, bt = 0; for (let i = 1; i < this.pts.length; i++) { const a = this.pts[i - 1], b = this.pts[i], dx = b.x - a.x, dy = flat ? 0 : b.y - a.y, dz = b.z - a.z, px = p.x - a.x, py = flat ? 0 : p.y - a.y, pz = p.z - a.z, k = clamp((px * dx + py * dy + pz * dz) / (dx * dx + dy * dy + dz * dz + 1e-9)), ex = px - dx * k, ey = py - dy * k, ez = pz - dz * k, d = ex * ex + ey * ey + ez * ez; if (d < best) { best = d; bt = lerp(this.u[i - 1], this.u[i], k); } } return bt; }
  push(x, z, s) { this.tree.push?.(x, z, s); }
}

/** Drops points that do not matter: keeps pieces under 1.3 m and the axis within 1.5 cm. */
function thin(pts, r) { const keep = [0]; let a = 0; const d = new THREE.Vector3(), q = new THREE.Vector3(); for (let i = 2; i < pts.length; i++) { d.subVectors(pts[i], pts[a]); const L2 = d.lengthSq(); let bad = L2 > 1.69; for (let k = a + 1; k < i && !bad; k++) { q.subVectors(pts[k], pts[a]); const t = clamp(q.dot(d) / L2); bad = q.addScaledVector(d, -t).length() > 0.015 || Math.abs(lerp(r[a], r[i], t) - r[k]) > 0.01; } if (bad) { keep.push(i - 1); a = i - 1; } } keep.push(pts.length - 1); return keep; }

export function registerLimbs(ctx, treeRef, limbs, bendPoint, { range = 13 } = {}) {
  const ph = ctx.physics, out = [], rest = [], map = new Map(); let reach = 0, tick = 0;
  // today's perch capsules lie inside the limbs that carry them; one body per branch is enough
  for (const s of ph.statics) if (s.ref === treeRef && s.tag === 'perch' && s.type === 'capsule') s.enabled = false;
  limbs.forEach((L, k) => {
    let n = 0; while (n < L.pts.length && L.r[n] >= SOLID) n++; const P = L.pts.slice(0, n), R = L.r.slice(0, n);
    if (n < L.pts.length && n > 0 && L.r[n - 1] > SOLID + 1e-4) { const t = (L.r[n - 1] - SOLID) / (L.r[n - 1] - L.r[n]), e = L.pts[n - 1].clone().lerp(L.pts[n], t); if (e.distanceTo(P[n - 1]) > 0.08) { if (L.pts[n - 1].sw && L.pts[n].sw) e.sw = L.pts[n - 1].sw.map((v, i) => lerp(v, L.pts[n].sw[i], i % 2 ? 0 : t)); P.push(e); R.push(SOLID); } }
    if (P.length < 2) return; let len = 0; for (let i = 1; i < P.length; i++) len += P[i].distanceTo(P[i - 1]); if (len < 0.25) return;
    const ks = thin(P, R), rp = ks.map((i) => P[i]), live = rp.map((p) => p.clone()), ref = new Limb(treeRef, out.length, live, ks.map((i) => R[i])); map.set(k, ref); ref._k = L.parent;
    // where a cat can stand: thick enough and not too steep, the first stretch from the trunk outward
    let t0 = -1, t1 = -1; for (let i = 0; i <= 24; i++) { const t = i / 24, d = ref.dirAt(t, v), ok = ref.radiusAt(t) >= STAND_R && Math.abs(Math.asin(clamp(d.y, -1, 1))) < STAND_EL; if (ok) { if (t0 < 0) t0 = t; t1 = t; } else if (t0 >= 0) break; }
    ref.stand = t0 >= 0 && (t1 - t0) * ref.len > 0.45 && L.standable !== false ? [t0, t1] : null; ref.standable = !!ref.stand;
    for (let i = 1; i < live.length; i++) ref.caps.push(ph.addStatic({ type: 'capsule', a: live[i - 1], b: live[i], r: ref.r[i - 1], r2: ref.r[i] }, { climbable: true, walkable: true, rigid: false, tag: 'limb', ref }));
    for (const p of rp) reach = Math.max(reach, Math.hypot(p.x - treeRef.x, p.z - treeRef.z)); out.push(ref); rest.push(rp);
  });
  // who grows from whom: given, or the limb whose axis passes the first point; null = the trunk
  for (const l of out) { if (l._k != null) l.parent = map.get(l._k) || null; else { let gap = 0.15; for (const o of out) { if (o === l || (o.r[0] < l.r[0] * 0.98 && o.index > l.index)) continue; const t = o.near(l.pts[0]), g = o.curve(t, v).distanceTo(l.pts[0]) - o.radiusAt(t); if (g < gap && t > 0.04) { gap = g; l.parent = o; } } } delete l._k; }
  treeRef.limbs = out; const api = { limbs: out, reach, live: false,
    /** Follow the bend. Free while the player is far away. */
    update(force) { const P = ctx.player.pos, dx = P.x - treeRef.x, dz = P.z - treeRef.z, d = reach + range; if (!force && dx * dx + dz * dz > d * d) { api.live = false; return; } const all = force || !api.live; api.live = true; tick++;
      for (let i = 0; i < out.length; i++) { const l = out[i]; if (!all && (tick + i) % 6) { const c = l.pts[l.mid], q = l.len * 0.6 + 4; if (Math.abs(c.x - P.x) > q || Math.abs(c.y - P.y) > q || Math.abs(c.z - P.z) > q) continue; } // out of paw's reach: every sixth frame will do
        const a = rest[i], b = l.pts; for (let k = 0; k < a.length; k++) bendPoint(a[k], b[k]); const c = l.caps; for (let k = 0; k < c.length; k++) ph.moveStatic(c[k]); } } };
  (ctx.limbTrees ||= []).push({ tree: treeRef, limbs: out, api, reach }); return api;
}
const v = new THREE.Vector3();
