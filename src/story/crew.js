// The two friends as characters. createCrew(ctx, plane, camp, save) -> { bird, rat, update(dt, ride) }.
// Both are published in ctx.friends = [{id, friend: true, pos, r, alive}]: nothing may hunt, bite, carry off or scare them for good.
// They never register with ctx.fight or ctx.carry, so claws and teeth cannot reach them.
import * as THREE from 'three';
import { clamp, lerp, damp, dampAngle, wrapAngle, smoothstep } from '../core/util.js';
import { makeBird, makeRat } from './animals.js';
import { BIRD_SPOTS, BIRD, RAT, FLY } from './data.js';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);

export function createCrew(ctx, plane, camp, save, tell) {
  const P = ctx.player, ph = ctx.physics, ev = ctx.events, a = V(), b = V(), c = V(), q = new THREE.Quaternion(), q2t = new THREE.Quaternion(), e = new THREE.Euler(0, 0, 0, 'YXZ'), sound = (n, p, o) => ctx.audio?.play?.(n, p, o);
  /** A place on Coral's back in her own bones, so it moves with every step. */
  const back = (bone, x, y, z, pos, quat) => { const o = ctx.model?.bones?.[bone]; if (!o) { pos.copy(P.pos).setY(P.pos.y + 0.85); quat.setFromEuler(e.set(0, P.yaw, 0)); return; } o.updateWorldMatrix(true, false); pos.set(x, y, z).applyMatrix4(o.matrixWorld); quat.setFromRotationMatrix(o.matrixWorld); };

  // ================================================================ bird
  const B = makeBird(ctx); ctx.scene.add(B.group); const bird = { model: B, id: 'bird', friend: true, pos: B.group.position, r: 0.2, state: save.bird ? 'follow' : 'wait', step: save.birdStep || 0, vel: V(), yaw: 0, pitch: 0, bank: 0, t: 0, calm: 0, flap: 0.5, spot: V(), call: 0, st: { fly: 0, flap: 0.5 }, tail: 0, onBack: 0, lead: V(), leading: false };
  const spotOf = (i) => { const s = BIRD_SPOTS[i]; if (s.plane) return bird.spot.copy(plane.spots.nose).applyMatrix4(plane.group.matrixWorld).add(b.set(0, B.feet * 1.0, 0)); const g = ph.groundAt(s.x, s.z, 200, 0); return bird.spot.set(s.x, g.y + B.feet, s.z); };
  const sing = (gain = 0.5, up = 1) => { bird.call = 1; for (let i = 0; i < 3; i++) sound('song' + ((i * 2 + 1) % 6), bird.pos, { gain, rate: (0.8 + i * 0.12) * up, delay: i * 0.17, ref: 12, rev: 0.35 }); };
  if (!save.bird) B.group.position.copy(spotOf(bird.step)); else B.group.position.copy(P.pos).add(a.set(1, 3, 1));
  /** Fly toward a point like a bird: speed limits, banked turns, flapping when it climbs. Returns the distance left. */
  function wing(dt, goal, sp, k = 2.4) {
    a.subVectors(goal, bird.pos); const d = a.length(); a.multiplyScalar(Math.min(sp, 0.8 + d * 1.9) / Math.max(d, 1e-3)); bird.vel.lerp(a, 1 - Math.exp(-k * dt)); bird.pos.addScaledVector(bird.vel, dt); const gy = Math.max(ph.groundY(bird.pos.x, bird.pos.z), ph.waterAt(bird.pos.x, bird.pos.z)) + 0.35; if (d > 1.2 && bird.pos.y < gy) { bird.pos.y = gy; bird.vel.y = Math.max(bird.vel.y, 1); }
    const v = bird.vel, hs = Math.hypot(v.x, v.z), was = bird.yaw; if (hs > 0.3) bird.yaw = dampAngle(bird.yaw, Math.atan2(v.x, v.z), 6, dt); const tr = wrapAngle(bird.yaw - was) / Math.max(dt, 1e-3); bird.bank = damp(bird.bank, clamp(-tr * 0.32, -1, 1), 5, dt); bird.pitch = damp(bird.pitch, clamp(Math.atan2(v.y, hs + 1.5), -0.7, 0.7) + (d < 2 ? 0.35 : 0), 6, dt); const S = bird.st; S.fly = 1; S.flap = clamp(0.35 + v.y * 0.14 + (7 - hs) * 0.05 + (d < 2.5 ? 0.35 : 0) + (hs > sp * 0.95 ? 0.15 : 0), 0.05, 1); S.turn = tr; S.climb = v.y; S.pitch = bird.pitch; S.flare = d < 1.6; return d;
  }
  const sit = (dt, pos, quat) => { bird.pos.lerp(pos, 1 - Math.exp(-14 * dt)); bird.vel.set(0, 0, 0); if (quat) B.group.quaternion.slerp(quat, 1 - Math.exp(-10 * dt)); bird.st.fly = 0; bird.st.flap = 0; bird.st.flare = 0; bird.st.turn = 0; bird.st.climb = 0; bird.st.pitch = 0; };
  const face = () => B.group.quaternion.setFromEuler(e.set(-bird.pitch, bird.yaw, bird.bank));
  function updateBird(dt, ride) {
    const d = Math.hypot(P.pos.x - bird.pos.x, P.pos.z - bird.pos.z), sp = Math.hypot(P.vel.x, P.vel.z), S = bird.st; bird.call = Math.max(0, bird.call - dt * 1.5); S.call = bird.call > 0 ? Math.abs(Math.sin(bird.call * 9)) : 0; S.lookYaw = undefined; S.bow = 0; bird.t += dt;
    if (bird.state === 'wait') {
      spotOf(bird.step); const yaw = Math.atan2(P.pos.x - bird.pos.x, P.pos.z - bird.pos.z); if (d < 30) bird.yaw = dampAngle(bird.yaw, yaw + 0.5, 2, dt); bird.pitch = damp(bird.pitch, 0.22, 4, dt); bird.bank = 0; sit(dt, bird.spot); face(); if (d < 14) S.lookYaw = clamp(wrapAngle(yaw - bird.yaw), -1.2, 1.2);
      if (d < 55 && (bird.sing = (bird.sing ?? 1) - dt) < 0) { bird.sing = 5 + Math.random() * 3; sing(d < 25 ? 0.42 : 0.6); }
      bird.rush = sp > BIRD.calm ? (bird.rush || 0) + dt : 0; const rush = bird.rush > 0.3; if (d < BIRD.scare && rush && P.mode !== 'ride') { bird.state = 'flee'; bird.t = 0; bird.calm = 0; sound('song3', bird.pos, { gain: 0.6, rate: 1.5, ref: 12 }); tell?.('shy'); return; }
      bird.calm = d < (BIRD_SPOTS[bird.step].top ? BIRD.nearTop : BIRD.near) && !rush && P.pos.y > bird.pos.y - 5 ? bird.calm + dt : Math.max(0, bird.calm - dt); if (bird.calm > 0.2) S.bow = smoothstep(0.2, 0.7, bird.calm) * 0.8;
      if (bird.calm > BIRD.wait) { bird.calm = 0; sing(0.6, 1.1); if (bird.step < BIRD_SPOTS.length - 1) { bird.step++; save.birdStep = bird.step; save.write(); bird.state = 'move'; bird.t = 0; ev.emit('birdStep', { step: bird.step }); } else { bird.state = 'join'; bird.t = 0; save.bird = true; save.write(); ev.emit('friend', { id: 'bird', pos: bird.pos.clone() }); } } return;
    }
    if (bird.state === 'flee') { spotOf(bird.step); const an = bird.t * 0.9, k = bird.t < 5.5 || d < BIRD.scare * 0.8 && sp > BIRD.calm; b.copy(bird.spot); if (k) b.add(c.set(Math.cos(an) * 9, 6.5 + Math.sin(an * 0.7), Math.sin(an) * 9)); if (wing(dt, b, 9) < 0.25 && !k) { bird.state = 'wait'; bird.sing = 2; } face(); return; }
    if (bird.state === 'move') { // to the next spot, never so far ahead that she is lost
      spotOf(bird.step); const left = bird.pos.distanceTo(bird.spot); b.copy(bird.spot); if (left > 9) b.y = Math.max(b.y + 4, ph.groundY(bird.pos.x, bird.pos.z) + 6); const ahead = Math.hypot(P.pos.x - bird.pos.x, P.pos.z - bird.pos.z); if (ahead > 24 && left > 9) { const an = bird.t; b.set(bird.pos.x + Math.cos(an) * 5, Math.max(ph.groundY(bird.pos.x, bird.pos.z), 0) + 6.5, bird.pos.z + Math.sin(an) * 5); if ((bird.sing -= dt) < 0) { bird.sing = 3.5; sing(0.6); } } if (wing(dt, b, ahead > 14 ? 5.5 : 8.5) < 0.22 && left < 1) { bird.state = 'wait'; bird.sing = 1.5; } face(); return; }
    if (bird.state === 'join') { const an = bird.t * 2.6; b.copy(P.pos).add(c.set(Math.cos(an) * 1.7, 1.5 + bird.t * 0.12, Math.sin(an) * 1.7)); wing(dt, b, 7, 4); face(); if (bird.t > 3.4) bird.state = 'follow'; return; }
    if (bird.state === 'film') return; // the closing scene moves her
    // ---- a friend: on her back while she strolls, overhead when she runs, out in front when they fly
    if (ride) {
      bird.onBack = 0; const pl = ride; if (!pl.flying) { b.copy(plane.spots.nose).applyMatrix4(plane.group.matrixWorld); b.y += B.feet; if (pl.speed < 7) { if (bird.st.fly && wing(dt, b, 8, 4) > 0.3) { face(); return; } plane.group.getWorldQuaternion(q); sit(dt, b, q); bird.yaw = pl.yaw; bird.pitch = bird.bank = 0; return; } }
      const F = pl.forward, sd = 3.0 + Math.sin(bird.t * 0.31) * 1.4; b.copy(plane.group.position).addScaledVector(F, 11 + pl.speed * 0.12).add(c.set(F.z, 0, -F.x).normalize().multiplyScalar(-sd * (pl.turnSide || 1))); b.y += 1.1 + Math.sin(bird.t * 0.8) * 0.5 + (pl.flying ? 0 : 1.5); b.y = Math.max(b.y, 1.2); // she keeps station: the plane's own speed plus the way back to her place
      a.subVectors(b, bird.pos); if (a.length() > 60) bird.pos.copy(b); bird.vel.copy(pl.velocity).addScaledVector(a, 2.2); bird.pos.addScaledVector(bird.vel, dt); const was = bird.yaw; bird.yaw = dampAngle(bird.yaw, Math.atan2(bird.vel.x, bird.vel.z), 7, dt); const tr = wrapAngle(bird.yaw - was) / Math.max(dt, 1e-3); bird.bank = damp(bird.bank, clamp(-tr * 0.9, -1.1, 1.1), 5, dt); bird.pitch = damp(bird.pitch, clamp(bird.vel.y / 16, -0.6, 0.6), 5, dt); S.fly = 1; S.flap = clamp(0.42 + bird.vel.y * 0.05 + 0.35 * Math.sin(bird.t * 0.7), 0.08, 1); S.turn = tr; S.climb = bird.vel.y * 0.4; S.pitch = bird.pitch; S.flare = 0; face(); return;
    }
    const quiet = P.mode === 'ground' && sp < 2.6; bird.rest = quiet ? (bird.rest || 0) + dt : sp > 5 || P.mode !== 'ground' ? 0 : bird.rest || 0;
    if (bird.rest > 2.2 && !ctx.carry?.busyBack) { back('hips', 0, 0.165 + B.feet, 0.02, b, q); if (!bird.onBack) { if (wing(dt, b, 7, 5) < 0.2) bird.onBack = 1; face(); } else { sit(dt, b, q); bird.pos.copy(b); bird.yaw = P.yaw; bird.pitch = 0; bird.bank = 0; } }
    else { if (bird.onBack) { bird.onBack = 0; bird.vel.set(0, 2.5, 0); } const an = bird.t * 0.75, r = 2.4 + Math.min(sp, 10) * 0.12; b.copy(P.pos).addScaledVector(P.vel, 0.35).add(c.set(Math.cos(an) * r, 2.9 + 0.5 * Math.sin(an * 1.7), Math.sin(an) * r)); wing(dt, b, 8 + sp * 1.25, 3); if (bird.pos.distanceTo(P.pos) > 60) bird.pos.copy(P.pos).add(c.set(2, 5, 2)); face(); }
  }

  // ================================================================ rat
  const R = makeRat(ctx); ctx.scene.add(R.group); const rat = { model: R, id: 'rat', friend: true, pos: R.group.position, r: 0.15, state: save.rat ? 'ride' : 'stuck', t: 0, yaw: 0, st: { speed: 0, sit: 0 }, squeak: 0, knock: 2, sniff: 0 };
  const squeak = (gain = 0.5, rate = 1.9) => { rat.squeak = 1; for (let i = 0; i < 2; i++) sound('peep', rat.pos, { gain, rate: rate * (1 + i * 0.12), delay: i * 0.11, ref: 9, rev: 0.12 }); };
  rat.pos.set(RAT.x, ctx.layout.height(RAT.x, RAT.z), RAT.z); let hop = 0; const from = V();
  /** Scurry along the ground toward a point. */
  function scurry(dt, x, z, sp) { const dx = x - rat.pos.x, dz = z - rat.pos.z, d = Math.hypot(dx, dz), v = Math.min(sp, d * 5); if (d > 0.03) { rat.pos.x += dx / d * v * dt; rat.pos.z += dz / d * v * dt; rat.yaw = dampAngle(rat.yaw, Math.atan2(dx, dz), 12, dt); } const g = ph.groundAt(rat.pos.x, rat.pos.z, rat.pos.y + 0.3, 0.4); rat.pos.y = damp(rat.pos.y, g.y, 20, dt); rat.st.speed = d > 0.03 ? v : 0; R.group.quaternion.setFromEuler(e.set(0, rat.yaw, 0)); return d; }
  function updateRat(dt, ride) {
    const S = rat.st, d = Math.hypot(P.pos.x - rat.pos.x, P.pos.z - rat.pos.z); rat.t += dt; rat.squeak = Math.max(0, rat.squeak - dt * 2.2); S.squeak = rat.squeak > 0 ? Math.abs(Math.sin(rat.squeak * 12)) : 0; S.wind = 0; S.sit = 0; S.speed = 0; S.work = 0; S.lookYaw = undefined; S.cling = 0; R.group.visible = true;
    if (rat.state === 'stuck') { R.group.visible = d < 45; if (d > 60) return; const Cb = camp.crateBody; if (d < 26 && (rat.knock -= dt) < 0) { rat.knock = 1.6 + Math.random() * 2; squeak(0.45, 1.7 + Math.random() * 0.4); if (d < 18) { Cb.wakeUp(); Cb.angularVelocity.x += (Math.random() - 0.5) * 0.9; Cb.angularVelocity.z += (Math.random() - 0.5) * 0.9; Cb.velocity.y += 0.35; sound('hit_wood0', rat.pos, { gain: 0.18, rate: 1.5, ref: 6 }); } } S.sit = 0.5; S.work = 1;
      if (camp.crateMoved()) { rat.state = 'free'; rat.t = 0; squeak(0.6, 2.1); save.rat = true; save.write(); ev.emit('friend', { id: 'rat', pos: rat.pos.clone() }); } return; }
    if (rat.state === 'free') { // a shake, a lap of honour round Coral, then up on her back
      if (rat.t < 1.0) { S.sit = 1; S.lookYaw = Math.sin(rat.t * 40) * 0.5 * (1 - rat.t); scurry(dt, rat.pos.x, rat.pos.z, 0); S.speed = 0; return; } if (rat.t < 5.2) { const an = rat.t * 3.4; scurry(dt, P.pos.x + Math.cos(an) * 1.25, P.pos.z + Math.sin(an) * 1.25, 4.6); if (Math.random() < dt * 1.2) squeak(0.3, 2.2); return; } if (scurry(dt, P.pos.x - Math.sin(P.yaw) * 0.4, P.pos.z - Math.cos(P.yaw) * 0.4, 5.5) < 0.5 || rat.t > 9) { rat.state = 'ride'; hop = 0; from.copy(rat.pos); squeak(0.4); } return; }
    if (rat.state === 'film') return;
    if (ride) { b.copy(plane.spots.dash).applyMatrix4(plane.group.matrixWorld); plane.group.getWorldQuaternion(q); S.wind = clamp(ride.speed / 16); S.sit = ride.speed < 3 ? 0.7 : 0.15; S.cling = S.wind; S.lookYaw = clamp(-ride.bank * 0.7, -0.8, 0.8); if (hop < 1) hop = Math.min(1, hop + dt * 2); rat.pos.lerpVectors(from, b, hop < 1 ? smoothstep(0, 1, hop) : 1); if (hop >= 1) rat.pos.copy(b); else rat.pos.y += Math.sin(hop * Math.PI) * 0.5; from.copy(hop < 1 ? from : rat.pos); R.group.quaternion.slerp(q, hop < 1 ? 0.2 : 1); rat.was = 'plane'; return; }
    if (rat.was === 'plane') { rat.was = ''; hop = 0; from.copy(rat.pos); }
    back('chest', 0, 0.142, -0.1, b, q); const v = P.vel.length(); S.wind = clamp((v - 5) / 9) * 0.6; S.cling = clamp((v - 2) / 5) + (P.mode !== 'ground' ? 0.7 : 0); S.sit = v < 0.3 && P.mode === 'ground' ? smoothstep(0.7, 0.9, Math.sin(rat.t * 0.35)) : 0;
    // his nose for fuel: he sits up, points and squeaks when a can is near
    rat.sniff -= dt; if (rat.can && (!rat.can.on || !rat.can.object.visible)) rat.can = null; if (rat.sniff < 0) { rat.sniff = 2.6; rat.can = null; let bd = 46; if (P.mode === 'ground' && !save.full?.()) for (const k of camp.cans) { if (!k.on || k.held) continue; const q2 = k.object.position.distanceTo(P.pos); if (q2 < bd && q2 > 2) { bd = q2; rat.can = k; } } if (rat.can && v < 6) squeak(0.28, 2.0); } if (rat.can && v < 6) { const y = wrapAngle(Math.atan2(rat.can.object.position.x - rat.pos.x, rat.can.object.position.z - rat.pos.z) - P.yaw); S.sit = 1; S.lookYaw = clamp(y, -1.1, 1.1); q.multiply(q2t.setFromAxisAngle(c.set(0, 1, 0), clamp(y, -2.6, 2.6) * 0.6)); }
    if (hop < 1) { hop = Math.min(1, hop + dt * 2.4); const k = smoothstep(0, 1, hop); rat.pos.lerpVectors(from, b, k); rat.pos.y += Math.sin(k * Math.PI) * 0.35; R.group.quaternion.slerp(q, k); } else { rat.pos.copy(b); R.group.quaternion.slerp(q, 1 - Math.exp(-16 * dt)); }
  }
  if (save.rat) hop = 1;
  ev.on('roar', () => { if (bird.state === 'wait' && bird.pos.distanceTo(P.pos) < 40) { bird.state = 'flee'; bird.t = 0; } });
  ctx.friends = [bird, rat];
  return { bird, rat, sing, squeak, back, hopFrom() { hop = 0; from.copy(rat.pos); }, update(dt, ride) { updateBird(dt, ride); updateRat(dt, ride); B.pose(dt, bird.st); R.pose(dt, rat.st); } };
}
