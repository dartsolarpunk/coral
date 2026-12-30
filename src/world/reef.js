// The coral reef that rings the island: outcrops of reef rock grown over with corals, sponges, sea fans, anemones and sea grass.
// Shapes come from corals.js. Every species has its own slow field of favourite places, so gardens change character along the coast and nothing repeats.
// createReef(ctx) -> {update(), topAt(x,z), heads, anemones, stats}. Also ctx.reef. Rocks and big corals are solid (physics tag 'reef').
import * as THREE from 'three';
import { patch } from '../core/shaderlib.js';
import { rng, noise2, fbm2, smoothstep, clamp, lerp } from '../core/util.js';
import * as C from './corals.js';

const TAU = Math.PI * 2, V = () => new THREE.Vector3(), rest = () => new Promise((r) => setTimeout(r));
const CELL = 8, GN = 48, GO = CELL * GN / 2; // instance grid over +-192 m
/** Name: shape, variants, size range (m), weight on rock / on open ground, share of its size that is solid, colours (linear). */
const KINDS = {
  rock: { f: C.reefRock, n: 5, cols: [[1, 1, 1]] },
  staghorn: { f: C.staghorn, n: 3, s: [0.45, 1.25], on: 1.0, off: 1.2, cols: [[0.70, 0.40, 0.12], [0.30, 0.20, 0.72], [0.14, 0.38, 0.78], [0.22, 0.50, 0.16], [0.85, 0.26, 0.42], [0.72, 0.62, 0.36]] },
  table: { f: C.table, n: 3, s: [0.7, 1.9], on: 0.55, off: 0.5, solid: 0.5, cols: [[0.52, 0.30, 0.10], [0.16, 0.42, 0.32], [0.46, 0.24, 0.44], [0.62, 0.46, 0.14]] },
  brain: { f: C.brain, n: 3, s: [0.35, 1.5], on: 0.9, off: 0.7, solid: 0.5, cols: [[0.36, 0.42, 0.08], [0.60, 0.32, 0.08], [0.08, 0.42, 0.34], [0.52, 0.20, 0.24], [0.44, 0.40, 0.18]] },
  finger: { f: C.finger, n: 2, s: [0.4, 1.0], on: 1.0, off: 0.5, cols: [[0.55, 0.36, 0.72], [0.74, 0.58, 0.10], [0.26, 0.52, 0.34], [0.86, 0.38, 0.26]] },
  lettuce: { f: C.lettuce, n: 2, s: [0.4, 1.1], on: 0.8, off: 0.3, cols: [[0.66, 0.22, 0.07], [0.26, 0.46, 0.12], [0.72, 0.28, 0.40], [0.50, 0.34, 0.12]] },
  fan: { f: C.fan, n: 2, s: [0.5, 1.5], on: 0.75, off: 0, cut: true, face: true, cols: [[0.66, 0.05, 0.34], [0.92, 0.28, 0.03], [0.88, 0.58, 0.06], [0.36, 0.08, 0.60], [0.80, 0.06, 0.08]] },
  tubes: { f: C.tubes, n: 2, s: [0.35, 0.95], on: 0.6, off: 0.12, cols: [[0.90, 0.58, 0.03], [0.46, 0.13, 0.70], [0.90, 0.20, 0.05], [0.10, 0.42, 0.66]] },
  barrel: { f: C.barrel, n: 2, s: [0.6, 1.5], on: 0.12, off: 0.22, solid: 0.36, cols: [[0.46, 0.14, 0.09], [0.40, 0.25, 0.15], [0.44, 0.12, 0.28]] },
  anemone: { f: C.anemone, n: 2, s: [0.45, 0.95], on: 0.28, off: 0.06, cols: [[0.46, 0.52, 0.18], [0.60, 0.42, 0.22], [0.52, 0.30, 0.55]] },
  whips: { f: C.whips, n: 2, s: [0.6, 1.5], on: 0.4, off: 0.4, cols: [[0.90, 0.18, 0.04], [0.90, 0.62, 0.10], [0.62, 0.08, 0.30]] },
  urchin: { f: C.urchin, n: 1, s: [0.12, 0.24], on: 0.25, off: 0.4, cols: [[0.03, 0.02, 0.05], [0.16, 0.02, 0.10]] },
  star: { f: C.star, n: 1, s: [0.12, 0.24], on: 0.12, off: 0.55, flat: true, cols: [[0.06, 0.14, 0.78], [0.88, 0.16, 0.03], [0.72, 0.42, 0.08]] },
  grass: { f: C.grass, n: 3, s: [0.5, 1.25], on: 0, off: 0, cols: [[0.13, 0.34, 0.06], [0.18, 0.36, 0.10], [0.24, 0.32, 0.06]] },
};
const NAMES = Object.keys(KINDS), ROCK_DEPTH = 0.5; // rock tops stay this far under the surface

