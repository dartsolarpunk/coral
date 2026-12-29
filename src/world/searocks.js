// Sea stacks and the arch: solid rock you can swim to, climb and stand on. One signed-distance field per rock is the single source of
// truth. The meshes are pulled onto that field, so what you see and what the paws touch are the same surface, above and below the water.
//   stack: a side (radius over angle and height, may undercut a little) smoothly joined to a top (height over x,z)
//   arch:  a bent tube (radius over arc and angle around it) whose legs run straight down into the sea floor
import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { SEA_STACKS, SEA_ARCH } from './layout.js';
import { noise3, fbm3, smoothstep, clamp, lerp } from '../core/util.js';

const TAU = Math.PI * 2, FLOOR = -18, LEAN = 0.26; // LEAN: most an upper layer may stick out over the one below, metres per metre. Keeps every wall climbable
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
/** Strata ledges, flutes and weathering, in metres outward. (x,y,z) = point relative to the rock's own axis, y = height above the sea. */
function weather(x, y, z, seed, amp) {
  const yy = y * 0.42 + 0.9 * noise3(x * 0.07, y * 0.05, z * 0.07 + seed, 9), k = Math.floor(yy), f = yy - k, led = lerp(noise3(k * 3.1, seed, 0.5, 4), noise3((k + 1) * 3.1, seed, 0.5, 4), smoothstep(0.62, 1, f)), flute = 1 - Math.abs(noise3(x * 0.22, y * 0.035, z * 0.22 + seed, 6)) * 2;
  return amp * (0.55 * led + 0.5 * flute + 0.8 * fbm3(x * 0.13 + seed, y * 0.13, z * 0.13, 4, 7)) + 0.3 * (0.6 - 2 * Math.abs(noise3(x * 0.42 + seed, y * 0.5, z * 0.42, 15))) + 0.15 * fbm3(x * 1.1 + seed, y * 1.6, z * 1.1, 2, 16) - Math.min(amp * 0.4, 0.45) * Math.exp(-((y - 0.3) ** 2) / 1.6);
}
/** Bilinear table, periodic in u. at(u,v) fills v0 (value), du, dv (slopes per cell). */
class Table {
  constructor(nu, nv) { this.nu = nu; this.nv = nv; this.a = new Float32Array(nu * nv); this.v = this.du = this.dv = 0; }
  at(u, v) { const { nu, nv, a } = this; v = v < 0 ? 0 : v > nv - 1.001 ? nv - 1.001 : v; const j = v | 0, y = v - j; let i = Math.floor(u); const x = u - i; i = ((i % nu) + nu) % nu; const i1 = i + 1 === nu ? 0 : i + 1, p = a[j * nu + i], q = a[j * nu + i1], r = a[(j + 1) * nu + i], s = a[(j + 1) * nu + i1], t = p + (q - p) * x, b = r + (s - r) * x; this.v = t + (b - t) * y; this.dv = b - t; this.du = (q - p) * (1 - y) + (s - r) * y; }
}
const smax = (a, b, k) => { const h = Math.max(k - Math.abs(a - b), 0) / k; return Math.max(a, b) + h * h * k * 0.25; };

