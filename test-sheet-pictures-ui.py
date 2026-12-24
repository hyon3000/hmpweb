#!/usr/bin/env python3.12
"""Browser check (headless Firefox + selenium): the sheet grid shows the pictures a file holds at their cell, pictureTarget / cellBoxRect agree,
and Save As with pictures works through the real worker for xlsx, ods, csv and (when soffice is installed) xls, with the saved file shown again.
Synthetic files only. Run: taskset -c 0-15 nice -n 10 python3.12 test-sheet-pictures-ui.py"""
import base64, functools, http.server, json, os, pathlib, shutil, struct, subprocess, sys, tempfile, threading, time, zipfile, zlib
from selenium import webdriver
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service

root = pathlib.Path(__file__).resolve().parent
tmp = pathlib.Path(tempfile.mkdtemp(prefix='hmp-sp-'))
fails = []
def check(name, ok, info=''):
    print(('PASS ' if ok else 'FAIL ') + name, info)
    if not ok: fails.append(name)

def png(w, h, rgb):
    raw = b''.join(b'\0' + bytes(rgb) * w for _ in range(h))
    def ch(t, d): return struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d) & 0xffffffff)
    return b'\x89PNG\r\n\x1a\n' + ch(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 2, 0, 0, 0)) + ch(b'IDAT', zlib.compress(raw)) + ch(b'IEND', b'')
RED = png(40, 20, (255, 0, 0))
REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
def rels(items): return '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + ''.join(f'<Relationship Id="{i}" Type="{REL}/{t}" Target="{g}"/>' for i, t, g in items) + '</Relationships>'
def make_xlsx(path):
    rows = ''.join(f'<row r="{r}">' + ''.join(f'<c r="{"ABCD"[c]}{r}"><v>{r*10+c}</v></c>' for c in range(4)) + '</row>' for r in range(1, 9))
    sheet = f'<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="{REL}"><dimension ref="A1:D8"/><sheetData>{rows}</sheetData><pageMargins left="1" right="1" top="1" bottom="1" header="0.5" footer="0.5"/><drawing r:id="rId1"/></worksheet>'
    drawing = f'<?xml version="1.0"?><xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="{REL}"><xdr:oneCellAnchor><xdr:from><xdr:col>2</xdr:col><xdr:colOff>{10*12700}</xdr:colOff><xdr:row>3</xdr:row><xdr:rowOff>{4*12700}</xdr:rowOff></xdr:from><xdr:ext cx="{30*12700}" cy="{15*12700}"/><xdr:pic><xdr:nvPicPr><xdr:cNvPr id="2" name="P"/><xdr:cNvPicPr/></xdr:nvPicPr><xdr:blipFill><a:blip r:embed="rId1"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill><xdr:spPr><a:prstGeom prst="rect"/></xdr:spPr></xdr:pic><xdr:clientData/></xdr:oneCellAnchor></xdr:wsDr>'
    with zipfile.ZipFile(path, 'w', zipfile.ZIP_DEFLATED) as z:
        z.writestr('[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/drawings/drawing1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/></Types>')
        z.writestr('_rels/.rels', rels([('rId1', 'officeDocument', 'xl/workbook.xml')]))
        z.writestr('xl/workbook.xml', f'<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="{REL}"><sheets><sheet name="One" sheetId="1" r:id="rId1"/></sheets></workbook>')
        z.writestr('xl/_rels/workbook.xml.rels', rels([('rId1', 'worksheet', 'worksheets/sheet1.xml')]))
        z.writestr('xl/worksheets/sheet1.xml', sheet); z.writestr('xl/worksheets/_rels/sheet1.xml.rels', rels([('rId1', 'drawing', '../drawings/drawing1.xml')]))
        z.writestr('xl/drawings/drawing1.xml', drawing); z.writestr('xl/drawings/_rels/drawing1.xml.rels', rels([('rId1', 'image', '../media/image1.png')])); z.writestr('xl/media/image1.png', RED)
make_xlsx(tmp / 'with-picture.xlsx')
(tmp / 'plain.csv').write_text('name,qty\nap,1\nbe,2\ncu,3\ndo,4\nel,5\nfa,6\n')
ODF = 'xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0"'
with zipfile.ZipFile(tmp / 'plain.ods', 'w') as z:
    z.writestr(zipfile.ZipInfo('mimetype'), 'application/vnd.oasis.opendocument.spreadsheet', zipfile.ZIP_STORED)
    z.writestr('content.xml', f'<?xml version="1.0"?><office:document-content {ODF} office:version="1.2"><office:body><office:spreadsheet><table:table table:name="S"><table:table-column table:number-columns-repeated="3"/>' + ''.join(f'<table:table-row><table:table-cell office:value-type="string"><text:p>r{i}</text:p></table:table-cell></table:table-row>' for i in range(1, 9)) + '</table:table></office:spreadsheet></office:body></office:document-content>')
    z.writestr('META-INF/manifest.xml', '<?xml version="1.0"?><manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.2"><manifest:file-entry manifest:full-path="/" manifest:media-type="application/vnd.oasis.opendocument.spreadsheet"/><manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/></manifest:manifest>')
