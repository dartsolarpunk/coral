// The player: a two metre panther as a kinematic body with weight. Modes: ground, air, climb (trunks, boulders, steep limbs), swim,
// hang (forepaws hooked on a limb, rim or ledge: swings, shimmies, pulls itself up; game/grip.js holds that part).
// It never reads the DOM. HUD, keyboard, gamepad and the walkthrough bot all fill the same input object:
//   {mx, my (stick, right/up, -1..1, length may pass 1), sprint, walk (never faster than a walk), sneak (low and slow), jump (held), jumpTaps (counts presses, optional), roar, dive (held)}
import * as THREE from 'three';
import { GROUP } from '../core/physics.js';
import { createGrip } from './grip.js';
import { createBeams } from './beams.js';
import { createLeapUp } from './leapup.js';
import { slim } from '../world/limbs.js';
import { clamp, lerp, damp, smoothstep, wrapAngle, dampAngle } from '../core/util.js';
import { createRockClimb } from './rockclimb.js';

/** Everything you may want to tune for feel. */
export const FEEL = {
  walk: 1.4, stroll: 1.75, sneak: 1.05, trot: 3, run: 7.5, sprint: 10, mass: 60, swim: 2.3, swimFast: 3.4,
  dive: 2.8, diveFast: 4.8, rise: 2.3, sink: 2.2, floorWalk: 1.7, // under water, m/s
  leap: 12, leapUp: 7.9, leap2: 13.5, leap2Up: 8.2, tapGap: 0.36, holdFor: 2, // double tap = long jump; hold 2 s = double long jump
  gUp: 19, gDown: 27, gCut: 46, jump: 7.8, coyote: 0.12, buffer: 0.15, airAccel: 6,
  latch: 0.12, climbUp: 2.0, climbFast: 3.1, climbDown: 2.4, climbSide: 1.5, slope: 0.695 /* cos 46deg */, vaultMax: 0.95,
  reach: 1.4, reachStick: 1.75, tooFast: 15.5, hangL: 0.97, hangG: 17, pullAfter: 0.6, pullTime: 0.78, wobble: 0.34, aimDeg: 20, aimAcc: 9, hopUp: 0.46 /* s, pull up after a leap at an edge */, // catching branches and helping leaps (grip.js)
  turn: [[0, 8], [1.4, 6.4], [3, 4.8], [7.5, 3.5], [10, 2.7]], // speed -> max rad/s
};
const UP = new THREE.Vector3(0, 1, 0), V = () => new THREE.Vector3();
const FRONT = 0.36, HIND = 0.46;    // paw lines ahead of / behind the origin
const BODY = [[V().set(0, 0.52, 0.3), 0.24], [V().set(0, 0.5, -0.02), 0.22], [V().set(0, 0.52, -0.36), 0.24], [V().set(0, 0.7, 0.8), 0.16]];
const curveAt = (t, x) => { for (let i = 1; i < t.length; i++) if (x <= t[i][0]) return lerp(t[i - 1][1], t[i][1], (x - t[i - 1][0]) / (t[i][0] - t[i - 1][0])); return t[t.length - 1][1]; };

