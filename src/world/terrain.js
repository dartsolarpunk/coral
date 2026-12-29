// Island + sea floor. CDLOD mesh whose vertices read layout.height from a float texture (0.5 m texels, exact at every fine vertex),
// eight-layer height-blended ground material, baked sky-visibility light map, wet sand that follows the waves.
import * as THREE from 'three';
import { height, pathDistance, PLACES, CLIMB_TREES, BOULDERS, WORLD_SIZE, shoreR } from './layout.js';
import { NOISE, patch } from '../core/shaderlib.js';
import { smoothstep, noise2, fbm2 } from '../core/util.js';
import { QuadLod, LOD_VERT, LOD_DEFINES } from './lod.js';
import { groundTextures, TILE } from './groundtex.js';
import { seaState, SEA_GLSL } from './sea.js';

const NEAR = 512, NE = 0.5, NH = 128, FAR = 257, FE = 2.5, FH = WORLD_SIZE / 2;
const rest = () => new Promise((r) => setTimeout(r));

/** Bakes heights + normals (near 0.5 m, far 2.5 m) and the ground-kind splat map on the CPU. */
async function bakeMaps() {
  const half = THREE.DataUtils.toHalfFloat, back = THREE.DataUtils.fromHalfFloat; let t = performance.now(); const breathe = async () => { if (performance.now() - t > 24) { await rest(); t = performance.now(); } };
  const far = new Float32Array(FAR * FAR); for (let j = 0; j < FAR; j++) { for (let i = 0; i < FAR; i++) far[j * FAR + i] = height(-FH + i * FE, -FH + j * FE); await breathe(); }
  const near = new Float32Array(NEAR * NEAR), farAt = (x, z) => { const u = Math.min(FAR - 1.001, (x + FH) / FE), v = Math.min(FAR - 1.001, (z + FH) / FE), i = u | 0, j = v | 0, a = u - i, b = v - j, k = j * FAR + i; return (far[k] * (1 - a) + far[k + 1] * a) * (1 - b) + (far[k + FAR] * (1 - a) + far[k + FAR + 1] * a) * b; };
  for (let j = 0; j < NEAR; j++) { for (let i = 0; i < NEAR; i++) { const x = -NH + i * NE, z = -NH + j * NE; const e = Math.max(Math.abs(x), Math.abs(z)) > 124 || farAt(x, z) < -2.6; near[j * NEAR + i] = e ? farAt(x, z) : height(x, z); } await breathe(); }
  const pack = (h, n, e, mips) => { const d = new Uint16Array(n * n * 4); for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const k = j * n + i, l = h[k - (i > 0 ? 1 : 0)], r = h[k + (i < n - 1 ? 1 : 0)], u = h[k - (j > 0 ? n : 0)], b = h[k + (j < n - 1 ? n : 0)], nx = (l - r) / (2 * e), nz = (u - b) / (2 * e), q = 1 / Math.hypot(nx, 1, nz), a = half(h[k]); d[k * 4] = a; d[k * 4 + 1] = half(h[k] - back(a)); d[k * 4 + 2] = half(nx * q); d[k * 4 + 3] = half(nz * q); }
    const t = new THREE.DataTexture(d, n, n, THREE.RGBAFormat, THREE.HalfFloatType); t.magFilter = THREE.LinearFilter; t.minFilter = mips ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter; t.generateMipmaps = mips; t.needsUpdate = true; return t; };
  const tNear = pack(near, NEAR, NE, true); await rest(); const tFar = pack(far, FAR, FE, false); await rest(); t = performance.now();
  // splat: r beach sand, g leaf litter, b dirt, a gravel/pebble
  const sp = new Uint8Array(NEAR * NEAR * 4), trees = CLIMB_TREES.filter((q) => q.kind !== 'palm'), P = PLACES;
  for (let j = 0; j < NEAR; j++) { for (let i = 0; i < NEAR; i++) {
    const k = (j * NEAR + i) * 4, x = -NH + i * NE, z = -NH + j * NE, h = near[j * NEAR + i], r = Math.hypot(x, z); let sand = 1, lit = 0, dirt = 0, grav = 0;
    if (h > -0.6 && r < 128) {
      const n1 = fbm2(x * 0.13, z * 0.13, 3, 61), n2 = noise2(x * 0.7, z * 0.7, 62), pd = Math.hypot(x - P.pond.x, z - P.pond.z), inPond = smoothstep(19, 15, pd);
      sand = smoothstep(2.35, 1.35, h + n1 * 1.5) * (r > 60 ? smoothstep(33, 25, shoreR(Math.atan2(z, x)) - r) : 0);
      for (const q of trees) { const d = Math.hypot(x - q.x, z - q.z), R = q.kind === 'elder' ? 13 : 7.5; if (d < R) lit = Math.max(lit, smoothstep(R, R * 0.35, d + n1 * 5)); }
      lit = Math.max(lit, 0.85 * smoothstep(P.grove.r, P.grove.r * 0.5, Math.hypot(x - P.grove.x, z - P.grove.z) + n1 * 14), 0.7 * smoothstep(P.jungle.r, P.jungle.r * 0.5, Math.hypot(x - P.jungle.x, z - P.jungle.z) + n1 * 14)) * (1 - sand) * (1 - inPond);
      dirt = smoothstep(1.75, 0.55, pathDistance(x, z) + n1 * 0.9 + n2 * 0.28) * (1 - 0.85 * sand); dirt = Math.max(dirt, 0.9 * smoothstep(10.5, 4, Math.hypot(x - P.yard.x, z - P.yard.z) + n1 * 9), 0.7 * smoothstep(7, 2, Math.hypot(x - P.crystals.x, z - P.crystals.z) + n1 * 6));
      dirt = Math.max(dirt, smoothstep(3.75, 3.2, h + n1 * 0.5) * inPond); grav = smoothstep(3.05, 2.5, h + n1 * 0.6) * inPond;
      for (const q of BOULDERS) { const d = Math.hypot(x - q.x, z - q.z) - Math.max(q.rx, q.rz); if (d < 2) { grav = Math.max(grav, 0.62 * smoothstep(0.9, -0.2, d + n2 * 0.9 + n1 * 2)); dirt = Math.max(dirt, 0.75 * smoothstep(1.7, 0, d + n2 * 0.8 + n1 * 2)); } }
    }
    sp[k] = sand * 255; sp[k + 1] = lit * 255; sp[k + 2] = dirt * 255; sp[k + 3] = grav * 255;
  } await breathe(); }
  const tSplat = new THREE.DataTexture(sp, NEAR, NEAR); tSplat.magFilter = THREE.LinearFilter; tSplat.minFilter = THREE.LinearMipmapLinearFilter; tSplat.generateMipmaps = true; tSplat.needsUpdate = true;
  return { near, far, farAt, tNear, tFar, tSplat };
}

