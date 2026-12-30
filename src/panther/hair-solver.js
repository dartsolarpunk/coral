// Dynamic hair curves. The strand solver of Journey of the Skyboard (hair_strands.js in dartsolarpunk/dartmeadow-space, by DART Meadow), brought over
// for a short coat on a whole moving body. Position-based dynamics, one guide curve at a time:
//   - points 0 and 1 are pinned to the skin, so the hair always leaves it the way it was combed
//   - verlet step with damping, gravity, gusting wind and the jolts of the body, then a pull toward the groomed curve, strong at the root, soft at the tip
//   - reel-in: no segment is ever longer than maxStretch times its rest length, however fast she moves
//   - per iteration: a bending constraint (the distance to the point two up the chain) and a two-way length constraint, so a strand swings and folds as
//     one curve instead of as separate springs
//   - contacts come last: skin, capsules (limbs, trees, rocks), ground. A push never adds speed, and touching hair is slowed by friction
//   - every drawn strand is its own groomed curve plus the bend of its three nearest guides (on the GPU, fur.js)
// What differs from the Skyboard version: the frame is the skin under each root instead of one head bone, stiffness is given as a frequency (fur of
// 1 to 2 cm swings ten times faster than long hair, and looks the same at 20 and at 120 frames a second), and the skin is a plane instead of a head field.
export const PARAMS = {
  rootHz: 34, tipHz: 11,         // groom spring: how fast a strand comes back, at the root and at the tip
  damping: 0.24,                 // of critical
  bendRoot: 0.85, bendTip: 0.22, // bending constraint per iteration
  stretchBias: 0.18,             // share of a length error the inner point takes
  maxStretch: 1.12, iterations: 2, friction: 0.45,
};

