// Skinny trees that fold. Young trees 3-5 m tall and only 3-4 cm thick: they bend to the ground under a cat and whip back when she lets go.
// Each one is a real spring: one big bend (theta, a rotation vector) plus a faster second bend (phi) that makes the tip lag and whip.
// The CPU turns the two into 13 nodes along the trunk, writes them to a float texture, and the vertex shader hangs trunk, twigs and leaves on them,
// so length is kept at any angle. Which trunks fold is decided by their thickness and height alone: see folds().
// Other modules: publish ctx.skinnyTrees = [{x, z, h, r}] before this one is created and they grow here too.
import * as THREE from 'three';
import { clamp, lerp, smoothstep, rng } from '../core/util.js';
import { patch } from '../core/shaderlib.js';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z), N = 12, G = 9.81;
/** Bending stiffness of a green, tapered stem (N m per rad of tip rotation). */
export const stiffness = (r, h) => (0.62 * (4 / 3) * 3.0e9 * Math.PI * r ** 4) / (4 * h);
/** Does a trunk this thick (radius at the base, m) and this tall fold to the ground under a cat? Stronger ones are for climbing. */
export const folds = (r, h, mass = 60) => stiffness(r, h) * 1.55 < mass * G * h * 0.52;
const STIFF = 0.3; // green wood pushes back harder the further it is folded. While she climbs, her claws and weight take care of that part
const f1 = (s) => 2 * s - s * s, f2 = (s) => s * (2 * s - 1) * 0.8;

export class Stem { // the physics of one trunk, also used to look ahead for the aiming arc
  constructor(h, r) { this.h = h; this.k = stiffness(r, h); this.m = 2.1 * (r / 0.035) ** 2 * (h / 4); this.tx = this.tz = this.vx = this.vz = this.px = this.pz = this.qx = this.qz = 0; this.ex = this.ez = 0; this.w = 0; this.ws = 0.8; this.cargo = 0; this.cs = 0.82; this.n = new Float32Array((N + 1) * 5); this.nodes(); }
  copy(o) { this.h = o.h; this.k = o.k; this.m = o.m; for (const q of ['tx', 'tz', 'vx', 'vz', 'px', 'pz', 'qx', 'qz', 'ex', 'ez', 'w', 'ws', 'cargo', 'cs']) this[q] = o[q]; return this; }
  /** Metres the point s moves sideways per rad of bend. */
  arm(s) { return this.h * (s * s - (s * s * s) / 3); }
  /** n = [x, y, z, ax, az] per node: offset from the base and the turn of the trunk there. */
  nodes() { const n = this.n, d = this.h / N; let x = 0, y = 0, z = 0; for (let i = 0; i <= N; i++) { const s = i / N, o = i * 5; if (i) { const u = (i - 0.5) / N, a = f1(u), b = f2(u), ax = this.tx * a + this.px * b, az = this.tz * a + this.pz * b, A = Math.hypot(ax, az), k = A > 1e-5 ? Math.sin(A) / A : 1; x += ax * k * d; z += az * k * d; y += Math.cos(A) * d; } n[o] = x; n[o + 1] = y; n[o + 2] = z; const a = f1(s), b = f2(s); n[o + 3] = this.tx * a + this.px * b; n[o + 4] = this.tz * a + this.pz * b; } }
  at(s, out) { const f = clamp(s) * N, i = Math.min(N - 1, Math.floor(f)), t = f - i, o = i * 5, n = this.n; return out.set(lerp(n[o], n[o + 5], t), lerp(n[o + 1], n[o + 6], t), lerp(n[o + 2], n[o + 7], t)); }
  turnAt(s, out) { const f = clamp(s) * N, i = Math.min(N - 1, Math.floor(f)), t = f - i, o = i * 5, n = this.n; out.x = lerp(n[o + 3], n[o + 8], t); out.y = lerp(n[o + 4], n[o + 9], t); return out; }
  /** Torque of a weight F (N) hanging at s, about the current bend. */
  _hang(F, s) { let qx = 0, qz = 0; const m = Math.max(1, Math.round(s * N)), n = this.n; for (let i = 1; i <= m; i++) { const u = (i - 0.5) / N, ax = this.tx * f1(u), az = this.tz * f1(u), A = Math.hypot(ax, az); if (A < 1e-5) continue; const k = (Math.sin(A) / A) * f1(u); qx += ax * k; qz += az * k; } const c = (F * this.h) / N; this._x = qx * c; this._z = qz * c; }
  step(dt, drag = 1) {
    const L1 = this.arm(1), Lc = this.arm(this.cs), I = this.m * L1 * L1 + this.cargo * Lc * Lc, w0 = Math.sqrt(this.k / I); const kk = this.k * (this.w ? 1 : 1 + STIFF * (this.tx * this.tx + this.tz * this.tz)); let ax = -kk * (this.tx - this.ex), az = -kk * (this.tz - this.ez);
    if (this.w) { this._hang(this.w * G, this.ws); ax += this._x; az += this._z; } if (this.cargo) { this._hang(this.cargo * G, this.cs); ax += this._x; az += this._z; } this._hang(this.m * G * 0.5, 0.9); ax += this._x; az += this._z;
    const sp = Math.hypot(this.vx, this.vz), c = 2 * 0.055 * w0 * I + drag * 0.62 * sp * L1 * L1 * L1 * 0.42; ax = (ax - c * this.vx) / I; az = (az - c * this.vz) / I; this.vx += ax * dt; this.vz += az * dt; this.tx += this.vx * dt; this.tz += this.vz * dt;
    const w2 = w0 * 3.6, b = 0.55; this.qx += (-w2 * w2 * this.px - 0.24 * w2 * this.qx - b * ax) * dt; this.qz += (-w2 * w2 * this.pz - 0.24 * w2 * this.qz - b * az) * dt; this.px = clamp(this.px + this.qx * dt, -0.8, 0.8); this.pz = clamp(this.pz + this.qz * dt, -0.8, 0.8);
  }
  /** Held at a bend (tx, tz) by paws: follows fast without overshoot. */
  pull(tx, tz, dt, rate = 14) { const k = 1 - Math.exp(-rate * dt), ox = this.tx, oz = this.tz; this.tx += (tx - this.tx) * k; this.tz += (tz - this.tz) * k; this.vx = (this.tx - ox) / dt; this.vz = (this.tz - oz) / dt; this.px *= 1 - k; this.pz *= 1 - k; this.qx = this.qz = 0; }
}

