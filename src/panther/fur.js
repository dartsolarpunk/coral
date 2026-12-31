// The panther's coat: short, dense, silky fur with physics.
//  - GUIDES: a few hundred strands of 24 segments, simulated in fur-sim.js.
//  - CHILDREN: every drawn hair follows its three nearest guides and is pushed out of whatever touches the coat. The coat's outer surface is drawn
//    once; for each pixel the shader walks from the hair tips down to the skin in up to 12 steps, finds the hairs in the way and
//    lights the result once. The skin is drawn after it, so the depth test hides nearly all of it. A real hair is about 0.06 mm wide, far under a pixel, so hairs are blended by how much of a pixel they cover. At the
//    outline the walk leaves the coat again without meeting skin, which gives the soft see-through fringe.
//  - COLOUR: the hair carries it. Each strand takes the blue of the spot it grows from (coral-hair-1024.webp), a shade of its own, dark at the root
//    and paler at the tip. Under it lies one solid dark skin (coat.js, SKIN), which shows where the coat parts, thins out or hangs together wet.
//  - FULL COAT (fur-coat.js): thousands of parent hairs over the whole body, each with a family of thin children, cover all of that; the walked surface is only their undercoat.
//  - STRANDS: real hair curves on top of that, ribbons of 24 segments. Each has its own length, lean, curl and lock, follows its three nearest guides, and
//    is drawn where it shows: all of them up close, the long ones along the outline from further away, never less than a pixel wide.
import * as THREE from 'three';
import { patch } from '../core/shaderlib.js';
import { keepAlpha } from './whiskers.js';
import { SKIN } from './coat.js';
import { BONES, BONE_INDEX, TIPS } from './skeleton.js';
import { clamp, smoothstep } from '../core/util.js';
import { LEVELS as TIERS } from '../core/levels.js';
import { scatter, createRoots, family, CARD_HEAD, CARD_ROOT, CARD_BODY, CARD_PROJECT, CARD_CUT } from './fur-coat.js';
import { createSim, partOf, PART, SEG, REST_H, REST_T } from './fur-sim.js';

/** Numbers per graphics level: the row `fur` of core/levels.js. On High a computer (`ultra`) gets more hairs; everything else is the same. */
const LEVELS = { low: TIERS.low.fur, medium: TIERS.medium.fur, high: TIERS.high.fur }, COMPUTER = TIERS.ultra.fur;
const FAR = 15, TILE_U = 0.06, TILE_V = 0.021; // metres; size of the strand map on the skin, along and across the hair

/** The groom, one row per region of the body, as a hair artist sets it up: which bones, length in metres, `lay` = how far a hair stands off (0 = combed flat, 1 = as the solver holds it), `dense` = how close the hairs stand. */
export const GROOM = [
  { bones: /^tail([9]|1\d)/, len: 0.0205, lay: 0.55, dense: 1.1 }, { bones: /^tail/, len: 0.0165, lay: 0.46, dense: 1.1 },
  { bones: /^(head|brow|lip|lid|eye)/, len: 0.0086, lay: 0.42, dense: 2.4 }, { bones: /^jaw|^tongue/, len: 0.0092, lay: 0.46, dense: 2.2 }, { bones: /^ear/, len: 0.0050, lay: 0.36, dense: 2.2 },
  { bones: /^neck/, len: 0.0175, lay: 0.46, dense: 1.1 }, { bones: /^(chest|spine|hips)/, len: 0.0155, lay: 0.40, dense: 1 }, { bones: /^(scapula|humerus|femur)/, len: 0.0140, lay: 0.40, dense: 1 },
  { bones: /^(radius|tibia)/, len: 0.0102, lay: 0.40, dense: 1.25 }, { bones: /^(carpus|tarsus)/, len: 0.0074, lay: 0.38, dense: 1.6 }, { bones: /^[fh]\d|^dew|Toe/, len: 0.0052, lay: 0.36, dense: 1.9 }, { bones: /./, len: 0.0140, lay: 0.42, dense: 1 },
];
const ROW = BONES.map((b) => GROOM.find((g) => g.bones.test(b[0]))), LEN = ROW.map((g) => g.len);

