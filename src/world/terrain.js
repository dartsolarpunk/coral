// Island + sea floor. CDLOD mesh whose vertices read layout.height from a float texture (0.5 m texels, exact at every fine vertex),
// eight-layer height-blended ground material, baked sky-visibility light map, wet sand that follows the waves.
// Near the camera: walked relief that shades itself (core/relief.js; sand ripples, cracks, stones, strata, paw prints), a micro layer at 0.3 mm per texel, sun glints,
// and water that stands in the relief (puddles after rain, ripple troughs and prints on the beach).
// Mirror mask: opaque pixels carry alpha 1; standing water writes alpha = 1 - mirror strength (0 = perfect mirror, the sky's reflection is already in rgb).
// Where core/shaderlib.js packs sun share and gloss into the alpha (values from 2 up) that wins: it reads the water's roughness, about .05.
import * as THREE from 'three';
import { height, pathDistance, PLACES, CLIMB_TREES, BOULDERS, WORLD_SIZE, shoreR } from './layout.js';
import { NOISE, patch } from '../core/shaderlib.js';
import { smoothstep, noise2, fbm2 } from '../core/util.js';
import { QuadLod, LOD_VERT, LOD_DEFINES } from './lod.js';
import { groundTextures, TILE, DEPTH, PIVOT, MTILE, NRM_DECODE, texelsRead } from './groundtex.js';
import { RELIEF, reliefUniform } from '../core/relief.js';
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
  // basin: 0..1, how much rain water collects here (flat ground, hollows, worn trail) or stays behind the waves (beach)
  const basin = new Uint8Array(NEAR * NEAR), at = (i, j) => near[Math.min(NEAR - 1, Math.max(0, j)) * NEAR + Math.min(NEAR - 1, Math.max(0, i))]; t = performance.now();
  for (let j = 0; j < NEAR; j++) { for (let i = 0; i < NEAR; i++) { const k = j * NEAR + i, h = near[k], x = -NH + i * NE, z = -NH + j * NE, r = Math.hypot(x, z); if (h < 0.02 || r > 127) continue; const S = sp[k * 4] / 255;
    if (S > 0.5) { if (h > 0.85) continue; const a = Math.atan2(z, x) * r, n = noise2(a * 0.16, r * 0.55, 71) * 0.7 + noise2(a * 0.5, r * 0.9, 72) * 0.4; basin[k] = 255 * smoothstep(0.02, 0.6, n) * smoothstep(0.02, 0.12, h) * smoothstep(0.75, 0.45, h); continue; }
    const sl = Math.hypot(at(i + 1, j) - at(i - 1, j), at(i, j + 1) - at(i, j - 1)) / (2 * NE); if (sl > 0.2) continue; const cu = (at(i + 4, j) + at(i - 4, j) + at(i, j + 4) + at(i, j - 4)) / 4 - h, dirt = sp[k * 4 + 2] / 255, lit = sp[k * 4 + 1] / 255, look = smoothstep(6, 4, Math.hypot(x - P.lookout.x, z - P.lookout.z));
    const n = noise2(x * 0.62, z * 0.62, 73) * 0.72 + noise2(x * 0.21, z * 0.21, 74) * 0.5 + noise2(x * 1.4, z * 1.4, 75) * 0.22; basin[k] = 255 * smoothstep(0.06, 0.62, n + Math.max(-0.3, Math.min(0.4, cu * 4)) + 0.27 * Math.max(dirt, look) - 0.09) * smoothstep(0.17, 0.07, sl) * Math.max(dirt, look * 0.9, lit * 0.5, 0.22) * (1 - S);
  } await breathe(); }
  const tBasin = new THREE.DataTexture(basin, NEAR, NEAR, THREE.RedFormat); tBasin.magFilter = tBasin.minFilter = THREE.LinearFilter; tBasin.unpackAlignment = 1; tBasin.needsUpdate = true;
  const tSplat = new THREE.DataTexture(sp, NEAR, NEAR); tSplat.magFilter = THREE.LinearFilter; tSplat.minFilter = THREE.LinearMipmapLinearFilter; tSplat.generateMipmaps = true; tSplat.needsUpdate = true;
  return { near, far, farAt, tNear, tFar, tSplat, basin, tBasin };
}

/** Tiling smooth noise, 4 independent channels, for macro variation. */
function noiseTexture() { const n = 256, d = new Uint8Array(n * n * 4); const per = (x, y, p, s) => { // periodic value noise
    const w = (v) => ((v % p) + p) % p; const xi = Math.floor(x), yi = Math.floor(y); let u = x - xi, v = y - yi; u = u * u * (3 - 2 * u); v = v * v * (3 - 2 * v); const g = (a, b) => noise2(w(a) + 0.0, w(b) + 0.0, s); return (g(xi, yi) * (1 - u) + g(xi + 1, yi) * u) * (1 - v) + (g(xi, yi + 1) * (1 - u) + g(xi + 1, yi + 1) * u) * v; };
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) for (let c = 0; c < 4; c++) { let a = 0.5, f = 6 + c, v = 0; for (let o = 0; o < 4; o++) { v += a * per((i / n) * f, (j / n) * f, f, 40 + c * 7 + o); f *= 2; a *= 0.5; } d[(j * n + i) * 4 + c] = Math.max(0, Math.min(255, 127.5 + v * 165)); }
  const t = new THREE.DataTexture(d, n, n); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.needsUpdate = true; return t; }

