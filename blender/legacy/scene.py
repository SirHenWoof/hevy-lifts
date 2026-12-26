from pathlib import Path
legacy_output = Path(__file__).resolve().parent / "build"
legacy_output.mkdir(parents=True,exist_ok=True)
import bpy,math,sys,os
from mathutils import Matrix as M, Vector as V, Quaternion as Q
from math import sin,cos,pi,sqrt
dpath=os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0,dpath)
bpy.ops.wm.read_factory_settings(use_empty=True)
sc=bpy.context.scene
def collect(name):
 c=bpy.data.collections.new(name);sc.collection.children.link(c);return c
tor=collect('01   /   Athlete'); select=collect('02   /   Muscle targets'); lower=collect('03   /   Kit'); arms=collect('04   /   Arms and hands'); rigs=collect('05   /   Motion'); studio=collect('08   /   Studio')
def mat(name,c,r=.45,m=0):
 a=bpy.data.materials.new(name); a.use_nodes=True
 b=a.node_tree.nodes.get('Principled BSDF')
 a.diffuse_color=(*c,1);b.inputs['Base Color'].default_value=(*c,1);b.inputs['Roughness'].default_value=r;b.inputs['Metallic'].default_value=m
 return a
pearl=mat('Porcelain  /  inactive',(.50,.585,.68),.39,.09)
grey=mat('Silver  /  joints',(.34,.415,.51),.47,.06)
shadow=mat('Slate  /  seams',(.13,.18,.25))
chest=mat('01  /  Chest  •  primary',(.003,.115,.80),.29,.14)
assist=mat('02  /  Shoulders  •  secondary',(.055,.52,.75),.39,.09)
tri=mat('03  /  Triceps  •  secondary',(.055,.52,.75),.39,.09)
short=mat('Compression  /  midnight',(.019,.038,.078),.6)
trim=mat('Hem  /  indigo',(.051,.11,.207),.48)
shoe=mat('Footwear  /  ice',(.655,.74,.83),.55)
sole=mat('Sole  /  ink',(.018,.04,.073),.6)
dark=mat('Platform',(.003,.006,.014),.65)
I=M.Identity(4); mx=lambda v:M.Translation(V(v))
def frame(a,b,front=(0,0,1)):
 a=V(a); y=(V(b)-a).normalized(); x=y.cross(V(front)).normalized(); z=x.cross(y)
 f=M((x,y,z)).transposed().to_4x4();f.translation=a;return f
def mesh(name,pts,faces,ma,grp,tf=I):
 m=bpy.data.meshes.new(name);m.from_pydata(pts,[],faces);m.update();o=bpy.data.objects.new(name,m);grp.objects.link(o);o.matrix_world=tf
 o.data.materials.append(ma)
 for p in o.data.polygons:p.use_smooth=True
 return o
# Surface built of shaped cross sections along a longitudinal axis.
def loft(name,l,ma,grp=tor,tf=I,power=1,n=20,sub=2,delta=None):
 pts=[];faces=[]
 for j,r in enumerate(l):
  y,w,h,*offs=r;x,z=offs or [0,0]
  for i in range(n):
   t=i*2*pi/n
   u=math.copysign(abs(cos(t))**power,cos(t));v=math.copysign(abs(sin(t))**power,sin(t))
   p=[x+u*w,y,z+v*h]
   if delta:p=delta(p,t,j)
   pts.append(p)
   if j>0:
    a=(j-1)*n+i;b=(j-1)*n+(i+1)%n;faces.append((a,a+n,b+n,b))
 faces.append(tuple(range(n)));faces.append(tuple(range(len(pts)-1,len(pts)-n-1,-1)))
 o=mesh(name,pts,faces,ma,grp,tf)
 if sub:
  mod=o.modifiers.new('Contour','SUBSURF');mod.levels=sub;mod.render_levels=sub
 return o
def orb(name,pos,r,ma,g=tor,T=I,tilt=0,n=16):
 x,y,z=r;T=T@mx(pos)@M.Rotation(tilt,4,'Z')
 return loft(name,[(sin(a)*y,cos(a)*x,cos(a)*z) for a in [(-.5+(i+.5)/9)*pi for i in range(9)]],ma,g,T,n=n,sub=1)
def target(o,group,side,role):
 o['muscle_group']=group;o['side']=side;o['role']=role;o['exercise']='dumbbell_bench_press';return o
