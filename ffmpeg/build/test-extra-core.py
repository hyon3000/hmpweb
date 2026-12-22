#!/usr/bin/env python3
"""Opens sample files through HMP's real path (index_dev.html, headless Firefox, selenium) and reports what the page ends up with.
Usage: python3 test-extra-core.py SAMPLES_DIR MAIN_WASM EXTRA_WASM [name-substring ...]
MAIN_WASM = ffmpeg-core.wasm (from git history 14a5aa0), EXTRA_WASM = build output of build-extra-core.sh.
The two .wasm files are served by the test server and registered through HMP_OFFLINE_MANIFEST_OVERRIDE (the hosted
copies live in hmpweb_storage). Run niced:  taskset -c 0-15 nice -n 10 python3 test-extra-core.py ...
"""
import os, sys, re, time, json, shutil, tempfile, threading, http.server, hashlib, functools
from selenium import webdriver
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service
root = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
samples, main_wasm, extra_wasm = sys.argv[1:4]; only = sys.argv[4:]
files = sorted(f for f in os.listdir(samples) if not only or any(o in f for o in only))
wasms = {'/__wasm/main': main_wasm, '/__wasm/extra': extra_wasm}
if os.environ.get('SAMPLE'): wasms['/__sample'] = os.environ['SAMPLE']
class H(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
    def do_GET(self):
        p = self.path.split('?')[0]
        if p in wasms:
            data = open(wasms[p], 'rb').read(); self.send_response(200); self.send_header('Content-Type', 'application/wasm'); self.send_header('Content-Length', str(len(data))); self.end_headers(); self.wfile.write(data); return
        return super().do_GET()
srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(H, directory=root)); threading.Thread(target=srv.serve_forever, daemon=True).start()
base = 'http://127.0.0.1:%d' % srv.server_address[1]
def sha(p): return hashlib.sha256(open(p, 'rb').read()).hexdigest()
rows = [['ffmpeg/ffmpeg-core.wasm', os.path.getsize(main_wasm), sha(main_wasm), 's', base + '/__wasm/main'],
        ['ffmpeg/ffmpeg-core-extra.wasm', os.path.getsize(extra_wasm), sha(extra_wasm), 's', base + '/__wasm/extra'],
        ['ffmpeg/ffmpeg-core.js', os.path.getsize(root + '/ffmpeg/ffmpeg-core.js'), sha(root + '/ffmpeg/ffmpeg-core.js'), 'l'],
        ['ffmpeg/ffmpeg-core-extra.js', os.path.getsize(root + '/ffmpeg/ffmpeg-core-extra.js'), sha(root + '/ffmpeg/ffmpeg-core-extra.js'), 'l']]
prof = tempfile.mkdtemp(prefix='xc-'); o = Options(); o.add_argument('-headless'); o.add_argument('-profile'); o.add_argument(prof)
d = webdriver.Firefox(options=o, service=Service(os.environ.get('GECKO', '/home/a/.cache/selenium/geckodriver/linux64/0.37.1/geckodriver')))
d.set_script_timeout(120)
fails = 0
try:
    d.get(base + '/index_dev.html'); time.sleep(5)
    d.execute_script('window.HMP_OFFLINE_MANIFEST_OVERRIDE=arguments[0]', rows)
    d.execute_script("window.__errs=[];addEventListener('error',e=>window.__errs.push(String(e.message)));addEventListener('unhandledrejection',e=>window.__errs.push('rej '+String(e.reason&&e.reason.message||e.reason)))")
    for f in files:
        d.execute_script("document.getElementById('error').textContent='';document.getElementById('file-status').textContent='';window.__errs.length=0")
        t0 = time.time(); res = {}
        d.find_element('id', 'midi').send_keys(os.path.join(samples, f))
        while time.time() - t0 < 90:
            time.sleep(1)
            res = d.execute_script("""const v=document.getElementById('video');
              return {status:document.getElementById('file-status').textContent,dur:Number(document.getElementById('seek').max),vdur:v&&isFinite(v.duration)?v.duration:null,vw:v?v.videoWidth:0,errs:window.__errs.slice()}""")
            if res['status'].startswith('Loaded') or (res['status'] and not re.search(r'Loading|Decoding|Opening|Reading|Converting|Indexing|\u2026|\.\.\.', res['status'])): break
        ok = res.get('status', '').startswith('Loaded') and not res.get('errs')
        fails += not ok
        print(('PASS ' if ok else 'FAIL ') + f, json.dumps(res)[:260], '%.1fs' % (time.time() - t0), flush=True)
finally:
    d.quit(); shutil.rmtree(prof, ignore_errors=True)
print('FAILED %d of %d' % (fails, len(files)))
