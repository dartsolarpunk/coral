// Coral's own voice: roar, snarl, growl, grunt, hurt cry, chuff and contented rumble. No recordings: each sound is air pushed through a model of a big cat's throat.
//   1. The folds. One puff of air per cycle. Big cats' folds are thick and square, so at full force the cycles stop being equal: every 2nd or 3rd one drops, or they
//      go wild for a moment. `rough` 0..1 says how often. Soft tissue above them flutters at its own pace and chops the sound (`flut` Hz, `chop` 0..1).
//   2. The throat. A chain of short tubes 31 cm long with waves running both ways. Opening the jaw widens the front tubes, and that is what turns "mmrr" into "raaow".
//   3. Hiss of air at the folds and at the soft palate, strongest while the folds are open.
// Tuned to: growl 40-67 Hz in a tigress (Titze 2010), tiger roar 83-246 Hz, mean 158, big cat roars 0.5-1.5 s each (cited in Klemuk 2011), leopard 50-3000 Hz with most
// energy near 150 Hz (hearinghealthmatters.org), female jaguar's throat 310 mm (Weissengruber 2002). Plain functions: tools/voice-check.mjs runs and measures them in node.
import { BANK, loop } from './synth.js';
import { clamp, lerp, rng } from '../core/util.js';
const TAU = Math.PI * 2, SR = 24000;
/** A number, or a curve [t0,v0, t1,v1, ...] eased between its points. */
const at = (p, t) => { if (typeof p === 'number') return p; if (t <= p[0]) return p[1]; for (let i = 2; i < p.length; i += 2) if (t < p[i]) { const k = (t - p[i - 2]) / (p[i] - p[i - 2]); return lerp(p[i - 1], p[i + 1], k * k * (3 - 2 * k)); } return p[p.length - 1]; };