/** Tiling smooth noise, 4 independent channels, for macro variation. */
function noiseTexture() { const n = 256, d = new Uint8Array(n * n * 4); const per = (x, y, p, s) => { // periodic value noise
    const w = (v) => ((v % p) + p) % p; const xi = Math.floor(x), yi = Math.floor(y); let u = x - xi, v = y - yi; u = u * u * (3 - 2 * u); v = v * v * (3 - 2 * v); const g = (a, b) => noise2(w(a) + 0.0, w(b) + 0.0, s); return (g(xi, yi) * (1 - u) + g(xi + 1, yi) * u) * (1 - v) + (g(xi, yi + 1) * (1 - u) + g(xi + 1, yi + 1) * u) * v; };
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) for (let c = 0; c < 4; c++) { let a = 0.5, f = 6 + c, v = 0; for (let o = 0; o < 4; o++) { v += a * per((i / n) * f, (j / n) * f, f, 40 + c * 7 + o); f *= 2; a *= 0.5; } d[(j * n + i) * 4 + c] = Math.max(0, Math.min(255, 127.5 + v * 165)); }
  const t = new THREE.DataTexture(d, n, n); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.needsUpdate = true; return t; }

/** Baked light map over the 256 m island square. r = sky visibility (ambient occlusion), g = canopy shade of direct sun, b = curvature (0.5 flat, lower = hollow). */
function bakeLight(ctx, maps) {
  const r = ctx.renderer, rt = new THREE.WebGLRenderTarget(NEAR, NEAR, { depthBuffer: false, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: true });
  const blobs = [...CLIMB_TREES.map((t) => new THREE.Vector4(t.x + (t.kind === 'palm' ? t.h * t.lean : 0), t.z, t.kind === 'elder' ? 11 : t.kind === 'palm' ? 3.4 : t.h * 0.42, 0)), ...CLIMB_TREES.map((t) => new THREE.Vector4(t.x, t.z, t.r, 1)), ...BOULDERS.map((b) => new THREE.Vector4(b.x, b.z, (b.rx + b.rz) * 0.47, 2))];
  const scene = new THREE.Scene(), cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1), quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2)); quad.frustumCulled = false; scene.add(quad);
  quad.material = new THREE.ShaderMaterial({ depthTest: false, depthWrite: false, defines: { NB: blobs.length }, uniforms: { tNear: { value: maps.tNear }, uB: { value: blobs } }, vertexShader: 'varying vec2 vUv; void main(){ vUv=uv; gl_Position=vec4(position.xy,0.,1.); }', fragmentShader: /* glsl */`precision highp float; varying vec2 vUv; uniform sampler2D tNear; uniform vec4 uB[NB]; ${NOISE}
    float H(vec2 u){ vec4 q=textureLod(tNear,u,0.); return q.x+q.y; }
    void main(){ float h=H(vUv); vec2 p=vUv*256.-128.25; float o=0.; float r0=h21(gl_FragCoord.xy); for(int i=0;i<16;i++){ float a=(float(i)+r0*.6)*.3927; vec2 d=vec2(cos(a),sin(a)); float m=0.; for(int j=0;j<9;j++){ float l=.6*pow(1.55,float(j)); m=max(m,(H(vUv+d*l/256.)-h)/l); } o+=m/sqrt(1.+m*m); } float vis=pow(1.-o/16.,1.25);
      float c=0.; for(int i=0;i<8;i++){ float a=float(i)*.7854; c+=H(vUv+vec2(cos(a),sin(a))*1.6/256.); } c=(h-c/8.);
      float can=0.,ao=1.; for(int i=0;i<NB;i++){ vec4 b=uB[i]; float d=length(p-b.xy); if(b.w<.5) can=max(can,smoothstep(b.z*1.1,b.z*.35,d+(vnoise(p*.9)-.5)*b.z*.7)); else if(b.w<1.5) ao*=1.-.55*exp(-max(d-b.z,0.)/(b.z*1.6+.15)); else ao*=1.-.6*exp(-max(d-b.z*.96,0.)/(.35+b.z*.22)); }
      gl_FragColor=vec4(vis*ao*(1.-.20*can),can,clamp(.5+c*2.2,0.,1.),1.); }` });
  const ac = r.autoClear; r.autoClear = false; r.setRenderTarget(rt); r.render(scene, cam); quad.material.dispose();
  /** Darken extra spots, e.g. many small trees: list of {x,z,r,k 0..1}. Cheap, call any time. */
  const addShade = (list) => { const n = list.length, g = new THREE.InstancedBufferGeometry(), a = new Float32Array(n * 4); list.forEach((q, i) => a.set([q.x, q.z, q.r, q.k ?? 0.4], i * 4)); g.setIndex([0, 1, 2, 2, 1, 3]); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, -1, 1, 0, 1, 1, 0]), 3)); g.setAttribute('aB', new THREE.InstancedBufferAttribute(a, 4)); g.instanceCount = n;
    const m = new THREE.ShaderMaterial({ depthTest: false, depthWrite: false, transparent: true, blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.ZeroFactor, blendDst: THREE.SrcColorFactor, vertexShader: 'attribute vec4 aB; varying vec2 q; varying float k; void main(){ q=position.xy; k=aB.w; vec2 p=(aB.xy+q*aB.z+128.25)/128.-1.; gl_Position=vec4(p,0.,1.); }', fragmentShader: 'varying vec2 q; varying float k; void main(){ float s=smoothstep(1.,.1,length(q))*k; gl_FragColor=vec4(1.-s,1.,1.,1.); }' });
    const s = new THREE.Scene(), me = new THREE.Mesh(g, m); me.frustumCulled = false; s.add(me); const c0 = r.autoClear, t0 = r.getRenderTarget(); r.autoClear = false; r.setRenderTarget(rt); r.render(s, cam); r.setRenderTarget(t0); r.autoClear = c0; g.dispose(); m.dispose(); };
  r.setRenderTarget(null); r.autoClear = ac; return { rt, addShade };
}

