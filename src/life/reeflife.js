// Life on the reef: shoals and single fish of ten kinds, reef sharks, sea snakes, eagle rays and turtles. They keep to the water around
// Coral, swim over and around coral and rock, and give way to her. Nothing here ever hurts her.
//
// Hunting them. Every animal is one entry of ctx.sealife.prey:
//   {kind, name, pos (live Vector3, its middle), r (body radius, m), size (length, m), catchable, state: 'free' | 'limp' | 'held' | 'gone', object, hp}
//   ctx.sealife.near(pos, reach, dir?, cone?)  the closest free or limp animal, or null
//   prey.hit({kind: 'paw' | 'bite', dir, damage})  paw: small fish drift stunned for a few seconds, big animals flee. bite: a small fish ends up in her mouth
//   prey.take() / prey.release(vel)            hold a small fish (move prey.object while holding) / let it go: in water it swims off, on land it flaps and is gone after a while
//   prey.eat()                                 gone for good. Whatever is gone comes back out of the blue after about a minute (RETURN)
// If ctx.fight and ctx.carry exist (paw, bite and pick up buttons), all of that is signed up with them on its own.
// Events: `seaHit {prey, kind, pos}` · `seaCatch {prey}` · `seaEaten {prey, pos}`.
import * as THREE from 'three';
import { clamp, lerp, damp, dampAngle, wrapAngle, smoothstep, noise2, rng } from '../core/util.js';
import { Mesher, swarm, place, set4 } from './geo.js';
import { critterMat } from './insects.js';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z), TAU = Math.PI * 2, RETURN = 60;

// ------------------------------------------------------------------ shapes, all 1 unit long with the nose at +Z
const blade = (m, a, b, c, d, t, w0, w1) => { const p = [a, b, c, d], A = p.map((q, i) => m.v(q[0] + t[0], q[1] + t[1], q[2] + t[2], i === 1 || i === 2 ? w1 : w0)), B = p.map((q, i) => m.v(q[0] - t[0], q[1] - t[1], q[2] - t[2], i === 1 || i === 2 ? w1 : w0)); m.quad(A[0], A[1], A[2], A[3]); m.quad(B[3], B[2], B[1], B[0]); };
function fishGeo() { // body height is set per animal in the shader. aW.w = 1 on fins
  const m = new Mesher(); m.color('#fff'); m.loft([[-0.36, 0.014, 0.040], [-0.28, 0.026, 0.062], [-0.14, 0.050, 0.120], [0.02, 0.066, 0.158], [0.17, 0.068, 0.158], [0.29, 0.058, 0.122], [0.39, 0.040, 0.076], [0.46, 0.022, 0.038], [0.49, 0.010, 0.018]].map(([z, rx, ry]) => ({ z, rx, ry })), 9);
  const fin = (pts) => { const q = pts.map((p) => m.v(...p, [0, 0, 0, 1])); for (let i = 1; i < q.length - 1; i++) m.tri(q[0], q[i], q[i + 1]); };
  fin([[0, 0, -0.34], [0, 0.12, -0.45], [0, 0.17, -0.56], [0, 0.05, -0.49], [0, 0, -0.47], [0, -0.05, -0.49], [0, -0.17, -0.56], [0, -0.12, -0.45]]);
  fin([[0, 0.10, 0.24], [0, 0.185, 0.16], [0, 0.215, 0.02], [0, 0.205, -0.12], [0, 0.17, -0.25], [0, 0.05, -0.27], [0, 0.09, -0.1]]); fin([[0, -0.12, 0.0], [0, -0.20, -0.08], [0, -0.18, -0.22], [0, -0.045, -0.27], [0, -0.09, -0.12]]);
  for (const k of [-1, 1]) { fin([[k * 0.062, -0.02, 0.19], [k * 0.13, 0.0, 0.06], [k * 0.15, -0.06, 0.03], [k * 0.12, -0.10, 0.07], [k * 0.062, -0.055, 0.17]]); fin([[k * 0.03, -0.13, 0.16], [k * 0.05, -0.23, 0.05], [k * 0.03, -0.14, 0.06]]); }
  return m.build();
}
function sharkGeo() { // aW.x = tip darkness, aW.w = 1 on fins
  const m = new Mesher(); m.color('#fff'); m.loft([[-0.40, 0.010, 0.016, 0.012], [-0.34, 0.017, 0.022, 0.010], [-0.25, 0.028, 0.034, 0.006], [-0.12, 0.048, 0.056, 0.002], [0.02, 0.066, 0.076, 0], [0.14, 0.074, 0.082, 0], [0.24, 0.072, 0.074, 0.001], [0.33, 0.064, 0.058, 0.004], [0.40, 0.052, 0.042, 0.008], [0.455, 0.037, 0.026, 0.011], [0.49, 0.019, 0.013, 0.012], [0.50, 0.006, 0.005, 0.012]].map(([z, rx, ry, y]) => ({ z, rx, ry, y })), 12);
  const r = [0, 0, 0, 1], t = [1, 0, 0, 1], q = [0.35, 0, 0, 1]; blade(m, [0, 0.072, 0.13], [0, 0.185, -0.005], [0, 0.18, -0.035], [0, 0.07, 0.005], [0.005, 0, 0], r, t); blade(m, [0, 0.036, -0.20], [0, 0.066, -0.255], [0, 0.062, -0.27], [0, 0.03, -0.25], [0.003, 0, 0], r, t); blade(m, [0, -0.028, -0.21], [0, -0.062, -0.265], [0, -0.058, -0.28], [0, -0.022, -0.26], [0.003, 0, 0], r, q);
  blade(m, [0, 0.028, -0.35], [0, 0.185, -0.505], [0, 0.165, -0.525], [0, 0.002, -0.415], [0.004, 0, 0], r, t); blade(m, [0, 0.008, -0.36], [0, -0.085, -0.455], [0, -0.078, -0.47], [0, 0.012, -0.415], [0.004, 0, 0], r, t);
  for (const k of [-1, 1]) { blade(m, [k * 0.058, -0.03, 0.205], [k * 0.225, -0.082, 0.045], [k * 0.215, -0.082, 0.015], [k * 0.056, -0.04, 0.095], [0, 0.005, 0], r, t); blade(m, [k * 0.022, -0.042, -0.10], [k * 0.075, -0.066, -0.17], [k * 0.068, -0.066, -0.185], [k * 0.02, -0.036, -0.155], [0, 0.003, 0], r, q); }
  return m.build();
}
function snakeGeo() { // a long thin tube with a paddle for a tail
  const m = new Mesher(), n = 46, R = []; m.color('#fff'); for (let i = 0; i <= n; i++) { const t = i / n, z = 0.5 - t, head = smoothstep(0, 0.012, t) * lerp(1, 1.18, smoothstep(0.05, 0.03, t) * smoothstep(0, 0.02, t)), b = lerp(0.0115, 0.0165, smoothstep(0.03, 0.4, t)) * lerp(1, 0.62, smoothstep(0.6, 0.93, t)) * head, pad = smoothstep(0.91, 0.955, t) * smoothstep(1.004, 0.985, t); R.push({ z, rx: Math.max(0.0008, b * (1 - 0.72 * smoothstep(0.90, 0.95, t))), ry: Math.max(0.0012, b * smoothstep(1.003, 0.985, t) + 0.0165 * pad) }); }
  m.loft(R.reverse(), 8); return m.build();
}
function rayGeo() { // span 1. aW.x = |place along the wing|
  const m = new Mesher(), nu = 18, nv = 9, id = [[], []]; m.color('#fff');
  for (let s = 0; s < 2; s++) for (let i = 0; i <= nu; i++) { id[s][i] = []; const u = (i / nu) * 2 - 1, a = Math.abs(u), front = 0.27 - 0.26 * a ** 1.35, back = -0.20 - 0.02 * a - 0.02 * Math.cos(a * 9) * (1 - a), th = 0.052 * (1 - a) ** 1.4 + 0.0025; for (let j = 0; j <= nv; j++) { const v = j / nv, z = lerp(front, lerp(back, 0.0, a ** 2.2), v), k = Math.sin(Math.PI * Math.pow(v, 0.72)); id[s][i][j] = m.v(u * 0.5, (s ? -0.7 : 1) * th * k, z, [a, 0, s, 0]); } }
  for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) { const f = (s) => [id[s][i][j], id[s][i][j + 1], id[s][i + 1][j + 1], id[s][i + 1][j]]; m.quad(...f(0)); m.quad(...f(1).reverse()); }
  m.weight(0, 0, 0, 0); m.loft([[0.15, 0.062, 0.040, 0], [0.25, 0.055, 0.040, 0.003], [0.32, 0.040, 0.030, 0.002], [0.37, 0.026, 0.014, -0.004], [0.385, 0.010, 0.005, -0.006]].map(([z, rx, ry, y]) => ({ z, rx, ry, y })), 10); m.weight(0, 1, 0, 0); m.limb([0, 0.004, -0.17], [0, 0.004, -0.62], 0.011, 0.005, 5); m.limb([0, 0.004, -0.62], [0, 0.0, -1.1], 0.005, 0.001, 4);
  for (const k of [-1, 1]) blade(m, [k * 0.02, 0, -0.17], [k * 0.085, 0, -0.235], [k * 0.05, 0, -0.27], [k * 0.01, 0, -0.23], [0, 0.003, 0], [0, 0, 0, 0], [0, 0, 0, 0]); return m.build();
}
function turtleGeo() { // aW = (reach along the flipper, side, fore 1 / hind -1, part: 0 shell, 1 skin, 2 belly)
  const m = new Mesher(); m.color('#fff'); const n = 10, seg = 16, top = [], bot = []; const out = (a) => { const s = Math.sin(a), c = Math.cos(a); return [s * 0.315 * (1 - 0.10 * Math.max(0, -c)), 0.02 + c * (c > 0 ? 0.34 : 0.40)]; };
  for (let i = 0; i <= n; i++) { top[i] = []; bot[i] = []; const q = i / n; for (let k = 0; k < seg; k++) { const [x, z] = out((k / seg) * TAU), h = 0.155 * Math.pow(Math.max(0, 1 - q * q), 0.62); m.weight(0, 0, 0, 0); top[i].push(m.v(x * q, h * (1 + 0.06 * Math.max(0, 1 - Math.abs(x * q) * 14)), z * q)); m.weight(0, 0, 0, 2); bot[i].push(m.v(x * q * 0.97, -0.055 * Math.pow(Math.max(0, 1 - q ** 4), 0.7), z * q)); } }
  for (let i = 0; i < n; i++) for (let k = 0; k < seg; k++) { const j = (k + 1) % seg; m.quad(top[i][k], top[i + 1][k], top[i + 1][j], top[i][j]); m.quad(bot[i][j], bot[i + 1][j], bot[i + 1][k], bot[i][k]); }
  m.weight(0, 0, 0, 1); m.loft([[0.28, 0.062, 0.050, 0.01], [0.38, 0.055, 0.046, 0.022], [0.44, 0.068, 0.060, 0.03], [0.50, 0.066, 0.058, 0.03], [0.55, 0.045, 0.038, 0.022], [0.58, 0.016, 0.016, 0.012]].map(([z, rx, ry, y]) => ({ z, rx, ry, y })), 9);
  const flip = (k, fore, L) => { const rows = L.map(([x, z0, z1, t], i) => { const w = [i / (L.length - 1), k, fore, 1]; return [m.v(k * x, 0.012 + t, z0, w), m.v(k * x, 0.012 + t, z1, w), m.v(k * x, 0.012 - t, z1, w), m.v(k * x, 0.012 - t, z0, w)]; }); for (let i = 0; i < rows.length - 1; i++) { const a = rows[i], b = rows[i + 1]; for (let e = 0; e < 4; e++) { const f = (e + 1) % 4; k > 0 ? m.quad(a[e], b[e], b[f], a[f]) : m.quad(a[f], b[f], b[e], a[e]); } } };
  for (const k of [-1, 1]) { flip(k, 1, [[0.20, 0.32, 0.18, 0.022], [0.32, 0.33, 0.19, 0.018], [0.42, 0.27, 0.13, 0.013], [0.53, 0.15, 0.03, 0.009], [0.62, 0.0, -0.06, 0.004]]); flip(k, -1, [[0.15, -0.24, -0.34, 0.016], [0.22, -0.30, -0.42, 0.012], [0.27, -0.38, -0.49, 0.005]]); } return m.build();
}

