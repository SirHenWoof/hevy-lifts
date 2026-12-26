# neutral silver lighting
sc.world=bpy.data.worlds.new('Ocean')
sc.world.use_nodes=True
nw=sc.world.node_tree
mix=nw.nodes.new('ShaderNodeMixShader');sky=nw.nodes.new('ShaderNodeBackground')
sky.inputs[0].default_value=(.002,.006,.019,1);sky.inputs[1].default_value=1
back=nw.nodes['Background'];back.inputs[0].default_value=(.146,.151,.165,1);back.inputs[1].default_value=.65
nw.links.new(nw.nodes.new('ShaderNodeLightPath').outputs[0],mix.inputs[0]);nw.links.new(back.outputs['Background'],mix.inputs[1]);nw.links.new(sky.outputs[0],mix.inputs[2]);nw.links.new(mix.outputs[0],nw.nodes.get('World Output').inputs[0])
def point(ob,loc,look):
 ob.location=loc;ob.rotation_euler=(V(look)-V(loc)).to_track_quat('-Z','Y').to_euler()
def light(name,loc,pow,size,col):
 l=bpy.data.lights.new(name,'AREA');l.energy=pow;l.shape='DISK';l.size=size;l.color=col
 o=bpy.data.objects.new(name,l);studio.objects.link(o);point(o,loc,(0,0,.59))
light('Key',(2.33,-.27,2.82),111,1.31,(.97,.98,1))
light('Overhead',(-1.75,-1.27,2.31),30,1.6,(.98,.97,.98))
light('Edge',(-1.42,.5,.9),51,1.4,(.68,.79,1))
light('Bounce',(.07,1.93,1.52),19,1.3,(.79,.86,.98))
ca=bpy.data.cameras.new('Studio');ca.type='ORTHO';ca.ortho_scale=2.10
cam=bpy.data.objects.new('Camera',ca);studio.objects.link(cam);sc.camera=cam
point(cam,(2.5,-1.6,3.78),(0,.102,.64))
sc.render.engine='CYCLES';sc.view_layers[0].cycles.use_denoising=False;sc.cycles.use_denoising=False;sc.cycles.samples=36;sc.cycles.max_bounces=2
sc.render.resolution_x=1240;sc.render.resolution_y=1024;sc.render.resolution_percentage=100
sc.view_settings.view_transform='AgX';sc.view_settings.look='AgX - High Contrast'
sc.render.film_transparent=False;sc.render.image_settings.file_format='PNG';sc.render.filepath='//renders/press_'
sc.render.use_persistent_data=True
if 'draft' in sys.argv:
 sc.render.resolution_percentage=75;sc.cycles.samples=5;sc.cycles.max_bounces=1
 for i in [49,4,23]:
  sc.frame_set(i)
  sc.render.filepath=dpath+'/draft%d.png'%i;bpy.ops.render.render(write_still=True)
exec(open(os.path.join(dpath,'camera.py')).read(),globals())
if 'complete' in sys.argv:exec(open(os.path.join(dpath,'finish.py')).read(),globals())
