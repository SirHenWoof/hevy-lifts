import math,os
from math import exp
def Gauss(x):return exp(-x*x)
def sgpow(x,n):return math.copysign(abs(x)**n,x)
atlas={}
for k in ['Relief','Pearl','Pectoral','Secondary','Tendon']:
 im=bpy.data.images.load(os.path.join(dpath,'atlas',k+'.png'),check_existing=True)
 if k=='Relief':im.colorspace_settings.name='Non-Color'
 im.pack()
 atlas[k]=im
fiber_mats={}
for key,ma,na in [('Pearl',pearl,'Striated silver'),('Pectoral',chest,'Pectoralis major'),('Secondary',assist,'Deltoid'),('Secondary',tri,'Triceps brachii'),('Tendon',grey,'Aponeurosis')]:
 fm=ma.copy();fm.name='Fascicles  /  '+na
 nodes=fm.node_tree.nodes;links=fm.node_tree.links
 sh=nodes.get('Principled BSDF');sh.location=(0,100)
 sh.inputs['Metallic'].default_value=.04;sh.inputs['Roughness'].default_value=.46
 for im,y in [(key,340),('Relief',-50)]:
  n=nodes.new('ShaderNodeTexImage');n.image=atlas[im];n.location=(-590,y)
  if im==key:links.new(n.outputs['Color'],sh.inputs['Base Color'])
  else:
   bn=nodes.new('ShaderNodeNormalMap');bn.location=(-260,-60);bn.inputs['Strength'].default_value=.53
   links.new(n.outputs['Color'],bn.inputs['Color']);links.new(bn.outputs['Normal'],sh.inputs['Normal'])
 fiber_mats[ma]=fm
def muscle(o,ma=None,density=None,twist=0):
 if ma is None:ma=o.data.materials[0]
 m=o.data; m.materials[0]=fiber_mats.get(ma,fiber_mats[pearl])
 # loft uv per loop, using anatomical axis and perimeter
 n=len(m.polygons[-1].vertices); rows=len(m.vertices)//n
 assert rows*n==len(m.vertices),o.name
 rings=[sum((m.vertices[i*n+j].co for j in range(n)),V())/n for i in range(rows)]
 lengths=[0]
 for j in range(1,rows):lengths.append(lengths[-1]+(rings[j]-rings[j-1]).length)
 w=max((v.co-rings[v.index//n]).length for v in m.vertices)
 if density is None:density=max(.18,min(1.8,w*19))
 uv=m.uv_layers.new(name='Anatomical flow')
 seed=sum(ord(t) for t in o.name)%17/17
 for p in m.polygons:
  seam=0 in [i%n for i in p.vertices] and n-1 in [i%n for i in p.vertices]
  for li in p.loop_indices:
   r,c=divmod(m.loops[li].vertex_index,n);y=.32*r/(rows-1)+.68*lengths[r]/max(lengths[-1],.001)
   if c==0 and seam:c=n
   uv.data[li].uv=(y,seed+density*(c/n+twist*y))
 for mod in o.modifiers:
  if mod.type=='SUBSURF':mod.uv_smooth='NONE'
 return o
def cardinals(rows,t):
 n=len(rows);s=min(max(t,0),.99999999)*(n-1);i=int(s);f=s-i
 pp,q,r,ss=rows[max(i-1,0)],rows[i],rows[i+1],rows[min(n-1,i+2)]
 return [q[j]*(1+2*f)*(1-f)**2+r[j]*(3-2*f)*f**2+.5*(r[j]-pp[j])*f*(1-f)**2+.5*(ss[j]-q[j])*f*f*(f-1) for j in range(len(q))]
def bundle(name,rows,ma,group,tf=I,twist=0,power=1,density=None,sub=2,n=18):
 # y, x, z, w, d respecting local axes
 return muscle(loft(name,[(y*.001,w*.001,d*.001,x*.001,z*.001) for y,x,z,w,d in rows],ma,group,tf,power=power,n=n,sub=sub),ma,density,twist)
def cord(name,points,radii,ma,group,tf=I,n=10):
 pts=[];fs=[]
 for j,p in enumerate(points):
  a=V(points[max(0,j-1)]);b=V(points[min(len(points)-1,j+1)]);v=(b-a).normalized()
  if j==0:up=V((0,0,1)) if abs(v.z)<.91 else V((1,0,0))
  side=v.cross(up).normalized();up=side.cross(v).normalized()
  for i in range(n):
   t=i*2*pi/n;pts.append((V(p)+radii[j]*(cos(t)*side+sin(t)*up))*.001)
   if j>0:
    a=(j-1)*n+i;b=(j-1)*n+(i+1)%n;fs.append((a,a+n,b+n,b))
 fs.append(tuple(range(n)));fs.append(tuple(range(len(pts)-1,len(pts)-n-1,-1)))
 o=mesh(name,pts,fs,ma,group,tf)
 sm=o.modifiers.new('Contour','SUBSURF');sm.levels=2;sm.render_levels=2
 return o
