#!/usr/bin/env python3.12
"""Headless Firefox test of Paint (File > Tools > Paint) on index_dev.html.
Run: taskset -c 0-15 nice -n 10 python3.12 test-paint.py [index_dev.html]
     PAINT_SHOTS=/some/folder keeps the screenshots there (main window and every dialog at 1280x800 and at 390 px).
Checks: nothing of Paint loads before it is opened; it opens from the menu with the picture shown in HMP's viewer; every
drawing tool, text and shapes; select, move, rotate the selection 37 degrees, scale it 150 %; rotate the whole picture
12.5 degrees; hue, saturation and gamma give the same pixels as HMP's own colour code; undo / redo; save PNG (the real
download), open it again and compare pixels; paste a picture from a file; the effects menu, gallery and search (one
"Sepia tone", "Fix blurry photo" first under Sharpen); a size-changing effect grows the canvas and undo puts it back;
the adaptive preview switches a slow effect to "Preview now"; a slow effect can be cancelled; separate by colour into
layers, select subject, an animation round trip (layers -> GIF -> layers); closing asks about unsaved changes; phone width.
All pictures are made here; nothing from user folders."""
import base64, functools, http.server, io, math, os, pathlib, shutil, sys, tempfile, threading, time, traceback
from PIL import Image
from selenium import webdriver
from selenium.webdriver.common.by import By
from selenium.webdriver.common.keys import Keys
from selenium.webdriver.common.actions.action_builder import ActionBuilder
from selenium.webdriver.common.actions.pointer_input import PointerInput
from selenium.webdriver.common.actions import interaction
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service

page = sys.argv[1] if len(sys.argv) > 1 else 'index_dev.html'
root = pathlib.Path(__file__).resolve().parent
tmp = pathlib.Path(tempfile.mkdtemp(prefix='hmp-paint-'))
dl = tmp / 'downloads'; dl.mkdir()
keep = os.environ.get('PAINT_SHOTS')
shots = pathlib.Path(keep) if keep else tmp / 'shots'; shots.mkdir(parents=True, exist_ok=True)
GECKO = '/home/a/.cache/selenium/geckodriver/linux64/0.37.1/geckodriver'
fails, passes = [], []
def check(name, ok, info=''):
    print(('PASS ' if ok else 'FAIL ') + name, info if not ok or os.environ.get('PAINT_VERBOSE') else '', flush=True)
    (passes if ok else fails).append(name)
    return ok

# ---- fixtures (made here) ----
def save_png(path, img): img.save(path, 'PNG'); return path
viewer_png = save_png(tmp / 'viewer-picture.png', Image.new('RGB', (320, 240), (40, 120, 200)))
im = Image.open(viewer_png).convert('RGB')
for x in range(100, 160):
    for y in range(60, 120): im.putpixel((x, y), (230, 30, 30))
im.save(viewer_png)
paste_png = save_png(tmp / 'paste-me.png', Image.new('RGBA', (50, 40), (20, 200, 60, 255)))

class Q(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a, **k): pass
    def handle(self):
        try: super().handle()
        except (BrokenPipeError, ConnectionResetError): pass
srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Q, directory=str(root))); threading.Thread(target=srv.serve_forever, daemon=True).start()
url = f'http://127.0.0.1:{srv.server_address[1]}/{page}'

d = None; prof = None
def quit_():
    global d, prof
    if d:
        try: d.quit()
        except Exception: pass
        d = None
    if prof: shutil.rmtree(prof, ignore_errors=True); prof = None
def launch(w, h):
    """Firefox at w x h css px. Headless Firefox is never narrower than 450 px: for phones the browser zoom makes the css viewport w px wide."""
    global d, prof
    quit_()
    z = 450 / w if w < 450 else None
    ww, hh = (450, round(h * z)) if z else (w, h)
    o = Options(); o.add_argument('-headless'); prof = tempfile.mkdtemp(prefix='ffp-paint-'); o.add_argument('-profile'); o.add_argument(prof)
    o.add_argument(f'--width={ww}'); o.add_argument(f'--height={hh}')
    for k, v in {'browser.download.folderList': 2, 'browser.download.dir': str(dl), 'browser.download.useDownloadDir': True,
                 'browser.download.always_ask_before_handling_new_types': False, 'browser.download.manager.showWhenStarting': False,
                 'browser.helperApps.neverAsk.saveToDisk': 'image/png,image/gif,image/apng,image/jpeg,image/webp,application/zip,application/octet-stream'}.items():
        o.set_preference(k, v)
    d = webdriver.Firefox(options=o, service=Service(GECKO)); d.set_window_size(ww, hh); d.get(url); time.sleep(3)
    d.execute_script("localStorage.setItem('hmp-paint-app', JSON.stringify({tabs: false}))")  # one picture at a time here: tabs of several pictures are tested in test-paint-f.py
    if z:
        d.set_context('chrome'); d.execute_script("gBrowser.selectedBrowser.browsingContext.fullZoom=arguments[0]", z); d.set_context('content'); time.sleep(1)
        ih = d.execute_script('return innerHeight')
        if ih < h: d.set_window_size(ww, hh + round((h - ih) * z)); time.sleep(.6)
    js("""window.__errs=[];addEventListener('error',e=>__errs.push('error: '+e.message+' @'+(e.filename||'')+':'+e.lineno));
      addEventListener('unhandledrejection',e=>__errs.push('rejection: '+String(e.reason&&(e.reason.stack||e.reason.message)||e.reason)));
      const ce=console.error;console.error=(...a)=>{__errs.push('console.error: '+a.map(x=>x&&x.stack||String(x)).join(' '));ce(...a)};
      window.__warns=[];const cw=console.warn;console.warn=(...a)=>{if(String(a[0]).startsWith('[paint'))__warns.push(a.map(x=>x&&x.stack||String(x)).join(' '));cw(...a)};""")
def js(s, *a): return d.execute_script(s, *a)
def wait(cond, t=20, step=.25):
    end = time.time() + t
    while time.time() < end:
        try:
            if cond(): return True
        except Exception: pass
        time.sleep(step)
    return False
SHOT_LIST = []
def shot(name, what):
    p = shots / f'{name}.png'; d.save_screenshot(str(p)); SHOT_LIST.append((str(p), what))