/** One tiling texture for close-up skin: r polyps, g brain maze, b pores and grain, a slow noise. */
function skin(N = 256) {
  const d = new Uint8Array(N * N * 4), r = rng(5), w = []; for (let i = 0; i < 46; i++) { const a = r() * TAU, k = 12.5 + (r() - 0.5) * 2.4, kx = Math.round(Math.cos(a) * k), ky = Math.round(Math.sin(a) * k); w.push([kx, ky, r() * TAU]); }
  const pts = (n) => { const p = []; for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) p.push([(i + 0.15 + 0.7 * r()) / n, (j + 0.15 + 0.7 * r()) / n]); return (x, y) => { const cx = Math.floor(x * n), cy = Math.floor(y * n); let m = 9; for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) { const ix = (cx + a + n) % n, iy = (cy + b + n) % n, q = p[iy * n + ix]; let dx = Math.abs(q[0] - x), dy = Math.abs(q[1] - y); dx = Math.min(dx, 1 - dx); dy = Math.min(dy, 1 - dy); m = Math.min(m, dx * dx + dy * dy); } return Math.sqrt(m) * n; }; };
  const P1 = pts(22), P2 = pts(40), sn = new Float32Array(N * 64), row = new Float32Array(w.length); for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const u = x / N, v = y / N; let m = 0; for (const q of w) m += Math.cos(TAU * (q[0] * u + q[1] * v) + q[2]); m /= Math.sqrt(w.length / 2); const k = (y * N + x) * 4, a = P1(u, v), b = P2(u, v); let s = 0; for (let i = 0; i < 5; i++) { const q = w[i * 7]; s += Math.cos(TAU * (Math.sign(q[0]) * (1 + i % 3) * u + Math.sign(q[1]) * (1 + (i * 2) % 3) * v) + q[2]); }
    d[k] = 255 * smoothstep(0.62, 0.1, a) * (0.75 + 0.25 * smoothstep(0.05, 0.2, a)); d[k + 1] = 255 * smoothstep(-0.55, 0.65, m); d[k + 2] = 255 * smoothstep(0.12, 0.5, b); d[k + 3] = 127 + 42 * s; }
  const t = new THREE.DataTexture(d, N, N); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = 2; t.needsUpdate = true; return t;
}
function reefMaterial(ctx, tSkin, cut, tFan) {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82, side: cut || true ? THREE.DoubleSide : THREE.FrontSide }); m.defines = { ...m.defines }; if (cut) m.defines.CUT = 1; if (ctx.quality.tier === 'low') m.defines.PLAIN = 1;
  return patch(m, 'reef' + (cut ? 'c' : '') + (ctx.quality.tier === 'low' ? 'l' : ''), { tSkin: { value: tSkin }, tFan: { value: tFan }, uTimeR: ctx.uniforms.uTime, uPlayR: ctx.uniforms.uPlayer }, (s) => {
    s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>
      attribute vec4 aW,aC; varying vec4 vC; varying vec3 vO,vON,vW; varying vec2 vU; varying float vK; uniform float uTimeR; uniform vec3 uPlayR;`)
      .replace('#include <begin_vertex>', `vec3 transformed=position; vC=aC; vK=aW.y; vU=uv; vON=normal; float sc=length(instanceMatrix[1].xyz); vO=position*vec3(length(instanceMatrix[0].xyz),sc,length(instanceMatrix[2].xyz)); vec3 org=instanceMatrix[3].xyz;`)
      .replace('#include <project_vertex>', `vec4 wp=instanceMatrix*vec4(transformed,1.);
      if(aW.x>0.){ float ph=dot(org.xz,vec2(.31,.23)); vec2 sg=vec2(sin(uTimeR*.95+ph),cos(uTimeR*.71+ph*1.3))*.55+.32*vec2(sin(uTimeR*2.1+ph*3.+wp.y*2.2+aC.w*9.),cos(uTimeR*1.7+ph*2.+wp.y*2.)); wp.xz+=sg*aW.x*sc*.30; wp.y-=dot(sg,sg)*aW.x*sc*.05;
        vec3 pd=wp.xyz-(uPlayR+vec3(0.,.45,0.)); float dl=length(pd); wp.xyz+=pd/max(dl,.05)*smoothstep(1.1,.2,dl)*.5*aW.x*vec3(1.,.3,1.); }
      if(aW.y<.5) vON=normalize(mat3(instanceMatrix)*(normal/vec3(dot(instanceMatrix[0].xyz,instanceMatrix[0].xyz),sc*sc,dot(instanceMatrix[2].xyz,instanceMatrix[2].xyz)))); vW=wp.xyz; vec4 mvPosition=viewMatrix*wp; gl_Position=projectionMatrix*mvPosition;`)
      .replace('#include <worldpos_vertex>', '#if defined(USE_SHADOWMAP)||defined(USE_ENVMAP)\n vec4 worldPosition=vec4(vW,1.);\n#endif');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
      varying vec4 vC; varying vec3 vO,vON,vW; varying vec2 vU; varying float vK; uniform sampler2D tSkin,tFan; float hR;
      vec4 sk(vec3 p,float f){ vec3 a=abs(vON); return a.y>max(a.x,a.z)?texture2D(tSkin,p.xz*f):a.x>a.z?texture2D(tSkin,p.zy*f):texture2D(tSkin,p.xy*f); }
      vec4 sk3(vec3 p,float f,vec3 w){ vec3 dx=dFdx(p)*f,dy=dFdy(p)*f; vec4 c=vec4(0.); p*=f; if(w.x>.03) c+=w.x*textureGrad(tSkin,p.zy,dx.zy,dy.zy); if(w.y>.03) c+=w.y*textureGrad(tSkin,p.xz,dx.xz,dy.xz); if(w.z>.03) c+=w.z*textureGrad(tSkin,p.xy,dx.xy,dy.xy); return c; }`)
      .replace('#include <color_fragment>', `
      vec3 k3=vColor; hR=0.; vec3 base=vC.rgb;
      #ifdef CUT
        float fm=texture2D(tFan,vU).r; if(fm<.34) discard; diffuseColor.rgb=base*k3*(.72+.5*fm);
      #else
      if(vK<.5){ vec3 tw=pow(abs(normalize(vON)),vec3(5.)); tw=max(tw/(tw.x+tw.y+tw.z)-.03,0.); tw/=tw.x+tw.y+tw.z; vec4 n2=sk3(vW,1.35,tw),n1=sk3(vW+(n2.a-.5)*.5,.19,tw); float a=n1.a*.65+n2.a*.35; vec3 c=mix(vec3(.30,.25,.19),vec3(.17,.17,.13),smoothstep(.35,.65,n1.a)); // limestone under a crust of algae and small sponges
        c=mix(c,vec3(.36,.17,.21),smoothstep(.53,.68,a+.14*(n2.b-.5))*.75); c=mix(c,vec3(.17,.23,.05),smoothstep(.46,.36,a)*.8); float o=sk3(vW+7.3+(n2.a-.5)*.4,.31,tw).a; c=mix(c,vec3(.52,.20,.05),smoothstep(.735,.80,o+.09*n2.r)*.9); c=mix(c,vec3(.22,.12,.27),smoothstep(.27,.19,o+.07*n2.b)*.8); hR=n2.b*.6+n2.a; float n3=sk3(vW.zxy*.77+3.1,.62,tw).b; diffuseColor.rgb=c*k3*(.62+.24*n2.b+.30*n3); hR=n2.b*.35+n3*.5+n2.a; }
      else if(vK<1.5){ float g=sk(vO,1.5).g; hR=g*1.4; diffuseColor.rgb=mix(base*.30+vec3(.0,.03,.01),base*1.25+.03,smoothstep(.25,.75,g))*k3; }
      else if(vK<2.5){ float p=sk(vO,2.6).r; hR=p*.7; vec3 tip=vec3(.95,.88,.80); float t=smoothstep(1.02,1.34,k3.r); diffuseColor.rgb=mix(base*min(k3,vec3(1.05)),mix(base,tip,.62),t)*(.72+.45*p); }
      else if(vK<3.5){ float p=sk(vO,3.1).b; hR=p*.8; diffuseColor.rgb=base*k3*(.58+.55*p); }
      else { diffuseColor.rgb=base*k3; }
      #endif
      diffuseColor.rgb*=.86+.28*vC.a;`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
      #ifndef PLAIN
      { float vd=length(vViewPosition); if(vd<9.&&hR>0.){ vec3 dpx=dFdx(-vViewPosition),dpy=dFdy(-vViewPosition); float hx=dFdx(hR),hy=dFdy(hR); vec3 r1=cross(dpy,normal),r2=cross(normal,dpx); float dt=dot(dpx,r1); vec3 gr=sign(dt)*(hx*r1+hy*r2); normal=normalize(max(abs(dt),1e-9)*normal-gr*.016*smoothstep(9.,5.,vd)); } }
      #endif`)
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance+=diffuseColor.rgb*.05;')
      .replace('#include <aomap_fragment>', 'reflectedLight.indirectDiffuse*=mix(.45,1.,clamp(vColor.r,0.,1.)); reflectedLight.indirectSpecular*=.25; reflectedLight.directSpecular*=.5;');
  });
}

