#!/usr/bin/env python3.12
"""Headless-Firefox test: an AV1 .ivf (and the same AV1 in .mkv) must open and show a picture (native WebCodecs -> main FFmpeg core -> extra core with dav1d).
Generates the clips with ffmpeg + libaom (skips with a note if not installed). The two FFmpeg .wasm files are not in the repository: MAIN_WASM defaults to
`git show 14a5aa0:ffmpeg/ffmpeg-core.wasm`, EXTRA_WASM to $EXTRA_WASM or ../hmpweb_storage_staging/ffmpeg/ffmpeg-core-extra.wasm.
Run: taskset -c 0-15 nice -n 10 python3.12 test-av1-ivf.py [--no-native]   (--no-native hides WebCodecs VideoDecoder to test the core fallbacks). Temp files and profile are deleted."""
import functools, hashlib, http.server, json, os, pathlib, re, shutil, subprocess, sys, tempfile, threading, time
from selenium import webdriver
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service
root = pathlib.Path(__file__).resolve().parent; tmp = pathlib.Path(tempfile.mkdtemp(prefix='hmp-av1-'))
no_native = '--no-native' in sys.argv
fails = []
def check(name, ok, info=''):
    print(('PASS ' if ok else 'FAIL ') + name, info, flush=True)
    if not ok: fails.append(name)
if not shutil.which('ffmpeg'): print('SKIP: ffmpeg not installed'); sys.exit(0)
def gen(name, extra):
    r = subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=size=320x240:rate=10', '-f', 'lavfi', '-i', 'sine=d=1', '-t', '1', '-strict', '-2', '-c:v', 'libaom-av1', '-cpu-used', '8', '-pix_fmt', 'yuv420p'] + extra + [str(tmp / name)], capture_output=True)
    return r.returncode == 0
if not gen('av1.ivf', ['-an']) or not gen('av1.mkv', ['-c:a', 'libopus']): print('SKIP: this ffmpeg has no libaom-av1'); sys.exit(0)
main_wasm = tmp / 'main.wasm'; main_wasm.write_bytes(subprocess.run(['git', 'show', '14a5aa0:ffmpeg/ffmpeg-core.wasm'], cwd=root, capture_output=True).stdout)
extra_wasm = pathlib.Path(os.environ.get('EXTRA_WASM', root.parents[2] / 'hmpweb_storage_staging/ffmpeg/ffmpeg-core-extra.wasm'))
if not extra_wasm.exists(): extra_wasm = pathlib.Path('/home/a/Desktop/stuff/hmpweb_storage_staging/ffmpeg/ffmpeg-core-extra.wasm')
wasms = {'/__wasm/main': main_wasm, '/__wasm/extra': extra_wasm}
class H(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
    def do_GET(self):
        p = self.path.split('?')[0]
        if p in wasms:
            data = wasms[p].read_bytes(); self.send_response(200); self.send_header('Content-Type', 'application/wasm'); self.send_header('Content-Length', str(len(data))); self.end_headers(); self.wfile.write(data); return
        return super().do_GET()
srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(H, directory=str(root))); threading.Thread(target=srv.serve_forever, daemon=True).start()
base = 'http://127.0.0.1:%d' % srv.server_address[1]
sha = lambda p: hashlib.sha256(pathlib.Path(p).read_bytes()).hexdigest()
rows = [['ffmpeg/ffmpeg-core.wasm', main_wasm.stat().st_size, sha(main_wasm), 's', base + '/__wasm/main'],
        ['ffmpeg/ffmpeg-core-extra.wasm', extra_wasm.stat().st_size, sha(extra_wasm), 's', base + '/__wasm/extra'],
        ['ffmpeg/ffmpeg-core.js', (root / 'ffmpeg/ffmpeg-core.js').stat().st_size, sha(root / 'ffmpeg/ffmpeg-core.js'), 'l'],
        ['ffmpeg/ffmpeg-core-extra.js', (root / 'ffmpeg/ffmpeg-core-extra.js').stat().st_size, sha(root / 'ffmpeg/ffmpeg-core-extra.js'), 'l']]