/** The two halves of the body share the texture, mirrored: give each half its own vertices along the middle, so the texture frame never flips inside a triangle. */
function unmirror(geo) {
  const U = geo.attributes.uv, n = U.count, ix = geo.index.array.slice(), hand = new Int8Array(n), twin = new Map(), add = []; for (let i = 0; i < ix.length; i += 3) { const [a, b, c] = [ix[i], ix[i + 1], ix[i + 2]], D = (U.getX(b) - U.getX(a)) * (U.getY(c) - U.getY(a)) - (U.getX(c) - U.getX(a)) * (U.getY(b) - U.getY(a)), h = D < 0 ? -1 : 1; for (let k = 0; k < 3; k++) { const v = ix[i + k]; if (!hand[v]) hand[v] = h; else if (hand[v] !== h) { let t = twin.get(v); if (t === undefined) { t = n + add.length; twin.set(v, t); add.push(v); } ix[i + k] = t; } } }
  const g = new THREE.BufferGeometry(); for (const k of ['position', 'normal', 'uv', 'skinIndex', 'skinWeight', 'aBake']) { const q = geo.attributes[k], s = q.itemSize, A = new q.array.constructor((n + add.length) * s); A.set(q.array); add.forEach((v, i) => { for (let e = 0; e < s; e++) A[(n + i) * s + e] = q.array[v * s + e]; }); g.setAttribute(k, new THREE.BufferAttribute(A, s, q.normalized)); } g.setIndex(new THREE.BufferAttribute(ix, 1)); g.boundingSphere = geo.boundingSphere; g.boundingBox = geo.boundingBox; return g;
}
/** Bare skin of the face, read from the coat's own colours: nose leather, lid rims, lips and gums are dark gray or pink where fur is blue. Works for any head. -> {at: [x,y,z,...], nose: [x,y,z]} in the rest pose. */
function findLeather(geo, map, eyes) {
  const at = [], nose = [0, 0, 0], P = geo.attributes.position, U = geo.attributes.uv, si = geo.attributes.skinIndex, S = 1024; let n = 0; try {
    const cv = document.createElement('canvas'); cv.width = cv.height = S; const c2 = cv.getContext('2d', { willReadFrequently: true }); c2.drawImage(map.image, 0, 0, S, S); const D = c2.getImageData(0, 0, S, S).data, seen = new Set(), px = (u) => Math.min(S - 1, Math.max(0, Math.floor((u - Math.floor(u)) * S)));
    for (let i = 0; i < P.count; i++) { const x = P.getX(i), y = P.getY(i), z = P.getZ(i); if (z < 0.6 || (z < 0.78 && y > 0.775) || partOf(si.getX(i)) !== PART.head) continue; // the hollow of the ear is dark blue, but not bare
      if (Math.abs(x) > 0.017 && y > (z < 0.9 ? 0.665 : 0.670) && y < (Math.abs(x) > 0.022 ? 0.709 : 0.7035) && z > 0.82) continue; // nor are the dark spots her whiskers grow from
      const o = (px(U.getY(i)) * S + px(U.getX(i))) * 4, R = D[o], G = D[o + 1], B = D[o + 2]; if (!(B < 112 && B - G < 36) && !(R > B * 0.8 && R > 60)) continue;
      const k = `${Math.round(x * 400)},${Math.round(y * 400)},${Math.round(z * 400)}`; if (seen.has(k)) continue; seen.add(k); at.push(x, y, z); if (Math.abs(x) < 0.03 && R < B && !eyes.some((e) => Math.hypot(Math.abs(x) - e[0], y - e[1], z - e[2]) < 0.04)) { nose[0] += x; nose[1] += y; nose[2] = Math.max(nose[2], z); n++; } } // one point per 2.5 mm
  } catch (e) { console.warn('fur: coat colours not readable', e); }
  return { at: new Float32Array(at), nose: n > 8 ? [0, nose[1] / n, nose[2]] : [TIPS.nose[0], TIPS.nose[1], TIPS.nose[2] - 0.02] };
}
/** Per vertex: hair length and the way it lies. The coat's texture charts run along the hair, so +u is the lie; seams are averaged. */
function groom(geo, eyes, bare) {
  const P = geo.attributes.position, N = geo.attributes.normal, U = geo.attributes.uv, si = geo.attributes.skinIndex, sw = geo.attributes.skinWeight, ao = geo.attributes.aBake, ix = geo.index.array, n = P.count, len = new Float32Array(n), comb = new Float32Array(n * 3), part = new Uint16Array(n), tan = new Float32Array(n * 4), curv = new Float32Array(n * 3), at = new Map(), rep = new Uint32Array(n), lie = new Float32Array(n * 3), lay = new Float32Array(n), dense = new Float32Array(n);
  for (let i = 0; i < n; i++) { const k = `${Math.round(P.getX(i) * 5e3)},${Math.round(P.getY(i) * 5e3)},${Math.round(P.getZ(i) * 5e3)}`; if (!at.has(k)) at.set(k, i); rep[i] = at.get(k); }
  let area = 0, uvArea = 0; for (let i = 0; i < ix.length; i += 3) { const a = ix[i], b = ix[i + 1], c = ix[i + 2], x1 = P.getX(b) - P.getX(a), y1 = P.getY(b) - P.getY(a), z1 = P.getZ(b) - P.getZ(a), x2 = P.getX(c) - P.getX(a), y2 = P.getY(c) - P.getY(a), z2 = P.getZ(c) - P.getZ(a), u1 = U.getX(b) - U.getX(a), v1 = U.getY(b) - U.getY(a), u2 = U.getX(c) - U.getX(a), v2 = U.getY(c) - U.getY(a), D = u1 * v2 - u2 * v1; area += Math.hypot(y1 * z2 - z1 * y2, z1 * x2 - x1 * z2, x1 * y2 - y1 * x2); uvArea += Math.abs(D); if (Math.abs(D) < 1e-11) continue; const s = Math.sign(D); for (const q of [a, b, c]) { tan[q * 4] += (x1 * v2 - x2 * v1) * s; tan[q * 4 + 1] += (y1 * v2 - y2 * v1) * s; tan[q * 4 + 2] += (z1 * v2 - z2 * v1) * s; tan[q * 4 + 3] += D; } for (const q of [a, b, c]) { const r = rep[q] * 3; comb[r] += (x1 * v2 - x2 * v1) * s; comb[r + 1] += (y1 * v2 - y2 * v1) * s; comb[r + 2] += (z1 * v2 - z2 * v1) * s; } }
  for (let pass = 0; pass < 3; pass++) { const o = comb.slice(); for (let i = 0; i < ix.length; i += 3) for (let k = 0; k < 3; k++) { const a = rep[ix[i + k]] * 3, b = rep[ix[i + (k + 1) % 3]] * 3, l = 0.25 / (Math.hypot(o[b], o[b + 1], o[b + 2]) || 1) * Math.hypot(o[a], o[a + 1], o[a + 2]); comb[a] += o[b] * l; comb[a + 1] += o[b + 1] * l; comb[a + 2] += o[b + 2] * l; } }
  for (let i = 0; i < n; i++) {
    const r = rep[i] * 3, nx = N.getX(i), ny = N.getY(i), nz = N.getZ(i); let x = comb[r], y = comb[r + 1], z = comb[r + 2]; let d = x * nx + y * ny + z * nz; x -= d * nx; y -= d * ny; z -= d * nz; let l = Math.hypot(x, y, z); if (l < 1e-9) { x = ny * nx; y = ny * ny - 1; z = ny * nz; l = Math.hypot(x, y, z) || 1; } lie[i * 3] = x / l; lie[i * 3 + 1] = y / l; lie[i * 3 + 2] = z / l;
    { let x = tan[i * 4], y = tan[i * 4 + 1], z = tan[i * 4 + 2]; const D = tan[i * 4 + 3], m = Math.hypot(x, y, z) / (Math.abs(D) || 1), e = x * nx + y * ny + z * nz; x -= e * nx; y -= e * ny; z -= e * nz; const q = 1 / (Math.hypot(x, y, z) || 1); tan[i * 4] = x * q; tan[i * 4 + 1] = y * q; tan[i * 4 + 2] = z * q; tan[i * 4 + 3] = clamp(m, 0.7, 2.4) * (D < 0 ? -1 : 1); }
    let L = 0, top = 0, tw = -1; for (let k = 0; k < 4; k++) { const w = sw.getComponent(i, k), b = si.getComponent(i, k); L += w * LEN[b]; lay[i] += w * ROW[b].lay; dense[i] += w * ROW[b].dense; if (w > tw) { tw = w; top = b; } } part[i] = partOf(top); const px = P.getX(i), py = P.getY(i), pz = P.getZ(i);
    const nose = Math.hypot(px, py - bare.nose[1], (pz - bare.nose[2]) * 0.8); if (pz > 0.6) { L *= 0.30 + 0.70 * smoothstep(0.03, 0.16, nose); // shorter on the muzzle
      if (part[i] === PART.head) { let d = 0.02 * 0.02; const A = bare.at; for (let q = 0; q < A.length; q += 3) { const x = A[q] - px, y = A[q + 1] - py, z = A[q + 2] - pz, e = x * x + y * y + z * z; if (e < d) d = e; } L *= smoothstep(0.0006, 0.007, Math.sqrt(d)); } } // none on the nose, lids and lips
    for (const e of eyes) L *= smoothstep(0.0158, 0.0225, Math.hypot(Math.abs(px) - e[0], py - e[1], pz - e[2]));
    if (ao) { const a = ao.getX(i); L *= pz < 0.6 ? 0.62 + 0.38 * smoothstep(0.08, 0.42, a) : smoothstep(0.12, 0.42, a) * 0.85 + 0.15 * smoothstep(0.05, 0.12, a); } // shorter in folds and between the toes, but never bare there
    if (py < 0.03 && ny < -0.45) L = 0; // mouth and pads stay bare
    if (Math.abs(pz) < 0.4 && ny < -0.3 && py > 0.3) { const e = smoothstep(0.3, 0.7, -ny); L *= 1 + 0.35 * e; lay[i] += 0.14 * e; } // belly
    if (pz > 0.3 && pz < 0.62 && py < 0.62 && nz > 0.1) { L *= 1.25; lay[i] += 0.10; } // throat and chest
    if (Math.abs(px) > 0.055 && py < 0.73 && py > 0.6 && pz > 0.68 && pz < 0.8) { L *= 1.3; lay[i] += 0.06; } // cheeks
    len[i] = L;
  }
  // how much the skin curves in every direction, in the texture frame: tells the shader where a ray leaves the coat again
  const M = new Float64Array(n * 9); for (let i = 0; i < ix.length; i += 3) for (let k = 0; k < 3; k++) for (const [a, b] of [[ix[i + k], ix[i + (k + 1) % 3]], [ix[i + (k + 1) % 3], ix[i + k]]]) { const x = P.getX(b) - P.getX(a), y = P.getY(b) - P.getY(a), z = P.getZ(b) - P.getZ(a), nx = N.getX(a), ny = N.getY(a), nz = N.getZ(a), l2 = x * x + y * y + z * z; if (l2 < 1e-9) continue; const tx = tan[a * 4], ty = tan[a * 4 + 1], tz = tan[a * 4 + 2], h = Math.sign(tan[a * 4 + 3]), bx = (ny * tz - nz * ty) * h, by = (nz * tx - nx * tz) * h, bz = (nx * ty - ny * tx) * h; let c = x * tx + y * ty + z * tz, d = x * bx + y * by + z * bz; const l = Math.hypot(c, d) || 1; c /= l; d /= l; const kn = clamp(-2 * (x * nx + y * ny + z * nz) / l2, -40, 55), o = a * 9, A = c * c, B = 2 * c * d, C = d * d; M[o] += A * A; M[o + 1] += A * B; M[o + 2] += A * C; M[o + 3] += B * B; M[o + 4] += B * C; M[o + 5] += C * C; M[o + 6] += A * kn; M[o + 7] += B * kn; M[o + 8] += C * kn; }
  for (let i = 0; i < n; i++) { const o = i * 9, a = M[o] + 0.02, b = M[o + 1], c = M[o + 2], d = M[o + 3] + 0.02, e = M[o + 4], f = M[o + 5] + 0.02, x = M[o + 6], y = M[o + 7], z = M[o + 8], D = a * (d * f - e * e) - b * (b * f - c * e) + c * (b * e - c * d) || 1; curv[i * 3] = (x * (d * f - e * e) - b * (y * f - e * z) + c * (y * e - d * z)) / D; curv[i * 3 + 1] = (a * (y * f - e * z) - x * (b * f - c * e) + c * (b * z - y * c)) / D; curv[i * 3 + 2] = (a * (d * z - y * e) - b * (b * z - y * c) + x * (b * e - c * d)) / D; }
  for (let pass = 0; pass < 3; pass++) { const o = curv.slice(), w = new Float32Array(n).fill(1); for (let i = 0; i < ix.length; i += 3) for (let k = 0; k < 3; k++) { const a = ix[i + k], b = ix[i + (k + 1) % 3]; for (let e = 0; e < 3; e++) curv[a * 3 + e] += o[b * 3 + e]; w[a]++; } for (let i = 0; i < n; i++) for (let e = 0; e < 3; e++) curv[i * 3 + e] /= w[i]; }
  return { len, comb: lie, part, tan, curv, lay, dense };
}
/** Strand map, u along the hair: r = how long the hair at this spot is, g = its shade, ba = direction to the middle of its tuft. */
function strandTexture(rand, S = 512) {
  const h = new Float32Array(S * S), g = new Float32Array(S * S).fill(0.5), W = S - 1;
  /** Soft streaks along u, 0..1 with mean 0.5: locks of hair of one length and shade. */
  const streaks = (count, lu, lv) => { const f = new Float32Array(S * S); for (let i = 0; i < count; i++) { const x = rand() * S, y = rand() * S, a = lu * (0.6 + 0.8 * rand()), b = lv * (0.6 + 0.8 * rand()), k = rand() - 0.5, sl = (rand() - 0.5) * 0.12, A = Math.ceil(a), B = Math.ceil(b + A * 0.06); for (let v = -B; v <= B; v++) for (let u = -A; u <= A; u++) { const q = (v - sl * u) / b, d = (u / a) ** 2 + q * q; if (d < 1) f[((Math.floor(y) + v) & W) * S + ((Math.floor(x) + u) & W)] += k * (1 - d) ** 2; } } let m = 0, s = 0; for (const v of f) m += v; m /= S * S; for (const v of f) s += (v - m) ** 2; s = Math.sqrt(s / (S * S)); for (let i = 0; i < S * S; i++) f[i] = clamp(0.5 + (f[i] - m) / s * 0.21); return f; };
  const lock = streaks(520, 62, 13), fine = streaks(3600, 46, 4.2), shade = streaks(300, 90, 24);
  for (let i = 0; i < 24000; i++) { const x = rand() * S, y = rand() * S, o0 = Math.floor(y) * S + Math.floor(x), H = clamp(0.12 + 0.42 * lock[o0] + 0.3 * fine[o0] + 0.34 * rand() * rand() + 0.12 * rand()), t = clamp(0.3 * rand() + 0.2 * shade[o0] + 0.75 * fine[o0] - 0.13), ru = 6 + rand() * 6, rv = 0.85 + rand() * 0.6, sl = (rand() - 0.5) * 0.1; for (let b = -2; b <= 2; b++) for (let a = -12; a <= 12; a++) { const X = Math.floor(x) + a, Y = Math.floor(y) + b, d = ((X + 0.5 - x) / ru) ** 2 + ((Y + 0.5 - y - sl * a) / rv) ** 2; if (d > 1) continue; const v = H * Math.sqrt(1 - d), o = ((Y & W) * S) + (X & W); if (v > h[o]) { h[o] = v; g[o] = t; } } }
  const d = new Uint8Array(S * S * 4), nu = 9, nv = 11, cs = []; for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) cs.push([(i + 0.5 + (rand() - 0.5) * 0.8 + (j & 1) * 0.5) * S / nu, (j + 0.5 + (rand() - 0.5) * 0.8) * S / nv]);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { let bd = 1e9, bx = 0, by = 0; const J = Math.floor(y / S * nv), I = Math.floor(x / S * nu); for (let b = -1; b <= 1; b++) for (let a = -2; a <= 1; a++) { const c = cs[((J + b + nv) % nv) * nu + ((I + a + nu) % nu)]; let dx = c[0] - x, dy = c[1] - y; dx -= Math.round(dx / S) * S; dy -= Math.round(dy / S) * S; const e = dx * dx + dy * dy; if (e < bd) { bd = e; bx = dx; by = dy; } } const o = (y * S + x), q = o * 4; d[q] = h[o] * 255; d[q + 1] = g[o] * 255; d[q + 2] = clamp(bx / 128 + 0.5) * 255; d[q + 3] = clamp(by / 128 + 0.5) * 255; }
  const t = new THREE.DataTexture(d, S, S); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.generateMipmaps = true; t.anisotropy = 4; t.needsUpdate = true; return t;
}

