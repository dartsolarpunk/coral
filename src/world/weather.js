// Weather director: time of day, sun and moon light, sky, image based light, weather presets, wind, temperature, wetness, lightning.
// Writes ctx.env / ctx.uniforms every frame. API: { update(dt), set(name, seconds=8), setHour(h, seconds=0), names, auto, state }
import * as THREE from 'three';
import { clamp, lerp, smoothstep, damp, rng } from '../core/util.js';
import { height } from './layout.js';
import { createSky, skyRadiance, sunTransmit } from './sky.js';
import { createParticles } from './particles.js';
import { compareShadow } from '../core/sunmaps.js';

// cov/dens/cir: clouds. fog: haze per metre. sun: how much direct sun gets through. shadow: drifting cloud shadows. mie: hazy glow in the air. t: °C offset.
export const PRESETS = {
  Clear:       { wind: 2.8, gust: 0.25, cov: 0.36, dens: 0.95, cir: 0.38, towers: 0.2, fog: 0.0013, rain: 0, snow: 0, storm: 0, sun: 1, shadow: 0.25, mie: 1, t: 0, over: 0, sat: 1.12 },
  Breezy:      { wind: 8.5, gust: 0.8, cov: 0.47, dens: 1, cir: 0.8, towers: 0.3, fog: 0.0012, rain: 0, snow: 0, storm: 0, sun: 1, shadow: 0.5, mie: 0.9, t: -1, over: 0, sat: 1.12 },
  Cloudy:      { wind: 5, gust: 0.4, cov: 0.76, dens: 1.2, cir: 0.5, towers: 0.6, fog: 0.0021, rain: 0, snow: 0, storm: 0, sun: 0.55, shadow: 0.8, mie: 1.3, t: -3, over: 0.35, sat: 1.05 },
  Rain:        { wind: 6.5, gust: 0.55, cov: 0.94, dens: 1.5, cir: 0.2, towers: 0.7, fog: 0.0052, rain: 0.65, snow: 0, storm: 0, sun: 0.12, shadow: 0.2, mie: 1.6, t: -5, over: 0.8, sat: 1.0 },
  Storm:       { wind: 13.5, gust: 1, cov: 1, dens: 2.3, cir: 0, towers: 1, fog: 0.0072, rain: 1, snow: 0, storm: 1, sun: 0.03, shadow: 0, mie: 1.8, t: -7, over: 1, sat: 0.96 },
  Mist:        { wind: 0.9, gust: 0.05, cov: 0.5, dens: 0.8, cir: 0.6, towers: 0, fog: 0.018, rain: 0, snow: 0, storm: 0, sun: 0.5, shadow: 0, mie: 3, t: -5, over: 0.25, sat: 1.02 },
  Heat:        { wind: 0.7, gust: 0.05, cov: 0.22, dens: 0.7, cir: 0.3, towers: 0.1, fog: 0.0024, rain: 0, snow: 0, storm: 0, sun: 1.06, shadow: 0.05, mie: 2.4, t: 10, over: 0, sat: 1.08 },
  'Cold snap': { wind: 3.2, gust: 0.35, cov: 0.88, dens: 1.0, cir: 0.4, towers: 0.2, fog: 0.0062, rain: 0, snow: 0.85, storm: 0, sun: 0.3, shadow: 0.2, mie: 1.4, t: -31, over: 0.7, sat: 0.98 },
};
const NEXT = { Clear: ['Breezy', 'Cloudy', 'Cloudy', 'Heat', 'Mist'], Breezy: ['Clear', 'Cloudy', 'Cloudy', 'Cloudy'], Cloudy: ['Rain', 'Rain', 'Rain', 'Breezy', 'Clear', 'Cold snap'], Rain: ['Storm', 'Storm', 'Cloudy', 'Clear'], Storm: ['Rain', 'Cloudy', 'Clear'], Mist: ['Clear', 'Cloudy'], Heat: ['Clear', 'Cloudy', 'Storm'], 'Cold snap': ['Cloudy', 'Clear', 'Mist'] };
const KEYS = Object.keys(PRESETS.Clear);
const lum = (c) => c.r * 0.2126 + c.g * 0.7152 + c.b * 0.0722;

