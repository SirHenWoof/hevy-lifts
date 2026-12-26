# Muscular atlas. X runs across the shoulders. Y increases toward the feet.
def build_torso():
 fascia=mat('Fascia  /  midline',(.363,.379,.4),.46)
 base=mat('Fascia  /  deeper tissue',(.178,.185,.21),.53)
 def mirror(rows):return [(y,x*s,z,w,d) for y,x,z,w,d in rows]
 def path(points):return [(x*s,y,z) for x,y,z in points]
 # rib cage and waist, tucking below waistband
 core=[(-364,0,563,65,50),(-332,0,562,128,70),(-302,0,559,182,87),(-232,0,561,184,103),(-183,0,573,168,106),(-128,0,581,160,103),(-90,0,580,156,99),(-45,0,578,144,94),(18,0,570,132,86),(67,0,560,125,79),(121,0,551,129,79),(181,0,547,131,81),(270,0,559,132,88),(357,0,566,92,75)]
 torso=bundle('Rib cage and core',core,pearl,tor,n=44,power=.88,density=1.65)
 # neck sits between mandible and sternum
 bundle('Neck',[(-488,0,547,42,45),(-443,0,553,53,54),(-407,0,553,55,57),(-365,0,552,62,60),(-320,0,565,78,66),(-280,0,560,108,73)],pearl,tor,n=28)
 cord('Neck midline',[(0,-430,589),(0,-398,612),(0,-382,610),(0,-363,608),(0,-331,611),(0,-302,615)],[3,9,7,7,7,1],fascia,tor)
 cord('Sternum',[(0,-318,619),(0,-302,642),(0,-266,667),(0,-220,680),(0,-166,687),(0,-107,687),(0,-82,682)],[4,10,9,9,8,5,1],fascia,tor)
 for s,side in [(1,'L'),(-1,'R')]:
  def part(name,rows,ma=pearl,tw=0,power=1,n=18):
   return bundle(name+'.'+side,mirror(rows),ma,tor,twist=tw*s,power=power,n=n)
  part('Sternocleidomastoid',[(-477,64,535,6,4),(-433,53,566,12,10),(-393,39,595,13,9),(-359,24,610,9,7),(-325,13,620,7,7),(-313,11,624,3,3)],grey,.02)
  part('Scalene',[(-435,43,560,9,16),(-376,48,581,16,17),(-351,51,592,22,18),(-326,52,607,22,12),(-306,48,615,14,8)],pearl,.075)
  part('Trapezius',[(-461,36,531,8,10),(-415,48,528,17,20),(-380,57,531,25,29),(-357,79,545,46,41),(-337,110,553,64,53),(-307,110,561,85,52),(-242,90,540,50,43)],pearl,.09)
  cord('Clavicle.'+side,path([(4,-312,630),(19,-313,637),(50,-321,645),(83,-325,640),(117,-326,627),(152,-325,616),(177,-315,600)]),[5,7,7,5,6,7,4],fascia,tor)
  part('Subclavius',[(-347,75,584,35,8),(-334,83,590,53,24),(-322,89,597,73,36),(-310,91,603,72,39),(-288,96,608,59,36),(-266,100,601,32,21)],pearl,.17)
  part('Latissimus dorsi',[(-291,162,534,20,29),(-241,165,535,40,55),(-171,151,539,47,60),(-70,135,541,33,53),(45,109,524,19,36),(104,99,517,3,16)],pearl,-.165)
  # external oblique fan
  part('External oblique',[(-127,134,587,15,17),(-103,138,614,24,31),(-60,130,618,29,34),(-14,116,615,33,35),(48,105,597,35,41),(107,103,579,35,49),(144,87,582,40,46),(173,81,578,34,31)],pearl,.16)
  part('Internal oblique',[(-102,104,648,9,11),(-38,96,641,27,17),(40,88,621,29,24),(105,88,599,37,37),(160,84,594,40,27)],grey,-.14)
  # interlocking finger-like ribs over the obliques
  for j in range(5):
   y=-196+29*j
   x=153-6.0*j;z=648-j*3.1
   part('Serratus %d'%(j+1),[(y-20,x+21,z-67,6,9),(y+7,x+19,z-43,19,21),(y+19,x+14,z-18,19,23),(y+32,x-3,z,18,12),(y+54,x-28,z+6,9,5),(y+63,x-43,z-2,1,1)],pearl,.067)
  # rectus abdominis. Tendinous intersections run in slightly different directions.
  for j,(y,z,r,w,d) in enumerate([(-114,679,34,50,26),(-52,666,34,48,30),(12,648,36,47,30),(95,618,54,42,32)]):
   def abshape(p,t,k):
    a=p[0]*s-.049
    p[1]+=a*[.225,.108,-.06,-.18][j]
    p[2]-=15*a*a*.53
    return p
   rows=[]
   for f,fac in [(-1,.60),(-.95,.87),(-.69,1),(-.12,1.04),(.6,1),(.91,.92),(1,.61)]:
    rows.append(((y+r*f+.6*s)*.001,w*.001*fac,d*.001*(.21+.82*(1-f**2)),s*(w*fac+3.5)*.001,(z-.23*r*f)*.001))
   o=loft('Rectus abdominis %d.'%(j+1)+side,rows,pearl,tor,power=.79,n=28,delta=abshape)
   muscle(o,pearl,.56)
  pec(s,side)
 # linea alba
 cord('Linea alba',[(0,-121,685),(0,-66,674),(0,-10,659),(0,40,646),(0,77,637),(0,128,634),(0,159,632)],[3,4,3,4,3,3,2],fascia,tor)
