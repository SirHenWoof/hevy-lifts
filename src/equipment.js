function equipment(e,g){
 if(e!==2&&e!==5&&e!==6)return;
 const steel=0x455669,black=0x182536,pad=0x324459,cap=0x253243,blue=0x187bd3,
 satin=0x8295aa,nickel=0xb7c9d6,cable=0x8498af;
 const box=(x,y,z,w,l,h,c,b=7,a=0,r=.006)=>g.box([x,y,z],[w,l,h],c,b,a,Math.min(r,w*.42,l*.42,h*.42));
 const axle=(x,y,z,w,r,c,n=18)=>g.rod([x-w/2,y,z],[x+w/2,y,z],r,c,7,n);
 const pin=(y,z,w)=>{
  axle(0,y,z,w,.021,black);
  for(const s of [-1,1]){
   axle(s*(w/2+.003),y,z,.009,.016,satin);
   axle(s*(w/2+.009),y,z,.007,.009,nickel,6);
  }
 };
 function foot(y,w){
  box(0,y,.046,w,.08,.064,steel);
  for(const s of [-1,1]){
   box(s*(w/2-.013),y,.04,.054,.095,.08,black);
   box(s*(w/2-.046),y,.046,.011,.085,.07,blue);
  }
 }
 function cushion(y,l,w){
  box(0,y,.381,w-.045,l-.04,.026,black);
  box(0,y,.401,w-.006,l-.005,.025,cap,7,0,.01);
  box(0,y,.404,w,l,.005,blue);
  box(0,y,.432,w,l,.056,pad,7,0,.021);
 }
 if(e===2){
  foot(-.525,.53);foot(.4,.404);
  box(0,-.059,.102,.082,1.013,.078,steel);
  box(0,.308,.249,.081,.085,.25,steel);
  box(0,.304,.35,.139,.309,.048,steel);
  cushion(.336,.279,.30);
  const back=(l,d,w,len,h,c,r)=>box(0,.19-l*.8660254-d*.5,.46+l*.5-d*.8660254,w,len,h,c,7,-30,r);
  back(.439,.035,.303,.877,.07,pad,.025);
  back(.439,.059,.305,.878,.005,blue);
  back(.439,.076,.275,.834,.022,black);
  back(.375,.116,.081,.761,.068,steel);
  box(0,.112,.238,.074,.073,.222,steel);
  pin(.114,.35,.156);
  for(const x of [-.066,.066]){
   box(x,.169,.335,.023,.168,.064,cap,7,0,.01);
   box(x,-.396,.389,.031,.046,.53,steel,7,-17);
  }
  for(let j=0;j<6;j++)box(0,-.51+j*.083,.148,.069,.028,.026,j===1?blue:cap,7,-22);
  pin(-.473,.146,.173);pin(-.318,.636,.172);
  return;
 }
 const row=e===6,y=row?1.167:.976,h=row?.88:2.06,lead=row?.96:.62;
 const n=row?10:16;
 // Fixed rails and moving selector plates
 foot(y+.07,.488);
 foot(y-.135,.488);
 for(const s of [-1,1]){
  box(s*.185,y-.034,.088,.067,.32,.068,steel);
  box(s*.184,y,(h+.09)/2,.054,.088,h-.092,steel);
  box(s*.184,y-.045,(h+.09)/2,.019,.004,h-.217,cap);
  box(s*.184,y-.048,h-.129,.02,.004,.072,blue);
  g.rod([s*.096,y,.122],[s*.096,y,h-.028],.010,nickel);
  g.rod([s*.096,y,.101],[s*.096,y,.158],.019,black);
 }
 box(0,y,.112,.369,.142,.044,steel);
 box(0,y,h-.012,.443,.132,.07,steel);
 for(let i=0;i<n;i++){
  const z=.162+i*.03,b=i>=n-5?8:7;
  box(0,y,z,.293,.141,.027,i===n-1?steel:cap,b,0,.005);
  g.rod([0,y-.072,z],[0,y-.075,z],.006,black,b,8);
  box(.11,y-.071,z,.037,.004,.008,i===n-5?blue:satin,b);
 }
 const top=.176+(n-1)*.03;
 box(0,y,top+.014,.07,.068,.03,black,8);
 g.rod([0,y,top+.026],[0,y,top+.058],.014,satin,8);
 g.rod([0,y-.069,top-.134],[0,y-.103,top-.134],.008,nickel,8);
 g.ball([0,y-.103,top-.134],.016,blue,8);
 g.rod([0,y,top+.035],[0,y,h],.0045,cable);
 // Cable routing tangential to both wheels
 const rad=.052,front=lead+(row?0:rad),rear=y-rad;
 g.rod([0,front,h+rad],[0,rear,h+rad],.0045,cable);
 for(const yy of [front,rear]){
  axle(0,yy,h,.04,rad,black,26);
  for(const s of [-1,1]){
   axle(.02*s,yy,h,.009,rad+.004,cap,26);
   axle(.024*s,yy,h,.006,.036,steel);
  }
  pin(yy,h,.088);
 }
 for(const s of [-1,1]){
  box(s*.036,(front+y)/2,h,.014,y-front+.071,.059,steel);
  box(s*.044,(front+rear)/2,h,.004,Math.max(.03,rear-front-.076),.009,blue);
 }
 if(row){
  foot(-.098,.46);
  box(0,.529,.083,.083,1.31,.068,steel);
  box(0,.019,.205,.096,.094,.216,steel);
  box(0,.019,.322,.072,.067,.105,satin);
  box(0,.019,.354,.198,.25,.034,steel);
  pin(.019,.282,.127);
  cushion(.027,.353,.347);
  for(const s of [-1,1]){
   box(s*.179,.627,.048,.302,.047,.068,steel);
   box(s*.3,.425,-.012,.236,.407,.024,cap);
   box(s*.3,.629,.037,.235,.035,.111,steel,7,-12);
   for(let j=0;j<8;j++)box(s*.3,.258+j*.044,.001,.216,.014,.005,black);
  }
 }else{
  for(const s of [-1,1]){
   box(s*.228,y-.275,.058,.052,.613,.051,steel);
   box(s*.228,y-.55,.041,.075,.117,.082,black);
  }
  box(0,y+.048,1.24,.35,.023,.428,cap);
  box(0,y+.034,1.24,.086,.006,.365,steel);
  for(let j=0;j<3;j++)box(0,y+.029,1.29-.025*j,.045,.007,.009,blue);
 }
}
