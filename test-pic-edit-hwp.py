#!/usr/bin/env python3.12
"""Headless Firefox test of the HWP / HWPX picture scanner (visual-viewers/pic-scan/hwp.mjs): opens synthetic files in index_dev.html,
calls scan() the way doc-picture-dom.mjs pagesNow() builds its page list, and checks the boxes, flags and (pixel probes) what is drawn.
Run: taskset -c 0-15 nice -n 10 python3.12 test-pic-edit-hwp.py [index_dev.html]
Files are made by visual-viewers/pic-edit/tests/make-fixtures.mjs (synthetic; nothing from user folders)."""
import base64, functools, http.server, json, pathlib, shutil, subprocess, sys, tempfile, threading, time
import signal
signal.signal(signal.SIGTERM, lambda *a: sys.exit(1))   # a `timeout` kill must run the finally block that quits the browser
from selenium import webdriver
import os as _os, sys as _sys; _sys.path.append(_os.path.join(_os.path.dirname(_os.path.abspath(__file__)), 'tests')); import page_modules  # in-page import() gets the page's own copy of each module (same ?v tag)
from selenium.webdriver.common.by import By
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service

root = pathlib.Path(__file__).resolve().parent
page = sys.argv[1] if len(sys.argv) > 1 else 'index_dev.html'
NODE = '/home/a/build/emsdk/node/24.19.0_64bit/bin/node'
tmp = pathlib.Path(tempfile.mkdtemp(prefix='hmp-pic-hwp-'))
fails = []
def check(name, ok, info=''):
    print(('PASS ' if ok else 'FAIL ') + name, info, flush=True)
    if not ok: fails.append(name)

subprocess.run([NODE, str(root / 'visual-viewers/pic-edit/tests/make-fixtures.mjs'), str(tmp)], check=True, stdout=subprocess.DEVNULL)

class H(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a, **k): pass
    def handle(self):
        try: super().handle()
        except (BrokenPipeError, ConnectionResetError): pass
srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(H, directory=str(root))); threading.Thread(target=srv.serve_forever, daemon=True).start()
url = f'http://127.0.0.1:{srv.server_address[1]}/{page}'
prof = tempfile.mkdtemp(prefix='ffp-')
o = Options(); o.add_argument('-headless'); o.add_argument('-profile'); o.add_argument(prof); o.add_argument('--width=1280'); o.add_argument('--height=800')
d = page_modules.install(webdriver.Firefox(options=o, service=Service('/home/a/.cache/selenium/geckodriver/linux64/0.37.1/geckodriver')))
js = d.execute_script

# page list like doc-picture-dom.mjs pagesNow(); then scan(); then pixel probes at (pt) points
SCAN = """const [b64, name, ext, probes] = arguments; const cb = arguments[arguments.length-1];
(async () => {
  const mod = await import('/visual-viewers/pic-scan/hwp.mjs?v=0');
  const container = document.querySelector('#hmp-visual-stage'), PT = 0.75, pages = [];
  for (const el of container.querySelectorAll('[data-hmp-page],[data-page]')) {
    const r = el.getBoundingClientRect(); if (!r.width || !r.height) continue;
    const index = el.dataset.hmpPage ? +el.dataset.hmpPage - 1 : +el.dataset.page - 1, im = el.querySelector(':scope > img');
    if (im && im.naturalWidth > 0) { const ir = im.getBoundingClientRect(); pages.push({ index, el, rect: { left: ir.left, top: ir.top, width: ir.width, height: ir.height }, ptW: im.naturalWidth * PT, ptH: im.naturalHeight * PT }); continue; }
    const ptW = +el.dataset.hmpPxW * PT; pages.push({ index, el, rect: { left: r.left, top: r.top, width: r.width, height: r.height }, ptW, ptH: ptW * r.height / r.width });
  }
  const bin = atob(b64), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  const t0 = performance.now();
  const res = await mod.scan({ container, ext, file: new File([u], name), api: {}, pages, signal: null });
  const ms = performance.now() - t0;
  // pixel probes: what is drawn at (x, y) pt of page 0
  const pg = pages[0], el = pg.el, cv = el.querySelector('canvas'), im = el.querySelector(':scope > img'); let ctx2, W, H;
  if (cv) { ctx2 = cv.getContext('2d'); W = cv.width; H = cv.height; }
  else { const c = document.createElement('canvas'); c.width = im.naturalWidth; c.height = im.naturalHeight; ctx2 = c.getContext('2d'); ctx2.drawImage(im, 0, 0); W = c.width; H = c.height; }
  const px = probes.map(([x, y]) => { const d = ctx2.getImageData(Math.round(x / pg.ptW * W), Math.round(y / pg.ptH * H), 1, 1).data; return [d[0], d[1], d[2]]; });
  const out = []; for (const r of res) { const { image, el, ...rest } = r; let img = null; try { const i = await image(); img = { mime: i.mime, n: i.bytes.length, w: i.pxWidth, h: i.pxHeight }; } catch (e) { img = { err: String(e.message || e) }; } out.push({ ...rest, img }); }
  cb({ out, px, ms, pages: pages.length, route: cv ? 'canvas' : 'svg' });
})().catch(e => cb({ error: String(e && e.stack || e) }));"""

