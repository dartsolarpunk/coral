// Birds: procedural bodies, vertex-shader wings, CPU boids with roosting.
import * as THREE from 'three';
import { patch } from '../core/shaderlib.js';
import { clamp, lerp, damp, dampAngle, wrapAngle, smoothstep, noise2, rng } from '../core/util.js';
import { Mesher, swarm, place, set4 } from './geo.js';

// Colour regions of a bird. The palette (variant x part) is looked up in the shader so one mesh serves many species.
const PT = { back: 0, belly: 1, head: 2, cap: 3, beak: 4, cover: 5, mid: 6, prim: 7, under: 8, tail: 9, eye: 10, leg: 11, cheek: 12 }, NP = 13;
const PAL = [ // back, belly, head, cap, beak, covert, mid wing, primaries, under wing, tail, eye, leg, cheek
  ['#c9d2da', '#ffffff', '#ffffff', '#16181d', '#f2701d', '#c4ced8', '#dde4ea', '#4a5058', '#f3f6f8', '#ffffff', '#08080a', '#e8612a', '#ffffff'], // white tern
  ['#c8161d', '#d11a20', '#d8191f', '#d8191f', '#2a2523', '#cf171d', '#f7b51a', '#1a55c4', '#d0402a', '#c4151c', '#0a0a0a', '#4a4440', '#f6ece0'], // scarlet macaw
  ['#0f74c9', '#f9a912', '#127fd6', '#2fa45b', '#1d1b1c', '#1283d8', '#0e6cc4', '#0b4fa6', '#e8a51a', '#0d63bd', '#0a0a0a', '#3a3634', '#fbf6ee'], // blue and gold macaw
  ['#1e9b3c', '#7cc62e', '#26a944', '#e33a2a', '#f3d9a4', '#1c9a3f', '#e2392c', '#1560b4', '#53b848', '#1d8f58', '#0a0a0a', '#5a5048', '#3bb54d'], // green parrot
  ['#8a705a', '#f7f3ea', '#a48a70', '#7a624e', '#1c1a1a', '#8f765f', '#6e5a4a', '#3f352f', '#efe9de', '#6b5848', '#08080a', '#2a2624', '#efe6d8'], // sandpiper
];

