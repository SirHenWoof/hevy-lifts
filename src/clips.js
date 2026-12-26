/* Multi-clip motion loader for the "hevy-clips/1" bundle.
 * Vocabulary: blender/contract/vocab-v1.json. Schema doc: blender/contract/bundle-v1.md.
 *
 * Conventions: time in seconds, 30 fps, Z-up, renderer matrices are column-major 4x4.
 * Plain ES2015 + typed arrays only: no fetch, streams, DecompressionStream, atob or DOM,
 * so the same code runs in the offline page, in node's vm and in Web Workers.
 *
 * PUBLIC INTERFACE (for gpu / cpu / player owners)
 *  createClips(bundle, {exercises, legacyPoses, clipsData}) -> clips
 *   bundle      parsed bundle.json object, JSON text, a single hevy-clip-fragment/1, or null.
 *               Invalid clips are dropped and listed in clips.errors, never thrown.
 *   clipsData   clips.bin as ArrayBuffer/Uint8Array when tracks use {offset, width}; the
 *               build embeds it instead as bundle.clipsData.b64 (float32le).
 *   exercises   workout.json exercises; orders activation channels like ex.parts.
 *   legacyPoses Float32Array(91*76) from unpack(); provides the approved flat bench
 *               ("dumbbell-bench-press") when the bundle has no valid bench clip.
 *  clips.get(id) -> clip | null   (stable exercise ID from workout.json)
 *  clips.ids() -> [id], clips.errors -> [{id, error}]
 *  clip = {id, duration, loop, fps, samples, source, start?, geometry?, hasRoot, legacy,
 *          channels:[id]        activation channel ids in bundle (declared) order,
 *          groupChannels:[id|null] x3  channel id behind act[0..2] / mesh groups 1..3
 *                        (x4 for a split-chest incline clip, see SPLIT CHEST);
 *                        read from the v1.1 manifest field when present, else derived
 *                        from exercises[i].parts (v1.0 manifests),
 *          equipmentNames:[name], time(t) -> wrapped seconds,
 *          sample(t) -> {bones, act, morph, grips:{L,R}, equipment:{name:Float32Array(16)},
 *                        channels:{id:value} (an OBJECT keyed by channel id, every channel),
 *                        groupChannels (same array as clip.groupChannels), phase}}
 *   bones  Float32Array(14*16) palette with the makeMotion() layout: 0 root, 1-3 upper
 *          arm/forearm/hand L, 4-6 the same R, 7 static kit, 8 weight-stack, 9 cable,
 *          10 cable.L, 11 cable.R, 12 cable-junction. Only slots 0-6 and 8-12 are animated;
 *          slot 7 stays identity because kit geometry is exported in world space.
 *   act    Float32Array(3) ordered like exercises[i].parts. morph is the chest shape key.
 *   SPLIT CHEST (contract 1.2, incline only): channels pectoralis-major-clavicular (upper) and
 *          pectoralis-major-sternal (lower) replace pectoralis-major. act then has 4 values:
 *          [upper, deltoid, triceps, lower]. act[3] has no mesh group of its own; gpu.js and
 *          cpu.js blend it into group 1, so the chest stays one tappable muscle.
 *   grips  {L,R} Float32Array(4) [x, y, z, contact]; contact comes from the nearer sample.
 *   Arrays are reused between calls; copy them to keep a frame.
 *   Looping clips wrap at clip.duration (t === duration gives the last sample); one-shot
 *   clips clamp to [0, duration].
 *  useRig(posesOrClip) in decode.js -> t => {bones, act, morph} also accepts a clip.
 *  makeClipMotion(clips, procedural, {exercises, motionSource}) -> rig(e, t)
 *   Drop-in for makeMotion(poses)(e, t): returns {bones, act, morph, phase, source} or null
 *   when the lift is unsupported (the source the setting asks for cannot play here). Show
 *   "Animation unavailable" for null; never substitute another lift's motion.
 *   rig.duration(e), rig.source(e) -> 'clip'|'procedural'|null, rig.supported(e).
 *   FALLBACK SWITCH motionSource: 'procedural' (default until review passes) | 'clip' |
 *   {"<exercise-id>": 'clip'|'procedural', "*": default}. 'clip' falls back to the
 *   procedural path when the clip is missing or invalid. 'procedural' never plays a clip:
 *   where kinematics.js is not valid (the lift is not at its original list position, or has
 *   no procedural motion), rig(e, t) and rig.source(e) are null and clipFor(id) is null.
 */
