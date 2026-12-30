// Small solid bits that fly off things: splinters of wood, rubble, torn sheet metal, drops of molten steel. They fall, bounce, lie about for a while and shrink away.
// createChips(ctx) -> { throwBit(kind, p, v, {s, color, hot, life, spin}), burst(kind, p, n, {...}), update(dt) }.  kind: 'splinter' | 'rubble' | 'scrap' | 'drop'
// They are not bodies: nothing bumps into them, so a hundred cost less than two crates.
import * as THREE from 'three';
import { rng } from '../core/util.js';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z), Q = () => new THREE.Quaternion();
function shapes() {
  const r = rng(77), out = {};
  { // a splinter: long, three-sided, torn to a point at both ends
    const p = [], n = 5, w = [0.12, 0.8, 1, 0.65, 0.05], ring = w.map((k, i) => [0, 1, 2].map((j) => { const a = j * 2.094 + i * 0.25; return [Math.cos(a) * 0.075 * k * (0.8 + r() * 0.5), (i / (n - 1) - 0.5) * (1 + 0.12 * r()), Math.sin(a) * 0.04 * k * (0.8 + r() * 0.5)]; })); for (let i = 0; i < n - 1; i++) for (let j = 0; j < 3; j++) { const a = ring[i][j], b = ring[i][(j + 1) % 3], c = ring[i + 1][j], d = ring[i + 1][(j + 1) % 3]; p.push(...a, ...c, ...b, ...b, ...c, ...d); } const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); out.splinter = g; }
  { const g = new THREE.IcosahedronGeometry(0.5, 0), p = g.attributes.position, seen = new Map(); for (let i = 0; i < p.count; i++) { const k = [p.getX(i), p.getY(i), p.getZ(i)].map((v) => v.toFixed(3)).join(); if (!seen.has(k)) seen.set(k, 0.62 + r() * 0.62); const f = seen.get(k); p.setXYZ(i, p.getX(i) * f, p.getY(i) * f * 0.8, p.getZ(i) * f); } out.rubble = g; }
  { // scrap: a bent and torn plate, thick enough to be seen from its edge
    const g = new THREE.PlaneGeometry(1, 0.7, 3, 2).toNonIndexed(), p = g.attributes.position, seen = new Map(); for (let i = 0; i < p.count; i++) { const k = p.getX(i).toFixed(2) + p.getY(i).toFixed(2); if (!seen.has(k)) seen.set(k, [(r() - 0.5) * 0.28, (r() - 0.5) * 0.24, (r() - 0.5) * 0.34]); const f = seen.get(k); p.setXYZ(i, p.getX(i) + f[0], p.getY(i) + f[1], f[2] + p.getX(i) ** 2 * 0.5); } out.scrap = g; }
  out.drop = new THREE.SphereGeometry(0.5, 7, 5).toNonIndexed();
  for (const k in out) { out[k].deleteAttribute('uv'); out[k].computeVertexNormals(); } return out;
}

