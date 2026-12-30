// Narrow things a cat walks on that are not branches: hanging and lying logs, timber beams, rails, the top of a thin wall.
// createBeams(ctx) -> of(s) = {a, b, r, half} (live axis in world space, half = half its width) or null when s is no such thing.
import * as THREE from 'three';

const V = () => new THREE.Vector3();
export const BEAM = { r: 0.46, thin: 0.17, long: 1.1, steep: 0.62 }; // thickest round log, widest flat edge (half), shortest length, steepest (rise per metre along it)

export function createBeams(ctx) {
  const ph = ctx.physics, g = { y: 0, n: V(), s: null }, d = V(), ax = V();
  const woody = (s) => s.type === 'capsule' && s.walkable && !s.climbable && s.tag !== 'limb' && s.tag !== 'perch' && s.tag !== 'tree' && s.r <= BEAM.r && s.r >= 0.05;
  function boxAxis(s, k) { // the longest level side of a thin box
    const h = s.half, i = h.x >= h.z ? 0 : 1, l = i ? h.z : h.x, w = i ? h.x : h.z; if (w > BEAM.thin || l < BEAM.long / 2) return false; ax.set(i ? 0 : 1, 0, i ? 1 : 0).applyQuaternion(s.q); d.set(0, 1, 0).applyQuaternion(s.q); if (Math.abs(d.y) < 0.8) return false;
    k.half = w; k.r = k.r2 = h.y; k.a.copy(s.c).addScaledVector(ax, -l); k.b.copy(s.c).addScaledVector(ax, l); return true;
  }
  return {
    of(s) {
      if (!s || s.beam === false || !s.enabled) return null; let k = s.beam;
      if (s.type === 'capsule') { if (!k) { if (!woody(s)) { s.beam = false; return null; } k = s.beam = { a: s.a, b: s.b, r: s.r, r2: s.r2, half: s.r, round: true }; } k.a = s.a; k.b = s.b; const x = s.b.x - s.a.x, z = s.b.z - s.a.z, l = Math.hypot(x, z); return l > BEAM.long * 0.8 && Math.abs(s.b.y - s.a.y) < BEAM.steep * l ? k : null; }
      if (s.type !== 'box' || !s.walkable) { s.beam = false; return null; }
      k ||= { a: V(), b: V(), r: 0, r2: 0, half: 0, round: false }; if (!boxAxis(s, k)) { s.beam = false; return null; } s.beam = k; return k;
    },
    /** It counts only where there is nothing to step on beside it: a board in a floor or a stick on the sand is no beam. */
    alone(s, k, p) { const x = k.b.x - k.a.x, z = k.b.z - k.a.z, l = Math.hypot(x, z) || 1, o = k.half + 0.2, u = Math.max(0, Math.min(1, ((p.x - k.a.x) * x + (p.z - k.a.z) * z) / (l * l))), cx = k.a.x + x * u, cz = k.a.z + z * u, y = k.a.y + (k.b.y - k.a.y) * u + k.r + (k.r2 - k.r) * u; for (const q of [1, -1]) { ph.groundAt(cx + z / l * o * q, cz - x / l * o * q, y, 0.3, g, (t) => t !== s); if (g.y > y - 0.35) return false; } return true; },
  };
}
