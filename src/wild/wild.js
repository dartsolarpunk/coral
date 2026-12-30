// The wild animals that live on the island in small communities: a sounder of boars, dragon lizards, eagles and falcons.
// createWild(ctx) -> {update(dt), animals, troops, count, hurtCoral(...), W}, also ctx.wild. They run on their own whether Coral is near or not.
//   body.js  meshes and coats     rig.js  movement     mind.js  needs, memory, calls (reusable)     ground.js, sky.js  behaviour     voices.js  sounds
//
// Hitting them: every animal registers itself with ctx.fight (paw, bite). A pounce from above works too. Small ones can be carried through ctx.carry.
// Being hit: Coral is knocked back and ctx.player.hurt rises (0..1). She is slower while it lasts and it heals by itself. At 1 she is winded: the animals
// have made their point and leave her alone for a while. She never dies, and nothing she has found is touched.
import * as THREE from 'three';
import { clamp, damp, wrapAngle } from '../core/util.js';
import { BANK } from '../life/synth.js';
import { loadSpecies, makeBody } from './body.js';
import { makeWalker, makeFlyer } from './rig.js';
import { Mind, Troop } from './mind.js';
import { groundBrains, BEAST } from './ground.js';
import { skyBrains, RAPTOR } from './sky.js';
import { VOICES } from './voices.js';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z), pause = () => new Promise((r) => setTimeout(r));
/** Who lives where. homes: places a group can move to when home stops feeling safe. */
export const TROOPS = [
  { kind: 'boar', homes: [{ x: 31, z: 39 }, { x: -20, z: 52 }, { x: -52, z: 34 }], roam: 24, ear: 34, who: [['old', 1.14, 0.62], ['sow', 0.98, 0.5], ['sow', 0.90, 0.42], ['young', 0.46, 0.1], ['young', 0.42, 0.1]] },
  { kind: 'dragon', homes: [{ x: 45, z: -13 }, { x: 70, z: -8 }, { x: 30, z: -40 }], roam: 30, ear: 40, who: [['old', 1.12, 0.62], ['mate', 0.98, 0.52], ['young', 0.55, 0.2]] },
  { kind: 'eagle', tree: { x: 24, z: -48 }, ear: 70, who: [['old', 1.08, 0.6], ['mate', 1.0, 0.55], ['young', 0.86, 0.2]] },
  { kind: 'falcon', rock: { x: -40, z: -58 }, ear: 70, who: [['old', 1.0, 0.55], ['mate', 1.12, 0.6], ['young', 0.92, 0.2]] },
];

