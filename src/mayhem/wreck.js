// The plane in pieces. The real hull is divided once, behind the loading screen, along torn lines: nose, cockpit, tail, wings, floats, propeller. In a crash the whole plane is hidden
// and these take its place, each a rigid body with the plane's own speed, dented, on fire, and in the end burnt to nothing. The plane itself is never touched: the story puts it back.
//   createWreck(ctx, {charred, fires, chips}) -> { go(vel, spin, {at}), clear(), heat(body, hit, dir, dt), live, mid, update(dt) }
// The laser breaks a piece in two, and the halves again, down to scrap.
import * as THREE from 'three';
import { clamp, rng, noise3 } from '../core/util.js';
import { paintMaterial } from '../story/parts.js';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z), a = V(), b = V();
/** Which piece a point of the plane belongs to (plane space: +z nose, +x its left). */
const PIECES = {
  nose: { m: 150, float: 0.4, fire: 2, hot: 0.9 }, front: { m: 90, float: 0.7, fire: 2, hot: 1 }, cabin: { m: 80, float: 0.9, fire: 2, hot: 0.8 }, back: { m: 45, float: 1.0, fire: 1, hot: 0.55 }, tail: { m: 24, float: 1.1, fire: 0, hot: 0.35 }, finL: { m: 9, float: 1.2, fire: 0, hot: 0.2 }, finR: { m: 9, float: 1.2, fire: 0, hot: 0.2 },
  wingL: { m: 40, float: 1.2, fire: 1, hot: 0.7 }, wingR: { m: 40, float: 1.2, fire: 1, hot: 0.7 }, tipL: { m: 20, float: 1.3, fire: 0, hot: 0.25 }, tipR: { m: 20, float: 1.3, fire: 1, hot: 0.4 }, floatL: { m: 34, float: 1.7, fire: 0, hot: 0.3 }, floatR: { m: 34, float: 1.7, fire: 0, hot: 0.3 },
};
function pieceOf(x, y, z) {
  const j = 0.13 * noise3(x * 3.1, y * 3.1, z * 3.1, 5) + 0.06 * noise3(x * 9, y * 9, z * 9, 6), s = x > 0 ? 'L' : 'R', ax = Math.abs(x);
  if (y < 0.43 + j && ax > 1.0) return 'float' + s; if (z < -2.55 && y > 1.46 + j * 0.5 && ax > 0.16) return 'fin' + s; if (ax > 0.56 + j * 0.5 && z > -1.4 && z < 1.35 && y < 1.5) return ax > 2.75 + j * 2.2 ? 'tip' + s : 'wing' + s;
  return z > 1.86 + j ? 'nose' : z > 0.75 + j * 1.5 ? 'front' : z > -1.02 + j * 1.5 ? 'cabin' : z > -2.3 + j * 1.2 ? 'back' : 'tail';
}

