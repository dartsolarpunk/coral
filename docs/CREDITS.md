# Credits and sources

## People
- **DART Meadow Studio**: concept and direction. Every texture in the game is made in its own code or baked from the studio's panther graphic.
- **drymeadow**: soundtrack (`assets/music`).

## Code by others
- [three.js](https://threejs.org) r180 and [cannon-es](https://github.com/pmndrs/cannon-es), both MIT, in `vendor/`.
- The strand solver of Coral's fur is adapted from the studio's own Journey of the Skyboard.

## Surfaces with depth (`src/core/relief.js`, `src/core/surfaces.js`, ground, rocks, bark, plane)
The idea came from a Blender add-on. The code was written for this game from published descriptions. No line, shader or image was copied from any of these.

| Source | What it gave |
|---|---|
| [**Parallax Node** 1.1.3](https://extensions.blender.org/add-ons/parallax-node/) by multlabs, Blender add-on, GPL-3.0-or-later | the inspiration: give flat surfaces depth with a height map inside the material. Its code was neither copied nor translated, because the game is not under the GPL |
| Tutorial video on displacement maps by FoxVentus, supplied by the studio | reference for the look: which channels a material needs (colour, height, normal, roughness) |
| T. Kaneko and others, "Detailed Shape Representation with Parallax Mapping", ICAT 2001 | shifting a texture by its height as the view moves |
| F. Policarpo, M. Oliveira, J. Comba, "[Real-Time Relief Mapping on Arbitrary Polygonal Surfaces](https://www.inf.ufrgs.br/~oliveira/RTM.html)", I3D 2005 | walking the view ray through a height map, and grooves that cut the outline |
| N. Tatarchuk, "Dynamic Parallax Occlusion Mapping with Approximate Soft Shadows", I3D 2006 | shadows inside the relief, and fewer steps where nobody can tell |
| A. Riccardi, "Contact Refinement Parallax Mapping" | big steps first, then small ones where the ray went under |
| M. Mikkelsen, "Bump Mapping Unparametrized Surfaces on the GPU", 2010 | bumps from a height alone, with no tangents stored in the mesh |

## Coral's body and coat (`tools/bake-panther.py`, `tools/sculpt`, `src/panther/fur*.js`)
Sculpted in code for this game. The pictures below were looked at for shape and look only: no pixel, mesh or file of theirs is in the game.

| Source | What it gave |
|---|---|
| Panther pictures and the 15 second animation supplied by DART Meadow Studio | the target: build of a female panther, pointed ears, icy blue eyes, sleek short coat |
| "[African Leopard Chitwa South Africa Luca Galuzzi 2004](https://commons.wikimedia.org/wiki/File:African_Leopard_Chitwa_South_Africa_Luca_Galuzzi_2004.JPG)" by Luca Galuzzi, www.galuzzi.it, CC BY-SA 2.5 | proportions of a leopard's head |
| "Black Leopard (14755011224)" by Smudge 9000 on Flickr, Wikimedia Commons, CC BY-SA 2.0 | muzzle, whisker pads and brow |
| Video tutorial "Create Any Fur in Blender! Part 1: Grooming", from a recording supplied by the studio, seen as stills without sound; its maker's name was not readable enough to print here | the way of working: comb the hair by region, and build the coat as a dense underfur with longer guard hairs over it |
| J. Kajiya, T. Kay, "Rendering Fur with Three Dimensional Textures", SIGGRAPH 1989 | the sheen across the hairs |
