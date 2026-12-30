// Catching hold with her jaws in mid air. createJaws(ctx, {trees}) after the vines -> {update(dt, input), knobs, near, riding, tap()}
// While she is in the air with an empty mouth and a vine or a knob comes into reach, ctx.jaws.near is set and the Pick up button reads Grab.
// A press a moment early counts, and so does keeping the button down: she stretches for it, the leap bends a little toward it, and her teeth close.
// Knobs are stubs of broken branches on climbing trees and small stones that stick out of boulders and sea stacks. Hanging from one she can
// leap on (Jump, stick for the direction), pull up on to the wood or the rock (stick toward it) or open her jaws (the button again).
import * as THREE from 'three';
import { clamp, lerp, rng, noise3, smoothstep, wrapAngle } from '../core/util.js';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z), UP = V(0, 1, 0);
export const JAWS = { see: 5.6, miss: 2.7, catch: 1.3, early: 0.8, bend: 34, up: 7.7, out: 6.2, hold: 0.2, first: 2.25, step: 2.05 };

// ---------------------------------------------------------------- the two shapes: base at the origin, pointing along +z, tip at z = 1
function stubGeo() { // a branch that broke off: bark, a swollen foot, a splintered end
  const n = 11, m = 8, p = [], c = [], ix = []; for (let i = 0; i <= m; i++) for (let j = 0; j <= n; j++) { const t = i / m, a = j / n * 6.283, w = lerp(0.34, 0.15, Math.pow(t, 0.45)) * (1 + 0.1 * Math.sin(a * 3 + 1) * (1 - t)) + 0.05 * noise3(Math.cos(a) * 1.6, Math.sin(a) * 1.6, t * 5, 3), end = i === m, jag = end ? 0.13 * noise3(Math.cos(a) * 3, Math.sin(a) * 3, 1, 8) : 0, b = 0.1 * t * t; p.push(Math.cos(a) * w, Math.sin(a) * w - 0.1 * t + b, -0.18 + 1.16 * t + jag); const g = 0.75 + 0.5 * noise3(Math.cos(a) * 4, Math.sin(a) * 4, t * 3, 5), k = smoothstep(0.86, 1, t); c.push(lerp(0.2 * g, 0.62, k), lerp(0.145 * g, 0.44, k), lerp(0.095 * g, 0.24, k)); if (i < m && j < n) { const q = i * (n + 1) + j; ix.push(q, q + 1, q + n + 2, q, q + n + 2, q + n + 1); } }
  const e = p.length / 3; p.push(0, 0, 0.86); c.push(0.5, 0.34, 0.18); for (let j = 0; j < n; j++) ix.push(m * (n + 1) + j, m * (n + 1) + j + 1, e); return geo(p, c, ix); }
function nubGeo() { // a worn horn of rock
  const n = 12, m = 9, p = [], c = [], ix = []; for (let i = 0; i <= m; i++) for (let j = 0; j <= n; j++) { const t = i / m, a = j / n * 6.283, x = Math.cos(a), y = Math.sin(a), w = i === m ? 0 : lerp(0.46, 0.2, Math.pow(t, 0.6)) * Math.sqrt(1 - Math.pow(t, 6)) * (1 + 0.24 * noise3(x * 1.3, y * 1.3, t * 2, 11) + 0.08 * noise3(x * 4, y * 4, t * 6, 12)); p.push(x * w, y * w * 0.85 + 0.12 * t * t, -0.2 + 1.2 * t); const g = 0.3 + 0.12 * noise3(x * 2, y * 2, t * 4, 13) + 0.08 * t; c.push(g, g * 0.97, g * 0.9); if (i < m && j < n) { const q = i * (n + 1) + j; ix.push(q, q + 1, q + n + 2, q, q + n + 2, q + n + 1); } } return geo(p, c, ix); }
function geo(p, c, ix) { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(c, 3)); g.setIndex(ix); g.computeVertexNormals(); return g; }

