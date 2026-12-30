// Shared GLSL + a safe way to stack several onBeforeCompile patches on one built-in material.
import { ShaderChunk } from 'three';
import { sunUniforms } from './sunmaps.js';
// Every opaque standard material also writes, into the unused alpha of the HDR target, how much of its light is direct sun (0..61) and how
// glossy it is (0..30, roughness .5 -> 0; 31 = grass and leaves: double-sided without clearcoat, but not the hairs of her coat, which are lit like the body). core/rt.js reads it as `unpackA`: traced shadows darken only the sun part, traced sky light only the rest,
// and anything smoother than roughness .48 gets traced reflections. Nothing to do in your material: set the roughness and it works.
// Light is never negative. At the edge of a triangle, with edge smoothing on, colours and normals can be read from just outside it and come out below zero.
ShaderChunk.opaque_fragment = ShaderChunk.opaque_fragment.replace('vec4( outgoingLight,', 'vec4( max( outgoingLight, vec3( 0. ) ),');
ShaderChunk.opaque_fragment += `
#if defined( STANDARD ) && defined( OPAQUE )
{ vec3 rtD = reflectedLight.directDiffuse + reflectedLight.directSpecular;
  #ifdef USE_CLEARCOAT
    rtD += clearcoatSpecularDirect * material.clearcoat;
  #endif
  const vec3 rtW = vec3( .3, .59, .11 ); float rtS = clamp( dot( rtD, rtW ) / max( dot( outgoingLight, rtW ), 1e-5 ), 0., 1. );

  #if defined( DOUBLE_SIDED ) && ! defined( USE_CLEARCOAT ) && ! defined( FUR_CARD )
    float rtG = 31.;
  #else
    float rtG = floor( clamp( 1. - 2. * roughnessFactor, 0., 1. ) * 30. + .5 );
  #endif
  gl_FragColor.a = 2. + floor( rtS * 61. + .5 ) + 64. * rtG; }
#endif
`;
// The sun's light also passes the two extra shadow maps of core/sunmaps.js, in every material that went through weatherize() or sunlit().
ShaderChunk.lights_fragment_begin = ShaderChunk.lights_fragment_begin.replace('getDirectionalLightInfo( directionalLight, directLight );', `getDirectionalLightInfo( directionalLight, directLight );
  #ifdef SUNMAPS
    directLight.color *= sunMaps( vWxPos, inverseTransformDirection( geometryNormal, viewMatrix ) );
  #endif`);
