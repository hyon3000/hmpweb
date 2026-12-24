#!/usr/bin/env python3.12
"""Headless Firefox: HMP's Word page view refits its pages when the window is resized (same rule as at open), the floating picture
keeps its place on the page, the paragraph at the top of the view stays in view, and nothing is logged as an error.
Run: taskset -c 0-15 nice -n 10 python3.12 test-docx-resize.py [index_dev.html]   (SHOTS=dir keeps screenshots)"""
import functools, http.server, os, pathlib, sys, tempfile, threading, time
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent / 'tests'))
import doc_picture_fixtures as F
from selenium import webdriver
from selenium.webdriver.common.by import By
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service

page = sys.argv[1] if len(sys.argv) > 1 else 'index_dev.html'
root = pathlib.Path(__file__).resolve().parent
tmp = pathlib.Path(tempfile.mkdtemp(prefix='hmp-dxr-'))
shots = pathlib.Path(os.environ['SHOTS']) if os.environ.get('SHOTS') else None
fails = []
def check(name, ok, info=''):
    print(('PASS ' if ok else 'FAIL ') + name, info, flush=True)
    if not ok: fails.append(name)
def wait(cond, t=25, step=.3):
    end = time.time() + t
    while time.time() < end:
        try:
            if cond(): return True
        except Exception: pass
        time.sleep(step)
    return False

NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"'
def gfx(i, cx, cy):
    return f'<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="{i}" name="p{i}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="rIdImg"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="{cx}" cy="{cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic>'
def make_doc(path):
    png = tmp / 'p.png'; F.make_png(png, 120, 80)
    cx, cy = 1524000, 1016000
    inline = f'<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="{cx}" cy="{cy}"/><wp:docPr id="1" name="in"/>{gfx(1, cx, cy)}</wp:inline></w:drawing></w:r>'
    anchor = f'<w:r><w:drawing><wp:anchor distT="0" distB="0" distL="0" distR="0" simplePos="0" relativeHeight="5" behindDoc="0" locked="0" layoutInCell="1" allowOverlap="1"><wp:simplePos x="0" y="0"/><wp:positionH relativeFrom="page"><wp:posOffset>3600000</wp:posOffset></wp:positionH><wp:positionV relativeFrom="page"><wp:posOffset>2400000</wp:posOffset></wp:positionV><wp:extent cx="{cx}" cy="{cy}"/><wp:effectExtent l="0" t="0" r="0" b="0"/><wp:wrapNone/><wp:docPr id="2" name="fl"/>{gfx(2, cx, cy)}</wp:anchor></w:drawing></w:r>'
    body = ''
    for pg in range(4):
        for i in range(1, 9):
            n = pg * 8 + i
            extra = anchor if n == 3 else inline if n == 4 else ''
            br = '<w:r><w:br w:type="page"/></w:r>' if pg < 3 and i == 8 else ''
            body += f'<w:p><w:r><w:rPr><w:sz w:val="28"/></w:rPr><w:t xml:space="preserve">Paragraph number {n} lorem ipsum dolor sit amet</w:t></w:r>{extra}{br}</w:p>'
    F.zipw(path, {
      '[Content_Types].xml': F.XH + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
      '_rels/.rels': F.XH + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
      'word/_rels/document.xml.rels': F.XH + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdImg" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/p.png"/></Relationships>',
      'word/media/p.png': png.read_bytes(),
      'word/document.xml': F.XH + f'<w:document {NS}><w:body>{body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>'})

class H(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a, **k): pass
    def handle(self):
        try: super().handle()
        except (BrokenPipeError, ConnectionResetError): pass
srv = http.server.ThreadingHTTPServer(('127.0.0.1', int(os.environ.get('PORT', 0))), functools.partial(H, directory=str(root))); threading.Thread(target=srv.serve_forever, daemon=True).start()
url = f'http://127.0.0.1:{srv.server_address[1]}/{page}'
o = Options(); o.add_argument('-headless'); o.add_argument('-profile'); o.add_argument(tempfile.mkdtemp(prefix='ffp-')); o.add_argument('--width=1280'); o.add_argument('--height=800')
d = webdriver.Firefox(options=o, service=Service('/home/a/.cache/selenium/geckodriver/linux64/0.37.1/geckodriver'))
js = d.execute_script
def shot(name):
    if shots: shots.mkdir(parents=True, exist_ok=True); d.save_screenshot(str(shots / name))
