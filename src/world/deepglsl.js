// The colour of the water itself, shared by the underwater veil, the sea surface seen from below, bubbles and specks.
// Needs uSunColor,uSunDir (HAZE), uSunVis, uSky. uDeep = (camera depth in m, 1 in the pond, 0, 0)
export const DEEP = /* glsl */`
uniform vec4 uDeep;
/** Loss per metre along the view (red goes first), and per metre of depth for daylight coming down. */
vec3 deepK(){ return mix(vec3(.20,.058,.046),vec3(.34,.16,.26),uDeep.y); }
vec3 deepDown(float dep){ return exp(-mix(vec3(.105,.026,.018),vec3(.20,.09,.16),uDeep.y)*max(dep,0.)); }
vec3 sunBelow(){ return normalize(vec3(uSunDir.x*.75,max(uSunDir.y,.12)+.25,uSunDir.z*.75)); }
/** What endless water looks like in direction d: bright toward the surface, ink below, glowing toward the sun. */
vec3 deepCol(vec3 d){ vec3 L=uSunColor*max(uSunDir.y,0.)*uSunVis+uSky*.95; float u=d.y;
  vec3 hor=mix(vec3(.010,.165,.262),vec3(.035,.110,.060),uDeep.y),zen=mix(vec3(.075,.430,.520),vec3(.16,.30,.15),uDeep.y),nad=mix(vec3(.002,.040,.092),vec3(.012,.035,.022),uDeep.y);
  vec3 c=u<0.?mix(hor,nad,smoothstep(0.,.8,-u)):mix(hor,zen,pow(smoothstep(0.,1.,u),1.4)); c+=vec3(.05,.20,.20)*uSunVis*pow(max(dot(d,sunBelow()),0.),5.)*max(uSunDir.y,0.);
  return c*L*exp(-vec3(.12,.042,.030)*uDeep.x); }
vec3 deepFog(vec3 c,vec3 d,float l){ return c*exp(-deepK()*l)+deepCol(d)*(1.-exp(-mix(vec3(.085,.074,.070),vec3(.22),uDeep.y)*l)); }
`;
