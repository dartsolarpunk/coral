// When Coral shakes the water out of her coat. She does it like a real cat: once she is out of the water and has a quiet moment, standing or strolling. In a chase, in a fight,
// on a climb or with something in her teeth she waits, and shakes once it is over. Wind and sun dry her meanwhile (fur-sim.js), and a coat that is nearly dry needs no shake.
import { clamp } from '../core/util.js';

export const SHAKE = { wet: 0.3, stroll: 2.3, quiet: 0.9, afterRun: 1.6, afterFight: 5, near: 15, again: 14 }; // least wetness, fastest walk (m/s), seconds of peace first (more after a run or a fight), how near a wild animal that means her keeps her busy (m), pause between two shakes (s)
const MEANS_HER = new Set(['charge', 'stalk', 'bite', 'tail', 'dive', 'warn']);

export function createShakeOff(ctx, { animator, fur }) {
  const P = ctx.player; let soaked = false, own = 0, quiet = 0, out = 0, need = SHAKE.quiet, last = 99, hurt = 0, why = '';
  const stir = (s) => { quiet = 0; need = Math.max(need, s); };
  for (const e of ['attack', 'hit', 'ambush', 'jaws', 'laser', 'coralHurt']) ctx.events.on(e, () => stir(SHAKE.afterFight));
  /** What keeps her from shaking right now, '' = nothing. */
  function busy() {
    if (P.mode !== 'ground') return P.mode; if (P.speed > SHAKE.stroll) { stir(SHAKE.afterRun); return 'running'; }
    if (ctx.carry?.held) return 'carrying'; if (ctx.jaws?.riding || ctx.vines?.riding) return 'holding on'; if ((P.sneak || 0) > 0.25 || ctx.sneak?.active) return 'stalking';
    if (P.hurt > hurt + 0.01) stir(SHAKE.afterFight); hurt = P.hurt || 0;
    for (const a of ctx.wild?.animals || []) if (a.st === 'live' && !a.held && MEANS_HER.has(a.act?.n) && !a.act.o && Math.hypot(a.pos.x - P.pos.x, a.pos.z - P.pos.z) < SHAKE.near) { stir(SHAKE.afterRun); return 'in danger'; }
    return '';
  }
  const api = { /** 0..1 */ get wet() { return fur && fur.level !== 'off' && fur.grown > 0.5 ? fur.wet : own; }, get waiting() { return soaked; }, get why() { return why; }, busy,
    update(dt, aboard) {
      const swims = P.mode === 'swim' || ctx.underwater, w = ctx.env.wind, air = Math.hypot((w?.x || 0) - (P.vel?.x || 0), (w?.z || 0) - (P.vel?.z || 0)); own = clamp(own + dt * (swims ? 1.5 : -dryRate(air, sunOn(ctx) * 0.5) * (0.4 + own))); // for when the fur is switched off
      last += dt; if (swims) { soaked = true; quiet = out = 0; need = SHAKE.quiet; why = 'swimming'; return; } out += dt; const wet = api.wet; if (wet > 0.6 && last > SHAKE.again) soaked = true; // a downpour counts too
      if (!soaked) { why = ''; return; } if (wet < SHAKE.wet && out > 0.5) { soaked = false; why = 'dry'; return; }
      why = aboard ? 'aboard' : busy(); if (why) { quiet = 0; return; } quiet += dt; if (quiet < need) return; soaked = false; last = 0; need = SHAKE.quiet; own *= 0.35; animator.shake(); fur?.shake();
    } };
  return api;
}
/** Wetness lost per second for air passing at `air` m/s and `sun` 0..1 on the hair. About two minutes on a still night, half a minute in sun and a breeze, a quarter of a minute at a run in the sun. */
export const dryRate = (air, sun) => 0.010 + 0.0055 * Math.min(air, 12) + 0.030 * sun;
/** How much sun there is, 0..1. */
export const sunOn = (ctx) => clamp((ctx.env.sunVisible ?? 0) * (1 - (ctx.env.night || 0)));
