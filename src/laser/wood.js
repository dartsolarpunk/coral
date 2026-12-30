// What a laser does to wood: standing trunks and limbs (world/plants.js), and everything that has come off them (parts.js).
import * as THREE from 'three';
import { clamp } from '../core/util.js';
import { KIND } from './burn.js';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z), a = V(), b = V(), c = V(), q0 = new THREE.Quaternion();
export const TOUGH = { elder: 1, giant: 1 }; // the Elder Tree and the four that carry her home: the beam goes in as deep as a paw and no further

export function createWood(ctx, burns, parts) {
  const { physics: ph, plants: PL } = ctx, near = (x, z, h, ok) => { const l = new Set(); for (const [dx, dz] of [[0, 0], [h, 0], [-h, 0], [0, h], [0, -h]]) for (const s of ph.near(x + dx, z + dz)) if (s.enabled && ok(s)) l.add(s); return [...l]; };
  const solid = (list) => (p) => { let d = 1e9; for (const s of list) { const bb = s.bb; if (p.x < bb.min.x - 1 || p.x > bb.max.x + 1 || p.y < bb.min.y - 1 || p.y > bb.max.y + 1 || p.z < bb.min.z - 1 || p.z > bb.max.z + 1) continue; d = Math.min(d, ph.sdf(s, p)); } return d; };
  /** Middle, thickness and turn of the round wood that was hit. */
  function round(s, hit) { const l2 = b.subVectors(s.b, s.a).lengthSq(), t = clamp(c.subVectors(hit, s.a).dot(b) / (l2 || 1)); const r = s.r + ((s.r2 ?? s.r) - s.r) * t, m = s.a.clone().addScaledVector(b, t); const q = new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), l2 > 1e-8 ? b.clone().normalize() : V(0, 1, 0)); return { m, r, q }; }

  const T = {
    /** The burn block at a hit, an open one if it reaches that far. */
    tree(ref, s, hit) {
      const p = ref.plant; for (const k of burns.slots) if (k && k.plant === p && k.has(hit, 0.12)) return k; const { m, r, q } = round(s, hit), tough = TOUGH[p.kind] && r > 0.5, net = parts.woodOf(p, ref), n = parts.nearest(net.nodes, [m.x, m.y, m.z], (n) => !n.gone) || net.nodes[0], sway = (v, out) => PL.bend(p, out.copy(v), n.a, n.b, n.wa, n.wb).sub(v); const sway0 = sway(m, V()), rest = m.clone().sub(sway0); sway(rest, sway0);
      const half = tough ? 0.62 : Math.max(0.035, r * (s.tag === 'limb' ? 1.42 : 1.6)), at = tough ? hit.clone().lerp(m, Math.min(1, 0.3 / Math.max(0.3, hit.distanceTo(m)))) : m, list = near(at.x, at.z, half, (k) => k.ref === ref || k.ref?.tree === ref || (k.tag === 'root' && k === s)); const k = new burns.Burn({ c: at, q, half, kind: KIND.WOOD, inside: solid(list), follow: (o) => sway(rest, o).sub(sway0) }); k.sway0 = sway0; k.plant = p; k.ref = ref; k.tough = tough; k.r = r; k.what = 'tree'; return k; },
    part(w, s, hit) { for (const k of burns.slots) if (k && k.body === w.body && k.has(hit, 0.12)) return k; const { m, r, q } = round(s, hit), half = Math.max(0.035, r * 1.5), list = w.caps.length ? w.caps : [s], k = new burns.Burn({ c: m, q, half, kind: KIND.WOOD, inside: solid(list), body: w.body }); k.part = w; k.r = r; k.what = 'part'; return k; },
    /** Has it come apart? Then the real mesh is divided and falls. */
    *check(k) {
      if (!k.fresh || k.tough) return null; const { n, size } = k.parts(); if (n < 2) return null; yield; const big = new Set(); for (let i = 1; i <= n; i++) if (size[i] > k.total * 0.012) big.add(i); if (big.size < 2) return null;
      if (k.what === 'part') { const w = k.part, l = [...big].sort((x, y) => size[y] - size[x]); parts.wake(w); const o = yield* parts.resaw(w, k, new Set([l[1]])); if (o) k.free(); return o; }
      // which bits still hang on the root? follow the limbs through the block and see where the label changes
      const { plant: p, ref } = k, net = parts.woodOf(p, ref), off = k.follow(V()).add(k.sway0), lab = new Map(), cellR = k.cell * 2; net.edges.forEach(([i, j], e) => { const A = net.nodes[i], B = net.nodes[j]; if (A.gone || B.gone) return; const l = A.v.distanceTo(B.v), m = Math.max(2, Math.ceil(l / cellR)); let first = 0, last = 0; for (let q = 0; q <= m; q++) { a.lerpVectors(A.v, B.v, q / m).add(off); if (!k.has(a)) continue; const v = k.at(a, 2); if (!v || !big.has(v)) continue; if (!first) first = v; last = v; } /* a cut right through a node of the skeleton: the node belongs to the nearer side */ for (const [X, w] of [[A, 0], [B, 1]]) { a.copy(X.v).add(off); if (!k.has(a)) continue; const v = k.at(a, 6); if (v && big.has(v)) { if (w) last = v; else first = v; first ||= v; last ||= v; } } if (first) lab.set(net.edges[e], [first, last]); });
      const near2 = net.nodes.map(() => []); for (const e of net.edges) { const q = lab.get(e); if (q && q[0] !== q[1]) continue; near2[e[0]].push(e[1]); near2[e[1]].push(e[0]); } const on = new Uint8Array(net.nodes.length), st = [0]; on[0] = 1; while (st.length) for (const j of near2[st.pop()]) if (!on[j]) { on[j] = 1; st.push(j); }
      const hold = new Set(); for (const [e, q] of lab) { if (on[e[0]]) hold.add(q[0]); if (on[e[1]]) hold.add(q[1]); } const falls = new Set([...big].filter((i) => !hold.has(i))); if (!falls.size || !hold.size) return null; const o = yield* parts.fell(p, ref, k, falls); if (o) k.free(); else k.stuck = (k.stuck || 0) + 1; return o ? [o] : null; } };
  void q0; return T;
}
