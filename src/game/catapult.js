// Folding skinny trees and flinging things with them.
// Run or jump at a sapling: she leaps on, climbs, and her weight folds it to the ground. She turns round and holds the tip down.
//   Empty mouth: walk off (or jump) and it whips back up behind her.
//   Something in her mouth: she lays it in the crown by herself. Left stick turns the aim, pulling back bends the tree further, the button (or Jump) lets it fly.
// Speed comes out of the spring itself: the bend stores the energy, the load's mass slows it down. The dotted arc is the same physics run ahead of time.
import * as THREE from 'three';
import { clamp, lerp, damp, dampAngle, smoothstep } from '../core/util.js';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z), UP = V(0, 1, 0);
export const CATA = { weight: 60, seat: 0.8, min: 0.8, aim: 1.15, dots: 30, letGoAt: 0.62, top: 25 }; // letGoAt = tan of the climb angle at which the load leaves the crown

export async function createCatapult(ctx) {
  const { physics: ph, events: ev, player: P } = ctx, sap = ctx.saplings, Stem = sap.Stem, a = V(), b = V(), c = V(), T = V(), R = V(), X = V(), tn = { x: 0, y: 0 }, m4 = new THREE.Matrix4(), eu = new THREE.Euler(0, 0, 0, 'YXZ'), gA = { y: 0, n: V(), s: null };
  let t = null, phase = '', s = 0, time = 0, hx = 0, hz = 1, pow = 0, fold = 2.3, load = null, press = 0, cool = 0, block = null, watch = null, watchT = 0, stepOff = 0, loadK = 0, spd = 0, seen = false; const from = V(), fromQ = new THREE.Quaternion();

  // ---------------------------------------------------------------- aiming arc: dots and a landing ring, drawn with the water and mist layer
  const dotM = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.5, 2.2, 3.2), transparent: true, opacity: 0.8, depthWrite: false, depthTest: false }), dots = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 8, 6), dotM, CATA.dots), ring = new THREE.Mesh(new THREE.RingGeometry(0.42, 0.56, 36).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: new THREE.Color(0.5, 2.2, 3.2), transparent: true, opacity: 0.75, depthWrite: false, depthTest: false, side: THREE.DoubleSide }));
  const mark = new THREE.Mesh(new THREE.ConeGeometry(0.34, 0.8, 4).rotateX(Math.PI).translate(0, 0.4, 0), ring.material); // an arrow over the spot: from low down the ring alone is only a thin line
  dots.frustumCulled = false; for (const o of [dots, ring, mark]) { o.layers.set(ctx.LAYER.FX); o.visible = false; ctx.scene.add(o); }
  const ghost = new Stem(4, 0.035), g1 = V(), g2 = V(), arc = [], land = { p: V(), n: V(0, 1, 0), d: 0 };
  /** Let a copy of the tree go and see how the load leaves it. Returns speed; p0 and v0 are filled (relative to the tree). */
  function shoot(S, mass, p0, v0) { S.cargo = mass; S.cs = CATA.seat; S.w = 0; S.vx = S.vz = S.px = S.pz = S.qx = S.qz = 0; S.ex = S.ez = 0; const h = 1 / 120; S.nodes(); S.at(CATA.seat, g1); for (let i = 0; i < 200; i++) { S.step(h, 0.3); S.nodes(); S.at(CATA.seat, g2); v0.subVectors(g2, g1).multiplyScalar(1 / h); g1.copy(g2); if (gone(v0, S)) break; } p0.copy(g2); return cap(v0).length(); }
  const cap = (v) => (v.length() > CATA.top ? v.setLength(CATA.top) : v);
  const gone = (v, S) => { const vh = Math.hypot(v.x, v.z); return (vh > 1 && v.y < vh * CATA.letGoAt) || Math.hypot(S.tx, S.tz) < 0.35; };
  function preview(mass, r) {
    ghost.copy(t.stem); ghost.tx = hx * bendNow(); ghost.tz = hz * bendNow(); shoot(ghost, mass, a, b); spd = b.length(); a.x += t.x; a.y += t.y; a.z += t.z; arc.length = 0; const h = 1 / 30, dmp = Math.pow(1 - 0.06, h); let hit = false;
    for (let i = 0; i < 200 && !hit; i++) { if (i % 2 === 0) arc.push(a.x, a.y, a.z); b.y -= 9.82 * h; b.multiplyScalar(dmp); a.addScaledVector(b, h); const g = Math.max(ph.groundY(a.x, a.z), ph.waterAt(a.x, a.z)); if (a.y < g + r) { a.y = g + 0.04; hit = true; const n = ctx.layout.normal(a.x, a.z); land.n.set(n[0], n[1], n[2]); } else if (i > 6 && i % 2) for (const q of ph.near(a.x, a.z)) if (q.enabled && q.rigid && ph.sdf(q, a) < r) { hit = true; land.n.copy(UP); break; } }
    land.p.copy(a); land.d = Math.hypot(a.x - t.x, a.z - t.z); const n = arc.length / 3; for (let i = 0; i < CATA.dots; i++) { const f = ((i + ((ctx.time.t * 1.6) % 1)) / CATA.dots) * (n - 1), j = Math.min(n - 2, Math.floor(f)), k = f - j, o = Math.max(0, j) * 3, e = Math.min(1, i / 3, (CATA.dots - i) / 4) * 0.05 * (1 + 0.07 * f); m4.makeScale(e, e, e); m4.setPosition(lerp(arc[o], arc[o + 3] ?? arc[o], k), lerp(arc[o + 1], arc[o + 4] ?? arc[o + 1], k), lerp(arc[o + 2], arc[o + 5] ?? arc[o + 2], k)); dots.setMatrixAt(i, m4); }
    dots.instanceMatrix.needsUpdate = true; dots.visible = ring.visible = mark.visible = true; ring.position.copy(land.p).addScaledVector(land.n, 0.06); ring.quaternion.setFromUnitVectors(UP, land.n); ring.scale.setScalar(1 + 0.12 * Math.sin(ctx.time.t * 5) + land.d * 0.035); mark.position.copy(ring.position); mark.position.y += 0.35 + 0.2 * Math.sin(ctx.time.t * 5) + land.d * 0.012; mark.scale.setScalar(0.8 + land.d * 0.045); mark.rotation.y = ctx.time.t * 1.6;
  }
  const bendNow = () => fold * lerp(CATA.min, 1, pow);

  // ---------------------------------------------------------------- she on the tree. The controller hands her over while `ride` is mounted
  const ride = {
    step(h, input, me) {
      time += h; const S = t.stem;
      if (phase === 'up') { // climbing it down
        const k = Math.min(1, time / 0.25); s = Math.min(1 - 0.62 / t.h, s + (2.5 + spd * 0.12) * h / t.h * k); const B = Math.hypot(S.tx, S.tz); S.w = CATA.weight * (0.35 + 0.65 * k) * (1 + smoothstep(1.0, 2.0, time) * 1.6); S.ws = s; if (B > 0.3) { const e = 1 - Math.exp(-3 * h); hx = lerp(hx, S.tx / B, e); hz = lerp(hz, S.tz / B, e); const l = Math.hypot(hx, hz) || 1; hx /= l; hz /= l; }
        { const want = clamp(time * 1.9, 0, 1.25), al = S.tx * hx + S.tz * hz, f = clamp((want - al) * 60 - (S.vx * hx + S.vz * hz) * 9, 0, 40) * h; if (B < 1.3) { S.vx += hx * f; S.vz += hz * f; } } // she throws her weight to the far side, so it starts to give at once
        if ((me.jump || (input.my || 0) < -0.7) && time > 0.25 && B < 1.6) return leaveUp(me);
        t.curve(s, c); t.turn(s, tn); const A = Math.hypot(tn.x, tn.y), si = Math.sin(A), co = Math.cos(A), along = tn.x * hx + tn.y * hz, dx = A > 0.3 && along > 0 ? tn.x / A : hx, dz = A > 0.3 && along > 0 ? tn.y / A : hz; T.set(dx * si, co, dz * si); R.set(-dx * co, si, -dz * co); X.crossVectors(R, T).normalize(); m4.makeBasis(X, R, T); me.q.setFromRotationMatrix(m4); me.pos.copy(c).addScaledVector(R, 0.04); const gy = ph.groundY(me.pos.x, me.pos.z) + 0.05; if (me.pos.y < gy) me.pos.y = gy; me.yaw = Math.atan2(dx, dz);
        fold = t.foldTo(hx, hz); if (B > fold * 0.93 || (B > 1.25 && c.y - ph.groundY(c.x, c.z) < 0.42)) down(me); else if (time > 4) return leaveUp(me);
      } else { // holding the tip down, facing back over the tree
        const mx = Math.abs(input.mx || 0) > 0.12 ? input.mx : 0, my = Math.abs(input.my || 0) > 0.15 ? input.my : 0; stepOff = me.mag > 0.4 && !load && !ctx.carry?.held ? stepOff + h : 0; if (me.jump) return fire(true); if (stepOff > 0.12 && time > 0.3) return walkOff(me);
        if (load || ctx.carry?.held) { const w = -mx * Math.abs(mx) * CATA.aim * h, cs = Math.cos(w), sn = Math.sin(w), x = hx * cs + hz * sn; hz = hz * cs - hx * sn; hx = x; pow = clamp(pow - my * 0.85 * h); } fold = damp(fold, t.foldTo(hx, hz), 10, h);
        place(me, h);
      }
    },
    pose(st) { if (phase === 'up') { st.mode = 'climb'; st.climbV = 2.2; st.climbSide = 0; st.trunkR = 0.1; st.speed = 0; st.turn = 0; } else { st.crouch = Math.max(st.crouch, 0.35 + 0.3 * pow); st.slopeRoll = 0; } },
    cancel() { reset(); },
  };
  function place(me, h) {
    t.curve(0.96, a); const yaw = Math.atan2(-hx, -hz); b.set(a.x + hx * 0.36, 0, a.z + hz * 0.36); const y = ph.groundAt(b.x, b.z, Math.max(a.y, ph.groundY(b.x, b.z)) + 0.4, 0.5, gA).y, yf = ph.groundY(b.x - hx * 0.4, b.z - hz * 0.4), yb = ph.groundY(b.x + hx * 0.45, b.z + hz * 0.45); if (h) { me.pos.x = b.x; me.pos.z = b.z; me.pos.y = damp(me.pos.y, y, 22, h); } else me.pos.set(b.x, y, b.z);
    me.yaw = yaw; me.q.setFromEuler(eu.set(-clamp(Math.atan2(yf - yb, 0.85) + 0.1 * (1 - pow), -0.7, 0.7), yaw, 0));
  }
  /** The tip is on the ground: swing round to face the way it will fly. */
  function down(me) { phase = 'pin'; time = 0; pow = 0.55; const S = t.stem; S.w = 0; t.held = true; t.hold = (h) => S.pull(hx * bendNow(), hz * bendNow(), h, 12); place(me, 0); ctx.controller.remount('ground', 0.4, 0.42); ev.emit('saplingDown', { tree: t, speed: 3 }); ev.emit('land', { pos: P.pos, strength: 0.5 }); ctx.audio?.play?.('creak', c, { gain: 0.5, rate: 0.9, ref: 6 }); }
  function free() { if (!t) return; const S = t.stem; S.w = 0; t.held = false; t.hold = null; t.shake = 1; block = t; cool = 0.9; }
  function reset() { if (!t) return; if (load) { ctx.carry.fling(load.it, load.it.object.position, load.it.object.quaternion, V(0, 0.5, 0), { dropped: true }); load = null; } free(); t.busy = 0; t.stem.cargo = 0; t = null; phase = ''; dots.visible = ring.visible = mark.visible = false; }
  function leaveUp(me) { const l = Math.hypot(R.x, R.z); const dx = l > 0.2 ? R.x / l : -hx, dz = l > 0.2 ? R.z / l : -hz, tree = t; free(); tree.push(-dx, -dz, 1.2); tree.busy = 0; t = null; phase = ''; me.pos.x += dx * 0.4; me.pos.z += dz * 0.4; const y = Math.atan2(dx, dz); me.yaw = y; ctx.controller.dismount({ mode: 'air', yaw: y, vel: V(dx * 4.6, 4.2, dz * 4.6), dur: 0.22 }); ev.emit('jump', { pos: P.pos }); }
  function walkOff(me) { const tree = t; whip(tree); free(); tree.busy = 0; t = null; phase = ''; ctx.controller.dismount({ mode: 'ground', yaw: me.yaw, dur: 0.12, arc: 0 }); }
  function whip(tree) { tree.curve(0.8, a); ctx.audio?.play?.('whip', a, { gain: 0.75, rate: 0.9 + Math.random() * 0.2, ref: 8, rev: 0.2 }); ctx.audio?.play?.('rustle', a, { gain: 0.5, rate: 1.2, ref: 7 }); ev.emit('saplingUp', { tree }); const p = ctx.weather?.particles; if (p) for (let i = 0; i < 7; i++) p.spawn(p.KIND.LEAF, a.x + (Math.random() - 0.5), a.y + Math.random() * 0.5, a.z + (Math.random() - 0.5), -hx * 3 + (Math.random() - 0.5) * 2, 2.5 + Math.random() * 2, -hz * 3 + (Math.random() - 0.5) * 2, 1.8, 0.07, 0.05, 0.3, 0.5, 0.12, 1); }
  /** Let go. With a load in the crown it flies; the load leaves when the arm's own motion says so. */
  function fire(hop) {
    if (!t) return; const tree = t, L = load, S = tree.stem, dx = hx, dz = hz; load = null; if (L) { S.cargo = L.it.mass || 1; S.cs = CATA.seat; S.vx = S.vz = 0; const last = V(); tree.curve(CATA.seat, last); const v = V(), p = V(), n = V(); let tt = 0; watch = L.it; watchT = 0;
      tree.onStep = (h) => { tt += h; S.nodes(); tree.curve(CATA.seat, p); v.subVectors(p, last).multiplyScalar(1 / h); last.copy(p); seat(tree, L.it, n); L.it.object.position.copy(n); if (!gone(v, S) && tt < 1.2) return true; S.cargo = 0; tree.busy = 0; cap(v); ctx.carry.fling(L.it, n, L.it.object.quaternion, v, { launched: true }); ev.emit('launch', { item: L.it, pos: n.clone(), vel: v.clone(), tree }); ctx.cam?.shake?.(0.35); ctx.audio?.play?.('swish', n, { gain: 0.7, rate: 0.8, ref: 9 }); return false; }; }
    whip(tree); free(); if (!L) tree.busy = 0; t = null; phase = ''; dots.visible = ring.visible = mark.visible = false; ctx.controller.dismount(hop ? { mode: 'air', yaw: Math.atan2(-dx, -dz), vel: V(dx * 2.2, 3.6, dz * 2.2), dur: 0.16 } : { mode: 'ground', yaw: Math.atan2(-dx, -dz), vel: V(dx * 0.8, 0, dz * 0.8), dur: 0.14, arc: 0.02 });
  }
  /** Where the load sits in the crown. */
  function seat(tree, it, out) { tree.curve(CATA.seat, out); tree.turn(CATA.seat, tn); const A = Math.hypot(tn.x, tn.y), k = A > 0.02 ? 1 / A : 0; out.x += -tn.x * k * Math.cos(A) * (it.r + 0.03); out.y += Math.max(0.15, Math.sin(A)) * (it.r + 0.03); out.z += -tn.y * k * Math.cos(A) * (it.r + 0.03); return out; }

  // ---------------------------------------------------------------- getting on
  function mount(tree, speed) {
    t = tree; tree.busy = 1; phase = 'up'; time = 0; spd = clamp(speed, 0, 10); const dx = tree.x - P.pos.x, dz = tree.z - P.pos.z, l = Math.hypot(dx, dz) || 1; hx = dx / l; hz = dz / l; const fx = Math.sin(P.yaw), fz = Math.cos(P.yaw); hx = hx * 0.5 + fx * 0.5; hz = hz * 0.5 + fz * 0.5; const q = Math.hypot(hx, hz) || 1; hx /= q; hz /= q; s = clamp((P.pos.y - tree.y + 0.75) / tree.h, 0.16, 0.55); load = null; stepOff = 0;
    const S = tree.stem; S.vx += hx * (0.5 + spd * 0.16); S.vz += hz * (0.5 + spd * 0.16); tree.shake = 1; ctx.controller.mount(ride, { mode: 'climb', dur: 0.24, arc: 0.12 }); ev.emit('climbStart', { s: tree.s }); ctx.audio?.play?.('rustle', P.pos, { gain: 0.4, rate: 1, ref: 7 }); ctx.audio?.play?.('creak', P.pos, { gain: 0.35, rate: 1.15, ref: 6, delay: 0.25 });
  }
  function look(dt, input) {
    if (t || cool > 0 || (P.mode !== 'ground' && P.mode !== 'air')) { press = 0; return; } const air = P.mode === 'air', mag = Math.hypot(input.mx || 0, input.my || 0), v = ctx.controller.vel, sp = Math.hypot(v.x, v.z); if (mag < 0.3 && !(air && sp > 1)) { press = 0; block = null; return; }
    const cy = input.camYaw ?? ctx.cam?.yaw ?? P.yaw; let wx = Math.sin(cy) * (input.my || 0) - Math.cos(cy) * (input.mx || 0), wz = Math.cos(cy) * (input.my || 0) + Math.sin(cy) * (input.mx || 0); if (air && mag < 0.3) { wx = v.x; wz = v.z; } const l = Math.hypot(wx, wz) || 1; wx /= l; wz /= l; const reach = (air ? 1.15 : 1.0) + sp * 0.07, tree = sap.near(P.pos.x + Math.sin(P.yaw) * 0.2, P.pos.z + Math.cos(P.yaw) * 0.2, reach + 0.3);
    if (!tree || tree === block || tree.busy || tree.bend > 0.9 || Math.abs(P.pos.y - tree.y) > 2.2) { press = 0; if (block && Math.hypot(block.x - P.pos.x, block.z - P.pos.z) > 1.8) block = null; return; }
    const dx = tree.x - P.pos.x, dz = tree.z - P.pos.z, al = dx * wx + dz * wz, side = Math.abs(dx * wz - dz * wx), face = Math.sin(P.yaw) * wx + Math.cos(P.yaw) * wz; if (al > 0 && al < reach && side < 0.34 && face > 0.6) { press += dt; if (press > (sp > 3 || air ? 0 : 0.12)) mount(tree, sp); } else press = 0;
  }
  const api = {
    get tree() { return t; }, get phase() { return phase; }, get load() { return load?.it || null; }, get power() { return pow; }, get heading() { return Math.atan2(-hx, -hz); }, land, get speed() { return spd; }, get aiming() { return dots.visible; },
    /** True when a tap on the button launches. */
    get ready() { return phase === 'pin' && !!load && loadK >= 1; },
    /** The button: launches when loaded. Returns true if the tap was used. */
    tap() { if (phase !== 'pin') return phase === 'up'; if (load) { if (loadK >= 1) fire(false); return true; } return false; },
    release: () => fire(false), mount,
    /** Before the controller: decide whether she jumps on a tree. */
    before(dt, input) { cool -= dt; if (!ctx.carry) return; look(dt, input); },
    /** After pose and carry: the load rides in the crown, the arc is drawn, the camera looks where it will go. */
    update(dt, input) {
      if (t && phase === 'pin') { const it = ctx.carry.held; if (it && !load && time > 0.42) { if (!seen) { seen = true; const on = t; ctx.pose.reach(() => (t === on ? seat(on, it, X) : null), { sec: 0.5, at: 0.5, open: 0 }); } if (time > 0.66) { from.copy(it.object.position); fromQ.copy(it.object.quaternion); ctx.carry.hand(); load = { it }; loadK = 0; ctx.audio?.play?.('rustle', from, { gain: 0.3, rate: 1.4, ref: 5 }); } } if (!it && !load) seen = false;
        if (load) { loadK = Math.min(1, loadK + dt / 0.22); seat(t, load.it, a); load.it.object.position.lerpVectors(from, a, loadK * loadK * (3 - 2 * loadK)); if (load.it.body) load.it.body.position.copy(load.it.object.position); load.it.onHold?.(load.it, dt); if (loadK >= 1) preview(load.it.mass || 1, load.it.r); }
        const cam = ctx.cam, busy = Math.abs(input.lookX || 0) + Math.abs(input.lookY || 0) > 0.02 || input.dragX || input.dragY || input.lookHeld; if (cam && !busy && time > 0.15) { cam.yaw = dampAngle(cam.yaw, Math.atan2(-hx, -hz) + (load ? 0.2 : 0.1), load || it ? 5 : 2.2, dt); cam.pitch = damp(cam.pitch, load ? 0.33 : 0.17, 3, dt); } } else seen = false;
      if (watch) { watchT += dt; const o = watch.object.position, cam = ctx.cam, busy = Math.abs(input.lookX || 0) + Math.abs(input.lookY || 0) > 0.02 || input.dragX || input.dragY || input.lookHeld || Math.hypot(input.mx || 0, input.my || 0) > 0.3; if (watchT > 3.2 || busy || (watchT > 0.8 && watch.body && watch.body.velocity.length() < 0.6)) watch = null; else if (cam && watchT > 0.25) { const dx = o.x - P.pos.x, dz = o.z - P.pos.z, d = Math.hypot(dx, dz) || 1; cam.yaw = dampAngle(cam.yaw, Math.atan2(dx, dz), 4, dt); cam.pitch = damp(cam.pitch, clamp(-Math.atan2(o.y - P.pos.y - 1, d) * 0.5 + 0.08, -0.09, 0.25), 4, dt); } }
    },
  };
  ctx.catapult = api; return api;
}
