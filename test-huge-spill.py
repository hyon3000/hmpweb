#!/usr/bin/env python3.12
"""Headless Firefox: files that used to be refused or held whole in memory now go through a disk temp file (visual-viewers/opfs-temp.mjs).
  1. a gzip G-code with no drawable moves, 100 MB unpacked (was: refused above 64 MB) -> opens in the segmented text viewer.
  2. a password-protected ZIP (ZipCrypto) with a 40 MB member -> opens, temp file exists in OPFS.
  3. a password-protected DOCX (agile) of 12 MB -> opens, temp file exists in OPFS.
  4. password-protected old Excel / Word / PowerPoint, HWP 5 and ODF files of PW_MB (default 30; made by visual-viewers/password/tests/make-big.mjs) -> unlocked through
     a disk temp file (these were held whole in memory and refused above 1 GiB); peak memory is printed. PW_MB=1100 makes every one of them bigger than the old limit.
Run: taskset -c 0-15 nice -n 10 python3.12 test-huge-spill.py [index_dev.html] [GCODE_MB=100] [ZIP_MB=40] [PW_MB=30]. Temp files and profiles are deleted. MAKEBIG=path/to/make-big.mjs uses the generator of another checkout (to measure an older tree on the same files)."""
import functools, gzip, http.server, os, pathlib, shutil, subprocess, sys, tempfile, threading, time
from selenium import webdriver
from selenium.webdriver.common.by import By
from selenium.webdriver.common.keys import Keys
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service
page = sys.argv[1] if len(sys.argv) > 1 else 'index_dev.html'
GMB = int(sys.argv[2]) if len(sys.argv) > 2 else 100; ZMB = int(sys.argv[3]) if len(sys.argv) > 3 else 40; PMB = int(sys.argv[4]) if len(sys.argv) > 4 else 30
root = pathlib.Path(__file__).resolve().parent
tmp = pathlib.Path(tempfile.mkdtemp(prefix='hmp-spill-')); fails = []
NODE = os.environ.get('NODE', '/home/a/build/emsdk/node/24.19.0_64bit/bin/node')
def check(name, ok, info=''):
    print(('PASS ' if ok else 'FAIL ') + name, info, flush=True)
    if not ok: fails.append(name)
def rss():  # total RSS (MB) of the Firefox process tree that THIS test started (other Firefox instances on the machine are not counted)
    try:
        import psutil
        root = psutil.Process(d.service.process.pid); return sum(p.memory_info().rss for p in [root] + root.children(recursive=True)) // 1048576
    except Exception: return 0
class Peak:  # highest total RSS between start() and stop()
    def __init__(self): self.m = 0; self.run = False
    def start(self):
        self.base = rss(); self.m = self.base; self.run = True
        def loop():
            while self.run: self.m = max(self.m, rss()); time.sleep(.25)
        threading.Thread(target=loop, daemon=True).start()
    def stop(self): self.run = False; time.sleep(.3); return self.m - self.base
pk = Peak()
# fixtures
line = b'M117 hello world, nothing to draw here\n'
with gzip.open(tmp / 'big.gcode.gz', 'wb', 1) as f:
    n = GMB * 1048576 // len(line)
    for _ in range(n // 1000): f.write(line * 1000)
    f.write(b'; HMPENDMARK\n')
rnd = tmp / 'pad.bin'
with open(rnd, 'wb') as f:
    for _ in range(ZMB): f.write(os.urandom(1048576))
(tmp / 'note.txt').write_text('HMPZIPSECRET plain text\n')
subprocess.run(['zip', '-q', '-0', '-P', 'secret', str(tmp / 'enc.cbz'), 'note.txt', 'pad.bin'], cwd=tmp, check=True)
rnd.unlink()
PWDOCS = [('xls', 'secret'), ('doc', 'secret'), ('ppt', 'password'), ('hwp', 'secret'), ('odf', 'secret')]
EXT = {'xls': 'xls', 'doc': 'doc', 'ppt': 'ppt', 'hwp': 'hwp', 'odf': 'odt'}
subprocess.run([NODE, str(root / 'tools/make-pw-docx.mjs'), str(tmp / 'enc.docx'), 'secret', '12'], check=True)
class Q(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a, **k): pass
    def handle(self):
        try: super().handle()
        except (BrokenPipeError, ConnectionResetError): pass
h = functools.partial(Q, directory=str(root))
srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), h); threading.Thread(target=srv.serve_forever, daemon=True).start()
url = f'http://127.0.0.1:{srv.server_address[1]}/{page}'
prof = tempfile.mkdtemp(prefix='ffp-')
o = Options(); o.add_argument('-headless'); o.binary_location = '/usr/bin/firefox'; o.add_argument('-profile'); o.add_argument(prof); o.add_argument('--width=1280'); o.add_argument('--height=800')
d = webdriver.Firefox(options=o, service=Service(os.environ.get('GECKO', '/home/a/.cache/selenium/geckodriver/linux64/0.37.1/geckodriver'))); js = d.execute_script
def temp_files():
    return js("""const cb=arguments[arguments.length-1];(async()=>{try{const r=await navigator.storage.getDirectory();let n=0;const t=await r.getDirectoryHandle('hmp-temp-v1').catch(()=>null);if(t)for await(const e of t.values())n++;cb(n)}catch(e){cb(-1)}})()""") if False else d.execute_async_script("""const cb=arguments[arguments.length-1];(async()=>{try{const r=await navigator.storage.getDirectory();let n=0;const t=await r.getDirectoryHandle('hmp-temp-v1').catch(()=>null);if(t)for await(const e of t.values())n++;cb(n)}catch(e){cb(-1)}})()""")