STATE = """const st=document.querySelector('#hmp-visual-stage');const e=st.querySelector('.hmp-dxp');const r=e.getBoundingClientRect();
const f=e.querySelector('[data-ab] img');const fr=f?f.getBoundingClientRect():null;
const h=e.parentElement.parentElement;const hr=h.getBoundingClientRect();
let top=null;for(const p of st.querySelectorAll('.hmp-dxp p')){const q=p.getBoundingClientRect();if(q.bottom>hr.top+1){top=p.textContent.slice(0,30);var tt=q.top-hr.top;break}}
return {pw:r.width,pl:r.left,pt:r.top,fl:fr&&fr.left,ft:fr&&fr.top,fw:fr&&fr.width,top:top,tt:tt,vh:hr.height,vw:h.clientWidth,
 over:[...document.querySelectorAll('.hmp-pic')].length}"""
def st(): return js(STATE)
def size(w, h):
    d.set_window_size(w, h)
    time.sleep(1.5)
try:
    src = tmp / 'r.docx'; make_doc(src)
    d.get(url); time.sleep(3)
    d.find_element(By.ID, 'midi').send_keys(str(src))
    check('docx opens in the Word view', wait(lambda: js("return !!document.querySelector('#hmp-visual-stage .hmp-dxp img')"), 40))
    time.sleep(2)
    js("window.__errs=[];addEventListener('error',e=>__errs.push(String(e.message)));addEventListener('unhandledrejection',e=>__errs.push(String(e.reason)))")
    a = st(); print(a, flush=True); shot('docx-1280x800-before.png')
    check('floating picture exists on page 1', a['fl'] is not None)
    # scroll so a paragraph that is not the first is at the top
    js("const h=document.querySelector('#hmp-visual-stage .hmp-dxp').parentElement.parentElement;h.scrollTop=h.scrollTop+200")
    time.sleep(1.2); base = st(); print(base, flush=True)
    for (w, h) in [(900, 800), (600, 800), (1600, 900), (500, 700), (1280, 800)]:
        size(w, h)
        ok = wait(lambda: abs(st()['pw'] - (min(1, max(.3, (st()['vw'] - 16) / 794)) * 794)) < 2, 10)
        s = st(); print((w, h), s, flush=True)
        check(f'{w}x{h}: page width follows the viewer (page {s["pw"]:.0f}px in {s["vw"]:.0f}px)', ok)
        rel0 = ((base['fl'] - base['pl']) / base['pw'], (base['ft'] - base['pt']) / base['pw'])
        # position relative to the page, in page units, must stay the same
        if s['fl'] is not None and s['pw']:
            k = s['pw'] / base['pw']
            ex = base['pl'] and (s['pl'] + (base['fl'] - base['pl']) * k)
            ey = s['pt'] + (base['ft'] - base['pt']) * k
            check(f'{w}x{h}: floating picture keeps its place on the page', abs(s['fl'] - ex) <= 2 and abs(s['ft'] - ey) <= 2, f'got ({s["fl"]:.1f},{s["ft"]:.1f}) want ({ex:.1f},{ey:.1f})')
        else:
            check(f'{w}x{h}: floating picture is still there', False)
        check(f'{w}x{h}: the top paragraph stays in view', s['top'] == base['top'] and s['tt'] is not None and abs(s['tt'] - base['tt'] * s['pw'] / base['pw']) <= 4, f'{base["top"]!r} -> {s["top"]!r} at {s["tt"]}')
        shot(f'docx-{w}x{h}-after.png')
    errs = js("return window.__errs")
    check('no console errors', not errs, str(errs))
finally:
    try: d.quit()
    except Exception: pass
    srv.shutdown()
print('FAILED: ' + ', '.join(fails) if fails else 'ALL PASS')
sys.exit(1 if fails else 0)
