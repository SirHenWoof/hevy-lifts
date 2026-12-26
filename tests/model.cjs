'use strict';
// Exercise the production mesh decoder and movement functions, independently of the DOM.
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const assert=require('node:assert/strict');
const zlib=require('node:zlib');
const build=require('../tools/build.cjs');
const read=file=>fs.readFileSync(path.join(__dirname,'..',file),'utf8');
const modules=['inflater','decode','geom','legs','back','equipment','kinematics'];
const sources=modules.map(m=>read('src/'+m+'.js')).join('\n');
const factory=vm.runInThisContext('(function(names,exercises){\n'+sources+'\n return {meshBytes,unpack,makeMotion,assemble,viewMatrix};})');
const workout=JSON.parse(read('src/workout.json'));
assert.deepEqual(workout.exercises.map(e=>e.sets),[3,2,2,3,3,2,1]);
// Motion number = catalog motionIndex, not the display order.
const exercises=[...workout.exercises].sort((a,b)=>workout.catalog[a.id].motionIndex-workout.catalog[b.id].motionIndex);
assert.equal(new Set(exercises.map(e=>e.id)).size,7);
let reference;
for(const quality of ['mobile','full']){
 const page=build(quality);
 const file=quality==='mobile'?'index.html':'index-full.html';
 assert.ok(read(file)===page,'Rebuild '+file+' before testing');
 const dir='blender/exports/'+quality+'/';
 const payload=read(dir+'asset.b64').trim();
 const names=JSON.parse(read(dir+'names.json'));
 const api=factory(names,exercises);
 const raw=zlib.gunzipSync(Buffer.from(payload,'base64'));
 assert.ok(Buffer.from(api.meshBytes(payload)).equals(raw),'Damaged mesh payload');
 const model=api.unpack(payload);
 assert.equal(model.parts.length,names.length);
 assert.equal(model.poses.length,91*76);
 if(reference)assert.deepEqual(model.poses,reference);
 reference=model.poses;
 const rig=api.makeMotion(model.poses);
 let worst=0;
 for(const [idx,ex] of exercises.entries()){
  const {V,I}=api.assemble(model,idx);
  assert.equal(V.length%16,0);
  assert.equal(I.length%3,0);
  assert.ok(I.every(k=>k<V.length/16));
  assert.ok(V.every(Number.isFinite));
  const groups=new Set();
  for(let j=0;j<I.length;j+=3)groups.add(V[I[j]*16+13]);
  assert.deepEqual(groups,new Set([0,1,2,3]));
  assert.equal(ex.parts.length,3);
  assert.equal(ex.views.length,3);
  for(const [a,b,x,y,z,w] of ex.views){
   assert.ok(api.viewMatrix(a,b,[x,y,z],w,1.38).every(Number.isFinite));
  }
  let min=1,max=0,first;
  for(let step=0;step<=180;step++){
   const {bones:B,act,morph,phase}=rig(idx,ex.duration*step/180);
   assert.ok(B.every(Number.isFinite)&&Number.isFinite(morph)&&phase);
   assert.ok(act.every(v=>v>=0&&v<=1));
   min=Math.min(min,act[0]);max=Math.max(max,act[0]);
   for(const h of [1,2,4,5]){
    const d=Math.hypot(...[0,1,2].map(k=>B[16*h+12+k]-B[16*h+28+k]));
    worst=Math.max(worst,Math.abs(d-(h%3===1?.322:.352)));
   }
   if(step===0)first=B.slice(0,112);
   if(step===180)assert.ok(first.every((x,i)=>Math.abs(x-B[i])<.001),'Motion loop '+ex.id);
  }
  assert.ok(max-min>.3,'Missing activation change '+ex.id);
 }
 assert.ok(worst<.0003,'Joint length mismatch');
 console.log(quality,'mesh passed, seven exercises at 181 points per loop. Max segment error', (worst*1000).toFixed(3),'mm');
}
