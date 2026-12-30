// Sneak and ambush. In sneak she goes low and slow and animals notice her late; the attack button becomes an ambush:
// she coils, leaps out at the nearest animal in front of her, comes down with both paws, swipes, bites, and is back on Run.
//
//   ctx.player.sneak     0..1, how low she is right now (the pose)
//   ctx.player.stealth   0..1, how hard she is to notice. Same as sneak, but it lasts until she lands. Animals read this one.
//   ctx.sneak.ready      true while a press on the attack button would be an ambush
//   ctx.sneak.active     true from the coil to the last bite
//   ctx.sneak.target     the fight target a leap from here would reach, or null
//   ctx.sneak.ambush()   start one (fight.js calls this for a paw press while ready)
//   ctx.sneak.hidden(from) is something solid between that point and her? Only worth asking while she sneaks.
// Event: `ambush {stage: 'coil' | 'leap' | 'strike' | 'end', target}`.
import * as THREE from 'three';
import { clamp, damp, lerp } from '../core/util.js';

export const SNEAK = {
  reach: 7.5, cone: 0.5, coil: 0.26, stop: 0.72,      // how far she can leap at an animal (m), how far to the side (cos), wind-up (s), where she lands before it (m)
  blind: 4.6, vMax: 15.5, up: [3.3, 6.4],             // leap with nobody there (m), top speed (m/s), take-off speed for a short and a long leap
  damage: 4, paws: 0.3,                               // the first blow, on an animal that never saw it coming; seconds before landing at which the paws go out
};
const G_UP = 19, G_DOWN = 27; // the controller's gravity: the arc is worked out with the same numbers