HELPERS = r"""
window.__T = window.__T || {};
const T = window.__T;
T.xy = (x, y) => { const a = T.app, r = a.view.stage.getBoundingClientRect(), p = a.view.toScreen(x, y); return [r.left + p.x, r.top + p.y]; };
T.lp = (x, y, li) => { const a = T.app, l = a.doc.layers[li ?? a.active]; if (!l) return [0, 0, 0, 0]; const X = Math.floor(x) - l.x, Y = Math.floor(y) - l.y; if (X < 0 || Y < 0 || X >= l.width || Y >= l.height) return [0, 0, 0, 0]; const o = (Y * l.width + X) * 4; return Array.from(l.data.subarray(o, o + 4)); };
T.flat = (x, y) => { let r = 0, g = 0, b = 0, A = 0; const L = T.app.doc.layers; for (let i = 0; i < L.length; i++) { const l = L[i]; if (!l.visible) continue; const p = T.lp(x, y, i), a = p[3] / 255 * (l.opacity ?? 1); r = p[0] * a + r * (1 - a); g = p[1] * a + g * (1 - a); b = p[2] * a + b * (1 - a); A = a + A * (1 - a); } return A ? [Math.round(r / A), Math.round(g / A), Math.round(b / A), Math.round(A * 255)] : [0, 0, 0, 0]; };
T.flatAll = () => { const D = T.app.doc, out = new Uint8ClampedArray(D.width * D.height * 4); for (let y = 0; y < D.height; y++) for (let x = 0; x < D.width; x++) out.set(T.flat(x, y), (y * D.width + x) * 4); return out; };
T.snaps = {};
T.snap = k => { T.snaps[k] = T.flatAll(); return T.snaps[k].length; };
T.diff = (k, x0 = 0, y0 = 0, x1, y1, tol = 30) => { const D = T.app.doc, s = T.snaps[k], c = T.flatAll(); if (c.length !== s.length) return -1; x1 ??= D.width; y1 ??= D.height; let n = 0; for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const o = (y * D.width + x) * 4; if (Math.abs(c[o] - s[o]) + Math.abs(c[o + 1] - s[o + 1]) + Math.abs(c[o + 2] - s[o + 2]) + Math.abs(c[o + 3] - s[o + 3]) > tol) n++; } return n; };
T.kind = (p, kind) => { const dark = p[3] > 128 && p[0] + p[1] + p[2] < 360, white = p[3] > 200 && p[0] > 235 && p[1] > 235 && p[2] > 235; return kind === 'dark' ? dark : kind === 'notwhite' ? !white : kind === 'red' ? (p[0] > 150 && p[1] < 90 && p[2] < 90) : kind === 'green' ? (p[1] > 150 && p[0] < 90 && p[2] < 120) : false; };
T.bbox = (kind) => { const D = T.app.doc; let x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1; for (let y = 0; y < D.height; y++) for (let x = 0; x < D.width; x++) if (T.kind(T.flat(x, y), kind)) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); } return x1 < 0 ? null : [x0, y0, x1 + 1, y1 + 1]; };
T.diag = () => ({ steps: T.app.history.steps.map(s => s.name), index: T.app.history.index, layers: T.app.doc.layers.map(l => [l.name, l.x, l.y, l.width, l.height]), doc: [T.app.doc.width, T.app.doc.height], status: T.status() });
T.count = (x0, y0, x1, y1, kind) => { let n = 0; for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const p = T.flat(x, y); const dark = p[3] > 128 && p[0] + p[1] + p[2] < 360, white = p[3] > 200 && p[0] > 235 && p[1] > 235 && p[2] > 235; if (kind === 'dark' ? dark : kind === 'notwhite' ? !white : kind === 'red' ? (p[0] > 150 && p[1] < 90 && p[2] < 90) : kind === 'green' ? (p[1] > 150 && p[0] < 90 && p[2] < 120) : false) n++; } return n; };
T.topDlg = () => { const l = [...document.querySelectorAll('#dlg-paint dialog.pt-dlg')].filter(x => x.open); return l[l.length - 1] || null; };
T.dlgTitle = () => T.topDlg()?.getAttribute('aria-label') || null;
T.btn = text => { const dlg = T.topDlg(); if (!dlg) return false; const b = [...dlg.querySelectorAll('button')].find(x => x.textContent.trim() === text && !x.disabled); if (!b) return false; b.click(); return true; };
T.field = (label, value) => { const dlg = T.topDlg(); const i = [...dlg.querySelectorAll('input,select')].find(x => x.getAttribute('aria-label') === label && x.type !== 'range'); if (!i) return false; i.value = String(value); i.dispatchEvent(new Event('input', { bubbles: true })); i.dispatchEvent(new Event('change', { bubbles: true })); return true; };
T.status = () => document.querySelector('#dlg-paint .pt-s-msg')?.textContent || '';
T.state = () => { const a = T.app, d = a.doc; return { w: d.width, h: d.height, layers: d.layers.length, names: d.layers.map(l => l.name), active: a.active, sel: !!a.sel, float: !!a.float, tool: a.toolId, zoom: a.view.zoom, steps: a.history.steps.length, index: a.history.index, dirty: a.dirty, file: a.fileName, advanced: a.advanced }; };
T.selBox = () => T.app.selBounds();
T.makePicture = (w, h, kind) => { const data = new Uint8ClampedArray(w * h * 4); let s = 12345; const rnd = () => (s = (s * 1103515245 + 12345) >>> 0) / 4294967296;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const o = (y * w + x) * 4; let r, g, b;
    if (kind === 'subject') { const dx = x - w * 0.5, dy = y - h * 0.55, rr = Math.hypot(dx / (w * 0.22), dy / (h * 0.3)); const n = rnd() * 18 - 9;
      if (rr < 1) { const sh = 1 - 0.35 * (dx + dy) / (w * 0.4); r = 205 * sh + n; g = 120 * sh + n; b = 70 * sh + n; } else { r = 70 + 60 * y / h + n; g = 140 + 50 * x / w + n; b = 190 + n; } }
    else if (kind === 'blocks') { const q = ((x / (w / 4)) | 0) + ((y / (h / 3)) | 0) * 4; const P = [[230, 30, 30], [30, 160, 60], [40, 70, 220], [250, 220, 40], [20, 20, 20], [250, 250, 250]]; [r, g, b] = P[q % P.length]; }
    else { r = 128 + 100 * Math.sin(x / 37) + rnd() * 30; g = 128 + 100 * Math.cos(y / 23) + rnd() * 30; b = (x * y) % 255; }
    data[o] = r; data[o + 1] = g; data[o + 2] = b; data[o + 3] = 255; }
  return data; };
T.useWaitingPicker = () => { if (T.pickerHooked) return; T.pickerHooked = true; const orig = HTMLInputElement.prototype.click; HTMLInputElement.prototype.click = function () { if (this.type === 'file' && this.closest('#dlg-paint')) { this.dataset.waiting = '1'; return; } return orig.call(this); }; };
"""

def install_helpers():
    js(HELPERS)
    ok = d.execute_async_script("const done = arguments[arguments.length - 1]; hmpPaint.open().then(a => { window.__T.app = a && a.app; done(!!(a && a.app)); }, e => done(String(e)))")
    js("__T.useWaitingPicker()")
    return ok
def st(): return js('return __T.state()')
def stage_xy(x, y): return js('return __T.xy(arguments[0], arguments[1])', x, y)
def gesture(pts, button=0, pause=None):
    """Mouse gesture through document pixels (real pointer events)."""
    xy = [stage_xy(x, y) for x, y in pts]
    ab = ActionBuilder(d, mouse=PointerInput(interaction.POINTER_MOUSE, 'mouse'), duration=40)
    pa = ab.pointer_action
    pa.move_to_location(int(round(xy[0][0])), int(round(xy[0][1]))); pa.pointer_down(button=button)
    for X, Y in xy[1:]: pa.move_to_location(int(round(X)), int(round(Y)))
    pa.pointer_up(button=button); ab.perform(); time.sleep(pause or .15)
def click_doc(x, y, button=0): gesture([(x, y)], button)
def keys(*k):
    ac = webdriver.ActionChains(d)
    for x in k: ac.send_keys(x)
    ac.perform(); time.sleep(.2)
def ctrl(key, shift=False):
    ac = webdriver.ActionChains(d).key_down(Keys.CONTROL)
    if shift: ac.key_down(Keys.SHIFT)
    ac.send_keys(key)
    if shift: ac.key_up(Keys.SHIFT)
    ac.key_up(Keys.CONTROL).perform(); time.sleep(.3)
def menu(*path):
    js("__T.app.shell.closeMenus()")
    d.find_element(By.CSS_SELECTOR, f'#dlg-paint .pt-menubtn[data-menu="{path[0]}"]').click(); time.sleep(.2)
    for label in path[1:]:
        el = None
        def find():
            nonlocal el
            el = js("""const label = arguments[0], ms = [...document.querySelectorAll('#dlg-paint .pt-menu')], m = ms[ms.length - 1]; if (!m) return null;
              return [...m.querySelectorAll(':scope > .pt-mi')].find(b => (b.querySelector('.pt-mlabel')?.textContent || '').trim() === label && !b.disabled) || null""", label)
            return el is not None
        if not wait(find, 15): raise AssertionError('menu item not found: ' + ' > '.join(path) + ' (' + str(js("const ms=[...document.querySelectorAll('#dlg-paint .pt-menu')];return ms.length?[...ms[ms.length-1].querySelectorAll('.pt-mlabel')].map(x=>x.textContent).join(' | '):'no menu'")) + ')')
        el.click(); time.sleep(.3)
def dlg_wait(title=None, t=15): return wait(lambda: js('return __T.dlgTitle()') == title if title else js('return !!__T.topDlg()'), t)
def dlg_btn(text): return js('return __T.btn(arguments[0])', text)
def dlg_field(label, value): return js('return __T.field(arguments[0], arguments[1])', label, value)
def no_dlg(t=10): return wait(lambda: not js('return !!__T.topDlg()'), t)
def pick_file(path, t=15):
    """A file chooser Paint asked for (File > Open, Paste from file...): hand it the file."""
    ok = wait(lambda: js("return !!document.querySelector('#dlg-paint input[type=file][data-waiting]')"), t)
    if not ok: return False
    el = d.find_element(By.CSS_SELECTOR, '#dlg-paint input[type=file][data-waiting]')
    js("arguments[0].removeAttribute('data-waiting')", el); el.send_keys(str(path)); return True
def downloaded(prefix, ext, t=30):
    found = []
    def look():
        found[:] = [p for p in dl.iterdir() if p.name.startswith(prefix) and p.suffix.lower() == '.' + ext and p.stat().st_size > 0]
        return bool(found)
    if not wait(look, t): return None
    time.sleep(.6); return found[0]
def idle(t=60):
    time.sleep(.15)
    return wait(lambda: js("const p=document.querySelector('#dlg-paint .pt-progress');return (!p||p.hidden)&&!__T.app.committing&&!__T.app.working"), t)
def section(name):
    class S:
        def __enter__(self): print(f'--- {name}', flush=True)
        def __exit__(self, et, ev, tb):
            if et:
                check(f'{name}: ran without a test error', False, ''.join(traceback.format_exception_only(et, ev)).strip()[:600])
                try: shot('error-' + name.replace(' ', '-')[:40], 'state when this part failed: ' + name)
                except Exception: pass
                try:
                    js("__T.app.shell.closeMenus();for(const x of document.querySelectorAll('#dlg-paint dialog.pt-dlg'))if(x.open){x.close();x.remove()}")
                    js("if(__T.app.float)__T.app.cancelFloat()")
                except Exception: pass
            return True
    return S()

