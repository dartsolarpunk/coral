// Coral: boot and main loop. Every part lives in its own module; this file only wires them together.
import * as THREE from 'three';
import { createCtx, tick, TIERS } from './core/ctx.js';
import { watchLoss, comeBack, goLight } from './core/revive.js';
import { createHud } from './game/hud.js';
import { createWeather } from './world/weather.js';
import { createTerrain } from './world/terrain.js';
import { createRocks } from './world/rocks.js';
import { createMirror } from './world/mirror.js';
import { createOcean } from './world/ocean.js';
import { createUnderwater } from './world/underwater.js';
import { createReef } from './world/reef.js';
import { createPlants } from './world/plants.js';
import { createSaplings } from './world/saplings.js';
import { createFort } from './world/fort.js';
import { createShards } from './life/shards.js';
import { createWildlife } from './life/wildlife.js';
import { createFoley } from './life/foley.js';
import { createWild } from './wild/wild.js';
import { createAudio } from './life/audio.js';
import { createSoundtrack } from './life/soundtrack.js';
import { createCritters } from './life/critters.js';
import { createStones } from './world/stones.js';
import { createPantherModel } from './panther/model.js';
import { createFur } from './panther/fur.js';
import { createShakeOff } from './panther/shake-off.js';
import { createAnimator } from './panther/animator.js';
import { createFace } from './panther/face.js';
import { createController } from './game/controller.js';
import { createCamera } from './game/camera.js';
import { createProps } from './game/props.js';
import { createPose } from './game/pose.js';
import { createCarry } from './game/carry.js';
import { createCatapult } from './game/catapult.js';
import { createFight } from './game/fight.js';
import { createSneak } from './game/sneak.js';
import { createVines } from './game/vines.js';
import { createJaws } from './game/jaws.js';
import { createGlow } from './game/glow.js';
import { createTreasures } from './life/treasures.js';
import { createStory } from './story/story.js';
import { createLaser } from './laser/laser.js';
import { createMayhem } from './mayhem/mayhem.js';

const q = new URLSearchParams(location.search), manual = q.has('manual');   // manual: tests step the game by hand
const breathe = () => new Promise((r) => setTimeout(r));                      // let the loading screen paint

const savedGraphics = () => { try { return JSON.parse(localStorage.getItem('panther-island-settings') || '{}').gfx; } catch { return null; } };

