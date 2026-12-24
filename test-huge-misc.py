#!/usr/bin/env python3.12
"""Headless Firefox: the small huge-file caps (animated WebP, e-book pictures, comic pages) with generated, sparse fixtures.
  webp-canvas : animated WebP, 10000 x 10000 canvas (100 MP), full-canvas frames  -> plays (reduced size), seeking works
  webp-lossy  : the same with lossy (VP8 + alpha) frames                         -> plays through the lossy row decoder
  webp-16k    : animated WebP, 16383 x 16383 canvas (268 MP)                      -> plays (reduced size), bounded memory
  webp-file   : animated WebP of 2.5 GB (sparse JUNK chunks between frames)       -> plays, the last frame is reachable
  epub-pic    : EPUB with a 120 MB deflated picture and a 70 MB font             -> the picture shows
  djvu-page   : DjVu page of 20000 x 10000 (200 MP)                              -> shows at reduced size with a note
  cbz-page    : CBZ whose page is a 250 MB deflated picture                      -> the page shows
Run: taskset -c 0-15 nice -n 10 python3.12 test-huge-misc.py [--root DIR] [--only NAME[,NAME]] [--shots DIR] [--json FILE]
--root serves another copy of the app (for "before" numbers). Fixtures and profiles are deleted at the end (HMP_TMP picks the temp folder)."""
import functools, http.server, io, json, os, pathlib, shutil, struct, subprocess, sys, tempfile, threading, time, zipfile
from selenium import webdriver
from selenium.webdriver.common.by import By
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service

args = sys.argv[1:]
def opt(n, dflt=None): return args[args.index(n) + 1] if n in args else dflt
here = pathlib.Path(__file__).resolve().parent
root = pathlib.Path(opt('--root', str(here))).resolve()
only = set((opt('--only') or '').split(',')) - {''}
shots = pathlib.Path(opt('--shots')) if opt('--shots') else None
jsonOut = opt('--json')
page = 'index_dev.html'
tmp = pathlib.Path(tempfile.mkdtemp(prefix='hmp-bm-', dir=os.environ.get('HMP_TMP') or None))
fails = []; rows = {}
def check(name, ok, info=''):
    print(('PASS ' if ok else 'FAIL ') + name, info, flush=True)
    if not ok: fails.append(name)
want = lambda n: not only or n in only
if shots: shots.mkdir(parents=True, exist_ok=True)

# ---------------- fixtures ----------------
def webp_payload(w, h, rgba):  # one lossless frame (a VP8L chunk, header included)
    from PIL import Image
    b = io.BytesIO(); Image.new('RGBA', (w, h), rgba).save(b, 'WEBP', lossless=True, quality=10, method=0)
    d = b.getvalue(); n = struct.unpack('<I', d[16:20])[0]; return d[12:20 + n + (n & 1)]
