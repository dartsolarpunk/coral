// Third-person spring arm with collision, auto-recentre, climbing view, speed FOV, and the slow drift behind the title screen.
// Reads input.lookX/lookY (rates -1..1, already curved), input.dragX/dragY (radians since last frame, consumed here), input.lookHeld (that finger is still down), input.zoom (consumed).
import * as THREE from 'three';
import { clamp, lerp, damp, dampAngle, smoothstep, wrapAngle } from '../core/util.js';
import { createFirstPerson, EYES } from './firstperson.js';

export const CAM = { dist: 3.6, min: 1.7, max: 7.5, up: 0.86, pitch: 0.17, radius: 0.26, fov: 58, fovPortrait: 74, yawRate: 3.1, pitchRate: 1.9 };

export async function createCamera(ctx, controller) {
  const cam = ctx.camera, ph = ctx.physics, P = ctx.player, V = () => new THREE.Vector3();
  const piv = V(), dir = V(), goal = V(), eye = V(), a = V(), look = V(), ray = { t: 0, point: V(), s: null }, qF = new THREE.Quaternion(), qS = new THREE.Quaternion(), pS = V(), m = new THREE.Matrix4(), UP = V().set(0, 1, 0);
  let mode = 'title', titleT = 0, mix = 1, mixDur = 1.9, dist = CAM.dist, idle = 9, ry = 0, rp = 0, kick = 0, kickV = 0, shake = 0, fov = CAM.fov, fovPunch = 0, first = true, canopy = 1, canT = 0, win = 0, wet = 0, line = 0.22, byButton = false;
  const thin = (s) => s.type === 'capsule' && s.r < (aloft ? 0.15 : 0.32), filter = (s) => !s.dyn && s.cam !== false && !thin(s), off = V(), eyeB = V(); let aloft = false, view = 0, viewT = 0, viewP = 0.17, wantView = false, wantHang = false, rel = false; // up in a crown the big limbs stop the arm, thin branches may pass in front but never hold the lens
  /** From a new perch, find the clearest side to look from: long free arm, roughly over the shoulder. */
  function findView() { let best = -1e9; a.copy(P.pos); a.y += CAM.up; aloft = true; for (const o of [0.35, -0.35, 0.8, -0.8, 1.3, -1.3, 1.9, -1.9, 2.5, -2.5]) for (const pt of [0.12, 0.4]) { const y = controller.yaw + o, cp = Math.cos(pt); dir.set(-Math.sin(y) * cp, Math.sin(pt), -Math.cos(y) * cp); const h = ph.raycast(a, dir, api.dist, 0.34, filter, ray), t = h ? ray.t : api.dist, sc = t * 1.6 - Math.abs(o) * 0.5 - pt * 0.8 - Math.abs(wrapAngle(y - api.yaw)) * 0.35; if (sc > best) { best = sc; view = y; viewP = pt; } } viewT = 1.6; }
  /** She caught a branch: swing round to where the whole cat hangs in view, from her side or back, with the shortest turn that is free. The branch she holds does not count. */
  function findHang(H) { let best = -1e9; const f = Math.atan2(H.f.x, H.f.z), not = (s) => filter(s) && (!H.limb || s.ref !== H.limb); a.copy(P.pos).addScaledVector(H.f, -0.4); a.y += 0.5; aloft = true; for (const o of [0.5, -0.5, 0.95, -0.95, 1.4, -1.4, 1.8, -1.8]) for (const pt of [0.12, -0.12]) { const y = f + o, cp = Math.cos(pt); dir.set(-Math.sin(y) * cp, Math.sin(pt), -Math.cos(y) * cp); const t = ph.raycast(a, dir, api.dist, 0.28, not, ray) ? ray.t : api.dist, sc = Math.min(t, 3.4) * 1.5 - Math.abs(wrapAngle(y - api.yaw)) * 0.7 - (pt < 0 ? 0.3 : 0); if (sc > best) { best = sc; view = y; viewP = pt; } } viewT = 0.8; }
  const api = {
    yaw: controller?.yaw ?? 0, pitch: CAM.pitch, dist: CAM.dist, get mode() { return mode; }, get arm() { return fp.on ? 3 : dist; }, get winning() { return win > 0; }, get gliding() { return mix < 1 && rel; }, get fp() { return fp; },
    /** From wherever the picture is now to the other view, along with her while she runs. */ glide(sec) { pS.copy(cam.position).sub(P.pos); qS.copy(cam.quaternion); mix = 0; mixDur = sec; rel = true; first = true; off.set(0, 0, 0); wantView = wantHang = false; viewT = 0; }, get idle() { return fp.on ? 0 : idle; }, /** Course for swimming under water: radians below level (+) or above it (-). 0 while Dive or Jump tilt the view. */ steer: 0,
    /** 'title' = drifting beauty shot, 'play' = follow (glides over from wherever it is). */
    setMode(k, quick) { if (k === mode) return; if (k === 'play') { pS.copy(cam.position); qS.copy(cam.quaternion); mix = quick ? 1 : 0; mixDur = 1.9; rel = false; api.yaw = controller.yaw; api.pitch = CAM.pitch; first = true; idle = 9; } mode = k; titleT = 0; },
    zoom(f) { api.dist = clamp(api.dist * f, CAM.min, CAM.max); }, shake(v) { shake = Math.min(1, Math.max(shake, v)); }, celebrate(sec = 6) { win = sec; },
    snap() { first = true; mix = 1; off.set(0, 0, 0); },
    update(dt, input = {}) {
      dt = Math.min(dt, 0.066); if (mode === 'title') { title(dt); return; } if (fp.on) { if (win > 0) win -= dt; wantView = wantHang = false; eye.copy(fp.eye); qF.copy(fp.quat); show(dt, fp.fov(Math.abs(P.speed)), 0.5); return; }
      // --- look
      const lx = input.lookX || 0, ly = input.lookY || 0; const looking = Math.abs(lx) + Math.abs(ly) > 0.02 || input.dragX || input.dragY; idle = looking || (input.lookHeld && !controller.state.under) ? 0 : idle + dt; // a finger resting on the view holds it. Under water Dive and Jump tilt it, so there only a moving finger counts
      ry = damp(ry, -lx * CAM.yawRate, 20, dt); rp = damp(rp, ly * CAM.pitchRate, 20, dt); api.yaw = wrapAngle(api.yaw + ry * dt - (input.dragX || 0)); api.pitch += rp * dt + (input.dragY || 0); input.dragX = input.dragY = 0; if (input.zoom) { api.zoom(input.zoom); input.zoom = 0; }
      if (wantView) { wantView = false; findView(); } if (wantHang) { wantHang = false; if (controller.hanging) findHang(controller.hanging); } const climb = controller.climbing, hang = controller.hanging, S = controller.state, sp = Math.abs(P.speed);
      if (win > 0) { win -= dt; api.yaw = wrapAngle(api.yaw + dt * 0.35); idle = 0; }
      if (viewT > 0) { viewT -= dt; if (looking || climb) viewT = 0; else { const k = hang ? 7 : 4; api.yaw = dampAngle(api.yaw, view, k, dt); api.pitch = damp(api.pitch, viewP, k, dt); idle = 0; } }
      // --- drift back behind the cat once nobody looks around any more
      if (climb) { const k = smoothstep(0.7, 1.6, idle) * 2.2; api.yaw = dampAngle(api.yaw, P.yaw + 0.42 * (wrapAngle(api.yaw - P.yaw) >= 0 ? 1 : -1), k, dt); api.pitch = damp(api.pitch, S.climbV < -0.3 ? 0.42 : -0.12, k * 0.8, dt); }
      else if (idle > 0.9 && sp > 1) { const d = wrapAngle(P.yaw - api.yaw), k = smoothstep(0.9, 2.2, idle) * clamp(sp / 7, 0.15, 1.1) * 1.25 * (0.25 + 0.75 * smoothstep(3.0, 1.9, Math.abs(d))); api.yaw = wrapAngle(api.yaw + d * (1 - Math.exp(-k * dt))); if (!S.under) api.pitch = damp(api.pitch, CAM.pitch - S.slopePitch * 0.35, k, dt); }
      // --- under water the view steers: hold it where the thumb left it, lean it down or up with Dive and Jump, then level out
      wet = damp(wet, S.under ? 1 : 0, 6, dt); if (S.under) { const b = S.updown; if (Math.abs(ly) > 0.05 || Math.abs(rp) > 0.05 || (looking && !lx)) byButton = false; else if (b && idle > 0.2) { byButton = true; api.pitch = damp(api.pitch, S.floor ? 0.2 : b > 0 ? -0.42 : 0.62, 1.9, dt); } else if (byButton) { api.pitch = damp(api.pitch, 0.12, 1.8, dt); if (Math.abs(api.pitch - 0.12) < 0.05) byButton = false; } const e = api.pitch - 0.12; api.steer = byButton ? 0 : Math.sign(e) * Math.max(0, Math.abs(e) - 0.09) * 1.15; } else { api.steer = 0; byButton = false; if (wet > 0.04 && !looking) api.pitch = damp(api.pitch, CAM.pitch, 3, dt); }
      api.pitch = clamp(api.pitch, climb || hang || S.under ? -1.1 : -0.62, 1.25);
      // --- pivot near the shoulders
      goal.copy(P.pos); if (climb) goal.addScaledVector(S.surfaceNormal, 0.55).addScaledVector(UP, 0.25); else if (hang) goal.addScaledVector(S.surfaceNormal, 0.4 * (1 - hang.pull)).addScaledVector(UP, lerp(0.55, CAM.up, hang.pull)); else { goal.y += lerp(CAM.up + (P.mode === 'swim' ? 0.35 : 0) - 0.2 * (P.sneak || 0), S.floor ? 0.8 : 0.66, wet); }
      if (first || piv.distanceToSquared(goal) > 100) { piv.copy(goal); first = false; } else { piv.x = damp(piv.x, goal.x, 20, dt); piv.z = damp(piv.z, goal.z, 20, dt); piv.y = damp(piv.y, goal.y, P.mode === 'air' ? 7 : 11, dt); piv.y = clamp(piv.y, goal.y - 1.4, goal.y + 1.1); }
      kickV += (-kick * 130 - kickV * 17) * dt; kick += kickV * dt; a.copy(piv); a.y += kick; aloft = !climb && (!!hang || controller.support?.tag === 'perch' || controller.support?.tag === 'limb' || (aloft && P.mode === 'air')); ph.resolveSphere(a, CAM.radius + 0.02, filter); a.y = Math.max(a.y, ph.groundY(a.x, a.z) + 0.4);
      // --- arm
      if ((canT -= dt) < 0) { canT = 0.25; let near = 1; for (const t of ctx.layout.CLIMB_TREES) { if (t.kind !== 'palm') { const q = Math.hypot(t.x - P.pos.x, t.z - P.pos.z); if (q < 6) near = Math.min(near, lerp(0.84, 1, smoothstep(3.5, 6, q))); } } canopy = near; }
      const wantD = api.dist * (climb ? 1.22 : controller.riding?.wide ? 1.4 : 1) * (climb ? 1 : canopy) * (1 + 0.06 * clamp((sp - 5) / 5)) * (cam.aspect < 1 ? 1.12 : 1);
      const cp = Math.cos(api.pitch); dir.set(-Math.sin(api.yaw) * cp, Math.sin(api.pitch), -Math.cos(api.yaw) * cp); let max = wantD; if (ph.raycast(a, dir, wantD, CAM.radius, hang?.limb ? (s) => filter(s) && s.ref !== hang.limb : filter, ray)) max = Math.max(0.35, ray.t - 0.02);
      dist = max < dist ? max : damp(dist, Math.min(max, wantD), hang ? 7 : 3.6, dt); eye.copy(a).addScaledVector(dir, dist);
      // never in a trunk, never under the sand; a low camera in the sea is fine but it does not sit in the waterline
      eyeB.copy(eye); ph.resolveSphere(eye, 0.2, big); ph.resolveSphere(eye, 0.12, hard); eye.sub(eyeB); off.x = damp(off.x, eye.x, 12, dt); off.y = damp(off.y, eye.y, 12, dt); off.z = damp(off.z, eye.z, 12, dt); eye.copy(eyeB).add(off); ph.resolveSphere(eye, 0.05, hard); eye.y = Math.max(eye.y, ph.groundY(eye.x, eye.z) + 0.28); const wl = ph.waterAt(eye.x, eye.z); line = damp(line, S.under ? -0.34 : 0.22, 9, dt); if (wl > -1e3) { if (S.under) eye.y = Math.min(eye.y, wl + line); else if (line < 0.2 && P.mode === 'swim') eye.y = Math.max(eye.y, wl + line); else if (Math.abs(eye.y - wl) < 0.22) eye.y = wl + (eye.y >= wl - 0.05 ? 0.22 : -0.22); }
      look.copy(a).addScaledVector(dir, -1.4); look.y += 0.1; if (dist < 1.2) look.y += (1.2 - dist) * 0.3;
      m.lookAt(eye, look, UP); qF.setFromRotationMatrix(m);
      show(dt, (cam.aspect < 1 ? CAM.fovPortrait : CAM.fov) + 8 * smoothstep(5, 10, sp), 1);
    },
  };
  /** The last step of both views: shake, the glide from the picture before, lens. */
  function show(dt, f, k0) {
      if (shake > 0.002) { const t = ctx.time.t * 31; qF.multiply(qT.setFromEuler(eu.set(Math.sin(t) * 0.012 * shake * k0, Math.sin(t * 1.31 + 1) * 0.012 * shake * k0, Math.sin(t * 0.83 + 2) * 0.01 * shake * k0))); shake = damp(shake, 0, 5, dt); }
      if (mix < 1) { mix = Math.min(1, mix + dt / mixDur); const k = mix * mix * mix * (mix * (mix * 6 - 15) + 10); cam.position.lerpVectors(rel ? a.copy(pS).add(P.pos) : pS, eye, k); cam.position.y += Math.sin(k * Math.PI) * (rel ? 0.22 : 0.8); cam.position.y = Math.max(cam.position.y, ph.groundY(cam.position.x, cam.position.z) + (rel ? 0.13 : 0.4)); cam.quaternion.slerpQuaternions(qS, qF, k); } else { cam.position.copy(eye); cam.quaternion.copy(qF); }
      fovPunch = damp(fovPunch, 0, 4, dt); const n = fp.on || (rel && mix < 1) ? EYES.near : 0.1; if (cam.near !== n) { cam.near = n; cam.updateProjectionMatrix(); } setFov(f + fovPunch * k0, dt, rel && mix < 1 ? 11 : 4);
  }
  const qT = new THREE.Quaternion(), eu = new THREE.Euler(), hard = (s) => !s.dyn && s.cam !== false, big = (s) => hard(s) && !(s.type === 'capsule' && s.r < 0.15);
  function setFov(f, dt, k = 4) { fov = damp(fov, f, k, dt); if (Math.abs(cam.fov - fov) > 0.04) { cam.fov = fov; cam.updateProjectionMatrix(); } }
  function title(dt) { // a slow glide along the surf toward the panther, breathing back and forth, hill and Elder Tree behind
    titleT += dt; const k = 0.5 - 0.5 * Math.cos(Math.min(titleT, 1e4) * 0.075), s = ctx.layout.SPAWN, port = cam.aspect < 1;
    eye.set(lerp(s.x + 5.6, s.x - 2.6, k), lerp(1.9, 0.95, k) + Math.sin(titleT * 0.4) * 0.05, lerp(s.z + 5.2, s.z + 2.9, k)); eye.y += Math.max(0, ph.groundY(eye.x, eye.z)); eye.y = Math.max(eye.y, ph.groundY(eye.x, eye.z) + 0.6, Math.max(-9, ph.waterAt(eye.x, eye.z)) + 0.6); look.copy(P.pos); look.y += port ? 0.4 : lerp(1.25, 0.8, k); look.x += port ? 0 : lerp(-1.9, -1.0, k); look.z += port ? 0 : lerp(0, -1.2, k); cam.position.copy(eye); m.lookAt(eye, look, UP); cam.quaternion.setFromRotationMatrix(m); setFov(port ? 62 : 46, titleT < 0.2 ? 10 : dt);
  }
  ctx.events.on('land', ({ strength }) => { kickV -= strength * 3.4; if (strength > 0.7) api.shake(strength * 0.8); });
  ctx.events.on('perch', (e) => { if (e?.from !== 'catch') wantView = true; }); ctx.events.on('catch', (e) => { if (e.kind === 'limb' || e.kind === 'rim' || e.kind === 'ledge') wantHang = true; if (e.kind !== 'slide') { kickV -= e.strength * 2.2; if (e.strength > 0.5) api.shake(e.strength * 0.3); } });
  ctx.events.on('climbStart', () => { idle = Math.max(idle, 0.75); }); ctx.events.on('roar', () => { fovPunch = -5; api.shake(0.5); });
  ctx.events.on('lightning', (e) => { if (e?.dist < 220) api.shake(0.35 * (1 - e.dist / 220)); }); ctx.events.on('impact', (e) => { if (e?.tag === 'panther') api.shake(e.strength * 0.05); });
  const fp = createFirstPerson(ctx, api, controller); ctx.cam = api; return api;
}
