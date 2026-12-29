// Butterflies, dragonflies, bees and beetles, plus the FX point pool (fireflies, spray, whale spout).
import * as THREE from 'three';
import { patch, HAZE, NOISE } from '../core/shaderlib.js';
import { clamp, damp, dampAngle, smoothstep, noise2, rng } from '../core/util.js';
import { Mesher, swarm, place, set4 } from './geo.js';

/** Standard material whose vertex pose and albedo are replaced. vs edits `p`,`n`; fs edits diffuseColor. */
export function critterMat(ctx, key, { common = '', vs = '', fcommon = '', fs = '', rough = 0.6, glow = 0.06, uniforms = {}, ...opt }) {
  const mat = new THREE.MeshStandardMaterial({ roughness: rough, vertexColors: true, ...opt });
  return patch(mat, key, { uNightC: ctx.uniforms.uNight, uTimeC: ctx.uniforms.uTime, uSunDirC: ctx.uniforms.uSunDir, uSunColC: ctx.uniforms.uSunColor, ...uniforms }, (s) => {
    s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>\nattribute vec4 aW,aA,aB; varying vec4 vW,vA,vB; varying vec3 vBP; uniform float uTimeC;\n${common}`).replace('#include <beginnormal_vertex>', `vec3 p=position,n=normal; vW=aW; vA=aA; vB=aB; vBP=position; ${vs} vec3 objectNormal=n;`).replace('#include <begin_vertex>', 'vec3 transformed=p;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec4 vW,vA,vB; varying vec3 vBP; uniform float uNightC,uTimeC; uniform vec3 uSunDirC,uSunColC;\n${fcommon}`).replace('#include <color_fragment>', `#include <color_fragment>\n${fs}`).replace('#include <emissivemap_fragment>', `{ float back=max(0.,-dot(inverseTransformDirection(normal,viewMatrix),uSunDirC)); totalEmissiveRadiance+=diffuseColor.rgb*(1.-uNightC*.95)*(${glow.toFixed(2)}+step(.5,vW.w)*back*.8*uSunColC); }`);
  });
}

