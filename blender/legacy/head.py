def build_head():
    # Continuous sectioned facial surface. Dimensions in mm, coronal origin at the vertex.
    from math import exp,sin,cos,pi,sqrt
    tone=tuple(pearl.diffuse_color[:3])
    def tint(name,k,r=.52):
        return mat('Portrait / '+name,tuple(f*k for f in tone),r)
    lid=tint('Lid fold',.46)
    iris=tint('Iris',.22)
    sclera=tint('Sclera',1.16,.36)
    recess=tint('Recess',.075)
    brow=tint('Brow',.30)
    lip=tint('Mouth',.69)
    ear=tint('Ear cartilage',.74)
    # distance from crown, transverse radius, back plane, width apex, front plane, squareness
    sec=[(0,4,539,547,556,2),(2,18,524,547,575,2),(6,31,511,547,593,2),
        (15,47,492,547,611,2.02),(28,61,477,548,627,2.16),(44,71.5,466,549,639,2.22),
        (62,77,460,547,646,2.26),(83,78.2,460,545,650,2.27),(99,76,465,546,650,2.36),
        (115,74,474,548,643,2.5),(128,72,484,551,644,2.61),(139,70,498,555,644.5,2.62),
        (151,68,514,558,644,2.57),(163,65.6,531,562,644,2.48),(182,62.5,544,567,643,2.27),
        (194,60,549,570,642,2.21),(204,54,557,577,640,2.11),(213,44,572,592,641,2.03),
        (220,34,589,605,642,2.1),(226,23,606,616,638,2.05),(229,15,614,621,633,2),(231,5,621,624,628,2)]
    def profile(t):
        i=0
        while t>sec[i+1][0] and i<len(sec)-2:i+=1
        p,q,r,s=sec[max(i-1,0)],sec[i],sec[i+1],sec[min(i+2,len(sec)-1)]
        d=r[0]-q[0];u=(t-q[0])/d
        return [(1-u)**2*(q[j]*(1+2*u)+u*d*(r[j]-p[j])/(r[0]-p[0]))+u*u*(r[j]*(3-2*u)+(u-1)*d*(s[j]-q[j])/(s[0]-q[0])) for j in range(1,6)]
    def E(x):return exp(-x*x)
    def sculpt(x,y):
        x=abs(x)
        # cheeks, temples, eye sockets and glabella
        z=-5*E((x-61)/11)*E((y-108)/17)+2*E((x-47)/13)*E((y-79)/22)
        z+=4.6*E((x-28)/24)*E((y-103+.15*(x-29))/8.7)-10.1*E((x-32)/20)*E((y-116)/9.5)
        z+=3.7*E(x/14)*E((y-103)/10)+7.8*E((x-44)/17)*E((y-134+.25*(x-42))/10.5)
        z+=2.1*E((x-29)/16)*E((y-126)/5.1)-1.7*E((x-24)/12)*E((y-129-.39*(x-24))/2.2)
        z-=1.3*E((x-6-.14*(100-y))/1.9)*E((y-97)/10)
        z-=1.7*E((x-49+.41*(y-117))/12)*E((y-117)/6)
        z+=1.3*E((x-53)/8)*E((y-142)/11)
        z-=4.7*E((x-46+.28*(y-162))/12)*E((y-162)/17)
        z+=3.0*E((x-56+.15*(y-176))/9)*E((y-176)/20)
        # nasal dorsum, tip, alar wings
        z+=E(x/(8.6+.035*max(0,y-125)))*(8.6*E((y-119)/17)+17*E((y-143)/18)+14.6*E((y-154)/9.2))
        z+=14*E((x-12)/6.3)*E((y-156)/6.5)+4*E(x/4)*E((y-161)/5)
        z-=2.3*E((x-17)/3)*E((y-156)/7)
        # philtrum, mouth planes, mentum
        z+=5.4*E(x/23)*E((y-176)/20)
        z+=1.2*E((x-4.5)/2.8)*E((y-169)/7)
        z-=1.6*E((x-19-.42*(y-159))/3.3)*E((y-170)/13)
        z+=4.4*E((x-6)/14)*E((y-178-0.09*x+1.4*E((x-5)/3))/3.9)
        z+=5.3*E(x/17)*E((y-188+.005*x*x)/4.7)
        z-=1.9*E(x/18)*E((y-182-.7*E(x/3)-.003*x*x)/1.6)
        z-=2.0*E(x/15)*E((y-196)/4.7)+2*E((x-24)/4)*E((y-184)/4)
        z+=6.1*E(x/24)*E((y-210)/11)-1.25*E(x/3.5)*E((y-211)/6)
        return z
    def front(x,y,pr=None):
        w,b,c,d,k=profile(y) if pr is None else pr
        return c+(d-c)*max(0,1-abs(x/w)**k)**(1/k)+sculpt(x,y)*min(1.,(1-abs(x/w))*8)
    def pt(x,y,z):return (x*.001,(y-650)*.001,z*.001)
    def quad(name,n,m,fn,ma,flip=False):
        p=[fn(i/n,j/m) for j in range(m+1) for i in range(n+1)]
        f=[]
        for j in range(m):
            for i in range(n):
                a=i+(n+1)*j
                v=(a,a+1,a+n+2,a+n+1);f.append(v[::-1] if flip else v)
        return mesh(name,p,f,ma,tor)
    # unequal front/rear density
    along=[i*3. for i in range(31)]+[90+i*.92 for i in range(1,131)]+[210+i*1.5 for i in range(15)]
    pp=[];ff=[];n=160
    for j,y in enumerate(along):
        pr=profile(y);w,b,c,d,k=pr
        for i in range(n):
            if i<128:
                a=pi*(i/128-.5);x=w*sin(a);z=front(x,y,pr)
            else:
                a=pi*(.5+(i-128)/32);x=w*sin(a);z=c+(c-b)*cos(a)
            pp.append(pt(x,y,z))
            if j:
                a=(j-1)*n+i;g=(j-1)*n+(i+1)%n;ff.append((a,g,g+n,a+n))
    ff+=[tuple(reversed(range(n))),tuple(range(len(pp)-n,len(pp)))]
    head=mesh('Head',pp,ff,pearl,tor)
    def detail(name,sg,func,ma,n=30,m=5):
        def fn(u,v):
            x,y,d=func(u,v)
            return pt(sg*x,y,front(x,y)+d)
        return quad(name,n,m,fn,ma,sg<0)
    def mouth(u,v):
        x=u*24; y=182.1+.7*E(x/3)+.002*x*x-.53*E((x-12)/7)
        return x,y+(v-.5)*(1.95-.72*u)*(1-u**10),.39
    for sg,side in [(1,'L'),(-1,'R')]:
        def almond(u,v):
            x=17+30*u;y=118.2-2.4*u;ar=sin(pi*u)**.82
            return x,y+(-5.1+8.6*v)*ar, .87+ar*(4.3+1.52*sin(v*pi))
        def margin(u,v):
            x,y,z=almond(u,0)
            return x,y+(v-.5)*(1.6*sin(pi*u)**.4+.24),z+.32
        def lidfold(u,v,below=False):
            x,y,d=almond(u,1 if below else 0)
            w=sin(pi*u)**.5
            return x,y+(v if below else v-1)*(.5+(5.5 if below else 6.5)*w),d*(1-v if below else v)+1.7*w*sin(v*pi)-.25
        def eyebrow(u,v):
            x=10+46*u;y=105.1-6.1*sin(2.92*u)+.6*u
            return x,y+(v-.5)*(5.5+2*sin(4*u))*(1-u**3)*(.1+.9*(1-exp(-u*27))),.43+.44*sin(pi*v)
        detail('Brow.'+side,sg,eyebrow,brow)
        detail('Eye.'+side,sg,almond,sclera,36,10)
        detail('Upper eyelid.'+side,sg,lambda u,v:lidfold(u,v),pearl,36,7)
        detail('Lower eyelid.'+side,sg,lambda u,v:lidfold(u,v,True),pearl,36,7)
        detail('Lash line.'+side,sg,margin,recess,36,3)
        for ma,rad,depth in [(iris,6.1,.23),(recess,3.25,.43)]:
            def patch(u,v):
                x=31+rad*(2*u-1);u=(x-17)/30
                up=almond(u,0)[1];lo=almond(u,1)[1]
                dy=sqrt(max(0,rad*rad-(x-31)**2))
                a=max(up,116.4-dy);b=min(lo,116.4+dy)
                y=a+(b-a)*v
                _,_,d=almond(u,(y-up)/(lo-up))
                return x,y,d+depth
            detail('Gaze.'+side,sg,patch,ma,20,10)
        def upper(u,v):
            x,y,d=mouth(u,0)
            return x,y-((1-v)*min(1,1.08-u)*(5.5-1.2*E(x/3)+2.6*E((x-7)/4))),.25
        def lower(u,v):
            x,y,d=mouth(u,1)
            return x,y+v*(1-u**1.45)*6.5,.25
        detail('Upper lip.'+side,sg,upper,lip,32,6)
        detail('Lower lip.'+side,sg,lower,lip,32,6)
        detail('Labial crease.'+side,sg,mouth,recess,40,3)
        detail('Naris.'+side,sg,lambda u,v:(5+10*u,161.5-2*u+(v-.5)*3.0*sin(pi*u)**.63,.34),recess,15,4)
        def aur(u,v):
            a=u*pi*2; r=.001+.999*v
            y=134+31*r*cos(a)
            z=554+17*r*sin(a)+.19*(y-134)
            x=75.5-0.12*(y-134)-.39*(z-554)+5*E((r-.84)/.14)+2.6*E((r-.48)/.16)-5*E((r-.22)/.19)
            return pt(sg*x,y,z)
        orb('Ear.'+side,pt(sg*70,134,554),(.010,.031,.0145),ear,tor,tilt=sg*.16)
        o=quad('Helix.'+side,38,17,aur,pearl,sg>0)
        o.modifiers.new('Ear rim','SOLIDIFY').thickness=.0025
        orb('Tragus.'+side,pt(sg*77,136,560),(.004,.006,.005),pearl)
    return head