const VERT_HEAD = /* glsl */`
attribute vec4 aFur,aGi; attribute vec3 aGw; uniform highp sampler2D uGuide; uniform float uFurLen,uShort,uStand,uFull; uniform vec4 uPress; uniform vec4 uCapA[FUR_NEAR],uCapB[FUR_NEAR]; uniform int uCapM[FUR_NEAR],uCapN; varying float vLen,vWet,vNap;
vec3 furN,furT,gAir; vec4 gBend; vec2 gRest;
/** Length of a hair now: uFurLen lets the coat grow, uShort < 1 clips it, the long hair more than what is short already, so her face never goes bare. */
float hairLen(float L){ return L*uFurLen*mix(1.,uShort,smoothstep(.002,.012,L)); }
/** A strap round her head presses the coat flat: uPress = its plane at rest. Hairs in front of it, which lie back towards it, are held down further. */
float pressed(vec3 p){ float d=dot(p,uPress.xyz)+uPress.w; return p.y<.5?1.:mix(.3,1.,smoothstep(.006,d>0.?.026:.014,abs(d))); }
/** Where segment k of the hair that grows at p is now, relative to p. */
vec3 hairAt(vec3 p0,int k,float L){
  ivec3 g=ivec3(aGi.xyz+.5); vec4 A=texelFetch(uGuide,ivec2(k,g.x),0)*aGw.x+texelFetch(uGuide,ivec2(k,g.y),0)*aGw.y+texelFetch(uGuide,ivec2(k,g.z),0)*aGw.z; vec2 R=texelFetch(uGuide,ivec2(k,0),0).xy; R.x*=1.-.5*A.w; gAir=A.xyz;
#ifdef FUR_BLOW
  { float l=length(A.xyz); A.xyz*=FUR_BLOW/(1.+l*(FUR_BLOW-1.)*1.1); } // the full coat shows a breeze more clearly than the few guides feel it
#endif
  gBend=A; gRest=R;
  vec3 off=(furN*R.x+furT*R.y+A.xyz)*L; int part=int(aGi.w+.5);
  for(int i=0;i<FUR_NEAR;i++){ if(i>=uCapN) break; if((part&uCapM[i])==0) continue; // every drawn hair keeps out of what touches the coat
    vec4 a=uCapA[i], b=uCapB[i]; vec3 ab=b.xyz-a.xyz, q0=p0-a.xyz, p=q0+off; float q=1./max(dot(ab,ab),1e-7), h=clamp(dot(p,ab)*q,0.,1.), h0=clamp(dot(q0,ab)*q,0.,1.); vec3 d=p-ab*h; float l=max(length(d),1e-5), room=min(length(q0-ab*h0)-mix(a.w,b.w,h0),0.), pen=l-mix(a.w,b.w,h)-room; if(pen<0.) off-=d/l*pen; }
  float up=dot(off,furN), lo=.12*gRest.x*L; return off+furN*max(0.,lo-up); // nor into the skin it grows from
}`;
const VERT_SHELL = /* glsl */`
{ vLen=hairLen(aFur.w)*pressed(position); vTan=vec4(normalize((skinMatrix*vec4(aTan.xyz,0.)).xyz),aTan.w); vCurv=aCurv; furN=normalize(objectNormal); furT=normalize((skinMatrix*vec4(aFur.xyz,0.)).xyz); vec3 p0=transformed, U=normalize(vTan.xyz-furN*dot(vTan.xyz,furN)), W=cross(furN,U)*sign(aTan.w);
  vec3 a=hairAt(p0,8,vLen), b=hairAt(p0,16,vLen), c=hairAt(p0,24,vLen); vKnotA=vec4(dot(a,U),dot(a,W),dot(b,U),dot(b,W)); float top=max(dot(c,furN),dot(b,furN))*(.86-.42*uStand)*(1.-.80*uFull); // under the full coat it is the underfur: low, so every combed hair grows out of it
  vKnotB=vec3(dot(c,U),dot(c,W),max(top,1e-5)); vWet=gBend.w; vNap=dot(gBend.xyz,cross(furN,furT)-furN*.8);
  transformed+=furN*(top+.0003); vStrand=normalize(normalMatrix*(c-a+(furT+furN*.2)*1e-4)); vTan.xyz=normalize(normalMatrix*vTan.xyz); }`;
const VERT_RIBBON = /* glsl */`
{ float s=aSeg.x/${SEG}.; furN=normalize(objectNormal); furT=normalize((skinMatrix*vec4(aFur.xyz,0.)).xyz); vRib.w=dot(normalize(normalMatrix*furN),normalize(-(modelViewMatrix*vec4(transformed,1.)).xyz)); hidden=vRib.w<-.35; vWet=0.; vLen=0.; vNap=0.; vStrand=furT; // on the far side of her
  if(!hidden){ vLen=hairLen(aFur.w)*pressed(position); float id=aLock.w, id2=fract(id*57.3), id3=fract(id*131.7), s2=s*s; vec3 side=cross(furN,furT), lock=(skinMatrix*vec4(aLock.xyz,0.)).xyz;
    vec3 off=hairAt(transformed,int(aSeg.x+.5),vLen); vWet=gBend.w; vNap=dot(gBend.xyz,side-furN*.8); float dry=1.-.75*vWet, up=gRest.x*vLen;
    float fly=smoothstep(.72,1.,id2)*uAir; vec3 b=gBend.xyz*vLen;
    off-=furN*dot(off,furN)*.5*(1.-uStand); off+=furN*up*(.16+.22*id2+.5*pow(id2,9.))*dry; // most lie just over the coat, a few stand up
    off+=b*(id3-.35)*.8+furN*vLen*fly*.62*s*dry; // no two give way to the wind alike, and it blows some up
    off+=(side*sin(uTime*(11.+9.*id)+id*40.-s*2.5)+furN*.5*sin(uTime*(8.+7.*id3)+id*70.-s*2.))*vLen*s2*uAir*(.05+.12*fly)*dry; // tips flutter
    off+=(side*(id3-.5)*.7+furT*(id2-.5)*.5)*vLen*uStand*s; // ruffled after a shake
    off+=side*vLen*((id3-.5)*.34*s+sin(s*(3.+3.*id2)+id*6.28)*.045*smoothstep(0.,.4,s))*dry; // each leans and curls its own way
    off+=lock*s2*max(mix(.55,.95,gBend.w),uStand*1.3); // tips gather in locks, more so when wet, and stand as spikes after a shake
    transformed+=off+furN*.0004; float an=.88-.7*pow(s,.55); vStrand=normalize(normalMatrix*(furT*cos(an)+furN*sin(an)*(1.-.5*vWet)+side*(id3-.5)*.34+lock*(2.*s/max(vLen,.002))*.55+gBend.xyz*1.25)); } vRib.z=s; }`;
