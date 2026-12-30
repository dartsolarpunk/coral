// Everything green that is not a tree: ferns, broad leaves, bushes, flowers, tussocks, reeds and ground cover.
// createFlora(ctx, {spots: [[x, z, r]], forest(x, z), tex, grass, hanging: [[x, y, z, metres]]}) -> {update(dt), stats, report(), tex, grow}, also ctx.flora. Called by plants.js once the trees stand.
//
// One leaf shape draws them all: a strip that bends along an arc. LEAF RECORD (4 texels of a float texture):
//   foot x,y,z (world), length | yaw, pitch, curve, roll | half width, fold, layer in leaftex.js, colour (3 bytes) | plant, flutter, phase, light
// PLANT RECORD: x,y,z,height (negative = hangs down from there) | flex (m of tip per m/s of wind), crown y, dome 0..1, phase; and per frame: push x,z, shake.
// Each frame the CPU picks the leaves to draw and how finely each is cut from its size on screen: 4 instanced draws for the whole island, 1 for shadows.
import * as THREE from 'three';
import { clamp, lerp, smoothstep, rng, noise2 } from '../../core/util.js';
import { patch, WIND } from '../../core/shaderlib.js';
import { LEAF } from './leaftex.js';
import { Grower, GROW } from './species.js';
import { HOME, CANS, RAT } from '../../story/data.js'; // plain numbers: keep the plane, the fuel cans and the crate in sight

const LW = 2048, PW = 4096, REC = 16;
const SEG = [8, 4, 2, 1];                       // cuts along a leaf, finest first
/** Per tier: triangles to aim for, reach of the fine list (m), far limit (m), share of plants, shadow reach and most leaves that cast one. */
const TIER = { low: { tris: 20000, near: 7, out: 42, share: 0.62, shadow: 0, cast: 0, seg: 0.6 }, medium: { tris: 46000, near: 9, out: 52, share: 1, shadow: 13, cast: 1900, seg: 0.9 }, high: { tris: 110000, near: 17, out: 85, share: 1, shadow: 18, cast: 3600, seg: 1.5 } }; TIER.ultra = TIER.high;

