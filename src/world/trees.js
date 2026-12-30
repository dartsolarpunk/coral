// Plant "factory": leaf and frond textures, bark textures, foliage geometry. The wood itself is baked (treegen.js reads it).
// Pure construction, no per-frame work. plants.js places the results, simulates and draws them.
import * as THREE from 'three';
import { clamp, lerp, smoothstep, rng } from '../core/util.js';

// ---------------------------------------------------------------- textures
const canvas = (w, h = w) => { const c = document.createElement('canvas'); c.width = w; c.height = h; c.getContext('2d', { willReadFrequently: true }); return c; }; // CPU canvas: we read every pixel back
const rgb = (c, k = 1, a = 1) => `rgba(${c.map((v) => Math.round(clamp(v * k, 0, 255))).join(',')},${a})`;

/** Texture array layers. Broad species 0..2 have a leaf (0..2) and a card for far clumps (3..5). */
export const LAYERS = { LEAF: 0, CLOUD: 3, IVY: 6, PALM: 7, FERN: 8, BANANA: 9, EAR: 10, FLOWER: 11, BLADE: 12, COUNT: 13 };
const SPECIES = [ // painted palette. The leaf outline is geometry (no cut-outs), so the paint only has to cover it
  { base: [70, 104, 42], lite: [128, 152, 74], wide: 0.6, tooth: 0, n: 9 },   // forest
  { base: [64, 100, 42], lite: [122, 150, 72], wide: 0.6, tooth: 0, n: 8 },    // the Elder: small, dark, leathery
  { base: [92, 126, 50], lite: [160, 176, 88], wide: 0.6, tooth: 0, n: 7 },   // bushes
  { base: [42, 72, 34], lite: [86, 112, 60], wide: 0.7, tooth: 0, n: 5 },   // ivy
];
/** One leaf, base at the bottom centre, tip at the top, filling the square. */
function paintLeaf(S, sp, r, tone = 1) {
  const c = canvas(S), g = c.getContext('2d'), { base, lite, wide, tooth, n } = sp; g.translate(S / 2, S); g.scale(S, -S);
  const hw = (t) => wide * Math.pow(Math.max(0, Math.sin(Math.PI * Math.pow(t, 0.84))), 0.88) * (1 - 0.25 * t * t);
  const edge = (sd) => { const p = []; for (let i = 0; i <= 90; i++) { const t = 0.03 + 0.965 * (i / 90), k = (t * n * 2) % 1; p.push([sd * hw(t) * (1 - tooth * 2.2 * (1 - k)), t + tooth * 0.12 * k]); } return p; };
  const L = edge(-1), R = edge(1).reverse(); g.beginPath(); g.moveTo(0, 0.02); for (const p of L) g.lineTo(p[0], p[1]); for (const p of R) g.lineTo(p[0], p[1]); g.closePath();
  g.save(); g.clip(); const gr = g.createLinearGradient(-wide, 0, wide, 0); gr.addColorStop(0, rgb(base, 0.86 * tone)); gr.addColorStop(0.46, rgb(base, 0.7 * tone)); gr.addColorStop(0.5, rgb(lite, 0.95 * tone)); gr.addColorStop(0.54, rgb(base, 0.95 * tone)); gr.addColorStop(1, rgb(base, 1.22 * tone)); g.fillStyle = gr; g.fillRect(-0.5, 0, 1, 1);
  for (let i = 0; i < 26; i++) { g.fillStyle = r() < 0.5 ? rgb(lite, 1, 0.07) : rgb([30, 50, 20], 1, 0.10); g.beginPath(); g.ellipse(r.range(-0.4, 0.4), r(), r.range(0.03, 0.12), r.range(0.02, 0.09), r() * 3, 0, 7); g.fill(); }
  // side veins with a dark fold on one side, light ridge on the other: reads as quilted leaf relief
  for (let i = 0; i < n + 1; i++) { const t = 0.05 + 0.86 * (i / (n + 1)); for (const s of [-1, 1]) { const w = hw(t + 0.1) * 0.98 + 0.02; g.lineWidth = 0.016; g.strokeStyle = rgb(base, 0.6 * tone, 0.42); g.beginPath(); g.moveTo(0, t + 0.012); g.quadraticCurveTo(s * w * 0.55, t + 0.07, s * w, t + 0.19); g.stroke(); g.lineWidth = 0.007; g.strokeStyle = rgb(lite, 1.0 * tone, 0.6); g.beginPath(); g.moveTo(0, t); g.quadraticCurveTo(s * w * 0.55, t + 0.055, s * w, t + 0.175); g.stroke(); } }
  for (let i = 0; i < 5; i++) { g.fillStyle = rgb([120, 92, 40], 1, 0.35); g.beginPath(); g.ellipse(r.range(-0.4, 0.4), r.range(0.2, 0.95), r.range(0.004, 0.018), r.range(0.004, 0.018), 0, 0, 7); g.fill(); }
  g.restore(); g.lineWidth = 0.02; g.strokeStyle = rgb(lite, 1.05 * tone); g.beginPath(); g.moveTo(0, 0); g.lineTo(0, 0.55); g.stroke(); g.lineWidth = 0.01; g.beginPath(); g.moveTo(0, 0.5); g.lineTo(0, 0.97); g.stroke(); return c;
}
/** Draws leaf image `im` with its stem at x,y pointing along ang (0 = up). */
function stamp(g, im, x, y, ang, len, wid, dark = 0) { g.save(); g.translate(x, y); g.rotate(ang); g.filter = 'none'; g.drawImage(im, -wid / 2, -len, wid, len); if (dark) { /* handled by picking a darker source */ } g.restore(); }
/** A clump of leaves for the far cards: twigs that reach out unevenly, with the same large leaves as the level before it, sky between them, dark inside and light on top. */
function paintCloud(S, tones, r) {
  const c = canvas(S), g = c.getContext('2d'), out = []; g.imageSmoothingQuality = 'high';
  for (let i = 0; i < 25; i++) { const a = i * 2.39996 + r.range(-0.25, 0.25), inner = i < 7, L = inner ? r.range(0.16, 0.26) : r.range(0.30, 0.43), x0 = 0.5 + Math.cos(a) * 0.05, y0 = 0.52 + Math.sin(a) * 0.05, bend = r.range(-0.5, 0.5), n = inner ? 4 : 7;
    for (let k = 0; k < n; k++) { const t = inner ? 0.35 + 0.65 * (k / (n - 1)) : 0.42 + 0.58 * (k / (n - 1)), aa = a + bend * t, x = x0 + Math.cos(aa) * L * t, y = y0 + Math.sin(aa) * L * t * 0.92, tip = k === n - 1, l = r.range(0.085, 0.125) * (tip ? 1.05 : 1), up = (0.5 - y) * 1.1 + t * 0.45 + r.range(-0.3, 0.3); out.push([x, y, aa + Math.PI / 2 + (tip ? 0 : (k % 2 ? 1 : -1) * r.range(0.6, 1.1)), l, up]); } }
  out.sort((p, q) => p[4] - q[4]); const T = tones.length; g.strokeStyle = 'rgb(52,42,30)'; out.forEach(([x, y, a, l], i) => { const k = clamp((i / out.length) * T + r.range(-1.1, 1.1), 0, T - 1) | 0; stamp(g, tones[k], x * S, y * S, a, l * S, l * S * 0.56); }); return c;
}
function paintPinnate(S, r, { pairs, base, lite, prof, w0, droop, stem, fill = 1 }) { // palm and fern fronds: rachis up the middle, base at the bottom
  const c = canvas(S), g = c.getContext('2d'); g.translate(S / 2, S); g.scale(S, -S);
  for (let i = 0; i < pairs; i++) { const t = 0.04 + 0.94 * (i / pairs), len = prof(t) * 0.49; for (const s of [-1, 1]) { const rise = lerp(0.12, 0.34, t) * len * 1.6 + r.range(-0.012, 0.012), w = w0 * (0.6 + 0.5 * prof(t)), tx = s * len * r.range(0.93, 1), ty = Math.min(0.995, t + rise), k = r.range(0.82, 1.12);
    const gr = g.createLinearGradient(0, t, tx, ty); gr.addColorStop(0, rgb(base, 0.72 * k)); gr.addColorStop(0.75, rgb(base, 1.1 * k)); gr.addColorStop(1, rgb(lite, k)); g.fillStyle = gr; g.beginPath(); g.moveTo(0, t - w * 0.5); g.quadraticCurveTo(tx * 0.5, (t + ty) / 2 - w * (0.75 + droop), tx, ty); g.quadraticCurveTo(tx * 0.5, (t + ty) / 2 + w * (0.75 - droop) * fill, 0, t + w * 0.5); g.fill();
    g.strokeStyle = rgb(lite, 1.05, 0.6); g.lineWidth = w * 0.12; g.beginPath(); g.moveTo(0, t); g.quadraticCurveTo(tx * 0.5, (t + ty) / 2 - w * droop, tx, ty); g.stroke(); } }
  g.strokeStyle = rgb(stem); g.lineWidth = 0.018; g.beginPath(); g.moveTo(0, 0); g.lineTo(0, 0.6); g.stroke(); g.lineWidth = 0.009; g.beginPath(); g.moveTo(0, 0.55); g.lineTo(0, 0.98); g.stroke(); return c;
}
function paintBig(S, r, ear) { // banana paddle (torn edges) or elephant ear
  const c = canvas(S), g = c.getContext('2d'); g.translate(S / 2, S); g.scale(S, -S); const base = ear ? [52, 100, 42] : [84, 126, 44], lite = ear ? [96, 140, 68] : [168, 188, 92];
  const hw = ear ? (t) => 0.5 * Math.pow(Math.sin(Math.PI * Math.pow(clamp(t * 0.93 + 0.07), 0.62)), 0.75) : (t) => 0.47 * Math.pow(Math.max(0, Math.sin(Math.PI * Math.pow(t, 0.8))), 0.5);
  g.beginPath(); g.moveTo(0, 0.01); for (const s of [-1, 1]) for (let i = 0; i <= 80; i++) { const k = s < 0 ? i / 80 : 1 - i / 80; const t = 0.01 + 0.985 * k; g.lineTo(s * hw(t), t); } g.closePath(); g.save(); g.clip();
  const gr = g.createLinearGradient(-0.5, 0, 0.5, 0); gr.addColorStop(0, rgb(base, 0.9)); gr.addColorStop(0.47, rgb(base, 0.7)); gr.addColorStop(0.53, rgb(base, 1)); gr.addColorStop(1, rgb(base, 1.2)); g.fillStyle = gr; g.fillRect(-0.5, 0, 1, 1);
  const n = ear ? 9 : 34; for (let i = 0; i < n; i++) { const t = ear ? 0.12 + i * 0.09 : i / n; for (const s of [-1, 1]) { g.strokeStyle = i % 2 && !ear ? rgb(base, 0.62, 0.4) : rgb(lite, 1, ear ? 0.6 : 0.45); g.lineWidth = ear ? 0.006 : 0.007; g.beginPath(); g.moveTo(0, t); g.quadraticCurveTo(s * 0.25, t + (ear ? 0.05 : 0.035), s * 0.5, t + (ear ? 0.2 : 0.11) - (ear && i < 2 ? 0.25 : 0)); g.stroke(); } } g.restore();
  for (let i = 0; i < 40; i++) { g.fillStyle = r() < 0.5 ? rgb(lite, 1, 0.08) : 'rgba(20,45,20,.10)'; g.beginPath(); g.ellipse(r.range(-0.3, 0.3), r.range(0.1, 0.8), 0.07, 0.04, r() * 3, 0, 7); g.globalCompositeOperation = 'source-atop'; g.fill(); g.globalCompositeOperation = 'source-over'; } g.strokeStyle = rgb(lite, 1.05); g.lineWidth = ear ? 0.014 : 0.024; g.beginPath(); g.moveTo(0, 0); g.lineTo(0, 0.7); g.stroke(); g.lineWidth = 0.011; g.beginPath(); g.moveTo(0, 0.66); g.lineTo(0, 0.98); g.stroke();
  if (!ear) { g.globalCompositeOperation = 'destination-out'; for (let i = 0; i < 9; i++) { const s = r.sign(), t = r.range(0.2, 0.85), d = r.range(0.12, 0.38); g.beginPath(); g.moveTo(s * 0.52, t + 0.11); g.lineTo(s * (0.5 - d), t + 0.1 - d * 0.2); g.lineTo(s * 0.52, t + 0.11 + r.range(0.012, 0.035)); g.fill(); } } return c;
}
function paintFlower(S, r) { const c = canvas(S), g = c.getContext('2d'); g.translate(S / 2, S / 2); g.scale(S / 2, S / 2); // white-ish petals, tinted per instance
  for (let i = 0; i < 5; i++) { g.save(); g.rotate((i / 5) * 6.283); const gr = g.createLinearGradient(0, 0, 0, 1); gr.addColorStop(0, 'rgb(120,14,40)'); gr.addColorStop(0.28, 'rgb(236,214,220)'); gr.addColorStop(1, 'rgb(255,250,250)'); g.fillStyle = gr; g.beginPath(); g.moveTo(0, 0); g.bezierCurveTo(-0.62, 0.3, -0.55, 0.98, -0.06, 0.97); g.bezierCurveTo(0.42, 1.0, 0.6, 0.35, 0, 0); g.fill(); g.strokeStyle = 'rgba(150,90,110,.35)'; g.lineWidth = 0.012; for (let k = -3; k <= 3; k++) { g.beginPath(); g.moveTo(0, 0.1); g.quadraticCurveTo(k * 0.09, 0.5, k * 0.12, 0.9); g.stroke(); } g.restore(); }
  g.fillStyle = 'rgb(250,205,70)'; for (let i = 0; i < 16; i++) { g.beginPath(); g.arc(r.range(-0.09, 0.09), r.range(-0.09, 0.09), 0.03, 0, 7); g.fill(); } return c; }
