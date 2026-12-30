// THE BLUEPRINT. One map, pure data + a height function. No three.js here so node tools can run it.
// Units are metres. +X = east, -Z = north, +Y = up. Sea level is y = 0.
import { clamp, lerp, smoothstep, fbm2, noise2, rng } from '../core/util.js';

export const SEA = 0;
export const WORLD_SIZE = 640;       // terrain + sea floor covers -320..320
export const ISLAND_R = 104;         // mean shoreline radius
export const SPAWN = { x: 14, z: 84, yaw: Math.PI };   // south beach, facing north (yaw 0 = +Z)

export const PLACES = {
  beach:     { x: 14,  z: 84,  r: 14, label: 'Landing Beach' },
  pond:      { x: 30,  z: 12,  r: 13, level: 3.1, depth: 1.9, label: 'Mirror Pond' },
  lookout:   { x: -28, z: -44, r: 5,  h: 27, label: 'The Lookout' },
  elder:     { x: 0,   z: 26,  r: 7,  label: 'Elder Tree' },
  grove:     { x: -34, z: 38,  r: 24, label: 'Whisper Grove' },
  jungle:    { x: 26,  z: 48,  r: 20, label: 'Fern Hollow' },
  boulders:  { x: 58,  z: -28, r: 18, label: 'Boulder Field' },
  yard:      { x: -62, z: 2,   r: 13, h: 4.2, label: 'Tumble Yard' },
  crystals:  { x: 6,   z: -30, r: 8,  h: 6.5, label: 'Glass Garden' },
  palmsW:    { x: -78, z: 46,  r: 14, label: 'West Palms' },
  palmsE:    { x: 82,  z: 26,  r: 14, label: 'East Palms' },
  loft:      { x: -24, z: 2,   r: 13, label: 'Castaway Loft' },
};

/** The Castaway Loft: an abandoned fort of ship timber up in four giant trees, now Coral's den (built by world/fort.js).
 *  Every deck has its own frame: origin x,z on the deck, y = walking surface (world), yaw turns local +Z ("front") to (sin yaw, cos yaw), local +X to (cos yaw, -sin yaw).
 *  x0..z1 = deck rectangle, holes = hatches [x0,z0,x1,z1] a climbing panther comes up through. */
