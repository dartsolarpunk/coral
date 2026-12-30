// Hair physics on the CPU. Guide strands (a few hundred hairs spread over the body) are chains of 24 segments that stand on the skinned skin.
// Each one is solved as one curve (hair-solver.js, the strand solver of Journey of the Skyboard): pinned to the skin, pulled toward its groom, bending
// and never stretching. This file feeds it: gravity, wind, air drag, water, the jolts of the body and its neighbours. Strands also hit things: the panther's own body as capsules, the ground, trees,
// limbs, rocks, crates, logs and coconuts. What touches the coat right now is collected once a frame in `contacts`; fur.js hands the same list
// to the vertex shader, so the hairs between the guides are pushed aside just as exactly.
import * as THREE from 'three';
import { BONES, BONE_INDEX } from './skeleton.js';
import { clamp } from '../core/util.js';
import { createStrandSolver } from './hair-solver.js';
import { dryRate, sunOn } from './shake-off.js';

export const SEG = 24;
/** Groomed curve of a hair of length 1: height above the skin and distance along the lie at each segment end. Rises at 50 degrees, ends at 10. */
export const REST_H = new Float32Array(SEG + 1), REST_T = new Float32Array(SEG + 1);
for (let k = 1; k <= SEG; k++) { const s = (k - 0.5) / SEG, a = 0.88 - 0.7 * Math.pow(s, 0.55); REST_H[k] = REST_H[k - 1] + Math.sin(a) / SEG; REST_T[k] = REST_T[k - 1] + Math.cos(a) / SEG; }

/** The same hair standing up: 80 degrees at the root, 55 at the tip. */
const UP_H = new Float32Array(SEG + 1), UP_T = new Float32Array(SEG + 1); for (let k = 1; k <= SEG; k++) { const a = 1.4 - 0.45 * (k - 0.5) / SEG; UP_H[k] = UP_H[k - 1] + Math.sin(a) / SEG; UP_T[k] = UP_T[k - 1] + Math.cos(a) / SEG; }

/** Body parts as bits, so hair knows which other parts can touch it. */
export const PART = { foreL: 1, foreR: 2, hindL: 4, hindR: 8, tail: 16, trunk: 32, head: 64, armL: 128, armR: 256, thighL: 512, thighR: 1024, rump: 2048, neck: 4096 };
const P = PART, ALL = 8191, SHIN = P.foreL | P.foreR | P.hindL | P.hindR;
export function partOf(i) {
  const n = BONES[i][0], s = /R$/.test(n) ? 'R' : 'L'; if (/^tail/.test(n)) return +n.slice(4) < 3 ? P.rump : P.tail; if (/^(scapula|humerus)/.test(n)) return P['arm' + s]; if (/^(radius|carpus|hand|f\d|dew)/.test(n)) return P['fore' + s];
  if (/^femur/.test(n)) return P['thigh' + s]; if (/^(tibia|tarsus|foot|h\d)/.test(n)) return P['hind' + s]; if (/^neck/.test(n)) return P.neck; if (/^(head|jaw|ear|eye|lid|brow|lip|tongue)/.test(n)) return P.head; return P.trunk;
}
/** Which parts' hair gives way to a capsule of this part. Parts that grow into each other never do. */
const YIELDS = { [P.foreL]: ALL & ~(P.foreL | P.armL), [P.foreR]: ALL & ~(P.foreR | P.armR), [P.hindL]: ALL & ~(P.hindL | P.thighL), [P.hindR]: ALL & ~(P.hindR | P.thighR), [P.armL]: P.foreR | P.armR | P.head, [P.armR]: P.foreL | P.armL | P.head, [P.thighL]: P.thighR | P.hindR | P.tail | P.foreL | P.foreR, [P.thighR]: P.thighL | P.hindL | P.tail | P.foreL | P.foreR, [P.tail]: ALL & ~(P.tail | P.rump), [P.rump]: 0, [P.trunk]: SHIN | P.tail, [P.head]: SHIN | P.armL | P.armR | P.tail, [P.neck]: SHIN | P.tail };

