/* Workout list: collapsible workout list with body-map filter grouping.
   API
     HevyList.rows(catalog, filter)         -> Row[] in workout order (pure)
     HevyList.groups(rows)                  -> {primary, assisting, stretching, other} each {rows, sets, unknown} (pure;
                                               unknown = rows without a known set count, not in sets)
     HevyList.resultsFor(catalog, regionId) -> {primary, assisting, stretching, primarySetCount, primaryUnknownCount}
                                               (pure; grouped as HevyMap.resultsFor, own copy, no load-order dependency)
     HevyList.mount(rootEl, store, catalog) -> {destroy(), render()}
     HevyList.css                           -> scoped CSS string for the page to include
   Row = {key, id, index, occurrence, title, detail, sets, available, group, matched[, entryId]}
   key = entryId when present (and unique), else (exerciseId or 'unknown') + '#' + occurrence index.
   Rendered rows carry data-row-key=key (contract), data-key=key (legacy) and data-id=exerciseId.
   Grouping uses ONLY exercise.muscles {primary, assisting, stretching} holding canonical muscle ids
   (src/catalog.cjs MUSCLES), compared by exact id. An exercise lands in one group, checked in the order
   primary, assisting, stretching. An exercise without a muscles object is never grouped: nothing is
   derived from parts or names. Pass createCatalog(workout).forList() to get muscles on the sample data.
   Never shows reps or weights: only the set count. row.sets is null when the count is unknown; the row then
   shows no count, and totals that miss such rows read "19+ sets" (or no count when none is known).
   A row whose lift has no motion shows "Animation unavailable" and tapping it does nothing. */
