#!/usr/bin/env python3.12
"""Browser check (headless Firefox + selenium): a sheet opened in index_dev.html, then the sheet picture scanner (pic-scan/sheet.mjs)
is called directly: ids, boxes (pt), crop, z, can/why, image(). Synthetic files only.
Run: taskset -c 0-15 nice -n 10 python3.12 test-pic-edit-sheet.py"""
import sys, base64, functools, http.server, os, pathlib, shutil, struct, tempfile, threading, time, zipfile, zlib
from selenium import webdriver
import os as _os, sys as _sys; _sys.path.append(_os.path.join(_os.path.dirname(_os.path.abspath(__file__)), 'tests')); import page_modules  # in-page import() gets the page's own copy of each module (same ?v tag)
from selenium.webdriver.common.by import By
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service

root = pathlib.Path(__file__).resolve().parent
tmp = pathlib.Path(tempfile.mkdtemp(prefix='hmp-pes-'))
fails = []
def check(name, ok, info=''):
    print(('PASS ' if ok else 'FAIL ') + name, info)
    if not ok: fails.append(name)
def png(w, h, rgb):
    raw = b''.join(b'\0' + bytes(rgb) * w for _ in range(h))
    def ch(t, d): return struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d) & 0xffffffff)
    return b'\x89PNG\r\n\x1a\n' + ch(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 2, 0, 0, 0)) + ch(b'IDAT', zlib.compress(raw)) + ch(b'IEND', b'')
RED, GREEN = png(40, 20, (255, 0, 0)), png(30, 30, (0, 160, 0))
REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
def rels(items): return '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + ''.join(f'<Relationship Id="{i}" Type="{REL}/{t}" Target="{g}"/>' for i, t, g in items) + '</Relationships>'
E = 12700
def pic(i, rid, extra=''): return f'<xdr:pic><xdr:nvPicPr><xdr:cNvPr id="{i}" name="P{i}"/><xdr:cNvPicPr/></xdr:nvPicPr><xdr:blipFill><a:blip r:embed="{rid}"/>{extra}<a:stretch><a:fillRect/></a:stretch></xdr:blipFill><xdr:spPr><a:prstGeom prst="rect"/></xdr:spPr></xdr:pic>'
def frm(c, r, dx=0, dy=0): return f'<xdr:from><xdr:col>{c}</xdr:col><xdr:colOff>{dx*E}</xdr:colOff><xdr:row>{r}</xdr:row><xdr:rowOff>{dy*E}</xdr:rowOff></xdr:from>'
def make_xlsx(path):
    rows = ''.join(f'<row r="{r}">' + ''.join(f'<c r="{"ABCDEF"[c]}{r}"><v>{r*10+c}</v></c>' for c in range(6)) + '</row>' for r in range(1, 12))
    sheet = f'<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="{REL}"><dimension ref="A1:F11"/><sheetData>{rows}</sheetData><drawing r:id="rId1"/></worksheet>'
    drawing = (f'<?xml version="1.0"?><xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="{REL}">'
        f'<xdr:oneCellAnchor>{frm(2,3,10,4)}<xdr:ext cx="{30*E}" cy="{15*E}"/>{pic(2,"rId1")}<xdr:clientData/></xdr:oneCellAnchor>'
        f'<xdr:absoluteAnchor><xdr:pos x="{200*E}" y="{100*E}"/><xdr:ext cx="{40*E}" cy="{40*E}"/>{pic(4,"rId1")}<xdr:clientData/></xdr:absoluteAnchor>'
        f'<xdr:twoCellAnchor>{frm(0,6)}<xdr:to><xdr:col>1</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>8</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to>{pic(3,"rId2","<a:srcRect l=\"25000\" t=\"10000\"/>")}<xdr:clientData/></xdr:twoCellAnchor></xdr:wsDr>')
    with zipfile.ZipFile(path, 'w', zipfile.ZIP_DEFLATED) as z:
        z.writestr('[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/drawings/drawing1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/></Types>')
        z.writestr('_rels/.rels', rels([('rId1', 'officeDocument', 'xl/workbook.xml')]))
        z.writestr('xl/workbook.xml', f'<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="{REL}"><sheets><sheet name="One" sheetId="1" r:id="rId1"/></sheets></workbook>')
        z.writestr('xl/_rels/workbook.xml.rels', rels([('rId1', 'worksheet', 'worksheets/sheet1.xml')]))
        z.writestr('xl/worksheets/sheet1.xml', sheet); z.writestr('xl/worksheets/_rels/sheet1.xml.rels', rels([('rId1', 'drawing', '../drawings/drawing1.xml')]))
        z.writestr('xl/drawings/drawing1.xml', drawing); z.writestr('xl/drawings/_rels/drawing1.xml.rels', rels([('rId1', 'image', '../media/image1.png'), ('rId2', 'image', '../media/image2.png')]))
        z.writestr('xl/media/image1.png', RED); z.writestr('xl/media/image2.png', GREEN)
