// Shared GLSL + a safe way to stack several onBeforeCompile patches on one built-in material.
import * as THREE from 'three';
import { sunUniforms } from './sunmaps.js';
// Every opaque standard material also writes, into the unused alpha of the HDR target, how much of its light is direct sun (0..61) and how
// glossy it is (0..30, roughness .5 -> 0; 31 = grass and leaves: double-sided without clearcoat, and dry fur: many small things in all directions, whose shape cannot be read from the depth). core/rt.js reads it as `unpackA`: traced shadows darken only the sun part, traced sky light only the rest,
// and anything smoother than roughness .48 gets traced reflections. Nothing to do in your material: set the roughness and it works.
// Light is never negative. At the edge of a triangle, with edge smoothing on, colours and normals can be read from just outside it and come out below zero.
THREE.ShaderChunk.opaque_fragment = THREE.ShaderChunk.opaque_fragment.replace('vec4( outgoingLight,', 'vec4( max( outgoingLight, vec3( 0. ) ),');
THREE.ShaderChunk.opaque_fragment += `
#if defined( STANDARD ) && defined( OPAQUE )
{ vec3 rtD = reflectedLight.directDiffuse + reflectedLight.directSpecular;
  #ifdef USE_CLEARCOAT
    rtD += clearcoatSpecularDirect * material.clearcoat;
  #endif
  const vec3 rtW = vec3( .3, .59, .11 ); float rtS = clamp( dot( rtD, rtW ) / max( dot( outgoingLight, rtW ), 1e-5 ), 0., 1. );

  #ifdef FUR_NEAR
    float rtG = floor( clamp( 1. - 2. * roughnessFactor, 0., 1. ) * 30. + .5 ); if( rtG < 1. ) rtG = 31.;
  #elif defined( DOUBLE_SIDED ) && ! defined( USE_CLEARCOAT )
    float rtG = 31.;
  #else
    float rtG = floor( clamp( 1. - 2. * roughnessFactor, 0., 1. ) * 30. + .5 );
  #endif
  gl_FragColor.a = 2. + floor( rtS * 61. + .5 ) + 64. * rtG; }
#endif
`;
// A lamp that does not reach a pixel costs nothing there.
THREE.ShaderChunk.lights_fragment_begin = THREE.ShaderChunk.lights_fragment_begin.replace('RE_Direct( directLight,', 'if ( directLight.visible ) RE_Direct( directLight,');
// The sun's main shadow map is a depth texture that the GPU itself compares (sunmaps.js, compareShadow): four reads give the same soft 3x3 edge that three.js takes sixteen packed ones for.
THREE.ShaderChunk.shadowmap_pars_fragment = THREE.ShaderChunk.shadowmap_pars_fragment.replace('uniform sampler2D directionalShadowMap[', 'uniform highp sampler2DShadow directionalShadowMap[').replace('float getShadow( sampler2D shadowMap', `float getShadow( highp sampler2DShadow m, vec2 size, float intensity, float bias, float radius, vec4 c ) {
    if( max( abs( c.x - .5 ), abs( c.y - .5 ) ) > .5 || c.z > 1. ) return 1.; vec2 uv = c.xy * size, b = floor( uv + .5 ), s = uv + .5 - b; b -= .5;
    vec2 w0 = 3. - 2. * s, w1 = 1. + 2. * s, a0 = ( b + ( 2. - s ) / w0 - 1. ) / size, a1 = ( b + s / w1 + 1. ) / size; float z = c.z + bias;
    return mix( 1., ( w0.x * w0.y * texture( m, vec3( a0, z ) ) + w1.x * w0.y * texture( m, vec3( a1.x, a0.y, z ) ) + w0.x * w1.y * texture( m, vec3( a0.x, a1.y, z ) ) + w1.x * w1.y * texture( m, vec3( a1, z ) ) ) / 16., intensity ); }
  float getShadow( sampler2D shadowMap`);
