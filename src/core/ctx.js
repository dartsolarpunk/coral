// The one shared context object handed to every module. Build it with createCtx(); modules never import each other.
import * as THREE from 'three';
import * as layout from '../world/layout.js';
import { Physics } from './physics.js';
import { Touch } from './touch.js';
import { Pipeline, LAYER } from './pipeline.js';
import { weatherize, sunlit } from './shaderlib.js';
import { createSunMaps } from './sunmaps.js';
import { emitter, rng } from './util.js';
import { createPerf } from './perf.js';

/** Three qualities are offered in Settings (Auto, Medium, High); `low` is only for small GPUs, where Auto may need it, and `ultra` is High on a computer. `key` is the name here, `tier` what modules look
 *  their own tables up by. maxPixelRatio and maxPixels: sharpness, whichever is less, so that a tablet is not asked for three times the pixels of a phone. minScale: how far the picture may soften to hold the frame rate.
 *  tex: 1 = full textures, 0.5 = half size. leafShadow: [pixels, metres] of the sharp shadow map for grass and small leaves, farShadow: pixels of the whole-island map (core/sunmaps.js).
 *  rt: ray-traced light 0 off, 1 (1 bounce ray + 1 sun ray per half-res pixel), 2 (2 + 1). vol: marched fog and light 0 off, 1, 2. Both can be forced by the settings (see setFx). */
export const TIERS = {
  low:    { key: 'low',    tier: 'low',    maxPixelRatio: 1.0,  maxPixels: 0.8e6, tex: 0.5, aniso: 1, msaa: 0, shadow: 1024, shadowRange: 26, leafShadow: [0, 4],    farShadow: 512,  ssao: false, bloom: true, rays: false, rt: 0, vol: 0, leaf: 0.45, grass: 0.35, ocean: 96,  terrain: 0.6, far: 0.7,  ssr: 0,  particles: 0.4, minScale: 0.6,  adaptive: true, targetFps: 30 },
  medium: { key: 'medium', tier: 'medium', maxPixelRatio: 1.25, maxPixels: 1.3e6, tex: 0.5, aniso: 2, msaa: 0, shadow: 1536, shadowRange: 32, leafShadow: [1024, 5], farShadow: 1024, ssao: false, bloom: true, rays: true,  rt: 0, vol: 1, leaf: 0.75, grass: 0.55, ocean: 144, terrain: 1.0, far: 0.9,  ssr: 12, particles: 0.7, minScale: 0.7,  adaptive: true, targetFps: 40 },
  high:   { key: 'high',   tier: 'high',   maxPixelRatio: 2.0,  maxPixels: 2.2e6, tex: 1,   aniso: 8, msaa: 4, shadow: 3072, shadowRange: 44, leafShadow: [2048, 9], farShadow: 2048, ssao: true,  bloom: true, rays: true,  rt: 1, vol: 1, leaf: 1.0,  grass: 1.0,  ocean: 200, terrain: 1.4, far: 1.35, ssr: 24, particles: 1.0, minScale: 0.7,  adaptive: true, targetFps: 48 },
};
TIERS.ultra = { ...TIERS.high, key: 'ultra', maxPixels: 4.2e6, shadow: 4096, shadowRange: 50, leafShadow: [3072, 10], rt: 2, vol: 2, targetFps: 55 };

