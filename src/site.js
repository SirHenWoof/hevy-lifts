// The website layer on top of the viewer. HevySite.mount(root, store, site, catalog)
//   site.page 'muscles': tapping a muscle lists its lifts; choosing a lift plays it.
//   site.page 'workout': goes through site.workout.rows in order, with the recorded sets to tick off.
// Ticks stay in this browser tab. Nothing is ever sent to Hevy.
const HevySite=(function(){
 const LB=0.45359237;
 function el(tag,attrs,text){
  const n=document.createElement(tag);
  for(const k in attrs||{})if(attrs[k]!==null&&attrs[k]!==undefined)n.setAttribute(k,attrs[k]);
  if(text!==undefined)n.textContent=text;
  return n;
 }
 const plural=(n,w)=>n+' '+w+(n===1?'':'s');
 const trim=(n,p=1)=>String(Math.round(n*10**p)/10**p);
 function duration(s){const m=Math.floor(s/60),r=Math.round(s%60);return m?m+':'+String(r).padStart(2,'0')+' min':r+' s'}
 // Only values that Hevy returned are shown; a missing value is left out, never guessed.
 function setText(s,unit){
  const out=[];
  if(typeof s.weightKg==='number')out.push(unit==='lb'?trim(s.weightKg/LB)+' lb':trim(s.weightKg,2)+' kg');
  if(typeof s.reps==='number')out.push(plural(s.reps,'rep'));
  else if(s.repRange){
   const a=s.repRange.start,b=s.repRange.end;
   if(typeof a==='number'&&typeof b==='number'&&a!==b)out.push(a+'–'+b+' reps');
   else if(typeof a==='number'||typeof b==='number')out.push(plural(typeof a==='number'?a:b,'rep'));
  }
  if(typeof s.durationSeconds==='number')out.push(duration(s.durationSeconds));
  if(typeof s.distanceMeters==='number')out.push(trim(s.distanceMeters)+' m');
  if(typeof s.metric==='number')out.push(trim(s.metric,2)+' steps or floors');
  return out.join(' × ')||'No numbers recorded';
 }
 const TYPES={warmup:'Warm-up',dropset:'Drop set',failure:'To failure'};
 const typeText=t=>TYPES[t]||'';
 // Lifts for one muscle, in catalog order: {primary, assisting, stretching}.
 function liftsFor(catalog,regionId){
  const out={primary:[],assisting:[],stretching:[]};
  for(const e of catalog.exercises)for(const g in out)if(e.muscles&&e.muscles[g]&&e.muscles[g].includes(regionId))out[g].push(e);
  return out;
 }
 const GROUPS=[['primary','Main muscle'],['assisting','Also works it'],['stretching','Stretches it']];
 function mountMuscles(root,store,catalog){
  const side=root.querySelector('.rside'),card=el('section',{class:'card lifts','aria-label':'Lifts for the chosen muscle'});
  const heading=el('h2'),count=el('p',{class:'muted',role:'status'}),list=el('div');
  for(const part of [heading,count,list])card.appendChild(part);
  card.hidden=true;side.appendChild(card);
  let shown=null;
  function mark(){
   const id=store.get().exerciseId;
   for(const b of card.querySelectorAll('.liftrow'))b.setAttribute('aria-pressed',String(document.body.classList.contains('has-lift')&&b.getAttribute('data-id')===id));
  }
  function choose(id,scroll){
   store.set({exerciseId:id,playing:!(typeof matchMedia==='function'&&matchMedia('(prefers-reduced-motion: reduce)').matches)},'muscle-page');
   document.body.classList.add('has-lift');mark();
   const main=root.querySelector('.rmain');
   if(scroll&&typeof matchMedia==='function'&&!matchMedia('(min-width:900px)').matches)main.scrollIntoView({block:'start'});
  }
  function render(){
   const region=store.get().filter.regionId;
   if(region===shown)return;
   shown=region;list.textContent='';card.hidden=!region;
   if(!region){document.body.classList.remove('has-lift');store.set({playing:false},'muscle-page');return}
   const chip=root.querySelector('.bm-chip[data-region="'+region+'"]'),name=chip?chip.textContent:region,found=liftsFor(catalog,region);
   const all=GROUPS.reduce((n,[g])=>n+found[g].length,0);
   heading.textContent=name;
   count.textContent=all?plural(all,'lift'):'No lifts for this muscle yet.';
   for(const [g,label] of GROUPS){
    if(!found[g].length)continue;
    list.appendChild(el('h3',{},label));
    for(const e of found[g]){
     const b=el('button',{type:'button',class:'liftrow','data-id':e.id,'aria-pressed':'false'}),t=el('span');
     t.appendChild(el('b',{},e.title));t.appendChild(el('small',{},e.detail||''));b.appendChild(t);b.appendChild(el('span',{'aria-hidden':'true'},'▶'));
     b.addEventListener('click',()=>choose(e.id,true));list.appendChild(b);
    }
   }
   const first=GROUPS.map(([g])=>found[g][0]).find(Boolean);
   if(first)choose(first.id,false);else document.body.classList.remove('has-lift');
  }
  store.on('filter',render);store.on('select-exercise',mark);
  store.set({playing:false},'muscle-page');render();
 }
 function mountWorkout(root,store,workout){
  const box=root.querySelector('.sets'),side=root.querySelector('.order'),rows=workout.rows,key='hevy-ticks:'+workout.kind+':'+workout.id;
  const heading=root.querySelector('.rpicker h2'),still=typeof matchMedia==='function'&&matchMedia('(prefers-reduced-motion: reduce)').matches;
  let done=new Set(),unit=/^en-US$/i.test(navigator.language||'')?'lb':'kg',wants=!still,focusSel=null;
  try{const s=JSON.parse(sessionStorage.getItem(key)||'[]'),u=sessionStorage.getItem('hevy-unit');if(Array.isArray(s))done=new Set(s.filter(x=>typeof x==='string'));if(u==='kg'||u==='lb')unit=u}catch(e){}
  const save=()=>{try{sessionStorage.setItem(key,JSON.stringify([...done]));sessionStorage.setItem('hevy-unit',unit)}catch(e){}};
  const total=rows.reduce((n,r)=>n+r.sets.length,0);
  // A tick belongs to the lift (and its n-th appearance), so it stays with it if the order changes in Hevy.
  const seen={},name=rows.map(r=>{const n=seen[r.lift]=(seen[r.lift]||0)+1;return r.lift+'#'+n});
  const tick=(i,j)=>name[i]+'/'+j,ticked=i=>rows[i].sets.filter((s,j)=>done.has(tick(i,j))).length;
  const at=()=>Math.max(0,rows.findIndex(r=>r.key===store.get().rowKey));
  const body=el('div'),status=el('p',{class:'sum',role:'status'}),clear=el('button',{type:'button',class:'unit cleared'},'Clear all ticks');
  box.textContent='';box.append(body,status,clear);
  clear.addEventListener('click',()=>{done.clear();save();if(heading)heading.focus({preventScroll:true});render()});
  side.textContent='';side.appendChild(el('h2',{},'Your workout'));side.appendChild(el('p',{class:'muted'},plural(rows.length,'lift')+' · '+plural(total,'set')));
  const list=el('ol',{class:'orderlist'});side.appendChild(list);
  const items=rows.map((r,i)=>{
   const li=el('li'),b=el('button',{type:'button',class:'liftrow'}),t=el('span'),n=el('span',{class:'count'});
   t.appendChild(el('b',{},(i+1)+'. '+r.title));t.appendChild(el('small',{},store.canPlay(r.id)?r.detail:'Animation unavailable'));
   b.append(t,n);b.addEventListener('click',()=>open(i));li.appendChild(b);list.appendChild(li);return {b,n};
  });
  function open(i){
   store.set({rowKey:rows[i].key},'workout-page');
   if(heading)heading.focus({preventScroll:true});
   root.querySelector('.repstage').scrollIntoView({block:'start'});
  }
  function render(){
   const i=at(),r=rows[i];body.textContent='';
   if(!r)return;
   const head=el('div',{class:'shead'});head.appendChild(el('strong',{},'Sets'+(r.superset?' · Superset '+r.superset:'')));
   const u=el('button',{type:'button',class:'unit weight','aria-label':'Weights in '+(unit==='lb'?'pounds. Switch to kilograms':'kilograms. Switch to pounds')},unit==='lb'?'lb':'kg');
   u.addEventListener('click',()=>{unit=unit==='lb'?'kg':'lb';save();focusSel='.weight';render()});head.appendChild(u);body.appendChild(head);
   const ol=el('ol');
   r.sets.forEach((s,j)=>{
    const on=done.has(tick(i,j)),li=el('li'),text=setText(s,unit),kind=typeText(s.type);
    const b=el('button',{type:'button','aria-pressed':String(on),'data-set':String(j),'aria-label':'Set '+(j+1)+(kind?', '+kind:'')+', '+text+(on?', done':'')});
    b.appendChild(el('span',{class:'n'},String(j+1)));
    const m=el('span',{},text);if(kind)m.appendChild(el('span',{class:'t'},kind));b.appendChild(m);
    b.appendChild(el('span',{class:'k','aria-hidden':'true'},on?'✓':''));
    b.addEventListener('click',()=>{const k=tick(i,j);if(done.has(k))done.delete(k);else done.add(k);save();focusSel='[data-set="'+j+'"]';render()});
    li.appendChild(b);ol.appendChild(li);
   });
   body.appendChild(r.sets.length?ol:el('p',{class:'sum'},'No sets recorded for this lift.'));
   if(typeof r.restSeconds==='number'&&r.restSeconds>0)body.appendChild(el('p',{class:'sum'},'Rest '+duration(r.restSeconds)+' between sets'));
   if(i<rows.length-1){
    const n=el('button',{type:'button',class:'nextlift'},'Next: '+rows[i+1].title);
    n.addEventListener('click',()=>open(i+1));body.appendChild(n);
   }
   const count=rows.reduce((n,x,k)=>n+ticked(k),0),said=count===total&&total?'Workout complete. All '+plural(total,'set')+' done.':count+' of '+plural(total,'set')+' done. Ticks stay in this tab only.';
   if(status.textContent!==said)status.textContent=said;
   clear.hidden=!count;
   items.forEach((x,k)=>{if(k===i)x.b.setAttribute('aria-current','true');else x.b.removeAttribute('aria-current');const d=ticked(k),n=rows[k].sets.length;x.n.textContent=d&&d===n?'✓ '+plural(n,'set'):d?d+' of '+n+' sets':plural(n,'set')});
   if(focusSel){const f=body.querySelector(focusSel);focusSel=null;if(f)f.focus({preventScroll:true})}
  }
  if(heading)heading.setAttribute('tabindex','-1');
  // A lift without an animation pauses the player. Playback comes back with the next lift that has one, unless the user paused.
  store.on('playback',d=>{if(d.source==='play-button')wants=d.playing;else if(d.source==='scrub')wants=false});
  store.on('select-exercise',d=>{render();if(wants&&!d.unavailable&&!store.get().playing)store.set({playing:true},'workout-page')});
  if(rows.length)store.set({rowKey:rows[0].key},'workout-start');
  render();
 }
 function mount(root,store,site,catalog){
  if(site.page==='muscles')mountMuscles(root,store,catalog);
  else if(site.page==='workout')mountWorkout(root,store,site.workout);
 }
 return {mount,setText,typeText,liftsFor};
})();
if(typeof module==='object'&&module&&module.exports)module.exports=HevySite;
