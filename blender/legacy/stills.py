from pathlib import Path
legacy_output = Path(__file__).resolve().parent / "build"
legacy_output.mkdir(parents=True,exist_ok=True)
import bpy
s=bpy.context.scene
s.render.use_persistent_data=True
for i,f,w,h,na in [(2,49,1296,960,'Chest'),(1,23,1260,1088,'Lower'),(3,85,1260,1144,'Press')]:
 s.camera=next(o for o in s.objects if o.type=='CAMERA' and o.name.startswith('%02d '%i))
 s.render.resolution_x=w;s.render.resolution_y=h;s.render.resolution_percentage=100
 s.cycles.samples=84 if i==2 else 68
 s.frame_set(f)
 s.render.filepath=str(legacy_output) + '/Press-'+na+'.png'
 bpy.ops.render.render(write_still=True)
