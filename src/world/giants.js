// The giants that carry the Castaway Loft: four straight, buttressed trees. Limbs and leaves grow everywhere except where
// layout.fortClear() keeps room for the fort, the climb up and the views, so the boards sit inside the crown.
import * as THREE from 'three';
import { clamp, lerp, smoothstep, rng } from '../core/util.js';
import { height, fortClear } from './layout.js';
import { Skeleton, trunkTube, lobes, orient } from './trees.js';

const v3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z), UP = v3(0, 1, 0);

/** t = CLIMB_TREES entry with deck (world height where climbing stops) and hatch (heading). Local space, base at the origin. */
export function giantTree(t, seed) {
  const H = t.h, r = rng(seed), gy = height(t.x, t.z), deck = t.deck - gy, S = new Skeleton(seed, { species: 1, spray: 1.45, moss: 1, layer: 0, amp: 0.5, uRep: 7, vScale: 0.7 });
  const wa = r() * 6.28, axis = (y, o = v3()) => { const k = 0.25 * smoothstep(deck + 3, H, y); return o.set(Math.cos(wa) * k * Math.sin(y * 0.5), y, Math.sin(wa) * k * Math.sin(y * 0.5)); };
  const radius = (y) => { const u = Math.max(0, y) / H, d = (deck + 2) / H; return t.r * (u < d ? lerp(1, 0.74, u / d) : lerp(0.74, 0.1, Math.pow(clamp((u - d) / (0.97 - d)), 0.9))) + 0.14 * Math.exp(-Math.max(0, y) / 0.8); };
  const clear = (p, m) => fortClear(t.x + p.x, gy + p.y, t.z + p.z, m); S.cx = 0; S.cz = 0; S.noLeaf.push((p) => clear(p, 0.55));
  const bad = (L) => { for (let s = 0.16; s <= 1; s += 0.07) { const p = L.at(s); if (clear(p, 0.12 + L.rad(s))) return true; } return false; };
  // big limbs, golden angle up the trunk; a limb that would cross the fort is grown again on another side
  const N = 24, main = []; let az = r() * 6.28; for (let k = 0; k < N; k++) { const f = k / (N - 1), y = lerp(deck - 1.3, H * 0.93, Math.pow(f, 1.15)), len = lerp(7.6, 3.0, Math.pow(f, 1.2)), r0 = Math.min(radius(y) * 0.5, lerp(0.34, 0.09, f)); let L = null;
    for (let q = 0; q < 16 && !L; q++) { az += 2.39996; const c = S.limb(axis(y + r.range(-0.2, 0.2)), az, lerp(0.1, 0.75, f) + (q % 3) * 0.14, len * (q > 9 ? 0.6 : 1), r0, 0.05, 1, null, { lift: 0.5, keep: 1.4, wob: 0.1, step: 0.6, rPow: 0.9 }); if (bad(c)) S.limbs.pop(); else L = c; }
    if (L) { main.push(L); S.foliate(L, k < 15 ? 6 : 4, lerp(2.5, 1.7, f), 2, { t0: 0.34, r2: 0.075, third: k < 15 ? 1 : 0 }); } }
  // a skirt of leafy limbs that leaves the trunk under the boards and comes up around their edge
  for (let k = 0; k < 6; k++) { let L = null; for (let q = 0; q < 12 && !L; q++) { az += 2.39996; const c = S.limb(axis(deck - 1.9 - 0.25 * (k % 3)), az, 0.02 + 0.1 * (q % 2), r.range(6, 7.4), 0.24, 0.05, 1, null, { lift: 0.55, keep: 3.4, wob: 0.08, step: 0.6, rPow: 0.9 }); if (bad(c)) S.limbs.pop(); else L = c; } if (L) { main.push(L); S.foliate(L, 6, 2.0, 2, { t0: 0.45, r2: 0.07, third: 1 }); } }
  const T = S.limb(axis(H * 0.955), r() * 6.28, 1.2, 1.7, 0.09, 0.03, 1, null, { lift: 0 }); S.foliate(T, 4, 1.5, 2, { t0: 0.1 });
  S.limbs = S.limbs.filter((L) => L.order < 2 || !bad(L)); // no bare twigs through the boards
  for (let k = 0; k < 12; k++) { const L = r.pick(main), s = r.range(0.3, 0.95), p = L.at(s), q = p.clone(); q.y -= 2; if (clear(p, 0.6) || clear(q, 0.6)) continue; p.y -= L.rad(s) * 0.8; S.clusters.push({ kind: 'vine', p, q: orient(UP, r() * 6.28), s: r.range(0.9, 1.6), sway: L.swayAt(s), species: 1 }); }
  S.group(4.4);
  const lb = lobes(5, 6, r), roots = (a, y) => 1 + lb.f(a) * (1.25 * Math.exp(-Math.max(0, y) / 1.0) + 0.07) + 0.04 * Math.sin(a * 9 + y * 0.6) * smoothstep(12, 0, y) - 0.03;
  const bark = S.mesh(trunkTube(S, axis, radius, H * 0.965, 32, 12, 30, 12, roots));
  return { S, bark, axis, radius, roots, topH: (deck - 0.35) / H, perch: [], perch2: [], lobes: lb, crown: [0, (deck + H) / 2 + 1, 0, 9], bound: [0, H * 0.58, 0, H * 0.55] };
}
