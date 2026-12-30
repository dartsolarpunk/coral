// How the tongue moves. Four joints, each a small spring that gets softer toward the tip, so every move runs down the tongue like a wave and the tip lags,
// overshoots and wobbles when she runs or shakes her head. Poses are sets of joint angles; moves (lick, yawn, pant, roar, groom) blend them over time.
// Angles in radians: pitch + = tip down, yaw + = to her left. out 0 = lying in the mouth, 1 = stretched as far as a cat's tongue goes.
import * as THREE from 'three';
import { JOINTS } from './tongue.js';
import { BONES, BONE_INDEX, TIPS } from './skeleton.js';

const cl = (x, a, b) => Math.min(b, Math.max(a, x)), step = (a, b, x) => { const k = cl((x - a) / (b - a), 0, 1); return k * k * (3 - 2 * k); };
/** Upper lip and nose as one ellipsoid in the head's space (centre, radii): the tongue slides over it instead of going in. */
export const MUZZLE = { c: [0, -0.012, 0.205], r: [0.052, 0.040, 0.099], skin: 0.0035 };
/** Tunables. */
export const TONGUE = { stretch: 0.9, slide: 0.012, stiff: [34, 29, 24, 20], damp: 0.5, sag: [0.010, 0.014, 0.022, 0.034], swing: [0.004, 0.008, 0.014, 0.022] };

