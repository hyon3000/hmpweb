#!/usr/bin/env python3.12
"""Headless Firefox: animated PNG (APNG) in the picture viewer (visual-viewers/raster-apng.js + apng-core.js).
Every fixture is made here (synthetic). Checks:
  pixels   each dispose x blend combination, frames smaller than the canvas at offsets, a default image outside the animation,
           palette + tRNS, 16-bit, Adam7 (interlaced) frames: our composited frame k equals Firefox's own <img> rendering of the same
           animation stopped on frame k (an APNG with only k+1 frames and num_plays 1; seen as an element screenshot on white and on black,
           because Firefox's canvas drawImage of an animated <img> gives only its first frame), within 2 of 255 per channel
  ui       .png and .apng both play with Play/Pause and the frame slider; Pause stops; the slider seeks; num_plays 1 stops on the last frame
  paths    a single-frame APNG and a plain PNG keep the old bounded PNG path (no frame controls)
  edge     1x1, 500 frames (seek to the end), a cut-off file (shows what it can, friendly note), 12000 x 9000 canvas (plays at reduced size,
           memory stays flat)
Run: taskset -c 0-15 nice -n 10 python3.12 test-apng.py [--shots DIR] [--only pixels,ui,paths,edge]"""
import base64, functools, http.server, json, os, pathlib, shutil, signal, struct, sys, tempfile, threading, time, zlib
from selenium import webdriver
from selenium.webdriver.common.by import By
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service

signal.signal(signal.SIGTERM, lambda *a: sys.exit(143))
args = sys.argv[1:]
def opt(n, d=None): return args[args.index(n) + 1] if n in args else d
here = pathlib.Path(__file__).resolve().parent
shots = pathlib.Path(opt('--shots')).resolve() if opt('--shots') else None
only = set((opt('--only') or '').split(',')) - {''}
want = lambda n: not only or n in only
tmp = pathlib.Path(tempfile.mkdtemp(prefix='hmp-apng-'))
fails = []
def check(name, ok, info=''):
    print(('PASS ' if ok else 'FAIL ') + name, info, flush=True)
    if not ok: fails.append(name)

# ---------------- APNG writer ----------------
def chunk(t, d): return struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d) & 0xffffffff)
ADAM7 = [(0, 0, 8, 8), (4, 0, 8, 8), (0, 4, 4, 8), (2, 0, 4, 4), (0, 2, 2, 4), (1, 0, 2, 2), (0, 1, 1, 2)]
def raw_data(w, h, pix, mode):
    def px(x, y):
        v = pix(x, y)
        if mode == 'pal': return bytes([v])
        if mode == 'rgba16': return b''.join(struct.pack('>H', c * 257) for c in v)
        return bytes(v)
    if mode == 'adam7':
        out = bytearray()
        for x0, y0, dx, dy in ADAM7:
            xs = range(x0, w, dx); ys = range(y0, h, dy)
            if not len(xs) or not len(ys): continue
            for y in ys: out += b'\0' + b''.join(px(x, y) for x in xs)
        return bytes(out)
    return b''.join(b'\0' + b''.join(px(x, y) for x in range(w)) for y in range(h))
def compress(b): return zlib.compress(b, 6)
def ihdr_of(W, H, mode):
    ct, depth, il = {'rgba8': (6, 8, 0), 'rgba16': (6, 16, 0), 'pal': (3, 8, 0), 'adam7': (6, 8, 1)}[mode]
    return chunk(b'IHDR', struct.pack('>IIBBBBB', W, H, depth, ct, 0, 0, il))
