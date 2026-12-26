# Bake reusable fiber patterns in Blender. U is the length of the muscle, V runs across the fascicles.
import bpy,sys,os
bpy.ops.wm.read_factory_settings(use_empty=True)
os.makedirs(os.path.join(os.path.dirname(os.path.abspath(__file__)),'atlas'),exist_ok=True)
sc=bpy.context.scene
sc.render.engine='CYCLES';sc.cycles.samples=2;sc.cycles.use_denoising=False;sc.render.bake.margin=1
bpy.ops.mesh.primitive_plane_add(size=1)
plane=bpy.context.object
m=bpy.data.materials.new('Muscle striations');m.use_nodes=True;plane.data.materials.append(m)
nt=m.node_tree; N=nt.nodes;L=nt.links
def put(n,key,q):
 if isinstance(q,bpy.types.NodeSocket):L.new(q,n.inputs[key])
 else:n.inputs[key].default_value=q
def mathn(op,*args):
 n=N.new('ShaderNodeMath');n.operation=op
 for i,v in enumerate(args):put(n,i,v)
 return n.outputs[0]
def mul(a,b):return mathn('MULTIPLY',a,b)
def add(a,b):return mathn('ADD',a,b)
def vec(a,b,c=0):
 n=N.new('ShaderNodeCombineXYZ')
 put(n,0,a);put(n,1,b);put(n,2,c)
 return n.outputs[0]
def noise(x,y,d=2):
 n=N.new('ShaderNodeTexNoise');n.noise_dimensions='2D'
 put(n,'Vector',vec(x,y));put(n,'Scale',1);put(n,'Detail',d)
 put(n,'Roughness',.57)
 return n.outputs['Fac']
def fade(v,a,b,f1=0,f2=1):
 n=N.new('ShaderNodeMapRange');n.interpolation_type='SMOOTHERSTEP'
 for i,r in enumerate([v,a,b,f1,f2]):put(n,i,r)
 return n.outputs[0]
n=N.new('ShaderNodeSeparateXYZ');put(n,0,N.new('ShaderNodeTexCoord').outputs['UV'])
u,v=n.outputs[:2]
# irregular longitudinal bundles and fine striations
y=add(v,mul(.010,noise(mul(u,2.4),mul(v,6))))
y=add(y,mul(.0028,noise(mul(u,4.2),mul(v,28))))
wav=add(mul(6.28*27,y),mul(5.5,noise(mul(u,1.9),mul(y,12))))
fine=mathn('SINE',add(mul(6.28*124,y),mul(5.5,noise(mul(u,2.1),mul(y,72)))))
bundle=mathn('ABSOLUTE',mathn('SINE',wav))
micro=noise(mul(u,7.6),mul(y,410),1)
thread=noise(mul(u,4),mul(y,125),1)
bulge=noise(mul(u,3.3),mul(y,26))
g=add(mul(.29,fade(bundle,.01,.56)),mul(.085,fine))
g=add(g,add(mul(.46,thread),mul(.38,bulge)))
g=add(g,mul(.24,micro))
t=add(u,mul(.1,add(-.5,bulge)))
edge=mathn('MINIMUM',t,mathn('SUBTRACT',1,t))
top=mathn('MULTIPLY',fade(edge,0,.135,.56,1.04),g)
w=add(mul(.32,noise(mul(u,2),mul(y,19))),mul(.19,noise(mul(u,2.9),mul(y,68))))
s=mathn('SUBTRACT',edge,mul(.28,w))
tendon=fade(s,-.075,.088,.96,0)
g=mathn('ADD',top,mul(.148,tendon))
em=N.new('ShaderNodeEmission')
out=N.get('Material Output')
tex=N.new('ShaderNodeTexImage')
for typ,pal in [('Pearl',[(.075,.083,.107,1),(.305,.32,.34,1),(.65,.667,.68,1)]),('Pectoral',[(.002,.009,.032,1),(.006,.158,.455,1),(.096,.47,.929,1)]),('Secondary',[(.005,.018,.036,1),(.039,.264,.482,1),(.192,.556,.837,1)]),('Tendon',[(.13,.136,.145,1),(.60,.605,.62,1),(.94,.95,.96,1)]),('Relief',None)]:
 im=bpy.data.images.new(typ, width=512,height=1024,alpha=False);tex.image=im
 if pal:
  ramp=N.new('ShaderNodeValToRGB');e=ramp.color_ramp.elements;e[0].position=.286;e[1].position=1.213 if False else 1.
  e[0].color=pal[0];e[1].color=pal[2]; mid=e.new(.717);mid.color=pal[1]
  put(ramp,0,mul(g,.865));put(em,0,ramp.outputs[0])
  put(out,'Surface',em.outputs[0]);kind='EMIT'
 else:
  sh=N.get('Principled BSDF');b=N.new('ShaderNodeBump');put(b,'Height',g);put(b,'Strength',.81);put(b,'Distance',.0027);put(sh,'Normal',b.outputs[0]);put(out,'Surface',sh.outputs[0]);im.colorspace_settings.name='Non-Color';kind='NORMAL'
 N.active=tex;tex.select=True
 bpy.ops.object.bake(type=kind,margin=1)
 im.filepath_raw=os.path.join(os.path.dirname(os.path.abspath(__file__)),'atlas',typ+'.png')
 im.file_format='PNG';im.save()
