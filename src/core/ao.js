// Contact shading: how much of the sky each spot can see past what stands around it (corners, roots, under Coral, between leaves), out of the depth picture alone.
// One slice of horizons a pixel, turned over a 4x4 pattern that the blur takes out again, at half or a third of the size, two sides, quality.ao = [size divider, steps a side].
// It runs on every setting. Where light is traced (quality.rt) that already knows the big shapes, so this only adds what is too small for the rays.
// The method is ground-truth ambient occlusion (Jimenez, Wu, Pesce, Jarabo 2016), written new for this game; see docs/CREDITS.md.
//   ao.render(pipeline) -> picture: r = open sky 0..1, g = view distance in metres. AO_AT(glsl) reads it at full size, by depth.
import * as THREE from 'three';

const REACH = 1.9; // metres: "radius" of the shading
/** glsl: float aoAt(vec2 uv, float z). Needs tAO and uAOS (its size). The four small pixels around, weighted by how well their depth fits. */
export const AO_AT = /* glsl */`
uniform sampler2D tAO; uniform vec2 uAOS;
float aoAt(vec2 u,float z){ vec2 f=u*uAOS-.5,i=floor(f); f-=i; ivec2 b=ivec2(i),M=ivec2(uAOS)-1; vec2 A=vec2(0.); for(int k=0;k<4;k++){ ivec2 o=ivec2(k&1,k>>1); vec2 q=texelFetch(tAO,clamp(b+o,ivec2(0),M),0).rg; float e=((o.x==1?f.x:1.-f.x)*(o.y==1?f.y:1.-f.y)+.03)/(.01+abs(q.g-z)/z); A+=vec2(q.r,1.)*e; } return A.x/A.y; }`;

export function createAO(pipe, make) {
  const P = pipe.uniforms, S = { value: new THREE.Vector2(1, 1) }, tA = { value: null }, D = { value: 3 };
  const VIEW = `uniform sampler2D tDepth; uniform mat4 uProj; float lin(float d){ return uProj[3][2]/(d*2.-1.+uProj[2][2]); }`;
  const mA = make(`precision highp float; precision highp sampler2D; varying vec2 vUv; ${VIEW} uniform vec2 uRes;
    vec3 at(vec2 u,float z){ return vec3((u*2.-1.)/vec2(uProj[0][0],uProj[1][1]),-1.)*z; } vec3 pos(vec2 u){ u=(floor(u*uRes)+.5)/uRes; return at(u,lin(textureLod(tDepth,u,0.).x)); } // exactly the point the depth was drawn for: half a pixel off reads as a step on flat ground
   
    void main(){ vec2 px=1./uRes,u=(floor(vUv*uRes)+.5)*px; float z=lin(textureLod(tDepth,u,0.).x); if(z>90.){ gl_FragColor=vec4(1.,min(z,6e4),0.,1.); return; } vec3 p=at(u,z);
      vec3 l=pos(u-vec2(px.x,0.)),r=pos(u+vec2(px.x,0.)),d=pos(u-vec2(0.,px.y)),t=pos(u+vec2(0.,px.y)); vec3 dx=abs(l.z-p.z)<abs(r.z-p.z)?p-l:r-p, dy=abs(d.z-p.z)<abs(t.z-p.z)?p-d:t-p; vec3 n=normalize(cross(dx,dy)),v=normalize(-p);
      ivec2 c=ivec2(gl_FragCoord.xy); float a=float((((c.x+c.y)&3)<<2)+(c.x&3))*.19635, j=float((c.y-c.x)&3)*.25+.12; vec2 w=vec2(cos(a),sin(a));
      vec3 D=vec3(w,0.),ax=normalize(cross(D,v)),pn=n-ax*dot(n,ax),od=D-v*dot(D,v); float ln=length(pn)+1e-4,cn=clamp(dot(pn,v)/ln,-1.,1.),g=sign(dot(od,pn))*acos(cn);
      vec2 R=w*min(${(REACH * 0.5).toFixed(2)}*uProj[1][1]/z,.22)*vec2(uRes.y/uRes.x,1.); vec2 h=vec2(-1.);
      for(int k=0;k<2;k++){ float s=k==0?-1.:1.,lo=cos(g+s*1.5708),m=lo; for(int i=0;i<STEPS;i++){ float q=(float(i)+j)/float(STEPS); vec2 e=u+s*(R*q*q+w*px*1.5); if(e!=clamp(e,0.,1.)) break; vec3 o=pos(e)-p; float L=length(o)+1e-4,f=clamp(1.25-length(vec3(o.xy,o.z*1.5))*${(1.25 / REACH).toFixed(3)},0.,1.); m=max(m,mix(lo,dot(o,v)/L,f)); } if(k==0) h.x=m; else h.y=m; }
      h=acos(clamp(h,-1.,1.)); float h0=g+max(-h.x-g,-1.5708),h1=g+min(h.y-g,1.5708); float o=ln*.25*((cn+2.*h0*sin(g)-cos(2.*h0-g))+(cn+2.*h1*sin(g)-cos(2.*h1-g)));
      gl_FragColor=vec4(mix(clamp(o,.03,1.),1.,smoothstep(45.,90.,z)),z,0.,1.); }`, { tDepth: P.tDepth, uProj: P.uProj, uRes: P.uRes });
  // the 4x4 pattern averages out over exactly 4x4 pixels, counting only neighbours on the same surface
  const mB = make(`precision highp float; varying vec2 vUv; uniform sampler2D t; void main(){ ivec2 c=ivec2(gl_FragCoord.xy),M=textureSize(t,0)-1; float z=texelFetch(t,c,0).g; vec2 A=vec2(0.); for(int y=-2;y<2;y++)for(int x=-2;x<2;x++){ vec2 q=texelFetch(t,clamp(c+ivec2(x,y),ivec2(0),M),0).rg; float e=max(1.-abs(q.g-z)/(.03*z+.03),0.)+1e-3; A+=vec2(q.r,1.)*e; } gl_FragColor=vec4(A.x/A.y,z,0.,1.); }`, { t: { value: null } });
  let a = null, b = null, n = 0;
  return { uniforms: { tAO: tA, uAOS: S },
    /** Follows the picture's size and the quality row; nothing is kept while it is off. */
    fit(w, h, q) { a?.dispose(); b?.dispose(); a = b = null; if (!q) return; n = q[1]; if (mA.defines.STEPS !== n) { mA.defines.STEPS = n; mA.needsUpdate = true; } D.value = q[0]; const W = Math.max(2, Math.ceil(w / q[0])), H = Math.max(2, Math.ceil(h / q[0])), o = { type: THREE.HalfFloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false, depthBuffer: false }; a = new THREE.WebGLRenderTarget(W, H, o); b = new THREE.WebGLRenderTarget(W, H, o); S.value.set(W, H); tA.value = b.texture; },
    get on() { return !!a; },
    render() { pipe._pass(mA, a); mB.uniforms.t.value = a.texture; pipe._pass(mB, b); } };
}