export function stackField(cx, cz, r, h, seed) {
  const DY = 0.32, nu = Math.round(clamp((TAU * r) / 0.36, 64, 200)), nv = Math.ceil((h + 3 - FLOOR) / DY) + 1, S = new Table(nu, nv), amp = Math.min(r * 0.26, 2.2), hy = (h + 8) / 2, my = (h - 8) / 2;
  for (let j = 0; j < nv; j++) { const y = FLOOR + j * DY, t = clamp((y - my) / hy, -1, 1), base = r * lerp(1.22, 0.74, smoothstep(-1, 1, t)) * (1 + 0.16 * smoothstep(-7, FLOOR, y)); for (let i = 0; i < nu; i++) { const a = (i / nu) * TAU, x = Math.cos(a) * base, z = Math.sin(a) * base; S.a[j * nu + i] = Math.max(r * 0.35, base + weather(x, y, z, seed, amp)); } }
  for (let j = nv - 2; j >= 0; j--) for (let i = 0; i < nu; i++) S.a[j * nu + i] = Math.max(S.a[j * nu + i], S.a[(j + 1) * nu + i] - LEAN * DY);
  // the top: a worn table with a gentle dome and shallow hollows
  const NT = 49, TW = r * 2.9, T = new Table(NT, NT); for (let j = 0; j < NT; j++) for (let i = 0; i < NT; i++) { const x = (i / (NT - 1) - 0.5) * TW, z = (j / (NT - 1) - 0.5) * TW, q = Math.hypot(x, z) / r; T.a[j * NT + i] = h - 0.1 * r * smoothstep(0, 0.9, q) + 0.055 * r * fbm3(x * 0.35 + seed, 2.5, z * 0.35, 3, 17) + 0.1 * fbm3(x * 1.3 + seed, 7, z * 1.3, 2, 18); }
  const ku = nu / TAU, kt = (NT - 1) / TW, round = Math.min(1.5, r * 0.18);
  const dist = (p) => {
    const x = p.x - cx, z = p.z - cz, q = Math.hypot(x, z) + 1e-6; S.at(Math.atan2(z, x) * ku, (p.y - FLOOR) / DY); const gu = (S.du * ku) / Math.max(q, r * 0.4), gv = S.dv / DY, side = (q - S.v) / Math.sqrt(1 + gu * gu + gv * gv);
    if (p.y < h - 6) return side; T.at(clamp((x / TW + 0.5) * (NT - 1), 0, NT - 1.01), clamp((z / TW + 0.5) * (NT - 1), 0, NT - 1.01)); const ax = T.du * kt, az = T.dv * kt; return smax(side, (p.y - T.v) / Math.sqrt(1 + ax * ax + az * az), round);
  };
  let R = 0; for (const v of S.a) R = Math.max(R, v);
  return { dist, c: V(cx, 0, cz), box: new THREE.Box3(V(cx - R, FLOOR, cz - R), V(cx + R, h + 1.2, cz + R)), r, h, amp, R,
    /** Starting points for the mesh: a rounded column. (X,Y,Z) on the unit sphere. */
    seat(X, Y, Z, o, axis) { const l = Math.hypot(X, Z) + 1e-6, sq = Math.pow(l, 0.3), t = smoothstep(-1, 1, Y); o.set(cx + (X / l) * sq * r * lerp(1.3, 0.8, t), lerp(FLOOR, h, 0.5 + 0.5 * Y), cz + (Z / l) * sq * r * lerp(1.3, 0.8, t)); axis.set(cx, Math.min(o.y, h - r * 0.55), cz); return o; } };
}

