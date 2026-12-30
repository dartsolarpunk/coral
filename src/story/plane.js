// The plane: a little one-cat floatplane, left on its beach only a season ago: bright paint, a little dust, tied down against the wind. Origin = the waterline between the floats, +Z = nose, +X = its left.
// createPlane(ctx) -> { group, prop, seat, spots, stow, setAge(0..1), clean(now), update(dt, rpm) }
import * as THREE from 'three';
import { clamp, lerp, smoothstep, damp, rng } from '../core/util.js';
import { KIND as K, v3, part, outward, box, rod, lathe, tube, sheet, cap, wing, merge, paintMaterial } from './parts.js';

const CREAM = '#f0dfb6', RED = '#e2492f', TEAL = '#1c8a8c', STEEL = '#a9adb0', DARK = '#33383d', TAN = '#8a5230', WOOD = '#9b6a3c';
const STOW = [0.14, 0.645, 0.70];
const N = 40; // points round the body
// fuselage stations: z, half width, height above/below its middle line, middle line y, squareness
const BODY = [[-3.62, 0.05, 0.06, 0.07, 1.36, 2], [-3.4, 0.10, 0.13, 0.14, 1.34, 2], [-2.8, 0.19, 0.24, 0.25, 1.28, 2.1], [-2.1, 0.29, 0.34, 0.38, 1.20, 2.2], [-1.4, 0.40, 0.42, 0.48, 1.12, 2.4], [-1.0, 0.45, 0.45, 0.53, 1.08, 2.5], [-0.9, 0.46, 0.455, 0.54, 1.075, 2.5], [-0.75, 0.475, 0.46, 0.55, 1.07, 2.5], [-0.5, 0.49, 0.46, 0.56, 1.06, 2.6], [-0.2, 0.505, 0.455, 0.57, 1.05, 2.6], [0.1, 0.51, 0.45, 0.57, 1.05, 2.6], [0.4, 0.51, 0.45, 0.57, 1.05, 2.6], [0.65, 0.51, 0.455, 0.565, 1.05, 2.5], [0.85, 0.51, 0.46, 0.56, 1.05, 2.5], [0.97, 0.51, 0.47, 0.555, 1.05, 2.45], [1.05, 0.51, 0.475, 0.55, 1.05, 2.4], [1.4, 0.505, 0.48, 0.54, 1.05, 2.3], [1.8, 0.50, 0.485, 0.52, 1.05, 2.1], [2.05, 0.495, 0.49, 0.50, 1.05, 2]];
const HOLE = { z: 0.03, half: 0.98, ang: 1.02 };                    // the cockpit opening
const hole = (z) => { const q = (z - HOLE.z) / HOLE.half; return Math.abs(q) >= 1 ? 0 : HOLE.ang * Math.pow(1 - q * q, 0.42); };
function ring(s, inset = 0) { const [z, w, ht, hb, y, n] = s, o = hole(z), r = []; for (let i = 0; i <= N; i++) { const a = o + (i / N) * (Math.PI * 2 - 2 * o), sn = Math.sin(a), cs = Math.cos(a), e = 2 / n; r.push(v3((w - inset) * Math.sign(sn) * Math.pow(Math.abs(sn), e), y + ((cs > 0 ? ht : hb) - inset) * Math.sign(cs) * Math.pow(Math.abs(cs), e), z)); } return r; }

