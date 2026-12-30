// Burnt things. charred(object) gives a thing a skin of its own that can blacken, glow in its cracks and in the end fall to ash; the programs are shared, only the numbers differ.
//   const k = charred(mesh or group); k.set(char 0..1, glow 0..1, gone 0..1); k.off() puts the old skin back
import * as THREE from 'three';

const PARS = /* glsl */`varying vec3 vChP; uniform vec4 uChar; uniform float uChT;
float chH(vec3 p){ p=fract(p*.3183099+vec3(.1,.17,.13)); p*=17.; return fract(p.x*p.y*p.z*(p.x+p.y+p.z)); }
float chN(vec3 p){ vec3 i=floor(p),f=fract(p); f=f*f*(3.-2.*f); return mix(mix(mix(chH(i),chH(i+vec3(1.,0.,0.)),f.x),mix(chH(i+vec3(0.,1.,0.)),chH(i+vec3(1.,1.,0.)),f.x),f.y),mix(mix(chH(i+vec3(0.,0.,1.)),chH(i+vec3(1.,0.,1.)),f.x),mix(chH(i+vec3(0.,1.,1.)),chH(i+vec3(1.,1.,1.)),f.x),f.y),f.z); }
`;
const BODY = /* glsl */`
{ vec3 cp=vChP*uChar.w; float a=chN(cp*4.)*.6+chN(cp*11.)*.4, b=chN(cp*27.); if(uChar.z>0.&&a<uChar.z*1.08-.04) discard; float c=smoothstep(-.02,.22,uChar.x*1.2-a); float edge=c*(1.-c)*4.;
  float rg=1.-abs(2.*chN(cp*9.+3.)-1.), r2=1.-abs(2.*chN(cp*21.+7.)-1.); float crack=smoothstep(.86,.985,rg)*.8+smoothstep(.90,.99,r2)*.35, bed=smoothstep(.46,.72,chN(cp*1.9+vec3(0.,-uChT*.12,3.))); diffuseColor.rgb=mix(diffuseColor.rgb*(1.-.35*edge*step(uChar.x,.99)),vec3(.013,.011,.010)*(.5+1.3*b)*(1.-.5*crack),c); roughnessFactor=mix(roughnessFactor,.96,c); metalnessFactor*=1.-.8*c;
  float fl=.7+.3*sin(uChT*7.+cp.x*13.+cp.y*9.)*sin(uChT*4.3+cp.z*17.); float h=clamp((crack*c*(.12+1.0*bed)+edge*(.12+.5*bed))*uChar.y*fl+smoothstep(.10,.0,a-uChar.z*1.08+.04)*step(.001,uChar.z)*.9,0.,1.2); totalEmissiveRadiance+=vec3(1.,.13,.012)*h*4.2+vec3(1.,.48,.10)*h*h*h*5.; }
#include <lights_physical_fragment>`;

export function createChar(ctx) {
  const T = ctx.uniforms.uTime;
  /** scale: how fine the pattern is, 1 for things the size of a crate. */
  function charred(obj, scale = 1) {
    const u = { value: new THREE.Vector4(0, 0, 0, scale) }, was = []; obj.traverse((m) => { if (!m.isMesh || !m.material?.isMeshStandardMaterial) return; const src = m._plain || m.material, t = new src.constructor(); t.copy(src); t.onBeforeCompile = (s, r) => { src.onBeforeCompile.call(src, s, r); s.uniforms.uChar = u; s.uniforms.uChT = T; s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vChP;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvChP=position;'); s.fragmentShader = s.fragmentShader.replace('#include <uv_pars_fragment>', `#include <uv_pars_fragment>\n${PARS}`).replace('#include <lights_physical_fragment>', BODY); }; const key = src.userData.patchKey || src.type; t.customProgramCacheKey = () => key + '|char'; was.push([m, m.material]); m._plain = src; m.material = t; });
    return { v: u.value, set(c, h = 0, g = 0) { u.value.x = c; u.value.y = h; u.value.z = g; }, off() { for (const [m, o] of was) { m.material.dispose(); m.material = o; m._plain = null; } was.length = 0; } };
  }
  return charred;
}
