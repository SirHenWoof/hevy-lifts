function backSurface(g,active){
 // Each section spans the medial to lateral border. The low z surface is posterior.
 function pad(group,weight,rows,n,k,flow){
  for(const side of [1,-1]){
   const pts=[],faces=[],fib=[];
   for(let j=0;j<=n;j++){
    const s=j*(rows.length-1)/n,i=Math.min(rows.length-2,Math.floor(s)),t=s-i;
    const a=rows[i],b=rows[i+1],p=rows[i-1]||a,q=rows[i+2]||b;
    const [y,l,r,z,d,bias]=a.map((x,h)=>x+t*.5*(b[h]-p[h]+t*(2*p[h]-5*x+4*b[h]-q[h]+t*(3*(x-b[h])+q[h]-p[h]))));
    for(let v=0;v<k;v++){
     const th=2*Math.PI*v/k,c=Math.cos(th),w=Math.sin(th),u=(1+c)/2;
     let x=l+(r-l)*u;
     const value=flow(u,y,x);
     const relief=(1-w)*.55*Math.cos(value*37)*Math.min(1,d/15);
     pts.push([side*x*.001,y*.001,(z+d*(1+w)+bias*c+relief)*.001]);
     fib.push(Math.max(.001,Math.min(.99,value)));
     if(j){
      const start=(j-1)*k,ia=start+v,ib=start+(v+1)%k;
      faces.push([ia,ia+k,ib+k,ib]);
     }
    }
   }
   const ring=Array.from({length:k},(_,i)=>i);
   faces.push(ring,ring.map(i=>n*k+i).reverse());
   if(side<0)faces.forEach(a=>a.reverse());
   const start=g.vertex.length;
   g.mesh(pts,faces,0xa9b0be,0,active?group:0,weight,fib);
   if(active&&group)for(let k=start;k<g.vertex.length;k+=16){
    const x=g.vertex[k],y=g.vertex[k+1],lift=Math.exp(-((y+.251)**2)/.019)*Math.min(1,Math.abs(x)/.125);
    g.vertex[k]-=x*.048*lift;g.vertex[k+2]-=.009*lift;
    g.vertex[k+6]=x*.084*lift;g.vertex[k+8]=.033*lift;
   }
  }
 }
 // Trapezius, draping over each shoulder toward a narrow lower attachment.
 pad(2,1,[[-458,9,36,508,5,4],[-417,5,51,487,16,8],[-378,4,72,479,22,11],[-350,3,120,473,27,15],[-330,3,165,466,30,17],[-313,4,170,457,33,19],[-291,4,148,446,31,15],[-258,4,110,438,26,9],[-209,5,86,439,23,8],[-158,6,60,446,22,7],[-109,5,39,450,22,7],[-62,4,24,457,20,4],[-33,4,13,466,13,2]],31,20,
  (u,y,x)=>.43+(y+288)*(.00188-.0013*u)+.025*u);
 // Superficial scapular contours above the ascending sweep of each lat.
 pad(2,.67,[[-317,97,138,492,7,3],[-292,78,162,466,22,12],[-266,67,181,450,29,10],[-238,68,171,445,31,8],[-201,69,140,451,32,6],[-168,83,110,468,26,4],[-157,88,99,486,7,2]],14,16,
  (u,y,x)=>.08+(y+317)*.0025+.12*u);
 pad(1,.71,[[-285,168,189,507,9,6],[-267,148,197,483,18,10],[-238,121,199,466,21,9],[-214,96,173,452,23,4],[-185,75,128,457,23,5],[-155,73,92,484,9,3]],10,14,
  (u,y,x)=>.36+(y+x+78)*.0029);
 // The lower slips taper into the thoracolumbar fascia.
 pad(1,1,[[-257,172,195,502,6,3],[-235,149,205,479,20,9],[-206,105,204,458,28,10],[-180,70,200,447,34,9],[-135,38,188,446,38,10],[-89,16,170,451,37,9],[-47,13,150,456,32,8],[0,24,130,461,29,6],[51,44,117,469,25,4],[94,69,108,480,16,3],[123,84,99,494,8,2]],25,20,
  (u,y,x)=>.1+.58*u+.00076*(y+200)+.026*Math.sin(x/60));
 // Paired spinal erectors framing the central groove.
 pad(0,1,[[-222,4,24,466,7,0],[-161,4,36,458,19,0],[-74,3,42,462,24,2],[8,3,47,461,22,3],[69,7,63,463,18,5],[118,16,64,470,13,3],[150,26,55,488,7,0]],17,14,
  u=>.18+.17*u);
}
