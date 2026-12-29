// Part G: sound. Everything is synthesised (synth.js makes the samples, this file mixes them).
// createAudio(ctx) -> {unlock() from a tap, update(dt), setVolume(0..1), setMuted(b), setMusic(b), play(name,pos,opts)}. Silent-safe without WebAudio.
import { BANK, render, outdoorIR } from './synth.js';
import { clamp, lerp, smoothstep, rng } from '../core/util.js';

const pick = (a) => a[Math.floor(Math.random() * a.length)];
const STEPS = { grass: 'grass', sand: 'sand', dirt: 'dirt', rock: 'rock', stone: 'rock', wood: 'wood', bark: 'wood', water: 'water', snow: 'sand', glass: 'rock' };

export async function createAudio(ctx, opt = {}) {
  const { layout: L, physics, env, events } = ctx, P = ctx.player, AC = opt.context ? null : globalThis.AudioContext || globalThis.webkitAudioContext;
  const pcm = {}, names = Object.keys(BANK); let volume = 0.85, muted = false, musicOn = true, g = null, made = 0;
  const none = !AC && !opt.context;
  // Samples are computed in small slices so loading keeps moving. Anything not ready yet is simply not heard.
  const bake = (async () => { if (none) return; for (let i = 0; i < names.length; i++) { pcm[names[i]] = render(names[i], i + 1); made++; if (g) toBuffer(names[i]); await new Promise((r) => setTimeout(r)); } })(); if (opt.wait) await bake;

  function toBuffer(n) { const s = pcm[n]; if (!s || g.buf[n]) return g.buf[n]; const b = g.ac.createBuffer(1, s.data.length, s.sr); b.copyToChannel(s.data, 0); g.buf[n] = b; if (g.loops[n]) g.loops[n].forEach((f) => f(b)); return b; }

  function build(ac) {
    const gain = (v, to) => { const n = ac.createGain(); n.gain.value = v; if (to) n.connect(to); return n; }, filt = (type, f, q, to) => { const n = ac.createBiquadFilter(); n.type = type; n.frequency.value = f; n.Q.value = q; if (to) n.connect(to); return n; };
    const out = ac.createDynamicsCompressor(); out.threshold.value = -9; out.knee.value = 8; out.ratio.value = 14; out.attack.value = 0.002; out.release.value = 0.22; const trim = gain(0.80, ac.destination); out.connect(trim); const hp = filt('highpass', 42, 0.6, out), master = gain(0, hp);
    g = { ac, buf: {}, loops: {}, master, amb: gain(0.85, master), sfx: gain(1, master), mus: gain(0.55, master), live: 0 };
    const ir = outdoorIR(ac.sampleRate, ctx.quality.tier === 'low' ? 1.6 : 2.6), ib = ac.createBuffer(2, ir[0].length, ac.sampleRate); ib.copyToChannel(ir[0], 0); ib.copyToChannel(ir[1], 1); const conv = ac.createConvolver(); conv.buffer = ib; conv.connect(gain(2.4, master)); g.rev = gain(1, conv);
    const looped = (n, to, rate = 1) => { const start = (b) => { const s = ac.createBufferSource(); s.buffer = b; s.loop = true; s.playbackRate.value = rate; s.connect(to); s.start(ac.currentTime, Math.random() * b.duration); }; (g.loops[n] = g.loops[n] || []).push(start); if (g.buf[n]) start(g.buf[n]); else if (pcm[n]) toBuffer(n); };
    const pan = (to) => { if (!ac.createStereoPanner) return Object.assign(gain(1, to), { pan: { setTargetAtTime() {} } }); const p = ac.createStereoPanner(); p.connect(to); return p; };
    // surf: three waves (rumble, wash, fizz) that swell on their own clocks, left and right different
    g.surfPan = pan(g.amb); g.surfBus = gain(0, g.surfPan); g.surf = [0, 1].map((i) => { const side = pan(g.surfBus); side.pan.setTargetAtTime?.(i ? 0.55 : -0.55, 0, 0.01); const rum = gain(0, side), wash = gain(0, side), fizz = gain(0, side), wf = filt('lowpass', 700, 0.4, wash), ff = filt('highpass', 2600, 0.5, fizz); looped('brown', filt('lowpass', 210, 0.5, rum), i ? 0.93 : 1); looped(i ? 'pink' : 'pink2', wf, i ? 0.9 : 1.06); looped(i ? 'white' : 'white2', ff, 0.95); return { rum, wash, fizz, wf, T: i ? 9.1 : 7.4, ph: i * 0.45 }; }); g.sea = gain(0, g.surfBus); looped('brown', filt('lowpass', 420, 0.4, g.sea), 1.35);
    // wind: broad body, a whistle that appears in storms, leaves
    g.windPan = pan(g.amb); g.wf = filt('bandpass', 380, 0.7, (g.wind = gain(0, g.windPan))); looped('pink', g.wf, 0.8); g.whf = filt('bandpass', 900, 9, (g.whistle = gain(0, g.windPan))); looped('pink2', g.whf, 1.1); g.leaf = gain(0, g.amb); const lf = filt('bandpass', 3400, 0.6, g.leaf); looped('white', lf, 0.8);
    g.rain = gain(0, g.amb); looped('white2', filt('bandpass', 2600, 0.35, g.rain), 0.9); g.dropL = gain(0, g.amb); looped('dropsLeaf', filt('lowpass', 5200, 0.4, g.dropL), 1); g.dropW = gain(0, g.amb); looped('dropsWater', g.dropW, 1);
    g.cric = gain(0, g.amb); const cp = pan(g.cric); cp.pan.setTargetAtTime?.(0.35, 0, 0.01); looped('cricket', cp, 1); const cp2 = pan(g.cric); cp2.pan.setTargetAtTime?.(-0.5, 0, 0.01); looped('cricket', cp2, 0.917);
    g.purr = gain(0, g.sfx); looped('purr', g.purr, 1); g.beePan = pan(g.amb); g.bee = gain(0, g.beePan); looped('bee', filt('lowpass', 1500, 0.5, g.bee), 1);
    for (const n in pcm) toBuffer(n); setMaster(0.6); return g;
  }
  const setMaster = (t = 0.08) => { if (g) g.master.gain.setTargetAtTime(muted ? 0 : volume, g.ac.currentTime, t); };

  /** One-shot. opts: {gain=1, rate=1, delay=0, ref=4 (m at full level), rev=0.15 (echo send), bus, far=1.1 (rolloff), lp} */
  function play(name, pos, o = {}) {
    if (!g || (g.live > 30 && !o.force)) return null; const b = g.buf[name]; if (!b) return null; const { ac } = g, t = ac.currentTime + (o.delay || 0), s = ac.createBufferSource(), v = ac.createGain(); s.buffer = b; s.playbackRate.value = o.rate || 1; v.gain.value = o.gain ?? 1; let head = s; if (o.lp) { const f = ac.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = o.lp; s.connect(f); head = f; } head.connect(v);
    let end = v; if (pos) { const p = ac.createPanner(); p.panningModel = 'equalpower'; p.distanceModel = 'inverse'; p.refDistance = o.ref || 4; p.rolloffFactor = o.far ?? 1.1; p.maxDistance = 400; if (p.positionX) { p.positionX.value = pos.x; p.positionY.value = pos.y; p.positionZ.value = pos.z; } else p.setPosition(pos.x, pos.y, pos.z); v.connect(p); end = p; } end.connect(o.bus || g.sfx); const rv = o.rev ?? 0.15; if (rv > 0) { const w = ac.createGain(); w.gain.value = rv; end.connect(w); w.connect(g.rev); }
    g.live++; s.onended = () => { g.live--; end.disconnect(); }; s.start(t); return s;
  }

  // ---------------------------------------------------------------- events from the game
  const heard = (p) => p && Number.isFinite(p.x) ? p : null; let scratchOwn = 0, lastRoar = -9; const T = () => ctx.time.t;
  events.on('footstep', (e) => { const s = clamp(e.strength ?? 0.5, 0.1, 1.2), climb = P.mode === 'climb' || e.surface === 'bark'; if (climb) { scratchOwn = T(); play('scratch' + Math.floor(Math.random() * 3), heard(e.pos), { gain: 0.26 * (0.6 + s * 0.6), rate: 0.85 + Math.random() * 0.35, ref: 5 }); return; } const k = STEPS[e.surface] || 'grass'; const soft = env.snowCover > 0.4 && k !== 'water' ? 0.7 : 1; play(`step_${env.snowCover > 0.5 && k !== 'water' && k !== 'wood' ? 'sand' : k}${Math.floor(Math.random() * 3)}`, heard(e.pos), { gain: (k === 'water' ? 0.34 : 0.20) * (0.45 + s * 0.9) * soft, rate: 0.88 + Math.random() * 0.24, ref: 5, rev: 0.05 }); if (env.wet > 0.5 && k !== 'water' && k !== 'sand') play('step_water' + Math.floor(Math.random() * 3), heard(e.pos), { gain: 0.07 * s, rate: 1.3, ref: 5, rev: 0 }); });
  events.on('land', (e) => { const s = clamp(e.strength ?? 0.5); play('thud', heard(e.pos), { gain: 0.22 + s * 0.55, rate: 1.1 - s * 0.2, ref: 6 }); if (s > 0.55) play('effort', heard(e.pos), { gain: 0.22 * s, rate: 0.8, ref: 6, delay: 0.03 }); });
  events.on('jump', () => play('effort', P.pos, { gain: 0.26, rate: 0.92 + Math.random() * 0.14, ref: 6 }));
  events.on('splash', (e) => { const s = clamp(e.strength ?? 0.5); play(s > 0.45 ? 'splashBig' : pick(['splash0', 'splash1']), heard(e.pos), { gain: 0.14 + s * 0.6, rate: 1.25 - s * 0.35, ref: 7 }); });
  events.on('roar', () => { if (T() - lastRoar < 0.8) return; lastRoar = T(); if (g) { const q = g.amb.gain, m = g.mus.gain, t = g.ac.currentTime; q.setTargetAtTime(0.32, t, 0.05); q.setTargetAtTime(0.85, t + 2.6, 0.9); if (musicOn) { m.setTargetAtTime(0.2, t, 0.05); m.setTargetAtTime(0.55, t + 2.8, 1); } } const r = 0.94 + Math.random() * 0.1; play('roar0', P.pos, { gain: 1.25, rate: r, ref: 14, rev: 0.55, force: true }); play('roar0', P.pos, { gain: 0.35, rate: r * 0.52, ref: 14, rev: 0.1, lp: 420 }); });
  events.on('climbStart', () => { for (let i = 0; i < 2; i++) play('scratch' + i, P.pos, { gain: 0.34, delay: i * 0.09, rate: 0.9, ref: 5 }); });
  events.on('treeShake', (e) => { const p = e.tree && Number.isFinite(e.tree.x) ? { x: e.tree.x, y: P.pos.y + 4, z: e.tree.z } : P.pos; for (let i = 0; i < 2; i++) play('rustle', p, { gain: 0.4 * clamp(e.strength ?? 0.6, 0.2, 1), rate: 0.8 + i * 0.35, delay: i * 0.12, ref: 7 }); });
  events.on('impact', (e) => { const s = clamp((e.strength ?? 1) / 6, 0.05, 1), t = String(e.tag || ''); const k = /coco/.test(t) ? pick(['hit_coconut0', 'hit_coconut1']) : /stone|rock|boulder|plate/.test(t) ? pick(['hit_stone0', 'hit_stone1']) : /glass|crystal/.test(t) ? 'hit_glass' : pick(['hit_wood0', 'hit_wood1']); const heavy = /log|crate/.test(t); play(k, heard(e.pos), { gain: 0.10 + s * 0.6, rate: (heavy ? 0.62 : 0.9) + Math.random() * 0.2, ref: 6 }); });
  events.on('gate', (e) => play('gate', { x: L.YARD.gate.x, y: L.height(L.YARD.gate.x, L.YARD.gate.z) + 1, z: L.YARD.gate.z }, { gain: 0.95, rate: e.open ? 1 : 1.12, ref: 10, rev: 0.3 }));
  events.on('lightning', (e) => { const d = e.dist ?? (e.pos ? Math.hypot(e.pos.x - P.pos.x, e.pos.z - P.pos.z) : 900), near = d < 420; play(near ? 'thunderNear' : 'thunderFar', near ? heard(e.pos) : null, { gain: near ? 1 : clamp(1.05 - d / 3600, 0.2, 0.9), delay: Math.min(d / 343, 9), ref: 140, far: 0.7, rate: 0.85 + Math.random() * 0.25, rev: 0.4, bus: g?.amb }); });
  events.on('birdCall', (e) => play((e.kind === 'parrot' ? 'parrot' : e.kind === 'wader' ? 'peep' : 'gull') + (e.kind === 'wader' ? '' : Math.floor(Math.random() * 3)), heard(e.pos), { gain: 0.3, rate: 0.95 + Math.random() * 0.2, ref: 9, bus: g?.amb }));
  const PENTA = [0, 2, 4, 7, 9]; events.on('shard', (e) => { if (e.restored) return; const n = e.found ?? 1; [0, 1, 2, 3, 4, 6].forEach((k, i) => { const d = k + (n % 3), semi = PENTA[d % 5] + 12 * Math.floor(d / 5); play('chime', null, { gain: 0.20 - i * 0.014, rate: Math.pow(2, (semi - 5) / 12), delay: i * 0.085, rev: 0.6, force: true, bus: g?.mus && g.sfx }); }); if (n >= (e.total ?? 12) && n > 1) [0, 4, 7, 12, 16].forEach((s, i) => play('chime', null, { gain: 0.16, rate: Math.pow(2, (s - 5) / 12) / 2, delay: 0.8 + i * 0.12, rev: 0.8 })); });

  // ---------------------------------------------------------------- generative score
  const mr = rng(12), MOOD = { // chords as midi notes, melody notes
    day: { ch: [[50, 57, 62, 66, 69], [47, 54, 62, 66, 69], [43, 50, 59, 62, 66], [45, 52, 61, 64, 69]], mel: [62, 64, 66, 69, 71, 74, 76, 78, 81], dens: 0.34, lp: 950, lead: 'kalimba' },
    dusk: { ch: [[47, 54, 59, 62, 66], [43, 50, 57, 62, 66], [40, 52, 59, 62, 67], [45, 52, 59, 64, 69]], mel: [59, 62, 64, 66, 69, 71, 74, 78], dens: 0.26, lp: 760, lead: 'kalimba' },
    night: { ch: [[47, 54, 61, 62, 66], [40, 47, 55, 62, 66], [43, 50, 54, 59, 64], [42, 49, 57, 61, 64]], mel: [59, 61, 62, 66, 69, 71, 73], dens: 0.17, lp: 560, lead: 'marimba' },
    storm: { ch: [[38, 45, 53, 57], [36, 43, 51, 55], [34, 41, 50, 53], [38, 45, 50, 53]], mel: [50, 53, 57, 60, 62], dens: 0.09, lp: 430, lead: 'marimba' } };
  let chordT = 1.5, ci = 0, beat = 3, phrase = [], pi = 0, m = MOOD.day; const hz = (n) => 440 * Math.pow(2, (n - 69) / 12);
  function pad(notes, dur, lp) { const { ac } = g, t = ac.currentTime + 0.05, bus = ac.createGain(), f = ac.createBiquadFilter(); f.type = 'lowpass'; f.Q.value = 0.6; f.frequency.setValueAtTime(lp * 0.5, t); f.frequency.linearRampToValueAtTime(lp, t + dur * 0.5); f.frequency.linearRampToValueAtTime(lp * 0.45, t + dur + 5); bus.gain.setValueAtTime(0, t); bus.gain.linearRampToValueAtTime(0.052, t + 4.5); bus.gain.setValueAtTime(0.052, t + dur); bus.gain.linearRampToValueAtTime(0, t + dur + 5.5); f.connect(bus); bus.connect(g.mus); const w = ac.createGain(); w.gain.value = 0.35; bus.connect(w); w.connect(g.rev); let last; notes.forEach((n, i) => { for (const d of i ? [-5, 6] : [0]) { const o = ac.createOscillator(); o.type = i ? 'sawtooth' : 'triangle'; o.frequency.value = hz(n); o.detune.value = d + mr() * 2; const q = ac.createGain(); q.gain.value = i ? 0.42 : 0.5; o.connect(q); q.connect(f); o.start(t); o.stop(t + dur + 5.6); last = o; } }); last.onended = () => { bus.disconnect(); w.disconnect(); }; }
  function music(dt) {
    if (!musicOn) return; const e = env; m = e.storm > 0.45 || e.rain > 0.75 ? MOOD.storm : e.night > 0.6 ? MOOD.night : e.night > 0.15 || e.sunDir.y < 0.2 ? MOOD.dusk : MOOD.day; if ((chordT -= dt) < 0) { const D = 15 + mr() * 5; pad(m.ch[ci++ % 4], D, m.lp); chordT = D; }
    if ((beat -= dt) < 0) { beat += 0.42; pi++; if (pi % 40 === 0 || !phrase.length) { let i = Math.floor(m.mel.length / 2); phrase = Array.from({ length: 16 }, () => { i = clamp(i + Math.floor(mr() * 5) - 2, 0, m.mel.length - 1); return mr() < m.dens ? i : -1; }); } const rest = (pi % 80) > 52, k = phrase[pi % 16]; if (!rest && k >= 0) { const base = m.lead === 'kalimba' ? 69 : 57, n = m.mel[Math.min(k, m.mel.length - 1)] + (mr() < 0.12 ? 12 : 0); play(m.lead, null, { gain: 0.13 * (0.6 + mr() * 0.5), rate: Math.pow(2, (n - base) / 12), rev: 0.45, bus: g.mus, delay: mr() * 0.02 }); } }
  }

  // ---------------------------------------------------------------- continuous ambience
  let slow = 0, trees = 0, sTrees = 0, callT = 2, songT = 1, nightT = 3, breathT = 0, out = true, swimT = 0, idle = 0; const w = { x: 0, z: 0 }, tgt = (p, v, k = 0.25) => p.setTargetAtTime(v, g.ac.currentTime, k), tmp = { x: 0, y: 0, z: 0 };
  function update(dt) {
    if (!g || g.ac.state === 'closed') return; const cam = ctx.camera, e = cam.matrixWorld.elements, l = g.ac.listener, t = g.ac.currentTime, cx = e[12], cy = e[13], cz = e[14];
    if (l.positionX) { l.positionX.value = cx; l.positionY.value = cy; l.positionZ.value = cz; l.forwardX.value = -e[8]; l.forwardY.value = -e[9]; l.forwardZ.value = -e[10]; l.upX.value = 0; l.upY.value = 1; l.upZ.value = 0; } else { l.setPosition(cx, cy, cz); l.setOrientation(-e[8], -e[9], -e[10], 0, 1, 0); }
    music(dt); const night = smoothstep(0.35, 0.8, env.night), wet = clamp(env.rain), storm = clamp(env.storm);
    // surf clocks run every frame, gains are written about 12 times a second
    for (const s of g.surf) s.ph = (s.ph + dt / (s.T * (1 - storm * 0.35))) % 1;
    if ((slow -= dt) < 0) { slow = 0.08; const x = P.pos.x, z = P.pos.z, r = Math.hypot(x, z) + 1e-3, a = Math.atan2(z, x), d = L.shoreR(a) - r; // metres inland
      const near = 1 / (1 + Math.pow(Math.max(0, Math.abs(d) - 3) / 24, 1.5)), pan = (x / r) * e[0] + (z / r) * e[2]; tgt(g.surfPan.pan, clamp(pan * 0.65 * smoothstep(0, 25, d), -0.8, 0.8)); tgt(g.surfBus.gain, 0.05 + 0.36 * near); tgt(g.sea.gain, 0.30 + storm * 0.5);
      for (const s of g.surf) { const u = s.ph, swell = u < 0.34 ? Math.pow(u / 0.34, 2.2) : Math.pow(1 - (u - 0.34) / 0.66, 1.7), fz = Math.pow(clamp(1 - Math.abs(u - 0.46) / 0.26), 1.4); tgt(s.rum.gain, (0.15 + swell * 1.25) * (1 + storm * 0.7), 0.12); tgt(s.wash.gain, 0.05 + swell * 0.85 * (1 + storm * 0.5), 0.1); tgt(s.wf.frequency, 380 + swell * 1700, 0.12); tgt(s.fizz.gain, (0.012 + 0.19 * fz) * near, 0.12); }
      env.windAt(cx, cz, w); const ws = Math.hypot(w.x, w.z), hgt = smoothstep(4, 26, cy) * 0.35; tgt(g.wind.gain, clamp(ws / 14) * (0.55 + hgt) * 0.62 + 0.012, 0.3); tgt(g.wf.frequency, 240 + ws * 42, 0.3); tgt(g.whistle.gain, Math.pow(clamp((ws - 7) / 12), 1.5) * 0.9, 0.4); tgt(g.whf.frequency, 620 + ws * 38, 0.5); tgt(g.windPan.pan, clamp((w.x * e[0] + w.z * e[2]) / (ws + 1) * -0.35, -0.5, 0.5), 0.5);
      trees = 0; for (const s of physics.near(cx, cz)) if (s.tag === 'tree') trees += 1; trees = clamp(trees * 0.45 + (r < 82 ? 0.30 : 0)); sTrees = lerp(sTrees, trees, 0.06); tgt(g.leaf.gain, sTrees * Math.pow(clamp(ws / 13), 1.35) * 0.34 + 0.004 * sTrees, 0.25);
      const overW = L.waterLevel(x, z) > L.height(x, z) || d < 6 ? 1 : 0; tgt(g.rain.gain, Math.pow(wet, 0.9) * 0.27, 0.5); tgt(g.dropL.gain, wet * (0.15 + 0.35 * sTrees), 0.5); tgt(g.dropW.gain, wet * (overW ? 0.42 : 0.10), 0.5);
      const warm = smoothstep(9, 17, env.temperature) * (1 - wet) * (1 - storm); tgt(g.cric.gain, night * warm * smoothstep(-2, 25, d) * 0.085, 0.8); const bees = ctx.wildlife?.insects?.bees; let bg = 0, bx = 0, bz = 0; if (bees && night < 0.5) for (const b of bees) if (b.on && b.show > 0.3) { const q = 1 / (1 + ((b.p.x - cx) ** 2 + (b.p.y - cy) ** 2 + (b.p.z - cz) ** 2) * 1.2); bg += q; bx += (b.p.x - cx) * q; bz += (b.p.z - cz) * q; } tgt(g.bee.gain, Math.min(0.05, bg * 0.05) * warm, 0.15); tgt(g.beePan.pan, clamp((bx * e[0] + bz * e[2]) / (bg + 0.01) * 0.2, -0.8, 0.8), 0.1);
      idle = P.speed < 0.15 && P.mode === 'ground' ? idle + 0.08 : 0; tgt(g.purr.gain, idle > 7 && T() - lastRoar > 9 ? 0.52 * smoothstep(7, 11, idle) : 0, idle > 7 ? 1.2 : 0.15); }
    // calls
    const quiet = 1 - clamp(wet * 1.2 + storm); const W = ctx.wildlife;
    if ((callT -= dt) < 0) { callT = 2.5 + Math.random() * 6; if (night < 0.5 && Math.random() < 0.35 + 0.65 * quiet) { const shoreD = L.shoreR(Math.atan2(P.pos.z, P.pos.x)) - Math.hypot(P.pos.x, P.pos.z), k = Math.random() < (shoreD < 30 ? 0.8 : 0.35) ? 'gull' : 'parrot', b = W?.voice?.(k) || (tmp.x = P.pos.x + (Math.random() - 0.5) * 60, tmp.y = P.pos.y + 14, tmp.z = P.pos.z + (Math.random() - 0.5) * 60, tmp); play(k + Math.floor(Math.random() * 3), b, { gain: k === 'gull' ? 0.55 : 0.42, rate: 0.9 + Math.random() * 0.2, ref: 9, rev: 0.3, bus: g.amb }); } }
    if ((songT -= dt) < 0) { songT = 1.2 + Math.random() * 4.5; if (night < 0.4 && sTrees > 0.2 && Math.random() < quiet) { const a = Math.random() * 6.28, R = 9 + Math.random() * 22; tmp.x = cx + Math.cos(a) * R; tmp.y = cy + 4 + Math.random() * 6; tmp.z = cz + Math.sin(a) * R; const n = 'song' + Math.floor(Math.random() * 6), rate = 0.92 + Math.random() * 0.2; play(n, tmp, { gain: 0.20, rate, ref: 9, rev: 0.35, bus: g.amb }); if (Math.random() < 0.4) play(n, tmp, { gain: 0.16, rate, delay: 1.5 + Math.random(), ref: 9, rev: 0.35, bus: g.amb }); } }
    if ((nightT -= dt) < 0) { nightT = 1.0 + Math.random() * 3.5; const pd = Math.hypot(P.pos.x - L.PLACES.pond.x, P.pos.z - L.PLACES.pond.z); if ((night > 0.4 || wet > 0.4) && pd < 60 && env.temperature > 9) { const a = Math.random() * 6.28; tmp.x = L.PLACES.pond.x + Math.cos(a) * 11; tmp.y = 3.3; tmp.z = L.PLACES.pond.z + Math.sin(a) * 11; const n = pick(['frog0', 'frog0', 'frog1']), k = 2 + Math.floor(Math.random() * 3); for (let i = 0; i < k; i++) play(n, tmp, { gain: 0.34, rate: 0.9 + Math.random() * 0.12, delay: i * 0.62, ref: 7, rev: 0.2, bus: g.amb }); } }
    // body: claws while climbing, breath while running hard, strokes while swimming
    const v = P.vel; if (P.mode === 'climb' && Math.hypot(v.x, v.y, v.z) > 0.25 && T() - scratchOwn > 0.36) { scratchOwn = T(); play('scratch' + Math.floor(Math.random() * 3), P.pos, { gain: 0.24, rate: 0.85 + Math.random() * 0.35, ref: 5 }); }
    breathT -= dt; if (P.mode === 'ground' && P.speed > 5.5 && breathT < 0) { const s = smoothstep(5.5, 10, P.speed); play(out ? 'breathOut' : 'breathIn', P.pos, { gain: (out ? 0.17 : 0.10) * (0.4 + s), rate: 0.9 + s * 0.12, ref: 6, rev: 0.02 }); out = !out; breathT = lerp(0.42, 0.27, s); }
    if (P.mode === 'swim') { swimT -= dt * (0.6 + P.speed * 0.5); if (swimT < 0) { swimT = 0.75; play(pick(['splash0', 'splash1']), P.pos, { gain: 0.15, rate: 0.75 + Math.random() * 0.25, ref: 6 }); } }
  }

  const api = {
    get ready() { return names.length ? made / names.length : 1; }, get running() { return !!g && g.ac.state === 'running'; }, baked: bake, graph: () => g, play, update(dt) { try { update(dt); } catch (e) { if (!api.err) { api.err = e; console.warn('audio', e); } } },
    /** Call from a tap or key press. Safe to call many times. */
    unlock() { if (none) return false; try { if (!g) build(opt.context || new AC({ latencyHint: 'interactive' })); if (g.ac.state === 'suspended' && g.ac.resume && !opt.context) g.ac.resume().catch(() => {}); } catch (e) { console.warn('no audio', e.message); g = null; return false; } return true; },
    setVolume(v) { volume = clamp(v); setMaster(); }, setMuted(b) { muted = !!b; setMaster(); }, setMusic(b) { musicOn = !!b; if (g) g.mus.gain.setTargetAtTime(b ? 0.55 : 0, g.ac.currentTime, 0.6); },
  };
  events.on('unlock', () => api.unlock()); events.on('sound', (e) => { muted = e.on === false; if (e.volume != null) volume = clamp(e.volume); setMaster(); }); events.on('music', (e) => api.setMusic(e.on !== false));
  events.on('skid', (e) => play('step_sand' + Math.floor(Math.random() * 3), heard(e.pos), { gain: 0.3 * clamp(e.strength ?? 0.5, 0.2, 1), rate: 0.62, ref: 6 })); events.on('perch', (e) => play('rustle', heard(e.pos), { gain: 0.22, rate: 0.9, ref: 6 }));
  if (typeof document !== 'undefined' && !opt.context) document.addEventListener('visibilitychange', () => { if (!g) return; if (document.hidden) g.ac.suspend?.(); else g.ac.resume?.().catch(() => {}); });
  ctx.audio = api; return api;
}
