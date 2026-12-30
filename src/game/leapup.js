// Getting on top of things: a leap that is planned from where it ends. Pressing Jump toward a log, crate or rock she can reach, or twice
// near anything higher, picks a landing first, then the flight that gets there. What is too high to land on is caught by its edge and
// climbed over (game/grip.js does the hanging and the pull).
// The idea comes from "smart primitives" in NVIDIA's MotionBricks: target poses fixed to the object, a duration that follows from the way
// there, paws pinned to the target in the second half. No code or model of it is used; those know people and robots, not cats.
//   find(ux, uz, max) -> target | null     go(target) starts it     steer(h) flies it, one step     on = under way
import * as THREE from 'three';
import { clamp, lerp, damp, smoothstep, wrapAngle } from '../core/util.js';

export const UP = {
  low: 0.5, single: 1.42, direct: 2.45, max: 3.9, // metres above her feet: least worth a leap, highest with one tap, highest she lands on, highest edge she catches
  near: 2.6, nearSingle: 3.1, wide: 0.62,         // how far the edge may be; cosine of the widest angle to her heading
  clear: 0.24, hang: 1.0, stand: 0.52, fast: 9.5, // clearance over the edge; feet below an edge she catches; how far she rises in front of it; m/s
};
const V = () => new THREE.Vector3(), Y = V().set(0, 1, 0);

