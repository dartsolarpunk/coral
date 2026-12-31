// First person: the view through Coral's own eyes. camera.js makes this and keeps the third-person view, which every start begins with.
// It changes nothing about how she moves. Order in a frame (main.js): before() reads the look and shapes the stick -> controller, animator, pose move her ->
// head() finds the eyes on the moved head, steadies them and turns her head to the view, so bites and what she carries follow -> the camera goes there.
// Notes for whoever adds a move: PLAN-LOG.md, "First person".
import * as THREE from 'three';
import { clamp, damp, dampAngle, smoothstep, wrapAngle } from '../core/util.js';

/** The lens sits on her brow, just over the skin: up and ahead of the joint of her head (m). brow = how far down (rad) the lens can look before the near plane would open her muzzle; her head is tipped so that this falls on the picture's lower edge, on any screen. turn = rad/s with the stick pushed sideways, aside = how far she may run off the middle of the view. */
export const EYES = { up: 0.119, ahead: 0.155, brow: 0.665, near: 0.035, fov: 68, fovPortrait: 82, pitch: 0.05, turn: 2.5, aside: 0.55, stand: 0.75, glide: 0.42 };
/** What the lens sits in, on the unposed body: skull, ears, cheeks and the top of the neck. Her muzzle stays. */
const inSkull = (y, z) => z > 0.5 && z < 0.848 && y > 0.7;