const FRAG_HEAD = /* glsl */`
uniform vec3 uSkin; uniform float uUnder,uStandF,uFull;
/** One strand's colour: the region's blue in its own shade, id 0..1. */
vec3 strandBlue(vec3 c,float id){ float k=clamp(id,0.,1.); return c*mix(vec3(.46,.43,.58),vec3(1.52,1.58,1.44),k)+vec3(.014,.034,.044)*k*k; }
varying float vLen,vWet,vNap; varying vec3 vStrand; uniform vec3 uRim; uniform float uRimPow,uGlow,uNight; vec3 hairTint,hairT,hairN; float hairId,hairAo,hairS,hairK; // hairK: 0 = bare skin, 1 = full coat, so the coat ends without an edge
#ifdef FUR_RIBBON
varying vec4 vRib;
#ifdef FUR_CARD
varying vec3 vBlue; varying vec2 vEdge; uniform float uHairs; float hairRound,hairTop; // hairTop: 0 = underfur, 1 = guard hair
#endif
#else
varying vec4 vTan,vKnotA; varying vec3 vKnotB,vCurv; uniform sampler2D uStrand;
#ifdef FUR_RELIEF
uniform sampler2D uRelief;
#endif
uniform vec2 uStrandTile; uniform int uSteps; uniform float uStand;
#endif`;
const FRAG_HAIR = /* glsl */`
#ifdef FUR_CARD
  hairK=1.; hairS=vRib.z; ${CARD_CUT}
  { vec3 c=strandBlue(vBlue,.26+.46*hairId); diffuseColor.rgb*=c*mix(.84,1.,hairTop)*mix(.86,1.05,smoothstep(0.,.9,hairS))+vec3(.003,.008,.010)*hairS; } hairAo=mix(.86,.96,hairTop*smoothstep(0.,.8,hairS));
#elif defined(FUR_RIBBON)
  hairK=1.; hairS=vRib.z; hairId=vRib.y; diffuseColor.a=vRib.x*(1.-smoothstep(.72,1.,hairS))*smoothstep(.04,.30,hairS)*mix(1.,mix(.62,1.,uStandF),smoothstep(.2,.7,vRib.w)); // soft at both ends, denser along the outline
  { vec3 c=strandBlue(texture2D(map,vMapUv).rgb,.12+.86*hairId); diffuseColor.rgb*=mix(mix(c,uSkin,.8*uUnder),c+vec3(.008,.018,.022)*hairS,smoothstep(.05,.5,hairS)); }
  hairAo=mix(.62,1.12,sqrt(hairS));
#else
  if(vLen<.0005) discard; hairK=smoothstep(.0004,.005,vLen);
  { vec3 V=normalize(vViewPosition), Nn=normalize(vNormal), Tt=normalize(vTan.xyz-Nn*dot(vTan.xyz,Nn)), Bb=cross(Nn,Tt)*sign(vTan.w); float c=max(max(dot(V,Nn),.8*dot(V,normalize(cross(dFdx(vViewPosition),dFdy(vViewPosition))))-.2),.015), m=1./max(abs(vTan.w),.5), top=max(vKnotB.z,2e-5);
    vec2 lat=-vec2(dot(V,Tt),dot(V,Bb)); float bow=max(vCurv.x*lat.x*lat.x+2.*vCurv.y*lat.x*lat.y+vCurv.z*lat.y*lat.y,.5), disc=c*c-2.*bow*top, end=disc>0.?2.*top/(c+sqrt(disc)):2.*c/bow; end=min(end,.045);
  #ifdef FUR_FRINGE
    if(disc>0.) discard;
  #endif
    // the hair's curve through segments 8, 16 and 24
    vec2 k1=vKnotA.xy*3., k2=vKnotA.zw*1.5, k3=vKnotB.xy, c1=3.*k1-3.*k2+k3, c2=(-5.*k1+8.*k2-3.*k3)*1.5, c3=(k1-2.*k2+k3)*4.5;
    vec2 tile=m*uStrandTile, base=vMapUv*uStrandTile, gx=dFdx(base)*512., gy=dFdy(base)*512.; float fa=length(gx), fb=length(gy), fine=min(fa,fb), lod=log2(max(mix(fine,max(fa,fb),.25)*.8,1e-3)), soft=mix(.05,.34,smoothstep(.7,5.,fine));
    vec2 cl=(textureLod(uStrand,base,max(lod-1.,0.)).ba-.5)*.25; float tuft=length(cl)*9., clump=max(vWet,uStand), pull=mix(.22,1.35,clump);
    int n=uSteps; float dt=end/float(n), a=0., aS=0., aT=0., aI=0., aA=0., aC=0.; vec2 aO=vec2(0.);
    for(int i=0;i<${SEG};i++){ if(i>=n||a>.97) break; float t=(float(i)+.5)*dt, z=top-c*t+.5*bow*t*t, q=clamp(z/top,0.,1.), s=q*(.55+.45*q); vec2 o=s*(c1+s*(c2+s*c3)); vec4 st=textureLod(uStrand,base+(lat*t-o)*tile+cl*pull*s*s,lod);
      float hair=st.r*1.14-tuft*max(vWet*.42,uStand*.62)*s, w=smoothstep(s-soft,s+soft,hair)*(1.-exp(-dt*mix(5200.,700.,s)))*(1.-a); a+=w; aS+=w*s; aT+=w*t; aI+=w*st.g; aO+=w*o; aA+=w*pow(s,.7); aC+=w*smoothstep(.04,.58,s); }
    float thin=(1.-smoothstep(.12,.38,c))*(1.-smoothstep(.1,.6,a)); // a glancing look that met no hair yet still sees tips, not the root
    if(disc>0.&&end<.0449){ float w=1.-a; aI+=w*.4; aT+=w*end; a=1.; } float r=1./max(a,1e-4);
  #ifdef FUR_FRINGE
    if(a>=.1||a<.02||c>=.06) discard;
  #else
    if(a<.1&&c<.06) discard; a=1.; // only the outline is see-through, not a crease
  #endif
     hairS=aS*r; hairId=aI*r;
    vec2 root=vMapUv+(lat*aT*r-aO*r*.8)*m; root.x-=(hairId-.45)*.010*hairK*m; vec3 blue=textureGrad(map,root,dFdx(vMapUv),dFdy(vMapUv)).rgb; // hairs of one lock start further up or down, so regions meet in strands, not along a line
    diffuseColor.a=a; { /* from further off single hairs melt together: the locks carry the pattern then */ vec4 mac=textureLod(uStrand,base*vec2(.23,.19),max(lod-2.,0.)); hairId=mix(.5,clamp(hairId+(mac.g-.45)*mix(.34,.95,smoothstep(1.5,6.,fine)),0.,1.),hairK); }
    { vec3 under=mix(blue,uSkin,uUnder), hair=mix(blue*(.60+.80*hairId),strandBlue(blue,hairId),uUnder); float grows=mix(hairK,smoothstep(.0004,.0024,vLen*(.55+.9*hairId)),uUnder); if(uUnder>.9&&grows<.35) discard; hairTint=diffuseColor.rgb*(1.-.28*uStand*hairK)*(1.-.10*uFull*hairK)*mix(under,hair,grows*mix(1.,mix(1.,aC*r,smoothstep(.03,.14,c)*(1.-thin)),mix(.9,.10,uFull)*uUnder)); }
    hairAo=mix(1.,mix(mix(.34,.84,uFull),1.14,mix(aA*r,.8,thin))*(1.-.10*min(tuft,1.)),hairK); }
#endif
#ifdef FUR_RIBBON
  hairTint=diffuseColor.rgb;
#endif
  hairTint*=1.+clamp(vNap*1.5*(1.-uStandF),-.42,.45)*hairK; // the nap: hair blown one way looks lighter, the other way or lifted darker, so gusts can be seen running over her from far off
  diffuseColor.rgb=hairTint*mix(.9,mix(1.05,.88,uFull),hairK)*hairAo*mix(vec3(1.),vec3(.30,.36,.48),vWet);`;
const FRAG_NORMAL = /* glsl */`#include <normal_fragment_maps>
  #ifdef FUR_RIBBON
  normal=normalize(vNormal);
  #ifdef FUR_CARD
  normal=normalize(normal+cross(normal,normalize(vStrand+1e-4))*hairRound*.35);
  #endif
  // lit like the coat it grows from, whichever way the ribbon faces
  #endif
  #if defined(FUR_RELIEF) && !defined(FUR_RIBBON)
  { vec3 T=normalize(vTan.xyz-normal*dot(vTan.xyz,normal)), B=cross(normal,T)*sign(vTan.w); vec2 q=texture2D(uRelief,vMapUv,1.5).xy*2.-1.; normal=normalize(normal+(T*q.x+B*q.y)*.85); } // folds and muscles of a sculpted coat show through the fur
  #endif
  hairN=normal; roughnessFactor=mix(roughnessFactor,.20,vWet); hairT=normalize(vStrand+1e-4+normal*(hairId-.5)*.34); normal=normalize(normal+(hairId-.5)*.25*cross(hairT,normal));`;
const FRAG_LIGHT = /* glsl */`#include <lights_fragment_end>
#if NUM_DIR_LIGHTS > 0
  { float t=dot(hairT,directionalLights[0].direction); reflectedLight.directDiffuse*=mix(1.,.44+.68*sqrt(max(1.-t*t,0.)),hairK); } // hair is brightest where the light falls across it, so wind shows as a sheen running over her
  { // silk: light glances off each hair in a cone, so highlights run across the lie (Kajiya-Kay, two shifted lobes)
    vec3 l=directionalLights[0].direction, v=normalize(vViewPosition), hh=normalize(l+v), lc=directionalLights[0].color; float ndl=dot(hairN,l);
    float full=max(dot(BRDF_Lambert(diffuseColor.rgb)*lc*max(dot(normal,l),0.),vec3(1.)),1e-5), lit=clamp(dot(reflectedLight.directDiffuse,vec3(1.))/full,0.,1.)*smoothstep(-.02,.30,ndl);
    float a=dot(normalize(hairT+hairN*.06),hh), b=dot(normalize(hairT-hairN*.16),hh), s1=pow(max(1.-a*a,0.),mix(46.,120.,vWet)), s2=pow(max(1.-b*b,0.),9.); float gl=.35+1.3*hairId*hairId;
    reflectedLight.directSpecular*=mix(.4,1.,vWet)+.6*(1.-hairK)*(1.-vWet); // the surface's own shine would look like plastic on dry hair
    reflectedLight.directSpecular+=lc*lit*hairAo*((hairTint*.75+vec3(.10,.30,.38))*s1*gl*mix(.2,1.1,vWet)*(1.-.6*pow(1.-saturate(dot(hairN,v)),3.))+(hairTint*.85+.015)*s2*.07*(.5+hairId));
    #ifdef FUR_RIBBON
    reflectedLight.directSpecular*=mix(.6,1.,vWet);
    #endif
    float back=pow(max(dot(-l,v),0.),5.)*pow(1.-abs(dot(hairN,v)),3.); reflectedLight.directDiffuse+=lc*hairTint*back*.5; } // sun through the tips
#endif`;
const FRAG_AO = /* glsl */`#include <aomap_fragment>
  { float nv=saturate(dot(hairN,normalize(vViewPosition))); vec3 wn=inverseTransformDirection(hairN,viewMatrix); float fr=pow(1.-nv,3.)*(.55+.45*wn.y); reflectedLight.indirectDiffuse*=(1.12+.35*(hairAo-1.))*vBake; reflectedLight.indirectSpecular*=hairAo*vBake*(hairTint*1.3+vec3(.10,.20,.26)*(1.+2.2*vWet))*(1.-.75*pow(1.-nv,2.)); reflectedLight.directSpecular*=vBake; reflectedLight.directDiffuse*=mix(mix(1.,vBake,.35)*mix(.8,1.,smoothstep(.25,.85,vBake)),1.,hairK);
    totalEmissiveRadiance+=uRim*fr*vBake*uRimPow*(.12+.85*uNight)+diffuseColor.rgb*(uGlow+.11*uNight); }`;
