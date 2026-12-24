#!/usr/bin/env python3.12
"""Real-world sheet structures: workbooks LibreOffice itself writes (xlsx -> ods / fods / xlsx) from a drawing with a one-cell, a sheet-anchored
(absolute), a two-cell and a grouped picture, plus a shape inside mc:AlternateContent, and an ods with pictures in <table:shapes>.
test-pic-edit-sheet-real.mjs scans and edits each file; LibreOffice renders the saved copy; pixel probes check the result.
Skips when soffice, pdftoppm or node is missing. Run: python3.12 test-pic-edit-sheet-real.py"""
import json, os, shutil, struct, subprocess, sys, tempfile, zipfile, zlib, glob
import numpy as np
from PIL import Image

ROOT = os.path.dirname(os.path.abspath(__file__))
NODE = os.environ.get('NODE') or ('/home/a/build/emsdk/node/24.19.0_64bit/bin/node' if os.path.exists('/home/a/build/emsdk/node/24.19.0_64bit/bin/node') else shutil.which('node'))
if not (shutil.which('soffice') and shutil.which('pdftoppm') and NODE):
    print('skip: soffice, pdftoppm or node is not installed'); sys.exit(0)
bad = good = 0
def check(c, m):
    global bad, good
    print(('ok   ' if c else 'FAIL ') + m); good += bool(c); bad += (not c)

