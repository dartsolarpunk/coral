// Keyboard and mouse as a control setup of its own, picked in Settings (touch is the other one). Plugged in or Bluetooth makes no difference to a browser.
// hud.js makes this and hands over what it needs; everything ends up in the same hud.input the thumb stick and the buttons fill. Notes: PLAN-LOG.md, "Keyboard and mouse".
// Looking around, best way first: the browser holds the pointer (computers, Chrome 144+ and Firefox on Android) | it cannot, so moving the mouse looks and
// resting it at the left or right edge keeps turning (iPad, older browsers) | an iPhone passes a mouse on as touches, so hold its button and move.
import { clamp } from '../core/util.js';

const UA = globalThis.navigator?.userAgent || '', IPHONE = /iPhone|iPod/.test(UA), MOBILE = IPHONE || /Android|iPad/.test(UA) || (/Macintosh/.test(UA) && (globalThis.navigator?.maxTouchPoints || 0) > 1);
/** Touch is where everybody starts, unless the device has no touch screen to play on. */
export const firstSetup = () => (MOBILE || globalThis.matchMedia?.('(pointer:coarse)').matches ? 'touch' : 'keys');
/** Some browsers leave `code` empty for a Bluetooth keyboard. */
export function codeOf(e) { if (e.code && e.code !== 'Unidentified') return e.code; const k = e.key || ''; return /^[a-z]$/i.test(k) ? 'Key' + k.toUpperCase() : k === ' ' ? 'Space' : k === 'Shift' ? 'ShiftLeft' : k; }

const kb = (...a) => a.map((k) => `<kbd>${k}</kbd>`).join(' '), or = (...a) => a.map((k) => `<kbd>${k}</kbd>`).join(' or ');
const LIST = [
  [kb('W', 'A', 'S', 'D'), 'Move. Hold W to climb'],
  IPHONE ? [kb('Hold and move'), 'Look, with the mouse button down'] : [kb('Mouse'), 'Look'], [kb('←', '→', '↑', '↓'), 'Look, without a mouse'],
  ...(IPHONE ? [] : [[kb('Wheel'), 'Camera closer or farther']]),
  [kb('N'), 'Through her eyes, and back'],
  [kb('Shift'), 'Hold to sprint'], [kb('Z'), 'Run, Walk or Sneak'], [kb('Space'), 'Jump. Twice to leap far. Up, under water'], [kb('X'), 'Hold to dive'],
  [or('F', IPHONE ? 'Click' : 'Left click'), 'Attack. Ambush while sneaking'], [IPHONE ? kb('G') : or('G', 'Right click'), 'Bite'],
  [IPHONE ? kb('C') : or('C', 'Wheel click'), 'Pick up, set down, grab, launch'], [IPHONE ? kb('T') : or('T', 'Right click'), 'Laser: hold, once she wears it'], [kb('R'), 'Roar'],
  [kb('V', 'B'), 'What the screen offers: fly, get off'], [kb('Shift', 'Space'), 'In the plane: faster, slower'], [kb('H'), 'Show or hide these keys'], [or('Esc', 'Tab'), 'Settings'],
];
export const keyRows = () => LIST.map(([k, t]) => `<li><span>${k}</span><em>${t}</em></li>`).join('');