function paintBlade(S, r) { const c = canvas(S), g = c.getContext('2d'); // left 3/4: ribbed green blade, right 1/4: brown twig. Fully opaque
  for (let x = 0; x < S; x++) { const u = x / S; const k = 0.86 + 0.14 * Math.sin(u * 60) + r.range(-0.05, 0.05); g.fillStyle = u < 0.72 ? rgb([86, 122, 46], k) : rgb([98, 80, 54], k); g.fillRect(x, 0, 1, S); } const v = g.createLinearGradient(0, 0, 0, S); v.addColorStop(0, 'rgba(190,180,90,.45)'); v.addColorStop(0.4, 'rgba(0,0,0,0)'); v.addColorStop(1, 'rgba(10,30,0,.3)'); g.fillStyle = v; g.fillRect(0, 0, S * 0.72, S); return c; }

/** All foliage in one sRGB texture array. Colour is bled into transparent texels so mips never fringe dark. */
export async function foliageTexture(S, yieldFn) {
  const r = rng(77), data = new Uint8Array(S * S * 4 * LAYERS.COUNT); const layers = [];
  const clouds = []; for (const sp of SPECIES.slice(0, 3)) { const tones = [0.42, 0.66, 0.95, 1.22].map((t) => { const c = canvas(S >> 2), g = c.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(paintLeaf(S >> 1, sp, r, t), 0, 0, S >> 2, S >> 2); return c; }); layers.push(paintLeaf(S, sp, r)); clouds.push(paintCloud(S, tones, r)); await yieldFn(); }
  layers.push(...clouds, paintLeaf(S, SPECIES[3], r));
  layers[LAYERS.PALM] = paintPinnate(S, r, { pairs: 54, base: [88, 118, 44], lite: [158, 164, 76], w0: 0.0098, droop: 0.4, stem: [150, 146, 78], prof: (t) => Math.pow(Math.sin(Math.PI * clamp(0.1 + 0.88 * t)), 0.55) });
  layers[LAYERS.FERN] = paintPinnate(S, r, { pairs: 30, base: [72, 122, 40], lite: [138, 172, 72], w0: 0.028, droop: 0.1, stem: [96, 92, 44], prof: (t) => Math.pow(1 - t, 0.75) * smoothstep(-0.12, 0.2, t) * 1.05 });
  layers[LAYERS.BANANA] = paintBig(S, r, false); layers[LAYERS.EAR] = paintBig(S, r, true); layers[LAYERS.FLOWER] = paintFlower(S, r); layers[LAYERS.BLADE] = paintBlade(S, r); await yieldFn();
  for (let l = 0; l < layers.length; l++) { const px = layers[l].getContext('2d').getImageData(0, 0, S, S).data; let R = 0, G = 0, B = 0, n = 0; for (let i = 0; i < px.length; i += 16) if (px[i + 3] > 200) { R += px[i]; G += px[i + 1]; B += px[i + 2]; n++; } R /= n; G /= n; B /= n;
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { const i = ((S - 1 - y) * S + x) * 4, o = (l * S * S + y * S + x) * 4, a = px[i + 3]; if (a < 40) { data[o] = R; data[o + 1] = G; data[o + 2] = B; } else { data[o] = px[i]; data[o + 1] = px[i + 1]; data[o + 2] = px[i + 2]; } data[o + 3] = a; } if (l % 5 === 4) await yieldFn(); }
  const t = new THREE.DataArrayTexture(data, S, S, LAYERS.COUNT); t.format = THREE.RGBAFormat; t.type = THREE.UnsignedByteType; t.colorSpace = THREE.SRGBColorSpace; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.generateMipmaps = true; t.anisotropy = 2; t.needsUpdate = true; return t;
}

