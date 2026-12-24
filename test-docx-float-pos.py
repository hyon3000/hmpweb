#!/usr/bin/env python3.12
"""Headless Firefox: "in front of text" pictures (wp:wrapNone anchors) are drawn at their own place in HMP's Word page view.
 (a) a picture dropped on page 1 of a docx, saved by the picture feature and reopened in a fresh page load, is where it was dropped (+-8 px);
 (b) a docx written by LibreOffice (frame anchored to a paragraph, positioned from the page, wrap none) is placed where LibreOffice's own PDF puts it.
(b) needs soffice, pdftoppm, Pillow and numpy and is skipped with a message when one is missing.
Run: taskset -c 0-15 nice -n 10 python3.12 test-docx-float-pos.py [index_dev.html]"""
import base64, functools, http.server, io, os, pathlib, shutil, subprocess, sys, tempfile, threading, time, zipfile
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent / 'tests'))
import doc_picture_fixtures as F
from selenium import webdriver
from selenium.webdriver.common.by import By
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service

page = sys.argv[1] if len(sys.argv) > 1 else 'index_dev.html'
root = pathlib.Path(__file__).resolve().parent
tmp = pathlib.Path(tempfile.mkdtemp(prefix='hmp-float-'))
shots = pathlib.Path(os.environ.get('SHOTS', '')) if os.environ.get('SHOTS') else None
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

class H(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a, **k): pass
    def handle(self):
        try: super().handle()
        except (BrokenPipeError, ConnectionResetError): pass
srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(H, directory=str(root))); threading.Thread(target=srv.serve_forever, daemon=True).start()
url = f'http://127.0.0.1:{srv.server_address[1]}/{page}'
o = Options(); o.add_argument('-headless'); o.add_argument('-profile'); o.add_argument(tempfile.mkdtemp(prefix='ffp-')); o.add_argument('--width=1280'); o.add_argument('--height=900')
d = webdriver.Firefox(options=o, service=Service('/home/a/.cache/selenium/geckodriver/linux64/0.37.1/geckodriver'))
js = d.execute_script
png = tmp / 'pic.png'; F.make_png(png, 120, 80)
PNG_B64 = base64.b64encode(png.read_bytes()).decode()
DROP = """const [x,y,b64]=arguments;const dt=new DataTransfer();const bin=atob(b64),a=new Uint8Array(bin.length);for(let i=0;i<bin.length;i++)a[i]=bin.charCodeAt(i);dt.items.add(new File([a],'picture.png',{type:'image/png'}));
for(const t of ['dragenter','dragover','drop']){const el=document.elementFromPoint(x,y)||document.body;el.dispatchEvent(new DragEvent(t,{bubbles:true,cancelable:true,clientX:x,clientY:y,dataTransfer:dt}))}"""
def open_file(p):
    d.get(url); time.sleep(3)
    d.find_element(By.ID, 'midi').send_keys(str(p))
    ok = wait(lambda: js("return !!document.querySelector('#hmp-visual-stage .hmp-dxp img,#hmp-visual-stage .hmp-dxp p')"), 40); time.sleep(2); return ok
def page1(): return js("const e=document.querySelector('#hmp-visual-stage .hmp-dxp');const r=e.getBoundingClientRect();return {l:r.left,t:r.top,w:r.width,h:r.height}")
def float_img(): return js("const e=document.querySelector('#hmp-visual-stage .hmp-dxp [data-ab] img');if(!e)return null;const r=e.getBoundingClientRect();return {l:r.left,t:r.top,w:r.width,h:r.height}")
def shot(name):
    if shots: shots.mkdir(parents=True, exist_ok=True); d.save_screenshot(str(shots / name))

