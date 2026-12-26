const asset=unpack(payload);
// Workout entries are addressed by stable ID plus a row key (see below) so duplicates and
// reordering work. The kinematics and geometry still use the legacy motion index, which is
// resolved from the stable clip ID here and nowhere else; list position never decides a motion.
const LEGACY=['stretching','dumbbell-shoulder-press','dumbbell-incline-bench-press','dumbbell-bicep-curl',
 'dumbbell-bench-press','triceps-rope-pushdown','machine-seated-row'];
const entries=exercises.filter(e=>e&&typeof e.id==='string'&&e.id);
// Row keys follow src/list.js rows(): the entry's entryId when present and not already used, else
// id#occurrence (n-th row with that id, counted from 0), with '~' appended on any collision.
// id#occurrence is also accepted as an input alias when an entryId row has taken the canonical slot.
const firstAt=new Map(),keyAt=[],posOfKey=new Map();
{const seen=new Map(),alias=[];entries.forEach((e,i)=>{
 const n=seen.has(e.id)?seen.get(e.id)+1:0;seen.set(e.id,n);
 if(!firstAt.has(e.id))firstAt.set(e.id,i);
 const own=(typeof e.entryId==='string'&&e.entryId!=='')||typeof e.entryId==='number'?String(e.entryId):null;
 let key=own&&!posOfKey.has(own)?own:e.id+'#'+n;
 while(posOfKey.has(key))key+='~';
 keyAt[i]=key;posOfKey.set(key,i);
 if(key!==e.id+'#'+n)alias.push([e.id+'#'+n,i]);
});
for(const [k,i] of alias)if(!posOfKey.has(k))posOfKey.set(k,i)}
const idForRow=key=>posOfKey.has(key)?entries[posOfKey.get(key)].id:null;
// Set counts may be a number or a list of recorded sets; anything else shows no count.
function setNumber(e){
 const n=Array.isArray(e.sets)?e.sets.length:e.sets;
 return Number.isInteger(n)&&n>=0?n:null;
}
function setCount(e){
 const n=setNumber(e);
 return n===null?'':n+(n===1?' set':' sets');
}
// Same text as the static menu in tools/build.cjs, without a prefix when the set count is unknown.
// An untitled row falls back to its ID, as in src/list.js.
function optionLabel(e){
 const n=setNumber(e),title=typeof e.title==='string'&&e.title?e.title:e.id;
 return (n===null?'':n+'× ')+title+(e.detail==='Dumbbell'||e.detail==='Machine'?' ('+e.detail+')':'');
}
const clipOf=e=>[e.clipId,e.clip,e.exerciseId,e.id].find(v=>typeof v==='string'&&v);
const motionOf=clip=>LEGACY.indexOf(clip);
// kinematics.js reads exercises[index] for timing and phase names. Until it takes the entry as a
// parameter, the matching entry is placed in that slot for the synchronous call and then restored.
function inSlot(m,entry,fn){
 if(exercises[m]===entry)return fn();
 const had=m<exercises.length,old=exercises[m],length=exercises.length;
 exercises[m]=entry;
 try{return fn()}finally{if(had)exercises[m]=old;else exercises.length=length}
}
// Seam for src/clips.js: clipFor(clipId) -> {duration, start?, geometry?, hasRoot,
// sample(t)->{bones,act,morph,phase}}.
// A clip that fails while sampling is dropped for the rest of the visit (see dropClip).
const dropped=new Set(),clipFault=new Map(),warned=new Set();
const faultText=err=>String(err&&err.message||err);
// A clip counts only when all of its motion is its own: clips.js can also return the original bench
// poses, or a clip that borrows the built-in body movement. Both use the built-in motion instead.
function decodedClip(clip){
 if(typeof clipFor!=='function'||dropped.has(clip))return null;
 try{
  const c=clipFor(clip),own=libraryClip(clip);
  return c&&typeof c.sample==='function'&&c.duration>0&&c.hasRoot!==false&&!(own&&own.legacy)?c:null;
 }
 catch(err){clipFault.set(clip,'clip lookup failed: '+faultText(err));return null}
}
// The motion source setting for a lift, resolved as in clipFor() (src/clips.js).
function wantsClip(clip){
 if(typeof clipFor!=='function')return false;
 const s=clipFor.motionSource!==undefined?clipFor.motionSource:typeof clipMotionSource!=='undefined'?clipMotionSource:null;
 return (s&&typeof s==='object'?s[clip]||s['*']:s)==='clip';
}
function libraryClip(clip){
 const lib=typeof clipFor==='function'?clipFor.library:null;
 return lib&&typeof lib.get==='function'?lib.get(clip):null;
}
function rejection(id){
 const lib=typeof clipFor==='function'?clipFor.library:null;
 return lib&&Array.isArray(lib.errors)?lib.errors.find(e=>e&&e.id===id):undefined;
}
// True when the bundle has, or had, a clip of this name; a lift that never had one is not a fault.
function clipExpected(clip){
 if(clipFault.has(clip)||rejection(clip))return true;
 const own=libraryClip(clip);
 return !!own&&!own.legacy;
}
function faultReason(clip){
 if(clipFault.has(clip))return clipFault.get(clip);
 const own=libraryClip(clip);
 if(own&&!own.legacy)return own.hasRoot?'the clip or its workout entry is incomplete':'the clip has no root track';
 const found=rejection(clip)||rejection(null);
 return found?'clip rejected: '+found.error:'no clip in the bundle';
}
// Console only: reasons are never shown on the page. One warning per clip.
function warnFallback(clip,outcome){
 if(warned.has(clip))return;
 warned.add(clip);
 if(typeof console==='object'&&console.warn)console.warn('Motion clip "'+clip+'" cannot play, '+outcome+': '+faultReason(clip));
}
function geometryOf(clip,dec){
 const m=motionOf(clip);
 if(m>=0)return m;
 return dec&&Number.isInteger(dec.geometry)&&dec.geometry>=0&&dec.geometry<LEGACY.length?dec.geometry:-1;
}
// An entry must carry the fields the player and kinematics read; anything else is unavailable.
function describable(e){
 return e.duration>0&&typeof e.start==='number'&&typeof e.title==='string'&&Array.isArray(e.parts)&&e.parts.length>=3&&
  Array.isArray(e.labels)&&Array.isArray(e.views)&&e.views.length>=3&&e.views.every(v=>Array.isArray(v)&&v.length>=6);
}
function resolveClip(id){
 if(typeof id!=='string'||!firstAt.has(id))return null;
 const entry=entries[firstAt.get(id)],clip=clipOf(entry);
 if(!clip||!describable(entry))return null;
 const dec=decodedClip(clip),m=motionOf(clip);
 if(dec)return geometryOf(clip,dec)>=0?clip:null;
 if(m<0)return null;
 return m===4||Array.isArray(entry.states)&&entry.states.length>=3?clip:null;
}
// Returns the canonical key of the hinted row when it belongs to this ID, else the ID's first row.
function rowKeyFor(id,hint){
 if(typeof id!=='string'||!firstAt.has(id))return null;
 if(typeof hint==='string'&&posOfKey.has(hint)&&entries[posOfKey.get(hint)].id===id)return keyAt[posOfKey.get(hint)];
 return keyAt[firstAt.get(id)];
}
function positionOf(id,key){
 return posOfKey.has(key)&&entries[posOfKey.get(key)].id===id?posOfKey.get(key):firstAt.has(id)?firstAt.get(id):-1;
}
function bind(id,key){
 const position=positionOf(id,key),entry=entries[position],clip=clipOf(entry),dec=decodedClip(clip),motion=motionOf(clip);
 const duration=dec?dec.duration:entry.duration;
 const start=dec&&typeof dec.start==='number'?dec.start:entry.start;
 return {id,key:keyAt[position],entry,clip,dec,motion,geometry:geometryOf(clip,dec),duration,start,position};
}
// Used only when no entry can play: nothing is drawn and the notice reports unavailable.
const PLACEHOLDER={id:null,key:null,entry:{title:'',detail:'',sets:0,parts:['','',''],labels:[],
 views:[[90,20,0,0,.6,2],[0,10,0,0,.6,2],[45,20,0,0,.6,2]]},clip:null,dec:null,motion:-1,geometry:-1,duration:1,start:0,position:-1};