// ---------------------------------------------------------------- the picture of one sapling: offsets from a point s on the trunk
function leafTexture() {
  const S = 128, c = document.createElement('canvas'); c.width = c.height = S; const g = c.getContext('2d', { willReadFrequently: true }), r = rng(17), hw = (t) => 0.43 * Math.pow(Math.max(0, Math.sin(Math.PI * Math.pow(t, 0.72))), 0.8) * (1 - 0.35 * t * t * t);
  g.translate(S / 2, S); g.scale(S, -S); g.beginPath(); g.moveTo(0, 0); for (let i = 0; i <= 60; i++) g.lineTo(-hw(i / 60) * (1 - 0.05 * ((i * 0.31) % 1)), 0.02 + 0.97 * i / 60); for (let i = 60; i >= 0; i--) g.lineTo(hw(i / 60) * (1 - 0.05 * ((i * 0.31) % 1)), 0.02 + 0.97 * i / 60); g.closePath(); g.save(); g.clip();
  const q = g.createLinearGradient(-0.45, 0, 0.45, 0); q.addColorStop(0, '#7fa53d'); q.addColorStop(0.48, '#5f8a2f'); q.addColorStop(0.52, '#8db54a'); q.addColorStop(1, '#94bd50'); g.fillStyle = q; g.fillRect(-0.5, 0, 1, 1);
  for (let i = 0; i < 9; i++) for (const s of [-1, 1]) { const t = 0.06 + i * 0.095; g.lineWidth = 0.02; g.strokeStyle = 'rgba(50,80,24,.4)'; g.beginPath(); g.moveTo(0, t + 0.012); g.quadraticCurveTo(s * 0.22, t + 0.06, s * 0.46, t + 0.2); g.stroke(); g.lineWidth = 0.009; g.strokeStyle = 'rgba(206,226,140,.7)'; g.beginPath(); g.moveTo(0, t); g.quadraticCurveTo(s * 0.22, t + 0.05, s * 0.46, t + 0.185); g.stroke(); }
  for (let i = 0; i < 18; i++) { g.fillStyle = r() < 0.5 ? 'rgba(210,225,130,.12)' : 'rgba(30,60,16,.12)'; g.beginPath(); g.ellipse(r.range(-0.4, 0.4), r(), 0.09, 0.05, r() * 3, 0, 7); g.fill(); } g.restore(); g.strokeStyle = '#c9dc92'; g.lineWidth = 0.022; g.beginPath(); g.moveTo(0, 0); g.lineTo(0, 0.95); g.stroke();
  const px = g.getImageData(0, 0, S, S).data, d = new Uint8Array(S * S * 4); for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { const i = ((S - 1 - y) * S + x) * 4, o = (y * S + x) * 4, a = px[i + 3]; d[o] = a < 40 ? 112 : px[i]; d[o + 1] = a < 40 ? 150 : px[i + 1]; d[o + 2] = a < 40 ? 62 : px[i + 2]; d[o + 3] = a; }
  const t = new THREE.DataTexture(d, S, S); t.colorSpace = THREE.SRGBColorSpace; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.generateMipmaps = true; t.anisotropy = 2; t.needsUpdate = true; return t;
}
/** Unit sapling: 4.2 m tall, 3.5 cm thick. aAt = (s on the trunk, phase, flex); positions are offsets from that trunk point. */
function build(q) {
  const r = rng(61), H = 4.2, wood = { p: [], n: [], c: [], a: [], i: [] }, leaf = { p: [], n: [], uv: [], a: [], i: [] }; const rad = (s) => 0.035 * lerp(1, 0.24, Math.pow(s, 0.9)) + 0.022 * Math.exp(-s * 30);
  const put = (o, p, n, at) => { o.p.push(p.x, p.y, p.z); o.n.push(n.x, n.y, n.z); o.a.push(...at); return o.p.length / 3 - 1; }; const R = 7;
  for (let i = 0; i <= N; i++) { const s = i / N; for (let j = 0; j < R; j++) { const a = (j / R) * 6.2832, n = V(Math.cos(a), 0, Math.sin(a)); put(wood, V(n.x * rad(s), i ? 0 : -0.25, n.z * rad(s)), n, [s, 0, 0]); const g = smoothstep(0.1, 0.9, s), k = 0.82 + 0.3 * ((i * 0.618 + j * 0.13) % 1); wood.c.push(lerp(0.24, 0.27, g) * k, lerp(0.17, 0.3, g) * k, lerp(0.105, 0.1, g) * k); if (i < N) { const A = i * R + j, B = i * R + ((j + 1) % R); wood.i.push(A, A + R, B, B, A + R, B + R); } } }
  const twig = (s, p, e, r0) => { const d = e.clone().sub(p).normalize(), x = V().crossVectors(d, Math.abs(d.y) > 0.9 ? V(1, 0, 0) : V(0, 1, 0)).normalize(), z = V().crossVectors(d, x), b = wood.p.length / 3, ph = r(); for (const [c, k, fl] of [[p, r0, 0], [e, r0 * 0.4, 0.35]]) for (let j = 0; j < 4; j++) { const a = (j / 4) * 6.2832, n = x.clone().multiplyScalar(Math.cos(a)).addScaledVector(z, Math.sin(a)); put(wood, c.clone().addScaledVector(n, k), n, [s, ph, fl]); wood.c.push(0.21, 0.24, 0.09); } for (let j = 0; j < 4; j++) { const A = b + j, B = b + ((j + 1) % 4); wood.i.push(A, A + 4, B, B, A + 4, B + 4); } };
  const addLeaf = (s, o, dir, up, len, fl) => { const x = V().crossVectors(dir, up).normalize(), n = V().crossVectors(x, dir).normalize(), ph = r(), w = len * 0.62, rows = [[0, 0.5], [0.5, 1], [1, 0.9]]; let p = o.clone(), d = dir.clone(), pv = 0, prev = null; if (n.y < 0) n.negate(); for (const [v] of rows) { const dv = v - pv; pv = v; const a = 0.75 * dv, nd = d.clone().multiplyScalar(Math.cos(a)).addScaledVector(n, -Math.sin(a)); n.multiplyScalar(Math.cos(a)).addScaledVector(d, Math.sin(a)); d = nd.normalize(); p = p.clone().addScaledVector(d, dv * len); const e = [-1, 1].map((k) => { leaf.uv.push(0.5 + k * 0.5, v); return put(leaf, p.clone().addScaledVector(x, k * w * 0.5), n.clone().addScaledVector(x, k * 0.3).normalize(), [s, ph, fl + v * 0.7]); }); if (prev) leaf.i.push(prev[0], prev[1], e[1], prev[0], e[1], e[0]); prev = e; } };
  const T = q === 'low' ? 12 : 16, per = q === 'low' ? 6 : 9; for (let i = 0; i < T; i++) { const t = i / (T - 1), s = lerp(0.36, 0.97, Math.pow(t, 0.85)), az = i * 2.39996 + r.range(-0.2, 0.2), el = lerp(0.5, 1.0, t), L = lerp(0.78, 0.3, t) * r.range(0.85, 1.12), d = V(Math.cos(az) * Math.cos(el), Math.sin(el), Math.sin(az) * Math.cos(el)), e = d.clone().multiplyScalar(L); twig(s, V(), e, 0.011);
    for (let k = 0; k < per; k++) { const u = lerp(0.3, 1.02, k / (per - 1)), sd = k % 2 ? 1 : -1, side = V().crossVectors(d, V(0, 1, 0)).normalize(), dir = k === per - 1 ? d.clone() : d.clone().multiplyScalar(0.7).addScaledVector(side, sd * 0.95).add(V(r.range(-0.2, 0.2), r.range(-0.25, 0.2), r.range(-0.2, 0.2))).normalize(); addLeaf(s, d.clone().multiplyScalar(L * Math.min(1, u)), dir, V(r.range(-0.3, 0.3), 1, r.range(-0.3, 0.3)).normalize(), r.range(0.22, 0.33), 0.35 * u); } }
  for (let k = 0; k < 7; k++) { const az = k * 2.4, d = V(Math.cos(az) * 0.75, 0.75, Math.sin(az) * 0.75).normalize(); addLeaf(1, V(), d, V(0, 1, 0.01), 0.25, 0.2); }
  const mk = (o) => { const g = new THREE.InstancedBufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(o.p, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(o.n, 3)); if (o.uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(o.uv, 2)); if (o.c) g.setAttribute('color', new THREE.Float32BufferAttribute(o.c, 3)); g.setAttribute('aAt', new THREE.Float32BufferAttribute(o.a, 3)); g.setIndex(o.i); g.boundingSphere = new THREE.Sphere(V(), 1e6); return g; }; return { wood: mk(wood), leaf: mk(leaf), H };
}
const VS = /* glsl */`
uniform highp sampler2D uStem; uniform float uTime; attribute vec3 aAt; attribute vec4 iA,iB; vec3 gP,gN; varying float vSt;
vec4 st(int i,int k){ return texelFetch(uStem,ivec2(i,k),0); }
vec3 tilt(vec3 v, vec2 a){ float A=length(a); if(A<1e-4) return v; vec3 k=vec3(a.y,0.,-a.x)/A; float c=cos(A),s=sin(A); return v*c+cross(k,v)*s+k*dot(k,v)*(1.-c); }
void stem(){ float f=aAt.x*${N}.; int i=int(min(floor(f),${N - 1}.)); float t=f-float(i); int row=int(iB.z+.5)*2; vec4 a=mix(st(i,row),st(i+1,row),t), b=mix(st(i,row+1),st(i+1,row+1),t);
  vec2 cs=iB.xy; vec3 o=position, n=normal; o=vec3(o.x*cs.x+o.z*cs.y,o.y,o.z*cs.x-o.x*cs.y); n=vec3(n.x*cs.x+n.z*cs.y,n.y,n.z*cs.x-n.x*cs.y); o*=iB.w;
  float ph=aAt.y*43.+iB.z*1.7, fx=aAt.z; vec3 w=vec3(sin(uTime*(3.1+aAt.y*3.)+ph),sin(uTime*(3.7+aAt.y*2.)+ph*1.7)*.8,cos(uTime*(2.7+aAt.y*3.)+ph*1.3));
  o=tilt(o,b.xy); n=tilt(n,b.xy); vec3 lag=vec3(b.z,0.,b.w)*.055; float ll=length(lag); lag*=min(1.,.34/max(ll,1e-3)); o+=(w*(.012+a.w*.09)-lag)*fx; gP=iA.xyz+a.xyz+o; gN=normalize(n+w*fx*.12); vSt=fract(aAt.y*7.3+iB.z*.37); }
`;

