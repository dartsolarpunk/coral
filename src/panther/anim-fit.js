// The last word on her pose: after gait, climb or idle have decided where everything goes, nothing of her may stand inside bark, roots, rock, planks, ground or herself.
// Every part is a few balls measured from her own skin. A ball asks the fine contact surfaces (core/touch.js, through anim-touch.js) for planes and the smallest shift that
// clears them all is added on top of the pose. A shift comes at once and leaves slowly, so she gives way like something soft and never trembles.
//   torso    lift, sidestep, pitch and yaw of the whole trunk          paws     a shift of the IK target, before the legs are solved
//   limbs    elbow, forearm, knee and shank swing out about the limb   head     neck angle
// Against herself: the torso is a fine shell (distance from every torso bone to her skin, by place and angle, read from the drawn mesh), legs are tapered capsules.
import { BONES, BONE_INDEX as I } from './skeleton.js';
import { V3, Q4, cl, ease, restPos } from './anim-ik.js';

const NT = 6, NA = 20, KP = 4, TAU = Math.PI * 2;
/** Distance from each torso bone to the drawn skin: NT places along it, NA angles round it, smoothed and with holes (under a shoulder blade) filled from beside. */
function shells(group) {
  let g = null, most = 0; group.traverse((o) => { const n = o.isSkinnedMesh ? o.geometry.attributes.position.count : 0; if (n > most && !/shadow|whisk|parts|eyes|tongue/.test(o.name)) { most = n; g = o.geometry; } });
  const list = [['hips', 'spine1'], ['spine1', 'spine2'], ['spine2', 'spine3'], ['spine3', 'spine4'], ['spine4', 'chest'], ['chest', 'neck1']].map(([n, m]) => ({ b: I[n], len: restPos(m).z - restPos(n).z, R: new Float64Array(NT * NA).fill(0.12), o: restPos(n) })), of = new Map(list.map((s) => [s.b, s])); if (!g?.attributes.skinIndex) return list;
  const P = g.attributes.position, si = g.attributes.skinIndex, sw = g.attributes.skinWeight; for (const s of list) { s.n = new Float64Array(NT * NA); s.R.fill(0); }
  for (let i = 0; i < P.count; i++) { let k = -1, w = 0; for (let j = 0; j < 4; j++) { const q = sw.getComponent(i, j); if (q > w) { w = q; k = si.getComponent(i, j); } } if (!of.has(k)) continue; const x = P.getX(i), y = P.getY(i), z = P.getZ(i); let s = list[0]; for (const q of list) if (z >= q.o.z) s = q; // by place, not by weight: the shell has to be whole
    const c = Math.floor(cl((z - s.o.z) / s.len, 0, 0.999) * NT) * NA + (Math.floor((Math.atan2(x, y - s.o.y) / TAU + 1) * NA) % NA); s.R[c] += Math.hypot(x, y - s.o.y); s.n[c]++; }
  for (const s of list) { const { R, n } = s; for (let c = 0; c < R.length; c++) if (n[c]) R[c] /= n[c]; for (let t = 0; t < NT; t++) for (let a = 0; a < NA; a++) if (!n[t * NA + a]) { let v = 0, w = 0; for (let d = 1; d <= NA / 2 && !w; d++) for (const [u, e] of [[t, a + d], [t, a - d], [t + 1, a], [t - 1, a]]) if (u >= 0 && u < NT) { const q = u * NA + ((e % NA) + NA) % NA; if (n[q]) { v += R[q]; w++; } } R[t * NA + a] = w ? v / w : 0.12; } }
  return list;
}

