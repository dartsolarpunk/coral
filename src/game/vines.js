// Lianas she can catch in her mouth and swing on. createVines(ctx, {trees}) -> {update(dt), vines, riding}
// In a leap the Pick up button turns into Grab (game/jaws.js): she takes the vine in her teeth, and from then on she is a weight on a rope. Her speed goes into the
// swing, pushing the stick in time with it pumps it higher, Jump lets go and she leaves with the speed she has.
// Each vine hangs from its own limb, grown from the trunk of `tree` (id in CLIMB_TREES) to the point x,y,z, so it does not care how the tree is built.
import * as THREE from 'three';
import { clamp, lerp, damp, smoothstep, noise2, rng, wrapAngle } from '../core/util.js';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z), UP = V(0, 1, 0);
export const SWING = { reach: 1.3, g: 15, push: 5.2, drag: 0.1, maxAngle: 1.18, kick: 3.6, carry: 1.12, minOut: 5.5 };

/** Where they hang: from = trunk height fraction the limb leaves at, len = length of the vine. */
function plan(L) {
  const F = (d, x, z) => L.fortWorld(d, x, z), mid = (a, b, k = 0.5) => [lerp(a[0], b[0], k), lerp(a[1], b[1], k)], out = [];
  const add = (tree, [x, z], y, len, from) => { if (L.CLIMB_TREES.some((t) => t.id === tree)) out.push({ tree, x, y, z, len, from }); };
  const id = (n) => L.CLIMB_TREES.find((t) => t.fort === n)?.id;
  add(id('nest'), mid(F('nest', -0.5, -2.3), F('home', 1.4, 3.7), 0.36), 25.6, 6.9, 0.7);        // from the nest back down to the front of the house
  add(id('porch'), F('porch', -5.6, 0.6), 23.8, 7.2, 0.74);                                 // out from the porch, toward the big tree
  add('broad25', [-5.7, 17.5], 23.0, 6.4, 0.8);                                            // and on to the Elder Tree
  add('broad5', [-29.0, 45.4], 14.9, 7.0, 0.66); add('broad2', [-35.4, 31.6], 15.4, 6.7, 0.66); // Whisper Grove
  add('broad8', [29.8, 54.4], 14.5, 6.8, 0.66);                                              // Fern Hollow
  add('broad9', [40.2, 6.6], 14.6, 6.8, 0.66);                                               // over the edge of Mirror Pond
  return out;
}

