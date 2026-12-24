"""Synthetic STEP assembly generator for tests (no user data).
Many simple solids (boxes and cylinders, each with its own colour) placed in sub-assemblies of a top assembly
(AP214 style: PRODUCT, SHAPE_DEFINITION_REPRESENTATION, NEXT_ASSEMBLY_USAGE_OCCURRENCE, ITEM_DEFINED_TRANSFORMATION, STYLED_ITEM).
Usage: make-step-assembly.py OUT (--parts N | --mb SIZE) [--group G] [--seed S]
  prints one line: parts=N bytes=B"""
import sys, math, random, argparse

HEAD = ("ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION(('Synthetic assembly'),'2;1');\nFILE_NAME('assembly.step','2026-01-01T00:00:00',(''),(''),\n"
        "  'Open CASCADE STEP processor 7.8','HMP test','Unknown');\nFILE_SCHEMA(('AUTOMOTIVE_DESIGN { 1 0 10303 214 1 1 1 1 }'));\nENDSEC;\nDATA;\n")

class W:
    def __init__(s, f): s.n = 0; s.f = f; s.buf = []
    def add(s, text):
        s.n += 1; s.buf.append('#%d = %s;\n' % (s.n, text)); return '#%d' % s.n
    def flush(s): s.f.write(''.join(s.buf)); s.buf = []

def build_part(w, kind, dims):
    """Solid with its origin at (0,0,0). Returns the id of the MANIFOLD_SOLID_BREP."""
    A = w.add
    pt = lambda x, y, z: A("CARTESIAN_POINT('',(%r,%r,%r))" % (float(x), float(y), float(z)))
    dr = lambda x, y, z: A("DIRECTION('',(%r,%r,%r))" % (float(x), float(y), float(z)))
    ax = lambda o, z, x: A("AXIS2_PLACEMENT_3D('',%s,%s,%s)" % (pt(*o), dr(*z), dr(*x)))
    oe = lambda e, s=True: A("ORIENTED_EDGE('',*,*,%s,%s)" % (e, '.T.' if s else '.F.'))
    def edge(p, q):
        vp = A("VERTEX_POINT('',%s)" % pt(*p)); vq = A("VERTEX_POINT('',%s)" % pt(*q))
        d = [q[i] - p[i] for i in range(3)]; L = math.sqrt(sum(x * x for x in d)); u = [x / L for x in d]
        ln = A("LINE('',%s,%s)" % (pt(*p), A("VECTOR('',%s,%r)" % (dr(*u), L))))
        return A("EDGE_CURVE('',%s,%s,%s,.T.)" % (vp, vq, ln))
    def face(loop, surf, same=True):
        b = A("FACE_OUTER_BOUND('',%s,.F.)" % A("EDGE_LOOP('',(%s))" % ','.join(loop)))
        return A("ADVANCED_FACE('',(%s),%s,%s)" % (b, surf, '.T.' if same else '.F.'))
    pl = lambda o, z, x: A("PLANE('',%s)" % ax(o, z, x))
    faces = []
    if kind == 'box':
        a, b, c = dims
        bot = [(0, 0, 0), (a, 0, 0), (a, b, 0), (0, b, 0)]; top = [(p[0], p[1], c) for p in bot]
        eb = [edge(bot[i], bot[(i + 1) % 4]) for i in range(4)]; et = [edge(top[i], top[(i + 1) % 4]) for i in range(4)]
        ev = [edge(bot[i], top[i]) for i in range(4)]
        faces.append(face([oe(eb[0]), oe(eb[1]), oe(eb[2]), oe(eb[3])], pl((0, 0, 0), (0, 0, -1), (1, 0, 0)), True))
        faces.append(face([oe(et[0]), oe(et[1]), oe(et[2]), oe(et[3])], pl((0, 0, c), (0, 0, 1), (1, 0, 0))))
        sides = [((1, 0, 0), (0, -1, 0)), ((0, 1, 0), (1, 0, 0)), ((-1, 0, 0), (0, 1, 0)), ((0, -1, 0), (-1, 0, 0))]
        for i, (xd, nrm) in enumerate(sides):
            faces.append(face([oe(eb[i]), oe(ev[(i + 1) % 4]), oe(et[i], False), oe(ev[i], False)], pl(bot[i], nrm, xd)))
    else:
        r, h = dims
        def circ(z):
            v = A("VERTEX_POINT('',%s)" % pt(r, 0, z)); cc = A("CIRCLE('',%s,%r)" % (ax((0, 0, z), (0, 0, 1), (1, 0, 0)), r))
            return A("EDGE_CURVE('',%s,%s,%s,.T.)" % (v, v, cc))
        cb, ct = circ(0), circ(h); seam = edge((r, 0, 0), (r, 0, h))
        faces.append(face([oe(cb, False)], pl((0, 0, 0), (0, 0, -1), (1, 0, 0))))
        faces.append(face([oe(ct)], pl((0, 0, h), (0, 0, 1), (1, 0, 0))))
        cyl = A("CYLINDRICAL_SURFACE('',%s,%r)" % (ax((0, 0, 0), (0, 0, 1), (1, 0, 0)), r))
        faces.append(face([oe(cb), oe(seam), oe(ct, False), oe(seam, False)], cyl, True))
    shell = A("CLOSED_SHELL('',(%s))" % ','.join(faces))
    return A("MANIFOLD_SOLID_BREP('part',%s)" % shell)

