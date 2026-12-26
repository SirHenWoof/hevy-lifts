import bpy, os, sys, math, json
from pathlib import Path
from mathutils import Vector
from bpy_extras.object_utils import world_to_camera_view as project
root=Path(__file__).resolve().parent
s=bpy.context.scene;cam=s.camera
s.render.resolution_x=896;s.render.resolution_y=540;s.render.resolution_percentage=100
s.render.use_persistent_data=True;s.render.image_settings.compression=12
s.cycles.samples=13;s.cycles.max_bounces=1;s.cycles.use_adaptive_sampling=False;s.cycles.use_animated_seed=False
s.cycles.seed=74;s.cycles.filter_width=1.85
def overhead(deg=0,scale=1.39,y=-.261):
 a=math.radians(deg)
 target=Vector((0,y,.615))
 cam.location=target+Vector((0,math.sin(a),math.cos(a)))*4
 cam.rotation_euler=(a,0,math.pi)
 cam.data.type='ORTHO';cam.data.ortho_scale=scale
 bpy.context.view_layer.update()
def pose(i):
 t=i*1.5+1;s.frame_set(int(t),subframe=t-int(t))
def render(i,name=''):
 pose(i)
 s.render.filepath=str(root/(name+'f%03d.png'%i));bpy.ops.render.render(write_still=True)
if 'test' in sys.argv:
 s.cycles.samples=5;s.render.resolution_percentage=52
 for j,(deg,center) in enumerate([(0,-.26),(12,-.26),(20,-.26),(-15,-.25)]):
  overhead(deg,y=center)
  for i in [0,33,42,48]:render(i,'a%d'%j)
if 'tilt' in sys.argv:
 s.cycles.samples=4;s.render.resolution_percentage=54
 s.render.resolution_y=562
 for j,(deg,center) in enumerate([(-19,-.269),(-15,-.27),(-9,-.27)]):
  overhead(deg,y=center)
  for i in [0,34,42,51]:render(i,'b%d'%j)
if 'final' in sys.argv:
 (root/'frames').mkdir(exist_ok=True)
 s.render.resolution_y=562
 overhead(-19.5,1.39,-.27)
 # The low steel feet of the bench would emerge at the upper and lower edges of the crop.
 for obj in bpy.data.collections['06   /   Bench'].objects:
  if 'Upholstery' not in obj.name:obj.hide_render=True
 frames=[];original=json.loads((root.parent/'profile/frames.json').read_text())
 for i in range(60):
  pose(i);bpy.context.view_layer.update()
  xy=lambda loc:tuple(round(u,6) for u in project(s,cam,loc)[:2])
  grip=[xy(bpy.data.objects['Dumbbell.'+k].matrix_world.translation) for k in ['L','R']]
  elbow=[xy(bpy.data.objects['Press controls'].pose.bones['Forearm.'+k].head) for k in ['L','R']]
  for pair in [grip,elbow]:
   assert abs(pair[0][1]-pair[1][1])<.00001 and abs(pair[0][0]+pair[1][0]-1)<.00001
  rgb=[bpy.data.materials['Fascicles  /  '+m].node_tree.nodes['Relative activation'].outputs[0].default_value for m in ['Pectoralis major','Deltoid','Triceps brachii']]
  assert max(abs(u-v) for u,v in zip(original[i]['activation'],rgb))<.0001
  frames.append(dict(i=i,grip=grip,elbow=elbow,activation=rgb))
 (root/'frames.json').write_text(json.dumps(frames))
 print('Both arms symmetric and material curves match for 60 frames',frames[0],frames[33],frames[42],flush=True)
 for i in [0,42,33,16,50,22,38,54]+[v for v in range(1,59) if v not in (42,33,16,50,22,38,54)]:
  if not (root/'frames'/('f%03d.png'%i)).exists():render(i,'frames/')