export const FORT = {
  decks: {
    home: { x: -27.75, z: -2.75, y: 17.6, yaw: 0.227, x0: -5.3, x1: 5.3, z0: -3.3, z1: 3.7, trunks: [[-3.336, 0], [3.336, 0]], holes: [[-4.02, 0.5, -2.65, 2.2], [2.65, -2.2, 4.02, -0.5]] },
    porch: { x: -14.5, z: 2, y: 16.9, yaw: 1.86, x0: -2.7, x1: 2.7, z0: -2.3, z1: 3.3, trunks: [[0, 0]], holes: [[-0.7, 0.5, 0.7, 2.2]] },
    nest: { x: -22, z: 10.5, y: 19.2, yaw: 0.3, x0: -2.6, x1: 2.7, z0: -2.3, z1: 3.2, trunks: [[0, 0]], holes: [[-0.7, 0.5, 0.7, 2.2]] },
  },
  /** Little house on the home deck, in its frame. Door in the front wall (z1). */
  house: { x0: -2.25, x1: 2.25, z0: -3.05, z1: 1.0, eave: 2.25, ridge: 3.45, door: [-1.55, 0.05, 2.0] },
  /** Plank bridges: [deck, local x, local z] at both ends. */
  bridges: [{ a: ['home', 5.3, 2.35], b: ['porch', 1.45, -2.3], n: 15, sag: 0.32, w: 0.62 }, { a: ['porch', -1.7, -2.3], b: ['nest', 2.7, -1.25], n: 15, sag: 0.18, w: 0.62 }],
  bed: { x: -1.2, z: -2.05, r: 0.95 },
};
export function fortWorld(d, lx, lz) { const D = FORT.decks[d], c = Math.cos(D.yaw), s = Math.sin(D.yaw); return [D.x + lx * c + lz * s, D.z - lx * s + lz * c]; }
export function fortLocal(d, x, z) { const D = FORT.decks[d], c = Math.cos(D.yaw), s = Math.sin(D.yaw), dx = x - D.x, dz = z - D.z; return [dx * c - dz * s, dx * s + dz * c]; }
/** True where no limb or leaf may be (world point, m = extra margin): decks, house, bridges, hatches, the climb up, and a few open views. */
export function fortClear(x, y, z, m = 0) {
  const dc = Math.hypot(x + 24, z - 2); if (dc > 34 || y > 25 + m) return false;
  for (const k in FORT.decks) {
    const D = FORT.decks[k], [u, v] = fortLocal(k, x, z), h = y - D.y; if (u > D.x0 - 0.3 - m && u < D.x1 + 0.3 + m && v > D.z0 - 0.3 - m && v < D.z1 + 0.5 + m && h > -0.75 - m && h < (k === 'home' ? (Math.abs(u) < 3 + m ? 4.1 : 3) : 2.9) + m) return true;
    for (const q of D.holes) if (h <= 0 && u > q[0] - 0.35 - m && u < q[2] + 0.35 + m && v > q[1] - 0.3 - m && v < q[3] + 0.3 + m) return true;
    const a = Math.atan2(u, v - D.z1 + 1), d = Math.hypot(u, v); if (h > -1.2 - m && h < 2.6 + m && d < 13 && Math.abs(a) < (k === 'home' ? 0.42 : 0.3) && v > 0) return true;      // the view out to the south and east
  }
  for (const b of FORT.bridges) { const A = fortWorld(...b.a), B = fortWorld(...b.b), ux = B[0] - A[0], uz = B[1] - A[1], t = clamp(((x - A[0]) * ux + (z - A[1]) * uz) / (ux * ux + uz * uz)); if (Math.hypot(x - A[0] - ux * t, z - A[1] - uz * t) < 1.0 + m) { const w = lerp(FORT.decks[b.a[0]].y, FORT.decks[b.b[0]].y, t); if (y > w - 0.9 - m && y < w + 2.7 + m) return true; } }
  // the leaps (and vine swings) from the nest back to the front porch, and from the porch deck out toward the Elder Tree
  for (const [N, H] of [[fortWorld('nest', -0.5, -2), fortWorld('home', 1.4, 3.7)], [fortWorld('porch', -2.6, 0.6), fortWorld('porch', -11, 0.6)]]) { const ux = H[0] - N[0], uz = H[1] - N[1], t = clamp(((x - N[0]) * ux + (z - N[1]) * uz) / (ux * ux + uz * uz)); if (Math.hypot(x - N[0] - ux * t, z - N[1] - uz * t) < 1.8 + m && y > 15.5 - m && y < 24.5 + m) return true; }
  return false;
}

/** Trees the panther can climb. kind: broad | palm | elder. h = total height (m), r = trunk radius at base. */
export const CLIMB_TREES = (() => {
  const t = [{ id: 'elder', kind: 'elder', x: 0, z: 26, h: 21, r: 1.25, lean: 0.02 }];
  const add = (kind, x, z, h, r, lean = 0.05) => t.push({ id: kind + t.length, kind, x, z, h, r, lean });
  add('broad', -26, 30, 11, 0.42); add('broad', -41.35, 31.35, 12.5, 0.48); add('broad', -34, 48, 10.5, 0.4); add('broad', -48, 44, 11.5, 0.45); add('broad', -24, 44, 10, 0.38);
  add('broad', 20, 42, 10.5, 0.4); add('broad', 34, 50, 12, 0.46); add('broad', 26, 58, 9.5, 0.38);
  add('broad', 46, 4, 10, 0.42); add('broad', 9, 4, 9.5, 0.4);
  add('broad', -10, -22, 11, 0.44); add('broad', -46, -20, 10.5, 0.42); add('broad', 24, -48, 11, 0.44);
  add('palm', 26, 76, 8.5, 0.2, 0.22); add('palm', 2, 80, 9.5, 0.21, 0.18); add('palm', -76, 44, 9, 0.2, 0.2); add('palm', -82, 52, 8, 0.19, 0.25);
  add('palm', 80, 22, 9, 0.2, 0.2); add('palm', 86, 32, 8.2, 0.19, 0.24); add('palm', 40, 74, 8.8, 0.2, 0.2);
  // the four giants that carry the Castaway Loft. deck = walking height (world) where the climb ends, hatch = heading of the way up through the boards. Keep them last: shards name trees by index.
  for (const [d, i, h, r] of [['home', 0, 26.5, 1.02], ['home', 1, 26, 0.98], ['porch', 0, 24.5, 0.92], ['nest', 0, 29, 1.08]]) { const D = FORT.decks[d], [x, z] = fortWorld(d, ...D.trunks[i]), q = D.holes[i]; add('giant', x, z, h, r, 0); Object.assign(t[t.length - 1], { deck: D.y, hatch: D.yaw + (q[1] < 0 ? Math.PI : 0), fort: d }); }
  add('broad', -3.4, 13, 23, 0.86, 0.02);                                                              // stands between the loft and the Elder Tree; a swinging vine hangs on either side
  return t;
})();

