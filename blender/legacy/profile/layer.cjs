const sharp =require('sharp'),fs=require('fs'),frames=require('./frames.json');
sharp.concurrency(2);
fs.mkdirSync('out',{recursive:true});
function overlay(level){
 const w=240,x=488;
 let labels=['Chest','Front delts','Triceps'];
 let panel='<g font-family="DM Sans,Inter,sans-serif">';
 panel+='<text x="'+x+'" y="58" font-size="17" fill="#95ABC2" letter-spacing="1.85" font-weight="700">SIMULATED ACTIVATION</text>'
 for(let i=0;i<3;i++){
  const v=level[i],y=101+i*61;
  const rgb=[7+77*v*v,91+115*v,194+61*v].map(Math.round).join(",");
  const c='rgb('+rgb+')';
  panel+='<text x="'+x+'" y="'+y+'" font-size="25" font-weight="700" fill="#F2F7FF">'+labels[i]+'</text>';
  panel+='<rect x="'+x+'" y="'+(y+12)+'" width="'+w+'" height="9" rx="4.5" fill="#192E46"/>';
  panel+='<rect x="'+x+'" y="'+(y+12)+'" width="'+(w*v).toFixed(2)+'" height="9" rx="4.5" fill="'+c+'"/>';
 }
 return Buffer.from('<svg width="800" height="600" viewBox="0 0 800 600" xmlns="http://www.w3.org/2000/svg">'+panel+'</g></svg>');
}
async function make(f){
 const id='f'+('00'+f.i).slice(-3)+'.png';
 const raw={width:800,height:600,channels:3};
 const frame=await sharp('clean/'+id).removeAlpha().raw().toBuffer();
 const src=Buffer.alloc(frame.length);
 const clamp=v=>Math.min(1,Math.max(0,v));
 for (let y=0,i=0;y<600;y++)for(let x=0;x<800;x++,i+=3){
  const r=frame[i],g=frame[i+1],b=frame[i+2];
  const a=Math.pow(clamp((56-g)/56),2);
  frame[i]+=Math.round(a*1);frame[i+1]+=Math.round(a*4);frame[i+2]+=Math.round(a*18);
  if(x>148&&x<425&&y>174&&y<383){
   const bright=clamp((b-r-24)*.019)*clamp((b-90)/145)*clamp((g-40)/150);
   src[i]=Math.round(3*bright);src[i+1]=Math.round(105*bright);src[i+2]=Math.round(212*bright);
  }
 }
 const outer=await sharp(src,{raw}).blur(15).raw().toBuffer();
 const inner=await sharp(src,{raw}).blur(5).raw().toBuffer();
 for (let i=0;i<frame.length;i++){
  let c=frame[i];
  frame[i]=Math.round(c+(1-c/255)*(.49*outer[i]+.22*inner[i]));
 }
 await sharp(frame,{raw}).composite([{input:overlay(f.activation)}]).png({compressionLevel:2}).toFile('out/'+id);
}
(async()=>{let sel=process.argv.slice(2).map(Number);for(const f of frames)if(!sel.length||sel.includes(f.i))await make(f)})().catch(err=>{console.error(err);process.exit(1)});
