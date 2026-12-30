// Everything the frame will read is handed to the GPU before the first picture is drawn.
// Phones draw a picture tile by tile. An upload in the middle of one (a moved skeleton, the fur's hair guides) makes them stop, save the whole unfinished
// picture to memory and load it again. three.js uploads a texture when a mesh that uses it comes up, and works every skeleton out again for each pass
// (shadows, world, mirror), which came to about thirty such stops a frame. Here every skeleton is worked out once a frame, and every changed data texture goes up front.
import * as THREE from 'three';

export function createReady(ctx) {
  const { renderer: r, scene } = ctx, skins = new Map(), data = new Set(), poses = THREE.Skeleton.prototype.update; let frame = 0, wait = 0, drawing = false; const stats = { skins: 0, sent: 0 };
  const shown = (o) => { for (; o; o = o.parent) if (!o.visible) return false; return true; };
  function scan() {
    skins.clear(); data.clear(); scene.traverse((o) => {
      if (o.isSkinnedMesh && o.skeleton) { const s = o.skeleton; if (!skins.has(s)) skins.set(s, []); skins.get(s).push(o); if (!s.once) { s.once = true; s.update = function () { if (drawing && this.at === frame) return; this.at = frame; poses.call(this); }; } }
      for (const m of [o.material, o.customDepthMaterial].flat()) { const u = m && r.properties.get(m).uniforms; if (u) for (const k in u) { const t = u[k]?.value; if (t?.isDataTexture && !t.isRenderTargetTexture) data.add(t); } } });
  }
  const send = (t) => { if (t.version > 0 && t.image?.data && r.properties.get(t).__version !== t.version) { r.initTexture(t); stats.sent++; } };
  return { stats, /** Once a frame, after everything has moved. The world's matrices are final from here on. */
    run() {
      frame++; stats.sent = 0; drawing = false; scene.updateMatrixWorld(); if (--wait < 0) { wait = 40; scan(); } stats.skins = 0;
      for (const [s, list] of skins) { if (!list.some(shown)) continue; stats.skins++; s.update(); if (!s.boneTexture) s.computeBoneTexture(); send(s.boneTexture); } for (const t of data) send(t); scene.matrixWorldAutoUpdate = false; drawing = true;
    },
    done() { scene.matrixWorldAutoUpdate = true; drawing = false; } };
}
