# Does the current prod page (index.html, which does not list hmp-fft.js / hmp-wav-header.js) still work with the new shared files?
# The page is served from the working-tree index.html under another name; all other files come from the project folder.
# Usage: python3.12 test-prod-compat.py
import os, sys, time, shutil, tempfile, threading, http.server, functools
from selenium import webdriver
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service
ROOT = os.path.dirname(os.path.abspath(__file__)); PORT = int(os.environ.get('PORT') or 0) or (lambda s: (s.bind(('127.0.0.1', 0)), s.getsockname()[1], s.close())[1])(__import__('socket').socket())   # a free port unless PORT is set: parallel runs never share a server
class H(http.server.SimpleHTTPRequestHandler):
    def translate_path(self, p):
        if p.split('?')[0] == '/prod-copy.html': return os.path.join(ROOT, 'index.html')
        return super().translate_path(p)
    def log_message(self, *a): pass
srv = http.server.ThreadingHTTPServer(('127.0.0.1', PORT), functools.partial(H, directory=ROOT)); threading.Thread(target=srv.serve_forever, daemon=True).start()
prof = tempfile.mkdtemp(prefix='prc'); o = Options(); o.add_argument('-headless'); o.binary_location = '/usr/bin/firefox'; o.add_argument('-profile'); o.add_argument(prof)
d = webdriver.Firefox(options=o, service=Service(os.environ.get('GECKO', '/home/a/.cache/selenium/geckodriver/linux64/0.37.1/geckodriver')))
bad = []
def check(c, msg):
    print(('ok   ' if c else 'FAIL ') + msg, flush=True)
    if not c: bad.append(msg)
try:
    d.set_script_timeout(60); d.get('http://127.0.0.1:%d/prod-copy.html' % PORT); time.sleep(5)
    html = open(os.path.join(ROOT, 'index.html'), encoding='utf8', errors='replace').read()
    print('index.html lists hmp-crc32.js:', 'hmp-crc32.js' in html, '(either way the shims must make HmpCrc32 available, checked below)')
    r = d.execute_script("return {crc:typeof HmpCrc32, upd:typeof (globalThis.HmpCrc32||{}).update, png:typeof HMPStreamPNG}"); print(r)
    check(r['crc'] == 'object' and r['upd'] == 'function', 'prod: hmp-crc32.js got loaded by the shim of hmp-stream-png / hmp-convert-img / hmp-viewport-raster')
    r = d.execute_script("return {fft:typeof HmpFft, wav:typeof HmpWavHeader, dsp:typeof HmpAudioDsp, l2d:typeof (globalThis.HmpAudioDsp||{}).lin2db}")
    print(r)
    check(r['fft'] == 'object' and r['dsp'] == 'object' and r['l2d'] == 'function', 'prod: hmp-audio-dsp.js got hmp-fft.js through the document.write shim')
    check(r['wav'] == 'object', 'prod: hmp-wav-header.js is available (shim of hmp-rec-audio / hmp-media-editor / hmp-audio-edit / hmp-stream-wav)')
    r = d.execute_script("const n=1024,a=new Float64Array(n),b=new Float64Array(n);for(let i=0;i<n;i++)a[i]=Math.sin(2*Math.PI*10*i/n);HmpAudioDsp.fft(a,b);let m=0;for(let k=0;k<n;k++)m=Math.max(m,Math.hypot(a[k],b[k]));return {peak:m, wav:HmpWavHeader.make({frames:10,rate:44100,channels:2}).length}")
    check(abs(r['peak'] - 512) < 5 and r['wav'] == 44, 'prod: FFT and WAV header work: %s' % r)
finally:
    d.quit(); srv.shutdown(); shutil.rmtree(prof, ignore_errors=True)
print('FAILED: %d' % len(bad) if bad else 'ALL OK'); sys.exit(1 if bad else 0)
