// Catch and recover. Part of the player controller (controller.js hands over its body `K`).
//  - aim: a leap that points within ~20 degrees of a branch, nest or trunk it can nearly make gets bent a little toward it
//  - seek: falling past wood within a paw's reach makes the forepaws go for it, then hook on
//  - hang: the body is a damped pendulum below the paws; it shimmies to where the branch bears it, then pulls itself up along a curve round the wood
import * as THREE from 'three';
import { clamp, lerp, damp, smoothstep, wrapAngle } from '../core/util.js';
import { STAND_EL, slim } from '../world/limbs.js';

const V = () => new THREE.Vector3(), Q = () => new THREE.Quaternion(), UP = V().set(0, 1, 0), HOLD_R = 0.035, TORSO = 0.32, CLEAR = 0.21, NOT = { _slim: false }; // TORSO: how far the spine line lies off the group's belly plane while climbing or hanging

export function createGrip(K) {
  const { ctx, F, pos, vel, state, shown, wantDir } = K, ph = ctx.physics, ev = ctx.events, L = ctx.layout;
  const a = V(), b = V(), c = V(), d = V(), S = V(), n = V(), X = V(), Y = V(), Z = V(), m4 = new THREE.Matrix4(), g1 = { y: 0, n: V(), s: null }, g2 = { y: 0, n: V(), s: null };
  let noGrab = null, noGrabT = 0, noAll = 0, target = null, aimT = 0, seekS = null, seekD = 9, slipT = 0, slipL = null, stubborn = null, stickHeld = false, fallTop = 0;
  /** What we hold: kind limb | rim | ledge; t along the limb; f = level unit vector from the cat to the wood; k = pivot of the pendulum. */
  const H = { on: false, kind: '', limb: null, tree: null, s: null, t: 0, f: V(), ax: V(), dir: V(), r: 0.1, k: V(), g: V(), L: 1, v: V(), time: 0, away: 0, pull: 0, dur: 0.8, te: 0, p0: V(), q0: Q(), qm: Q(), q1: Q(), c1: V(), c2: V(), e: V(), a0: V(), want: 0, fixed: V(), rel: V(), deep: 0, quick: false, jump: false, fromClimb: false, slope: 0 };

  // ---------------------------------------------------------------- small helpers
  const steep = (s) => Math.abs(s.b.y - s.a.y) > Math.sin(STAND_EL) * s.a.distanceTo(s.b);
  const topOver = (s, p) => { const x = s.b.x - s.a.x, z = s.b.z - s.a.z, t = clamp(((p.x - s.a.x) * x + (p.z - s.a.z) * z) / (x * x + z * z + 1e-6)); return lerp(s.a.y + s.r, s.b.y + s.r2, t); };
  /** How far out a limb still holds the cat's weight on its claws. */
  const holdT = (l) => { if (l._hold === undefined) { let t = 0; for (let i = 0; i <= 20; i++) if (l.radiusAt(i / 20) >= HOLD_R) t = i / 20; l._hold = t; } return l._hold; };
  const dust = (p, k) => { const w = ctx.weather?.particles; if (!w) return; for (let i = 0; i < k; i++) { const r = Math.random; w.spawn(w.KIND.PUFF, p.x + (r() - 0.5) * 0.3, p.y + (r() - 0.5) * 0.3, p.z + (r() - 0.5) * 0.3, (r() - 0.5) * 0.9, -0.4 - r() * 0.6, (r() - 0.5) * 0.9, 0.5 + r() * 0.3, 0.05, 0.26, 0.5, 0.38, 0.26, 0.4); } };
  const caught = (kind, p, strength, ref) => { ev.emit('catch', { pos: p.clone(), kind, strength: clamp(strength, 0.1, 1), tree: ref || null }); dust(p, 4 + Math.round(6 * strength)); };

  // ---------------------------------------------------------------- jump help
  /** Flight time until the feet come down to height y (rising first if vel.y > 0); if it never gets there, the time to the top. */
  function flight(y, leaps) {
    let y0 = pos.y, vy = vel.y, t = 0; if (leaps === 2 && vy > 0.8) { t = (vy - 0.8) / F.gUp; y0 += vy * t - F.gUp * t * t / 2; vy = F.leap2Up; } const up = Math.max(0, vy) / F.gUp, top = y0 + Math.max(0, vy) ** 2 / (2 * F.gUp); if (top < y) return -(t + up); const g = F.gDown, v0 = Math.min(0, vy); return t + up + (v0 + Math.sqrt(v0 * v0 + 2 * g * (top - y))) / g;
  }
  /** Pick what this leap is meant for. leaps 0 = plain jump, 1 long, 2 double. */
  function aim(leaps) {
    target = null; const sp = Math.hypot(vel.x, vel.z); if (sp < 2.5) return; const ux = vel.x / sp, uz = vel.z / sp, wide = leaps ? F.aimDeg : 13, minC = Math.cos(wide * Math.PI / 180); let best = 1e9; const v2 = leaps === 2 ? Math.max(sp, F.leap2) : sp; const judged = leaps === 1 && pos.y - ph.groundY(pos.x, pos.z) > 1.2; // up in the trees she measures a long leap before she takes off: shorter for near wood, a little longer for far
    const tryAt = (p, y, kind, ref, t) => {
      const dx = p.x - pos.x, dz = p.z - pos.z, D = Math.hypot(dx, dz); if (D < 1.4 || D > 23) return; const cs = (dx * ux + dz * uz) / D; if (cs < minC) return; let T, off;
      if (kind === 'trunk') { T = D / v2; off = 0.35; } else { T = flight(y, leaps); const short = T < 0; if (short) { T = -T; if (y - 1.3 > pos.y + 2.2) return; } const need = D / Math.max(T, 0.05); const k = need / v2; off = Math.abs(k - 1); if (off > (judged ? (k < 1 ? 0.75 : 0.28) : 0.34)) return; if (judged && k < 1) off *= 0.42; off += short ? 0.12 : 0; }
      const sc = off * 1.2 + (1 - cs) * 6 + (kind === 'trunk' ? 0.25 : 0) + (judged ? D * 0.04 + (ref?.tree && ref.tree === home ? 0.6 : 0) : 0); if (sc < best) { best = sc; target = { kind, ref, t, y, leaps, p: p.clone() }; } };
    for (const T of ctx.limbTrees || []) { const q = Math.hypot(T.tree.x - pos.x, T.tree.z - pos.z); if (q > 23 + T.reach || q < 0.1) continue; for (const l of T.limbs) { if (!l.stand || l === noGrab) continue; for (let i = 0; i <= 4; i++) { const t = lerp(l.stand[0], l.stand[1], 0.08 + 0.84 * i / 4); l.curve(t, a); const y = a.y + l.radiusAt(t); if (y < ph.groundY(a.x, a.z) + 1.4) continue; tryAt(a, y, 'limb', l, t); } } }
    for (const t of trunks()) { if (t === noGrab || t === noGrab?.tree || slim(t)) continue; for (const p of t.perches || []) if (!p.limb) tryAt(p.pos, p.pos.y, 'nest', p, 0); const D = Math.hypot(t.x - pos.x, t.z - pos.z); if (D > (leaps ? 14 : 7) || D < 1.2) continue; const T = D / v2, y = pos.y + vel.y * T - F.gDown * T * T / 2 + 0.4, gy = ph.groundY(t.x, t.z), h = (y - gy) / t.h; if (h < 0.12 || h > (t.topH ?? 0.8)) continue; t.curve(h, a); if (pos.y - ph.groundY(pos.x, pos.z) < 1.2 && !(K.mag > 0.4)) continue; tryAt(a, y, 'trunk', t, h); }
  }
  /** Right after aim(1): give the leap the speed that brings the feet onto the target. */
  function measure() { const q = target; if (!q || q.kind === 'trunk') return; const dx = q.p.x - pos.x, dz = q.p.z - pos.z, D = Math.hypot(dx, dz) || 1e-3, sp = Math.hypot(vel.x, vel.z), T = Math.max(0.12, Math.abs(flight(q.y, 1))), v = clamp(D / T, 3.2, sp * 1.28); vel.x = dx / D * v; vel.z = dz / D * v; q.judged = true; }
  let trunkList = null; const trunks = () => { if (!trunkList || trunkList.n !== ph.statics.length) { const set = new Set(); for (const s of ph.statics) if (s.tag === 'tree' && s.climbable && s.ref?.curve) set.add(s.ref); trunkList = [...set]; trunkList.n = ph.statics.length; } return trunkList; };
  let home = null; // the tree she stands on: a long leap is meant for another one
  let again = 0; // the stick points elsewhere now, or the wood went by: look for the next thing that way
  function steer(h) {
    if (!target && again > 0 && (again -= h) <= 0) { aim(1); if (target?.kind === 'trunk') target = null; if (target) target.judged = true; else if (K.airT < 2) again = 0.12; } if (!target) return; const q = target; if (q.kind === 'limb') { q.ref.curve(q.t, a); q.y = a.y + q.ref.radiusAt(q.t); } else if (q.kind === 'nest') { a.copy(q.ref.pos); q.y = a.y; } else q.ref.curve(q.t, a);
    const dx = a.x - pos.x, dz = a.z - pos.z, D = Math.hypot(dx, dz) || 1e-3; if (K.mag > 0.3 && (wantDir.x * dx + wantDir.z * dz) / D < 0.55 && D > 0.8) { target = null; if (q.judged) again = 0.05; return; }
    let T = q.kind === 'trunk' ? D / Math.max(3, Math.hypot(vel.x, vel.z)) : flight(q.y, K.leap); T = Math.abs(T); if (T < 0.02) return; if (q.kind !== 'trunk' && pos.y < q.y - 0.1 && vel.y < 0) { target = null; if (q.judged) again = 0.05; return; }
    const ax = dx / T - vel.x, az = dz / T - vel.z, m = Math.hypot(ax, az), k = m > 1e-4 ? Math.min(1, F.aimAcc * h / m) : 0; vel.x += ax * k; vel.z += az * k;
  }

  // ---------------------------------------------------------------- reach and hook on
  /** Called every air step before the body moves. Returns true when it caught something (the mode has changed). */
  function air(h) {
    noGrabT -= h; if (noGrabT < 0) noGrab = null; noAll -= h; slipT -= h; if (ctx.jaws?.wanting || (ctx.jaws?.near?.vine && K.airT < 1.1 && slipT < 0)) { if (!ctx.jaws?.wanting && (target?.judged || again > 0)) steer(h); else { if (target?.judged) again = 0.05; target = null; } seekS = null; state.reach.want = 0; return false; } /* her teeth go for a vine or a knob (jaws.js); beside a vine the claws wait a moment for the button */ steer(h); fallTop = Math.max(fallTop, pos.y);
    if (vel.y < 1.5 && slipT < 0 && noAll <= 0 && settle(h, true)) { seekS = null; state.reach.want = 0; return false; }
    if (vel.y > 2.4 || (K.airT < 0.07 && slipT < 0)) { seekS = null; return false; }
    ph.groundAt(pos.x, pos.z, pos.y, 0.05, g1); const high = pos.y - g1.y; if (high < 1.25) { seekS = null; return false; }
    if (vel.y < 1.5 && slipT < 0 && settle(h)) { seekS = null; state.reach.want = 0; return false; } // the feet will find wood by themselves
    if (noAll > 0) { seekS = null; return false; }
    const sp = vel.length(), stick = K.mag > 0.4; S.copy(pos); S.y += 0.5; if (slipT < 0) { S.x += Math.sin(K.yaw) * 0.22; S.z += Math.cos(K.yaw) * 0.22; }
    let best = null, bs = 1e9, bd = 0, bt = 0, br = 0, kind = ''; const near = ph.near(S.x, S.z);
    for (let i = 0; i < near.length; i++) { const s = near[i], bb = s.bb; if (S.y - 1.7 > bb.max.y || S.y + 1.7 < bb.min.y || S.x - 1.9 > bb.max.x || S.x + 1.9 < bb.min.x || S.z - 1.9 > bb.max.z || S.z + 1.9 < bb.min.z || !s.enabled || s.dyn) continue;
      const ref = s.ref; let dd, t = 0, r = 0, k2; if (ref && (ref === noGrab || ref === stubborn)) continue;
      if (s.type === 'capsule') { if (!s.climbable && s.tag !== 'perch') continue; if (s.tag === 'tree' && K.noLatch === ref) continue; const l = s.tag === 'limb' ? ref : null; if (l && s.r < HOLD_R) continue; a.subVectors(s.b, s.a); b.subVectors(S, s.a); t = clamp(b.dot(a) / a.lengthSq()); if (l && s.r2 < HOLD_R) t = Math.min(t, (s.r - HOLD_R) / (s.r - s.r2)); r = lerp(s.r, s.r2, t); c.copy(s.a).addScaledVector(a, t); dd = c.distanceTo(S) - r; k2 = s.tag === 'tree' ? 'trunk' : l && steep(s) && s.b.y > s.a.y && r > 0.06 ? 'pole' : 'limb'; if (slipT < 0 && vel.y > -13 && slim(l ? l.tree : k2 === 'trunk' ? ref : NOT) && !(stick && wantDir.x * (c.x - S.x) + wantDir.z * (c.z - S.z) > 0.6 * Math.hypot(c.x - S.x, c.z - S.z))) continue; /* leaping past a slim tree: she takes it when the stick asks for it, after a slip, or in a real fall */ if (k2 === 'limb' && (c.y + r - pos.y < 0.12 || c.y + r - pos.y > 1.7)) continue; }
      else if (s.tag === 'perch' && s.walkable) { const top = bb.max.y; if (top - pos.y < 0.15 || top - pos.y > 1.5) continue; dd = ph.sdf(s, c.copy(S).setY(clamp(S.y, bb.min.y, top))); k2 = 'rim'; }
      else if (s.climbable) { if (K.noLatch === ref) continue; dd = ph.sdf(s, S); k2 = 'rock'; if (bb.max.y - pos.y < 0.5) continue; }
      else continue;
      if (dd > 1.9) continue; let sc = dd + (k2 === 'limb' ? (r < 0.07 ? 0.3 : 0) : k2 === 'rim' ? 0 : 0.12); if (stick && s.type === 'capsule') { const dx = c.x - S.x, dz = c.z - S.z, q = Math.hypot(dx, dz); if (q > 0.2) sc -= 0.45 * (wantDir.x * dx + wantDir.z * dz) / q; } if (s === seekS) sc -= 0.15; if (sc < bs) { bs = sc; best = s; bd = dd; bt = t; br = r; kind = k2; } }
    if (!best) { if (ledge(h, high)) return true; seekS = null; return false; }
    // where the paws want to be
    if (best.type === 'capsule') { c.lerpVectors(best.a, best.b, bt); d.subVectors(S, c); const q = Math.hypot(d.x, d.z) || 1; if (kind === 'limb') c.y += br * 0.8; else { c.x += d.x / q * br; c.z += d.z / q * br; c.y = Math.min(S.y + 0.5, Math.max(best.a.y, best.b.y)); } } else { ph.sdfNormal(best, S, n); c.copy(S).addScaledVector(n, -ph.sdf(best, S)); if (kind === 'rim') c.y = best.bb.max.y - 0.05; }
    const toX = c.x - S.x, toZ = c.z - S.z, q = Math.hypot(toX, toZ) || 1e-3, into = stick ? (wantDir.x * toX + wantDir.z * toZ) / q : 0; const reach = slipT > 0 ? F.reach : into > 0.3 ? F.reachStick : into < -0.4 ? 0.55 : F.reach;
    const closing = best === seekS || (best.ref && best.ref === seekS?.ref) ? (seekD - bd) / h : 9; seekS = best; seekD = bd; state.reach.want = clamp((reach + 0.5 - bd) / 0.5); state.reach.p.copy(c);
    if (bd < reach + 0.3) { // a little pull and a twist toward it
      const k = (into > 0.3 ? 15 : 6) * h; if (q > 0.35) { vel.x += toX / q * k; vel.z += toZ / q * k; } K.yaw = wrapAngle(K.yaw + clamp(wrapAngle(Math.atan2(toX, toZ) - K.yaw), -9 * h, 9 * h)); }
    if (bd > reach || !(closing < 0.6 || bd < 0.42)) return false; const lift = c.y - pos.y;
    if (kind === 'limb' || kind === 'rim') { if (lift < 0.22) return false; if (sp > F.tooFast) { vel.multiplyScalar(0.55); noGrab = best.ref; noGrabT = 0.5; best.ref?.push?.(vel.x * 0.1, vel.z * 0.1, 0.8); ev.emit('slip', { pos: c.clone(), tree: best.ref?.tree || best.ref, fast: true }); dust(c, 6); state.reach.want = 0; return false; } // claws rip through: slower now, the next branch may hold
      hook(kind, best, best.tag === 'limb' ? best.ref : null, c, sp); return true; }
    if (kind === 'trunk' || kind === 'pole') { if (kind === 'trunk' && best.ref.topH !== undefined && !best.climbable) return false; const str = clamp(sp / 14, 0.2, 1); caught(kind, c, str, best.ref.tree || best.ref); K.startClimb(best, Math.max(2, Math.hypot(vel.x, vel.z)), Math.max(0, -vel.y)); return true; }
    if (kind === 'rock') { caught('rock', c, clamp(sp / 14, 0.2, 1)); K.startClimb(best, Math.max(1, Math.hypot(vel.x, vel.z)), Math.max(0, -vel.y)); return K.mode !== 'air'; }
    return false;
  }
  /** Feet first onto a branch below: draw the body over its middle. Returns false when nothing under the path can be landed on. */
  function settle(h, wood = false) {
    const sp = Math.hypot(vel.x, vel.z), vy = Math.min(0, vel.y); let best = null, bd = 0.62, bx = 0, bz = 0, bT = 0; const near = ph.near(pos.x, pos.z);
    for (let i = 0; i < near.length; i++) { const s = near[i], bb = s.bb; if (pos.x < bb.min.x - 1.2 || pos.x > bb.max.x + 1.2 || pos.z < bb.min.z - 1.2 || pos.z > bb.max.z + 1.2 || pos.y < bb.min.y - 0.1 || pos.y > bb.max.y + 2.2 || s.type !== 'capsule' || !s.walkable || !s.enabled || (wood ? !K.beams.of(s) : s.tag !== 'limb' && s.tag !== 'perch') || s.ref === noGrab || s.r2 < 0.06 || (s.tag === 'limb' && steep(s))) continue;
      const x = s.b.x - s.a.x, z = s.b.z - s.a.z, l2 = x * x + z * z + 1e-6; let t = clamp(((pos.x - s.a.x) * x + (pos.z - s.a.z) * z) / l2), top = lerp(s.a.y, s.b.y, t) + lerp(s.r, s.r2, t), dy = pos.y - top; if (dy < -0.05 || dy > 2.2) continue; const T = (vy + Math.sqrt(vy * vy + 2 * F.gDown * dy)) / F.gDown, px = pos.x + vel.x * T, pz = pos.z + vel.z * T; t = clamp(((px - s.a.x) * x + (pz - s.a.z) * z) / l2); const ex = s.a.x + x * t, ez = s.a.z + z * t, D = Math.hypot(ex - px, ez - pz); if (D < bd && Math.hypot(ex - pos.x, ez - pos.z) < 1.1) { bd = D; best = s; bx = ex; bz = ez; bT = T; } }
    if (!best) return false; const x = best.b.x - best.a.x, z = best.b.z - best.a.z, l = Math.hypot(x, z) || 1, nx = -z / l, nz = x / l, vn = vel.x * nx + vel.z * nz; if (Math.abs(vn) > (wood ? 6 : 8)) return false; // too fast across it: that wants claws
    const want = clamp(((bx - pos.x) * nx + (bz - pos.z) * nz) / Math.max(bT, 0.06), -6, 6), k = clamp((sp < 1 ? 26 : 34) * h / (Math.abs(want - vn) + 1e-3)); vel.x += nx * (want - vn) * k; vel.z += nz * (want - vn) * k; return true;
  }
  /** The lip of a cliff: steep ground beside us, level ground on top. */
  function ledge(h, high) {
    if (high < 1.3 || vel.y > 0.5) return false; const sp = Math.hypot(vel.x, vel.z); let dx, dz; if (K.mag > 0.4) { dx = wantDir.x; dz = wantDir.z; } else { const e = 0.8, gx = ph.groundY(pos.x + e, pos.z) - ph.groundY(pos.x - e, pos.z), gz = ph.groundY(pos.x, pos.z + e) - ph.groundY(pos.x, pos.z - e), l = Math.hypot(gx, gz); if (l < 1) return false; dx = gx / l; dz = gz / l; }
    const y1 = ph.groundY(pos.x + dx * 0.9, pos.z + dz * 0.9), lift = y1 - pos.y; if (lift < 0.35 || lift > 1.35 || Math.abs(ph.groundY(pos.x + dx * 1.6, pos.z + dz * 1.6) - y1) > 0.55) return false;
    let lo = 0, hi = 0.9; for (let i = 0; i < 7; i++) { const m = (lo + hi) / 2; if (ph.groundY(pos.x + dx * m, pos.z + dz * m) > y1 - 0.3) hi = m; else lo = m; } c.set(pos.x + dx * hi, 0, pos.z + dz * hi); c.y = ph.groundY(c.x, c.z); if (c.y - pos.y < 0.25 || sp > 11 || -vel.y > F.tooFast) return false;
    H.f.set(dx, 0, dz); hook('ledge', null, null, c, vel.length()); return true;
  }

  /** Claws in. From here the body swings under its own momentum. */
  function hook(kind, s, limb, at, speed) {
    H.kind = kind; H.limb = limb; H.s = s; H.tree = limb ? limb.tree : s?.ref || null; H.time = 0; H.away = 0; H.pull = 0; H.jump = false; H.fromClimb = false; H.quick = false; H.deep = 0; H.want = 0; stickHeld = K.mag > 0.3; const side = kind !== 'ledge';
    if (limb) { H.t = Math.min(limb.near(at), holdT(limb)); limb.curve(H.t, a); limb.dirAt(H.t, d); H.ax.set(d.x, 0, d.z).normalize(); H.r = limb.radiusAt(H.t); } else if (kind === 'limb') { a.lerpVectors(s.a, s.b, 0.5); H.ax.subVectors(s.b, s.a).setY(0).normalize(); H.r = s.r; H.fixed.copy(at); H.fixed.y -= s.r * 0.8; b.subVectors(s.b, s.a); H.at = clamp(c.subVectors(H.fixed, s.a).dot(b) / b.lengthSq()); } else { H.r = 0.05; if (side) { H.ax.set(0, 0, 0); a.copy(s.c || at); } H.fixed.copy(at); if (s?.c) H.rel.subVectors(at, s.c); }
    if (kind === 'rim') { H.f.set(a.x - pos.x, 0, a.z - pos.z).normalize(); H.ax.set(-H.f.z, 0, H.f.x); } else if (kind === 'ledge') H.ax.set(-H.f.z, 0, H.f.x); else { const q = (a.x - pos.x) * H.ax.z - (a.z - pos.z) * H.ax.x, sg = Math.abs(q) < 0.05 ? (Math.sin(K.yaw) * H.ax.z - Math.cos(K.yaw) * H.ax.x > 0 ? 1 : -1) : q > 0 ? 1 : -1; H.f.set(H.ax.z * sg, 0, -H.ax.x * sg); }
    H.v.copy(vel).multiplyScalar(0.72); if (H.v.length() > 5.5) H.v.setLength(5.5); const along = vel.x * H.ax.x + vel.z * H.ax.z; H.dir.copy(H.ax).multiplyScalar(Math.abs(along) > 0.8 ? Math.sign(along) : 1);
    if (limb) H.t = hangSpot(limb, H.t); H.on = true; anchor(); H.L = clamp(pos.distanceTo(H.k), 0.5, 1.7); K.setMode('hang'); H.on = true; vel.set(0, 0, 0); K.startBlend(clamp(0.26 - speed * 0.006, 0.17, 0.24)); seekS = null; target = null; slipT = 0; state.reach.want = 0;
    const str = clamp(speed / 12, 0.2, 1); caught(kind, H.g, str, H.tree); if (H.tree?.push || H.tree?.id) { const l = Math.hypot(H.v.x, H.v.z) || 1; K.shakeTree(H.tree, H.v.x / l || H.f.x, H.v.z / l || H.f.z, 0.3 + str * 0.6); }
    swingPose();
  }
  /** The paws take the wood a hand's width further along when another branch fills the room under it. */
  function hangSpot(l, t) {
    let best = t, bs = -9; const lo = 0.15 / l.len, hi = holdT(l); for (const o of [0, 0.2, -0.2, 0.4, -0.4, 0.6, -0.6]) { const u = t + o / l.len; if (o && (u < lo || u > hi)) continue; l.curve(u, a); const r = l.radiusAt(u); let m = 0.05; for (const [z, y, q] of LINE) { b.copy(a).addScaledVector(H.f, -(r + CLEAR - TORSO) - y).addScaledVector(UP, z - F.hangL); for (const s of ph.near(b.x, b.z)) { const bb = s.bb; if (!woodF(s) || s.ref === l || b.y > bb.max.y + 0.3 || b.y < bb.min.y - 0.3) continue; m = Math.min(m, ph.sdf(s, b) - q); } } m -= Math.abs(o) * 0.12; if (m > bs) { bs = m; best = u; } } return best;
  }
  /** Where the paws and the pivot are now (the branch moves with the wind). */
  function anchor() {
    if (H.limb) { H.limb.curve(H.t, a); H.r = H.limb.radiusAt(H.t); H.limb.dirAt(H.t, d); const f = H.f.dot(b.set(d.z, 0, -d.x)) >= 0 ? 1 : -1, l = Math.hypot(d.x, d.z); if (l > 0.3) { H.f.set(d.z / l * f, 0, -d.x / l * f); H.ax.set(d.x / l, 0, d.z / l); } H.slope = d.y / Math.max(l, 0.2); } else { if ((H.kind === 'rim' || H.s?.dyn) && H.s?.c) H.fixed.addVectors(H.s.c, H.rel); else if (H.kind === 'limb' && H.s) { b.subVectors(H.s.b, H.s.a); H.fixed.copy(H.s.a).addScaledVector(b, H.at); } a.copy(H.fixed); H.slope = 0; }
    // thin wood is hooked over the top, a thick limb is clawed on the near side, so the forearms stay outside it
    const r = H.r, P = state.hang.paws, ph1 = H.kind === 'limb' ? lerp(0.95, 0.32, smoothstep(0.05, 0.2, r)) : 1.2, cs = Math.cos(ph1), sn = Math.sin(ph1); H.g.copy(a).addScaledVector(H.f, -r * cs).addScaledVector(UP, r * sn); H.k.copy(a).addScaledVector(H.f, -(r + CLEAR - TORSO)).addScaledVector(UP, r * sn); state.hang.r = r; state.hang.phi = ph1; state.hang.ax.copy(H.ax);
    const left = H.ax.x * H.f.z - H.ax.z * H.f.x > 0 ? 1 : -1, w = 0.105; for (let i = 0; i < 2; i++) { const sd = (i ? -1 : 1) * left, sh = state.hang.shimmy ? Math.max(0, Math.sin(H.time * 9 + i * Math.PI)) * 0.07 : 0; P[i].copy(H.g).addScaledVector(H.ax, sd * (w + sh * 0.4)); P[i].y += sd * w * H.slope + sh; if (H.kind === 'rim' || H.kind === 'ledge') { ph.groundAt(P[i].x + H.f.x * 0.06, P[i].z + H.f.z * 0.06, H.g.y + 0.2, 0.1, g1); if (Math.abs(g1.y - H.g.y) < 0.3) P[i].y = g1.y; } }
  }
  function swingPose() { Z.subVectors(H.k, pos).normalize(); Y.copy(H.f).multiplyScalar(-1).addScaledVector(Z, H.f.dot(Z)).normalize(); X.crossVectors(Y, Z); m4.makeBasis(X, Y, Z); K.qT.setFromRotationMatrix(m4); state.surfaceNormal.copy(H.f).multiplyScalar(-1); K.yaw = Math.atan2(H.f.x, H.f.z); }
  // the body line against wood: [up the body, off the belly plane, radius]
  const LINE = [[0.72, 0.34, 0.15], [0.38, 0.29, 0.23], [0.02, 0.3, 0.215], [-0.38, 0.28, 0.215]], woodF = (s) => s.enabled && !s.dyn && (s.tag === 'limb' || s.tag === 'tree' || s.tag === 'perch');
  /** Push the whole body out of the branch it goes round. Zy = scratch axes of the current pose. */
  function clearWood(max, i0 = 0, wood = woodF) { base.copy(pos); for (let it = 0; it < 2; it++) for (let i = i0; i < LINE.length; i++) { const L3 = LINE[i]; Z.set(0, 0, 1).applyQuaternion(K.qT); Y.set(0, 1, 0).applyQuaternion(K.qT); a.copy(pos).addScaledVector(Z, L3[0]).addScaledVector(Y, L3[1]); b.copy(a); const hits = ph.resolveSphere(a, L3[2], wood); if (!hits.length) continue; pos.add(a.sub(b)); } b.subVectors(pos, base); const l = b.length(); if (l > max) pos.copy(base).addScaledVector(b, max / l); }
  const base = V(), off = V(), was = V(), aside = V(), TRUNK = [[0.3, 0.36, 0.17], [0, 0.4, 0.17], [-0.36, 0.36, 0.17]];
  /** The pose the player sees glides from one hold to the next: this keeps its body on one side of the wood on the way. p, q = the shown pose, p is moved. */
  function clearShown(p, q, on, dt) {
    aside.multiplyScalar(Math.exp(-7 * dt)); if (aside.lengthSq() < 1e-6) aside.set(0, 0, 0); if (on) for (let it = 0; it < 3; it++) { let any = false; for (const [z, y, r] of TRUNK) { a.set(0, y, z).applyQuaternion(q).add(p).add(aside); b.copy(a); if (ph.resolveSphere(a, r, woodF).length) { aside.add(a.sub(b)); any = true; } } if (!any) break; }
    aside.clampLength(0, 0.35); p.add(aside);
  }
  const bodyFilter = (s) => !(H.limb && s.ref === H.limb) && s !== H.s && !s.dyn, otherWood = (s) => woodF(s) && bodyFilter(s);

  function step(h, input) {
    if (H.pull > 0) return pullStep(h);
    H.time += h; const HS = state.hang, my = input.my || 0; anchor();
    // pendulum: gravity, the length of the arms, a bit of friction
    H.L = damp(H.L, F.hangL, 13, h); H.v.y -= F.hangG * h; pos.addScaledVector(H.v, h); d.subVectors(pos, H.k); if (d.y > -0.25) d.y = -0.25; d.normalize(); const rad = H.v.dot(d); H.v.addScaledVector(d, -rad); H.v.multiplyScalar(Math.exp(-(1.5 + Math.max(0, H.time - 0.5) * 2) * h)); pos.copy(H.k).addScaledVector(d, H.L);
    swingPose(); for (const [z, y, r] of BODY) { a.copy(pos).addScaledVector(Z, z).addScaledVector(Y, y); b.copy(a); const hits = ph.resolveSphere(a, r, bodyFilter); if (hits.length) { b.subVectors(a, b); if (b.length() > 0.25) b.setLength(0.25); pos.add(b); const v = H.v.dot(b); if (v < 0) H.v.addScaledVector(b, -1.2 * v / b.lengthSq()); } }
    was.copy(pos); if (H.time > 0.05) clearWood(H.time > 0.35 ? 0.06 : 0.14, 1); clearWood(0.16, 1, otherWood); b.subVectors(pos, was); { const v = H.v.dot(b); if (v < 0) H.v.addScaledVector(b, -v / Math.max(b.lengthSq(), 1e-8)); } /* a crossing branch pushes her aside from the first moment of the catch */ const gy = ph.groundY(pos.x, pos.z) + 0.45; if (pos.y < gy) pos.y = gy; // hind paws brush the ground on a very low branch
    HS.swing = (pos.x - H.k.x) * H.f.x + (pos.z - H.k.z) * H.f.z; HS.side = (pos.x - H.k.x) * X.x + (pos.z - H.k.z) * X.z; HS.rate = H.v.x * H.f.x + H.v.z * H.f.z; HS.t = H.time; vel.set(0, 0, 0);
    if (K.mag < 0.3) stickHeld = false; const toward = K.mag > 0.3 ? wantDir.x * H.f.x + wantDir.z * H.f.z : 0;
    // let go: a fresh push down or away. A stick that was already held over the edge does not count
    const down = my < -0.5, away = toward < -0.6 && !down; H.away = (down || (away && !stickHeld)) && H.time > 0.12 ? H.away + h : 0; if (H.away > (down ? 0.16 : 0.3)) return drop(0.8);
    if (K.take()) { // jump: straight up over the branch, or off to the side the stick shows
      if (toward > -0.25 && ready()) { startPull(0.42); H.jump = true; return; } return leap(); }
    // hand over hand to where the branch carries a cat
    HS.shimmy = 0; const l = H.limb; if (l && H.time > 0.35) { let go = H.t; if (l.stand) go = clamp(H.t, l.stand[0], l.stand[1] - Math.min(0.12, 0.1 / l.len)); else go = 0; const e = (go - H.t) * l.len; if (Math.abs(e) > 0.02) { HS.shimmy = Math.sign(e); H.t += clamp(e, -1.5 * h, 1.5 * h) / l.len; if (!l.stand && H.t * l.len < 0.12) return toParent(); return; } }
    if (H.quick && H.time > 0.09 && toward > -0.5) return startPull(F.hopUp);
    if (H.time > (toward > 0.3 || my > 0.4 ? 0.34 : F.pullAfter) && (Math.abs(HS.rate) < 1.6 || H.time > 1.1) && ready()) startPull(F.pullTime);
  }
  const BODY = [[0.3, TORSO, 0.19], [-0.3, TORSO, 0.18]];
  const ready = () => H.kind !== 'limb' || !H.limb || (H.limb.stand && H.t >= H.limb.stand[0] - 0.02 && H.t <= H.limb.stand[1] + 0.02);
  /** A twig without room to stand ends at its branch or trunk: take hold of that. */
  function toParent() { const l = H.limb, p = l.parent; if (p) { H.limb = p; H.t = Math.min(p.near(H.g), holdT(p)); H.time = 0.35; K.startBlend(0.16); anchor(); return; } const s = trunkCap(l.tree, H.g.y); if (s && ph.sdf(s, H.g) < 0.9) return K.startClimb(s, 1, 0);
    let o = null, e = 0.7; for (const q of l.tree.limbs || []) if (q !== l) { const t = q.near(H.g), g = q.curve(t, a).distanceTo(H.g) - q.radiusAt(t); if (g < e && q.radiusAt(t) > HOLD_R) { e = g; o = q; } } if (o) { l.parent = o; return toParent(); } drop(0.5); }
  const trunkCap = (ref, y) => { let b1 = null, e = 1e9; for (const s of ph.near(ref.x, ref.z)) if (s.ref === ref && s.tag === 'tree' && s.climbable) { const q = Math.max(s.a.y - y, y - s.b.y, 0); if (q < e) { e = q; b1 = s; } } return e < 1.5 ? b1 : null; };
  function drop(v = 0) { const f = H.f, held = H.limb || H.tree; K.yaw = Math.atan2(f.x, f.z); vel.copy(H.v).multiplyScalar(0.8); vel.x -= f.x * v; vel.z -= f.z * v; const p = pos.clone(); K.setMode('air'); K.startBlend(0.22); pos.copy(p); K.fresh(); noGrab = held; noGrabT = 1.2; noAll = 0.12; }
  function leap() { const f = H.f, up = K.mag > 0.3; const dx = up ? wantDir.x : -f.x, dz = up ? wantDir.z : -f.z, held = H.limb || H.tree; vel.set(dx * 6 + H.v.x * 0.3, 6.4, dz * 6 + H.v.z * 0.3); K.yaw = Math.atan2(dx, dz); if (H.tree?.id) K.shakeTree(H.tree, -dx, -dz, 0.4); K.setMode('air'); K.startBlend(0.2); K.fresh(true); noGrab = held; noGrabT = 0.45; ev.emit('jump', { pos: shown }); aim(0); }

  // ---------------------------------------------------------------- pull up: a curve round the wood, elbows first
  const basis = (q, z, up) => { Z.copy(z).normalize(); Y.copy(up).addScaledVector(Z, -up.dot(Z)).normalize(); X.crossVectors(Y, Z); m4.makeBasis(X, Y, Z); return q.setFromRotationMatrix(m4); };
  function startPull(dur, dir) {
    H.pull = 1e-3; H.dur = dur; off.set(0, 0, 0); H.p0.copy(pos); H.q0.copy(K.qT); state.hang.shimmy = 0; const l = H.limb; ev.emit('pullup', { pos: H.g.clone(), tree: H.tree });
    if (l) { H.te = clamp(H.t, l.stand[0], l.stand[1]); if (!dir) { const o = H.ax, w = K.mag > 0.3 ? wantDir.x * o.x + wantDir.z * o.z : 0, cy = K.camYaw, v = Math.abs(w) > 0.25 ? w : H.dir.dot(o) * 0.6 + (Math.sin(cy) * o.x + Math.cos(cy) * o.z) * 0.5; H.dir.copy(o).multiplyScalar(v >= 0 ? 1 : -1); } else H.dir.copy(dir);
      // room for four paws: keep the stance on wood that carries it
      const m = 0.4 / l.len; H.te = clamp(H.te, Math.min(l.stand[0] + m, (l.stand[0] + l.stand[1]) / 2), Math.max(l.stand[1] - m, (l.stand[0] + l.stand[1]) / 2)); H.te = clearSpot(l, H.te, H.dir); }
    else if (H.kind === 'limb') { if (!dir) H.dir.copy(H.ax); } else H.dir.copy(dir || H.f);
    endPoint(); H.a0.copy(H.e); a.subVectors(H.e, pos); const rise = Math.max(0.2, a.y);
    H.c1.copy(pos).addScaledVector(UP, rise * 0.8).addScaledVector(H.f, -0.1); H.c2.copy(H.e).addScaledVector(UP, 0.32).addScaledVector(H.f, H.fromClimb ? 0 : -0.2);
    b.copy(H.f).multiplyScalar(0.55).addScaledVector(UP, 0.75).addScaledVector(H.dir, 0.35); c.copy(UP).multiplyScalar(0.8).addScaledVector(H.f, -0.75); basis(H.qm, b, c);
    b.copy(H.dir); b.y = H.endSlope; basis(H.q1, b, UP); feet();
  }
  /** Slide the landing spot along the branch to where no other limb takes the room for shoulders, hips and head. */
  function clearSpot(l, t, dir) {
    let best = t, bs = -9; l.dirAt(t, d); const sg = d.x * dir.x + d.z * dir.z >= 0 ? 1 : -1; for (const o of [0, 0.25, -0.25, 0.5, -0.5, 0.8, 1.1, -0.8, -1.1, 1.5, -1.5]) { const u = t + o / l.len; if (u < l.stand[0] || u > l.stand[1]) continue; let m = 0.06; for (const [z, y, r] of STANCE) { l.curve(clamp(u + sg * z / l.len), a); a.y += l.radiusAt(u) + y; for (const s of ph.near(a.x, a.z)) { const bb = s.bb; if (!woodF(s) || s.ref === l || a.y > bb.max.y + 0.4 || a.y < bb.min.y - 0.4) continue; m = Math.min(m, ph.sdf(s, a) - r); } } m -= Math.abs(o) * 0.04; if (m > bs) { bs = m; best = u; } } return best;
  }
  const STANCE = [[0.3, 0.52, 0.24], [-0.36, 0.52, 0.24], [0.8, 0.7, 0.16]];
  /** Where it will stand: over the axis of the branch, or a body length in from a rim or ledge. */
  function endPoint() { const l = H.limb; if (l) { l.curve(H.te, H.e); l.dirAt(H.te, d); H.e.y += l.radiusAt(H.te); const q = Math.max(0.25, Math.hypot(d.x, d.z)); H.endSlope = d.y / q * Math.sign(d.x * H.dir.x + d.z * H.dir.z || 1); } else { const s = H.kind === 'rim' ? 0.42 : H.kind === 'ledge' ? H.deep || 0.62 : 0.0; H.e.copy(H.fixed).addScaledVector(H.f, s); if (H.kind === 'rim' && H.s.c) { H.e.x = H.s.c.x; H.e.z = H.s.c.z; } ph.groundAt(H.e.x, H.e.z, H.g.y + 0.7, 0.2, g1); H.e.y = g1.y; H.endSlope = H.kind === 'ledge' && !H.s ? clamp((ph.groundY(H.e.x + H.dir.x * 0.5, H.e.z + H.dir.z * 0.5) - ph.groundY(H.e.x - H.dir.x * 0.5, H.e.z - H.dir.z * 0.5)), -0.7, 0.7) : 0; } }
  function feet() { // paw prints of the final stance, on the wood
    const P = state.hang.feet, l = H.limb, sg = l ? Math.sign(H.ax.dot(H.dir) || 1) : 1; for (let i = 0; i < 4; i++) { const al = i < 2 ? 0.36 : -0.46, sd = i % 2 ? -1 : 1, lx = H.dir.z * sd, lz = -H.dir.x * sd; // dir x up: the cat's left
      if (l) { const t = clamp(H.te + al * sg / l.len), r = l.radiusAt(t), w = clamp(r * 0.55, 0.03, 0.1); l.curve(t, P[i]); P[i].x += lx * w; P[i].z += lz * w; P[i].y += Math.sqrt(Math.max(1e-4, r * r - w * w)); } else { P[i].copy(H.e).addScaledVector(H.dir, al); P[i].x += lx * 0.1; P[i].z += lz * 0.1; ph.groundAt(P[i].x, P[i].z, H.e.y + 0.1, 0.3, g1); P[i].y = Math.max(g1.y, H.e.y - 0.25); } }
  }
  const qa = Q(), qb = Q();
  function pullStep(h) {
    H.pull = Math.min(1, H.pull + h / H.dur); if (H.time < 9) H.time += h; anchor(); endPoint(); feet(); const u = H.pull, k = u * u * (3 - 2 * u), i = 1 - k; a.subVectors(H.e, H.a0); // the whole path rides along with the wood
    pos.set(0, 0, 0).addScaledVector(H.p0, i * i * i).addScaledVector(H.c1, 3 * i * i * k).addScaledVector(H.c2, 3 * i * k * k).addScaledVector(H.e, k * k * k).addScaledVector(a, 1 - k * k * k); qa.slerpQuaternions(H.q0, H.qm, k); qb.slerpQuaternions(H.qm, H.q1, k); K.qT.slerpQuaternions(qa, qb, k);
    { X.copy(pos); pos.add(off); clearWood(0.3); off.add(b.subVectors(pos, X).sub(off).clampLength(0, 2.6 * h)).multiplyScalar(smoothstep(1, 0.75, u)); pos.copy(X).add(off); } // round the wood, never in one jump
    state.hang.pull = u; state.surfaceNormal.copy(H.f).multiplyScalar(-(1 - k)).addScaledVector(UP, k).normalize(); K.yaw = Math.atan2(lerp(H.f.x, H.dir.x, k), lerp(H.f.z, H.dir.z, k)); state.hang.swing *= Math.exp(-6 * h); state.hang.side *= Math.exp(-6 * h);
    if (K.take()) H.jump = true; if (u >= 1) finish();
  }
  function finish() {
    const l = H.limb, tree = H.tree, jump = H.jump, y = Math.atan2(H.dir.x, H.dir.z); if (stickHeld && !H.fromClimb) stubborn = l || tree; pos.copy(H.e); ph.groundAt(pos.x, pos.z, pos.y + 0.3, 0.3, g1); if (Math.abs(g1.y - pos.y) < 0.5) pos.y = g1.y; K.yaw = y; const sl = H.endSlope; K.setMode('ground'); K.stand(g1.s, Math.atan(sl), l, H.te, jump); noGrabT = 0; noGrab = null; ev.emit('perch', { pos: pos.clone(), tree, from: H.fromClimb ? 'climb' : 'catch' });
  }
  /** From the trunk (or the ground) onto a branch beside the cat. */
  function mount(limb, t, { dir = null, dur = 0.85, f = null } = {}) {
    H.kind = 'limb'; H.limb = limb; H.s = null; H.tree = limb.tree; H.time = 1; H.away = 0; H.jump = false; H.want = 0; H.v.set(0, 0, 0); H.L = F.hangL; limb.curve(t, a); limb.dirAt(t, d); H.ax.set(d.x, 0, d.z).normalize(); H.t = clamp(limb.near(shown), Math.min(t, Math.max(limb.stand[0], ((limb.parent ? 0.2 : limb.tree.radiusAt?.(limb.tree.topH ?? 0.6) ?? 0.3) + 0.2) / limb.len)), t); limb.curve(H.t, a); const sg = (a.x - pos.x) * H.ax.z - (a.z - pos.z) * H.ax.x >= 0 ? 1 : -1; H.f.set(H.ax.z * sg, 0, -H.ax.x * sg); H.dir.copy(dir || H.ax);
    const q = qk.copy(K.qT), p = pk.copy(pos); K.setMode('hang'); H.on = true; H.fromClimb = true; pos.copy(p); K.qT.copy(q); anchor(); const te = clearSpot(limb, t, H.dir); startPull(dur, H.dir); H.te = te; endPoint(); H.a0.copy(H.e); H.c1.copy(H.p0).addScaledVector(UP, Math.max(0.35, (H.e.y - H.p0.y) * 0.95)).addScaledVector(H.f, -0.12); H.c2.copy(H.e).addScaledVector(UP, 0.42).addScaledVector(H.f, -0.12).addScaledVector(H.dir, -0.25); basis(H.q1, b.copy(H.dir).setY(H.endSlope), UP); feet(); K.shakeTree(limb.tree, H.dir.x * 0.5, H.dir.z * 0.5, 0.25); return true;
  }
  const qk = Q(), pk = V();
  /** From below the nest of a palm: grab the rim and go over it. */
  function rim(s, dur = 0.95) { const q = qk.copy(K.qT), p = pk.copy(pos); H.kind = 'rim'; H.limb = null; H.s = s; H.tree = s.ref; H.time = 1; H.away = 0; H.jump = false; H.v.set(0, 0, 0); H.L = F.hangL; H.r = 0.05; H.f.set(0, -1, 0).applyQuaternion(q).setY(0); if (H.f.length() < 0.35) H.f.set(s.c.x - p.x, 0, s.c.z - p.z); H.f.normalize(); /* the wood is where the belly points: a bent palm can put the crown's middle behind her */ H.ax.set(-H.f.z, 0, H.f.x); const rx = s.radii ? Math.max(s.radii.x, s.radii.z) : 0.5; H.fixed.copy(s.c).addScaledVector(H.f, -rx * 0.82); ph.groundAt(H.fixed.x, H.fixed.z, s.bb.max.y + 0.1, 0.1, g1); H.fixed.y = g1.s === s ? g1.y : s.c.y; H.rel.subVectors(H.fixed, s.c); K.setMode('hang'); H.on = true; H.fromClimb = true; pos.copy(p); K.qT.copy(q); anchor(); startPull(dur, H.f); const out = (v, far) => v.addScaledVector(H.f, Math.min(0, -far - b.subVectors(v, s.c).dot(H.f))); /* the way over the crown: this far out from its middle, however the palm leans */ out(H.c1.copy(H.p0).addScaledVector(UP, 0.75).addScaledVector(H.f, -0.55), rx + 0.5); out(H.c2.copy(H.e).addScaledVector(UP, 0.55).addScaledVector(H.f, -0.5), rx + 0.34); return true; }
  /** Standing under or before a low branch: rear up, hook on, up it goes. */
  function reachUp(s) { const l = s.ref; if (!l?.stand) return false; const t = l.near(pos, true); if (t < l.stand[0] - 0.05 || t > l.stand[1] + 0.05) return false; const w = K.mag > 0.3 ? wantDir : a.set(Math.sin(K.yaw), 0, Math.cos(K.yaw)); l.dirAt(t, c); const al = c.x * w.x + c.z * w.z; c.setY(0).normalize().multiplyScalar(al >= 0 ? 1 : -1); mount(l, clamp(t, l.stand[0], l.stand[1]), { dir: c.clone(), dur: 0.8 }); return true; }

  /** Catch the edge of something she leapt at and go straight over it (leapup.js). f = level, into the wall. deep = how far in she stands afterwards. */
  function grab(kind, s, at, f, deep) { H.f.copy(f); hook(kind, s, null, at, Math.min(6, vel.length())); H.quick = true; H.deep = deep; }

  return { air, step, aim, measure, clearShown, aside, stoodOn(s) { home = s?.ref ? s.ref.tree || s.ref : null; }, grab, mount, rim, reachUp, steep, topOver, H,
    /** The branch it just slid off: no foothold there for a moment. */
    get slipping() { return slipT > 0.55 ? slipL : null; }, get target() { return target; }, get active() { return H.on; },
    landed() { target = null; again = 0; seekS = null; slipT = 0; state.reach.want = 0; fallTop = -1e9; }, end() { H.on = false; H.pull = 0; H.fromClimb = false; state.hang.shimmy = 0; },
    /** A hop over something low: land again, do not grab the thing. */
    hop() { noAll = 0.6; },
    /** Knocked off: the same wood is out of reach for a moment. */
    shaken() { noGrab = H.limb || H.tree; noGrabT = 0.8; noAll = 0.3; },
    left(ref) { noGrab = ref || null; noGrabT = 0.4; }, slipped(l) { slipT = 0.9; slipL = l; noGrab = null; noAll = 0; if (l && stubborn === l && K.mag > 0.3) { noGrab = l; noGrabT = 1; } },
    /** Once a frame: soft weights for the animator. */
    frame(dt) { if (stubborn && K.mag < 0.3) stubborn = null; const R = state.reach, HS = state.hang; R.k = damp(R.k, K.mode === 'air' ? R.want || 0 : 0, R.want ? 16 : 10, dt); HS.k = damp(HS.k, H.on ? 1 : 0, H.on ? 22 : 16, dt); if (!H.on) HS.pull = 0; },
    reset() { aside.set(0, 0, 0); H.on = false; H.pull = 0; target = null; seekS = null; noGrab = stubborn = null; noGrabT = noAll = slipT = 0; state.reach.k = state.reach.want = state.hang.k = state.hang.pull = 0; } };
}