export async function createReef(ctx) {
  const t0 = performance.now(), { layout: L, scene, physics, camera } = ctx, H = ctx.terrainMaps?.heightAt ?? L.height, r = rng(2026), PO = L.PLACES.pond;
  // ---------------------------------------------------------------- shapes
  const types = [], first = {}; const tSkin = skin(), tFan = new THREE.CanvasTexture(C.fanMask(256)); tFan.generateMipmaps = true; tFan.minFilter = THREE.LinearMipmapLinearFilter; tFan.anisotropy = 2; await rest();
  const mat = reefMaterial(ctx, tSkin, false, tFan), matC = reefMaterial(ctx, tSkin, true, tFan);
  for (const k of NAMES) { const K = KINDS[k]; first[k] = types.length; for (let i = 0; i < K.n; i++) types.push({ k, K, i, geo: [0, 1, 2].map((q) => K.f(i + 1, q)), count: 0 }); await rest(); }

  // ---------------------------------------------------------------- planting
  const cells = Array.from({ length: GN * GN }, () => null), heads = [], anemones = []; let total = 0; const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), Q2 = new THREE.Quaternion(), S = V(), P0 = V(), N0 = V(), UP = V().set(0, 1, 0), E = new THREE.Euler();
  const top = new Float32Array(512 * 512).fill(-99); // tallest solid thing per metre, for the animals
  function add(type, x, y, z, q, sx, sy, sz, col, seed) {
    const T = types[type]; M.compose(P0.set(x, y, z), q, S.set(sx, sy, sz)); const i = Math.floor((x + GO) / CELL), j = Math.floor((z + GO) / CELL); if (i < 0 || j < 0 || i >= GN || j >= GN) return; const c = (cells[j * GN + i] ||= { x: (i + 0.5) * CELL - GO, z: (j + 0.5) * CELL - GO, y0: 99, y1: -99, items: [] }); const e = M.elements, s = Math.max(sx, sy, sz); c.items.push({ t: type, x, y, z, s, m: new Float32Array(e), c0: col[0], c1: col[1], c2: col[2], c3: seed }); c.y0 = Math.min(c.y0, y - s); c.y1 = Math.max(c.y1, y + s); T.count++; total++;
  }
  // sea rocks, stacks and the arch: nothing grows inside them, and animals must know them
  { const g = { y: 0, n: V(), s: null }; for (const s of physics.statics) { const B = s.bb; if (s.dyn || !B || Math.hypot((B.min.x + B.max.x) / 2, (B.min.z + B.max.z) / 2) < 80 || B.max.x - B.min.x > 80) continue; for (let j = Math.max(0, Math.floor(B.min.z) + 256); j <= Math.min(511, Math.ceil(B.max.z) + 256); j++) for (let i = Math.max(0, Math.floor(B.min.x) + 256); i <= Math.min(511, Math.ceil(B.max.x) + 256); i++) { const x = i - 255.5, z = j - 255.5; physics.groundAt(x, z, B.max.y + 1, 0.1, g); if (g.s) top[j * 512 + i] = Math.max(top[j * 512 + i], g.y); } } }
  const inRock = (x, z, h) => { const i = Math.floor(x) + 256, j = Math.floor(z) + 256; return rockTop[j * 512 + i] > h + 0.3; }, rockTop = top.slice();
  const field = (k, x, z) => { const i = NAMES.indexOf(k); return Math.exp(2.6 * noise2(x * 0.028 + i * 13.7, z * 0.028 - i * 7.1, 400 + i)); };
  const choose = (x, z, dep, key) => { let sum = 0; const w = []; for (const k of NAMES) { let v = (KINDS[k][key] || 0) * field(k, x, z); if (k === 'fan' || k === 'whips' || k === 'barrel') v *= smoothstep(1.8, 5, dep); if (k === 'staghorn' || k === 'table') v *= 0.35 + smoothstep(11, 4, dep); w.push(v); sum += v; } let q = r() * sum; for (let i = 0; i < w.length; i++) if ((q -= w[i]) < 0) return NAMES[i]; return 'brain'; };
  const colour = (K, x, z, i) => { const n = K.cols.length, c = K.cols[Math.floor(clamp(noise2(x * 0.05 + 3, z * 0.05, 500 + i) * 0.5 + 0.5 + (r() - 0.5) * 0.55, 0, 0.999) * n)], b = 0.78 + r() * 0.42; return [c[0] * b * (0.9 + r() * 0.2), c[1] * b * (0.9 + r() * 0.2), c[2] * b * (0.9 + r() * 0.2)]; };
  /** One coral on a surface point with normal n. room = height it may use before it breaks the surface. */
  function plant(k, x, y, z, n, size, room, out) {
    const K = KINDS[k], ty = first[k] + Math.floor(r() * K.n); let s = Math.min(lerp(K.s[0], K.s[1], r() ** 1.8) * size, room / (k === 'whips' ? 1.3 : k === 'fan' ? 1.1 : 0.95)); if (s < K.s[0] * 0.45) return false;
    N0.copy(n); if (!K.flat) N0.lerp(UP, k === 'fan' || k === 'whips' || k === 'tubes' || k === 'grass' ? 0.72 : 0.45).normalize(); Q.setFromUnitVectors(UP, N0); Q2.setFromAxisAngle(UP, K.face ? Math.atan2(x, z) + (r() - 0.5) * 1.1 : r() * TAU); Q.multiply(Q2); const a = 0.85 + r() * 0.3, b = 0.85 + r() * 0.3;
    add(ty, x, y - 0.02 * s, z, Q, s * a, s * (0.85 + r() * 0.35), s * b, colour(K, x, z, ty), r()); if (k === 'anemone') anemones.push({ x, y: y + 0.25 * s, z, s });
    if (K.solid && s > 0.75) { const R = s * K.solid; physics.addStatic(k === 'table' ? { type: 'ellipsoid', c: V().set(x, y + 0.42 * s, z), radii: V().set(R * 1.25, 0.12 * s, R * 1.25) } : { type: 'ellipsoid', c: V().set(x, y + 0.34 * s, z), radii: V().set(R, s * (k === 'barrel' ? 0.52 : 0.36), R) }, { rigid: false, tag: 'reef' }); raise(x, z, R, y + s * 0.8); } return true;
  }
  const raise = (x, z, R, h) => { for (let j = Math.floor(z - R) + 256; j <= Math.ceil(z + R) + 256; j++) for (let i = Math.floor(x - R) + 256; i <= Math.ceil(x + R) + 256; i++) if (i >= 0 && j >= 0 && i < 512 && j < 512) top[j * 512 + i] = Math.max(top[j * 512 + i], h); };
  /** A block of reef rock with its garden. */
  function outcrop(x, z, R, seabed) {
    if (inRock(x, z, seabed)) return; const dep = -seabed, v = Math.floor(r() * 5), sx = R * (0.8 + r() * 0.5), sz = R * (0.8 + r() * 0.5), yaw = r() * TAU, tall = r() < 0.3 ? 1.25 : 0.8; let sy = R * tall * (0.7 + r() * 0.4), y = seabed + sy * 0.32; const lim = -ROCK_DEPTH - 0.25; if (y + sy > lim) { sy = Math.max(0.25, (lim - seabed) / 1.32); y = seabed + sy * 0.32; } if (sy < 0.22) return;
    Q.setFromEuler(E.set((r() - 0.5) * 0.3, yaw, (r() - 0.5) * 0.3)); const q0 = Q.clone(), qi = q0.clone().invert(), b = 0.85 + r() * 0.3; add(first.rock + v, x, y, z, q0, sx, sy, sz, [b, b, b], r());
    physics.addStatic({ type: 'ellipsoid', c: V().set(x, y, z), radii: V().set(sx * 0.93, sy * 0.95, sz * 0.93), q: q0 }, { rigid: false, tag: 'reef' }); heads.push({ x, y: y + sy, z, r: Math.max(sx, sz) }); raise(x, z, Math.max(sx, sz) * 0.95, y + sy * 1.0 + 0.35);
    const n = Math.round(5 + 9.5 * R * Math.sqrt(R)), d = V(), p = V(), g = V(); let main = choose(x, z, dep, 'on');
    for (let i = 0; i < n; i++) {
      const u = 1 - 1.15 * ((i + r()) / n), s = Math.sqrt(Math.max(0, 1 - u * u)), a = i * 2.39996 + r() * 0.8; d.set(Math.cos(a) * s, u, Math.sin(a) * s); const rr = C.rockR(v + 1, d.x, d.y, d.z); p.copy(d).multiplyScalar(rr * 0.97); g.set(d.x / sx, d.y / sy, d.z / sz).normalize(); p.set(p.x * sx, p.y * sy, p.z * sz).applyQuaternion(q0); g.applyQuaternion(q0); const px = x + p.x, py = y + p.y, pz = z + p.z; if (py < H(px, pz) + 0.03) continue;
      let k = r() < 0.34 ? main : choose(px, pz, dep, 'on'); if (u < 0.35 && (k === 'table' || k === 'staghorn' || k === 'barrel') && r() < 0.6) k = r() < 0.5 ? 'fan' : 'finger'; plant(k, px, py, pz, g, clamp(0.55 + R * 0.24, 0.5, 1.15) * (u > 0.55 ? 1.1 : 0.85), -ROCK_DEPTH * 0.7 - py);
    }
  }
  const mac = ctx.terrainMaps?.noise?.image?.data, macro = (x, z, f, o, ch) => { if (!mac) return noise2(x * 0.05, z * 0.05, 90) * 0.5 + 0.5; const u = Math.floor((((x * f + o) % 1) + 1) % 1 * 256), v = Math.floor((((z * f + o) % 1) + 1) % 1 * 256); return mac[(v * 256 + u) * 4 + ch] / 255; };
  /** 0..1: how much reef grows here. Follows the rubble patches that the seabed texture already shows. */
  const density = (x, z, d) => { const band = smoothstep(7, 16, d) * smoothstep(74, 50, d); const rub = smoothstep(0.50, 0.62, macro(x, z, 0.011, 0, 2)), own = smoothstep(-0.02, 0.42, fbm2(x * 0.03 + 5, z * 0.03, 3, 611)); return band * clamp(rub * 0.95 + own * 0.85); };
  const STEP = 4.4; let t = performance.now();
  for (let gz = -184; gz < 184; gz += STEP) { for (let gx = -184; gx < 184; gx += STEP) {
    const x = gx + r() * STEP, z = gz + r() * STEP, R0 = Math.hypot(x, z); if (R0 < 84 || R0 > 184) continue; const d = R0 - L.shoreR(Math.atan2(z, x)); if (d < 3 || d > 74) continue; const h = H(x, z), dep = -h; if (dep < 0.8) continue; const D = density(x, z, d);
    if (r() < D * 0.72) { const big = r(), R = big < 0.5 ? lerp(0.45, 0.95, r()) : big < 0.87 ? lerp(0.95, 1.8, r()) : lerp(1.8, 3.4, r()) * smoothstep(1.5, 5, dep); outcrop(x, z, Math.max(0.4, R), h); if (R > 1.7) for (let i = 0; i < 3; i++) { const a = r() * TAU, e = R * (0.95 + 0.5 * r()), x2 = x + Math.cos(a) * e, z2 = z + Math.sin(a) * e; outcrop(x2, z2, R * (0.25 + 0.3 * r()), H(x2, z2)); } }
    // on the open bottom: corals by themselves near the reef, sea grass in the sandy shallows
    const free = Math.floor(D * 5 * r() + 0.35); for (let i = 0; i < free; i++) { const x2 = x + (r() - 0.5) * 6, z2 = z + (r() - 0.5) * 6, h2 = H(x2, z2); if (h2 > -1.1 || inRock(x2, z2, h2)) continue; const n = L.normal(x2, z2, 0.6); plant(choose(x2, z2, -h2, 'off'), x2, h2, z2, N0.clone().set(n[0], n[1], n[2]), 0.95, -h2 - 0.4); }
    const gr = smoothstep(0.02, 0.34, noise2(x * 0.045 + 31, z * 0.045, 733)) * (1 - D) * smoothstep(3, 9, d) * smoothstep(46, 22, d); const tufts = Math.round(gr * 13); for (let i = 0; i < tufts; i++) { const x2 = x + (r() - 0.5) * 5.4, z2 = z + (r() - 0.5) * 5.4, h2 = H(x2, z2); if (h2 > -0.75 || inRock(x2, z2, h2)) continue; plant('grass', x2, h2, z2, UP, 0.8 + 0.3 * r(), -h2 - 0.2); }
  } if (performance.now() - t > 22) { await rest(); t = performance.now(); } }
  for (let i = 0; i < 190; i++) { const a = r() * TAU, d = 2 + Math.sqrt(r()) * 10.5, x = PO.x + Math.cos(a) * d, z = PO.z + Math.sin(a) * d, h = H(x, z); if (PO.level - h < 0.7 || noise2(x * 0.3, z * 0.3, 77) < -0.05) continue; plant('grass', x, h, z, UP, 0.85, PO.level - h - 0.15); }

  // ---------------------------------------------------------------- drawing: refill three detail levels per shape around the camera
  const flags = (m, sh) => { m.frustumCulled = false; m.count = 0; m.visible = false; m.receiveShadow = true; m.castShadow = sh; m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); scene.add(m); return m; };
  for (const T of types) { const share = clamp(T.count, 1, 900), caps = [Math.min(share, T.k === 'grass' ? 260 : 90), Math.min(share, 420), share]; T.m = T.geo.map((g, q) => { const n = caps[q], m = new THREE.InstancedMesh(g, T.K.cut ? matC : mat, n); m.a = new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4); m.a.setUsage(THREE.DynamicDrawUsage); g.setAttribute('aC', m.a); m.cap = n; m.name = 'reef ' + T.k; return flags(m, q === 0 && ctx.quality.tier !== 'low' && !T.K.cut && T.k !== 'grass' && T.k !== 'star'); }); }
  const pc = V().set(1e9, 0, 0), pd = V(), dir = V(); let age = 0, shown = 0; const api = { heads, anemones, get shown() { return shown; }, stats: { total, statics: heads.length, ms: 0 },
    /** Height of the tallest solid thing within the metre around x,z (or the seabed). */
    topAt(x, z) { const i = Math.floor(x) + 256, j = Math.floor(z) + 256, h = physics.groundY(x, z); return i < 0 || j < 0 || i >= 512 || j >= 512 ? h : Math.max(h, top[j * 512 + i]); },
    update() {
      const c = camera.position, sea = c.x * c.x + c.z * c.z > 70 * 70, pond = !sea && Math.hypot(c.x - PO.x, c.z - PO.z) < 34; camera.getWorldDirection(dir); if (!sea && !pond) { if (shown) { for (const T of types) for (const m of T.m) m.visible = false; shown = 0; pc.x = 1e9; } return; }
      if (pc.distanceToSquared(c) < 0.5 && pd.dot(dir) > 0.996 && age++ < 40) return; age = 0; pc.copy(c); pd.copy(dir); const Qf = ctx.quality.far, low = ctx.quality.tier === 'low', deep = ctx.underwater, far = (deep ? 44 : 38) * Math.min(1.1, lerp(0.72, 1, Qf)) * (low ? 0.85 : 1), n0 = (low ? 5 : 8.5) * Math.min(1.25, Qf), n1 = (low ? 13 : 20) * Math.min(1.25, Qf);
      const cosv = Math.cos(Math.min(1.5, (camera.fov * Math.PI / 360) * Math.max(1, camera.aspect) * 1.12 + 0.1)); for (const T of types) for (const m of T.m) m.count = 0; shown = 0;
      const i0 = Math.max(0, Math.floor((c.x - far + GO) / CELL)), i1 = Math.min(GN - 1, Math.floor((c.x + far + GO) / CELL)), j0 = Math.max(0, Math.floor((c.z - far + GO) / CELL)), j1 = Math.min(GN - 1, Math.floor((c.z + far + GO) / CELL));
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) { const ce = cells[j * GN + i]; if (!ce) continue; const cx = ce.x - c.x, cy = (ce.y0 + ce.y1) / 2 - c.y, cz = ce.z - c.z, cr = 6.5 + (ce.y1 - ce.y0) / 2, cd = Math.hypot(cx, cy, cz); if (cd > far + cr) continue; if (cd > cr) { const along = cx * dir.x + cy * dir.y + cz * dir.z; if (along < -cr) continue; }
        for (const o of ce.items) { const x = o.x - c.x, y = o.y - c.y, z = o.z - c.z, l = Math.hypot(x, y, z), lim = far * Math.min(1, 0.42 + o.s * 0.62); if (l > lim) continue; if (l > 2.5 + o.s * 2 && (x * dir.x + y * dir.y + z * dir.z) / l < cosv - (o.s * 1.3) / l) continue; const T = types[o.t], big = Math.max(1, o.s * 0.8); let q = l < n0 * big ? 0 : l < n1 * big ? 1 : 2; let m = T.m[q]; while (m.count >= m.cap && q < 2) m = T.m[++q]; if (m.count >= m.cap) continue;
          const n = m.count++, A = m.instanceMatrix.array, B = m.a.array, k = smoothstep(lim, lim * 0.86, l), n16 = n * 16; A.set(o.m, n16); if (k < 1) for (let e = 0; e < 11; e++) A[n16 + e] *= k; B[n * 4] = o.c0; B[n * 4 + 1] = o.c1; B[n * 4 + 2] = o.c2; B[n * 4 + 3] = o.c3; shown++; } }
      for (const T of types) for (const m of T.m) { m.visible = m.count > 0; if (!m.visible) continue; for (const a of [m.instanceMatrix, m.a]) { a.clearUpdateRanges(); a.addUpdateRange(0, m.count * a.itemSize); a.needsUpdate = true; } }
    } };
  api.stats.ms = performance.now() - t0; ctx.reef = api; return api;
}
