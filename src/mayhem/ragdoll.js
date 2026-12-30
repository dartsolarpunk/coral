// Limp bodies. A handful of heavy points joined by sticks fall, tumble and come to rest on whatever is there; the bones of the real model are turned to follow, so the skin bends with them.
//   const r = new Ragdoll(ctx, spec, { bone, rest, group, scale })     bone / rest: by name; rest = place in the model at rest, metres. All bones have identity rotation at rest.
//   r.start(vel, spin)  takes over from the pose the body is in right now     r.step(dt)     r.pose()  bones and group     r.kick(point, v, R)
//   r.still = seconds it has lain still     r.mid = middle of the body     r.save() / r.blend(k) = the last limp pose, mixed over whatever an animator has just set
// spec: { spine, neck, head, nose, tail, fore: [[L...],[R...]], hind: [[L...],[R...]], r: thickness of body and limb } (SPECS below)
import * as THREE from 'three';
import { clamp, lerp } from '../core/util.js';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z), Q = () => new THREE.Quaternion(), LR = (...n) => ['L', 'R'].map((s) => n.map((k) => k + s));
export const SPECS = {
  coral: { spine: ['hips', 'spine1', 'spine2', 'spine3', 'spine4', 'chest'], neck: ['neck1', 'neck2', 'neck3'], head: 'head', nose: [0, 0.70, 0.96], jaw: ['jaw', 0.16], tail: ['tail1', 'tail2', 'tail3', 'tail4', 'tail5', 'tail6', 'tail7', 'tail8', 'tail9', 'tail10', 'tail11'], fore: LR('humerus', 'radius', 'carpus', 'handToe'), hind: LR('femur', 'tibia', 'tarsus', 'footToe'), tip: [0, -0.02, 0.09], keep: ['scapulaL', 'scapulaR'], r: [0.135, 0.045], up: 0.16 },
  boar: { spine: ['hips', 'spine', 'chest'], neck: ['neck'], head: 'head', nose: [0, 0.52, 0.80], jaw: ['jaw', 0.12], tail: ['tail1', 'tail2'], fore: LR('fA', 'fB', 'fC', 'fD'), hind: LR('hA', 'hB', 'hC', 'hD'), tip: [0, -0.06, 0.03], r: [0.17, 0.05], up: 0.19 },
  dragon: { spine: ['hips', 'spine1', 'spine2', 'chest'], neck: ['neck1', 'neck2'], head: 'head', nose: [0, 0.345, 1.04], jaw: ['jaw', 0.14], tail: ['tail1', 'tail2', 'tail3', 'tail4', 'tail5', 'tail6', 'tail7'], fore: LR('fA', 'fB', 'fC'), hind: LR('hA', 'hB', 'hC'), tip: [0, -0.03, 0.09], r: [0.13, 0.045], up: 0.12 },
  bird: { spine: ['body'], neck: ['neck1', 'neck2'], head: 'head', nose: null, jaw: ['jaw', 0.2], tail: ['tail'], fore: LR('wA', 'wB', 'wC', 'wD'), hind: LR('lA', 'lB', 'lC'), tip: null, r: [0.065, 0.02], up: 0.06 },
};
const a = V(), b = V(), c = V(), d = V(), n0 = V(), m0 = new THREE.Matrix4(), q0 = Q(), q1 = Q(), X = V(), Y = V(), Z = V();
/** Turn whose Z runs along `f` and whose X lies toward `l`. */
const frame = (f, l, out) => { Z.copy(f).normalize(); X.copy(l).addScaledVector(Z, -l.dot(Z)).normalize(); Y.crossVectors(Z, X); return out.setFromRotationMatrix(m0.makeBasis(X, Y, Z)); };