/** Climbable boulders as ellipsoids: centre x,z, radii rx,ry,rz, sink = how much of ry is under ground, yaw. */
export const BOULDERS = (() => {
  const b = []; const r = rng(42);
  const add = (x, z, rx, ry, rz, yaw = r() * 6.28) => b.push({ id: 'rock' + b.length, x, z, rx, ry, rz, yaw, sink: 0.35, seed: b.length + 1 });
  add(58, -28, 5.2, 4.6, 4.6); add(49, -22, 3, 2.4, 2.7); add(66, -20, 3.4, 3, 2.8); add(52, -38, 3.6, 3.4, 3.2); add(67, -36, 2.7, 2.1, 3); add(45, -31, 2, 1.5, 2.2); add(60, -15, 2.2, 1.7, 1.9);
  add(18, 14, 2.1, 1.5, 1.8); add(39, 24, 1.8, 1.4, 2.2); add(-4, 58, 2.4, 1.8, 2); add(-56, 28, 2.6, 2.2, 2.4);
  add(-14, -34, 3.2, 3.4, 2.8); add(-40, -58, 3.4, 3, 3.6); add(4, -62, 2.8, 2.2, 3); add(-70, -26, 2.8, 2.4, 2.4); add(76, 4, 2.2, 1.6, 2); add(-12, 88, 1.9, 1.5, 1.6); add(34, 88, 1.5, 1.1, 1.7);
  return b;
})();

/** Rocks standing in the shallows, a few strokes off the beach. Same kind of ellipsoid as BOULDERS, so they climb the same way. */
export const SEA_ROCKS = (() => {
  const r = rng(77);
  return [0.35, 0.44, 2.2, 2.31, 3.6, 3.7, 4.4, 5.3, 5.41].map((a, i) => { const s = shoreR(a) + 6 + r() * 5, x = Math.cos(a) * s, z = Math.sin(a) * s, big = i % 2 ? 0.72 : 1, rx = (2.1 + r() * 0.8) * big, rz = (1.8 + r() * 0.8) * big; return { id: 'sea' + i, x, z, rx, ry: (1.65 + r() * 0.6) * (big + 0.12), rz, yaw: r() * 6.28, sink: 0.35, seed: 101 + i }; });
})();
/** Tall rock islets offshore: [x, z, radius, height above the sea, seed]. Solid down to the sea floor (src/world/searocks.js). */
export const SEA_STACKS = [[-26, 214, 9, 25, 3], [-44, 205, 5.5, 13, 4], [-34, 232, 6.5, 17, 5], [176, 118, 10, 31, 6], [193, 101, 6, 16, 7], [120, 196, 4.5, 9, 11], [-196, -58, 11, 27, 8], [-187, -84, 6, 14, 9], [60, -214, 9, 22, 10]];
/** The natural arch. Its span runs along yaw; the middle is open water. */
export const SEA_ARCH = { x: 74, z: 206, yaw: 0.35, seed: 21, half: 15, rise: 17, drop: 7, tube: 5.2 };

/** What the castaways lost: small things she can carry home to the loft (src/life/treasures.js). Same order as the places on the shelf. */
export const TREASURES = [
  { id: 'compass', x: 5.5, z: 86.5, yaw: 0.6 }, { id: 'float', x: -80.5, z: 40.5, yaw: 0 }, { id: 'bell', x: 54.2, z: -21.2, yaw: 1.2 }, { id: 'bird', x: 29.6, z: 46.4, yaw: 2.4 },
  { id: 'cup', x: 17.6, z: 21.4, yaw: 0.4 }, { id: 'spyglass', x: -25.2, z: -46.2, yaw: 0.9 }, { id: 'shell', x: 85.2, z: 27.4, yaw: 2.0 }, { id: 'boat', x: -54.4, z: 12.6, yaw: 0.7 },
];