// ------------------------------------------------------------------ fish kinds: n per shoal, length, body height x, length x, how deep they like it (0 bed .. 1 surface), spread of the shoal, speed
const KINDS = [
  { name: 'blue tang', n: 9, size: 0.27, h: 1.5, l: 0.92, lay: 0.35, spread: 1.5, sp: 0.8 },
  { name: 'yellow tang', n: 8, size: 0.22, h: 1.75, l: 0.88, lay: 0.2, spread: 1.3, sp: 0.6 },
  { name: 'butterflyfish', n: 2, size: 0.21, h: 1.8, l: 0.92, lay: 0.15, spread: 0.45, sp: 0.5 },
  { name: 'angelfish', n: 1, size: 0.40, h: 1.7, l: 0.95, lay: 0.2, spread: 0.3, sp: 0.55 },
  { name: 'anthias', n: 26, size: 0.13, h: 1.02, l: 1.05, lay: 0.32, spread: 1.7, sp: 0.35 },
  { name: 'fusilier', n: 24, size: 0.27, h: 0.80, l: 1.12, lay: 0.62, spread: 2.3, sp: 1.5 },
  { name: 'sergeant', n: 12, size: 0.18, h: 1.4, l: 0.92, lay: 0.45, spread: 1.5, sp: 0.6 },
  { name: 'parrotfish', n: 2, size: 0.55, h: 1.1, l: 1.0, lay: 0.12, spread: 0.9, sp: 0.75 },
  { name: 'grouper', n: 1, size: 0.72, h: 1.18, l: 1.0, lay: 0.08, spread: 0.2, sp: 0.4 },
  { name: 'barracuda', n: 5, size: 0.95, h: 0.42, l: 1.12, lay: 0.75, spread: 2.0, sp: 0.55 },
];
const SHOALS = [4, 0, 5, 6, 7, 1, 2, 8, 4, 3, 9, 2]; // which kinds are about at once, most important first
const FISH_FS = `{ float z=vBP.z,y=vBP.y*vB.y,Y=vBP.y/.158,k=vA.z,fin=vW.w; vec3 c; float eye=1.; vec2 e0=vec2(.375,.022*vB.y);
  float tail=smoothstep(-.335,-.36,z);
  if(k<.5){ c=mix(vec3(.02,.13,.62),vec3(.05,.28,.85),smoothstep(-.6,.5,Y)); float sw=smoothstep(.12,.05,abs(Y-.50+.9*(z+.02)*(z+.02)*9.))*step(-.33,z)*step(z,.33); sw=max(sw,smoothstep(.16,.09,abs(Y+.02+1.4*(z+.12)))*step(z,.02)*step(-.33,z)); c=mix(c,vec3(.008,.012,.05),sw); c=mix(c,vec3(1.,.72,.02),tail); if(fin>.5&&z>-.33) c=mix(c,vec3(.01,.02,.10),smoothstep(1.15,1.35,abs(Y))); }
  else if(k<1.5){ c=mix(vec3(1.,.74,.02),vec3(1.,.86,.10),Y*.5+.5); c=mix(c,vec3(1.),smoothstep(.10,.05,abs(Y))*smoothstep(-.26,-.29,z)*step(-.34,z)*(1.-fin)); }
  else if(k<2.5){ float d=sin((Y*1.1+z*7.5)*6.5); c=mix(vec3(.95,.94,.86),vec3(1.,.74,.05),smoothstep(-.02,-.22,z)); c=mix(c,c*vec3(.35,.38,.45),smoothstep(.72,.95,d)*(1.-fin)*step(z,.27)); c=mix(c,vec3(.01),smoothstep(.035,.024,abs(z-.375+.02*Y))*(1.-fin)); c=mix(c,vec3(.01),smoothstep(.075,.06,length(vec2(z+.21,(y-.10)*.8)))); if(fin>.5) c=mix(vec3(1.,.72,.05),vec3(.02),smoothstep(1.28,1.34,abs(Y))*step(-.33,z)); eye=.0; }
  else if(k<3.5){ float w=sin((length(vec2(z+.42,y*1.15))*36.)); c=mix(vec3(.02,.05,.30),vec3(.45,.75,1.),smoothstep(.45,.85,w)); c=mix(c,vec3(1.,.70,.05),max(tail,smoothstep(.33,.37,z)*.9)); c=mix(c,vec3(.01,.01,.05),smoothstep(.04,.03,abs(z-.335))*(1.-fin)); if(fin>.5&&z>-.33) c=mix(c,vec3(.95,.55,.04),smoothstep(1.2,1.3,Y)); }
  else if(k<4.5){ c=mix(vec3(1.,.36,.10),vec3(1.,.13,.34),vA.w>.72?1.:smoothstep(.1,-.3,z)*.6); c=mix(c,vec3(1.,.62,.50),smoothstep(-.1,-.8,Y)*.7); c=mix(c,vec3(.75,.25,1.),smoothstep(.05,.03,abs(y+.01-(.375-z)*.12))*step(.25,z)*(1.-fin)); if(fin>.5) c=mix(c,vec3(1.,.55,.65),.45); }
  else if(k<5.5){ c=mix(vec3(.62,.80,.92),vec3(.03,.30,.72),smoothstep(-.35,.35,Y)); c=mix(c,vec3(1.,.80,.06),max(smoothstep(.13,.07,abs(Y-.36))*(1.-fin),smoothstep(-.26,-.36,z)*step(-.1,Y))); }
  else if(k<6.5){ c=mix(vec3(.80,.86,.82),vec3(.92,.80,.10),smoothstep(.15,.75,Y)); float b=0.; for(int i=0;i<5;i++) b=max(b,smoothstep(.034,.022,abs(z-.25+float(i)*.118+.01*Y))); c=mix(c,vec3(.015,.02,.04),b*step(-.9,Y)*(fin>.5&&z<-.33?0.:1.)); }
  else if(k<7.5){ vec2 q=vec2(z*17.,Y*4.2); q.x+=.5*mod(floor(q.y),2.); float s=length(fract(q)-.5); vec3 a=vA.w>.5?vec3(.02,.52,.50):vec3(.10,.42,.78),b=vA.w>.5?vec3(.95,.38,.52):vec3(.30,.80,.45); c=mix(b,a,smoothstep(.18,.48,s)); c=mix(c,vec3(1.,.62,.45),smoothstep(-.55,-.9,Y)*.7); c=mix(c,a*1.25,smoothstep(.26,.32,z)); c=mix(c,vec3(1.,.45,.55),smoothstep(.02,.012,abs(abs(y+.004)-.030))*step(.30,z)*(1.-fin)); c=mix(c,vec3(.95,.90,.78),smoothstep(.455,.468,z)*step(abs(y),.02)); if(fin>.5) c=mix(a*1.2,vec3(1.,.42,.50),smoothstep(.75,1.15,abs(sin(z*30.)*.4+Y*.7))); }
  else if(k<8.5){ vec2 q=vec2(z*21.,Y*4.6+z*3.),i=floor(q); vec2 o=fract(sin(vec2(dot(i,vec2(12.9,78.2)),dot(i,vec2(39.3,11.1))))*4375.5)*.5+.25; c=mix(vec3(.42,.09,.05),vec3(.58,.17,.09),smoothstep(.3,-.6,Y)+.35*sin(z*15.)); c=mix(c,vec3(.25,.62,1.),smoothstep(.17,.10,length(fract(q)-o))); if(fin>.5) c=mix(c,vec3(.10,.03,.08),smoothstep(1.1,1.4,abs(Y))); }
  else { c=mix(vec3(.86,.90,.92),vec3(.20,.27,.32),smoothstep(.0,.75,Y)); c*=1.-.45*smoothstep(.55,.9,sin(z*62.))*smoothstep(-.2,.35,Y)*(1.-fin); if(fin>.5) c=mix(vec3(.24,.28,.30),vec3(.04),tail*.7); c=mix(c,vec3(.05),smoothstep(.010,.004,abs(y+.006+.05*(z-.44)))*step(.36,z)*(1.-fin)); }
  if(fin>.5) c*=.80+.28*sin((abs(Y)*1.6+z*3.)*26.); else { c*=.90+.10*sin(z*190.)*sin(Y*40.+z*60.); c=mix(c,c*.55,smoothstep(.014,.0,abs(length(vec2(z-.415,y))-.17))*step(z,.29)*.7); float ey=length((vec2(z,y)-e0)*vec2(1.,1.)); float R=k>7.5?.020:.030; if(eye>.5){ c=mix(c,k>3.5&&k<4.5?vec3(.6,.3,.9):vec3(.96,.90,.72),smoothstep(R+.004,R-.002,ey)); c=mix(c,vec3(.005),smoothstep(R*.66+.003,R*.66-.002,ey)); } else c=mix(c,vec3(.03,.03,.05),smoothstep(R,R-.006,ey)); }
  diffuseColor.rgb=c; }`;