const reduced=typeof matchMedia==='function'&&matchMedia('(prefers-reduced-motion: reduce)').matches;
const firstId=resolveClip('dumbbell-bench-press')?'dumbbell-bench-press':(entries.find(e=>resolveClip(e.id))||entries[0]||{}).id||null;
let cur=resolveClip(firstId)?bind(firstId,null):PLACEHOLDER;
const store=HevyState.create({
 exerciseId:firstId,playing:!reduced,speed:1,t:cur.duration*cur.start,view:0,muscleGroup:0,
 filter:{regionId:null,side:'front'},listOpen:false
},{resolve:resolveClip,rowKeyFor,idForRow});
root.__hevy={state:store};

let {V,I}=assemble(asset,cur.geometry>=0?cur.geometry:4);
const rig=makeMotion(asset.poses);
// Returns null only when a lift has no motion of its own; another lift's motion is never used.
function sample(time){
 if(cur.dec){
  try{
   const s=cur.dec.sample(time);
   if(s&&s.bones&&s.act)return s;
   clipFault.set(cur.clip,'sampling returned no pose');
  }catch(err){clipFault.set(cur.clip,'sampling failed: '+faultText(err))}
  time*=dropClip();
 }
 const m=cur.motion;
 return m<0?null:inSlot(m,cur.entry,()=>rig(m,time));
}
// Moves the current lift to its procedural motion at the same rep fraction; returns the time scale.
function dropClip(){
 const old=cur.duration;
 dropped.add(cur.clip);
 warnFallback(cur.clip,cur.motion<0?'animation unavailable':'using procedural motion');
 orbits.delete(cur.clip);
 cur=bind(cur.id,cur.key);bounds=null;
 const scale=cur.motion<0?1:cur.duration/old;
 if(cur.motion>=0){
  t*=scale;store.set({t},'clock');
  describeSource();notice.textContent=liftText();
 }
 return scale;
}
let ctx=canvas,draw,accel=false;
// data-renderer on the root is "gpu" or "cpu"; on cpu, data-renderer-reason holds the first cause:
// webgl-unavailable, context-lost or gpu-error. Nothing is logged.
function gpuFault(){
 try{const gl=canvas.getContext('webgl2');if(gl&&gl.isContextLost()===true)return 'context-lost'}catch(e){}
 return 'gpu-error';
}
function fallback(reason){
 if(root.getAttribute('data-renderer')!=='cpu'){
  root.setAttribute('data-renderer','cpu');root.setAttribute('data-renderer-reason',reason);
 }
 const wasGPU=accel,next=useCPU(soft,V,I);
 soft.width=Math.min(520,Math.max(1,canvas.width));
 soft.height=Math.round(soft.width/1.38);
 ctx=soft;draw=next;accel=false;canvas.hidden=true;soft.hidden=false;
 // Nothing uses the WebGL context after this point, so its memory is given back. A context that is
 // already lost has no extension to call. accel is false, so the resulting event is ignored.
 if(wasGPU)try{
  const gl=canvas.getContext('webgl2'),ext=gl&&gl.getExtension('WEBGL_lose_context');
  if(ext&&typeof ext.loseContext==='function')ext.loseContext();
 }catch(e){}
}
let startFault='webgl-unavailable';
try{draw=useGPU(canvas,V,I);accel=!!draw}catch(e){draw=null;startFault=gpuFault()}
if(draw)root.setAttribute('data-renderer','gpu');else fallback(startFault);
const $=q=>root.querySelector(q),views=[...root.querySelectorAll('[data-view]')],parts=[...root.querySelectorAll('[data-part]')];
const lines=parts.map(b=>b.querySelector('.track span'));
const lower=$('.rlower'),lowerName=$('.rlname'),lowerBar=$('.rlower .track span'),sourceNote=$('.rsource');
const play=$('.play'),speedButton=$('.speed'),seek=$('#rep-position'),all=$('.rall'),notice=$('.rnotice'),chooser=$('.choose');
// The picker has one option per workout row; its value is the row position. Every load derives all
// options from the rows, never from a count comparison, because the built menu can be stale even at
// the same length. Existing option nodes are rewritten in place and only the difference is added or
// removed, so a DOM without appendChild still gets correct labels.
function buildPicker(){
 const old=[...chooser.querySelectorAll('option')];
 entries.forEach((e,i)=>{
  let o=old[i];
  if(!o){
   if(typeof chooser.appendChild!=='function')return;
   o=chooser.appendChild(document.createElement('option'));
  }
  o.setAttribute('value',String(i));
  o.textContent=optionLabel(e);
 });
 for(const o of old.slice(entries.length))if(typeof chooser.removeChild==='function')chooser.removeChild(o);
}
buildPicker();
const clock=()=>typeof performance==='object'&&performance.now?performance.now():Date.now();
const schedule=cb=>typeof requestAnimationFrame==='function'?requestAnimationFrame(cb):setTimeout(()=>cb(clock()),33);
// Local mirrors of the store, refreshed only by store events.
let s0=store.get();
let running=s0.playing,rate=s0.speed,t=s0.t,focus=s0.muscleGroup,unavailable=s0.unavailable;
let visible=true,dirty=true,mode=0,spinning=false,last=0,raf=0,drag=null,travel=null;
let presets=cur.entry.views,cam=presets[0].slice();
const orbits=new Map();
function orbitBounds(){
 const key=cur.clip,source=cur.dec;
 if(orbits.has(key))return orbits.get(key);
 const samples=new Map();
 for(let f=0;f<=10;f++){
  const pose=sample(f*cur.duration/10);
  if(!pose)return [[0,0,.61]];
  const {bones:B,morph}=pose;
  for(let j=0;j<I.length;j+=17){
   const k=I[j]*16,b=V[k+12]*16;
   if(f&&(b===0||b===112))continue;
   const a=V[k]+morph*V[k+6],v=V[k+1]+morph*V[k+7],c=V[k+2]+morph*V[k+8];
   const x=B[b]*a+B[b+4]*v+B[b+8]*c+B[b+12],y=B[b+1]*a+B[b+5]*v+B[b+9]*c+B[b+13],z=B[b+2]*a+B[b+6]*v+B[b+10]*c+B[b+14];
   const h=Math.round(14*x)*10000+Math.round(14*y)*100+Math.round(14*z);
   if(!samples.has(h))samples.set(h,[x,y,z]);
  }
 }
 // The clip failed part way: measure again from the motion that now plays.
 if(cur.dec!==source)return orbitBounds();
 const out=Array.from(samples.values());
 orbits.set(key,out);
 return out;
}
let bounds=null;
function full(a,b){
 if(!bounds)bounds=orbitBounds();
 const m=viewMatrix(a,b,[0,0,.61],2,1);
 let l=999,r=-999,d=999,u=-999;
 for(const [x,y,z] of bounds){
  const X=m[0]*x+m[4]*y+m[8]*z+m[12], Y=m[1]*x+m[5]*y+m[9]*z+m[13];
  l=Math.min(l,X);r=Math.max(r,X);u=Math.max(u,Y);d=Math.min(d,Y)
 }
 const cx=.5*(l+r),cy=.5*(u+d);
 return [a,b,m[0]*cx+m[1]*cy,m[4]*cx+m[5]*cy,.61+m[8]*cx+m[9]*cy,Math.max(r-l+.21,(u-d+.21)*ctx.width/ctx.height)];
}
function refresh(){dirty=true;if(!raf&&visible&&!document.hidden)raf=schedule(tick)}
function setViewButtons(){
 views.forEach((b,i)=>b.setAttribute('aria-pressed',String(!unavailable&&(i===3?spinning:i===mode))));
}
function go(v){
 mode=v;spinning=v===3;
 const to=spinning?full(cam[0],30):presets[v].slice();
 to[0]+=Math.round((cam[0]-to[0])/360)*360;
 if(reduced){cam=to;travel=null}else travel={start:clock(),from:cam.slice(),to};
 setViewButtons();refresh()
}
function release(){travel=null;spinning=false;mode=-1;setViewButtons();refresh()}
function showMuscles(announce=true){
 const labels=cur.entry.parts,on=unavailable?0:focus;
 parts.forEach((b,i)=>{b.setAttribute('aria-pressed',String(i+1===on));b.style.opacity=on&&on!==i+1?'.61':'1'});
 all.hidden=!on;
 if(announce&&!unavailable)notice.textContent=on?(on===1&&splitChest()?'Upper and lower chest':labels[on-1])+' isolated':'All muscles';
 refresh()
}
// Only a clip that declares both chest channels has a lower-chest value (act[3], see src/clips.js).
function splitChest(){
 const g=cur.dec&&cur.dec.groupChannels;
 return !!g&&g[0]==='pectoralis-major-clavicular'&&g[3]==='pectoralis-major-sternal';
}
const shownParts=()=>splitChest()?['Upper chest','Lower chest'].concat(cur.entry.parts.slice(1)):cur.entry.parts;
const metricName=()=>cur.clip==='stretching'?'Simulated stretch':'Simulated activation';
const usesFallback=()=>wantsClip(cur.clip)&&!cur.dec;
function liftText(){
 const ex=cur.entry,count=setCount(ex);
 return ex.title+', '+ex.detail+(count?', '+count:'')+(usesFallback()?'. Showing built-in motion':'');
}
function showLower(on){
 if(!lower)return;
 lower.hidden=!on;lowerName.textContent=on?'Lower chest':'';
 $('.rmuscles').setAttribute('data-split',on?'yes':'no');
}
function setBar(bar,u){
 bar.style.transform='scaleX('+u+')';
 bar.style.backgroundColor='rgb('+Math.round(7+77*u*u)+','+Math.round(91+115*u)+','+Math.round(194+61*u)+')';
}
// Everything that depends on where the motion comes from; repeated if a clip fails while playing.
function describeSource(){
 const ex=cur.entry,split=splitChest(),fell=usesFallback();
 parts.forEach((b,i)=>b.querySelector('span').textContent=split&&!i?'Upper chest':ex.parts[i]);
 showLower(split);
 seek.max=String(cur.duration*1000);
 stage.setAttribute('aria-label',ex.title+', '+ex.detail+'. '+metricName()+' for '+shownParts().join(', ')+'. Drag to rotate or tap a highlighted muscle.');
 root.setAttribute('data-motion-source',cur.dec?'clip':'procedural');
 root.setAttribute('data-motion-fallback',fell?'yes':'no');
 if(sourceNote)sourceNote.hidden=!fell;
 if(fell)warnFallback(cur.clip,'using procedural motion');
}
// Controls that need a playable lift. Picker, arrows, list and body map stay usable.
// Keyboard focus moves to the picker before the control that holds it is disabled.
function setControls(on){
 const held=document.activeElement;
 if(!on&&held&&views.concat(parts,[play,speedButton,seek,all]).includes(held)&&typeof chooser.focus==='function')chooser.focus({preventScroll:true});
 for(const b of views.concat(parts,[play,speedButton,seek,all]))b.disabled=!on;
}
function describe(){
 const ex=cur.entry,count=setCount(ex);
 $('.rtitle').textContent=ex.title;
 $('.equipment').textContent=count?ex.detail+' · '+count:ex.detail;
 $('.counter').textContent=(cur.position+1)+' of '+entries.length;
 chooser.value=cur.position>=0?String(cur.position):'';
 $('.rmheading span').textContent=metricName();
 views.slice(0,3).forEach((b,i)=>b.textContent=ex.labels[i]||String(i+1));
 describeSource();setControls(true);
 notice.textContent=liftText();
 stage.style.opacity='';root.setAttribute('data-unavailable','no');
 setViewButtons();
}
// Unknown or motionless entries are paused and have a blank stage: the figure is hidden here at once
// and paint() keeps it hidden until a working lift is drawn. Only catalog text is shown; nothing from
// the previous lift remains, except the scrubber value, which is disabled with its thumb hidden.
function describeUnavailable(id,key){
 const at=positionOf(id,key),known=at>=0?entries[at]:null;
 $('.rtitle').textContent=known&&typeof known.title==='string'?known.title:'Unknown exercise';
 $('.equipment').textContent=known&&typeof known.detail==='string'?known.detail:'';
 $('.counter').textContent=(known?at+1:'–')+' of '+entries.length;
 chooser.value=known?String(at):'';
 stage.setAttribute('aria-label',(known?known.title+'. ':'')+'Animation unavailable');
 stage.style.opacity='.35';root.setAttribute('data-unavailable','yes');showFigure(false);
 parts.forEach(b=>b.querySelector('span').textContent='–');
 views.slice(0,3).forEach(b=>b.textContent='–');
 showLower(false);lines.concat(lowerBar||[]).forEach(bar=>setBar(bar,0));
 $('.rmheading span').textContent='Simulated activation';
 $('.rclock').textContent='–';$('.rphase').textContent='';seek.setAttribute('aria-valuetext','Not available');
 root.setAttribute('data-motion-source','none');root.setAttribute('data-motion-fallback','no');
 if(sourceNote)sourceNote.hidden=true;
 setControls(false);setViewButtons();showMuscles(false);
 notice.textContent='Animation unavailable';
 const clip=known&&clipOf(known);
 if(clip&&wantsClip(clip)&&clipExpected(clip))warnFallback(clip,'animation unavailable');
}
function onSelect(d){
 unavailable=d.unavailable;
 drag=null;
 if(unavailable){release();describeUnavailable(d.id,d.rowKey);return}
 const fraction=t/cur.duration,next=bind(d.id,d.rowKey);
 if(next.geometry!==cur.geometry||next.clip!==cur.clip){
  const mesh=assemble(asset,next.geometry);
  V=mesh.V;I=mesh.I;
  try{draw.replace(V,I)}catch(err){fallback(gpuFault())}
 }
 cur=next;bounds=null;last=0;travel=null;spinning=false;mode=0;
 presets=cur.entry.views;cam=presets[0].slice();
 store.set({t:cur.duration*(running?cur.start:fraction),muscleGroup:0,view:0,free:false},'player-select');
 describe();refresh();
}
function onPlayback(d){
 if(d.source==='clock')return;
 const toggled=running!==d.playing;
 running=d.playing;rate=d.speed;t=d.t;
 if(toggled)last=0;
 if(!running&&spinning)store.set({free:true},'player');
 play.setAttribute('aria-label',running?'Pause':'Play');
 $('.rplay').hidden=running;$('.rpause').hidden=!running;
 speedButton.textContent=rate===1?'1×':'0.5×';
 speedButton.setAttribute('aria-label',rate===1?'Speed 1 times. Switch to half speed':'Half speed. Switch to normal speed');
 refresh();
}
function onChange(d){
 // A lift can also become unavailable without a new selection, when its only motion fails.
 if(d.changed.includes('unavailable')&&d.state.unavailable!==unavailable)
  onSelect({id:d.state.exerciseId,rowKey:d.state.rowKey,unavailable:d.state.unavailable});
 if(unavailable)return;
 if(!d.changed.includes('view')&&!d.changed.includes('free'))return;
 if(d.source==='player-select'){setViewButtons();return}
 if(d.state.free)release();else go(d.state.view);
}
store.on('select-exercise',onSelect);
store.on('playback',onPlayback);
store.on('muscle',d=>{focus=d.group;showMuscles(d.source!=='player-select')});
store.on('change',onChange);