function wingAtlas() { // 2x2 tiles of 256 px. Wing root on the left edge, forward = up
  const S = 256, cv = document.createElement('canvas'); cv.width = cv.height = S * 2; const g = cv.getContext('2d'); g.lineJoin = g.lineCap = 'round';
  const fore = (tail) => { const p = new Path2D(); p.moveTo(0, 0.44); p.bezierCurveTo(0.2, 0.2, 0.6, 0.02, 0.95, 0.04); p.bezierCurveTo(1.0, 0.1, 0.86, 0.26, 0.8, 0.44); p.bezierCurveTo(0.76, 0.54, 0.5, 0.55, 0.3, 0.54); p.lineTo(0, 0.54); p.closePath(); return p; };
  const hind = (tail) => { const p = new Path2D(); p.moveTo(0, 0.48); p.bezierCurveTo(0.2, 0.5, 0.5, 0.48, 0.72, 0.52); p.bezierCurveTo(0.84, 0.64, 0.74, 0.8, 0.6, 0.86); if (tail) { p.lineTo(0.56, 0.99); p.lineTo(0.49, 0.99); p.lineTo(0.48, 0.88); } p.bezierCurveTo(0.4, 0.94, 0.2, 0.92, 0.12, 0.8); p.bezierCurveTo(0.05, 0.7, 0, 0.6, 0, 0.56); p.closePath(); return p; };
  const veins = (col, w, y0, pts) => { g.strokeStyle = col; g.lineWidth = w; for (const [x, y] of pts) { g.beginPath(); g.moveTo(0, y0); g.quadraticCurveTo(x * 0.45, y0 + (y - y0) * 0.72, x, y); g.stroke(); } };
  const FV = [[0.92, 0.07], [0.9, 0.17], [0.85, 0.27], [0.82, 0.36], [0.79, 0.45], [0.6, 0.53]], HV = [[0.76, 0.58], [0.76, 0.68], [0.68, 0.78], [0.55, 0.86], [0.38, 0.9], [0.2, 0.86]];
  const dots = (col, r, list) => { g.fillStyle = col; for (const [x, y, k = 1] of list) { g.beginPath(); g.ellipse(x, y, r * k, r * k * 1.15, 0.4, 0, 7); g.fill(); } };
  const EDGE = [[0.9, 0.12], [0.86, 0.21], [0.82, 0.3], [0.79, 0.39], [0.76, 0.47]], EDGE2 = [[0.76, 0.6], [0.74, 0.7], [0.66, 0.79], [0.55, 0.85], [0.4, 0.88], [0.25, 0.86]];
  const spec = [
    { base: ['#0b3fd0', '#1e9bff', '#1467e8'], rim: 0.10, rimC: '#05060c', vein: ['#062a86', 0.007], dots: ['#eef6ff', 0.014] }, // blue morpho
    { base: ['#ff9a1e', '#ff7d0c', '#e85a06'], rim: 0.075, rimC: '#120a06', vein: ['#160c06', 0.016], dots: ['#fff6e2', 0.017] }, // monarch
    { base: ['#fff29a', '#ffe23c', '#f7c51a'], rim: 0.09, rimC: '#14110c', vein: ['#4a3a10', 0.006], dots: ['#ffd94a', 0.013], stripes: '#17130d', tail: true, spot: true }, // swallowtail
    { base: ['#ffd8ea', '#ff7db4', '#e0357f'], rim: 0.10, rimC: '#2a0b22', vein: ['#7c1c52', 0.009], dots: ['#fff', 0.013], eye: true }, // rose
  ];
  spec.forEach((s, k) => { g.save(); g.translate((k % 2) * S + 3, (k >> 1) * S + 3); g.scale(S - 6, S - 6);
    for (const [path, V, y0, E, gy] of [[hind(s.tail), HV, 0.5, EDGE2, 0.6], [fore(), FV, 0.5, EDGE, 0.35]]) { g.save(); g.clip(path); const G = g.createRadialGradient(0.02, 0.5, 0.05, 0.02, 0.5, 0.95); G.addColorStop(0, s.base[2]); G.addColorStop(0.35, s.base[1]); G.addColorStop(0.75, s.base[0]); G.addColorStop(1, s.base[2]); g.fillStyle = G; g.fillRect(0, 0, 1, 1);
      if (s.stripes && V === FV) { g.strokeStyle = s.stripes; g.lineWidth = 0.045; for (const [a, b, c, d] of [[0.16, 0.3, 0.14, 0.6], [0.32, 0.18, 0.28, 0.5], [0.49, 0.1, 0.44, 0.38]]) { g.beginPath(); g.moveTo(a, b); g.lineTo(c, d); g.stroke(); } } if (s.stripes && V === HV) { g.lineWidth = 0.045; g.strokeStyle = s.stripes; g.beginPath(); g.moveTo(0.14, 0.45); g.lineTo(0.22, 0.86); g.stroke(); }
      veins(s.vein[0], s.vein[1], y0, V); g.strokeStyle = s.rimC; g.lineWidth = s.rim * 2 * (V === HV ? 0.8 : 1); g.stroke(path); dots(s.dots[0], s.dots[1], E); if (s.spot && V === HV) { dots('#2a5bd8', 0.022, [[0.66, 0.72], [0.55, 0.79], [0.43, 0.82]]); dots('#e2401c', 0.03, [[0.3, 0.82]]); } if (s.eye) { const c = V === FV ? [0.6, 0.24] : [0.5, 0.68]; dots('#2a0b22', 0.065, [c]); dots('#ffd23c', 0.047, [c]); dots('#1d2a80', 0.028, [c]); dots('#fff', 0.01, [[c[0] + 0.01, c[1] - 0.015]]); }
      g.restore(); }
    g.restore(); });
  // keep the rgb of transparent texels dark so mip edges stay clean
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t;
}
function butterflyGeo() {
  const m = new Mesher(); m.color('#1a1512'); m.weight(0, 0, 0, 0);
  m.loft([{ z: -0.3, rx: 0.012, ry: 0.012 }, { z: -0.16, rx: 0.03, ry: 0.03 }, { z: 0.02, rx: 0.036, ry: 0.038 }, { z: 0.12, rx: 0.045, ry: 0.048 }, { z: 0.2, rx: 0.03, ry: 0.03 }, { z: 0.25, rx: 0.032, ry: 0.03 }, { z: 0.285, rx: 0.012, ry: 0.012 }], 6);
  for (const k of [-1, 1]) { const a = m.v(0.012 * k, 0.02, 0.27), b = m.v(0.02 * k, 0.03, 0.26), c = m.v(0.12 * k, 0.11, 0.44); m.tri(a, b, c); m.tri(a, c, b); }
  m.color('#fff'); for (const k of [-1, 1]) { const id = []; for (let i = 0; i <= 3; i++) for (let j = 0; j <= 2; j++) { const u = i / 3, v = j / 2; id.push(m.v(k * (0.02 + u * 0.62), 0.03, (v - 0.42) * 0.84, [u, v, k, 1])); } for (let i = 0; i < 3; i++) for (let j = 0; j < 2; j++) { const a = id[i * 3 + j], b = id[i * 3 + 3 + j], c = id[i * 3 + 4 + j], d = id[i * 3 + 1 + j]; k > 0 ? m.quad(a, d, c, b) : m.quad(a, b, c, d); } }
  return m.build();
}
function dragonflyGeo() {
  const m = new Mesher(); m.weight(1, 0, 0, 0).color('#ffffff'); const T = [1, 0, 0, 0], D = [0, 0, 0, 0];
  m.loft([{ z: -0.62, rx: 0.018, ry: 0.016 }, { z: -0.52, rx: 0.026, ry: 0.024 }, { z: -0.5, rx: 0.02, ry: 0.02 }, { z: -0.36, rx: 0.021, ry: 0.02 }, { z: -0.35, rx: 0.017, ry: 0.017 }, { z: -0.2, rx: 0.02, ry: 0.02 }, { z: -0.1, rx: 0.03, ry: 0.034 }, { z: 0.0, rx: 0.058, ry: 0.068 }, { z: 0.09, rx: 0.056, ry: 0.066 }, { z: 0.15, rx: 0.026, ry: 0.028 }], 6);
  m.weight(0.55, 0, 0, 0).color('#c98a4a'); for (const k of [-1, 1]) m.ball(0.04 * k, 0.012, 0.19, 0.042, 0.045, 0.042, 6, 4); m.weight(...D).color('#111'); for (const k of [-1, 1]) for (const z of [0.0, 0.05, 0.1]) m.limb([0.03 * k, -0.05, z], [0.06 * k, -0.12, z + 0.05], 0.006, 0.003, 3);
  m.color('#dff2ff'); for (const [id, z, ln, ch] of [[1, 0.075, 0.6, 0.15], [2, -0.02, 0.56, 0.185]]) for (const k of [-1, 1]) { const w = (u, v) => m.v(k * (0.03 + u * ln), 0.055, z + (0.5 - v) * ch * (0.45 + 0.75 * Math.sin(Math.min(1, u * 1.1 + 0.12) * 2.4)) - u * (id - 1) * 0.06 + u * 0.02, [u, v, k * id, 1]); const a = [w(0, 0), w(0.5, 0), w(1, 0.15)], b = [w(0, 1), w(0.5, 1), w(1, 0.85)]; for (let i = 0; i < 2; i++) { m.tri(a[i], a[i + 1], b[i + 1]); m.tri(a[i], b[i + 1], b[i]); } }
  return m.build();
}
function beeGeo() {
  const m = new Mesher(); const col = (z) => (Math.abs(z + 0.12) < 0.05 || Math.abs(z + 0.3) < 0.06 ? '#120d08' : '#ffffff'); const R = [[-0.42, 0.03], [-0.36, 0.12], [-0.3, 0.17], [-0.25, 0.19], [-0.18, 0.2], [-0.13, 0.2], [-0.07, 0.19], [0.0, 0.12]];
  m.weight(1, 0, 0, 0); m.loft(R.map(([z, r]) => ({ z, rx: r, ry: r * 0.95, col: col(z) })), 7); m.color('#7a4d17').weight(0.6, 0, 0, 0); m.ball(0, 0.02, 0.1, 0.16, 0.16, 0.15, 7, 5); m.color('#15100c').weight(0, 0, 0, 0); m.ball(0, 0, 0.28, 0.1, 0.1, 0.09, 6, 4); for (const k of [-1, 1]) { m.limb([0.03 * k, 0.05, 0.33], [0.08 * k, 0.14, 0.46], 0.01, 0.008, 3); }
  m.color('#e6f2ff'); for (const k of [-1, 1]) { const w = (u, v) => m.v(k * (0.06 + u * 0.44), 0.16, 0.1 + (0.5 - v) * 0.26 * (0.5 + 0.6 * Math.sin(u * 2.6 + 0.3)) - u * 0.14, [u, v, k, 1]); const a = [w(0, 0), w(0.6, 0), w(1, 0.2)], b = [w(0, 1), w(0.6, 1), w(1, 0.8)]; for (let i = 0; i < 2; i++) { m.tri(a[i], a[i + 1], b[i + 1]); m.tri(a[i], b[i + 1], b[i]); } }
  return m.build();
}

