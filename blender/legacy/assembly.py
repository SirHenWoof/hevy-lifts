import os,sys
path=os.path.dirname(os.path.abspath(__file__))
src=open(os.path.join(path,'scene.py')).read()
def segment(a,b):return src[src.index(a):src.index(b,src.index(a)+1)]
exec(src[:src.index('# torso and head')].replace('(.50,.585,.68),.39,.09','(.435,.454,.482),.49,.035').replace('(.34,.415,.51),.47,.06','(.535,.56,.59),.49,.018').replace('(.003,.115,.80),.29,.14','(.015,.199,.603),.43,.09').replace('(.055,.52,.75),.39,.09','(.076,.333,.531),.46,.06'))
def ease(i):
 t=i/90
 if t<.52:return .5+.5*cos(pi*t/.52)
 if t<.59:return 0.
 if t<.958:return .5-.5*cos(pi*(t-.59)/.368)
 return 1.
for n in ['fibers','torso','head','lowerbody','delts','grips']:
 exec(open(os.path.join(path,n+'.py')).read(),globals())
build_torso();build_head();build_lower()
exec(segment('from equipment import', " up(loft('Arm.")+''' build_arm(sg,side,A,up)
 build_grip(sg,side,A,F,H,low,palm)
'''+segment(' db.matrix_world=H;', '# stage'))
exec(open(os.path.join(path,'stage.py')).read(),globals())
