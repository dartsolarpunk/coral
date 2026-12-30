// The whale and the dolphins. They are always somewhere in the water off Coral's side of the island and swim in all three dimensions:
// what she sees from the surface is still there when she dives. Out in the deep the whale keeps her company and dolphins come to play.
// createBigSea(ctx, fx, splash) -> {whale, pod, update(dt), whaleNow(), dolphinsNow()}. Nothing here is ever hurt or hurts her.
import * as THREE from 'three';
import { clamp, lerp, damp, dampAngle, wrapAngle, smoothstep, noise2, rng } from '../core/util.js';
import { Mesher, swarm, place, set4 } from './geo.js';
import { critterMat } from './insects.js';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z), LEN = 13.5, GIRTH = 1.45; // metres
const DEEP = 6; // she needs this much water under her before they come over

function dolphinGeo() { // about 1 unit long
  const m = new Mesher(), c = (k) => (k > 0.25 ? '#4d6478' : k > -0.45 ? '#8fa6b6' : '#eef3f5');
  m.loft([[-0.5, 0.012, 0.016, 0.0], [-0.42, 0.02, 0.032, 0], [-0.28, 0.045, 0.06, 0], [-0.1, 0.078, 0.092, 0.002], [0.08, 0.09, 0.102, 0.004], [0.22, 0.08, 0.09, 0.006], [0.32, 0.062, 0.07, 0.01], [0.385, 0.046, 0.05, 0.012], [0.41, 0.022, 0.024, -0.004], [0.46, 0.017, 0.016, -0.008], [0.5, 0.006, 0.006, -0.009]].map(([z, rx, ry, y]) => ({ z, rx, ry, y, colf: c })), 12);
  m.color('#43586a'); const blade = (a, b, c0, d, t) => { const A = m.v(a[0], a[1], a[2]), B = m.v(b[0], b[1], b[2]), C = m.v(c0[0], c0[1], c0[2]), D = m.v(d[0], d[1], d[2]), E = m.v(a[0] - t[0], a[1] - t[1], a[2] - t[2]), F = m.v(d[0] - t[0], d[1] - t[1], d[2] - t[2]); m.quad(A, B, C, D); m.quad(E, F, C, B); };
  blade([0.008, 0.085, 0.06], [0, 0.19, -0.06], [0, 0.185, -0.085], [0.006, 0.085, -0.08], [0.016, 0, 0]); for (const k of [-1, 1]) { blade([k * 0.065, -0.05, 0.22], [k * 0.19, -0.115, 0.08], [k * 0.185, -0.115, 0.06], [k * 0.07, -0.055, 0.13], [0, 0.016, 0]); blade([0, 0.006, -0.42], [k * 0.13, 0.004, -0.53], [k * 0.12, 0.004, -0.555], [0, 0.004, -0.5], [0, 0.012, 0]); }
  return m.build();
}
/** A humpback, 1 unit long, nose +Z. aW = (reach along a flipper or fluke, side, part: 0 body, 1 flipper, 2 fluke, 0). */
function whaleGeo() {
  const m = new Mesher(), n = 18; m.color('#fff');
  m.loft([[-0.435, 0.008, 0.016, 0.002], [-0.40, 0.013, 0.027, 0.003], [-0.33, 0.024, 0.042, 0.004], [-0.24, 0.044, 0.061, 0.003], [-0.13, 0.071, 0.082, 0], [-0.02, 0.094, 0.098, -0.004], [0.08, 0.107, 0.106, -0.008], [0.17, 0.111, 0.108, -0.013], [0.25, 0.107, 0.101, -0.018], [0.32, 0.096, 0.086, -0.019], [0.385, 0.079, 0.066, -0.017], [0.435, 0.058, 0.046, -0.013], [0.472, 0.036, 0.028, -0.010], [0.495, 0.014, 0.012, -0.008]].map(([z, rx, ry, y]) => ({ z, rx, ry, y })), n);
  // knobs on the snout and along the jaw, each with one hair in real life
  for (const [x, z] of [[0, 0.44], [0, 0.40], [0, 0.355], [0.028, 0.42], [0.036, 0.375], [0.043, 0.33], [-0.028, 0.42], [-0.036, 0.375], [-0.043, 0.33]]) { const t = clamp((0.495 - z) / 0.25), y = -0.013 + 0.082 * Math.pow(t, 0.62) * Math.sqrt(Math.max(0, 1 - (x / 0.085) ** 2)); m.ball(x, y - 0.002, z, 0.006, 0.0055, 0.0065, 6, 4); }
  const slab = (rows, side, part) => { const R = rows.map(([x, y, z0, z1, t], i) => { const w = [i / (rows.length - 1), side, part, 0], e = 0.35; return [m.v(side * x, y + t, lerp(z0, z1, e), w), m.v(side * x, y, z1, w), m.v(side * x, y - t, lerp(z0, z1, e), w), m.v(side * x, y, z0, w)]; }); for (let i = 0; i < R.length - 1; i++) for (let k = 0; k < 4; k++) { const j = (k + 1) % 4, a = R[i], b = R[i + 1]; side > 0 ? m.quad(a[k], b[k], b[j], a[j]) : m.quad(a[j], b[j], b[k], a[k]); } };
  for (const k of [-1, 1]) {
    const F = []; for (let i = 0; i <= 9; i++) { const t = i / 9, knob = (i % 2 ? 0.006 : -0.002) * (1 - t * 0.5); F.push([0.080 + 0.255 * t, -0.052 - 0.045 * t, 0.235 - 0.12 * t * t - 0.05 * t + knob, 0.150 - 0.10 * t * t - 0.03 * t + 0.055 * t * t * t * 0.4, 0.0105 * (1 - t) + 0.0012]); } slab(F, k, 1);
    slab([[0.0, 0.003, -0.395, -0.478, 0.0075], [0.035, 0.003, -0.402, -0.492, 0.0065], [0.08, 0.003, -0.420, -0.506, 0.0045], [0.125, 0.003, -0.450, -0.516, 0.003], [0.160, 0.003, -0.488, -0.525, 0.0015], [0.175, 0.003, -0.520, -0.531, 0.0006]], k, 2);
  }
  { const a = m.v(0.012, 0.070, -0.10), b = m.v(-0.012, 0.070, -0.10), c = m.v(0, 0.108, -0.165), d = m.v(0, 0.099, -0.178), e = m.v(0, 0.056, -0.235); m.tri(a, c, d); m.tri(a, d, e); m.tri(b, d, c); m.tri(b, e, d); m.tri(b, c, a); } return m.build();
}
const WHALE_VS = `float k=clamp(.16-p.z,0.,.75), q=aA.x-(.5-p.z)*2.2; if(aW.z<.5||aW.z>1.5){ p.y+=sin(q)*aA.y*k*k*1.5; n.z+=cos(q)*aA.y*k*1.2*n.y; if(aW.z>1.5) p.y+=cos(q+.5)*aA.y*.16*(-.40-p.z)*4.; }
  else { float w=aW.x; p.y+=(sin(aA.x*.5+.6)*.085+.012)*w*w*(.4+aA.y*3.); p.z+=cos(aA.x*.5)*.03*w-aA.w*w*w*.10; p.x-=aW.y*aA.w*w*w*.07; }
  p.x+=aA.z*p.z*abs(p.z)*.9*step(p.z,0.)+aA.z*p.z*p.z*.35*step(0.,p.z);`;