def tape(name,a,b,rad,ma,g,T=I):
 f=frame(a,b,(0,0,1) if abs((V(a)-V(b)).normalized().z)<.95 else (0,1,0))
 l=(V(a)-V(b)).length
 return loft(name,[(-rad*.8,rad*.25,rad*.25),(0,rad,rad),(l,rad,rad),(l+rad*.8,rad*.25,rad*.25)],ma,g,T@f,n=10,sub=1)
# torso and head
loft('Torso',[(y,w,h,0,z) for y,w,h,z in [
 (-.368,.086,.046,.567),(-.341,.143,.084,.567),(-.296,.19,.102,.568),(-.24,.196,.115,.573),(-.166,.174,.121,.586),(-.096,.165,.115,.589),(-.015,.148,.101,.578),(.078,.132,.082,.561),(.139,.133,.083,.555),(.199,.152,.097,.56),(.27,.141,.096,.566),(.305,.099,.075,.566)]],pearl,power=.9,n=36)
loft('Neck',[(-.463,.058,.059,0,.573),(-.381,.053,.062,0,.57),(-.344,.071,.077,0,.562),(-.289,.101,.08,0,.558)],pearl)
def face(p,t,j):
 # a smooth, unmarked faceted mask, with a nose and chin profile
 p[2]+=[0,0,0,.003,.008,.025,.009,.004,0,0][j]*max(0,sin(t))**25
 return p
loft('Head',[(y,w,h,0,z) for y,w,h,z in [(-.65,.012,.025,.565),(-.64,.045,.067,.567),(-.61,.075,.088,.572),(-.566,.086,.101,.571),(-.526,.081,.101,.569),(-.496,.072,.091,.57),(-.466,.068,.085,.567),(-.445,.062,.066,.586),(-.425,.042,.045,.61),(-.418,.018,.021,.628)]],pearl,power=.90,n=44,delta=face)
for sg,side in [(-1,'R'),(1,'L')]:
 orb('Ear.'+side,(sg*.076,-.511,.559),(.013,.029,.018),pearl)
 orb('Trapezius.'+side,(sg*.107,-.318,.574),(.104,.035,.062),pearl,tilt=sg*.305)
 # each chest is a separate pickable surface
 o=loft('Chest.'+side,[(y,w,h,sg*x,z) for y,x,w,h,z in [
 (-.345,.103,.027,.008,.637),(-.317,.095,.069,.021,.654),(-.274,.093,.088,.043,.666),(-.22,.088,.086,.052,.673),(-.17,.084,.079,.046,.679),(-.144,.077,.075,.037,.682),(-.132,.066,.05,.019,.686),(-.132,.06,.024,.008,.686)]],chest,select,power=.78,n=28)
 target(o,'chest',side,'primary')
 for j,(y,z,w,h) in enumerate([(-.091,.691,.049,.035),(-.024,.668,.05,.039),(.044,.639,.048,.037),(.11,.624,.046,.035)]):
  orb('Abdomen %d.'%(j+1)+side,(sg*(w+.003),y,z),(w,.041 if j<3 else .053,h*.55),pearl,tilt=-sg*.085)
 # tapered obliques
 orb('Oblique.'+side,(sg*.113,-.014,.612),(.036,.122,.05),pearl,tilt=sg*.22)
 for j in range(3):orb('Serratus %d.'%j+side,(sg*(.138-j*.006),-.12+.032*j,.63-.007*j),(.025,.045,.023),pearl,tilt=-sg*.63)
