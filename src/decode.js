function unpack(payload){
 const raw=new DataView(meshBytes(payload));
 let p=0;
 const u8=()=>raw.getUint8(p++),i8=()=>raw.getInt8(p++),i16=()=>{p+=2;return raw.getInt16(p-2,true)};
 const size=raw.getUint32(0,true); p=4+size;
 let header='';for(let h=4;h<p;h++)header+=String.fromCharCode(raw.getUint8(h));
 const [nv,nt,colors,pieces,meta]=JSON.parse(header);
 // Legacy assets embed 91 bench poses of 76 floats. An optional fifth header entry
 // {frames, stride} lets hevy-clips/1 era assets shrink or drop this block (frames 0).
 const frames=meta&&Number.isInteger(meta.frames)?meta.frames:91,stride=meta&&Number.isInteger(meta.stride)?meta.stride:76;
 const poses=new Float32Array(frames*stride);
 for(let i=0;i<poses.length;i++,p+=4)poses[i]=raw.getFloat32(p,true);
 const V=new Float32Array(nv*16),I=new Uint32Array(nt*3);
 let v=0,t=0; const parts=[];
 for(const [n,indexCount,idx,group,weight] of pieces){
  parts.push({start:v,count:n,idx,group,weight,offset:t,len:indexCount,name:names[parts.length]});
  for(let j=0;j<3;j++){
   let a=0;for(let i=0;i<n;i++)V[(i+v)*16+j]=(a+=i16())/14000;
  }
  if(group===1)for(let j=6;j<9;j++)for(let i=0;i<n;i++)V[(i+v)*16+j]=i16()/24000;
  for(let j=3;j<6;j++)for(let i=0;i<n;i++)V[(i+v)*16+j]=i8()/127;
  for(let i=0;i<n;i++){
   const c=colors[u8()],q=(v+i)*16;
   V[q+9]=c[0]/255;V[q+10]=c[1]/255;V[q+11]=c[2]/255;V[q+12]=idx;V[q+13]=group;V[q+14]=weight;
  }
  for(let i=0;i<n;i++)V[(v+i)*16+15]=i16()/2048;
  let local=0;for(let j=0;j<indexCount;j++)I[t++]=v+(local+=i16());
  v+=n;
 }
 if(p!==raw.byteLength||v!==nv||t!==nt*3)throw Error('Incomplete model');
 return {V,I,poses,parts};
}
// useRig(poses) samples the legacy 91x76 bench block. useRig(clip) accepts a clip from
// createClips() (src/clips.js) and returns the same {bones, act, morph} shape.
function useRig(poses){
 if(poses&&typeof poses.sample==='function'){
  const clip=poses;
  return t=>{const s=clip.sample(t);return {bones:s.bones,act:s.act,morph:s.morph}};
 }
 const bones=new Float32Array(7*16),act=new Float32Array(3),last=Math.max(0,poses.length/76-2);
 bones[0]=bones[5]=bones[10]=bones[15]=1;
 return t=>{
  const f=t*30,i=Math.min(Math.floor(f),last),a=i*76,b=(i+1)*76,w=f-i,read=k=>poses[a+k]*(1-w)+poses[b+k]*w;
  let cursor=4;
  for(let h=16;h<bones.length;h+=16){
   for(let c=h;c<h+16;c+=4)for(let j=0;j<3;j++)bones[c+j]=read(cursor++);
   bones[h+15]=1;
  }
  for(let h=0;h<3;h++)act[h]=read(1+h);
  return {bones,act,morph:read(0)};
 };
}
function viewMatrix(yaw,elev,pivot,width,aspect){
 const a=yaw*Math.PI/180,b=elev*Math.PI/180;
 const r=[-Math.sin(a),Math.cos(a),0],u=[-Math.cos(a)*Math.sin(b),-Math.sin(a)*Math.sin(b),Math.cos(b)];
 const n=[Math.cos(a)*Math.cos(b),Math.sin(a)*Math.cos(b),Math.sin(b)];
 const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
 const M=new Float32Array(16);
 const k=2/width;
 for(let i=0;i<3;i++){M[4*i]=k*r[i];M[4*i+1]=k*aspect*u[i];M[4*i+2]=-n[i]/3}
 M[12]=-k*dot(r,pivot);M[13]=-k*aspect*dot(u,pivot);M[14]=dot(n,pivot)/3;M[15]=1;
 return M;
}
