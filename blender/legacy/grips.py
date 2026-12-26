def build_grip(sg,side,A,F,H,low,palm):
    # Local X points toward the ulnar side of the left hand, Z toward the palm.
    G=F@M.Rotation(sg*1.225,4,'Y')
    def finish(n,c):
        nm='Anatomy  /  '+n
        return bpy.data.materials.get(nm) or mat(nm,c,.5,.04)
    tdn=finish('Fascia',(.60,.633,.653))
    base=finish('Deep forearm',(.385,.403,.436))
    alt=finish('Flexors',(.416,.439,.459))
    ref=[(-.041, .009,.011, .001, -.006,   0,    0),
         (-.032, .029,.030, .000, -.003,   0,    0),
         (-.014, .044,.042, .001, -.003,  .2,    0),
         ( .002, .046,.042, .002, -.003,  .25,   0),
         ( .026, .044,.040,-.001, -.001,  .58,  .03),
         ( .054, .047,.040,-.003,  .002,  .96,  .1),
         ( .079, .048,.043,-.004,  .002, 1,     .22),
         ( .111, .046,.043,-.005,  .003, .96,   .37),
         ( .143, .043,.038,-.006,  .002, .81,   .52),
         ( .177, .040,.033,-.006,  .001, .65,   .71),
         ( .210, .036,.028,-.004,  .000, .42,   .85),
         ( .233, .033,.025,-.002,  .000, .26,   .94),
         ( .253, .034,.024, .000,  .000, .18,  1.0),
         ( .266, .037,.025, .001,  .000, .10,  1.0),
         ( .275, .036,.025, .001,  .000, .00,  1.0),
         ( .289, .032,.022, .001,  .000, .00,  1.0),
         ( .299, .020,.014, .001,  .000, .00,  1.0)]
    low(loft('Forearm.'+side,[(y,w,h,x*sg,z) for y,w,h,x,z,_,__ in ref],base,arms,G,n=24,sub=2))
    # Wrist extensors and flexors spiral from the epicondyles down toward the wrist.
    # Each spindle is embedded into the elliptical radius at its interior surface.
    for name,a,a2,b,b2,depth,ma,stop in [
        ('Flexor carpi ulnaris', -15, -5, 20,33,.010,pearl,14),
        ('Flexor digitorum', 20,33, 65,71,.009,alt,14),
        ('Palmaris longus', 65,71, 97,91,.008,pearl,13),
        ('Flexor carpi radialis',97,91,146,130,.011,alt,14),
        ('Pronator teres',146,130,192,155,.012,pearl,11),
        ('Brachioradialis',192,155,249,201,.016,pearl,15),
        ('Extensor carpi radialis longus',249,201,275,230,.012,alt,14),
        ('Extensor carpi radialis brevis',275,230,295,253,.0085,pearl,13),
        ('Extensor digitorum',295,253,323,296,.008,pearl,14),
        ('Extensor carpi ulnaris',323,296,345,355,.007,alt,14)]:
        rows=ref[2:stop+1]
        def flute(p,t,j):
            y,w,h,x,z,d,f=rows[j]
            ratio=1.-math.cos(min(1.0, j/2.0, (len(rows)-1-j)/2)*pi/2)
            v=.5-.53*math.cos(t)
            cen=math.radians((1-v)*((1-f)*a+f*a2)+v*((1-f)*b+f*b2))
            # The transverse sin/cos winding keeps each spindle's normals outwards.
            radius= -.0025 + (depth*d*ratio+.0025)*math.sin(t)*sg
            return (sg*(x+(w+radius)*cos(cen)),y,z+(h+radius)*sin(cen))
        # For increasing angle, surface normal of longitudinal then tangential is radial.
        # Use outward at t=pi/2 such that as t increases angle increases.
        def surface(p,t,j):
            return flute(p,t,j)
        ob=loft(name+'.'+side,[(r[0],.01,.01) for r in rows],ma,arms,G,n=16,sub=2,delta=surface)
        low(muscle(ob,ma))
    # Short, tendon-like bands toward the retinaculum.
    for i,(angle,baseang) in enumerate([(206,219),(232,249),(252,271),(273,296),(288,306),(310,322),(86,100),(120,128)]):
        path=[]
        for j,(y,w,h,x,z,d,f) in enumerate(ref[8:15]):
            theta=math.radians(angle*f + baseang*(1.-f))
            r=[-.003,.001,.002,.0025,.0025,.001,-.004][j]
            sz=[.0005,.002,.0029,.0026,.0024,.002,.0005][j]
            path.append((y,sz,sz*.8,sg*(x+(w+r)*cos(theta)),z+(h+r)*sin(theta)))
        low(loft('Wrist tendon %d.'%i+side,path,tdn,arms,G,n=10,sub=1))
    # Hand occupies the space directly behind the handle, the palm origin is
    # kept fixed relative to the grip so the motion can be checked numerically.
    P=H@mx((0,-.012,-.034))@M.Rotation(pi/2,4,'X')
    palm(loft('Palm.'+side,[(z+.034,w,h,sg*x,-y-.012) for z,w,h,x,y in [
        (-.096,.022,.014,.007,-.001),(-.085,.031,.022,.006,-.002),
        (-.076,.035,.025,.005,-.003),(-.065,.037,.025,.004,-.005),
        (-.049,.043,.024,.001,-.008),(-.034,.047,.023,.000,-.012),
        (-.020,.047,.017,.000,-.021),(-.003,.046,.013,.000,-.027),
        (.008,.043,.010,-.003,-.027),(.013,.031,.006,-.008,-.027)]],
        pearl,arms,P,power=.77,n=24,sub=2))
    # Dorsal tracking of each metacarpal into a closed fist. The thumb
    # opposes the fingertips on the far side of the handle.
    def sweep(name,seq,ma,ref=(1,0,0),power=.86):
        pts=[V((sg*x,y,z)) for x,y,z,w,h in seq]
        axes=[]
        for j,q in enumerate(pts):
            y=(pts[min(len(pts)-1,j+1)]-pts[max(0,j-1)]).normalized()
            z=V(ref).cross(y).normalized();x=y.cross(z).normalized()
            axes.append((x,z))
        def bend(p,t,j):
            x,z=axes[j]
            return pts[j]+x*p[0]+z*p[2]
        return palm(loft(name+'.'+side,[(j,w,h) for j,(*_,w,h) in enumerate(seq)],ma,arms,H,power=power,n=12,sub=2,delta=bend))
    for j,(x,w,dh,dy) in enumerate([(-.033,.012,.000,0),(-.010,.0123,.0015,.000),(.013,.0113,-.0004,.000),(.034,.0098,-.002,-.001)]):
        sweep('Fingers %d'%j,[
            (x*.93,-.029,-.023,w*.79,.010),
            (x,-.031,-.010,w,.011),
            (x,-.031,.002+dh,w*1.04,.012),
            (x,-.029,.012+dh,w,.011),
            (x,-.021,.023+dh,w*.90,.0095),
            (x,-.015,.027+dh,w*.98,.011),
            (x,-.009,.028+dh,w,.011),
            (x,.002,.028+dh,w*.88,.0093),
            (x,.013,.027+dh,w*.9,.009),
            (x,.021+dy,.023+dh,w*.91,.009),
            (x,.025+dy,.014+dh,w*.84,.0084),
            (x,.025+dy,.003+dh+j*.0015,w*.83,.0082),
            (x,.023+dy,-.009+dh+j*.003,w*.78,.0072),
            (x,.02+dy,-.014+dh+j*.003,w*.45,.004)],pearl)
        sweep('Extensor tendon %d'%j,[(x*.54,-.024,-.077,.001,.001),(x*.69,-.030,-.055,.0021,.0022),
            (x*.91,-.034,-.036,.0028,.0020),(x,-.038,-.022,.0026,.0023),(x,-.041,-.006+dh,.0029,.0017),
            (x,-.04,.001+dh,.001,.001)],tdn)
    sweep('Thumb',[(-.021,-.002,-.067,.014,.013),(-.033,.003,-.052,.018,.018),
                  (-.040,.010,-.035,.018,.016),(-.044,.021,-.023,.015,.015),
                  (-.042,.030,-.013,.014,.014),(-.036,.036,-.007,.013,.013),
                  (-.026,.039,-.001,.012,.011),(-.014,.039,.007,.012,.012),
                  (-.010,.038,.011,.008,.008),(-.008,.037,.012,.004,.004)],pearl,(0,0,1))