/** Twelve glass sun-shards to find. where: ground | tree:<index in CLIMB_TREES> | rock:<index in BOULDERS> | gate */
export const SHARDS = [
  { x: 14, z: 70, where: 'ground' }, { x: 30, z: 27, where: 'ground' }, { x: 6, z: -30, where: 'ground' }, { x: -28, z: -44, where: 'ground' },
  { x: 0, z: 26, where: 'tree:0' }, { x: -41.35, z: 31.35, where: 'tree:2' }, { x: 34, z: 50, where: 'tree:7' }, { x: 80, z: 22, where: 'tree:18' },
  { x: 58, z: -28, where: 'rock:0' }, { x: -14, z: -34, where: 'rock:11' }, { x: -62, z: -9, where: 'gate' }, { x: -56, z: 28, where: 'rock:10' },
];

/** Interactive, mechanical things in the Tumble Yard (built by game/props.js). */
export const YARD = {
  seesaw: { x: -56, z: 4, yaw: 0.4, len: 5 }, swing: { x: -68, z: 6, yaw: 0 }, plate: { x: -58, z: -4 }, gate: { x: -62, z: -8, yaw: 0 },
  logs: [{ x: -52, z: -4 }, { x: -50, z: 0 }, { x: -70, z: -2 }], crates: [{ x: -66, z: 10 }, { x: -65, z: 11.2 }, { x: -65.5, z: 10.6, y: 1.2 }],
};

/** Main walking loop, used by the walkthrough test and for a worn dirt path texture. */
export const PATH = [[14, 84], [12, 66], [6, 46], [7, 30], [12, 18], [16, -6], [8, -24], [-4, -34], [-6, -46], [-16, -56], [-25, -53], [-28, -46]];
export const PATH_W = [[6, 40], [-14, 40], [-34, 36], [-50, 22], [-58, 8]];
export const PATH_E = [[16, -6], [30, -12], [44, -20], [56, -20]];

const gauss = (dx, dz, r) => Math.exp(-(dx * dx + dz * dz) / (r * r));
export function shoreR(ang) { return ISLAND_R + 13 * noise2(Math.cos(ang) * 1.7 + 5, Math.sin(ang) * 1.7 + 9, 3) + 6 * noise2(Math.cos(ang) * 4 + 1, Math.sin(ang) * 4, 4); }

function rawHeight(x, z) {
  const r = Math.hypot(x, z), R = shoreR(Math.atan2(z, x)), d = R - r;            // d>0 inland metres
  let h;
  if (d < 0) h = -13 * smoothstep(0, 95, -d) - 0.055 * Math.min(-d, 30) + 0.5 * fbm2(x * 0.05, z * 0.05, 3, 21) * smoothstep(4, 40, -d);
  else {
    h = 0.075 * Math.min(d, 18) + 2.6 * smoothstep(14, 46, d);                    // beach then low interior
    h += (fbm2(x * 0.022, z * 0.022, 4, 11) * 3.2 + 0.5) * smoothstep(12, 45, d);
    h += fbm2(x * 0.11, z * 0.11, 3, 12) * 0.45 * smoothstep(10, 26, d);
  }
  // hill: steep cliffs to the west/north, long walkable shoulder from the east
  const L = PLACES.lookout, dx = x - L.x, dz = z - L.z;
  h += 11 * gauss(dx - 12, dz - 2, 30) * smoothstep(0, 30, d);
  const rr = Math.hypot(dx, dz) + 3 * noise2(x * 0.09, z * 0.09, 31);
  h += 11 * smoothstep(20, 6.5, rr) ;
  return h;
}
const flat = (h, x, z, p, target, inner, outer) => lerp(target, h, smoothstep(inner, outer, Math.hypot(x - p.x, z - p.z)));

