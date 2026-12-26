function setLegs(V,parts,e){
 const sub=(a,b)=>a.map((v,i)=>v-b[i]),dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2],
 norm=a=>{const n=Math.hypot(...a)||1;return a.map(x=>x/n)},
 cross=([a,b,c],[x,y,z])=>[b*z-c*y,c*x-a*z,a*y-b*x],
 frame=(a,b,z)=>{const v=norm(sub(b,a)),u=norm(cross(v,z));return [u,v,cross(u,v)]},
 rotX=([x,y,z],a)=>[x,y*Math.cos(a)-z*Math.sin(a),z*Math.cos(a)+y*Math.sin(a)],
 rotZ=([x,y,z],a)=>[x*Math.cos(a)-y*Math.sin(a),x*Math.sin(a)+y*Math.cos(a),z],
 bend=(a,b,A,B,z,Z)=>{
  const f=frame(a,b,z),h=frame(A,B,Z),k=Math.hypot(...sub(B,A))/Math.hypot(...sub(b,a));
  return (p,n=false)=>{
   const q=n?p:sub(p,a),[x,y,t]=f.map(v=>dot(v,q));
   return A.map((s,i)=>(n?0:s)+h[0][i]*x+h[1][i]*y*(n?1/k:k)+h[2][i]*t);
  }
 };
 const P=[0,.297,.569],T=[0,.19,.46],upr=-Math.PI/2;
 function joint(s){
  const hip=[s*.092,.297,.569],knee=[s*.25,.698,.528],foot=[s*.275,.654,.092];
  const H=[s*.099,0,.96],K=[s*.156,.025,.531],F=[s*.196,.001,.092];
  return {
   thigh:bend(hip,knee,H,K,[s*.055,.02,1],[s*.16,1,0]),
   shin:bend(knee,foot,K,F,[s*.30,1,0],[s*.16,1,0]),
   cap:(p,n)=>rotX(n?p:sub(p,knee),-.775).map((v,i)=>v+(n?0:K[i])),
   shoe:(p,n)=>rotZ(n?p:sub(p,foot),s*.15).map((v,i)=>v+(n?0:F[i]))
  }
 }
 const left=joint(1),right=joint(-1);
 const upper=/^(Femur envelope|Vastus|Rectus femoris|Adductor|Semitendinosus|Biceps femoris|Iliotibial tract|Quadriceps tendon|Knee capsule)/;
 const lower=/^(Tibia and fibula|Patellar ligament|Gastrocnemius|Soleus|Peroneus longus|Tibialis anterior|Medial tibia|Achilles|Malleolus|Cuff)/;
 const footwear=/^(Footbed|Heel tread|Toe tread|Knit upper|Heel overlay|Ankle padding|Tongue|Heel piping|Vamp|Reinforcement|Lacing|Pull tab)/;
 for(const {name,start,count} of parts){
  const j=name.includes('.R')?right:left;
  const leg=upper.test(name)?j.thigh:lower.test(name)?j.shin:name.startsWith('Patella.')?j.cap:footwear.test(name)?j.shoe:null;
  const shorts=name==='Compression shorts',core=e===2&&name==='Rib cage and core';
  if(!leg&&!shorts&&!core)continue;
  for(let l=0;l<count;l++){
   const i=16*(start+l),p=[V[i],V[i+1],V[i+2]],n=[V[i+3],V[i+4],V[i+5]];
   let [x,y,z]=p,b=p,m=n;
   if(core&&y<.133)continue;
   V[i+12]=7;
   if(e===4)continue;
   if(e===2){
    if(!shorts&&!core)continue;
    const phi=-Math.PI/6*Math.max(0,Math.min(1,(.304-y)/.134));
    b=rotX(sub(p,T),phi).map((v,k)=>v+T[k]);m=rotX(n,phi);
   }else if(e===6){
    b=[x,y-.297,z];
    if(shorts&&l<704){
     const phi=upr*Math.max(0,Math.min(1,(.294-y)/.127));
     m=rotX(n,phi);
     if(l<448)b=[x,z-.569,.866-y];
     else{
      const [center,depth,Y,Z,wy,wz]=[[.559,.109,-.012,.649,.11,.039],[.563,.115,-.006,.608,.11,.079],[.569,.115,.004,.584,.103,.101],[.57,.112,.023,.574,.091,.109]][Math.floor(l/64)-7];
      const t=(z-center)/depth;
      b=[x,Y+t*wy,Z+t*wz];
     }
    }else if(shorts&&l<713)b[1]+=[.069,.033,.018,.01,0,0,0,0,0][l-704];
   }else if(shorts&&l<713){
    const phi=upr-(e===5?7*Math.PI/180*Math.max(0,Math.min(1,(.292-y)/.127)):0);
    b=rotX(sub(p,P),phi);b[2]+=.96;m=rotX(n,phi);
   }else{
    const fn=shorts?(l<1091?left:right).thigh:leg;
    b=fn(p,false);m=fn(n,true);
   }
   V.set(b,i);V.set(norm(m),i+3)
  }
 }
}
