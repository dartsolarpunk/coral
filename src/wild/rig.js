// Movement of the wild animals. Two rigs drive the bones of a body made by body.js:
//   makeWalker(ctx, body, kind) for the boar and the dragon lizard: paws and hooves lock to the ground, legs solve themselves, spine, head and tail follow
//   makeFlyer(ctx, body, kind)  for the eagle and the falcon: beating, gliding, folding wings, gripping feet, perching
// All maths is in the group's space: origin on the ground (walkers) or at the body (flyers), +Z nose, +X left. Bones have identity rotation at rest.
import * as THREE from 'three';
import { clamp, damp, lerp, smoothstep, wrapAngle } from '../core/util.js';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z), Q = () => new THREE.Quaternion(), E = new THREE.Euler(0, 0, 0, 'YXZ'), PI2 = Math.PI * 2, frac = (x) => x - Math.floor(x);
const ypr = (q, y, p, r) => q.setFromEuler(E.set(p, y, r)); // p > 0 = nose down, y > 0 = to the left, r > 0 = left side up
const qa = Q(), qb = Q(), va = V(), vb = V(), vc = V(), vd = V(), ve = V(), up = V(0, 1, 0);

class Rig {
  constructor(body) {
    const names = Object.keys(body.rest), ix = Object.fromEntries(names.map((n, i) => [n, i])); this.body = body; this.ix = ix; this.b = names.map((n) => body.bone[n]); this.par = names.map((n) => (body.bone[n].parent?.isBone ? ix[body.bone[n].parent.name] : -1)); this.R = names.map((n) => body.rest[n]); this.off = names.map((n, i) => (this.par[i] < 0 ? this.R[i].clone() : this.R[i].clone().sub(this.R[this.par[i]]))); this.Q = names.map(Q); this.P = this.R.map((r) => r.clone());
  }
  /** Turn bone i to q in group space. Parents first. */
  abs(i, q) { const p = this.par[i]; this.Q[i].copy(q); if (p < 0) { this.b[i].quaternion.copy(q); this.b[i].position.copy(this.P[i]); return; } this.b[i].quaternion.copy(qb.copy(this.Q[p]).conjugate().multiply(q)); this.P[i].copy(this.off[i]).applyQuaternion(this.Q[p]).add(this.P[p]); }
  /** Turn bone i by q relative to its parent. */
  rel(i, q) { const p = this.par[i]; qa.copy(this.Q[p]).multiply(q); this.abs(i, qa); }
  /** Point bone i so that its rest direction d0 looks along d1, starting from its parent's turn. */
  aim(i, d0, d1) { const p = this.par[i]; vd.copy(d0).applyQuaternion(this.Q[p]).normalize(); qa.setFromUnitVectors(vd, ve.copy(d1).normalize()).multiply(this.Q[p]); this.abs(i, qa); }
}
/** Two-bone solve: where the middle joint goes so that A-M = l1 and M-T = l2, bent toward pole. T is pulled in when out of reach. */
function knee(A, T, l1, l2, pole, out) { va.subVectors(T, A); let d = va.length(); const max = (l1 + l2) * 0.998; if (d > max) { va.multiplyScalar(max / d); T.copy(A).add(va); d = max; } d = Math.max(d, Math.abs(l1 - l2) + 1e-3, 1e-3); va.divideScalar(va.length() || 1); const x = clamp((l1 * l1 - l2 * l2 + d * d) / (2 * d), -l1, l1), h = Math.sqrt(Math.max(0, l1 * l1 - x * x)); vb.copy(pole).addScaledVector(va, -pole.dot(va)).normalize(); return out.copy(A).addScaledVector(va, x).addScaledVector(vb, h); }