export function createLeapUp(K, grip, beams) {
  const { ctx, F, pos, vel, state } = K, ph = ctx.physics, g = { y: 0, n: V(), s: null }, g2 = { y: 0, n: V(), s: null }, a = V(), b = V(), c = V(), ray = { t: 0, point: V(), s: null };
  const T = { on: false, s: null, k: null, t: 0, f: V(), p: V(), e: V(), rel: V(), relE: V(), top: 0, grab: false, time: 0, base: 0, face: 0 };
  const CROWN = new Set(['limb', 'perch', 'tree', 'trunk', 'sapling', 'glass']);
  const solid = (s) => s !== K.support && !CROWN.has(s.tag) && !beams.of(s), notT = (s) => s !== pick.s && !CROWN.has(s.tag) && s.tag !== 'sapling' && s.cam !== false;
  const pick = { s: null, k: null, t: 0, f: V(), p: V(), e: V(), top: 0, rise: 0, grab: false, score: 9 };
  const set = (s, k, t, fx, fz, px, py, pz, ed, rise, score) => { pick.s = s; pick.k = k; pick.t = t; pick.f.set(fx, 0, fz); pick.p.set(px, py, pz); pick.e.set(px - fx * ed, py, pz - fz * ed); pick.top = py; pick.rise = rise; pick.grab = rise > UP.direct; pick.score = score; };
  /** Free air straight up in front of the edge, then across to the landing? */
  function open(y0) {
    a.copy(pick.e).addScaledVector(pick.f, -UP.stand); a.y = y0 + 0.6; const h = pick.top + (pick.grab ? 0.1 : 0.55) - a.y; if (h > 0 && ph.raycast(a, Y, h, 0.17, notT, ray)) return false;
    b.set(pick.e.x - pick.f.x * UP.stand, pick.top + 0.5, pick.e.z - pick.f.z * UP.stand); c.set(pick.p.x - b.x, 0, pick.p.z - b.z); const l = c.length(); return !(l > 0.05 && ph.raycast(b, c.multiplyScalar(1 / l), l, 0.17, notT, ray));
  }
  const best = { on: false }; const keep = () => { Object.assign(best, { on: true, s: pick.s, k: pick.k, t: pick.t, top: pick.top, rise: pick.rise, grab: pick.grab, score: pick.score }); (best.f ||= V()).copy(pick.f); (best.p ||= V()).copy(pick.p); (best.e ||= V()).copy(pick.e); };

  /** Best thing to get on top of along the heading u. y0 = height she jumped from. max = highest rise allowed, far = farthest edge. */
  function find(ux, uz, max = UP.max, far = UP.near, y0 = pos.y) {
    best.on = false; best.score = 9;
    // logs, beams, rails: land on the middle, or come at them from the side when they hang right above
    for (const q of [0, 1.8]) for (const s of ph.near(pos.x + ux * q, pos.z + uz * q)) {
      const k = beams.of(s); if (!k || s === K.support || (q && s === best.s)) continue; const x = k.b.x - k.a.x, z = k.b.z - k.a.z, l2 = x * x + z * z, l = Math.sqrt(l2), m = Math.min(0.42, 0.3 / l); let t = clamp(((pos.x - k.a.x) * x + (pos.z - k.a.z) * z) / l2, m, 1 - m);
      { const det = ux * z - uz * x; if (Math.abs(det) > 0.35 * l) { const w = ((k.a.x - pos.x) * uz - (k.a.z - pos.z) * ux) / det, along = ((k.a.x - pos.x) * z - (k.a.z - pos.z) * x) / det; if (along > 0 && along < far + 0.6) t = clamp(w, m, 1 - m); } } // where her line crosses it
      const px = k.a.x + x * t, pz = k.a.z + z * t, py = lerp(k.a.y, k.b.y, t) + lerp(k.r, k.r2, t), rise = py - y0; if (rise < UP.low || rise > max) continue;
      let fx = px - pos.x, fz = pz - pos.z; const D = Math.hypot(fx, fz); if (D > far + k.half) continue; const cs = D > 0.05 ? (fx * ux + fz * uz) / D : 1; if (D > 0.55 && cs < UP.wide) continue;
      { const nx = -z / l, nz = x / l, sd = fx * nx + fz * nz, sg = Math.abs(sd) > 0.12 ? Math.sign(sd) : ux * nx + uz * nz >= 0 ? 1 : -1; if (D < 0.7 || Math.abs(sd) > 0.3 * D) { fx = nx * sg; fz = nz * sg; } else { fx /= D; fz /= D; } }
      const score = D + (1 - cs) * (D > 0.55 ? 1.1 : 0) + 0.25 * Math.max(0, rise - 1.6); if (score >= best.score) continue; for (const w of [1, -1]) { if (w < 0 && D > 0.7) break; set(s, k, t, fx * w, fz * w, px, py, pz, k.half, rise, score); if (open(y0)) { keep(); break; } }
    }
    // everything with a top wide enough to stand on: walk along the heading and look for a step up
    for (const an of [0, 0.32, -0.32, 0.66, -0.66]) {
      const cs = Math.cos(an), sn = Math.sin(an), fx = ux * cs + uz * sn, fz = uz * cs - ux * sn; let y1 = y0, y2 = y0, y3 = y0, y4 = y0;
      for (let d = 0.12; d <= far; d += 0.12) {
        const x = pos.x + fx * d, z = pos.z + fz * d; ph.groundAt(x, z, y0 + max, 0, g, solid); const y = g.y, rise = y - y0;
        if (rise >= UP.low && g.n.y > 0.72 && y - y4 > 0.42) {
          const s = g.s, score = d + Math.abs(an) * 0.9; if (score >= best.score || ((!s || s.climbable) && rise > UP.direct)) break; // big rocks and cliffs: she climbs those
          let w = 0; for (let e = 0.12; e <= 1.0; e += 0.11) { ph.groundAt(x + fx * e, z + fz * e, y, 0.3, g2, solid); if (Math.abs(g2.y - y) > 0.28 || g2.n.y < 0.7) break; w = e; } if (w < 0.2) break; const o = Math.min(0.5, w / 2 + 0.03); ph.groundAt(x + fx * o, z + fz * o, y, 0.3, g2, solid);
          set(s, null, 0, fx, fz, x + fx * o, g2.y, z + fz * o, o, g2.y - y0, score); if (open(y0)) keep(); break;
        }
        y4 = y3; y3 = y2; y2 = y1; y1 = Math.max(y1 - 0.2, Math.min(y, y0 + 9));
      }
    }
    return best.on ? best : null;
  }

  const away = V(); const refOf = (s) => (s ? s.dyn?.mesh.position || s.c || null : null);
  function go(q, base = pos.y) {
    Object.assign(T, { on: true, s: q.s, k: q.k, t: q.t, top: q.top, grab: q.grab, time: 0, base }); T.f.copy(q.f); T.p.copy(q.p); T.e.copy(q.e); const r = refOf(q.s); if (r) { T.rel.subVectors(q.p, r); T.relE.subVectors(q.e, r); }
    const apex = q.grab ? q.top - UP.hang : q.top + UP.clear; vel.y = Math.max(Math.sqrt(2 * F.gUp * Math.max(0.12, apex - pos.y)), 1.6); T.face = Math.atan2(q.f.x, q.f.z);
    if (q.k) { const x = q.k.b.x - q.k.a.x, z = q.k.b.z - q.k.a.z, w = K.mag > 0.3 ? K.wantDir : away.set(Math.sin(K.yaw), 0, Math.cos(K.yaw)), sg = x * w.x + z * w.z >= 0 ? 1 : -1; T.along = Math.atan2(x * sg, z * sg); }
    ctx.events.emit('leapUp', { pos: K.shown, top: q.p.clone(), grab: q.grab });
  }
  const stop = () => { T.on = false; state.reach.want = 0; return false; };

  /** One step of the flight: sets vel, turns the body, watches for the edge. Returns true while it is in charge. */
  function steer(h) {
    if (!T.on) return false; T.time += h; const s = T.s; if ((s && !s.enabled) || ctx.jaws?.wanting) return stop(); // her teeth want something: that comes first
    if (T.k) { const k = beams.of(s); if (!k) return stop(); T.p.lerpVectors(k.a, k.b, T.t); T.p.y += lerp(k.r, k.r2, T.t); T.e.copy(T.p).addScaledVector(T.f, -k.half); } else { const r = refOf(s); if (r) { T.p.addVectors(r, T.rel); T.e.addVectors(r, T.relE); } } T.top = T.p.y;
    if (K.mag > 0.6 && K.wantDir.x * T.f.x + K.wantDir.z * T.f.z < -0.6 && T.time > 0.15 && !T.k) return stop(); // changed her mind
    const D = (T.p.x - pos.x) * T.f.x + (T.p.z - pos.z) * T.f.z, E = (T.e.x - pos.x) * T.f.x + (T.e.z - pos.z) * T.f.z, lx = T.p.x - pos.x - T.f.x * D, lz = T.p.z - pos.z - T.f.z * D, up = Math.max(0, vel.y) / F.gUp, apex = pos.y + Math.max(0, vel.y) ** 2 / (2 * F.gUp);
    let v, time; const edge = T.top - 0.14;
    if (T.grab) { time = Math.max(up, 0.05); v = (E - UP.stand) / Math.max(time, 0.07); if (vel.y < 1.6 && pos.y > T.top - 1.6) { if (Math.abs(E - UP.stand) < 0.75) return hold(); return stop(); } if (vel.y < -1) return stop(); }
    else { const vy = Math.min(0, vel.y); time = up + (vy + Math.sqrt(vy * vy + 2 * F.gDown * Math.max(0, apex - T.top))) / F.gDown; time = Math.max(time, 0.03); v = D / time;
      if (pos.y < edge) { if (vel.y <= 0 || apex < edge) { if (vel.y < 0.5 && E > 0.1 && E < 1.2) return hold(); if (vel.y < 0) return stop(); } const tc = (vel.y - Math.sqrt(Math.max(0, vel.y * vel.y - 2 * F.gUp * (edge - pos.y)))) / F.gUp; if (E - v * tc < UP.stand - 0.1) v = (E - UP.stand) / Math.max(tc, 0.06); } }
    v = clamp(v, -5, UP.fast); const kx = T.f.x * v + clamp(lx / time, -4, 4), kz = T.f.z * v + clamp(lz / time, -4, 4), dx = kx - vel.x, dz = kz - vel.z, m = Math.hypot(dx, dz), q = m > 1e-4 ? Math.min(1, 90 * h / m) : 0; vel.x += dx * q; vel.z += dz * q;
    // body: nose to the thing, up it goes, then along a beam before the paws arrive
    const late = smoothstep(edge - 0.1, T.top + 0.1, pos.y), y = T.k && !T.grab && late > 0.5 ? T.along : T.face; K.yaw = wrapAngle(K.yaw + clamp(wrapAngle(y - K.yaw), -11 * h, 11 * h));
    const hi = T.top - T.base; K.pitch = damp(K.pitch, vel.y > 0 ? clamp(0.35 + 0.3 * hi, 0.4, 1.05) * smoothstep(0.2, 2.6, vel.y) : -0.12, 10, h);
    // paws reach for the target in the second half of the way
    state.reach.want = T.grab ? smoothstep(4.5, 1.6, vel.y) : 0; state.reach.p.copy(T.e); return true;
  }
  function hold() { const s = T.s, f = T.f, e = T.e, round = T.k?.round, D = Math.hypot(T.p.x - e.x, T.p.z - e.z); stop(); c.copy(e); if (round) { c.copy(T.p); c.y -= T.k.r * 0.2; } grip.grab(round ? 'limb' : 'ledge', s, c, f, D); return true; }

  return { T, find, go, steer, get on() { return T.on; }, end() { if (T.on) stop(); },
    /** Jump pressed (taps 1 or 2). Returns the target when there is something to get onto. */
    ask(taps, base) {
      const sp = Math.hypot(vel.x, vel.z), stick = K.mag > 0.25; if (taps === 1 && (!stick || sp > 8.8)) return null; const u = stick ? K.wantDir : away.set(Math.sin(K.yaw), 0, Math.cos(K.yaw)); if (stick && sp > 2 && u.x * vel.x + u.z * vel.z < 0) return null;
      const q = taps === 1 ? find(u.x, u.z, UP.single, UP.nearSingle + 0.14 * sp, base) : find(u.x, u.z, UP.max, UP.near + Math.min(1, sp * 0.12), base); if (!q) return null; if (taps === 2 && sp > 5 && q.rise < 1.1) return null; /* at a run a low thing is leapt over, not onto */ return q;
    } };
}
