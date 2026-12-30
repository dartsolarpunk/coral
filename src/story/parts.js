// Geometry and paint shared by the story's hand-built things (plane, camp, crate, cans, jetty).
// A part is a non-indexed geometry with position, normal, color and aPart = (paint kind, wear 0..1).
import * as THREE from 'three';
import { mergeGeometries, toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { NOISE, patch } from '../core/shaderlib.js';
import { clamp, lerp } from '../core/util.js';

export const KIND = { PAINT: 0, METAL: 1, LEATHER: 2, WOOD: 3, CLOTH: 4, RUBBER: 5, WING: 6, HULL: 7 };
export const v3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const C = new THREE.Color(), M = new THREE.Matrix4(), Q = new THREE.Quaternion(), E = new THREE.Euler(), ONE = v3(1, 1, 1);

/** Finish a raw geometry: creased normals, one colour, paint kind. */
export function part(g, color, kind = 0, { wear = 1, crease = 0.6, at = null, rot = null, scale = null } = {}) {
  for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k);
  if (crease !== null) { g.deleteAttribute('normal'); g = toCreasedNormals(g, crease); } else if (g.index) g = g.toNonIndexed();
  if (at || rot || scale) g.applyMatrix4(M.compose(at ? v3(...at) : v3(), Q.setFromEuler(E.set(...(rot || [0, 0, 0]))), scale ? v3(...scale) : ONE));
  const n = g.attributes.position.count, c = new Float32Array(n * 3), p = new Float32Array(n * 2); C.set(color); for (let i = 0; i < n; i++) { c[i * 3] = C.r; c[i * 3 + 1] = C.g; c[i * 3 + 2] = C.b; p[i * 2] = kind; p[i * 2 + 1] = wear; }
  g.setAttribute('color', new THREE.BufferAttribute(c, 3)); g.setAttribute('aPart', new THREE.BufferAttribute(p, 2)); return g;
}
export const box = (w, h, d, r = 0.02, s = 2) => new RoundedBoxGeometry(w, h, d, s, Math.min(r, w / 2.1, h / 2.1, d / 2.1));
export const rod = (a, b, ra, rb = ra, n = 10) => { const A = v3(...a), B = v3(...b), d = B.clone().sub(A), l = d.length(); return new THREE.CylinderGeometry(rb, ra, l, n).applyMatrix4(M.compose(A.add(B).multiplyScalar(0.5), Q.setFromUnitVectors(v3(0, 1, 0), d.normalize()), ONE)); };
export const lathe = (pts, n = 24) => new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(r, y)), n);
export const tube = (pts, r, seg = 24, n = 8, closed = false) => new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map((p) => (p.isVector3 ? p : v3(...p))), closed), seg, r, n, closed);
/** Surface through a grid of points: rows[i][j] = Vector3. flip turns it inside out. */
export function sheet(rows, flip = false) {
  const m = rows[0].length, p = [], idx = []; for (const r of rows) for (const q of r) p.push(q.x, q.y, q.z);
  for (let i = 0; i < rows.length - 1; i++) for (let j = 0; j < m - 1; j++) { const a = i * m + j, b = a + 1, c = a + m, d = c + 1; flip ? idx.push(a, c, b, b, c, d) : idx.push(a, b, c, b, d, c); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setIndex(idx); return g;
}
/** Turn a closed shape the right way out (its volume must be positive), so shadows and lighting are clean. */
export function outward(g) { if (g.index) g = g.toNonIndexed(); const p = g.attributes.position.array; let v = 0; for (let i = 0; i < p.length; i += 9) v += p[i] * (p[i + 4] * p[i + 8] - p[i + 5] * p[i + 7]) + p[i + 1] * (p[i + 5] * p[i + 6] - p[i + 3] * p[i + 8]) + p[i + 2] * (p[i + 3] * p[i + 7] - p[i + 4] * p[i + 6]); if (v < 0) for (let i = 0; i < p.length; i += 9) for (let k = 0; k < 3; k++) { const t = p[i + 3 + k]; p[i + 3 + k] = p[i + 6 + k]; p[i + 6 + k] = t; } return g; }
/** Close a ring of points with a fan. */
export function cap(ring, flip = false) { const c = ring.reduce((a, q) => a.add(q), v3()).multiplyScalar(1 / ring.length), p = []; for (let i = 0; i < ring.length - 1; i++) for (const q of flip ? [c, ring[i + 1], ring[i]] : [c, ring[i], ring[i + 1]]) p.push(q.x, q.y, q.z); const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); return g; }
/** Wing-like surface through stations [{x,y,z (leading edge),chord,t (thickness ratio),twist}]. */
export function wing(st, vertical = false, n = 14) {
  const prof = []; for (let i = 0; i <= n; i++) { const u = 0.5 + 0.5 * Math.cos((i / n) * Math.PI); prof.push([u, 1]); } for (let i = 1; i <= n; i++) { const u = 0.5 - 0.5 * Math.cos((i / n) * Math.PI); prof.push([u, -1]); }
  const yt = (u) => 5 * (0.2969 * Math.sqrt(u) - 0.126 * u - 0.3516 * u * u + 0.2843 * u ** 3 - 0.1036 * u ** 4);
  const rows = st.map((s, k) => { const a = st[Math.max(0, k - 1)], b = st[Math.min(st.length - 1, k + 1)], nx = -(b.y - a.y), ny = b.x - a.x, l = Math.hypot(nx, ny) || 1; return prof.map(([u, sg]) => { const h = (yt(u) * s.t * (sg > 0 ? 1.15 : 0.62)) * s.chord * sg + Math.sin(u * Math.PI) * 0.018 * s.chord, tw = (u - 0.3) * s.chord * (s.twist || 0); return v3(s.x + nx / l * (h + tw), s.y + ny / l * (h + tw), s.z - u * s.chord); }); });
  const side = st[st.length - 1].x > st[0].x; return outward(mergeGeometries([outward(sheet(rows, side)), cap(rows[rows.length - 1], !side), cap(rows[0], side)].map((g) => { g.deleteAttribute('normal'); return g; })));
}
export const merge = (list) => mergeGeometries(list);