const WALK = {
  boar: { legs: [['fA', 'fB', 'fC', 'fD'], ['hA', 'hB', 'hC', 'hD']], pole: [V(0, 0, -1), V(0.15, 0, 1)], foot: 0.052, stride: (v) => 0.62 + 0.20 * v, duty: (v) => clamp(0.66 - 0.055 * v, 0.34, 0.66), lift: (v) => 0.05 + 0.014 * v, off: (v) => (v < 1.7 ? [0.5, 0, 0.25, 0.75] : v < 4.2 ? [0.5, 0, 0, 0.5] : [0.55, 0.45, 0.02, 0.1]), spine: ['hips', 'spine', 'chest'], neck: ['neck'], tail: ['tail1', 'tail2'], bob: 0.014, sway: 0.02, lieH: -0.40, sideH: 0.20 },
  dragon: { legs: [['fA', 'fB', 'fC'], ['hA', 'hB', 'hC']], pole: [V(0.35, 1, -0.5), V(0.4, 1, 0.55)], foot: 0.057, stride: (v) => 0.62 + 0.13 * v, duty: (v) => clamp(0.68 - 0.05 * v, 0.42, 0.68), lift: (v) => 0.06 + 0.01 * v, off: () => [0.5, 0, 0.03, 0.53], spine: ['hips', 'spine1', 'spine2', 'chest'], neck: ['neck1', 'neck2'], tail: ['tail1', 'tail2', 'tail3', 'tail4', 'tail5', 'tail6', 'tail7'], bob: 0.006, sway: 0.20, lieH: -0.145, sideH: 0.17 },
};
/** channels the brain may set (all optional, 0 = normal): h body height, pitch, roll, neckP, neckY, headP, headY, headR, jaw, ears, lie, dead, tailY (whip), tongue, shiver, reachF (front paw scrape phase) */
export const CH = ['h', 'pitch', 'roll', 'neckP', 'neckY', 'headP', 'headY', 'headR', 'jaw', 'ears', 'lie', 'dead', 'tailY', 'tongue', 'shiver', 'scrape'];

