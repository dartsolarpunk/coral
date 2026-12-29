// Free climbing on rock. Rock here is one surface: the terrain plus every rock collider near the panther (boulders, sea rocks, stacks,
// arch), so she can go from a boulder onto a cliff without letting go. The controller keeps the modes; this file answers four things:
//   scout()  what steep rock is ahead of her   begin()  how she takes hold   step()  one step of climbing   edge()  backing down over a lip
// Three gaits by steepness: up to 46 deg she walks (controller), steep rock is a fast low scramble, near-vertical rock a strong slow climb.
import * as THREE from 'three';
import { clamp, lerp, damp, smoothstep } from '../core/util.js';

export const GRIP = {
  scramble: 3.7, wall: 1.75, down: 2.1, side: 1.5, sprint: 1.45, // m/s: steep slope, vertical, down, sideways, factor when sprinting
  stand: 0.74, over: -0.36,   // normal.y above which she stands up / below which a roof is too far over to hold
  look: 0.34, rise: 0.95,     // seconds of sizing it up before a climb from a walk; least height worth climbing
};
const V = () => new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0);

export function createRockClimb(ctx) {
  const ph = ctx.physics, L = ctx.layout, G = GRIP, q = V(), t = V(), g = V(), w = V(), u = V(), n1 = V(), ray = { t: 0, point: V(), s: null };
  const gy = (x, z) => ph.groundY(x, z);
  /** The ground itself as a climbable solid. Never registered with physics: feet and rays already know the terrain. */
  const cliff = { type: 'field', tag: 'rock', climbable: true, enabled: true, walkable: true, ref: { id: 'cliff', cliff: true }, c: V(), bb: new THREE.Box3(V().set(-1e3, -50, -1e3), V().set(1e3, 1e3, 1e3)),
    dist(p) { if (p.y > -6 && p.x * p.x + p.z * p.z > 22500) return p.y + 8; /* open sea: the floor is far below, skip the noise */ const e = 0.4, a = gy(p.x + e, p.z) - gy(p.x - e, p.z), b = gy(p.x, p.z + e) - gy(p.x, p.z - e); return (p.y - gy(p.x, p.z)) * 2 * e / Math.sqrt(a * a + b * b + 4 * e * e); } };
  const isRock = (s) => s.enabled && s.tag === 'rock' && !s.dyn && s.type !== 'box';
  let from = null; /** signed metres to the nearest rock or ground; `from` = the static, or null for terrain */
  function dist(p) { let d = cliff.dist(p); from = null; for (const s of ph.near(p.x, p.z)) if (isRock(s)) { const k = ph.sdf(s, p); if (k < d) { d = k; from = s; } } return d; }
  function normal(p, out, e = 0.28, f = dist) { q.copy(p); q.x += e; let a = f(q); q.x -= 2 * e; const x = a - f(q); q.x = p.x; q.y += e; a = f(q); q.y -= 2 * e; const y = a - f(q); q.y = p.y; q.z += e; a = f(q); q.z -= 2 * e; return out.set(x, y, a - f(q)).normalize(); }
  /** Pull p onto the surface along the broad slope there. */
  const settle = (p, n, k = 3) => { for (let i = 0; i < k; i++) { normal(p, n); p.addScaledVector(n, -clamp(dist(p), -0.5, 0.5)); } };
  /** 0 = 50 degrees, 1 = vertical or beyond */
  const steepness = (n) => smoothstep(0.62, 0.22, n.y);

  /** Up the rock. H = heading into the rock, so that over a small shelf "up" bends forward to the next wall instead of losing its way. */
  const frame = (cl) => { const l = Math.hypot(cl.n.x, cl.n.z), k = 0.08 * smoothstep(0.25, 0.7, l); if (l > 0.25) { cl.H.x -= (cl.n.x / l + cl.H.x) * k; cl.H.z -= (cl.n.z / l + cl.H.z) * k; const m = Math.hypot(cl.H.x, cl.H.z) || 1; cl.H.x /= m; cl.H.z /= m; } u.copy(UP).addScaledVector(cl.H, 0.7 * smoothstep(0.3, 0.8, cl.n.y)); cl.T.copy(u).addScaledVector(cl.n, -u.dot(cl.n)).normalize(); cl.X.crossVectors(cl.T, cl.n); };
  /** Room for four paws here? Level ground ahead (and behind when backing down), not just a shelf. */
  const room = (cl) => { for (const f of cl.v >= -0.1 ? [0.55, 1.05] : [-0.5, 0.5]) { ph.groundAt(cl.p.x + cl.H.x * f, cl.p.z + cl.H.z * f, cl.p.y + 0.25, 0.35, GA); if (Math.abs(GA.y - cl.p.y) > 0.5 || GA.n.y < 0.66) return false; } return true; };
  /** Lay the body along the line from hind paws to fore paws, never through the rock between them. */
  function fit(cl, h) {
    t.copy(cl.p).addScaledVector(cl.T, 0.45); const a = clamp(dist(t), -0.3, 0.3); t.copy(cl.p).addScaledVector(cl.T, -0.45); const b = clamp(dist(t), -0.3, 0.3); const k = h ? 11 : 1e6; h ||= 1;
    cl.tilt = damp(cl.tilt, clamp((a - b) / 0.9, -0.5, 0.5), k, h); cl.out = damp(cl.out, clamp(-(a + b) / 2, 0, 0.16), k, h); g.copy(cl.N).lerp(cl.n, 1 - Math.exp(-k * h)).normalize(); cl.N.copy(g);
    cl.B.copy(cl.T).addScaledVector(cl.N, -cl.tilt).normalize(); cl.R.copy(cl.N).addScaledVector(cl.B, -cl.N.dot(cl.B)).normalize(); cl.at.copy(cl.p).addScaledVector(cl.N, cl.out);
  }
  /** Which way round is the rock less overhung? Feel up to 3 m to both sides. */
  function goRound(cl) {
    let best = cl.round || 1, score = -9; for (const sg of [1, -1]) { u.copy(cl.p); let y = -9; for (let i = 0; i < 6; i++) { u.addScaledVector(cl.X, sg * 0.55).addScaledVector(UP, 0.12); settle(u, n1, 2); y = Math.max(y, n1.y - i * 0.03); } y += sg === cl.round ? 0.3 : 0; if (y > score) { score = y; best = sg; } } if (Math.abs(cl.p.y - cl.roundY) > 0.8) { cl.roundN = 0; cl.roundY = cl.p.y; } if (++cl.roundN > 5) { best = -cl.round; cl.roundN = 0; } /* no way through on this side */ cl.round = best; cl.roundT = 0.8; n1.copy(cl.n);
  }
  const api = {
    cliff, GRIP: G, dist, normal, look: V(), seen: 0, hit: null,
    /** Take hold of s from pos, reaching `lift` metres up. 'climb' | 'walk' (gentle enough to stand on, cl.p is the spot) | 'no' (roof) */
    begin(cl, s, pos, lift) {
      Object.assign(cl, { T: V(), X: V(), N: V(), B: V(), R: V(), at: V(), tilt: 0, out: 0, grip: 1, beat: 0, turned: false, round: 0, roundT: 0, roundN: 0, roundY: 0, hang: 0, H: V() }); const f = s === cliff ? cliff.dist : (p) => ph.sdf(s, p); for (const more of [0, 0.5, 1, 1.6, 2.3]) { cl.p.copy(pos); cl.p.y += lift + more; /* under a bulge she reaches higher, up to a standing leap */ if (s === cliff) cl.p.y = Math.max(cl.p.y, gy(cl.p.x, cl.p.z) - 0.4);
      for (let i = 0; i < 10; i++) { normal(cl.p, cl.n, 0.15, f); cl.p.addScaledVector(cl.n, -clamp(f(cl.p), -0.6, 0.6)); } settle(cl.p, cl.n, 2); if (cl.n.y >= G.over) break; }
      if (cl.n.y > G.stand) return 'walk'; if (cl.n.y < G.over) return 'no'; cl.steep = steepness(cl.n); { const l = Math.hypot(cl.n.x, cl.n.z) || 1; cl.H.set(-cl.n.x / l, 0, -cl.n.z / l); } frame(cl); cl.N.copy(cl.n); fit(cl, 0); return 'climb';
    },
    /** One step. up, side: stick -1..1. Returns null, or what happens next: 'top' | 'ledge' | 'ground' | 'water' | 'drop' */
    step(cl, up, side, h, sprint) {
      cl.steep = damp(cl.steep, steepness(cl.n), 6, h); cl.grip = Math.max(0, cl.grip - h * 1.7);
      // every pull of the forelegs heaves her up, every new hold slows her: strongest on a wall
      cl.beat += h * Math.max(0.75, Math.hypot(cl.v, cl.side) * lerp(1.0, 1.25, cl.steep)); const heave = 1 + 0.42 * cl.steep * Math.sin(cl.beat * Math.PI * 4), sp = sprint ? G.sprint : 1;
      if ((cl.roundT -= h) > 0 && up > 0.2 && Math.abs(side) < 0.4) { side = cl.round; up = 0.02; } // she picks her way round an overhang by herself
      const vt = up > 0 ? up * lerp(G.scramble, G.wall, cl.steep) * sp * heave : up * G.down * sp; cl.v = damp(cl.v, vt * (1 - 0.6 * cl.grip), 8, h); cl.side = damp(cl.side, side * G.side * lerp(1.3, 1, cl.steep), 8, h);
      frame(cl); t.copy(cl.p); n1.copy(cl.n); cl.p.addScaledVector(cl.T, cl.v * h).addScaledVector(cl.X, cl.side * h); settle(cl.p, cl.n);
      if (cl.n.y < G.over && cl.n.y < n1.y + 1e-3) { const y0 = n1.y; hold.copy(t); holdN.copy(n1); cl.v *= 0.6; if (up > 0.2 && cl.roundT < 0.1) goRound(cl); // too far over: feel sideways, then a little down, else hang on
        let ok = false; for (const [a, b] of [[cl.round * 1.2, 0], [cl.round * 0.8, -0.8], [0, -0.8]]) { if (up <= 0.2 && a) continue; cl.p.copy(hold).addScaledVector(cl.X, a * h).addScaledVector(cl.T, b * h); settle(cl.p, cl.n); if (cl.n.y >= G.over || cl.n.y > y0) { ok = true; break; } } if (!ok) { cl.p.copy(hold); cl.n.copy(holdN); }
        if (up < -0.2 && (cl.hang += h) > 0.7 && api.drop(cl.p, cl.n, 0.9) < 14) return 'drop'; } else cl.hang = Math.max(0, cl.hang - h); // nothing to hold below: let go // a roof: hold on, go round
      dist(cl.p); cl.from = from; frame(cl); fit(cl, h);
      if (cl.n.y > G.stand && room(cl)) return up >= 0 ? 'top' : 'ledge';
      const wl = ph.waterAt(cl.p.x, cl.p.z); if (cl.p.y < wl - (up < 0 ? 0.3 : 0.75) && up <= 0) return 'water';
      if (cl.from) { const k = cl.p.y - gy(cl.p.x, cl.p.z); if (k < 0.45 && up < 0) return 'ground'; if (k < 0.3) cl.p.y += 0.3 - k; }
      return null;
    },
    /** Steep terrain in front of a walking cat? dir = unit push direction. Returns true when it is worth climbing. */
    wall(pos, dir, reach = 0.55) { const x = pos.x + dir.x * reach, z = pos.z + dir.z * reach, n = L.normal(x, z, 0.35, NRM); if (n[1] > 0.695) return false; const l = Math.hypot(n[0], n[2]) || 1; if (-(n[0] * dir.x + n[2] * dir.z) / l < 0.45) return false; return gy(pos.x - n[0] / l * 1.7, pos.z - n[2] / l * 1.7) - pos.y > G.rise; },
    /** In the air next to a cliff and pushing into it: close enough to grab? */
    grab(pos, dir) { t.copy(pos); t.y += 0.35; if (cliff.dist(t) > 0.42) return false; const n = L.normal(pos.x + dir.x * 0.3, pos.z + dir.z * 0.3, 0.35, NRM), l = Math.hypot(n[0], n[2]) || 1; return n[1] < 0.6 && -(n[0] * dir.x + n[2] * dir.z) / l > 0.4; },
    /** Backing over a lip: a hold below the edge in direction dir, or false. Fills cl like begin(). */
    edge(cl, pos, dir) { for (const [f, d] of [[0.55, 0.75], [0.85, 0.9], [0.4, 0.55], [1.1, 1.1]]) { u.copy(pos).addScaledVector(dir, f); u.y -= d; const k = dist(u), s = from || cliff; if (k > 0.9 || k < -0.9) continue; if (api.begin(cl, s, u, 0) === 'climb' && cl.n.y < 0.62 && cl.n.dot(dir) > 0.2) { cl.turned = true; return s; } } return false; },
    /** Free drop below pos in direction dir, down to land or water. */
    drop(pos, dir, f = 1.6) { const x = pos.x + dir.x * f, z = pos.z + dir.z * f; return pos.y - Math.max(ph.groundAt(x, z, pos.y, 0.2, GA).y, ph.waterAt(x, z) - 0.6); },
    /** Where the rock is under a paw: v = world point on the body's plane, up = body up. Returns metres along up; n = rock normal there. */
    probe(v, up, n) { w.copy(v).addScaledVector(up, 0.4); let k = 0; for (let i = 0; i < 7; i++) { const d = dist(w); if (d < 0.008) break; k += d; if (k > 0.85) break; w.addScaledVector(up, -d); } if (k > 0.85) { n.copy(up); return -0.12; } normal(w, n, 0.09); return 0.4 - k; },
    /** Sizing it up: look for steep rock ahead and give the head something to look at. Called a few times a second on the ground. */
    scout(pos, yaw, dt, moving) {
      if ((scoutT -= dt) > 0) { if (api.hit) glance(dt); return; } scoutT = 0.15; const had = api.hit; api.hit = null; u.set(Math.sin(yaw), 0, Math.cos(yaw)); w.set(pos.x, pos.y + 0.75, pos.z);
      if (moving && ph.raycast(w, u, 4.2, 0.08, (s) => s.climbable && isRock(s), ray)) { normal(ray.point, n1, 0.3); if (n1.y < 0.6 && -n1.dot(u) > 0.35) { t.copy(ray.point).addScaledVector(u, 0.5); t.y += 1.1; if (dist(t) < 0.35) { api.hit = ray.s || cliff; base.copy(ray.point); if (!had) api.seen = 0; } } }
      if (api.hit) glance(dt); else if (had) { api.seen = 0; ctx.animator?.setLook?.(null); }
    },
    calm() { if (api.hit) { api.hit = null; ctx.animator?.setLook?.(null); } },
  };
  const NRM = [0, 1, 0], GA = { y: 0, n: V(), s: null }, base = V(), hold = V(), holdN = V(); let scoutT = 0;
  function glance(dt) { api.seen += dt; const k = api.seen; api.look.copy(base); api.look.y += 0.6 + 2.4 * smoothstep(0, 0.9, k) + 0.5 * Math.sin(k * 2.3); api.look.x += Math.cos(k * 1.7) * 0.5; api.look.z += Math.sin(k * 1.7) * 0.5; ctx.animator?.setLook?.(api.look); }

  // grit where the claws bite
  ctx.events.on('footstep', (e) => { if (ctx.player.mode !== 'climb' || e.surface !== 'rock') return; const p = ctx.weather?.particles; if (!p?.spawn) return; const K = p.KIND, c = ctx.controller?.climbing, n = c?.N; if (!n) return; for (let i = 0; i < (c.grip > 0.1 ? 5 : 2); i++) { const a = Math.random() - 0.5, b = Math.random() - 0.5; p.spawn(K.PUFF, e.pos.x + n.x * 0.05, e.pos.y, e.pos.z + n.z * 0.05, n.x * 0.5 + a, -0.5 - Math.random() * 0.5, n.z * 0.5 + b, 0.55, 0.03, 0.16, 0.5, 0.47, 0.42, 0.3); } });
  return api;
}
