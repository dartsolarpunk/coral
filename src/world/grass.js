// Grass: tiles of tufts instanced around the camera and culled per tile. One tuft is a bent strip with some 19 fine blades drawn on it
// (layers TUFT and TUFT2 of flora/leaftex.js), each tuft with its own size, lean, green and dryness. Three patch densities share the same
// positions; a tuft shrinks away before its patch LOD drops it while the survivors widen, so nothing pops.
import * as THREE from 'three';
import { clamp, lerp, smoothstep, rng, noise2 } from '../core/util.js';
import { patch, WIND, NOISE } from '../core/shaderlib.js';
import { LEAF } from './flora/leaftex.js';

const TS = 4, MAP = 232, MR = 384;          // tile size (m), covered area (m), mask resolution
const PATCH = [[900, 2], [620, 1], [250, 1]]; // tufts per tile, segments per tuft
const NEAR = 6, MIDD = 14, KEEP = 7;    // distance (m) of the patch switches, density falloff length

/** Ground map: r = height, g = density 0..1, b = blade length factor, a = dryness (dune grass near sand). */
async function groundMap(ctx, trees, forest) {
  const { height, shoreR, pathDistance, PLACES: P, BOULDERS, TREASURES, waterLevel } = ctx.layout; const H = new Float32Array(MR * MR), e = MAP / MR; const pause = () => new Promise((r) => setTimeout(r));
  for (let j = 0; j < MR; j++) { for (let i = 0; i < MR; i++) H[j * MR + i] = height((i + 0.5) * e - MAP / 2, (j + 0.5) * e - MAP / 2); if (j % 96 === 95) await pause(); }
  const D = new Uint16Array(MR * MR * 4), hf = THREE.DataUtils.toHalfFloat, cov = new Float32Array(MR * MR);
  for (let j = 0; j < MR; j++) { for (let i = 0; i < MR; i++) { const k = j * MR + i, x = (i + 0.5) * e - MAP / 2, z = (j + 0.5) * e - MAP / 2, h = H[k]; const at = (a, b) => H[clamp(j + b, 0, MR - 1) * MR + clamp(i + a, 0, MR - 1)]; let d = 0, len = 1, dry = 0;
      if (h > 0.5) { const nx = (at(-1, 0) - at(1, 0)) / (2 * e), nz = (at(0, -1) - at(0, 1)) / (2 * e), ny = 1 / Math.hypot(nx, 1, nz); const inl = shoreR(Math.atan2(z, x)) - Math.hypot(x, z); const n = noise2(x * 0.13, z * 0.13, 61), n2 = noise2(x * 0.5, z * 0.5, 62);
        d = smoothstep(0.74, 0.86, ny + n2 * 0.04); const beach = smoothstep(1.35, 2.1, h + 0.35 * n + 0.2 * n2) , dune = smoothstep(0.9, 1.6, h + 0.5 * n) * smoothstep(0.25, 0.6, n * 0.6 + n2 * 0.7) * 0.5; dry = 1 - smoothstep(1.7, 3.0, h + 0.3 * n); d *= inl < 26 ? Math.max(beach, dune) : 1; const pd = pathDistance(x, z); d *= smoothstep(0.85, 1.9, pd + n2 * 0.45); len = lerp(0.55, 1, smoothstep(1.2, 5, pd)) * (0.95 + 0.42 * n + 0.12 * n2);
        const dist = (p) => Math.hypot(x - p.x, z - p.z); const y = smoothstep(9, 15, dist(P.yard) + n2); d *= lerp(0.45, 1, y); len *= lerp(0.45, 1, y); d *= lerp(0.3, 1, smoothstep(4, 9, dist(P.crystals))); d *= smoothstep(3, 7.5, dist(P.lookout) + n2) * 0.9 + 0.1; if (waterLevel(x, z) > h - 0.12) d = 0;
        for (const b of TREASURES) { const r = dist(b); if (r < 1.6) { const k = smoothstep(0.35, 1.5, r); d *= k; len *= lerp(0.45, 1, k); } } for (const b of BOULDERS) { const r = dist(b), R = Math.max(b.rx, b.rz); if (r < R + 1) { d *= smoothstep(R * 0.72, R * 0.95, r); len *= lerp(1.25, 1, smoothstep(R, R + 1, r)); } } for (const t of trees) { const r = dist(t), R = t.kind === 'elder' ? 3.4 : t.r * 2; if (r < R + (t.kind === 'elder' ? 5 : 1.5)) { d *= smoothstep(R * (t.kind === 'elder' ? 0.95 : 0.6), R + (t.kind === 'elder' ? 4 : 0.5), r + n2 * (t.kind === 'elder' ? 1.1 : 0.3)); if (t.kind === 'elder') len *= lerp(0.5, 1, smoothstep(3, 7, r)); } } }
      if (d > 0) { const w = clamp(forest(x, z)), g = noise2(x * 0.21, z * 0.21, 63); d *= lerp(1, clamp(0.42 + 0.5 * g), w); len *= lerp(1, 0.72, w); } // under trees the grass is thin and patchy: ferns and herbs take over
      cov[k] = d; D[k * 4] = hf(h); D[k * 4 + 1] = hf(d); D[k * 4 + 2] = hf(clamp(len, 0.25, 1.6)); D[k * 4 + 3] = hf(dry); } if (j % 96 === 95) await pause(); }
  const t = new THREE.DataTexture(D, MR, MR, THREE.RGBAFormat, THREE.HalfFloatType); t.minFilter = t.magFilter = THREE.LinearFilter; t.needsUpdate = true;
  // per tile: any grass at all, and its height range for culling
  const n = Math.floor(MAP / TS), any = new Uint8Array(n * n), hy = new Float32Array(n * n); for (let b = 0; b < n; b++) for (let a = 0; a < n; a++) { let m = 0, s = 0, c = 0; for (let v = 0; v < TS / e; v += 1) for (let u = 0; u < TS / e; u += 1) { const k = Math.min(MR - 1, Math.floor(b * TS / e + v)) * MR + Math.min(MR - 1, Math.floor(a * TS / e + u)); m = Math.max(m, cov[k]); s += H[k]; c++; } any[b * n + a] = m > 0.04 ? 1 : 0; hy[b * n + a] = s / c; }
  return { t, n, any, hy };
}
/** Blades sorted by rank; position = (side, t, 0), aBlade = (x, z in the tile 0..1, rank, random). */
function patchGeo(blades, seg, total, pts) { const p = [], b = [], ix = []; for (let i = 0; i < blades; i++) { const [x, z, r] = pts[i], rank = (i + 0.5) / total, o = p.length / 3; for (let s = 0; s <= seg; s++) for (const k of [-1, 1]) { p.push(k, s / seg, 0); b.push(x, z, rank, r); } for (let s = 0; s < seg; s++) { const a = o + s * 2; ix.push(a, a + 1, a + 3, a, a + 3, a + 2); } }
  const g = new THREE.InstancedBufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setAttribute('aBlade', new THREE.Float32BufferAttribute(b, 4)); g.setIndex(ix); g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6); g.userData.tris = ix.length / 3; return g; }

