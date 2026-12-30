// Extra sounds for the trees she folds, her claws and teeth, and small animals. They join the sample bank before audio.js bakes it.
import { BANK } from './synth.js';
import { clamp, lerp } from '../core/util.js';
const TAU = Math.PI * 2, make = (sr, sec, f) => { const n = Math.floor(sr * sec), o = new Float32Array(n); for (let i = 0; i < n; i++) o[i] = f(i / sr); return o; };
const norm = (a, pk = 0.9) => { let m = 1e-6; for (const v of a) m = Math.max(m, Math.abs(v)); const f = Math.min(80, a.length >> 2); for (let i = 0; i < a.length; i++) a[i] *= (pk / m) * Math.min(1, i / f, (a.length - 1 - i) / f); return a; };
/** Two-pole band filter with a moving centre. */
const band = (sr) => { let a = 0, b = 0; return (x, f, q) => { const g = Math.tan(Math.PI * Math.min(f, sr * 0.45) / sr), k = 1 / q, d = 1 / (1 + g * (g + k)), v = x - b, y = d * (a + g * v), z = b + g * y; a = 2 * y - a; b = 2 * z - b; return y * k; }; };
const M = 24000, add = (n, f) => { BANK[n] ??= [M, f]; };
// green wood under load: a burst of slipping fibres that quickens
add('creak', (sr, r) => { const a = band(sr), b = band(sr); let ph = 0, e = 0; return norm(make(sr, 0.8, (t) => { const u = t / 0.8, rate = lerp(28, 74, u * u); ph += rate / sr; if (ph > 1) { ph -= 1; e = 0.5 + r() * 0.5; } e *= Math.exp(-190 / sr); const x = e * (r() * 2 - 1 + 0.6); return (a(x, lerp(420, 640, u), 7) + 0.6 * b(x, lerp(1150, 1500, u), 9)) * Math.sin(Math.PI * Math.pow(u, 0.7)); })); });
// a branch cutting the air, twice: up, and the smaller swing back
add('whip', (sr, r) => { const a = band(sr), b = band(sr); return norm(make(sr, 0.75, (t) => { const x = r() * 2 - 1, g = (c, w) => Math.exp(-(((t - c) / w) ** 2)); return a(x, 380 + 1500 * g(0.15, 0.07) + 500 * g(0.48, 0.09), 2.2) * (g(0.15, 0.075) + 0.36 * g(0.48, 0.1)) + b(x, 3600, 0.8) * 0.25 * g(0.17, 0.09); })); });
add('swish', (sr, r) => { const a = band(sr); return norm(make(sr, 0.26, (t) => { const u = t / 0.26; return a(r() * 2 - 1, lerp(900, 2600, Math.sin(Math.PI * Math.pow(u, 0.8))), 1.6) * Math.pow(Math.sin(Math.PI * Math.pow(u, 0.75)), 2); })); });
// teeth meeting
add('snap', (sr, r) => { const a = band(sr), b = band(sr); return norm(make(sr, 0.12, (t) => { const x = (r() * 2 - 1) * Math.exp(-t * 90); return a(x, 1900, 3) + 1.4 * b(x, 620, 4) + Math.sin(TAU * 210 * t) * Math.exp(-t * 60) * 0.5; })); });
add('squeak', (sr, r) => { let ph = 0; return norm(make(sr, 0.2, (t) => { const u = t / 0.2; ph += (1500 + 900 * Math.sin(Math.PI * Math.pow(u, 0.6)) + 60 * Math.sin(TAU * 70 * t)) / sr; return (Math.sin(TAU * ph) + 0.35 * Math.sin(TAU * 2 * ph) + 0.12 * (r() * 2 - 1)) * Math.pow(Math.sin(Math.PI * u), 1.3); })); });
const cluck = (n, up) => (sr, r) => { const a = band(sr), b = band(sr); let ph = 0; return norm(make(sr, n * 0.13, (t) => { const i = Math.min(n - 1, Math.floor(t / 0.13)), u = (t - i * 0.13) / 0.1; if (u > 1) return a(0, 900, 5) * 0; ph = (ph + (300 + up * (i === n - 1 ? 260 * u : 40) + 90 * Math.sin(Math.PI * u)) / sr) % 1; const x = Math.pow(1 - ph, 4) - 0.2 + (r() * 2 - 1) * 0.07; return (a(x, 950 + 250 * u, 4) + 0.7 * b(x, 2300, 5)) * Math.pow(Math.sin(Math.PI * clamp(u)), 0.8); })); };
add('cluck0', cluck(3, 0)); add('cluck1', cluck(5, 1));
add('flap', (sr, r) => { const a = band(sr); return norm(make(sr, 0.5, (t) => a(r() * 2 - 1, 700, 0.9) * Math.pow(Math.max(0, Math.sin(TAU * 11 * t)), 2) * (1 - t / 0.5))); });
/** Wire the sounds of claws, teeth and hits. */
export function createFoley(ctx) {
  const ev = ctx.events, play = (...a) => ctx.audio?.play?.(...a), rnd = (a, b) => a + Math.random() * (b - a);
  ev.on('attack', (e) => { if (e.kind === 'bite') play('snap', e.pos, { gain: 0.5, rate: rnd(0.9, 1.1), delay: 0.16, ref: 6 }); else play('swish', e.pos, { gain: 0.42, rate: e.kind === 'slam' ? 0.75 : rnd(0.95, 1.2), delay: 0.08, ref: 6 }); });
  ev.on('hit', (e) => play('thud', e.pos, { gain: 0.3 + 0.12 * e.damage, rate: rnd(1.3, 1.6), ref: 6 })); ev.on('claw', (e) => play('scratch' + Math.floor(Math.random() * 3), e.pos, { gain: 0.45, rate: rnd(0.8, 1), ref: 6 }));
  ev.on('jaws', (e) => { if (!e.grab) return; play('snap', e.pos, { gain: 0.4, rate: rnd(0.75, 0.9), ref: 6 }); if (e.kind === 'wood') play('creak', e.pos, { gain: 0.3, rate: rnd(1.1, 1.3), delay: 0.05, ref: 6 }); else play('scratch' + Math.floor(Math.random() * 3), e.pos, { gain: 0.3, rate: 0.9, delay: 0.05, ref: 6 }); }); ev.on('stack', (e) => play('thud', e.pos, { gain: 0.22, rate: 1.9, ref: 5 }));
  ev.on('pickup', (e) => play('snap', e.pos, { gain: 0.22, rate: 0.7, ref: 5 })); ev.on('setdown', (e) => play('thud', e.pos, { gain: 0.16, rate: 1.5, ref: 5 })); ev.on('saplingDown', (e) => play('rustle', e.tree, { gain: Math.min(0.5, 0.15 * e.speed), rate: 0.85, ref: 7 }));
  ev.on('hit', (e) => { const P = ctx.weather?.particles; if (!P) return; for (let i = 0; i < 6; i++) P.spawn(P.KIND.PUFF, e.pos.x, e.pos.y, e.pos.z, e.dir.x * 1.2 + rnd(-0.8, 0.8), rnd(0.4, 1.2), e.dir.z * 1.2 + rnd(-0.8, 0.8), 0.5, 0.05, 0.22, 0.7, 0.62, 0.5, 0.35); });
}
