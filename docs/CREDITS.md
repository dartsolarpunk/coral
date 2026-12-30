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