# wardrobe 
loft('Shorts',[(y,w,h,0,z) for y,w,h,z in [(.14,.136,.089,.557),(.169,.15,.099,.56),(.218,.163,.109,.564),(.31,.176,.114,.57),(.356,.16,.107,.578),(.427,.107,.075,.595),(.452,.055,.045,.6)]],short,lower,power=.8)
loft('Waistband',[(y,w,h,0,.558) for y,w,h in [(.13,.135,.088),(.132,.144,.094),(.154,.149,.1),(.161,.15,.099)]],trim,lower,power=.86,sub=1)
for sg,side in [(-1,'R'),(1,'L')]:
 hip=(sg*.099,.313,.566); k=(sg*.252,.722,.504); ankle=(sg*.288,.70,.105)
 thigh=frame(hip,k);ll=(V(k)-V(hip)).length
 loft('Thigh.'+side,[(-.03,.078,.082),(.06,.102,.102),(.185,.097,.104),(.27,.087,.088),(.37,.064,.072),(ll,.06,.062),(ll+.032,.042,.051)],pearl,tor,thigh)
 loft('Shorts.'+side,[(-.06,.078,.078),(-.015,.104,.111),(.075,.113,.12),(.197,.105,.109),(.222,.104,.107)],short,lower,thigh,.94)
 loft('Hem.'+side,[(.207,.105,.109),(.221,.105,.109),(.224,.102,.105)],trim,lower,thigh,n=24,sub=1)
 orb('Knee.'+side,k,(.062,.073,.063),pearl)
 calf=frame(k,ankle,(0,1,0));L=(V(k)-V(ankle)).length
 loft('Shin.'+side,[(-.027,.048,.055),(.01,.058,.067),(.055,.06,.064),(.103,.066,.073,0,-.012),(.165,.065,.065,0,-.015),(.26,.042,.047,0,-.009),(.34,.034,.039),(L,.033,.04)],pearl,tor,calf)
 loft('Sock.'+side,[(.24,.048,.054,0,-.008),(.246,.049,.056,0,-.008),(.29,.044,.05,0,-.005),(.355,.036,.042),(L+.027,.037,.042)],grey,lower,calf)
 foot=mx((ankle[0],ankle[1],0))@M.Rotation(-sg*.23,4,'Z')
 loft('Trainer.'+side,[(y,w,h,0,z) for y,w,h,z in [(-.081,.028,.032,.06),(-.065,.048,.051,.07),(-.041,.05,.053,.074),(.022,.049,.055,.072),(.068,.055,.04,.064),(.135,.063,.037,.055),(.195,.061,.027,.047),(.223,.034,.02,.044),(.231,.02,.008,.038)]],shoe,lower,foot,.8)
 loft('Sole.'+side,[(y,w,.014,0,z) for y,w,z in [(-.09,.016,.024),(-.08,.046,.018),(-.04,.055,.014),(.04,.052,.014),(.14,.069,.014),(.208,.061,.019),(.24,.014,.026)]],sole,lower,foot,.42,n=22)
 for j in range(4):
  y=.037+.019*j;z=.121-j*.008
  tape('Lace.'+side,(-.029,y,z),(.029,y+.006,z),.0038,trim,lower,foot)
from equipment import build_equipment
left,right=build_equipment()
sc.collection.children['Bench'].name='06   /   Bench'
sc.collection.children['Dumbbells'].name='07   /   Dumbbells'
# Skeletal forward kinematics. Directions change, segment lengths never do.
def pose(s,u):
 p=V((s*.189,-.282,.583))
 a=.525+.29*u
 e=-.25+1.59*u
 h=V((s*cos(a)*cos(e),sin(a)*cos(e),sin(e)))
 f=V((-s*(.218*u+.015),-.048*u+.01,1)).normalized()
 elbow=p+h*.322;grip=elbow+f*.352
 arm=frame(p,elbow,f); fore=frame(elbow,grip,-h)
 wrist=mx(grip)@M.Rotation(s*(.24-.11*u),4,'Z')
 return arm,fore,wrist
rigdata=bpy.data.armatures.new('Press skeleton')
rig=bpy.data.objects.new('Press controls',rigdata);rigs.objects.link(rig)
rigdata.display_type='STICK';bpy.context.view_layer.objects.active=rig;rig.select_set(True)
bpy.ops.object.mode_set(mode='EDIT')
a0s={}
for sg,side in [(-1,'R'),(1,'L')]:
 arm,fore,hand=pose(sg,0)
 parent=None
 for n,m,l in zip(['Upper arm.','Forearm.','Hand.'],[arm,fore,hand],[.322,.352,.056]):
  b=rigdata.edit_bones.new(n+side);b.head=m.translation;b.tail=m@V((0,l,0));b.align_roll(m.to_3x3().col[2]);b.parent=parent;b.use_connect=(parent is not None);parent=b;a0s[n+side]=m
bpy.ops.object.mode_set(mode='OBJECT')
def attach(o,bname):
 b=rigdata.bones[bname]
 m=o.matrix_world.copy()
 o.parent=rig;o.parent_type='BONE';o.parent_bone=bname
 o.matrix_parent_inverse=I;o.matrix_basis=(b.matrix_local@mx((0,b.length,0))).inverted()@m
 return o