/** Bark and rock from assets/trees-bark.webp (4 tiles: broadleaf, Elder, palm, granite; albedo above height). col = albedo, nrm = slope x,y + height + cavity. */
export async function barkTextures(ctx, yieldFn) {
  const bmp = await createImageBitmap(new Blob([await ctx.asset('trees-bark.webp')], { type: 'image/webp' }), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' }), S = bmp.height / 2, N = bmp.width / S, c = canvas(bmp.width, bmp.height), g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(bmp, 0, 0); bmp.close?.(); await yieldFn();
  const px = g.getImageData(0, 0, c.width, c.height).data, W = c.width, col = new Uint8Array(S * S * 4 * N), nrm = new Uint8Array(S * S * 4 * N), H = new Float32Array(S * S), m = S - 1;
  for (let l = 0; l < N; l++) {
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { const a = (y * W + l * S + x) * 4, o = (l * S * S + y * S + x) * 4; col[o] = px[a]; col[o + 1] = px[a + 1]; col[o + 2] = px[a + 2]; H[y * S + x] = px[((y + S) * W + l * S + x) * 4 + 1] / 255; }
    for (let y = 0; y < S; y++) { const y0 = ((y - 1) & m) * S, y1 = ((y + 1) & m) * S, yy = y * S, y3 = ((y - 5) & m) * S, y4 = ((y + 5) & m) * S;
      for (let x = 0; x < S; x++) { const o = (l * S * S + yy + x) * 4, x0 = (x - 1) & m, x1 = (x + 1) & m, h = H[yy + x], dx = (H[yy + x1] - H[yy + x0]) * 0.6 + (H[y0 + x1] - H[y0 + x0] + H[y1 + x1] - H[y1 + x0]) * 0.2, dy = (H[y1 + x] - H[y0 + x]) * 0.6 + (H[y1 + x0] - H[y0 + x0] + H[y1 + x1] - H[y0 + x1]) * 0.2;
        const cav = clamp(0.72 + (h - (H[yy + ((x - 5) & m)] + H[yy + ((x + 5) & m)] + H[y3 + x] + H[y4 + x]) * 0.25) * 1.5); nrm[o] = 127.5 + 127.5 * clamp(dx * 2, -1, 1); nrm[o + 1] = 127.5 + 127.5 * clamp(dy * 2, -1, 1); nrm[o + 2] = 255 * h; nrm[o + 3] = 255 * cav; } }
    await yieldFn(); }
  const mk = (d, srgb) => { const t = new THREE.DataArrayTexture(d, S, S, N); t.format = THREE.RGBAFormat; t.type = THREE.UnsignedByteType; if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.generateMipmaps = true; t.anisotropy = 4; t.needsUpdate = true; return t; };
  return { col: mk(col, true), nrm: mk(nrm, false) };
}

// ---------------------------------------------------------------- foliage geometry
const v3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z); const UP = v3(0, 1, 0);
/** Leaf mesh writer. aLeaf = (phase, metres from the hinge, layer, flex = how far the twig there gives way 0..1), aHinge = where the leaf hangs on its twig, n = lighting normal, ao in uv.z. */
class LeafBuf {
  constructor() { this.p = []; this.n = []; this.uv = []; this.l = []; this.h = []; this.i = []; this.at = null; }
  vert(p, n, u, v, ao, ph, d, layer, flex) { const h = this.at || p; this.h.push(h.x, h.y, h.z); this.p.push(p.x, p.y, p.z); this.n.push(n.x, n.y, n.z); this.uv.push(u, v, ao); this.l.push(ph, d, layer, flex); return this.p.length / 3 - 1; }
  /** rows: [[v, halfWidth01]...], last row width 0 = single tip vertex. Bends down by `curl` (rad) from stem to tip. */
  leaf(o, dir, nrm, len, wid, rows, { curl = 0.7, layer = 0, ao = 1, ph = 0, flex = 1, u0 = 0, u1 = 1, d0 = 0, out = null, aoBase = 0.8 } = {}) { this.at = o.clone();
    const side = v3().crossVectors(dir, nrm).normalize(), n = v3().crossVectors(side, dir).normalize(); if (out && n.dot(out) < 0) n.negate(); const p = o.clone(), d = dir.clone(); let pv = 0, prev = null;
    for (const [v, hw] of rows) { const dv = v - pv; pv = v; const a = -curl * dv; const nd = d.clone().multiplyScalar(Math.cos(a)).addScaledVector(n, Math.sin(a)); n.multiplyScalar(Math.cos(a)).addScaledVector(d, -Math.sin(a)); d.copy(nd); p.addScaledVector(d, dv * len);
      const A = ao * lerp(aoBase, 1, v), q = [], um = (u0 + u1) / 2, uh = (u1 - u0) / 2; for (const s of hw > 0 ? [-1, 1] : [0]) { const e = p.clone().addScaledVector(side, s * hw * wid), nn = n.clone().addScaledVector(side, s * 0.35).normalize(); q.push(this.vert(e, nn, um + s * hw * 2 * uh, v, A, ph, d0 + v * len, layer, flex)); }
      if (prev) { if (q.length === 2 && prev.length === 2) this.i.push(prev[0], prev[1], q[1], prev[0], q[1], q[0]); else if (q.length === 1) this.i.push(prev[0], prev[1], q[0]); else if (prev.length === 1) this.i.push(prev[0], q[1], q[0]); } prev = q; } this.at = null; }
  ribbon(a, b, w, { layer = LAYERS.BLADE, ao = 0.7, ph = 0, d0 = 0, d1 = 0, f0 = 1, f1 = 1, u0 = 0.78, u1 = 0.95, w1 = w * 0.6 } = {}) { const d = v3().subVectors(b, a), s = v3().crossVectors(d, Math.abs(d.y) > 0.8 * d.length() ? v3(1, 0, 0) : UP).normalize(), n = v3().crossVectors(s, d).normalize(); const q = [[a, -w, u0, 0, d0, f0], [a, w, u1, 0, d0, f0], [b, w1, u1, 1, d1, f1], [b, -w1, u0, 1, d1, f1]].map(([p, k, u, v, dd, ff]) => this.vert(p.clone().addScaledVector(s, k), n, u, v, ao, ph, dd, layer, ff)); this.i.push(q[0], q[1], q[2], q[0], q[2], q[3]); }
  /** Two half sheets folded along a rachis curve (points, normals). prof(v) = half width in metres. */
  folded(pts, nrms, prof, { layer, ph = 0, flex = (v) => v * v, ao = (v) => 0.7 + 0.3 * v, fold = 0.35, d = 0.25, v0 = 0, uw = 0.5 }) { const n = pts.length; let prev = null; for (let i = 0; i < n; i++) { const v = v0 + (1 - v0) * (i / (n - 1)), dir = v3().subVectors(pts[Math.min(n - 1, i + 1)], pts[Math.max(0, i - 1)]).normalize(), N = nrms[i], s = v3().crossVectors(dir, N).normalize(), w = prof(v), q = [];
      for (const k of [-1, 0, 1]) { const p = pts[i].clone().addScaledVector(s, k * w * Math.cos(fold)).addScaledVector(N, -Math.abs(k) * w * Math.sin(fold)); const nn = N.clone().addScaledVector(s, k * Math.sin(fold)).normalize(); q.push(this.vert(p, nn, 0.5 + k * uw, v, ao(v), ph, Math.abs(k) * d, layer, flex(v))); }
      if (prev) for (const [a, b] of [[0, 1], [1, 2]]) this.i.push(prev[a], prev[b], q[b], prev[a], q[b], q[a]); prev = q; } }
  build() { const g = new THREE.InstancedBufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3)); g.setAttribute('aUv', new THREE.Float32BufferAttribute(this.uv, 3)); g.setAttribute('aLeaf', new THREE.Float32BufferAttribute(this.l, 4)); g.setAttribute('aHinge', new THREE.Float32BufferAttribute(this.h, 3)); g.setIndex(this.i); g.boundingSphere = new THREE.Sphere(v3(), 1e6); g.userData.tris = this.i.length / 3; return g; }
}
const HEX = [[0, 0], [0.3, 0.44], [0.68, 0.4], [1, 0]], KITE = [[0, 0], [0.46, 0.5], [1, 0]];

