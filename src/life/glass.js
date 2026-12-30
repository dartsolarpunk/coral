// Ray-traced glass. Every crystal is a convex solid stored as planes in a small float texture; the fragment shader traces the
// view ray inside the real solid (with total internal reflection), splits the exit into red/green/blue and looks the result up on screen.
import * as THREE from 'three';
import { HAZE, NOISE } from '../core/shaderlib.js';

export const MAXP = 18;
/** Faces of the convex solid {x : n.x <= d}. planes: [[nx,ny,nz,d]...] normalised. -> [{n,pts:[Vector3]}] */
export function polytope(planes) {
  const V = [], n = planes.length, P = planes.map((p) => new THREE.Vector3(p[0], p[1], p[2])), c1 = new THREE.Vector3(), c2 = new THREE.Vector3(), c3 = new THREE.Vector3();
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) for (let k = j + 1; k < n; k++) { c1.crossVectors(P[j], P[k]); const det = P[i].dot(c1); if (Math.abs(det) < 1e-5) continue; c2.crossVectors(P[k], P[i]); c3.crossVectors(P[i], P[j]); const v = c1.clone().multiplyScalar(planes[i][3]).addScaledVector(c2, planes[j][3]).addScaledVector(c3, planes[k][3]).divideScalar(det); let ok = true; for (let q = 0; q < n && ok; q++) if (P[q].dot(v) > planes[q][3] + 1e-4) ok = false; if (ok) V.push(v); }
  return planes.map((p, i) => { const pts = []; for (const v of V) if (Math.abs(P[i].dot(v) - p[3]) < 2e-4 && !pts.some((o) => o.distanceToSquared(v) < 1e-7)) pts.push(v); if (pts.length < 3) return null; const c = pts.reduce((a, b) => a.add(b), new THREE.Vector3()).divideScalar(pts.length), u = pts[0].clone().sub(c).normalize(), w = new THREE.Vector3().crossVectors(P[i], u); pts.sort((a, b) => Math.atan2(c1.subVectors(a, c).dot(w), c1.dot(u)) - Math.atan2(c2.subVectors(b, c).dot(w), c2.dot(u))); return { n: P[i], pts }; }).filter(Boolean);
}
/** Quartz-like column: 6 irregular sides, slightly tapered, off-centre tip, cut corners. Base at y=0, axis +Y. */
export function crystalPlanes(r, h, rad, tip = 0.32) {
  const pl = [], a0 = r() * 6.28, add = (x, y, z, d) => { const l = Math.hypot(x, y, z); pl.push([x / l, y / l, z / l, d / l]); };
  add(0, -1, 0, 0.0); const ox = (r() - 0.5) * rad * 0.5, oz = (r() - 0.5) * rad * 0.5;
  for (let k = 0; k < 6; k++) { const a = a0 + (k / 6) * 6.2832 + (r() - 0.5) * 0.26, c = Math.cos(a), s = Math.sin(a), R = rad * (0.78 + r() * 0.34); add(c, 0.028 + r() * 0.035, s, R); const sl = (rad / (h * tip)) * (0.8 + r() * 0.55); /* tip plane through (ox,h,oz) */ add(c, sl, s, c * ox + s * oz + sl * h * (1 - 0.0 * k)); }
  add(Math.cos(a0 + 0.5), 1.5, Math.sin(a0 + 0.5), 1.5 * h * 0.965); add(Math.cos(a0 + 3.4), 0.25, Math.sin(a0 + 3.4), rad * 0.98 + 0.05 * h); return pl;
}
/** The collectable: a slim faceted blade, unit height, centred. */
export function shardPlanes() {
  const pl = [], add = (x, y, z, d) => { const l = Math.hypot(x, y, z); pl.push([x / l, y / l, z / l, d / l]); }; const W = [[1, 0.13], [0.55, 0.125], [-0.5, 0.12], [-1, 0.135]];
  for (const s of [1, -1]) for (const [x, w] of [[1, 0.15], [0.42, 0.105], [-0.5, 0.11], [-1, 0.145]]) { const z = s * Math.sqrt(Math.max(0, 1 - x * x * 0.86)); if (Math.abs(x) === 1 && s < 0) continue; const Z = Math.abs(x) === 1 ? 0.12 * x : z * 1.25; add(x, 0.31, Z, w); add(x, -0.20 - 0.05 * x, Z, w * 0.98); }
  void W; return pl;
}

