struct Quad {
 @builtin(position) pos: vec4f,
 @location(0) uv: vec2f,
 @location(1) size: vec2f,
 @location(2) tint: vec4f,
 @location(3) flags: vec4f,
 @location(4) p0: vec4f,
 @location(5) p1: vec4f,
 @location(6) p2: vec4f,
 @location(7) p3: vec4f,
 @location(8) @interpolate(flat) chroma: vec3f,
}
@group(0) @binding(0) var tex: texture_2d<f32>;
@group(0) @binding(1) var smp: sampler;
@vertex fn vertex(@builtin(vertex_index) n:u32,
 @location(0) a:vec4f, @location(1) b:vec4f,
 @location(2) tint:vec4f, @location(3) flags:vec4f,
 @location(4) p0:vec4f, @location(5) p1:vec4f,
 @location(6) p2:vec4f, @location(7) p3:vec4f,
 @location(8) chroma:vec4f) -> Quad {
 let uv=vec2f(f32(n&1u),f32(n>>1u));
 let pos=a.xy+a.zw*(uv.x-0.5)+b.xy*(uv.y-0.5);
 // Texture layers do not use the solid fill. Reuse its varying for the
 // key RGB to stay within WebGL 2's inter-stage component budget.
 var fill=tint;
 var params=vec3f(-1.,0.,0.);
 if chroma.x>=0. {
  fill=vec4f(rgb(u32(chroma.x)),tint.a);
  params=chroma.yzw;
 }
 return Quad(vec4f(pos,0,1),uv,b.zw,fill,flags,p0,p1,p2,p3,params);
}
fn rgb(c:u32)->vec3f{
 return vec3f(f32(c>>16u),f32((c>>8u)&255u),f32(c&255u))/255.;
}
// Textures and blending use premultiplied alpha. Compare straight RGB so
// translucent source edges keep their colour and never gain extra opacity.
fn key_color(pixel:vec4f, key:vec3f, params:vec3f)->vec4f{
 let c=pixel.rgb/max(pixel.a,0.000001);
 let d=distance(c,key)/sqrt(3.);
 let z=clamp((d-params.x)/max(params.y,0.000001),0.,1.);
 let alpha=pixel.a*z*z*(3.-2.*z);
 let hue=key-vec3f((key.r+key.g+key.b)/3.);
 let spill=max(0.,dot(c,hue))/max(dot(hue,hue),0.000001);
 let corrected=clamp(c-hue*(spill*params.z),vec3f(0.),vec3f(1.));
 return vec4f(corrected*alpha,alpha);
}
fn horizon(q:Quad)->vec3f{
 let x=q.uv.x;
 let y=q.uv.y;
 let tint=q.tint.rgb;
 var color=mix(rgb(0x161434u),rgb(0x623bb0u),min(y/.36,1.));
 if y>.36 {color=mix(color,tint,min((y-.36)/.33,1.));}
 if y>.69 {color=mix(tint,rgb(0x251845u),(y-.69)/.31);}
 if length((q.uv-vec2f(.71,.40))*q.size)<q.size.y*.235 {color=tint;}
 var colors=array<u32,6>(0x984fa2u,0x733ba0u,0x512c87u,0x342462u,0x211944u,0x13132eu);
 for(var i=0;i<6;i++){
  let j=f32(i);
  if y<.37+j*.076 {break;}
  let edge=.50+j*.076+.09*sin(x*6.+j+q.flags.z*.13)+.03*sin(x*19.+j*3.)+.009*cos(x*52.+j);
  if y>edge {color=rgb(colors[i]);}
 }
 return color;
}
@fragment fn fragment(q:Quad)->@location(0) vec4f{
 let uv=q.uv;
 let shape=i32(q.flags.y+.5);
 let dp=max(fwidth(uv),vec2f(0.000001));
 var coverage=1.;
 if shape==1 {
  let r=length(uv-.5);
  coverage=clamp(.5+(.5-r)/max(length(dp*(uv-.5))*2.,.000001),0.,1.);
 }else if shape==2 {
  let radius=.15*min(q.size.x,q.size.y);
  let d=abs(uv-.5)*q.size-q.size*.5+radius;
  let dist=length(max(d,vec2f(0.)))+min(max(d.x,d.y),0.)-radius;
  coverage=clamp(.5-dist/max(dp.x*q.size.x,dp.y*q.size.y),0.,1.);
 }else if shape==3{
  var points=array<vec2f,8>(q.p0.xy,q.p0.zw,q.p1.xy,q.p1.zw,q.p2.xy,q.p2.zw,q.p3.xy,q.p3.zw);
  var winding=0;
  var a=points[7];
  var edge=1.;
  for(var i=0;i<8;i++){
   let b=points[i];
   let v=(b-a)/dp;
   let w=(uv-a)/dp;
   edge=min(edge,length(w-v*clamp(dot(w,v)/max(dot(v,v),.00001),0.,1.)));
   let cross=v.x*w.y-v.y*w.x;
   if a.y<=uv.y && b.y>uv.y && cross>0. {winding+=1;}
   if a.y>uv.y && b.y<=uv.y && cross<0. {winding-=1;}
   a=b;
  }
  coverage=clamp(.5+select(-edge,edge,winding!=0),0.,1.);
 }
 var color=vec4f(q.tint.rgb,1.);
 if q.flags.x>.5 {
  if q.flags.x>1.5 {color=vec4f(horizon(q),1.);}
  else {
   var sample_uv=uv;
   // Keep the mask in layer space and resize only the centered text texture.
   if q.flags.w>0. {
    sample_uv.x=(uv.x-.5)*q.flags.w+.5;
    if sample_uv.x<0. || sample_uv.x>1. {coverage=0.;}
   }
   color=textureSampleLevel(tex,smp,sample_uv,0.);
   if q.chroma.x>=0. {color=key_color(color,q.tint.rgb,q.chroma);}
  }
 }
 return color*(coverage*q.tint.a);
}
