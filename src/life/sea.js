// Crabs, fish shoals, jumping fish, dolphins and a far whale.
import * as THREE from 'three';
import { clamp, lerp, damp, dampAngle, wrapAngle, smoothstep, noise2, rng } from '../core/util.js';
import { Mesher, swarm, place, set4 } from './geo.js';
import { critterMat } from './insects.js';

function crabGeo() { // faces +Z, walks along X. aW = (step phase, lift weight, side, 0). 1 unit = carapace width
  const m = new Mesher(); const top = (c) => (c > 0.2 ? '#ffffff' : c > -0.3 ? '#e8d8c8' : '#fff3e2');
  m.weight(0, 0, 0, 0); m.loft([[-0.33, 0.10, 0.03, 0], [-0.29, 0.27, 0.085, 0.01], [-0.17, 0.42, 0.125, 0.02], [0.0, 0.5, 0.14, 0.025], [0.13, 0.49, 0.125, 0.02], [0.23, 0.38, 0.09, 0.015], [0.28, 0.2, 0.045, 0.01]].map(([z, rx, ry, y]) => ({ z, rx, ry, y: y + 0.2, colf: top })), 10);
  for (const k of [-1, 1]) { for (let j = 0; j < 4; j++) { const a = -0.95 + j * 0.45, dx = Math.cos(a), dz = Math.sin(a), ph = (j % 2) * 3.14 + (k > 0 ? 0 : 1.57), L = 0.46 - Math.abs(j - 1.2) * 0.05, h = [k * 0.38, 0.19, dz * 0.24], e = [k * (0.42 + dx * L * 0.75), 0.34, dz * (0.3 + L * 0.8)], f = [k * (0.42 + dx * L * 1.55), 0.0, dz * (0.36 + L * 1.5)]; m.color('#f2b088'); m.limb(h, e, 0.05, 0.042, 4, [ph, 0, k, 0], [ph, 0.55, k, 0]); m.color('#fbe0c4'); m.limb(e, f, 0.04, 0.008, 4, [ph, 0.55, k, 0], [ph, 1, k, 0]); }
    // claws: arm, palm, two fingers (weight.w = -1 marks claw parts)
    const c = k > 0 ? 1.18 : 0.9, W = [0, 0, k, -1]; m.color('#f0956a'); m.limb([k * 0.34, 0.18, 0.18], [k * 0.52, 0.2, 0.36], 0.06, 0.055, 5, W, W); m.color('#ffd9b8'); m.weight(...W); m.ball(k * 0.46, 0.21, 0.5, 0.10 * c, 0.085 * c, 0.15 * c, 7, 5); m.color('#fff4e4'); m.limb([k * 0.40, 0.23, 0.6], [k * 0.28, 0.23, 0.76], 0.05 * c, 0.008, 4, W, W); m.limb([k * 0.49, 0.2, 0.6], [k * 0.36, 0.19, 0.80], 0.055 * c, 0.008, 4, W, W);
    m.weight(0, 0, 0, 0); m.color('#e0a080'); m.limb([k * 0.13, 0.24, 0.24], [k * 0.15, 0.40, 0.27], 0.022, 0.02, 4); m.color('#0a0a0c'); m.ball(k * 0.15, 0.43, 0.275, 0.042, 0.05, 0.042, 6, 4); }
  return m.build();
}
function fishGeo() { // 1 unit long, nose +Z
  const m = new Mesher(); m.color('#fff'); m.loft([[-0.38, 0.018, 0.05], [-0.28, 0.035, 0.085], [-0.12, 0.062, 0.15], [0.06, 0.078, 0.185], [0.22, 0.072, 0.17], [0.36, 0.05, 0.115], [0.46, 0.022, 0.05]].map(([z, rx, ry]) => ({ z, rx, ry })), 8);
  const fin = (pts, w) => { const q = pts.map((p) => m.v(...p, [0, 0, 0, w])); for (let i = 1; i < q.length - 1; i++) m.tri(q[0], q[i], q[i + 1]); };
  fin([[0, 0, -0.36], [0, 0.19, -0.56], [0, 0.03, -0.49], [0, -0.03, -0.49], [0, -0.19, -0.56]], 1); fin([[0, 0.13, 0.16], [0, 0.27, 0.02], [0, 0.2, -0.2], [0, 0.07, -0.26]], 1); fin([[0, -0.1, -0.02], [0, -0.23, -0.12], [0, -0.08, -0.26]], 1); for (const k of [-1, 1]) fin([[k * 0.06, -0.03, 0.2], [k * 0.17, -0.09, 0.08], [k * 0.07, -0.08, 0.1]], 1); return m.build();
}
function dolphinGeo() { // about 1 unit long
  const m = new Mesher(), c = (k) => (k > 0.25 ? '#4d6478' : k > -0.45 ? '#8fa6b6' : '#eef3f5');
  m.loft([[-0.5, 0.012, 0.016, 0.0], [-0.42, 0.02, 0.032, 0], [-0.28, 0.045, 0.06, 0], [-0.1, 0.078, 0.092, 0.002], [0.08, 0.09, 0.102, 0.004], [0.22, 0.08, 0.09, 0.006], [0.32, 0.062, 0.07, 0.01], [0.385, 0.046, 0.05, 0.012], [0.41, 0.022, 0.024, -0.004], [0.46, 0.017, 0.016, -0.008], [0.5, 0.006, 0.006, -0.009]].map(([z, rx, ry, y]) => ({ z, rx, ry, y, colf: c })), 10);
  m.color('#43586a'); const blade = (a, b, c0, d, t) => { const A = m.v(a[0], a[1], a[2]), B = m.v(b[0], b[1], b[2]), C = m.v(c0[0], c0[1], c0[2]), D = m.v(d[0], d[1], d[2]), E = m.v(a[0] - t[0], a[1] - t[1], a[2] - t[2]), F = m.v(d[0] - t[0], d[1] - t[1], d[2] - t[2]); m.quad(A, B, C, D); m.quad(E, F, C, B); };
  blade([0.008, 0.085, 0.06], [0, 0.19, -0.06], [0, 0.185, -0.085], [0.006, 0.085, -0.08], [0.016, 0, 0]); for (const k of [-1, 1]) { blade([k * 0.065, -0.05, 0.22], [k * 0.19, -0.115, 0.08], [k * 0.185, -0.115, 0.06], [k * 0.07, -0.055, 0.13], [0, 0.016, 0]); blade([0, 0.006, -0.42], [k * 0.13, 0.004, -0.53], [k * 0.12, 0.004, -0.555], [0, 0.004, -0.5], [0, 0.012, 0]); }
  return m.build();
}

