import bpy,os
s=bpy.context.scene
assert s.camera.name.startswith('04') and s.camera.data.type=='ORTHO'
assert not [i.name for i in bpy.data.images if i.source=='FILE' and not i.packed_file]
assert s.render.fps==30 and s.frame_end==90
for k in ['Pectoralis major','Deltoid','Triceps brachii']:
 m=bpy.data.materials['Fascicles  /  '+k]
 seq=[]
 for i in [1,25,50,65,90]:
  s.frame_set(i)
  seq.append((m.node_tree.nodes['Relative activation'].outputs[0].default_value,m.diffuse_color[1]))
 assert all(seq[0][n]<seq[1][n]<seq[2][n]<seq[3][n] and abs(seq[0][n]-seq[4][n])<.001 for n in [0,1])
 print(k,seq)
print('Project verified')
