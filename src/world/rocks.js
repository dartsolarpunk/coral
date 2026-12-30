// Boulders to climb (mesh hugs the ellipsoid collider within ~12 cm), scattered stones and beach finds. Sea stacks and the arch: searocks.js.
import * as THREE from 'three';
import { mergeVertices, mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { height, normal, BOULDERS, SEA_ROCKS, PLACES, SPAWN, pathDistance, shoreR } from './layout.js';
import { createSeaRocks } from './searocks.js';
import { patch } from '../core/shaderlib.js';
import { rng, noise3, fbm3, smoothstep, clamp, lerp } from '../core/util.js';
import { RELIEF, reliefUniform } from '../core/relief.js';
import { groundTextures, TILE, MTILE, NRM_DECODE, texelsRead } from './groundtex.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z), rest = () => new Promise((r) => setTimeout(r));
const ico = new Map(); function sphere(n) { if (!ico.has(n)) { const g = new THREE.IcosahedronGeometry(1, n); g.deleteAttribute('uv'); g.deleteAttribute('normal'); ico.set(n, mergeVertices(g, 1e-4)); } return ico.get(n); }
const facets = (r, n) => Array.from({ length: n }, () => { const v = V(r() * 2 - 1, r() * 2 - 1, r() * 2 - 1).normalize(); return [v.x, v.y, v.z, 0.35 + 0.65 * r()]; });

/** Eroded boulder: worn planar faces, split-off exfoliation sheets, two or three fault cracks. Displacement stays inside [-0.21, +0.06] m of the collider.
 *  aRock = ao, moss, layer (7 = granite with large-scale relief), aFlt = signed metres to the nearest two cracks */
function boulderGeometry(b, n, groundY, moss) {
  const g = sphere(n).clone(), p = g.attributes.position, r = rng(b.seed * 13 + 5), F = facets(r, 46), R = (b.rx + b.ry + b.rz) / 3, a = new Float32Array(p.count * 3), fl = new Float32Array(p.count * 2), c = Math.cos(b.yaw), s = Math.sin(b.yaw), sd = b.seed * 7.7;
  const faults = Array.from({ length: R > 2.6 ? 3 : 2 }, (_, i) => { const t = r() * 6.28, v = V(Math.cos(t), i === 1 ? 1.6 + r() : (r() - 0.5) * 0.7, Math.sin(t)).normalize(); return [v.x, v.y, v.z, (r() - 0.5) * 1.05 * R]; });
  for (let i = 0; i < p.count; i++) { let x = p.getX(i), y = p.getY(i), z = p.getZ(i), cut = 0; for (const f of F) { const d = (x * f[0] + y * f[1] + z * f[2]); const lim = 1 - (0.19 * f[3]) / R; if (d > lim) cut = Math.max(cut, (1 - lim / d) * R); }
    const wx = x * b.rx, wy = y * b.ry, wz = z * b.rz, wv = 0.55 * fbm3(wx * 0.5 + sd, wy * 0.5, wz * 0.5, 4, 8); let f1 = 9, f2 = 9; for (const f of faults) { const d = wx * f[0] + wy * f[1] + wz * f[2] - f[3] + wv; if (Math.abs(d) < Math.abs(f1)) { f2 = f1; f1 = d; } else if (Math.abs(d) < Math.abs(f2)) f2 = d; } fl[i * 2] = f1; fl[i * 2 + 1] = f2;
    const sheet = smoothstep(-0.03, 0.05, noise3(wx * 0.42 + sd, wy * 0.6, wz * 0.42, 12) + 0.15 * noise3(wx * 1.7, wy * 1.7 + sd, wz * 1.7, 13));
    const rib = 1 - 2 * Math.abs(noise3(wx * 0.95 + sd, wy * 1.3 + 4, wz * 0.95, 21)); const wall = 1 - smoothstep(0.45, 0.8, y); /* deeper on the sides: her paws feel up to 22 cm into a wall, on top they should not look afloat */ let d = 0.06 - Math.min(cut, 0.17 + 0.07 * wall) * (0.75 + 0.3 * wall) - 0.065 * sheet - 0.045 * Math.max(0, rib) ** 3 - 0.022 * Math.max(0, 1 - 3 * Math.abs(noise3(wx * 2.6 + sd, wy * 3.4, wz * 2.6, 22))) + 0.04 * fbm3(wx * 0.9 + sd, wy * 0.9, wz * 0.9, 3, 3) - 0.06 * Math.exp(-((f1 / 0.16) ** 2)); d = clamp(d, -0.16 - 0.05 * wall, 0.06);
    const nx = x / b.rx, ny = y / b.ry, nz = z / b.rz, l = 1 / Math.hypot(nx, ny, nz); x = wx + nx * l * d; y = wy + ny * l * d; z = wz + nz * l * d; p.setXYZ(i, x, y, z);
    const gx = b.x + c * x + s * z, gz = b.z - s * x + c * z, up = b.cy + y - groundY(gx, gz); a[i * 3] = clamp(0.30 + 0.70 * smoothstep(-0.1, 0.9 + R * 0.25, up)) * clamp(1.05 + d * 2.2); a[i * 3 + 1] = moss * (0.75 + 0.35 * smoothstep(2.0, 0.2, up)) * (0.7 + 0.5 * sheet); a[i * 3 + 2] = 7; }
  g.setAttribute('aRock', new THREE.BufferAttribute(a, 3)); g.setAttribute('aFlt', new THREE.BufferAttribute(fl, 2)); g.computeVertexNormals(); return g;
}
/** Small stone for instancing (unit size). */
function stoneGeometry(seed, n) { const g = sphere(n).clone(), p = g.attributes.position, r = rng(seed), F = facets(r, 15), a = new Float32Array(p.count * 3), sx = 0.8 + 0.4 * r(), sy = 0.55 + 0.3 * r(); for (let i = 0; i < p.count; i++) { let x = p.getX(i), y = p.getY(i), z = p.getZ(i), k = 1; for (const f of F) { const d = x * f[0] + y * f[1] + z * f[2], lim = 0.62 + 0.24 * (1 - f[3]); if (d > lim) k = Math.min(k, lim / d); } k *= 1 + 0.12 * noise3(x * 1.7 + seed, y * 1.7, z * 1.7, 2); p.setXYZ(i, x * k * sx, y * k * sy, z * k); a[i * 3] = 0.45 + 0.55 * smoothstep(-0.45, 0.25, y); a[i * 3 + 1] = 0.42; a[i * 3 + 2] = 6; } g.setAttribute('aRock', new THREE.BufferAttribute(a, 3)); g.computeVertexNormals(); return g; }

/** Triplanar rock material: granite or cliff layer by vertex, moss on top, lichen-scale macro colour, dark wet base at sea level.
 *  Close up: relief marched along the strongest axis (grain + ledges + the fault cracks, with self-shadowing), crystals at 0.4 mm per texel, rain water in the hollows of flat tops. */
async function rockMaterial(ctx, broken = false, { far = false, plain = false } = {}) { // far: past the metres where relief and grain are drawn; plain: loose stones, which have no faults and are never cliff.
  // broken = pieces of a stone (laser/stone.js): they keep the pattern of the place they came from (aRest, aRn: position and normal in the whole stone, world space); aKind.x 1 = fresh face, aHot = when it was torn open
  const T = await groundTextures(ctx), mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1 }); const U = { uRelief: reliefUniform(ctx), tAlb: { value: T.albedo }, tNrm: { value: T.normal }, tMacro: { value: ctx.terrainMaps?.noise ?? null }, uSunR: ctx.uniforms.uSunDir, uSunC: ctx.uniforms.uSunColor, tHgt: { value: T.height }, tMic: { value: T.micro }, uPud: ctx.puddles?.uniforms.uPud ?? { value: new THREE.Vector4() } };
  const row = () => { const r = ctx.quality.relief; return [clamp(r.pom - 1, 4, 10), clamp(r.shadow, 1, 4), r.micro, r.pom > 8 ? 1 : 0]; }; /* each look here reads two scales on two sides, so fewer of them than on the ground */ let tier = ''; const detail = () => { const t = ctx.quality.key; if (t === tier) return; tier = t; const d = far ? [0, 0, 0, 0] : broken ? [0, 0, row()[2], 0] : row(); mat.defines = { ...mat.defines, POM: d[0], PSH: d[1], MICRO: d[2], EDGE: d[3], THN: texelsRead(T.res, ctx.quality), ...(plain ? { PLAIN: '' } : {}) }; mat.needsUpdate = true; }; detail(); ctx.events.on('quality', detail);
  patch(mat, broken ? 'rockbits' : 'rock', U, (s) => {
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute vec3 aRock; attribute vec2 aFlt; varying vec3 vRk,vRp,vRn; varying vec3 vFl;').replace('#include <project_vertex>', `#include <project_vertex>
      { vec4 q=vec4(transformed,1.); vec3 n=objectNormal;
      #ifdef USE_INSTANCING
        q=instanceMatrix*q; n=mat3(instanceMatrix)*n;
      #endif
        vRp=(modelMatrix*q).xyz; vRn=normalize(mat3(modelMatrix)*n); vRk=aRock; vFl=vec3(aFlt,0.);
      #ifdef USE_INSTANCING
        vFl=vec3(9.,9.,fract(instanceMatrix[3].x*3.71+instanceMatrix[3].z*1.93));
      #endif
      }`);
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\nprecision highp sampler2DArray;
#define QG ${(1 / TILE[6]).toFixed(4)}
uniform sampler2DArray tAlb,tNrm; uniform sampler2D tMacro; uniform vec3 uSunR,uSunC; varying vec3 vRk,vRp,vRn,vFl; vec3 rN; float rR,rO,rSh=1.,rW=-1.,rMir=0.; uniform sampler2DArray tHgt,tMic; uniform vec4 uPud; ${NRM_DECODE}${RELIEF}
      int rAx; vec4 rWob; vec3 rG1,rG2,rP0; vec2 rLod; float rA1,rA2,rFd,rQ=.128;
      vec2 axis(vec3 p){ return rAx==1?p.xz:(rAx==0?p.zy:p.xy); }
      /** crack depth 0..1 at the two faults. f = distances, w = widths */
      vec2 crack(vec2 f,vec2 w,vec2 px){ return smoothstep(w+px,w*.25,abs(f))*step(.004,w)*clamp(w/px,0.,1.); }
      /** relief height in metres above the mesh */
      float elevR(vec3 p){ vec2 a=axis(p); float g=rA1>0.?textureLod(tHgt,vec3(a*QG,6.),rLod.x).r:.6; if(rA2==0.) return (g-.6)*rA1*rFd; float c=textureLod(tHgt,vec3(a*rQ,4.),rLod.y).r; vec3 d=p-rP0; vec2 f=vFl.xy+vec2(dot(d,rG1),dot(d,rG2))+rWob.x+(g-.5)*.16+(c-.5)*.22; vec2 k=crack(f,rWob.yz,vec2(.006)); return ((g-.6)*rA1+(c-.42)*rA2-max(k.x,k.y*.8)*.055)*rFd; }
      float rSt; vec3 rDr,rO0;
      #define ELR(e) elevR(rO0+rDr*(e))
      void bi(float l,vec3 u,vec3 b,vec3 dx,vec3 dy,out vec4 a,out vec3 n,out vec2 ro){ a=vec4(0.); n=vec3(0.); ro=vec2(0.); vec4 c,t; if(b.x>.01){ c=textureGrad(tAlb,vec3(u.zy,l),dx.zy,dy.zy); t=gtN(textureGrad(tNrm,vec3(u.zy,l),dx.zy,dy.zy)); a+=c*b.x; ro+=t.zw*b.x; n+=vec3(0.,t.y,t.x)*b.x; } if(b.y>.01){ c=textureGrad(tAlb,vec3(u.xz,l),dx.xz,dy.xz); t=gtN(textureGrad(tNrm,vec3(u.xz,l),dx.xz,dy.xz)); a+=c*b.y; ro+=t.zw*b.y; n+=vec3(t.x,0.,t.y)*b.y; } if(b.z>.01){ c=textureGrad(tAlb,vec3(u.xy,l),dx.xy,dy.xy); t=gtN(textureGrad(tNrm,vec3(u.xy,l),dx.xy,dy.xy)); a+=c*b.z; ro+=t.zw*b.z; n+=vec3(t.x,t.y,0.)*b.z; } a.rgb*=a.rgb; }`)
      .replace('#include <map_fragment>', `vec3 N=normalize(vRn); vec3 b=pow(abs(N),vec3(5.)); b/=b.x+b.y+b.z; b=max(b-.14,0.); b/=b.x+b.y+b.z; 
#ifdef PLAIN
        const float ly=6.; const bool big=false;
#else
        float ly=vRk.z<5.?4.:6.; bool big=vRk.z>6.5;
#endif
        float q=ly<5.?${(1 / TILE[4]).toFixed(4)}:${(1 / TILE[6]).toFixed(4)}; vec3 dx=dFdx(vRp),dy=dFdy(vRp); vec4 A,M; vec3 n,mn,Q=vRp,Vv=cameraPosition-vRp; vec2 ro,mr; float cd=length(Vv); Vv/=cd; rAx=b.y>b.x&&b.y>b.z?1:(b.x>b.z?0:2); float el=0.;
        vec4 m1=texture2D(tMacro,vRp.xz*.05+vRp.y*.031),m2=texture2D(tMacro,vRp.zy*.17+vRp.x*.13); rWob=vec4((m2.b-.5)*.30,vec2(.034,.022)*smoothstep(.30,.62,vec2(m2.g,m2.r)),0.); rP0=vRp; rG1=rG2=vec3(0.);
        float fp=sqrt(min(dot(dx,dx),dot(dy,dy)));
        if(big){ vec3 r1=cross(dy,N),r2=cross(N,dx); float det=dot(dx,r1); det=abs(det)<1e-9?1e-9:det; rG1=(dFdx(vFl.x)*r1+dFdy(vFl.x)*r2)/det; rG2=(dFdx(vFl.y)*r1+dFdy(vFl.y)*r2)/det; { vec2 gl=vec2(length(rG1),length(rG2)); rWob.yz*=smoothstep(2.1,1.5,gl); rG1/=max(1.,gl.x*.7); rG2/=max(1.,gl.y*.7); } /* a steep gradient = the mesh switches to another fault here */ }
      #if POM > 0
        // relief (core/relief.js): grain, ledges and fault cracks, then their own shadow, which goes on past the walked part
        float conf=smoothstep(.38,.62,max(b.x,max(b.y,b.z)));
        if(cd<uRelief.y&&conf>0.){ float nv=dot(Vv,N),near=smoothstep(uRelief.x,uRelief.x*.58,cd),e=0.; rA1=big?.044:.022; rA2=big?.125:0.; if(ly<5.){ rA1=0.; rA2=.20; rQ=q; } /* sea stacks and the arch: strata */ rLod=max(log2(fp*vec2(QG,rQ)*THN)+.5,0.); rSt=.4*rA1+.45*rA2; float sB=.6*rA1+.40*rA2+(big?.03:0.);
          if(near>0.){ rDr=Vv/max(nv,.25); rFd=near*min(1.,.3+nv*1.4)*conf; rO0=vRp; RELIEF_WALK(ELR,rSt*rFd,-sB*rFd,length(rDr-N*dot(rDr,N))*(rSt+sB)*rFd*(ly<5.?rQ*THN*exp2(-rLod.y):QG*THN*exp2(-rLod.x))*.22,e) Q=vRp+rDr*e; e*=conf/max(rFd,1e-3); rFd=conf; }
          else { rFd=conf; e=elevR(vRp); }
          #if EDGE
            // the outline: near the edge of the stone the view ray only grazes it, and where a crack or hollow is deeper than the graze, the ray gets through
            { vec3 T=Vv-N*nv; float tl=length(T); if(near>.5&&nv<.34&&tl>.1){ T/=tl; vec2 ss=reliefScreen(T,dx,dy,N); float R=clamp(1./max(length(ss.x*dFdx(vRn)+ss.y*dFdy(vRn)),.05),.15,4.); if(elevR(vRp-T*R*nv)<-R*nv*nv*.5-.002) discard; } }
          #endif
          el=e; float nl=dot(N,uSunR); if(nl>.01&&uSunR.y>0.){ float lk=reliefLooks(cd),rise=max(rSt*rFd-e,.0005); rDr=uSunR/max(nl,.16); rO0=Q; rLod+=.5; RELIEF_SUN(ELR,e,lk>1.?rise:rise*.5,lk,rSh) rSh=mix(1.,rSh,smoothstep(uRelief.y,uRelief.y*.6,cd)); } }
      #endif
        bi(ly,Q*q,b,dx*q,dy*q,A,n,ro);
        vec3 col=A.rgb*(.52+.70*m1.r)*(1.-.38*vFl.z); float crk=0.; if(big){ vec4 A2; vec3 n2; vec2 r2; float q2=.128; bi(4.,Q*q2,b,dx*q2,dy*q2,A2,n2,r2); n=n*1.05+n2*1.7; col*=.45+2.6*dot(A2.rgb,vec3(.4)); col=mix(col,A2.rgb*1.15,.30); ro.y*=mix(1.,r2.y,.8); vec3 dq=Q-rP0; vec2 fa=vFl.xy+vec2(dot(dq,rG1),dot(dq,rG2))+rWob.x+(A.a-.5)*.16+(A2.a-.5)*.22; vec2 fw=max(vec2(fp*1.5),vec2(.004)); vec2 ck=crack(fa,rWob.yz,fw); { float e=max(.004,fp); vec2 sl=(crack(fa+e,rWob.yz,fw)-crack(fa-e,rWob.yz,fw))/(2.*e)*vec2(.030,.024); n+=(rG1*sl.x+rG2*sl.y)*smoothstep(30.,9.,cd); } fa=abs(fa); crk=max(ck.x,ck.y*.8); ro.y*=1.-.8*crk; col*=1.-.62*crk; col*=1.-.30*smoothstep(.20,.0,fa.x)*smoothstep(.3,.6,m2.g); } col*=mix(vec3(1.08,.97,.85),vec3(.93,1.,1.05),m1.g); col*=mix(1.,.62,smoothstep(.55,.72,m2.r)*smoothstep(.3,-.4,N.y));
        // moss where water would sit: tops, ledges, hollows
        float ms=clamp((N.y*.75+(m1.b-.5)*1.5+(m2.g-.5)*.8+(A.a-.5)*-.6-.50+.35*(vRk.y-1.)+crk*.25)*3.2,0.,1.)*step(.05,vRk.y)*(vRk.z>6.5||vRk.z<5.?1.:smoothstep(1.3,2.2,vRp.y)); if(ms>.02){ bi(7.,Q*.77,b,dx*.77,dy*.77,M,mn,mr); ms=clamp(ms*1.6+(M.a-.6)*.9*ms*(1.-ms)*4.,0.,1.); vec3 mc=M.rgb*mix(vec3(1.15,.95,.62),vec3(.75,.86,.70),m2.b)*1.05; col=mix(col,mc,ms); n=mix(n,mn*.9,ms); ro=mix(ro,mr,ms); }
        if(ly<5.){ vec4 A2; vec3 n2; vec2 r2; const float q2=.027; bi(4.,vRp*q2,b,dx*q2,dy*q2,A2,n2,r2); n+=n2*1.1*(1.-ms); col*=mix(.45+2.4*dot(A2.rgb,vec3(.4)),1.,ms*.7); ro.y*=mix(1.,r2.y,.7); } // sea stacks: strata you can see from the beach
      #if MICRO > 0
        if(cd<8.){ vec2 up=axis(Q),ux=axis(dx),uy=axis(dy); float ml=ms>.5?4.:3.,mq=ms>.5?${(1 / MTILE[4]).toFixed(4)}:${(1 / MTILE[3]).toFixed(4)},dom=smoothstep(.45,.75,max(b.x,max(b.y,b.z)))*abs(ms*2.-1.),am=ms>.5?.35:.62; vec2 nn=vec2(0.); const mat2 rt=mat2(.8,.6,-.6,.8);
          { float g=mq*.30,f=smoothstep(8.,4.,cd)*dom*.7; vec4 t=textureGrad(tMic,vec3(up*g,ml),ux*g,uy*g); nn+=(t.xy*2.-1.)*f; col*=mix(1.,t.b*2.,am*f); }
          if(cd<3.5){ float f=smoothstep(3.5,1.4,cd)*dom; vec4 t=textureGrad(tMic,vec3(rt*up*mq,ml),rt*ux*mq,rt*uy*mq); nn+=((t.xy*2.-1.)*rt)*f; col*=mix(1.,t.b*2.,am*f)*mix(vec3(1.),mix(vec3(1.08,1.,.88),vec3(.93,1.,1.08),t.a),f*(1.-ms)); ro.x=mix(ro.x,.42,f*(1.-ms)*smoothstep(.62,.8,t.b)); }
          n+=rAx==1?vec3(nn.x,0.,nn.y):(rAx==0?vec3(0.,nn.y,nn.x):vec3(nn,0.)); }
      #endif
        // rain water in the hollows of flat tops
        if(uPud.x>.01&&N.y>.9&&cd<40.&&big){ float hh=(A.a-.6)*.030+(m1.b-.5)*.030; rW=(-.020+.016*uPud.x+.010*uPud.y-hh)*smoothstep(.90,.97,N.y)-(1.-smoothstep(.90,.97,N.y))*.02; col*=1.-.4*smoothstep(-.01,0.,rW); }
        // sea-wet, algae-dark foot
        float wt=smoothstep(.75,.25,vRp.y+(m2.b-.5)*.5); col*=mix(vec3(1.),vec3(.74,.73,.66),wt); rR=mix(ro.x,.38,wt*.8); rO=ro.y*vRk.x; rN=normalize(N+n*.95); if(rW>0.) col*=exp(-rW*vec3(22.,26.,34.)); diffuseColor.rgb*=col*mix(1.,vRk.x,.35);`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor=rR;').replace('#include <normal_fragment_maps>', 'normal=normalize((viewMatrix*vec4(rN,0.)).xyz);\n#include <normal_fragment_maps>')
      .replace('#include <clearcoat_normal_fragment_begin>', 'if(rW>0.){ float wm=smoothstep(0.,.003,rW)*(1.-wxSnow); normal=normalize(mix(normal,(viewMatrix*vec4(0.,1.,0.,0.)).xyz,wm)); roughnessFactor=mix(roughnessFactor,mix(.05,.14,uPud.z),wm); rMir=wm; }\n#include <clearcoat_normal_fragment_begin>')
      .replace('#include <opaque_fragment>', '#include <opaque_fragment>\nif(gl_FragColor.a<=1.) gl_FragColor.a=1.-rMir;')
      .replace('#include <aomap_fragment>', 'reflectedLight.indirectDiffuse*=rO; reflectedLight.indirectDiffuse+=diffuseColor.rgb*uSunC*max(uSunR.y,0.)*(.11+.22*smoothstep(2.6,1.2,vRp.y))*rO*(1.-normalize(vRn).y*.85); reflectedLight.indirectSpecular*=rO; float hz=smoothstep(-.12,.22,dot(normalize(vRn),uSunR)); reflectedLight.directDiffuse*=mix(1.,rO,.35)*hz*rSh; reflectedLight.directSpecular*=mix(rO*rSh,1.,rMir)*hz;');
    if (broken) { s.uniforms.uTime = ctx.uniforms.uTime; s.vertexShader = s.vertexShader.replace('attribute vec3 aRock;', 'attribute vec3 aRock,aRest,aRn; attribute vec2 aKind; attribute float aHot; varying vec3 vNc,vNow; varying vec2 vBr;').replace('vRk=aRock;', 'vRk=aRock; vNow=vRp; vNc=vRn; vRp=aRest; vRn=aRn; vBr=vec2(aKind.x,aHot);');
      s.fragmentShader = s.fragmentShader.replace('varying vec3 vRk,', 'uniform float uTime; varying vec3 vNc,vNow; varying vec2 vBr; varying vec3 vRk,').replace('cameraPosition-vRp', 'cameraPosition-vNow').replace('uPud.x>.01', 'uPud.x>9.').replace('diffuseColor.rgb*=col*mix(1.,vRk.x,.35);', `{ float fr=step(.5,vBr.x); vec4 g1=texture2D(tMacro,vec2(dot(vRp,vec3(1.9,.7,2.3)),dot(vRp,vec3(-1.2,2.1,.8)))*1.7); float g=dot(A.rgb,vec3(.33)); vec3 fc=mix(A.rgb,vec3(g),.45)*(.80+.40*m1.b)+vec3(.006)+vec3(.16)*smoothstep(.70,.86,g1.g)*step(.4,g1.r)-vec3(.05)*smoothstep(.35,.2,g1.b); col=mix(col,fc,fr); rR=mix(rR,.86-.3*smoothstep(.70,.86,g1.g),fr); rO=mix(rO,mix(1.,ro.y,.6),fr); diffuseColor.rgb*=col*mix(1.,vRk.x,.35*(1.-fr)); vec3 Nc=normalize(vNc),w=cross(N,Nc),v=N+n*mix(.95,1.5,fr); float c1=1.+dot(N,Nc); if(c1>.02) rN=normalize(v+cross(w,v)+cross(w,cross(w,v))/c1); else rN=Nc; }`)
        .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n{ float t=max(uTime-vBr.y,0.), h=exp(-t*.55)*step(.5,vBr.x)*(.35+1.1*texture2D(tMacro,vRp.xz*.9+vRp.y*.7).r); totalEmissiveRadiance+=vec3(1.,.15,.015)*h*h*4.2+vec3(1.,.5,.16)*pow(h,5.)*6.; }').replaceAll('normalize(vRn).y', 'normalize(vNc).y').replace('dot(normalize(vRn),uSunR)', 'dot(normalize(vNc),uSunR)'); }
  }); return ctx.weatherize(mat);
}

