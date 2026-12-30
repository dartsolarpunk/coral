// What every system spends on each graphics setting. One table, so that the steps stay even and nobody plans with milliseconds that somebody else has already used.
//  - Settings offers Auto, Medium and High. `low` is only for Auto on a small GPU, `ultra` is High on a computer.
//  - Light, shadow, relief and fur are on in every column. A column changes how fine they are, never whether they exist.
//  - Read your own row through ctx.quality (ctx.quality.fur.strands) and follow it with ctx.events.on('quality', fn). Do not write `tier === 'high'` for something new: add a row here.
//  - ctx.quality.detail (1 to 0.6) is the fine dial between two columns: core/pipeline.js turns it down when a device cannot hold its rate, after the resolution. Multiply reach and counts by it.
//
// SHARE: percent of a frame each part may take. The frame is 33 ms for Medium on the Mali-G615 tablet and 16 ms for Medium on the iPhone 16e; High may take half as long again, Auto's lightest picture a third less.
// Settings > Speed check measures the parts on a real device. A part over its share makes room in its own row, not in someone else's.
export const SHARE = { trees: 20, plants: 6, grass: 7, ground: 12, rocks: 3, shadows: 13, light: 9, fog: 4, reflections: 6, coral: 13 /* body 3, fur 10 */, finish: 5, rest: 2 };
/** Our own JavaScript, ms a frame on the same tablet, whatever the setting. */
export const CODE = { fur: 2, trees: 2, physics: 2, animals: 2, drawing: 6, rest: 3 };