ODF = 'xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0" xmlns:xlink="http://www.w3.org/1999/xlink"'
def make_ods(path):
    fr = {(2, 3): '<draw:frame draw:name="A" text:anchor-type="paragraph" draw:z-index="5" svg:x="10pt" svg:y="4pt" svg:width="30pt" svg:height="15pt"><draw:image xlink:href="Pictures/a.png" xlink:type="simple"/></draw:frame>',
          (5, 1): '<draw:frame draw:name="B" text:anchor-type="paragraph" draw:z-index="2" draw:style-name="gr1" svg:x="0pt" svg:y="0pt" svg:width="30pt" svg:height="30pt"><draw:image xlink:href="Pictures/b.png" xlink:type="simple"/></draw:frame>'}
    shapes = '<table:shapes><draw:frame draw:name="S" draw:z-index="9" svg:x="200pt" svg:y="100pt" svg:width="40pt" svg:height="40pt"><draw:image xlink:href="Pictures/a.png" xlink:type="simple"/></draw:frame></table:shapes>'
    body = ''.join('<table:table-row>' + ''.join(f'<table:table-cell office:value-type="string">{fr.get((r, c), "")}<text:p>r{r}c{c}</text:p></table:table-cell>' for c in range(1, 5)) + '</table:table-row>' for r in range(1, 10))
    with zipfile.ZipFile(path, 'w') as z:
        z.writestr(zipfile.ZipInfo('mimetype'), 'application/vnd.oasis.opendocument.spreadsheet', zipfile.ZIP_STORED)
        z.writestr('content.xml', f'<?xml version="1.0"?><office:document-content {ODF} office:version="1.2"><office:automatic-styles><style:style style:name="gr1" style:family="graphic"><style:graphic-properties fo:clip="rect(5.625pt, 0pt, 0pt, 5.625pt)"/></style:style></office:automatic-styles><office:body><office:spreadsheet><table:table table:name="S">{shapes}<table:table-column table:number-columns-repeated="4"/>{body}</table:table></office:spreadsheet></office:body></office:document-content>')
        z.writestr('META-INF/manifest.xml', '<?xml version="1.0"?><manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.2"><manifest:file-entry manifest:full-path="/" manifest:media-type="application/vnd.oasis.opendocument.spreadsheet"/><manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/></manifest:manifest>')
        z.writestr('Pictures/a.png', RED); z.writestr('Pictures/b.png', GREEN)
make_xlsx(tmp / 'pics.xlsx'); make_ods(tmp / 'pics.ods')
(tmp / 'plain.csv').write_text('a,b\n1,2\n')

