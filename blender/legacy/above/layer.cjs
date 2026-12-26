const sharp=require('sharp'),fs=require('fs'),frames=require('./frames.json');
sharp.concurrency(2);
fs.mkdirSync('out',{recursive:true});
const W=800,H=650,body=502;
function meters(level){
 let panel='<g font-family="DM Sans,Inter,sans-serif">';
 panel+='<path d="M48 530H254 M546 530H752" stroke="#1C324D" stroke-width="1.5"/><text x="400" text-anchor="middle" y="536" font-size="18" fill="#95ABC2" letter-spacing="1.85" font-weight="700">SIMULATED ACTIVATION</text>';
 const labels=['Chest','Front delts','Triceps'];
 for(let i=0;i<3;i++){
  const x=48+248*i,y=580,w=208,v=level[i];
  const rgb=[7+77*v*v,91+115*v,194+61*v].map(Math.round).join(",");
  panel+='<text x="'+x+'" y="'+y+'" font-size="26" font-weight="700" fill="#F2F7FF">'+labels[i]+'</text>';
  panel+='<rect x="'+x+'" y="'+(y+15)+'" width="'+w+'" height="10" rx="5" fill="#192E46"/>';
  panel+='<rect x="'+x+'" y="'+(y+15)+'" width="'+(w*v).toFixed(2)+'" height="10" rx="5" fill="rgb('+rgb+')"/>';
 }
 return Buffer.from('<svg width="800" height="650" xmlns="http://www.w3.org/2000/svg">'+panel+'</g></svg>');
}
const demo=process.argv.includes('demo');
const clip=v=>Math.max(0,Math.min(1,v));
const smooth=x=>{const a=clip(x);return a*a*(3-2*a)};
async function make(f){
 const id='f'+('00'+f.i).slice(-3)+'.png';
 let path='clean/'+id;
 if(demo)path='demo/n00'+[0,16,33,42,50].indexOf(f.i)+'.png';
 const raw={width:W,height:body,channels:3};
 const frame=await sharp(path).removeAlpha().raw().toBuffer();
 if(frame.length!==W*body*3)throw Error('render size');
 const src=Buffer.alloc(frame.length);
 const crisp=await sharp('frames/'+(f.i===59?'f000.png':id)).removeAlpha().resize(W,body,{fit:'fill'}).blur(0.57).raw().toBuffer();
 const local=await sharp(crisp,{raw}).blur(3.2).raw().toBuffer();
 for (let y=0,i=0;y<body;y++)for(let x=0;x<W;x++,i+=3){
  const r=frame[i],g=frame[i+1],b=frame[i+2];
  const a=clip((56-g)/56)**2;
  frame[i]+=Math.round(a);frame[i+1]+=Math.round(a*4);frame[i+2]+=Math.round(a*18);
  if(x>100&&x<700&&y>152&&y<396){
   const blue=smooth((b-r-25)/42)*smooth((b-g-4)/23);
   const bright=blue*clip((g-44)/151)*clip((b-86)/160);
   frame[i]=Math.round(frame[i]*(1-.41*blue));frame[i+1]=Math.round(frame[i+1]*(1-.077*blue));
   const detail=blue*smooth((g-68)/94)*smooth((b-100)/114);
   let contrast=(crisp[i+1]-local[i+1])*.8+(crisp[i]-local[i])*.34;
   let shift=Math.max(-21,Math.min(14,contrast))*detail*.63;
   frame[i]=Math.round(Math.max(0,Math.min(255,frame[i]+shift*1.18)));
   frame[i+1]=Math.round(Math.max(0,Math.min(255,frame[i+1]+shift*1.53)));
   frame[i+2]=Math.round(Math.max(0,Math.min(255,frame[i+2]+shift*.90)));
   src[i]=Math.round(3*bright);src[i+1]=Math.round(92*bright);src[i+2]=Math.round(211*bright);
  }
 }
 const outer=await sharp(src,{raw}).blur(16).raw().toBuffer();
 const inner=await sharp(src,{raw}).blur(5).raw().toBuffer();
 const bg=[frame[0],frame[1],frame[2]];
 for(let y=0,i=0;y<body;y++){
  const fade=smooth((y-433)/69);
  for(let x=0;x<W;x++){
   let k=fade*smooth((128-Math.abs(x-W/2))/31);
   for(let j=0;j<3;j++,i++){
    let c=frame[i];
    c=c+(1-c/255)*(.54*outer[i]+.16*inner[i]);
    frame[i]=Math.round(c+(bg[j]-c)*k);
   }
  }
 }
 const buffer=Buffer.alloc(W*H*3,Buffer.from(bg));
 frame.copy(buffer);
 await sharp(buffer,{raw:{width:W,height:H,channels:3}}).composite([{input:meters(f.activation)}]).png({compressionLevel:2}).toFile((demo?'demo/output':'out/')+id);
}
(async()=>{
 for(const f of frames){
  if(demo&&![0,16,33,42,50].includes(f.i))continue;
  if(!demo){
   const file='clean/f'+('00'+f.i).slice(-3)+'.png';
   if(!fs.existsSync(file)||fs.readFileSync(file).subarray(-8,-4).toString()!=='IEND')throw Error('Missing or incomplete frame: '+file);
  }
  await make(f);
 }
})().catch(e=>{console.error(e);process.exit(1)})
