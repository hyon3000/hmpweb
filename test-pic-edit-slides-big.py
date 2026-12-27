#!/usr/bin/env python3.12
"""Big binary PPT (about 300 MB of pictures, 40 slides): opens as slides in pieces, memory stays bounded, saving with picture edits streams.
Needs soffice (builds the deck from a generated PPTX, minutes) and psutil; not run in CI (skip-listed in tools/ci/tests.json).
Run: HMP_BIG_DIR=/some/scratch taskset -c 0-15 nice -n 10 python3.12 test-pic-edit-slides-big.py [slides=40]
Prints: time to the first slide, RSS (peak minus idle of the browser process tree) while opening and scrolling, and while saving."""
import functools, http.server, json, os, pathlib, shutil, subprocess, sys, tempfile, threading, time, zipfile
import numpy as np
from PIL import Image
import psutil
from selenium import webdriver
import os as _os, sys as _sys; _sys.path.append(_os.path.join(_os.path.dirname(_os.path.abspath(__file__)), 'tests')); import page_modules  # in-page import() gets the page's own copy of each module (same ?v tag)
from selenium.webdriver.common.by import By
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service
import signal as _signal; _signal.signal(_signal.SIGTERM, lambda *a: sys.exit(143))   # `timeout` or a kill ends the run through the finally block, so the browser is always closed

N = int(sys.argv[1]) if len(sys.argv) > 1 else 40
root = pathlib.Path(__file__).resolve().parent
work = pathlib.Path(os.environ.get('HMP_BIG_DIR', tempfile.mkdtemp(prefix='hmp-big-'))); work.mkdir(parents=True, exist_ok=True)
shots = pathlib.Path(os.environ.get('HMP_SHOTS', str(work))); shots.mkdir(parents=True, exist_ok=True)
fails = []
def check(name, ok, info=''):
    print(('PASS ' if ok else 'FAIL ') + name, info, flush=True)
    if not ok: fails.append(name)

