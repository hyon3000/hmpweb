#!/usr/bin/env python3.12
"""Picture editing in spreadsheets, end to end in headless Firefox (index_dev.html), for xlsx, ods and fods: pictures anchored to a cell, to two cells,
to the sheet (absolute anchor / <table:shapes>), overlapping ones, one on a second sheet tab and one far down the sheet. Click selects; resize; crop;
drag to another cell; z-order; Ctrl+C / X / V; Delete; Undo / Redo; Save As; the saved file opened again in HMP; LibreOffice pixel probes; screenshots at
1280 x 800 and at phone width (390 css px).
Run: taskset -c 0-15 nice -n 10 python3.12 test-pic-edit-sheet-ui.py [xlsx,ods,fods] [shots_dir]
Synthetic files only. Needs soffice + poppler + Pillow + numpy for the LibreOffice part (skipped when missing)."""
import functools, glob, http.server, io, json, os, pathlib, shutil, struct, subprocess, sys, tempfile, threading, time, zipfile, zlib
from selenium import webdriver
import os as _os, sys as _sys; _sys.path.append(_os.path.join(_os.path.dirname(_os.path.abspath(__file__)), 'tests')); import page_modules  # in-page import() gets the page's own copy of each module (same ?v tag)
from selenium.webdriver.common.action_chains import ActionChains
from selenium.webdriver.common.by import By
from selenium.webdriver.common.keys import Keys
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service

root = pathlib.Path(__file__).resolve().parent
formats = (sys.argv[1] if len(sys.argv) > 1 else 'xlsx,ods,fods').split(',')
shots = pathlib.Path(sys.argv[2] if len(sys.argv) > 2 else tempfile.mkdtemp(prefix='hmp-sheetshots-')); shots.mkdir(parents=True, exist_ok=True)
tmp = pathlib.Path(tempfile.mkdtemp(prefix='hmp-sheetui-'))
fails = []
def check(name, ok, info=''):
    print(('PASS ' if ok else 'FAIL ') + name, info, flush=True)
    if not ok: fails.append(name)

# ------------------------------------------------------------------ fixtures
def png(w, h, left, right=None):
    right = right or left
    raw = b''.join(b'\0' + b''.join(bytes(left if x < w // 2 else right) for x in range(w)) for _ in range(h))
    def ch(t, d): return struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d) & 0xffffffff)
    return b'\x89PNG\r\n\x1a\n' + ch(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 2, 0, 0, 0)) + ch(b'IDAT', zlib.compress(raw)) + ch(b'IEND', b'')
MAG, CYAN, GREEN, BLUE, ORANGE, PURPLE, YELLOW, RED = (255, 0, 255), (0, 255, 255), (0, 160, 0), (0, 0, 255), (255, 128, 0), (128, 0, 255), (255, 255, 0), (255, 0, 0)
IMG = {'A': png(80, 40, MAG, CYAN), 'B': png(96, 45, GREEN), 'ABS': png(60, 40, BLUE), 'Z1': png(60, 40, ORANGE), 'Z2': png(60, 40, PURPLE), 'FAR': png(60, 40, YELLOW), 'M': png(60, 40, RED)}
# name -> (sheet, col, row, dx, dy, w, h, anchor kind)   (pt; col / row 0-based)
PICS = {'A': (0, 2, 3, 4, 2, 80, 40, 'one'), 'B': (0, 0, 11, 0, 0, 96, 45, 'two'), 'ABS': (0, 0, 0, 300, 100, 60, 40, 'abs'),
        'Z1': (0, 9, 1, 0, 0, 60, 40, 'one'), 'Z2': (0, 9, 1, 30, 10, 60, 40, 'one'), 'FAR': (0, 2, 2999, 0, 0, 60, 40, 'one'), 'M': (1, 1, 2, 0, 0, 60, 40, 'one')}
REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'; E = 12700
def rels(items): return '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + ''.join(f'<Relationship Id="{i}" Type="{REL}/{t}" Target="{g}"/>' for i, t, g in items) + '</Relationships>'
def xpic(i, name, rid): return f'<xdr:pic><xdr:nvPicPr><xdr:cNvPr id="{i}" name="{name}" descr="{name}"/><xdr:cNvPicPr/></xdr:nvPicPr><xdr:blipFill><a:blip r:embed="{rid}"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill><xdr:spPr><a:prstGeom prst="rect"/></xdr:spPr></xdr:pic>'
def make_xlsx(path):
    names = list(PICS); drawings = {0: '', 1: ''}; drels = {0: [], 1: []}
    for i, n in enumerate(names):
        sh, c, r, dx, dy, w, h, kind = PICS[n]; rid = f'rId{len(drels[sh]) + 1}'; drels[sh].append((rid, 'image', f'../media/{n}.png'))
        fr = f'<xdr:from><xdr:col>{c}</xdr:col><xdr:colOff>{int(dx*E)}</xdr:colOff><xdr:row>{r}</xdr:row><xdr:rowOff>{int(dy*E)}</xdr:rowOff></xdr:from>'
        if kind == 'abs': drawings[sh] += f'<xdr:absoluteAnchor><xdr:pos x="{dx*E}" y="{dy*E}"/><xdr:ext cx="{w*E}" cy="{h*E}"/>{xpic(i+2, n, rid)}<xdr:clientData/></xdr:absoluteAnchor>'
        elif kind == 'two': drawings[sh] += f'<xdr:twoCellAnchor>{fr}<xdr:to><xdr:col>{c+2}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>{r+3}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to>{xpic(i+2, n, rid)}<xdr:clientData/></xdr:twoCellAnchor>'
        else: drawings[sh] += f'<xdr:oneCellAnchor>{fr}<xdr:ext cx="{w*E}" cy="{h*E}"/>{xpic(i+2, n, rid)}<xdr:clientData/></xdr:oneCellAnchor>'
    rows = lambda n: ''.join(f'<row r="{r}"><c r="A{r}"><v>{r}</v></c><c r="B{r}"><v>{r*2}</v></c></row>' for r in range(1, n + 1))
    sheet = lambda n, extra: f'<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="{REL}"><sheetData>{rows(n)}<row r="3030"><c r="A3030"><v>1</v></c></row></sheetData><drawing r:id="rId1"/></worksheet>'
    NS = f'xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="{REL}"'
    with zipfile.ZipFile(path, 'w', zipfile.ZIP_DEFLATED) as z:
        z.writestr('[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' + ''.join(f'<Override PartName="/xl/worksheets/sheet{k}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/drawings/drawing{k}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>' for k in (1, 2)) + '</Types>')
        z.writestr('_rels/.rels', rels([('rId1', 'officeDocument', 'xl/workbook.xml')]))
        z.writestr('xl/workbook.xml', f'<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="{REL}"><sheets><sheet name="One" sheetId="1" r:id="rId1"/><sheet name="Two" sheetId="2" r:id="rId2"/></sheets></workbook>')
        z.writestr('xl/_rels/workbook.xml.rels', rels([('rId1', 'worksheet', 'worksheets/sheet1.xml'), ('rId2', 'worksheet', 'worksheets/sheet2.xml')]))
        for k, sh in ((1, 0), (2, 1)):
            z.writestr(f'xl/worksheets/sheet{k}.xml', sheet(40, '')); z.writestr(f'xl/worksheets/_rels/sheet{k}.xml.rels', rels([('rId1', 'drawing', f'../drawings/drawing{k}.xml')]))
            z.writestr(f'xl/drawings/drawing{k}.xml', f'<?xml version="1.0"?><xdr:wsDr {NS}>{drawings[sh]}</xdr:wsDr>'); z.writestr(f'xl/drawings/_rels/drawing{k}.xml.rels', rels(drels[sh]))
        for n in names: z.writestr(f'xl/media/{n}.png', IMG[n])
ODF = 'xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0" xmlns:xlink="http://www.w3.org/1999/xlink"'
def ods_content(flat):
    def image(n): return f'<draw:image><office:binary-data>{__import__("base64").b64encode(IMG[n]).decode()}</office:binary-data></draw:image>' if flat else f'<draw:image xlink:href="Pictures/{n}.png" xlink:type="simple"/>'
    def table(sh, name, nrows):
        incell, shapes = {}, ''
        for n, (s, c, r, dx, dy, w, h, kind) in PICS.items():
            if s != sh: continue
            if kind == 'abs': shapes += f'<draw:frame draw:name="{n}" draw:z-index="50" svg:x="{dx}pt" svg:y="{dy}pt" svg:width="{w}pt" svg:height="{h}pt">{image(n)}</draw:frame>'
            else: incell[(r + 1, c + 1)] = incell.get((r + 1, c + 1), '') + f'<draw:frame draw:name="{n}" text:anchor-type="paragraph" draw:z-index="{len(incell)+1}" svg:x="{dx}pt" svg:y="{dy}pt" svg:width="{w}pt" svg:height="{h}pt">{image(n)}</draw:frame>'
        rowset = sorted(set(list(range(1, nrows + 1)) + [k[0] for k in incell]))
        body = ''.join('<table:table-row>' + ''.join(f'<table:table-cell office:value-type="float" office:value="{r*c}">{incell.get((r, c), "")}<text:p>{r*c}</text:p></table:table-cell>' for c in range(1, 11)) + '</table:table-row>' for r in range(1, nrows + 1))
        # a picture far down: rows between are one repeated row
        far = sorted(k for k in incell if k[0] > nrows)
        for (r, c) in far:
            body += f'<table:table-row table:number-rows-repeated="{r - nrows - 1}"><table:table-cell table:number-columns-repeated="10"/></table:table-row><table:table-row>' + ''.join(f'<table:table-cell>{incell.get((r, cc), "")}</table:table-cell>' for cc in range(1, 11)) + '</table:table-row>'; nrows = r
        body += '<table:table-row table:number-rows-repeated="30"><table:table-cell table:number-columns-repeated="10"/></table:table-row><table:table-row><table:table-cell office:value-type="float" office:value="1"><text:p>1</text:p></table:table-cell></table:table-row>'
        return f'<table:table table:name="{name}">' + (f'<table:shapes>{shapes}</table:shapes>' if shapes else '') + f'<table:table-column table:number-columns-repeated="10"/>{body}</table:table>'
    return table(0, 'One', 40) + table(1, 'Two', 40)
