// Whiskers: one chain of 24 segments each, springy like fur-sim.js's hairs, that bends in the wind, lags behind the head and slides along whatever
// the face touches. Drawn as tapered ribbons that are never thinner than a pixel; the rest of their fineness is transparency, so they fade
// smoothly with distance instead of breaking into dots.
import * as THREE from 'three';
import { BONES } from './skeleton.js';
import { patch } from '../core/shaderlib.js';
import { clamp } from '../core/util.js';

const SEG = 24;
/** See-through hair over solid things: blends its colour but leaves the scene target's alpha alone, where the traced light keeps its notes (see shaderlib.js). */
export function keepAlpha(m) { m.blending = THREE.CustomBlending; m.blendSrc = THREE.SrcAlphaFactor; m.blendDst = THREE.OneMinusSrcAlphaFactor; m.blendSrcAlpha = THREE.ZeroFactor; m.blendDstAlpha = THREE.OneFactor; return m; }
export function createWhiskers(ctx, { group, bones, geometry }) {
  // centre lines from the baked tubes: rings of three vertices
  const P = geometry.attributes.position, si = geometry.attributes.skinIndex, list = []; { let i = 0; const c = (r) => [P.getX(r), P.getY(r), P.getZ(r)]; const ring = (r) => { const a = c(r), b = c(r + 1), d = c(r + 2); return a.map((v, k) => (v + b[k] + d[k]) / 3); };
    const ix = geometry.index.array, last = new Uint32Array(P.count); for (let t = 0; t < ix.length; t += 3) { const lo = Math.min(ix[t], ix[t + 1], ix[t + 2]), hi = Math.max(ix[t], ix[t + 1], ix[t + 2]); last[lo] = Math.max(last[lo], hi); } while (i < P.count) { let end = i; for (let v = i; v <= end; v++) end = Math.max(end, last[v]); const pts = []; for (let r = i; r + 2 <= end; r += 3) pts.push(ring(r)); if (pts.length > 2) list.push({ pts, bone: si.getX(i) }); i = end + 1; } }
  const n = list.length, N = n * (SEG + 1), rest = new Float32Array(N * 3), q = new Float32Array(N * 3), u = new Float32Array(N * 3), seg = new Float32Array(n), bone = list.map((w) => bones[BONES[w.bone][0]]);
  list.forEach((w, i) => { const cv = new THREE.CatmullRomCurve3(w.pts.map((p) => new THREE.Vector3(...p))), b = BONES[w.bone]; seg[i] = cv.getLength() / SEG; for (let k = 0; k <= SEG; k++) { const p = cv.getPointAt(k / SEG); rest.set([p.x - b[2], p.y - b[3], p.z - b[4]], (i * (SEG + 1) + k) * 3); } });
  const V = N * 2, pos = new Float32Array(V * 3), dir = new Float32Array(V * 3), side = new Float32Array(V * 2), idx = []; for (let i = 0; i < n; i++) for (let k = 0; k <= SEG; k++) { const v = (i * (SEG + 1) + k) * 2; side.set([-1, k / SEG, 1, k / SEG], v * 2); if (k < SEG) idx.push(v, v + 1, v + 2, v + 1, v + 3, v + 2); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage)); g.setAttribute('normal', new THREE.BufferAttribute(dir, 3).setUsage(THREE.DynamicDrawUsage)); g.setAttribute('aSide', new THREE.BufferAttribute(side, 2)); g.setIndex(idx); // normal holds the direction along the whisker
  const uPx = { value: 0.001 }, mat = new THREE.MeshStandardMaterial({ color: 0xe8f4ff, roughness: 0.35, transparent: true, depthWrite: false, side: THREE.DoubleSide, emissive: 0x9fd8ff, emissiveIntensity: 0.05 });
  keepAlpha(mat); patch(mat, 'whisker', { uPx }, (s) => {
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute vec2 aSide; uniform float uPx; varying vec2 vW;').replace('#include <beginnormal_vertex>', 'vec3 objectNormal=normalize(cross(normal,vec3(normal.z,0.,-normal.x)+1e-4)); if(objectNormal.y<0.) objectNormal=-objectNormal;')
      .replace('#include <project_vertex>', '#include <project_vertex>\n{ vec3 t=mat3(modelViewMatrix)*normal; float w=mix(.00042,.00008,aSide.y), pw=max(w,-mvPosition.z*uPx*.62); mvPosition.xy+=normalize(vec2(-t.y,t.x)+1e-5)*aSide.x*pw; gl_Position=projectionMatrix*mvPosition; vW=vec2(w/pw,aSide.x); }');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec2 vW;').replace('#include <map_fragment>', 'diffuseColor.a*=vW.x*(1.-.7*vW.y*vW.y); if(diffuseColor.a<.01) discard;');
  });
  const mesh = new THREE.Mesh(g, mat); mesh.name = 'panther-whiskers'; mesh.frustumCulled = false; mesh.renderOrder = 2; group.add(mesh);
  const p = new THREE.Vector3(), r0 = new THREE.Vector3(), nr = new THREE.Vector3(), wind = new THREE.Vector3(), root = new Float32Array(n * 3), vel = new Float32Array(n * 3), near = [], inv = new THREE.Matrix4(), KK = new Float32Array(SEG + 1); let fresh = true;
  for (let k = 0; k <= SEG; k++) KK[k] = (6.2832 * (46 - 40 * Math.sqrt(k / SEG))) ** 2;
  return { mesh, count: n, segments: SEG, wake() { fresh = true; }, get points() { return q; }, near,
    update(dt) {
      const cam = ctx.camera, H = ctx.pipeline ? ctx.pipeline.H * ctx.pipeline.scale : 720, tan = Math.tan((cam.fov * Math.PI) / 360) * (cam.view?.enabled ? cam.view.height / cam.view.fullHeight : 1); uPx.value = (2 * tan) / H; group.updateMatrixWorld(true); const hp = r0.setFromMatrixPosition(bones.head.matrixWorld); const vis = cam.position.distanceTo(hp) * tan < 3.2; mesh.visible = vis; if (!vis) { fresh = true; return; }
      dt = clamp(dt, 1 / 240, 1 / 24); const ph = ctx.physics, inv1 = 1 / dt, t = ctx.time.t; ctx.env.windAt(hp.x, hp.z, wind); near.length = 0; if (ph?.near) for (const s of ph.near(hp.x, hp.z)) if (s.enabled && s.bb.distanceToPoint(hp) < 0.4 && ph.sdf(s, hp) < 0.36) near.push(s);
      const floor = ph ? ph.groundY(hp.x, hp.z) : -1e9, low = hp.y - floor < 0.4, wl = ctx.water && hp.y < 5 ? ctx.water.heightAt(hp.x, hp.z) : -1e9;
      inv.copy(group.matrixWorld).invert(); const e = inv.elements;
      for (let i = 0; i < n; i++) {
        const M = bone[i].matrixWorld.elements, o = i * (SEG + 1) * 3, j = i * 3, x0 = M[0] * rest[o] + M[4] * rest[o + 1] + M[8] * rest[o + 2] + M[12], y0 = M[1] * rest[o] + M[5] * rest[o + 1] + M[9] * rest[o + 2] + M[13], z0 = M[2] * rest[o] + M[6] * rest[o + 1] + M[10] * rest[o + 2] + M[14], vx = (x0 - root[j]) * inv1, vy = (y0 - root[j + 1]) * inv1, vz = (z0 - root[j + 2]) * inv1, jump = fresh || vx * vx + vy * vy + vz * vz > 1600;
        let ax = jump ? 0 : -clamp((vx - vel[j]) * inv1, -160, 160), ay = jump ? 0 : -clamp((vy - vel[j + 1]) * inv1, -160, 160), az = jump ? 0 : -clamp((vz - vel[j + 2]) * inv1, -160, 160); vel[j] = jump ? 0 : vx; vel[j + 1] = jump ? 0 : vy; vel[j + 2] = jump ? 0 : vz; root[j] = x0; root[j + 1] = y0; root[j + 2] = z0;
        const wet = wl > y0, k0 = wet ? 5 : 1.1, fl = 0.7 + 0.5 * Math.sin(t * 13 + i * 2.1); ax = ax * 0.7 + ((wet ? 0 : wind.x * fl) - vel[j]) * k0; ay = ay * 0.7 - vel[j + 1] * k0 - (wet ? 0 : 3); az = az * 0.7 + ((wet ? 0 : wind.z * fl) - vel[j + 2]) * k0; let bx = 0, by = 0, bz = 0; q[o] = q[o + 1] = q[o + 2] = 0; const l = seg[i];
        for (let k = 1; k <= SEG; k++) { const a = o + k * 3, X = rest[a] - rest[o], Y = rest[a + 1] - rest[o + 1], Z = rest[a + 2] - rest[o + 2], tx = M[0] * X + M[4] * Y + M[8] * Z, ty = M[1] * X + M[5] * Y + M[9] * Z, tz = M[2] * X + M[6] * Y + M[10] * Z, s = k / SEG; if (jump) { q[a] = tx; q[a + 1] = ty; q[a + 2] = tz; u[a] = u[a + 1] = u[a + 2] = 0; bx = tx; by = ty; bz = tz; continue; }
          const kk = KK[k] * dt * dt, c = 2 * (wet ? 0.8 : 0.17) * Math.sqrt(kk), d = 1 / (1 + kk + c), f = dt * dt * s, qx = q[a], qy = q[a + 1], qz = q[a + 2]; let x = qx + (u[a] * dt + ax * f + (tx - qx) * kk) * d, y = qy + (u[a + 1] * dt + ay * f + (ty - qy) * kk) * d, z = qz + (u[a + 2] * dt + az * f + (tz - qz) * kk) * d;
          if (low) { const gy = floor + 0.002 - y0; if (y < gy) y = gy; } for (let m = 0; m < near.length; m++) { p.set(x0 + x, y0 + y, z0 + z); const D = ph.sdf(near[m], p); if (D < 0.001) { ph.sdfNormal(near[m], p, nr); x += nr.x * (0.001 - D); y += nr.y * (0.001 - D); z += nr.z * (0.001 - D); } }
          const dx = x - bx, dy = y - by, dz = z - bz, L = l / (Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-6); x = bx + dx * L; y = by + dy * L; z = bz + dz * L; q[a] = x; q[a + 1] = y; q[a + 2] = z; u[a] = (x - qx) * inv1; u[a + 1] = (y - qy) * inv1; u[a + 2] = (z - qz) * inv1; bx = x; by = y; bz = z; }
        for (let k = 0; k <= SEG; k++) { const a = o + k * 3, b = o + Math.min(SEG, k + 1) * 3, c = o + Math.max(0, k - 1) * 3, x = x0 + q[a], y = y0 + q[a + 1], z = z0 + q[a + 2], dx = q[b] - q[c], dy = q[b + 1] - q[c + 1], dz = q[b + 2] - q[c + 2], v = a * 2; pos[v] = pos[v + 3] = e[0] * x + e[4] * y + e[8] * z + e[12]; pos[v + 1] = pos[v + 4] = e[1] * x + e[5] * y + e[9] * z + e[13]; pos[v + 2] = pos[v + 5] = e[2] * x + e[6] * y + e[10] * z + e[14]; dir[v] = dir[v + 3] = (e[0] * dx + e[4] * dy + e[8] * dz) * 1e3; dir[v + 1] = dir[v + 4] = (e[1] * dx + e[5] * dy + e[9] * dz) * 1e3; dir[v + 2] = dir[v + 5] = (e[2] * dx + e[6] * dy + e[10] * dz) * 1e3; }
      }
      fresh = false; g.attributes.position.needsUpdate = g.attributes.normal.needsUpdate = true;
    } };
}
