from pathlib import Path
legacy_output = Path(__file__).resolve().parent.parent / "build"
legacy_output.mkdir(parents=True,exist_ok=True)
import bpy, math
from pathlib import Path
cs=bpy.context.scene
prev=cs.camera
c=prev.copy();c.data=prev.data.copy()
c.name=c.data.name='04   /   Side view';prev.users_collection[0].objects.link(c);cs.camera=c
exec((Path(__file__).parent/'render.py').read_text())
for name,(v,k,f) in colors.items():
 m=bpy.data.materials[name]
 for i in range(91):
  u=activity(i)[k]*f
  m.diffuse_color=(.004+.063*u**3,.008+.51*u**2,.071+.92*u**1.25,1)
  m.keyframe_insert(data_path='diffuse_color',frame=i+1)
 m.animation_data.action.name='Viewport • '+m.name.split('/')[-1].strip()
s.render.resolution_x=1280;s.render.resolution_y=960;cam['height_px']=960
s.render.filepath='//renders/DumbbellPress_';s.render.use_persistent_data=False
s.cycles.samples=64;s.cycles.max_bounces=2;s.cycles.use_adaptive_sampling=True
s.cycles.adaptive_threshold=.035;s.cycles.adaptive_min_samples=12
s.render.image_settings.compression=26
s.frame_set(65)
for area in bpy.context.screen.areas:
 if area.type=='VIEW_3D':
  sp=area.spaces.active
  sp.shading.type='SOLID';sp.shading.color_type='MATERIAL';sp.shading.light='STUDIO';sp.shading.studio_light='paint.sl'
  sp.shading.background_type='VIEWPORT';sp.shading.background_color=(.003,.011,.03)
  sp.overlay.show_overlays=False
  r=sp.region_3d;r.view_rotation=cam.rotation_euler.to_quaternion();r.view_location=Vector((0,.143,.667));r.view_distance=2.5;r.view_perspective='CAMERA';r.view_camera_zoom=7.5
t=bpy.data.texts['Start here'];t.clear()
t.write("""DUMBBELL BENCH PRESS
Side view with simulated muscle activation

Press Space to play one three-second rep on a loop. The initial frame is mid-press. Use the timeline markers to compare the bottom position with lockout. The active orthographic camera sits at bench height relative to the framing center, 24 degrees toward the head from a strict side view. Both weights move through the same vertical distance on screen.

BRIGHTNESS
The blue muscles have independent illustrative curves for the chest, front deltoids and triceps. The model shows a controlled descent, a short pause and a stronger push. This is an illustration of relative effort. The curves are authored for this animation and do not represent recordings from a lifter.

EDITING
Each highlighted material contains an animated Value node called Relative activation. The curve drives the lit surface in Cycles. To edit the render, open the Shader Editor and select that node. Solid mode uses separate material color keyframes as a lightweight preview. The GIF adds the labels, three indicators and a soft glow in postproduction.

The three previous cameras are also available in the Studio collection. The muscle meshes retain their group, role and side properties. The armature drives the arms, hands and weights. Both chest meshes have an animated Contract shape key. Textures are packed into this file.
""")
s['notes']='Side view with animated muscle intensity. See Start here in the Text Editor.'
bpy.context.preferences.filepaths.save_version=0
bpy.ops.wm.save_as_mainfile(filepath=str(legacy_output) + '/DumbbellPress-Activation.blend',compress=True)
