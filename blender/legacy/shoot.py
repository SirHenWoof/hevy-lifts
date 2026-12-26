import bpy,sys,os
sc=bpy.context.scene
sc.render.engine='CYCLES'
sc.cycles.samples=6;sc.cycles.max_bounces=2
sc.cycles.use_adaptive_sampling=False;sc.cycles.use_denoising=False
sc.render.use_persistent_data=True
sc.render.resolution_x=800;sc.render.resolution_y=600
sc.render.filepath=os.path.join(os.path.dirname(os.path.abspath(__file__)), 'shot')+'/rep_'
sc.frame_start=1;sc.frame_end=47;sc.frame_step=2
bpy.ops.render.render(animation=True)