export function createCtx(canvas, tier = 'medium') {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, powerPreference: 'high-performance', stencil: false });
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap; renderer.toneMapping = THREE.NoToneMapping; renderer.setClearColor(0x000000, 1);
  const scene = new THREE.Scene(); const camera = new THREE.PerspectiveCamera(58, 1, 0.1, 1200); camera.position.set(14, 4, 94);
  const v3 = (x, y, z) => new THREE.Vector3(x, y, z);
  const ctx = {
    THREE, renderer, scene, camera, quality: { ...TIERS[tier] }, LAYER, layout, rng, events: emitter(), time: { t: 0, dt: 0, frame: 0 },
    /** Weather state, written by world/weather.js each frame, read by everyone. */
    env: { wind: v3(2, 0, 1), gust: 0.2, temperature: 26, rain: 0, snow: 0, cloud: 0.25, fog: 0.1, storm: 0, wet: 0, snowCover: 0, hour: 9.5, sunDir: v3(0.5, 0.62, 0.35).normalize(), sunColor: new THREE.Color(1, 0.93, 0.8), sunIntensity: 3.4, sunVisible: 1, night: 0, name: 'Clear',
      /** Wind (x,z m/s) at a point, same formula as WIND in shaderlib. */
      windAt(x, z, out) { const U = ctx.uniforms, wx = U.uWind.value.x, wz = U.uWind.value.y, l = Math.hypot(wx, wz) + 1e-4, ph = ((x * wx + z * wz) / l) * 0.09 - U.uTime.value * 0.65, g = 0.55 + 0.27 * Math.sin(ph * 6.2831) + 0.24 * Math.sin(ph * 2.7 + x * 0.05 + 1.7) + U.uGust.value * Math.max(0, Math.sin(ph * 1.9 + 0.6)); out.x = wx * g; out.z = wz * g; return out; } },
    /** Live player state, written by game/controller.js, read by grass, camera, wildlife, audio, animation. */
    player: { pos: v3(layout.SPAWN.x, 0, layout.SPAWN.z), vel: v3(0, 0, 0), yaw: layout.SPAWN.yaw, mode: 'ground', speed: 0, group: null },
  };
  /** Shared uniform objects. Pass the object itself (uTime: ctx.uniforms.uTime), never copy .value. */
  ctx.uniforms = { uTime: { value: 0 }, uWind: { value: new THREE.Vector2(2, 1) }, uGust: { value: 0.2 }, uWet: { value: 0 }, uSnow: { value: 0 }, uRain: { value: 0 }, uTemp: { value: 26 }, uCloudShadow: { value: 0.3 }, uCloudOfs: { value: new THREE.Vector2() }, uNight: { value: 0 }, uSunDir: { value: ctx.env.sunDir }, uSunColor: { value: ctx.env.sunColor }, uPlayer: { value: ctx.player.pos }, uFogColor: { value: new THREE.Color(0.62, 0.75, 0.88) }, uFogDensity: { value: 0.0035 },
    /* written by weather.js for the ray tracer and the fog march: sky light as radiance, sunlight (or moon, or lightning) / pi, mist (density at the ground, height, extra in hollows, everywhere), its drift, shaft strength in clear air */
    uAmbient: { value: new THREE.Color(0.4, 0.5, 0.62) }, uSunRad: { value: new THREE.Color(1.1, 1, 0.85) }, uVol: { value: new THREE.Vector4(0, 2, 0, 0) }, uVolOfs: { value: new THREE.Vector3() }, uShaft: { value: 1.5 },
    /* uTraced: 1 while core/rt.js lights the scene. uAmbDown: what the materials already get from below, as a share of uAmbient (the traced light replaces it) */ uTraced: { value: 0 }, uAmbDown: { value: new THREE.Color(0.4, 0.4, 0.4) } };
  ctx.weatherize = (mat, o) => weatherize(mat, ctx.uniforms, o); /** the grass and far shadows alone, for a sunlit material that is not weatherized */ ctx.sunlit = sunlit;
  ctx.physics = new Physics(ctx); ctx.touch = new Touch(ctx); /* fine contact surfaces: call ctx.touch.addMesh / addBatch for anything solid you draw */ ctx.pipeline = new Pipeline(ctx); ctx.perf = createPerf(ctx); createSunMaps(ctx);
  /** Settings on top of the tier: {rt: null|0|1|2, vol: null|0|1|2}, null = whatever the tier says. */
  const fx = (ctx.fx = { rt: null, vol: null }), own = () => { const T = TIERS[ctx.quality.key]; ctx.quality.rt = fx.rt ?? T.rt; ctx.quality.vol = fx.vol ?? T.vol; };
  ctx.setFx = (o) => { Object.assign(fx, o); own(); ctx.pipeline.resize(); };
  ctx.setQuality = (name) => { Object.assign(ctx.quality, TIERS[name]); own(); ctx.pipeline.scale = 1; ctx.pipeline.resize(); ctx.events.emit('quality', ctx.quality); };
  return ctx;
}
/** Advance shared time/uniforms. Call once per frame before module updates. */
export function tick(ctx, dt) { ctx.pipeline.fit(); const t = ctx.time; t.dt = dt; t.t += dt; t.frame++; const U = ctx.uniforms, e = ctx.env; U.uTime.value = t.t; U.uWind.value.set(e.wind.x, e.wind.z); U.uGust.value = e.gust; U.uWet.value = e.wet; U.uSnow.value = e.snowCover; U.uRain.value = e.rain; U.uTemp.value = e.temperature; U.uNight.value = e.night; }
