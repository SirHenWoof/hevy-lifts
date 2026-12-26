"""Original metre-scale bench and dumbbells. Call build_equipment() from a Blender scene."""
import bpy, bmesh
from math import pi, cos, sin, atan2, hypot
from mathutils import Vector, Matrix


def build_equipment():
    def finish(name, hex_rgb, metal, rough):
        m = bpy.data.materials.new('Equipment | ' + name)
        m.use_nodes = True
        def lin(i):
            v = int(hex_rgb[i:i+2],16) / 255
            return v / 12.92 if v < .04045 else ((v + .055) / 1.055) ** 2.4
        m.diffuse_color = (lin(0), lin(2), lin(4), 1.)
        m.metallic, m.roughness = metal, rough
        s = m.node_tree.nodes.get('Principled BSDF').inputs
        for key, val in [('Base Color', m.diffuse_color), ('Metallic', metal), ('Roughness', rough)]:
            s[key].default_value = val
        return m
    shell=finish('Black urethane','242B34',.07,.55)
    edge=finish('Inset rubber','161D28',.05,.63)
    steel=finish('Powder coated steel','394352',.55,.34)
    leather=finish('Graphite leather','343F4D',.04,.53)
    welt=finish('Piping','566475',.10,.46)
    accent=finish('Cobalt enamel','1D65C6',.40,.29)
    metal=finish('Brushed nickel','ACBACA',.79,.32)
    gun=finish('Gunmetal','667689',.67,.30)
    grip=finish('Milled grip','8797A8',.68,.46)
    def collection(name):
        c=bpy.data.collections.new(name)
        bpy.context.scene.collection.children.link(c)
        return c
    bench=collection('Bench')
    dumbbells=collection('Dumbbells')

    class Part:
        def __init__(self):
            self.v=[]; self.f=[]; self.info=[]; self.mats=[]
        def face(self, verts, mat, smooth=True):
            if mat not in self.mats: self.mats.append(mat)
            self.f.append(tuple(verts)); self.info.append((self.mats.index(mat), smooth))
        def commit(self, name, coll=bench):
            mesh=bpy.data.meshes.new(name)
            mesh.from_pydata(self.v,[],self.f)
            for m in self.mats: mesh.materials.append(m)
            for p,(idx,sm) in zip(mesh.polygons,self.info):
                p.material_index=idx; p.use_smooth=sm
            mesh.update()
            o=bpy.data.objects.new(name,mesh)
            coll.objects.link(o)
            return o
        def rings(self, rings, mats, reverse=False):
            n=len(rings[0]); t=len(self.v)
            for r in rings:
                self.v.extend(r[::-1] if reverse else r)
            self.face(reversed(range(t,t+n)),mats[0],False)
            for mat in mats[1:-1]:
                for i in range(n):
                    j=(i+1)%n
                    self.face([t+i,t+j,t+j+n,t+i+n],mat)
                t+=n
            self.face(range(t,t+n),mats[-1],False)
        def round(self,profile,cap,axis='x',offset=(0,0,0),side=1,n=32):
            # Each row gives axial position, radius and material coming into that ring.
            rings=[]
            for d,r,mat in profile:
                def point(a):
                    x=d*side; y=r*cos(a); z=r*sin(a)
                    return Vector(offset)+Vector((x,y,z) if axis=='x' else (y,z,x))
                rings.append([point(i*2*pi/n) for i in range(n)])
            self.rings(rings,[p[2] for p in profile]+[cap],side<0)
        def box(self,pos,size,r,mat,angle=0):
            b=bmesh.new()
            bmesh.ops.create_cube(b,size=1.0)
            bmesh.ops.scale(b,vec=size,verts=b.verts[:])
            if r:
                bmesh.ops.bevel(b,geom=b.edges[:],offset=r,segments=3,affect='EDGES',profile=.5)
            b.normal_update()
            b.verts.index_update()
            start=len(self.v)
            rot=Matrix.Rotation(angle,3,'X')
            self.v.extend([Vector(pos)+rot@v.co for v in b.verts])
            for f in b.faces:
                self.face([start+v.index for v in f.verts],mat, max(abs(k) for k in f.normal)<.9999)
            b.free()
        def pad(self,rows,cap):
            rings=[]
            for z,margin,mat in rows:
                r=.035-margin
                ring=[]
                for j,(u,v) in enumerate(((1,1),(-1,1),(-1,-1),(1,-1))):
                    for i in range(9):
                        a=(j+i/8)*pi/2
                        ring.append((u*.115+r*cos(a),-.08+v*.575+r*sin(a),z))
                rings.append(ring)
            self.rings(rings,[p[2] for p in rows]+[cap])

    pad=Part()
    pad.pad([(.388,.013,edge),(.390,.006,edge),(.394,.002,shell),(.398,.001,shell),
             (.400,.0013,shell),(.401,.0007,accent),(.402,.0007,accent),(.403,.0015,shell),
             (.437,.001,leather),(.440,.0014,leather),(.441,.0003,welt),(.442,0,welt),
             (.443,.0003,welt),(.444,.0016,leather),(.448,.0025,leather),(.453,.005,leather),
             (.457,.010,leather),(.459,.016,leather),(.460,.029,leather)],leather)
    pad.commit('Bench | Upholstery')
    frame=Part()
    frame.box((0,-.08,.379),(.263,1.165,.019),.009,edge)
    frame.box((0,-.08,.325),(.09,1.095,.081),.005,steel)
    frame.box((0,-.08,.3675),(.161,1.113,.009),.003,gun)
    for sign in [-1,1]:
        frame.box((sign*.0451,-.08,.348),(.0014,.94,.005),.00055,accent)
    for sign,w in [(-1,.55),(1,.43)]:
        yb=-.08+sign*.503
        yt=-.08+sign*.415
        frame.box((0,yb,.044),(w,.080,.062),.006,steel)
        frame.box((0,yb,.081),(.142,.103,.012),.004,gun)
        for s in [-1,1]:
            frame.box((s*(w*.5-.021),yb,.041),(.063,.095,.082),.008,edge)
            frame.box((s*(w*.5-.021),yb,.005),(.065,.099,.010),.004,shell)
            frame.box((s*(w*.5-.051),yb,.045),(.006,.095,.075),.002,accent)
            frame.box((s*(w*.5+.010),yb,.045),(.006,.072,.056),.002,steel)
            for k in [-1,1]:
                frame.round([(0,.009,metal),(.002,.009,metal),(.002,.0075,gun),(.007,.0075,gun),(.008,.0064,metal)],metal,
                            axis='z',offset=(s*.055,yb+k*.032,.087),n=6)
        frame.box((0,(yt+yb)*.5,.185),(.083,.076,hypot(yt-yb,.212)),.006,steel,atan2(yb-yt,.212))
        frame.box((0,yt,.279),(.117,.176,.012),.003,gun)
        for side in [-1,1]:
            frame.box((side*.0414,(yb+yt)*.5,.185),(.002,.038,.105),.0009,edge,atan2(yb-yt,.212))
            for k in (-1,0,1):
                frame.box((side*.0424,(yb+yt)*.5-sign*k*.005,.185+k*.012),(.002,.033,.004),.00075,accent,atan2(yb-yt,.212))
        frame.round([(0,.013,gun),(.002,.013,gun),(.003,.011,metal),(.006,.011,metal),(.007,.009,gun)],gun,
                    offset=(.045,yt,.319),n=8)
        frame.round([(0,.013,gun),(.002,.013,gun),(.003,.011,metal),(.006,.011,metal),(.007,.009,gun)],gun,
                    offset=(-.045,yt,.319),side=-1,n=8)
    frame.commit('Bench | Frame')

    db=Part()
    # Steel handle and shallow grip cuts
    shaft=[(-.071,.019,gun),(-.066,.019,metal),(-.063,.016,metal),(-.055,.016,gun)]
    for i in range(24):
        x=-.053+i*.0045
        shaft.extend([(x,.016,grip),(x+.0005,.0158,gun),(x+.001,.016,metal)])
    shaft.extend([(.055,.016,grip),(.063,.016,gun),(.066,.019,metal),(.071,.019,metal)])
    db.round(shaft,gun,n=20)
    for side in [-1,1]:
        db.round([(.070,.026,gun),(.071,.034,gun),(.071,.066,edge),(.070,.076,shell),
                  (.071,.082,shell),(.073,.086,shell),(.078,.090,shell),(.083,.092,shell),
                  (.131,.092,shell),(.137,.091,shell),(.142,.088,shell),(.146,.083,shell),
                  (.148,.076,shell),(.148,.066,shell),(.147,.064,edge),(.144,.063,edge),
                  (.144,.061,steel),(.145,.060,accent),(.145,.055,accent),(.144,.054,accent),
                  (.144,.049,edge),(.146,.047,steel),(.146,.024,steel),(.145,.021,gun),
                  (.145,.018,edge),(.146,.017,gun),(.146,.015,metal),(.146,.014,gun)],
                  edge,side=side,n=40)
    body=db.commit('Dumbbell | L • plates & handle',dumbbells)
    parents=[]
    for label in ['L','R']:
        root=bpy.data.objects.new('Dumbbell.'+label,None)
        root.empty_display_type='PLAIN_AXES';root.empty_display_size=.025
        dumbbells.objects.link(root)
        if label=='R':
            other=bpy.data.objects.new('Dumbbell | R • plates & handle',body.data)
            dumbbells.objects.link(other)
        else: other=body
        other.parent=root
        parents.append(root)
    return tuple(parents)
