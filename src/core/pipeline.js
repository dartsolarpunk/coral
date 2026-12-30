// Frame pipeline (WebGL2):
//  1. layer 0: opaque + alpha-tested world into an HDR target with depth
//  2. ray-traced sky light, sun shadows and reflections (core/rt.js, when quality.rt > 0) and contact shading (core/ao.js, on every setting), then copy colour+depth into the final target
//  3. layer 1: water and glass. Their shaders may read tScene (what is behind) and tDepth to refract and ray-march reflections
//  4. layer 2: soft particles, mist, light shafts, fireflies (blended)
//  5. post: bloom, marched fog and sun shafts (core/vol.js, when quality.vol > 0; else screen-space shafts), slow eye adaptation, local exposure, colour grade, AgX tone map, FXAA
import * as THREE from 'three';
import { clamp, damp } from './util.js';
import { HAZE } from './shaderlib.js';
import { RayTracer, UNPACK } from './rt.js';
import { Volumetrics } from './vol.js';
import { createReady } from './ready.js';
import { createAO, AO_AT } from './ao.js';

export const LAYER = { OPAQUE: 0, WATER: 1, FX: 2 };
const VS = 'varying vec2 vUv; void main(){ vUv=uv; gl_Position=vec4(position.xy,0.,1.); }';

