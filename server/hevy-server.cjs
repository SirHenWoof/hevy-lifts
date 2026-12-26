'use strict';
// The website's server. Runs on this Mac only (127.0.0.1) and can only READ from Hevy.
//   GET /                      choose a muscle, see its lifts
//   GET /hevy                  choose a routine or a past workout
//   GET /workout/<kind>/<id>   go through it, in Hevy's order   (kind: routine | workout | sample)
//   GET /api/status, /api/routines?page=N, /api/workouts?page=N
// The key comes from the HEVY_API_KEY environment variable (the start script reads it from the macOS Keychain).
// It is only ever put in the api-key header of requests to api.hevyapp.com: never in a page, a reply or a log.
// Official API: https://developers.hevy.com/docs . Fixed read routes only; this is not a general proxy.
const http=require('node:http'),https=require('node:https'),fs=require('node:fs'),path=require('node:path');
const build=require('../tools/build.cjs'),{createNormalizer}=require('../src/import/normalize.cjs'),{exercises}=require('../src/workout.json');
const HOST='127.0.0.1',LIMIT=2e6,ID=/^[A-Za-z0-9_-]{1,64}$/;
const def=new Map(exercises.map(e=>[e.id,e]));
const {normalizeWorkout}=createNormalizer();

// One GET to Hevy. Resolves {status, data}; status 0 means no usable answer. Never rejects, never carries the key or Hevy's text.
function askHevy(route,key){
 return new Promise(done=>{
  const q=https.request({host:'api.hevyapp.com',path:route,method:'GET',headers:{'api-key':key,accept:'application/json'},timeout:10000},r=>{
   const parts=[];let size=0;
   r.on('data',c=>{size+=c.length;if(size>LIMIT){q.destroy();done({status:0})}else parts.push(c)});
   r.on('error',()=>done({status:0}));
   r.on('end',()=>{let data=null;try{data=JSON.parse(Buffer.concat(parts).toString('utf8'))}catch(e){}done(r.statusCode===200&&data===null?{status:0}:{status:r.statusCode,data})});
  });
  q.on('timeout',()=>q.destroy());q.on('error',()=>done({status:0}));q.end();
 });
}
const FAULT={missing:'Hevy isn’t connected yet.',rejected:'Hevy didn’t accept the key. Connect again with a new key.',busy:'Hevy is busy. Try again in a few minutes.',gone:'Hevy couldn’t find that workout.',down:'Hevy can’t be reached right now. Try again.'};
const stateOf=s=>s===200?'ok':s===401||s===403?'rejected':s===429?'busy':s===404?'gone':'down';

// Hevy's own order: by its index when every item has one, otherwise as sent.
function inOrder(list){
 const a=Array.isArray(list)?list.filter(x=>x&&typeof x==='object'):[];
 return a.every(x=>Number.isInteger(x.index))?a.slice().sort((x,y)=>x.index-y.index):a;
}
const num=v=>typeof v==='number'&&Number.isFinite(v)&&v>=0?v:null;
// A Hevy routine or workout -> the page's rows plus the recorded sets. Missing values stay missing.
function toPage(raw,kind){
 const ordered={...raw,exercises:inOrder(raw.exercises).map(e=>({...e,sets:inOrder(e.sets)}))},w=normalizeWorkout(ordered),rows=[],plan=[],groups=[];
 const letter=id=>{if(!groups.includes(id))groups.push(id);const n=groups.indexOf(id);return n<26?String.fromCharCode(65+n):String(n+1)};
 w.entries.forEach((e,i)=>{
  const src=ordered.exercises[i],known=e.exerciseId?def.get(e.exerciseId):null,key='h'+(i+1),title=e.title||'Untitled lift';
  rows.push(known?{...known,entryId:key,sets:e.sets.length}:{id:'hevy-'+(e.sourceTemplateId||'lift-'+(i+1)),entryId:key,title,detail:'',sets:e.sets.length});
  const rest=num(src.rest_seconds);
  plan.push({key,id:rows[i].id,lift:e.sourceTemplateId||e.exerciseId||title,title:known?known.title:title,detail:known?known.detail:'',...(rest?{restSeconds:rest}:{}),...(typeof src.superset_id==='number'?{superset:letter(src.superset_id)}:{}),
   sets:e.sets.map((s,j)=>{
    const o={};for(const k of ['type','weightKg','reps','durationSeconds','distanceMeters'])if(s[k]!==undefined)o[k]=s[k];
    const rr=src.sets[j].rep_range,a=rr&&num(rr.start),b=rr&&num(rr.end);
    if(rr&&(a!==null||b!==null))o.repRange={...(a!==null?{start:a}:{}),...(b!==null?{end:b}:{})};
    const other=num(src.sets[j].custom_metric);if(other!==null)o.metric=other;
    return o;
   })});
 });
 return {rows,workout:{id:w.workoutId,kind,title:w.title||'Workout',rows:plan}};
}
const summary=(x,kind)=>{
 const p=toPage(x,kind);
 return {id:String(x.id),title:p.workout.title,...(typeof x.start_time==='string'?{date:x.start_time}:{}),lifts:p.workout.rows.map(r=>r.title),animated:p.rows.filter(r=>def.has(r.id)).length};
};