const CLIP_SCHEMA='hevy-clips/1',CLIP_FRAGMENT='hevy-clip-fragment/1',CLIP_FPS=30,CLIP_SLOTS=14;
const DEFAULT_MOTION_SOURCE='procedural';
// kinematics.js branches on the original list position of each exercise.
const PROCEDURAL_ORDER=['stretching','dumbbell-shoulder-press','dumbbell-incline-bench-press','dumbbell-bicep-curl','dumbbell-bench-press','triceps-rope-pushdown','machine-seated-row'];
const BONE_SLOTS={'root':0,'Upper arm.L':1,'Forearm.L':2,'Hand.L':3,'Upper arm.R':4,'Forearm.R':5,'Hand.R':6};
const BONES_WITH_ROOT=['root','Upper arm.L','Forearm.L','Hand.L','Upper arm.R','Forearm.R','Hand.R'];
// Animated equipment slots used by assemble(). Hand-held props (slots 3/6) and static kit
// (slot 7) are reported in sample().equipment but never overwrite the palette.
const EQUIPMENT_SLOTS={'weight-stack':8,'cable':9,'cable.L':10,'cable.R':11,'cable-junction':12};
const REQUIRED_EQUIPMENT={dumbbell:['dumbbell.L','dumbbell.R'],cable:['cable','cable-junction'],machine:['machine'],none:[]};
// assemble() draws rods and plates on slots 8-12 for these lifts, so they need all five.
const PALETTE_EQUIPMENT={'triceps-rope-pushdown':Object.keys(EQUIPMENT_SLOTS),'machine-seated-row':Object.keys(EQUIPMENT_SLOTS)};
const CHANNEL_ALIASES={'chest':'pectoralis-major','upper-chest':'pectoralis-major','delts':'deltoid','front-delts':'deltoid','triceps':'triceps-brachii','biceps':'biceps-brachii','forearms':'forearm','lats':'latissimus-dorsi','upper-back':'trapezius'};
const CHEST_UPPER='pectoralis-major-clavicular',CHEST_LOWER='pectoralis-major-sternal',CHEST_SPLIT_CLIP='dumbbell-incline-bench-press';
const LEGACY_CHANNELS=['pectoralis-major','deltoid','triceps-brachii'];
const slugName=s=>String(s).toLowerCase().replace(/[^a-z0-9.]+/g,'-').replace(/^-|-$/g,'');
function base64Floats(text){
 const abc='ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/',lut=new Int16Array(128).fill(-1);
 for(let k=0;k<64;k++)lut[abc.charCodeAt(k)]=k;
 const src=String(text).replace(/[\s=]/g,''),bytes=new Uint8Array(src.length*3>>2);
 let acc=0,bits=0,o=0;
 for(let k=0;k<src.length;k++){
  const c=src.charCodeAt(k),v=c<128?lut[c]:-1;
  if(v<0)throw Error('bad base64');
  acc=(acc<<6|v)&0xffffff;bits+=6;
  if(bits>=8){bits-=8;bytes[o++]=acc>>bits&255}
 }
 if(o%4)throw Error('float data is not a multiple of 4 bytes');
 const view=new DataView(bytes.buffer),out=new Float32Array(o/4);
 for(let i=0;i<out.length;i++)out[i]=view.getFloat32(4*i,true);
 return out;
}
// A track is a number array (nesting allowed), a typed array, or {dtype:'f32', b64:'...'}.
function trackData(x,name){
 if(x==null)return null;
 if(x instanceof Float32Array)return x;
 if(ArrayBuffer.isView(x))return Float32Array.from(x);
 if(Array.isArray(x)){
  const flat=[];
  (function walk(a){for(const v of a){if(Array.isArray(v))walk(v);else flat.push(v)}})(x);
  return Float32Array.from(flat,v=>typeof v==='number'?v:NaN);
 }
 if(typeof x==='object'){
  const inner=x.b64!==undefined?x:x.data!==undefined?x.data:x.values;
  if(inner&&typeof inner==='object'&&typeof inner.b64==='string'){
   if(inner.dtype&&inner.dtype!=='f32'&&inner.dtype!=='float32')throw Error(name+': unsupported dtype '+inner.dtype);
   return base64Floats(inner.b64);
  }
  if(inner!==undefined&&inner!==x)return trackData(inner,name);
 }
 throw Error(name+': unsupported track encoding');
}
// {name:track} or [{id|name, label?, data|values}] -> [{id, label, data}] in declared order.
function namedTracks(x,name){
 if(x==null)return [];
 if(Array.isArray(x))return x.map((c,i)=>{
  const id=c&&(c.id!==undefined?c.id:c.name);
  if(typeof id!=='string'||!id)throw Error(name+'['+i+'] needs an id');
  return {id,label:c.label,data:trackData(c.data!==undefined?c.data:c.values,name+'.'+id)};
 });
 if(typeof x==='object'&&!ArrayBuffer.isView(x))return Object.keys(x).map(k=>({id:k,data:trackData(x[k],name+'.'+k)}));
 throw Error(name+': expected named tracks');
}
function checkTrack(data,n,width,name){
 if(!data||data.length!==n*width)throw Error(name+': expected '+n*width+' values, got '+(data?data.length:0));
 for(let i=0;i<data.length;i++)if(!Number.isFinite(data[i]))throw Error(name+': non-finite value at '+i);
}
// Contract layout: {channels:[id], data:[[sample-major, channels interleaved]]}.
// Returns [{id, data}] de-interleaved per channel, or null for other encodings.
function channelTable(track,width,name){
 if(!track||typeof track!=='object'||!Array.isArray(track.channels)||track.data===undefined)return null;
 const ids=track.channels,k=ids.length*width;
 if(!k)return [];
 if(Array.isArray(track.data))track.data.forEach((row,i)=>{if(Array.isArray(row)&&row.length!==k)throw Error(name+': sample '+i+' has '+row.length+' values, expected '+k)});
 const flat=trackData(track.data,name);
 if(flat.length%k)throw Error(name+': '+flat.length+' values is not a multiple of '+k);
 const n=flat.length/k;
 return ids.map((id,c)=>{
  if(typeof id!=='string'||!id)throw Error(name+': channel '+c+' needs an id');
  const d=new Float32Array(n*width);
  for(let i=0;i<n;i++)for(let j=0;j<width;j++)d[i*width+j]=flat[i*k+c*width+j];
  return {id,data:d};
 });
}
function buildClip(raw,opts){
 opts=opts||{};
 if(!raw||typeof raw!=='object')throw Error('clip must be an object');
 const id=raw.id,legacy=!!opts.legacy;
 if(typeof id!=='string'||!id)throw Error('missing stable id');
 const duration=Number(raw.duration);
 if(!(duration>0&&Number.isFinite(duration)))throw Error('duration must be a positive number of seconds');
 const fps=raw.fps===undefined?(opts.fps===undefined?CLIP_FPS:opts.fps):raw.fps;
 if(fps!==CLIP_FPS)throw Error('fps must be '+CLIP_FPS);
 const n=Math.round(duration*fps)+1;
 if(n<2)throw Error('needs at least two samples');
 // bundle-v1.md: duration*30 must be a whole number of frames (within 1e-6).
 if(Math.abs(duration*fps-(n-1))>1e-6)throw Error('duration*30 must be an integer frame count');
 if(raw.samples!==undefined&&raw.samples!==n)throw Error('samples must be round(duration*30)+1 = '+n);
 const tr=raw.tracks||{};
 // Bones: named by the track's channels, else by a bones list on the clip or bundle.
 const tb=tr.bones;
 if(tb&&Array.isArray(tb.channels)&&Array.isArray(tb.data))tb.data.forEach((row,i)=>{if(Array.isArray(row)&&row.length!==tb.channels.length*12)throw Error('bones: sample '+i+' has '+row.length+' values, expected '+tb.channels.length*12)});
 const bones=trackData(tb&&tb.channels?tb.data:tb,'bones');
 if(!bones)throw Error('bones track required');
 const order=tb&&Array.isArray(tb.channels)?tb.channels:Array.isArray(raw.bones)?raw.bones:Array.isArray(opts.bones)?opts.bones:null;
 // Never guess from the length: root plus five arm bones is as long as six arm bones.
 if(!order)throw Error('bones: track has no bone names (channels)');
 const slots=order.map(b=>BONE_SLOTS[b]);
 if(slots.some(s=>s===undefined)||new Set(slots).size!==slots.length)throw Error('unknown or repeated bone names');
 // All six arm bones are required (bundle-v1.md); a missing one would keep an identity matrix.
 const lost=BONES_WITH_ROOT.slice(1).filter(b=>!order.includes(b));
 if(lost.length)throw Error('bones: missing '+lost.join(', '));
 checkTrack(bones,n,order.length*12,'bones');
 // bundle-v1 always carries root. Without it, slot 0 is borrowed from the procedural motion by
 // makeClipMotion()/clipFor(); the legacy bench root is identity by contract.
 const hasRoot=slots.indexOf(0)>=0;
 let morph=tr.morph;
 const mt=channelTable(morph,1,'morph');
 if(mt){const c=mt.find(x=>x.id==='chest')||mt[0];morph=c?c.data:null}
 else if(morph&&typeof morph==='object'&&!Array.isArray(morph)&&!ArrayBuffer.isView(morph)&&morph.b64===undefined)morph=morph.chest!==undefined?morph.chest:morph[Object.keys(morph)[0]];
 morph=trackData(morph,'morph');
 if(morph)checkTrack(morph,n,1,'morph');
 else if(legacy)morph=new Float32Array(n);
 else throw Error('morph track required');
 const channels=channelTable(tr.activation,1,'activation')||namedTracks(tr.activation,'activation');
 if(!channels.length)throw Error('activation needs at least one named channel');
 for(const c of channels){
  checkTrack(c.data,n,1,'activation.'+c.id);
  for(let i=0;i<n;i++)if(c.data[i]<-1e-6||c.data[i]>1+1e-6)throw Error('activation.'+c.id+' outside 0..1');
 }
 // Split chest: both channels or neither, never beside pectoralis-major, and only on the incline
 // press, the one lift whose chest vertices carry the upper/lower field (geom.js assemble()).
 const upperAt=channels.findIndex(c=>c.id===CHEST_UPPER),lowerAt=channels.findIndex(c=>c.id===CHEST_LOWER),split=upperAt>=0||lowerAt>=0;
 if(split){
  if(upperAt<0||lowerAt<0)throw Error('activation needs both '+CHEST_UPPER+' and '+CHEST_LOWER);
  if(channels.some(c=>c.id==='pectoralis-major'))throw Error('activation cannot mix pectoralis-major with the split chest channels');
  if(id!==CHEST_SPLIT_CLIP)throw Error('split chest channels are only defined for '+CHEST_SPLIT_CLIP);
 }
 const grips={L:null,R:null},gt=channelTable(tr.grips,4,'grips'),g=gt?{}:tr.grips;
 if(gt)for(const c of gt)g[c.id]=c.data;
 if(!g&&!legacy)throw Error('grips track required');
 for(const side of ['L','R']){
  const d=g?trackData(g[side],'grips.'+side):null;
  if(d)checkTrack(d,n,4,'grips.'+side);
  else if(!legacy)throw Error('grips.'+side+' required');
  grips[side]=d;
 }
 if(tr.equipment==null&&!legacy)throw Error('equipment track required (use {} for none)');
 const equipment=channelTable(tr.equipment,12,'equipment')||namedTracks(tr.equipment,'equipment');
 for(const e of equipment)checkTrack(e.data,n,12,'equipment.'+e.id);
 const have=new Set(equipment.map(e=>e.id));
 const etype=raw.equipment&&typeof raw.equipment==='object'&&raw.equipment.type!==undefined?raw.equipment.type:raw.equipmentType;
 if(etype!==undefined&&!REQUIRED_EQUIPMENT[etype])throw Error('unknown equipment type '+etype);
 for(const need of (REQUIRED_EQUIPMENT[etype]||[]).concat(PALETTE_EQUIPMENT[id]||[]))
  if(!have.has(need))throw Error('equipment.'+need+' required for '+id);
 // Activation slots follow the exercise's displayed parts, falling back to declared order.
 const keys=channels.map(c=>[slugName(c.id),c.label?slugName(c.label):null]);
 const find=part=>{
  const s=slugName(part),alias=CHANNEL_ALIASES[s];
  let j=keys.findIndex(k=>k[0]===s||k[1]===s);
  if(j<0&&alias)j=keys.findIndex(k=>k[0]===alias);
  return j;
 };
 const parts=opts.parts||[],slot=[];
 if(raw.groupChannels!==undefined){
  // bundle-v1.md v1.1: the manifest names the channel behind each shader slot; it wins.
  const gc=raw.groupChannels;
  if(!Array.isArray(gc)||!gc.length)throw Error('groupChannels must be a non-empty array');
  for(let i=0;i<3;i++){
   const g=gc[i];
   if(g===undefined||g===null){slot.push(-1);continue}
   const j=channels.findIndex(c=>c.id===g);
   if(j<0)throw Error('groupChannels['+i+'] '+g+' is not an activation channel');
   slot.push(j);
  }
 }else for(let i=0;i<3;i++){
  // v1.0 manifests: follow the exercise's displayed parts, then declared order.
  let j=parts[i]!==undefined?find(parts[i]):-1;
  if(j<0)j=i<channels.length?i:-1;
  slot.push(j);
 }
 if(split){
  if(raw.groupChannels===undefined)slot[0]=upperAt;
  else if(slot[0]!==upperAt||raw.groupChannels[3]!==CHEST_LOWER)throw Error('groupChannels must have '+CHEST_UPPER+' first and '+CHEST_LOWER+' fourth');
  slot[3]=lowerAt;
 }
 const phases=(Array.isArray(raw.phases)?raw.phases:[]).map(p=>Array.isArray(p)?{name:p[1],at:p[0]}:p&&{name:p.name,at:p.unit==='fraction'?p.start*duration:p.start})
  .filter(p=>p&&typeof p.name==='string'&&Number.isFinite(p.at)).sort((a,b)=>a.at-b.at);
 const loop=raw.loop!==false;
 // bundle-v1.md: a looping clip's last sample equals sample 0 on every track (tolerance 1e-3).
 if(loop&&!legacy){
  const closes=(d,w,label)=>{for(let k=0;k<w;k++)if(Math.abs(d[k]-d[(n-1)*w+k])>1e-3)throw Error(label+' does not close the loop')};
  closes(bones,order.length*12,'bones');closes(morph,1,'morph');
  for(const c of channels)closes(c.data,1,'activation.'+c.id);
  for(const side of ['L','R'])if(grips[side])closes(grips[side],4,'grips.'+side);
  for(const e of equipment)closes(e.data,12,'equipment.'+e.id);
 }
 const groupChannels=slot.map(j=>j<0?null:channels[j].id);
 const channelIds=channels.map(c=>c.id);
 // Samples are evenly spaced over [0, duration]. For whole-frame durations the rate is
 // exactly fps, which keeps the arithmetic identical to the legacy t*30 sampler.
 let rate=(n-1)/duration;
 if(Math.abs(rate-fps)<1e-9)rate=fps;
 const palette=new Float32Array(CLIP_SLOTS*16);
 for(let s=0;s<CLIP_SLOTS;s++)palette[16*s]=palette[16*s+5]=palette[16*s+10]=palette[16*s+15]=1;
 const act=new Float32Array(slot.length),gripOut={L:null,R:null},equipOut={},chanOut={};
 for(const side of ['L','R'])if(grips[side])gripOut[side]=new Float32Array(4);
 for(const e of equipment)equipOut[e.id]=new Float32Array(16);
 // sample.channels stays the {id:value} object that gpu.js, cpu.js and tests/motion.cjs read;
 // id lists live on clip.channels (declared order) and groupChannels (act slot order).
 const result={bones:palette,act,morph:0,grips:gripOut,equipment:equipOut,channels:chanOut,groupChannels,phase:''};
 const stride=order.length*12;
 function writeAffine(out,o,data,a,b,w){
  // 12 floats = 4 columns (x, y, z axes, origin) of 3 rows, as written by feedmat().
  let k=0;
  for(let c=o;c<o+16;c+=4)for(let j=0;j<3;j++,k++)out[c+j]=data[a+k]*(1-w)+data[b+k]*w;
  out[o+3]=out[o+7]=out[o+11]=0;out[o+15]=1;
 }
 function time(t){
  t=Number(t);
  if(!Number.isFinite(t))return 0;
  if(t>=0&&t<=duration)return t;
  if(!loop)return t<0?0:duration;
  t-=Math.floor(t/duration)*duration;
  return t>=duration||t<0?0:t;
 }
 function sample(t){
  t=time(t);
  const f=t*rate,i=Math.min(Math.floor(f),n-2),w=f-i,a=i*stride,b=a+stride;
  for(let h=0;h<slots.length;h++)writeAffine(palette,16*slots[h],bones,a+12*h,b+12*h,w);
  for(let h=0;h<slot.length;h++){const c=slot[h];act[h]=c<0?0:channels[c].data[i]*(1-w)+channels[c].data[i+1]*w}
  for(const c of channels)chanOut[c.id]=c.data[i]*(1-w)+c.data[i+1]*w;
  for(const side of ['L','R']){
   const d=grips[side],o=gripOut[side];
   if(!d)continue;
   for(let k=0;k<3;k++)o[k]=d[4*i+k]*(1-w)+d[4*i+4+k]*w;
   o[3]=d[4*(w<.5?i:i+1)+3];
  }
  for(const e of equipment){
   writeAffine(equipOut[e.id],0,e.data,i*12,(i+1)*12,w);
   const s=EQUIPMENT_SLOTS[e.id];
   if(s!==undefined)palette.set(equipOut[e.id],16*s);
  }
  result.morph=morph[i]*(1-w)+morph[i+1]*w;
  let phase='';
  for(const p of phases)if(t>=p.at)phase=p.name;
  result.phase=phase;
  return result;
 }
 const start=Number.isFinite(raw.start)&&raw.start>=0&&raw.start<=1?raw.start:undefined;
 const geometry=Number.isInteger(raw.geometry)?raw.geometry:undefined;
 return {id,duration,loop,fps,samples:n,start,geometry,source:raw.source&&raw.source.kind||(legacy?'legacy-asset':undefined),
  channels:channelIds,groupChannels,equipmentNames:equipment.map(e=>e.id),hasRoot:hasRoot||legacy,legacy,sample,time};
}
// Wrap the legacy pose block (frames x 76: morph, 3 activations, 6 bones x 12) as a clip.
function clipFromLegacyPoses(poses,opts){
 opts=opts||{};
 const stride=76,n=poses.length/stride;
 if(!Number.isInteger(n)||n<2)throw Error('legacy poses must be a multiple of '+stride);
 const bones=new Float32Array(n*72),morph=new Float32Array(n),act=LEGACY_CHANNELS.map(()=>new Float32Array(n));
 for(let i=0;i<n;i++){
  morph[i]=poses[i*stride];
  for(let h=0;h<3;h++)act[h][i]=poses[i*stride+1+h];
  bones.set(poses.subarray(i*stride+4,(i+1)*stride),i*72);
 }
 return buildClip({id:opts.id||'dumbbell-bench-press',duration:(n-1)/CLIP_FPS,loop:true,phases:opts.phases,
  bones:BONES_WITH_ROOT.slice(1),tracks:{bones,morph,activation:LEGACY_CHANNELS.map((id,h)=>({id,data:act[h]}))}},{parts:opts.parts,legacy:true});
}
// Synchronous SHA-256 (hex) so the offline page can check clips.bin without WebCrypto.
function sha256Hex(bytes){
 const K=new Uint32Array(64),H=new Uint32Array([0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19]);
 const frac=x=>(x-Math.floor(x))*4294967296>>>0;
 for(let i=0,p=2;i<64;p++){let prime=true;for(let d=2;d*d<=p;d++)if(p%d===0){prime=false;break}if(prime)K[i++]=frac(Math.cbrt(p))}
 const len=bytes.length,total=((len+9+63)>>6)<<6,m=new Uint8Array(total);
 m.set(bytes);m[len]=0x80;
 const dv=new DataView(m.buffer);dv.setUint32(total-8,Math.floor(len/0x20000000));dv.setUint32(total-4,len*8>>>0);
 const W=new Uint32Array(64),rot=(x,n)=>x>>>n|x<<(32-n);
 for(let o=0;o<total;o+=64){
  for(let i=0;i<16;i++)W[i]=dv.getUint32(o+4*i);
  for(let i=16;i<64;i++){const a=W[i-15],b=W[i-2];W[i]=W[i-16]+(rot(a,7)^rot(a,18)^a>>>3)+W[i-7]+(rot(b,17)^rot(b,19)^b>>>10)}
  let [a,b,c,d,e,f,g,h]=H;
  for(let i=0;i<64;i++){
   const t1=h+(rot(e,6)^rot(e,11)^rot(e,25))+(e&f^~e&g)+K[i]+W[i]>>>0,t2=(rot(a,2)^rot(a,13)^rot(a,22))+(a&b^a&c^b&c)>>>0;
   h=g;g=f;f=e;e=d+t1>>>0;d=c;c=b;b=a;a=t1+t2>>>0;
  }
  H[0]+=a;H[1]+=b;H[2]+=c;H[3]+=d;H[4]+=e;H[5]+=f;H[6]+=g;H[7]+=h;
 }
 return Array.from(H,x=>x.toString(16).padStart(8,'0')).join('');
}
// Read clips.bin (float32le) from options.clipsData or the embedded bundle.clipsData.b64.
function binaryFloats(bundle,source){
 const info=bundle.clipsData;
 if(info&&info.encoding!==undefined&&info.encoding!=='float32le')throw Error('clips.bin encoding must be float32le');
 let all;
 if(source!=null){
  // isView rather than instanceof ArrayBuffer, so buffers from another realm (worker, iframe, vm) work.
  const bytes=ArrayBuffer.isView(source)?new Uint8Array(source.buffer,source.byteOffset,source.byteLength):new Uint8Array(source);
  if(bytes.byteLength%4)throw Error('clips.bin is not a multiple of 4 bytes');
  if(info&&Number.isFinite(info.bytes)&&info.bytes!==bytes.byteLength)throw Error('clips.bin size does not match bundle.json');
  if(info&&typeof info.sha256==='string'&&sha256Hex(bytes)!==info.sha256.toLowerCase())throw Error('clips.bin sha256 does not match bundle.json');
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  all=new Float32Array(bytes.byteLength/4);
  for(let i=0;i<all.length;i++)all[i]=view.getFloat32(4*i,true);
 }else if(info&&typeof info.b64==='string')all=base64Floats(info.b64);
 else return null;
 if(info&&Number.isFinite(info.bytes)&&info.bytes!==all.length*4)throw Error('clips.bin size does not match bundle.json');
 return all;
}
// Point each binary track {offset (bytes), width, stride, channels} at its sample-major slice.
function resolveBinaryTracks(raw,all){
 const tr=raw&&raw.tracks;
 if(!tr||typeof tr!=='object')return raw;
 const out={};
 for(const name of Object.keys(tr)){
  const t=tr[name];
  if(t&&typeof t==='object'&&Number.isFinite(t.offset)&&t.data===undefined){
   if(!all)throw Error(name+': binary track but no clips.bin data');
   const n=raw.samples,start=t.offset/4,len=n*t.width;
   if(!Number.isInteger(n)||!Number.isInteger(t.width)||t.offset%4||start+len>all.length)throw Error(name+': binary track out of range');
   if(Array.isArray(t.channels)&&t.stride>0&&t.channels.length*t.stride!==t.width)throw Error(name+': width does not match channels x stride');
   out[name]={channels:t.channels,data:all.subarray(start,start+len)};
  }else out[name]=t;
 }
 return Object.assign({},raw,{tracks:out});
}
function createClips(bundle,options){
 options=options||{};
 const exercises=options.exercises||[],table=new Map(),errors=[];
 const partsFor=id=>{const e=exercises.find(x=>x&&x.id===id);return e?e.parts:undefined};
 if(typeof bundle==='string'){
  try{bundle=JSON.parse(bundle)}catch(err){errors.push({id:null,error:'bundle is not JSON'});bundle=null}
 }
 let all=null;
 if(bundle&&typeof bundle==='object'&&(bundle.clipsData||options.clipsData!=null)){
  try{all=binaryFloats(bundle,options.clipsData)}catch(err){errors.push({id:null,error:err.message})}
 }
 if(bundle&&typeof bundle==='object'&&bundle.schema===CLIP_FRAGMENT)bundle={schema:CLIP_SCHEMA,fps:CLIP_FPS,clips:[bundle]};
 if(bundle!=null){
  const schema=bundle&&(bundle.schema!==undefined?bundle.schema:bundle.format);
  if(typeof bundle!=='object'||schema!==CLIP_SCHEMA)errors.push({id:null,error:'expected schema '+CLIP_SCHEMA});
  else if(bundle.fps!==undefined&&bundle.fps!==CLIP_FPS)errors.push({id:null,error:'bundle fps must be '+CLIP_FPS});
  else if(bundle.up!==undefined&&String(bundle.up).toUpperCase()!=='Z')errors.push({id:null,error:'bundle must be Z-up'});
  else if(bundle.timeUnit!==undefined&&!/^(s|sec|seconds)$/.test(bundle.timeUnit))errors.push({id:null,error:'bundle time unit must be seconds'});
  else if(bundle.units&&bundle.units.time!==undefined&&!/^(s|sec|seconds)$/.test(bundle.units.time))errors.push({id:null,error:'bundle time unit must be seconds'});
  else{
   const list=Array.isArray(bundle.clips)?bundle.clips:bundle.clips&&typeof bundle.clips==='object'?Object.keys(bundle.clips).map(k=>Object.assign({id:k},bundle.clips[k])):[];
   if(!list.length)errors.push({id:null,error:'bundle has no clips'});
   for(const raw of list){
    const id=raw&&raw.id;
    try{
     if(table.has(id))throw Error('duplicate clip id');
     table.set(id,buildClip(resolveBinaryTracks(raw,all),{parts:partsFor(id),fps:bundle.fps,bones:bundle.bones}));
    }catch(err){errors.push({id:typeof id==='string'?id:null,error:err.message})}
   }
  }
 }
 if(options.legacyPoses&&options.legacyPoses.length&&!table.has('dumbbell-bench-press')){
  try{table.set('dumbbell-bench-press',clipFromLegacyPoses(options.legacyPoses,{parts:partsFor('dumbbell-bench-press')}))}
  catch(err){errors.push({id:'dumbbell-bench-press',error:'legacy poses: '+err.message})}
 }
 return {get:id=>table.get(id)||null,has:id=>table.has(id),ids:()=>Array.from(table.keys()),errors};
}
function makeClipMotion(clips,procedural,options){
 options=options||{};
 const list=options.exercises||(typeof exercises!=='undefined'?exercises:[]);
 const setting=options.motionSource===undefined?DEFAULT_MOTION_SOURCE:options.motionSource;
 const wanted=id=>typeof setting==='string'?setting:setting&&typeof setting==='object'?(setting[id]||setting['*']||DEFAULT_MOTION_SOURCE):DEFAULT_MOTION_SOURCE;
 // kinematics.js reads exercises[e] and branches on e, so it is valid only at its original slot.
 const hasProcedural=e=>!!procedural&&!!list[e]&&PROCEDURAL_ORDER[e]===list[e].id;
 function source(e){
  const ex=list[e];
  if(!ex)return null;
  let clip=clips&&clips.get(ex.id);
  // A clip without root needs the procedural body transform; without one it is not playable.
  if(clip&&!clip.hasRoot&&!hasProcedural(e))clip=null;
  if(wanted(ex.id)==='clip'&&clip)return 'clip';
  return hasProcedural(e)?'procedural':null;
 }
 function rig(e,t){
  const s=source(e);
  if(s==='procedural'){const r=procedural(e,t);r.source=s;return r}
  if(s!=='clip')return null;
  const clip=clips.get(list[e].id),r=clip.sample(t);
  if(!clip.hasRoot)r.bones.set(procedural(e,clip.time(t)/clip.duration*list[e].duration).bones.subarray(0,16),0);
  r.source=s;
  // Without exported phase markers, reuse the procedural label at the same rep fraction.
  if(!r.phase&&hasProcedural(e))r.phase=procedural(e,clip.time(t)/clip.duration*list[e].duration).phase;
  return r;
 }
 rig.source=source;
 rig.supported=e=>source(e)!==null;
 rig.duration=e=>{const s=source(e);return s==='clip'?clips.get(list[e].id).duration:list[e]?list[e].duration:0};
 return rig;
}
// Player seam (src/player.js decodedClip): clipFor(clipId) -> {duration, start?, geometry?, hasRoot,
// sample(t)->{bones,act,morph,phase}} or null to keep the procedural path. Uses the page
// globals clipBundle / clipMotionSource that tools/build.cjs embeds next to this file, and
// the legacy poses from the player's decoded asset for the bench when it exists.
// hasRoot false means the clip carries no body transform and borrows the procedural one.
// Override at runtime with clipFor.motionSource = 'clip' | 'procedural' | {id: ...}.
function clipFor(id){
 const list=typeof exercises!=='undefined'?exercises:[];
 if(!clipFor.library){
  const poses=typeof asset!=='undefined'&&asset&&asset.poses&&asset.poses.length?asset.poses:null;
  clipFor.library=createClips(typeof clipBundle!=='undefined'?clipBundle:null,{exercises:list,legacyPoses:poses});
 }
 const setting=clipFor.motionSource!==undefined?clipFor.motionSource:typeof clipMotionSource!=='undefined'?clipMotionSource:DEFAULT_MOTION_SOURCE;
 const want=typeof setting==='string'?setting:setting&&typeof setting==='object'?(setting[id]||setting['*']||DEFAULT_MOTION_SOURCE):DEFAULT_MOTION_SOURCE;
 const k=PROCEDURAL_ORDER.indexOf(id),procedural=k>=0&&!!list[k]&&list[k].id===id;
 const clip=clipFor.library.get(id);
 if(!clip||want!=='clip')return null;
 if(clip.hasRoot)return {id,duration:clip.duration,start:clip.start,geometry:clip.geometry,source:clip.source,hasRoot:clip.hasRoot,groupChannels:clip.groupChannels,channels:clip.channels,sample:t=>clip.sample(t)};
 // No root: borrow the procedural body transform at the same rep fraction, or refuse.
 if(!procedural||typeof makeMotion!=='function'||typeof asset==='undefined'||!asset||!asset.poses)return null;
 if(!clipFor.procedural)clipFor.procedural=makeMotion(asset.poses);
 const proc=clipFor.procedural,ex=list[k];
 return {id,duration:clip.duration,start:clip.start,geometry:clip.geometry,source:clip.source,hasRoot:clip.hasRoot,groupChannels:clip.groupChannels,channels:clip.channels,
  sample:t=>{const r=clip.sample(t);r.bones.set(proc(k,clip.time(t)/clip.duration*ex.duration).bones.subarray(0,16),0);return r}};
}