const SHARK_FS = `{ float z=vBP.z,y=vBP.y; float n=sin(z*37.+vA.w*9.)*sin(z*23.+y*40.)*.006; vec3 up=mix(vec3(.17,.20,.22),vec3(.24,.23,.20),vA.w),c=mix(vec3(.80,.82,.80),up,smoothstep(-.022,.004,y+n-.012*smoothstep(.1,.5,z)));
  if(vW.w>.5){ c=up; c=mix(c,vec3(.012,.014,.018),smoothstep(.60,.74,vW.x)); if(abs(vBP.x)>.05&&!gl_FrontFacing) c=mix(c,vec3(.7),.3); }
  else { float g=0.; for(int i=0;i<5;i++) g=max(g,smoothstep(.0042,.0015,abs(z-.262+float(i)*.017-.10*abs(y)))); c=mix(c,vec3(.03),g*step(-.030,y)*step(y,.030)*step(.05,abs(vBP.x))*.6); float ey=length(vec2(z-.415,y-.018)); c=mix(c,vec3(.62,.62,.42),smoothstep(.0098,.0082,ey)); c=mix(c,vec3(.004),smoothstep(.0040,.0025,length(vec2((z-.415)*2.,y-.018)))); float mth=abs(length(vec2(z-.33,vBP.x*1.15))-.078); c=mix(c,vec3(.10,.04,.04),smoothstep(.0035,.0015,mth)*step(y,-.012)*step(.36,z)); }
  diffuseColor.rgb=c*(.93+.07*sin(z*140.)*sin(y*170.)); }`;