const PAGE_CSS=()=>fs.readFileSync(path.join(__dirname,'..','src','site.css'),'utf8');
function shell(title,body,script){
 return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><meta name="theme-color" content="#030c1b"><title>'+build.escapeHTML(title)+'</title><style>html{background:#0b1525;color-scheme:dark}body{margin:0}*{box-sizing:border-box}[hidden]{display:none!important}'+PAGE_CSS()+'</style></head><body class="sitebody">'+build.nav('hevy')+body+(script?'<script>'+script+'</script>':'')+'</body></html>';
}
const HEVY_JS=()=>fs.readFileSync(path.join(__dirname,'hevy-page.js'),'utf8');
const hevyPage=()=>shell('Hevy workouts','<header class="siteintro"><h1>Your Hevy workouts</h1><p>Choose one to go through it lift by lift.</p></header><main class="hevywrap" id="hevy"><section class="card"><p class="muted" role="status">Loading…</p></section></main>',HEVY_JS());
const faultPage=(text)=>shell('Hevy workouts','<header class="siteintro"><h1>'+build.escapeHTML(text)+'</h1><p><a href="/hevy" style="color:#55bbff">Back to your workouts</a></p></header>');

function createServer(opts={}){
 const key=String((opts.env||process.env).HEVY_API_KEY||'').trim(),ask=opts.ask||askHevy,quality=opts.quality||'full',cache=new Map(),now=opts.now||Date.now;
 let muscles=null;
 async function hevy(route){
  if(!key)return {state:'missing'};
  const hit=cache.get(route);if(hit&&now()-hit.at<60000)return hit.value;
  let r;try{r=await ask(route,key)}catch(e){r={status:0}}
  const value={state:stateOf(r&&r.status),data:r&&r.data};
  if(value.state==='ok'){if(cache.size>50)cache.clear();cache.set(route,{at:now(),value})}
  return value;
 }
 async function lists(kind,page){
  const r=await hevy('/v1/'+kind+'s?page='+page+'&pageSize=10');
  if(r.state==='gone')return {state:'ok',items:[],page,pages:page}; // no such page: nothing to list
  if(r.state!=='ok')return {state:r.state,message:FAULT[r.state]};
  const list=r.data&&r.data[kind+'s'];
  if(!Array.isArray(list))return {state:'down',message:FAULT.down};
  const items=list.filter(x=>x&&ID.test(String(x.id))).map(x=>summary(x,kind));
  if(kind==='workout')items.sort((a,b)=>String(b.date||'').localeCompare(String(a.date||'')));
  return {state:'ok',items,page,pages:Number.isInteger(r.data.page_count)?r.data.page_count:page};
 }
 const render=(raw,kind,note)=>{const p=toPage(raw,kind);return p.rows.length?build(quality,{site:{page:'workout',rows:p.rows,title:p.workout.title,note,workout:p.workout}}):null};
 async function route(url){
  const p=url.pathname,m=/^\/workout\/(routine|workout|sample)\/([^/]+)$/.exec(p);
  if(p==='/'){muscles=muscles||build(quality,{site:{page:'muscles',rows:exercises.map(e=>({...e,sets:null}))}});return [200,muscles]}
  if(p==='/hevy')return [200,hevyPage()];
  if(p==='/api/status')return [200,{connected:!!key}];
  const l=/^\/api\/(routine|workout)s$/.exec(p);
  if(l){const n=url.searchParams.get('page')||'1';return /^[1-9]\d{0,3}$/.test(n)?[200,await lists(l[1],Number(n))]:[400,{state:'bad'}]}
  if(m){
   const [,kind,id]=m;
   if(!ID.test(id))return [404,faultPage(FAULT.gone)];
   if(kind==='sample')return id==='demo'?[200,render(JSON.parse(fs.readFileSync(path.join(__dirname,'sample-workout.json'),'utf8')),'sample','Sample, not your data')]:[404,faultPage(FAULT.gone)];
   const r=await hevy('/v1/'+kind+'s/'+id);
   if(r.state!=='ok')return [r.state==='gone'?404:200,faultPage(FAULT[r.state])];
   const raw=r.data&&r.data[kind]&&typeof r.data[kind]==='object'?r.data[kind]:r.data;
   if(!raw||!Array.isArray(raw.exercises))return [200,faultPage(FAULT.down)];
   return [200,render(raw,kind)||faultPage('This workout has no lifts.')];
  }
  return [404,faultPage('Page not found.')];
 }
 const server=http.createServer(async(q,r)=>{
  const send=(code,body,extra)=>{
   const html=typeof body==='string';
   r.writeHead(code,{'content-type':html?'text/html; charset=utf-8':'application/json; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff','referrer-policy':'no-referrer','x-frame-options':'DENY','cross-origin-resource-policy':'same-origin',
    'content-security-policy':"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",...extra});
   r.end(q.method==='HEAD'?undefined:html?body:JSON.stringify(body));
  };
  try{
   const port=server.address().port,host=String(q.headers.host||'');
   if(host!=='127.0.0.1:'+port&&host!=='localhost:'+port)return send(421,{state:'wrong host'});
   if(q.method!=='GET'&&q.method!=='HEAD')return send(405,{state:'read only'},{allow:'GET, HEAD'});
   const site=q.headers['sec-fetch-site'];
   if(!/^\/(?![\/\\])/.test(q.url))return send(400,{state:'bad address'});
   const url=new URL(q.url,'http://'+host);
   if(site==='cross-site'&&/^\/(api|workout)\//.test(url.pathname))return send(403,{state:'other site'});
   send(...await route(url));
  }catch(e){if(!r.headersSent)send(500,faultPage('Something went wrong on this Mac. Try again.'));else r.end()}
 });
 return server;
}
const listen=(server,port,ready)=>server.listen(port,HOST,ready);
module.exports={createServer,toPage,askHevy,listen};
if(require.main===module){
 const port=Number(process.env.PORT||8787),server=createServer();
 delete process.env.HEVY_API_KEY;
 server.on('error',e=>{console.log(e.code==='EADDRINUSE'?'The site is already running at http://127.0.0.1:'+port:'Could not start: '+e.code);process.exitCode=1});
 listen(server,port,()=>console.log('Your site is running at http://127.0.0.1:'+port+'\nKeep this window open. Press Control-C to stop.'));
}
