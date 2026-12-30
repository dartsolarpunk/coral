// Ocean, breakers, Mirror Pond and the underwater view.
//  mesh: CDLOD grid displaced by Gerstner swell + shoreline breakers (sea.js, same maths on the CPU for swimming)
//  shading: depth-aware refraction with Beer-Lambert absorption, projected caustics, screen-space ray-marched reflections over the sky map,
//           GGX sun glitter, crest translucency, lace foam, rain rings and an interactive ripple simulation around the panther.
import * as THREE from 'three';
import { NOISE, HAZE } from '../core/shaderlib.js';
import { PLACES } from './layout.js';
import { QuadLod, LOD_VERT, LOD_DEFINES } from './lod.js';
import { DEEP } from './deepglsl.js';
import { seaState, seaUpdate, seaSnap, seaHeight, SEA_GLSL } from './sea.js';

const POND = PLACES.pond, POND_R = 16.2, RIP = 256, RIP_M = 20;
const QUAD = 'varying vec2 vUv; void main(){ vUv=uv; gl_Position=vec4(position.xy,0.,1.); }';

/** Tiling textures: normals of a wind-sea spectrum (rg, b = height) and foam lace (r), caustics (g), bubbles (b). */
function bakeWaterTextures(r, N) {
  const scene = new THREE.Scene(), cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1), quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2)); quad.frustumCulled = false; scene.add(quad);
  const rt = () => { const t = new THREE.WebGLRenderTarget(N, N, { depthBuffer: false, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, generateMipmaps: true }); t.texture.anisotropy = 4; return t; };
  const run = (fs) => { const t = rt(); quad.material = new THREE.ShaderMaterial({ depthTest: false, depthWrite: false, vertexShader: QUAD, fragmentShader: 'precision highp float; varying vec2 vUv;' + NOISE + fs }); r.setRenderTarget(t); r.render(scene, cam); quad.material.dispose(); return t; };
  const ac = r.autoClear; r.autoClear = false;
  const nrm = run(`void main(){ vec2 g=vec2(0.); float h=0.; for(int i=0;i<56;i++){ vec3 q=vec3(h11(float(i)+.5),h11(float(i)*1.7+9.1),h11(float(i)*2.3+4.7)); float k=1.5+20.*q.x*q.x; float a=.8+(q.y-.5)*3.6; vec2 kv=floor(vec2(cos(a),sin(a))*k+.5); float kl=max(length(kv),1.); float A=.62/pow(kl,1.22); float ph=6.2831853*(dot(kv,vUv)+q.z); float s=sin(ph),e=exp(1.1*(s-1.)); h+=A*e; g-=A*e*1.1*cos(ph)*kv*.42; } gl_FragColor=vec4(clamp(g*.36*.5+.5,0.,1.),clamp(h*.4,0.,1.),1.); }`);
  const foam = run(`vec2 vr(vec2 p,float n,float sd){ vec2 i=floor(p),f=p-i,mg,mr; float md=9.; for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){ vec2 g=vec2(x,y),o=h22(mod(i+g,n)+sd),d=g+o-f; float q=dot(d,d); if(q<md){md=q;mr=d;mg=g;} } float b=9.; for(int y=-2;y<=2;y++)for(int x=-2;x<=2;x++){ vec2 g=mg+vec2(x,y),o=h22(mod(i+g,n)+sd),d=g+o-f; if(dot(mr-d,mr-d)>1e-5) b=min(b,dot(.5*(mr+d),normalize(d-mr))); } return vec2(sqrt(md),b); }
    float pn(vec2 p,float n){ vec2 i=floor(p),f=p-i; f=f*f*(3.-2.*f); return mix(mix(h21(mod(i,n)+3.),h21(mod(i+vec2(1,0),n)+3.),f.x),mix(h21(mod(i+vec2(0,1),n)+3.),h21(mod(i+vec2(1,1),n)+3.),f.x),f.y); }
    void main(){ vec2 u=vUv; vec2 w=vec2(pn(u*8.,8.)+.5*pn(u*16.,16.)+.25*pn(u*32.,32.),pn(u*8.+3.,8.)+.5*pn(u*16.+5.,16.)+.25*pn(u*32.+7.,32.))-.87; float a=vr(u*7.+w*1.3,7.,1.).y,b=vr(u*17.+w*2.4,17.,31.).y,c=vr(u*41.+w*3.,41.,61.).y; float lace=pow(1.-clamp(a*2.3,0.,1.),2.4)*.62+pow(1.-clamp(b*2.3,0.,1.),2.2)*.36+pow(1.-clamp(c*2.2,0.,1.),2.)*.24; float m=pn(u*5.+9.,5.)*.6+pn(u*11.,11.)*.4; lace=lace*(.55+.75*m)+.16*m;
      vec2 p=mod(u*6.2831853,6.2831853)-250.,i=p; float cc=1.; for(int n=0;n<5;n++){ float t=1.7*(1.-(3.5/float(n+1)))+3.; i=p+vec2(cos(t-i.x)+sin(t+i.y),sin(t-i.y)+cos(t+i.x)); cc+=1./length(vec2(p.x/(sin(i.x+t)/.005),p.y/(cos(i.y+t)/.005))); } cc/=5.; cc=1.17-pow(cc,1.4); cc=pow(abs(cc),8.);
      gl_FragColor=vec4(clamp(lace,0.,1.),clamp(cc*.8,0.,1.),1.-clamp(c*2.4,0.,1.),1.); }`);
  r.setRenderTarget(null); r.autoClear = ac; quad.geometry.dispose(); return { nrm, foam };
}