export function createSneak(ctx) {
  const { physics: ph, events: ev, player: P } = ctx, V = () => new THREE.Vector3(), a = V(), d = V(), last = V(), tv = V(), ray = { t: 0, point: V(), s: null };
  let phase = '', t = 0, T = 0, mark = null, struck = false, step = 0, wait = 0, scan = 0, near = null, on = false, yaw = 0;
  const C = () => ctx.controller, F = () => ctx.fight, posOf = (q) => (typeof q.pos === 'function' ? q.pos() : q.pos), live = (q) => !!q && (!q.alive || q.alive());
  const solid = (s) => !s.dyn && s.enabled !== false && s.cam !== false && s.tag !== 'perch';
  const clear = (p) => { a.set(P.pos.x, P.pos.y + 0.75, P.pos.z); d.set(p.x - a.x, p.y + 0.15 - a.y, p.z - a.z); const l = d.length(); if (l < 0.8) return true; d.divideScalar(l); return !ph.raycast(a, d, l - 0.6, 0.12, solid, ray); };
  function find() { let best = null, bs = 1e9; const sx = Math.sin(P.yaw), cz = Math.cos(P.yaw); for (const q of F()?.targets || []) { if (!live(q)) continue; const p = posOf(q); if (!p) continue; const dx = p.x - P.pos.x, dz = p.z - P.pos.z, l = Math.hypot(dx, dz), dy = p.y - P.pos.y; if (l > SNEAK.reach + q.r || dy > 2.1 || dy < -7) continue; const co = (dx * sx + dz * cz) / (l || 1); if (co < SNEAK.cone && l > 1) continue; const s = l + (1 - co) * 4; if (s < bs && clear(p)) { bs = s; best = q; } } return best; }
  /** Where to land and how fast to leave, for a landing at x, z. */
  function arc(x, z) {
    const dx = x - P.pos.x, dz = z - P.pos.z, l = Math.max(0.35, Math.hypot(dx, dz)), g = ph.groundAt(x, z, P.pos.y + 1.6, 0.4, { y: 0, n: V(), s: null }).y, dy = clamp(g - P.pos.y, -8, 1.8);
    const vy = Math.max(lerp(SNEAK.up[0], SNEAK.up[1], clamp(l / 7)), Math.sqrt(2 * G_UP * (Math.max(0, dy) + 0.3))), sec = vy / G_UP + Math.sqrt(2 * Math.max(0.02, vy * vy / (2 * G_UP) - dy) / G_DOWN); return { vy, sec, vx: dx / sec, vz: dz / sec };
  }
  const landing = (q, sec, out) => { const p = posOf(q), dx = p.x + tv.x * sec - P.pos.x, dz = p.z + tv.z * sec - P.pos.z, l = Math.hypot(dx, dz) || 1, k = Math.max(0.25, l - SNEAK.stop - q.r) / l; return out.set(P.pos.x + dx * k, 0, P.pos.z + dz * k); };
  const stage = (s) => ev.emit('ambush', { stage: s, target: mark });
  function end() { if (!phase) return; phase = ''; stage('end'); mark = null; near = null; ctx.hud?.setGait?.('run', true); }
  function leap() {
    if (mark && !live(mark)) mark = null; mark ??= find(); const c = C(); let L; if (mark) { landing(mark, 0.4, d); L = arc(d.x, d.z); } else L = arc(P.pos.x + Math.sin(yaw) * SNEAK.blind, P.pos.z + Math.cos(yaw) * SNEAK.blind);
    const v = Math.hypot(L.vx, L.vz), k = v > SNEAK.vMax ? SNEAK.vMax / v : 1; if (!c.pounce(L.vx * k, L.vy, L.vz * k)) return end(); phase = 'leap'; t = 0; T = L.sec; struck = false; stage('leap');
  }
  const api = {
    get ready() { return on && !phase; }, get active() { return !!phase; }, get target() { return phase ? mark : near; }, get phase() { return phase; }, SNEAK, find,
    ambush() { if (!api.ready) return false; mark = near && live(near) ? near : find(); phase = 'coil'; t = 0; tv.set(0, 0, 0); if (mark) last.copy(posOf(mark)); yaw = mark ? Math.atan2(posOf(mark).x - P.pos.x, posOf(mark).z - P.pos.z) : P.yaw; C().turnTo(yaw, SNEAK.coil * 0.8); stage('coil'); return true; },
    hidden(from) { if (P.stealth < 0.5) return false; a.copy(from); a.y += 0.5; d.set(P.pos.x - a.x, P.pos.y + 0.42 - a.y, P.pos.z - a.z); const l = d.length(); if (l < 1.5) return false; d.divideScalar(l); return ph.raycast(a, d, l - 0.5, 0.05, solid, ray); },
    /** Before the controller: while she springs, the stick has no say. `away` = she sits in the plane or a film runs. */
    before(dt, input, away = false) {
      const c = C(); on = !away && !!input.sneak && P.mode === 'ground' && !P.floor && !c.riding; const low = on || phase === 'coil'; P.sneak = damp(P.sneak || 0, low ? 1 : 0, phase === 'leap' ? 16 : low ? 5.5 : 8, dt); if (P.sneak < 0.004) P.sneak = 0; P.stealth = phase === 'coil' || phase === 'leap' ? 1 : P.sneak;
      if (away) { if (phase) end(); return; } if (phase) { input.mx = input.my = 0; input.jump = input.sprint = false; }
      if (on && !phase) { if ((scan -= dt) < 0) { scan = 0.14; near = find(); } } else if (!phase) near = null;
    },
    /** After the controller: the springing itself, and what the animator needs to know. */
    update(dt) {
      const c = C(), S = c.state; S.sneak = P.sneak; S.wiggle = phase === 'coil' ? 1 : near && Math.abs(P.speed) < 0.15 ? 0.45 * P.sneak : 0; if (phase === 'coil') S.crouch = Math.max(S.crouch, clamp(t / 0.12)); if (!phase) return; t += dt;
      if (mark) { if (!live(mark)) { if (phase !== 'combo') mark = null; } else { const p = posOf(mark); if (dt > 0) { tv.x = damp(tv.x, clamp((p.x - last.x) / dt, -9, 9), 9, dt); tv.z = damp(tv.z, clamp((p.z - last.z) / dt, -9, 9), 9, dt); } last.copy(p); } }
      if (P.mode !== 'ground' && P.mode !== 'air') return end(); // she landed in water, on a trunk or on a vine
      if (phase === 'coil') { if (P.mode === 'air') return end(); c.vel.x *= Math.exp(-12 * dt); c.vel.z *= Math.exp(-12 * dt); if (t >= SNEAK.coil) leap(); return; }
      if (phase === 'leap') {
        const left = T - t; if (mark && left > 0.07) { landing(mark, left, d); const vx = (d.x - P.pos.x) / left, vz = (d.z - P.pos.z) / left, v = Math.hypot(vx, vz), k = v > SNEAK.vMax ? SNEAK.vMax / v : 1; c.vel.x = damp(c.vel.x, vx * k, 9, dt); c.vel.z = damp(c.vel.z, vz * k, 9, dt); c.turnTo(Math.atan2(posOf(mark).x - P.pos.x, posOf(mark).z - P.pos.z), 0.1); }
        if (!struck && left <= SNEAK.paws) { struck = true; stage('strike'); F().swing(0, SNEAK.damage); }
        if ((P.mode === 'ground' && t > 0.12) || t > T + 0.7) { if (!struck) F().swing(0, SNEAK.damage); phase = 'combo'; t = 0; step = 0; wait = 0.2; c.vel.x *= 0.35; c.vel.z *= 0.35; } return;
      }
      if ((wait -= dt) > 0) return; // two paws are down: one swipe, then the bite, then on with her life
      if (step === 0) { F().swing(1); wait = 0.3; } else if (step === 1) { if (!ctx.carry?.held) F().bite(); wait = 0.42; } else return end(); step++;
    },
  };
  P.sneak = P.stealth = 0; ctx.sneak = api; return api;
}