/** Paw prints: a 16 m wrap-around texture stamped on footstep events. rg = normal push, b = depth, a = coverage. No per-frame cost. */
const PRINT_M = 16, PRINT_N = 1024;
function pawPrints(ctx) {
  const r = ctx.renderer, rt = new THREE.WebGLRenderTarget(PRINT_N, PRINT_N, { depthBuffer: false, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: true }); rt.texture.anisotropy = 4;
  const cam = new THREE.OrthographicCamera(0, PRINT_N, PRINT_N, 0, -1, 1), scene = new THREE.Scene(), geo = new THREE.PlaneGeometry(2, 2);
  const stamp = new THREE.ShaderMaterial({ depthTest: false, depthWrite: false, transparent: true, uniforms: { uYaw: { value: 0 }, uK: { value: 1 } }, vertexShader: 'varying vec2 q; void main(){ q=position.xy; gl_Position=projectionMatrix*modelMatrix*vec4(position,1.); }', fragmentShader: `precision highp float; varying vec2 q; uniform float uYaw,uK;
    float pad(vec2 p,vec2 c,vec2 r){ return length((p-c)/r)-1.; }
    float dep(vec2 p){ float d=pad(p,vec2(0.,-.22),vec2(.40,.33)); d=min(d,pad(p,vec2(-.44,.20),vec2(.17,.23))); d=min(d,pad(p,vec2(-.16,.46),vec2(.17,.24))); d=min(d,pad(p,vec2(.17,.46),vec2(.17,.24))); d=min(d,pad(p,vec2(.45,.19),vec2(.17,.23))); return -smoothstep(.25,-.35,d)+.42*smoothstep(1.1,.35,d)*smoothstep(.05,.35,d); }
    void main(){ float c=cos(uYaw),s=sin(uYaw); vec2 p=vec2(c*q.x-s*q.y,s*q.x+c*q.y); const float e=.06; float h=dep(p); vec2 g=vec2(dep(p+vec2(e,0.))-h,dep(p+vec2(0.,e))-h)/e; g=vec2(c*g.x+s*g.y,-s*g.x+c*g.y); float a=smoothstep(1.,.72,length(q))*uK; gl_FragColor=vec4(clamp(-g*.16+.502,0.,1.),clamp(-h,0.,1.),a); }` });
  stamp.blending = THREE.CustomBlending; stamp.blendSrc = THREE.SrcAlphaFactor; stamp.blendDst = THREE.OneMinusSrcAlphaFactor; stamp.blendSrcAlpha = THREE.OneFactor; stamp.blendDstAlpha = THREE.OneMinusSrcAlphaFactor;
  const flat = new THREE.MeshBasicMaterial({ depthTest: false, depthWrite: false, toneMapped: false }); flat.onBeforeCompile = (s) => { s.fragmentShader = 'void main(){ gl_FragColor=vec4(.502,.502,0.,0.); }'; };
  const mesh = new THREE.Mesh(geo, stamp); mesh.frustumCulled = false; scene.add(mesh); const px = PRINT_N / PRINT_M, half = PRINT_M / 2, mod = (v) => ((v % PRINT_M) + PRINT_M) % PRINT_M; let cx = null, cz = null;
  const draw = (x, y, sx, sy) => { mesh.position.set(x, y, 0); mesh.scale.set(sx, sy, 1); r.render(scene, cam); };
  const pass = (fn) => { const a = r.autoClear, t = r.getRenderTarget(), sh = r.shadowMap.autoUpdate; r.shadowMap.autoUpdate = false; r.autoClear = false; r.setRenderTarget(rt); fn(); r.setRenderTarget(t); r.autoClear = a; r.shadowMap.autoUpdate = sh; };
  pass(() => { mesh.material = flat; draw(PRINT_N / 2, PRINT_N / 2, PRINT_N, PRINT_N); });
  ctx.events.on('footstep', ({ pos, surface, strength = 0.7, yaw }) => { if (!pos || cx === null || (surface !== 'sand' && surface !== 'dirt' && ctx.uniforms.uSnow.value < 0.3) || Math.abs(pos.x - cx) > half - 1 || Math.abs(pos.z - cz) > half - 1) return; stamp.uniforms.uYaw.value = -(yaw ?? ctx.player.yaw); stamp.uniforms.uK.value = Math.min(1, 0.55 + 0.45 * strength) * (surface === 'dirt' ? 0.45 : 1); const x = mod(pos.x) * px, y = mod(pos.z) * px, R = 0.105 * px; pass(() => { mesh.material = stamp; const ox = x < R ? PRINT_N : x > PRINT_N - R ? -PRINT_N : 0, oy = y < R ? PRINT_N : y > PRINT_N - R ? -PRINT_N : 0; draw(x, y, R, R); if (ox) draw(x + ox, y, R, R); if (oy) draw(x, y + oy, R, R); if (ox && oy) draw(x + ox, y + oy, R, R); }); });
  return { texture: rt.texture, /** wipe the strips that scroll in as the player moves */ follow() { const nx = Math.round(ctx.player.pos.x), nz = Math.round(ctx.player.pos.z); if (cx === null) { cx = nx; cz = nz; return; } if (nx === cx && nz === cz) return; const dx = nx - cx, dz = nz - cz; pass(() => { mesh.material = flat; if (Math.abs(dx) >= half || Math.abs(dz) >= half) draw(PRINT_N / 2, PRINT_N / 2, PRINT_N, PRINT_N); else { for (let i = 0; i < Math.abs(dx); i++) { const c = mod(dx > 0 ? cx + half + i + 0.5 : cx - half - i - 0.5) * px; draw(c, PRINT_N / 2, px * 0.5, PRINT_N); } for (let i = 0; i < Math.abs(dz); i++) { const c = mod(dz > 0 ? cz + half + i + 0.5 : cz - half - i - 0.5) * px; draw(PRINT_N / 2, c, PRINT_N, px * 0.5); } } }); cx = nx; cz = nz; } };
}

