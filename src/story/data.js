// The story: Coral, a bird and a rat make a plane that was left behind ready to fly and leave the island together.
// Pure data and tunables. Units are metres, yaw 0 faces +Z (see world/layout.js).
export const KEY = 'coral-story';                                  // its own save slot; the shard and settings keys belong to other modules

/** Where the plane was left: the north beach, nose to the sea. */
export const HOME = { x: 7.5, z: -86.5, yaw: Math.PI - 0.1 };
/** Things the people left beside it, relative to the plane (+x = the plane's left, +z = its nose). */
export const CAMP = { tent: [8.4, -6.4, 0.5], bench: [4.9, -5.2, -0.35], drums: [[-5.6, -4.6], [-6.4, -4.0]], sock: [-8.6, -2.6] };

/** Fuel cans lie in these places; three fill the tank. A used can turns up again somewhere else later on. */
export const CANS = [[13.2, -78.6], [66, -45], [-86, 36], [97, 6], [40, 60], [-31.5, -47.4], [-52, 60], [-6, 90.5]];
export const CAN = { out: 5, fill: 1 / 3, back: 140 };

/** The bird waits on these spots, one after the other. She comes closer each time she is approached gently. */
export const BIRD_SPOTS = [{ x: 39, z: 24, top: true }, { x: 4, z: -62, top: true }, { plane: true }];
export const BIRD = { calm: 3.4, scare: 9, near: 3.9, nearTop: 6.4, wait: 1.1 };
/** The rat is stuck under this crate. */
export const RAT = { x: 71, z: 47 };

/** Flight feel. Speeds in m/s, angles in radians, times in seconds. */
export const FLY = {
  cruise: 19, fast: 29, slow: 12, lift: 13.5, thrust: 6.2, taxi: 24, sand: 5, bank: 0.98, climb: 0.62, dive: 0.72, ceiling: 105,
  burn: 1 / 300, burnFast: 1 / 180, leak: 1.6,                      // leak: how much faster the tank empties before the rat has seen to it
  edge: 300, edgeHard: 350, hard: 7.5, crashCost: 0.12,
};
/** The way out: due west, into the sunset. The next island is only built when the last flight starts (see ending.js). */
export const EXIT = { yaw: -Math.PI / 2 + 0.06, from: 285, isle: { x: -1250, z: 78 }, arrive: 330 };
