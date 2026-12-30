// Plants runtime: placement, tree spring physics + colliders, cluster LOD selection, wind shaders, falling leaves.
// Everything leafy is made of CLUSTERS (a spray of ~27 leaves, a frond, a fern...). Cluster and tree data live in two float
// textures; each frame the CPU picks a LOD per group of clusters and writes one float per visible instance. That is the whole draw list.
import * as THREE from 'three';
import { clamp, lerp, smoothstep, rng, noise2 } from '../core/util.js';
import { patch, NOISE } from '../core/shaderlib.js';
import { foliageTexture, barkTextures, foliageKinds, broadTree, elderTree, palmTree, smallTree, fallenLog, LAYERS } from './trees.js';
import { giantTree } from './giants.js';
import { createGrass } from './grass.js';
import { registerLimbs, climbable, climbTop } from './limbs.js';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const TREE_W = 512, CLU_W = 1024; // data texture widths

// ---- the bend, once in JS and once in GLSL. p' = p + B h^2, tilted so branches rotate with the trunk. B = tip offset in metres.
function bendPoint(p, bx, by, bz, H, Bx, Bz) { const y = Math.max(0, p.y - by), h = Math.min(y / H, 1.25), dx = Bx * h * h, dz = Bz * h * h, k = (2 * h) / H, ox = p.x - bx, oz = p.z - bz; p.x += dx; p.z += dz; p.y -= k * (Bx * ox + Bz * oz) + ((Bx * Bx + Bz * Bz) * 0.6667 * h * h * h) / H; return p; }
const SWAY = /* glsl */`
uniform highp sampler2D uTreeTex; uniform float uTime;
vec4 treeRow(int i,int k){ return texelFetch(uTreeTex,ivec2(i,k),0); }
vec3 treeBend(vec3 p, vec4 b, vec2 B){ float y=max(p.y-b.y,0.), h=min(y/b.w,1.25); vec2 d=B*h*h, o=p.xz-b.xz; return vec3(p.x+d.x, p.y-2.*h/b.w*dot(B,o)-dot(B,B)*.6667*h*h*h/b.w, p.z+d.y); }
vec3 limbSway(vec4 w, vec2 W, float shake){ float l=length(W), a=l*.010+shake*.10, t=uTime; vec3 r;
  r.xz=w.x*(W*.008+a*vec2(sin(t*1.7+w.y),cos(t*1.45+w.y*1.3))) + w.z*(W*.014+a*1.4*vec2(sin(t*3.1+w.w),cos(t*2.7+w.w*1.7)));
  r.y=w.x*a*1.2*sin(t*2.1+w.y*2.) + w.z*a*1.5*sin(t*3.6+w.w); return r; }
`;
const FOLIAGE_VS = SWAY + /* glsl */`
uniform highp sampler2D uCluTex; uniform vec3 uPlayer; varying float vOcc; uniform float uStrip,uDroop;
attribute float aInst; attribute vec3 aUv; attribute vec4 aLeaf;
varying vec3 vFuv; varying vec4 vFtint; flat varying float vFade; flat varying float vLh; vec3 gP,gN;
vec4 cluRow(int i,int k){ int x=i*4+k; return texelFetch(uCluTex,ivec2(x%${CLU_W},x/${CLU_W}),0); }
vec3 qrot(vec4 q,vec3 v){ return v+2.*cross(q.xyz,cross(q.xyz,v)+q.w*v); }
void foliage(){
  float ai=abs(aInst); int id=int(ai)-1; float f=fract(ai)*1.0025; vFade=aInst>0.?f:-f-1e-4;
  vec4 c0=cluRow(id,0), q=cluRow(id,1), c2=cluRow(id,2), sw=cluRow(id,3); int ti=int(c2.x+.5);
  vec4 T0=treeRow(ti,0), T1=treeRow(ti,1), T2=treeRow(ti,2), T3=treeRow(ti,3); vec2 W=T3.xy; float l=length(W);
  vec3 p=c0.xyz+qrot(q,position*c0.w), n=qrot(q,normal), rest=p; float len=aLeaf.y*c0.w, ph=aLeaf.x*43.+float(id)*1.713, fr=fract(ph*1.37);
  vLh=fract(ph*3.31+.137); float ld=vLh*.78; bool gone=vFade>=0.?ld>vFade:ld+.22<-vFade;
  if(gone||fr<uStrip*T3.z) p=c0.xyz;                                                      // dissolved by the LOD fade, or torn off by a storm
  else { float amp=len*(.05+min(l,16.)*.020+T0.z*.45); p+=n*sin(uTime*(4.5+4.*fr)+ph)*amp; p+=cross(n,vec3(0,1,0))*cos(uTime*(3.7+3.*fr)+ph*1.3)*amp*.45; p.xz+=W*.020*len; p.y-=len*(uDroop+T0.w); }
  float fx=aLeaf.w; vec2 st=W*c2.w*fx*c0.w; p.xz+=st; p.y-=dot(st,st)*.22; p.y-=uDroop*fx*c2.w*14.*c0.w; sw.z*=fx; p+=limbSway(sw,W,T0.z);
  gP=treeBend(p,T1,T0.xy); vOcc=0.;
  #ifdef STANDARD
  { vec3 a=gP-cameraPosition, d=uPlayer+vec3(0.,.6,0.)-cameraPosition; float L2=dot(d,d), s=dot(a,d)/L2; vOcc=smoothstep(1.25,.45,length(a)); if(L2<64.&&s>0.&&s<.92) vOcc=max(vOcc,smoothstep(.95,.35,length(a-d*s))*.92); } // see-through where leaves hide the panther or touch the lens
  #endif
  vec3 cr=(rest-T2.xyz)/T2.w; float d=length(cr*vec3(1.,1.35,1.)); vec3 cn=normalize(cr*vec3(1.,1.3,1.)+vec3(0.,.22,0.));
  gN=normalize(n*.62+cn*.62); float ao=mix(.46,1.,smoothstep(.2,1.02,d+cr.y*.45))*aUv.z;
  float ly=aLeaf.z<2.5?aLeaf.z+c2.z*3.:aLeaf.z; vFuv=vec3(aUv.xy,ly); vFtint=vec4(c2.y,ao,fract(ph*2.17),T3.w);
}
`;
const IGN = `float ign(vec2 p){ return fract(52.9829189*fract(dot(p,vec2(.06711056,.00583715)))); }`;
const FOLIAGE_FS = /* glsl */`
uniform mediump sampler2DArray uFol; uniform float uFolS,uCold,uHeat; varying vec3 vFuv; varying vec4 vFtint; flat varying float vFade; flat varying float vLh; varying float vOcc;
${IGN}
vec4 folTex(){ if(vOcc>.02&&ign(gl_FragCoord.xy+7.)<vOcc) discard; float d=vLh*.78+ign(gl_FragCoord.xy)*.22; if(vFade>=0.?d>vFade:d<-vFade) discard; vec4 t=texture(uFol,vFuv); vec2 q=fwidth(vFuv.xy)*uFolS; t.a*=1.+.28*max(0.,log2(max(max(q.x,q.y),1e-3))); if(t.a<.46) discard; return t; }
`;

