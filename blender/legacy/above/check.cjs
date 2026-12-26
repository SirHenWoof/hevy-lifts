// Read-only QA for the finished overhead GIF. Optional args: path, chest center Y (pixels).
const {execFileSync: run} = require('node:child_process');
const assert = require('node:assert/strict');
const frames = require('../profile/frames.json');
const file = process.argv[2] || '../build/DumbbellPress-Activation-Overhead.gif';
const {width: w, height: h, nb_frames: n, duration} = JSON.parse(run('ffprobe',['-v','error','-show_streams','-of','json',file])).streams[0];
assert.equal(+n,frames.length); assert(Math.abs(+duration - 3) < .01);
const y0 = Math.round(Number(process.argv[3]) || w * .3325), dy = Math.round(w * .0325);
const dx = Math.round(w * .075), gap = Math.round(w * .017);
assert(y0-dy > 0 && y0+dy < h);
const rgb = run('ffmpeg', ['-v','error','-threads','2','-i',file,'-vf',
  'format=rgb24,crop='+[2*dx,2*dy,Math.round(w/2)-dx,y0-dy].join(':'),'-fps_mode','passthrough','-pix_fmt','rgb24','-f','rawvideo','-'],
  {maxBuffer: n*dx*dy*12 + 1024});
assert.equal(rgb.length, n*dx*dy*12);
const mean = a => a.reduce((s,x)=>s+x,0)/a.length;
const center = a => {const m=mean(a);return a.map(x=>x-m)};
const dot = (a,b)=>a.reduce((s,x,i)=>s+x*b[i],0);
const corr=(a,b)=>dot(a,b)/Math.sqrt(dot(a,a)*dot(b,b));
const curve = frames.map(f=>f.activation[0]);
const traces=[-1,1].map(side=>frames.map(({i})=>{
  let sum=0, blue=0, count=0;
  for(let y=0;y<2*dy;y++) for(let x=gap;x<dx;x++) {
    const pos=((i*2*dy+y)*2*dx+(side===1 ? dx+x : dx-1-x))*3;
    const r=rgb[pos],g=rgb[pos+1],b=rgb[pos+2];
    sum+=.2126*r+.7152*g+.0722*b;
    blue+= +(b-r>30 && b-g>8 && g>r);
    count++;
  }
  return {luma:sum/count,blue:blue/count};
}));
console.log(w+'x'+h, n+' frames, duration '+duration,'chest ROI, y', y0-dy, y0+dy);
for(const [j,trace] of traces.entries()){
  const t=trace.map(v=>v.luma);
  const r=corr(center(curve),center(t));
  const descent=mean(t.slice(13,22)), press=mean(t.slice(38,47));
  const coverage=mean(trace.slice(38,47).map(v=>v.blue));
  const brightest=t.indexOf(Math.max(...t));
  console.log(['Left','Right'][j], 'luma (initial, descent, bottom, press, final)',[t[0],descent,t[33],press,t.at(-1)].map(Math.round),
    'peak frame',brightest,'curve correlation',r.toFixed(3),'blue coverage on press',coverage.toFixed(3));
  assert(coverage>.65 && press>descent+25 && r>.85 && brightest>=35 && brightest<52 && Math.abs(t[0]-t.at(-1))<1);
}
console.log('Bilateral correlation',corr(...traces.map(t=>center(t.map(v=>v.luma)))).toFixed(3));