def make_ods(path, flat):
    body = f'<office:body><office:spreadsheet>{ods_content(flat)}</office:spreadsheet></office:body>'
    if flat: pathlib.Path(path).write_text(f'<?xml version="1.0"?><office:document {ODF} office:version="1.2" office:mimetype="application/vnd.oasis.opendocument.spreadsheet">{body}</office:document>'); return
    with zipfile.ZipFile(path, 'w') as z:
        z.writestr(zipfile.ZipInfo('mimetype'), 'application/vnd.oasis.opendocument.spreadsheet', zipfile.ZIP_STORED)
        z.writestr('content.xml', f'<?xml version="1.0"?><office:document-content {ODF} office:version="1.2">{body}</office:document-content>')
        z.writestr('META-INF/manifest.xml', '<?xml version="1.0"?><manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.2"><manifest:file-entry manifest:full-path="/" manifest:media-type="application/vnd.oasis.opendocument.spreadsheet"/><manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/>' + ''.join(f'<manifest:file-entry manifest:full-path="Pictures/{n}.png" manifest:media-type="image/png"/>' for n in IMG) + '</manifest:manifest>')
        for n in IMG: z.writestr(f'Pictures/{n}.png', IMG[n])
make_xlsx(tmp / 'pics.xlsx'); make_ods(tmp / 'pics.ods', False); make_ods(tmp / 'pics.fods', True)

# ------------------------------------------------------------------ browser plumbing
class H(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a, **k): pass
    def handle(self):
        try: super().handle()
        except (BrokenPipeError, ConnectionResetError): pass
srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(H, directory=str(root))); threading.Thread(target=srv.serve_forever, daemon=True).start()
url = f'http://127.0.0.1:{srv.server_address[1]}/index_dev.html'
GECKO = '/home/a/.cache/selenium/geckodriver/linux64/0.37.1/geckodriver'
d = None; prof = None
def quit_():
    global d, prof
    if d:
        try: d.quit()
        except Exception: pass
        d = None
    if prof: shutil.rmtree(prof, ignore_errors=True); prof = None
def launch(w=1280, h=800, dpp=None):
    global d, prof
    quit_()
    o = Options(); o.add_argument('-headless'); prof = tempfile.mkdtemp(prefix='ffp-'); o.add_argument('-profile'); o.add_argument(prof); o.add_argument(f'--width={w}'); o.add_argument(f'--height={h}')
    d = page_modules.install(webdriver.Firefox(options=o, service=Service(GECKO))); d.set_window_size(w, h); d.get(url); time.sleep(3)
    if dpp:
        d.set_context('chrome'); d.execute_script("gBrowser.selectedBrowser.browsingContext.fullZoom=arguments[0]", dpp); d.set_context('content'); time.sleep(1)
def js(s, *a): return d.execute_script(s, *a)
def wait(cond, t=25, step=.3):
    end = time.time() + t
    while time.time() < end:
        try:
            if cond(): return True
        except Exception: pass
        time.sleep(step)
    return False
def open_file(p, n):
    d.find_element(By.ID, 'midi').send_keys(str(p))
    return wait(lambda: js("return document.querySelectorAll('.hsg-pics img').length") >= n, 60, .5)
def act(): return ActionChains(d)
def click(x, y, double=False):
    a = act(); pa = a.w3c_actions.pointer_action; pa.move_to_location(x, y); pa.click()
    if double: pa.click()
    a.perform()
def drag(x0, y0, x1, y1, steps=8, pause=0.02):
    a = act(); pa = a.w3c_actions.pointer_action; pa.move_to_location(x0, y0); pa.pointer_down()
    for i in range(1, steps + 1): pa.move_to_location(x0 + (x1 - x0) * i / steps, y0 + (y1 - y0) * i / steps); pa.pause(pause)
    pa.pointer_up(); a.perform()
def press(*keys, mods=()):
    a = act()
    for m in mods: a.key_down(m)
    for k in keys: a.send_keys(k)
    for m in reversed(mods): a.key_up(m)
    a.perform()
CTRL, SHIFT = Keys.CONTROL, Keys.SHIFT
def store(): return js("""const de=hmpVisualSessionNow().docEdit;const o={};for(const [k,v] of de.store.edits){if(/^(pic|img):|^zorder$/.test(k)){o[k]=k.startsWith('pic:')?{w:v.width,h:v.height,at:v.at,crop:v.crop||null}:v}}return o""") or {}
def sel(): return js("const c=hmpVisualSessionNow().pics;return c?c.selected:null")
def cropping(): return js("const c=hmpVisualSessionNow().pics;return !!(c&&c.cropping)")
def img(name):   # the grid's own <img> of a picture the file holds (by its alt text)
    return js("const e=[...document.querySelectorAll('.hsg-pics img')].find(x=>x.alt===arguments[0]);if(!e)return null;const r=e.getBoundingClientRect();return {l:r.left,t:r.top,w:r.width,h:r.height,vis:getComputedStyle(e).visibility,disp:getComputedStyle(e).display}", name)