function pathInfo(x, z, pts) { // distance to polyline + interpolation index
  let best = 1e9, bi = 0, bt = 0;
  for (let i = 0; i < pts.length - 1; i++) { const [ax, az] = pts[i], [bx, bz] = pts[i + 1]; const ux = bx - ax, uz = bz - az; const t = clamp(((x - ax) * ux + (z - az) * uz) / (ux * ux + uz * uz)); const e = Math.hypot(x - ax - ux * t, z - az - uz * t); if (e < best) { best = e; bi = i; bt = t; } }
  return [best, bi, bt];
}
/** Metres to the nearest path centre line (for a worn trail in the ground texture). */
export const pathDistance = (x, z) => Math.min(pathInfo(x, z, PATH)[0], pathInfo(x, z, PATH_W)[0], pathInfo(x, z, PATH_E)[0]);

let climb = null; // ramp heights for the last leg of PATH up to the lookout, made monotonic
function climbHeights() { if (climb) return climb; const n = PATH.length; const h0 = rawHeight(...PATH[5]); climb = PATH.map((p, i) => i <= 5 ? null : 0); const seg = []; let L = 0; for (let i = 5; i < n - 1; i++) { seg.push(Math.hypot(PATH[i + 1][0] - PATH[i][0], PATH[i + 1][1] - PATH[i][1])); L += seg[seg.length - 1]; } let a = 0; climb[5] = h0; for (let i = 6; i < n; i++) { a += seg[i - 6]; climb[i] = lerp(h0, PLACES.lookout.h, a / L); } return climb; }

/** Terrain height in metres. The single source of truth for mesh, physics, placement and AI. */
export function height(x, z) {
  let h = rawHeight(x, z); const P = PLACES;
  h = flat(h, x, z, P.yard, P.yard.h, 11, 20);
  h = flat(h, x, z, P.crystals, P.crystals.h, 5, 12);
  const c = climbHeights(); let pd = 1e9, sw = 0, sh = 0;
  if (x > -48 && x < 36 && z > -76 && z < 14) {
    for (let i = 5; i < PATH.length - 1; i++) { const [ax, az] = PATH[i], ux = PATH[i + 1][0] - ax, uz = PATH[i + 1][1] - az, t = clamp(((x - ax) * ux + (z - az) * uz) / (ux * ux + uz * uz)), e = Math.hypot(x - ax - ux * t, z - az - uz * t), w = Math.exp(-e / 1.6) + 1e-9; pd = Math.min(pd, e); sw += w; sh += w * lerp(c[i], c[i + 1], t); }
    h = lerp(sh / sw, h, smoothstep(2.4, 10, pd));
  }
  h = flat(h, x, z, P.lookout, P.lookout.h, 4.5, 9);
  // pond bowl with a gentle rim
  const q = P.pond, qd = Math.hypot(x - q.x, z - q.z) + 1.5 * noise2(x * 0.15, z * 0.15, 51);
  const bowl = q.level + 0.35 - (q.depth + 0.35) * smoothstep(q.r + 1.5, q.r * 0.35, qd);
  h = lerp(bowl, h, smoothstep(q.r, q.r + 11, qd));
  return h;
}
/** Water surface level above this spot, or -Infinity when there is none. (Waves are added by the ocean module.) */
export function waterLevel(x, z) { const q = PLACES.pond; if (Math.hypot(x - q.x, z - q.z) < q.r + 3) return q.level; return Math.hypot(x, z) > 60 ? SEA : -Infinity; }
export function normal(x, z, e = 0.35, out = [0, 1, 0]) { const a = height(x - e, z) - height(x + e, z), b = height(x, z - e) - height(x, z + e), l = Math.hypot(a, 2 * e, b); out[0] = a / l; out[1] = 2 * e / l; out[2] = b / l; return out; }
/** Ground kind for footsteps, planting and texturing. */
export function surface(x, z) { const h = height(x, z), n = normal(x, z, 0.8); if (waterLevel(x, z) > h + 0.05) return 'water'; if (n[1] < 0.72) return 'rock'; const d = shoreR(Math.atan2(z, x)) - Math.hypot(x, z); if (h < 1.5 && d < 24) return 'sand'; if (pathDistance(x, z) < 1.1) return 'dirt'; return 'grass'; }
export const SWIM_LIMIT = 250; // radius where a current pushes the panther home: just past the farthest sea stack
