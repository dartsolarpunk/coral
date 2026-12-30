# Coral

Run, climb and swim as a blue panther on a living island. Hand-coded in Three.js, plain JavaScript and HTML. No build step.

**Play:** https://dartsolarpunk.github.io/coral/

![The panther roaring in front of the sea](docs/preview.jpg)

## Controls

| | Touch | Keyboard and mouse |
|---|---|---|
| Move | left thumbstick (push past the rim to sprint). The Run button is a switch: off, she only walks | W A S D, Shift to sprint, Z for the Run switch |
| Look | right thumbstick, or drag the right half | mouse drag |
| Jump | button on the look stick, or tap the stick | Space |
| Climb | walk into a tree or boulder and keep holding forward | same |

Settings (the gear) swap the sticks and change graphics, weather, time of day and sound. They also link to DART Meadow Studio and to its Buy Me a Coffee page. Find the 12 sun-shards.

## Run it yourself

Any static web server works from this folder, for example `python3 -m http.server`, then open the address it prints. Opening `index.html` straight from the file system does not work, because browsers block modules there.

## How it is put together

- `index.html` and `src/main.js` start the game. Each part is its own module under `src/`.
- `src/world/layout.js` is the blueprint: one height function and the position of every tree, boulder and prop. `docs/blueprint.png` is the bird's-eye view.
- `docs/ASSETS.md` lists every asset.
- `node tools/blueprint.mjs` checks the gray level: reach, trails, sight lines, ocean all round.
- `node tools/walkthrough.mjs --page=/index.html` sends a bot to play the real game: trails, climbs, gate, swimming, physics.
- `src/wild/` holds the boars, dragon lizards, eagles and falcons: bodies, movement, minds and behaviour. `node tools/wild-check.mjs` tests them, `python3 tools/bake-wild.py` rebuilds their bodies.
- `python3 tools/bake-panther.py all` rebuilds the panther from the graphic.
- `vendor/` holds Three.js r180 and cannon-es, both under the MIT license.

Full ray tracing does not run at playable speed in a tablet browser. The game uses ray-marched clouds and light shafts, true mirror pictures for the water, ray-traced glass crystals that reflect their live surroundings, real-time shadows and a baked light map in its place.