export const KEYPLAY_CSS = /* css */`
#hud:not(.bykeys) .keys-only,#hud.bykeys .touch-only{display:none!important}
#hud kbd{display:inline-block;min-width:26px;padding:3px 7px;border-radius:7px 7px 7px 3px;text-align:center;font:700 12.5px/1.35 "Avenir Next","Segoe UI",Roboto,"Noto Sans",system-ui,sans-serif;color:#fff;background:linear-gradient(165deg,rgba(0,122,240,.95),rgba(0,58,140,.95));box-shadow:inset 0 1px 0 rgba(190,244,255,.6),0 2px 0 rgba(0,14,52,.55);white-space:nowrap}
#hud .sheet{z-index:5}/* buttons other parts add come later in the page and would lie on top of Settings */#hud .setup{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin:10px 0 8px}#hud .setup button{display:grid;justify-items:center;align-content:center;gap:8px;min-height:104px;padding:12px 8px;border-radius:24px 24px 24px 8px;background:rgba(0,14,50,.55);font-size:15px;font-weight:600;line-height:1.2;color:var(--pale)}#hud .setup svg{width:44px}#hud .setup button.on{background:linear-gradient(120deg,#1fd2ff,#0083ff);color:#fff;box-shadow:inset 0 2px 1px rgba(255,255,255,.55)}
#hud .keyrows{list-style:none;margin:8px 0 4px;padding:0}#hud .keyrows li{display:flex;gap:12px;align-items:center;min-height:36px;padding:3px 0;break-inside:avoid}#hud .keyrows span{flex:none;width:46%;color:var(--pale);font-size:12.5px;line-height:1.9}#hud .keyrows em{font-style:normal;font-size:14px;line-height:1.3;color:#e4f8ff}
#hud .keylist{position:absolute;left:50%;top:50%;width:min(860px,calc(100vw - 24px));max-height:calc(100% - 24px);overflow:hidden;transform:translate(-50%,-48%);padding:14px 22px;border-radius:34px 34px 34px 12px;background:linear-gradient(200deg,rgba(0,74,168,.93),rgba(0,24,74,.95));opacity:0;visibility:hidden;transition:opacity .2s,transform .2s,visibility 0s .2s;pointer-events:none;z-index:4}#hud .keylist.open{opacity:1;visibility:visible;transform:translate(-50%,-50%);transition:opacity .2s,transform .2s}#hud .keylist .keyrows{columns:240px;column-gap:26px;margin:0}#hud .keylist .keyrows span{width:128px}
#hud .prompts{position:absolute;right:calc(18px + var(--sar));bottom:calc(20px + var(--sab));max-width:calc(50vw - 130px);display:none;flex-wrap:wrap-reverse;justify-content:flex-end;gap:8px;pointer-events:none;z-index:2}#hud.bykeys .prompts{display:flex}#hud.won .prompts{display:none}
#hud .prompts div{display:flex;gap:8px;align-items:center;padding:6px 14px 6px 7px;border-radius:18px 18px 18px 7px;background:linear-gradient(100deg,rgba(0,65,150,.8),rgba(0,34,96,.64));font-size:14px;font-weight:600;white-space:nowrap}#hud .prompts div.lit{background:linear-gradient(110deg,#27deff,#0093ff 60%,#0062e0);box-shadow:0 0 0 3px rgba(0,217,255,.28)}
@media (orientation:portrait),(max-width:560px){#hud .prompts{max-width:calc(100vw - 24px);right:calc(12px + var(--sar))}}
@media (max-height:480px){#hud .keylist{padding:8px 16px}#hud .keyrows li{min-height:0;padding:2px 0}#hud .keylist em{font-size:12.5px}#hud .keylist kbd{padding:1px 6px;font-size:11.5px}#hud .keylist .keyrows{columns:225px;column-gap:18px}#hud .prompts div{font-size:13px;padding:4px 11px 4px 5px}}
`;
const sv = (b) => `<svg viewBox="0 0 48 40" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${b}</svg>`;
export const SETUP_ICON = {
  touch: sv('<rect x="5" y="7" width="38" height="26" rx="5"/><circle cx="14.500" cy="24" r="4"/><path d="M31 21.500h.1M37 21.500h.1M34 26.500h.1M34 16.500h.1" stroke-width="4.200"/>'),
  keys: sv('<rect x="2" y="11" width="29" height="19" rx="4"/><path d="M8 17h.1M13.500 17h.1M19 17h.1M24.500 17h.1M10 24.500h13" stroke-width="3.400"/><rect x="35" y="11" width="11" height="19" rx="5.500"/><path d="M40.500 15.500v3.500"/>'),
};