export function createTongueMoves(ctx, { bones, tongue }) {
  const J = JOINTS.map((n) => bones[n]), rest = J.map((b) => b.position.clone()), U = tongue.uniforms, rnd = ctx.rng ? ctx.rng(2027) : Math.random;
  const want = { out: 0, cup: 0, p: new Float64Array(4), y: new Float64Array(4), r: new Float64Array(4) }, x = Array.from({ length: 14 }, () => [0, 0]); // 0-3 pitch, 4-7 yaw, 8-11 roll, 12 out, 13 cup
  const pos = new THREE.Vector3(), last = new THREE.Vector3(), vel = new THREE.Vector3(), acc = new THREE.Vector3(), nv = new THREE.Vector3(), hq = new THREE.Quaternion(); let first = true, T = 0;
  /** Add a pose with a weight. */
  const add = (k, P) => { if (k <= 0) return; want.out += (P.out || 0) * k; want.cup += (P.cup || 0) * k; for (let i = 0; i < 4; i++) { want.p[i] += (P.p?.[i] || 0) * k; want.y[i] += (P.y?.[i] || 0) * k; want.r[i] += (P.r?.[i] || 0) * k; } };
  const spring = (i, target, w, z, dt) => { const s = x[i], n = Math.max(1, Math.ceil(dt * 120)), h = dt / n; for (let k = 0; k < n; k++) { s[1] += (w * w * (target - s[0]) - 2 * z * w * s[1]) * h; s[0] += s[1] * h; } return s[0]; };
  const side = [0, 0, 0, 0], up = [0, 0, 0, 0], P = [0, 0, 0, 0], jaw = bones.jaw, a = new THREE.Vector3(), b = new THREE.Vector3(), jq = new THREE.Quaternion(), tip = new THREE.Vector3(TIPS.tongue[0], TIPS.tongue[1], TIPS.tongue[2]).sub(new THREE.Vector3(...BONES[BONE_INDEX.tongue4].slice(2)));
  /** How deep a point (jaw space) sits in the muzzle, in metres, 0 = outside. */
  const deep = (p) => { a.copy(p).applyQuaternion(jaw.quaternion).add(jaw.position); const M = MUZZLE, x = (a.x - M.c[0]) / (M.r[0] + M.skin), y = (a.y - M.c[1]) / (M.r[1] + M.skin), z = (a.z - M.c[2]) / (M.r[2] + M.skin), l = Math.hypot(x, y, z); return l < 1 ? (1 - l) * 0.05 : 0; };
  function slide() { // the last two joints open up until neither they nor the tip are inside the lip or nose
    for (let n = 0; n < 7; n++) { b.copy(J[0].position); jq.copy(J[0].quaternion); let d3 = 0, d4 = 0; for (let i = 1; i < 4; i++) { b.add(a.copy(J[i].position).applyQuaternion(jq)); jq.multiply(J[i].quaternion); if (i === 3) d3 = deep(c.copy(b)); } for (const k of [0.5, 1]) d4 = Math.max(d4, deep(c.copy(tip).multiply(J[3].scale).multiplyScalar(k).applyQuaternion(jq).add(b))); if (d3 + d4 < 1e-4) return;
      P[2] += d3 * 14 + d4 * 3; P[3] += d4 * 16 + d3 * 2; J[2].rotation.x = P[2]; J[3].rotation.x = P[3]; }
  }
  const c = new THREE.Vector3();
  const api = {
    x, want, add,
    begin() { want.out = want.cup = 0; want.p.fill(0); want.y.fill(0); want.r.fill(0); },
    // ---------------------------------------------------------------- poses
    /** Lying in a shut mouth, now and then pressed to the palate as she swallows. */
    lie(k, swallow = 0) { add(k, { p: [0.03 - 0.10 * swallow, 0.02 + 0.03 * swallow, 0.01 + 0.06 * swallow, -0.01], cup: 0.12 }); },
    /** Hanging out over the lower lip, rising and falling with the breath (b -1..1). */
    pant(k, b) { add(k, { out: 0.52 + 0.10 * b, cup: 0.30 - 0.12 * b, p: [-0.085 - 0.02 * b, 0.0, 0.10 + 0.04 * b, 0.42 - 0.12 * b], y: [0.0, 0.02, 0.05 * Math.sin(T * 0.7), 0.10 * Math.sin(T * 0.7 + 0.6)] }); },
    /** Drawn back and arched clear of the jaw, tip curled, shivering with the voice. */
    roar(k, t) { const s = Math.sin(t * 73) * 0.6 + Math.sin(t * 51) * 0.4; add(k, { out: 0.08, cup: 0.55, p: [-0.30 + 0.012 * s, -0.10, 0.10 + 0.02 * s, -0.42 + 0.05 * s] }); },
    /** One stroke over a paw: low and forward, up, back in. ph runs 0..1. */
    stroke(k, ph) { const c = Math.cos(ph * 6.2832), s = Math.sin(ph * 6.2832); add(k, { out: 0.58 + 0.34 * s, cup: -0.25 + 0.3 * c, p: [-0.10 - 0.05 * s, -0.10 * c - 0.05, -0.30 * c - 0.05, -0.55 * c - 0.05], y: [0.02, 0.03, 0.05, 0.06] }); },
    /** Over the lip and up across the nose, from one corner of the mouth to the other. t 0..1, d = +1 starts at her left. */
    lick(t, d) { const o = step(0.02, 0.30, t) * (1 - step(0.74, 0.98, t)), u = step(0.14, 0.42, t) * (1 - step(0.72, 0.94, t)), w = d * (1 - 2 * step(0.22, 0.78, t)); add(1, { out: 1.02 * o, cup: 0.5 * u, p: [-0.06 * o - 0.05 * u, 0.02 - 0.20 * u, 0.06 * o - 0.92 * u, 0.12 * o - 1.12 * u], y: [0.07 * w * o, 0.13 * w * o, 0.24 * w * o, 0.30 * w * o], r: [0, 0.05 * w, 0.16 * w * u, 0.22 * w * u] }); },
    /** A yawn: the whole tongue unrolls and the tip scrolls up and back. k 0..1. */
    yawn(k) { add(1, { out: 0.62 * k, cup: 0.75 * k, p: [-0.20 * k, 0.04 * k, -0.55 * k * k, -1.55 * k * k] }); },
    /** Something is held between the teeth. */
    hold(k) { add(k, { out: -0.12, p: [0.05, 0.04, 0.03, 0.02] }); },
    // ---------------------------------------------------------------- frame
    /** open = angle of the jaw. */
    update(dt, open) {
      T += dt; J[0].parent.updateWorldMatrix(true, false); pos.copy(rest[0]).applyMatrix4(J[0].parent.matrixWorld); J[0].parent.getWorldQuaternion(hq).invert(); acc.set(0, 0, 0);
      if (first || pos.distanceToSquared(last) > 4) { vel.set(0, 0, 0); first = false; } else if (dt > 0) { nv.subVectors(pos, last).divideScalar(dt); acc.subVectors(nv, vel).divideScalar(dt).clampLength(0, 60).applyQuaternion(hq); vel.copy(nv); } last.copy(pos);
      const g = pos.set(0, -1, 0).applyQuaternion(hq), loose = cl(open * 2.2, 0, 1) * cl(0.25 + x[12][0], 0, 1); // a tongue pressed between closed jaws cannot swing
      for (let i = 0; i < 4; i++) { const sag = TONGUE.sag[i] * 9.8, sw = TONGUE.swing[i]; up[i] = (acc.y * sw + -(g.y + 1) * sag * 0.5 + 0) * loose; side[i] = (-acc.x * sw + g.x * sag * 0.6) * loose; }
      const room = cl((open + 0.02) / 0.12, 0, 1), o = spring(12, want.out * (want.out > 0 ? room : 1), 24, 0.8, dt), s = 1 + TONGUE.stretch * o; U.uCup.value = spring(13, want.cup * (0.2 + 0.8 * room), 22, 0.7, dt); U.uOpen.value = cl(open / 0.5, 0, 1);
      for (let i = 0; i < 4; i++) { const lim = i ? 1.6 : 0.5, w = TONGUE.stiff[i], p = cl(spring(i, (want.p[i] + up[i]) * (0.15 + 0.85 * room), w, TONGUE.damp, dt), -lim, lim * 0.8), y = cl(spring(4 + i, (want.y[i] + side[i]) * room, w, TONGUE.damp, dt), -0.8, 0.8), r = spring(8 + i, want.r[i] * room, w, TONGUE.damp, dt);
        P[i] = p; J[i].rotation.set(p, y, r, 'YXZ'); J[i].position.copy(rest[i]); if (i) J[i].position.multiplyScalar(s); else J[i].position.z += TONGUE.slide * o; }
      const thin = 1 / Math.sqrt(Math.max(0.6, s)); J[3].scale.set(0.35 + 0.65 * thin, 0.5 + 0.5 * thin, s); // the tip has no joint after it, so it stretches by scale: longer means thinner
      if (o > 0.3) slide();
      return open > 0.012 || o > 0.03;
    },
    rnd,
  };
  return api;
}