for sg,side,db in [(-1,'R',right),(1,'L',left)]:
 A,F,H=pose(sg,0)
 def up(obj):return attach(obj,'Upper arm.'+side)
 def low(obj):return attach(obj,'Forearm.'+side)
 def palm(obj):return attach(obj,'Hand.'+side)
 up(loft('Arm.'+side,[(-.047,.04,.036),(-.018,.069,.07),(.038,.08,.078),(.131,.064,.065),(.193,.064,.066),(.242,.06,.058),(.291,.044,.043),(.324,.046,.049),(.348,.033,.033)],pearl,arms,A,n=24))
 cap=up(loft('Shoulders.'+side,[(-.081,.024,.02),(-.062,.06,.059),(-.017,.087,.087),(.035,.089,.09),(.078,.083,.081),(.103,.066,.066),(.129,.032,.033)],assist,select,A,n=24))
 target(cap,'shoulders',side,'secondary')
 up(orb('Biceps.'+side,(0,.174,.036),(.056,.11,.042),pearl,arms,A))
 o=up(loft('Triceps.'+side,[(y,w,h,0,z) for y,w,h,z in [(.04,.031,.021,-.04),(.089,.05,.037,-.042),(.154,.065,.041,-.044),(.204,.061,.039,-.041),(.255,.05,.027,-.036),(.30,.031,.017,-.029),(.321,.01,.009,-.029)]],tri,select,A,n=22))
 target(o,'triceps',side,'secondary')
 low(loft('Forearm.'+side,[(-.047,.016,.016),(-.03,.045,.04),(.018,.047,.044),(.074,.062,.056),(.124,.055,.052),(.206,.043,.04),(.262,.036,.032),(.289,.037,.03),(.313,.037,.026)],pearl,arms,F,n=22))
 low(loft('Wrist wrap.'+side,[(.244,.04,.037),(.249,.042,.038),(.274,.04,.035),(.284,.037,.035)],trim,lower,F,sub=1))
 palm(orb('Palm.'+side,(0,-.012,-.034),(.048,.03,.05),pearl,arms,H))
 for j in range(4):
  xx=sg*(-.034+.022*j)
  palm(loft('Fingers %i.'%j+side,[(-.042,.007,.01,xx,-.019),(-.032,.0115,.024,xx,-.008),(-.024,.0115,.022,xx,.011),(-.005,.0115,.013,xx,.024),(.016,.0115,.012,xx,.021),(.028,.011,.013,xx,.009),(.026,.008,.009,xx,-.01)],pearl,arms,H,n=12))
 palm(orb('Thumb.'+side,(-sg*.033,.019,-.018),(.016,.016,.038),pearl,arms,H,tilt=-sg*.51))
 db.matrix_world=H;palm(db)
# One continuous working rep, top to bottom to top. The closing key is one frame past the preview.
sc.render.fps=30;sc.frame_start=1;sc.frame_end=90
for i in range(0,91,2):
 t=i/90
 if t<.52:u=.5+.5*cos(pi*t/.52)
 elif t<.59:u=0
 elif t<.958:u=.5-.5*cos(pi*(t-.59)/.368)
 else:u=1
 for sg,side in [(-1,'R'),(1,'L')]:
  for n,m in zip(['Upper arm.','Forearm.','Hand.'],pose(sg,u)):
   b=rig.pose.bones[n+side];qprev=b.rotation_quaternion.copy()
   b.matrix=m;b.rotation_mode='QUATERNION';q=b.rotation_quaternion
   if q.dot(qprev)<0:q.negate()
   b.keyframe_insert('rotation_quaternion',frame=i+1,group=b.name)
   bpy.context.view_layer.update()
rig.animation_data.action.name='Dumbbell Bench Press'
for f,t in [(1,'Top'),(48,'Bottom'),(54,'Press'),(87,'Finish')]:sc.timeline_markers.new(t,frame=f)
sc.frame_set(43);bpy.context.view_layer.update()
for s in ['L','R']:
 print('rest',s,a0s['Hand.'+s].translation,'at bottom',bpy.data.objects['Dumbbell.'+s].matrix_world.translation)
# stage
floor=mesh('Studio floor',[(-15,-15,0),(15,-15,0),(15,15,0),(-15,15,0)],[(0,1,2,3)],dark,studio)
sc.world=bpy.data.worlds.new('Night');sc.world.use_nodes=True;back=sc.world.node_tree.nodes['Background'];back.inputs[0].default_value=(.12,.153,.22,1);back.inputs[1].default_value=.47
def point(ob,loc,look):
 ob.location=loc;ob.rotation_euler=(V(look)-V(loc)).to_track_quat('-Z','Y').to_euler()
