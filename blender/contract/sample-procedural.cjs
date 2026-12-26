'use strict';
// Sample the current JavaScript fallback motion (src/kinematics.js) into a hevy-clip-fragment/1 file.
// The output is labelled source.kind="procedural-js". It is NOT a Blender export; use it only as a fixture
// or as a pose reference for clip owners.
//   node blender/contract/sample-procedural.cjs machine-seated-row /path/out-dir
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const root=path.resolve(__dirname,'..','..');
const read=f=>fs.readFileSync(path.join(root,f),'utf8');
const vocab=JSON.parse(fs.readFileSync(path.join(__dirname,'vocab-v1.json'),'utf8'));
const workout=JSON.parse(read('src/workout.json')),exercises=[...workout.exercises].sort((a,b)=>workout.catalog[a.id].motionIndex-workout.catalog[b.id].motionIndex);
const sources=['inflater','decode','geom','legs','back','equipment','kinematics'].map(m=>read('src/'+m+'.js')).join('\n');
const names=JSON.parse(read('blender/exports/mobile/names.json'));
const api=vm.runInThisContext('(function(names,exercises){\n'+sources+'\n return {unpack,makeMotion};})')(names,exercises);

// Per-exercise mapping from the legacy JS conventions (src/geom.js assemble() channel ids, equipment slots).
const M={
 'stretching':{act:['pectoralis-major','deltoid','biceps-brachii'],type:'none',objects:[],grip:'open',contact:0,gripObj:[null,null]},
 'dumbbell-shoulder-press':{act:['deltoid','triceps-brachii','pectoralis-major'],type:'dumbbell',objects:[['dumbbell.L',3],['dumbbell.R',6]],grip:'pronated'},
 'dumbbell-incline-bench-press':{act:vocab.splitChest.activationOrder,type:'dumbbell',objects:[['dumbbell.L',3],['dumbbell.R',6],['bench-incline',7]],grip:'pronated'},
 'dumbbell-bicep-curl':{act:['biceps-brachii','brachialis','forearm'],type:'dumbbell',objects:[['dumbbell.L',3],['dumbbell.R',6]],grip:'supinated'},
 'triceps-rope-pushdown':{act:['triceps-brachii','forearm','core'],type:'cable',objects:[['machine',7],['weight-stack',8],['cable',9],['cable.L',10],['cable.R',11],['cable-junction',12],['rope.L',3],['rope.R',6]],grip:'rope',gripObj:['rope.L','rope.R']},
 'machine-seated-row':{act:['latissimus-dorsi','trapezius','biceps-brachii'],type:'machine',objects:[['machine',7],['weight-stack',8],['cable',9],['cable.L',10],['cable.R',11],['cable-junction',12],['machine-handle.L',3],['machine-handle.R',6]],grip:'neutral',gripObj:['machine-handle.L','machine-handle.R']},
};
const id=process.argv[2],out=process.argv[3];
if(!M[id]||!out){console.error('usage: sample-procedural.cjs <exercise-id other than dumbbell-bench-press> <out-dir>');process.exit(2)}
const e=exercises.findIndex(x=>x.id===id),ex=exercises[e],m=M[id];
const model=api.unpack(read('blender/exports/mobile/asset.b64').trim());
const rig=api.makeMotion(model.poses);
const samples=Math.round(ex.duration*30)+1;
const mat=(B,s)=>{const r=[];for(let c=0;c<4;c++)for(let j=0;j<3;j++)r.push(Math.fround(B[16*s+4*c+j]));return r};
const tracks={bones:[],morph:[],activation:[],grips:[],equipment:[]};
const contact=m.contact??1;
for(let i=0;i<samples;i++){
 const {bones:B,act,morph}=rig(e,i/30);
 tracks.bones.push([0,1,2,3,4,5,6].flatMap(s=>mat(B,s)));
 tracks.morph.push([Math.fround(morph)]);
 // The fallback has one chest value; its lower chest is .52 of it (contract 1.2 split chest).
 tracks.activation.push((m.act.length===4?[...act,.52*act[0]]:[...act]).map(Math.fround));
 tracks.grips.push([...mat(B,3).slice(9),contact,...mat(B,6).slice(9),contact]);
 tracks.equipment.push(m.objects.flatMap(([,s])=>mat(B,s)));
}
// hevy-clips/1 requires a seamless loop on every track. src/kinematics.js has a small activation seam
// (effort starts at .19 but the returning branch ends at .18), so the endpoint is closed explicitly and recorded.
const seams=[];
for(const [name,rows] of Object.entries(tracks)){
 const a=rows[0],z=rows[samples-1];let m=0;
 for(let k=0;k<a.length;k++)m=Math.max(m,Math.abs(a[k]-z[k]));
 if(m>0){seams.push(name+' '+m.toFixed(4));rows[samples-1]=a.slice()}
}
const top=e===2?.52:e===0?.32:.394,bottom=e===2?.59:e===0?.66:.48;
const r4=x=>Math.round(x*1e4)/1e4;
const gripObj=m.gripObj||(m.type==='dumbbell'?['dumbbell.L','dumbbell.R']:[null,null]);
const frag={
 schema:'hevy-clip-fragment/1',id,duration:ex.duration,samples,loop:true,
 source:{kind:'procedural-js',file:'src/kinematics.js',note:'Sampled from the JavaScript fallback; not a Blender export.'+(seams.length?' Loop endpoint replaced by sample 0 to close seams: '+seams.join(', ')+'.':'')},
 equipment:{type:m.type,objects:m.objects.map(o=>o[0])},
 grips:{L:{type:m.grip,object:gripObj[0]},R:{type:m.grip,object:gripObj[1]}},
 phases:[[0,ex.states[0]],[r4(top*ex.duration),ex.states[1]],[r4(bottom*ex.duration),ex.states[2]]],
 tracks:{
  bones:{channels:vocab.bones,data:tracks.bones},
  morph:{channels:['chest'],data:tracks.morph},
  activation:{channels:m.act,data:tracks.activation},
  grips:{channels:['L','R'],data:tracks.grips},
  equipment:{channels:m.objects.map(o=>o[0]),data:tracks.equipment},
 },
};
fs.mkdirSync(out,{recursive:true});
const file=path.join(out,id+'.clip.json');
fs.writeFileSync(file,JSON.stringify(frag),{flag:'wx'}); // never overwrite an existing fragment
const rel=path.relative(root,path.resolve(file));
console.log('PROCEDURAL',id,samples,'samples ->',rel.startsWith('..')?'<outside-project>/'+path.basename(file):rel);