export const LEAF_VS = /* glsl */`
uniform highp sampler2D uLeaf,uPlant,uPush; uniform vec4 uBody[4]; uniform vec3 uPlayer; uniform float uDroop;
attribute float aLeaf; flat varying vec4 vLcol; varying vec4 vLuv; varying vec3 vLt; varying float vOcc; vec3 gP,gN;
vec4 lf(int i,int k){ int x=i*4+k; return texelFetch(uLeaf,ivec2(x%${LW},x/${LW}),0); }
vec2 arc(float p,float k,float t){ float e=p-k*t; return vec2(sin(p)-sin(e),cos(e)-cos(p))/k; }
void leafPoint(){
  int id=int(aLeaf); float grow=fract(aLeaf)*1.0159; vec4 A=lf(id,0),B=lf(id,1),C=lf(id,2),D=lf(id,3); int pi=int(D.x+.5); vec4 P=texelFetch(uPlant,ivec2(pi,0),0),Q=texelFetch(uPlant,ivec2(pi,1),0),M=texelFetch(uPush,ivec2(pi,0),0);
  float s=position.x,t=position.y,L=A.w*grow,w=C.x*grow,layer=C.z,ph=D.z*6.2832,fl=D.y; bool stem=layer>19.5&&layer<20.5;
  vec2 W=windAt(P.xz); float wl=length(W), gu=min(wl,14.), T=uTime;
  // the leaf's own movement: turns about its foot, so its length never changes
  float r1=fract(D.z*7.31), yaw=B.x, pit=B.y, k=B.z; float wa=atan(W.x,W.y+1e-4), dy=sin(wa-yaw), al=cos(wa-yaw), thin=smoothstep(.02,.4,A.w);
  yaw+=fl*(dy*gu*.018+sin(T*(1.3+r1)+ph)*(.02+.007*gu)); pit+=fl*(sin(T*(1.7+1.6*r1)+ph*1.3)*(.018+.0085*gu)-al*gu*.011+M.z*.22*sin(T*(15.+7.*r1)+ph)); k+=fl*(al*gu*.020+uDroop*.9+sin(T*(2.3+r1)+ph)*.010*gu); float roll=B.w+fl*(sin(T*(3.1+2.6*r1)+ph*2.1)*(.03+.020*gu)+M.z*.3*sin(T*(19.+5.*r1)+ph));
  if(abs(k)<.02) k=k<0.?-.02:.02; float pv=(layer>3.5&&layer<5.5)?.2:(abs(layer-12.)<.5||abs(layer-18.)<.5||layer>20.5)?.5:0.;
  vec2 q=(arc(pit,k,t)-arc(pit,k,pv))*L; float e=pit-k*t, sy=sin(yaw),cy=cos(yaw),se=sin(e),ce=cos(e); vec3 dir=vec3(sy,0.,cy), Tn=dir*ce+vec3(0.,se,0.), Nn=-dir*se+vec3(0.,ce,0.), Sd=vec3(cy,0.,-sy);
  vec3 c=A.xyz+dir*q.x+vec3(0.,q.y,0.);
  if(stem){ vec3 v=normalize(cameraPosition-c); Sd=normalize(cross(Tn,v)+vec3(1e-4,0.,0.)); Nn=cross(Sd,Tn); Nn*=sign(dot(Nn,v)); w=max(w,distance(cameraPosition,c)*.0007); }
  else { float cr=cos(roll*mix(.35,1.,t)),sr=sin(roll*mix(.35,1.,t)); vec3 S2=Sd*cr+Nn*sr; Nn=Nn*cr-Sd*sr; Sd=S2; }
  float as=abs(s), rip=sin(t*17.+ph+s*1.5)*as*.10*thin; vec3 p=c+Sd*s*w+Nn*(C.y*as+rip)*w; vec3 n=normalize(Nn-Sd*s*C.y*.8);
  // the whole plant: bends with the wind, is pushed by bodies, swings back
  bool hang=P.w<0.; float HH=abs(P.w), h=max(hang?P.y-p.y:p.y-P.y,0.), hh=min(h/HH,1.3); vec2 F=W*Q.x+Q.x*gu*.45*vec2(sin(T*1.7+Q.w),cos(T*1.43+Q.w*1.7))+M.xy; float h2=hh*hh; p.xz+=F*h2; p.y+=(hang?.5:-.5)*dot(F,F)*h2*hh/HH;
  float low=hang?1.:smoothstep(.0,.28,h); for(int i=0;i<4;i++){ vec4 b=uBody[i]; if(b.w<.01) continue; vec2 o=p.xz-b.xz; if(i==0){ vec2 ab=uBody[1].xz-b.xz; o-=ab*clamp(dot(o,ab)/(dot(ab,ab)+1e-4),0.,1.); } float d=length(o)+1e-3, R=b.w; if(d<R&&i!=1){ float g=smoothstep(b.y+1.15,b.y+.6,p.y)*step(b.y-.4,p.y)*low, u=1.-d/R; p.xz+=o/d*u*R*.92*g; if(!hang) p.y-=u*(2.-u)*h*.62*g; n=normalize(n+vec3(o.x,0.,o.y)/d*u*.5*g); } }
  vec3 dome=normalize(vec3(p.x-P.x,(p.y-P.y-Q.y)*1.2+.15,p.z-P.z)+1e-4); if(dot(n,dome)<0.&&Q.z>.01) n=-n; gN=normalize(mix(n,dome,Q.z*.55)); gP=p;
  float ao=D.w*(hang?1.:mix(.50,1.,smoothstep(0.,.30*HH,h)))*mix(.72,1.,smoothstep(0.,.35,t+step(.01,pv))); vLuv=vec4(s*.5+.5,t,layer,ao); vLt=Tn; vec3 col=floor(mod(vec3(C.w/65536.,C.w/256.,C.w),256.))*.01; vLcol=vec4(col,stem?0.:1.);
  vOcc=0.;
  #ifdef STANDARD
  { vec3 a=p-cameraPosition, d=uPlayer+vec3(0.,.55,0.)-cameraPosition; float L2=dot(d,d), z=dot(a,d)/L2; vOcc=smoothstep(.85,.35,length(a)); if(L2<64.&&z>0.&&z<.93) vOcc=max(vOcc,smoothstep(.85,.48,length(a-d*z))); } // see-through where it hides Coral or touches the lens
  #endif
}
`;
export const LEAF_FS = /* glsl */`
uniform mediump sampler2DArray uLeafC,uLeafN; uniform float uLeafS,uCold,uHeat; flat varying vec4 vLcol; varying vec4 vLuv; varying vec3 vLt; varying float vOcc; vec4 lfRel;
float lign(vec2 p){ return fract(52.9829189*fract(dot(p,vec2(.06711056,.00583715)))); }
vec4 leafTex(){ if(vOcc>.02&&lign(gl_FragCoord.xy+7.)<vOcc) discard; vec4 c=texture(uLeafC,vLuv.xyz); vec2 q=fwidth(vLuv.xy)*uLeafS; float lod=max(0.,log2(max(max(q.x,q.y),1e-3))); if(c.a*(1.+.05*lod)<.5) discard; return vec4(c.rgb*c.rgb,1.); }
`;