class H(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a, **k): pass
srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(H, directory=str(root)))
threading.Thread(target=srv.serve_forever, daemon=True).start()
prof = tempfile.mkdtemp(prefix='ffp-')
o = Options(); o.add_argument('-headless'); o.add_argument('-profile'); o.add_argument(prof); o.add_argument('--width=1280'); o.add_argument('--height=800')
gd = '/home/a/.cache/selenium/geckodriver/linux64/0.37.1/geckodriver'
d = page_modules.install(webdriver.Firefox(options=o, service=Service(gd) if os.path.exists(gd) else None))
def wait(js, t=20):
    end = time.time() + t
    while time.time() < end:
        v = d.execute_script(js)
        if v: return v
        time.sleep(.25)
SCAN = """const cb=arguments[arguments.length-1];(async()=>{const m=await import('/visual-viewers/pic-scan/sheet.mjs?v=0');const g=document.querySelector('.hsg');
 const ext=arguments[0];const container=g.parentElement;const ok=m.supports(ext,container);const l=ok?await m.scan({container,ext}):[];
 const out=[];for(const p of l){let im=null;try{const i=await p.image();im={mime:i.mime,w:i.pxWidth,h:i.pxHeight,n:i.bytes.length}}catch(e){im={err:String(e)}}
  out.push({id:p.id,page:p.page,x:p.x,y:p.y,w:p.width,h:p.height,at:p.at,crop:p.crop,z:p.z,kind:p.kind,can:p.can,why:p.why,el:!!p.el,im})}
 cb({ok,out})})().catch(e=>cb({err:String(e&&e.stack||e)}))"""
def scan(ext):
    return d.execute_async_script(SCAN.replace('arguments[0]', repr(ext)))
def open_file(path):
    d.find_element(By.ID, 'midi').send_keys(str(path))
    wait("return document.querySelectorAll('.hsg-cells .c').length>0")
    time.sleep(1.0)
