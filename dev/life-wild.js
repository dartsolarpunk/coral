// Live wildlife on the gray island. window.cam(x,y,z, tx,ty,tz, fov)
import { bench } from '/src/core/devkit.js'; import { createWildlife } from '/src/life/wildlife.js';
const ctx = await bench(); const t0 = performance.now(); const W = await createWildlife(ctx); console.info('life load', performance.now() - t0); ctx.addUpdate((dt) => W.update(dt)); window.W = W; window.sim = (n) => { const r = ctx.pipeline.render; ctx.pipeline.render = () => {}; ctx.step(n, 1 / 30); ctx.pipeline.render = r; };
window.cam = (x, y, z, tx, ty, tz, f = 40) => { ctx.camera.position.set(x, y, z); ctx.camera.fov = f; ctx.camera.updateProjectionMatrix(); ctx.camera.lookAt(tx, ty, tz); ctx.camera.updateMatrixWorld(); };
window.see = (o, d = 1, h = 0.4, f = 40, a = 0.6) => { const p = o.p; cam(p.x + Math.sin(a) * d, p.y + h, p.z + Math.cos(a) * d, p.x, p.y, p.z, f); };
window.nearest = (list) => list.slice().sort((a, b) => a.p.distanceTo(ctx.player.pos) - b.p.distanceTo(ctx.player.pos))[0];