const WATER_COMMON = /* glsl */`
uniform sampler2D tScene,tDepth,tNrmW,tFoam; uniform vec2 uRes; uniform mat4 uProj,uInvProj,uView,uInvView; uniform float uTime,uRain,uSunVis,uNight; uniform vec3 uSky; ${HAZE}
const vec3 SIG=vec3(.38,.092,.074); const vec3 SCA=vec3(.0028,.0122,.0135);
vec3 worldAt(vec2 u,float z){ vec4 q=uInvProj*vec4(vec3(u,z)*2.-1.,1.); return (uInvView*vec4(q.xyz/q.w,1.)).xyz; }
/** light reaching the water body: sun + sky */
vec3 bodyLight(){ return uSunColor*max(uSunDir.y,0.)*uSunVis*1.05+uSky*1.0; }
vec3 inscatter(vec3 sig,float d){ return SCA/sig*(1.-exp(-sig*d))*bodyLight(); }
float caustic(vec3 p,float dep){ vec2 q=p.xz+uSunDir.xz/max(uSunDir.y,.25)*dep; float a=texture2D(tFoam,q*.23+vec2(.021,.013)*uTime).g,b=texture2D(tFoam,vec2(q.y,-q.x)*.29+vec2(-.017,.019)*uTime+.3).g; float c=min(a,b); return min(c*c*8.,1.5)*smoothstep(.02,.5,dep)*exp(-dep*.22)*uSunVis*smoothstep(.02,.3,uSunDir.y); }
`;

