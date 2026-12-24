#!/usr/bin/env python3.12
"""Big workbooks: a 3 000 000-row xlsx (about 520 MB of sheet XML, 70 MB zipped) and an ods of 780 MB of content.xml, each with three pictures at rows
3, 2 000 000 and 2 900 000. The sheet picture scanner (and, for xlsx, an edit + save of existing pictures) must work with a small, bounded memory
(peak RSS well under 400 MB) and no size cap. Synthetic files only. Takes about a minute. Run: python3.12 test-pic-edit-sheet-big.py"""
import json, os, shutil, struct, subprocess, sys, tempfile, zipfile, zlib, resource
ROOT = os.path.dirname(os.path.abspath(__file__))
NODE = os.environ.get('NODE') or ('/home/a/build/emsdk/node/24.19.0_64bit/bin/node' if os.path.exists('/home/a/build/emsdk/node/24.19.0_64bit/bin/node') else shutil.which('node'))
bad = good = 0
def check(c, m):
    global bad, good
    print(('ok   ' if c else 'FAIL ') + m); good += bool(c); bad += (not c)
def png(w, h, rgb):
    raw = b''.join(b'\0' + bytes(rgb) * w for _ in range(h))
    def ch(t, d): return struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d) & 0xffffffff)
    return b'\x89PNG\r\n\x1a\n' + ch(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 2, 0, 0, 0)) + ch(b'IDAT', zlib.compress(raw)) + ch(b'IEND', b'')
REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'; E = 12700; ROWS = 3000000; AT = (3, 2000000, 2900000)
def rels(items): return '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + ''.join(f'<Relationship Id="{i}" Type="{REL}/{t}" Target="{g}"/>' for i, t, g in items) + '</Relationships>'
def make_xlsx(path, drawing=True):
    pic = lambda i: f'<xdr:pic><xdr:nvPicPr><xdr:cNvPr id="{i}" name="P{i}"/><xdr:cNvPicPr/></xdr:nvPicPr><xdr:blipFill><a:blip r:embed="rId1"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill><xdr:spPr><a:prstGeom prst="rect"/></xdr:spPr></xdr:pic>'
    dr = f'<?xml version="1.0"?><xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="{REL}">'
    for k, r in enumerate(AT): dr += f'<xdr:oneCellAnchor><xdr:from><xdr:col>{k+1}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>{r}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from><xdr:ext cx="{40*E}" cy="{40*E}"/>{pic(k+2)}<xdr:clientData/></xdr:oneCellAnchor>'
    with zipfile.ZipFile(path, 'w', zipfile.ZIP_DEFLATED, compresslevel=1) as z:
        z.writestr('[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/drawings/drawing1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/></Types>')
        z.writestr('_rels/.rels', rels([('rId1', 'officeDocument', 'xl/workbook.xml')]))
        z.writestr('xl/workbook.xml', f'<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="{REL}"><sheets><sheet name="One" sheetId="1" r:id="rId1"/></sheets></workbook>')
        z.writestr('xl/_rels/workbook.xml.rels', rels([('rId1', 'worksheet', 'worksheets/sheet1.xml')]))
        with z.open('xl/worksheets/sheet1.xml', 'w', force_zip64=True) as f:
            f.write(f'<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="{REL}"><sheetData>'.encode())
            for r0 in range(1, ROWS + 1, 10000):
                f.write(''.join(f'<row r="{r}"><c r="A{r}"><v>{r}</v></c><c r="B{r}" t="inlineStr"><is><t>row number {r} of the big sheet</t></is></c><c r="C{r}"><v>{r*3}</v></c></row>' for r in range(r0, r0 + 10000)).encode())
            f.write(b'</sheetData><pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/>' + (b'<drawing r:id="rId1"/>' if drawing else b'') + b'</worksheet>')
        if not drawing: return
        z.writestr('xl/worksheets/_rels/sheet1.xml.rels', rels([('rId1', 'drawing', '../drawings/drawing1.xml')]))
        z.writestr('xl/drawings/drawing1.xml', dr + '</xdr:wsDr>'); z.writestr('xl/drawings/_rels/drawing1.xml.rels', rels([('rId1', 'image', '../media/image1.png')])); z.writestr('xl/media/image1.png', png(40, 40, (255, 0, 0)))
ODF = 'xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0" xmlns:xlink="http://www.w3.org/1999/xlink"'
def make_ods(path):
    fr = {r + 1: f'<draw:frame draw:name="F{k}" text:anchor-type="paragraph" svg:x="{k+1}pt" svg:y="1pt" svg:width="40pt" svg:height="40pt"><draw:image xlink:href="Pictures/a.png" xlink:type="simple"/></draw:frame>' for k, r in enumerate(AT)}
    with zipfile.ZipFile(path, 'w', zipfile.ZIP_DEFLATED, compresslevel=1) as z:
        z.writestr(zipfile.ZipInfo('mimetype'), 'application/vnd.oasis.opendocument.spreadsheet', zipfile.ZIP_STORED)
        z.writestr('META-INF/manifest.xml', '<?xml version="1.0"?><manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.2"><manifest:file-entry manifest:full-path="/" manifest:media-type="application/vnd.oasis.opendocument.spreadsheet"/><manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/><manifest:file-entry manifest:full-path="Pictures/a.png" manifest:media-type="image/png"/></manifest:manifest>')
        z.writestr('Pictures/a.png', png(40, 40, (255, 0, 0)))
        with z.open('content.xml', 'w', force_zip64=True) as f:
            f.write(f'<?xml version="1.0"?><office:document-content {ODF} office:version="1.2"><office:body><office:spreadsheet><table:table table:name="S"><table:table-column table:number-columns-repeated="4"/>'.encode())
            for r0 in range(1, ROWS + 1, 10000):
                f.write(''.join(f'<table:table-row><table:table-cell office:value-type="float" office:value="{r}">{fr.get(r, "")}<text:p>{r}</text:p></table:table-cell><table:table-cell office:value-type="string"><text:p>row number {r} of the big sheet</text:p></table:table-cell></table:table-row>' for r in range(r0, r0 + 10000)).encode())
            f.write(b'</table:table></office:spreadsheet></office:body></office:document-content>')