export async function createWild(ctx) {
  const { physics: ph, events: ev, layout: L } = ctx, player = ctx.player, rand = ctx.rng(20261229); Object.assign(BANK, VOICES); // before createAudio, which bakes everything in the bank
  const P = { pos: player.pos, head: V(), vel: player.vel, get speed() { return Math.hypot(player.vel.x, player.vel.z); }, get mode() { return player.mode; }, get yaw() { return player.yaw; }, get sneak() { return player.stealth || 0; } }; // sneak 0..1: low and quiet, seen late and only from the front
  const animals = [], troops = [], count = { rally: 0, fish: 0, birds: 0, fed: 0, mob: 0, driven: 0, kills: 0, hits: 0, struck: 0, born: 0 }, foods = [], perches = [];
  const W = { ctx, P, rand, animals, troops, foods, perches, count, winded: 0, grace: 0 };
  player.hurt = 0;

  // ---------------------------------------------------------------- perches: limbs of the trees (they sway, so the live vectors are kept) and the tops of rocks
  { const seen = new Set(); for (const s of ph.statics) if (s.tag === 'tree' && s.ref?.perches && !seen.has(s.ref)) { seen.add(s.ref); s.ref.perches.forEach((p) => { p.pos.tree = s.ref; perches.push(p.pos); }); } for (const b of L.BOULDERS) { const y = ph.groundAt(b.x, b.z, 1e3, 0).y; if (b.ry > 1.9) for (const [i, k] of [[0, 0], [0.42, 0.1], [-0.40, -0.12]].entries()) { const p = V(b.x + k[0] * b.rx, 0, b.z + k[1] * b.rz); p.y = ph.groundAt(p.x, p.z, y + 1, 1.5).y; p.rock = b.id; perches.push(p); } } }
  // a perch that the laser took away: whoever sat or lived there moves to the next one
  const lostPerch = (l) => { for (const p of l) { const i = perches.indexOf(p); if (i < 0) continue; perches.splice(i, 1); for (const t of troops) if (t.home === p) t.home = nearestPerch(p); for (const a of animals) { if (a.home === p) a.home = nearestPerch(p); if (a.sit === p) { a.sit = null; brains(a).set(a, 'soar', { x: p.x, z: p.z, r: 14, t: 8 }); } else if (a.act?.p === p) brains(a).set(a, 'soar', { x: p.x, z: p.z, r: 14, t: 5 }); } } }; ctx.events.on('perchGone', (e) => lostPerch(e.perches)); ctx.events.on('rockGone', (e) => lostPerch(perches.filter((p) => p.rock && p.rock === e.ref?.id)));
  const nearestPerch = (q) => perches.slice().sort((a, b) => Math.hypot(a.x - q.x, a.z - q.z) - Math.hypot(b.x - q.x, b.z - q.z))[0];
  /** A free perch beside this one (another limb or corner of the same place). */
  W.beside = (p) => perches.filter((q) => q !== p && !animals.some((a) => a.sit === q) && Math.hypot(q.x - p.x, q.z - p.z) < 9 && Math.abs(q.y - p.y) < 6).sort((a, b) => a.distanceToSquared(p) - b.distanceToSquared(p))[0] || null; W.hot = (p) => Math.hypot(p.x - P.pos.x, (p.y ?? 0) - P.pos.y, p.z - P.pos.z) < 9;

  // ---------------------------------------------------------------- services the brains use
  W.voice = (a, name, gain = 1) => { if (a.dc > 130) return; const rate = clamp(1.12 / Math.pow(a.size, 0.45), 0.75, 1.7) * (0.95 + rand() * 0.1); W.said = name; if ((a.saidT || 0) > ctx.time.t) return; a.saidT = ctx.time.t + 0.35; ctx.audio?.play?.(name, a.pos, { gain: gain * (a.sky ? 0.5 : 0.6), rate, ref: a.sky ? 11 : 6, rev: a.sky ? 0.4 : 0.15 }); };
  W.call = (a, name, o = {}) => { ev.emit('wildCall', { kind: a.kind, name, pos: a.pos }); a.troop.call(a.mind, name, a.pos, o); };
  W.dirt = (p, n, k = 1) => { const q = ctx.weather?.particles; if (!q) return; const s = L.surface(p.x, p.z), c = s === 'sand' ? [0.75, 0.66, 0.5] : [0.30, 0.22, 0.14]; for (let i = 0; i < n; i++) { const w = rand() * 6.283, v = 0.5 + rand(); q.spawn(q.KIND.PUFF, p.x + Math.cos(w) * 0.1, p.y + 0.04, p.z + Math.sin(w) * 0.1, Math.cos(w) * v * 0.6, 0.4 + v * 0.4, Math.sin(w) * v * 0.6, 0.7 + rand() * 0.5, 0.05 * k, 0.32 * k, ...c, 0.4); if (rand() < 0.5) q.spawn(q.KIND.BIT, p.x, p.y + 0.05, p.z, Math.cos(w) * v, 1.4 + rand(), Math.sin(w) * v, 0.8, 0.014, 0.01, ...c, 1); } };
  W.splash = (x, y, z, s) => ev.emit('splash', { pos: V(x, y, z), strength: s });
  const AIMED = ['charge', 'stalk', 'bite', 'tail', 'dive', 'warn'];
  /** Is it fair to go for her now? Only one or two at a time, never while she catches her breath, and never on the Landing Beach where the game starts. */
  W.mayAttack = (a, crowd = 1) => W.grace <= 0 && W.live && Math.hypot(P.pos.x - L.SPAWN.x, P.pos.z - L.SPAWN.z) > 17 && animals.filter((o) => o !== a && o.st === 'live' && AIMED.includes(o.act.n) && !o.act.o).length < crowd;
  // a soft edge of the screen that shows a blow
  const edge = document.createElement('div'); edge.style.cssText = 'position:fixed;inset:0;pointer-events:none;opacity:0;z-index:3;background:radial-gradient(ellipse at center,rgba(120,16,8,0) 52%,rgba(120,16,8,.55) 100%)'; document.body.appendChild(edge); let edgeT = 0, edgeV = -1;
  /** A blow lands on Coral. */
  W.hurtCoral = (a, dmg, dx, dz, push, lift) => {
    if (W.safe > 0 || !W.live) return false; W.safe = 0.7; count.struck++; player.hurt = Math.min(1, player.hurt + dmg); edgeT = Math.min(1, 0.45 + dmg * 1.6); ctx.controller?.shove?.(dx * push, lift, dz * push); ctx.cam?.shake?.(0.35 + dmg); ctx.audio?.play?.('hurt', P.pos, { gain: 0.45 + dmg * 0.3, rate: 0.94 + Math.random() * 0.12, ref: 6 }); ctx.audio?.play?.('thud', P.pos, { gain: 0.3 + dmg, rate: 1.1, ref: 6 }); ctx.animator?.setLook?.(a.pos); lookT = 1.4; try { navigator.vibrate?.(30); } catch { /* not there */ } ev.emit('coralHurt', { by: a.kind, from: a, damage: dmg, pos: P.pos });
    a.mind.fear.coral = Math.max(0, a.mind.afraid('coral') - 0.12); a.mind.anger *= 0.6; W.grace = Math.max(W.grace, 2.6); if (player.hurt >= 0.97) { W.winded = 5; W.grace = 14; for (const o of animals) if (o.st === 'live' && AIMED.includes(o.act.n) && !o.act.o) { o.mind.anger = 0; brains(o).set(o, o.sky ? 'soar' : 'flee', o.sky ? { x: o.troop.home.x, z: o.troop.home.z, t: 12 } : { far: 16, trot: 1 }); } ctx.hud?.say?.('Coral needs a breath', 'They will leave her alone for a moment'); } return true;
  }; let lookT = 0; W.safe = 0;
  const G = groundBrains(W), S = skyBrains(W), brains = (a) => (a.sky ? S : G);

  // ---------------------------------------------------------------- making them
  const [boar, dragon, eagle, falcon] = await Promise.all(['boar', 'dragon', 'eagle', 'falcon'].map((n) => loadSpecies(ctx, n))), SP = { boar, dragon, eagle, falcon }; await pause();
  const fishGeo = (() => { const g = new THREE.SphereGeometry(0.5, 10, 8); g.scale(0.055, 0.105, 0.36); const t = new THREE.ConeGeometry(0.10, 0.16, 5); t.scale(0.18, 1, 1); t.rotateX(Math.PI / 2); t.translate(0, 0, -0.22); const p = [], n = [], ix = []; let o = 0; for (const q of [g, t]) { p.push(...q.attributes.position.array); n.push(...q.attributes.normal.array); ix.push(...[...q.index.array].map((v) => v + o)); o += q.attributes.position.count; } const m = new THREE.BufferGeometry(); m.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); m.setAttribute('normal', new THREE.Float32BufferAttribute(n, 3)); m.setIndex(ix); return m; })(), fishMat = new THREE.MeshStandardMaterial({ color: 0x9fb4bd, roughness: 0.28, metalness: 0.35 });
  const spec = (k) => BEAST[k] || RAPTOR[k];
  for (const T of TROOPS) {
    const troop = Object.assign(new Troop(T.kind, { ear: T.ear }), { animals: [], T, wary: 0, told: 0, roam: T.roam || 0, move: 30 }); troops.push(troop); const sky = !!RAPTOR[T.kind]; if (sky) { const p = nearestPerch(T.tree || T.rock); troop.home = p; } else troop.home = { ...T.homes[0] };
    for (const [role, size, bold] of T.who) {
      const K = spec(T.kind), i = animals.length, body = makeBody(ctx, SP[T.kind], { scale: size }), a = { i, kind: T.kind, role, size, young: role === 'young', sky, troop, body, rig: sky ? makeFlyer(ctx, body, T.kind) : makeWalker(ctx, body, T.kind), pos: V(), c: V(), vel: V(), yaw: rand() * 6.28, v: 0, pitch: 0, bank: 0, bold, st: 'live', side: rand() < 0.5 ? 1 : -1, r: K.r * size * (T.kind === 'dragon' ? 1.15 : 1), maxHp: K.hp * (role === 'young' ? 0.34 : 0.7 + 0.3 * size), dc: 99, cd: 99, tier: 0, look: null, skill: 0 }; reset(a);
      a.hurt = (h) => strike(a, h); troop.animals.push(a); animals.push(a); body.group.visible = false; ctx.scene.add(body.group); body.u.uTint.value.setRGB(1, 1, 1).multiplyScalar(0.9 + rand() * 0.22); if (T.kind === 'boar' && a.young) body.u.uTint.value.setRGB(1.2, 1.05, 0.85); body.u.uYoung.value = a.young ? 1 : 0;
      if (T.kind === 'eagle') { a.fishMesh = new THREE.Mesh(fishGeo, fishMat); a.fishMesh.visible = false; a.fishMesh.position.set(-0.05, -0.045, 0.02); body.bone.lDL.add(a.fishMesh); }
    }
    troop.animals.forEach((a, i) => { if (sky) { a.home = i === 0 ? troop.home : W.beside(troop.home) || troop.home; a.pos.copy(a.home); a.sit = a.home; S.set(a, 'perch', { p: a.home, t: 3 + rand() * 12 }); a.rig.now.perch = a.rig.now.fold = 1; } else { const g = G.spot(a, troop.home.x, troop.home.z, 0.5, a.role === 'old' ? 10 : 5) || troop.home; a.pos.set(g.x, ph.groundY(g.x, g.z), g.z); a.lx = g.x; a.lz = g.z; G.set(a, 'idle', { t: 1 + rand() * 4 }); } }); await pause();
  }
  function reset(a) { const K = spec(a.kind), m = new Mind({ needs: K.needs, bold: a.bold }); if (a.mind) a.troop.members = a.troop.members.filter((q) => q !== a.mind); a.troop.join(m, a); a.mind = m; Object.assign(a, { hp: a.maxHp, st: 'live', kx: 0, kz: 0, vy: 0, air: 0, det: 0, detA: 0, feel: rand() * 0.1, av: 0, chk: 1, lx: 0, lz: 0, stuck: 0, calm: 2, mud: 0, sees: false, lookedAt: 0, held: null, meat: 0, t: 0, eater: null, prey: null, fish: 0, sit: null, bump: null, scan: rand() * 0.25 }); a.body.u.uGone.value = 0; for (const k in a.rig.want) a.rig.want[k] = a.rig.now[k] = 0; }

  // the eagles' nest: a ring of sticks on their limb
  { const n = 110, m = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.010, 0.014, 1, 5), new THREE.MeshStandardMaterial({ color: 0x6d5a45, roughness: 0.95 }), n), o = new THREE.Object3D(), r = ctx.rng(5); for (let i = 0; i < n; i++) { const w = r() * 6.283, R = 0.20 + 0.26 * Math.sqrt(r()), y = (R - 0.2) * 0.55 * r() + r() * 0.05 - 0.02; o.position.set(Math.cos(w) * R, y, Math.sin(w) * R); o.rotation.order = 'YXZ'; o.rotation.set((r() - 0.5) * 0.35, -w - Math.PI / 2 + (r() - 0.5) * 0.8, Math.PI / 2 + (r() - 0.5) * 0.3); o.scale.set(1, 0.35 + r() * 0.4, 1); o.updateMatrix(); m.setMatrixAt(i, o.matrix); } m.castShadow = true; m.receiveShadow = true; ctx.weatherize(m.material); ctx.scene.add(m); W.nest = m; }

  // ---------------------------------------------------------------- blows, death, return
  function strike(a, h) { if (a.st !== 'live') return; a.hp -= h.damage; if (h.by === 'coral') count.hits++; if (!a.sky) { a.kx += (h.dir?.x || 0) * (2.2 + h.damage) / a.size; a.kz += (h.dir?.z || 0) * (2.2 + h.damage) / a.size; } if (a.dc < 40) { const q = ctx.weather?.particles; if (q) for (let i = 0; i < 6; i++) { const w = rand() * 6.283; q.spawn(q.KIND.PUFF, a.c.x, a.c.y, a.c.z, Math.cos(w) * 1.2, 0.6 + rand(), Math.sin(w) * 1.2, 0.6, 0.03, 0.14, ...(a.kind === 'dragon' ? [0.5, 0.47, 0.38] : a.kind === 'boar' ? [0.42, 0.33, 0.24] : [0.8, 0.8, 0.82]), 0.6); } } brains(a).hurt(a, h); if (a.hp <= 0) die(a, h); }
  function die(a, h) { S.dropPrey(a, false); a.st = 'dead'; a.t = 0; a.meat = a.size * (a.sky ? 0.35 : 1.3); a.mind.deaf = true; a.sit = null; for (const k in a.rig.want) a.rig.want[k] = 0; a.rig.want.dead = 1; a.v = 0; if (a.sky) a.rig.want.fold = 0.75; foods.push(a); if (h.by === 'coral') count.kills++; for (const o of a.troop.animals) if (o !== a && o.st === 'live' && o.pos.distanceTo(a.pos) < 30) { o.mind.scare(h.by, 0.3); o.mind.learn('danger', a.pos.x, a.pos.z, 1.2); } if (h.from && h.from.kind === 'dragon') { G.set(h.from, 'eat', { food: a }); W.call(h.from, 'food', { loud: 1.2, news: { what: 'food', x: a.pos.x, z: a.pos.z, w: 1 } }); } ev.emit('wildDown', { kind: a.kind, by: h.by, pos: a.pos, animal: a }); }
  function deadStep(a, dt) { a.t += dt; if (a.held) return; const y = a.sky ? Math.max(ph.groundY(a.pos.x, a.pos.z), ph.waterAt(a.pos.x, a.pos.z) - 0.1) : a.pos.y; if (a.sky) { if (a.pos.y > y + 0.02) { a.vel.y -= 14 * dt; a.pos.addScaledVector(a.vel, dt); if (a.pos.y < y) { a.pos.y = y; a.vel.set(0, 0, 0); } } } else { a.pos.x += a.kx * dt; a.pos.z += a.kz * dt; const q = Math.exp(-5 * dt); a.kx *= q; a.kz *= q; const g = ph.groundAt(a.pos.x, a.pos.z, a.pos.y + 0.3, 0.3, gA).y; if (a.pos.y > g + 0.03) { a.vy -= 16 * dt; a.pos.y = Math.max(g, a.pos.y + a.vy * dt); } else { a.pos.y = g; a.vy = 0; } } if (a.meat <= 0 || a.t > 150) { a.body.u.uGone.value += dt / 3.5; if (a.body.u.uGone.value >= 1) { a.st = 'away'; a.t = (a.young ? 110 : 150) + rand() * 110; a.body.group.visible = false; const k = foods.indexOf(a); if (k >= 0) foods.splice(k, 1); } } }
  /** Another of its kind takes the empty place. It knows nothing yet: the others have to tell it. */
  function comeBack(a) { const h = a.troop.home, x = h.x, z = h.z; if (Math.hypot(x - P.pos.x, z - P.pos.z) < 34) { a.t = 6; return; } reset(a); count.born++; a.rig.reset?.(); if (a.sky) { const w = Math.atan2(h.z, h.x), R = L.shoreR(w) + 60; a.pos.set(Math.cos(w) * R, 40, Math.sin(w) * R); a.vel.set(0, 0, 0); S.set(a, 'perch', { p: a.home, t: 10 }); } else { const g = G.spot(a, x, z, 0, 6) || h; a.pos.set(g.x, ph.groundY(g.x, g.z), g.z); const o = a.troop.animals.find((q) => q !== a && q.st === 'live'); G.set(a, o ? 'greet' : 'idle', { o }); } }
  const gA = { y: 0, n: V(), s: null };

  // ---------------------------------------------------------------- hooks into the paw, bite and carry systems, once they are there
  function hook() {
    if (ctx.fight && !W.fought) { W.fought = true; for (const a of animals) a.tgt = ctx.fight.add({ pos: a.c, r: a.r, name: a.kind, alive: () => a.st === 'live' && !a.held && a.body.group.visible, onHit: (h) => { strike(a, { by: 'coral', damage: h.damage, dir: h.dir }); } }); }
    if (ctx.carry && !W.carried) { W.carried = true; for (const a of animals) { if (a.size * (a.sky ? 0.4 : 1) > 0.6) continue; const s = a.size; a.item = ctx.carry.add({ object: a.body.group, r: a.sky ? 0.12 : 0.2, reach: 1.35, gape: 0.13, mass: 5, name: a.kind, tag: 'animal', grip: a.sky ? { pos: V(0, -0.06, 0.24), quat: new THREE.Quaternion().setFromAxisAngle(V(0, 1, 0), Math.PI / 2) } : { pos: V(-0.10 * s, -0.86 * s, 0.24), quat: new THREE.Quaternion().setFromAxisAngle(V(0, 1, 0), Math.PI / 2) },
      can: () => a.st === 'dead' ? a.body.u.uGone.value === 0 : a.st === 'live' && a.kind === 'boar' && a.young, onPick: () => { a.held = 'coral'; if (a.st === 'live') { G.set(a, 'carried'); a.rig.want.shiver = 1; a.cry = 0; W.voice(a, 'pigletCry', 1); W.call(a, 'help', { loud: 1.4, fear: { who: 'coral', k: 0.3 }, data: { coral: 1 } }); } }, onBite: () => { if (a.st === 'live') strike(a, { by: 'coral', damage: 3, dir: null }); },
      onDrop: (it, info) => { a.held = null; a.pos.copy(a.body.group.position); a.yaw = Math.atan2(info?.vel?.x || Math.sin(P.yaw), info?.vel?.z || Math.cos(P.yaw)); const v = info?.vel; a.vy = v?.y || 0; a.air = 1; a.kx = (v?.x || 0) * 0.8; a.kz = (v?.z || 0) * 0.8; a.vel.copy(v || a.vel); a.rig.reset?.(); if (a.st === 'live') { a.rig.want.shiver = 0; G.set(a, 'flee', { far: 22 }); } return true; } }); } }
  }
  /** Rabbits and junglefowl (life/critters.js) as prey: each gets the few fields the hunters read. They bolt from a hunter they notice. */
  const small = (W.small = []); let smallT = 0; function forest(dt) {
    const F = ctx.critters; if (!F) return; if (!small.length) for (const c of F.list) small.push({ kind: c.k, size: 0.25, r: 0.13, pos: c.o.position, meat: 0, act: { get n() { return c.state; } }, get st() { return c.state === 'gone' || c.fade ? 'away' : c.hp > 0 ? 'live' : 'dead'; }, get held() { return c.held; }, c,
      hurt(h) { if (c.hp <= 0 || c.held) return; c.target.onHit({ kind: 'claw', damage: 3, dir: h.dir }); this.meat = 0.16; if (!foods.includes(this)) foods.push(this); count.small = (count.small || 0) + 1; h.from?.mind.learn('prey', this.pos.x, this.pos.z, 1); } });
    if ((smallT -= dt) > 0) return; smallT = 0.3; for (const o of small) { if (o.meat > 0 && o.st === 'dead') continue; if (o.st === 'dead') { if (foods.includes(o)) o.c.fade = true; continue; } const k = foods.indexOf(o); if (k >= 0) { foods.splice(k, 1); o.meat = 0; }
      if (o.st !== 'live' || o.held || !/graze|walk|idle|look|hop|alert/.test(o.c.state)) continue; for (const a of animals) { if (a.st !== 'live' || a.kind === 'boar' || a.kind === 'falcon') continue; const n = a.act.n, R = a.sky ? (n === 'dive' ? 7 : 0) : n === 'stalk' ? 2.6 : n === 'charge' ? 4 : a.v > 0.3 ? 4.5 : 0; if (R && a.pos.distanceTo(o.pos) < R && rand() < 0.5) { F.flee(o.c, 3, a.pos); break; } } }
  }
  /** Landing on one with her full weight counts as a blow. */
  let wasAir = false, airVy = 0; function pounce() { const air = P.mode === 'air'; if (air) airVy = Math.min(airVy * 0.9, P.vel.y); if ((air && P.vel.y < -2.5) || (wasAir && !air)) for (const a of animals) { if (a.st !== 'live' || a.held || (a.pt || 0) > ctx.time.t) continue; const top = a.c.y + a.r * 0.6, dx = P.pos.x - a.pos.x, dz = P.pos.z - a.pos.z; if (Math.hypot(dx, dz) < a.r + 0.5 && P.pos.y < top + 0.25 && P.pos.y > a.pos.y - 0.4 && airVy < -3) { a.pt = ctx.time.t + 0.8; const l = Math.hypot(P.vel.x, P.vel.z) || 1; strike(a, { by: 'coral', damage: 2, dir: { x: P.vel.x / l, z: P.vel.z / l } }); ctx.controller?.shove?.(0, 3.4, 0); ctx.audio?.play?.('thud', a.pos, { gain: 0.6, ref: 6 }); } } if (!air) airVy = 0; wasAir = air; }
  const keepApart = () => { const c = ctx.controller?.simPos; for (let i = 0; i < animals.length; i++) { const a = animals[i]; if (a.sky || a.st !== 'live' || a.held) continue; for (let j = i + 1; j < animals.length; j++) { const b = animals[j]; if (b.sky || b.st !== 'live' || b.held) continue; const R = (a.r + b.r) * 0.95, dx = b.pos.x - a.pos.x, dz = b.pos.z - a.pos.z, d = Math.hypot(dx, dz); if (d < R && d > 1e-3) { const k = (R - d) / d * 0.5, w = b.size / (a.size + b.size); a.pos.x -= dx * k * w * 2; a.pos.z -= dz * k * w * 2; b.pos.x += dx * k * (1 - w) * 2; b.pos.z += dz * k * (1 - w) * 2; } }
      if (!c || P.mode !== 'ground' || a.cd > 3 || Math.abs(P.pos.y - a.pos.y) > 0.8 * a.size + 0.2) continue; const fx = Math.sin(a.yaw), fz = Math.cos(a.yaw), rx = P.pos.x - a.pos.x, rz = P.pos.z - a.pos.z, along = clamp(rx * fx + rz * fz, -0.55 * a.size * (a.kind === 'dragon' ? 1.2 : 0.7), 0.6 * a.size), px = rx - fx * along, pz = rz - fz * along, d = Math.hypot(px, pz), R = (a.kind === 'dragon' ? 0.24 : 0.27) * a.size + 0.24; if (d < R && d > 1e-3) { const k = (R - d) / d, w = a.young ? 0.1 : 0.65; c.x += px * k * w; c.z += pz * k * w; a.pos.x -= px * k * (1 - w); a.pos.z -= pz * k * (1 - w); } } };

  // ---------------------------------------------------------------- every frame
  let slow = 0; const api = { animals, troops, count, W, hurtCoral: W.hurtCoral, cpu: 0, meet(kind) { return animals.find((a) => a.kind === kind && a.st === 'live'); } }, camF = V();
  ev.on('play', () => { W.playing = true; W.grace = 6; }); ev.on('roar', () => { for (const a of animals) { if (a.st !== 'live' || a.cd > 32 || a.held) continue; a.mind.scare('coral', 0.12 * (1 - a.cd / 40)); if (!a.sky && G.nerve(a, 'coral') < 0.75) G.set(a, 'flee', { far: 26 }); else if (a.sky && a.sit && a.cd < 24) { S.off(a); S.set(a, 'flee'); } else if (!a.sky) G.set(a, 'watch', { t: 2 }); } });
  api.update = (dt) => {
    const t0 = performance.now(); dt = Math.min(dt, 0.05); W.live = W.playing && !ctx.cam?.celebrating && !ctx.story?.riding && !ctx.story?.filming; hook(); W.safe -= dt; W.grace -= dt; W.winded = Math.max(0, W.winded - dt); player.hurt = Math.max(0, player.hurt - dt * (player.hurt > 0.5 ? 0.075 : 0.055)); if (lookT > 0 && (lookT -= dt) <= 0) ctx.animator?.setLook?.(null); edgeT = damp(edgeT, player.hurt * 0.35, 3, dt); const ev_ = Math.round(edgeT * 50) / 50; if (ev_ !== edgeV) { edgeV = ev_; edge.style.opacity = ev_; }
    P.head.copy(P.pos); P.head.y += 0.7; const cam = ctx.camera.position; ctx.camera.getWorldDirection(camF);
    for (const T of troops) { T.tick(dt, (m, c) => brains(m.owner).hear(m.owner, c)); if ((T.move -= dt) < 0) { T.move = 20; T.wary = T.mood('coral'); if (T.T.homes) { const dang = (h) => T.members.reduce((s, m) => s + (m.deaf ? 0 : m.danger(h.x, h.z, 18)), 0) / Math.max(1, T.members.length) + (Math.hypot(h.x - T.home.x, h.z - T.home.z) > 1 ? 0.28 : 0); let b = T.home, s = dang(T.home); for (const h of T.T.homes) { const q = dang(h); if (q < s) { s = q; b = h; } } if (b !== T.home && (b.x !== T.home.x || b.z !== T.home.z)) { T.home = { ...b }; count.moved = (count.moved || 0) + 1; } } } }
    slow += dt; const px = Math.sin(P.yaw), pz = Math.cos(P.yaw);
    for (const a of animals) {
      if (a.st === 'away') { if ((a.t -= dt) < 0) comeBack(a); continue; }
      a.dc = Math.hypot(a.pos.x - cam.x, a.pos.y - cam.y, a.pos.z - cam.z); const dx = a.pos.x - P.pos.x, dy = a.pos.y - P.pos.y, dz = a.pos.z - P.pos.z; a.cd = Math.hypot(dx, a.sky ? dy : dy * 0.6, dz);
      if (a.st === 'live') {
        a.mind.tick(dt, a.v > 3 ? 1.6 : 1); if (a.cd < 14 && (dx * px + dz * pz) / (a.cd || 1) > 0.8) a.lookedAt += dt; else a.lookedAt = Math.max(0, a.lookedAt - dt * 2);
        if ((a.scan -= dt) < 0) { a.scan = 0.22 + rand() * 0.06; const S_ = spec(a.kind).sight, e = Math.abs(wrapAngle(Math.atan2(-dx, -dz) - a.yaw)); const q = P.sneak; a.sees = a.cd < S_ * (1 - 0.45 * q) && (e < 1.9 - 0.6 * q || a.cd < 6 - 4.2 * q || (P.speed > 4.5 && a.cd < 12)) && !(q > 0.5 && ctx.sneak?.hidden(a.pos)); if (W.playing) brains(a).react(a); }
        if (a.held) { a.cry = (a.cry || 0) - dt; if (a.cry < 0) { a.cry = 0.9 + rand(); W.voice(a, 'pigletCry', 0.8); } a.act.e += dt; } else brains(a).step(a, dt);
      } else deadStep(a, dt);
      // ---- drawing: nothing far or tiny, fewer triangles and fewer pose updates with distance
      const far = (a.sky ? 190 : 100) * (ctx.quality.far || 1) * (0.55 + 0.45 * a.size), g = a.body.group, vis = a.dc < far; if (g.visible !== vis) { g.visible = vis; if (vis) a.rig.reset?.(); } a.c.copy(a.pos); if (a.sky) a.c.y += a.sit ? 0.32 * a.size : 0; else a.c.y += BEAST[a.kind].y * a.size; if (!vis) continue;
      const scr = a.dc / a.size, low = ctx.quality.tier === 'low' ? 0.6 : ctx.quality.tier === 'medium' ? 0.8 * ctx.quality.detail : 1, front = (a.pos.x - cam.x) * camF.x + (a.pos.y - cam.y) * camF.y + (a.pos.z - cam.z) * camF.z > -3; a.body.setLOD(scr < 11 * low ? 0 : scr < 34 * low ? 1 : 2); a.body.shadow.visible = a.dc < 34; a.acc = (a.acc || 0) + dt; const every = !front && a.dc > 6 ? 4 : a.dc > 70 ? 3 : a.dc > 38 ? 2 : 1; if ((ctx.time.frame + a.i) % every) continue; const h = a.acc; a.acc = 0;
      if (a.held) { W.hp ||= V(); W.hq ||= new THREE.Quaternion(); W.hp.copy(g.position); W.hq.copy(g.quaternion); a.pos.copy(g.position); if (a.sky) a.rig.update(h, a.pos, 0, 0, 0); else { a.rig.want.dead = 0.55; a.rig.update(h, a.pos, 0, 0, false); if (a.st === 'live') a.rig.want.dead = 0.5; } g.position.copy(W.hp); g.quaternion.copy(W.hq); g.updateMatrixWorld(true); continue; }
      if (a.st === 'live' && !a.sky) a.rig.want.dead = 0; a.body.u.uMud.value = a.mud; if (a.fishMesh) a.fishMesh.visible = !!a.fish; if (a.sky) a.rig.update(h, a.pos, a.yaw, a.pitch, a.bank, a.look); else a.rig.update(h, a.pos, a.yaw, a.v, a.dc < 30, a.look);
    }
    forest(dt); pounce(); keepApart(); const nt = troops[2].home; if (W.nest) { W.nest.position.set(nt.x, nt.y - 0.03, nt.z); W.nest.visible = cam.distanceTo(nt) < 60; } api.cpu += (performance.now() - t0 - api.cpu) * 0.05;
  };
  ctx.wild = api; return api;
}
