"""Synthetic FreeCAD/Open CASCADE-style AP214 STEP generator for tests (no user data).
A 20x20x10 block with a through-hole (cylinder r=4), multi-line entities, a degree-1 B-spline
edge, colour styling and complex '#n = ( ... )' unit entities.  Usage: make-step-fixture.py OUT"""
import sys
class W:
    def __init__(s): s.n=0; s.lines=[]
    def add(s, text):
        s.n+=1; s.lines.append('#%s = %s;'%(s.n,text)); return '#%s'%s.n
def build():
    w=W(); A=w.add
    pt=lambda x,y,z: A("CARTESIAN_POINT('',(%r,%r,%r))"%(float(x),float(y),float(z)))
    dr=lambda x,y,z: A("DIRECTION('',(%r,%r,%r))"%(float(x),float(y),float(z)))
    def ax(o,z,x): return A("AXIS2_PLACEMENT_3D('',%s,%s,%s)"%(pt(*o),dr(*z),dr(*x)))
    def vtx(p): return A("VERTEX_POINT('',%s)"%pt(*p))
    cache={}
    def line_edge(p,q):
        key=('L',p,q)
        if key in cache: return cache[key]
        vp,vq=vtx(p),vtx(q)
        d=[q[i]-p[i] for i in range(3)]; L=sum(x*x for x in d)**.5; u=[x/L for x in d]
        ln=A("LINE('',%s,%s)"%(pt(*p),A("VECTOR('',%s,%r)"%(dr(*u),L))))
        e=A("EDGE_CURVE('',%s,%s,%s,.T.)"%(vp,vq,ln)); cache[key]=e; return e
    def spline_edge(p,q):
        vp,vq=vtx(p),vtx(q)
        c=A("B_SPLINE_CURVE_WITH_KNOTS('',1,(%s,%s),.UNSPECIFIED.,.F.,.F.,\n  (2,2),(0.,1.),.UNSPECIFIED.)"%(pt(*p),pt(*q)))
        return A("EDGE_CURVE('',%s,%s,%s,.T.)"%(vp,vq,c))
    R=4.0; cx=cy=10.0
    def circ_edge(z):
        v=vtx((cx+R,cy,z)); c=A("CIRCLE('',%s,%r)"%(ax((cx,cy,z),(0,0,1),(1,0,0)),R))
        return A("EDGE_CURVE('',%s,%s,%s,.T.)"%(v,v,c))
    corners=lambda z:[(0,0,z),(20,0,z),(20,20,z),(0,20,z)]
    # edges
    bot=corners(0); top=corners(10)
    E={}
    E['b0']=spline_edge(bot[0],bot[1])
    for i in range(1,4): E['b%s'%i]=line_edge(bot[i],bot[(i+1)%4])
    for i in range(4): E['t%s'%i]=line_edge(top[i],top[(i+1)%4])
    for i in range(4): E['v%s'%i]=line_edge(bot[i],top[i])
    cb,ct=circ_edge(0),circ_edge(10)
    seam=line_edge((cx+R,cy,0),(cx+R,cy,10))
    def oe(e,s=True): return A("ORIENTED_EDGE('',*,*,%s,%s)"%(e,'.T.' if s else '.F.'))
    def face(loops,surf,same=True):
        bs=[A("FACE_%s('',%s,.F.)"%('OUTER_BOUND' if i==0 else 'BOUND',A("EDGE_LOOP('',(%s))"%','.join('%s'%x for x in lp)))) for i,lp in enumerate(loops)]
        return A("ADVANCED_FACE('',(%s),%s,%s)"%(','.join('%s'%b for b in bs),surf,'.T.' if same else '.F.'))
    pl=lambda o,z,x: A("PLANE('',%s)"%ax(o,z,x))
    faces=[]
    faces.append(face([[oe(E['b0'],1),oe(E['b1']),oe(E['b2']),oe(E['b3'])],[oe(cb,False)]],pl((0,0,0),(0,0,-1),(1,0,0))))
    faces.append(face([[oe(E['t0']),oe(E['t1']),oe(E['t2']),oe(E['t3'])],[oe(ct,False)]],pl((0,0,10),(0,0,1),(1,0,0))))
    sides=[((1,0,0),'b0','v1','t0','v0',(0,-1,0)),((0,1,0),'b1','v2','t1','v1',(1,0,0)),((-1,0,0),'b2','v3','t2','v2',(0,1,0)),((0,-1,0),'b3','v0','t3','v3',(-1,0,0))]
    org=[(0,0,0),(20,0,0),(20,20,0),(0,20,0)]
    for i,(xd,b,v1,t,v0,nrm) in enumerate(sides):
        faces.append(face([[oe(E[b]),oe(E[v1]),oe(E[t],False),oe(E[v0],False)]],pl(org[i],nrm,xd)))
    cyl=A("CYLINDRICAL_SURFACE('',%s,%r)"%(ax((cx,cy,0),(0,0,1),(1,0,0)),R))
    faces.append(face([[oe(cb),oe(seam),oe(ct,False),oe(seam,False)]],cyl,False))
    shell=A("CLOSED_SHELL('',(%s))"%','.join('%s'%f for f in faces))
    solid=A("MANIFOLD_SOLID_BREP('',%s)"%shell)
    unit=A("( LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT(.MILLI.,.METRE.) )")
    ang=A("( NAMED_UNIT(*) PLANE_ANGLE_UNIT() SI_UNIT($,.RADIAN.) )")
    sol=A("( NAMED_UNIT(*) SOLID_ANGLE_UNIT() SI_UNIT($,.STERADIAN.) )")
    unc=A("UNCERTAINTY_MEASURE_WITH_UNIT(LENGTH_MEASURE(1.E-07),%s,'distance_accuracy_value','confusion accuracy')"%unit)
    ctx=A("( GEOMETRIC_REPRESENTATION_CONTEXT(3) GLOBAL_UNCERTAINTY_ASSIGNED_CONTEXT((%s))\n  GLOBAL_UNIT_ASSIGNED_CONTEXT((%s,%s,%s)) REPRESENTATION_CONTEXT('Context #1','3D Context with UNIT and UNCERTAINTY') )"%('%s'%unc,'%s'%unit,'%s'%ang,'%s'%sol))
    rep=A("ADVANCED_BREP_SHAPE_REPRESENTATION('',(%s,%s),%s)"%(ax((0,0,0),(0,0,1),(1,0,0)),solid,ctx))
    col=A("COLOUR_RGB('',0.8,0.4,0.2)")
    fc=A("FILL_AREA_STYLE_COLOUR('',%s)"%col); fs=A("FILL_AREA_STYLE('',(%s))"%fc)
    sf=A("SURFACE_STYLE_FILL_AREA(%s)"%fs); ss=A("SURFACE_SIDE_STYLE('',(%s))"%sf)
    su=A("SURFACE_STYLE_USAGE(.BOTH.,%s)"%ss); ps=A("PRESENTATION_STYLE_ASSIGNMENT((%s))"%su)
    A("STYLED_ITEM('color',(%s),%s)"%(ps,solid))
    ac=A("APPLICATION_CONTEXT('core data for automotive mechanical design processes')")
    A("APPLICATION_PROTOCOL_DEFINITION('international standard',\n  'automotive_design',2000,%s)"%ac)
    pc=A("PRODUCT_CONTEXT('',%s,'mechanical')"%ac)
    pr=A("PRODUCT('Solid','Solid','',(%s))"%pc)
    pf=A("PRODUCT_DEFINITION_FORMATION('','',%s)"%pr)
    pd=A("PRODUCT_DEFINITION('design','',%s,%s)"%(pf,A("PRODUCT_DEFINITION_CONTEXT('part definition',%s,'design')"%ac)))
    A("SHAPE_DEFINITION_REPRESENTATION(%s,%s)"%(A("PRODUCT_DEFINITION_SHAPE('','',%s)"%pd),rep))
    head=("ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION(('FreeCAD Model'),'2;1');\nFILE_NAME('Open CASCADE Shape Model','2026-01-01T00:00:00',(''),(''),\n  'Open CASCADE STEP processor 7.8','FreeCAD','Unknown');\n"
          "FILE_SCHEMA(('AUTOMOTIVE_DESIGN { 1 0 10303 214 1 1 1 1 }'));\nENDSEC;\nDATA;\n")
    return head+'\n'.join(w.lines)+'\nENDSEC;\nEND-ISO-10303-21;\n'
if __name__=='__main__':
    open(sys.argv[1],'w',encoding='ascii').write(build())
