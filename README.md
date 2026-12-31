# Coral

Run, climb and swim as a blue panther on a living island. Hand-coded in Three.js, plain JavaScript and HTML. No build step.

**Play:** https://dartsolarpunk.github.io/coral/

![The panther roaring in front of the sea](docs/preview.jpg)

## Controls

Touch is the first setup on a phone or tablet. **Settings > Controls** switches to a keyboard and mouse, plugged in or Bluetooth, and back; the pick is remembered. A computer without a touch screen starts on keyboard and mouse.

| | Touch | Keyboard and mouse |
|---|---|---|
| Move | thumbstick, push past the rim to sprint | W A S D, hold Shift to sprint |
| Run, Walk, Sneak | the Run button goes round | Z |
| Look | drag anywhere outside the stick's corner | mouse, or the arrow keys |
| Zoom | pinch | mouse wheel |
| Jump, leap far | Jump, twice to leap far | Space, twice to leap far |
| Climb | hold the stick against a tree or boulder | hold W against it |
| Dive, come up | Dive, Up | X, Space |
| Attack, Ambush in Sneak | Attack | F or left button |
| Bite | Bite | G or right button |
| Pick up, set down, grab, launch | Pick up | C or wheel button |
| Laser, once she wears it | hold Laser, slide to aim | hold T or the right button |
| Through her eyes, and back | the eye next to the gear | N, or right stick click on a gamepad |
| Roar | Roar | R |
| Fly, get off | the button on screen | V, and B for a second one |
| In the plane | stick, Faster, Slower | W A S D, Shift, Space |
| All keys on screen | | H |
| Settings | the gear | Esc or Tab |

On an iPhone a mouse needs AssistiveTouch and reaches a web page as touches: hold its button and move to look, click to attack. Its other buttons, the wheel and free mouse look do not reach the game there.

Settings also swap the sticks and change graphics, weather, time of day and sound. They also link to DART Meadow Studio and to its Buy Me a Coffee page. Find the 12 sun-shards.

## Run it yourself

Any static web server works from this folder, for example `python3 -m http.server`, then open the address it prints. Opening `index.html` straight from the file system does not work, because browsers block modules there.

## How it is put together

- `index.html` and `src/main.js` start the game. Each part is its own module under `src/`.
- `src/world/layout.js` is the blueprint: one height function and the position of every tree, boulder and prop. `docs/blueprint.png` is the bird's-eye view.
- `docs/ASSETS.md` lists every asset. `docs/CREDITS.md` lists every source and credit.
- `node tools/blueprint.mjs` checks the gray level: reach, trails, sight lines, ocean all round.
- `node tools/walkthrough.mjs --page=/index.html` sends a bot to play the real game: trails, climbs, gate, swimming, physics.
- `src/wild/` holds the boars, dragon lizards, eagles and falcons: bodies, movement, minds and behaviour. `node tools/wild-check.mjs` tests them, `python3 tools/bake-wild.py` rebuilds their bodies.
- `python3 tools/bake-panther.py all` rebuilds the panther from the graphic.
- `vendor/` holds Three.js r180 and cannon-es, both under the MIT license.

Full ray tracing does not run at playable speed in a tablet browser. The game uses ray-marched clouds and light shafts, true mirror pictures for the water, ray-traced glass crystals that reflect their live surroundings, real-time shadows and a baked light map in its place.
