#!/usr/bin/env python3.12
"""Headless-Firefox test: Save As of a video offers GIF, WebP and APNG animations for every video extension, and the saved files really animate.
Fixtures are made with the system ffmpeg (synthetic test pattern). The FFmpeg main core .wasm is not in the repository: it comes from `git show 14a5aa0:ffmpeg/ffmpeg-core.wasm`
(or $MAIN_WASM); the test skips politely when it is missing.
Run: taskset -c 0-15 nice -n 10 python3.12 test-save-animation.py      Set MEASURE=1 to also time a 1280x720 clip."""
import base64, functools, http.server, io, os, pathlib, shutil, struct, subprocess, sys, tempfile, threading, time
from selenium import webdriver
from selenium.webdriver.common.by import By
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service
root = pathlib.Path(__file__).resolve().parent; tmp = pathlib.Path(tempfile.mkdtemp(prefix='hmp-anim-'))
fails = []
def check(name, ok, info=''):
    print(('PASS ' if ok else 'FAIL ') + name, str(info)[:300], flush=True)
    if not ok: fails.append(name)
if not shutil.which('ffmpeg'): print('SKIP: ffmpeg not installed'); sys.exit(0)
wasm = pathlib.Path(os.environ.get('MAIN_WASM', tmp / 'main.wasm'))
if not wasm.exists(): wasm.write_bytes(subprocess.run(['git', 'show', '14a5aa0:ffmpeg/ffmpeg-core.wasm'], cwd=root, capture_output=True).stdout)
if not wasm.stat().st_size: print('SKIP: no FFmpeg main core .wasm'); sys.exit(0)

def make(name, size='320x180', secs=4, extra=(), src=None):
    p = tmp / name
    r = subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'lavfi', '-i', (src or f'testsrc2=size={size}:rate=10'), '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=44100',
                        '-t', str(secs), '-pix_fmt', 'yuv420p', *extra, str(p)], capture_output=True, text=True)
    return p if r.returncode == 0 and p.exists() else None
H264 = ['-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac']
CLIPS = {'mp4': H264, 'm4v': H264 + ['-f', 'mp4'], 'mov': H264, 'mkv': H264, 'webm': ['-c:v', 'libvpx', '-c:a', 'libvorbis'], 'avi': ['-c:v', 'mpeg4', '-c:a', 'mp3'],
         'ts': H264 + ['-f', 'mpegts'], 'flv': ['-c:v', 'flv', '-c:a', 'mp3'], 'wmv': ['-c:v', 'wmv2', '-c:a', 'wmav2'], '3gp': H264 + ['-f', '3gp'], 'ogv': ['-c:v', 'libtheora', '-c:a', 'libvorbis']}

