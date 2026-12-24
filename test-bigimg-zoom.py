#!/usr/bin/env python3.12
"""Headless Firefox: a huge picture keeps the detail it has already shown when the view is zoomed or moved, and normal
pictures look exactly as before (bounded picture viewer, visual-viewers/image-viewer-dev2.js).
The pictures are made here with a known fine pattern (green: checkerboards of 64 px and 8 px; red and blue: colour ramps),
so every frame is scored against the ideal picture: "match" = correlation of the shown green channel with the pattern
averaged over each screen pixel (1 = perfect, a blurry thumbnail scores about 0).
  jpg-16k    JPEG 16000 x 12000 (bounded JPEG decoder)          | huge cases: zoom 3% while the first frame is still
  png-16k    PNG 16000 x 12000 (bounded PNG reader, disk store) | being drawn, then on the full frame zoom 3% twice,
  tif-tiled  tiled TIFF 2048 x 1536 (power-of-two tile levels)  | zoom in 1.25x and hold still, zoom in 4x, go to 100%,
                                                                 | zoom out to half the fit, drag
  bmp-24m    BMP 6000 x 4000, 24-bit bottom-up (read by range; first size only)
  webp-8k    still lossless WebP 8000 x 6000 (bounded WebP decoder; only with --only webp-8k; a lossy one this size
             with this much fine detail cannot be encoded: libwebp's first partition overflows)
  exact      normal pictures (PNG x3, BMP, stripped TIFF, PSD; tiled TIFF with --compare-root only): at fit and at 100%
             the screen equals the view strips the viewer has always drawn, 0 different pixels. --compare-root OLD also
             compares the same views pixel by pixel with another copy of the app (for example the previous version).
Checks (besides no page or console errors): every frame after a small zoom keeps the detail shown before over the parts that were sharp (at least half of what
the frame had over a thumbnail of itself), nothing there is blank and no new decoding starts (tile level kept); big zooms
get sharper tiles; a 1.25x zoom-in keeps its tiles while it moves and, once the view is still, sharpens to the match a
finished view has, no frame worse than the one before; huge PNG/BMP at fit show the fine checkerboard as an even
mid-tone (screen pixels average the source pixels, no moire: residual against the ideal picture "rms" <= 8 levels);
zooming out and dragging never show blank picture area; RSS of the browser process tree (peak - idle,
measured in a fresh browser without the per-frame scoring) stays within a budget. HMP_BZ_DEBUG=1 prints the frames of the
zoom while drawing.
Run: taskset -c 0-15 nice -n 10 python3.12 test-bigimg-zoom.py [--root DIR] [--compare-root DIR] [--only NAME[,NAME]]
     [--sizes 1280x800,390x844] [--huge 16000x12000] [--shots DIR] [--json FILE]
Sizes are the viewport the app gets: it runs in a frame of exactly that size (a headless window cannot be 390 px wide).
Fixtures and browser profiles live in a temp folder (HMP_TMP picks it) and are deleted at the end."""
import base64, functools, http.server, json, math, os, pathlib, shutil, signal, struct, sys, tempfile, threading, time, urllib.parse, zlib
from selenium import webdriver
from selenium.webdriver.common.action_chains import ActionChains
from selenium.webdriver.common.by import By
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service

signal.signal(signal.SIGTERM, lambda *a: sys.exit(143))   # a `timeout` or kill ends the run through the finally block: the browser quits, temp files go
args = sys.argv[1:]
def opt(n, dflt=None): return args[args.index(n) + 1] if n in args else dflt
here = pathlib.Path(__file__).resolve().parent
root = pathlib.Path(opt('--root', str(here))).resolve()
old_root = pathlib.Path(opt('--compare-root')).resolve() if opt('--compare-root') else None
only = set((opt('--only') or '').split(',')) - {''}
sizes = [tuple(int(v) for v in s.split('x')) for s in (opt('--sizes') or '1280x800,390x844').split(',')]
HW, HH = (int(v) for v in (opt('--huge') or '16000x12000').split('x'))
shots = pathlib.Path(opt('--shots')).resolve() if opt('--shots') else None
jsonOut = opt('--json')
tmp = pathlib.Path(tempfile.mkdtemp(prefix='hmp-bigimg-', dir=os.environ.get('HMP_TMP') or None))
fails = []; rows = {}
def check(name, ok, info=''):
    print(('PASS ' if ok else 'FAIL ') + name, info, flush=True)
    if not ok: fails.append(name)
want = lambda n: not only or n in only
if shots: shots.mkdir(parents=True, exist_ok=True)

