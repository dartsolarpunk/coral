// The lantern on the Elder's low limb: a pendulum that follows the limb, blows in the wind and is knocked about by the panther.
// Light = emissive glass, one glow sprite on the FX layer and one small shadowless point light (always in the scene, so shaders never recompile).
import * as THREE from 'three';
import { clamp, smoothstep, rng } from '../core/util.js';

const CHAIN = 1.75, DROP = 0.27, R = 0.2; // chain length, hook to the middle of the glass, touching radius
export function createLantern(ctx, { root, rest, follow, cat }) {
  const { env, physics, uniforms: U } = ctx, V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z), g = new THREE.Group(), r = rng(3); g.name = 'lantern'; root.add(g);
  // ---- metal: lathe-like parts merged into one mesh, hexagonal
  const P = [], N = [], I = []; const add = (geo) => { const o = P.length / 3; P.push(...geo.attributes.position.array); N.push(...geo.attributes.normal.array); for (const i of geo.index ? geo.index.array : [...Array(geo.attributes.position.count).keys()]) I.push(i + o); };
  const cyl = (a, b, h, y, n = 6) => add(new THREE.CylinderGeometry(a, b, h, n).toNonIndexed().translate(0, y, 0)); const y0 = -CHAIN;
  cyl(0.035, 0.15, 0.09, y0 - 0.10); cyl(0.15, 0.165, 0.022, y0 - 0.155); cyl(0.022, 0.05, 0.05, y0 - 0.04); cyl(0.135, 0.145, 0.03, y0 - 0.405); cyl(0.16, 0.12, 0.028, y0 - 0.434); add(new THREE.TorusGeometry(0.04, 0.009, 5, 10).translate(0, y0 + 0.015, 0));
  for (let i = 0; i < 6; i++) { const a = (i / 6) * 6.2832 + Math.PI / 6; add(new THREE.CylinderGeometry(0.009, 0.009, 0.235, 4).translate(Math.sin(a) * 0.125, y0 - 0.28, Math.cos(a) * 0.125)); }
  const links = Math.round(CHAIN / 0.062); for (let i = 0; i < links; i++) { const t = new THREE.TorusGeometry(0.02, 0.0055, 4, 7).scale(0.75, 1.75, 1); if (i % 2) t.rotateY(Math.PI / 2); add(t.translate(0, -(i + 0.5) * 0.062, 0)); }
  const mg = new THREE.BufferGeometry(); mg.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); mg.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3)); mg.setIndex(I);
  const metal = ctx.weatherize(new THREE.MeshStandardMaterial({ color: 0x3a2a1c, roughness: 0.52, metalness: 0.75 })), body = new THREE.Mesh(mg, metal); body.castShadow = true; g.add(body);
  const glass = new THREE.MeshStandardMaterial({ color: 0x8a6a3a, roughness: 0.2, emissive: 0xffa040, emissiveIntensity: 0 }), pane = new THREE.Mesh(new THREE.CylinderGeometry(0.112, 0.118, 0.225, 6), glass); pane.position.y = y0 - 0.28; g.add(pane);
  const flameM = new THREE.MeshBasicMaterial({ color: 0xffffff }), flame = new THREE.Mesh(new THREE.SphereGeometry(0.03, 8, 6).scale(1, 1.9, 1), flameM); flame.position.y = y0 - 0.29; g.add(flame);
  // ---- glow
  const gm = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { k: { value: 0 } }, vertexShader: 'varying vec2 v; void main(){ v=uv*2.-1.; vec4 c=modelViewMatrix*vec4(0.,0.,0.,1.); c.z+=.25; gl_Position=projectionMatrix*(c+vec4(position.xy*2.6,0.,0.)); }', fragmentShader: 'varying vec2 v; uniform float k; void main(){ float d=dot(v,v); if(d>1.) discard; float a=pow(1.-d,3.)*.13+.010/(.012+d*2.6)*(1.-d)*(1.-d); gl_FragColor=vec4(vec3(1.,.52,.17)*a*k,1.); }' }), glow = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), gm); glow.layers.set(ctx.LAYER.FX); glow.position.y = y0 - 0.28; glow.frustumCulled = false; g.add(glow);
  const light = new THREE.PointLight(0xffb878, 0, 13, 1.7); light.layers.enableAll(); light.position.y = y0 - 0.28; g.add(light);
  // ---- pendulum: position of the lamp on a sphere around the hook
  const hook = rest.clone(), last = rest.clone(), hv = V(), p = V(), v = V(), a = V(), wv = { x: 0, z: 0 }, q = new THREE.Quaternion(), down = V(0, -1, 0), LEN = CHAIN + DROP; p.copy(rest); p.y -= LEN; let spin = 0, spinV = 0, hitT = 0;
  const col = physics.addStatic({ type: 'sphere', c: p.clone(), r: R * 0.8 }, { tag: 'lantern', walkable: false, climbable: false, rigid: false });
  return { pos: p, vel: v, light, group: g,
    update(dt) {
      last.copy(hook); follow(hook.copy(rest)); g.position.copy(hook); const far = Math.hypot(ctx.player.pos.x - p.x, ctx.player.pos.z - p.z); hitT -= dt;
      if (far < 45) { env.windAt(p.x, p.z, wv); const n = Math.max(1, Math.ceil(dt / 0.012)), h = dt / n; for (let i = 0; i < n; i++) { v.x += (wv.x * 0.22 - v.x * 0.16) * h; v.z += (wv.z * 0.22 - v.z * 0.16) * h; v.y -= 9.81 * h; p.addScaledVector(v, h); a.subVectors(p, hook); const l = a.length(); a.multiplyScalar(1 / l); p.copy(hook).addScaledVector(a, LEN); v.addScaledVector(a, -v.dot(a)); // the chain only takes the pull along itself
          for (const c of cat) { const dx = p.x - c.x, dy = p.y - c.y, dz = p.z - c.z, d = Math.hypot(dx, dy, dz) + 1e-4, pen = c.w - 0.08 + R - d; if (pen <= 0) continue; const nx = dx / d, ny = dy / d, nz = dz / d, V2 = ctx.player.vel, rel = (v.x - V2.x) * nx + (v.y - V2.y) * ny + (v.z - V2.z) * nz; p.x += nx * pen; p.y += ny * pen; p.z += nz * pen; if (rel < 0) { v.x -= 1.5 * rel * nx; v.y -= 1.5 * rel * ny; v.z -= 1.5 * rel * nz; spinV += (r() - 0.5) * rel * 3; if (rel < -1.2 && hitT < 0) { hitT = 0.4; ctx.events.emit('impact', { pos: p.clone(), strength: Math.min(4, -rel), tag: 'lantern' }); } } } } const sp = v.length(); if (sp > 7) v.multiplyScalar(7 / sp);
        spinV += (-spin * 1.6 - spinV * 0.5) * dt; spin += spinV * dt; a.subVectors(p, hook).normalize(); g.quaternion.setFromUnitVectors(down, a).multiply(q.setFromAxisAngle(down, spin)); col.c.copy(p); physics.moveStatic(col, {}); }
      const t = U.uTime.value, fl = 0.86 + 0.09 * Math.sin(t * 11.3) + 0.06 * Math.sin(t * 27.1 + 1.3) + 0.05 * Math.sin(t * 5.1), dusk = clamp(smoothstep(0.02, 0.45, env.night) + 0.7 * smoothstep(0.3, 0.9, env.storm || 0)), k = fl * dusk;
      glass.emissiveIntensity = 0.12 + 2.6 * k; flameM.color.setRGB(3 + 15 * k, 1.6 + 7.5 * k, 0.5 + 1.8 * k); gm.uniforms.k.value = k * 1.5; glow.visible = k > 0.02; light.intensity = far < 40 ? 26 * k * smoothstep(40, 30, far) : 0;
    } };
}