tmp = tempfile.mkdtemp(prefix='picbig-')
def run(mode, path, ext):
    r = subprocess.run(['/usr/bin/time', '-f', '%M', 'taskset', '-c', '0-15', 'nice', '-n', '10', NODE, 'test-pic-edit-sheet-big.mjs', mode, path, ext], cwd=ROOT, capture_output=True, text=True)
    return (json.loads(r.stdout.strip().splitlines()[-1]) if r.returncode == 0 and r.stdout.strip() else None), int(r.stderr.strip().splitlines()[-1]) // 1024 if r.stderr.strip() else -1, r.stderr
try:
    if not NODE or not os.path.exists('/usr/bin/time'): print('skip: node or /usr/bin/time is missing'); sys.exit(0)
    x, o, nd = tmp + '/big.xlsx', tmp + '/big.ods', tmp + '/nodrawing.xlsx'; make_xlsx(x); make_ods(o); make_xlsx(nd, drawing=False)
    zi = zipfile.ZipFile(x).getinfo('xl/worksheets/sheet1.xml'); check(zi.file_size > 400 * 1048576, 'the xlsx sheet is %d MB of XML (the old limit was 160 MB)' % (zi.file_size // 1048576))
    for label, path, ext, mode in (('xlsx scan', x, 'xlsx', 'scan'), ('xlsx edit + save', x, 'xlsx', 'save'), ('ods scan', o, 'ods', 'scan')):
        res, peak, err = run(mode, path, ext)
        if res is None: check(False, label + ': ran ' + err[-300:]); continue
        check(res['pictures'] == [r for r in AT], label + ': all three pictures found, including the one at row 2 900 000')
        check(peak < 400, label + ': peak memory %d MB (the sheet XML is not held in memory)' % peak)
        if mode == 'save': check(res['saved'] > 60 * 1048576 and res['saveExt'] == 'xlsx', label + ': the saved workbook is complete (%d MB written)' % (res['saved'] // 1048576))
    # a new picture on a huge sheet that has no drawing yet: the sheet streams through, the <drawing> tag goes in after </sheetData>
    out = tmp + '/added.xlsx'
    r = subprocess.run(['/usr/bin/time', '-f', '%M', 'taskset', '-c', '0-15', 'nice', '-n', '10', NODE, 'test-pic-edit-sheet-big.mjs', 'add', nd, 'xlsx', out], cwd=ROOT, capture_output=True, text=True)
    peak = int(r.stderr.strip().splitlines()[-1]) // 1024 if r.stderr.strip() else -1
    ok = r.returncode == 0 and os.path.exists(out)
    check(ok, 'new picture on a huge sheet without a drawing: saved' + ('' if ok else ' ' + r.stderr[-300:]))
    check(ok and peak < 400, 'new picture on a huge sheet: peak memory %d MB (the sheet XML is not held in memory)' % peak)
    if ok:
        zo, zn = zipfile.ZipFile(nd), zipfile.ZipFile(out)
        check(zn.testzip() is None, 'the saved workbook passes the zip CRC test (streamed part, data descriptor)')
        a, b = zo.getinfo('xl/worksheets/sheet1.xml'), zn.getinfo('xl/worksheets/sheet1.xml')
        check(b.file_size == a.file_size + len('<drawing r:id="rId1"/>'), 'the sheet grew by exactly the drawing tag (%d bytes)' % (b.file_size - a.file_size))
        data_tail = b''
        with zn.open('xl/worksheets/sheet1.xml') as f:
            while True:
                c = f.read(1 << 24)
                if not c: break
                data_tail = (data_tail + c)[-600:]
        check(b'</sheetData><pageMargins' in data_tail and data_tail.rstrip().endswith(b'<drawing r:id="rId1"/></worksheet>'), 'the tag sits after pageMargins, before </worksheet> (CT_Worksheet order)')
        check('xl/drawings/drawing1.xml' in zn.namelist() and any(n.startswith('xl/media/') for n in zn.namelist()) and b'xl/drawings/drawing1.xml' in zn.read('xl/worksheets/_rels/sheet1.xml.rels').replace(b'../', b'xl/'), 'the drawing, its picture and the sheet relationship were added')
finally:
    shutil.rmtree(tmp, ignore_errors=True)
print('all %d passed' % good if not bad else 'FAILED %d of %d' % (bad, good + bad)); sys.exit(1 if bad else 0)
