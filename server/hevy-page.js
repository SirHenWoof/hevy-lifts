(async()=>{'use strict';
const root=document.getElementById('hevy');
const el=(t,a,x)=>{const n=document.createElement(t);for(const k in a||{})n.setAttribute(k,a[k]);if(x!==undefined)n.textContent=x;return n};
const get=async u=>{try{const r=await fetch(u);return await r.json()}catch(e){return {state:'down',message:'The site’s server isn’t running. Start it again.'}}};
const plural=(n,w)=>n+' '+w+(n===1?'':'s');
const sample=()=>{const c=el('section',{class:'card'});c.append(el('h2',{},'Try it without Hevy'),el('p',{class:'muted'},'A made-up workout that shows how this page works.'));const a=link('/workout/sample/demo','Open the sample workout','Not your data');a.style.marginTop='12px';c.append(a);return c};
function link(href,title,sub){const a=el('a',{class:'go liftrow',href}),s=el('span');s.append(el('b',{},title),el('small',{},sub));a.append(s,el('span',{'aria-hidden':'true'},'›'));return a}
function section(kind,title,empty){
 const card=el('section',{class:'card','aria-label':title}),list=el('div'),more=el('button',{type:'button'},'Show more'),note=el('p',{class:'muted',role:'status'},'Loading…');
 list.style.marginTop='12px';more.hidden=true;card.append(el('h2',{},title),note,list,more);let page=1;
 async function load(){
  more.disabled=true;const r=await get('/api/'+kind+'s?page='+page);more.disabled=false;
  if(r.state!=='ok'){note.textContent=r.message||'Something went wrong.';note.hidden=false;more.textContent='Try again';more.hidden=false;return}
  for(const w of r.items){
   const day=w.date&&!isNaN(new Date(w.date))?new Date(w.date).toLocaleDateString(undefined,{weekday:'short',month:'short',day:'numeric',year:'numeric'})+' · ':'';
   list.append(link('/workout/'+kind+'/'+encodeURIComponent(w.id),w.title,day+plural(w.lifts.length,'lift')+' · '+w.animated+' animated'));
  }
  note.hidden=list.children.length>0;note.textContent=empty;more.textContent='Show more';more.hidden=page>=r.pages;page++;
 }
 more.addEventListener('click',load);load();return card;
}
const s=await get('/api/status');root.textContent='';
if(s.connected){root.append(section('routine','Routines','You have no routines in Hevy.'),section('workout','Past workouts','You have no workouts in Hevy.'));return}
const c=el('section',{class:'card'});
if(s.state==='down')c.append(el('h2',{},s.message));
else{
 c.append(el('h2',{},'Connect Hevy'),el('p',{class:'muted'},'You need Hevy Pro for a key. The key stays in your Mac’s Keychain, and this site only reads your workouts.'));
 const ol=el('ol',{class:'steps'});for(const t of ['Sign in at developers.hevy.com and open “API key & webhooks” to get your key.','In the project folder, double-click “Connect Hevy” and paste the key there.','Close the site’s window, then double-click “Start Site” again.'])ol.append(el('li',{},t));c.append(ol,el('p',{class:'muted'},'Not on a Mac? See “Connect your Hevy account” in the README.'));
}
root.append(c,sample());
})();
