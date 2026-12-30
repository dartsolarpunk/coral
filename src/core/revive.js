// A phone or tablet can take the graphics chip away at any moment: the driver restarts, memory runs short, the browser sits in the background too long. three.js sends its meshes and pictures again,
// but everything the game painted ON the chip (ground, leaves, sky light, the small map) comes back empty, and an empty ground is black. So the game starts over by itself and puts her back where she was.
const KEY = 'coral-lost', BACK = 'coral-back', box = () => { try { return sessionStorage; } catch { return null; } }, get = (k) => { try { return JSON.parse(box().getItem(k)); } catch { return null; } }, put = (k, v) => { try { box().setItem(k, JSON.stringify(v)); return true; } catch { return false; } };
/** Losses in the last ten minutes, newest last. */
export const losses = () => (get(KEY) || []).filter((t) => Date.now() - t < 6e5);
/** Lost twice within ten minutes: this start should ask for less memory. */
export const goLight = () => losses().length > 1;
/** Watch the canvas. where() -> what to keep for the next start, or null while there is nothing to keep. reload: for tests. */
export function watchLoss(canvas, { where = () => null, tell = () => {}, stop = () => {}, reload = () => location.reload() } = {}) {
  let gone = false, going = false; const again = () => { if (going || document.hidden) return; going = true; const n = losses().length; if (n > 3 || !n) { tell('The graphics chip keeps running out of memory. Close other apps or tabs, then load the page again.'); return; } reload(); };
  canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); if (gone) return; gone = true; stop(); const w = where(); if (w) put(BACK, w); put(KEY, [...losses(), Date.now()]); tell('Waking the island again'); setTimeout(again, 4000); /* some browsers never hand the chip back to the same page */ });
  canvas.addEventListener('webglcontextrestored', again); document.addEventListener('visibilitychange', () => { if (gone) setTimeout(again, 300); });
}
/** What `where` kept, once. */
export function comeBack() { const b = get(BACK); try { box().removeItem(BACK); } catch { /* private mode */ } return b && Date.now() - b.t < 18e5 ? b : null; }