export async function createVines(ctx, { trees = [] } = {}) {
  const { physics: ph, scene, player: P, env, events: ev, layout: L } = ctx, S = SWING, N = 10, SV = 6, NL = 9, SL = 8, LV = 27, r = rng(515), byId = new Map(trees.map((t) => [t.id, t]));
  const group = new THREE.Group(); group.name = 'swing vines'; scene.add(group);
  // ---- look: one dynamic mesh for limbs and lianas, one instanced mesh for leaves and the blossoms that mark the end
  const tex = (() => { const n = 128, H = new Float32Array(n * n), c = new Uint8Array(n * n * 4), m = new Uint8Array(n * n * 4); for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { const u = x / n, v = y / n, w = (q) => noise2(Math.cos(v * 6.283) * q + 5, Math.sin(v * 6.283) * q + 5 + Math.floor(u * 0), 3), rd = 1 - Math.abs(Math.sin((v * 5 + 0.12 * Math.sin(u * 6.283) + 0.1 * w(1.3)) * Math.PI)), f = noise2(u * 40, v * 24, 4); H[y * n + x] = clamp(0.35 + 0.5 * rd + 0.16 * f); const h = H[y * n + x], i = (y * n + x) * 4; c[i] = (0.3 + 0.4 * h) * 255; c[i + 1] = (0.25 + 0.36 * h) * 255; c[i + 2] = (0.17 + 0.26 * h) * 255; c[i + 3] = 255; }
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { const dx = (H[y * n + (x + n - 1) % n] - H[y * n + (x + 1) % n]) * 2.4, dy = (H[((y + n - 1) % n) * n + x] - H[((y + 1) % n) * n + x]) * 2.4, l = 1 / Math.hypot(dx, dy, 1), i = (y * n + x) * 4; m[i] = (dx * l * 0.5 + 0.5) * 255; m[i + 1] = (dy * l * 0.5 + 0.5) * 255; m[i + 2] = (l * 0.5 + 0.5) * 255; m[i + 3] = 255; }
    return [c, m].map((d, k) => { const t = new THREE.DataTexture(d, n, n); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; if (!k) t.colorSpace = THREE.SRGBColorSpace; t.needsUpdate = true; return t; }); })();
  const mat = ctx.weatherize(new THREE.MeshStandardMaterial({ map: tex[0], normalMap: tex[1], vertexColors: true, roughness: 0.9 })), leafM = ctx.weatherize(ctx.flora.skin(new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, roughness: 0.6 })));
  const leafG = new THREE.BufferGeometry(); { const p = [], uv = [], ix = []; for (let i = 0; i <= 3; i++) for (let k = -1; k <= 1; k++) { const t = i / 3; p.push(k * 0.42, 0.07 * Math.abs(k) + 0.05 * Math.sin(t * 3) - 0.2 * t * t, t); uv.push(k * 0.5 + 0.5, t); } for (let i = 0; i < 3; i++) for (let k = 0; k < 2; k++) { const a = i * 3 + k; ix.push(a, a + 3, a + 1, a + 1, a + 3, a + 4); } leafG.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); leafG.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); leafG.setIndex(ix); leafG.computeVertexNormals(); }
  const vines = plan(L).map((o, vi) => {
    const t = byId.get(o.tree); if (!t) return null; const A = V(o.x, o.y, o.z), base = t.curve(o.from, V()), v = { ...o, vi, t, A, rest: A.clone(), base, base0: base.clone(), bend: V(), n: N, step: o.len / N, p: [], l: [], cool: 0, ride: null, near: true };
    for (let i = 0; i <= N; i++) { const q = A.clone(); q.y -= i * v.step; q.x += 0.05 * Math.sin(i * 1.3 + vi); v.p.push(q); v.l.push(q.clone()); }
    const d = A.clone().sub(base), len = d.length(), k = []; const c1 = base.clone().addScaledVector(d, 0.35), c2 = base.clone().addScaledVector(d, 0.72); c1.y -= 0.02 * len; c2.y += 0.05 * len; c1.x += 0.25 * Math.sin(vi * 2); c2.z += 0.22 * Math.cos(vi * 3); const c = new THREE.CatmullRomCurve3([base, c1, c2, A.clone(), A.clone().addScaledVector(d, 0.12).add(V(0, 0.25, 0))]); for (let i = 0; i <= NL; i++) k.push(c.getPoint(i / NL)); v.limb = k; v.r0 = clamp(len * 0.035, 0.1, 0.2); v.w = k.map((q) => clamp(q.distanceTo(base) / len));
    v.cap = ph.addStatic({ type: 'capsule', a: c1.clone(), b: A.clone(), r: v.r0 * 0.75, r2: 0.07 }, { tag: 'perch', vine: true, walkable: true, rigid: false, cam: false }); return v;
  }).filter(Boolean);
  const VPV = (N + 1) * (SV + 1), VPL = (NL + 1) * (SL + 1), per = VPV + VPL, nv = vines.length * per, g = new THREE.BufferGeometry(), pos = new Float32Array(nv * 3), nor = new Float32Array(nv * 3), uv = new Float32Array(nv * 2), col = new Float32Array(nv * 3), idx = [];
  for (let q = 0; q < vines.length; q++) { const o = q * per; const grid = (b, n, s) => { for (let i = 0; i < n; i++) for (let j = 0; j < s; j++) { const a = b + i * (s + 1) + j; idx.push(a, a + 1, a + s + 2, a, a + s + 2, a + s + 1); } }; grid(o, N, SV); grid(o + VPV, NL, SL); for (let i = 0; i < per; i++) { const liana = i < VPV, k = liana ? 0.95 : 0.8; col.set(liana ? [0.98 * k, 1.0 * k, 0.62 * k] : [k, k * 0.95, k * 0.88], (o + i) * 3); } }
  for (const [k, a, n] of [['position', pos, 3], ['normal', nor, 3], ['uv', uv, 2], ['color', col, 3]]) g.setAttribute(k, new THREE.BufferAttribute(a, n)); g.setIndex(idx); g.boundingSphere = new THREE.Sphere(V(), 1e5); const body = new THREE.Mesh(g, mat); body.castShadow = body.receiveShadow = true; body.frustumCulled = false; group.add(body);
  const leaves = new THREE.InstancedMesh(leafG, leafM, vines.length * LV); leaves.castShadow = true; leaves.frustumCulled = false; group.add(leaves); const C = new THREE.Color(); for (let i = 0; i < vines.length * LV; i++) { const k = i % LV, fl = k >= LV - 5; C.setRGB(...(fl ? [1.05, 0.30 + 0.16 * r(), 0.06] : [1.1 + 0.6 * r(), 1.0 + 0.3 * r(), 0.9])); leaves.setColorAt(i, C); } leafG.setAttribute('aLayer', new THREE.InstancedBufferAttribute(Float32Array.from({ length: vines.length * LV }, (_, i) => (i % LV >= LV - 5 ? ctx.flora.LAYER.PETAL : ctx.flora.LAYER.TARO)), 1));

  // ---- skin
  const T = V(), U3 = V(), W = V(), ref = V(), a = V(), b = V(), c = V(), m4 = new THREE.Matrix4(), q4 = new THREE.Quaternion(), s3 = V(), X = V(), Y = V(), Z = V();
  function tube(pts, n, sides, base, rad, uAt) { ref.set(1, 0, 0); for (let i = 0; i <= n; i++) { T.subVectors(pts[Math.min(n, i + 1)], pts[Math.max(0, i - 1)]).normalize(); U3.copy(ref).addScaledVector(T, -ref.dot(T)); if (U3.lengthSq() < 1e-4) U3.set(0, 0, 1).addScaledVector(T, -T.z); U3.normalize(); W.crossVectors(T, U3); ref.copy(U3); const R = rad(i); for (let j = 0; j <= sides; j++) { const f = j / sides * 6.28318, co = Math.cos(f), si = Math.sin(f), o = base + i * (sides + 1) + j, x = U3.x * co + W.x * si, y = U3.y * co + W.y * si, z = U3.z * co + W.z * si; pos[o * 3] = pts[i].x + x * R; pos[o * 3 + 1] = pts[i].y + y * R; pos[o * 3 + 2] = pts[i].z + z * R; nor[o * 3] = x; nor[o * 3 + 1] = y; nor[o * 3 + 2] = z; uv[o * 2] = uAt(i); uv[o * 2 + 1] = j / sides; } } }
  function skin(v) {
    const o = v.vi2 * per; tube(v.p, N, SV, o, (i) => (i === N ? 0.012 : 0.033 + 0.006 * Math.sin(i * 2.1 + v.vi) + (i === N - 1 ? 0.012 : 0)), (i) => i * v.step * 1.6); tube(v.live, NL, SL, o + VPV, (i) => lerp(v.r0, 0.05, Math.pow(i / NL, 0.8)), (i) => i * 0.7);
    for (let k = 0; k < LV; k++) { const fl = k >= LV - 5, f = fl ? N - 0.25 : (k + 0.4) / (LV - 5) * (N - 2.4) + 0.2, i = Math.min(N - 1, Math.floor(f)), t = f - i, an = k * 2.39996 + v.vi; a.lerpVectors(v.p[i], v.p[i + 1], t); T.subVectors(v.p[i + 1], v.p[i]).normalize(); X.set(Math.cos(an), 0, Math.sin(an)).addScaledVector(T, -T.x * Math.cos(an) - T.z * Math.sin(an)).normalize(); Z.copy(X).addScaledVector(T, fl ? 0.35 : 0.75).normalize(); Y.crossVectors(Z, T).normalize(); X.crossVectors(Y, Z); Y.crossVectors(Z, X); q4.setFromRotationMatrix(m4.makeBasis(X, Y, Z)); const s = fl ? 0.13 : (0.12 + 0.09 * Math.sin(k * 3.7) ** 2); leaves.setMatrixAt(v.vi2 * LV + k, m4.compose(a, q4, s3.set(s, s, s))); }
  }

  // ---- rope: verlet from the limb down; while she hangs on it the upper part is pulled straight
  const wv = { x: 0, z: 0 };
  function rope(v, dt) {
    const h = Math.min(dt, 1 / 30), p = v.p, l = v.l, R = v.ride; env.windAt(v.A.x, v.A.z, wv); const dr = Math.exp(-0.7 * h), t = ctx.time.t; p[0].copy(v.A); l[0].copy(v.A);
    for (let i = 1; i <= N; i++) { const q = p[i], o = l[i], x = q.x, y = q.y, z = q.z, f = 0.11 * i / N; q.x += (x - o.x) * dr + (wv.x * f + 0.1 * Math.sin(t * 1.1 + i + v.vi)) * h * h; q.y += (y - o.y) * dr - 9.81 * h * h; q.z += (z - o.z) * dr + wv.z * f * h * h; o.set(x, y, z);
      if (!R) for (let k = -1; k <= 1; k++) { const dx = q.x - P.pos.x - Math.sin(P.yaw) * k * 0.5, dy = q.y - P.pos.y - 0.55, dz = q.z - P.pos.z - Math.cos(P.yaw) * k * 0.5, d = Math.hypot(dx, dy, dz); if (d < 0.3 && d > 1e-3) { const m = (0.3 - d) / d; q.x += dx * m; q.y += dy * m; q.z += dz * m; } } }
    let k0 = 0; if (R) { const g0 = R.bite; k0 = clamp(Math.round(R.len / v.step), 1, N - 1); const d = v.A.distanceTo(g0); for (let i = 1; i <= k0; i++) { p[i].lerpVectors(v.A, g0, i / k0); const w = Math.sin(i / k0 * Math.PI) * 0.02 * Math.sin(t * 17 + i) * clamp(R.buzz); p[i].x += w; l[i].copy(p[i]); } }
    for (let it = 0; it < 5; it++) for (let i = k0 + 1; i <= N; i++) { const q0 = p[i - 1], q = p[i], dx = q.x - q0.x, dy = q.y - q0.y, dz = q.z - q0.z, d = Math.hypot(dx, dy, dz) || 1e-3, e = (d - v.step) / d, f = i === k0 + 1 ? 1 : 0.5; if (f < 1) { q0.x += dx * e * 0.5; q0.y += dy * e * 0.5; q0.z += dz * e * 0.5; } q.x -= dx * e * f; q.y -= dy * e * f; q.z -= dz * e * f; }
    for (let i = k0 + 2; i <= N; i++) { const q0 = p[i - 2], q1 = p[i - 1], q = p[i]; q.x += (2 * q1.x - q0.x - q.x) * 0.12; q.y += (2 * q1.y - q0.y - q.y) * 0.12; q.z += (2 * q1.z - q0.z - q.z) * 0.12; } // a liana does not fold
  }

  // ---- the swing itself: a weight on a rope of fixed length (3D pendulum), and a cat that trails behind her teeth
  const F = V(), H = V(), Bup = V(), R3 = new THREE.Matrix4(), mouthL = V(0, 0.66, 0.93), tmp = V(), hit = V();
  function grab(v, len, point) {
    const ctl = ctx.controller, vel = ctl.vel; const R = { v, len, g: point.clone(), vel: vel.clone(), bite: point.clone(), yaw: ctl.yaw, up: UP.clone(), t: 0, buzz: 1, hint: 'leap', wide: 1 }; Bup.subVectors(v.A, R.g).normalize(); R.g.copy(v.A).addScaledVector(Bup, -len);
    const sp = R.vel.length(), ra = R.vel.dot(Bup); R.vel.addScaledVector(Bup, -ra); const t = R.vel.length(); if (t > 0.3) R.vel.multiplyScalar(Math.min(12, t + 0.45 * Math.max(0, sp - t)) / t); // most of a downward leap turns into swing
    R.step = (h, input, me) => ride(R, h, me); R.pose = (s) => { s.vy = clamp(R.vel.y * 0.5, -2.2, 2.2); s.speed = 0; s.turn = 0; s.lookPitch = 0; s.airTime = 0.3; }; R.cancel = () => { drop(R); };
    v.ride = R; api.riding = R; R.skip = new Set(); for (let i = 1; i <= N + 1; i++) { tmp.copy(v.A).y -= i * v.step; for (const s of ph.near(tmp.x, tmp.z)) if (s.tag === 'limb' && ph.sdf(s, tmp) < 0.5) R.skip.add(s.ref); } /* a branch that grows right through the vine must not wall her in */ ctl.mount(R, { mode: 'air', dur: 0.17, arc: 0 }); ctx.pose?.grip(0.03); ev.emit('vine', { pos: point.clone(), grab: true }); ev.emit('treeShake', { tree: v.t, dir: V(R.vel.x, 0, R.vel.z).normalize(), strength: 0.3 });
  }
  function drop(R) { R.v.ride = null; R.v.cool = 0.9; if (api.riding === R) api.riding = null; ctx.pose?.grip(0); for (let i = 1; i <= N; i++) { const f = clamp(i * R.v.step / R.len); R.v.l[i].copy(R.v.p[i]).addScaledVector(R.vel, -f / 60); } }
  function ride(R, h, me) {
    const v = R.v, A = v.A; R.t += h; if (R.len < v.len * 0.74) { const d = Math.min(3 * h, v.len * 0.74 - R.len); R.len += d; R.buzz = 1; } /* bitten high up, she slides down to where it swings well */ R.buzz = damp(R.buzz, 0, 2.2, h); Bup.subVectors(A, R.g).normalize();
    // stick: with the swing it adds speed, against it she brakes a little. That is all it takes to pump
    R.vel.y -= S.g * h; if (me.mag > 0.1) { F.copy(me.want).addScaledVector(Bup, -me.want.dot(Bup)); const w = R.vel.x * me.want.x + R.vel.z * me.want.z; R.vel.addScaledVector(F, S.push * me.mag * (w > -0.2 ? 1 : 0.22) * h); }
    R.vel.multiplyScalar(Math.exp(-S.drag * h)); R.vel.addScaledVector(Bup, -R.vel.dot(Bup)); const ang = Math.acos(clamp(Bup.y, -1, 1)); if (ang > S.maxAngle && R.vel.y > 0) R.vel.multiplyScalar(Math.exp(-7 * (ang - S.maxAngle + 0.05) * h * 10));
    R.g.addScaledVector(R.vel, h); Bup.subVectors(A, R.g).normalize(); R.g.copy(A).addScaledVector(Bup, -R.len);
    // trunks, rails and boards push back
    tmp.copy(me.pos).addScaledVector(UP, 0.5); hit.copy(tmp); for (const q of ph.resolveSphere(tmp, 0.3, solid)) { const vn = R.vel.dot(q.n); if (vn < 0) { if (vn < -2.5) ev.emit('impact', { pos: tmp.clone(), strength: -vn, tag: 'panther' }); R.vel.addScaledVector(q.n, -1.25 * vn); } } R.g.add(tmp.sub(hit).multiplyScalar(0.6));
    // body: nose up along the rope, tail trailing, turning slowly toward where she wants to go
    R.up.lerp(Bup, 1 - Math.exp(-5.5 * h)).normalize(); const hv = Math.hypot(R.vel.x, R.vel.z); let want = R.yaw; if (me.mag > 0.25) want = Math.atan2(me.want.x, me.want.z); else if (hv > 3 && Math.cos(Math.atan2(R.vel.x, R.vel.z) - R.yaw) > 0) want = Math.atan2(R.vel.x, R.vel.z); R.yaw = wrapAngle(R.yaw + clamp(wrapAngle(want - R.yaw) * 3, -2.6, 2.6) * h); me.yaw = R.yaw;
    H.set(Math.sin(R.yaw), 0, Math.cos(R.yaw)).addScaledVector(R.up, -(Math.sin(R.yaw) * R.up.x + Math.cos(R.yaw) * R.up.z)).normalize(); const ph0 = 0.98; Z.copy(H).multiplyScalar(Math.cos(ph0)).addScaledVector(R.up, Math.sin(ph0)); Y.copy(R.up).multiplyScalar(Math.cos(ph0)).addScaledVector(H, -Math.sin(ph0)); X.crossVectors(Y, Z); me.q.setFromRotationMatrix(R3.makeBasis(X, Y, Z));
    me.pos.copy(mouthL).applyQuaternion(me.q).negate().add(R.g);
    if (me.jump) { // let go: she keeps her speed, plus a kick of the hind legs
      const ho = Math.hypot(R.vel.x, R.vel.z), dx = ho > 0.8 ? R.vel.x / ho : Math.sin(R.yaw), dz = ho > 0.8 ? R.vel.z / ho : Math.cos(R.yaw), sp = Math.max(S.minOut, ho * S.carry); tmp.set(dx * sp, Math.max(S.kick, R.vel.y * 0.85 + S.kick), dz * sp); const vel = tmp.clone(); drop(R); ctx.controller.dismount({ mode: 'air', yaw: Math.atan2(dx, dz), vel, dur: 0.24, arc: 0 }); ev.emit('vine', { pos: R.g.clone(), grab: false }); ev.emit('jump', { pos: P.pos }); return; }
    // paws reach a floor: she lets go and stands
    if (R.t > 0.35) { const gd = ph.groundAt(me.pos.x, me.pos.z, me.pos.y + 0.35, 0.2, G0); if (gd.y > me.pos.y + 0.02 && gd.n.y > 0.7) { const vel = R.vel.clone(); vel.y = Math.min(0, vel.y); drop(R); me.pos.y = gd.y + 0.02; ctx.controller.dismount({ mode: 'air', yaw: R.yaw, vel, dur: 0.25 }); } }
  }
  const G0 = { y: 0, n: V(), s: null }, solid = (s) => !s.vine && !s.dyn && !api.riding?.skip.has(s.ref);

  // its tree was cut down (laser): the vine goes with it
  ev.on('treeCut', (e) => { if (e.trunk) for (const v of vines) if (v.t === e.ref && !v.gone && v.base0.y > e.pos.y) { if (v.ride) drop(v.ride); v.gone = true; if (v.cap) v.cap.enabled = false; for (const q of [...v.p, ...v.l, ...v.live]) q.y = -900; skin(v); for (const k of ['position', 'normal', 'uv']) g.attributes[k].needsUpdate = true; leaves.instanceMatrix.needsUpdate = true; } });
  const near = { v: null, d: 0, len: 0, p: V() };
  const api = { vines, riding: null, group, near,
    /** Catch the vine `near` points at, right now. */
    take() { if (!near.v) return false; hit.copy(near.p); grab(near.v, near.len, hit); near.v = null; return true; },
    /** Open her jaws: she drops off with the speed she has. */
    letGo() { const R = api.riding; if (!R) return; const vel = R.vel.clone(); drop(R); ctx.controller.dismount({ mode: 'air', yaw: R.yaw, vel, dur: 0.24, arc: 0 }); ev.emit('vine', { pos: R.g.clone(), grab: false }); },
    /** The part of the mesh that is one liana, for an outline (game/glow.js). */
    skin: (v) => (v.hull ||= (() => { const q = new THREE.BufferGeometry(); for (const k of ['position', 'normal']) q.setAttribute(k, g.attributes[k]); q.setIndex(g.index); q.setDrawRange(v.vi2 * (N * SV + NL * SL) * 6, N * SV * 6); q.boundingSphere = g.boundingSphere; return new THREE.Mesh(q); })()),
    update(dt) {
      const ctl = ctx.controller; if (!ctl) return; const inAir = ctl.mode === 'air' && !ctl.riding && !ctx.carry?.held; if (P.mouthPos && api.riding) { a.copy(P.mouthPos); const gq = P.group; if (gq) { b.copy(a).sub(gq.position).applyQuaternion(q4.copy(gq.quaternion).invert()); if (b.lengthSq() < 3) mouthL.lerp(b, 1 - Math.exp(-10 * dt)); } }
      let best = null, bd = 6, bl = 0; for (const v of vines) { if (v.gone) continue;
        v.cool = Math.max(0, v.cool - dt); const t = v.t.curve(v.from, a); v.bend.subVectors(t, v.base0); v.A.copy(v.rest).add(v.bend); for (let i = 0; i <= NL; i++) v.live[i].copy(v.limb[i]).add(v.bend);
        const d = Math.hypot(v.A.x - P.pos.x, v.A.z - P.pos.z); v.d = d; if (v.cap) { v.cap.b.copy(v.A); if (d < 14) ph.moveStatic(v.cap, NO); }
        if (inAir && !v.cool && d < 12) { // the nearest bit of rope to her teeth, now and a moment ahead
          const sy = Math.sin(P.yaw), cy = Math.cos(P.yaw); for (const ah of [0]) { c.set(P.pos.x + sy * 0.8 + ctl.vel.x * ah, P.pos.y + 0.72 + ctl.vel.y * ah, P.pos.z + cy * 0.8 + ctl.vel.z * ah); for (let i = 2; i <= N; i++) { const q = v.p[i], dy = q.y - c.y; if ((i < N || dy < 0) && Math.abs(dy) > v.step * 0.75 && (i > 2 || dy > 0)) continue; const e = Math.hypot(q.x - c.x, dy * 0.6, q.z - c.z); if (e < bd) { bd = e; best = v; bl = clamp(i * v.step, v.len * 0.36, v.len - 0.25); hit.copy(q); } } } } }
      near.v = best; if (best) { near.d = bd; near.len = bl; near.p.copy(hit); }
      if (inAir) { let v = null, vd = 5.5; for (const q of vines) if (!q.gone && !q.cool && q.d < vd) { vd = q.d; v = q; } const sp = Math.hypot(ctl.vel.x, ctl.vel.z); // a leap that is nearly right bends toward the vine
        if (v && sp > 2) { const q = v.p[Math.round(N * 0.7)], e = wrapAngle(Math.atan2(q.x - P.pos.x, q.z - P.pos.z) - Math.atan2(ctl.vel.x, ctl.vel.z)); if (Math.abs(e) < 0.7 && P.pos.y + 0.7 > v.p[N].y - 0.4 && P.pos.y + 0.7 < v.A.y - v.len * 0.3) { const an = Math.atan2(ctl.vel.x, ctl.vel.z) + clamp(e, -3 * dt, 3 * dt), s2 = sp < 5.5 ? Math.min(5.5, sp + 9 * dt) : sp; ctl.vel.x = Math.sin(an) * s2; ctl.vel.z = Math.cos(an) * s2; } } }
      let any = false; for (const v of vines) { if (v.gone) continue; const see = v.d < 60; if (!see && v.done) continue; if (v.ride) { v.ride.bite.copy(P.mouthPos || v.ride.g); if (v.ride.bite.distanceToSquared(v.ride.g) > 0.6) v.ride.bite.copy(v.ride.g); } rope(v, dt); skin(v); v.done = !see; any = true; } if (any) { for (const k of ['position', 'normal', 'uv']) g.attributes[k].needsUpdate = true; leaves.instanceMatrix.needsUpdate = true; }
    } };
  const NO = {}; vines.forEach((v, i) => { v.vi2 = i; v.live = v.limb.map((q) => q.clone()); v.d = 0; for (let k = 0; k < 30; k++) rope(v, 0.03); skin(v); }); ctx.vines = api; return api;
}