soffice = shutil.which('soffice')
if soffice:
    subprocess.run(['taskset', '-c', '0-15', 'nice', '-n', '10', soffice, f'-env:UserInstallation=file://{tmp}/lo', '--headless', '--convert-to', 'xls', '--outdir', str(tmp), str(tmp / 'plain.csv')], capture_output=True, timeout=180)
    (tmp / 'plain.xls').exists() or print('note: soffice could not make an .xls')
else: print('skip xls: soffice is not on PATH')

HARNESS = """<!doctype html><meta charset=utf-8><body style="margin:0"><div id=c style="width:900px;height:600px"></div><script type=module>
import {mountSheetFile} from '/visual-viewers/sheet-view.mjs';
import {pictureTarget,cellBoxRect} from '/visual-viewers/sheet-grid.mjs';
window.api={pictureTarget,cellBoxRect};
window.openFile=async(name,b64)=>{const c=document.getElementById('c');if(window.cleanup)window.cleanup();c.textContent='';
 const bin=atob(b64),u=new Uint8Array(bin.length);for(let i=0;i<bin.length;i++)u[i]=bin.charCodeAt(i);
 window.cleanup=await mountSheetFile(new File([u],name),c,{});return true};
window.saveWith=async(pics)=>{const g=document.querySelector('.hsg');const parts=[];
 const plan=await g.hmpSheet.picturePlan();
 const r=await g.hmpSheet.exportTo({pictures:pics.map(p=>({...p,image:{...p.image,bytes:Uint8Array.from(atob(p.image.b64),c=>c.charCodeAt(0))}})),onChunk:async u=>{parts.push(u)}});
 const blob=new Blob(parts);const ab=new Uint8Array(await blob.arrayBuffer());let s='';for(let i=0;i<ab.length;i+=8192)s+=String.fromCharCode.apply(null,ab.subarray(i,i+8192));
 return {r,plan,b64:btoa(s)}};
window.ready=true;
</script>"""
class H(http.server.SimpleHTTPRequestHandler):
    def do_GET(self):
        if self.path.startswith('/__harness'):
            b = HARNESS.encode(); self.send_response(200); self.send_header('Content-Type', 'text/html'); self.send_header('Content-Length', str(len(b))); self.end_headers(); self.wfile.write(b); return
        super().do_GET()
    def log_message(self, *a, **k): pass
srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(H, directory=str(root)))
threading.Thread(target=srv.serve_forever, daemon=True).start()
prof = tempfile.mkdtemp(prefix='ffp-')
o = Options(); o.add_argument('-headless'); o.add_argument('-profile'); o.add_argument(prof); o.add_argument('--width=1100'); o.add_argument('--height=800')
gd = '/home/a/.cache/selenium/geckodriver/linux64/0.37.1/geckodriver'
d = webdriver.Firefox(options=o, service=Service(gd) if os.path.exists(gd) else None)
def b64(p): return base64.b64encode(pathlib.Path(p).read_bytes()).decode()
def wait(js, t=15):
    end = time.time() + t
    while time.time() < end:
        v = d.execute_script(js)
        if v: return v
        time.sleep(.2)
    return None
def open_file(path):
    d.execute_script('return openFile(arguments[0],arguments[1])', pathlib.Path(path).name, b64(path)) if False else d.execute_async_script('const [n,b,cb]=arguments;openFile(n,b).then(()=>cb(true))', pathlib.Path(path).name, b64(path))
    wait("return document.querySelectorAll('.hsg-cells .c').length>0")
IMG = "const im=document.querySelector('.hsg-pics img');if(!im||!im.complete||!im.naturalWidth)return null;const r=im.getBoundingClientRect();return {l:r.left,t:r.top,w:r.width,h:r.height,nw:im.naturalWidth}"
def pic_check(label, col, row, dx, dy, w, h):
    got = wait('return (()=>{' + IMG + '})()')
    if not got: check(label + ': picture is shown', False); return
    box = d.execute_script('const r=api.cellBoxRect(0,arguments[0],arguments[1]);return r&&{l:r.left,t:r.top,w:r.width,h:r.height}', row, col)
    z = 1.0
    ok = box and abs(got['l'] - (box['l'] + dx * 4 / 3)) < 1.5 and abs(got['t'] - (box['t'] + dy * 4 / 3)) < 1.5 and abs(got['w'] - w * 4 / 3) < 1.5 and abs(got['h'] - h * 4 / 3) < 1.5
    check(label + ': picture is shown at its cell, offset and size', bool(ok), f'img={got} cell={box}')
