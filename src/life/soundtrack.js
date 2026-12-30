// The soundtrack: plays the MP3s listed in assets/music/tracks.json (made by tools/add-tracks.mjs). One <audio> element streams one track at a time,
// so nothing is fetched before it is needed and a five minute song never sits decoded in memory. It runs through the game's own mixer (audio.js `music`),
// because iPhones ignore the volume of an <audio> element.
// createSoundtrack(ctx, {base, saved}) -> {tracks, begin(), toggle(i), play(i), next(), prev(), pause(b), ...}. Emits 'track' whenever something the player shows has changed.
// Without tracks it does nothing and the score composed in audio.js plays on.

/** Which track comes next. Pure, so it can be tested alone. Shuffle deals every ticked track once before any repeats. */
export function createPlaylist(n, { off = [], shuffle = true, random = Math.random } = {}) {
  const out = new Set(off.filter((i) => i >= 0 && i < n)); if (out.size >= n) out.clear();
  let bag = [], past = [], now = -1; const on = () => Array.from({ length: n }, (_, i) => i).filter((i) => !out.has(i));
  const deal = () => { const a = on(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } if (a.length > 1 && a[0] === now) a.push(a.shift()); return a; };
  const L = {
    get now() { return now; }, get shuffle() { return shuffle; }, set shuffle(b) { shuffle = !!b; bag = []; }, get off() { return [...out].sort((a, b) => a - b); }, count: () => n - out.size, has: (i) => !out.has(i),
    /** Tick or untick. The last one left stays ticked: false says it was refused. */
    tick(i, yes) { if (yes) { if (out.delete(i) && shuffle && bag.length) bag.splice(Math.floor(random() * (bag.length + 1)), 0, i); } else { if (out.size >= n - 1) return false; out.add(i); bag = bag.filter((k) => k !== i); } return true; },
    all() { for (const i of [...out]) L.tick(i, true); },
    pick(i) { if (now >= 0 && now !== i) { past.push(now); if (past.length > 50) past.shift(); } now = i; bag = bag.filter((k) => k !== i); return now; },
    next() { if (!n) return -1; if (!shuffle) { const a = on(); return L.pick(a.find((i) => i > now) ?? a[0]); } if (!bag.length) bag = deal(); return L.pick(bag.shift()); },
    prev() { if (past.length) { const i = past.pop(); if (shuffle && now >= 0 && !out.has(now)) bag.unshift(now); return (now = i); } if (!shuffle && n) { const a = on(); now = a.filter((i) => i < now).pop() ?? a[a.length - 1]; } return now; },
  }; return L;
}

// Set by measurement (dev/mix.mjs), not by ear. At the default 60 % a song averages about -33 LUFS and its loud passages about -29: under quiet surf and wind (-30), under
// her steps (walking -25, running -20 at their peaks) and far under calls, splashes and the roar (-8). Behind the title nothing else sounds, so songs are louder there.
const LEVEL = 0.52, TITLE = 2.2, DEFAULT = 0.6;
const TAP = ['pointerup', 'touchend', 'click', 'keydown'];   // the moments a browser accepts as "the player asked for sound"