function body() {
  const g = [], rows = BODY.map((s) => ring(s)), shell = part(outward(sheet(rows, true)), CREAM, K.PAINT, { crease: 0.7 });
  g.push(shell, part(cap(rows[0], false), CREAM, K.PAINT));
  // cockpit tub: walls, floor, seat, dash
  const inn = BODY.filter((s) => Math.abs(s[0] - HOLE.z) < HOLE.half + 0.02).map((s) => ring(s, 0.035)); g.push(part(sheet(inn, false), '#6f7f6c', K.PAINT, { crease: 0.7, wear: 0.5 }));
  g.push(part(cap([...inn[0], inn[0][0]], true), '#5d6a5a', K.PAINT, { wear: 0.5 }), part(cap([...inn[inn.length - 1], inn[inn.length - 1][0]], false), '#5d6a5a', K.PAINT, { wear: 0.5 }), part(box(0.86, 0.04, 1.9, 0.01), WOOD, K.WOOD, { at: [0, 0.60, 0.02], wear: 0.4 }));
  g.push(part(box(0.74, 0.13, 0.66, 0.05, 3), TAN, K.LEATHER, { at: [0, 0.66, -0.46] }), part(box(0.72, 0.62, 0.12, 0.05, 3), TAN, K.LEATHER, { at: [0, 0.99, -0.83], rot: [-0.16, 0, 0] }));
  for (let i = -2; i <= 2; i++) g.push(part(rod([i * 0.13, 0.735, -0.77], [i * 0.13, 0.735, -0.16], 0.012, 0.012, 6), '#5f3519', K.LEATHER));
  g.push(part(box(0.84, 0.34, 0.06, 0.03), DARK, K.METAL, { at: [0, 1.17, 0.87], rot: [0.22, 0, 0], wear: 0.3 })); for (const [x, y, r] of [[-0.25, 1.2, 0.075], [0, 1.22, 0.09], [0.25, 1.2, 0.075], [-0.12, 1.07, 0.045], [0.12, 1.07, 0.045]]) g.push(part(new THREE.CylinderGeometry(r, r, 0.03, 20).rotateX(Math.PI / 2 + 0.22), '#e9e2cf', K.RUBBER, { at: [x, y, 0.835 + (1.17 - y) * 0.22] }), part(new THREE.TorusGeometry(r, 0.011, 6, 22).rotateX(0.22), STEEL, K.METAL, { at: [x, y, 0.822 + (1.17 - y) * 0.22], wear: 0.3 }), part(box(0.008, r * 0.8, 0.006, 0.002, 1), RED, K.RUBBER, { at: [x + r * 0.2, y + r * 0.25, 0.814 + (1.17 - y) * 0.22], rot: [0.22, 0, -0.6] }));
  g.push(part(rod([0, 0.62, 0.42], [0, 1.0, 0.36], 0.018), STEEL, K.METAL, { wear: 0.3 }), part(new THREE.TorusGeometry(0.11, 0.018, 8, 20).rotateX(-0.5), DARK, K.LEATHER, { at: [0, 1.06, 0.36] }));
  // stowage: an open wooden box under the dash, left side, with a leather lip. STOW is its floor (createPlane().stow), empty until somebody hides something there
  { const [x, y, z] = STOW, w = 0.36, h = 0.21, d = 0.25, t = 0.016, k = { wear: 0.3 }; g.push(part(box(w, t, d, 0.004, 1), WOOD, K.WOOD, { at: [x, y - t / 2, z], ...k }), part(box(w, h, t, 0.004, 1), WOOD, K.WOOD, { at: [x, y + h / 2, z + d / 2], ...k }), part(box(w, t, d, 0.004, 1), WOOD, K.WOOD, { at: [x, y + h, z], ...k }), ...[-1, 1].map((q) => part(box(t, h + t, d, 0.004, 1), '#86592f', K.WOOD, { at: [x + q * (w - t) / 2, y + h / 2, z], ...k })), part(tube([[x - w / 2, y + 0.022, z - d / 2 - 0.004], [x, y + 0.027, z - d / 2 - 0.012], [x + w / 2, y + 0.022, z - d / 2 - 0.004]], 0.013, 10, 6), '#7a4526', K.LEATHER)); }
  // a rising sun on each side, aft of the cockpit: this plane's own mark
  for (const k of [-1, 1]) { const cz = -1.62, cy = 1.17, skin = (z, y) => { let i = 0; while (i < BODY.length - 2 && BODY[i + 1][0] < z) i++; const A = BODY[i], B = BODY[i + 1], u = (z - A[0]) / (B[0] - A[0]), [, w, ht, hb, y0, n] = A.map((q, j) => lerp(q, B[j], u)), q = Math.min(0.999, Math.abs(y - y0) / (y > y0 ? ht : hb)); return k * (w * Math.pow(1 - Math.pow(q, n), 1 / n) + 0.0035); }; const blob = (r0, r1, a0, a1, m, col, lift = 0) => { const rows = []; for (let i = 0; i <= 4; i++) { const row = []; for (let j = 0; j <= m; j++) { const r = lerp(r0, r1, i / 4), a = lerp(a0, a1, j / m), z = cz + Math.cos(a) * r, y = cy + Math.sin(a) * r; row.push(v3(skin(z, y) + k * lift, y, z)); } rows.push(row); } return part(sheet(rows, k > 0), col, K.HULL, { crease: 0.9 }); }; g.push(blob(0.0, 0.088, 0, Math.PI, 18, RED)); for (let i = 0; i < 7; i++) { const a = (i + 0.5) / 7 * Math.PI; g.push(blob(0.108, 0.168, a - 0.13, a + 0.13, 4, i % 2 ? '#f2a93b' : RED)); } g.push(blob(0.0, 0.001, 0, 1, 2, RED)); }
  // padded rim round the opening
  const rim = []; for (let i = 0; i < 26; i++) { const t = (i / 26) * Math.PI * 2, z = HOLE.z + Math.cos(t) * HOLE.half * 0.985, sd = Math.sin(t) >= 0 ? 1 : -1; let k = 0; while (k < BODY.length - 2 && BODY[k + 1][0] < z) k++; const A = BODY[k], B = BODY[k + 1], u = (z - A[0]) / (B[0] - A[0]), s = A.map((q, j) => lerp(q, B[j], u)); s[0] = z; const p = ring(s)[sd > 0 ? 0 : N]; p.y += 0.012; rim.push(p); }
  g.push(part(tube(rim, 0.034, 90, 8, true), '#7a4526', K.LEATHER, { crease: null }));
  // cowling, seven cylinders, exhaust
  g.push(part(lathe([[0.47, 0], [0.56, 0.05], [0.615, 0.22], [0.62, 0.42], [0.585, 0.60], [0.535, 0.665], [0.50, 0.655], [0.50, 0.55], [0.52, 0.3], [0.50, 0.02]], 44).rotateX(Math.PI / 2), RED, K.PAINT, { at: [0, 1.05, 1.98], crease: 0.8 }));
  g.push(part(new THREE.CylinderGeometry(0.5, 0.5, 0.03, 36).rotateX(Math.PI / 2), DARK, K.METAL, { at: [0, 1.05, 2.1], wear: 0.5 }), part(lathe([[0, 0.42], [0.07, 0.41], [0.15, 0.32], [0.19, 0.16], [0.2, 0]], 24).rotateX(Math.PI / 2), STEEL, K.METAL, { at: [0, 1.05, 2.16], wear: 0.4 }));
  for (let i = 0; i < 7; i++) { const a = (i / 7) * Math.PI * 2 + 0.2, c = Math.cos(a), s = Math.sin(a); for (let j = 0; j < 6; j++) { const r = 0.21 + j * 0.043; g.push(part(new THREE.CylinderGeometry(0.098 - j * 0.004, 0.098 - j * 0.004, 0.02, 14), j === 5 ? STEEL : '#6d7073', K.METAL, { at: [s * r, 1.05 + c * r, 2.34], rot: [0, 0, -a], wear: 0.6 })); } g.push(part(rod([s * 0.2, 1.05 + c * 0.2, 2.34], [s * 0.45, 1.05 + c * 0.45, 2.34], 0.07, 0.066, 12), '#55585b', K.METAL, { wear: 0.5 }), part(rod([s * 0.17, 1.05 + c * 0.17, 2.47], [s * 0.44, 1.05 + c * 0.44, 2.42], 0.013, 0.013, 6), STEEL, K.METAL, { wear: 0.4 })); }
  for (const k of [-1, 1]) g.push(part(tube([[k * 0.42, 0.72, 2.2], [k * 0.54, 0.62, 2.0], [k * 0.56, 0.6, 1.6], [k * 0.6, 0.57, 1.25]], 0.052, 18, 10), '#7b5a45', K.METAL));
  g.push(part(new THREE.CylinderGeometry(0.065, 0.065, 0.05, 18), RED, K.METAL, { at: [0.2, 1.535, 1.42], rot: [0, 0, -0.18], wear: 0.4 }), part(box(0.11, 0.02, 0.022, 0.006, 1), STEEL, K.METAL, { at: [0.204, 1.565, 1.42], rot: [0, 0.4, -0.18] })); // filler cap
  g.push(part(rod([0.6, 0.86, 1.02], [0.6, 0.86, 1.02 + 0.01], 0.01), STEEL, K.METAL)); return g;
}
function wings() {
  const g = []; for (const k of [-1, 1]) {
    const st = [[0.478, 0.78, 0.92, 1.82, 0.15], [0.55, 0.78, 0.92, 1.82, 0.15], [1.05, 0.66, 0.90, 1.78, 0.145], [1.55, 0.58, 0.88, 1.74, 0.14], [2.0, 0.62, 0.86, 1.68, 0.135], [2.6, 0.74, 0.82, 1.56, 0.125], [3.3, 0.90, 0.75, 1.42, 0.115], [4.0, 1.06, 0.66, 1.24, 0.105], [4.5, 1.17, 0.55, 1.04, 0.095], [4.8, 1.24, 0.42, 0.78, 0.085], [4.95, 1.275, 0.26, 0.46, 0.075], [4.99, 1.285, 0.12, 0.18, 0.06]].map(([x, y, z, chord, t]) => ({ x: x * k, y, z, chord, t }));
    const cut = (a, b) => st.slice(a, b + 1); g.push(part(wing(cut(0, 6)), CREAM, K.WING, { crease: 0.75 }), part(wing(cut(6, 7)), RED, K.WING, { crease: 0.75 }), part(wing(cut(7, 7).concat(st.slice(8, 9))), CREAM, K.WING, { crease: 0.75 }), part(wing(cut(8, 11)), RED, K.WING, { crease: 0.75 }));
    // pylon and float
    const fl = [[-2.15, 0.05, 0.02, 0.05, 0.22], [-1.9, 0.12, 0.07, 0.12, 0.2], [-1.3, 0.2, 0.13, 0.24, 0.16], [-0.62, 0.26, 0.17, 0.36, 0.13], [-0.6, 0.27, 0.17, 0.44, 0.13], [0.3, 0.31, 0.19, 0.48, 0.12], [1.3, 0.3, 0.19, 0.46, 0.12], [2.0, 0.24, 0.17, 0.37, 0.14], [2.5, 0.14, 0.12, 0.22, 0.18], [2.72, 0.05, 0.05, 0.08, 0.21]];
    const rows = fl.map(([z, w, ht, hb, y]) => { const r = []; for (let i = 0; i <= 20; i++) { const a = (i / 20) * Math.PI * 2, s = Math.sin(a), c = Math.cos(a), low = c < 0; r.push(v3(k * 1.55 + w * Math.sign(s) * Math.pow(Math.abs(s), low ? 0.85 : 0.7), y + (low ? -hb * Math.pow(-c, 1.15) : ht * Math.pow(c, 0.7)), z)); } return r; });
    g.push(part(outward(sheet(rows, true)), CREAM, K.HULL, { crease: 0.55 }), part(cap(rows[0], false), CREAM, K.HULL), part(cap(rows[rows.length - 1], true), CREAM, K.HULL));
    const keel = fl.map(([z, , , hb, y]) => [k * 1.55, y - hb - 0.004, z]); g.push(part(tube(keel, 0.016, 26, 5), STEEL, K.METAL));
    for (const z of [0.55, -0.45]) { const rowsP = [0.26, 0.42, 0.58].map((y) => { const r = []; for (let i = 0; i <= 12; i++) { const a = (i / 12) * Math.PI * 2; r.push(v3(k * 1.55 + Math.sin(a) * 0.045, y, z + Math.cos(a) * 0.17)); } return r; }); g.push(part(outward(sheet(rowsP, false)), RED, K.PAINT, { crease: 0.8 })); }
    g.push(part(box(0.02, 0.26, 0.2, 0.008, 1), STEEL, K.METAL, { at: [k * 1.55, 0.1, -2.2] })); // water rudder
    for (const z of [0.5, -0.5]) g.push(part(rod([k * 1.4, 0.26, z], [k * 0.42, 0.62, z + 0.05], 0.022, 0.022, 8), STEEL, K.METAL));
    // tail: a wide V, so the view ahead stays open
    const tail = [[0.06, 1.38, -2.72, 0.92, 0.1], [0.5, 1.72, -2.86, 0.82, 0.095], [1.0, 2.10, -3.02, 0.68, 0.09], [1.3, 2.33, -3.13, 0.52, 0.08], [1.42, 2.42, -3.22, 0.3, 0.06]].map(([x, y, z, chord, t]) => ({ x: x * k, y, z, chord, t })); g.push(part(wing(tail.slice(0, 3)), CREAM, K.WING, { crease: 0.75 }), part(wing(tail.slice(2)), RED, K.WING, { crease: 0.75 }));
    // teal line along the body
    const line = BODY.slice(1).map((s) => { const r = ring(s), h = 1.06 + 0.10 * smoothstep(0, -3.4, s[0]); let best = r[0], bd = 9; for (const q of r) if (Math.sign(q.x) === k || Math.abs(q.x) < 0.02) { const d = Math.abs(q.y - h); if (d < bd) { bd = d; best = q; } } return v3(best.x * 1.004 + k * 0.002, h, s[0]); });
    g.push(part(sheet(line.map((p) => [v3(p.x, p.y - 0.045, p.z), v3(p.x + k * 0.004, p.y, p.z), v3(p.x, p.y + 0.045, p.z)]), k < 0), TEAL, K.PAINT, { crease: null === 0 ? 0 : 0.9 }));
  } return g;
}
/** Two carved wooden blades with brass tips. */
function propeller() {
  const g = []; for (const k of [0, 1]) { const rows = []; for (let i = 0; i <= 14; i++) { const u = i / 14, r = lerp(0.05, 1.02, u), c = 0.055 + 0.105 * Math.sin(Math.PI * Math.min(1, u * 0.92 + 0.08)) * (1 - 0.25 * u), tw = lerp(1.15, 0.28, Math.pow(u, 0.7)), th = lerp(0.055, 0.012, u), row = []; for (let j = 0; j <= 10; j++) { const a = (j / 10) * Math.PI * 2, x = Math.cos(a) * c, y = Math.sin(a) * th; row.push(v3(x * Math.cos(tw) - y * Math.sin(tw), r, x * Math.sin(tw) + y * Math.cos(tw))); } rows.push(row); }
    g.push(part(outward(sheet(rows.slice(0, 13), true)), '#a2652f', K.WOOD, { crease: 0.9, wear: 0.4, rot: [0, 0, k * Math.PI] }), part(outward(sheet(rows.slice(12), true)), '#d9a441', K.METAL, { crease: 0.9, wear: 0.4, rot: [0, 0, k * Math.PI] }), part(cap(rows[14], false), '#d9a441', K.METAL, { rot: [0, 0, k * Math.PI] })); }
  g.push(part(lathe([[0, 0.3], [0.06, 0.27], [0.12, 0.17], [0.145, 0.05], [0.145, -0.05]], 24).rotateX(Math.PI / 2), '#d9a441', K.METAL, { wear: 0.5 })); return merge(g);
}
/** What holds it against the wind: ropes to pegs in the sand, and leaves the last storm dropped on it. All of it goes when she is made ready. */
function tiedown(r) {
  const g = [], ROPE = '#c9b182', leaf = (x, y, z, s, yaw, tilt = 0) => { const q = new THREE.PlaneGeometry(s, s * 2.6, 2, 5), P = q.attributes.position; for (let i = 0; i < P.count; i++) { const u = P.getX(i) / s, v = P.getY(i) / (s * 1.3); P.setXYZ(i, u * s * Math.pow(Math.max(0, 1 - v * v), 0.7), P.getY(i), (Math.abs(u) * 0.35 + v * v * 0.22) * s); } return part(q.rotateX(-Math.PI / 2).rotateY(yaw).rotateZ(tilt), ['#7f9a3a', '#b98f3c', '#5f8a33', '#a8662f'][Math.floor(r() * 4)], K.CLOTH, { at: [x, y, z], crease: 1.2, wear: 0 }); };
  for (const k of [-1, 1]) for (const [a, b] of [[[2.5 * k, 0.80, 0.42], [3.15 * k, -0.42, 1.35]], [[1.55 * k, 0.33, 2.35], [1.15 * k, -0.42, 3.55]], [[0.16 * k, 1.02, -3.05], [0.85 * k, -0.42, -3.75]]]) { const m = [lerp(a[0], b[0], 0.5), lerp(a[1], b[1], 0.5) - 0.07, lerp(a[2], b[2], 0.5)]; g.push(part(tube([a, m, b], 0.011, 14, 6), ROPE, K.CLOTH, { crease: null, wear: 0.2 })); for (let i = 0; i < 3; i++) g.push(part(new THREE.TorusGeometry(0.024, 0.010, 5, 10), ROPE, K.CLOTH, { at: [lerp(b[0], a[0], 0.10 + i * 0.012), lerp(b[1], a[1], 0.10 + i * 0.012), lerp(b[2], a[2], 0.10 + i * 0.012)], rot: [1.2, 0, 0.5 * k], wear: 0.2 })); const d = v3(b[0] - a[0], 0, b[2] - a[2]).normalize(); g.push(part(rod([b[0] + d.x * 0.07, b[1] + 0.17, b[2] + d.z * 0.07], [b[0] - d.x * 0.10, b[1] - 0.28, b[2] - d.z * 0.10], 0.026, 0.012, 8), WOOD, K.WOOD, { wear: 0.3 })); }
  for (const [x, y, z] of [[2.9, 0.925, -0.25], [1.25, 0.80, 0.1], [-1.7, 0.80, -0.3], [-3.6, 1.075, 0.02], [-0.9, 0.84, 0.35]]) g.push(leaf(x, y, z, 0.055 + r() * 0.03, r() * 6.28, x * 0.03)); return merge(g);
}