const WHALE_FS = `{ float x=vBP.x,y=vBP.y,z=vBP.z,pt=vW.z; float m1=sin(z*31.+sin(x*47.)*1.7)*sin(x*39.+z*13.+sin(y*33.)*1.3),m2=sin(z*97.+x*71.)*sin(y*83.-z*41.); vec3 dk=vec3(.034,.045,.056)*(1.+.30*m1+.15*m2),lt=vec3(.62,.65,.64)*(1.+.08*m1); vec3 c=dk;
  if(pt<.5){ float side=y+.040+.012*m1+.05*smoothstep(-.02,-.30,z); c=mix(lt,dk,smoothstep(-.012,.012,side)); float th=smoothstep(-.06,.02,z)*smoothstep(-.012,-.028,y); float a=atan(x,-(y+.012)); float pl=abs(fract(a*7.2)-.5)*2.; c*=mix(1.,.30+.70*smoothstep(.10,.42,pl),th); // throat pleats
    float jaw=y+.022+.030*smoothstep(.44,.26,z)-.018*smoothstep(.30,.24,z); c=mix(c,vec3(.012),smoothstep(.0032,.0012,abs(jaw))*smoothstep(.255,.275,z)); // mouth
    float ey=length(vec2(z-.262,(y+.046)*1.15)); c=mix(c,dk*1.7,smoothstep(.0125,.0095,ey)); c=mix(c,vec3(.004),smoothstep(.0068,.0052,ey)); c+=vec3(.5)*smoothstep(.0022,.0010,length(vec2(z-.2645,y+.0435)));
    vec2 g=vec2(z*62.,(abs(x)+y)*62.),i=floor(g); float h=fract(sin(dot(i,vec2(12.9,78.2)))*43758.5); vec2 o=vec2(h,fract(h*57.3))*.5+.25; float d=length(fract(g)-o); c=mix(c,vec3(.55,.56,.50),step(.80,h)*smoothstep(.24,.15,d)*smoothstep(.20,.42,abs(z))*.8*(1.-.6*smoothstep(.12,.05,d))); // barnacles
 c*=1.+.22*sin(z*23.+x*17.)*sin(y*29.-z*9.); }
  else if(pt<1.5){ float up=smoothstep(-.1,.1,m1*.5+vW.x*1.2-.35); vec3 wh=vec3(.66,.69,.68)*(1.+.10*m1); c=mix(mix(dk,wh,up*.75),wh,gl_FrontFacing?.15:.6); }
  else { c=dk; float edge=smoothstep(.95,.6,vW.x)*smoothstep(.02,.35,vW.x); vec3 wh=vec3(.60,.63,.63); if(vBP.y<.0029) c=mix(dk,wh,edge*smoothstep(-.35,.25,m1+.35)); }
  diffuseColor.rgb=c; }`;