def build(W, H, frames, mode='rgba8', default=None, plays=0, pre=b'', cut=None, default_idat=None):
    """frames: dicts x,y,w,h,num,den,dispose,blend,pix (or data = compressed bytes). default: pix of a full-size default image outside the animation."""
    out = bytearray(b'\x89PNG\r\n\x1a\n') + ihdr_of(W, H, mode)
    out += chunk(b'acTL', struct.pack('>II', len(frames), plays))
    if mode == 'pal':
        out += chunk(b'PLTE', b''.join(bytes([i * 16, 255 - i * 16, (i * 53) & 255]) for i in range(16)))
        out += chunk(b'tRNS', bytes([255 - i * 12 for i in range(16)]))
    out += pre
    seq = 0
    def fctl(f):
        nonlocal seq
        c = chunk(b'fcTL', struct.pack('>IIIIIHHBB', seq, f['w'], f['h'], f['x'], f['y'], f.get('num', 120), f.get('den', 1000), f.get('dispose', 0), f.get('blend', 0))); seq += 1; return c
    zdata = lambda f: f['data'] if 'data' in f else compress(raw_data(f['w'], f['h'], f['pix'], mode))
    if default is not None or default_idat is not None:
        out += chunk(b'IDAT', default_idat if default_idat is not None else compress(raw_data(W, H, default, mode)))
        first = 0
    else:
        out += fctl(frames[0]); out += chunk(b'IDAT', zdata(frames[0])); first = 1
    for f in frames[first:]:
        out += fctl(f); z = zdata(f)
        for i in range(0, len(z), 4096) if len(z) > 4096 else [0]:
            out += chunk(b'fdAT', struct.pack('>I', seq) + z[i:i + 4096]); seq += 1
    out += chunk(b'IEND', b'')
    return bytes(out) if cut is None else bytes(out[:cut])

