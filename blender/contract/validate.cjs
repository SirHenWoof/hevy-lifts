'use strict';
// Validate hevy-clips/1 bundle directories against blender/contract/bundle-v1.md.
//   node blender/contract/validate.cjs <bundleDir>... [--legacy asset.b64] [--pair] [--require-all] [--expect-source kind]
//   --legacy     compare dumbbell-bench-press with the legacy 91x76 pose block (float32 epsilon)
//   --pair       all given dirs must carry identical clip timing and byte-identical clips.bin (mobile vs full)
//   --require-all  all seven exercise ids must be present
//   --require-split-chest  the incline clip, when present, must carry the upper/lower chest channels (contract 1.2)
//   --expect-source kind  every clip must have source.kind === kind (e.g. blender for published bundles)
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const zlib=require('node:zlib');
const {loadBundle}=require('./read-bundle.cjs');
const root=path.resolve(__dirname,'..','..');
const vocab=JSON.parse(fs.readFileSync(path.join(__dirname,'vocab-v1.json'),'utf8'));
const workout=JSON.parse(fs.readFileSync(path.join(root,'src/workout.json'),'utf8')).exercises;

const args=process.argv.slice(2),dirs=[],opt={};
for(let i=0;i<args.length;i++){
 const a=args[i];
 if(a==='--legacy')opt.legacy=args[++i];
 else if(a==='--expect-source')opt.source=args[++i];
 else if(a==='--pair')opt.pair=true;
 else if(a==='--require-all')opt.all=true;
 else if(a==='--require-group-channels')opt.group=true;
 else if(a==='--require-split-chest')opt.split=true;
 else dirs.push(a);
}
if(!dirs.length){console.error('usage: validate.cjs <bundleDir>... [--legacy asset.b64] [--pair] [--require-all] [--expect-source kind]');process.exit(2)}
let failures=0,checks=0;
const ok=(cond,msg)=>{checks++;if(!cond){failures++;console.log('FAIL',msg)}return cond};
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const EPS_LOOP=1e-3,EPS_ORTHO=1e-3,EPS_LEN=1e-3,GRIP_REACH=.15;

function legacyPoses(file){
 const raw=zlib.gunzipSync(Buffer.from(fs.readFileSync(file,'utf8').trim(),'base64'));
 const n=raw.readUInt32LE(0),p=new Float32Array(91*76);
 for(let i=0;i<p.length;i++)p[i]=raw.readFloatLE(4+n+4*i);
 return p;
}