(function(global){
'use strict';

const GROUPS=['primary','assisting','stretching'];
const LABELS={primary:'Primary',assisting:'Assisting',stretching:'Stretching',other:'Other exercises'};
const UNAVAILABLE='Animation unavailable';

function listOf(m,g){return m&&Array.isArray(m[g])?m[g]:[]}
function hasMuscles(ex){return !!(ex&&ex.muscles&&typeof ex.muscles==='object')}
function groupFor(ex,regionId){
 if(typeof regionId!=='string'||!regionId||!hasMuscles(ex))return null;
 return GROUPS.find(g=>listOf(ex.muscles,g).includes(regionId))||null;
}
function exercisesOf(catalog){
 if(Array.isArray(catalog))return catalog;
 return catalog&&Array.isArray(catalog.exercises)?catalog.exercises:[];
}
// Set count only: a whole number (0 included) or the length of a set array, else null (unknown), as in
// src/player.js setNumber. Set contents (reps, weights) are never read.
function setCount(v){
 if(Array.isArray(v))return v.length;
 return Number.isInteger(v)&&v>=0?v:null;
}
function entriesOf(catalog){
 if(catalog&&!Array.isArray(catalog)){
  if(Array.isArray(catalog.entries))return catalog.entries;
  if(typeof catalog.entriesFromSample==='function'){try{const e=catalog.entriesFromSample();if(Array.isArray(e))return e}catch(err){}}
 }
 return null;
}

// The seven sample ids with a motion in this version (same list as LEGACY in src/player.js).
// Used ONLY when the catalog carries no motion information at all (no clips list, no motionIndex,
// clipId or clip on any exercise, no workout.catalog map), e.g. the raw page `exercises` fallback.
const BUILTIN_MOTIONS=['stretching','dumbbell-shoulder-press','dumbbell-incline-bench-press','dumbbell-bicep-curl',
 'dumbbell-bench-press','triceps-rope-pushdown','machine-seated-row'];
const nonEmpty=v=>typeof v==='string'&&v!=='';
function motionInfo(ex,meta){
 const m=meta||{};
 if(!ex)return null;
 if(Number.isInteger(ex.motionIndex)||nonEmpty(ex.clipId)||nonEmpty(ex.clip))return true;
 if(Number.isInteger(m.motionIndex)||nonEmpty(m.clipId)||nonEmpty(m.clip))return true;
 if(ex.motionIndex===null||ex.clipId===null||ex.clip===null||m.motionIndex===null)return false;
 return null;
}

// Catalog shapes accepted: createCatalog(workout).forList() (recommended), src/workout.json,
// a createCatalog() object, {exercises, entries?, clips?}, or a bare exercise array.
// Availability (decided from the catalog entry):
//  - the exercise id exists in the catalog and playable!==false, and
//  - catalog.clips given: the id is listed; otherwise, when any exercise carries motion information
//    (motionIndex / clipId / clip, or workout.catalog[id].motionIndex), this exercise must carry it too;
//    otherwise only the seven sample motion ids are playable; and
//  - catalog.resolve(id).animated!==false when resolve exists.
// mount() further marks a row unavailable from the store (see storeSaysUnavailable).
// Row key: entryId when present and unique, else (exerciseId or 'unknown') + '#' + occurrence.
function rows(catalog,filter){
 const defs=exercisesOf(catalog);
 const byId=new Map();defs.forEach(e=>{if(e&&e.id!=null&&!byId.has(String(e.id)))byId.set(String(e.id),e)});
 const listed=entriesOf(catalog);
 const entries=listed||defs;
 const obj=catalog&&!Array.isArray(catalog)?catalog:{};
 const clips=Array.isArray(obj.clips)?obj.clips.map(String):null;
 const metaMap=obj.catalog&&typeof obj.catalog==='object'&&!Array.isArray(obj.catalog)?obj.catalog:null;
 const metaOf=id=>metaMap&&id!=null&&metaMap[id]&&typeof metaMap[id]==='object'?metaMap[id]:null;
 const anyInfo=!clips&&defs.some(e=>e&&motionInfo(e,metaOf(e.id))!==null);
 const resolver=typeof obj.resolve==='function'?obj.resolve:null;
 const regionId=filter&&typeof filter.regionId==='string'&&filter.regionId?filter.regionId:null;
 const seen=Object.create(null),usedKeys=new Set();
 return entries.map((entry,index)=>{
  entry=entry||{};
  const raw=listed?entry.exerciseId:entry.id;
  const id=raw==null||raw===''?null:String(raw);
  const ex=id==null?null:listed?byId.get(id)||null:entry;
  const base=id==null?'unknown':id;
  const occurrence=seen[base]=(seen[base]===undefined?0:seen[base]+1);
  let available=!!ex&&ex.playable!==false;
  if(available){
   if(clips)available=clips.includes(id);
   else if(anyInfo)available=motionInfo(ex,metaOf(id))===true;
   else available=BUILTIN_MOTIONS.includes(id);
  }
  if(available&&resolver){try{const r=resolver(id);if(r&&r.animated===false)available=false}catch(err){available=false}}
  const group=ex?groupFor(ex,regionId):null;
  const entryKey=entry.entryId!=null&&entry.entryId!==''?String(entry.entryId):null;
  let key=entryKey&&!usedKeys.has(entryKey)?entryKey:base+'#'+occurrence;
  while(usedKeys.has(key))key+='~';
  usedKeys.add(key);
  const row={
   key,id,index,occurrence,
   title:String((ex&&ex.title)||entry.title||id||'Unknown exercise'),
   detail:String((ex&&ex.detail)||''),
   // The row's own count only: the exercise definition may come from another row or the built-in catalog.
   sets:setCount(entry.sets),
   available,group,matched:!!group
  };
  if(entry.entryId!=null)row.entryId=String(entry.entryId);
  return row;
 });
}
function groups(list){
 const out={};
 for(const g of GROUPS.concat('other'))out[g]={rows:[],sets:0,unknown:0};
 list.forEach(r=>{const g=out[r.group||'other'];g.rows.push(r);if(r.sets===null)g.unknown++;else g.sets+=r.sets});
 return out;
}
function resultsFor(catalog,regionId){
 const g=groups(rows(catalog,{regionId}));
 return {primary:g.primary.rows,assisting:g.assisting.rows,stretching:g.stretching.rows,primarySetCount:g.primary.sets,primaryUnknownCount:g.primary.unknown};
}
function plural(n,w){return n+' '+w+(n===1?'':'s')}
// Total for a group: "4 sets" when complete, "4+ sets" when some rows have no known count, '' when nothing is known.
function total(g,w){return !g.unknown?plural(g.sets,w):g.sets?g.sets+'+ '+w+'s':''}
function titleize(id){return String(id).split(/[^A-Za-z0-9]+/).filter(Boolean).map((w,i)=>i?w:w[0].toUpperCase()+w.slice(1)).join(' ')}

// Defensive DOM helpers: a missing method or a throwing call never escapes mount/render/destroy.
function attempt(fn){try{fn();return true}catch(err){return false}}
function attr(n,k,v){if(n&&typeof n.setAttribute==='function')attempt(()=>n.setAttribute(k,String(v)))}
function getAttr(n,k){if(!n||typeof n.getAttribute!=='function')return null;try{return n.getAttribute(k)}catch(err){return null}}
function put(parent,child){return !!(parent&&child&&typeof parent.appendChild==='function'&&attempt(()=>parent.appendChild(child)))}
function detach(n){
 if(!n)return;
 const p=n.parentNode;
 if(p&&typeof p.removeChild==='function'&&attempt(()=>p.removeChild(n)))return;
 if(typeof n.remove==='function')attempt(()=>n.remove());
}
function listen(n,t,f){if(n&&typeof n.addEventListener==='function')attempt(()=>n.addEventListener(t,f))}
function unlisten(n,t,f){if(n&&typeof n.removeEventListener==='function')attempt(()=>n.removeEventListener(t,f))}
function addClass(n,c){if(n&&n.classList&&typeof n.classList.add==='function'&&attempt(()=>n.classList.add(c)))return;if(n)attempt(()=>{const cur=String(n.className||'');if(!cur.split(/\s+/).includes(c))n.className=(cur+' '+c).trim()})}

let uid=0;
function mount(rootEl,store,catalog){
 if(!rootEl)throw new TypeError('HevyList.mount needs a root element');
 if(!store||typeof store.get!=='function'||typeof store.set!=='function')throw new TypeError('HevyList.mount needs a HevyState store');
 const doc=rootEl.ownerDocument||(global&&global.document);
 if(!doc||typeof doc.createElement!=='function')throw new TypeError('HevyList.mount needs a document');
 const bodyId='wlist-body-'+(++uid);
 let lastKey=null,destroyed=false,kids=[],rowOffs=[];
 const el=(tag,cls,text)=>{const n=doc.createElement(tag);if(cls)attempt(()=>{n.className=cls});if(text!=null)attempt(()=>{n.textContent=text});return n};
 const all=rows(catalog,null);
 const allSets=total({sets:all.reduce((s,r)=>s+(r.sets||0),0),unknown:all.filter(r=>r.sets===null).length},'set');

 addClass(rootEl,'wlist');
 if(!getAttr(rootEl,'aria-label'))attr(rootEl,'aria-label','Workout exercises');
 const toggle=el('button','wltoggle');
 attempt(()=>{toggle.type='button'});attr(toggle,'type','button');attr(toggle,'aria-controls',bodyId);
 const tIcon=el('span','wlicon');attr(tIcon,'aria-hidden','true');
 put(toggle,el('span','wltitle','Exercises'));put(toggle,el('span','wlsum',plural(all.length,'exercise')+(allSets?' · '+allSets:'')));put(toggle,tIcon);
 const bar=el('div','wlfilter');attr(bar,'role','status');
 const barText=el('span','wlftext'),clear=el('button','wlclear','Clear filter');
 attempt(()=>{clear.type='button'});attr(clear,'type','button');
 put(bar,barText);put(bar,clear);
 const body=el('div','wlbody');attempt(()=>{body.id=bodyId});attr(body,'id',bodyId);
 const shell=[toggle,bar,body];
 shell.forEach(n=>put(rootEl,n));

 function state(){try{return store.get()||{}}catch(err){return {}}}
 function currentKey(list,id){
  const st=state();
  // (a) state.rowKey (player's truth) first; id#occurrence accepted as an alias for entryId-keyed rows.
  if(typeof st.rowKey==='string'&&st.rowKey){
   const hit=list.find(r=>r.id===id&&(r.key===st.rowKey||r.id+'#'+r.occurrence===st.rowKey));
   if(hit)return hit.key;
   // (b) unknown or non-matching rowKey: highlight no row rather than guess one.
   return null;
  }
  // Local lastKey only when the store carries no rowKey.
  else if(lastKey&&list.some(r=>r.key===lastKey&&r.id===id))return lastKey;
  const first=list.find(r=>r.id===id);return first?first.key:null;
 }
 // Store-side availability. Documented today (src/state.js): state.unavailable is true when the current
 // exerciseId has no motion. Optional, not yet documented: store.canPlay(id) -> boolean.
 function storeSaysUnavailable(id,st){
  if(id==null)return true;
  if(typeof store.canPlay==='function'){try{if(store.canPlay(id)===false)return true}catch(err){}}
  return !!(st&&st.exerciseId===id&&st.unavailable===true);
 }
 function choose(r){
  if(destroyed||!r.available)return;
  lastKey=r.key;
  // rowKey is the row's key: its entryId, else id#occurrence. src/state.js keeps it when its idForRow maps
  // it to r.id (src/player.js maps both forms); an unknown key falls back to the id's first row.
  const st=state();
  if(st.exerciseId!==r.id||st.rowKey!==r.key)store.set({exerciseId:r.id,rowKey:r.key},'list');
  refresh();
 }
 function rowButton(r,cur){
  const b=el('button','wlrow');
  attempt(()=>{b.type='button'});attr(b,'type','button');
  attr(b,'data-row-key',r.key);attr(b,'data-key',r.key);attr(b,'data-id',r.id||'');
  const mark=el('span','wlmark');attr(mark,'aria-hidden','true');
  const text=el('span','wltext');
  put(text,el('span','wlname',r.title));
  put(text,el('span','wldetail',r.available?r.detail:UNAVAILABLE));
  put(b,mark);put(b,text);if(r.sets!==null)put(b,el('span','wlsets',plural(r.sets,'set')));
  if(!r.available){attr(b,'aria-disabled','true');addClass(b,'wlna')}
  if(r.key===cur)attr(b,'aria-current','true');
  const onRow=()=>choose(r);
  listen(b,'click',onRow);rowOffs.push(()=>unlisten(b,'click',onRow));
  return b;
 }
 function listOfRows(list,cur,cls){
  const ol=el('ol','wlrows'+(cls?' '+cls:''));
  list.forEach(r=>{const li=el('li');put(li,rowButton(r,cur));put(ol,li)});
  return ol;
 }
 function section(k,g,cur,cls){
  const sec=el('div','wlgroup wl-'+k);
  const h=el('h3','wlhead');
  const count=total(g,'set');
  put(h,el('span','',LABELS[k]));if(count)put(h,el('span','wlcount',count));
  put(sec,h);put(sec,listOfRows(g.rows,cur,cls));
  return sec;
 }
 function show(n){kids.push(n);put(body,n)}
 // Rows are rebuilt on render, so keyboard focus is handed to the new button of the same row.
 function focusedKey(){try{const a=doc.activeElement;return a&&body.contains(a)?getAttr(a,'data-row-key'):null}catch(err){return null}}
 function refocus(key){attempt(()=>{const b=[...body.querySelectorAll('[data-row-key]')].find(n=>getAttr(n,'data-row-key')===key);if(b)b.focus({preventScroll:true})})}
 // Everything the list shows that can change. One selection raises several store events; refresh() draws only
 // when this differs from what is on screen. The public render() always draws.
 let shown=null;
 function view(){
  const st=state(),filter=st.filter||{},regionId=typeof filter.regionId==='string'&&filter.regionId?filter.regionId:null;
  const list=rows(catalog,regionId?{regionId}:null);
  list.forEach(r=>{if(r.available&&storeSaysUnavailable(r.id,st))r.available=false});
  return {regionId,list,cur:currentKey(list,st.exerciseId),open:st.listOpen!==false};
 }
 function update(force){
  if(destroyed)return;
  const v=view(),key=JSON.stringify(v);
  if(!force&&key===shown)return;
  const focused=focusedKey();
  draw(v);
  shown=key;
  if(focused!==null)refocus(focused);
 }
 function render(){update(true)}
 function refresh(){update(false)}
 // Filter summary part, e.g. "4 primary sets", "4+ primary sets", or "1 primary lift" when no count is known.
 function summary(g,word,short){
  const w=short?word:word+' set';
  if(g.unknown&&!g.sets)return plural(g.rows.length,word+' lift');
  return short?g.sets+(g.unknown?'+ ':' ')+word:total(g,w);
 }
 function draw({regionId,list,cur,open}){
  rowOffs.forEach(f=>f());rowOffs=[];
  kids.forEach(detach);kids=[];
  attr(toggle,'aria-expanded',open);
  attempt(()=>{body.hidden=!open});
  if(!regionId){
   attempt(()=>{bar.hidden=true;barText.textContent=''});
   show(listOfRows(list,cur));
   return;
  }
  const g=groups(list),name=titleize(regionId);
  attempt(()=>{bar.hidden=false;barText.textContent=name+': '+summary(g.primary,'primary')+['assisting','stretching'].map(k=>g[k].rows.length?' · '+summary(g[k],k,true):'').join('')});
  let any=false;
  for(const k of GROUPS)if(g[k].rows.length){any=true;show(section(k,g[k],cur))}
  if(!any)show(el('p','wlempty','No lifts in this workout target '+name.toLowerCase()+'.'));
  if(g.other.rows.length)show(section('other',g.other,cur,'wldim'));
 }
 function onToggle(){if(!destroyed)store.set({listOpen:state().listOpen===false},'list')}
 function active(){try{return doc.activeElement||null}catch(err){return null}}
 // Clearing hides this button. A keyboard press (click detail 0) on it hands focus to the list's toggle, which is
 // always shown; a mouse or touch click (detail 1 or more) does not, nor does focus that is or has moved elsewhere.
 function onClear(e){
  if(destroyed)return;
  const byKey=!!e&&e.detail===0&&active()===clear,f=state().filter||{};
  store.set({filter:{regionId:null,side:f.side==='back'?'back':'front'}},'list');
  const a=active();
  if(byKey&&bar.hidden&&(!a||a===clear||a===doc.body))attempt(()=>toggle.focus());
 }
 // A held Enter clicks again on every repeat. After it clears the filter, those repeats arrive here with the focus,
 // so repeats are ignored; one press toggles once.
 function onToggleKey(e){if(e&&e.repeat&&e.key==='Enter'&&typeof e.preventDefault==='function')e.preventDefault()}
 listen(toggle,'click',onToggle);
 listen(toggle,'keydown',onToggleKey);
 listen(clear,'click',onClear);
 const offs=[];
 const sub=(evt,fn)=>{if(typeof store.on!=='function')return;let off;try{off=store.on(evt,fn)}catch(err){return}
  if(typeof off==='function')offs.push(off);else if(typeof store.off==='function')offs.push(()=>store.off(evt,fn))};
 sub('select-exercise',p=>{if(!p||p.source!=='list')lastKey=null;refresh()});
 sub('filter',refresh);
 sub('list',refresh);
 // The player's clock changes t on every frame. Rebuilding then would replace a row between press and release.
 const SHOWN=['exerciseId','rowKey','clipId','unavailable','filter','listOpen'];
 sub('change',p=>{if(!p||!Array.isArray(p.changed)||p.changed.some(k=>SHOWN.includes(k)))refresh()});
 render();
 return {
  render,
  destroy(){
   if(destroyed)return;destroyed=true;
   offs.forEach(f=>attempt(f));
   rowOffs.forEach(f=>f());rowOffs=[];
   unlisten(toggle,'click',onToggle);unlisten(toggle,'keydown',onToggleKey);unlisten(clear,'click',onClear);
   kids.forEach(detach);kids=[];
   shell.forEach(detach);
  }
 };
}

const S='#lift-replay .wlist';
const css=[
S+'{margin:12px var(--pad,18px) 0;border-top:1px solid #1a2a41;padding-top:6px}',
S+' .wltoggle{width:100%;min-height:44px;justify-content:flex-start;gap:8px;padding:0 4px 0 2px;color:var(--ink,#f5f8ff);font-weight:620;font-size:15px}',
S+' .wlsum{color:var(--mute,#a0b2c8);font-weight:450;font-size:13px;font-variant-numeric:tabular-nums}',
// CSS-drawn chevron: points down when open, right when collapsed.
S+' .wlicon{flex:none;margin-left:auto;width:10px;height:10px;border-right:2px solid var(--sky,#55bbff);border-bottom:2px solid var(--sky,#55bbff);transform:translateY(-3px) rotate(45deg);transition:transform .2s}',
S+' .wltoggle[aria-expanded=false] .wlicon{transform:rotate(-45deg)}',
S+' .wlfilter{display:flex;align-items:center;justify-content:space-between;gap:8px;min-height:44px;margin:2px 0 4px;padding:0 4px 0 12px;background:#101e32;border-radius:12px;font-size:13px;color:var(--ink,#f5f8ff)}',
S+' .wlclear{color:var(--sky,#55bbff);font-weight:560;font-size:13px;min-height:44px;min-width:44px;padding:0 10px;flex:none}',
S+' .wlrows{list-style:none;margin:0;padding:0}',
S+' .wlrow{width:100%;min-height:52px;gap:10px;justify-content:flex-start;text-align:left;padding:6px 8px;border-radius:12px}',
S+' .wlrow[aria-current=true]{background:#132a44;box-shadow:inset 3px 0 0 var(--sky,#55bbff)}',
S+' .wlmark{flex:none;width:8px;height:8px;border-radius:50%;background:#253850}',
S+' .wlrow[aria-current=true] .wlmark{background:var(--sky,#55bbff)}',
S+' .wltext{display:flex;flex-direction:column;min-width:0;flex:1}',
S+' .wlname{font-weight:600;font-size:15px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
S+' .wldetail{font-size:13px;color:var(--mute,#a0b2c8)}',
S+' .wlsets{flex:none;font-size:13px;color:var(--mute,#a0b2c8);font-variant-numeric:tabular-nums}',
S+' .wlna{opacity:.6;cursor:not-allowed}',
S+' .wlna .wldetail{color:#e0b46a}',
S+' .wlhead{display:flex;justify-content:space-between;margin:10px 2px 2px;font-size:12px;font-weight:570;letter-spacing:1.05px;text-transform:uppercase;color:var(--mute,#a0b2c8)}',
S+' .wl-primary .wlhead{color:var(--sky,#55bbff)}',
S+' .wlcount{letter-spacing:0;text-transform:none;font-variant-numeric:tabular-nums}',
S+' .wldim{opacity:.45}',
S+' .wlempty{margin:8px 2px;font-size:13px;color:var(--mute,#a0b2c8)}'
].join('\n');

const api={mount,rows,groups,resultsFor,css,UNAVAILABLE};
if(typeof module==='object'&&module&&module.exports)module.exports=api;
if(global)global.HevyList=api;
})(typeof globalThis!=='undefined'?globalThis:typeof window!=='undefined'?window:null);