const VS = /* glsl */`
${WIND}
uniform sampler2D uMap; uniform vec3 uPlayer; uniform vec3 uGrass; uniform float uTemp;
attribute vec4 aBlade; attribute vec4 aTile; varying vec4 vG; varying vec2 vGt; varying vec3 vGu; vec3 gP,gN;
void blade(){
  float r=aTile.z; vec2 q=aBlade.xy-.5; vec2 rq=r<.5?q:r<1.5?vec2(-q.y,q.x):r<2.5?-q:vec2(q.y,-q.x); vec2 b=aTile.xy+rq*${TS.toFixed(1)}+${(TS / 2).toFixed(1)};
  vec4 m=texture2D(uMap,b/${MAP.toFixed(1)}+.5); float dist=distance(b,cameraPosition.xz), rank=aBlade.z, h1=h21(b*7.13), h2=h21(b*3.71+9.), t=position.y;
  float keep=1./(1.+dist*dist/${(KEEP * KEEP).toFixed(2)}); float dens=m.g*keep*uGrass.x; float grow=smoothstep(0.,.22*dens+.004,dens-rank)*smoothstep(uGrass.y,uGrass.y*.78,dist);
  if(grow<=0.01){ gP=vec3(0.,-50.,0.); gN=vec3(0.,1.,0.); vG=vec4(0.); vGt=vec2(0.); vGu=vec3(0.); return; }
  float clump=vnoise(b*.9), H=(.20+.24*h1*h1+.32*clump)*m.b*mix(1.,1.35,m.a)*grow; float W=(.085+.07*h2)*(.75+.5*H)*pow(keep,-.40)*uGrass.z;
  float a=aBlade.w*6.2832+clump*2.; vec2 dir=vec2(cos(a),sin(a)); vec2 w=windAt(b); float wl=length(w); float gustRipple=sin(uTime*(2.4+1.8*h1)+aBlade.w*30.+dot(b,vec2(.7,.9)))*.022*wl;
  vec2 bend=dir*(.10+.50*h2*h2)*H + w*(.030+gustRipple*.25)*H*2.2/(1.+wl*.045); bend+=dir*smoothstep(33.,42.,uTemp)*H*.5;
  vec2 pd=b-uPlayer.xz; float pl=length(pd), pk=smoothstep(1.15,.25,pl)*step(abs(uPlayer.y-m.r),.9); bend+=pd/(pl+.05)*pk*H*1.5; H*=1.-.62*pk;
  float bl=length(bend), mx=H*1.35; bend*=min(1.,mx/(bl+1e-4)); bl=min(bl,mx); float up=sqrt(max(H*H*1.1-bl*bl*.62,H*H*.10));
  vec2 vd=normalize(cameraPosition.xz-b); vec2 sd=normalize(mix(vec2(-dir.y,dir.x),vec2(-vd.y,vd.x)*sign(dot(vec2(-dir.y,dir.x),vec2(-vd.y,vd.x))+1e-3),.55));
  float tw=t*t; vec3 c=vec3(b.x,m.r-.05,b.y)+vec3(bend.x*tw,up*t*(1.-.18*t),bend.y*tw); float wd=W*(.82+.36*t); gP=c+vec3(sd.x,0.,sd.y)*position.x*wd;
  vec3 tg=normalize(vec3(2.*bend.x*t,up*(1.-.36*t),2.*bend.y*t)); vec3 fn=normalize(cross(vec3(sd.x,0.,sd.y),tg)); if(dot(fn.xz,vd)<0.) fn=-fn; gN=normalize(fn*.45+vec3(sd.x,0.,sd.y)*position.x*.28+vec3(0.,.95,0.));
  vGu=vec3(h1>.5?position.x*.5+.5:.5-position.x*.5,t,h2+m.a*.5+vnoise(b*.23)*.4>.95?1.:0.); vG=vec4(t,h1,m.a,clump); vGt=vec2(vnoise(b*.11+3.),h2);
}`;
/** The tufts once more, seen from the sun: writes depth only. `cameraPosition` is the sun's here, so the blades take the player's camera from uEye and stand exactly as they are drawn. */
function caster(ctx, uni, lists, map, camera) {
  const uEye = { value: new THREE.Vector3() }, m = patch(new THREE.MeshDepthMaterial({ side: THREE.DoubleSide, colorWrite: false }), 'grassSun', { ...uni, uEye }, (s) => {
    s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>\n${NOISE}\nuniform vec3 uEye;\n${VS.replaceAll('cameraPosition', 'uEye')}`).replace('void main() {', 'void main() {\nblade();').replace('#include <begin_vertex>', 'vec3 transformed=gP;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vGu; uniform mediump sampler2DArray uLeafC;').replace('#include <map_fragment>', 'if(texture(uLeafC,vec3(vGu.xy,vGu.z>.5?14.:13.)).a<.42) discard;'); });
  return lists.slice(0, 2).map((l, i) => { const g = new THREE.InstancedBufferGeometry(), at = new THREE.InstancedBufferAttribute(new Float32Array(4 * 64), 4); at.setUsage(THREE.DynamicDrawUsage); for (const k of ['position', 'aBlade']) g.setAttribute(k, l.g.attributes[k]); g.setIndex(l.g.index); g.setAttribute('aTile', at); g.boundingSphere = l.g.boundingSphere; const mesh = new THREE.Mesh(g, m); mesh.name = 'grass-sun-' + i;
    return { mesh, update(c, R) { const a = at.array, hn = map.n / 2, e = camera.position; uEye.value.copy(e); g.setDrawRange(0, l.g.drawRange.count); let n = 0; for (let j = Math.floor((c.z - R) / TS); j <= Math.floor((c.z + R) / TS); j++) for (let k = Math.floor((c.x - R) / TS); k <= Math.floor((c.x + R) / TS); k++) { const x = k * TS, z = j * TS, ti = k + hn, tj = j + hn; if (n > 63 || ti < 0 || tj < 0 || ti >= map.n || tj >= map.n || !map.any[tj * map.n + ti] || Math.hypot(Math.max(x - c.x, 0, c.x - x - TS), Math.max(z - c.z, 0, c.z - z - TS)) > R) continue; const d = Math.hypot(Math.max(x - e.x, 0, e.x - x - TS), Math.max(z - e.z, 0, e.z - z - TS)); if ((d < NEAR ? 0 : 1) !== i) continue; a.set([x, z, (k * 7 + j * 13) & 3, 0], n++ * 4); }
      g.instanceCount = n; mesh.visible = n > 0; if (n) { at.clearUpdateRanges(); at.addUpdateRange(0, n * 4); at.needsUpdate = true; } } }; });
}
export async function createGrass(ctx, { root, trees, tex, forest = () => 0 }) {
  const { uniforms: U, camera } = ctx; let q = ctx.quality; const map = await groundMap(ctx, trees, forest); const r = rng(33);
  // blue-noise-ish order: every prefix of the list covers the tile evenly (R2 sequence + jitter)
  const pts = []; for (let i = 0; i < PATCH[0][0]; i++) pts.push([(0.5 + i * 0.7548776662 + r() * 0.03) % 1, (0.5 + i * 0.5698402909 + r() * 0.03) % 1, r()]);
  const uGrass = { value: new THREE.Vector3(1, 32, 1) }; let reach = 32; const setQ = () => { const g = q.grass; uGrass.value.set(Math.max(0.24, 1.2 * Math.pow(clamp(g), 1.4)), lerp(20, 48, clamp(g)), lerp(1.45, 0.94, clamp(g))); reach = uGrass.value.y; }; setQ();
  const uni = { uTime: U.uTime, uWind: U.uWind, uGust: U.uGust, uPlayer: U.uPlayer, uTemp: U.uTemp, uMap: { value: map.t }, uGrass, uLeafC: { value: tex.color }, uLeafS: { value: tex.size } };
  const mat = patch(new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, roughness: 0.75 }), 'grass', uni, (s) => {
    s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>\n${NOISE}\n${VS}`).replace('void main() {', 'void main() {\nblade();').replace('#include <beginnormal_vertex>', 'vec3 objectNormal=gN;').replace('#include <begin_vertex>', 'vec3 transformed=gP;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec4 vG; varying vec2 vGt; varying vec3 vGu; uniform float uTemp,uLeafS; uniform mediump sampler2DArray uLeafC;')
      .replace('#include <map_fragment>', /* glsl */`float t=vG.x; vec4 gt=texture(uLeafC,vec3(vGu.xy,vGu.z>.5?14.:13.)); vec2 gq=fwidth(vGu.xy)*uLeafS; if(gt.a*(1.+.16*max(0.,log2(max(max(gq.x,gq.y),1e-3))))<.5) discard;
        vec3 gc=gt.rgb*gt.rgb; gc*=mix(vec3(.80,.92,.95),vec3(1.32,1.10,.86),smoothstep(.25,.75,vGt.x)*.6+vG.y*.4); float g0=dot(gc,vec3(.3,.59,.11)); float dry=clamp(vG.z*.75+step(.955,vG.y)*.6+smoothstep(.62,.85,vGt.x)*.25+smoothstep(30.,42.,uTemp)*.55+smoothstep(10.,-2.,uTemp)*.45,0.,1.); gc=mix(gc,g0*vec3(1.62,1.32,.68)*(.80+.30*t),dry*.8); diffuseColor.rgb=gc*mix(.42,1.12,smoothstep(0.,.6,t))*mix(.80,1.08,vG.w);`)
      .replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\n normal=normalize(vNormal); nonPerturbedNormal=normal;')
      .replace('#include <lights_fragment_begin>', /* glsl */`#include <lights_fragment_begin>
        #if NUM_DIR_LIGHTS > 0
        { float thru=pow(saturate(dot(geometryViewDir,-normalize(directLight.direction+normal*.2))),5.)*2.4; reflectedLight.directDiffuse+=directLight.color*diffuseColor.rgb*vec3(1.2,1.15,.45)*thru*t*RECIPROCAL_PI*(1.-wxSnow); }
        #endif`); });
  ctx.weatherize(mat, { snow: 0.5, wet: 0.7 });
  const LISTS = PATCH.map(([n, seg], i) => { const g = patchGeo(n, seg, PATCH[0][0], pts), at = new THREE.InstancedBufferAttribute(new Float32Array(4 * 340), 4); at.setUsage(THREE.DynamicDrawUsage); g.setAttribute('aTile', at); g.instanceCount = 0; const m = new THREE.Mesh(g, mat); m.frustumCulled = false; m.receiveShadow = true; m.name = `grass-lod${i}`; root.add(m); return { g, at, a: at.array, m, n: 0, tris: g.userData.tris, blades: n }; });
  for (const c of caster(ctx, uni, LISTS, map, camera)) ctx.sunmaps?.near.add(c);
  const trim = () => { for (const l of LISTS) { const k = Math.min(1, uGrass.value.x * 1.02), per = l.g.index.count / l.blades; l.use = Math.ceil(l.blades * k); l.g.setDrawRange(0, l.use * per); } }; trim(); // blades are sorted by rank: lower density = shorter draw
  const fr = new THREE.Frustum(), pm = new THREE.Matrix4(), sph = new THREE.Sphere(new THREE.Vector3(), 3.3); ctx.events.on('quality', (n) => { q = n; setQ(); trim(); });
  /** Plants shade out the grass at their feet: list of {x, z, R, H}. */
  const clearing = (list) => { const D = map.t.image.data, hf = THREE.DataUtils.toHalfFloat, un = THREE.DataUtils.fromHalfFloat, e = MAP / MR; for (const p of list) { const r = p.R * 0.95 + 0.2, k = clamp(p.H / 0.9, 0.25, 1), i0 = Math.max(0, Math.floor((p.x - r + MAP / 2) / e)), i1 = Math.min(MR - 1, Math.ceil((p.x + r + MAP / 2) / e)), j0 = Math.max(0, Math.floor((p.z - r + MAP / 2) / e)), j1 = Math.min(MR - 1, Math.ceil((p.z + r + MAP / 2) / e)); for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) { const f = 1 - smoothstep(0.35, 1.05, Math.hypot((i + 0.5) * e - MAP / 2 - p.x, (j + 0.5) * e - MAP / 2 - p.z) / r); if (f <= 0) continue; const o = (j * MR + i) * 4; D[o + 1] = hf(un(D[o + 1]) * (1 - 0.55 * f * k)); D[o + 2] = hf(Math.max(0.25, un(D[o + 2]) * (1 - 0.5 * f * k))); } } map.t.needsUpdate = true; };
  return { map, mat, clearing,
    update() { pm.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse); fr.setFromProjectionMatrix(pm); for (const l of LISTS) l.n = 0; const R = (uGrass.value.y = reach * q.detail), cx = camera.position.x, cz = camera.position.z, y = camera.position.y; const i0 = Math.floor((cx - R) / TS), i1 = Math.floor((cx + R) / TS), j0 = Math.floor((cz - R) / TS), j1 = Math.floor((cz + R) / TS), hn = map.n / 2;
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) { const ti = i + hn, tj = j + hn; if (ti < 0 || tj < 0 || ti >= map.n || tj >= map.n || !map.any[tj * map.n + ti]) continue; const x = i * TS, z = j * TS, dx = Math.max(x - cx, 0, cx - x - TS), dz = Math.max(z - cz, 0, cz - z - TS), d = Math.sqrt(dx * dx + dz * dz); if (d > R) continue; sph.center.set(x + TS / 2, map.hy[tj * map.n + ti] + 0.3, z + TS / 2); if (!fr.intersectsSphere(sph)) continue; if (y - sph.center.y > R) continue;
        const l = LISTS[d < NEAR ? 0 : d < MIDD ? 1 : 2]; if (l.n >= 340) continue; const o = l.n++ * 4; l.a[o] = x; l.a[o + 1] = z; l.a[o + 2] = ((i * 7 + j * 13) & 3); l.a[o + 3] = 0; }
      for (const l of LISTS) { l.g.instanceCount = l.n; l.m.visible = l.n > 0; if (l.n) { l.at.clearUpdateRanges(); l.at.addUpdateRange(0, l.n * 4); l.at.needsUpdate = true; } } },
    report() { let tris = 0, blades = 0; const t = []; for (const l of LISTS) { tris += Math.round((l.n * l.tris * l.use) / l.blades); blades += l.n * l.use; t.push(l.n); } return { tiles: t, tris, blades }; } };
}
