// Coral's coat, baked from her dense sculpt (tools/sculpt): about ten million sculpted points and seven million hairs on each side.
//   coral-coat-<size>.webp    colour, one hair at a time, shaded in the hollows
//   coral-relief-<size>.jpg   R,G = tangent-space normal xy, B = roughness
//   coral-hair-1024.webp      her blues alone, with no hairs or shading drawn in: every strand of the fur takes its colour from here (fur.js)
// Under grown fur her skin is one solid dark panther tone (SKIN, uUnder); without fur the painted coat above shows, so she is never bare.
// Phones and tablets hold the 2048 set (1024 relief on the low tier). A computer on the high tier swaps in 4096 after the game has started.
import * as THREE from 'three';

/** Panther skin, linear colour. uUnder: 0 = painted coat, 1 = dark skin (fur.js sets it as the fur grows). */
export const SKIN = new THREE.Vector3(0.015, 0.0165, 0.022);
const TYPE = { webp: 'image/webp', jpg: 'image/jpeg' };
const bitmap = async (ctx, name) => createImageBitmap(new Blob([await ctx.asset(name)], { type: TYPE[name.split('.').pop()] }), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
function texture(bmp, renderer, srgb) { const t = new THREE.Texture(bmp); t.flipY = false; t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy()); t.needsUpdate = true; return t; }
const swap = (t, bmp) => { t.image?.close?.(); t.dispose(); t.image = bmp; t.needsUpdate = true; }; // same Texture object, so everything that uses it follows

/** -> { map, relief, hair } */
export async function loadCoat(ctx) {
  const low = ctx.quality?.tier === 'low', touch = globalThis.matchMedia?.('(pointer: coarse)').matches ?? true, reliefName = (s) => `coral-relief-${s}.jpg`;
  const [a, b, h] = await Promise.all([bitmap(ctx, 'coral-coat-2048.webp'), bitmap(ctx, reliefName(low ? 1024 : 2048)), bitmap(ctx, 'coral-hair-1024.webp')]);
  const look = { map: texture(a, ctx.renderer, true), relief: texture(b, ctx.renderer, false), hair: texture(h, ctx.renderer, true) }; let have = low ? 1 : 2, busy = false;
  const step = async () => { // finer relief when the tier goes up; never the other way, so nothing pops
    const tier = ctx.quality?.tier, want = tier === 'high' && !touch && ctx.renderer.capabilities.maxTextureSize >= 4096 ? 4 : tier === 'low' ? 1 : 2; if (busy || want <= have) return; busy = true;
    try { const [r, c] = await Promise.all([bitmap(ctx, reliefName(want * 1024)), want === 4 ? bitmap(ctx, 'coral-coat-4096.webp') : null]); swap(look.relief, r); if (c) swap(look.map, c); have = want; } catch { /* keep the set we have */ } busy = false; };
  ctx.events?.on?.('quality', step); setTimeout(step, 4000); return look;
}

/** Shader part: call inside the coat material's patch. Needs material.normalMap = look.relief, the tiling hair map as uFurTex, uUnder and uSkin. */
export function coatShader(s) {
  s.fragmentShader = s.fragmentShader.replace('#include <normal_fragment_maps>', `
      { vec2 rel=relief.xy*2.-1., hair=hairs.xy*2.-1.; // sculpted relief, plus finer hairs than the map can hold
        vec2 xy=rel*normalScale+hair*.20; normal=normalize(tbn*vec3(xy,sqrt(max(.04,1.-dot(rel,rel))))); }`)
    .replace('#include <clearcoat_normal_fragment_maps>', `#ifdef USE_CLEARCOAT
        clearcoatNormal=normalize(mix(nonPerturbedNormal,normal,.8)); // the gloss breaks up on the hairs
      #endif`)
    .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        vec4 relief=texture2D(normalMap,vNormalMapUv), hairs=texture2D(uFurTex,vNormalMapUv*22.); // three lookups in all, as before the sculpt
        roughnessFactor*=relief.b*(1.92-.36*hairs.a); diffuseColor.rgb*=(.84+.20*hairs.a)*mix(.80,1.,smoothstep(.25,.85,vBake));`)
    .replace('#include <map_fragment>', `#include <map_fragment>
        float bareSkin=uUnder*(1.-smoothstep(.02,.06,diffuseColor.r-diffuseColor.b*.8)); // everywhere but the pink of lips and gums
        diffuseColor.rgb=mix(diffuseColor.rgb,uSkin,bareSkin);`)
    .replace('#include <lights_physical_fragment>', `#include <lights_physical_fragment>
      #ifdef USE_SHEEN
        material.sheenColor*=1.-.9*bareSkin;
      #endif`);
}
