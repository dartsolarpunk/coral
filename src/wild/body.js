// Bodies of the wild animals: baked skinned meshes (assets/wild-*.bin, made by tools/bake-wild.py), their coat shader and detail textures.
// loadSpecies(ctx, name) -> species (shared geometry). makeBody(ctx, species) -> one animal: {group, bone, rest, set:{fold,gone,tint,wet}, setLOD(i), dispose}
import * as THREE from 'three';
import { patch } from '../core/shaderlib.js';

const LODS = 3, cache = new Map();
export async function loadSpecies(ctx, name) {
  if (cache.has(name)) return cache.get(name); let buf = await ctx.asset(`wild-${name}.bin`); if (ArrayBuffer.isView(buf)) buf = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  const jl = new DataView(buf).getUint32(0, true), head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, jl))), base = 4 + jl, R = head.bones.map((b) => Math.hypot(b[2], b[3], b[4])), rad = Math.max(...R) + 0.7;
  const geos = head.lods.map((l) => {
    const g = new THREE.BufferGeometry(), at = (k, T, n, norm) => g.setAttribute(k[0], new THREE.BufferAttribute(new T(buf, base + l[k[1]], l.n * n), n, norm)); at(['position', 'pos'], Int16Array, 4, true); at(['normal', 'nor'], Int8Array, 4, true); at(['skinIndex', 'ski'], Uint8Array, 4); at(['skinWeight', 'skw'], Uint8Array, 4, true); at(['aCol', 'col'], Uint8Array, 4, true); at(['aAux', 'aux'], Uint8Array, 4, true); if (l.piv !== undefined) at(['aPiv', 'piv'], Int16Array, 4, true);
    g.setIndex(new THREE.BufferAttribute(new Uint16Array(buf, base + l.idx, l.tris * 3), 1)); g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), rad); g.userData.scale = l.scale; g.userData.tris = l.tris; return g; });
  const sp = { name, bones: head.bones, index: Object.fromEntries(head.bones.map((b, i) => [b[0], i])), geos, rad, head }; cache.set(name, sp); return sp;
}

// ---------------------------------------------------------------- textures, drawn in code: height tiles for bristles, scales and body feathers, and strands for the hair cards
const tex = (d, w, h, wrap = true) => { const t = new THREE.DataTexture(d, w, h); t.wrapS = t.wrapT = wrap ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.generateMipmaps = true; t.anisotropy = 4; t.needsUpdate = true; return t; };
function bristleTile(r, S = 256) { const h = new Float32Array(S * S); for (let i = 0; i < 5200; i++) { const x0 = r() * S, y0 = r() * S, L = 26 + r() * 44, a = (r() - 0.5) * 0.5, v = 0.3 + r() * 0.7; for (let s = 0; s < L; s++) { const x = (x0 + s) & (S - 1), yy = y0 + a * s, y = Math.floor(yy), f = yy - y, e = v * Math.sin((Math.PI * (s + 1)) / (L + 1)) ** 0.6, p = (y & (S - 1)) * S + x, q = ((y + 1) & (S - 1)) * S + x; h[p] = Math.max(h[p], e * (1 - f)); h[q] = Math.max(h[q], e * f); } } return h; }
/** pebbled hide: jittered cells, each a small dome with a groove round it. big = how many across */
function scaleTile(r, S = 256, n = 24, long = 1) { const m = Math.round(n / long), P = []; for (let j = 0; j < n; j++) for (let i = 0; i < m; i++) P.push([(i + (j % 2) * 0.5 + 0.05 + r() * 0.9) / m, (j + 0.05 + r() * 0.9) / n, 0.7 + r() * 0.3]); const h = new Float32Array(S * S); for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { const u = x / S, v = y / S, gi = Math.floor(u * m), gj = Math.floor(v * n); let a = 9, b = 9, k = 1; for (let dj = -2; dj <= 2; dj++) for (let di = -2; di <= 2; di++) { const p = P[((gj + dj + n) % n) * m + ((gi + di + m) % m)]; let dx = Math.abs(p[0] - u), dy = Math.abs(p[1] - v); dx = Math.min(dx, 1 - dx) * m; dy = Math.min(dy, 1 - dy) * n; const d = Math.hypot(dx, dy); if (d < a) { b = a; a = d; k = p[2]; } else if (d < b) b = d; } const e = Math.min(1, (b - a) / 0.42); h[y * S + x] = k * Math.sqrt(e) * (1 - 0.25 * a); } return h; }
function featherTile(r, S = 256, n = 9) { const h = new Float32Array(S * S); for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { let best = 0; const v = (y / S) * n * 1.6, row = Math.floor(v); for (let k = 0; k < 3; k++) { const R = row - k, u = (x / S) * n + (((R % 2) + 2) % 2) * 0.5, c = Math.round(u), dx = (u - c) * 2, t = v - R; const edge = 2.1 - dx * dx * 1.1; if (t < edge) { const q = 1 - t / edge; best = 0.35 + 0.65 * (t / edge) - 0.35 * Math.abs(dx) + 0.10 * Math.sin((x * 1.7 + t * 34) * 1.3) * (1 - q); break; } } h[y * S + x] = Math.max(0, best); } return h; }
const packH = (h, S) => { const d = new Uint8Array(S * S * 4); for (let i = 0; i < S * S; i++) { d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = h[i] * 255; d[i * 4 + 3] = 255; } return tex(d, S, S); };
function strandCard(r, W = 128, H = 128) { const a = new Float32Array(W * H), c = new Float32Array(W * H); for (let i = 0; i < 30; i++) { const x0 = W * (0.12 + 0.76 * r()), bend = (r() - 0.5) * W * 0.5, len = H * (0.55 + 0.43 * r()), wd = 2.0 + r() * 1.8, v = 0.55 + r() * 0.45; for (let y = 0; y < len; y++) { const t = y / len, x = x0 + bend * t * t + (x0 - W / 2) * 0.25 * t, w = wd * (1 - t * 0.75); for (let q = Math.floor(x - 2.5); q <= x + 2.5; q++) { if (q < 0 || q >= W) continue; const k = Math.max(0, 1 - Math.abs(q - x) / w); const p = y * W + q; if (k > a[p]) { a[p] = k; c[p] = v; } } } } const d = new Uint8Array(W * H * 4); for (let i = 0; i < W * H; i++) { d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = (c[i] || 0.7) * 255; d[i * 4 + 3] = Math.min(1, a[i] * 1.9) * 255; } return tex(d, W, H, false); }
let T = null; const textures = (ctx) => (T ||= (() => { const r = ctx.rng(4321); return { bristle: packH(bristleTile(r), 256), scale: packH(scaleTile(r), 256), feather: packH(featherTile(r), 256), strand: strandCard(r) }; })());