def body_has(s, wait=60):
    for _ in range(wait * 2):
        if s in js('return document.body.innerText'): return True
        time.sleep(.5)
    return False
def type_pw(pw):
    for _ in range(40):
        els = d.find_elements(By.CSS_SELECTOR, 'dialog[data-hmp-password] input')
        if els: els[0].send_keys(pw); els[0].send_keys(Keys.ENTER); return True
        time.sleep(.5)
    return False
def fresh():
    d.get(url); time.sleep(5)
try:
    fresh(); check('page ready', js('return !!document.getElementById("midi")'))
    pk.start()
    # The CAD viewer's G-code mount (also used for the G-code preview inside a 3MF) is called directly: the page itself sends .gcode to the code viewer; the CAD mount is registered under stl, dxf ... and detects G-code from the name.
    js("const i=document.createElement('input');i.type='file';i.id='tf';document.body.append(i)"); d.find_element(By.ID, 'tf').send_keys(str(tmp / 'big.gcode.gz'))
    js("""window.__r=null;const f=document.getElementById('tf').files[0],c=document.createElement('div');c.id='gc';c.style.cssText='position:fixed;inset:40px;background:#fff;z-index:99999';document.body.append(c);
      globalThis.hmpVisualViewers.get('stl')(f,c,{}).then(o=>{window.__r='ok';window.__off=o},e=>{window.__r='ERR '+(e&&e.message)})""")
    for _ in range(300):
        if js('return window.__r'): break
        time.sleep(1)
    r = js('return window.__r'); txt = js('return document.getElementById("gc").innerText')
    check(f'gzip G-code {GMB} MB unpacked, no moves: opens as text (was refused above 64 MB)', r == 'ok' and 'no moves to draw' in txt.lower(), f'{r} | {txt[-120:]!r}')
    check('G-code: disk temp file used', temp_files() >= 1, str(temp_files()))
    g = pk.stop(); check(f'G-code: peak memory +{g} MB while unpacking {GMB} MB', g < GMB * 0.5 + 300, str(g))
    js("window.__off&&window.__off()"); time.sleep(2)
    check('G-code: temp file removed on close', temp_files() == 0, str(temp_files()))
    fresh(); pk.start()
    d.find_element(By.ID, 'midi').send_keys(str(tmp / 'enc.cbz'))
    check('encrypted zip: prompt', type_pw('secret'))
    check(f'encrypted zip ({ZMB} MB member): opens', body_has('Decrypted view', 120))
    check('encrypted zip: temp file in OPFS', temp_files() >= 1)
    z = pk.stop(); check(f'encrypted zip: peak memory +{z} MB while unlocking {ZMB} MB', z < ZMB * 0.6 + 300, str(z))
    fresh()
    d.find_element(By.ID, 'midi').send_keys(str(tmp / 'enc.docx'))
    check('encrypted docx: prompt', type_pw('secret'))
    check('encrypted docx (12 MB): opens', body_has('HMPBIGDOCX', 90))
    check('encrypted docx: temp file in OPFS', temp_files() >= 1)
    for kind, pw in [x for x in PWDOCS if x[0] in os.environ.get('KINDS', 'xls,doc,ppt,hwp,odf').split(',')]:
        f = tmp / ('big-' + kind + '.' + EXT[kind])
        subprocess.run([NODE, os.environ.get('MAKEBIG', str(root / 'visual-viewers/password/tests/make-big.mjs')), kind, str(f), str(PMB)], check=True, stdout=subprocess.DEVNULL)
        mb = f.stat().st_size // 1048576
        fresh(); pk.start()
        d.find_element(By.ID, 'midi').send_keys(str(f))
        check(f'{kind}: prompt', type_pw(pw))
        seen = False; at_unlock = None
        for _ in range(3600):  # poll: the peak while the 'Unlocking' text is shown is the decrypt step, what comes after is the normal viewer opening the result
            t = js('return document.body.innerText')
            if 'Unlocking' in t: seen = True
            elif seen and at_unlock is None: at_unlock = pk.m - pk.base
            if 'Decrypted view' in t: break
            time.sleep(.25)
        okk = 'Decrypted view' in js('return document.body.innerText')
        if at_unlock is not None: print(f'RSS {kind}: while unlocking (before the viewer opens the result) +{at_unlock} MB', flush=True)
        check(f'password {kind} ({mb} MB{" > 1 GiB" if mb > 1024 else ""}): unlocked', okk)
        check(f'{kind}: temp file in OPFS', temp_files() >= 1)
        m = pk.stop(); print(f'RSS {kind}: file {mb} MB, peak minus idle +{m} MB', flush=True)
        check(f'{kind}: peak memory +{m} MB for {mb} MB', m < mb * 0.6 + 300 or m < 700, str(m))
        f.unlink()
finally:
    d.quit(); shutil.rmtree(prof, ignore_errors=True)
print('FAILED: ' + ', '.join(fails) if fails else 'ALL PASSED')
shutil.rmtree(tmp, ignore_errors=True)
sys.exit(1 if fails else 0)