export async function createWeather(ctx) {
  const { env, uniforms: U, scene, camera, player } = ctx, R = rng(77), V3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z), C = (x = 0, y = x, z = x) => new THREE.Color(x, y, z);
  U.uSunColor.value = C(1); U.uCloudOfs ||= { value: new THREE.Vector2() };
  const sky = createSky(ctx); await new Promise((f) => setTimeout(f));
  const sun = new THREE.DirectionalLight(0xffffff, 3.4), hemi = new THREE.HemisphereLight(0xa8ccff, 0x6b6a52, 0.4); sun.layers.enableAll(); hemi.layers.enableAll(); sun.castShadow = true; scene.add(sun, sun.target, hemi);
  const S = { ...PRESETS.Clear, name: 'Clear', hour: 9.5, rainMem: 0, bow: 0, heat: 0, flash: 0, sunVis: 1, day: 1 }; // live, blended state
  const quality = () => { const q = ctx.quality, c = sun.shadow.camera, r = q.shadowRange; sky.setQuality(q.tier); if (sun.shadow.mapSize.x !== q.shadow) { sun.shadow.mapSize.setScalar(q.shadow); compareShadow(ctx.renderer, sun); } Object.assign(c, { left: -r, right: r, top: r, bottom: -r, near: 1, far: 240 }); c.updateProjectionMatrix(); const tx = (2 * r) / q.shadow; sun.shadow.normalBias = tx * 0.4; sun.shadow.bias = -0.00006; sun.shadow.radius = 1.1; };
  quality(); const particles = await createParticles(ctx, sky); await new Promise((f) => setTimeout(f));

  // ---- transitions
  const from = {}, to = {}; let k = 1, dur = 8, hold = 85, hourFrom = 0, hourTo = 0, hk = 1, hdur = 1, force = true, before = '';
  const api = {
    names: Object.keys(PRESETS), /** weather drifts by itself */ auto: true, /** time of day runs (one day = 16 min) */ clock: true, /** speed of the day: 1 = 16 min, 2 = 8 min, 0.5 = 32 min */ pace: 1, state: S, sky, sun, hemi, particles,
    /** Blend to a preset in `seconds` (0 = now, wetness and snow included). Does not touch `auto`. */
    set(name, seconds = 8) {
      const P = PRESETS[name]; if (!P) return; for (const i of KEYS) { from[i] = S[i]; to[i] = P[i]; } S.name = env.name = name; hold = 60 + R() * 60; k = 0; dur = Math.max(seconds, 1e-3);
      if (!seconds) { for (const i of KEYS) S[i] = P[i]; k = 1; force = true; env.wet = clamp(P.rain * 1.6); env.temperature = temp(); env.snowCover = P.snow ? 0.8 : 0; S.speed = 1; }
    },
    /** Move the clock. seconds > 0 sweeps there like a time lapse. */
    setHour(h, seconds = 0) { h = ((h % 24) + 24) % 24; if (!seconds) { S.hour = h; hk = 1; force = true; env.temperature = temp(); return; } hourFrom = S.hour; hourTo = h; if (h - S.hour > 12) hourTo -= 24; else if (S.hour - h > 12) hourTo += 24;  hk = 0; hdur = seconds; },
    update,
  };
  ctx.events.on('quality', () => { quality(); particles.setQuality(); force = true; });
  ctx.events.on('setWeather', (e) => { if (e.name === 'Auto') { api.auto = api.clock = true; hold = 8; return; } api.auto = false; api.set(e.name, e.seconds ?? 8); });
  ctx.events.on('dayLength', (e) => { api.clock = e.minutes > 0; if (e.minutes) api.pace = 16 / e.minutes; });
  ctx.events.on('setHour', (e) => { api.clock = false; api.setHour(e.hour, e.seconds ?? 2.5); });
  const temp = () => 25.5 + 4.2 * Math.sin(((S.hour - 8.8) / 24) * 6.2832) + S.t - Math.max(player.pos.y, 0) * 0.04 - env.wet * 1.5;

  // ---- sun, moon, light
  const sunD = V3(), moonD = V3(), lightD = V3(0, 1, 0), T = C(), Tc = C(), hor = C(), side = C(), zen = C(), grey = C(), nightH = C(), nightZ = C(), tmpC = C(), fog = C(), moonC = C(0.56, 0.72, 1); let lastSunY = 9, lastAz = 9, lastMie = 0;
  const arc = (out, a, tilt) => out.set(Math.cos(a), Math.sin(a) * Math.cos(tilt), Math.sin(a) * Math.sin(tilt));
  function light(dt) {
    const h = S.hour; arc(sunD, ((h - 5.75) / 12.85) * Math.PI, 0.56); const hn = h < 12 ? h + 24 : h; arc(moonD, ((hn - 17.4) / 12.6) * Math.PI, 0.95);
    const y = sunD.y, u = sky.u, p = sky.p, over = S.over, gain = u.uSkyGain.value;
    // sky colours on the CPU (only when the sun moved): horizon ring, toward the sun, overhead
    if (Math.abs(y - lastSunY) + Math.abs(sunD.x - lastAz) > 0.0025 || Math.abs(S.mie - lastMie) > 0.03) { lastSunY = y; lastAz = sunD.x; lastMie = S.mie; hor.setRGB(0, 0, 0); side.copy(hor); zen.copy(hor);
      const az = Math.atan2(sunD.z, sunD.x); for (let i = 0; i < 6; i++) { const a = az + 0.5 + (i / 6) * 6.2832; skyRadiance(Math.cos(a) * 0.997, 0.07, Math.sin(a) * 0.997, sunD, S.mie, gain / 6, hor); }
      skyRadiance(Math.cos(az) * 0.997, 0.07, Math.sin(az) * 0.997, sunD, S.mie, gain, side); skyRadiance(0, 1, 0, sunD, S.mie, gain * 0.5, zen); skyRadiance(Math.cos(az + 2) * 0.7, 0.71, Math.sin(az + 2) * 0.7, sunD, S.mie, gain * 0.5, zen);
      sunTransmit(0.01, y, S.mie, T); { const tl = smoothstep(0.24, 0.05, y); T.g *= 1 - 0.18 * tl; T.b *= 1 - 0.25 * tl; } sunTransmit(2.2, y + 0.022, Math.min(S.mie, 1.6), Tc); const tl = smoothstep(0.24, 0.05, y); Tc.g *= 1 - 0.38 * tl; Tc.b *= 1 - 0.24 * tl; }
    const night = smoothstep(0.03, -0.17, y), kS = smoothstep(-0.03, 0.05, y), glow = smoothstep(-0.11, -0.02, y), useSun = y > -0.11, kM = smoothstep(-0.11, -0.2, y) * smoothstep(0, 0.14, moonD.y); S.day = 1 - night;
    env.night = night; env.hour = h; env.sunDir.copy(useSun ? sunD : moonD); const vis = clamp(S.sun); S.sunVis = env.sunVisible = useSun ? vis * glow : vis * 0.9 * kM;
    if (useSun) { const m = Math.max(T.r, T.g, T.b, 1e-5); env.sunColor.copy(T).multiplyScalar(1 / m); env.sunColor.g = Math.max(env.sunColor.g, 0.5); env.sunColor.b = Math.max(env.sunColor.b, 0.27); env.sunIntensity = 4.15 * Math.pow(clamp(lum(T) / 0.86), 0.42) * kS * S.sun; }
    else { env.sunColor.copy(moonC); env.sunIntensity = 0.92 * kM * lerp(0.25, 1, vis); }
    // colours of the air
    const tk = smoothstep(0.05, 0.45, y) * (1 - 0.7 * clamp(S.fog / 0.018)); const tl = smoothstep(0.24, 0.07, y); u.uVault.value.set(1 - 0.3 * tk + 0.1 * tl, 1 - 0.04 * tk - 0.12 * tl, 1 + 0.1 * tk + 0.04 * tl); u.uTint.value.set(1 - 0.2 * tk + 0.14 * tl, 1 - 0.05 * tk - 0.27 * tl, 1 + 0.06 * tk - 0.34 * tl);
    const dayL = lum(hor); grey.setRGB(0.80, 0.9, 1.0).multiplyScalar(lerp(dayL, lum(zen) + dayL * 0.35, 0.35) * lerp(0.8, 0.46, smoothstep(0.9, 2.3, S.dens)));
    nightZ.setRGB(0.0036, 0.0085, 0.024).multiplyScalar(night * lerp(1, 0.75, over)); nightH.setRGB(0.009, 0.0205, 0.046).multiplyScalar(night * lerp(1, 0.8, over));
    const dusk = smoothstep(0.10, -0.03, y) * smoothstep(-0.34, -0.09, y) * lerp(1, 0.4, over); nightZ.add(tmpC.setRGB(0.036, 0.046, 0.115).multiplyScalar(dusk)); nightH.add(tmpC.setRGB(0.17, 0.092, 0.115).multiplyScalar(dusk)); // light that single scattering misses: pink belt, blue vault
    fog.copy(hor); fog.r *= u.uTint.value.x; fog.g *= u.uTint.value.y; fog.b *= u.uTint.value.z; fog.lerp(grey, over * 0.92).add(nightH); fog.multiplyScalar(lerp(1, 0.97, S.storm)); fogClean.copy(fog); if (S.flash) fog.add(tmpC.setRGB(0.26, 0.3, 0.42).multiplyScalar(S.flash)); U.uFogColor.value.copy(fog); U.uFogDensity.value = S.fog * (1 + 0.5 * morning(h) * (S.name === 'Mist' ? 0.4 : 1)); env.fog = clamp(S.fog / 0.018);
    // uSunColor drives the glow in haze(): near the horizon it is what the sky really does around the sun
    const low = smoothstep(0.42, 0.1, y); tmpC.copy(env.sunColor).multiplyScalar(env.sunIntensity / 3.6); const sc = U.uSunColor.value; sc.copy(tmpC); if (useSun) { const w = (glow * vis * (1 - over * 0.6)) / 0.35; tmpC.setRGB(Math.min(Math.max(side.r - hor.r, 0) * w, 0.85), Math.min(Math.max(side.g - hor.g, 0) * w, 0.62), Math.min(Math.max(side.b - hor.b, 0) * w, 0.5)); sc.lerp(tmpC, low); } else sc.multiplyScalar(0.8);
    // sky + clouds
    u.uSunD.value.copy(sunD); u.uMoonD.value.copy(moonD); u.uNight.value = smoothstep(0.35, 1, night); u.uMoon.value = smoothstep(0.2, 1, night) * smoothstep(-0.03, 0.05, moonD.y); u.uGrey.value.copy(grey); u.uOver.value = over; u.uNightZ.value.copy(nightZ); u.uNightH.value.copy(nightH);
    u.uSunDisc.value.copy(T).multiplyScalar(58 / Math.max(T.r, 0.12)).multiplyScalar(smoothstep(0.08, 0.55, vis));
    p.cov = S.cov; p.dens = S.dens; p.cirrus = S.cir; p.towers = S.towers; p.mie = S.mie; p.light.copy(useSun ? sunD : moonD); if (useSun) p.light.y = Math.max(p.light.y, 0.03), p.light.normalize();
    if (useSun) p.sunC.copy(Tc).lerp(tmpC.setScalar(lum(Tc)), over * 0.75).multiplyScalar(1.22 * smoothstep(-0.105, -0.02, y) * lerp(1, 0.8, over)); else p.sunC.copy(moonC).multiplyScalar(0.1 * kM);
    p.ambT.copy(zen).multiplyScalar(0.85).add(tmpC.copy(hor).multiplyScalar(0.36)).lerp(tmpC.copy(grey).multiplyScalar(1.25), over * 0.7).add(tmpC.copy(nightH).multiplyScalar(0.8)).add(tmpC.copy(nightZ).multiplyScalar(0.5)); p.ambB.copy(hor).multiplyScalar(0.3).add(tmpC.copy(zen).multiplyScalar(0.35)).lerp(tmpC.copy(grey).multiplyScalar(0.8), over * 0.8).add(tmpC.copy(nightH).multiplyScalar(0.5 + dusk * 0.25)).add(tmpC.copy(nightZ).multiplyScalar(0.3));
    const a = ((h - 20) / 24) * 6.2832; starM.makeRotationAxis(starAx, a); u.uStarM.value.setFromMatrix4(starM);
    // fill light: small hemisphere on top of the image based light
    u.uGround.value.setRGB(0.10, 0.135, 0.13).multiplyScalar((env.sunIntensity * Math.max(env.sunDir.y, 0.05)) / 3.14 + lum(fog) * 0.8).add(tmpC.setRGB(0.004, 0.008, 0.016).multiplyScalar(night));
    hemi.color.copy(zen).multiplyScalar(0.55).add(tmpC.copy(fog).multiplyScalar(0.55)).add(tmpC.setRGB(0.15, 0.25, 0.46).multiplyScalar(night)); hemi.groundColor.setRGB(0.34, 0.3, 0.2).multiplyScalar(lum(fog) + 0.05 * night); hemi.intensity = lerp(0.47, 1, night) + over * 0.35 + S.storm * 0.75 + over * night * 0.5 + dusk * 0.9; scene.environmentIntensity = lerp(0.72 + 0.08 * over, 1.9, night) + dusk * 0.5;
  }
  /** Light and mist for core/rt.js and core/vol.js. Called after shadow(), so a lightning flash is in it. */
  const volOfs = U.uVolOfs.value;
  function air(dt) {
    const n = env.night, y = sunD.y, eI = scene.environmentIntensity, low = smoothstep(0.45, 0.08, Math.abs(y)) * smoothstep(-0.12, 0.0, y); const A = U.uAmbient.value; A.copy(zen).multiplyScalar(0.55).add(tmpC.copy(fogClean).multiplyScalar(0.45)).multiplyScalar(eI).add(tmpC.copy(hemi.color).multiplyScalar(hemi.intensity * 0.27)); A.r = Math.max(A.r, 0.004); A.g = Math.max(A.g, 0.005); A.b = Math.max(A.b, 0.007);
    { const g = sky.u.uGround.value, h = hemi.groundColor, k = hemi.intensity * 0.27, D = U.uAmbDown.value; D.setRGB(clamp((g.r * eI + h.r * k) / A.r, 0.12, 1.2), clamp((g.g * eI + h.g * k) / A.g, 0.12, 1.2), clamp((g.b * eI + h.b * k) / A.b, 0.12, 1.2)); }
    U.uSunRad.value.copy(sun.color).multiplyScalar(sun.intensity / Math.PI);
    const calm = clamp(1 - env.wind.length() / 9), dawn = smoothstep(4.4, 5.9, S.hour) * smoothstep(8.8, 7.0, S.hour), dusk = smoothstep(17.2, 18.6, S.hour) * smoothstep(21.5, 19.6, S.hour), dry = S.t > 5 ? 0.3 : 1; const m = clamp((S.fog - 0.008) / 0.01) * clamp(1 - S.rain * 1.2) * (1 - S.snow);
    // x at the ground, y its height, z extra in the hollows (pond, grove, Fern Hollow, Glass Garden), w everywhere
    U.uVol.value.set(m * 0.012 + dawn * calm * dry * 0.007 + S.rainMem * calm * 0.006 + S.storm * 0.004 + S.snow * 0.006, 1.5 + 1.6 * m + S.storm * 2, (dawn * 0.023 + dusk * 0.012 + n * 0.012) * calm * dry * (1 - S.rain) + S.rainMem * calm * 0.018 + m * 0.013, m * 0.003 + S.rain * 0.0035 + S.storm * 0.004);
    U.uShaft.value = lerp(2.6, 7, low) * lerp(1, 1.6, n) * clamp(1.15 - S.rain) * lerp(1, 0.45, m); volOfs.x -= (env.wind.x * 0.6 + 0.12) * dt * 0.021; volOfs.z -= (env.wind.z * 0.6 + 0.07) * dt * 0.021; volOfs.y += 0.004 * dt;
  }
  const fogClean = C(0.5);
  const morning = (h) => smoothstep(4.6, 6, h) * smoothstep(8.6, 6.6, h), starM = new THREE.Matrix4(), starAx = V3(0, 0.45, -0.89).normalize();

  function grade() {
    const g = ctx.pipeline.grade, y = sunD.y, low = smoothstep(0.42, 0.06, y) * smoothstep(-0.2, 0.0, y), n = env.night, ov = S.over; let e = lerp(1.14, 1.2, low); e = lerp(e, 1.16, smoothstep(0.17, -0.2, y)); e *= lerp(1, 1.4, ov * (1 - n)) * lerp(1, 1.12, ov * n); ctx.pipeline.exposure = damp(ctx.pipeline.exposure, e, force ? 1e3 : 2, ctx.time.dt || 0.016);
    const cold = clamp((6 - env.temperature) / 12), hot = clamp((env.temperature - 31) / 6) * (1 - n); g.tint.set(1 + 0.045 * low * (1 - ov) + 0.03 * hot - 0.12 * n - 0.03 * cold, 1 - 0.005 * low, 1 - 0.05 * low * (1 - ov) - 0.05 * hot + 0.16 * n + 0.04 * cold);
    g.sat = (S.sat + 0.14 * low * (1 - ov)) * lerp(1.06, 0.94, n); g.punch = lerp(0.24, 0.07, n); g.contrast = lerp(1.06, 1.03, n) + 0.02 * low - 0.02 * env.fog; g.vignette = lerp(0.2, 0.3, Math.max(n, S.storm)); g.heat = S.heat; g.flash = S.flash * 0.10; g.local = lerp(0.52, 0.24, n); g.crisp = lerp(0.5, 0.25, n); g.dim = lerp(0.68, 1.3, n);
  }

  // ---- shadow camera: follows the player, centre pushed along the view, snapped to texels, sun steps in tiny increments
  const f = V3(), c0 = V3(), lx = V3(), ly = V3(), up = V3(0, 1, 0.001), shadowDir = V3(0, 1, 0), strike = V3();
  function shadow() {
    const q = ctx.quality, r = q.shadowRange, tx = (2 * r) / q.shadow; if (S.flash > 0.12) lightD.copy(strike); else { if (shadowDir.dot(env.sunDir) < 0.999997 || force) { shadowDir.copy(env.sunDir); if (shadowDir.y < 0.06) { shadowDir.y = 0.06; shadowDir.normalize(); } } lightD.copy(shadowDir); sun.shadow.normalBias = tx * (0.4 + 1.6 * Math.pow(1 - lightD.y, 4)); }
    camera.getWorldDirection(f); f.y = 0; f.normalize(); c0.copy(player.pos).addScaledVector(f, r * 0.4); if (camera.position.distanceToSquared(player.pos) > 2500) c0.copy(camera.position).addScaledVector(f, r * 0.7).setY(Math.max(height(c0.x, c0.z), 0));
    lx.crossVectors(up, lightD).normalize(); ly.crossVectors(lightD, lx); const a = c0.dot(lx), b = c0.dot(ly); c0.addScaledVector(lx, Math.round(a / tx) * tx - a).addScaledVector(ly, Math.round(b / tx) * tx - b);
    sun.target.position.copy(c0); sun.position.copy(c0).addScaledVector(lightD, 120); sun.target.updateMatrixWorld(); sun.updateMatrixWorld();
    const fl = S.flash > 0.12; sun.color.copy(fl ? tmpC.setRGB(0.68, 0.78, 1) : env.sunColor); sun.intensity = fl ? S.flash * 4.2 : env.sunIntensity; if (S.flash > 0.01) hemi.intensity += S.flash * 1.6;
  }

  // ---- lightning
  let nextBolt = 3, flashT = 9; const boltPos = V3(), ev = { pos: boltPos, dist: 0 };
  function lightning(dt) {
    flashT += dt; const t = flashT; S.flash = t < 0.9 ? Math.max(Math.exp(-t * 16), t > 0.11 ? 0.85 * Math.exp(-(t - 0.11) * 13) : 0, t > 0.3 ? 0.45 * Math.exp(-(t - 0.3) * 9) : 0) * ev.power : 0; if (S.flash < 0.004) S.flash = 0;
    if (S.storm > 0.6 && (nextBolt -= dt) < 0) { nextBolt = 3.5 + R() * 9; api.bolt(); }
    sky.u.uFlashK.value = S.flash * 1.5;
  }
  /** Fire a lightning bolt now. Mostly out at sea, most often somewhere in view. */
  api.bolt = (x, z) => { camera.getWorldDirection(f); const a = Math.atan2(f.z, f.x) + (R() < 0.7 ? (R() - 0.5) * 1.1 : R() * 6.28), d = 130 + R() * 260; boltPos.set(x ?? player.pos.x + Math.cos(a) * d, 0, z ?? player.pos.z + Math.sin(a) * d); boltPos.y = Math.max(0, height(boltPos.x, boltPos.z)); flashT = 0; ev.dist = boltPos.distanceTo(player.pos); ev.power = clamp(1.25 - ev.dist / 480, 0.35, 1); strike.set(boltPos.x - player.pos.x, 190, boltPos.z - player.pos.z).normalize(); sky.u.uFlashPos.value.copy(strike); S.flash = ev.power; particles.bolt(boltPos, R); ctx.events.emit('lightning', ev); };

  // ---- wind (Ornstein-Uhlenbeck speed and direction)
  let ang = 0.42, angT = 0.42, ou = 0, envT = 0; const gauss = () => (R() + R() + R() + R() - 2) * 1.73;
  S.speed = 1;
  function wind(dt) { const s = Math.sqrt(dt); angT += 0.035 * s * gauss(); ang += (angT - ang) * 0.4 * dt + 0.05 * (0.3 + S.gust) * s * gauss() * 0.5; ou += -0.35 * ou * dt + 0.42 * s * gauss(); S.speed = damp(S.speed, clamp(1 + ou * (0.18 + 0.4 * S.gust), 0.35, 1.8), 1.8, dt); const w = S.wind * S.speed; env.wind.set(Math.cos(ang) * w, 0, Math.sin(ang) * w); env.gust = S.gust; U.uWind.value.set(env.wind.x, env.wind.z); U.uGust.value = env.gust;
    const d = sky.p.drift, m = 0.0022 * dt; d.x -= (env.wind.x + Math.cos(ang) * 2.5) * m; d.z -= (env.wind.z + Math.sin(ang) * 2.5) * m; d.y += 0.0011 * dt; const o = U.uCloudOfs.value; o.x += env.wind.x * dt * 0.012; o.y += env.wind.z * dt * 0.012; }

  function update(dt) {
    // director
    if (k < 1) { k = Math.min(1, k + dt / dur); const e = k * k * (3 - 2 * k); for (const i of KEYS) { let w = e; if (i === 'rain' || i === 'snow' || i === 'storm') w = to[i] > from[i] ? smoothstep(0.45, 1, k) : smoothstep(0, 0.6, k); else if (i === 'over' || i === 'sun') w = to.rain + to.snow > 0 ? smoothstep(0, 0.75, k) : e; S[i] = lerp(from[i], to[i], w); } }
    else if (api.auto && (hold -= dt) < 0) { const o = NEXT[S.name], h = S.hour; let n = R.pick(o); for (let i = 0; i < 3 && n === before; i++) n = R.pick(o); if (n === 'Heat' && (h < 10 || h > 16)) n = 'Breezy'; if (n === 'Mist' && h > 9 && h < 17.5) n = 'Breezy'; if (n === S.name) n = 'Cloudy'; before = S.name; api.set(n, 14 + R() * 10); }
    let sweeping = false; if (hk < 1) { hk = Math.min(1, hk + dt / hdur); const e = hk * hk * (3 - 2 * hk); S.hour = (lerp(hourFrom, hourTo, e) + 24) % 24; sweeping = true; } else if (api.clock) { const h = S.hour + dt * api.pace * (S.hour > 5.6 && S.hour < 18.9 ? 0.0181 : 0.0475); if (h >= 24) S.nights = (S.nights ?? 0) + 1; S.hour = h % 24; const y0 = sunD.y; if (y0 > 0.2) { const a = -0.7 + 1.15 * Math.sin((S.nights ?? 0) * 0.45); sky.u.uPhase.value.set(Math.sin(a) * 0.95, 0.3, Math.cos(a) * 0.95).normalize(); } } // the moon changes a little every night, by day when nobody sees it // 12.2 min of day, 3.8 min of night
    wind(dt); lightning(dt); light(dt);
    // slow ground state
    env.temperature = force ? temp() : damp(env.temperature, temp(), 0.35, dt); const Tm = env.temperature, dry = 0.006 + 0.02 * env.sunVisible * S.day + 0.0006 * env.wind.length() + 0.0008 * Math.max(Tm - 24, 0);
    const melt = Math.max(Tm - 0.5, 0) * 0.0035 * (env.snowCover > 0 ? 1 : 0); env.snowCover = clamp(env.snowCover + ((Tm < 1.5 ? S.snow / 40 : 0) - melt) * dt); env.wet = clamp(env.wet + (S.rain > 0.02 ? S.rain * dt * 0.09 : -dry * dt) + (env.snowCover > 0.01 ? melt * dt * 1.2 : 0));
    S.rainMem = S.rain > 0.15 ? Math.min(1, S.rainMem + dt * 0.08) : Math.max(0, S.rainMem - dt / 75); const el = sunD.y; S.bow = S.rainMem * smoothstep(0.3, 0.75, env.sunVisible) * smoothstep(0.62, 0.45, el) * smoothstep(-0.02, 0.08, el); sky.u.uBow.value.set(S.bow * 0.3 * Math.min(1, lum(env.sunColor) * 1.2), lerp(0.75, 1, smoothstep(0.05, 0.3, el)), lerp(0.5, 1, smoothstep(0.05, 0.3, el)));
    S.heat = clamp((Tm - 31) / 6) * S.day * (1 - S.rain) * clamp(1 - env.wind.length() / 6);
    env.rain = S.rain; env.snow = S.snow; env.storm = S.storm; env.cloud = S.cov; env.name = S.name; U.uWet.value = env.wet; U.uSnow.value = env.snowCover; U.uRain.value = env.rain; U.uTemp.value = Tm; U.uNight.value = env.night; U.uCloudShadow.value = S.shadow * clamp(S.sun);
    grade(); shadow(); air(dt); const fresh = sky.update(sweeping ? 6 : k < 1 && dur < 12 ? 2 : 1, force); envT += dt; if (fresh && envT > (sweeping ? 0.25 : 2.5)) { envT = 0; sky.env(); }
    particles.update(dt, S, sunD); force = false;
  }
  light(0); update(1 / 60); force = true; return api;
}