function showFigure(on){canvas.style.visibility=soft.style.visibility=on?'':'hidden'}
function paint(){
 const pose=unavailable||cur.geometry<0?null:sample(t);
 showFigure(!!pose);
 if(!pose){
  dirty=false;load.hidden=true;
  if(!unavailable&&cur.id!==null)store.set({exerciseId:cur.id,rowKey:cur.key},'clip-failed');
  return;
 }
 const {bones,act,morph,phase}=pose,aspect=ctx.width/ctx.height;
 const M=viewMatrix(cam[0],cam[1],cam.slice(2,5),cam[5],aspect);
 if(accel){
  try{draw(bones,M,act,focus,morph)}catch(err){fallback(gpuFault())}
 }
 if(!accel)draw(bones,M,act,focus,morph);
 dirty=false;load.hidden=true;
 $('.rclock').textContent=t.toFixed(1)+' / '+cur.duration.toFixed(1)+' s';$('.rphase').textContent=phase;
 seek.value=String(Math.round(t*1000));seek.style.setProperty('--done',(t*100/cur.duration)+'%');
 seek.setAttribute('aria-valuetext',phase+', '+t.toFixed(2)+' seconds');
 lines.forEach((bar,i)=>setBar(bar,act[i]));
 if(lowerBar&&splitChest())setBar(lowerBar,act[3]);
}
function tick(now){
 raf=0;
 if(!visible||document.hidden){last=0;return}
 let dt=last?Math.max(0,Math.min(.15,(now-last)/1000)):0;
 if(!dirty&&last&&dt<(accel?.025:.038)){raf=schedule(tick);return}
 last=now;
 if(running){t=(t+dt*rate)%cur.duration;store.set({t},'clock')}
 if(travel){
   let x=Math.max(0,Math.min(1,(now-travel.start)/410)),h=x*x*(3-2*x);
   cam=travel.from.map((n,i)=>n+(travel.to[i]-n)*h);
   if(x>=1)travel=null;
 }else if(spinning)cam=full(cam[0]+dt*32,cam[1]);
 paint();
 // Store listeners may already have queued a frame; never run two loops.
 if(!raf&&(running||travel||spinning))raf=schedule(tick);
}
function resize(){
 const box=stage.getBoundingClientRect();
 if(!(box.width>0&&box.height>0))return;
 const ratio=typeof devicePixelRatio==='number'?devicePixelRatio:1;
 const density=Math.min(2,Math.max(1,ratio),(accel?900:520)/box.width);
 const w=Math.max(2,Math.round(box.width*density)),h=Math.max(2,Math.round(box.height*density));
 if(ctx.width!==w||ctx.height!==h){ctx.width=w;ctx.height=h}
 refresh()
}
// Arrows move by row position (rowKey), so duplicates of one ID are each visited in order.
function step(delta){
 const n=entries.length;
 if(!n)return;
 const s=store.get(),known=positionOf(s.exerciseId,s.rowKey);
 const at=known>=0?known:cur.position>=0?cur.position:delta>0?n-1:0;
 const i=((at+delta)%n+n)%n;
 store.set({exerciseId:entries[i].id,rowKey:keyAt[i]},'arrows');
}
const toggleMuscle=(group,source)=>store.set({muscleGroup:focus===group?0:group},source);
chooser.addEventListener('change',()=>{
 const v=String(chooser.value);
 if(/^\d+$/.test(v)&&entries[Number(v)])store.set({exerciseId:entries[Number(v)].id,rowKey:keyAt[Number(v)]},'picker');
 else store.set({exerciseId:v},'picker');
});
$('.prev').addEventListener('click',()=>step(-1));
$('.next').addEventListener('click',()=>step(1));
views.forEach((b,i)=>b.addEventListener('click',()=>{
 if(i===3&&spinning)store.set({free:true},'view-buttons');
 else store.set({view:i,free:false},'view-buttons');
}));
parts.forEach((b,i)=>b.addEventListener('click',()=>toggleMuscle(i+1,'muscle-buttons')));
all.addEventListener('click',()=>store.set({muscleGroup:0},'muscle-buttons'));
play.addEventListener('click',()=>store.set({playing:!running},'play-button'));
speedButton.addEventListener('click',()=>store.set({speed:rate===1?.5:1},'speed-button'));
seek.addEventListener('input',()=>{
 const v=Number(seek.value)/1000;
 if(isFinite(v))store.set({t:Math.max(0,Math.min(cur.duration,v)),playing:false},'scrub');
});
stage.addEventListener('pointerdown',e=>{
 if(unavailable||drag||e.button>0)return;
 // Some web views reject capture for pointers that already ended; dragging still works without it.
 try{if(stage.setPointerCapture&&e.pointerId!=null)stage.setPointerCapture(e.pointerId)}catch(err){}
 drag={x:e.clientX,y:e.clientY,a:cam[0],b:cam[1],cam:cam.slice(),id:e.pointerId,moved:false};
});
stage.addEventListener('pointermove',e=>{
 if(!drag||e.pointerId!==drag.id)return;
 const dx=e.clientX-drag.x,dy=e.clientY-drag.y;
 if(!drag.moved&&Math.hypot(dx,dy)<5)return;
 if(!drag.moved){drag.moved=true;store.set({free:true},'drag');release()}
 const w=Math.max(stage.clientWidth,1),h=Math.max(stage.clientHeight,1);
 const a=drag.a-300*dx/w,b=Math.min(110,Math.max(0,drag.b+148*dy/h));
 const fresh=full(a,b),mix=Math.min(1,Math.hypot(dx,dy)/(w*.155));
 cam=fresh.map((v,i)=>i<2?v:drag.cam[i]+(v-drag.cam[i])*mix);refresh();
});
stage.addEventListener('pointerup',e=>{
 if(!drag||drag.id!==e.pointerId)return;
 const moved=drag.moved;
 drag=null;
 try{if(stage.hasPointerCapture&&stage.releasePointerCapture&&stage.hasPointerCapture(e.pointerId))stage.releasePointerCapture(e.pointerId)}catch(err){}
 if(moved)return;
 const rect=stage.getBoundingClientRect();
 const x=(e.clientX-rect.left)/rect.width,y=(e.clientY-rect.top)/rect.height;
 if(x>=0&&x<1&&y>=0&&y<1){
  let id=0;
  // After a switch, seek or resize a picture is still owed: draw it first, so that the tap is judged
  // on the current lift and pose. Either paint can find that the lift has lost its only motion.
  if(dirty)paint();
  if(!unavailable)try{id=draw.pick(x,y)}catch(err){fallback(gpuFault());paint();try{id=draw.pick(x,y)}catch(e2){id=0}}
  if(!unavailable)toggleMuscle(Number.isInteger(id)&&id>=0&&id<=3?id:0,'pick');
 }
});
for(let key of ['pointercancel','lostpointercapture','pointerleave'])stage.addEventListener(key,e=>{
 if(key!=='pointerleave'||!stage.hasPointerCapture||!stage.hasPointerCapture(e.pointerId))drag=null;
});
if(typeof ResizeObserver==='function')new ResizeObserver(resize).observe(stage);
else if(typeof window.addEventListener==='function')window.addEventListener('resize',resize);
if(typeof IntersectionObserver==='function')new IntersectionObserver(seen=>{
 if(!seen.length)return;
 visible=seen[0].isIntersecting;last=0;if(visible){resize();refresh()}
}).observe(stage);
document.addEventListener('visibilitychange',()=>{drag=null;last=0;refresh()});
canvas.addEventListener('webglcontextlost',e=>{
 e.preventDefault();
 if(accel){fallback('context-lost');resize();refresh()}
});
// Initial sync: the store was populated before listeners attached, so paint from its snapshot.
onPlayback(Object.assign({},s0,{source:'init'}));
showMuscles(false);
if(unavailable||cur.geometry<0){describeUnavailable(firstId,null);notice.textContent='Animation unavailable'}else describe();
resize();paint();
