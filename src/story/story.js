// The story, start to finish: find the plane somebody left, win over a bird and a rat, fuel it, fly it, and when every journey on the island is done, leave together.
// createStory(ctx) -> { riding, filming, addJourney(j), journeys, update(dt, input), pose(dt, animator), camera(dt, input) }. main.js calls:
//     story.update(dt, input)        every frame, before the controller (it returns true while Coral sits in the plane or a film runs)
//     story.pose(dt, animator)       instead of animator.update while that is so
//     story.camera(dt, input)        returns true when the story drives the camera
// Other parts add their own journey in one line, before or after this module is made:
//     ctx.events.emit('journey', { id: 'fort', name: 'Treasures brought home', done: () => boolean })     or ctx.story.addJourney({...})
// The last flight unlocks when every journey's done() has been true once. Progress lives under its own key (data.js KEY).
import * as THREE from 'three';
import { clamp, lerp, damp, smoothstep, wrapAngle } from '../core/util.js';
import { KEY, HOME, CAN, FLY, EXIT } from './data.js';
import { createPlane } from './plane.js';
import { createCamp } from './camp.js';
import { createCrew } from './crew.js';
import { createFlight } from './flight.js';
import { createStoryHud } from './storyhud.js';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z), SHARD_KEY = 'panther-island-shards';
const early = []; // journeys announced before the story was built