export function makeWalker(ctx, body, kind) {
  const K = WALK[kind], r = new Rig(body), I = r.ix, S = body.scale, has = (n) => I[n] !== undefined, spine = K.spine.map((n) => I[n]), neck = K.neck.map((n) => I[n]), tail = K.tail.map((n) => I[n]), head = I.head, jaw = I.jaw;
  const legs = []; for (const f of [0, 1]) for (const sd of [1, -1]) { const n = K.legs[f].map((q) => I[q + (sd > 0 ? 'L' : 'R')]), R = n.map((i) => r.R[i]), end = R[R.length - 1]; legs.push({ f, sd, n, R, l1: R[0].distanceTo(R[1]), l2: R[1].distanceTo(R[2]), dA: R[1].clone().sub(R[0]), dB: R[2].clone().sub(R[1]), dC: R[3] ? R[3].clone().sub(R[2]) : null, home: end, pole: K.pole[f].clone().multiply(V(sd, 1, 1)), W: V(), from: V(), s: 1, p: 0, stance: true, T: V(), M: V(), C: V(), gy: 0, fold: 0, fresh: true }); }
  const now = Object.fromEntries(CH.map((c) => [c, 0])), want = { ...now }, g = body.group, inv = new THREE.Matrix4(), gyaw = { v: 0 }; let ph = Math.random(), bodyY = 0, pit = 0, rol = 0, bend = 0, t = Math.random() * 50, lastYaw = null, vS = 0, vTurn = 0, blink = 0; const tq = tail.map(() => 0);
  const q1 = Q(), q2 = Q(), hip = V(), v1 = V(), v2 = V(), ground = (x, z) => ctx.physics.groundY(x, z);
  /** pos = ground point under the middle, yaw, v = forward speed (m/s in the world). near = full footwork, else a cheaper walk. */
  function update(dt, pos, yaw, v, near = true, look = null) {
    t += dt; if (lastYaw === null) lastYaw = yaw; const om = clamp(wrapAngle(yaw - lastYaw) / Math.max(dt, 1e-3), -4, 4); lastYaw = yaw; vTurn = damp(vTurn, om, 8, dt); vS = damp(vS, v, 12, dt); for (const c of CH) now[c] = damp(now[c], want[c], c === 'dead' ? 6 : c === 'lie' ? 2.2 : c === 'jaw' || c === 'tailY' || c === 'headP' || c === 'scrape' ? 13 : 8, dt);
    const n = now, alive = 1 - n.dead, sp = Math.abs(vS) / S, move = Math.max(sp, Math.abs(vTurn) * 0.3), stride = K.stride(sp), f = move > 0.06 ? Math.max(0.7, move / stride) : 0, D = K.duty(sp), off = K.off(sp); ph = frac(ph + f * dt * (vS < -0.05 ? -1 : 1));
    g.position.copy(pos); g.rotation.set(0, yaw, 0); g.updateMatrix(); g.updateMatrixWorld(false); inv.copy(g.matrixWorld).invert(); const cy = Math.cos(yaw), sy = Math.sin(yaw), W2 = (x, z, o) => o.set(pos.x + (x * cy + z * sy) * S, 0, pos.z + (-x * sy + z * cy) * S);
    // ---- feet
    let hf = 0, hh = 0, hl = 0, hr = 0; const lie = smoothstep(0, 1, n.lie);
    for (let i = 0; i < 4; i++) { const l = legs[i], hx = l.home.x * (1 + 0.05 * lie), hz = l.home.z - lie * 0.10 * (l.f ? -1 : 1) - vTurn * 0.0; const p = frac(ph + off[i]);
      if (l.fresh) { W2(hx, hz, l.W); l.W.y = ground(l.W.x, l.W.z); l.fresh = false; l.stance = true; l.s = 1; }
      const T = f > 0 ? 1 / f : 1, adv = sp * D * T * 0.5 * Math.sign(vS || 1);
      if (l.stance) { l.C.copy(l.W).applyMatrix4(inv); const dx = l.C.x - hx, dz = l.C.z - hz; if ((f > 0 && p > D) || dx * dx + dz * dz > (0.36 + sp * 0.05) ** 2 || (f === 0 && dx * dx + dz * dz > 0.012 && !legs.some((o) => !o.stance))) { l.stance = false; l.s = 0; l.from.copy(l.W); l.dur = f > 0 ? Math.max(0.09, (1 - D) * T) : 0.26; } }
      if (!l.stance) { l.s = Math.min(1, l.s + dt / l.dur); const turn = vTurn * D * T * 0.25; W2(hx + hz * turn, hz + adv - hx * turn, v1); v1.y = ground(v1.x, v1.z); const e = l.s * l.s * (3 - 2 * l.s); l.W.lerpVectors(l.from, v1, e); l.W.y = Math.max(lerp(l.from.y, v1.y, e), ground(l.W.x, l.W.z)); if (l.s >= 1) { l.stance = true; if (near && move > 0.8) onStep?.(l.W, sp, l); } }
      const y = l.W.y; if (l.f) hh += y / 2; else hf += y / 2; if (l.sd > 0) hl += y / 2; else hr += y / 2; }
    // ---- body follows the ground under its feet
    const zf = legs[0].home.z, zh = legs[2].home.z, pT = Math.atan2(hf - hh, (zf - zh) * S), rT = Math.atan2(hl - hr, Math.abs(legs[0].home.x) * 2 * S) * 0.6, yT = (hf * -zh + hh * zf) / (zf - zh); if (Math.abs(bodyY - yT) > 1.5) bodyY = yT; bodyY = damp(bodyY, yT, 14, dt); pit = damp(pit, clamp(pT, -0.7, 0.7), 9, dt); rol = damp(rol, clamp(rT, -0.45, 0.45), 8, dt); bend = damp(bend, clamp(vTurn * 0.32, -0.7, 0.7), 6, dt);
    const gal = kind === 'boar' ? smoothstep(3.6, 5, sp) : 0, bob = (K.bob * Math.cos(PI2 * 2 * ph) * Math.min(1, move) * (1 - gal) + 0.045 * gal * Math.cos(PI2 * (ph - 0.1))) , rock = gal * 0.10 * Math.sin(PI2 * (ph - 0.1)), und = K.sway * Math.min(1, move * 1.4) * alive, w = PI2 * ph, breathe = Math.sin(t * (1.6 + 0.5 * sp)) * 0.004 * alive, shiv = n.shiver * Math.sin(t * 38) * 0.10;
    const dead = smoothstep(0, 1, n.dead), i0 = spine[0]; r.P[i0].copy(r.R[i0]); r.P[i0].y += (bodyY - pos.y) / S + bob + n.h + lerp(K.lieH * lie, K.sideH - r.R[i0].y, dead) + breathe; ypr(q1, und * Math.sin(w) * (kind === 'dragon' ? 0.9 : 0.4), -pit + n.pitch + rock, rol + n.roll + shiv + dead * 1.45); v1.set(0, 0, -r.R[i0].z).applyQuaternion(q1); r.P[i0].z = -v1.z; r.P[i0].x = -v1.x; r.P[i0].y -= dead ? 0 : v1.y; r.abs(i0, q1); // turn about the middle, not the hips
    const ns = spine.length - 1; for (let i = 1; i <= ns; i++) { const k = i / ns; ypr(q1, bend / ns - und * 1.15 * Math.sin(w + 0.3) / ns * (kind === 'dragon' ? 1.6 : 0.8) + dead * 0.05, (gal * 0.16 * Math.cos(PI2 * (ph + 0.15)) + 0.02 * dead) / ns * (k), 0); r.rel(spine[i], q1); }
    // ---- neck and head: channels plus looking at something
    let ly = 0, lp = 0; if (look && alive > 0.5) { v1.copy(look).applyMatrix4(inv).sub(r.P[neck[0]]); ly = clamp(Math.atan2(v1.x, v1.z), -1.1, 1.1); lp = clamp(-Math.atan2(v1.y, Math.hypot(v1.x, v1.z)), -0.6, 0.6); if (v1.z < -0.4 && Math.abs(ly) >= 1.1) ly *= 0.6; } lookY = damp(lookY, ly, 5, dt); lookP = damp(lookP, lp, 5, dt);
    const nn = neck.length, nod = kind === 'boar' ? 0.035 * Math.cos(PI2 * 2 * ph + 0.6) * Math.min(1, move) : 0; for (let i = 0; i < nn; i++) { ypr(q1, (n.neckY + lookY * 0.5 + bend * 0.4 + (kind === 'dragon' ? und * 0.7 * Math.sin(w + 0.9) : 0)) / nn, (n.neckP + lookP * 0.35 + nod + pit * 0.45) / nn, 0); r.rel(neck[i], q1); }
    ypr(q1, n.headY + lookY * 0.5 - (kind === 'dragon' ? und * 0.5 * Math.sin(w + 0.9) : 0), n.headP + lookP * 0.55 + pit * 0.3 - gal * 0.05, n.headR); r.rel(head, q1); r.rel(jaw, ypr(q1, 0, Math.max(0, n.jaw) + dead * 0.12, 0));
    if (has('earL')) { const fl = n.ears, tw = Math.max(0, Math.sin(t * 1.3 + 2 * Math.sin(t * 0.7)) - 0.93) * 5; r.rel(I.earL, ypr(q1, -fl * 0.5, -fl * 0.9 + tw * 0.4, fl * 0.35)); r.rel(I.earR, ypr(q1, fl * 0.5, -fl * 0.9 - tw * 0.3, -fl * 0.35)); r.rel(I.snout, ypr(q1, 0.10 * Math.sin(t * 9) * n.ears * 0, 0, 0)); }
    if (has('tongue1')) { const o = n.tongue; body.bone.tongue1.scale.setScalar(o > 0.02 ? 1 : 0.35); r.rel(I.tongue1, ypr(q1, 0.25 * Math.sin(t * 17) * o, 0.12 * Math.sin(t * 23) * o, 0)); body.bone.tongue1.position.z = r.off[I.tongue1].z - 0.17 * (1 - o); r.rel(I.tongue2, ypr(q1, 0, 0.3 * Math.sin(t * 23 - 1) * o + 0.1, 0)); }
    // ---- tail: each piece trails the one before
    for (let i = 0; i < tail.length; i++) { const k = i / tail.length; if (kind === 'dragon') { const tgt = -und * 1.25 * Math.sin(w - 0.7 - k * 2.6) * 0.55 - bend * 0.28 + n.tailY * (0.36 - 0.10 * k); tq[i] = damp(tq[i], tgt, 14 - 7 * k, dt); ypr(q1, tq[i], (i === 0 ? -pit * -0.6 + n.h * 0.6 : 0) + lie * (i < 2 ? -0.10 : 0.03) + dead * 0.02, dead * 0.1); } else { tq[i] = damp(tq[i], Math.sin(t * (2.2 + n.ears * 3) + i) * 0.35 * alive + gal * 0.2 * Math.sin(w), 9, dt); ypr(q1, tq[i], (i ? 0 : 0.35 * gal + 0.4 * n.ears) * -1, 0); } r.rel(tail[i], q1); }
    // ---- legs
    for (const l of legs) { const A = r.P[l.n[0]], p = r.par[l.n[0]]; A.copy(r.off[l.n[0]]).applyQuaternion(r.Q[p]).add(r.P[p]); l.T.copy(l.W).applyMatrix4(inv); const lf = l.stance ? 0 : Math.sin(Math.PI * Math.pow(l.s, 0.8)) * K.lift(sp) * (1 + gal * 0.8); l.fold = damp(l.fold, l.stance ? 0 : Math.sin(Math.PI * Math.min(1, l.s * 1.25)), 30, dt); l.T.y += K.foot + lf; if (!l.f && l.sd > 0 && n.scrape > 0.01) { const q = frac(t * 1.7), sw = q < 0.55 ? 1 - q / 0.55 : (q - 0.55) / 0.45; l.T.z += n.scrape * (0.24 * sw - 0.16); l.T.y += n.scrape * (q > 0.55 ? 0.13 * Math.sin((q - 0.55) / 0.45 * Math.PI) : 0); l.fold = Math.max(l.fold, q > 0.55 ? 0.6 * n.scrape : 0); }
      if (l.dC) { // hoof, cannon, then the two upper bones
        const fold = l.fold * (l.f ? 0.55 : 0.95) + lie * (l.f ? 1.2 : 1.25); ypr(q1, 0, (l.f ? 1 : 1) * fold + (l.f ? -0.08 : 0) , 0); v1.copy(l.dC).applyQuaternion(q1); l.C.copy(l.T).sub(v1); if (lie > 0.01) l.C.y = Math.max(l.C.y, 0.06 + (l.W.y - pos.y) / S); }
      else l.C.copy(l.T);
      if (dead > 0.001) { v2.copy(l.R[2]).sub(l.R[0]).multiplyScalar(0.92).applyQuaternion(r.Q[p]).add(A); v2.y = Math.max(v2.y, 0.05); l.C.lerp(v2, dead); }
      v2.copy(l.pole); if (dead > 0.5) v2.applyQuaternion(r.Q[p]); knee(A, l.C, l.l1, l.l2, v2, l.M); v1.subVectors(l.M, A); r.aim(l.n[0], l.dA, v1); v1.subVectors(l.C, l.M); r.aim(l.n[1], l.dB, v1);
      if (l.dC) { v1.subVectors(l.T, l.C); if (dead > 0.001) { v2.copy(l.dC).applyQuaternion(r.Q[p]); v1.normalize().lerp(v2.normalize(), dead); } if (v1.lengthSq() < 1e-6) v1.set(0, -1, 0); r.aim(l.n[2], l.dC, v1); ypr(q1, 0, l.fold * 0.7 + lie * 0.6, 0); if (dead < 0.5) r.abs(l.n[3], q1); else r.rel(l.n[3], ypr(q1, 0, 0.3, 0)); }
      else { ypr(q1, -bend * 0.2, -pit * (1 - l.fold) + l.fold * 0.9, 0); if (dead < 0.5) r.abs(l.n[2], q1); else r.rel(l.n[2], ypr(q1, 0, 0.5, 0)); } }
    g.updateMatrixWorld(true);
  }
  let lookY = 0, lookP = 0, onStep = null;
  return { update, now, want, legs, set onStep(f) { onStep = f; }, reset() { for (const l of legs) l.fresh = true; lastYaw = null; }, point: (n, out) => out.setFromMatrixPosition(body.bone[n].matrixWorld), phase: () => ph };
}