/** One bird mesh. S: {rings:[z,y,rx,ry,backPart,bellyPart], beak:[[z,y,rx,ry]..], eye:[x,y,z,r], cheek, wing:{...}, tail:{...}, leg} */
function birdGeometry(S) {
  const m = new Mesher(), W = S.wing;
  // aW for body: x = 0, y = part, z = group (1 head, 2 tail, 3 leg), w = amount
  m.loft(S.rings.map(([z, y, rx, ry, a, b, g = 0]) => ({ z, y, rx, ry, wf: (c, s) => { let p = c < (S.split ?? -0.15) ? b : a; if (S.cheek && g > 0.6 && z > S.cheek[0] && z < S.cheek[1] && Math.abs(s) > 0.75 && c < 0.6) p = PT.cheek; return [0, p, g ? 1 : 0, g]; } })), 10);
  m.loft(S.beak.map(([z, y, rx, ry]) => ({ z, y, rx, ry, w: [0, PT.beak, 1, 1] })), 6);
  for (const k of [-1, 1]) { m.weight(0, PT.eye, 1, 1); m.ball(S.eye[0] * k, S.eye[1], S.eye[2], S.eye[3] * 0.6, S.eye[3], S.eye[3], 6, 4); }
  // body half width at z, for wrapping the folded wing
  const rad = (z) => { const R = S.rings; for (let i = 0; i < R.length - 1; i++) if (z >= R[i][0] && z <= R[i + 1][0]) { const t = (z - R[i][0]) / (R[i + 1][0] - R[i][0]); return [lerp(R[i][2], R[i + 1][2], t), lerp(R[i][3], R[i + 1][3], t), lerp(R[i][1], R[i + 1][1], t)]; } return [0.02, 0.02, R[0][1]]; };
  const SP = 11, CH = [0, 0.3, 0.62, 1];
  for (const k of [-1, 1]) {
    const id = []; for (let i = 0; i < SP; i++) { const s = i / (SP - 1), row = [], le = W.le(s), te = W.te(s); for (const c of CH) {
      const x = W.x0 + s * W.span, z = lerp(le, te, c), y = W.y0 + 0.016 * Math.sin(Math.PI * Math.min(1, c * 1.15)) * (1 - s * 0.7);
      const fz = W.fz0 - Math.pow(s, 0.9) * W.flen, wd = W.fw * Math.pow(Math.sin(Math.PI * clamp(s * 0.86 + 0.12)), 0.7), [rx, ry, yc] = rad(fz), top = yc + ry * 0.86 - s * 0.012, fy = top - c * wd, q = clamp((fy - yc) / Math.max(ry, 0.01), -1, 1), fx = rx * Math.sqrt(1 - q * q) + 0.007 + 0.004 * (1 - c);
      row.push(m.v(k * x, y, z, [k * Math.max(s, 0.001), 5, c, W.wrist], [k * fx, fy, fz - c * 0.02])); } id.push(row); }
    for (let i = 0; i < SP - 1; i++) for (let j = 0; j < CH.length - 1; j++) k > 0 ? m.quad(id[i][j], id[i + 1][j], id[i + 1][j + 1], id[i][j + 1]) : m.quad(id[i][j], id[i][j + 1], id[i + 1][j + 1], id[i + 1][j]);
  }
  // tail fan: overlapping feathers, aW.w = spread position -1..1
  const T = S.tail; for (let i = 0; i < T.n; i++) { const u = (i / (T.n - 1)) * 2 - 1, L = T.len * (1 - (T.fork ? (1 - Math.abs(u)) * T.fork : Math.abs(u) * T.taper)), y = T.y - Math.abs(u) * 0.006, w = T.w, x = u * T.w * 1.2, a = [0, PT.tail, 2, u]; const p = [[x - w * 0.5, 0], [x + w * 0.5, 0], [x + w * 0.62, 0.72], [x, 1], [x - w * 0.62, 0.72]].map(([X, t]) => m.v(X, y + 0.004 * t, T.z - t * L, a)); m.tri(p[0], p[1], p[2]); m.tri(p[0], p[2], p[4]); m.tri(p[4], p[2], p[3]); }
  for (const k of [-1, 1]) { const g = S.leg, h = [k * g.x, g.y, g.z], f = [k * g.x, g.y - g.len, g.z + 0.008], a = [0, PT.leg, 3, 0.001 * k], b = [0, PT.leg, 3, k]; m.limb(h, f, g.r * 1.5, g.r, 4, a, b); for (const d of [-0.5, 0, 0.5]) { const L = g.len * 0.42, q = [f[0] + Math.sin(d) * L, f[1] + 0.002, f[2] + Math.cos(d) * L]; const i0 = m.v(f[0] - g.r * 1.6, f[1] + 0.004, f[2], b), i1 = m.v(f[0] + g.r * 1.6, f[1] + 0.004, f[2], b), i2 = m.v(...q, b); m.tri(i0, i2, i1); } }
  return m.build({ fold: true });
}
const B = PT.back, L_ = PT.belly, H = PT.head, C = PT.cap;
const TERN = { split: 0.1,
  rings: [[-0.215, 0.018, 0.010, 0.008, B, L_], [-0.16, 0.012, 0.032, 0.026, B, L_], [-0.08, 0.002, 0.052, 0.048, B, L_], [0.01, -0.004, 0.06, 0.058, B, L_], [0.085, 0.002, 0.052, 0.052, B, L_], [0.13, 0.018, 0.038, 0.04, H, L_, 0.35], [0.16, 0.034, 0.034, 0.036, C, H, 0.8], [0.187, 0.041, 0.034, 0.035, C, H, 1], [0.213, 0.038, 0.027, 0.027, C, H, 1], [0.229, 0.033, 0.016, 0.017, C, H, 1]],
  beak: [[0.226, 0.033, 0.012, 0.014], [0.262, 0.028, 0.008, 0.01], [0.305, 0.018, 0.0015, 0.0025]], eye: [0.029, 0.047, 0.207, 0.0085],
  wing: { x0: 0.035, y0: 0.022, span: 0.66, wrist: 0.4, le: (s) => 0.10 + 0.075 * Math.sin(Math.PI * Math.min(s / 0.8, 1)) - 0.62 * Math.pow(Math.max(0, s - 0.4), 1.7), te: (s) => TERN.wing.le(s) - 0.012 - 0.175 * (1 - 0.18 * s) * (1 - Math.pow(s, 3.2)), fz0: 0.085, flen: 0.36, fw: 0.082 },
  tail: { n: 7, len: 0.15, fork: 0.42, taper: 0, w: 0.022, y: 0.014, z: -0.185 }, leg: { x: 0.022, y: -0.045, z: -0.02, len: 0.075, r: 0.0035 } };
const MACAW = { split: -0.1, cheek: [0.17, 0.235],
  rings: [[-0.20, 0.0, 0.012, 0.010, B, L_], [-0.15, 0.0, 0.036, 0.032, B, L_], [-0.07, -0.004, 0.058, 0.056, B, L_], [0.02, -0.006, 0.068, 0.068, B, L_], [0.095, 0.004, 0.060, 0.062, B, L_], [0.14, 0.022, 0.048, 0.05, H, L_, 0.35], [0.172, 0.042, 0.045, 0.049, H, H, 0.8], [0.200, 0.052, 0.045, 0.049, C, H, 1], [0.228, 0.05, 0.036, 0.041, C, H, 1], [0.243, 0.044, 0.024, 0.032, H, H, 1]],
  beak: [[0.238, 0.046, 0.021, 0.03], [0.262, 0.04, 0.017, 0.027], [0.280, 0.026, 0.0105, 0.02], [0.287, 0.004, 0.004, 0.009], [0.284, -0.01, 0.001, 0.002]], eye: [0.043, 0.062, 0.213, 0.0095],
  wing: { x0: 0.04, y0: 0.026, span: 0.52, wrist: 0.42, le: (s) => 0.11 + 0.05 * Math.sin(Math.PI * Math.min(s / 0.85, 1)) - 0.18 * Math.pow(Math.max(0, s - 0.45), 1.5), te: (s) => MACAW.wing.le(s) - 0.05 - 0.17 * (1 + 0.12 * Math.sin(Math.PI * s)) * (1 - 0.85 * Math.pow(s, 5)), fz0: 0.09, flen: 0.40, fw: 0.105 },
  tail: { n: 7, len: 0.46, fork: 0, taper: 0.62, w: 0.026, y: 0.004, z: -0.17 }, leg: { x: 0.028, y: -0.05, z: -0.03, len: 0.05, r: 0.006 } };

