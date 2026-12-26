from pathlib import Path
legacy_output = Path(__file__).resolve().parent / "build"
legacy_output.mkdir(parents=True,exist_ok=True)
import bpy,os
sc=bpy.context.scene
studio=bpy.data.collections['08   /   Studio']
print('PACKED',[(i.name,i.size[:],bool(i.packed_file)) for i in bpy.data.images],flush=True)
bpy.ops.object.select_all(action='DESELECT')
for o in sc.objects:
 if o.name not in studio.objects:
  o.select_set(True)
  if o.type=='MESH':
   for md in o.modifiers:
    if md.type=='SUBSURF':md.levels=min(md.levels,1);md.render_levels=md.levels
bpy.context.view_layer.update()
dep=bpy.context.evaluated_depsgraph_get()
pairs=[]
for o in list(bpy.context.selected_objects):
 if o.type=='MESH' and len(o.modifiers)>0 and not o.data.shape_keys:
  new=bpy.data.meshes.new_from_object(o.evaluated_get(dep),preserve_all_data_layers=True,depsgraph=dep)
  pairs.append((o,new))
for o,new in pairs:o.modifiers.clear();o.data=new
print('surface',len(pairs),'triangles',sum(sum(len(p.vertices)-2 for p in o.data.polygons) for o in sc.objects if o.type=='MESH'))
bpy.context.view_layer.update()
bpy.ops.export_scene.gltf(filepath=str(legacy_output) + '/DumbbellPress-Anatomy.glb',export_format='GLB',use_selection=True,export_animations=True,export_frame_range=True,export_extras=True,export_nla_strips_merged_animation_name='Dumbbell Bench Press',export_animation_mode='ACTIVE_ACTIONS',export_force_sampling=True,export_apply=False,export_morph=True,export_morph_normal=True)