/** SEG segments a strand. restH, restT: the groomed curve of a strand of length 1, height over the skin and way along the lie. */
export function createStrandSolver(SEG, restH, restT, P = PARAMS) {
  const K = SEG + 1, stiff = new Float32Array(K), damp = new Float32Array(K), bend = new Float32Array(K), free = new Float32Array(K), bendLen = new Float32Array(K), ox = new Float32Array(K * 3), T = new Float32Array(K * 3);
  for (let k = 1; k < K; k++) { const s = k / SEG, u = 1 - s; bend[k] = P.bendTip + (P.bendRoot - P.bendTip) * u * u; free[k] = 0.15 + 0.85 * s; if (k > 1) bendLen[k] = Math.hypot(restH[k] - restH[k - 2], restT[k] - restT[k - 2]); }
  let h = 0, wetNow = -1;
  /** Once per step size; wet 0..1: heavy, limp and slow (under water). */
  function setStep(dt, slow = 0) {
    if (dt === h && slow === wetNow) return; h = dt; wetNow = slow; for (let k = 1; k < K; k++) { const s = k / SEG, w = 6.2832 * (P.rootHz + (P.tipHz - P.rootHz) * Math.pow(s, 0.6)) * (1 - 0.68 * slow) * dt; stiff[k] = (w * w) / (1 + w * w); damp[k] = 1 / (1 + 2 * (P.damping + 0.5 * slow) * w); }
  }
  /**
   * One guide. q, v: points (relative to the root) and speeds, from offset r, 3 numbers a point. len: strand length. n, c: skin normal and lie.
   * ax..az: acceleration of the air, gravity and the moving skin. flat: how far wet hair lies down (1 dry). lean: Float32Array of the neighbours' bend or null.
   * touch(q, a, k): pushes point a out of whatever it touches, returns true if it did.
   */
  function solve(q, v, r, len, nx, ny, nz, cx, cy, cz, ax, ay, az, flat, lean, leanK, touch, dt) {
    const seg = len / SEG, hh = dt * dt, inv = 1 / dt, fr = 1 - P.friction; let hit = false;
    for (let k = 1, j = 3; k < K; k++, j += 3) { // 1. move, and pull toward the groom
      const a = r + j, H = restH[k] * len * flat, L = restT[k] * len, tx = nx * H + cx * L, ty = ny * H + cy * L, tz = nz * H + cz * L; T[j] = tx; T[j + 1] = ty; T[j + 2] = tz; ox[j] = q[a]; ox[j + 1] = q[a + 1]; ox[j + 2] = q[a + 2]; if (k === 1) { q[a] = tx; q[a + 1] = ty; q[a + 2] = tz; continue; }
      const d = damp[k] * dt, f = free[k] * hh; let x = q[a] + v[a] * d + ax * f, y = q[a + 1] + v[a + 1] * d + ay * f, z = q[a + 2] + v[a + 2] * d + az * f; const s = stiff[k]; let gx = tx, gy = ty, gz = tz; if (lean) { const e = leanK * k / SEG; gx += lean[j] * e; gy += lean[j + 1] * e; gz += lean[j + 2] * e; } // the coat moves in waves: a strand leans on its neighbours
      q[a] = x + (gx - x) * s; q[a + 1] = y + (gy - y) * s; q[a + 2] = z + (gz - z) * s;
    }
    const mx = seg * P.maxStretch; for (let k = 2, a = r + 6; k < K; k++, a += 3) { const dx = q[a] - q[a - 3], dy = q[a + 1] - q[a - 2], dz = q[a + 2] - q[a - 1], l2 = dx * dx + dy * dy + dz * dz; if (l2 > mx * mx) { const f = mx / Math.sqrt(l2); q[a] = q[a - 3] + dx * f; q[a + 1] = q[a - 2] + dy * f; q[a + 2] = q[a - 1] + dz * f; } } // 2. reel in
    for (let it = 0; it < P.iterations; it++) { // 3. one curve
      const wa = P.stretchBias, wb = 1 - wa;
      for (let k = 2, a = r + 6; k < K; k++, a += 3) {
        { const c = a - 6, ex = q[a] - (k === 2 ? 0 : q[c]), ey = q[a + 1] - (k === 2 ? 0 : q[c + 1]), ez = q[a + 2] - (k === 2 ? 0 : q[c + 2]), l = Math.sqrt(ex * ex + ey * ey + ez * ez) || 1e-9, e = (l - bendLen[k] * len) / l * bend[k]; if (k <= 3) { q[a] -= ex * e; q[a + 1] -= ey * e; q[a + 2] -= ez * e; } else { const g = e * 0.5; q[c] += ex * g; q[c + 1] += ey * g; q[c + 2] += ez * g; q[a] -= ex * g; q[a + 1] -= ey * g; q[a + 2] -= ez * g; } }
        const b = a - 3, dx = q[a] - q[b], dy = q[a + 1] - q[b + 1], dz = q[a + 2] - q[b + 2], l = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-9, e = (l - seg) / l;
        if (k === 2) { q[a] -= dx * e; q[a + 1] -= dy * e; q[a + 2] -= dz * e; } else { const p = wa * e, s = wb * e; q[b] += dx * p; q[b + 1] += dy * p; q[b + 2] += dz * p; q[a] -= dx * s; q[a + 1] -= dy * s; q[a + 2] -= dz * s; }
      }
    }
    for (let k = 1, j = 3; k < K; k++, j += 3) { // 4. contacts, then the new speed
      const a = r + j; let f = 1; if (k > 1) { const up = q[a] * nx + q[a + 1] * ny + q[a + 2] * nz, lo = 0.28 * restH[k] * len * flat; if (up < lo) { const e = lo - up; q[a] += nx * e; q[a + 1] += ny * e; q[a + 2] += nz * e; } } // the hairs below hold it up
      const x = q[a], y = q[a + 1], z = q[a + 2]; let px = 0, py = 0, pz = 0; if (touch && touch(q, a, k)) { px = q[a] - x; py = q[a + 1] - y; pz = q[a + 2] - z; hit = true; f = fr; }
      v[a] = (q[a] - px - ox[j]) * inv * f; v[a + 1] = (q[a + 1] - py - ox[j + 1]) * inv * f; v[a + 2] = (q[a + 2] - pz - ox[j + 2]) * inv * f;
    }
    return hit;
  }
  return { setStep, solve, target: T, params: P };
}
