// A glowing blue contour round things Coral can take in her mouth. It fades in as she comes near and is strongest on the one the button would take.
// createGlow(ctx) -> {update(dt, on)}. What to outline comes from ctx.carry.near, ctx.carry.base (what she would stack on) and ctx.jaws.glow (vines, knobs).
//
// The contour is the object drawn once more, inside out and pushed outward by a few pixels, in the layer after the solid scene. So it has the exact shape
// of the thing, also while it moves, and it costs one extra draw call per part. Instanced things tell which instance they are with item.skin().
import * as THREE from 'three';
import { damp, smoothstep } from '../core/util.js';

export const GLOW = { from: 5, full: 1.7, px: 2.6, color: [0.10, 1.05, 3.4], max: 5 };
const MAXI = 5, VERT = /* glsl */`
#include <common>
#include <skinning_pars_vertex>
uniform vec2 uPx; varying float vK;
#ifdef USE_INSTANCING
uniform vec2 uWho[${MAXI}];
#else
uniform float uK;
#endif
void main(){
  #include <beginnormal_vertex>
  #include <skinbase_vertex>
  #include <skinnormal_vertex>
  #include <begin_vertex>
  #include <skinning_vertex>
  vec4 p=vec4(transformed,1.); vec3 n=objectNormal;
  #ifdef USE_INSTANCING
    vK=0.; float me=float(gl_InstanceID); for(int i=0;i<${MAXI};i++) if(abs(uWho[i].x-me)<.5) vK=uWho[i].y;
    if(vK<.004){ gl_Position=vec4(2.,2.,2.,1.); return; }
    p=instanceMatrix*p; n=mat3(instanceMatrix)*n;
  #else
    vK=uK;
  #endif
  vec4 c=projectionMatrix*modelViewMatrix*p; vec2 d=(projectionMatrix*vec4(mat3(modelViewMatrix)*n,0.)).xy/uPx; float l=length(d); d=l>1e-5?d/l:vec2(0.);
  c.xy+=d*uPx*(.6+.4*vK)*c.w; gl_Position=c;
}`, FRAG = /* glsl */`
uniform vec3 uCol; varying float vK; void main(){ gl_FragColor=vec4(uCol,clamp(vK,0.,1.)); }`;

export async function createGlow(ctx) {
  const { scene } = ctx, px = { value: new THREE.Vector2() }, col = { value: new THREE.Vector3(...GLOW.color) }, live = new Map(), inst = new Map(), group = new THREE.Group(); group.name = 'glow'; group.matrixWorldAutoUpdate = false; scene.add(group);
  const material = (u, vert) => { const o = { vertexShader: VERT }; vert?.(o); return new THREE.ShaderMaterial({ vertexShader: o.vertexShader, fragmentShader: FRAG, uniforms: { uPx: px, uCol: col, ...u }, side: THREE.BackSide, transparent: true, depthWrite: false, blending: THREE.NormalBlending, toneMapped: false }); };
  const ready = (m) => { m.layers.set(ctx.LAYER.FX); m.frustumCulled = false; m.matrixAutoUpdate = false; m.matrixWorldAutoUpdate = false; m.castShadow = m.receiveShadow = false; m.visible = false; group.add(m); return m; };
  /** One shared hull per InstancedMesh: the shader draws only the instances on its list. */
  function hullOf(q) { let h = inst.get(q.mesh); if (!h) { const who = { value: Array.from({ length: MAXI }, () => new THREE.Vector2(-9, 0)) }, m = new THREE.InstancedMesh(q.mesh.geometry, material({ uWho: who, ...(q.uniforms || {}) }, q.vert), 1); m.instanceMatrix = q.mesh.instanceMatrix; inst.set(q.mesh, (h = { m: ready(m), who: who.value, n: 0 })); } return h; }
  /** The parts of an ordinary object. */
  function partsOf(o) { const k = { value: 0 }, mat = material({ uK: k }), parts = []; o.traverse((s) => { if (!s.isMesh || s.isInstancedMesh || s.material?.colorWrite === false) return; const m = s.isSkinnedMesh ? new THREE.SkinnedMesh(s.geometry, mat) : new THREE.Mesh(s.geometry, mat); if (s.isSkinnedMesh) { m.skeleton = s.skeleton; m.bindMatrix.copy(s.bindMatrix); m.bindMatrixInverse.copy(s.bindMatrixInverse); } parts.push({ s, m: ready(m) }); }); return { k, mat, parts }; }
  const drop = (e) => { if (e.own) { for (const p of e.own.parts) group.remove(p.m); e.own.mat.dispose(); } };
  const want = (key, o, skin, k) => { let e = live.get(key); if (!e) live.set(key, (e = { key, o, skin, k: 0, own: null })); e.to = Math.max(e.to || 0, k); };
  const api = { live, group,
    update(dt, on = true) {
      const C = ctx.carry, J = ctx.jaws, t = ctx.time.t; for (const e of live.values()) e.to = 0;
      if (on) { const f = (d) => smoothstep(GLOW.from, GLOW.full, d), pulse = 0.88 + 0.12 * Math.sin(t * 5.5);
        if (!C.held) { if (!J?.riding) for (const { it, d } of C.near) want(it, it.object, it.skin, it === C.target ? pulse : 0.62 * f(d)); } else if (C.base) want(C.base, C.base.object, C.base.skin, 0.8 * pulse);
        if (J) for (const g of J.glow) want(g.key, g.object, g.skin, g.k * (g.k > 0.9 ? pulse : 1)); }
      const R = ctx.pipeline?.rtB, w = R?.width || 1280, h = R?.height || 720, s = GLOW.px * Math.max(1, h / 720); px.value.set((2 * s) / w, (2 * s) / h); for (const h of inst.values()) h.n = 0;
      for (const [key, e] of live) {
        e.k = damp(e.k, e.to, e.to > e.k ? 7 : 11, dt); if (e.to <= 0 && e.k < 0.01) { drop(e); live.delete(key); continue; } const q = e.skin?.();
        if (q) { const h = hullOf(q); if (h.n < MAXI) h.who[h.n++].set(q.id, e.k); h.m.count = Math.max(h.m.count, q.mesh.count); h.src = q.mesh; continue; } if (e.skin && !e.o?.isObject3D) continue; if (e.skin && q === null) continue;
        e.own ||= partsOf(e.o); e.own.k.value = e.k; for (const { s: src, m } of e.own.parts) { let vis = src.visible; for (let p = src.parent; p && vis; p = p.parent) vis = p.visible; m.visible = vis; if (!vis) continue; src.updateWorldMatrix(true, false); m.matrixWorld.copy(src.matrixWorld); if (m.geometry !== src.geometry) m.geometry = src.geometry; if (src.isSkinnedMesh) { m.bindMatrixInverse.copy(src.bindMatrixInverse); if (src.bindMode === 'attached') m.bindMatrixInverse.copy(src.matrixWorld).invert(); } }
      }
      for (const h of inst.values()) { h.m.visible = h.n > 0; for (let i = h.n; i < MAXI; i++) h.who[i].set(-9, 0); if (h.n) { h.m.count = h.src.count; h.m.matrixWorld.copy(h.src.matrixWorld); } }
    } };
  ctx.glow = api; return api;
}
