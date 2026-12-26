// Shared selection and playback store for the replay.
// Contract: HevyState.create(initial[, options]) -> {get(), set(patch, source), on(evt, fn) -> off, canPlay(id)}.
// Events: select-exercise {id, rowKey, clipId, unavailable, source}, filter {regionId, side, source},
// muscle {group, source}, playback {playing, speed, t, source}, change {state, changed, source} (additive).
// Exercises are addressed by stable ID; rowKey (id#occurrence) tells duplicate rows apart.
// options.resolve(id) -> clip ID string, or null when the ID is unknown or has no motion; an
// unresolved ID sets unavailable=true and pauses. options.rowKeyFor / options.idForRow map rows (see below).
const HevyState=(function(){
 const EVENTS=['select-exercise','filter','muscle','playback','change'];
 const int=(v,lo,hi)=>Number.isInteger(v)&&v>=lo&&v<=hi;
 function copy(s){return Object.assign({},s,{filter:Object.assign({},s.filter)})}
 function create(initial,options){
  const opts=options||{};
  const resolve=typeof opts.resolve==='function'?opts.resolve:id=>(typeof id==='string'&&id?id:null);
  const report=typeof opts.onError==='function'?opts.onError:err=>{if(typeof console==='object')console.error(err)};
  const listeners=new Map(EVENTS.map(e=>[e,new Set()]));
  const state={exerciseId:null,rowKey:null,clipId:null,unavailable:false,playing:true,speed:1,t:0,view:0,free:false,
   muscleGroup:0,filter:{regionId:null,side:'front'},listOpen:false};
  const queue=[];let emitting=false;
  function safeResolve(id){try{const c=resolve(id);return typeof c==='string'&&c?c:null}catch(err){report(err);return null}}
  // options.rowKeyFor(id, hint) -> canonical row key (hint's row when it belongs to id, else id's first row).
  // options.idForRow(key) -> exerciseId of that row, or null when unknown. Defaults assume id#occurrence keys.
  const rowKeyFor=typeof opts.rowKeyFor==='function'?opts.rowKeyFor:(id,hint)=>
   typeof hint==='string'&&hint.slice(0,hint.lastIndexOf('#'))===id?hint:id+'#0';
  const idForRow=typeof opts.idForRow==='function'?opts.idForRow:key=>key.lastIndexOf('#')>0?key.slice(0,key.lastIndexOf('#')):null;
  function safeRowKey(id,hint){try{const k=rowKeyFor(id,hint);return typeof k==='string'&&k?k:null}catch(err){report(err);return null}}
  function safeIdForRow(key){try{const id=idForRow(key);return typeof id==='string'&&id?id:null}catch(err){report(err);return null}}
  function emit(evt,detail){
   queue.push([evt,detail]);
   if(emitting)return;
   emitting=true;
   try{
    while(queue.length){
     const [name,data]=queue.shift();
     for(const fn of Array.from(listeners.get(name)))try{fn(data)}catch(err){report(err)}
    }
   }finally{emitting=false}
  }
  // Applies a validated patch. Invalid fields are ignored rather than thrown.
  function set(patch,source){
   if(!patch||typeof patch!=='object')return copy(state);
   const src=typeof source==='string'&&source?source:'unknown';
   const changed=[];
   const put=(k,v)=>{if(state[k]!==v){state[k]=v;changed.push(k)}};
   // Selection rules: {rowKey} alone selects that row and its exerciseId; {exerciseId} without a
   // rowKey selects the first row of that ID; an unknown rowKey, or one belonging to another ID, is ignored.
   const idOk='exerciseId' in patch&&(typeof patch.exerciseId==='string'||patch.exerciseId===null);
   const rowId=typeof patch.rowKey==='string'?safeIdForRow(patch.rowKey):null;
   if(idOk||rowId!==null){
    const id=idOk?patch.exerciseId:rowId,clip=id===null?null:safeResolve(id);
    const hint=rowId!==null&&rowId===id?patch.rowKey:null;
    put('exerciseId',id);put('clipId',clip);put('unavailable',id!==null&&clip===null);
    put('rowKey',id===null?null:safeRowKey(id,hint));
   }
   if('speed' in patch&&(patch.speed===1||patch.speed===.5))put('speed',patch.speed);
   if('t' in patch&&typeof patch.t==='number'&&isFinite(patch.t))put('t',Math.max(0,patch.t));
   if('playing' in patch&&typeof patch.playing==='boolean')put('playing',patch.playing);
   if(state.unavailable)put('playing',false);
   if('view' in patch&&int(patch.view,0,3)){put('view',patch.view);if(!('free' in patch))put('free',false)}
   if('free' in patch&&typeof patch.free==='boolean')put('free',patch.free);
   if('muscleGroup' in patch&&int(patch.muscleGroup,0,3))put('muscleGroup',patch.muscleGroup);
   if('listOpen' in patch&&typeof patch.listOpen==='boolean')put('listOpen',patch.listOpen);
   if(patch.filter&&typeof patch.filter==='object'){
    const f=patch.filter;
    if('regionId' in f&&(f.regionId===null||typeof f.regionId==='string')&&state.filter.regionId!==f.regionId){
     state.filter.regionId=f.regionId;if(!changed.includes('filter'))changed.push('filter');
    }
    if((f.side==='front'||f.side==='back')&&state.filter.side!==f.side){
     state.filter.side=f.side;if(!changed.includes('filter'))changed.push('filter');
    }
   }
   if(!changed.length)return copy(state);
   const has=k=>changed.includes(k);
   if(has('exerciseId')||has('rowKey'))emit('select-exercise',{id:state.exerciseId,rowKey:state.rowKey,clipId:state.clipId,unavailable:state.unavailable,source:src});
   if(has('filter'))emit('filter',{regionId:state.filter.regionId,side:state.filter.side,source:src});
   if(has('muscleGroup'))emit('muscle',{group:state.muscleGroup,source:src});
   if(has('playing')||has('speed')||has('t'))emit('playback',{playing:state.playing,speed:state.speed,t:state.t,source:src});
   emit('change',{state:copy(state),changed:changed.slice(),source:src});
   return copy(state);
  }
  function on(evt,fn){
   if(!listeners.has(evt)||typeof fn!=='function')return()=>{};
   // A Set ignores a repeated registration of the same function, so listeners never double up.
   const bucket=listeners.get(evt);
   bucket.add(fn);
   return()=>{bucket.delete(fn)};
  }
  // canPlay(id): true when the ID resolves to a playable motion. Lets the list mark rows unavailable.
  const canPlay=id=>typeof id==='string'&&!!id&&safeResolve(id)!==null;
  const store={get:()=>copy(state),set,on,canPlay};
  const init=Object.assign({},initial||{});
  const id='exerciseId' in init?init.exerciseId:null,row=init.rowKey;
  delete init.exerciseId;delete init.rowKey;
  // Initial values are applied before any listener can attach, so no events reach subscribers.
  set(init,'init');
  if(typeof row==='string')set(id!==null&&id!==undefined?{exerciseId:id,rowKey:row}:{rowKey:row},'init');
  if(store.get().exerciseId===null&&id!==undefined&&id!==null)set({exerciseId:id},'init');
  return store;
 }
 return {create,EVENTS:EVENTS.slice()};
})();
if(typeof module==='object'&&module&&module.exports)module.exports=HevyState;
