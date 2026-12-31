// Where Coral looks. Eyes jump from one thing to the next (saccades), then hold it still while the head and body move under them,
// each eye aimed on its own. Lids ride along, blinks fall on the jumps, pupils answer to light and to excitement.
// It works in the world: a look is a point out there, so a steady gaze needs no tricks when she turns, trots or breathes.
import * as THREE from 'three';
import { LID } from './eyes.js';

/** Feel. Angles in radians. in/out = how far an eye turns to the nose / to the side. */
export const GAZE = { in: 0.30, out: 0.36, up: 0.27, down: 0.30, hold: [0.45, 2.3], lookAtYou: 0.5, near: 3.2, reach: 26 };
const V = () => new THREE.Vector3(), cl = (x, a, b) => Math.min(b, Math.max(a, x)), step = (a, b, x) => { const k = cl((x - a) / (b - a), 0, 1); return k * k * (3 - 2 * k); };

export function createGaze(ctx, { bones, group, eyes }) {
  const head = bones.head, rnd = ctx.rng ? ctx.rng(4711) : Math.random, U = eyes.uniforms, HQ = new THREE.Quaternion(), HQi = new THREE.Quaternion(), hp = V(), a = V(), b = V(), d = V(), q = new THREE.Quaternion(), e = new THREE.Vector3();
  const E = ['L', 'R'].map((s, i) => { const k = i ? -1 : 1, g = eyes.frame.g; return { s, k, bone: bones['eye' + s], up: bones['lidUp' + s], lo: bones['lidLo' + s], rest: new THREE.Vector3(g.x * k, g.y, g.z), az0: Math.atan2(g.x * k, g.z), el0: Math.asin(g.y), az: 0, el: 0, fromAz: 0, fromEl: 0 }; });
  let kind = 'ahead', tgt = null, hold = 0.5, jump = 1, jumpDur = 0.04, big = 0, blink = 1, blinkDur = 0.26, nextBlink = 2, slow = 1, light = 0.3, pupil = 0.3, thrill = 0, T = 0, drift = 0, dx = 0, dy = 0, nextSlow = 4; const fix = V(), wish = V();
  const info = { point: fix, kind, yaw: 0, pitch: 0, away: 0, closed: 0, pupil: 0 };
  /** Direction of a world point seen from the middle of the forehead: yaw to her left, pitch up. */
  const seen = (p) => { d.copy(p).sub(hp).applyQuaternion(HQi); return { yaw: Math.atan2(d.x, d.z), pitch: Math.atan2(d.y, Math.hypot(d.x, d.z)), dist: d.length() }; };
  const at = (yaw, pitch, dist, out) => out.set(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch)).multiplyScalar(dist).applyQuaternion(HQ).add(hp);
  /** Everything alive or loose that is worth a glance: [position, weight]. Lists that do not exist (yet) are skipped. */
  const list = []; function scan() {
    list.length = 0; const put = (p, w, ref) => { if (!p || !Number.isFinite(p.x)) return; const s = seen(p); if (s.dist > GAZE.reach || s.dist < 0.35 || Math.abs(s.yaw) > 1.25 || Math.abs(s.pitch) > 0.8) return; list.push({ p, ref, w: w * (1 - s.dist / GAZE.reach) * (1.3 - Math.abs(s.yaw)) }); };
    const pos = (t) => { try { return typeof t.pos === 'function' ? t.pos() : t.pos; } catch { return null; } };
    if (ctx.fight?.targets) for (const t of ctx.fight.targets) { if (t.alive && !(typeof t.alive === 'function' ? t.alive() : t.alive)) continue; put(pos(t), 1.5, t); } // rabbits, fowl, boars, lizards, eagles, falcons, fish
    if (ctx.friends) for (const f of ctx.friends) put(pos(f), 1.1, f); const n = ctx.carry?.target; if (n) put(pos(n) || n.object?.position, 1.2, n);
  }
  const live = (ref) => (typeof ref.pos === 'function' ? ref.pos() : ref.pos) || ref.object?.position;
  function choose(st, sp, look) {
    const cam = ctx.cam?.fp?.on ? null : ctx.camera?.position, c = cam ? seen(cam) : null, front = c && c.dist < 7 && Math.abs(c.yaw) < 1.0 && Math.abs(c.pitch) < 0.75; tgt = null;
    if (look) { kind = 'look'; wish.copy(look); hold = 0.4 + rnd() * 0.5; return; }
    if (front && kind !== 'you' && rnd() < (c.dist < GAZE.near ? GAZE.lookAtYou : 0.25) * (sp > 1 ? 0.5 : 1)) { kind = 'you'; hold = 0.9 + rnd() * 2.4; if (sp < 0.2 && T > nextSlow && rnd() < 0.4) { slow = 0; nextSlow = T + 14 + rnd() * 20; } return; }
    scan(); if (list.length && rnd() < 0.72) { let s = 0; for (const l of list) s += l.w; let k = rnd() * s; const l = list.find((x) => (k -= x.w) <= 0) || list[0]; if (l.ref !== info.last || rnd() < 0.3) { kind = 'thing'; tgt = info.last = l.ref; hold = 0.7 + rnd() * 2.2; return; } }
    if (sp > 2.2) { kind = 'path'; const f = rnd() < 0.4; at((rnd() - 0.5) * (f ? 0.7 : 0.25), f ? -0.12 : -0.05, 1, wish); wish.sub(hp); const L = 4 + sp * (0.5 + rnd() * 0.7); wish.multiplyScalar(L).add(hp); hold = 0.22 + rnd() * 0.5; return; } // a runner reads the ground in front of her
    kind = 'around'; const wide = rnd() < 0.3; at(cl((st.lookYaw || 0) * 0.25, -0.3, 0.3) + (rnd() + rnd() - 1) * (wide ? 0.75 : 0.42), (rnd() + rnd() - 1) * 0.26 - 0.04, 3 + rnd() * 14, wish); hold = GAZE.hold[0] + rnd() * rnd() * (GAZE.hold[1] - GAZE.hold[0]) * 1.6;
  }
  const api = { info, GAZE, /** look now at a world point (or null) */ glance(p, sec = 1.2) { wish.copy(p); kind = 'around'; tgt = null; hold = sec; jump = 0; start(); }, blink(sec = 0.26) { blink = 0; blinkDur = sec; }, slowBlink() { slow = 0; }, startle() { thrill = 1; } };
  function start() { for (const o of E) { o.fromAz = o.az; o.fromEl = o.el; } jump = 0; }
  const aim = (o, p) => { b.copy(o.bone.position).applyQuaternion(HQ).add(hp); d.copy(p).sub(b).applyQuaternion(HQi).normalize(); const az = Math.atan2(d.x, d.z) - o.az0, el = Math.asin(cl(d.y, -1, 1)) - o.el0; o.wAz = o.k > 0 ? cl(az, -GAZE.in, GAZE.out) : cl(az, -GAZE.out, GAZE.in); o.wEl = cl(el, -GAZE.down, GAZE.up); };
  /** f: {st, speed, look, squint 0..1 (drowsy, frowning), shut 0..1, prey, fierce} */
  api.update = (dt, f) => {
    T += dt; head.updateWorldMatrix(true, false); head.matrixWorld.decompose(hp, HQ, a); HQi.copy(HQ).invert(); const st = f.st || {}, night = ctx.env?.night ?? 0; let fresh = false;
    if ((hold -= dt) < 0 || (f.look && kind !== 'look')) { choose(st, f.speed || 0, f.look); fresh = true; }
    if (kind === 'you' && ctx.camera) fix.copy(ctx.camera.position); else if (tgt) { const p = live(tgt); if (p) fix.copy(p); else hold = 0; } else { if (kind === 'look' && f.look) wish.copy(f.look); fix.copy(wish); }
    const s = seen(fix); if (!fresh && (Math.abs(s.yaw) > 1.35 || s.dist > 60)) hold = Math.min(hold, 0.05); info.kind = kind; info.yaw = s.yaw; info.pitch = s.pitch;
    for (const o of E) aim(o, fix);
    if (fresh) { big = Math.hypot(E[0].wAz - E[0].az, E[0].wEl - E[0].el); if (big > 0.02) { start(); jumpDur = 0.022 + big * 0.13; if (big > 0.22 && rnd() < 0.45 && blink >= 1) { blink = 0; blinkDur = 0.22; } } }
    if ((drift -= dt) < 0) { drift = 0.25 + rnd() * 0.7; dx = (rnd() - 0.5) * 0.02; dy = (rnd() - 0.5) * 0.014; } // tiny corrections: a living eye is never quite still
    if (jump < 1) { jump = Math.min(1, jump + dt / jumpDur); const k = jump * jump * (3 - 2 * jump); for (const o of E) { o.az = o.fromAz + (o.wAz + dx - o.fromAz) * k; o.el = o.fromEl + (o.wEl + dy - o.fromEl) * k; } } else { const k = 1 - Math.exp(-dt * 34); for (const o of E) { o.az += (o.wAz + dx - o.az) * k; o.el += (o.wEl + dy - o.el) * k; } }
    // --- lids
    nextBlink -= dt; if (nextBlink < 0) { nextBlink = rnd() < 0.12 ? 0.32 : 3.2 + rnd() * 6.5; if (blink >= 1) { blink = 0; blinkDur = 0.24 + 0.3 * (f.squint || 0); } }
    if (f.fierce) { slow = 1; nextBlink = Math.max(nextBlink, 0.4); } blink = Math.min(1, blink + dt / blinkDur); slow = Math.min(1, slow + dt / 1.9); const bl = blink < 1 ? (blink < 0.34 ? step(0, 0.34, blink) : 1 - step(0.40, 1, blink)) : 0, sl = slow < 1 ? 0.9 * step(0, 0.36, slow) * (1 - step(0.55, 1, slow)) : 0; // quick down, slower up; and the long soft blink of a cat that trusts you
    const sun = ctx.env?.sunDir, glare = sun ? step(0.75, 0.98, a.set(0, 0, 1).applyQuaternion(HQ).dot(sun)) * (1 - night) * (ctx.env.sunVisible ?? 1) : 0, hunt = f.prey ? 1 : 0; thrill = Math.max(0, thrill - dt * 0.5);
    const shut = Math.max(bl, sl, f.shut || 0), rest = cl((f.squint || 0) * (f.fierce ? 0.4 : 1) + (f.fierce ? 0.08 : 0.13) * glare - 0.14 * Math.max(hunt, thrill, night * 0.5), -0.16, 0.9), c = shut + (1 - shut) * rest; info.closed = c;
    // --- pupils
    const want = cl(0.16 + 0.62 * night + 0.18 * (ctx.env?.storm ?? 0) - 0.07 * glare, 0.08, 0.85); light += (want - light) * Math.min(1, dt * (want < light ? 2.6 : 0.9)); const pt = cl(light + 0.24 * Math.max(thrill, hunt * 0.7) + 0.015 * Math.sin(T * 2.1) + 0.012 * Math.sin(T * 5.3 + 1), 0.05, 0.95); pupil += (pt - pupil) * Math.min(1, dt * 5); U.uPupil.value = info.pupil = pupil;
    E.forEach((o, i) => { const az = o.az0 + o.az, el = o.el0 + o.el; e.set(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el)); o.bone.quaternion.setFromUnitVectors(o.rest, e); q.copy(o.bone.quaternion); U.uEyeQ.value[i].set(q.x, q.y * o.k, q.z * o.k, q.w);
      const upA = LID.closeUp * c - o.el * 0.62 * (1 - shut), loA = LID.closeLo * c - o.el * 0.30 * (1 - shut) - 0.06 * Math.max(0, rest) * (1 - shut); o.up.rotation.set(upA, 0, 0); o.lo.rotation.set(loA, 0, 0); U.uLid.value[i].set(LID.up - upA, LID.lo - loA); });
  };
  return api;
}