/** Baked light map over the 256 m island square. r = sky visibility (ambient occlusion), g = canopy shade of direct sun, b = curvature (0.5 flat, lower = hollow), a = basin (where water collects). */
function bakeLight(ctx, maps) {
  const r = ctx.renderer, rt = new THREE.WebGLRenderTarget(NEAR, NEAR, { depthBuffer: false, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: true });
  const blobs = [...CLIMB_TREES.map((t) => new THREE.Vector4(t.x + (t.kind === 'palm' ? t.h * t.lean : 0), t.z, t.kind === 'elder' ? 11 : t.kind === 'palm' ? 3.4 : t.h * 0.42, 0)), ...CLIMB_TREES.map((t) => new THREE.Vector4(t.x, t.z, t.r, 1)), ...BOULDERS.map((b) => new THREE.Vector4(b.x, b.z, (b.rx + b.rz) * 0.47, 2))];
  const scene = new THREE.Scene(), cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1), quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2)); quad.frustumCulled = false; scene.add(quad);
  quad.material = new THREE.ShaderMaterial({ depthTest: false, depthWrite: false, defines: { NB: blobs.length }, uniforms: { tNear: { value: maps.tNear }, tBasin: { value: maps.tBasin }, uB: { value: blobs } }, vertexShader: 'varying vec2 vUv; void main(){ vUv=uv; gl_Position=vec4(position.xy,0.,1.); }', fragmentShader: /* glsl */`precision highp float; varying vec2 vUv; uniform sampler2D tNear,tBasin; uniform vec4 uB[NB]; ${NOISE}
    float H(vec2 u){ vec4 q=textureLod(tNear,u,0.); return q.x+q.y; }
    void main(){ float h=H(vUv); vec2 p=vUv*256.-128.25; float o=0.; float r0=h21(gl_FragCoord.xy); for(int i=0;i<16;i++){ float a=(float(i)+r0*.6)*.3927; vec2 d=vec2(cos(a),sin(a)); float m=0.; for(int j=0;j<9;j++){ float l=.6*pow(1.55,float(j)); m=max(m,(H(vUv+d*l/256.)-h)/l); } o+=m/sqrt(1.+m*m); } float vis=pow(1.-o/16.,1.25);
      float c=0.; for(int i=0;i<8;i++){ float a=float(i)*.7854; c+=H(vUv+vec2(cos(a),sin(a))*1.6/256.); } c=(h-c/8.);
      float can=0.,ao=1.; for(int i=0;i<NB;i++){ vec4 b=uB[i]; float d=length(p-b.xy); if(b.w<.5) can=max(can,smoothstep(b.z*1.1,b.z*.35,d+(vnoise(p*.9)-.5)*b.z*.7)); else if(b.w<1.5) ao*=1.-.55*exp(-max(d-b.z,0.)/(b.z*1.6+.15)); else ao*=1.-.6*exp(-max(d-b.z*.96,0.)/(.35+b.z*.22)); }
      gl_FragColor=vec4(vis*ao*(1.-.20*can),can,clamp(.5+c*2.2,0.,1.),texture2D(tBasin,vUv).r); }` });
  const ac = r.autoClear; r.autoClear = false; r.setRenderTarget(rt); r.render(scene, cam); quad.material.dispose();
  /** Darken extra spots, e.g. many small trees: list of {x,z,r,k 0..1}. Cheap, call any time. */
  const addShade = (list) => { const n = list.length, g = new THREE.InstancedBufferGeometry(), a = new Float32Array(n * 4); list.forEach((q, i) => a.set([q.x, q.z, q.r, q.k ?? 0.4], i * 4)); g.setIndex([0, 1, 2, 2, 1, 3]); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, -1, 1, 0, 1, 1, 0]), 3)); g.setAttribute('aB', new THREE.InstancedBufferAttribute(a, 4)); g.instanceCount = n;
    const m = new THREE.ShaderMaterial({ depthTest: false, depthWrite: false, transparent: true, blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.ZeroFactor, blendDst: THREE.SrcColorFactor, vertexShader: 'attribute vec4 aB; varying vec2 q; varying float k; void main(){ q=position.xy; k=aB.w; vec2 p=(aB.xy+q*aB.z+128.25)/128.-1.; gl_Position=vec4(p,0.,1.); }', fragmentShader: 'varying vec2 q; varying float k; void main(){ float s=smoothstep(1.,.1,length(q))*k; gl_FragColor=vec4(1.-s,1.,1.,1.); }' });
    const s = new THREE.Scene(), me = new THREE.Mesh(g, m); me.frustumCulled = false; s.add(me); const c0 = r.autoClear, t0 = r.getRenderTarget(); r.autoClear = false; r.setRenderTarget(rt); r.render(s, cam); r.setRenderTarget(t0); r.autoClear = c0; g.dispose(); m.dispose(); };
  r.setRenderTarget(null); r.autoClear = ac; return { rt, addShade };
}

/** Paw prints: a 12 m wrap-around height map stamped on footstep events. r = height (0.5 = level, full range PRINT_H metres), g = coverage.
 *  The ground shader adds it to the relief, so prints have walls, rims, shadows and hold water. Waves and rain wear them away (`wear`, a few passes a second at most). */
const PRINT_M = 12, PRINT_H = 0.08;
function pawPrints(ctx, mapU, sea) {
  const r = ctx.renderer, N = ctx.quality.tier === 'low' ? 1024 : 1536, rt = new THREE.WebGLRenderTarget(N, N, { format: THREE.RGFormat, depthBuffer: false, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: true });
  const cam = new THREE.OrthographicCamera(0, N, N, 0, -1, 1), scene = new THREE.Scene(), geo = new THREE.PlaneGeometry(2, 2), VS = 'varying vec2 q; void main(){ q=position.xy; gl_Position=projectionMatrix*modelMatrix*vec4(position,1.); }';
  const mk = (uniforms, fragmentShader) => { const m = new THREE.ShaderMaterial({ depthTest: false, depthWrite: false, transparent: true, uniforms, vertexShader: VS, fragmentShader }); m.blending = THREE.CustomBlending; m.blendSrc = THREE.SrcAlphaFactor; m.blendDst = THREE.OneMinusSrcAlphaFactor; return m; };
  const stamp = mk({ uYaw: { value: 0 }, uD: { value: 0.3 }, uSeed: { value: 0 } }, `precision highp float; varying vec2 q; uniform float uYaw,uD,uSeed; ${NOISE}
    float pad(vec2 p,vec2 c,vec2 r){ return length((p-c)/r)-1.; }
    void main(){ float c=cos(uYaw),s=sin(uYaw); vec2 p=vec2(c*q.x-s*q.y,s*q.x+c*q.y); float n=vnoise(q*7.+uSeed)-.5,n2=vnoise(q*19.+uSeed)-.5; p+=.05*n; float d=pad(p,vec2(0.,-.20),vec2(.38,.31)); d=min(d,pad(p,vec2(-.42,.20),vec2(.16,.22))); d=min(d,pad(p,vec2(-.155,.45),vec2(.16,.23))); d=min(d,pad(p,vec2(.165,.45),vec2(.16,.23))); d=min(d,pad(p,vec2(.43,.19),vec2(.16,.22)));
      float h=-smoothstep(.22,-.40,d)*(1.+.25*n2)-.22*smoothstep(.9,.2,length(p*vec2(1.,.9)))+(.40+.9*n+.5*n2)*smoothstep(1.35,.55,d)*smoothstep(.08,.42,d); float a=smoothstep(1.,.70,length(q)); gl_FragColor=vec4(.5+.5*clamp(h*uD,-1.,1.),1.,0.,a); }`);
  const flat = mk({ uK: { value: 1 } }, 'uniform float uK; void main(){ gl_FragColor=vec4(.502,0.,0.,uK); }');
  const wearM = mk({ ...mapU, ...sea.uniforms, uC: { value: new THREE.Vector2() }, uK: { value: new THREE.Vector2() } }, `precision highp float; ${TERRAIN_GLSL}${SEA_GLSL} uniform vec2 uC,uK; void main(){ vec2 p=gl_FragCoord.xy*${(PRINT_M / N).toFixed(8)}; p+=${PRINT_M}.*floor((uC-p)/${PRINT_M}.+.5); float y=terrainH(p),k=uK.x; if(y<.8&&y>-.6&&uK.y>0.){ vec2 sa=shoreSA(p); if(sa.x>-9.){ vec2 s0=vec2(0.,sa.y); float e=-9.; for(int i=0;i<3;i++) e=max(e,seaBreaker(s0,seaPhase(s0,uSeaT-float(i)*.13))+.012); k=max(k,uK.y*smoothstep(-.01,.03,e-y)); } } if(k<.004) discard; gl_FragColor=vec4(.502,0.,0.,k); }`);
  const mesh = new THREE.Mesh(geo, stamp); mesh.frustumCulled = false; scene.add(mesh); const px = N / PRINT_M, half = PRINT_M / 2, mod = (v) => ((v % PRINT_M) + PRINT_M) % PRINT_M; let cx = null, cz = null, fresh = 0, tRain = 0, tSea = 0;
  const draw = (x, y, sx, sy) => { mesh.position.set(x, y, 0); mesh.scale.set(sx, sy, 1); r.render(scene, cam); }, full = () => draw(N / 2, N / 2, N, N);
  const pass = (fn) => { const a = r.autoClear, t = r.getRenderTarget(), sh = r.shadowMap.autoUpdate; r.shadowMap.autoUpdate = false; r.autoClear = false; r.setRenderTarget(rt); fn(); r.setRenderTarget(t); r.autoClear = a; r.shadowMap.autoUpdate = sh; };
  pass(() => { mesh.material = flat; full(); });
  ctx.events.on('footstep', ({ pos, surface, strength = 0.7, yaw }) => {
    const snow = ctx.uniforms.uSnow.value > 0.3, soil = surface === 'dirt' || surface === 'puddle'; if (!pos || cx === null || (surface !== 'sand' && !soil && !snow) || Math.abs(pos.x - cx) > half - 1 || Math.abs(pos.z - cz) > half - 1) return;
    const u = stamp.uniforms, k = Math.min(1.1, 0.6 + 0.45 * strength); u.uYaw.value = -(yaw ?? ctx.player.yaw); u.uD.value = k * (snow ? 0.75 : soil ? 0.10 + 0.34 * ctx.uniforms.uWet.value : 0.42); u.uSeed.value = (u.uSeed.value + 7.3) % 91; fresh = 90; const x = mod(pos.x) * px, y = mod(pos.z) * px, R = 0.118 * px;
    pass(() => { mesh.material = stamp; const ox = x < R ? N : x > N - R ? -N : 0, oy = y < R ? N : y > N - R ? -N : 0; draw(x, y, R, R); if (ox) draw(x + ox, y, R, R); if (oy) draw(x, y + oy, R, R); if (ox && oy) draw(x + ox, y + oy, R, R); }); });
  return { texture: rt.texture, res: N,
    /** call every frame: waves wash prints out where they run up, rain and snowfall soften them over a minute or so */
    wear(dt) { if ((fresh -= dt) < 0 || cx === null) return; tRain += dt * (ctx.env.rain + ctx.env.snow * 0.6); tSea += dt; if (tSea < 0.4) return; const k = tRain > 4 ? 0.12 : 0, y = ctx.player.pos.y < 2.2 && ctx.player.pos.x ** 2 + ctx.player.pos.z ** 2 > 4900 ? 0.45 : 0; tSea = 0; if (k) tRain = 0; if (!k && !y) return; pass(() => { mesh.material = wearM; wearM.uniforms.uC.value.set(cx, cz); wearM.uniforms.uK.value.set(k, y); full(); }); },
    /** wipe the strips that scroll in as the player moves */
    follow() { const nx = Math.round(ctx.player.pos.x), nz = Math.round(ctx.player.pos.z); if (cx === null) { cx = nx; cz = nz; return; } if (nx === cx && nz === cz) return; const dx = nx - cx, dz = nz - cz; pass(() => { mesh.material = flat; if (Math.abs(dx) >= half || Math.abs(dz) >= half) full(); else { for (let i = 0; i < Math.abs(dx); i++) { const c = mod(dx > 0 ? cx + half + i + 0.5 : cx - half - i - 0.5) * px; draw(c, N / 2, px * 0.5, N); } for (let i = 0; i < Math.abs(dz); i++) { const c = mod(dz > 0 ? cz + half + i + 0.5 : cz - half - i - 0.5) * px; draw(N / 2, c, N, px * 0.5); } } }); cx = nx; cz = nz; } };
}