class H(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
    def do_GET(self):
        if self.path.split('?')[0] == '/ffmpeg/ffmpeg-core.wasm':
            data = wasm.read_bytes(); self.send_response(200); self.send_header('Content-Type', 'application/wasm'); self.send_header('Content-Length', str(len(data))); self.end_headers(); self.wfile.write(data); return
        return super().do_GET()
class Q(http.server.ThreadingHTTPServer):
    def handle_error(self, *a): pass
srv = Q(('127.0.0.1', 0), functools.partial(H, directory=str(root))); threading.Thread(target=srv.serve_forever, daemon=True).start()
base = 'http://127.0.0.1:%d' % srv.server_address[1]
prof = tempfile.mkdtemp(prefix='hmp-anp-'); o = Options(); o.add_argument('-headless'); o.add_argument('-profile'); o.add_argument(prof)
o.set_preference('media.autoplay.default', 0)
d = webdriver.Firefox(options=o, service=Service(os.environ.get('GECKO', '/home/a/.cache/selenium/geckodriver/linux64/0.37.1/geckodriver'))); d.set_script_timeout(240); d.set_window_size(1280, 800)
js = lambda s, *a: d.execute_script(s, *a)
def wait(fn, t, step=.3):
    end = time.time() + t
    while time.time() < end:
        try:
            if fn(): return True
        except Exception: pass
        time.sleep(step)
    return False
HOOK = "window.__dl=null;HTMLAnchorElement.prototype.click=function(){if(this.download&&/^blob:/.test(this.href))window.__dl={u:this.href,n:this.download}};"
def open_dialog():
    js(HOOK + "document.getElementById('file-save-as').click()")
    wait(lambda: js("return document.getElementById('dlg-save-as').open"), 10); time.sleep(.3)
def info():
    return js("const f=document.getElementById('save-as-format');return {opts:[...f.options].map(o=>o.value+'|'+o.textContent),note:document.getElementById('save-as-status').textContent}")
def close_dialog():
    js("document.getElementById('dlg-save-as').open&&document.getElementById('save-as-cancel').click()"); time.sleep(.3)
def load(p):
    js("window.__dl=null")
    d.find_element(By.ID, 'midi').send_keys(str(p)); time.sleep(1.5)
def get_download():
    data = d.execute_async_script("const cb=arguments[arguments.length-1];fetch(window.__dl.u).then(r=>r.arrayBuffer()).then(ab=>{const u=new Uint8Array(ab);let s='';for(let i=0;i<u.length;i+=8192)s+=String.fromCharCode.apply(null,u.subarray(i,i+8192));cb(btoa(s))})")
    return base64.b64decode(data), js("return window.__dl.n")
def save(fmt, name='anim', effects=False, timeout=240):
    """returns (bytes, filename, seconds); opens the dialog itself"""
    open_dialog()
    js("const f=document.getElementById('save-as-format');f.value=arguments[0];f.onchange&&f.onchange();document.getElementById('save-as-mode').value=arguments[1]?'effects':'original';document.getElementById('save-as-mode').onchange&&document.getElementById('save-as-mode').onchange();document.getElementById('save-as-name').value=arguments[2];", fmt, effects, name)
    t0 = time.time(); js("document.getElementById('save-as-form').requestSubmit()")
    ok = wait(lambda: js("return !!window.__dl"), timeout, .5)
    if not ok: return None, None, time.time() - t0, js("return document.getElementById('save-as-status').textContent")
    secs = time.time() - t0; data, n = get_download(); return data, n, secs, ''

def chunks_png(b):
    i = 8; out = []
    while i < len(b):
        n, t = struct.unpack('>I4s', b[i:i+8]); out.append((t.decode('latin1'), b[i+8:i+8+n])); i += 12 + n
    return out
def apng_info(b):
    cs = chunks_png(b); ac = [c for t, c in cs if t == 'acTL']
    return {'frames': len([1 for t, _ in cs if t == 'fcTL']), 'acTL_frames': struct.unpack('>II', ac[0])[0] if ac else 0, 'plays': struct.unpack('>II', ac[0])[1] if ac else None}
def webp_info(b):
    i = 12; frames = 0; loop = None
    while i + 8 <= len(b):
        t = b[i:i+4]; n = struct.unpack('<I', b[i+4:i+8])[0]
        if t == b'ANMF': frames += 1
        if t == b'ANIM': loop = struct.unpack('<H', b[i+12:i+14])[0]
        i += 8 + n + (n & 1)
    return {'frames': frames, 'loop': loop}
def gif_info(b):
    from PIL import Image
    im = Image.open(io.BytesIO(b)); return {'frames': im.n_frames, 'loop': im.info.get('loop')}
def info_of(fmt, b):
    return {'gif': gif_info, 'webp': webp_info, 'apng': apng_info}[fmt](b)

SHOW = """const [b64,mime]=arguments;const u=Uint8Array.from(atob(b64),c=>c.charCodeAt(0));const url=URL.createObjectURL(new Blob([u],{type:mime}));
const box=document.createElement('div');box.id='anim-probe';box.style.cssText='position:fixed;left:0;top:0;width:100vw;height:100vh;background:#000;z-index:2147483647';
const img=new Image();img.style.cssText='position:absolute;left:10px;top:10px;width:320px';box.append(img);document.body.append(box);img.src=url;
return new Promise(r=>{img.onload=()=>r({w:img.naturalWidth,h:img.naturalHeight});img.onerror=()=>r({error:'img error'})})"""
def plays(b, mime):
    """shows the file as an <img> in Firefox and compares screenshots taken a moment apart: a still picture never changes"""
    from PIL import Image
    r = d.execute_async_script("const cb=arguments[arguments.length-1];(async()=>{" + SHOW.replace('return new Promise', 'return await new Promise') + "})().then(cb)", base64.b64encode(b).decode(), mime)
    shots = []
    for _ in range(6):
        time.sleep(.37); shots.append(Image.open(io.BytesIO(d.get_screenshot_as_png())).convert('RGB').crop((10, 10, 330, 190)).tobytes())
    js("document.getElementById('anim-probe')?.remove()")
    r['distinct'] = len(set(shots)); return r

reopen = []
try:
    d.get(base + '/index_dev.html'); time.sleep(4)
    # 1) format list for every video extension
    node = None
    for ext, extra in CLIPS.items():
        p = make('clip.' + ext, extra=extra)
        if not p: print('skip', ext, '(ffmpeg could not make it)'); continue
        load(p); ok = False; t_end = time.time() + 90
        while time.time() < t_end:
            open_dialog(); inf = info(); close_dialog()
            if any(x.startswith('mp4|') for x in inf['opts']): ok = True; break
            time.sleep(2)
        vals = [x.split('|')[0] for x in inf['opts']]
        check(f'.{ext}: Save As lists GIF, WebP and APNG', ok and all(f in vals for f in ('gif', 'webp', 'apng')), inf['opts'])
        if ext == 'mp4': first = inf
    # 2) labels and notes
    labels = dict(x.split('|') for x in first['opts'])
    check('labels are friendly', labels.get('webp', '').startswith('WebP animation') and labels.get('apng', '').startswith('APNG'), labels)
    load(tmp / 'clip.mp4'); time.sleep(2)
    for fmt, words in (('gif', 'GIF keeps only'), ('webp', 'WebP keeps only'), ('apng', 'APNG keeps only')):
        open_dialog(); js("const f=document.getElementById('save-as-format');f.value=arguments[0];f.onchange()", fmt); time.sleep(.3)
        note = js("return document.getElementById('save-as-status').textContent"); close_dialog()
        check(f'note for {fmt}', words in note and 'no sound' in note and 'repeats forever' in note, note)
    # 3) real saves (the first one may find the FFmpeg core not stored for offline use yet: wait and retry once, as a user would)
    data, n, secs, err = save('webp', 'warmup')
    if data is None: time.sleep(10)
    for fmt, mime, ext in (('gif', 'image/gif', 'gif'), ('webp', 'image/webp', 'webp'), ('apng', 'image/apng', 'apng')):
        data, n, secs, err = save(fmt, 'anim-' + fmt)
        check(f'{fmt}: saved', data is not None and n == f'anim-{fmt}.{ext}', (n, err))
        if data is None: continue
        inf = info_of(fmt, data); print(f'  {fmt}: {len(data)} bytes, {secs:.1f}s, {inf}')
        check(f'{fmt}: more than one frame', inf['frames'] > 1, inf)
        check(f'{fmt}: loops forever', (inf.get('loop') == 0) or (inf.get('plays') == 0), inf)
        pl = plays(data, mime); check(f'{fmt}: plays in Firefox as <img>', pl.get('distinct', 0) > 1 and pl.get('w', 0) > 0, pl)
        (tmp / f'out.{ext}').write_bytes(data); reopen.append(tmp / f'out.{ext}')
        if fmt == 'apng':
            check('apng: also a valid PNG signature', data[:8] == b'\x89PNG\r\n\x1a\n')
    # 4) effects mode (half speed -> longer is not allowed beyond the limit, frames still > 1)
    data, n, secs, err = save('webp', 'fx', effects=True)
    check('webp with effects saved and animated', data is not None and webp_info(data)['frames'] > 1, (n, err))
    # 5) cancel: start a long conversion, press Cancel while it runs
    big = make('long.mp4', size='1280x720', secs=20, extra=H264, src='testsrc2=size=1280x720:rate=10,noise=alls=20:allf=t')
    load(big); time.sleep(3)
    open_dialog(); js("const f=document.getElementById('save-as-format');f.value='webp';f.onchange()")
    js("document.getElementById('save-as-name').value='cancelled';document.getElementById('save-as-form').requestSubmit()")
    wait(lambda: js("return document.getElementById('save-as-submit').disabled"), 5, .05); time.sleep(.8)
    state_before = js("return document.getElementById('save-as-status').textContent")
    js("document.getElementById('save-as-cancel').click()")
    wait(lambda: not js("return document.getElementById('dlg-save-as').open") or not js("return document.getElementById('save-as-submit').disabled"), 60)
    time.sleep(1)
    check('cancel: nothing downloaded, dialog usable again', js("return !window.__dl") and not js("return document.getElementById('save-as-submit').disabled"), (state_before, js("return document.getElementById('save-as-status').textContent")))
    js("document.getElementById('dlg-save-as').open&&document.getElementById('save-as-cancel').click()")
    # 6) the media editor's real export button: one synthetic clip, WebP and APNG (same converter as Save As)
    js("document.getElementById('dlg-save-as').open&&document.getElementById('save-as-cancel').click()")
    d.get(base + '/index_dev.html'); time.sleep(4)
    js(HOOK); js("hmpTools.open('media-editor')"); time.sleep(1.5)
    d.find_element(By.ID, 'ed-files').send_keys(str(tmp / 'clip.mp4')); time.sleep(3)
    for fmt, mime, ext in (('webp', 'image/webp', 'webp'), ('apng', 'image/apng', 'apng')):
        js("window.__dl=null;const f=document.getElementById('ed-format');f.value=arguments[0];f.dispatchEvent(new Event('change',{bubbles:true}))", fmt); time.sleep(.5)
        est = js("return document.getElementById('ed-exp-estimate').textContent")
        check(f'editor {fmt}: estimate mentions the animation limits', 'Animations keep up to' in est, est)
        t0 = time.time(); js("document.getElementById('ed-export').click()")
        ok = wait(lambda: js("return !!window.__dl"), 240, .5)
        check(f'editor {fmt}: export finished', ok, js("return document.getElementById('ed-status')?.textContent||document.body.innerText.slice(-200)"))
        if not ok: continue
        data, n = get_download(); inf = info_of(fmt, data); print(f'  editor {fmt}: {len(data)} bytes, {time.time()-t0:.1f}s, {inf} {n}')
        check(f'editor {fmt}: file name ends .{ext}', n.endswith('.' + ext), n)
        check(f'editor {fmt}: more than one frame and loops', inf['frames'] > 1 and (inf.get('loop') == 0 or inf.get('plays') == 0), inf)
        (tmp / f'editor.{ext}').write_bytes(data); reopen.append(tmp / f'editor.{ext}')
    # 7) every saved file reopens animated in HMP's own viewer (frame controls with more than one frame)
    d.get(base + '/index_dev.html'); time.sleep(4)
    for p in reopen:
        js("document.getElementById('stop')?.click()")
        d.find_element(By.ID, 'midi').send_keys(str(p))
        ok = wait(lambda: js("const s=document.querySelector('input[type=range][aria-label=Frame]');return !!s&&+s.max>0"), 30)
        check(f'viewer: {p.name} reopens animated', ok, js("const s=document.querySelector('input[type=range][aria-label=Frame]');return s?s.max:'no frame slider'"))
        js("document.getElementById('stop')?.click();const l=document.getElementById('playlist');if(l&&l.open)l.close()"); time.sleep(1)
    # 8) measurement on 1280x720
    if os.environ.get('MEASURE'):
        for label, src in (('mandelbrot', 'mandelbrot=size=1280x720:rate=10'), ('noisy', 'testsrc2=size=1280x720:rate=10,noise=alls=20:allf=t')):
            load(make('m.mp4', size='1280x720', secs=30, extra=H264, src=src)); time.sleep(3)
            for fmt, ext in (('gif', 'gif'), ('webp', 'webp'), ('apng', 'apng')):
                data, n, secs, err = save(fmt, 'm-' + fmt, timeout=600)
                print(f'MEASURE {label} 1280x720 30s -> {fmt}: {len(data) if data else None} bytes, {secs:.1f}s {err}')
finally:
    d.quit(); srv.shutdown(); shutil.rmtree(prof, ignore_errors=True); shutil.rmtree(tmp, ignore_errors=True)
print('FAILED:', fails) if fails else print('ALL PASSED'); sys.exit(1 if fails else 0)