export function glassMaterial(ctx, planeTex, { shard = false } = {}) {
  const U = ctx.uniforms, MI = ctx.mirror, env = { tEnv: { value: null }, uEnvI: { value: 1 }, uEnvRot: { value: 0 } };
  const mat = new THREE.ShaderMaterial({
    uniforms: { ...ctx.pipeline.uniforms, ...env, ...(MI && MI.glassUniforms), tPl: { value: planeTex }, uFogColor: U.uFogColor, uFogDensity: U.uFogDensity, uSunDir: U.uSunDir, uSunColor: U.uSunColor, uNight: U.uNight, uTime: U.uTime, uWet: U.uWet, uSnow: U.uSnow },
    defines: { BOUNCES: 3, SSR: 0, SECOND: 1, ...(MI && { AROUND: 1 }) },
    vertexShader: `${shard ? 'attribute vec4 aS;' : 'attribute vec4 aInfo; attribute vec3 aTint;'} varying vec3 vWP; flat varying vec3 vN,vTint; flat varying vec4 vInfo; varying vec3 vSN; ${shard ? 'flat varying mat3 vR; flat varying vec4 vC;' : ''}
      void main(){ ${shard ? 'mat3 m=mat3(instanceMatrix); float s=length(m[0]); vR=m/s; vC=vec4(instanceMatrix[3].xyz,s); vec4 w=instanceMatrix*vec4(position,1.); vN=vR*normal; vSN=vN; vInfo=vec4(0.,float(NPL),0.,aS.x); vTint=vec3(7.5,.75,.22);' : 'vec4 w=vec4(position,1.); vN=normal; vSN=normal; vInfo=aInfo; vTint=aTint;'} vWP=w.xyz; gl_Position=projectionMatrix*viewMatrix*w; }`,
    fragmentShader: `precision highp float; precision highp sampler2D; ${HAZE} ${NOISE}
      varying vec3 vWP,vSN; flat varying vec3 vN,vTint; flat varying vec4 vInfo; ${shard ? 'flat varying mat3 vR; flat varying vec4 vC;' : ''}
      uniform sampler2D tScene,tDepth,tPl; uniform mat4 uProj,uInvProj,uView; uniform vec2 uRes; uniform float uEnvI,uNight,uTime,uSnow;
      #ifdef ENVMAP_TYPE_CUBE_UV
        uniform sampler2D tEnv;
        ${THREE.ShaderChunk.cube_uv_reflection_fragment}
      #endif
      #ifdef SKYTEX
        uniform sampler2D uSkyTex;
      #endif
      vec3 env(vec3 d){ vec3 c;
      #ifdef ENVMAP_TYPE_CUBE_UV
        c=textureCubeUV(tEnv,d,.0).rgb*uEnvI;
      #else
        float u=d.y; c=mix(uFogColor*1.05,uFogColor*vec3(.30,.55,1.0),smoothstep(0.,.75,u)); c=mix(c,uFogColor*vec3(.42,.42,.36),smoothstep(.02,-.25,u)); c*=mix(1.,.12,uNight);
        c+=uSunColor*.6*pow(max(dot(d,uSunDir),0.),24.);
      #endif
      #ifdef SKYTEX
        { vec3 k=textureLod(uSkyTex,vec2(atan(d.z,d.x)/6.28319+.5,asin(clamp(d.y,-1.,1.))/3.14159+.5),1.).rgb; c=mix(c,k,smoothstep(-.02,.03,d.y)); }
      #endif
        return c; }
      #ifdef AROUND
        ${MI ? MI.glassGlsl : ''} float gA=0.; // how much of the cube of the surroundings this piece uses (world/mirror.js)
        vec3 envAt(vec3 p,vec3 d){ vec3 a=gA>0.?around(p,d)*${shard ? '1.35' : '1.'}:vec3(0.); return gA>.99?a:mix(env(d),a,gA); }
      #else
        const float gA=0.; vec3 envAt(vec3 p,vec3 d){ return env(d); }
      #endif
      float sun(vec3 d){ float s=max(dot(d,uSunDir),0.); return (pow(s,1800.)*26.+pow(s,160.)*.9); }
      vec4 pl(int i){ return texelFetch(tPl,ivec2(i,int(vInfo.x+.5)),0); }
      bool ball(){ return vInfo.z>.5; }
      // leave the solid: distance along d from inside point o, n = outward normal there
      float leave(vec3 o,vec3 d,out vec3 n){ if(ball()){ vec4 s=pl(0); vec3 q=o-s.xyz; float b=dot(q,d); float t=-b+sqrt(max(b*b-dot(q,q)+s.w*s.w,0.)); n=(q+d*t)/s.w; return t; }
        float t=1e3; n=vec3(0.,1.,0.); int c=int(vInfo.y+.5); for(int i=0;i<${MAXP};i++){ if(i>=c) break; vec4 p=pl(i); float dn=dot(p.xyz,d); if(dn>1e-4){ float q=(p.w-dot(p.xyz,o))/dn; if(q<t){ t=q; n=p.xyz; } } } return max(t,0.); }
      vec3 wP(vec3 p){ ${shard ? 'return vC.xyz+vR*(p*vC.w);' : 'return p;'} } vec3 wD(vec3 d){ ${shard ? 'return vR*d;' : 'return d;'} }
      float viewZ(vec2 uv){ vec4 q=uInvProj*vec4(uv*2.-1.,texture2D(tDepth,uv).x*2.-1.,1.); return -q.z/q.w; }
      vec3 proj(vec3 w){ vec4 v=uView*vec4(w,1.); vec4 c=uProj*v; return vec3(c.xy/c.w*.5+.5,-v.z); }
      // what a ray leaving at world point p in directions r,g,b sees
      vec3 behind(vec3 p,vec3 dr,vec3 dg,vec3 db){ vec3 HZ=vec3(1.,mix(.55,1.,gA),1.);
      #ifdef COLOURS
        vec3 e=vec3(envAt(p,normalize(dr*HZ)).r,envAt(p,normalize(dg*HZ)).g,envAt(p,normalize(db*HZ)).b)*1.12;
      #else
        vec3 e=envAt(p,normalize(dg*HZ))*1.12;
      #endif
        vec3 s=proj(p); vec3 vd=(uView*vec4(dg,0.)).xyz; if(vd.z>-.06) return e; float zb=min(viewZ(clamp(s.xy,.002,.998)),90.); float l=clamp((zb-s.z)/-vd.z,.25,70.); vec3 q=proj(p+dg*l); float z2=min(viewZ(clamp(q.xy,.002,.998)),90.); l=clamp((z2-s.z)/-vd.z,.2,70.); if(z2<s.z-.1) l*=.0; q=proj(p+dg*l); vec2 a=proj(p+dr*l).xy,b=proj(p+db*l).xy;
        vec2 m=abs(q.xy-.5)*2.; float k=smoothstep(1.,.86,max(m.x,m.y))*smoothstep(.06,.22,-vd.z); vec3 c=vec3(texture2D(tScene,clamp(a,.001,.999)).r,texture2D(tScene,clamp(q.xy,.001,.999)).g,texture2D(tScene,clamp(b,.001,.999)).b); return mix(e,min(c,vec3(14.)),k); }
      vec3 reflectScene(vec3 p,vec3 d){ vec3 e=envAt(p,d); if(gA>.9) return e;
      #if SSR>0
        vec3 o=(uView*vec4(p,1.)).xyz, r=(uView*vec4(d,0.)).xyz; float L=min(24.,r.z>0.?(-o.z-.3)/r.z:24.); float st=.12,j=fract(52.98*fract(dot(gl_FragCoord.xy,vec2(.067,.0058)))),t=.05+st*j; for(int i=0;i<SSR;i++){ vec3 q=o+r*t; if(t>L) break; vec4 c=uProj*vec4(q,1.); vec2 uv=c.xy/c.w*.5+.5; if(uv.x<0.||uv.x>1.||uv.y<0.||uv.y>1.) break; float z=viewZ(uv); if(-q.z>z&&-q.z-z<st*2.+.25){ vec2 m=abs(uv-.5)*2.; return mix(e,min(texture2D(tScene,uv).rgb,vec3(14.)),smoothstep(1.,.8,max(m.x,m.y))); } st*=${'1.32'}; t+=st; }
      #endif
        return e; }
      void main(){
      #ifdef AROUND
        gA=aroundK(vWP);
      #endif
        vec3 V=normalize(vWP-cameraPosition), N=normalize(ball()?vSN:vN); vec3 lp=vWP,lv=V,ln=N;
        ${shard ? 'lp=transpose(vR)*(vWP-vC.xyz)/vC.w; lv=transpose(vR)*V; ln=transpose(vR)*N;' : ''}
        // polished bevel where two facets meet
        float edge=0.; if(!ball()){ int c=int(vInfo.y+.5); float m=1e3; vec3 mn=ln; for(int i=0;i<${MAXP};i++){ if(i>=c) break; vec4 p=pl(i); if(dot(p.xyz,ln)>.999) continue; float e=(p.w-dot(p.xyz,lp))/sqrt(max(1.-dot(p.xyz,ln)*dot(p.xyz,ln),1e-3)); if(e<m){ m=e; mn=p.xyz; } } float w=${shard ? '.018' : '.016'}; edge=1.-smoothstep(0.,w,m); ln=normalize(ln+mn*edge*.75); ln=normalize(ln+.010*(vec3(vnoise(lp.yz*9.),vnoise(lp.zx*9.),vnoise(lp.xy*9.))-.5)); N=wD(ln); }
        if(dot(N,V)>-.02) N=normalize(N-V*(dot(N,V)+.02)); ln=${shard ? 'transpose(vR)*N' : 'N'};
        float co=clamp(-dot(N,V),0.,1.), F0=mix(.04,ball()?.27:.16,gA), F=F0+(1.-F0)*pow(1.-co,5.); // heavier than window glass once there is something real to mirror
        // inside
        vec3 d=refract(lv,ln,1./1.52), p=lp-ln*1e-4, n; float path=0.; vec3 dr,dg,db; float exitF=0.; bool out_=false; vec3 veil=vec3(0.);
        for(int i=0;i<BOUNCES;i++){ float t=leave(p,d,n);
          if(i==0){ vec3 fn=normalize(vec3(sin(vInfo.x*7.1+1.),.35,cos(vInfo.x*5.3))); vec3 c0=${shard ? 'vec3(0.)' : 'vec3(pl(MAXP_-1).xyz)'}; float q=dot(c0-p,fn)/(dot(d,fn)+1e-4); if(q>0.&&q<t){ vec3 h=(p+d*q-c0)${shard ? '*2.6' : ''}; float f=smoothstep(.52,.74,fbm(h.xy*3.1+h.z*2.+vInfo.x*3.)); veil=(.5+.5*cos(6.2831*(vec3(0.,.33,.67)+dot(h,vec3(1.3,.9,1.1))+co)))*f*.10; } }
          path+=t; p+=d*t; vec3 g=refract(d,-n,1.52); if(dot(g,g)>.1){ dg=g; dr=refract(d,-n,1.50); db=refract(d,-n,1.545); if(dot(dr,dr)<.1) dr=g; if(dot(db,db)<.1) db=g; float c=clamp(dot(d,n),0.,1.); exitF=.04+.96*pow(1.-min(1.,c*1.0),5.); exitF=max(exitF,smoothstep(.76,.66,c)*.5); out_=true; break; } d=reflect(d,-n); p-=n*1e-4; }
        vec3 wp=wP(p); vec3 T=vTint*path; vec3 c; if(out_){ vec3 a=normalize(wD(dr)),b=normalize(wD(dg)),e=normalize(wD(db)); c=behind(wp,a,b,e); c+=vec3(sun(a),sun(b),sun(e))*uSunColor*.55*(1.-uNight*.9); } else { vec3 e=wD(d); c=envAt(wp,normalize(e*vec3(1.,mix(.45,1.,gA),1.))); }
        c*=exp(-T)*(1.-exitF*.6);
      #if SECOND
        { vec3 d2=reflect(d,-n),p2=p-n*1e-4,n2; float t=leave(p2,d2,n2); vec3 o=refract(d2,-n2,1.52); if(dot(o,o)<.1){ d2=reflect(d2,-n2); p2+=d2*0.; o=d2; } o=normalize(wD(o)); c+=(envAt(wp,o)+sun(o)*uSunColor*(1.-uNight*.9))*exp(-T-vTint*t)*min(exitF*.9+.03,.6); }
      #endif
        c+=veil*(uSunColor*(1.-uNight*.9)*.8+env(vec3(0.,1.,0.))*.3);
        vec3 R=reflect(V,N); 
      #ifdef AROUND
        catA=0.; vec3 rf=reflectScene(vWP,R); c=mix(c,rf,mix(F,max(F,.72),catA*gA)); // she shows more clearly than the rest: it is her mirror
      #else
        vec3 rf=reflectScene(vWP,R); c=mix(c,rf,F);
      #endif
        c+=sun(R)*uSunColor*(.12+F)*(1.-uNight*.85); c+=edge*env(R)*.16;
        float up=smoothstep(.55,.9,N.y+.2*vnoise(vWP.xz*14.))*uSnow; c=mix(c,env(vec3(0.,1.,0.))*.9+.15,up*.85);
        ${shard ? `float pulse=.75+.25*sin(uTime*2.1+vInfo.w*6.3); float core=exp(-dot(lp.xz,lp.xz)*60.)*(1.-smoothstep(.1,.5,abs(lp.y))); float th=clamp(path*2.6,0.,1.); vec3 glow=vec3(.05,.75,1.); c+=glow*(th*.34+edge*.35+pow(1.-co,2.)*.22)*pulse*mix(1.,.8,uNight)+vec3(.55,.95,1.)*th*th*.18*pulse;` : ''}
        gl_FragColor=vec4(haze(min(c,vec3(40.)),vWP,cameraPosition),1.); }`.replace('MAXP_', String(MAXP)),
  });
  if (shard) mat.defines.NPL = planeTex.userData.shardCount;
  /** Call now and then: adopts scene.environment (PMREM) and the quality tier. */
  mat.sync = () => {
    const e = ctx.scene.environment, cube = e && e.mapping === THREE.CubeUVReflectionMapping, h = cube ? e.image.height : 0, q = ctx.quality, D = mat.defines; const sky = ctx.uniforms.uSkyTex, hasSky = !!(sky && sky.value); const key = [h, q.tier, hasSky].join(); if (sky) mat.uniforms.uSkyTex = sky; if (hasSky) D.SKYTEX = ''; else delete D.SKYTEX; mat.uniforms.tEnv.value = cube ? e : null; mat.uniforms.uEnvI.value = ctx.scene.environmentIntensity ?? 1; if (mat.key === key) return; mat.key = key;
    D.SSR = shard ? 0 : q.ssr; D.BOUNCES = q.tier === 'low' ? 2 : 3; D.SECOND = q.tier === 'low' ? 0 : 1; if (q.tier === 'low') delete D.COLOURS; else D.COLOURS = 1; if (cube) { const m = Math.log2(h) - 2; D.ENVMAP_TYPE_CUBE_UV = ''; D.CUBEUV_TEXEL_WIDTH = (1 / (3 * Math.max(2 ** m, 112))).toFixed(8); D.CUBEUV_TEXEL_HEIGHT = (1 / h).toFixed(8); D.CUBEUV_MAX_MIP = m.toFixed(1); } else delete D.ENVMAP_TYPE_CUBE_UV; mat.needsUpdate = true; };
  mat.sync(); return mat;
}
/** planesList: array of rows; row = {planes, center:[x,y,z]} or {sphere:[x,y,z,r]} */
export function planeTexture(rows) {
  const d = new Float32Array(MAXP * rows.length * 4); rows.forEach((r, j) => { const o = j * MAXP * 4; if (r.sphere) d.set(r.sphere, o); else r.planes.forEach((p, i) => d.set(p, o + i * 4)); if (r.center) d.set(r.center, o + (MAXP - 1) * 4); });
  const t = new THREE.DataTexture(d, MAXP, rows.length, THREE.RGBAFormat, THREE.FloatType); t.minFilter = t.magFilter = THREE.NearestFilter; t.needsUpdate = true; return t;
}