/** Standing water. level = { crack, pool, ice } 0..1: rain fills the cracks first, then the basins; sun, heat and wind dry them; frost turns them to ice. Publishes ctx.puddles. */
const POOL = 0.034;
function puddles(ctx, maps) {
  const u = { uPud: { value: new THREE.Vector4(0, 0, 0, 0) }, uRing: { value: Array.from({ length: 6 }, () => new THREE.Vector4(0, 0, -9, 0)) } }, L = u.uPud.value, e = ctx.env; let wet0 = 0, nr = 0;
  const cell = (x, z, a) => { const u = (x + NH) / NE, v = (z + NH) / NE; if (u < 0 || v < 0 || u >= NEAR - 1 || v >= NEAR - 1) return 0; const i = u | 0, j = v | 0, p = u - i, q = v - j, k = j * NEAR + i; return ((a[k] * (1 - p) + a[k + 1] * p) * (1 - q) + (a[k + NEAR] * (1 - p) + a[k + NEAR + 1] * p) * q) / 255; };
  const P = (ctx.puddles = { /** uPud = crack level, pool level, ice, rain */ uniforms: u,
    /** metres of standing water (rain puddles and beach pools, not sea or pond) at x,z; 0 when dry. Mean over the small relief. */
    depthAt(x, z) { const b = cell(x, z, maps.basin); if (b < 0.02) return 0; const h = ctx.terrainMaps.heightAt(x, z), sand = h < 1 && x * x + z * z > 3600, lv = sand ? 0.8 * smoothstep(0.62, 0.3, h) : L.y; return Math.max(0, -0.010 + 0.0065 * (sand ? lv : L.x) + b * POOL * lv + 0.002); },
    /** 0..1 */ get level() { return L.y; }, /** 0 water .. 1 ice */ get frozen() { return L.z; },
    /** start a ring on the water, k about 0.3 (paw) .. 1 (splash) */ ring(x, z, k = 0.5) { u.uRing.value[nr++ % 6].set(x, z, ctx.uniforms.uTime.value, k); }, set(crack, pool = crack, ice = L.z) { L.set(crack, pool, ice, L.w); } });
  const on = (n, f) => ctx.events.on(n, (q) => { const p = q.pos; if (p && L.z < 0.5 && P.depthAt(p.x, p.z) > 0.002) P.ring(p.x, p.z, f(q)); }); on('footstep', (q) => 0.25 + 0.35 * (q.strength ?? 0.6)); on('land', (q) => 0.6 + 0.5 * (q.strength ?? 0.6)); on('impact', (q) => Math.min(1, 0.2 + 0.2 * (q.strength ?? 1)));
  return { u, update(dt) {
    if (Math.abs(e.wet - wet0) > 0.25) { L.x = L.y = e.wet > wet0 ? e.wet : Math.min(L.y, e.wet); if (e.temperature < 0) L.z = 1; } wet0 = e.wet; // the weather was set in one jump
    const T = e.temperature, dry = 0.0012 + 0.0032 * e.sunVisible * (1 - e.night) + 0.0002 * Math.hypot(e.wind.x, e.wind.z) + 0.0005 * Math.max(T - 24, 0), melt = e.snowCover > 0.02 && T > 0.5 ? 0.012 : 0, fill = e.rain + melt * 25;
    if (fill > 0.02) { L.x = Math.min(1, L.x + fill * 0.075 * dt); L.y = Math.min(1, L.y + fill * 0.034 * dt * smoothstep(0.25, 0.8, L.x)); } else if (T > -0.5) { L.y = Math.max(0, L.y - dry * dt); L.x = Math.max(0, L.x - dry * dt * (L.y > 0.15 ? 0.25 : 1.6)); }
    L.z = Math.min(1, Math.max(0, L.z + (T < -0.5 ? 0.05 : T > 1.5 ? -0.09 : 0) * dt)); L.w = e.rain; } };
}

/** GLSL for anyone who wants the ground: float terrainH(vec2 xz), vec3 terrainN(vec2 xz). Uniforms in ctx.terrainMaps.uniforms. */
export const TERRAIN_GLSL = /* glsl */`
uniform sampler2D tHNear,tHFar;
vec4 terrainRaw(vec2 p){ if(max(abs(p.x),abs(p.y))<127.) return textureLod(tHNear,(p+128.25)/256.,0.); return textureLod(tHFar,(p+320.)/2.5/257.+.5/257.,0.); }
float terrainH(vec2 p){ vec4 q=terrainRaw(p); return q.x+q.y; }
vec3 terrainN(vec2 p){ vec4 q=terrainRaw(p); return vec3(q.z,sqrt(max(.01,1.-q.z*q.z-q.w*q.w)),q.w); }
`;