export async function createPlants(ctx) {
  const { physics, layout: L, env, scene, events, uniforms: U, camera } = ctx; let q = ctx.quality; const pause = () => new Promise((r) => setTimeout(r)); const T0 = performance.now();
  const lap = []; const mark = (n) => lap.push(n + ':' + Math.round(performance.now() - T0)); const S = q.tier === 'low' ? 256 : 512, folTex = await foliageTexture(S, pause); mark('leaves'); const bark = await barkTextures(S, pause); mark('bark'); const kinds = foliageKinds(q); await pause(); mark('kinds');

  // ================================================================ build all plants
  const plants = []; // {x,y,z,H,crown,bound,clusters,groups,barkIds,kind,...}
  const protoBark = []; const yaw0 = new THREE.Matrix4();
  const addPlant = (proto, x, y, z, yaw, s, o) => { const p = { proto, x, y, z, yaw, s, H: (o.H ?? proto.H ?? 5) * s, Bx: 0, Bz: 0, vx: 0, vz: 0, shake: 0, wx: 0, wz: 0, wl: 0, tint: 0, ...o }; plants.push(p); return p; };
  const barkOf = (proto) => { if (proto.bid === undefined) { proto.bid = protoBark.length; protoBark.push(proto.bark); } return proto.bid; };
  const cache = new Map(), memo = (k, f) => cache.get(k) || cache.set(k, f()).get(k);
  const climb = []; for (let i = 0; i < L.CLIMB_TREES.length; i++) { const t = L.CLIMB_TREES[i]; const pr = t.kind === 'giant' ? giantTree(t, 900 + i * 13) : t.kind === 'elder' ? elderTree(t) : t.kind === 'palm' ? palmTree(t, 60 + i) : broadTree(t, 20 + i * 7); barkOf(pr); climb.push(addPlant(pr, t.x, L.height(t.x, t.z), t.z, 0, 1, { kind: t.kind, H: t.h, spec: t, tint: ((i * 0.37) % 1) * 1.2 - 0.6 })); if (i % 3 === 0) await pause(); }

  mark('climb');
  // ---- where things may grow
  const R = rng(2024), P = L.PLACES, spots = L.CLIMB_TREES.map((t) => [t.x, t.z, t.kind === 'elder' ? 3.6 : t.kind === 'giant' ? 2.8 : 1.3]);
  const near = (x, z, p) => Math.hypot(x - p.x, z - p.z);
  const forest = (x, z) => clamp(Math.max(1.25 * Math.exp(-((near(x, z, P.grove) / 21) ** 2)), 1.25 * Math.exp(-((near(x, z, P.jungle) / 19) ** 2)), 0.75 * smoothstep(0.05, 0.5, noise2(x * 0.035 + 9, z * 0.035, 7)) * smoothstep(96, 80, Math.hypot(x, z))));
  const sightline = (x, z) => { const a = L.SPAWN, b = P.lookout, ux = b.x - a.x, uz = b.z - a.z, t = clamp(((x - a.x) * ux + (z - a.z) * uz) / (ux * ux + uz * uz)); return Math.hypot(x - a.x - ux * t, z - a.z - uz * t); };
  const free = (x, z, r, path = 1.9) => { if (L.pathDistance(x, z) < path + r * 0.5 || near(x, z, P.yard) < 13.5 + r || near(x, z, P.crystals) < 6.5 + r || near(x, z, P.lookout) < 7 + r || near(x, z, P.beach) < 8 + r || near(x, z, P.pond) < P.pond.r + 1.2) return false; for (const b of L.BOULDERS) if (near(x, z, b) < Math.max(b.rx, b.rz) + 0.35 + r) return false; for (const s of spots) if (Math.hypot(x - s[0], z - s[1]) < s[2] + r) return false; for (const s of L.SHARDS) if (s.where === 'ground' && near(x, z, s) < 1.6 + r) return false; return true; };
  /** Scatter n of something with weight(x,z) in 0..1, own radius r, ground kinds. */
  const scatter = (n, r, weight, place, { path, ground = 'grass', box = 96 } = {}) => { let got = 0; for (let i = 0; i < n * 60 && got < n; i++) { const x = R.range(-box, box), z = R.range(-box, box); if (R() > weight(x, z) || !free(x, z, r, path)) continue; const sf = L.surface(x, z); if (!ground.includes(sf)) continue; spots.push([x, z, r]); place(x, L.height(x, z), z, got++); } return got; };
  const area = (p, rad) => (x, z) => Math.exp(-((near(x, z, p) / rad) ** 2));
  const counts = { trees: 0, palms: 0, bush: 0, fern: 0, banana: 0, ear: 0, logs: 0 };
  const forms = [0, 1, 2, 3, 4, 5].map((i) => smallTree(i % 4, 300 + i * 11)); forms.forEach(barkOf); await pause();
  counts.trees = scatter(124, 1.25, (x, z) => (sightline(x, z) < 4.5 ? 0 : forest(x, z) ** 1.3), (x, y, z) => { const f = R.pick(forms), s = R.range(0.8, 1.2), yaw = R() * 6.28; addPlant(f, x, y, z, yaw, s, { kind: 'small', tint: R.range(-1, 1) }); });
  const minis = [palmTree({ h: 5.2, r: 0.13, lean: 0.16 }, 401, 15), palmTree({ h: 3.4, r: 0.13, lean: 0.1 }, 402, 14), palmTree({ h: 1.0, r: 0.14, lean: 0.05 }, 403, 11)]; minis.forEach((m, i) => { m.H = [5.2, 3.4, 1.0][i]; m.R = 0.12; barkOf(m); });
  counts.palms = scatter(20, 1.4, (x, z) => (sightline(x, z) < 5 ? 0 : 0.9 * smoothstep(66, 80, Math.hypot(x, z))), (x, y, z, i) => { const m = minis[i % 3], s = R.range(0.85, 1.15), yaw = R() * 6.28; addPlant(m, x, y, z, yaw, s, { kind: 'mini', tint: R.range(-0.6, 0.8), H: Math.max(m.H, 2.4) }); }, { ground: 'grass sand' });
  counts.logs = 0; const logs = [fallenLog(5), fallenLog(9)]; logs.forEach(barkOf);
  scatter(7, 2.6, (x, z) => forest(x, z), (x, y, z, i) => { const l = logs[i % 2], yaw = R() * 3.14, c = Math.cos(yaw), s = Math.sin(yaw), h = l.L * 0.45, ya = L.height(x - c * h, z + s * h), yb = L.height(x + c * h, z - s * h); if (Math.abs(ya - yb) > 1.6) return; counts.logs++; addPlant(l, x, (ya + yb) / 2, z, yaw, 1, { kind: 'log', H: 50, pitch: Math.atan2(yb - ya, 2 * h) }); physics.addStatic({ type: 'capsule', a: V(x - c * h, ya + l.R * 0.7, z + s * h), b: V(x + c * h, yb + l.R * 0.7, z - s * h), r: l.R, r2: l.R * 0.8 }, { tag: 'log', walkable: true }); });
  const nBark = plants.length;
  // undergrowth prototypes: only clusters
  const tiny = (list, far, H, r) => ({ H, crown: [0, -0.15 * H, 0, r], bound: [0, H * 0.5, 0, r * 1.15], S: { groups: [{ list, p: V(0, H * 0.45, 0), r: r * 1.1, far }] } });
  const bushes = [0, 1, 2, 3].map((k) => { const r = rng(500 + k), sp = [2, 2, 1, 0][k], list = []; const n = 6; for (let i = 0; i < n; i++) { const a = i * 2.4, d = i ? r.range(0.32, 0.62) : 0; const up = V(Math.cos(a) * d * 1.7, 1, Math.sin(a) * d * 1.7).normalize(); list.push({ kind: 'broad', p: V(Math.cos(a) * d, 0.18 + (i ? r.range(0, 0.3) : 0.52), Math.sin(a) * d), q: new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), up), s: r.range(0.72, 0.95), sway: [0, 0, 0.25, r() * 6], species: sp }); } if (k < 2) list.push({ kind: 'flower', p: V(0, 0.42, 0), q: new THREE.Quaternion(), s: 1.12, sway: [0, 0, 0.25, 1], species: 0 }); return tiny(list, { kind: 'broad', p: V(0, 0.55, 0), q: new THREE.Quaternion(), s: 0.88, sway: [0, 0, 0.2, 0], species: sp }, 1.3, 1.25); });
  const solo = (kind, H, r, s = 1) => tiny([{ kind, p: V(0, -0.04, 0), q: new THREE.Quaternion(), s, sway: [0, 0, 0.12, 0], species: 0 }], null, H, r); const protoFern = solo('fern', 0.9, 1.1), protoBan = solo('banana', 2, 1.9), protoEar = solo('ear', 1.2, 1.3);
  const FLOWER_TINTS = [0, 1, 2, 3];
  counts.bush = scatter(70, 0.9, (x, z) => { const pd = L.pathDistance(x, z); return Math.max(0.5 * forest(x, z), pd < 6 ? 0.55 : 0.1); }, (x, y, z, i) => addPlant(bushes[i % 4], x, y, z, R() * 6.28, R.range(0.75, 1.3), { kind: 'bush', tint: R.range(-0.8, 0.8), flower: R.pick(FLOWER_TINTS) }), { path: 2 });
  counts.fern = scatter(105, 0.55, (x, z) => Math.max(area(P.jungle, 20)(x, z), 0.8 * area(P.grove, 22)(x, z), 0.25 * forest(x, z), 0.3 * area(P.pond, 19)(x, z)), (x, y, z) => addPlant(protoFern, x, y, z, R() * 6.28, R.range(0.7, 1.35), { kind: 'fern', tint: R.range(-1, 1) }));
  counts.banana = scatter(22, 1.0, (x, z) => Math.max(area(P.jungle, 17)(x, z), 0.7 * area(P.pond, 18)(x, z), 0.35 * area(P.grove, 20)(x, z)), (x, y, z) => addPlant(protoBan, x, y, z, R() * 6.28, R.range(0.8, 1.35), { kind: 'banana', tint: R.range(-0.5, 0.8) }), { path: 2.4 });
  counts.ear = scatter(34, 0.6, (x, z) => Math.max(area(P.pond, 17)(x, z), 0.8 * area(P.jungle, 18)(x, z), 0.4 * area(P.elder, 11)(x, z)), (x, y, z) => addPlant(protoEar, x, y, z, R() * 6.28, R.range(0.7, 1.25), { kind: 'ear', tint: R.range(-0.8, 0.6) })); await pause();

  mark('scatter');
  // ================================================================ pack into textures
  const N = plants.length; let nClu = 0, nGrp = 0; for (const p of plants) { for (const g of p.proto.S.groups) { nClu += g.list.length + (g.far ? 1 : 0); nGrp++; } }
  const cluH = Math.ceil((nClu * 4) / CLU_W), clu = new Float32Array(CLU_W * cluH * 4), tre = new Float32Array(TREE_W * 4 * 4); if (N > TREE_W) throw new Error('too many plants');
  const gx = new Float32Array(nGrp), gy = new Float32Array(nGrp), gz = new Float32Array(nGrp), gr = new Float32Array(nGrp), gStart = new Int32Array(nGrp), gCount = new Uint8Array(nGrp), gFar = new Int32Array(nGrp).fill(-1), gs = new Float32Array(nGrp); const gKind = new Array(nGrp); const kindNames = Object.keys(kinds), cap = Object.fromEntries(kindNames.map((k) => [k, [0, 0]])); const cKind = new Array(nClu);
  const STREAM = { broad: 0, palm: 0.075, fern: 0.02, banana: 0.03, ear: 0.015, flower: 0, vine: 0.05 };
  let ci = 0, gi = 0; const qy = new THREE.Quaternion(), qa = new THREE.Quaternion(), pv = V(), r3 = rng(9);
  const put = (c, p, ti) => { pv.copy(c.p).applyQuaternion(qy).multiplyScalar(p.s); qa.copy(qy).multiply(c.q); const o = ci * 16; clu.set([p.x + pv.x, p.y + pv.y, p.z + pv.z, c.s * p.s, qa.x, qa.y, qa.z, qa.w, ti, c.kind === 'flower' ? 10 + p.flower : clamp(p.tint * 0.7 + r3.range(-0.35, 0.35) + (c.tint ?? 0) * 2, -2.4, 1.2), c.species, STREAM[c.kind], c.sway[0] * p.s, c.sway[1], c.sway[2] * p.s, c.sway[3] + p.yaw], o); cKind[ci] = c.kind; return ci++; };
  plants.forEach((p, ti) => { qy.setFromAxisAngle(V(0, 1, 0), p.yaw); const cr = pv.set(...p.proto.crown || [0, 1, 0, 1]).applyQuaternion(qy).multiplyScalar(p.s).clone(), b = pv.set(...p.proto.bound || [0, 0.5, 0, 3]).applyQuaternion(qy).multiplyScalar(p.s).clone(); const crR = (p.proto.crown?.[3] ?? 1) * p.s; p.bx = p.x + b.x; p.by = p.y + b.y; p.bz = p.z + b.z; p.br = (p.proto.bound?.[3] ?? 3) * p.s + 1;
    p.g0 = gi; for (const g of p.proto.S.groups) { pv.copy(g.p).applyQuaternion(qy).multiplyScalar(p.s); gx[gi] = p.x + pv.x; gy[gi] = p.y + pv.y; gz[gi] = p.z + pv.z; gr[gi] = g.r * p.s; gKind[gi] = kinds[g.list[0].kind]; gs[gi] = (p.kind === 'giant' ? 1.3 : 1) / Math.max(0.5, g.list[0].s * p.s); gStart[gi] = ci; gCount[gi] = g.list.length; for (const c of g.list) { put(c, p, ti); cap[c.kind][0]++; } if (g.far) { gFar[gi] = put(g.far, p, ti); cap[g.far.kind][1]++; } gi++; } p.g1 = gi;
    tre.set([p.x, p.y, p.z, p.H], (TREE_W + ti) * 4); tre.set([p.x + cr.x, p.y + cr.y, p.z + cr.z, crR], (TREE_W * 2 + ti) * 4); tre.set([0, 0, p.kind === 'broad' || p.kind === 'small' || p.kind === 'elder' || p.kind === 'giant' ? 1 : p.kind === 'bush' ? 0.6 : 0, r3()], (TREE_W * 3 + ti) * 4); });
  const fTex = (d, w, h) => { const t = new THREE.DataTexture(d, w, h, THREE.RGBAFormat, THREE.FloatType); t.needsUpdate = true; return t; }; const cluTex = fTex(clu, CLU_W, cluH), treeTex = fTex(tre, TREE_W, 4);

  // ================================================================ materials
  const uni = { uTreeTex: { value: treeTex }, uCluTex: { value: cluTex }, uFol: { value: folTex }, uFolS: { value: S }, uStrip: { value: 0 }, uDroop: { value: 0 }, uCold: { value: 0 }, uHeat: { value: 0 }, uTime: U.uTime, uPlayer: U.uPlayer, uBarkC: { value: bark.col }, uBarkN: { value: bark.nrm } }; ctx.foliage = { tex: folTex, kinds }; // story/isle.js grows the next island's forest from the same leaves
  const vsFol = (s) => { s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>\n${FOLIAGE_VS}`).replace('void main() {', 'void main() {\nfoliage();').replace('#include <beginnormal_vertex>', 'vec3 objectNormal=gN;').replace('#include <begin_vertex>', 'vec3 transformed=gP;'); };
  const mFol = patch(new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, roughness: 0.62, metalness: 0 }), 'foliage', uni, (s) => { vsFol(s); s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\n${FOLIAGE_FS}`)
    .replace('#include <map_fragment>', /* glsl */`vec4 ft=folTex(); vec3 lc=ft.rgb; float tn=vFtint.x;
      if(tn>9.) { int fk=int(tn-9.5); lc*=fk==0?vec3(.95,.07,.09):fk==1?vec3(1.,.42,.05):fk==2?vec3(.98,.28,.5):vec3(1.,.93,.86); }
      else { float t=clamp(tn+(vFtint.z-.5)*.5,-1.,1.); lc*=t<0.?mix(vec3(1.),vec3(.62,.80,.78),-t):mix(vec3(1.),vec3(1.38,1.12,.66),t); if(tn<-1.2) lc=mix(lc,vec3(.36,.25,.11),.75);
        if(vFtint.z>.965&&vFuv.z<8.5&&fract(vFuv.z/3.+.01)<.1) lc=mix(lc,vec3(.42,.33,.07),.6); float g=dot(lc,vec3(.3,.59,.11)); lc=mix(lc,vec3(g*1.05,g*.95,g*.72),uCold*.62); lc=mix(lc,vec3(g*1.35,g*1.12,g*.5),uHeat*.4); }
      diffuseColor.rgb=lc*vFtint.y*1.22;`)
    .replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\n normal=normalize(vNormal); nonPerturbedNormal=normal;')
    .replace('#include <lights_fragment_begin>', /* glsl */`#include <lights_fragment_begin>
      #if NUM_DIR_LIGHTS > 0
      { float nl=dot(normal,directLight.direction), thru=pow(saturate(dot(geometryViewDir,-normalize(directLight.direction+normal*.25))),4.)*2.2 + .55*saturate(.35-nl); reflectedLight.directDiffuse+=directLight.color*diffuseColor.rgb*vec3(1.25,1.2,.42)*thru*RECIPROCAL_PI*(1.-wxSnow)*(.45+.55*vFtint.y); }
      #endif`); });
  ctx.weatherize(mFol, { snow: 0.65, wet: 0.55 });
  const mFolD = patch(new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, side: THREE.DoubleSide }), 'foliageD', uni, (s) => { vsFol(s); s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\n${FOLIAGE_FS}`).replace('#include <map_fragment>', 'folTex(); if(ign(gl_FragCoord.yx+31.)<.30) discard;'); });
  const vsBark = (s, std) => { s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>\n${SWAY}\nattribute vec4 aSway,aBark; varying vec2 vBuv; varying vec4 vBark; varying vec3 vBw;`).replace('#include <begin_vertex>', `
      int ti=int(getIndirectIndex(gl_DrawID)+.5); vec4 T0=treeRow(ti,0), T1=treeRow(ti,1), T3=treeRow(ti,3); vec3 transformed=(batchingMatrix*vec4(position,1.)).xyz; vBw=transformed; batchingMatrix=mat4(1.);
      transformed=treeBend(transformed+limbSway(aSway,T3.xy,T0.z),T1,T0.xy); vBuv=uv; vBark=vec4(aBark.xyz,T3.w);`); };
  const mBark = patch(new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0 }), 'bark', uni, (s) => { vsBark(s); s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\nuniform mediump sampler2DArray uBarkC,uBarkN; varying vec2 vBuv; varying vec4 vBark; varying vec3 vBw;
      mat3 cotan(vec3 N,vec3 p,vec2 uv){ vec3 a=dFdx(p),b=dFdy(p); vec2 u=dFdx(uv),v=dFdy(uv); vec3 bp=cross(b,N),ap=cross(N,a); vec3 T=bp*u.x+ap*v.x,B=bp*u.y+ap*v.y; float m=inversesqrt(max(max(dot(T,T),dot(B,B)),1e-20)); return mat3(T*m,B*m,N); }`)
    .replace('#include <map_fragment>', /* glsl */`vec3 bu=vec3(vBuv,floor(vBark.x+.5)); vec4 bc=texture(uBarkC,bu), bn=texture(uBarkN,bu), bd=texture(uBarkN,vec3(vBuv*vec2(3.,2.63)+.37,bu.z)); bc.rgb*=.55+.9*bd.a; float mossN=vnoise(vBw.xz*2.1+vBw.y*1.3)*.55+vnoise(vBw.zy*7.)*.45; float moss=smoothstep(.42,.75,vBark.y*.85+mossN*.55-.12+(bn.a-.5)*.25);
      float mf=vnoise(vec2(vBuv.x*70.,vBuv.y*64.)); vec3 mc=mix(vec3(.034,.056,.014),vec3(.100,.135,.034),clamp(mf*.42+vnoise(vBw.xy*9.+vBw.z*7.)*.6-.05,0.,1.)); diffuseColor.rgb=mix(bc.rgb*(.86+.28*vBark.w),mc,moss*.92)*mix(.6,1.05,bc.a)*vBark.z;`)
    .replace('#include <normal_fragment_maps>', /* glsl */`roughnessFactor=mix(bn.b,.97,moss); { vec3 tn=bn.xyz*2.-1.; tn.xy=tn.xy*mix(1.1,.5,moss)+(bd.xy*2.-1.)*mix(.75,.45,moss); tn.xy+=(vec2(mf,vnoise(vBuv.yx*66.))-.5)*moss*.4; tn.z=sqrt(max(.05,1.-dot(tn.xy,tn.xy))); float fd=1.-smoothstep(25.,45.,-vViewPosition.z*-1.); normal=normalize(cotan(normal,-vViewPosition,vBuv)*vec3(tn.xy*fd,tn.z)); }\n#include <normal_fragment_maps>`); });
  // vnoise comes from NOISE inside weatherize, which is patched in after this, so declare order matters: weatherize first inserts NOISE right after <common>.
  ctx.weatherize(mBark, { snow: 1, wet: 1 });
  const mBarkD = patch(new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking }), 'barkD', uni, (s) => vsBark(s));

  // ================================================================ draw objects
  const root = new THREE.Group(); root.name = 'plants'; scene.add(root);
  let nv = 0, ni = 0; for (const [a, b] of protoBark) for (const g of [a, b]) { nv += g.attributes.position.count; ni += g.index.count; }
  const batch = new THREE.BatchedMesh(nBark, nv, ni, mBark); batch.name = 'bark'; const gid = protoBark.map((ls) => ls.map((g) => batch.addGeometry(g))); const M = new THREE.Matrix4(), Qp = new THREE.Quaternion();
  for (let i = 0; i < nBark; i++) { const p = plants[i], id = batch.addInstance(gid[p.proto.bid][0]); p.lod = 0; qy.setFromAxisAngle(V(0, 1, 0), p.yaw); if (p.pitch) qy.multiply(Qp.setFromAxisAngle(V(0, 0, 1), p.pitch)); M.compose(V(p.x, p.y, p.z), qy, V(p.s, p.s, p.s)); batch.setMatrixAt(id, M); if (id !== i) throw new Error('batch order'); }
  batch.castShadow = batch.receiveShadow = true; batch.customDepthMaterial = mBarkD; batch.frustumCulled = false; root.add(batch);
  ctx.touch?.addBatch(batch, nBark, (i, v) => { const p = plants[i]; return p.kind === 'log' ? v : bendPoint(v, p.x, p.y, p.z, p.H, p.Bx, p.Bz); }); // fine contact for tail and paws
  const lists = []; // every instanced foliage mesh
  const mkList = (geo, capacity, shadow, name) => { const g = new THREE.InstancedBufferGeometry(); for (const k in geo.attributes) g.setAttribute(k, geo.attributes[k]); g.setIndex(geo.index); g.boundingSphere = geo.boundingSphere; const at = new THREE.InstancedBufferAttribute(new Float32Array(Math.max(1, capacity)), 1); at.setUsage(THREE.DynamicDrawUsage); g.setAttribute('aInst', at); g.instanceCount = 0; const m = new THREE.Mesh(g, mFol); m.frustumCulled = false; m.name = name; const l = { m, g, at, a: at.array, n: 0, tris: geo.userData.tris, shadow };
    if (shadow) { m.castShadow = true; m.customDepthMaterial = mFolD; m.onBeforeShadow = () => { g.instanceCount = l.n; }; m.onAfterShadow = () => { g.instanceCount = 0; }; } else m.receiveShadow = true; root.add(m); lists.push(l); return l; };
  for (const k of kindNames) { const K = kinds[k], c = cap[k][0]; K.name = k; K.L = K.lod.map((g, i) => mkList(g, i === 2 && cap[k][1] ? cap[k][1] : c, false, `${k}-lod${i}`)); if (K.shadow) { const a = mkList(K.lod[K.shadow[0]], c, true, `${k}-shadow`); K.SH = [a, K.shadow[1] === K.shadow[0] ? a : mkList(K.lod[K.shadow[1]], cap[k][1] || c, true, `${k}-shadow-far`)]; } }

  // ================================================================ trees as springs + colliders (climbing contract)
  const SPRING = { giant: [0.2, 0.12, 0.03, 0.006, 0.018], elder: [0.22, 0.1, 0.05, 0.012, 0.03], broad: [0.36, 0.09, 0.2, 0.07, 0.12], palm: [0.42, 0.07, 1.5, 0.26, 0.3], small: [0.62, 0.1, 0.26, 0.12, 0.35], mini: [0.7, 0.1, 0.6, 0.2, 0.35], bush: [1.2, 0.17, 0.07, 0.25, 0.3], fern: [1.5, 0.2, 0.05, 0.3, 0.25], banana: [0.9, 0.14, 0.16, 0.2, 0.3], ear: [1.3, 0.18, 0.05, 0.25, 0.25], log: [1, 1, 0, 0, 0] }; // Hz, damping, tip metres at 10 m/s, max/H, push metres
  const sp = plants.map((p) => SPRING[p.kind]); const tmp = V(), tmp2 = V(), upv = V(0, 1, 0);
  const wooded = [];
  const trees = climb.map((p, i) => { const t = p.spec, pr = p.proto; const ref = { id: t.id, index: i, kind: t.kind, x: t.x, z: t.z, h: t.h, r: t.r, topH: pr.topH, perches: [], plant: p,
      /** Trunk axis at height fraction h01 on the bent, swaying tree (world). */
      curve(h01, out = V()) { pr.axis(h01 * t.h, out); out.x += p.x; out.y += p.y; out.z += p.z; return bendPoint(out, p.x, p.y, p.z, p.H, p.Bx, p.Bz); },
      radiusAt(h01) { return pr.radius(h01 * t.h); },
      /** dir is horizontal, strength 1 = a panther landing. */
      push(dx, dz, s = 1) { const k = sp[i]; const l = Math.hypot(dx, dz) || 1; const dv = k[4] * s * k[0] * 6.283; p.vx += (dx / l) * dv; p.vz += (dz / l) * dv; p.shake = Math.min(1.6, p.shake + 0.45 * s); if (s > 0.25) burst(p, Math.round(3 + 7 * s)); } };
    ref.caps = []; const slack = { elder: 0.4, giant: 0.4, broad: 1.3, palm: 3.3 }[t.kind];
    const capsule = (a, b, r, r2, opts, moving = true) => { const A = a.clone(), B = b.clone(); if (!moving) { return physics.addStatic({ type: 'capsule', a: A, b: B, r, r2 }, opts); } const s = physics.addStatic({ type: 'capsule', a: A, b: B, r: r + slack, r2: r2 + slack }, { ...opts, rigid: false }); s.r = r; s.r2 = r2; if (opts.rigid !== false) physics._rigidStatic(s); ref.caps.push({ s, a: a.clone(), b: b.clone() }); return s; }; // the slack only widens the broad-phase box so a bent tree stays inside it
    const at = (y, o = V()) => pr.axis(y, o).add(tmp.set(p.x, p.y, p.z)); const cuts = t.kind === 'palm' ? [-0.03, 0.22, 0.48, 0.74, 0.985] : t.kind === 'giant' ? [-0.03, 0.3, 0.65, 0.98].map((k) => k * pr.topH) : t.kind === 'elder' ? [-0.03, 0.15, 0.32, 0.46, 0.6, 0.74, 0.875] : [-0.04, 0.3, 0.6];
    for (let k = 0; k < cuts.length - 1; k++) capsule(at(cuts[k] * t.h), at(cuts[k + 1] * t.h), pr.radius(Math.max(cuts[k], 0.07) * t.h) * (k ? 1 : 1.06), pr.radius(cuts[k + 1] * t.h), { climbable: true, tag: 'tree', ref, walkable: k === cuts.length - 2 && t.kind === 'palm' });
    if (t.kind !== 'palm') capsule(at(cuts[cuts.length - 1] * t.h), at(0.9 * t.h), pr.radius(cuts[cuts.length - 1] * t.h), pr.radius(0.9 * t.h), { climbable: false, tag: 'tree', ref, walkable: false, rigid: false });
    if (t.kind === 'giant') { ref.fort = t.fort; const d = 2.72, rest = V(t.x + Math.sin(t.hatch) * d, t.deck, t.z + Math.cos(t.hatch) * d); ref.perches.push({ pos: rest.clone(), rest, r: 0.6, h: pr.topH, dir: V(Math.sin(t.hatch), 0, Math.cos(t.hatch)), len: 1, limb: false }); } // the climb ends on the fort's boards
    if (pr.lobes && (t.kind === 'elder' || t.kind === 'giant')) for (let k = 0; k < pr.lobes.a.length; k++) { const a = pr.lobes.a[k], e = pr.lobes.k[k], dir = V(Math.cos(a), 0, Math.sin(a)).applyAxisAngle(upv, 0); const f = (d, y) => V(p.x + d * dir.x, p.y + y, p.z + d * dir.z); const gy = (d) => L.height(p.x + d * dir.x, p.z + d * dir.z) - p.y; capsule(f(1.0, 1.7), f(1.35 + 1.05 * e, gy(2.4) + 0.05), 0.3, 0.26, { climbable: true, tag: 'tree', ref, walkable: false }, false); }
    const world = (v) => v.add(tmp.set(p.x, p.y, p.z)); const perchOn = (LB, s0, s1, h, big) => { const n = 3; for (let k = 0; k < n; k++) { const a = lerp(s0, s1, k / n), b = lerp(s0, s1, (k + 1) / n); capsule(world(LB.at(a, V())), world(LB.at(b, V())), LB.rad(a), LB.rad(b), { climbable: false, walkable: true, tag: 'perch', ref }); } const m = big ? 0.27 : 0.25, rest = world(LB.at(m, V())); rest.y += LB.rad(m); const e = world(LB.at(s1, V())); ref.perches.push({ pos: rest.clone(), rest, r: LB.rad(m), h, dir: V(e.x - p.x, 0, e.z - p.z).normalize(), len: (s1 - s0) * LB.len, limb: true }); };
    if (t.kind === 'palm') { const rest = at(t.h * 1.0); rest.y += 0.0; const c = rest.clone(); c.y += 0.0; const s = physics.addStatic({ type: 'ellipsoid', c: c.clone(), radii: V(0.46 + slack, 0.3 + slack, 0.46 + slack) }, { walkable: true, tag: 'perch', ref, rigid: false }); s.radii.set(0.46, 0.3, 0.46); ref.nest = { s, rest: c }; const r2 = rest.clone(); r2.y += 0.3; ref.perches.push({ pos: r2.clone(), rest: r2, r: 0.46, h: 0.95, dir: V(1, 0, 0), len: 0.9, limb: false }); }
    else { const k = t.kind === 'elder'; for (const LB of pr.perch) perchOn(LB, 0.02, k ? 0.62 : 0.56, 0.6, k); if (k) for (const LB of pr.perch2) perchOn(LB, 0.02, 0.58, 0.86, true); }
    // every branch thicker than 5 cm is a body (limbs.js); each rest point carries its sway weights so the capsules follow the drawn wood
    if (t.kind !== 'palm') { const ls = pr.S.limbs.map((LB) => ({ pts: LB.pts.map((q, i) => { const w = V(q.x + p.x, q.y + p.y, q.z + p.z); w.sw = LB.swayAt(i / (LB.pts.length - 1)); return w; }), r: LB.pts.map((_, i) => LB.rad(i / (LB.pts.length - 1))) }));
      ref.solid = registerLimbs(ctx, ref, ls, (a, o) => { const w = a.sw, T = U.uTime.value, l = p.wl, k = l * 0.01 + p.shake * 0.1; o.copy(a); if (w[0] > 1e-3 || w[2] > 1e-3) { o.x += w[0] * (p.wx * 0.008 + k * Math.sin(T * 1.7 + w[1])) + w[2] * (p.wx * 0.014 + k * 1.4 * Math.sin(T * 3.1 + w[3])); o.z += w[0] * (p.wz * 0.008 + k * Math.cos(T * 1.45 + w[1] * 1.3)) + w[2] * (p.wz * 0.014 + k * 1.4 * Math.cos(T * 2.7 + w[3] * 1.7)); o.y += w[0] * k * 1.2 * Math.sin(T * 2.1 + w[1] * 2) + w[2] * k * 1.5 * Math.sin(T * 3.6 + w[3]); } return bendPoint(o, p.x, p.y, p.z, p.H, p.Bx, p.Bz); }); }
    if (pr.roots) ref.surface = (h01, ang) => pr.radius(h01 * t.h) * pr.roots(Math.atan2(-Math.cos(ang), Math.sin(ang)), h01 * t.h); // drawn bark radius: ang as in atan2(x, z)
    return ref; });
  // the forest: every trunk is solid, and one that is strong enough for her size is a tree like the big ones: climbable, with solid branches
  for (let i = climb.length; i < nBark; i++) { const p = plants[i], pr = p.proto; if (p.kind !== 'small' && !(p.kind === 'mini' && pr.H > 2)) continue; const c = Math.cos(p.yaw), sn = Math.sin(p.yaw), S = p.s, h = pr.H * S, put = (o) => o.set(p.x + (o.x * c + o.z * sn) * S, p.y + o.y * S, p.z + (o.z * c - o.x * sn) * S);
    const rad = (h01) => pr.radius(h01 * pr.H) * S, up = climbable(rad(1 / h), h), palm = p.kind === 'mini', near0 = near(p.x, p.z, P.yard) < 26 || L.pathDistance(p.x, p.z) < 6; const ref = up ? { id: 'wood' + i, kind: 'small', x: p.x, z: p.z, h, r: rad(0.2), topH: climbTop(rad, palm ? 0.86 : 0.88), perches: [], plant: p,
      curve(h01, out = V()) { put(pr.axis(h01 * pr.H, out)); return bendPoint(out, p.x, p.y, p.z, p.H, p.Bx, p.Bz); }, radiusAt: rad, push(dx, dz, s = 1) { const k = sp[i], l = Math.hypot(dx, dz) || 1, dv = k[4] * s * k[0] * 6.283; p.vx += (dx / l) * dv; p.vz += (dz / l) * dv; p.shake = Math.min(1.6, p.shake + 0.45 * s); if (s > 0.25) burst(p, Math.round(2 + 4 * s)); } } : null;
    const cuts = [-0.04, 0.3, 0.6, 0.9]; for (let k = 0; k < 3; k++) physics.addStatic({ type: 'capsule', a: put(pr.axis(cuts[k] * pr.H, V())), b: put(pr.axis(cuts[k + 1] * pr.H, V())), r: rad(Math.max(cuts[k], 0.03)) * 1.04, r2: rad(cuts[k + 1]) }, { tag: up ? 'tree' : 'trunk', ref: ref || undefined, climbable: up, walkable: false, rigid: near0 && !k });
    if (up && !palm) ref.solid = registerLimbs(ctx, ref, pr.S.limbs.map((LB) => ({ pts: LB.pts.map((q) => put(q.clone())), r: LB.pts.map((_, j) => LB.rad(j / (LB.pts.length - 1)) * S) })), (a, o) => bendPoint(o.copy(a), p.x, p.y, p.z, p.H, p.Bx, p.Bz), { range: 5 }), wooded.push(ref); }
  const byId = new Map(trees.map((t) => [t.id, t]));
  const resolveTree = (t) => (t == null ? null : typeof t === 'number' ? trees[t] : typeof t === 'string' ? byId.get(t) : t.push ? t : byId.get(t.id) || null);
  events.on('treeShake', ({ tree, dir, strength = 1 }) => resolveTree(tree)?.push(dir?.x ?? 1, dir?.z ?? 0, strength));
  events.on('impact', ({ pos, strength = 1 }) => { if (!pos) return; for (let i = 0; i < N; i++) { const p = plants[i]; if (p.kind === 'log') continue; const d = Math.hypot(pos.x - p.x, pos.z - p.z), r = (p.spec?.r ?? 0.3) + 0.9; if (d < r && pos.y < p.y + p.H + 1) { const k = sp[i]; const dv = k[4] * Math.min(1.5, strength) * 0.6 * k[0] * 6.283 / (d + 0.01); p.vx += (p.x - pos.x) * dv; p.vz += (p.z - pos.z) * dv; p.shake = Math.min(1.5, p.shake + 0.3 * Math.min(1.5, strength)); } } });

  // ================================================================ falling leaves
  const FALL = 150, fall = { p: new Float32Array(FALL * 3), v: new Float32Array(FALL * 3), a: new Float32Array(FALL * 4), life: new Float32Array(FALL), gnd: new Float32Array(FALL), next: 0 }; const fg = new THREE.InstancedBufferGeometry(); { const pl = [-0.5, 0, 0, 0.5, 0, 0, 0.5, 0.05, 0.5, -0.5, 0.05, 0.5, 0, 0, 1]; fg.setAttribute('position', new THREE.Float32BufferAttribute([-0.09, 0, 0, 0.09, 0, 0, 0.28, 0.05, 0.36, -0.28, 0.05, 0.36, 0.22, 0.04, 0.7, -0.22, 0.04, 0.7, 0, -0.08, 1], 3)); fg.setAttribute('normal', new THREE.Float32BufferAttribute(new Array(7).fill([0, 1, 0]).flat(), 3)); fg.setAttribute('aUv', new THREE.Float32BufferAttribute([0.34, 0, 0.66, 0, 1, 0.36, 0, 0.36, 0.9, 0.7, 0.1, 0.7, 0.5, 1], 2)); fg.setIndex([0, 1, 2, 0, 2, 3, 3, 2, 4, 3, 4, 5, 5, 4, 6]); }
  const fA = new THREE.InstancedBufferAttribute(new Float32Array(FALL * 4), 4), fB = new THREE.InstancedBufferAttribute(new Float32Array(FALL * 4), 4); fA.setUsage(THREE.DynamicDrawUsage); fB.setUsage(THREE.DynamicDrawUsage); fg.setAttribute('aPos', fA); fg.setAttribute('aRot', fB); fg.instanceCount = 0;
  const mFall = patch(new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, roughness: 0.7 }), 'fall', uni, (s) => { s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>\nattribute vec4 aPos,aRot; attribute vec2 aUv; varying vec3 vFuv; varying float vK; vec3 qr(vec4 q,vec3 v){ return v+2.*cross(q.xyz,cross(q.xyz,v)+q.w*v); }`).replace('#include <beginnormal_vertex>', 'vec3 objectNormal=qr(aRot,normal);').replace('#include <begin_vertex>', 'vec3 transformed=aPos.xyz+qr(aRot,(position-vec3(0.,0.,.5))*vec3(.26,.26,.34))*aPos.w; vFuv=vec3(aUv,float(gl_InstanceID%2)*3.); vK=fract(float(gl_InstanceID)*.377);'); s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nuniform mediump sampler2DArray uFol; varying vec3 vFuv; varying float vK;').replace('#include <map_fragment>', 'vec4 ft=texture(uFol,vFuv); if(ft.a<.45) discard; diffuseColor.rgb=mix(ft.rgb*1.2,vec3(.42,.28,.06),vK*.85);'); });
  ctx.weatherize(mFall); const fallMesh = new THREE.Mesh(fg, mFall); fallMesh.frustumCulled = false; fallMesh.receiveShadow = true; fallMesh.name = 'falling'; root.add(fallMesh); const rf = rng(88), qf = new THREE.Quaternion(), qd = new THREE.Quaternion(), axis = V(); fall.a.fill(0); for (let i = 0; i < FALL; i++) fall.a[i * 4 + 3] = 1;
  function spawnLeaf(p) { if (!p.proto.S.groups.length || p.proto.S.groups[0].list[0].kind !== 'broad') return; const i = fall.next; fall.next = (i + 1) % FALL; const g = p.g0 + Math.floor(rf() * (p.g1 - p.g0)); fall.p[i * 3] = gx[g] + rf.range(-0.6, 0.6); fall.p[i * 3 + 1] = gy[g] - 0.2; fall.p[i * 3 + 2] = gz[g] + rf.range(-0.6, 0.6); fall.v[i * 3] = p.vx * 0.5; fall.v[i * 3 + 1] = 0; fall.v[i * 3 + 2] = p.vz * 0.5; fall.life[i] = 16; fall.gnd[i] = L.height(gx[g], gz[g]); }
  function burst(p, n) { for (let i = 0; i < n; i++) spawnLeaf(p); }
  let gustAcc = 0; const wv = { x: 0, z: 0 };
  function updateFalling(dt) {
    const wind = Math.hypot(env.wind.x, env.wind.z); gustAcc += dt * (0.5 + wind * (0.15 + 0.8 * env.gust)); while (gustAcc > 1) { gustAcc -= 1; for (let k = 0; k < 6; k++) { const p = plants[Math.floor(rf() * nBark)]; if (Math.hypot(p.x - camera.position.x, p.z - camera.position.z) < 40) { spawnLeaf(p); break; } } }
    let n = 0; const A = fA.array, B = fB.array; for (let i = 0; i < FALL; i++) { if (fall.life[i] <= 0) continue; const o = i * 3, k = i * 4; fall.life[i] -= dt; const P3 = fall.p, v = fall.v; const down = P3[o + 1] <= fall.gnd[i] + 0.03;
      if (!down) { env.windAt(P3[o], P3[o + 2], wv); const f = 1 - Math.exp(-1.8 * dt), t = U.uTime.value, s = 0.8 + 0.6 * ((i * 0.37) % 1); v[o] += (wv.x * 0.75 + Math.sin(t * 2.3 * s + i) * 1.1 - v[o]) * f; v[o + 2] += (wv.z * 0.75 + Math.cos(t * 1.9 * s + i * 2) * 1.1 - v[o + 2]) * f; v[o + 1] += (-1.25 * s + 0.55 * Math.sin(t * 3.1 * s + i * 1.7) - v[o + 1]) * f; P3[o] += v[o] * dt; P3[o + 1] += v[o + 1] * dt; P3[o + 2] += v[o + 2] * dt; if ((ctx.time.frame + i) % 6 === 0) fall.gnd[i] = Math.max(L.height(P3[o], P3[o + 2]), L.waterLevel(P3[o], P3[o + 2]));
        axis.set(Math.sin(i * 3.1), 0.7, Math.cos(i * 1.7)).normalize(); qd.setFromAxisAngle(axis, dt * (1.6 + 2.2 * s)); qf.fromArray(fall.a, k).premultiply(qd).normalize().toArray(fall.a, k); }
      else { P3[o + 1] = fall.gnd[i] + 0.025; qd.setFromAxisAngle(upv, i); qf.fromArray(fall.a, k).slerp(qd, 1 - Math.exp(-8 * dt)).toArray(fall.a, k); if (fall.life[i] > 7) fall.life[i] = 7; }
      const e = n * 4; A[e] = P3[o]; A[e + 1] = P3[o + 1]; A[e + 2] = P3[o + 2]; A[e + 3] = clamp(fall.life[i] / 1.2); for (let c = 0; c < 4; c++) B[e + c] = fall.a[k + c]; n++; }
    fg.instanceCount = n; if (n) { fA.clearUpdateRanges(); fA.addUpdateRange(0, n * 4); fB.clearUpdateRanges(); fB.addUpdateRange(0, n * 4); fA.needsUpdate = fB.needsUpdate = true; } fallMesh.visible = n > 0; }

  mark('setup');
  const grass = await createGrass(ctx, { root, trees: L.CLIMB_TREES }); await pause();

  // ================================================================ per frame
  const fr = new THREE.Frustum(), pm = new THREE.Matrix4(); const planes = fr.planes; const inside = (x, y, z, r) => { for (let i = 0; i < 5; i++) { const p = planes[i]; if (p.normal.x * x + p.normal.y * y + p.normal.z * z + p.constant < -r) return false; } return true; };
  const emit = (l, id, f) => { l.a[l.n++] = f >= 0 ? id + 1 + Math.min(f, 0.997) : -(id + 1 + Math.min(-f, 0.997)); };
  const stats = { clusters: nClu, groups: nGrp, plants: N, counts, lists, load: 0 };
  function springs(dt) {
    const storm = env.storm ?? 0; const n = Math.max(1, Math.ceil(dt / 0.02)), h = dt / n; const pl = ctx.player, ps = Math.hypot(pl.vel.x, pl.vel.z);
    for (let i = 0; i < N; i++) { const p = plants[i], k = sp[i]; if (!k[2]) continue; env.windAt(p.x, p.z, wv); p.wx = wv.x; p.wz = wv.z; const l = (p.wl = Math.hypot(wv.x, wv.z) + 1e-4), mx = k[3] * p.H, tip = mx * Math.tanh((k[2] * Math.pow(l / 10, 1.7) * (1 + 0.25 * storm)) / mx), ex = (wv.x / l) * tip, ez = (wv.z / l) * tip, w = k[0] * 6.283, c = 2 * k[1] * w;
      if (i >= nBark && ps > 0.3) { const dx = p.x - pl.pos.x, dz = p.z - pl.pos.z, d2 = dx * dx + dz * dz; if (d2 < 2.2 && Math.abs(pl.pos.y - p.y) < 1.5) { const d = Math.sqrt(d2) + 0.05, a = (1.5 - d) * ps * 9 * dt; p.vx += (dx / d) * a; p.vz += (dz / d) * a; p.shake = Math.min(0.9, p.shake + ps * dt * 0.7); } }
      for (let s = 0; s < n; s++) { p.vx += (w * w * (ex - p.Bx) - c * p.vx) * h; p.vz += (w * w * (ez - p.Bz) - c * p.vz) * h; p.Bx += p.vx * h; p.Bz += p.vz * h; }
      const m = Math.hypot(p.Bx, p.Bz), lim = mx * 1.35; if (m > lim) { p.Bx *= lim / m; p.Bz *= lim / m; p.vx *= 0.6; p.vz *= 0.6; } p.shake *= Math.exp(-1.5 * dt);
      const o = i * 4; tre[o] = p.Bx; tre[o + 1] = p.Bz; tre[o + 2] = p.shake; tre[o + 3] = 0.1 * env.rain; const o3 = (TREE_W * 3 + i) * 4; tre[o3] = p.wx; tre[o3 + 1] = p.wz; }
    treeTex.needsUpdate = true;
    for (const t of trees) { const p = t.plant; for (const c of t.caps) { bendPoint(c.s.a.copy(c.a), p.x, p.y, p.z, p.H, p.Bx, p.Bz); bendPoint(c.s.b.copy(c.b), p.x, p.y, p.z, p.H, p.Bx, p.Bz); } for (const q2 of t.perches) bendPoint(q2.pos.copy(q2.rest), p.x, p.y, p.z, p.H, p.Bx, p.Bz); if (t.nest) { bendPoint(t.nest.s.c.copy(t.nest.rest), p.x, p.y, p.z, p.H, p.Bx, p.Bz); t.perches[0].pos.copy(t.nest.s.c).y += 0.3; } t.solid?.update(); }
    for (const t of wooded) t.solid.update();
  }
  function select() {
    camera.updateMatrixWorld(); pm.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse); fr.setFromProjectionMatrix(pm); for (const l of lists) l.n = 0; const cx = camera.position.x, cy = camera.position.y, cz = camera.position.z;
    const K = ({ low: 0.72, medium: 1, high: 1.4 }[q.tier] ?? 1) * (0.5543 / Math.tan((camera.fov * Math.PI) / 360)), sr = q.shadowRange, sd = env.sunDir, px = ctx.player.pos.x, py = ctx.player.pos.y, pz = ctx.player.pos.z;
    for (let i = 0; i < N; i++) { const p = plants[i], dx = p.bx - cx, dy = p.by - cy, dz = p.bz - cz, d = Math.sqrt(dx * dx + dy * dy + dz * dz), vis = inside(p.bx, p.by, p.bz, p.br);
      if (i < nBark) { const want = d > (p.lod ? 22 : 25) * K + p.br * 0.5 ? 1 : 0; if (want !== p.lod) { p.lod = want; batch.setGeometryIdAt(i, gid[p.proto.bid][want]); } }
      if (vis) for (let g = p.g0; g < p.g1; g++) { const G = gKind[g], ex = gx[g] - cx, ey = gy[g] - cy, ez = gz[g] - cz, e = Math.sqrt(ex * ex + ey * ey + ez * ez) / K * gs[g]; if (e * K > gs[g] * gr[g] * 1.5 && !inside(gx[g], gy[g], gz[g], gr[g] + 0.6)) continue; if (e > G.out) continue; const s = gStart[g], c = gCount[g];
          let w0 = 1 - (e - G.near) / (G.near * 0.2), wm = 1 - (e - G.mid) / (G.mid * 0.16); w0 = w0 > 1 ? 1 : w0 < 0 ? 0 : w0; wm = wm > 1 ? 1 : wm < 0 ? 0 : wm; const hasFar = gFar[g] >= 0; const wo = e > G.out * 0.85 ? (G.out - e) / (G.out * 0.15) : 1;
          for (let j = s; j < s + c; j++) { const LL = kinds[cKind[j]].L; if (w0 > 0) emit(LL[0], j, w0); if (w0 < 1 && wm > 0) emit(LL[1], j, w0 > 0 ? -w0 : hasFar || LL[2] ? wm : wo); else if (wm <= 0 && !hasFar) emit(LL[2] || LL[1], j, LL[2] ? 1 : wo); else if (wm < 1 && !hasFar && LL[2]) emit(LL[2], j, -wm); }
          if (hasFar && wm < 1) emit(kinds.broad.L[2], gFar[g], wm > 0 ? -wm : 1); }
      // shadow casters: anything whose shadow can fall inside the light box around the player, whether or not it is on screen
      const G0 = gKind[p.g0]; if (p.g1 > p.g0 && G0.SH) { const sx = p.bx - px, sy = p.by - py, sz = p.bz - pz, a = sx * sd.x + sy * sd.y + sz * sd.z, pr2 = sx * sx + sy * sy + sz * sz - a * a, lim = sr * 1.25 + p.br; if (pr2 < lim * lim) for (let g = p.g0; g < p.g1; g++) { const G = gKind[g]; if (!G.SH) continue; const ex = gx[g] - px, ey = gy[g] - py, ez = gz[g] - pz, al = ex * sd.x + ey * sd.y + ez * sd.z, e2 = ex * ex + ey * ey + ez * ez - al * al; if (e2 > (sr * 1.42 + 2) ** 2) continue; if (gFar[g] >= 0 && e2 > G.shNear * G.shNear) emit(G.SH[1], gFar[g], 1); else for (let j = gStart[g]; j < gStart[g] + gCount[g]; j++) { const kk = kinds[cKind[j]]; if (kk.SH) emit(kk.SH[0], j, 1); } } } }
    for (const l of lists) { if (!l.shadow) l.g.instanceCount = l.n; l.m.visible = l.n > 0; if (l.n) { l.at.clearUpdateRanges(); l.at.addUpdateRange(0, l.n); l.at.needsUpdate = true; } }
  }
  let strip = 0; const api = { trees, stats, group: root, grass,
    update(dt) { const wind = Math.hypot(env.wind.x, env.wind.z), T = env.temperature; const goal = 0.3 * smoothstep(9, 17, wind * (1 + 0.3 * env.gust)); strip += (goal - strip) * (1 - Math.exp(-dt * (goal > strip ? 0.06 : 0.012))); uni.uStrip.value = strip; uni.uCold.value = smoothstep(12, -2, T); uni.uHeat.value = smoothstep(33, 42, T); uni.uDroop.value = 0.32 * uni.uCold.value + 0.12 * uni.uHeat.value + 0.18 * U.uSnow.value;
      springs(dt); select(); updateFalling(dt); grass.update(dt); },
    /** Triangles and instances drawn last frame, per list (for the bench). */
    report() { const o = {}; let t = 0, sh = 0; for (const l of lists) { if (!l.n) continue; o[l.m.name] = [l.n, l.n * l.tris]; if (l.shadow) sh += l.n * l.tris; else t += l.n * l.tris; } let b = 0, bv = 0; for (let i = 0; i < nBark; i++) { const p = plants[i], ti = protoBark[p.proto.bid][p.lod].index.count / 3; if (inside(p.bx, p.by, p.bz, p.br)) { b += ti; bv++; } } o.bark = [bv, b]; o.grass = grass.report(); o.total = { main: Math.round(t + b + o.grass.tris), shadowLeaves: sh, strip: +strip.toFixed(3) }; return o; } };
  events.on('quality', (nq) => { q = nq; }); mark('grass'); stats.load = lap.join(' '); return api;
}