export async function createPlane(ctx) {
  const group = new THREE.Group(), age = { value: 0.12 }, mat = paintMaterial(ctx, age), r = rng(31), pause = () => new Promise((f) => setTimeout(f)); group.name = 'plane';
  const mesh = (g, m = mat, cast = true) => { const o = new THREE.Mesh(g, m); o.castShadow = cast; o.receiveShadow = true; return o; };
  const hull = mesh(merge([...body(), ...wings()])); group.add(hull); await pause();
  const prop = new THREE.Group(); prop.position.set(0, 1.05, 2.62); const blades = mesh(propeller()); prop.add(blades); group.add(prop);
  // spinning propeller: a soft disc with two lazy streaks
  const discU = { uA: { value: 0 }, uR: { value: 0 }, uSun: ctx.uniforms.uSunColor }, disc = new THREE.Mesh(new THREE.CircleGeometry(1.03, 40), new THREE.ShaderMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, uniforms: discU, vertexShader: 'varying vec2 vP; void main(){ vP=position.xy; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }', fragmentShader: 'precision highp float; varying vec2 vP; uniform float uA,uR; uniform vec3 uSun; void main(){ float r=length(vP),a=atan(vP.y,vP.x)-uR; float s=pow(abs(cos(a)),14.)*.5+.16; float tip=smoothstep(.93,.96,r)*smoothstep(1.02,1.,r); vec3 c=mix(vec3(.20,.12,.06),vec3(.75,.52,.2),tip)*(uSun*.8+.12); gl_FragColor=vec4(c,uA*(s+tip*.35)*smoothstep(.1,.3,r)*smoothstep(1.03,.98,r)); }' }));
  disc.position.copy(prop.position); disc.layers.set(ctx.LAYER.FX); disc.visible = false; group.add(disc);
  // windscreen
  const W = []; for (let i = 0; i <= 12; i++) { const a = -1.08 + (i / 12) * 2.16, row = []; for (let j = 0; j <= 4; j++) { const t = j / 4, R = lerp(0.47, 0.40, t); row.push(v3(Math.sin(a) * R, 1.40 + 0.10 * Math.cos(a) + t * 0.27, 0.72 + Math.cos(a) * R * 0.92 - t * 0.17)); } W.push(row); }
  const glass = new THREE.Mesh(sheet(W), new THREE.MeshStandardMaterial({ color: 0xbfe6ee, transparent: true, opacity: 0.24, roughness: 0.06, metalness: 0.1, side: THREE.DoubleSide, depthWrite: false })); glass.geometry.computeVertexNormals(); glass.layers.set(ctx.LAYER.WATER); group.add(glass);
  group.add(mesh(merge([part(tube(W.map((q) => q[4]), 0.014, 30, 6), '#b9bdbf', K.METAL, { crease: null, wear: 0.3 }), part(tube(W.map((q) => q[0]), 0.016, 30, 6), '#b9bdbf', K.METAL, { crease: null, wear: 0.3 }), ...[4, 8].map((i) => part(tube(W[i], 0.011, 8, 6), '#b9bdbf', K.METAL, { crease: null, wear: 0.3 }))]))); await pause();
  const green = mesh(tiedown(r)); group.add(green); ctx.scene.add(group);
  let rpm = 0, spin = 0, gone = 0, clean = false;
  return {
    group, prop, hull, green, age, get rpm() { return rpm; },
    /** Seat floor for Coral (her origin when she sits), places for the friends, filler cap, propeller hub. All in plane space. */
    seat: v3(0, 0.62, -0.2), spots: { dash: v3(0.0, 1.50, 1.28), tail: v3(0, 1.60, -2.3), nose: v3(0, 1.67, 2.3), fill: v3(0.2, 1.56, 1.42), hub: v3(0, 1.05, 2.9) },
    /** The hiding place: floor of the open box under the dash, plane space. Room for something 32 cm wide, 23 deep, 19 high. It opens toward -Z. */
    stow: { pos: v3(...STOW), size: v3(0.32, 0.19, 0.23) },
    setAge(a) { age.value = a; }, clean(now) { clean = true; if (now) { gone = 1; green.visible = false; age.value = 0; } },
    update(dt, rpmT = 0) {
      rpm = damp(rpm, rpmT, rpmT > rpm ? 1.6 : 0.9, dt); if (rpm < 0.004) rpm = 0; spin += rpm * dt * 46; prop.rotation.z = -spin; const blur = smoothstep(0.28, 0.6, rpm); disc.visible = blur > 0.01; blades.visible = blur < 0.98 || false; discU.uA.value = blur * 0.9; discU.uR.value = -spin * 0.21; if (blur > 0.98) blades.visible = false;
      if (clean && gone < 1) { gone = Math.min(1, gone + dt / 1.6); green.position.y = -gone * gone * 1.3; green.scale.set(1 + gone * 0.05, 1 - gone * 0.5, 1 + gone * 0.05); if (gone >= 1) green.visible = false; } if (clean) age.value = damp(age.value, 0, 0.6, dt);
    },
  };
}
