import bpy,os,math,sys
from mathutils import Vector
from bpy_extras.object_utils import world_to_camera_view as project
s=bpy.context.scene;cam=s.camera
s.render.resolution_x=896;s.render.resolution_y=672;s.render.resolution_percentage=100
s.render.use_persistent_data=True;s.render.image_settings.compression=15
s.cycles.samples=12;s.cycles.max_bounces=1;s.cycles.use_adaptive_sampling=False;s.cycles.use_animated_seed=False
s.cycles.seed=74;s.cycles.filter_width=1.85
root=os.path.dirname(os.path.abspath(__file__))
def setup(rotation,pitch,scale=2.025,y=.123,z=.67):
 a=math.radians(rotation);b=math.radians(pitch)
 focus=Vector((0,y,z))
 cam.location=focus+Vector((math.cos(a)*math.cos(b),math.sin(a)*math.cos(b),math.sin(b)))*4
 cam.rotation_euler=(focus-cam.location).to_track_quat('-Z','Y').to_euler();cam.data.ortho_scale=scale
 bpy.context.view_layer.update()
def pose(i):
 t=i*1.5+1;s.frame_set(int(t),subframe=t-int(t))
def render(i,name=''):
 pose(i)
 s.render.filepath=os.path.join(root,name+'f%03d.png'%i);bpy.ops.render.render(write_still=True)
if 'angles' in sys.argv:
 print('mats',[(o.name,o.active_material.name,o.get('muscle_group')) for o in s.objects if o.get('muscle_group')],flush=True)
 print('cams',list(bpy.data.cameras.keys()),flush=True)
 s.cycles.samples=4;s.render.resolution_percentage=43
 for j,(a,b) in enumerate([(0,0),(22,0),(-22,0),(13,7),(-9,9),(27,9)]):
  setup(a,b)
  for i in [0,33,46]:render(i,str(j))