def light(name,loc,pow,size,col):
 l=bpy.data.lights.new(name,'AREA');l.energy=pow;l.shape='DISK';l.size=size;l.color=col
 o=bpy.data.objects.new(name,l);studio.objects.link(o);point(o,loc,(0,0,.56))
light('Softbox',(1,-1.5,3),105,2.3,(.87,.94,1))
light('Fill',(-1,1.2,2.8),96,2,(.79,.9,1))
light('Rim',(-1.7,-.65,1.2),48,1.3,(.21,.53,1))
light('Kick',(1.36,1.3,1.5),40,1,(.49,.65,1))
ca=bpy.data.cameras.new('Studio');ca.type='ORTHO';ca.ortho_scale=2.28
cam=bpy.data.objects.new('Camera',ca);studio.objects.link(cam);sc.camera=cam
point(cam,(2.5,-1.45,3.38),(0,.104,.59))
sc.render.engine='CYCLES';sc.view_layers[0].cycles.use_denoising=False;sc.cycles.use_denoising=False;sc.cycles.samples=20;sc.cycles.max_bounces=3
sc.render.resolution_x=1080;sc.render.resolution_y=810;sc.render.resolution_percentage=100
sc.view_settings.view_transform='AgX';sc.view_settings.look='AgX - Medium High Contrast'
sc.render.film_transparent=False;sc.render.image_settings.file_format='PNG';sc.render.filepath='//renders/press_'
for area in bpy.context.screen.areas:
 if area.type=='VIEW_3D':
  sp=area.spaces.active;sp.shading.type='SOLID';sp.shading.color_type='MATERIAL';sp.shading.studio_light='paint.sl';sp.shading.show_cavity=True;sp.shading.cavity_type='BOTH';sp.shading.curvature_ridge_factor=.55;sp.shading.curvature_valley_factor=.75;sp.overlay.show_overlays=False
  r=sp.region_3d;r.view_rotation=cam.rotation_euler.to_quaternion();r.view_location=(0,.09,.565);r.view_distance=2.28;r.view_perspective='ORTHO'
sc.sync_mode='FRAME_DROP'
rig['motion']='Dumbbell Bench Press'
rig['timing']='Frames 1 to 90 at 30 fps. One continuous rep.'
sc['notes']='See Start here in the Text Editor.'
bpy.data.texts.new('Start here').write('''DUMBBELL PRESS   /   MOTION STUDY
One illustrative rep at 30 fps, three seconds per loop.

PLAY
Press Space in the 3D Viewport. Scrub the timeline to check the bottom position around frame 48. Drag with the middle mouse button to orbit. Numpad 0 toggles the camera.

EDIT
The two shoulder / elbow / grip chains are under 05 / Motion. Select Press controls and turn on overlays with Shift Alt Z before using Pose Mode. The action is called Dumbbell Bench Press. The dumbbells follow the hands.

TARGETS
Under 02 / Muscle targets, each side has a separate target object. Blue indicates the primary group, chest. Cyan indicates the secondary groups, shoulders and triceps. These are exercise labels, not measurements of muscle activity.

EXPORT
The accompanying GLB excludes the studio. To re-export, select the athlete, control skeleton and equipment. File > Export > glTF 2.0. Choose GLB, Selected Objects, Apply Modifiers, Custom Properties, Animation > Active Actions merged, sampling enabled. Mesh metadata in glTF extras includes muscle_group, role, side and exercise. Use muscle_group to select both sides by tapping either one.

This is an original stylized prototype. No external textures, accounts or plug-ins are needed.
''')
bpy.context.preferences.filepaths.save_version=0
bpy.ops.object.select_all(action='DESELECT');bpy.context.view_layer.objects.active=bpy.data.objects['Chest.L']
if 'final' in sys.argv:
 bpy.ops.wm.save_as_mainfile(filepath=str(legacy_output) + '/DumbbellPress.blend',compress=True)
 for o in sc.objects:
  if o.name not in studio.objects:o.select_set(True)
 bpy.ops.export_scene.gltf(filepath=str(legacy_output) + '/DumbbellPress.glb',export_format='GLB',use_selection=True,export_animations=True,export_frame_range=True,export_extras=True,export_nla_strips_merged_animation_name='Dumbbell Bench Press',export_animation_mode='ACTIVE_ACTIONS',export_force_sampling=True,export_apply=True)
else:
 sc.render.resolution_percentage=78;sc.cycles.samples=5
 for i in [43,1]:
  sc.frame_set(i)
  sc.render.filepath=dpath+'/test%d.png'%i
  bpy.ops.render.render(write_still=True)
