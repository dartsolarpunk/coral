# Coral: shared plan

A one-map browser game. The player is Justin's blue panther (assets/panther-graphic.png). Target: Chrome on an **Android tablet** (Mali/Adreno GPU, touch), 30-60 fps. Look: a premium, cinematic third-person nature game. Warm tropical light, turquoise water, lush but readable; the panther is the electric-blue star.

## Ground rules
- three r180 (`import * as THREE from 'three'`), `three/addons/...` allowed, cannon-es for rigid bodies. WebGL2 only, GLSL ES 3 via built-in materials patched with `patch()` or ShaderMaterial. No other libraries, no network assets, no image files except assets/ bakes. Textures are generated in code at load (canvas/DataTexture) unless your brief says to bake.
- Readable ES modules, compact, comments where useful. **Edit only the files you own.** If a shared file (src/core/*, layout.js, skeleton.js) has a bug, make the smallest fix and note it in PLAN-LOG.md. Never edit somebody else's module.
- Every module: `export async function createX(ctx) { ...; return { update(dt) {}, ... } }`. Never import another module's code (only core/, world/layout.js, panther/skeleton.js). Talk through `ctx` (read src/core/ctx.js first: env, player, uniforms, physics, pipeline, events, layout, quality).
- Zero per-frame allocations in hot loops. Instancing/merging: whole frame budget is ~350 draw calls and ~700k triangles on medium including the shadow pass. Load time budget on a tablet: about 1-2 s per module; yield (`await new Promise(r=>setTimeout(r))`) between heavy steps.
- Respect `ctx.quality` (tiers low/medium/high in ctx.js) and react to the 'quality' event where cheap.
- Render layers: opaque and alpha-tested = layer 0 (default). Water/glass that refracts = `obj.layers.set(ctx.LAYER.WATER)`, reads `ctx.pipeline.uniforms` (tScene, tDepth...). Blended particles/mist/glow = `ctx.LAYER.FX`. Everything renders into a **linear HDR** target: custom ShaderMaterials output linear HDR colour, no tonemapping or sRGB conversion, no `#include <tonemapping_fragment>`. Lights must `layers.enableAll()`. No scene.background, no scene.fog: call `ctx.weatherize(material)` on world standard materials; distance haze is added to all layer-0 pixels by the pipeline. Water/glass/FX shaders include `HAZE` from shaderlib and call `haze(color, worldPos, cameraPosition)`.
- Custom shaders must be precise on mobile: `precision highp float`, no loops with dynamic bounds, avoid derivatives in vertex stage, watch float precision of uTime.
- Units metres, +Y up, -Z north. Yaw 0 faces +Z; forward = (sin yaw, 0, cos yaw).

## Events (ctx.events.emit / on)
`footstep {pos, surface, strength}` · `land {pos, strength}` · `jump` · `splash {pos, strength}` · `roar` · `climbStart {s}` · `climbEnd` · `treeShake {tree, dir:Vector3, strength}` · `impact {pos, strength, tag}` · `shard {index, pos, total}` · `gate {open}` · `lightning {pos, dist}` · `quality` · `setWeather {name}` · `setHour {hour}`

## Who owns what
| Part | File(s) | Exports |
|---|---|---|
| A Panther body | src/panther/model.js, tools/bake-panther.*, assets/panther.* | `createPantherModel(ctx)` -> `{group, bones, meshes, setLOD(i), update(dt)}` |
| B Panther motion | src/panther/animator.js | `createAnimator(ctx, {bones, group})` -> `{update(dt, state), roar(), ...}` |
| C Island + ocean | src/world/terrain.js, rocks.js, ocean.js | `createTerrain`, `createRocks`, `createOcean` |
| D Plants | src/world/plants.js (+ trees.js, grass.js) | `createPlants(ctx)` -> `{update, trees}` |
| Flora | src/world/flora/ (flora.js, species.js, leaftex.js) | `createFlora(ctx, {spots, forest, tex, grass, hanging})` -> `{update, stats, report(), skin(material), LAYER}`, also `ctx.flora` and `ctx.flowers`. Called by plants.js |
| E Sky + weather | src/world/sky.js, weather.js, particles.js | `createWeather(ctx)` -> `{update, set(name), names}` |
| F Player + HUD | src/game/controller.js, camera.js, hud.js, props.js | `createController(ctx, animator)`, `createCamera`, `createHud`, `createProps` |
| G Wildlife, glass, sound | src/life/wildlife.js, src/life/shards.js, src/life/audio.js | `createWildlife`, `createShards`, `createAudio` |
| Soundtrack | src/life/soundtrack.js, src/game/musicbox.js, tools/add-tracks.mjs, assets/music/ | `createSoundtrack(ctx, {saved})` -> `{tracks, list, begin, play(i), next, prev, pause(b), setOn(b), setVolume(v), update}`, also `ctx.soundtrack`; `createMusicBox(parent, {save, say, soundOn})` = the Music part of Settings |
| W Wild animals | src/wild/*, tools/bake-wild.py, assets/wild-*.bin | `createWild(ctx)` -> `{update, animals, troops, hurtCoral}` |
| Lead | src/main.js, index.html, core/*, layout.js, build | |

## Climbing contract (D builds it, B animates it, F drives it)
Each entry of layout.CLIMB_TREES becomes one static collider: `physics.addStatic({type:'capsule', a, b, r, r2}, {climbable:true, tag:'tree', ref:treeRef})` where treeRef = `{id, kind, x, z, h, r, curve(h01, out:Vector3) world point on the bent, swaying trunk axis, radiusAt(h01), topH (0..1, where climbing stops), perches:[{pos:Vector3, r}] standable spots in the crown (each also a static walkable collider), push(dirX, dirZ, strength) }`. Curved palms may use 2-4 capsules sharing one ref. Boulders: `type:'ellipsoid', tag:'rock', climbable:true, ref:layout boulder`.

## Fine contact (src/core/touch.js): anything solid you DRAW
Colliders stay rough bodies. Tail, paws and belly touch the drawn triangles, tessellated finer than drawn where they are in reach (Justin's Tessera projection idea). For that a module registers what it draws, once:
`ctx.touch.addMesh(mesh, 'rock', { moves })` (follows geometry/LOD, visible, matrixWorld; `moves: true` for a thing whose place changes while she is near) or `ctx.touch.addBatch(batchedMesh, count, (i, p) => bent p, 'tree', step)` (bend = the JS twin of the vertex shader bend; step = instances per thing when each has a second one for fading). **Format of a one-piece tree**: position + outward vertex normals (packed normals are fine), any triangle size, seams may split vertices as long as both copies share one position (they are welded within 0.1 mm, or the tree would count as hundreds of loose shells), closed enough that the nearest triangle tells inside from outside. Keep these calls when you replace a mesh: without them she falls back to the capsules. Boxes, spheres and capsules you draw exactly as their collider need no call. Instanced solids with only a rough collider get `rough: true` on their static. Indexing starts 6 m before she can touch a thing, within a time budget (0.8 ms a frame, 3 ms when she is already there), and the last level of detail stays in use until the next is ready.
**Last fit (src/panther/anim-fit.js)**: after every pose her torso, head, paws and limbs are balls that ask for planes (drawn surfaces, colliders without one, ground) and take the smallest shift that clears them; it comes at once and leaves slowly. Torso = `fit.fit` (lift, sidestep, pitch, yaw), paws = a shift of the IK target, elbows and knees swing out about the limb (`l.sv`), head = neck angles. Against herself: her torso is a shell read from the drawn skin, legs are capsules. **A planted paw is never moved**; it gets `l.stuck` and the gait makes it step. A new pose or mode gets all of this for free; only pass `rest` for poses where folded legs may press together.

## Animator state (F fills it every frame, B reads it)
`{mode:'ground'|'air'|'climb'|'swim', speed (m/s forward), turn (rad/s), slopePitch, slopeRoll (rad), vy, crouch 0..1, landing 0..1 (decays after touchdown), climbV (m/s up trunk), climbSide, trunkR, lookYaw, lookPitch (where the camera/interest points, relative to body), waterDepth, idleTime, pos, yaw}`. Speeds: walk 1.4, trot 3, run/gallop 7.5, sprint 10. The group's origin is on the ground between the four feet; for climb the group is oriented so its +Z points up the trunk and its belly (-Y) faces the bark, origin on the bark surface.

## Testing (please do this a lot, and LOOK at the pictures with the Read tool)
`node tools/shot.mjs yourbench.js name --size=960x540 --tier=medium --eval="ctx.step(60); ctx.camera.position.set(..); ctx.camera.lookAt(..)"` runs dev/yourbench.js (start from dev/graybox.js; `bench()` in src/core/devkit.js gives light, gray island, colliders) in headless Chrome with software GL and writes shots/name.png. Several --eval = several shots. Console errors are printed. Software GL is slow and 7 helpers share 4 cores: keep sizes modest, don't leave processes running. Kill only your own processes.
Judge your own pictures like a harsh art director; iterate until it would hold up in a trailer. Finish by appending 5-10 lines to PLAN-LOG.md: what is built, the API, tunables, known gaps.

## Round 2 (after Justin played it on an iPhone 16 and loved it)
Four helpers work at once, each in its own git worktree and branch. Fixed decisions:
- Renderer stays WebGL2 with three r180. Safari and Chrome both run it, and every shader here is GLSL.
- **Limbs contract** (`src/world/limbs.js`): `registerLimbs(ctx, treeRef, limbs, bendPoint) -> {limbs, update()}`. `limbs` = `[{pts:[Vector3 rest world points], r:[radius per point], standable:bool}]`; `bendPoint(rest, out)` returns where a rest point is now (same bend as the drawn mesh). Every limb thicker than about 5 cm becomes a chain of static capsules `{climbable:true, walkable:true, tag:'limb', ref:limbRef}`, moved every frame near the player. `limbRef = {tree, id, parent, pts (live), r, len, curve(t,out), radiusAt(t), dirAt(t,out), standable}`; `treeRef.limbs` lists them. The old `perches` stay.
- **Ground wetness and puddles**: the lighting helper publishes `ctx.puddles = {depthAt(x,z)}`; the controller may read it for splashes.
- Everything new scales with ctx.quality and must keep the COMBINED game smooth on an iPhone 16 and a mid Android tablet: budgets per part are in each brief.
- Going live: when your part passes, `git fetch && git rebase origin/main`, run the checks again (`node tools/walkthrough.mjs --page=/index.html --only=...` in parts, `node tools/touch-check.mjs /index.html 844x390`), look at pictures of the combined game, then `git push origin HEAD:main`. main is live at once on GitHub Pages, so never push something broken. Commits end with `Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>`.

## Rock (sea stacks, cliffs, free climbing)
- **Sea rocks are solid.** `layout.SEA_ROCKS` (nine in the shallows, ellipsoids like BOULDERS), `layout.SEA_STACKS` and `layout.SEA_ARCH` (src/world/searocks.js). A stack is one signed-distance field; its meshes are pulled onto that field, so change the field and both follow. New physics shape: `{type:'field', c, box, dist(p)}`.
- **Free climbing** lives in src/game/rockclimb.js (feel numbers in `GRIP`); the controller only switches modes. Rock = terrain + every static tagged `rock`. Under 46 degrees she walks, up to about 62 she scrambles low and fast, steeper is a strong slow climb. She sizes a wall up first (`scout`, head look), backs down over a lip when strolling (`edge`), and picks her way round roofs by herself (`goRound`).
- Animator state for it: `rock` (bool), `steep` 0..1, `grip` 1 -> 0 after taking hold, `surf` (probe for the paws). Poses and paws: src/panther/anim-climb.js.
- To make something climbable the same way: give its static `tag:'rock', climbable:true, ref:{id}`. SWIM_LIMIT is 250, past the farthest stack.

## Story: the plane, the crew and the last flight (src/story/)
- `ctx.story.addJourney({id, name, done: () => boolean})`, or `ctx.events.emit('journey', {...})` once `storyReady` has fired. Every journey must have been done once before "Leave the island" appears; whoever has already left keeps it. The list is shown in settings, undiscovered ones without their name. Built in: shards, plane, bird, rat, loft, treasures, reef, fuel, flight.
- `ctx.friends = [bird, rat]`: `{pos, r, friend: true, state}`. They are crew: animals that hunt must leave them alone, and they are never added to `ctx.fight` or `ctx.carry`.
- Aboard the plane or in the closing scene (`P.mode === 'ride'`) main.js skips controller, catapult, fight and carry; story.js poses Coral and moves the camera. Events: `takeoff`, `landing {sink, water}`, `planeCrash`, `dry`, `friend {id}`, `journeyDone {id}`, `film {on}`.
- Saved under `coral-story` only. Shards and settings keep their own keys and are never written from here.
- `ctx.mapMarks.push({x, z, yaw, on, color})` draws a small plane on the map.
- `ctx.story.plane.stow = {pos, size}` is an empty hiding place inside the plane, in plane space; details in PLAN-LOG.md.
- **Chapter two starts in isle.js.** The closing scene and the island it shows are loaded by `import('./ending.js')` when the last flight starts and are taken down afterwards. `height(x, z)`, `shorePoint(angle, metres)`, `BEACH` and `JETTY` are what a playable second island should keep. The ocean grid follows the camera (`follow` in lod.js), so there is sea wherever she flies.

## Face: eyes, lids, tongue (src/panther/eyes.js, tongue.js, gaze.js, tongue-moves.js, face.js)
- Eyes, lids and tongue are **made in code at load**, not baked. They sit where skeleton.js puts `eyeL/R`, `jaw`, `tongue1..4` and `TIPS.tongue`, with `eye.r` and `eye.gaze` from the panther.bin header. **A new head only has to set those**, plus `WIDTH`/`HEIGHT` in tongue.js if the mouth is wider and `MUZZLE` in tongue-moves.js (the lip and nose the tongue slides over). model.js drops the old tongue and lids from the baked parts. `tongue3/4` stand at the end of the bone table so skin indices do not move.
- `face.update(dt, controller.state)` runs last in main.js, after pose, carry and camera. It reads `animator.info.mood` (squint, shut, sleep, pant, groom, roar, look) and writes eyes, lids, tongue, and the jaw during a lick or yawn. Nothing else should write those bones.
- `ctx.face`: `lick(times)`, `yawn()`, `gaze.glance(worldPoint, sec)`, `gaze.slowBlink()`, `gaze.startle()`, `tongue.add(weight, {out, cup, p[4], y[4], r[4]})` for new tongue poses.
- She looks at: the camera when it is close and in front, anything in `ctx.fight.targets`, `ctx.friends`, `ctx.carry.target`, the ground ahead when running, else around. The head follows wide looks when nobody steers (`info.glance` in animator.js).

## Mirrors (src/world/mirror.js)
- `ctx.mirror` draws the world again from where a reflection looks, right after the opaque pass (one line in pipeline.js). Water: Mirror Pond or the sea, one at a time. Glass: a live cube around the closest sphere, crystal or shard, plus a second cube with only Coral in it.
- `ctx.mirror.cull(camera)` (set in main.js) makes plants and ground list themselves for that other camera. **If a new module culls by `ctx.camera` and should show up off screen in reflections, add its list call there.** The camera passed in stands where the player's camera stands and only its projection differs, so levels of detail stay as they are; plants.js has `list()` for it: only pick what is visible, move nothing (a full `update` with dt 0 gave 0/0 in the springs of the new trees). Keep `list()` when you rewrite plants.js.
- New meshes on layer 0 join by themselves (scanned every 0.7 s). Left out: names matching `SKIP`, things too small or too heavy for their size (`TIER`: small, dense).
- Another reflecting material: spread `ctx.mirror.uniforms` + `ctx.mirror.glsl` (needs HAZE) and call `mirrorRef(p, r, rough, dist)`, or `glassUniforms` + `glassGlsl` and call `around(p, d)`.
- `?nomirror=1` plays without them, to compare looks and frame rate.
