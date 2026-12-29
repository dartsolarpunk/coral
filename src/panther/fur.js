// The panther's coat: short, silky fur with physics.
//  - GUIDE STRANDS: a few hundred hairs spread over the body, each simulated on the CPU as a chain of 24 segments. They feel gravity, wind,
//    the panther's own speed and jolts, rain and water, and they collide with the skin, the panther's other body parts, the ground, trees, rocks
//    and loose objects. Neighbouring guides rub and push on each other, so the coat keeps its volume.
//  - CHILDREN: every drawn hair is made of the same 24 segments. The fur mesh is drawn 24 times, once per segment, and each vertex follows its
//    three nearest guides at that segment. A real hair is about 0.06 mm wide, far under a pixel, so hairs are blended by how much of a pixel they cover.
import * as THREE from 'three';
import { BONES, BONE_INDEX } from './skeleton.js';
import { patch } from '../core/shaderlib.js';
import { clamp, smoothstep } from '../core/util.js';

export const SEG = 24;
const TIER = { low: { guides: 150, lod: 2 }, medium: { guides: 280, lod: 1 }, high: { guides: 420, lod: 1 } };

/** Hair length in metres by bone, short like a panther's. */
function boneLength(n) {
  if (/^tail/.test(n)) return +n.slice(4) > 8 ? 0.021 : 0.015; if (/^(head|brow|lip|lid|eye)/.test(n)) return 0.0075; if (/^jaw|^tongue/.test(n)) return 0.0065; if (/^ear/.test(n)) return 0.005;
  if (/^neck/.test(n)) return 0.017; if (/^(chest|spine|hips)/.test(n)) return 0.0155; if (/^(scapula|humerus|femur)/.test(n)) return 0.0145; if (/^(radius|tibia)/.test(n)) return 0.0105; if (/^(carpus|tarsus)/.test(n)) return 0.0075; if (/^[fh]\d|^dew|Toe/.test(n)) return 0.005; return 0.013;
}
/** Which way the hair lies for each bone: nose to tail on the trunk, down the limbs, out along the tail. */
function boneComb(i) {
  const [n, , x, y, z] = BONES[i]; if (/^(hips|spine|chest|neck|root)/.test(n)) return [0, n === 'chest' ? -0.35 : -0.16, -1]; if (/^ear/.test(n)) return [0, 1, -0.25]; if (/^(head|jaw|brow|lip|lid|eye|tongue)/.test(n)) return [0, -0.12, -1];
  const c = BONES.find((b) => b[1] === n && !/^dew/.test(b[0])); if (!c) { const p = BONES[BONE_INDEX[BONES[i][1]]]; return [x - p[2], y - p[3], z - p[4]]; } return [c[2] - x, c[3] - y, c[4] - z];
}
const LEN = BONES.map((b) => boneLength(b[0])), COMB = BONES.map((_, i) => { const d = boneComb(i), l = Math.hypot(...d) || 1; return d.map((v) => v / l); });

/** Rest curve of a unit-length hair: rises from the skin, then lies back. h = height above the skin, t = distance along the comb. */
const REST_H = new Float32Array(SEG + 1), REST_T = new Float32Array(SEG + 1); for (let k = 1; k <= SEG; k++) { const s = (k - 0.5) / SEG, a = 0.98 - 0.72 * Math.pow(s, 0.8); REST_H[k] = REST_H[k - 1] + Math.sin(a) / SEG; REST_T[k] = REST_T[k - 1] + Math.cos(a) / SEG; }

