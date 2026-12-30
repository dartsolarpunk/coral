// Speed: what the GPU is, how fast it really draws this game, and which effects it can afford.
//  ctx.perf.gpu       renderer name, .guess (tier to load with), .touch
//  ctx.perf.calibrate(step)  hidden test while the loading screen is up: draws the real scene and waits for the GPU, picks a rung of LADDER
//  ctx.perf.watch(dt) steps down the ladder when frames run long, back up when there is room. Used while Graphics is on Auto.
//  ctx.perf.stats     {fps, ms, low1 (1% low fps)} over the last ~4 s, .gpu {scene, light, fog, water, post} in ms where the browser has GPU timers
//  ?bench=1           a fixed flight over the island, once per effect set, with a table on screen

/** From cheapest to best. [key in TIERS, rt, vol, lowest resolution scale before the next step down] */
export const LADDER = [['low', 0, 0, 0.55], ['medium', 0, 0, 0.55], ['medium', 0, 1, 0.6], ['medium', 0.5, 1, 0.6], ['high', 1, 1, 0.65], ['ultra', 2, 2, 0.75]];
const KEY = 'panther-island-speed', quietly = (f) => { try { return f(); } catch { return null; } };

export function gpuInfo(gl) {
  const x = gl.getExtension('WEBGL_debug_renderer_info'), name = String((x && gl.getParameter(x.UNMASKED_RENDERER_WEBGL)) || gl.getParameter(gl.RENDERER) || ''), touch = matchMedia('(pointer: coarse)').matches, soft = /swiftshader|llvmpipe|software/i.test(name);
  // only clearly old or tiny GPUs start small; everybody else loads the medium world and is measured
  const weak = soft || /Mali-(4\d\d|T\d|G3\d|G5[0-2]\b)|Adreno[^\d]*([345]\d\d|61\d)\b|PowerVR|Tegra|VideoCore|HD Graphics [2-5]\d{0,3}\b/i.test(name) || (touch && (navigator.deviceMemory || 4) <= 2);
  return { name, touch, soft, guess: weak ? 'low' : 'medium' };
}