const SNAKE_FS = `{ float t=.5-vBP.z, b=sin(t*3.1416*2.*21.); vec3 lt=mix(vec3(.42,.60,.72),vec3(.72,.78,.74),smoothstep(.0,-.01,vBP.y)); vec3 c=mix(lt,vec3(.012,.014,.022),smoothstep(-.12,.12,b+.15)); if(t<.030) c=mix(vec3(.95,.80,.20),vec3(.015),smoothstep(.010,.014,t)*step(abs(vBP.y),.02)); c=mix(c,vec3(.95,.82,.25),smoothstep(.003,.001,abs(t-.030))); c*=.86+.18*sin(t*520.)*sin(atan(vBP.x,vBP.y)*9.); diffuseColor.rgb=c; }`;
const RAY_FS = `{ vec2 q=vBP.xz*vec2(27.,25.); q.x=abs(q.x); vec2 i=floor(q); vec2 o=fract(sin(vec2(dot(i,vec2(12.9,78.2)),dot(i,vec2(39.3,11.1))))*4375.5)*.44+.28; float d=length(fract(q)-o),s=smoothstep(.235,.17,d)-.55*smoothstep(.13,.08,d); vec3 c=mix(vec3(.035,.055,.085),vec3(.78,.84,.86),clamp(s,0.,1.)*step(vBP.z,.26)); c=mix(c,vec3(.86,.88,.86),step(.5,vW.z)*smoothstep(1.,.86,vW.x)); if(vW.y>.5) c=vec3(.02,.025,.035); if(vBP.z>.27){ c=mix(vec3(.05,.07,.10),vec3(.75),step(vBP.y,-.006)); float ey=length(vec2(vBP.z-.315,vBP.y-.006)); c=mix(c,vec3(.004),smoothstep(.011,.008,ey)); } diffuseColor.rgb=c; }`;
const TURTLE_FS = `{ vec3 c; float p=vW.w; vec2 q=vBP.xz;
  if(p<.5){ vec2 u=vec2(q.x*6.2,q.y*5.4); float best=9.,sec=9.; vec2 id=vec2(0.); for(int j=-1;j<=1;j++) for(int i=-1;i<=1;i++){ vec2 g=floor(u)+vec2(i,j); vec2 s=g+vec2(.5+.5*mod(g.y,2.),.5); float d=length(u-s); if(d<best){ sec=best; best=d; id=g; } else sec=min(sec,d); } float e=sec-best; float ray=sin(atan(u.x-id.x-.5,u.y-id.y-.5)*9.+id.x*3.)*.5+.5; c=mix(vec3(.10,.075,.03),vec3(.42,.27,.08),ray*smoothstep(.75,.2,best)); c=mix(vec3(.62,.52,.30),c,smoothstep(.02,.10,e)); c=mix(c,vec3(.55,.45,.24),smoothstep(.9,1.,length(vec2(q.x/.315,(q.y-.02)/.36)))); }
  else if(p>1.5) c=vec3(.80,.72,.48); else { vec2 g=vec2(vBP.z,vBP.x)*24.; vec2 i=floor(g); vec2 o=fract(sin(vec2(dot(i,vec2(12.9,78.2)),dot(i,vec2(39.3,11.1))))*4375.5)*.3+.35; float d=length(fract(g)-o); c=mix(vec3(.20,.17,.09),vec3(.72,.64,.42),smoothstep(.30,.46,d)); if(vBP.y<-.0&&abs(vW.x)<.01) c=vec3(.78,.70,.50); if(vBP.z>.40){ float ey=length(vec2(vBP.z-.50,vBP.y-.045)); c=mix(c,vec3(.005),smoothstep(.016,.012,ey)); } }
  diffuseColor.rgb=c; }`;