def u24(v): return struct.pack('<I', v)[:3]
def anmf(x, y, w, h, dur, payload):
    body = u24(x // 2) + u24(y // 2) + u24(w - 1) + u24(h - 1) + u24(dur) + b'\x02' + payload  # no blend, no dispose
    return b'ANMF' + struct.pack('<I', len(body)) + body + (b'\0' if len(body) & 1 else b'')
def write_webp(path, W, H, parts):
    """parts: ANMF chunks (bytes) or ints (size of a sparse JUNK chunk)."""
    head = b'VP8X' + struct.pack('<I', 10) + bytes([0x12, 0, 0, 0]) + u24(W - 1) + u24(H - 1) + b'ANIM' + struct.pack('<I', 6) + b'\0\0\0\0' + b'\0\0'
    total = 4 + len(head) + sum((len(p) if isinstance(p, bytes) else 8 + p) for p in parts)
    with open(path, 'wb') as f:
        f.write(b'RIFF' + struct.pack('<I', total) + b'WEBP' + head)
        for p in parts:
            if isinstance(p, bytes): f.write(p)
            else: f.write(b'JUNK' + struct.pack('<I', p)); f.seek(p, 1)
        f.truncate(8 + total)
COLORS = [(230, 30, 30, 255), (30, 200, 40, 255), (40, 60, 230, 255), (240, 220, 30, 255), (200, 40, 200, 255), (30, 210, 210, 255)]
def make_webp_canvas(path, W=10000, H=10000):
    write_webp(path, W, H, [anmf(0, 0, W, H, 200, webp_payload(W, H, COLORS[i % 6])) for i in range(12)])
def lossy_payload(w, h, rgba):  # ALPH + VP8 chunks of a lossy WebP with alpha
    from PIL import Image
    b = io.BytesIO(); Image.new('RGBA', (w, h), rgba).save(b, 'WEBP', lossless=False, quality=60, method=0)
    d = b.getvalue(); pos = 12; out = b''
    while pos + 8 <= len(d):
        tag = d[pos:pos + 4]; n = struct.unpack('<I', d[pos + 4:pos + 8])[0]; end = pos + 8 + n + (n & 1)
        if tag in (b'ALPH', b'VP8 '): out += d[pos:end]
        pos = end
    return out
def make_webp_lossy(path, W=10000, H=10000):
    write_webp(path, W, H, [anmf(0, 0, W, H, 200, lossy_payload(W, H, COLORS[i % 6])) for i in range(6)])
def make_webp_16k(path, W=16383, H=16383):
    write_webp(path, W, H, [anmf(0, 0, W, H, 200, webp_payload(W, H, COLORS[i % 6])) for i in range(4)])
def make_webp_file(path):  # 60 small frames (200x200), 1 GB + 1.4 GB of sparse JUNK in between: about 2.4 GB
    fr = [anmf(0, 0, 200, 200, 100, webp_payload(200, 200, COLORS[i % 6])) for i in range(60)]
    write_webp(path, 200, 200, fr[:20] + [1 << 30] + fr[20:40] + [1400 << 20] + fr[40:])
def small_png():
    from PIL import Image
    b = io.BytesIO(); Image.new('RGB', (900, 600), (20, 120, 220)).save(b, 'PNG'); return b.getvalue()
def make_epub(path, pic_mb=120, font_mb=70):
    ch = ('<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>c</title><style>@font-face{font-family:Big;src:url(f/big.ttf)}p{font-family:Big,serif}</style></head>'
          '<body><h1>Big picture</h1><p>Before the picture HMPBEFORE</p><p><img src="img/big.png" alt="big picture" style="max-width:100%"/></p><p>After HMPAFTER</p></body></html>')
    opf = ('<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="i"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Huge parts</dc:title><dc:identifier id="i">x</dc:identifier><dc:language>en</dc:language></metadata>'
           '<manifest><item id="c1" href="c1.xhtml" media-type="application/xhtml+xml"/><item id="im" href="img/big.png" media-type="image/png"/><item id="ft" href="f/big.ttf" media-type="font/ttf"/></manifest><spine><itemref idref="c1"/></spine></package>')
    cont = '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'
    with zipfile.ZipFile(path, 'w', zipfile.ZIP_DEFLATED, allowZip64=True) as z:
        z.writestr(zipfile.ZipInfo('mimetype'), 'application/epub+zip', zipfile.ZIP_STORED)
        z.writestr('META-INF/container.xml', cont); z.writestr('OEBPS/content.opf', opf); z.writestr('OEBPS/c1.xhtml', ch)
        zi = zipfile.ZipInfo('OEBPS/img/big.png', (2026, 1, 1, 0, 0, 0)); zi.compress_type = zipfile.ZIP_DEFLATED
        with z.open(zi, 'w', force_zip64=True) as f:   # a valid PNG followed by a big zero tail (deflates to almost nothing)
            f.write(small_png()); left = pic_mb << 20
            while left > 0: f.write(bytes(1 << 20)); left -= 1 << 20
        zi = zipfile.ZipInfo('OEBPS/f/big.ttf', (2026, 1, 1, 0, 0, 0)); zi.compress_type = zipfile.ZIP_STORED
        with z.open(zi, 'w', force_zip64=True) as f:
            f.write(b'\0\1\0\0'); left = font_mb << 20
            while left > 0: f.write(os.urandom(1 << 20)); left -= 1 << 20
def make_cbz(path, page_mb=250):
    with zipfile.ZipFile(path, 'w', zipfile.ZIP_DEFLATED, allowZip64=True) as z:
        zi = zipfile.ZipInfo('p001.png', (2026, 1, 1, 0, 0, 0)); zi.compress_type = zipfile.ZIP_DEFLATED
        with z.open(zi, 'w', force_zip64=True) as f:
            f.write(small_png()); left = page_mb << 20
            while left > 0: f.write(bytes(1 << 20)); left -= 1 << 20
        z.writestr('p002.png', small_png())

class Q(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a, **k): pass
    def handle(self):
        try: super().handle()
        except (BrokenPipeError, ConnectionResetError): pass
srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Q, directory=str(root))); threading.Thread(target=srv.serve_forever, daemon=True).start()
url = f'http://127.0.0.1:{srv.server_address[1]}/{page}'

d = None; prof = None; js = None
def wait(cond, t=15, step=.2):
    end = time.time() + t
    while time.time() < end:
        try:
            v = cond()
            if v: return v
        except Exception: pass
        time.sleep(step)
    return None