export function createFit({ group, legs, Q, P, contact }) {
  const shell = shells(group), v = V3(), w = V3(), n = V3(), c = V3(), s = V3(), q1 = Q4(), gq = Q4(), gi = Q4(), t = V3(), PL = new Float64Array(12 * KP * 5), cnt = new Uint8Array(12), M = group.matrixWorld;
  const off = (b, x, y, z) => V3(x, y, z).sub(restPos(b));
  const TORSO = [['hips', 0, 0.64, -0.44, 0.105], ['spine1', 0, 0.62, -0.25, 0.115], ['spine2', 0, 0.595, -0.1, 0.135], ['spine4', 0, 0.55, 0.13, 0.15], ['chest', 0, 0.545, 0.33, 0.148]].map(([b, x, y, z, r]) => ({ b: I[b], o: off(b, x, y, z), z, r }));
  const HEAD = [['head', 0, 0.725, 0.74, 0.085], ['head', 0, 0.665, 0.9, 0.05], ['neck2', 0, 0.665, 0.5, 0.115]].map(([b, x, y, z, r]) => ({ b: I[b], o: off(b, x, y, z), r }));
  const SOLE = [V3(0, 0, -0.035), V3(0, 0, 0.025), V3(0, -0.012, 0.062)], RS = [1, 1, 0.72], fit = { x: 0, y: 0, pitch: 0, yaw: 0, hy: 0, hp: 0 };
  const push = legs.map(() => V3()), given = legs.map(() => V3()), sv = legs.map((l) => (l.sv = 0)), hold = [7, 7, 7, 7], was = [true, true, true, true], info = { paw: 0, body: 0, self: 0 };
  // how much of a joint already sits in the shell while she just stands: that is skin over skin, not a collision
  const JR = legs.map((l) => (l.fore ? [0.05, 0.042, 0.032, 0.036] : [0.062, 0.05, 0.034, 0.036])), rest0 = legs.map(() => [0, 0, 0, 0]);

  /** How deep ball (p, r), group space, is in the torso shell; n = way out. */
  function inTorso(p, r) {
    let best = 0; for (const h of shell) { v.subVectors(p, P[h.b]).applyQuaternion(q1.copy(Q[h.b]).conjugate()); const u = v.z / h.len, past = (u < 0 ? -u : u > 1 ? u - 1 : 0) * h.len; if (past > 0.1) continue; const rho = Math.hypot(v.x, v.y); if (rho > 0.3 + r) continue; const a = (Math.atan2(v.x, v.y) / TAU + 1) * NA - 0.5, a0 = Math.floor(a), fa = a - a0, f = cl(u * NT - 0.5, 0, NT - 1), t0 = Math.min(NT - 2, Math.floor(f)), ft = f - t0, i0 = (a0 + NA) % NA, i1 = (a0 + 1 + NA) % NA, R = h.R, o = t0 * NA;
      const e = (R[o + i0] * (1 - fa) + R[o + i1] * fa) * (1 - ft) + (R[o + NA + i0] * (1 - fa) + R[o + NA + i1] * fa) * ft + r - rho - 1.5 * past /* fades out past the end of the bone, never a step */; if (e > best) { best = e; n.set(v.x, v.y, 0).multiplyScalar(1 / (rho || 1)).applyQuaternion(Q[h.b]); } }
    return best;
  }
  const world = (o, p) => o.copy(p).applyMatrix4(M);
  return {
    fit, info, push,
    begin(dt) { M.decompose(t, gq, w); gi.copy(gq).conjugate(); const k = Math.exp(-7 * dt), k2 = Math.exp(-12 * dt); for (const f in fit) fit[f] *= k; for (let i = 0; i < 4; i++) { push[i].multiplyScalar(k2); hold[i] = Math.min(7, hold[i] + 40 * dt); sv[i] *= Math.exp(-hold[i] * dt); legs[i].sv = sv[i]; } /* a joint that is being held out lets go very slowly, or it would beat against what holds it */ info.paw = info.body = info.self = 0; },

    /** After the torso is placed. Adds to fit; true = place it once more. on = bodily contact makes sense now. */
    torso(dt, wet, rush) {
      let m0 = 0; const rise = 0.03 + 2.6 * dt; // each plane asks for a lift or a sidestep at its own place u along the spine (-0.5 hips .. 0.5 chest)
      for (const b of TORSO) { c.copy(b.o).applyQuaternion(Q[b.b]).add(P[b.b]); world(w, c); const m = contact.planes(w, b.r, 0.02, PL, 0, KP, rush ? 0.35 : 0.13, wet); for (let k = 0; k < m && m0 < 20; k++) { const o = k * 5, e = -PL[o + 4] - EASY; if (e < -0.015) continue; n.set(PL[o], PL[o + 1], PL[o + 2]).applyQuaternion(gi); const u = cl((b.z + 0.44) / 0.77, 0, 1) - 0.5, q = AS[m0]; if (n.y > 0.35) { q.y = 1; q.e = e / n.y; } else if (Math.abs(n.x) > 0.5) { q.y = 0; q.e = e / Math.abs(n.x); q.s = Math.sign(n.x); } else continue; q.u = u; m0++; if (e > info.body) info.body = e; } }
      let dy = 0, dp = 0, dx = 0, dw = 0, any = false; for (let it = 0; it < 6; it++) for (let k = 0; k < m0; k++) { const q = AS[k], e = q.y ? q.e - dy - dp * q.u : q.e - q.s * (dx + dw * q.u); if (e <= 0) continue; any = true; const g = e / (1 + q.u * q.u); if (q.y) { dy += g; dp += g * q.u; } else { dx += q.s * g; dw += q.s * g * q.u; } }
      if (!any) return false; fit.y = cl(fit.y + Math.min(dy, rise), 0, 0.6); fit.pitch = cl(fit.pitch - cl(dp / 0.77, -rise, rise), -0.5, 0.5); fit.x = cl(fit.x + cl(dx, -rise, rise), -0.2, 0.2); fit.yaw = cl(fit.yaw + cl(dw / 0.77, -rise, rise), -0.3, 0.3); return true;
    },

    /** Before the legs are solved: moves l.L so the sole lies on what is really there. bite = metres the claws may sink in. Undone by after(). */
    paws(dt, bite, wet, rush) {
      for (const l of legs) {
        const i = l.i, S = push[i], hurry = rush || S.lengthSq() > 0.0009; if (l.stance && !was[i] && S.lengthSq() > 1e-6) { l.L.add(S); world(l.W, l.L); S.set(0, 0, 0); } was[i] = l.stance; /* it lands where it really was: planted paws do not creep back */ world(c, l.L); s.copy(S).applyQuaternion(gq); q1.copy(l.Lo).slerp(l.Lq, ease(l.stance ? 34 : 45, dt)).premultiply(gq); const r = l.g.padY, b = l.stance ? bite : Math.min(bite, 0.004); let far = 1;
        for (let turn = 0; turn < 2 && far > 0.03; turn++) { const x0 = s.x, y0 = s.y, z0 = s.z; for (let j = 0; j < 3; j++) { v.copy(SOLE[j]).applyQuaternion(q1).add(c).add(s); cnt[j] = contact.planes(v, r * RS[j], 0.06, PL, j * KP * 5, KP, turn ? 0.13 : hurry ? 0.5 : j ? 0.13 : 0.4 /* one ball always looks deep: a paw can land far inside in one step */, wet); }
          for (let it = 0; it < 4; it++) { let mv = 0; for (let j = 0; j < 3; j++) { v.copy(SOLE[j]).applyQuaternion(q1).add(c); for (let k = 0, o = j * KP * 5; k < cnt[j]; k++, o += 5) { const e = PL[o + 3] + r * RS[j] - b - PL[o] * (v.x + s.x) - PL[o + 1] * (v.y + s.y) - PL[o + 2] * (v.z + s.z); if (e > 0.0005) { s.x += PL[o] * e; s.y += PL[o + 1] * e; s.z += PL[o + 2] * e; mv = Math.max(mv, e); } } } if (mv < 0.001) break; }
          far = Math.hypot(s.x - x0, s.y - y0, s.z - z0); }
        const m = s.length(); if (m > 0.6) s.multiplyScalar(0.6 / m); S.copy(s).applyQuaternion(gi); if (m > info.paw) info.paw = m; given[i].copy(S); l.L.add(S);
      }
    },
    after() { for (const l of legs) l.L.sub(given[l.i]); },

    /** After the legs are solved: which of them have to be solved again with a new l.sv (swing about the line from shoulder or hip to the paw) or push. */
    limbs(dt, wet, rest, tight, solve) {
      const rise = 0.03 + 5 * dt;
      for (const l of legs) { const id = l.g.idx, i = l.i, r = JR[i], A = P[id[l.fore ? 1 : 0]], K = P[id[l.fore ? 2 : 1]], W = P[id[l.fore ? 3 : 2]], T = P[id[l.fore ? 4 : 3]];
        for (let turn = 0; turn < 2; turn++) {
          s.subVectors(W, A).normalize(); let hi = 0, lo = 0; stuck = 0; const ask = (g) => { g = cl(g, -rise, rise); if (g > hi) hi = g; else if (g < lo) lo = g; }; const probe = (p, rr, lever, slot) => { // p swings with lever * (distance of the joint from the line)
            t.subVectors(K, A); t.addScaledVector(s, -t.dot(s)).multiplyScalar(lever); w.crossVectors(s, t).multiplyScalar(-1); const e = inTorso(p, rr) - rest0[i][slot] - 0.004; let ex = e; if (e > 0) { const g = n.dot(w); ask(e * g / (g * g + 0.004)); }
            world(c, p); const m = contact.planes(c, rr, 0, PL, 0, KP, 0.2, wet); for (let k = 0; k < m; k++) { const o = k * 5, q = -PL[o + 4] - 0.004; if (q <= 0) continue; if (q > ex) ex = q; n.set(PL[o], PL[o + 1], PL[o + 2]).applyQuaternion(gi); const g = n.dot(w); ask(q * g / (g * g + 0.004)); } if (ex > info.self) info.self = ex; };
          probe(K, r[0], 1, 0); probe(f1.copy(K).lerp(W, 0.45), r[1], 0.55, 1);
          let shove = false; if (l.fore || rest < 0.02 /* she sits and lies on her hocks: folded thighs may press */) for (const [p, rr, slot] of [[W, r[2], 2], [T, r[3], 3]]) { const e = inTorso(p, rr) - rest0[i][slot] - 0.004; if (e > 0) { if (n.y < 0 && tight) { fit.y = Math.min(0.6, fit.y - Math.min(e, 0.25 * dt + 0.01) * n.y); n.y = 0; } /* squeezed between chest and wood: the chest gives way, not the paw */ if (e > stuck) stuck = e; if (l.stance) continue; /* a planted paw never slides: it is asked to step (l.stuck) */ given[i].addScaledVector(n, Math.min(e, 0.1)); l.L.addScaledVector(n, Math.min(e, 0.1)); push[i].copy(given[i]); shove = true; } }
          const ask1 = (hi + lo) * (l.fore ? 1 : 1 - rest), d = ask1 * (0.12 + 0.5 * Math.min(1, Math.abs(ask1) / 0.12)); /* a deep one at once, a graze softly */ if (hi > 0.004 || lo < -0.004) hold[i] = 0; if (Math.abs(d) < 0.002 && !shove) break; sv[i] = l.sv = cl(sv[i] + d, -1.1, 1.1); solve(l);
        } if (stuck > 0.03 || (l.stance && Math.abs(sv[i]) > 1.05)) l.stuck = true; }
      // legs against each other: forepaws, hind paws, and fore against hind on each side. Who is in the air gives way
      for (const [a, b] of PAIRS) { const L1 = legs[a], L2 = legs[b]; if (rest > 0.02 && !(L1.fore && L2.fore)) continue; const thigh = !L1.fore && !L2.fore ? -1 : 0; for (let j = thigh; j < 2; j++) for (let k = thigh; k < 2; k++) { if (j + k === -2) continue; const e = segs(L1, j, L2, k) - 0.003; if (e <= 0) continue; const m1 = L1.stance && !L2.stance ? 0 : L2.stance && !L1.stance ? 1 : 0.5; if (L1.stance && L2.stance) { if (e > 0.03) (Math.hypot(L1.L.x - L1.nx, L1.L.z - L1.nz) > Math.hypot(L2.L.x - L2.nx, L2.L.z - L2.nz) ? L1 : L2).stuck = true; continue; } for (const [l, m, sg] of [[L1, m1, 1], [L2, 1 - m1, -1]]) if (m) { const h = Math.min(e, 0.04 + 1.5 * dt) * m * sg; f1.copy(n).multiplyScalar(h); given[l.i].add(f1); l.L.add(f1); push[l.i].copy(given[l.i]); solve(l); } } }
    },

    /** Head and neck: true = turn them once more with the new fit.hy, fit.hp. */
    head(dt, wet) {
      let any = false; const rise = 0.06 + 4 * dt; for (const b of HEAD) { c.copy(b.o).applyQuaternion(Q[b.b]).add(P[b.b]); f1.subVectors(c, P[I.neck1]); world(w, c); const m = contact.planes(w, b.r, 0, PL, 0, KP, 0.25, wet); for (let k = 0; k < m; k++) { const o = k * 5, e = -PL[o + 4] - EASY; if (e < 0) continue; n.set(PL[o], PL[o + 1], PL[o + 2]).applyQuaternion(gi); const L = Math.max(0.15, Math.hypot(f1.x, f1.z)), up = n.y - n.z * 0.3, sd = n.x; if (Math.abs(up) > 0.25) fit.hp = cl(fit.hp + cl(e * Math.sign(up) / L, -rise, rise) * Math.abs(up), -0.5, 0.9); if (Math.abs(sd) > 0.25) fit.hy = cl(fit.hy + cl(e * Math.sign(sd) / L, -rise, rise) * Math.abs(sd), -0.9, 0.9); any = true; } }
      return any;
    },
    /** Learn what overlaps while she stands at rest (first frame). */
    learn() { for (const l of legs) { const id = l.g.idx, R = l.g.rest, k = l.fore ? 1 : 0; [[R[k + 1], 0], [f1.copy(R[k + 1]).lerp(R[k + 2], 0.45), 1], [R[k + 2], 2], [R[k + 3], 3]].forEach(([p, s2]) => { rest0[l.i][s2] = restDepth(p, JR[l.i][s2]); }); } },
  };
  function restDepth(p, r) { let best = 0; for (const h of shell) { const z = p.z - h.o.z, u = z / h.len, past = (u < 0 ? -u : u > 1 ? u - 1 : 0) * h.len; if (past > 0.1) continue; const x = p.x, y = p.y - h.o.y, rho = Math.hypot(x, y), a = Math.floor((Math.atan2(x, y) / TAU + 1) * NA) % NA; best = Math.max(best, h.R[Math.floor(cl(u, 0, 0.999) * NT) * NA + a] + r - rho - 1.5 * past); } return best; }
  /** Overlap of segment j of one leg (-1 = thigh, 0 = shank or forearm, 1 = paw) with segment k of another; n = the way the first has to go. */
  function segs(L1, j, L2, k) {
    const at = (l, q) => P[l.g.idx[(l.fore ? 2 : 1) + q]], a = at(L1, j), b = at(L1, j + 1), p = at(L2, k), q = at(L2, k + 1), r1 = SR[j + 1], r2 = SR[k + 1];
    v.subVectors(b, a); w.subVectors(q, p); t.subVectors(a, p); const A = v.dot(v), E = w.dot(w), F = w.dot(t), C = v.dot(t), B = v.dot(w), D = A * E - B * B; let x = D > 1e-9 ? cl((B * F - C * E) / D, 0, 1) : 0.5, y = (B * x + F) / E; if (y < 0) { y = 0; x = cl(-C / A, 0, 1); } else if (y > 1) { y = 1; x = cl((B - C) / A, 0, 1); }
    n.copy(t).addScaledVector(v, x).addScaledVector(w, -y); const l = n.length(), pair = L1.fore === L2.fore; if (pair && j >= 0 && k >= 0 && n.x * L1.side < 0 && Math.abs(n.z) < 0.16 && Math.abs(n.y) < 0.12) { const e = r1 + r2 + Math.abs(n.x); n.set(L1.side, 0, 0); return e; } /* crossed: back past each other */ if (l > r1 + r2) return 0; if (l < 1e-4) n.set(L1.side, 0, 0); else n.multiplyScalar(1 / l); n.y *= 0.3; n.normalize(); return r1 + r2 - l;
  }
}
let stuck = 0; const AS = Array.from({ length: 20 }, () => ({ e: 0, u: 0, y: 0, s: 1 })), EASY = 0.004, SR = [0.055, 0.03, 0.034], f1 = V3(), PAIRS = [[0, 1], [2, 3], [0, 2], [1, 3]];