/** Sky reflected by hair: the normal that a bundle of cylinders shows to the eye, so sky and ground run along the coat like on silk. */
const SILK_ENV = THREE.ShaderChunk.lights_fragment_maps.replace('getIBLRadiance( geometryViewDir, geometryNormal, material.roughness )', 'getIBLRadiance( geometryViewDir, normalize(mix(geometryNormal,geometryViewDir-hairT*dot(geometryViewDir,hairT),.45)), material.roughness )');

export function createFur(ctx, { group, skeleton, bones, geometries: G, map, hair = map, material: skin, uniforms: MU }) {
  const rand = ctx.rng(4242), U = ctx.uniforms, eyes = [BONES[BONE_INDEX.eyeL].slice(2, 5)], uni = { /** set by a strap she wears (src/laser/headset.js): plane in the space of the unposed body, w = 9 without one */ uPress: (ctx.uniforms.uPress ||= { value: new THREE.Vector4(0, 0, 0, 9) }), uGuide: { value: null }, uStrand: { value: strandTexture(rand) }, uStrandTile: { value: new THREE.Vector2(1 / TILE_U, 1 / TILE_V) }, uFurLen: { value: 1 }, uShort: { value: 1 }, uSteps: { value: 6 }, uCapN: { value: 0 }, uPixel: { value: 0.001 }, uHairW: { value: 0.00013 }, uHairN: { value: 1 }, uAir: { value: 0 }, uStand: { value: 0 }, uStandF: { value: 0 }, uFull: { value: 0 }, uCardW: { value: 0.17 }, uReach: { value: 1 }, uHairs: { value: 7 }, uHairMap: { value: hair }, uTime: U.uTime, uRelief: { value: null }, uRim: MU.uRim, uRimPow: MU.uRimPow, uGlow: MU.uGlow, uNight: U.uNight, uSkin: { value: SKIN }, uUnder: MU.uUnder ?? { value: 0 } };
  const relief = skin?.normalMap && skin.normalMap !== MU.uFurTex?.value ? (uni.uRelief.value = skin.normalMap) : null; // a baked relief of its own, not just the tiling hair map
  const lods = [], LODS = (l) => (lods[l] ??= unmirror(G['lod' + l])), grooms = [], bare = findLeather(G.lod0, map, eyes), groomed = (l) => (grooms[l] ??= groom(LODS(l), eyes, bare)), sim = createSim(ctx, { group, skeleton, bones, skin: G.lod1 }), coats = new Map(), roots = createRoots(ctx, { skeleton, group, head: VERT_HEAD, uniforms: uni, near: LEVELS.high.near }); let lvl = 'off', cfg = null, live = null, swap = null, amount = 0, on = true, mode = 'auto';
  // ---- guides: picked farthest first, so the first N are an even spread for any N
  const base = groomed(1), skin1 = LODS(1), Pa = skin1.attributes.position.array, Na = skin1.attributes.normal.array, seeds = [];
  { const cand = []; for (let i = 0; i < base.len.length; i++) if (base.len[i] > 0.003) cand.push(i); const far = new Float32Array(cand.length).fill(1e9); let cur = 0; for (let g = 0; g < LEVELS.high.guides; g++) { const v = cand[cur] * 3; seeds.push(cand[cur]); let best = -1; for (let j = 0; j < cand.length; j++) { const w = cand[j] * 3, x = Pa[w] - Pa[v], y = Pa[w + 1] - Pa[v + 1], z = Pa[w + 2] - Pa[v + 2], d = x * x + y * y + z * z + 0.004 * (1 - (Na[w] * Na[v] + Na[w + 1] * Na[v + 1] + Na[w + 2] * Na[v + 2])); if (d < far[j]) far[j] = d; if (far[j] > best) { best = far[j]; cur = j; } } } }
  const bi = new Int32Array(8), bd = new Float32Array(8);
  /** The K guides nearest to a point, same side of the body preferred. */
  function nearest(n, x, y, z, nx, ny, nz, K, skip = -1) { bd.fill(1e9); for (let g = 0; g < n; g++) { if (g === skip) continue; const v = seeds[g] * 3, dn = nx * Na[v] + ny * Na[v + 1] + nz * Na[v + 2], a = x - Pa[v], b = y - Pa[v + 1], c = z - Pa[v + 2], f = 1 + 2.5 * (1 - dn), d = (a * a + b * b + c * c) * f * f + 1e-7; if (d >= bd[K - 1]) continue; let k = K - 1; while (k > 0 && bd[k - 1] > d) { bd[k] = bd[k - 1]; bi[k] = bi[k - 1]; k--; } bd[k] = d; bi[k] = g; } }

  // ---- material: the engine's standard surface (sun, shadows, sky and weather all come from it) with hair on top
  function material(kind, c) { const card = kind === 'card', ribbon = kind === 'guard' || card, soft = kind === 'guard' || kind === 'fringe';
    const m = new THREE.MeshStandardMaterial({ map: card ? null : hair, roughness: 0.5, metalness: 0, envMapIntensity: 1, transparent: soft, depthWrite: !soft, side: ribbon ? THREE.DoubleSide : THREE.FrontSide, forceSinglePass: true }); if (soft) keepAlpha(m); m.defines = { ...m.defines, FUR_NEAR: c.near }; if (card) { m.defines.FUR_CARD = 1; if (relief) m.defines.FUR_RELIEF = 1; } if (ribbon) m.defines.FUR_RIBBON = 1; else if (relief) m.defines.FUR_RELIEF = 1; if (kind === 'fringe') m.defines.FUR_FRINGE = 1;
    const caps = { uCapA: { value: Array.from({ length: c.near }, () => new THREE.Vector4()) }, uCapB: { value: Array.from({ length: c.near }, () => new THREE.Vector4()) }, uCapM: { value: new Array(c.near).fill(0) } }; if (!card) m.userData.caps = caps;
    patch(m, `pantherFur${c.near}${kind}${relief ? 'r' : ''}`, card ? { ...uni, uR0: roots.tex[0], uR1: roots.tex[1], uR2: roots.tex[2] } : { ...uni, ...caps }, (s) => {
      if (card) s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>\n${CARD_HEAD}\nattribute float aBake; varying float vBake;`).replace('#include <beginnormal_vertex>', CARD_ROOT).replace('#include <skinning_vertex>', `vBake=aBake;\n${CARD_BODY}`).replace('#include <project_vertex>', CARD_PROJECT); else {
      s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>\n${VERT_HEAD}\nattribute float aBake; varying float vBake; varying vec3 vStrand;\n${ribbon ? 'attribute vec2 aSeg; attribute vec4 aLock; uniform float uPixel,uHairW,uHairN,uAir,uTime; varying vec4 vRib; bool hidden;' : 'attribute vec4 aTan; attribute vec3 aCurv; varying vec4 vTan,vKnotA; varying vec3 vKnotB,vCurv;'}`).replace('#include <skinning_vertex>', `#include <skinning_vertex>\nvBake=aBake;\n${ribbon ? VERT_RIBBON : VERT_SHELL}`);
      if (ribbon) s.vertexShader = s.vertexShader.replace('#include <project_vertex>', `#include <project_vertex>
        if(hidden){ gl_Position=vec4(0.,0.,2.,1.); vRib.xy=vec2(0.); } else { vec2 sd=normalize(vec2(-vStrand.y,vStrand.x)+1e-5); float w=uHairW*(1.-.75*vRib.z*vRib.z)*(1.+5.*uStand*(1.-vRib.z)), pw=max(w,-mvPosition.z*uPixel*.62); mvPosition.xy+=sd*aSeg.y*pw; gl_Position=projectionMatrix*mvPosition; { vec4 f=projectionMatrix*vec4(mvPosition.xyz*(1.-1.3*vLen/max(-mvPosition.z,.05)),1.); gl_Position.z=f.z/f.w*gl_Position.w; } /* in front of the coat it grows out of */ vRib.xy=vec2(min(1.,w/pw*uHairN),fract(aLock.w*37.9)); }`);; }
      s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\n${FRAG_HEAD}\nvarying float vBake;`).replace('#include <map_fragment>', FRAG_HAIR).replace('#include <normal_fragment_maps>', FRAG_NORMAL).replace('#include <lights_fragment_maps>', SILK_ENV).replace('#include <lights_fragment_end>', FRAG_LIGHT).replace('#include <aomap_fragment>', FRAG_AO).replace('#include <opaque_fragment>', 'if(!(dot(outgoingLight,vec3(1.))<90.)) outgoingLight=hairTint*.4; // a stray edge sample must never bloom\n#include <opaque_fragment>');
    });
    ctx.weatherize(m, { snow: 0.45, wet: 0.2 }); return m;
  }
  const strandAttrs = (geo, P, N, comb, len, part, n, guides, inst) => { const af = new Float32Array(n * 4), gi = new Float32Array(n * 4), gw = new Float32Array(n * 3); for (let i = 0; i < n; i++) { const j = i * 3; af[i * 4] = comb[j]; af[i * 4 + 1] = comb[j + 1]; af[i * 4 + 2] = comb[j + 2]; af[i * 4 + 3] = len[i]; gi[i * 4 + 3] = part[i]; if (len[i] < 0.0004) continue; nearest(guides, P[j], P[j + 1], P[j + 2], N[j], N[j + 1], N[j + 2], 3); let t = 0; for (let k = 0; k < 3; k++) t += 1 / (bd[k] + 1e-5); for (let k = 0; k < 3; k++) { gi[i * 4 + k] = bi[k] + 1; gw[j + k] = 1 / (bd[k] + 1e-5) / t; } }
    const A = inst ? THREE.InstancedBufferAttribute : THREE.BufferAttribute; geo.setAttribute('aFur', new A(af, 4)); geo.setAttribute('aGi', new A(gi, 4)); geo.setAttribute('aGw', new A(gw, 3)); };
  const skinned = (geo, m, name, order) => { const o = new THREE.SkinnedMesh(geo, m); o.name = name; o.bind(skeleton, new THREE.Matrix4()); o.frustumCulled = false; o.receiveShadow = true; o.castShadow = false; o.renderOrder = order; o.visible = false; group.add(o); return o; };

  const extra = (v) => { const x = Pa[v * 3], y = Pa[v * 3 + 1], z = Pa[v * 3 + 2], ny = Na[v * 3 + 1], p = base.part[v]; let e = 1; if (p === PART.tail) e = 1.3; else if (Math.abs(z) < 0.42 && ny < -0.2 && y > 0.3) e = 1.35; else if (z > 0.3 && z < 0.64 && y < 0.66 && Na[v * 3 + 2] > 0) e = 1.3; else if (p === PART.head && Math.abs(x) > 0.05 && z < 0.8 && y < 0.76) e = 1.3; else if (p === PART.head || y < 0.12) e = 0.85; return e; }; // chest, belly, cheeks and tail are shaggier
  let charts = null; /** Where on the body each spot of the texture lies, 512 x 512, to tell when a step over the skin leaves its piece of the texture. Both halves of her share it, mirrored. */
  const chartMap = () => { if (charts) return charts; const S = 512, src = skin1, ix = src.index.array, U = src.attributes.uv, M = (charts = new Float32Array(S * S * 3).fill(9)); for (let t = 0; t < ix.length; t += 3) { const a = ix[t], b = ix[t + 1], c = ix[t + 2], ax = U.getX(a) * S, ay = U.getY(a) * S, bx = U.getX(b) * S - ax, by = U.getY(b) * S - ay, cx = U.getX(c) * S - ax, cy = U.getY(c) * S - ay, D = bx * cy - cx * by; if (Math.abs(D) < 1e-9) continue; const x0 = Math.max(0, Math.floor(ax + Math.min(0, bx, cx))), x1 = Math.min(S - 1, Math.ceil(ax + Math.max(0, bx, cx))), y0 = Math.max(0, Math.floor(ay + Math.min(0, by, cy))), y1 = Math.min(S - 1, Math.ceil(ay + Math.max(0, by, cy))); for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) { const px = x + 0.5 - ax, py = y + 0.5 - ay, u = (px * cy - cx * py) / D, v = (bx * py - px * by) / D; if (u < -0.02 || v < -0.02 || u + v > 1.02) continue; const o = (y * S + x) * 3, w = 1 - u - v; for (let e = 0; e < 3; e++) M[o + e] = Pa[a * 3 + e] * w + Pa[b * 3 + e] * u + Pa[c * 3 + e] * v; } } return M; };
  /** The full coat of one level: its parents as points for pass 1, and the strips of their families, in two finenesses that share everything per parent. */
  function families(c, count, guides) {
    const rand = ctx.rng(4711), src = skin1, ix = src.index.array, { len, comb, part, tan, curv, lay, dense } = base, U2 = src.attributes.uv, A = src.attributes;
    const bent = (v) => Math.max(Math.abs(curv[v * 3]), Math.abs(curv[v * 3 + 2])), S = scatter(src, len, (v) => dense[v] * clamp(0.55 + bent(v) * 0.045, 0.8, 3) * clamp(0.0140 / Math.max(len[v], 0.004), 0.8, 1.7), count, rand), n = S.n; // closer together where the skin curves and where the hair is short
    const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), bone = new Float32Array(n * 4), wgt = new Float32Array(n * 4), cb = new Float32Array(n * 3), ln = new Float32Array(n), pt = new Uint16Array(n), spot = new Float32Array(n * 4), jac = new Float32Array(n * 4), curl = new Float32Array(n * 4), bake = new Float32Array(n), flat = new Float32Array(n); let edge = 0;
    for (let i = 0; i < n; i++) {
      const t = S.tri[i] * 3, a = ix[t], b = ix[t + 1], d = ix[t + 2], u = S.u[i], v = S.v[i], w = 1 - u - v, mix = (q, e) => q[a * 3 + e] * w + q[b * 3 + e] * u + q[d * 3 + e] * v; for (let e = 0; e < 3; e++) { pos[i * 3 + e] = mix(Pa, e); nor[i * 3 + e] = mix(Na, e); cb[i * 3 + e] = mix(comb, e); }
      for (let e = 0; e < 4; e++) { bone[i * 4 + e] = A.skinIndex.getComponent(a, e); wgt[i * 4 + e] = A.skinWeight.getComponent(a, e); } ln[i] = Math.min(0.04, (len[a] * w + len[b] * u + len[d] * v) * (0.6 + 0.4 * extra(a))); pt[i] = part[a]; flat[i] = lay[a] * w + lay[b] * u + lay[d] * v; bake[i] = A.aBake.getX(a) * w + A.aBake.getX(b) * u + A.aBake.getX(d) * v;
      let nx = nor[i * 3], ny = nor[i * 3 + 1], nz = nor[i * 3 + 2]; const nl = 1 / (Math.hypot(nx, ny, nz) || 1); nx *= nl; ny *= nl; nz *= nl; let tx = cb[i * 3], ty = cb[i * 3 + 1], tz = cb[i * 3 + 2]; const e = tx * nx + ty * ny + tz * nz; tx -= e * nx; ty -= e * ny; tz -= e * nz; const tl = 1 / (Math.hypot(tx, ty, tz) || 1); tx *= tl; ty *= tl; tz *= tl; const bx = ny * tz - nz * ty, by = nz * tx - nx * tz, bz = nx * ty - ny * tx;
      // how the colour map runs over this triangle, along the lie and across it
      const E = (q) => { const x = Pa[q * 3] - Pa[a * 3], y = Pa[q * 3 + 1] - Pa[a * 3 + 1], z = Pa[q * 3 + 2] - Pa[a * 3 + 2]; return [x * tx + y * ty + z * tz, x * bx + y * by + z * bz]; }, [p1, q1] = E(b), [p2, q2] = E(d), D = p1 * q2 - p2 * q1, u1 = U2.getX(b) - U2.getX(a), v1 = U2.getY(b) - U2.getY(a), u2 = U2.getX(d) - U2.getX(a), v2 = U2.getY(d) - U2.getY(a), k = Math.abs(D) > 1e-10 ? 1 / D : 0, L = (x) => clamp(x, -3, 3); jac[i * 4] = L((u1 * q2 - u2 * q1) * k); jac[i * 4 + 1] = L((u2 * p1 - u1 * p2) * k); jac[i * 4 + 2] = L((v1 * q2 - v2 * q1) * k); jac[i * 4 + 3] = L((v2 * p1 - v1 * p2) * k);
      spot[i * 4] = U2.getX(a) * w + U2.getX(b) * u + U2.getX(d) * v; spot[i * 4 + 1] = U2.getY(a) * w + U2.getY(b) * u + U2.getY(d) * v; spot[i * 4 + 2] = S.r[i]; spot[i * 4 + 3] = rand(); curl[i * 4] = mix(curv, 0); curl[i * 4 + 1] = mix(curv, 1) * Math.sign(tan[a * 4 + 3]); curl[i * 4 + 2] = mix(curv, 2);
      { const M = chartMap(), r = S.r[i], u0 = spot[i * 4], v0 = spot[i * 4 + 1]; let safe = 1; for (let k = 0; k < 8; k++) { const ca = Math.cos(k * 0.7854), sa = Math.sin(k * 0.7854); for (let q = 1; q <= 4; q++) { const dx = ca * r * q / 4, dy = sa * r * q / 4, x = Math.floor((u0 + jac[i * 4] * dx + jac[i * 4 + 1] * dy) * 512), y = Math.floor((v0 + jac[i * 4 + 2] * dx + jac[i * 4 + 3] * dy) * 512), o = (y * 512 + x) * 3, far = x < 0 || y < 0 || x > 511 || y > 511 ? 9 : Math.hypot(Math.abs(M[o]) - Math.abs(pos[i * 3] + tx * dx + bx * dy), M[o + 1] - pos[i * 3 + 1] - ty * dx - by * dy, M[o + 2] - pos[i * 3 + 2] - tz * dx - bz * dy); if (far > 0.004 + r * q * 0.12) { safe = Math.min(safe, (q - 1) / 4); break; } } } curl[i * 4 + 3] = safe; if (safe < 1) edge++; } // at the edge of its piece of the texture a family takes its colours from closer by
    }
    const pg = new THREE.BufferGeometry(); pg.setAttribute('position', new THREE.BufferAttribute(pos, 3)); pg.setAttribute('normal', new THREE.BufferAttribute(nor, 3)); pg.setAttribute('aBone', new THREE.BufferAttribute(bone, 4)); pg.setAttribute('aWeight', new THREE.BufferAttribute(wgt, 4)); pg.setAttribute('aLay', new THREE.BufferAttribute(flat, 1)); strandAttrs(pg, pos, nor, cb, ln, pt, n, guides, false);
    const I = (a, k) => new THREE.InstancedBufferAttribute(a, k), own = { aSpot: I(spot, 4), aJac: I(jac, 4), aCurl: I(curl, 4), aBake: I(bake, 1) }, geos = [[c.kids, c.bends], [Math.max(3, Math.round(c.kids * 0.55)), 2]].map(([kids, seg]) => { const g = family(kids, seg, rand); g.userData.rest = pos; for (const k in own) g.setAttribute(k, own[k]); g.instanceCount = n; return g; });
    const mesh = new THREE.Mesh(geos[0], material('card', c)); mesh.name = 'panther-strands-coat'; mesh.frustumCulled = false; mesh.receiveShadow = true; mesh.renderOrder = -2; mesh.visible = false; group.add(mesh); return { n, points: pg, geos, mesh, edge, area: S.area };
  }
  /** Everything one quality level needs. Built once, kept. */
  function coat(name) {
    if (coats.has(name)) return coats.get(name); const c = LEVELS[name], n = Math.min(c.guides, seeds.length), st = { n, L: new Float32Array(n), rp: new Float32Array(n * 3), rn: new Float32Array(n * 3), rc: new Float32Array(n * 3), bi: new Uint8Array(n * 4), bw: new Float32Array(n * 4), nb: new Int16Array(n * 4), part: new Uint16Array(n) }, si = skin1.attributes.skinIndex, sw = skin1.attributes.skinWeight;
    for (let g = 0; g < n; g++) { const v = seeds[g]; st.L[g] = base.len[v]; st.part[g] = base.part[v]; for (let k = 0; k < 3; k++) { st.rp[g * 3 + k] = Pa[v * 3 + k]; st.rn[g * 3 + k] = Na[v * 3 + k]; st.rc[g * 3 + k] = base.comb[v * 3 + k]; } for (let k = 0; k < 4; k++) { st.bi[g * 4 + k] = si.getComponent(v, k); st.bw[g * 4 + k] = sw.getComponent(v, k); } nearest(n, Pa[v * 3], Pa[v * 3 + 1], Pa[v * 3 + 2], Na[v * 3], Na[v * 3 + 1], Na[v * 3 + 2], 4, g); for (let k = 0; k < 4; k++) st.nb[g * 4 + k] = bi[k]; }
    // the coat's outer surface: the body mesh itself, without the bare parts. A lighter one serves from the usual playing distance on
    const surface = (l) => { const src = LODS(l), { len, comb, part, tan, curv } = groomed(l), g = new THREE.BufferGeometry(); for (const k of ['position', 'normal', 'uv', 'skinIndex', 'skinWeight', 'aBake']) g.setAttribute(k, src.attributes[k]); g.boundingSphere = src.boundingSphere; strandAttrs(g, src.attributes.position.array, src.attributes.normal.array, comb, len, part, len.length, n, false); g.setAttribute('aTan', new THREE.BufferAttribute(tan, 4)); g.setAttribute('aCurv', new THREE.BufferAttribute(curv, 3));
      const idx = src.index.array, hairy = []; for (let i = 0; i < idx.length; i += 3) if (len[idx[i]] + len[idx[i + 1]] + len[idx[i + 2]] > 0.0015) hairy.push(idx[i], idx[i + 1], idx[i + 2]); g.setIndex(new THREE.BufferAttribute(new Uint16Array(hairy), 1)); return g; };
    const geos = c.lod === 1 ? [surface(1)] : [surface(1), surface(c.lod)];
    const data = new Float32Array((SEG + 1) * (n + 1) * 4), tex = new THREE.DataTexture(data, SEG + 1, n + 1, THREE.RGBAFormat, THREE.FloatType); tex.minFilter = tex.magFilter = THREE.NearestFilter; for (let k = 0; k <= SEG; k++) { data[k * 4] = REST_H[k]; data[k * 4 + 1] = REST_T[k]; } tex.needsUpdate = true;
    const mats = [material('coat', c), material('fringe', c)], out = { c, st, tex, data, geos, shell: skinned(geos[0], mats[0], 'panther-fur', -1), fringe: skinned(geos[0], mats[1], 'panther-fur-fringe', 0), guard: null, mats };
    const pc = name === 'high' && ctx.quality.key === 'ultra', count = pc ? COMPUTER.strands : c.strands; out.count = count; out.full = families(c, pc ? COMPUTER.parents : c.parents, n); mats.push(out.full.mesh.material); if (count) { mats.push(material('guard', c)); out.guard = skinned(strandGeometry(count, n), mats[3], 'panther-strands', 1); }
    coats.set(name, out); return out;
  }
  /** Strands scattered over the skin, more and longer where they break the outline (spine, chest, belly, cheeks, tail). Any first part of the list is an even spread. */
  function strandGeometry(count, guides) {
    const { len, comb, part } = base, src = skin1, ix = src.index.array, nt = ix.length / 3, cum = new Float32Array(nt), rand = ctx.rng(777); let A = 0;
    for (let t = 0; t < nt; t++) { const i0 = ix[t * 3], a = i0 * 3, b = ix[t * 3 + 1] * 3, c = ix[t * 3 + 2] * 3, x1 = Pa[b] - Pa[a], y1 = Pa[b + 1] - Pa[a + 1], z1 = Pa[b + 2] - Pa[a + 2], x2 = Pa[c] - Pa[a], y2 = Pa[c + 1] - Pa[a + 1], z2 = Pa[c + 2] - Pa[a + 2], L = len[i0]; A += Math.hypot(y1 * z2 - z1 * y2, z1 * x2 - x1 * z2, x1 * y2 - y1 * x2) * (L < 0.003 ? 0 : (part[i0] === PART.head ? 2.2 : 1) * (1 + 0.5 * Math.abs(Na[a + 1])) * (0.4 + 0.6 * extra(i0))); cum[t] = A; }
    const at = { position: 3, normal: 3, uv: 2, skinIndex: 4, skinWeight: 4, aBake: 1 }, arr = {}; for (const k in at) arr[k] = new Float32Array(count * at[k]); const cb = new Float32Array(count * 3), ln = new Float32Array(count), pt = new Uint16Array(count), lock = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) { const r = rand() * A; let lo = 0, hi = nt - 1; while (lo < hi) { const m = (lo + hi) >> 1; if (cum[m] < r) lo = m + 1; else hi = m; } let u = rand(), v = rand(); if (u + v > 1) { u = 1 - u; v = 1 - v; } const a = ix[lo * 3], b = ix[lo * 3 + 1], c = ix[lo * 3 + 2], w = 1 - u - v; for (const k in at) { const s = at[k], q = src.attributes[k]; for (let e = 0; e < s; e++) arr[k][i * s + e] = k.startsWith('skin') ? q.getComponent(a, e) : q.getComponent(a, e) * w + q.getComponent(b, e) * u + q.getComponent(c, e) * v; } for (let e = 0; e < 3; e++) cb[i * 3 + e] = comb[a * 3 + e] * w + comb[b * 3 + e] * u + comb[c * 3 + e] * v; ln[i] = Math.min(0.046, (len[a] * w + len[b] * u + len[c] * v) * extra(a) * (1.0 + 0.3 * rand() + 0.35 * rand() ** 4)); pt[i] = part[a]; }
    // locks: every seventh strand leads one; the others bend their tips toward the nearest leader
    const cell = 0.02, grid = new Map(), P3 = arr.position, key = (x, y, z) => `${Math.floor(x / cell)},${Math.floor(y / cell)},${Math.floor(z / cell)}`; for (let i = 0; i < count; i += 7) { const k = key(P3[i * 3], P3[i * 3 + 1], P3[i * 3 + 2]); (grid.get(k) || grid.set(k, []).get(k)).push(i); }
    for (let i = 0; i < count; i++) { const o = i * 3, x = P3[o], y = P3[o + 1], z = P3[o + 2]; let bd = cell * cell, bj = -1; for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let c = -1; c <= 1; c++) { const l = grid.get(key(x + a * cell, y + b * cell, z + c * cell)); if (l) for (const j of l) { const d = (P3[j * 3] - x) ** 2 + (P3[j * 3 + 1] - y) ** 2 + (P3[j * 3 + 2] - z) ** 2; if (d < bd && arr.normal[o] * arr.normal[j * 3] + arr.normal[o + 1] * arr.normal[j * 3 + 1] + arr.normal[o + 2] * arr.normal[j * 3 + 2] > 0.6) { bd = d; bj = j; } } }
      if (bj >= 0 && bj !== i) { let dx = P3[bj * 3] - x, dy = P3[bj * 3 + 1] - y, dz = P3[bj * 3 + 2] - z; const nx = arr.normal[o], ny = arr.normal[o + 1], nz = arr.normal[o + 2], d = dx * nx + dy * ny + dz * nz; dx -= d * nx; dy -= d * ny; dz -= d * nz; const l = Math.hypot(dx, dy, dz) || 1, m = Math.min(1, ln[i] * 0.4 / l); lock[i * 4] = dx * m; lock[i * 4 + 1] = dy * m; lock[i * 4 + 2] = dz * m; } lock[i * 4 + 3] = rand(); }
    const g = new THREE.InstancedBufferGeometry(), sg = [], id = []; for (let k = 0; k <= SEG; k++) { sg.push(k, -1, k, 1); if (k < SEG) id.push(k * 2, k * 2 + 1, k * 2 + 2, k * 2 + 1, k * 2 + 3, k * 2 + 2); } g.setIndex(id); g.setAttribute('aSeg', new THREE.BufferAttribute(new Float32Array(sg), 2)); for (const k in at) g.setAttribute(k, new THREE.InstancedBufferAttribute(arr[k], at[k])); g.setAttribute('aLock', new THREE.InstancedBufferAttribute(lock, 4)); strandAttrs(g, arr.position, arr.normal, cb, ln, pt, count, guides, true); g.instanceCount = count; g.boundingSphere = src.boundingSphere; return g;
  }

  // ---- levels
  const show = (name) => { if (live) { live.shell.visible = live.fringe.visible = false; if (live.guard) live.guard.visible = false; live.full.mesh.visible = false; } lvl = name; live = name === 'off' ? null : coat(name); cfg = live?.c || null; if (live) { sim.setStrands(live.st, live.data); uni.uGuide.value = live.tex; roots.use(live.full.points, live.full.n, cfg.near); uni.uHairs.value = cfg.hairs; } };
  const inv = new THREE.Matrix4(), v3 = new THREE.Vector3(), stats = { ms: 0, level: 'off', guides: 0, segments: SEG, steps: 0, hairs: 0, triangles: 0, ...sim.stats }; let steps = 6, grassT = 0, shakeT = 0, stand = 0, drip = 0;
  /** Water leaves the coat: drops fly off the tips of wet strands when the cat shakes or lands, and drip a while after a swim. */
  function shed(dt) {
    const pt = ctx.weather?.particles, s = sim.strands, wet = sim.stats.wet, P = ctx.player; if (!pt || wet < 0.12 || P.mode === 'swim' || ctx.underwater) { drip = 0; return; } drip += dt * (shakeT > 0 ? 340 * smoothstep(0, 0.2, 1.2 - shakeT) : P.mode === 'air' ? 5 : 16) * wet; let tries = 24;
    while (drip > 1 && tries-- > 0) { const g = Math.floor(rand() * s.n), i = g * 3, a = i / 3 * (SEG + 1) * 3 + SEG * 3; if (s.wet[g] < 0.15 || (shakeT <= 0 && s.wn[i + 1] > 0.1)) continue; drip -= 1; const fling = shakeT > 0 ? 1 : 0, o = (0.6 + 1.6 * rand()) * fling; pt.spawn(pt.KIND.DROP, s.w[i] + s.q[a], s.w[i + 1] + s.q[a + 1], s.w[i + 2] + s.q[a + 2], s.v[i] * (0.4 + 0.5 * fling) + s.wn[i] * o, s.v[i + 1] * 0.5 + s.wn[i + 1] * o + 0.7 * fling, s.v[i + 2] * (0.4 + 0.5 * fling) + s.wn[i + 2] * o, 0.55 + 0.35 * rand(), 0.004 + 0.004 * rand(), 0.003, 1.1, 1.3, 1.45, 0.75); if (fling && rand() < 0.12) pt.spawn(pt.KIND.PUFF, s.w[i], s.w[i + 1], s.w[i + 2], s.wn[i] * 0.9, s.wn[i + 1] * 0.9 + 0.2, s.wn[i + 2] * 0.9, 0.5, 0.05, 0.26, 1, 1.1, 1.2, 0.16); }
  }
  ctx.events.on('footstep', (e) => { grassT = /grass|litter|fern/.test(e.surface || '') ? 0.7 : 0; });
  /** The skin turns dark only under hair that already hides it, and back before the hair is gone. */
  const grow = () => { uni.uFurLen.value = amount; uni.uShort.value = api.length; uni.uUnder.value = smoothstep(0.5, 0.85, amount); };
  const levelOf = (tier) => (tier === 'ultra' ? 'high' : tier);
  ctx.events.on('quality', (q) => { if (mode !== 'off') api.setLevel(levelOf(q.tier)); });
  const api = {
    /** Length of the whole coat, 1 = as groomed. */ length: 1,
    stats, sim, uniforms: uni, segments: SEG, levels: LEVELS, get level() { return swap ?? lvl; }, get mesh() { return live?.shell; }, /** everything that is drawn of the coat now (first person takes her skull out of it) */ get pieces() { return live && { shell: live.shell, fringe: live.fringe, guard: live.guard, coat: live.full.mesh }; }, get material() { return live?.mats[0]; }, get wet() { return sim.stats.wet; }, get grown() { return amount; },
    /** 'off' | 'low' | 'medium' | 'high'. The coat shortens to nothing, swaps and grows back within half a second. now = true: at once. */
    setLevel(name, now) { if (name !== 'off' && !LEVELS[name]) return; if (now) { swap = null; show(name); amount = name === 'off' ? 0 : 1; grow(); return; } if (name !== (swap ?? lvl)) swap = name === lvl ? null : name; },
    /** The settings row: 'auto' follows the graphics tier and the quality watcher, 'on' follows the tier but is never given up, 'off' hides it. */
    setMode(m) { mode = m; api.setLevel(m === 'off' ? 'off' : levelOf(ctx.quality.tier)); }, get mode() { return mode; },
    /** The cat shakes itself: water flies off for a second, and her hair stands up and settles over the next few. */
    shake() { shakeT = 1.2; },
    /** Pass 1 of the full coat, once a frame right after the skeleton has gone to the GPU (core/pipeline.js). */
    prepare(r) { if (live?.full.mesh.visible) roots.render(r, live.mats[0].userData.caps, live.full.mesh.geometry.instanceCount); },
    get edge() { return live?.full.edge; }, setEnabled(v) { on = !!v; }, get enabled() { return on; },
    /** Call after the animator has posed the bones and the camera has moved. */
    update(dt) {
      // the coat is never given up: without it she is a black cat. A slow device thins it through quality.detail (Dec 30: Auto took it off for good on their iPhone)
      const cam = ctx.camera, dist = cam.position.distanceTo(ctx.player.pos), tan = Math.tan((cam.fov * Math.PI) / 360) * (cam.view?.enabled ? cam.view.height / cam.view.fullHeight : 1), reach = dist * tan / 0.554; // distance as seen through the usual lens
      const goal = !on || swap !== null || lvl === 'off' ? 0 : smoothstep(FAR, FAR - 4, reach); amount += clamp(goal - amount, -dt * 5, dt * 4); if (swap !== null && amount <= 0.001) { show(swap); swap = null; } grow();
      const vis = live && amount > 0.02; if (live) { live.shell.visible = vis; live.fringe.visible = false; if (live.guard) live.guard.visible = false; live.full.mesh.visible = vis && api.full !== false; } stats.level = lvl; if (!vis) { sim.wake(); stats.steps = stats.triangles = stats.hairs = 0; return; }
      const t0 = performance.now(); group.updateMatrixWorld(true); skeleton.update(); grassT -= dt; sim.gather(); sim.step(dt, { grass: grassT > 0, shaking: shakeT > 0, coupling: api.coupling, stand: stand > 0.02 ? stand : 0, lite: uni.uUnder.value > 0.9 && steps < 9 }); shakeT -= dt; stand += ((shakeT > 0 ? 1 : 0) - stand) * (1 - Math.exp(-dt * (shakeT > 0 ? 9 : 0.75))); uni.uAir.value = sim.stats.air; uni.uStand.value = uni.uStandF.value = stand; shed(dt); live.tex.needsUpdate = true;
      // the same contacts for the drawn hairs, in the panther's own space
      inv.copy(group.matrixWorld).invert(); const nc = Math.min(sim.contactCount, cfg.near); uni.uCapN.value = nc; for (const m of live.mats) { const u = m.userData.caps; if (!u) continue; for (let i = 0; i < nc; i++) { const c = sim.contacts[i]; v3.copy(c.A).applyMatrix4(inv); u.uCapA.value[i].set(v3.x, v3.y, v3.z, c.r); v3.copy(c.B).applyMatrix4(inv); u.uCapB.value[i].set(v3.x, v3.y, v3.z, c.r2); u.uCapM.value[i] = c.mask; } }
      // steps along each hair: as many as the screen can show
      const H = ctx.pipeline.H * ctx.pipeline.scale, near = ctx.cam?.fp?.on ? 1.25 : Math.max(0.12, dist - 0.55) /* first person: most of her is behind the lens, so the coat is not at its densest */, px = 0.012 / near * H / (2 * tan); uni.uPixel.value = (2 * tan) / H; steps += (Math.min(live.full.mesh.visible ? Math.ceil(cfg.steps * 0.6) : cfg.steps, clamp(3 + px * 1.6, 4, SEG)) - steps) * Math.min(1, dt * 6); uni.uSteps.value = Math.round(steps);
      { const g = live.geos[live.geos.length > 1 && px > (live.shell.geometry === live.geos[1] ? 2.6 : 3) ? 1 : 0]; live.shell.geometry = live.fringe.geometry = g; } { // the full coat: every parent up close, fewer and wider strips further off
        const F = live.full, share = clamp((0.14 + 0.86 * smoothstep(1.8, 10, px)) * (ctx.quality.detail ?? 1) ** 1.5, 0.1, 1), g = F.geos[px > (F.mesh.geometry === F.geos[0] ? 5.2 : 6) ? 0 : 1]; F.mesh.geometry = g; for (const q of F.geos) q.instanceCount = Math.round(F.n * share); uni.uReach.value = 1 / Math.sqrt(share); uni.uCardW.value = 0.080 * Math.sqrt(9 / g.userData.kids); uni.uFull.value = F.mesh.visible ? 1 : 0; stats.parents = g.instanceCount; stats.cards = g.instanceCount * g.userData.kids; stats.children = stats.cards * cfg.hairs; }
      live.fringe.visible = px > 1.6; if (live.guard) { live.guard.visible = px > 1.2; const f = 0.3 + 0.7 * smoothstep(2.2, 7, px); live.guard.geometry.instanceCount = Math.round(live.count * f); uni.uHairN.value = 4 + 5 * (1 - smoothstep(2, 9, px)); } // far off, one drawn strand stands for a small lock
      stats.ms += (performance.now() - t0 - stats.ms) * 0.05; Object.assign(stats, sim.stats); stats.guides = live.st.n; stats.steps = uni.uSteps.value; stats.hairs = live.guard?.visible ? live.guard.geometry.instanceCount : 0; stats.triangles = live.shell.geometry.index.count / 3 * (live.fringe.visible ? 2 : 1) + stats.hairs * SEG * 2 + (live.full.mesh.visible ? live.full.geos.find((g) => g === live.full.mesh.geometry).index.count / 3 * stats.parents : 0);
    } };
  api.setLevel(levelOf(ctx.quality.tier), true); return api;
}