# ---------------- fixtures ----------------
def grad(x, y, base=(200, 40, 40)):  # translucent ramp: alpha grows with x, colour with y
    return (base[0], (base[1] + y * 9) & 255, (base[2] + x * 5) & 255, min(255, (x * 255) // 15))
def solid(c): return lambda x, y: c
def fr(x, y, w, h, pix, dispose=0, blend=0, **k): return dict(x=x, y=y, w=w, h=h, pix=pix, dispose=dispose, blend=blend, **k)
def combo(disp, bl):
    W, H = 40, 30
    return W, H, [fr(0, 0, W, H, lambda x, y: (30 + x * 5, 200 - y * 4, 90, 255)),
                  fr(5, 4, 16, 12, grad, disp, bl), fr(12, 9, 16, 12, lambda x, y: grad(x, y, (20, 60, 230)), (disp + 1) % 3, 1 - bl),
                  fr(0, 20, 20, 8, lambda x, y: (250, 220 - x * 3, y * 20, 200), disp, bl), fr(30, 0, 10, 30, grad, 0, 1)]
def pix_fixtures():
    F = {}
    for d in range(3):
        for b in range(2):
            W, H, fs = combo(d, b); F[f'dispose{d}-blend{b}'] = (W, H, fs, 'rgba8', None)
    W, H = 40, 30
    F['default-outside'] = (W, H, [fr(3, 3, 12, 10, grad, 0, 1), fr(20, 10, 15, 15, grad, 1, 1), fr(8, 8, 20, 12, lambda x, y: (10, 230, 10, 140), 0, 1)], 'rgba8', solid((120, 120, 120, 255)))
    F['pal-trns'] = (W, H, [fr(0, 0, W, H, lambda x, y: (x // 3 + y // 5) % 16), fr(6, 6, 18, 14, lambda x, y: (x + y) % 16, 0, 1), fr(15, 2, 20, 20, lambda x, y: (x * 3 + y) % 16, 1, 1)], 'pal', None)
    F['rgba16'] = (W, H, [fr(0, 0, W, H, lambda x, y: ((x * 6) & 255, (y * 8) & 255, 128, 255)), fr(4, 4, 20, 14, grad, 0, 1), fr(14, 10, 20, 14, lambda x, y: ((255 - x * 8) & 255, (y * 8) & 255, 40, 90), 1, 1)], 'rgba16', None)
    F['adam7'] = (W, H, [fr(0, 0, W, H, lambda x, y: ((x * 6) & 255, (y * 8) & 255, 128, 255)), fr(7, 5, 19, 13, grad, 0, 1), fr(11, 9, 21, 17, lambda x, y: ((255 - x * 8) & 255, (y * 8) & 255, 40, 255), 1, 0)], 'adam7', None)
    F['one-by-one'] = (1, 1, [fr(0, 0, 1, 1, solid((255, 0, 0, 255))), fr(0, 0, 1, 1, solid((0, 255, 0, 255))), fr(0, 0, 1, 1, solid((0, 0, 255, 128)), 0, 1)], 'rgba8', None)
    return F
COLORS = [(230, 30, 30, 255), (30, 200, 40, 255), (30, 60, 230, 255), (240, 200, 20, 255), (200, 30, 200, 255), (20, 200, 200, 255)]
def ui_apng(plays=0, n=6, W=160, H=100, num=150):
    return build(W, H, [fr(0, 0, W, H, solid(COLORS[i % 6]), num=num, den=1000) for i in range(n)], plays=plays)
def make_big(path, W=12000, H=9000, n=5):
    """12000 x 9000 canvas, 2-bit palette. The default image (all index 0) is outside the animation; frames are 400 x 400 blocks."""
    rows = (W * 2 + 7) // 8; z = zlib.compressobj(6); parts = []
    row = b'\0' + bytes(rows)
    for i in range(0, H, 500): parts.append(z.compress(row * min(500, H - i)))
    parts.append(z.flush()); default = b''.join(parts)
    pal = chunk(b'PLTE', bytes([0, 0, 0, 255, 0, 0, 0, 255, 0, 0, 0, 255])) + chunk(b'tRNS', bytes([0, 255, 255, 255]))
    out = bytearray(b'\x89PNG\r\n\x1a\n') + chunk(b'IHDR', struct.pack('>IIBBBBB', W, H, 2, 3, 0, 0, 0)) + chunk(b'acTL', struct.pack('>II', n, 0)) + pal
    out += chunk(b'IDAT', default); seq = 0
    for i in range(n):
        bw = bh = 400; row = bytes([0]) + bytes([[0x55, 0xaa, 0xff][i % 3]]) * ((bw * 2 + 7) // 8)
        # bit pattern: 0x55 = index 1 (red), 0xaa = index 2 (green), 0xff = index 3 (blue)
        out += chunk(b'fcTL', struct.pack('>IIIIIHHBB', seq, bw, bh, 700 * i + 1000, 4000, 100, 1000, 1, 0)); seq += 1
        z = zlib.compress(row * bh)
        out += chunk(b'fdAT', struct.pack('>I', seq) + z); seq += 1
    out += chunk(b'IEND', b''); pathlib.Path(path).write_bytes(out)

class Q(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a, **k): pass
    def handle(self):
        try: super().handle()
        except (BrokenPipeError, ConnectionResetError): pass
srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Q, directory=str(here))); threading.Thread(target=srv.serve_forever, daemon=True).start()
url = f'http://127.0.0.1:{srv.server_address[1]}/index_dev.html'

d = None; prof = None; js = None
def wait(cond, t=15, step=.2):
    end = time.time() + t
    while time.time() < end:
        try:
            v = cond()
            if v: return v
        except Exception: pass
        time.sleep(step)
    return None
def start_browser(w=1280, h=800):
    global d, prof, js
    prof = tempfile.mkdtemp(prefix='ffp-apng-')
    o = Options(); o.add_argument('-headless'); o.binary_location = '/usr/bin/firefox'; o.add_argument('-profile'); o.add_argument(prof); o.add_argument(f'--width={w}'); o.add_argument(f'--height={h}')
    d = webdriver.Firefox(options=o, service=Service(os.environ.get('GECKO', '/home/a/.cache/selenium/geckodriver/linux64/0.37.1/geckodriver'))); js = d.execute_script
    d.set_script_timeout(180); d.get(url); wait(lambda: js("return document.getElementById('midi')"), 30); time.sleep(1.5)
def stop_browser():
    global d
    try: d.quit()
    except Exception: pass
    shutil.rmtree(prof, ignore_errors=True); d = None
def rss():
    try:
        import psutil
        r = psutil.Process(d.service.process.pid); return sum(p.memory_info().rss for p in [r] + r.children(recursive=True)) // 1048576
    except Exception: return 0
def shot(n):
    js("const p=document.getElementById('playlist');if(p&&p.open)p.close()"); time.sleep(.3)
    if shots: shots.mkdir(parents=True, exist_ok=True); d.save_screenshot(str(shots / (n + '.png')))
def open_file(p): d.find_element(By.ID, 'midi').send_keys(str(p))
def close_doc():
    js("document.getElementById('stop')?.click();const p=document.getElementById('playlist');if(p&&p.open)p.close()"); time.sleep(1)
CANVAS = "canvas[data-hmp-raster-frame]"
def centre(): return js("const c=document.querySelector(arguments[0]);if(!c||!c.width)return null;const x=c.getContext('2d').getImageData(c.width>>1,c.height>>1,1,1).data;return [x[0],x[1],x[2],x[3]]", CANVAS)
def near(a, b, t=12): return bool(a) and all(abs(a[i] - b[i]) <= t for i in range(3))
def slider_val(): return js("const s=document.querySelector('input[type=range][aria-label=Frame]');return s?+s.value:-1")
def slider_max(): return js("const s=document.querySelector('input[type=range][aria-label=Frame]');return s?+s.max:-1")
def set_slider(v): js("const s=document.querySelector('input[type=range][aria-label=Frame]');s.value=arguments[0];s.dispatchEvent(new Event('input',{bubbles:true}));s.dispatchEvent(new Event('change',{bubbles:true}))", v)
def click_btn(txt): return js("for(const b of document.querySelectorAll('[aria-label=\"Animation controls\"] button'))if(b.textContent===arguments[0]){b.click();return true}return false", txt)
def btn_text(): return js("const b=document.querySelector('[aria-label=\"Animation controls\"] button');return b?b.textContent:null")
def count_text(): return js("const b=document.querySelector('[aria-label=\"Animation controls\"] span');return b?b.textContent:null")
def label_text(): return js("const c=document.querySelector(arguments[0]);const l=c&&[...c.parentElement.children].find(e=>e.tagName==='DIV'&&e.style.top==='6px');return l?l.textContent:''", CANVAS)

LOAD = """const done=arguments[arguments.length-1];window.__load=async()=>{for(const s of ['visual-viewers/raster-gif.js','visual-viewers/apng-core.js?v=0','visual-viewers/raster-apng.js?v=0']){const n=s.split('?')[0];if(document.querySelector('script[data-t="'+n+'"]'))continue;await new Promise((r,j)=>{const e=document.createElement('script');e.dataset.t=n;e.src=s;e.onload=r;e.onerror=j;document.head.append(e)})}};
window.__b64=s=>{const b=atob(s),u=new Uint8Array(b.length);for(let i=0;i<b.length;i++)u[i]=b.charCodeAt(i);return u};
window.__ours=async(b64,ks,W,H)=>{await __load();const f=new File([__b64(b64)],'a.png',{type:'image/png'});const a=await HMPApng.open(f);const out=[];
 for(const k of ks){await a.seekTo(k);const px=await a.render({x:0,y:0,w:W,h:H,cols:W,rows:H});out.push(Array.from(px))}await a.close();return out};
done(1)"""
def over(ours, bg):
    out = []
    for i in range(len(ours) // 4):
        a = ours[i * 4 + 3] / 255; out += [ours[i * 4 + c] * a + bg * (1 - a) for c in range(3)]
    return out
def screenshot_ref(b64, W, H, wait_ms, bg):
    """Firefox's own rendering of the animation (it stops on the last frame, num_plays 1), seen as pixels on a flat background. (A canvas drawImage of an animated <img> only gives its first frame in Firefox.)"""
    import io
    from PIL import Image
    js("const url=URL.createObjectURL(new Blob([__b64(arguments[0])],{type:'image/png'}));const im=new Image();im.id='apngref';im.style.cssText='position:fixed;left:0;top:0;z-index:99999;image-rendering:pixelated;background:'+arguments[3]+';width:'+arguments[1]+'px;height:'+arguments[2]+'px';im.src=url;document.body.append(im)", b64, W, H, 'rgb(%d,%d,%d)' % (bg, bg, bg))
    time.sleep(wait_ms / 1000)
    im = Image.open(io.BytesIO(d.find_element(By.ID, 'apngref').screenshot_as_png)).convert('RGB')
    js("document.getElementById('apngref').remove()")
    return [c for p in im.getdata() for c in p], im.size
def compare(ours, ref, bg):
    return round(max(abs(a - b) for a, b in zip(over(ours, bg), ref)), 2)

def case_pixels():
    start_browser(); d.execute_async_script(LOAD)
    for name, (W, H, frames, mode, default) in pix_fixtures().items():
        full = base64.b64encode(build(W, H, frames, mode, default)).decode()
        ks = list(range(len(frames))); ours = d.execute_async_script("const done=arguments[arguments.length-1];__ours(arguments[0],arguments[1],arguments[2],arguments[3]).then(done,e=>done({err:String(e)}))", full, ks, W, H)
        if isinstance(ours, dict): check(f'pixels {name}', False, ours['err']); continue
        worst = 0; bad = []
        for k in ks:
            pre = base64.b64encode(build(W, H, frames[:k + 1], mode, default, plays=1)).decode()
            for bg in (255, 0):
                ref, size = screenshot_ref(pre, W, H, 150 * k + 800, bg)
                if size != (W, H): bad.append(f'frame {k}: screenshot size {size}'); break
                m = compare(ours[k], ref, bg); worst = max(worst, m)
                if m > 2: bad.append(f'frame {k} on {"white" if bg else "black"}: {m}')
        check(f'pixels {name} ({len(frames)} frames, {mode})', not bad, f'worst difference {worst} of 255 {bad}')
    stop_browser()

def case_ui():
    p_png = tmp / 'play.png'; p_apng = tmp / 'play.apng'; p_once = tmp / 'once.png'
    p_png.write_bytes(ui_apng()); p_apng.write_bytes(ui_apng()); p_once.write_bytes(ui_apng(plays=1, n=4, num=120))
    for sz in ((1280, 800), (390, 844)):
        start_browser(*sz)
        for p in (p_png, p_apng):
            open_file(p); ok = wait(lambda: js("return !!document.querySelector('input[type=range][aria-label=Frame]')"), 20)
            check(f'ui {p.name} {sz[0]}: frame controls appear', bool(ok))
            if not ok: close_doc(); continue
            seen = []
            for _ in range(24):
                v = centre()
                if v and (not seen or not near(seen[-1], v, 30)): seen.append(v)
                time.sleep(.12)
            check(f'ui {p.name} {sz[0]}: it plays (colours change)', len(seen) >= 3, str(seen[:4]))
            if sz[0] == 1280 and p is p_apng: shot('apng-playing-1280x800')
            if sz[0] == 390 and p is p_png: shot('apng-playing-390')
            check(f'ui {p.name} {sz[0]}: button reads Pause while playing', btn_text() == 'Pause', str(btn_text()))
            click_btn('Pause'); time.sleep(.5); a = slider_val(); time.sleep(.8); b = slider_val()
            check(f'ui {p.name} {sz[0]}: Pause stops', a == b and btn_text() == 'Play', f'{a} {b} {btn_text()}')
            for k in (3, 1, 5, 0):
                set_slider(k); time.sleep(.8); v = centre()
                check(f'ui {p.name} {sz[0]}: slider seeks to frame {k}', near(v, COLORS[k % 6]) and slider_val() == k, f'{v} want {COLORS[k % 6]}')
            click_btn('Play'); time.sleep(.8); check(f'ui {p.name} {sz[0]}: Play resumes', btn_text() == 'Pause', str(btn_text()))
            close_doc()
        if sz[0] == 1280:
            open_file(p_once); wait(lambda: slider_max() == 3, 20); time.sleep(2.2)
            check('ui num_plays=1 stops on the last frame', slider_val() == 3 and near(centre(), COLORS[3]) and btn_text() == 'Play', f'{slider_val()} {centre()} {btn_text()}')
            close_doc()
        stop_browser()

def case_paths():
    start_browser(); d.execute_async_script(LOAD); W, H = 64, 48
    single = tmp / 'single.png'; single.write_bytes(build(W, H, [fr(0, 0, W, H, solid((10, 200, 90, 255)))]))
    plain = tmp / 'plain.png'
    def raw(): return compress(raw_data(W, H, solid((200, 90, 10, 255)), 'rgba8'))
    plain.write_bytes(b'\x89PNG\r\n\x1a\n' + ihdr_of(W, H, 'rgba8') + chunk(b'IDAT', raw()) + chunk(b'IEND', b''))
    for p, col in ((single, (10, 200, 90)), (plain, (200, 90, 10))):
        open_file(p); ok = wait(lambda: js("const c=document.querySelector(arguments[0]);return !!(c&&c.width)", CANVAS), 20); time.sleep(1.2)
        v = centre()
        check(f'paths {p.name}: shows the picture on the old path (no frame controls)', bool(ok) and near(v, col, 3) and slider_max() == -1, f'{v} slider {slider_max()}')
        check(f'paths {p.name}: bounded PNG reader was used', js("return !!globalThis.HMPPngBmp"))
        close_doc()
    # other readers of PNG files (picture insert, converters, viewport reader) must cope with a real animated file: first frame only
    W, H, fs, mode, default = pix_fixtures()['default-outside']; b64 = base64.b64encode(build(W, H, fs, mode, default)).decode()
    r = d.execute_async_script("""const done=arguments[arguments.length-1];(async()=>{try{const f=new File([__b64(arguments[0])],'a.png',{type:'image/png'});const R={};
      const bm=await createImageBitmap(f);R.bitmap=bm.width+'x'+bm.height;
      if(globalThis.HMPViewportRaster){const v=await HMPViewportRaster.open(f);await v.validate();R.viewport=v.validated;await v.close()}
      done(R)}catch(e){done({err:String(e&&e.message||e)})}})()""", b64)
    check('paths: other PNG readers take an animated file (first frame)', r.get('bitmap') == '%dx%d' % (W, H) and not r.get('err') and r.get('viewport') in (True, None), str(r))
    stop_browser()

def case_edge():
    # 500 frames
    W = H = 8; n = 500; col = lambda i: ((i * 7) % 256, (i * 13) % 256, (i * 29) % 256, 255)
    p = tmp / 'long.png'; p.write_bytes(build(W, H, [fr(0, 0, W, H, solid(col(i)), num=1, den=1000) for i in range(n)]))
    start_browser(); open_file(p); ok = wait(lambda: slider_max() > 0, 20)
    click_btn('Pause'); time.sleep(.5)
    check('edge 500 frames: indexed', wait(lambda: slider_max() == 499, 20) is not None, str(slider_max()))
    for k in (499, 250, 0, 123):
        set_slider(k); time.sleep(1.5); check(f'edge 500 frames: seek to {k}', near(centre(), col(k), 2), f'{centre()} want {col(k)}')
    close_doc()
    # 1x1 through the app
    p1 = tmp / 'tiny.png'; p1.write_bytes(build(1, 1, [fr(0, 0, 1, 1, solid(c)) for c in ((255, 0, 0, 255), (0, 255, 0, 255), (0, 0, 255, 255))]))
    open_file(p1); wait(lambda: slider_max() == 2, 20); click_btn('Pause'); time.sleep(.4); set_slider(1); time.sleep(.8)
    check('edge 1x1 animation plays and seeks', near(centre(), (0, 255, 0)), str(centre())); close_doc()
    # cut off
    W, H = 120, 90; rnd = lambda i: (lambda x, y: ((x * 31 + y * 17 + i * 53 + (x * y) % 97) & 255, (x * 7 + y * 41 + i * 11 + (x ^ y)) & 255, (x * 3 + y * 5 + i * 70) & 255, 255))
    fs = [fr(0, 0, W, H, rnd(i), num=300, den=1000) for i in range(4)]
    whole = build(W, H, fs)
    cutfile = tmp / 'cut.png'; cutfile.write_bytes(whole[:len(whole) * 6 // 10])
    open_file(cutfile); ok = wait(lambda: js("return !!document.querySelector('input[type=range][aria-label=Frame]')"), 20)
    time.sleep(1.5); lab = label_text(); mx = slider_max()
    check('edge cut-off file: plays what is complete', bool(ok) and 0 < mx + 1 < 4, f'frames {mx + 1}')
    check('edge cut-off file: friendly note, no raw error', 'cut off' in lab and 'Error' not in lab and 'undefined' not in lab, lab)
    shot('apng-cut-off'); close_doc(); stop_browser()
    # a cut-off file whose first frame is cut: falls back to the first-frame path, never a raw error
    start_browser(); c1 = tmp / 'cut-first.png'; c1.write_bytes(whole[:200]); open_file(c1); time.sleep(3)
    txt = js("return document.body.innerText.slice(0,4000)"); check('edge broken first frame: opens without a raw exception text', 'TypeError' not in txt and 'Uncaught' not in txt, txt[:80].replace(chr(10), ' '))
    close_doc(); stop_browser()
    # huge canvas
    big = tmp / 'big.png'; make_big(big)
    start_browser(); base = rss(); peak = [base]; run = [True]
    def watch():
        while run[0]: peak[0] = max(peak[0], rss()); time.sleep(.2)
    th = threading.Thread(target=watch, daemon=True); th.start()
    open_file(big); ok = wait(lambda: slider_max() == 4, 60)
    check('edge 12000x9000: plays at reduced size with controls', bool(ok), label_text())
    check('edge 12000x9000: reduced-size note', 'reduced size' in label_text(), label_text())
    click_btn('Pause'); time.sleep(.5)
    want = {0: (255, 0, 0), 1: (0, 255, 0), 2: (0, 0, 255), 3: (255, 0, 0), 4: (0, 255, 0)}
    for k in (4, 2, 0):
        set_slider(k); time.sleep(2.5)
        hist = js("""const c=document.querySelector(arguments[0]);const x=c.getContext('2d').getImageData(0,0,c.width,c.height).data;let r=0,g=0,b=0;for(let i=0;i<x.length;i+=4){if(x[i+3]<200)continue;if(x[i]>200)r++;else if(x[i+1]>200)g++;else if(x[i+2]>200)b++}return [r,g,b]""", CANVAS)
        idx = [i for i, c in enumerate(want[k]) if c][0]
        check(f'edge 12000x9000: frame {k} shows its block colour only', hist[idx] > 50 and sum(hist) - hist[idx] < 5, str(hist))
    shot('apng-huge-reduced')
    run[0] = False; th.join(); delta = peak[0] - base
    check('edge 12000x9000: memory stays flat (peak - idle < 900 MB)', delta < 900, f'{delta} MB')
    close_doc(); stop_browser()

try:
    for name, fn in (('pixels', case_pixels), ('ui', case_ui), ('paths', case_paths), ('edge', case_edge)):
        if want(name): print('-- ' + name, flush=True); fn()
finally:
    try:
        if d: d.quit()
    except Exception: pass
    shutil.rmtree(tmp, ignore_errors=True)
print('\n%d failed: %s' % (len(fails), fails) if fails else '\nall passed'); sys.exit(1 if fails else 0)
