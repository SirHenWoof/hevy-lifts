'use strict';
// Report exactly which clips, tracks, channels and samples differ between two hevy-clips/1 bundles.
// Useful for checking that one edited keyframe changes only what it should.
//   node blender/contract/diff-bundles.cjs <before-dir> <after-dir> [--eps 1e-7] [--json]
const {loadBundle}=require('./read-bundle.cjs');
const args=process.argv.slice(2);
const eps=args.includes('--eps')?Number(args[args.indexOf('--eps')+1]):1e-7;
const [A,B]=args.filter((a,i)=>!a.startsWith('--')&&args[i-1]!=='--eps');
if(!A||!B){console.error('usage: diff-bundles.cjs <before-dir> <after-dir> [--eps 1e-7] [--json]');process.exit(2)}
const a=loadBundle(A),b=loadBundle(B);
const report={eps,onlyBefore:a.ids.filter(i=>!b.clips.has(i)),onlyAfter:b.ids.filter(i=>!a.clips.has(i)),unchanged:[],changed:{}};
for(const id of a.ids.filter(i=>b.clips.has(i))){
 const x=a.clips.get(id),y=b.clips.get(id),diff={};
 if(x.duration!==y.duration||x.samples!==y.samples||x.loop!==y.loop){
  diff.timing={before:[x.duration,x.samples,x.loop],after:[y.duration,y.samples,y.loop]};
 }else for(const name of Object.keys(x.tracks)){
  const s=x.tracks[name],t=y.tracks[name];
  if(!t||JSON.stringify(s.channels)!==JSON.stringify(t.channels)){diff[name]={channels:{before:s.channels,after:t&&t.channels}};continue}
  const chans=new Set(),samples=new Set();let max=0;
  for(let k=0;k<s.data.length;k++){
   const d=Math.abs(s.data[k]-t.data[k]);
   if(d>eps){chans.add(s.channels[Math.floor((k%s.width)/s.stride)]);samples.add(Math.floor(k/s.width));max=Math.max(max,d)}
  }
  if(samples.size){const l=[...samples].sort((p,q)=>p-q);diff[name]={channels:[...chans],samples:l,frames:l.map(i=>i+((x.source&&x.source.frameStart)??1)),maxAbs:max}}
 }
 if(Object.keys(diff).length)report.changed[id]=diff;else report.unchanged.push(id);
}
if(args.includes('--json'))console.log(JSON.stringify(report,null,1));
else{
 console.log('eps',eps,'| unchanged:',report.unchanged.join(', ')||'-','| only in before:',report.onlyBefore.join(', ')||'-','| only in after:',report.onlyAfter.join(', ')||'-');
 for(const [id,d] of Object.entries(report.changed))for(const [name,v] of Object.entries(d)){
  console.log('CHANGED',id,name,JSON.stringify(v.channels||v),v.samples?'samples '+v.samples.join(',')+' max '+v.maxAbs.toExponential(3):'');
 }
}
process.exit(0);
