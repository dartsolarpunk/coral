// Carrying things in her mouth. One button: tap to pick up what is in front of her, tap again to set it down.
//
// Anything can be made carryable:
//   const item = ctx.carry.add({ object, r, mass = 1, name = '', tag = '', body = null, grip = {pos, quat}, can: () => true, onPick(item), onDrop(item, info) });
//     object  Object3D that is moved while she holds it (parent it to the scene or to a group that is not transformed)
//     r       rough radius in metres: how wide the jaws open and how it lies on the ground
//     body    optional cannon body made with physics.addDynamic(object, ...). Without one the object simply drops onto what is below it
//     grip    optional {pos: Vector3, quat: Quaternion}: how it sits in the mouth, in the head's space (z = forward, y = up)
//   ctx.carry.remove(item)     takes it off the list (and out of her mouth)
//   item.enabled = false       can't be picked up for now
//   item.skin = () => ({mesh, id, vert, uniforms})   for things drawn by an InstancedMesh: which instance it is, so game/glow.js can outline it
//   item.half = () => metres   half its height as it lies now, for stacking (default: r)
// Loose bodies that are small enough (coconuts, stones) can be carried without being added.
// Events: `pickup {item, pos}` · `setdown {item, pos, support, dropped}` once it lies still on the ground, a branch or a floor
//         (support = the static it rests on or null for the ground, dropped = true if it fell from a jump or a climb) · `launch {item, pos, vel}`.
// Set a loose body down over another one and it is stacked: it rests there until one of the two is touched.
// ctx.carry.near = what is close enough to be outlined, [{it, d}], nearest first.
// She can run, jump, swim and climb with it. ctx.carry.held is the item in her mouth or null.
import * as THREE from 'three';
import { clamp, damp } from '../core/util.js';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
export const CARRY = { mass: 30, r: 0.31, reach: 1.15, cone: 0.25, glow: 5.2, stack: 0.68 };