def layer(key): return js("const e=[...document.querySelectorAll('.hmp-pic')].find(x=>x.dataset.key===arguments[0]);if(!e)return null;const r=e.getBoundingClientRect();return {l:r.left,t:r.top,w:r.width,h:r.height,z:+e.style.zIndex,sel:e.hasAttribute('data-sel')}", key)
def handle(key, h): return js("const e=[...document.querySelectorAll('.hmp-pic')].find(x=>x.dataset.key===arguments[0]);const i=e&&e.querySelector('i[data-h=\"'+arguments[1]+'\"]');if(!i)return null;const r=i.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}", key, h)
def bar(): return js("const b=document.querySelector('.hmp-pic-bar');if(!b||b.hidden)return null;return [...b.querySelectorAll('button')].filter(x=>!x.hidden).map(x=>({c:x.dataset.cmd,off:x.disabled,t:x.title}))")
def barclick(cmd): js("document.querySelector('.hmp-pic-bar button[data-cmd=\"'+arguments[0]+'\"]').click()", cmd)
def furniture_clear(label):   # the bottom-left strip never covers a sheet tab, the zoom box or the horizontal scrollbar: the element at the centre of each is that element
    time.sleep(.5)
    r = js("""const s=document.querySelector('.hmp-editbar');const out={strip:!!s&&!!s.getBoundingClientRect().width,bad:[],n:0};
      const pts=[...document.querySelectorAll('.hsg-tab,.hsg-zoom button')].map(e=>[e,e.getBoundingClientRect()]);
      const sb=document.querySelector('.hsg-body');if(sb){const q=sb.getBoundingClientRect();pts.push([sb,{left:q.left,right:q.right,top:q.bottom-8,bottom:q.bottom-1,width:q.width,height:7,sbar:1}])}
      for(const [e,q] of pts){if(!q.width||q.right<0||q.left>innerWidth)continue;out.n++;const x=Math.min(Math.max((q.left+q.right)/2,1),innerWidth-1),y=(q.top+q.bottom)/2,t=document.elementFromPoint(x,y);if(t&&t.closest('.hmp-editbar'))out.bad.push((e.textContent||e.className||'').slice(0,20)+' @'+Math.round(x)+','+Math.round(y))}
      return out""")
    check(f'{label}: the edit strip is shown and covers no sheet tab, zoom button or scrollbar ({r["n"]} points)', r['strip'] and r['n'] >= 2 and not r['bad'], str(r))
def shot(name): p = shots / (name + '.png'); d.save_screenshot(str(p)); print('SHOT', p, flush=True)
def corner(r): return center(r)   # the middle of the picture, over whatever number is there: pictures carry overText (contract item 18)
def center(r): return r['l'] + r['w'] / 2, r['t'] + r['h'] / 2
def cellbox(sheet, row, col): return js("const r=document.querySelector('.hsg').hmpSheet.box(arguments[0],arguments[1],arguments[2]);return r&&{l:r.left,t:r.top,w:r.width,h:r.height}", sheet, row, col)
def scroll_to(x, y): js("document.querySelector('.hsg').hmpGrid.scrollTo(arguments[0],arguments[1])", x, y); time.sleep(.8)
def tab(i): js("document.querySelectorAll('.hsg-tab')[arguments[0]].click()", i); time.sleep(1.2)
def export_async():
    return d.execute_async_script("""const cb=arguments[arguments.length-1];const de=hmpVisualSessionNow().docEdit;const parts=[];
      de.exportTo({onChunk:async c=>{parts.push(typeof c==='string'?new TextEncoder().encode(c):new Uint8Array(await (c instanceof Blob?c.arrayBuffer():c)))},onProgress(){}}).then(()=>{let n=0;for(const p of parts)n+=p.length;const o=new Uint8Array(n);let k=0;for(const p of parts){o.set(p,k);k+=p.length}cb({ok:true,data:Array.from(o)})},e=>cb({ok:false,msg:String(e&&e.message||e)}))""")
SCAN = """const cb=arguments[arguments.length-1];(async()=>{const m=await import('/visual-viewers/pic-scan/sheet.mjs?v=0');const g=document.querySelector('.hsg');const l=await m.scan({container:g.parentElement,ext:arguments[0]});
 cb(l.map(p=>({id:p.id,name:(document.querySelector('.hsg-pics img[alt]')&&null)||p.el&&p.el.alt||'',x:p.x,y:p.y,w:p.width,h:p.height,at:p.at,crop:p.crop,z:p.z})))})().catch(e=>cb({err:String(e)}))"""
def scan(ext): return d.execute_async_script(SCAN.replace('arguments[0]', repr(ext)))
near = lambda a, b, t=1.5: a is not None and abs(a - b) <= t
def key_of(name):   # the store key of an existing picture (after a click selected it)
    return sel()
def select(name):
    r = img(name)
    if not r: return None
    click(*corner(r)); wait(lambda: sel() is not None and sel().startswith('img:'), 20); return sel()