/** One throat singing one score {len s, tract cm, f0 Hz, amp, jaw, rough, air, flut, chop, press (1 = hard and bright)}. Every entry but len and tract may be a curve. */
export function throat(sr, r, s) {
  const n = Math.floor(sr * s.len), out = new Float32Array(n), N = Math.max(12, Math.round((s.tract || 31) * sr / 35000)), velum = Math.round(N * 0.56);
  let R = new Float64Array(N + 1), L = new Float64Array(N + 1), JR = new Float64Array(N + 1), JL = new Float64Array(N + 1); const A = new Float64Array(N), K = new Float64Array(N + 1), G = {};
  const shape = (jaw) => { for (let i = 0; i < N; i++) { const u = i / (N - 1), m = clamp((u - 0.55) / 0.45); const back = 2.5 + lerp(8, 2.2, jaw) * Math.sin(Math.PI * Math.min(1, u / 0.62)) ** 2; let a = u < 0.55 ? back : lerp(0.7 + 4 * Math.sin(Math.PI * m) ** 0.8, 8 + 34 * m ** 0.9, jaw); if (Math.abs(i - velum) < 2) a = lerp(1.6, 4.5, jaw); A[i] = a; } for (let i = 1; i < N; i++) K[i] = (A[i - 1] - A[i]) / (A[i - 1] + A[i]); G.lip = -lerp(0.94, 0.72, jaw); };
  let sway = 0, ph = 0, amp = 1, per = 1, mode = 0, left = 0, beat = 0, fl = r(), fk = 1, lipLp = 0, n1 = 0, n2 = 0, drift = 0, y1 = 0, f0 = 100, level = 0, rough = 0, air = 0, press = 0, chop = 0, flut = 34;
  for (let i = 0; i < n; i++) {
    if (i % 32 === 0) { const t = i / sr; sway += (r() - 0.5 - sway) * 0.05; shape(clamp(at(s.jaw, t) * (1 + sway * 1.6))); /* flesh never holds still */ f0 = at(s.f0, t); level = at(s.amp, t); rough = at(s.rough ?? 0.3, t); air = at(s.air ?? 0.3, t); press = at(s.press ?? 0.6, t); chop = at(s.chop ?? 0.3, t); flut = at(s.flut ?? 34, t); }
    drift += ((r() * 2 - 1) * 1.4 - drift) * 0.003; ph += f0 * per * (1 + drift) / sr;
    if (ph >= 1) { ph -= 1; beat++; if (--left <= 0) { const q = r(); mode = q > rough ? 0 : q < rough * 0.3 ? 3 : q < rough * 0.62 ? 2 : 1; left = 4 + Math.floor(r() * 9); } // 0 even, 2 every other cycle weak, 3 two of three weak, 1 wild
      amp = 1 - r() * 0.12; per = 1 + (r() * 2 - 1) * (0.015 + 0.05 * rough); if (mode === 2 && beat % 2) amp *= 0.4; if (mode === 3 && beat % 3) amp *= beat % 3 === 1 ? 0.33 : 0.6; if (mode === 1) { amp *= 0.3 + 0.7 * r(); per *= 0.78 + 0.5 * r(); } }
    const oq = lerp(0.8, 0.45, press), x = ph / oq, open = x < 1 ? 6.75 * x * x * (1 - x) * amp : 0; // opens slowly, snaps shut: the snap is what makes it bright
    fl += flut * fk / sr; if (fl >= 1) { fl -= 1; fk = 0.8 + r() * 0.45; } const push = level * (1 - chop * Math.pow(0.5 + 0.5 * Math.cos(TAU * fl), 2)), w = r() * 2 - 1; n1 += (w - n1) * 0.10; n2 += (r() * 2 - 1 - n2) * 0.17; // turbulence, dull before the mouth brightens it
   
    JR[0] = L[0] * (0.78 - 0.25 * open) + ((open - 0.33 * oq) * (1 - air * 0.4) + n1 * air * (0.04 + 0.5 * open)) * push; // from the folds
    for (let k = 1; k < N; k++) { const q = K[k] * (R[k - 1] + L[k]); JR[k] = R[k - 1] - q; JL[k] = L[k] + q; }
    lipLp += (R[N - 1] - lipLp) * 0.7; JL[N] = lipLp * G.lip; const hiss = n2 * air * push * (0.012 + 0.17 * open); JR[velum] += hiss; JL[velum] += hiss;
    for (let k = 0; k < N; k++) { R[k] = JR[k] * 0.986; L[k] = JL[k + 1] * 0.986; }
    const y = R[N - 1] * (1 + G.lip); out[i] = y - y1 * 0.9; y1 = y; // a mouth radiates the change of the flow
  }
  return out;
}

/** Second-order filter. type: 'hp' | 'lp' | 'peak' (gain dB). */
function eq(a, sr, type, f, q, db = 0) { const w = TAU * f / sr, c = Math.cos(w), al = Math.sin(w) / (2 * q), g = Math.pow(10, db / 40); const [b0, b1, b2, a0, a1, a2] = type === 'hp' ? [(1 + c) / 2, -1 - c, (1 + c) / 2, 1 + al, -2 * c, 1 - al] : type === 'lp' ? [(1 - c) / 2, 1 - c, (1 - c) / 2, 1 + al, -2 * c, 1 - al] : [1 + al * g, -2 * c, 1 - al * g, 1 + al / g, -2 * c, 1 - al / g]; let x1 = 0, x2 = 0, y1 = 0, y2 = 0; for (let i = 0; i < a.length; i++) { const x = a[i], y = (b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2) / a0; x2 = x1; x1 = x; y2 = y1; y1 = y; a[i] = y; } return a; }
const peak = (a) => { let m = 1e-9; for (const v of a) m = Math.max(m, Math.abs(v)); return m; };
/** Loudness of the loudest 200 ms, so that `drive` means the same for every sound. */
const strong = (a, sr) => { const w = Math.floor(sr * 0.2); let e = 0, m = 1e-12; for (let i = 0; i < a.length; i++) { e += a[i] * a[i] - (i >= w ? a[i - w] * a[i - w] : 0); m = Math.max(m, e); } return Math.sqrt(m / Math.min(w, a.length)); };
/** Mix throats [score, gain], shape them for small speakers and press them loud without a hard edge. */
function voice(sr, r, layers, { drive = 1.4, low = 70, body = 0, bite = 0, top = 9000, pk = 0.92 } = {}) {
  let o = null; for (const [s, g] of layers) { const a = throat(sr, r, s), k = g / strong(a, sr); o ??= new Float32Array(Math.floor(sr * Math.max(...layers.map((q) => q[0].len)))); const d = Math.floor(sr * (s.at || 0)); for (let i = 0; i < a.length && i + d < o.length; i++) o[i + d] += a[i] * k; }
  eq(o, sr, 'hp', low, 0.7); if (body) eq(o, sr, 'peak', 720, 0.8, body); if (bite) eq(o, sr, 'peak', 1900, 0.7, bite); eq(o, sr, 'lp', Math.min(top, sr * 0.45), 0.7);
  const k = drive / strong(o, sr); for (let i = 0; i < o.length; i++) o[i] = Math.tanh(o[i] * k * 0.5); eq(o, sr, 'hp', low * 0.7, 0.7);
  const m = pk / peak(o), f = Math.min(200, o.length >> 3); for (let i = 0; i < o.length; i++) o[i] *= m * Math.min(1, i / 60, (o.length - 1 - i) / f); return o;
}

