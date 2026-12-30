// The light itself. In a lab a 450 nm beam is seen only through what floats in the air: a hair-thin, almost white core with a deep blue haze round it, alive with
// motes that flash as they drift through, brighter when it comes toward you (small particles scatter forward) and thicker where its own smoke rises.
import * as THREE from 'three';
import { HAZE, NOISE } from '../core/shaderlib.js';

export function createBeam(ctx) {
  const U = ctx.uniforms, uni = { uA: { value: new THREE.Vector3() }, uB: { value: new THREE.Vector3() }, uI: { value: 0 }, uSmoke: { value: 0 }, uPx: { value: 0.002 }, uTime: U.uTime, uWind: U.uWind, uDay: { value: 1 }, uFogColor: U.uFogColor, uFogDensity: U.uFogDensity, uSunDir: U.uSunDir, uSunColor: U.uSunColor };
  const g = new THREE.BufferGeometry(), P = [], I = [], n = 24; for (let i = 0; i <= n; i++) { const t = (i / n) ** 2; P.push(-1, t, 0, 1, t, 0); if (i < n) { const k = i * 2; I.push(k, k + 1, k + 3, k, k + 3, k + 2); } } g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setIndex(I);
  const mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({ uniforms: uni, transparent: true, depthWrite: false, depthTest: true, side: THREE.DoubleSide, toneMapped: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    vertexShader: `precision highp float; uniform vec3 uA,uB; uniform float uPx; varying vec3 vP; varying float vD,vS,vW,vL; void main(){ vec3 d=uB-uA; float L=length(d); d/=max(L,1e-4); vec3 p=mix(uA,uB,position.y), v=cameraPosition-p; float z=length(v); vec3 s=normalize(cross(d,v)+vec3(1e-6)); float w=.055+z*uPx*7.; vP=p+s*position.x*w; vD=position.x*w; vS=position.y*L; vL=L; vW=z*uPx; gl_Position=projectionMatrix*viewMatrix*vec4(vP,1.); }`,
    fragmentShader: `precision highp float; ${NOISE} uniform vec3 uA,uB; uniform float uI,uSmoke,uTime,uDay,uFogDensity; uniform vec2 uWind; varying vec3 vP; varying float vD,vS,vW,vL;
      float h1(float x){ return fract(sin(x*127.1)*43758.5453); }
      void main(){ vec3 d=normalize(uB-uA), v=normalize(cameraPosition-vP); float mu=dot(d,v), G=.62, ph=(1.-G*G)/pow(1.+G*G-2.*G*mu,1.5); ph=.45+.55*min(ph,5.);
        float r0=.0030, w=max(r0,vW*.62), a=abs(vD); float core=exp(-a*a/(w*w))*min(1.,r0/w*1.25+.12), halo=.055/(1.+pow(a/(.0065+vW*.9),2.))*smoothstep(1.,.4,a/(.055+vW*7.));
        vec3 q=vP*9.-vec3(uWind.x,-.35,uWind.y)*uTime*.5; float haze1=vnoise(q.xz*1.7+q.y)*.6+vnoise(q.xy*4.1+q.z*2.)*.4, dust=.55+.9*haze1;
        float sm=uSmoke*smoothstep(1.6,.0,vL-vS); vec3 k=vP*13.+vec3(0.,-uTime*2.6,uTime*.7); float curl=vnoise(k.xy+k.z*.7)*.55+vnoise(k.zy*2.3-k.x)*.45; dust+=sm*4.5*smoothstep(.38,.85,curl);
        float c=floor(vS*150.), f=h1(c+floor(uTime*11.+h1(c)*7.)*13.7), glint=step(.978,f)*exp(-pow((fract(vS*150.)-.5)*2.6,2.)); glint+=.7*step(.965,h1(floor(vS*46.)+floor(uTime*4.+h1(floor(vS*46.))*5.)*3.1))*exp(-pow((fract(vS*46.)-.5)*5.,2.));
        float shimmer=.93+.07*sin(uTime*91.)*sin(uTime*37.); vec3 col=vec3(.16,.36,2.6)*core*7.*(.55+.45*dust)+vec3(.55,.8,1.5)*core*core*3.2+vec3(.008,.05,1.)*halo*17.*dust+vec3(.35,.65,2.6)*glint*(core*9.+halo*10.);
        col*=uI*ph*shimmer*mix(1.,.8,uDay)*exp(-uFogDensity*length(vP-cameraPosition)*.6)*smoothstep(0.,.012,vS); gl_FragColor=vec4(col,0.); }` }));
  void HAZE; mesh.frustumCulled = false; mesh.layers.set(ctx.LAYER.FX); mesh.renderOrder = 20; mesh.visible = false; mesh.name = 'laser beam'; ctx.scene.add(mesh);
  return { mesh, uni, set(a, b, i, smoke) { mesh.visible = i > 0.001; uni.uA.value.copy(a); uni.uB.value.copy(b); uni.uI.value = i; uni.uSmoke.value = smoke; const c = ctx.camera; uni.uPx.value = (2 * Math.tan((c.fov * Math.PI) / 360)) / Math.max(300, ctx.renderer.domElement.height || 720); uni.uDay.value = 1 - (ctx.env.night || 0); } };
}
