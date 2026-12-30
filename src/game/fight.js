// Paw strikes and bites. One tap of the paw button = one swipe, a second tap right after = a three-hit combo (left, right, both).
//
// Anything that can be hit registers itself:
//   const t = ctx.fight.add({ pos, r, name = '', alive = () => true, onHit(hit) });
//     pos    live THREE.Vector3 of its middle (or a function that returns one)
//     r      body radius in metres
//     onHit({kind: 'paw' | 'bite', damage, dir, point, combo, from}) is called when a hit lands. damage: swipe 1, combo finish 2, bite 3.
//            dir = unit vector away from Coral. Return true if the hit was dodged or blocked (no thump is played).
//   ctx.fight.remove(t)
// Events: `attack {kind, pos, dir}` when she swings (hit or miss) · `hit {target, kind, damage, pos, dir}` when it lands.
// Loose things (stones, coconuts, crates) in the way of a paw are knocked about by the physics engine.
import * as THREE from 'three';
import { clamp, wrapAngle } from '../core/util.js';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
export const FIGHT = { pawReach: 1.45, pawCone: 0.25, biteReach: 1.9, biteCone: 0.3, comboGap: 0.42, pawSec: 0.42, slamSec: 0.52 };

export async function createFight(ctx) {
  const { physics: ph, events: ev, player: P } = ctx, targets = new Set(), posOf = (t) => (typeof t.pos === 'function' ? t.pos() : t.pos), a = V(), b = V(), imp = new ph.CANNON.Vec3(), at = new ph.CANNON.Vec3();
  let pawTaps = 0, biteTaps = 0, side = 1, since = 9, queue = [], wait = 0, bitT = 0, prey = null, scan = 0, near = null;
  const live = (t) => !t.alive || t.alive();
  /** Distance to a target's skin if it is in front of her, else -1. */
  function seen(t, reach, cone) { const p = posOf(t); if (!p) return -1; const dx = p.x - P.pos.x, dz = p.z - P.pos.z, d = Math.hypot(dx, dz), dy = p.y - P.pos.y; if (dy < -1.4 || dy > 1.9 + t.r) return -1; const gap = d - 0.55 - t.r; if (gap > reach - 0.55) return -1; const co = (dx * Math.sin(P.yaw) + dz * Math.cos(P.yaw)) / (d || 1); if (co < cone && d > 0.55 + t.r) return -1; return Math.max(0, gap) + Math.max(0, 1 - co) * 0.6; }
  function best(reach, cone) { let r = null, s = 1e9; for (const t of targets) { if (!live(t)) continue; const q = seen(t, reach, cone); if (q >= 0 && q < s) { s = q; r = t; } } return r; }
  const dirTo = (p) => V(p.x - P.pos.x, 0, p.z - P.pos.z).normalize();
  function lunge(t, v) { const c = ctx.controller; if (!t || P.mode !== 'ground') return; const p = posOf(t), d = Math.hypot(p.x - P.pos.x, p.z - P.pos.z); c.turnTo?.(Math.atan2(p.x - P.pos.x, p.z - P.pos.z), 0.12); if (d > 0.9 + t.r) { const k = Math.min(v, (d - 0.8) * 5); b.copy(dirTo(p)); const sp = c.vel.x * b.x + c.vel.z * b.z; if (sp < k) { c.vel.x += b.x * (k - sp); c.vel.z += b.z * (k - sp); } } }
  function land(t, kind, damage, combo) { const p = posOf(t), dir = dirTo(p), dodged = t.onHit?.({ kind, damage, dir, point: p.clone(), combo, from: P.pos }); if (dodged !== true) ev.emit('hit', { target: t, kind, damage, pos: p.clone(), dir }); return dodged !== true; }
  /** The claws arrive: every target in the arc, plus loose bodies. */
  function claw(s, damage, combo) {
    for (const t of [...targets]) if (live(t) && seen(t, FIGHT.pawReach, FIGHT.pawCone) >= 0) land(t, 'paw', damage, combo);
    const fx = Math.sin(P.yaw), fz = Math.cos(P.yaw); for (const B of ph.dynamics) { if (B.carried) continue; const dx = B.position.x - P.pos.x, dz = B.position.z - P.pos.z, dy = B.position.y - P.pos.y, d = Math.hypot(dx, dz); if (d > 1.35 + (B.floatR || 0) || dy < -0.6 || dy > 1.3 || (dx * fx + dz * fz) / (d || 1) < 0.35) continue; const J = Math.min(B.mass * 5.5, 85) * (damage > 1 ? 1.35 : 1); B.wakeUp(); const sx = -fz * -s, sz = fx * -s; imp.set((fx * 0.8 + sx * 0.5) * J, J * 0.38, (fz * 0.8 + sz * 0.5) * J); at.set(0, (B.floatR || 0.1) * 0.4, 0); B.applyImpulse(imp, at); ev.emit('impact', { pos: V(B.position.x, B.position.y, B.position.z), strength: 2.4, tag: B.tag || 'wood' }); }
    a.set(P.pos.x + fx * 0.9, P.pos.y + 0.55, P.pos.z + fz * 0.9); for (const q of ph.near(a.x, a.z)) if (q.enabled && !q.dyn && (q.tag === 'tree' || q.tag === 'trunk' || q.tag === 'sapling') && ph.sdf(q, a) < 0.45) { if (q.tag === 'sapling') q.ref.push(fx, fz, 0.7); else if (q.ref) ev.emit('treeShake', { tree: q.ref, dir: V(fx, 0, fz), strength: 0.35 }); ev.emit('claw', { pos: a.clone(), tag: q.tag }); break; }
  }
  function swing(kind, damage = kind === 0 ? 2 : 1) { const slam = kind === 0, s = slam ? 0 : side; if (!slam) side = -side; const t = best(FIGHT.pawReach + 0.7, 0.1); lunge(t, slam ? 4.2 : 3); ev.emit('attack', { kind: slam ? 'slam' : 'paw', pos: P.pos.clone(), dir: V(Math.sin(P.yaw), 0, Math.cos(P.yaw)) }); ctx.pose.strike(s, slam ? FIGHT.slamSec : FIGHT.pawSec, () => claw(s || 1, damage, slam)); wait = slam ? 0.46 : 0.26; }
  const can = () => P.mode === 'ground' || P.mode === 'air' || P.mode === 'swim';
  const api = {
    targets, get prey() { return near; }, best, add(t) { t.r ??= 0.25; targets.add(t); return t; }, remove(t) { targets.delete(t); },
    swing, // (0 = both paws, 1 = one, damage)
    paw() { if (ctx.sneak?.active || ctx.sneak?.ambush()) return; if (!can()) return; if (since < FIGHT.comboGap && !queue.length && wait > -0.3) { queue.push(1, 0); since = 9; return; } if (queue.length) return; since = 0; if (wait > 0.12) queue.push(1); else swing(1); },
    bite() {
      if (bitT > 0 || P.mode === 'climb') return; const h = ctx.carry?.held; if (h) { if (h.onBite) { bitT = 0.5; h.onBite(h); ev.emit('attack', { kind: 'bite', pos: P.pos.clone(), dir: V(Math.sin(P.yaw), 0, Math.cos(P.yaw)) }); } return; }
      const t = best(FIGHT.biteReach, FIGHT.biteCone); bitT = 0.55; lunge(t, 5); ev.emit('attack', { kind: 'bite', pos: P.pos.clone(), dir: V(Math.sin(P.yaw), 0, Math.cos(P.yaw)) }); if (!t) { ctx.pose.reach(V(P.pos.x + Math.sin(P.yaw) * 1.35, P.pos.y + 0.55, P.pos.z + Math.cos(P.yaw) * 1.35), { sec: 0.36, at: 0.4, open: 0.72 }); return; }
      ctx.pose.reach(() => posOf(t), { sec: 0.44, at: 0.4, open: 0.72, fn: () => { if (live(t) && seen(t, FIGHT.biteReach + 0.3, 0) >= 0) land(t, 'bite', 3, false); } });
    },
    update(dt, input) {
      since += dt; wait -= dt; bitT -= dt; const pt = input.pawTaps || 0, bt = input.biteTaps || 0; if (pt !== pawTaps) { if (pt > pawTaps) api.paw(); pawTaps = pt; } if (bt !== biteTaps) { if (bt > biteTaps) api.bite(); biteTaps = bt; }
      if (queue.length && wait <= 0) swing(queue.shift()); if ((scan -= dt) < 0) { scan = 0.12; near = best(FIGHT.biteReach, FIGHT.biteCone); }
    },
  };
  ctx.fight = api; return api;
}