/** When the jaw opens and shuts in a roar. panther/animator.js moves her real jaw on the same clock. */
export const ROAR = { open: [0.24, 0.46], shut: [1.5, 2.15], end: 2.2 };
const jaw = (b = 1, a = 0.3) => [0, a * 0.6, ROAR.open[0], a, ROAR.open[1], b, ROAR.shut[0], b * 0.7, ROAR.shut[1], a, 2.9, a * 0.7];
// Every roar: a rumble behind bared teeth, the jaw drops and it bursts out, holds and tears, sinks back into a growl, and ends on a breath.
const ROARS = [
  { f0: [0, 46, 0.24, 62, 0.42, 128, 0.62, 172, 0.95, 164, 1.35, 138, 1.8, 92, 2.15, 58, 2.7, 42], amp: [0, 0, 0.06, 0.6, 0.26, 0.85, 0.46, 1, 1.05, 0.96, 1.5, 0.84, 1.9, 0.85, 2.3, 0.75, 2.6, 0.45, 2.85, 0], rough: [0, 0.5, 0.4, 0.2, 0.8, 0.35, 1.3, 0.85, 2, 0.7] },
  { f0: [0, 48, 0.24, 66, 0.4, 118, 0.55, 150, 0.8, 134, 0.98, 188, 1.25, 176, 1.6, 120, 2.05, 66, 2.7, 44], amp: [0, 0, 0.06, 0.6, 0.26, 0.8, 0.44, 0.9, 0.74, 0.7, 0.98, 1, 1.45, 0.9, 1.9, 0.8, 2.3, 0.7, 2.6, 0.45, 2.85, 0], rough: [0, 0.5, 0.4, 0.25, 0.75, 0.75, 1, 0.25, 1.5, 0.85, 2, 0.7] },
  { f0: [0, 44, 0.24, 58, 0.4, 112, 0.6, 146, 1, 150, 1.4, 124, 1.8, 84, 2.15, 54, 2.7, 40], amp: [0, 0, 0.06, 0.65, 0.26, 0.9, 0.44, 1, 0.9, 1, 1.5, 0.94, 1.95, 0.9, 2.35, 0.8, 2.6, 0.5, 2.85, 0], rough: [0, 0.6, 0.4, 0.4, 0.8, 0.7, 1.4, 0.95, 2, 0.8] }];
