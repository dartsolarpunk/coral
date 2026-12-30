// Real reflections, by drawing the world again from where the reflection looks:
//  - water: the scene from the camera mirrored at the water plane, at reduced size. One plane a frame: Mirror Pond when she is near it, else the sea.
//    It holds what the screen does not: tree crowns above the view, the bank behind the camera, Coral's belly. The water shader bends the lookup with
//    its waves and uses the mirror's own depth to find where each bent ray really lands.
//  - glass: a small cube of the surroundings around the closest crystal, sphere or shard, one side at a time, and a second cube with only Coral in it,
//    redrawn while she moves.
// createMirror(ctx) before the ocean and the glass; pipeline.js calls ctx.mirror.render(dt) between the opaque world and the water layer.
// main.js sets ctx.mirror.cull(camera): the modules that only keep what the camera sees (leaves, grass, ground) list it again for that other camera.
import * as THREE from 'three';

const L_MIRROR = 3, L_AROUND = 4, L_CAT = 5; // camera layers: seen in the water mirror, seen in the static cube, Coral alone
/** k: mirror size / picture size, every: frames between two mirrors, small: angular size below which a thing is left out,
 *  dense: triangles a thing may cost at angular size 1 (a far plane of 20,000 is not worth it),
 *  cube/cat: pixels per cube side, fresh: frames between two refreshed sides of the static cube, catEvery: frames between two pictures of Coral */
export const TIER = {
  low:    { k: 0.34, every: 2, small: 0.02, dense: 12e3,  cube: 64,  cat: 64,  fresh: 24, catEvery: 3, burst: 2, grass: false, far: 260 },
  medium: { k: 0.45, every: 2, small: 0.011, dense: 3e4, cube: 128, cat: 128, fresh: 12, catEvery: 2, burst: 1, grass: true,  far: 420 },
  high:   { k: 0.5,  every: 2, small: 0.009, dense: 5e4, cube: 192, cat: 192, fresh: 8,  catEvery: 2, burst: 1, grass: true,  far: 500 },
  ultra:  { k: 0.7,  every: 1, small: 0.006, dense: 1e5, cube: 192, cat: 192, fresh: 6,  catEvery: 1, burst: 1, grass: true,  far: 700 }, // High on a computer
};

/** Water: colour the ray from surface point p along r meets. a = how much of it is known (0 past the edge of the mirror picture). Needs HAZE. */
const MIRROR_GLSL = /* glsl */`
uniform sampler2D tMir,tMirZ; uniform mat4 uMirVP,uMirInv; uniform vec3 uMirS; uniform float uMirOn; // uMirS: pixels per radian, top mip, -
vec3 mirW(vec2 u,float z){ vec4 q=uMirInv*vec4(vec3(u,z)*2.-1.,1.); return q.xyz/q.w; }
float mirD(vec2 u,vec3 p,out vec3 h,out bool sky){ float z=texture2D(tMirZ,clamp(u,.002,.998)).x; sky=z>.9999999; h=mirW(u,z); return sky?400.:clamp(distance(h,p),.03,400.); }
vec4 mirrorRef(vec3 p,vec3 r,float rough,float dist){
  vec3 h; bool sky; vec4 c=uMirVP*vec4(p,1.); vec2 u=c.xy/c.w*.5+.5; float D=mirD(u,p,h,sky);           // how far the undisturbed ray runs
  c=uMirVP*vec4(p+r*D,1.); if(c.w<.01) return vec4(0.); u=c.xy/c.w*.5+.5; D=mix(D,mirD(u,p,h,sky),.75);  // the bent one from there
  c=uMirVP*vec4(p+r*D,1.); if(c.w<.01) return vec4(0.); u=c.xy/c.w*.5+.5;
  float l=clamp(log2(max(rough*.30*D/(D+dist)*uMirS.x,1.)),0.,uMirS.y); vec3 k=min(textureLod(tMir,clamp(u,.002,.998),l).rgb,vec3(12.)); if(!sky) k=haze(k,h,p);
  vec2 e=smoothstep(vec2(0.),vec2(.05),u)*smoothstep(vec2(1.),vec2(.95),u); return vec4(k,e.x*e.y); }
`;
/** Glass: what a ray from p along d sees around it. around(p,d).a = how much to trust it. */
const AROUND_GLSL = /* glsl */`
uniform samplerCube tPr,tPrA; uniform vec4 uPrC,uPrG,uPrCat; // centre + strength, ground plane, Coral's middle + 1 when she is close
float catA=0.; // how much of the last around() was Coral
float aroundK(vec3 p){ return uPrC.w*smoothstep(13.,9.,distance(p,uPrC.xyz)); }
vec3 around(vec3 p,vec3 d){ vec3 o=p-uPrC.xyz; float b=dot(o,d),t=-b+sqrt(max(b*b-dot(o,o)+256.,0.)); float g=dot(uPrG.xyz,d); if(g<-.02){ float q=(uPrG.w-dot(uPrG.xyz,p))/g; if(q>0.) t=min(t,q); } // the ground close by, else a 16 m shell
  vec3 c=textureLod(tPr,o+d*t,0.).rgb; if(uPrCat.w>.5){ vec4 a=textureLod(tPrA,o+d*distance(uPrCat.xyz,p),0.); catA=min(a.a,1.); c=c*(1.-catA)+a.rgb; } return min(c,vec3(12.)); }
`;