/** Per-vertex hair length and comb direction in the rest pose. */
function groom(geo, eyes) {
  const P = geo.attributes.position, N = geo.attributes.normal, si = geo.attributes.skinIndex, sw = geo.attributes.skinWeight, ao = geo.attributes.aBake, n = P.count, len = new Float32Array(n), comb = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    let L = 0, x = 0, y = 0, z = 0; for (let k = 0; k < 4; k++) { const w = sw.getComponent(i, k), b = si.getComponent(i, k); if (!w) continue; L += w * LEN[b]; x += w * COMB[b][0]; y += w * COMB[b][1]; z += w * COMB[b][2]; }
    const px = P.getX(i), py = P.getY(i), pz = P.getZ(i), nx = N.getX(i), ny = N.getY(i), nz = N.getZ(i), d = x * nx + y * ny + z * nz; x -= d * nx; y -= d * ny; z -= d * nz; let l = Math.hypot(x, y, z); if (l < 1e-3) { x = 0; y = -1 + ny * ny; z = ny * nz; x = ny * nx; l = Math.hypot(x, y, z) || 1; } comb[i * 3] = x / l; comb[i * 3 + 1] = y / l; comb[i * 3 + 2] = z / l;
    const nose = Math.hypot(px, py - 0.7, (pz - 0.965) * 0.8); L *= 0.2 + 0.8 * smoothstep(0.03, 0.2, nose); L *= smoothstep(0.014, 0.03, nose); // shorter on the muzzle, none on the nose
    for (const e of eyes) L *= smoothstep(0.013, 0.027, Math.hypot(Math.abs(px) - e[0], py - e[1], pz - e[2]));
    if (ao) L *= smoothstep(0.12, 0.42, ao.getX(i)) * 0.85 + 0.15 * smoothstep(0.05, 0.12, ao.getX(i)); if (py < 0.03 && ny < -0.45) L = 0; // mouth and pads stay bare
    if (Math.abs(pz) < 0.35 && ny < -0.4 && py > 0.3) L *= 1.25; len[i] = L;
  }
  return { len, comb };
}
/** Strand map: r = how far up the hair still covers this texel, g = shade of the hair, b = clump map used when wet. */
function strandTexture(rand, S = 512) {
  const h = new Float32Array(S * S), g = new Float32Array(S * S).fill(0.5), c = new Float32Array(S * S), W = S - 1;
  for (let i = 0; i < S * S * 0.2; i++) { const x = rand() * S, y = rand() * S, H = 0.5 + 0.5 * Math.pow(rand(), 0.6), t = rand(), r = 0.75 + rand() * 0.55; for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) { const X = Math.floor(x) + a, Y = Math.floor(y) + b, d = Math.hypot(X + 0.5 - x, Y + 0.5 - y) / r, v = H * Math.sqrt(Math.max(0, 1 - d * d)), o = (Y & W) * S + (X & W); if (v > h[o]) { h[o] = v; g[o] = t; } } }
  for (let i = 0; i < 900; i++) { const x = rand() * S, y = rand() * S, r = 7 + rand() * 7; for (let b = -14; b <= 14; b++) for (let a = -14; a <= 14; a++) { const v = Math.max(0, 1 - Math.hypot(a, b) / r), o = ((Math.floor(y) + b) & W) * S + ((Math.floor(x) + a) & W); c[o] = Math.max(c[o], v); } }
  const d = new Uint8Array(S * S * 4); for (let i = 0; i < S * S; i++) { d[i * 4] = h[i] * 255; d[i * 4 + 1] = g[i] * 255; d[i * 4 + 2] = Math.sqrt(c[i]) * 255; d[i * 4 + 3] = 255; }
  const t = new THREE.DataTexture(d, S, S); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.generateMipmaps = true; t.anisotropy = 4; t.needsUpdate = true; return t;
}

