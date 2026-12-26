from pathlib import Path
exec((Path(__file__).parent/'active.py').read_text())
setup(-24,0.,1.979,.143,.667)
# Fill from the head of the bench to show the far forearm and the pecs.
ld=bpy.data.lights.new('Profile fill','AREA');ld.energy=36;ld.shape='DISK';ld.size=1.75;ld.color=(.83,.90,1.)
lo=bpy.data.objects.new('Profile fill',ld);cam.users_collection[0].objects.link(lo)
lo.location=Vector((.1,-2.13,1.09));lo.rotation_euler=(Vector((0,-.15,.85))-lo.location).to_track_quat('-Z','Y').to_euler()
def verify():
 report=[]
 for i in range(60):
  pose(i)
  bpy.context.view_layer.update()
  d=[bpy.data.objects['Dumbbell.'+p].matrix_world.translation for p in ['L','R']]
  e=[bpy.data.objects['Press controls'].pose.bones['Forearm.'+p].head.copy() for p in ['L','R']]
  xy=lambda p: [round(x,6) for x in project(s,cam,p)[:2]]
  d,e=list(map(xy,d)),list(map(xy,e))
  assert abs(d[0][1]-d[1][1])<.00001 and abs(e[0][1]-e[1][1])<.00001
  rgb=[colors['Fascicles  /  '+m][0].default_value for m in ['Pectoralis major','Deltoid','Triceps brachii']]
  assert max(abs(x-y) for x,y in zip(rgb,activity(i*1.5)))<.004,(i,rgb,activity(i*1.5))
  report.append({'i':i,'grip':d,'elbow':e,'activation':rgb})
 assert min(x['grip'][0][1] for x in report)>.3 and max(x['grip'][0][1] for x in report)<.93
 assert all(report[i]['grip'][0][1]>=report[i+1]['grip'][0][1]-.0001 for i in range(32))
 assert all(report[i]['grip'][0][1]<=report[i+1]['grip'][0][1]+.0001 for i in range(35,59))
 print('Checked 60 positions and shader animation',report[0],report[33],report[43],flush=True)
 (Path(root)/'frames.json').write_text(json.dumps(report))
verify()
if 'render' in sys.argv:
 s.cycles.samples=13
 Path(root,'frames').mkdir(exist_ok=True)
 for i in [0,33,43,48,17,22,39,51]+[j for j in range(1,59) if j not in [33,43,48,17,22,39,51]]:
  if not Path(root,'frames','f%03d.png'%i).exists():render(i,'frames/')