def probes(out, ext, entries):
    """LibreOffice renders the saved copy; pixel probes."""
    if not (shutil.which('soffice') and shutil.which('pdftoppm')): print('skip LibreOffice probes: soffice or pdftoppm missing'); return
    try:
        import numpy as np
        from PIL import Image
    except ImportError: print('skip LibreOffice probes: numpy or Pillow missing'); return
    lo = tmp / ('lo-' + ext); lo.mkdir(exist_ok=True)
    subprocess.run(['taskset', '-c', '0-15', 'nice', '-n', '10', 'soffice', '--headless', f'-env:UserInstallation=file://{tmp}/lo-profile', '--convert-to', 'pdf', '--outdir', str(lo), str(out)], capture_output=True, timeout=240)
    pdf = lo / (out.stem + '.pdf')
    if not pdf.exists(): check(ext + ': LibreOffice opens the saved file', False); return
    subprocess.run(['pdftoppm', '-r', '72', '-png', str(pdf), str(lo / 'pg')], capture_output=True)
    pages = [np.array(Image.open(p).convert('RGB')).astype(int) for p in sorted(glob.glob(str(lo / 'pg*.png')))]
    col = lambda a, c, t=50: (abs(a[:, :, 0] - c[0]) < t) & (abs(a[:, :, 1] - c[1]) < t) & (abs(a[:, :, 2] - c[2]) < t)
    anyc = lambda c: any(col(a, c).any() for a in pages)
    check(ext + ' LibreOffice: the deleted picture B (green) is gone', not anyc(GREEN))
    check(ext + ' LibreOffice: the cropped-away half of A (magenta) is not drawn, the kept half (cyan) is', not anyc(MAG) and anyc(CYAN))
    def bbox(c):
        for a in pages:
            m = col(a, c)
            if m.any(): ys, xs = np.where(m); return xs.max() - xs.min() + 1, ys.max() - ys.min() + 1
    ea = entries['A']
    def comps(m):   # connected pieces of a colour: a simple flood fill (LibreOffice also repeats a picture on a page it only touches)
        seen = np.zeros(m.shape, bool); out = []
        for y, x in zip(*np.where(m)):
            if seen[y, x]: continue
            st = [(y, x)]; seen[y, x] = True; n = 0
            while st:
                cy, cx = st.pop(); n += 1
                for ny, nx in ((cy + 1, cx), (cy - 1, cx), (cy, cx + 1), (cy, cx - 1)):
                    if 0 <= ny < m.shape[0] and 0 <= nx < m.shape[1] and m[ny, nx] and not seen[ny, nx]: seen[ny, nx] = True; st.append((ny, nx))
            out.append(n)
        return out
    pieces = [n for p in pages for n in comps(col(p, CYAN)) if n > 200]
    check(ext + ' LibreOffice: A and its pasted copy are drawn at the edited size (%.0f x %.0f pt each)' % (ea['w'], ea['h']), len(pieces) >= 2 and all(abs(n - ea['w'] * ea['h']) < 0.1 * ea['w'] * ea['h'] for n in pieces), str(pieces))
    # stacking: Z2 (purple) was sent to the back, so the overlap shows Z1 (orange)
    for a in pages:
        mo, mp = col(a, ORANGE), col(a, PURPLE)
        if mo.any() and mp.any():
            ys, xs = np.where(mo); x0, y0 = xs.min(), ys.min()
            ov = a[y0 + 25, x0 + 40]
            check(ext + ' LibreOffice: Z2 sent to the back: in the overlap the orange picture is on top', abs(ov[0] - 255) < 50 and abs(ov[1] - 128) < 50 and ov[2] < 80, str(ov))
            break
    else: check(ext + ' LibreOffice: both overlapping pictures are drawn', False)

