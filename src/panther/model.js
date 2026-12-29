// The panther's body: baked skinned meshes (assets/panther.bin, made by tools/bake-panther.py) + the user's graphic as its UV-mapped coat.
import * as THREE from 'three';
import { buildSkeleton, BONES } from './skeleton.js';
import { patch } from '../core/shaderlib.js';

function parse(buf) {
  if (ArrayBuffer.isView(buf)) buf = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  const dv = new DataView(buf); if (dv.getUint32(0, true) !== 0x544e4150) throw new Error('panther.bin: bad header');
  const jl = dv.getUint32(4, true), head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 8, jl))), base = 8 + jl, out = { eye: head.eye };
  if (head.bones.length !== BONES.length || head.bones.some((n, i) => n !== BONES[i][0])) console.warn('panther.bin was baked for another bone table: run tools/bake-panther.py');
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
    g.setIndex(new THREE.BufferAttribute(new Uint16Array(buf, base + m.idx, m.ni), 1));
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.45, -0.15), 1.9); g.boundingBox = new THREE.Box3(new THREE.Vector3(-1.2, -0.8, -1.8), new THREE.Vector3(1.2, 1.7, 1.6)); out[m.name] = g;
  }
  return out;
}
async function coat(buf, renderer) {
  const bmp = await createImageBitmap(new Blob([buf], { type: 'image/webp' }), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const t = new THREE.Texture(bmp); t.flipY = false; t.colorSpace = THREE.SRGBColorSpace; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy()); t.needsUpdate = true; return t;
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
  const [bin, webp] = await Promise.all([ctx.asset('panther.bin'), ctx.asset('panther-color.webp')]);
  const G = parse(bin), map = await coat(webp, ctx.renderer); const { bones, skeleton } = buildSkeleton(), U = ctx.uniforms;
  const fur = furNormal(ctx.rng ? ctx.rng(77) : Math.random); fur.repeat.set(22, 22);

  /** Tunables shared with the shaders. */
  const uni = { uRim: { value: new THREE.Color(0.10, 0.55, 1.0) }, uRimPow: { value: 0.55 }, uGlow: { value: 0.0 }, uFurTex: { value: fur }, uNight: U.uNight, uSunDirP: U.uSunDir };
  // --- coat
  const material = new THREE.MeshPhysicalMaterial({ side: THREE.DoubleSide, map, normalMap: fur, normalScale: new THREE.Vector2(0.42, 0.42), roughness: 0.54, metalness: 0, sheen: 0.55, sheenRoughness: 0.42, sheenColor: new THREE.Color(0.10, 0.42, 0.85), clearcoat: 0.16, clearcoatRoughness: 0.42, envMapIntensity: 1 });
  patch(material, 'pantherCoat', uni, (s) => {
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute float aBake; varying float vBake;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvBake=aBake;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vBake; uniform vec3 uRim; uniform float uRimPow,uGlow,uNight; uniform sampler2D uFurTex;')
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        float furH=texture2D(uFurTex,vNormalMapUv).a; roughnessFactor*=1.2-.45*furH; diffuseColor.rgb*=(.74+.34*furH)*mix(.80,1.,smoothstep(.25,.85,vBake));`)
      .replace('#include <aomap_fragment>', `#include <aomap_fragment>
        { float ao=vBake; reflectedLight.indirectDiffuse*=ao; reflectedLight.directDiffuse*=mix(1.,ao,.35); float nv=saturate(dot(normal,normalize(vViewPosition))); float so=saturate(pow(nv+ao,exp2(-16.*roughnessFactor-1.))-1.+ao); reflectedLight.indirectSpecular*=so; reflectedLight.directSpecular*=mix(1.,ao,.6); clearcoatSpecularIndirect*=so*ao; clearcoatSpecularDirect*=ao; sheenSpecularIndirect*=ao;
          // blue edge light: keeps the silhouette readable at dusk, fades in full sun
          vec3 wn=inverseTransformDirection(normal,viewMatrix); float fr=pow(1.-nv,3.2)*(.55+.45*wn.y); totalEmissiveRadiance+=uRim*fr*ao*uRimPow*(.22+.85*uNight)+diffuseColor.rgb*(uGlow+.11*uNight); }`);
  });
  ctx.weatherize?.(material, { snow: 0.25 });
  const tier = () => { const low = ctx.quality?.tier === 'low', on = material.clearcoat > 0; if (low === on) { material.clearcoat = low ? 0 : 0.16; material.sheen = low ? 0 : 0.55; material.needsUpdate = true; } }; tier(); ctx.events?.on?.('quality', tier);
  // --- teeth, claws, tongue, lids
  const hard = new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.32, clearcoat: 0.6, clearcoatRoughness: 0.18, side: THREE.DoubleSide });
  // --- eyes: iris painted in the shader on the plane behind the cornea, with parallax
  const eye = new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.25, clearcoat: 1, clearcoatRoughness: 0.02, envMapIntensity: 1.3 });
  const eyeU = { uNight: U.uNight, uPupil: { value: 0.25 }, uIris: { value: new THREE.Color(1.0, 0.56, 0.05) }, uIris2: { value: new THREE.Color(0.72, 0.86, 0.10) } };
  patch(eye, 'pantherEye', eyeU, (s) => {
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vEye; varying vec3 vEyeV;').replace('#include <project_vertex>', '#include <project_vertex>\nvEye=uv*2.-1.; { vec3 vd=normalize(-mvPosition.xyz); mat4 bm=bindMatrixInverse*getBoneMatrix(skinIndex.x)*bindMatrix; vec3 ov=normalize(transpose(mat3(modelViewMatrix)*mat3(bm))*vd); vEyeV=ov; }').replace('#include <uv_vertex>', '#include <uv_vertex>');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
      varying vec2 vEye; varying vec3 vEyeV; uniform float uNight,uPupil; uniform vec3 uIris,uIris2; float eyeShine; float eH(vec2 p){vec3 q=fract(vec3(p.xyx)*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);} float eN(float a,float b){vec2 p=vec2(a,b),i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(eH(i),eH(i+vec2(1,0)),f.x),mix(eH(i+vec2(0,1)),eH(i+vec2(1,1)),f.x),f.y);}`)
      .replace('#include <map_fragment>', `
        { vec2 e=vEye*2.62; e+=clamp(vEyeV.xy,-1.,1.)*vec2(.10,.10)*smoothstep(1.05,.2,length(e)); // iris edge = 1
          float r=length(e),a=atan(e.y,e.x); vec2 pe=vec2(e.x/mix(.42,1.05,uPupil),e.y); float pr=length(pe)/mix(.42,.74,uPupil); float pup=smoothstep(.92,1.04,pr);
          float fib=eN(a*14.,r*3.)*.55+eN(a*37.,r*5.+9.)*.45; fib=.55+.75*fib; float t=smoothstep(.25,1.,r);
          vec3 iris=mix(uIris2,uIris,smoothstep(.30,.72,r+.12*fib))*fib*mix(1.25,.55,t*t); iris*=.65+.6*smoothstep(-.8,.7,-e.y); float limb=smoothstep(.84,1.0,r); vec3 scl=vec3(.10,.09,.085); vec3 c=mix(vec3(.004),iris,pup); c=mix(c,vec3(.006,.007,.010),limb); c=mix(c,scl,smoothstep(1.02,1.16,r)); diffuseColor.rgb=c; eyeShine=(1.-pup)*(1.-limb); }`)
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n totalEmissiveRadiance+=diffuseColor.rgb*(.16+.7*uNight)+vec3(.55,.95,.45)*eyeShine*uNight*.4; // tapetum: the pupil itself shines at night');
  });
  const wmat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, emissive: 0x9fd8ff, emissiveIntensity: 0.12, transparent: true, opacity: 0.8, depthWrite: false });

  const group = new THREE.Group(); group.name = 'panther'; group.add(bones.root); const meshes = {};
  const mk = (name, geo, mat, shadow) => { const m = new THREE.SkinnedMesh(geo, mat); m.name = 'panther-' + name; m.bind(skeleton, new THREE.Matrix4()); m.frustumCulled = false; m.castShadow = shadow; m.receiveShadow = shadow; group.add(m); meshes[name] = m; return m; };
  mk('body', G.lod0, material, false).receiveShadow = true; mk('parts', G.parts, hard, false); mk('eyes', G.eyes, eye, false); mk('whiskers', G.whiskers, wmat, false);
  // cheap shadow: a caster that always uses LOD1. Its draw range is opened only inside the shadow pass, so it costs nothing in the main pass.
  const sg = new THREE.BufferGeometry(); for (const k of ['position', 'skinIndex', 'skinWeight']) sg.setAttribute(k, G.lod1.attributes[k]); sg.setIndex(G.lod1.index); sg.boundingSphere = G.lod1.boundingSphere; sg.setDrawRange(0, 0);
  const sh = mk('shadow', sg, new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false }), true); sh.receiveShadow = false; sh.onBeforeShadow = () => sg.setDrawRange(0, Infinity); sh.onAfterShadow = () => sg.setDrawRange(0, 0);
  let lod = -1; const LODS = [G.lod0, G.lod1, G.lod2];
  const setLOD = (i) => { i = Math.max(0, Math.min(2, i | 0)); if (i === lod) return; lod = i; meshes.body.geometry = LODS[i]; meshes.whiskers.visible = i === 0; meshes.parts.visible = i < 2; }; setLOD(0);
  const pupil = eyeU.uPupil, hp = new THREE.Vector3();
  return { group, bones, skeleton, meshes, material, eyeMaterial: eye, uniforms: { ...uni, ...eyeU }, geometries: G, setLOD, get lod() { return lod; },
    /** Lid angles that fully close the eye: bones.lidUpL/R.rotation.x = LID_CLOSE.up * k, lidLoL/R.rotation.x = LID_CLOSE.lo * k. */
    LID_CLOSE: { up: 0.72, lo: -0.36 },
    update(dt) { const want = 0.25 + 0.4 * (ctx.env?.night ?? 0); pupil.value += (want - pupil.value) * Math.min(1, dt * 1.5);
      const d = ctx.camera ? hp.setFromMatrixPosition(bones.head.matrixWorld).distanceTo(ctx.camera.position) * Math.tan((ctx.camera.fov * Math.PI) / 360) : 1; wmat.opacity = 0.85 * THREE.MathUtils.clamp((0.6 - d) / 0.25, 0, 1); meshes.whiskers.visible = lod === 0 && wmat.opacity > 0.02; } };
}