export function createPerf(ctx) {
  const gl = ctx.renderer.getContext(), pipe = ctx.pipeline, gpu = gpuInfo(gl), px = new Uint8Array(4), manual = /[?&]manual=1/.test(location.search), cheat = +(new URLSearchParams(location.search).get('speedup') || 1); // speedup: tests pretend that a software GPU is N times faster
  // ---- frame times (ring of the last 240 real frames)
  const N = 240, ring = new Float32Array(N), sorted = new Float32Array(N); let head = 0, count = 0, lastT = 0; const stats = { fps: 0, ms: 0, low1: 0 }, gms = {};
  const measure = () => { if (count < 5) return stats; let s = 0; for (let i = 0; i < count; i++) { s += ring[i]; sorted[i] = ring[i]; } const a = sorted.subarray(0, count); a.sort(); const k = Math.max(1, Math.round(count * 0.01)); let w = 0; for (let i = 0; i < k; i++) w += a[count - 1 - i]; stats.ms = s / count; stats.fps = 1000 / stats.ms; stats.low1 = 1000 / (w / k); return stats; };
  const clear = () => { head = count = 0; lastT = 0; stats.fps = 0; quiet = performance.now() + 2500; }; // the first seconds after a change go into building shaders: they say nothing about the speed in play
  let quiet = 0;
  // ---- GPU timers, one section at a time (Chrome on Android and desktop; Safari has none)
  const tq = gl.getExtension('EXT_disjoint_timer_query_webgl2'), free = [], waiting = []; let open = null, timing = false;
  function mark(name) {
    if (!timing || !tq) return; if (open) { gl.endQuery(tq.TIME_ELAPSED_EXT); open = null; } if (!name) { drain(); return; } if (waiting.length > 60) return; const q = free.pop() || { q: gl.createQuery(), name: '' }; q.name = name; gl.beginQuery(tq.TIME_ELAPSED_EXT, q.q); open = q; waiting.push(q);
  }
  function drain() { const bad = gl.getParameter(tq.GPU_DISJOINT_EXT); while (waiting.length && gl.getQueryParameter(waiting[0].q, gl.QUERY_RESULT_AVAILABLE)) { const q = waiting.shift(); if (!bad) { const v = gl.getQueryParameter(q.q, gl.QUERY_RESULT) / 1e6; gms[q.name] = gms[q.name] === undefined ? v : gms[q.name] * 0.9 + v * 0.1; } free.push(q); } }
  const flush = () => { ctx.renderer.setRenderTarget(null); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); }; // waits until the GPU is really done
  /** Average ms of fn drawn flat out, no matter what the screen refresh is. Warms up first, because phones raise their clocks slowly. */
  function flatOut(fn, budget = 220, warm = 60) { fn(); flush(); const t0 = performance.now(); let n = 0, best = 1e9, sum = 0, cpu = 0, k = 0; do { const a = performance.now(); fn(); const b = performance.now(); flush(); const d = performance.now() - a; n++; if (a - t0 > warm || n > 2) { best = Math.min(best, d); sum += d; cpu += b - a; k++; } } while (performance.now() - t0 < budget && n < 60 || k < 2); const ms = (sum / k + best) / 2 / cheat; flat = { ms, cpu: cpu / k / cheat }; return ms; }
  let flat = { ms: 0, cpu: 0 }; /** The frame time to expect in play: processor and GPU work side by side there, while the test above adds them up. A tenth on top for what overlaps badly. */ const expect = () => Math.max(flat.cpu, flat.ms - flat.cpu) * 1.1;

  // ---- the ladder
  let base = 0, rung = 1, slow = 0, good = 0, T = 0, cool = 6, trial = 0, busy = false; const barred = new Map();
  const apply = (i) => { rung = i; const [t, rt, vol, ms] = LADDER[i]; const F = ctx.fx, u = ctx.fxUser || {}; F.rt = u.rt ?? rt; F.vol = u.vol ?? vol; if (ctx.quality.key !== t) ctx.setQuality(t); else ctx.setFx({}); ctx.quality.minScale = ms; if (i > 1) ctx.quality.targetFps = Math.max(ctx.quality.targetFps, gpu.touch ? 42 : i > 2 ? 53 : 46); slow = good = T = 0; cool = 5; clear(); };
  /** Change rung without a stall: new shaders are compiled first, off the main thread where the browser can. */
  async function go(i) { if (busy) return; busy = true; const [t, rt, vol] = LADDER[i], u = ctx.fxUser || {}; await quietly(() => pipe.prepare({ rt: u.rt ?? rt, vol: u.vol ?? vol })); apply(i); busy = false; remember(); }
  const remember = () => { if (!manual) quietly(() => localStorage.setItem(KEY, JSON.stringify({ gpu: gpu.name, rung, v: 4, t: Date.now() }))); };
  const known = () => { const k = quietly(() => JSON.parse(localStorage.getItem(KEY) || 'null')); return k && k.v === 4 && k.gpu === gpu.name && Date.now() - k.t < 1728e5 && LADDER[k.rung] ? k.rung : null; };
  const top = () => (gpu.touch ? 4 : 5);

  const api = {
    /** the quality Auto found on this GPU in the last two days, or null */ get remembered() { const k = known(); return k === null ? null : LADDER[k][0]; }, /** true once Auto has measured this GPU, or remembers it */ measured: false, gpu, stats, gpuMs: gms, ladder: LADDER, get rung() { return rung; }, mark, measure, flatOut, apply, go, clear, info: '',
    get flat() { return flat; }, get timing() { return timing; }, set timing(v) { timing = v && !!tq; },
    /** One animation frame happened at time t (ms). */
    /** What our own code took of the last frame, ms, smoothed. */ busyMs: 0, spent(ms) { if (performance.now() < quiet) return; api.busyMs += (Math.min(ms, 200) - api.busyMs) * (count < 20 ? 0.3 : 0.05); },
    frame(t) { if (t < quiet) { lastT = 0; return; } if (lastT) { const d = t - lastT; if (d < 400) { ring[head] = d; head = (head + 1) % N; count = Math.min(N, count + 1); } } lastT = t; },
    /** Runs behind the loading screen, or remembers the last two days' answer. draw() must update and render one frame. */
    async calibrate(draw, progress) {
      const rest = () => new Promise((r) => setTimeout(r)); const i0 = Math.max(0, LADDER.findIndex((l) => l[0] === ctx.quality.key)); const old = known(); const log = []; api.measured = true;
      if (old !== null && Math.abs(old - i0) < 9 && !(old > 0 && i0 === 0)) { await quietly(() => pipe.prepare({ rt: LADDER[old][1], vol: LADDER[old][2] })); apply(old); api.info = `rung ${old}, remembered`; return rung; }
      if (gpu.guess === 'low') { apply(0); const m = flatOut(draw); api.info = `small GPU ${m.toFixed(1)}`; if (m > 9 || gpu.soft) return rung; } // a small GPU by its name still gets its chance when it is quick
      // time budget per frame with the GPU waited for: update + draw. 15 ms leaves room for 60 fps on a phone that also has to run the browser
      const good = 14.5, okay = 24; apply(1); let ms = flatOut(draw); log.push('1:' + ms.toFixed(1) + '/' + flat.cpu.toFixed(1)); if (ms > 38 || expect() > 30) { apply(0); api.info = log.join(' ') + ' -> 0'; remember(); return rung; }
      let i = 1; for (let k = 2; k <= top(); k++) { if (gpu.touch ? expect() > (k <= 3 ? 13 : 10.5) || ms > (k <= 3 ? 21 : 16) : ms > (k <= 3 ? good * 0.9 : good * 0.62)) break; progress?.(k); await rest(); await quietly(() => pipe.prepare({ rt: LADDER[k][1], vol: LADDER[k][2] })); apply(k); draw(); await rest(); const m = flatOut(draw); log.push(k + ':' + m.toFixed(1) + '/' + flat.cpu.toFixed(1)); if (gpu.touch ? expect() > 15.5 || m > (k <= 3 ? okay : 20) : m > good) { apply(i); break; } i = k; ms = m; }
      api.info = log.join(' ') + ' -> ' + rung; remember(); return rung;
    },
    /** Every played frame while Graphics is on Auto. Resolution moves first (pipeline.adapt), then a rung. */
    watch(dt) {
      if (busy || manual || document.hidden) return; if (pipe.refused === 'low' && rung === 0) { base = 1; apply(1); remember(); return; } if ((cool -= dt) > 0) return; T += dt; if (T < 1) return; T = 0; const s = measure(), q = ctx.quality, low = LADDER[rung][3]; if (count < 60) return;
      const floor = gpu.touch ? (rung >= 3 ? 38 : 28) : 48; const held = s.fps > 28.5 && s.fps < 31 && s.low1 > 24; /* a steady 30: the phone's battery saver holds it there, a lighter picture would not help */ const bad = s.fps < floor && !held && pipe.spent(low); slow = bad ? slow + 1 : Math.max(0, slow - 1);
      if (trial > 0) { trial--; if (s.fps < 52) { slow = 99; } else if (!trial) remember(); }
      if (slow > 3 && rung > base) { barred.set(rung, performance.now() + (trial > 0 || slow > 90 ? 9e8 : 24e4)); trial = 0; go(rung - 1); return; }
      const hz = s.fps > 57 && s.low1 > 40 && pipe.scale > 0.98 && q.detail > 0.98; good = hz ? good + 1 : 0; const next = rung + 1, gpuSum = gms.scene ? gms.scene + (gms.light || 0) + (gms.fog || 0) + (gms.water || 0) + (gms.post || 0) : 0;
      // up only after a long smooth stretch, and on phones only for effects, never a whole tier in the middle of play
      if (good > 25 && next <= top() && !(gpu.touch && LADDER[next][0] !== q.key) && (barred.get(next) || 0) < performance.now() && !(gpuSum > 11)) { trial = 8; go(next); }
    },
    /** The same care for a picture somebody picked: when softer and thinner was not enough on Medium, the traced light rests until the next pick. */
    ease(dt) { if (manual || document.hidden || ctx.quality.key !== 'medium' || !pipe.rtOn || ctx.fxUser?.rt != null) return; if ((T += dt) < 1) return; T = 0; const s = measure(); if (count < 60) return; slow = s.fps < 28 && pipe.spent(ctx.quality.minScale) ? slow + 1 : 0; if (slow > 3) { slow = 0; ctx.setFx({ rt: 0 }); } },
    text() { const s = measure(), q = ctx.quality, w = pipe.rtB.width, h = pipe.rtB.height, rays = pipe.rtOn ? (q.rt > 1 ? 4 : q.rt < 1 ? 1.33 : 3) : 0; const g = Object.keys(gms).length && timing ? '\ngpu ' + Object.entries(gms).map(([k, v]) => `${k} ${v.toFixed(1)}`).join('  ') : ''; return `${s.fps ? `${s.fps.toFixed(0)} fps  ${s.ms.toFixed(1)} ms  1% low ${s.low1.toFixed(0)}  code ${api.busyMs.toFixed(1)}` : 'settling'}\n${q.key}  ${w}x${h} (${Math.round(pipe.scale * 100)}%)  detail ${Math.round(q.detail * 100)}%\nrays ${rays ? (rays / 4).toFixed(2) + ' per pixel' : 'off'}  fog ${pipe.volOn ? (q.vol > 1 ? 16 : 10) + ' steps' : 'off'}\n${gpu.name.slice(0, 46)}${api.info ? '\ntest ' + api.info : ''}${g}`; },
    bench: (draw) => runBench(ctx, api, draw), check: (progress) => speedCheck(ctx, api, progress),
  };
  return api;
}

