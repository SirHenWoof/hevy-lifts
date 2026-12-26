from pathlib import Path
legacy_output = Path(__file__).resolve().parent / "build"
legacy_output.mkdir(parents=True,exist_ok=True)
cams=[]
for a,na in [(0,'01   /   Lower'),(1,'02   /   Chest'),(2,'03   /   Press')]:
 arranged(a)
 c=cam.copy();c.data=cam.data.copy()
 c.name=na;c.data.name=na;c['height_px']=sc.render.resolution_y;studio.objects.link(c);cams.append(c)
bpy.data.objects.remove(cam,do_unlink=True)
cam=sc.camera=cams[0];ca=cam.data
sc.render.resolution_x=1280;sc.render.resolution_y=1104
sc.cycles.samples=80;sc.cycles.max_bounces=2;sc.cycles.use_adaptive_sampling=True;sc.cycles.adaptive_threshold=.035;sc.cycles.adaptive_min_samples=14
sc.cycles.sample_clamp_indirect=1.5
sc.cycles.blur_glossy=1
sc.cycles.pixel_filter_type='BLACKMAN_HARRIS';sc.cycles.filter_width=1.8
sc.render.use_persistent_data=False
for fm in fiber_mats.values():
 for nm in fm.node_tree.nodes:
  if nm.type=='TEX_IMAGE' and nm.image!=atlas['Relief']:fm.node_tree.nodes.active=nm
# Correct viewport angle and show packed texture maps.
for area in bpy.context.screen.areas:
 if area.type=='VIEW_3D':
  sp=area.spaces.active;sp.shading.type='SOLID';sp.shading.color_type='TEXTURE';sp.shading.studio_light='paint.sl';sp.shading.show_cavity=True;sp.shading.cavity_type='BOTH';sp.shading.curvature_ridge_factor=.38;sp.shading.curvature_valley_factor=.75;sp.overlay.show_overlays=False
  sp.shading.background_type='VIEWPORT';sp.shading.background_color=(.005,.011,.021)
  r=sp.region_3d;r.view_rotation=cam.rotation_euler.to_quaternion();r.view_location=(0,.049,.458);r.view_distance=2.3;r.view_perspective='ORTHO'
sc.sync_mode='FRAME_DROP'
rig['motion']='Dumbbell Bench Press';rig['timing']='Frames 1 to 90 at 30 fps'
sc['notes']='See Start here in the Text Editor.'
bpy.data.texts.new('Start here').write('''DUMBBELL PRESS    /    Anatomical illustration
One three-second repetition. Space plays the animation. Drag the timeline to inspect it. Use the middle mouse button to orbit.

VIEWS
The three cameras are in the Studio collection. Select one in the Outliner and choose View > Cameras > Set Active Object as Camera. The reference frames are 23 during the descent, 49 for the chest detail, and 85 as the dumbbells come back up.

MUSCLE TARGETS
The Muscle targets collection contains named left and right surfaces. Chest is the primary target, colored deep blue. The deltoids and triceps are shown in a lighter blue. Each pickable object carries four custom properties shared with the GLB. Use muscle_group for grouping, role for primary/secondary, side for the anatomical left or right, and exercise for the animation identifier.

RIG
The motion collection contains the animated shoulder, elbow and grip chains. The dumbbells follow the hands. Each pectoral has its own animated Contract shape key. The head, trunk and lower body stay in a fixed bench position. Muscle fibers use UVs aligned to each mesh and packed color and normal maps.

The forms and contraction are illustrative. The colors show assigned muscle groups, not measured activity. All geometry and textures are self-contained.
''')
sc.frame_set(23)
bpy.ops.object.select_all(action='DESELECT');bpy.context.view_layer.objects.active=bpy.data.objects['Chest.L']
bpy.context.preferences.filepaths.save_version=0
bpy.ops.wm.save_as_mainfile(filepath=str(legacy_output) + '/DumbbellPress-Anatomy.blend',compress=True)
