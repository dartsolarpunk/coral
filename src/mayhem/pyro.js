// What fire and explosions look like. Everything is drawn by three small instanced meshes on the FX layer, moved on the GPU:
//   tongues  flames that stand on something: a noise-eaten sheet turned to the camera, licking upward and leaning with the wind
//   billows  balls of burning gas that cool to orange, then to soot; the same mesh is the smoke of a fire
//   glows    the light a fire or a blast throws on what is around it: a box laid over the picture that reads the depth, so no material has to know about it
// createPyro(ctx) -> { flame(x,y,z,h,w,k,seed), billow(x,y,z,vx,vy,vz,o), light(x,y,z,R,k), begin(), end(), room }
import * as THREE from 'three';
import { HAZE } from '../core/shaderlib.js';
import { rng } from '../core/util.js';

/** 128 x 128 noise that tiles: r = soft clouds, g = finer ones, b = ridges. */
function noiseTex() {
  const n = 128, r = rng(909), d = new Uint8Array(n * n * 4), grid = (c) => Float32Array.from({ length: c * c }, () => r()), L = [4, 8, 16, 32, 64].map((c) => [c, grid(c), grid(c)]);
  const at = (g, c, x, y) => { const X = x * c, Y = y * c, i = Math.floor(X), j = Math.floor(Y); let u = X - i, v = Y - j; u = u * u * (3 - 2 * u); v = v * v * (3 - 2 * v); const q = (a, b) => g[(b % c) * c + (a % c)]; return (q(i, j) * (1 - u) + q(i + 1, j) * u) * (1 - v) + (q(i, j + 1) * (1 - u) + q(i + 1, j + 1) * u) * v; };
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { const u = x / n, v = y / n, o = (y * n + x) * 4; let a = 0, b = 0, c = 0, w = 0.5; for (let k = 0; k < 4; k++, w *= 0.5) { a += at(L[k][1], L[k][0], u, v) * w; b += at(L[k + 1][2], L[k + 1][0], u, v) * w; c += Math.abs(at(L[k][2], L[k][0], u, v) * 2 - 1) * w; } d[o] = a / 0.9375 * 255; d[o + 1] = b / 0.9375 * 255; d[o + 2] = (1 - c / 0.9375) * 255; d[o + 3] = 255; }
  const t = new THREE.DataTexture(d, n, n); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.generateMipmaps = true; t.needsUpdate = true; return t;
}
const SCENE = /* glsl */`uniform sampler2D tDepth; uniform vec2 uRes; uniform mat4 uInvProj; float behind(){ float z=texture2D(tDepth,gl_FragCoord.xy/uRes).x*2.-1.; return -(uInvProj[3][2])/(uInvProj[2][3]*z+uInvProj[3][3]); }\n`;
/** Colour of hot gas: 0 = dull red, 1 = yellow white. Linear, bright enough to bloom. */
const HOT = /* glsl */`vec3 hot(float t){ t=clamp(t,0.,1.); return vec3(1.,.15,.010)*smoothstep(0.,.35,t)*1.1+vec3(1.,.33,.030)*smoothstep(.2,.65,t)*2.6+vec3(1.,.64,.19)*smoothstep(.6,1.,t)*5.; }\n`;