export async function createSoundtrack(ctx, { base = new URL('../../assets/music/', import.meta.url), saved = {}, listing = null, player = null } = {}) {
  const none = !player && typeof Audio === 'undefined'; let data = listing;
  // the single-file build has no folder beside it, so it keeps the composed score
  if (!data && !none && !document.getElementById('asset:panther.bin')) try { const r = await fetch(new URL('tracks.json', base)); if (r.ok) data = await r.json(); } catch { /* no soundtrack: fine */ }
  const tracks = (none ? [] : data?.tracks || []).map((t, i) => ({ ...t, i, url: new URL(t.file, base).href, art: t.art ? new URL(t.art, base).href : null }));
  const list = createPlaylist(tracks.length, { off: (saved.off || []).map((id) => tracks.findIndex((t) => t.id === id)), shuffle: saved.shuffle !== false });
  const A = () => ctx.audio, st = { on: saved.on !== false, sound: true, volume: saved.volume ?? DEFAULT, begun: false, title: true, held: false, blocked: false, film: false }; let el = null, loaded = -1, bad = 0, wired = false, fresh = false, swap = 0;
  const changed = () => ctx.events.emit('track', api), live = () => !!tracks.length && st.begun && st.on && st.sound && st.volume > 0 && !st.held && !st.film && !document.hidden;
  const level = (sec) => { const t = tracks[list.now], v = live() && !swap && !fresh ? LEVEL * st.volume ** 2 * (t?.gain ?? 1) * (st.title ? TITLE : 1) : 0; if (wired) A().song(v, sec); else if (el) try { el.volume = Math.min(1, v * 0.64); } catch { /* iPhone: fixed */ } };

  /** The score composed in audio.js plays only while there are no tracks, on the same switch and slider. */
  const score = () => { A()?.setMusic?.(!tracks.length && st.on, st.volume / DEFAULT); };

  function element() {
    if (el) return el; el = player || new Audio(); el.preload = 'none'; el.setAttribute?.('playsinline', '');
    el.addEventListener('ended', () => { bad = 0; go(list.next()); }); el.addEventListener('playing', () => { bad = 0; fresh = false; st.blocked = false; level(1.2); changed(); }); el.addEventListener('pause', changed);
    el.addEventListener('error', () => { if (loaded < 0) return; console.warn('soundtrack: could not play', tracks[loaded]?.file); if (++bad >= Math.min(4, tracks.length)) { st.held = true; api.failed = true; changed(); return; } go(list.next()); });
    return el;
  }
  function load(i) { const e = element(); loaded = i; fresh = true; e.src = tracks[i].url; card(tracks[i]); }
  function go(i) { if (i < 0) return; load(i); changed(); run(); }
  /** Start, or carry on. A browser that wants a tap first says no here; the next tap calls again. */
  function run() {
    if (!live()) return; const e = element(), a = A(); if (!wired && a?.unlock?.()) wired = !!a.wire?.(e); if (list.now < 0) load(list.next()); else if (loaded !== list.now) load(list.now);
    level(fresh ? 0.01 : 0.5); const p = e.play?.(); if (p?.then) p.then(() => { if (wired && !a.running) a.wake?.(); if (!live()) sync(); }, (x) => { if (x?.name === 'NotAllowedError') { st.blocked = true; changed(); } });
  }
  /** Bring the element in line with what the switches say. */
  let stopAt = 0; function sync() { clearTimeout(stopAt); if (!tracks.length) return; if (live()) run(); else { level(0.25); if (el && !el.paused) { if (document.hidden) el.pause(); else stopAt = setTimeout(() => { if (!live()) el.pause(); }, 900); } } changed(); }
  /** Fade the present track out, then start another. */
  function jump(i) { if (i < 0) return; st.held = false; api.failed = false; bad = 0; const soft = el && !el.paused && loaded >= 0; clearTimeout(swap); swap = 0; if (!soft || !live()) { if (live()) go(i); else changed(); return; } swap = 1; level(0.1); swap = setTimeout(() => { swap = 0; if (live()) go(list.now); }, 320); changed(); }
  function card(t) { const m = globalThis.navigator?.mediaSession; if (!m || typeof MediaMetadata === 'undefined') return; try { m.metadata = new MediaMetadata({ title: t.title, artist: t.artist || '', album: data.album || 'Coral', artwork: t.art ? [{ src: t.art, sizes: '320x320', type: 'image/jpeg' }] : [] }); m.setActionHandler('nexttrack', () => api.next()); m.setActionHandler('previoustrack', () => api.prev()); m.setActionHandler('play', () => api.pause(false)); m.setActionHandler('pause', () => api.pause(true)); } catch { /* old browser */ } }

  if (tracks.length) {
    for (const t of TAP) addEventListener(t, (e) => { if (e.target?.closest?.('.mbox')) return; /* the player's own buttons decide for themselves */ if (live() && (el?.paused !== false || (wired && !A().running))) { A()?.wake?.(); run(); } }, { capture: true, passive: true });
    document.addEventListener('visibilitychange', sync); ctx.events.on('play', () => { st.title = false; level(2.5); });
    ctx.events.on('sound', (e) => { const b = e.on !== false && (e.volume ?? 1) > 0; if (b !== st.sound) { st.sound = b; sync(); } });
  }
  const api = {
    tracks, list, album: data?.album || 'Coral', by: data?.by || '', cover: data?.cover ? new URL(data.cover, base).href : null, failed: false,
    get playing() { return live() && !!el && !el.paused; }, get blocked() { return st.blocked; }, get on() { return st.on; }, get volume() { return st.volume; }, get now() { return tracks[list.now] || null; }, get element() { return el; },
    /** The title screen is up: play as soon as the browser allows it. */
    begin() { st.begun = true; score(); sync(); }, setOn(b) { st.on = !!b; if (b) st.held = false; score(); sync(); }, setVolume(v) { const was = live(); st.volume = v; score(); if (was !== live()) sync(); else level(0.05); },
    pause(b) { st.held = !!b; api.failed = false; sync(); }, play(i) { st.on = true; list.pick(i); jump(i); }, next() { jump(list.next()); }, prev() { if (el && el.currentTime > 4 && loaded >= 0) { el.currentTime = 0; st.held = false; sync(); } else jump(list.prev()); },
    /** What belongs in the saved settings. Tracks are remembered by id, so adding songs later keeps the choices. */
    get save() { return { on: st.on, volume: st.volume, shuffle: list.shuffle, off: list.off.map((i) => tracks[i].id) }; },
    update() { const f = !!ctx.story?.filming; if (f !== st.film) { st.film = f; sync(); } },   // the closing scene has its own tune
  };
  ctx.soundtrack = api; return api;
}
