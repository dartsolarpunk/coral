# Coral's dense sculpt

Made in code from her own game model (`tools/bake-panther.py`), so she keeps her skeleton and moves.

    pip install numpy scipy pillow        # g++ and node are needed too
    python3 tools/bake-panther.py all     # only after a shape, UV or pattern change; also needs scikit-image; about 2 min
    python3 tools/sculpt/sculpt.py 4096 /tmp/coral-sculpt    # about 2 min; 2048 = quick preview
    python3 tools/sculpt/export.py /tmp/coral-sculpt /tmp/coral-sculpt
    cp /tmp/coral-sculpt/coral-* assets/

- `sculpt.py`: ten million sculpted points on her left half (one per texel), mirrored to the right. Muscles, tendons, skin folds, whisker beds, nose and pad leather. `line([...], width, height)` adds a ridge or groove; heights are in metres.
- `strands.cpp`: about 7 million hairs a side, laid in locks along the lie of the coat and carried across the seams of the UV atlas.
- `export.py`: colour, normal and roughness maps at 4096, 2048 and 1024.
- `src/panther/coat.js`: loads them by quality tier and holds the shader part. `src/panther/model.js` has the only hooks: `loadCoat`, `coatShader`, `normalMap: look.relief`.

Colours start from `assets/panther-color.webp`, so change the pattern there (tools/bake-panther.py) and run the sculpt again. If the UVs or the body mesh change, run it again too: `panther.bin` and the `coral-*` maps only fit each other when they come from the same bake.

## Her head

`head()` in `tools/bake-panther.py` holds the shape: broad skull, heavy brow, full cheeks, square muzzle, strong jaw, pointed ears (`EAR` is the left ear's axis, facing, side and root; `HT` and `W0` are its height and half width). The eye centres, lip line, mouth cavity, jaw pivot and teeth must stay where the skeleton expects them. `sizing()` spends most of the triangles in the head. The nose leather outline is in both `noseleather()` and `sculpt.py` (`hw`): change them together.
