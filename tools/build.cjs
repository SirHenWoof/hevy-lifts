'use strict';
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const base=path.resolve(__dirname,'..');
const text=(p)=>fs.readFileSync(path.join(base,p),'utf8');
const src=(p)=>text('src/'+p);
const has=(p)=>fs.existsSync(path.join(base,'src',p));
const escapeHTML=t=>String(t).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
// Optional app modules. A missing file is skipped so the build stays green while
// modules land. Script order inside the single viewer script:
//   decoder sources, gpu.js, cpu.js, state.js, player.js, map.js, list.js
// Each optional module may export a static CSS string (e.g. HevyMap.css). The build
// reads it without a DOM and inlines it in the style block before src/style.css.
const optional=[
 {file:'state.js',name:'HevyState',slot:'/*__STATE__*/'},
 {file:'map.js',name:'HevyMap',slot:'/*__MODULES__*/'},
 {file:'list.js',name:'HevyList',slot:'/*__MODULES__*/'}
];
function present(){return optional.filter(m=>has(m.file)).map(m=>({...m,code:src(m.file)}))}
// Evaluate the present modules in an isolated context with no DOM to read the
// exported css strings. Modules must not touch the DOM at definition time.
function moduleCSS(mods,exercises){
 if(!mods.length)return [];
 const names=mods.map(m=>m.name);
 const probe=mods.map(m=>m.code).join('\n;\n')+'\n;['+names.map(n=>
  '(typeof '+n+'!=="undefined"&&'+n+'&&typeof '+n+'.css==="string")?'+n+'.css:""').join(',')+']';
 let out;
 try{out=vm.runInNewContext(probe,{console,exercises:JSON.parse(JSON.stringify(exercises))},{filename:'optional-modules',timeout:2000})}
 catch(err){throw Error('Optional modules failed to load without a DOM ('+mods.map(m=>m.file).join(', ')+'): '+err.message)}
 return mods.map((m,i)=>{
  const css=String(out[i]||'');
  if(/<\/style/i.test(css))throw Error(m.file+' css must not contain </style');
  return css?'/* '+m.name+'.css from src/'+m.file+' */\n'+css.trim():'';
 }).filter(Boolean);
}
// Browse catalog for the list and body map, computed in Node at build time with
// createCatalog(workout).forList() from src/catalog.cjs (raw workout.json has no muscles field).
// Embedded as hevyCatalog; null when catalog.cjs is absent (mount step falls back to {exercises}).
function browseCatalog(workout){
 if(!has('catalog.cjs'))return null;
 const file=path.join(base,'src','catalog.cjs');
 delete require.cache[require.resolve(file)];
 const cat=require(file).createCatalog(workout).forList();
 if(!cat||!Array.isArray(cat.exercises)||!Array.isArray(cat.entries))throw Error('catalog.cjs forList() returned an unexpected shape');
 return cat;
}
// hevy-clips/1 bundle written by blender/export_bundle.py. The first existing candidate is embedded.
// rev3 (contract v1.2) holds all seven Blender clips and is the current publish; the older paths stay as fallback.
const CLIP_BUNDLES=q=>['blender/exports/bundle/rev3/'+q+'/bundle.json','blender/exports/bundle/rev2/'+q+'/bundle.json','blender/exports/bundle/'+q+'/bundle.json','blender/exports/bundle/'+q+'/clips.json','blender/exports/bundle/clips.json','blender/exports/'+q+'/clips.json','blender/exports/clips.json'];
function findClipBundle(quality){
 return CLIP_BUNDLES(quality).find(p=>fs.existsSync(path.join(base,p)))||null;
}
// opts.clips: 'auto' (default) embeds src/clips.js and the bundle only when a bundle file
// exists. true forces
// src/clips.js (with clipBundle=null if no file), false disables. opts.clipBundle overrides the path.
// opts.motionSource ('clip' default | 'procedural' | {id:..., '*':...}) is the per-exercise
// switch read by clipFor() in src/clips.js; CLI: --motion=clip or --motion=procedural.
function build(quality='mobile',opts={}){
 if(!['mobile','full'].includes(quality))throw Error('Unknown mesh quality');
 const exp='blender/exports/'+quality+'/';
 const parts=JSON.parse(text(exp+'names.json'));
 const site=opts.site||null;
 const exercises=site&&site.rows?site.rows:JSON.parse(src('workout.json')).exercises;
 const packed=text(exp+'asset.b64').trim().match(/.{1,2048}/g);
 const data='[\n'+packed.map(s=>"'"+s+"'").join(',\n')+"\n].join('')";
 const inline=x=>JSON.stringify(x).replaceAll('<','\\u003c');
 const options=exercises.map((e,i)=>{
  const equipment=['Dumbbell','Machine'].includes(e.detail)?' ('+e.detail+')':'';
  return '<option value="'+i+'"'+(i===4?' selected':'')+'>'+(e.sets==null?'':e.sets+'× ')+escapeHTML(e.title+equipment)+'</option>';
 }).join('\n      ');
 const sources=['inflater','decode','geom','legs','back','equipment','kinematics'];
 const mode=opts.clips===undefined?'auto':opts.clips;
 // opts.clipBundle: path, or null to build as if no bundle were published (no search).
 const bundlePath=mode===false?null:opts.clipBundle!==undefined?opts.clipBundle:findClipBundle(quality);
 let clipCode='';
 if(mode===true||(mode==='auto'&&bundlePath)){
  let bundle=null;
  if(bundlePath){
   bundle=JSON.parse(fs.readFileSync(path.resolve(base,bundlePath),'utf8'));
   if(bundle.schema!=='hevy-clips/1'&&bundle.format!=='hevy-clips/1')throw Error(bundlePath+' is not a hevy-clips/1 bundle');
   // Binary tracks: inline clips.bin as base64 after checking size and sha256 from bundle.json.
   if(bundle.clipsData&&bundle.clipsData.file&&bundle.clipsData.b64===undefined){
    const bin=fs.readFileSync(path.resolve(base,path.dirname(bundlePath),bundle.clipsData.file));
    if(bundle.clipsData.bytes!==undefined&&bin.length!==bundle.clipsData.bytes)throw Error('clips.bin size mismatch for '+bundlePath);
    const sha=require('node:crypto').createHash('sha256').update(bin).digest('hex');
    if(bundle.clipsData.sha256&&sha!==bundle.clipsData.sha256)throw Error('clips.bin sha256 mismatch for '+bundlePath);
    bundle.clipsData=Object.assign({},bundle.clipsData,{b64:bin.toString('base64')});
   }
  }
  const motion=opts.motionSource===undefined?'clip':opts.motionSource;
  clipCode='\nconst clipBundle='+(bundle?inline(bundle):'null')+';\nconst clipMotionSource='+inline(motion)+';\n'+src('clips.js');
 }
 const code='const names='+inline(parts)+';\nconst exercises='+inline(exercises)+';\n'+sources.map(n=>src(n+'.js')).join('\n')+clipCode;
 const catalog=browseCatalog(JSON.parse(src('workout.json')));
 if(site&&catalog)catalog.entries=[]; // the page's own rows are the only rows
 const mods=present();
 for(const m of mods)if(/<\/script/i.test(m.code))throw Error(m.file+' must not contain </script');
 const slot=s=>mods.filter(m=>m.slot===s).map(m=>'/* src/'+m.file+' */\n'+m.code).join('\n');
 const styles=[...moduleCSS(mods,exercises),src('style.css')].concat(site?[src('site.css')]:[]).join('\n');
 const replacements={
  '/* STYLES */':styles,'<!-- MENU -->':options,'__PACKED__':data,
  '/*__DECODER__*/':code,'/*__CPU__*/':src('cpu.js'),'/*__GPU__*/':src('gpu.js'),
  '/*__STATE__*/':slot('/*__STATE__*/'),'/*__PLAYER__*/':src('player.js'),'/*__MODULES__*/':slot('/*__MODULES__*/'),
  '/*__CATALOG__*/':'const hevyCatalog='+(catalog?inline(catalog):'null')+';'
 };
 let page=site?sitePage(src('page.html'),site):src('page.html');
 if(site)Object.assign(replacements,site_text(site,inline));
 for(const k of Object.keys(replacements))if(!page.includes(k))throw Error('Template missing '+k);
 // One pass: text that has been put in (lift names, for example) is never searched for markers again.
 const markers=Object.keys(replacements).map(k=>k.replace(/[.*+?^${}()|[\]\\\/]/g,'\\$&')).join('|');
 page=page.replace(new RegExp(markers,'g'),k=>replacements[k]);
 const match=page.match(/<script>([\s\S]*)<\/script>/);
 if(!match)throw Error('Missing script');
 new vm.Script(match[1],{filename:'index.html'});
 return page;
}
// The two website pages reuse the viewer's template. opts.site = {page:'muscles'|'workout', rows, title, workout}.
// 'muscles' has the body map and no workout list; 'workout' has the list, a set panel and no body map.
const NAV=on=>'<nav class="site" aria-label="Pages"><a href="/"'+(on==='muscles'?' aria-current="page"':'')+'>Muscles</a><a href="/hevy"'+(on==='hevy'?' aria-current="page"':'')+'>Hevy</a></nav>';
// Text that comes from Hevy goes in through these markers, in the same single pass as everything else.
function site_text(site,inline){
 const muscles=site.page==='muscles';
 return {'@@SITE_TITLE@@':escapeHTML(site.title||''),'@@SITE_DATA@@':inline(muscles?{page:'muscles'}:{page:'workout',workout:site.workout}),'@@SITE_NOTE@@':site.note?'<span class="badge">'+escapeHTML(site.note)+'</span> ':'','/*__SITE__*/':src('site.js')};
}
function sitePage(page,site){
 const put=(a,b)=>{if(page.split(a).length!==2)throw Error('Template changed: '+a.slice(0,60));page=page.replace(a,()=>b)};
 const muscles=site.page==='muscles',list='  <section class="wlist" aria-label="Workout list"></section>\n',map='  <div class="bodymap" role="region" aria-label="Body map muscle filter"></div>\n';
 put('<title>Sample upper body · Workout replay</title>','<title>'+(muscles?'Lifts by muscle@@SITE_TITLE@@':'@@SITE_TITLE@@ · Hevy workout')+'</title>');
 put('<body>\n','<body class="sitebody page-'+(muscles?'muscles':'workout')+'">\n'+NAV(muscles?'muscles':'hevy')+'\n<header class="siteintro"><h1>'+(muscles?'Choose a muscle':'@@SITE_TITLE@@')+'</h1><p>'+(muscles?'Tap the body to see the lifts for that muscle.@@SITE_NOTE@@':'@@SITE_NOTE@@<a href="/hevy" style="color:#55bbff">Choose another workout</a>')+'</p></header>\n');
 put('aria-label="Sample upper body workout"','aria-label="Lift player"');
 put('Sample workout <span>·</span> <strong','Lift <strong');
 put(list,'');
 if(!muscles){put(map,'  <section class="card order" aria-label="Lifts in this workout"></section>\n');put('  <div class="rstats">\n','  <div class="sets" aria-label="Sets"></div>\n  <div class="rstats">\n')}
 put('}catch(err){\n load.hidden=false;','HevySite.mount(root,root.__hevy.state,@@SITE_DATA@@,browseCatalog());\n}catch(err){\n load.hidden=false;');
 put('/*__MODULES__*/','/*__MODULES__*/\n/*__SITE__*/');
 return page;
}
module.exports=build;
module.exports.nav=NAV;
module.exports.escapeHTML=escapeHTML;
module.exports.findClipBundle=findClipBundle;
module.exports.modules=()=>present().map(m=>m.file);
if(require.main===module){
 const quality=process.argv.includes('--full')?'full':'mobile';
 const out=quality==='full'?'index-full.html':'index.html';
 const motionArg=process.argv.find(a=>a.startsWith('--motion='));
 const page=build(quality,motionArg?{motionSource:motionArg.slice(9)}:{});
 fs.writeFileSync(path.join(base,out),page);
 const found=present().map(m=>m.file);
 const missing=optional.map(m=>m.file).filter(f=>!found.includes(f));
 console.log(out,quality,Buffer.byteLength(page),'bytes; catalog:',has('catalog.cjs')?'catalog.cjs forList()':'none','; modules:',found.join(', ')||'none',missing.length?'; skipped (missing): '+missing.join(', '):'');
}
