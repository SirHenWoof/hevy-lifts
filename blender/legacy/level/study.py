import bpy,os,math,sys
from mathutils import Vector
from bpy_extras.object_utils import world_to_camera_view as project
s=bpy.context.scene;cam=s.camera
s.render.resolution_x=780;s.render.resolution_y=650;s.render.resolution_percentage=100
s.render.use_persistent_data=True;s.render.image_settings.compression=14
s.cycles.samples=12;s.cycles.max_bounces=1;s.cycles.use_adaptive_sampling=False;s.cycles.use_animated_seed=False
s.cycles.seed=74;s.cycles.filter_width=1.85
root=os.path.dirname(os.path.abspath(__file__))
focus=Vector((0,.025,.478))
cam.location.y-=.08;cam.location.z-=.16
cam.rotation_euler=(focus-cam.location).to_track_quat('-Z','Y').to_euler();cam.data.ortho_scale=2.04
def setup(deg,center,scale=1.4):
 a=math.radians(deg)
 focus=Vector((0,0,center/math.cos(a)))
 cam.location=focus+Vector((0,math.cos(a),math.sin(a)))*4
 cam.rotation_euler=(focus-cam.location).to_track_quat('-Z','Y').to_euler();cam.data.ortho_scale=scale
 bpy.context.view_layer.update()
def checkview(old):
 stats={'grip':[],'elbow':[],'left':[],'right':[],'chest':[],'yscreen':[],'elbowscreen':[],'lift':[],'flank':[]}
 s.render.resolution_x,s.render.resolution_y=(784,690) if old else (780,650)
 for i in range(60):
  t=i*1.5+1
  s.frame_set(int(t),subframe=t-int(t));bpy.context.view_layer.update()
  d=[bpy.data.objects['Dumbbell.'+p].matrix_world.translation for p in ['L','R']]
  e=[bpy.data.objects['Press controls'].pose.bones['Forearm.'+p].head.copy() for p in ['L','R']]
  ch=[bpy.data.objects['Chest.'+p].data.shape_keys.key_blocks[1].value for p in ['L','R']]
  stats['left'].append(d[0].z);stats['right'].append(d[1].z)
  for pair,k,j in [(d,'grip','yscreen'),(e,'elbow','elbowscreen')]:
   l,r=pair;stats[k].append((l-Vector((-r.x,r.y,r.z))).length)
   a,b=[project(s,cam,g) for g in pair];stats[j].append(abs(a.y-b.y)*s.render.resolution_y)
   if k=='grip':
    stats['lift'].append((a.y,b.y));stats['flank'].append((a.x,b.x))
  stats['chest'].append(abs(ch[0]-ch[1]))
 print('source' if old else 'center',[(k,round(max(v),7)) for k,v in stats.items() if k not in ['lift','flank']],flush=True)
 for k in ['left','right']:
  v=stats[k];print(k,'min',v.index(min(v)),min(v),'max',v.index(max(v)),max(v),flush=True)
 for i in [0,10,16,22,33,46,59]:print(i,'height (pixels above base)',tuple(round(a*s.render.resolution_y,1) for a in stats['lift'][i]),'width',tuple(round(a*s.render.resolution_x,1) for a in stats['flank'][i]),flush=True)
def render(i,name=''):
 t=i*1.5+1;s.frame_set(int(t),subframe=t-int(t))
 s.render.filepath=os.path.join(root,name+'f%03d.png'%i);bpy.ops.render.render(write_still=True)
if 'test' in sys.argv:
 checkview(True);setup(41,.704);checkview(False)
 s.cycles.samples=5;s.render.resolution_percentage=64
 for a,b in [(41,.704),(32,.736),(50,.65)]:
  setup(a,b)
  for i in [0,33,17]:render(i,'sample'+str(a))
if 'final' in sys.argv:
 setup(41,.704)
 checkview(False)
 for i in [0,33,16,47]+[j for j in range(1,58) if j not in [16,32,33,34,35,47]]:
  if not os.path.isfile(os.path.join(root,'f%03d.png'%i)):render(i)
