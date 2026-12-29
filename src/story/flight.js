// Flying the plane. createFlight(ctx, plane) -> { update(dt, input, story), camera(dt, input), board(), leave(), ... }
// Arcade feel with honest weight: it taxies on its floats, lifts off by itself when fast enough, turns by banking, glides when the tank is dry.
// Stick up = climb (or down, see `invert`), sideways = bank. fast/slow = throttle and brake. Everything lands softly unless you really mean it.
import * as THREE from 'three';
import { clamp, lerp, damp, dampAngle, wrapAngle, smoothstep } from '../core/util.js';
import { FLY, HOME, EXIT } from './data.js';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z), DRAFT = 0.34;
const PROBES = [[0, 1.05, 2.5, 0.55], [0, 1.05, 0.6, 0.55], [0, 1.2, -2.6, 0.35], [4.4, 1.15, 0, 0.3], [-4.4, 1.15, 0, 0.3], [2.6, 0.75, 0, 0.3], [-2.6, 0.75, 0, 0.3], [1.55, 0, 1.6, 0.35], [-1.55, 0, 1.6, 0.35], [1.2, 2.2, -3.3, 0.2], [-1.2, 2.2, -3.3, 0.2]];

export function createFlight(ctx, plane, tank) {
  const g = plane.group, ph = ctx.physics, ev = ctx.events, P = ctx.player, L = ctx.layout, pos = g.position, vel = V(), fwd = V(0, 0, 1), a = V(), b = V(), c = V(), q = new THREE.Quaternion(), e = new THREE.Euler(0, 0, 0, 'YXZ'), sound = (n, p, o) => ctx.audio?.play?.(n, p, o);
  const S = { mode: 'parked', flying: false, speed: 0, yaw: HOME.yaw, pitch: 0, bank: 0, throttle: 0, agl: 0, home: true, velocity: vel, forward: fwd, turnSide: 1, dry: false, wet: 0, air: 0, edge: 0, stall: 0, invert: false, auto: null, afloat: false, engine: false, wake: 0 };
  // what she can walk on, bump into and hide the camera behind while it stands still
  const solids = [{ type: 'capsule', a: V(0, 0.98, -2.2), b: V(0, 1.02, 2.3), r: 0.45, k: 1 }, { type: 'box', c: V(0, 0.8, 0), half: V(1.6, 0.11, 0.8), k: 2 }, { type: 'box', c: V(3.2, 0.98, -0.05), half: V(1.7, 0.09, 0.62), r: 0.26, k: 2 }, { type: 'box', c: V(-3.2, 0.98, -0.05), half: V(1.7, 0.09, 0.62), r: -0.26, k: 2 }, { type: 'capsule', a: V(1.55, -0.04, -1.8), b: V(1.55, -0.04, 2.3), r: 0.28 }, { type: 'capsule', a: V(-1.55, -0.04, -1.8), b: V(-1.55, -0.04, 2.3), r: 0.28 }].map((s) => ({ s, st: ph.addStatic(s.type === 'box' ? { type: 'box', c: V(), half: s.half, q: new THREE.Quaternion() } : { type: 'capsule', a: V(), b: V(), r: s.r }, { tag: 'plane', ref: { id: 'plane' } }) }));
  function solid(on) { g.updateMatrixWorld(true); for (const { s, st } of solids) { st.enabled = on; if (st.body) st.body.collisionFilterMask = on ? -1 : 0; if (!on) continue; if (s.type === 'box') { st.c.copy(s.c).applyMatrix4(g.matrixWorld); g.getWorldQuaternion(st.q); if (s.r) st.q.multiply(q.setFromAxisAngle(a.set(0, 0, 1), s.r)); } else { st.a.copy(s.a).applyMatrix4(g.matrixWorld); st.b.copy(s.b).applyMatrix4(g.matrixWorld); } ph.moveStatic(st, {}); } }
  const mine = (s) => s.tag === 'plane';
  /** Height the plane's waterline rests at here, and what carries it. */
  const rest = (x, z) => { const gy = ph.groundY(x, z) + DRAFT, wl = ph.waterAt(x, z); S.afloat = wl > gy - 0.12; return S.afloat ? wl : gy; };
  function smoothRest(dt) { const f = Math.sin(S.yaw), h = Math.cos(S.yaw), y0 = rest(pos.x + f * 1.9, pos.z + h * 1.9), y1 = rest(pos.x - f * 1.7, pos.z - h * 1.7), y2 = rest(pos.x + h * 1.6, pos.z - f * 1.6), y3 = rest(pos.x - h * 1.6, pos.z + f * 1.6); return { y: (y0 + y1 + y2 + y3) / 4, p: Math.atan2(y0 - y1, 3.6), r: Math.atan2(y3 - y2, 3.2) }; }
  const pose = () => { g.quaternion.setFromEuler(e.set(-S.pitch, S.yaw, S.bank)); };
  function home() { S.mode = 'parked'; S.home = true; S.flying = false; S.speed = 0; S.yaw = HOME.yaw; S.bank = 0; S.throttle = 0; S.engine = false; vel.set(0, 0, 0); pos.set(HOME.x, 0, HOME.z); const h = smoothRest(0); pos.y = h.y; S.pitch = h.p; S.bank = -h.r; pose(); solid(true); }

  // ================================================================ in the air and on the water
  const spray = (n, k = 1) => { const p = ctx.weather?.particles; if (!p) return; for (let i = 0; i < n; i++) for (const sd of [-1.55, 1.55]) { a.set(sd + (Math.random() - 0.5) * 0.3, -0.1, -0.6 - Math.random() * 1.4).applyMatrix4(g.matrixWorld); const out = Math.sign(sd) * (0.6 + Math.random() * 1.6) * k; p.spawn(p.KIND.DROP, a.x, a.y + 0.05, a.z, vel.x * 0.55 + fwd.z * out, (0.9 + Math.random() * 1.9) * k, vel.z * 0.55 - fwd.x * out, 0.9, 0.035, 0.012, 0.88, 0.96, 1, 0.75); if (i % 3 === 0) p.spawn(p.KIND.PUFF, a.x, a.y + 0.1, a.z, vel.x * 0.3 + fwd.z * out * 0.4, 0.5, vel.z * 0.3 - fwd.x * out * 0.4, 0.9, 0.16, 0.7, 0.9, 0.96, 1, 0.22); } };
  const smoke = (n = 1) => { const p = ctx.weather?.particles; if (p) for (let i = 0; i < n; i++) { a.set((Math.random() - 0.5) * 0.7, 1.05, 2.2).applyMatrix4(g.matrixWorld); p.spawn(p.KIND.PUFF, a.x, a.y, a.z, vel.x * 0.35 + Math.random() - 0.5, 0.7, vel.z * 0.35 + Math.random() - 0.5, 1.4, 0.18, 0.9, 0.32, 0.32, 0.34, 0.5); } };
  function hit() { // the first solid thing any part of the plane is inside of
    g.updateMatrixWorld(true); for (const [x, y, z, r] of PROBES) { a.set(x, y, z).applyMatrix4(g.matrixWorld); for (const s of ph.near(a.x, a.z)) { if (!s.enabled || s.dyn || mine(s) || s.tag === 'perch' || s.tag === 'limb' && s.r < 0.16) continue; if (s.type === 'capsule' && Math.max(s.r, s.r2) < 0.07) continue; if (ph.sdf(s, a) < r) return s; } if (y > 0.5 && a.y - r < ph.groundY(a.x, a.z)) return 'ground'; } return null; }
  function crash(what) { S.mode = 'crash'; S.t = 0; S.flying = false; S.engine = false; S.spin = (Math.random() < 0.5 ? -1 : 1) * 1.6; vel.multiplyScalar(-0.16); vel.y = 2.2; smoke(14); sound('hit_wood0', pos, { gain: 1, rate: 0.55, ref: 16 }); sound('thud', pos, { gain: 0.9, rate: 0.7, ref: 16 }); ctx.cam?.shake?.(1); S.shake = 1; if (what?.tag === 'tree') ev.emit('treeShake', { tree: what.ref, dir: fwd.clone(), strength: 1.3 }); ev.emit('planeCrash', { pos: pos.clone() }); }

  function taxi(dt, I) {
    const r = smoothRest(dt), afloat = S.afloat, T = tank.level > 0; let want = 0; if (I.up > 0.05 || I.fast) want = I.fast ? 1 : clamp(I.up); if (I.up < -0.2 || I.slow) want = 0; S.throttle = damp(S.throttle, T ? want : 0, 3, dt); S.dry = !T;
    let v = S.speed; const on = afloat ? 1 : 0, stepUp = smoothstep(4, 9, v); // on the step the floats ride high and drag drops
    v += (T ? S.throttle * (afloat ? FLY.thrust : 7) : want * (afloat ? 1.1 : 0.9)) * dt; v -= (afloat ? v * lerp(0.42, 0.20, stepUp) + 0.0012 * v * v : v * 0.9 + (want ? 0 : Math.min(v / Math.max(dt, 1e-3), 2.4))) * dt; if (I.up < -0.2 || I.slow) v -= (v > 0 ? 6 : 1.4) * dt; const top = T ? (afloat ? FLY.taxi : FLY.sand) : 2.6; v = clamp(v, -1.6, Math.max(top, v - 8 * dt)); if (Math.abs(v) < 0.03 && !want && !(I.up < -0.2)) v = 0;
    S.yaw = wrapAngle(S.yaw - I.side * dt * (v < 0 ? -0.5 : lerp(0.75, 0.42, smoothstep(6, 16, v))) * (want || Math.abs(v) > 0.3 ? 1 : 0.35)); fwd.set(Math.sin(S.yaw), 0, Math.cos(S.yaw)); const nx = pos.x + fwd.x * v * dt, nz = pos.z + fwd.z * v * dt, up = rest(nx + fwd.x * 2.4 * Math.sign(v || 1), nz + fwd.z * 2.4 * Math.sign(v || 1)) - pos.y; if (up > 1.05 && !S.afloat) v = Math.min(v, 0) * 0.5; else { pos.x = nx; pos.z = nz; }
    if (!afloat && r.p > 0.12 && v > 0) v -= 5 * r.p * dt; S.speed = v; vel.set(fwd.x * v, 0, fwd.z * v); const y = r.y + (afloat ? stepUp * 0.16 : 0); pos.y = damp(pos.y, y, afloat ? 7 : 14, dt); const plow = afloat ? 0.11 * smoothstep(1.5, 5, v) * (1 - stepUp * 0.75) : 0; S.pitch = damp(S.pitch, r.p * (1 - stepUp * 0.6) + plow, 4, dt); S.bank = damp(S.bank, -r.r * (1 - stepUp * 0.6) + I.side * 0.05 * stepUp, 4, dt); S.agl = 0; S.air = 0;
    // away she goes
    if (afloat && v > FLY.lift && (I.up > 0.3 || v > FLY.lift + 4)) { S.mode = 'air'; S.flying = true; S.vy = 1.6; S.takeoffs = (S.takeoffs || 0) + 1; ev.emit('takeoff', { pos: pos.clone() }); }
    const h = v > 2.5 ? hitStill() : null; if (h) { if (v > 11) crash(h); else { S.speed = -Math.min(2, v * 0.35); sound('hit_wood1', pos, { gain: 0.5, rate: 0.8, ref: 10 }); S.shake = 0.3; } }
    if (afloat && v > 3) { S.wake += dt * v; while (S.wake > 1.1) { S.wake -= 1.1; spray(v > 9 ? 3 : 1, clamp(v / 13, 0.3, 1.25)); if (Math.random() < 0.4) ctx.water?.splash?.(pos.x - fwd.x, pos.z - fwd.z, 0.8, 0.12); } }
  }
  const hitStill = () => { const h = hit(); return h === 'ground' ? null : h; };

  function air(dt, I, story) {
    const T = tank.level > 0 && S.stall <= 0; S.dry = tank.level <= 0; S.air += dt; S.stall = Math.max(0, S.stall - dt); let up = I.up * (S.invert && S.air > 2.5 ? -1 : 1), side = I.side; // right after take-off, forward still means up
    // the edge of the world: a steady wind from outside that leans the plane homeward. The last flight may leave through the west
    const R = Math.hypot(pos.x, pos.z), out = clamp((R - FLY.edge) / (FLY.edgeHard - FLY.edge)); S.edge = story?.free ? 0 : out; if (S.edge > 0) { const hy = Math.atan2(-pos.x, -pos.z), d = wrapAngle(hy - S.yaw); if (Math.abs(d) > 0.35 || out > 0.9) side = lerp(side, clamp(-d * 1.6, -1, 1), smoothstep(0, 0.55, out)); }
    const speedT = S.dry ? 13.5 : I.fast ? FLY.fast : I.slow ? FLY.slow : FLY.cruise; S.throttle = damp(S.throttle, T ? (I.fast ? 1 : I.slow ? 0.35 : 0.68) : 0, 3, dt); let v = S.speed; v += (speedT - v) * (v < speedT ? 0.75 : 0.5) * dt - Math.sin(S.pitch) * (T ? 4.2 : 8.5) * dt; v = clamp(v, 10.5, FLY.fast + 6);
    const env = ctx.env, gust = (0.03 + env.gust * 0.05 + env.storm * 0.10), t = ctx.time.t, bx = (Math.sin(t * 1.7) + Math.sin(t * 2.9 + 1)) * 0.5 * gust, by = (Math.sin(t * 1.3 + 2) + Math.sin(t * 3.7)) * 0.5 * gust;
    const surf = Math.max(ph.groundY(pos.x, pos.z), ph.waterAt(pos.x, pos.z)), overWater = ph.waterAt(pos.x, pos.z) > ph.groundY(pos.x, pos.z) - 0.3; S.agl = pos.y - surf; const near = smoothstep(9, 1.5, S.agl);
    const bankT = side * FLY.bank * lerp(1, 0.45, near); S.bank = damp(S.bank, bankT + bx, 2.6, dt); let pitchT = up > 0 ? up * FLY.climb : up * FLY.dive; if (S.dry) pitchT = Math.min(pitchT, v > 15 ? 0.1 : -0.10); if (pos.y > FLY.ceiling) pitchT = Math.min(pitchT, (FLY.ceiling + 14 - pos.y) * 0.02); if (Math.abs(up) < 0.05 && !S.dry && !I.slow) pitchT = 0.015; if (I.slow && Math.abs(up) < 0.05) pitchT = -0.09;
    // low over water the nose comes up by itself: every shallow approach becomes a landing, only a real dive hits hard
    if (overWater && S.agl < 9 && pitchT < 0) pitchT = Math.max(pitchT, lerp(pitchT, -0.085, near * (S.pitch > -0.5 ? 1 : 0.35)));
    S.pitch = damp(S.pitch, pitchT + by, 2.4, dt); S.yaw = wrapAngle(S.yaw - Math.tan(clamp(S.bank, -1.05, 1.05)) * 9.81 / Math.max(v, 12) * 1.12 * dt); if (Math.abs(S.bank) > 0.2) S.turnSide = damp(S.turnSide, S.bank > 0 ? -1 : 1, 0.8, dt) || 1;
    const cp = Math.cos(S.pitch); fwd.set(Math.sin(S.yaw) * cp, Math.sin(S.pitch), Math.cos(S.yaw) * cp); const sinkT = fwd.y * v - (S.dry ? 1.5 : I.slow ? 0.9 : 0) - Math.abs(S.bank) * 0.5; S.vy = damp(S.vy ?? 0, sinkT, 3.4, dt); vel.set(fwd.x * v, S.vy, fwd.z * v); if (S.edge > 0.2) { vel.x -= pos.x / R * S.edge * 7; vel.z -= pos.z / R * S.edge * 7; } pos.addScaledVector(vel, dt); S.speed = v; S.home = false;
    if (T) { const k = (I.fast ? FLY.burnFast : FLY.burn) * (story?.tight ? 1 : FLY.leak) * (story?.free ? 0 : 1); const was = tank.level; tank.level = Math.max(0, tank.level - k * dt); if (was > 0 && tank.level <= 0) { ev.emit('dry', {}); sound('hit_stone1', pos, { gain: 0.5, rate: 0.6, ref: 14 }); smoke(5); } else if (was > 0.15 && tank.level <= 0.15) ev.emit('low', {}); }
    // touching down
    const r = smoothRest(dt), y = r.y; if (pos.y < y + 0.05) {
      const sink = -S.vy, soft = S.afloat && sink < FLY.hard && S.pitch > -0.55;
      if (S.afloat) { if (S.air < 0.6 && S.vy > -1) { pos.y = y + 0.05; S.vy = Math.max(S.vy, 0.4); return; } S.mode = 'taxi'; S.flying = false; pos.y = y - Math.min(0.3, sink * 0.05); const k = clamp(sink / 9, 0.15, 1.2); ev.emit('splash', { pos: a.copy(pos).setY(y).clone(), strength: k }); spray(8 + k * 14, 0.8 + k * 0.7); S.shake = k * 0.6; if (soft) { S.speed = v * 0.86; ev.emit('landing', { pos: pos.clone(), sink, water: true }); } else { S.speed = v * 0.3; S.stall = 1.6; tank.level = Math.max(0, tank.level - 0.04); smoke(8); S.pitch = -0.2; sound('splashBig', pos, { gain: 1, rate: 0.7, ref: 16 }); ev.emit('hardLanding', { pos: pos.clone() }); } S.vy = 0; return; }
      const flat = ph.groundY(pos.x + fwd.x * 6, pos.z + fwd.z * 6) - ph.groundY(pos.x, pos.z); if (sink < 5.5 && flat < 1.3 && v < 24) { S.mode = 'taxi'; S.flying = false; pos.y = y; S.speed = v * 0.7; S.vy = 0; S.shake = 0.5; sound('thud', pos, { gain: 0.7, rate: 0.8, ref: 12 }); ev.emit('landing', { pos: pos.clone(), sink, water: false }); return; } crash('ground'); return;
    }
    const h = hit(); if (h && S.air > 0.5) crash(h);
  }
  function crashing(dt) { S.t += dt; vel.y -= 9.81 * dt; pos.addScaledVector(vel, dt); const y = rest(pos.x, pos.z); if (pos.y < y) { if (vel.y < -2) { if (S.afloat) ev.emit('splash', { pos: pos.clone(), strength: 0.9 }); else sound('thud', pos, { gain: 0.6, rate: 0.7, ref: 12 }); } pos.y = y; vel.multiplyScalar(0.4); vel.y = Math.abs(vel.y) * 0.3; } S.yaw += S.spin * dt * Math.max(0, 1 - S.t * 0.7); S.bank = damp(S.bank, 0.25, 3, dt); S.pitch = damp(S.pitch, -0.12, 3, dt); if (Math.random() < dt * 14) smoke(1); }

  // ================================================================ chase camera
  const eye = V(), look = V(), up = V(0, 1, 0), m = new THREE.Matrix4(), qF = new THREE.Quaternion(), ray = { t: 0, point: V(), s: null }; let cy = 0, cp = 0.14, oy = 0, op = 0, idle = 9, dist = 9, mix = 1, first = true, fov = 60; const p0 = V(), q0 = new THREE.Quaternion();
  function camera(dt, I = {}) {
    const cam = ctx.camera, port = cam.aspect < 1, lx = I.lookX || 0, ly = I.lookY || 0, looking = Math.abs(lx) + Math.abs(ly) > 0.02 || I.dragX || I.dragY; idle = looking ? 0 : idle + dt; oy = wrapAngle(oy - lx * 2.6 * dt - (I.dragX || 0)); op = clamp(op + ly * 1.6 * dt + (I.dragY || 0), -0.75, 1.0); I.dragX = I.dragY = 0; if (idle > 1.1) { const k = smoothstep(1.1, 2.4, idle) * 2.4; oy *= Math.exp(-k * dt); op *= Math.exp(-k * dt); }
    if (first) { cy = S.yaw; cp = 0.2; first = false; } cy = dampAngle(cy, S.yaw - S.bank * 0.10, S.mode === 'crash' ? 0.5 : S.flying ? 3.1 : 2.2, dt); cp = damp(cp, S.flying ? 0.17 - S.pitch * 0.72 : 0.20, 2.6, dt);
    const base = (port ? 10.6 : 8.2) * (S.flying ? 1 : 0.92) + S.speed * 0.045, yaw = cy + oy, pit = clamp(cp + op, -0.7, 1.35); dist = damp(dist, base, 2, dt); look.copy(pos).addScaledVector(fwd, S.flying ? 1.6 : 0.6); look.y += 1.55; b.set(-Math.sin(yaw) * Math.cos(pit), Math.sin(pit), -Math.cos(yaw) * Math.cos(pit)); let d = dist; if (ph.raycast(look, b, dist, 0.35, (s) => !s.dyn && !mine(s) && !(s.type === 'capsule' && s.r < 0.3), ray)) d = Math.max(2.4, ray.t); eye.copy(look).addScaledVector(b, d); const floor = Math.max(ph.groundY(eye.x, eye.z), ph.waterAt(eye.x, eye.z)) + 0.7; if (eye.y < floor) eye.y = floor;
    m.lookAt(eye, look, up); qF.setFromRotationMatrix(m); qF.multiply(q.setFromAxisAngle(a.set(0, 0, 1), S.bank * -0.26 * (1 - Math.min(1, Math.abs(oy))))); S.shake = damp(S.shake || 0, ctx.env.storm * 0.35 * (S.flying ? 1 : 0), 3, dt); if (S.shake > 0.01) { const t = ctx.time.t * 33; qF.multiply(q.setFromEuler(e.set(Math.sin(t) * 0.014 * S.shake, Math.sin(t * 1.3 + 1) * 0.014 * S.shake, Math.sin(t * 0.8) * 0.012 * S.shake))); }
    if (mix < 1) { mix = Math.min(1, mix + dt / 1.3); const k = mix * mix * (3 - 2 * mix); cam.position.lerpVectors(p0, eye, k); cam.quaternion.slerpQuaternions(q0, qF, k); } else { cam.position.copy(eye); cam.quaternion.copy(qF); }
    fov = damp(fov, (port ? 76 : 60) + 11 * smoothstep(16, 30, S.speed), 2.5, dt); if (Math.abs(cam.fov - fov) > 0.03) { cam.fov = fov; cam.updateProjectionMatrix(); }
  }

  // ================================================================ engine sound: two detuned saws and a pulse of noise through a filter
  let snd = null; function engine(dt) {
    const G = ctx.audio?.graph?.(); if (!G) return; if (!snd) { if (plane.rpm < 0.02) return; const ac = G.ac, out = ac.createGain(), f = ac.createBiquadFilter(), am = ac.createGain(), lfo = ac.createOscillator(), lg = ac.createGain(); f.type = 'lowpass'; f.Q.value = 0.8; out.gain.value = 0; am.gain.value = 0.7; lg.gain.value = 0.3; lfo.type = 'sawtooth'; lfo.connect(lg); lg.connect(am.gain); const o = [0, 7, -12].map((d, i) => { const s = ac.createOscillator(); s.type = i === 2 ? 'square' : 'sawtooth'; s.detune.value = d * (i === 2 ? 100 : 1); const v = ac.createGain(); v.gain.value = i === 2 ? 0.35 : 0.3; s.connect(v); v.connect(am); s.start(); return s; }); am.connect(f); f.connect(out); out.connect(G.sfx); lfo.start(); const wg = ac.createGain(), wf = ac.createBiquadFilter(); wf.type = 'bandpass'; wf.frequency.value = 700; wf.Q.value = 0.5; wg.gain.value = 0; if (G.buf.pink) { const n = ac.createBufferSource(); n.buffer = G.buf.pink; n.loop = true; n.connect(wf); wf.connect(wg); wg.connect(G.sfx); n.start(); } snd = { ac, out, f, lfo, o, wg, wf }; }
    const t = snd.ac.currentTime, r = plane.rpm, set = (p, v, k = 0.09) => p.setTargetAtTime(v, t, k), dc = ctx.camera.position.distanceTo(pos), near = 1 / (1 + Math.max(0, dc - 8) * 0.06); set(snd.out.gain, r < 0.02 ? 0 : (0.055 + 0.10 * r) * near); set(snd.f.frequency, 260 + 900 * r + 400 * S.throttle); snd.o.forEach((o) => set(o.frequency, 34 + 58 * r)); set(snd.lfo.frequency, 11 + 24 * r); set(snd.wg.gain, S.flying ? clamp(S.speed / 30) * 0.20 * near : 0, 0.3); set(snd.wf.frequency, 420 + S.speed * 26, 0.3);
  }

  const api = {
    state: S, pos, home, solid, camera, smoke, spray, pose, crash,
    board() { S.home = false; S.mode = 'taxi'; S.engine = tank.level > 0; solid(false); first = true; oy = op = 0; idle = 9; mix = 0; p0.copy(ctx.camera.position); q0.copy(ctx.camera.quaternion); dist = 8; if (S.engine) { sound('hit_wood1', pos, { gain: 0.35, rate: 0.6, ref: 10 }); smoke(5); } },
    leave() { S.mode = 'parked'; S.engine = false; S.throttle = 0; S.speed = 0; vel.set(0, 0, 0); solid(true); },
    /** I: {up, side, fast, slow}. Called every frame, aboard or not. */
    update(dt, I, story) {
      if (S.mode === 'taxi') taxi(dt, I); else if (S.mode === 'air') air(dt, I, story); else if (S.mode === 'crash') crashing(dt); else if (S.mode === 'parked') { const y0 = pos.y; const r = smoothRest(dt); if (S.afloat || Math.abs(r.y - y0) > 0.01) { pos.y = damp(pos.y, r.y, 5, dt); S.pitch = damp(S.pitch, r.p, 3, dt); S.bank = damp(S.bank, -r.r, 3, dt); pose(); if (P.pos.distanceToSquared(pos) < 900) solid(true); } }
      if (S.mode !== 'parked' && S.mode !== 'film') pose(); plane.update(dt, S.engine && tank.level > 0 && S.stall <= 0 ? 0.32 + 0.68 * S.throttle : S.flying ? 0.16 : 0); engine(dt); g.updateMatrixWorld(true);
    },
  };
  home(); return api;
}