/** Settings > Speed check: the place she stands at, drawn again and again with one part left out each time. What the frame gets shorter by is what that part costs on this very device. -> text for the screen. */
async function speedCheck(ctx, perf, progress) {
  const { quality: q, pipeline: pipe, scene } = ctx, was = { adaptive: q.adaptive, scale: pipe.scale, rt: q.rt, vol: q.vol, detail: q.detail }, rest = () => new Promise((f) => setTimeout(f, 30)), draw = () => pipe.render(1e-4);
  const hide = (re) => { const l = []; return [() => scene.traverse((o) => { if ((o.isMesh || o.isPoints) && re.test(o.name)) for (const m of [o.material].flat()) if (m.visible) { m.visible = false; l.push(m); } }), () => l.forEach((m) => (m.visible = true))]; }, swap = (o, k, v) => { let old; return [() => { old = o[k]; o[k] = v; }, () => { o[k] = old; }]; }, fx = (k) => [() => { q[k] = 0; pipe._targets(); }, () => { q[k] = was[k]; pipe._targets(); }];
  const parts = [['leaves', hide(/^(broad|palm|fern|banana|ear|flower|vine|small|elder|giant|twig|leaf)/)], ['bark', hide(/^bark/)], ['bushes', hide(/^(flora|saplings)/)], ['grass', hide(/^grass/)], ['ground', hide(/^terrain/)], ['fur', hide(/^panther-(fur|guard|hair|strand)/)], ['Coral', hide(/^panther/)], ['animals', hide(/^(wild|rabbit|fowl|bird|sea |fish)/)], ...(ctx.relief ? [['depth of surfaces', [() => ctx.relief.value.set(0.01, 0.02, 0.5), () => ctx.relief.set()]]] : []), ['shadows', swap(ctx.weather.sun, 'castShadow', false)], ['fine shadows', swap(ctx.sunmaps, 'render', () => {})], ['reflections', swap(ctx.mirror, 'on', false)], ...(pipe.rtOn ? [['ray tracing', fx('rt')]] : []), ...(pipe.volOn ? [['fog', fx('vol')]] : []), ['half the pixels', [() => { pipe.scale = was.scale * 0.7071; pipe._targets(); }, () => { pipe.scale = was.scale; pipe._targets(); }]]];
  q.adaptive = false; ctx.benching = true; const rows = [], time = () => { draw(); return perf.flatOut(draw, 200, 40); }; let all = 0;
  try {
    for (let i = 0; i < 6; i++) ctx.step(1, 1 / 60); all = time(); let last = all, sum = all; const js = (() => { const t = performance.now(); for (let i = 0; i < 6; i++) ctx.advance(1 / 60); return (performance.now() - t) / 6; })();
    for (const [i, [name, [off, on]]] of parts.entries()) { progress?.(i / parts.length); await rest(); off(); let d = 0; try { d = time(); } finally { on(); } await rest(); const b = time(); rows.push([name, (last + b) / 2 - d]); last = b; sum += b; } all = sum / (parts.length + 1); // the full picture is timed again between any two parts, because a phone slows down as it warms up
    const w = pipe.rtB.width, h = pipe.rtB.height; rows.sort((a, b) => b[1] - a[1]); const line = (a, b) => `${a.padEnd(16)}${b.toFixed(1).padStart(6)}`;
    const made = new Date(document.lastModified), day = isNaN(made) ? '' : `game of ${made.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}, ${made.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}\n`; // tells which version was measured
    return `SPEED CHECK  ${q.key} ${w}x${h}\n${perf.gpu.name.slice(0, 40)}\n${day}\n${line('one frame, ms', all)}\n${line('  drawing calls', perf.flat.cpu)}\n${line('game code', js)}\n\nwithout it, ms saved\n${rows.map((x) => line(x[0], x[1])).join('\n')}`;
  } finally { q.adaptive = was.adaptive; q.rt = was.rt; q.vol = was.vol; q.detail = was.detail; pipe.scale = was.scale; pipe._targets(); ctx.benching = false; perf.clear(); }
}