def start_browser():
    global d, prof, js
    prof = tempfile.mkdtemp(prefix='ffp-bm-')
    o = Options(); o.add_argument('-headless'); o.binary_location = '/usr/bin/firefox'; o.add_argument('-profile'); o.add_argument(prof); o.add_argument('--width=1280'); o.add_argument('--height=800')
    d = webdriver.Firefox(options=o, service=Service(os.environ.get('GECKO', '/home/a/.cache/selenium/geckodriver/linux64/0.37.1/geckodriver'))); js = d.execute_script
    d.set_script_timeout(60); d.get(url); wait(lambda: js("return document.getElementById('midi')"), 30); time.sleep(1.5)
def stop_browser():
    global d
    try: d.quit()
    except Exception: pass
    shutil.rmtree(prof, ignore_errors=True); d = None
def rss():
    try:
        import psutil
        r = psutil.Process(d.service.process.pid); return sum(p.memory_info().rss for p in [r] + r.children(recursive=True)) // 1048576
    except Exception: return 0
class Peak:
    def __init__(self): self.m = 0; self.run = False
    def start(self):
        self.base = rss(); self.m = self.base; self.run = True
        def loop():
            n = 0
            while self.run:
                v = rss(); self.m = max(self.m, v); n += 1
                if os.environ.get('HMP_TL') and (v - self.base > 250 or n % 10 == 0): print('   t', round(n / 5, 1), 's', v - self.base, flush=True)
                time.sleep(.2)
        threading.Thread(target=loop, daemon=True).start()
    def stop(self): self.run = False; time.sleep(.3); return {'idle': self.base, 'peak': self.m, 'delta': self.m - self.base}
def shot(name):
    if shots: d.save_screenshot(str(shots / (name + '.png')))
def open_file(p): d.find_element(By.ID, 'midi').send_keys(str(p))
def close_doc():
    js("document.getElementById('stop')?.click();const p=document.getElementById('playlist');if(p&&p.open)p.close()"); time.sleep(1)
def free_gb():
    for l in open('/proc/meminfo'):
        if l.startswith('MemAvailable'): return int(l.split()[1]) / 1048576
def wait_memory():
    while free_gb() < 12: print('   waiting for free memory...', round(free_gb(), 1), flush=True); time.sleep(60)

# ---------------- cases ----------------
def px_of_canvas():  # centre pixel of the animation canvas (None if it does not exist yet)
    return js("""const c=document.querySelector('canvas[data-hmp-raster-frame]');if(!c||!c.width)return null;
      const x=c.getContext('2d').getImageData(c.width>>1,c.height>>1,1,1).data;return [x[0],x[1],x[2],x[3]]""")
def near(a, b): return bool(a) and bool(b) and all(abs(a[i] - b[i]) < 40 for i in range(3))
def case_webp(name, make):
    wait_memory(); p = tmp / (name + '.webp'); make(p); print(f'-- {name}: {p.stat().st_size / 1048576:.0f} MB file', flush=True)
    start_browser(); pk = Peak(); pk.start(); t0 = time.time()
    open_file(p)
    first = wait(lambda: px_of_canvas(), 40); t_first = time.time() - t0
    seen = []
    for _ in range(30):
        v = px_of_canvas()
        if v and (not seen or not near(seen[-1], v)): seen.append(v)
        time.sleep(.25)
    slider = js("return !!document.querySelector('input[type=range][aria-label=Frame]')")
    check(name + ': a picture shows', first is not None, f'first frame after {t_first:.1f}s')
    check(name + ': it plays (several colours)', len(seen) >= 3, str(seen[:5]))
    check(name + ': frame controls exist', slider)
    shot(name + '-playing')
    if os.environ.get('HMP_PROCS'):
        import psutil
        r = psutil.Process(d.service.process.pid)
        print('   procs:', [(q.pid, ' '.join(q.cmdline()[1:4])[:30], q.memory_info().rss >> 20) for q in r.children(recursive=True) if q.memory_info().rss > (60 << 20)], flush=True)
    print('   worker used:', js("return performance.getEntriesByType('resource').filter(e=>/frame-worker|wasm/.test(e.name)).map(e=>e.name.split('/').pop())"), flush=True)
    last = js("const s=document.querySelector('input[type=range][aria-label=Frame]');return s?+s.max:-1")
    if slider:
        js("for(const b of document.querySelectorAll('[aria-label=\"Animation controls\"] button'))if(b.textContent==='Pause')b.click()"); time.sleep(.5)
        js("const s=document.querySelector('input[type=range][aria-label=Frame]');s.value=arguments[0];s.dispatchEvent(new Event('input',{bubbles:true}));s.dispatchEvent(new Event('change',{bubbles:true}))", last)
        time.sleep(2); v = px_of_canvas(); check(name + f': seek to frame {last + 1}', near(v, COLORS[last % 6]) or near(v, COLORS[(last + 1) % 6]), f'got {v}, want {COLORS[last % 6]}')
    r = pk.stop(); rows[name] = r; print('   RSS', r, flush=True)
    close_doc(); stop_browser(); p.unlink()