async function boot() {
  const canvas = document.getElementById('view'), fixed = q.get('tier'), tier = TIERS[fixed] ? fixed : null; // ?tier=low|medium|high|ultra pins it
  const picked = tier || manual ? null : goLight() ? 'low' : { medium: 'medium', high: 'high', ultra: 'high' }[savedGraphics()]; // a player's own pick is there from the first plant on
  const ctx = createCtx(canvas, tier || picked || 'medium'); if (picked === 'high' && !ctx.perf.gpu.touch) ctx.setQuality('ultra'); if (!tier && !picked) { const k = (!manual && ctx.perf.remembered) || ctx.perf.gpu.guess; if (k !== 'medium') ctx.setQuality(k); }
  ctx.asset = async (n) => { const inline = document.getElementById('asset:' + n); if (inline) return Uint8Array.from(atob(inline.textContent.trim()), (c) => c.charCodeAt(0)).buffer; // single-file build
    const r = await fetch(new URL('../assets/' + n, import.meta.url)); if (!r.ok) throw new Error(n + ' did not load'); return r.arrayBuffer(); };
  window.ctx = ctx;
  if (!manual) { const sorry = document.getElementById('sorry'); watchLoss(canvas, { stop: () => (ctx.benching = true), tell: (t) => { sorry.querySelector('p').textContent = t; sorry.querySelector('small').textContent = ''; sorry.hidden = false; }, where: () => (ctx.hud?.playing ? { t: Date.now(), x: ctx.player.pos.x, y: ctx.player.pos.y, z: ctx.player.pos.z, yaw: ctx.cam.yaw, hour: ctx.weather.state.hour } : null) }); }
  const counts = (window.counts = {}); for (const k of ['jump', 'land', 'climbStart', 'climbEnd', 'splash', 'treeShake', 'impact', 'gate', 'perch', 'skid', 'roar']) ctx.events.on(k, () => (counts[k] = (counts[k] || 0) + 1));
  const hud = await createHud(ctx), times = (window.bootTimes = {}); let done = 0; const total = 25;
  const part = async (key, words, make) => { hud.progress(done / total, words); await breathe(); const t = performance.now(), m = await make(); times[key] = Math.round(performance.now() - t); done++; return m; };

  const weather = (ctx.weather = await part('weather', 'Painting the sky', () => createWeather(ctx)));
  const terrain = await part('terrain', 'Raising the island', () => createTerrain(ctx));
  const rocks = await part('rocks', 'Placing boulders', () => createRocks(ctx));
  const mirror = q.has('nomirror') ? null : createMirror(ctx);                   // before everything that reflects; ?nomirror=1 to compare
  const ocean = await part('ocean', 'Filling the ocean', () => createOcean(ctx));
  const deep = await part('deep', 'Diving under', () => createUnderwater(ctx, ocean));
  const reef = await part('reef', 'Growing the reef', () => createReef(ctx));
  const plants = await part('plants', 'Growing the forest', () => createPlants(ctx));
  if (mirror) mirror.cull = (c) => { if (plants.list) plants.list(); else plants.update(1e-6); const l = terrain.lod, r0 = l.r0; l.r0 = r0 * 0.4; l.update(c, Math.max(0, Math.abs(c.position.y - ctx.terrainMaps.heightAt(c.position.x, c.position.z)))); l.r0 = r0; };
  const fort = await part('fort', 'Nailing up the loft', () => createFort(ctx, { trees: plants.trees }));
  const saplings = await part('saplings', 'Planting saplings', () => createSaplings(ctx));
  const shards = await part('shards', 'Cutting the glass', () => createShards(ctx));
  const life = await part('wildlife', 'Waking the birds', () => createWildlife(ctx));
  const model = await part('panther', 'Waking the panther', () => createPantherModel(ctx));
  ctx.scene.add(model.group); ctx.player.group = model.group;
  const animator = await part('motion', 'Stretching', () => createAnimator(ctx, { bones: model.bones, group: model.group }));
  const face = createFace(ctx, { bones: model.bones, group: model.group, model, animator });
  const fur = await part('fur', 'Brushing the coat', () => (q.get('fur') === '0' ? null : createFur(ctx, { ...model, map: model.material.map, hair: model.hair })));
  const props = await part('props', 'Stacking crates', () => createProps(ctx));
  const controller = await part('controller', 'Finding footing', () => createController(ctx, animator));
  const camera = await part('camera', 'Framing the view', () => createCamera(ctx, controller));
  const pose = createPose(ctx, { bones: model.bones, group: model.group }), carry = await createCarry(ctx), fight = await createFight(ctx), sneak = createSneak(ctx), catapult = await createCatapult(ctx), stones = await createStones(ctx), critters = await part('critters', 'Waking the rabbits', () => createCritters(ctx)); createFoley(ctx);
  const wild = await part('wild', 'Calling the wild ones', () => createWild(ctx));
  const vines = await part('vines', 'Hanging the vines', () => createVines(ctx, { trees: plants.trees }));
  const jaws = await part('knobs', 'Breaking off a few branches', () => createJaws(ctx, { trees: plants.trees })), glow = await createGlow(ctx);
  const treasures = await part('treasures', 'Hiding old treasures', () => createTreasures(ctx));
  const audio = await part('audio', 'Tuning the surf', () => createAudio(ctx));
  const soundtrack = await createSoundtrack(ctx, { saved: hud.settings.music || {} });
  Object.assign(ctx, { deep, controller, cam: camera, props, fort, hud, animator, model, face, fur, audio });
  const story = await part('story', 'Keeping a secret', () => createStory(ctx));
  const laser = await part('laser', 'Hiding one more thing', () => createLaser(ctx, { model, animator, rocks }).catch((e) => { console.error('laser', e); return { update() {} }; }));
  const mayhem = await part('mayhem', 'Checking the fuel cans', () => createMayhem(ctx, { model, animator }).catch((e) => { console.error('mayhem', e); return { update() {}, camera() {}, rise() {} }; })); // fire, explosions, limp bodies
  if (q.has('rt')) ctx.fx.rt = +q.get('rt'); if (q.has('vol')) ctx.fx.vol = +q.get('vol'); if (q.has('rt') || q.has('vol')) ctx.fxUser = { ...ctx.fx };

  ctx.events.on('leap', (e) => { const p = weather.particles, P = ctx.player, K = p.KIND; for (let i = 0; i < 16; i++) { const a = i / 16 * 6.283, c = Math.cos(a), s = Math.sin(a); if (e.stage === 2) p.spawn(K.SPARK, P.pos.x + c * 0.3, P.pos.y + 0.3, P.pos.z + s * 0.3, c * 2.4, -1.2, s * 2.4, 0.5, 0.05, 0.01, 0.3, 1.6, 2.4, 1); else if (i < 9) p.spawn(K.PUFF, P.pos.x + c * 0.25, P.pos.y + 0.08, P.pos.z + s * 0.25, c * 1.6, 0.5, s * 1.6, 0.6, 0.12, 0.5, 0.7, 0.62, 0.5, 0.35); } });

  const shakeOff = (ctx.shakeOff = createShakeOff(ctx, { animator, fur }));
  const seen = ctx.camera.quaternion.clone(), seenAt = ctx.camera.position.clone();
  const update = (dt) => {
    tick(ctx, dt); const input = window.botInput || hud.input, P = ctx.player;
    seen.copy(ctx.camera.quaternion); seenAt.copy(ctx.camera.position); plants.update(dt); saplings.update(dt); hud.update(dt); const aboard = story.update(dt, input); // aboard: Coral sits in the plane, or the closing scene runs
    camera.fp.before(dt, input, !!aboard); sneak.before(dt, input, !!aboard); const limp = !aboard && mayhem.down; /* knocked over: nobody steers */ if (!aboard && !limp) { catapult.before(dt, input); controller.update(dt, input); sneak.update(dt); }
    shakeOff.update(dt, !!aboard || limp);
    if (aboard) story.pose(dt, animator); else if (limp) mayhem.pose(dt); else animator.update(dt, controller.state); if (!limp) pose.update(dt); mayhem.rise(dt); camera.fp.head(dt); if (!aboard && !limp) { fight.update(dt, input); carry.update(dt, input); catapult.update(dt, input); } stones.update(dt); critters.update(dt); P.mouthPos = animator.info.mouthPos;
    props.update(dt); fort.update(dt); vines.update(dt); if (!aboard && !limp) jaws.update(dt, input); treasures.update(dt); glow.update(dt, !aboard); if (!story.camera(dt, input)) camera.update(dt, input); mayhem.camera(dt); if (seen.angleTo(ctx.camera.quaternion) > 0.35 || seenAt.distanceToSquared(ctx.camera.position) > 9) { plants.parts.select(0); plants.list(); } /* the view jumped: pick the leaves again, or trees stand bare for a frame */ face.update(dt, controller.state);
    // the skin under a grown coat needs no detail unless the face fills the screen
    model.setLOD(camera.mode === 'play' && camera.arm > (fur?.grown > 0.95 ? 1.9 : 9) ? 1 : 0); model.update(dt); fur?.update(dt); laser.update(dt, input, aboard || limp); mayhem.update(dt);
    weather.update(dt); terrain.update(dt); rocks.update(dt); ocean.update(dt); deep.update(dt); reef.update(dt); shards.update(dt); life.update(dt); wild.update(dt); audio.update(dt);
    soundtrack.update(); ctx.physics.update(dt);
  };
  ctx.sunmaps.coral.add(model.group.getObjectByName('panther-shadow')); ctx.advance = update; ctx.step = (n = 1, dt = 1 / 30) => { for (let i = 0; i < n; i++) update(dt); ctx.pipeline.render(dt); };

  hud.progress(0.95, 'Warming up'); await breathe();
  ctx.renderer.setRenderTarget(ctx.pipeline.rtA);                             // compile for the HDR target; the browser does it off the main thread where it can
  await Promise.race([ctx.renderer.compileAsync(ctx.scene, ctx.camera).catch(() => {}), new Promise((r) => setTimeout(r, 25000))]);
  hud.progress(0.98, 'Almost there'); await breathe();
  ctx.setFx({}); ctx.step(1); await breathe(); ctx.step(1);           // compiles every shader behind the title
  if (!tier && !picked && !manual) await ctx.perf.calibrate(() => ctx.step(1, 1 / 60), () => hud.progress(0.99, 'Finding the best picture')); // draws the real scene a few times and picks the effects this GPU can hold
  hud.ready({ controller, camera, weather, shards, animator, audio, soundtrack, tier }); if (!manual) soundtrack.begin();   // music from the title screen on
  const back = manual ? null : comeBack(); if (back) ctx.events.on('play', () => { controller.teleport(back.x, back.z, back.y, back.yaw); camera.yaw = back.yaw; camera.snap(); weather.setHour(back.hour); }); // the graphics chip was lost while she was out there
  if (q.has('bot')) hud.start(true);
  if (!manual) {
    let last = performance.now();
    const loop = (t) => { requestAnimationFrame(loop); const dt = Math.min(0.05, Math.max(0.001, (t - last) / 1000)); last = t; if (document.hidden || ctx.benching) return; ctx.perf.frame(t); const t0 = performance.now(); update(dt); ctx.pipeline.render(dt); ctx.perf.spent(performance.now() - t0); };
    requestAnimationFrame(loop);
  }
  window.__ready = true;
  if (q.has('bench')) { hud.start(true); setTimeout(() => ctx.perf.bench((dt) => { update(dt); ctx.pipeline.render(dt); }), 600); }
}

boot().catch((e) => {
  console.error('BOOT', e.stack || e); window.__error = String(e.stack || e);
  const gl = document.createElement('canvas').getContext('webgl2'); const box = document.getElementById('sorry'); box.hidden = false;
  box.querySelector('p').textContent = gl ? 'Something stopped the island from loading. Reload the page to try again.' : 'This browser has no WebGL 2, which the game needs. Try the latest Chrome.';
  box.querySelector('small').textContent = String(e.message || e).slice(0, 200);
});