export async function createJaws(ctx, { trees = [] } = {}) {
  const { physics: ph, player: P, events: ev, layout: L } = ctx, J = JAWS, R0 = rng(909), knobs = [], a = V(), b = V(), c = V(), d = V(), M = new THREE.Matrix4(), S = V(), Q = new THREE.Quaternion(), X = V(), Y = V(), Z = V(), g0 = { y: 0, n: V(), s: null };
  // ---------------------------------------------------------------- where they sit
  const lowest = (x, z) => Math.max(ph.groundY(x, z), L.waterLevel(x, z));
  /** p = foot on the surface, n = out of it (level), len = metres it sticks out. */
  const add = (kind, p, n, len, more = {}) => { if (knobs.some((k) => k.p.distanceTo(p) < 1.4)) return null; const k = { kind, p: p.clone(), n: n.clone().setY(0).normalize(), len, tip: V(), cool: 0, roll: R0() * 6.28, w: R0.range(0.9, 1.15), i: 0, id: knobs.length, ...more }; k.dir = k.n.clone().setY(R0.range(0.28, 0.5)).normalize(); k.foot = k.p.clone(); set(k); knobs.push(k); return k; };
  const set = (k) => k.tip.copy(k.p).addScaledVector(k.dir, k.len * 0.8);
  // rock: feel for the surface from outside, one row above the other so that a leap from one reaches the next
  const wall = (x, z, r, top, ang, y0) => { a.set(x + Math.cos(ang) * r, y0, z + Math.sin(ang) * r); if (y0 < lowest(a.x, a.z) + 0.8) return null; b.set(-Math.cos(ang), 0, -Math.sin(ang)); const h = ph.raycast(a, b, r, 0.02, (s) => s.tag === 'rock'); if (!h?.s?.climbable) return null; const n = ph.sdfNormal(h.s, h.point, V()); b.copy(h.point).addScaledVector(n, 0.95); if (ph.near(b.x, b.z).some((s) => s !== h.s && !s.dyn && ph.sdf(s, b) < 0.4)) return null; return n.y > 0.62 || n.y < -0.4 ? null : { p: h.point.clone(), n, s: h.s }; };
  const rows = (x, z, r, top, ang, n, len) => { let y = lowest(x + Math.cos(ang) * (r - 0.3), z + Math.sin(ang) * (r - 0.3)); if (y < -50) return; y += J.first; for (let k = 0; k < n && y < top - 0.35; k++) { const h = wall(x, z, r, top, ang + (k % 2 ? 0.55 : -0.55) / Math.max(1.6, r), y); if (h) add('rock', h.p, h.n, len, { s: h.s }); y += J.step; } };
  for (const q of L.BOULDERS) { const top = L.height(q.x, q.z) - q.ry * q.sink + q.ry, m = Math.max(q.rx, q.rz); if (q.ry < 2) continue; for (const e of q.ry > 3 ? [0.6, 2.7, 4.8] : [R0() * 6.28]) rows(q.x, q.z, m + 1.6, top, e + R0() * 0.7, 2, 0.24); }
  for (const [x, z, r, h] of L.SEA_STACKS || []) for (const e of [Math.atan2(-z, -x), Math.atan2(-z, -x) + 1.5]) rows(x, z, r * 1.6 + 2, h, e + R0.range(-0.2, 0.2), 9, 0.28);
  // the bark as it is drawn, not the round collider under it: ridges and root flares stand out from that
  const barkM = [...new Set((ctx.touch?.items || []).filter((i) => i.tag === 'tree').map((i) => i.mesh))], ray = new THREE.Raycaster(); const bark = (p, n, r) => { if (!barkM.length) return r; ray.set(a.copy(p).addScaledVector(n, r + 2.2), b.copy(n).negate()); ray.far = r * 0.6 + 2.2; const h = ray.intersectObjects(barkM, false)[0]; return h ? r + 2.2 - h.distance - 0.02 : null; };
  // trees: stubs up the trunk that face the open side, one under each big limb. They ride along when the tree sways
  for (const t of trees) { if (!t?.curve || t.kind === 'palm') continue; const H = t.h, n = t.kind === 'broad' ? 2 : 4, a0 = R0() * 6.28; for (let k = 0; k < n; k++) { const y = J.first + 0.15 + k * J.step * 1.02, f = y / H; if (f > (t.topH ?? 0.8) - 0.1) break; t.curve(f, c); const an = a0 + k * 0.62, r = (t.radiusAt?.(f) ?? t.r) * 0.94; d.set(Math.cos(an), 0, Math.sin(an)); if (ph.near(c.x + d.x * (r + 0.6), c.z + d.z * (r + 0.6)).some((s) => s.ref !== t && !s.dyn && ph.sdf(s, a.copy(c).addScaledVector(d, r + 0.6)) < 0.35)) continue; const R = bark(c, d, r); if (R) add('wood', a.copy(c).addScaledVector(d, R), d, 0.3 + 0.05 * R0(), { t, f, r: R, low: (() => { const y1 = Math.max(0.02, (y - 0.85) / H), e = V(); t.curve(y1, e); const q = bark(e, d, t.radiusAt?.(y1) ?? t.r); return q ? e.addScaledVector(d, q).sub(c).addScaledVector(d, -R) : V(0, -0.85, 0); })() }); }
    for (const q of t.perches || []) { if (!q.limb || !q.dir) continue; d.copy(q.dir); a.copy(q.pos).addScaledVector(d, clamp(q.len * 0.45, 0.5, 1.8)); b.set(-d.z, 0, d.x).multiplyScalar(R0() < 0.5 ? 1 : -1); { let l = null, e = 1.2, u = 0; for (const m of t.limbs || []) { const w = m.near(a), g = m.curve(w, c).distanceTo(a); if (g < e) { e = g; l = m; u = w; } } if (l) { const r = l.radiusAt(u); l.curve(u, a); l.dirAt(u, c); b.addScaledVector(c, -b.dot(c)).setY(0).normalize(); a.addScaledVector(b, r * 0.72).y -= r * 0.42; } else a.y -= (q.r || 0.15) * 1.6; } /* out of the flank of the real limb */ const gone = L.fortClear?.(a.x, a.y, a.z, 1); if (gone) continue; add('wood', a, b, 0.32, { t, q, off: a.clone().sub(q.pos), limb: true }); } }
  const kinds = { wood: stubGeo(), rock: nubGeo() }, mesh = {}; for (const k in kinds) { const l = knobs.filter((q) => q.kind === k), m = (mesh[k] = new THREE.InstancedMesh(kinds[k], ctx.weatherize(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88 })), Math.max(1, l.length))); m.count = l.length; m.name = 'knobs-' + k; m.castShadow = m.receiveShadow = true; m.frustumCulled = false; l.forEach((q, i) => { q.i = i; q.m = m; q.skin = () => ({ mesh: m, id: i }); }); ctx.scene.add(m); }
  function lay(k) { if (k.i < 0) return; Z.copy(k.dir); X.crossVectors(UP, Z).normalize(); Y.crossVectors(Z, X); M.makeBasis(X, Y, Z); Q.setFromRotationMatrix(M); const w = (k.kind === 'wood' ? 0.2 : 0.24) * k.w; k.m.setMatrixAt(k.i, M.compose(k.p, Q, S.set(w, w, k.len))); k.m.instanceMatrix.needsUpdate = true; }
  // only those within sight are drawn: small things, gone at 55 m
  const from = V(1e9); function sight() { if (from.distanceToSquared(P.pos) < 16) return; from.copy(P.pos); for (const k in mesh) mesh[k].count = 0; for (const k of knobs) { if (k.p.distanceToSquared(P.pos) > 3025) { k.i = -1; continue; } k.i = k.m.count++; lay(k); } }

  // ---------------------------------------------------------------- hanging by the teeth: a short, damped swing under the tip, belly to the wall
  const Bup = V(), mouthL = V(0, 0.66, 0.93), H = V(), solid = (s) => !s.dyn && s.tag !== 'limb'; let riding = null;
  function bite(k, dur) {
    const ctl = ctx.controller, v = ctl.vel, R = { k, t: 0, x: 0, z: 0, vx: clamp(v.x * 0.36, -2.6, 2.6), vz: clamp(v.z * 0.36, -2.6, 2.6), yaw: ctl.yaw, pull: 0, hint: 'leap', wide: 0.6 }; riding = R; k.shake = 1;
    R.step = (h, input, me) => hang(R, h, me); R.sz = R.sy = 0; R.pose = (s) => { s.mode = 'climb'; s.climbV = clamp(Math.hypot(R.vx, R.vz) - 0.6, 0, 1.6); s.climbSide = 0; s.trunkR = 0.12; s.speed = 0; s.turn = 0; s.lookPitch = 0; }; R.cancel = () => off(R); if (!k.limb) { R.pose = (s) => { s.mode = 'climb'; s.climbV = clamp(R.vy * 0.5, -1.5, 1.5); s.climbSide = 0; s.trunkR = k.r || 2.5; s.speed = 0; s.turn = 0; s.lookPitch = 0; }; R.y = clamp(v.y * 0.03, -0.18, 0.12) - 0.05; R.vy = clamp(v.y * 0.3, -2, 1); }
    ctl.mount(R, { mode: 'climb', dur: k.limb ? dur : dur + 0.08, arc: 0 }); ctx.pose?.hold(() => k.tip); ctx.pose?.grip(0.03); ev.emit('jaws', { kind: k.kind, pos: k.tip.clone(), grab: true }); if (k.t?.push) k.t.push(-k.n.x, -k.n.z, 0.35); dust(k.tip, k.kind === 'rock' ? 5 : 3);
  }
  const off = (R) => { R.k.cool = 0.7; if (riding === R) riding = null; ctx.pose?.hold(null); ctx.pose?.grip(0); };
  const dust = (p, n) => { const W = ctx.weather?.particles; if (W) for (let i = 0; i < n; i++) W.spawn(W.KIND.PUFF, p.x, p.y, p.z, (R0() - 0.5) * 0.8, -0.2 - R0() * 0.4, (R0() - 0.5) * 0.8, 0.6, 0.03, 0.14, 0.5, 0.42, 0.32, 0.35); };
  /** On a wall: teeth on the knob, all four paws against the bark or the stone, a little give up and down while her weight settles. */
  function flat(R, h, me) {
    const k = R.k; R.vy += (-R.y * 90 - R.vy * 9) * h; R.y += R.vy * h; me.yaw = R.yaw = Math.atan2(-k.n.x, -k.n.z); let nx = k.n.x, ny = 0, nz = k.n.z; if (k.s) { a.copy(k.p).y -= 0.55; const s = clamp(ph.sdf(k.s, a), -0.5, 0.5); a.addScaledVector(k.n, -s); ph.sdfNormal(k.s, a, d); if (Number.isFinite(d.x)) { nx = d.x; ny = clamp(d.y, -0.5, 0.5); nz = d.z; } R.base ||= a.clone().addScaledVector(k.n, 0.03); }
    if (k.low) { Z.copy(k.low).normalize().negate(); ny = -(Z.x * nx + Z.z * nz) / Math.max(0.3, Z.y); } Y.set(nx, ny, nz).normalize(); Z.copy(UP).addScaledVector(Y, -Y.y).normalize(); X.crossVectors(Y, Z); me.q.setFromRotationMatrix(M.makeBasis(X, Y, Z)); if (R.base) me.pos.copy(R.base).addScaledVector(Z, -0.35 + R.y); else me.pos.copy(k.p).addScaledVector(k.n, 0.03).addScaledVector(Z, -0.9 + R.y);
    if (R.t > 0.2 && ctx.pose) { ctx.pose.mouth(b); a.subVectors(k.tip, b); R.sz = clamp(R.sz + clamp(a.dot(Z), -0.2, 0.2) * h * 7, -0.35, 0.35); R.sy = clamp(R.sy + clamp(a.dot(Y), -0.2, 0.2) * h * 5, -0.1, 0.2); } me.pos.addScaledVector(Z, R.sz).addScaledVector(Y, R.sy); // slide until the knob is between her teeth
  }
  function hang(R, h, me) {
    const k = R.k; R.t += h; if (R.top) { // up on the branch, standing along it. She stays there until the stick lets go, or it would carry her off the far side
      me.pos.copy(R.top); me.yaw = R.yaw; me.q.setFromAxisAngle(UP, R.yaw); if (R.t > 0.65 && (me.mag < 0.25 || R.t > 1.5 || me.jump)) { off(R); ctx.controller.dismount({ mode: 'ground', yaw: R.yaw, dur: 0.15, arc: 0 }); } return; }
    if (!k.limb) flat(R, h, me); else { const g = 15; R.vx += (-R.x * g - R.vx * 2.6) * h; R.vz += (-R.z * g - R.vz * 2.6) * h; if (me.mag > 0.15) { const w = 5 * me.mag * h; R.vx += me.want.x * w; R.vz += me.want.z * w; }
    R.x = clamp(R.x + R.vx * h, -0.7, 0.7); R.z = clamp(R.z + R.vz * h, -0.7, 0.7); Bup.set(-R.x, 1, -R.z).normalize();
    // she turns to face the wood or the rock
    R.yaw = wrapAngle(R.yaw + clamp(wrapAngle(Math.atan2(-k.n.x, -k.n.z) - R.yaw) * 7, -7, 7) * h); me.yaw = R.yaw;
    H.set(Math.sin(R.yaw), 0, Math.cos(R.yaw)).addScaledVector(Bup, -(Math.sin(R.yaw) * Bup.x + Math.cos(R.yaw) * Bup.z)).normalize(); const e = 1.42; Z.copy(H).multiplyScalar(Math.cos(e)).addScaledVector(Bup, Math.sin(e)); Y.copy(Bup).multiplyScalar(Math.cos(e)).addScaledVector(H, -Math.sin(e)); X.crossVectors(Y, Z); me.q.setFromRotationMatrix(M.makeBasis(X, Y, Z)); me.pos.copy(mouthL).applyQuaternion(me.q).negate().add(k.tip);
    // chest and hips stay out of the wall: what pushes them back swings her out
    for (const s of [0.28, -0.4]) { a.set(0, 0.5, s).applyQuaternion(me.q).add(me.pos); b.copy(a); ph.resolveSphere(a, 0.24, solid); a.sub(b); if (a.lengthSq() > 1e-6) { const f = s < 0 ? 1.5 : 0.8; R.x += a.x * f; R.z += a.z * f; const q = R.vx * a.x + R.vz * a.z; if (q < 0) { const l = a.x * a.x + a.z * a.z + 1e-6; R.vx -= q * a.x / l; R.vz -= q * a.z / l; } } }
    }
    const to = me.mag > 0.3 ? -(me.want.x * k.n.x + me.want.z * k.n.z) : 0; if (me.jump) { // on she goes: up along the wall, or where the stick points
      const side = me.mag > 0.3 && to < 0.6, x = side ? me.want.x : -k.n.x * 0.12, z = side ? me.want.z : -k.n.z * 0.12, vel = V(x * J.out, side ? J.up * 0.92 : J.up, z * J.out); if (side && to > -0.5) { vel.x += k.n.x * 1.2; vel.z += k.n.z * 1.2; } off(R); ctx.controller.dismount({ mode: 'air', yaw: side ? Math.atan2(me.want.x, me.want.z) : R.yaw, vel, dur: 0.2, arc: 0 }); ev.emit('jump', { pos: P.pos }); ev.emit('jaws', { kind: k.kind, pos: k.tip.clone(), grab: false }); return; }
    R.pull = to > 0.6 && R.t > 0.45 ? R.pull + h : 0; if (R.pull > 0.28) { off(R); if (k.limb) { a.copy(k.p).addScaledVector(k.n, -0.12); const y = ph.groundAt(a.x, a.z, k.p.y + 0.9, 0.2, g0).y; if (y > k.p.y - 0.1) { R.top = V(a.x, y, a.z); R.yaw = Math.atan2(k.q.dir.x, k.q.dir.z); R.t = 0; R.hint = null; R.pose = null; riding = R; ctx.pose?.hold(null); ctx.pose?.grip(0); ctx.controller.remount('ground', 0.6, 0.4); return; } } ctx.controller.dismount({ mode: 'air', yaw: Math.atan2(-k.n.x, -k.n.z), vel: V(-k.n.x * 2.4, 5.2, -k.n.z * 2.4), dur: 0.22, arc: 0 }); return; }
    if (k.limb && R.t > 0.3) { const y = ph.groundAt(me.pos.x, me.pos.z, me.pos.y + 0.3, 0.2, g0).y; if (y > me.pos.y + 0.04) { off(R); me.pos.y = y + 0.02; ctx.controller.dismount({ mode: 'air', yaw: R.yaw, dur: 0.25 }); } }
  }

  // ---------------------------------------------------------------- the button
  let want = 0, near = null, keep = 0, stretch = false; const mouth = V(), tgt = V(), glow = [];
  const api = { knobs, mesh, glow, get near() { return near; }, get riding() { return (riding?.top ? null : riding) || ctx.vines?.riding || null; }, /** She goes for something with her teeth right now: claws keep out of it (grip.js, controller.js). */ get wanting() { return want > 0 && !!near; },
    /** The Pick up button was pressed. True = it was meant for her jaws. */
    tap() {
      if (riding?.top) return true; if (riding) { const R = riding; off(R); ctx.controller.dismount({ mode: 'air', yaw: R.yaw, vel: V(R.k.n.x * 0.8 + R.vx * 0.5, 0.2, R.k.n.z * 0.8 + R.vz * 0.5), dur: 0.24, arc: 0 }); ev.emit('jaws', { kind: R.k.kind, pos: R.k.tip.clone(), grab: false }); return true; }
      if (ctx.vines?.riding) { ctx.vines.letGo(); return true; } if (P.mode !== 'air' || ctx.carry?.held || ctx.controller.riding) return false; want = J.early; stretch = false; return !!near || !ctx.carry?.target;
    },
    update(dt, input) {
      const ctl = ctx.controller; if (!ctl) return; sight(); glow.length = 0; want -= dt; const free = ctl.mode === 'air' && !ctl.riding && !ctx.carry?.held; if (input?.grab && free) want = Math.max(want, 0.12); if (!free) want = Math.min(want, 0);
      if (P.mouthPos && riding && P.group && riding.t > 0.25) { a.copy(P.mouthPos).sub(P.group.position).applyQuaternion(Q.copy(P.group.quaternion).invert()); if (a.lengthSq() < 3) mouthL.lerp(a, 1 - Math.exp(-10 * dt)); }
      const fx = Math.sin(P.yaw), fz = Math.cos(P.yaw), v = ctl.vel; mouth.set(P.pos.x + fx * 0.8, P.pos.y + 0.72, P.pos.z + fz * 0.8); let best = null, bs = 1e9;
      /** How well a leap leads to q: 0 = straight into her mouth. Null when it does not. */
      const rate = (q) => { d.subVectors(q, mouth); const D = d.length(); if (D > J.see) return null; const vv = v.x * v.x + v.z * v.z + 0.5, T = clamp((d.x * v.x + d.z * v.z) / vv, 0, 0.75), mx = d.x - v.x * T, mz = d.z - v.z * T, y0 = v.y * T - 11 * T * T, my = Math.abs(d.y) < Math.abs(d.y - y0) ? d.y : d.y - y0, m = Math.hypot(mx, my, mz); return m > J.miss && D > 1.5 ? null : m + D * 0.35; };
      for (const k of knobs) { k.cool = Math.max(0, k.cool - dt); const e = Math.hypot(k.p.x - P.pos.x, k.p.z - P.pos.z); if (e > 26 && k.far) continue; k.far = e > 26;
        if (k.t && e < 26) { if (k.limb) k.p.copy(k.q.pos).add(k.off); else { k.t.curve(k.f, k.p); k.p.addScaledVector(k.n, k.r); } set(k); lay(k); }
        if (e > 9) continue; const D = k.tip.distanceTo(mouth); if (!ctx.carry?.held && !api.riding && D < 7) glow.push({ key: k, object: null, skin: k.skin, k: (free ? 0.75 : 0.3) * smoothstep(7, 2.6, D) }); if (!free || k.cool) continue; const s = rate(k.tip); if (s !== null && s < bs) { bs = s; best = { knob: k, p: k.tip }; } }
      const N = ctx.vines?.near; if (free && N?.v) { const s = rate(N.p); if (s !== null && s < bs) { bs = s; best = { vine: N.v, p: N.p }; } }
      if (best) { near = best; keep = 0.22; } else if ((keep -= dt) < 0 || !free) near = null;
      if (near) { const key = near.knob || near.vine, G = glow.find((q) => q.key === key); if (G) G.k = 1; else if (near.vine) glow.push({ key, object: ctx.vines.skin(near.vine), k: 1 }); }
      if (!best || want <= 0) return; tgt.copy(best.p); if (!stretch) { stretch = true; ctx.pose?.reach(() => (near ? near.p : null), { sec: 0.6, at: 0.6, open: 0.7 }); }
      d.subVectors(tgt, mouth); const D = d.length();
      if (D < J.catch) { want = 0; near = null; ctx.pose?.clear(); if (best.vine) ctx.vines.take(); else bite(best.knob, 0.1 + D * 0.09); return; }
      const T = clamp(D / Math.max(6, Math.hypot(v.x, v.y, v.z)), 0.1, 0.55); a.set(d.x / T, d.y / T + (v.y > 0 ? 9.5 : 13.5) * T, d.z / T).sub(v); const l = a.length(), m = J.bend * dt; if (l > 1e-3) v.addScaledVector(a, Math.min(1, m / l)); // the leap bends toward it
    } };
  ctx.jaws = api; return api;
}
