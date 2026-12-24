#!/usr/bin/env python3.12
"""Binary PPT whose 'PowerPoint Document' stream is over 48 MB (thousands of text-heavy slides, a few pictures): opens as slides in pieces.
Needs soffice (builds the deck from a generated PPTX; minutes), olefile and psutil; not run in CI (skip-listed in tools/ci/tests.json).
Run: HMP_BIG_DIR=/some/scratch taskset -c 0-15 nice -n 10 python3.12 test-pic-edit-slides-bigdoc.py [slides=1500]
Prints: size of the document stream, time to the first slide, RSS (peak minus idle) opening and scrolling."""
import functools, http.server, json, os, pathlib, subprocess, sys, tempfile, threading, time, zipfile, shutil
import numpy as np, olefile, psutil
from PIL import Image
from selenium import webdriver
from selenium.webdriver.common.by import By
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service
import signal as _signal; _signal.signal(_signal.SIGTERM, lambda *a: sys.exit(143))   # `timeout` or a kill ends the run through the finally block, so the browser is always closed

N = int(sys.argv[1]) if len(sys.argv) > 1 else 1500
BOXES = 10   # text boxes per slide; each holds about 3000 characters (6 KB in the PPT), so the document stream passes 48 MB without LibreOffice drowning in shapes
root = pathlib.Path(__file__).resolve().parent
work = pathlib.Path(os.environ.get('HMP_BIG_DIR', tempfile.mkdtemp(prefix='hmp-bigdoc-'))); work.mkdir(parents=True, exist_ok=True)
shots = pathlib.Path(os.environ.get('HMP_SHOTS', str(work)))
fails = []
def check(name, ok, info=''):
    print(('PASS ' if ok else 'FAIL ') + name, info, flush=True)
    if not ok: fails.append(name)
ppt = work / f'doc{N}.ppt'
if not ppt.exists():
    pptx = work / f'doc{N}.pptx'
    NS = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"'
    XH = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'; RT = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
    rels = lambda l: XH + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + ''.join(f'<Relationship Id="{i}" Type="{RT}/{t}" Target="{g}"/>' for i, t, g in l) + '</Relationships>'
    pics = [i for i in range(N) if i % 50 == 0 or i == N - 1]
    with zipfile.ZipFile(pptx, 'w', zipfile.ZIP_DEFLATED) as z:
        z.writestr('[Content_Types].xml', XH + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="jpg" ContentType="image/jpeg"/><Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>' + ''.join(f'<Override PartName="/ppt/slides/slide{i+1}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>' for i in range(N)) + '</Types>')
        z.writestr('_rels/.rels', rels([('rId1', 'officeDocument', 'ppt/presentation.xml')]))
        z.writestr('ppt/presentation.xml', XH + f'<p:presentation {NS}><p:sldIdLst>' + ''.join(f'<p:sldId id="{256+i}" r:id="rId{i+1}"/>' for i in range(N)) + '</p:sldIdLst><p:sldSz cx="9144000" cy="6858000"/></p:presentation>')
        z.writestr('ppt/_rels/presentation.xml.rels', rels([(f'rId{i+1}', 'slide', f'slides/slide{i+1}.xml') for i in range(N)]))
        rng = np.random.default_rng(3)
        WORDS = ['lorem', 'ipsum', 'dolor', 'sit', 'amet', 'consectetur', 'adipiscing', 'elit', 'sed', 'do', 'eiusmod', 'tempor']
        TEXT = lambda i, k: f'S{i+1} box {k} ' + ' '.join(WORDS[(i * 7 + k * 3 + j) % 12] for j in range(520))
        for i in range(N):
            boxes = ''.join(f'<p:sp><p:nvSpPr><p:cNvPr id="{10+k}" name="b{k}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="300000" y="{300000+k*550000}"/><a:ext cx="8000000" cy="500000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr><p:txBody><a:bodyPr/><a:p><a:r><a:rPr lang="en-US" sz="600"/><a:t>{TEXT(i, k)}</a:t></a:r></a:p></p:txBody></p:sp>' for k in range(BOXES))
            pic = ''
            if i in pics:
                im = work / 'tmp.jpg'; Image.fromarray(rng.integers(0, 256, (600, 800, 3), dtype=np.uint8)).save(im, quality=85); z.write(im, f'ppt/media/img{i+1}.jpg'); im.unlink()
                pic = '<p:pic><p:nvPicPr><p:cNvPr id="3" name="P"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="rId2"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr><a:xfrm><a:off x="3000000" y="2000000"/><a:ext cx="3000000" cy="2250000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>'
                z.writestr(f'ppt/slides/_rels/slide{i+1}.xml.rels', rels([('rId2', 'image', f'../media/img{i+1}.jpg')]))
            z.writestr(f'ppt/slides/slide{i+1}.xml', XH + f'<p:sld {NS}><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>{boxes}{pic}</p:spTree></p:cSld></p:sld>')
    print(f'pptx {pptx.stat().st_size >> 20} MB; converting with LibreOffice (slow)...', flush=True); t = time.time()
    subprocess.run(['taskset', '-c', '0-15', 'nice', '-n', '10', 'soffice', '--headless', f'-env:UserInstallation=file://{work}/lo-profile', '--convert-to', 'ppt', '--outdir', str(work), str(pptx)], capture_output=True, timeout=7200)
    pptx.unlink(missing_ok=True); print(f'soffice took {time.time() - t:.0f}s', flush=True)
check('big .ppt exists', ppt.exists())
if not ppt.exists(): sys.exit(1)
ole = olefile.OleFileIO(str(ppt)); pd_mb = ole.get_size('PowerPoint Document') / 1048576; pic_mb = ole.get_size('Pictures') / 1048576 if ole.exists('Pictures') else 0; ole.close()
print(f'deck: {ppt.stat().st_size / 1048576:.0f} MB file, PowerPoint Document {pd_mb:.0f} MB, Pictures {pic_mb:.1f} MB, {N} slides', flush=True)
check('the document stream is over 48 MB', pd_mb > 48, f'{pd_mb:.0f} MB')
class H(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a, **k): pass
    def handle(self):
        try: super().handle()
        except Exception: pass
srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(H, directory=str(root))); threading.Thread(target=srv.serve_forever, daemon=True).start()
url = f'http://127.0.0.1:{srv.server_address[1]}/index_dev.html'
prof = tempfile.mkdtemp(prefix='ffp-')
o = Options(); o.add_argument('-headless'); o.add_argument('-profile'); o.add_argument(prof); o.add_argument('--width=1280'); o.add_argument('--height=800')
d = webdriver.Firefox(options=o, service=Service('/home/a/.cache/selenium/geckodriver/linux64/0.37.1/geckodriver')); js = d.execute_script
def rss():
    r = psutil.Process(d.service.process.pid); return sum(p.memory_info().rss for p in [r] + r.children(recursive=True)) >> 20