/** Patch for small finds: `code` sets bH (bump height in metres), bR (roughness) and may tint diffuseColor; the normal follows from the height by screen-space derivatives. */
const bumped = (code) => (s) => { s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vTu; varying vec3 vLp;').replace('#include <begin_vertex>', `#include <begin_vertex>
        vTu=uv; vLp=position;`);
  s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec2 vTu; varying vec3 vLp; float bH=0.,bR=.8;').replace('#include <map_fragment>', code).replace('#include <roughnessmap_fragment>', 'float roughnessFactor=bR;')
    .replace('#include <normal_fragment_maps>', `{ vec3 p=-vViewPosition,dx=dFdx(p),dy=dFdy(p),r1=cross(dy,normal),r2=cross(normal,dx); float det=dot(dx,r1); vec3 g=sign(det)*(dFdx(bH)*r1+dFdy(bH)*r2); normal=normalize(abs(det)*normal-g*smoothstep(12.,4.,length(p))); }\n#include <normal_fragment_maps>`); };

/** Many small meshes of a few shapes, refilled into two instanced LODs around the camera. */
class Scatter {
  constructor(ctx, geos, mats, list, { far = 90, near = 18, shadow = true } = {}) { this.ctx = ctx; this.far = far; this.near = near; this.list = list; this.sets = geos.map((lods, k) => { const n = list.filter((q) => q.k === k).length; return lods.map((g, l) => { const m = new THREE.InstancedMesh(g, Array.isArray(mats) ? mats[l] : mats, Math.max(1, n)); m.count = 0; m.frustumCulled = false; m.castShadow = shadow && l === 0; m.receiveShadow = true; m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); ctx.scene.add(m); return m; }); }); this.p = V(1e9, 0, 0); this.d = V(0, 0, 0); this._d = V(0, 0, 0); }
  update() { const cam = this.ctx.camera, d = cam.getWorldDirection(this._d); if (this.p.distanceToSquared(cam.position) < 0.8 && this.d.dot(d) > 0.995) return; this.p.copy(cam.position); this.d.copy(d); const cosv = Math.cos(Math.min(1.5, (cam.fov * Math.PI / 360) * Math.max(1, cam.aspect) * 1.25 + 0.12)), far = this.far * this.ctx.quality.far; for (const s of this.sets) for (const m of s) m.count = 0;
    for (const q of this.list) { const x = q.x - this.p.x, y = q.y - this.p.y, z = q.z - this.p.z, l = Math.hypot(x, y, z), lim = far * Math.min(1.6, 0.25 + q.s * 2.2); if (l > lim) continue; if (l > 9 && (x * d.x + y * d.y + z * d.z) / l < cosv) continue; const set = this.sets[q.k], m = set[l > this.near && set[1] ? 1 : 0]; m.instanceMatrix.array.set(q.m, m.count++ * 16); }
    for (const s of this.sets) for (const m of s) { m.visible = m.count > 0; m.instanceMatrix.needsUpdate = true; } }
}