def wait(cond, t=40, step=.4):
    end = time.time() + t
    while time.time() < end:
        try:
            if cond(): return True
        except Exception: pass
        time.sleep(step)
    return False
def reset():
    d.get(url); time.sleep(3)
def open_doc(path):
    reset(); d.find_element(By.ID, 'midi').send_keys(str(path))
    ok = wait(lambda: js("""const e=document.querySelector('#hmp-visual-stage [data-hmp-page] canvas, #hmp-visual-stage [data-page] img, #hmp-visual-stage [data-hmp-page] img');return !!e&&(e.tagName==='CANVAS'?!!e.hmpPics:!!e.hmpSvg)"""))
    time.sleep(1.5); return ok
def scan(path, probes=[]):
    b64 = base64.b64encode(pathlib.Path(path).read_bytes()).decode()
    d.set_script_timeout(60)
    return d.execute_async_script(SCAN, b64, pathlib.Path(path).name, pathlib.Path(path).suffix[1:], probes)
near = lambda a, b, t=1.5: abs(a - b) <= t
def find(res, w, h):
    return [r for r in res['out'] if near(r['width'], w) and near(r['height'], h)]
def color(c, want, t=40): return all(abs(a - b) <= t for a, b in zip(c, want))
RED, BLUE, GREEN, YELLOW, MAG = (230, 20, 20), (20, 20, 230), (20, 200, 20), (240, 220, 20), (220, 20, 220)