def run_format(ext):
    src = tmp / ('pics.' + ext)
    launch(1280, 800)
    ok = open_file(src, 5); check(f'{ext}: opens and the grid draws the pictures (cell, two-cell, sheet-anchored, overlapping)', ok)
    if not ok: return
    js("window.__pd=0")
    A = img('A'); check(f'{ext}: picture A is shown', bool(A))
    ek = lambda: store()
    # --- selection
    k = select('A')
    check(f'{ext}: a click on picture A selects it', k and k.startswith('img:'), str(k))
    L = layer(k); check(f'{ext}: the outline and handles sit on the picture', L and L['sel'] and near(L['l'], A['l'], 2.5) and near(L['t'], A['t'], 2.5) and near(L['w'], A['w'], 2.5), f'{L} {A}')
    b = bar(); check(f'{ext}: the toolbar offers Crop, order, Copy, Cut, Delete', bool(b) and [x['c'] for x in b][:8] == ['crop', 'front', 'forward', 'backward', 'back', 'copy', 'cut', 'del'], str(b))
    shot(f'{ext}-1-selected-1280')
    click(*corner(img('B'))); wait(lambda: sel() and sel() != k, 10); kb = sel(); check(f'{ext}: clicking another picture selects that one', kb and kb != k, str(kb))
    # --- a click on a spot of picture B where a cell digit lies under it still selects the picture (overText)
    pt = js("""const e=[...document.querySelectorAll('.hsg-pics img')].find(x=>x.alt==='B');const r=e.getBoundingClientRect();
      for(let y=r.top+4;y<r.bottom-2;y+=4)for(let x=r.left+4;x<r.right-2;x+=4){const t=document.elementsFromPoint(x,y).find(q=>!q.closest('.hmp-pic,.hmp-pic-layer,.hmp-pic-bar'));if(!t||!t.childNodes)continue;
        for(const n of t.childNodes){if(n.nodeType!==3||!n.nodeValue.trim())continue;const g=document.createRange();g.selectNodeContents(n);for(const q of g.getClientRects())if(x>=q.left&&x<=q.right&&y>=q.top&&y<=q.bottom)return {x:x,y:y}}}return null""")
    if pt:
        click(pt['x'], pt['y']); check(f'{ext}: a click on a cell digit under picture B selects the picture', wait(lambda: sel() == kb, 10), f'{pt} {sel()}')
    else: check(f'{ext}: a cell digit lies under picture B (fixture)', False)
    # --- resize (corner keeps the shape)
    click(*corner(img('A'))); wait(lambda: sel() == k, 10)
    h = handle(k, 'se'); drag(h['x'], h['y'], h['x'] + 40, h['y'] + 20); time.sleep(.6)
    e = store().get(k); ref = e and e['ref']
    check(f'{ext}: a corner drag resizes (bigger than the original %s)' % (ref and ref['width']), e and ref and e['width'] > ref['width'] + 10 and abs(e['width'] / e['height'] - ref['width'] / ref['height']) < .05 and not e.get('at'), str(e and (e['width'], e['height'], e.get('at'))))
    check(f'{ext}: the grid hides its own copy while the picture is edited', img('A')['vis'] == 'hidden', str(img('A')))
    # --- crop: the west handle goes past the middle (the cut-away left half is the magenta one)
    click(*center(layer(k)), double=True); check(f'{ext}: a double click starts crop mode', wait(cropping, 8))
    L = layer(k); h = handle(k, 'w'); drag(h['x'], h['y'], h['x'] + L['w'] * 0.62, h['y']); time.sleep(.5); e = store().get(k)
    check(f'{ext}: the west crop handle cuts the left side (crop.l = %s)' % (e and e['crop']['l']), e and e['crop']['l'] > 0.55 and e['crop']['r'] == 0, str(e and e['crop']))
    press(Keys.ENTER); check(f'{ext}: Enter ends crop mode', wait(lambda: not cropping(), 5))
    furniture_clear(f'{ext} 1280')
    shot(f'{ext}-2-cropped-1280')
    # --- drag to another cell: it is anchored there
    T = cellbox(0, 13, 11); L = layer(k); cx, cy = center(L); drag(cx, cy, T['l'] + L['w'] / 2 + 3, T['t'] + L['h'] / 2 + 2); time.sleep(.8); e = store().get(k)
    check(f'{ext}: dropping a picture on a cell anchors it to that cell (L14)', e and e.get('at') and e['at']['kind'] == 'cell' and e['at']['sheet'] == 0 and e['at']['row'] in (13, 12) and e['at']['col'] in (11, 10), str(e and e.get('at')))
    entries = {'A': {'w': e['width'] * (1 - e['crop']['l']) if False else e['width'], 'h': e['height']}}; ref_at = e['at']
    # --- the sheet-anchored picture: select, move
    r = img('ABS'); click(*corner(r)); wait(lambda: sel() and sel() != k and sel() != kb, 10); ka = sel()
    check(f'{ext}: the picture anchored to the sheet can be clicked', ka and ka.startswith('img:'), str(ka))
    L = layer(ka); cx, cy = center(L); drag(cx, cy, cx + 60, cy + 45); time.sleep(.7); ea = store().get(ka)
    check(f'{ext}: moving it anchors it to the cell it was dropped on', ea and ea.get('at') and ea['at']['kind'] == 'cell', str(ea and ea.get('at')))
    # --- overlapping pair: the topmost is hit; send it to the back
    z2 = img('Z2'); click(z2['l'] + z2['w'] - 6, z2['t'] + z2['h'] - 6); wait(lambda: sel() and sel() not in (k, kb, ka), 10); kz = sel()
    click(z2['l'] + 10, z2['t'] + 10); time.sleep(.4)   # the overlap (Z1 ends 60 pt from its left, Z2 starts at 30)
    check(f'{ext}: in an overlap the topmost picture (Z2) is the one selected', sel() == kz, f'{sel()} vs {kz}')
    barclick('back'); time.sleep(.7); z = store().get('zorder')
    check(f'{ext}: "To back" adds one z-order op', z and z[-1]['to'] == 'back' and z[-1]['page'] == 0 and z[-1]['id'] in kz, str(z))
    lz1, lz2 = layer(kz), None
    # --- copy / paste / cut
    click(*center(layer(k))); wait(lambda: sel() == k, 10); time.sleep(.3)
    press('c', mods=(CTRL,)); time.sleep(.5); press('v', mods=(CTRL,)); okp = wait(lambda: any(x.startswith('pic:') for x in store()), 10)
    ed = store(); pk = next((x for x in ed if x.startswith('pic:')), None); P = ed.get(pk)
    check(f'{ext}: Ctrl+C, Ctrl+V pastes a new picture with the same size and crop, one cell-step from the original (+18 pt)', okp and P['at']['sheet'] == 0 and 0 <= P['at']['col'] - e['at']['col'] <= 1 and 0 <= P['at']['row'] - e['at']['row'] <= 2 and abs(P['w'] - e['width']) < .6 and P['crop'] and abs(P['crop']['l'] - e['crop']['l']) < 1e-3 and P['at']['kind'] == 'cell', str(P))
    check(f'{ext}: the pasted picture is selected', sel() == pk, str(sel()))
    lo_, lp_ = layer(k), layer(pk)   # the copy sits 18 pt right and below the original (in grid coordinates), then belongs to the cell under that point
    kpx = lo_['w'] / e['width'] if lo_ and e.get('width') else 1
    check(f'{ext}: the pasted copy lands 18 pt right and below the original', bool(lo_ and lp_) and abs((lp_['l'] - lo_['l']) - 18 * kpx) < 3 and abs((lp_['t'] - lo_['t']) - 18 * kpx) < 3, f'{lo_} -> {lp_} (px per pt {kpx:.2f})')
    press('x', mods=(CTRL,)); time.sleep(.6); check(f'{ext}: Ctrl+X removes it again', pk not in store(), str(list(store())))
    press('v', mods=(CTRL,)); check(f'{ext}: Ctrl+V puts it back from the program\'s own copy', wait(lambda: any(x.startswith('pic:') for x in store()), 10))
    # --- delete + undo / redo
    click(*corner(img('B'))); wait(lambda: sel() == kb, 10); press(Keys.DELETE); time.sleep(.6)
    check(f'{ext}: Delete removes picture B (deleted: true)', store().get(kb, {}).get('deleted') is True, str(store().get(kb)))
    js("hmpVisualSessionNow().docEdit.undo()"); time.sleep(.5); check(f'{ext}: Undo brings B back', not (store().get(kb) or {}).get('deleted'))
    js("hmpVisualSessionNow().docEdit.redo()"); time.sleep(.5); check(f'{ext}: Redo deletes it again', (store().get(kb) or {}).get('deleted') is True)
    shot(f'{ext}-3-before-save-1280')
    # --- the strip at the bottom left fades when the active cell is under it, and a press on a cell under it reaches the cell
    scroll_to(0, 0); time.sleep(.5)
    sr = js("const b=document.querySelector('.hmp-editbar');const r=b&&b.getBoundingClientRect();return r&&{l:r.left,t:r.top,w:r.width,h:r.height}")
    check(f'{ext}: the strip is there once pictures are edited', bool(sr), str(sr))
    if sr:
        click(sr['l'] + sr['w'] + 40, max(120, sr['t'] - 60)); time.sleep(.3)   # a cell above the strip's row, to the right of it
        addr = lambda: js("return document.querySelector('.hsg-name').value")
        actr = lambda: js("const a=document.querySelector('.hsg-act');const r=a&&a.getBoundingClientRect();return r&&{l:r.left,t:r.top,r:r.right,b:r.bottom}")
        for _ in range(40):
            a = actr()
            if a and a['b'] > sr['t'] and a['t'] < sr['t'] + sr['h'] and a['r'] > sr['l'] and a['l'] < sr['l'] + sr['w']: break
            press(Keys.ARROW_DOWN)
        press(Keys.ARROW_LEFT, Keys.ARROW_LEFT); press(Keys.ARROW_LEFT); time.sleep(.9)
        a = actr(); under = a and a['b'] > sr['t'] and a['t'] < sr['t'] + sr['h'] and a['r'] > sr['l'] and a['l'] < sr['l'] + sr['w']
        faded = js("const b=document.querySelector('.hmp-editbar');return b.style.pointerEvents==='none'&&+getComputedStyle(b).opacity<1")
        check(f'{ext}: with the active cell under the strip it fades and lets presses through', bool(under and faded), f'{a} {sr} faded={faded}')
        before = addr(); click(sr['l'] + 6, sr['t'] + sr['h'] - 6); time.sleep(.5)
        check(f'{ext}: a press on a cell under the faded strip reaches the cell ({before} -> {addr()})', addr() != before and js("return !document.querySelector('.hmp-editbar').contains(document.activeElement)"), str(addr()))
        shot(f'{ext}-3b-strip-faded-1280')
        if wait(lambda: not js("return document.querySelector('.hsg-act')&&1"), 0.1): pass
    # --- the far one: scroll far down, click, resize
    scroll_to(0, 2995 * 20 - 260); fr = img('FAR')
    if fr: scroll_to(0, 2995 * 20 - 260 + fr['t'] - 250); fr = img('FAR')   # put it in the middle of the view, clear of the floating tools
    check(f'{ext}: far down the sheet (row 3000) the picture is drawn', bool(fr) and fr['t'] > 0, str(fr))
    if fr:
        click(*corner(fr)); wait(lambda: sel() and sel() not in (k, kb, ka, kz, pk), 15); kf = sel(); check(f'{ext}: it can be clicked there', kf and kf.startswith('img:'), str(kf))
        h = handle(kf, 'se'); drag(h['x'], h['y'], h['x'] + 30, h['y'] + 15); time.sleep(.6); ef = store().get(kf)
        check(f'{ext}: and resized there', ef and ef['width'] > ef['ref']['width'] + 8, str(ef and (ef['width'], ef['ref']['width'])))
        shot(f'{ext}-4-far-down-1280')
    scroll_to(0, 0)
    # --- second sheet tab
    tab(1); ok2 = wait(lambda: img('M') is not None, 15); check(f'{ext}: the second sheet shows its own picture', ok2)
    if ok2:
        click(*corner(img('M'))); wait(lambda: sel() and sel() not in (k, kb, ka, kz, pk), 10); km = sel()
        T = cellbox(1, 8, 4); L = layer(km); cx, cy = center(L); drag(cx, cy, T['l'] + L['w'] / 2, T['t'] + L['h'] / 2 + 2); time.sleep(.7); em = store().get(km)
        check(f'{ext}: on sheet 2 a picture moves to a cell of sheet 2', em and em.get('at') and em['at']['sheet'] == 1, str(em and em.get('at')))
    tab(0); time.sleep(.6)
    # --- save and open again
    res = export_async(); check(f'{ext}: Save As works with picture edits', bool(res.get('ok')) and len(res.get('data', [])) > 500, str(res)[:200])
    if not res.get('ok'): return
    out = tmp / ('edited.' + ext); out.write_bytes(bytes(res['data']))
    if os.environ.get('KEEP'): shutil.copy(out, os.environ['KEEP'] + '/edited.' + ext)
    if ext != 'fods':
        nm = zipfile.ZipFile(out).namelist()
        check(f'{ext}: the deleted picture B\'s file is no longer in the package (not just emptied)', not any(n.endswith('/B.png') for n in nm), str(nm))
        if ext == 'ods': check('ods: and the manifest no longer lists it', b'B.png' not in zipfile.ZipFile(out).read('META-INF/manifest.xml'))
    launch(1280, 800)
    ok = open_file(out, 4); check(f'{ext}: the saved file opens in HMP', ok)
    names = js("return [...document.querySelectorAll('.hsg-pics img')].map(e=>e.alt)")
    check(f'{ext}: reopened: B is gone, A, ABS, Z1, Z2 and the pasted copy are there', 'B' not in names and all(n in names for n in ('A', 'ABS', 'Z1', 'Z2')) and names.count('A') + names.count('h.png') >= 1, str(names))
    l = scan(ext)
    la = next((p for p in l if p['name'] == 'A' and p['at']['row'] == ref_at['row'] and p['at']['col'] == ref_at['col']), None)
    check(f'{ext}: reopened: A has its crop and size', la and abs(la['crop']['l'] - e['crop']['l']) < .02 and abs(la['w'] - e['width']) < 1.5 and abs(la['h'] - e['height']) < 1.5, str(la and (la['crop'], la['w'], la['h'])))
    check(f'{ext}: reopened: A is in the cell it was dropped on', la and la['at']['row'] == ref_at['row'] and la['at']['col'] == ref_at['col'], str(la and la['at']))
    lab = next((p for p in l if p['name'] == 'ABS'), None)
    check(f'{ext}: reopened: the sheet-anchored picture sits in the cell it was moved to', lab and lab['at']['row'] == ea['at']['row'] and lab['at']['col'] == ea['at']['col'], str(lab and lab['at']))
    lz = {p['name']: p for p in l}
    check(f'{ext}: reopened: Z2 is behind Z1 (z order)', 'Z1' in lz and 'Z2' in lz and lz['Z2']['z'] < lz['Z1']['z'], str((lz.get('Z1') and lz['Z1']['z'], lz.get('Z2') and lz['Z2']['z'])))
    shot(f'{ext}-5-reopened-1280')
    # the grid draws the file's own crop (with object-view-box, or where the browser has none, a scaled and clipped picture): the kept half is cyan, the cut half magenta
    vis = js("""const out=[];for(const e of document.querySelectorAll('.hsg-pics img')){if(e.alt!=='A'||e.style.display==='none')continue;const r=e.getBoundingClientRect();let l=r.left,t=r.top,w=r.width,h=r.height;
      const m=/inset\\(([\\d.e-]+)% ([\\d.e-]+)% ([\\d.e-]+)% ([\\d.e-]+)%\\)/.exec(e.style.clipPath||'');if(m){l+=r.width*m[4]/100;t+=r.height*m[1]/100;w=r.width*(1-m[4]/100-m[2]/100);h=r.height*(1-m[1]/100-m[3]/100)}
      out.push({l:l,t:t,w:w,h:h,crop:!!(m||e.style.objectViewBox)})}return out""")
    try:
        from PIL import Image
        im = Image.open(io.BytesIO(d.get_screenshot_as_png())).convert('RGB')
        px = lambda v, fx: im.getpixel((int(v['l'] + v['w'] * fx), int(v['t'] + v['h'] / 2)))
        good = [v for v in vis if v['crop'] and v['l'] > 0 and v['t'] > 0 and v['t'] + v['h'] < im.height]
        check(f'{ext}: reopened: the grid draws the crop (only the cyan half is seen, two pictures)', len(good) == 2 and all(px(v, .15)[0] < 60 and px(v, .15)[1] > 200 and px(v, .85)[0] < 60 for v in good), str(vis))
    except ImportError: pass
    probes(out, ext, entries)

