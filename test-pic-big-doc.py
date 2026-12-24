#!/usr/bin/env python3.12
"""Big .doc in headless Firefox: time to the first page, browser RSS (peak minus idle), first / middle / last part screenshots.
Run: taskset -c 0-15 nice -n 10 python3.12 test-pic-big-doc.py <big.doc> [outdir] [index_dev.html]
The file is a synthetic Word file (see the report); nothing from user folders."""
import functools, http.server, os, pathlib, sys, tempfile, threading, time
from selenium import webdriver
from selenium.webdriver.common.by import By
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service

big = pathlib.Path(sys.argv[1]).resolve()
out = pathlib.Path(sys.argv[2] if len(sys.argv) > 2 else tempfile.mkdtemp(prefix='hmp-bigdoc-')); out.mkdir(parents=True, exist_ok=True)
page = sys.argv[3] if len(sys.argv) > 3 else 'index_dev.html'
root = pathlib.Path(__file__).resolve().parent
class H(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a, **k): pass
    def handle(self):
        try: super().handle()
        except (BrokenPipeError, ConnectionResetError): pass
srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(H, directory=str(root))); threading.Thread(target=srv.serve_forever, daemon=True).start()
base = f'http://127.0.0.1:{srv.server_address[1]}/'
o = Options(); o.add_argument('-headless'); o.add_argument('-profile'); o.add_argument(tempfile.mkdtemp(prefix='ffp-')); o.add_argument('--width=1280'); o.add_argument('--height=900')
svc = Service('/home/a/.cache/selenium/geckodriver/linux64/0.37.1/geckodriver')
d = webdriver.Firefox(options=o, service=svc); js = d.execute_script
gpid = svc.process.pid
def tree(pid):
    kids = {}
    for p in os.listdir('/proc'):
        if p.isdigit():
            try:
                st = open(f'/proc/{p}/stat').read().rsplit(')', 1)[1].split(); kids.setdefault(int(st[1]), []).append(int(p))
            except Exception: pass
    res, todo = [], [pid]
    while todo:
        x = todo.pop(); res.append(x); todo += kids.get(x, [])
    return res
def rss():
    t = 0
    for p in tree(gpid):
        try:
            for l in open(f'/proc/{p}/status'):
                if l.startswith('VmRSS'): t += int(l.split()[1]); break
        except Exception: pass
    return t / 1024
peak = [0.0]; stop = [False]
def sample():
    while not stop[0]:
        peak[0] = max(peak[0], rss()); time.sleep(.2)
fails = []
def check(n, ok, info=''):
    print(('PASS ' if ok else 'FAIL ') + n, info, flush=True)
    if not ok: fails.append(n)
try:
    d.get(base + page); time.sleep(3)
    idle = rss(); print(f'idle RSS {idle:.0f} MB', flush=True)
    threading.Thread(target=sample, daemon=True).start()
    t0 = time.time()
    d.find_element(By.ID, 'midi').send_keys(str(big))
    first = None
    while time.time() - t0 < 120:
        if js("return !!document.querySelector('#hmp-visual-stage [data-hmp-doc-run]')"): first = time.time() - t0; break
        time.sleep(.1)
    check('first page with a picture drawn', first is not None, f'{first:.1f} s' if first else 'never')
    time.sleep(1.5)
    parts = js("return +(document.querySelector('[data-hmp-doc-model]')?.dataset.hmpDocParts||0)")
    check('view is the lazy picture view', parts > 1, f'{parts} parts')
    d.save_screenshot(str(out / 'big-first.png'))
    live = lambda: js("return document.querySelectorAll('[data-hmp-doc-model] [data-hmp-page]').length")
    # scroll to the middle and the end
    for name, frac in (('middle', .5), ('last', .999)):
        js("const r=document.querySelector('[data-hmp-doc-model]');r.scrollTop=(r.scrollHeight-r.clientHeight)*arguments[0]", frac)
        t1 = time.time(); ok = False
        while time.time() - t1 < 60:
            ok = js("const r=document.querySelector('[data-hmp-doc-model]').getBoundingClientRect();return [...document.querySelectorAll('[data-hmp-doc-model] [data-hmp-doc-run]')].some(i=>{const b=i.getBoundingClientRect();return b.width>10&&b.bottom>r.top&&b.top<r.bottom})")
            if ok: break
            time.sleep(.2)
        check(f'{name}: a picture is on screen', ok, f'{time.time()-t1:.1f} s')
        time.sleep(.8); d.save_screenshot(str(out / f'big-{name}.png'))
    # many random jumps: memory must stay bounded
    import random; random.seed(1)
    for _ in range(25):
        js("const r=document.querySelector('[data-hmp-doc-model]');r.scrollTop=(r.scrollHeight-r.clientHeight)*arguments[0]", random.random()); time.sleep(.5)
    time.sleep(1.5)
    n = live(); check('parts drawn at the same time stay few', n <= 40, f'{n} pages in the DOM')
    stop[0] = True; time.sleep(.3)
    print(f'peak RSS {peak[0]:.0f} MB, idle {idle:.0f} MB, peak minus idle {peak[0]-idle:.0f} MB, file {big.stat().st_size/1048576:.0f} MB', flush=True)
    check('peak minus idle below 1500 MB', peak[0] - idle < 1500, f'{peak[0]-idle:.0f} MB')
finally:
    stop[0] = True
    try: d.quit()
    except Exception: pass
    srv.shutdown()
print('ALL PASSED' if not fails else f'FAILED: {fails}')
sys.exit(1 if fails else 0)