/** The unit of every broadleaf crown: a leafy twig about 0.95 m long that grows along +Z with its leaves facing +Y. Every leaf is its own little
 *  opaque mesh with its own hinge: no cards, nothing to cut out, so nothing is painted twice. Levels keep a subset of the same leaves, larger. */
function sprayLeaves() {
  const r = rng(3), out = [], tw = [[v3(0, 0, 0), v3(0, 0.02, 1).normalize(), 0.72]], main = (t) => v3(0.035 * Math.sin(t * 5), 0.05 * Math.sin(t * 2.6) - 0.09 * t * t, 0.78 * t);
  for (let i = 0; i < 7; i++) { const t = 0.14 + i * 0.112, sd = i % 2 ? 1 : -1, a = lerp(1.0, 0.55, t); tw.push([main(t), v3(sd * Math.sin(a), r.range(-0.12, 0.3), Math.cos(a)).normalize(), lerp(0.46, 0.24, t)]); }
  tw.forEach(([o, d, l], k) => { const n = k ? 6 : 8; for (let i = 0; i < n; i++) { const t = k ? 0.25 + 0.75 * (i / (n - 1)) : 0.2 + 0.8 * (i / (n - 1)), p = k ? o.clone().addScaledVector(d, l * t) : main(t), sd = i % 2 ? 1 : -1, tip = i === n - 1, side = v3().crossVectors(UP, d).normalize();
    const dir = d.clone().multiplyScalar(tip ? 1 : 0.6).addScaledVector(side, tip ? 0 : sd * 0.85).add(v3(r.range(-0.25, 0.25), r.range(-0.42, 0.12), r.range(-0.25, 0.25))).normalize(), nn = v3(r.range(-0.42, 0.42), 1, r.range(-0.42, 0.42)).normalize(); out.push({ p, dir, nn, len: r.range(0.135, 0.185) * (tip ? 1.1 : 1), ph: r(), curl: r.range(0.35, 1.0), key: r(), t: clamp(p.z / 0.85) }); } });
  return { tw, main, leaves: out.sort((a, b) => a.key - b.key) }; }
