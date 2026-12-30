# Asset catalog

Everything is made in code or baked from the panther graphic. No outside models, textures or sounds are used.

| Asset | Count | Detail levels | Textures | Collides | Where |
|---|---|---|---|---|---|
| Blue panther | 1 | 52k / 17k / 5k triangles, 109 bones | 2048 UV-mapped coat from `panther-graphic.png`, fur normal map | yes: head, chest, hips, paws | `src/panther`, `assets/panther.*` |
| Elder Tree | 1 | one watertight mesh, 4 levels + leaf sprays with cross-fade | bark, leaf, ivy, moss | climbable, limbs solid, standing limbs, lantern | `tools/bake-trees-species.py`, `src/world/plants.js` |
| Broadleaf trees, palms, dead trees | 21 baked species, 24 named + about 135 in the forest | one watertight mesh each, 3-4 levels + leaf sprays | bark, leaf, frond | climbable by thickness, limbs solid, with perches | `tools/bake-trees-species.py`, `src/world/plants.js` |
| Forest plants | about 380 | leaf clusters with cross-fade | shared | trunks over 12 cm | `src/world/plants.js` |
| Grass | about 50,000 blades | fades with distance | shape in shader | bends around the panther | `src/world/grass.js` |
| Boulders | 18 | 3 | granite, moss, lichen | climbable | `src/world/rocks.js` |
| Stones, shells, driftwood, sea stacks | about 780 | 2 to 3 | granite, sand | larger ones | `src/world/rocks.js` |
| Island ground | 1 | morphing quadtree | 8 ground materials, baked light map | yes | `src/world/terrain.js` |
| Ocean and Mirror Pond | 2 | distance grid | waves, foam, caustics | swim, float | `src/world/ocean.js` |
| Glass Garden and sun-shards | 1 + 12 | 1 | ray-traced glass in the shader | crystals | `src/life/shards.js` |
| Tumble Yard: seesaw, gate, plate, swing, logs, crates, coconuts | about 25 | 1 | wood, rope, stone, coconut | rigid bodies | `src/game/props.js` |
| Birds, butterflies, insects, crabs, fish, dolphins, whale | about 230 | skipped when far | in shader | avoid the panther | `src/life/wildlife.js` |
| Old floatplane, camp, fuel cans | 1 + 1 + 8 | 1 | worn paint, wood, cloth in shader | she walks on it, rigid crate | `src/story/plane.js`, `camp.js` |
| Bird and rat of the crew | 2 | 1 | colours in the mesh | friends, never prey | `src/story/animals.js` |
| Next island: ground, arch, forest, waterfalls, huts, lamps | 1 | loaded for the last flight only | in shader, shared leaves | glimpse only | `src/story/isle.js` |
| Wild boars, dragon lizards, eagles, falcons | 5 + 3 + 3 + 3 | 3 each (24k, 16k, 14k, 14k triangles up close) | bristle, scale and feather tiles drawn in code | yes: hit, pushed, some carried | `src/wild`, `assets/wild-*.bin` |
| Eagle nest, fish | 1 + 1 | 1 | | | `src/wild/wild.js` |
| Sounds | about 70 | | | | `src/life/audio.js`, `src/wild/voices.js` |

The plane, bird, rat, next island, engine sound and the tune of the closing scene are original and made in code for this game. The plane is not modelled on any real maker's aircraft.

The wild animals are original sculpts written as code in `tools/bake-wild.py` (muscles as distance fields, then meshed, weighted, coloured and given hair and feathers). Their movement, minds and voices are code too. Nothing was taken from a model or sound library.