def wait(cond, t=60, step=.3):
    end = time.time() + t
    while time.time() < end:
        try:
            if cond(): return True
        except Exception: pass
        time.sleep(step)
    return False
try:
    d.get(url); time.sleep(3); base = rss(); peak = [base]; run = [True]
    def loop():
        while run[0]: peak[0] = max(peak[0], rss()); time.sleep(.15)
    threading.Thread(target=loop, daemon=True).start(); t0 = time.time()
    d.find_element(By.ID, 'midi').send_keys(str(ppt))
    first = wait(lambda: js("return !!document.querySelector('#hmp-visual-stage [data-hmp-pptx-pages] [data-hmp-page=\"1\"] canvas')"), 300, .2); tf = time.time() - t0
    check('first slide shown as a slide', first, f'{tf:.1f}s after choosing the file')
    st = js("return document.querySelector('#hmp-visual-stage [data-hmp-pptx-pages] > div')?.textContent||''"); check(f'status line counts all {N} slides', f'/{N}' in st, st)
    d.save_screenshot(str(shots / 'bigdoc-first.png'))
    pn = 751   # a slide with a picture, in the middle (slides 1, 51, 101, ... hold pictures)
    js(f"document.querySelector('#hmp-visual-stage [data-hmp-page=\"{pn}\"]').scrollIntoView({{block:'start'}})")
    okm = wait(lambda: js(f"return !!document.querySelector('#hmp-visual-stage [data-hmp-page=\"{pn}\"] canvas')"), 120, .2); check(f'slide {pn} (middle, with a picture) is drawn', okm)
    time.sleep(1.5); d.save_screenshot(str(shots / 'bigdoc-middle.png'))
    px = js(f"const c=document.querySelector('#hmp-visual-stage [data-hmp-page=\"{pn}\"] canvas');const g=c.getContext('2d');const x=g.getImageData(Math.round(c.width*.5),Math.round(c.height*.45),1,1).data;return [x[0],x[1],x[2]]")
    check('that slide shows its picture', px != [255, 255, 255], str(px))
    for k in list(range(1, N, 150)) + [N]:
        js(f"document.querySelector('#hmp-visual-stage [data-hmp-page=\"{k}\"]')?.scrollIntoView({{block:'start'}})"); time.sleep(.35)
    time.sleep(2); run[0] = False; time.sleep(.3)
    r = {'idle': base, 'peak': peak[0], 'delta': peak[0] - base}; print('RSS opening + scrolling:', json.dumps(r), f'(first slide after {tf:.1f}s)', flush=True)
    check('RSS stays bounded (under 800 MB)', r['delta'] < 800, str(r['delta']))
finally:
    try: d.quit()
    except Exception: pass
    shutil.rmtree(prof, ignore_errors=True); srv.shutdown()
print('FAILED: ' + ', '.join(fails) if fails else 'all passed'); sys.exit(1 if fails else 0)