def style(w, item, rgb):
    A = w.add
    col = A("COLOUR_RGB('',%.4f,%.4f,%.4f)" % rgb); fc = A("FILL_AREA_STYLE_COLOUR('',%s)" % col); fs = A("FILL_AREA_STYLE('',(%s))" % fc)
    sf = A("SURFACE_STYLE_FILL_AREA(%s)" % fs); ss = A("SURFACE_SIDE_STYLE('',(%s))" % sf)
    su = A("SURFACE_STYLE_USAGE(.BOTH.,%s)" % ss); ps = A("PRESENTATION_STYLE_ASSIGNMENT((%s))" % su)
    A("STYLED_ITEM('color',(%s),%s)" % (ps, item))

def main():
    ap = argparse.ArgumentParser(); ap.add_argument('out'); ap.add_argument('--parts', type=int, default=0); ap.add_argument('--mb', type=float, default=0)
    ap.add_argument('--group', type=int, default=64); ap.add_argument('--seed', type=int, default=1); a = ap.parse_args()
    if not a.parts and not a.mb: ap.error('--parts or --mb')
    rnd = random.Random(a.seed); target = int(a.mb * 1e6)
    f = open(a.out, 'w', encoding='ascii', buffering=1 << 22); f.write(HEAD); w = W(f); A = w.add
    ac = A("APPLICATION_CONTEXT('core data for automotive mechanical design processes')")
    A("APPLICATION_PROTOCOL_DEFINITION('international standard','automotive_design',2000,%s)" % ac)
    pc = A("PRODUCT_CONTEXT('',%s,'mechanical')" % ac); pdc = A("PRODUCT_DEFINITION_CONTEXT('part definition',%s,'design')" % ac)
    unit = A("( LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT(.MILLI.,.METRE.) )"); ang = A("( NAMED_UNIT(*) PLANE_ANGLE_UNIT() SI_UNIT($,.RADIAN.) )")
    sol = A("( NAMED_UNIT(*) SOLID_ANGLE_UNIT() SI_UNIT($,.STERADIAN.) )")
    unc = A("UNCERTAINTY_MEASURE_WITH_UNIT(LENGTH_MEASURE(1.E-07),%s,'distance_accuracy_value','confusion accuracy')" % unit)
    ctx = A("( GEOMETRIC_REPRESENTATION_CONTEXT(3) GLOBAL_UNCERTAINTY_ASSIGNED_CONTEXT((%s))\n  GLOBAL_UNIT_ASSIGNED_CONTEXT((%s,%s,%s)) REPRESENTATION_CONTEXT('Context','3D Context with UNIT and UNCERTAINTY') )" % (unc, unit, ang, sol))
    def product(name):
        pr = A("PRODUCT('%s','%s','',(%s))" % (name, name, pc)); pf = A("PRODUCT_DEFINITION_FORMATION('','',%s)" % pr)
        return A("PRODUCT_DEFINITION('design','',%s,%s)" % (pf, pdc))
    def origin():
        return A("AXIS2_PLACEMENT_3D('',%s,%s,%s)" % (A("CARTESIAN_POINT('',(0.,0.,0.))"), A("DIRECTION('',(0.,0.,1.))"), A("DIRECTION('',(1.,0.,0.))")))
    def rep_of(pd, items):
        rep = A("ADVANCED_BREP_SHAPE_REPRESENTATION('',(%s),%s)" % (','.join(items), ctx))
        A("SHAPE_DEFINITION_REPRESENTATION(%s,%s)" % (A("PRODUCT_DEFINITION_SHAPE('','',%s)" % pd), rep)); return rep
    def place(parent_pd, parent_rep, parent_origin, child_pd, child_rep, child_origin, pos, rot):
        c, s = math.cos(rot), math.sin(rot)
        o = A("CARTESIAN_POINT('',(%r,%r,%r))" % tuple(float(x) for x in pos))
        pa = A("AXIS2_PLACEMENT_3D('',%s,%s,%s)" % (o, A("DIRECTION('',(0.,0.,1.))"), A("DIRECTION('',(%r,%r,0.))" % (c, s))))
        idt = A("ITEM_DEFINED_TRANSFORMATION('','',%s,%s)" % (child_origin, pa))
        nauo = A("NEXT_ASSEMBLY_USAGE_OCCURRENCE('i','i','',%s,%s,$)" % (parent_pd, child_pd))
        pds = A("PRODUCT_DEFINITION_SHAPE('','',%s)" % nauo)
        rr = A("( REPRESENTATION_RELATIONSHIP('','',%s,%s) REPRESENTATION_RELATIONSHIP_WITH_TRANSFORMATION(%s) SHAPE_REPRESENTATION_RELATIONSHIP() )" % (child_rep, parent_rep, idt))
        A("CONTEXT_DEPENDENT_SHAPE_REPRESENTATION(%s,%s)" % (rr, pds))
        return pa
    top_pd = product('Top'); top_o = origin(); top_rep = rep_of(top_pd, [top_o])
    n = 0; gi = 0; done = False
    while not done:
        sub_pd = product('Group%d' % gi); sub_o = origin(); sub_rep = rep_of(sub_pd, [sub_o]); gi += 1
        place(top_pd, top_rep, top_o, sub_pd, sub_rep, sub_o, ((gi % 20) * 300.0, (gi // 20) * 300.0, 0.0), gi * 0.37)
        for k in range(a.group):
            if a.parts and n >= a.parts: done = True; break
            if target and n % 256 == 0 and f.tell() >= target: done = True; break
            kind = 'cyl' if n % 3 == 2 else 'box'
            dims = (rnd.uniform(8, 25), rnd.uniform(8, 25), rnd.uniform(5, 20)) if kind == 'box' else (rnd.uniform(3, 10), rnd.uniform(5, 25))
            solid = build_part(w, kind, dims); style(w, solid, (rnd.random(), rnd.random(), rnd.random()))
            pd = product('P%d' % n); po = origin(); rep = rep_of(pd, [po, solid])
            place(sub_pd, sub_rep, sub_o, pd, rep, po, ((k % 8) * 30.0, (k // 8) * 30.0, rnd.uniform(0, 20)), rnd.uniform(0, 6.28))
            n += 1
            if len(w.buf) > 20000: w.flush()
    w.flush(); f.write('ENDSEC;\nEND-ISO-10303-21;\n'); size = f.tell(); f.close()
    print('parts=%d bytes=%d' % (n, size))
main()
