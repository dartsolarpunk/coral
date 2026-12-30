// Below the surface: the veil (colour that fades with distance and depth, moving light on every surface, shafts of sun, the waterline on the lens),
// drifting specks, bubbles and clouds of silt. createUnderwater(ctx, ocean) -> {update(dt), bubble(x,y,z,vx,vy,vz,size), silt(x,y,z,k)}
// Everything here is switched off while the camera is above water.
import * as THREE from 'three';
import { NOISE } from '../core/shaderlib.js';
import { clamp, damp } from '../core/util.js';
import { DEEP } from './deepglsl.js';

const QUAD = 'varying vec2 vUv; void main(){ vUv=uv; gl_Position=vec4(position.xy,0.,1.); }';
const UNDER = 'vec2 under(vec3 q,float h){ return q.xz+uSunDir.xz/max(uSunDir.y,.35)*.7*h; }';
const STEPS = { low: 6, medium: 12, high: 16 };

export async function createUnderwater(ctx, ocean) {
  const { scene, uniforms: G, player: P, events: ev, layout: L } = ctx, PO = L.PLACES.pond, base = ocean.uniforms, uDeep = base.uDeep, cam = ctx.camera;
  // ---------------------------------------------------------------- veil
  const vm = new THREE.ShaderMaterial({ depthTest: false, depthWrite: false, uniforms: { ...base, uSurf: { value: new THREE.Vector4() }, uPx1: { value: 0.0003 } }, vertexShader: QUAD, fragmentShader: `precision highp float; varying vec2 vUv; ${ocean.common}${DEEP} uniform vec4 uSurf; uniform float uPx1;
    ${UNDER}
    /** Net of light the waves draw on whatever lies below: two drifting copies, only their crossings stay bright. */
    float net(vec2 q){ float a=texture2D(tFoam,q*.19+vec2(.017,.011)*uTime).g,b=texture2D(tFoam,vec2(q.y,-q.x)*.235+vec2(-.013,.016)*uTime+.3).g; float c=min(a,b); return c*c*9.+c*.55; }
    void main(){ vec3 np=worldAt(vUv,0.); float s=np.y-(uSurf.x+dot(np.xz-cameraPosition.xz,uSurf.yz)); if(s>uPx1*5.) discard;
      float z=texture2D(tDepth,vUv).x; vec3 p=worldAt(vUv,z),d=normalize(p-cameraPosition); vec3 c=texture2D(tScene,vUv).rgb;
      if(s>0.){ float m=s/(uPx1*5.); gl_FragColor=vec4(c*(.45+.55*m)+vec3(.05,.12,.13)*(1.-m)*bodyLight(),1.); return; } // the skin of water on the lens
      bool sky=z>.99999; float l=sky?160.:distance(p,cameraPosition),dep=max(uSurf.x-p.y,0.);
      if(!sky){ vec3 n=normalize(cross(dFdx(p),dFdy(p))); float up=smoothstep(-.25,.75,n.y),k=uSunVis*smoothstep(.02,.3,uSunDir.y); c*=deepDown(dep); if(l<34.) c*=1.+(net(under(p,dep))*up-.16)*k*smoothstep(.03,.5,dep)*exp(-dep*.075)*smoothstep(34.,16.,l)*mix(1.9,1.,uDeep.y); }
      c=deepFog(c,d,l);
      c*=mix(.80,1.,smoothstep(0.,uPx1*26.,-s)); gl_FragColor=vec4(c,1.); }` });
  const veil = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), vm); veil.frustumCulled = false; veil.layers.set(ctx.LAYER.WATER); veil.renderOrder = -5; veil.visible = false; veil.name = 'veil'; scene.add(veil);
  // sun shafts, added over the finished picture (surface included): a few steps along the view through the same moving net, much softer
  const rm = new THREE.ShaderMaterial({ depthTest: false, depthWrite: false, transparent: true, blending: THREE.AdditiveBlending, defines: { STEPS: STEPS[ctx.quality.tier], SHLOD: ctx.quality.tier === 'low' ? '3.4' : '4.2' }, uniforms: vm.uniforms, vertexShader: QUAD, fragmentShader: `precision highp float; varying vec2 vUv; ${ocean.common}${DEEP} uniform vec4 uSurf; ${UNDER}
    float shaft(vec2 q){ float a=textureLod(tFoam,q*.082+vec2(.005,.003)*uTime,SHLOD).g,b=textureLod(tFoam,vec2(q.y,-q.x)*.113+vec2(-.004,.005)*uTime,SHLOD).g; return smoothstep(.15,.58,a*b*4.+.25*(a+b)); }
    void main(){ vec3 np=worldAt(vUv,0.); if(np.y>uSurf.x+dot(np.xz-cameraPosition.xz,uSurf.yz)) discard; float z=texture2D(tDepth,vUv).x; vec3 p=worldAt(vUv,z),d=normalize(p-cameraPosition); float l=z>.99999?160.:distance(p,cameraPosition),far=min(l,20.); if(d.y>.001) far=min(far,(uSurf.x-cameraPosition.y)/d.y);
      float j=fract(52.9829*fract(dot(gl_FragCoord.xy,vec2(.06711,.00584)))),r=0.; for(int i=0;i<STEPS;i++){ float t=far*(float(i)+j)/float(STEPS); vec3 q=cameraPosition+d*t; float h=uSurf.x-q.y; r+=shaft(under(q,h))*exp(-t*.075-h*.085); }
      { vec2 o=1.-2.*mod(floor(gl_FragCoord.xy),2.); float gx=dFdx(r),gy=dFdy(r); r+=clamp(.5*(gx*o.x+gy*o.y),-.35*r,.35*r); } // even out the grain within each block of 2x2
      float ph=.30+1.9*pow(max(dot(d,sunBelow()),0.),3.); gl_FragColor=vec4(uSunColor*uSunVis*smoothstep(.0,.35,uSunDir.y)*mix(vec3(.10,.46,.50),vec3(.22,.34,.16),uDeep.y)*pow(r*2.6/float(STEPS),1.8)*far*.17*ph,1.); }` });
  const rays = new THREE.Mesh(veil.geometry, rm); rays.frustumCulled = false; rays.layers.set(ctx.LAYER.WATER); rays.renderOrder = 9; rays.visible = false; rays.name = 'shafts'; scene.add(rays);

  // ---------------------------------------------------------------- specks and the pool of bubbles / silt, one instanced quad each
  const quad = () => { const g = new THREE.InstancedBufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3)); g.setIndex([0, 1, 2, 0, 2, 3]); return g; };
  const blend = { transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendEquation: THREE.AddEquation, toneMapped: false };
  const add = (g, vs, fs, order) => { const m = new THREE.Mesh(g, new THREE.ShaderMaterial({ ...blend, uniforms: { ...base, uTop: { value: 0 }, uPxl: { value: 0.002 } }, vertexShader: `precision highp float; uniform float uTime,uTop,uPxl; ${vs}`, fragmentShader: `precision highp float; ${ocean.common}${DEEP}${fs}` })); m.frustumCulled = false; m.layers.set(ctx.LAYER.FX); m.renderOrder = order; m.visible = false; scene.add(m); return m; };
  const NS = 520, sg = quad(), rnd = new Float32Array(NS * 4); for (let i = 0; i < rnd.length; i++) rnd[i] = Math.random(); sg.setAttribute('rnd', new THREE.InstancedBufferAttribute(rnd, 4));
  const specks = add(sg, `attribute vec4 rnd; varying vec2 vQ; varying float vA; varying vec3 vP; void main(){ vec3 B=vec3(15.,10.,15.); float t=uTime*.12+rnd.w*40.; vec3 o=rnd.xyz*B+vec3(sin(t+rnd.y*6.)*.5+uTime*.05,.25*sin(t*1.7)-uTime*.02,cos(t*.8+rnd.x*6.)*.5); vec3 p=cameraPosition+mod(o-cameraPosition,B)-B*.5; vec3 v=p-cameraPosition; float l=length(v); float r=max(.0035+.007*rnd.w*rnd.w,l*uPxl*.75); vA=smoothstep(.4,1.4,l)*smoothstep(7.4,4.,l)*step(p.y,uTop-.05)*(.22+.5*rnd.x)*min(1.,(.004+.007*rnd.w)/(l*uPxl*.75)); vQ=position.xy; vP=p; vec4 q=viewMatrix*vec4(p,1.); q.xy+=position.xy*r; gl_Position=vA<=0.?vec4(2.,2.,2.,1.):projectionMatrix*q; }`,
    `varying vec2 vQ; varying float vA; varying vec3 vP; void main(){ float a=smoothstep(1.,.2,length(vQ))*vA; vec3 d=vP-cameraPosition; float l=length(d); vec3 c=(deepCol(vec3(0.,.8,0.))*1.6+uSunColor*uSunVis*.12)*deepDown(uDeep.x*.5); gl_FragColor=vec4(c*a,a*.6); }`, 2);
  const NB = 260, data = new Float32Array(NB * 12), bg = quad(), ib = new THREE.InstancedInterleavedBuffer(data, 12); ib.setUsage(THREE.DynamicDrawUsage); ['p0', 'p1', 'p2'].forEach((n, i) => bg.setAttribute(n, new THREE.InterleavedBufferAttribute(ib, 4, i * 4))); for (let i = 0; i < NB; i++) data[i * 12 + 3] = -99; bg.instanceCount = NB;
  // p0 = place, birth   p1 = speed, life   p2 = size, kind (0 bubble, 1 silt), seed, strength
  const pool = add(bg, `attribute vec4 p0,p1,p2; varying vec2 vQ; varying vec4 vC; varying vec3 vP; void main(){ float t=uTime-p0.w,k=t/p1.w; vQ=position.xy; if(k<0.||k>=1.){ gl_Position=vec4(2.,2.,2.,1.); return; } float s=p2.z*6.283; float e=(1.-exp(-2.6*t))/2.6; vec3 p=p0.xyz+p1.xyz*e; float r=p2.x;
      if(p2.y<.5){ float w=.42+p2.x*9.; p.y+=w*(t-(1.-exp(-3.*t))/3.); p.xz+=vec2(sin(t*5.+s),cos(t*4.3+s*2.))*(.012+p2.x*.6)*min(1.,t*2.); r*=1.+.12*sin(t*9.+s); vC=vec4(0.,smoothstep(0.,.06,k)*p2.w,s,0.); if(p.y>uTop-.02){ gl_Position=vec4(2.,2.,2.,1.); return; } }
      else { r*=.35+1.5*(1.-(1.-k)*(1.-k)); vC=vec4(1.,p2.w*smoothstep(0.,.1,k)*(1.-k)*(1.-k),s,0.); p.y+=.05*t; }
      vP=p; vec4 q=viewMatrix*vec4(p,1.); float px=-q.z*uPxl; if(r<px){ vC.y*=r/px; r=px; } if(p2.y<.5) vC.y*=smoothstep(.35,1.7,-q.z); q.xy+=position.xy*r; gl_Position=projectionMatrix*q; }`,
    `${NOISE} varying vec2 vQ; varying vec4 vC; varying vec3 vP; void main(){ float l=length(vQ); if(l>1.) discard; vec3 v=vP-cameraPosition; float D=length(v); vec3 d=v/D; float a; vec3 c;
      if(vC.x<.5){ float rim=smoothstep(.62,.95,l)*smoothstep(1.,.93,l),hi=smoothstep(.30,.05,length(vQ-vec2(-.32,.42)))+.5*smoothstep(.22,.05,length(vQ-vec2(.35,-.45))); a=(rim*.75+.07)*vC.y; c=(deepCol(vec3(0.,1.,0.))*2.1+uSky*.25)*a+(uSunColor*uSunVis*1.1+.15*uSky)*hi*vC.y*deepDown(uDeep.x*.6); a+=hi*.5*vC.y; }
      else { float n=vnoise(vQ*2.2+vC.z)*.6+vnoise(vQ*5.+vC.z*3.)*.4; a=vC.y*smoothstep(1.,.15,l+(n-.5)*.5); c=vec3(.62,.56,.42)*bodyLight()*.55*deepDown(uDeep.x+1.)*a; }
      vec3 T=exp(-deepK()*D); c=c*T+deepCol(d)*(1.-T)*a; gl_FragColor=vec4(c,a); }`, 3);
  let head = 0, live = -1; const T = () => G.uTime.value, rr = (a, b) => a + (b - a) * Math.random();
  function put(x, y, z, vx, vy, vz, life, size, kind, k) { const o = head * 12; data[o] = x; data[o + 1] = y; data[o + 2] = z; data[o + 3] = T(); data[o + 4] = vx; data[o + 5] = vy; data[o + 6] = vz; data[o + 7] = life; data[o + 8] = size; data[o + 9] = kind; data[o + 10] = Math.random(); data[o + 11] = k; head = (head + 1) % NB; live = Math.max(live, T() + life); ib.needsUpdate = true; }
  const bubble = (x, y, z, vx = 0, vy = 0, vz = 0, size = 0.012) => put(x, y, z, vx, vy, vz, 5 + Math.random() * 3, size * 0.72, 0, 0.9);
  const silt = (x, y, z, k = 0.5) => { for (let i = 0; i < 2 + 3 * k; i++) { const a = Math.random() * 6.28, s = rr(0.2, 0.9) * k; put(x + Math.cos(a) * 0.08, y + 0.05, z + Math.sin(a) * 0.08, Math.cos(a) * s, rr(0.1, 0.45) * k, Math.sin(a) * s, rr(1.4, 2.8), rr(0.16, 0.34) * (0.5 + k * 0.7), 1, 0.42 * (0.4 + k * 0.6)); } };
  const burst = (p, n, spread, up) => { for (let i = 0; i < n; i++) { const a = Math.random() * 6.28, r = Math.random() * spread; bubble(p.x + Math.cos(a) * r, p.y + rr(0, 0.7), p.z + Math.sin(a) * r, Math.cos(a) * rr(0.2, 1.2) + P.vel.x * 0.5, up * rr(0.2, 1), Math.sin(a) * rr(0.2, 1.2) + P.vel.z * 0.5, 0.004 + 0.02 * Math.random() ** 2.5); } };
  ev.on('dive', (e) => burst(e.pos, 46, 0.5, -1.6)); ev.on('surface', (e) => burst(e.pos, 14, 0.4, 0.2)); ev.on('roar', () => { if (!P.under) return; const m = P.mouthPos || P.pos, s = Math.sin(P.yaw), c = Math.cos(P.yaw); for (let i = 0; i < 44; i++) bubble(m.x + s * 0.1, m.y, m.z + c * 0.1, s * rr(0.6, 3) + rr(-0.6, 0.6), rr(-0.3, 0.7), c * rr(0.6, 3) + rr(-0.6, 0.6), 0.005 + 0.024 * Math.random() ** 2); });
  ev.on('seafloor', (e) => silt(e.pos.x, e.pos.y, e.pos.z, clamp(e.strength * 1.3, 0.3, 1.2))); ev.on('footstep', (e) => { if (P.under && e.pos) silt(e.pos.x, e.pos.y, e.pos.z, 0.28 + 0.3 * (e.strength || 0)); });
  ev.on('quality', () => { rm.defines.STEPS = STEPS[ctx.quality.tier]; rm.needsUpdate = true; });

  let breath = 1, trail = 0, vent = 2, ventN = 0, deepK = 0; const vp = new THREE.Vector3();
  return { veil, specks, pool, bubble, silt,
    update(dt) {
      const c = cam.position, w = ctx.water.heightAt(c.x, c.z), near = w > -1e3 && c.y - w < 0.35 && ctx.physics.groundY(c.x, c.z) < w; veil.visible = rays.visible = near; const below = (ctx.underwater = near && c.y < w); base.uUnderC.value = near ? 1 : 0;
      ctx.pipeline.grade.underwater = damp(ctx.pipeline.grade.underwater, below ? 0.16 : 0, 12, dt); { const g = ctx.pipeline.grade; if (g.underwater < 0.004) g.underwater = 0; const k = g.underwater / 0.16; if (k) { g.sat *= 1 + 0.02 * k; g.contrast += 0.09 * k; g.local *= 1 - 0.65 * k; } } // deep, clear colours: weather.js sets these afresh every frame
      const pond = Math.hypot(c.x - PO.x, c.z - PO.z) < 18; uDeep.value.set(below ? w - c.y : 0, pond ? 1 : 0, 0, 0); ctx.depth = below ? w - c.y : 0; // metres of water over the camera
      if (near) { const e = 0.3; vm.uniforms.uSurf.value.set(w, (ctx.water.heightAt(c.x + e, c.z) - w) / e, (ctx.water.heightAt(c.x, c.z + e) - w) / e, 0); vm.uniforms.uPx1.value = 2 * cam.near * Math.tan(cam.fov * Math.PI / 360) / ctx.pipeline.uniforms.uRes.value.y; }
      const pxl = 2 * Math.tan(cam.fov * Math.PI / 360) / ctx.pipeline.uniforms.uRes.value.y; for (const m of [specks, pool]) { m.material.uniforms.uTop.value = w > -1e3 ? w : 0; m.material.uniforms.uPxl.value = pxl; }
      specks.visible = below; specks.geometry.instanceCount = Math.round(NS * (0.35 + 0.65 * ctx.quality.particles)); pool.visible = below && T() < live;
      // breath, the trail of quick strokes, and now and then a string of bubbles from the seabed
      if (P.under) { const m = P.mouthPos || P.pos; if ((breath -= dt) < 0) { breath = P.speed > 3 ? rr(1.1, 1.9) : rr(2.2, 3.8); const n = 4 + Math.random() * 6; for (let i = 0; i < n; i++) bubble(m.x + rr(-0.03, 0.03), m.y + rr(-0.02, 0.05), m.z + rr(-0.03, 0.03), P.vel.x * 0.7 + rr(-0.2, 0.2), rr(0, 0.4), P.vel.z * 0.7 + rr(-0.2, 0.2), 0.004 + 0.015 * Math.random() ** 2); }
        const sp = P.vel.length(); if (sp > 3 && (trail -= dt * sp) < 0) { trail = 0.55; bubble(P.pos.x + rr(-0.2, 0.2), P.pos.y + rr(0.1, 0.5), P.pos.z + rr(-0.2, 0.2), P.vel.x * 0.4, 0, P.vel.z * 0.4, 0.003 + 0.006 * Math.random()); } }
      if (below && (vent -= dt) < 0) { if (ventN <= 0) { ventN = 8 + Math.random() * 12; const a = Math.random() * 6.28, r = rr(4, 13); vp.set(c.x + Math.cos(a) * r, 0, c.z + Math.sin(a) * r); vp.y = ctx.physics.groundY(vp.x, vp.z); } ventN--; vent = ventN > 0 ? rr(0.08, 0.3) : rr(2, 6); if (vp.y < w - 1) bubble(vp.x + rr(-0.04, 0.04), vp.y, vp.z + rr(-0.04, 0.04), 0, 0.2, 0, 0.004 + 0.012 * Math.random() ** 2); }
    } };
}
