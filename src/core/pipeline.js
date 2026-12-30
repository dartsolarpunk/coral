// Frame pipeline (WebGL2):
//  1. layer 0: opaque + alpha-tested world into an HDR target with depth
//  2. screen-space ambient occlusion (high tier), then copy colour+depth into the final target
//  3. layer 1: water and glass. Their shaders may read tScene (what is behind) and tDepth to refract and ray-march reflections
//  4. layer 2: soft particles, mist, light shafts, fireflies (blended)
//  5. post: bloom, sun shafts marched in screen space, colour grade, ACES tone map, FXAA
import * as THREE from 'three';
import { clamp, damp } from './util.js';
import { HAZE } from './shaderlib.js';

export const LAYER = { OPAQUE: 0, WATER: 1, FX: 2 };
const VS = 'varying vec2 vUv; void main(){ vUv=uv; gl_Position=vec4(position.xy,0.,1.); }';

export class Pipeline {
  constructor(ctx) {
    this.ctx = ctx; const r = ctx.renderer; r.autoClear = false; r.info.autoReset = false; this.scale = 1; this.fps = 60; this._t = 0; this.exposure = 1; this.grade = { tint: new THREE.Vector3(1, 1, 1), sat: 1.08, contrast: 1.05, vignette: 0.22, underwater: 0, flash: 0, heat: 0 };
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2)); this.quad.frustumCulled = false; this.qs = new THREE.Scene(); this.qs.add(this.quad); this.qc = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    /** Shared by every water/glass/particle shader. Spread into your material's uniforms: {...ctx.pipeline.uniforms} (same objects, never clone). */
    this.uniforms = { tScene: { value: null }, tDepth: { value: null }, uRes: { value: new THREE.Vector2() }, uNear: { value: 0.1 }, uFar: { value: 1000 }, uProj: { value: new THREE.Matrix4() }, uInvProj: { value: new THREE.Matrix4() }, uView: { value: new THREE.Matrix4() }, uInvView: { value: new THREE.Matrix4() } };
    const m = (fs, u, extra = {}) => new THREE.ShaderMaterial({ vertexShader: VS, fragmentShader: fs, uniforms: u, depthTest: false, depthWrite: false, toneMapped: false, ...extra });
    this.mAO = m(`varying vec2 vUv; uniform sampler2D tDepth; uniform mat4 uProj,uInvProj; uniform vec2 uRes;
      vec3 P(vec2 u){ vec4 q=uInvProj*vec4(vec3(u,texture2D(tDepth,u).x)*2.-1.,1.); return q.xyz/q.w; }
      void main(){ vec3 p=P(vUv); if(p.z<-70.){ gl_FragColor=vec4(1.); return; } vec3 n=normalize(cross(dFdx(p),dFdy(p))); float a=fract(52.9829*fract(dot(gl_FragCoord.xy,vec2(.06711,.00584))))*6.283; float o=0.;
      float R=clamp(.55*uProj[1][1]/-p.z,.004,.12); for(int i=0;i<10;i++){ float k=(float(i)+.5)/10.; float t=a+float(i)*2.4; vec2 d=vec2(cos(t),sin(t))*R*k*vec2(uRes.y/uRes.x,1.); vec3 v=P(vUv+d)-p; float l=length(v)+1e-3; o+=max(0.,dot(n,v/l)-.12)*smoothstep(1.1,.2,l); }
      gl_FragColor=vec4(vec3(clamp(1.-o*.22,0.,1.)),1.); }`, { tDepth: this.uniforms.tDepth, uProj: this.uniforms.uProj, uInvProj: this.uniforms.uInvProj, uRes: this.uniforms.uRes });
    this.mCopy = m(`${HAZE} varying vec2 vUv; uniform sampler2D tScene,tDepth,tAO; uniform mat4 uInvProj,uInvView; uniform float uAO; uniform vec2 uAORes; void main(){ vec4 c=texture2D(tScene,vUv); float ao=1.; if(uAO>.5){ ao=0.; for(int x=-1;x<=1;x++)for(int y=-1;y<=1;y++) ao+=texture2D(tAO,vUv+vec2(x,y)/uAORes).x; ao/=9.; } float z=texture2D(tDepth,vUv).x; vec3 o=min(c.rgb*ao,vec3(60.)); if(z<.999999){ vec4 q=uInvProj*vec4(vec3(vUv,z)*2.-1.,1.); vec3 wp=(uInvView*vec4(q.xyz/q.w,1.)).xyz; o=haze(o,wp,uInvView[3].xyz); } gl_FragColor=vec4(o,1.); gl_FragDepth=z; }`,
      { uInvProj: this.uniforms.uInvProj, uInvView: this.uniforms.uInvView, uFogColor: ctx.uniforms.uFogColor, uFogDensity: ctx.uniforms.uFogDensity, uSunDir: ctx.uniforms.uSunDir, uSunColor: ctx.uniforms.uSunColor, tScene: this.uniforms.tScene, tDepth: this.uniforms.tDepth, tAO: { value: null }, uAO: { value: 0 }, uAORes: { value: new THREE.Vector2(1, 1) } }, { depthTest: true, depthWrite: true, depthFunc: THREE.AlwaysDepth });
    this.mBright = m(`varying vec2 vUv; uniform sampler2D t; uniform vec2 px; void main(){ vec3 c=vec3(0.); for(int x=0;x<2;x++)for(int y=0;y<2;y++) c+=min(texture2D(t,vUv+(vec2(x,y)-.5)*px).rgb,vec3(12.)); c*=.25; float l=max(c.r,max(c.g,c.b)); gl_FragColor=vec4(c*smoothstep(.9,2.2,l),1.); }`, { t: { value: null }, px: { value: new THREE.Vector2() } });
    this.mDown = m(`varying vec2 vUv; uniform sampler2D t; uniform vec2 px; void main(){ vec3 c=texture2D(t,vUv).rgb*4.; c+=texture2D(t,vUv+px).rgb+texture2D(t,vUv-px).rgb+texture2D(t,vUv+vec2(px.x,-px.y)).rgb+texture2D(t,vUv+vec2(-px.x,px.y)).rgb; gl_FragColor=vec4(c/8.,1.); }`, { t: { value: null }, px: { value: new THREE.Vector2() } });
    this.mUp = m(`varying vec2 vUv; uniform sampler2D t; uniform vec2 px; void main(){ vec3 c=vec3(0.); c+=texture2D(t,vUv+vec2(-px.x*2.,0)).rgb+texture2D(t,vUv+vec2(px.x*2.,0)).rgb+texture2D(t,vUv+vec2(0,px.y*2.)).rgb+texture2D(t,vUv+vec2(0,-px.y*2.)).rgb; c+=2.*(texture2D(t,vUv+px).rgb+texture2D(t,vUv-px).rgb+texture2D(t,vUv+vec2(px.x,-px.y)).rgb+texture2D(t,vUv+vec2(-px.x,px.y)).rgb); gl_FragColor=vec4(c/12.,1.); }`, { t: { value: null }, px: { value: new THREE.Vector2() } }, { blending: THREE.AdditiveBlending, transparent: true });
    this.mRays = m(`varying vec2 vUv; uniform sampler2D tDepth,t; uniform vec3 uSun; void main(){ vec2 d=(uSun.xy-vUv)/20.*.85; vec2 u=vUv+d*fract(52.98*fract(dot(gl_FragCoord.xy,vec2(.067,.0058)))); float s=0.,w=1.; for(int i=0;i<20;i++){ if(u.x>0.&&u.x<1.&&u.y>0.&&u.y<1.) s+=step(.99999,texture2D(tDepth,u).x)*w*smoothstep(.75,0.,distance(u,uSun.xy)); u+=d; w*=.95; } gl_FragColor=vec4(vec3(s/14.*uSun.z),1.); }`, { tDepth: this.uniforms.tDepth, t: { value: null }, uSun: { value: new THREE.Vector3() } });
    this.mOut = m(`varying vec2 vUv; uniform sampler2D t,tBloom,tRays,tDepth; uniform vec2 px; uniform float uHeat,uExp,uSat,uCon,uVig,uUnder,uFlash,uTime,uRays; uniform vec3 uTint,uSunCol;
      vec3 aces(vec3 v){ v=mat3(.59719,.076,.0284,.35458,.90834,.13383,.04823,.01566,.83777)*v; vec3 a=v*(v+.0245786)-.000090537,b=v*(.983729*v+.432951)+.238081; return clamp(mat3(1.60475,-.10208,-.00327,-.53108,1.10813,-.07276,-.07367,-.00605,1.07602)*(a/b),0.,1.); }
      vec3 tap(vec2 u){ return texture2D(t,u).rgb; } float L(vec3 c){ c=c/(1.+c); return dot(c,vec3(.3,.59,.11)); }
      void main(){ vec2 u=vUv; if(uUnder>0.) u+=vec2(sin(u.y*22.+uTime*2.1),cos(u.x*19.+uTime*1.7))*.0022*uUnder;
        if(uHeat>.01){ float far=smoothstep(.9965,.9995,texture2D(tDepth,u+vec2(0.,px.y*3.)).x)*smoothstep(.62,.45,u.y); u+=vec2(sin(u.y*190.+uTime*7.+sin(u.x*37.)*2.),.6*cos(u.y*140.-uTime*9.+u.x*23.))*.0011*far*uHeat; } // hot air over the ground
        vec3 c=tap(u); // compact FXAA
        float a=L(tap(u+px*vec2(-1,-1))),b=L(tap(u+px*vec2(1,-1))),d=L(tap(u+px*vec2(-1,1))),e=L(tap(u+px)),m=L(c); float mn=min(m,min(min(a,b),min(d,e))),mx=max(m,max(max(a,b),max(d,e)));
        if(mx-mn>.04){ vec2 dir=vec2(-((a+b)-(d+e)),(a+d)-(b+e)); float r=max((a+b+d+e)*.03125,.0078),k=1./(min(abs(dir.x),abs(dir.y))+r); dir=clamp(dir*k,-6.,6.)*px; vec3 A=.5*(tap(u+dir*-.1667)+tap(u+dir*.1667)),B=A*.5+.25*(tap(u+dir*-.5)+tap(u+dir*.5)); float lb=L(B); c=(lb<mn||lb>mx)?A:B; }
        c+=texture2D(tBloom,u).rgb*.13; c+=texture2D(tRays,u).r*uSunCol*uRays; c+=uFlash*vec3(.7,.8,1.);
        c=mix(c,c*vec3(.25,.75,.95)+vec3(0.,.03,.05),uUnder*.75); c=aces(c*uExp*uTint*1.25); float l=dot(c,vec3(.2126,.7152,.0722)); c=mix(vec3(l),c,uSat); c=clamp((c-.5)*uCon+.5,0.,1.);
        vec2 q=vUv-.5; c*=1.-uVig*smoothstep(.25,.95,dot(q,q)*2.2); c=mix(c*12.92,1.055*pow(max(c,vec3(0.)),vec3(1./2.4))-.055,step(.0031308,c)); c+=(fract(52.98*fract(dot(gl_FragCoord.xy,vec2(.067,.0058))))-.5)/255.; gl_FragColor=vec4(c,1.); }`,
      { t: { value: null }, tBloom: { value: null }, tRays: { value: null }, px: { value: new THREE.Vector2() }, uExp: { value: 1 }, uSat: { value: 1 }, uCon: { value: 1 }, uVig: { value: 0 }, uUnder: { value: 0 }, tDepth: this.uniforms.tDepth, uHeat: { value: 0 }, uFlash: { value: 0 }, uTime: { value: 0 }, uRays: { value: 0.35 }, uTint: { value: this.grade.tint }, uSunCol: { value: new THREE.Color(1, 0.9, 0.7) } });
    this._sun = new THREE.Vector3(); this.resize();
  }
  /** Call at the start of every frame: follows the canvas's real size. Resize events are no use here, an installed web app on iOS can send them before the new size is there. */
  fit() { const c = this.ctx.renderer.domElement; if ((c.clientWidth || innerWidth) !== this.w0 || (c.clientHeight || innerHeight) !== this.h0 || window.devicePixelRatio !== this.dpr) this.resize(); }
  resize() {
    const { renderer: r, quality: q, camera } = this.ctx; const c = r.domElement, w0 = this.w0 = c.clientWidth || innerWidth, h0 = this.h0 = c.clientHeight || innerHeight; this.dpr = window.devicePixelRatio; const pr = Math.min(this.dpr || 1, q.maxPixelRatio);
    r.setPixelRatio(1); const W = Math.max(2, Math.round(w0 * pr)), H = Math.max(2, Math.round(h0 * pr)); r.setSize(W, H, false); r.domElement.style.width = '100%'; r.domElement.style.height = '100%';
    camera.aspect = w0 / h0; camera.updateProjectionMatrix(); this.W = W; this.H = H; this._targets();
  }
  _targets() {
    const q = this.ctx.quality, w = Math.max(2, Math.round(this.W * this.scale)), h = Math.max(2, Math.round(this.H * this.scale)); if (this.rtA && this.rtA.width === w && this.rtA.height === h && this.rtA.samples === q.msaa) return;
    this.all?.forEach((t) => { t.depthTexture?.dispose(); t.dispose(); }); const o = { type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false };
    this.rtA = new THREE.WebGLRenderTarget(w, h, { ...o, samples: q.msaa }); this.rtA.depthTexture = new THREE.DepthTexture(w, h, THREE.UnsignedIntType); this.rtB = new THREE.WebGLRenderTarget(w, h, { ...o, depthBuffer: true });
    const nd = { ...o, depthBuffer: false }; this.rtAO = new THREE.WebGLRenderTarget(w >> 1, h >> 1, { ...nd, type: THREE.UnsignedByteType }); this.bl = []; let bw = w >> 1, bh = h >> 1; for (let i = 0; i < 5; i++) { this.bl.push(new THREE.WebGLRenderTarget(Math.max(2, bw), Math.max(2, bh), nd)); bw >>= 1; bh >>= 1; }
    this.rtR = new THREE.WebGLRenderTarget(Math.max(2, w >> 2), Math.max(2, h >> 2), { ...nd, type: THREE.UnsignedByteType }); this.all = [this.rtA, this.rtB, this.rtAO, this.rtR, ...this.bl];
    const u = this.uniforms; u.tScene.value = this.rtA.texture; u.tDepth.value = this.rtA.depthTexture; u.uRes.value.set(w, h); this.mCopy.uniforms.tAO.value = this.rtAO.texture; this.mCopy.uniforms.uAORes.value.set(w >> 1, h >> 1);
  }
  _pass(mat, target, clear) { const r = this.ctx.renderer; this.quad.material = mat; r.setRenderTarget(target); if (clear) r.clear(); r.render(this.qs, this.qc); }
  /** Adaptive resolution: drops internal resolution when frames run long, raises it when there is headroom. */
  adapt(dt) { const q = this.ctx.quality; this.fps = damp(this.fps, 1 / Math.max(dt, 1e-3), 1.5, dt); this._t += dt; if (!q.adaptive || this._t < 1.6) return; this._t = 0; const s = this.scale; if (this.fps < q.targetFps - 6) this.scale = Math.max(q.minScale, s - 0.1); else if (this.fps > q.targetFps + 8 || this.fps > 57) this.scale = Math.min(1, s + 0.05); if (Math.abs(s - this.scale) > 0.01) this._targets(); }
  render(dt) {
    const { renderer: r, scene, camera, quality: q, env, uniforms: U } = this.ctx, u = this.uniforms; r.info.reset(); this.adapt(dt);
    camera.updateMatrixWorld(); u.uNear.value = camera.near; u.uFar.value = camera.far; u.uProj.value.copy(camera.projectionMatrix); u.uInvProj.value.copy(camera.projectionMatrixInverse); u.uView.value.copy(camera.matrixWorldInverse); u.uInvView.value.copy(camera.matrixWorld);
    camera.layers.set(LAYER.OPAQUE); r.setRenderTarget(this.rtA); r.clear(); r.shadowMap.autoUpdate = true; r.render(scene, camera); r.shadowMap.autoUpdate = false;
    this.ctx.mirror?.render(dt); // world/mirror.js: mirror pictures for the water and the glass
    if (q.ssao) this._pass(this.mAO, this.rtAO); this.mCopy.uniforms.uAO.value = q.ssao ? 1 : 0; this._pass(this.mCopy, this.rtB, true);
    camera.layers.set(LAYER.WATER); r.render(scene, camera); camera.layers.set(LAYER.FX); r.render(scene, camera); camera.layers.set(LAYER.OPAQUE);
    const out = this.mOut.uniforms;
    if (q.bloom) { this.mBright.uniforms.t.value = this.rtB.texture; this.mBright.uniforms.px.value.set(1 / this.rtB.width, 1 / this.rtB.height); this._pass(this.mBright, this.bl[0]); for (let i = 1; i < 5; i++) { this.mDown.uniforms.t.value = this.bl[i - 1].texture; this.mDown.uniforms.px.value.set(0.5 / this.bl[i].width, 0.5 / this.bl[i].height); this._pass(this.mDown, this.bl[i]); } for (let i = 4; i > 0; i--) { this.mUp.uniforms.t.value = this.bl[i].texture; this.mUp.uniforms.px.value.set(0.5 / this.bl[i].width, 0.5 / this.bl[i].height); this._pass(this.mUp, this.bl[i - 1]); } }
    else { r.setRenderTarget(this.bl[0]); r.clear(); }
    const s = this._sun.copy(env.sunDir).multiplyScalar(500).add(camera.position).project(camera); const vis = env.sunDir.y > -0.05 && s.z < 1 ? clamp(1.6 - Math.hypot(s.x, s.y) * 0.8) * env.sunVisible * (this.ctx.underwater ? 0 : 1) : 0; this.mRays.uniforms.uSun.value.set(s.x * 0.5 + 0.5, s.y * 0.5 + 0.5, vis); r.setRenderTarget(this.rtR); if (vis > 0.01 && q.rays) this._pass(this.mRays, this.rtR); else r.clear();
    const g = this.grade; out.t.value = this.rtB.texture; out.tBloom.value = this.bl[0].texture; out.tRays.value = this.rtR.texture; out.px.value.set(1 / this.rtB.width, 1 / this.rtB.height); out.uExp.value = this.exposure; out.uSat.value = g.sat; out.uCon.value = g.contrast; out.uVig.value = g.vignette; out.uUnder.value = g.underwater; out.uFlash.value = g.flash; out.uHeat.value = g.heat; out.uTime.value = U.uTime.value; out.uSunCol.value.copy(U.uSunColor.value);
    this._pass(this.mOut, null, true);
  }
}
