// Small math + noise helpers shared by every module. Pure JS (also runs in node).
export const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
export const lerp = (a, b, t) => a + (b - a) * t;
export const smoothstep = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
/** Frame-rate independent smoothing: move a toward b with rate k (1/s). */
export const damp = (a, b, k, dt) => lerp(b, a, Math.exp(-k * dt));
export const wrapAngle = (a) => { a = (a + Math.PI) % (2 * Math.PI); return (a < 0 ? a + 2 * Math.PI : a) - Math.PI; };
export const dampAngle = (a, b, k, dt) => a + wrapAngle(b - a) * (1 - Math.exp(-k * dt));

/** Seeded random generator: const r = rng(7); r() -> 0..1 */
export function rng(seed = 1) {
  let s = (seed * 2654435761) >>> 0 || 1;
  const f = () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  f.range = (a, b) => a + (b - a) * f();
  f.pick = (arr) => arr[Math.floor(f() * arr.length)];
  f.sign = () => (f() < 0.5 ? -1 : 1);
  return f;
}

const hash2 = (x, y, s) => { let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(s, 1274126177); h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967295; };
const hash3 = (x, y, z, s) => hash2(x ^ Math.imul(z, 1440670441), y ^ Math.imul(z, 3266489917), s);
/** Value noise, -1..1 */
export function noise2(x, y, s = 0) {
  const xi = Math.floor(x), yi = Math.floor(y); let fx = x - xi, fy = y - yi;
  fx = fx * fx * fx * (fx * (fx * 6 - 15) + 10); fy = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
  return lerp(lerp(hash2(xi, yi, s), hash2(xi + 1, yi, s), fx), lerp(hash2(xi, yi + 1, s), hash2(xi + 1, yi + 1, s), fx), fy) * 2 - 1;
}
export function noise3(x, y, z, s = 0) {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z); let u = x - xi, v = y - yi, w = z - zi;
  u = u * u * (3 - 2 * u); v = v * v * (3 - 2 * v); w = w * w * (3 - 2 * w);
  const l = (k) => lerp(lerp(hash3(xi, yi, k, s), hash3(xi + 1, yi, k, s), u), lerp(hash3(xi, yi + 1, k, s), hash3(xi + 1, yi + 1, k, s), u), v);
  return lerp(l(zi), l(zi + 1), w) * 2 - 1;
}
export function fbm2(x, y, oct = 4, s = 0) { let a = 0.5, f = 1, r = 0; for (let i = 0; i < oct; i++) { r += a * noise2(x * f, y * f, s + i); f *= 2.03; a *= 0.5; } return r; }
export function fbm3(x, y, z, oct = 4, s = 0) { let a = 0.5, f = 1, r = 0; for (let i = 0; i < oct; i++) { r += a * noise3(x * f, y * f, z * f, s + i); f *= 2.03; a *= 0.5; } return r; }

/** Tiny event emitter used as ctx.events */
export function emitter() {
  const m = new Map();
  return {
    on(k, f) { (m.get(k) || m.set(k, new Set()).get(k)).add(f); return () => m.get(k).delete(f); },
    emit(k, d) { m.get(k)?.forEach((f) => f(d)); },
  };
}
