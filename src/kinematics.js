function makeMotion(poses){
 const flat=useRig(poses),B=new Float32Array(14*16),act=new Float32Array(3);
 const X=[1,0,0],Y=[0,1,0],Z=[0,0,1],O=[0,0,0],hip=[0,.297,.569];
 function put(i,x=X,y=Y,z=Z,o=O){B.set([...x,0,...y,0,...z,0,...o,1],16*i)}
 for(let i=0;i<14;i++)put(i);
 const limb=(i,p,d,face)=>{
  const y=unit(d),x=unit(cross3(y,face)),z=cross3(x,y);put(i,x,y,z,p)
 };
 const grip=(i,p,axis,aim)=>{
  const x=unit(axis),y=unit(cross3(aim,x)),z=cross3(x,y);put(i,x,y,z,p);
 };
 const wire=(i,start,end)=>{
  const z=minus(end,start),x=unit(cross3(Math.abs(unit(z)[0])>.92?Y:X,z)),y=cross3(unit(z),x);
  put(i,x,y,z,start)
 };
 const ramp=x=>.5-.5*cos(Math.PI*Math.max(0,Math.min(1,x)));
 return function(e,t){
  const ex=exercises[e],q=Math.min(1,Math.max(0,t/ex.duration));
  if(e===4){
   const original=flat(t);B.set(original.bones);
   return {bones:B,act:original.act,morph:original.morph,phase:q<.015||q>.958?'Lockout':q<.52?'Lowering':q<.59?'Bottom':'Pressing'};
  }
  const top=e===2?.52:e===0?.32:.394,bottom=e===2?.59:e===0?.66:.48,end=e===0?.98:.966;
  const phase=ex.states[q<top?0:q<bottom?1:2];
  let u=q<top?ramp(q/top):1-ramp((q-bottom)/(end-bottom));
  const peak=Math.sin(Math.PI*u);
  // Loop: effort ends at .18 but starts at .19. Close it over the last frames (4 of a 3 s lift, 5 of 3.4 s),
  // the same straight rise as the Blender curves, so clip and built-in brightness match.
  const tail=Math.max(3,Math.ceil(1.5*ex.duration-.5)),close=.01*Math.max(0,1-(1-q)*30*ex.duration/tail);
  const effort=close+(q<top?.19+.62*u+.31*peak:q<bottom?.81-.11*ramp((q-top)/(bottom-top)):.18+.52*u+.115*peak);
  const pitch=e===2?-30:e===5?-97:-90;
  const rx=rad(pitch),back=p=>[p[0],p[1]*cos(rx)-p[2]*sin(rx),p[1]*sin(rx)+p[2]*cos(rx)];
  const pivot=e===2?[0,.19,.46]:hip,target=e===2?pivot:[0,0,e===6?.569:.96];
  const P=p=>plus(target,back(minus(p,pivot)));
  put(0,X,back(Y),back(Z),P(O));
  let morph=.18;
  if(e===0){act.set([.10+.84*u,.06+.64*u,.05+.43*u]);morph=.83-.81*u}
  if(e===1){act.set([Math.min(.98,effort+.19*(1-u)-.28*u**6),.13+.62*u+.23*peak-.34*u**7,.10+.25*effort]);morph=.25+.34*u}
  if(e===2){
   const c=flat(q*3);u=c.morph;morph=u;
   act.set([.98*c.act[0],1.13*c.act[1],.95*c.act[2]]);
  }
  if(e===3){act.set([Math.min(1,effort+.025*peak),effort*.82,.19+.33*effort]);morph=u}
  if(e===5)act.set([effort,.22+.19*effort,.135+.14*effort]);
  if(e===6){act.set([effort,.15+.75*u,.10+.57*effort]);morph=.14+.52*(1-u)}
  
  for(let s of [1,-1]){
   const slot=s===1?1:4;
   const S=P([s*.189,-.282,.583]);
   if(e===1){S[2]+=.018+.029*u;S[1]+=.022-.009*u}
   if(e===6)S[1]+=.021-.035*u;
   let A,F,H,E,axis;
   if(e===0){
    const angle=rad(21+85*u),turn=angle-rad(34-17*u);
    A=unit([s*sin(angle),cos(angle),-.093+.06*u]);
    F=unit([s*sin(turn),cos(turn),.13+.07*u]);
    axis=mul(unit(cross3(F,[s*cos(turn),-sin(turn),0])),s);
   }
   if(e===1||e===2){
    const elev=rad(e===1?-11+92*u:3+77*u);
    const az=rad(e===1?25-8*u:34-7*u);
    A=[s*cos(az)*cos(elev),sin(az)*cos(elev),sin(elev)];
    F=unit([-s*(.036+(e===1?.129:.171)*u),e===1?.019-.047*u:-.026-.018*u,1]);
    axis=unit([1,s*(.26-.145*u),0]);
   }
   if(e===3){
    const a=rad(-77+131*u);
    A=unit([s*.237,.025+.125*u,-1]);
    F=unit([s*(.275-.231*u),cos(a),sin(a)]);
    const Xs=[-1,0,0],side=[0,s*sin(a),-s*cos(a)];
    const basis=mix3(Xs,side,.35*(1-u));
    axis=unit(minus(basis,mul(F,dot3(basis,F))));
    // Swing the whole arm outward about the shoulder: 2 degrees at the bottom, none at the top (dumbbells clear the shorts).
    const w=s*rad(2*(1-u)),out=v=>[v[0]*cos(w)-v[2]*sin(w),v[1],v[0]*sin(w)+v[2]*cos(w)];
    A=out(A);F=out(F);axis=out(axis);
   }
   if(e===5){
    A=unit([s*.07,.205,-1]);const a=rad(14-91*u),w=-.326+.476*u;
    F=[w*s,cos(a)*sqrt(1-w*w),sin(a)*sqrt(1-w*w)];
   }
   if(e===6){
    H=[s*.158,.61-.389*u,.871+.036*u];
    const dir=minus(H,S),L=Math.hypot(...dir),f=unit(dir),pole=[s*.323,-.12,-1];
    const v=unit(minus(pole,mul(f,dot3(f,pole))));
    const len=(L*L+.322**2-.352**2)/(2*L);
    E=plus(S,plus(mul(f,len),mul(v,sqrt(Math.max(0,.322**2-len**2)))));
    A=unit(minus(E,S));F=unit(minus(H,E));axis=[0,0,-s]
   }else{
    E=plus(S,mul(A,.322));H=plus(E,mul(F,.352));
   }
   if(e===5){
    const jointY=.52-.135*u,jointZ=H[2]+sqrt(Math.max(.001,.374**2-H[0]**2-(jointY-H[1])**2));
    const joint=[0,jointY,jointZ];
    const direction=unit(minus(H,joint));
    axis=mul(unit(minus(direction,mul(F,dot3(direction,F)))),s);
    wire(s===1?10:11,joint,minus(H,mul(axis,s*.032)));
    if(s===1){wire(9,[0,.62,2.06],joint);put(12,X,Y,Z,joint);put(8,X,Y,Z,[0,0,.32*u])}
   }
   if(e===6){
    const joint=[0,H[1]+.148,H[2]];
    wire(s===1?10:11,joint,plus(H,[0,.078,0]));
    if(s===1){wire(9,[0,.96,.88],joint);put(12,X,Y,Z,joint);put(8,X,Y,Z,[0,0,.28*u])}
   }
   limb(slot,S,A,e===5?[s*(-.21+.28*u),1,0]:F);
   limb(slot+1,E,F,e===5?[0,sin(rad(91*u-14)),cos(rad(91*u-14))]:mul(A,-1));
   grip(slot+2,H,axis,e===6?Y:F);
   
  }
  return {bones:B,act,morph,phase}
 }
}
