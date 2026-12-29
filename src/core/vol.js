// Ray-marched light, fog and mist at quarter resolution. Works on top of haze() from shaderlib: haze stays the distance fog everywhere,
// this pass adds (1) sunlight scattered along the view ray where the shadow map says the air is lit, (2) ground mist with its own density,
// and (3) takes back the part of haze's sun glow that shaded air should not have. Output: r sun, g sky, b how much gets through, a depth.
import * as THREE from 'three';
import { SHADOW_AT } from './rt.js';
import { PLACES } from '../world/layout.js';

export class Volumetrics {
  constructor(ctx, pipe) {
    this.ctx = ctx; this.pipe = pipe; this.level = 0; this.frame = 0; const P = pipe.uniforms, U = ctx.uniforms, T = ctx.terrainMaps, L = PLACES;
    this.u = { tDepth: P.tDepth, uProj: P.uProj, uInvView: P.uInvView, uRes: P.uRes, tNoise3: { value: ctx.weather.sky.noise }, uFogDensity: U.uFogDensity, uSunDir: U.uSunDir, uVol: U.uVol, uVolOfs: U.uVolOfs, uShaft: U.uShaft, tSh: { value: null }, uShM: { value: new THREE.Matrix4() }, uShOn: { value: 0 }, ...T.uniforms, uFr: { value: 0 }, tHist: { value: null }, uPV: { value: new THREE.Matrix4() }, uPP: { value: new THREE.Matrix4() }, uHas: { value: 0 }, uHollow: { value: [L.pond, L.grove, L.jungle, L.crystals].map((p) => new THREE.Vector3(p.x, p.z, p.r * 1.5)) } };
    this.vol1 = { tV1: { value: null }, uV1: { value: new THREE.Vector3() } };
    this.mat = new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, depthTest: false, depthWrite: false, toneMapped: false, defines: { STEPS: 10 }, uniforms: { ...this.u, ...this.vol1 }, vertexShader: 'out vec2 vUv; void main(){ vUv=uv; gl_Position=vec4(position.xy,0.,1.); }', fragmentShader: /* glsl */`
      precision highp float; precision highp sampler2D; precision highp sampler3D; in vec2 vUv; layout(location=0) out vec4 o0; ${SHADOW_AT} ${T.glsl}
      uniform sampler2D tDepth,tHist; uniform sampler3D tNoise3; uniform mat4 uProj,uInvView,uPV,uPP; uniform vec2 uRes; uniform vec3 uSunDir,uVolOfs,uHollow[4]; uniform vec4 uVol; uniform float uFogDensity,uShaft,uFr,uHas;
      #ifdef TRACED
        uniform sampler3D tV1; uniform vec3 uV1;
      #endif
      float lin(float d){ return uProj[3][2]/(d*2.-1.+uProj[2][2]); }
      float hg(float c,float g){ return .0796*(1.-g*g)/pow(1.+g*g-2.*g*c,1.5); }
      /** mist on top of the haze, per metre */
      float mist(vec3 p){ float h=max(p.y-max(terrainH(p.xz),dot(p.xz-vec2(30.,12.),p.xz-vec2(30.,12.))<250.?3.1:0.),0.); vec3 q=p*vec3(.021,.05,.021)+uVolOfs; float n=textureLod(tNoise3,q,0.).a, k=textureLod(tNoise3,q*3.1+.3,0.).r; float v=0.; for(int i=0;i<4;i++) v=max(v,smoothstep(1.,.35,length(p.xz-uHollow[i].xy)/uHollow[i].z));
        float f=smoothstep(.36,.66,n*.72+k*.28); return (uVol.x+uVol.z*v)*exp(-h/uVol.y)*(.12+1.75*f)+uVol.w*(.55+.9*f); }
      float lit(vec3 p){ float v=shadowAt(p); if(v>=0.) return v; v=1.;
      #ifdef TRACED
        for(int i=0;i<3;i++){ vec3 q=(p+uSunDir*(i==0?1.5:i==1?5.:13.)-uV1)/vec3(128.,48.,128.); vec3 a=abs(q-.5); if(max(a.x,max(a.y,a.z))>.49) break; vec4 c=textureLod(tV1,q.xzy,0.); v*=smoothstep(.22,.32,c.r)*exp(-c.g*3.); }
      #endif
        return v; }
      void main(){ float d=textureLod(tDepth,(floor(vUv*uRes)+.5)/uRes,0.).x, z=min(lin(d),300.); vec2 n=vUv*2.-1.; vec3 v=vec3((n.x+uProj[2][0])/uProj[0][0],(n.y+uProj[2][1])/uProj[1][1],-1.); float vl=length(v); vec3 D=mat3(uInvView)*v/vl, C=uInvView[3].xyz; float l=min(z*vl,82.);
        float j=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715)))+uFr*.61803); float c=dot(D,uSunDir), ph=(hg(c,.74)*.62+hg(c,-.18)*.38)*3.1416, glow=.30*pow(max(c,0.),8.);
        float T=1.,S=0.,A=0.,t0=0.; for(int i=0;i<STEPS;i++){ float e=float(i+1)/float(STEPS), t1=l*e*sqrt(e), dt=t1-t0; vec3 p=C+D*(t0+dt*j); t0=t1; float b=uFogDensity*exp(-.045*max(p.y,0.)), m=mist(p), V=lit(p); float a=1.-exp(-m*dt); S+=T*((b*uShaft*dt+a)*ph*V-b*dt*glow*(1.-V)); A+=T*a; T*=1.-a; }
        vec4 o=vec4(S,A,T,z); if(uHas>.5){ vec3 p=C+D*min(l,22.); vec4 q=uPV*vec4(p,1.), h=uPP*q; vec2 u=h.xy/h.w*.5+.5; if(all(greaterThan(u,vec2(0.)))&&all(lessThan(u,vec2(1.)))){ vec4 H=textureLod(tHist,u,0.); float k=abs(min(H.a,60.)-min(z,60.))/min(z,60.); o.rgb=mix(H.rgb,o.rgb,k>.25?.6:.10); } }
        if(!(abs(o.r)+o.g+o.b<1e3)) o=vec4(0.,0.,1.,z); o0=o; }` });
    this.out = { tVol: { value: null }, uVolPx: { value: new THREE.Vector2() } };
  }
  setLevel(l) { if (l === this.level) return; this.level = l; this.mat.defines.STEPS = l > 1 ? 16 : 10; this.mat.needsUpdate = true; this.u.uHas.value = 0; }
  resize(w, h) { const k = this.level > 1 ? 3 : 4; w = Math.max(2, Math.round(w / k)); h = Math.max(2, Math.round(h / k)); if (this.w === w && this.h === h) return; this.free(); this.w = w; this.h = h; this.rt = [0, 1].map(() => new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false, generateMipmaps: false })); this.out.uVolPx.value.set(w, h); this.u.uHas.value = 0; }
  free() { this.rt?.forEach((t) => t.dispose()); this.rt = null; this.w = 0; }
  render(rt) {
    const u = this.u, cam = this.ctx.camera, sun = this.ctx.weather.sun, a = ++this.frame & 1; u.tSh.value = sun.shadow.map?.texture ?? null; u.uShOn.value = u.tSh.value ? 1 : 0; u.uShM.value.copy(sun.shadow.matrix); u.uFr.value = this.frame % 1024;
    { const e = cam.matrixWorld.elements, l = (this._last ||= [0, 0, 0]); if (Math.hypot(e[12] - l[0], e[13] - l[1], e[14] - l[2]) > 4) u.uHas.value = 0; l[0] = e[12]; l[1] = e[13]; l[2] = e[14]; }
    const tr = !!rt; if (tr !== !!this.mat.defines.TRACED) { if (tr) this.mat.defines.TRACED = 1; else delete this.mat.defines.TRACED; this.mat.needsUpdate = true; } if (tr) { this.vol1.tV1.value = rt.uniforms.tV1.value; this.vol1.uV1.value.copy(rt.uniforms.uV1.value); }
    u.tHist.value = this.rt[1 - a].texture; this.pipe._pass(this.mat, this.rt[a]); this.out.tVol.value = this.rt[a].texture; u.uPV.value.copy(cam.matrixWorldInverse); u.uPP.value.copy(cam.projectionMatrix); u.uHas.value = 1;
  }
}
