// Extra moves laid over the animator: head that reaches down and bites, jaws that hold something, front paws that strike.
// It runs right after animator.update(), only turns a few bones, and leaves everything else as the animator set it.
import * as THREE from 'three';
import { clamp, lerp, damp, smoothstep } from '../core/util.js';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z), Q = () => new THREE.Quaternion();
const MUZZLE = V(0, -0.045, 0.255), JAW = V(1, 0, 0);          // between the front teeth, in the head's space
const ease = (t) => t * t * (3 - 2 * t);
/** Path of a striking paw in body space for the LEFT leg (mirrored for the right): [time, x, y, z]. */
const SWIPE = [[0, 0.11, 0.1, 0.36], [0.24, 0.36, 0.6, 0.52], [0.36, 0.26, 0.62, 0.8], [0.5, -0.02, 0.5, 0.88], [0.62, -0.17, 0.3, 0.74], [1, 0.11, 0.1, 0.36]];
const SLAM = [[0, 0.11, 0.1, 0.36], [0.34, 0.15, 0.78, 0.6], [0.46, 0.14, 0.72, 0.82], [0.6, 0.12, 0.3, 0.9], [0.68, 0.11, 0.1, 0.8], [1, 0.11, 0.1, 0.36]];

export function createPose(ctx, { bones, group }) {
  const NECK = ['neck1', 'neck2', 'neck3', 'head'].map((n) => bones[n]), LIM = [0.62, 0.6, 0.6, 0.75], head = bones.head, jaw = bones.jaw;
  const arm = ['L', 'R'].map((s, i) => ({ side: i ? -1 : 1, sc: bones['scapula' + s], hu: bones['humerus' + s], ra: bones['radius' + s], ca: bones['carpus' + s], ha: bones['handToe' + s], a: bones['radius' + s].position.length(), b: bones['carpus' + s].position.length() }));
  const a = V(), b = V(), c = V(), d = V(), e = V(), q = Q(), q2 = Q(), q3 = Q(), base = NECK.map(Q), gi = new THREE.Matrix4();
  let reachK = 0, reachT = 0, reachDur = 0, reachHit = 0, onHit = null, gape = 0, holdGape = 0, snap = 0; const goal = V(); let holdAt = null, follow = null, fired = false; const strikes = [];
  const world = (B, o) => { o.setFromMatrixPosition(B.matrixWorld); return o; };
  /** Turn bone B by a world-space rotation. */
  const turn = (B, w) => { B.parent.getWorldQuaternion(q2); q3.copy(q2).invert().multiply(w).multiply(q2); B.quaternion.premultiply(q3); B.updateWorldMatrix(false, true); };
  /** Aim the vector from B to point `from` at point `to`, by at most lim. */
  const aim = (B, from, to, k, lim) => { world(B, c); d.subVectors(from, c).normalize(); e.subVectors(to, c).normalize(); q.setFromUnitVectors(d, e); const ang = 2 * Math.acos(clamp(Math.abs(q.w), 0, 1)); if (ang < 1e-4) return; const f = Math.min(1, lim / ang) * k; q.slerp(ID, 1 - f); turn(B, q); };
  const ID = Q();
  const path = (P, t, out) => { for (let i = 1; i < P.length; i++) if (t <= P[i][0]) { const u = ease((t - P[i - 1][0]) / (P[i][0] - P[i - 1][0])); return out.set(lerp(P[i - 1][1], P[i][1], u), lerp(P[i - 1][2], P[i][2], u), lerp(P[i - 1][3], P[i][3], u)); } return out.set(0.11, 0.1, 0.36); };
  /** Two-bone leg: puts the wrist at a world point, elbow pointing back and out. */
  function legTo(L, target, k) {
    L.sc.rotation.x -= 0.34 * k; L.sc.updateWorldMatrix(false, true); world(L.hu, a); b.subVectors(target, a); const D = clamp(b.length(), 0.12, L.a + L.b - 0.012); b.normalize(); const co = clamp((L.a * L.a + D * D - L.b * L.b) / (2 * L.a * D), -1, 1), si = Math.sqrt(1 - co * co);
    d.set(L.side * 0.35, -0.45, -1).applyQuaternion(group.quaternion); d.addScaledVector(b, -d.dot(b)).normalize(); const el = V().copy(a).addScaledVector(b, L.a * co).addScaledVector(d, L.a * si), wr = V().copy(a).addScaledVector(b, D);
    aim(L.hu, world(L.ra, V()), el, k, 9); aim(L.ra, world(L.ca, V()), wr, k, 9);
  }
  const api = {
    /** World point between the front teeth (and the head's turn in outQ). Valid after update(). */
    mouth(out, outQ) { head.updateWorldMatrix(true, false); if (outQ) head.getWorldQuaternion(outQ); return out.copy(MUZZLE).applyMatrix4(head.matrixWorld); },
    /** Stretch the muzzle to a world point (Vector3 or () => Vector3), call fn when it gets there, come back up. */
    reach(target, { sec = 0.5, at = 0.42, open = 0.6, fn = null } = {}) { follow = typeof target === 'function' ? target : null; if (!follow) goal.copy(target); reachT = 0; reachDur = sec; reachHit = at; onHit = fn; fired = false; snap = open; },
    /** Keep the muzzle on a point (() => Vector3) until hold(null): teeth on something that carries her. */
    hold(fn) { holdAt = fn; },
    get reaching() { return reachDur > 0; }, get striking() { return strikes.length > 0; },
    /** Jaws held open around something of this radius (0 = closed). */
    grip(r) { holdGape = r > 0 ? clamp(0.16 + r * 2.4, 0.2, 0.62) : 0; },
    /** side 1 = left paw, -1 = right, 0 = both. fn runs when the claws arrive. */
    strike(side, sec = 0.42, fn = null) { strikes.push({ side, t: 0, sec, fn, done: false }); },
    clear() { strikes.length = 0; reachDur = 0; reachK = 0; },
    update(dt) {
      if (!dt) return; const act = holdAt || reachDur > 0 || reachK > 0.01 || strikes.length || holdGape || gape > 0.01; if (!act) return; group.updateMatrixWorld(true);
      // ---- front paws
      for (let i = strikes.length - 1; i >= 0; i--) { const s = strikes[i]; s.t += dt; const t = s.t / s.sec; if (t >= 1) { if (!s.done) s.fn?.(); strikes.splice(i, 1); continue; } const w = smoothstep(0, 0.16, t) * (1 - smoothstep(0.7, 1, t)); if (!s.side) { bones.chest.rotation.x -= 0.22 * Math.sin(Math.PI * clamp(t / 0.62)) ; bones.chest.updateWorldMatrix(false, true); }
        for (const L of arm) { if (s.side && s.side !== L.side) continue; path(s.side ? SWIPE : SLAM, t, a); const tgt = V(a.x * L.side, a.y, a.z).applyMatrix4(group.matrixWorld); legTo(L, tgt, w); const f = s.side ? Math.sin(Math.PI * clamp((t - 0.1) / 0.6)) : Math.sin(Math.PI * clamp(t / 0.7)); L.ca.rotation.x += lerp(0, t < 0.42 ? 0.55 : -0.5, w) * f; L.ha.rotation.x -= 0.45 * w * f; L.ca.rotation.y -= s.side ? 0.5 * L.side * w * f : 0; }
        if (!s.done && t >= (s.side ? 0.46 : 0.62)) { s.done = true; s.fn?.(); } }
      // ---- head and neck
      let want = 0; if (reachDur > 0) { reachT += dt; const t = reachT / reachDur; want = t < reachHit ? ease(clamp(t / reachHit)) : 1 - ease(clamp((t - reachHit) / (1 - reachHit))); if (follow) { const p = follow(); if (p) goal.copy(p); } if (!fired && t >= reachHit) { fired = true; snap = 0; onHit?.(); } if (t >= 1) { reachDur = 0; follow = null; } } if (holdAt && reachDur <= 0) { const p = holdAt(); if (p) { goal.copy(p); want = 1; } } reachK = damp(reachK, want, 30, dt);
      if (reachK > 0.01) { const m = V(); for (let it = 0; it < 5; it++) for (let i = 0; i < 4; i++) { api.mouth(m); aim(NECK[i], m, goal, reachK * 0.62, LIM[i] * 0.6); } }
      const open = reachDur > 0 && !fired ? snap * ease(clamp(reachT / (reachDur * reachHit) * 1.3)) : 0; gape = damp(gape, Math.max(open, holdGape), open > gape ? 26 : 34, dt); if (gape > 0.01) { q.setFromAxisAngle(JAW, gape); jaw.quaternion.slerp(q, Math.min(1, gape * 8)); }
    },
  };
  ctx.pose = api; return api;
}