export async function createSaplings(ctx) {
  const { physics: ph, layout: L, env, uniforms: U, events: ev, scene } = ctx, list = [], R = rng(4242), MAX = 48, geo = build(ctx.quality.tier); await new Promise((r) => setTimeout(r));
  const tex = new THREE.DataTexture(new Float32Array((N + 1) * MAX * 2 * 4), N + 1, MAX * 2, THREE.RGBAFormat, THREE.FloatType); tex.needsUpdate = true; const D = tex.image.data, iA = new Float32Array(MAX * 4), iB = new Float32Array(MAX * 4);
  const root = new THREE.Group(); root.name = 'saplings'; scene.add(root); const uni = { uStem: { value: tex }, uTime: U.uTime };
  const vs = (s) => { s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>\n${VS}`).replace('void main() {', 'void main() {\nstem();').replace('#include <beginnormal_vertex>', 'vec3 objectNormal=gN;').replace('#include <begin_vertex>', 'vec3 transformed=gP;'); };
  const map = leafTexture(), mWood = patch(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8 }), 'sapW', uni, vs), mLeaf = patch(new THREE.MeshStandardMaterial({ map, alphaTest: 0.45, side: THREE.DoubleSide, roughness: 0.6 }), 'sapL', uni, (s) => { vs(s); s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vSt;').replace('#include <map_fragment>', '#include <map_fragment>\n diffuseColor.rgb*=mix(vec3(.62,.78,.6),vec3(1.12,1.05,.72),vSt);').replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\n normal=normalize(vNormal); nonPerturbedNormal=normal;')
    .replace('#include <lights_fragment_begin>', `#include <lights_fragment_begin>\n #if NUM_DIR_LIGHTS > 0\n { float nl=dot(normal,directLight.direction), th=pow(saturate(dot(geometryViewDir,-normalize(directLight.direction+normal*.25))),4.)*2.+.5*saturate(.35-nl); reflectedLight.directDiffuse+=directLight.color*diffuseColor.rgb*vec3(1.2,1.2,.45)*th*RECIPROCAL_PI; }\n #endif`); });
  ctx.weatherize(mWood); ctx.weatherize(mLeaf, { snow: 0.6, wet: 0.5 }); const dW = patch(new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking }), 'sapWD', uni, vs), dL = patch(new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, side: THREE.DoubleSide, map, alphaTest: 0.45 }), 'sapLD', uni, vs);
  const at = [new THREE.InstancedBufferAttribute(iA, 4), new THREE.InstancedBufferAttribute(iB, 4)]; at.forEach((q) => q.setUsage(THREE.DynamicDrawUsage)); const meshes = [[geo.wood, mWood, dW], [geo.leaf, mLeaf, dL]].map(([g, m, d]) => { g.setAttribute('iA', at[0]); g.setAttribute('iB', at[1]); g.instanceCount = 0; const o = new THREE.Mesh(g, m); o.customDepthMaterial = d; o.castShadow = o.receiveShadow = true; o.frustumCulled = false; root.add(o); return o; });

  // ================================================================ where they stand
  const p0 = V(), far = (x, z, p) => Math.hypot(x - p.x, z - p.z), PL = L.PLACES;
  const open = (x, z, room = 1.35) => { p0.set(x, 0, z); const y = L.height(x, z); for (const s of ph.near(x, z)) { if (s.tag === 'sapling' || s.dyn) continue; for (const h of [0.5, 1.8, 3.2]) { p0.y = y + h; if (ph.sdf(s, p0) < (h > 1 ? room * 0.7 : room)) return false; } } return true; };
  function grow(x, z, h, r, yaw = R() * 6.283) {
    if (list.length >= MAX) return null; const y = L.height(x, z), S = new Stem(h, r), id = list.length, t = { id: 'sapling' + id, row: id, x, y, z, h, r, yaw, stem: S, tag: 'sapling', shake: 0, held: false, busy: 0, wx: 0, wz: 0, get bend() { return Math.hypot(S.tx, S.tz); },
      /** World point and trunk turn at s (0 base, 1 tip) on the bent tree. */
      curve(s, out = V()) { S.at(s, out); out.x += x; out.y += y; out.z += z; return out; }, turn: (s, out) => S.turnAt(s, out),
      push(dx, dz, k = 1) { const l = Math.hypot(dx, dz) || 1; S.vx += (dx / l) * k * 1.5; S.vz += (dz / l) * k * 1.5; t.shake = Math.min(1.5, t.shake + 0.5 * k); },
      /** How far it can be folded toward (dx, dz) before the tip meets the ground (rad). */
      foldTo(dx, dz) { G0.copy(S); G0.px = G0.pz = 0; let lo = 1.2, hi = 2.9; for (let i = 0; i < 9; i++) { const m = (lo + hi) / 2; G0.tx = dx * m; G0.tz = dz * m; G0.nodes(); let ok = true; for (let j = 8; j <= N; j++) { const o = j * 5; if (G0.n[o + 1] + y < ph.groundY(x + G0.n[o], z + G0.n[o + 2]) + 0.07) { ok = false; break; } } if (ok) lo = m; else hi = m; } return lo; } };
    t.s = ph.addStatic({ type: 'capsule', a: V(x, y - 0.2, z), b: V(x, y + 1.35, z), r: 0.065, r2: 0.05 }, { tag: 'sapling', ref: t, climbable: false, walkable: false, rigid: false }); list.push(t); return t;
  }
  const G0 = new Stem(4, 0.035); const pick = () => { const h = R.range(3.4, 4.7); let r = R.range(0.031, 0.037) * Math.sqrt(h / 4); while (!folds(r, h)) r -= 0.001; return [h, r]; };
  for (const q of ctx.skinnyTrees || []) if (folds(q.r, q.h)) grow(q.x, q.z, q.h, q.r, q.yaw);
  const ok = (x, z, gap) => { const pd = L.pathDistance(x, z), sf = L.surface(x, z); return (sf === 'grass' || (sf === 'sand' && L.height(x, z) > 0.9)) && pd > 2.3 && L.normal(x, z, 0.8)[1] > 0.9 && far(x, z, PL.pond) > PL.pond.r + 2 && far(x, z, PL.crystals) > 6 && far(x, z, PL.yard) > 13 && far(x, z, PL.elder) > 13 /* the Elder is seen whole */ && !list.some((t) => far(x, z, t) < gap) && open(x, z); };
  for (const pts of [L.PATH, L.PATH_W, L.PATH_E]) for (let i = 0; i < pts.length - 1; i++) { const a = pts[i], b = pts[i + 1], l = Math.hypot(b[0] - a[0], b[1] - a[1]); for (let d = 5; d < l; d += 9) { const t = d / l; for (let k = 0; k < 24; k++) { const x = lerp(a[0], b[0], t) + R.range(-6.5, 6.5), z = lerp(a[1], b[1], t) + R.range(-6.5, 6.5); if (L.pathDistance(x, z) < 6.5 && ok(x, z, 5)) { grow(x, z, ...pick()); break; } } } } // first of all beside the trails, where she passes
  const want = Math.min(MAX - 4, list.length + 12); for (let i = 0; i < 900 && list.length < want; i++) { const a = R() * 6.283, d = Math.sqrt(R()) * 88, x = Math.cos(a) * d, z = Math.sin(a) * d; if (ok(x, z, 6)) grow(x, z, ...pick()); }

  // ================================================================ per frame
  const wv = { x: 0, z: 0 }, fr = new THREE.Frustum(), pm = new THREE.Matrix4(), sph = new THREE.Sphere(V(), 3.6); let acc = 0;
  function simulate(t, dt) {
    const S = t.stem, n = Math.max(1, Math.ceil(dt / 0.0084)), h = dt / n; env.windAt(t.x, t.z, wv); const l = Math.hypot(wv.x, wv.z) + 1e-4, e = 0.055 * Math.pow(l / 5, 1.6), f = Math.min(e, 0.5) / l; S.ex = wv.x * f * (S.w || t.held ? 0 : 1); S.ez = wv.z * f * (S.w || t.held ? 0 : 1);
    for (let i = 0; i < n; i++) { if (t.held) t.hold?.(h); else { S.step(h, S.cargo ? 0.3 : 1); if (t.onStep && t.onStep(h) === false) t.onStep = null; } }
    if (!t.held) { const b = Math.hypot(S.tx, S.tz); if (b > 1.1) { const m = t.foldTo(S.tx / b, S.tz / b); if (b > m) { const k = m / b; S.tx *= k; S.tz *= k; const vr = (S.vx * S.tx + S.vz * S.tz) / m; if (vr > 0) { S.vx -= (vr * S.tx / m) * 1.25; S.vz -= (vr * S.tz / m) * 1.25; if (vr > 1.5) ev.emit('saplingDown', { tree: t, speed: vr }); } } } }
    t.shake *= Math.exp(-2.2 * dt); S.nodes(); const on = !t.busy && Math.hypot(S.tx, S.tz) < 0.55; if (on !== t.s.enabled) t.s.enabled = on;
  }
  const calm = ctx.weatherize(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8 })), calmLeaf = ctx.weatherize(new THREE.MeshStandardMaterial({ map, alphaTest: 0.45, side: THREE.DoubleSide, roughness: 0.6 }), { snow: 0.6, wet: 0.5 });
  const api = { list, grow, folds, Stem, group: root, still: [calm, calmLeaf],
    /** The laser took it down: it is no longer one of the folding trees. -> its shape */
    cut(t) { const i = list.indexOf(t); if (i >= 0) list.splice(i, 1); ph.removeStatic(t.s); t.gone = true; ev.emit('saplingCut', { tree: t }); return geo; },
    /** Closest standing sapling to a point, for her to jump on. */
    near(x, z, r) { let b = null, d = r; for (const t of list) { const q = Math.hypot(t.x - x, t.z - z); if (q < d) { d = q; b = t; } } return b; },
    update(dt) {
      if (dt <= 0) return; const P = ctx.player.pos, cam = ctx.camera, cp = cam.position; cam.updateMatrixWorld(); fr.setFromProjectionMatrix(pm.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse)); let n = 0; const K = ctx.quality.tier === 'low' ? 62 : 95, sr = ctx.quality.shadowRange + 3, frame = ctx.time.frame;
      for (const t of list) { const dx = t.x - P.x, dz = t.z - P.z, d2 = dx * dx + dz * dz, dc = Math.hypot(t.x - cp.x, t.z - cp.z), S = t.stem; if (dc > K && !t.busy) continue; const near = d2 < 900 || t.busy; if (near || (frame + t.row) % 3 === 0) { simulate(t, near ? dt : Math.min(0.05, dt * 3)); // brushing past makes it rock
            if (!t.busy && d2 < 1.3 && Math.abs(P.y - t.y) < 2) { const v = ctx.player.vel, s = Math.hypot(v.x, v.z); if (s > 0.8) { S.vx += v.x * dt * 1.3; S.vz += v.z * dt * 1.3; t.shake = Math.min(1, t.shake + s * dt * 0.8); } }
            const o = t.row * 2 * (N + 1) * 4, o2 = o + (N + 1) * 4, q = S.n; const vx = S.vx, vz = S.vz; for (let i = 0; i <= N; i++) { const k = i * 5, a = o + i * 4, b = o2 + i * 4, m = t.stem.arm(i / N); D[a] = q[k]; D[a + 1] = q[k + 1]; D[a + 2] = q[k + 2]; D[a + 3] = t.shake + 0.12 * env.rain; D[b] = q[k + 3]; D[b + 1] = q[k + 4]; D[b + 2] = vx * m; D[b + 3] = vz * m; } }
        sph.center.set(t.x, t.y + t.h * 0.5, t.z); sph.radius = t.h * 0.75 + 0.6; if (d2 > sr * sr && !fr.intersectsSphere(sph)) continue; const j = n * 4; iA[j] = t.x; iA[j + 1] = t.y; iA[j + 2] = t.z; iA[j + 3] = t.h; iB[j] = Math.cos(t.yaw); iB[j + 1] = Math.sin(t.yaw); iB[j + 2] = t.row; iB[j + 3] = (t.r / 0.035 + t.h / 4.2) / 2; n++; }
      for (const m of meshes) { m.geometry.instanceCount = n; m.visible = n > 0; } if (n) { at[0].needsUpdate = at[1].needsUpdate = true; tex.needsUpdate = true; }
    } };
  ev.on('impact', ({ pos, strength = 1 }) => { if (!pos) return; for (const t of list) { const dx = t.x - pos.x, dz = t.z - pos.z, d = Math.hypot(dx, dz); if (d < 0.8 && pos.y < t.y + t.h) t.push(dx, dz, Math.min(1.2, strength * 0.2)); } });
  for (const t of list) { t.stem.nodes(); const o = t.row * 2 * (N + 1) * 4; for (let i = 0; i <= N; i++) { D[o + i * 4] = t.stem.n[i * 5]; D[o + i * 4 + 1] = t.stem.n[i * 5 + 1]; D[o + i * 4 + 2] = t.stem.n[i * 5 + 2]; } }
  ctx.saplings = api; return api;
}
