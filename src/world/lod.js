// Continuous-LOD quadtree surface (CDLOD): one instanced grid patch, drawn once, with geomorphing so levels never pop or crack.
// Level 0 has `cell` metre quads; each level doubles. Vertices sit on fixed world positions, so heights and waves never swim.
import * as THREE from 'three';

export const LOD_VERT = /* glsl */`
attribute vec4 aNode; uniform vec4 uLod; // aNode = x, z, size, level   uLod = camera x, camera height over ground, camera z, range0
/** Grid corner of this vertex (xy) and of the coarser-level vertex it slides onto (zw); m = morph 0..1 */
vec4 lodPos(vec2 g,out float m){ float c=aNode.z/LODN; vec2 p=aNode.xy+g*c,e=aNode.xy+(g-mod(g,2.))*c; float R=uLod.w*exp2(aNode.w),d=length(vec3(p.x-uLod.x,uLod.y,p.y-uLod.z)); m=clamp((d-R*.76)/(R*.22),0.,1.); return vec4(p,e); }
`;
const N = 16, MAX = 1400;

export class QuadLod {
  /** half: world half size, root: root node size, cell: finest quad size, r0: distance covered by level 0,
   *  bounds(x,z,size,out) -> false to skip the node, else writes out.min/out.max height */
  constructor({ half, root, cell, r0, bounds, follow = false, kinds = 1, kind = null }) { // kinds, kind(x,z,size,level,distance): sorts the nodes into several lists, each with its own geometry in `geometries`, so that each kind of ground can have a material that knows only that kind
     // follow: the grid's centre moves with a camera that leaves the island (whole root nodes at a time)
    this.follow = follow; this.ox = this.oz = 0; this.half = half; this.root = root; this.levels = Math.round(Math.log2(root / (cell * N))); this.bounds = bounds; this.r0 = r0; this.uLod = { value: new THREE.Vector4() };
    const pos = new Float32Array((N + 1) ** 2 * 3), idx = [];
    for (let j = 0, k = 0; j <= N; j++) for (let i = 0; i <= N; i++) { pos[k++] = i; pos[k++] = 0; pos[k++] = j; }
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const a = j * (N + 1) + i; idx.push(a, a + N + 1, a + 1, a + 1, a + N + 1, a + N + 2); }
    const P = new THREE.BufferAttribute(pos, 3); let ix = null; this.kind = kind;
    this.lists = Array.from({ length: kinds }, () => { const g = new THREE.InstancedBufferGeometry(), node = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 4), 4); g.setAttribute('position', P); if (ix) g.setIndex(ix); else { g.setIndex(idx); ix = g.index; } node.setUsage(THREE.DynamicDrawUsage); g.setAttribute('aNode', node); g.instanceCount = 0; g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5); return { geometry: g, node, count: 0 }; });
    this.geometries = this.lists.map((l) => l.geometry); this.geometry = this.geometries[0]; this.node = this.lists[0].node;
    this._b = new THREE.Box3(); this._o = { min: 0, max: 0 }; this._f = new THREE.Frustum(); this._m = new THREE.Matrix4(); this.count = 0;
  }
  update(camera, above) {
    camera.updateMatrixWorld(); const c = camera.position; this.uLod.value.set(c.x, above, c.z, this.r0); this._f.setFromProjectionMatrix(this._m.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)); this.count = 0; for (const L of this.lists) L.count = 0;
    if (this.follow) { this.ox = Math.abs(c.x) < 400 ? 0 : Math.round(c.x / this.root) * this.root; this.oz = Math.abs(c.z) < 400 ? 0 : Math.round(c.z / this.root) * this.root; }
    for (let z = -this.half; z < this.half; z += this.root) for (let x = -this.half; x < this.half; x += this.root) this._visit(x + this.ox, z + this.oz, this.root, this.levels);
    for (const L of this.lists) { L.geometry.instanceCount = L.count; if (!L.count) continue; L.node.clearUpdateRanges(); L.node.addUpdateRange(0, L.count * 4); L.node.needsUpdate = true; }
  }
  _visit(x, z, s, l) {
    const o = this._o; if (!this.bounds(x, z, s, o)) return; const b = this._b; b.min.set(x - 1.5, o.min - 1, z - 1.5); b.max.set(x + s + 1.5, o.max + 1, z + s + 1.5); if (!this._f.intersectsBox(b)) return;
    const L = this.uLod.value, dx = Math.max(x - L.x, 0, L.x - x - s), dz = Math.max(z - L.z, 0, L.z - z - s);
    if (l > 0) { const R = this.r0 * 2 ** (l - 1);
      if (dx * dx + dz * dz + L.y * L.y < R * R) { const h = s / 2; this._visit(x, z, h, l - 1); this._visit(x + h, z, h, l - 1); this._visit(x, z + h, h, l - 1); this._visit(x + h, z + h, h, l - 1); return; } }
    if (this.count >= MAX) return; this.count++; const K = this.lists[this.kind ? this.kind(x, z, s, l, Math.sqrt(dx * dx + dz * dz + L.y * L.y)) : 0], a = K.node.array, i = K.count++ * 4; a[i] = x; a[i + 1] = z; a[i + 2] = s; a[i + 3] = l;
  }
  get triangles() { return this.count * N * N * 2; }
}
export const LOD_DEFINES = { LODN: N.toFixed(1) };