export function createBigSea(ctx, fx, splash) {
  const { layout: L } = ctx, P = ctx.player, C = ctx.camera.position, r = rng(9091), low = ctx.quality.tier === 'low', hub = V(), a = V(), b = V();
  const top = (x, z) => (ctx.reef ? ctx.reef.topAt(x, z) : ctx.physics.groundY(x, z)), wl = (x, z) => { const h = ctx.water?.heightAt?.(x, z); return Number.isFinite(h) ? h : 0; };
  const mW = swarm(whaleGeo(), critterMat(ctx, 'humpback', { rough: 0.38, glow: 0.05, side: THREE.DoubleSide, vs: WHALE_VS, fs: WHALE_FS }), 1);
  const mD = swarm(dolphinGeo(), critterMat(ctx, 'dolph', { rough: 0.2, side: THREE.DoubleSide, vs: 'float k=clamp(.1-p.z,0.,.7); p.y+=sin(aA.x)*aA.y*k*k*1.6; p.x+=aA.z*p.z*p.z*.7;', fs: 'if(length(vBP.yz-vec2(.018,.345))<.008) diffuseColor.rgb=vec3(.01);' }), 5);
  mW.name = 'sea whale'; mD.name = 'sea dolphins'; mW.castShadow = mD.castShadow = !low; ctx.scene.add(mW, mD);
  const deepHere = () => P.mode === 'swim' && top(P.pos.x, P.pos.z) < -DEEP, side = () => Math.atan2(P.pos.z, P.pos.x);

  // ---------------------------------------------------------------- whale
  const W = { p: V(), g: V(), yaw: 0, pitch: 0, roll: 0, rate: 0, sp: 2.4, vy: 0, ph: 0, amp: 0.12, tuck: 0, breath: 8, up: true, blow: 1, seen: false, company: false, dir: 1, awash: false };
  const open = (x, z, d = 13) => { for (let i = 0; i < 6; i++) if (top(x + Math.cos(i * 1.047) * d, z + Math.sin(i * 1.047) * d) > -9) return false; return top(x, z) < -9; }; // clear of rocks all round
  const goal = (w = W) => { for (let i = 0; i < 16; i++) { const an = side() + (r() - 0.5) * 1.3, R = 178 + r() * 52, x = Math.cos(an) * R, z = Math.sin(an) * R; if (!open(x, z, 9) || Math.hypot(x - w.p.x, z - w.p.z) < 30) continue; w.g.set(x, 0, z); return; } w.g.set(Math.cos(side()) * 185, 0, Math.sin(side()) * 185); };
  function putWhale(at = side() + 0.35 * r.sign()) { for (let i = 0; i < 20; i++) { const an = at + (r() - 0.5) * 0.06 * i, R = 185 + r() * 40; W.p.set(Math.cos(an) * R, -4, Math.sin(an) * R); if (open(W.p.x, W.p.z)) break; } goal(); W.yaw = Math.atan2(W.g.x - W.p.x, W.g.z - W.p.z); W.seen = true; W.up = true; W.breath = 3; }
  function whale(dt, T) {
    if (!W.seen) putWhale(); const d = Math.hypot(W.p.x - hub.x, W.p.z - hub.z); if (d > 300 && Math.abs(wrapAngle(Math.atan2(W.p.z, W.p.x) - side())) > 1.5) putWhale();
    const was = W.company; W.company = deepHere() && d < (was ? 190 : 150); if (W.company !== was) goal(); if (Math.hypot(W.g.x - W.p.x, W.g.z - W.p.z) < 14) goal();
    // course: past her in an easy ring when she is out here, else from place to place
    let want; if (W.company) { const out = Math.atan2(W.p.x - hub.x, W.p.z - hub.z), ring = 13.5; if (d > ring * 2.6) want = Math.atan2(hub.x - W.p.x + Math.sin(out + 1.57 * W.dir) * ring, hub.z - W.p.z + Math.cos(out + 1.57 * W.dir) * ring); else { if (Math.abs(wrapAngle(W.yaw - out - 1.57)) > 1.8) W.dir = -1; else if (Math.abs(wrapAngle(W.yaw - out + 1.57)) > 1.8) W.dir = 1; want = out + W.dir * (1.57 + clamp((d - ring) / 12, -0.75, 0.75)); } } else want = Math.atan2(W.g.x - W.p.x, W.g.z - W.p.z);
    // sea rocks and shallows: feel ahead, turn to the open side
    let turn = W.company ? 0.24 : 0.11, block = 0; const deck = Math.min(-5.5, W.p.y - 1.8); for (const k of [6, 13, 21]) { const h = top(W.p.x + Math.sin(W.yaw) * k, W.p.z + Math.cos(W.yaw) * k); if (h > deck) block = Math.max(block, 1.2 - k / 30); } if (block) { let bl = 0, br = 0; for (const k of [7, 14, 22]) { bl += Math.max(deck, top(W.p.x + Math.sin(W.yaw + 0.8) * k, W.p.z + Math.cos(W.yaw + 0.8) * k)); br += Math.max(deck, top(W.p.x + Math.sin(W.yaw - 0.8) * k, W.p.z + Math.cos(W.yaw - 0.8) * k)); } if (Math.abs(bl - br) > 0.3) W.side = bl < br ? 1 : -1; want = W.yaw + (W.side || 1) * 1.2; turn = 0.4; }
    W.rate = damp(W.rate, clamp(wrapAngle(want - W.yaw) * 0.6, -turn, turn), 1.1, dt); W.yaw = wrapAngle(W.yaw + W.rate * dt); W.sp = damp(W.sp, W.company ? (d > 45 ? 4.6 : 2.7) : 2.5, 0.5, dt);
    // depth: a few breaths at the surface, then down. While she is under water beside it, it stays down with her
    const w = wl(W.p.x, W.p.z), withHer = W.company && P.under && d < 60; W.breath -= dt; if (W.breath < 0) { W.up = !W.up; W.breath = W.up ? 24 : withHer ? 45 : W.company ? 16 : 20; W.roll0 = 0; } if (withHer && W.up && W.breath < 18) { W.up = false; W.breath = 45; }
    const bed = Math.max(top(W.p.x, W.p.z), top(W.p.x + Math.sin(W.yaw) * 9, W.p.z + Math.cos(W.yaw) * 9)) + GIRTH + 0.9; let ty; if (W.up) { W.roll0 = (W.roll0 || 0) + dt; const s = Math.sin(W.roll0 * 1.32); ty = w - 1.0 + 1.0 * s; } else ty = withHer ? clamp(hub.y + 0.6, bed, w - 3) : -6.5; ty = Math.max(ty, Math.min(bed, w - 1.6));
    W.vy = damp(W.vy, clamp((ty - W.p.y) * (W.up ? 1.2 : 0.75), -1.15, 1.15), W.up ? 2.2 : 1.3, dt); const hv = Math.sqrt(Math.max(0.3, W.sp * W.sp - W.vy * W.vy)); W.p.x += Math.sin(W.yaw) * hv * dt; W.p.z += Math.cos(W.yaw) * hv * dt; W.p.y += W.vy * dt; { const fl = Math.min(bed, w - 1.8); if (W.p.y < fl) W.p.y = damp(W.p.y, fl, 1.2, dt); } for (const k of [5, 0, -4]) { const x = W.p.x + Math.sin(W.yaw) * k, z = W.p.z + Math.cos(W.yaw) * k, e = 2.6; if (Math.max(top(x + e, z), top(x - e, z), top(x, z + e), top(x, z - e)) < W.p.y - 1.2) continue; const gx = top(x + e, z) - top(x - e, z), gz = top(x, z + e) - top(x, z - e), g = Math.hypot(gx, gz); if (g > 2) { W.p.x -= gx / g * 3.2 * dt; W.p.z -= gz / g * 3.2 * dt; } } W.pitch = damp(W.pitch, Math.atan2(W.vy, hv) * 0.8, 1.2, dt); W.roll = damp(W.roll, clamp(-W.rate * 1.3, -0.35, 0.35), 0.9, dt);
    // never through her: slide aside along the nearest part of its back
    const sx = Math.sin(W.yaw), sz = Math.cos(W.yaw), f = clamp((hub.x - W.p.x) * sx + (hub.z - W.p.z) * sz, -0.42 * LEN, 0.47 * LEN); a.set(W.p.x + sx * f - hub.x, W.p.y + Math.sin(W.pitch) * f - hub.y, W.p.z + sz * f - hub.z); const da = a.length(), min = 0.7 + GIRTH * smoothstep(-0.5, -0.1, f / LEN) * smoothstep(0.55, 0.3, f / LEN) + 0.25; if (da < min && da > 1e-3) W.p.addScaledVector(a, (min - da) / da);
    // blow, and white water where the back comes out
    const back = W.p.y + GIRTH * 0.95 - w; W.blow -= dt; if (W.up && back > 0.45 && W.vy < 0.35 && W.blow < 0) { W.blow = 4.2; W.puff = 0.9; } if ((W.puff = (W.puff || 0) - dt) > 0) { const hx = W.p.x + sx * LEN * 0.27, hz = W.p.z + sz * LEN * 0.27, y = W.p.y + 1.25; for (let i = 0; i < 3; i++) fx.spray(hx + (r() - 0.5) * 0.3, y, hz + (r() - 0.5) * 0.3, sx * 1.5 + (r() - 0.5) * 1.3, 5 + r() * 3.6, sz * 1.5 + (r() - 0.5) * 1.3, 0.7 + r() * 0.8, 1.5 + r(), 0.34); }
    const out = back > 0.1; if (out !== W.awash) { W.awash = out; if (d < 160) for (let i = 0; i < 26; i++) { const k = (r() - 0.45) * LEN * 0.7, q = (r() - 0.5) * 2.4; fx.spray(W.p.x + sx * k + sz * q, w + 0.1, W.p.z + sz * k - sx * q, (r() - 0.5) * 1.4, 0.8 + r() * 1.5, (r() - 0.5) * 1.4, 0.25 + r() * 0.4, 0.6 + r() * 0.5, 0.55); } }
    W.ph += dt * (0.62 + W.sp * 0.26); W.amp = damp(W.amp, 0.10 + 0.05 * smoothstep(2.4, 4.6, W.sp) + (W.vy < -0.5 ? 0.05 : 0), 0.8, dt); W.tuck = damp(W.tuck, smoothstep(2.8, 4.6, W.sp), 0.7, dt);
    if (Math.hypot(W.p.x - C.x, W.p.z - C.z) > 420) return mW.flush(0); place(mW, 0, W.p.x, W.p.y, W.p.z, W.yaw, W.pitch, W.roll, LEN); set4(mW.A, 0, W.ph, W.amp, clamp(-W.rate * 1.6, -0.5, 0.5), W.tuck); mW.flush(1);
  }

  // ---------------------------------------------------------------- dolphins
  const N = low ? 3 : 5, pod = { p: V(), v: V(), an: 0, dir: 1, play: 0, rest: 6, seen: false, d: Array.from({ length: N }, (_, i) => ({ p: V(), v: V(), yaw: 0, pitch: 0, roll: 0, ph: r() * 6, sz: 2.5 + r() * 0.6, seed: r(), air: false, leap: 2 + i * 0.9 + r() * 3, rush: 0, slot: [(i % 2 ? 1 : -1) * (1.6 + i * 0.9), -1.6 - (i % 3) * 0.9, -i * 1.9] })) };
  function putPod(an = side() - 0.3) { pod.an = an; pod.p.set(Math.cos(an) * 158, 0, Math.sin(an) * 158); pod.v.set(0, 0, 0); for (const d of pod.d) { d.p.copy(pod.p).add(a.set((r() - 0.5) * 8, -2.5, (r() - 0.5) * 8)); d.v.set(0, 0, 0); d.air = false; } pod.seen = true; }
  function dolphins(dt, T) {
    if (!pod.seen) putPod(); const storm = ctx.env.storm > 0.5; let off = wrapAngle(pod.an - side()); if (Math.abs(off) > 1.9 && Math.hypot(pod.p.x - C.x, pod.p.z - C.z) > 200) { putPod(side() + 1.1 * Math.sign(off)); off = wrapAngle(pod.an - side()); }
    const dp = Math.hypot(pod.p.x - hub.x, pod.p.z - hub.z); if (pod.play > 0) { pod.play -= dt; if (!deepHere() || pod.play <= 0) { pod.play = 0; pod.rest = 22 + r() * 20; pod.an = Math.atan2(pod.p.z, pod.p.x); } } else { pod.rest -= dt; if (pod.rest < 0 && deepHere() && dp < 95) pod.play = 38 + r() * 25; }
    if (pod.play > 0) { a.copy(hub).sub(pod.p); a.y = 0; const l = a.length(); a.multiplyScalar(Math.min(8.5, l * 1.4) / (l || 1)); pod.v.lerp(a, 1 - Math.exp(-1.5 * dt)); } else { if (Math.abs(off) > 0.75) pod.dir = off > 0 ? -1 : 1; const R = 158 + 9 * noise2(T * 0.05, 3, 2); pod.an += pod.dir * 6.4 / R * dt; a.set(Math.cos(pod.an) * R - pod.p.x, 0, Math.sin(pod.an) * R - pod.p.z); const l = a.length(); a.multiplyScalar(Math.min(8.5, l * 1.2) / (l || 1)); pod.v.lerp(a, 1 - Math.exp(-1.5 * dt)); } pod.p.addScaledVector(pod.v, dt); pod.p.y = 0;
    const hd = Math.atan2(pod.v.x, pod.v.z), ch = Math.cos(hd), sh = Math.sin(hd); let n = 0;
    for (let i = 0; i < pod.d.length; i++) { const d = pod.d[i], w = wl(d.p.x, d.p.z);
      if (d.air) { d.v.y -= 9.8 * dt; d.p.addScaledVector(d.v, dt); if (d.v.y < 0 && d.p.y < w - 0.1) { d.air = false; d.leap = (pod.play > 0 ? 7 : 3.2) + r() * 5; splash(d.p, 1.6, 20, 0.2); d.v.y = Math.max(d.v.y, -4.5); } }
      else {
        const h = top(d.p.x, d.p.z), lo = Math.min(h + 0.9, w - 0.7); let tx, ty, tz, vx = pod.v.x, vz = pod.v.z;
        if (pod.play > 0 && dp < 22) { const wv = (i % 2 ? 1 : -1) * 0.62, an = T * wv + i * 1.9, R = 5.2 + 1.8 * Math.sin(T * 0.31 + i * 2) + i * 0.35; tx = hub.x + Math.cos(an) * R; tz = hub.z + Math.sin(an) * R; ty = hub.y + 1.5 * Math.sin(T * 0.5 + i * 1.7); vx += -Math.sin(an) * R * wv; vz += Math.cos(an) * R * wv; } else { const s = d.slot, q = s[0] + noise2(T * 0.3, i * 7, 5) * 1.5, f = s[2] + noise2(T * 0.25, i * 9, 6) * 2; tx = pod.p.x + ch * q + sh * f; tz = pod.p.z - sh * q + ch * f; ty = s[1] - 0.5 + 0.9 * Math.sin(T * 0.7 + i * 1.3); }
        ty = Math.min(Math.max(ty, lo), w - 0.75); d.leap -= dt; if (d.leap < 0 && !storm && !d.rush) { d.rush = h < w - 3.5 ? 1 : 0; if (!d.rush) d.leap = 3; } if (d.rush === 1) { ty = Math.max(lo, w - 3); if (d.p.y < w - 2.2 || (d.leap < -2.5)) d.rush = 2; }
        b.set((tx - d.p.x) * 1.1 + vx, (ty - d.p.y) * 1.5, (tz - d.p.z) * 1.1 + vz); if (d.rush === 2) { b.y = 7.6; const l = Math.hypot(d.v.x, d.v.z), k = Math.max(l, 5) / (l || 1); b.x = d.v.x * k; b.z = d.v.z * k; } const l = b.length(), mx = d.rush === 2 ? 11 : 9.5; if (l > mx) b.multiplyScalar(mx / l);
        if (h > d.p.y - 1.3 && h > -2.2) { const e = 2.5, gx = top(d.p.x + e, d.p.z) - top(d.p.x - e, d.p.z), gz = top(d.p.x, d.p.z + e) - top(d.p.x, d.p.z - e), g = Math.hypot(gx, gz) || 1; b.x -= (gx / g) * 6; b.z -= (gz / g) * 6; }
        d.v.lerp(b, 1 - Math.exp(-(d.rush === 2 ? 5 : 2.3) * dt)); d.p.addScaledVector(d.v, dt); if (d.p.y < Math.min(lo, w - 0.7)) { d.p.y = damp(d.p.y, lo, 6, dt); d.v.y = Math.max(0, d.v.y); } if (d.rush === 2 && d.p.y > w - 0.1 && d.v.y > 3) { d.air = true; d.rush = 0; d.v.y = Math.min(d.v.y, 6.8); splash(d.p, 1.2, 14, 0.14); } else if (d.rush !== 2 && d.p.y > w - 0.45) { d.p.y = damp(d.p.y, w - 0.45, 5, dt); }
        a.copy(d.p).sub(hub); const s = a.length(); if (s < 1.35 && s > 1e-3) d.p.addScaledVector(a, (1.35 - s) / s);
      }
      const hv = Math.hypot(d.v.x, d.v.z), yw = hv > 0.4 ? Math.atan2(d.v.x, d.v.z) : d.yaw, dy = wrapAngle(yw - d.yaw); d.yaw = dampAngle(d.yaw, yw, 5, dt); d.pitch = damp(d.pitch, clamp(Math.atan2(d.v.y, hv + 0.8), -1.15, 1.15), d.air ? 7 : 5, dt); d.roll = damp(d.roll, clamp(-dy * 1.6, -0.8, 0.8), 3, dt); d.ph += dt * (4 + hv * 1.15 + (d.rush === 2 ? 9 : 0)); if (Math.hypot(d.p.x - C.x, d.p.z - C.z) > 300) continue;
      place(mD, n, d.p.x, d.p.y, d.p.z, d.yaw, d.pitch, d.roll, d.sz); set4(mD.A, n, d.ph, d.air ? 0.06 : 0.13 + Math.min(0.08, hv * 0.01), clamp(dy, -0.6, 0.6), 0); n++; }
    mD.flush(n);
  }
  return { whale: W, pod, dolphinsNow() { putPod(); }, whaleNow() { putWhale(); }, update(dt) { const T = ctx.time.t; hub.set(P.pos.x, P.pos.y + 0.45, P.pos.z); whale(dt, T); dolphins(dt, T); } };
}