export async function createStory(ctx) {
  const P = ctx.player, ev = ctx.events, ph = ctx.physics, L = ctx.layout, say = (t, s) => ctx.hud?.say?.(t, s), sound = (n, p, o) => ctx.audio?.play?.(n, p, o);
  // ---- save slot
  const save = { v: 1, bird: false, rat: false, birdStep: 0, tank: 0, plane: false, fuel: false, flight: false, left: false, invert: false, done: {} }; try { Object.assign(save, JSON.parse(localStorage.getItem(KEY) || '{}')); } catch { /* private mode */ } save.done ||= {};
  const write = () => { try { const o = { ...save }; delete o.write; delete o.full; localStorage.setItem(KEY, JSON.stringify(o)); } catch { /* ignore */ } }; Object.defineProperty(save, 'write', { value: write, enumerable: false }); Object.defineProperty(save, 'full', { value: () => tank.level > 1 - CAN.fill * 0.4, enumerable: false });
  const tank = { level: clamp(save.tank || 0) };
  // shards found before this module existed count too (the shard module starts over once all twelve are in)
  try { const s = JSON.parse(localStorage.getItem(SHARD_KEY) || '[]'); if (Array.isArray(s) && s.length >= L.SHARDS.length) save.done.shards = true; } catch { /* none */ }

  const plane = await createPlane(ctx); const flight = createFlight(ctx, plane, tank), F = flight.state; if (save.fuel) plane.clean(true); await new Promise((r) => setTimeout(r)); const camp = await createCamp(ctx, plane); await new Promise((r) => setTimeout(r));
  let shyT = -99; const crew = createCrew(ctx, plane, camp, save, (k) => { if (k === 'shy' && ctx.time.t - shyT > 25) { shyT = ctx.time.t; say('She is shy', 'Walk up slowly'); } }), hud = createStoryHud(ctx); await new Promise((r) => setTimeout(r));

  // ---- journeys
  const journeys = [
    { id: 'shards', name: 'Twelve glass shards', known: true, done: () => (ctx.shards?.found ?? 0) >= (ctx.shards?.total ?? 12) },
    { id: 'plane', name: 'The little plane', done: () => save.plane }, { id: 'bird', name: 'A friend who knows the wind', done: () => save.bird }, { id: 'rat', name: 'A friend who can fix anything', done: () => save.rat },
    { id: 'loft', name: 'A home in the treetops', done: () => save.loft }, { id: 'treasures', name: 'Eight lost treasures brought home', done: () => !!ctx.fort?.lit }, { id: 'reef', name: 'A swim along the reef', done: () => save.reef },
    { id: 'fuel', name: 'Fuel in the tank', done: () => save.fuel }, { id: 'flight', name: 'A flight and a safe landing', done: () => save.flight },
  ];
  const list = () => journeys.map((j) => ({ id: j.id, name: j.name, known: !!j.known || (j.id !== 'plane' && ['fuel', 'flight'].includes(j.id) && save.plane), done: !!save.done[j.id] }));
  const allDone = () => save.left || journeys.every((j) => save.done[j.id]); let jT = 0, wasAll = allDone();
  function addJourney(j) { if (!j?.id || journeys.some((q) => q.id === j.id)) return; journeys.push({ name: j.id, done: () => false, ...j }); wasAll = allDone(); hud.journeys(list()); }
  ev.on('journey', addJourney); early.splice(0).forEach(addJourney);
  function checkJourneys(dt) { if ((jT -= dt) > 0) return; jT = 0.5; let news = false; for (const j of journeys) if (!save.done[j.id] && j.done()) { save.done[j.id] = true; news = true; ev.emit('journeyDone', { id: j.id }); } if (news) { write(); hud.journeys(list()); if (allDone() && !wasAll) { wasAll = true; after(4.5, () => { say('Everyone is ready', 'The plane can take you to the next island'); crew.sing(0.6); crew.squeak(0.5); }); } } }
  const later = []; const after = (t, fn) => later.push({ t, fn });

  // ---- settings
  F.invert = !!save.invert; hud.toggle('Plane: pull back to climb', () => save.invert, (v) => { save.invert = F.invert = v; write(); }); const again = hud.wide('Watch the ending again', () => replay()); again.style.display = save.left ? '' : 'none'; hud.journeys(list());

  // ================================================================ aboard
  const a = V(), b = V(), q = new THREE.Quaternion(), qS = new THREE.Quaternion(), from = V(), fromQ = new THREE.Quaternion(), I = { up: 0, side: 0, fast: false, slow: false }, sitSt = { mode: 'ground', speed: 0, turn: 0, slopePitch: 0, slopeRoll: 0, vy: 0, crouch: 0, landing: 0, climbV: 0, climbSide: 0, trunkR: 0.4, lookYaw: 0, lookPitch: 0, waterDepth: 0, idleTime: 14, pos: V(), yaw: 0, skid: 0, push: 0, sliding: 0, lean: 0, rock: false, steep: 0, grip: 0, surfaceNormal: V(0, 1, 0), climbing: null, airTime: 0, leap: 0 };
  let riding = false, blend = 1, pour = null, near = 99, mission = null, film = null, held = null, crashT = 0, tip = 0;
  function board(go = false) { if (riding) return; if (ctx.carry?.held) ctx.carry.letGo(null, {}); if (held) drop(); riding = true; from.copy(P.group.position); fromQ.copy(P.group.quaternion); blend = 0; ctx.controller.enabled = false; crew.hopFrom(); flight.board(); hud.aboard(true); sound('effort', P.pos, { gain: 0.3, ref: 6 }); if (!save.flight) after(1.2, () => (ctx.hud?.control === 'keys' ? say('Hold W to go', 'Shift lifts you off the water') : say('Push up to go', 'Faster lifts you off the water'))); if (go) startMission(); }
  function leave() { if (!riding || F.flying || Math.abs(F.speed) > 3.2) return; riding = false; flight.leave(); hud.aboard(false); ctx.controller.enabled = true; const l = Math.cos(F.yaw), m = -Math.sin(F.yaw); let sd = 1; const h = (k) => ph.groundY(plane.group.position.x + l * 2.6 * k, plane.group.position.z + m * 2.6 * k); if (h(-1) > h(1)) sd = -1; const x = plane.group.position.x + l * 0.95 * sd, z = plane.group.position.z + m * 0.95 * sd; ctx.controller.teleport(x, z, plane.group.position.y + 1.25, F.yaw + sd * 1.2); const v = ctx.controller.vel; v.set(l * 3.4 * sd, 2.6, m * 3.4 * sd); ctx.cam?.snap?.(); if (ctx.cam) ctx.cam.yaw = F.yaw; crew.hopFrom(); if (mission && !film) endMission(true); save.tank = tank.level; write(); }
  /** Seat Coral: her world pose for this frame. */
  function seat(dt) { plane.group.updateMatrixWorld(true); a.copy(plane.seat).applyMatrix4(plane.group.matrixWorld); plane.group.getWorldQuaternion(q); if (blend < 1) { blend = Math.min(1, blend + dt / 0.55); const k = blend * blend * (3 - 2 * blend); a.lerpVectors(from, a, k); a.y += Math.sin(k * Math.PI) * 0.7; qS.slerpQuaternions(fromQ, q, k); q.copy(qS); } P.pos.copy(a); P.yaw = F.yaw; P.mode = 'ride'; P.speed = 0; P.vel.copy(F.velocity); }

  // ================================================================ fuel
  function drop() { if (!held) return; const o = held.object; held.held = false; o.position.y = ph.groundAt(o.position.x, o.position.z, o.position.y, 0.3).y + 0.135; o.quaternion.identity(); held = null; }
  if (ctx.carry) for (const c of camp.cans) carryable(c); function carryable(c) { if (c.item) { ctx.carry.remove(c.item); c.held = false; } c.item = ctx.carry.add({ object: c.object, r: 0.14, mass: 7, name: 'fuel', tag: 'fuel', keep: false, sit: 0.96, grip: { pos: V(0, -0.15, 0.05), quat: new THREE.Quaternion() }, can: () => c.on && !pour, onPick: () => { c.held = true; if (!save.sawCan) { save.sawCan = true; say('A can of fuel', save.plane ? 'Take it to the plane' : 'Something out there must run on it'); } }, onDrop: () => { c.held = false; } }); }
  function fuel(dt) {
    let can = null; if (ctx.carry) { const it = ctx.carry.held; can = it && camp.cans.find((c) => c.item === it); }
    else { // no carrying in this build: she takes a can when she walks into it, and it hangs from her jaws
      if (!held && !pour && P.mode === 'ground') for (const c of camp.cans) if (c.on && c.object.position.distanceToSquared(a.copy(P.pos).add(b.set(Math.sin(P.yaw) * 0.7, 0.2, Math.cos(P.yaw) * 0.7))) < 0.5) { held = c; c.held = true; sound('hit_stone0', c.object.position, { gain: 0.3, rate: 1.6, ref: 6 }); say('A can of fuel', save.plane ? 'Take it to the plane' : 'Something out there must run on it'); break; }
      if (held) { const o = held.object, mp = ctx.animator?.info?.mouthPos; if (mp) { o.position.copy(mp); o.position.y -= 0.16; } o.quaternion.setFromAxisAngle(b.set(0, 1, 0), P.yaw); can = held; } }
    a.copy(plane.spots.fill).applyMatrix4(plane.group.matrixWorld); const d = Math.hypot(P.pos.x - a.x, P.pos.z - a.z);
    if (can && !pour && Math.min(d, near) < 3.3 && P.speed < 4 && !riding && F.mode === 'parked') { if (tank.level > 0.97) { if (tip <= 0) { tip = 8; say('The tank is full'); } } else { if (ctx.carry) ctx.carry.remove(can.item); else held = null; can.held = false; pour = { c: can, t: 0, from: can.object.position.clone(), q: can.object.quaternion.clone(), start: tank.level }; if (!save.plane) found(); plane.clean(); } }
    if (pour) { const o = pour.c.object, t = (pour.t += dt), up = smoothstep(0, 0.7, t), tilt = smoothstep(0.7, 1.1, t) * (1 - smoothstep(2.7, 3.0, t)); a.y += 0.30; plane.group.getWorldQuaternion(q); o.position.lerpVectors(pour.from, a, up); o.position.y += Math.sin(up * Math.PI) * 0.4; q.multiply(qS.setFromAxisAngle(b.set(0, 0, 1), -tilt * 1.9)); o.quaternion.slerpQuaternions(pour.q, q, up); if (t > 1.0 && t < 2.8) { tank.level = lerp(pour.start, Math.min(1, pour.start + CAN.fill), clamp((t - 1) / 1.7)); if ((pour.g = (pour.g || 0) - dt) < 0) { pour.g = 0.22; sound('splash' + (Math.random() < 0.5 ? 0 : 1), a, { gain: 0.16, rate: 1.9 + Math.random() * 0.5, ref: 5 }); } } if (t > 3.1) { camp.spent(pour.c); if (ctx.carry) carryable(pour.c); pour = null; tip = 26; save.tank = tank.level; const first = !save.fuel; save.fuel = true; write(); sound('hit_stone0', a, { gain: 0.35, rate: 1.2, ref: 7 }); if (first) say('She sounds as good as new', save.bird ? 'The tank holds three cans' : 'But who will read the wind?'); else say(tank.level > 0.97 ? 'The tank is full' : tank.level > 0.6 ? 'Two thirds full' : 'One third full'); } }
  }
  const found = () => { if (save.plane) return; save.plane = true; write(); say('A little plane', 'Someone left it ready to fly'); sound('chime', null, { gain: 0.14, rate: 0.75, rev: 0.6 }); };

  // ================================================================ the last flight
  let ending = null, loading = null; const load = () => (loading ||= import('./ending.js').then((m) => m.createEnding(ctx, { plane, flight, crew, hud, poseGround: standing })).then((e) => (ending = e)));
  const W = { auto: true, clock: true, name: 'Clear', hour: 9.5 }; let keep = false; const w = () => ctx.weather; const holdWeather = () => { if (keep || !w()) return; keep = true; W.auto = w().auto; W.clock = w().clock; W.name = w().state.name; W.hour = w().state.hour; w().auto = w().clock = false; }, freeWeather = () => { if (!keep || !w()) return; keep = false; w().set(W.name === 'Storm' ? 'Clear' : W.name, 0); w().setHour(W.hour, 0); w().auto = W.auto; w().clock = W.clock; };
  function startMission() { mission = { t: 0, phase: 'out', hourSet: false }; holdWeather(); w()?.set('Clear', 6); w()?.setHour(17.0, 26); load().catch((e) => { console.warn('ending', e); mission.failed = true; }); after(2.5, () => say('Into the sunset', 'Follow the bird')); }
  function endMission(quiet) { mission = null; freeWeather(); if (!film) ending?.dispose?.(); if (!film) { ending = null; loading = null; } if (!quiet) say('Another day'); }
  function runMission(dt) {
    const m = mission, p = plane.group.position; m.t += dt; if (m.failed && m.phase !== 'back') { say('The weather has turned', 'Try again in a little while'); endMission(true); return; }
    const dx = EXIT.isle.x - p.x, dz = EXIT.isle.z - p.z, D = Math.hypot(dx, dz), R = Math.hypot(p.x, p.z), hd = Math.atan2(dx, dz); m.heading = hd; if (!F.flying && m.phase === 'out') return; const off2 = wrapAngle(hd - F.yaw), pull = smoothstep(120, 330, R); // hands off: she drifts onto the course. Far out the wind insists
    I.side = clamp(I.side + clamp(-off2 * 1.5, -1, 1) * lerp(Math.abs(I.side) < 0.1 && Math.abs(I.up) < 0.4 && m.t > 9 ? 0.45 : 0, 1, pull) * (Math.abs(off2) > 0.06 ? 1 : 0.4), -1, 1); if (R > 200 && p.y < 16) I.up = Math.max(I.up, 0.35); if (p.y > 70 && R > 260) I.up = Math.min(I.up, -0.12);
    if (m.phase === 'out' && R > EXIT.from) { m.phase = 'storm'; m.at = m.t; w()?.set('Storm', 6.5); say('Hold on'); ending?.show?.(); }
    if (m.phase === 'storm' && D < EXIT.arrive + 380 && ending?.ready) { m.phase = 'clear'; w()?.set('Clear', 7); w()?.setHour(17.6, 8); after(3.2, () => { crew.sing(0.7); say('Land'); }); }
    if (m.phase === 'storm' && D < EXIT.arrive + 260 && !ending?.ready) { const k = 40 * dt; p.x -= Math.sin(hd) * k; p.z -= Math.cos(hd) * k; } // still building: hang in the cloud a moment longer
    if (D < EXIT.arrive && ending?.ready) startFilm(false);
  }
  let back = null; // where a replay returns to
  function startFilm(isReplay) {
    film = { replay: isReplay }; P.mode = 'ride'; if (isReplay) { back = { x: ctx.controller.simPos.x, y: ctx.controller.simPos.y, z: ctx.controller.simPos.z, yaw: ctx.controller.yaw, home: F.home, pos: plane.group.position.clone(), pyaw: F.yaw }; ctx.controller.enabled = false; flight.board(); }
    riding = true; blend = 1; hud.offer([]); hud.aboard(true); hud.film.on(true); hud.film.onSkip(() => ending.skip()); crew.bird.state = 'film'; crew.rat.state = 'film'; F.mode = 'film'; ev.emit('film', { on: true });
    ending.play({ replay: isReplay, end: () => { hud.film.on(true, false); hud.film.card({ title: 'End of chapter one', text: 'The next island is waiting', a: 'Keep exploring', b: 'Watch again', onA: closeFilm, onB: () => { hud.film.card(null); hud.film.on(true); ending.restart(); } }); if (!save.left) { save.left = true; write(); again.style.display = ''; hud.journeys(list()); } } });
  }
  function closeFilm() { hud.film.card(null); hud.fade(1, 1.4); film.closing = 0.9; }
  function wrapUp() { // back on the first island, everything as it was
    const isReplay = film.replay; ending.dispose(); ending = null; loading = null; film = null; mission = null; freeWeather(); riding = false; hud.aboard(false); hud.film.on(false); crew.bird.state = 'follow'; crew.rat.state = 'ride'; ctx.controller.enabled = true; ev.emit('film', { on: false });
    if (isReplay && back) { flight.home(); if (!back.home) { plane.group.position.copy(back.pos); F.yaw = back.pyaw; F.home = false; flight.pose(); flight.leave(); } ctx.controller.teleport(back.x, back.z, back.y + 0.05, back.yaw); } else { flight.home(); beside(); }
    ctx.cam?.snap?.(); if (ctx.cam) ctx.cam.yaw = ctx.controller.yaw; crew.bird.pos.copy(P.pos).add(a.set(1, 2.5, 1)); crew.hopFrom(); hud.fade(0, 1.2);
  }
  const beside = () => { const l = Math.cos(HOME.yaw), m = -Math.sin(HOME.yaw), x = HOME.x + l * 3.4 - Math.sin(HOME.yaw) * 1.5, z = HOME.z + m * 3.4 - Math.cos(HOME.yaw) * 1.5; ctx.controller.teleport(x, z, null, Math.atan2(HOME.x - x, HOME.z - z)); };
  function replay() { if (film || riding || mission) { say('First land and get off'); return; } if (F.mode === 'gone') patched(); hud.fade(1, 3); holdWeather(); load().then(() => { ending.show(); w()?.set('Clear', 0); w()?.setHour(17.6, 0); startFilm(true); hud.fade(0, 1); }).catch((e) => { console.warn('ending', e); hud.fade(0, 2); freeWeather(); }); }

  // ================================================================ events
  ev.on('landing', (e) => { if (!save.flight && (F.takeoffs || 0) > 0 && e.sink < FLY.hard && riding) { save.flight = true; write(); say('A perfect landing', 'Get off whenever you like'); crew.squeak(0.5); } });
  ev.on('hardLanding', () => say('Ouch', 'Ease down onto the water')); ev.on('dry', () => { if (F.flying) say('Out of fuel', 'Glide down to the water'); }); ev.on('low', () => { say('Fuel is low'); crew.squeak(0.5); });
  let mend = 0, lost = 0; // seconds until the plane stands on its beach again, and until the sea brings Coral back
  ev.on('planeCrash', (e) => { hud.letGo(); if (!e.pieces) { crashT = 0.0001; return; } const p = e.pos, hx = Math.hypot(p.x - HOME.x, p.z - HOME.z); mend = hx < 70 ? 34 : 13; if (pour) { camp.spent(pour.c); if (ctx.carry) carryable(pour.c); pour = null; } if (!riding) { tip = 40; tank.level = Math.max(0, tank.level - FLY.crashCost); save.tank = tank.level; write(); return; }
    riding = false; crashT = 0; if (mission) endMission(true); tank.level = Math.max(0, tank.level - FLY.crashCost); save.tank = tank.level; write(); hud.aboard(false); ctx.controller.enabled = true; crew.hopFrom(); if (Math.hypot(p.x, p.z) > 150) { lost = 5.4; mend = 4.6; } else after(5.2, () => say('Everyone is fine', save.rat ? 'The rat will patch her up' : 'The sea will bring her back')); });
  const patched = () => { mend = 0; if (Math.hypot(ctx.mayhem.wreck.mid.x - HOME.x, ctx.mayhem.wreck.mid.z - HOME.z) < 40) ctx.mayhem.wreck.clear(true); flight.home(); };
  ev.on('friend', (e) => { sound('chime', null, { gain: 0.18, rate: 1, rev: 0.6 }); sound('chime', null, { gain: 0.16, rate: 1.26, delay: 0.16, rev: 0.6 }); sound('chime', null, { gain: 0.14, rate: 1.5, delay: 0.32, rev: 0.7 }); say(e.id === 'bird' ? 'The bird trusts you' : 'The rat is free', e.id === 'bird' ? 'She knows the wind' : 'He knows engines, and he smells fuel'); });
  ev.on('loft', () => { save.loft = true; write(); }); let under = 0; // finding the old tree house and a real look under the water are journeys too
  const edgeSay = { t: 0 };

  // ================================================================ every frame
  const ride = { flying: false, speed: 0, forward: F.forward, velocity: F.velocity, yaw: 0, bank: 0, turnSide: 1 };
  function update(dt, input) {
    dt = Math.min(dt, 0.066); for (let i = later.length - 1; i >= 0; i--) if ((later[i].t -= dt) <= 0) later.splice(i, 1)[0].fn(); tip -= dt; const p = plane.group.position; near = Math.hypot(P.pos.x - p.x, P.pos.z - p.z);
    if (film) { ending.update(dt, input); plane.group.updateMatrixWorld(true); if (film.closing !== undefined && (film.closing -= dt) <= 0) wrapUp(); camp.update(dt); if (film) { crew.bird.model.pose(dt, crew.bird.st); crew.rat.model.pose(dt, crew.rat.st); } hud.update(dt, { aboard: false }); return true; }
    if (!ctx.hud || ctx.hud.playing) { checkJourneys(dt); if (!save.reef && ctx.controller?.under && (under += dt) > 6) { save.reef = true; write(); } if (!save.plane && near < 13) found(); }
    if (riding) {
      const nohands = document.getElementById('hud')?.classList.contains('nohands') ?? true; I.up = input.my || 0; I.side = clamp(input.mx || 0, -1, 1); I.fast = hud.fast.held || !!input.fast || (nohands && !!input.sprint); I.slow = hud.slow.held || !!input.slow || (nohands && !!input.jump); if (hud.off.held && !F.flying) { hud.off.held = false; leave(); }
      if (input.roar && !roarW) { ctx.animator?.roar?.(); ev.emit('roar', { pos: P.pos }); } roarW = !!input.roar;
      if (riding) { if (mission) runMission(dt); if (film) return true; flight.update(dt, I, { free: !!mission, tight: save.rat }); if (riding) seat(dt); if (riding && F.edge > 0.25 && ctx.time.t > edgeSay.t) { edgeSay.t = ctx.time.t + 30; say('The wind turns you home', allDone() ? 'Leave from the beach when you are ready' : ''); } }
      if (crashT > 0) { crashT += dt; if (crashT > 1.5) hud.fade(1, 2.6); if (crashT > 2.1) { crashT = 0; riding = false; if (mission) endMission(true); tank.level = Math.max(0, tank.level - FLY.crashCost); save.tank = tank.level; write(); flight.home(); hud.aboard(false); ctx.controller.enabled = true; beside(); ctx.cam?.snap?.(); if (ctx.cam) ctx.cam.yaw = ctx.controller.yaw; crew.hopFrom(); crew.bird.pos.copy(P.pos).setY(P.pos.y + 3); hud.fade(0, 1.4); after(0.5, () => say('Everyone is fine', save.rat ? 'The rat patched her up' : 'The sea brought her back')); } }
    } else { flight.update(dt, I, null); fuel(dt); if (!F.home && near > 75 && F.mode !== 'gone') flight.home();
      if (F.mode === 'gone') { mend -= dt; if (lost > 0) { lost -= dt; if (lost < 0.8) hud.fade(1, 2.6); if (lost <= 0) { ctx.mayhem.up(); patched(); beside(); ctx.cam?.snap?.(); if (ctx.cam) ctx.cam.yaw = ctx.controller.yaw; crew.hopFrom(); crew.bird.pos.copy(P.pos).setY(P.pos.y + 3); hud.fade(0, 1.4); after(0.5, () => say('Everyone is fine', save.rat ? 'The rat patched her up' : 'The sea brought her back')); } }
        else if (mend < 0) { const C = ctx.camera, d = Math.hypot(C.position.x - HOME.x, C.position.z - HOME.z), away = d > 55 || (C.getWorldDirection(a), a.x * (HOME.x - C.position.x) + a.z * (HOME.z - C.position.z) < 0); if (away || mend < -14) { patched(); after(0.8, () => say('The plane is back on its beach', save.rat ? 'The rat patched her up' : 'As good as new')); } } } }
    camp.update(dt); ride.flying = F.flying; ride.speed = F.speed; ride.yaw = F.yaw; ride.bank = F.bank; ride.turnSide = Math.sign(F.turnSide) || 1; if (mission && F.flying && mission.heading !== undefined) { ride.forward = lead.set(Math.sin(mission.heading), 0, Math.cos(mission.heading)).lerp(F.forward, 0.45).normalize(); } else ride.forward = F.forward;
    crew.update(dt, riding && save.bird ? ride : null);
    // what she can do here
    const acts = []; if (!riding && near < 4.2 && !pour && (P.mode === 'ground' || P.mode === 'swim') && F.mode === 'parked') { if (save.bird && tank.level > 0.02) { if (allDone() && save.rat) acts.push({ key: 'leave', icon: 'sun', text: 'Leave the island', warm: true, fn: () => { if (tank.level < 0.97) { say('A long way over open sea', 'Fill the tank first'); return; } board(true); } }); acts.push({ key: 'fly', icon: 'plane', text: 'Fly', fn: () => board() }); } else if (tip <= 0 && near < 3.4 && save.plane && !ctx.carry?.held && !held) { tip = 26; if (tank.level <= 0.02) say('The tank is empty', 'Somewhere there must be fuel'); else say('Too much wind for one cat', 'She needs someone who knows how to fly'); } }
    if (riding && !F.flying && Math.abs(F.speed) < 2.6 && blend >= 1 && !crashT && document.getElementById('hud')?.classList.contains('nohands')) acts.push({ key: 'off', icon: 'off', text: 'Get off', fn: leave }); hud.offer(acts);
    hud.update(dt, { aboard: riding, canLeave: !F.flying && Math.abs(F.speed) < 2.6 && blend >= 1, gauge: riding || (near < 7 && save.fuel) || !!pour, fuel: tank.level, flying: F.flying, alt: Math.max(0, F.agl), speed: F.speed }); if (riding && (sT -= dt) < 0) { sT = 5; save.tank = tank.level; write(); }
    return riding;
  }
  let roarW = false, sT = 5; const lead = V();

  // ================================================================ Coral's body while she sits. Her own animator does the work on an imaginary flat floor, then the group moves into the plane
  const flatGround = (x, z, y, s, out) => { out ||= { n: V() }; out.y = 0; out.n.set(0, 1, 0); out.s = null; return out; }, dryWater = () => -Infinity; let flat = false;
  function pose(dt, animator) {
    if (film && ending?.coral?.(dt, animator)) return; const g = P.group; g.position.set(0, 0, 0); g.quaternion.identity(); g.updateMatrixWorld(true); ph.groundAt = flatGround; ph.waterAt = dryWater; const ly = wrapAngle((ctx.camera ? Math.atan2(-ctx.camera.matrixWorld.elements[8], -ctx.camera.matrixWorld.elements[10]) : F.yaw) - F.yaw);
    sitSt.lookYaw = damp(sitSt.lookYaw, clamp(-F.bank * 0.7 + (Math.abs(ly) < 1.7 ? ly * 0.35 : 0), -1, 1), 4, dt); sitSt.lookPitch = damp(sitSt.lookPitch, clamp(0.08 + F.pitch * 0.4, -0.4, 0.5), 4, dt); sitSt.pos.set(0, 0, 0); try { animator.update(dt, sitSt); } finally { delete ph.groundAt; delete ph.waterAt; }
    if (!film) seatOnly(); else { a.copy(plane.seat).applyMatrix4(plane.group.matrixWorld); plane.group.getWorldQuaternion(q); } const mp = animator.info?.mouthPos; g.position.copy(film ? a : P.pos); g.quaternion.copy(q); if (mp) mp.applyQuaternion(q).add(g.position); if (film) P.pos.copy(a); g.updateMatrixWorld(true);
  }
  const seatOnly = () => { plane.group.getWorldQuaternion(q); if (blend < 1) q.copy(qS); };
  /** For the closing scene: Coral stands and walks on a flat stage at height y. */
  function standing(dt, animator, st, pos, yaw) { const g = P.group; g.position.copy(pos); g.quaternion.setFromAxisAngle(b.set(0, 1, 0), yaw); g.updateMatrixWorld(true); const y = pos.y; ph.groundAt = (x, z, yy, s, out) => { out ||= { n: V() }; out.y = ending.stageY(x, z); out.n.set(0, 1, 0); out.s = null; return out; }; ph.waterAt = dryWater; try { animator.update(dt, st); } finally { delete ph.groundAt; delete ph.waterAt; } P.pos.copy(pos); P.yaw = yaw; void y; }

  function camera(dt, input) { if (film) { ending.camera(dt); return true; } if (riding) { flight.camera(dt, input); return true; } return false; }
  const api = { save, tank, plane, flight, camp, crew, hud, journeys, addJourney, allDone, board, leave, replay, startMission, get riding() { return riding; }, get filming() { return !!film; }, get mission() { return mission; }, get film() { return film; }, get ending() { return ending; }, update, pose, camera, /** tests */ _film: () => startFilm(false), _load: load };
  ctx.mapMarks ||= []; ctx.mapMarks.push({ get x() { return plane.group.position.x; }, get z() { return plane.group.position.z; }, get yaw() { return F.yaw; }, get on() { return save.plane && !riding; }, kind: 'plane' });
  ctx.story = api; ev.emit('storyReady', api); return api;
}
