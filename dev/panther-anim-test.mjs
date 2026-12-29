// node dev/panther-anim-test.mjs : foot slide, joint limits, pops, timing. No rendering.
import { mockCtx, rig, measure, flatPhysics } from './panther-anim-sim.js';
const row = (n, o) => console.log(n.padEnd(14), JSON.stringify(o));
for (const [n, v, t] of [['stand', 0, 0], ['walk.7', 0.7, 0], ['walk', 1.4, 0], ['walk turn', 1.4, 1], ['trot', 3, 0], ['trot turn', 3, 1.2], ['run5', 5, 0], ['gallop', 7.5, 0], ['gallop turn', 7.5, 1.2], ['sprint', 10, 0], ['pivot', 0, 2.5]]) { const r = rig(mockCtx()); r.st.turn = t; for (let i = 0; i < 90; i++) { r.st.speed = Math.min(v, r.st.speed + 8 / 60); r.step(1 / 60); } row(n, measure(r, 4)); }
{ const r = rig(mockCtx()); let t = 0; row('speed ramp', measure(r, 12, 1 / 60, () => { t += 1 / 60; r.st.speed = 5 - 5 * Math.cos(t * 0.53); r.st.turn = Math.sin(t * 1.3); })); }
{ const r = rig(mockCtx()); for (let i = 0; i < 90; i++) { r.st.speed = Math.min(5, i * 0.12); r.step(1 / 60); } let f = 0; row('jump', measure(r, 3, 1 / 60, () => { f++; if (f === 60) { r.st.mode = 'air'; r.st.vy = 7.8; } })); }
{ const r = rig(mockCtx()); let f = 0; r.st.speed = 1; row('climb', measure(r, 5, 1 / 60, () => { f++; if (f === 30) { r.st.mode = 'climb'; r.st.speed = 0; } r.st.climbV = f > 40 && f < 160 ? 2 : f > 200 ? -2 : 0; })); }
{ const r = rig(mockCtx()); row('idle 60s', measure(r, 60)); }
{ const r = rig(mockCtx()); r.st.speed = 7.5; for (let i = 0; i < 300; i++) r.step(1 / 60); const t0 = performance.now(); for (let i = 0; i < 20000; i++) r.step(1 / 60); console.log('ms/frame gallop', ((performance.now() - t0) / 20000).toFixed(4)); const h0 = process.memoryUsage().heapUsed; for (let i = 0; i < 2000; i++) r.step(1 / 60); console.log('heap growth KB/2000f', ((process.memoryUsage().heapUsed - h0) / 1024).toFixed(0)); }