const SPRAY = sprayLeaves(), bendy = (z) => { const t = clamp(z / 0.85); return t * (0.35 + 0.65 * t); };
function spray(n, grow, rows, twigs) {
  const b = new LeafBuf(), { tw, main, leaves } = SPRAY;
  if (twigs) { for (let i = 0; i < 3; i++) { const a = main(i / 3), e = main((i + 1) / 3); b.ribbon(a, e, 0.010 - i * 0.0022, { ao: 0.62, f0: bendy(a.z), f1: bendy(e.z) }); } for (const [o, d, l] of tw.slice(1)) { const e = o.clone().addScaledVector(d, l); b.ribbon(o, e, 0.0055, { ao: 0.62, f0: bendy(o.z), f1: bendy(e.z) }); } }
  for (const L of leaves.slice(0, n)) b.leaf(L.p, L.dir, L.nn, L.len * grow, L.len * grow * 0.6, rows, { curl: L.curl, layer: 0, ph: L.ph, flex: bendy(L.p.z), out: UP, ao: lerp(0.7, 1, L.t), aoBase: 0.8 }); return b.build(); }
/** Ivy: a patch of leaves lying on the bark (+Y = away from it, +Z = up the trunk). The five-pointed outline is geometry too. */
const IVY = [[0, 0.02], [0.40, -0.10], [0.36, 0.22], [0.56, 0.42], [0.22, 0.52], [0, 1], [-0.22, 0.52], [-0.56, 0.42], [-0.36, 0.22], [-0.40, -0.10]];
function ivyLeaf(b, o, dir, nrm, len, ph, flex, full) {
  const s = v3().crossVectors(dir, nrm).normalize(), n = v3().crossVectors(s, dir).normalize(); if (n.y < 0) n.negate(); b.at = o.clone(); const P = full ? IVY : [IVY[0], IVY[3], IVY[5], IVY[7]];
  const q = P.map(([x, y]) => b.vert(o.clone().addScaledVector(s, x * len * 0.95).addScaledVector(dir, y * len).addScaledVector(n, 0.012 - Math.abs(x) * 0.05 - y * y * 0.02), n.clone().addScaledVector(s, x * 0.5).normalize(), 0.5 + x * 0.62, clamp(0.12 + y * 0.8), 0.95, ph, Math.max(0.01, y * len), LAYERS.IVY, flex)); for (let i = 1; i < q.length - 1; i++) b.i.push(q[0], q[i], q[i + 1]); b.at = null; }