const roar = (v) => (sr, r) => { const q = ROARS[v], up = (k) => q.f0.map((x, i) => (i % 2 ? x * k : x));
  return voice(sr, r, [
    [{ len: 2.9, tract: 31, f0: q.f0, amp: q.amp, jaw: jaw(), rough: q.rough, air: [0, 0.4, 0.5, 0.34, 2, 0.4, 2.5, 0.95], press: [0, 0.45, 0.5, 0.8, 1.4, 0.75, 2.2, 0.5], flut: 31, chop: [0, 0.6, 0.45, 0.22, 1.2, 0.4, 2, 0.7] }, 1],
    [{ len: 2.9, tract: 34, f0: up(0.5), amp: q.amp, jaw: jaw(0.8), rough: 0.8, air: 0.25, press: 0.7, flut: 27, chop: 0.5 }, 0.55], // chest: an octave under
    [{ len: 2.9, tract: 27, f0: up(1.03), amp: q.amp.map((x, i) => (i % 2 ? x ** 1.8 : x)), jaw: jaw(1, 0.2), rough: 0.95, air: 0.75, press: 0.9, flut: 58, chop: 0.55 }, 0.42]], // the tear on top
    { drive: 2.1, low: 62, body: 5.5, bite: 4, top: 5200 }); };
/** Short push of air through the throat as she leaps or lands. */
const grunt = (v) => (sr, r) => { const k = [1, 1.12, 0.9][v]; return voice(sr, r, [[{ len: 0.34, f0: [0, 84 * k, 0.07, 122 * k, 0.3, 70 * k], amp: [0, 0, 0.035, 1, 0.14, 0.6, 0.32, 0], jaw: [0, 0.2, 0.08, 0.42, 0.3, 0.15], rough: 0.35, air: [0, 0.3, 0.12, 0.5, 0.3, 1], press: 0.55, chop: 0.2 }, 1]], { drive: 1.1, body: 3, bite: 3, top: 4200 }); };
/** Something hit her: a short, sharp yowl that breaks into a snarl. */
const hurt = (sr, r) => voice(sr, r, [
  [{ len: 0.75, tract: 28, f0: [0, 150, 0.09, 262, 0.28, 214, 0.7, 110], amp: [0, 0, 0.05, 1, 0.3, 0.8, 0.72, 0], jaw: [0, 0.3, 0.09, 0.9, 0.4, 0.6, 0.7, 0.3], rough: [0, 0.2, 0.25, 0.5, 0.5, 0.9], air: [0, 0.3, 0.4, 0.7], press: 0.8, flut: 44, chop: [0, 0.1, 0.3, 0.6] }, 1],
  [{ len: 0.75, tract: 32, f0: [0, 75, 0.09, 128, 0.7, 60], amp: [0, 0, 0.06, 0.8, 0.35, 1, 0.72, 0], jaw: 0.5, rough: 0.8, air: 0.5, chop: 0.5 }, 0.4]], { drive: 1.4, low: 90, body: 2, bite: 4, top: 5600 });
/** Contented rumble when she rests: each breath out and in over a closed mouth. Loops. */
const rumble = (sr, r) => { const b = [0, 0.35, 0.65, 1, 1.25, 0.35, 1.4, 0.3, 2, 0.8, 2.6, 0.35, 2.8, 0.42]; return loop(voice(sr, r, [[{ len: 2.8, f0: [0, 27, 0.65, 29, 1.3, 24, 2.6, 27], amp: b, jaw: 0.14, rough: 0.25, air: 0.45, press: 0.6, chop: 0.1 }, 1]], { drive: 0.7, low: 45, body: 4, top: 1800 }), sr, 0.2); };
export const CAT = { roar0: roar(0), roar1: roar(1), roar2: roar(2), effort0: grunt(0), effort1: grunt(1), effort2: grunt(2), hurt, purr: rumble };
// Each has a seed of its own, so a sound stays exactly the one that was measured, whatever else joins the bank.
const SEED = { roar0: 11, roar1: 12, roar2: 13, effort0: 21, effort1: 22, effort2: 23, hurt: 31, purr: 41 };
for (const k in CAT) BANK[k] = [SR, (sr) => CAT[k](sr, rng(SEED[k]))];