export function createChips(ctx) {
  const ph = ctx.physics, rnd = Math.random, KINDS = ['splinter', 'rubble', 'scrap', 'drop'], CAP = { splinter: 150, rubble: 130, scrap: 60, drop: 60 }, geo = shapes(), list = [], M = new THREE.Matrix4(), S = V(), C = new THREE.Color(), q0 = Q(), ax = V();
  const mat = ctx.weatherize(new THREE.MeshStandardMaterial({ roughness: 0.85, metalness: 0, side: THREE.DoubleSide }), { snow: 0.3, wet: 0.6 }); const prev = mat.onBeforeCompile; mat.userData.patchKey += '|chips'; mat.onBeforeCompile = (s, r) => { prev.call(mat, s, r); s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute float aHot; varying float vHot;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvHot=aHot;'); s.fragmentShader = s.fragmentShader.replace('#include <uv_pars_fragment>', '#include <uv_pars_fragment>\nvarying float vHot;').replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n{ float h=clamp(vHot,0.,1.5); totalEmissiveRadiance+=vec3(1.,.13,.012)*h*h*5.+vec3(1.,.52,.14)*h*h*h*h*7.; diffuseColor.rgb*=1.-.8*min(h,1.); }'); };
  const pools = Object.fromEntries(KINDS.map((k) => { const g = geo[k], n = CAP[k], h = new THREE.InstancedBufferAttribute(new Float32Array(n), 1); h.setUsage(THREE.DynamicDrawUsage); g.setAttribute('aHot', h); const m = new THREE.InstancedMesh(g, mat, n); m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3); m.count = 0; m.visible = false; m.frustumCulled = false; m.receiveShadow = true; m.name = 'chips ' + k; ctx.scene.add(m); return [k, { m, h, n: 0 }]; }));
  const COL = { splinter: [0.42, 0.27, 0.14], rubble: [0.3, 0.28, 0.25], scrap: [0.34, 0.33, 0.32], drop: [0.12, 0.12, 0.12] };
  function throwBit(kind, p, v, { s = 0.08, color = null, hot = 0, life = 5, spin = 9, stretch = 1 } = {}) {
    const max = ctx.quality.fire?.chips ?? 120; if (list.length >= max) { let k = -1, b = 1e9; for (let i = 0; i < list.length; i++) { const c = list[i], v2 = c.life - c.t + (c.rest ? 0 : 3); if (v2 < b) { b = v2; k = i; } } list.splice(k, 1); }
    const c = color || COL[kind], j = 0.75 + rnd() * 0.5; list.push({ kind, p: V(p.x, p.y, p.z), v: V(v.x, v.y, v.z), q: Q().set(rnd() - 0.5, rnd() - 0.5, rnd() - 0.5, rnd() - 0.5).normalize(), w: V(rnd() - 0.5, rnd() - 0.5, rnd() - 0.5).multiplyScalar(spin * 2), s, r: kind === 'splinter' ? s * 0.05 : s * 0.32, c: [c[0] * j, c[1] * j, c[2] * j], hot, t: 0, life: life * (0.7 + rnd() * 0.6), rest: false, stretch });
  }
  const v0 = V(), p0 = V();
  return { list, throwBit,
    /** n bits from around p: speed m/s, dir = where most of them go, up = extra lift, r = how far from p they start. */
    burst(kind, p, n, { speed = 4, dir = null, up = 2, r = 0.1, s = 0.08, vary = 0.7, ...o } = {}) { n = Math.max(1, Math.round(n * Math.min(1, 0.35 + 0.65 * (ctx.quality.particles ?? 1)))); for (let i = 0; i < n; i++) { const a = rnd() * 6.283, u = rnd() * 2 - 1, k = Math.sqrt(1 - u * u); v0.set(Math.cos(a) * k, Math.abs(u) * 0.7, Math.sin(a) * k); p0.copy(p).addScaledVector(v0, r * rnd()); v0.multiplyScalar(speed * (0.35 + rnd() * 0.8)); v0.y += up * rnd(); if (dir) v0.addScaledVector(dir, speed * (0.3 + 0.6 * rnd())); throwBit(kind, p0, v0, { ...o, s: s * (1 - vary * rnd()) }); } },
    update(dt) {
      for (const k of KINDS) pools[k].n = 0; if (!list.length) { for (const k of KINDS) pools[k].m.visible = false; return; }
      for (let i = list.length - 1; i >= 0; i--) { const c = list[i]; c.t += dt; if (c.t > c.life) { list.splice(i, 1); continue; } if (c.hot > 0) c.hot *= Math.exp(-dt * (c.kind === 'drop' ? (c.rest ? 0.9 : 0.35) : 0.8));
        if (!c.rest) { c.v.y -= 9.81 * dt; if (c.kind === 'scrap') { const k = Math.exp(-0.9 * dt); c.v.multiplyScalar(k); } c.p.addScaledVector(c.v, dt); const l = c.w.length(); if (l > 0.01) c.q.premultiply(q0.setFromAxisAngle(ax.copy(c.w).multiplyScalar(1 / l), l * dt));
          const g = ph.groundY(c.p.x, c.p.z), wl = ph.waterAt(c.p.x, c.p.z); if (wl > g + 0.05 && c.p.y < wl) { c.hot = 0; const f = c.kind === 'splinter'; c.v.multiplyScalar(Math.exp(-5 * dt)); if (f) { c.v.y += (9.81 + (wl - c.p.y) * 40) * dt; c.w.multiplyScalar(Math.exp(-4 * dt)); } else c.v.y += 6 * dt; }
          if (c.p.y < g + c.r) { c.p.y = g + c.r; const hit = -c.v.y; if (c.kind === 'drop') { c.rest = true; c.stretch = -1; c.life = Math.min(c.life, c.t + 7); } else if (hit < 0.8) { c.rest = true; } else { c.v.y = hit * 0.28; c.v.x *= 0.55; c.v.z *= 0.55; c.w.multiplyScalar(0.55); } } }
        const P = pools[c.kind], n = P.n; if (n >= CAP[c.kind]) continue; P.n++; const k = Math.min(1, (c.life - c.t) / 0.7) * c.s; if (c.kind === 'drop') { if (c.stretch < 0) S.set(k * 1.7, k * 0.42, k * 1.7), q0.identity(); else { const sp = c.v.length(); S.set(k * 0.8, k * (1 + Math.min(1.6, sp * 0.3)), k * 0.8); q0.setFromUnitVectors(ax.set(0, 1, 0), p0.copy(c.v).multiplyScalar(1 / (sp || 1))); } M.compose(c.p, q0, S); } else M.compose(c.p, c.q, S.set(k, k, k)); P.m.setMatrixAt(n, M); P.m.setColorAt(n, C.setRGB(...c.c)); P.h.array[n] = c.hot; }
      for (const k of KINDS) { const P = pools[k]; P.m.count = P.n; P.m.visible = P.n > 0; if (P.n) { for (const a of [P.m.instanceMatrix, P.m.instanceColor, P.h]) { a.clearUpdateRanges(); a.addUpdateRange(0, P.n * a.itemSize); a.needsUpdate = true; } } }
    } };
}