export function archField({ x: cx, z: cz, yaw, seed, half: A, rise: B, drop, tube }) {
  const c = Math.cos(yaw), s = Math.sin(yaw), NA = 150, NP = 72, S = new Table(NP, NA), W = (t) => 1.5 * Math.sin((t / Math.PI) * 13), LEG = -FLOOR - drop, legS = LEG / 13, a0 = -legS, a1 = Math.PI + legS; // t in [a0,a1]: legs below 0 and above PI are straight, 13 m per unit
  const C = V(), N = V(); // centre and outward direction at t, in the arch's own frame (u along the span, y up, v across)
  const centre = (t) => { if (t < 0) { C.set(-A, -drop + t * 13, 0); N.set(-1, 0, 0); } else if (t > Math.PI) { C.set(A, -drop - (t - Math.PI) * 13, 0); N.set(1, 0, 0); } else { const k = Math.cos(t), q = Math.sin(t); C.set(-k * A, q * B - drop, 0); N.set(-k * B, q * A, 0).normalize(); } C.z = W(clamp(t, 0, Math.PI)); };
  const tOf = (u, y) => { if (y < -drop) return u < 0 ? (y + drop) / 13 : Math.PI - (y + drop) / 13; let t = Math.atan2((y + drop) / B, -u / A); for (let i = 0; i < 3; i++) { const k = Math.cos(t), q = Math.sin(t), ex = -k * A - u, ey = q * B - drop - y, dx = q * A, dy = k * B, f = ex * dx + ey * dy, g = dx * dx + dy * dy + ex * k * A - ey * q * B; if (g > 1) t = clamp(t - f / g, 0, Math.PI); } return t; };
  for (let j = 0; j < NA; j++) { const t = lerp(a0, a1, j / (NA - 1)); centre(t); for (let i = 0; i < NP; i++) { const f = (i / NP) * TAU, cu = Math.cos(f) * tube, cv = Math.sin(f) * tube, x = C.x + N.x * cu, y = C.y + N.y * cu, z = C.z + cv; S.a[j * NP + i] = tube + clamp(weather(x, y, z, seed, 1.35), -1.7, 1.9) + 0.7 * smoothstep(-6, FLOOR, y); } }
  const kt = (NA - 1) / (a1 - a0), kp = NP / TAU, P = V();
  const dist = (p) => { const dx = p.x - cx, dz = p.z - cz, u = c * dx - s * dz, v = s * dx + c * dz, t = tOf(u, p.y); centre(t); const pu = (u - C.x) * N.x + (p.y - C.y) * N.y, pv = v - C.z, q = Math.hypot(u - C.x, p.y - C.y, pv); S.at(Math.atan2(pv, pu) * kp, (t - a0) * kt); const g1 = (S.du * kp) / Math.max(q, 2.5), g2 = (S.dv * kt) / 14; return (q - S.v) / Math.sqrt(1 + g1 * g1 + g2 * g2); };
  const R = A + tube + 2.2, e = V(Math.abs(c) * R + Math.abs(s) * 9, 0, Math.abs(s) * R + Math.abs(c) * 9);
  return { dist, c: V(cx, 0, cz), box: new THREE.Box3(V(cx - e.x, FLOOR, cz - e.z), V(cx + e.x, B - drop + tube + 2.2, cz + e.z)), r: tube, h: B - drop + tube, amp: 1.35, R, tube: true,
    seat(t01, f, o, axis) { centre(lerp(a0, a1, t01)); const cu = Math.cos(f) * tube, u = C.x + N.x * cu, y = C.y + N.y * cu, v = C.z + Math.sin(f) * tube; axis.set(cx + c * C.x + s * C.z, C.y, cz - s * C.x + c * C.z); return o.set(cx + c * u + s * v, y, cz - s * u + c * v); } };
}

