// Part G: all animals except the panther. createWildlife(ctx) -> {update(dt), birds, insects, sea}. Also published as ctx.wildlife (audio asks it where birds are).
import { height } from '../world/layout.js';
import { clamp, lerp } from '../core/util.js';
import { createBirds } from './birds.js';
import { createInsects } from './insects.js';
import { createSea } from './sea.js';
import { createReefLife } from './reeflife.js';

const pause = () => new Promise((r) => setTimeout(r));

export async function createWildlife(ctx) {
  // coarse terrain copy for flight decisions: 4 m cells over +-160 m
  const N = 81, C = 4, H0 = (N - 1) * C / 2, grid = new Float32Array(N * N); for (let j = 0; j < N; j++) { for (let i = 0; i < N; i++) grid[j * N + i] = height(i * C - H0, j * C - H0); if (j % 27 === 26) await pause(); }
  const env = { wind: { x: 0, z: 0 }, ground(x, z) { const u = clamp((x + H0) / C, 0, N - 1.001), v = clamp((z + H0) / C, 0, N - 1.001), i = Math.floor(u), j = Math.floor(v), a = u - i, b = v - j, k = j * N + i; return lerp(lerp(grid[k], grid[k + 1], a), lerp(grid[k + N], grid[k + N + 1], a), b); },
    call(b) { if (Math.random() < 0.35) ctx.events.emit('birdCall', { pos: b.p, kind: ['gull', 'parrot', 'wader'][b.kind], alarm: true }); } };
  const birds = createBirds(ctx, env); await pause(); const insects = createInsects(ctx, env); await pause(); const sea = createSea(ctx, env, insects.fx); await pause(); const reef = createReefLife(ctx);
  const P = ctx.player.pos; let frame = 0;
  ctx.events.on('roar', () => birds.scatter(P, 70, 0.7));
  ctx.events.on('land', (e) => { if ((e.strength ?? 0.5) > 0.35) birds.scatter(e.pos || P, 7, 0.3); });
  ctx.events.on('treeShake', (e) => birds.scatter(e.tree || P, 6, 0.4)); ctx.events.on('lightning', (e) => { if ((e.dist ?? 500) < 260) birds.scatter(P, 60, 1.2); });
  ctx.events.on('splash', (e) => { if ((e.strength ?? 0) > 0.4) { insects.fx.splash(e.pos, 0.6, 6); birds.scatter(e.pos, 9, 0.3); } });
  const api = { birds, insects, sea, reef, cpu: 0,
    /** Position of a random bird of a kind ('gull'|'parrot'|'wader') or null. Do not mutate. */
    voice(kind) { const L = kind === 'gull' ? birds.flocks[0].birds : kind === 'parrot' ? birds.flocks[1].birds : birds.waders; return L[Math.floor(Math.random() * L.length)].p; },
    update(dt) { const t0 = performance.now(); dt = Math.min(dt, 0.05); frame++; birds.update(dt, frame); insects.update(dt, frame); sea.update(dt, frame); reef.update(dt, frame); api.cpu = lerp(api.cpu, performance.now() - t0, 0.05); } };
  ctx.wildlife = api; return api;
}