export function createSea(ctx, env, fx) {
  const { layout: L } = ctx, P = ctx.player.pos, C = ctx.camera, r = rng(808), V = () => new THREE.Vector3(), PO = L.PLACES.pond;
  const wl = (x, z) => { const h = ctx.water?.heightAt?.(x, z); return Number.isFinite(h) ? h : L.waterLevel(x, z); };
  const crab = swarm(crabGeo(), critterMat(ctx, 'crab', { rough: 0.35, vs: `float st=aA.x+aW.x, L=aW.y*aA.y; p.x+=cos(st)*.13*L; p.y+=max(0.,sin(st))*.16*L; if(aW.w<-.5){ p.y+=aA.z*(.16+.05*sin(aA.x*.5+aW.z)); p.z+=aA.z*.02; }`, fs: 'diffuseColor.rgb*=vB.xyz; vec2 cp=vBP.xz*vec2(16.,20.); float sp=sin(cp.x+sin(cp.y*1.3)*1.4)*sin(cp.y+cos(cp.x*.9)*1.7); diffuseColor.rgb*=mix(1.,.62,smoothstep(.25,.7,sp)*step(.22,vBP.y))*mix(.8,1.1,smoothstep(.1,.33,vBP.y));' }), 8);
  const fish = swarm(fishGeo(), critterMat(ctx, 'fish', { side: THREE.DoubleSide, rough: 0.25, vs: 'float k=clamp(.42-p.z,0.,1.2); float wv=sin(aA.x-p.z*4.2)*aA.y*k*k; p.x+=wv; n.z+=cos(aA.x-p.z*4.2)*aA.y*k*2.;',
    fcommon: 'float fh(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f); vec4 h=fract(sin(vec4(dot(i,vec2(12.9,78.2)),dot(i+vec2(1,0),vec2(12.9,78.2)),dot(i+vec2(0,1),vec2(12.9,78.2)),dot(i+vec2(1,1),vec2(12.9,78.2))))*43758.5); return mix(mix(h.x,h.y,f.x),mix(h.z,h.w,f.x),f.y); }',
    fs: `{ float z=vBP.z,y=vBP.y; vec3 c; float kd=vA.z; float belly=smoothstep(.02,-.12,y);
      if(kd<.5){ c=mix(vec3(.02,.20,.55),vec3(.60,.78,.85),smoothstep(.07,-.05,y)); c=mix(c,vec3(1.,.72,.03),smoothstep(-.22,-.36,z)+smoothstep(.012,.0,abs(y-.045))*step(-.3,z)); }
      else if(kd<1.5){ c=vec3(1.,.70,.02); c=mix(c,vec3(.02,.02,.03),smoothstep(.02,.0,abs(z-.31))*.0+smoothstep(.30,.42,z)*.25); }
      else if(kd<2.5){ c=vec3(1.,.25,.015); float b=max(max(smoothstep(.055,.035,abs(z-.24+y*y)),smoothstep(.065,.045,abs(z+.02))),smoothstep(.045,.03,abs(z+.30))); float e=max(max(smoothstep(.085,.065,abs(z-.24+y*y)),smoothstep(.095,.075,abs(z+.02))),smoothstep(.07,.055,abs(z+.30))); c=mix(mix(c,vec3(.02),e),vec3(.95),b); if(vW.w>.5&&z<-.4) c*=mix(1.,.05,smoothstep(.12,.17,abs(y))); }
      else { float q=fh(vec2(z*4.5+vA.w*37.,y*5.+vBP.x*9.+vA.w*11.)); c=mix(vec3(.96,.93,.88),vec3(1.,.20,.02),smoothstep(.45,.55,q)); if(vA.w>.66) c=mix(vec3(1.,.55,.06),vec3(1.,.75,.3),q); if(vA.w<.2) c=mix(c,vec3(.03),smoothstep(.70,.74,fh(vec2(z*5.+9.,y*6.+vA.w*70.)))); }
      if(vW.w>.5) c*=.85+.25*sin((y*z)*260.+y*70.); else { float ey=length(vec2(z-.35,y-.028)); c=mix(c,vec3(.95),smoothstep(.034,.028,ey)); c=mix(c,vec3(.01),smoothstep(.022,.017,ey)); c*=1.-.35*smoothstep(.012,.0,abs(length(vec2(z-.40,y))-.155)); }
      c=mix(c,c*.6+vec3(.35),belly*.4); diffuseColor.rgb=c; }`, glow: 0.12 }), 56);
  const dol = swarm(dolphinGeo(), critterMat(ctx, 'dolph', { rough: 0.2, side: THREE.DoubleSide, vs: 'if(aA.w>.5&&p.y>.096) p.y=.096+(p.y-.096)*.28; float k=clamp(.1-p.z,0.,.7); p.y+=sin(aA.x)*aA.y*k*k*1.6 - aA.z*p.z*p.z*.5;', fs: 'diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.045,.06,.075)*(.7+.5*diffuseColor.r),vA.w); if(vA.w<.5&&length(vBP.yz-vec2(.018,.345))<.008) diffuseColor.rgb=vec3(.01);' }), 5);
  crab.castShadow = ctx.quality.tier !== 'low'; ctx.scene.add(crab, fish, dol);

  // ---- crabs
  const TINT = [[0.95, 0.22, 0.10], [0.9, 0.36, 0.12], [0.35, 0.42, 0.72], [0.92, 0.18, 0.16]];
  const crabs = Array.from({ length: 8 }, (_, i) => ({ p: V(), yaw: r() * 6.28, st: 0, t: r() * 3, dir: 1, ph: 0, amp: 0, claw: 0, y: 0, dig: 1, on: false, sz: 0.17 + r() * 0.09, tint: TINT[i % 4], seed: r() }));
  const beachSpot = (c) => { const a = Math.atan2(P.z, P.x) + (r() - 0.5) * 0.42, R = L.shoreR(a) - 1.5 - r() * 9, x = Math.cos(a) * R, z = Math.sin(a) * R; const D = Math.hypot(x - P.x, z - P.z); if (D < 7 || D > 34 || L.height(x, z) < 0.1) return false; c.p.set(x, L.height(x, z), z); c.dig = 1; c.st = 2; c.t = r() * 3; c.on = true; return true; };
  // ---- fish: three shoals off the beach, koi in the pond
  const shoal = (n, kind, size, pond) => ({ c: V(), g: V(), n, kind, size, pond, t: 0, ang: r() * 6.28, on: false, panic: 0, f: Array.from({ length: n }, () => ({ p: V(), v: V(), o: new THREE.Vector3((r() - 0.5) * 2, (r() - 0.5), (r() - 0.5) * 2), yaw: 0, ph: r() * 6.28, seed: r(), jump: 0 })) });
  const shoals = [shoal(18, 0, 0.24), shoal(9, 1, 0.26), shoal(7, 2, 0.2), shoal(11, 3, 0.42, true)]; let jumpT = 5; const splashE = { pos: V(), strength: 0.12 }; let floorY = 0;
  function jump(s, f, vy) { f.jump = 1; f.v.set(Math.sin(f.yaw) * 1.7, vy, Math.cos(f.yaw) * 1.7); f.p.y = wl(f.p.x, f.p.z); splash(f.p, 0.8, 10, 0.12); }
  function splash(p, k, n, s) { fx.splash(p, k, n); splashE.pos.copy(p); splashE.strength = s; ctx.events.emit('splash', splashE); }
  // ---- dolphins + whale
  const pod = { t: 6, on: 0, ang: 0, dir: 1, d: [0, 1, 2].map((i) => ({ off: i * 0.55 + r() * 0.3, lane: i * 5 - 4, ph: 0, was: false })) }; const whale = { t: 40, on: 0, ang: 0, p: V(), spout: 0 };
  const lookAng = () => { const e = C.matrixWorld.elements; return Math.atan2(C.position.z - e[10] * 160, C.position.x - e[8] * 160) + (r() - 0.5) * 0.5; };

  return {
    crabs, shoals, pod, whale, jumpNow() { jumpT = 0; }, dolphinsNow() { pod.on = 0; pod.t = 0; }, whaleNow() { whale.on = 0; whale.t = 0; },
    update(dt, frame) {
      const T = ctx.time.t, e = ctx.env, nearShore = Math.hypot(P.x, P.z) > 62; let n = 0;
      if (nearShore) for (let i = 0; i < crabs.length; i++) { const c = crabs[i], dx = c.p.x - P.x, dz = c.p.z - P.z, D = Math.hypot(dx, dz); if (!c.on || D > 42) { if ((frame + i) % 20 === 0) beachSpot(c); if (!c.on) continue; } c.t -= dt; const danger = 3.2 + ctx.player.speed * 0.45; let sp = 0;
        if (c.st === 0) { if (D < danger) { c.st = 1; c.t = 1.5 + r() * 1.5; const a = Math.atan2(dx, dz); c.yaw = a + (wrapAngle(c.yaw - a) > 0 ? 1.57 : -1.57); c.dir = Math.sin(a - c.yaw) > 0 ? 1 : -1; } else if (c.t < 0) { c.t = 0.8 + r() * 2.5; c.go = r() < 0.55; c.dir = r.sign(); if (r() < 0.4) c.yaw += (r() - 0.5) * 1.4; } sp = c.go ? 0.35 : 0; c.claw = damp(c.claw, c.go ? 0.2 : 0.5 + 0.5 * Math.sin(T * 1.3 + c.seed * 30), 3, dt); c.dig = damp(c.dig, 0, 2.5, dt); }
        else if (c.st === 1) { sp = 2.1; c.claw = damp(c.claw, 1, 8, dt); if (c.t < 0) { c.st = 2; c.t = 4 + r() * 5; } }
        else { c.dig = damp(c.dig, 1, 3.5, dt); if (c.t < 0 && D > danger + 2.5) { c.st = 0; c.t = 1; c.go = false; } }
        if (sp > 0) { const nx = c.p.x + Math.cos(c.yaw) * c.dir * sp * dt, nz = c.p.z - Math.sin(c.yaw) * c.dir * sp * dt, h = L.height(nx, nz); if (h > 2.2 || h < -0.35) { c.dir *= -1; if (h > 2.2) c.yaw += 0.6; } else { c.p.set(nx, h, nz); } } c.ph += dt * (4 + sp * 13) * c.dir; c.amp = damp(c.amp, sp > 0 ? 1 : 0, 10, dt);
        if (c.dig > 0.97) continue; place(crab, n, c.p.x, c.p.y - c.dig * c.sz * 0.75, c.p.z, c.yaw, 0, 0, c.sz); set4(crab.A, n, c.ph, c.amp, c.claw, 0); set4(crab.B, n, c.tint[0], c.tint[1], c.tint[2], 0); n++; } crab.flush(n);

      // fish
      n = 0; const pa = Math.atan2(P.z, P.x); jumpT -= dt;
      for (let k = 0; k < shoals.length; k++) { const s = shoals[k]; const lx = s.pond ? PO.x : s.c.x, lz = s.pond ? PO.z : s.c.z, cd = Math.hypot(lx - C.position.x, lz - C.position.z); if (s.pond ? cd > 45 : !nearShore) continue; if (!s.pond && cd > 60) s.on = false;
        if (!s.on) { if (!s.pond) { const a = pa + (k - 1) * 0.13, R = L.shoreR(a) + 4 + k * 1.5; s.c.set(Math.cos(a) * R, 0, Math.sin(a) * R); } else s.c.set(PO.x, 0, PO.z); s.on = true; s.g.copy(s.c); for (const f of s.f) f.p.set(s.c.x + f.o.x, -0.5, s.c.z + f.o.z); s.fresh = true; }
        s.t -= dt; if (s.t < 0) { s.t = 3 + r() * 5; if (s.pond) { const a = r() * 6.28, R = r() * 6.5; s.g.set(PO.x + Math.cos(a) * R, 0, PO.z + Math.sin(a) * R); } else { const a = pa + (k - 1) * 0.13 + (r() - 0.5) * 0.16, R = L.shoreR(a) + 3 + r() * 6; s.g.set(Math.cos(a) * R, 0, Math.sin(a) * R); } } const gx = s.g.x - s.c.x, gz = s.g.z - s.c.z, gl = Math.hypot(gx, gz) + 0.01, cs = Math.min(0.9, gl * 0.6); s.c.x += (gx / gl) * cs * dt; s.c.z += (gz / gl) * cs * dt; if ((frame + k) % 6 === 0 || s.fresh) { s.floor = Math.max(L.height(s.c.x, s.c.z), s.pond || !ctx.reef ? -99 : ctx.reef.topAt(s.c.x, s.c.z)); s.wl = L.waterLevel(s.c.x, s.c.z); } const pd = Math.hypot(s.c.x - P.x, s.c.z - P.z); s.panic = damp(s.panic, pd < 5 && P.y < s.wl + 0.6 ? 1 : 0, pd < 5 ? 6 : 0.6, dt);
        const lo = s.floor + 0.18, hi = s.wl - 0.16, mid = lerp(lo, hi, 0.62), sprd = (s.pond ? 2.6 : 1.25) * (1 + s.panic * 1.6);
        for (let i = 0; i < s.n; i++) { const f = s.f[i];
          if (f.jump) { f.v.y -= 9.8 * dt; f.p.addScaledVector(f.v, dt); const w = s.wl; if (f.p.y < w && f.v.y < 0) { f.jump = 0; splash(f.p, 1, 14, 0.16); f.p.y = w - 0.1; f.v.y = -0.5; } f.ph += dt * 30; place(fish, n, f.p.x, f.p.y, f.p.z, f.yaw, Math.atan2(f.v.y, 1.7), f.ph * 0.05, s.size * 1.15); set4(fish.A, n, f.ph, 0.6, s.kind, f.seed); n++; continue; }
          const sd = f.seed * 60, tx = s.c.x + (f.o.x + noise2(T * 0.35 + sd, 3, i) * 0.9) * sprd, tz = s.c.z + (f.o.z + noise2(T * 0.35 + sd, 9, i) * 0.9) * sprd, ty = clamp(mid + f.o.y * (hi - lo) * 0.7, lo, Math.max(lo, hi)); if (s.fresh) f.p.set(tx, ty, tz); const kx = 1.4 + s.panic * 3; f.v.x += ((tx - f.p.x) * kx - f.v.x * 1.6) * dt; f.v.z += ((tz - f.p.z) * kx - f.v.z * 1.6) * dt; f.v.y = (ty - f.p.y) * 1.2; f.p.addScaledVector(f.v, dt); const sp = Math.hypot(f.v.x, f.v.z); if (sp > 0.03) f.yaw = dampAngle(f.yaw, Math.atan2(f.v.x, f.v.z), 4.5, dt); f.ph += dt * (5 + sp * 9); if (hi < lo) continue;
          place(fish, n, f.p.x, f.p.y, f.p.z, f.yaw, clamp(f.v.y * 0.4, -0.4, 0.4), 0, s.size * (0.8 + f.seed * 0.45)); set4(fish.A, n, f.ph, 0.22 + Math.min(0.2, sp * 0.15), s.kind, f.seed); n++; }
        s.fresh = false; if (jumpT < 0 && cd < 45 && hi - lo > 0.35) { jumpT = 9 + r() * 16; jump(s, s.f[Math.floor(r() * s.n)], 3.4 + r() * 1.3); } }
      fish.flush(n);

      // dolphins arc past, a few leaps each, in the direction the camera looks
      n = 0; pod.t -= dt; if (pod.t < 0) { pod.on = pod.on ? 0 : 1; pod.t = pod.on ? 24 : 32 + r() * 30; if (pod.on) { pod.dir = r.sign(); pod.ang = lookAng() - pod.dir * 0.42; pod.d.forEach((d) => (d.ph = -d.off / 3.4)); } if (e.storm > 0.5) pod.on = 0; }
      if (pod.on) { pod.ang += (pod.dir * 8.5 * dt) / 158; for (const d of pod.d) { d.ph += dt / 3.4; const u = d.ph - Math.floor(d.ph), air = 0.42, a = pod.ang - (pod.dir * d.lane * 0.7) / 158, R = 158 + d.lane, x = Math.cos(a) * R, z = Math.sin(a) * R; if (d.ph < 0) continue; const q = u / air, y = u < air ? 4 * 2.1 * q * (1 - q) - 0.35 : -0.35 - Math.sin(((u - air) / (1 - air)) * Math.PI) * 2.2, vy = u < air ? (4 * 2.1 * (1 - 2 * q)) / (air * 3.4) : -Math.cos(((u - air) / (1 - air)) * Math.PI) * 5; const up = y > 0.15; if (up !== d.was) { d.was = up; splashE.pos.set(x, 0.1, z); for (let i = 0; i < 12; i++) fx.spray(x + (r() - 0.5) * 1.4, 0.1, z + (r() - 0.5) * 1.4, (r() - 0.5) * 2, 2 + r() * 3.4, (r() - 0.5) * 2, 0.35 + r() * 0.5, 0.7 + r() * 0.4, 0.6); } if (y < -1.6) continue;
        const ty = Math.atan2(-Math.sin(a) * pod.dir, Math.cos(a) * pod.dir); place(dol, n, x, y, z, ty, Math.atan2(vy, 8.5) * 1.15, 0, 3.8); set4(dol.A, n, d.ph * 21, 0.12, up ? 0.7 : 0, 0); n++; } }
      whale.t -= dt; if (whale.t < 0) { whale.on = whale.on ? 0 : 1; whale.t = whale.on ? 21 : 70 + r() * 60; if (whale.on) { whale.ang = lookAng(); whale.age = 0; whale.dir = r.sign(); } }
      if (whale.on) { whale.age += dt; whale.ang += (whale.dir * 2.6 * dt) / 235; const u = (whale.age / 7) % 1, y = -3.4 + 4.2 * Math.sin(Math.min(1, u * 1.35) * Math.PI), a = whale.ang, x = Math.cos(a) * 235, z = Math.sin(a) * 235; const ty = Math.atan2(-Math.sin(a) * whale.dir, Math.cos(a) * whale.dir), pit = (0.5 - Math.min(1, u * 1.35)) * 0.5; if (y > -2.4) { place(dol, n, x, y - 0.8, z, ty, pit, 0, 17); set4(dol.A, n, u * 6, 0.1, 0.9, 1); n++; } if (u > 0.18 && u < 0.32 && ctx.time.frame % 2 === 0) { const hx = x + Math.sin(ty) * 5, hz = z + Math.cos(ty) * 5; for (let i = 0; i < 2; i++) fx.spray(hx + (r() - 0.5) * 0.4, 1.4, hz + (r() - 0.5) * 0.4, (r() - 0.5) * 1.1, 6 + r() * 3.4, (r() - 0.5) * 1.1, 0.9 + r() * 0.7, 1.9 + r(), 0.34); } }
      dol.flush(n);
    },
  };
}
