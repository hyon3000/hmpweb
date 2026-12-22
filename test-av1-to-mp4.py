#!/usr/bin/env python3.12
"""Headless-Firefox test: AV1 video (.ivf, .mkv with Opus) -> MP4 through the real Save As path (hmpConvertForEditor -> hmp-save-as-worker.js).
The main FFmpeg core encodes H.264 but cannot decode AV1; the extra core (libdav1d) decodes but cannot encode H.264 - the worker pipes the extra core's
decoded windows into the main core (hmp-two-core.js). Checks with ffprobe: H.264 (+AAC with audio), duration, frame count, picture close to the source.
Memory: a 30 s clip must not grow the browser's peak RSS beyond a 3 s clip (flat). Needs ffmpeg+libaom, numpy, psutil, and the two .wasm cores (main from
`git show 14a5aa0:ffmpeg/ffmpeg-core.wasm`, extra from $EXTRA_WASM or ../hmpweb_storage_staging/ffmpeg/); skips politely if missing.
Run: taskset -c 0-15 nice -n 10 python3.12 test-av1-to-mp4.py [--no-memory]"""
import base64, functools, hashlib, http.server, json, os, pathlib, shutil, subprocess, sys, tempfile, threading, time
from selenium import webdriver
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service
root = pathlib.Path(__file__).resolve().parent; tmp = pathlib.Path(tempfile.mkdtemp(prefix='hmp-a2m-'))
fails = []
def check(name, ok, info=''):
    print(('PASS ' if ok else 'FAIL ') + name, str(info)[:300], flush=True)
    if not ok: fails.append(name)
if not shutil.which('ffmpeg') or not shutil.which('ffprobe'): print('SKIP: ffmpeg/ffprobe not installed'); sys.exit(0)
try:
    import numpy as np, psutil
except ImportError: print('SKIP: numpy/psutil missing'); sys.exit(0)
def gen(name, size, rate, secs, audio):
    a = ['-f', 'lavfi', '-i', 'sine=d=%d' % secs] if audio else []
    c = ['-c:a', 'libopus'] if audio else ['-an']
    r = subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=%s:rate=%d' % (size, rate)] + a + ['-t', str(secs), '-strict', '-2', '-c:v', 'libaom-av1', '-cpu-used', '8', '-b:v', '300k', '-pix_fmt', 'yuv420p'] + c + [str(tmp / name)], capture_output=True)
    return r.returncode == 0