const SUNMAPS = /* glsl */`
#define SUNMAPS
uniform highp sampler2DShadow tSunN,tSunF; uniform mat4 uSunN,uSunF; uniform vec4 uSunK;
/** 1 lit, 0 shaded: single blades and leaves close by (near map), the whole island past the edge of the main map (far map). */
float sunNear=1.;
float sunMaps(vec3 p,vec3 n){ float s=1.;
  if(uSunK.x>0.){ vec3 q=(uSunN*vec4(p,1.)).xyz; vec2 a=abs(q.xy-.5); float e=smoothstep(.5,.36,max(a.x,a.y))*uSunK.x; if(e>0.){ vec2 t=.75/vec2(textureSize(tSunN,0)); q.z-=.0009; float v=texture(tSunN,q+vec3(-t.x,-t.y*.4,0.))+texture(tSunN,q+vec3(t.x*.4,-t.y,0.))+texture(tSunN,q+vec3(t.x,t.y*.4,0.))+texture(tSunN,q+vec3(-t.x*.4,t.y,0.)); s=sunNear=mix(1.,v*.25,e); } }
  #if NUM_DIR_LIGHT_SHADOWS > 0 && defined( USE_SHADOWMAP )
  if(uSunK.z>0.){ float k=1.; if(receiveShadow){ vec3 c=vDirectionalShadowCoord[0].xyz; vec2 a=abs(c.xy-.5); k=smoothstep(.40,.495,max(a.x,a.y)); }
    if(k>0.){ vec3 q=(uSunF*vec4(p+n*uSunK.w*3.,1.)).xyz; if(max(abs(q.x-.5),abs(q.y-.5))<.495){ vec2 t=1.1/vec2(textureSize(tSunF,0)); q.z-=.0022; float v=texture(tSunF,q+vec3(-t.x,-t.y*.4,0.))+texture(tSunF,q+vec3(t.x*.4,-t.y,0.))+texture(tSunF,q+vec3(t.x,t.y*.4,0.))+texture(tSunF,q+vec3(-t.x*.4,t.y,0.)); s*=mix(1.,v*.25,k); } } }
  #endif
  return s; }
`;
export const NOISE = /* glsl */`
float h11(float p){p=fract(p*.1031);p*=p+33.33;p*=p+p;return fract(p);}
float h21(vec2 p){vec3 q=fract(vec3(p.xyx)*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
vec2 h22(vec2 p){vec3 q=fract(vec3(p.xyx)*vec3(.1031,.1030,.0973));q+=dot(q,q.yzx+33.33);return fract((q.xx+q.yz)*q.zy);}
float h31(vec3 p){p=fract(p*.1031);p+=dot(p,p.zyx+31.32);return fract((p.x+p.y)*p.z);}
float vnoise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h21(i),h21(i+vec2(1,0)),f.x),mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x),f.y);}
float vnoise3(vec3 p){vec3 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(mix(h31(i),h31(i+vec3(1,0,0)),f.x),mix(h31(i+vec3(0,1,0)),h31(i+vec3(1,1,0)),f.x),f.y),mix(mix(h31(i+vec3(0,0,1)),h31(i+vec3(1,0,1)),f.x),mix(h31(i+vec3(0,1,1)),h31(i+vec3(1,1,1)),f.x),f.y),f.z);}
float fbm(vec2 p){float a=.5,r=0.;for(int i=0;i<4;i++){r+=a*vnoise(p);p=p*2.03+17.;a*=.5;}return r;}
`;
/** World wind for vertex shaders: matches env.windAt() on the CPU. Needs ctx.uniforms uTime,uWind,uGust. Returns xz push in m/s-ish. */
export const WIND = /* glsl */`
uniform float uTime; uniform vec2 uWind; uniform float uGust;
vec2 windAt(vec2 p){ float l=length(uWind)+1e-4; vec2 d=uWind/l; float ph=dot(p,d)*.09-uTime*.65;
  float g=.55+.45*sin(ph*6.2831)*.6+.4*sin(ph*2.7+p.x*.05+1.7)*.6; return uWind*(g+uGust*max(0.,sin(ph*1.9+.6))); }
`;
/** Stack a patch on a material. fn(shader) edits shader like onBeforeCompile. key must be unique per variant. */
export function patch(mat, key, uniforms, fn) {
  const prev = mat.onBeforeCompile, pk = mat.customProgramCacheKey; const k0 = mat.userData.patchKey || ''; mat.userData.patchKey = k0 + '|' + key;
  mat.onBeforeCompile = (s, r) => { prev?.call(mat, s, r); Object.assign(s.uniforms, uniforms); fn(s, r); };
  mat.customProgramCacheKey = () => mat.userData.patchKey; mat.needsUpdate = true; return mat;
}
const WX_VERT = `#include <project_vertex>
      { vec4 wxp=vec4(transformed,1.);
      #ifdef USE_BATCHING
        wxp=batchingMatrix*wxp;
      #endif
      #ifdef USE_INSTANCING
        wxp=instanceMatrix*wxp;
      #endif
      vWxPos=(modelMatrix*wxp).xyz; }`;