export class Ragdoll {
  constructor(ctx, S, { bone, rest, group, scale = 1 }) {
    this.ctx = ctx; this.S = S; this.bone = bone; this.rest = rest; this.group = group; this.scale = scale; const P = (this.P = []), L = (this.L = []);
    const dim = (t) => t * scale; const pt = (name, off, r, w = 1) => { const at = rest[name].clone(); if (off) at.add(off); P.push({ name, off: off || V(), at, p: V(), o: V(), r: dim(r), w, hit: 0 }); return P.length - 1; };
    const [rb, rl] = S.r, sp = S.spine, H = sp[0], C = sp[sp.length - 1], up = V(0, S.up, 0);
    const hl = pt(S.hind[0][0], null, rb, 0.45), hr = pt(S.hind[1][0], null, rb, 0.45), sl = pt(S.fore[0][0], null, rb * 0.95, 0.45), sr = pt(S.fore[1][0], null, rb * 0.95, 0.45); const mid = V().addVectors(rest[S.hind[0][0]], rest[S.fore[0][0]]).multiplyScalar(0.5); mid.x = 0; const mb = sp[Math.floor((sp.length - 1) / 2)], um = pt(mb, mid.clone().add(up).sub(rest[mb]), rb * 0.55, 0.5);
    this.T = { hl, hr, sl, sr, um }; const stick = (i, j, k = 1, lo = 0, hi = 0) => L.push({ i, j, l: P[i].at.distanceTo(P[j].at) * scale, k, lo, hi }); // lo/hi: a rope that only holds between these shares of its rest length
    stick(hl, hr); stick(sl, sr); for (const q of [hl, hr, sl, sr]) stick(q, um, 0.95); stick(hl, sl, 0.55); stick(hr, sr, 0.55); stick(hl, sr, 0.4); stick(hr, sl, 0.4);
    // neck and head
    const n = S.neck, k0 = pt(n[0], null, rl * 1.4, 0.7); stick(k0, sl); stick(k0, sr); stick(k0, um, 0.9); const k1 = pt(S.head, null, rl * 1.7, 0.7); stick(k0, k1); stick(k1, um, 0.3, 0.72, 1.06); stick(k1, sl, 0.2, 0.6, 1.25); stick(k1, sr, 0.2, 0.6, 1.25); const nose = S.nose ? V(...S.nose).sub(rest[S.head]) : V(0, -0.1, 0.35).multiplyScalar(rest[S.head].length()), k2 = pt(S.head, nose, rl * 1.1, 0.9); stick(k1, k2); stick(k2, k0, 0.35, 0.62, 1.05); this.N = { k0, k1, k2, names: n };
    // tail
    this.tail = []; if (S.tail.length) { const t = S.tail, last = rest[t[t.length - 1]].clone().sub(t.length > 1 ? rest[t[t.length - 2]] : rest[H]).multiplyScalar(t.length > 1 ? 1 : 0.55), m = Math.min(4, Math.max(2, Math.ceil(t.length / 3) + 1)), idx = []; for (let i = 0; i < m; i++) idx.push(Math.round((i / (m - 1)) * t.length)); let prev = -1; idx.forEach((q, i) => { const e = q >= t.length, x = pt(t[Math.min(q, t.length - 1)], e ? last : null, rl * lerp(1.1, 0.5, i / m), i ? 1.1 : 0.7); if (i) stick(prev, x); else { stick(x, hl); stick(x, hr); stick(x, um, 0.8); } this.tail.push({ i: x, q }); if (i > 1) stick(this.tail[i - 2].i, x, 0.12, 0.6, 1.05); prev = x; }); if (this.tail.length > 1) stick(this.tail[1].i, um, 0.12, 0.7, 1.08); }
    // legs or wings. They fold, but not through the body, and not flat on themselves
    this.limbs = []; for (const [set, root, other, twin] of [[S.fore, [sl, sr], [hl, hr], [sr, sl]], [S.hind, [hl, hr], [sl, sr], [hr, hl]]]) for (const s of [0, 1]) { const names = set[s], ids = [root[s]]; for (let i = 1; i < names.length; i++) ids.push(pt(names[i], null, rl * lerp(1.1, 0.75, i / names.length), 1.15)); if (S.tip) ids.push(pt(names[names.length - 1], V(...S.tip), rl * 0.7, 1.3)); for (let i = 1; i < ids.length; i++) stick(ids[i - 1], ids[i]); for (let i = 2; i < ids.length; i++) stick(ids[i - 2], ids[i], 0.5, 0.5, 1.12); stick(ids[1], um, 0.2, 0.66, 1.3); stick(ids[ids.length - 1], um, 0.15, 0.5, 1.35); stick(ids[2], other[s], 0.15, 0.55, 1.35); stick(ids[2], twin[s], 0.15, 0.6, 1.6); this.limbs.push({ names, ids, hind: set === S.hind }); }
    for (const q of L) if (q.lo) { q.lo *= q.l; q.hi *= q.l; }
    // rest frames of the two halves of the trunk
    const A = (i) => P[i].at; this.restH = frame(a.copy(A(um)).sub(b.addVectors(A(hl), A(hr)).multiplyScalar(0.5)), c.subVectors(A(hl), A(hr)), Q()).invert(); this.restC = frame(a.addVectors(A(sl), A(sr)).multiplyScalar(0.5).sub(A(um)), c.subVectors(A(sl), A(sr)), Q()).invert();
    this.abs = {}; for (const k in bone) this.abs[k] = Q(); this.saved = {}; this.parent = {}; for (const k in bone) this.parent[k] = bone[k].parent?.isBone ? bone[k].parent.name : null; this.mid = V(); this.vel = V(); this.still = 0; this.t = 0; this.wet = 0; this.acc = 0; this.hitV = 0; this.on = false; this.near = []; this.nearAt = V(1e9, 0, 0);
  }
  start(vel = V(), spin = V()) { this.group.updateMatrixWorld(true); const h = 1 / 60; this.mid.set(0, 0, 0); for (const q of this.P) { q.p.copy(q.off).applyMatrix4(this.bone[q.name].matrixWorld); this.mid.add(q.p); } this.mid.multiplyScalar(1 / this.P.length); for (const q of this.P) { a.subVectors(q.p, this.mid); b.crossVectors(spin, a).add(vel); q.o.copy(q.p).addScaledVector(b, -h * (0.88 + 0.24 * Math.random())); } this.still = this.t = this.wet = this.acc = 0; this.on = true; this.calm = false; return this; }
  /** A shove from a point: everything within R moves away from it. */
  kick(from, v, R = 3) { this.still = 0; this.calm = false; for (const q of this.P) { a.subVectors(q.p, from); const l = a.length() || 1, k = clamp(1 - l / R); if (k > 0) q.o.addScaledVector(a, (-v * k) / l / 60); } }
  push(v) { this.still = 0; this.calm = false; for (const q of this.P) q.o.addScaledVector(v, -1 / 60); }
  step(dt) {
    if (!this.on) return; this.t += dt; if (this.calm) return; this.acc = Math.min(this.acc + dt, 3.2 / 60); const { P, L, ctx } = this, ph = ctx.physics, h = 1 / 60; this.hitV = 0; let n = 0;
    while (this.acc >= h) { this.acc -= h; n++; if (this.nearAt.distanceToSquared(this.mid) > 0.5) { this.nearAt.copy(this.mid); const m = this.mid, s = new Set(); for (const [x, z] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) for (const k of ph.near(m.x + x, m.z + z)) s.add(k); this.near = [...s].filter((k) => k.enabled && k.tag !== 'panther' && k.tag !== 'perch' && !(k.type === 'capsule' && Math.max(k.r, k.r2 || 0) < 0.05)); }
      let slow = 0; this.wet = 0; for (const q of P) { a.subVectors(q.p, q.o); const wl = ph.waterAt(q.p.x, q.p.z), under = wl > q.p.y - q.r ? clamp((wl - q.p.y + q.r) / (2 * q.r + 0.05)) : 0; let k = 0.9985; if (under > 0) { k = lerp(0.9985, 0.93, under); this.wet += under; } if (a.lengthSq() > 0.36) a.setLength(0.6); q.o.copy(q.p); q.p.addScaledVector(a, k); q.p.y += (-9.81 + under * 13.5) * h * h; slow = Math.max(slow, a.lengthSq()); q.hit = 0; }
      for (let it = 0; it < 7; it++) { for (const s of L) { const A = P[s.i], B = P[s.j]; a.subVectors(B.p, A.p); const l = a.length() || 1e-4; let want = s.l; if (s.lo) { if (l < s.lo) want = s.lo; else if (l > s.hi) want = s.hi; else continue; } const e = ((l - want) / l) * s.k / (A.w + B.w); A.p.addScaledVector(a, e * A.w); B.p.addScaledVector(a, -e * B.w); }
        if (it % 2 === 0) for (const q of P) { const g = ph.groundY(q.p.x, q.p.z) + q.r; if (q.p.y < g) { if (!q.hit) { const v = (q.o.y - q.p.y) * 60; this.hitV = Math.max(this.hitV, v); } q.p.y = g; q.hit = 1; }
          for (const s of this.near) { const bb = s.bb; if (!bb || q.p.x < bb.min.x - q.r || q.p.x > bb.max.x + q.r || q.p.z < bb.min.z - q.r || q.p.z > bb.max.z + q.r || q.p.y < bb.min.y - q.r || q.p.y > bb.max.y + q.r) continue; const dd = ph.sdf(s, q.p) - q.r; if (dd < 0) { ph.sdfNormal(s, q.p, n0); q.p.addScaledVector(n0, Math.min(-dd, 0.12)); q.hit = 1; } } } }
      for (const q of P) if (q.hit) { a.subVectors(q.p, q.o); q.o.addScaledVector(a, 0.32); } // friction
      this.still = slow < 1.6e-5 || (this.t > 7 && slow < 1.5e-4) ? this.still + h : 0; }
    if (n) { const m = b.copy(this.mid); this.mid.set(0, 0, 0); const T = this.T; for (const i of [T.hl, T.hr, T.sl, T.sr]) this.mid.addScaledVector(P[i].p, 0.25); this.vel.subVectors(this.mid, m).multiplyScalar(60 / n); this.wet /= P.length; } if (this.still > 0.7) this.calm = true;
  }
  /** Sets every bone of the trunk, neck, tail and limbs, and the group, so that the model lies where the points are. */
  pose() {
    const { P, T, S, bone, rest, abs, group, scale } = this, sp = S.spine, p = (i) => P[i].p; const hm = a.addVectors(p(T.hl), p(T.hr)).multiplyScalar(0.5).clone(), sm = b.addVectors(p(T.sl), p(T.sr)).multiplyScalar(0.5).clone();
    const QH = frame(c.subVectors(p(T.um), hm), d.subVectors(p(T.hl), p(T.hr)), (this._h ||= Q())).multiply(this.restH), QC = frame(c.subVectors(sm, p(T.um)), d.subVectors(p(T.sl), p(T.sr)), (this._c ||= Q())).multiply(this.restC); if (sp.length === 1) QH.slerp(QC, 0.5);
    // the group carries the hips; the rest hangs on it
    const rh = c.addVectors(P[T.hl].at, P[T.hr].at).multiplyScalar(0.5); group.quaternion.copy(QH); group.position.copy(rh).multiplyScalar(-scale).applyQuaternion(QH).add(hm); const root = bone.root; if (root) { root.position.set(0, 0, 0); root.quaternion.identity(); abs.root.copy(QH); }
    const put = (k, q) => { abs[k].copy(q); const pr = this.parent[k]; bone[k].quaternion.copy(q0.copy(pr ? abs[pr] : QH).invert().multiply(q)); }; const base = (k, par) => { const r = this.parent[k] ? rest[this.parent[k]] : null; if (r && par !== false) bone[k].position.subVectors(rest[k], r); };
    sp.forEach((k, i) => { if (sp.length > 1) q1.slerpQuaternions(QH, QC, i / (sp.length - 1)); else q1.copy(QH); put(k, q1); if (i === 0) bone[k].position.copy(rest[k]).sub(this.parent[k] ? rest[this.parent[k]] : V()); else base(k); });
    for (const k of S.keep || []) { abs[k].copy(abs[this.parent[k]]); bone[k].quaternion.identity(); base(k); }
    /** Bone k points along dir (world), as its rest direction r0 would with its parent's turn. */
    const aim = (k, r0, dir, mix = 1) => { const pq = abs[this.parent[k]]; c.copy(r0).applyQuaternion(pq).normalize(); q1.setFromUnitVectors(c, d.copy(dir).normalize()).multiply(pq); if (mix < 1) q1.slerp(pq, 1 - mix); put(k, q1); base(k); };
    const N = this.N, nd = V().subVectors(p(N.k1), p(N.k0)), nr = V().subVectors(rest[S.head], rest[N.names[0]]); N.names.forEach((k, i) => aim(k, nr, nd, (i + 1) / N.names.length)); aim(S.head, V().subVectors(P[N.k2].at, P[N.k1].at), V().subVectors(p(N.k2), p(N.k1))); if (S.jaw) { const j = bone[S.jaw[0]]; j.quaternion.setFromAxisAngle(a.set(1, 0, 0), S.jaw[1]); abs[S.jaw[0]].copy(abs[S.head]).multiply(j.quaternion); }
    for (let i = 0; i < this.tail.length - 1; i++) { const A = this.tail[i], B = this.tail[i + 1], dir = V().subVectors(p(B.i), p(A.i)), r0 = V().subVectors(P[B.i].at, P[A.i].at), m = B.q - A.q; for (let j = 0; j < m; j++) { const k = S.tail[A.q + j]; if (k) aim(k, r0, dir, m > 1 ? 0.45 + 0.55 * (j / (m - 1)) : 1); } }
    for (const l of this.limbs) l.names.forEach((k, i) => { if (i + 1 < l.ids.length) aim(k, a.subVectors(P[l.ids[i + 1]].at, P[l.ids[i]].at).clone(), b.subVectors(p(l.ids[i + 1]), p(l.ids[i])).clone()); else { abs[k].copy(abs[this.parent[k]]); bone[k].quaternion.identity(); } });
    group.updateMatrixWorld(true);
  }
  /** Remember this pose, to get up from it. */
  save() { for (const k in this.bone) (this.saved[k] ||= Q()).copy(this.bone[k].quaternion); (this.gp ||= V()).copy(this.group.position); (this.gq ||= Q()).copy(this.group.quaternion); }
  /** k = 1 still lying, 0 = all the animator's. */
  blend(k) { for (const n in this.saved) this.bone[n].quaternion.slerp(this.saved[n], k); this.group.position.lerp(this.gp, k); this.group.quaternion.slerp(this.gq, k); this.group.updateMatrixWorld(true); }
}