# ---------------- fixtures ----------------
def pattern(W, H):
    """row(y) -> RGB bytes of row y. G = 40 + 105*c64 + 70*c8, c = XOR of square waves in x and y (cells 64 / 8 px,
    shifted by 4 px); R = x ramp, B = y ramp."""
    R = bytes(x * 255 // max(1, W - 1) for x in range(W)); var = {}
    for k64 in (0, 1):
        for k8 in (0, 1):
            g = bytes(40 + 105 * ((((x + 4) >> 6) & 1) ^ k64) + 70 * ((((x + 4) >> 3) & 1) ^ k8) for x in range(W))
            r = bytearray(W * 3); r[0::3] = R; r[1::3] = g; var[k64, k8] = bytes(r)
    def row(y):
        r = bytearray(var[((y + 4) >> 6) & 1, ((y + 4) >> 3) & 1]); r[2::3] = bytes([y * 255 // max(1, H - 1)]) * W; return r
    return row
def write_png(path, W, H):
    def chunk(t, b): return struct.pack('>I', len(b)) + t + b + struct.pack('>I', zlib.crc32(t + b) & 0xffffffff)
    row, z, buf = pattern(W, H), zlib.compressobj(6), []
    with open(path, 'wb') as f:
        f.write(b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', W, H, 8, 2, 0, 0, 0)))
        for y in range(H):
            buf.append(z.compress(b'\0' + row(y)))
            if sum(map(len, buf)) > 8 << 20: f.write(chunk(b'IDAT', b''.join(buf))); buf = []
        buf.append(z.flush()); f.write(chunk(b'IDAT', b''.join(buf))); f.write(chunk(b'IEND', b''))
def pil_image(W, H):
    from PIL import Image
    row, im = pattern(W, H), Image.new('RGB', (W, H))
    for y0 in range(0, H, 512):
        y1 = min(H, y0 + 512); im.paste(Image.frombytes('RGB', (W, y1 - y0), b''.join(row(y) for y in range(y0, y1))), (0, y0))
    return im
def write_pil(path, W, H, fmt, **kw):
    im = pil_image(W, H); im.save(path, fmt, **kw); im.close()
def write_psd(path, W, H):  # flat 8-bit RGB, raw composite
    row, planes = pattern(W, H), [bytearray(), bytearray(), bytearray()]
    for y in range(H):
        r = row(y)
        for c in range(3): planes[c] += r[c::3]
    with open(path, 'wb') as f:
        f.write(b'8BPS' + struct.pack('>H6xHIIHH', 1, 3, H, W, 8, 3) + struct.pack('>III', 0, 0, 0) + struct.pack('>H', 0))
        for p in planes: f.write(p)
def write_tiled_tiff(path, W, H, T=256):  # uncompressed, chunky RGB, 256 x 256 tiles
    row = pattern(W, H); ta, td = -(-W // T), -(-H // T); n = ta * td
    def pad(f):
        if f.tell() & 1: f.write(b'\0')
    with open(path, 'wb') as f:
        f.write(b'II*\0\0\0\0\0'); offs = []
        for j in range(td):
            band = [row(y) if y < H else bytes(W * 3) for y in range(j * T, j * T + T)]
            for i in range(ta):
                pad(f); offs.append(f.tell()); x0, x1 = i * T * 3, min(W, (i + 1) * T) * 3
                for r in band: f.write(r[x0:x1] + bytes(T * 3 - (x1 - x0)))
        pad(f); bits = f.tell(); f.write(struct.pack('<3H', 8, 8, 8))
        pad(f); oo = f.tell(); f.write(struct.pack(f'<{n}I', *offs))
        co = f.tell(); f.write(struct.pack(f'<{n}I', *([T * T * 3] * n)))
        pad(f); ifd = f.tell()
        ent = [(256, 4, 1, W), (257, 4, 1, H), (258, 3, 3, bits), (259, 3, 1, 1), (262, 3, 1, 2), (277, 3, 1, 3),
               (284, 3, 1, 1), (322, 3, 1, T), (323, 3, 1, T), (324, 4, n, oo), (325, 4, n, co)]
        f.write(struct.pack('<H', len(ent)))
        for tag, typ, cnt, val in ent:
            f.write(struct.pack('<HHIHH', tag, typ, cnt, val, 0) if typ == 3 and cnt == 1 else struct.pack('<HHII', tag, typ, cnt, val))
        f.write(struct.pack('<I', 0)); f.seek(4); f.write(struct.pack('<I', ifd))

# ---------------- in-page helpers ----------------
HELP = r"""(() => {
 const sqInt = (t, P) => { const q = (t + 4) / P, n = Math.floor(q); return P * (Math.floor(n / 2) + ((n & 1) ? q - n : 0)); };
 const mean = (u, v, P) => (sqInt(v, P) - sqInt(u, P)) / (v - u);
 const raf = () => new Promise(r => requestAnimationFrame(r));
 const B = window.__bz = {
  W: 0, H: 0,
  cv() { return document.querySelector('#hmp-visual-stage canvas'); },
  // the viewer's view; for an app without that hook (--root of an older copy) a copy kept with the viewer's formulas
  view() {
    const c = B.cv(); if (!c || !c.width) return null;
    if (typeof c.hmpRasterView === 'function') return c.hmpRasterView();
    if (!B.kept || B.kept.cw !== c.width || B.kept.ch !== c.height) { const s = Math.min(c.width / B.W, c.height / B.H); B.kept = { cw: c.width, ch: c.height, scale: s, x: (B.W - c.width / s) / 2, y: (B.H - c.height / s) / 2 }; }
    return { scale: B.kept.scale, x: B.kept.x, y: B.kept.y, complete: c.dataset.hmpRasterFrame === 'final', level: null, policy: '' };
  },
  tilesShown() { const c = B.cv(); return !!c && (c.hmpRasterTileStats ? c.hmpRasterTileStats().tiles > 0 : c.dataset.hmpRasterPreview === 'partial-original' || c.dataset.hmpRasterPreview === 'cached-original'); },
  // pooled match and blank share over the screen pixels whose footprint lies inside the source rects (null = picture)
  score(img, v, rects, step) {
    const cw = img.width, ch = img.height, d = img.data, s = v.scale;
    let n = 0, blank = 0, se = 0, sg = 0, see = 0, sgg = 0, seg = 0, sr = 0;
    for (const r of rects || [{ x: 0, y: 0, x2: B.W, y2: B.H }]) {
      const i0 = Math.max(0, Math.ceil((Math.max(0, r.x) - v.x) * s - 1e-6)), i1 = Math.min(cw, Math.floor((Math.min(B.W, r.x2) - v.x) * s + 1e-6));
      const j0 = Math.max(0, Math.ceil((Math.max(0, r.y) - v.y) * s - 1e-6)), j1 = Math.min(ch, Math.floor((Math.min(B.H, r.y2) - v.y) * s + 1e-6));
      if (i1 <= i0 || j1 <= j0) continue;
      const a64 = new Float64Array(i1 - i0), a8 = new Float64Array(i1 - i0);
      for (let i = i0; i < i1; i++) { const u = v.x + i / s, w = v.x + (i + 1) / s; a64[i - i0] = mean(u, w, 64); a8[i - i0] = mean(u, w, 8); }
      for (let j = j0; j < j1; j += step) {
        const u = v.y + j / s, w = v.y + (j + 1) / s, b64 = mean(u, w, 64), b8 = mean(u, w, 8);
        for (let i = i0; i < i1; i += step) {
          const p = (j * cw + i) * 4; n++;
          if (d[p + 3] < 8) { blank++; continue; }
          const A = a64[i - i0], C = a8[i - i0], e = .6 * (A + b64 - 2 * A * b64) + .4 * (C + b8 - 2 * C * b8), g = d[p + 1];
          se += e; sg += g; see += e * e; sgg += g * g; seg += e * g; sr += (g - 40 - 175 * e) ** 2;
        }
      }
    }
    const m = n - blank; if (m < 16) return { match: 0, blank: n ? blank / n : 0, n, rms: 0 };
    const ve = see / m - (se / m) ** 2, vg = sgg / m - (sg / m) ** 2, cov = seg / m - (se / m) * (sg / m);
    // rms: green levels off the ideal picture (40 + 175 x the pattern averaged over the screen pixel)
    return { match: ve > 1e-12 && vg > 1e-9 ? cov / Math.sqrt(ve * vg) : 0, blank: blank / n, n, rms: Math.sqrt(sr / m) };
  },
  frame(rects, step = 1) {
    const c = B.cv(), v = B.view(); if (!c || !v || !c.width) return null;
    const img = c.getContext('2d').getImageData(0, 0, c.width, c.height), f = B.score(img, v, rects, step);
    if (rects) f.whole = B.score(img, v, null, 2);
    f.complete = v.complete; f.level = v.level && v.level.id; f.d = v.level && v.level.d; f.scale = v.scale; return f;
  },
  // source rects of size-px screen blocks inside the picture shown sharp in this frame (own match >= min, nothing blank)
  blocksOf(img, v, min = 0.5, size = 32) {
    const s = v.scale, out = [];
    for (let by = 0; by + size <= img.height; by += size) for (let bx = 0; bx + size <= img.width; bx += size) {
      const r = { x: v.x + bx / s, y: v.y + by / s, x2: v.x + (bx + size) / s, y2: v.y + (by + size) / s };
      if (r.x < 0 || r.y < 0 || r.x2 > B.W || r.y2 > B.H) continue;
      const m = B.score(img, v, [r], 1); if (m.n > 0 && m.blank === 0 && m.match >= min) out.push(r);
    }
    return out;
  },
  // what a thumbnail would show here: this frame shrunk to 256 px and enlarged again
  thumbImage() {
    const c = B.cv(), f = Math.min(1, 256 / Math.max(c.width, c.height)), t = document.createElement('canvas'), big = document.createElement('canvas');
    t.width = Math.max(1, Math.round(c.width * f)); t.height = Math.max(1, Math.round(c.height * f)); t.getContext('2d').drawImage(c, 0, 0, t.width, t.height);
    big.width = c.width; big.height = c.height; const bc = big.getContext('2d'); bc.drawImage(t, 0, 0, c.width, c.height);
    const img = bc.getImageData(0, 0, c.width, c.height); big.width = big.height = t.width = t.height = 0; return img;
  },
  wheel(px, py, deltaY) {
    const c = B.cv(), r = c.getBoundingClientRect();
    if (typeof c.hmpRasterView !== 'function') { const v = B.view(), ax = v.x + px / v.scale, ay = v.y + py / v.scale, s = Math.max(Math.min(c.width / B.W, c.height / B.H) / 8, Math.min(64, v.scale * Math.exp(-deltaY * .0015))); Object.assign(B.kept, { scale: s, x: ax - px / s, y: ay - py / s }); }
    c.dispatchEvent(new WheelEvent('wheel', { deltaY, deltaMode: 0, clientX: r.left + px * r.width / c.width, clientY: r.top + py * r.height / c.height, bubbles: true, cancelable: true }));
  },
  // the fit scale and the wheel step that turns it into exactly 100%
  fitScale() { const c = B.cv(); return Math.min(c.width / B.W, c.height / B.H); },
  // run act(), then score every frame for ms; with settle, until the view has been complete for 3 scored frames, and at
  // most one scored frame per 60 ms (scoring takes the page's time, which slows the decoders that run in the page)
  async watch(rects, act, ms, settle) {
    const out = [], t0 = performance.now(); let done = 0, last = -1e9;
    if (act) act();
    while (performance.now() - t0 < ms) {
      await raf(); if (settle && performance.now() - last < 60) continue;
      last = performance.now(); const f = B.frame(rects, 2); if (!f) continue; f.t = Math.round(last - t0); out.push(f);
      if (settle && f.complete) { if (++done >= 3) break; } else done = 0;
    }
    return out;
  },
  async complete(ms = 120000) {
    const t0 = performance.now();
    for (;;) { const v = B.view(), c = B.cv(); if (v && v.complete && c.dataset.hmpRasterFrame === 'final') return Math.round(performance.now() - t0); if (performance.now() - t0 > ms) return -1; await new Promise(r => setTimeout(r, 50)); }
  },
  // Zoom by factor f at the centre and watch the frames. The screen is copied just before the wheel step and just after
  // it (what the wheel handler painted), and the parts shown sharp before are found from the copy afterwards, so no
  // time passes between the last look and the zoom.
  async zoom(f, ms, settle) {
    const c = B.cv(), ctx = c.getContext('2d'), v0 = B.view(), img0 = ctx.getImageData(0, 0, c.width, c.height), th = B.thumbImage();
    B.wheel(c.width / 2, c.height / 2, -Math.log(f) / .0015);
    const img1 = ctx.getImageData(0, 0, c.width, c.height), v1 = B.view();
    const blocks = B.blocksOf(img0, v0), f0 = B.score(img1, v1, blocks, 2);
    f0.whole = B.score(img1, v1, null, 2); f0.complete = v1.complete; f0.level = v1.level && v1.level.id; f0.d = v1.level && v1.level.d; f0.scale = v1.scale; f0.t = 0;
    const r = { v0, blocks: blocks.length, before: B.score(img0, v0, blocks, 1), whole0: B.score(img0, v0, null, 1), thumb: B.score(th, v0, blocks, 1) };
    r.log = [f0, ...await B.watch(blocks, null, ms, settle)]; r.after = B.frame(null, 1); r.v1 = B.view(); return r;
  },
  // background frame log for gestures driven from outside (drag)
  startLog() { B.log = []; B.logging = true; (async () => { const t0 = performance.now(); while (B.logging) { await raf(); const f = B.frame(null, 2); if (f) { f.t = Math.round(performance.now() - t0); B.log.push(f); } } })(); },
  stopLog() { B.logging = false; return B.log; },
  // the view strips the viewer has always drawn for pictures of normal size: screen pixels that differ from them (each
  // strip goes through a canvas as the viewer always put it on screen, so half-covered edge pixels round the same way)
  async strips() {
    const c = B.cv(), v = B.view(), cw = c.width, ch = c.height, ctx = c.getContext('2d'), step = Math.min(ch, Math.max(1, Math.floor(262144 / cw)));
    const sc = document.createElement('canvas'); sc.width = cw; sc.height = step; const sx = sc.getContext('2d');
    let diff = 0, first = null;
    for (let top = 0; top < ch; top += step) {
      const th = Math.min(step, ch - top), got = ctx.getImageData(0, top, cw, th).data;
      const raw = await c.hmpSaveAsRaster.render({ x: v.x + 0 / v.scale, y: v.y + top / v.scale, w: cw / v.scale, h: th / v.scale, cols: cw, rows: th, colorSpace: 'srgb' });
      sx.clearRect(0, 0, cw, step); sx.putImageData(new ImageData(new Uint8ClampedArray(raw.buffer, raw.byteOffset, cw * th * 4), cw, th), 0, 0); const want = sx.getImageData(0, 0, cw, th).data;
      for (let i = 0; i < got.length; i += 4) if (got[i] !== want[i] || got[i + 1] !== want[i + 1] || got[i + 2] !== want[i + 2] || got[i + 3] !== want[i + 3]) { diff++; if (!first) first = [(i >> 2) % cw, top + ((i >> 2) / cw | 0), [...got.slice(i, i + 4)], [...want.slice(i, i + 4)]]; }
    }
    return { diff, first, policy: v.policy, scale: v.scale };
  },
  // a copy of the screen now, as a PNG data URL later
  snap() { const c = B.cv(), k = document.createElement('canvas'); k.width = c.width; k.height = c.height; k.getContext('2d').drawImage(c, 0, 0); return k; },
  pixels() { const c = B.cv(), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let s = ''; for (let i = 0; i < d.length; i += 32768) s += String.fromCharCode.apply(null, d.subarray(i, i + 32768)); return [c.width, c.height, btoa(s)]; },
  hash() { const c = B.cv(); if (!c || !c.width) return 0; const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let h = 2166136261; for (let i = 0; i < d.length; i += 7) h = Math.imul(h ^ d[i], 16777619); return h >>> 0; },
 };
})();"""

# ---------------- browser ----------------
class Q(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a, **k): pass
    def do_GET(self):
        # The app runs in a frame of exactly the asked viewport size (a headless Firefox window is at least 450 px wide).
        if self.path.startswith('/__bz_frame.html'):
            q = urllib.parse.parse_qs(urllib.parse.urlsplit(self.path).query); w, h = int(q['w'][0]), int(q['h'][0])
            body = (f'<!DOCTYPE html><html><body style="margin:0;background:#777"><iframe id="bzf" src="index_dev.html" '
                    f'style="border:0;display:block;width:{w}px;height:{h}px"></iframe></body></html>').encode()
            self.send_response(200); self.send_header('Content-Type', 'text/html; charset=utf-8'); self.send_header('Content-Length', str(len(body)))
            self.end_headers(); self.wfile.write(body); return
        super().do_GET()
    def handle(self):
        try: super().handle()
        except (BrokenPipeError, ConnectionResetError): pass
def serve(folder):
    srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Q, directory=str(folder))); threading.Thread(target=srv.serve_forever, daemon=True).start()
    return f'http://127.0.0.1:{srv.server_address[1]}/index_dev.html'
url = serve(root); old_url = serve(old_root) if old_root else None
d = None; prof = None; js = None; frame_size = None
def wait(cond, t=15, step=.2):
    end = time.time() + t
    while time.time() < end:
        try:
            v = cond()
            if v: return v
        except Exception: pass
        time.sleep(step)
    return None
def start_browser(w, h):
    global d, prof, js, frame_size
    prof = tempfile.mkdtemp(prefix='ffp-', dir=str(tmp)); frame_size = (w, h)
    o = Options(); o.add_argument('-headless'); o.binary_location = '/usr/bin/firefox'; o.add_argument('-profile'); o.add_argument(prof)
    o.add_argument(f'--width={max(500, w + 60)}'); o.add_argument(f'--height={h + 160}')
    d = webdriver.Firefox(options=o, service=Service(os.environ.get('GECKO', '/home/a/.cache/selenium/geckodriver/linux64/0.37.1/geckodriver'))); js = d.execute_script
    d.set_script_timeout(180)
def stop_browser():
    global d
    try: d.quit()
    except Exception: pass
    shutil.rmtree(prof, ignore_errors=True); d = None
def load(u, W, H):
    w, h = frame_size; d.get(u.replace('index_dev.html', f'__bz_frame.html?w={w}&h={h}'))
    wait(lambda: js("const f=document.getElementById('bzf');return !!(f&&f.contentDocument&&f.contentDocument.getElementById('midi'))"), 30)
    d.switch_to.frame(d.find_element(By.ID, 'bzf'))
    wait(lambda: js("return !!document.getElementById('midi')"), 30); time.sleep(1.5)
    js(HELP); js(f'__bz.W={W};__bz.H={H}')
    js("window.__errs=[];addEventListener('error',e=>__errs.push(String(e.message)));addEventListener('unhandledrejection',e=>__errs.push('rejected: '+(e.reason&&e.reason.message||e.reason)));"
       "const ce=console.error;console.error=(...a)=>{__errs.push('console: '+a.join(' '));ce.apply(console,a)}")
    vw = js('return [innerWidth, innerHeight]')
    if vw != [w, h]: check(f'app viewport is {w}x{h}', False, vw)
def page_errors(): return js('return (window.__errs||[]).slice(0, 5)')
def run(body):  # async page script; body ends by calling done(value)
    return d.execute_async_script('const done=arguments[arguments.length-1];(async()=>{const B=__bz;' + body + '})().catch(e=>done({error:String(e&&e.stack||e)}))')
def open_file(p):
    d.find_element(By.ID, 'midi').send_keys(str(p))
    ok = wait(lambda: js("const c=__bz.cv();return !!(c&&c.width&&c.dataset.hmpRasterFrame)"), 120, .05)
    js("const p=document.getElementById('playlist');if(p&&p.open)p.close()")
    return ok
def rss():
    try:
        import psutil
        r = psutil.Process(d.service.process.pid); return sum(p.memory_info().rss for p in [r] + r.children(recursive=True)) // 1048576
    except Exception: return 0
class Peak:
    def start(self):
        self.base = rss(); self.m = self.base; self.run = True
        def loop():
            while self.run: self.m = max(self.m, rss()); time.sleep(.2)
        threading.Thread(target=loop, daemon=True).start()
    def stop(self): self.run = False; time.sleep(.3); return {'idle': self.base, 'peak': self.m, 'delta': self.m - self.base}
def shot(name):
    if not shots: return
    d.switch_to.default_content(); f = d.find_element(By.ID, 'bzf'); f.screenshot(str(shots / (name + '.png'))); d.switch_to.frame(f)
def r3(v): return round(v, 3) if isinstance(v, (int, float)) else v
def kept(lo, before, thumb):
    """The lowest match after a small zoom still holds the detail shown before: at least half of what it had over a
    thumbnail of the same frame (a thumbnail state scores about the thumbnail value). When a thumbnail is almost as sharp
    as the frame itself (the picture is not much bigger than the screen), at least 85% of the match before."""
    gain = before - thumb
    return lo >= thumb + .5 * gain if gain >= .2 else lo >= .85 * before

# ---------------- huge pictures ----------------
def settle(t=120):
    """Wait until the view is final (complete) and the screen stops changing. An app without hmpRasterView (an older
    copy given with --compare-root) keeps saying "final" while it draws a later view, so there the screen must also stay
    the same for 3 s."""
    end = time.time() + t; last = None; since = time.time()
    quiet = .35 if js('return !!__bz.cv()?.hmpRasterView') else 3
    while time.time() < end:
        time.sleep(.4)
        fin = js("const v=__bz.view();return !!(v&&v.complete)")
        h = js('return __bz.hash()')
        if not fin or h != last: since = time.time()
        if fin and h == last and time.time() - since >= quiet: return True
        last = h if fin else None
    return False
def drag(frac=40, steps=12):
    cw, ch = js("const r=__bz.cv().getBoundingClientRect();return [r.width,r.height]")
    a = ActionChains(d, duration=16); a.move_to_element(d.find_element(By.CSS_SELECTOR, '#hmp-visual-stage canvas')).click_and_hold()
    for _ in range(steps): a.move_by_offset(int(-cw / frac), int(-ch / frac))
    a.release().perform()
def memory_pass(u, path, W, H, size, shot_name=None):
    """In a fresh browser: RSS (peak - idle) for open + the same zooms and drag, without the per-frame scoring, and the
    seconds each step took until the view was final and still. The first view (the whole picture fitted, nothing zoomed
    yet) is scored once after opening."""
    start_browser(*size)
    try:
        load(u, W, H); peak = Peak(); peak.start(); steps = {}; t = time.time()
        if not open_file(path) or not settle(150): return None
        steps['open'] = round(time.time() - t, 1)
        f = js('return __bz.frame(null,1)'); fit = {'match': r3(f['match']), 'rms': r3(f['rms'])}
        if shot_name: shot(shot_name)
        for name, f in (('zoom3%', '1.03'), ('zoom3%b', '1.03'), ('in4x', '4'), ('100%', '1/__bz.view().scale'), ('out', '__bz.fitScale()/2/__bz.view().scale'), ('2xfit', '__bz.fitScale()*2/__bz.view().scale')):
            t = time.time(); js(f'const B=__bz,c=B.cv();B.wheel(c.width/2,c.height/2,-Math.log({f})/.0015)'); settle(); steps[name] = round(time.time() - t, 1)
        t = time.time(); drag(); settle(); steps['drag'] = round(time.time() - t, 1)
        return {**peak.stop(), 'seconds': steps, 'fit': fit}
    finally:
        try: peak.run = False
        except NameError: pass
        stop_browser()
def huge_case(name, path, W, H, size, during=True):
    tag = '%dx%d' % size; label = f'{name} {tag}'
    start_browser(*size)
    try: scored_pass(name, path, W, H, tag, label, during)
    finally: stop_browser()
    info = rows.setdefault(label, {})
    m = memory_pass(url, path, W, H, size, f'{name}-{tag}-0-fit'); info['rss'] = m
    if old_url:
        o = memory_pass(old_url, path, W, H, size, f'{name}-{tag}-0-fit-{old_root.name}'); info['rss_compared'] = o
        print(f'  {old_root.name}: {o}', flush=True)
    budget = 600
    check(label + f': memory (browser RSS peak - idle <= {budget} MB, open + zooms + drag)', bool(m) and (m['delta'] <= budget or m['peak'] == 0), str(m))
    # the whole picture fitted: every screen pixel stands for many source pixels, so the fine checkerboard must average
    # to an even tone (not the moire of picked pixels)
    if name.startswith(('png', 'bmp')):
        f = (m or {}).get('fit') or {'rms': 99, 'match': 0}
        check(label + ': at fit the fine checkerboard is an even mid-tone, no moire (rms <= 8 levels)', f['rms'] <= 8,
              f"rms {f['rms']:.2f} levels off the ideal picture, match {f['match']:.3f}" + (f"; {old_root.name}: rms {o['fit']['rms']:.2f}, match {o['fit']['match']:.3f}" if old_url and o else ''))
def scored_pass(name, path, W, H, tag, label, during):
    load(url, W, H); t0 = time.time(); info = rows.setdefault(label, {})
    if not open_file(path): check(label + ': opens', False, 'no picture canvas'); return
    if during:
        # zoom 3% as soon as the first tiles are on screen and the full frame is not done yet
        r = run("""const t0=performance.now();
          for(;;){await new Promise(r=>requestAnimationFrame(r));if(B.tilesShown())break;if(performance.now()-t0>150000)return done({error:'no tiles'});}
          for(let i=0;i<2;i++)await new Promise(r=>requestAnimationFrame(r));  // the viewer paints the new tiles in the next frame
          if(B.view().complete)return done({late:true});
          done(await B.zoom(1.03,1500,false));""")
        if r.get('error'): check(label + ': zoom while drawing', False, r['error'])
        elif r.get('late'): print('  (the full first frame was done before the first check; zoom-while-drawing not exercised)')
        else:
            lo = min(f['match'] for f in r['log']); blank = max(f['blank'] for f in r['log']); b = r['before']['match']
            if os.environ.get('HMP_BZ_DEBUG'): print('  frames:', [(f['t'], r3(f['match']), f['n'], r3(f['whole']['match'])) for f in r['log']][:40], flush=True)
            info['during'] = {'blocks': r['blocks'], 'before': r3(b), 'thumbnail': r3(r['thumb']['match']), 'min_after': r3(lo), 'max_blank': r3(blank), 'frames': len(r['log'])}
            check(label + ': zoom 3% while the first frame is drawn keeps the parts already sharp', r['blocks'] > 0 and kept(lo, b, r['thumb']['match']) and blank == 0,
                  f"blocks {r['blocks']}, match before {b:.3f} (thumbnail {r['thumb']['match']:.3f}), lowest after {lo:.3f} over {len(r['log'])} frames, blank {blank:.3f}")
    t = run('done(await B.complete())'); info['first_frame_s'] = round(time.time() - t0, 1)
    check(label + ': full first frame', t >= 0, f'{info["first_frame_s"]} s after opening')
    shot(f'{name}-{tag}-1-before-small-zoom')
    for k in (1, 2):
        r = run('done(await B.zoom(1.03,1500,false))')
        if r.get('error'): check(f'{label}: small zoom {k}', False, r['error']); continue
        lo = min(f['match'] for f in r['log']); blank = max(f['blank'] for f in r['log']); b = r['before']['match']; wb = max(f['whole']['blank'] for f in r['log'])
        lv0, lv1 = r['v0'].get('level'), r['v1'].get('level'); same = bool(lv0 and lv1 and lv0['id'] == lv1['id']); settled = r['log'][-1]['complete']
        info[f'small{k}'] = {'blocks': r['blocks'], 'before': r3(b), 'thumbnail': r3(r['thumb']['match']), 'min_after': r3(lo), 'last': r3(r['log'][-1]['match']), 'max_blank': r3(blank), 'frames': len(r['log']), 'level_kept': same}
        check(f'{label}: zoom 3% (#{k}) keeps the detail shown', r['blocks'] > 0 and kept(lo, b, r['thumb']['match']) and blank == 0 and wb == 0 and settled,
              f"blocks {r['blocks']}, match before {b:.3f} (thumbnail {r['thumb']['match']:.3f}), lowest after {lo:.3f}, last {r['log'][-1]['match']:.3f}, {len(r['log'])} frames, blank {blank:.3f}/{wb:.3f}")
        check(f'{label}: zoom 3% (#{k}) decodes nothing new (same tile level)', same, f"level {r['v0']['level']} -> {r['v1']['level']}")
        if k == 1: shot(f'{name}-{tag}-2-after-small-zoom')
    # zoom in 1.25x in five steps 80 ms apart (inside the zoom-in margin: the tiles stay), then hold still: after 250 ms the
    # tiles are decoded at the view's detail; the screen never gets worse on the way and ends as sharp as a finished view
    js(f'__bz.wantShots={"true" if shots else "false"}')
    r = run("""await B.complete(60000);const c=B.cv(),k=Math.pow(1.25,1/5),f0=B.frame(null,1),v0=B.view(),levels=[],gaps=[];let t=performance.now();
      for(let i=0;i<5;i++){const n=performance.now();B.wheel(c.width/2,c.height/2,-Math.log(k)/.0015);gaps.push(Math.round(n-t));t=n;const v=B.view();levels.push(v.level&&v.level.id);
        while(performance.now()-t<80)await new Promise(r=>requestAnimationFrame(r));}
      const soft=B.frame(null,2),k1=B.snap();soft.t=0;
      const log=[soft,...await B.watch(null,null,700,false)];log.push(...await B.watch(null,null,90000,true));
      const after=B.frame(null,1),k2=B.snap(),pics=B.wantShots?[k1.toDataURL(),k2.toDataURL()]:null;k1.width=k2.width=0;
      done({f0,v0,levels,gaps,log,after,v1:B.view(),pics});""")
    if r.get('error'): check(label + ': zoom in 1.25x and hold still', False, r['error'])
    else:
        log = r['log']; ms = [f['match'] for f in log]; drop = max([ms[i - 1] - ms[i] for i in range(1, len(ms))] or [0]); blank = max(f['blank'] for f in log)
        lv0, lv1 = r['v0'].get('level') or {}, r['v1'].get('level') or {}; need = min(1, r['v1']['scale']); calm = max(r['gaps'][1:] or [0]) < 200
        same = all(l == lv0.get('id') for l in r['levels']); sharp = lv1.get('d', 0) >= need / 1.15 - 1e-9
        before, soft, fin = r['f0']['match'], ms[0], r['after']['match']
        info['zoom_in_1.25x'] = {'finished_before': r3(before), 'right_after': r3(soft), 'when_still': r3(fin), 'worst_drop': r3(drop), 'frames': len(log), 'ms': log[-1]['t'] + 700 if len(log) > 1 else 0,
                                'level_d': [r3(lv0.get('d')), r3(lv1.get('d'))], 'need': r3(need), 'step_gaps_ms': r['gaps'][1:], 'rms_when_still': r3(r['after']['rms'])}
        check(label + ': zoom in 1.25x keeps its tiles while it moves', same or not calm, f"tile level {lv0.get('id')} -> {r['levels']}" + ('' if calm else f" (steps {r['gaps'][1:]} ms apart: the view was still in between, so sharpening may start)"))
        check(label + ': ... and once still sharpens to a finished view, never worse on the way', log[-1]['complete'] and sharp and fin >= before - .02 and drop <= .02 and blank == 0,
              f"match {before:.3f} finished before, {soft:.3f} right after, {fin:.3f} when still; worst drop between frames {drop:.3f} over {len(log)} frames; tiles {lv0.get('d', 0):.4f} -> {lv1.get('d', 0):.4f} px/px for {need:.4f}; blank {blank:.3f}")
        if r.get('pics'):
            for nm, u in zip(('2b-zoom1.25-moving', '2c-zoom1.25-still'), r['pics']): (shots / f'{name}-{tag}-{nm}.png').write_bytes(base64.b64decode(u.split(',', 1)[1]))
    # zoom in a lot: sharper tiles arrive, nothing blank on the way
    r = run('done(await B.zoom(4,90000,true))')
    if r.get('error'): check(label + ': zoom in 4x', False, r['error'])
    else:
        wb = max(f['whole']['blank'] for f in r['log']); first = r['log'][0]['whole']['match']; last = r['after']['match']
        lv, lv0 = r['v1'].get('level') or {'d': 0}, r['v0'].get('level') or {'d': 1}; need = min(1, r['v1']['scale'])
        info['zoom_in_4x'] = {'first': r3(first), 'final': r3(last), 'max_blank': r3(wb), 'frames': len(r['log']), 'level_d': r3(lv['d']), 'need': r3(need), 'ms': r['log'][-1]['t']}
        # sharper when done: a clear gain, or already very sharp (a tile level can hold some detail of the bigger view, so
        # "right after" is not always blurry); PNG is point sampled, so its fine checkerboard stays a little noisy
        sharper = last >= first - .01 and (last >= first + .15 or last >= .9)
        # (a tiled TIFF can hold the detail needed already: the 1.25x step before took it to full size)
        check(label + ': zoom in 4x gets sharper tiles', r['log'][-1]['complete'] and wb == 0 and sharper and (lv['d'] > lv0['d'] or lv0['d'] >= need - 1e-9) and lv['d'] >= need / 1.4 - 1e-9,
              f"match {first:.3f} right after -> {last:.3f} when done ({r['log'][-1]['t']} ms), tiles {lv0['d']:.4f} -> {lv['d']:.4f} px/px for {need:.4f}, blank {wb:.3f}")
    shot(f'{name}-{tag}-3-zoomed-in')
    # 100%: native pixels
    r = run('const s=B.view().scale;done(await B.zoom(1/s,90000,true))')
    if r.get('error'): check(label + ': 100%', False, r['error'])
    else:
        wb = max(f['whole']['blank'] for f in r['log']); last = r['after']['match']
        info['at_100'] = {'final': r3(last), 'max_blank': r3(wb), 'scale': r['v1']['scale']}
        check(label + ': 100% shows native pixels', r['log'][-1]['complete'] and wb == 0 and last >= .9 and abs(r['v1']['scale'] - 1) < 1e-9, f"match {last:.3f}, scale {r['v1']['scale']}, blank {wb:.3f}")
    # zoom out a lot: half the fit, the whole picture small; never a blank picture area
    r = run('const s=B.view().scale;done(await B.zoom(B.fitScale()/2/s,90000,true))')
    if r.get('error'): check(label + ': zoom out', False, r['error'])
    else:
        wb = max(f['whole']['blank'] for f in r['log']); last = r['after']['match']; s1 = r['v1']['scale']
        info['zoom_out'] = {'final': r3(last), 'max_blank': r3(wb), 'frames': len(r['log']), 'ms': r['log'][-1]['t']}
        # the match is only scored where the 64 px squares are still at least 1.5 screen pixels
        check(label + ': zoom out to half the fit: no blank picture area', r['log'][-1]['complete'] and wb == 0 and (last >= .5 or 64 * s1 < 1.5),
              f"match when done {last:.3f}" + (' (pattern too fine to score here)' if 64 * s1 < 1.5 else '') + f", blank {wb:.3f}, {len(r['log'])} frames")
    # drag at 2x the fit: the uncovered parts show the earlier frame, never blank, then sharpen
    run('const s=B.view().scale;await B.zoom(B.fitScale()*2/s,90000,true);done(1)')
    js('__bz.startLog()'); drag()
    run('await B.complete(90000);await new Promise(r=>setTimeout(r,100));done(1)')
    log = js('return __bz.stopLog()'); fin = run('done(B.frame(null,1))')
    wb = max(f['blank'] for f in log) if log else 1
    info['drag'] = {'frames': len(log), 'max_blank': r3(wb), 'final': r3(fin['match'])}
    check(label + ': drag never shows blank picture area, then sharpens', bool(log) and wb == 0 and fin['complete'] and fin['match'] >= .7, f"{len(log)} frames, blank {wb:.3f}, match when done {fin['match']:.3f}")
    errs = page_errors(); check(label + ': no page errors or console errors', not errs, str(errs)[:300])


# ---------------- normal pictures: exactly as before ----------------
def grab():
    w, h, b = js('return __bz.pixels()'); return w, h, base64.b64decode(b)
def views_of(u, path, W, H, new, stripped=True):
    """Screen pixels at fit and at 100% (one wheel step), plus the strip self-check on the new app. An older app keeps
    saying "final" while it draws a later view, so for it (pictures drawn in view strips) the screen is read once it
    equals the view strips (at most 90 s), or when it stays the same."""
    load(u, W, H)
    if not open_file(path): return None
    out = {}
    for view in ('fit', '100%'):
        if view == '100%': js('const B=__bz,c=B.cv();B.wheel(c.width/2,c.height/2,Math.log(B.fitScale())/.0015)')
        if not new and stripped: wait(lambda: run('done(await B.strips())')['diff'] == 0, 90, .5)
        if not settle(30): return None
        out[view] = {'pixels': grab()}
        if new: out[view]['strips'] = run('done(await B.strips())')
    return out
def diff_pixels(a, b):
    if a[0] != b[0] or a[1] != b[1]: return -1
    x, y = a[2], b[2]; return sum(1 for i in range(0, len(x), 4) if x[i:i + 4] != y[i:i + 4])
def exact_cases(tag, files):
    for name, path, W, H in files:
        label = f'exact {name} {tag}'
        new = views_of(url, path, W, H, True)
        if not new: check(label + ': opens and settles', False); continue
        errs = page_errors(); check(label + ': no page errors or console errors', not errs, str(errs)[:300])
        for view in ('fit', '100%'):
            s = new[view]['strips']
            if s.get('error'): check(f'{label} at {view}', False, s['error']); continue
            if s['policy'] == 'exact':
                check(f'{label} at {view}: the screen equals the view strips drawn before (0 different pixels)', s['diff'] == 0, f"{s['diff']} differ, scale {s['scale']:.6f}" + (f", first {s['first']}" if s['first'] else ''))
        if old_url:
            old = views_of(old_url, path, W, H, False, not name.startswith('tif-tiled'))
            if not old: check(label + ': opens in the compared app', False); continue
            for view in ('fit', '100%'):
                n = diff_pixels(new[view]['pixels'], old[view]['pixels'])
                rows.setdefault('exact', {})[f'{name} {tag} {view}'] = n
                check(f'{label} at {view}: same pixels as {old_root.name}', n == 0, f'{n} differ' if n >= 0 else 'canvas sizes differ')

try:
    t0 = time.time()
    huge = []
    if want('jpg-16k'): p = tmp / 'pattern-16k.jpg'; write_pil(p, HW, HH, 'JPEG', quality=88, subsampling=2); huge.append(('jpg-16k', p, HW, HH))
    if want('png-16k'): p = tmp / 'pattern-16k.png'; write_png(p, HW, HH); huge.append(('png-16k', p, HW, HH))
    if want('tif-tiled'): p = tmp / 'pattern-tiled.tif'; write_tiled_tiff(p, 2048, 1536); huge.append(('tif-tiled', p, 2048, 1536))
    if want('bmp-24m'): p = tmp / 'pattern-24m.bmp'; write_pil(p, 6000, 4000, 'BMP'); huge.append(('bmp-24m', p, 6000, 4000))
    if 'webp-8k' in only: p = tmp / 'pattern-8k.webp'; write_pil(p, 8000, 6000, 'WEBP', lossless=True, quality=0, method=0); huge.append(('webp-8k', p, 8000, 6000))
    exact = []
    if want('exact'):
        for name, ext, W, H in (('png-1600', 'png', 1600, 1000), ('png-640', 'png', 640, 400), ('png-1280', 'png', 1280, 400), ('bmp-1200', 'bmp', 1200, 900),
                                ('tif-1500', 'tif', 1500, 1000), ('psd-1000', 'psd', 1000, 700), ('tif-tiled-1024', 'tiled.tif', 1024, 768)):
            p = tmp / f'pattern-{name}.{ext}'
            if ext == 'png': write_png(p, W, H)
            elif ext == 'bmp': write_pil(p, W, H, 'BMP')
            elif ext == 'tif': write_pil(p, W, H, 'TIFF')
            elif ext == 'psd': write_psd(p, W, H)
            else: write_tiled_tiff(p, W, H)
            exact.append((name, p, W, H))
    print(f'fixtures made in {time.time() - t0:.1f} s:', ', '.join(f'{p.name} {p.stat().st_size // 1048576} MB' for _, p, _, _ in huge + exact), flush=True)
    for n, size in enumerate(sizes):
        for name, p, W, H in huge:
            if n and name in ('tif-tiled', 'bmp-24m'): continue  # the second size checks the two biggest pictures only
            huge_case(name, p, W, H, size)
        if exact and n == 0:
            start_browser(*size)
            try: exact_cases('%dx%d' % size, exact)
            finally: stop_browser()
finally:
    if d: stop_browser()
    shutil.rmtree(tmp, ignore_errors=True)
if jsonOut: json.dump(rows, open(jsonOut, 'w'), indent=1)
print('\nrows:', json.dumps(rows))
print('FAILED: ' + ', '.join(fails) if fails else 'ALL PASSED'); sys.exit(1 if fails else 0)