export function createReefLife(ctx) {
  const { layout: L, physics: ph, scene, events: ev } = ctx, P = ctx.player, r = rng(4711), low = ctx.quality.tier === 'low', cam = ctx.camera.position, DS = { side: THREE.DoubleSide };
  const top = (x, z) => ctx.reef ? ctx.reef.topAt(x, z) : ph.groundY(x, z), sea = (x, z) => ph.waterAt(x, z), hub = V(), a = V(), b = V();

  const shoals = [], prey = []; let maxFish = 0;
  const mkPrey = (o) => { const q = { hp: 1, state: 'free', t: 0, catchable: false, object: new THREE.Object3D(), pos: V(), vel: V(), spin: 0, ...o }; prey.push(q); return q; };
  for (const [i, k] of SHOALS.entries()) { if (low && i > 6) break; const K = KINDS[k], n = Math.max(1, Math.round(K.n * (low ? 0.6 : 1))); maxFish += n; const s = { K, k, i, c: V(), g: V(), v: V(), on: false, wait: i * 0.15, t: 0, panic: 0, f: [] };
    for (let j = 0; j < n; j++) { const seed = r(), size = K.size * (0.82 + seed * 0.4); s.f.push(mkPrey({ kind: 'fish', name: K.name, s, size, r: Math.max(0.10, size * 0.32), catchable: size < 0.62, hp: size < 0.62 ? 1 : 3, o: V((r() - 0.5) * 2, (r() - 0.5) * 1.1, (r() - 0.5) * 2), yaw: r() * TAU, pitch: 0, ph: r() * TAU, seed, scare: 0 })); } shoals.push(s); }
  const mats = {
    fish: critterMat(ctx, 'rfish', { ...DS, rough: 0.28, glow: 0.09, vs: 'p.z*=aB.x; p.y*=aB.y; float k=clamp(.40-p.z,0.,1.3), wv=sin(aA.x-p.z*4.4); p.x+=wv*aA.y*k*k+aB.z*p.z*p.z*.8; n.z+=cos(aA.x-p.z*4.4)*aA.y*k*2.;', fs: FISH_FS }),
    shark: critterMat(ctx, 'shark', { ...DS, rough: 0.42, glow: 0.05, vs: 'float k=clamp(.36-p.z,0.,1.); float q=aA.x-p.z*4.6; p.x+=sin(q)*aA.y*k*k*1.25+aA.z*p.z*p.z*.55; n.z+=cos(q)*aA.y*k*2.2;', fs: SHARK_FS }),
    snake: critterMat(ctx, 'ssnake', { rough: 0.35, glow: 0.07, vs: 'float t=.5-p.z,q=aA.x-t*15.; float en=aA.y*mix(.25,1.,smoothstep(0.,.35,t)); p.x+=sin(q)*en+aA.z*p.z*p.z*.8; float dq=15.*cos(q)*en; n=normalize(vec3(n.x,n.y,n.z-dq*n.x)); p.y+=sin(aA.x*.37-t*5.)*.012*t;', fs: SNAKE_FS }),
    ray: critterMat(ctx, 'eray', { ...DS, rough: 0.45, glow: 0.06, vs: 'float w=aW.x, q=aA.x-w*1.7; p.y+=(sin(q)*.30*aA.y+.03)*w*w; n.x-=sign(p.x)*sin(q)*aA.y*w*.9; if(aW.y>.5){ float t=clamp(-p.z-.17,0.,1.); p.x+=sin(aA.x*.7-t*4.)*.05*t+aA.z*t*t*.5; p.y+=sin(aA.x*.5-t*3.)*.05*t; }', fs: RAY_FS }),
    turtle: critterMat(ctx, 'turtle', { ...DS, rough: 0.6, glow: 0.06, vs: 'if(abs(aW.y)>.5){ float f=step(0.,aW.z); float q=f>.5?aA.x:aA.x*.5+aW.y*1.57; float w=aW.x; p.y+=(sin(q)*(f>.5?.34:.10)*aA.y+.02)*w*w; p.z+=cos(q)*(f>.5?.13:.05)*aA.y*w; p.x-=aW.y*abs(sin(q))*.05*w; } else if(aW.w>.5) p.x+=aA.z*(p.z-.28)*.6;', fs: TURTLE_FS }),
  };
  const big = { shark: { n: low ? 2 : 3, geo: sharkGeo, size: [1.9, 2.7], turn: 0.55, sp: 1.35, flee: 5, lo: 0.9, hi: 0.8, deep: 3.2, far: [10, 24], keep: 4.6, r: 0.1 }, snake: { n: 3, geo: snakeGeo, size: [1.15, 1.6], turn: 1.3, sp: 0.62, flee: 1.7, lo: 0.10, hi: 0.4, deep: 1.0, far: [3.5, 13], keep: 1.5, r: 0.07, hug: 1.3 }, ray: { n: low ? 1 : 2, geo: rayGeo, size: [1.4, 1.9], turn: 0.5, sp: 1.25, flee: 4, lo: 0.7, hi: 0.7, deep: 2.4, far: [9, 22], keep: 3.6, r: 0.2 }, turtle: { n: low ? 1 : 2, geo: turtleGeo, size: [0.95, 1.25], turn: 0.55, sp: 0.75, flee: 2.6, lo: 0.4, hi: 0.35, deep: 1.7, far: [6, 18], keep: 2.4, r: 0.3 } };
  const beasts = [], mesh = { fish: swarm(fishGeo(), mats.fish, maxFish) };
  for (const k in big) { const B = big[k]; mesh[k] = swarm(B.geo(), mats[k], B.n); mesh[k].castShadow = !low && k !== 'snake'; for (let i = 0; i < B.n; i++) { const size = lerp(B.size[0], B.size[1], r()); beasts.push(mkPrey({ kind: k, name: { shark: 'reef shark', snake: 'sea snake', ray: 'eagle ray', turtle: 'sea turtle' }[k], B, i, size, r: size * B.r + 0.05, hp: 6, yaw: r() * TAU, pitch: 0, rate: 0, roll: 0, sp: 0, ph: r() * TAU, seed: r(), g: V(), gt: 0, on: false, wait: 0.4 + i * 1.3, amp: 0.2, fear: 0, side: r.sign() })); } }
  for (const k in mesh) { mesh[k].name = 'sea ' + k; mesh[k].receiveShadow = true; scene.add(mesh[k]); }

  // ---------------------------------------------------------------- places
  /** A random spot at sea lo..hi metres from her with at least `deep` metres of free water. ahead = width of the fan in front of her to look in, 0 = all round. */
  function spot(out, lo, hi, deep, tries = 14, ahead = 0) {
    for (let i = 0; i < tries; i++) { const an = ahead && i < tries - 4 ? P.yaw + (r() - 0.5) * ahead : r() * TAU, d = lerp(lo, hi, r()), x = P.pos.x + Math.sin(an) * d, z = P.pos.z + Math.cos(an) * d; const R = Math.hypot(x, z); if (R < 78 || R > 172) continue; const h = top(x, z), w = sea(x, z); if (!(w - h > deep)) continue; out.set(x, h, z); return true; } return false;
  }
  const pushOff = (q, reach, k, dt) => { a.set(q.pos.x - hub.x, (q.pos.y - hub.y) * 1.3, q.pos.z - hub.z); const d = a.length(); if (d >= reach || d < 1e-4) return 0; const f = 1 - d / reach; q.vel.addScaledVector(a, (k * f * dt) / d); return f; };

  // ---------------------------------------------------------------- hit, caught, let go
  function lose(q, sec = RETURN) { q.state = 'gone'; q.t = sec; q.shown = false; }
  function limp(q, sec) { if (q.state === 'gone' || q.state === 'held') return; q.state = 'limp'; q.t = sec; q.spin = (r() - 0.5) * 5; q.roll = 0; place1(q); }
  const place1 = (q) => { q.object.position.copy(q.pos); q.object.rotation.set(-q.pitch, q.yaw, q.roll || 0, 'YXZ'); };
  for (const q of prey) {
    q.hit = (h) => {
      if (q.state === 'gone' || q.state === 'held') return; const dir = h.dir || a.copy(q.pos).sub(hub).normalize(); q.vel.addScaledVector(dir, q.catchable ? 2.6 : 1.8); for (let i = 0; i < 7; i++) ctx.deep?.bubble(q.pos.x, q.pos.y, q.pos.z, (r() - 0.5) * 1.4, r() * 0.8, (r() - 0.5) * 1.4, 0.008 + r() * 0.01); ev.emit('seaHit', { prey: q, kind: h.kind, pos: q.pos });
      if (q.kind === 'fish') { for (const f of q.s.f) if (f !== q) f.scare = 1; q.s.panic = 1; if (!q.catchable) { q.scare = 1; q.hp -= h.damage || 1; if (q.hp <= 0) { q.hp = 3; limp(q, 5); } return; } if (h.kind === 'bite' && q.take()) return; limp(q, 7); }
      else { q.fear = 1; q.away = 9; q.gt = 0; }
    };
    if (!q.catchable) continue;
    q.item = { object: q.object, r: Math.min(0.16, q.size * 0.32), mass: 1, name: q.name, tag: 'fish', enabled: false, listed: true, grip: { quat: new THREE.Quaternion().setFromEuler(new THREE.Euler(0, Math.PI / 2, 0)) }, reach: 1.3, can: () => q.state === 'limp' && q.shown, onPick: () => { q.state = 'held'; q.flap = 1; ev.emit('seaCatch', { prey: q }); }, onDrop: (it, info) => { q.release(info?.vel); return true; }, onBite: () => q.eat() };
    q.take = () => { if (q.state === 'held' || q.state === 'gone') return false; place1(q); if (ctx.carry) { if (ctx.carry.held || !ctx.carry.take(q.item)) return false; } else q.item.onPick(); return true; };
    q.release = (vel) => { if (q.state !== 'held') return; q.pos.copy(q.object.position); q.vel.set(vel?.x || 0, vel?.y || 0, vel?.z || 0); q.yaw = P.yaw + 1.57; q.pitch = 0; q.state = 'limp'; q.t = 1.2; q.spin = 0; q.roll = 0; };
    q.eat = () => { const m = q.object.position; for (let i = 0; i < 10 && P.under; i++) ctx.deep?.bubble(m.x, m.y, m.z, (r() - 0.5), r() * 0.6, (r() - 0.5), 0.01); if (q.state === 'held' && ctx.carry?.held === q.item) { ctx.carry.letGo(); } ev.emit('seaEaten', { prey: q, pos: m.clone() }); lose(q); };
  }
  let signed = null; function signUp() { // paw, bite and pick up belong to other modules, which may arrive later or not at all
    if (signed === ctx.fight || !ctx.fight) return; signed = ctx.fight; for (const q of prey) ctx.fight.add({ pos: q.pos, r: q.r, name: q.name, tag: 'sea', prey: q, alive: () => q.shown && (q.state === 'free' || q.state === 'limp'), onHit: (h) => { q.hit(h); } }); if (ctx.carry) for (const q of prey) if (q.item) { q.item.enabled = true; Object.assign(q.item, ctx.carry.add(q.item)); ctx.carry.items.forEach((it) => { if (it.object === q.object) q.item = it; }); }
  }

  // ---------------------------------------------------------------- one frame
  let n = 0, hit = V();
  /** Stunned or thrown: drifts belly up in water; on land it flaps about, then is gone. */
  function drift(q, dt) {
    const w = sea(q.pos.x, q.pos.z), h = top(q.pos.x, q.pos.z), wet = q.pos.y < w; q.t -= dt; if (wet) { const k = Math.exp(-2.4 * dt); q.vel.multiplyScalar(k); q.vel.y += (0.16 - q.vel.y) * (1 - k); q.dry = 0; } else { q.vel.y -= 9.8 * dt; q.dry = (q.dry || 0) + dt; } q.pos.addScaledVector(q.vel, dt);
    const g = wet ? h + q.r * 0.5 : ph.groundAt(q.pos.x, q.pos.z, q.pos.y + 0.3, 0.4, GA).y + q.r * 0.3; if (q.pos.y < g) { q.pos.y = g; if (!wet && q.vel.y < 0) { q.vel.set(q.vel.x * 0.3, r() < 0.5 && q.dry < 14 ? 0.7 + r() * 1.3 : 0, q.vel.z * 0.3); q.yaw += (r() - 0.5) * 1.6; } } if (wet && q.pos.y > w - 0.08) q.pos.y = w - 0.08;
    q.roll = wrapAngle(damp(q.roll || 0, q.dry ? 1.5 : 2.6, 1.6, dt)); q.yaw += q.spin * dt; q.spin *= Math.exp(-1.2 * dt); q.pitch = damp(q.pitch, 0, 3, dt); q.ph += dt * (q.dry ? 26 : 3); if (wet && q.t < 0) { q.state = 'free'; q.roll = 0; q.scare = 1; } if (q.dry > 25) lose(q); place1(q);
  }
  const GA = { y: 0, n: V(), s: null }, M3 = new THREE.Matrix4(), SC = V();
  function drawObject(q, m, i) { SC.setScalar(q.size); M3.compose(q.object.position, q.object.quaternion, SC); M3.toArray(m.instanceMatrix.array, i * 16); }
  function drawFish(q, dt, amp, bend) { const m = mesh.fish, K = q.s.K; if (q.state === 'free') place(m, n, q.pos.x, q.pos.y, q.pos.z, q.yaw, q.pitch, 0, q.size); else drawObject(q, m, n); set4(m.A, n, q.ph, amp, q.s.k, q.seed); set4(m.B, n, K.l, K.h, bend, 0); n++; }

  function updateFish(dt, frame, T, near) {
    n = 0; const view = 40, go = Math.hypot(P.vel.x, P.vel.z), wake = P.mode === 'swim' ? smoothstep(0.4, 4, P.vel.length()) : 0;
    for (const s of shoals) {
      if (!s.on) for (const q of s.f) if (q.state === 'gone') q.t -= dt;
      const K = s.K, dc = Math.hypot(s.c.x - cam.x, s.c.z - cam.z), left = go > 1.6 && dc > 27 && (s.c.x - P.pos.x) * P.vel.x + (s.c.z - P.pos.z) * P.vel.z < 0, busy = s.f.some((q) => q.state === 'held' || q.state === 'limp'); if (s.on && (!near || dc > view + 8 || left)) { s.on = false; s.wait = 0.5 + r() * 2; }
      if (!s.on) { for (const q of s.f) if (q.state === 'free') q.shown = false; s.wait -= dt; if (near && s.wait < 0) { s.wait = 0.7; const first = !s.met; if (spot(s.g, first ? 5 : 24, first ? 20 : 33, 1.2 + K.size * 1.5, 14, first ? 3.6 : go > 1 ? 1.7 : 0)) { s.met = s.on = true; s.c.copy(s.g); s.t = 0; s.fresh = true; } } if (!busy) continue; }
      if (s.on) { s.t -= dt; if (s.t < 0) { s.t = 4 + r() * 9 / (0.5 + K.sp); const R0 = Math.hypot(P.pos.x - s.c.x, P.pos.z - s.c.z); spot(s.g, 3, R0 > 22 ? 12 : 20, 1.1 + K.size * 1.5, 8); }
        const gx = s.g.x - s.c.x, gz = s.g.z - s.c.z, gl = Math.hypot(gx, gz) + 0.01, v = Math.min(K.sp, gl * 0.4) * (1 + s.panic * 1.5); s.v.x += ((gx / gl) * v - s.v.x) * Math.min(1, dt * 1.2); s.v.z += ((gz / gl) * v - s.v.z) * Math.min(1, dt * 1.2); s.c.x += s.v.x * dt; s.c.z += s.v.z * dt; s.panic = damp(s.panic, 0, 0.5, dt); s.w = sea(s.c.x, s.c.z); }
      const gx = s.v.x, gz = s.v.z;
      for (let i = 0; i < s.f.length; i++) { const q = s.f[i];
        if (q.state === 'gone') { if ((q.t -= dt) < 0 && s.on) { q.state = 'free'; q.hp = q.catchable ? 1 : 3; q.vel.set(0, 0, 0); q.roll = 0; q.shown = true; if (dc > 16) q.pos.set(s.c.x, s.w - 1, s.c.z); else { const an = (ctx.cam?.yaw ?? P.yaw) + Math.PI + (r() - 0.5) * 3; q.pos.set(cam.x + Math.sin(an) * 20, s.w - 1, cam.z + Math.cos(an) * 20); if (top(q.pos.x, q.pos.z) > s.w - 1) { q.state = 'gone'; q.shown = false; q.t = 2; } } } /* swims in from behind the camera */ continue; }
        if (q.state === 'held') { q.shown = true; q.flap = damp(q.flap || 0, 0.12, 0.35, dt); q.pos.copy(q.object.position); q.ph += dt * (6 + q.flap * 26); drawFish(q, dt, 0.16 + 0.55 * q.flap * (0.5 + 0.5 * Math.sin(T * 2.3 + q.seed * 9)), 0); continue; }
        if (q.state === 'limp') { q.shown = true; drift(q, dt); if (q.state === 'limp') drawFish(q, dt, q.dry ? 0.7 : 0.1, 0); continue; }
        if (!s.on) continue; const sd = q.seed * 60, spr = K.spread * (1 + s.panic * 0.9), h = top(q.pos.x, q.pos.z), lo = h + 0.10 + q.size * 0.32, hi = s.w - 0.14 - q.size * 0.3, tx = s.c.x + (q.o.x + noise2(T * 0.22 + sd, 3, i) * 0.8) * spr, tz = s.c.z + (q.o.z + noise2(T * 0.22 + sd, 9, i) * 0.8) * spr, lane = lerp(lo, Math.max(lo, hi), K.lay), ty = lane + (q.o.y * 0.8 + noise2(T * 0.3 + sd, 17, i) * 0.4) * Math.min(spr * 0.55, Math.max(0, hi - lo) * 0.45);
        if (s.fresh || !q.shown) { q.pos.set(tx, ty, tz); q.vel.set(gx, 0, gz); q.shown = true; }
        const dx = tx - q.pos.x, dz = tz - q.pos.z, kk = 0.9 + s.panic * 2; q.vel.x += (dx * kk + gx * 1.6 - q.vel.x * 1.7) * dt; q.vel.z += (dz * kk + gz * 1.6 - q.vel.z * 1.7) * dt; q.vel.y += ((ty - q.pos.y) * 2.2 - q.vel.y * 2.4) * dt;
        const f = pushOff(q, 1.5 + q.size * 1.2 + wake * 1.3, 26 + wake * 26, dt); if (f > 0.25) q.scare = Math.max(q.scare, f); q.scare = damp(q.scare, 0, 1.1, dt); const vmax = 1.4 + K.sp + q.scare * 4, vl = q.vel.length(); if (vl > vmax) q.vel.multiplyScalar(vmax / vl); q.pos.addScaledVector(q.vel, dt); if (hi > lo) { if (q.pos.y < lo) { q.pos.y = damp(q.pos.y, lo, 7, dt); q.vel.y = Math.max(0, q.vel.y); } if (q.pos.y > hi) { q.pos.y = hi; q.vel.y = Math.min(0, q.vel.y); } } else { q.pos.x -= q.vel.x * dt * 1.2; q.pos.z -= q.vel.z * dt * 1.2; q.vel.x -= q.pos.x - s.c.x > 0 ? dt * 3 : -dt * 3; q.pos.y = Math.min(q.pos.y, s.w - 0.1); }
        const sp = Math.hypot(q.vel.x, q.vel.z), want = sp > 0.06 ? Math.atan2(q.vel.x, q.vel.z) : q.yaw, dy = wrapAngle(want - q.yaw); q.yaw = dampAngle(q.yaw, want, 3 + q.scare * 9, dt); q.pitch = damp(q.pitch, clamp(q.vel.y / (sp + 0.5), -0.6, 0.6), 4, dt); q.ph += dt * (4.5 + Math.hypot(sp, q.vel.y) * (3.2 / (0.2 + q.size))); const cd = (q.pos.x - cam.x) ** 2 + (q.pos.z - cam.z) ** 2; if (cd > view * view) continue; drawFish(q, dt, 0.13 + Math.min(0.24, sp * 0.09) + q.scare * 0.1, clamp(dy, -0.8, 0.8)); }
      s.fresh = false; }
    mesh.fish.flush(n);
  }

  function updateBeasts(dt, T, near) {
    const cnt = { shark: 0, snake: 0, ray: 0, turtle: 0 };
    for (const q of beasts) { const B = q.B, dc = Math.hypot(q.pos.x - cam.x, q.pos.z - cam.z); if (q.on && (!near || dc > 52 || dc > 34 && Math.hypot(P.vel.x, P.vel.z) > 1.6 && (q.pos.x - P.pos.x) * P.vel.x + (q.pos.z - P.pos.z) * P.vel.z < 0)) { q.on = q.shown = false; q.wait = (q.away > 0 ? 25 : 2) + r() * 5; q.away = 0; }
      if (!q.on) { q.wait -= dt; if (!near || q.wait > 0) continue; q.wait = 0.8; const snake = q.kind === 'snake', f = !q.met && snake; if (!spot(q.g, f ? 5 : snake ? 14 : 27, f ? 12 : snake ? 22 : 36, B.deep, 14, Math.hypot(P.vel.x, P.vel.z) > 1 ? 1.6 : 2.6)) continue; q.on = q.shown = q.met = true; const w = sea(q.g.x, q.g.z); q.pos.set(q.g.x, snake ? q.g.y + 0.3 : lerp(q.g.y + B.lo, w - B.hi, 0.35 + r() * 0.4), q.g.z); q.yaw = Math.atan2(P.pos.x - q.pos.x, P.pos.z - q.pos.z) + (r() - 0.5); q.sp = B.sp; q.gt = 0; q.vy = 0; }
      // where to: loops around her at a polite distance, now and then a pass close by
      q.away = Math.max(0, (q.away || 0) - dt); q.fear = damp(q.fear, 0, 0.35, dt); q.gt -= dt; const gd = Math.hypot(q.g.x - q.pos.x, q.g.z - q.pos.z); if (q.gt < 0 || gd < 2.2 + B.sp) { q.gt = 9 + r() * 12; if (q.away > 0) { const an = Math.atan2(q.pos.x - hub.x, q.pos.z - hub.z) + (r() - 0.5) * 0.8; q.g.set(q.pos.x + Math.sin(an) * 30, 0, q.pos.z + Math.cos(an) * 30); } else spot(q.g, B.far[0] * (r() < 0.35 ? 0.5 : 1), B.far[1], B.deep, 10); q.lay = r(); }
      const dx = q.pos.x - hub.x, dz = q.pos.z - hub.z, dh = Math.hypot(dx, dz), keep = B.keep * (1 + q.fear * 0.8); let want = Math.atan2(q.g.x - q.pos.x, q.g.z - q.pos.z); // give way to her: slide past on the side it is already on
      const d3 = Math.hypot(dx, dz, (q.pos.y - hub.y) * 1.2); if (d3 < keep * 1.5) { const out = Math.atan2(dx, dz), k = smoothstep(keep * 1.5, keep * 0.75, d3), sg = wrapAngle(q.yaw - out) >= 0 ? 1 : -1; want = want + wrapAngle(out + sg * lerp(1.45, 0.2, k) - want) * smoothstep(keep * 1.5, keep * 1.1, d3); if (d3 < keep * 0.55) q.fear = Math.max(q.fear, 0.7); }
      // and to rock: look ahead, take the lower side
      const sx = Math.sin(q.yaw), sz = Math.cos(q.yaw), ahead = 1.2 + q.size * 1.3 + q.sp * 0.8, w = sea(q.pos.x, q.pos.z), here = top(q.pos.x, q.pos.z), h1 = top(q.pos.x + sx * ahead, q.pos.z + sz * ahead), h2 = top(q.pos.x + sx * ahead * 0.5, q.pos.z + sz * ahead * 0.5), cap = w - B.hi - B.lo; let steep = Math.max(h1, h2);
      if (steep > cap - 0.1 || Math.hypot(q.pos.x, q.pos.z) > 170) { const c = 0.7, L1 = top(q.pos.x + Math.sin(q.yaw + c) * ahead, q.pos.z + Math.cos(q.yaw + c) * ahead), R1 = top(q.pos.x + Math.sin(q.yaw - c) * ahead, q.pos.z + Math.cos(q.yaw - c) * ahead); if (Math.abs(L1 - R1) > 0.2) q.side = L1 < R1 ? 1 : -1; want = Math.hypot(q.pos.x, q.pos.z) > 170 ? Math.atan2(-q.pos.x, -q.pos.z) : q.yaw + q.side * 1.4; q.gt = Math.min(q.gt, 2.5); }
      const turn = B.turn * (1 + q.fear * 2.2 + (steep > cap - 0.1 ? 1.2 : 0)), err = wrapAngle(want - q.yaw + (q.kind === 'snake' ? noise2(T * 0.5 + q.seed * 50, 2, 7) * 0.9 : 0)); q.rate = damp(q.rate, clamp(err * 1.1, -turn, turn), 2.2, dt); q.yaw = wrapAngle(q.yaw + q.rate * dt); const v = lerp(B.sp * (0.85 + 0.3 * q.seed), B.flee, clamp(q.fear * 1.3)); q.sp = damp(q.sp, v, q.fear > 0.3 ? 4 : 0.8, dt);
      let lo = Math.max(here, steep) + B.lo, hi = w - B.hi; if (B.hug) hi = Math.min(hi, lo + B.hug); const ty = hi > lo ? lerp(lo, hi, B.hug ? 0.15 + 0.85 * (0.5 + 0.5 * noise2(T * 0.16 + q.seed * 9, 5, 3)) : 0.1 + 0.75 * (q.lay ?? 0.5)) : Math.max(hi, here + 0.2); const vy = clamp((ty - q.pos.y) * 0.7, -q.sp * 0.75, q.sp * 0.75); q.vy = damp(q.vy || 0, vy, 2, dt); q.vel.multiplyScalar(Math.exp(-2 * dt));
      const hv = Math.sqrt(Math.max(0.05, q.sp * q.sp - q.vy * q.vy)); q.pos.x += (Math.sin(q.yaw) * hv + q.vel.x) * dt; q.pos.z += (Math.cos(q.yaw) * hv + q.vel.z) * dt; q.pos.y += (q.vy + q.vel.y) * dt; const bot = top(q.pos.x, q.pos.z) + B.lo * 0.6; if (q.pos.y < bot) q.pos.y = damp(q.pos.y, bot, 5, dt); q.pos.y = Math.min(q.pos.y, w - 0.12);
      // never through her
      a.set(q.pos.x - hub.x, q.pos.y - hub.y, q.pos.z - hub.z); const d = a.length(), min = 0.75 + q.r; if (d < min && d > 1e-3) q.pos.addScaledVector(a, (min - d) / d);
      q.pitch = damp(q.pitch, Math.atan2(q.vy, hv), 3, dt); q.roll = damp(q.roll, clamp(-q.rate * (q.kind === 'ray' ? 1.1 : q.kind === 'shark' ? 0.45 : 0.3), -0.7, 0.7), 2, dt); if (dc > 44) continue;
      const m = mesh[q.kind], i = cnt[q.kind]++, e = q.kind === 'snake' ? 5.2 : q.kind === 'shark' ? 3.1 : q.kind === 'ray' ? 1.55 : 1.5, glide = q.kind === 'shark' || q.kind === 'snake' ? 1 : 0.45 + 0.55 * smoothstep(-0.3, 0.2, noise2(T * 0.13 + q.seed * 20, 8, 1) + q.fear); q.ph += dt * e * (q.sp / B.sp) ** 0.7; q.amp = damp(q.amp, (q.kind === 'shark' ? 0.17 : q.kind === 'snake' ? 0.055 : 1) * glide * (1 + q.fear * 0.3), 1.5, dt);
      place(m, i, q.pos.x, q.pos.y, q.pos.z, q.yaw, q.pitch, q.roll, q.size); set4(m.A, i, q.ph, q.amp, clamp(q.rate, -1.4, 1.4) * (q.kind === 'ray' || q.kind === 'turtle' ? -0.6 : 0.6), q.seed); }
    for (const k in cnt) mesh[k].flush(cnt[k]);
  }

  const api = {
    prey, shoals, beasts, kinds: KINDS, RETURN,
    near(pos, reach = 2, dir = null, cone = 0.2) { let best = null, bd = reach; for (const q of prey) { if (!q.shown || (q.state !== 'free' && q.state !== 'limp')) continue; b.copy(q.pos).sub(pos); const d = b.length() - q.r; if (d > bd) continue; if (dir && b.dot(dir) < cone * b.length()) continue; bd = d; best = q; } return best; },
    /** Bring everything in close at once (tests and pictures). */
    gather() { for (const s of shoals) { s.on = s.met = false; s.wait = 0; } for (const q of beasts) { q.on = q.met = false; q.wait = 0; } },
    update(dt, frame) { signUp(); const T = ctx.time.t; hub.set(P.pos.x, P.pos.y + 0.45, P.pos.z); const R = Math.hypot(cam.x, cam.z), near = R > 70 || P.under && Math.hypot(P.pos.x, P.pos.z) > 70, any = near || api.live; if (!any) return; updateFish(dt, frame, T, near); updateBeasts(dt, T, near); api.live = near || prey.some((q) => q.state === 'held' || q.state === 'limp'); if (!api.live) for (const k in mesh) mesh[k].flush(0); },
  };
  ctx.sealife = api; return api;
}