/** ?bench=1: the same 20 s flight for each effect set, then every set drawn flat out at three places. */
async function runBench(ctx, perf, draw) {
  const box = document.createElement('pre'); box.style.cssText = 'position:fixed;left:max(10px,env(safe-area-inset-left));top:max(10px,env(safe-area-inset-top));z-index:50;margin:0;padding:12px 14px;border-radius:12px;background:rgba(0,14,44,.78);color:#dff6ff;font:13px/1.5 ui-monospace,Menlo,monospace;white-space:pre;pointer-events:none'; document.body.appendChild(box); document.getElementById('hud')?.style.setProperty('display', 'none');
  const L = ctx.layout, pts = [[14, 92, 3, 0, 60], [10, 60, 3, 0, 30], [9, 38, 2.4, -2, 20], [18, 26, 3, 34, 8], [40, 18, 3, 30, 4], [48, -6, 4, 58, -28], [30, -14, 6, 4, -30], [-8, -4, 6, -28, -44], [-22, 26, 3, -38, 40], [-36, 50, 2.4, -30, 30]]; const at = (k, o) => { const u = Math.min(0.9999, Math.max(0, k)) * (pts.length - 1), i = Math.floor(u), f = u - i, a = pts[i], b = pts[i + 1]; for (let j = 0; j < 5; j++) o[j] = a[j] + (b[j] - a[j]) * f; return o; }, o = [];
  const place = (k) => { at(k, o); const c = ctx.camera; c.position.set(o[0], Math.max(L.height(o[0], o[1]), 0) + o[2], o[1]); c.lookAt(o[3], L.height(o[3], o[4]) + 2.5, o[4]); c.updateMatrixWorld(); };
  ctx.weather.clock = false; ctx.weather.auto = false; ctx.weather.setHour(8); ctx.weather.set('Clear', 0); const cu = ctx.cam.update; ctx.cam.update = () => {}; ctx.quality.adaptive = false; ctx.pipeline.scale = 1; ctx.pipeline.resize(); const tier = ctx.quality.tier, was = { ...ctx.fx }, lv = tier === 'ultra' ? 2 : 1, sets = [['plain', 0, 0], ['fog and shafts', 0, lv], ['ray tracing', lv, 0], ['both', lv, lv]], rows = [];
  const show = (now) => { box.textContent = `${perf.gpu.name.slice(0, 40)}\n${tier}, ${ctx.pipeline.rtB.width}x${ctx.pipeline.rtB.height}\n\n${'effects'.padEnd(16)}avg  1% low  flat out\n` + rows.map((r) => `${r[0].padEnd(16)}${String(r[1]).padStart(3)}  ${String(r[2]).padStart(6)}  ${String(r[3] ?? '').padStart(5)}${r[3] ? ' ms' : ''}`).join('\n') + (now ? `\n\n${now}` : '\n\nDone. Take a picture of this and send it.'); };
  const wait = (f) => new Promise((r) => requestAnimationFrame(function go(t) { f(t) ? requestAnimationFrame(go) : r(); }));
  const DUR = +(new URLSearchParams(location.search).get('dur') || 20) * 1000; ctx.benching = true;
  for (const [name, rt, vol] of sets) { show(`${name}: getting ready`); await ctx.pipeline.prepare({ rt, vol }); ctx.setFx({ rt, vol }); let t0 = 0, n = 0; perf.clear(); const all = []; let last = 0; await wait((t) => { if (n++ < 12) { place(0); draw(1 / 60); t0 = last = t; return true; } all.push(t - last); last = t; place((t - t0) / DUR); draw(1 / 60); if (n % 30 === 0) show(`${name}: ${Math.round((t - t0) / DUR * 100)}%`); return t - t0 < DUR; }); all.shift(); if (!all.length) all.push(last - t0 || 999); all.sort((a, b) => b - a); const k = Math.max(1, Math.round(all.length * 0.01)); rows.push([name, Math.round(1000 / (all.reduce((a, b) => a + b, 0) / all.length)), Math.round(1000 / (all.slice(0, k).reduce((a, b) => a + b, 0) / k))]); show(); }
  for (let i = 0; i < sets.length; i++) { const [name, rt, vol] = sets[i]; show(`${name}: flat out`); await new Promise((r) => setTimeout(r, 60)); ctx.setFx({ rt, vol }); let s = 0; for (const p of [0.05, 0.32, 0.9]) { place(p); draw(1 / 60); s += perf.flatOut(() => draw(1 / 60), 260); await new Promise((r) => setTimeout(r, 30)); } rows[i][3] = (s / 3).toFixed(1); }
  show(); window.benchRows = rows; ctx.setFx(was); ctx.cam.update = cu; ctx.benching = false; return rows;
}
