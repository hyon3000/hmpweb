#!/usr/bin/env python3.12
"""Regression test: playlist auto-advance (headless Firefox + selenium + ffmpeg).
Run: taskset -c 0-2 nice -n 19 python3.12 test-playlist-autoadvance.py [index_dev.html]
Covers: 3 tracks advance 1->2->3 and stop after the last, Loop wraps to 1, Repeat one stays,
an undecodable item is skipped, and big-file (segmented) mode advances although the header
duration of the file is longer than the real audio (the old stall). Temp files/profiles are deleted."""
import functools, hashlib, http.server, os, pathlib, shutil, subprocess, sys, tempfile, threading, time
from selenium import webdriver
from selenium.webdriver.firefox.options import Options

page = sys.argv[1] if len(sys.argv) > 1 else 'index_dev.html'
root = pathlib.Path(__file__).resolve().parent
tmp = pathlib.Path(tempfile.mkdtemp(prefix='hmp-adv-'))
fails = []

def ff(*a):
    subprocess.run(['ffmpeg', '-loglevel', 'error', '-y', *a], check=True)

def check(name, ok, info=''):
    print(('PASS ' if ok else 'FAIL ') + name, info)
    if not ok: fails.append(name)

# The two FFmpeg .wasm files are not in the repository (they live in the hmpweb_storage repo and are normally downloaded, ~50 MB).
# Serve local copies so the test does not depend on the network speed: the main core from git history (as test-av1-ivf.py does),
# the extra core from $EXTRA_WASM or the staging folder. If a file is missing the page falls back to downloading it.
wasms = {}
main_wasm = tmp / 'main.wasm'
r = subprocess.run(['git', 'show', '14a5aa0:ffmpeg/ffmpeg-core.wasm'], cwd=root, capture_output=True)
if r.returncode == 0 and r.stdout: main_wasm.write_bytes(r.stdout); wasms['/__wasm/main'] = main_wasm
extra_wasm = pathlib.Path(os.environ.get('EXTRA_WASM', '/home/a/Desktop/stuff/hmpweb_storage_staging/ffmpeg/ffmpeg-core-extra.wasm'))
if extra_wasm.exists(): wasms['/__wasm/extra'] = extra_wasm
class H(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
    def do_GET(self):
        p = self.path.split('?')[0]
        if p in wasms:
            data = wasms[p].read_bytes(); self.send_response(200); self.send_header('Content-Type', 'application/wasm'); self.send_header('Content-Length', str(len(data))); self.end_headers(); self.wfile.write(data); return
        return super().do_GET()
class Quiet(http.server.ThreadingHTTPServer):
    def handle_error(self, *a): pass
srv = Quiet(('127.0.0.1', 0), functools.partial(H, directory=str(root))); threading.Thread(target=srv.serve_forever, daemon=True).start()
url = f'http://127.0.0.1:{srv.server_address[1]}/{page}'
sha = lambda p: hashlib.sha256(pathlib.Path(p).read_bytes()).hexdigest()
rows = []
for key, path, name in (('/__wasm/main', main_wasm, 'ffmpeg/ffmpeg-core.wasm'), ('/__wasm/extra', extra_wasm, 'ffmpeg/ffmpeg-core-extra.wasm')):
    if key in wasms: rows.append([name, path.stat().st_size, sha(path), 's', f'http://127.0.0.1:{srv.server_address[1]}{key}'])
for name in ('ffmpeg/ffmpeg-core.js', 'ffmpeg/ffmpeg-core-extra.js'):
    if rows: rows.append([name, (root / name).stat().st_size, sha(root / name), 'l'])

CUR = "return [...document.querySelectorAll('#playlist li.current')].map(x=>x.dataset.id).join('|')"
def run(files, mode='normal', repeat=False, seek=None, wait=16):
    prof = tempfile.mkdtemp(prefix='ffp-')
    o = Options(); o.add_argument('-headless'); o.add_argument('-profile'); o.add_argument(prof)
    d = webdriver.Firefox(options=o); seen = []
    try:
        d.get(url); time.sleep(6)
        if rows: d.execute_script('window.HMP_OFFLINE_MANIFEST_OVERRIDE=arguments[0]', rows)
        d.find_element('id', 'midi').send_keys('\n'.join(map(str, files))); time.sleep(4)
        d.execute_script(f"document.getElementById('playlist{mode}').click();const r=document.getElementById('playlistrepeat');r.checked={str(repeat).lower()};r.dispatchEvent(new Event('change'))")
        d.find_element('id', 'play').click(); time.sleep(.5 if seek is None else 3)
        if seek is not None:
            d.execute_script("const s=document.getElementById('seek');s.value=%f;s.dispatchEvent(new Event('input',{bubbles:true}));s.dispatchEvent(new Event('change',{bubbles:true}))" % seek)
        t0 = time.time()
        while time.time() - t0 < wait:
            c = d.execute_script(CUR)
            if not seen or seen[-1] != c: seen.append(c)
            time.sleep(.3)
        return seen, d.execute_script("return document.getElementById('error').textContent")
    finally:
        d.quit(); shutil.rmtree(prof, ignore_errors=True)

try:
    t = []
    for i, f in enumerate((440, 550, 660), 1):
        p = tmp / f't{i}.mp3'; ff('-f', 'lavfi', '-i', f'sine=frequency={f}:duration=4', '-b:a', '32k', str(p)); t.append(p)
    bad = tmp / 'bad.mp3'; bad.write_bytes(os.urandom(4096))
    num = lambda s: s
    seen, _ = run(t, wait=16);                 check('normal 1->2->3 and stop', num(seen) == ['1', '2', '3'], seen)
    seen, _ = run(t, mode='loop', wait=20);    check('loop wraps to 1', num(seen)[:4] == ['1', '2', '3', '1'], seen)
    seen, _ = run(t, repeat=True, wait=9);     check('repeat one stays on 1', set(num(seen)) == {'1'}, seen)
    seen, msg = run([t[0], bad, t[2]], wait=30); check('undecodable item skipped', num(seen)[-1] == '3', (seen, msg))
    big1 = tmp / 'big1.mp3'; ff('-f', 'lavfi', '-i', 'anullsrc=r=8000:cl=mono', '-t', '3600', '-b:a', '8k', str(big1))
    big2 = tmp / 'big2.mp3'; shutil.copy(big1, big2)
    seen, _ = run([big1, big2, t[2]], seek=3594, wait=16); check('big-file (segmented) mode advances 1->2', num(seen)[:2] == ['1', '2'], seen)
finally:
    srv.shutdown(); shutil.rmtree(tmp, ignore_errors=True)
print('FAILED: ' + ', '.join(fails) if fails else 'ALL PASSED'); sys.exit(1 if fails else 0)