function ivy(n, grow, full) { const r = rng(41), b = new LeafBuf(); 
  for (let i = 0; i < n; i++) { const a = i * 2.4, d = 0.05 + 0.17 * Math.sqrt((i + 0.5) / n); ivyLeaf(b, v3(Math.cos(a) * d, r.range(0.02, 0.05), Math.sin(a) * d * 1.2), v3(Math.cos(a) * 0.8 + r.range(-0.4, 0.4), r.range(-0.05, 0.25), -0.75 + r.range(-0.4, 0.5)).normalize(), v3(r.range(-0.3, 0.3), 1, r.range(-0.25, 0.35)).normalize(), r.range(0.075, 0.13) * grow, r(), 0.12, full); } return b.build(); }
function cloudLOD2(n, quad) { const r = rng(8), b = new LeafBuf(); for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI + r.range(-0.2, 0.2), N = v3(Math.cos(a), i === 0 ? 2.2 : r.range(0.25, 0.9), Math.sin(a)).normalize(), X = v3().crossVectors(UP, N).normalize(), Y = v3().crossVectors(N, X), c = N.clone().multiplyScalar(0.12), ph = (i + 0.5) / n; const q = []; for (const [x, y] of quad ? [[-0.86, -0.86], [0.86, -0.86], [0.86, 0.86], [-0.86, 0.86]] : [[0, -1], [0.95, -0.5], [0.95, 0.5], [0, 1], [-0.95, 0.5], [-0.95, -0.5]]) { const k = 1.12, p = c.clone().addScaledVector(X, x * k).addScaledVector(Y, y * k), nn = p.clone().normalize().add(v3(0, 0.55, 0)).normalize(); q.push(b.vert(p, nn, 0.5 + x * 0.5, 0.5 + y * 0.5, lerp(0.72, 1, (y + 1) / 2), ph, 0.12, LAYERS.CLOUD, 1)); } for (let k = 1; k < q.length - 1; k++) b.i.push(q[0], q[k], q[k + 1]); } return b.build(); }