export async function createWreck(ctx, { charred, fires, chips, pyro }) {
  const plane = ctx.story?.plane; if (!plane) return null; const ph = ctx.physics, r = rng(4242), rnd = Math.random, scene = ctx.scene, age = { value: 0.12 }, mat = paintMaterial(ctx, age, 'story'), play = (...q) => ctx.audio?.play?.(...q);
  // ---- divide the hull
  const G = plane.hull.geometry, pos = G.attributes.position.array, keys = Object.keys(G.attributes), bins = {}; for (let i = 0; i < pos.length; i += 9) { const k = pieceOf((pos[i] + pos[i + 3] + pos[i + 6]) / 3, (pos[i + 1] + pos[i + 4] + pos[i + 7]) / 3, (pos[i + 2] + pos[i + 5] + pos[i + 8]) / 3); (bins[k] ||= []).push(i / 3); } await new Promise((f) => setTimeout(f));
  const list = []; for (const k in PIECES) {
    const t = bins[k]; if (!t) continue; const g = new THREE.BufferGeometry(); for (const n of keys) { const A = G.attributes[n], s = A.itemSize, o = new A.array.constructor(t.length * 3 * s); t.forEach((v, i) => o.set(A.array.subarray(v * s, (v + 3) * s), i * 3 * s)); g.setAttribute(n, new THREE.BufferAttribute(o, s, A.normalized)); }
    // dents: the nose takes the most. A slow noise for the bends, a quick one for the creases
    const P = g.attributes.position, N = g.attributes.normal, w = k === 'nose' ? 0.17 : k === 'front' ? 0.10 : k.startsWith('float') ? 0.05 : 0.075, bend = (r() - 0.5) * (k.startsWith('wing') || k.startsWith('tip') ? 0.22 : 0.08); for (let i = 0; i < P.count; i++) { const x = P.getX(i), y = P.getY(i), z = P.getZ(i), n = noise3(x * 1.6, y * 1.6, z * 1.6, 11), m = noise3(x * 5.2, y * 5.2, z * 5.2, 12); P.setXYZ(i, x + w * (n * 0.8 + m * 0.35), y + w * (noise3(x * 1.7, y * 1.7, z * 1.7, 13) + m * 0.4) + bend * (Math.abs(x) > 0.6 ? (Math.abs(x) - 0.6) ** 2 * 0.4 : 0), z + w * noise3(x * 1.9, y * 1.9, z * 1.9, 14) * 0.9 - (k === 'nose' ? Math.max(0, z - 2.0) * 0.45 : 0)); void N; }
    g.computeVertexNormals(); g.computeBoundingBox(); const c = g.boundingBox.getCenter(V()), h = g.boundingBox.getSize(V()).multiplyScalar(0.5); g.translate(-c.x, -c.y, -c.z); g.computeBoundingSphere(); list.push({ k, g, c, h: V(Math.max(0.06, h.x * 0.86), Math.max(0.06, h.y * 0.8), Math.max(0.06, h.z * 0.88)), full: h, ...PIECES[k] }); await new Promise((f) => setTimeout(f)); }
  { const g = plane.prop.children[0].geometry.clone(), P = g.attributes.position; for (let i = 0; i < P.count; i++) { const y = P.getY(i); P.setZ(i, P.getZ(i) - y * y * 0.42 * (y > 0 ? 1 : 0.6)); } g.computeVertexNormals(); g.computeBoundingSphere(); list.push({ k: 'prop', g, c: plane.prop.position.clone(), h: V(0.1, 0.9, 0.09), full: V(0.15, 1, 0.2), m: 16, float: 0.4, fire: 0, hot: 0.4 }); }
  // keep one hidden mesh so the material is compiled before it is needed
  const warm = new THREE.Mesh(list[0].g, mat); warm.position.y = -80; warm.name = 'warm'; scene.add(warm); const wc = charred(warm);

  const live = [], q0 = new THREE.Quaternion(), mid = V(); let clang = 0;
  /** The rigid body of one piece. */
  function body(o, p) { const B = ph.addDynamic(o, [{ type: 'box', half: p.h }], { mass: p.m, buoyancy: p.float, tag: 'metal', linearDamping: 0.08, angularDamping: 0.3, carry: false, solid: { type: 'box', half: p.h }, onHit: (v) => { const t = ctx.time.t; if (v < 1.6 || t - clang < 0.09) return; clang = t; play('clang', o.position, { gain: clamp(v * 0.07, 0.12, 0.6), rate: 0.7 + rnd() * 0.7, ref: 9 }); if (v > 4) chips.burst('scrap', o.position, 2, { speed: 3, up: 3, r: 0.4, s: 0.22, hot: 0.4, life: 9 }); } }); B.wreck = 1; B.floatR = Math.min(0.5, p.h.y + 0.1); return B; }
  /** One piece torn in two across the point the beam sat on: its triangles are dealt out along a ragged line. The hull is thin sheet, so nothing has to be closed. */
  function tear(e, hit) {
    const g = e.o.geometry, P = g.attributes.position, H = e.p.full, ax = H.x >= H.y && H.x >= H.z ? 'x' : H.y >= H.z ? 'y' : 'z', at = clamp(e.o.worldToLocal(a.copy(hit))[ax], -H[ax] * 0.45, H[ax] * 0.45), bins = [[], []], get = { x: 'getX', y: 'getY', z: 'getZ' }[ax];
    for (let i = 0; i < P.count; i += 3) { const m = (P[get](i) + P[get](i + 1) + P[get](i + 2)) / 3, q = noise3(P.getX(i) * 7, P.getY(i) * 7, P.getZ(i) * 7, 21) * H[ax] * 0.16; bins[m + q > at ? 1 : 0].push(i); }
    if (bins.some((t) => t.length < 4)) return []; const out = []; for (const [n, t] of bins.entries()) {
      const k = new THREE.BufferGeometry(); for (const name in g.attributes) { const A = g.attributes[name], z = A.itemSize, o = new A.array.constructor(t.length * 3 * z); t.forEach((v, i) => o.set(A.array.subarray(v * z, (v + 3) * z), i * 3 * z)); k.setAttribute(name, new THREE.BufferAttribute(o, z, A.normalized)); }
      k.computeBoundingBox(); const c = k.boundingBox.getCenter(V()), h = k.boundingBox.getSize(V()).multiplyScalar(0.5); k.translate(-c.x, -c.y, -c.z); k.computeBoundingSphere(); const share = t.length / (bins[0].length + bins[1].length), p = { ...e.p, g: k, c, own: true, full: h, h: V(Math.max(0.05, h.x * 0.88), Math.max(0.05, h.y * 0.82), Math.max(0.05, h.z * 0.88)), m: Math.max(2, e.p.m * share), fire: 0 };
      const o = new THREE.Mesh(k, mat); o.castShadow = o.receiveShadow = true; o.name = 'wreck ' + p.k; o.quaternion.copy(e.o.quaternion); o.position.copy(c).applyQuaternion(e.o.quaternion).add(e.o.position); scene.add(o); const ch = charred(o, 0.9); ch.set(e.ch.v.x, 1); const B = body(o, p), v = e.B.velocity; B.wreck = 2; a.set(0, 0, 0); a[ax] = n ? 1.3 : -1.3; a.applyQuaternion(o.quaternion); B.velocity.set(v.x + a.x, v.y + Math.abs(a.y) + 0.8, v.z + a.z); B.angularVelocity.set(rnd() - 0.5, rnd() - 0.5, rnd() - 0.5);
      const q = { p, o, B, ch, base: e.base, t: e.t, burn: e.burn, gone: e.gone, fire: null, hot: 1 }; live.push(q); out.push(q); }
    return out;
  }
  const api = {
    live, mid, list,
    /** The beam rests on one of the pieces. -> true once it breaks. */
    heat(B, hit, dir, dt) {
      const e = live.find((q) => q.B === B); if (!e || e.gone) return false; const H = e.p.full, R = Math.max(H.x, H.y, H.z); e.hot = Math.max(e.hot, 0.8); e.cook = (e.cook || 0) + dt; if (e.cook < 0.35 + 0.8 * R) return false; const small = R < 0.32 || live.length >= (ctx.quality.rubble ?? 60) / 2, out = small ? [] : tear(e, hit);
      chips.burst('scrap', hit, small ? 9 : 6, { speed: 3.5, dir: b.copy(dir).negate(), up: 3, r: Math.min(0.3, R * 0.5), s: 0.09, hot: 0.9, life: 9 }); play('clang', hit, { gain: 0.4, rate: 1 + rnd() * 0.5, ref: 9 }); if (!small && !out.length) { e.cook = 0; return false; } drop(e); return true;
    },
    /** vel and spin of the plane; at = how strongly the parts are thrown apart (m/s). */
    go(vel, spin, { apart = 5.5, up = 4, burn = 26 } = {}) {
      api.clear(true); const g = plane.group; g.updateMatrixWorld(true); const low = ctx.quality.tier === 'low', core = a.set(0, 1, 0.9).applyMatrix4(g.matrixWorld).clone();
      for (const p of list) { if (low && (p.k === 'finL' || p.k === 'finR')) continue; const o = new THREE.Mesh(p.g, mat); o.castShadow = o.receiveShadow = true; o.name = 'wreck ' + p.k; o.position.copy(p.c).applyMatrix4(g.matrixWorld); o.quaternion.copy(g.quaternion); scene.add(o); const ch = charred(o, 0.9), base = 0.12 + 0.3 * p.hot; ch.set(base, 1);
        const B = body(o, p);
        a.subVectors(o.position, core); const d = a.length() || 1; a.multiplyScalar(1 / d); a.y = Math.abs(a.y) * 0.6 + 0.25; const s = apart * (0.6 + 0.8 * rnd()) * Math.sqrt(40 / (p.m + 25)); b.subVectors(o.position, g.position); b.crossVectors(spin, b.clone()); B.velocity.set(vel.x + a.x * s + b.x, vel.y + a.y * s + up * (0.4 + 0.6 * rnd()), vel.z + a.z * s + b.z); const w = 2.2 + 2.6 * rnd(); B.angularVelocity.set((rnd() - 0.5) * w * 2 + spin.x, (rnd() - 0.5) * w * 2 + spin.y, (rnd() - 0.5) * w * 2 + spin.z);
        const e = { p, o, B, ch, base, t: 0, burn: burn * (0.8 + 0.4 * rnd()), gone: 0, fire: null, hot: 1 }; if (p.fire) { const H = p.full, A = []; for (let i = 0; i < p.fire + 1; i++) A.push({ p: V((rnd() - 0.5) * H.x, (rnd() - 0.1) * H.y * 0.8, (rnd() - 0.5) * H.z * 1.3), s: 0.55 + 0.55 * rnd(), d: i * 0.5 }); e.fire = fires.thing(o, { anchors: A, fuel: e.burn * 0.85, size: 0.9, char: false, key: o, gen: 1 }); if (e.fire) e.fire.oil = true; } live.push(e); }
      chips.burst('scrap', core, 26, { speed: 8, dir: b.copy(vel).multiplyScalar(0.06).clone(), up: 5, r: 0.9, s: 0.3, hot: 0.8, life: 14 }); chips.burst('scrap', core, 14, { speed: 9, up: 6, r: 0.6, s: 0.16, color: [0.75, 0.62, 0.42], life: 14 }); chips.burst('scrap', core, 9, { speed: 9, up: 6, r: 0.6, s: 0.2, color: [0.6, 0.08, 0.04], life: 14 }); mid.copy(core);
    },
    /** The rest burns away. now = at once. */
    clear(now) { for (const e of [...live]) if (now) drop(e); else e.burn = Math.min(e.burn, e.t); },
    update(dt) { if (!live.length) return; mid.set(0, 0, 0); let n = 0; for (const e of [...live]) { e.t += dt; if (e.t > 0.7) e.B.wreck = 2; const wl = ph.waterAt(e.o.position.x, e.o.position.z), wet = wl > e.o.position.y - 0.1; e.hot = Math.max(0, e.hot - dt * (wet ? 1.5 : 0.045)); const cooked = clamp(e.t / 12) * e.p.hot; if (e.t > e.burn) { e.gone += dt / 4.5; if (e.gone >= 1) { drop(e); continue; } } e.ch.set(Math.min(1, e.base + (wet ? 0 : cooked * 0.75) + e.gone * 0.6), Math.max(e.hot * 0.6, e.fire && !e.fire.dead ? e.fire.k * 0.8 : 0, e.gone > 0 ? 0.8 : 0), e.gone); mid.add(e.o.position); n++; } if (n) mid.multiplyScalar(1 / n); },
  };
  function drop(e) { const i = live.indexOf(e); if (i < 0) return; live.splice(i, 1); if (e.fire && !e.fire.dead) fires.end(e.fire); ph.removeDynamic(e.B); scene.remove(e.o); e.ch.off(); if (e.p.own) e.p.g.dispose(); }
  void q0; void wc; void pyro; return api;
}
