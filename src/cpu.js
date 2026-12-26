// Software renderer and touch picking.
// Same entry points and frame resolution as useGPU (src/gpu.js), so both renderers
// return the same group and channel ids for the same clip sample:
//  draw(bones,cam,act,focus,morph)   legacy frame, unchanged output; bones may
//    instead be a clip sample, with act = channel ids (strings) or fallback act
//  draw.frame(sample,cam,focus,{channels,fallback})  sample from
//    clips.get(id).sample(t) = {bones:palette,act,morph,grips:{L,R}:[x,y,z,contact],
//    equipment:{name:mat4},channels:{id:value},phase}; procedural fallback if invalid
//  draw.clip(clip,t,cam,focus,ids), draw.resolve(sample,hint,morph)
//  draw.pick(x,y[,r]) -> group or 0; draw.pickChannel(x,y) -> {group,channel}
// Palette: 0 root, 1-3 Upper arm/Forearm/Hand.L, 4-6 the same .R, 7 static kit,
// 8 weight-stack, 9 cable, 10 cable.L, 11 cable.R, 12 cable-junction.
const CPU_MAX_BONES=32,CPU_MAX_CHANNELS=8,CPU_BASE_BONES=14;
// Equipment names that may drive palette slots, as in gpu.js and clips.js. Slot 7
// (static kit, world space) and hand-held props (3/6) are never overwritten.
const CPU_EQUIPMENT_SLOT={'weight-stack':8,'cable':9,'cable.L':10,'cable.R':11,'cable-junction':12};
const CPU_ALIASES={'chest':'pectoralis-major','upper-chest':'pectoralis-major','delts':'deltoid','front-delts':'deltoid','triceps':'triceps-brachii','biceps':'biceps-brachii','forearms':'forearm','lats':'latissimus-dorsi','upper-back':'trapezius'};
const cpuSlug=s=>String(s).toLowerCase().replace(/[^a-z0-9.]+/g,'-').replace(/^-|-$/g,'');
function cpuFinite(a,o=0,n=a.length){for(let i=o;i<o+n;i++)if(!Number.isFinite(a[i]))return false;return true}
function cpuMatrices(src){
 // Flat ArrayLike of n*16 numbers, or an array of 16-element matrices.
 if(!src||typeof src!=='object')return null;
 if(ArrayBuffer.isView(src)||typeof src[0]==='number')return src.length%16===0?src:null;
 if(Array.isArray(src)&&src.length&&src.every(m=>m&&m.length===16)){
  const out=new Float32Array(src.length*16);src.forEach((m,i)=>out.set(m,i*16));return out;
 }
 return null;
}
// Channel ids for mesh groups 1..3 of a clip (same rule as gpuGroupChannels).
function cpuGroupChannels(clip,parts){
 if(!clip)return [];
 if(Array.isArray(clip.groupChannels))return clip.groupChannels.slice();
 const ids=Array.isArray(clip.channels)?clip.channels:[],keys=ids.map(cpuSlug),out=[];
 for(let i=0;i<3;i++){
  let j=-1;
  if(parts&&parts[i]!==undefined){const s=cpuSlug(parts[i]);j=keys.indexOf(s);if(j<0&&CPU_ALIASES[s])j=keys.indexOf(CPU_ALIASES[s])}
  if(j<0&&i<ids.length)j=i;
  out.push(j<0?null:ids[j]);
 }
 return out;
}
// Split chest (contract 1.2, incline press): act = [upper, deltoid, triceps, lower]. geom.js stores
// w = .52+.48*s per chest vertex, s = 1 upper to 0 lower, so
//   lower+(upper-lower)*s = upper*w + (lower-.52*upper)/.48*(1-w).
// The first term is the single-channel image; this returns the factor of (1-w). It is exactly 0
// when there is no lower channel, i.e. lower defaults to .52*upper (procedural and older clips).
const CPU_CHEST_LOWER='pectoralis-major-sternal';
const cpuSplit=ids=>!!ids&&ids[3]===CPU_CHEST_LOWER;
function cpuChestLow(act,count,ids){
 if(count!==4||(ids&&ids[3]!=null&&!cpuSplit(ids)))return 0;
 const low=(act[3]-.52*act[0])/.48;
 return Number.isFinite(low)?low:0;
}
// Channel id of a picked group. Both chest channels share group 1, reported as the whole muscle.
const cpuGroupId=(ids,g)=>!g?null:g===1&&cpuSplit(ids)?'pectoralis-major':ids[g-1]??null;
function cpuFocus(focus,channels){
 if(typeof focus==='number')return focus|0;
 if(typeof focus==='string'&&cpuSplit(channels)&&(focus==='pectoralis-major'||focus===channels[3]))return 1;
 if(typeof focus==='string'&&channels){const i=channels.indexOf(focus);return i<0?0:i+1}
 return 0;
}
// Port of gpuResolve. sample: clip sample or null; fallback: legacy
// {bones,act,morph,phase} or null; channels: ordered ids for groups 1..K.
// Allocation-free when `out` is reused.
function cpuResolve(sample,fallback,channels,out){
 out=out||{bones:new Float32Array(CPU_MAX_BONES*16),act:new Float32Array(CPU_MAX_CHANNELS),boneCount:0,channelCount:0,chestLow:0,morph:0,phase:'',channels:[],gripDrift:0,source:'none'};
 const B=out.bones,A=out.act;
 out.gripDrift=0;
 const named=Array.isArray(channels)&&channels.length?channels:null;
 const legacy=()=>{
  if(!fallback){out.source='none';return out}
  const fb=cpuMatrices(fallback.bones)||new Float32Array(0),n=Math.min(CPU_MAX_BONES,fb.length/16);
  B.fill(0);for(let i=0;i<n*16;i++)B[i]=fb[i];
  A.fill(0);const fa=fallback.act||[],k=Math.min(CPU_MAX_CHANNELS,fa.length);for(let i=0;i<k;i++)A[i]=fa[i];
  out.chestLow=cpuChestLow(A,k,named);
  out.boneCount=n;out.channelCount=Math.max(k,3);out.morph=+fallback.morph||0;out.phase=fallback.phase||'';
  out.channels=named||[];out.source='procedural';return out;
 };
 if(!sample)return legacy();
 const sb=cpuMatrices(sample.bones);
 if(!sb||!sb.length||!cpuFinite(sb))return legacy();
 // Identity base, then the clip palette (authoritative for the slots it carries).
 B.fill(0);for(let i=0;i<CPU_MAX_BONES;i++)B[i*16]=B[i*16+5]=B[i*16+10]=B[i*16+15]=1;
 let n=Math.min(CPU_MAX_BONES,sb.length/16);
 for(let i=0;i<n*16;i++)B[i]=sb[i];
 // Named equipment fills animated slots 8-12 only when the palette does not reach them.
 const eq=sample.equipment;
 if(eq&&typeof eq==='object'&&!ArrayBuffer.isView(eq)&&!Array.isArray(eq))for(const k of Object.keys(eq)){
  const s=CPU_EQUIPMENT_SLOT[k],m=eq[k];
  if(s===undefined||s<n||!m||m.length!==16||!cpuFinite(m))continue;
  for(let j=0;j<16;j++)B[s*16+j]=m[j];n=Math.max(n,s+1);
 }
 out.boneCount=Math.max(n,CPU_BASE_BONES);
 // Grips are hand contact positions; only report drift from hand bones (3 = L, 6 = R).
 const g=sample.grips;
 if(g&&typeof g==='object')for(const [side,slot] of [['L',3],['R',6]]){
  const p=g[side];if(!p||p.length<3||!cpuFinite(p,0,3))continue;
  if(p.length>=4&&!(p[3]>0))continue;
  const d=Math.hypot(p[0]-B[slot*16+12],p[1]-B[slot*16+13],p[2]-B[slot*16+14]);
  if(Number.isFinite(d))out.gripDrift=Math.max(out.gripDrift,d);
 }
 // Activation: ArrayLike in group order (clips.js act), else named {id:value} via channels.
 const act=sample.act,vals=act&&typeof act==='object'&&typeof act.length!=='number'?act:(sample.channels&&typeof sample.channels==='object'&&!Array.isArray(sample.channels)?sample.channels:null);
 const ids=named||(Array.isArray(sample.channels)?sample.channels:act&&typeof act==='object'&&typeof act.length!=='number'?Object.keys(act):[]);
 A.fill(0);let k=0;
 if(act&&typeof act.length==='number'){k=Math.min(CPU_MAX_CHANNELS,act.length);for(let i=0;i<k;i++)A[i]=act[i]}
 else if(vals&&ids.length){k=Math.min(CPU_MAX_CHANNELS,ids.length);for(let i=0;i<k;i++)A[i]=ids[i]==null?0:+vals[ids[i]]}
 else if(fallback&&fallback.act){const fa=fallback.act;k=Math.min(CPU_MAX_CHANNELS,fa.length);for(let i=0;i<k;i++)A[i]=fa[i]}
 for(let i=0;i<CPU_MAX_CHANNELS;i++)A[i]=Number.isFinite(A[i])?Math.max(0,Math.min(1,A[i])):0;
 out.chestLow=cpuChestLow(A,k,ids);
 out.channelCount=Math.min(CPU_MAX_CHANNELS,Math.max(k,ids.length,3));
 let m=sample.morph;if(m&&typeof m==='object')m=m.chest??Object.values(m)[0];
 out.morph=Number.isFinite(+m)&&m!==null&&m!==''?+m:(fallback?+fallback.morph||0:0);
 out.phase=sample.phase||(fallback&&fallback.phase)||'';
 out.channels=ids;out.source='clip';
 return out;
}
function useCPU(canvas,V,I){
 const ctx=canvas.getContext('2d',{alpha:false}),buf=document.createElement('canvas'),aux=buf.getContext('2d');
 let P=new Float32Array(V.length/2);
 let w,h,img,Z,M,channels=[],channelCount=3;
 // Preallocated frame buffers: no allocation per clip frame.
 const frameBuf=cpuResolve(null,null,null),scratch=cpuResolve(null,null,null);
 function render(B,C,act,focus,morph,chestLow){
  const scale=Math.min(1,560/Math.max(1,canvas.width,canvas.height));
  const W=Math.max(1,Math.round(canvas.width*scale)),H=Math.max(1,Math.round(canvas.height*scale));
  if(w!==W||h!==H){
   buf.width=w=W;buf.height=h=H;img=aux.createImageData(w,h);
   Z=new Float32Array(w*h);M=new Uint8Array(w*h);
  }
  const d=img.data;
  for(let k=0;k<d.length;k+=4){d[k]=3;d[k+1]=12;d[k+2]=27;d[k+3]=255}
  Z.fill(Infinity);M.fill(0);
  const iv=1/(Math.hypot(C[2],C[6],C[10])||1);
  for(let i=0,j=0;i<V.length;i+=16,j+=8){
   let u=V[i]+morph*V[i+6],v=V[i+1]+morph*V[i+7],t=V[i+2]+morph*V[i+8],b=V[i+12]*16;
   let x=B[b]*u+B[b+4]*v+B[b+8]*t+B[b+12],y=B[b+1]*u+B[b+5]*v+B[b+9]*t+B[b+13],z=B[b+2]*u+B[b+6]*v+B[b+10]*t+B[b+14];
   P[j]=(C[0]*x+C[4]*y+C[8]*z+C[12]+1)*w*.5-.5;
   P[j+1]=(1-C[1]*x-C[5]*y-C[9]*z-C[13])*h*.5-.5;
   P[j+2]=C[2]*x+C[6]*y+C[10]*z+C[14];
   u=V[i+3];v=V[i+4];t=V[i+5];
   x=B[b]*u+B[b+4]*v+B[b+8]*t;y=B[b+1]*u+B[b+5]*v+B[b+9]*t;z=B[b+2]*u+B[b+6]*v+B[b+10]*t;
   let front=Math.min(1,Math.abs((C[2]*x+C[6]*y+C[10]*z)*iv));
   let lit=.33+.40*front+.52*Math.max(0,.55*x-.35*y+.76*z);
   let rim=39*(1-front)**3+17*front**9;
   let m=P[j+6]=V[i+13];P[j+7]=V[i+15];
   if(m){
    let a=act[m-1]*V[i+14];if(m===1)a+=chestLow*(1-V[i+14]);
    let s=.35+.65*lit;
    P[j+3]=s*(4+98*a*a)+.41*rim;
    P[j+4]=s*(26+166*a)+.58*rim;
    P[j+5]=s*(66+218*a)+rim;
    const f=Math.min(1,V[i+14]/.54),mix=focus&&focus!==m?.07:f*f*(3-2*f);
    if(mix<1)for(let rgb=0;rgb<3;rgb++)P[j+3+rgb]=P[j+3+rgb]*mix+(1-mix)*(255*V[i+9+rgb]*lit+.75*rim);
   }else{
    P[j+3]=255*V[i+9]*lit+.65*rim;
    P[j+4]=255*V[i+10]*lit+.78*rim;
    P[j+5]=255*V[i+11]*lit+rim;
   }
  }
  for(let i=0;i<I.length;i+=3){
   const a=I[i]*8,b=I[i+1]*8,c=I[i+2]*8;
   let x=P[a],y=P[a+1],p=P[b],q=P[b+1],s=P[c],t=P[c+1];
   let l=Math.max(0,Math.ceil(Math.min(x,p,s))),r=Math.min(w-1,Math.floor(Math.max(x,p,s)));
   if(l>r)continue;
   let low=Math.max(0,Math.ceil(Math.min(y,q,t))),hi=Math.min(h-1,Math.floor(Math.max(y,q,t)));
   if(low>hi)continue;
   p-=x;q-=y;s-=x;t-=y;
   const det=p*t-q*s;if(Math.abs(det)<1e-7)continue;
   const du=t/det,dv=-q/det,m=P[a+6];
   for(let row=low;row<=hi;row++){
    let u=((l-x)*t-(row-y)*s)/det,v=((row-y)*p-(l-x)*q)/det,k=row*w+l;
    for(let col=l;col<=r;col++,k++,u+=du,v+=dv){
     const j=1-u-v;if(u<0||v<0||j<0)continue;
     const depth=P[a+2]*j+P[b+2]*u+P[c+2]*v;
     if(depth>=Z[k])continue;
     Z[k]=depth;M[k]=m;
     const f=m?1+.053*Math.sin(167*(P[a+7]*j+P[b+7]*u+P[c+7]*v)):1;
     for(let h=0;h<3;h++)d[k*4+h]=f*(j*P[a+3+h]+u*P[b+3+h]+v*P[c+3+h]);
    }
   }
  }
  if(scale===1)ctx.putImageData(img,0,0);
  else{aux.putImageData(img,0,0);ctx.drawImage(buf,0,0,canvas.width,canvas.height)}
 }
 // Legacy entry point, unchanged for typed-array bones. A clip sample is also
 // accepted in place of bones; act is then channel ids (strings) or fallback act.
 // A 4-value act is a split-chest frame: act[3] is the lower chest (see cpuChestLow).
 function draw(bones,cam,act,focus,morph){
  if(bones&&!ArrayBuffer.isView(bones)&&!Array.isArray(bones)){
   const hint=act&&typeof act[0]==='string'?act:null,numeric=act&&typeof act[0]==='number'?act:null;
   const f=cpuResolve(bones,numeric?{bones:bones.bones,act:numeric,morph}:null,hint||draw.channels,frameBuf);
   if(f.source==='none')throw Error('Invalid clip sample');
   return commit(f,cam,focus);
  }
  channels=Array.isArray(draw.channels)?draw.channels:[];
  channelCount=Math.max(3,Math.min(CPU_MAX_CHANNELS,act.length));
  render(bones,cam,act,cpuFocus(focus,channels),morph,cpuChestLow(act,act.length,channels));
 }
 function commit(f,cam,focus){
  channels=f.channels||[];channelCount=Math.min(CPU_MAX_CHANNELS,f.channelCount);
  render(f.bones,cam,f.act,cpuFocus(focus,channels),f.morph,f.chestLow);
  return f;
 }
 draw.frame=(sample,cam,focus,opts={})=>{
  const f=cpuResolve(sample,opts.fallback||null,opts.channels||draw.channels,frameBuf);
  if(f.source==='none')throw Error('No clip sample or fallback frame');
  return commit(f,cam,focus);
 };
 draw.clip=(clip,t,cam,focus,ids)=>{
  const s=clip&&typeof clip.sample==='function'?clip.sample(t):null;
  if(!s||!s.bones)return null;
  return draw.frame(s,cam,focus,{channels:ids||draw.channels||null});
 };
 // Same rule as the GPU id pass: the mesh group under the pixel, 0 if beyond
 // the active channel count. Optional r (fraction of width, capped at 32 px)
 // snaps a missed fingertip tap to the nearest muscle pixel; GPU has no equivalent.
 const group=k=>{const id=M[k];return id<=channelCount?id:0};
 draw.pick=(x,y,r=0)=>{
  if(!M||!(x>=0&&y>=0&&x<1&&y<1))return 0;
  const cx=Math.floor(x*w),cy=Math.floor(y*h),id=group(cy*w+cx);
  if(id||!(r>0))return id;
  const n=Math.min(32,Math.ceil(r*w));let best=0,dist=Infinity;
  for(let dy=-n;dy<=n;dy++){
   const yy=cy+dy;if(yy<0||yy>=h)continue;
   for(let dx=-n;dx<=n;dx++){
    const xx=cx+dx,q=dx*dx+dy*dy;
    if(xx<0||xx>=w||q>n*n||q>=dist)continue;
    const v=group(yy*w+xx);if(v){best=v;dist=q}
   }
  }
  return best;
 };
 draw.pickChannel=(x,y,r)=>{const g=draw.pick(x,y,r);return {group:g,channel:cpuGroupId(channels,g)}};
 draw.limits={maxBones:CPU_MAX_BONES,maxChannels:CPU_MAX_CHANNELS,maxRaster:560};
 draw.replace=(data,faces)=>{V=data;I=faces;if(P.length<V.length/2)P=new Float32Array(V.length/2)};
 draw.resolve=(s,hint,morph)=>cpuResolve(s||null,hint&&typeof hint[0]==='number'?{bones:s&&s.bones,act:hint,morph}:null,hint&&typeof hint[0]==='string'?hint:draw.channels,scratch);
 draw.channels=null;
 return draw;
}
