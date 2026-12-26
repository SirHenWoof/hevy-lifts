from pathlib import Path
import sys
exec((Path(__file__).parent/'study.py').read_text())
import json
# One channel per muscle. The blue intensity follows these illustrative curves.
# Phase marks in the original, 30 fps timeline (origin 0).
points=[
(0,.17,.13,.16),
(5,.20,.145,.19),
(12,.32,.24,.255),
(24,.46,.345,.325),
(37,.55,.40,.345),
(46.8,.59,.45,.36),
(50,.625,.47,.38),
(53.1,.84,.60,.495),
(58,.995,.74,.63),
(64,.97,.775,.76),
(70,.925,.705,.83),
(75,.82,.595,.845),
(79,.67,.475,.75),
(83,.375,.275,.47),
(86.2,.19,.145,.19),
(88,.17,.13,.16),
(90,.17,.13,.16)]
def activity(x):
 x=max(0,min(float(x),90))
 for i in range(len(points)-1):
  a,b=points[i:i+2]
  if x>b[0]:continue
  l=points[max(0,i-1)];r=points[min(len(points)-1,i+2)]
  t=(x-a[0])/(b[0]-a[0]);z=[]
  for j in range(1,4):
   def d(A,B):return (B[j]-A[j])/max(1e-6,B[0]-A[0])
   def slope(u,v):return 0 if u*v<=0 else 2*u*v/(u+v)
   da=slope(d(l,a),d(a,b));db=slope(d(a,b),d(b,r))
   z.append((a[j]*(1+2*t)*(1-t)**2+b[j]*(3-2*t)*t*t+(b[0]-a[0])*t*(1-t)*((1-t)*da-t*db)))
  return z
colors={}
def material(m,idx,factor):
 nt=m.node_tree;N=nt.nodes;L=nt.links
 bs=N.get('Principled BSDF');src=bs.inputs['Base Color'].links[0].from_socket
 src.node.location=(-1230,210)
 bs.inputs['Specular IOR Level'].default_value=.19
 def node(typ,x,y,lab=''):
  n=N.new(typ);n.location=(x,y)
  if lab:n.name=n.label=lab
  return n
 def wire(p,v):
  if isinstance(v,bpy.types.NodeSocket):L.new(v,p)
  else:p.default_value=v
 def mathop(op,a,b,x,y):
  z=node('ShaderNodeMath',x,y);z.operation=op;wire(z.inputs[0],a);wire(z.inputs[1],b);return z.outputs[0]
 def mult(a,b,x,y):
  h=node('ShaderNodeVectorMath',x,y);h.operation='MULTIPLY'
  wire(h.inputs[0],a);wire(h.inputs[1],b);return h.outputs[0]
 k=node('ShaderNodeValue',-1230,530,'Relative activation')
 value=k.outputs[0]
 colors[m.name]=(value,idx,factor)
 base=mult(src,(.26,.38,.85),-760,275)
 diff=mathop('MULTIPLY',value,.96,-1000,560)
 diff=mathop('ADD',diff,.115,-765,555)
 wire(bs.inputs['Base Color'],mult(base,diff,-507,390))
 lit=mult(src,(.075,1.12,1.52) if idx==0 else (.065,.79,1.5),-788,-45)
 wire(bs.inputs['Emission Color'],lit)
 tex=mathop('POWER',value,2.22,-758,-265)
 tex=mathop('MULTIPLY',tex,3.9,-543,-283)
 angle=node('ShaderNodeLayerWeight',-1007,-487)
 mask=mathop('MULTIPLY',angle.outputs['Facing'],-.84,-770,-494)
 mask=mathop('ADD',mask,1,-547,-504)
 out=mathop('MULTIPLY',tex,mask,-330,-370)
 light=node('ShaderNodeLightPath',-555,-714)
 out=mathop('MULTIPLY',out,light.outputs['Is Camera Ray'],-100,-477)
 wire(bs.inputs['Emission Strength'],out)
 bs.location=(242,336);N.get('Material Output').location=(603,335)
 if hasattr(m,'cycles') and hasattr(m.cycles,'emission_sampling'):m.cycles.emission_sampling='NONE'
 for i in range(91):
  value.default_value=activity(i)[idx]*factor
  value.keyframe_insert('default_value',frame=1+i)
 nt.animation_data.action.name='Illustrative intensity / '+m.name.split('/')[-1].strip()
for m in ['Pectoralis major','Deltoid','Triceps brachii']:
 ma=bpy.data.materials['Fascicles  /  '+m]
 if m=='Deltoid':
  for label,factor in [('Middle deltoid',.61),('Posterior deltoid',.29),('Shoulders',.79)]:
   nm=ma.copy();nm.name='Fascicles  /  '+label+' support'
   for k in 'LR':bpy.data.objects[label+'.'+k].data.materials[0]=nm
   material(nm,1,factor)
 material(ma,{'Pectoralis major':0,'Deltoid':1,'Triceps brachii':2}[m],1.)
def studio():
 # Lift the back arm out of shadow in profile.
 bpy.data.lights['Overhead'].energy=64
 bpy.data.lights['Edge'].energy=26
 bpy.data.lights['Bounce'].energy=28
 bpy.data.lights['Key'].energy=122
studio()
if 'light' in sys.argv:
 s.cycles.samples=6;s.render.resolution_percentage=56
 for j,(a,b) in enumerate([(-24,0),(-29,0),(-20,4),(19,0)]):
  setup(a,b,1.965,.143,.668)
  for i in [0,21,33,43]:render(i,'l'+str(j))