def pec(s,side):
 nu=48;nv=54
 def surf(u,v,k):
  # sternal edge to the insertion below the anterior deltoid
  lines=[(3,-314,-132,639,682),(14,-317,-123,649,698),(46,-320,-119,652,712),(88,-321,-125,651,706),(127,-312,-144,647,679),(157-8*k,-297+6*k,-184+3*k,639+17*k,659+25*k),(177-10*k,-279+15*k,-213+9*k,628+43*k,648+38*k),(204-29*k,-253+27*k,-229+25*k,613+68*k,615+68*k)]
  x,top,bot,za,zb=cardinals(lines,u)
  y=top*(1-v)+bot*v+4*sin(pi*v)*(u-.35)
  x=x+1.4*cos(2*pi*v)*(1-u)+7*sin(v*pi)*u*(1-u)
  dome=max(0,sin(pi*v))**.74
  z=za*(1-v)+zb*v+(53+6*k)*dome*(.11+.89*sin(pi*u)**.68)
  z+=dome*(3.0*sin(pi*u)+4*k)-3*Gauss((v-.27-u*.055)/.023)*sin(pi*u)
  z+=.7*dome*sin(41*v+1.3*u)*sin(pi*u)
  return V((.001*s*x,.001*y,.001*z))
 def calc(k):
  pt=[]
  for layer in range(2):
   for i in range(nu+1):
    for j in range(nv+1):
     u=i/nu;v=j/nv;p=surf(u,v,k)
     if layer:
      p.z-=.039;p.x-=s*.008*(u-.5);p.y+=.017*(.5-v)
     pt.append(p)
  return pt
 pts=calc(0);faces=[];m=(nu+1)*(nv+1);l=nv+1
 for i in range(nu):
  for j in range(nv):
   a=i*l+j;f=(a,a+l,a+l+1,a+1);faces.append(f);faces.append(tuple(b+m for b in reversed(f)))
 edges=list(range(0,m,l))+list(range(nu*l+1,m))+list(range(m-1-l,0,-l))+list(range(nv-1,0,-1))
 for a,b in zip(edges,edges[1:]+[edges[0]]):faces.append((b,a,a+m,b+m))
 if s<0:faces=[tuple(reversed(f)) for f in faces]
 o=mesh('Chest.'+side,pts,faces,fiber_mats[chest],select);target(o,'chest',side,'primary')
 uv=o.data.uv_layers.new(name='Fan')
 for loop in o.data.loops:
  i,j=divmod(loop.vertex_index%m,l);u=i/nu;v=j/nv
  uv.data[loop.index].uv=(u,.058+.76*v+.015*sin(u*pi)*cos(3*v))
 o.shape_key_add(name='Spread')
 action=o.shape_key_add(name='Contract')
 for v,co in zip(action.data,calc(1)):v.co=co
 for i in range(0,91,2):
  action.value=ease(i);action.keyframe_insert('value',frame=i+1)
 o.data.shape_keys.animation_data.action.name='Pectoral adduction.'+side
