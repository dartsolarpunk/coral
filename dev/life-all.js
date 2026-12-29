// Life, glass and shards inside the real world modules (whatever exists). ?no=plants,ocean to leave parts out.
import * as THREE from 'three'; import { bench } from '/src/core/devkit.js'; import { createWildlife } from '/src/life/wildlife.js'; import { createShards } from '/src/life/shards.js';
const no = (new URLSearchParams(location.search).get('no') || '').split(','), ctx = await bench({ light: false, gray: false }), T = (window.T = {});
for (const [n, f] of [['Weather', 'weather'], ['Terrain', 'terrain'], ['Rocks', 'rocks'], ['Ocean', 'ocean'], ['Plants', 'plants']]) { if (no.includes(f)) continue; try { const m = await import(`/src/world/${f}.js`); T[f] = await m['create' + n](ctx); if (f === 'weather') { T[f].auto = false; T[f].set('Clear', 0); } ctx.addUpdate((dt) => T[f].update?.(dt)); } catch (e) { console.error(f, e.stack || e); } }
let t = performance.now(); const W = (window.W = await createWildlife(ctx)); const tw = performance.now() - t; t = performance.now(); const S = (window.S = await createShards(ctx)); window.loads = { wildlife: tw, shards: performance.now() - t }; ctx.addUpdate((dt) => { W.update(dt); S.update(dt); });
window.sim = (n, dt = 1 / 30) => { const r = ctx.pipeline.render; ctx.pipeline.render = () => {}; ctx.step(n, dt); ctx.pipeline.render = r; };
window.cam = (x, y, z, tx, ty, tz, f = 50) => { ctx.camera.position.set(x, y, z); ctx.camera.fov = f; ctx.camera.updateProjectionMatrix(); ctx.camera.lookAt(tx, ty, tz); ctx.camera.updateMatrixWorld(); };
window.see = (o, d = 1, h = 0.4, f = 40, a = 0.6) => { const p = o.p || o.pos; cam(p.x + Math.sin(a) * d, p.y + h, p.z + Math.cos(a) * d, p.x, p.y, p.z, f); };
window.G = (x, z) => ctx.layout.height(x, z); window.me = (x, z) => { ctx.player.pos.set(x, Math.max(0, G(x, z)), z); };
