// The panther's body: baked skinned meshes (assets/panther.bin, made by tools/bake-panther.py) + the user's graphic as its UV-mapped coat.
import * as THREE from 'three';
import { buildSkeleton, BONES, BONE_INDEX } from './skeleton.js';
import { patch } from '../core/shaderlib.js';
import { createWhiskers } from './whiskers.js';
import { createEyes, LID } from './eyes.js';
import { createTongue, JOINTS } from './tongue.js';
import { loadCoat, coatShader, SKIN } from './coat.js';

function parse(buf) {
  if (ArrayBuffer.isView(buf)) buf = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  const dv = new DataView(buf); if (dv.getUint32(0, true) !== 0x544e4150) throw new Error('panther.bin: bad header');
  const jl = dv.getUint32(4, true), head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 8, jl))), base = 8 + jl, out = { eye: head.eye };
  if (head.bones.length > BONES.length || head.bones.some((n, i) => n !== BONES[i][0])) console.warn('panther.bin was baked for another bone table: run tools/bake-panther.py');
  for (const m of head.meshes) {
    const g = new THREE.BufferGeometry(), n = m.nv, q = new Uint16Array(buf, base + m.pos, n * 3), P = new Float32Array(n * 3), o = new Int16Array(buf, base + m.nor, n * 2), N = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      for (let k = 0; k < 3; k++) P[i * 3 + k] = m.lo[k] + (q[i * 3 + k] / 65535) * (m.hi[k] - m.lo[k]);
      let x = o[i * 2] / 32767, y = o[i * 2 + 1] / 32767; const z = 1 - Math.abs(x) - Math.abs(y), t = Math.max(-z, 0); x += x >= 0 ? -t : t; y += y >= 0 ? -t : t; const l = 1 / Math.hypot(x, y, z); N[i * 3] = x * l; N[i * 3 + 1] = y * l; N[i * 3 + 2] = z * l;
    }
    g.setAttribute('position', new THREE.BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.BufferAttribute(N, 3));
    g.setAttribute('skinIndex', new THREE.BufferAttribute(new Uint8Array(buf, base + m.si, n * 4), 4)); g.setAttribute('skinWeight', new THREE.BufferAttribute(new Uint8Array(buf, base + m.sw, n * 4), 4, true));
    if (m.uv !== undefined) g.setAttribute('uv', new THREE.BufferAttribute(new Uint16Array(buf, base + m.uv, n * 2), 2, true));
    if (m.ao !== undefined) g.setAttribute('aBake', new THREE.BufferAttribute(new Uint8Array(buf, base + m.ao, n), 1, true));
    if (m.col !== undefined) { const c = new Uint8Array(buf, base + m.col, n * 3), C = new Float32Array(n * 3); for (let i = 0; i < n * 3; i++) C[i] = Math.pow(c[i] / 255, 2.2); g.setAttribute('color', new THREE.BufferAttribute(C, 3)); }
    g.setIndex(new THREE.BufferAttribute(new (m.wide ? Uint32Array : Uint16Array)(buf, base + m.idx, m.ni), 1));
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.45, -0.15), 1.9); g.boundingBox = new THREE.Box3(new THREE.Vector3(-1.2, -0.8, -1.8), new THREE.Vector3(1.2, 1.7, 1.6)); out[m.name] = g;
  }
  return out;
}
/** Drops every connected piece of the baked mouth parts that hangs on one of these bones (the old stiff tongue, the old lids). */
function strip(geo, names) {
  const I = geo.index.array, si = geo.attributes.skinIndex, sw = geo.attributes.skinWeight, n = si.count, up = Int32Array.from({ length: n }, (_, i) => i), find = (i) => { while (up[i] !== i) i = up[i] = up[up[i]]; return i; };
  for (let i = 0; i < I.length; i += 3) { const a = find(I[i]); up[find(I[i + 1])] = a; up[find(I[i + 2])] = a; }
  const T = new Set(names.map((j) => BONE_INDEX[j])), bad = new Set(); for (let i = 0; i < n; i++) for (let k = 0; k < 4; k++) if (sw.getComponent(i, k) > 0.2 && T.has(si.getComponent(i, k))) bad.add(find(i));
  const out = []; for (let i = 0; i < I.length; i += 3) if (!bad.has(find(I[i]))) out.push(I[i], I[i + 1], I[i + 2]); geo.setIndex(new THREE.BufferAttribute(new Uint16Array(out), 1));
}
/** Tiling short-fur normal map. The atlas charts are laid out with the hair flow along +u, so streaks run along u. */
function furNormal(rand, S = 256) {
  const h = new Float32Array(S * S);
  for (let i = 0; i < 7600; i++) { // overlapping tapered hairs
    const x0 = rand() * S, y0 = rand() * S, L = 22 + rand() * 34, a = (rand() - 0.5) * 0.22, c = (rand() - 0.5) * 0.012, v = 0.35 + rand() * 0.65;
    for (let s = 0; s < L; s++) { const x = (x0 + s) & (S - 1), yy = y0 + a * s + c * s * s, y = Math.floor(yy), f = yy - y, e = v * Math.sin((Math.PI * (s + 1)) / (L + 1)) ** 0.7; const p = ((y & (S - 1)) * S + x), q = (((y + 1) & (S - 1)) * S + x); h[p] = Math.max(h[p], e * (1 - f)); h[q] = Math.max(h[q], e * f); }
  }
  const d = new Uint8Array(S * S * 4);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { const g = (X, Y) => h[((Y & (S - 1)) * S) + (X & (S - 1))]; const dx = (g(x - 1, y) - g(x + 1, y)) * 0.9, dy = (g(x, y - 1) - g(x, y + 1)) * 0.9, l = 1 / Math.hypot(dx, dy, 1), o = (y * S + x) * 4; d[o] = (dx * l * 0.5 + 0.5) * 255; d[o + 1] = (dy * l * 0.5 + 0.5) * 255; d[o + 2] = (l * 0.5 + 0.5) * 255; d[o + 3] = h[y * S + x] * 255; }
  const t = new THREE.DataTexture(d, S, S); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.generateMipmaps = true; t.anisotropy = 4; t.needsUpdate = true; return t;
}

