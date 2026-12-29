# Coral's dense sculpt

Made in code from her own game model, so she keeps her shape, skeleton and moves. `assets/panther.bin` is not changed.

    pip install numpy scipy pillow        # g++ and node are needed too
    python3 tools/sculpt/sculpt.py 4096 /tmp/coral-sculpt    # about 2 min; 2048 = quick preview
    python3 tools/sculpt/export.py /tmp/coral-sculpt /tmp/coral-sculpt
    cp /tmp/coral-sculpt/coral-* assets/

- `sculpt.py`: ten million sculpted points on her left half (one per texel), mirrored to the right. Muscles, tendons, skin folds, whisker beds, nose and pad leather. `line([...], width, height)` adds a ridge or groove; heights are in metres.
- `strands.cpp`: about 7 million hairs a side, laid in locks along the lie of the coat and carried across the seams of the UV atlas.
- `export.py`: colour, normal and roughness maps at 4096, 2048 and 1024.
- `src/panther/coat.js`: loads them by quality tier and holds the shader part. `src/panther/model.js` has the only hooks: `loadCoat`, `coatShader`, `normalMap: look.relief`.

Colours start from `assets/panther-color.webp`, so change the pattern there (tools/bake-panther.py) and run the sculpt again. The new maps keep the old UV layout: if the UVs or the body mesh change, run it again too.
