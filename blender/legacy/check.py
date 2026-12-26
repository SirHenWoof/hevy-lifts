from pathlib import Path
legacy_output = Path(__file__).resolve().parent / "build"
legacy_output.mkdir(parents=True,exist_ok=True)
import bpy,struct,json,math
from mathutils import Vector as V
path=str(legacy_output) + '/DumbbellPress-Anatomy.glb'
f=open(path,'rb')
assert f.read(4)==b'glTF';f.seek(12);l=struct.unpack('<I',f.read(4))[0];f.read(4);g=json.loads(f.read(l))
print('asset stats',len(g['meshes']),len(g['nodes']),len(g['images']),[(a['name'],len(a['channels'])) for a in g['animations']])
print('shape keys',[g['nodes'][c['target']['node']]['name'] for a in g['animations'] for c in a['channels'] if c['target']['path']=='weights'])
assert len(g['images'])>=4
def inspect(s):
 tr=[]; s.render.fps=30
 tags=[(o.name,o.get('muscle_group'),o.get('role'),o.get('side')) for o in s.objects if o.get('muscle_group')]
 assert len(tags)==16,len(tags)
 for i in range(1,91):
  s.frame_set(i);bpy.context.view_layer.update()
  pairs=[]
  for sign in ['L','R']:
   for n in ['Dumbbell','Palm','Triceps','Shoulders','Forearm','Arm']:
    o=bpy.data.objects[n+'.'+sign]
    pairs += [o.matrix_world@V(c) for c in [(0,0,0),(.012,.03,.012)]]
  keys=bpy.data.objects['Chest.L'].data.shape_keys
  assert keys is not None
  pairs.append(V((keys.key_blocks[1].value,0,0)))
  tr.append(pairs)
 print('sample',tr[0][0],tr[48][0],tr[89][0],tr[0][-1],tr[48][-1])
 assert max((u-v).length for u,v in zip(tr[0],tr[-1]))<.002
 return tr,sorted(tags)
a,aa=inspect(bpy.context.scene)
bpy.ops.wm.read_factory_settings(use_empty=True);bpy.context.scene.render.fps=30;bpy.ops.import_scene.gltf(filepath=path)
b,bb=inspect(bpy.context.scene)
assert aa==bb,(aa,bb)
err=max((u-v).length for i in range(90) for u,v in zip(a[i],b[i]))
print('max error',err)
assert err<.002
print('PASS')
