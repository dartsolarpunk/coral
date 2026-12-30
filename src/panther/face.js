// Coral's face: decides what eyes, lids, mouth and tongue do, on top of the pose the animator (and the bite or carry overlay) has set this frame.
// Runs last, just before the picture is drawn. gaze.js = where she looks, tongue-moves.js = how the tongue moves, eyes.js + tongue.js = what they are made of.
import * as THREE from 'three';
import { createGaze } from './gaze.js';
import { createTongueMoves } from './tongue-moves.js';

const cl = (x, a, b) => Math.min(b, Math.max(a, x)), step = (a, b, x) => { const k = cl((x - a) / (b - a), 0, 1); return k * k * (3 - 2 * k); }, X = new THREE.Vector3(1, 0, 0);
/** Seconds between habits, and how long each takes. */
export const HABIT = { lick: [8, 20], lickTime: 0.82, yawn: [30, 65], firstYawn: 5, yawnTime: 3.1 };

export function createFace(ctx, { bones, group, model, animator }) {
  const gaze = createGaze(ctx, { bones, group, eyes: model.eyes }), tongue = createTongueMoves(ctx, { bones, tongue: model.tongue }), rnd = ctx.rng ? ctx.rng(88) : Math.random, q = new THREE.Quaternion(), rest = {};
  for (const s of 'LR') rest['lip' + s] = bones['lip' + s].position.clone(); const { info } = animator, look = new THREE.Vector3(), state = {}; let lickT = -1, lickD = 1, again = 0, nextLick = 5, yawnT = -1, nextYawn = HABIT.firstYawn, nextSwallow = 6, swallow = 1, strokePh = 0, held = false, T = 0, rested = 0;
  const jawAngle = () => 2 * Math.atan2(bones.jaw.quaternion.x, bones.jaw.quaternion.w), between = ([a, b]) => a + rnd() * (b - a);
  const api = {
    gaze, tongue, get licking() { return lickT >= 0; }, get yawning() { return yawnT >= 0; },
    lick(times = 1) { if (lickT < 0) { lickT = 0; lickD = rnd() < 0.5 ? 1 : -1; again = times - 1; } }, yawn() { if (yawnT < 0) yawnT = 0; },
    /** st = the animator state (controller.state), only for speed and look. */
    update(dt, st = {}) {
      dt = Math.min(dt, 0.06); if (!(dt > 0)) return; T += dt; const m = info.mood || {}, iw = info.idle || {}, sp = info.speed || 0, dry = info.gait !== 'swim' || !(st.depth > 0.1), mouthful = !!ctx.carry?.held || !!ctx.vines?.riding, busy = mouthful || !!ctx.pose?.reaching || info.roaring || (m.groom || 0) > 0.05;
      // ---- habits: lick the nose, yawn, swallow
      if (held && !mouthful) nextLick = Math.min(nextLick, 0.5 + rnd() * 0.5); held = mouthful; nextLick -= dt; nextYawn -= dt; nextSwallow -= dt; rested = (iw.sit || 0) + (iw.lie || 0) > 0.8 && !(m.sleep > 0.3) ? rested + dt : 0;
      if (nextLick < 0) { nextLick = between(HABIT.lick) * (sp > 3 ? 1.6 : 1); if (!busy && dry && yawnT < 0 && !(m.sleep > 0.2) && sp < 5) api.lick(rnd() < 0.35 ? 2 : 1); }
      if (nextYawn < 0 && rested > HABIT.firstYawn && !busy && lickT < 0) { nextYawn = between(HABIT.yawn); api.yawn(); }
      if (nextSwallow < 0) { nextSwallow = 5 + rnd() * 12; swallow = 0; } swallow = Math.min(1, swallow + dt / 0.55); if (busy && !(m.groom > 0.05)) { lickT = -1; again = 0; if (yawnT >= 0 && yawnT < 0.75) yawnT = 0.75; }
      let open = jawAngle(), lick = 0, yw = 0;
      if (lickT >= 0) { lickT += dt / HABIT.lickTime; if (lickT >= 1) { lickT = again-- > 0 ? 0 : -1; lickD = -lickD; } lick = lickT >= 0 ? step(0, 0.16, lickT) * (1 - step(0.80, 1, lickT)) : 0; }
      if (yawnT >= 0) { yawnT += dt / HABIT.yawnTime; if (yawnT >= 1) { yawnT = -1; if (rnd() < 0.6) nextLick = 0.3; } else yw = step(0.02, 0.42, yawnT) * (1 - step(0.70, 0.94, yawnT)); }
      if (lick > 0 || yw > 0) {
        const j = Math.max(open, 0.27 * lick, 0.98 * yw * (1 + 0.012 * Math.sin(T * 38) * yw)); if (j > open) { open = j; bones.jaw.quaternion.setFromAxisAngle(X, open); }
        if (yw > 0) { bones.head.rotateX(-0.30 * yw); bones.neck3.rotateX(-0.10 * yw); for (const s of 'LR') { const k = s === 'L' ? 1 : -1, lp = bones['lip' + s]; lp.position.y = rest['lip' + s].y + 0.013 * yw; lp.position.z = rest['lip' + s].z - 0.007 * yw; bones['ear' + s].rotateY(k * 0.55 * yw); bones['ear' + s].rotateX(-0.45 * yw); } }
      }
      // ---- tongue
      tongue.begin(); const pant = mouthful ? 0 : (m.pant || 0) * (1 - lick) * (1 - yw), g = (m.groom || 0) * (1 - lick), rr = m.roar || 0; if (g > 0.01) strokePh = m.lickPhase ?? (strokePh + dt * 1.7) % 1;
      const calm = Math.max(0, 1 - Math.max(pant, g, rr, lick, yw)); tongue.lie(calm, swallow < 1 ? Math.sin(Math.PI * swallow) : 0); if (mouthful) tongue.hold(1); tongue.pant(pant, info.breath || 0); tongue.stroke(g, strokePh); tongue.roar(rr * (1 - yw), T); if (lickT >= 0) tongue.lick(lickT, lickD); if (yw > 0) tongue.yawn(yw);
      model.meshes.tongue.visible = tongue.update(dt, open) && model.meshes.parts.visible;
      // ---- eyes
      state.st = st; state.speed = sp; state.look = m.look ? look.copy(m.look) : null; state.squint = Math.max(m.squint || 0, 0.35 * lick * (lickT > 0.3 ? 1 : 0)); state.shut = Math.max(m.shut || 0, 0.97 * step(0.35, 0.8, yw)); state.fierce = info.roaring || !!ctx.pose?.striking; state.prey = !!ctx.fight?.prey || (st.crouch || 0) > 0.6; gaze.update(dt, state);
      info.glance = ctx.story?.riding || ctx.story?.filming || gaze.info.kind === 'look' || m.sleep > 0.2 || yw > 0 ? null : gaze.info; // the head follows the eyes when nobody steers (animator.js)
    },
  };
  ctx.events?.on?.('surface', () => { nextLick = Math.min(nextLick, 1.4); }); ctx.events?.on?.('coralHurt', () => gaze.startle()); ctx.events?.on?.('lightning', () => gaze.startle());
  return api;
}