/** One material for all of it: enamel, wood grain, stitched cloth, metal, and what time does to them. uAge: 0 = new (glossy, no chips),
 *  0.1 = a season of dust, 0.3 = used, 1 = left for years (chips, rust, moss). */
export function paintMaterial(ctx, age, key = 'story') {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0, side: THREE.DoubleSide, shadowSide: THREE.BackSide });
  patch(m, key, { uAge: age }, (s) => {
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute vec2 aPart; varying vec2 vPt; varying vec3 vO; varying vec3 vON;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvPt=aPart; vO=position; vON=normal;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\n${NOISE.replace(/float h11|vec2 h22|float h21|float h31|float vnoise\(|float vnoise3|float fbm/g, (q) => q.replace(/(float|vec2) /, '$1 s_')).replace(/\b(h11|h21|h22|h31|vnoise3|vnoise|fbm)\(/g, 's_$1(').replace(/s_s_/g, 's_')}
      varying vec2 vPt; varying vec3 vO; varying vec3 vON; uniform float uAge; float pR,pM,pH;
      float band(float d,float w){ float f=fwidth(d)+1e-4; return 1.-smoothstep(w-f,w+f,abs(d)); }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
      { float k=floor(vPt.x+.5),age=uAge*vPt.y; vec3 c=diffuseColor.rgb; float n1=s_vnoise3(vO*2.1),n2=s_vnoise3(vO*7.3+3.),n3=s_vnoise3(vO*31.); pR=.55; pM=0.; pH=0.; /* pH = height in metres: what the bump below is made from */ float up=vON.y;
        if(k<.5||k>5.5){ // paint: panel seams, rivets, chips down to primer and metal, streaks
          float seam=0.,riv=0.; if(k<.5){ seam=band(fract(vO.z*1.35+.2)-.5,.006); riv=(1.-smoothstep(.0045,.0085,length(vec2(abs(fract(vO.z*1.35+.2)-.5)/1.35-.028,(fract(atan(vO.x,vO.y-1.02)*9.5)-.5)*.055)))); }
          if(k>5.5&&k<6.5){ seam=band(fract(vO.x*1.18)-.5,.005)+band(vO.z+.55,.006); riv=(1.-smoothstep(.0045,.0085,length(vec2(abs(fract(vO.x*1.18)-.5)/1.18-.024,(fract(vO.z*16.)-.5)*.0625)))); }
          if(k>6.5){ seam=band(fract(vO.z*1.1)-.5,.006); }
          float fade=.5+.5*n1; c=mix(c,mix(vec3(dot(c,vec3(.3,.6,.1))),c,.72)*1.05,age*.6*fade); c*=1.-.16*(1.-n2)*(.10+.90*age);
          float n4=s_vnoise3(vO*15.+9.),ch=smoothstep(.745-.115*age,.775-.105*age,n4*.55+n3*.30+n1*.15)*smoothstep(.12,.40,age); float neu=1.-smoothstep(.0,.35,age),dust=smoothstep(.02,.12,age)*(1.-smoothstep(.3,.6,age))*(.35+.65*n1)*smoothstep(-.1,.9,up); c=mix(c,vec3(.62,.54,.42),dust*.20); c=mix(c,mix(vec3(.60,.55,.46),vec3(.40,.37,.34),n3),ch*.85); pR=mix(mix(mix(.34,.62,age),.17+.05*n1+.5*dust,neu),.42,ch); pM=ch*.75;
          float streak=smoothstep(.62,.9,s_vnoise(vec2(vO.z*11.+vO.x*7.,vO.y*1.3)))*(1.-abs(up)); c*=1.-.42*streak*age; c=mix(c,vec3(.30,.13,.06),smoothstep(.55,.95,n1*.5+streak*.55)*age*.55);
          c*=1.-mix(.55,.38,neu)*seam; c=mix(c,c*1.25,riv*mix(.7,.45,neu)); pH=.0016*riv-.0026*seam-.0007*ch*(.6+.8*n3)+(k<.5?.010:.006)*s_vnoise3(vO*vec3(5.,5.,4.)+9.)+.0022*age*n2; }
        else if(k<1.5){ float r=smoothstep(.45,.8,n1*.6+n2*.5-.25+.3*age); c=mix(c*(.86+.28*n3),vec3(.33,.16,.07)*(.7+.6*n2),r*age); pR=mix(.30+.2*n2,.9,r*age); pM=mix(.92,.15,r*age); pH=.0010*n3*(.4+r*age*1.6)+.0024*n2; }
        else if(k<2.5){ float cr=smoothstep(.42,.5,abs(s_vnoise3(vO*46.)-.5)*2.); float lw=smoothstep(.0,.4,age); c*=mix(.90,.72,lw)+mix(.14,.40,lw)*n2+.08*n3; c*=1.-mix(.07,.18,lw)*(1.-cr); pR=mix(.42,.62,lw)+.12*n3; pH=.0022*cr*(.5+lw)+.0100*s_vnoise3(vO*9.); }
        else if(k<3.5){ float g=s_vnoise(vec2(dot(vO,vec3(1.,.13,.21))*2.2,dot(vO,vec3(.2,9.,13.))*2.6)),h=s_vnoise(vec2(vO.x*5.+vO.y*3.,vO.z*70.+vO.y*61.)); c*=.62+.5*g+.2*h; c=mix(c,vec3(dot(c,vec3(.33)))*1.06,age*.45); pR=.78; pH=.0016*h+.0030*g; }
        else if(k<4.5){ vec2 w=vec2(vO.x+vO.y*.37,vO.z+vO.y*.61)*150.; float t=.5+.25*sin(w.x)+.25*sin(w.y); float far=clamp(fwidth(w.x)*.35,0.,1.); c*=mix(.82+.3*t,.97,far)*(.8+.35*n1); c=mix(c,c*vec3(.78,.80,.66),age*smoothstep(.4,.8,n2)*.8); pR=.95; pH=.0007*t*(1.-far)+.022*s_vnoise3(vO*4.3)+.006*s_vnoise3(vO*13.); }
        else { c*=.8+.4*n2; pR=.86; pH=.0014*n3+.0020*n2; }
        float moss=smoothstep(.52,.80,n2*.5+n1*.55)*smoothstep(.25,.8,up)*smoothstep(.35,.95,age); c=mix(c,vec3(.10,.17,.035)*(.6+.9*n3),moss*.92); pR=mix(pR,.96,moss); pM*=1.-moss; pH+=moss*.007*(.4+n3); diffuseColor.rgb=c; }`)
      .replace('#include <normal_fragment_maps>', `{ vec3 px=dFdx(-vViewPosition),py=dFdy(-vViewPosition),r1=cross(py,normal),r2=cross(normal,px); float d=dot(px,r1),far=length(vViewPosition); if(abs(d)>1e-12){ vec3 g=(dFdx(pH)*r1+dFdy(pH)*r2)/d; float l=length(g); normal=normalize(normal-g*(min(l,.8)/max(l,1e-5))*(1.-smoothstep(14.,30.,far))); } } // bump from the painted height, no texture and no tangents (Mikkelsen 2010)
#include <normal_fragment_maps>`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor=pR;').replace('#include <metalnessmap_fragment>', 'float metalnessFactor=pM;');
  });
  return ctx.weatherize(m);
}
