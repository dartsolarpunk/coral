// Heads-up display over the canvas: two floating thumbsticks with the action buttons cradled around the look stick, map, weather, shards,
// settings, loading/title and the win moment. It fills `hud.input`, the only thing the controller and camera read.
//   hud.input = {mx, my, sprint, jump, roar, lookX, lookY (down = +), dragX, dragY (rad), zoom}
import { clamp, lerp, damp } from '../core/util.js';
import { CSS, ICON, PANTHER_OUTLINE, PANTHER_PANELS } from './hud.css.js';

const KEY = 'panther-island-settings', DEFAULTS = { gfx: 'auto', res: 'auto', swap: false, sens: 1, invert: false, dist: 3.6, sound: true, volume: 0.8, units: null, plays: 0 };
const WEATHER = ['Clear', 'Breezy', 'Cloudy', 'Rain', 'Storm', 'Mist', 'Snow'], TOTAL = 12;
const el = (tag, cls, html, parent) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; parent?.appendChild(e); return e; };
const quietly = (f) => { try { const r = f(); r?.catch?.(() => {}); return r; } catch { return null; } };

export async function createHud(ctx, { controller = null, camera = null, weather = null, shards = null, animator = null, audio = null } = {}) {
  const ev = ctx.events, L = ctx.layout; let game = { controller, camera, weather, shards, animator, audio };
  const set = { ...DEFAULTS }; quietly(() => Object.assign(set, JSON.parse(localStorage.getItem(KEY) || '{}'))); set.units ||= /^en-(US|LR|MM)/i.test(navigator.language || '') ? 'us' : 'metric'; const save = () => quietly(() => localStorage.setItem(KEY, JSON.stringify(set)));
  const input = { mx: 0, my: 0, sprint: false, jump: false, jumpTaps: 0, roar: false, lookX: 0, lookY: 0, dragX: 0, dragY: 0, zoom: 0 };
  document.getElementById('hud')?.remove(); el('style', '', CSS, document.head); const root = el('div', '', null, document.body); root.id = 'hud';
  const zoneM = el('div', 'zone move', null, root), zoneL = el('div', 'zone look', null, root);
  const stick = (cls, icon) => { const s = el('div', 'stick ' + cls, `<div class="ring"></div><svg class="arc" viewBox="0 0 268 268" fill="none"><path d="M39 69A115 115 0 0 1 229 69" stroke="#00d9ff" stroke-width="7" stroke-linecap="round"/></svg><div class="knob">${icon}</div>`, root); return { e: s, knob: s.querySelector('.knob'), x: 0, y: 0, hx: 0, hy: 0, id: null, vx: 0, vy: 0 }; };
  const mv = stick('move', ''), lk = stick('look', ICON.eye); const blade = el('div', 'blade', null, root);
  const btn = (cls, name, icon) => { const b = el('button', 'act ' + cls, `<i></i>${icon}<span>${name}</span>`, root); b.setAttribute('aria-label', name); b.tabIndex = -1; return b; };
  const bJump = btn('jump', 'Jump', ICON.jump), bRun = btn('run', 'Run', ICON.run), bRoar = btn('roar', 'Roar', ICON.roar);
  const top = el('div', 'top', `<div class="left"><div class="map"><canvas></canvas></div><div class="sky"><b></b><span class="w"></span><span class="n"></span></div></div><div class="right"><div class="count" role="status">${ICON.shard}<b>0</b><em>of ${TOTAL}</em></div><button class="gear" aria-label="Settings">${ICON.gear}</button></div>`, root);
  const $ = (s, r = root) => r.querySelector(s), hint = el('div', 'hint', '<i></i><span></span>', root), toast = el('div', 'toast', '', root);

  // ---------------------------------------------------------------- layout of the thumb cluster
  let R = 66, JR = 42, BR = 33, cluster = [], W = 0, H = 0;
  function place() {
    W = root.clientWidth || innerWidth; H = root.clientHeight || innerHeight; const k = clamp(Math.min(W, H) / 640, 0.74, 1.12); R = 66 * k; JR = 43 * k; BR = Math.max(28.5, 33 * k); const cs = getComputedStyle(root), sab = parseFloat(cs.getPropertyValue('--sab')) || 0, m = 34 * k + 6, inset = (n) => parseFloat(cs.getPropertyValue(n)) || 0, eL = inset('--sal') + 8, eR = inset('--sar') + 8; root.style.setProperty('--r', R + 'px');
    const right = set.swap ? -1 : 1, lx = right > 0 ? W - R - Math.max(m, eR) : R + Math.max(m, eL), mx = right > 0 ? R + Math.max(m + 8, eL) : W - R - Math.max(m + 8, eR), y = H - R - m - sab - (Math.min(W, H) < 560 && H > W ? 16 : 0); home(lk, lx, y); home(mv, mx, y - 4);
    const at = (deg, d) => [lx - right * Math.cos(deg * Math.PI / 180) * d, y - Math.sin(deg * Math.PI / 180) * d]; const D = R + JR + 9 * k, put = (b, r, deg, d) => { const [x, yy] = at(deg, d); b.style.cssText = `left:${x}px;top:${yy}px;width:${r * 2}px;height:${r * 2}px`; return { b, x, y: yy, r }; };
    const slim = Math.min(W, H) < 560; cluster = [put(bJump, JR, slim ? 44 : 38, D), put(bRun, BR, slim ? -25 : -14, D - (slim ? 1 : 5 * k)), put(bRoar, BR, slim ? 106 : 87, D - (slim ? 1 : 5 * k))];
    // tapered blade behind the buttons
    const a0 = -33, a1 = 107, n = 26, o = [], i = []; for (let q = 0; q <= n; q++) { const t = q / n, w = Math.pow(Math.sin(Math.PI * Math.min(1, t * 1.02)), 0.6) * JR * 0.72, a = lerp(a0, a1, t); o.push(at(a, D + w * (0.75 + 0.25 * t))); i.push(at(a, D - w * (0.95 - 0.2 * t))); } i.reverse(); const path = 'M' + [...o, ...i].map((p) => p.map((v) => v.toFixed(1)).join(' ')).join('L') + 'Z';
    blade.style.cssText = 'left:0;top:0'; blade.innerHTML = `<svg width="${W}" height="${H}" style="position:absolute;left:0;top:0"><defs><linearGradient id="hudbl" gradientUnits="userSpaceOnUse" x1="${o[0][0]}" y1="${o[0][1]}" x2="${o[n][0]}" y2="${o[n][1]}"><stop stop-color="#004196" stop-opacity=".25"/><stop offset=".45" stop-color="#0060d8" stop-opacity=".62"/><stop offset="1" stop-color="#00d9ff" stop-opacity=".5"/></linearGradient></defs><path d="${path}" fill="url(#hudbl)" stroke="rgba(150,235,255,.35)" stroke-width="1.5"/></svg>`;
    root.classList.toggle('swap', set.swap);
  }
  function home(s, x, y) { s.hx = x; s.hy = y; if (s.id == null) moveStick(s, x, y); }
  function moveStick(s, x, y) { s.x = x; s.y = y; s.e.style.transform = `translate(${x}px,${y}px)`; }
  function drawKnob(s, dx, dy) { s.knob.style.transform = dx || dy ? `translate(${dx.toFixed(1)}px,${dy.toFixed(1)}px)` : ''; }

  // ---------------------------------------------------------------- touch. Every finger is tracked by pointerId; a lost pointer always lets go.
  const fingers = new Map(); let lastType = matchMedia?.('(pointer:coarse)').matches ? 'touch' : 'mouse', active = performance.now(), runLatch = false, runHeld = false, jumpT = 0, rollJump = false, playing = false, sheetOpen = false, wonOpen = false, usedStick = 0;
  const wake = () => { active = performance.now(); root.classList.remove('quiet'); };
  const grab = (e) => { quietly(() => e.currentTarget.setPointerCapture(e.pointerId)); };
  const down = (kind) => (e) => {
    if (e.pointerType === 'mouse' && e.button > 0) return; e.preventDefault(); wake(); lastType = e.pointerType; grab(e); if (!playing) return; if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur?.();
    const f = { id: e.pointerId, kind, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, t: performance.now(), far: 0, role: 'drag' };
    if (e.pointerType === 'mouse') { f.role = 'drag'; quietly(() => ctx.renderer.domElement.requestPointerLock?.()); }
    else if (kind === 'move') { if (mv.id != null) { endFinger(mv.id); } f.role = 'move'; mv.id = f.id; const m = R + 6; moveStick(mv, clamp(f.x, set.swap ? W / 2 + m : m, set.swap ? W - m : W / 2 - m), clamp(f.y, m + 40, H - m)); mv.e.classList.add('on'); moveMv(f); }
    else if (Math.hypot(f.x - lk.x, f.y - lk.y) < R * 1.18 && lk.id == null) { f.role = 'look'; lk.id = f.id; lk.e.classList.add('on'); moveLk(f); }
    fingers.set(f.id, f);
  };
  const move = (e) => {
    const f = fingers.get(e.pointerId); if (!f) return; e.preventDefault(); wake(); const px = f.x, py = f.y; f.x = e.clientX; f.y = e.clientY; f.far = Math.max(f.far, Math.hypot(f.x - f.x0, f.y - f.y0));
    if (f.role === 'move') moveMv(f); else if (f.role === 'look') moveLk(f);
    else if (f.role === 'drag' || f.role === 'jump') { if (document.pointerLockElement) return; const others = [...fingers.values()].filter((q) => q.role === 'drag' && q !== f && q.kind === 'look'); if (f.role === 'drag' && others.length === 1 && f.kind === 'look') { const o = others[0], d0 = Math.hypot(px - o.x, py - o.y), d1 = Math.hypot(f.x - o.x, f.y - o.y); if (d0 > 30 && d1 > 30) { input.zoom = (input.zoom || 1) * d0 / d1; } return; } drag(f.x - px, f.y - py, f.role === 'jump' ? 0.8 : 1); }
  };
  const drag = (dx, dy, k = 1) => { const s = 0.0056 * set.sens * k * clamp(900 / Math.min(W, H), 0.8, 1.5); input.dragX += dx * s; input.dragY += dy * s * 0.8 * (set.invert ? -1 : 1); };
  function moveMv(f) {
    let dx = f.x - mv.x, dy = f.y - mv.y, l = Math.hypot(dx, dy); if (l > R * 1.7) { const k = (l - R * 1.7) / l; moveStick(mv, mv.x + dx * k, mv.y + dy * k); dx = f.x - mv.x; dy = f.y - mv.y; l = R * 1.7; } // the base follows a runaway thumb
    const past = l > R * (mv.past ? 1.12 : 1.28); if (past !== mv.past) { mv.past = past; mv.e.classList.toggle('sprint', past || runLatch); if (past) buzz(8); } const c = Math.min(l, R * 0.98), nx = l > 0.5 ? dx / l : 0, ny = l > 0.5 ? dy / l : 0; drawKnob(mv, nx * c * (past ? 1.16 : 1), ny * c * (past ? 1.16 : 1)); const m = clamp((l / R - 0.1) / 0.86); mv.vx = nx * m; mv.vy = -ny * m; usedStick += 1;
    mv.e.querySelector('.arc').style.transform = `rotate(${Math.atan2(nx, -ny)}rad)`;
  }
  function moveLk(f) { // rate control. Rolling the thumb outward onto Jump fires a jump without letting go
    let dx = f.x - lk.x, dy = f.y - lk.y, l = Math.hypot(dx, dy) || 1e-3; const c = Math.min(l, R * 0.94); drawKnob(lk, dx / l * c, dy / l * c); const j = cluster[0], over = Math.hypot(f.x - j.x, f.y - j.y) < j.r * 0.96; if (over !== rollJump) { rollJump = over; if (over) input.jumpTaps++; bJump.classList.toggle('down', over); if (over) buzz(10); } const m = clamp((l / R - 0.14) / 0.8), v = (0.22 * m + 0.78 * m * m) * (over ? 0.35 : 1) * set.sens; lk.vx = dx / l * v; lk.vy = dy / l * v * 0.9 * (set.invert ? -1 : 1); f.rolled ||= over;
  }
  function endFinger(id, cancelled) {
    const f = fingers.get(id); if (!f) return; fingers.delete(id); const quick = !cancelled && performance.now() - f.t < 230 && f.far < 12;
    if (f.role === 'move') { mv.id = null; mv.vx = mv.vy = 0; mv.past = false; mv.e.classList.remove('on', 'sprint'); drawKnob(mv, 0, 0); moveStick(mv, mv.hx, mv.hy); }
    if (f.role === 'look') { lk.id = null; lk.vx = lk.vy = 0; lk.e.classList.remove('on'); drawKnob(lk, 0, 0); rollJump = false; bJump.classList.remove('down'); if (quick && !f.rolled) { tapJump(); lk.e.classList.add('tap'); setTimeout(() => lk.e.classList.remove('tap'), 140); } }
    if (f.role === 'jump') { bJump.classList.remove('down'); f.held = false; } if (f.role === 'run') { bRun.classList.remove('down'); runHeld = false; if (!cancelled) runLatch = performance.now() - f.t < 280 ? !f.was : false; bRun.classList.toggle('lit', runLatch); } if (f.role === 'roar') bRoar.classList.remove('down');
  }
  let lastCharge = 0; const tapJump = () => { jumpT = 0.17; input.jumpTaps++; }, buzz = (ms) => quietly(() => navigator.vibrate?.(ms));
  const up = (e) => { if (fingers.has(e.pointerId)) { e.preventDefault(); endFinger(e.pointerId, e.type !== 'pointerup'); wake(); } };
  for (const [z, k] of [[zoneM, 'move'], [zoneL, 'look']]) { z.addEventListener('pointerdown', down(k)); z.addEventListener('pointermove', move); for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) z.addEventListener(t, up); }
  for (const [b, role] of [[bJump, 'jump'], [bRun, 'run'], [bRoar, 'roar']]) {
    b.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); if (!playing) return; wake(); lastType = e.pointerType; grab(e); buzz(10); b.classList.add('down'); fingers.set(e.pointerId, { id: e.pointerId, role, kind: 'btn', x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, t: performance.now(), far: 0, was: runLatch, held: true }); if (role === 'run') { runHeld = true; b.classList.add('lit'); } if (role === 'roar') roarT = 0.1; if (role === 'jump') { jumpT = Math.max(jumpT, 0.05); input.jumpTaps++; } });
    b.addEventListener('pointermove', move); for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) b.addEventListener(t, up);
  }
  let roarT = 0; const letGo = () => { for (const id of [...fingers.keys()]) endFinger(id, true); keys.clear(); runHeld = false; };
  addEventListener('blur', letGo); document.addEventListener('visibilitychange', () => { if (document.hidden) letGo(); });
  for (const t of ['contextmenu', 'selectstart', 'dragstart', 'gesturestart']) root.addEventListener(t, (e) => e.preventDefault()); ctx.renderer.domElement.addEventListener('contextmenu', (e) => e.preventDefault());
  root.addEventListener('touchmove', (e) => { if (!e.target.closest?.('.sheet')) e.preventDefault(); }, { passive: false }); root.addEventListener('wheel', (e) => { if (e.target.closest?.('.sheet')) return; e.preventDefault(); input.zoom = (input.zoom || 1) * Math.exp(clamp(e.deltaY, -120, 120) * 0.0012); }, { passive: false });
  { const s = document.documentElement.style; s.overscrollBehavior = 'none'; s.touchAction = 'none'; }

  // ---------------------------------------------------------------- keyboard, mouse look, gamepad
  const keys = new Set(); const typing = (e) => e.target?.matches?.('input[type=range],button') && !['KeyW', 'KeyA', 'KeyS', 'KeyD'].includes(e.code);
  addEventListener('keydown', (e) => { if (e.code === 'Escape') { if (sheetOpen) closeSheet(); else if (playing && !document.pointerLockElement) openSheet(); return; } if (!playing || sheetOpen || typing(e) || e.ctrlKey || e.metaKey || e.altKey) return; if (/^(Key[WASDRQE]|Arrow|Space|Shift)/.test(e.code)) { e.preventDefault(); if (!e.repeat) { keys.add(e.code); lastType = 'mouse'; wake(); if (e.code === 'KeyR') roarT = 0.1; } } });
  addEventListener('keyup', (e) => keys.delete(e.code)); document.addEventListener('mousemove', (e) => { if (document.pointerLockElement === ctx.renderer.domElement && !sheetOpen) drag(e.movementX, e.movementY, 0.42); });
  const curve = (v) => { const a = Math.abs(v); return a < 0.14 ? 0 : Math.sign(v) * Math.pow((a - 0.14) / 0.86, 1.7); }; let padStart = false;
  function pad(o) { const ps = navigator.getGamepads?.(); if (!ps) return; for (const p of ps) { if (!p || !p.connected || p.axes.length < 4) continue; const b = (i) => p.buttons[i]?.pressed; const x = p.axes[0], y = p.axes[1], l = Math.hypot(x, y); if (l > 0.16) { const m = clamp((l - 0.16) / 0.8); o.mx += x / l * m; o.my -= y / l * m; } const lx = curve(p.axes[2]), ly = curve(p.axes[3]); o.lookX += lx * set.sens; o.lookY += ly * set.sens * (set.invert ? -1 : 1); if (b(0)) o.jump = true; if (b(7) || b(5) || b(10)) o.sprint = true; if (b(1) || b(2)) o.roar = true; const st = b(9); if (st && !padStart) { if (!playing) start(); else sheetOpen ? closeSheet() : openSheet(); } padStart = st; if (l > 0.16 || lx || ly || b(0)) { lastType = 'mouse'; wake(); } } }

  // ---------------------------------------------------------------- map: a soft little chart that turns with the camera
  const mapC = $('.map canvas'), mg = mapC.getContext('2d'), DPR = Math.min(2, devicePixelRatio || 1); mapC.width = mapC.height = 112 * DPR; const chart = document.createElement('canvas'), CN = 130, CS = 2; chart.width = chart.height = CN;
  await (async () => { const g = chart.getContext('2d'), im = g.createImageData(CN, CN), hs = new Float32Array(CN * CN); for (let j = 0; j < CN; j++) { for (let i = 0; i < CN; i++) hs[j * CN + i] = ctx.physics.groundY((i - CN / 2) * CS, (j - CN / 2) * CS); if (j % 40 === 39) await new Promise((r) => setTimeout(r)); }
    for (let j = 0; j < CN; j++) for (let i = 0; i < CN; i++) { const k = j * CN + i, h = hs[k], x = (i - CN / 2) * CS, z = (j - CN / 2) * CS, sh = clamp(0.5 + (h - (hs[k - 1 - CN] ?? h)) * 0.09, 0.2, 1); let c; const wl = L.waterLevel(x, z); if (wl > h) { const d = clamp((wl - h) / 7); c = [lerp(40, 0, d), lerp(196, 66, d), lerp(240, 168, d)]; } else if (h < 1.25) c = [236, 220, 170]; else { const t = clamp((h - 2) / 22); c = [lerp(44, 190, t), lerp(138, 205, t), lerp(120, 214, t)].map((v) => v * (0.55 + sh * 0.85)); if (L.pathDistance(x, z) < 1.7) c = [232, 214, 168]; } im.data.set([c[0], c[1], c[2], 255], k * 4); } g.putImageData(im, 0, 0); })();
  const found = new Set(), trees = L.CLIMB_TREES, rocks = [...L.BOULDERS, ...L.SEA_ROCKS, ...L.SEA_STACKS.map(([x, z, r]) => ({ x, z, rx: r, rz: r })), ...[-1, 1].map((k) => ({ x: L.SEA_ARCH.x + k * Math.cos(L.SEA_ARCH.yaw) * L.SEA_ARCH.half, z: L.SEA_ARCH.z - k * Math.sin(L.SEA_ARCH.yaw) * L.SEA_ARCH.half, rx: L.SEA_ARCH.tube, rz: L.SEA_ARCH.tube }))]; let mapT = 0;
  function drawMap() {
    const g = mg, c = 56, p = ctx.player.pos, yaw = (playing ? game.camera?.yaw : ctx.player.yaw) ?? 0, s = 0.62; g.setTransform(DPR, 0, 0, DPR, 0, 0); g.clearRect(0, 0, 112, 112); g.save(); g.beginPath(); g.arc(c, c, 50, 0, 7); g.clip(); g.fillStyle = '#0042a8'; g.fillRect(0, 0, 112, 112); g.translate(c, c); g.rotate(yaw + Math.PI); g.scale(s, s); g.translate(-p.x, -p.z); g.imageSmoothingEnabled = true; g.drawImage(chart, -CN * CS / 2, -CN * CS / 2, CN * CS, CN * CS);
    g.fillStyle = 'rgba(0,78,64,.85)'; for (const t of trees) { g.beginPath(); g.arc(t.x, t.z, t.kind === 'elder' ? 6.5 : 3.2, 0, 7); g.fill(); } g.fillStyle = 'rgba(66,76,92,.9)'; for (const b of rocks) { g.beginPath(); g.arc(b.x, b.z, Math.max(2, (b.rx + b.rz) / 2), 0, 7); g.fill(); } g.fillStyle = '#ffd27a'; g.fillRect(L.YARD.gate.x - 3, L.YARD.gate.z - 1.5, 6, 3); g.restore();
    // shards: on the map when near, on the rim when far
    const cs = Math.cos(yaw + Math.PI), sn = Math.sin(yaw + Math.PI); L.SHARDS.forEach((q, i) => { if (found.has(i)) return; let dx = (q.x - p.x) * s, dz = (q.z - p.z) * s; const x = dx * cs - dz * sn, y = dx * sn + dz * cs, l = Math.hypot(x, y), far = l > 45, k = far ? 47 / l : 1, z = far ? 2.4 : 4.4; g.save(); g.translate(c + x * k, c + y * k); g.fillStyle = far ? 'rgba(170,244,255,.75)' : '#fff'; g.strokeStyle = '#0080e8'; g.lineWidth = 1.4; g.beginPath(); g.moveTo(0, -z * 1.35); g.lineTo(z, 0); g.lineTo(0, z * 1.35); g.lineTo(-z, 0); g.closePath(); g.fill(); if (!far) g.stroke(); g.restore(); });
    g.save(); g.translate(c, c); g.rotate(yaw - ctx.player.yaw); g.fillStyle = '#00d9ff'; g.strokeStyle = '#fff'; g.lineWidth = 2; g.lineJoin = 'round'; g.beginPath(); g.moveTo(0, -9); g.lineTo(6.5, 7); g.lineTo(0, 3.6); g.lineTo(-6.5, 7); g.closePath(); g.fill(); g.stroke(); g.restore(); g.strokeStyle = 'rgba(190,240,255,.75)'; g.lineWidth = 2.5; g.beginPath(); g.arc(c, c, 50.5, 0, 7); g.stroke();
    const nx = c + Math.sin(yaw + Math.PI) * 50, ny = c - Math.cos(yaw + Math.PI) * 50; g.fillStyle = '#00306f'; g.beginPath(); g.arc(nx, ny, 8.5, 0, 7); g.fill(); g.fillStyle = '#fff'; g.font = '700 11.5px system-ui,sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('N', nx, ny + 0.5);
  }

  // ---------------------------------------------------------------- settings
  const sheet = el('div', 'sheet', null, root); sheet.setAttribute('role', 'dialog'); sheet.setAttribute('aria-label', 'Settings'); el('header', '', `<h2>Settings</h2><button class="close" aria-label="Close settings">${ICON.close}</button>`, sheet);
  const H3 = (t) => el('h3', '', t, sheet), row = (label) => { const r = el('div', 'row', `<span>${label}</span>`, sheet); return r; };
  const seg = (label, opts, get, put) => { const r = row(label), s = el('div', 'seg', null, r); const paint = () => [...s.children].forEach((b, i) => { b.classList.toggle('on', opts[i][0] === get()); b.setAttribute('aria-pressed', opts[i][0] === get()); }); for (const [v, t] of opts) el('button', '', t, s).addEventListener('click', () => { put(v); save(); paint(); }); paint(); return paint; };
  const toggle = (label, k, fn) => { const b = el('button', 'row', `<span>${label}</span><span class="sw"></span>`, sheet); b.setAttribute('role', 'switch'); const paint = () => b.setAttribute('aria-checked', !!set[k]); b.addEventListener('click', () => { set[k] = !set[k]; save(); paint(); fn?.(); }); paint(); };
  const slider = (label, min, max, step, get, put, fmt) => { const r = row(label), i = el('input', '', null, r), o = el('output', '', null, r); Object.assign(i, { type: 'range', min, max, step }); i.setAttribute('aria-label', label); const paint = () => { i.value = get(); i.style.setProperty('--p', ((get() - min) / (max - min)) * 100 + '%'); o.textContent = fmt(get()); }; i.addEventListener('input', () => { put(+i.value); i.style.setProperty('--p', ((i.value - min) / (max - min)) * 100 + '%'); o.textContent = fmt(+i.value); save(); }); paint(); return paint; };
  const pct = (v) => Math.round(v * 100) + '%', clock = (h) => { h = ((h % 24) + 24) % 24; const m = Math.floor((h % 1) * 60), H = Math.floor(h); return set.units === 'us' ? `${H % 12 || 12}:${String(m).padStart(2, '0')} ${H < 12 ? 'am' : 'pm'}` : `${H}:${String(m).padStart(2, '0')}`; };
  H3('Controls'); toggle('Swap sticks', 'swap', place); slider('Look speed', 0.4, 2, 0.05, () => set.sens, (v) => (set.sens = v), pct); toggle('Invert look', 'invert'); const paintDist = slider('Camera distance', 1.7, 7.5, 0.1, () => set.dist, (v) => { set.dist = v; if (game.camera) game.camera.dist = v; }, (v) => v.toFixed(1) + ' m');
  H3('Weather'); const chips = el('div', 'chips', null, sheet); let chosen = 'Auto'; const fillChips = () => { chips.innerHTML = ''; const names = ['Auto', ...(game.weather?.names || WEATHER).filter((n) => n !== 'Auto')]; for (const n of names) { const b = el('button', n === chosen ? 'on' : '', n, chips); b.addEventListener('click', () => { chosen = n; ev.emit('setWeather', { name: n }); fillChips(); }); } }; fillChips();
  const paintHour = slider('Time of day', 0, 23.75, 0.25, () => ctx.env.hour ?? 9.5, (v) => ev.emit('setHour', { hour: v }), clock);
  H3('Picture'); seg('Graphics', [['auto', 'Auto'], ['low', 'Low'], ['medium', 'Mid'], ['high', 'High']], () => set.gfx, (v) => { set.gfx = v; applyGfx(); }); seg('Resolution', [['auto', 'Auto'], [0.6, '60%'], [0.8, '80%'], [1, '100%']], () => set.res, (v) => { set.res = v; applyRes(); });
  H3('Sound and more'); const snd = () => { ev.emit('sound', { on: set.sound, volume: set.volume }); const a = game.audio || ctx.audio; quietly(() => { a?.setVolume?.(set.volume); a?.setMuted?.(!set.sound); }); }; toggle('Sound', 'sound', snd); slider('Volume', 0, 1, 0.05, () => set.volume, (v) => { set.volume = v; snd(); }, pct); seg('Units', [['metric', '°C, m/s'], ['us', '°F, mph']], () => set.units, (v) => { set.units = v; paintHour(); });
  const full = el('button', 'wide', 'Full screen', sheet); full.addEventListener('click', () => { if (document.fullscreenElement) quietly(() => document.exitFullscreen()); else goFull(true); }); document.addEventListener('fullscreenchange', () => { full.textContent = document.fullscreenElement ? 'Leave full screen' : 'Full screen'; setTimeout(place, 60); });
  el('button', 'wide', 'Back to the beach', sheet).addEventListener('click', () => { closeSheet(); game.controller?.teleport(L.SPAWN.x, L.SPAWN.z, null, L.SPAWN.yaw); game.camera?.snap?.(); });
  const againB = el('button', 'wide', 'Hide the shards again', sheet); againB.style.display = 'none'; againB.addEventListener('click', () => { game.shards?.reset?.(); syncShards(); t0 = 0; closeSheet(); say('Twelve shards are hidden again'); });
  H3('How to play'); el('div', '', '<p>Left stick walks. Push it past the ring to sprint.</p><p>Right stick looks. Tap it, or roll your thumb onto Jump, to leap.</p><p>Hold forward against a tree or boulder to climb it.</p><p>With a keyboard: W A S D, Shift, Space, R to roar.</p>', sheet);
  function goFull(tell) { const d = document.documentElement; const r = quietly(() => (d.requestFullscreen ? d.requestFullscreen({ navigationUI: 'hide' }) : d.webkitRequestFullscreen?.())); if (tell) Promise.resolve(r).then(() => setTimeout(() => { if (!document.fullscreenElement) say('Full screen is not available here'); }, 500)); }
  function openSheet() { letGo(); sheetOpen = true; paintHour(); set.dist = game.camera?.dist ?? set.dist; paintDist(); sheet.classList.add('open'); quietly(() => document.exitPointerLock?.()); wake(); } function closeSheet() { sheetOpen = false; sheet.classList.remove('open'); document.activeElement?.blur?.(); }
  $('.gear').addEventListener('click', () => (sheetOpen ? closeSheet() : openSheet())); $('.close', sheet).addEventListener('click', closeSheet); for (const z of [zoneM, zoneL]) z.addEventListener('pointerdown', () => sheetOpen && closeSheet());
  // graphics: Auto starts from the tier the page was made with and steps down (or up on fast desktops) after watching the frame rate
  let slow = 0, fast = 0, autoT = 0; const tier0 = ctx.quality.tier; function applyGfx() { const want = set.gfx === 'auto' ? tier0 : set.gfx; if (ctx.quality.tier !== want) ctx.setQuality(want); slow = fast = autoT = 0; applyRes(); }
  function applyRes() { const p = ctx.pipeline; if (set.res === 'auto') ctx.quality.adaptive = !/[?&]manual=1/.test(location.search); else { ctx.quality.adaptive = false; p.scale = set.res; p._targets(); } }
  function watchFps(dt) { if (set.gfx !== 'auto' || !playing || ctx.quality.adaptive === false) return; autoT += dt; if (autoT < 5) return; const p = ctx.pipeline, t = ctx.quality.tier; if (p.fps < 24 && p.scale <= ctx.quality.minScale + 0.06) slow += dt; else slow = Math.max(0, slow - dt); if (p.fps > 57 && p.scale > 0.98 && lastType === 'mouse' && t === 'medium') fast += dt; else fast = 0; if (slow > 5 && t !== 'low') { ctx.setQuality(t === 'high' ? 'medium' : 'low'); slow = 0; autoT = 0; } if (fast > 14) { ctx.setQuality('high'); fast = -1e9; } }

  // ---------------------------------------------------------------- title and loading. The panther from the graphic fills with colour as things load
  const title = el('div', 'title', `<div class="cover"></div><div class="sheen"></div><div class="cat"><svg viewBox="0 0 1215 460"><defs><clipPath id="hudfill"><rect x="-10" y="-20" width="0" height="500"/></clipPath></defs><path d="${PANTHER_OUTLINE}" fill="rgba(0,16,56,.55)" stroke="rgba(90,190,255,.35)" stroke-width="1.5"/><g clip-path="url(#hudfill)" fill-rule="evenodd">${PANTHER_PANELS}</g></svg></div><div class="load">Loading</div><div class="name"><h1>Coral</h1><p>Run, climb and swim. Twelve glass shards are hidden around the island.</p><button class="play">${ICON.play}Play</button></div>`, root), clip = $('#hudfill rect', title), loadT = $('.load', title), playB = $('.play', title);
  let t0 = 0, wantP = 0, isReady = false; playB.disabled = true; playB.addEventListener('click', () => start());
  function start(quick) { if (playing) return; playing = true; title.classList.add('gone'); setTimeout(() => (title.style.display = 'none'), 750); set.plays++; save(); if (set.plays > 3) root.classList.add('learned'); if (!quick) { ev.emit('unlock'); quietly(() => (game.audio || ctx.audio)?.unlock?.()); snd(); if (lastType === 'touch') goFull(); } game.camera?.setMode('play', quick === true); ev.emit('play'); wake(); place(); placeName = ''; if (!quick && set.plays <= 4) setTimeout(() => say('Double tap Jump to leap far', 'Hold it for 2 seconds for a double leap'), 5200); }
  // ---------------------------------------------------------------- shards, places, words on screen
  const count = $('.count'), cB = $('b', count); let toastT = 0, placeName = '', placeT = 0;
  function say(t, small = '') { toast.textContent = t; if (small) el('small', '', '', toast).textContent = small; toast.classList.add('show'); toastT = small ? 4.5 : 2.6; }
  ev.on('shard', (e) => { const i = e.index ?? found.size; if (found.has(i)) return; found.add(i); cB.textContent = found.size; count.classList.remove('got'); void count.offsetWidth; count.classList.add('got'); buzz([20, 40, 30]); wake(); if (found.size >= TOTAL) setTimeout(win, 1400); else say(found.size === 1 ? 'First shard found' : `${found.size} of ${TOTAL} shards`, TOTAL - found.size === 1 ? 'One left' : ''); });
  /** Shards remember themselves between visits; take over what they already know. */
  function syncShards() { const s = game.shards; if (!s?.shards) return; found.clear(); s.shards.forEach((q) => q.found && found.add(q.index)); cB.textContent = found.size; game.controller?.setFound?.((i) => found.has(i)); againB.style.display = s.reset ? '' : 'none'; }
  ev.on('gate', (e) => { if (e.open && playing) say('The gate is open'); });
  const fan = Array.from({ length: 12 }, (_, i) => { const a = (-78 + i * (156 / 11)) * Math.PI / 180, x = Math.sin(a), y = -Math.cos(a), px = -y, py = x, P = (d, w) => `${(280 + x * d + px * w).toFixed(1)} ${(300 + y * d + py * w).toFixed(1)}`; return `<path style="transition-delay:${0.25 + i * 0.07}s" fill="${['#0a7cff', '#00b4ff', '#00d9ff', '#7deeff'][i % 4]}" d="M${P(120, 0)}L${P(200, 19)}L${P(272, 0)}L${P(200, -19)}Z"/>`; }).join('');
  const winE = el('div', 'win', `<svg class="fan" viewBox="0 0 560 310">${fan}</svg><h2>The island shines again</h2><p></p><button class="play">Keep exploring</button>`, root); function win() { wonOpen = true; root.classList.add('won'); toast.classList.remove('show'); hint.classList.remove('show'); hintNow = null; letGo(); const s = Math.round(t0), m = Math.floor(s / 60); $('p', winE).textContent = `You found all twelve shards in ${m ? m + ' min ' : ''}${s % 60} s.`; winE.classList.add('open'); game.camera?.celebrate?.(9); controller?.roar?.(); ev.emit('win'); } $('.play', winE).addEventListener('click', () => { wonOpen = false; root.classList.remove('won'); winE.classList.remove('open'); });
  const HINTS = { climb: [ICON.climb, 'Hold forward to climb'], leap: [ICON.leap, 'Jump to leap off'], push: [ICON.push, 'Keep pushing'], current: [ICON.wave, 'The current carries you home'] }; let hintNow = null, hintSeen = {}, hintHold = 0;
  function showHint(h, dt) { if (h !== hintNow) { hintHold += dt; if (hintHold < 0.12) return; if (hintNow) hintSeen[hintNow] = (hintSeen[hintNow] || 0) + 1; hintNow = h; hintHold = 0; if (h && HINTS[h] && (hintSeen[h] || 0) < (h === 'current' ? 99 : h === 'climb' ? 14 : 5)) { hint.firstChild.innerHTML = HINTS[h][0]; hint.lastChild.textContent = HINTS[h][1]; hint.classList.add('show'); } else hint.classList.remove('show'); } else hintHold = 0; }
  const skyB = $('.sky b'), skyW = $('.sky .w'), skyN = $('.sky .n'); let skyT = 0; function sky() { const e = ctx.env, us = set.units === 'us', w = Math.hypot(e.wind.x, e.wind.z); skyB.textContent = us ? Math.round(e.temperature * 1.8 + 32) + ' °F' : Math.round(e.temperature) + ' °C'; skyW.textContent = 'Wind ' + (us ? Math.round(w * 2.237) + ' mph' : Math.round(w) + ' m/s'); skyN.textContent = `${e.name || 'Clear'}, ${clock(e.hour ?? 9.5)}`; }
  function places(dt) { if ((placeT -= dt) > 0) return; placeT = 0.6; const p = ctx.player.pos; let n = ''; for (const k in L.PLACES) { const q = L.PLACES[k]; if (Math.hypot(p.x - q.x, p.z - q.z) < q.r * 0.85 + 1) n = q.label; } if (n && n !== placeName) { placeName = n; if (toastT <= 0) say(n); } }

  const api = {
    input, settings: set, root, get playing() { return playing; }, get shardsFound() { return found.size; },
    /** Loading bar, 0..1, with a few plain words. */
    progress(p, label) { wantP = Math.max(wantP, clamp(p)); if (label) loadT.textContent = label; clip.setAttribute('width', 30 + 1200 * wantP); clip.style.transition = 'width .5s'; },
    /** World is built: reveal the live scene behind the title and enable Play. */
    ready(late) { if (late) api.attach(late); if (isReady) return; isReady = true; api.progress(1); applyGfx(); setTimeout(() => { title.classList.add('live'); playB.disabled = false; }, 450); },
    /** Hand over modules that did not exist when the HUD (and its loading screen) was made. */
    attach(m) { Object.assign(game, m); if (m.shards) syncShards(); if (m.audio) snd(); if (m.weather) fillChips(); if (m.camera) m.camera.dist = set.dist; if (m.controller) controller = m.controller; },
    start, win, say, openSettings: openSheet, closeSettings: closeSheet, layout: place, fingers,
    update(dt) {
      const o = input; o.mx = mv.vx; o.my = mv.vy; o.lookX = lk.vx; o.lookY = lk.vy; o.jump = rollJump; o.roar = false; o.sprint = runLatch || runHeld || !!mv.past;
      const k = (c) => keys.has(c); if (keys.size) { const x = (k('KeyD') || k('ArrowRight') ? 1 : 0) - (k('KeyA') || k('ArrowLeft') ? 1 : 0), y = (k('KeyW') || k('ArrowUp') ? 1 : 0) - (k('KeyS') || k('ArrowDown') ? 1 : 0), l = Math.hypot(x, y) || 1; o.mx += x / l; o.my += y / l; if (k('ShiftLeft') || k('ShiftRight')) o.sprint = true; if (k('Space')) o.jump = true; o.lookX += (k('KeyE') ? 0.6 : 0) - (k('KeyQ') ? 0.6 : 0); } pad(o);
      for (const f of fingers.values()) if (f.role === 'jump') o.jump = true; if ((jumpT -= dt) > 0) o.jump = true; if ((roarT -= dt) > 0) o.roar = true;
      const ch = game.controller?.charge || 0; if (ch !== lastCharge) { bJump.classList.toggle('charging', ch > 0); bJump.style.setProperty('--c', ch.toFixed(3)); if (ch >= 1 || (lastCharge > 0.9 && !ch)) buzz(35); lastCharge = ch; }
      if (!playing || sheetOpen || wonOpen) { o.mx = o.my = o.lookX = o.lookY = o.dragX = o.dragY = o.zoom = 0; o.jump = o.sprint = o.roar = false; }
      if (runLatch && Math.hypot(o.mx, o.my) < 0.1) { idleRun += dt; if (idleRun > 1.2) { runLatch = false; bRun.classList.remove('lit'); } } else idleRun = 0; if (mv.id != null) mv.e.classList.toggle('sprint', o.sprint);
      if (o.zoom && game.camera) set.dist = clamp(game.camera.dist * o.zoom, 1.7, 7.5);
      root.classList.toggle('nohands', lastType === 'mouse' || !playing); if (playing) { t0 += dt; showHint(sheetOpen || wonOpen ? null : game.controller?.hint ?? null, dt); places(dt); watchFps(dt); if (performance.now() - active > 4200 || (fingers.size && [...fingers.values()].every((f) => performance.now() - f.t > 1500))) root.classList.add('quiet'); }
      if (toastT > 0 && (toastT -= dt) <= 0) toast.classList.remove('show'); if ((skyT -= dt) < 0) { skyT = 0.5; sky(); } if ((mapT -= dt) < 0) { mapT = 0.09; drawMap(); }
      if (W !== (root.clientWidth || innerWidth) || H !== (root.clientHeight || innerHeight)) place(); top.style.visibility = playing ? 'visible' : 'hidden';
    },
  };
  let idleRun = 0; syncShards(); if (camera) camera.dist = set.dist; place(); sky(); drawMap(); addEventListener('resize', () => setTimeout(place, 30));
  // the notch and home bar can move after the size has settled: this box is as big as those gaps, so watching it catches that. A turn also lets go of the sticks.
  const gaps = el('div', '', null, root); gaps.style.cssText = 'position:absolute;visibility:hidden;pointer-events:none;width:calc(var(--sal) + var(--sar)*2);height:calc(var(--sat) + var(--sab)*2)'; if (window.ResizeObserver) new ResizeObserver(place).observe(gaps);
  matchMedia('(orientation:portrait)').addEventListener?.('change', letGo); ctx.hud = api; return api;
}
