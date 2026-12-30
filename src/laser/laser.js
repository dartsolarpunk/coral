// The laser headset: found in the plane, worn on a strap, fired from beside her left eye.   createLaser(ctx) -> { update(dt, input), worn, wear(b), fire, heat }
// 20 s of beam in one go, then 5 s to cool; shorter bursts cool in proportion (a quarter of the time they lasted), so tapping works like a machine gun.
// Who does what: burn.js the cut itself, parts.js loose wood, wood.js trees, stone.js rock and metal, green.js leaves and grass, marks.js burnt ground, beam.js the light, headset.js the thing on her head.
import * as THREE from 'three';
import { clamp } from '../core/util.js';
import { createBurns, KIND } from './burn.js';
import { createParts } from './parts.js';
import { createWood } from './wood.js';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
export const HOLD = 20, COOL = 5, REACH = 60, PULSE = 0.07;
/** Metres of depth per second and beam radius of the cut. Thick wood smokes and takes the edge off the beam, so depth costs time. */
const RATE = [2.2, 0.3, 0.75];

export async function createLaser(ctx) {
  const { physics: ph, player: P } = ctx, burns = createBurns(ctx), parts = createParts(ctx, burns, {}), wood = createWood(ctx, burns, parts), eye = V(), dir = V(), hit = V(), end = V(), t0 = V(), out = { t: 0, point: V(), s: null }, seen = new Set(); let checkT = 0;
  const pass = (s) => s.enabled && s.tag !== 'panther' && !seen.has(s);
  const api = { burns, parts, wood, heat: 0, locked: false, firing: false, worn: false, hit: null,
    /** One moment of beam from o along d. Everything it does to the world starts here. -> length of the beam */
    shine(o, d, dt, power = 1) { seen.clear(); let from = 0; api.hit = null;
      for (let g = 0; g < 7; g++) { t0.copy(o).addScaledVector(d, from); if (!ph.raycast(t0, d, REACH - from, 0.006, pass, out)) return REACH; const t = from + out.t, s = out.s; hit.copy(o).addScaledVector(d, t); if (!s) { api.hit = { s: null, t, k: null }; return t; }
        const k = block(s, hit); if (!k) { api.hit = { s, t, k: null }; return t; } const D = k.first(o, d); if (D < 0) { seen.add(s); if (k.end > 0) for (const q of ph.near(hit.x, hit.z)) if (q !== s && same(q, s) && k.has(t0.copy(o).addScaledVector(d, k.end), 0.02)) seen.add(q); from = Math.max(from + 0.01, k.end > 0 ? k.end : t); continue; }
        const depth = Math.max(0, D - k.skin); if (k.tough && depth > 0.42) { api.hit = { s, t: D, k }; return D; } const r = clamp(k.r * 0.09, 0.008, 0.024); k.eat(o, d, D, (RATE[k.kind] * power * dt) / (1 + 0.6 * depth), r); api.hit = { s, t: D, k }; return D; } return REACH; },
    update(dt) { if (api.test) { const [o, d] = api.test(); api.shine(o, d, dt); } burns.update(dt); parts.update(dt); if ((checkT -= dt) < 0) { checkT = 0.12; for (const k of burns.slots) if (k && k.fresh) { const r = k.kind === KIND.WOOD ? wood.check(k) : null; if (r) api.last = r; } } } };
  const same = (q, s) => q.ref && (q.ref === s.ref || q.ref.tree === s.ref || q.ref === s.ref?.tree) || (q.part && q.part === s.part);
  function block(s, h) { if (s.part) return wood.part(s.part, s, h); const ref = s.ref?.tree || s.ref; if (ref?.plant && s.type === 'capsule') return wood.tree(ref, s, h); return null; }
  void eye; void dir; void end; void P; ctx.laser = api; return api;
}