// Bending a body by its bones: the bones are blended while they are read, four numbers a row, and a bone with no say is not read at all. (three.js holds four whole matrices at once, more than a phone GPU keeps at hand.)
THREE.ShaderChunk.skinbase_vertex = `#ifdef USE_SKINNING
  mat4 skinMatrix; { int bw = textureSize( boneTexture, 0 ).x; vec4 r0 = vec4( 0. ), r1 = r0, r2 = r0, r3 = r0; ivec4 bi = ivec4( skinIndex + .5 ) * 4;
    #define BONE( k ) if( skinWeight[ k ] > 0. ) { ivec2 q = ivec2( bi[ k ] % bw, bi[ k ] / bw ); float w = skinWeight[ k ]; r0.xyz += w * texelFetch( boneTexture, q, 0 ).xyz; r1.xyz += w * texelFetch( boneTexture, q + ivec2( 1, 0 ), 0 ).xyz; r2.xyz += w * texelFetch( boneTexture, q + ivec2( 2, 0 ), 0 ).xyz; r3 += w * texelFetch( boneTexture, q + ivec2( 3, 0 ), 0 ); }
    BONE( 0 ) BONE( 1 ) BONE( 2 ) BONE( 3 )
    skinMatrix = bindMatrixInverse * mat4( r0, r1, r2, r3 ) * bindMatrix; }
#endif`;
THREE.ShaderChunk.skinnormal_vertex = `#ifdef USE_SKINNING
  objectNormal = mat3( skinMatrix ) * objectNormal;
  #ifdef USE_TANGENT
    objectTangent = mat3( skinMatrix ) * objectTangent;
  #endif
#endif`;
THREE.ShaderChunk.skinning_vertex = `#ifdef USE_SKINNING
  transformed = ( skinMatrix * vec4( transformed, 1. ) ).xyz;
#endif`;
// The sky's light: the direction is turned into a place on the map once, not once for each of the two blur levels.
{ const C = THREE.ShaderChunk.cube_uv_reflection_fragment, a = C.indexOf('vec4 textureCubeUV('); THREE.ShaderChunk.cube_uv_reflection_fragment = C.slice(0, a) + `vec3 cubeAt( sampler2D m, vec2 uv, float face, float mip ) { float k = max( 4. - mip, 0. ), F = exp2( max( mip, 4. ) ), up = step( 2.5, face ); uv = uv * ( F - 2. ) + 1.; uv += vec2( ( face - 3. * up ) * F + k * 48., up * F + 4. * ( exp2( CUBEUV_MAX_MIP ) - F ) ); return texture2DGradEXT( m, uv * vec2( CUBEUV_TEXEL_WIDTH, CUBEUV_TEXEL_HEIGHT ), vec2( 0. ), vec2( 0. ) ).rgb; }
  vec4 textureCubeUV( sampler2D m, vec3 d, float roughness ) {
    float mip = clamp( roughnessToMip( roughness ), - 2., CUBEUV_MAX_MIP ), f = fract( mip ), i = floor( mip ), face; vec3 a = abs( d ); vec2 uv;
    if( a.x > a.z && a.x > a.y ) { bool p = d.x > 0.; face = p ? 0. : 3.; uv = vec2( p ? d.z : - d.z, d.y ) / a.x; } else if( a.z > a.x && a.z > a.y ) { bool p = d.z > 0.; face = p ? 2. : 5.; uv = vec2( p ? - d.x : d.x, d.y ) / a.z; } else { bool p = d.y > 0.; face = p ? 1. : 4.; uv = vec2( - d.x, p ? - d.z : d.z ) / a.y; }
    uv = uv * .5 + .5; vec3 c = cubeAt( m, uv, face, i ); if( f > 0. ) c = mix( c, cubeAt( m, uv, face, i + 1. ), f ); return vec4( c, 1. ); }
#endif`; }
// The sun's light also passes the two extra shadow maps of core/sunmaps.js, in every material that went through weatherize() or sunlit().
THREE.ShaderChunk.lights_fragment_begin = THREE.ShaderChunk.lights_fragment_begin.replace('getDirectionalLightInfo( directionalLight, directLight );', `getDirectionalLightInfo( directionalLight, directLight );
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
/** The same noise out of a small texture, one read for each vnoise and one for the drifting cloud shade: weatherize() gives it to every material it touches (tNz). r = the random grid, g = four octaves, repeating every 8 units. */
const NZ = { value: null }, noiseTex = () => { if (NZ.value) return NZ; const N = 256, d = new Uint8Array(N * N * 2), fr = (v) => v - Math.floor(v), h = (x, y) => { let a = fr(x * 0.1031), b = fr(y * 0.1031), c = a; const k = a * (b + 33.33) + b * (c + 33.33) + c * (a + 33.33); a += k; b += k; c += k; return fr((a + b) * c); };
  const vn = (x, y, m, o) => { const i = Math.floor(x), j = Math.floor(y), u = x - i, v = y - j, s = u * u * (3 - 2 * u), t = v * v * (3 - 2 * v), g = (a, b) => h(((i + a) % m) + o, ((j + b) % m) + o); return (g(0, 0) * (1 - s) + g(1, 0) * s) * (1 - t) + (g(0, 1) * (1 - s) + g(1, 1) * s) * t; };
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { let r = 0; for (let k = 0, a = 0.5; k < 4; k++, a /= 2) r += a * vn((x / 32) * 2 ** k, (y / 32) * 2 ** k, 8 * 2 ** k, 17 + k * 90); d[(y * N + x) * 2] = h(x, y) * 255; d[(y * N + x) * 2 + 1] = r * 255; }
  const t = new THREE.DataTexture(d, N, N, THREE.RGFormat, THREE.UnsignedByteType); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.minFilter = t.magFilter = THREE.LinearFilter; t.needsUpdate = true; NZ.value = t; return NZ; };
const NOISE_T = NOISE.replace(/float vnoise\(vec2 p\)\{.*\n/, 'uniform sampler2D tNz; float vnoise(vec2 p){vec2 i=floor(p),f=p-i;return texture2D(tNz,(i+f*f*(3.-2.*f)+.5)*.00390625).r;}\n');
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
  return patch(mat, `wx${snow},${wet}`, { uWet: U.uWet, uSnow: U.uSnow, uCloudShadow: U.uCloudShadow, uCloudOfs: U.uCloudOfs, uTraced: U.uTraced, tNz: noiseTex(), ...sunUniforms }, (s) => {
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWxPos;').replace('#include <project_vertex>', WX_VERT);
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\n${NOISE_T}\nvarying vec3 vWxPos; uniform float uWet,uSnow,uCloudShadow,uTraced; uniform vec2 uCloudOfs; float wxSnow;`)
      .replace('#include <shadowmap_pars_fragment>', sunFns)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
      { vec3 wn=inverseTransformDirection(normal,viewMatrix); float up=smoothstep(.35,.8,wn.y+ .25*(vnoise(vWxPos.xz*2.3)-.5));
        wxSnow=clamp(uSnow*up*float(${snow.toFixed(2)}),0.,1.)*step(.15,vWxPos.y);
        float w=uWet*float(${wet.toFixed(2)}); diffuseColor.rgb*=mix(1.,.62,w*.8*(1.-metalness)); roughnessFactor=mix(roughnessFactor,.16,w*(.35+.5*up));
        diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.86,.9,.97),wxSnow); roughnessFactor=mix(roughnessFactor,.75,wxSnow); }`.replace(/metalness/g, 'metalnessFactor'))
      .replace('#include <lights_fragment_begin>', `#include <lights_fragment_begin>
      { float cs=smoothstep(.35,.75,texture2D(tNz,(vWxPos.xz*.012-uCloudOfs)*.125).g); reflectedLight.directDiffuse*=1.-uCloudShadow*cs*.75; reflectedLight.directSpecular*=1.-uCloudShadow*cs*.75; }`)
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