try:
    # ---------- (a) the picture feature's own docx ----------
    print('===== (a) dropped picture, saved, reopened', flush=True)
    src = tmp / 'a.docx'; F.make_docx(src, [f'Paragraph number {i} lorem ipsum dolor sit amet consectetur' for i in range(1, 9)])
    if not open_file(src): check('a: document is shown', False)
    else:
        js("document.querySelector('#hmp-visual-stage').scrollTop=0;document.querySelector('#hmp-visual-stage *').scrollTop=0;for(const e of document.querySelectorAll('#hmp-visual-stage *'))if(e.scrollTop)e.scrollTop=0")
        pr = page1(); x, y = pr['l'] + pr['w'] * .62, pr['t'] + pr['h'] * .35
        js(DROP, x, y, PNG_B64)
        ok = wait(lambda: js("return document.querySelectorAll('.hmp-pic').length")==1, 30); check('a: the dropped picture is placed', ok)
        time.sleep(1); box = js("const r=document.querySelector('.hmp-pic').getBoundingClientRect();return {l:r.left,t:r.top,w:r.width,h:r.height}")
        pr0 = page1(); shot('docx-placed.png')
        res = d.execute_async_script("""const cb=arguments[arguments.length-1];const de=hmpVisualSessionNow().docEdit;const parts=[];
          de.exportTo({format:'same',onChunk:async c=>{parts.push(typeof c==='string'?new TextEncoder().encode(c):new Uint8Array(await (c instanceof Blob?c.arrayBuffer():c)))},signal:undefined,onProgress(){}}).then(()=>{let n=0;for(const p of parts)n+=p.length;const o=new Uint8Array(n);let k=0;for(const p of parts){o.set(p,k);k+=p.length}cb({ok:true,data:Array.from(o)})},e=>cb({ok:false,msg:String(e&&e.message||e)}))""")
        check('a: Save As gives a docx', bool(res.get('ok')))
        saved = tmp / 'saved.docx'; saved.write_bytes(bytes(res['data']))
        xml = zipfile.ZipFile(saved).read('word/document.xml').decode(); check('a: the saved file holds a wrapNone anchor', 'wp:wrapNone' in xml)
        d.set_window_size(1280, 900)
        if open_file(saved):
            js("for(const e of document.querySelectorAll('#hmp-visual-stage *'))if(e.scrollTop)e.scrollTop=0"); time.sleep(.5)
            pr1 = page1(); fi = float_img(); shot('docx-reopened.png')
            check('a: reopened, the picture is drawn at its own place', fi is not None, '' if fi else js("const e=document.querySelector('#hmp-visual-stage .hmp-dxp');return e?e.innerHTML.slice(0,1200):'no page'"))
            if fi:
                dx = (fi['l'] - pr1['l']) - (box['l'] - pr0['l']); dy = (fi['t'] - pr1['t']) - (box['t'] - pr0['t'])
                check('a: reopened picture is within 8 px of the dropped place', abs(dx) <= 8 and abs(dy) <= 8 and abs(fi['w'] - box['w']) <= 8, f'dx={dx:.1f} dy={dy:.1f} img={fi} box={box}')
            ph = js("const p=document.querySelector('#hmp-visual-stage .hmp-dxp');return p.getBoundingClientRect().height")
            check('a: the page height is not changed by the floating picture', abs(ph - pr0['h']) <= 2, f'{ph} vs {pr0["h"]}')

    # ---------- (b) a docx made by LibreOffice ----------
    print('===== (b) LibreOffice docx', flush=True)
    need = [t for t in ('soffice', 'pdftoppm') if not shutil.which(t)]
    try: import numpy as np; from PIL import Image
    except Exception: need.append('Pillow/numpy')
    if need: print('SKIP (b): needs ' + ', '.join(need) + ' (not found)', flush=True)
    else:
        b64 = PNG_B64
        # 4 cm x 3 cm frame, anchored to paragraph 3, placed 11 cm from the page's left edge and 13 cm from its top, wrap none
        paras = ''.join(f'<text:p>Paragraph number {i} lorem ipsum dolor sit amet consectetur</text:p>' if i != 3 else f'<text:p>Paragraph number 3 lorem ipsum<draw:frame draw:style-name="fr1" draw:name="Img" text:anchor-type="paragraph" svg:x="11cm" svg:y="13cm" svg:width="4cm" svg:height="3cm" draw:z-index="1"><draw:image><office:binary-data>{b64}</office:binary-data></draw:image></draw:frame></text:p>' for i in range(1, 9))
        fodt = tmp / 'lo.fodt'
        fodt.write_text(F.XH + f'<office:document {F._NS} office:version="1.2" office:mimetype="application/vnd.oasis.opendocument.text"><office:automatic-styles>'
            '<style:style style:name="fr1" style:family="graphic"><style:graphic-properties style:wrap="run-through" style:run-through="foreground" style:vertical-pos="from-top" style:vertical-rel="page" style:horizontal-pos="from-left" style:horizontal-rel="page"/></style:style>'
            '<style:page-layout style:name="pm1"><style:page-layout-properties fo:page-width="21cm" fo:page-height="29.7cm" fo:margin-top="2cm" fo:margin-bottom="2cm" fo:margin-left="2cm" fo:margin-right="2cm"/></style:page-layout></office:automatic-styles>'
            f'<office:master-styles><style:master-page style:name="Standard" style:page-layout-name="pm1"/></office:master-styles><office:body><office:text>{paras}</office:text></office:body></office:document>', encoding='utf-8')
        prof = tmp / 'lo-prof'; prof.mkdir(); env = {**os.environ, 'HOME': str(prof)}
        def lo(srcf, fmt, outd):
            outd.mkdir(exist_ok=True)
            subprocess.run(['soffice', f'-env:UserInstallation=file://{prof}', '--headless', '--norestore', '--convert-to', fmt, '--outdir', str(outd), str(srcf)], capture_output=True, timeout=240, env=env)
        lo(fodt, 'docx:MS Word 2007 XML', tmp / 'o1'); lodocx = tmp / 'o1' / 'lo.docx'
        lo(lodocx, 'pdf', tmp / 'o2'); lopdf = tmp / 'o2' / 'lo.pdf'
        if not (lodocx.exists() and lopdf.exists()): print('SKIP (b): LibreOffice could not convert here', flush=True)
        else:
            check('b: LibreOffice wrote a wrapNone anchor', 'wp:wrapNone' in zipfile.ZipFile(lodocx).read('word/document.xml').decode())
            subprocess.run(['pdftoppm', '-r', '96', '-png', '-f', '1', '-l', '1', str(lopdf), str(tmp / 'lo')], check=True)
            im = next(tmp.glob('lo-*.png')); a = np.array(Image.open(im).convert('RGB')).astype(int)
            m = (abs(a[..., 0] - 200) < 30) & (abs(a[..., 1] - 40) < 30) & (abs(a[..., 2] - 40) < 30); ys, xs = np.where(m)
            if not len(xs): check('b: the picture is in LibreOffice\'s PDF', False)
            else:
                lo_l, lo_t, lo_w = xs.min(), ys.min(), xs.max() - xs.min() + 1
                if open_file(lodocx):
                    js("for(const e of document.querySelectorAll('#hmp-visual-stage *'))if(e.scrollTop)e.scrollTop=0"); time.sleep(.5)
                    pg = page1(); fi = float_img(); shot('docx-lo.png')
                    check('b: HMP draws the picture at its own place', fi is not None)
                    if fi:
                        k = pg['w'] / a.shape[1]  # page px on screen per 96-dpi pdf px
                        ex, ey = (fi['l'] - pg['l']) / k, (fi['t'] - pg['t']) / k
                        check('b: within 4 px of where LibreOffice puts it', abs(ex - lo_l) <= 4 and abs(ey - lo_t) <= 4 and abs(fi['w'] / k - lo_w) <= 4, f'HMP=({ex:.1f},{ey:.1f}) LO=({lo_l},{lo_t}) width {fi["w"]/k:.1f} vs {lo_w}')
                    shutil.copy(im, (shots or tmp) / 'docx-lo-pdf.png') if shots else None
                else: check('b: LibreOffice docx opens', False)
finally:
    d.quit(); shutil.rmtree(tmp, ignore_errors=True)
print('FAILED:' if fails else 'ALL PASSED', fails)
sys.exit(1 if fails else 0)