export function createPyro(ctx) {
  const PU = ctx.pipeline.uniforms, U = ctx.uniforms, noise = noiseTex(), CAP = { tongues: 150, billows: 320, glows: 8 }, R = Math.random;
  const com = { tNo: { value: noise }, uTime: U.uTime, uWind: U.uWind, uFogColor: U.uFogColor, uFogDensity: U.uFogDensity, uSunDir: U.uSunDir, uSunColor: U.uSunColor, tDepth: PU.tDepth, uRes: PU.uRes, uInvProj: PU.uInvProj, uAmb: { value: new THREE.Color(0.4, 0.45, 0.5) }, uLit: { value: new THREE.Color() } };
  const quad = () => { const g = new THREE.InstancedBufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0]), 3)); g.setIndex([0, 1, 2, 0, 2, 3]); g.instanceCount = 0; return g; };
  const make = (name, g, n, vs, fs, order, extra = {}, uni = {}) => { const data = new Float32Array(n * 12), ib = new THREE.InstancedInterleavedBuffer(data, 12); ib.setUsage(THREE.DynamicDrawUsage); ['a0', 'a1', 'a2'].forEach((k, i) => g.setAttribute(k, new THREE.InterleavedBufferAttribute(ib, 4, i * 4))); const m = new THREE.Mesh(g, new THREE.ShaderMaterial({ uniforms: { ...com, ...uni }, vertexShader: `precision highp float;\nattribute vec4 a0,a1,a2; uniform float uTime; uniform vec2 uWind;\n${vs}`, fragmentShader: `precision highp float;\n${fs}`, transparent: true, depthWrite: false, side: THREE.DoubleSide, toneMapped: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendEquation: THREE.AddEquation, ...extra })); m.name = name; m.frustumCulled = false; m.layers.set(ctx.LAYER.FX); m.renderOrder = order; m.visible = false; ctx.scene.add(m); return { m, g, ib, data, n: 0, cap: n }; };

  // a0 = foot xyz, height · a1 = half width, seed, strength, lean of the thing it stands on
  const T = make('flames', quad(), CAP.tongues, /* glsl */`varying vec2 vQ; varying vec4 vS; varying vec3 vP;
    void main(){ vec3 v=cameraPosition-(a0.xyz+vec3(0.,a0.w*.4,0.)); float d=length(v); v/=d; vec3 s=normalize(cross(vec3(0.,1.,0.),v)), u=normalize(mix(vec3(0.,1.,0.),cross(v,s),abs(v.y)*.55)); float y=position.y; vec2 w=uWind*(.045+.02*sin(uTime*2.3+a1.y*9.)); w*=min(1.,2.2/(length(w)*8.+1e-3)*.5);
      vec3 p=a0.xyz+s*position.x*a1.x*1.35+u*(y*1.12-.10)*a0.w; p.xz+=w*pow(max(y,0.),1.5)*a0.w; p+=v*a1.x*.35; vQ=vec2(position.x*1.35,y*1.12-.10); vP=p; vec4 q=viewMatrix*vec4(p,1.); vS=vec4(a1.y*17.3,a1.z,-q.z,a0.w); gl_Position=projectionMatrix*q; }`,
  /* glsl */`${HAZE} ${SCENE} ${HOT} uniform sampler2D tNo; uniform float uTime; varying vec2 vQ; varying vec4 vS; varying vec3 vP;
    void main(){ float y=vQ.y, sp=1.9/sqrt(max(vS.w,.12)), t=uTime*sp*.42+vS.x; vec2 q=vec2(vQ.x*.30+vS.x,y*.26*max(.7,vS.w*.7));
      // a drop of gas whose edge is pushed out by rising noise, the more the higher: tongues that lick, tear off and close again
      float w=texture2D(tNo,vec2(vS.x*1.7,y*.16-t*.55)).r-.5; float x=vQ.x+w*1.9*y*(.35+y); float a=texture2D(tNo,q+vec2(w*.12,-t)).r, b=texture2D(tNo,q*2.4+vec2(vS.x*.37,-t*1.6)).g; float n=clamp(((a-.5)*2.1+(b-.5)*.9)+.42,0.,1.35);
      float d=length(vec2(x*(.62+.95*max(y,0.)),(y-.14)*.80)); float f=.30-d+n*(.10+.98*max(y,0.))-smoothstep(.55,1.02,y)*.55; f*=smoothstep(-.10,.03,y)*smoothstep(1.35,1.0,abs(vQ.x));
      float k=vS.y; float m=smoothstep(.0,.13,f); if(m*k<.004) discard; float soft=clamp((behind()-vS.z)/(.10+.05*vS.w)+.25,0.,1.);
      float heat=clamp(f*1.75-y*.20+.16,0.,1.); vec3 c=hot(heat)*(.62+.55*b); c+=vec3(.02,.05,.22)*smoothstep(.14,-.02,y)*(1.-heat)*1.5; float al=m*k*soft; gl_FragColor=vec4(haze(c,vP,cameraPosition)*al*.92,al*mix(.34,.80,smoothstep(.1,.6,heat))); }`, 8);

  // a0 = where, when · a1 = velocity, life · a2 = size at birth and death, seed + 8 * soot (0 white .. 1 black), heat (0 = smoke). Rise lies in the sign: heat < 0 = heavy dust that settles
  const B = make('billows', (() => { const g = quad(); g.attributes.position.array.set([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]); return g; })(), CAP.billows, /* glsl */`varying vec2 vQ; varying vec4 vS; varying vec3 vP,vX,vY; varying float vK;
    void main(){ float t=uTime-a0.w,k=t/a1.w; if(k<0.||k>=1.){ gl_Position=vec4(2.,2.,2.,1.); return; } float sd=fract(a2.z), heat=max(a2.w,0.), dust=step(a2.w,-.5); float dr=mix(1.7,2.4,dust), e=(1.-exp(-dr*t))/dr; float up=mix(.55+1.9*heat,.05,dust); vec3 p=a0.xyz+a1.xyz*e+vec3(uWind.x,0.,uWind.y)*(t-e)*mix(.42,.3,dust); p.y+=up*(t-(1.-exp(-1.2*t))/1.2)*.8;
      float r=mix(a2.x,a2.y,1.-pow(1.-k,heat>0.?3.2:1.7)); float an=sd*6.28+t*(sd-.5)*1.1; vec2 c=vec2(cos(an),sin(an)); vec3 v=normalize(cameraPosition-p), s=normalize(cross(vec3(0.,1.,.001),v)), u=cross(v,s); vX=s; vY=u; vec2 q=mat2(c.x,c.y,-c.y,c.x)*position.xy; p+=(s*q.x+u*q.y)*r+v*r*.3; vQ=position.xy; vec4 w=viewMatrix*vec4(p,1.); vS=vec4(sd*13.7,t,floor(a2.z)*.125,-w.z); vK=k; vP=p; vX=s*c.x+u*c.y; vY=-s*c.y+u*c.x; heat=heat*exp(-t*1.9/(.35+.65*heat)); vS.y=dust>.5?-1.:heat; gl_Position=projectionMatrix*w; }`,
  /* glsl */`${HAZE} ${SCENE} ${HOT} uniform sampler2D tNo; uniform vec3 uAmb,uLit; uniform float uTime; varying vec2 vQ; varying vec4 vS; varying vec3 vP,vX,vY; varying float vK;
    void main(){ float l=length(vQ); if(l>1.) discard; vec2 q=vQ*.17+vS.x; vec3 n=texture2D(tNo,q+vec2(0.,vK*.11)).rgb; float n2=texture2D(tNo,q*2.7+vec2(vK*.2,vS.x)).g; float puff=n.r*.6+n2*.4; float d=smoothstep(.22,.78,(1.-l*l)*.85+(puff-.5)*1.25); d*=smoothstep(1.,.72,l);
      float fade=smoothstep(0.,.06,vK)*pow(1.-vK,1.25); float a=d*fade; if(a<.004) discard; a*=clamp((behind()-vS.w)/(.35+.2*l)+.12,0.,1.);
      vec2 g=vQ+(vec2(n.g,n.b)-.5)*1.5; vec3 N=normalize(vX*g.x+vY*g.y+normalize(cameraPosition-vP)*sqrt(max(0.,1.-min(1.,dot(g,g)*.8)))*.9); float sun=max(dot(N,uSunDir)*.62+.38,0.); float al=mix(.58,.028,min(vS.z,1.)); float h=vS.y; vec3 c=al*(mix(uAmb,vec3(dot(uAmb,vec3(.33))),.65)*(1.05+.45*N.y)+uLit*sun*1.25); if(h<-.5) c*=vec3(1.12,.92,.68); c*=1.-.75*clamp(h*2.,0.,1.);
      if(h>.01){ float T=h*(.55+.75*d)+(puff-.52)*1.35*(.35+h)-(1.-h)*.25; c+=hot(T)*smoothstep(0.,.25,h)*1.15; } gl_FragColor=vec4(haze(c,vP,cameraPosition)*a,a*.97); }`, 7);

  // a0 = middle, radius · a1 = colour * strength, flicker seed
  const boxG = new THREE.InstancedBufferGeometry(), box = new THREE.BoxGeometry(2, 2, 2); boxG.setAttribute('position', box.attributes.position); boxG.setIndex(box.index); boxG.instanceCount = 0;
  const G = make('fire light', boxG, CAP.glows, /* glsl */`flat varying vec4 v0; flat varying vec3 v1; void main(){ v0=a0; v1=a1.rgb; gl_Position=projectionMatrix*viewMatrix*vec4(a0.xyz+position*a0.w,1.); }`,
  /* glsl */`uniform sampler2D tDepth,tScene; uniform vec2 uRes; uniform mat4 uInvProj,uInvView; uniform vec3 uFogColor; uniform float uFogDensity; flat varying vec4 v0; flat varying vec3 v1;
    void main(){ vec2 u=gl_FragCoord.xy/uRes; float z=texture2D(tDepth,u).x; if(z>.99999) discard; vec4 q=uInvProj*vec4(vec3(u,z)*2.-1.,1.); vec3 p=(uInvView*vec4(q.xyz/q.w,1.)).xyz; vec3 L=v0.xyz-p; float d=length(L); float x=d/v0.w; if(x>1.) discard; vec3 n=normalize(cross(dFdx(p),dFdy(p))); float nl=abs(dot(n,L/d))*.55+.45; // both ways round: the sign of a screen-space normal cannot be trusted at an edge
      vec3 c=texture2D(tScene,u).rgb; float m=max(c.r,max(c.g,c.b)); vec3 alb=mix(vec3(.17,.15,.13),c/(m+.04)*.34,.62); float w=(1.-x*x); w=w*w/(.18+d*d*.55); gl_FragColor=vec4(v1*alb*w*nl*exp(-uFogDensity*length(p-cameraPosition)),0.); }`, 6, { side: THREE.BackSide, depthTest: false }, { tScene: PU.tScene, uInvView: PU.uInvView });

  let head = 0, live = -1; const from = { a: -1, n: 0 };
  const api = {
    noise, meshes: [T.m, B.m, G.m], get flames() { return T.n; }, get lights() { return G.n; }, HOT,
    begin() { T.n = G.n = 0; api.maxT = Math.round((ctx.quality.fire?.tongues ?? 60) * (0.55 + 0.45 * (ctx.quality.detail || 1))); api.maxG = ctx.quality.fire?.lights ?? 2; },
    get room() { return api.maxT - T.n; },
    /** One flame this frame. h height, w half width in metres, k 0..1 strength. */
    flame(x, y, z, h, w, k, seed) { if (T.n >= Math.min(T.cap, api.maxT) || k <= 0.01) return; const o = T.n++ * 12, D = T.data; D[o] = x; D[o + 1] = y; D[o + 2] = z; D[o + 3] = h; D[o + 4] = w; D[o + 5] = seed; D[o + 6] = k; },
    light(x, y, z, r, k, cr = 1, cg = 0.42, cb = 0.12) { if (G.n >= Math.min(G.cap, api.maxG) || k <= 0.01) return; const o = G.n++ * 12, D = G.data; D[o] = x; D[o + 1] = y; D[o + 2] = z; D[o + 3] = r; D[o + 4] = cr * k; D[o + 5] = cg * k; D[o + 6] = cb * k; },
    /** A ball of gas or smoke that lives on by itself. heat 1 = fresh fireball, 0 = smoke, -1 = dust that settles. soot 0 = white, 1 = black. */
    billow(x, y, z, vx, vy, vz, { life = 2, s0 = 0.3, s1 = 1.4, heat = 0, soot = 0.8 } = {}) { const cap = Math.min(B.cap, ctx.quality.fire?.billows ?? 160); if (head >= cap) head = 0; const o = head * 12, D = B.data, t = U.uTime.value; D[o] = x; D[o + 1] = y; D[o + 2] = z; D[o + 3] = t; D[o + 4] = vx; D[o + 5] = vy; D[o + 6] = vz; D[o + 7] = life; D[o + 8] = s0; D[o + 9] = s1; D[o + 10] = Math.floor(soot * 8) + 0.02 + R() * 0.96; D[o + 11] = heat; if (from.a < 0) from.a = head; from.n++; head++; B.n = Math.max(B.n, head); live = Math.max(live, t + life); },
    end() {
      const E = ctx.env; com.uAmb.value.copy(U.uFogColor.value).multiplyScalar(0.62).addScalar(0.004); com.uLit.value.copy(E.sunColor).multiplyScalar((E.sunIntensity / Math.PI) * 0.75);
      for (const q of [T, G]) { q.g.instanceCount = q.n; q.m.visible = q.n > 0; if (q.n) { q.ib.clearUpdateRanges(); q.ib.addUpdateRange(0, q.n * 12); q.ib.needsUpdate = true; } }
      B.g.instanceCount = B.n; B.m.visible = B.n > 0 && U.uTime.value < live; if (from.a >= 0) { B.ib.clearUpdateRanges(); if (from.a + from.n <= B.n) B.ib.addUpdateRange(from.a * 12, from.n * 12); B.ib.needsUpdate = true; from.a = -1; from.n = 0; } if (B.n && U.uTime.value > live) { B.n = 0; head = 0; }
    },
  };
  api.begin(); for (let i = 0; i < CAP.billows; i++) B.data[i * 12 + 3] = -99; return api;
}