export async function createRocks(ctx) {
  const t0 = performance.now(), { scene, physics, camera } = ctx, mat = await rockMaterial(ctx), matFar = await rockMaterial(ctx, false, { far: true }), loose = await rockMaterial(ctx, false, { plain: true }), looseFar = await rockMaterial(ctx, false, { plain: true, far: true }), gy = ctx.terrainMaps?.heightAt ?? height, boulders = [], cs = (v) => Math.max(0.05, v);
  for (const b of [...BOULDERS, ...SEA_ROCKS]) {
    const c = V(b.x, height(b.x, b.z) + b.ry * (1 - b.sink * 2), b.z), q = new THREE.Quaternion().setFromAxisAngle(V(0, 1, 0), b.yaw), R = (b.rx + b.ry + b.rz) / 3, moss = b.id === 'rock16' || b.id === 'rock17' || b.id.startsWith('sea') ? 0 : 1; const B = { ...b, cy: c.y };
    const n = Math.round(clamp(R * 7.5, 11, 30)); const lods = [n, Math.max(5, n >> 1), 4].map((k) => boulderGeometry(B, k, gy, moss)); const m = new THREE.Mesh(lods[0], mat); m.position.copy(c); m.quaternion.copy(q); m.castShadow = m.receiveShadow = true; m.name = b.id; scene.add(m); ctx.touch?.addMesh(m, 'rock'); boulders.push({ m, lods, R, l: 0 });
    physics.addStatic({ type: 'ellipsoid', c, radii: V(b.rx, b.ry, b.rz), q }, { climbable: true, tag: 'rock', ref: b }); if (boulders.length % 4 === 0) await rest();
  }

  // --- scattered stones
  const r = rng(909), list = [], o = new THREE.Object3D(), clear = (x, z, m) => pathDistance(x, z) > m && Math.hypot(x - SPAWN.x, z - SPAWN.z) > 5 && Math.hypot(x - PLACES.yard.x, z - PLACES.yard.z) > 12;
  const put = (arr, k, x, z, s, sink = 0.3, up = 0.35) => { const y = height(x, z), n = normal(x, z, 0.5); o.position.set(x, y + s * (0.30 - sink * 0.9), z); o.up.set(0, 1, 0); o.quaternion.setFromUnitVectors(V(0, 1, 0), V(n[0], n[1], n[2]).lerp(V(0, 1, 0), 1 - up).normalize()); o.rotateY(r() * 6.28); o.rotateX((r() - 0.5) * 0.6); o.scale.setScalar(s); o.updateMatrix(); const e = { k, x, y, z, s, m: o.matrix.elements.slice() }; arr.push(e); return e; };
  const solid = (e) => { if (e.s < 0.42) return; physics.addStatic({ type: 'sphere', c: V(e.x, e.y - e.s * 0.05, e.z), r: e.s * 0.62 }, { tag: 'rock', rough: true /* instanced: no fine contact mesh */, climbable: e.s > 0.75, ref: { id: 'stone' + list.length } }); }; // the big ones are too high to hop, so she can climb them
  for (const b of BOULDERS) { const n = 5 + Math.round(b.rx * 2.6); for (let i = 0; i < n; i++) { const a = r() * 6.28, k = 0.92 + r() * r() * 0.8, c = Math.cos(b.yaw), s = Math.sin(b.yaw), ex = Math.cos(a) * b.rx * k * 0.95, ez = Math.sin(a) * b.rz * k * 0.95, x = b.x + c * ex + s * ez, z = b.z - s * ex + c * ez; if (clear(x, z, 1.5)) solid(put(list, i % 3, x, z, 0.12 + 0.62 * r() ** 1.7 * Math.min(1.7, b.rx / 2.2), 0.24)); } }
  for (let i = 0; i < 900; i++) { const a = r() * 6.28, d = 6 + r() * 16, x = PLACES.lookout.x + Math.cos(a) * d, z = PLACES.lookout.z + Math.sin(a) * d, ny = normal(x, z, 1)[1]; if (ny > 0.92 || ny < 0.76 || r() > 0.32 || !clear(x, z, 2.6)) continue; solid(put(list, i % 3, x, z, 0.1 + 0.75 * r() ** 2.6, 0.34)); }
  for (let i = 0; i < 26; i++) { const a = r() * 6.28, R0 = shoreR(a), c0 = 3 + r() * 5; for (let j = 0; j < 11; j++) { const s = R0 + (r() - 0.62) * c0 * 1.6, a2 = a + (r() - 0.5) * c0 / R0 * 1.5, x = Math.cos(a2) * s, z = Math.sin(a2) * s; if (clear(x, z, 2)) put(list, j % 3, x, z, 0.05 + 0.24 * r() ** 2.4, 0.3, 1); } }
  for (let i = 0; i < 90; i++) { const a = r() * 6.28, d = 12.2 + r() * 3.2, x = PLACES.pond.x + Math.cos(a) * d, z = PLACES.pond.z + Math.sin(a) * d; if (clear(x, z, 1.6)) solid(put(list, i % 3, x, z, 0.07 + 0.42 * r() ** 2.4, 0.32)); }
  for (let i = 0; i < 130; i++) { const a = r() * 6.28, d = r() * 90, x = Math.cos(a) * d, z = Math.sin(a) * d; if (clear(x, z, 1.4) && height(x, z) > 2.2) put(list, i % 3, x, z, 0.06 + 0.3 * r() ** 3, 0.36); }
  for (let i = 0; i < 36; i++) r(); // the rocks in the shallows used to be made here; they are climbable now (layout.SEA_ROCKS). Keeps the shells and driftwood below where they were
  const stones = new Scatter(ctx, [11, 12, 13].map((s) => [stoneGeometry(s, 3), stoneGeometry(s, 1)]), [loose, looseFar], list, { far: 80, near: 14 }); await rest();

  // --- shells, starfish, driftwood on the sand
  const tint = (g, fn) => { const p = g.attributes.position, c = new Float32Array(p.count * 3); for (let i = 0; i < p.count; i++) c.set(fn(p.getX(i), p.getY(i), p.getZ(i)), i * 3); g.setAttribute('color', new THREE.BufferAttribute(c, 3)); return g; };
  const fan = (() => { const g = new THREE.PlaneGeometry(1, 1, 18, 8), p = g.attributes.position; for (let i = 0; i < p.count; i++) { const a = (p.getX(i)) * 2.5, t = p.getY(i) + 0.5, R = t * (1 + 0.05 * Math.cos(a * 18)); p.setXYZ(i, Math.sin(a) * R, 0.42 * Math.sin(t * 2.2) * (1 - 0.35 * a * a / 1.5) + 0.05 * t * Math.cos(a * 18), Math.cos(a) * R - 0.4); } g.computeVertexNormals(); return tint(g, (x, y, z) => { const t = Math.hypot(x, z + 0.4), b = 0.5 + 0.5 * Math.sin(t * 22); return [lerp(0.86, 0.72, b), lerp(0.62, 0.36, b), lerp(0.48, 0.27, b)]; }); })();
  const spire = (() => { const pts = []; for (let i = 0; i <= 26; i++) { const t = i / 26; pts.push(new THREE.Vector2(0.3 * (1 - t) ** 0.85 * (1 + 0.16 * Math.sin(t * 44)) + 0.004, t * 1.5 - 0.6)); } const g = new THREE.LatheGeometry(pts, 14); g.rotateZ(Math.PI / 2 - 0.12); return tint(g, (x) => { const b = 0.5 + 0.5 * Math.sin(x * 29); return [lerp(0.80, 0.55, b), lerp(0.70, 0.36, b), lerp(0.56, 0.22, b)]; }); })();
  const star = (() => { const g = new THREE.CircleGeometry(1, 60).rotateX(-Math.PI / 2), G = [g]; const m = new THREE.RingGeometry(0.001, 1, 50, 6).rotateX(-Math.PI / 2), p = m.attributes.position; for (let i = 0; i < p.count; i++) { const x = p.getX(i), z = p.getZ(i), a = Math.atan2(z, x), t = Math.hypot(x, z), k = 0.30 + 0.70 * Math.pow(Math.abs(Math.cos(a * 2.5)), 2.6); p.setXYZ(i, x * k, 0.20 * (1 - t * t) * (0.6 + 0.4 * k) + 0.02 * Math.sin(t * 40) * (1 - t), z * k); } m.computeVertexNormals(); G.length = 0; return tint(m, (x, y, z) => { const b = 0.5 + 0.5 * Math.sin(Math.hypot(x, z) * 34); return [lerp(0.80, 0.55, b), lerp(0.26, 0.12, b), lerp(0.10, 0.05, b)]; }); })();
  const small = []; for (let i = 0; i < 150; i++) { const a = r() < 0.4 ? Math.PI / 2 - 0.16 + (r() - 0.5) * 0.7 : r() * 6.28, d = shoreR(a) - 1.8 - r() * r() * 9, x = Math.cos(a) * d, z = Math.sin(a) * d, k = i % 5 === 0 ? 2 : i % 2; put(small, k, x, z, k === 2 ? 0.075 + r() * 0.05 : 0.03 + r() * 0.035, 0.36, 1); }
  const shellMat = ctx.weatherize(patch(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.42, side: THREE.DoubleSide }), 'shell', {}, bumped('float q=length(vLp.xz*vec2(1.,1.)+vec2(0.,.4)); float ln=vnoise(vec2(q*38.,vLp.y*9.)),pr=vnoise(vLp.xz*70.+vLp.y*31.); bH=(ln*.7+pr*.3)*.0011; diffuseColor.rgb*=.74+.52*ln; bR=.30+.45*pr;'))); const shells = new Scatter(ctx, [[fan], [spire], [star]], shellMat, small, { far: 60, shadow: false });
  const logs = []; const drift = (seed) => { const q = rng(seed), pts = []; for (let i = 0; i <= 6; i++) pts.push(V((i / 6 - 0.5) * 2, 0.10 * Math.sin(i * 1.1 + seed) + 0.05 * q(), 0.22 * Math.sin(i * 0.8 + seed * 2))); const tube = (pp, len, r0) => { const g = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pp), len, 1, 9), p = g.attributes.position, c = new THREE.CatmullRomCurve3(pp); for (let i = 0; i <= len; i++) { const t = i / len, k = c.getPointAt(t), rr = r0 * Math.pow(Math.sin(Math.PI * clamp(t * 0.86 + 0.07)), 0.42) * (1 - 0.35 * t); for (let j = 0; j <= 9; j++) { const n = i * 10 + j, w = rr * (1 + 0.22 * noise3(t * 5, Math.cos(j * 0.698) * 2, Math.sin(j * 0.698) * 2 + seed, 3)); p.setXYZ(n, k.x + (p.getX(n) - k.x) * w, k.y + (p.getY(n) - k.y) * w, k.z + (p.getZ(n) - k.z) * w); } } g.computeVertexNormals(); return g; }; const m = pts[4]; return mergeGeometries([tube(pts, 26, 0.075), tube([m.clone(), m.clone().add(V(0.16, 0.16, 0.1)), m.clone().add(V(0.4, 0.30, 0.16))], 9, 0.04), tube([pts[2].clone(), pts[2].clone().add(V(-0.1, 0.09, -0.16)), pts[2].clone().add(V(-0.22, 0.12, -0.36))], 8, 0.032)]); };
  for (let i = 0; i < 13; i++) { const a = [1.2, 1.75, 1.95, 0.7, 0.2, -0.4, -0.9, -1.5, -2.1, -2.6, 3.0, 2.6, 2.3][i], d = shoreR(a) - 3.2 - r() * 6, x = Math.cos(a) * d, z = Math.sin(a) * d, L = 0.7 + r() * 0.9; if (!clear(x, z, 2)) continue; const e = put(logs, i % 2, x, z, L, 0.36, 1); if (L > 0.95) { const M = new THREE.Matrix4().fromArray(e.m), A = V(-0.8, 0, 0).applyMatrix4(M), B = V(0.7, 0, 0).applyMatrix4(M); physics.addStatic({ type: 'capsule', a: A, b: B, r: 0.07 * L }, { tag: 'wood' }); } }
  const woodMat = ctx.weatherize(patch(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.88 }), 'drift', {}, bumped('float gr=vnoise(vec2(vTu.x*14.,vTu.y*46.))*.6+vnoise(vec2(vTu.x*60.,vTu.y*110.))*.4,ckk=smoothstep(.34,.22,vnoise(vec2(vTu.x*6.,vTu.y*30.)+9.)),fi=vnoise(vec2(vTu.x*30.,vTu.y*260.)); diffuseColor.rgb*=mix(vec3(.30,.245,.19),vec3(.60,.55,.48),gr)*(1.-.6*ckk)*(.82+.36*fi); bH=gr*.0035+fi*.0011-ckk*.007; bR=.93-.18*gr;')));
  const wood = new Scatter(ctx, [[drift(3)], [drift(8)]], woodMat, logs, { far: 110 }); await rest();

  const sea = await createSeaRocks(ctx, mat); // tall islets offshore

  const removeBoulder = (b) => { b.gone = true; b.m.visible = false; scene.remove(b.m); boulders.splice(boulders.indexOf(b), 1); }, removeStone = (e) => { const i = list.indexOf(e); if (i >= 0) list.splice(i, 1); stones.p.set(1e9, 0, 0); }, scattered = (x, z) => list.find((e) => Math.abs(e.x - x) < 0.01 && Math.abs(e.z - z) < 0.01), pebble = (p) => { let k = null, bd = 1e9; for (const e of list) { const d = Math.hypot(e.x - p.x, e.y - p.y, e.z - p.z); if (d < e.s * 0.7 && d < bd) { bd = d; k = e; } } return k; };
  const bits = await rockMaterial(ctx, true);
  return { bits, removeBoulder, removeStone, scattered, pebble, boulders, stones, sea, timing: { total: performance.now() - t0 }, stats: () => ({ stones: list.length }),
    update() { const c = camera.position, f = ctx.quality.far; for (const b of boulders) { const d = c.distanceTo(b.m.position) - b.R, l = d < 13 * f ? 0 : d < 42 * f ? 1 : 2; if (l !== b.l) { b.l = l; b.m.geometry = b.lods[l]; } const M = d > Math.max(9.5, ctx.relief.value.y) ? matFar : mat; if (b.m.material !== M && (b.m.material === mat || b.m.material === matFar)) b.m.material = M; } stones.update(); shells.update(); wood.update(); sea.update(); } };
}