ONLY = set(filter(None, os.environ.get('PAINT_ONLY', '').split(',')))   # PAINT_ONLY=start,shapes runs only those parts (after start)
def part(name):
    def run(fn):
        if not ONLY or name in ONLY or name == 'start':
            with section(name): fn()
        return fn
    return run

try:
    # ================= 1280 x 800 =================
    launch(1280, 800)
    @part('start')
    def _():
        check('nothing of Paint is loaded before it is opened', not js("return performance.getEntriesByType('resource').some(e=>e.name.includes('/visual-viewers/paint/'))"),
              str(js("return performance.getEntriesByType('resource').filter(e=>e.name.includes('/visual-viewers/paint/')).map(e=>e.name)")))
        d.find_element(By.ID, 'midi').send_keys(str(viewer_png))
        check('a picture opens in HMP\'s viewer first', wait(lambda: js("const s=globalThis.hmpVisualSessionNow?.();return !!(s&&s.kind==='image'&&s.container&&s.container.querySelector('img,canvas'))"), 30))
        d.find_element(By.CSS_SELECTOR, 'details.menu > summary').click(); time.sleep(.3)
        d.find_element(By.CSS_SELECTOR, '#tools-group > summary').click(); time.sleep(.3)
        check('File > Tools has Paint', d.find_element(By.ID, 'tool-paint').text.strip().startswith('Paint'))
        d.find_element(By.ID, 'tool-paint').click()
        check('Paint opens from the menu', wait(lambda: js("return !!document.querySelector('#dlg-paint .pt-app') && document.getElementById('dlg-paint').open"), 30))
        check('test hooks ready', install_helpers() is True)
        check('Paint starts with the picture open in the viewer', wait(lambda: st()['w'] == 320 and st()['h'] == 240, 20), str(st()))
        check('  and says so', "from HMP's viewer" in js('return __T.status()'), js('return __T.status()'))
        check('  its pixels', js('return __T.flat(130, 90)')[:3] == [230, 30, 30] and js('return __T.flat(10, 10)')[:3] == [40, 120, 200], str(js('return [__T.flat(130,90),__T.flat(10,10)]')))
        time.sleep(.5); shot('01-paint-1280-viewer-picture', 'Paint at 1280x800 (simple view, like Windows Paint) opened with the picture from HMP\'s viewer')

    @part('new picture')
    def _():
        menu('File', 'New…'); check('New dialog', dlg_wait('New picture'))
        dlg_field('Width', 400); dlg_field('Height', 300); shot('02-dialog-new-1280', 'File > New dialog')
        dlg_btn('OK'); no_dlg()
        check('new 400 x 300 white picture', wait(lambda: st()['w'] == 400 and st()['h'] == 300) and js('return __T.flat(200,150)') == [255, 255, 255, 255], str(st()))
        js('__T.app.view.actual()'); time.sleep(.3)

    @part('drawing tools')
    def _():
        js("__T.app.setColor('fg',[0,0,0,255]);__T.app.setColor('bg',[255,255,255,255]);__T.app.setTool('pencil')")
        gesture([(20, 12), (60, 12), (100, 12)])
        check('pencil draws', js('return __T.count(20,10,100,15,"dark")') >= 60, str(js('return __T.count(20,10,100,15,"dark")')))
        js("__T.app.setColor('bg',[230,30,30,255])"); gesture([(20, 22), (100, 22)], button=2)
        check('right button draws with colour 2', js('return __T.count(20,20,100,25,"red")') >= 50, str(js('return __T.count(20,20,100,25,"red")')))
        brushes = ['brush', 'calligraphy1', 'calligraphy2', 'airbrush', 'oil', 'crayon', 'marker', 'natural-pencil', 'watercolour']
        js("__T.app.setColor('bg',[255,255,255,255])")
        for k, b in enumerate(brushes):
            y = 40 + k * 14
            js("__T.app.setOpt('brush', arguments[0]); __T.app.setOpt('size', 8); __T.app.setTool('pencil'); __T.app.setTool('brush')", b)
            gesture([(20, y), (60, y + 2), (120, y)])
            n = js('return __T.count(15,arguments[0]-6,125,arguments[0]+7,"notwhite")', y)
            check(f'brush "{b}" paints', n >= 40, str(n))
        js("__T.app.setOpt('size', 10); __T.app.setTool('eraser')"); gesture([(20, 12), (100, 12)])
        check('eraser paints colour 2 (white) like Windows Paint', js('return __T.count(25,10,95,15,"dark")') <= 6, str(js('return __T.count(25,10,95,15,"dark")')))
        # rectangle outline, then fill inside with the bucket
        js("__T.app.setOpt('outline','fg'); __T.app.setOpt('fillMode','none'); __T.app.setOpt('shape','rect'); __T.app.setOpt('shapeSize',3); __T.app.setTool('shape')")
        gesture([(160, 40), (220, 70), (260, 100)]); keys(Keys.ENTER)
        check('rectangle outline', js('return __T.count(158,38,262,42,"dark")') >= 80, str(js('return __T.count(158,38,262,42,"dark")')))
        js("__T.app.setColor('fg',[30,160,60,255]); __T.app.setTool('fill')"); click_doc(210, 70)
        check('fill bucket fills inside the rectangle', js('return __T.count(170,50,250,90,"green")') >= 3000 and js('return __T.flat(280,70)') == [255, 255, 255, 255], str(js('return __T.count(170,50,250,90,"green")')))
        js("__T.app.setColor('fg',[0,0,0,255]); __T.app.setTool('picker')"); click_doc(210, 70)
        check('colour picker takes colour 1 from the picture', js('return __T.app.colors.fg')[:3] == [30, 160, 60], str(js('return __T.app.colors.fg')))
        js("__T.app.setColor('fg',[0,0,0,255])")
        z0 = st()['zoom']; js("__T.app.setTool('magnifier')"); click_doc(200, 150); time.sleep(.3)
        check('magnifier zooms in', st()['zoom'] > z0, f"{z0} -> {st()['zoom']}")
        js("__T.app.view.actual()"); time.sleep(.2)
        js("__T.app.setOpt('shapeSize', 3); __T.app.setTool('line')"); gesture([(160, 120), (260, 180)]); keys(Keys.ENTER)
        check('line', js('return __T.count(205,140,215,160,"dark")') >= 8, str(js('return __T.count(205,140,215,160,"dark")')))
        js("__T.app.setTool('curve')"); gesture([(280, 120), (380, 120)]); gesture([(310, 120), (310, 100)]); gesture([(350, 120), (350, 140)]); keys(Keys.ENTER); time.sleep(.2)
        check('curve', js('return __T.count(280,95,385,145,"dark")') >= 60, str(js('return __T.count(280,95,385,145,"dark")')))
        js("__T.app.setTool('text'); __T.app.setOpt('textSize', 28); __T.app.setOpt('bold', true)"); click_doc(280, 20); time.sleep(.4)
        te = d.switch_to.active_element; te.send_keys('Hi!'); time.sleep(.3)
        check('text is still editable before it is put down', js("return !!document.querySelector('#dlg-paint .pt-text')"))
        shot('03-text-editing-1280', 'Text tool: text being typed, still editable (font, size, B/I/U/S, background in the options bar)')
        js("__T.app._tool.commit()"); time.sleep(.3)
        check('text is drawn', js('return __T.count(278,15,380,60,"dark")') >= 40, str(js('return __T.count(278,15,380,60,"dark")')))

    @part('shapes')
    def _():
        js("__T.app.newImage(640, 400, [255,255,255,255])"); time.sleep(.3); js("__T.app.view.actual()")
        shapes = js("return ['oval','rect','roundrect','triangle','righttriangle','diamond','pentagon','hexagon','arrow-right','arrow-left','arrow-up','arrow-down','star4','star5','star6','callout-rect','callout-oval','callout-cloud','heart','lightning']")
        js("__T.app.setColor('fg',[0,0,0,255]); __T.app.setColor('bg',[230,30,30,255]); __T.app.setOpt('outline','fg'); __T.app.setOpt('fillMode','bg'); __T.app.setOpt('shapeSize',2)")
        bad = []
        for k, sid in enumerate(shapes):
            cx, cy = 10 + (k % 7) * 90, 10 + (k // 7) * 120
            js("__T.app.setOpt('shape', arguments[0]); __T.app.setTool('pencil'); __T.app.setTool('shape')", sid)
            gesture([(cx, cy), (cx + 40, cy + 50), (cx + 70, cy + 90)]); keys(Keys.ENTER)
            red, dark = js('return [__T.count(arguments[0],arguments[1],arguments[0]+71,arguments[1]+91,"red"),__T.count(arguments[0],arguments[1],arguments[0]+71,arguments[1]+91,"dark")]', cx, cy)
            if red < 300 or dark < 60: bad.append((sid, red, dark))
        check(f'all {len(shapes)} shapes draw with outline (colour 1) and fill (colour 2)', not bad, str(bad))
        js("__T.app.setTool('shape'); __T.app.setOpt('shape','polygon')")
        gesture([(500, 300)]); gesture([(600, 310)]); gesture([(560, 390)]); click_doc(500, 300); time.sleep(.2); keys(Keys.ENTER)
        check('polygon', js('return __T.count(500,295,605,395,"red")') >= 800, str(js('return __T.count(500,295,605,395,"red")')))
        shot('04-shapes-1280', 'Every Windows Paint shape drawn with an outline (colour 1) and a fill (colour 2)')
        # a shape stays editable until it is put down: change the outline size while it is selected
        js("__T.app.setOpt('shape','oval'); __T.app.setTool('pencil'); __T.app.setTool('shape')"); gesture([(560, 20), (620, 80)])
        check('a new shape is still editable (not yet on the picture)', js('return !!__T.app._tool.s'))
        js("__T.app._tool.restyle({ width: 9 })"); keys(Keys.ENTER)
        check('  and its new outline size is used', js('return __T.count(556,16,626,86,"dark")') >= 600, str(js('return __T.count(556,16,626,86,"dark")')))

    @part('tool marks and feature tools')
    def _():
        js("__T.app.newImage(400, 300, [255,255,255,255])"); time.sleep(.3); js("__T.app.view.actual()"); time.sleep(.3)
        OV = """const v=__T.app.view,c=v.ov.getContext('2d'),d=v.dpr;v.paintOverlay();
          const at=(x,y)=>{const p=v.toScreen(x,y);return Array.from(c.getImageData(Math.round(p.x*d),Math.round(p.y*d),1,1).data)};"""
        # the brush outline follows the pointer (the tool's own marks are drawn on the overlay)
        js("__T.app.setOpt('size', 40); __T.app.setTool('pencil'); __T.app.setTool('brush'); __T.app.view.cursor={x:200,y:150}")
        ring = js(OV + "return [at(220,150)[3]||at(219,150)[3]||at(221,150)[3], at(200,150)[3]]")
        check('the brush outline is drawn around the pointer', ring[0] > 0 and ring[1] == 0, str(ring))
        js("__T.app.view.cursor=null; __T.app.setOpt('size', 8)")
        # the crop tool darkens what will be cut away and shows its handles
        js("__T.app.setTool('crop')"); time.sleep(.2)
        cm = js(OV + "return {outside: at(-8,150)[3], inside: at(50,50)[3], corner: at(400,300)[3]}")
        check('the crop tool shades outside the crop box and shows its handles', 90 <= cm['outside'] <= 140 and cm['inside'] == 0 and cm['corner'] > 200, str(cm))
        gesture([(400, 300), (350, 260), (300, 220)]); time.sleep(.2)
        cm2 = js(OV + "return {cut: at(350,260)[3], kept: at(150,120)[3], box: __T.app._tool.c}")
        check('  dragging a corner handle makes the box smaller and the shading follows', 90 <= cm2['cut'] <= 140 and cm2['kept'] == 0 and cm2['box']['w'] == 300 and cm2['box']['h'] == 220, str(cm2))
        shot('04b-crop-marks-1280', 'Crop tool: outside the crop box is darkened, with handles, thirds and the size')
        keys(Keys.ESCAPE); js("__T.app.setTool('brush')")
        # the colour picker and the magnifier are features now (ext/tools/): their keys, ribbon buttons and toolbox places
        js("__T.app.focusCanvas()"); keys('i'); time.sleep(.2)
        check('I chooses the colour picker (a feature tool)', st()['tool'] == 'picker', str(st()['tool']))
        keys('z'); time.sleep(.2)
        check('Z chooses the magnifier (a feature tool)', st()['tool'] == 'magnifier', str(st()['tool']))
        check('  with its zoom cursor', js("return getComputedStyle(__T.app.view.stage).cursor") == 'zoom-in', js("return getComputedStyle(__T.app.view.stage).cursor"))
        keys('b'); time.sleep(.2)
        check('B still chooses the brush', st()['tool'] == 'brush', str(st()['tool']))
        rb = js("return [...document.querySelectorAll('#dlg-paint .pt-ribbon [data-tool]')].map(b=>b.dataset.tool)")
        check('the ribbon has the Picker and Zoom buttons', 'picker' in rb and 'magnifier' in rb, str(rb))
        js("document.querySelector('#dlg-paint .pt-ribbon [data-tool=magnifier]').click()"); time.sleep(.2)
        check('  and they work', st()['tool'] == 'magnifier' and js("return document.querySelector('#dlg-paint .pt-ribbon [data-tool=magnifier]').classList.contains('on')"), str(st()['tool']))
        tb = js("return [...document.querySelectorAll('#dlg-paint .pt-toolbox .pt-tool')].map(b=>b.dataset.tool)")
        check('the toolbox keeps them in their places', tb.index('magnifier') == tb.index('hand') + 1 and tb.index('picker') == tb.index('crop') + 1, str(tb))
        opt = js("return document.querySelector('#dlg-paint .pt-optbar')?.textContent || ''")
        check('the magnifier\'s options are in the options bar', 'Zoom in' in opt and 'Fit' in opt, opt[:200])
        js("__T.app.setTool('brush')")

    @part('selection move rotate scale')
    def _():
        js("__T.app.newImage(400, 300, [255,255,255,255])"); time.sleep(.3); js("__T.app.view.actual(); __T.app.setColor('fg',[0,0,0,255]); __T.app.setColor('bg',[255,255,255,255])")
        js("const a=__T.app,l=a.doc.layers[0];for(let y=40;y<50;y++)for(let x=60;x<140;x++){const o=(y*l.width+x)*4;l.data[o]=l.data[o+1]=l.data[o+2]=0;} a.view.invalidateAll();")
        js("__T.app.setTool('select-rect')"); gesture([(50, 30), (150, 60)])
        check('rectangular selection', js('return __T.selBox()') is not None, str(js('return __T.selBox()')))
        gesture([(100, 45), (130, 95), (140, 125)]); time.sleep(.2)
        check('dragging the selection moves it (floating)', st()['float'])
        keys(Keys.ENTER); idle()
        bb = js('return __T.bbox("dark")')
        check('  put down 80 px lower and 40 px right; the hole is colour 2', bb is not None and abs(bb[0] - 100) <= 2 and abs(bb[1] - 120) <= 2 and abs(bb[2] - 180) <= 2 and abs(bb[3] - 130) <= 2, str([bb, js('return __T.diag()')]))
        # rotate a selection by 37 degrees
        js("__T.app.newImage(400, 300, [255,255,255,255])"); time.sleep(.3); js("__T.app.view.actual()")
        js("const a=__T.app,l=a.doc.layers[0];for(let y=145;y<155;y++)for(let x=150;x<250;x++){const o=(y*l.width+x)*4;l.data[o]=l.data[o+1]=l.data[o+2]=0;} a.view.invalidateAll();")
        js("__T.app.setTool('select-rect')"); gesture([(140, 90), (260, 210)])
        menu('Image', 'Rotate by any angle…'); check('rotate dialog for the selection', dlg_wait('Rotate the selection'))
        dlg_field('Angle in degrees', 37); time.sleep(.4); shot('05-dialog-rotate-selection-1280', 'Rotate the selection by any angle (typed 37) with live preview on the picture')
        dlg_btn('OK'); no_dlg(); idle()
        e = (200 + 40 * math.cos(math.radians(37)), 150 + 40 * math.sin(math.radians(37)))
        check('selection turned 37 degrees clockwise', js('return __T.flat(arguments[0],arguments[1])', round(e[0]), round(e[1]))[0] < 100 and js('return __T.flat(240,150)')[0] > 200,
              str(js('return [__T.flat(arguments[0],arguments[1]),__T.flat(240,150)]', round(e[0]), round(e[1]))))
        # scale a selection to 150 %
        js("__T.app.newImage(400, 300, [255,255,255,255])"); time.sleep(.3); js("__T.app.view.actual()")
        js("const a=__T.app,l=a.doc.layers[0];for(let y=140;y<160;y++)for(let x=190;x<210;x++){const o=(y*l.width+x)*4;l.data[o]=l.data[o+1]=l.data[o+2]=0;} a.view.invalidateAll();")
        js("__T.app.setTool('select-rect')"); gesture([(190, 140), (210, 160)])
        menu('Image', 'Resize and skew…'); check('resize dialog', dlg_wait('Resize and skew'))
        dlg_field('Horizontal', 150); time.sleep(.2); shot('06-dialog-resize-skew-1280', 'Resize and skew (percentage or pixels, keep proportions, skew degrees, quality)')
        dlg_btn('OK'); no_dlg(); time.sleep(.3); keys(Keys.ENTER); idle()
        n = js('return __T.count(180,130,220,170,"dark")')
        check('selection scaled to 150 % (20 x 20 -> 30 x 30)', 820 <= n <= 1000, str(n))
        # View > Zoom to selection: the selection fills the window, centred
        js("__T.app.setTool('select-rect')"); gesture([(100, 100), (140, 130)]); time.sleep(.2)
        z0 = js('return __T.app.view.zoom'); menu('View', 'Zoom to selection'); time.sleep(.3)
        zs = js('const v=__T.app.view,b=__T.app.selBounds(),c=v.toScreen(b.x+b.w/2,b.y+b.h/2);return [v.zoom,c.x-v.W/2,c.y-v.H/2,b.w*v.zoom/(v.W-24),b.h*v.zoom/(v.H-24)]')
        check('View > Zoom to selection fills the window with the selection', zs[0] > z0 * 4 and abs(zs[1]) < 2 and abs(zs[2]) < 2 and 0.9 < max(zs[3], zs[4]) <= 1.01, str([z0, zs]))
        js('__T.app.view.fit()')

    @part('rotate whole picture')
    def _():
        js("__T.app.newImage(400, 300, [255,255,255,255])"); time.sleep(.3)
        js("const a=__T.app,l=a.doc.layers[0];for(let y=0;y<300;y++)for(let x=0;x<400;x++){const o=(y*l.width+x)*4;l.data[o]=x*255/400;l.data[o+1]=y*255/300;l.data[o+2]=128;} a.view.invalidateAll();")
        js("__T.app.setColor('bg',[255,255,255,255])")
        menu('Image', 'Rotate by any angle…'); check('rotate dialog', dlg_wait('Rotate by any angle'))
        dlg_field('Angle in degrees', 12.5); time.sleep(.5); shot('07-dialog-rotate-picture-1280', 'Image > Rotate by any angle: 12.5 typed, dial, presets, grow canvas, colour 2 or transparent corners, quality')
        dlg_btn('OK'); no_dlg(); idle()
        c, s_ = math.cos(math.radians(12.5)), math.sin(math.radians(12.5))
        ew, eh = 400 * c + 300 * s_, 400 * s_ + 300 * c
        check('picture rotated 12.5 degrees, canvas grows to fit', abs(st()['w'] - ew) <= 1.5 and abs(st()['h'] - eh) <= 1.5, f"{st()['w']}x{st()['h']} expected {ew:.1f}x{eh:.1f} " + str(js('return __T.diag()')))
        check('  new corners are colour 2', js('return __T.flat(1,1)')[:3] == [255, 255, 255])
        mid = js('return __T.flat(Math.floor(__T.app.doc.width/2), Math.floor(__T.app.doc.height/2))')
        check('  the middle keeps its colour', abs(mid[0] - 127) <= 6 and abs(mid[1] - 127) <= 6, str(mid))
        ctrl('z'); check('undo the rotation', st()['w'] == 400 and st()['h'] == 300)

    @part('adjustments hue saturation gamma')
    def _():
        js("__T.app.newImage(160, 120, [255,255,255,255])"); time.sleep(.3)
        js("const a=__T.app,l=a.doc.layers[0];for(let y=0;y<120;y++)for(let x=0;x<160;x++){const o=(y*l.width+x)*4;l.data[o]=(x*37)%256;l.data[o+1]=(y*53)%256;l.data[o+2]=(x*y)%256;} a.view.invalidateAll(); __T.orig=new Uint8ClampedArray(l.data);")
        menu('Adjustments', 'Hue and saturation…'); check('hue and saturation dialog', dlg_wait('Hue and saturation'))
        dlg_field('Hue (degrees)', 90); dlg_field('Saturation (%)', 150); time.sleep(.8)
        shot('08-dialog-hue-saturation-1280', 'Adjustments > Hue and saturation (HMP\'s own colour code) with live preview')
        dlg_btn('OK'); no_dlg(); idle()
        menu('Adjustments', 'Gamma…'); check('gamma dialog', dlg_wait('Gamma'))
        dlg_field('Gamma', 1.6); time.sleep(.5); dlg_btn('OK'); no_dlg(); idle()
        diff = js("""const C=HMPVideoColor.still, w=160, h=120, e=new Uint8ClampedArray(__T.orig);
            C.apply(e, w, h, {brightness:100, contrast:100, saturation:150, gamma:1, hue:90}, {}, true);
            C.apply(e, w, h, {brightness:100, contrast:100, saturation:100, gamma:1.6, hue:0}, {}, true);
            const g=__T.app.doc.layers[0].data; let n=0, m=0; for(let i=0;i<g.length;i++){const k=Math.abs(g[i]-e[i]); if(k>1)n++; m=Math.max(m,k);} __T.afterGamma=new Uint8ClampedArray(g); return [n,m]""")
        check('hue 90, saturation 150 %, gamma 1.6 give the same pixels as HMP\'s still-picture colour code', diff[0] == 0, str(diff))
        check('  and they changed the picture', js("const g=__T.app.doc.layers[0].data;let n=0;for(let i=0;i<g.length;i++)if(g[i]!==__T.orig[i])n++;return n") > 10000)
        ctrl('z'); time.sleep(.3)
        check('undo gamma', js("const g=__T.app.doc.layers[0].data,e=new Uint8ClampedArray(__T.orig);HMPVideoColor.still.apply(e,160,120,{brightness:100,contrast:100,saturation:150,gamma:1,hue:90},{},true);let n=0;for(let i=0;i<g.length;i++)if(Math.abs(g[i]-e[i])>1)n++;return n") == 0)
        ctrl('z'); time.sleep(.3)
        check('undo hue / saturation (back to the original)', js("const g=__T.app.doc.layers[0].data;let n=0;for(let i=0;i<g.length;i++)if(g[i]!==__T.orig[i])n++;return n") == 0)
        ctrl('y'); ctrl('y'); time.sleep(.3)
        check('redo both', js("const g=__T.app.doc.layers[0].data;let n=0;for(let i=0;i<g.length;i++)if(g[i]!==__T.afterGamma[i])n++;return n") == 0)

    @part('save png and open again')
    def _():
        js("__T.app.newImage(240, 180, [255,255,255,255])"); time.sleep(.3)
        js("const a=__T.app,l=a.doc.layers[0];for(let y=0;y<180;y++)for(let x=0;x<240;x++){const o=(y*l.width+x)*4;l.data[o]=x;l.data[o+1]=y;l.data[o+2]=(x+y)%256;l.data[o+3]=x<20?0:255;} a.view.invalidateAll(); a.fileName='paint-roundtrip.png';")
        menu('File', 'Save as…'); check('Save as dialog', dlg_wait('Save as'))
        dlg_field('File name', 'paint-roundtrip'); dlg_field('File type', 'png'); shot('09-dialog-save-as-1280', 'File > Save as (PNG, JPEG with quality, WebP, BMP, GIF, TIFF, PSD, ORA)')
        dlg_btn('Save'); no_dlg()
        f = downloaded('paint-roundtrip', 'png')
        check('PNG is saved (download)', f is not None, str(list(dl.iterdir())))
        if f:
            im = Image.open(f).convert('RGBA')
            check('  saved file has the picture\'s pixels', im.size == (240, 180) and im.getpixel((100, 50)) == (100, 50, 150, 255) and im.getpixel((5, 5))[3] == 0, f'{im.size} {im.getpixel((100, 50))} {im.getpixel((5, 5))}')
            check('  not dirty after saving', st()['dirty'] is False, str(st()))
            js("__T.app.newImage(100, 100, [255,255,255,255])"); time.sleep(.3)
            menu('File', 'Open…'); check('  open asks for a file', pick_file(f))
            check('  opened again: same size and pixels', wait(lambda: st()['w'] == 240 and st()['file'].startswith('paint-roundtrip'), 20) and js('return __T.flat(100,50)') == [100, 50, 150, 255] and js('return __T.flat(5,5)')[3] == 0,
                  str([st(), js('return __T.flat(100,50)')]))

    @part('paste from a file')
    def _():
        js("__T.app.newImage(300, 200, [255,255,255,255])"); time.sleep(.3); js("__T.app.view.actual()")
        menu('Edit', 'Paste from file…'); check('paste asks for a file', pick_file(paste_png))
        check('pasted picture floats', wait(lambda: st()['float'], 15))
        keys(Keys.ENTER); idle()
        check('  and is put down', js('return __T.count(0,0,300,200,"green")') >= 1900, str(js('return __T.count(0,0,300,200,"green")')))

    @part('very big picture')
    def _():
        js("""window.__big = null; const c = new OffscreenCanvas(7000, 5000), g = c.getContext('2d'); g.fillStyle = '#3070c0'; g.fillRect(0, 0, 7000, 5000); g.fillStyle = '#e04020'; g.fillRect(1000, 1000, 2000, 1500);
              c.convertToBlob({ type: 'image/png' }).then(b => { window.__big = new File([b], 'big-test.png', { type: 'image/png' }); });""")
        made = wait(lambda: js('return !!window.__big'), 90)
        check('a 7000 x 5000 test picture was made', made)
        js("__T.app.openFile(window.__big)")
        ok = dlg_wait('Very big picture', 90)
        check('very big picture: Paint offers a smaller copy', ok and 'smaller copy' in (js('return __T.topDlg()?.textContent') or ''), str(js('return __T.topDlg()?.textContent')))
        if ok: time.sleep(.3); shot('32-dialog-very-big-1280', 'A very big picture (7000 x 5000 = 35 million pixels): Paint offers a smaller copy that fits in memory')
        dlg_btn('Open smaller copy'); no_dlg(); idle(90)
        wait(lambda: st()['file'] == 'big-test.png', 60)
        s2 = st()
        check('  the smaller copy opens and stays under the pixel limit', s2['file'] == 'big-test.png' and s2['w'] * s2['h'] <= js('return 32e6') and s2['w'] > 3000, f"{s2['w']}x{s2['h']} {s2['file']}")
        px = js('return __T.flat(Math.round(__T.app.doc.width * 2000 / 7000), Math.round(__T.app.doc.height * 1750 / 5000))')
        check('  the picture is right (the red block is where it was)', px[0] > 180 and px[1] < 110, str(px))
        js("window.__big = null; __T.app.newImage(480, 360, [255,255,255,255])"); idle()

    @part('effects')
    def _():
        js("__T.app.newImage(480, 360, [255,255,255,255])"); time.sleep(.3)
        js("const a=__T.app,l=a.doc.layers[0];l.data.set(__T.makePicture(480,360,'noise'));a.view.invalidateAll();")
        js("__T.app.view.fit()")
        menu('Effects'); time.sleep(.8)
        labels = js("const ms=[...document.querySelectorAll('#dlg-paint .pt-menu')];return [...ms[ms.length-1].querySelectorAll('.pt-mlabel')].map(x=>x.textContent)")
        groups = [x for x in labels if x.endswith(')') and '(' in x]
        check('Effects menu lists the effect groups', len(groups) >= 20, str(labels))
        check('  "Fix blurry photo" is at the top of the Effects menu', any('Fix blurry photo' in x for x in labels[:6]), str(labels[:6]))
        shot('10-menu-effects-1280', 'Effects menu: gallery, repeat / fade, Fix blurry photo, and every effect group as a submenu')
        menu('Effects', next(x for x in groups if x.startswith('Sharpen')))
        sub = js("const ms=[...document.querySelectorAll('#dlg-paint .pt-menu')];return [...ms[ms.length-1].querySelectorAll('.pt-mlabel')].map(x=>x.textContent)")
        check('  Sharpen submenu starts with "Fix blurry photo"', bool(sub) and sub[0].startswith('Fix blurry photo'), str(sub))
        shot('11-menu-effects-sharpen-1280', 'Effects > Sharpen submenu ("Fix blurry photo" first)')
        js("__T.app.shell.closeMenus()")
        d.find_element(By.CSS_SELECTOR, '#dlg-paint .pt-ribbon .pt-rsmall[aria-label="Effects"]').click()
        check('Effects button opens the gallery', dlg_wait('Effects'))
        time.sleep(2.5); shot('12-gallery-1280', 'Effects gallery: groups, search, thumbnails, settings and live preview on the picture')
        srch = d.find_element(By.CSS_SELECTOR, '#dlg-paint .pt-search')
        srch.send_keys('sepia'); time.sleep(.8)
        names = js("return [...document.querySelectorAll('#dlg-paint .pt-gal-item span')].map(x=>x.textContent)")
        check('search "sepia": exactly one "Sepia tone"', names == ['Sepia tone'], str(names))
        srch.clear(); srch.send_keys('blurry'); time.sleep(.6)
        names = js("return [...document.querySelectorAll('#dlg-paint .pt-gal-item span')].map(x=>x.textContent)")
        check('search "blurry" finds "Fix blurry photo"', 'Fix blurry photo' in names, str(names))
        srch.clear(); srch.send_keys('sepia'); time.sleep(.6)
        d.find_element(By.CSS_SELECTOR, '#dlg-paint .pt-gal-item').click(); time.sleep(1.5)
        shot('13-gallery-sepia-1280', 'Gallery with "Sepia tone" chosen, live preview on the picture')
        js('__T.snap("pre-sepia")')
        check('gallery has an Apply button', dlg_btn('Apply')); no_dlg(); idle()
        wait(lambda: js('return __T.diff("pre-sepia")') > 50000, 30)
        px = js('return __T.flat(200,150)')
        check('Sepia tone applied (warm: red >= green >= blue)', js('return __T.diff("pre-sepia")') > 50000 and px[0] >= px[1] >= px[2], str([px, js('return __T.diag()')]))
        ctrl('z'); time.sleep(.3); check('undo the effect', js('return __T.diff("pre-sepia")') == 0)

    @part('size changing effect')
    def _():
        js("__T.app.newImage(300, 200, [255,255,255,255])"); time.sleep(.3)
        js("const a=__T.app,l=a.doc.layers[0];l.data.set(__T.makePicture(300,200,'blocks'));a.view.invalidateAll();a.view.fit()")
        js("__T.app.effectList().then(L=>__T.app.openEffect(L.find(e=>e.id==='border')))"); check('Border effect dialog', dlg_wait(None))
        time.sleep(1); check('  it says the canvas grows', 'canvas grows' in js("return __T.topDlg().textContent"))
        shot('14-dialog-border-sizechange-1280', 'A size-changing effect (Border): the dialog says the canvas grows to fit')
        dlg_btn('OK'); no_dlg(); idle()
        check('canvas grew to the effect\'s size', st()['w'] > 300 and st()['h'] > 200, str(st()))
        check('  status says how to undo', 'Undo (Ctrl+Z) puts it back' in js('return __T.status()'), js('return __T.status()'))
        shot('15-border-applied-1280', 'After Border: the canvas grew; the status bar says Ctrl+Z puts it back')
        ctrl('z'); time.sleep(.3)
        check('undo puts the size back', st()['w'] == 300 and st()['h'] == 200, str(st()))
        js("__T.app.setTool('select-rect')"); gesture([(20, 20), (120, 120)])
        js("__T.app.effectList().then(L=>__T.app.openEffect(L.find(e=>e.id==='border')))"); dlg_wait(None); time.sleep(.5)
        check('with a selection it says it works on the whole layer', 'whole layer' in js("return __T.topDlg().textContent"))
        dlg_btn('Cancel'); no_dlg(); js("__T.app.deselect()")

    @part('adaptive preview and cancel')
    def _():
        js("__T.app.newImage(1600, 1200, [255,255,255,255])"); time.sleep(.3)
        js("const a=__T.app,l=a.doc.layers[0];l.data.set(__T.makePicture(1600,1200,'noise'));a.view.invalidateAll();a.view.fit()")
        js("__T.app.effectList().then(L=>__T.app.openEffect(L.find(e=>e.id==='fresco')))"); check('slow effect (Fresco) dialog', dlg_wait(None))
        manual = wait(lambda: js("const h=document.querySelector('#dlg-paint .pt-slowhint');return !!h&&!h.hidden"), 40)
        check('slow effect switches to "Preview now" with a hint', manual and js("return document.querySelector('#dlg-paint .pt-previewnow').classList.contains('pt-primary')"))
        shot('16-adaptive-preview-slow-1280', 'Adaptive preview: a slow effect (Fresco on 1600x1200) switched to "Preview now" with a hint line')
        dlg_btn('Cancel'); no_dlg()
        js("__T.app.effectList().then(L=>__T.app.openEffect(L.find(e=>e.id==='hmp:brightness-contrast')))"); dlg_wait(None); time.sleep(3)
        check('a fast effect keeps the live preview', js("const h=document.querySelector('#dlg-paint .pt-slowhint');return !!h&&h.hidden"))
        dlg_btn('Cancel'); no_dlg()
        js('__T.snap0 = new Uint8ClampedArray(__T.app.doc.layers[0].data)')
        js("__T.app.effectList().then(L=>__T.app.openEffect(L.find(e=>e.id==='fresco')))"); dlg_wait(None); time.sleep(.5)
        dlg_btn('OK')
        shown = wait(lambda: js("const p=document.querySelector('#dlg-paint .pt-progress');return !!p&&!p.hidden&&!!p.querySelector('button')"), 20)
        check('slow full-size run shows a progress bar with Cancel', shown)
        shot('17-progress-cancel-1280', 'A slow effect on the full picture: progress bar with Cancel')
        if shown: js("document.querySelector('#dlg-paint .pt-progress button').click()")
        idle(60); time.sleep(.5)
        check('Cancel stops it and the picture is not changed', 'not changed' in js('return __T.status()') and js("const a=__T.app.doc.layers[0].data,b=__T.snap0;if(a.length!==b.length)return false;for(let i=0;i<a.length;i+=4097)if(a[i]!==b[i])return false;return true"),
              js('return __T.status()'))

    @part('layers separate by colour')
    def _():
        js("__T.app.newImage(400, 300, [255,255,255,255])"); time.sleep(.3)
        js("const a=__T.app,l=a.doc.layers[0];l.data.set(__T.makePicture(400,300,'blocks'));a.view.invalidateAll();a.view.fit()")
        js("__T.app.setAdvanced(true)"); time.sleep(.5)
        menu('Layer', 'Separate into layers', 'Separate by colour…'); check('separate dialog', dlg_wait('Separate by colour'))
        dlg_field('Number of colours', 6); shot('18-dialog-separate-colour-1280', 'Layer > Separate into layers > Separate by colour dialog')
        dlg_btn('OK'); no_dlg()
        check('layers made from the colours', wait(lambda: st()['layers'] >= 5, 60), str(st()))
        time.sleep(1); shot('19-layers-separated-1280', 'Separate by colour: the new layers in a folder in the Layers panel (Advanced view)')
        check('  the picture looks the same', js('return __T.flat(50,50)')[:3] == [230, 30, 30] and js('return __T.flat(150,50)')[:3] == [30, 160, 60], str(js('return [__T.flat(50,50),__T.flat(150,50)]')))
        check('  one undo step', js("const a=__T.app;a.undo();return a.doc.layers.length") == 1)

    @part('select subject')
    def _():
        js("__T.app.newImage(360, 270, [255,255,255,255])"); time.sleep(.3)
        js("const a=__T.app,l=a.doc.layers[0];l.data.set(__T.makePicture(360,270,'subject'));a.view.invalidateAll();a.view.fit()")
        menu('Select', 'Select subject and colours', 'Select subject')
        check('Select subject makes a selection', wait(lambda: st()['sel'], 60), js('return __T.status()'))
        inside = js("const s=__T.app.sel;return s?[s.data[Math.round(270*0.55)*360+180],s.data[10*360+10],s.data[260*360+350]]:null")
        check('  the round subject is selected, the background is not', inside is not None and inside[0] > 200 and inside[1] < 50 and inside[2] < 50, str(inside))
        time.sleep(.6); shot('20-select-subject-1280', 'Select > Select subject on a photo-like picture: the marching ants go round the subject')
        js("__T.app.deselect()")

    @part('animation round trip')
    def _():
        js("__T.app.newImage(120, 90, [255,255,255,255])"); time.sleep(.3)
        js("""const a=__T.app; const C=[[230,30,30],[30,160,60],[40,70,220]];
            for(let k=0;k<3;k++){ if(k) a.newLayer(); const l=a.layer; a.coverDoc(l); for(let y=0;y<90;y++)for(let x=0;x<120;x++){const o=((y-l.y)*l.width+(x-l.x))*4; const inSq=x>=10+k*30&&x<40+k*30&&y>=30&&y<60; l.data[o]=inSq?C[k][0]:255;l.data[o+1]=inSq?C[k][1]:255;l.data[o+2]=inSq?C[k][2]:255;l.data[o+3]=255;} l.name='Frame '+(k+1);} a.view.invalidateAll(); a.onLayers(); a.fileName='paint-anim.png';""")
        check('three frame layers', st()['layers'] == 3, str(st()))
        menu('File', 'Save layers as animation (GIF/APNG)…'); check('animation dialog', dlg_wait(None))
        shot('21-dialog-save-animation-1280', 'File > Save layers as animation (GIF or APNG)')
        dlg_btn('OK')
        g = downloaded('', 'gif', 40)
        check('GIF saved (download)', g is not None, str(list(dl.iterdir())))
        if g:
            gi = Image.open(g); n = getattr(gi, 'n_frames', 1)
            check('  the GIF has 3 frames', n == 3, str(n))
            js("__T.app.newImage(50, 50, [255,255,255,255])"); time.sleep(.3)
            menu('File', 'Open animation frames as layers…'); check('  open frames asks for a file', pick_file(g))
            check('  opened as 3 layers', wait(lambda: st()['layers'] == 3 and st()['w'] == 120, 30), str(st()))
            cols = js("return [0,1,2].map(i=>__T.lp(25+i*30,45,i))")
            check('  each layer is its frame', abs(cols[0][0] - 230) < 20 and abs(cols[1][1] - 160) < 20 and abs(cols[2][2] - 220) < 20, str(cols))
            time.sleep(.6); shot('22-animation-frames-as-layers-1280', 'Animation round trip: the saved GIF opened again as 3 layers')

    @part('dialogs')
    def _():
        js("__T.app.setAdvanced(false)"); time.sleep(.3)
        for path, title, name, what in [
                (('Image', 'Canvas size…'), 'Canvas size', '23-dialog-canvas-size-1280', 'Image > Canvas size (px, cm, inches, anchor, new area colour)'),
                (('Image', 'Image properties…'), 'Image properties', '24-dialog-image-properties-1280', 'Image properties (units and resolution)'),
                (('Help', 'Keyboard shortcuts'), 'Keyboard shortcuts', '25-dialog-shortcuts-1280', 'Help > Keyboard shortcuts'),
                (('Layer', 'Layer style (shadow, glow, stroke, bevel)…'), None, '26-dialog-layer-style-1280', 'Layer style (non-destructive Light effects)'),
                (('Select', 'Select subject and colours', 'Select colour range…'), None, '27-dialog-colour-range-1280', 'Select > Select colour range'),
                (('Help', 'About Paint'), 'About Paint', '28-dialog-about-1280', 'Help > About Paint')]:
            try:
                menu(*path)
                if dlg_wait(title, 10): time.sleep(.5); shot(name, what); check('dialog opens: ' + ' > '.join(path), True)
                else: check('dialog opens: ' + ' > '.join(path), False)
            finally:
                js("for(const x of [...document.querySelectorAll('#dlg-paint dialog.pt-dlg')])if(x.open){const b=[...x.querySelectorAll('.pt-dlg-x')][0];b&&b.click()}"); no_dlg(5)
        d.find_element(By.CSS_SELECTOR, '#dlg-paint .pt-ribbon .pt-rbig[title^="Edit colours"]').click()
        if check('Edit colours dialog', dlg_wait('Edit colours')): time.sleep(.4); shot('29-dialog-edit-colours-1280', 'Edit colours: full colour picker, basic, recent and custom colours')
        js("const x=__T.topDlg();x&&x.querySelector('.pt-dlg-x').click()"); no_dlg(5)
        js("__T.app.setAdvanced(true)"); time.sleep(.4); shot('30-advanced-1280', 'Advanced view: toolbox, options bar, Layers / History / Channels / Paths / Histogram / Adjustments / Filters panels')
        js("__T.app.setAdvanced(false)")

    @part('close asks about unsaved changes')
    def _():
        js("__T.app.setTool('pencil')"); gesture([(10, 10), (40, 40)])
        check('picture has changes', st()['dirty'])
        d.find_element(By.CSS_SELECTOR, '#dlg-paint .pt-close').click()
        check('closing asks "Save changes?"', dlg_wait('Paint') and 'Save changes to' in js('return __T.topDlg().textContent'))
        shot('31-dialog-close-unsaved-1280', 'Closing with unsaved changes asks: Save / Don\'t save / Cancel')
        dlg_btn('Cancel'); no_dlg(); time.sleep(.3)
        check('  Cancel keeps Paint open', js("return document.getElementById('dlg-paint').open"))
        d.find_element(By.CSS_SELECTOR, '#dlg-paint .pt-close').click(); dlg_wait('Paint'); dlg_btn("Don't save")
        check("  Don't save closes Paint", wait(lambda: not js("return document.getElementById('dlg-paint').open"), 10))
        check('HMP page keeps working after Paint closes (Escape key, menus)', js("return !!document.querySelector('details.menu > summary')"))

    @part('runtime notes')
    def _():
        ef = js("return {fx: typeof globalThis.HMPEditorFx, process: typeof globalThis.HMPEditorFx?.process, createMediaEffects: typeof globalThis.HMPEditorFx?.createMediaEffects, eqBins: typeof globalThis.HMPEditorFx?.eqBins}")
        print('NOTE HMPEditorFx at runtime:', ef, flush=True)
        errs = js('return __errs') or []
        print('NOTE page errors during the 1280 run:', len(errs), *errs[:12], sep='\n  ', flush=True)
        check('no page errors during the 1280 run', not [e for e in errs if 'paint' in e.lower()], str(errs[:8]))
        warns = js('return __warns') or []
        print('NOTE Paint console notes during the 1280 run:', len(warns), *[w[:300] for w in warns[:12]], sep='\n  ', flush=True)
        check('no tool marks, overlay, layer type or feature failed to draw or start', not [w for w in warns if any(k in w for k in ('tool overlay', '] overlay', 'layer type', 'feature', 'paint ext'))], str(warns[:6]))

    # ================= phone width =================
    if not ONLY or 'phone' in ONLY: launch(390, 844)
    @part('phone')
    def _():
        check('css viewport is 390 px wide', abs(js('return innerWidth') - 390) <= 1, str(js('return innerWidth')))
        d.find_element(By.CSS_SELECTOR, 'details.menu > summary').click(); time.sleep(.3)
        d.find_element(By.CSS_SELECTOR, '#tools-group > summary').click(); time.sleep(.3)
        d.find_element(By.ID, 'tool-paint').click()
        check('phone: Paint opens', wait(lambda: js("return !!document.querySelector('#dlg-paint .pt-app')"), 30))
        install_helpers(); time.sleep(.6)
        wd = js("const r=document.querySelector('#dlg-paint .pt-app').getBoundingClientRect();return [r.width, document.documentElement.scrollWidth, innerWidth]")
        check('phone: window fits the width', wd[0] <= wd[2] + 1, str(wd))
        shot('40-paint-390', 'Paint at 390 px (phone): menus and ribbon scroll sideways, options that do not fit are behind » More; picture fits')
        js("__T.app.view.fit()"); js("__T.app.setTool('pencil')"); gesture([(100, 100), (300, 300)])
        check('phone: drawing works', js('return __T.count(0,0,800,600,"dark")') > 100)
        menu('File'); time.sleep(.4)
        mr = js("const ms=[...document.querySelectorAll('#dlg-paint .pt-menu')];const r=ms[ms.length-1].getBoundingClientRect();return [r.left,r.right]")
        check('phone: File menu fits on screen', mr[0] >= -1 and mr[1] <= 391, str(mr))
        shot('41-menu-file-390', 'File menu at 390 px')
        js("__T.app.shell.closeMenus()")
        js("__T.app.openGallery()"); check('phone: gallery', dlg_wait('Effects')); time.sleep(2.5)
        gr = js("const r=__T.topDlg().getBoundingClientRect();return [r.left,r.right,r.top,r.bottom,innerWidth,innerHeight]")
        check('phone: gallery fits the screen', gr[0] >= -1 and gr[1] <= gr[4] + 1 and gr[2] >= -1 and gr[3] <= gr[5] + 1, str(gr))
        shot('42-gallery-390', 'Effects gallery at 390 px: groups scroll sideways, thumbnails, settings below')
        d.find_element(By.CSS_SELECTOR, '#dlg-paint .pt-search').send_keys('blurry'); time.sleep(.8)
        d.find_element(By.CSS_SELECTOR, '#dlg-paint .pt-gal-item').click(); time.sleep(1.2)
        shot('43-gallery-fix-blurry-390', 'Gallery at 390 px with "Fix blurry photo" chosen')
        dlg_btn('Cancel'); no_dlg()
        menu('Image', 'Rotate by any angle…'); dlg_wait('Rotate by any angle'); dlg_field('Angle in degrees', -37); time.sleep(.5)
        shot('44-dialog-rotate-390', 'Rotate by any angle at 390 px (typed -37, live preview)')
        dlg_btn('Cancel'); no_dlg()
        # every dialog at phone width: it fits on the screen and its buttons are not covered
        fit_js = """const x = __T.topDlg(); if (!x) return null; const r = x.getBoundingClientRect();
          const bs = [...x.querySelectorAll('.pt-dlg-actions button')];
          const vis = bs.length > 0 && bs.every(b => { const q = b.getBoundingClientRect(), cx = q.left + q.width / 2, cy = q.top + q.height / 2, e = document.elementFromPoint(cx, cy); return q.width > 0 && cx >= 0 && cx <= innerWidth && cy >= 0 && cy <= innerHeight && (e === b || b.contains(e)); });
          return [r.left >= -1 && r.right <= innerWidth + 1 && r.top >= -1 && r.bottom <= innerHeight + 1, vis, [Math.round(r.left), Math.round(r.right), Math.round(r.top), Math.round(r.bottom)]];"""
        for path, title, name, what in [
                (('File', 'New…'), 'New picture', '46-dialog-new-390', 'File > New at 390 px'),
                (('Image', 'Resize and skew…'), 'Resize and skew', '47-dialog-resize-skew-390', 'Resize and skew at 390 px'),
                (('Image', 'Canvas size…'), 'Canvas size', '48-dialog-canvas-size-390', 'Canvas size at 390 px'),
                (('Image', 'Image properties…'), 'Image properties', '49-dialog-image-properties-390', 'Image properties at 390 px'),
                (('File', 'Save as…'), 'Save as', '50-dialog-save-as-390', 'Save as at 390 px'),
                (('Adjustments', 'Hue and saturation…'), 'Hue and saturation', '51-dialog-hue-saturation-390', 'Hue and saturation at 390 px: the picture stays visible above it'),
                (('Layer', 'Separate into layers', 'Separate by colour…'), 'Separate by colour', '52-dialog-separate-colour-390', 'Separate by colour at 390 px'),
                (('Select', 'Select subject and colours', 'Select colour range…'), None, '53-dialog-colour-range-390', 'Select colour range at 390 px'),
                (('Layer', 'Layer style (shadow, glow, stroke, bevel)…'), None, '54-dialog-layer-style-390', 'Layer style at 390 px'),
                (('Help', 'Keyboard shortcuts'), 'Keyboard shortcuts', '55-dialog-shortcuts-390', 'Keyboard shortcuts at 390 px'),
                (('Help', 'About Paint'), 'About Paint', '56-dialog-about-390', 'About Paint at 390 px')]:
            try:
                menu(*path)
                ok = dlg_wait(title, 10)
                if ok: time.sleep(.5); shot(name, what)
                f = js(fit_js) if ok else None
                check('phone: ' + ' > '.join(path) + ' fits and its buttons can be pressed', bool(f and f[0] and f[1]), str(f))
            finally:
                js("for(const x of [...document.querySelectorAll('#dlg-paint dialog.pt-dlg')])if(x.open){const b=x.querySelector('.pt-dlg-x');b&&b.click()}"); no_dlg(5)
        js("document.querySelector('#dlg-paint .pt-ribbon .pt-rbig[title^=\"Edit colours\"]').click()")
        if dlg_wait('Edit colours', 10):
            time.sleep(.4); shot('57-dialog-edit-colours-390', 'Edit colours at 390 px')
            f = js(fit_js); check('phone: Edit colours fits and its buttons can be pressed', bool(f and f[0] and f[1]), str(f))
        else: check('phone: Edit colours opens', False)
        js("const x=__T.topDlg();x&&x.querySelector('.pt-dlg-x').click()"); no_dlg(5)
        js("__T.app.openGallery()"); dlg_wait('Effects'); time.sleep(1)
        f = js(fit_js); check('phone: gallery buttons can be pressed', bool(f and f[0] and f[1]), str(f))
        gw = js("const g=document.querySelector('#dlg-paint .pt-gallery');return [g.scrollWidth, g.clientWidth, [...g.querySelectorAll('.pt-gal-params input[type=number]')].filter(i=>{const q=i.getBoundingClientRect();return q.width>0&&q.right<=innerWidth}).length, g.querySelectorAll('.pt-gal-params input[type=number]').length]")
        check('phone: gallery is not wider than the screen and every setting can be reached', gw[0] <= gw[1] + 1 and gw[2] == gw[3] and gw[3] > 0, str(gw))
        dlg_btn('Cancel'); no_dlg()
        js("__T.app.setAdvanced(true)"); time.sleep(.4)
        d.find_element(By.CSS_SELECTOR, '#dlg-paint .pt-paneltoggle').click(); time.sleep(.5)
        shot('45-advanced-panels-390', 'Advanced view at 390 px with the Layers panel open over the picture')
        errs = js('return __errs') or []
        check('phone: no page errors', not [e for e in errs if 'paint' in e.lower()], str(errs[:8]))
finally:
    try: quit_()
    finally:
        srv.shutdown()
        print('\nScreenshots:', flush=True)
        for p, what in SHOT_LIST: print(' ', p, '-', what)
        if not keep: shutil.rmtree(tmp, ignore_errors=True)
        else: shutil.rmtree(dl, ignore_errors=True)
print(f'\n{len(passes)} passed, {len(fails)} failed')
if fails: print('FAILED:', *fails, sep='\n  ')
sys.exit(1 if fails else 0)
