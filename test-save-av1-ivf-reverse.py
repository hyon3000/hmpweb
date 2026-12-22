#!/usr/bin/env python3.12
"""Headless-Firefox test: the Save As worker must accept an AV1 .ivf (ffprobe avg_frame_rate = 0/0) on the reverse path - the frame rate falls back to r_frame_rate
(same fallback as hmp-video-sync-dev2.js geometry()). Generates the clip with ffmpeg + libaom (skips politely if missing). The FFmpeg .wasm files are not in the repo: the
main core comes from `git show 14a5aa0:ffmpeg/ffmpeg-core.wasm`, the extra core from $EXTRA_WASM or the staging folder (skips if neither exists).
Run: taskset -c 0-15 nice -n 10 python3.12 test-save-av1-ivf-reverse.py   Reports which core can run the whole job; the test fails only on 'Invalid source frame rate'."""
import functools, hashlib, http.server, os, pathlib, shutil, subprocess, sys, tempfile, threading, time
from selenium import webdriver
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service
root = pathlib.Path(__file__).resolve().parent; tmp = pathlib.Path(tempfile.mkdtemp(prefix='hmp-sv-'))
fails = []
def check(name, ok, info=''):
    print(('PASS ' if ok else 'FAIL ') + name, str(info)[:400], flush=True)
    if not ok: fails.append(name)
if not shutil.which('ffmpeg'): print('SKIP: ffmpeg not installed'); sys.exit(0)
ivf = tmp / 'av1.ivf'
r = subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=size=160x120:rate=10', '-t', '1', '-strict', '-2', '-c:v', 'libaom-av1', '-cpu-used', '8', '-b:v', '200k', str(ivf)], capture_output=True)
if r.returncode != 0: print('SKIP: this ffmpeg has no libaom-av1'); sys.exit(0)
if shutil.which('ffprobe'): print('ffprobe:', subprocess.run(['ffprobe', '-v', 'error', '-show_entries', 'stream=avg_frame_rate,r_frame_rate', '-of', 'csv=p=0', str(ivf)], capture_output=True, text=True).stdout.strip())
main_wasm = tmp / 'main.wasm'; main_wasm.write_bytes(subprocess.run(['git', 'show', '14a5aa0:ffmpeg/ffmpeg-core.wasm'], cwd=root, capture_output=True).stdout)
extra_wasm = pathlib.Path(os.environ.get('EXTRA_WASM', '/home/a/Desktop/stuff/hmpweb_storage_staging/ffmpeg/ffmpeg-core-extra.wasm'))
if not main_wasm.stat().st_size and not extra_wasm.exists(): print('SKIP: no FFmpeg wasm cores available'); sys.exit(0)
wasms = {'/__wasm/main': main_wasm, '/__wasm/extra': extra_wasm}
class H(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
    def do_GET(self):
        p = self.path.split('?')[0]
        if p in wasms and wasms[p].exists():
            data = wasms[p].read_bytes(); self.send_response(200); self.send_header('Content-Type', 'application/wasm'); self.send_header('Content-Length', str(len(data))); self.end_headers(); self.wfile.write(data); return
        return super().do_GET()
class Q(http.server.ThreadingHTTPServer):
    def handle_error(self, *a): pass
srv = Q(('127.0.0.1', 0), functools.partial(H, directory=str(root))); threading.Thread(target=srv.serve_forever, daemon=True).start()
base = 'http://127.0.0.1:%d' % srv.server_address[1]
prof = tempfile.mkdtemp(prefix='hmp-svp-'); o = Options(); o.add_argument('-headless'); o.add_argument('-profile'); o.add_argument(prof)
d = webdriver.Firefox(options=o, service=Service(os.environ.get('GECKO', '/home/a/.cache/selenium/geckodriver/linux64/0.37.1/geckodriver'))); d.set_script_timeout(240)
JS = """const cb=arguments[arguments.length-1];const [url,corePath,b64]=arguments;(async()=>{
 const bin=Uint8Array.from(atob(b64),c=>c.charCodeAt(0));const file=new File([bin],'av1.ivf');
 const get=async p=>new Blob([await (await fetch(p)).arrayBuffer()],{type:p.endsWith('.js')?'text/javascript':'application/wasm'});
 const core={js:await get(corePath+'.js'),wasm:await get(corePath+'.wasm')};
 const dir=await (await navigator.storage.getDirectory()).getDirectoryHandle('hmp-test-sv',{create:true});
 const mk=async n=>dir.getFileHandle(n,{create:true});
 const target=await mk('out.mp4'),reverseTargets={video:await mk('v.yuv'),audio:await mk('a.f32')};
 const effects={speed:-1,pitch:0,gain:1,balance:0,chorus:0,reverb:0,noise:0,compressor:false,eq:[],color:{},rotation:0,scaleX:100,scaleY:100,curves:{},curveBase:{}};
 const w=new Worker('hmp-save-as-worker.js');const stages=[];
 const res=await new Promise(res=>{w.onmessage=({data})=>{if(data.needExtraCore){w.postMessage({extraAck:true});(async()=>w.postMessage({extraCore:{js:await get('/ffmpeg/ffmpeg-core-extra.js'),wasm:await get('/__wasm/extra')}}))();stages.push('needExtraCore');return}if(data.error)res({error:data.error,stages});else if(data.data||data.size)res({size:data.size||data.data.byteLength,stages});else if(data.stage)stages.push(data.stage)};w.onerror=e=>res({error:'worker error '+e.message,stages});
   w.postMessage({file,kind:'video',ext:'mp4',core,target,effects,reverseTargets,videoKbps:0})});
 w.terminate();cb(res)})().catch(e=>cb({error:'page: '+e.message}))"""
try:
    d.get(base + '/index_dev.html'); time.sleep(4)
    import base64
    b64 = base64.b64encode(ivf.read_bytes()).decode()
    for name, path in (('main', '/__wasm/main'), ('extra', '/__wasm/extra')):
        if not wasms[path].exists() or not wasms[path].stat().st_size: print('skip core', name); continue
        # the glue .js files sit next to the wasm in ffmpeg/: serve the matching pair under one name
        js = {'main': '/ffmpeg/ffmpeg-core', 'extra': '/ffmpeg/ffmpeg-core-extra'}[name]
        r = d.execute_async_script(JS.replace("corePath+'.js'", "'" + js + ".js'").replace("corePath+'.wasm'", "'" + path + "'"), base, js, b64)
        print(name, 'core ->', r, flush=True)
        check(f'{name} core: no "Invalid source frame rate" for AV1 IVF reverse', 'frame rate' not in str(r.get('error', '')).lower(), r)
        if name == 'extra': check('extra core: the reverse decode stage ran (past the frame-rate check)', any('Converting' in x for x in r.get('stages', [])), r.get('stages'))
        if name == 'main':
            # two-core pipeline: the extra core decodes the AV1 reverse stage, the main core encodes the H.264 MP4
            check('main core: AV1 reverse export finishes through the two-core pipeline', bool(r.get('size')) and 'needExtraCore' in r.get('stages', []), r)
finally:
    d.quit(); srv.shutdown(); shutil.rmtree(prof, ignore_errors=True); shutil.rmtree(tmp, ignore_errors=True)
print('FAILED:', fails) if fails else print('ALL PASSED'); sys.exit(1 if fails else 0)
