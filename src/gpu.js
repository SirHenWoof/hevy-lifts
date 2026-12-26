// WebGL 2 renderer and muscle picking.
// Consumes the legacy procedural frame draw(bones,cam,act[3],focus,morph) or a clip
// sample from src/clips.js: clips.get(id).sample(t) ->
// {bones:Float32Array(14*16) palette, act:Float32Array(3) in ex.parts order,
//  morph, grips:{L,R}:[x,y,z,contact], equipment:{name:mat4}, channels:{id:value}, phase}.
// Time in seconds, 30 fps, Z-up, column-major mat4. API mirrors useCPU:
// draw(sample,cam,channels,focus), draw.clip, draw.resolve, draw.channels, plus
// draw.frame and draw.pickChannel.
const GPU_MAX_BONES=32,GPU_MAX_CHANNELS=8,GPU_BASE_BONES=14;
// Equipment names that drive palette slots (vocab-v1 legacySlot). Slot 7 (static
// kit, world space) and hand-held props (3/6) never overwrite the palette.
const GPU_EQUIPMENT_SLOT={'weight-stack':8,'cable':9,'cable.L':10,'cable.R':11,'cable-junction':12};
const GPU_ALIASES={'chest':'pectoralis-major','upper-chest':'pectoralis-major','delts':'deltoid','front-delts':'deltoid','triceps':'triceps-brachii','biceps':'biceps-brachii','forearms':'forearm','lats':'latissimus-dorsi','upper-back':'trapezius'};
const gpuSlug=s=>String(s).toLowerCase().replace(/[^a-z0-9.]+/g,'-').replace(/^-|-$/g,'');
function gpuFinite(a,o=0,n=a.length){for(let i=o;i<o+n;i++)if(!Number.isFinite(a[i]))return false;return true}
function gpuMatrices(src){
 // Flat ArrayLike of n*16 numbers, or an array of 16-element matrices.
 if(!src||typeof src!=='object')return null;
 if(ArrayBuffer.isView(src)||typeof src[0]==='number')return src.length%16===0?src:null;
 if(Array.isArray(src)&&src.length&&src.every(m=>m&&m.length===16)){
  const out=new Float32Array(src.length*16);src.forEach((m,i)=>out.set(m,i*16));return out;
 }
 return null;
}
// Channel ids for mesh groups 1..3 of a clip, mirroring clips.js slot matching
// (ex.parts slug, then alias, then declared order). Prefer clip.groupChannels.
function gpuGroupChannels(clip,parts){
 if(!clip)return [];
 if(Array.isArray(clip.groupChannels))return clip.groupChannels.slice();
 const ids=Array.isArray(clip.channels)?clip.channels:[],keys=ids.map(gpuSlug),out=[];
 for(let i=0;i<3;i++){
  let j=-1;
  if(parts&&parts[i]!==undefined){const s=gpuSlug(parts[i]);j=keys.indexOf(s);if(j<0&&GPU_ALIASES[s])j=keys.indexOf(GPU_ALIASES[s])}
  if(j<0&&i<ids.length)j=i;
  out.push(j<0?null:ids[j]);
 }
 return out;
}
// Split chest (contract 1.2, incline press): act = [upper, deltoid, triceps, lower]. geom.js stores
// w = .52+.48*s per chest vertex, s = 1 upper to 0 lower, so
//   lower+(upper-lower)*s = upper*w + (lower-.52*upper)/.48*(1-w).
// The first term is the single-channel image; this returns the factor of (1-w). It is exactly 0
// when there is no lower channel, i.e. lower defaults to .52*upper (procedural and older clips).
const GPU_CHEST_LOWER='pectoralis-major-sternal';
const gpuSplit=ids=>!!ids&&ids[3]===GPU_CHEST_LOWER;
function gpuChestLow(act,count,ids){
 if(count!==4||(ids&&ids[3]!=null&&!gpuSplit(ids)))return 0;
 const low=(act[3]-.52*act[0])/.48;
 return Number.isFinite(low)?low:0;
}
// Channel id of a picked group. Both chest channels share group 1, reported as the whole muscle.
const gpuGroupId=(ids,g)=>!g?null:g===1&&gpuSplit(ids)?'pectoralis-major':ids[g-1]??null;
// Resolve one renderable frame; allocation-free when `out` is reused.
// sample: clip sample or null. fallback: legacy {bones,act,morph,phase} or null.
// channels: ordered channel ids for mesh groups 1..K.
function gpuResolve(sample,fallback,channels,out){
 out=out||{bones:new Float32Array(GPU_MAX_BONES*16),act:new Float32Array(GPU_MAX_CHANNELS),boneCount:0,channelCount:0,chestLow:0,morph:0,phase:'',channels:[],gripDrift:0,source:'none'};
 const B=out.bones,A=out.act;
 out.gripDrift=0;
 const named=Array.isArray(channels)&&channels.length?channels:null;
 const legacy=()=>{
  if(!fallback){out.source='none';return out}
  const fb=gpuMatrices(fallback.bones)||new Float32Array(0),n=Math.min(GPU_MAX_BONES,fb.length/16);
  B.fill(0);for(let i=0;i<n*16;i++)B[i]=fb[i];
  A.fill(0);const fa=fallback.act||[],k=Math.min(GPU_MAX_CHANNELS,fa.length);for(let i=0;i<k;i++)A[i]=fa[i];
  out.chestLow=gpuChestLow(A,k,named);
  out.boneCount=n;out.channelCount=Math.max(k,3);out.morph=+fallback.morph||0;out.phase=fallback.phase||'';
  out.channels=named||[];out.source='procedural';return out;
 };
 if(!sample)return legacy();
 const sb=gpuMatrices(sample.bones);
 if(!sb||!sb.length||!gpuFinite(sb))return legacy();
 // Identity base, then the clip palette (authoritative for the slots it carries).
 B.fill(0);for(let i=0;i<GPU_MAX_BONES;i++)B[i*16]=B[i*16+5]=B[i*16+10]=B[i*16+15]=1;
 let n=Math.min(GPU_MAX_BONES,sb.length/16);
 for(let i=0;i<n*16;i++)B[i]=sb[i];
 // Named equipment fills animated slots only when the palette does not reach them.
 const eq=sample.equipment;
 if(eq&&typeof eq==='object'&&!ArrayBuffer.isView(eq)&&!Array.isArray(eq))for(const k of Object.keys(eq)){
  const s=GPU_EQUIPMENT_SLOT[k],m=eq[k];
  if(s===undefined||s<n||!m||m.length!==16||!gpuFinite(m))continue;
  for(let j=0;j<16;j++)B[s*16+j]=m[j];n=Math.max(n,s+1);
 }
 out.boneCount=Math.max(n,GPU_BASE_BONES);
 // Grips are hand contact positions; report drift from hand bones (3 = L, 6 = R).
 const g=sample.grips;
 if(g&&typeof g==='object')for(const [side,slot] of [['L',3],['R',6]]){
  const p=g[side];if(!p||p.length<3||!gpuFinite(p,0,3))continue;
  if(p.length>=4&&!(p[3]>0))continue;
  const d=Math.hypot(p[0]-B[slot*16+12],p[1]-B[slot*16+13],p[2]-B[slot*16+14]);
  if(Number.isFinite(d))out.gripDrift=Math.max(out.gripDrift,d);
 }
 // Activation: ArrayLike in group order (clips.js act), else named {id:value} via channels.
 const act=sample.act,vals=act&&typeof act==='object'&&typeof act.length!=='number'?act:(sample.channels&&typeof sample.channels==='object'&&!Array.isArray(sample.channels)?sample.channels:null);
 const ids=named||(Array.isArray(sample.channels)?sample.channels:act&&typeof act==='object'&&typeof act.length!=='number'?Object.keys(act):[]);
 A.fill(0);let k=0;
 if(act&&typeof act.length==='number'){k=Math.min(GPU_MAX_CHANNELS,act.length);for(let i=0;i<k;i++)A[i]=act[i]}
 else if(vals&&ids.length){k=Math.min(GPU_MAX_CHANNELS,ids.length);for(let i=0;i<k;i++)A[i]=ids[i]==null?0:+vals[ids[i]]}
 else if(fallback&&fallback.act){const fa=fallback.act;k=Math.min(GPU_MAX_CHANNELS,fa.length);for(let i=0;i<k;i++)A[i]=fa[i]}
 for(let i=0;i<GPU_MAX_CHANNELS;i++)A[i]=Number.isFinite(A[i])?Math.max(0,Math.min(1,A[i])):0;
 out.chestLow=gpuChestLow(A,k,ids);
 out.channelCount=Math.min(GPU_MAX_CHANNELS,Math.max(k,ids.length,3));
 let m=sample.morph;if(m&&typeof m==='object')m=m.chest??Object.values(m)[0];
 out.morph=Number.isFinite(+m)&&m!==null&&m!==''?+m:(fallback?+fallback.morph||0:0);
 out.phase=sample.phase||(fallback&&fallback.phase)||'';
 out.channels=ids;out.source='clip';
 return out;
}
// Focus request (group number or channel id) -> mesh group number.
function gpuFocus(focus,channels){
 if(typeof focus==='number')return focus|0;
 if(typeof focus==='string'&&gpuSplit(channels)&&(focus==='pectoralis-major'||focus===channels[3]))return 1;
 if(typeof focus==='string'&&channels){const i=channels.indexOf(focus);return i<0?0:i+1}
 return 0;
}
function useGPU(canvas,V,I){
 const gl=canvas.getContext('webgl2',{antialias:true,alpha:false,preserveDrawingBuffer:false,powerPreference:'low-power'});
 if(!gl)return null;
 // Uniform budget: WebGL 2 guarantees 256 vertex vec4s; each mat4 costs 4, camera 4.
 const vecs=gl.getParameter(gl.MAX_VERTEX_UNIFORM_VECTORS);
 const maxBones=typeof vecs==='number'&&vecs>0?Math.max(GPU_BASE_BONES,Math.min(GPU_MAX_BONES,Math.floor((vecs-8)/4))):GPU_BASE_BONES;
 const pg=gl.createProgram();
 function shader(type,src){
  const s=gl.createShader(type);gl.shaderSource(s,src);gl.compileShader(s);
  if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw new Error(gl.getShaderInfoLog(s));
  gl.attachShader(pg,s);
 }
 shader(gl.VERTEX_SHADER,`#version 300 es
  layout(location=0) in vec3 position;
  layout(location=1) in vec3 normal;
  layout(location=2) in vec3 delta;
  layout(location=3) in vec3 albedo;
  layout(location=4) in vec4 info;
  uniform mat4 bones[${maxBones}];
  uniform mat4 camera;
  uniform float morph;
  out vec3 N,base,pt;
  out vec3 muscle;
  void main(){
    mat4 m=bones[clamp(int(info.x+.5),0,${maxBones-1})];
    vec4 w=m*vec4(position+delta*morph,1.);
    N=mat3(m)*normal;pt=position;base=albedo;muscle=info.yzw;
    gl_Position=camera*w;
  }`);
 shader(gl.FRAGMENT_SHADER,`#version 300 es
  precision highp float;
  uniform float activation[${GPU_MAX_CHANNELS}];
  uniform float chestLow;
  uniform mat4 camera;
  uniform int focus, picking;
  in vec3 N,base,pt,muscle;
  out vec4 color;
  void main(){
   int group=int(muscle.x+.5);
   if(picking>0){color=vec4(float(group)/255.,0.,0.,1.);return;}
   vec3 eye=normalize(-vec3(camera[0][2],camera[1][2],camera[2][2]));
   vec3 n=normalize(N);
   if(dot(n,eye)<0.) n=-n;
   vec3 right=normalize(vec3(camera[0][0],camera[1][0],camera[2][0]));
   vec3 up=normalize(vec3(camera[0][1],camera[1][1],camera[2][1]));
   vec3 key=normalize(vec3(.36,-.20,.61)+.54*up+.53*eye-.4*right);
   float lam=max(dot(n,key),0.);
   float view=max(dot(n,eye),0.);
   float rim=pow(max(0.,1.-view),2.8);
   float diff=.37+.53*lam+.25*view+.11*max(0.,dot(n,right));
   float shine=pow(max(0.,dot(n,normalize(key+eye))),24.);
   vec3 c=base*diff+vec3(.79,.9,1.)*(.18*rim+.10*shine);
   if(group>0){
     float v=activation[clamp(group-1,0,${GPU_MAX_CHANNELS-1})]*muscle.y;
     if(group==1)v+=chestLow*(1.-muscle.y);
     float f=muscle.z;
     float grain=sin(169.*f+1.3*sin(78.*pt.x)+.29*sin(f*43.))+.51*sin(370.*f+sin(pt.y*112.));
     float fiber=1.+.057*grain*(1.-smoothstep(.002,.016,fwidth(f)));
     vec3 activeColor=mix(vec3(.014,.11,.27),vec3(.02,.48,.87),min(1.,v*1.94));
     activeColor=mix(activeColor,vec3(.32,.83,1.),max(0.,2.*v-1.));
     vec3 hue=activeColor*(.47+.55*diff)*fiber+vec3(.08,.13,.18)*(rim+.58*shine);
     c=mix(c,hue,smoothstep(0.,.54,muscle.y));
     if(focus>0&&focus!=group)c=mix(c,vec3(.45,.51,.58)*diff,.93);
     if(focus==group)c+=vec3(.025,.065,.09);
   }
   color=vec4(c,1.);
  }`);
 gl.linkProgram(pg);
 if(!gl.getProgramParameter(pg,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(pg));
 gl.useProgram(pg);gl.enable(gl.DEPTH_TEST);
 gl.bindBuffer(gl.ARRAY_BUFFER,gl.createBuffer());gl.bufferData(gl.ARRAY_BUFFER,V,gl.STATIC_DRAW);
 gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,gl.createBuffer());gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,I,gl.STATIC_DRAW);
 for(let k=0;k<5;k++){gl.enableVertexAttribArray(k);gl.vertexAttribPointer(k,k===4?4:3,gl.FLOAT,false,64,k*12)}
 const u=Object.fromEntries(['camera','activation[0]','chestLow','morph','bones[0]','focus','picking'].map(n=>[n,gl.getUniformLocation(pg,n)]));
 // Preallocated per-frame buffers (no allocation in the render loop).
 const actBuf=new Float32Array(GPU_MAX_CHANNELS),frameBuf=gpuResolve(null,null,null);
 let channels=[],channelCount=3;
 const lost=()=>typeof gl.isContextLost==='function'&&gl.isContextLost()===true;
 function paint(pick){
  gl.viewport(0,0,canvas.width,canvas.height); // here, not in upload: a pick can follow a resize before the next draw
  gl.uniform1i(u.picking,pick);
  if(pick)gl.clearColor(0,0,0,1);else gl.clearColor(3/255,12/255,27/255,1);
  gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
  gl.drawElements(gl.TRIANGLES,I.length,gl.UNSIGNED_INT,0);
 }
 function upload(bones,count,cam,act,focus,morph,chestLow){
  const n=Math.min(maxBones,Math.floor(bones.length/16),count||Infinity);
  gl.uniformMatrix4fv(u['bones[0]'],false,bones.length===n*16?bones:bones.subarray?bones.subarray(0,n*16):bones.slice(0,n*16));
  gl.uniformMatrix4fv(u.camera,false,cam);
  actBuf.fill(0);for(let i=0;i<Math.min(GPU_MAX_CHANNELS,act.length);i++)actBuf[i]=act[i];
  gl.uniform1fv(u['activation[0]'],actBuf);gl.uniform1i(u.focus,focus);gl.uniform1f(u.morph,morph);gl.uniform1f(u.chestLow,chestLow);
  draw.last={bones:n,act:Array.from(actBuf),focus,morph,chestLow};
 }
 // draw(bones,cam,act,focus,morph): legacy signature, unchanged. Like useCPU, the
 // first argument may instead be a clip sample; then the third argument is an
 // optional hint: channel ids for groups 1..3 (strings) or fallback activations.
 // A 4-value act is a split-chest frame: act[3] is the lower chest (see gpuChestLow).
 function draw(B,cam,act,focus,morph){
  if(lost())throw Error('WebGL context lost');
  if(B&&!ArrayBuffer.isView(B)&&!Array.isArray(B)){
   const hint=act&&typeof act[0]==='string'?act:null,numeric=act&&typeof act[0]==='number'?act:null;
   const f=gpuResolve(B,numeric?{bones:B.bones,act:numeric,morph}:null,hint||draw.channels,frameBuf);
   if(f.source==='none')throw Error('Invalid clip sample');
   return commit(f,cam,focus);
  }
  channels=Array.isArray(draw.channels)?draw.channels:[];
  channelCount=Math.max(3,Math.min(GPU_MAX_CHANNELS,act.length));
  upload(B,0,cam,act,gpuFocus(focus,channels),morph,gpuChestLow(act,act.length,channels));paint(0);
 }
 function commit(f,cam,focus){
  channels=f.channels||[];channelCount=Math.min(GPU_MAX_CHANNELS,f.channelCount);
  upload(f.bones,f.boneCount,cam,f.act,gpuFocus(focus,channels),f.morph,f.chestLow);paint(0);
  return f;
 }
 // draw.frame(sample,cam,focus,{fallback,channels}): sample from clip.sample(t) or
 // null; fallback is the procedural frame for the same exercise and t, used when the
 // sample is absent or invalid. Returns the resolved frame (source 'clip'|'procedural').
 draw.frame=(sample,cam,focus,opts={})=>{
  if(lost())throw Error('WebGL context lost');
  const f=gpuResolve(sample,opts.fallback||null,opts.channels||draw.channels,frameBuf);
  if(f.source==='none')throw Error('No clip sample or fallback frame');
  return commit(f,cam,focus);
 };
 // Same shape as useCPU().clip: samples the clip at t on its own timeline.
 draw.clip=(clip,t,cam,focus,ids)=>{
  const s=clip&&typeof clip.sample==='function'?clip.sample(t):null;
  if(!s||!s.bones)return null;
  return draw.frame(s,cam,focus,{channels:ids||draw.channels||null});
 };
 draw.resolve=(s,hint,morph)=>gpuResolve(s||null,hint&&typeof hint[0]==='number'?{bones:s&&s.bones,act:hint,morph}:null,hint&&typeof hint[0]==='string'?hint:draw.channels,gpuResolve(null,null,null));
 draw.channels=null;
 // Picks draw group ids into a single-sample buffer and read only from it: resolving the antialiased
 // canvas averages ids at edges (3 over 0 becomes 1 or 2). Any failure throws, so the caller can
 // switch to the CPU renderer. A failed buffer is discarded and the next pick builds a new one.
 let ids=null;
 function bindIds(){
  const w=canvas.width,h=canvas.height,b=ids||{w:0,h:0};
  ids=null;
  try{
   if(!b.fb){b.fb=gl.createFramebuffer();b.color=gl.createRenderbuffer();b.depth=gl.createRenderbuffer()}
   // A null framebuffer would leave the canvas bound, and the canvas reports itself complete.
   if(!b.fb||!b.color||!b.depth)throw Error('Pick buffer unavailable');
   gl.bindFramebuffer(gl.FRAMEBUFFER,b.fb);
   if(b.w!==w||b.h!==h){
    for(const [rb,format,at] of [[b.color,gl.RGBA8,gl.COLOR_ATTACHMENT0],[b.depth,gl.DEPTH_COMPONENT24,gl.DEPTH_ATTACHMENT]]){
     gl.bindRenderbuffer(gl.RENDERBUFFER,rb);gl.renderbufferStorage(gl.RENDERBUFFER,format,w,h);
     gl.framebufferRenderbuffer(gl.FRAMEBUFFER,at,gl.RENDERBUFFER,rb);
    }
    b.w=w;b.h=h;
   }
   if(gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE||gl.getError()!==gl.NO_ERROR)throw Error('Pick buffer unavailable');
   ids=b;
  }finally{
   if(!ids){gl.deleteFramebuffer(b.fb||null);gl.deleteRenderbuffer(b.color||null);gl.deleteRenderbuffer(b.depth||null)}
  }
 }
 const readGroup=(x,y)=>{
  if(!(x>=0&&y>=0&&x<1&&y<1))return 0;
  if(lost())throw Error('WebGL context lost');
  const result=new Uint8Array(4);
  try{
   for(let i=0;i<8&&gl.getError()!==gl.NO_ERROR;i++); // drop errors from before this pick
   bindIds();paint(1);
   gl.readPixels(Math.floor(x*canvas.width),Math.floor((1-y)*canvas.height),1,1,gl.RGBA,gl.UNSIGNED_BYTE,result);
   if(lost()||gl.getError()!==gl.NO_ERROR)throw Error('Pick read failed');
  }finally{gl.bindFramebuffer(gl.FRAMEBUFFER,null);paint(0)}
  const id=result[0];return id<=channelCount?id:0;
 };
 // Legacy: mesh group number (0 = none), consumed by the player's select/toggle.
 draw.pick=(x,y)=>readGroup(x,y);
 // {group, channel}: channel is the clip's channel id for that group, or null.
 draw.pickChannel=(x,y)=>{const g=readGroup(x,y);return {group:g,channel:gpuGroupId(channels,g)}};
 draw.limits={maxBones,maxChannels:GPU_MAX_CHANNELS};
 draw.replace=(data,faces)=>{V=data;I=faces;gl.bufferData(gl.ARRAY_BUFFER,V,gl.STATIC_DRAW);gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,I,gl.STATIC_DRAW)};
 return draw;
}