prof = tempfile.mkdtemp(prefix='hmp-av1p-'); o = Options(); o.add_argument('-headless'); o.add_argument('-profile'); o.add_argument(prof)
d = webdriver.Firefox(options=o, service=Service(os.environ.get('GECKO', '/home/a/.cache/selenium/geckodriver/linux64/0.37.1/geckodriver'))); d.set_script_timeout(120)
try:
    d.get(base + '/index_dev.html'); time.sleep(5)
    d.execute_script('window.HMP_OFFLINE_MANIFEST_OVERRIDE=arguments[0]', rows)
    if no_native: d.execute_script('window.VideoDecoder=undefined')
    d.execute_script("window.__errs=[];window.__warns=[];{const w=console.warn;console.warn=(...a)=>{window.__warns.push(a.map(String).join(' '));w.apply(console,a)}};addEventListener('error',e=>window.__errs.push(String(e.message)));addEventListener('unhandledrejection',e=>window.__errs.push('rej '+String(e.reason&&e.reason.message||e.reason)))")
    print('WebCodecs VideoDecoder:', d.execute_script('return typeof VideoDecoder'), 'AV1 config:', d.execute_script("return typeof VideoDecoder==='undefined'?'n/a':VideoDecoder.isConfigSupported({codec:'av01.0.00M.08',codedWidth:320,codedHeight:240}).then(r=>r.supported).catch(e=>String(e))"))
    for f in ['av1.ivf', 'av1.mkv']:
        d.execute_script("document.getElementById('error').textContent='';document.getElementById('file-status').textContent='';window.__errs.length=0;window.__warns.length=0")
        t0 = time.time(); res = {}
        d.find_element('id', 'midi').send_keys(str(tmp / f))
        while time.time() - t0 < 120:
            time.sleep(1)
            res = d.execute_script("""const v=document.getElementById('video'),c=document.querySelector('#hmp-seg-canvas,canvas.hmp-video-canvas');
              return {status:document.getElementById('file-status').textContent,err:document.getElementById('error').textContent,vw:v?v.videoWidth:0,vh:v?v.videoHeight:0,vdur:v&&isFinite(v.duration)?v.duration:null,errs:window.__errs.slice(),warns:window.__warns.slice(-3)}""")
            if (res['status'] and not re.search(r'Loading|Decoding|Opening|Reading|Converting|Indexing|Preparing|\u2026|\.\.\.', res['status'])) or ('cannot be shown' in res['err']): break
        # the picture: a <video> that has frames, or the large-file canvas; after pressing Play, wait until some canvas/video pixels are not blank
        d.execute_script("const b=document.getElementById('play')||document.querySelector('[data-action=play]');if(b)b.click()")
        paint = {}
        for _ in range(40):
            time.sleep(0.5)
            paint = d.execute_script("""const out={cv:0,distinct:0,vw:0};const v=document.getElementById('video');out.vw=v?v.videoWidth:0;
              for(const c of document.querySelectorAll('canvas')){if(c.width<64||c.height<64||c.hidden||c.offsetWidth===0)continue;try{const g=c.getContext('2d');if(!g)continue;const a=g.getImageData(0,0,c.width,c.height).data,s=new Set();for(let i=0;i<a.length;i+=4*257)s.add(a[i]<<16|a[i+1]<<8|a[i+2]);out.cv++;out.distinct=Math.max(out.distinct,s.size);}catch(e){}}
              return out;""")
            if paint['distinct'] > 8 or paint['vw'] > 0: break
        res['paint'] = paint
        picture = (paint['distinct'] > 8 or paint['vw'] > 0) and 'cannot be shown' not in res.get('err', '') + res.get('status', '')
        check('AV1 ' + f + ' shows a picture', picture, json.dumps(res)[:300] + ' %.1fs' % (time.time() - t0))
finally:
    d.quit(); shutil.rmtree(prof, ignore_errors=True); shutil.rmtree(tmp, ignore_errors=True)
print('FAILED %d' % len(fails) if fails else 'ALL PASSED'); sys.exit(1 if fails else 0)
