// Sea state shared by terrain (wet sand), rocks and ocean. The same formulas exist in JS and GLSL so swimming, splashes and pixels agree.
// s = metres offshore (negative on land). Open swell = 5 Gerstner waves; near land they hand over to breakers that follow the shoreline and run up the beach.
import * as THREE from 'three';
import { shoreR } from './layout.js';

const T = Math.PI * 2, SH = 1024;
/** [direction, wavelength m, amplitude m, steepness] */
export const SWELL = [[0.6, 47, 0.30, 0.55], [1.35, 31, 0.19, 0.6], [-0.25, 19, 0.115, 0.7], [2.1, 11.7, 0.065, 0.7], [0.95, 7.1, 0.036, 0.75]];
const W = SWELL.map(([a, l, A, q]) => { const k = T / l; return { x: Math.cos(a), z: Math.sin(a), k, w: Math.sqrt(9.81 * k), A, q }; });
const f = (x) => { const s = x.toFixed(6); return s; };

export function seaState(ctx) {
  if (ctx.sea) return ctx.sea; const d = new Uint16Array(SH * 4), H = THREE.DataUtils.toHalfFloat, h2f = THREE.DataUtils.fromHalfFloat;
  for (let i = 0; i < SH; i++) { const r = shoreR(((i + 0.5) / SH) * T), a = H(r); d[i * 4] = a; d[i * 4 + 1] = H(r - h2f(a)); d[i * 4 + 3] = H(1); }
  const tex = new THREE.DataTexture(d, SH, 1, THREE.RGBAFormat, THREE.HalfFloatType); tex.wrapS = THREE.RepeatWrapping; tex.magFilter = tex.minFilter = THREE.LinearFilter; tex.needsUpdate = true;
  /** uSea: x = open swell scale, y = breaker scale, z = choppiness of small waves, w = storm 0..1 */
  return (ctx.sea = { uniforms: { tShore: { value: tex }, uSea: { value: new THREE.Vector4(1, 1, 1, 0) }, uSeaT: { value: 0 } }, tex });
}
/** Smoothly follow the weather. Called by the ocean each frame. */
export function seaUpdate(ctx, dt) { const e = ctx.env, u = ctx.sea.uniforms, v = u.uSea.value, k = 1 - Math.exp(-dt * 0.35), wind = Math.hypot(e.wind.x, e.wind.z), st = Math.min(1, e.storm || 0); v.x += (0.62 + wind * 0.075 + st * 1.5 - v.x) * k; v.y += (0.85 + wind * 0.03 + st * 0.85 - v.y) * k; v.z += (0.55 + wind * 0.07 + st * 0.5 - v.z) * k; v.w += (st - v.w) * k; u.uSeaT.value += dt; }
export function seaSnap(ctx) { seaUpdate(ctx, 60); ctx.sea.uniforms.uSeaT.value -= 60; }

const wob = (a, t) => 1.5 * Math.sin(3 * a + 0.7) + 0.9 * Math.sin(7 * a + 2.1 + t * 0.05) + 0.45 * Math.sin(17 * a + 0.4);
const sst = (a, b, x) => { x = Math.min(1, Math.max(0, (x - a) / (b - a))); return x * x * (3 - 2 * x); };
const breaker = (s, a, t, amp) => { const ph = T * 5 * Math.log(1 + Math.max(s, 0) / 25) + t * 1.02 + wob(a, t), u = ph / T - Math.floor(ph / T), p = 1.5 * sst(0, 0.26, u) * Math.pow(1 - u, 1.35), v = 0.72 + 0.28 * Math.sin(ph * 0.31 + a * 9); return amp * v * (sst(50, 15, s) * (0.20 + 0.13 * sst(0.5, 9, s))) * (p - 0.32); };
const D = { x: 0, y: 0, z: 0 };
function gerst(x, z, t, sc) { D.x = D.y = D.z = 0; for (const w of W) { const p = w.k * (w.x * x + w.z * z) - w.w * t, A = w.A * sc, s = Math.sin(p); D.y += A * Math.cos(p); D.x -= w.q * A * w.x * s; D.z -= w.q * A * w.z * s; } }
/** Sea surface height at x,z now. */
export function seaHeight(ctx, x, z) { const u = ctx.sea.uniforms, S = u.uSea.value, t = u.uSeaT.value, a = Math.atan2(z, x), s = Math.hypot(x, z) - shoreR(a), g = sst(3, 48, s); let y = 0; if (g > 0) { gerst(x, z, t, S.x * g); const dx = D.x, dz = D.z; gerst(x - dx, z - dz, t, S.x * g); y = D.y; } return y + breaker(s, a, t, S.y); }

export const SEA_GLSL = /* glsl */`
uniform sampler2D tShore; uniform vec4 uSea; uniform float uSeaT;
float seaWob(float a){ return 1.5*sin(3.*a+.7)+.9*sin(7.*a+2.1+uSeaT*.05)+.45*sin(17.*a+.4); }
/** x = metres offshore, y = angle */
vec2 shoreSA(vec2 p){ float a=atan(p.y,p.x); vec4 q=textureLod(tShore,vec2(a/6.2831853,.5),0.); return vec2(length(p)-q.x-q.y,a); }
float seaPhase(vec2 sa,float t){ return 31.4159265*log(1.+max(sa.x,0.)/25.)+t*1.02+seaWob(sa.y); }
float seaEnv(vec2 sa,float ph){ return uSea.y*(.72+.28*sin(ph*.31+sa.y*9.))*smoothstep(50.,15.,sa.x)*(.20+.13*smoothstep(.5,9.,sa.x)); }
float seaProf(float u){ return 1.5*smoothstep(0.,.26,u)*pow(1.-u,1.35)-.32; }
float seaBreaker(vec2 sa,float ph){ return seaEnv(sa,ph)*seaProf(fract(ph/6.2831853)); }
/** Waves too short for the local mesh cell fade out. Gerstner displacement (xyz) and slope sums (n.xz, jacobian-ish fold in w) */
vec3 seaSwell(vec2 p,float sc,float cell,out vec3 nf){ vec3 d=vec3(0.); nf=vec3(0.); float ph,s,c,A;
${W.map((w) => `ph=${f(w.k)}*(${f(w.x)}*p.x+${f(w.z)}*p.y)-${f(w.w)}*uSeaT; s=sin(ph); c=cos(ph); A=${f(w.A)}*sc*(1.-smoothstep(.2,.4,cell*${f(w.k / T)})); d+=vec3(${f(-w.q * w.x)}*A*s,A*c,${f(-w.q * w.z)}*A*s); nf+=vec3(${f(w.k * w.x)}*A*s,${f(w.k * w.z)}*A*s,${f(w.q * w.k)}*A*c);`).join('\n')} return d; }
`;
