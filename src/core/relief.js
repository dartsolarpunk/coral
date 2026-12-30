// Relief: surfaces with real depth. A height map is walked along the view ray, so stones hide what lies behind them and cracks have walls, then toward the sun, so they shade
// themselves. Shared by the ground, rocks, bark, timber and dressed stone. Every number that costs time comes from core/levels.js, row `relief`; the dial `ctx.quality.detail` shortens the reach smoothly.
//   near  (to `reach` m)      walked height + walls + own shadow
//   middle (to `lit` m)       the surface stays flat, but the bumps still shade each other: one or two looks toward the sun
//   far                       normal maps, and roughness that knows the bumps that no longer resolve
// Written from published descriptions, no code taken over (see docs/CREDITS.md):
//   walking a height map: Kaneko et al. 2001, "Detailed Shape Representation with Parallax Mapping"; Policarpo, Oliveira, Comba 2005, "Real-Time Relief Mapping on Arbitrary Polygonal Surfaces";
//   soft shadows inside it: Tatarchuk 2006, "Dynamic Parallax Occlusion Mapping with Approximate Soft Shadows"; big steps first, then small ones where the ray went under: Andrea Riccardi, "Contact Refinement Parallax Mapping";
//   working without stored tangents: Mikkelsen 2010, "Bump Mapping Unparametrized Surfaces on the GPU". The idea to use it here came from Justin and the Blender add-on "Parallax Node" (multlabs).
/** One shared uniform: x = metres to which relief is walked, y = metres to which bumps shade each other, z = share of the steps in use. */
export function reliefUniform(ctx) {
  if (ctx.relief) return ctx.relief; const v = new ctx.THREE.Vector3(9, 24, 1), R = (ctx.relief = { value: v, set() { const q = ctx.quality, d = q.detail ?? 1, r = q.relief; v.set(r.reach * d, r.lit * d, 0.5 + 0.5 * d); } });
  R.set(); return R;
}
/** #defines of a material for the level in use; returns true when they changed. */
export function reliefDefines(mat, q, off = false) { const r = q.relief, a = off ? 0 : r.pom, b = off ? 0 : r.shadow; if (mat.defines?.POM === a && mat.defines?.PSH === b) return false; mat.defines = { ...mat.defines, POM: a, PSH: b }; mat.needsUpdate = true; return true; }

/** Walk down the view ray. H(e) = height of the surface where the ray is e metres above the mesh. eT, eB = top and bottom of the relief, N0 = big steps wanted. Leaves the hit in `e`.
 *  Big steps until the ray is under the surface, back one, then steps a quarter the size: 8 looks find what 20 even ones would. */
export const RELIEF = /* glsl */`
uniform vec3 uRelief;
#if POM > 0
#define RELIEF_WALK(H,eT,eB,N0,e) { float rlN=clamp(N0,2.,max(2.,float(POM-3)*uRelief.z)),rlS=((eT)-(eB))/ceil(rlN),rlA=eT,rlHa=H(rlA),rlB=eB,rlHb=eB; bool rlF=false; for(int rlI=0;rlI<POM;rlI++){ if(rlA<=(eB)) break; float rlQ=rlA-rlS,rlH=H(rlQ); if(rlH>=rlQ){ rlB=rlQ; rlHb=rlH; if(rlF) break; rlF=true; rlS*=.25; } else { rlA=rlQ; rlHa=rlH; } } float rlU=max(rlA-rlHa,1e-5),rlV=max(rlHb-rlB,0.); e=mix(rlA,rlB,rlU/(rlU+rlV)); }
#endif
/** How much sun is left at height e0. H(t) = height of the surface where the ray toward the sun has climbed t metres, top = how far it has to climb. n looks. */
#define RELIEF_SUN(H,e0,top,n,sh) { float rlO=0.; int rlN=int(n); for(int rlI=1;rlI<=RLSUN;rlI++){ if(rlI>rlN) break; float rlT=float(rlI)/float(rlN); rlT=(top)*rlT*(rlT*.6+.4); rlO=max(rlO,(H(rlT)-(e0)-rlT)/(.0016+rlT*.55)); if(rlO>.95) break; } sh=1.-clamp(rlO*1.15-.05,0.,1.)*.92; }
#if PSH > 1
#define RLSUN PSH
#else
#define RLSUN 1
#endif
/** Looks toward the sun at distance d: all of them close by, one or two farther out. */
float reliefLooks(float d){ return max(1.,ceil(mix(float(RLSUN),1.,smoothstep(uRelief.x*.5,uRelief.y*.8,d))-.01)); }
/** Surface vector t (view or world space) in steps of the screen: t = x*px + y*py. Any varying f then moves by x*dFdx(f) + y*dFdy(f). */
vec2 reliefScreen(vec3 t,vec3 px,vec3 py,vec3 N){ vec3 r1=cross(py,N),r2=cross(N,px); float d=dot(px,r1); return abs(d)<1e-12?vec2(0.):vec2(dot(t,r1),dot(t,r2))/d; }
`;
