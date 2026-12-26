import bpy,os,sys,math
from mathutils import Vector
from bpy_extras.object_utils import world_to_camera_view
s=bpy.context.scene
cam=next(o for o in s.objects if o.type=='CAMERA' and o.name.startswith('01 '))
s.camera=cam
s.render.resolution_x=784;s.render.resolution_y=690;s.render.resolution_percentage=100
s.render.use_persistent_data=True;s.render.image_settings.compression=12
s.cycles.samples=12;s.cycles.max_bounces=1
s.cycles.use_animated_seed=False;s.cycles.use_adaptive_sampling=False
s.cycles.seed=74;s.cycles.filter_width=1.86
s.render.film_transparent=False
cam.data.ortho_scale=2.04
cam.location.y-=.08
cam.location.z-=.16
focus=Vector((0,.025,.478))
cam.rotation_euler=(focus-cam.location).to_track_quat('-Z','Y').to_euler()
positions=[]
for i in range(0,91,6):
 s.frame_set(i+1);bpy.context.view_layer.update()
 deps=bpy.context.evaluated_depsgraph_get()
 for obj in s.objects:
  if obj.type!='MESH':continue
  ob=obj.evaluated_get(deps)
  for co in ob.bound_box:
   p=world_to_camera_view(s,cam,ob.matrix_world @ Vector(co))
   positions.append((p.x,p.y,obj.name))
for a in [0,1]:
 print('range',a,min(positions,key=lambda x:x[a]),max(positions,key=lambda x:x[a]),flush=True)
def render(i):
 frame=1+i*1.5
 s.frame_set(int(frame),subframe=frame-int(frame))
 s.render.filepath=os.path.join(os.path.dirname(os.path.abspath(__file__)),'shot%03d.png'%i)
 bpy.ops.render.render(write_still=True)
# Check both ends and the moving pose first. Skip duplicate keys in the brief holds.
for i in [0,33,16,47]+[j for j in range(1,59) if j not in [16,32,33,34,35,47,58]]:
 if os.path.isfile(os.path.join(os.path.dirname(os.path.abspath(__file__)),'shot%03d.png'%i)):continue
 render(i)
