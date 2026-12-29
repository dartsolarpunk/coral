// Minds for animals that live in groups. Plain JS without three.js or the DOM, so land, air and sea animals can all use it.
//
//   const troop = new Troop('boar', { ear: 30 });
//   const mind = troop.join(new Mind({ needs: { food: 1 / 150, water: 1 / 220 }, bold: 0.6 }));
//
// A Mind holds needs (0 = fine, 1 = desperate; they grow by themselves), places it knows (food, water, bed, danger, prey: each with a weight that fades),
// and how much it fears each kind of enemy (0..1). Knowledge is personal. It spreads in two ways only: by calls, which reach the members within
// earshot, and by meeting (share), where two animals swap what they know. Second-hand news weighs less and counts its hops. When a whole group dies, what
// it knew dies with it, and newcomers have to be told or learn it the hard way.
const HALF = { danger: 260, food: 210, water: 900, bed: 700, prey: 45 }; // seconds until a memory is worth half
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));

export class Mind {
  constructor({ needs = {}, bold = 0.5, room = 14, merge = 7 } = {}) { this.rate = needs; this.need = {}; for (const k in needs) this.need[k] = Math.random() * 0.45; this.bold = bold; this.room = room; this.merge = merge; this.places = []; this.fear = {}; this.anger = 0; this.troop = null; this.t = 0; }
  /** Once a frame or slower. effort scales how fast needs grow (1 = calm). */
  tick(dt, effort = 1) { this.t += dt; for (const k in this.rate) this.need[k] = clamp(this.need[k] + this.rate[k] * dt * effort); for (const p of this.places) p.w *= Math.pow(0.5, dt / HALF[p.what]); for (const k in this.fear) this.fear[k] *= Math.pow(0.5, dt / 340); this.anger *= Math.pow(0.5, dt / 14); if (this.places.length && this.places[this.places.length - 1].w < 0.05) this.places = this.places.filter((p) => p.w >= 0.05); }
  /** Remember that `what` is at x,z. Memories close together merge. */
  learn(what, x, z, w = 1, hops = 0) { let p = this.places.find((q) => q.what === what && Math.hypot(q.x - x, q.z - z) < this.merge); if (p) { const k = w / (p.w + w); p.x += (x - p.x) * k; p.z += (z - p.z) * k; p.w = clamp(Math.max(p.w, w) + 0.15 * Math.min(p.w, w), 0, 1.5); p.hops = Math.min(p.hops, hops); } else { p = { what, x, z, w, hops }; this.places.push(p); } this.places.sort((a, b) => b.w - a.w); if (this.places.length > this.room) this.places.length = this.room; return p; }
  /** The place is not what it was (empty, safe again). */
  doubt(what, x, z, k = 0.4) { for (const p of this.places) if (p.what === what && Math.hypot(p.x - x, p.z - z) < this.merge) p.w *= k; }
  /** Best known place of a kind, near counts more. */
  recall(what, x, z, far = 60) { let b = null, s = 0; for (const p of this.places) { if (p.what !== what) continue; const v = p.w / (1 + Math.hypot(p.x - x, p.z - z) / far) - this.danger(p.x, p.z) * 0.8; if (v > s) { s = v; b = p; } } return b; }
  /** How dangerous this animal believes a spot is, 0..1.5. */
  danger(x, z, r = 14) { let s = 0; for (const p of this.places) if (p.what === 'danger') s += p.w * Math.exp(-((p.x - x) ** 2 + (p.z - z) ** 2) / (r * r)); return Math.min(1.5, s); }
  scare(who, k) { this.fear[who] = clamp((this.fear[who] || 0) + k); }
  afraid(who) { return this.fear[who] || 0; }
  /** Two animals meet and swap what they know. Returns how much was news to the other. */
  share(o) { let news = 0; const give = (a, b) => { for (const p of a.places.slice(0, 6)) { const w = p.w * 0.72; if (w < 0.12 || p.hops > 4) continue; const q = b.places.find((c) => c.what === p.what && Math.hypot(c.x - p.x, c.z - p.z) < b.merge); if (!q || q.w < w * 0.8) { b.learn(p.what, p.x, p.z, w, p.hops + 1); news++; } } for (const k in a.fear) if ((b.fear[k] || 0) < a.fear[k] * 0.8) { b.fear[k] = a.fear[k] * 0.8; news++; } }; give(this, o); give(o, this); return news; }
  satisfy(k, by) { if (k in this.need) this.need[k] = clamp(this.need[k] - by); }
}

export class Troop {
  constructor(kind, { ear = 28 } = {}) { this.kind = kind; this.ear = ear; this.members = []; this.pending = []; this.calls = 0; }
  join(m, owner = null) { m.troop = this; m.owner = owner; if (!this.members.includes(m)) this.members.push(m); return m; }
  /** Someone calls. Everyone awake within earshot hears it a moment later (sound and reaction take time). news: {what, x, z, w} and fear: {who, k} travel with it. */
  call(from, name, at, { loud = 1, news = null, fear = null, data = null } = {}) { this.calls++; for (const m of this.members) { if (m === from || m.deaf) continue; const p = m.owner?.pos; if (!p) continue; const d = Math.hypot(p.x - at.x, p.z - at.z); if (d > this.ear * loud) continue; this.pending.push({ m, name, t: 0.12 + d / 120 + Math.random() * 0.45, at: { x: at.x, z: at.z }, from, news, fear, data, k: 1 - 0.5 * d / (this.ear * loud) }); } }
  /** hear(mind, call) is run when a call arrives. What is said is learned before anyone reacts. */
  tick(dt, hear) { for (let i = this.pending.length - 1; i >= 0; i--) { const c = this.pending[i]; if ((c.t -= dt) > 0) continue; this.pending.splice(i, 1); if (c.news) c.m.learn(c.news.what, c.news.x, c.news.z, (c.news.w ?? 1) * 0.7 * c.k, 1); if (c.fear) c.m.fear[c.fear.who] = Math.max(c.m.afraid(c.fear.who), c.fear.k * 0.75 * c.k); hear(c.m, c); } }
  /** What the group as a whole thinks of an enemy. */
  mood(who) { let s = 0, n = 0; for (const m of this.members) if (!m.deaf) { s += m.afraid(who); n++; } return n ? s / n : 0; }
}