export async function createFlora(ctx, { spots = [], forest = () => 0, tex, grass = null, hanging = [] }) {
  const { layout: L, scene, events, uniforms: U, camera, env } = ctx, pause = () => new Promise((r) => setTimeout(r)); let tier = TIER[ctx.quality.tier] || TIER.medium; const t0 = performance.now();

  // ================================================================ where things grow
  const R = rng(4711), P = L.PLACES, G = new Grower(), plants = [], chunks = []; let nLeaf = 0; const flowers = (ctx.flowers = []);
  const near = (x, z, p) => Math.hypot(x - p.x, z - p.z), cell = new Map(), key = (x, z) => Math.floor(x / 2) * 4096 + Math.floor(z / 2);
  const hard = []; for (const s of spots) hard.push(s); for (const b of L.BOULDERS) hard.push([b.x, b.z, Math.max(b.rx, b.rz) * 0.92]); for (const s of L.SHARDS) if (s.where === 'ground') hard.push([s.x, s.z, 1.3]); for (const t of L.TREASURES) hard.push([t.x, t.z, 1.2]); for (const [x, z] of CANS) hard.push([x, z, 0.8]);
  const bare = [[P.yard, 12.5], [P.crystals, 6], [P.lookout, 6], [HOME, 11.5], [RAT, 1.8], [L.SPAWN, 5]];
  /** Room for a plant of radius r? Plants may touch but not stand inside each other. */
  const room = (x, z, r, path) => { if (L.pathDistance(x, z) < path) return false; for (const [p, d] of bare) if (near(x, z, p) < d + r) return false; for (const s of hard) { const d = s[2] + r * 0.35; if (Math.abs(x - s[0]) < d && Math.abs(z - s[1]) < d && Math.hypot(x - s[0], z - s[1]) < d) return false; }
    const cx = Math.floor(x / 2), cz = Math.floor(z / 2); for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) { const c = cell.get((cx + i) * 4096 + cz + j); if (c) for (const o of c) if (Math.hypot(x - o[0], z - o[1]) < (r + o[2]) * 0.62) return false; } return true; };
  const plant = (kind, x, z, { s = 1, path = 1.6, r = 0.4, ground = 'grass', wet = false } = {}) => {
    if (!room(x, z, r * s, path)) return false; const y = L.height(x, z), w = L.waterLevel(x, z); if (wet ? y < w - 0.45 || y > w + 0.5 : y < w + 0.12 || !ground.includes(L.surface(x, z))) return false; const sl = Math.hypot(L.height(x + 0.5, z) - L.height(x - 0.5, z), L.height(x, z + 0.5) - L.height(x, z - 0.5)); if (sl > 0.85) return false;
    G.start(R, s); GROW[kind](G); const id = plants.length, n0 = G.near.length / REC0, n1 = G.far.length / REC0; plants.push({ kind, x, y: y - 0.02, z, H: G.H * s, R: Math.max(0.3, G.R * s), flex: G.flex * s, crownY: G.crownY * s, dome: G.dome, a: nLeaf, n: n0, b: nLeaf + n0, m: n1, bx: 0, bz: 0, vx: 0, vz: 0, sh: 0, live: false }); emit(G.near, id, x, y - 0.02, z); emit(G.far, id, x, y - 0.02, z); nLeaf += n0 + n1;
    for (const f of G.flowers) flowers.push({ x: x + f[0] * s, y: y + f[1] * s, z: z + f[2] * s }); const k = key(x, z); (cell.get(k) || cell.set(k, []).get(k)).push([x, z, r * s]); return true; };
  /** Lianas and leafy strings, from a point on a limb (world) straight down. */
  const hang = ([x, y, z, len], i) => { G.start(R, 1); G.len = len; GROW[i % 5 === 4 ? 'aerial' : 'liana'](G); const id = plants.length, n0 = G.near.length / REC0, n1 = G.far.length / REC0; plants.push({ kind: 'vine', x, y, z, H: len, R: 0.35, flex: G.flex, crownY: 0, dome: 0, down: true, a: nLeaf, n: n0, b: nLeaf + n0, m: n1, bx: 0, bz: 0, vx: 0, vz: 0, sh: 0, live: false }); emit(G.near, id, x, y, z); emit(G.far, id, x, y, z); nLeaf += n0 + n1; };
  const REC0 = 16; const emit = (a, id, x, y, z) => { const n = a.length / REC0; if (!n) return; const o = new Float32Array(n * REC); const ord = Array.from({ length: n }, (_, i) => i); // leaves that matter most first (flowers), the rest shuffled: far away only the first ones are drawn, larger
    const w = ord.map((i) => a[i * REC0 + 15] * 10 + ((i * 0.61803) % 1)); ord.sort((p, q) => w[q] - w[p]); ord.forEach((i, j) => { const s = i * REC0, d = j * REC; o[d] = x + a[s]; o[d + 1] = y + a[s + 1]; o[d + 2] = z + a[s + 2]; o[d + 3] = a[s + 3]; o[d + 4] = a[s + 4]; o[d + 5] = a[s + 5]; o[d + 6] = a[s + 6]; o[d + 7] = a[s + 7]; o[d + 8] = a[s + 8]; o[d + 9] = a[s + 9]; o[d + 10] = a[s + 10]; o[d + 11] = a[s + 11]; o[d + 12] = id; o[d + 13] = a[s + 12]; o[d + 14] = a[s + 13]; o[d + 15] = a[s + 14]; }); chunks.push(o); };
  /** Plants live in company: n groups, each a handful of kinds that belong together, thinning out from the middle. */
  const groups = async (n, weight, spread, mix, opt = {}) => { let got = 0; const tot = Math.round(n * tier.share); for (let i = 0; i < tot * 40 && got < tot; i++) { const x = R.range(-98, 98), z = R.range(-98, 98); if (R() > weight(x, z)) continue; got++; for (const [kind, lo, hi, sp, o] of mix(R)) { const m = Math.round(R.range(lo, hi)); for (let j = 0; j < m; j++) for (let q = 0; q < 3; q++) { const a = R() * 6.28, d = Math.sqrt(R()) * spread * (sp ?? 1); if (plant(kind, x + Math.cos(a) * d, z + Math.sin(a) * d, { ...opt, ...o, s: (o?.s ?? 1) * R.range(0.72, 1.28) })) break; } } if (got % 12 === 11) await pause(); } };
  const area = (p, r) => (x, z) => Math.exp(-((near(x, z, p) / r) ** 2)), jungle = area(P.jungle, 19), grove = area(P.grove, 22), pond = area(P.pond, 18), elder = area(P.elder, 10), loft = area(P.loft || P.elder, 13); const inland = (x, z) => smoothstep(88, 74, Math.hypot(x, z)), edge = (x, z) => { const d = L.pathDistance(x, z); return smoothstep(1.4, 2.4, d) * smoothstep(9, 4, d); }, coast = (x, z) => { const h = L.height(x, z); return smoothstep(1.2, 1.9, h) * smoothstep(3.9, 2.7, h) * (Math.hypot(x, z) > 55 ? 1 : 0); };
  const wood = (x, z) => Math.max(jungle(x, z), 0.8 * grove(x, z), 0.65 * elder(x, z), 0.7 * loft(x, z), 0.55 * forest(x, z));
  await groups(30, (x, z) => Math.max(jungle(x, z), 0.75 * pond(x, z) * 0.8, 0.45 * grove(x, z)), 2.6, (r) => [['banana', 1, 2, 0.8, { r: 1.0, path: 2.6 }], ['heliconia', 1, 3, 1, { r: 0.7, path: 2.1 }], ['taro', 1, 4, 1.1, { r: 0.6 }], ['lace', 1, 3, 1.2]]);
  await groups(40, (x, z) => Math.max(0.9 * wood(x, z), 0.35 * edge(x, z)), 2.3, (r) => [[r.pick(['ginger', 'heliconia', 'monstera', 'monstera']), 1, 3, 0.8, { r: 0.75, path: 2.2 }], ['lace', 1, 3], ['sword', 2, 5], ['herb', 3, 7, 1.2, { r: 0.25, path: 1.2 }]]);
  await groups(72, wood, 2.4, (r) => [['sword', 3, 7, 1, { r: 0.45 }], [r.pick(['nest', 'taro', 'ti']), 0.6, 2, 0.9, { r: 0.5, path: 1.9 }], ['herb', 3, 8, 1.2, { r: 0.22, path: 1.1 }], ['clover', 2, 5, 1.2, { r: 0.3, path: 1.0 }]]);
  await groups(38, (x, z) => inland(x, z) * Math.max(0.75 * edge(x, z), 0.28 * forest(x, z), 0.05), 1.9, (r) => [['hibiscus', 1, 2.4, 0.8, { r: 0.85, path: 2.2 }], ['sword', 0, 3, 1.1], ['herb', 2, 5, 1.2, { r: 0.22, path: 1.1 }], ['daisy', 1, 4, 1.3, { r: 0.22, path: 1.1 }]]);
  await groups(34, (x, z) => 0.8 * coast(x, z), 2.8, (r) => [['naupaka', 1, 3, 1, { r: 0.95, path: 2.4, ground: 'grass sand' }], ['tussock', 2, 5, 1.2, { r: 0.4, ground: 'grass sand' }]]);
  await groups(80, (x, z) => inland(x, z) * (1 - 0.85 * clamp(wood(x, z))) * (noise2(x * 0.05, z * 0.05, 21) > -0.1 ? 0.8 : 0.12), 2.6, (r) => [['tussock', 2, 6, 1, { r: 0.38 }], ['daisy', 2, 6, 1.1, { r: 0.22, path: 1.0 }], ['clover', 1, 4, 1.2, { r: 0.3, path: 1.0 }]]);
  // reeds and flags in a broken belt round the pond, feet in the water, gaps where she drinks
  { const q = P.pond, n = Math.round(110 * tier.share); for (let i = 0; i < n * 14 && plants.reeds !== n; i++) { const a = R() * 6.283; if (noise2(Math.cos(a) * 1.9 + 3, Math.sin(a) * 1.9, 5) < -0.12) continue; for (let d = q.r + 2.5; d > q.r - 4; d -= 0.35) { const x = q.x + Math.cos(a) * d, z = q.z + Math.sin(a) * d, y = L.height(x, z); if (y < q.level - R.range(-0.12, 0.30)) { if (plant('reed', x, z, { r: 0.3, path: 2.2, wet: true, s: R.range(0.75, 1.2) })) plants.reeds = (plants.reeds || 0) + 1; break; } } } }
  // at the feet of trees, boulders and logs: this is what ties them to the ground
  for (const [x0, z0, r0, k] of [...spots.map((s) => [s[0], s[1], s[2] * (s[2] > 2 ? 0.95 : 0.55), wood(s[0], s[1])]), ...L.BOULDERS.map((b) => [b.x, b.z, Math.max(b.rx, b.rz) * 0.98, 0.5 + 0.5 * wood(b.x, b.z)])]) { const n = Math.round((r0 > 1.2 ? 9 : 2.6) * (0.3 + k) * tier.share * R.range(0.6, 1.4)); for (let i = 0; i < n; i++) { const a = R() * 6.28, d = r0 + R.range(0.15, 0.6), kind = k > 0.35 ? R.pick(['sword', 'sword', 'herb', 'clover', 'herb', 'lace']) : R.pick(['tussock', 'herb', 'clover', 'daisy']); plant(kind, x0 + Math.cos(a) * d, z0 + Math.sin(a) * d, { r: kind === 'sword' || kind === 'lace' ? 0.35 : 0.2, s: R.range(0.6, 1), path: 1.2 }); } } await pause();
  hanging.forEach(hang);
  if (plants.length > PW) throw new Error('flora: too many plants ' + plants.length); const NP = plants.length, tGrow = performance.now() - t0;

  // ================================================================ textures and materials
  const fTex = (d, w, h) => { const t = new THREE.DataTexture(d, w, h, THREE.RGBAFormat, THREE.FloatType); t.needsUpdate = true; return t; };
  const lh = Math.ceil((nLeaf * 4) / LW), leaf = new Float32Array(LW * lh * 4), pl = new Float32Array(PW * 2 * 4), push = new Float32Array(PW * 4), size = new Float32Array(nLeaf); { let o = 0; for (const c of chunks) { leaf.set(c, o); o += c.length; } chunks.length = 0; } for (let i = 0; i < nLeaf; i++) { const o = i * REC; size[i] = leaf[o + 10] === LEAF.STEM ? leaf[o + 3] * 0.35 * Math.min(1, Math.abs(leaf[o + 6]) * 2 + 0.1) : Math.max(leaf[o + 3], leaf[o + 8] * 2) * (0.55 + 0.45 * Math.min(1.5, Math.abs(leaf[o + 6]))); }
  plants.forEach((p, i) => { pl.set([p.x, p.y, p.z, p.down ? -p.H : p.H], i * 4); pl.set([p.flex, p.crownY, p.dome, R() * 6.28], (PW + i) * 4); }); const pushTex = fTex(push, PW, 1);
  const bodies = [0, 1, 2, 3].map(() => new THREE.Vector4()), uni = { uTime: U.uTime, uWind: U.uWind, uGust: U.uGust, uPlayer: U.uPlayer, uLeaf: { value: fTex(leaf, LW, lh) }, uPlant: { value: fTex(pl, PW, 2) }, uPush: { value: pushTex }, uBody: { value: bodies }, uDroop: { value: 0 }, uCold: { value: 0 }, uHeat: { value: 0 }, uLeafC: { value: tex.color }, uLeafN: { value: tex.relief }, uLeafS: { value: tex.size } };
  const vs = (s) => { s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>\n${WIND}\n${LEAF_VS}`).replace('void main() {', 'void main() {\nleafPoint();').replace('#include <beginnormal_vertex>', 'vec3 objectNormal=gN;').replace('#include <begin_vertex>', 'vec3 transformed=gP;'); };
  const mat = patch(new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, roughness: 0.6, metalness: 0 }), 'flora', uni, (s) => { vs(s); s.vertexShader = s.vertexShader.replace('#include <project_vertex>', '#include <project_vertex>\nvLt=(viewMatrix*vec4(vLt,0.)).xyz;'); s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\n${LEAF_FS}`)
    .replace('#include <map_fragment>', /* glsl */`vec4 lt=leafTex(); lfRel=texture(uLeafN,vLuv.xyz); vec3 lc=lt.rgb*vLcol.rgb*vec3(1.20,.96,1.); { float g=dot(lc,vec3(.3,.59,.11)); lc=mix(lc,vec3(g*1.05,g*.95,g*.72),uCold*.55); lc=mix(lc,vec3(g*1.35,g*1.12,g*.5),uHeat*.35); } diffuseColor.rgb=lc*vLuv.w;`)
    .replace('#include <roughnessmap_fragment>', 'float roughnessFactor=mix(.88,.36,lfRel.w);')
    .replace('#include <normal_fragment_begin>', /* glsl */`float faceDirection=gl_FrontFacing?1.:-1.; vec3 normal=normalize(vNormal); { vec3 T=normalize(vLt-normal*dot(vLt,normal)+1e-5), S=cross(T,normal); vec2 r=(lfRel.xy*2.-1.)*(vLcol.w>.5?1.:1.4); normal=normalize(normal*sqrt(max(.1,1.-dot(r,r)))+S*r.x+T*r.y); } if(!gl_FrontFacing&&dot(normal,normalize(vViewPosition))<0.) normal=reflect(normal,normalize(vViewPosition)); vec3 nonPerturbedNormal=normal;`)
    .replace('#include <lights_physical_fragment>', '#include <lights_physical_fragment>\nmaterial.specularColor*=.55*vLuv.w;')
    .replace('#include <lights_fragment_begin>', /* glsl */`#include <lights_fragment_begin>
      #if NUM_DIR_LIGHTS > 0
      { float nl=dot(normal,directLight.direction), thru=pow(saturate(dot(geometryViewDir,-normalize(directLight.direction+normal*.25))),4.)*1.9+.60*saturate(.30-nl); reflectedLight.directDiffuse+=directLight.color*diffuseColor.rgb*vec3(1.35,1.2,.45)*thru*lfRel.z*RECIPROCAL_PI*(1.-wxSnow); }
      #endif`); });
  ctx.weatherize(mat, { snow: 0.6, wet: 0.6 });
  const depth = patch(new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, side: THREE.DoubleSide }), 'floraD', uni, (s) => { vs(s); s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\n${LEAF_FS}`).replace('#include <map_fragment>', 'leafTex();'); });

  // ================================================================ draw lists
  const root = new THREE.Group(); root.name = 'flora'; scene.add(root);
  const strip = (n) => { const p = [], ix = []; for (let i = 0; i <= n; i++) for (const s of [-1, 0, 1]) p.push(s, i / n, 0); for (let i = 0; i < n; i++) for (let k = 0; k < 2; k++) { const a = i * 3 + k; ix.push(a, a + 1, a + 4, a, a + 4, a + 3); } const g = new THREE.InstancedBufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setIndex(ix); g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6); return g; };
  const mk = (seg, cap, shadow) => { const g = strip(seg), at = new THREE.InstancedBufferAttribute(new Float32Array(cap), 1); at.setUsage(THREE.DynamicDrawUsage); g.setAttribute('aLeaf', at); g.instanceCount = 0; const m = new THREE.Mesh(g, mat), l = { g, at, a: at.array, m, n: 0, cap, tris: seg * 4 }; m.frustumCulled = false; m.name = shadow ? 'flora-shadow' : `flora-${seg}`; if (shadow) { m.castShadow = true; m.customDepthMaterial = depth; m.onBeforeShadow = () => { g.instanceCount = l.n; }; m.onAfterShadow = () => { g.instanceCount = 0; }; } else m.receiveShadow = true; root.add(m); return l; };
  const lists = [mk(8, 3000), mk(4, 7000), mk(2, 14000), mk(1, 20000)], sh = mk(2, 4000, true), sun = mk(4, 6000),  fr = new THREE.Frustum(), pm = new THREE.Matrix4(), sph = new THREE.Sphere(); let K = 1, last = 0;
  { sun.m.material = patch(new THREE.MeshDepthMaterial({ side: THREE.DoubleSide, colorWrite: false }), 'floraSun', uni, (s) => { vs(s); s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\n${LEAF_FS}`).replace('#include <map_fragment>', 'leafTex();'); }); sun.m.name = 'flora-sun'; root.remove(sun.m); // the small leaves in the sharp shadow map (core/sunmaps.js), the low plants included that the main map leaves out
    ctx.sunmaps?.near.add({ mesh: sun.m, update(c, r) { sun.n = 0; for (let i = 0; i < NP; i++) { const p = plants[i], dx = p.x - c.x, dz = p.z - c.z, d = r + p.R; if (dx * dx + dz * dz > d * d) continue; const m = p.m && Math.hypot(p.x - camera.position.x, p.z - camera.position.z) > tier.near, a = m ? p.b : p.a, n = m ? p.m : p.n; for (let j = 0; j < n && sun.n < sun.cap; j++) sun.a[sun.n++] = a + j + 0.984; } flush(sun); sun.g.instanceCount = sun.n; sun.m.visible = sun.n > 0; } }); }
  const frac = (v) => clamp(v, 0, 1) * 0.984; // leaf id + how far it is grown (0..1) in one float
  const put = (id, g, d, bias) => { const px = (size[id] / d) * bias; const l = lists[px > 0.20 ? 0 : px > 0.075 ? 1 : px > 0.026 ? 2 : 3]; if (l.n < l.cap) l.a[l.n++] = id + frac(g); };
  function select() {
    pm.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse); fr.setFromProjectionMatrix(pm); for (const l of lists) l.n = 0; sh.n = 0; const cx = camera.position.x, cy = camera.position.y, cz = camera.position.z, pp = ctx.player.pos, zoom = Math.tan(29 * Math.PI / 180) / Math.tan((camera.fov * Math.PI) / 360), out = tier.out, S0 = tier.shadow, bias = tier.seg * Math.min(1, K * 1.1);
    for (let i = 0; i < NP; i++) { const p = plants[i], dx = p.x - cx, mid = p.y + p.H * (p.down ? -0.5 : 0.42), dy = clamp(cy, p.down ? p.y - p.H : mid, p.down ? p.y : mid) - cy, dz = p.z - cz, d0 = Math.sqrt(dx * dx + dy * dy + dz * dz), reach = out * (0.45 + 0.75 * Math.min(1.2, p.H)); if (d0 > reach) continue; sph.center.set(p.x, mid, p.z); sph.radius = p.R + p.H * 0.5; const seen = fr.intersectsSphere(sph), ds = S0 && p.H > 0.42 && !p.down ? Math.hypot(p.x - pp.x, p.z - pp.z) : 1e9; if (!seen && ds > S0) continue;
      const d = Math.max(0.6, d0 - p.R * 0.6) / (zoom * K), fade = smoothstep(reach, reach * 0.8, d0), a = tier.near;
      if (seen) { if (p.m) { const u = clamp((d - a) / (a * 0.55)); // fine leaves hand over to the larger pieces one by one
            if (u < 1) { const k = (1 - u) * p.n; for (let j = 0; j < p.n && j < k; j++) put(p.a + j, Math.min(1, (k - j) * 0.35) , d, bias); } if (u > 0) { const k = Math.min(1, u * 1.7) * p.m * lerp(1, 0.6, smoothstep(a * 2.4, out, d)); for (let j = 0; j < k; j++) put(p.b + j, Math.min(1, k - j) * fade, d, bias); } }
        else { const k = p.n * lerp(1, 0.42, smoothstep(a * 0.9, a * 4, d)); for (let j = 0; j < k; j++) put(p.a + j, Math.min(1, k - j) * fade, d, bias); } }
      if (ds < S0) { const b = p.m ? p.b : p.a, n = p.m || p.n, k = n * smoothstep(S0, S0 * 0.7, ds); for (let j = 0; j < k && sh.n < tier.cast; j++) sh.a[sh.n++] = b + j + frac(Math.min(1, k - j)); } }
    last = 0; for (const l of lists) { last += l.n * l.tris; flush(l); l.g.instanceCount = l.n; l.m.visible = l.n > 0; } flush(sh); sh.m.visible = sh.n > 0; // the shadow list draws nothing in the main pass
    const want = tier.tris / Math.max(1, last); K = clamp(K * (last > tier.tris ? Math.max(0.96, want ** 0.25) : last < tier.tris * 0.8 ? 1.01 : 1), 0.45, 1); // keeps to the triangle budget where growth is thick
  }
  const flush = (l) => { if (!l.n) return; l.at.clearUpdateRanges(); l.at.addUpdateRange(0, l.n); l.at.needsUpdate = true; };

  // ================================================================ springs: what bodies, landings and roars do to a plant
  const kick = (x, z, r, f) => { for (let i = 0; i < NP; i++) { const p = plants[i], dx = p.x - x, dz = p.z - z, d = Math.hypot(dx, dz); if (d > r + p.R) continue; f(p, dx / (d + 0.05), dz / (d + 0.05), 1 - d / (r + p.R)); p.live = true; } };
  events.on('impact', ({ pos, strength = 1 }) => pos && kick(pos.x, pos.z, 0.8, (p, x, z, k) => { p.vx += x * k * strength * 0.5 * p.H; p.vz += z * k * strength * 0.5 * p.H; p.sh = Math.min(1, p.sh + 0.25 * k * strength); }));
  events.on('land', ({ pos, strength = 1 }) => pos && kick(pos.x, pos.z, 1.4, (p, x, z, k) => { const s = Math.min(2, strength); p.vx += x * k * s * 0.9 * p.H; p.vz += z * k * s * 0.9 * p.H; p.sh = Math.min(1, p.sh + 0.5 * k * s); }));
  events.on('roar', () => { const o = ctx.player; const fx = Math.sin(o.yaw), fz = Math.cos(o.yaw); kick(o.pos.x + fx * 4, o.pos.z + fz * 4, 5, (p, x, z, k) => { p.vx += fx * k * 1.1 * p.H; p.vz += fz * k * 1.1 * p.H; p.sh = Math.min(1, p.sh + 0.8 * k); }); });
  function springs(dt) { const o = ctx.player, sp = o.speed || 0, X = o.pos.x, Z = o.pos.z; let any = false; dt = Math.min(dt, 0.04);
    for (let i = 0; i < NP; i++) { const p = plants[i], dx = p.x - X, dz = p.z - Z; if (dx * dx + dz * dz < 4) { const d = Math.sqrt(dx * dx + dz * dz), r = 0.45 + p.R * 0.55; if (d < r && (p.down ? o.pos.y < p.y && o.pos.y > p.y - p.H - 1 : Math.abs(o.pos.y - p.y) < p.H + 0.6) && sp > 0.4) { const k = (1 - d / r) * Math.min(sp, 9) * dt; p.vx += ((o.vel?.x || 0) * 0.55 + (dx / (d + 0.1)) * sp * 0.5) * dt * 3 * p.H; p.vz += ((o.vel?.z || 0) * 0.55 + (dz / (d + 0.1)) * sp * 0.5) * dt * 3 * p.H; p.sh = Math.min(0.9, p.sh + k * 1.6); p.live = true; } }
      if (!p.live) continue; any = true; const w = 9.5 / Math.sqrt(0.5 + p.H); p.vx += (-w * w * p.bx - 0.32 * w * p.vx) * dt; p.vz += (-w * w * p.bz - 0.32 * w * p.vz) * dt; p.bx = clamp(p.bx + p.vx * dt, -0.6 * p.H, 0.6 * p.H); p.bz = clamp(p.bz + p.vz * dt, -0.6 * p.H, 0.6 * p.H); p.sh *= Math.exp(-dt * 2.4); if (p.sh < 0.004 && Math.abs(p.bx) + Math.abs(p.bz) + Math.abs(p.vx) + Math.abs(p.vz) < 0.004) { p.live = false; p.bx = p.bz = p.vx = p.vz = p.sh = 0; } const q = i * 4; push[q] = p.bx; push[q + 1] = p.bz; push[q + 2] = p.sh; }
    if (any) pushTex.needsUpdate = true; }
  /** Coral's body (a capsule from chest to hips) and the two nearest wild animals part the leaves. */
  function others() { const o = ctx.player, y = o.yaw || 0, c = Math.cos(y), s = Math.sin(y), on = o.mode === 'climb' || o.mode === 'ride' ? 0 : 1; bodies[0].set(o.pos.x + s * 0.55, o.pos.y, o.pos.z + c * 0.55, 0.5 * on); bodies[1].set(o.pos.x - s * 0.5, o.pos.y, o.pos.z - c * 0.5, 0.5 * on); let a = null, b = null, da = 400, db = 400; const W = ctx.wild?.animals; if (W) for (const w of W) { if (!w.pos || w.sky) continue; const d = (w.pos.x - camera.position.x) ** 2 + (w.pos.z - camera.position.z) ** 2; if (d < da) { b = a; db = da; a = w; da = d; } else if (d < db) { b = w; db = d; } } a ? bodies[2].set(a.pos.x, a.pos.y, a.pos.z, 0.5) : (bodies[2].w = 0); b ? bodies[3].set(b.pos.x, b.pos.y, b.pos.z, 0.5) : (bodies[3].w = 0); }

  if (ctx.terrainMaps?.addShade) ctx.terrainMaps.addShade(plants.filter((p) => p.H > 0.5 && !p.down).map((p) => ({ x: p.x, z: p.z, r: p.R * 1.15, k: 0.22 })));
  grass?.clearing(plants.filter((p) => p.kind !== 'daisy' && p.kind !== 'tussock' && p.kind !== 'reed' && !p.down));
  events.on('quality', (q) => { tier = TIER[q.tier] || TIER.medium; K = 1; });
  const count = {}; for (const p of plants) count[p.kind] = (count[p.kind] || 0) + 1;
  /** Dress somebody else's leaf mesh (uv: x across, y stalk to tip) in one of these textures; attribute aLayer picks it. */
  const skin = (m) => patch(m, 'leafskin', { uLeafC: { value: tex.color }, uLeafN: { value: tex.relief } }, (s) => { s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute float aLayer; varying vec3 vSk;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvSk=vec3(uv,aLayer);'); s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nuniform mediump sampler2DArray uLeafC,uLeafN; varying vec3 vSk;').replace('#include <color_fragment>', '#include <color_fragment>\n{ vec4 k=texture(uLeafC,vSk); if(k.a<.45) discard; diffuseColor.rgb*=k.rgb*k.rgb; }').replace('#include <roughnessmap_fragment>', 'float roughnessFactor=mix(.88,.38,texture(uLeafN,vSk).w);'); });
  const api = { leaf: uni.uLeaf.value, tex, root, skin, LAYER: LEAF, plants, mat, stats: { plants: NP, leaves: nLeaf, count, ms: [Math.round(tGrow), Math.round(performance.now() - t0)] },
    update(dt) { const T = env.temperature; uni.uCold.value = smoothstep(10, -2, T); uni.uHeat.value = smoothstep(33, 42, T); uni.uDroop.value = 0.35 * uni.uCold.value + 0.18 * uni.uHeat.value + 0.25 * U.uSnow.value + 0.10 * U.uWet.value; others(); springs(dt); select(); },
    /** Lists what ctx.camera sees now with a share k of the detail, for a small second view (plants.list). The budget governor keeps its own value. */
    list(k = 1) { const k0 = K; K *= k; select(); K = k0; },
    report() { return { lists: lists.map((l) => l.n), tris: last, shadow: sh.n * sh.tris, K: +K.toFixed(2) }; } };
  return (ctx.flora = api);
}