export function createMirror(ctx) {
  const { scene, camera, layout: L, renderer: r, player } = ctx, POND = L.PLACES.pond, v3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z); let q = { ...(TIER[ctx.quality.key] || TIER.medium) };
  const HF = { type: THREE.HalfFloatType, magFilter: THREE.LinearFilter };
  const U = { tMir: { value: null }, tMirZ: { value: null }, uMirVP: { value: new THREE.Matrix4() }, uMirInv: { value: new THREE.Matrix4() }, uMirS: { value: v3(500, 4, 0) } };
  const G = { tPr: { value: null }, tPrA: { value: null }, uPrC: { value: new THREE.Vector4(0, 0, 0, 0) }, uPrG: { value: new THREE.Vector4(0, 1, 0, -1e4) }, uPrCat: { value: new THREE.Vector4(0, 0, 0, 0) } };
  const seaOn = { value: 0 }, pondOn = { value: 0 }, cam = new THREE.PerspectiveCamera(), keepP = new THREE.Matrix4(), keepI = new THREE.Matrix4();
  cam.matrixAutoUpdate = false; cam.matrixWorldAutoUpdate = false; const stats = { what: '', calls: 0, tris: 0, faces: 0, ms: 0 };

  // ---------------------------------------------------------------- who is in the picture
  const known = new WeakMap(), box = new THREE.Sphere(), SKIP = /shadow|whisk|strands|falling|^reef|^sea (fish|shark|snake|ray|turtle)|^fur/; let scanT = 0;
  /** Sorts new meshes into layers, and drops what would be a few pixels in the mirror. */
  function scan() {
    const c = camera.position, set = (o, l, on) => (on ? o.layers.enable(l) : o.layers.disable(l));
    scene.traverse((o) => { if (!(o.isMesh || o.isPoints) || !(o.layers.mask & 1)) return; let k = known.get(o); if (!k) { const m = Array.isArray(o.material) ? o.material[0] : o.material, g = o.geometry; k = { no: SKIP.test(o.name) || m.colorWrite === false || o.isPoints, grass: /^grass/.test(o.name), cat: false, inst: o.isInstancedMesh || o.isBatchedMesh || g.isInstancedBufferGeometry || o.isSkinnedMesh, wild: false }; for (let p = o; p; p = p.parent) { if (p === player.group) k.cat = true; if (/^wild|rabbit|fowl/.test(p.name)) k.wild = true; } known.set(o, k); }
      let big = true; if (o.name === 'sky') k.r = 1e4; /* a flat quad that fills the picture, always in */ else if (!k.inst && !k.no) { const g = o.geometry; if (!g.boundingSphere) g.computeBoundingSphere(); box.copy(g.boundingSphere).applyMatrix4(o.matrixWorld); const d = Math.max(0.1, box.center.distanceTo(c) - box.radius); big = box.radius / d > q.small && box.center.y + box.radius > (o.name === 'terrain' ? -99 : 0); const n = (g.index ? g.index.count : g.attributes.position.count) / 3; big &&= o.name === 'terrain' || n < 900 || n < (box.radius / d) * q.dense; } else if (o.isInstancedMesh || (o.geometry.isInstancedBufferGeometry && !o.name)) { const g = o.geometry, n = (g.index ? g.index.count : g.attributes.position.count) / 3 * (o.isInstancedMesh ? o.count : g.instanceCount); big = n < q.dense * 0.14; }
      const see = !k.no && big; set(o, L_MIRROR, see && (!k.grass || (q.grass && !/lod0/.test(o.name)))); set(o, L_AROUND, see && !k.cat && !k.wild && !(k.grass && /lod0/.test(o.name) && q.cube < 160)); set(o, L_CAT, k.cat && !k.no); });
  }

  // ---------------------------------------------------------------- drawing from another camera
  /** Let the modules list their leaves, grass and ground for what `c` sees. Only the projection is swapped (for one that looks out of c from where the player's camera stands),
   *  so everything keeps the level of detail it has in the player's view: nothing switches back and forth, and fades between levels keep running. */
  function relist(c) { if (!api.cull) return; const P = camera.projectionMatrix, I = camera.projectionMatrixInverse; keepP.copy(P); keepI.copy(I); P.multiplyMatrices(c.projectionMatrix, c.matrixWorldInverse).multiply(camera.matrixWorld); I.copy(P).invert(); try { api.cull(camera); } finally { P.copy(keepP); I.copy(keepI); } }
  const sun = () => ctx.weather?.sky?.u?.uSunDisc?.value;
  // the lighting packs data into the alpha of solid things (shaderlib.js); in Coral's cube alpha must say how much of a pixel is her: a last quad there cuts it to 1
  { const m = new THREE.ShaderMaterial({ vertexShader: 'void main(){ gl_Position=vec4(position.xy*2.,0.,1.); }', fragmentShader: 'void main(){ gl_FragColor=vec4(0.,0.,0.,1.); }', transparent: true, depthTest: false, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.ZeroFactor, blendDst: THREE.OneFactor, blendEquationAlpha: THREE.MinEquation, toneMapped: false }), o = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), m); o.name = 'mirror alpha'; o.frustumCulled = false; o.renderOrder = 1e6; o.layers.set(L_CAT); scene.add(o); }
  function draw(layer, target, face = 0) { const auto = scene.matrixWorldAutoUpdate, sh = r.shadowMap.autoUpdate, i = r.info.render, c0 = i.calls, t0 = i.triangles, T = ctx.uniforms.uTraced, tr = T.value, s = sun(), a = s?.r, b = s?.g, c = s?.b; scene.matrixWorldAutoUpdate = false; r.shadowMap.autoUpdate = false; T.value = 0; /* traced light is added by the composite, which mirrors do not get: they keep the baked shade */ s?.setRGB(0, 0, 0); // the sun itself is added by each surface, sharper than a small picture could
    cam.layers.set(layer); r.setRenderTarget(target, face); r.clear(); r.render(scene, cam); s?.setRGB(a, b, c); T.value = tr; scene.matrixWorldAutoUpdate = auto; r.shadowMap.autoUpdate = sh; stats.calls += i.calls - c0; stats.tris += i.triangles - t0; }

  // ---------------------------------------------------------------- the water mirror
  let rt = null, wait = 0, hold = 0, far = 0, tired = 0, strain = 0; const eye = v3(), X = v3(), Y = v3(), Z = v3(), pl = new THREE.Vector4(), qv = new THREE.Vector4(), pt = v3(), fr = new THREE.Frustum(), m4 = new THREE.Matrix4(), ball = new THREE.Sphere(v3(POND.x, POND.level, POND.z), 16.5);
  function target() { const A = ctx.pipeline.rtA, w = Math.max(64, Math.round(A.width * q.k)), h = Math.max(36, Math.round(A.height * q.k)); if (rt && rt.width === w && rt.height === h) return rt; rt?.depthTexture.dispose(); rt?.dispose(); rt = new THREE.WebGLRenderTarget(w, h, { ...HF, minFilter: THREE.LinearMipmapLinearFilter, generateMipmaps: true }); rt.depthTexture = new THREE.DepthTexture(w, h, THREE.UnsignedIntType); U.tMir.value = rt.texture; U.tMirZ.value = rt.depthTexture; return rt; }
  /** Distance to the closest open sea on screen, 0 if none is near enough to show more than the sky. */
  function seaInView() { const c = camera.position; if (c.y > 26 || c.y < 0.03) return 0; const e = camera.matrixWorld.elements, yaw = Math.atan2(-e[8], -e[10]), wide = Math.atan(Math.tan((camera.fov * Math.PI) / 360) * camera.aspect);
    for (const d of [3, 8, 18, 40, 90, 150]) for (let i = -1; i <= 1; i++) { const a = yaw + i * wide * 0.75; pt.set(c.x + Math.sin(a) * d, 0, c.z + Math.cos(a) * d); if (!fr.containsPoint(pt) || L.height(pt.x, pt.z) > -0.02) continue; let free = true; for (let k = 1; k < 6 && free; k++) free = c.y * (1 - k / 6) + 0.05 > L.height(c.x + (pt.x - c.x) * k / 6, c.z + (pt.z - c.z) * k / 6); if (free) return d; } return 0; }
  function pick() { if (ctx.underwater) return ''; const c = camera.position; fr.setFromProjectionMatrix(m4.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)); if (c.y > POND.level + 0.03 && Math.hypot(c.x - POND.x, c.z - POND.z) < 62 && fr.intersectsSphere(ball)) return 'pond'; return (far = seaInView()) ? 'sea' : ''; }
  function water(level) {
    const t = target(), k = 1.1, n = camera.near, top = n * Math.tan((camera.fov * Math.PI) / 360) * k, e = camera.matrixWorld.elements; // a little wider than the view: waves look past its edge
    camera.getWorldPosition(eye); eye.y = 2 * level - eye.y; X.set(e[0], -e[1], e[2]); Y.set(-e[4], e[5], -e[6]); Z.set(e[8], -e[9], e[10]); cam.matrixWorld.makeBasis(X, Y, Z).setPosition(eye); cam.matrixWorldInverse.copy(cam.matrixWorld).invert();
    cam.near = n; cam.far = q.far; cam.projectionMatrix.makePerspective(-top * camera.aspect, top * camera.aspect, top, -top, n, q.far); cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert(); relist(cam);
    // near plane laid into the water (a hand below it, so that waves uncover no gap at the shore)
    const P = cam.projectionMatrix.elements, y0 = level - (level > 1 ? 0.06 : 0.35), v = cam.matrixWorldInverse.elements; pl.set(v[4], v[5], v[6], 0); pl.w = -(pl.x * (v[4] * y0 + v[12]) + pl.y * (v[5] * y0 + v[13]) + pl.z * (v[6] * y0 + v[14]));
    qv.set((Math.sign(pl.x) + P[8]) / P[0], (Math.sign(pl.y) + P[9]) / P[5], -1, (1 + P[10]) / P[14]); pl.multiplyScalar(2 / pl.dot(qv)); P[2] = pl.x; P[6] = pl.y; P[10] = pl.z + 1; P[14] = pl.w; cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
    const M = ctx.model, lod = M?.lod; M?.setLOD(Math.max(lod, camera.position.distanceTo(player.pos) < q.cat / 24 ? 1 : 2)); draw(L_MIRROR, t); M?.setLOD(lod);
    U.uMirVP.value.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse); U.uMirInv.value.copy(U.uMirVP.value).invert(); U.uMirS.value.set(t.height / (2 * Math.atan(top / n)), Math.log2(t.height) - 3, 0);
  }

  // ---------------------------------------------------------------- the cubes for glass
  const DIR = [[1, 0, 0, 0, 1, 0], [-1, 0, 0, 0, 1, 0], [0, 1, 0, 0, 0, -1], [0, -1, 0, 0, 0, 1], [0, 0, 1, 0, 1, 0], [0, 0, -1, 0, 1, 0]], cube = (n) => new THREE.WebGLCubeRenderTarget(n, { ...HF, minFilter: THREE.LinearFilter, generateMipmaps: false }); // same order and up vectors as three's CubeCamera
  let st = null, sc = null, cur = -1, job = null, seen = null, want = null, wd = 1e9, freshT = 0, side = 0, catT = 0, catMask = 0; const at = [v3(), v3()], gp = [new THREE.Vector4(), new THREE.Vector4()];
  function face(c, i, far) { const d = DIR[i]; eye.set(...d.slice(0, 3)).add(c); Y.set(d[3], d[4], d[5]); cam.matrixWorld.lookAt(c, eye, Y).setPosition(c); cam.matrixWorldInverse.copy(cam.matrixWorld).invert(); cam.near = 0.12; cam.far = far; cam.projectionMatrix.makePerspective(0.12, -0.12, -0.12, 0.12, 0.12, far); cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert(); }
  const still = (i, k) => { face(at[k], i, 420); relist(cam); draw(L_AROUND, st[k], i); stats.faces++; };
  function glass(dt, busy) {
    const f = ctx.time.frame; if (!want || wd > 26) { if ((G.uPrC.value.w -= dt * 2) <= 0) { G.uPrC.value.w = 0; cur = -1; seen = null; job = null; } want = null; return; }
    if (!st || st[0].width !== q.cube) { st?.forEach((t) => t.dispose()); sc?.dispose(); st = [cube(q.cube), cube(q.cube)]; sc = cube(q.cat); cur = -1; seen = null; catMask = 63; G.uPrC.value.w = 0; }
    if (want.key !== seen && !job) { const k = cur === 0 ? 1 : 0; seen = want.key; at[k].copy(want.pos); const x = want.pos.x, z = want.pos.z, h = L.height(x, z), e = 0.8; X.set(L.height(x - e, z) - L.height(x + e, z), 2 * e, L.height(x, z - e) - L.height(x, z + e)).normalize(); gp[k].set(X.x, X.y, X.z, X.x * x + X.y * h + X.z * z); job = { k, i: 0 }; }
    if (job) { if (f % q.burst === 0) { still(job.i++, job.k); if (job.i > 5) { cur = job.k; job = null; G.tPr.value = st[cur].texture; const c = at[cur]; G.uPrC.value.set(c.x, c.y, c.z, G.uPrC.value.w); G.uPrG.value.copy(gp[cur]); catMask = 63; } } }
    else if (++freshT >= q.fresh && !busy) { freshT = 0; still((side = (side + 1) % 6), cur); }
    if (cur < 0) return; G.uPrC.value.w = Math.min(1, G.uPrC.value.w + dt * 2.5); G.tPrA.value = sc.texture;
    // Coral, on the sides she is on. A side she has left is wiped once
    const c = at[cur], P = player.pos, d = Math.hypot(P.x - c.x, P.y + 0.5 - c.y, P.z - c.z), near = d < 11; G.uPrCat.value.set(P.x, P.y + 0.5, P.z, near ? 1 : 0); if (!near || ++catT < q.catEvery) return; catT = 0; const M = ctx.model, lod = M?.lod; M?.setLOD(q.cat > 128 ? 0 : 1); ball2.center.set(P.x, P.y + 0.5, P.z);
    for (let i = 0; i < 6; i++) { face(c, i, 30); fr.setFromProjectionMatrix(m4.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse)); const on = fr.intersectsSphere(ball2), bit = 1 << i; if (on) { draw(L_CAT, sc, i); catMask |= bit; stats.faces++; } else if (catMask & bit) { r.setRenderTarget(sc, i); r.clear(); catMask &= ~bit; } } M?.setLOD(lod); }
  const ball2 = new THREE.Sphere(v3(), 1.35), black = new THREE.Color(0, 0, 0), oldC = new THREE.Color();

  const api = { glsl: MIRROR_GLSL, glassGlsl: AROUND_GLSL, uniforms: U, get rt() { return rt; }, get cubes() { return { st, sc, cur, at }; }, glassUniforms: G, seaOn, pondOn, stats, cull: null, on: true, scan,
    /** Called every frame by whoever owns glass: the piece closest to the camera, its distance, and a key that changes when it is another piece. */
    glassAt(pos, dist, key) { want = { pos, key }; wd = dist; },
    render(dt) {
      stats.calls = stats.tris = stats.faces = 0; stats.what = ''; if (!api.on) { seaOn.value = pondOn.value = G.uPrC.value.w = 0; return; }
      const old = r.getRenderTarget(), alpha = r.getClearAlpha(); r.getClearColor(oldC); r.setClearColor(black, 0); if ((scanT -= dt) < 0) { scanT = 0.7; scan(); }
      // a device that cannot hold its frame rate at the smallest picture size gets mirrors less often, then only the pond's and the glass
      const Q = ctx.quality, P = ctx.pipeline, slow = Q.adaptive && P.fps < Q.targetFps - 7 && P.scale < Q.minScale + 0.06; tired += slow ? dt : P.fps > Q.targetFps + 6 ? -dt * 0.25 : 0; tired = Math.min(9, Math.max(0, tired)); if (strain < 2 && tired > 3 * (strain + 1)) strain++; else if (strain && tired <= 0) strain--;
      let what = pick(); if (what === 'sea') hold = 0.7; else if (!what && !ctx.underwater && (hold -= dt) > 0 && api.last === 'sea') what = 'sea'; if (strain > 1 && what === 'sea') what = ''; const fade = (u, on) => { u.value = on ? Math.min(1, u.value + dt * 4) : 0; }; const due = cur >= 0 && !job && want && freshT + 1 >= q.fresh; /* one extra view a frame: when a side of the cube is due, the water keeps its last picture */ if (what && ((++wait >= q.every + strain + (what === 'sea' && far > 30 ? 1 : 0) && !due && !(job && rt)) || api.last !== what || !rt)) { wait = 0; if (api.last !== what) seaOn.value = pondOn.value = 0; water(what === 'pond' ? POND.level : 0); } api.last = stats.what = what; fade(seaOn, what === 'sea'); fade(pondOn, what === 'pond');
      glass(dt, what && wait === 0); r.setClearColor(oldC, alpha); r.setRenderTarget(old);
    } };
  ctx.events.on('quality', () => { q = { ...(TIER[ctx.quality.key] || TIER.medium) }; scanT = 0; }); return (ctx.mirror = api);
}