export async function createOcean(ctx) {
  const t0 = performance.now(), { scene, uniforms: G, pipeline, env, player } = ctx, r = ctx.renderer, q = () => ctx.quality; const sea = seaState(ctx), tex = bakeWaterTextures(r, q().tier === 'low' ? 512 : 1024); seaSnap(ctx);
  const TM = ctx.terrainMaps;
  const lod = new QuadLod({ follow: true, half: 1024, root: 256, cell: 0.5, r0: q().ocean / 144 * 22, bounds(x, z, s, o) { const u = x - lod.ox, w = z - lod.oz, cx = Math.max(u, 0, -u - s), cz = Math.max(w, 0, -w - s); if (cx * cx + cz * cz > 1090 * 1090) return false; if (TM) { TM.minMax(x, z, s, o); if (o.min > 0.7) return false; } o.min = -2.5; o.max = 3; return true; } });

  // --- interactive ripples: a small wave-equation field that travels with the player
  const mkR = () => new THREE.WebGLRenderTarget(RIP, RIP, { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter }); let ra = mkR(), rb = mkR(); const drops = Array.from({ length: 6 }, () => new THREE.Vector4()); let nd = 0, calm = 9;
  const rs = new THREE.Scene(), rc = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1), rq = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({ depthTest: false, depthWrite: false, uniforms: { t: { value: null }, uOff: { value: new THREE.Vector2() }, uD: { value: drops }, uC: { value: new THREE.Vector2() }, uDk: { value: 1 } }, vertexShader: QUAD,
    fragmentShader: `precision highp float; varying vec2 vUv; uniform sampler2D t; uniform vec2 uOff,uC; uniform vec4 uD[6]; uniform float uDk; const float e=1./${RIP}.; void main(){ vec2 u=vUv+uOff; vec4 c=texture2D(t,u); float n=texture2D(t,u+vec2(e,0.)).x+texture2D(t,u-vec2(e,0.)).x+texture2D(t,u+vec2(0.,e)).x+texture2D(t,u-vec2(0.,e)).x; float v=(c.y+(n*.25-c.x)*.62)*.988; float h=(c.x+v)*.996; float f=c.z*uDk; vec2 p=(vUv-.5)*${RIP_M}.+uC; for(int i=0;i<6;i++){ vec4 d=uD[i]; if(d.w==0.) continue; float k=length(p-d.xy)/d.z; if(k>2.5) continue; h-=d.w*exp(-k*k*3.)*(1.-k*k*1.6)*.35; f=min(1.,f+abs(d.w)*exp(-k*k*2.)*.55); } vec2 b=abs(vUv-.5); float edge=smoothstep(.5,.44,max(b.x,b.y)); gl_FragColor=vec4(h*edge,v*edge,f*edge,1.); }` })); rq.frustumCulled = false; rs.add(rq);
  const rip = { c: new THREE.Vector2(0, 0), u: { tRip: { value: ra.texture }, uRip: { value: new THREE.Vector4(0, 0, 1 / RIP_M, 0) } } }; let acc = 0;
  const addDrop = (x, z, rad, k) => { if (rip.u.uRip.value.w === 0) rip.c.set(Math.round(player.pos.x / RIP_M * RIP) * RIP_M / RIP, Math.round(player.pos.z / RIP_M * RIP) * RIP_M / RIP); if (Math.abs(x - rip.c.x) > RIP_M / 2 || Math.abs(z - rip.c.y) > RIP_M / 2) return; const d = drops[nd++ % 6]; d.set(x, z, rad, k); calm = 0; };
  function stepRipples(dt) { const P = player.pos, cell = RIP_M / RIP, nx = Math.round(P.x / cell) * cell, nz = Math.round(P.z / cell) * cell; const wl = ctx.water.heightAt(P.x, P.z), dep = wl - P.y, sp = Math.hypot(player.vel.x, player.vel.z); calm += dt;
    if (dep > 0.04 && dep < 3 && !player.under) { if (sp > 0.4 && (acc2 += dt * (3 + sp * 2.5)) > 1) { acc2 = 0; const s = side = -side; addDrop(P.x + Math.sin(player.yaw) * 0.45 + Math.cos(player.yaw) * 0.16 * s, P.z + Math.cos(player.yaw) * 0.45 - Math.sin(player.yaw) * 0.16 * s, 0.32 + sp * 0.03, Math.min(0.16, 0.035 + sp * 0.022)); } else if (player.mode === 'swim' && (acc2 += dt * 1.4) > 1) { acc2 = 0; addDrop(P.x, P.z, 0.55, 0.035); } }
    if (calm > 7) { rip.u.uRip.value.w = 0; return; } if (rip.u.uRip.value.w === 0) { r.setRenderTarget(ra); r.clearColor(); r.setRenderTarget(rb); r.clearColor(); } acc = Math.min(acc + dt, 0.05); const U = rq.material.uniforms, ac = r.autoClear, tg = r.getRenderTarget(); r.autoClear = false;
    while (acc >= 1 / 60) { acc -= 1 / 60; U.uOff.value.set((nx - rip.c.x) / RIP_M, (nz - rip.c.y) / RIP_M); rip.c.set(nx, nz); U.uC.value.copy(rip.c); U.uDk.value = 0.988; U.t.value = ra.texture; r.setRenderTarget(rb); r.render(rs, rc); [ra, rb] = [rb, ra]; for (const d of drops) d.w = 0; }
    r.setRenderTarget(tg); r.autoClear = ac; rip.u.tRip.value = ra.texture; rip.u.uRip.value.set(rip.c.x, rip.c.y, 1 / RIP_M, 1); }
  let acc2 = 0, side = 1; ctx.events.on('splash', ({ pos, strength = 1 }) => { addDrop(pos.x, pos.z, 0.5 + 0.35 * strength, 0.28 * Math.min(2, strength)); addDrop(pos.x + 0.3, pos.z - 0.2, 0.35, -0.12 * strength); });

  // --- surface material
  const own = { tNrmW: { value: tex.nrm.texture }, tFoam: { value: tex.foam.texture }, uSunVis: { value: 1 }, uSky: { value: new THREE.Color(0.5, 0.62, 0.8) }, envMap: { value: null }, uEnvI: { value: 1 }, uUnderC: { value: 0 }, uDeep: { value: new THREE.Vector4() }, uLod: lod.uLod };
  const base = { ...pipeline.uniforms, ...sea.uniforms, ...own, ...rip.u, uTime: G.uTime, uRain: G.uRain, uNight: G.uNight, uFogColor: G.uFogColor, uFogDensity: G.uFogDensity, uSunDir: G.uSunDir, uSunColor: G.uSunColor };
  const m0 = { rtw: '' }, rtU = { uRTW: { value: 0 } }; let rtIn = false;
  const MI = ctx.mirror; // real mirror pictures (world/mirror.js); without it: screen march and sky
  const mk = (pond) => { const m = new THREE.ShaderMaterial({ side: THREE.DoubleSide, defines: { ...LOD_DEFINES, SSR: q().ssr | 0, ...(MI && { MIRROR: 1 }) }, uniforms: { ...base, uPond: { value: pond }, ...(MI && { ...MI.uniforms, uMirOn: pond ? MI.pondOn : MI.seaOn }) },
    vertexShader: `${LOD_VERT}${SEA_GLSL} uniform float uPond; varying vec3 vP; varying vec3 vSl; varying vec4 vS;
      void main(){ vec3 p; vec3 nf=vec3(0.); if(uPond>.5){ p=(modelMatrix*vec4(position,1.)).xyz; vS=vec4(99.,0.,0.,0.); } else {
        float mo; vec4 lp=lodPos(position.xz,mo); vec2 x=mix(lp.xy,lp.zw,mo); float cell=aNode.z/LODN*(1.+mo); vec2 sa=shoreSA(x); float g=smoothstep(3.,48.,sa.x); vec3 d=seaSwell(x,uSea.x*g,cell,nf); float ph=seaPhase(sa,uSeaT),b=0.,db=0.;
        if(sa.x<52.){ b=seaBreaker(sa,ph); vec2 s2=sa+vec2(.45,0.),s3=sa-vec2(.45,0.); db=(seaBreaker(s2,seaPhase(s2,uSeaT))-seaBreaker(s3,seaPhase(s3,uSeaT)))/.9; } vec2 rd=x/max(length(x),1.); nf.xy-=rd*db; p=vec3(x.x+d.x,d.y+b,x.y+d.z); vS=vec4(sa.x,ph,seaEnv(sa,ph),d.y); }
        vP=p; vSl=nf; gl_Position=projectionMatrix*viewMatrix*vec4(p,1.); }`,
    fragmentShader: `precision highp float;\n#include <common>\n${WATER_COMMON}${MI ? MI.glsl : ''}${DEEP}${NOISE}${SEA_GLSL}
      uniform sampler2D envMap,tRip;
      #ifdef RTW
        uniform float uRTW; ${m0.rtw || ''}
      #endif
      uniform vec4 uRip; uniform float uPond,uEnvI,uUnderC; varying vec3 vP; varying vec3 vSl; varying vec4 vS;
      #include <cube_uv_reflection_fragment>
      vec3 skyRef(vec3 d,float rough){
      #ifdef ENVMAP_TYPE_CUBE_UV
        return textureCubeUV(envMap,d,rough).rgb*uEnvI;
      #else
        float s=max(dot(d,uSunDir),0.); return mix(uFogColor,uSky*vec3(.35,.6,1.),1.-exp(-max(d.y,0.)*3.))+uSunColor*pow(s,16.)*.3;
      #endif
      }
      float linZ(float z){ vec4 q=uInvProj*vec4(0.,0.,z*2.-1.,1.); return -q.z/q.w; }
      #if SSR>0
      vec4 trace(vec3 p,vec3 d,float dist){ vec3 o=(uView*vec4(p,1.)).xyz,v=(uView*vec4(d,0.)).xyz; float t=.12+dist*.012,g=SSR>16?1.24:1.52,pt=0.; float j=fract(52.9829*fract(dot(gl_FragCoord.xy,vec2(.06711,.00584)))); t*=.86+.28*j; 
        for(int i=0;i<SSR;i++){ vec3 q=o+v*t; if(q.z>-.1) break; vec4 c=uProj*vec4(q,1.); vec2 u=c.xy/c.w*.5+.5; if(u.x<0.||u.x>1.||u.y<0.||u.y>1.) break; float z=texture2D(tDepth,u).x; float dz=-q.z-linZ(z); if(z<.99999&&dz>0.&&dz<(t-pt)*1.4+.35){ float a=pt,b=t; for(int k=0;k<4;k++){ float m=.5*(a+b); q=o+v*m; c=uProj*vec4(q,1.); u=c.xy/c.w*.5+.5; if(-q.z>linZ(texture2D(tDepth,u).x)) b=m; else a=m; } vec2 e=smoothstep(vec2(0.),vec2(.09),u)*smoothstep(vec2(1.),vec2(.91),u); return vec4(min(texture2D(tScene,u).rgb,vec3(8.)),e.x*e.y*smoothstep(1.,.75,float(i)/float(SSR))); } pt=t; t*=g; } return vec4(0.); }
      #endif
      // expanding rain rings
      vec2 rain(vec2 p){ vec2 n=vec2(0.); for(int k=0;k<2;k++){ vec2 q=p*(3.2+float(k)*1.7)+float(k)*7.3,i=floor(q),f=q-i-.5; vec3 r=vec3(h22(i),h21(i+4.)); float t=fract(uTime*(1.1+r.z*.5)+r.x*7.); float on=step(h21(i+floor(uTime*(1.1+r.z*.5)+r.x*7.)),.25+uRain*.6); vec2 d=f-(r.xy-.5)*.45; float l=length(d),w=l-t*.42; n+=d/max(l,.02)*sin(w*52.)*exp(-abs(w)*26.)*(1.-t)*on; } return n; }
      void main(){
        vec3 rel=cameraPosition-vP; float dist=length(rel); vec3 V=rel/dist; vec2 uv=gl_FragCoord.xy/uRes; bool under=!gl_FrontFacing&&uUnderC>.5; float open=1.-uPond; vec2 x=vP.xz;
        float zs=texture2D(tDepth,uv).x; vec3 sp=worldAt(uv,zs); float thick=distance(sp,vP),dv=max(vP.y-sp.y,0.); if(zs>.99999){ thick=600.; dv=60.; }
        // --- normal: swell + three scrolling octaves + ripples + rain
        vec2 wd=normalize(vec2(.83,.55)); float tt=uTime; float sh=mix(1.,smoothstep(-.5,7.,vS.x),open); vec2 dt1=texture2D(tNrmW,x*.043+wd*tt*.013).rg*2.-1.,dt2=texture2D(tNrmW,vec2(x.y,-x.x)*.135+vec2(-.6,.8)*tt*.026).rg*2.-1.,dt3=texture2D(tNrmW,x*.41-wd.yx*tt*.06).rg*2.-1.; dt2=vec2(-dt2.y,dt2.x);
        float ch=mix(uSea.z,.09+.16*uSea.w,uPond); vec2 det=(dt1*.42*mix(1.,.3,uPond)+dt2*.40+dt3*.26*(1.-smoothstep(12.,60.,dist)))*ch*(.30+.70*sh); vec2 sl=vSl.xy+det; float rf=0.;
        if(uRip.w>0.){ vec2 q=(x-uRip.xy)*uRip.z+.5; if(q.x>.01&&q.y>.01&&q.x<.99&&q.y<.99){ const float e=1./${RIP}.; vec4 c=texture2D(tRip,q); sl-=vec2(texture2D(tRip,q+vec2(e,0.)).x-c.x,texture2D(tRip,q+vec2(0.,e)).x-c.x)*${(RIP / RIP_M).toFixed(2)}*1.6; rf=c.z; } }
        if(uRain>.01&&dist<26.) sl+=rain(x)*uRain*.55*(1.-dist/26.);
        vec3 N=normalize(vec3(sl.x,max(.3,1.-vSl.z),sl.y)); float rough=clamp(.05+.0016*dist*ch+.05*uSea.w,.05,.32);
        vec3 lightF=uSunColor*max(uSunDir.y,0.)*uSunVis*.95+uSky*.9;
        if(under){ // seen from below: Snell's window, then mirror of the deep
          vec3 n=-N; vec3 T=refract(-V,n,1.33); float c=max(dot(V,n),0.); vec3 deep=deepCol(reflect(-V,n))*1.15+vec3(.03,.10,.10)*lightF*.35; vec3 col; float F=1.; vec2 of=(uView*vec4(n-vec3(0.,-1.,0.),0.)).xy*.13; vec3 seen=texture2D(tScene,clamp(uv+of,.002,.998)).rgb; if(dot(T,T)>.01){ F=.03+.97*pow(1.-clamp((c-.66)/.34,0.,1.),4.); }
          float sunv=pow(max(dot(normalize(mix(-V,T,.5)),uSunDir),0.),60.)*uSunVis; col=mix(seen,deep*(.8+.5*texture2D(tFoam,x*.11+N.xz*.3).g),F)+uSunColor*sunv*1.2; gl_FragColor=vec4(deepFog(col,-V,dist),1.); return; }
        float NV=max(dot(N,V),.0); 
        // --- refraction, rejecting samples that lie in front of the surface
        vec2 of=(uView*vec4(N-vec3(0.,1.,0.),0.)).xy*min(thick*.35,1.)*.11/(1.+dist*.03); vec2 u2=clamp(uv+of,.001,.999); float z2=texture2D(tDepth,u2).x; vec3 s2=worldAt(u2,z2); if(s2.y>vP.y+.02||z2<gl_FragCoord.z) u2=uv; else { sp=s2; if(z2>.99999){ thick=600.; dv=60.; } else { thick=distance(sp,vP); dv=max(vP.y-sp.y,0.); } }
        vec3 bed=texture2D(tScene,u2).rgb; vec3 sig=mix(SIG,vec3(.55,.30,.42),uPond); if(dv<12.) bed*=1.+caustic(sp,dv)*mix(1.,.4,uPond)*(1.-.6*uSea.w);
        float path=min(thick,dv*1.25+thick*.22); vec3 body=bed*exp(-sig*(path+dv*.35))+mix(inscatter(sig,path)*1.35,vec3(.012,.030,.020)*(1.-exp(-path*.8))*bodyLight(),uPond);
        // light glowing through thin crests
        float crest=max(vS.w*.8,0.)+max(vS.z,0.)*smoothstep(.12,.3,fract(vS.y/6.2831853))*smoothstep(.55,.3,fract(vS.y/6.2831853)); float sss=pow(max(dot(V,-normalize(vec3(uSunDir.x,.0,uSunDir.z))),0.),2.)*.8+.25; body+=vec3(.008,.085,.062)*min(crest,.35)*sss*lightF*open;
        // --- reflection: the mirror picture; where there is none, ray march the depth buffer, then the sky map
        vec3 Nr=normalize(mix(N,vec3(0.,1.,0.),clamp(dist/260.,0.,.55))); vec3 R=reflect(-V,Nr); R.y=abs(R.y)+.015; R=normalize(R); vec3 ref=skyRef(R,rough); float F0=.02+.98*pow(1.-max(dot(Nr,V),0.),5.);
        vec4 mir=vec4(0.),hs=vec4(0.);
      #ifdef MIRROR
        if(uMirOn>.01){ mir=mirrorRef(vP,R,rough,dist); mir.a*=uMirOn; }
      #endif
      #if SSR>0
        if(mir.a<.98&&dist<130.&&F0>.035) hs=trace(vP,R,dist);
      #endif
      #ifdef RTW
        // what neither the mirror nor the screen shows is traced through the scene volumes (core/rt.js), then the sky
        if(uRTW>.5&&max(hs.a,mir.a)<.95&&dist<90.&&F0>.035){ float T; int m; vec3 o=vP+vec3(0.,.12,0.); float t=march(o,R,.4,70.,16,T,m); vec3 lf=PAL[6]*(uSunRad*.45+uAmb*.8); ref=mix(ref,mix(lf,t>0.?haze(shadeHit(o+R*t,m),o+R*t,o):ref,T),smoothstep(90.,60.,dist)); }
      #endif
        ref=mix(mix(ref,hs.rgb,hs.a),mir.rgb,mir.a); F0=mix(F0,.05+.95*pow(1.-max(dot(Nr,V),0.),4.),uPond*mir.a); // Mirror Pond earns its name
        float F=F0; F=mix(F,F*.62,clamp(rough*2.4,0.,1.)); F=min(F,.88);
        vec3 col=mix(body,ref,F);
        // --- sun glitter (GGX) with sparkling micro facets
        { vec3 Ns=normalize(vec3(sl.x+dt3.x*.16*ch,1.-vSl.z,sl.y+dt3.y*.16*ch)); vec3 H=normalize(V+uSunDir); float nh=max(dot(Ns,H),0.),a=max(rough*rough*3.,.0045); float d=nh*nh*(a-1.)+1.; float D=a/(3.14159*d*d); float fh=.02+.98*pow(1.-max(dot(V,H),0.),5.); col+=uSunColor*3.4*uSunVis*min(D*fh*.25/max(NV,.12)*.7,9.)*smoothstep(-.02,.08,uSunDir.y); }
        // --- foam: lace texture revealed by a coverage mask
        float fm=0.; vec2 fuv=x*.21+N.xz*.05; if(uPond<.5){ float u=fract(vS.y/6.2831853),amp=clamp(vS.z*4.2,0.,1.6); float br=vnoise(vec2(x.x+x.y,x.x-x.y)*.075+floor(vS.y/6.2831853)*3.7); br=smoothstep(.28,.72,br+(amp-.8)*.35); float zone=smoothstep(11.,4.,vS.x)*smoothstep(-6.,.5,vS.x); float front=smoothstep(.09,.17,u)*smoothstep(.40,.20,u),trail=smoothstep(.95,.2,u)*smoothstep(.12,.25,u); fm=zone*(front*mix(.25,1.,br)+trail*.46)*min(amp,1.05);
          float edge=exp(-dv*30.)*smoothstep(6.,-1.,vS.x); fm=max(fm,edge*.80); fm=max(fm,exp(-dv*8.)*.36*smoothstep(4.,0.,vS.x)); 
          if(vS.x>4.){ float ct=exp(-thick*2.6)*.75; fm=max(fm,ct); } float cap=smoothstep(.46,.95,vSl.z*1.35+dt1.x*.32+dt2.y*.2+.22*uSea.w)*smoothstep(.75,1.7,uSea.x); fm=max(fm,cap*.95); }
        fm=max(fm,rf*.8); if(fm>.02){ vec4 f1=texture2D(tFoam,fuv+vec2(.004,.007)*tt),f2=texture2D(tFoam,fuv*2.7-vec2(.011,.003)*tt+.4); float l=f1.r*.70+f2.r*.50; float k=smoothstep(1.-fm,1.20-fm*.50,l+.08)*min(1.,fm*2.5); col=mix(col,(lightF*.62)*(.80+.25*f2.b)*(.75+.35*max(dot(N,uSunDir),0.)),clamp(k,0.,.96)); }
        col=mix(texture2D(tScene,uv).rgb,col,smoothstep(0.,.035,dv+max(thick-.4,0.)));
        col=haze(col,vP,cameraPosition); if(dist>620.) col=mix(col,texture2D(tScene,uv).rgb,smoothstep(620.,1010.,dist)); gl_FragColor=vec4(min(col,vec3(40.)),1.); }` }); m.envMap = scene.environment; return m; };
  // ray tracing arrives later than the ocean (after the speed test), so its code is added the first time it is switched on and stays; uRTW turns it off again without a recompile
  ctx.events.on('fx', ({ rt, broken }) => { rtU.uRTW.value = rt ? 1 : 0; if (broken && rtIn) for (const m of [mat, pmat]) { delete m.defines.RTW; m.needsUpdate = true; } if (!rt || rtIn) return; rtIn = true; m0.rtw = rt.glsl.replace('uAmb,uSunRad,uSunDir;', 'uAmb,uSunRad;'); const { uSunDir, ...ru } = rt.uniforms; void uSunDir; for (const [m, p] of [[mat, 0], [pmat, 1]]) { const f = mk(p); m.fragmentShader = f.fragmentShader; Object.assign(m.uniforms, ru, rtU); m.defines.RTW = 1; m.needsUpdate = true; f.dispose(); } });
  const mat = mk(0), mesh = new THREE.Mesh(lod.geometry, mat); mesh.frustumCulled = false; mesh.layers.set(ctx.LAYER.WATER); mesh.name = 'ocean'; mesh.renderOrder = 0; scene.add(mesh);
  const pmat = mk(1), pg = new THREE.CircleGeometry(POND_R, 40).rotateX(-Math.PI / 2), pond = new THREE.Mesh(pg, pmat); pond.position.set(POND.x, POND.level, POND.z); pond.layers.set(ctx.LAYER.WATER); pond.name = 'pond'; scene.add(pond);

  const inPond = (x, z) => Math.hypot(x - POND.x, z - POND.z) < POND_R - 0.4;
  ctx.water = { /** Live water surface height (waves included), -Infinity over dry inland. */ heightAt(x, z) { if (inPond(x, z)) return POND.level + 0.008 * Math.sin(x * 1.7 + G.uTime.value * 1.3); return x * x + z * z > 3600 ? seaHeight(ctx, x, z) : -Infinity; }, splash: addDrop, /** tiling texture, g = caustic net: core/pipeline.js throws it on rocks and trunks near the water */ net: tex.foam.texture };
  ctx.events.on('quality', () => { lod.r0 = ctx.quality.ocean / 144 * 22; for (const m of [mat, pmat]) { m.defines.SSR = ctx.quality.ssr | 0; m.needsUpdate = true; } });
  return { mesh, pond, lod, uniforms: base, common: WATER_COMMON, /* both for underwater.js */ ripple: () => ({ rt: ra, u: rip.u, calm }), timing: { total: performance.now() - t0 }, waveHeight: (x, z) => ctx.water.heightAt(x, z),
    update(dt) {
      seaUpdate(ctx, dt); const c = ctx.camera.position; lod.update(ctx.camera, Math.max(0, Math.abs(c.y))); stepRipples(dt);
      own.uSunVis.value = G.uSunColor.value === env.sunColor ? env.sunVisible * Math.min(1.2, env.sunIntensity / 3.4) : Math.max(0.25, env.sunVisible); /* the weather module already folds intensity into uSunColor */ own.envMap.value = scene.environment; own.uEnvI.value = scene.environmentIntensity ?? 1; if (mat.envMap !== scene.environment) { mat.envMap = pmat.envMap = scene.environment; mat.needsUpdate = pmat.needsUpdate = true; }
      const f = G.uFogColor.value, k = 0.75 + 0.1 * (1 - env.cloud); own.uSky.value.setRGB(f.r * k, f.g * k, f.b * k);
    } };
}