export function createInsects(ctx, env) {
  const { layout: L } = ctx, P = ctx.player.pos, r = rng(313), Q = ctx.quality, V = () => new THREE.Vector3(), cam = ctx.camera.position;
  const FLAP = 'if(vW.w>.5){ float a=aA.x+abs(p.x)*aA.y, sd=sign(p.x), x=abs(p.x); float c=cos(a),s=sin(a); p=vec3(sd*(x*c),.03+x*s,p.z); n=vec3(-sd*s,c,0.); }';
  const tex = wingAtlas();
  const fly = swarm(butterflyGeo(), critterMat(ctx, 'bfly', { side: THREE.DoubleSide, rough: 0.55, glow: 0.10, uniforms: { tWing: { value: tex } }, vs: FLAP, fcommon: 'uniform sampler2D tWing;', fs: `if(vW.w>.5){ float kd=floor(vA.z+.5); vec2 tl=vec2(mod(kd,2.),1.-floor(kd*.5+.01)); vec4 t=texture2D(tWing,(vec2(clamp(vW.x,.004,.996),clamp(vW.y,.004,.996))+tl)*.5); if(t.a<.45) discard; vec3 c=t.rgb/max(t.a,.4);
      vec3 vd=normalize(vViewPosition); float f=abs(dot(normalize(vNormal),vd)); if(kd<.5){ if(gl_FrontFacing){ c=mix(c*vec3(1.6,.55,1.6),c*vec3(.5,2.4,1.9),smoothstep(.15,.95,f))*1.35; } else c=mix(vec3(.16,.09,.05),vec3(.42,.28,.16),dot(c,vec3(.3))); } else if(!gl_FrontFacing) c=mix(c,vec3(dot(c,vec3(.4,.45,.15))),.35)*.8; diffuseColor.rgb=c; }` }), 40);
  // clear wings: ordered dither, denser along veins and the leading edge
  const CLEAR = `if(vW.w>.5){ float u=vW.x,v=vW.y; float ve=max(smoothstep(.88,1.,abs(sin(u*40.+v*7.))),smoothstep(.86,1.,abs(sin(v*19.+u*4.)))); float e=max(1.-smoothstep(.0,.09,v),smoothstep(.95,1.,v)); float a=.16+.55*max(ve,e)+step(.80,u)*step(u,.9)*step(v,.35); vec2 q=gl_FragCoord.xy; float d=fract(52.9829189*fract(dot(q,vec2(.06711056,.00583715)))); if(a<d) discard; diffuseColor.rgb=mix(vec3(.55,.72,.8),vec3(.05),clamp(max(ve,e)+step(.80,u)*step(u,.9)*step(v,.35),0.,1.)); } else { diffuseColor.rgb*=mix(vec3(1.),vA.yzw,vW.x); DETAIL }`;
  const BUZZ = 'if(aW.w>.5){ float sd=sign(aW.z), a=.10+aA.x*(abs(aW.z)>1.5?-1.:1.), x=abs(p.x); p.y+=x*sin(a); p.x=sd*x*cos(a); n=vec3(-sd*sin(a),cos(a),0.); }';
  const drag = swarm(dragonflyGeo(), critterMat(ctx, 'dfly', { side: THREE.DoubleSide, rough: 0.28, glow: 0.08, vs: BUZZ, fs: CLEAR.replace('DETAIL', 'if(vW.x>.5){ float z=vBP.z; float seg=smoothstep(.84,.97,abs(sin(z*26.)))*step(z,-.12); float th=smoothstep(.35,.7,abs(sin((z+vBP.y*.9)*30.)))*step(-.1,z)*step(vBP.y,.045); diffuseColor.rgb*=1.-.85*max(seg,th*.8); }') }), 12), bee = swarm(beeGeo(), critterMat(ctx, 'bee', { side: THREE.DoubleSide, rough: 0.6, glow: 0.05, vs: BUZZ, fs: CLEAR.replace('DETAIL', '') }), 26);
  ctx.scene.add(fly, drag, bee); fly.castShadow = false;

  // ---- places insects like. A plants module may publish flowers as ctx.flowers or ctx.plants.flowers = [{x,y,z}]
  const flowers = () => ctx.flowers || ctx.plants?.flowers || null; const spots = [L.PLACES.pond, L.PLACES.crystals, L.PLACES.elder, L.PLACES.jungle, L.PLACES.grove, L.PLACES.lookout, { x: 14, z: 66, r: 6 }];
  const anchor = (o, near, far) => { const F = flowers(); for (let k = 0; k < 14; k++) { let x, z, y; if (F && F.length && k < 9) { const f = F[Math.floor(r() * F.length)]; x = f.x; z = f.z; y = f.y; } else if (k % 3 === 0) { const s = spots[Math.floor(r() * spots.length)], a = r() * 6.28, R = (s.r || 6) * (0.8 + r() * 0.5); x = s.x + Math.cos(a) * R; z = s.z + Math.sin(a) * R; } else { const a = r() * 6.28, R = near + r() * (far - near); x = P.x + Math.cos(a) * R; z = P.z + Math.sin(a) * R; }
    const D = Math.hypot(x - P.x, z - P.z); if (D > far || D < near) continue; if (L.waterLevel(x, z) > L.height(x, z) + 0.02 || L.height(x, z) < 1.25) continue; o.set(x, (y ?? L.height(x, z) + 0.05), z); o.flower = y !== undefined; return true; } return false; };
  const B = Array.from({ length: 40 }, (_, i) => ({ p: V(), v: V(), a: V(), yaw: r() * 6.28, ph: r() * 6.28, vr: [0, 1, 2, 0, 3, 1, 2, 0][i % 8], sz: 0.15 + r() * 0.05 + (i % 8 % 3 === 0 ? 0.045 : 0), st: 0, t: r() * 6, show: 0, seed: r(), ang: 0, on: false }));
  const G = Array.from({ length: 26 }, (_, i) => ({ p: V(), a: V(), o: V(), t: 0, seed: r(), beetle: i % 4 === 3, show: 0, on: false, yaw: 0 }));
  const q = L.PLACES.pond, D = Array.from({ length: 12 }, (_, i) => { const a = r() * 6.28; return { p: new THREE.Vector3(q.x + Math.cos(a) * 9, q.level + 0.7, q.z + Math.sin(a) * 9), g: V(), t: 0, yaw: a, seed: r(), c: [[0.05, 0.55, 0.75], [0.8, 0.10, 0.05], [0.1, 0.6, 0.25], [0.85, 0.5, 0.05]][i % 4], bank: 0 }; });
  const fx = createFxPool(ctx, 60, 140); let active = 0; const w = { x: 0, z: 0 };

  return {
    butterflies: B, dragonflies: D, bees: G, fx,
    update(dt, frame) {
      const e = ctx.env, T = ctx.time.t, sp = ctx.player.speed; const warm = smoothstep(7, 15, e.temperature) * (1 - smoothstep(0.1, 0.35, e.rain)) * (1 - smoothstep(0.02, 0.2, e.snow)) * (1 - smoothstep(0.4, 0.8, e.storm)); active = warm; const day = 1 - smoothstep(0.35, 0.75, e.night), slow = 0.6 + 0.4 * smoothstep(10, 22, e.temperature); let n = 0;
      const maxB = Q.tier === 'low' ? 26 : 40; ctx.env.windAt(P.x, P.z, w);
      for (let i = 0; i < maxB; i++) { const b = B[i], far = (b.p.x - P.x) ** 2 + (b.p.z - P.z) ** 2 > 42 * 42;
        if ((!b.on || far) && (frame + i) % 24 === 0) { if (anchor(b.a, b.on ? 14 : 2.5, 30)) { b.on = true; b.p.copy(b.a); b.p.y += 0.6 + r(); b.show = 0; b.st = 0; } }
        const want = b.on && !far && warm * day > 0.25 + b.seed * 0.4 ? 1 : 0; b.show = damp(b.show, want, 1.6, dt); if (b.show < 0.02 || !b.on) continue;
        b.t -= dt; const dx = b.p.x - P.x, dy = b.p.y - P.y - 0.5, dz = b.p.z - P.z, d2 = dx * dx + dy * dy + dz * dz, fear = 1.5 + sp * 0.35;
        if (b.st === 1) { // settled: slow wing fanning
          b.ang = 0.75 + 0.62 * Math.sin(T * (0.9 + b.seed) + b.seed * 9); if (d2 < fear * fear || b.t < 0 || !want) { b.st = 0; b.t = 4 + r() * 9; b.v.set(dx, 2.2, dz).normalize().multiplyScalar(2); } }
        else { const s = b.seed * 77, k = T * 0.55, gx = b.a.x + noise2(k + s, 1.3, i) * 3.4 - b.p.x, gz = b.a.z + noise2(k + s, 7.7, i) * 3.4 - b.p.z, gh = b.a.y + (b.st === 2 ? 0.02 : 0.75 + 0.75 * noise2(k * 1.4 + s, 4.1, i)) - b.p.y; const hop = noise2(T * 2.6 + s, 2.2, i);
          let ax = gx * 1.5 + noise2(T * 1.9 + s, 11, i) * 5.5, az = gz * 1.5 + noise2(T * 1.9 + s, 23, i) * 5.5, ay = gh * 3 + hop * 6; if (d2 < fear * fear * 1.6) { const l = Math.sqrt(d2) + 0.05, m = (fear * 1.27 - l) * 9 / l; ax += dx * m; az += dz * m; ay += 5; if (b.st === 2) b.st = 0; }
          if (b.st === 2) { ax = gx * 4 + (b.a.x - b.p.x - gx) * 3; az = gz * 4 + (b.a.z - b.p.z - gz) * 3; ay = gh * 5; if (Math.abs(b.a.x - b.p.x) + Math.abs(b.a.z - b.p.z) + Math.abs(b.a.y - b.p.y) < 0.12) { b.st = 1; b.t = 4 + r() * 8; b.v.set(0, 0, 0); b.p.copy(b.a); } }
          b.v.x += (ax + w.x * 0.25 - b.v.x * 1.7) * dt; b.v.y += (ay - b.v.y * 2.6) * dt; b.v.z += (az + w.z * 0.25 - b.v.z * 1.7) * dt; b.p.addScaledVector(b.v, dt); const floor = (frame + i) % 4 === 0 ? (b.fl = L.height(b.p.x, b.p.z)) : b.fl ?? b.a.y; if (b.p.y < floor + 0.03) { b.p.y = floor + 0.03; b.v.y = Math.abs(b.v.y); }
          b.yaw = dampAngle(b.yaw, Math.atan2(b.v.x, b.v.z), 4, dt); b.ph += dt * (24 + hop * 20) * slow * (0.8 + b.seed * 0.4); const fl = Math.sin(b.ph); b.ang = 0.55 + fl * 0.95; b.p.y += Math.cos(b.ph) * -0.10 * dt * 9; if (b.t < 0) { if (b.st === 0 && r() < 0.6 && d2 > 9) { b.st = 2; b.t = 6; } else { b.st = 0; b.t = 4 + r() * 6; if (r() < 0.3) anchor(b.a, 3, 28); } } }
        const cd = Math.hypot(b.p.x - cam.x, b.p.y - cam.y, b.p.z - cam.z), ck = 1 - smoothstep(20, 27, cd); if (ck < 0.02) continue; const h = b.st === 1 ? 0.05 : 0.25 + 0.2 * Math.sin(b.ph * 0.5); place(fly, n, b.p.x, b.p.y + 0.03, b.p.z, b.yaw, h, 0, b.sz * 1.6 * b.show * ck); set4(fly.A, n, b.ang, -0.45 * Math.cos(b.ph) * (b.st === 1 ? 0 : 1), b.vr, b.seed); n++; }
      fly.flush(n);
      // dragonflies: hover, dart, hover, over the pond only
      n = 0; const nearPond = (cam.x - q.x) ** 2 + (cam.z - q.z) ** 2 < 55 * 55; if (nearPond && warm * day > 0.3) for (const d of D) { d.t -= dt; if (d.t < 0) { d.t = 0.5 + r() * 2.2; const a = r() * 6.28, R = 4 + r() * 9.5; d.g.set(q.x + Math.cos(a) * R, q.level + 0.25 + r() * 0.9, q.z + Math.sin(a) * R); if (r() < 0.55) d.g.lerpVectors(d.p, d.g, 0.25); d.g.y = Math.max(d.g.y, L.height(d.g.x, d.g.z) + 0.3); } const dx = d.g.x - d.p.x, dy = d.g.y - d.p.y, dz = d.g.z - d.p.z, l = Math.hypot(dx, dy, dz), k = Math.min(1, dt * Math.min(5, 7 / (l + 0.2))) * slow; d.p.x += dx * k + Math.sin(T * 5 + d.seed * 9) * 0.04 * dt; d.p.y += dy * k + Math.sin(T * 7 + d.seed * 9) * 0.08 * dt; d.p.z += dz * k; if (l > 0.3) d.yaw = dampAngle(d.yaw, Math.atan2(dx, dz), 9, dt); place(drag, n, d.p.x, d.p.y, d.p.z, d.yaw, -0.12 * Math.min(1, l), 0, 0.23); set4(drag.A, n, Math.sin(frame * 2.4 + d.seed * 40) * 0.38, d.c[0], d.c[1], d.c[2]); n++; } drag.flush(n);
      // bees and beetles visit flowers
      n = 0; const nb = Q.tier === 'low' ? 14 : 26; for (let i = 0; i < nb; i++) { const b = G[i]; b.t -= dt; const far = (b.a.x - P.x) ** 2 + (b.a.z - P.z) ** 2 > 24 * 24; if ((!b.on || far || b.t < 0) && (frame + i) % 13 === 0) { const was = b.on && !far; if (anchor(b.o, 1.5, 17)) { b.a.copy(b.o); b.a.y += 0.12 + r() * 0.35; b.t = 2.5 + r() * 6; if (!was) { b.p.copy(b.a); b.show = 0; } b.on = true; } }
        b.show = damp(b.show, b.on && !far && warm * day > 0.35 ? 1 : 0, 2, dt); if (!b.on || b.show < 0.05 || (b.p.x - cam.x) ** 2 + (b.p.z - cam.z) ** 2 > 400) continue; const s = b.seed * 50, gx = b.a.x + Math.sin(T * 1.7 + s) * 0.28 - b.p.x, gy = b.a.y + Math.sin(T * 2.9 + s) * 0.10 - b.p.y, gz = b.a.z + Math.cos(T * 2.1 + s) * 0.28 - b.p.z, l = Math.hypot(gx, gy, gz), k = Math.min(1, dt * Math.min(4, 3.5 / (l + 0.01))); b.p.x += gx * k; b.p.y += gy * k + (l > 1 ? Math.sin(T * 6 + s) * 0.3 * dt : 0); b.p.z += gz * k; b.yaw = dampAngle(b.yaw, Math.atan2(gx, gz), 6, dt); place(bee, n, b.p.x, b.p.y, b.p.z, b.yaw, 0.15, Math.sin(T * 3 + s) * 0.3, (b.beetle ? 0.05 : 0.058) * b.show); if (b.beetle) set4(bee.A, n, Math.sin(frame * 2.7 + s) * 0.7, 0.05, 0.45, 0.2); else set4(bee.A, n, Math.sin(frame * 2.7 + s) * 0.7, 1, 0.62, 0.08); n++; } bee.flush(n);
      fx.update(dt, frame, warm);
    },
  };
}