def case_epub_pic():
    wait_memory(); p = tmp / 'huge.epub'; make_epub(p); print(f'-- epub: {p.stat().st_size / 1048576:.0f} MB file', flush=True)
    start_browser(); pk = Peak(); pk.start(); t0 = time.time(); open_file(p)
    ok = wait(lambda: js("return !!document.querySelector('.hmpbk-bar')"), 40)
    js("const p=document.getElementById('playlist');if(p&&p.open)p.close()")
    check('epub: opens', bool(ok), f'{time.time() - t0:.1f}s')
    wait(lambda: js("const f=document.querySelector('.hmpbk iframe');const im=f&&f.contentDocument&&f.contentDocument.querySelector('img');return im&&im.complete&&im.naturalWidth>0"), 60)
    st = js("const f=document.querySelector('.hmpbk iframe');const im=f&&f.contentDocument&&f.contentDocument.querySelector('img');return im?{w:im.naturalWidth,src:im.src.slice(0,5)}:null")
    check('epub: 120 MB picture shows', bool(st and st['w'] == 900), str(st))
    time.sleep(1.5); shot('epub-picture')
    r = pk.stop(); rows['epub-pic'] = r; print('   RSS', r, flush=True)
    close_doc(); stop_browser(); p.unlink()
def case_cbz():
    wait_memory(); p = tmp / 'huge.cbz'; make_cbz(p); print(f'-- cbz: {p.stat().st_size / 1048576:.0f} MB file', flush=True)
    start_browser(); pk = Peak(); pk.start(); t0 = time.time(); open_file(p)
    ok = wait(lambda: js("return !!document.querySelector('.hmpcmx')"), 40)
    js("const p=document.getElementById('playlist');if(p&&p.open)p.close()")
    check('cbz: opens', bool(ok), f'{time.time() - t0:.1f}s')
    st = wait(lambda: js("const im=document.querySelector('.hmpcmx-page');return im&&im.complete&&im.naturalWidth>0?im.naturalWidth:null"), 60)
    check('cbz: 250 MB page shows', st == 900, str(st))
    shot('cbz-page')
    r = pk.stop(); rows['cbz-page'] = r; print('   RSS', r, flush=True)
    close_doc(); stop_browser(); p.unlink()

def case_djvu():
    wait_memory(); node = os.environ.get('NODE', '/home/a/build/emsdk/node/24.19.0_64bit/bin/node'); dd = tmp / 'dj'
    subprocess.run([node, str(here / 'visual-viewers/ebook/tests/make-djvu.mjs'), str(dd), '', 'big'], check=True, capture_output=True)
    p = dd / 'bigpage.djvu'; print(f'-- djvu: {p.stat().st_size} bytes, 20000 x 10000 page', flush=True)
    start_browser(); pk = Peak(); pk.start(); t0 = time.time(); open_file(p)
    ok = wait(lambda: js("return !!document.querySelector('.hmpdjv, .hmpbk-notice')"), 40)
    js("const p=document.getElementById('playlist');if(p&&p.open)p.close()")
    wait(lambda: js("return !!document.querySelector('.hmpdjv canvas')"), 30)
    st = js("const c=document.querySelector('.hmpdjv canvas');return c?{w:c.width,h:c.height,txt:document.querySelector('.hmpdjv-foot').innerText}:{txt:(document.querySelector('.hmpdjv-stage')||{}).innerText}")
    check('djvu: 200 MP page shows', bool(st and st.get('w')), f'{time.time() - t0:.1f}s {st}')
    shot('djvu-big'); r = pk.stop(); rows['djvu-page'] = r; print('   RSS', r, flush=True)
    close_doc(); stop_browser(); shutil.rmtree(dd, ignore_errors=True)

try:
    if want('djvu-page'): case_djvu()
    if want('webp-canvas'): case_webp('webp-canvas', make_webp_canvas)
    if want('webp-lossy'): case_webp('webp-lossy', make_webp_lossy)
    if want('webp-16k'): case_webp('webp-16k', make_webp_16k)
    if want('webp-file'): case_webp('webp-file', make_webp_file)
    if want('epub-pic'): case_epub_pic()
    if want('cbz-page'): case_cbz()
finally:
    if d: stop_browser()
    shutil.rmtree(tmp, ignore_errors=True)
if jsonOut: json.dump(rows, open(jsonOut, 'w'), indent=1)
print('\nRSS rows:', json.dumps(rows))
print('FAILED: ' + ', '.join(fails) if fails else 'ALL PASSED'); sys.exit(1 if fails else 0)
