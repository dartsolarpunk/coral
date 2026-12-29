# Asset catalog

Everything is made in code or baked from the panther graphic. No outside models, textures or sounds are used.

| Asset | Count | Detail levels | Textures | Collides | Where |
|---|---|---|---|---|---|
| Blue panther | 1 | 52k / 17k / 5k triangles, 109 bones | coat, relief and roughness maps baked from a 10M-point sculpt a side (`tools/sculpt`), 2048 on phones and 4096 on computers, colours from `panther-graphic.png` | yes: head, chest, hips, paws | `src/panther`, `assets/panther.*`, `assets/coral-*` |
| Elder Tree | 1 | leaf clusters with cross-fade | bark, leaf, moss | climbable, 10 standing limbs | `src/world/trees.js` |
| Broadleaf and palm trees | 13 + 7 climbable | leaf clusters with cross-fade | bark, broad leaf, frond | climbable, with perches | `src/world/trees.js` |
| Forest plants | about 380 | leaf clusters with cross-fade | shared | trunks over 12 cm | `src/world/plants.js` |
| Grass | about 50,000 blades | fades with distance | shape in shader | bends around the panther | `src/world/grass.js` |
| Boulders | 18 | 3 | granite, moss, lichen | climbable | `src/world/rocks.js` |
| Stones, shells, driftwood, sea stacks | about 780 | 2 to 3 | granite, sand | larger ones | `src/world/rocks.js` |
| Island ground | 1 | morphing quadtree | 8 ground materials, baked light map | yes | `src/world/terrain.js` |
| Ocean and Mirror Pond | 2 | distance grid | waves, foam, caustics | swim, float | `src/world/ocean.js` |
| Glass Garden and sun-shards | 1 + 12 | 1 | ray-traced glass in the shader | crystals | `src/life/shards.js` |
| Tumble Yard: seesaw, gate, plate, swing, logs, crates, coconuts | about 25 | 1 | wood, rope, stone, coconut | rigid bodies | `src/game/props.js` |
| Birds, butterflies, insects, crabs, fish, dolphins, whale | about 230 | skipped when far | in shader | avoid the panther | `src/life/wildlife.js` |
| Sounds | about 55 | | | | `src/life/audio.js` |