export async function createCarry(ctx) {
  const { physics: ph, events: ev, player: P } = ctx, items = new Set(), falling = [], mp = V(), mq = new THREE.Quaternion(), a = V(), b = V(), g0 = { y: 0, n: V(), s: null }, qi = new THREE.Quaternion();
  let held = null, blendT = 1, target = null, scan = 0, taps = 0, busy = false, busyT = 0, base = null, lay = null; const from = V(), fromQ = new THREE.Quaternion(), vel = V(), last = V();
  const pose = () => ctx.pose;
  /** Take a rigid body out of the simulation without forgetting it. */
  function lift(B) { if (!B) return; ph.world.removeBody(B); ph._nb = -1; B.sleepState = 2; B._was = 2; B.carried = true; }
  function release(B, p, q, v) { B.carried = false; B.position.copy(p); B.previousPosition.copy(p); B.interpolatedPosition.copy(p); B.quaternion.copy(q); B.previousQuaternion.copy(q); B.interpolatedQuaternion.copy(q); B.velocity.set(v.x, v.y, v.z); B.angularVelocity.setZero(); B.force.setZero(); B.torque.setZero(); ph.world.addBody(B); ph._nb = -1; B.wakeUp(); B._mask ??= B.collisionFilterMask; B.collisionFilterMask = B._mask & ~2; B._ghost = 0.6; } // clear of her own paws for a moment
  /** The item behind a loose body, made on first use. */
  const ofBody = (B) => (B._item ||= { object: B.mesh, body: B, r: B.floatR || 0.13, mass: B.mass, tag: B.tag || 'loose', name: '', enabled: true });
  const small = (B) => (!B.opts.solid || B.frag?.R <= 0.3) && B.opts.carry !== false && B.mass <= CARRY.mass && B.floatR <= CARRY.r;
  const front = (p, reach) => { const fx = Math.sin(P.yaw), fz = Math.cos(P.yaw), dx = p.x - P.pos.x - fx * 0.55, dz = p.z - P.pos.z - fz * 0.55, dy = p.y - P.pos.y, d = Math.hypot(dx, dz); if (d > reach || dy < -0.9 || dy > 1.3) return -1; const ax = p.x - P.pos.x, az = p.z - P.pos.z, l = Math.hypot(ax, az) || 1, co = (ax * fx + az * fz) / l; if (co < CARRY.cone && d > 0.45) return -1; return d + (1 - co) * 0.5; };
  function find() {
    let best = null, bs = 1e9; const look = (it, p) => { if (!it.enabled || it === held || it.can?.() === false) return; const s = front(p, it.reach || CARRY.reach); if (s >= 0 && s < bs) { bs = s; best = it; } };
    for (const it of items) look(it, it.object.position); for (const B of ph.dynamics) if (!B.carried && !B._item?.listed && small(B)) look(ofBody(B), B.position); return best;
  }
  /** Everything she could pick up within sight of the outline. */
  const near = []; function look() {
    near.length = 0; const add = (it, p) => { if (it === held || !it.enabled || it.can?.() === false) return; const d = Math.hypot(p.x - P.pos.x, (p.y - P.pos.y - 0.2) * 0.8, p.z - P.pos.z); if (d < CARRY.glow) near.push({ it, d }); };
    for (const it of items) add(it, it.object.position); for (const B of ph.dynamics) if (!B.carried && !B._item?.listed && small(B)) add(ofBody(B), B.position); near.sort((p, q) => p.d - q.d); if (near.length > 5) near.length = 5;
  }
  // ---- stacking: a thing set down over another one goes on top of it and sleeps there. When what it lies on moves, it wakes and falls like anything else
  const half = (it) => it.half?.() ?? it.r * 0.95, stacked = [];
  function under() {
    if (!held?.body || P.mode !== 'ground' || Math.abs(P.speed) > 2.2) return null; const x = P.pos.x + Math.sin(P.yaw) * 1.2, z = P.pos.z + Math.cos(P.yaw) * 1.2; let best = null, top = -1e9;
    for (const B of ph.dynamics) { if (B.carried || !small(B) || B.tag === 'animal' || B.velocity.length() > 0.5) continue; const q = B.position, d = Math.hypot(q.x - x, q.z - z); if (d > CARRY.stack) continue; const y = q.y + half(ofBody(B)); if (y > top && y < P.pos.y + 1.05 && y > P.pos.y - 0.4) { top = y; best = ofBody(B); } } return best;
  }
  function take(it) {
    if (held || !it) return false; held = it; busy = false; if (it.body) { it.body._on = null; lift(it.body); } const k = falling.indexOf(it); if (k >= 0) falling.splice(k, 1); from.copy(it.object.position); fromQ.copy(it.object.quaternion); blendT = 0; pose()?.grip(it.gape ?? it.r); it.onPick?.(it); ev.emit('pickup', { item: it, pos: it.object.position.clone() }); return true;
  }
  /** Let go. v = velocity it leaves with. */
  function letGo(v = null, info = {}) {
    const it = held; if (!it) return null; held = null; pose()?.grip(0); if (!v) v = a.set(0, 0, 0); if (it.onDrop?.(it, { vel: v, ...info }) === true) return it; // handled by its owner (animals land on their feet)
    if (it.body) { release(it.body, it.object.position, it.object.quaternion, v); it._quiet = 0; it._dropped = !!info.dropped; it._wait = !info.launched; if (it._wait) falling.push(it); } else { it._v = V().copy(v); it._dropped = !!info.dropped; falling.push(it); } return it;
  }
  const api = {
    items, near, get held() { return held; }, get target() { return target; }, /** What she would stack it on. */ get base() { return base; }, find, take, letGo, lift, release,
    add(o) { const it = Object.assign({ mass: 1, r: 0.12, name: '', tag: '', body: null, enabled: true, listed: true }, o); if (it.body) it.body._item = it; items.add(it); return it; },
    remove(it) { if (held === it) { held = null; pose()?.grip(0); if (it.body) release(it.body, it.object.position, it.object.quaternion, V()); } items.delete(it); const k = falling.indexOf(it); if (k >= 0) falling.splice(k, 1); if (it.body) it.body._item = null; },
    /** Take the item out of her mouth without dropping it: the caller now moves item.object. Give it back with fling(). */
    hand() { const it = held; held = null; pose()?.grip(0); return it; },
    /** Let an item that hand() returned go, at a place and speed. */
    fling(it, p, q, v, info = {}) { it.object.position.copy(p); held = it; letGo(v, info); },
    /** What the button does. */
    tap() {
      if (busy) return; if (held) { const ground = P.mode === 'ground', calm = ground && Math.abs(P.speed) < 2.2; if (!calm) { letGo(a.copy(P.vel).multiplyScalar(0.9).setY(Math.max(0.6, P.vel.y * 0.8)), { dropped: P.mode !== 'ground' }); return; }
        const on = under(); if (on) { busy = true; busyT = 0.9; const at = (o = b) => o.set(on.object.position.x, on.object.position.y + half(on) + half(held || on), on.object.position.z); lay = { at, k: 0 }; ctx.controller?.turnTo?.(Math.atan2(on.object.position.x - P.pos.x, on.object.position.z - P.pos.z), 0.2); pose().reach(() => at(), { sec: 0.75, at: 0.55, open: 0, fn: () => { busy = false; lay = null; const it = held; if (!it) return; it.object.position.copy(at()); letGo(V()); const B = it.body; B.position.copy(it.object.position); B._ghost = 0; B.collisionFilterMask = B._mask; B._on = on.body; B.sleep(); stacked.push(B); ev.emit('stack', { item: it, on, pos: it.object.position.clone() }); } }); return; }
        busy = true; busyT = 0.9; const put = V(P.pos.x + Math.sin(P.yaw) * 0.98, 0, P.pos.z + Math.cos(P.yaw) * 0.98); put.y = ph.groundAt(put.x, put.z, P.pos.y + 0.2, 0.5, g0).y + held.r * 0.9 + 0.02; const F = held.r > 0.16 ? held.r * 0.5 : 0; put.x += Math.sin(P.yaw) * F; put.z += Math.cos(P.yaw) * F; pose().reach(put, { sec: 0.6, at: 0.5, open: 0, fn: () => { busy = false; letGo(V(0, -0.3, 0)); } }); return; }
      const it = find(); if (!it) { pose()?.reach(b.set(P.pos.x + Math.sin(P.yaw) * 1.1, P.pos.y + 0.25, P.pos.z + Math.cos(P.yaw) * 1.1), { sec: 0.38, open: 0.5 }); return; } // nothing there: a sniff at the ground
      busy = true; busyT = 0.9; const near = () => it.object.position; ctx.pose.reach(near, { sec: 0.46, at: 0.45, open: clamp(0.25 + it.r * 2.6, 0.3, 0.7), fn: () => { busy = false; if (it.enabled && it.can?.() !== false && front(it.object.position, (it.reach || CARRY.reach) + 0.7) >= 0) take(it); } });
    },
    /** Hold position and turn of the item in her mouth right now. */
    seat(it, p, q) { pose().mouth(p, q); const G = it.grip; if (G?.quat) q.multiply(G.quat); if (G?.pos) { pose().mouth(b, qi); p.copy(G.pos).applyQuaternion(qi).add(b); } else { qi.copy(q); const big = clamp((it.r - 0.14) / 0.1); p.add(b.set(0, -it.r * (0.3 + 0.12 * big), it.r * (0.42 + 0.42 * big)).applyQuaternion(qi)); /* a big stone is held by its edge */ } return p; },
    update(dt, input) {
      const gt = input.grabTaps || 0; if (gt !== taps) { const n = gt; if (n > taps && !ctx.catapult?.tap?.() && !ctx.jaws?.tap?.()) api.tap(); taps = n; }
      if (busy && (busyT -= dt) < 0) busy = false; // a bite or a paw cut the move short
      if ((scan -= dt) < 0) { scan = 0.12; target = held ? null : find(); base = held ? under() : null; look(); }
      P.load = damp(P.load || 0, held ? clamp((held.mass - 6) / 22) : 0, 6, dt); for (let i = stacked.length - 1; i >= 0; i--) { const B = stacked[i], O = B._on; if (!O || B.sleepState !== 2) { B._on = null; stacked.splice(i, 1); } else if (O.carried || (O.sleepState !== 2 && O.velocity.length() > 0.12) || O.position.distanceTo(B.position) > 0.8) { B._on = null; B.wakeUp(); stacked.splice(i, 1); } }
      if (held) { const o = held.object; api.seat(held, mp, mq); if (lay) { if (!busy) lay = null; else { lay.k = Math.min(1, lay.k + dt / 0.4); const k = lay.k * lay.k * (3 - 2 * lay.k); mp.lerp(lay.at(a), k); mp.y += 0.1 * Math.sin(k * Math.PI); } } /* over the last stretch it glides to its place on top */ if (blendT < 1) { blendT = Math.min(1, blendT + dt / 0.16); const k = blendT * blendT * (3 - 2 * blendT); o.position.lerpVectors(from, mp, k); o.quaternion.slerpQuaternions(fromQ, mq, k); } else { o.position.copy(mp); o.quaternion.copy(mq); } if (held.body) held.body.position.copy(o.position); held.onHold?.(held, dt); }
      for (const B of ph.dynamics) if (B._ghost && (B._ghost -= dt) <= 0) { B._ghost = 0; B.collisionFilterMask = B._mask; }
      for (let i = falling.length - 1; i >= 0; i--) { const it = falling[i], o = it.object; let done = false;
        if (it.body) { const s = it.body.velocity.length() + it.body.angularVelocity.length() * 0.1; it._quiet = s < 0.35 || it.body.sleepState === 2 ? it._quiet + dt : 0; done = it._quiet > 0.25; if (done) ph.groundAt(o.position.x, o.position.z, o.position.y + 0.1, 0.3, g0); }
        else { it._v.y -= 9.81 * dt; o.position.addScaledVector(it._v, dt); ph.groundAt(o.position.x, o.position.z, o.position.y, 0.25, g0); const wl = ph.waterAt(o.position.x, o.position.z), y = Math.max(g0.y, wl) + it.r * (it.sit ?? 0.9); if (o.position.y <= y) { o.position.y = y; done = true; } }
        if (done) { falling.splice(i, 1); ev.emit('setdown', { item: it, pos: o.position.clone(), support: g0.s, dropped: it._dropped }); } }
    },
  };
  ctx.carry = api; return api;
}
