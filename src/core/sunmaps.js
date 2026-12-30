// Two extra sun shadow maps around the one three.js draws, shared by every weatherized material:
//  - near: a sharp map (about a centimetre a pixel) of the grass and small leaves around the view, so every blade and leaflet throws its own shadow. Drawn every frame.
//  - far:  the whole island in one map: tree crowns, trunks, boulders, buildings and hills as simple shapes, for everything past the main map. Drawn only when the sun has moved.
// The materials read both as `sunMaps()` in the sun's light loop (see shaderlib.js). quality.leafShadow = [pixels, metres], quality.farShadow = pixels, 0 = off.
//  ctx.sunmaps.near.add({ update(centre, radius), mesh }) gives something its own caster: a mesh that writes depth only, listed for that circle.
import * as THREE from 'three';
import { clamp } from './util.js';
import { crowns } from './rt.js';

const V3 = () => new THREE.Vector3(), ISLE = 118, FAR_D = 260;
/** Uniforms every sunlit material shares. uSunK: near map strength, near texel (m), far map strength, far texel (m). */
export const sunUniforms = { tSunN: { value: null }, tSunF: { value: null }, uSunN: { value: new THREE.Matrix4() }, uSunF: { value: new THREE.Matrix4() }, uSunK: { value: new THREE.Vector4(0, 0.01, 0, 0.1) } };

const target = (n, name = '') => { const t = new THREE.WebGLRenderTarget(n, n, { format: THREE.RedFormat, type: THREE.UnsignedByteType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false }), z = new THREE.DepthTexture(n, n, THREE.UnsignedIntType); z.compareFunction = THREE.LessEqualCompare; z.minFilter = z.magFilter = THREE.LinearFilter; t.depthTexture = z; t.textures[0].name = name; return t; };
/** Gives a sun its shadow map as a depth texture that the GPU compares by itself (shaderlib.js reads it so): call it when the light is made and whenever mapSize changes. While three.js draws into the map `texture` is its colour, at any other time the depth. */
export function compareShadow(r, light) {
  const s = light.shadow; s.map?.dispose(); if (s.map) s.map.depthTexture?.dispose(); const m = r.shadowMap; if (!m._own) { const f = m.render; m._own = true; m.render = function (...a) { m.drawing = true; f.apply(m, a); m.drawing = false; }; }
  const t = target(s.mapSize.x, 'sun.shadowMap'); Object.defineProperty(t, 'texture', { get: () => (m.drawing ? t.textures[0] : t.depthTexture) }); s.map = t; m.drawing = true; const o = r.getRenderTarget(); r.setRenderTarget(t); r.clear(); r.setRenderTarget(o); m.drawing = false; return t;
}