function validateDir(dir){
 const tag=path.relative(root,path.resolve(dir))||dir;
 const json=JSON.parse(fs.readFileSync(path.join(dir,'bundle.json'),'utf8'));
 ok(json.schema==='hevy-clips/1',tag+': schema');
 ok(json.fps===30&&json.units&&json.units.time==='s'&&json.units.length==='m',tag+': fps 30, seconds, meters');
 ok(['mobile','full'].includes(json.quality),tag+': quality');
 const bin=fs.readFileSync(path.join(dir,json.clipsData.file));
 ok(bin.length===json.clipsData.bytes&&sha(bin)===json.clipsData.sha256,tag+': clips.bin size and sha256 pair with bundle.json');
 if(json.mesh){
  const a=path.join(dir,json.mesh.asset),n=path.join(dir,json.mesh.names);
  if(ok(fs.existsSync(a)&&fs.existsSync(n),tag+': mesh files exist')){
   ok(sha(fs.readFileSync(a))===json.mesh.assetSha256,tag+': asset.b64 sha256');
   ok(sha(fs.readFileSync(n))===json.mesh.namesSha256,tag+': names.json sha256');
   const names=JSON.parse(fs.readFileSync(n,'utf8'));
   const raw=zlib.gunzipSync(Buffer.from(fs.readFileSync(a,'utf8').trim(),'base64'));
   const pieces=JSON.parse(raw.subarray(4,4+raw.readUInt32LE(0)).toString())[3];
   ok(names.length===json.mesh.parts&&pieces.length===names.length,tag+': names.json pairs with asset parts');
   for(const [obj,parts] of Object.entries(json.mesh.bindings||{}))ok(parts.every(p=>names.includes(p)),tag+': binding '+obj+' parts exist');
  }
 }
 const b=loadBundle(dir);
 const ids=json.clips.map(c=>c.id);
 ok(new Set(ids).size===ids.length,tag+': unique clip ids');
 ok(ids.every(id=>vocab.exerciseIds.includes(id)),tag+': clip ids are workout ids');
 ok(JSON.stringify(ids)===JSON.stringify(vocab.exerciseIds.filter(id=>ids.includes(id))),tag+': clips in the fixed motion order');
 if(opt.all)ok(ids.length===7,tag+': all seven clips present');
 // Tracks must tile clips.bin exactly, in clip then track order.
 let expect=0;
 for(const c of json.clips)for(const name of ['bones','morph','activation','grips','equipment']){
  const t=c.tracks[name];
  if(!ok(t,tag+': '+c.id+' has track '+name))continue;
  ok(t.offset===expect,tag+': '+c.id+'.'+name+' offset contiguous');
  ok(t.stride===vocab.tracks[name].stride&&t.width===t.channels.length*t.stride,tag+': '+c.id+'.'+name+' width = channels x stride');
  expect=t.offset+4*c.samples*t.width;
 }
 ok(expect===bin.length,tag+': tracks cover clips.bin exactly');
 for(const c of json.clips){
  const clip=b.clips.get(c.id),T=clip.tracks,n=c.samples,ct=tag+': '+c.id;
  const ex=workout.find(e=>e.id===c.id);
  ok(Number.isInteger(n)&&n===Math.round(c.duration*30)+1&&Math.abs((n-1)-c.duration*30)<1e-6,ct+' samples = round(duration*30)+1');
  ok(ex&&ex.duration===c.duration,ct+' duration matches src/workout.json');
  ok(typeof c.loop==='boolean',ct+' loop flag');
  ok(['blender','legacy-asset','procedural-js','synthetic'].includes(c.source&&c.source.kind),ct+' source.kind');
  if(opt.source)ok(c.source.kind===opt.source,ct+' source.kind is '+opt.source);
  ok(JSON.stringify(T.bones.channels)===JSON.stringify(vocab.bones),ct+' bone channels');
  ok(T.morph.channels.every(x=>vocab.morphChannels.includes(x)),ct+' morph channels');
  const actIds=vocab.activationChannels.map(a=>a.id);
  ok(T.activation.channels.length>0&&T.activation.channels.every(x=>actIds.includes(x)),ct+' activation channels');
  // Split chest: both channels in the fixed order on a listed clip; a single pectoralis-major stays valid.
  const sc=vocab.splitChest,isSplit=T.activation.channels.some(x=>x===sc.upper||x===sc.lower);
  if(isSplit){
   ok(sc.clips.includes(c.id),ct+' split chest channels only on '+sc.clips.join(','));
   ok(JSON.stringify(T.activation.channels)===JSON.stringify(sc.activationOrder),ct+' split chest activation order is '+sc.activationOrder.join(','));
  }
  if(opt.split&&sc.clips.includes(c.id))ok(isSplit,ct+' carries '+sc.upper+' and '+sc.lower);
  ok(JSON.stringify(T.grips.channels)==='["L","R"]',ct+' grip channels');
  if(opt.group||c.groupChannels)ok(JSON.stringify(c.groupChannels)===JSON.stringify(T.activation.channels),ct+' groupChannels = activation channel per shader group slot');
  const objNames=vocab.equipmentObjects.map(o=>o.name);
  ok(vocab.equipmentTypes.includes(c.equipment.type),ct+' equipment type');
  ok(JSON.stringify(T.equipment.channels)===JSON.stringify(c.equipment.objects)&&c.equipment.objects.every(o=>objNames.includes(o)),ct+' equipment objects');
  ok(vocab.requiredEquipment[c.equipment.type].every(o=>c.equipment.objects.includes(o)),ct+' required equipment for '+c.equipment.type);
  // Same per-exercise rule as PALETTE_EQUIPMENT in src/clips.js, which drops a clip that misses one.
  const missing=(vocab.requiredEquipmentByClip[c.id]||[]).filter(o=>!T.equipment.channels.includes(o));
  ok(!missing.length,ct+' required equipment for this exercise'+(missing.length?', missing '+missing.join(','):''));
  for(const s of ['L','R']){
   const g=c.grips[s];
   ok(g&&vocab.gripTypes.includes(g.type),ct+' grip '+s+' type');
   ok(g&&(g.object===null||c.equipment.objects.includes(g.object)),ct+' grip '+s+' object listed');
  }
  if(c.phases){
   ok(c.phases.every((p,i)=>p[0]>=0&&p[0]<=c.duration&&(!i||p[0]>=c.phases[i-1][0])&&typeof p[1]==='string'),ct+' phases sorted within clip');
  }
  let finite=true,range=true,ortho=0,len=0,reach=0,contact=true;
  for(const name of Object.keys(T))for(const v of T[name].data)if(!Number.isFinite(v))finite=false;
  for(const v of T.morph.data)if(v<0||v>1)range=false;
  for(const v of T.activation.data)if(v<0||v>1)range=false;
  for(let i=0;i<n;i++){
   const B=clip.row('bones',i),G=clip.row('grips',i);
   for(let m=0;m<7;m++){
    const col=k=>[B[12*m+3*k],B[12*m+3*k+1],B[12*m+3*k+2]];
    for(let k=0;k<3;k++){
     const u=col(k);ortho=Math.max(ortho,Math.abs(Math.hypot(...u)-1));
     const w=col((k+1)%3);ortho=Math.max(ortho,Math.abs(u[0]*w[0]+u[1]*w[1]+u[2]*w[2]));
    }
   }
   const o=m=>[B[12*m+9],B[12*m+10],B[12*m+11]],dist=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1],a[2]-b[2]);
   for(const s of [1,4]){
    len=Math.max(len,Math.abs(dist(o(s),o(s+1))-vocab.segmentLengths['Upper arm']),Math.abs(dist(o(s+1),o(s+2))-vocab.segmentLengths['Forearm']));
   }
   for(const [k,hand] of [[0,3],[4,6]]){
    if(G[k+3]<0||G[k+3]>1)contact=false;
    if(G[k+3]>0)reach=Math.max(reach,dist([G[k],G[k+1],G[k+2]],o(hand)));
   }
  }
  ok(finite,ct+' all values finite');
  ok(range,ct+' morph and activation within [0,1]');
  ok(ortho<EPS_ORTHO,ct+' bone rotations orthonormal (max err '+ortho.toExponential(2)+')');
  ok(len<EPS_LEN,ct+' segment lengths 0.322/0.352 m (max err '+(len*1000).toFixed(3)+' mm)');
  ok(contact,ct+' grip contact within [0,1]');
  ok(reach<GRIP_REACH,ct+' grip points within '+GRIP_REACH+' m of the hand origin (max '+reach.toFixed(4)+' m)');
  if(c.loop){
   let worst=0;
   for(const name of Object.keys(T)){
    const a=clip.row(name,0),z=clip.row(name,n-1);
    for(let k=0;k<a.length;k++)worst=Math.max(worst,Math.abs(a[k]-z[k]));
   }
   ok(worst<EPS_LOOP,ct+' loop endpoint equals first sample (max diff '+worst.toExponential(2)+')');
  }
  // Sampler must hit the stored rows exactly on sample times.
  const mid=Math.floor((n-1)/2),s=clip.sample(mid/30),r=clip.row('activation',mid);
  ok(s.act.every((v,k)=>Math.abs(v-r[k])<1e-6),ct+' sampler reproduces sample '+mid);
  console.log('INFO',ct,'source='+c.source.kind,'duration='+c.duration+'s','samples='+n,'activation=['+T.activation.channels.join(',')+']','equipment='+c.equipment.type+':['+c.equipment.objects.join(',')+']');
 }
 if(opt.legacy&&b.clips.has('dumbbell-bench-press')){
  const L=legacyPoses(opt.legacy),clip=b.clips.get('dumbbell-bench-press');
  let max=0,same=0;
  const sameShape=ok(clip.samples===91,tag+': bench has 91 samples like the legacy block');
  for(let i=0;sameShape&&i<91;i++){
   const B=clip.row('bones',i),row=[clip.row('morph',i)[0],...clip.row('activation',i),...B.subarray(12,84)];
   for(let k=0;k<76;k++){const d=Math.abs(row[k]-L[i*76+k]);max=Math.max(max,d);if(Math.fround(row[k])===L[i*76+k])same++}
   const root=B.subarray(0,12);
   ok([1,0,0,0,1,0,0,0,1,0,0,0].every((v,k)=>Math.abs(root[k]-v)<1e-7),tag+': bench root is identity at sample '+i);
  }
  ok(max<=1.2e-7,tag+': bench round-trip vs '+path.relative(root,path.resolve(opt.legacy))+' max abs diff '+max+' ('+same+'/'+91*76+' floats bit-identical)');
  console.log('INFO',tag,'legacy round-trip max abs diff',max,'bit-identical',same,'of',91*76);
 }
 return json;
}

const results=dirs.map(validateDir);
if(opt.pair&&results.length>1){
 const [a,...rest]=results;
 for(const [i,r] of rest.entries()){
  const tag=dirs[0]+' vs '+dirs[i+1];
  ok(JSON.stringify(a.clips)===JSON.stringify(r.clips),tag+': identical clip manifest (ids, durations, samples, tracks)');
  ok(a.clipsData.sha256===r.clipsData.sha256,tag+': byte-identical clips.bin');
  ok(a.quality!==r.quality,tag+': different mesh qualities');
 }
}
console.log((failures?'FAILED ':'PASSED ')+(checks-failures)+'/'+checks+' checks in '+dirs.length+' bundle(s)');
process.exit(failures?1:0);
