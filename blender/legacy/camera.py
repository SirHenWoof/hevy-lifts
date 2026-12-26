def framing(loc,targ,scale,roll=0,aspect=1.125):
 point(cam,loc,targ)
 cam.rotation_euler.rotate_axis('Z',math.radians(roll))
 ca.ortho_scale=scale
 sc.render.resolution_x=1440;sc.render.resolution_y=round(1440/aspect)
def alt(i):
 if i==0:framing((1.8,1.3,3.6),(0,.098,.574),2.16,-5)
 if i==1:framing((2.6,.95,2.39),(0,.078,.568),2.10,0)
 if i==2:framing((.48,.76,4.1),(0,-.203,.638),1.5,12,1.13)
 if i==3:framing((2.5,-1.13,2.24),(0,.03,.49),2.16,2,1.18)
 if i==4:framing((0,-.14,3),(0,-.232,.63),1.54,0,1.39)
 if i==5:framing((1.9,.51,3.4),(0,-.04,.639),1.78,-7)
if 'testangles' in sys.argv:
 sc.cycles.samples=9;sc.cycles.max_bounces=1
 sc.render.resolution_percentage=46
 for n,f in enumerate([49,85,49,80,49,26]):
  alt(n);sc.frame_set(f)
  sc.render.filepath=dpath+'/angle%d.png'%n;bpy.ops.render.render(write_still=True)
if 'qualitytest' in sys.argv:
 sc.cycles.samples=46;sc.cycles.max_bounces=1;sc.render.resolution_percentage=63
 alt(4);sc.frame_set(48);sc.render.filepath=dpath+'/quality.png';bpy.ops.render.render(write_still=True)
def arranged(a):
 if a==0:framing((2.5,-1.40,3.94),(0,.049,.458),2.075,0,1.158)
 if a==1:framing((0,.20,3.9),(0,-.222,.65),1.394,0,1.35)
 if a==2:framing((2.45,1.59,2.25),(0,.100,.596),2.14,0,1.103)
 if a==3:framing((1.18,.96,3.41),(0,-.16,.61),1.53,0,1.04)
 if a==4:framing((2.71,-.897,2.5),(0,.045,.59),2.098,0,1.17)
if 'test2' in sys.argv:
 sc.cycles.samples=14;sc.cycles.max_bounces=1;sc.render.resolution_percentage=52
 for a,f in [(1,48),(0,22),(2,86),(3,48),(4,86)]:
  arranged(a);sc.frame_set(f)
  sc.render.filepath=dpath+'/testb%d.png'%a;bpy.ops.render.render(write_still=True)
