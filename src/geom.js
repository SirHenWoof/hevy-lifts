const plus=(a,b)=>[a[0]+b[0],a[1]+b[1],a[2]+b[2]],mul=(a,s)=>[a[0]*s,a[1]*s,a[2]*s],minus=(a,b)=>plus(a,mul(b,-1));
const dot3=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2],unit=a=>mul(a,1/(Math.hypot(...a)||1)),cross3=([x,y,z],[p,q,r])=>[y*r-z*q,z*p-x*r,x*q-y*p];
const mix3=(a,b,t)=>plus(mul(a,1-t),mul(b,t)),rad=x=>x*Math.PI/180;
const {sin,cos,sqrt}=Math;
function geometry(vStart){
 const vertex=[],index=[];
 function mesh(p,f,col,b=7,group=0,weight=1,uv=[]){
  const normals=p.map(()=>[0,0,0]),base=vertex.length/16+vStart;
  for(const face of f){
   const a=face[0];
   for(let k=2;k<face.length;k++){
    let x=face[k-1],y=face[k];index.push(base+a,base+x,base+y);
    let n=cross3(minus(p[x],p[a]),minus(p[y],p[a]));
    for(let j of [a,x,y])normals[j]=plus(normals[j],n)
   }
  }
  const color=[(col>>16&255)/255,(col>>8&255)/255,(col&255)/255];
  p.forEach((pos,i)=>vertex.push(...pos,...unit(normals[i]),0,0,0,...color,b,group,weight,uv[i]||0));
 }
 function revolve(start,end,rows,color,bone,n){
  const z=unit(minus(end,start)),x=unit(cross3(Math.abs(z[0])>.7?[0,1,0]:[1,0,0],z)),y=cross3(z,x);
  let vs=[],fs=[];
  rows.forEach(([t,r],i)=>{
   const center=mix3(start,end,t);
   for(let j=0;j<n;j++){
    let a=j*2*Math.PI/n;
    vs.push(plus(center,plus(mul(x,r*cos(a)),mul(y,r*sin(a)))));
    if(i){const a=(i-1)*n+j,b=(i-1)*n+(j+1)%n;fs.push([a,b,b+n,a+n])}
   }
  });
  const ring=Array.from({length:n},(_,j)=>j);fs.push(ring.slice().reverse(),ring.map(i=>vs.length-n+i));
  mesh(vs,fs,color,bone)
 }
 function box(center,size,col,b=7,rx=0,bevel=.007){
  const h=size.map(t=>t/2),be=Math.min(bevel,...h.map(v=>v*.8)),ang=rad(rx),p=[],f=[];
  for(let i=0;i<3;i++)for(let a of [-1,1]){
   let u=(i+1)%3,v=(i+2)%3;
   const vals=j=>[-h[j],-h[j]+be,h[j]-be,h[j]];
   let coords=vals(u),other=vals(v);
   const start=p.length;
   for(let l=0;l<4;l++)for(let k=0;k<4;k++){
    let pt=[0,0,0];pt[i]=h[i]*a;pt[u]=coords[k];pt[v]=other[l];
    let inner=pt.map((x,i)=>Math.sign(x)*Math.min(h[i]-be,Math.abs(x)));
    let [x,y,z]=plus(inner,mul(unit(minus(pt,inner)),be));
    p.push(plus(center,[x,y*cos(ang)-z*sin(ang),y*sin(ang)+z*cos(ang)]));
    if(k&&l){let q=start+l*4+k;let face=[q-5,q-4,q,q-1];f.push(a>0?face:face.reverse())}
   }
  }
  mesh(p,f,col,b)
 }
 const rod=(a,b,r,c,k=7,n=14)=>revolve(a,b,[[0,r*.9],[.012,r],[.988,r],[1,r*.9]],c,k,n);
 const ball=(c,r,col,k=7)=>revolve(plus(c,[0,0,-r]),plus(c,[0,0,r]),Array.from({length:11},(_,i)=>{let a=.02+i*.31;return [(1-cos(a))*.5,r*sin(a)]}),col,k,14);
 return {mesh,box,rod,ball,vertex,index};
}
function assemble(asset,e){
 const V=asset.V.slice(),parts=asset.parts;
 const ids=new Uint32Array(asset.I.length);let count=0;
 const g=geometry(V.length/16);
 const bench=e===4,db=e>0&&e<5;
 for(const part of parts){
  const {name:n,start,count:len,idx,group,weight,offset,len:size}=part;
  const kit=n.startsWith('Bench'),bell=n.startsWith('Dumbbell');
  if((kit&&!bench)||(bell&&!db))continue;
  ids.set(asset.I.subarray(offset,offset+size),count);count+=size;
  let id=0,w=1;
  const biceps=idx&&n.startsWith('Biceps'),fore=idx===2||idx===5;
  if(e===2||e===4){id=group;w=weight}
  if(e===0){
   if(group===1)id=1;
   if(group===2){id=2;w=weight}
   if(biceps)id=3;
  }
  if(e===1){
   if(group===2){id=1;w=n.startsWith('Posterior')?.37:1}
   if(group===3)id=2;
   if(group===1)id=3
  }
  if(e===3){
   if(biceps)id=1;
   if(n.startsWith('Brachialis.'))id=2;
   if(fore){id=3;w=n.startsWith('Brachioradialis')?1:.62}
  }
  if(e===5){
   if(group===3)id=1;
   if(fore)id=2;
   if(/^(Rectus abdominis|External oblique)/.test(n))id=3;
  }
  if(e===6){
   if(n.startsWith('Latissimus'))id=1;
   if(n.startsWith('Trapezius'))id=2;
   if(biceps)id=3;
  }
  for(let v=start*16,end=v+16*len;v<end;v+=16){
   if(group){V[v+9]=.70;V[v+10]=.73;V[v+11]=.765}
   V[v+13]=id;V[v+14]=w;
   if(e===3&&group===1)for(let k=0;k<3;k++){
    V[v+k]+=.22*V[v+6+k];V[v+6+k]=0;
   }
   if(e===3&&biceps){
    const belly=Math.sin(Math.PI*Math.min(1,Math.max(0,(V[v+1]-.048)/.23)))**2;
    V[v+6]=.0028*belly*V[v+3];
    V[v+8]=.013*belly*Math.max(0,V[v+5]);
   }
   // Incline (e===2): this weight w also carries the upper/lower chest field s=(w-.52)/.48, which
   // gpu.js and cpu.js read to blend the two chest channels. Keep the .52 floor in step with them.
   if(group===1&&(e===1||e===2))V[v+14]=Math.max(e===1?.12:.52,Math.min(1,1-5*(V[v+1]+.25)));
   if(kit)V[v+12]=7;
  }
 }
 setLegs(V,parts,e);
 if(e!==2&&e!==4)backSurface(g,e===6);
 equipment(e,g);
 if(e===5||e===6){
  const rope=e===5;
  g.rod([0,0,0],[0,0,1],.005,0xa8c1d5,9);
  g.ball([0,0,0],.025,0x8499ad,12);
  for(let j=0;j<2;j++){
   const s=j?-1:1,b=10+j;
   g.rod([0,0,0],[0,0,1],rope?.016:.012,rope?0x45566b:0x94acbd,b);
   if(rope){
    for(let t=.015;t<.984;t+=.038)g.rod([0,0,t],[0,0,t+.009],.0165,0x27394b,b,10);
    const hand=3+j*3;
    g.rod([s*.005,0,0],[s*.069,0,0],.017,0x405062,hand);
    g.rod([s*.054,0,0],[s*.084,0,0],.034,0x182b40,hand,18);
    g.rod([s*.07,0,0],[s*.076,0,0],.035,0x1a91fe,hand);
   }else{
    const hand=3+j*3;
    g.rod([-.10,0,0],[.10,0,0],.017,0x8ea4b5,hand);
    g.rod([-.066,0,0],[.066,0,0],.019,0x1c3043,hand);
    for(let l of [-1,1])g.rod([l*.10,0,0],[0,0,.078],.011,0x92a8ba,hand)
   }
  }
 }
 let v=new Float32Array(V.length+g.vertex.length),ii=new Uint32Array(count+g.index.length);
 v.set(V);v.set(g.vertex,V.length);ii.set(ids.subarray(0,count));ii.set(g.index,count);
 return {V:v,I:ii}
}