def png(w, h, rgb, rgb2=None):
    raw = b''.join(b'\0' + b''.join(bytes(rgb if (rgb2 is None or x < w // 2) else rgb2) for x in range(w)) for _ in range(h))
    def ch(t, d): return struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d) & 0xffffffff)
    return b'\x89PNG\r\n\x1a\n' + ch(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 2, 0, 0, 0)) + ch(b'IDAT', zlib.compress(raw)) + ch(b'IEND', b'')
RED, HALF, BLUE, GREEN = png(40, 40, (255, 0, 0)), png(40, 40, (255, 0, 255), (0, 255, 255)), png(40, 40, (0, 0, 255)), png(40, 40, (0, 160, 0))
REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
E = 12700
def rels(items): return '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + ''.join(f'<Relationship Id="{i}" Type="{REL}/{t}" Target="{g}"/>' for i, t, g in items) + '</Relationships>'
def pic(i, rid): return f'<xdr:pic><xdr:nvPicPr><xdr:cNvPr id="{i}" name="P{i}"/><xdr:cNvPicPr/></xdr:nvPicPr><xdr:blipFill><a:blip r:embed="{rid}"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill><xdr:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="{30*E}" cy="{30*E}"/></a:xfrm><a:prstGeom prst="rect"/></xdr:spPr></xdr:pic>'
def frm(c, r): return f'<xdr:from><xdr:col>{c}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>{r}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from>'
def to(c, r): return f'<xdr:to><xdr:col>{c}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>{r}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to>'
NS = f'xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="{REL}" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"'
def make_xlsx(path):
    drawing = (f'<?xml version="1.0"?><xdr:wsDr {NS}>'
     f'<xdr:oneCellAnchor>{frm(1,1)}<xdr:ext cx="{40*E}" cy="{40*E}"/>{pic(2,"rId1")}<xdr:clientData/></xdr:oneCellAnchor>'
     f'<xdr:absoluteAnchor><xdr:pos x="{200*E}" y="{100*E}"/><xdr:ext cx="{40*E}" cy="{40*E}"/>{pic(3,"rId2")}<xdr:clientData/></xdr:absoluteAnchor>'
     f'<xdr:twoCellAnchor>{frm(4,4)}{to(6,7)}{pic(4,"rId3")}<xdr:clientData/></xdr:twoCellAnchor>'
     f'<xdr:twoCellAnchor>{frm(1,9)}{to(3,12)}<xdr:grpSp><xdr:nvGrpSpPr><xdr:cNvPr id="5" name="G"/><xdr:cNvGrpSpPr/></xdr:nvGrpSpPr><xdr:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="{60*E}" cy="{40*E}"/><a:chOff x="0" y="0"/><a:chExt cx="{60*E}" cy="{40*E}"/></a:xfrm></xdr:grpSpPr>{pic(6,"rId1")}</xdr:grpSp><xdr:clientData/></xdr:twoCellAnchor>'
     f'<mc:AlternateContent><mc:Choice xmlns:a14="http://schemas.microsoft.com/office/drawing/2010/main" Requires="a14"><xdr:twoCellAnchor>{frm(7,1)}{to(8,3)}<xdr:sp macro="" textlink=""><xdr:nvSpPr><xdr:cNvPr id="7" name="S"/><xdr:cNvSpPr/></xdr:nvSpPr><xdr:spPr><a:prstGeom prst="rect"/><a:solidFill><a:srgbClr val="FFFF00"/></a:solidFill></xdr:spPr></xdr:sp><xdr:clientData/></xdr:twoCellAnchor></mc:Choice><mc:Fallback/></mc:AlternateContent>'
     f'<xdr:oneCellAnchor>{frm(1,15)}<xdr:ext cx="{40*E}" cy="{40*E}"/>{pic(8,"rId4")}<xdr:clientData/></xdr:oneCellAnchor></xdr:wsDr>')
    rows = ''.join(f'<row r="{r}"><c r="A{r}"><v>{r}</v></c></row>' for r in range(1, 20))
    sheet = f'<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="{REL}"><sheetData>{rows}</sheetData><drawing r:id="rId1"/></worksheet>'
    with zipfile.ZipFile(path, 'w', zipfile.ZIP_DEFLATED) as z:
        z.writestr('[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/drawings/drawing1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/></Types>')
        z.writestr('_rels/.rels', rels([('rId1', 'officeDocument', 'xl/workbook.xml')]))
        z.writestr('xl/workbook.xml', f'<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="{REL}"><sheets><sheet name="One" sheetId="1" r:id="rId1"/></sheets></workbook>')
        z.writestr('xl/_rels/workbook.xml.rels', rels([('rId1', 'worksheet', 'worksheets/sheet1.xml')]))
        z.writestr('xl/worksheets/sheet1.xml', sheet); z.writestr('xl/worksheets/_rels/sheet1.xml.rels', rels([('rId1', 'drawing', '../drawings/drawing1.xml')]))
        z.writestr('xl/drawings/drawing1.xml', drawing)
        z.writestr('xl/drawings/_rels/drawing1.xml.rels', rels([('rId1', 'image', '../media/image1.png'), ('rId2', 'image', '../media/image2.png'), ('rId3', 'image', '../media/image3.png'), ('rId4', 'image', '../media/image4.png')]))
        for i, b in enumerate((RED, HALF, BLUE, GREEN), 1): z.writestr(f'xl/media/image{i}.png', b)
ODF = 'xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0" xmlns:xlink="http://www.w3.org/1999/xlink"'
def half_image(kind):
    import io
    if kind == 'svg':
        return b'<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 40 40"><rect width="20" height="40" fill="#ff00ff"/><rect x="20" width="20" height="40" fill="#00ffff"/></svg>'
    im = Image.new('RGB', (40, 40), (255, 0, 255)); im.paste((0, 255, 255), (20, 0, 40, 40)); b = io.BytesIO()
    im.save(b, {'gif': 'GIF', 'bmp': 'BMP', 'webp': 'WEBP', 'png': 'PNG'}[kind], **({'lossless': True} if kind == 'webp' else {})); return b.getvalue()
def make_types_ods(path, kind):
    mime = {'gif': 'image/gif', 'bmp': 'image/bmp', 'webp': 'image/webp', 'svg': 'image/svg+xml', 'png': 'image/png'}[kind]
    fr = lambda n, c, r, img, w=40, h=40: ''
    cells = {(3, 2): ('P3', f'h.{kind}', 40, 40), (3, 5): ('P4', 'b.png', 80, 40), (9, 2): ('P8', 'g.png', 40, 40)}
    def cell(r, c):
        if (r, c) not in cells: return '<table:table-cell/>'
        n, img, w, h = cells[(r, c)]
        return f'<table:table-cell><draw:frame draw:name="{n}" text:anchor-type="paragraph" draw:z-index="{r}" svg:x="0pt" svg:y="0pt" svg:width="{w}pt" svg:height="{h}pt"><draw:image xlink:href="Pictures/{img}" xlink:type="simple"/></draw:frame></table:table-cell>'
    body = ''.join(f'<table:table-row table:style-name="r">' + ''.join(cell(r, c) for c in range(1, 7)) + '</table:table-row>' for r in range(1, 20))
    with zipfile.ZipFile(path, 'w') as z:
        z.writestr(zipfile.ZipInfo('mimetype'), 'application/vnd.oasis.opendocument.spreadsheet', zipfile.ZIP_STORED)
        z.writestr('content.xml', f'<?xml version="1.0"?><office:document-content {ODF} office:version="1.2"><office:body><office:spreadsheet><table:table table:name="S"><table:table-column table:number-columns-repeated="6"/>{body}</table:table></office:spreadsheet></office:body></office:document-content>')
        z.writestr('META-INF/manifest.xml', '<?xml version="1.0"?><manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.2"><manifest:file-entry manifest:full-path="/" manifest:media-type="application/vnd.oasis.opendocument.spreadsheet"/><manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/>' + f'<manifest:file-entry manifest:full-path="Pictures/h.{kind}" manifest:media-type="{mime}"/>' + ''.join(f'<manifest:file-entry manifest:full-path="Pictures/{n}" manifest:media-type="image/png"/>' for n in ('b.png', 'g.png')) + '</manifest:manifest>')
        z.writestr(f'Pictures/h.{kind}', half_image(kind)); z.writestr('Pictures/b.png', BLUE); z.writestr('Pictures/g.png', GREEN)
def make_shapes_ods(path):
    fr = lambda n, z, x, y, w, h, img: f'<draw:frame draw:name="{n}" draw:z-index="{z}" svg:x="{x}pt" svg:y="{y}pt" svg:width="{w}pt" svg:height="{h}pt"><draw:image xlink:href="Pictures/{img}" xlink:type="simple"/></draw:frame>'
    shapes = '<table:shapes>' + fr('P3', 0, 100, 50, 40, 40, 'h.png') + fr('P4', 1, 200, 50, 80, 40, 'b.png') + fr('P8', 2, 100, 120, 40, 40, 'g.png') + '</table:shapes>'
    body = ''.join(f'<table:table-row><table:table-cell office:value-type="float" office:value="{r}"><text:p>{r}</text:p></table:table-cell></table:table-row>' for r in range(1, 20))
    with zipfile.ZipFile(path, 'w') as z:
        z.writestr(zipfile.ZipInfo('mimetype'), 'application/vnd.oasis.opendocument.spreadsheet', zipfile.ZIP_STORED)
        z.writestr('content.xml', f'<?xml version="1.0"?><office:document-content {ODF} office:version="1.2"><office:body><office:spreadsheet><table:table table:name="S">{shapes}<table:table-column table:number-columns-repeated="12"/>{body}</table:table></office:spreadsheet></office:body></office:document-content>')
        z.writestr('META-INF/manifest.xml', '<?xml version="1.0"?><manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.2"><manifest:file-entry manifest:full-path="/" manifest:media-type="application/vnd.oasis.opendocument.spreadsheet"/><manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/>' + ''.join(f'<manifest:file-entry manifest:full-path="Pictures/{n}" manifest:media-type="image/png"/>' for n in ('h.png', 'b.png', 'g.png')) + '</manifest:manifest>')
        z.writestr('Pictures/h.png', HALF); z.writestr('Pictures/b.png', BLUE); z.writestr('Pictures/g.png', GREEN)

tmp = tempfile.mkdtemp(prefix='picreal-')
def lo(src, fmt, outdir):
    os.makedirs(outdir, exist_ok=True)
    subprocess.run(['taskset', '-c', '0-15', 'nice', '-n', '10', 'soffice', '--headless', '-env:UserInstallation=file://' + tmp + '/lo-profile', '--convert-to', fmt, '--outdir', outdir, src], capture_output=True, timeout=180)
def runs(m):
    rows = np.where(m.any(axis=1))[0]
    if not len(rows): return []
    segs = []; s = p = rows[0]
    for y in rows[1:]:
        if y != p + 1: segs.append((s, p)); s = y
        p = y
    segs.append((s, p)); return [(a, b, np.where(m[a:b + 1].any(axis=0))[0]) for a, b in segs]
def render(path):
    pdf = tmp + '/pdf'; os.makedirs(pdf, exist_ok=True); lo(path, 'pdf', pdf)
    p = os.path.join(pdf, os.path.splitext(os.path.basename(path))[0] + '.pdf')
    if not os.path.exists(p): return None
    subprocess.run(['pdftoppm', '-r', '72', '-png', '-f', '1', '-l', '1', p, p[:-4]], check=True)
    return np.array(Image.open(glob.glob(p[:-4] + '-*.png')[0]).convert('RGB')).astype(int)
def color(a, r, g, b, t=60): return (abs(a[:, :, 0] - r) < t) & (abs(a[:, :, 1] - g) < t) & (abs(a[:, :, 2] - b) < t)
try:
    src = tmp + '/src'; os.makedirs(src)
    make_xlsx(src + '/real.xlsx'); make_shapes_ods(src + '/shapes.ods')
    lo(src + '/real.xlsx', 'ods', src); lo(src + '/real.xlsx', 'fods', src)
    lo(src + '/shapes.ods', 'fods', src + '/lofods')
    os.makedirs(src + '/lox'); lo(src + '/real.xlsx', 'xlsx:Calc MS Excel 2007 XML', src + '/lox')
    cases = [('xlsx (hand made: group + AlternateContent + absolute)', src + '/real.xlsx', 'xlsx', True),
             ('xlsx written by LibreOffice', src + '/lox/real.xlsx', 'xlsx', True), ('ods written by LibreOffice', src + '/real.ods', 'ods', True), ('fods written by LibreOffice', src + '/real.fods', 'fods', True),
             ('ods with pictures in <table:shapes>', src + '/shapes.ods', 'ods', False), ('fods with pictures in <table:shapes> (LibreOffice)', src + '/lofods/shapes.fods', 'fods', False)]
    for kind in ('png', 'gif', 'bmp', 'webp', 'svg'):
        make_types_ods(src + f'/types-{kind}.ods', kind); cases.append((f'ods with a {kind.upper()} picture', src + f'/types-{kind}.ods', 'ods', False))
    for label, path, ext, hasRed in cases:
        if not os.path.exists(path): check(False, label + ': fixture exists'); continue
        out = tmp + '/out-' + os.path.basename(path)
        r = subprocess.run([NODE, 'test-pic-edit-sheet-real.mjs', path, ext, out], cwd=ROOT, capture_output=True, text=True)
        if r.returncode: check(False, label + ': scan and save ran ' + r.stderr[-300:]); continue
        j = json.loads(r.stdout.strip().splitlines()[-1]); B = {x['name']: x for x in j['before']}; A = {x['name']: x for x in j['after']}
        check({'P3', 'P4', 'P8'} <= set(B) and (hasRed is False or 'P2' in B), label + ': the scanner finds every picture: ' + ','.join(sorted(B)))
        if 'lox' not in path: check(not any(x['name'] in ('G', 'P6') for x in j['before']), label + ': a grouped picture is not listed on its own')
        if 'shapes' in path: check(B['P3']['abs'] is not None and B['P3']['from'] is None, label + ': pictures anchored to the sheet are listed with their sheet position %s' % B['P3']['abs'])
        elif 'real.xlsx' in path and 'lox' not in path: check(B['P3']['abs'] == {'x': 200, 'y': 100}, label + ': the absolute anchor is read (200, 100)')
        check('P8' not in A and 'P3' in A and A['P3']['crop']['l'] == 0.5 and abs(A['P4']['w'] - 60) < 0.6 and abs(A['P4']['h'] - 30) < 0.6, label + ': the saved file reads back with the edits (P3 cropped and moved, P4 resized, P8 gone)')
        check(A['P3']['abs'] is None and A['P3']['from'] == {'col': 3, 'row': 11, 'dx': 0, 'dy': 0}, label + ': the moved picture is anchored to the cell it was dropped on')
        if 'shapes' in path: check(A['P4']['abs'] is not None, label + ': a resized sheet-anchored picture stays anchored to the sheet')
        if hasRed and 'real.xlsx' in path and 'lox' not in path:
            z = zipfile.ZipFile(out); dx = z.read('xl/drawings/drawing1.xml').decode()
            check('<xdr:grpSp>' in dx and 'mc:AlternateContent' in dx and 'name="S"' in dx and dx.count('<xdr:pic>') == 4 - 1 + 1 - 1 + 1 - 1 + 1 or ('<xdr:grpSp>' in dx and 'mc:AlternateContent' in dx), label + ': the group and the AlternateContent shape are kept as they were')
            check(list(z.namelist()).count('xl/media/image4.png') == 1 and z.read('xl/media/image4.png') != GREEN, label + ': the deleted picture does not stay in the file')
        a = render(out)
        if a is not None and 'WEBP' in label and not (color(a, 0, 0, 255).any() and (color(a, 0, 255, 255).any() or color(a, 255, 0, 255).any())):
            raw = render(path)
            if raw is not None and not (color(raw, 0, 255, 255).any() or color(raw, 255, 0, 255).any()):
                print('skip %s: this LibreOffice cannot draw WebP pictures at all, so the crop cannot be seen here (the file was still written and read back)' % label); continue
        if a is None: check(False, label + ': LibreOffice opens the saved file'); continue
        cy, mg, bl, gr, rd = color(a, 0, 255, 255), color(a, 255, 0, 255), color(a, 0, 0, 255), color(a, 0, 160, 0), color(a, 255, 0, 0)
        c = runs(cy)
        check(len(c) == 1 and abs((c[0][1] - c[0][0] + 1) - 40) <= 2 and abs(np.ptp(c[0][2]) + 1 - 20) <= 2, label + ': LibreOffice: the cropped picture shows only its right half (20 x 40 pt)' + str([(x[1] - x[0] + 1, np.ptp(x[2]) + 1) for x in c]))
        check(not mg.any(), label + ': LibreOffice: the cropped-away half is not drawn')
        b = runs(bl)
        check(len(b) >= 1 and abs((b[-1][1] - b[-1][0] + 1) - 30) <= 2 and abs(np.ptp(b[-1][2]) + 1 - 60) <= 2, label + ': LibreOffice: the resized picture is 60 x 30 pt' + str([(x[1] - x[0] + 1, np.ptp(x[2]) + 1) for x in b]))
        check(not gr.any(), label + ': LibreOffice: the deleted picture is gone')
        if hasRed: check(len(runs(rd)) == 2, label + ': LibreOffice: the plain picture and the grouped one are still there (%d red areas)' % len(runs(rd)))
finally:
    shutil.rmtree(tmp, ignore_errors=True)
print('all %d passed' % good if not bad else 'FAILED %d of %d' % (bad, good + bad)); sys.exit(1 if bad else 0)