// GLSL. aA = phase, amplitude, fold 0..1, dihedral/bend. aB = legs out 0..1, head pitch, tail spread, variant.
const POSE = /* glsl */`
attribute vec3 aFoldP,aFoldN; attribute vec4 aW,aA,aB; varying vec4 vW; varying vec3 vPart,vBody; flat varying float vVar; uniform vec3 uPal[NPAL];
void rotZ(inout vec2 p,float a){ float c=cos(a),s=sin(a); p=vec2(c*p.x-s*p.y,s*p.x+c*p.y); }
void birdPose(inout vec3 p,inout vec3 n){ vW=aW; vVar=aB.w; vPart=vec3(aW.y,aW.z,0.); vBody=uPal[int(vVar+.5)*NPART+int(aW.y+.5)]; if(abs(aW.x)<.0005) vW.x=0.;
  if(vW.x!=0.){ float sd=sign(aW.x),s=abs(aW.x),wr=aW.w,f=aA.z; float up=sin(aA.x),vel=cos(aA.x);
    float a1=aA.w+aA.y*up, a2=aA.y*.68*sin(aA.x-1.05)-aA.w*.9-.10; float hs=${'HALFSPAN'}; vec3 q=p; q.x*=sd; vec3 m=n; m.x*=sd;
    // upstroke: hand wing folds in and back
    float k=smoothstep(.0,.9,vel)*clamp(aA.y*1.1,0.,.55); float w=smoothstep(wr-.12,wr+.12,s);
    float tw=-vel*aA.y*.55*s; float cz=q.z-.05; q.z=.05+cz*cos(tw); q.y+=cz*sin(-tw);
    vec2 r=vec2(q.x-(.04+wr*hs),q.z-.08); float b=-k*.75*w; r=vec2(cos(b)*r.x-sin(b)*r.y,sin(b)*r.x+cos(b)*r.y); q.x=.04+wr*hs+r.x; q.z=.08+r.y;
    vec2 o=vec2(q.x-(.04+wr*hs),q.y-.02); rotZ(o,a2*w); q.xy=vec2(.04+wr*hs,.02)+o; rotZ(m.xy,a2*w);
    o=vec2(q.x-.04,q.y-.02); rotZ(o,a1); q.xy=vec2(.04,.02)+o; rotZ(m.xy,a1); q.x*=sd; m.x*=sd;
    float e=f*f*(3.-2.*f); p=mix(q,aFoldP,e); n=normalize(mix(m,aFoldN*1.001,e)); vPart.z=e; }
  else if(aW.z>2.5){ float o=aB.x; float side=sign(aW.w), k=abs(aW.w); float sw=aA.z*sin(aA.x+side*1.57)*aA.y; p.z+=k*(sw*.05-(1.-o)*.05); p.y=mix(-.03,p.y,.25+.75*o)+k*max(0.,cos(aA.x+side*1.57))*aA.y*aA.z*.02; }
  else if(aW.z>1.5){ float sp=aW.w*(.10+.55*aB.z); vec2 r=vec2(p.x,p.z+.17); float c=cos(sp),s=sin(sp); p.xz=vec2(c*r.x+s*r.y,-s*r.x+c*r.y)+vec2(0.,-.17); p.y+=(1.-aA.z)*.0+.02*aB.z; }
  else if(aW.z>.5){ float a=aB.y*aW.w; vec2 r=vec2(p.y-.0,p.z-.12); float c=cos(a),s=sin(a); p.yz=vec2(c*r.x+s*r.y,-s*r.x+c*r.y)+vec2(0.,.12); n.yz=vec2(c*n.y+s*n.z,-s*n.y+c*n.z); } }
`;
function birdMaterial(halfSpan, fingers, UN) {
  const pal = PAL.flat().map((h) => new THREE.Color(h)), U = { uPal: { value: pal }, uSunDir: UN.uSunDir, uSunColor: UN.uSunColor, uNight: UN.uNight }, pose = POSE.replace('HALFSPAN', halfSpan.toFixed(3)).replace('NPAL', pal.length).replace('NPART', NP);
  const FR = /* glsl */`varying vec4 vW; varying vec3 vPart,vBody; flat varying float vVar; uniform vec3 uSunDir,uSunColor; uniform float uNight; uniform vec3 uPal[${PAL.length * NP}];
    vec3 pal(float p){ return uPal[int(vVar+.5)*${NP}+int(p+.5)]; }
    float birdCut(){ if(vW.x==0.) return 1.; float s=abs(vW.x),c=vW.z; float n=s<.42?s*26.:10.9+(s-.42)*${fingers ? '17.' : '22.'}; float f=abs(fract(n)-.5)*2.; float dp=mix(.10,${fingers ? '.42' : '.16'},smoothstep(.5,1.,s))*(1.-vPart.z*.6); return step(c,1.-dp*f*f); }`;
  const mat = new THREE.MeshStandardMaterial({ roughness: 0.72, side: THREE.DoubleSide, vertexColors: false });
  patch(mat, 'bird' + halfSpan, U, (s) => {
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\n' + pose).replace('#include <beginnormal_vertex>', 'vec3 objectNormal=normal; vec3 bp=position; birdPose(bp,objectNormal);').replace('#include <begin_vertex>', 'vec3 transformed=bp;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\n' + FR).replace('#include <map_fragment>', `
      if(birdCut()<.5) discard; vec3 bc;
      if(vW.x==0.) bc=vBody; else { float s=abs(vW.x),c=vW.z; float n=s<.42?s*26.:10.9+(s-.42)*${fingers ? '17.' : '22.'}; float f=abs(fract(n)-.5)*2.;
        float hand=smoothstep(.56,.80,s+c*.22); vec3 top=mix(pal(5.),pal(6.),smoothstep(.34,.44,c+.05*f)); top=mix(top,pal(7.),max(smoothstep(.62,.72,c+.06*f)*${fingers ? '1.' : '.0'},hand)); top=mix(top,pal(5.),smoothstep(.16,.10,c));
        vec3 un=mix(pal(8.),mix(pal(8.),pal(7.),.55),max(hand,smoothstep(.55,.8,c)*.4)); bc=(gl_FrontFacing||vPart.z>.5)?top:un; bc*=1.-.28*smoothstep(.72,1.,f)*smoothstep(.3,.5,c); bc*=.9+.1*smoothstep(.0,.3,c); }
      diffuseColor.rgb=bc;`).replace('#include <emissivemap_fragment>', `{ float back=max(0.,-dot(inverseTransformDirection(normal,viewMatrix),uSunDir)); totalEmissiveRadiance+=diffuseColor.rgb*(1.-uNight*.95)*(.07+(vW.x!=0.&&vPart.z<.5?back*.75:0.)*uSunColor); }`).replace('#include <roughnessmap_fragment>', 'float roughnessFactor=(vW.x==0.&&(vPart.x>9.5||abs(vPart.x-4.)<.5))?.22:roughness;');
  });
  const dep = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, side: THREE.DoubleSide });
  patch(dep, 'birdD' + halfSpan, U, (s) => { s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\n' + pose).replace('#include <begin_vertex>', 'vec3 bn=vec3(0.,1.,0.); vec3 transformed=position; birdPose(transformed,bn);'); });
  return { mat, dep };
}

const SCALE = [1.0, 1.0, 1.0, 0.72, 0.42], FLY = 0, LAND = 1, PERCH = 2, RUN = 3;

export function createBirds(ctx, env) {
  const { layout: L, physics } = ctx, P = ctx.player.pos, r = rng(77), V = () => new THREE.Vector3();
  const mk = (S, n, fingers) => { const { mat, dep } = birdMaterial(S.wing.span, fingers, ctx.uniforms), m = swarm(birdGeometry(S), mat, n); m.customDepthMaterial = dep; m.castShadow = ctx.quality.tier !== 'low'; ctx.scene.add(m); return m; };
  const seaMesh = mk(TERN, 30, false), parMesh = mk(MACAW, 14, true);
  const bird = (kind, vr, i) => ({ kind, vr, i, p: V(), v: V(), a: V(), yaw: r() * 6.28, pitch: 0, bank: 0, ph: r() * 6.28, amp: 0.4, fold: 0, dih: 0.1, leg: 0, head: 0, spread: 0, st: FLY, t: 0, tgt: V(), ref: null, off: V(), hop: 0, hx: 0, hz: 0, seed: r(), scare: 0, sc: SCALE[vr] * (0.92 + r() * 0.16) * (kind === 0 ? 1.18 : 1.1) });
  const flocks = [
    { kind: 0, birds: Array.from({ length: 24 }, (_, i) => bird(0, 0, i)), c: V(), alt: 17, R: 24, cruise: 8.5, spd: 1, mode: 'fly', t: 26, freq: 14, range: 5 },
    { kind: 1, birds: Array.from({ length: 14 }, (_, i) => bird(1, [1, 2, 1, 3, 2, 3][i % 6], i)), c: V(), alt: 9, R: 15, cruise: 9.5, spd: -1, mode: 'fly', t: 14, freq: 27, range: 6 },
  ];
  const waders = Array.from({ length: 6 }, (_, i) => bird(2, 4, i)); const wade = { ang: 1.4, dir: 1, t: 3, go: 1 };
  const trees = () => physics.statics.filter((s) => s.tag === 'tree' && s.ref); let treeList = [], obstacles = [];
  const seen = new Set(); const refreshTrees = () => { seen.clear(); treeList = trees().filter((s) => !seen.has(s.ref.id) && seen.add(s.ref.id)).map((s) => ({ s, x: s.ref.x, z: s.ref.z, top: L.height(s.ref.x, s.ref.z) + s.ref.h + 1.5, r: s.ref.kind === 'elder' ? 7 : s.ref.kind === 'palm' ? 2.2 : 3.6 })); obstacles = treeList.concat(physics.statics.filter((s) => s.tag === 'trunk' && s.b).map((s) => ({ x: s.b.x, z: s.b.z, top: s.b.y + 2.5, r: 2 }))); };
  const GROVES = [L.PLACES.elder, L.PLACES.grove, L.PLACES.jungle, L.PLACES.pond, L.PLACES.crystals, L.PLACES.boulders].map((g) => ({ x: g.x, z: g.z }));
  const w = V(), d = V(), tmp = V();
  // place everybody
  flocks.forEach((f) => f.birds.forEach((b, i) => { const a = i / f.birds.length * 6.28; const q = f.kind ? L.PLACES.elder : { x: 20, z: 96 }; b.p.set(q.x + Math.cos(a) * f.R * (0.5 + r() * 0.6), f.alt + 4 + r() * 6, q.z + Math.sin(a) * f.R * (0.5 + r() * 0.6)); b.v.set(-Math.sin(a) * f.spd, 0, Math.cos(a) * f.spd).multiplyScalar(f.cruise); f.c.set(q.x, f.alt, q.z); }));
  const shore = (ang, o) => { const R = L.shoreR(ang) + o; tmp.set(Math.cos(ang) * R, 0, Math.sin(ang) * R); tmp.y = Math.max(L.height(tmp.x, tmp.z), -0.02); return tmp; };
  const waderSpot = (b) => { b.p.copy(shore(wade.ang + (b.i - 2.5) * 0.012, 0)); };
  waders.forEach((b) => { b.st = RUN; b.fold = 1; b.leg = 1; waderSpot(b); b.dAng = (b.i - 2.5) * 0.012 + (r() - 0.5) * 0.006; });

  /** Pick a landing spot for bird b near site {x,z,ref?,kind}. */
  let taken = [];
  function spot(f, b, site) {
    b.ref = null;
    if (site.tree) { const ref = site.tree.ref, ps = ref.perches; if (!ps || !ps.length) { if (taken.includes(ref)) return false; taken.push(ref); b.tgt.copy(site.tree.b); b.tgt.y += site.tree.r2; return true; }
      for (let k = 0; k < 9; k++) { const q = ps[(b.i + k) % ps.length], a = r() * 6.28, R = Math.min(q.r || 0.4, 1.4) * Math.sqrt(r()) * 0.7; tmp.set(q.pos.x + Math.cos(a) * R, q.pos.y, q.pos.z + Math.sin(a) * R); let free = true; for (const o of taken) if (o.isVector3 && o.distanceToSquared(tmp) < 0.3) free = false; if (!free) continue; b.ref = q.pos; b.off.subVectors(tmp, q.pos); b.tgt.copy(tmp); taken.push(tmp.clone()); return true; } return false; }
    if (site.rock) { const s = site.rock; const a = b.seed * 6.28, R = 0.55 * Math.sqrt(b.seed); b.tgt.set(s.c.x + Math.cos(a) * s.radii.x * R, 0, s.c.z + Math.sin(a) * s.radii.z * R); b.tgt.y = physics.groundAt(b.tgt.x, b.tgt.z, 200, 0).y; return true; }
    const a = b.i * 2.4, R = 0.7 * Math.sqrt(b.i + 0.5) * 1.25; b.tgt.set(site.x + Math.cos(a) * R, 0, site.z + Math.sin(a) * R); b.tgt.y = L.height(b.tgt.x, b.tgt.z); return b.tgt.y > 0.05;
  }
  function roost(f, shelter) {
    refreshTrees(); const near = (o) => Math.hypot(o.x - f.c.x, o.z - f.c.z), sites = []; const safe = (o) => Math.hypot(o.x - P.x, o.z - P.z) > (shelter ? 4 : 13);
    if (f.kind === 0 && !shelter) { const an = Math.atan2(f.c.z, f.c.x) + (r() - 0.5) * 0.5, R = L.shoreR(an) - 5 - r() * 5; const g = { x: Math.cos(an) * R, z: Math.sin(an) * R }; if (safe(g)) sites.push(g); const rk = physics.statics.filter((s) => s.tag === 'rock' && s.radii && L.shoreR(Math.atan2(s.c.z, s.c.x)) - Math.hypot(s.c.x, s.c.z) < 30 && Math.hypot(s.c.x - f.c.x, s.c.z - f.c.z) < 60 && safe(s.c)); if (rk.length) sites.push({ rock: rk[Math.floor(r() * rk.length)] }); }
    const ts = treeList.filter((t) => safe(t) && (f.kind === 1 ? t.s.ref.kind !== 'palm' : t.s.ref.kind === 'palm' || shelter)).sort((a, b) => near(a) - near(b)).slice(0, f.kind ? 3 : 2); ts.forEach((t) => sites.push({ tree: t.s }));
    if (!sites.length) return false; let n = 0; taken = [];
    f.birds.forEach((b, i) => { if (b.st !== FLY) return; for (let k = 0; k < sites.length; k++) if (spot(f, b, sites[(i + k) % sites.length])) { b.st = LAND; b.t = i * 0.35 + r() * 1.5; n++; return; } });
    f.mode = 'roost'; f.t = shelter ? 40 : 24 + r() * 22; return n > 0;
  }
  function takeoff(b, awayX, awayZ, hard) { if (b.st === FLY) return; b.st = FLY; b.ref = null; const l = Math.hypot(awayX, awayZ) || 1, k = hard ? 3.6 : 1.8; b.v.set((awayX / l) * k + (r() - 0.5) * 2, 3.2 + r() * 1.6, (awayZ / l) * k + (r() - 0.5) * 2); b.t = 1.1; b.scare = 0; env.call?.(b, true); }
  const scatter = (pos, R, delay = 0.35) => { const go = (b) => { if (b.st === FLY && b.kind !== 2) return; const D = Math.hypot(b.p.x - pos.x, b.p.z - pos.z); if (D < R && !b.scare) b.scare = 0.02 + r() * delay + D * 0.012; }; flocks.forEach((f) => { f.birds.forEach(go); }); waders.forEach(go); };

  function fly(f, b, dt, i, frame) {
    const p = b.p, v = b.v, a = b.a; const landing = b.st === LAND && b.t <= 0;
    if (landing) { // glide to the spot from slightly above, flare, touch down
      if (b.ref) b.tgt.copy(b.ref).add(b.off); d.subVectors(b.tgt, p); const h = Math.hypot(d.x, d.z), dist = d.length(); d.y += Math.min(3.5, h * 0.3); const sp = Math.min(f.cruise, 1.1 + dist * 0.75); d.setLength(sp); const k = 1 - Math.exp(-dt * (dist < 6 ? 5 : 2)); v.lerp(d, k); p.addScaledVector(v, dt);
      if (dist < 0.16 || (dist < 0.5 && v.y < 0 && p.y < b.tgt.y + 0.05)) { b.st = PERCH; b.p.copy(b.tgt); b.t = 1 + r() * 4; v.set(0, 0, 0); } b.near = clamp(1 - dist / 5);
    } else {
      b.near = 0; if (b.st === LAND) b.t -= dt;
      if ((frame + i) % 2 === 0) { a.set(0, 0, 0); let n = 0, cx = 0, cy = 0, cz = 0, vx = 0, vy = 0, vz = 0; const R2 = f.range * f.range;
        for (const o of f.birds) { if (o === b || o.st === PERCH) continue; const dx = o.p.x - p.x, dy = o.p.y - p.y, dz = o.p.z - p.z, q = dx * dx + dy * dy + dz * dz; if (q > R2 * 4) continue; if (q < 5.5) { const k = 5 / (q + 0.15); a.x -= dx * k; a.y -= dy * k * 0.7; a.z -= dz * k; } if (q < R2 * 1.5) { cx += dx; cy += dy; cz += dz; vx += o.v.x; vy += o.v.y; vz += o.v.z; n++; } }
        if (n) { const k = 1 / n; a.x += cx * k * 0.35 + (vx * k - v.x) * 0.5; a.y += cy * k * 0.25 + (vy * k - v.y) * 0.3; a.z += cz * k * 0.35 + (vz * k - v.z) * 0.5; }
        // circle around the flock centre with a personal radius
        const ox = p.x - f.c.x, oz = p.z - f.c.z, ol = Math.hypot(ox, oz) + 1e-3, R = f.R * (0.65 + b.seed * 0.7), out = clamp((ol - R) / 10, -1, 1), q = f.spd; const tx = (-oz / ol) * q - (ox / ol) * out * 1.4, tz = (ox / ol) * q - (oz / ol) * out * 1.4; a.x += (tx * f.cruise - v.x) * 0.55; a.z += (tz * f.cruise - v.z) * 0.55;
        const gy = Math.max(env.ground(p.x + v.x * 0.9, p.z + v.z * 0.9), 0), alt = gy + f.alt * (0.7 + b.seed * 0.6) + noise2(ctx.time.t * 0.13 + b.seed * 90, i, 5) * 4; a.y += clamp((alt - p.y) * 0.4, -3, 5); if (p.y < gy + 3) a.y += (gy + 3 - p.y) * 9;
        for (const t of obstacles) { const dx = p.x + v.x * 0.5 - t.x, dz = p.z + v.z * 0.5 - t.z, q2 = dx * dx + dz * dz, rr = t.r + 2; if (q2 < rr * rr && p.y < t.top) { const l = Math.sqrt(q2) + 0.1, k = (rr - l) * 7; a.x += (dx / l) * k; a.z += (dz / l) * k; a.y += 5; } }
        const o = env.wind; ctx.env.windAt(p.x, p.z, o); a.x += o.x * 0.12; a.z += o.z * 0.12; const al = a.length(); if (al > 14) a.multiplyScalar(14 / al); }
      if (b.t > 0 && b.st === FLY) { b.t -= dt; a.y += 6 * dt; }
      v.addScaledVector(a, dt); const sp = v.length(), lim = f.cruise * (b.t > 0 && b.st === FLY ? 1.25 : 1.05), mn = b.t > 0 ? 2 : f.cruise * 0.72; if (sp > lim) v.multiplyScalar(damp(1, lim / sp, 6, dt)); else if (sp < mn) v.multiplyScalar(damp(1, mn / sp, 4, dt)); v.y = clamp(v.y, -4.5, 5); p.addScaledVector(v, dt);
    }
    // attitude
    const sp = v.length() + 1e-3, yaw = Math.atan2(v.x, v.z), dy = wrapAngle(yaw - b.yaw); b.yaw = dampAngle(b.yaw, yaw, 6, dt); const flare = b.near || 0; b.pitch = damp(b.pitch, Math.asin(clamp(v.y / sp, -1, 1)) * 0.7 + flare * 0.75 + (sp < 5 ? 0.3 : 0), 5, dt); b.bank = damp(b.bank, clamp(-dy * 3.2 * Math.min(1, sp / 5), -1.05, 1.05) + (f.kind ? 0 : Math.sin(ctx.time.t * 0.9 + b.seed * 40) * 0.1), 4, dt);
    // effort: climbing and slow flight flap hard, otherwise gulls glide on stiff wings
    const glide = f.kind === 0 ? smoothstep(-0.15, 0.35, noise2(ctx.time.t * 0.22 + b.seed * 50, b.i * 3.3, 9)) : smoothstep(0.35, 0.7, noise2(ctx.time.t * 0.5 + b.seed * 50, b.i * 3.3, 9)); const eff = clamp(0.5 + v.y * 0.16 + (6 - sp) * 0.07) * (1 - glide * (v.y < 1 && !flare ? 1 : 0)) + flare * 0.5 + (b.t > 0 && b.st === FLY ? 0.6 : 0);
    b.amp = damp(b.amp, clamp(eff, 0, 1) * (f.kind ? 0.72 : 0.78), 4, dt); b.ph += dt * f.freq * (0.75 + 0.5 * Math.min(eff, 1)) * (b.vr === 3 ? 1.35 : 1); if (b.ph > 628) b.ph -= 628.3185; b.dih = damp(b.dih, f.kind ? 0.1 : 0.2, 3, dt); b.fold = damp(b.fold, 0, 9, dt); b.leg = damp(b.leg, flare > 0.05 ? 1 : 0, 6, dt); b.head = damp(b.head, -b.pitch * 0.5, 6, dt); b.spread = damp(b.spread, flare * 1.0 + Math.abs(b.bank) * 0.35, 5, dt);
  }
  function perch(b, dt) {
    if (b.ref) { b.p.copy(b.ref).add(b.off); } b.t -= dt; const fear = P.distanceTo(b.p);
    if (b.hop > 0) { b.hop -= dt * 3.4; b.p.x += b.hx * dt; b.p.z += b.hz * dt; const g = b.tgt.y; b.p.y = g + Math.sin(clamp(b.hop) * Math.PI) * 0.09; if (b.hop <= 0) b.p.y = b.tgt.y = b.ref || !b.site ? physics.groundAt(b.p.x, b.p.z, g + 0.4, 0.3).y : g; }
    else if (b.t < 0) { const q = r(); if (q < 0.45) { b.peck = 1; b.t = 1 + r() * 2; } else if (q < 0.75 && !b.ref) { const a = b.yaw + (r() - 0.5) * 1.6; b.yawT = a; b.hop = 1; b.hx = Math.sin(a) * 0.9; b.hz = Math.cos(a) * 0.9; b.t = 0.7 + r() * 2; } else { b.yawT = b.yaw + (r() - 0.5) * 2.4; b.t = 0.6 + r() * 3; } }
    b.yaw = dampAngle(b.yaw, b.yawT ?? b.yaw, 7, dt); const pk = b.peck > 0 ? (b.peck -= dt * 0.9, Math.max(0, Math.sin(b.peck * 9.4))) : 0; b.pitch = damp(b.pitch, 0.32 - pk * 0.75, 12, dt); b.head = damp(b.head, -0.32 - pk * 0.8 + Math.sin(ctx.time.t * 0.7 + b.seed * 30) * 0.12, 12, dt); b.bank = damp(b.bank, 0, 8, dt); b.amp = damp(b.amp, 0, 14, dt); b.fold = damp(b.fold, 1, 5, dt); b.leg = 1; b.spread = damp(b.spread, 0, 5, dt); b.ph = 0;
    return fear;
  }
  const legLen = (b) => (b.kind === 1 ? 0.10 : 0.115) * b.sc;
  function write(m, i, b, dy) { place(m, i, b.p.x, b.p.y + dy, b.p.z, b.yaw, b.pitch, b.bank, b.sc); set4(m.A, i, b.ph, b.amp, b.fold, b.dih); set4(m.B, i, b.leg, b.head, b.spread, b.vr); }

  let scan = 0;
  const api = {
    flocks, waders, scatter, draw, roost: () => flocks.forEach((f) => roost(f)), shakeTree(id, x, z) { scatter({ x, z }, 5, 0.25); },
    update(dt, frame) {
      const e = ctx.env, storm = e.storm > 0.4 || e.rain > 0.65 || e.snow > 0.6; if (!treeList.length || (scan -= dt) < 0) { refreshTrees(); scan = 9; }
      const danger = (5.5 + ctx.player.speed * 1.15) * (1 - 0.55 * (ctx.player.stealth || 0));
      for (const f of flocks) {
        // the circling centre follows the player along the coast (gulls) or from grove to grove (parrots)
        if (f.kind === 0) { const pa = Math.hypot(P.x, P.z) > 8 ? Math.atan2(P.z, P.x) : 1.4, R = L.shoreR(pa) - 4; f.c.x = damp(f.c.x, Math.cos(pa) * R + Math.sin(ctx.time.t * 0.05) * 14, 0.12, dt); f.c.z = damp(f.c.z, Math.sin(pa) * R + Math.cos(ctx.time.t * 0.043) * 14, 0.12, dt); }
        else { if (!f.goal || (f.gt = (f.gt || 0) - dt) < 0) { let best = GROVES[0], bs = 1e9; for (const g of GROVES) { const s = Math.hypot(g.x - P.x, g.z - P.z) + r() * 45 + (g === f.goal ? 60 : 0); if (s < bs) { bs = s; best = g; } } f.goal = best; f.gt = 22 + r() * 15; } f.c.x = damp(f.c.x, f.goal.x, 0.25, dt); f.c.z = damp(f.c.z, f.goal.z, 0.25, dt); }
        f.t -= dt; const down = f.mode === 'roost'; if (!down && (f.t < 0 || storm || (f.kind && e.night > 0.7))) { if (!roost(f, storm)) f.t = 8; } else if (down && f.t < 0) { if (storm || e.night > 0.75) f.t = 15; else { f.mode = 'fly'; f.t = 24 + r() * 22; for (const b of f.birds) if (b.st !== FLY && !b.scare) b.scare = 0.1 + r() * 4; } }
        for (let i = 0; i < f.birds.length; i++) { const b = f.birds[i];
          if (b.scare > 0 && (b.scare -= dt) <= 0) { b.scare = 0; if (b.st === PERCH) takeoff(b, b.p.x - P.x, b.p.z - P.z, true); else if (b.st === LAND) b.st = FLY; }
          if (b.st === PERCH) { const D = perch(b, dt); if (D < danger * (b.ref ? 0.55 : 1) && !b.scare) { b.scare = 0.01; scatter(b.p, 3.5, 0.5); } if (b.st === PERCH) { } } else fly(f, b, dt, i, frame); }
      }
      // waders patter along the wet sand and flee low over the water
      const pa = Math.atan2(P.z, P.x), nearShore = Math.hypot(P.x, P.z) > 66; wade.t -= dt; if (wade.t < 0) { wade.go = wade.go ? 0 : 1; wade.t = wade.go ? 1.6 + r() * 3 : 1.2 + r() * 2.6; if (r() < 0.25) wade.dir *= -1; } const gap = Math.abs(wrapAngle(wade.ang - pa)) * 100; if (nearShore && gap > 48 && waders[0].st === RUN) { wade.ang = pa + r.sign() * 0.3; waders.forEach(waderSpot); } if (gap < 10) wade.dir = Math.sign(wrapAngle(wade.ang - pa)) || 1; if (wade.go) wade.ang += (wade.dir * 1.5 * dt) / 104;
      for (const b of waders) { const t = ctx.time.t; if (b.st === RUN) { const o = -0.55 + 0.9 * Math.sin(t * 0.62 + b.seed * 1.2), q = shore(wade.ang + b.dAng, o), dx = q.x - b.p.x, dz = q.z - b.p.z, D = Math.hypot(dx, dz); const sp = Math.min(2.3, D * 3); if (D > 0.03) { b.p.x += (dx / D) * sp * dt; b.p.z += (dz / D) * sp * dt; } b.p.y = Math.max(L.height(b.p.x, b.p.z), -0.03); if (sp > 0.25) b.yaw = dampAngle(b.yaw, Math.atan2(dx, dz), 9, dt); b.ph += dt * (6 + sp * 16) * (sp > 0.25 ? 1 : 0); b.amp = damp(b.amp, sp > 0.25 ? 1 : 0, 12, dt); b.fold = 1; b.leg = 1; const pk = sp < 0.3 ? Math.max(0, Math.sin(t * 7 + b.seed * 20)) * step(Math.sin(t * 0.9 + b.seed * 50)) : 0; b.pitch = damp(b.pitch, 0.12 - pk * 0.5, 16, dt); b.head = damp(b.head, -pk * 0.6, 16, dt); b.bank = 0;
          const D2 = Math.hypot(b.p.x - P.x, b.p.z - P.z); if (D2 < danger * 0.9 && !b.scare) scatter(b.p, 9, 0.25); if (b.scare > 0 && (b.scare -= dt) <= 0) { b.scare = 0; b.st = FLY; b.t = 3.2 + r(); b.v.set((b.p.x - P.x) * 0.3, 2.6, (b.p.z - P.z) * 0.3); if (b.i === 0) { wade.ang += (Math.sign(wrapAngle(wade.ang - pa)) || 1) * 0.24; env.call?.(b, true); } } }
        else { b.t -= dt; const q = shore(wade.ang + b.dAng, b.t > 0.6 ? 7 : -0.4); d.subVectors(q, b.p); const D = d.length(); d.y = (b.t > 0.6 ? 1.3 : 0.05) - b.p.y + Math.max(q.y, 0) + Math.min(1.5, D * 0.12); d.setLength(Math.min(8, 1.2 + D * 1.1)); b.v.lerp(d, 1 - Math.exp(-dt * 2.6)); b.p.addScaledVector(b.v, dt); b.yaw = dampAngle(b.yaw, Math.atan2(b.v.x, b.v.z), 7, dt); b.pitch = damp(b.pitch, 0.1, 5, dt); b.bank = damp(b.bank, 0, 4, dt); b.ph += dt * 46; b.amp = 0.75; b.fold = damp(b.fold, 0, 12, dt); b.leg = 0; b.spread = 0.3; b.dih = 0.12; if (D < 0.35 && b.t < 0.6) { b.st = RUN; b.p.y = q.y; } } }
      draw();
    },
  };
  return api;
  function draw() { let n = 0; for (const b of flocks[0].birds) write(seaMesh, n++, b, b.st === PERCH ? legLen(b) : 0); if (Math.hypot(waders[0].p.x - ctx.camera.position.x, waders[0].p.z - ctx.camera.position.z) < 90) for (const b of waders) write(seaMesh, n++, b, b.st === RUN ? legLen(b) : 0); seaMesh.flush(n);
      n = 0; for (const b of flocks[1].birds) write(parMesh, n++, b, b.st === PERCH ? legLen(b) : 0); parMesh.flush(n); }
}
const step = (x) => (x > 0.2 ? 1 : 0);