/** detail: tile, tiles per metre, bump depth in metres; rough; legY = below this the hair runs down the leg */
const COAT = {
  boar: { tile: 'bristle', rep: 4.2, bump: 0.0045, rough: 0.82, legY: 0.36, body: 0, spec: 0.35, trans: 0.25 },
  dragon: { tile: 'scale', rep: 5.2, bump: 0.0062, rough: 0.64, legY: -9, body: 0, spec: 0.6, trans: 0 },
  eagle: { tile: 'feather', rep: 9, bump: 0.0014, rough: 0.72, legY: -9, body: 1, spec: 0.4, trans: 0.5 },
  falcon: { tile: 'feather', rep: 15, bump: 0.0009, rough: 0.68, legY: -9, body: 1, spec: 0.4, trans: 0.5 },
};
const VERT = /* glsl */`attribute vec4 aCol,aAux; varying vec4 vCol; varying vec3 vRest,vRestN; varying vec3 vAux; uniform float uScale,uFold;
#ifdef FEATHERS
attribute vec4 aPiv; void furl(inout vec3 p,inout vec3 n){ float a=aPiv.w*4.*uFold; if(abs(aPiv.w)<.0002) return; float c=cos(a),s=sin(a); vec3 q=p-aPiv.xyz*uScale; q.xz=vec2(c*q.x+(-s)*(q.z),s*q.x+c*q.z); q.y+=aPiv.w*0.; p=q+aPiv.xyz*uScale; n.xz=vec2(c*n.x-s*n.z,s*n.x+c*n.z); }
#endif
`;
const BEGIN = 'vec3 rp=position*uScale; vec3 rn=normal;\n#ifdef FEATHERS\nfurl(rp,rn);\n#endif\n';
export function makeMaterial(ctx, name) {
  const K = COAT[name], X = textures(ctx), U = ctx.uniforms, u = { uScale: { value: 1 }, uFold: { value: 0 }, uGone: { value: 0 }, uTint: { value: new THREE.Color(1, 1, 1) }, uMud: { value: 0 }, uYoung: { value: 0 }, tDet: { value: X[K.tile] }, tHair: { value: X.strand }, uSunDirW: U.uSunDir, uSunColW: U.uSunColor, uNightW: U.uNight }, feathers = K.body === 1;
  const mat = new THREE.MeshStandardMaterial({ roughness: K.rough, side: THREE.DoubleSide, envMapIntensity: 0.9 }); mat.defines = { ...(mat.defines || {}), ...(feathers ? { FEATHERS: 1 } : {}) };
  patch(mat, 'wild' + name, u, (s) => {
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\n' + VERT).replace('#include <beginnormal_vertex>', BEGIN + 'vec3 objectNormal=rn; vRest=position*uScale; vRestN=normal; vCol=aCol; vAux=vec3(floor(aAux.x*255.+.5),aAux.yz);').replace('#include <begin_vertex>', 'vec3 transformed=rp;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
      varying vec4 vCol; varying vec3 vRest,vRestN,vAux; uniform sampler2D tDet,tHair; uniform vec3 uTint,uSunDirW,uSunColW; uniform float uGone,uNightW,uMud,uYoung; float wMat,wDet,wAO; 
      float det(vec3 p,vec3 n){ vec3 w=pow(abs(n),vec3(4.)); w/=w.x+w.y+w.z; float leg=${K.legY > -5 ? `smoothstep(${(K.legY + 0.08).toFixed(2)},${(K.legY - 0.04).toFixed(2)},p.y)` : '0.'}; p*=${K.rep.toFixed(2)}; float side=${K.legY > -5 ? 'mix(texture2D(tDet,vec2(p.z,p.y+p.z*.3)).x,texture2D(tDet,vec2(p.y,p.z)).x,leg)' : feathers ? 'texture2D(tDet,vec2(p.y,-p.z)).x' : 'texture2D(tDet,p.zy).x'}; return side*w.x+texture2D(tDet,${feathers ? 'vec2(p.x,-p.z)' : 'p.zx'}).x*w.y+texture2D(tDet,p.xy).x*w.z; }
      vec3 bumpN(vec3 vp,vec3 n,float h){ vec3 sx=dFdx(vp),sy=dFdy(vp),r1=cross(sy,n),r2=cross(n,sx); float d=dot(sx,r1); vec3 g=sign(d)*(dFdx(h)*r1+dFdy(h)*r2); return normalize(abs(d)*n-g); }`)
      .replace('#include <map_fragment>', `
        wMat=floor(vAux.x+.5); wAO=vCol.a; vec3 cc=vCol.rgb*vCol.rgb; if(uGone>0.){ vec3 gq=floor(vRest*90.); if(fract(sin(dot(gq,vec3(12.99,78.2,37.7)))*43758.5)<uGone) discard; }
        if(wMat==4.){ vec4 hr=texture2D(tHair,vAux.yz); if(hr.a<.42) discard; wDet=hr.x; cc*=.72+.55*hr.x; }
        else if(wMat==5.){ float q=abs(vAux.y-.5)*2.; float barb=.5+.5*sin((vAux.z*1.+q*.16)*230.); float fw=clamp(1.-fwidth(vAux.z)*90.,0.,1.); wDet=.6+.4*mix(.5,barb,fw); cc*=mix(1.,.80+.32*wDet,1.)*(1.-.28*smoothstep(.75,1.,q)); cc*=mix(.62,1.,smoothstep(.0,.07,q)); ${name === 'falcon' ? 'cc*=1.-.42*smoothstep(.35,.75,.5+.5*sin(vAux.z*46.))*smoothstep(.1,.3,vAux.z);' : ''} }
        else if(wMat==3.) wDet=1.;
        else { wDet=det(vRest,normalize(vRestN)); if(wMat==0.||wMat==6.) cc*=${feathers ? '.80+.30*wDet' : name === 'dragon' ? '.42+.80*wDet' : '.62+.62*wDet'}; else if(wMat==1.) cc*=.85+.2*wDet; }
        ${name === 'boar' ? "if(uYoung>.5){ if(wMat==2.&&vRest.y>.45) discard; if(wMat==0.||wMat==4.){ float st=smoothstep(-.1,.45,sin(vRest.y*44.+sin(vRest.z*5.)*.9))*smoothstep(.46,.52,vRest.y)*smoothstep(.45,.33,vRest.z); cc=mix(cc*.8,vec3(.52,.36,.19)*(.6+.5*wDet),st*.8); } } // piglets: pale stripes, no tusks" : name === 'eagle' ? 'if(uYoung>.5) cc=mix(cc,vec3(.12,.085,.06),smoothstep(.35,.6,min(cc.r,cc.b))); // the white head comes with age' : ''}
        if(wMat!=3.) { cc*=uTint; cc=mix(cc,vec3(.085,.060,.040)*(.6+.7*wDet),uMud*smoothstep(.62,.30,vRest.y)*.85); } cc*=mix(.55,1.,wAO); diffuseColor.rgb=cc;`)
      .replace('#include <roughnessmap_fragment>', `float roughnessFactor=wMat==3.?.06:wMat==2.?.34:wMat==1.?.5:clamp(roughness*(1.18-.36*wDet)-uMud*.25*smoothstep(.6,.3,vRest.y),.2,1.);`)
      .replace('#include <normal_fragment_maps>', `if(wMat==4.) normal*=faceDirection;
#include <normal_fragment_maps>
        if(wMat==0.||wMat==6.||wMat==1.){ float far=smoothstep(16.,5.,length(vViewPosition)); if(far>0.) normal=bumpN(-vViewPosition,normal,wDet*${K.bump.toFixed(5)}*far*(wMat==1.?.35:1.)); }`)
      .replace('#include <aomap_fragment>', `#include <aomap_fragment>
        { reflectedLight.indirectDiffuse*=wAO; reflectedLight.directDiffuse*=mix(1.,wAO,.3); reflectedLight.indirectSpecular*=wAO*wAO*${K.spec.toFixed(2)}; if(wMat!=3.&&wMat!=2.) reflectedLight.directSpecular*=${K.spec.toFixed(2)};
          float back=max(0.,-dot(inverseTransformDirection(normal,viewMatrix),uSunDirW)); if(wMat==5.||wMat==4.) totalEmissiveRadiance+=diffuseColor.rgb*back*${K.trans.toFixed(2)}*uSunColW*(1.-uNightW*.9); float fr=pow(1.-saturate(dot(normal,normalize(vViewPosition))),3.); totalEmissiveRadiance+=diffuseColor.rgb*(.05+.10*uNightW)+vec3(.10,.14,.2)*fr*uNightW*.25; if(wMat==3.) totalEmissiveRadiance+=vCol.rgb*vCol.rgb*(.25+1.6*uNightW); }`);
  });
  ctx.weatherize?.(mat, { snow: 0.35, wet: 0.8 });
  const dep = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, side: THREE.DoubleSide }); if (feathers) dep.defines = { ...(dep.defines || {}), FEATHERS: 1 };
  patch(dep, 'wildD' + name, u, (s) => { s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\n' + VERT).replace('#include <begin_vertex>', BEGIN + 'vec3 transformed=rp; vAux=vec3(floor(aAux.x*255.+.5),aAux.yz);'); s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vAux; uniform sampler2D tHair; uniform float uGone;').replace('#include <map_fragment>', 'if(uGone>.6) discard; if(abs(vAux.x-4.)<.3&&texture2D(tHair,vAux.yz).a<.42) discard;'); });
  return { mat, dep, u };
}

export function makeBody(ctx, sp, { scale = 1 } = {}) {
  const bones = sp.bones.map((b) => { const o = new THREE.Bone(); o.name = b[0]; return o; }), bone = {}, rest = {}; sp.bones.forEach((b, i) => { const p = b[1] ? sp.bones[sp.index[b[1]]] : null; bones[i].position.set(b[2] - (p ? p[2] : 0), b[3] - (p ? p[3] : 0), b[4] - (p ? p[4] : 0)); if (p) bones[sp.index[b[1]]].add(bones[i]); bone[b[0]] = bones[i]; rest[b[0]] = new THREE.Vector3(b[2], b[3], b[4]); });
  const group = new THREE.Group(); group.name = 'wild-' + sp.name; group.scale.setScalar(scale); group.add(bones[0]); group.updateMatrixWorld(true); const skeleton = new THREE.Skeleton(bones), { mat, dep, u } = makeMaterial(ctx, sp.name);
  const mesh = new THREE.SkinnedMesh(sp.geos[0], mat); mesh.bind(skeleton, new THREE.Matrix4()); mesh.receiveShadow = true; mesh.frustumCulled = true; mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(), sp.rad); group.add(mesh);
  const sg = new THREE.BufferGeometry(), sl = sp.geos[1]; for (const k in sl.attributes) sg.setAttribute(k, sl.attributes[k]); sg.setIndex(sl.index); sg.setDrawRange(0, 0); const sh = new THREE.SkinnedMesh(sg, new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false })); sh.bind(skeleton, new THREE.Matrix4()); sh.customDepthMaterial = dep; sh.castShadow = true; sh.frustumCulled = true; sh.boundingSphere = mesh.boundingSphere; group.add(sh);
  // the body and its shadow may use different levels, and each level has its own number scale
  mesh.onBeforeRender = () => { u.uScale.value = mesh.geometry.userData.scale; mat.uniformsNeedUpdate = true; }; sh.onBeforeShadow = () => { u.uScale.value = sl.userData.scale; dep.uniformsNeedUpdate = true; sg.setDrawRange(0, Infinity); }; sh.onAfterShadow = () => sg.setDrawRange(0, 0);
  let lod = -1; const setLOD = (i) => { i = Math.max(0, Math.min(LODS - 1, i)); if (i === lod) return; lod = i; mesh.geometry = sp.geos[i]; }; setLOD(0);
  return { group, bone, bones, rest, mesh, shadow: sh, u, mat, scale, setLOD, get lod() { return lod; } };
}
