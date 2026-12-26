from pathlib import Path
legacy_output = Path(__file__).resolve().parent / "build"
legacy_output.mkdir(parents=True,exist_ok=True)
import bpy,math,sys
from mathutils import Vector as V
def track():
 s=bpy.context.scene
 print('range',s.frame_start,s.frame_end,s.render.fps)
 t=[]
 for i in range(1,91):
  s.frame_set(i);bpy.context.view_layer.update()
  positions=[]
  for name in ['Dumbbell.L','Dumbbell.R','Triceps.L','Shoulders.R','Palm.L','Chest.R','Fingers 0.L','Arm.R']:
   o=bpy.data.objects.get(name)
   if o is None:
    raise Exception('missing: '+name+' '+str([o.name for o in s.objects if 'Dumbbell' in o.name]))
   positions.extend([o.matrix_world@V(p) for p in [(0,0,0),(.1,.1,.15)]])
  assert abs(positions[0].x+positions[2].x)<.0001
  assert positions[0].x>.154 and .82<positions[0].z<1.285
  assert abs((positions[0]-positions[8]).length-.03606)<.001
  t.append(positions)
 assert len([o for o in s.objects if o.get('muscle_group') in ('chest','triceps','shoulders')])==6
 print('cap',t[0][0],'bottom',t[47][0],'final',t[-1][0])
 assert max((a-b).length for a,b in zip(t[0],t[-1]))<.0001
 return t
a=track()
bpy.ops.wm.read_factory_settings(use_empty=True);bpy.context.scene.render.fps=30
bpy.ops.import_scene.gltf(filepath=str(legacy_output) + '/DumbbellPress.glb')
b=track()
# GLB animation starts at zero on some importers.
print('discrepancy per frame shift',[(shift,round(max((u-v).length for i in range(3,87) for u,v in zip(a[i],b[i+shift])),6)) for shift in range(-2,3)])