const MAXC = 16, WISP = 24;
const V = () => new THREE.Vector3();

/** Distance between segments ab and cd (squared parameters clamped), good enough for a gap test. */
function segGap(a, b, c, d) {
  const ux = b.x - a.x, uy = b.y - a.y, uz = b.z - a.z, vx = d.x - c.x, vy = d.y - c.y, vz = d.z - c.z, wx = a.x - c.x, wy = a.y - c.y, wz = a.z - c.z, A = ux * ux + uy * uy + uz * uz, B = ux * vx + uy * vy + uz * vz, C = vx * vx + vy * vy + vz * vz, D = ux * wx + uy * wy + uz * wz, E = vx * wx + vy * wy + vz * wz, den = A * C - B * B;
  let s = den > 1e-9 ? clamp((B * E - C * D) / den) : 0, t = clamp((B * s + E) / (C || 1e-9)); s = clamp((B * t - D) / (A || 1e-9)); return Math.hypot(wx + ux * s - vx * t, wy + uy * s - vy * t, wz + uz * s - vz * t);
}

export function createSim(ctx, { group, skeleton, bones, skin }) {
  // ---- the panther as capsules, radii measured on the drawn skin
  const CAPS = [], cap = (a, b) => CAPS.push({ a: bones[a], b: bones[b], r: 0.03, r2: 0.03, part: partOf(BONE_INDEX[a]), ia: BONE_INDEX[a], ib: BONE_INDEX[b], A: V(), B: V(), name: a });
  cap('hips', 'spine3'); cap('spine3', 'chest'); cap('neck1', 'neck3'); cap('head', 'jaw'); for (const s of ['L', 'R']) { cap('humerus' + s, 'radius' + s); cap('radius' + s, 'carpus' + s); cap('carpus' + s, 'handToe' + s); cap('femur' + s, 'tibia' + s); cap('tibia' + s, 'tarsus' + s); cap('tarsus' + s, 'footToe' + s); } for (let i = 3; i < 11; i += 2) cap('tail' + i, 'tail' + (i + 2));
  { const pos = skin.attributes.position, si = skin.attributes.skinIndex, sw = skin.attributes.skinWeight, p = V(), u = V(), w = V(); for (const c of CAPS) { const A = BONES[c.ia], B = BONES[c.ib], near = [], far = []; u.set(B[2] - A[2], B[3] - A[3], B[4] - A[4]); const L2 = u.lengthSq(), own = new Set([c.ia]); if (/^(hips|spine|neck|tail)/.test(c.name)) for (let k = c.ia; k < c.ib; k++) own.add(k); if (c.name === 'head') own.add(BONE_INDEX.jaw);
    for (let i = 0; i < pos.count; i++) { let m = -1, b = 0; for (let k = 0; k < 4; k++) { const q = sw.getComponent(i, k); if (q > m) { m = q; b = si.getComponent(i, k); } } if (!own.has(b)) continue; w.fromBufferAttribute(pos, i); w.x -= A[2]; w.y -= A[3]; w.z -= A[4]; const h = w.dot(u) / L2; if (h < -0.05 || h > 1.05) continue; (h < 0.5 ? near : far).push(p.copy(w).addScaledVector(u, -h).length()); }
    const q = (l, d) => (l.length < 4 ? d : l.sort((x, y) => x - y)[Math.floor(l.length * 0.45)]); c.r = q(near, 0.03); c.r2 = q(far, c.r); } }

  // ---- contacts: capsules and spheres in world space, nearest first. mask = which parts of the coat feel it
  const contacts = Array.from({ length: MAXC }, () => ({ A: V(), B: V(), r: 0, r2: 0, mask: 0, gap: 0, tag: '' })); let nc = 0; const REACH = 0.028, tmp = V(), nrm = V(), pt = V(), qb = new THREE.Quaternion();
  const slot = (gap) => { if (nc < MAXC) return contacts[nc++]; let w = 0; for (let i = 1; i < MAXC; i++) if (contacts[i].gap > contacts[w].gap) w = i; return contacts[w].gap > gap ? contacts[w] : null; };
  const ball = (p, d, n, R, tag, gap) => { const c = slot(gap); if (!c) return; c.A.copy(p).addScaledVector(n, -d - R); c.B.copy(c.A); c.r = c.r2 = R; c.mask = ALL; c.gap = gap; c.tag = tag; };
  function bodyDistance(b, p) { let best = 1e9; for (let i = 0; i < b.shapes.length; i++) { const s = b.shapes[i], o = b.shapeOffsets[i]; qb.copy(b.quaternion); tmp.set(o.x, o.y, o.z).applyQuaternion(qb).add(b.position); if (s.halfExtents) { qb.invert(); const l = tmp.subVectors(p, tmp).applyQuaternion(qb), h = s.halfExtents, x = Math.abs(l.x) - h.x, y = Math.abs(l.y) - h.y, z = Math.abs(l.z) - h.z, d = Math.hypot(Math.max(x, 0), Math.max(y, 0), Math.max(z, 0)) + Math.min(Math.max(x, y, z), 0); if (d < best) { best = d; if (x > y && x > z) nrm.set(Math.sign(l.x), 0, 0); else if (y > z) nrm.set(0, Math.sign(l.y), 0); else nrm.set(0, 0, Math.sign(l.z)); nrm.applyQuaternion(qb.invert()); } } else if (s.radius) { const d = p.distanceTo(tmp) - s.radius; if (d < best) { best = d; nrm.subVectors(p, tmp).normalize(); } } } return best; }
  /** Is this body close to any hair root? First roughly against the limbs, then against the roots themselves. */
  function near0(s, b, tag) {
    const ph = ctx.physics, D = b ? (p) => bodyDistance(b, p) : (p) => ph.sdf(s, p); let ok = false; for (const c of CAPS) { for (let t = 0; t <= 1 && !ok; t += 0.25) ok = D(pt.lerpVectors(c.A, c.B, t)) < Math.max(c.r, c.r2) + 0.14; if (ok) break; } if (!ok) return;
    let best = 0.05, g = -1; const w = S.w; for (let i = 0; i < S.n; i++) { const d = D(pt.set(w[i * 3], w[i * 3 + 1], w[i * 3 + 2])); if (d < best) { best = d; g = i; } } if (g < 0) return; pt.set(w[g * 3], w[g * 3 + 1], w[g * 3 + 2]);
    if (b) { const d = bodyDistance(b, pt); ball(pt, d, nrm, b.shapes[0].radius || 20, tag, best); } else if (s.type === 'capsule' || s.type === 'sphere') { const k = slot(best); if (k) { k.A.copy(s.a || s.c); k.B.copy(s.b || s.c); k.r = s.r; k.r2 = s.r2 ?? s.r; k.mask = ALL; k.gap = best; k.tag = tag; } } else { ph.sdfNormal(s, pt, nrm); ball(pt, best, nrm, s.type === 'box' ? 20 : s.radii ? (s.radii.x + s.radii.y + s.radii.z) / 3 : 4, tag, best); } // any other shape: a big ball that touches it at the nearest root
  }
  function gather() {
    const pl = ctx.player.pos, ph = ctx.physics; nc = 0; for (const c of CAPS) { c.A.setFromMatrixPosition(c.a.matrixWorld); c.B.setFromMatrixPosition(c.b.matrixWorld); }
    for (const c of CAPS) { const y = YIELDS[c.part]; if (!y) continue; let mask = 0, gap = 1; for (const o of CAPS) { if (!(y & o.part) || mask & o.part) continue; const g = segGap(c.A, c.B, o.A, o.B) - Math.max(c.r, c.r2) - Math.max(o.r, o.r2); if (g < REACH) { mask |= o.part; gap = Math.min(gap, g); } } if (mask) { if (mask & (P.foreL | P.foreR | P.armL | P.armR)) mask |= P.trunk & y; const s = slot(gap); if (s) { s.A.copy(c.A); s.B.copy(c.B); s.r = c.r; s.r2 = c.r2; s.mask = mask; s.gap = gap; s.tag = 'self:' + c.name; } } }
    // the ground is a huge ball under the cat, tilted like the slope
    const yaw = ctx.player.yaw || 0, fx = Math.sin(yaw) * 0.4, fz = Math.cos(yaw) * 0.4, G = (x, z) => ph.groundY(pl.x + x, pl.z + z), a = G(fx, fz), b = G(-fx, -fz), c = G(fz * 0.35, -fx * 0.35), d = G(-fz * 0.35, fx * 0.35), gy = (a + b + c + d) / 4; if (pl.y - gy < 0.6) { nrm.set(-fx * (a - b) * 3.125 - fz * (c - d) * 8.93, 1, -fz * (a - b) * 3.125 + fx * (c - d) * 8.93).normalize(); ball(pt.set(pl.x, gy, pl.z), 0, nrm, 40, 'ground', -0.05); }
    if (S && !S.fresh) { for (const s of ph.near(pl.x, pl.z)) { if (!s.enabled || s.bb.distanceToPoint(pl) > 1.7) continue; near0(s, null, (s.dyn ? 'loose:' : 'static:') + (s.tag || s.type)); } for (const b of ph.dynamics) if (!b.proxy && Math.hypot(b.position.x - pl.x, b.position.y - pl.y, b.position.z - pl.z) < 1.9) near0(null, b, 'loose:' + (b.tag || 'body')); }
    for (let i = 1; i < nc; i++) for (let j = i; j > 0 && contacts[j].gap < contacts[j - 1].gap; j--) { const t = contacts[j]; contacts[j] = contacts[j - 1]; contacts[j - 1] = t; } // nearest first
  }

  // ---- strands
  let S = null, out = null, half = 0; const row = (SEG + 1) * 3, wind = V(), prev = [0, 0], air = createStrandSolver(SEG, REST_H, REST_T), wetS = createStrandSolver(SEG, REST_H, REST_T), lean = new Float32Array(row), qi = new THREE.Quaternion(), m3 = new THREE.Matrix3(), m4 = new THREE.Matrix4();
  const stats = { touching: 0, bend: 0, height: 1, contacts: 0, wet: 0, air: 0 }; let flow = 0;
  function setStrands(g, data) { // g: {n, L, rp, rn, rc, bi, bw, nb, part}
    const n = g.n; S = { ...g, q: new Float32Array(n * row), u: new Float32Array(n * row), d: new Float32Array(n * row), w: new Float32Array(n * 3), v: new Float32Array(n * 3), a: new Float32Array(n * 3), wn: new Float32Array(n * 3), wc: new Float32Array(n * 3), wet: new Float32Array(n), seed: new Float32Array(n), hit: new Uint8Array(n), fresh: 2 }; for (let i = 0; i < n; i++) S.seed[i] = (i * 0.618034 % 1) * 100; out = data; return S;
  }
  /** One point of a strand against what is near its root: up to three capsules, then the ground right under it. */
  const tc = [-1, -1, -1]; let tx0 = 0, ty0 = 0, tz0 = 0, tgd = 1, tgx = 0, tgz = 0;
  function touch(q, a) {
    let x = q[a], y = q[a + 1], z = q[a + 2], hit = false;
    for (let e = 0; e < 3; e++) { const c = tc[e]; if (c < 0) break; const o = contacts[c], A = o.A, B = o.B, ux = B.x - A.x, uy = B.y - A.y, uz = B.z - A.z, X = tx0 - A.x, Y = ty0 - A.y, Z = tz0 - A.z, l2 = ux * ux + uy * uy + uz * uz, X1 = X + x, Y1 = Y + y, Z1 = Z + z, h = l2 > 1e-9 ? clamp((X1 * ux + Y1 * uy + Z1 * uz) / l2) : 0, dx = X1 - ux * h, dy = Y1 - uy * h, dz = Z1 - uz * h, D = Math.sqrt(dx * dx + dy * dy + dz * dz), R = o.r + (o.r2 - o.r) * h; if (D >= R) continue; const h0 = l2 > 1e-9 ? clamp((X * ux + Y * uy + Z * uz) / l2) : 0, r0 = Math.sqrt((X - ux * h0) ** 2 + (Y - uy * h0) ** 2 + (Z - uz * h0) ** 2) - o.r - (o.r2 - o.r) * h0, push = (Math.min(r0, 0) - (D - R)) / D; if (push > 0) { x += dx * push; y += dy * push; z += dz * push; hit = true; } }
    if (tgd < 1 && y < tgd + (x * tgx + z * tgz)) { y = tgd + (x * tgx + z * tgz); hit = true; }
    if (hit) { q[a] = x; q[a + 1] = y; q[a + 2] = z; } return hit;
  }
  function step(dt0, opt) {
    const { n, q, u, d, w, v, a: acc, wn, wc, L, wet, seed, nb } = S, M = skeleton.boneMatrices, fresh = S.fresh > 0;
    // fast frames, and a cat too far off to see single hairs: half of the strands each frame, each half with twice the time step
    const two = (dt0 < 1 / 45 || opt.lite && dt0 < 1 / 28) && !fresh, g0 = two ? half : 0, gs = two ? 2 : 1; half ^= 1; prev[0] += dt0; prev[1] += dt0; const dt = clamp(two ? prev[g0] : Math.max(prev[0], prev[1]), 1 / 240, 1 / 14), inv = 1 / dt; if (two) prev[g0] = 0; else prev[0] = prev[1] = 0;
    for (let g = g0; g < n; g += gs) { // roots follow the skin
      let x = 0, y = 0, z = 0, a = 0, b = 0, c = 0, e = 0, f = 0, h = 0; const i = g * 3, X = S.rp[i], Y = S.rp[i + 1], Z = S.rp[i + 2], A = S.rn[i], B = S.rn[i + 1], C = S.rn[i + 2], D = S.rc[i], E = S.rc[i + 1], F = S.rc[i + 2];
      for (let k = 0; k < 4; k++) { const W = S.bw[g * 4 + k]; if (W < 0.004) continue; const m = S.bi[g * 4 + k] * 16, m0 = M[m] * W, m1 = M[m + 1] * W, m2 = M[m + 2] * W, m4 = M[m + 4] * W, m5 = M[m + 5] * W, m6 = M[m + 6] * W, m8 = M[m + 8] * W, m9 = M[m + 9] * W, m10 = M[m + 10] * W; x += m0 * X + m4 * Y + m8 * Z + M[m + 12] * W; y += m1 * X + m5 * Y + m9 * Z + M[m + 13] * W; z += m2 * X + m6 * Y + m10 * Z + M[m + 14] * W; a += m0 * A + m4 * B + m8 * C; b += m1 * A + m5 * B + m9 * C; c += m2 * A + m6 * B + m10 * C; e += m0 * D + m4 * E + m8 * F; f += m1 * D + m5 * E + m9 * F; h += m2 * D + m6 * E + m10 * F; }
      const nl = 1 / (Math.sqrt(a * a + b * b + c * c) || 1), tl = 1 / (Math.sqrt(e * e + f * f + h * h) || 1); wn[i] = a * nl; wn[i + 1] = b * nl; wn[i + 2] = c * nl; wc[i] = e * tl; wc[i + 1] = f * tl; wc[i + 2] = h * tl;
      const vx = (x - w[i]) * inv, vy = (y - w[i + 1]) * inv, vz = (z - w[i + 2]) * inv, jump = fresh || vx * vx + vy * vy + vz * vz > 1600; // a teleport is not a push
      if (jump) { v[i] = v[i + 1] = v[i + 2] = acc[i] = acc[i + 1] = acc[i + 2] = 0; } else { acc[i] = clamp((vx - v[i]) * inv, -150, 150); acc[i + 1] = clamp((vy - v[i + 1]) * inv, -150, 150); acc[i + 2] = clamp((vz - v[i + 2]) * inv, -150, 150); v[i] = vx; v[i + 1] = vy; v[i + 2] = vz; } w[i] = x; w[i + 1] = y; w[i + 2] = z;
    }
    const pl = ctx.player, t = ctx.time.t, water = ctx.water && pl.pos.y < 6 ? ctx.water.heightAt(pl.pos.x, pl.pos.z) : -1e9, floor = ctx.layout.height(pl.pos.x, pl.pos.z), rain = (ctx.env.wet || 0) * 0.75; ctx.env.windAt(pl.pos.x, pl.pos.z, wind);
    air.setStep(dt); wetS.setStep(dt, 1); // the same hair in air and under water
    group.getWorldQuaternion(qi).invert(); const E = m3.setFromMatrix4(m4.makeRotationFromQuaternion(qi)).elements, e0 = E[0], e1 = E[1], e2 = E[2], e3 = E[3], e4 = E[4], e5 = E[5], e6 = E[6], e7 = E[7], e8 = E[8], cf = opt.coupling ?? 1; const N0 = ctx.layout.normal(pl.pos.x, pl.pos.z, 0.5), gx = -N0[0] / N0[1], gz = -N0[2] / N0[1];
    const rub = opt.grass ? clamp(pl.speed / 4) * 55 : 0, stand = opt.stand || 0;
    // the air over her, in her own space: waves of it run along her from where it comes, faster the harder it blows
    const px = pl.vel?.x || 0, pz = pl.vel?.z || 0, Ax = wind.x - px, Az = wind.z - pz, ux = e0 * Ax + e6 * Az, uy = e1 * Ax + e7 * Az, uz = e2 * Ax + e8 * Az, ul = Math.hypot(ux, uy, uz) || 1e-3, dx = ux / ul, dy = uy / ul, dz = uz / ul; const dryK = opt.shaking ? 0.62 : dryRate(ul, 0), sunK = opt.shaking ? 0 : sunOn(ctx), sd0 = ctx.env.sunDir; flow += dt0 * (0.9 + 0.24 * Math.min(ul, 9)) * 6.2832; stats.air += (Math.min(1, ul / 8) - stats.air) * Math.min(1, dt0 * 4);
    let touching = 0, bend = 0, hs = 0, wets = 0;
    for (let g = g0; g < n; g += gs) {
      const i = g * 3, r = g * row, len = L[g], seg = len / SEG, nx = wn[i], ny = wn[i + 1], nz = wn[i + 2], cx = wc[i], cy = wc[i + 1], cz = wc[i + 2], sub = water > w[i + 1] && water > floor + 0.05, sd = seed[g];
      let wt = wet[g]; wt = sub ? Math.min(1, wt + dt * 3) : wt < rain * (0.6 + 0.4 * ny) ? wt + dt * 0.12 : Math.max(0, wt - dt * (dryK + 0.03 * sunK * Math.max(0, nx * sd0.x + ny * sd0.y + nz * sd0.z) + (opt.shaking ? 0 : 0.00015 * (Math.abs(acc[i]) + Math.abs(acc[i + 1]) + Math.abs(acc[i + 2])))) * (0.4 + wt)); wet[g] = wt; wets += wt;
      let ax = (sub ? 0.5 * Math.sin(t * 1.7 + w[i] * 5 + sd * 0.1) : wind.x) - v[i], ay = (sub ? 0.4 * Math.cos(t * 1.3 + w[i + 2] * 6) : 0) - v[i + 1], az = (sub ? 0.5 * Math.sin(t * 1.9 + w[i + 2] * 5) : wind.z) - v[i + 2];
      const sp = Math.sqrt(ax * ax + ay * ay + az * az), kd = sub ? 5 : (3.3 + 7 / (1 + sp)) * (1 - 0.7 * wt); let gu = 1, cr = 0, li = 0;
      if (!sub) { const X = S.rp[i], Y = S.rp[i + 1], Z = S.rp[i + 2], along = X * dx + Y * dy + Z * dz, over = X * dz - Z * dx + Y * 1.3, a = along * 19 - flow + 1.6 * Math.sin(over * 11 + flow * 0.31), b = along * 37 - flow * 1.7 + over * 23 + sd * 0.012; const s1 = Math.sin(a), s2 = Math.sin(b); gu = 1 + 0.5 * s1 + 0.25 * s2; cr = 1.25 * Math.sin(a * 0.5 + over * 17 + 1.1) + 0.7 * Math.cos(b); li = Math.max(0, 1.0 * s1 + 0.75 * s2 - 0.2); } // gusts, side eddies that part the hair, and suction that lifts it
      { const f = sp * kd / (sp || 1), X = (ay * nz - az * ny) * cr, Y = (az * nx - ax * nz) * cr, Z = (ax * ny - ay * nx) * cr, l = sp * li; ax = (ax * gu + X + nx * l) * f; ay = (ay * gu + Y + ny * l) * f; az = (az * gu + Z + nz * l) * f; }
      ax = ax - acc[i] * (sub ? 0.25 : 0.62); ay = ay - acc[i + 1] * (sub ? 0.25 : 0.62) + (sub ? 3 : -9.81 * (0.5 + 2.1 * wt)); az = az - acc[i + 2] * (sub ? 0.25 : 0.62);
      if (rub && w[i + 1] - floor < 0.42) { const f = rub * (0.35 + 0.65 * Math.sin(t * 31 + sd * 7) * Math.sin(t * 13 + sd)) * clamp((0.42 - w[i + 1] + floor) * 5); ax -= v[i] / (sp + 0.1) * f; az -= v[i + 2] / (sp + 0.1) * f; ay += f * 0.35; } // blades drag through the legs and belly
      if (stand > 0) { const f = 26 * stand; ax += nx * f; ay += ny * f; az += nz * f; } { const f = 1 / (1 + Math.sqrt(ax * ax + ay * ay + az * az) / 75); ax *= f; ay *= f; az *= f; }
      const Hw = 1 - 0.5 * wt;
      // what is close enough to this root
      let m0 = -1, m1 = -1, m2 = -1; if (!fresh && !api.off) for (let c = 0; c < nc; c++) { const o = contacts[c]; if (!(o.mask & S.part[g]) || o.tag === 'ground') continue; const A = o.A, B = o.B, ux = B.x - A.x, uy = B.y - A.y, uz = B.z - A.z, X = w[i] - A.x, Y = w[i + 1] - A.y, Z = w[i + 2] - A.z, l2 = ux * ux + uy * uy + uz * uz, h = l2 > 1e-9 ? clamp((X * ux + Y * uy + Z * uz) / l2) : 0, dx = X - ux * h, dy = Y - uy * h, dz = Z - uz * h; if (Math.sqrt(dx * dx + dy * dy + dz * dz) - o.r - (o.r2 - o.r) * h < len * 1.15) { if (m0 < 0) m0 = c; else if (m1 < 0) m1 = c; else if (m2 < 0) m2 = c; } }
      let gd = 1; if (w[i + 1] - floor < 0.6 && !api.off) { const h = ctx.physics.groundY(w[i], w[i + 2]) - w[i + 1]; if (h > -len * 1.2) gd = Math.min(h, 0); }
      let gp = ((g + 1) * (SEG + 1) + 1) * 4; const Lg = 1 / len, q4 = len * 0.25, n0 = nb[g * 4] * row, n1 = nb[g * 4 + 1] * row, n2 = nb[g * 4 + 2] * row, n3 = nb[g * 4 + 3] * row, so = sub ? wetS : air;
      if (fresh) { for (let k = 1, a = r + 3; k <= SEG; k++, a += 3, gp += 4) { const Rh = REST_H[k] * len * Hw, Rt = REST_T[k] * len; q[a] = nx * Rh + cx * Rt; q[a + 1] = ny * Rh + cy * Rt; q[a + 2] = nz * Rh + cz * Rt; u[a] = u[a + 1] = u[a + 2] = d[a] = d[a + 1] = d[a + 2] = out[gp] = out[gp + 1] = out[gp + 2] = 0; out[gp + 3] = wt; } S.hit[g] = 0; hs += 1; continue; }
      for (let k = 1, j = 3; k <= SEG; k++, j += 3) { const e = 0.5 * cf * k / SEG * q4, H = stand * len * (UP_H[k] - REST_H[k] * Hw), L = stand * len * (UP_T[k] - REST_T[k]); lean[j] = (d[n0 + j] + d[n1 + j] + d[n2 + j] + d[n3 + j]) * e + nx * H + cx * L; lean[j + 1] = (d[n0 + j + 1] + d[n1 + j + 1] + d[n2 + j + 1] + d[n3 + j + 1]) * e + ny * H + cy * L; lean[j + 2] = (d[n0 + j + 2] + d[n1 + j + 2] + d[n2 + j + 2] + d[n3 + j + 2]) * e + nz * H + cz * L; } // the coat moves in waves: a strand leans on its neighbours
      tc[0] = m0; tc[1] = m1; tc[2] = m2; tx0 = w[i]; ty0 = w[i + 1]; tz0 = w[i + 2]; tgd = gd; tgx = gx; tgz = gz;
      const hit = so.solve(q, u, r, len, nx, ny, nz, cx, cy, cz, ax, ay, az, Hw, cf || stand ? lean : null, m0 >= 0 || gd < 1 ? touch : null, dt) ? 1 : 0, T = so.target;
      for (let j = 3; j < row; j += 3, gp += 4) { const a = r + j, X = d[a] = (q[a] - T[j]) * Lg, Y = d[a + 1] = (q[a + 1] - T[j + 1]) * Lg, Z = d[a + 2] = (q[a + 2] - T[j + 2]) * Lg; out[gp] = e0 * X + e3 * Y + e6 * Z; out[gp + 1] = e1 * X + e4 * Y + e7 * Z; out[gp + 2] = e2 * X + e5 * Y + e8 * Z; out[gp + 3] = wt; } // the bend goes to the GPU per metre of hair, in the panther's own space
      const te = r + SEG * 3, bx = q[te], by = q[te + 1], bz = q[te + 2];
      S.hit[g] = hit; touching += hit; { const a = r + SEG * 3; bend += Math.abs(d[a]) + Math.abs(d[a + 1]) + Math.abs(d[a + 2]); hs += (bx * nx + by * ny + bz * nz) / (REST_H[SEG] * len); }
    }
    const c = n / gs; if (!Number.isFinite(bend + hs + wets)) { S.fresh = 2; S.wet.fill(0); q.fill(0); u.fill(0); d.fill(0); stats.bend = 0; stats.height = 1; stats.wet = 0; return; } /* one broken number spreads from hair to hair and never leaves: comb the whole coat anew */ stats.touching = touching * gs; stats.bend += (bend / c - stats.bend) * 0.2; stats.height += (hs / c - stats.height) * 0.2; stats.wet = wets / c; stats.contacts = nc; if (S.fresh) S.fresh--;
  }
  const api = { off: false, get selfCaps() { return contacts.filter((c, i) => i < nc && c.tag.startsWith('self')); }, gather, step, setStrands, contacts, get contactCount() { return nc; }, get strands() { return S; }, stats, caps: CAPS, wake() { if (S) S.fresh = 2; prev[0] = prev[1] = 0; } }; return api;
}