/** Palm frond, 3.3 m long, growing along +Z from the origin and arching down. */
const FROND_L = 3.3; function frondCurve(n) { const pts = [], ns = []; let a = 0.42; const p = v3(); for (let i = 0; i < n; i++) { pts.push(p.clone()); ns.push(v3(0, Math.cos(a), -Math.sin(a))); const st = FROND_L / (n - 1); a -= (1.42 / (n - 1)) * (0.5 + 1 * (i / n)); p.y += Math.sin(a) * st; p.z += Math.cos(a) * st; } return [pts, ns]; }
function palmLOD0(pairs) { const r = rng(6), b = new LeafBuf(), [P, N] = frondCurve(25); const at = (s, A, o) => { const f = s * 24, i = Math.min(23, Math.floor(f)); return o.copy(A[i]).lerp(A[i + 1], f - i); }; const fx = (s) => s * s;
  for (let i = 0; i < 9; i++) { const s0 = i / 9, s1 = (i + 1) / 9; b.ribbon(at(s0, P, v3()), at(s1, P, v3()), lerp(0.075, 0.012, Math.pow(s0, 0.4)), { u0: 0.25, u1: 0.5, ao: 0.85, f0: fx(s0), f1: fx(s1), w1: lerp(0.075, 0.012, Math.pow(s1, 0.4)) }); }
  const o = v3(), n = v3(), q = v3(); for (let i = 0; i < pairs; i++) { const s = 0.17 + 0.82 * (i / (pairs - 1)); at(s, P, o); at(s, N, n); at(Math.min(1, s + 0.04), P, q).sub(at(s - 0.04, P, v3())).normalize(); const len = 0.92 * Math.pow(Math.sin(Math.PI * clamp(0.14 + 0.8 * ((s - 0.17) / 0.83))), 0.6) + 0.05; for (const sd of [-1, 1]) { const dir = v3(sd, 0, 0).addScaledVector(q, lerp(0.35, 1.3, s) + r.range(-0.12, 0.12)).addScaledVector(n, r.range(0.05, 0.4)).normalize(); const L = len * r.range(0.88, 1.06); b.leaf(o.clone().addScaledVector(v3(sd, 0, 0), 0.01), dir, n.clone().addScaledVector(v3(sd, 0, 0), -0.25).normalize(), L, 0.062, [[0, 0.3], [0.42, 0.5], [1, 0]], { curl: r.range(0.9, 1.5), layer: LAYERS.BLADE, u0: 0.08 + r() * 0.3, u1: 0.4 + r() * 0.3, ph: r(), flex: fx(s), out: n, ao: 0.98, aoBase: 0.7 }); } } return b.build(); }
function palmStrip(n) { const b = new LeafBuf(), [P, N] = frondCurve(n); const p = P.map((x) => x.clone()); b.folded(p, N, (v) => 0.78 * Math.pow(Math.max(0.03, Math.sin(Math.PI * clamp(0.16 + 0.8 * v))), 0.6), { layer: LAYERS.PALM, fold: 0.62, d: 0.45, ao: (v) => 0.78 + 0.22 * v }); return b.build(); }