try:
    for tag in ['lines', 'nolines']:
        print('=====', tag, flush=True)
        # ---- the plain file: A float (100,200,144x108), B float cropped 25 % (180,260,90x120), C inline (72x72)
        ok = open_doc(tmp / f'{tag}.hwpx'); check(f'{tag}: document is shown', ok)
        if not ok: continue
        r = scan(tmp / f'{tag}.hwpx', [[150, 250], [200, 270], [235, 215], [250, 370], [100, 150]])
        check(f'{tag}: scan ran without error', 'error' not in r, str(r.get('error'))[:300])
        if 'error' in r: continue
        check(f'{tag}: route is {"canvas" if tag == "lines" else "svg"}', r['route'] == ('canvas' if tag == 'lines' else 'svg'), r['route'])
        pics = r['out']; check(f'{tag}: 3 pictures found', len(pics) == 3, f"{len(pics)} {[ (p['x'],p['y'],p['width'],p['height']) for p in pics]}")
        A, B, C = (find(r, 144, 108) or [None])[0], (find(r, 90, 120) or [None])[0], (find(r, 72, 72) or [None])[0]
        if A and B and C:
            check(f'{tag}: A box (100, 200, 144 x 108) pt', near(A['x'], 100) and near(A['y'], 200), f"{A['x']:.1f},{A['y']:.1f}")
            check(f'{tag}: B box (180, 260, 90 x 120) pt', near(B['x'], 180) and near(B['y'], 260), f"{B['x']:.1f},{B['y']:.1f}")
            check(f'{tag}: B crop is 25 % from the left', near(B['crop']['l'], 0.25, .01) and B['crop']['r'] < .01, str(B['crop']))
            check(f'{tag}: A and B float, C inline', A['kind'] == 'float' and B['kind'] == 'float' and C['kind'] == 'inline', f"{A['kind']} {B['kind']} {C['kind']}")
            check(f'{tag}: B above A (z)', B['z'] > A['z'], f"{A['z']} {B['z']}")
            check(f'{tag}: inline picture: no z, but move / resize / crop / delete / copy', C['can']['z'] is False and all(C['can'][k] for k in ['move', 'resize', 'crop', 'delete', 'copy']) and 'z' in C['why'], str(C['can']))
            check(f'{tag}: floating pictures can do everything', all(A['can'].values()) and all(B['can'].values()), str(A['can']))
            check(f'{tag}: ids are "<part>#<n>" and differ', len({p['id'] for p in pics}) == 3 and all('section0.xml#' in p['id'] for p in pics), str([p['id'] for p in pics]))
            check(f'{tag}: ids are the file order (0, 1, 2)', [A['id'][-2:], B['id'][-2:], C['id'][-2:]] == ['#0', '#1', '#2'], str([A['id'], B['id'], C['id']]))
            check(f'{tag}: image() gives the PNG as stored', all(p['img'].get('mime') == 'image/png' for p in pics), str([p['img'] for p in pics]))
        px = r['px']
        check(f'{tag}: drawn: A red left / blue right, B on top where they overlap, C magenta', color(px[0], RED) and color(px[1], GREEN) and color(px[2], BLUE) and color(px[4], MAG), str(px))
        check(f'{tag}: drawn: B shows its lower (yellow) half', color(px[3], YELLOW), str(px[3]))
        check(f'{tag}: scan is quick', r['ms'] < 1500, f"{r['ms']:.0f} ms")
        d.save_screenshot(str(tmp / f'{tag}_base.png'))
        # ---- edited variants: the file the writer made is drawn and scanned as the edit asked
        ok = open_doc(tmp / f'{tag}_resized.hwpx'); r = scan(tmp / f'{tag}_resized.hwpx', [[300, 220], [110, 300]]) if ok else {'error': 'open'}
        A = (find(r, 216, 162) or [None])[0] if 'error' not in r else None
        check(f'{tag}_resized: A is 216 x 162 pt at the same place', A is not None and near(A['x'], 100) and near(A['y'], 200), str(A and (A['x'], A['y'])))
        if 'error' not in r: check(f'{tag}_resized: drawn bigger (pixel inside the new area is blue)', color(r['px'][0], BLUE) and color(r['px'][1], RED), str(r['px']))
        ok = open_doc(tmp / f'{tag}_cropped.hwpx'); r = scan(tmp / f'{tag}_cropped.hwpx') if ok else {'error': 'open'}
        B = (find(r, 45, 120) or [None])[0] if 'error' not in r else None
        check(f'{tag}_cropped: B is 45 pt wide with crop l = 0.5', B is not None and near(B['crop']['l'], 0.5, .02), str(B and B['crop']))
        ok = open_doc(tmp / f'{tag}_moved.hwpx'); r = scan(tmp / f'{tag}_moved.hwpx', [[60, 70], [410, 110]]) if ok else {'error': 'open'}
        A = (find(r, 144, 108) or [None])[0] if 'error' not in r else None; C = (find(r, 72, 72) or [None])[0] if 'error' not in r else None
        check(f'{tag}_moved: A at (50, 60) and C (was inline) at (400, 100) as floating', A and C and near(A['x'], 50) and near(A['y'], 60) and near(C['x'], 400) and near(C['y'], 100) and C['kind'] == 'float', str((A and (A['x'], A['y']), C and (C['x'], C['y'], C['kind']))))
        if 'error' not in r: check(f'{tag}_moved: drawn at the new places', color(r['px'][0], RED) and color(r['px'][1], MAG), str(r['px']))
        d.save_screenshot(str(tmp / f'{tag}_moved.png'))
        ok = open_doc(tmp / f'{tag}_front.hwpx'); r = scan(tmp / f'{tag}_front.hwpx', [[200, 270]]) if ok else {'error': 'open'}
        A = (find(r, 144, 108) or [None])[0] if 'error' not in r else None; B = (find(r, 90, 120) or [None])[0] if 'error' not in r else None
        check(f'{tag}_front: A has the highest z', A and B and A['z'] > B['z'], str(A and B and (A['z'], B['z'])))
        if 'error' not in r: check(f'{tag}_front: drawn: A covers B where they overlap', color(r['px'][0], BLUE), str(r['px']))
        ok = open_doc(tmp / f'{tag}_deleted.hwpx'); r = scan(tmp / f'{tag}_deleted.hwpx', [[200, 330]]) if ok else {'error': 'open'}
        check(f'{tag}_deleted: B is gone', 'error' not in r and len(r['out']) == 2 and not find(r, 90, 120), str(len(r.get('out', []))))
    # ---- binary HWP
    print('===== hwp', flush=True)
    ok = open_doc(tmp / 'a.hwp'); check('hwp: document is shown', ok)
    if ok:
        r = scan(tmp / 'a.hwp', [[150, 250], [200, 270], [320, 170]])
        check('hwp: scan ran', 'error' not in r, str(r.get('error'))[:300])
        if 'error' not in r:
            pics = r['out']; check('hwp: 3 pictures found', len(pics) == 3, str([(p['x'], p['y'], p['width'], p['height'], p['id']) for p in pics]))
            A, B, C = (find(r, 144, 108) or [None])[0], (find(r, 90, 120) or [None])[0], (find(r, 72, 72) or [None])[0]
            check('hwp: A, B and C are all found by their size', bool(A and B and C), str([(p['x'], p['y'], p['width'], p['height']) for p in pics]))
            if A and B and C:
                check('hwp: A box (100, 200)', near(A['x'], 100) and near(A['y'], 200), f"{A['x']:.1f},{A['y']:.1f}")
                check('hwp: ids follow the HWPX writer order #0 #1 #2', [A['id'][-2:], B['id'][-2:], C['id'][-2:]] == ['#0', '#1', '#2'], str([A['id'], B['id'], C['id']]))
                check('hwp: A, B and C float, z from the file', A['kind'] == 'float' and C['kind'] == 'float' and B['z'] > A['z'], f"{A['z']} {B['z']}")
                check('hwp: all can-flags on', all(A['can'].values()) and all(C['can'].values()), str((A['can'], C['can'])))
                check('hwp: image() gives the PNG', all(p['img'].get('mime') == 'image/png' for p in pics), str([p['img'] for p in pics]))
            check('hwp: drawn pixels: A red, B (z 5, on top) yellow/green, C magenta', color(r['px'][0], RED) and color(r['px'][1], GREEN) and color(r['px'][2], MAG), str(r['px']))
        d.save_screenshot(str(tmp / 'hwp_base.png'))
    ok = open_doc(tmp / 'crop.hwp'); check('hwp crop: document is shown', ok)
    if ok:
        r = scan(tmp / 'crop.hwp', [[60, 70]])
        P = (find(r, 45, 60) or [None])[0] if 'error' not in r else None; Q = (find(r, 30, 40) or [None])[0] if 'error' not in r else None
        check('hwp crop: right / bottom cut = 25 % each (as rHWP draws it)', P is not None and near(P['crop']['r'], .25, .01) and near(P['crop']['b'], .25, .01) and P['crop']['l'] < .01, str(P and P['crop']))
        check('hwp crop: all four sides 25 %', Q is not None and all(near(Q['crop'][k], .25, .01) for k in 'ltrb'), str(Q and Q['crop']))
        check('hwp crop: both pictures can be edited (same size and file, told apart by place)', P is not None and Q is not None and all(P['can'].values()) and all(Q['can'].values()), str(P and P['can']))
    # ---- identical pictures: told apart by their place (floats) or by reading order (inline)
    for name, kind in [('same_float.hwpx', 'float'), ('same_inline.hwpx', 'inline'), ('same_float.hwp', 'float'), ('same_inline.hwp', 'inline')]:
        ok = open_doc(tmp / name); check(f'{name}: document is shown', ok)
        if not ok: continue
        r = scan(tmp / name)
        if 'error' in r: check(f'{name}: scan ran', False, r['error'][:300]); continue
        ps = sorted([p for p in r['out'] if near(p['width'], 72) and near(p['height'], 72)], key=lambda p: (round(p['y'] / 5), p['x']))
        ids = [p['id'][-2:] for p in ps]
        want = ['#1', '#2', '#0'] if kind == 'float' else ['#0', '#1', '#2']   # float: drawn left to right = file order 1, 2, 0 ; inline: top to bottom
        check(f'{name}: 3 identical pictures, each matched to its own place in the file', len(ps) == 3 and ids == want, f'{ids} want {want}')
        check(f'{name}: all three are editable', len(ps) == 3 and all(p['can']['resize'] and p['can']['delete'] for p in ps), str([p['can'] for p in ps][:1]))
    ok = open_doc(tmp / 'a_edited.hwpx'); check('hwp -> hwpx (with edits): document is shown', ok)
    if ok:
        r = scan(tmp / 'a_edited.hwpx', [[110, 210], [410, 110]])
        A = (find(r, 216, 162) or [None])[0] if 'error' not in r else None; C = (find(r, 72, 72) or [None])[0] if 'error' not in r else None
        check('hwp -> hwpx: A resized to 216 x 162, C floats at (400, 100)', A and C and near(C['x'], 400) and near(C['y'], 100), str(r.get('error') or (A and (A['x'], A['y']), C and (C['x'], C['y']))))
        if 'error' not in r: check('hwp -> hwpx: drawn: A in front, C at its new place', color(r['px'][0], RED) and color(r['px'][1], MAG), str(r['px']))
finally:
    d.quit(); srv.shutdown(); shutil.rmtree(prof, ignore_errors=True)
    print('screenshots kept in', tmp, flush=True)
print('\nFAILED:' if fails else '\nALL PASSED', fails)
sys.exit(1 if fails else 0)