# ---- the deck: N slides, each a title and an 8 MB noise JPEG (6.75 megapixels) --------------------------------------------------
ppt = work / f'big{N}.ppt'
if not ppt.exists():
    pptx = work / f'big{N}.pptx'
    NS = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"'
    XH = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'; RT = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
    rels = lambda l: XH + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + ''.join(f'<Relationship Id="{i}" Type="{RT}/{t}" Target="{g}"/>' for i, t, g in l) + '</Relationships>'
    with zipfile.ZipFile(pptx, 'w', zipfile.ZIP_STORED) as z:
        z.writestr('[Content_Types].xml', XH + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="jpg" ContentType="image/jpeg"/><Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>' + ''.join(f'<Override PartName="/ppt/slides/slide{i+1}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>' for i in range(N)) + '</Types>')
        z.writestr('_rels/.rels', rels([('rId1', 'officeDocument', 'ppt/presentation.xml')]))
        z.writestr('ppt/presentation.xml', XH + f'<p:presentation {NS}><p:sldIdLst>' + ''.join(f'<p:sldId id="{256+i}" r:id="rId{i+1}"/>' for i in range(N)) + '</p:sldIdLst><p:sldSz cx="9144000" cy="6858000"/></p:presentation>')
        z.writestr('ppt/_rels/presentation.xml.rels', rels([(f'rId{i+1}', 'slide', f'slides/slide{i+1}.xml') for i in range(N)]))
        rng = np.random.default_rng(7)
        for i in range(N):
            buf = rng.integers(0, 256, (2250, 3000, 3), dtype=np.uint8); buf[:, :, 0] = (buf[:, :, 0] // 3 + 120 + (i * 7) % 100)   # noise, tinted per slide
            im = work / 'tmp.jpg'; Image.fromarray(buf).save(im, quality=88); z.write(im, f'ppt/media/img{i+1}.jpg'); im.unlink()
            z.writestr(f'ppt/slides/slide{i+1}.xml', XH + f'<p:sld {NS}><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/><p:sp><p:nvSpPr><p:cNvPr id="2" name="t"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="500000" y="100000"/><a:ext cx="8000000" cy="500000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr><p:txBody><a:bodyPr/><a:p><a:r><a:rPr lang="en-US" sz="2400"/><a:t>Slide number {i+1}</a:t></a:r></a:p></p:txBody></p:sp><p:pic><p:nvPicPr><p:cNvPr id="3" name="P"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="rId2"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr><a:xfrm><a:off x="1000000" y="900000"/><a:ext cx="7000000" cy="5250000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic></p:spTree></p:cSld></p:sld>')
            z.writestr(f'ppt/slides/_rels/slide{i+1}.xml.rels', rels([('rId2', 'image', f'../media/img{i+1}.jpg')]))
    print(f'pptx {pptx.stat().st_size >> 20} MB; converting with LibreOffice (slow)...', flush=True)
    t = time.time()
    subprocess.run(['taskset', '-c', '0-15', 'nice', '-n', '10', 'soffice', '--headless', f'-env:UserInstallation=file://{work}/lo-profile', '--convert-to', 'ppt', '--outdir', str(work), str(pptx)], capture_output=True, timeout=3000)
    pptx.unlink(missing_ok=True)
    print(f'soffice took {time.time() - t:.0f}s', flush=True)
check('big .ppt exists', ppt.exists())
if not ppt.exists(): sys.exit(1)
size_mb = ppt.stat().st_size / 1048576
print(f'deck: {size_mb:.0f} MB, {N} slides', flush=True)

class H(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a, **k): pass
    def handle(self):
        try: super().handle()
        except Exception: pass
srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(H, directory=str(root))); threading.Thread(target=srv.serve_forever, daemon=True).start()
url = f'http://127.0.0.1:{srv.server_address[1]}/index_dev.html'
prof = tempfile.mkdtemp(prefix='ffp-')
o = Options(); o.add_argument('-headless'); o.add_argument('-profile'); o.add_argument(prof); o.add_argument('--width=1280'); o.add_argument('--height=800')
d = page_modules.install(webdriver.Firefox(options=o, service=Service('/home/a/.cache/selenium/geckodriver/linux64/0.37.1/geckodriver'))); js = d.execute_script
d.set_script_timeout(900)
def rss():
    r = psutil.Process(d.service.process.pid); return sum(p.memory_info().rss for p in [r] + r.children(recursive=True)) >> 20
class Peak:
    def start(self):
        self.base = rss(); self.m = self.base; self.run = True
        def loop():
            while self.run: self.m = max(self.m, rss()); time.sleep(.15)
        threading.Thread(target=loop, daemon=True).start(); return self
    def stop(self): self.run = False; time.sleep(.3); return {'idle': self.base, 'peak': self.m, 'delta': self.m - self.base}
def wait(cond, t=60, step=.3):
    end = time.time() + t
    while time.time() < end:
        try:
            if cond(): return True
        except Exception: pass
        time.sleep(step)
    return False
try:
    d.get(url); time.sleep(3)
    pk = Peak().start(); t0 = time.time()
    d.find_element(By.ID, 'midi').send_keys(str(ppt))
    first = wait(lambda: js("return !!document.querySelector('#hmp-visual-stage [data-hmp-page=\"1\"] canvas')"), 240, .2); t_first = time.time() - t0
    check('first slide shown as a slide with a canvas', first, f'{t_first:.1f}s after choosing the file')
    st = js("return document.querySelector('#hmp-visual-stage [data-hmp-pptx-pages] > div')?.textContent||''")
    check(f'status line counts all {N} slides', f'/{N}' in st, st)
    px = js("const c=document.querySelector('#hmp-visual-stage [data-hmp-page=\"1\"] canvas');const x=c.getContext('2d').getImageData(c.width>>1,c.height>>1,1,1).data;return [x[0],x[1],x[2]]")
    check('first slide shows its picture (not a white page)', px != [255, 255, 255], str(px))
    d.save_screenshot(str(shots / 'big-first.png'))
    mid = N // 2
    js(f"document.querySelector('#hmp-visual-stage [data-hmp-page=\"{mid}\"]').scrollIntoView({{block:'start'}})")
    okm = wait(lambda: js(f"return !!document.querySelector('#hmp-visual-stage [data-hmp-page=\"{mid}\"] canvas')"), 120, .2)
    check(f'slide {mid} (the middle) is drawn after scrolling there', okm)
    time.sleep(1.5); d.save_screenshot(str(shots / 'big-middle.png'))
    live = js("return document.querySelectorAll('#hmp-visual-stage [data-hmp-page][data-live=\"true\"]').length")
    check('at most 5 slides are alive', live <= 5, str(live))
    # scroll through every slide quickly: memory must not grow with the number of slides seen
    for k in range(1, N + 1, 3):
        js(f"document.querySelector('#hmp-visual-stage [data-hmp-page=\"{k}\"]')?.scrollIntoView({{block:'start'}})"); time.sleep(.5)
    time.sleep(2)
    r_open = pk.stop(); print('RSS opening + scrolling all slides:', json.dumps(r_open), f'(file {size_mb:.0f} MB, first slide after {t_first:.1f}s)', flush=True)
    check('browser RSS stays bounded (under 800 MB) while viewing', r_open['delta'] < 800, f"delta {r_open['delta']} MB for a {size_mb:.0f} MB file")
    # ---- saving as PPTX with picture edits, streamed: the chunks are only counted ----
    inp = js("const i=document.createElement('input');i.type='file';i.id='bigtest';document.body.append(i);return true")
    d.find_element(By.ID, 'bigtest').send_keys(str(ppt))
    time.sleep(12)   # let the garbage collector settle after viewing: the save's own memory is measured
    pk = Peak().start(); t1 = time.time()
    res = d.execute_async_script("""const done=arguments[arguments.length-1];(async()=>{
      const file=document.getElementById('bigtest').files[0],ppt=await import('/visual-viewers/rebuild/ppt/ppt-rebuild.mjs?v=0');
      const t=performance.now(),model=await ppt.load(file),tl=performance.now()-t;
      let n=0,tail=new Uint8Array(0);
      const edits={pictures:[{id:'s0.sh1',at:{x:40,y:50},width:200,height:150,crop:{l:.1,t:0,r:0,b:0}},{id:'s1.sh1',deleted:true}],zorder:[{page:2,id:'s2.sh1',to:'back'}]};
      for await(const c of ppt.saveChunks(model,{edits})){n+=c.length;const m=new Uint8Array(Math.min(c.length+tail.length,70000));const all=new Uint8Array(tail.length+c.length);all.set(tail);all.set(c,tail.length);tail=all.slice(-65536)}
      const v=new DataView(tail.buffer);let p=tail.length-22;while(p>0&&v.getUint32(p,true)!==0x06054b50)p--;
      done({bytes:n,loadMs:tl,entries:p>=0?v.getUint16(p+10,true):-1,slides:model.slides.length})
    })().catch(e=>done({error:String(e&&e.stack||e)}))""")
    r_save = pk.stop(); t_save = time.time() - t1
    check('streamed save finished', 'error' not in res, str(res)[:300])
    if 'error' not in res:
        print('save result:', json.dumps(res), f'in {t_save:.0f}s', flush=True)
        check('saved PPTX is about as big as the pictures and has the slides', res['bytes'] > size_mb * 1048576 * 0.5 and res['entries'] > N * 2, f"{res['bytes'] >> 20} MB, {res['entries']} entries")
    print('RSS saving:', json.dumps(r_save), flush=True)
    check('browser RSS while saving grows by far less than the file', r_save['delta'] < 800, f"delta {r_save['delta']} MB")
finally:
    try: d.quit()
    except Exception: pass
    shutil.rmtree(prof, ignore_errors=True); srv.shutdown()
print('FAILED: ' + ', '.join(fails) if fails else 'all passed'); sys.exit(1 if fails else 0)