export async function createPantherModel(ctx) {
  ctx.asset ??= async (n) => (await fetch('/assets/' + n)).arrayBuffer();
  const [bin, look] = await Promise.all([ctx.asset('panther.bin'), loadCoat(ctx)]);
  const G = parse(bin), map = look.map; const { bones, skeleton } = buildSkeleton(), U = ctx.uniforms;
  const fur = furNormal(ctx.rng ? ctx.rng(77) : Math.random); 

  /** Tunables shared with the shaders. */
  const uni = { uRim: { value: new THREE.Color(0.10, 0.55, 1.0) }, uRimPow: { value: 0.55 }, uGlow: { value: 0.0 }, uFurTex: { value: fur }, uUnder: { value: 0 }, uSkin: { value: SKIN }, uNight: U.uNight, uSunDirP: U.uSunDir };
  // --- coat
  const material = new THREE.MeshPhysicalMaterial({ side: THREE.DoubleSide, map, normalMap: look.relief, normalScale: new THREE.Vector2(1, 1), roughness: 0.54, metalness: 0, sheen: 0.55, sheenRoughness: 0.42, sheenColor: new THREE.Color(0.10, 0.42, 0.85), clearcoat: 0.16, clearcoatRoughness: 0.42, envMapIntensity: 1 });
  patch(material, 'pantherCoat', uni, (s) => {
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute float aBake; varying float vBake; uniform float uUnder;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvBake=aBake; transformed-=objectNormal*.0009*uUnder; // under grown fur the skin sits a hair lower, so its finer mesh never pokes through\n');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vBake; uniform vec3 uRim; uniform float uRimPow,uGlow,uNight,uUnder; uniform vec3 uSkin; uniform sampler2D uFurTex;')
      .replace('#include <aomap_fragment>', `#include <aomap_fragment>
        { float ao=vBake; reflectedLight.indirectDiffuse*=ao; reflectedLight.directDiffuse*=mix(1.,ao,.35); float nv=saturate(dot(normal,normalize(vViewPosition))); float so=saturate(pow(nv+ao,exp2(-16.*roughnessFactor-1.))-1.+ao); reflectedLight.indirectSpecular*=so; reflectedLight.directSpecular*=mix(1.,ao,.6); clearcoatSpecularIndirect*=so*ao; clearcoatSpecularDirect*=ao; sheenSpecularIndirect*=ao;
          // blue edge light: keeps the silhouette readable at dusk, fades in full sun
          vec3 wn=inverseTransformDirection(normal,viewMatrix); float fr=pow(1.-nv,3.2)*(.55+.45*wn.y); totalEmissiveRadiance+=uRim*fr*ao*uRimPow*(.22+.85*uNight)*(1.-.6*bareSkin)+diffuseColor.rgb*(uGlow+.11*uNight); }`);
    coatShader(s);
  });
  ctx.weatherize?.(material, { snow: 0.25 });
  const tier = () => { const low = ctx.quality?.tier === 'low', on = material.clearcoat > 0; if (low === on) { material.clearcoat = low ? 0 : 0.16; material.sheen = low ? 0 : 0.55; material.needsUpdate = true; } }; tier(); ctx.events?.on?.('quality', tier);
  // --- teeth, claws
  const hard = new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.32, clearcoat: 0.6, clearcoatRoughness: 0.18, side: THREE.DoubleSide });
  // --- eyes and tongue: made in code from the skeleton's joints, so they follow any head that is baked (eyes.js, tongue.js; face.js moves them)
  const eyes = createEyes(ctx, G.eye), tongue = createTongue(ctx); strip(G.parts, [...JOINTS, 'lidUpL', 'lidUpR', 'lidLoL', 'lidLoR']);

  const group = new THREE.Group(); group.name = 'panther'; group.add(bones.root); const meshes = {};
  const mk = (name, geo, mat, shadow) => { const m = new THREE.SkinnedMesh(geo, mat); m.name = 'panther-' + name; m.bind(skeleton, new THREE.Matrix4()); m.frustumCulled = false; m.castShadow = shadow; m.receiveShadow = shadow; group.add(m); meshes[name] = m; return m; };
  mk('body', G.lod0, material, false).receiveShadow = true; mk('parts', G.parts, hard, false); mk('eyes', eyes.geometry, eyes.material, false); mk('tongue', tongue.geometry, tongue.material, false); const whiskers = createWhiskers(ctx, { group, bones, geometry: G.whiskers }); meshes.whiskers = whiskers.mesh;
  // cheap shadow: a caster that always uses LOD1. Its draw range is opened only inside the shadow pass, so it costs nothing in the main pass.
  const sg = new THREE.BufferGeometry(); for (const k of ['position', 'skinIndex', 'skinWeight']) sg.setAttribute(k, G.lod1.attributes[k]); sg.setIndex(G.lod1.index); sg.boundingSphere = G.lod1.boundingSphere; sg.setDrawRange(0, 0);
  const sh = mk('shadow', sg, new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false }), true); sh.receiveShadow = false; sh.onBeforeShadow = () => sg.setDrawRange(0, Infinity); sh.onAfterShadow = () => sg.setDrawRange(0, 0);
  // High and Ultra swap in a body more than twice as fine for close views; it has a file of its own, fetched only there, and the plain one stands in until it arrives
  let lod = -1, fine = null, asked = false; const LODS = [G.lod0, G.lod1, G.lod2], FINE = new Set(['high', 'ultra']);
  const refine = () => { if (!asked && FINE.has(ctx.quality?.tier)) { asked = true; ctx.asset('panther-fine.bin').then((b) => { fine = parse(b).fine; const l = lod; lod = -1; api.setLOD(l); }).catch((e) => { asked = false; console.warn('fine body not loaded', e); }); } else if (lod === 0) { lod = -1; api.setLOD(0); } };
  const setLOD = (i) => { i = Math.max(0, Math.min(2, i | 0)); if (i === lod) return; lod = i; meshes.body.geometry = i === 0 && fine && FINE.has(ctx.quality?.tier) ? fine : LODS[i]; meshes.parts.visible = i < 2; }; setLOD(0);
  const api = { group, bones, skeleton, meshes, material, eyes, tongue, whiskers, uniforms: uni, geometries: G, hair: look.hair, setLOD, get lod() { return lod; },
    /** Lid angles that fully close the eye: bones.lidUpL/R.rotation.x = LID_CLOSE.up * k, lidLoL/R.rotation.x = LID_CLOSE.lo * k. */
    LID_CLOSE: { up: LID.closeUp, lo: LID.closeLo },
    update(dt) { if (ctx.camera) whiskers.update(dt); } };
  refine(); ctx.events?.on?.('quality', refine); return api;
}
