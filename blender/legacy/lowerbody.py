def build_lower():
    # Surfaces in metres. The local y-axis runs down each limb, and z points forward.
    charcoal = mat('Knit  /  graphite', (.032,.043,.061), .67)
    piping = mat('Knit  /  overlock', (.083,.102,.127), .52)
    panel = mat('Knit  /  side panels',(.016,.023,.037), .48)
    bands = mat('Knit  /  elastic',(.022,.029,.043),.75)
    tendon = mat('Fascia  /  legs',(.619,.637,.66),.53)
    deep = mat('Legs  /  recess',(.218,.247,.285),.61)
    ivory = mat('Trainer  /  sail',(.681,.715,.741),.62)
    lace = mat('Trainer  /  lace',(.79,.81,.83),.64)
    rubber = mat('Trainer  /  outsole',(.036,.041,.054),.71)
    suede = mat('Trainer  /  overlays',(.322,.365,.411),.65)
    meshgrey = mat('Trainer  /  mesh',(.499,.547,.592),.8)
    # Thin piping and sewn details follow the underlying panels.
    def seam(n,pts,r,material,g=lower,T=I):
        path=[V(p) for p in pts]
        verts=[]; faces=[]; q=7
        b=V((0,0,1))
        for i,p in enumerate(path):
            d=(path[min(i+1,len(path)-1)]-path[max(0,i-1)]).normalized()
            if abs(b.dot(d))>.95:b=V((1,0,0))
            u=d.cross(b).normalized()
            b=u.cross(d).normalized()
            for k in range(q):
                a=k*2*pi/q
                verts.append(p+r*(cos(a)*u+sin(a)*b))
                if i:
                    m=(i-1)*q+k;o=(i-1)*q+(k+1)%q;faces.append((m,m+q,o+q,o))
        shape=mesh(n,verts,faces,material,g,T)
        mod=shape.modifiers.new('Stitch','SUBSURF');mod.levels=1;mod.render_levels=1
        return shape

    def coords(sg):
        hip=V((sg*.092,.297,.569)); k=V((sg*.25,.698,.528)); ankle=V((sg*.275,.654,.092))
        return hip,k,ankle
    def fth(s):
        h,k,a=coords(s)
        return frame(h,k,(s*.055,.02,1))
    # Single tailored shorts shell. Each bifurcated leg joins half of the hip ellipse.
    vs=[];fs=[];mats=[]
    def quad(a,b,c,d,m=0):
        fs.append((a,b,c,d));mats.append(m)
    def add(v):
        vs.append(v)
        return len(vs)-1
    def connect(prev,row,mi):
        for k,a in enumerate(prev):
            j=(k+1)%len(prev);quad(a,row[k],row[j],prev[j],mi(k))
    N=64
    ring=None
    for y,w,h,z,mi in [(.132,.136,.092,.557,1),(.133,.144,.099,.557,1),(.137,.144,.098,.557,1),(.161,.149,.101,.558,1),(.163,.15,.101,.558,1),(.165,.15,.101,.558,2),(.168,.151,.101,.558,0),(.214,.168,.109,.559,0),(.25,.181,.115,.563,0),(.288,.194,.115,.569,0),(.305,.198,.112,.57,0)]:
        row=[]
        for i in range(N):
            a=i*2*pi/N
            x=w*math.copysign(abs(cos(a))**.875,cos(a))
            zz=z+h*math.copysign(abs(sin(a))**.92,sin(a))
            row.append(add(V((x,y+.009*max(sin(a),0)**2,zz))))
        if ring:connect(ring,row,lambda i: (3 if mi==0 and min(i%32,31-i%32)<3 else mi))
        ring=row
    # Curved inseam shared between left and right openings.
    inner=[add(V((0,y,z))) for y,z in [(.35,.667),(.392,.647),(.419,.611),(.421,.582),(.416,.551),(.403,.522),(.379,.486),(.343,.463),(.321,.459)]]
    for sg,label in [(1,'L'),(-1,'R')]:
        ft=fth(sg); base=0 if sg>0 else N//2
        prev=[ring[(base+i)%N] for i in range(-16,17)]+(inner if sg>0 else inner[::-1])
        nc=len(prev)
        for y,w,h,mi in [(.082,.111,.111,0),(.13,.108,.109,0),(.155,.106,.107,0),(.158,.106,.107,2),(.162,.106,.107,1),(.17,.105,.106,1),(.172,.105,.106,1),(.172,.101,.102,1),(.169,.099,.101,1)]:
            row=[]
            for i in range(nc):
                a=(i-16)*2*pi/nc
                out=cos(a)
                loc=V((sg*w*out,y-.013*out+.0008*sin(6*a),sg*(h*sin(a))+.001))
                row.append(add(ft@loc))
            connect(prev,row,lambda i:(3 if mi==0 and 13<=i<=18 else mi))
            prev=row
    body=mesh('Compression shorts',vs,fs,charcoal,lower)
    for m in (bands,piping,panel):body.data.materials.append(m)
    for p,mi in zip(body.data.polygons,mats):p.material_index=mi
    mod=body.modifiers.new('Tailoring','SUBSURF');mod.levels=2;mod.render_levels=2
    for sg,side in [(-1,'R'),(1,'L')]:
        hip,k,ankle=coords(sg)
        T=fth(sg); L=(hip-k).length
        B=frame(k,ankle,(sg*.30,1,0)); H=(ankle-k).length
        # Control sections are (along, lateral offset, forward offset, half-width, half-depth) in mm.
        def form(name,rows,t=T,ma=pearl,fiber=True,power=1):
            o=loft(name+'.'+side,[(y*.001,w*.001,d*.001,x*sg*.001,z*.001) for y,x,z,w,d in rows],ma,tor,t,power,n=16,sub=1)
            if fiber:muscle(o,ma)
            return o
        form('Femur envelope',[(94,0,0,86,88),(145,0,1,92,94),(214,0,1,87,86),(279,0,3,71,72),(340,0,0,59,58),(381,0,0,52,57),(416,0,-4,55,54),(454,0,-15,44,41),(473,0,-32,31,29)],T,deep,False)
        form('Vastus lateralis',[(96,48,26,30,40),(155,46,29,46,53),(218,49,29,48,56),(274,45,28,44,49),(312,40,30,37,39),(348,34,34,32,30),(379,29,37,24,21),(402,27,35,15,13),(417,23,24,8,8)])
        form('Rectus femoris',[(90,15,64,36,31),(150,10,66,43,39),(213,5,66,43,40),(259,3,61,39,35),(310,2,55,28,24),(337,3,52,21,19),(372,4,54,14,10)])
        form('Vastus medialis',[(100,-22,46,40,43),(175,-39,40,43,48),(239,-42,38,43,47),(299,-48,36,39,40),(337,-45,36,35,38),(370,-36,39,30,33),(399,-29,38,18,17),(419,-25,26,7,9)])
        form('Adductor',[(92,-54,-20,41,51),(153,-58,-17,45,56),(228,-55,-17,41,54),(293,-45,-13,34,49),(343,-41,-7,25,41),(395,-37,0,17,25),(432,-33,4,9,10)])
        form('Semitendinosus',[(115,-24,-54,53,46),(171,-27,-54,46,44),(237,-24,-52,43,38),(278,-21,-46,37,33),(317,-22,-39,31,29),(380,-33,-38,18,22),(428,-43,-35,9,9)])
        form('Biceps femoris',[(98,27,-43,44,38),(154,30,-47,54,48),(225,32,-45,52,45),(272,29,-43,47,40),(307,27,-40,40,38),(341,29,-33,33,33),(383,39,-31,22,27),(417,49,-18,12,19),(459,43,-3,5,5)])
        form('Iliotibial tract',[(110,85,-4,9,16),(185,94,-6,8,19),(249,87,-7,7,19),(294,77,-5,7,17),(333,66,-4,6,15),(378,55,2,6,12),(410,53,12,6,10),(450,42,19,4,9)],T,tendon,False)
        form('Quadriceps tendon',[(290,4,63,3,9),(329,3,64,16,9),(370,0,58,23,11),(397,0,54,23,12),(430,0,42,18,9)],T,tendon,False)
        form('Knee capsule',[(376,0,1,45,50),(396,0,-1,55,56),(414,0,-7,58,60),(442,0,-11,55,56),(460,0,-23,44,42),(469,0,-34,36,23)],T,grey,False,.89)
        pat=frame(k+V((0,.012,.053)),k+V((0,.067,-.015)),(0,1,1))
        form('Patella',[(-15,0,-7,17,9),(-5,0,-7,24,13),(8,0,-7,29,14),(28,0,-7,27,14),(45,0,-8,22,13),(58,0,-9,12,9),(64,0,-14,7,4)],pat,tendon,False,.82)
        form('Tibia and fibula',[(-30,0,2,39,43),(15,0,7,53,54),(45,0,4,52,54),(78,0,2,47,50),(130,0,-8,46,49),(201,0,-18,46,52),(265,0,-13,39,46),(323,0,-4,31,36),(373,0,-2,29,34),(422,0,1,33,42),(446,0,1,27,32)],B,grey,False)
        form('Patellar ligament',[(-21,0,52,14,7),(2,-1,58,17,8),(35,-4,56,15,9),(63,-5,52,15,7),(87,-6,49,11,7),(114,-5,38,8,6)],B,tendon,False)
        form('Gastrocnemius lateral',[(6,24,-12,16,23),(47,29,-22,23,31),(77,27,-30,28,36),(115,25,-37,33,42),(153,24,-41,35,41),(190,21,-40,29,35),(230,14,-43,19,22),(259,10,-46,11,12)],B)
        form('Gastrocnemius medial',[(9,-28,-16,15,22),(39,-31,-27,22,27),(99,-25,-39,33,42),(145,-22,-45,38,45),(183,-21,-46,36,42),(219,-17,-44,31,36),(247,-10,-41,22,25),(292,-2,-41,9,11)],B)
        form('Soleus',[(55,0,-16,33,25),(108,0,-19,56,43),(151,0,-24,59,42),(211,1,-27,54,42),(253,1,-23,45,38),(302,0,-21,34,32),(342,0,-23,26,22),(378,0,-23,18,19)],B)
        form('Peroneus longus',[(40,42,7,8,16),(71,45,0,15,20),(113,48,-3,18,25),(145,48,-3,17,26),(202,44,-2,13,20),(257,35,-1,9,16),(305,30,-1,6,10),(391,29,-5,4,6)],B)
        form('Tibialis anterior',[(43,24,35,14,13),(78,27,29,26,27),(120,25,25,28,30),(164,22,23,27,29),(217,19,20,24,24),(275,15,23,16,19),(319,9,25,10,13),(362,1,29,7,10),(400,-6,37,5,8)],B)
        form('Medial tibia',[(56,-17,28,21,24),(93,-15,25,24,28),(145,-14,20,23,27),(197,-14,17,21,25),(236,-15,15,19,24),(305,-14,11,15,22),(358,-14,9,15,21),(414,-20,8,13,17)],B,tendon,False)
        form('Achilles',[(211,0,-50,19,18),(253,1,-49,14,15),(293,1,-43,10,13),(349,1,-39,9,13),(386,0,-39,9,14),(422,-1,-40,12,15),(457,-1,-43,16,12)],B,tendon,False)
        form('Malleolus',[(350,22,1,8,11),(382,25,0,11,11),(402,29,-3,12,13),(420,29,-2,9,11),(429,26,-1,8,10)],B,tendon,False)
        shoe_t=mx((ankle.x,ankle.y,0))@M.Rotation(-sg*.31,4,'Z')
        def shoeform(name,rows,m,p=.78):
            return loft(name+'.'+side,[(y*.001,w*.001,h*.001,0,z*.001) for y,w,h,z in rows],m,lower,shoe_t,p,n=20,sub=1)
        # compression ankle cuff
        loft('Cuff.'+side,[(x*.001,w*.001,h*.001,0,-.003) for x,w,h in [(363,35,46),(365,39,50),(380,40,50),(399,42,53),(424,44,55),(447,44,52)]],bands,lower,B,n=18,sub=1)
        shoeform('Footbed',[(-84,17,4,23),(-82,41,10,22),(-45,53,13,20),(19,51,12,19),(57,51,8,21),(105,62,10,18),(151,65,11,17),(198,62,10,21),(222,53,10,28),(237,32,7,34),(238,11,4,34)],ivory,.33)
        shoeform('Heel tread',[(-84,16,3,15),(-81,39,5,12),(-59,53,6,6),(-20,52,6,6),(15,51,6,6),(36,50,5,9),(42,45,3,15)],rubber,.29)
        shoeform('Toe tread',[(56,46,6,16),(81,56,6,6),(119,64,6,6),(164,65,6,6),(198,62,5,11),(222,52,6,18),(237,32,5,30),(239,15,4,38)],rubber,.29)
        shoeform('Knit upper',[(-82,15,20,47),(-76,41,31,56),(-61,50,41,60),(-33,52,42,63),(32,49,44,62),(77,52,39,56),(119,60,30,52),(171,62,27,48),(202,59,23,47),(226,47,18,49),(235,18,11,48)],meshgrey,.74)
        shoeform('Heel overlay',[(-84,13,19,51),(-80,35,28,53),(-63,49,32,53),(-39,54,24,45),(4,54,16,38),(27,50,7,33)],suede,.61)
        shoeform('Ankle padding',[(-73,21,15,89),(-66,45,14,92),(-34,55,15,92),(7,52,19,90),(37,47,14,95),(59,40,14,91),(88,24,14,75)],charcoal)
        shoeform('Tongue',[(22,24,9,115),(34,36,10,116),(54,38,12,108),(94,35,12,88),(145,28,9,74)],ivory)
        for dx in [-1,1]:
            def sew(n,points,r,ma):
                seam(n+'.'+side,[(x*.001*dx,y*.001,z*.001) for x,y,z in points],r*.001,ma,T=shoe_t)
            sew('Heel piping',[(49,-39,53),(51,-8,51),(51,21,44),(52,67,38),(59,120,42),(60,158,43),(57,187,47)],2.8,ivory)
            sew('Vamp',[(39,27,105),(43,62,94),(47,87,83),(45,113,74),(48,142,67),(63,157,42)],5.0,suede)
            for j in range(3):
                y=27+j*17
                sew('Reinforcement %d'%j,[(48,y+4,36),(53,y+4,49),(51,y+11,64),(39,y+18,100-j*6)],3.8,ivory)
            for j in range(5):
                y=41+j*18
                z=121-j*8.4
                sew('Lacing %d'%j,[(41,y,z-21),(33,y+2,z+3),(17,y+5,z+12),(-14,y+11,z+8),(-32,y+14,z-1),(-41,y+14,z-25)],2.9,lace)
        # heel tabs
        seam('Pull tab.'+side,[(0,-.073,.075),(0,-.082,.114),(0,-.063,.138),(0,-.057,.098)],.006,panel,T=shoe_t)
