// Bird's-eye blueprint + gray level checks. node tools/blueprint.mjs  -> docs/blueprint.ppm + report
import * as L from '../src/world/layout.js'; import fs from 'fs';
const S = 260, N = 1040, px = (i) => (i + 0.5) / N * S - S / 2;
const H = new Float32Array(N * N); for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) H[j * N + i] = L.height(px(i), px(j));
const at = (x, z) => H[Math.min(N - 1, Math.max(0, Math.floor((z + S / 2) / S * N))) * N + Math.min(N - 1, Math.max(0, Math.floor((x + S / 2) / S * N)))];
fs.mkdirSync('docs', { recursive: true }); fs.writeFileSync('docs/height.f32', Buffer.from(H.buffer));
// ---- walk reachability: 0.5 m cells, slope limit 42 deg, water ok (swim)
const C = 0.5, M = Math.round(S / C), cell = (x) => Math.floor((x + S / 2) / C), pos = (c) => (c + 0.5) * C - S / 2;
const blocked = (x, z) => { for (const b of L.BOULDERS) if (Math.hypot(x - b.x, z - b.z) < Math.min(b.rx, b.rz) * 0.85) return true; for (const t of L.CLIMB_TREES) if (Math.hypot(x - t.x, z - t.z) < t.r + 0.3) return true; return false; };
const seen = new Uint8Array(M * M), hh = new Float32Array(M * M), bl = new Uint8Array(M * M);
for (let j = 0; j < M; j++) for (let i = 0; i < M; i++) { hh[j * M + i] = L.height(pos(i), pos(j)); bl[j * M + i] = blocked(pos(i), pos(j)); }
const q = [cell(L.SPAWN.z) * M + cell(L.SPAWN.x)]; seen[q[0]] = 1; const lim = Math.tan(42 * Math.PI / 180) * C;
while (q.length) { const c = q.pop(), i = c % M, j = (c / M) | 0; for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const x = i + a, y = j + b; if (x < 0 || y < 0 || x >= M || y >= M) continue; const k = y * M + x; if (seen[k] || bl[k] || hh[k] < -2.5) continue; if (hh[k] - hh[c] > lim) continue; seen[k] = 1; q.push(k); } }
const near = (x, z, r = 2) => { for (let a = 0; a < 6.3; a += 0.4) for (let d = 0; d <= r; d += 0.5) if (seen[cell(z + Math.sin(a) * d) * M + cell(x + Math.cos(a) * d)]) return true; return false; };
let bad = 0; const say = (ok, s) => { if (!ok) bad++; console.log((ok ? 'ok   ' : 'FAIL ') + s); };
for (const [k, p] of Object.entries(L.PLACES)) say(near(p.x, p.z, k === 'boulders' ? 7 : 3), `reach ${p.label}  h=${L.height(p.x, p.z).toFixed(1)}`);
L.CLIMB_TREES.forEach((t) => say(near(t.x, t.z, t.r + 1.2), `reach tree ${t.id} h=${L.height(t.x, t.z).toFixed(1)}`));
L.BOULDERS.forEach((t) => say(near(t.x, t.z, Math.max(t.rx, t.rz) + 1), `reach ${t.id} h=${L.height(t.x, t.z).toFixed(1)}`));
L.SHARDS.forEach((t, i) => say(near(t.x, t.z, 7), `reach shard ${i} (${t.where})`));
for (const [n, P] of [['main', L.PATH], ['west', L.PATH_W], ['east', L.PATH_E]]) { let mx = 0, wet = 0; for (let i = 0; i < P.length - 1; i++) for (let t = 0; t < 1; t += 0.02) { const x = P[i][0] + (P[i + 1][0] - P[i][0]) * t, z = P[i][1] + (P[i + 1][1] - P[i][1]) * t; mx = Math.max(mx, Math.acos(L.normal(x, z, 0.5)[1]) * 57.3); if (L.waterLevel(x, z) > L.height(x, z)) wet++; } say(mx < 38 && !wet, `path ${n}: steepest ${mx.toFixed(0)} deg, wet samples ${wet}`); }
// sea fully surrounds
let ring = true; for (let a = 0; a < 6.283; a += 0.01) if (L.height(Math.cos(a) * 128, Math.sin(a) * 128) > -0.3) ring = false; say(ring, 'ocean surrounds the island completely');
// sight lines from eye height
const los = (a, b, ea = 1.2, eb = 2) => { const ha = L.height(a.x, a.z) + ea, hb = L.height(b.x, b.z) + eb; for (let t = 0.03; t < 0.97; t += 0.005) if (L.height(a.x + (b.x - a.x) * t, a.z + (b.z - a.z) * t) > ha + (hb - ha) * t) return false; return true; };
const P = L.PLACES; const S0 = { x: 14, z: 84 };
say(los(S0, P.elder, 1.6, 20), 'see Elder Tree crown from spawn'); say(los(S0, P.lookout, 1.6, 2), 'see Lookout from spawn');
for (const k of ['pond', 'elder', 'boulders', 'palmsE', 'palmsW', 'beach']) say(los(P.lookout, P[k], 1.6, 3), 'Lookout sees ' + P[k].label);
let walk = 0, land = 0; for (let k = 0; k < M * M; k++) if (hh[k] > 0) { land++; if (seen[k]) walk++; } console.log(`land ${(land * C * C).toFixed(0)} m2, walkable ${(100 * walk / land).toFixed(0)}%`, bad ? bad + ' FAILS' : 'ALL PASS');
fs.writeFileSync('docs/walk.u8', Buffer.from(seen)); 
fs.writeFileSync('docs/layout.json', JSON.stringify({ PLACES: L.PLACES, CLIMB_TREES: L.CLIMB_TREES, BOULDERS: L.BOULDERS, SHARDS: L.SHARDS, PATH: L.PATH, PATH_W: L.PATH_W, PATH_E: L.PATH_E, YARD: L.YARD, SPAWN: L.SPAWN }));
if (bad) process.exitCode = 1;