export function createFirstPerson(ctx, cam, controller) {
  const P = ctx.player, ph = ctx.physics, V = () => new THREE.Vector3(), Q = () => new THREE.Quaternion(), C = ctx.camera;
  const piv = V(), loc = V(), a = V(), b = V(), eye = V(), face = V(), qV = Q(), qH = Q(), qB = Q(), q1 = Q(), q2 = Q(), HALF = Q().set(0, 1, 0, 0), eu = new THREE.Euler(0, 0, 0, 'YXZ'), m4 = new THREE.Matrix4(), rest = V();
  let head = null, moved = false, want = false, on = false, aboard = false, fresh = true, yS = 0, idle = 9, ry = 0, rp = 0, level = 0, swing = 0, act = 0, pull = 0, reach = 0, roar = 0, tapT = 0, taps = 0, mode = '', line = 0.14;
  const back = { on: false, left: 0, dir: 1 }, solid = (s) => !s.dyn && s.cam !== false && !(s.type === 'capsule' && s.r < 0.12);
  ctx.events.on('roar', () => { roar = 1.1; }); ctx.events.on('climbStart', () => { idle = 9; });

  /** Stick, pushed as if she were a rider's horse: sideways turns the view and she curves along, pulled back she turns round. */
  function steer(dt, I) {
    const mx = I.mx || 0, my = I.my || 0, m = Math.min(1, Math.hypot(mx, my)); if (m < 0.12) { back.on = false; return m; } const th = Math.atan2(mx, my), water = P.mode === 'swim';
    if (!back.on && Math.abs(th) > 2.15) { back.on = true; back.left = Math.PI; back.dir = th >= 0 ? -1 : 1; } else if (back.on && Math.abs(th) < 1.45) back.on = false;
    let k = 1; if (back.on && back.left > 0) { const s = Math.min(back.left, (water ? 2.6 : 5.4) * dt * clamp(back.left * 1.6, 0.25, 1)); cam.yaw = wrapAngle(cam.yaw + back.dir * s); back.left -= s; if (back.left > 0.6) k = 0.3; }
    const side = Math.sin(th), l = Math.sign(side) * Math.max(0, Math.abs(side) - 0.17) / 0.83 * m; if (!back.on || back.left <= 0) cam.yaw = wrapAngle(cam.yaw - l * EYES.turn * (water ? 0.62 : 1) * dt);
    const t = back.on ? clamp(side, -1, 1) * EYES.aside : clamp(th, -EYES.aside, EYES.aside); I.mx = Math.sin(t) * m * k; I.my = Math.cos(t) * m * k; return m;
  }
  function look(dt, I) {
    const lx = I.lookX || 0, ly = I.lookY || 0, S = controller.state, looking = Math.abs(lx) + Math.abs(ly) > 0.02 || I.dragX || I.dragY; idle = looking || I.lookHeld ? 0 : idle + dt; if (looking) level = swing = 0;
    ry = damp(ry, -lx * 2.9, 20, dt); rp = damp(rp, ly * 1.8, 20, dt); cam.yaw = wrapAngle(cam.yaw + ry * dt - (I.dragX || 0)); cam.pitch += rp * dt + (I.dragY || 0); I.dragX = I.dragY = 0; I.zoom = 0;
    const climb = controller.climbing, hang = controller.hanging, now = climb ? 'climb' : hang ? 'hang' : S.under ? 'under' : 'free', sp = Math.abs(P.speed); if (now !== mode) { if (mode && now === 'free') level = 1.3; if (now === 'free' && (mode === 'climb' || mode === 'hang')) swing = 0.5; if (now !== 'free' && now !== 'under') idle = Math.max(idle, 0.9); mode = now; }
    if (swing > 0) { swing -= dt; cam.yaw = dampAngle(cam.yaw, P.yaw, 11, dt); } // off a trunk she lands facing away from it
    if (climb) { const k = smoothstep(0.6, 1.4, idle) * 3.4, down = S.climbV < -0.3; cam.yaw = dampAngle(cam.yaw, P.yaw + (down ? 1.2 : 0), k, dt); cam.pitch = damp(cam.pitch, down ? 0.7 : -0.8, k, dt); } // up the trunk, or past her shoulder on the way down
    else if (hang) { const k = smoothstep(0.6, 1.4, idle) * 3; cam.yaw = dampAngle(cam.yaw, P.yaw, k, dt); cam.pitch = damp(cam.pitch, -0.12, k, dt); }
    else if (level > 0) { level -= dt; cam.pitch = damp(cam.pitch, EYES.pitch, 4, dt); }
    else if (!S.under && sp > 1 && idle > 1.2) cam.pitch = damp(cam.pitch, EYES.pitch - (S.slopePitch || 0) * 0.5, smoothstep(1.2, 2.6, idle) * 1.4, dt); // running with the thumb off the view: back to the horizon, slowly
    cam.pitch = clamp(cam.pitch, -1.3, 1.25); const e = cam.pitch - EYES.pitch; cam.steer = S.under && !S.updown ? Math.sign(e) * Math.max(0, Math.abs(e) - 0.07) * 1.1 : 0; // under water she swims where she looks
    const T = ctx.sneak?.active && ctx.sneak.target, tp = T && (typeof T.pos === 'function' ? T.pos() : T.pos); if (tp) { cam.yaw = dampAngle(cam.yaw, Math.atan2(tp.x - P.pos.x, tp.z - P.pos.z), 7, dt); cam.pitch = damp(cam.pitch, clamp(Math.atan2(P.pos.y + 0.7 - tp.y, Math.max(0.6, Math.hypot(tp.x - P.pos.x, tp.z - P.pos.z))), -0.4, 0.6), 5, dt); }
  }
  /** Standing, her body follows once she has looked far enough round, and at once when a paw or her teeth go out. */
  function shuffle(dt, I) {
    const n = (I.pawTaps || 0) + (I.biteTaps || 0) + (I.grabTaps || 0); if (n !== taps) { taps = n; tapT = 0.3; } tapT -= dt; if (P.mode !== 'ground' || Math.abs(P.speed) > 1.2) return;
    const off = wrapAngle(cam.yaw - P.yaw), more = Math.abs(off) - (tapT > 0 ? 0.04 : EYES.stand); if (more <= 0) return; controller.turnTo(P.yaw + Math.sign(off) * Math.min(more, (tapT > 0 ? 13 : 3.6) * dt), dt); controller.state.idleTime = 0;
  }
  /** Put her head where the view is. Everything that hangs on it (jaw, whiskers, headset) goes along. */
  function wear() { const par = head.parent, tip = EYES.brow - C.fov * 0.008727; tipped(tip); par.updateWorldMatrix(true, false); m4.copy(par.matrixWorld).invert(); head.position.copy(piv).applyMatrix4(m4); par.getWorldQuaternion(q1).invert(); head.quaternion.copy(q1).multiply(qH.copy(qV).multiply(q2.set(Math.sin(tip / 2), 0, 0, Math.cos(tip / 2))).multiply(HALF)); head.updateWorldMatrix(false, true); moved = true; }
  const lens = () => { eye.set(0, EYES.up, -EYES.ahead).applyQuaternion(qV).add(piv); };
  /** The head turns about the lens, not about its joint. */
  const tipped = (t) => { b.set(0, EYES.up, -EYES.ahead); a.copy(b).applyQuaternion(q2.set(Math.sin(t / 2), 0, 0, Math.cos(t / 2))).sub(b).negate().applyQuaternion(qV); piv.add(a); };

  const api = {
    get want() { return want; }, get on() { return on; }, get aboard() { return on && aboard; }, eye, quat: qV,
    set(v) { v = !!v; if (v === want) return; want = v; ctx.events.emit('view', { first: v }); }, toggle() { api.set(!want); return want; },
    before(dt, I, inPlane) {
      head ||= ctx.model?.bones.head; if (!head) return; if (!moved) rest.copy(head.position); else { head.position.copy(rest); moved = false; } // the animator counts on the joint being where it was made
      const was = on, sat = aboard; aboard = !!inPlane; on = want && cam.mode === 'play' && !cam.winning && !ctx.mayhem?.down && !ctx.story?.filming;
      if (on !== was || (on && aboard !== sat)) { cam.glide(EYES.glide); fresh = true; idle = 9; level = swing = 0; mode = ''; back.on = false; if (on && !aboard) { if (Math.abs(wrapAngle(cam.yaw - P.yaw)) > 1 || controller.climbing) cam.yaw = P.yaw; cam.pitch = controller.climbing ? -0.8 : EYES.pitch; } else if (was && !on) { cam.pitch = 0.17; if (aboard) ctx.story.flight.glide?.(); } }
      if (!on || aboard) return; dt = Math.min(dt, 0.066); look(dt, I); const free = controller.riding || controller.climbing || controller.hanging || ctx.sneak?.active; if (free) back.on = false; else if (steer(dt, I) < 0.12) shuffle(dt, I);
    },
    head(dt) {
      if (!on || aboard || !head) return; dt = Math.min(dt, 0.066); const S = controller.state, pose = ctx.pose, info = ctx.animator?.info; head.updateWorldMatrix(true, false); head.getWorldQuaternion(qB); face.setFromMatrixPosition(head.matrixWorld);
      const busy = pose?.reaching ? 1 : 0; reach = damp(reach, busy, busy ? 22 : 9, dt); pull = damp(pull, pose?.striking ? 1 : 0, pose?.striking ? 16 : 7, dt); act = Math.max(reach, pull); roar = Math.max(0, roar - dt);
      // her head without the nodding of the gait: steady sideways, softer up and down
      const s = Math.sin(P.yaw), c = Math.cos(P.yaw); a.subVectors(face, P.pos); b.set(a.x * c - a.z * s, a.y, a.x * s + a.z * c); const idleW = info?.idle?.groom > 0.05 || (S.idleTime > 0.5 && !act) ? 3.2 : 9;
      if (fresh || loc.distanceToSquared(b) > 1.4) { loc.copy(b); yS = P.pos.y; fresh = false; } else { loc.x = damp(loc.x, b.x, act > 0.1 ? 20 : 6, dt); loc.z = damp(loc.z, b.z, act > 0.1 ? 24 : idleW, dt); loc.y = damp(loc.y, b.y, act > 0.1 ? 24 : idleW * (P.mode === 'ground' ? 1 - 0.68 * smoothstep(2, 7, Math.abs(P.speed)) : 1), dt); yS = damp(yS, P.pos.y, P.mode === 'air' ? 26 : 15, dt); yS = clamp(yS, P.pos.y - 0.2, P.pos.y + 0.2); }
      piv.set(P.pos.x + loc.x * c + loc.z * s, yS + loc.y, P.pos.z - loc.x * s + loc.z * c);
      qV.setFromEuler(eu.set(-(cam.pitch + 0.30 * pull + 0.20 * reach - 0.10 * smoothstep(0, 0.5, roar)), cam.yaw + Math.PI, 0)); if (reach > 0.01) { qV.slerp(q1.copy(qB).multiply(HALF), 0.5 * reach); eu.setFromQuaternion(qV); eu.z = 0; qV.setFromEuler(eu); } // a bite takes the view along, half way
      if (pull > 0.01) { piv.x -= Math.sin(cam.yaw) * 0.15 * pull; piv.z -= Math.cos(cam.yaw) * 0.15 * pull; piv.y += 0.05 * pull; } // she rears back behind her own paws
      // never inside a wall, the sand or the skin of the water
      lens(); b.copy(eye); ph.resolveSphere(eye, 0.1, solid); eye.y = Math.max(eye.y, ph.groundY(eye.x, eye.z) + 0.13); const wl = ph.waterAt(eye.x, eye.z); if (wl > -1e3) { line = damp(line, S.under ? -0.16 : 0.14, 9, dt); if (S.under) eye.y = Math.min(eye.y, wl + line); else if (P.mode === 'swim' || eye.y > wl - 0.1) eye.y = Math.max(eye.y, wl + line); } piv.add(b.subVectors(eye, b)); wear();
    },
    /** In the plane: fixed to the cockpit, yaw and pitch from the plane's own nose. */
    cockpit(dt, yaw, pitch, group, bank = 0) { if (!head) return; head.updateWorldMatrix(true, false); face.setFromMatrixPosition(head.matrixWorld); group.getWorldQuaternion(q1); m4.copy(group.matrixWorld).invert(); a.copy(face).applyMatrix4(m4); if (fresh) { loc.copy(a); fresh = false; } else loc.lerp(a, 1 - Math.exp(-4 * dt)); piv.copy(loc).applyMatrix4(group.matrixWorld); qV.copy(q1).multiply(qB.setFromEuler(eu.set(-pitch, yaw + Math.PI, bank))); lens(); wear(); },
    fov: (sp) => (C.aspect < 1 ? EYES.fovPortrait : EYES.fov) + 5 * smoothstep(6, 10, sp),

    // ---------------------------------------------------------------- what the lens must not see: her own skull. The pipeline takes it out for the picture itself only; her shadow and every mirror keep all of her
    veil(v) {
      if (!v) { if (!veiled) return; veiled = false; for (const [o, g] of kept) o.geometry = g; kept.clear(); for (const o of hidden) o.visible = true; hidden.length = 0; return; }
      if (!(on || cam.gliding) || !head || C.position.distanceTo(face.setFromMatrixPosition(head.matrixWorld)) > 0.34) return; veiled = true; const M = ctx.model.meshes, F = ctx.fur?.pieces;
      for (const o of [M.body, F?.shell, F?.fringe, F?.guard, F?.coat]) if (o?.visible) { kept.set(o, o.geometry); o.geometry = cut(o.geometry); } if (M.eyes.visible) { M.eyes.visible = false; hidden.push(M.eyes); }
    },
  };
  let veiled = false; const kept = new Map(), hidden = [], cuts = new WeakMap();
  /** The same geometry without the skull: shares every buffer, only the list of triangles (or one number per hair) is its own. Costs nothing while it is not looked through. */
  function cut(g) {
    let o = cuts.get(g); const hairs = g.isInstancedBufferGeometry; if (!o) {
      o = hairs ? new THREE.InstancedBufferGeometry() : new THREE.BufferGeometry(); for (const k in g.attributes) o.setAttribute(k, g.attributes[k]); o.setIndex(g.index); o.boundingSphere = g.boundingSphere; o.boundingBox = g.boundingBox; o.userData = g.userData;
      if (hairs) { const R = g.userData.rest || g.attributes.position.array, k = g.userData.rest ? 'aSpot' : 'aFur', at = g.attributes[k], s = k === 'aSpot' ? 2 : 3, A = at.array.slice(); for (let i = 0; i < at.count; i++) if (inSkull(R[i * 3 + 1], R[i * 3 + 2])) A[i * 4 + s] = 0; o.setAttribute(k, new THREE.InstancedBufferAttribute(A, 4)); }
      else { const p = g.attributes.position, ix = g.index.array, I = [], n = new Uint8Array(p.count); for (let i = 0; i < p.count; i++) n[i] = inSkull(p.getY(i), p.getZ(i)) ? 1 : 0; for (let i = 0; i < ix.length; i += 3) if (!(n[ix[i]] | n[ix[i + 1]] | n[ix[i + 2]])) I.push(ix[i], ix[i + 1], ix[i + 2]); o.setIndex(new THREE.BufferAttribute(new ix.constructor(I), 1)); }
      cuts.set(g, o); } if (hairs) o.instanceCount = g.instanceCount; return o;
  }
  return api;
}
