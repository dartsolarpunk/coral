// Where the rain gets to: a small depth picture of everything solid around the camera, seen along the way the drops fall (wind included). A drop, a flake or a splash that lies behind the first solid thing on its path is not there.
// So a roof, a deck, an overhang, the plane's wing or a wall on the windy side keep it off, an open door on the windy side lets it in, and tree crowns let three quarters through each.
// Shapes: every physics collider (so whatever is added, moved, felled or cut counts by itself), leaf crowns, the real leaves of the plants around the view (the ones that cast fine sun shadows), and thin cloth that has no collider: put its mesh in ctx.rainRoofs.
// Rope rails are see-through (`cam: false`) and let it pass; the boards of the bridges do not. Only alive while it rains or snows.
//   update(dt, velocity, on)   uniforms   RAIN_AT (glsl): float rainOff(vec3 p) 1 = kept dry; vec3 rainTop(vec3 p, out vec3 n, out float leaf) the spot where its rain really lands
import * as THREE from 'three';
import { crowns } from '../core/rt.js';

const R = 30, D = 45, V3 = () => new THREE.Vector3(), CAP = { ball: 260, rod: 1800, box: 420, leaf: 130 };
export const RAIN_AT = /* glsl */`
uniform highp sampler2D tRain; uniform sampler2D tRainK; uniform mat4 uRainM,uRainI; uniform float uRainOn;
bool rainIn(vec3 m){ vec3 a=abs(m-.5); return uRainOn>.5&&max(a.x,max(a.y,a.z))<.498; }
float rainOff(vec3 p){ if(uRainOn<.5) return 0.; vec3 m=(uRainM*vec4(p,1.)).xyz; return rainIn(m)?step(textureLod(tRain,m.xy,0.).r+.0004,m.z):0.; }
vec3 rainSpot(vec2 u){ return (uRainI*vec4(u,textureLod(tRain,u,0.).r,1.)).xyz; }
vec3 rainTop(vec3 p,inout vec3 n,out float leaf){ leaf=0.; vec3 m=(uRainM*vec4(p,1.)).xyz; if(!rainIn(m)||m.z<textureLod(tRain,m.xy,0.).r+.0015) return p; leaf=textureLod(tRainK,m.xy,0.).r; vec2 e=vec2(1.5/float(textureSize(tRain,0).x),0.); vec3 q=rainSpot(m.xy),c=cross(rainSpot(m.xy+e)-q,rainSpot(m.xy+e.yx)-q); n=normalize(c+vec3(0.,1e-5,0.)); if(n.y<0.) n=-n; return q; }
`;