try:
    for ext in formats: run_format(ext)
    for pf in formats:   # phone width: browser zoom makes the css viewport 390 px wide (headless Firefox is never narrower than 450)
        launch(450, 844, dpp=round(450 / 390, 4))
        ok = open_file(tmp / ('pics.' + pf), 1); check(pf + ' phone width: the sheet opens with its pictures', ok)
        if ok:
            r = img('A'); click(*corner(r)); wait(lambda: sel() is not None, 15)
            w = js("return innerWidth"); check(pf + ' phone width: a picture can be selected (css width %s)' % w, w <= 392 and sel() is not None, str(sel()))
            L = layer(sel()) if sel() else None; b = bar()
            check(pf + ' phone width: the tools show and stay on the screen', bool(b) and js("const b=document.querySelector('.hmp-pic-bar').getBoundingClientRect();return b.left>=-1&&b.right<=innerWidth+1"), str(b))
            if L:   # a resize with a finger-sized drag
                h = handle(sel(), 'se'); k0 = sel(); drag(h['x'], h['y'], h['x'] + 20, h['y'] + 10); time.sleep(.6); e = store().get(k0)
                check(pf + ' phone width: the corner handle resizes', e and e['width'] > e['ref']['width'] + 4, str(e and (e['width'], e['ref']['width'])))
            furniture_clear(pf + ' phone 390 (innerWidth %s)' % js('return innerWidth'))
            shot(pf + '-6-phone-390')
finally:
    quit_(); shutil.rmtree(tmp, ignore_errors=True)
print('FAILED ' + ', '.join(fails) if fails else 'all passed'); sys.exit(1 if fails else 0)
