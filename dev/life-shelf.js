// Birds posed on a line for close inspection.
import { bench } from '/src/core/devkit.js'; import * as THREE from 'three'; import { createBirds } from '/src/life/birds.js';
const ctx = await bench({ grayProps: false }); const env = { wind: { x: 0, z: 0 }, ground: () => 0 }; const B = createBirds(ctx, env), T = B.flocks[0].birds, M = B.flocks[1].birds;
const poses = [ // phase, amp, fold, dih, pitch, bank, leg, spread, yaw
  [0, 0, 0, 0.18, 0, 0, 0, 0.1, 0], [1.57, 0.75, 0, 0.12, 0.1, 0, 0, 0.1, 0], [-1.57, 0.75, 0, 0.12, 0.1, 0, 0, 0.1, 0], [0.3, 0.8, 0, 0.2, 0.7, 0, 1, 1, 0], [0, 0, 1, 0.1, 0.32, 0, 1, 0, 0] ];
window.shelf = (yaw = 0, y = 4) => { for (const L of [T, M, B.waders]) for (const b of L) b.p.y = -50; [T, M, B.waders].forEach((L, k) => poses.forEach((q, i) => { const b = L[i]; if (!b) return; b.p.set((i - 2) * 1.5, y - k * 0.9, 84); [b.ph, b.amp, b.fold, b.dih, b.pitch, b.bank, b.leg, b.spread] = q; b.head = q[2] ? -0.32 : 0; b.st = 9; b.yaw = yaw + q[8]; if (k === 1) b.vr = [1, 2, 3, 1, 2][i]; b.sc = k === 2 ? 1 : 1.2; })); B.draw(); };
shelf(); window.B = B; window.cam = (x, y, z, tx, ty, tz, f = 40) => { ctx.camera.position.set(x, y, z); ctx.camera.fov = f; ctx.camera.updateProjectionMatrix(); ctx.camera.lookAt(tx, ty, tz); };