export function createRainMap(ctx) {
  const { renderer: r, camera } = ctx, U = { tRain: { value: null }, tRainK: { value: null }, uRainM: { value: new THREE.Matrix4() }, uRainI: { value: new THREE.Matrix4() }, uRainOn: { value: 0 } };
  const scene = new THREE.Scene(), cam = new THREE.OrthographicCamera(-R, R, R, -R, 0, 2 * D), BIAS = new THREE.Matrix4().set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1); cam.matrixAutoUpdate = false;
  const mat = (k, holes = '') => new THREE.ShaderMaterial({ side: THREE.DoubleSide, toneMapped: false, vertexShader: 'varying vec3 vP; void main(){ vec4 p=modelMatrix*instanceMatrix*vec4(position,1.); vP=p.xyz; gl_Position=projectionMatrix*viewMatrix*p; }', fragmentShader: `varying vec3 vP; void main(){ ${holes} gl_FragColor=vec4(${k}); }` }), solid = mat('0.,0.,0.,1.');
  const leafy = mat('1.,0.,0.,1.', 'vec3 q=floor(vP*2.6); if(fract(sin(dot(q,vec3(12.99,78.23,37.72)))*4375.85)<.75) discard;'); leafy.side = THREE.FrontSide; // one layer of gaps a crown
  const cloth = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, color: 0 }), cloths = new Map(); let P = null, map = null, age = 9, tick = 0; const M = new THREE.Matrix4(), q = new THREE.Quaternion(), s = V3(), p = V3(), e = V3(), x = V3(), y = V3(), d = V3(0, 1, 0), c = V3(), UP = V3().set(0.001, 0, 1);
  const make = () => { const I = (g, m, n) => { const o = new THREE.InstancedMesh(g, m, n); o.frustumCulled = false; o.count = 0; o.instanceMatrix.setUsage(THREE.DynamicDrawUsage); scene.add(o); return o; }; P = { ball: I(new THREE.IcosahedronGeometry(1, 2), solid, CAP.ball), rod: I(new THREE.CylinderGeometry(1, 1, 1, 7, 1), solid, CAP.rod), box: I(new THREE.BoxGeometry(2, 2, 2), solid, CAP.box), leaf: I(new THREE.IcosahedronGeometry(1, 2), leafy, CAP.leaf) }; };
  function fit(n) { if (map?.width === n) return; free(); const o = { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false }; map = new THREE.WebGLRenderTarget(n, n, { ...o, format: THREE.RedFormat, type: THREE.UnsignedByteType }); map.depthTexture = new THREE.DepthTexture(n, n, THREE.UnsignedIntType); U.tRain.value = map.depthTexture; U.tRainK.value = map.texture; }
  function free() { if (!map) return; map.depthTexture.dispose(); map.dispose(); map = null; }
  const put = (k) => { const o = P[k]; if (o.count < CAP[k]) o.setMatrixAt(o.count++, M); };
  /** Everything solid within reach, as balls, rods and boxes. */
  function list() {
    for (const k in P) P[k].count = 0; const C = camera.position, far = R + 6;
    for (const o of ctx.physics.statics) {
      if (!o.enabled || o.tag === 'panther' || o.tag === 'reef' || (o.cam === false && !o.bridge)) continue; const b = o.bb; if (!b || b.min.x > C.x + far || b.max.x < C.x - far || b.min.z > C.z + far || b.max.z < C.z - far || b.max.y < C.y - 30 || b.min.y > C.y + 34) continue;
      if (o.type === 'capsule') { const w = Math.max(o.r, o.r2 ?? 0); if (w < 0.32) continue; // boughs only: twigs drip
        e.subVectors(o.b, o.a); const l = e.length(); if (l < 0.05) continue; q.setFromUnitVectors(p.set(0, 1, 0), e.divideScalar(l)); const m = (o.r + (o.r2 ?? o.r)) / 2; M.compose(p.addVectors(o.a, o.b).multiplyScalar(0.5), q, s.set(m, l + m, m)); put('rod'); continue; }
      const fd = o.type === 'field'; if (fd) { b.getCenter(p); b.getSize(s).multiplyScalar(0.42); } else { p.copy(o.c); s.copy(o.radii || o.half || s.setScalar(o.r)); } if (Math.max(s.x, s.y, s.z) < 0.15) continue; q.identity(); if (o.qi) q.copy(o.qi).invert(); M.compose(p, q, s); put(o.type === 'box' ? 'box' : 'ball');
    }
    q.identity(); for (const k of crowns(ctx)) { if (Math.abs(k[0] - C.x) > far + k[3] || Math.abs(k[2] - C.z) > far + k[5]) continue; M.compose(p.set(k[0], k[1], k[2]), q, s.set(k[3] * 0.8, k[4] * 0.8, k[5] * 0.8)); put('leaf'); }
    for (const k in P) P[k].instanceMatrix.needsUpdate = true;
    for (const m of ctx.rainRoofs || []) { let o = cloths.get(m); if (!o) { cloths.set(m, (o = new THREE.Mesh(m.geometry, cloth))); o.matrixAutoUpdate = false; o.frustumCulled = false; scene.add(o); } m.updateWorldMatrix(true, false); o.matrix.copy(m.matrixWorld); }
  }
  /** The plants around the view, leaf by leaf (grass is too fine for this picture), as sunmaps.js lists them for their own shadows. */
  function leaves() { const N = ctx.sunmaps?.near?.scene; if (!N) return; const off = []; for (const m of N.children) if (m.visible && !/^flora/.test(m.name)) { m.visible = false; off.push(m); } r.render(N, cam); for (const m of off) m.visible = true; }
  return { uniforms: U, get size() { return map?.width || 0; }, list: () => P && Object.fromEntries(Object.entries(P).map(([k, o]) => [k, o.count])),
    update(dt, vel, on) {
      const n = on ? ctx.quality.rainMap || 512 : 0; if (!n) { if (U.uRainOn.value) { U.uRainOn.value = 0; U.tRain.value = U.tRainK.value = null; free(); } return; } if (!P) make(); fit(n); const first = !U.uRainOn.value; age += dt;
      if (first || age > 0.3) { age = 0; list(); } if (!first && tick++ % 3) return; // aimed anew every third frame: the wind turns slowly
      d.copy(vel).normalize().negate(); x.crossVectors(UP, d).normalize(); y.crossVectors(d, x); const t = (2 * R) / n, C = camera.position, a = C.dot(x), b = C.dot(y); c.copy(C).addScaledVector(x, Math.round(a / t) * t - a).addScaledVector(y, Math.round(b / t) * t - b).addScaledVector(d, D);
      cam.updateProjectionMatrix(); cam.matrix.makeBasis(x, y, d).setPosition(c); cam.matrixWorld.copy(cam.matrix); cam.matrixWorldInverse.copy(cam.matrix).invert(); U.uRainM.value.copy(BIAS).multiply(cam.projectionMatrix).multiply(cam.matrixWorldInverse); U.uRainI.value.copy(U.uRainM.value).invert();
      const o = r.getRenderTarget(), S = r.shadowMap, su = S.autoUpdate, sn = S.needsUpdate, al = r.getClearAlpha(); S.autoUpdate = S.needsUpdate = false; r.setRenderTarget(map); r.setClearAlpha(0); r.clear(); r.render(scene, cam); leaves(); r.setClearAlpha(al); S.autoUpdate = su; S.needsUpdate = sn; r.setRenderTarget(o); U.uRainOn.value = 1;
    } };
}
