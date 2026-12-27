#!/usr/bin/env python3.12
"""Headless-Firefox test: an Ogg video (Theora) must stay a VIDEO in Save As even when Firefox briefly reports a 0x0 picture.
Save As used to call any video element with readyState>=2 and videoWidth 0 "audio only", so a slow or busy machine could show only sound formats for a real .ogv.
Now Save As waits up to 2 s for the size, and an Ogg file whose headers declare Theora/VP8 counts as video whatever the element says. A failed first FFmpeg
decoder start no longer turns such a file into audio either (it is retried once). The test makes the native start time out (30 s shortened to 0.3 s, load() ignored once),
which leaves the element at 0x0, and fails the first download of the FFmpeg core once.
REF=<git rev> serves hmp-page-main.js from that revision (to show the test fails without the fix). The main core .wasm comes from `git show 14a5aa0:ffmpeg/ffmpeg-core.wasm`.
Run: taskset -c 0-15 nice -n 10 python3.12 test-ogv-stays-video.py"""
import functools, http.server, os, pathlib, shutil, subprocess, sys, tempfile, threading, time
from selenium import webdriver
from selenium.webdriver.common.by import By
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service
root = pathlib.Path(__file__).resolve().parent; tmp = pathlib.Path(tempfile.mkdtemp(prefix='hmp-ogv-'))
if not shutil.which('ffmpeg'): print('SKIP: ffmpeg not installed'); sys.exit(0)
ogv = tmp / 'clip.ogv'
r = subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=160x90:rate=10', '-f', 'lavfi', '-i', 'sine=frequency=440', '-t', '2', '-c:v', 'libtheora', '-c:a', 'libvorbis', str(ogv)], capture_output=True)
if r.returncode: print('SKIP: this ffmpeg has no libtheora'); sys.exit(0)
wasm = tmp / 'main.wasm'; wasm.write_bytes(subprocess.run(['git', 'show', '14a5aa0:ffmpeg/ffmpeg-core.wasm'], cwd=root, capture_output=True).stdout)
if not wasm.stat().st_size: print('SKIP: no FFmpeg main core .wasm'); sys.exit(0)
ref = os.environ.get('REF'); page = subprocess.run(['git', 'show', ref + ':hmp-page-main.js'], cwd=root, capture_output=True).stdout if ref else None
class H(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
    def do_GET(self):
        path = self.path.split('?')[0]
        data = wasm.read_bytes() if path == '/ffmpeg/ffmpeg-core.wasm' else page if (page and path == '/hmp-page-main.js') else None
        if data is not None:
            self.send_response(200); self.send_header('Content-Type', 'application/wasm' if path.endswith('wasm') else 'text/javascript'); self.send_header('Content-Length', str(len(data))); self.end_headers(); self.wfile.write(data); return
        return super().do_GET()
class Q(http.server.ThreadingHTTPServer):
    def handle_error(self, *a): pass
srv = Q(('127.0.0.1', 0), functools.partial(H, directory=str(root))); threading.Thread(target=srv.serve_forever, daemon=True).start()
base = 'http://127.0.0.1:%d' % srv.server_address[1]
prof = tempfile.mkdtemp(prefix='hmp-ogvp-'); o = Options(); o.add_argument('-headless'); o.add_argument('-profile'); o.add_argument(prof)
d = webdriver.Firefox(options=o, service=Service(os.environ.get('GECKO', '/home/a/.cache/selenium/geckodriver/linux64/0.37.1/geckodriver'))); js = d.execute_script
fails = []
try:
    d.get(base + '/index_dev.html'); time.sleep(4)
    js("""const st=window.setTimeout;window.setTimeout=(f,ms,...a)=>st(f,ms===30000?300:ms,...a);
      const ld=HTMLMediaElement.prototype.load;HTMLMediaElement.prototype.load=function(){HTMLMediaElement.prototype.load=ld};   // the first native start never answers
      const fe=window.fetch;let failed=0;window.__coreFails=0;window.fetch=function(u,...a){if(String(u).includes('ffmpeg-core.wasm')&&!failed++){window.__coreFails++;return Promise.reject(new TypeError('network down'))}return fe.call(this,u,...a)}""")
    d.find_element(By.ID, 'midi').send_keys(str(ogv))
    end = time.time() + 120; kind = None
    while time.time() < end:   # the Save As format list tells video (has GIF/MP4) from audio (sound formats only)
        time.sleep(2)
        js("document.getElementById('file-save-as').click()"); time.sleep(.5)
        opts = js("return [...document.getElementById('save-as-format').options].map(o=>o.value)")
        js("document.getElementById('dlg-save-as').open&&document.getElementById('save-as-cancel').click()")
        if 'gif' in opts: kind = 'video'; break
        if 'flac' in opts and 'mp3' in opts and 'avi' not in opts: kind = 'audio'; break
    print('video element:', js("const v=document.getElementById('video');return [v.readyState,v.videoWidth,v.videoHeight,v.hidden,(v.currentSrc||'').slice(0,20),v.networkState]"))
    print('kind', kind, opts, '| status:', js("return document.getElementById('file-status').textContent+' / '+document.getElementById('error').textContent"), '| core failures', js('return window.__coreFails'))
    ok = kind == 'video'; print(('PASS ' if ok else 'FAIL ') + 'ogv stays a video after a failed first decoder start'); 
    if not ok: fails.append('ogv')
finally:
    d.quit(); srv.shutdown(); shutil.rmtree(prof, ignore_errors=True); shutil.rmtree(tmp, ignore_errors=True)
print('FAILED:', fails) if fails else print('ALL PASSED'); sys.exit(1 if fails else 0)