/** GLSL for anyone who wants the ground: float terrainH(vec2 xz), vec3 terrainN(vec2 xz). Uniforms in ctx.terrainMaps.uniforms. */
export const TERRAIN_GLSL = /* glsl */`
uniform sampler2D tHNear,tHFar;
vec4 terrainRaw(vec2 p){ if(max(abs(p.x),abs(p.y))<127.) return textureLod(tHNear,(p+128.25)/256.,0.); return textureLod(tHFar,(p+320.)/2.5/257.+.5/257.,0.); }
float terrainH(vec2 p){ vec4 q=terrainRaw(p); return q.x+q.y; }
vec3 terrainN(vec2 p){ vec4 q=terrainRaw(p); return vec3(q.z,sqrt(max(.01,1.-q.z*q.z-q.w*q.w)),q.w); }
`;

export async function createTerrain(ctx) {
  const t0 = performance.now(), low = ctx.quality.tier === 'low'; const tex = await groundTextures(ctx); const t1 = performance.now(); const maps = await bakeMaps(); const t2 = performance.now(); const light = bakeLight(ctx, maps), tNoise = noiseTexture(), sea = seaState(ctx); await rest();
  const mapU = { tHNear: { value: maps.tNear }, tHFar: { value: maps.tFar } };
  ctx.terrainMaps = { height: maps.tNear, heightFar: maps.tFar, lightmap: light.rt.texture, splat: maps.tSplat, noise: tNoise, size: 256, origin: -128.25, uniforms: mapU, glsl: TERRAIN_GLSL, addShade: light.addShade,
    /** Bilinear CPU lookup of the baked map: ~10x cheaper than layout.height, error about 1 cm. */
    heightAt(x, z) { const u = (x + NH) / NE, v = (z + NH) / NE; if (u < 0 || v < 0 || u >= NEAR - 1 || v >= NEAR - 1) return maps.farAt(Math.max(-FH, Math.min(FH, x)), Math.max(-FH, Math.min(FH, z))); const i = u | 0, j = v | 0, a = u - i, b = v - j, k = j * NEAR + i, h = maps.near; return (h[k] * (1 - a) + h[k + 1] * a) * (1 - b) + (h[k + NEAR] * (1 - a) + h[k + NEAR + 1] * a) * b; } };

  // min/max height of every quadtree node (8 m leaves)
  const L0 = 8, levels = []; { const n = WORLD_SIZE / L0, a = new Float32Array(n * n * 2); for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { let mn = 1e9, mx = -1e9; const x0 = -FH + i * L0, z0 = -FH + j * L0, st = Math.max(Math.abs(x0 + 4), Math.abs(z0 + 4)) < 128 ? 1 : 4; for (let z = 0; z <= L0; z += st) for (let x = 0; x <= L0; x += st) { const h = ctx.terrainMaps.heightAt(x0 + x, z0 + z); if (h < mn) mn = h; if (h > mx) mx = h; } a[(j * n + i) * 2] = mn; a[(j * n + i) * 2 + 1] = mx; } levels.push({ n, a });
    for (let l = 1; l < 5; l++) { const p = levels[l - 1], m = p.n >> 1, b = new Float32Array(m * m * 2); for (let j = 0; j < m; j++) for (let i = 0; i < m; i++) { let mn = 1e9, mx = -1e9; for (let q = 0; q < 4; q++) { const k = ((j * 2 + (q >> 1)) * p.n + i * 2 + (q & 1)) * 2; mn = Math.min(mn, p.a[k]); mx = Math.max(mx, p.a[k + 1]); } b[(j * m + i) * 2] = mn; b[(j * m + i) * 2 + 1] = mx; } levels.push({ n: m, a: b }); } }
  const bounds = (x, z, s, o) => { const l = Math.round(Math.log2(s / L0)), L = levels[l]; if (!L) { o.min = -20; o.max = 40; return true; } const k = (Math.floor((z + FH) / s) * L.n + Math.floor((x + FH) / s)) * 2; o.min = L.a[k]; o.max = L.a[k + 1]; return true; };
  ctx.terrainMaps.minMax = (x, z, s, o) => { if (x < -FH || z < -FH || x + s > FH || z + s > FH) { if (x + s <= -FH || z + s <= -FH || x >= FH || z >= FH) { o.min = o.max = -14.5; return true; } o.min = -20; o.max = 40; return true; } return bounds(x, z, s, o); };
  const r0 = () => 26 + 8 * ctx.quality.terrain; const lod = new QuadLod({ half: FH, root: 128, cell: 0.5, r0: r0(), bounds });

  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, metalness: 0 }); mat.defines = { ...mat.defines, ...LOD_DEFINES }; mat.defines.PRM = PRINT_M.toFixed(1); if (!low) mat.defines.VARY = 1; const prints = pawPrints(ctx);
  const U = { ...mapU, ...sea.uniforms, uLod: lod.uLod, tAlb: { value: tex.albedo }, tNrm: { value: tex.normal }, tLight: { value: light.rt.texture }, tSplat: { value: maps.tSplat }, tMacro: { value: tNoise }, uShadowR: { value: ctx.quality.shadowRange }, uSunR: ctx.uniforms.uSunDir, uSunC: ctx.uniforms.uSunColor, uSnowT: ctx.uniforms.uSnow, tPrint: { value: prints.texture } };
  patch(mat, 'island', U, (s) => {
    s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>\n${TERRAIN_GLSL}${LOD_VERT}\nvarying vec3 vWp;
      vec4 hRaw(vec2 p){ if(max(abs(p.x),abs(p.y))<127.4) return texelFetch(tHNear,ivec2(floor((p+128.)*2.+.5)),0); return terrainRaw(p); }`)
      .replace('#include <beginnormal_vertex>', `float mo; vec4 lp=lodPos(position.xz,mo); vec4 ha=hRaw(lp.xy),hb=mo>0.?hRaw(lp.zw):ha; vec2 nxz=mix(ha.zw,hb.zw,mo); vec3 objectNormal=vec3(nxz.x,sqrt(max(.01,1.-dot(nxz,nxz))),nxz.y);`)
      .replace('#include <begin_vertex>', `vec2 pxz=mix(lp.xy,lp.zw,mo); vec3 transformed=vec3(pxz.x,mix(ha.x+ha.y,hb.x+hb.y,mo),pxz.y); vWp=transformed;`);
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\nprecision highp sampler2DArray; varying vec3 vWp; uniform sampler2DArray tAlb,tNrm; uniform sampler2D tLight,tSplat,tMacro,tHNear,tHFar; uniform float uShadowR; uniform vec3 uSunR,uSunC; ${SEA_GLSL}
      vec3 gN; float gR,gAO,gSky,gCan,gFilm,gRock,gHz; uniform sampler2D tPrint; uniform float uSnowT; vec2 gVo; float gVb;
      void tap(float l,vec2 uv,vec2 dx,vec2 dy,out vec4 a,out vec4 n){ vec3 u=vec3(uv,l); a=textureGrad(tAlb,u,dx,dy); n=textureGrad(tNrm,u,dx,dy);
      #ifdef VARY
        // second, shifted copy cross-faded by low-frequency noise: hides the tiling
        if(gVb>.01){ vec3 v=vec3(uv+gVo,l); vec4 a2=textureGrad(tAlb,v,dx,dy),n2=textureGrad(tNrm,v,dx,dy); float k=clamp(gVb+(a2.a-a.a)*1.2*gVb*(1.-gVb)*4.,0.,1.); a=mix(a,a2,k); n=mix(n,n2,k); }
      #endif
        a.rgb*=a.rgb; n.xy=n.xy*2.-1.; }`)
      .replace('#include <map_fragment>', `
      vec2 P=vWp.xz; float cd=distance(vWp,cameraPosition); vec2 uvN=(P+128.25)/256.; vec4 hN=texture2D(tHNear,uvN),L=texture2D(tLight,uvN),S=texture2D(tSplat,uvN); bool inN=max(abs(P.x),abs(P.y))<126.; if(!inN){ hN=textureLod(tHFar,(P+320.)/642.5+.5/257.,0.); L=vec4(1.,0.,.5,1.); S=vec4(1.,0.,0.,0.); }
      vec3 N=vec3(hN.z,0.,hN.w); N.y=sqrt(max(.01,1.-dot(N.xz,N.xz))); vec4 m1=texture2D(tMacro,P*.011),m2=texture2D(tMacro,P*.093+.37);
      vec2 dX=dFdx(P),dY=dFdy(P); float vk=m2.g*7.+m1.g*4.,vi=floor(vk); vec2 o1=fract(sin(vi*vec2(12.7,7.3))*43.7),o2=fract(sin((vi+1.)*vec2(12.7,7.3))*43.7),vo; gVb=smoothstep(.38,.62,fract(vk)); if(gVb<.5){ vo=o1; gVo=o2-o1; } else { vo=o2; gVo=o1-o2; gVb=1.-gVb; }
      float y=vWp.y; float wR=smoothstep(.80,.68,N.y+(m2.r-.5)*.16); float reef=y<-.35?smoothstep(.56,.66,m1.b+.35*(m2.b-.5))*smoothstep(-1.,-2.2,y):0.;
      float k=1.-wR,wP=k*max(S.a,reef); k-=wP; float wD=k*S.b; k-=wD; float wS=k*(inN?smoothstep(.22,.78,S.r+(m2.b-.5)*.75+(m1.g-.5)*.5)*smoothstep(0.,.2,S.r):1.); k-=wS; float wL=k*clamp(S.g*1.25+(m2.b-.5)*1.3*smoothstep(0.,.3,S.g),0.,1.),wG=k-wL;
      // height blend: layers are folded in one by one, the taller texel wins across a soft seam
      vec4 a,n,A=vec4(0.),T=vec4(0.,0.,1.,1.); vec3 rn=vec3(0.); float H=-9.,kS=0.,kC=0.,hollow=.72+.56*L.b;
      #define JOIN(w,nv) { float h=w+a.a*.8*min(1.,w*5.),j=clamp((h-H)*3.6+.5,0.,1.); A=mix(A,a,j); T.zw=mix(T.zw,n.zw,j); rn=mix(rn,nv,j); H=max(H,h); kS*=1.-j; kC*=1.-j; kJ=j; }
      float kJ;
      if(wG>.02){ float q=${(1/TILE[1]).toFixed(5)}; tap(1.,P*q+vo,dX*q,dY*q,a,n); a.rgb*=mix(vec3(1.),mix(vec3(1.25,1.05,.62),vec3(.80,1.04,.80),smoothstep(.3,.7,m1.b)),.75)*hollow; JOIN(wG,vec3(n.x,0.,n.y)) }
      if(wL>.02){ float q=${(1/TILE[2]).toFixed(5)}; tap(2.,P*q+vo,dX*q,dY*q,a,n); a.rgb*=hollow; JOIN(wL,vec3(n.x,0.,n.y)) }
      if(wS>.02){ float q=${(1/TILE[0]).toFixed(5)}; tap(0.,P*q+vo,dX*q,dY*q,a,n); a.rgb*=mix(vec3(1.10,1.02,.90),vec3(1.04,1.,.96),m2.a); n.xy*=.35+1.1*smoothstep(.35,.65,m1.g+.4*(m2.a-.5)); JOIN(wS,vec3(n.x,0.,n.y)) kS=mix(kS,1.,kJ); }
      if(wD>.02){ float q=${(1/TILE[3]).toFixed(5)}; tap(3.,P*q+vo,dX*q,dY*q,a,n); a.rgb*=hollow; JOIN(wD,vec3(n.x,0.,n.y)) }
      if(wP>.02){ float q=${(1/TILE[5]).toFixed(5)}; tap(5.,P*q+vo,dX*q,dY*q,a,n); if(reef>.01){ vec3 cc=mix(vec3(.40,.23,.17),vec3(.17,.21,.13),smoothstep(.35,.6,m2.a)); cc=mix(cc,vec3(.30,.25,.31),smoothstep(.55,.7,m2.r)); a.rgb=mix(a.rgb,cc*(.35+1.3*a.a),reef); } JOIN(wP,vec3(n.x,0.,n.y)) }
      if(wR>.02){ float q=${(1 / TILE[4]).toFixed(5)}; vec3 b=pow(abs(N),vec3(5.)); b.y*=.8; b/=b.x+b.y+b.z; b=max(b-.12,0.); b/=b.x+b.y+b.z; vec3 dx=dFdx(vWp)*q,dy=dFdy(vWp)*q,u=vWp*q,cn=vec3(0.); vec4 ca=vec4(0.),c,t; vec2 ro=vec2(0.);
        if(b.x>.01){ tap(4.,u.zy,dx.zy,dy.zy,c,t); ca+=c*b.x; ro+=t.zw*b.x; cn+=vec3(0.,t.y,t.x)*b.x; } if(b.z>.01){ tap(4.,u.xy,dx.xy,dy.xy,c,t); ca+=c*b.z; ro+=t.zw*b.z; cn+=vec3(t.xy,0.)*b.z; } if(b.y>.01){ tap(4.,u.xz,dx.xz,dy.xz,c,t); ca+=c*b.y; ro+=t.zw*b.y; cn+=vec3(t.x,0.,t.y)*b.y; }
        // the same rock again at 3x size for the big ledges and faults
        gVb=0.; const float g=.31; bool sx=b.x>b.z; vec2 su=sx?u.zy:u.xy,sd=sx?dx.zy:dx.xy,se=sx?dy.zy:dy.xy; tap(4.,su*g,sd*g,se*g,c,t); cn+=(sx?vec3(0.,t.y,t.x):vec3(t.xy,0.))*1.1; ca.rgb*=.35+3.1*dot(c.rgb,vec3(.4)); ro.y*=mix(1.,t.w,.8);
        a=ca; n=vec4(0.,0.,ro); JOIN(wR,cn*1.15) kC=mix(kC,1.,kJ); }
      vec3 col=A.rgb*(.78+.44*m1.a);
      // paw prints pressed into sand, dirt and snow
      if(cd<13.&&max(kS,max(wD,uSnowT))>.3){ vec4 pr=texture2D(tPrint,P/PRM); vec2 pn=(pr.rg*2.-1.004)*1.7*(1.-smoothstep(10.,13.,cd))*step(.12,y); rn.xz=rn.xz*(1.-pr.a*.7)+pn; col*=mix(vec3(1.),vec3(.80,.74,.66),pr.b*step(.12,y)); T.w*=1.-.25*pr.b; }
      // wet sand: damp band above the water, mirror film where the last wave just drained
      float beach=S.r; gFilm=0.; float damp=0.; if(y<.75&&beach>.01){ vec2 sa=shoreSA(P); damp=1.-smoothstep(.17,.36,y+(m2.r-.5)*.16+(1.-uSea.y)*.1); if(sa.x>-9.&&y>-.4){ vec2 s0=vec2(0.,sa.y); float e=0.; for(int i=0;i<4;i++){ float ag=float(i)*.75; float ph=seaPhase(s0,uSeaT-ag); e=max(e,seaBreaker(s0,ph)-ag*.012+.012); } gFilm=smoothstep(-.012,.012,e-y-(A.a-.4)*.02); } damp=max(damp,gFilm)*beach; }
      damp=max(damp,(1.-beach)*smoothstep(3.32,3.12,y)*step(.5,S.a+S.b)*smoothstep(20.,17.,distance(P,vec2(${PLACES.pond.x}.,${PLACES.pond.z}.))));
      col*=mix(vec3(1.),vec3(.50,.47,.44),damp*.92);
      gAO=mix(1.,T.w,.85); gSky=L.r; gCan=L.g; gRock=kC; gR=mix(T.z,.42,damp*.8); gR=mix(gR,.07,gFilm*.9);
      gN=normalize(N+rn*mix(1.,.25,gFilm)); gHz=mix(1.,smoothstep(-.10,.24,dot(N,uSunR)),kC);
      diffuseColor.rgb*=col;`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor=gR;')
      .replace('#include <normal_fragment_maps>', 'normal=normalize((viewMatrix*vec4(gN,0.)).xyz);\n#include <normal_fragment_maps>')
      .replace('#include <aomap_fragment>', `{ float sk=gSky*gAO; reflectedLight.indirectDiffuse*=sk; reflectedLight.indirectDiffuse+=diffuseColor.rgb*uSunC*max(uSunR.y,0.)*.10*gAO*(1.-N.y*.85); reflectedLight.indirectSpecular*=mix(sk,1.,gFilm*.6); float fs=gCan*.48*smoothstep(uShadowR*.75,uShadowR*1.05,cd); float hz=gHz; reflectedLight.directDiffuse*=(1.-fs)*mix(1.,gAO,.45)*hz; reflectedLight.directSpecular*=(1.-fs)*gAO*hz*(1.-.7*gRock); }`);
  });
  ctx.weatherize(mat);
  const mesh = new THREE.Mesh(lod.geometry, mat); mesh.frustumCulled = false; mesh.receiveShadow = true; mesh.name = 'terrain'; ctx.scene.add(mesh);
  ctx.events.on('quality', () => { lod.r0 = r0(); U.uShadowR.value = ctx.quality.shadowRange; });
  const timing = { textures: t1 - t0, maps: t2 - t1, light: performance.now() - t2 };
  return { mesh, lod, timing, lightmap: light.rt.texture, update() { prints.follow(); const c = ctx.camera.position; lod.update(ctx.camera, Math.max(0, c.y - Math.max(-13, ctx.terrainMaps.heightAt(c.x, c.z)))); } };
}
