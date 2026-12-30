# Asset catalog

Everything is made in code or baked from the panther graphic. No outside models, textures or sounds are used.

| Asset | Count | Detail levels | Textures | Collides | Where |
|---|---|---|---|---|---|
| Coral, the blue panther | 1 | 93k / 31k / 9k triangles, and 251k up close on High (`panther-fine.bin`, 6 MB, fetched after the start) + eyes, teeth, gums and tongue, 111 bones | coat, relief and roughness maps baked from a sculpt (`tools/bake-panther.py`, `tools/sculpt`), 2048 on phones and 4096 on computers; one dark skin; coat in two layers: a closed underfur walked in the pixel shader, and over it 6,000 parent hairs with 48 child hairs each on Medium (9,500 x 80 on High, 16,000 x 80 on computers), combed by region (`GROOM` in fur.js), coloured by `panther-graphic.png`, moved by the hair solver of Journey of the Skyboard (DART Meadow) in wind, at a run and after a wet shake | yes: head, chest, hips, paws | `src/panther`, `assets/panther*.bin`, `assets/coral-*` |
| Elder Tree | 1 | one watertight mesh, 4 levels + leaf sprays with cross-fade | bark, leaf, ivy, moss | climbable, limbs solid, standing limbs, lantern | `tools/bake-trees-species.py`, `src/world/plants.js` |
| Broadleaf trees, palms, dead trees | 22 baked species, 24 named + about 135 in the forest | one watertight mesh each, 3-4 levels + leaf sprays | bark, leaf, frond | climbable by thickness, limbs solid, with perches | `tools/bake-trees-species.py`, `src/world/plants.js` |
| Ferns, broad leaves, bushes, flowers, tussocks, reeds, ground cover, hanging vines | 16 kinds, every plant grown from its own seed | leaf by leaf, 16 to 2 triangles a leaf | 22 leaf and flower textures painted in code at load | leaves part around Coral and two animals | `src/world/flora/` |
| Grass | tufts of about 19 blades each | fades with distance | tuft texture painted in code | bends around the panther | `src/world/grass.js` |
| Boulders | 18 | 3 | granite, moss, lichen | climbable | `src/world/rocks.js` |
| Stones, shells, driftwood, sea stacks | about 780 | 2 to 3 | granite, sand | larger ones | `src/world/rocks.js` |
| Island ground | 1 | morphing quadtree | 8 ground materials, baked light map | yes | `src/world/terrain.js` |
| Ocean and Mirror Pond | 2 | distance grid | waves, foam, caustics | swim, float | `src/world/ocean.js` |
| Glass Garden and sun-shards | 1 + 12 | 1 | ray-traced glass in the shader | crystals | `src/life/shards.js` |
| Tumble Yard: seesaw, gate, plate, swing, logs, crates, coconuts | about 25 | 1 | crate wood, driftwood, log bark, sawn ends, rope, dressed stone, husk: colour, height, slope, roughness and cavity each, drawn in code (`src/core/surfaces.js`) | rigid bodies | `src/game/props.js` |
| Birds, butterflies, insects, crabs, fish, dolphins, whale | about 230 | skipped when far | in shader | avoid the panther | `src/life/wildlife.js` |
| Little floatplane, camp, fuel cans | 1 + 1 + 8 | 1 | enamel, wood, cloth, metal in shader | she walks on it, rigid crate | `src/story/plane.js`, `camp.js` |
| Bird and rat of the crew | 2 | 1 | colours in the mesh | friends, never prey | `src/story/animals.js` |
| Next island: ground, arch, forest, waterfalls, huts, lamps | 1 | loaded for the last flight only | in shader, shared leaves | glimpse only | `src/story/isle.js` |
| Wild boars, dragon lizards, eagles, falcons | 5 + 3 + 3 + 3 | 3 each (24k, 16k, 14k, 14k triangles up close) | bristle, scale and feather tiles drawn in code | yes: hit, pushed, some carried | `src/wild`, `assets/wild-*.bin` |
| Eagle nest, fish | 1 + 1 | 1 | | | `src/wild/wild.js` |
| Sounds | about 70 | | | | `src/life/audio.js`, `src/life/bigcat.js`, `src/wild/voices.js` |

Sources and credits: `docs/CREDITS.md`.

The plane, bird, rat, next island, engine sound and the tune of the closing scene are original and made in code for this game. The plane is not modelled on any real maker's aircraft.

The wild animals are original sculpts written as code in `tools/bake-wild.py` (muscles as distance fields, then meshed, weighted, coloured and given hair and feathers). Their movement, minds and voices are code too. Nothing was taken from a model or sound library.

Coral's roar, grunts, hurt cry and resting rumble are original too: `src/life/bigcat.js` computes them from a model of a big cat's throat. No recording of an animal was used.

assets/music/: twelve MP3s and their pictures by drymeadow (the artist named in the files), supplied for this game by its owner on Dec 29, 2026. cover.jpg: rendered from the game. See PLAN-LOG.md, Soundtrack.