export class Pipeline {
  constructor(ctx) {
    this.ctx = ctx; const r = ctx.renderer; r.autoClear = false; r.info.autoReset = false; this.scale = 1; this.fps = 60; this._t = 0; this._vain = 0; this._want = 1; this.exposure = 1; this.grade = { tint: new THREE.Vector3(1, 1, 1), sat: 1.08, contrast: 1.05, vignette: 0.22, underwater: 0, flash: 0, heat: 0, local: 0.52, crisp: 0.5, dim: 0.68 };
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2)); this.quad.frustumCulled = false; this.qs = new THREE.Scene(); this.qs.add(this.quad); this.qc = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    /** Shared by every water/glass/particle shader. Spread into your material's uniforms: {...ctx.pipeline.uniforms} (same objects, never clone). */
    this.uniforms = { tScene: { value: null }, tDepth: { value: null }, uRes: { value: new THREE.Vector2() }, uNear: { value: 0.1 }, uFar: { value: 1000 }, uProj: { value: new THREE.Matrix4() }, uInvProj: { value: new THREE.Matrix4() }, uView: { value: new THREE.Matrix4() }, uInvView: { value: new THREE.Matrix4() } };
    const m = (fs, u, extra = {}) => new THREE.ShaderMaterial({ vertexShader: VS, fragmentShader: fs, uniforms: u, depthTest: false, depthWrite: false, toneMapped: false, defines: {}, ...extra });
    this.ao = createAO(this, m); // contact shading, on every setting
    this.mCopy = m(`precision highp float; precision highp sampler2D; ${HAZE} varying vec2 vUv; uniform sampler2D tScene,tDepth; uniform mat4 uProj,uInvProj,uInvView; uniform vec2 uAO; ${AO_AT}
 ${UNPACK}
      #ifdef RT
        uniform sampler2D tGI,tRG,tRefl; uniform sampler2D tNet; uniform vec3 uAmb,uAmbD,uSunRad; uniform float uDbg,uTimeC,uDiv; //GROUND
        vec3 rtOctD(vec2 e){ vec3 n=vec3(e.x,1.-abs(e.x)-abs(e.y),e.y); if(n.y<0.) n.xz=(1.-abs(n.zx))*vec2(n.x>=0.?1.:-1.,n.z>=0.?1.:-1.); return normalize(n); }
        float rtZ(float d){ return uProj[3][2]/(d*2.-1.+uProj[2][2]); }
        /** Sunlight thrown up by the water onto rocks, trunks and undersides near it, broken into moving nets. */
        vec3 glints(vec3 p,vec3 N){ vec2 b=p.xz-vec2(30.,12.); float wl=dot(b,b)<520.?3.1:0., h=p.y-wl; if(h<.04||h>8.||uSunDir.y<.05) return vec3(0.); vec3 L=vec3(uSunDir.x,-uSunDir.y,uSunDir.z); float nl=dot(N,L), t=h/uSunDir.y; if(nl<.01||t>22.) return vec3(0.); vec2 q=p.xz+L.xz*t; float on=smoothstep(.03,.35,wl-terrainH(q)); if(on<.01) return vec3(0.);
          float lod=1.2+h*.35, a=textureLod(tNet,q*.23+vec2(.021,.013)*uTimeC,lod).g, k=textureLod(tNet,vec2(q.y,-q.x)*.29+vec2(-.017,.019)*uTimeC+.3,lod).g, c=min(a,k); return uSunRad*nl*on*(c*c*9.+c*.4)*min(.14+4.*pow(1.-uSunDir.y,4.),1.2)*smoothstep(8.,2.,h)*smoothstep(22.,10.,t); }
        /** traced light, joined at full resolution: the four half-size pixels around this one, weighted by how well their depth fits */
        vec3 traced(vec3 c,float a,float d,vec3 wp){ float z=rtZ(d); vec2 S=vec2(textureSize(tRG,0)),f=gl_FragCoord.xy/uDiv-.5; ivec2 i=ivec2(floor(f)),M=ivec2(S)-1; f-=vec2(i); vec4 G=vec4(0.),R=vec4(0.),B=vec4(1e6,0.,0.,0.); float w=0.; vec3 sg=unpackA(a);
          for(int k=0;k<4;k++){ ivec2 o=ivec2(k&1,k>>1),j=clamp(i+o,ivec2(0),M); vec4 g=texelFetch(tRG,j,0); float dz=abs(g.x-z)/z,e=((o.x==1?f.x:1.-f.x)*(o.y==1?f.y:1.-f.y)+.02)/(.004+dz); if(e>B.w){ B=vec4(dz,g.yz,e); } G+=texelFetch(tGI,j,0)*e; w+=e; }
          G/=w; vec3 E=G.rgb/(1.-.5*(1.-min(G.rgb,vec3(1.)))); // light keeps bouncing after the one traced bounce
          { vec3 N=rtOctD(B.yz); vec3 had=mix(uAmbD,vec3(1.),smoothstep(-1.,1.,N.y)); E=sg.z>.5?mix(vec3(1.),E,.6):E/had; E*=smoothstep(-.02,.12,dot(E,vec3(.33)))*.96+.04; } // the material was lit by open sky above and plain ground below: swap that for what the rays found. Leaves keep part of their own
          float s=sg.x; { vec3 N=rtOctD(B.yz); if(sg.z<.5) E+=glints(wp,N)/(uAmb*mix(uAmbD,vec3(1.),smoothstep(-1.,1.,N.y))); } c*=s*G.a+(1.-s)*E;
          if(sg.y>.05&&z<90.&&B.x<.03){ vec3 N=rtOctD(B.yz),V=normalize(uInvView[3].xyz-wp); float ro=.5*(1.-sg.y),nv=max(dot(N,V),0.); float sp=1.5+ro*7.; for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){ vec4 q=texture2D(tRefl,(gl_FragCoord.xy/uDiv+vec2(x,y)*sp*.5)/S); R+=q*q.a; }
            if(R.a>.01){ vec4 r4=ro*vec4(-1.,-.0275,-.572,.022)+vec4(1.,.0425,1.04,-.04); float a4=min(r4.x*r4.x,exp2(-9.28*nv))*r4.x+r4.y; float F=.04*(-1.04*a4+r4.z)+1.04*a4+r4.w; c=max(c+R.rgb/R.a*F*smoothstep(.05,.2,sg.y),c*.15); } }
          if(uDbg>.5) return uDbg<1.5?G.rgb*.5:uDbg<2.5?vec3(G.a):uDbg<3.5?abs(R.rgb)/max(R.a,.01):uDbg<4.5?vec3(sg.x,sg.y,0.):rtOctD(texelFetch(tRG,i,0).yz)*.5+.5; return c; }
      #endif
      void main(){ vec4 c=texture2D(tScene,vUv); float z=texture2D(tDepth,vUv).x; vec3 o=clamp(c.rgb,vec3(0.),vec3(60.)); // never below black: the log in the exposure step would turn one such pixel into a black square
        if(z<.999999){ vec4 q=uInvProj*vec4(vec3(vUv,z)*2.-1.,1.); vec3 wp=(uInvView*vec4(q.xyz/q.w,1.)).xyz;
      #ifdef RT
          if(z<.9997) o=traced(o,c.a,z,wp);
      #endif
          if(uAO.x>0.&&z<.9997){ float a=aoAt(vUv,uProj[3][2]/(z*2.-1.+uProj[2][2])),s=.4; if(uAO.y<.5){ vec3 g=unpackA(c.a); s=g.x; a=mix(a,1.,g.z*.4); } a=mix(1.,.12+.88*a,uAO.x); o*=mix(a,1.,s*.75); } // skylight loses what the corner hides, less so for leaves, which light shines through; sunlight has its own shadows and gives up a quarter of that
          o=haze(o,wp,uInvView[3].xyz); } gl_FragColor=vec4(o,1.); gl_FragDepth=z; }`,
      { uProj: this.uniforms.uProj, uInvProj: this.uniforms.uInvProj, uInvView: this.uniforms.uInvView, uFogColor: ctx.uniforms.uFogColor, uFogDensity: ctx.uniforms.uFogDensity, uSunDir: ctx.uniforms.uSunDir, uSunColor: ctx.uniforms.uSunColor, tScene: this.uniforms.tScene, tDepth: this.uniforms.tDepth, ...this.ao.uniforms, uAO: { value: new THREE.Vector2() }, tGI: { value: null }, tRG: { value: null }, tRefl: { value: null }, uAmb: ctx.uniforms.uAmbient, uAmbD: ctx.uniforms.uAmbDown, uSunRad: ctx.uniforms.uSunRad, uTimeC: ctx.uniforms.uTime, tNet: { value: null }, uDbg: { value: 0 }, uDiv: { value: 2 } }, { depthTest: true, depthWrite: true, depthFunc: THREE.AlwaysDepth });
    this.mBright = m(`varying vec2 vUv; uniform sampler2D t; uniform vec2 px; void main(){ vec3 c=vec3(0.); for(int x=0;x<2;x++)for(int y=0;y<2;y++) c+=clamp(texture2D(t,vUv+(vec2(x,y)-.5)*px).rgb,vec3(0.),vec3(12.)); c*=.25; float l=max(c.r,max(c.g,c.b)); gl_FragColor=vec4(c*smoothstep(.9,2.2,l),1.); }`, { t: { value: null }, px: { value: new THREE.Vector2() } });
    this.mDown = m(`varying vec2 vUv; uniform sampler2D t; uniform vec2 px; void main(){ vec3 c=texture2D(t,vUv).rgb*4.; c+=texture2D(t,vUv+px).rgb+texture2D(t,vUv-px).rgb+texture2D(t,vUv+vec2(px.x,-px.y)).rgb+texture2D(t,vUv+vec2(-px.x,px.y)).rgb; gl_FragColor=vec4(c/8.,1.); }`, { t: { value: null }, px: { value: new THREE.Vector2() } });
    this.mUp = m(`varying vec2 vUv; uniform sampler2D t; uniform vec2 px; void main(){ vec3 c=vec3(0.); c+=texture2D(t,vUv+vec2(-px.x*2.,0)).rgb+texture2D(t,vUv+vec2(px.x*2.,0)).rgb+texture2D(t,vUv+vec2(0,px.y*2.)).rgb+texture2D(t,vUv+vec2(0,-px.y*2.)).rgb; c+=2.*(texture2D(t,vUv+px).rgb+texture2D(t,vUv-px).rgb+texture2D(t,vUv+vec2(px.x,-px.y)).rgb+texture2D(t,vUv+vec2(-px.x,px.y)).rgb); gl_FragColor=vec4(c/12.,1.); }`, { t: { value: null }, px: { value: new THREE.Vector2() } }, { blending: THREE.AdditiveBlending, transparent: true });
    this.mRays = m(`varying vec2 vUv; uniform sampler2D tDepth,t; uniform vec3 uSun; void main(){ vec2 d=(uSun.xy-vUv)/20.*.85; vec2 u=vUv+d*fract(52.98*fract(dot(gl_FragCoord.xy,vec2(.067,.0058)))); float s=0.,w=1.; for(int i=0;i<20;i++){ if(u.x>0.&&u.x<1.&&u.y>0.&&u.y<1.) s+=step(.99999,texture2D(tDepth,u).x)*w*smoothstep(.75,0.,distance(u,uSun.xy)); u+=d; w*=.95; } gl_FragColor=vec4(vec3(s/14.*uSun.z),1.); }`, { tDepth: this.uniforms.tDepth, t: { value: null }, uSun: { value: new THREE.Vector3() } });
    this.mOut = m(`varying vec2 vUv; uniform sampler2D t,tBloom,tRays,tDepth; uniform vec2 px; uniform float uSharp,uPunch,uHeat,uExp,uSat,uCon,uVig,uUnder,uFlash,uTime,uRays; uniform vec3 uTint,uSunCol;
      #ifdef VOL
        uniform sampler2D tVol; uniform float uVolOff; uniform vec2 uVolPx; uniform vec3 uFogC,uSunRadC; uniform mat4 uProj;
        /** the marched fog is a quarter of the size: take the texels whose depth fits */
        vec4 volAt(vec2 u){ float d=texture2D(tDepth,u).x,z=min(uProj[3][2]/(d*2.-1.+uProj[2][2]),300.); vec2 f=u*uVolPx-.5; vec2 i=floor(f); f-=i; vec4 A=vec4(0.); float w=0.; for(int k=0;k<4;k++){ vec2 o=vec2(k&1,k>>1); vec4 q=texture2D(tVol,(i+o+.5)/uVolPx); float e=(mix(1.-f.x,f.x,o.x)*mix(1.-f.y,f.y,o.y)+.03)/(.03+abs(q.a-z)/z); A+=q*e; w+=e; } return A/w; }
      #endif
      uniform sampler2D tEye,tLoc,tLoc2; uniform vec2 uLocPx; uniform float uLocal,uCrisp,uPow,uSatLo;
      /** Local exposure, the way an eye reads a scene: how bright is it around here, close by (x, about 12 pixels) and in the wider surroundings (y, about 90), counting only neighbours of similar brightness so that bright sky does not halo a dark tree. */
      vec2 around(vec2 u,float l){ vec2 a=vec2(l,1.)*.5,b=a,j=fract(52.98*fract(gl_FragCoord.xy*mat2(.067,.0058,.0058,.067)))-.5; for(int k=0;k<4;k++){ vec2 o=vec2(k&1,k>>1)*2.-1.; float q=texture2D(tLoc,u+(o+j*.4)*uLocPx).r,d=q-l; a+=vec2(q,1.)*exp(-d*d*.2); q=texture2D(tLoc2,u+(o*1.35+j*.5)*uLocPx*4.).r; d=q-l; b+=vec2(q,1.)*exp(-d*d*.11); } return vec2(a.x/a.y,b.x/b.y); }
      /** AgX film curve (as in three.js and Blender) with a little more contrast and colour: bright things turn pale instead of clipping, shade keeps its detail. */
      vec3 agx(vec3 v){ v=mat3(.6274,.0691,.0164,.3293,.9195,.0880,.0433,.0113,.8956)*v; v=mat3(.856627153315983,.137318972929847,.11189821299995,.0951212405381588,.761241990602591,.0767994186031903,.0482516061458583,.101439036467562,.811302368396859)*v; v=clamp((log2(max(v,1e-10))+12.47393)/16.5,0.,1.); vec3 a=v*v,b=a*a; v=15.5*b*a-40.14*b*v+31.96*b-6.868*a*v+.4298*a+.1191*v-.00232;
        v=pow(max(v,0.),vec3(uPow)); float l=dot(v,vec3(.2126,.7152,.0722)); v=l+mix(uSatLo,1.36,smoothstep(.0,.42,l))*(v-l); // eyes see less colour in the dark (grade.dim); moonlight stays blue
        v=mat3(1.1271005818144368,-.1413297634984383,-.14132976349843826,-.11060664309660323,1.157823702216272,-.11060664309660294,-.016493938717834573,-.016493938717834257,1.2519364065950405)*v; v=pow(max(v,0.),vec3(2.2)); return clamp(mat3(1.6605,-.1246,-.0182,-.5876,1.1329,-.1006,-.0728,-.0083,1.1187)*v,0.,1.); }
      vec3 tap(vec2 u){ return max(texture2D(t,u).rgb,vec3(0.)); } float L(vec3 c){ c=c/(1.+c); return dot(c,vec3(.3,.59,.11)); }
      void main(){ vec2 u=vUv; if(uUnder>0.) u+=vec2(sin(u.y*22.+uTime*2.1),cos(u.x*19.+uTime*1.7))*.0022*uUnder;
        if(uHeat>.01){ float far=smoothstep(.9965,.9995,texture2D(tDepth,u+vec2(0.,px.y*3.)).x)*smoothstep(.62,.45,u.y); u+=vec2(sin(u.y*190.+uTime*7.+sin(u.x*37.)*2.),.6*cos(u.y*140.-uTime*9.+u.x*23.))*.0011*far*uHeat; } // hot air over the ground
        vec3 c=tap(u); // compact FXAA
        vec3 ca=tap(u+px*vec2(-1,-1)),cb=tap(u+px*vec2(1,-1)),cd=tap(u+px*vec2(-1,1)),ce=tap(u+px); float a=L(ca),b=L(cb),d=L(cd),e=L(ce),m=L(c); float mn=min(m,min(min(a,b),min(d,e))),mx=max(m,max(max(a,b),max(d,e)));
        if(mx-mn>.04){ vec2 dir=vec2(-((a+b)-(d+e)),(a+d)-(b+e)); float r=max((a+b+d+e)*.03125,.0078),k=1./(min(abs(dir.x),abs(dir.y))+r); dir=clamp(dir*k,-6.,6.)*px; vec3 A=.5*(tap(u+dir*-.1667)+tap(u+dir*.1667)),B=A*.5+.25*(tap(u+dir*-.5)+tap(u+dir*.5)); float lb=L(B); c=(lb<mn||lb>mx)?A:B; }
        c=clamp(c+(c-(ca+cb+cd+ce)*.25)*uSharp,min(c,min(min(ca,cb),min(cd,ce))),max(c,max(max(ca,cb),max(cd,ce)))); // a softened picture gets its edges back, never brighter or darker than what is around them
        
      #ifdef VOL
        { vec4 q=uVolOff>.5?vec4(0.,0.,1.,0.):volAt(u); c=max(c*q.b+uFogC*q.g+uSunRadC*q.r,vec3(0.)); }
      #else
        c+=texture2D(tRays,u).r*uSunCol*uRays;
      #endif
        c+=texture2D(tBloom,u).rgb*.13; c*=texture2D(tEye,vec2(.5)).r; c+=uFlash*vec3(.7,.8,1.);
        c=mix(c,c*vec3(.25,.75,.95)+vec3(0.,.03,.05),uUnder*.75); c*=uExp*uTint*1.4; if(uLocal>0.){ float ll=log2(dot(c,vec3(.2126,.7152,.0722))+1e-3); vec2 a=around(u,ll); float d=-2.2-a.y,k=clamp((ll-a.x)*uCrisp+(a.x-a.y)*uCrisp*.8,-.7,.5); c=c*exp2((d>0.?min(d*uLocal,1.9):d*uLocal*.45)+k); } // the surroundings are brought closer together (strength = uLocal), what stands out from them keeps its shape and gets a little more (uCrisp).
        c=agx(c); float l=dot(c,vec3(.2126,.7152,.0722)); c=mix(vec3(l),c,uSat); c=min(.18*pow(max(c,vec3(0.))/.18,vec3(uCon)),vec3(1.)); // contrast around middle grey. A straight line here (c-.5)*k+.5 cut off everything darker than a dim shadow: that made Coral a flat black shape and holes under every bush
       
        vec2 q=vUv-.5; c*=1.-uVig*smoothstep(.25,.95,dot(q,q)*2.2); c=mix(c*12.92,1.055*pow(max(c,vec3(0.)),vec3(1./2.4))-.055,step(.0031308,c)); c=mix(c,c*c*(3.-2.*c),uPunch); c+=(fract(52.98*fract(dot(gl_FragCoord.xy,vec2(.067,.0058))))-.5)/255.; gl_FragColor=vec4(c,1.); }`,
      { tVol: { value: null }, uVolOff: { value: 0 }, uVolPx: { value: new THREE.Vector2(1, 1) }, uFogC: ctx.uniforms.uFogColor, uSunRadC: ctx.uniforms.uSunRad, uProj: this.uniforms.uProj, tEye: { value: null }, tLoc: { value: null }, tLoc2: { value: null }, uCrisp: { value: 0.3 }, uSatLo: { value: 0.66 }, uLocPx: { value: new THREE.Vector2(1, 1) }, uLocal: { value: 0.3 }, uPow: { value: 1.65 }, t: { value: null }, tBloom: { value: null }, tRays: { value: null }, px: { value: new THREE.Vector2() }, uExp: { value: 1 }, uSat: { value: 1 }, uPunch: { value: 0.2 }, uSharp: { value: 0.2 }, /* a gentle S on what the screen shows: darker darks, brighter brights, same black and white */ uCon: { value: 1 }, uVig: { value: 0 }, uUnder: { value: 0 }, tDepth: this.uniforms.tDepth, uHeat: { value: 0 }, uFlash: { value: 0 }, uTime: { value: 0 }, uRays: { value: 0.35 }, uTint: { value: this.grade.tint }, uSunCol: { value: new THREE.Color(1, 0.9, 0.7) } });
    // when the picture is drawn smaller than the screen, everything above happens at the small size and this alone fills the screen: five reads of a sharp (Catmull-Rom) enlargement
    this.mUp2 = m(`precision highp float; varying vec2 vUv; uniform sampler2D t; uniform vec2 uS; void main(){ vec2 p=vUv*uS,c=floor(p-.5)+.5,f=p-c,w0=f*(-.5+f*(1.-.5*f)),w1=1.+f*f*(-2.5+1.5*f),w2=f*(.5+f*(2.-1.5*f)),w3=f*f*(-.5+.5*f),w=w1+w2,a=(c-1.)/uS,b=(c+w2/w)/uS,d=(c+2.)/uS;
      vec4 s=vec4(texture2D(t,vec2(b.x,a.y)).rgb,1.)*(w.x*w0.y)+vec4(texture2D(t,vec2(a.x,b.y)).rgb,1.)*(w0.x*w.y)+vec4(texture2D(t,b).rgb,1.)*(w.x*w.y)+vec4(texture2D(t,vec2(d.x,b.y)).rgb,1.)*(w3.x*w.y)+vec4(texture2D(t,vec2(b.x,d.y)).rgb,1.)*(w.x*w3.y); gl_FragColor=vec4(clamp(s.rgb/s.a,0.,1.),1.); }`, { t: { value: null }, uS: { value: new THREE.Vector2() } });
    // slow eye adaptation: one pixel that follows the average brightness, 25 taps a frame
    this.mEye = m(`precision highp float; uniform sampler2D t,tOld; uniform float uK,uJ,uExp; void main(){ float s=0.,w=0.; for(int y=0;y<5;y++)for(int x=0;x<5;x++){ vec2 u=(vec2(x,y)+fract(vec2(.5,.31)+uJ*vec2(.7548,.5698)+vec2(y,x)*.37))/5.; float g=1.-.6*length(u-vec2(.5,.45)); vec3 c=clamp(texture2D(t,u).rgb,vec3(0.),vec3(6.)); s+=g*log(dot(c,vec3(.25,.6,.15))+.004); w+=g; } float l=exp(s/w)*uExp; float e=clamp(pow(.30/max(l,.02),.22),.86,1.34); float o=texture2D(tOld,vec2(.5)).r; if(!(o>.4&&o<2.)) o=1.; gl_FragColor=vec4(mix(o,e,uK),0.,0.,1.); }`, { t: { value: null }, tOld: { value: null }, uK: { value: 0 }, uJ: { value: 0 }, uExp: { value: 1 } });
    // brightness around each spot (log2, exposed) at an eighth of the size, softened once: read by `around` in the final pass
    this.mLoc = m(`precision highp float; varying vec2 vUv; uniform sampler2D t,tEye; uniform vec2 px; uniform float uExp; void main(){ float s=0.; for(int y=0;y<4;y++)for(int x=0;x<4;x++){ float l=dot(clamp(texture2D(t,vUv+(vec2(x,y)-1.5)*px*2.).rgb,vec3(0.),vec3(20.)),vec3(.2126,.7152,.0722)); s+=log2((l>0.?l:0.)*uExp*texture2D(tEye,vec2(.5)).r*1.4+1e-3); } gl_FragColor=vec4(s/16.,0.,0.,1.); }`, { t: { value: null }, tEye: { value: null }, px: { value: new THREE.Vector2() }, uExp: { value: 1 } });
    // the same, a quarter of that size: the wider surroundings
    this.mLoc2 = m(`varying vec2 vUv; uniform sampler2D t; uniform vec2 px; void main(){ float s=0.; for(int k=0;k<9;k++) s+=texture2D(t,vUv+(vec2(k%3,k/3)-1.)*px*2.).r; gl_FragColor=vec4(s/9.,0.,0.,1.); }`, { t: { value: null }, px: { value: new THREE.Vector2() } });
    const eo = { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false }; this.eye = [0, 1].map(() => new THREE.WebGLRenderTarget(1, 1, eo)); this.eyeN = 0; this.eyeOn = true;
    this._sun = new THREE.Vector3(); this.resize();
    // a phone's driver may refuse one of the big effect shaders: say so, switch that effect off for good and keep playing
    r.debug.onShaderError = (gl, prog, vs, fs) => { const src = gl.getShaderSource(fs) || '', bad = /uV0|tRefl|uRTW/.test(src) ? 'canRT' : /tVol|uHollow/.test(src) ? 'canVol' : null; console.error(`Shader refused${bad ? `, ${bad === 'canRT' ? 'traced light' : 'marched fog'} is off` : ''}: ${gl.getProgramInfoLog(prog) || gl.getShaderInfoLog(fs) || gl.getShaderInfoLog(vs)}`); if (bad) { this[bad] = false; this._broken = true; } };
  }
  /** Call at the start of every frame: follows the canvas's real size. Resize events are no use here, an installed web app on iOS can send them before the new size is there. */
  fit() { const c = this.ctx.renderer.domElement; if ((c.clientWidth || innerWidth) !== this.w0 || (c.clientHeight || innerHeight) !== this.h0 || window.devicePixelRatio !== this.dpr) this.resize(); }
  resize() {
    const { renderer: r, quality: q, camera } = this.ctx; const c = r.domElement, w0 = this.w0 = c.clientWidth || innerWidth, h0 = this.h0 = c.clientHeight || innerHeight; this.dpr = window.devicePixelRatio; const pr = Math.min(this.dpr || 1, q.maxPixelRatio, Math.sqrt((q.maxPixels || 1e9) / (w0 * h0)));
    r.setPixelRatio(1); const W = Math.max(2, Math.round(w0 * pr)), H = Math.max(2, Math.round(h0 * pr)); r.setSize(W, H, false); r.domElement.style.width = '100%'; r.domElement.style.height = '100%';
    camera.aspect = w0 / h0; camera.updateProjectionMatrix(); this.W = W; this.H = H; this._targets();
  }
  _targets() {
    const q = this.ctx.quality, w = Math.max(2, Math.round(this.W * this.scale)), h = Math.max(2, Math.round(this.H * this.scale)), ms = q.rt ? 0 : q.msaa; this._fx(w, h); if (this.rtA && this.rtA.width === w && this.rtA.height === h && this.rtA.samples === ms) return; // the packed alpha would not survive an MSAA resolve
    this.all?.forEach((t) => { t.depthTexture?.dispose(); t.dispose(); }); const o = { type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false };
    this.rtA = new THREE.WebGLRenderTarget(w, h, { ...o, samples: ms }); this.rtA.depthTexture = new THREE.DepthTexture(w, h, THREE.UnsignedIntType); this.rtB = new THREE.WebGLRenderTarget(w, h, { ...o, depthBuffer: true });
    const nd = { ...o, depthBuffer: false }; this.ao.fit(w, h, q.ao); this.bl = []; let bw = w >> 1, bh = h >> 1; for (let i = 0; i < 5; i++) { this.bl.push(new THREE.WebGLRenderTarget(Math.max(2, bw), Math.max(2, bh), nd)); bw >>= 1; bh >>= 1; }
    this.rtR = new THREE.WebGLRenderTarget(Math.max(2, w >> 2), Math.max(2, h >> 2), { ...nd, type: THREE.UnsignedByteType }); this.rtLoc = new THREE.WebGLRenderTarget(Math.max(2, w >> 3), Math.max(2, h >> 3), nd); this.rtLoc2 = new THREE.WebGLRenderTarget(Math.max(2, w >> 5), Math.max(2, h >> 5), nd); this.rtO = w * h < this.W * this.H * 0.85 ? new THREE.WebGLRenderTarget(w, h, { ...nd, type: THREE.UnsignedByteType }) : null; this.all = [...(this.rtO ? [this.rtO] : []), this.rtA, this.rtB, this.rtR, this.rtLoc, this.rtLoc2, ...this.bl];
    const u = this.uniforms; u.tScene.value = this.rtA.texture; u.tDepth.value = this.rtA.depthTexture; u.uRes.value.set(w, h);
  }
  /** The composite is made before the island: hand it the ground heights and the caustic net when traced light is first wanted. */
  _ground() { const T = this.ctx.terrainMaps, m = this.mCopy; if (!T || !m.fragmentShader.includes('//GROUND')) return; m.fragmentShader = m.fragmentShader.replace('//GROUND', T.glsl); Object.assign(m.uniforms, T.uniforms); m.uniforms.tNet.value = this.ctx.water?.net ?? null; m.needsUpdate = true; }
  /** Turn ray tracing and marched fog on or off to match ctx.quality. Off frees their memory; the picture falls back to the plain look. */
  _fx(w, h) {
    const { quality: q, terrainMaps: T, weather: W } = this.ctx, on = (mat, k, v) => { if (!!mat.defines[k] === v) return; if (v) mat.defines[k] = 1; else delete mat.defines[k]; mat.needsUpdate = true; }; const rt = q.rt > 0 && T && W && this.canRT !== false, vol = q.vol > 0 && T && W && this.canVol !== false;
    if (rt) { this._ground(); this.rt ||= new RayTracer(this.ctx, this); this.rt.setLevel(q.rt); this.rt.resize(w, h); } else if (this.rt?.w) this.rt.dispose(); if (vol) { this.vol ||= new Volumetrics(this.ctx, this); this.vol.setLevel(q.vol); this.vol.resize(w, h); } else if (this.vol?.w) this.vol.free();
    if (this.rtOn !== !!rt) this.ctx.events?.emit('fx', { rt: rt ? this.rt : null, broken: this.canRT === false }); this.rtOn = !!rt; this.ctx.uniforms.uTraced.value = rt ? 1 : 0; this.volOn = !!vol; on(this.mCopy, 'RT', this.rtOn); on(this.mOut, 'VOL', this.volOn);
  }
  _pass(mat, target, clear) { const r = this.ctx.renderer; this.quad.material = mat; r.setRenderTarget(target); if (clear || mat.blending !== THREE.AdditiveBlending) r.clear(); r.render(this.qs, this.qc); } // cleared even though the quad covers it all: a phone would first load the old picture back from memory
  /** Holds the frame rate without a jump. When frames run long the picture first gets softer (each step rebuilds the targets, so the steps are coarse), then `quality.detail` eases down from 1 to 0.6,
   *  which the trees, plants, grass and mirrors multiply into their reach. If two softer steps in a row brought nothing, the pixels are not what is slow: they come back and detail goes instead. */
  adapt(dt) {
    const q = this.ctx.quality; this.fps = damp(this.fps, 1 / Math.max(dt, 1e-3), 1.5, dt); this._t += dt; this._down = (this._down ?? 99) + dt; this._hold = Math.max(0, (this._hold || 0) - dt); if (q.detail !== this._want) q.detail += clamp((this._want ??= 1) - q.detail, -dt * 0.25, dt * 0.1);
    if (!q.adaptive || this._t < 1.6) return; const s = this.scale, f = this.fps, T = q.targetFps;
    if (this._was) { if (f < this._was * 1.04) { if (++this._vain >= 2) { this._vain = 0; this._hold = 45; this.scale = Math.min(1, s + 0.2); } } else this._vain = 0; this._was = 0; }
    if (f < T - 5) { this._t = 0; this._down = 0; const far = f < T * 0.62; if (s > q.minScale + 0.01 && (!this._hold || (far && this._want < 0.61))) { this._was = f; this.scale = Math.max(q.minScale, s - (far ? 0.2 : 0.1)); } else this._want = Math.max(0.6, this._want - (far ? 0.2 : 0.1)); }
    else if ((f > T + 8 || f > 57) && this._down > 12 && this._t > 3) { this._t = 0; if (this._want < 1) this._want = Math.min(1, this._want + 0.1); else if (s < 1) this.scale = Math.min(1, s + 0.1); }
    if (Math.abs(s - this.scale) > 0.01) this._targets();
  }
  /** Everything adapt() can give has been given. */
  spent(floor) { return (this.scale <= floor + 0.04 || this._hold > 0) && this._want <= 0.61; }
  /** A new setting starts from its full picture. */
  fresh() { this._want = this.ctx.quality.detail = 1; this._was = this._vain = this._hold = this._t = 0; this._down = 99; this.fps = this.ctx.quality.targetFps; this.ctx.perf?.clear(); }
  /** Texture quality: Medium reads the ground, bark and leaf textures at half size and blurs them sooner at a slant, High reads them in full. Works on the live textures, so nothing is painted or loaded again. */
  _sharp() {
    const { renderer: r, scene, quality: q, time } = this.ctx, n = r.info.programs.length; if (this._tq === q.key && (time.frame % 90 || n === this._tn)) return; this._tq = q.key; this._tn = n; const gl = r.getContext(), an = gl.getExtension('EXT_texture_filter_anisotropic'), done = new Set(), max = r.capabilities.getMaxAnisotropy();
    scene.traverse((o) => { for (const m of [o.material].flat()) { if (!m?.isMeshStandardMaterial || done.has(m)) continue; done.add(m); const u = r.properties.get(m).uniforms; if (u) for (const k in u) { const t = u[k]?.value; if (!t?.isDataArrayTexture || t.minFilter !== THREE.LinearMipmapLinearFilter || done.has(t)) continue; done.add(t); const h = r.properties.get(t).__webglTexture; if (!h) continue;
      r.state.activeTexture(gl.TEXTURE0); r.state.bindTexture(gl.TEXTURE_2D_ARRAY, h); gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_BASE_LEVEL, q.tex < 1 && t.image.width >= 512 ? 1 : 0); if (an) gl.texParameterf(gl.TEXTURE_2D_ARRAY, an.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(q.aniso, max)); } } });
  }
  /** Compile what an effect set needs before it is switched on, without blocking where the browser can. */
  async prepare({ rt, vol }) {
    const { renderer: r, terrainMaps: T, weather: W } = this.ctx; if (!T || !W) return; const kept = (this._warm ||= new Map()), list = []; if (rt) { this._ground(); this.rt ||= new RayTracer(this.ctx, this); const R = this.rt; if (!this.rtOn) R.setLevel(rt); list.push(...R.mSlice, R.mG, R.mTrace, R.mBlur, R.mRefl); } if (vol) { this.vol ||= new Volumetrics(this.ctx, this); if (!this.volOn) { this.vol.setLevel(vol); if (rt) this.vol.mat.defines.TRACED = 1; else delete this.vol.mat.defines.TRACED; this.vol.mat.needsUpdate = true; } list.push(this.vol.mat); }
    const twin = (m, k, on) => { const id = k + on, c = kept.get(id) || new THREE.ShaderMaterial({ vertexShader: m.vertexShader, fragmentShader: m.fragmentShader, uniforms: m.uniforms, defines: { ...m.defines }, depthTest: m.depthTest, depthWrite: m.depthWrite, depthFunc: m.depthFunc, toneMapped: false }); if (!kept.has(id)) { if (on) c.defines[k] = 1; else delete c.defines[k]; kept.set(id, c); } return c; }; list.push(twin(this.mCopy, 'RT', rt > 0)); const last = twin(this.mOut, 'VOL', vol > 0);
    const one = async (m, target) => { const old = r.getRenderTarget(); this.quad.material = m; r.setRenderTarget(target); const p = r.compileAsync(this.qs, this.qc); r.setRenderTarget(old); await p; }; for (const m of list) await one(m, this.rtB); await one(last, null);
  }
  render(dt) {
    const { renderer: r, scene, camera, quality: q, env, uniforms: U } = this.ctx, u = this.uniforms; r.info.reset(); this.adapt(dt); const G = r.getContext(); if (this._seen !== q.key) { this._seen = q.key; this._look = 3; for (let i = 0; i < 5 && G.getError(); i++); } else if (this._look > 0 && --this._look === 0 && G.getError() === G.INVALID_OPERATION) { this.refused = q.key; console.error(`The browser refused part of the ${q.key} picture`); } /* after a change of picture: did everything draw? perf.js moves Auto off a picture that did not */ if (this._broken) { this._broken = false; this._fx(this.rtA.width, this.rtA.height); }
    camera.updateMatrixWorld(); u.uNear.value = camera.near; u.uFar.value = camera.far; u.uProj.value.copy(camera.projectionMatrix); u.uInvProj.value.copy(camera.projectionMatrixInverse); u.uView.value.copy(camera.matrixWorldInverse); u.uInvView.value.copy(camera.matrixWorld);
    this.ctx.perf?.mark('scene'); (this.ready ||= createReady(this.ctx)).run(); this.ctx.fur?.prepare(r); this.ctx.sunmaps?.render(); this._sharp(); camera.layers.set(LAYER.OPAQUE); r.setRenderTarget(this.rtA); r.clear(); r.shadowMap.autoUpdate = !(this.ctx.sunmaps?.half && this.ctx.time.frame & 1); r.render(scene, camera); r.shadowMap.autoUpdate = false;
    this.ctx.mirror?.render(dt); // world/mirror.js: mirror pictures for the water and the glass
    const P = this.ctx.perf, C = this.mCopy.uniforms, ao = this.ao.on && !this.ctx.underwater; P?.mark('light'); if (ao) this.ao.render(); if (this.rtOn) { this.rt.render(dt); C.tGI.value = this.rt.out.tGI.value; C.tRG.value = this.rt.out.tRG.value; C.tRefl.value = this.rt.out.tRefl.value; C.uDiv.value = this.rt.uDiv.value; }
    P?.mark('fog'); if (this.volOn && !this.ctx.underwater) this.vol.render(this.rtOn ? this.rt : null); P?.mark('water'); C.uAO.value.set(ao ? (this.rtOn ? 0.55 : 1) : 0, this.rtA.samples ? 1 : 0); this._pass(this.mCopy, this.rtB, true);
    camera.layers.set(LAYER.WATER); r.render(scene, camera); camera.layers.set(LAYER.FX); r.render(scene, camera); camera.layers.set(LAYER.OPAQUE);
    const out = this.mOut.uniforms; P?.mark('post');
    { const E = this.mEye.uniforms, a = ++this.eyeN & 1; E.t.value = this.rtB.texture; E.tOld.value = this.eye[1 - a].texture; E.uJ.value = this.eyeN % 512; E.uExp.value = this.exposure; E.uK.value = this.eyeOn ? (this.eyeN < 4 ? 0.7 : 1 - Math.exp(-dt * 0.55)) : 0; this._pass(this.mEye, this.eye[a]); out.tEye.value = this.eye[a].texture;
      const l = this.mLoc.uniforms; l.t.value = this.rtB.texture; l.tEye.value = this.eye[a].texture; l.px.value.set(1 / this.rtB.width, 1 / this.rtB.height); l.uExp.value = this.exposure; this._pass(this.mLoc, this.rtLoc); out.tLoc.value = this.rtLoc.texture; out.uLocPx.value.set(1 / this.rtLoc.width, 1 / this.rtLoc.height); this.mLoc2.uniforms.t.value = this.rtLoc.texture; this.mLoc2.uniforms.px.value.copy(out.uLocPx.value); this._pass(this.mLoc2, this.rtLoc2); out.tLoc2.value = this.rtLoc2.texture; }
    if (q.bloom) { this.mBright.uniforms.t.value = this.rtB.texture; this.mBright.uniforms.px.value.set(1 / this.rtB.width, 1 / this.rtB.height); this._pass(this.mBright, this.bl[0]); for (let i = 1; i < 5; i++) { this.mDown.uniforms.t.value = this.bl[i - 1].texture; this.mDown.uniforms.px.value.set(0.5 / this.bl[i].width, 0.5 / this.bl[i].height); this._pass(this.mDown, this.bl[i]); } for (let i = 4; i > 0; i--) { this.mUp.uniforms.t.value = this.bl[i].texture; this.mUp.uniforms.px.value.set(0.5 / this.bl[i].width, 0.5 / this.bl[i].height); this._pass(this.mUp, this.bl[i - 1]); } }
    else { r.setRenderTarget(this.bl[0]); r.clear(); }
    const s = this._sun.copy(env.sunDir).multiplyScalar(500).add(camera.position).project(camera); const vis = env.sunDir.y > -0.05 && s.z < 1 ? clamp(1.6 - Math.hypot(s.x, s.y) * 0.8) * env.sunVisible * (this.ctx.underwater ? 0 : 1) : 0; this.mRays.uniforms.uSun.value.set(s.x * 0.5 + 0.5, s.y * 0.5 + 0.5, vis); r.setRenderTarget(this.rtR); if (vis > 0.01 && q.rays && !this.volOn) this._pass(this.mRays, this.rtR); else r.clear();
    const g = this.grade; out.t.value = this.rtB.texture; out.tBloom.value = this.bl[0].texture; out.tRays.value = this.rtR.texture; out.px.value.set(1 / this.rtB.width, 1 / this.rtB.height); out.uExp.value = this.exposure; out.uSat.value = g.sat; out.uCon.value = g.contrast; out.uPunch.value = g.punch ?? 0.2; out.uSharp.value = 0.15 + 1.1 * clamp(1 - this.scale); out.uVig.value = g.vignette; out.uUnder.value = g.underwater; out.uFlash.value = g.flash; out.uHeat.value = g.heat; out.uLocal.value = g.local; out.uCrisp.value = g.crisp; out.uSatLo.value = g.dim; out.uTime.value = U.uTime.value; out.uSunCol.value.copy(U.uSunColor.value);
    if (this.volOn) { out.uVolOff.value = this.ctx.underwater ? 1 : 0; out.tVol.value = this.vol.out.tVol.value; out.uVolPx.value.copy(this.vol.out.uVolPx.value); } if (this.rtO) { this._pass(this.mOut, this.rtO, true); const p = this.mUp2.uniforms; p.t.value = this.rtO.texture; p.uS.value.set(this.rtO.width, this.rtO.height); this._pass(this.mUp2, null, true); } else this._pass(this.mOut, null, true); this.ready.done(); P?.mark(null);
  }
}