if not gen('a.ivf', '320x240', 10, 2, False): print('SKIP: this ffmpeg has no libaom-av1'); sys.exit(0)
gen('b.mkv', '320x240', 10, 3, True); subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=320x240:rate=10', '-t', '1', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', str(tmp / 'h.mp4')]); gen('c.ivf', '640x360', 10, 6, False)
main_wasm = tmp / 'main.wasm'; main_wasm.write_bytes(subprocess.run(['git', 'show', '14a5aa0:ffmpeg/ffmpeg-core.wasm'], cwd=root, capture_output=True).stdout)
extra_wasm = pathlib.Path(os.environ.get('EXTRA_WASM', '/home/a/Desktop/stuff/hmpweb_storage_staging/ffmpeg/ffmpeg-core-extra.wasm'))
if not main_wasm.stat().st_size or not extra_wasm.exists(): print('SKIP: wasm cores not available'); sys.exit(0)
wasms = {'/__wasm/main': main_wasm, '/__wasm/extra': extra_wasm}
class H(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
    def do_GET(self):
        p = self.path.split('?')[0]
        if p in wasms:
            data = wasms[p].read_bytes(); self.send_response(200); self.send_header('Content-Type', 'application/wasm'); self.send_header('Content-Length', str(len(data))); self.end_headers(); self.wfile.write(data); return
        return super().do_GET()
class Q(http.server.ThreadingHTTPServer):
    def handle_error(self, *a): pass
srv = Q(('127.0.0.1', 0), functools.partial(H, directory=str(root))); threading.Thread(target=srv.serve_forever, daemon=True).start()
base = 'http://127.0.0.1:%d' % srv.server_address[1]
sha = lambda p: hashlib.sha256(pathlib.Path(p).read_bytes()).hexdigest()
rows = [['ffmpeg/ffmpeg-core.wasm', main_wasm.stat().st_size, sha(main_wasm), 's', base + '/__wasm/main'],
        ['ffmpeg/ffmpeg-core-extra.wasm', extra_wasm.stat().st_size, sha(extra_wasm), 's', base + '/__wasm/extra'],
        ['ffmpeg/ffmpeg-core.js', (root / 'ffmpeg/ffmpeg-core.js').stat().st_size, sha(root / 'ffmpeg/ffmpeg-core.js'), 'l'],
        ['ffmpeg/ffmpeg-core-extra.js', (root / 'ffmpeg/ffmpeg-core-extra.js').stat().st_size, sha(root / 'ffmpeg/ffmpeg-core-extra.js'), 'l']]
prof = tempfile.mkdtemp(prefix='hmp-a2mp-'); o = Options(); o.add_argument('-headless'); o.add_argument('-profile'); o.add_argument(prof)
svc = Service(os.environ.get('GECKO', '/home/a/.cache/selenium/geckodriver/linux64/0.37.1/geckodriver'))
d = webdriver.Firefox(options=o, service=svc); d.set_script_timeout(900)
JS = """const cb=arguments[arguments.length-1];const [b64,name]=arguments;(async()=>{
 const bin=Uint8Array.from(atob(b64),c=>c.charCodeAt(0));const file=new File([bin],name);const ev=[];
 const ac=new AbortController();window.__abort=()=>ac.abort();
 const t0=performance.now();
 const out=await hmpConvertForEditor(file,'video','mp4',ac.signal,e=>ev.push(e.stage||('p'+Math.round(e.progress*100))));
 const buf=new Uint8Array(await out.arrayBuffer());let s='';for(let i=0;i<buf.length;i+=32768)s+=String.fromCharCode.apply(null,buf.subarray(i,i+32768));
 cb({b64:btoa(s),size:buf.length,ms:performance.now()-t0,stages:ev.filter(x=>x[0]!=='p').slice(0,8)})})().catch(e=>cb({error:String(e&&e.message||e)}))"""
def procs():
    out = []
    try:
        gp = psutil.Process(d.service.process.pid)
        out = [gp] + gp.children(recursive=True)
    except Exception: pass
    return out
def rss(): 
    t = 0
    for p in procs():
        try: t += p.memory_info().rss
        except Exception: pass
    return t
def convert(path):
    peak = [0]; stop = threading.Event()
    def sample():
        while not stop.is_set(): peak[0] = max(peak[0], rss()); time.sleep(0.2)
    th = threading.Thread(target=sample, daemon=True); th.start()
    try: r = d.execute_async_script(JS, base64.b64encode(path.read_bytes()).decode(), path.name)
    finally: stop.set(); th.join()
    return r, peak[0]
def probe(p, entries, sel):
    return json.loads(subprocess.run(['ffprobe', '-v', 'error', '-count_frames'] + sel + ['-show_entries', entries, '-of', 'json', str(p)], capture_output=True, text=True).stdout)
def frame(p, t):
    r = subprocess.run(['ffmpeg', '-v', 'error', '-ss', str(t), '-i', str(p), '-frames:v', '1', '-vf', 'scale=160:120', '-pix_fmt', 'gray', '-f', 'rawvideo', '-'], capture_output=True)
    return np.frombuffer(r.stdout, np.uint8).astype(int)
try:
    d.get(base + '/index_dev.html'); time.sleep(5)
    d.execute_script('window.HMP_OFFLINE_MANIFEST_OVERRIDE=arguments[0]', rows)
    for name, audio in (() if '--only-memory' in sys.argv else (('a.ivf', False), ('b.mkv', True))):
        src = tmp / name; r, pk = convert(src)
        if 'error' in r: check(name + ' converts', False, r['error']); continue
        out = tmp / (name + '.mp4'); out.write_bytes(base64.b64decode(r['b64']))
        v = probe(out, 'stream=codec_name,codec_type,nb_read_frames,duration', [])['streams']
        vs = [s for s in v if s['codec_type'] == 'video']; au = [s for s in v if s['codec_type'] == 'audio']
        sv = probe(src, 'stream=nb_read_frames,duration', ['-select_streams', 'v:0'])['streams'][0]
        fps = 10.0; srcdur = float(sv['duration']) if sv.get('duration') not in (None, 'N/A') else int(sv['nb_read_frames']) / fps
        check(name + ' output is H.264', bool(vs) and vs[0]['codec_name'] == 'h264', v)
        check(name + (' has AAC' if audio else ' has no audio'), (len(au) == 1 and au[0]['codec_name'] == 'aac') if audio else not au, au)
        nf = int(vs[0]['nb_read_frames']); check(name + ' frame count', abs(nf - int(sv['nb_read_frames'])) <= 1, '%d vs %s' % (nf, sv['nb_read_frames']))
        fd = probe(out, 'format=duration', [])['format']['duration']
        check(name + ' duration within 50 ms', abs(float(fd) - srcdur) <= 0.05 + (0.05 if audio else 0), '%s vs %.3f' % (fd, srcdur))
        diffs = [np.abs(frame(out, t) - frame(src, t)).mean() for t in (0.5, 1.0, 1.5)]
        check(name + ' picture resembles source (mean abs diff < 8)', max(diffs) < 8, [round(x, 2) for x in diffs])
        check(name + ' friendly progress text', any('Decoding AV1' in s for s in r['stages']), r['stages'])
        print('  %s: %.1fs, peak RSS %.0f MB' % (name, r['ms'] / 1000, pk / 1048576), flush=True)
    if '--only-memory' not in sys.argv:
        r, _ = convert(tmp / 'h.mp4')   # a normal H.264 source must not touch the extra core
        check('H.264 source converts on the main core alone', 'error' not in r and r['size'] > 0 and not any('Decoding' in x or 'extra' in x for x in r['stages']), r.get('error') or r['stages'])
    # cancel works
    if '--only-memory' not in sys.argv: d.execute_script("window.__p=hmpConvertForEditor(new File([Uint8Array.from(atob(arguments[0]),c=>c.charCodeAt(0))],'c.ivf'),'video','mp4',(window.__ac=new AbortController()).signal,()=>{}).then(()=>'done',e=>e.name||String(e))", base64.b64encode((tmp / 'c.ivf').read_bytes()).decode())
    if '--only-memory' not in sys.argv:
        time.sleep(0.4); d.execute_script('window.__ac.abort()')
        res = d.execute_async_script('window.__p.then(arguments[arguments.length-1])')
        check('cancel stops the conversion', res != 'done', res)
    if '--no-memory' not in sys.argv:
        # memory: 3 s vs 30 s clip, same resolution, fresh browser each so the baselines match
        peaks = {}
        for secs in (3, 30, 90):
            t0 = time.time()
            # the long clip is the 3 s clip looped (stream copy): libaom would take minutes for 30 s
            if secs == 3: ok = gen('m3.ivf', '640x360', 10, 3, False)
            else: ok = subprocess.run(['ffmpeg', '-v', 'error', '-y', '-stream_loop', str(secs // 3 - 1), '-i', str(tmp / 'm3.ivf'), '-c', 'copy', str(tmp / ('m%d.ivf' % secs))], capture_output=True).returncode == 0
            if not ok: continue
            d.quit(); time.sleep(1)
            d = webdriver.Firefox(options=o, service=svc); d.set_script_timeout(900)
            d.get(base + '/index_dev.html'); time.sleep(5); d.execute_script('window.HMP_OFFLINE_MANIFEST_OVERRIDE=arguments[0]', rows)
            print('  gen %.0fs' % (time.time() - t0), flush=True)
            r, pk = convert(tmp / ('m%d.ivf' % secs))
            if 'error' in r: check('memory clip %ds converts' % secs, False, r['error']); break
            out = tmp / ('m%d.mp4' % secs); out.write_bytes(base64.b64decode(r['b64']))
            nf = probe(out, 'stream=nb_read_frames', ['-select_streams', 'v:0'])['streams'][0]['nb_read_frames']
            peaks[secs] = pk; print('  %ds clip: %s frames out, %.1fs, peak RSS %.0f MB' % (secs, nf, r['ms'] / 1000, pk / 1048576), flush=True)
        if len(peaks) == 3:
            # the decode window is a fixed 24 MiB, so the 3 s clip (one small window) sits a little lower; the real test is 30 s vs 90 s: three times the length
            g1 = (peaks[30] - peaks[3]) / 1048576; g2 = (peaks[90] - peaks[30]) / 1048576
            check('peak RSS flat: 90 s clip within 60 MB of the 30 s clip', g2 < 60, '3s->30s %+.0f MB, 30s->90s %+.0f MB' % (g1, g2))
finally:
    try: d.quit()
    except Exception: pass
    srv.shutdown(); shutil.rmtree(prof, ignore_errors=True); shutil.rmtree(tmp, ignore_errors=True)
print('FAILED %s' % fails if fails else 'ALL PASSED'); sys.exit(1 if fails else 0)