function archStrip(b, r, { az, len, el, bend, seg, w, layer, prof, fold = 0.25, base = v3(), stem = 0, ph, flexK = 1, d = 0.1, uw }) { const pts = [], ns = []; let a = el; const h = v3(Math.cos(az), 0, Math.sin(az)), p = base.clone(); if (stem) { const e = p.clone().addScaledVector(h, Math.cos(a + 0.2) * stem).add(v3(0, Math.sin(a + 0.2) * stem, 0)); b.ribbon(p, e, 0.018, { u0: 0.3, u1: 0.5, ao: 0.6, f0: 0, f1: 0.25 * flexK, w1: 0.012 }); p.copy(e); } for (let i = 0; i <= seg; i++) { pts.push(p.clone()); ns.push(h.clone().multiplyScalar(-Math.sin(a)).add(v3(0, Math.cos(a), 0))); const st = len / seg; a -= bend / seg; p.addScaledVector(h, Math.cos(a) * st); p.y += Math.sin(a) * st; } b.folded(pts, ns, (v) => w * (prof ? prof(v) : 1), { layer, ph, fold, d, uw, flex: (v) => (stem ? 0.25 + 0.75 * v * v : v * v) * flexK, ao: (v) => 0.5 + 0.5 * Math.sqrt(v) }); }
function fern(nf, seg) { const r = rng(12), b = new LeafBuf(); for (let i = 0; i < nf; i++) archStrip(b, r, { az: i * 2.4 + r.range(-0.2, 0.2), len: r.range(0.85, 1.15), el: r.range(0.75, 1.25), bend: r.range(1.3, 1.9), seg, w: 0.25, layer: LAYERS.FERN, ph: r(), prof: (v) => 1 - 0.55 * v, uw: 0.5, flexK: 0.35 }); const g = b; return g.build(); }
function bigleaf(seg, layer, n) { const r = rng(layer), b = new LeafBuf(), ear = layer === LAYERS.EAR; for (let i = 0; i < n; i++) { const el = ear ? r.range(0.9, 1.35) : r.range(1.0, 1.45); archStrip(b, r, { az: i * 2.4 + r.range(-0.3, 0.3), len: ear ? r.range(0.42, 0.66) : r.range(1.2, 1.7), el, bend: ear ? r.range(1.9, 2.6) : r.range(1.1, 1.7), seg, w: ear ? 0.24 : 0.24, layer, stem: ear ? r.range(0.5, 1) : r.range(0.4, 0.9), fold: ear ? 0.2 : 0.3, ph: r(), flexK: 0.4, d: 0.05 }); } return b.build(); }
function flowers(n) { const r = rng(21), b = new LeafBuf(); for (let i = 0; i < n; i++) { const az = i * 2.39996 + 0.6, yy = 0.95 - 0.8 * ((i + 0.5) / n), rr = Math.sqrt(1 - yy * yy), N = v3(Math.cos(az) * rr, yy, Math.sin(az) * rr), c = N.clone().multiply(v3(0.66, 0.46, 0.66).multiplyScalar(r.range(0.9, 1.06))).add(v3(0, 0.2, 0)), X = v3().crossVectors(UP, N).normalize(), Y = v3().crossVectors(N, X), R = r.range(0.055, 0.085), ph = r(); const m = b.vert(c, N, 0.5, 0.5, 0.9, ph, 0, LAYERS.FLOWER, 1), q = []; for (let k = 0; k < 6; k++) { const a = (k / 6) * 6.283, p = c.clone().addScaledVector(X, Math.cos(a) * R).addScaledVector(Y, Math.sin(a) * R).addScaledVector(N, 0.028); q.push(b.vert(p, N, 0.5 + Math.cos(a) * 0.55, 0.5 + Math.sin(a) * 0.55, 1, ph, 0.06, LAYERS.FLOWER, 1)); } for (let k = 0; k < 6; k++) b.i.push(m, q[k], q[(k + 1) % 6]); } return b.build(); }
/** A hanging strand of ivy, 3.2 units long before scaling. */
function vine(n, seg, full) { const r = rng(31), b = new LeafBuf(), L = 3.2, X = (t) => 0.10 * Math.sin(t * 5), Z = (t) => 0.09 * Math.cos(t * 4) - 0.09, f = (t) => t * (0.25 + 0.75 * t);
  for (let i = 0; i < seg; i++) { const t = i / seg, u = (i + 1) / seg; b.ribbon(v3(X(t), -t * L, Z(t)), v3(X(u), -u * L, Z(u)), 0.013, { w1: 0.011, f0: f(t), f1: f(u), ao: 0.7 }); }
  for (let i = 0; i < n; i++) { const t = (i + r()) / n, a = r() * 6.28; ivyLeaf(b, v3(X(t), -t * L, Z(t)), v3(Math.cos(a), r.range(-1.3, -0.3), Math.sin(a)).normalize(), v3(Math.cos(a) * 0.7, 0.7, Math.sin(a) * 0.7).normalize(), r.range(0.2, 0.32) * (full ? 1 : 1.5) * lerp(1.1, 0.7, t), r(), f(t), full); } return b.build(); }

/** kind -> levels of detail {g: geometry, card: needs alpha cut-out} and the distances (m, scaled by quality) where one hands over to the next.
 *  far = the last level is one card clump per GROUP of sprays; shadow = level used by the shadow pass, -1 none. */
export function foliageKinds(q) {
  const hi = q.tier === 'high', lo = q.tier === 'low', G = (g) => ({ g }), C = (g) => ({ g, card: true });
  return { broad: { lod: [G(spray(hi ? 50 : lo ? 26 : 38, 1, HEX, true)), G(spray(hi ? 20 : lo ? 11 : 15, 1.62, KITE)), G(spray(lo ? 5 : 7, 2.4, KITE)), C(cloudLOD2(3))], d: [7.5, 15, 34], far: true, out: 1e4, shadowLod: [G(spray(3, 3.4, KITE)), C(cloudLOD2(2, true))] },
    palm: { lod: [G(palmLOD0(lo ? 24 : 34)), C(palmStrip(7)), C(palmStrip(4))], d: [17, 46], out: 1e4, shadow: 1 },
    ivy: { lod: [G(ivy(lo ? 6 : 9, 1, true)), G(ivy(6, 1.35)), G(ivy(3, 1.9))], d: [6.5, 16], out: 46, shadow: -1 },
    vine: { lod: [G(vine(22, 7, true)), G(vine(13, 3))], d: [9], out: 48, shadow: -1 },
    fern: { lod: [C(fern(11, 4)), C(fern(9, 2))], d: [12], out: 58, shadow: -1 },
    banana: { lod: [C(bigleaf(5, LAYERS.BANANA, 8)), C(bigleaf(3, LAYERS.BANANA, 7))], d: [14], out: 80, shadow: 1 },
    ear: { lod: [C(bigleaf(5, LAYERS.EAR, 8)), C(bigleaf(3, LAYERS.EAR, 7))], d: [11], out: 50, shadow: -1 },
    flower: { lod: [C(flowers(14)), C(flowers(8))], d: [14], out: 70, shadow: -1 } };
}