const sunFns = '#include <shadowmap_pars_fragment>\n' + SUNMAPS;
/** Only the extra sun shadows, for a material that is not weatherized (Coral's coat). */
export const sunlit = (mat) => patch(mat, 'sun', sunUniforms, (s) => { s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWxPos;').replace('#include <project_vertex>', WX_VERT); s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vWxPos;').replace('#include <shadowmap_pars_fragment>', sunFns); });
/** Give any MeshStandard/Physical material rain wetness, snow and cloud shadow. Call ctx.weatherize(mat,{snow:1,wet:1}). */
export function weatherize(mat, U, { snow = 1, wet = 1 } = {}) {
  return patch(mat, `wx${snow},${wet}`, { uWet: U.uWet, uSnow: U.uSnow, uCloudShadow: U.uCloudShadow, uCloudOfs: U.uCloudOfs, uTraced: U.uTraced, ...sunUniforms }, (s) => {
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWxPos;').replace('#include <project_vertex>', WX_VERT);
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\n${NOISE}\nvarying vec3 vWxPos; uniform float uWet,uSnow,uCloudShadow,uTraced; uniform vec2 uCloudOfs; float wxSnow;`)
      .replace('#include <shadowmap_pars_fragment>', sunFns)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
      { vec3 wn=inverseTransformDirection(normal,viewMatrix); float up=smoothstep(.35,.8,wn.y+ .25*(vnoise(vWxPos.xz*2.3)-.5));
        wxSnow=clamp(uSnow*up*float(${snow.toFixed(2)}),0.,1.)*step(.15,vWxPos.y);
        float w=uWet*float(${wet.toFixed(2)}); diffuseColor.rgb*=mix(1.,.62,w*.8*(1.-metalness)); roughnessFactor=mix(roughnessFactor,.16,w*(.35+.5*up));
        diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.86,.9,.97),wxSnow); roughnessFactor=mix(roughnessFactor,.75,wxSnow); }`.replace(/metalness/g, 'metalnessFactor'))
      .replace('#include <lights_fragment_begin>', `#include <lights_fragment_begin>
      { float cs=smoothstep(.35,.75,fbm(vWxPos.xz*.012-uCloudOfs)); reflectedLight.directDiffuse*=1.-uCloudShadow*cs*.75; reflectedLight.directSpecular*=1.-uCloudShadow*cs*.75; }`)
      .replace('vec3 totalDiffuse', 'reflectedLight.indirectDiffuse*=.55+.45*sunNear; vec3 totalDiffuse') // the blades that hide the sun also hide a good part of the sky
      // with traced light on, the baked sky visibility and the made-up bounce of the ground and rock shaders step aside (they would count twice). The same goes for the painted canopy shade in the distance once the island has its own shadow map
      .replace('gCan*.48', '(1.-uSunK.z)*gCan*.48').replace('sk=gSky*gAO', 'sk=mix(gSky,1.,uTraced)*gAO').replaceAll('diffuseColor.rgb*uSunC*max(uSunR.y,0.)', '(1.-uTraced)*diffuseColor.rgb*uSunC*max(uSunR.y,0.)');
  });
}
/** Distance + height haze with sun glow. The pipeline applies it to all layer-0 pixels; water, glass and FX shaders must call it themselves.
 *  Needs uniforms uFogColor,uFogDensity,uSunDir,uSunColor (ctx.uniforms). */
export const HAZE = /* glsl */`
uniform vec3 uFogColor,uSunDir,uSunColor; uniform float uFogDensity;
vec3 haze(vec3 c, vec3 wp, vec3 cam){ vec3 d=wp-cam; float l=length(d); vec3 r=d/max(l,1e-3); float k=.045; float hy=max(cam.y,0.); float f=uFogDensity*exp(-k*hy)*(abs(r.y)>1e-3?(1.-exp(-k*l*r.y))/(k*r.y):l); f=1.-exp(-max(f,0.)); float s=pow(max(dot(r,uSunDir),0.),8.); return mix(c,uFogColor+uSunColor*s*.35,clamp(f,0.,1.)); }
`;