near = lambda a, b, t=0.6: abs(a - b) <= t
try:
    d.get(f'http://127.0.0.1:{srv.server_address[1]}/index_dev.html'); time.sleep(4)
    open_file(tmp / 'pics.xlsx')
    wait("return document.querySelectorAll('.hsg-pics img').length>=3")
    r = scan('xlsx'); check('xlsx: scanner supports the open sheet', r.get('ok') is True, str(r)[:200])
    l = r.get('out', []); check('xlsx: three pictures found (one is anchored to the sheet)', len(l) == 3, str([(p['id'], p['w'], p['h']) for p in l]))
    if len(l) == 3:
        ab = next(p for p in l if p['id'].endswith('|1'))
        check('xlsx: a picture anchored to the sheet (absolute anchor) is found at 200,100 pt, 40 x 40, with a cell for `at`', near(ab['x'], 200, 1) and near(ab['y'], 100, 1) and near(ab['w'], 40) and ab['at']['col'] == 4 and ab['at']['row'] == 6 and near(ab['at']['dx'], 8, 1) and near(ab['at']['dy'], 10, 1), str((ab['x'], ab['y'], ab['at'])))
        a = next(p for p in l if p['id'].endswith('|0')); b = next(p for p in l if p['id'].endswith('|2'))
        check('xlsx: id = sheet|drawing part|anchor index', a['id'] == '0|xl/drawings/drawing1.xml|0' and b['id'].endswith('drawing1.xml|2'), a['id'])
        check('xlsx: one-cell picture: cell D4 offset 10/4 pt, size 30 x 15 pt', a['at'] == {'kind': 'cell', 'sheet': 0, 'row': 3, 'col': 2, 'dx': 10, 'dy': 4} and near(a['w'], 30) and near(a['h'], 15), str(a['at']) + f" {a['w']}x{a['h']}")
        check('xlsx: x/y are the sheet position in pt', a['x'] > 100 and a['y'] > 40, f"{a['x']},{a['y']}")
        check('xlsx: two-cell picture: size measured from the cells (grid px -> pt)', b['w'] > 20 and b['h'] > 20 and b['at']['row'] == 6 and b['at']['col'] == 0, f"{b['w']}x{b['h']} {b['at']}")
        check('xlsx: crop read from a:srcRect', near(b['crop']['l'], 0.25, 1e-6) and near(b['crop']['t'], 0.10, 1e-6) and b['crop']['r'] == 0 and a['crop']['l'] == 0, str(b['crop']))
        check('xlsx: z = anchor order', a['z'] < b['z'], f"{a['z']} {b['z']}")
        check('xlsx: every tool is on and kind is cell', all(a['can'].values()) and a['kind'] == 'cell', str(a['can']))
        check('xlsx: image() gives the original PNG for Copy', a['im'].get('mime') == 'image/png' and a['im'].get('w') == 40 and a['im'].get('h') == 20, str(a['im']))
        check('xlsx: the picture element is given (for hiding while editing)', a['el'] is True)
        # zoom 150%: the same pt values
        d.execute_script("document.querySelector('.hsg').hmpGrid.setZoom(1.5)"); time.sleep(.8)
        l2 = scan('xlsx').get('out', []); a2 = next((p for p in l2 if p['id'].endswith('|0')), None)
        check('xlsx: at zoom 150% the box in pt is the same', bool(a2) and near(a2['w'], 30) and near(a2['h'], 15) and near(a2['x'], a['x'], 1) and near(a2['y'], a['y'], 1), str(a2 and (a2['x'], a2['y'], a2['w'])))
        d.execute_script("document.querySelector('.hsg').hmpGrid.setZoom(1)")
    d.execute_script("document.querySelector('.hsg').hmpGrid.scrollTo(0,0)"); time.sleep(.6)
    d.save_screenshot('/tmp/claude-1000/s/820384823152/scratchpad/pic-sheet/sheet-xlsx-1280.png')
    open_file(tmp / 'pics.ods')
    wait("return document.querySelectorAll('.hsg-pics img').length>=3")
    r = scan('ods'); l = r.get('out', []); check('ods: three pictures found (one in <table:shapes>)', len(l) == 3, str(r)[:200])
    if len(l) == 3:
        sh = next(p for p in l if p['id'] == '0|0')
        check('ods: a picture in <table:shapes> is anchored to the sheet: 200,100 pt', near(sh['x'], 200, 1) and near(sh['y'], 100, 1) and near(sh['w'], 40), str((sh['x'], sh['y'], sh['at'])))
        a = next(p for p in l if p['id'] == '0|1'); b = next(p for p in l if p['id'] == '0|2')
        check('ods: id = sheet|frame ordinal; cell and size', a['at'] == {'kind': 'cell', 'sheet': 0, 'row': 1, 'col': 2, 'dx': 10, 'dy': 4} and near(a['w'], 30) and near(a['h'], 15), str(a['at']))
        check('ods: fo:clip read as the crop (5.625 of 22.5 pt = 0.25)', near(b['crop']['l'], 0.25, 1e-3) and near(b['crop']['t'], 0.25, 1e-3), str(b['crop']))
        check('ods: z = draw:z-index', a['z'] == 5 and b['z'] == 2, f"{a['z']} {b['z']}")
        check('ods: image() works', a['im'].get('mime') == 'image/png', str(a['im']))
    open_file(tmp / 'plain.csv')
    r = scan('csv'); check('csv: the scanner does not take a csv (no pictures of their own)', r.get('ok') is False and r.get('out') == [], str(r))
    d.set_window_size(390, 844); time.sleep(1)
    open_file(tmp / 'pics.xlsx'); wait("return document.querySelectorAll('.hsg-pics img').length>=1")
    d.execute_script("document.querySelectorAll('dialog[open]').forEach(x=>x.close());document.querySelector('.hsg').hmpGrid.scrollTo(0,0)"); time.sleep(.6)
    d.save_screenshot('/tmp/claude-1000/s/820384823152/scratchpad/pic-sheet/sheet-xlsx-390.png')
finally:
    d.quit(); shutil.rmtree(prof, ignore_errors=True); shutil.rmtree(tmp, ignore_errors=True)
print('FAILED ' + ', '.join(fails) if fails else 'all passed'); sys.exit(1 if fails else 0)