export function createSunMaps(ctx) {
  const { renderer: r, camera, layout: L, uniforms: G } = ctx, U = sunUniforms, x = V3(), y = V3(), d = V3(), c = V3(), f = V3(), UP = new THREE.Vector3(0, 1, 0.001), BIAS = new THREE.Matrix4().set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);
  const side = (n) => ({ n, rt: null, scene: new THREE.Scene(), cam: new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1), size: 0 }), near = side('near'), far = side('far'); for (const s of [near, far]) { s.cam.matrixAutoUpdate = false; s.scene.matrixWorldAutoUpdate = true; }
  const casters = []; near.add = (o) => { o.mesh.frustumCulled = false; near.scene.add(o.mesh); casters.push(o); };
  // a map that is off, or not drawn yet, is still a cleared depth texture (1 = lit): WebGL refuses every draw whose shadow sampler has none, and the whole lit world would vanish
  const fit = (s, n) => { if (s.rt && s.size === n) return; s.size = n; s.rt?.depthTexture.dispose(); s.rt?.dispose(); s.rt = target(n || 1); const o = r.getRenderTarget(); r.setRenderTarget(s.rt); r.clear(); r.setRenderTarget(o); if (s === near) U.tSunN.value = s.rt.depthTexture; else { U.tSunF.value = s.rt.depthTexture; dirty = true; } };
  /** Look along the light at point p: a square of 2R metres, D metres deep either way, moved in whole pixels so that edges stand still. */
  function aim(s, p, R, D, m) { x.crossVectors(UP, d).normalize(); y.crossVectors(d, x); const t = (2 * R) / s.size, a = p.dot(x), b = p.dot(y), k = s.cam; c.copy(p).addScaledVector(x, Math.round(a / t) * t - a).addScaledVector(y, Math.round(b / t) * t - b).addScaledVector(d, D); Object.assign(k, { left: -R, right: R, top: R, bottom: -R, near: 0, far: 2 * D }); k.updateProjectionMatrix(); k.matrix.makeBasis(x, y, d).setPosition(c); k.matrixWorld.copy(k.matrix); k.matrixWorldInverse.copy(k.matrix).invert(); m.copy(BIAS).multiply(k.projectionMatrix).multiply(k.matrixWorldInverse); return t; }
  function draw(s) { const o = r.getRenderTarget(), su = r.shadowMap.autoUpdate, sn = r.shadowMap.needsUpdate; r.shadowMap.autoUpdate = r.shadowMap.needsUpdate = false; r.setRenderTarget(s.rt); r.clear(); r.render(s.scene, s.cam); r.shadowMap.autoUpdate = su; r.shadowMap.needsUpdate = sn; r.setRenderTarget(o); }

  // ---------------------------------------------------------------- the island as simple shapes
  let dirty = true, built = -1, wait = 0; const drawn = V3(), group = new THREE.Group(); far.scene.add(group);
  const depth = (side, extra = '') => new THREE.ShaderMaterial({ side, colorWrite: false, vertexShader: `varying vec3 vP; void main(){ vec4 p=vec4(position,1.);
    #ifdef USE_INSTANCING
      p=instanceMatrix*p;
    #endif
    vP=(modelMatrix*p).xyz; gl_Position=projectionMatrix*viewMatrix*modelMatrix*p; }`, fragmentShader: `varying vec3 vP; void main(){ ${extra} gl_FragColor=vec4(1.); }` });
  const solid = depth(THREE.DoubleSide), leafy = depth(THREE.DoubleSide, 'vec3 q=floor(vP*1.7),h=floor(vP*.8); if(fract(sin(dot(q,vec3(12.99,78.23,37.72)))*4375.85)*.6+fract(sin(dot(h,vec3(39.3,11.1,83.1)))*2375.3)*.4<.36) discard;'); // gaps between the clumps let light through
  function build() {
    built = ctx.physics.statics.length; for (const m of group.children) { m.geometry.dispose(); m.dispose?.(); } group.clear(); const M = new THREE.Matrix4(), q = new THREE.Quaternion(), s = V3(), p = V3(), e = V3(), ball = [], rod = [], box = [];
    for (const o of ctx.physics.statics) { if (!o.enabled || o.tag === 'glass' || o.tag === 'panther' || o.tag === 'reef') continue;
      if (o.type === 'capsule') { const R = Math.max(o.r, o.r2 ?? 0); if (R < 0.12) continue; e.subVectors(o.b, o.a); const l = e.length(); if (l < 0.05) continue; q.setFromUnitVectors(p.set(0, 1, 0), e.divideScalar(l)); rod.push(M.compose(p.addVectors(o.a, o.b).multiplyScalar(0.5), q, s.set((o.r + (o.r2 ?? o.r)) / 2, l, (o.r + (o.r2 ?? o.r)) / 2)).clone()); continue; }
      const fd = o.type === 'field', h = fd ? o.bb.getSize(s).multiplyScalar(0.5) : o.radii || o.half || s.setScalar(o.r), C = fd ? o.bb.getCenter(p) : o.c; if (!C || Math.max(h.x, h.y, h.z) < 0.35 || C.y + h.y < 0) continue; q.identity(); if (o.qi) q.copy(o.qi).invert(); (o.type === 'box' ? box : ball).push(M.compose(C, q, s.copy(h)).clone()); }
    const leaf = crowns(ctx).map((k) => M.compose(p.set(k[0], k[1], k[2]), q.identity(), s.set(k[3], k[4], k[5])).clone());
    const put = (g, m, list) => { if (!list.length) return g.dispose(); const o = new THREE.InstancedMesh(g, m, list.length); list.forEach((t, i) => o.setMatrixAt(i, t)); o.frustumCulled = false; group.add(o); };
    put(new THREE.IcosahedronGeometry(1, 2), solid, ball); put(new THREE.CylinderGeometry(1, 1, 1, 7, 1), solid, rod); put(new THREE.BoxGeometry(2, 2, 2), solid, box); put(new THREE.IcosahedronGeometry(1, 2), leafy, leaf);
    // hills: only the slopes that face away from the sun are drawn, so the lit side never shades itself
    const N = 118, g = new THREE.PlaneGeometry(ISLE * 2, ISLE * 2, N, N).rotateX(-Math.PI / 2), a = g.attributes.position; for (let i = 0; i < a.count; i++) a.setY(i, L.height(a.getX(i), a.getZ(i)) - 0.15); const hill = new THREE.Mesh(g, (hillM ||= depth(THREE.BackSide))); hill.frustumCulled = false; group.add(hill);
  }
  let hillM = null;

  /** Coral herself: while she stands inside the sharp map she casts there, a centimetre fine, and the big map with everything else is drawn every second frame (pipeline.js), on the frames without a mirror. */
  const coral = { on: false, caster: null, twin: null, set(v) { if (!this.on) return; this.twin.visible = v; this.caster.castShadow = !v; },
    add(mesh) { const g = new THREE.BufferGeometry(); for (const k in mesh.geometry.attributes) g.setAttribute(k, mesh.geometry.attributes[k]); g.setIndex(mesh.geometry.index); const t = new THREE.SkinnedMesh(g, new THREE.MeshBasicMaterial({ colorWrite: false })); t.bind(mesh.skeleton, new THREE.Matrix4()); t.name = 'panther-shadow-near'; near.add({ mesh: t, update() {} }); this.caster = mesh; this.twin = t; this.on = true; } };
  const api = { half: false, coral, near, far, uniforms: U, get size() { return [near.size, far.size]; }, /** shapes moved (a felled tree, a new boulder): draw the island again */ touch() { built = -1; },
    /** Once a frame, before the world is drawn. */
    render() {
      api.half = false; const q = ctx.quality, sun = ctx.weather?.sun, k = U.uSunK.value, off = !sun || ctx.underwater || sun.intensity < 0.04; coral.set(false); const [n, R] = q.leafShadow || [0, 1]; fit(near, n); fit(far, q.farShadow || 0); k.x = 0; if (!sun) { k.z = 0; return; } d.subVectors(sun.position, sun.target.position).normalize();
      if (near.size && !off && casters.length) {
        camera.updateMatrixWorld(); camera.getWorldDirection(f); f.y = 0; if (f.lengthSq() < 1e-4) f.set(0, 0, 1); f.normalize(); c.copy(camera.position).addScaledVector(f, R * 0.72); const P = ctx.player.pos, off = Math.hypot(P.x - c.x, P.z - c.z), inn = R * 0.62 - 1.1; if (off > inn && off < R) { const t = 1 - inn / off; c.x += (P.x - c.x) * t; c.z += (P.z - c.z) * t; } /* Coral belongs in it */ const gy = ctx.physics.groundY?.(c.x, c.z) ?? L.height(c.x, c.z), high = camera.position.y - gy; c.y = gy + 0.2; k.x = 1 - clamp((high - R) / R); // from high up (the plane, the loft) single blades cannot be seen
        { const inside = coral.on && k.x > 0.98 && Math.hypot(P.x - c.x, P.y - gy, P.z - c.z) < inn + 0.05; coral.set(inside); api.half = inside && q.key !== 'ultra'; } if (k.x > 0) { f.copy(c); for (const o of casters) o.update(f, R * 1.1); k.y = aim(near, f, R, R + 6, U.uSunN.value); draw(near); }
      }
      if (far.size) { wait -= ctx.time.dt || 0.016; const turned = drawn.dot(d); k.z = turned > 0.9993 ? 1 : 0; // lightning: its own direction, for a moment only
        const late = Math.abs(built - ctx.physics.statics.length) > 12 || built < 0; if (dirty || late || (turned < 0.99997 && (wait <= 0 || turned < 0.9993) && !(ctx.weather.state?.flash > 0.05))) { if (late) build(); drawn.copy(d); f.set(0, 6, 0); k.w = aim(far, f, ISLE, FAR_D / 2, U.uSunF.value); draw(far); dirty = false; wait = 0.7; k.z = 1; } } else k.z = 0;
    } };
  fit(near, ctx.quality.leafShadow?.[0] || 0); fit(far, ctx.quality.farShadow || 0);
  return (ctx.sunmaps = api);
}