const row = (low, medium, high, ultra = high) => ({ low, medium, high, ultra });
const ROWS = {
  key: row('low', 'medium', 'high', 'ultra'),
  tier: row('low', 'medium', 'high'),                 // what older modules look their own tables up by
  // the picture. Sharpness is the lesser of ratio and pixels; minScale: how far it may soften to hold the rate (the last pass sharpens what is lost)
  maxPixelRatio: row(1, 1.3, 2),
  maxPixels: row(0.8e6, 1.2e6, 2.0e6, 4.2e6),
  minScale: row(0.55, 0.55, 0.6, 0.7),
  targetFps: row(30, 40, 45, 55),
  msaa: row(0, 0, 4),
  tex: row(0.5, 0.5, 1),                              // 1 full textures, 0.5 half size
  aniso: row(1, 3, 8),
  bloom: row(true, true, true),
  // sun shadows: pixels and metres of the main map; [pixels, metres] of the sharp one for blades and small leaves; pixels of the whole-island one
  shadow: row(1024, 1536, 2560, 4096),
  shadowRange: row(24, 30, 40, 50),
  leafShadow: row([512, 3.5], [1024, 5], [2048, 8], [3072, 10]),
  farShadow: row(512, 1024, 2048),
  // light: rt = traced rays (0 off, 0.5 = 1 + 1 per third-size pixel, shorter, 1 = 1 bounce + 1 sun ray per half-size pixel, 2 = 2 + 1). vol = marched fog
  rt: row(0, 0.5, 1, 2),
  vol: row(0, 1, 1, 2),
  ao: row([3, 3], [3, 3], [2, 4], [2, 6]),            // contact shading (core/ao.js): size divider, steps a side
  rays: row(false, true, true),
  // the world
  trees: row(0.72, 0.95, 1.25, 1.6),                  // leaves and bark: distance at which each level of detail hands over
  leaf: row(0.45, 0.75, 1),
  plants: row({ tris: 20000, near: 7, out: 42, share: 0.62, shadow: 0, cast: 0, seg: 0.6 }, { tris: 46000, near: 9, out: 55, share: 1, shadow: 12, cast: 1700, seg: 0.9 }, { tris: 95000, near: 15, out: 80, share: 1, shadow: 16, cast: 3200, seg: 1.4 }, { tris: 110000, near: 17, out: 85, share: 1, shadow: 18, cast: 3600, seg: 1.5 }),
  grass: row(0.38, 0.6, 1),
  far: row(0.7, 0.95, 1.25, 1.35),                    // how far out things are drawn at all
  terrain: row(0.6, 1, 1.4),
  ocean: row(96, 144, 200),
  ssr: row(0, 12, 20, 24),
  particles: row(0.4, 0.7, 1),
  rainMap: row(512, 768, 1024),                       // pixels of the picture that tells rain and snow what is overhead (world/rainmap.js), 60 m across
  // fire and explosions (mayhem/): fires = how many burn at once, tongues = flame sheets drawn, lights = fires that light up what is around them, billows = balls of smoke and burning gas, chips = splinters and rubble in the air or lying about, tree = points of a burning tree, limp = animals that can be limp at once
  fire: row({ fires: 8, tongues: 34, lights: 1, billows: 90, chips: 60, tree: 12, limp: 3 }, { fires: 12, tongues: 64, lights: 2, billows: 160, chips: 130, tree: 18, limp: 5 }, { fires: 16, tongues: 110, lights: 4, billows: 260, chips: 240, tree: 26, limp: 8 }, { fires: 18, tongues: 150, lights: 6, billows: 320, chips: 320, tree: 30, limp: 10 }),
  // relief of the surfaces: pom = steps of the height march, shadow = steps of the shadow inside it, micro = layers of fine grain, reach = metres to which it is marched (normal maps go on to the horizon), lit = metres to which bumps still shade each other (core/relief.js)
  relief: row({ pom: 5, shadow: 1, micro: 1, reach: 5, lit: 12 }, { pom: 7, shadow: 2, micro: 2, reach: 9, lit: 16 }, { pom: 11, shadow: 4, micro: 2, reach: 13, lit: 28 }, { pom: 16, shadow: 6, micro: 2, reach: 20, lit: 48 }),
  // reflections: k size of the water mirror, every = frames between two, the rest see world/mirror.js
  mirror: row({ k: 0.34, every: 2, small: 0.02, dense: 12e3, cube: 64, cat: 64, fresh: 24, catEvery: 3, burst: 2, grass: false, far: 260 }, { k: 0.42, every: 2, small: 0.012, dense: 3e4, cube: 128, cat: 128, fresh: 12, catEvery: 2, burst: 1, grass: true, far: 400 },
    { k: 0.5, every: 2, small: 0.009, dense: 5e4, cube: 192, cat: 192, fresh: 8, catEvery: 2, burst: 1, grass: true, far: 500 }, { k: 0.7, every: 1, small: 0.006, dense: 1e5, cube: 192, cat: 192, fresh: 6, catEvery: 1, burst: 1, grass: true, far: 700 }),
  // Coral's coat (panther/fur.js, fur-coat.js). parents = hairs spread over the whole body, kids = strips around each, bends = segments of a strip, hairs = single hairs cut out of a strip: parents x kids x hairs is what she wears up close, and
  // it thins out with distance and with `detail`, while the rest grow wider. strands = long loose hairs of 24 segments on top, guides = hairs the solver moves a frame, steps = through the undercoat, near = contacts a hair looks at, lod = body mesh under it
  fur: row({ parents: 3500, kids: 11, bends: 2, hairs: 5, strands: 0, guides: 130, steps: 6, near: 5, lod: 1 }, { parents: 6000, kids: 14, bends: 3, hairs: 5, strands: 1500, guides: 260, steps: 8, near: 8, lod: 0 },
    { parents: 9000, kids: 15, bends: 4, hairs: 5, strands: 5000, guides: 400, steps: 12, near: 12, lod: 0 }, { parents: 16000, kids: 15, bends: 4, hairs: 5, strands: 12000, guides: 400, steps: 12, near: 12, lod: 0 }),
  adaptive: row(true, true, true),
};
export const LEVELS = {}; for (const l of ['low', 'medium', 'high', 'ultra']) LEVELS[l] = Object.fromEntries(Object.entries(ROWS).map(([k, r]) => [k, r[l]]));
