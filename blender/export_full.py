import bpy, os,math, json,struct,zlib,gzip,base64
from pathlib import Path
from mathutils import Vector,Matrix
from array import array
s=bpy.context.scene
r=Path(__file__).resolve().parent / 'exports' / 'full'
r.mkdir(parents=True,exist_ok=True)
if 'Press controls' not in bpy.data.objects or 'Fascicles  /  Pectoralis major' not in bpy.data.materials or 'Relative activation' not in bpy.data.materials['Fascicles  /  Pectoralis major'].node_tree.nodes:
 raise RuntimeError("Open scenes/DumbbellPress-Activation.blend before running the exporter.")
rig=bpy.data.objects['Press controls']
bones=['']+[n+'.'+side for side in 'LR' for n in ['Upper arm','Forearm','Hand']]
def tf(n):
 if not n:return Matrix.Identity(4)
 return rig.matrix_world @ rig.pose.bones[n].matrix
def feedmat(m):
 return [round(x,6) for col in m.col for x in col[:3]]
poses=[]
for f in range(91):
 s.frame_set(f+1);bpy.context.view_layer.update()
 row=[bpy.data.objects['Chest.L'].data.shape_keys.key_blocks[1].value]
 row.extend([bpy.data.materials['Fascicles  /  '+n].node_tree.nodes['Relative activation'].outputs[0].default_value for n in ['Pectoralis major','Deltoid','Triceps brachii']])
 for name in bones[1:]: row.extend(feedmat(tf(name)))
 poses.extend(row)
s.frame_set(49)
mats=list(bpy.data.materials)
def rgb(m):
 def srgb(x):return 1.055*x**(1/2.4)-.055 if x>.0031308 else 12.92*x
 return [round(srgb(x)*255) for x in m.diffuse_color[:3]]
# Keep the high resolution pec surface, with a lighter head and clean rounded silhouettes.
for o in s.objects:
 if o.type!='MESH':continue
 for mod in o.modifiers:
  if mod.type=='SUBSURF':
   mod.levels=1 if o.get('muscle_group') or o.name.startswith(('Arm.','Biceps.','Brachialis.','Rib cage','Rectus abdominis','Forearm.','Shorts','Neck','Thigh.','Calf.','Palm.','Fingers ','Thumb.')) else 0
 if o.name=='Head' or o.name.startswith(('Helix.','Eye.','Gaze.')):
  d=o.modifiers.new('Simplify','DECIMATE')
  d.ratio=.135 if o.name=='Head' else .45
bpy.context.view_layer.update()
deps=bpy.context.evaluated_depsgraph_get()
out=[];buf=bytearray();nV=0;nF=0
def save(typ,x):buf.extend(array(typ,x).tobytes())
sizes={}
names=[]
for o in s.objects:
 if o.type!='MESH':continue
 names.append(o.name)
 bone=o.parent_bone or (o.parent.parent_bone if o.parent else '')
 mid={'chest':1,'shoulders':2,'triceps':3}.get(o.get('muscle_group'),0)
 weight=1
 for prefix,factor in [('Posterior deltoid',.29),('Middle deltoid',.61),('Shoulders',.79)]:
  if o.name.startswith(prefix):weight=factor
 b=bones.index(bone);ev=o.evaluated_get(deps); m=ev.data
 M=tf(bone).inverted() @ ev.matrix_world
 N=M.to_3x3().inverted().transposed()
 count=len(m.vertices);st=len(buf)
 # Base xyz, delta-encoded
 points=[M @ v.co for v in m.vertices]
 for dim in range(3):
  x=[0]+[round(p[dim]*14000) for p in points];save('h',(v-u for u,v in zip(x,x[1:])))
 if mid==1:
  ds=o.data.shape_keys.key_blocks
  delta=[M.to_3x3() @ (v.co-u.co) for v,u in zip(ds[1].data,ds[0].data)]
  for dim in range(3):save('h',(round(p[dim]*24000) for p in delta))
 normals=[(N @ v.normal).normalized() for v in m.vertices]
 for dim in range(3):save('b',(round(p[dim]*127) for p in normals))
 # Vertices share one surface palette.
 palette=[mats.index(ma.original) for ma in m.materials]
 colors=[palette[0]]*count
 if len(palette)>1:
  for f in m.polygons:
   for k in f.vertices:colors[k]=palette[f.material_index]
 save('B',colors)
 vals=[0]*count
 if m.uv_layers.active:
  uv=m.uv_layers.active.data
  for li,l in enumerate(m.loops):vals[l.vertex_index]=round(uv[li].uv.y*2048)
 save('h',vals)
 m.calc_loop_triangles()
 flat=[k for f in m.loop_triangles for k in f.vertices]
 save('h',(v-u for u,v in zip([0]+flat,flat)))
 out.append([count,len(flat),b,mid,weight])
 nV+=count;nF+=len(flat)//3
 typ=o.active_material.name
 sizes[typ]=sizes.get(typ,0)+len(gzip.compress(buf[st:]))
hdr=json.dumps([nV,nF,[rgb(m) for m in mats],out],separators=(',',':')).encode()
binary=struct.pack('<I',len(hdr))+hdr+array('f',poses).tobytes()+buf
raw=gzip.compress(binary,compresslevel=8,mtime=0)
print('LARGEST',sorted(sizes.items(),key=lambda x:-x[1])[:9],flush=True)
print('SIZE',nV,nF,len(binary),len(raw),len(base64.b64encode(raw)),flush=True)
(r/'asset.b64').write_bytes(base64.b64encode(raw))
(r/"names.json").write_text(json.dumps(names,ensure_ascii=False,separators=(",",":")), encoding="utf-8")
print(f"Exported {len(names)} meshes to {r}")