try:
    d.get(f'http://127.0.0.1:{srv.server_address[1]}/__harness'); wait('return window.ready===true')
    open_file(tmp / 'with-picture.xlsx')
    pic_check('xlsx', 2, 3, 10, 4, 30, 15)
    box = d.execute_script('const r=api.cellBoxRect(0,3,2);return {l:r.left,t:r.top,w:r.width,h:r.height}')
    hit = d.execute_script('return api.pictureTarget(arguments[0],arguments[1])', box['l'] + 20, box['t'] + 8)
    check('pictureTarget finds the cell and the offset in pt', hit and hit['kind'] == 'cell' and hit['sheet'] == 0 and hit['row'] == 3 and hit['col'] == 2 and abs(hit['dx'] - 15) < .6 and abs(hit['dy'] - 6) < .6, str(hit))
    check('pictureTarget is null outside the cells', d.execute_script('return api.pictureTarget(2,2)') is None)
    # zoom: the picture follows the cell
    d.execute_script("document.querySelector('.hsg').hmpGrid.setZoom(1.5)"); time.sleep(.6)
    got = wait('return (()=>{' + IMG + '})()'); box = d.execute_script('const r=api.cellBoxRect(0,3,2);return {l:r.left,t:r.top}')
    check('zoom 150%: the picture stays at its cell', bool(got and box and abs(got['l'] - (box['l'] + 10 * 4 / 3 * 1.5)) < 2 and abs(got['w'] - 30 * 4 / 3 * 1.5) < 2), f'{got} {box}')
    d.execute_script("document.querySelector('.hsg').hmpGrid.setZoom(1)")
    # Save As with pictures
    PIC = {'image': {'b64': base64.b64encode(RED).decode(), 'mime': 'image/png', 'pxWidth': 40, 'pxHeight': 20, 'name': 'red.png'}, 'width': 30, 'height': 15, 'at': {'kind': 'cell', 'sheet': 0, 'row': 5, 'col': 1, 'dx': 6, 'dy': 3}}
    for src, ext, want_ext, note in [('with-picture.xlsx', 'xlsx', 'xlsx', None), ('plain.ods', 'ods', 'ods', None), ('plain.csv', 'csv', 'xlsx', "A CSV file can't hold pictures, so this copy is saved as an Excel workbook (.xlsx)."), ('plain.xls', 'xls', 'xlsx', "Pictures can't be added to old .xls files, so this copy is saved as .xlsx.")]:
        if not (tmp / src).exists(): print('skip', src); continue
        open_file(tmp / src)
        d.execute_script("document.querySelector('.hsg').hmpGrid.applyEdits([[0,2,2,'Edited'],[0,7,1,'12.5']])"); time.sleep(.6)
        res = d.execute_async_script('saveWith(arguments[0]).then(r=>arguments[1](r),e=>arguments[1]({error:String(e)}))', [PIC])
        check(f'{ext}: Save As with a picture returns a file', 'error' not in res and res['r']['bytes'] > 500, str(res.get('error') or res['r']))
        if 'error' in res: continue
        check(f'{ext}: plan says .{want_ext}' + (' and has the note' if note else ''), res['plan']['ext'] == want_ext and res['plan']['note'] == note, str(res['plan']))
        out = tmp / ('saved-' + ext + '.' + res['r']['ext']); out.write_bytes(base64.b64decode(res['b64']))
        open_file(out)
        txt = d.execute_script("return [...document.querySelectorAll('.hsg-cells .c')].map(e=>e.textContent)")
        check(f'{ext}: the saved file shows the edited cells', 'Edited' in txt and '12.5' in txt, str(txt[:12]))
        pic_check(f'{ext}→{want_ext} (reopened)', 1, 5, 6, 3, 30, 15) if ext != 'xlsx' else None
        txt2 = None
        if ext == 'xlsx':
            n = d.execute_script("return document.querySelectorAll('.hsg-pics img').length"); check('xlsx: the reopened file shows both the old and the new picture', n == 2, str(n))
finally:
    d.quit(); shutil.rmtree(prof, ignore_errors=True); shutil.rmtree(tmp, ignore_errors=True)
print('FAILED ' + ', '.join(fails) if fails else 'all passed'); sys.exit(1 if fails else 0)