export async function createController(ctx, animator = null) {
  const ph = ctx.physics, L = ctx.layout, P = ctx.player, C = ph.CANNON, F = FEEL, ev = ctx.events, rock = createRockClimb(ctx), beams = createBeams(ctx);
  const own = new THREE.Object3D();
  const pos = V().set(L.SPAWN.x, L.height(L.SPAWN.x, L.SPAWN.z), L.SPAWN.z), vel = V(), quat = new THREE.Quaternion(), qT = new THREE.Quaternion();
  let mode = 'ground', yaw = L.SPAWN.yaw, yawRate = 0, pitch = 0, roll = 0, lean = 0, coyote = 0, buffer = 0, jumping = false, jumpHeld = false, latchT = 0, stallT = 0, skidT = 0, lockT = 0, airT = 0, landing = 0, crouch = 0, topT = 0, wasIn = false, needRelease = false;
  let noLatch = null, noLatchT = 0, support = null; const supportPos = V(); let ride = null, faceT = 0, faceYaw = 0;
  /** What the animator sees (PLAN.md), plus a few extras: skid, push, sliding, lean. slopePitch > 0 = nose up. */
  const state = { mode, speed: 0, turn: 0, slopePitch: 0, slopeRoll: 0, vy: 0, crouch: 0, landing: 0, climbV: 0, climbSide: 0, trunkR: 0.4, lookYaw: 0, lookPitch: 0, waterDepth: 0, idleTime: 0, pos: P.pos, yaw, skid: 0, push: 0, sliding: 0, lean: 0, dive: 0 /* 0 surface .. 1 under water */, under: false, floor: false, depth: 0, updown: 0, rock: false, steep: 0, grip: 0, surf: rock, surfaceNormal: V().set(0, 1, 0), climbing: null, wobble: 0, wobbleSide: 1, track: 1, room: [1, 1, 1, 1], // room = how far each paw may reach sideways on the bark before it meets a branch
    /** k 0..1 how much it hangs, swing/side = body offset from straight down (toward the limb / to its left), rate m/s, pull 0..1, paws = world grips, feet = where the four paws will stand */
    hang: { k: 0, swing: 0, side: 0, rate: 0, pull: 0, shimmy: 0, r: 0.1, paws: [V(), V()], feet: [V(), V(), V(), V()], ax: V(), t: 0 }, reach: { k: 0, p: V() } };
  // scratch
  const a = V(), b = V(), c = V(), d = V(), fwd = V(), want = V(), wantDir = V(), n0 = V(), R = V(), T = V(), X = V(), m4 = new THREE.Matrix4(), q1 = new THREE.Quaternion();
  const gC = { y: 0, n: V(), s: null }, gF = { y: 0, n: V(), s: null }, gH = { y: 0, n: V(), s: null }, gE = { y: 0, n: V(), s: null }, ray = { t: 0, point: V(), s: null };
  let mag = 0, mag0 = 0, camYaw = yaw; // mag0 = the stick as pushed, mag = what the footing allows

  // ---- pose blending: on a change of mode the shown pose glides from the old one to the new one along a small arc
  const blend = { t: 1, dur: 0, arc: 0, p: V(), q: new THREE.Quaternion() }; const shown = P.pos, shownQ = new THREE.Quaternion(); shown.copy(pos);
  const startBlend = (dur, arc = 0) => { blend.t = 0; blend.dur = dur; blend.arc = arc; blend.p.copy(shown).sub(grip.aside); blend.q.copy(shownQ); };

  // ---- kinematic spheres so the panther shoves loose bodies in the cannon world
  const kin = [...BODY.map(([o, r]) => [o, r]), ...[[0.11, FRONT + 0.02], [-0.11, FRONT + 0.02], [0.106, -HIND], [-0.106, -HIND]].map(([x, z]) => [V().set(x, 0.12, z), 0.1])].map(([o, r]) => { const k = new C.Body({ mass: 0, type: C.Body.KINEMATIC, collisionFilterGroup: GROUP.PANTHER, collisionFilterMask: GROUP.WORLD }); k.addShape(new C.Sphere(r)); k.allowSleep = false; k.tag = 'panther'; k.position.set(pos.x + o.x, pos.y + o.y, pos.z + o.z); ph.world.addBody(k); return { o, k }; });
  const syncKinematic = (dt) => { for (const { o, k } of kin) { a.copy(o).applyQuaternion(shownQ).add(shown); const dx = a.x - k.position.x, dy = a.y - k.position.y, dz = a.z - k.position.z; if (dx * dx + dy * dy + dz * dz > 4) { k.position.set(a.x, a.y, a.z); k.velocity.setZero(); } else { const i = 1 / Math.max(dt, 1 / 120); k.velocity.set(clamp(dx * i, -14, 14), clamp(dy * i, -14, 14), clamp(dz * i, -14, 14)); } } };

  // ---- weight and pushes on loose bodies (seesaw, plate, crates, logs)
  const loaded = [];
  const clearLoads = () => { for (const l of loaded) { l.f.set(0, 0, 0); l.w = 0; l.at.set(0, 0, 0); l.body.load = null; } };
  const loadOf = (body) => { let l = body._load; if (!l) { l = body._load = { f: new C.Vec3(), at: new C.Vec3(), w: 0, body }; loaded.push(l); } body.load = l; return l; };
  function addForce(body, x, y, z, px, py, pz) { const l = loadOf(body), w = Math.abs(x) + Math.abs(y) + Math.abs(z) || 1e-3; const k = w / (l.w + w); l.f.x += x; l.f.y += y; l.f.z += z; l.at.x = lerp(l.at.x, px - body.position.x, k); l.at.y = lerp(l.at.y, py - body.position.y, k); l.at.z = lerp(l.at.z, pz - body.position.z, k); l.w += w; if (body.sleepState !== 0) body.wakeUp(); }
  const cv1 = new C.Vec3(), cv2 = new C.Vec3();
  const bodyVelAt = (body, x, y, z, out) => { cv1.set(x - body.position.x, y - body.position.y, z - body.position.z); body.angularVelocity.cross(cv1, cv2); return out.set(body.velocity.x + cv2.x, body.velocity.y + cv2.y, body.velocity.z + cv2.z); };
  const kick = (s, x, y, z, ix, iy, iz) => { if (!s?.dyn) return; const B = s.dyn; B.wakeUp(); cv1.set(ix, iy, iz); cv2.set(x - B.position.x, y - B.position.y, z - B.position.z); B.applyImpulse(cv1, cv2); };

  const setMode = (m) => { if (mode === m) return; const was = mode; mode = m; if (was === 'climb') { climb = null; ev.emit('climbEnd'); } if (m !== 'ground') { support = null; walk.l = null; } if (m !== 'air') { leap = 0; up2.end(); grip.landed(); } if (m !== 'ground') { beamT = 0; beamAt = null; meant = false; } if (was === 'hang') grip.end(); if (m !== 'swim') under = onFloor = false; };
  // Jump gestures. A press always jumps at once. A second press right after it stretches that same jump into a long one; holding for 2 s charges a double long jump.
  let jumpY = 0, leap = 0, taps = 0, sincePress = 9, held = 0;
  function longJump(n) {
    if (n === 1) { const q = up2.ask(2, mode === 'air' ? jumpY : pos.y); if (q) return leapTo(q, 2); }
    if (mode === 'ground') doJump(); if (mode !== 'air') return; const go = mag > 0.2 ? wantDir : fwd.set(Math.sin(yaw), 0, Math.cos(yaw)), sp = Math.max(F.leap, vel.x * go.x + vel.z * go.z + 1.5); const gx = go.x, gz = go.z;
    yaw = Math.atan2(gx, gz); vel.x = gx * sp; vel.z = gz * sp; vel.y = Math.max(vel.y, F.leapUp); grip.aim(n === 2 ? 2 : 1); if (n === 1 && pos.y - ph.groundY(pos.x, pos.z) > 1.2) grip.measure(); jumping = true; buffer = 0; coyote = 0; leap = n; ev.emit('leap', { pos: shown, stage: 1, of: n });
  }

  // =============================================================== ground
  const wall = { s: null, n: V(), depth: 0, dyn: false };
  /** Push the four body spheres out of the statics, sideways only. Fills `wall` with the hit that opposes the stick most. */
  function collide(h) {
    wall.s = null; let best = 0.2, wx = 0, wz = 0, wl = 0; state.push = damp(state.push, 0, 8, h);
    for (let i = 0; i < 4; i++) {
      const [o, r] = BODY[i]; a.copy(o).applyQuaternion(quat).add(pos); const hits = ph.resolveSphere(a, r, solidFilter);
      for (const q of hits) {
        const n = q.n, wood = q.s.tag === 'limb' || q.s.tag === 'perch', belly = wood && mode !== 'air' && n.y > 0.6 && q.depth > 0.02 && o.y - n.y * (r - q.depth) > 0.32; if (n.y > 0.6 && mode !== 'air' && !belly) continue; let nh = Math.hypot(n.x, n.z);
        if (mode === 'air' && wood) { bonk(q, i, h); continue; }
        if (belly || (wood && n.y < -0.55 && q.depth > 0.015)) { n.x -= fwd.x * 0.9; n.z -= fwd.z * 0.9; nh = Math.hypot(n.x, n.z); } // a branch across the brow or the belly stops the cat, it does not slide through
        if (nh < 0.35) { if (n.y < 0 && vel.y > 0) vel.y = 0; if (n.y > 0 && mode === 'air' && i < 3) pos.y += Math.min(q.depth, 0.1); continue; }
        const nx = n.x / nh, nz = n.z / nh, dep = Math.min(q.depth / nh, 0.35), into = -(wantDir.x * nx + wantDir.z * nz) * Math.min(mag, 1);
        let vb = 0;
        if (q.s.dyn) {
          const B = q.s.dyn; vb = B.velocity.x * nx + B.velocity.z * nz; const vWant = Math.max(0, -(want.x * nx + want.z * nz)), e = vWant + vb, f = e > 0 ? clamp((e * 9 + 4.5) * B.mass, 0, 760) : 0;
          if (f > 0) addForce(B, -nx * f, 0, -nz * f, B.position.x - nx * 0.05, B.position.y + 0.04, B.position.z - nz * 0.05);
          if (vb > 2.2) { vel.x += nx * vb * 0.6; vel.z += nz * vb * 0.6; ev.emit('impact', { pos: a.clone(), strength: vb, tag: 'panther' }); }
          state.push = 1;
        }
        if (wood) { wx += nx * dep; wz += nz * dep; wl += dep; }
        pos.x += nx * dep; pos.z += nz * dep; const vn = vel.x * nx + vel.z * nz; const lim = Math.min(0, vb < 0 ? vb * 0.98 : 0);
        if (vn < lim) { const hitV = -(vn - lim); vel.x -= nx * (vn - lim); vel.z -= nz * (vn - lim); if (hitV > 4.5) { ev.emit('impact', { pos: a.clone(), strength: hitV, tag: 'panther' }); if (q.s.tag === 'tree' && q.s.climbable) shakeTree(q.s.ref, -nx, -nz, hitV * 0.1); } }
        if (into > best) { best = into; wall.s = q.s; wall.n.set(nx, 0, nz); wall.dyn = !!q.s.dyn; }
      }
    }
    if (wl > 0.008 && Math.hypot(wx, wz) < wl * 0.6) { vel.x *= 0.35; vel.z *= 0.35; } // wedged between branches: leaning on the stick must not rattle her
  }
  const notCrown = (s) => s.tag !== 'limb' && s.tag !== 'perch'; // teleport without a height means the ground, not the branch above it
  const notSlip = (s) => s.ref !== grip.slipping;
  /** Up onto something: leapup.js has picked the landing. */
  function leapTo(q, taps) { const base = mode === 'air' ? jumpY : pos.y; if (mode === 'ground') doJump(); up2.go(q, base); jumping = true; buffer = 0; coyote = 0; leap = 0; if (taps > 1) ev.emit('leap', { pos: shown, stage: 1, of: 1 }); }
  const solidFilter = (s) => (s !== support || s.type === 'field') && !(up2.on && s === up2.T.s && up2.T.k && up2.T.time < 0.16) /* right above her: she slips round it as she goes up */ && !(walk.l && s.ref === walk.l); // a stack is one solid: its ledge carries her while its wall still stops her
  /** In the air a branch is a round bar: full 3D push, a soft bonk, and the cat slides off it. */
  function bonk(q, i, h) {
    const n = q.n; pos.addScaledVector(n, Math.min(q.depth, 0.3)); const vn = vel.x * n.x + vel.y * n.y + vel.z * n.z; if (vn >= 0) return; vel.addScaledVector(n, -vn * 1.12); const f = Math.exp(-1.2 * h); vel.x *= f; vel.z *= f;
    if (-vn > 2.5) { const t = q.s.ref?.tree || q.s.ref; ev.emit('impact', { pos: a.clone(), strength: Math.min(6, -vn * 0.7), tag: 'panther' }); shakeTree(t, -n.x, -n.z, -vn * 0.05); if (i === 3) state.landing = Math.max(state.landing, 0.3); }
  }
  function shakeTree(ref, dx, dz, strength) { if (!ref || !Number.isFinite(ref.x) || !Number.isFinite(ref.z)) return; /* only what stands somewhere can sway: not the bridge, not a stone */ strength = clamp(strength, 0.05, 1.5); ev.emit('treeShake', { tree: ref, dir: V().set(dx, 0, dz), strength }); }

  const anchor = (s) => { const k = s && (s.c || s.a); if (k) supportPos.copy(k); };
  // ---- walking on branches. walk = {limb under the paws, t along it, that axis point last frame}
  const walk = { l: null, t: 0, p: V(), d: V(), r: 0 }; const isBranch = (s) => !!s && s.type === 'capsule' && (s.tag === 'limb' || s.tag === 'perch');
  let sideT = 0, tipT = 0, beamT = 0, beamErr = 0, beamAt = null, beamOk = false, beamHeld = false, meant = false, leaveT = 0; // beamT = seconds on this log or beam, beamErr = turn needed to stand along it
  const beamUnder = (s, h) => { const k = (leaveT -= h) > 0 ? null : beams.of(s); if (!k) { beamAt = null; return null; } if (s !== beamAt) { beamAt = s; beamT = 0; beamHeld = meant && mag > 0.3; meant = false; beamOk = beams.alone(s, k, pos); } return beamOk ? k : null; };
  /** At a fork the paws take the branch the stick points along. */
  function pickLimb(s) {
    let l = walk.l && walk.l.tree === s.ref.tree ? walk.l : s.ref, best = -9, pick = l; if (mag < 0.2) return l;
    for (const o of l.tree.limbs) { if (o !== l && o !== s.ref && o.parent !== l && l.parent !== o) continue; if (!o.stand) continue; const t = o.near(pos, true); o.curve(t, a); if (Math.hypot(a.x - pos.x, a.z - pos.z) > (o === l ? 0.6 : 0.3) || Math.abs(a.y - pos.y) > 0.5) continue; o.dirAt(t, b); let al = (b.x * wantDir.x + b.z * wantDir.z) / (Math.hypot(b.x, b.z) + 0.01); if (al < 0 && t < 0.06 && o !== l) continue; al = Math.abs(al) + (o === l ? 0.2 : 0); if (al > best) { best = al; pick = o; } } return pick;
  }
  /** Cats keep to the middle of a branch: the axis pulls the body in and the steep sides do not shed it. Pushing hard sideways or past the thin end
   *  makes it teeter (state.wobble) and then slip. Returns the thickness under the paws, 0 when it is not balancing. */
  function balance(s, h, beam) {
    let ux, uz, ox, oz, r, out = 0, end = 9; beamErr = 0;
    if (s.tag === 'limb') { const l = pickLimb(s); walk.l = l; walk.t = l.near(pos, true); l.curve(walk.t, walk.p); l.dirAt(walk.t, walk.d); r = walk.r = l.radiusAt(walk.t); const q = Math.hypot(walk.d.x, walk.d.z); if (q < 0.45) return 0; ux = walk.d.x / q; uz = walk.d.z / q; ox = walk.p.x - pos.x; oz = walk.p.z - pos.z; }
    else { const q = beam || s; a.subVectors(q.b, q.a); const l2 = a.x * a.x + a.z * a.z; if (l2 < 0.04) return 0; const t = clamp(((pos.x - q.a.x) * a.x + (pos.z - q.a.z) * a.z) / l2), l = Math.sqrt(l2); ox = q.a.x + a.x * t - pos.x; oz = q.a.z + a.z * t - pos.z; ux = a.x / l; uz = a.z / l; r = beam ? beam.half : lerp(s.r, s.r2, t); walk.l = null;
      if (beam) { beamT += h; const al = fwd.x * ux + fwd.z * uz, sg = al >= 0 ? 1 : -1; beamErr = wrapAngle(Math.atan2(ux * sg, uz * sg) - yaw); if (mag > 0.1) { const w = wantDir.x * ux + wantDir.z * uz; if (Math.abs(w) > 0.35) end = (w > 0 ? 1 - t : t) * l; } } }
    const along = wantDir.x * ux + wantDir.z * uz, sx = wantDir.x - ux * along, sz = wantDir.z - uz * along, side = Math.hypot(sx, sz) * mag, high = pos.y - ph.groundY(pos.x, pos.z) > 1.5, lim = high ? F.wobble : 0.3;
    if (beam) { if (mag < 0.3 || beamT > 1) beamHeld = false; if (beamHeld) sideT = 0; } // the push that brought her up here does not carry her off the other side
    sideT = mag > 0.85 && side > 0.8 && !(beam && beamHeld) ? sideT + h : Math.max(0, sideT - 2.5 * h); if (sideT > lim) { sideT = 0; if (beam) { /* off a log or beam in one hop */ leaveT = 0.45; const q = 1 / (side + 1e-3) * mag; vel.set(sx * q * 2.8, 2.6, sz * q * 2.8); setMode('air'); grip.hop(); jumping = false; coyote = 0.1; airT = 0; pos.y += 0.02; return -1; } if (high) { slip(sx / (side + 1e-3) * mag, sz / (side + 1e-3) * mag); return -1; } return 0; }
    // too thin or too steep further out: the first push only makes it feel its way, a hard one takes it over the end
    if (walk.l) { const st = walk.l.stand, q = walk.l.len, sg = along > 0 ? 1 : -1; const over = st ? (sg > 0 ? walk.t - st[1] : st[0] - walk.t) * q : 1; if (over > -0.05 && mag > 0.1 && Math.abs(along) > 0.35 && (sg > 0 || (st && st[0] > 0.02))) { out = sg; tipT = mag > 0.8 ? tipT + h : Math.max(0, tipT - h); if (tipT > lim * 1.35 && high) { tipT = 0; const q = state.wobbleSide * (fwd.x * ux + fwd.z * uz >= 0 ? 1 : -1); slip(uz * q + ux * sg * 0.35, -ux * q + uz * sg * 0.35); return -1; } } else tipT = Math.max(0, tipT - 2 * h); }
    if (end < 0.22) { const w = wantDir.x * ux + wantDir.z * uz > 0 ? 0.45 : -0.45; ph.groundAt(pos.x + ux * w, pos.z + uz * w, pos.y, 0.4, gE, (q) => q !== s); if (gE.y > pos.y - 0.45) end = 9; } // the next piece of the same trunk, or a step down
    if (end < 0.22) { tipT = mag > 0.85 ? tipT + h : Math.max(0, tipT - 2 * h); if (tipT < 0.45) { mag = 0; if (high) out = 1; } } else if (end < 9) { tipT = 0; mag = Math.min(mag, 0.25 + end * 0.55); } // the end of a log: she stops there, a long push takes her over it
    if (beam && beamT < 0.4) state.wobbleT = Math.max(state.wobbleT || 0, 0.7 * (1 - beamT / 0.4)); // just landed: tail and hips find the balance
    const w = high ? Math.max(sideT / lim, tipT / (lim * 1.35), out ? 0.3 : 0) : 0; if (w > 0) { state.wobbleT = Math.max(state.wobbleT || 0, w); state.wobbleSide = sideT > tipT ? (sx * fwd.z - sz * fwd.x > 0 ? 1 : -1) : state.wobbleSide; }
    const lean = sideT / lim * r * 0.5 / (side + 1e-3); ox += sx * mag * lean; oz += sz * mag * lean; const k = 1 - Math.exp(-(beam && beamT < 0.5 ? 13 : 8) * h); pos.x += ox * k; pos.z += oz * k;
    const va = vel.x * ux + vel.z * uz, d2 = Math.exp(-10 * h); vel.x = ux * va + (vel.x - ux * va) * d2; vel.z = uz * va + (vel.z - uz * va) * d2;
    if (mag > 0.05 && Math.abs(along) > 0.35) { const sg = along > 0 ? 1 : -1; wantDir.set(ux * sg, 0, uz * sg); if (out === sg) mag = 0; } else if (mag > 0.05) { mag = Math.min(mag, 0.2); const sg = fwd.x * ux + fwd.z * uz >= 0 ? 1 : -1; wantDir.multiplyScalar(0.4); wantDir.x += ux * sg * 0.9; wantDir.z += uz * sg * 0.9; wantDir.normalize(); /* it leans out over the edge, the feet stay on the branch */ } return r;
  }
  /** Loses its footing: over it goes, and grip.js looks for something to hold on to at once. */
  function slip(dx, dz) { const l = walk.l, l2 = Math.hypot(dx, dz) || 1; vel.set(dx / l2 * 1.9, -0.4, dz / l2 * 1.9); ev.emit('slip', { pos: pos.clone(), tree: l?.tree || null }); setMode('air'); jumping = false; coyote = 0.1; airT = 0; grip.slipped(l); }
  /** The branch it balances on, taken from its axis: a thin, swaying limb must not be lost between two frames. */
  function footOn(l) { const t = l.near(pos, true); l.curve(t, a); const r = l.radiusAt(t), off = Math.hypot(a.x - pos.x, a.z - pos.z); if (off > r + 0.14 || t >= 0.999) return; const e = Math.min(off, r * 0.8), y = a.y + Math.sqrt(r * r - e * e); if (y < gC.y || Math.abs(y - pos.y) > 0.45) return; gC.y = y; gC.s = l.caps[Math.min(l.caps.length, l._seg(t)) - 1]; gC.n.set((pos.x - a.x) / r * 0.5, 1, (pos.z - a.z) / r * 0.5).normalize(); }
  function sampleGround(step = 0.45) {
    fwd.set(Math.sin(yaw), 0, Math.cos(yaw)); const sp = Math.sin(pitch);
    ph.groundAt(pos.x, pos.z, pos.y, step, gC); grip.stoodOn(gC.s); if (walk.l) footOn(walk.l);
    ph.groundAt(pos.x + fwd.x * FRONT, pos.z + fwd.z * FRONT, pos.y + Math.max(0, sp * FRONT), step, gF); ph.groundAt(pos.x - fwd.x * HIND, pos.z - fwd.z * HIND, pos.y + Math.max(0, -sp * HIND), step, gH);
    if (walk.l && gC.s?.ref === walk.l) { const l = walk.l, t = l.near(pos, true), al = l.dirAt(t, a).x * fwd.x + a.z * fwd.z; if (Math.abs(al) > 0.5) for (const [g, o] of [[gF, FRONT], [gH, -HIND]]) { const u = t + o * Math.sign(al) / l.len; if (u < 0 || u > 1) continue; const y = l.curve(u, a).y + l.radiusAt(u); if (y > g.y && y < pos.y + 0.6) { g.y = y; g.s = gC.s; } } } // on a bent limb the paws follow the wood
  }
  function doJump(boost = 1) {
    jumpY = pos.y;    const sp = Math.hypot(vel.x, vel.z); const dynS = support; vel.y = F.jump * boost * (1 + 0.05 * clamp(sp / F.sprint)); if (sp > 1) { vel.x += fwd.x * 0.5; vel.z += fwd.z * 0.5; }
    if (dynS?.dyn) kick(dynS, pos.x, pos.y, pos.z, 0, -F.mass * 2, 0); const from = walk.l || dynS?.ref; if (from?.push && !dynS.dyn) shakeTree(from.tree || from, -vel.x * 0.1, -vel.z * 0.1, 0.35); setMode('air'); jumping = true; airT = 0; coyote = 0; buffer = 0; grip.left(from); support = null; pos.y += 0.02; ev.emit('jump', { pos: shown }); grip.aim(0);
  }
  function groundStep(h, input) {
    const sp0 = Math.hypot(vel.x, vel.z); sampleGround();
    // two paw lines carry the body; a paw over an edge just hangs
    let fy = gF.y, hy = gH.y; if (fy < gC.y - 0.7) fy = gC.y - 0.16; if (hy < gC.y - 0.7) hy = gC.y - 0.16; if (gC.y < fy - 0.6 && gC.y < hy - 0.6) gC.y = Math.min(fy, hy);
    const y = Math.max(lerp(hy, fy, HIND / (FRONT + HIND)), gC.y - 0.08), snap = 0.3 + sp0 * h * 1.3;
    if (y < pos.y - snap) { const l = walk.l; if (l && pos.y - ph.groundY(pos.x, pos.z) > 1.5 && sp0 < 5) return slip(pos.x - walk.p.x, pos.z - walk.p.z); setMode('air'); grip.slipped(l); coyote = F.coyote; airT = 0; jumping = false; vel.y = Math.min(0, vel.y); return airStep(h, input); }
    // ride on what we stand on
    const s = gC.s; if (!isBranch(s) || s.tag === 'perch') walk.l = null; if (s && (s === support || walk.l)) { if (s.dyn) { bodyVelAt(s.dyn, pos.x, pos.y, pos.z, b); pos.x += b.x * h; pos.z += b.z * h; } else if (walk.l) { walk.l.curve(walk.t, a); pos.x += clamp(a.x - walk.p.x, -0.2, 0.2); pos.z += clamp(a.z - walk.p.z, -0.2, 0.2); } else { const k = s.c || s.a; pos.x += clamp(k.x - supportPos.x, -0.2, 0.2); pos.z += clamp(k.z - supportPos.z, -0.2, 0.2); } } support = s; anchor(s);
    const W = F.mass * 9.81 / 2; if (gF.s?.dyn) addForce(gF.s.dyn, 0, -W, 0, pos.x + fwd.x * FRONT, gF.y, pos.z + fwd.z * FRONT); if (gH.s?.dyn) addForce(gH.s.dyn, 0, -W, 0, pos.x - fwd.x * HIND, gH.y, pos.z - fwd.z * HIND);
    const oldY = pos.y; pos.y = Math.abs(y - pos.y) < 0.003 ? y : damp(pos.y, y, y > pos.y ? 26 : 20, h); if (pos.y < y - 0.12) pos.y = y - 0.12;
    vel.y = clamp((pos.y - oldY) / h, -8, 8);

    // speed from the stick, with flat spots at walk and trot so the gaits settle
    const beam = isBranch(s) ? (beamAt = null) : beamUnder(s, h), branch = beam || isBranch(s) ? balance(s, h, beam) : (sideT = tipT = beamErr = 0); if (branch < 0) return; state.track = branch ? clamp(branch * 0.55, 0.03, 1) : 1; const tilt = Math.atan2(fy - hy, FRONT + HIND), wl = ph.waterAt(pos.x, pos.z), depth = Math.max(0, wl - y); state.waterDepth = depth;
    let vt = mag < 0.1 ? 0 : lerp(0.7, F.walk, smoothstep(0.1, 0.24, mag)); vt = lerp(vt, F.trot, smoothstep(0.38, 0.55, mag)); vt = lerp(vt, F.run, smoothstep(0.7, 0.92, mag)); if (input.sprint && mag > 0.3) vt = F.sprint; if (branch) vt = Math.min(vt, lerp(1.5, 7.5, smoothstep(0.09, 0.3, branch)));
    if (input.walk) vt = Math.min(vt, F.stroll); if (input.sneak) { vt = Math.min(vt, F.sneak); latchT = Math.max(0, latchT - h * 0.8); } // Walk and Sneak. Pressed against a trunk she hides behind, she takes her time before she climbs it
    vt *= 1 - 0.38 * clamp(Math.sin(tilt) / 0.7) - 0.4 * clamp((depth - 0.12) / 0.5);
    if (lockT > 0) vt = 0;
    if (P.load > 0) vt *= 1 - 0.4 * P.load; // something heavy in her mouth (game/carry.js)
    if (P.hurt > 0) vt *= 1 - 0.38 * P.hurt; // hurt by a wild animal: slower until it heals (wild/wild.js)
    if (beam && s.dyn) { const B = s.dyn, k = Math.exp(-(vt > 0 ? 2.2 : 5) * h); B.velocity.x *= k; B.velocity.z *= k; B.angularVelocity.scale(k, B.angularVelocity); } // claws in, she takes the swing out of it with her weight
    let vF = vel.x * fwd.x + vel.z * fwd.z, vS = vel.x * fwd.z - vel.z * fwd.x; const err = vt > 0 ? wrapAngle(Math.atan2(wantDir.x, wantDir.z) - yaw) : 0, ae = Math.abs(err);
    // hard reversal: dig in, slide, then whip round
    if (vt > 0 && ae > 1.9 && vF > 4.2 && skidT <= 0) { skidT = 0.34; ev.emit('skid', { pos: shown, strength: clamp(vF / F.sprint) }); }
    skidT = Math.max(0, skidT - h); const skidding = skidT > 0 && vF > 1.2; state.skid = damp(state.skid, skidding ? 1 : 0, 14, h);
    const maxTurn = skidding ? 3.2 : curveAt(F.turn, Math.abs(vF)) * (skidT > 0 ? 1.25 : 1), rateT = beamErr && (vt === 0 || ae > 0.35) && Math.abs(beamErr) > 0.04 ? clamp((vt === 0 ? beamErr : err) * 10, -6.5, 6.5) : lockT > 0 ? 0 : clamp(err * 9, -maxTurn, maxTurn); yawRate = damp(yawRate, rateT, vF > 5 ? 11 : 17, h); yaw = wrapAngle(yaw + yawRate * h); fwd.set(Math.sin(yaw), 0, Math.cos(yaw));
    const vt2 = skidding ? 0 : vt * (ae < 0.35 ? 1 : Math.max(0.12, Math.cos((ae - 0.35) * 1.15)));
    const acc = skidding ? 24 : vt2 > vF ? lerp(13, 6, clamp(vF / F.run)) : vt === 0 ? lerp(9, 15, clamp(vF / F.run)) : 12; vF += clamp(vt2 - vF, -acc * h, acc * h); vS = damp(vS, 0, lerp(18, 6.5, clamp(vF / F.sprint)), h);
    // too steep: terrain ahead stops us, steep ground slides us off
    let slide = 0; const nC = gC.n; if (s?.type === 'field') { a.set(pos.x, gC.y, pos.z); rock.normal(a, nC); } const steep = nC.y < F.slope && !branch;
    if (!gF.s && fy - gC.y > FRONT * 1.2 && vF > 0) vF = Math.min(vF, 0.2);
    vel.x = fwd.x * vF + fwd.z * vS; vel.z = fwd.z * vF - fwd.x * vS;
    if (steep) {
      const nh = Math.hypot(nC.x, nC.z) || 1, ux = nC.x / nh, uz = nC.z / nh, up = -(wantDir.x * ux + wantDir.z * uz) * mag; slide = 1;
      if (s?.climbable && up > 0.3 && noLatch !== s.ref && (s.tag !== 'limb' || grip.steep(s))) return startClimb(s, 0);
      if (up < -0.35 && !input.sprint && (mag < 0.9 || input.walk) && sp0 < 3.6 && (!s || s.climbable) && backDown(h)) return;
      const vd = vel.x * ux + vel.z * uz, target = lerp(2.2, 7, clamp((F.slope - nC.y) / 0.35)); const nv = damp(vd, target, 5, h); vel.x += ux * (nv - vd); vel.z += uz * (nv - vd);
    }
    state.sliding = damp(state.sliding, slide, 10, h);
    // careful cat: at a stroll it will not step off a high perch
    if (s && !s.dyn && !branch && !steep && mag > 0 && !input.sprint && vF < 3.4 && pos.y > ph.groundY(pos.x, pos.z) + 1.6) { const l = Math.hypot(vel.x, vel.z) || 1; ph.groundAt(pos.x + vel.x / l * 0.42, pos.z + vel.z / l * 0.42, pos.y, 0.45, gF); if (gF.y < pos.y - 1.3) { vel.x *= 0.02; vel.z *= 0.02; state.edge = 1; if (s.climbable && s.tag === 'rock' && backDown(h)) return; } else state.edge = 0; } else state.edge = 0;
    pos.x += vel.x * h; pos.z += vel.z * h; const wantIn = mag > 0.3; collide(h);
    yawRate = clamp(yawRate, -9, 9); pitch = dampAngle(pitch, clamp(tilt, -0.95, 0.95), 13, h);
    // side slope from the surface normal
    const nr = nC.x * fwd.z - nC.z * fwd.x; roll = dampAngle(roll, branch ? 0 : clamp(Math.asin(clamp(nr, -1, 1)) * -1, -0.5, 0.5), 9, h);

    if (buffer > 0 && lockT <= 0 && !(steep && slide && nC.y < 0.5)) { const q = depth < 0.35 ? up2.ask(1, pos.y) : null; return q ? leapTo(q, 1) : doJump(depth > 0.35 ? 0.8 : 1); }
    if (depth > 0.6) { setMode('swim'); startBlend(0.2); if (sp0 > 2) splash(sp0 / 12); return; }

    // steep ground ahead: size it up, then climb it
    if (wantIn && lockT <= 0 && !wall.s && (!s || s.tag === 'rock') && noLatch !== rock.cliff.ref && rock.wall(pos, wantDir, 0.45 + sp0 * 0.05)) { latchT += h * (sp0 > 3 ? 4 : 1); if (latchT > (rock.seen > 0.5 ? F.latch : rock.GRIP.look)) return startClimb(rock.cliff, sp0); return; }
    // walk or run into a tree or boulder and keep holding: climb. Low things: hop over them.
    if (wantIn && wall.s && wall.n.dot(fwd) < -0.3) {
      const s2 = wall.s, bar = s2.tag === 'limb' && !grip.steep(s2), top = (bar ? grip.topOver(s2, pos) : s2.bb.max.y) - pos.y; if (bar && top > F.vaultMax + 0.2) { latchT += h; if (latchT > 0.25 && top < 1.9 && grip.reachUp(s2)) return; } else
      if (!bar && s2.climbable && s2.ref !== noLatch && top > F.vaultMax) { if (!headOn(s2, wall.n)) return; latchT += h * (sp0 > 3 && s2.tag !== 'tree' || sp0 > 3 && !slim(s2.ref) ? 4 : 1); if (latchT > (s2.tag === 'rock' && rock.seen < 0.5 ? rock.GRIP.look : F.latch)) return startClimb(s2, sp0); }
      else if (top > 0.25 && top <= F.vaultMax + (s2.climbable ? 0.2 : 0) && !(walk.l && s2.tag === 'tree')) { if (!wall.dyn || sp0 < 0.4) stallT += h; if (stallT > (wall.dyn ? 0.9 : 0.12)) { vel.y = Math.sqrt(2 * F.gUp * (top + 0.22)); let hx = fwd.x, hz = fwd.z; if (walk.l) { const sg = Math.sign(walk.d.x * fwd.x + walk.d.z * fwd.z) || 1, l = Math.hypot(walk.d.x, walk.d.z) || 1; hx = walk.d.x / l * sg; hz = walk.d.z / l * sg; } vel.x = hx * 2.8; vel.z = hz * 2.8; setMode('air'); grip.hop(); jumping = true; jumpHeld = true; airT = 0; stallT = 0; pos.y += 0.02; ev.emit('jump', { pos: shown, vault: true }); return; } }
    } else { latchT = Math.max(0, latchT - h * 0.6); stallT = Math.max(0, stallT - h * 0.6); }
    // a running approach leaps for it before touching
    if (sp0 > 4 && mag > 0.6 && lockT <= 0 && ae < 0.35) { a.set(pos.x, pos.y + 0.6, pos.z); if (ph.raycast(a, fwd, 1.05 + sp0 * 0.15, 0.06, climbFilter, ray) && ray.s && ray.s.bb.max.y - pos.y > 1.3) { ph.sdfNormal(ray.s, ray.point, n0); if (-(n0.x * fwd.x + n0.z * fwd.z) > (ray.s.tag === 'tree' ? 0.5 : 0.72) && headOn(ray.s, n0)) return startClimb(ray.s, sp0); } }
  }
  /** Strolling over a lip with a real drop below: hold still a moment, turn round and climb down backwards. */
  let edgeT = 0; function backDown(h) {
    edgeT += 2 * h; if (edgeT < 0.35 || lockT > 0 || rock.drop(pos, wantDir) < 1.9) return false; const cl = newClimb(null), s = rock.edge(cl, pos, wantDir); if (!s) return false;
    edgeT = 0; cl.s = s; cl.ref = s.ref; enterClimb(cl, 0.62, 0.1); return true;
  }
  /** A slim trunk in the way of a run through the forest is brushed past; it is climbed when the stick points straight at it. */
  const headOn = (s, n) => s.tag !== 'tree' || !slim(s.ref) || -(n.x * wantDir.x + n.z * wantDir.z) > 0.8;
  const climbFilter = (s) => s.climbable && s.ref !== noLatch && (s.tag !== 'limb' || (s.r > 0.07 && grip.steep(s)));

  // =============================================================== air
  function airStep(h, input) {
    airT += h; coyote -= h; if (coyote > 0 && buffer > 0) { fwd.set(Math.sin(yaw), 0, Math.cos(yaw)); return doJump(); }
    if (leap === 2 && vel.y < 0.8) { leap = 1; const l = Math.hypot(vel.x, vel.z) || 1, k = Math.max(F.leap2, l) / l; vel.x *= k; vel.z *= k; vel.y = F.leap2Up; ev.emit('leap', { pos: shown, stage: 2, of: 2 }); ev.emit('jump', { pos: shown }); }
    const lu = up2.steer(h); if (mode !== 'air') return; if (!lu && grip.air(h)) return;
    if (jumping && !jumpHeld && !leap && !lu && vel.y > 0) vel.y -= (F.gCut - F.gUp) * h; vel.y -= (vel.y > 0 ? F.gUp : F.gDown) * h; vel.y = Math.max(vel.y, -32);
    const sp = Math.hypot(vel.x, vel.z); if (lu) yawRate = 0; else if (mag > 0.1) { const cap = Math.max(sp, 3.5); vel.x += wantDir.x * F.airAccel * mag * h; vel.z += wantDir.z * F.airAccel * mag * h; const s2 = Math.hypot(vel.x, vel.z); if (s2 > cap) { vel.x *= cap / s2; vel.z *= cap / s2; } yawRate = damp(yawRate, clamp(wrapAngle(Math.atan2(wantDir.x, wantDir.z) - yaw) * 4, -2.2, 2.2), 8, h); } else yawRate = damp(yawRate, 0, 6, h);
    yaw = wrapAngle(yaw + yawRate * h); fwd.set(Math.sin(yaw), 0, Math.cos(yaw)); pos.addScaledVector(vel, h); collide(h);
    if (!lu) pitch = dampAngle(pitch, clamp(Math.atan2(vel.y, Math.max(sp, 4)) * 0.62, -0.75, 0.6), 8, h); roll = dampAngle(roll, 0, 8, h); state.sliding = damp(state.sliding, 0, 8, h);
    if (!lu && !ctx.jaws?.wanting && mag > 0.3 && wall.s?.climbable && wall.s.ref !== noLatch && (wall.s.tag !== 'limb' || (wall.s.r > 0.07 && grip.steep(wall.s))) && wall.s.bb.max.y - pos.y > 0.7 && headOn(wall.s, wall.n)) return startClimb(wall.s, Math.max(sp, 1), Math.max(0, -vel.y));
    if (!lu && !ctx.jaws?.wanting && mag > 0.3 && noLatch !== rock.cliff.ref && rock.grab(pos, wantDir)) return startClimb(rock.cliff, Math.max(sp, 1));
    const wl = ph.waterAt(pos.x, pos.z), vy = vel.y; ph.groundAt(pos.x, pos.z, pos.y, vy > 0 ? 0.05 : 0.38 - Math.min(0, vy * h), gC, grip.slipping ? notSlip : undefined); state.waterDepth = Math.max(0, wl - gC.y);
    if (pos.y < wl - 0.5 && wl - gC.y > 0.6) { splash(clamp(-vy / 14, 0.15, 1.2)); vel.x *= 0.55; vel.z *= 0.55; vel.y *= 0.45; setMode('swim'); return; }
    if (pos.y < gC.y + 0.01) {
      if (vy > 1.5) { pos.y = gC.y; return; }
      const str = clamp((-vy - 2.5) / 17, 0, 1.2); if (gC.s?.dyn) kick(gC.s, pos.x, gC.y, pos.z, 0, F.mass * Math.max(vy, -12) * 0.6, 0);
      if (gC.n.y < 0.5 && !gC.s) { pos.y = gC.y; vel.x += gC.n.x * 6 * h; vel.z += gC.n.z * 6 * h; }
      const planned = lu && Math.abs(gC.y - up2.T.top) < 0.3; startBlend(0.09); pos.y = gC.y; setMode('ground'); support = gC.s; anchor(support); landing = Math.max(landing, 0.25 + str * 0.9); const k = 1 - 0.45 * smoothstep(0.35, 1, str); vel.x *= k; vel.z *= k; if (str > 0.75) lockT = 0.16; jumping = false; vel.y = 0; if (planned) { meant = true; const go = mag > 0.3 ? clamp((vel.x * wantDir.x + vel.z * wantDir.z) / 6, 0, 0.45) : 0.04; vel.x *= go; vel.z *= go; lockT = Math.max(lockT, 0.1); } // all four paws grip at once
      { const k = isBranch(gC.s) ? gC.s : beams.of(gC.s); if (k) { const q = k, dx = q.b.x - q.a.x, dz = q.b.z - q.a.z, l = Math.hypot(dx, dz) || 1, va = (vel.x * dx + vel.z * dz) / l, vs = (vel.x * dz - vel.z * dx) / l, over = k !== gC.s && !planned && mag > 0.85 && Math.abs(wantDir.x * dz - wantDir.z * dx) > 0.7 * l && pos.y - ph.groundY(pos.x, pos.z) < 0.95, keep = over ? 1 : Math.abs(vs) > 9 ? 0.6 : 0.12; if (over) leaveT = 0.4; else if (k !== gC.s) meant = true; /* running across a low log: one step on it and on she goes */ vel.x = (dx * va + dz * vs * keep) / l; vel.z = (dz * va - dx * vs * keep) / l; const t = gC.s.ref?.tree || gC.s.ref; if (t?.push) shakeTree(t, vel.x * 0.1, vel.z * 0.1, 0.3 + str * 0.7); } }
      if (wl > gC.y + 0.12) splash(0.2 + str); ev.emit('land', { pos: shown, strength: clamp(0.15 + str) });
    }
  }
  const splash = (s) => ev.emit('splash', { pos: V().set(pos.x, Math.max(ph.waterAt(pos.x, pos.z), pos.y), pos.z), strength: clamp(s, 0.1, 1.2) });

  // =============================================================== swim
  let strokeT = 0, under = false, onFloor = false, room = 0; const TOP = 0.6, HUB = 0.52; // floating depth of the paws; height of the body's centre, which a dive turns about
  function swimStep(h, input) {
    const wl = ph.waterAt(pos.x, pos.z), r = Math.hypot(pos.x, pos.z); ph.groundAt(pos.x, pos.z, pos.y, 0.5, gC); state.waterDepth = wl - gC.y; support = null;
    if (wl === -Infinity || wl - gC.y < 0.52) { setMode('ground'); startBlend(0.18); splash(0.2); landing = Math.max(landing, 0.1); return; }
    room = wl - TOP - gC.y; if (!under && ((input.dive && room > 0.25) || pos.y < wl - 3.4)) { under = true; onFloor = false; vel.y = Math.min(vel.y, -0.9); splash(0.3); ev.emit('dive', { pos: shown }); }
    if (under) return underStep(h, input, wl, r);
    const vt = mag < 0.1 ? 0 : input.sprint ? F.swimFast : F.swim * smoothstep(0.05, 0.8, mag); const err = vt > 0 ? wrapAngle(Math.atan2(wantDir.x, wantDir.z) - yaw) : 0;
    yawRate = damp(yawRate, clamp(err * 4, -2.6, 2.6), 7, h); yaw = wrapAngle(yaw + yawRate * h); fwd.set(Math.sin(yaw), 0, Math.cos(yaw)); const k = 1 - Math.exp(-2.6 * h), al = Math.max(0.1, Math.cos(err)); vel.x += (fwd.x * vt * al - vel.x) * k; vel.z += (fwd.z * vt * al - vel.z) * k;
    // the current: firm but gentle, always stronger than the cat in the end
    state.current = clamp((r - L.SWIM_LIMIT) / 9); if (r > L.SWIM_LIMIT) { const push = Math.min(7, 1.1 * (r - L.SWIM_LIMIT)) * h * 2.6; vel.x -= pos.x / r * push; vel.z -= pos.z / r * push; }
    const ty = wl - 0.6; vel.y += ((ty - pos.y) * 26 - vel.y * 5.5) * h; pos.addScaledVector(vel, h); if (pos.y < gC.y) { pos.y = gC.y; vel.y = Math.max(0, vel.y); } collide(h);
    pitch = dampAngle(pitch, clamp(0.12 + vel.y * 0.12, -0.5, 0.5), 5, h); roll = dampAngle(roll, 0, 5, h); state.sliding = 0;
    strokeT += h * Math.hypot(vel.x, vel.z); if (strokeT > 2.6) { strokeT = 0; ev.emit('splash', { pos: V().set(pos.x, wl, pos.z), strength: 0.12 }); }
    if (mag > 0.3 && wall.s?.climbable && wall.s.tag !== 'limb' && wall.s.ref !== noLatch) { latchT += h; if (latchT > F.latch) return startClimb(wall.s, 0); }
    if (buffer > 0 && pos.y > ty - 0.25) { vel.y = 6.2; vel.x += fwd.x * 1.6; vel.z += fwd.z * 1.6; pos.y = ty + 0.3; splash(0.5); setMode('air'); airT = 0; jumping = true; buffer = 0; ev.emit('jump', { pos: shown }); }
  }

  /** Under water: she swims where the camera looks, Dive sinks, Jump rises. On the seafloor she walks until something lifts her off it. */
  const c0 = V(), hub = V(); let stuckT = 0;
  function underStep(h, input, wl, r) {
    const up = (input.jump ? 1 : 0) - (input.dive ? 1 : 0), tilt = clamp(ctx.cam?.steer ?? 0, -1.25, 1.25), my = clamp(input.my || 0, -1, 1), fast = !!input.sprint && mag > 0.3; state.updown = up;
    const vt = mag < 0.1 ? 0 : (fast ? F.diveFast : F.dive) * smoothstep(0.05, 0.85, mag), sl = clamp(-Math.sin(tilt) * my / Math.max(mag, 0.2), -1, 1); // sl = climb (+) or fall (-) of the wanted course
    let vyT = vt * sl + up * (up > 0 ? F.rise : F.sink) * (fast ? 1.45 : 1); const vhT = vt * Math.sqrt(1 - sl * sl) * (up ? 0.85 : 1), near = pos.y - gC.y;
    // settle on the bottom when she is sent there or drifts there slowly; a level swim skims over it instead
    if (!onFloor && near < 0.1 && vyT <= 0.05 && !fast && (up < 0 || tilt > 0.2 || vhT < 1.2)) { onFloor = true; landing = Math.max(landing, clamp(-vel.y * 0.16, 0.05, 0.5)); ev.emit('seafloor', { pos: shown, strength: clamp(0.25 - vel.y * 0.25) }); }
    if (onFloor && (vyT > 0.22 || fast || near > 0.7)) { onFloor = false; if (vyT > 0.22) { vel.y = Math.max(vel.y, 1.1); ev.emit('seafloor', { pos: shown, strength: 0.6 }); } }
    if (stuckT > 0.35 && up >= 0) { if (onFloor) { onFloor = false; vel.y = 0.9; } vyT = Math.max(vyT, 1.1); } // a rock in the way: up and over it
    const err = vhT > 0.05 ? wrapAngle(Math.atan2(wantDir.x, wantDir.z) - yaw) : 0; yawRate = damp(yawRate, clamp(err * (onFloor ? 6 : 3.6), onFloor ? -3.4 : -2.5, onFloor ? 3.4 : 2.5), onFloor ? 10 : 6, h); yaw = wrapAngle(yaw + yawRate * h); fwd.set(Math.sin(yaw), 0, Math.cos(yaw)); const al = Math.max(0.12, Math.cos(err));
    const vh = onFloor ? Math.min(vhT, F.floorWalk * smoothstep(0.05, 0.8, mag)) : vhT, k = 1 - Math.exp(-(onFloor ? 7 : 2.3) * h); vel.x += (fwd.x * vh * al - vel.x) * k; vel.z += (fwd.z * vh * al - vel.z) * k;
    state.current = clamp((r - L.SWIM_LIMIT) / 9); if (r > L.SWIM_LIMIT) { const push = Math.min(7, 1.1 * (r - L.SWIM_LIMIT)) * h * 2.6; vel.x -= pos.x / r * push; vel.z -= pos.z / r * push; }
    const top = wl - TOP;
    if (onFloor) {
      sampleGround(0.6); let fy = gF.y, hy = gH.y; if (fy < gC.y - 0.7) fy = gC.y - 0.16; if (hy < gC.y - 0.7) hy = gC.y - 0.16; const y = Math.max(lerp(hy, fy, HIND / (FRONT + HIND)), gC.y - 0.06);
      if (y < pos.y - 0.6) onFloor = false; else { const oy = pos.y; pos.y = damp(pos.y, y, 9, h); vel.y = (pos.y - oy) / h; } pos.x += vel.x * h; pos.z += vel.z * h; pitch = dampAngle(pitch, clamp(Math.atan2(fy - hy, FRONT + HIND), -0.8, 0.8), 7, h); roll = dampAngle(roll, 0, 5, h); support = gC.s;
    } else {
      support = null; if (vyT === 0) vyT = 0.05 * Math.sin(ctx.time.t * 1.3); // hovering
      vel.y += (vyT - vel.y) * (1 - Math.exp(-(up ? 3.4 : 2.6) * h)); pos.addScaledVector(vel, h);
      const f = Math.hypot(vel.x, vel.z); a.set(pos.x + fwd.x * 0.6, 0, pos.z + fwd.z * 0.6); ph.groundAt(a.x, a.z, pos.y, 0.5, gF); const low = Math.max(gC.y, f > 0.5 ? gF.y : -1e4) + (f > 1.3 && up >= 0 ? 0.2 : 0.02); if (pos.y < low) { pos.y = damp(pos.y, low, 14, h); if (pos.y < gC.y) pos.y = gC.y; vel.y = Math.max(vel.y, 0); }
      pitch = dampAngle(pitch, clamp(Math.atan2(vel.y, f + 0.55) * 0.95, -1.2, 1.2), 4.2, h); roll = dampAngle(roll, clamp(yawRate * 0.2, -0.45, 0.45), 4, h);
    }
    // corals and rocks push the body away in every direction
    wall.s = null; quat.setFromEuler(E.set(-pitch, yaw, roll)); hub.set(0, HUB, 0).applyQuaternion(quat).negate(); hub.y += HUB; let bestIn = 0.25;
    for (let i = 0; i < 4; i++) { const [o, rad] = BODY[i]; a.copy(o).applyQuaternion(quat).add(pos).add(hub); c0.copy(a); const hits = ph.resolveSphere(a, rad * 0.92, solidFilter); if (!hits.length) continue; a.sub(c0); const l = a.length(); if (l < 1e-5) continue; if (l > 0.3) a.multiplyScalar(0.3 / l); pos.add(a); a.multiplyScalar(1 / Math.min(l, 0.3)); const vn = vel.dot(a); if (vn < 0) vel.addScaledVector(a, -vn); for (const q of hits) { const into = -(wantDir.x * q.n.x + wantDir.z * q.n.z); if (into > bestIn) { bestIn = into; wall.s = q.s; } } }
    if (pos.y < gC.y - 0.05) pos.y = gC.y - 0.05; state.sliding = 0; stuckT = mag > 0.3 && vh > 0.5 && vel.x * fwd.x + vel.z * fwd.z < vh * 0.4 && (wall.s || bestIn > 0.25) ? Math.min(1, stuckT + h) : Math.max(0, stuckT - h * 1.2);
    if (mag > 0.4 && up >= 0 && tilt < 0.3 && wall.s?.climbable && wall.s.ref !== noLatch) { latchT += h; if (latchT > 0.4) return startClimb(wall.s, 0); } else latchT = Math.max(0, latchT - h);
    // back to the surface
    if (room < 0.12 || (pos.y > top - 0.03 && up >= 0 && vel.y > -0.3)) { under = onFloor = false; buffer = 0; if (fast && up > 0 && vel.y > 2.4) { vel.y = 5.6; setMode('air'); airT = 0; jumping = true; splash(0.8); ev.emit('jump', { pos: shown }); } else { vel.y = Math.min(vel.y, 1.2); splash(0.28); } ev.emit('surface', { pos: shown }); }
    else if (buffer > 0) buffer = 0;
  }

  // =============================================================== climb
  const newClimb = (s) => ({ kind: s?.type === 'capsule' ? 'tree' : 'rock', s, ref: s?.ref || s, h: 0, ang: 0, v: 0, side: 0, len: 1, top: 1, flip: 1, stride: 0, slide: 0, dodge: 0, dodgeT: 0, limb: null, p: V(), n: V() });
  function enterClimb(cl, dur, arc) { setMode('climb'); climb = cl; latchT = 0; topT = 0; vel.set(0, 0, 0); startBlend(dur, arc); jumping = false; ev.emit('climbStart', { s: cl.s }); climbPose(); }
  let climb = null; // {kind:'tree'|'rock', s, ref, h (0..1), ang, v, side, len, top, flip, stride, slide}; ref may be a tree or a steep limb (both have curve + radiusAt)
  const trunkPoint = (cl, h, out) => { h = clamp(h); if (cl.ref.curve) { cl.ref.curve(h, out); return out; } return out.lerpVectors(cl.s.a, cl.s.b, h); };
  /** Bark radius on the side the cat is on, roots included. */
  const trunkR = (cl, h, ang = cl.ang) => { h = clamp(h); return cl.ref.surface ? cl.ref.surface(h, ang) : cl.ref.radiusAt ? cl.ref.radiusAt(h) : lerp(cl.s.r, cl.s.r2, h); };
  /** fall = downward speed when it was caught out of the air: it slides on its claws before it holds. */
  function startClimb(s, speed, fall = 0) {
    const fromAir = mode === 'air' || mode === 'hang', tree = s.type === 'capsule', limb = s.tag === 'limb' ? s.ref : null; const lift = (fromAir ? (fall ? 0.2 : 0.35) : 0.62) + clamp((speed - 2) / 6, 0, 1.1) * (tree ? 0.75 : 0.45) * (fall ? 0 : 1);
    const cl = newClimb(s); cl.limb = limb; cl.v = fall > 1.5 ? -Math.min(5.5, fall * 0.5) : Math.min(speed * 0.35, 2.4); cl.slide = tree && fall > 1.5 ? 1 : 0;
    if (tree) {
      trunkPoint(cl, 0, a); trunkPoint(cl, 1, b); cl.len = Math.max(limb ? 0.3 : 1, limb ? limb.len : a.distanceTo(b)); if (limb) limbRun(cl, limb); else cl.top = cl.ref.topH ?? 0.8; const y = Math.max(pos.y + lift, ph.groundY(a.x, a.z) + 0.6);
      if (limb) { a.copy(pos); a.y = y; cl.h = clamp(limb.near(a), Math.min(cl.low + 0.02, cl.top), cl.top); } else { let lo = 0, hi = 1; for (let i = 0; i < 12; i++) { const m = (lo + hi) / 2; if (trunkPoint(cl, m, a).y < y) lo = m; else hi = m; } cl.above = !!cl.ref.fort && (lo - cl.top) * cl.len > 0.8; if (cl.above) cl.top = Math.min(lo, 0.96); /* caught above the climbable part (over the fort): hold on right there and climb down onto the boards */ cl.h = Math.min(lo, cl.top); }
      trunkPoint(cl, cl.h, a); cl.ang = Math.atan2(pos.x - a.x, pos.z - a.z); needRelease = cl.h >= cl.top - 0.12 && !limb;
      const t = limb ? limb.tree : cl.ref; shakeTree(t, -Math.sin(cl.ang), -Math.cos(cl.ang), 0.22 + speed * 0.11 + fall * 0.05);
    } else { const r = rock.begin(cl, s, pos, s === rock.cliff ? lift * 0.6 : lift); needRelease = false;
      if (r === 'no') { noLatch = cl.ref; noLatchT = 0.3; latchT = 0; return; } if (r === 'walk') { pos.copy(cl.p); vel.y = 0; latchT = 0; setMode('ground'); startBlend(0.26, 0.12); return; } } // low enough to scramble straight on
    const lng = shown.distanceTo(tree ? a : cl.p); enterClimb(cl, clamp(0.16 + lng * 0.09, 0.18, fall ? 0.24 : 0.36), speed > 3 && !fall ? 0.18 : 0.05); landing = Math.max(landing, clamp(Math.max(speed, fall) / 14));
  }
  /** The steep stretch of a limb around where she took hold: from cl.low, where it levels out or ends, up to cl.top, where it gets thin or bends over. */
  function limbRun(cl, l) { const n = 24, ok = (i) => l.dirAt(i / n, a).y >= 0.66 && l.radiusAt(i / n) >= 0.05; let m = Math.round(l.near(pos) * n); for (let k = 1; !ok(m) && k < 8; k++) { if (m - k >= 0 && ok(m - k)) m -= k; else if (m + k <= n && ok(m + k)) m += k; } let lo = m, hi = m; while (lo > 0 && ok(lo - 1)) lo--; while (hi < n && ok(hi + 1)) hi++; cl.low = lo / n; cl.top = hi / n; }
  /** Writes pos and qT from climb. Body +Z up the trunk, +Y away from the bark. The body line runs along the bark between shoulders and hips, so a flaring root or a bent palm never enters the belly. */
  function climbPose() {
    const cl = climb; if (cl.kind === 'tree') {
      const e = Math.min(0.42 / cl.len, 0.45), h1 = Math.min(1, cl.h + e), h0 = Math.max(0, cl.h - e); trunkPoint(cl, h0, b); trunkPoint(cl, h1, T); trunkPoint(cl, cl.h, c); X.subVectors(T, b).normalize(); R.set(Math.sin(cl.ang), 0, Math.cos(cl.ang)); if (Math.abs(R.dot(X)) > 0.98) R.set(0, 1, 0); R.addScaledVector(X, -R.dot(X)).normalize();
      const r = trunkR(cl, cl.h), r1 = trunkR(cl, h1), r0 = trunkR(cl, h0); T.addScaledVector(R, r1); b.addScaledVector(R, r0); a.copy(c).addScaledVector(R, r); d.copy(T).add(b).multiplyScalar(0.5); T.sub(b).normalize(); const out = (a.x - d.x) * R.x + (a.y - d.y) * R.y + (a.z - d.z) * R.z; // bark bulging between the two paw pairs lifts the body
      R.addScaledVector(T, -R.dot(T)).normalize(); state.trunkR = r; pos.copy(d).addScaledVector(R, Math.max(0, out) * 0.8 + Math.min(0, out) * 0.3);
    } else { R.copy(cl.R); T.copy(cl.B); X.crossVectors(T, R); T.addScaledVector(X, clamp(cl.side * 0.2, -0.42, 0.42)).normalize(); pos.copy(cl.at); state.trunkR = 3; }
    X.crossVectors(R, T).normalize(); m4.makeBasis(X, R, T); qT.setFromRotationMatrix(m4); state.surfaceNormal.copy(R); yaw = Math.atan2(-R.x, -R.z);
  }
  // Body against wood while climbing: [up the body, off the bark, radius]. The branch that crosses the way pushes the cat round the trunk; dead ahead it picks the freer side.
  const CLB = [[0.84, 0.4, 0.17], [0.42, 0.32, 0.2], [0.02, 0.32, 0.18], [-0.4, 0.31, 0.19]], barkSelf = (s) => s.enabled && !s.dyn && s.ref !== climb.ref;
  const probe = (z, y, r, t) => { a.copy(pos).addScaledVector(T, z).addScaledVector(R, y); let m = 1e9; for (const s of ph.near(a.x, a.z)) { const bb = s.bb; if (a.x < bb.min.x - 0.8 || a.x > bb.max.x + 0.8 || a.y < bb.min.y - 0.8 || a.y > bb.max.y + 0.8 || a.z < bb.min.z - 0.8 || a.z > bb.max.z + 0.8 || !barkSelf(s)) continue; const q = ph.sdf(s, a) - r; if (q < m) { m = q; if (t) t.s = s; } } return m; };
  const pr = { s: null };
  function clearBody(cl, h, moving) {
    const ro = trunkR(cl, cl.h) + 0.32; let blocked = 0, sp = 0, sn = 0, hp = 0, hn = 0; d.set(Math.cos(cl.ang), 0, -Math.sin(cl.ang)); d.addScaledVector(T, -d.dot(T)).normalize(); // d = the way ang grows
    // every branch she touches pushes, and what pushes against each other cancels out: squeezed into a fork she settles between the two. Answering one after the other made her shake.
    for (const [z, y, r] of CLB) { a.copy(pos).addScaledVector(T, z).addScaledVector(R, y); for (const s of ph.near(a.x, a.z)) { const bb = s.bb, m = r + 0.02; if (a.x < bb.min.x - m || a.x > bb.max.x + m || a.y < bb.min.y - m || a.y > bb.max.y + m || a.z < bb.min.z - m || a.z > bb.max.z + m || !barkSelf(s)) continue; const q = ph.sdf(s, a) - m; if (q >= 0) continue; ph.sdfNormal(s, a, n0); const side = n0.dot(d), along = n0.dot(T), dep = Math.min(-q, 0.16);
      if (Math.abs(side) > 0.12) { sp = Math.max(sp, dep * side); sn = Math.min(sn, dep * side); } if (Math.abs(along) > 0.45) { hp = Math.max(hp, dep * along); hn = Math.min(hn, dep * along); if (along * moving < 0) blocked = Math.max(blocked, dep); } } }
    cl.ang += clamp((sp + sn) * 0.55, -0.09, 0.09) / ro; cl.h += clamp((hp + hn) * 0.4, -0.06, 0.06) / cl.len;
    // look ahead and walk round
    if (moving) { const z = moving > 0 ? 1.12 : -0.8, q = probe(z, 0.3, 0.24, pr); if (q < 0) { ph.sdfNormal(pr.s, a, n0); const side = n0.dot(d); if (!cl.dodge || cl.dodgeT > 1.1) { let sg = Math.abs(side) > 0.3 ? Math.sign(side) : 0; if (!sg || cl.dodgeT > 1.1) { const g = []; for (const k of [1, -1]) { const w = cl.ang; let m = 9; for (const o of [0.6, 1.1]) { cl.ang = w + k * o * 0.55 / ro * 0.9; climbPose(); m = Math.min(m, probe(z, 0.3, 0.2)); } g.push(m); cl.ang = w; } climbPose(); d.set(Math.cos(cl.ang), 0, -Math.sin(cl.ang)); sg = cl.dodgeT > 1.1 ? -cl.dodge : g[0] > g[1] ? 1 : -1; } cl.dodge = sg; cl.dodgeT = 0; } cl.dodgeT += h; cl.ang += cl.dodge * 1.7 * h / ro; cl.crowdT = clamp(-q / 0.24); } else if (q > 0.12) { cl.dodge = 0; cl.dodgeT = 0; cl.crowdT = 0; } } else cl.crowdT = 0;
    cl.crowd = damp(cl.crowd || 0, cl.crowdT || 0, 10, h); if (blocked) cl.v *= 1 - 0.5 * clamp(blocked / 0.03); climbPose(); pawRoom(cl, h);
  }
  function pawRoom(cl, h) {
    const R0 = Math.max(0.12, state.trunkR);
    for (let i = 0; i < 4; i++) { const sd = i % 2 ? -1 : 1, z0 = i < 2 ? 0.4 : -0.55, full = i < 2 ? 0.27 : 0.2; let w = full; for (; w > -0.05; w -= 0.075) { let ok = true; for (let k = 0; k < 2 && ok; k++) { const an = w * sd / R0; a.copy(pos).addScaledVector(T, z0 + k * 0.32).addScaledVector(R, Math.cos(an) * (R0 + 0.08) - R0).addScaledVector(X, Math.sin(an) * (R0 + 0.08)); for (const s of ph.near(a.x, a.z)) { const bb = s.bb; if (a.x < bb.min.x - 0.1 || a.x > bb.max.x + 0.1 || a.y < bb.min.y - 0.1 || a.y > bb.max.y + 0.1 || a.z < bb.min.z - 0.1 || a.z > bb.max.z + 0.1 || !barkSelf(s)) continue; if (ph.sdf(s, a) < 0.09) { ok = false; break; } } } if (ok) break; } state.room[i] = damp(state.room[i], w >= full ? 1 : w, w < state.room[i] ? 22 : 5, h); }
  }
  const perchLimb = (p) => { if (p._l === undefined) { p._l = null; let e = 0.6; for (const l of p.of || []) { if (!l.stand) continue; const t = l.near(p.pos); l.curve(t, a); const q = a.distanceTo(p.pos) - l.radiusAt(t); if (q < e) { e = q; p._l = l; p._t = t; } } } return p._l; };
  function climbStep(h, input) {
    const cl = climb, my = clamp(input.my || 0, -1, 1), mx = clamp(input.mx || 0, -1, 1); if (my < 0.3) needRelease = false;
    // screen-right stays right even when the camera looks at us from the far side
    const cd = Math.sin(camYaw) * R.x + Math.cos(camYaw) * R.z; if (cd > 0.35) cl.flip = -1; else if (cd < 0.05) cl.flip = 1;
    const dead = (v) => (Math.abs(v) < 0.16 ? 0 : v), up = dead(my), sd = dead(mx) * cl.flip; const vt = lockT > 0 ? cl.v : up > 0 ? up * (input.sprint ? F.climbFast : F.climbUp) : up * F.climbDown;
    if (cl.slide > 0) { cl.v = damp(cl.v, 0, 4.2, h); cl.slide = cl.v < -0.35 ? 1 : 0; cl.scr = (cl.scr || 0) + Math.abs(cl.v) * h; if (cl.scr > 0.35) { cl.scr = 0; ev.emit('catch', { pos: pos.clone(), kind: 'slide', strength: clamp(-cl.v / 5, 0.15, 1), tree: cl.ref }); } } else if (cl.kind === 'tree') cl.v = damp(cl.v, vt * (1 - 0.75 * (cl.crowd || 0)), 9, h);
    if (cl.kind === 'tree') cl.side = damp(cl.side, sd * F.climbSide, 9, h);
    if (buffer > 0) return leapOff();
    if (cl.kind === 'tree') {
      cl.h += cl.v * h / cl.len; cl.ang += cl.side * h / (trunkR(cl, cl.h) + 0.22); cl.stride += Math.abs(cl.v) * h; if (cl.stride > 0.62) { cl.stride = 0; cl.ref.push?.(-R.x, -R.z, 0.05); }
      if (cl.limb) return climbLimb(cl, h, up);
      if (Math.abs(sd) > 0.5 && Math.abs(up) < 0.6 && cl.h < cl.top - 0.06) { let near = null; for (const p of cl.ref.perches || []) { const dy = p.pos.y - pos.y, dx = p.pos.x - pos.x, dz = p.pos.z - pos.z, dh = Math.hypot(dx, dz); if (dy > -0.8 && dy < 1.1 && dh < 3 && (dx * R.x + dz * R.z) / (dh + 0.01) > 0.35) near = p; } sideT = near ? sideT + h : 0; if (sideT > 0.22) { sideT = 0; if (mantle(near)) return; } }
      // near a branch the climb curls round the trunk and comes up beside it, so the pull-up goes over the wood and not through it. A branch with an unfound shard comes first
      const goal = goalPerch(cl.ref), pt = goal && goal.pos.y > pos.y - 0.9 ? goal : nearestPerch(cl.ref); let aligned = true;
      if (pt && up > 0.25 && Math.abs(sd) < 0.4) { pt.of = cl.ref.limbs; const l = perchLimb(pt); let dy = pt.pos.y - pos.y, off = 0, tx = pt.pos.x, tz = pt.pos.z; if (l) { const t = clamp((trunkR(cl, cl.h) + 0.35) / l.len, 0, 0.5); l.curve(t, a); tx = a.x; tz = a.z; dy = a.y + l.radiusAt(t) - pos.y; off = (l.radiusAt(t) + 0.3) / (trunkR(cl, cl.h) + 0.33); }
        if (Math.hypot(tx - c.x, tz - c.z) > 0.3 && dy < 3 && dy > -1) { const da0 = wrapAngle(Math.atan2(tx - c.x, tz - c.z) - cl.ang), da = off ? da0 - Math.sign(da0 || 1) * off : da0, w = 2.4 / (trunkR(cl, cl.h) + 0.35); aligned = off ? Math.abs(da) < 0.3 : Math.abs(da) < 0.8; if (!cl.dodge || Math.abs(da) > 0.5) cl.ang += clamp(da * 5, -w, w) * h; }
        if (l && !needRelease && aligned && dy < 0.62 && dy > -0.35 && (pt === goal || cl.h >= cl.top - 0.09)) { if (mantle(pt)) return; } else if (!l && pt === goal && dy < (pt.limb === false ? 1.28 : 0.55) && !needRelease && aligned) { if (mantle(goal)) return; }
        if (!l && pt.limb === false && dy < 1.25 && !needRelease) { if (mantle(pt)) return; } }
      if (cl.h >= cl.top) { cl.h = cl.top; if (up > 0.25 && !needRelease && (aligned || topT > 1.2)) { topT += h; if (topT > 0.08) { if (mantle(topT > 1.3 ? null : pt)) return; } } else if (up > 0.25 && !needRelease) topT += h; else topT = 0; cl.v = Math.min(cl.v, 0); }
      climbPose(); clearBody(cl, h, cl.v > 0.15 ? 1 : cl.v < -0.15 ? -1 : 0); if (cl.above && cl.v <= 0) { ph.groundAt(pos.x + R.x * 0.6, pos.z + R.z * 0.6, pos.y + 0.3, 0.2, gC); if (gC.s?.tag === 'wood' && pos.y - gC.y < 0.8) return stepOff(); } const gy = ph.groundY(pos.x, pos.z); if (pos.y - gy < 0.5) { cl.slide = 0; if (cl.v < 0 && up < 0) return stepOff(); if (cl.v <= 0) { cl.h += (0.5 - (pos.y - gy)) / cl.len; climbPose(); } }
    } else {
      if (cl.turned && mag < 0.2) cl.turned = false; // came over the lip backwards: the stick that led here keeps leading down until it is let go
      const r = rock.step(cl, cl.turned ? -mag : up, cl.turned ? 0 : sd, h, input.sprint); climbPose(); if (!r) return;
      if (r === 'ground') return stepOff();
      if (r === 'water') { pos.addScaledVector(R, 0.45); noLatch = cl.ref; noLatchT = 0.6; pitch = roll = 0; setMode('swim'); vel.set(R.x * 1.1, -0.6, R.z * 1.1); startBlend(0.35); splash(0.3); return; }
      if (r === 'drop') { noLatch = cl.ref; noLatchT = 0.8; pos.addScaledVector(R, 0.3); pitch = roll = 0; setMode('air'); airT = 0; jumping = false; vel.set(R.x * 1.6, 0.4, R.z * 1.6); startBlend(0.25); return; }
      // over the edge, or onto a ledge on the way down: stand up facing the rock
      const f = Math.atan2(-cl.n.x, -cl.n.z), go = r === 'top' ? 1.3 : 0; pos.copy(cl.p); yaw = f; pitch = 0.5; support = null; setMode('ground'); startBlend(0.24, 0.04); vel.set(Math.sin(f) * go, 0, Math.cos(f) * go); if (r === 'ledge') { noLatch = cl.ref; noLatchT = 0.4; }
    }
  }
  /** On a steep limb: up to where it bends over (then it stands on it), down to the limb or trunk it grows from. */
  function climbLimb(cl, h, up) {
    const l = cl.limb; if (cl.h >= cl.top) { cl.h = cl.top; cl.v = Math.min(cl.v, 0); if (up > 0.25 && l.stand && l.stand[1] > cl.top) return grip.mount(l, clamp(cl.top + 0.7 / l.len, l.stand[0], l.stand[1])); }
    if ((cl.h - cl.low) * l.len < 0.15) { cl.h = Math.min(cl.top, cl.low + 0.15 / l.len); if (cl.v < -0.1 || cl.slide) { if (cl.low > 0.03) { if (l.stand && l.stand[0] < cl.low) return grip.mount(l, clamp(cl.low - 0.5 / l.len, l.stand[0], l.stand[1])); noLatch = l; noLatchT = 0.5; vel.set(R.x, -0.5, R.z); return setMode('air'); } // it levels out below: onto that, or let go
      const p = l.parent; if (p?.stand) return grip.mount(p, clamp(p.near(pos), p.stand[0], p.stand[1])); const s = p ? p.caps.find((q) => grip.steep(q)) : trunkOf(l.tree); if (s && ph.sdf(s, pos) < 1.2) { const v = cl.v, sl = cl.slide; startClimb(s, 0); if (climb) { climb.v = v; climb.slide = sl; } return; } cl.v = 0; } }
    climbPose(); clearBody(cl, h, cl.v > 0.15 ? 1 : cl.v < -0.15 ? -1 : 0);
  }
  const trunkOf = (ref) => { let r = null, e = 1e9; for (const s of ph.near(ref.x, ref.z)) if (s.ref === ref && s.tag === 'tree' && s.climbable) { const q = Math.max(s.a.y - pos.y, pos.y - s.b.y, 0); if (q < e) { e = q; r = s; } } return r; };
  function stepOff() {
    const nx = R.x, nz = R.z, l = Math.hypot(nx, nz) || 1; pos.x += nx / l * 1.0; pos.z += nz / l * 1.0; pos.y = ph.groundAt(pos.x, pos.z, pos.y + 0.8, 0.4, gC).y; noLatch = climb.ref; noLatchT = 0.35; yaw = Math.atan2(-nx, -nz); pitch = roll = 0; vel.set(0, 0, 0); setMode('ground'); startBlend(0.3, 0.06); landing = Math.max(landing, 0.2);
  }
  const goals = new Set(); L.SHARDS.forEach((q, i) => { if (q.where.startsWith('tree:')) goals.add(i); }); ev.on('shard', (e) => goals.delete(e.index));
  const goalPerch = (ref) => { for (const i of goals) if (L.CLIMB_TREES[+L.SHARDS[i].where.slice(5)].id === ref.id) return ref.perches?.[0] || null; return null; };
  function nearestPerch(ref) { let best = null, bd = 1e9; for (const p of ref.perches || []) { const dy = p.pos.y - pos.y; if (dy < -1) continue; const dd = p.pos.distanceToSquared(pos) + (dy > 1.5 ? dy * 4 : 0); if (dd < bd) { bd = dd; best = p; } } return best; }
  function mantle(pick = null) {
    const ref = climb.ref, ps = ref.perches; if (!ps?.length) return false; let best = pick, bd = pick ? -1 : 1e9; for (const p of ps) { const dd = p.pos.distanceTo(pos) + 0.6 * (1 - ((p.pos.x - pos.x) * R.x + (p.pos.z - pos.z) * R.z) / (Math.hypot(p.pos.x - pos.x, p.pos.z - pos.z) + 0.01)); if (dd < bd) { bd = dd; best = p; } } if (!best || (climb.above && best.pos.distanceTo(pos) > 2.5)) return false;
    noLatch = ref; noLatchT = 1e9; best.of = ref.limbs; const l = perchLimb(best); if (l) return grip.mount(l, clamp(l.near(best.pos), l.stand[0], l.stand[1]));
    if (best.limb === false) { const s = ph.near(best.pos.x, best.pos.z).find((q) => q.ref === ref && q.tag === 'perch'); if (s?.c) return grip.rim(s); }
    ph.groundAt(best.pos.x, best.pos.z, best.pos.y + 0.5, 0.4, gC); const y = gC.y > best.pos.y - 1.5 ? gC.y : best.pos.y; let ox = best.pos.x - c.x, oz = best.pos.z - c.z; if (best.limb && best.dir) { ox = best.dir.x; oz = best.dir.z; } if (Math.hypot(ox, oz) < 0.35) { ox = -R.x; oz = -R.z; } shakeTree(ref, ox * 0.5, oz * 0.5, 0.25);
    pos.set(best.pos.x, y, best.pos.z); yaw = Math.atan2(ox, oz); pitch = roll = 0; vel.set(0, 0, 0); setMode('ground'); support = gC.s; anchor(support); startBlend(0.52, 0.55); lockT = 0.45; ev.emit('perch', { pos: pos.clone(), tree: ref }); return true;
  }
  /** Jump off a trunk or rock face: up and away, bent toward where the camera looks. */
  function leapOff() {
    const cl = climb, l = Math.hypot(R.x, R.z) || 1, rx = R.x / l, rz = R.z / l; let dx = Math.sin(camYaw), dz = Math.cos(camYaw); if (mag > 0.3 && (wantDir.x * rx + wantDir.z * rz) > 0.1) { dx = wantDir.x; dz = wantDir.z; } const dot = dx * rx + dz * rz; if (dot < 0.45) { dx += rx * (0.45 - dot) * 1.9; dz += rz * (0.45 - dot) * 1.9; } const q = Math.hypot(dx, dz) || 1; dx /= q; dz /= q;
    if (cl.kind === 'tree') shakeTree(cl.limb ? cl.limb.tree : cl.ref, -rx, -rz, 0.5); noLatch = cl.ref; noLatchT = 0.5; pos.x += rx * 0.45; pos.z += rz * 0.45; yaw = Math.atan2(dx, dz); pitch = 0.3; roll = 0; vel.set(dx * 6.2, 6.6, dz * 6.2); setMode('air'); startBlend(0.2); airT = 0; coyote = 0; jumping = true; buffer = 0; grip.left(cl.ref); ev.emit('jump', { pos: shown }); grip.aim(1);
  }

  // =============================================================== hang: grip.js does the work on this body
  const grip = createGrip({ ctx, F, beams, pos, vel, state, shown, wantDir, qT, setMode, startBlend, startClimb, shakeTree,
    get mode() { return mode; }, get yaw() { return yaw; }, set yaw(v) { yaw = v; }, get mag() { return mag0; }, get camYaw() { return camYaw; }, get airT() { return airT; }, get leap() { return leap; }, get noLatch() { return noLatch; },
    take() { if (buffer <= 0) return false; buffer = 0; return true; },
    fresh(jump = false) { airT = 0; coyote = 0; jumping = jump; pitch = roll = 0; yawRate = 0; },
    stand(s, p, limb, t, jump) { support = s; anchor(s); pitch = p; roll = 0; yawRate = 0; vel.set(0, 0, 0); walk.l = limb || null; if (limb) { walk.t = t; limb.curve(t, walk.p); } fwd.set(Math.sin(yaw), 0, Math.cos(yaw)); sideT = tipT = 0; startBlend(0.1); lockT = 0.08; noLatch = limb ? limb.tree : s?.ref || noLatch; noLatchT = 1e9; if (jump) buffer = F.buffer; } });

  const up2 = createLeapUp({ ctx, F, pos, vel, state, shown, wantDir, get yaw() { return yaw; }, set yaw(v) { yaw = v; }, get pitch() { return pitch; }, set pitch(v) { pitch = v; }, get mag() { return mag0; }, get support() { return support; } }, grip, beams);

  // =============================================================== frame
  const E = new THREE.Euler(0, 0, 0, 'YXZ'); let hintT = 0; const lastShown = V().copy(shown);
  const me = { pos, vel, q: qT, yaw, mag: 0, want: wantDir, jump: false };
  const api = {
    state, FEEL, hint: null, enabled: true,
    get mode() { return mode; }, get yaw() { return yaw; }, get vel() { return vel; }, _climb: () => climb, get climbing() { return climb; }, get support() { return support; }, get hanging() { return grip.active ? grip.H : null; }, get aim() { return grip.target; }, /** What a double tap on Jump would take her onto right now: {p, top, rise, grab} or null. */ jumpUp: null, get leapingUp() { return up2.on ? up2.T : null; }, get walking() { return walk.l; }, get under() { return under; }, get canDive() { return mode === 'swim' && (under || room > 0.25); }, simPos: pos,
    teleport(x, z, y2 = null, yw = yaw) { pos.set(x, 0, z); pos.y = ph.groundAt(x, z, y2 ?? 1e3, y2 == null ? 0 : 0.5, gC, y2 == null ? notCrown : undefined).y; if (y2 != null && y2 > pos.y + 0.6) pos.y = y2; vel.set(0, 0, 0); yaw = yw; yawRate = pitch = roll = 0; climb = null; under = onFloor = false; mode = 'air'; grip.reset(); walk.l = null; setMode('air'); jumping = false; blend.t = 1; blend.dur = 0; ride?.cancel?.(); ride = null; noLatch = null; lockT = 0; landing = 0; support = null; shown.copy(pos); lastShown.copy(pos); quat.setFromEuler(E.set(0, yaw, 0)); shownQ.copy(quat); syncKinematic(10); },
    /** Something else moves the cat for a while (a tree she bends down). ride.step(h, input, me) writes me.pos, me.q and me.yaw; ride.pose(state) may fill the animator state. */
    mount(r, { mode: m = 'climb', dur = 0.24, arc = 0.1 } = {}) { setMode(m); climb = null; ride = r; jumping = false; latchT = 0; vel.set(0, 0, 0); startBlend(dur, arc); },
    /** Change the pose family during a ride, gliding over. */
    remount(m, dur = 0.3, arc = 0.15) { if (!ride) return; setMode(m); climb = null; startBlend(dur, arc); },
    dismount({ mode: m = 'ground', yaw: y = yaw, vel: v = null, dur = 0.2, arc = 0.04 } = {}) { if (!ride) return; ride = null; yaw = y; pitch = roll = lean = 0; yawRate = 0; setMode(m); vel.set(v?.x || 0, v?.y || 0, v?.z || 0); airT = 0; coyote = 0; buffer = 0; startBlend(dur, arc); }, get riding() { return ride; },
    /** Turn toward a heading within sec seconds, stick or no stick. */
    turnTo(y, sec = 0.12) { faceYaw = y; faceT = sec; },
    /** Which shards are still out there, so climbs lead to their branch. */
    setFound(has) { goals.clear(); L.SHARDS.forEach((q, i) => { if (q.where.startsWith('tree:') && !has(i)) goals.add(i); }); },
    /** A blow: knocks her along x,z and, with y > 0, off her feet. She lets go of whatever she climbs. */
    shove(x, y, z) { if (mode === 'hang') { grip.shaken(); setMode('air'); airT = 0; } else if (mode === 'climb') { noLatch = climb?.ref || null; noLatchT = 0.8; setMode('air'); airT = 0; } vel.x += x; vel.z += z; if (y > 0 && mode !== 'swim') { if (mode === 'ground') { setMode('air'); airT = 0; coyote = 0; pos.y += 0.03; startBlend(0.08); } jumping = false; vel.y = Math.max(vel.y, y); } landing = Math.max(landing, 0.5); buffer = 0; },
    /** Off the ground at exactly this speed, a leap somebody else aimed (sneak.js). */
    pounce(x, y, z) { if (mode !== 'ground' || ride) return false; yaw = Math.atan2(x, z); yawRate = 0; if (support?.dyn) kick(support, pos.x, pos.y, pos.z, 0, -F.mass * 2, 0); setMode('air'); support = null; jumping = true; leap = 1; airT = 0; coyote = 0; buffer = 0; lockT = 0; pos.y += 0.02; vel.set(x, y, z); ev.emit('leap', { pos: shown, stage: 1, of: 1, ambush: true }); return true; },
    roar() { animator?.roar?.(); ev.emit('roar', { pos: shown }); },
    update(dt, input = NOIN) {
      dt = Math.min(dt, 0.066); if (dt <= 0) return; if (!api.enabled) input = NOIN;
      camYaw = input.camYaw ?? ctx.cam?.yaw ?? camFromView(); const sx = input.mx || 0, sy = input.my || 0; mag = mag0 = Math.min(1, Math.hypot(sx, sy)); const cs = Math.sin(camYaw), cc = Math.cos(camYaw);
      if (mag > 0.05) wantDir.set(cs * sy - cc * sx, 0, cc * sy + cs * sx).normalize(); else { mag = 0; wantDir.set(0, 0, 0); } want.copy(wantDir).multiplyScalar(input.sprint ? 4.2 : lerp(0.6, 3.4, mag)); // shove speed
      const press = (input.jump && !jumpHeld && !wasIn) || (input.jumpTaps !== undefined && input.jumpTaps !== taps); taps = input.jumpTaps ?? taps; sincePress += dt;
      if (press) { if (sincePress < F.tapGap && !leap && (mode === 'ground' || (mode === 'air' && jumping))) { longJump(1); sincePress = 9; } else { buffer = F.buffer; sincePress = 0; } }
      if (!input.jump) held = 0; else if (held >= 0 && (mode === 'ground' || mode === 'air')) { held += dt; if (held >= F.holdFor && (mode === 'ground' || jumping)) { held = -1; longJump(2); } } else if (held > 0) held = 0;
      api.charge = held > 0.45 ? clamp((held - 0.45) / (F.holdFor - 0.45)) : 0; wasIn = !!input.jump; jumpHeld = !!input.jump; if (input.roar && !api._r) api.roar(); api._r = !!input.roar;
      edgeT = Math.max(0, edgeT - dt); if (mode === 'ground') rock.scout(pos, yaw, dt, mag > 0.25); else rock.calm();
      if (noLatch && mag < 0.15 && noLatchT > 1) noLatchT = 0.2; if ((noLatchT -= dt) <= 0) noLatch = null;
      clearLoads(); const n = clamp(Math.ceil(Math.max(dt / 0.034, vel.length() * dt / 0.16)), 1, 6); const h = dt / n; state.wobbleT = 0;
      for (let i = 0; i < n; i++) {
        lockT = Math.max(0, lockT - h); buffer = Math.max(0, buffer - h); if (faceT > 0 && !ride) { yaw = wrapAngle(yaw + wrapAngle(faceYaw - yaw) * Math.min(1, h / faceT)); faceT -= h; }
        if (ride) { me.jump = buffer > 0; me.mag = mag; me.want = wantDir; me.yaw = yaw; ride.step(h, input, me); yaw = me.yaw; if (ride) { quat.copy(qT); continue; } }
        if (mode === 'ground') groundStep(h, input); else if (mode === 'air') airStep(h, input); else if (mode === 'swim') swimStep(h, input); else if (mode === 'hang') grip.step(h, input); else climbStep(h, input);
        if (mode === 'hang') lean = damp(lean, 0, 10, h); else if (mode === 'climb') { climbPose(); lean = damp(lean, 0, 10, h); }
        else { const sp = vel.x * fwd.x + vel.z * fwd.z; lean = damp(lean, mode === 'ground' ? clamp(yawRate * sp * 0.011, -0.24, 0.24) : 0, 7, h); qT.setFromEuler(E.set(-pitch, yaw, roll - lean)); }
        quat.copy(qT);
      }
      if (!(pos.x === pos.x && pos.y === pos.y && pos.z === pos.z)) { console.error('panther NaN, reset'); api.teleport(L.SPAWN.x, L.SPAWN.z); }
      const gy = ph.groundY(pos.x, pos.z); if (mode !== 'climb' && mode !== 'hang' && pos.y < gy - 1.2) { pos.y = L.height(pos.x, pos.z); vel.y = 0; }
      if (under) pos.add(hub); // a dive turns about the middle of the body, not the paws
      // shown pose
      if (blend.t < 1) { blend.t = Math.min(1, blend.t + dt / blend.dur); const t = blend.t, k = t * t * (3 - 2 * t); shown.lerpVectors(blend.p, pos, k); shown.y += Math.sin(k * Math.PI) * blend.arc; shownQ.slerpQuaternions(blend.q, quat, k); } else { shown.copy(pos); shownQ.slerp(quat, 1 - Math.exp(-(mode === 'climb' ? 18 : mode === 'hang' ? 26 : 30) * dt)); }
      if (!ride && !under) grip.clearShown(shown, shownQ, mode === 'hang' || (blend.t < 1 && (mode === 'climb' || mode === 'air')), dt);
      if (under) pos.sub(hub);
      const g = P.group || own; g.position.copy(shown); g.quaternion.copy(shownQ); syncKinematic(dt);
      // shared state
      grip.frame(dt); state.wobble = damp(state.wobble, mode === 'ground' ? state.wobbleT : 0, 12, dt); if (mode !== 'ground') state.track = 1;
      const sp = mode === 'climb' || mode === 'hang' ? 0 : vel.x * Math.sin(yaw) + vel.z * Math.cos(yaw), i = 1 / dt; P.vel.set((shown.x - lastShown.x) * i, (shown.y - lastShown.y) * i, (shown.z - lastShown.z) * i); if (P.vel.lengthSq() > 1600) P.vel.set(0, 0, 0); lastShown.copy(shown); P.yaw = yaw; P.mode = mode; P.speed = sp;
      landing = Math.max(0, landing - dt * 3.2); crouch = damp(crouch, latchT > 0 && mode === 'ground' ? 0.6 : lockT > 0 && landing > 0.4 ? 0.8 : mode === 'ground' && Math.abs(sp) < 4 ? api.charge * 0.95 : 0, 12, dt);
      const s = state; s.mode = onFloor ? 'ground' : mode; s.under = P.under = under; s.floor = P.floor = onFloor; s.dive = damp(s.dive, under ? 1 : 0, 5, dt); if (s.dive < 0.002) s.dive = 0; s.depth = under ? Math.max(0, ph.waterAt(pos.x, pos.z) - pos.y - TOP) : 0; if (!under) s.updown = 0; s.speed = sp; const onWood = mode === 'climb' || mode === 'hang'; s.turn = onWood ? 0 : yawRate; s.slopePitch = onWood ? 0 : pitch; s.slopeRoll = onWood ? 0 : roll; s.lean = lean; s.vy = mode === 'ground' ? 0 : mode === 'hang' ? grip.H.v.y : vel.y; s.crouch = crouch; s.landing = clamp(landing); s.climbV = climb ? climb.v : 0; s.climbSide = climb ? climb.side : 0; s.yaw = yaw; s.climbing = climb; s.slide = climb?.slide ? clamp(-climb.v / 3) : 0; s.rock = !!climb && climb.kind === 'rock'; s.steep = s.rock ? climb.steep : 0; s.grip = s.rock ? climb.grip : 0; s.airTime = mode === 'air' ? airT : 0; s.leap = leap; if (onWood) s.waterDepth = 0;
      const ly = wrapAngle(camYaw - yaw), far = smoothstep(2.6, 1.7, Math.abs(ly)); s.lookYaw = damp(s.lookYaw, onWood ? 0 : clamp(ly, -1.2, 1.2) * far, 5, dt); s.lookPitch = damp(s.lookPitch, (ctx.cam?.pitch ?? 0) * -0.6 * far, 5, dt);
      ride?.pose?.(s);
      s.idleTime = mag === 0 && Math.abs(sp) < 0.15 && (mode === 'ground' || mode === 'climb') ? s.idleTime + dt : 0;
      if ((hintT -= dt) < 0) { hintT = 0.12; api.jumpUp = mode === 'ground' && !ride && Math.hypot(vel.x, vel.z) < 5 ? up2.ask(2, pos.y) : null; api.hint = findHint(); }
    },
  };
  const camFromView = () => { ctx.camera.getWorldDirection(d); return Math.atan2(d.x, d.z); };
  function findHint() {
    if (ride) return ride.hint || null;
    if (mode === 'climb') return 'leap'; if (mode === 'hang') return grip.H.pull > 0 ? null : 'hang'; if (mode === 'swim') return state.current > 0.1 ? 'current' : under ? (state.depth > 1.2 ? 'rise' : null) : room > 0.25 ? 'dive' : null; if (mode !== 'ground') return null; if (rock.hit) return 'climb';
    a.set(pos.x + Math.sin(yaw) * 0.9, pos.y + 0.8, pos.z + Math.cos(yaw) * 0.9); for (const s of ph.near(a.x, a.z)) if (s.climbable && s.enabled && s.ref !== noLatch && (s.tag !== 'limb' || (s.r > 0.07 && grip.steep(s))) && s.bb.max.y - pos.y > 1 && s !== support && ph.sdf(s, a) < 1.5) { ph.sdfNormal(s, a, n0); if (-(n0.x * Math.sin(yaw) + n0.z * Math.cos(yaw)) > 0.45) return 'climb'; } if (api.jumpUp && api.jumpUp.rise > 0.7) return 'jumpup'; return state.push > 0.5 ? 'push' : null;
  }
  ctx.controller = api; api.teleport(L.SPAWN.x, L.SPAWN.z, null, L.SPAWN.yaw); return api;
}
const NOIN = { mx: 0, my: 0, sprint: false, jump: false, roar: false };