const FLY = { eagle: { k: 1, freq: 2.5, amp: 0.62, stand: 0.262, up: 0.92 }, falcon: { k: 0.56, freq: 4.6, amp: 0.55, stand: 0.262, up: 0.98 } };
/** fly channels: flap 0..1 effort, fold 0..1, flare 0..1 (braking, talons out), sweep 0..1 (stoop), perch 0..1, headP, headY, headR, jaw, grip 0..1, dead 0..1, crouch, mantle (wings half open over a kill) */
export function makeFlyer(ctx, body, kind) {
  const K = FLY[kind], r = new Rig(body), I = r.ix, S = body.scale, k = K.k, CHF = ['flap', 'fold', 'flare', 'sweep', 'perch', 'headP', 'headY', 'headR', 'jaw', 'grip', 'dead', 'crouch', 'mantle', 'tuck'], now = Object.fromEntries(CHF.map((c) => [c, 0])), want = { ...now }, g = body.group; let ph = Math.random(), lookY = 0, lookP = 0, t = Math.random() * 40, sprd = 0; const q1 = Q(), q2 = Q(), q3 = Q(), v1 = V(), v2 = V(), inv = new THREE.Matrix4();
  const legs = [1, -1].map((sd) => { const s = sd > 0 ? 'L' : 'R', n = ['lA', 'lB', 'lC', 'lD'].map((q) => I[q + s]), R = n.map((i) => r.R[i]); return { sd, n, R, l1: R[0].distanceTo(R[1]), l2: R[1].distanceTo(R[2]), dA: R[1].clone().sub(R[0]), dB: R[2].clone().sub(R[1]), dC: R[3].clone().sub(R[2]), T: V(), C: V(), M: V(), toes: [0, 1, 2, 3].map((i) => I['t' + i + s]), step: 0 }; });
  /** pos = middle of the body in flight, or the point under the feet when perched (blended by the perch channel). pitch > 0 = nose up, bank > 0 = left wing up. */
  function update(dt, pos, yaw, pitch, bank, look = null, walk = 0) {
    t += dt; for (const c of CHF) now[c] = damp(now[c], want[c], c === 'fold' ? 5 : c === 'perch' ? 6 : c === 'jaw' || c === 'headP' ? 13 : 7, dt); const n = now, pe = smoothstep(0, 1, n.perch), ef = n.flap, fl = n.flare; ph = frac(ph + dt * K.freq * (0.72 + 0.45 * ef + 0.35 * fl) / Math.sqrt(S)); body.u.uFold.value = clamp(n.fold);
    const lift = (K.stand * k - n.crouch * 0.09 * k) * S * pe * (1 - n.dead * 0.72); g.position.copy(pos); g.position.y += lift; E.set(-pitch * (1 - pe) - n.dead * 0.1, yaw, bank * (1 - pe) + n.dead * 1.3); g.quaternion.setFromEuler(E); g.updateMatrix(); g.updateMatrixWorld(false); inv.copy(g.matrixWorld).invert();
    const w = PI2 * ph, amp = K.amp * clamp(ef + fl * 0.75), beat = Math.sin(w), vel = Math.cos(w), fold = clamp(n.fold), breathe = Math.sin(t * 2.4) * 0.012 * pe; const upr = K.up * (1 - n.crouch * 0.85) * (1 - n.mantle * 0.35) * (1 - n.dead);
    const i0 = I.body; r.P[i0].set(0, -amp * 0.035 * k * beat * (1 - pe), 0); ypr(q1, 0, -(upr * pe) - fl * 0.55 * (1 - pe) + breathe, walk * 0.10 * Math.sin(t * 9) * pe); r.abs(i0, q1); const bodyP = upr * pe + fl * 0.55 * (1 - pe);
    // neck keeps the head level, whatever the body does
    let ly = 0, lp = 0; if (look) { v1.copy(look).applyMatrix4(inv); ly = clamp(Math.atan2(v1.x, v1.z), -1.5, 1.5); lp = clamp(-Math.atan2(v1.y - 0.1, Math.hypot(v1.x, v1.z)), -0.8, 0.9); } lookY = damp(lookY, ly, 7, dt); lookP = damp(lookP, lp, 7, dt); const lev = bodyP + (pitch * (1 - pe)) * 0.7;
    r.rel(I.neck1, ypr(q1, lookY * 0.2 + n.headY * 0.3, lev * 0.22 + n.headP * 0.42 - 0.25 * pe * (1 - n.crouch), 0)); r.rel(I.neck2, ypr(q1, lookY * 0.3 + n.headY * 0.3, lev * 0.30 + n.headP * 0.34, 0)); r.rel(I.head, ypr(q1, lookY * 0.5 + n.headY * 0.4, lev * 0.48 + lookP + n.headP * 0.3 + 0.25 * pe, n.headR - bank * 0.8 * (1 - pe))); r.rel(I.jaw, ypr(q1, 0, n.jaw, 0));
    sprd = damp(sprd, fl * 0.9 + Math.abs(bank) * 0.25 * (1 - pe), 6, dt); r.rel(I.tail, ypr(q1, 0, (fl * 0.45 - 0.10 * pe) - amp * 0.10 * vel * (1 - pe), -bank * 0.35 * (1 - pe))); body.bone.tail.scale.set(1 + sprd * 1.5 - 0.35 * pe, 1, 1);
    for (const s of ['L', 'R']) { const sd = s === 'L' ? 1 : -1, sw = n.sweep, ma = n.mantle * (1 - 0.3 * Math.abs(Math.sin(t * 1.1)));
      // up and down stroke with the wrist trailing and the hand folding on the way up
      const fa = (0.16 + amp * beat) * (1 - fold) - 0.05 * fl, fb = -0.10 - amp * 0.30 * Math.sin(w - 0.5) + 0.0, fc = -0.10 + amp * 0.62 * Math.sin(w - 1.15) * -1 * -1, up_ = clamp(vel) * amp, tw = -vel * amp * 0.30;
      const yA = lerp(up_ * 0.25 + sw * 0.75 - fl * 0.25, 1.28, fold), yB = lerp(-up_ * 0.55 - sw * 1.15, -2.72, fold), yC = lerp(up_ * 0.75 + sw * 1.25, 2.92, fold), rl = lerp(fa + sw * 0.05, -1.18 + ma * 0.9, fold);
      q1.setFromEuler(E.set(tw * (1 - fold) - fl * 0.35, 0, rl * sd)); q2.setFromEuler(E.set(0, yA * sd * (1 - ma * 0.35), 0)); q3.copy(q1).multiply(q2); r.rel(I['wA' + s], q3); q1.setFromEuler(E.set(0, yB * sd * (1 - ma * 0.35), fb * (1 - fold) * sd, 'YXZ')); r.rel(I['wB' + s], q1); q1.setFromEuler(E.set(tw * 0.8 * (1 - fold), yC * sd * (1 - ma * 0.35), fc * (1 - fold) * sd, 'YXZ')); r.rel(I['wC' + s], q1); r.rel(I['wD' + s], q1.identity()); }
    // legs: tucked back in flight, thrown forward when striking or landing, standing when perched
    for (const l of legs) { const A = r.P[l.n[0]], p = r.par[l.n[0]]; A.copy(r.off[l.n[0]]).applyQuaternion(r.Q[p]).add(r.P[p]); const out = clamp(fl + n.grip * 0.3 * (1 - pe));
      const ws = walk * Math.sin(t * 9 + (l.sd > 0 ? 0 : Math.PI)); v1.set(l.sd * lerp(0.050, 0.060, pe) * k, 0, 0); // stand
      const sy = -lift / S + 0.0165 * k + Math.max(0, ws) * 0.05 * k; v1.y = sy; v1.z = (0.012 + ws * 0.06) * k; v2.set(l.sd * 0.045 * k, lerp(-0.055, -0.22, out) * k, lerp(-0.235, 0.10, out) * k); v2.lerp(v1, pe); if (n.dead > 0) v2.lerp(vc.set(l.sd * 0.05 * k, -0.20 * k, -0.02 * k), n.dead);
      // tarsus direction: along the body when tucked, upright when standing
      vc.set(0, lerp(lerp(-0.12, -0.62, out), -1, pe), lerp(lerp(-1, 0.78, out), 0.22, pe)).normalize().multiplyScalar(l.dC.length()); l.C.copy(v2).sub(vc); knee(A, l.C, l.l1, l.l2, v1.set(l.sd * 0.25, 0.1, 1), l.M); v1.subVectors(l.M, A); r.aim(l.n[0], l.dA, v1); v1.subVectors(l.C, l.M); r.aim(l.n[1], l.dB, v1); r.aim(l.n[2], l.dC, vc); ypr(q1, 0, lerp(lerp(1.35, -0.75, out), 0, pe), 0); r.abs(l.n[3], q1);
      const g0 = lerp(lerp(0.95, -0.25, out), 0.10, pe), cur = Math.max(g0, n.grip * 1.05); l.toes.forEach((i, q) => { const a = [-0.42, 0.02, 0.46, 3.05][q] * l.sd; q1.setFromAxisAngle(vc.set(Math.cos(a), 0, -Math.sin(a)), cur); r.rel(i, q1); }); }
    g.updateMatrixWorld(true);
  }
  return { update, now, want, point: (n, out) => out.setFromMatrixPosition(body.bone[n].matrixWorld), phase: () => ph };
}