/** Mesh builder, resumable: call next() until done. Every vertex sits where a ray from the rock's axis leaves the field. */
function* build(F, detail) {
  let g; const o = V(), ax = V(), axes = [];
  if (F.tube) { const nt = Math.round(detail * 2.6), nf = Math.round(detail * 0.95), pos = new Float32Array((nt + 1) * nf * 3), idx = []; for (let j = 0, k = 0; j <= nt; j++) for (let i = 0; i < nf; i++) { F.seat(j / nt, (i / nf) * TAU, o, ax); axes.push(ax.x, ax.y, ax.z); pos[k++] = o.x; pos[k++] = o.y; pos[k++] = o.z; if (j < nt) { const a = j * nf + i, b = j * nf + ((i + 1) % nf); idx.push(a, b, a + nf, b, b + nf, a + nf); } } g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setIndex(idx); }
  else { const s = new THREE.IcosahedronGeometry(1, detail); s.deleteAttribute('uv'); s.deleteAttribute('normal'); g = mergeVertices(s, 1e-4); const p = g.attributes.position; for (let i = 0; i < p.count; i++) { F.seat(p.getX(i), p.getY(i), p.getZ(i), o, ax); axes.push(ax.x, ax.y, ax.z); p.setXYZ(i, o.x, o.y, o.z); } }
  yield; const p = g.attributes.position, n = p.count, a = new Float32Array(n * 3), e = 0.06, q = V(), D = F.dist;
  for (let i = 0; i < n; i++) {
    o.fromBufferAttribute(p, i); ax.fromArray(axes, i * 3); { q.subVectors(o, ax); const L = q.length() || 1; q.multiplyScalar(1 / L); let lo = 0, hi = L * 2 + 2; for (let k = 0; k < 5; k++) { const m = (lo + hi) / 2; if (D(o.copy(ax).addScaledVector(q, m)) < 0) lo = m; else hi = m; } let fl = D(o.copy(ax).addScaledVector(q, lo)), fh = D(o.copy(ax).addScaledVector(q, hi)); for (let k = 0; k < 6 && hi - lo > 0.004; k++) { const m = clamp(lo + (hi - lo) * fl / (fl - fh || -1), lo + (hi - lo) * 0.1, hi - (hi - lo) * 0.1), f = D(o.copy(ax).addScaledVector(q, m)); if (f < 0) { lo = m; fl = f; } else { hi = m; fh = f; } } o.copy(ax).addScaledVector(q, (lo + hi) / 2); } p.setXYZ(i, o.x, o.y, o.z);
    // crevice shade: how far the rock stands open 0.9 m straight out
    q.copy(o); q.x += e; const d0 = D(o), gx = D(q) - d0; q.x = o.x; q.y += e; const gy = D(q) - d0; q.y = o.y; q.z += e; const gz = D(q) - d0, l = 0.9 / (Math.hypot(gx, gy, gz) || 1); q.set(o.x + gx * l, o.y + gy * l, o.z + gz * l); a[i * 3] = 0.5 + 0.5 * clamp(D(q) / 0.9); a[i * 3 + 1] = 1.25 * smoothstep(5, 11, o.y); a[i * 3 + 2] = 4;
    if ((i & 255) === 255) yield;
  }
  g.setAttribute('aRock', new THREE.BufferAttribute(a, 3)); g.computeVertexNormals(); yield; g.computeBoundingSphere(); return g;
}
const finish = (it) => { for (;;) { const r = it.next(); if (r.done) return r.value; } };
export const meshNow = (F, detail) => finish(build(F, detail));

/** -> {list, update()}. Far shapes are made at load; the fine one is made in 2 ms slices while the panther is still on her way. */
export async function createSeaRocks(ctx, mat) {
  const { scene, physics, camera } = ctx, low = () => ctx.quality.tier === 'low', list = [], rest = () => new Promise((r) => setTimeout(r));
  const add = async (F, id) => { const s = physics.addStatic({ type: 'field', c: F.c, box: F.box, dist: F.dist }, { climbable: true, tag: 'rock', rigid: false, ref: { id, islet: true } }); const m = new THREE.Mesh(meshNow(F, F.tube ? 22 : 10), mat); m.name = 'sea stack'; m.receiveShadow = true; scene.add(m); ctx.touch?.addMesh(m, 'rock'); list.push({ F, m, s, lods: [m.geometry], l: 0, job: null, jl: 0 }); await rest(); };
  for (let i = 0; i < SEA_STACKS.length; i++) await add(stackField(...SEA_STACKS[i]), 'stack' + i); await add(archField(SEA_ARCH), 'arch');
  const DET = () => (low() ? [0, 18, 30] : [0, 22, 46]), TUBE = () => (low() ? [0, 40, 66] : [0, 48, 100]);
  return { list, update() {
    const c = camera.position, t0 = performance.now();
    for (const q of list) {
      const d = Math.max(0, Math.hypot(c.x - q.F.c.x, c.z - q.F.c.z) - q.F.R), want = d < 30 ? 2 : d < 95 ? 1 : 0, make = d < 75 ? 2 : d < 130 ? 1 : 0;
      if (make && !q.job && !q.lods[make]) { q.job = build(q.F, (q.F.tube ? TUBE() : DET())[make]); q.jl = make; }
      while (q.job && (d < 8 || performance.now() - t0 < 2)) { const r = q.job.next(); if (r.done) { q.lods[q.jl] = r.value; q.job = null; } }
      let l = want; while (l > 0 && !q.lods[l]) l--; if (l !== q.l) { q.l = l; q.m.geometry = q.lods[l]; q.m.castShadow = l === 2; }
    }
  } };
}