const F = (v, n = 5) => v.toFixed(n), LQ = TILE.map((t) => F(1 / t)), RDEP = [0.034, 0.058, 0.058, 0.060, 0.26, 0.068], /* metres the relief is drawn deep. More than DEPTH, which the water levels and the painted normals go by; the normals are turned up to match (NK) */ NK = RDEP.map((d, i) => F(i === 4 ? 1.2 : Math.min(1.9, (d / DEPTH[i]) ** 0.8), 2));
/** height in metres of the broad lumps, on soft ground and on rock */
const LUMP = ['.40', '.75'];
/** functions + per-pixel globals of the ground material */
const GROUND_FN = /* glsl */`
vec3 gN,gRip=vec3(0.); vec2 gP,gVo; float gR,gAO,gSky,gCan,gFilm,gRock,gHz,gVb,gNy,gSh=1.,gGl=0.,gFp,gW=-1.,gWm=0.,gMir=0.,gSand,gT;
void tap(float l,vec2 uv,vec2 dx,vec2 dy,out vec4 a,out vec4 n){ vec3 u=vec3(uv,l); a=textureGrad(tAlb,u,dx,dy); n=textureGrad(tNrm,u,dx,dy);
#ifdef VARY
  // second, shifted copy cross-faded by low-frequency noise: hides the tiling
  if(gVb>.01){ vec3 v=vec3(uv+gVo,l); vec4 a2=textureGrad(tAlb,v,dx,dy),n2=textureGrad(tNrm,v,dx,dy); float k=clamp(gVb+(a2.a-a.a)*1.2*gVb*(1.-gVb)*4.,0.,1.); a=mix(a,a2,k); n=mix(n,n2,k); }
#endif
  a.rgb*=a.rgb; n=gtN(n); }
// height of the relief above the mesh in metres: dominant layer + paw prints
float rLay,rLod,rPiv,rDep,rFade; bool rPr=false; vec2 rU,rP,rUd,rPd;
float elev(vec2 uv,vec2 p){ float h=(textureLod(tHgt,vec3(uv,rLay),rLod).r-rPiv)*rDep; if(rPr){ vec2 q=textureLod(tPrint,p/PRM,0.).rg; h=h*(1.-.8*q.g)+(q.r-.502)*PRH*rFade; } return h; }
#define ELEV(e) elev(rU+rUd*(e),rP+rPd*(e))
/** Sun glints on single grains. Cells have fixed places in the world and double in size with distance (two sizes cross-faded), each with its own mirror direction. */
float glintAt(vec2 p,float c,vec2 hs){ vec2 q=p/c,i=floor(q),r=h22(i+3.1),m=(h22(i+41.7)-.5)*1.9; float d=length(q-i-.3-.4*r); vec2 e=hs-m; return smoothstep(.40,.12,d)*exp(-dot(e,e)*640.)*(.0016/c); }
float glint(vec2 p,vec3 H,vec3 n,float fp){ vec2 hs=H.xz/max(H.y,.2)-n.xz/max(n.y,.2)*.35; float l=max(log2(fp*1.5/.0016),0.),k=floor(l); float c=.0016*exp2(k); return 13.*mix(glintAt(p,c,hs),glintAt(p,c*2.,hs),l-k); }
/** Surface of standing water: xy = slope, z = curvature (drives the caustics). Wind ripples in moving gust patches, rain rings, rings from paws. */
vec3 ripples(vec2 p,float cd){ vec3 r=vec3(0.); float wl=length(uWindG); vec2 w=uWindG/max(wl,.1); float g=vnoise(p*.55-w*uTimeG*.9)*.9+.1,a=smoothstep(1.,11.,wl)*g*g*(1.-uPud.z);
  if(a>.01){ vec2 d1=w,d2=vec2(w.x*.80-w.y*.60,w.x*.60+w.y*.80),d3=vec2(w.x*.87+w.y*.49,-w.x*.49+w.y*.87); float n1=vnoise(p*1.9-w*uTimeG*.35),n2=vnoise(p*3.7+w.yx*uTimeG*.2),wb=9.*n1+4.*n2; float p1=dot(p,d1)*38.-uTimeG*11.+wb,p2=dot(p,d2)*59.-uTimeG*15.+wb*1.4,p3=dot(p,d3)*97.-uTimeG*21.-wb*1.9; a*=.35+1.1*n2; float f=1.-smoothstep(5.,13.,cd); r+=vec3((d1*cos(p1)*.036+(d2*cos(p2)*.042*(.4+n1)+d3*cos(p3)*.042)*f)*a,(sin(p1)+sin(p2)*f+sin(p3)*f)*.33*a); }
  if(uPud.w>.01&&cd<16.&&uPud.z<.5){ float f=1.-cd/16.; for(int k=0;k<2;k++){ vec2 q=p*(5.5+float(k)*3.1)+float(k)*7.3,i=floor(q),e=q-i-.5; vec3 h=vec3(h22(i),h21(i+4.)); float cy=uTimeG*(1.2+h.z*.6)+h.x*7.,t=fract(cy),on=step(h21(i+floor(cy)*1.7),.2+uPud.w*.55); vec2 d=e-(h.xy-.5)*.4; float l=length(d),z=l-t*.40,s=exp(-abs(z)*24.)*(1.-t)*on*f; r+=vec3(d/max(l,.03)*sin(z*46.)*.34*s,cos(z*46.)*.8*s); } }
  if(cd<12.) for(int k=0;k<6;k++){ vec4 q=uRing[k]; float t=uTimeG-q.z; if(q.w<=0.||t>2.2||t<0.) continue; vec2 d=p-q.xy; float l=length(d),z=l-t*.46; if(abs(z)>.30) continue; float s=exp(-z*z*150.)*exp(-t*1.9)*q.w*smoothstep(0.,.08,t); r+=vec3(d/max(l,.02)*cos(z*78.)*.34*s,-sin(z*78.)*s); }
  return r; }
`;
/** replaces map_fragment: material weights, relief march, layer blend, micro detail, water level */
const GROUND_MAP = /* glsl */`
vec2 P=vWp.xz; float cd=distance(vWp,cameraPosition); vec2 uvN=(P+128.25)/256.; vec4 hN=texture2D(tHNear,uvN),L=texture2D(tLight,uvN),S=texture2D(tSplat,uvN); bool inN=max(abs(P.x),abs(P.y))<126.; if(!inN){ hN.zw=normalize(vNg).xz; L=vec4(1.,0.,.5,0.); S=vec4(1.,0.,0.,0.); }
vec3 N=vec3(hN.z,0.,hN.w); N.y=sqrt(max(.01,1.-dot(N.xz,N.xz))); vec4 m1=texture2D(tMacro,P*.011),m2=texture2D(tMacro,P*.093+.37);
vec2 dX=dFdx(P),dY=dFdy(P); vec3 dX3=dFdx(vWp),dY3=dFdy(vWp); gFp=sqrt(min(dot(dX3,dX3),dot(dY3,dY3))); float vk=m2.g*7.+m1.g*4.,vi=floor(vk); vec2 o1=fract(sin(vi*vec2(12.7,7.3))*43.7),o2=fract(sin((vi+1.)*vec2(12.7,7.3))*43.7),vo; gVb=smoothstep(.5-VARY,.5+VARY,fract(vk)); if(gVb<.5){ vo=o1; gVo=o2-o1; } else { vo=o2; gVo=o1-o2; gVb=1.-gVb; }
float y=vWp.y;
#if G_EDGE
float wR=smoothstep(.80,.68,N.y+(m2.r-.5)*.16); float reef=y<-.35?smoothstep(.56,.66,m1.b+.35*(m2.b-.5))*smoothstep(-1.,-2.2,y):0.;
float k=1.-wR,wP=k*max(S.a,reef); k-=wP; float wD=k*S.b; k-=wD; float wS=k*(inN?smoothstep(.22,.78,S.r+(m2.b-.5)*.75+(m1.g-.5)*.5)*smoothstep(0.,.2,S.r):1.); k-=wS;
#else
const float wR=0.,reef=0.,wP=0.,wS=0.; float k=1.;
  #if G_DIRT
float wD=S.b; k-=wD;
  #else
const float wD=0.;
  #endif
#endif
 float wL=k*clamp(S.g*1.25+(m2.b-.5)*1.3*smoothstep(0.,.3,S.g),0.,1.),wG=k-wL;
float cav=1.,sAmp=.35+1.1*smoothstep(.35,.65,m1.g+.4*(m2.a-.5)),sh=1.; vec3 V=(cameraPosition-vWp)/cd,Vs=V/max(dot(V,N),.2),Q=vWp;
// --- standing water: level above the mesh in metres. Rain fills the cracks, then the basins; on the beach ground water stands in ripple troughs and prints
#if G_WET
float flatK=smoothstep(.955,.988,N.y)*(1.-wR)*step(.05,y)*(inN?1.:0.),tide=S.r*smoothstep(.62,.28,y),ckL=max(uPud.x*(1.-S.r),tide),poL=max(uPud.y*(1.-S.r*.9),tide*.8); gT=-.010+.0065*ckL+L.a*${F(POOL, 4)}*poL; bool wet=flatK>.01&&max(ckL,poL)>.01&&cd<70.;
if(wet&&L.a*poL>.2&&cd<WAVES){ gRip=ripples(P,cd); Q-=Vs*max(gT,0.)*.72+vec3(gRip.x,0.,gRip.y)*max(gT,0.)*.8; } // the bed seen through the flat water, bent by it
#endif
#if G_FAR
sh=1.-.10*smoothstep(.75,.15,uSunR.y);
#else
// --- relief: march the view ray through the height field of the strongest layer (parallax occlusion), then toward the light for self-shadowing
if(cd<uRelief.y){ float w0=.0,q=1.; rDep=0.; rLay=0.; rPiv=.5;
  #define DOM(w,l,q_,d,p_) if(w>w0){ w0=w; rLay=l; q=q_; rDep=d; rPiv=p_; }
  DOM(wG,1.,${LQ[1]},${F(RDEP[1])},.42) DOM(wL,2.,${LQ[2]},${F(RDEP[2])},${F(PIVOT[2])})
  #if G_EDGE
  DOM(wS,0.,${LQ[0]},${F(RDEP[0])}*sAmp,${F(PIVOT[0])})
  #endif
  #if G_DIRT
  DOM(wD,3.,${LQ[3]},${F(RDEP[3])},${F(PIVOT[3])})
  #endif
  #if G_EDGE
  DOM(wP,5.,${LQ[5]},${F(RDEP[5])},${F(PIVOT[5])}) DOM(wR,4.,${LQ[4]},${F(RDEP[4])},${F(PIVOT[4])})
  #endif
  rFade=smoothstep(1.,.58,cd/(uRelief.x*(rLay==1.?.72:1.))); rDep*=smoothstep(.45,.75,w0)*(1.-.8*uSnowT); if(reef>.01) rDep=0.;
  #if G_DIRT
  rPr=cd<min(9.,uRelief.x)&&max(max(wS,wD),uSnowT)>.3&&y>-.4&&textureLod(tPrint,P/PRM,5.).g>.004;
  #endif
  if(rDep>.0008||rPr){
  #if G_EDGE
    vec3 an=abs(N); int ax=rLay==4.?(an.x>an.y*.9&&an.x>an.z?0:(an.z>an.y*.9?2:1)):1;
  #else
    const int ax=1;
  #endif
    vec3 W=Q*q; rU=ax==1?W.xz:(ax==0?W.zy:W.xy); if(rLay!=4.) rU+=vo; rP=Q.xz;
    rLod=max(log2(gFp*q*THN)+.5,0.); float e=0.,full=rDep,eT;
  #if POM > 0
    if(rFade>0.){ vec3 vq=Vs*q; rUd=ax==1?vq.xz:(ax==0?vq.zy:vq.xy); rPd=Vs.xz; rDep*=rFade*min(1.,.35+dot(V,N)*1.6); float eB=-rPiv*rDep-(rPr?.034*rFade:0.); eT=(1.-rPiv)*rDep+(rPr?.012*rFade:0.);
      RELIEF_WALK(ELEV,eT,eB,length(rUd)*(eT-eB)*THN*exp2(-rLod)*.3,e) Q+=Vs*e; rU+=rUd*e; rP=Q.xz; if(!rPr){ e*=full/max(rDep,1e-4); rDep=full; } }
    else
  #endif
    e=elev(rU,rP);
    { float hb=textureLod(tHgt,vec3(rU,rLay),max(rLod,1.)+4.).r; cav=clamp(1.+((rDep>.0008?(e/rDep+rPiv):hb)-hb)*smoothstep(uRelief.y,uRelief.y*.6,cd)*(rLay==4.?.6:1.5),.45,1.18); } // lower than its surroundings = less sky
    // the bumps' own shadow. It goes on past the walked relief with fewer looks
    float nl=dot(N,uSunR); if(nl>.01&&uSunR.y>0.){ eT=(1.-rPiv)*rDep+(rPr?.012*rFade:0.); vec3 Ls=uSunR/max(nl,.13),lq=Ls*q; rUd=ax==1?lq.xz:(ax==0?lq.zy:lq.xy); rPd=Ls.xz; rLod+=.5; float rise=eT-e; if(rise>.0005&&length(rUd)*rise*THN*exp2(-rLod)>.4){ float lk=reliefLooks(cd); RELIEF_SUN(ELEV,e,lk>1.?rise:rise*.6,lk,sh) } }
  }
  sh=mix(1.-.10*smoothstep(.75,.15,uSunR.y),sh,smoothstep(uRelief.y,uRelief.y*.6,cd)); }
else sh=1.-.10*smoothstep(.75,.15,uSunR.y);
#endif
P=Q.xz;
// height blend: layers are folded in one by one, the taller texel wins across a soft seam
vec4 a,n,A=vec4(0.),T=vec4(0.,0.,1.,1.); vec3 rn=vec3(0.); float H=-9.,kS=0.,kC=0.,kJ,el=0.,hollow=.72+.56*L.b;
#define JOIN(w,nv,d_,p_) { float h=w+a.a*.8*min(1.,w*5.),j=clamp((h-H)*3.6+.5,0.,1.); A=mix(A,a,j); T.zw=mix(T.zw,n.zw,j); rn=mix(rn,nv,j); el=mix(el,(a.a-p_)*d_,j); H=max(H,h); kS*=1.-j; kC*=1.-j; kJ=j; }
#define JOIN_SOFT(w,nv,d_,p_) JOIN(w,nv,d_,p_) el+=.014*kJ; // plants and leaves soak up the first water: only real basins flood
if(wG>.02){ float q=${LQ[1]}; tap(1.,P*q+vo,dX*q,dY*q,a,n); a.rgb*=mix(vec3(1.),mix(vec3(1.25,1.05,.62),vec3(.80,1.04,.80),smoothstep(.3,.7,m1.b)),.75)*hollow; JOIN_SOFT(wG,vec3(n.x,0.,n.y)*${NK[1]},.022,.62) }
if(wL>.02){ float q=${LQ[2]}; tap(2.,P*q+vo,dX*q,dY*q,a,n); a.rgb*=hollow; JOIN_SOFT(wL,vec3(n.x,0.,n.y)*${NK[2]},${F(DEPTH[2])},${F(PIVOT[2])}) }
#if G_EDGE
if(wS>.02){ float q=${LQ[0]}; tap(0.,P*q+vo,dX*q,dY*q,a,n); a.rgb*=mix(vec3(1.10,1.02,.90),vec3(1.04,1.,.96),m2.a); n.xy*=sAmp; JOIN(wS,vec3(n.x,0.,n.y)*${NK[0]},${F(DEPTH[0])}*sAmp,${F(PIVOT[0])}) kS=mix(kS,1.,kJ); }
#endif
#if G_DIRT
if(wD>.02){ float q=${LQ[3]}; tap(3.,P*q+vo,dX*q,dY*q,a,n); a.rgb*=hollow; JOIN(wD,vec3(n.x,0.,n.y)*${NK[3]},${F(DEPTH[3])},${F(PIVOT[3])}) }
#endif
#if G_EDGE
if(wP>.02){ float q=${LQ[5]}; tap(5.,P*q+vo,dX*q,dY*q,a,n); if(reef>.01){ vec3 cc=mix(vec3(.40,.23,.17),vec3(.17,.21,.13),smoothstep(.35,.6,m2.a)); cc=mix(cc,vec3(.30,.25,.31),smoothstep(.55,.7,m2.r)); a.rgb=mix(a.rgb,cc*(.35+1.3*a.a),reef); } JOIN(wP,vec3(n.x,0.,n.y)*${NK[5]},${F(DEPTH[5])},${F(PIVOT[5])}) }
#endif
vec3 bw=vec3(0.,1.,0.);
#if G_EDGE
if(wR>.02){ float q=${LQ[4]}; vec3 b=pow(abs(N),vec3(5.)); b.y*=.8; b/=b.x+b.y+b.z; b=max(b-.12,0.); b/=b.x+b.y+b.z; bw=b; vec3 dx=dX3*q,dy=dY3*q,u=Q*q,cn=vec3(0.); vec4 ca=vec4(0.),c,t; vec2 ro=vec2(0.); gVb=0.;
  if(b.x>.01){ tap(4.,u.zy,dx.zy,dy.zy,c,t); ca+=c*b.x; ro+=t.zw*b.x; cn+=vec3(0.,t.y,t.x)*b.x; } if(b.z>.01){ tap(4.,u.xy,dx.xy,dy.xy,c,t); ca+=c*b.z; ro+=t.zw*b.z; cn+=vec3(t.xy,0.)*b.z; } if(b.y>.01){ tap(4.,u.xz,dx.xz,dy.xz,c,t); ca+=c*b.y; ro+=t.zw*b.y; cn+=vec3(t.x,0.,t.y)*b.y; }
  // the same rock again at 3x size for the big ledges and faults
  const float g=.31; float kx=smoothstep(.35,.65,b.x/(b.x+b.z+1e-4)),lm=0.,ao=0.; if(kx>.01){ tap(4.,u.zy*g,dx.zy*g,dy.zy*g,c,t); cn+=vec3(0.,t.y,t.x)*1.25*kx; lm+=dot(c.rgb,vec3(.4))*kx; ao+=t.w*kx; } if(kx<.99){ tap(4.,u.xy*g,dx.xy*g,dy.xy*g,c,t); cn+=vec3(t.xy,0.)*1.25*(1.-kx); lm+=dot(c.rgb,vec3(.4))*(1.-kx); ao+=t.w*(1.-kx); } ca.rgb*=.35+3.1*lm; ro.y*=mix(1.,ao,.8);
  a=ca; n=vec4(0.,0.,ro); JOIN(wR,cn*1.15,0.,0.) kC=mix(kC,1.,kJ); }
#endif
// lumps of half a metre to two, too broad for the tiles: they carry light and shade across lawns and paths at any distance
{ const float ld=1.5/256.; vec2 lp=P*.093+.37; vec2 lg=(vec2(texture2D(tMacro,lp+vec2(ld,0.)).r,texture2D(tMacro,lp+vec2(0.,ld)).r)-texture2D(tMacro,lp).r)*(.093/ld); rn.xz-=lg*mix(${LUMP[0]},${LUMP[1]},wR)*smoothstep(-.2,.3,y); T.w*=mix(1.,.72+.42*m2.r,.8); }
T.w*=min(cav,1.); vec3 col=A.rgb*(.78+.44*m1.a)*mix(1.,cav,.55);
// --- micro detail: grains, crumbs, veins, crystals, moss leaflets. Coarse copy to 9 m, fine copy (0.3 mm per texel) to 3.5 m
#if MICRO > 0
if(cd<(MICRO>1?8.5:3.2)&&uSnowT<.9){ float ml=1.,mq=${F(1 / MTILE[1])},ms=wD+wP,w0=ms; vec3 am=vec3(.75,.55,.8); // normal, brightness, tint strength
  if(wG>w0){ w0=wG; ml=4.; mq=${F(1 / MTILE[4])}; am=vec3(.5,.45,.0); } if(wL>w0){ w0=wL; ml=2.; mq=${F(1 / MTILE[2])}; am=vec3(.8,.75,.3); } if(wS>w0){ w0=wS; ml=0.; mq=${F(1 / MTILE[0])}; am=vec3(.70,.85,.75); } if(wR>w0){ w0=wR; ml=3.; mq=${F(1 / MTILE[3])}; am=vec3(.85,.7,.7); }
  if(wG<.7||cd<2.5){ vec2 up=P,ux=dX,uy=dY; int ax=1; if(ml==3.){ if(bw.x>bw.y&&bw.x>bw.z){ ax=0; up=Q.zy; ux=dX3.zy; uy=dY3.zy; } else if(bw.z>bw.y){ ax=2; up=Q.xy; ux=dX3.xy; uy=dY3.xy; } }
    float s0=smoothstep(.35,.75,w0)*(1.-uSnowT); vec2 mn=vec2(0.); vec3 mc=vec3(1.); const mat2 rt=mat2(.8,.6,-.6,.8);
    { float g=mq*(ml==0.?.43:.27),f=smoothstep(MICRO>1?8.5:3.2,MICRO>1?4.5:1.6,cd)*s0*(ml==0.?.55:.75); vec4 t=textureGrad(tMic,vec3(up*g,ml),ux*g,uy*g); mn+=(t.xy*2.-1.)*am.x*f; mc*=mix(1.,t.b*2.,am.y*f)*mix(vec3(1.),mix(vec3(1.10,1.,.84),vec3(.92,1.,1.10),t.a),am.z*f*.7); }
  #if MICRO > 1
    if(cd<3.5){ float f=smoothstep(3.5,1.4,cd)*s0; vec4 t=textureGrad(tMic,vec3(rt*up*mq,ml),rt*ux*mq,rt*uy*mq); mn+=((t.xy*2.-1.)*rt)*am.x*f; mc*=mix(1.,t.b*2.,am.y*f)*mix(vec3(1.),mix(vec3(1.11,1.,.83),vec3(.91,1.,1.12),t.a),am.z*f); }
  #endif
    col*=mc; rn+=ax==1?vec3(mn.x,0.,mn.y):(ax==0?vec3(0.,mn.y,mn.x):vec3(mn,0.)); } }
#endif
// --- paw prints pressed into sand, mud and snow
#if G_DIRT
#if !G_FAR
if(rPr){
#else
if(cd<7.&&max(max(wS,wD),uSnowT)>.3&&y>-.4&&textureLod(tPrint,P/PRM,5.).g>.004){ float rFade=smoothstep(7.,5.,cd);
#endif
  const float pe=PRM/PRN; vec2 pu=P/PRM; vec2 p0=textureLod(tPrint,pu,0.).rg; float px=textureLod(tPrint,pu+vec2(1./PRN,0.),0.).r-textureLod(tPrint,pu-vec2(1./PRN,0.),0.).r,pz=textureLod(tPrint,pu+vec2(0.,1./PRN),0.).r-textureLod(tPrint,pu-vec2(0.,1./PRN),0.).r; float pd=clamp((.502-p0.r)*2.6,0.,1.)*rFade; p0.g*=rFade;
  rn.xz=rn.xz*(1.-p0.g*.6)-vec2(px,pz)*(PRH*.5/pe)*rFade; el=el*(1.-.8*p0.g)+(p0.r-.502)*PRH; col*=mix(vec3(1.),vec3(.74,.68,.61),pd*(1.-uSnowT)); T.w*=1.-.45*pd; }
#endif
// wet sand: damp band above the water, mirror film where the last wave just drained
float beach=S.r; gFilm=0.; float damp=0.;
#if G_WET > 1
if(y<.75&&beach>.01){ vec2 sa=shoreSA(P); damp=1.-smoothstep(.17,.36,y+(m2.r-.5)*.16+(1.-uSea.y)*.1); if(sa.x>-9.&&y>-.4){ vec2 s0=vec2(0.,sa.y); float e=0.; for(int i=0;i<4;i++){ float ag=float(i)*.75; float ph=seaPhase(s0,uSeaT-ag); e=max(e,seaBreaker(s0,ph)-ag*.012+.012); } gFilm=smoothstep(-.012,.012,e-y-(A.a-.4)*.02); } damp=max(damp,gFilm)*beach; }
damp=max(damp,(1.-beach)*smoothstep(3.32,3.12,y)*step(.5,S.a+S.b)*smoothstep(20.,17.,distance(P,vec2(${PLACES.pond.x}.,${PLACES.pond.z}.))));
#endif
#if G_WET
if(wet){ gW=(gT-el)*flatK-(1.-flatK)*.02; damp=max(damp,smoothstep(-.012,-.001,gW)*max(tide*.9,.4*smoothstep(0.,.1,max(uPud.x,uPud.y)))); }
#endif
col*=mix(vec3(1.),vec3(.50,.47,.44),damp*.92);
gAO=mix(1.,T.w,.85); gSky=L.r; gCan=L.g; gRock=kC; gR=mix(T.z,.42,damp*.8); gR=mix(gR,.07,gFilm*.9); gSand=kS; gP=P; gNy=N.y; gSh=sh; gMir=gFilm*.85;
gGl=max(kS*(1.-damp)*.8,uSnowT)*smoothstep(12.,7.,cd)*step(.03,uSunR.y);
gN=normalize(N+rn*mix(1.,.25,gFilm)); gHz=mix(1.,smoothstep(-.10,.24,dot(N,uSunR)),kC);
diffuseColor.rgb*=col;`;
/** after rain wetness and snow: the flat water surface lies on top of everything */
const GROUND_WATER = /* glsl */`
#if G_WET
if(gW>0.){ float cd=distance(vWp,cameraPosition),wm=smoothstep(0.,.0018+cd*.0005,gW),ice=uPud.z,bch=gSand; if(uSnowT>.02) wm*=1.-ice*smoothstep(.30,.62,uSnowT*.75+vnoise(vWp.xz*2.1)*.5-.2);
  vec3 wn=normalize(vec3(-gRip.x,1.,-gRip.y)); float up=max(uSunR.y,0.),lit=mix(1.,clamp(dot(gN,uSunR),0.,1.)/max(dot(wn,uSunR),.12),.7*step(.03,uSunR.y));
  vec3 bed=diffuseColor.rgb*mix(1.,min(lit,1.6),wm)*(1.+clamp(gRip.z,-.5,1.4)*.55*min(1.,gW*90.)*(1.-ice)); // ripples focus the light on the bed
  vec3 mud=mix(vec3(.115,.086,.058),vec3(.17,.19,.16),bch); bed=mix(mud,bed,exp(-gW*mix(vec3(26.,33.,46.),vec3(9.,5.,6.),bch)));
  if(ice>.01){ float v=abs(vnoise(vWp.xz*3.3+1.7*vnoise(vWp.xz*1.3))-.5),v2=abs(vnoise(vWp.xz*8.1+2.*vnoise(vWp.xz*4.))-.5); bed=mix(bed,vec3(.42,.52,.58),ice*(.22+.5*vnoise(vWp.xz*5.)*vnoise(vWp.xz*17.)+.24*smoothstep(.016,.0,v)+.16*smoothstep(.022,0.,v2))); }
  diffuseColor.rgb=mix(diffuseColor.rgb,bed,wm); wxSnow*=1.-wm; normal=normalize(mix(normal,(viewMatrix*vec4(wn,0.)).xyz,wm)); roughnessFactor=mix(roughnessFactor,mix(.045+cd*.0015,.13,ice),wm); gWm=wm; gGl*=1.-wm; gMir=max(gMir*(1.-wm),wm*(1.-.45*ice)); }
#endif
gMir*=1.-wxSnow;`;