/** One additive/alpha point cloud for fireflies (first nf points) and water spray (ring buffer of ns). */
function createFxPool(ctx, nf, ns) {
  const { layout: L } = ctx, P = ctx.player.pos, r = rng(99), N = nf + ns, pos = new Float32Array(N * 3), col = new Float32Array(N * 4), siz = new Float32Array(N), vel = new Float32Array(N * 3), life = new Float32Array(N), max = new Float32Array(N).fill(1), base = new Float32Array(N * 4), g = new THREE.BufferGeometry();
  const at = (n, a, s) => { const b = new THREE.BufferAttribute(a, s); b.setUsage(THREE.DynamicDrawUsage); g.setAttribute(n, b); return b; }; const aP = at('position', pos, 3), aC = at('aC', col, 4), aS = at('aS', siz, 1); pos.fill(-99);
  const U = ctx.uniforms, PU = ctx.pipeline.uniforms;
  const mat = new THREE.ShaderMaterial({ uniforms: { tDepth: PU.tDepth, uRes: PU.uRes, uInvProj: PU.uInvProj, uFogColor: U.uFogColor, uFogDensity: U.uFogDensity, uSunDir: U.uSunDir, uSunColor: U.uSunColor, uNight: U.uNight }, transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    vertexShader: `attribute vec4 aC; attribute float aS; varying float vS; varying vec4 vC; varying vec3 vP; varying float vZ; uniform vec2 uRes; void main(){ vC=aC; vP=position; vS=fract(float(gl_VertexID)*.618)*40.; vec4 mv=viewMatrix*vec4(position,1.); vZ=-mv.z; gl_Position=projectionMatrix*mv; gl_PointSize=clamp(aS*projectionMatrix[1][1]*uRes.y*.5/max(vZ,.1),1.5,160.); }`,
    fragmentShader: `precision highp float; ${HAZE} ${NOISE} varying float vS; varying vec4 vC; varying vec3 vP; varying float vZ; uniform sampler2D tDepth; uniform vec2 uRes; uniform mat4 uInvProj; uniform float uNight;
      void main(){ vec2 q=gl_PointCoord*2.-1.; float d=dot(q,q); if(d>1.) discard; vec2 uv=gl_FragCoord.xy/uRes; vec4 h=uInvProj*vec4(uv*2.-1.,texture2D(tDepth,uv).x*2.-1.,1.); float soft=clamp((-h.z/h.w-vZ)*4.+.4,0.,1.);
        if(vC.a<0.){ float c=exp(-d*26.)*7.+exp(-d*5.)*.55; c*=(1.-d); gl_FragColor=vec4(vC.rgb*c*-vC.a*soft,0.); }
        else { float nz=vnoise(q*2.2+vS)*.6+vnoise(q*5.+vS*1.7)*.4; float a=vC.a*smoothstep(.25,.85,(1.-d)*.75+nz*.75-.25)*(1.-d)*soft; vec3 c=haze(vC.rgb*mix(1.,.10,uNight),vP,cameraPosition); gl_FragColor=vec4(c*a,a); } }` });
  const m = new THREE.Points(g, mat); m.frustumCulled = false; m.layers.set(ctx.LAYER.FX); m.renderOrder = 5; ctx.scene.add(m); let head = 0, alive = 0;
  const spray = (x, y, z, vx, vy, vz, size, t, a = 0.7) => { const i = nf + (head = (head + 1) % ns); pos.set([x, y, z], i * 3); vel[i * 3] = vx; vel[i * 3 + 1] = vy; vel[i * 3 + 2] = vz; life[i] = max[i] = t; siz[i] = size; base[i * 4] = a; alive = Math.max(alive, t); };
  return {
    mesh: m, spray, fireflies: nf,
    /** crown splash: count drops thrown up from pos */
    splash(p, k, n) { for (let i = 0; i < n; i++) { const a = r() * 6.28, s = (0.4 + r() * 0.9) * k; spray(p.x + Math.cos(a) * 0.1 * k, p.y, p.z + Math.sin(a) * 0.1 * k, Math.cos(a) * s, (1.4 + r() * 2.1) * k, Math.sin(a) * s, (0.06 + r() * 0.12) * k, 0.5 + r() * 0.45, 0.75); } },
    update(dt, frame, warm) {
      const glow = smoothstep(0.35, 0.8, ctx.env.night) * warm * (ctx.quality.tier === 'low' ? 0.8 : 1), T = ctx.time.t; const lit = glow > 0.02;
      if (lit) for (let i = 0; i < nf; i++) { const o = i * 3, b = i * 4, dx = base[b] - P.x, dz = base[b + 2] - P.z; if (dx * dx + dz * dz > 26 * 26 && (frame + i) % 6 === 0) { const a = r() * 6.28, R = 4 + r() * 20, x = P.x + Math.cos(a) * R, z = P.z + Math.sin(a) * R, y = L.height(x, z), wl = L.waterLevel(x, z); if (y > 1.4) { base[b] = x; base[b + 1] = Math.max(y, wl) + 0.35 + r() * 1.5; base[b + 2] = z; base[b + 3] = r() * 100; siz[i] = 0; } }
        const s = base[b + 3]; pos[o] = base[b] + Math.sin(T * 0.43 + s) * 0.9 + Math.sin(T * 1.1 + s * 3) * 0.25; pos[o + 1] = base[b + 1] + Math.sin(T * 0.7 + s * 2) * 0.35; pos[o + 2] = base[b + 2] + Math.cos(T * 0.37 + s) * 0.9; siz[i] = Math.min(0.42, siz[i] + dt * 0.3); const bl = Math.pow(Math.max(0, Math.sin(T * (1.1 + (i % 5) * 0.13) + s * 7)), 3) * glow; col[b] = 1.15; col[b + 1] = 1.9; col[b + 2] = 0.28; col[b + 3] = -(0.04 * glow + bl); }
      else if (col[3] !== 0) for (let i = 0; i < nf; i++) { siz[i] = 0; col[i * 4 + 3] = 0; pos[i * 3 + 1] = -99; base[i * 4] = 1e5; }
      if (alive > 0) { alive -= dt; for (let i = nf; i < N; i++) { if (life[i] <= 0) continue; life[i] -= dt; const o = i * 3, k = Math.max(0, life[i] / max[i]); vel[o + 1] -= (siz[i] > 0.6 ? 2.2 : 9.8) * dt; pos[o] += vel[o] * dt; pos[o + 1] += vel[o + 1] * dt; pos[o + 2] += vel[o + 2] * dt; if (siz[i] > 0.6) siz[i] += dt * 1.6; col.fill(0.95, i * 4, i * 4 + 3); col[i * 4 + 3] = base[i * 4] * Math.min(1, k * 2.2); if (k <= 0) pos[o + 1] = -99; } }
      m.visible = lit || alive > 0; if (m.visible) { aP.needsUpdate = aC.needsUpdate = aS.needsUpdate = true; }
    },
  };
}