export function createFur(ctx, { group, skeleton, bones, geometries: G, map }) {
  const rand = ctx.rng(4242), U = ctx.uniforms, eyes = [[0.05, 0.738, 0.842]]; let cfg = null, fur = null;
  const uni = { uGuide: { value: null }, uGuideN: { value: 1 }, uStrand: { value: strandTexture(rand) }, uStrandScale: { value: 6 }, uFurWet: { value: 0 }, uStep: { value: 1 / SEG }, uFurLen: { value: 1 } };
  const mat = new THREE.MeshStandardMaterial({ map, roughness: 0.62, metalness: 0, transparent: true, depthWrite: false });
  patch(mat, 'pantherFur', uni, (s) => {
    s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>
      attribute float aLayer; attribute vec4 aFur; attribute vec3 aGi; attribute vec3 aGw; uniform highp sampler2D uGuide; uniform float uFurLen; varying float vS; varying float vLen; varying vec3 vStrand;`)
      .replace('#include <skinning_vertex>', `#include <skinning_vertex>
        { int k=int(aLayer+.5); vS=aLayer/${SEG}.; float L=aFur.w*uFurLen; vLen=L; vec3 N=normalize(objectNormal), T=normalize((skinMatrix*vec4(aFur.xyz,0.)).xyz);
          ivec3 g=ivec3(aGi+.5); vec4 A=texelFetch(uGuide,ivec2(k,g.x),0)*aGw.x+texelFetch(uGuide,ivec2(k,g.y),0)*aGw.y+texelFetch(uGuide,ivec2(k,g.z),0)*aGw.z; vec4 R=texelFetch(uGuide,ivec2(k,0),0);
          vec3 off=(N*R.x+T*R.y+A.xyz)*L; float up=dot(off,N), lo=(.05+.10*vS)*L*vS; off+=N*max(0.,lo-up); // hair never goes into the skin it grows from
          transformed+=off+N*.0005; vStrand=normalize(normalMatrix*(T*(.55+.4*vS)+N*(.62-.42*vS)+A.xyz*1.2)); }`);
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vS,vLen; varying vec3 vStrand; uniform sampler2D uStrand; uniform float uStrandScale,uFurWet; vec3 furTint;')
      .replace('#include <map_fragment>', `
        if(vLen<.0009) discard; vec3 st=texture2D(uStrand,vMapUv*uStrandScale).rgb; float hair=st.r; if(uFurWet>.02) hair=mix(hair,hair*.45+.62*texture2D(uStrand,vMapUv*uStrandScale*.8).b,uFurWet);
        float cover=vS<.06?1.:smoothstep(vS-.16,vS+.10,hair*1.12)*(1.-.35*vS); if(cover<.03) discard; diffuseColor.a=cover;
        #include <map_fragment>
        diffuseColor.a=cover; furTint=diffuseColor.rgb; diffuseColor.rgb*=mix(.42,1.12,pow(vS,.7))*(.82+.36*st.g)*(1.-.42*uFurWet); `)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        #if NUM_DIR_LIGHTS > 0
        { // silk: two highlights running across the hair (Kajiya-Kay / Marschner style)
          vec3 l=directionalLights[0].direction, v=normalize(vViewPosition), hh=normalize(l+v), t=normalize(vStrand+normal*(st_shift-.5)*.22); float a=dot(t,hh), b=dot(normalize(vStrand+normal*(.12+.3*(st_shift-.5))),hh);
          float s1=pow(sqrt(max(0.,1.-a*a)),mix(110.,190.,uFurWet)), s2=pow(sqrt(max(0.,1.-b*b)),22.); float ndl=dot(normal,l), full=max(dot(BRDF_Lambert(diffuseColor.rgb)*directionalLights[0].color*max(ndl,0.),vec3(1.)),1e-4), lit=clamp(dot(reflectedLight.directDiffuse,vec3(1.))/full,0.,1.)*smoothstep(-.05,.35,ndl);
          vec3 lc=directionalLights[0].color*lit*(.25+.75*vS); reflectedLight.directSpecular+=lc*(vec3(.75,.9,1.)*s1*mix(.10,.26,uFurWet)+furTint*s2*.20); }
        #endif`)
      .replace('vec3 furTint;', 'vec3 furTint; float st_shift;').replace('furTint=diffuseColor.rgb;', 'furTint=diffuseColor.rgb; st_shift=st.g;');
  });
  ctx.weatherize(mat, { snow: 0.5, wet: 0.35 });

  // ---- the panther's own body as capsules, for fur that meets a leg, the belly, the tail or the chin
  const CAPS = []; const cap = (a, b, r, r2 = r) => bones[a] && bones[b] && CAPS.push({ a: bones[a], b: bones[b], r, r2, ia: BONE_INDEX[a], ib: BONE_INDEX[b], A: new THREE.Vector3(), B: new THREE.Vector3() });
  cap('hips', 'spine3', 0.115, 0.12); cap('spine3', 'chest', 0.125, 0.15); cap('neck1', 'head', 0.1, 0.075); cap('head', 'jaw', 0.07, 0.05);
  for (const s of ['L', 'R']) { cap('humerus' + s, 'radius' + s, 0.062, 0.048); cap('radius' + s, 'carpus' + s, 0.042, 0.03); cap('carpus' + s, 'handToe' + s, 0.031); cap('femur' + s, 'tibia' + s, 0.085, 0.058); cap('tibia' + s, 'tarsus' + s, 0.048, 0.028); cap('tarsus' + s, 'footToe' + s, 0.027); }
  for (let i = 1; i < 11; i += 2) cap('tail' + i, 'tail' + Math.min(11, i + 2), 0.026, 0.022);
  /** Body part of a bone: a guide ignores capsules of its own part and the parts it grows into. */
  const part = (i) => { const n = BONES[i][0], s = /R$/.test(n) ? 'R' : 'L'; if (/^tail/.test(n)) return 'tail' + (+n.slice(4) < 3 ? 'root' : ''); if (/^(scapula|humerus|radius|carpus|hand|f\d|dew)/.test(n)) return 'fore' + s; if (/^(femur|tibia|tarsus|foot|h\d)/.test(n)) return 'hind' + s; if (/^(neck|head|jaw|ear|eye|lid|brow|lip|tongue)/.test(n)) return 'head'; return 'trunk'; };
  const upper = (i) => /^(scapula|humerus|femur|tail1$|tail2$|neck1)/.test(BONES[i][0]);

  function build(tier) {
    cfg = TIER[tier] || TIER.medium; const src = cfg.lod === 2 ? G.lod2 : G.lod1, { len, comb } = groom(src, eyes), nv = src.attributes.position.count, P = src.attributes.position.array, N = src.attributes.normal.array, si = src.attributes.skinIndex, sw = src.attributes.skinWeight;
    // guides by farthest-point sampling, tighter where hair is long
    const cand = []; for (let i = 0; i < nv; i++) if (len[i] > 0.003) cand.push(i); const far = new Float32Array(cand.length).fill(1e9), ids = []; let cur = Math.floor(rand() * cand.length);
    for (let g = 0; g < Math.min(cfg.guides, cand.length); g++) { const v = cand[cur]; ids.push(v); let best = -1; for (let j = 0; j < cand.length; j++) { const w = cand[j], d = Math.hypot(P[w * 3] - P[v * 3], P[w * 3 + 1] - P[v * 3 + 1], P[w * 3 + 2] - P[v * 3 + 2]) + 0.05 * (1 - (N[w * 3] * N[v * 3] + N[w * 3 + 1] * N[v * 3 + 1] + N[w * 3 + 2] * N[v * 3 + 2])); if (d < far[j]) far[j] = d; if (far[j] > best) { best = far[j]; cur = j; } } }
    const n = ids.length, near = (p, q, skip, K) => { const out = []; for (let g = 0; g < n; g++) { if (g === skip) continue; const v = ids[g], dn = q[0] * N[v * 3] + q[1] * N[v * 3 + 1] + q[2] * N[v * 3 + 2], d = Math.hypot(p[0] - P[v * 3], p[1] - P[v * 3 + 1], p[2] - P[v * 3 + 2]) * (1 + 2.5 * (1 - dn)) + 1e-4; let k = out.length; while (k > 0 && out[k - 1][1] > d) k--; if (k < K) { out.splice(k, 0, [g, d]); if (out.length > K) out.pop(); } } return out; };
    const S = { n, L: new Float32Array(n), rp: new Float32Array(n * 3), rn: new Float32Array(n * 3), rc: new Float32Array(n * 3), bi: new Uint8Array(n * 4), bw: new Float32Array(n * 4), nb: new Int16Array(n * 4), q: new Float32Array(n * (SEG + 1) * 3), o: new Float32Array(n * (SEG + 1) * 3), w: new Float32Array(n * 3), v: new Float32Array(n * 3), wn: new Float32Array(n * 3), wc: new Float32Array(n * 3), pl: new Float32Array(n * 12), np: new Uint8Array(n), part: [], up: [], seed: new Float32Array(n), touch: new Float32Array(n), fresh: true };
    ids.forEach((v, g) => { S.L[g] = len[v]; S.seed[g] = rand() * 100; for (let k = 0; k < 3; k++) { S.rp[g * 3 + k] = P[v * 3 + k]; S.rn[g * 3 + k] = N[v * 3 + k]; S.rc[g * 3 + k] = comb[v * 3 + k]; } let top = 0, tw = -1; for (let k = 0; k < 4; k++) { S.bi[g * 4 + k] = si.getComponent(v, k); const w = (S.bw[g * 4 + k] = sw.getComponent(v, k)); if (w > tw) { tw = w; top = S.bi[g * 4 + k]; } } S.part.push(part(top)); S.up.push(upper(top)); near([P[v * 3], P[v * 3 + 1], P[v * 3 + 2]], [N[v * 3], N[v * 3 + 1], N[v * 3 + 2]], g, 4).forEach((e, k) => (S.nb[g * 4 + k] = e[0])); });
    // the drawn fur: one instance per segment, root to tip
    const g = new THREE.InstancedBufferGeometry(); for (const k of ['position', 'normal', 'uv', 'skinIndex', 'skinWeight', 'aBake']) g.setAttribute(k, src.attributes[k]); g.boundingSphere = src.boundingSphere;
    const af = new Float32Array(nv * 4), gi = new Float32Array(nv * 3), gw = new Float32Array(nv * 3); for (let i = 0; i < nv; i++) { af.set([comb[i * 3], comb[i * 3 + 1], comb[i * 3 + 2], len[i]], i * 4); if (len[i] < 0.0009) continue; const e = near([P[i * 3], P[i * 3 + 1], P[i * 3 + 2]], [N[i * 3], N[i * 3 + 1], N[i * 3 + 2]], -1, 3); let t = 0; e.forEach((q) => (t += q[2] = 1 / (q[1] * q[1] + 1e-5))); e.forEach((q, k) => { gi[i * 3 + k] = q[0] + 1; gw[i * 3 + k] = q[2] / t; }); }
    g.setAttribute('aFur', new THREE.BufferAttribute(af, 4)); g.setAttribute('aGi', new THREE.BufferAttribute(gi, 3)); g.setAttribute('aGw', new THREE.BufferAttribute(gw, 3));
    const idx = src.index.array, keep = []; for (let i = 0; i < idx.length; i += 3) if (len[idx[i]] + len[idx[i + 1]] + len[idx[i + 2]] > 0.003) keep.push(idx[i], idx[i + 1], idx[i + 2]); g.setIndex(new THREE.BufferAttribute(new Uint16Array(keep), 1));
    const ly = new Float32Array(SEG); for (let k = 0; k < SEG; k++) ly[k] = k + 1; g.setAttribute('aLayer', new THREE.InstancedBufferAttribute(ly, 1)); g.instanceCount = SEG; uni.uStrandScale.value = uvScale(src) / 0.17;
    const tex = new THREE.DataTexture(new Float32Array((SEG + 1) * (n + 1) * 4), SEG + 1, n + 1, THREE.RGBAFormat, THREE.FloatType); tex.minFilter = tex.magFilter = THREE.NearestFilter; for (let k = 0; k <= SEG; k++) { tex.image.data[k * 4] = REST_H[k]; tex.image.data[k * 4 + 1] = REST_T[k]; } tex.needsUpdate = true;
    if (fur) { group.remove(fur.mesh); fur.mesh.geometry.dispose(); fur.tex.dispose(); }
    const mesh = new THREE.SkinnedMesh(g, mat); mesh.name = 'panther-fur'; mesh.bind(skeleton, new THREE.Matrix4()); mesh.frustumCulled = false; mesh.receiveShadow = true; mesh.castShadow = false; group.add(mesh); uni.uGuide.value = tex; uni.uGuideN.value = n; fur = { mesh, tex, S, tris: keep.length / 3 };
  }
  /** Metres of skin per unit of texture space. */
  function uvScale(g) { const p = g.attributes.position, u = g.attributes.uv, ix = g.index.array; let A = 0, B = 0; const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(); for (let i = 0; i < ix.length; i += 3) { a.fromBufferAttribute(p, ix[i]); b.fromBufferAttribute(p, ix[i + 1]).sub(a); c.fromBufferAttribute(p, ix[i + 2]).sub(a); A += b.cross(c).length(); const x = u.getX(ix[i]), y = u.getY(ix[i]); B += Math.abs((u.getX(ix[i + 1]) - x) * (u.getY(ix[i + 2]) - y) - (u.getX(ix[i + 2]) - x) * (u.getY(ix[i + 1]) - y)); } return Math.sqrt(A / B); }

  const probe = new THREE.Vector3(), tmp = new THREE.Vector3(), nrm = new THREE.Vector3(), wind = new THREE.Vector3(), qi = new THREE.Quaternion(), qb = new THREE.Quaternion(), close = [], bodies = [], m3 = new THREE.Matrix3(), m4 = new THREE.Matrix4(); let wet = 0, on = true, acc = 0; const stats = { ms: 0, touching: 0, bend: 0 };
  /** Distance from a point to a loose body (spheres and boxes); fills nrm. */
  function bodyDistance(b, p) { let best = 1e9; for (let i = 0; i < b.shapes.length; i++) { const s = b.shapes[i], o = b.shapeOffsets[i]; qb.copy(b.quaternion); tmp.set(o.x, o.y, o.z).applyQuaternion(qb).add(b.position); if (s.halfExtents) { qb.invert(); const l = tmp.subVectors(p, tmp).applyQuaternion(qb), h = s.halfExtents, x = Math.abs(l.x) - h.x, y = Math.abs(l.y) - h.y, z = Math.abs(l.z) - h.z, d = Math.hypot(Math.max(x, 0), Math.max(y, 0), Math.max(z, 0)) + Math.min(Math.max(x, y, z), 0); if (d < best) { best = d; if (x > y && x > z) nrm.set(Math.sign(l.x), 0, 0); else if (y > z) nrm.set(0, Math.sign(l.y), 0); else nrm.set(0, 0, Math.sign(l.z)); nrm.applyQuaternion(qb.invert()); } } else if (s.radius) { const d = p.distanceTo(tmp) - s.radius; if (d < best) { best = d; nrm.subVectors(p, tmp).normalize(); } } } return best; }

  function simulate(dt) {
    const { S, tex } = fur, { n, q, o, w, v, wn, wc, L, pl, np, nb } = S, M = skeleton.boneMatrices, P = ctx.player, ph = ctx.physics, out = tex.image.data, inv = 1 / dt, h60 = Math.min(2.5, dt * 60), row = (SEG + 1) * 3;
    // roots follow the skin
    for (let g = 0; g < n; g++) { let x = 0, y = 0, z = 0, a = 0, b = 0, c = 0, d = 0, e = 0, f = 0; const i = g * 3, X = S.rp[i], Y = S.rp[i + 1], Z = S.rp[i + 2], A = S.rn[i], B = S.rn[i + 1], C = S.rn[i + 2], D = S.rc[i], E = S.rc[i + 1], F = S.rc[i + 2];
      for (let k = 0; k < 4; k++) { const W = S.bw[g * 4 + k]; if (!W) continue; const m = S.bi[g * 4 + k] * 16, m0 = M[m] * W, m1 = M[m + 1] * W, m2 = M[m + 2] * W, m4 = M[m + 4] * W, m5 = M[m + 5] * W, m6 = M[m + 6] * W, m8 = M[m + 8] * W, m9 = M[m + 9] * W, m10 = M[m + 10] * W; x += m0 * X + m4 * Y + m8 * Z + M[m + 12] * W; y += m1 * X + m5 * Y + m9 * Z + M[m + 13] * W; z += m2 * X + m6 * Y + m10 * Z + M[m + 14] * W; a += m0 * A + m4 * B + m8 * C; b += m1 * A + m5 * B + m9 * C; c += m2 * A + m6 * B + m10 * C; d += m0 * D + m4 * E + m8 * F; e += m1 * D + m5 * E + m9 * F; f += m2 * D + m6 * E + m10 * F; }
      const nl = 1 / (Math.hypot(a, b, c) || 1), tl = 1 / (Math.hypot(d, e, f) || 1); wn[i] = a * nl; wn[i + 1] = b * nl; wn[i + 2] = c * nl; wc[i] = d * tl; wc[i + 1] = e * tl; wc[i + 2] = f * tl;
      const vx = (x - w[i]) * inv, vy = (y - w[i + 1]) * inv, vz = (z - w[i + 2]) * inv, jump = S.fresh || Math.abs(vx) + Math.abs(vy) + Math.abs(vz) > 60; S.pl[g * 12 + 9] = jump ? 0 : clamp((vx - v[i]) * inv, -90, 90); S.pl[g * 12 + 10] = jump ? 0 : clamp((vy - v[i + 1]) * inv, -90, 90); S.pl[g * 12 + 11] = jump ? 0 : clamp((vz - v[i + 2]) * inv, -90, 90); v[i] = jump ? 0 : vx; v[i + 1] = jump ? 0 : vy; v[i + 2] = jump ? 0 : vz; w[i] = x; w[i + 1] = y; w[i + 2] = z; }
    // what is near enough to touch the coat
    for (const c of CAPS) { c.A.setFromMatrixPosition(c.a.matrixWorld); c.B.setFromMatrixPosition(c.b.matrixWorld); }
    close.length = 0; for (const s of ph.near(P.pos.x, P.pos.z)) if (s.enabled && s.bb.distanceToPoint(P.pos) < 1.9) close.push(s); bodies.length = 0; for (const b of ph.dynamics) if (Math.hypot(b.position.x - P.pos.x, b.position.y - P.pos.y, b.position.z - P.pos.z) < 2.2) bodies.push(b);
    const water = ctx.water ? ctx.water.heightAt(P.pos.x, P.pos.z) : -1e9, L0 = ctx.layout; let touching = 0; const near = (S.fr = ((S.fr | 0) + 1) & 1); // contacts are looked up for half of the guides each frame
    for (let g = 0; g < n; g++) { if ((g & 1) !== near && !S.fresh) continue; const i = g * 3, reach = L[g] * 1.3 + 0.004; let m = 0; tmp.set(w[i], w[i + 1], w[i + 2]); const px = tmp.x, py = tmp.y, pz = tmp.z, plane = (nx, ny, nz, d) => { if (m < 3) { const j = g * 12 + m * 3; pl[j] = nx * d; pl[j + 1] = ny * d; pl[j + 2] = nz * d; m++; } };
      // a plane is stored as n * d: hair points must stay on the far side of a surface d metres from the root. d is the free gap.
      const me = S.part[g]; for (const c of CAPS) { const cp = c.p ??= part(c.ia); if (cp === me || (cp === 'trunk' && (S.up[g] || me === 'tailroot')) || (me === 'trunk' && (upper(c.ia) || cp === 'tailroot')) || (cp === 'head' && me === 'trunk') || (me === 'head' && cp === 'trunk')) continue;
        const ax = c.A.x, ay = c.A.y, az = c.A.z, ux = c.B.x - ax, uy = c.B.y - ay, uz = c.B.z - az, h = clamp(((px - ax) * ux + (py - ay) * uy + (pz - az) * uz) / (ux * ux + uy * uy + uz * uz)), dx = px - ax - ux * h, dy = py - ay - uy * h, dz = pz - az - uz * h, dl = Math.hypot(dx, dy, dz), gap = dl - (c.r + (c.r2 - c.r) * h); if (gap < reach && dl > 1e-4) plane(-dx / dl, -dy / dl, -dz / dl, Math.max(gap, 0.0008)); }
      if (py - P.pos.y < 0.4) { const gy = py - L0.height(px, pz); if (gy < reach) plane(0, -1, 0, Math.max(gy, 0.0008)); }
      for (const s of close) { tmp.set(px, py, pz); const d = ph.sdf(s, tmp); if (d < reach) { ph.sdfNormal(s, tmp.set(px, py, pz), nrm); plane(-nrm.x, -nrm.y, -nrm.z, Math.max(d, 0.0008)); } }
      for (const b of bodies) { const d = bodyDistance(b, probe.set(px, py, pz)); if (d < reach) plane(-nrm.x, -nrm.y, -nrm.z, Math.max(d, 0.0008)); }
      np[g] = m; }
    ctx.env.windAt(P.pos.x, P.pos.z, wind); const t = ctx.time.t, soak = wet, soft = 1 - 0.45 * soak, gx = 9.81 * (1 + 2.2 * soak);
    for (let g = 0; g < n; g++) { const i = g * 3, r = g * row, len = L[g], seg = len / SEG, nx = wn[i], ny = wn[i + 1], nz = wn[i + 2], cx = wc[i], cy = wc[i + 1], cz = wc[i + 2], j = g * 12, sub = water > w[i + 1];
      // air (or water) streaming past this patch of skin
      const fl = 0.75 + 0.5 * Math.sin(t * 7.3 + S.seed[g] + w[i] * 3.1) + 0.35 * Math.sin(t * 17.1 + S.seed[g] * 2.7); let ax = (sub ? 0 : wind.x * fl) - v[i], ay = -v[i + 1], az = (sub ? 0 : wind.z * fl) - v[i + 2]; const sp = Math.hypot(ax, ay, az), kd = (sub ? 34 : 7.5) * (0.35 + 0.1 * Math.min(sp, 14)) * (1 - 0.55 * soak); ax *= kd; ay *= kd; az *= kd;
      ax -= pl[j + 9] * 0.55; ay -= pl[j + 10] * 0.55; az -= pl[j + 11] * 0.55; ay += sub ? 5 : -gx; let hit = 0;
      for (let k = 1; k <= SEG; k++) { const a = r + k * 3, s = k / SEG, Rh = REST_H[k] * len, Rt = REST_T[k] * len, tx = nx * Rh + cx * Rt, ty = ny * Rh + cy * Rt, tz = nz * Rh + cz * Rt; let x = q[a], y = q[a + 1], z = q[a + 2];
        if (S.fresh) { q[a] = o[a] = tx; q[a + 1] = o[a + 1] = ty; q[a + 2] = o[a + 2] = tz; continue; }
        const damp = 1 - Math.min(0.5, (sub ? 0.3 : 0.16) * h60), vx = (x - o[a]) * damp, vy = (y - o[a + 1]) * damp, vz = (z - o[a + 2]) * damp; o[a] = x; o[a + 1] = y; o[a + 2] = z; const f = dt * dt * (0.25 + 0.75 * s); x += vx + ax * f; y += vy + ay * f; z += vz + az * f;
        const st = Math.min(0.96, ((0.9 - 0.74 * s) * soft) * h60); x += (tx - x) * st; y += (ty - y) * st; z += (tz - z) * st; // stiff at the root, silky at the tip
        const d = x * nx + y * ny + z * nz, lo = 0.06 * s * len; if (d < lo) { x += nx * (lo - d); y += ny * (lo - d); z += nz * (lo - d); } // skin
        for (let m = 0; m < np[g]; m++) { const X = pl[j + m * 3], Y = pl[j + m * 3 + 1], Z = pl[j + m * 3 + 2], D = Math.hypot(X, Y, Z), e = (x * X + y * Y + z * Z) / D - D; if (e > 0) { x -= (X / D) * e; y -= (Y / D) * e; z -= (Z / D) * e; hit = 1; } } // everything else it touches
        const bx = q[a - 3], by = q[a - 2], bz = q[a - 1]; let dx = x - (k > 1 ? bx : 0), dy = y - (k > 1 ? by : 0), dz = z - (k > 1 ? bz : 0); const l = seg / (Math.hypot(dx, dy, dz) || 1e-6); q[a] = x - dx + dx * l; q[a + 1] = y - dy + dy * l; q[a + 2] = z - dz + dz * l; }
      S.touch[g] = hit; touching += hit; }
    // hair on hair: neighbours drag each other along and keep their distance
    if (!S.fresh) for (let k = 4; k <= SEG; k += 1) { const s = k / SEG, f = 0.1 * s * h60; for (let g = 0; g < n; g++) { const a = g * row + k * 3, i = g * 3, Lg = 1 / L[g]; let mx = 0, my = 0, mz = 0; for (let b = 0; b < 4; b++) { const e = nb[g * 4 + b], c = e * row + k * 3, u = e * 3, le = 1 / L[e]; mx += q[c] * le - (wn[u] * REST_H[k] + wc[u] * REST_T[k]); my += q[c + 1] * le - (wn[u + 1] * REST_H[k] + wc[u + 1] * REST_T[k]); mz += q[c + 2] * le - (wn[u + 2] * REST_H[k] + wc[u + 2] * REST_T[k]); } const hx = q[a] * Lg - (wn[i] * REST_H[k] + wc[i] * REST_T[k]), hy = q[a + 1] * Lg - (wn[i + 1] * REST_H[k] + wc[i + 1] * REST_T[k]), hz = q[a + 2] * Lg - (wn[i + 2] * REST_H[k] + wc[i + 2] * REST_T[k]); q[a] += (mx / 4 - hx) * f * L[g]; q[a + 1] += (my / 4 - hy) * f * L[g]; q[a + 2] += (mz / 4 - hz) * f * L[g]; } }
    // hand the bend of every segment to the GPU, in the panther's own space, per metre of hair
    group.getWorldQuaternion(qi).invert(); const e = m3.setFromMatrix4(m4.makeRotationFromQuaternion(qi)).elements; let bend = 0;
    for (let g = 0; g < n; g++) { const i = g * 3, Lg = 1 / L[g]; for (let k = 1; k <= SEG; k++) { const a = g * row + k * 3, c = ((g + 1) * (SEG + 1) + k) * 4, x = q[a] * Lg - (wn[i] * REST_H[k] + wc[i] * REST_T[k]), y = q[a + 1] * Lg - (wn[i + 1] * REST_H[k] + wc[i + 1] * REST_T[k]), z = q[a + 2] * Lg - (wn[i + 2] * REST_H[k] + wc[i + 2] * REST_T[k]); out[c] = e[0] * x + e[3] * y + e[6] * z; out[c + 1] = e[1] * x + e[4] * y + e[7] * z; out[c + 2] = e[2] * x + e[5] * y + e[8] * z; if (k === SEG) bend += Math.hypot(x, y, z); } }
    S.fresh = false; tex.needsUpdate = true; stats.touching = touching; stats.bend = bend / n;
  }

  build(ctx.quality.tier); ctx.events.on('quality', (q) => { const c = TIER[q.tier] || TIER.medium; if (c !== cfg) build(q.tier); });
  const api = { get mesh() { return fur.mesh; }, get guides() { return fur.S.n; }, get sim() { return fur.S; }, get triangles() { return fur.tris * fur.mesh.geometry.instanceCount; }, segments: SEG, stats, uniforms: uni, material: mat,
    get enabled() { return on; }, setEnabled(v) { on = !!v; fur.mesh.visible = on; if (on) fur.S.fresh = true; },
    /** Call after the animator has posed the bones this frame. */
    update(dt) {
      const sw = ctx.player.mode === 'swim', target = sw ? 1 : (ctx.env.wet || 0) * 0.7; wet += (target - wet) * Math.min(1, dt * (target > wet ? (sw ? 2.5 : 0.25) : 0.07)); uni.uFurWet.value = wet; if (!on) return;
      const d = ctx.camera.position.distanceTo(ctx.player.pos) * Math.tan((ctx.camera.fov * Math.PI) / 360) / 0.554; fur.mesh.visible = d < 16; if (d >= 16) { fur.S.fresh = true; return; }
      const t0 = performance.now(); group.updateMatrixWorld(true); skeleton.update(); simulate(clamp(dt, 1 / 144, 1 / 24)); stats.ms += (performance.now() - t0 - stats.ms) * 0.05;
    } };
  return api;
}
