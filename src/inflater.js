// Embedded Blender mesh. Decode locally without requiring streaming browser APIs.
function meshBytes(src){
 const lut=new Uint8Array(128),abc='ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
 for(let k=0;k<64;k++)lut[abc.charCodeAt(k)]=k;
 const size=(src.length*3>>2)-(src.endsWith('==')?2:src.endsWith('=')?1:0);
 const data=new Uint8Array(size+4);
 for(let k=0,i=0;k<src.length;k+=4){
  const v=(lut[src.charCodeAt(k)]<<18)|(lut[src.charCodeAt(k+1)]<<12)|(lut[src.charCodeAt(k+2)]<<6)|lut[src.charCodeAt(k+3)];
  data[i++]=v>>16;data[i++]=v>>8;data[i++]=v;
 }
 const n=new DataView(data.buffer).getUint32(size-4,true);
 if(data[0]!==31||data[1]!==139||data[2]!==8||data[3]!==0||n>4000000||n<1000)throw Error('Asset header');
 const raw=new Uint8Array(n);
 let pos=80,out=0;
 function look(len){
  const i=pos>>3;
  return ((data[i]|(data[i+1]<<8)|(data[i+2]<<16))>>>(pos&7))&((1<<len)-1);
 }
 function take(len){const a=look(len);pos+=len;return a}
 function table(lens){
  const count=new Uint16Array(16),start=new Uint16Array(16);
  let top=0;
  for(let i=0;i<lens.length;i++)if(lens[i]){count[lens[i]]++;top=Math.max(top,lens[i])}
  for(let i=1;i<=top;i++)start[i]=(start[i-1]+count[i-1])<<1;
  const entries=new Uint16Array(1<<top);
  for(let i=0;i<lens.length;i++){
   const bits=lens[i];if(!bits)continue;
   let code=start[bits]++,r=0;
   for(let j=0;j<bits;j++){r=(r<<1)|(code&1);code>>>=1}
   for(;r<entries.length;r+=1<<bits)entries[r]=(i<<4)|bits;
  }
  return {entries,top};
 }
 function sym(tree){
  const e=tree.entries[look(tree.top)];
  if(!e)throw Error('Invalid mesh block');
  pos+=e&15;return e>>4;
 }
 const order=[16,17,18,0,8,7,9,6,10,5,11,4,12,3,13,2,14,1,15];
 const base=[3,4,5,6,7,8,9,10,11,13,15,17,19,23,27,31,35,43,51,59,67,83,99,115,131,163,195,227,258];
 let done=0;
 do{
  done=take(1);
  const type=take(2);let literals,distances;
  if(type===0){
   pos=(pos+7)&~7;
   const len=take(16);take(16);
   raw.set(data.subarray(pos>>3,(pos>>3)+len),out);out+=len;pos+=len*8;continue;
  }
  if(type===1){
   const lengths=new Uint8Array(288).fill(8);lengths.fill(9,144,256);lengths.fill(7,256,280);
   literals=table(lengths);distances=table(new Uint8Array(32).fill(5));
  }else if(type===2){
   const a=take(5)+257,b=take(5)+1,c=take(4)+4,cl=new Uint8Array(19);
   for(let i=0;i<c;i++)cl[order[i]]=take(3);
   const tags=table(cl),lengths=new Uint8Array(a+b);
   for(let i=0;i<lengths.length;){
    const op=sym(tags);
    if(op<16){lengths[i++]=op;continue}
    const value=op===16?lengths[i-1]:0;
    let reps=op===18?11+take(7):3+take(op===17?3:2);
    while(reps-->0)lengths[i++]=value;
   }
   literals=table(lengths.subarray(0,a));distances=table(lengths.subarray(a));
  }else throw Error('Invalid mesh data');
  for(;;){
   const token=sym(literals);
   if(token<256){raw[out++]=token;continue}
   if(token===256)break;
   const i=token-257,run=base[i]+(i<8||i===28?0:take((i>>2)-1));
   const d=sym(distances),k=(d>>1)-1,back=d<4?d+1:1+((2+(d&1))<<k)+take(k);
   if(back>out||out+run>n)throw Error('Invalid asset length');
   for(let j=0;j<run;j++){raw[out]=raw[out-back];out++}
  }
 }while(!done);
 if(out!==n)throw Error('Incomplete asset');
 return raw.buffer;
}