/** relief = marching steps, shadow = steps toward the light, micro = close-up texture taps. Relief ends at 9.5 m, micro at 8.5 m, glints at 12 m (low: micro to 3 m, no relief, no glints). */
export const DETAIL = { low: { pom: 0, shadow: 0, micro: 1, waves: '9.' }, medium: { pom: 8, shadow: 4, micro: 2, waves: '26.' }, high: { pom: 16, shadow: 6, micro: 2, waves: '40.' }, ultra: { pom: 18, shadow: 7, micro: 2, waves: '40.' } };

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
  // what kinds of ground each node holds: 4 = the strip the waves wash, 3 = sand above it, 2 = rock, gravel, sea floor and all past the splat map, 1 = worn trail, 0 = grass and leaf litter only
  const kinds = [], O4 = {}; { const n = WORLD_SIZE / L0, a = new Uint8Array(n * n), sp = maps.tSplat.image.data; for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const x0 = -FH + i * L0, z0 = -FH + j * L0; let k = 0, lo = 99, hi = -99; const off = Math.max(Math.abs(x0 + 4), Math.abs(z0 + 4)) > 122; if (off) { bounds(x0, z0, L0, O4); lo = O4.min; hi = O4.max; k = 2; } else for (let v = -1; v <= L0 / NE + 1; v++) for (let u = -1; u <= L0 / NE + 1; u++) { const q = Math.round((z0 + NH) / NE + v) * NEAR + Math.round((x0 + NH) / NE + u), h = maps.near[q]; lo = Math.min(lo, h); hi = Math.max(hi, h); if (sp[q * 4] > 3 && h > -0.5) k = 3; else if (k < 2 && (h < 0 || sp[q * 4 + 3] > 3 || Math.hypot(maps.near[q + 1] - h, maps.near[q + NEAR] - h) / NE > 0.48)) k = 2; else if (k < 1 && sp[q * 4 + 2] > 3) k = 1; } if (lo < 1.05 && hi > -0.6) k = 4; a[j * n + i] = k; } kinds.push({ n, a });
    for (let l = 1; l < 5; l++) { const p = kinds[l - 1], m = p.n >> 1, b = new Uint8Array(m * m); for (let j = 0; j < m; j++) for (let i = 0; i < m; i++) { const k = j * 2 * p.n + i * 2; b[j * m + i] = Math.max(p.a[k], p.a[k + 1], p.a[k + p.n], p.a[k + p.n + 1]); } kinds.push({ n: m, a: b }); } }
  const r0 = () => 26 + 8 * ctx.quality.terrain; const lod = new QuadLod({ half: FH, root: 128, cell: 0.5, r0: r0(), bounds, kinds: 7, kind(x, z, s, l, d) { const K = kinds[l], k = K ? K.a[Math.floor((z + FH) / s) * K.n + Math.floor((x + FH) / s)] ?? 4 : 4; return d > Math.max(12, ctx.relief?.value.y ?? 0) ? (k > 3 ? 6 : k > 1 ? 5 : 4) : Math.min(k, 3); } });

  const prints = pawPrints(ctx, mapU, sea), pud = puddles(ctx, maps); let tier = '';
  // one material for each kind of ground, so that no pixel carries the code for ground that is not there: grass and litter, trail, everything; then the same past the metres where bumps shade each other (relief.lit, 12 at least), where relief, grains and prints have faded out. wet = after rain or in snow
  const KIND = { litter: [0, 0, 0, 0], trail: [1, 0, 0, 0], rock: [1, 1, 0, 0], shore: [1, 1, 2, 0], far: [1, 0, 0, 1], farRock: [1, 1, 0, 1], farShore: [1, 1, 2, 1], wet: [1, 0, 1, 0], farWet: [1, 0, 1, 1] }, mats = {}; // trail, all layers, standing water (2: and waves), far
  for (const k in KIND) { const [G_DIRT, G_EDGE, G_WET] = KIND[k], m = (mats[k] = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, metalness: 0 })); m.defines = { ...m.defines, ...LOD_DEFINES, G_DIRT, G_EDGE, G_WET, PRM: PRINT_M.toFixed(1), PRH: PRINT_H.toFixed(3), VARY: low ? '.03' : '.07', PRN: prints.res.toFixed(1) }; }
  /** detail steps by tier: relief march, relief shadow, micro taps */
  const detail = () => { const t = ctx.quality.key; if (t === tier) return; tier = t; const d = { waves: (DETAIL[t] || DETAIL.medium).waves, ...ctx.quality.relief }; for (const k in mats) { const far = KIND[k][3], m = mats[k]; Object.assign(m.defines, { THN: texelsRead(tex.res, ctx.quality), POM: far ? 0 : d.pom, PSH: far ? 0 : d.shadow, MICRO: far ? 0 : d.micro, G_FAR: far, WAVES: d.waves }); m.needsUpdate = true; } }; detail();
  const relief = reliefUniform(ctx), U = { ...mapU, uRelief: relief, ...sea.uniforms, uLod: lod.uLod, tAlb: { value: tex.albedo }, tNrm: { value: tex.normal }, tHgt: { value: tex.height }, tMic: { value: tex.micro }, ...pud.u, uTimeG: ctx.uniforms.uTime, uWindG: ctx.uniforms.uWind, tLight: { value: light.rt.texture }, tSplat: { value: maps.tSplat }, tMacro: { value: tNoise }, uShadowR: { value: ctx.quality.shadowRange }, uSunR: ctx.uniforms.uSunDir, uSunC: ctx.uniforms.uSunColor, uSnowT: ctx.uniforms.uSnow, tPrint: { value: prints.texture } };
  for (const k in mats) { patch(mats[k], 'island', U, (s) => {
    s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>\n${TERRAIN_GLSL}${LOD_VERT}\nvarying vec3 vWp,vNg;
      vec4 hRaw(vec2 p){ if(max(abs(p.x),abs(p.y))<127.4) return texelFetch(tHNear,ivec2(floor((p+128.)*2.+.5)),0); return terrainRaw(p); }`)
      .replace('#include <beginnormal_vertex>', `float mo; vec4 lp=lodPos(position.xz,mo); vec4 ha=hRaw(lp.xy),hb=mo>0.?hRaw(lp.zw):ha; vec2 nxz=mix(ha.zw,hb.zw,mo); vec3 objectNormal=vec3(nxz.x,sqrt(max(.01,1.-dot(nxz,nxz))),nxz.y); vNg=objectNormal;`)
      .replace('#include <begin_vertex>', `vec2 pxz=mix(lp.xy,lp.zw,mo); vec3 transformed=vec3(pxz.x,mix(ha.x+ha.y,hb.x+hb.y,mo),pxz.y); vWp=transformed;`);
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\nprecision highp sampler2DArray; varying vec3 vWp,vNg; uniform sampler2DArray tAlb,tNrm,tHgt,tMic; uniform sampler2D tLight,tSplat,tMacro,tHNear,tPrint; uniform float uShadowR,uSnowT,uTimeG; uniform vec2 uWindG; uniform vec3 uSunR,uSunC; uniform vec4 uPud,uRing[6]; ${SEA_GLSL}${NRM_DECODE}${RELIEF}${GROUND_FN}`)
      .replace('#include <map_fragment>', GROUND_MAP)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor=gR;')
      .replace('#include <normal_fragment_maps>', 'normal=normalize((viewMatrix*vec4(gN,0.)).xyz);\n#include <normal_fragment_maps>')
      .replace('#include <clearcoat_normal_fragment_begin>', `${GROUND_WATER}\n#include <clearcoat_normal_fragment_begin>`)
      .replace('#include <lights_physical_fragment>', '#include <lights_physical_fragment>\nmaterial.specularColor=mix(material.specularColor,vec3(.085),gWm); // a touch above real water (.02): the puddles have to read from above')
      .replace('#include <opaque_fragment>', '#include <opaque_fragment>\nif(gl_FragColor.a<=1.) gl_FragColor.a=1.-gMir;')
      .replace('#include <aomap_fragment>', `{ float cd=distance(vWp,cameraPosition),sk=gSky*gAO; reflectedLight.indirectDiffuse*=sk; reflectedLight.indirectDiffuse+=diffuseColor.rgb*uSunC*max(uSunR.y,0.)*.10*gAO*(1.-gNy*.85); reflectedLight.indirectSpecular*=mix(mix(sk,1.,gFilm*.6),mix(gSky,1.,uTraced),gWm); float fs=gCan*.48*smoothstep(uShadowR*.75,uShadowR*1.05,cd); float hz=gHz,sA=mix(gAO,1.,gWm); reflectedLight.directDiffuse*=(1.-fs)*mix(1.,gAO,.45)*hz*gSh;
      #if NUM_DIR_LIGHTS > 0 && MICRO > 1 && G_WET > 0
        if(gGl>.004) reflectedLight.directSpecular+=directLight.color*glint(gP,normalize(normalize(cameraPosition-vWp)+uSunR),gN,gFp)*gGl*gSh;
      #endif
        reflectedLight.directSpecular*=(1.-fs)*sA*hz*(1.-.7*gRock)*mix(gSh,1.,gWm); }`);
  });
  ctx.weatherize(mats[k]); }
  const meshes = ['litter', 'trail', 'rock', 'shore', 'far', 'farRock', 'farShore'].map((k, i) => { const m = new THREE.Mesh(lod.geometries[i], mats[k]); m.frustumCulled = false; m.receiveShadow = true; m.name = 'terrain-' + k; m.renderOrder = 4 + (i > 3) * 1; /* after everything that stands on it: hidden ground is never worked out */ ctx.scene.add(m); return m; }), mesh = meshes[3];
  // the first rain drops or flakes have the wet ground compiled in the background, and it takes over when it is ready
  let wetNow = false, wetReady = false; const rainy = () => { const u = pud.u.uPud.value, on = u.x > 0.004 || u.y > 0.004 || ctx.uniforms.uSnow.value > 0.004; if (on === wetNow) return; wetNow = on; const set = () => { if (wetNow !== on) return; meshes[0].material = on ? mats.wet : mats.litter; meshes[1].material = on ? mats.wet : mats.trail; meshes[2].material = on ? mats.shore : mats.rock; meshes[4].material = on ? mats.farWet : mats.far; meshes[5].material = on ? mats.farShore : mats.farRock; }; if (!on || wetReady) return set();
    const tmp = [mats.wet, mats.farWet].map((m, i) => { const o = new THREE.Mesh(lod.geometries[i], m); o.receiveShadow = true; return o; }), g = new THREE.Group(); g.add(...tmp); const r = ctx.renderer, t = r.getRenderTarget(); r.setRenderTarget(ctx.pipeline?.rtA ?? t); const p = r.compileAsync ? r.compileAsync(g, ctx.camera, ctx.scene) : Promise.resolve(); r.setRenderTarget(t); p.then(() => { wetReady = true; set(); }, set); };
  ctx.events.on('quality', () => { detail(); lod.r0 = r0(); U.uShadowR.value = ctx.quality.shadowRange; });
  const timing = { textures: t1 - t0, maps: t2 - t1, light: performance.now() - t2 };
  return { mesh, meshes, lod, timing, lightmap: light.rt.texture, puddles: ctx.puddles, update(dt = 0) { relief.set(); prints.follow(); prints.wear(dt); pud.update(dt); rainy(); const c = ctx.camera.position; lod.update(ctx.camera, Math.max(0, c.y - Math.max(-13, ctx.terrainMaps.heightAt(c.x, c.z)))); } };
}