/** h = {root, zone, input, set, extras, press, release, drag, say, wake, nextGait, roar, jump, start, openSheet, closeSheet, keepExploring, state()} ; state() = {playing, ready, sheetOpen, wonOpen} */
export function createKeyPlay(ctx, h) {
  const { root, zone, input, set, extras } = h, keys = new Set(), now = () => performance.now(), canHold = typeof zone.requestPointerLock === 'function' && !IPHONE;
  let locked = false, ever = false, noLock = !canHold, mine = false, freed = false, asked = 0, lostT = -1e9, mouse = false, touchT = -1e9, keyT = -1e9, toldT = -1e9, stray = 0, edge = 0, last = null, grabHeld = false, fired = null, since = 0, shown = '';
  const el = (cls) => { const e = document.createElement('div'); e.className = cls; root.appendChild(e); return e; }, prompts = el('prompts'), list = el('keylist'); list.innerHTML = `<ul class="keyrows">${keyRows()}</ul>`; list.setAttribute('aria-label', 'Keys');
  const on = () => (set.control || first) === 'keys', first = firstSetup(), aboard = () => root.classList.contains('aboard'), showList = (v) => { list.classList.toggle('open', v); if (v) seen = true; }; let seen = false;
  const live = () => { const s = h.state(); return s.playing && !s.sheetOpen && !s.wonOpen && !freed; }, fromTouch = () => now() - touchT < 900; // an iPhone sends made-up mouse events after a tap

  // ---------------------------------------------------------------- holding the pointer
  function lock() { if (!on() || noLock || locked || freed || !mouse || h.state().sheetOpen) return; asked = now(); try { zone.requestPointerLock()?.catch?.(failed); } catch { failed(); } }
  function failed() { asked = 0; if (!ever) noLock = true; } // once it has worked, a refusal only means "not this soon after Esc"
  function unlock() { edge = 0; last = null; if (!locked) return; mine = true; try { document.exitPointerLock(); } catch { /* gone already */ } }
  document.addEventListener('pointerlockerror', failed);
  document.addEventListener('pointerlockchange', () => { const was = locked; locked = document.pointerLockElement === zone; if (locked) { ever = true; asked = 0; if (!live() || !on()) unlock(); } else if (was) { lostT = now(); dropButtons(); if (!mine && on() && live() && document.hasFocus?.() !== false) h.openSheet(); mine = false; } }); // Esc frees the pointer without telling the page, so that is the way into Settings
  const dropButtons = () => { grabHeld = false; if (fired) { h.release(fired); fired = null; } };

  // ---------------------------------------------------------------- mouse
  document.addEventListener('mousemove', (e) => {
    if (fromTouch()) return; mouse = true; if (!on() || !live()) { last = null; edge = 0; return; }
    if (locked) { h.drag(clamp(e.movementX || 0, -240, 240), clamp(e.movementY || 0, -240, 240), 0.42); h.wake(); return; } if (!noLock) return;
    if (e.target?.closest?.('button,a')) { last = null; edge = 0; return; } const w = root.clientWidth || innerWidth, m = Math.max(28, w * 0.07), x = e.clientX; if (last) h.drag(x - last.x, e.clientY - last.y, 0.62); last = { x, y: e.clientY }; edge = x < m ? x / m - 1 : x > w - m ? 1 - (w - x) / m : 0; h.wake();
  });
  document.documentElement.addEventListener('mouseleave', () => { last = null; edge = 0; });
  root.addEventListener('mousedown', (e) => {
    if (!on() || fromTouch() || !live() || (!locked && e.target.closest?.('button,a,input,.sheet'))) return; e.preventDefault(); mouse = true; h.wake(); document.activeElement?.blur?.(); if (list.classList.contains('open')) showList(false);
    if (!locked && !noLock) return lock(); if (aboard()) return;
    if (e.button === 0) input.pawTaps++; else if (e.button === 1) { input.grabTaps++; grabHeld = true; } else if (e.button === 2) { const x = extras.get('laser'); if (x?.shown) { fired = x; h.press(x); } else input.biteTaps++; }
  });
  addEventListener('mouseup', (e) => { if (e.button === 1) grabHeld = false; if (e.button === 2 && fired) { h.release(fired); fired = null; } });

  // ---------------------------------------------------------------- keyboard
  const typing = (e) => e.target?.matches?.('input,button,a') && !/^(Key|Arrow)/.test(codeOf(e)), PLAY = /^(Key[WASDQEXCRZFGTVBH]|Arrow(Left|Right|Up|Down)|Space|Shift(Left|Right)?)$/;
  addEventListener('keydown', (e) => {
    const c = codeOf(e), s = h.state(); if (c === 'Escape') { if (freed || now() - lostT < 350) return; if (list.classList.contains('open')) showList(false); else if (s.sheetOpen) h.closeSheet(); else if (s.playing && !locked) h.openSheet(); return; }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (!on()) { if (live() && PLAY.test(c) && !typing(e) && now() - toldT > 20000) { toldT = now(); h.say('Keyboard found', 'Pick Keyboard and mouse in Settings to play with it'); } return; }
    keyT = now(); stray = 0; if (c === 'Enter' && !e.repeat && !typing(e)) { if (!s.playing && s.ready) { e.preventDefault(); return h.start(); } if (s.wonOpen) { e.preventDefault(); return h.keepExploring(); } }
    if (!live() || typing(e)) return; if (c === 'Tab') { e.preventDefault(); return h.openSheet(); } if (c === 'KeyH') { e.preventDefault(); if (!e.repeat) showList(!list.classList.contains('open')); return; }
    if (c === 'KeyN') { e.preventDefault(); if (!e.repeat) h.view?.(); return; }
    for (const x of extras.values()) if (x.key === c && x.shown) { e.preventDefault(); h.wake(); if (!e.repeat) h.press(x); return; }
    if (!PLAY.test(c)) return; e.preventDefault(); if (e.repeat) return; keys.add(c); h.wake(); if (aboard() && /Key[FGC]/.test(c)) return; if (c === 'Space') h.jump(aboard()); if (c === 'KeyR') h.roar(); if (c === 'KeyZ') h.nextGait(); if (c === 'KeyF') input.pawTaps++; if (c === 'KeyG') input.biteTaps++; if (c === 'KeyC') input.grabTaps++;
  });
  addEventListener('keyup', (e) => { const c = codeOf(e); keys.delete(c); for (const x of extras.values()) if (x.key === c && x !== fired) h.release(x); });

  // ---------------------------------------------------------------- what the hidden buttons would have said, as small prompts with their key
  const word = (s) => root.querySelector(`.act.${s} span`)?.textContent || '', isLit = (s) => !!root.querySelector(`.act.${s}.lit`), cap = (c) => c.replace(/^Key/, '');
  function prompt() {
    const a = [], add = (k, t, lit = false) => a.push([k, t, lit]); if (!live()) return a; if (mouse && !locked && !noLock) add('Click', 'Look with the mouse', true);
    if (aboard()) { add('Shift', 'Faster'); add('Space', 'Slower'); } else {
      const g = word('grab'), p = word('paw'); if (isLit('grab') || g === 'Let go' || g === 'Set down') add('C', g, isLit('grab')); if (p === 'Ambush') add('F', p, isLit('paw')); if (isLit('bite')) add('G', 'Bite'); if (root.classList.contains('under')) add('Space', 'Up'); if (root.classList.contains('wet')) add('X', 'Dive');
      for (const x of extras.values()) if (x.shown && x.key) add(cap(x.key), x.b.querySelector('span').textContent, x.held); const r = word('run'); if (r && r !== 'Run') add('Z', r); }
    if (!seen && since < 45) add('H', 'All keys'); return a;
  }

  const api = {
    get on() { return on(); }, get holds() { return !noLock; }, get locked() { return locked; }, keys, lock, unlock, showList,
    /** A new pick in Settings. */
    pick(v) { set.control = v; api.letGo(); noLock = !canHold; since = 0; seen = false; showList(false); api.paint(); },
    paint() { root.classList.toggle('bykeys', on()); },
    /** The ending, the win screen: hands the pointer back while something on screen waits for a click. */
    free(v) { freed = !!v; if (freed) { api.letGo(); unlock(); } },
    note: () => (!on() ? 'A thumb stick and buttons on the screen. Drag anywhere else to look.' : IPHONE ? 'Connect them in the iPhone\'s own Settings first. A mouse also needs AssistiveTouch there. Hold its button and move to look, click to attack.' : !noLock ? 'Plugged in or Bluetooth. Click the game once and the mouse looks around. Esc or Tab brings you back here.' : 'Plugged in or Bluetooth. Move the mouse to look, and rest it at the left or right edge to keep turning.'),
    /** A finger (or an iPhone's mouse) on the view while the keys are picked: a quick tap attacks. Fingers without any key pressed get told the way back. */
    touched(tap) { touchT = now(); if (!tap) return; if (list.classList.contains('open')) return showList(false); if (live() && !aboard()) input.pawTaps++; if (now() - keyT > 15000 && ++stray >= 3 && now() - toldT > 20000) { stray = 0; toldT = now(); h.say('Keyboard and mouse is picked', 'Tap the gear to go back to touch'); } },
    letGo() { keys.clear(); edge = 0; last = null; dropButtons(); },
    fill(o) {
      if (!on()) return; const k = (c) => (keys.has(c) ? 1 : 0), x = k('KeyD') - k('KeyA'), y = k('KeyW') - k('KeyS'), l = Math.hypot(x, y) || 1; o.mx += x / l; o.my += y / l; if (k('ShiftLeft') || k('ShiftRight')) o.sprint = true; if (k('Space')) o.jump = true; if (k('KeyX')) o.dive = true; if (k('KeyC') || grabHeld) o.grab = true;
      o.lookX += (clamp(k('KeyE') + k('ArrowRight') - k('KeyQ') - k('ArrowLeft'), -1, 1) * 0.6 + edge * 0.7) * set.sens; o.lookY += (k('ArrowDown') - k('ArrowUp')) * 0.45 * set.sens * (set.invert ? -1 : 1);
    },
    update(dt) { if (asked && !locked && now() - asked > 1200) failed(); if (!on()) return; if (live()) since += dt; const a = prompt(), key = a.join('|'); if (key === shown) return; shown = key; prompts.innerHTML = a.map(([k, t, lit]) => `<div${lit ? ' class="lit"' : ''}><kbd>${k}</kbd>${t}</div>`).join(''); },
  };
  api.paint(); return api;
}
