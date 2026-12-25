#!/usr/bin/env python3.12
"""Headless Firefox test of Paint group B (transform and view) on index_dev.html.
Run: taskset -c 0-15 nice -n 10 python3.12 test-paint-b.py [index_dev.html]
     PAINT_SHOTS=/some/folder keeps the screenshots (1280x800 and 390 px); PAINT_ONLY=turn,views runs only those parts.
Checks: the view turned 30 degrees and mirrored (brush, rectangle selection, colour picker and crop still hit the right
pixels, the picture on screen is where an independent formula puts it), R + drag turns the view and gives the tool back,
the navigator follows the view and moves it, a second view of the picture with its own zoom and turn updates as you paint
in either view; warp (presets and dragging the mesh), cage and puppet warp; content-aware scale keeps a protected disc;
liquify (frame time of the preview, forward warp, reconstruct, freeze, OK and Cancel); cubism; phone width.
All pictures are made here; nothing from user folders."""
import functools, http.server, math, os, pathlib, shutil, signal, sys, tempfile, threading, time, traceback
from selenium import webdriver
from selenium.webdriver.common.by import By
from selenium.webdriver.common.keys import Keys
from selenium.webdriver.common.actions.action_builder import ActionBuilder
from selenium.webdriver.common.actions.pointer_input import PointerInput
from selenium.webdriver.common.actions import interaction
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service

signal.signal(signal.SIGTERM, lambda *a: sys.exit(1))
page = sys.argv[1] if len(sys.argv) > 1 else 'index_dev.html'
root = pathlib.Path(__file__).resolve().parent
tmp = pathlib.Path(tempfile.mkdtemp(prefix='hmp-paint-b-'))
keep = os.environ.get('PAINT_SHOTS')
shots = pathlib.Path(keep) if keep else tmp / 'shots'; shots.mkdir(parents=True, exist_ok=True)
GECKO = '/home/a/.cache/selenium/geckodriver/linux64/0.37.1/geckodriver'
fails, passes = [], []
def check(name, ok, info=''):
    print(('PASS ' if ok else 'FAIL ') + name, info if not ok or os.environ.get('PAINT_VERBOSE') else '', flush=True)
    (passes if ok else fails).append(name)
    return ok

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
    o = Options(); o.add_argument('-headless'); prof = tempfile.mkdtemp(prefix='ffp-paint-b-'); o.add_argument('-profile'); o.add_argument(prof)
    o.add_argument(f'--width={ww}'); o.add_argument(f'--height={hh}')
    d = webdriver.Firefox(options=o, service=Service(GECKO)); d.set_window_size(ww, hh); d.set_script_timeout(180); d.get(url); time.sleep(3)
    if z:
        d.set_context('chrome'); d.execute_script("gBrowser.selectedBrowser.browsingContext.fullZoom=arguments[0]", z); d.set_context('content'); time.sleep(1)
        ih = d.execute_script('return innerHeight')
        if ih < h: d.set_window_size(ww, hh + round((h - ih) * z)); time.sleep(.6)
    js("""window.__errs=[];addEventListener('error',e=>__errs.push('error: '+e.message+' @'+(e.filename||'')+':'+e.lineno));
      addEventListener('unhandledrejection',e=>__errs.push('rejection: '+String(e.reason&&(e.reason.stack||e.reason.message)||e.reason)));
      const ce=console.error;console.error=(...a)=>{__errs.push('console.error: '+a.map(x=>x&&x.stack||String(x)).join(' '));ce(...a)};
      window.__warns=[];const cw=console.warn;console.warn=(...a)=>{if(String(a[0]).startsWith('[paint'))__warns.push(a.map(x=>x&&x.stack||String(x)).join(' '));cw(...a)};""")
def js(s, *a): return d.execute_script(s, *a)
def jsa(s, *a): return d.execute_async_script("const done = arguments[arguments.length - 1];" + s, *a)
def wait(cond, t=20, step=.2):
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
T.xy = (x, y, v) => { v = v || T.app.view; const r = v.stage.getBoundingClientRect(), p = v.toScreen(x, y); return [r.left + p.x, r.top + p.y]; };
// independent of the view's own code: where document point x, y must be on screen when the view is turned deg about the middle
T.turnedXY = (x, y, v) => { v = v || T.app.view; const r = v.stage.getBoundingClientRect(), cx = v.W / 2, cy = v.H / 2; let ux = x * v.zoom + v.px - cx; const uy = y * v.zoom + v.py - cy; if (v.flipped) ux = -ux; const a = v.rot * Math.PI / 180; return [r.left + cx + ux * Math.cos(a) - uy * Math.sin(a), r.top + cy + ux * Math.sin(a) + uy * Math.cos(a)]; };
// the colour the view shows at a page position (its picture canvas)
T.shown = (X, Y, v) => { v = v || T.app.view; const r = v.stage.getBoundingClientRect(), g = v.cv.getContext('2d'), k = v.dpr; return Array.from(g.getImageData(Math.round((X - r.left) * k), Math.round((Y - r.top) * k), 1, 1).data); };
T.lp = (x, y, li) => { const a = T.app, l = a.doc.layers[li ?? a.active]; if (!l) return [0, 0, 0, 0]; const X = Math.floor(x) - l.x, Y = Math.floor(y) - l.y; if (X < 0 || Y < 0 || X >= l.width || Y >= l.height) return [0, 0, 0, 0]; const o = (Y * l.width + X) * 4; return Array.from(l.data.subarray(o, o + 4)); };
T.count = (x0, y0, x1, y1, kind, li) => { let n = 0; for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const p = T.lp(x, y, li); if (T.kind(p, kind)) n++; } return n; };
T.kind = (p, kind) => kind === 'dark' ? p[3] > 128 && p[0] + p[1] + p[2] < 200 : kind === 'red' ? p[0] > 150 && p[1] < 90 && p[2] < 90 : kind === 'blue' ? p[2] > 150 && p[0] < 90 && p[1] < 120 : kind === 'green' ? p[1] > 150 && p[0] < 90 && p[2] < 120 : kind === 'white' ? p[0] > 235 && p[1] > 235 && p[2] > 235 && p[3] > 200 : kind === 'clear' ? p[3] < 10 : false;
T.bbox = (kind, li) => { const l = T.app.doc.layers[li ?? T.app.active]; let x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1; for (let y = l.y; y < l.y + l.height; y++) for (let x = l.x; x < l.x + l.width; x++) if (T.kind(T.lp(x, y, li), kind)) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); } return x1 < 0 ? null : [x0, y0, x1 + 1, y1 + 1]; };
T.topDlg = () => { const l = [...document.querySelectorAll('#dlg-paint dialog.pt-dlg')].filter(x => x.open); return l[l.length - 1] || null; };
T.dlgTitle = () => T.topDlg()?.getAttribute('aria-label') || null;
T.btn = text => { const dlg = T.topDlg(); if (!dlg) return false; const b = [...dlg.querySelectorAll('button')].find(x => x.textContent.trim() === text && !x.disabled); if (!b) return false; b.click(); return true; };
T.status = () => document.querySelector('#dlg-paint .pt-s-msg')?.textContent || '';
T.state = () => { const a = T.app, d = a.doc; return { w: d.width, h: d.height, layers: d.layers.length, active: a.active, sel: !!a.sel, tool: a.toolId, zoom: a.view.zoom, rot: a.view.rot, flipped: a.view.flipped, steps: a.history.steps.length, index: a.history.index, names: a.history.steps.map(s => s.name) }; };
// a new picture: w x h, white, with marks: kind 'marks' (red, blue and green squares), 'photo' (texture), 'subject' (disc on texture)
T.api = id => T.app.ext.features.find(f => f.feature.id === id)?.api;
T.sum = () => { let h = 0; for (const l of T.app.doc.layers) { const d = l.data; for (let i = 0; i < d.length; i += 7) h = (h * 31 + d[i]) >>> 0; } return h; };
// a picture with a white Background and, on a second layer, shapes on a clear background
T.twoLayers = (w, h, draw) => { const a = T.app, bg = new Uint8ClampedArray(w * h * 4).fill(255), top = new Uint8ClampedArray(w * h * 4);
  draw((x0, y0, x1, y1, c) => { for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) top.set(c, (y * w + x) * 4); });
  a.openDoc({ width: w, height: h, resolution: 96, layers: [{ name: 'Background', x: 0, y: 0, width: w, height: h, data: bg, opacity: 1, visible: true, blend: 'normal' }, { name: 'Shapes', x: 0, y: 0, width: w, height: h, data: top, opacity: 1, visible: true, blend: 'normal' }] }, 'test-layers.png');
  a.active = 1; a.refreshPanels?.(); return a.doc.layers.length; };
// a blue-green textured picture (no reds, no skin tones) with a flat red disc of radius rr at (cx, cy)
T.discPicture = (w, h, cx, cy, rr) => { const d = new Uint8ClampedArray(w * h * 4); let s = 7; const r = () => { s = (s * 1103515245 + 12345) >>> 0; return (s >>> 8) / 16777216; };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const o = (y * w + x) * 4, g = 0.5 + 0.5 * Math.sin(x * 0.37 + Math.sin(y * 0.11) * 3) * Math.cos(y * 0.23);
    d[o] = 20 + 60 * r(); d[o + 1] = 90 + 90 * g + 40 * r(); d[o + 2] = 150 + 70 * g + 30 * r(); d[o + 3] = 255; if (Math.hypot(x + 0.5 - cx, y + 0.5 - cy) <= rr) d.set([230, 20, 20, 255], o); }
  T.app.openDoc({ width: w, height: h, resolution: 96, layers: [{ name: 'Background', x: 0, y: 0, width: w, height: h, data: d, opacity: 1, visible: true, blend: 'normal' }] }, 'test-disc.png'); T.app.view.fit(); };
// white with grey lines every 50 px and a black square from (960, 710) to (1040, 790)
T.gridPicture = (w, h) => { const d = new Uint8ClampedArray(w * h * 4).fill(255);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const o = (y * w + x) * 4; if (x % 50 < 2 || y % 50 < 2) d.set([150, 160, 180, 255], o); if (x >= 960 && x < 1040 && y >= 710 && y < 790) d.set([0, 0, 0, 255], o); }
  T.app.openDoc({ width: w, height: h, resolution: 96, layers: [{ name: 'Background', x: 0, y: 0, width: w, height: h, data: d, opacity: 1, visible: true, blend: 'normal' }] }, 'test-grid.png'); T.app.view.fit(); };
// is there a blue mark (a path line) on the overlay canvas within 2 px of page point (X, Y)?
T.ovBlue = (X, Y) => { const ov = T.app.view.ov, r = ov.getBoundingClientRect(), k = ov.width / r.width, x = Math.round((X - r.left) * k), y = Math.round((Y - r.top) * k);
  const d = ov.getContext('2d').getImageData(x - 2, y - 2, 5, 5).data; for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 90 && d[i + 2] > 140 && d[i] < 120) return true; return false; };
T.setNum = (sel, v) => { const i = T.topDlg().querySelector(sel); i.value = String(v); i.dispatchEvent(new Event('input', { bubbles: true })); i.dispatchEvent(new Event('change', { bubbles: true })); };
T.newPicture = (w, h, kind = 'marks') => {
  const a = T.app, data = new Uint8ClampedArray(w * h * 4); let s = 7; const rnd = () => (s = (s * 1103515245 + 12345) >>> 0) / 4294967296;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const o = (y * w + x) * 4; let c = [255, 255, 255];
    if (kind === 'photo') c = [128 + 90 * Math.sin(x / 23) + rnd() * 30, 128 + 90 * Math.cos(y / 17) + rnd() * 30, (x * 3 + y * 5) % 256];
    if (kind === 'grid') c = (Math.floor(x / 20) + Math.floor(y / 20)) % 2 ? [40, 60, 200] : [250, 250, 250];
    data[o] = c[0]; data[o + 1] = c[1]; data[o + 2] = c[2]; data[o + 3] = 255; }
  const sq = (x0, y0, n, c) => { for (let y = y0; y < y0 + n; y++) for (let x = x0; x < x0 + n; x++) { const o = (y * w + x) * 4; data[o] = c[0]; data[o + 1] = c[1]; data[o + 2] = c[2]; } };
  if (kind === 'marks') { sq(300, 60, 14, [230, 20, 20]); sq(60, 210, 14, [20, 40, 230]); sq(250, 200, 14, [20, 190, 40]); }
  a.openDoc({ width: w, height: h, resolution: 96, layers: [{ name: 'Background', x: 0, y: 0, width: w, height: h, data, opacity: 1, visible: true, blend: 'normal' }] }, 'test-' + kind + '.png');
  return a.doc.width;
};
"""
def install_helpers():
    js(HELPERS)
    return jsa("hmpPaint.open().then(a => { window.__T.app = a && a.app; done(!!(a && a.app)); }, e => done(String(e)))")
def st(): return js('return __T.state()')
def at(x, y, view='__T.app.view'): return js(f'return __T.xy(arguments[0], arguments[1], {view})', x, y)
def turned_at(x, y): return js('return __T.turnedXY(arguments[0], arguments[1])', x, y)
def gesture_xy(xy, button=0, pause=None, hold=None):
    """Mouse gesture through page positions (real pointer events); hold: a key held down during it."""
    ab = ActionBuilder(d, mouse=PointerInput(interaction.POINTER_MOUSE, 'mouse'), duration=40)
    pa = ab.pointer_action
    pa.move_to_location(int(round(xy[0][0])), int(round(xy[0][1]))); pa.pointer_down(button=button)
    for X, Y in xy[1:]: pa.move_to_location(int(round(X)), int(round(Y)))
    pa.pointer_up(button=button)
    if hold:
        ac = webdriver.ActionChains(d); ac.key_down(hold).perform(); time.sleep(.15)
        ab.perform(); time.sleep(.15)
        webdriver.ActionChains(d).key_up(hold).perform()
    else: ab.perform()
    time.sleep(pause or .2)
def gesture(pts, button=0, view='__T.app.view', pause=None):
    gesture_xy([at(x, y, view) for x, y in pts], button, pause)
def keys(*k):
    ac = webdriver.ActionChains(d)
    for x in k: ac.send_keys(x)
    ac.perform(); time.sleep(.2)
def menu(*path):
    js("__T.app.shell.closeMenus()")
    d.find_element(By.CSS_SELECTOR, f'#dlg-paint .pt-menubtn[data-menu="{path[0]}"]').click(); time.sleep(.2)
    for label in path[1:]:
        el = None
        def find():
            nonlocal el
            el = js("""const label = arguments[0], ms = [...document.querySelectorAll('#dlg-paint .pt-menu')], m = ms[ms.length - 1]; if (!m) return null;
              const t = b => (b.querySelector('.pt-mlabel')?.textContent || '').trim(), ok = b => label.endsWith('*') ? t(b).startsWith(label.slice(0, -1)) : t(b) === label;
              return [...m.querySelectorAll(':scope > .pt-mi')].find(b => ok(b) && !b.disabled) || null""", label)
            return el is not None
        if not wait(find, 15): raise AssertionError('menu item not found: ' + ' > '.join(path) + ' (' + str(js("const ms=[...document.querySelectorAll('#dlg-paint .pt-menu')];return ms.length?[...ms[ms.length-1].querySelectorAll('.pt-mlabel')].map(x=>x.textContent).join(' | '):'no menu'")) + ')')
        el.click(); time.sleep(.3)
def dlg_wait(title=None, t=15): return wait(lambda: js('return __T.dlgTitle()') == title if title else js('return !!__T.topDlg()'), t)
def dlg_btn(text): return js('return __T.btn(arguments[0])', text)
def no_dlg(t=10): return wait(lambda: not js('return !!__T.topDlg()'), t)
def idle(t=60):
    time.sleep(.15)
    return wait(lambda: js("const p=document.querySelector('#dlg-paint .pt-progress');return (!p||p.hidden)&&!__T.app.committing&&!__T.app.working"), t)
def near(a, b, tol): return all(abs(x - y) <= tol for x, y in zip(a, b))
def section(name):
    class S:
        def __enter__(self): print(f'--- {name}', flush=True)
        def __exit__(self, et, ev, tb):
            if et:
                check(f'{name}: ran without a test error', False, ''.join(traceback.format_exception_only(et, ev)).strip()[:600])
                try: shot('error-' + name.replace(' ', '-')[:40], 'state when this part failed: ' + name)
                except Exception: pass
                try: js("__T.app.shell.closeMenus();for(const x of document.querySelectorAll('#dlg-paint dialog.pt-dlg'))if(x.open){x.close();x.remove()}")
                except Exception: pass
            return True
    return S()
ONLY = set(filter(None, os.environ.get('PAINT_ONLY', '').split(',')))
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
        check('Paint opens', install_helpers() is True)
        check('the group B features loaded', wait(lambda: js("return ['view.turn','view.navigator','view.views','transform.warp','transform.puppet','transform.cage','transform.cubism','transform.cas','transform.liquify'].every(id => __T.app.ext.features.some(f => f.feature.id === id))"), 10),
              str(js("return __T.app.ext.features.map(f => f.feature.id)")))
        js("__T.app.setAdvanced(false)")

    @part('turn')
    def _():
        js("__T.newPicture(400, 300, 'marks'); __T.app.view.actual(); __T.app.view.setTurn(30)"); time.sleep(.5)
        check('the view turns 30 degrees', abs(st()['rot'] - 30) < 1e-6, str(st()))
        # the picture on screen is where an independent formula puts it
        for (x, y, kind) in [(307, 67, 'red'), (67, 217, 'blue'), (257, 207, 'green')]:
            X, Y = turned_at(x, y)
            check(f'turned 30°: the {kind} square is shown where it belongs', js(f'return __T.kind(__T.shown(arguments[0], arguments[1]), "{kind}")', X, Y), str(js('return __T.shown(arguments[0], arguments[1])', X, Y)))
        tx = js('const v=__T.app.view; return [v.toScreen(123,45), __T.turnedXY(123,45), v.stage.getBoundingClientRect().left, v.stage.getBoundingClientRect().top]')
        check('toScreen agrees with the formula', abs(tx[0]['x'] + tx[2] - tx[1][0]) < 0.01 and abs(tx[0]['y'] + tx[3] - tx[1][1]) < 0.01, str(tx))
        rt = js('const v=__T.app.view, r=v.stage.getBoundingClientRect(), p=__T.turnedXY(211.5, 133.25), q=v.toDoc(p[0], p[1]); return [q.x, q.y]')
        check('toDoc is the exact inverse', abs(rt[0] - 211.5) < 1e-6 and abs(rt[1] - 133.25) < 1e-6, str(rt))
        shot('b01-turned-30-1280', 'View turned 30° (Hold R and drag); status bar shows the angle and Reset')
        # picker: click on the red square
        js("__T.app.setColor('fg',[0,0,0,255]); __T.app.setTool('picker')")
        gesture_xy([turned_at(306, 66)])
        check('picker at 30°: takes the red square', js('return __T.app.colors.fg')[:3] == [230, 20, 20], str(js('return __T.app.colors.fg')))
        # brush: a stroke along document y = 150 from x 100 to 180 (a slanted line on screen)
        js("__T.app.setColor('fg',[0,0,0,255]); __T.app.setOpt('brush','brush'); __T.app.setOpt('size', 6); __T.app.setOpt('opacity', 100); __T.app.setTool('brush')")
        gesture_xy([turned_at(100 + 8 * k, 150) for k in range(11)])
        on_line = js('return __T.count(100, 146, 181, 155, "dark")'); off_line = js('return __T.count(0, 0, 400, 140, "dark") + __T.count(0, 160, 400, 300, "dark")')
        check('brush at 30°: paints along the document line it was dragged over', on_line >= 400 and off_line == 0, f'on {on_line}, off {off_line}')
        # rectangle selection from (50, 40) to (150, 120)
        js("__T.app.setTool('select-rect')")
        gesture_xy([turned_at(50, 40), turned_at(100, 80), turned_at(150, 120)])
        b = js('return __T.app.selBounds()')
        check('rectangle selection at 30°: the box between the two document points', b and near([b['x'], b['y'], b['w'], b['h']], [50, 40, 100, 80], 1), str(b))
        js("__T.app.deselect()")
        shot('b02-turned-30-selection-1280', 'Turned view after a brush stroke along a picture row and a rectangle selection')
        # crop: drag the top left handle of the crop box to (20, 30) and the bottom right one to (220, 180)
        js("__T.app.view.zoomTo(0.75); __T.app.view.centerOn(200, 150); __T.app.setTool('crop')"); time.sleep(.3)
        check('crop at 30°: the corners of the picture are inside the window', js("const r=__T.app.view.stage.getBoundingClientRect(); return [[0,0],[400,300]].every(([x,y])=>{const p=__T.turnedXY(x,y); return p[0]>r.left+10&&p[0]<r.right-10&&p[1]>r.top+10&&p[1]<r.bottom-10})"))
        gesture_xy([turned_at(0, 0), turned_at(10, 15), turned_at(20, 30)])
        gesture_xy([turned_at(400, 300), turned_at(300, 240), turned_at(220, 180)])
        cb = js('return __T.app._tool.c')
        check('crop at 30°: the handles follow the pointer', cb and near([cb['x'], cb['y'], cb['w'], cb['h']], [20, 30, 200, 150], 1), str(cb))
        shot('b02b-turned-30-crop-1280', 'Crop box at 30° (the shading of the crop tool is drawn turned with the view)')
        keys(Keys.ENTER); idle()
        s = st()
        check('crop at 30°: the picture becomes the box between the two points', abs(s['w'] - 200) <= 1 and abs(s['h'] - 150) <= 1, str(s))
        check('  and keeps the right pixels (the stroke is now at y = 120)', js('return __T.count(80, 116, 161, 125, "dark")') >= 400, str(js('return __T.count(80, 116, 161, 125, "dark")')))
        js("__T.app.undo()"); idle()
        # mirrored view: the blue square shows on the mirrored side, and a click still finds it
        js("__T.app.view.setTurn(0, true)"); time.sleep(.4)
        X, Y = turned_at(67, 217)
        check('mirrored view: the blue square is shown mirrored', js('return __T.kind(__T.shown(arguments[0], arguments[1]), "blue")', X, Y), str(js('return __T.shown(arguments[0], arguments[1])', X, Y)))
        js("__T.app.setTool('picker')"); gesture_xy([turned_at(66, 216)])
        check('picker in a mirrored view takes the blue square', js('return __T.app.colors.fg')[:3] == [20, 40, 230], str(js('return __T.app.colors.fg')))
        js("__T.app.setColor('fg',[0,0,0,255]); __T.app.setTool('brush')")
        gesture_xy([turned_at(100 + 8 * k, 250) for k in range(11)])
        check('brush in a mirrored view paints the document row it was dragged over', js('return __T.count(100, 246, 181, 255, "dark")') >= 400, str(js('return __T.count(100, 246, 181, 255, "dark")')))
        shot('b03-mirrored-1280', 'Mirrored view (View > Rotate view > Flip the view horizontally)')
        # the status bar note and its Reset button
        check('the status bar says the view is mirrored', 'mirrored' in js("return document.querySelector('#dlg-paint .pt-xturn-label')?.textContent || ''") and not js("return document.querySelector('#dlg-paint .pt-xturn').hidden"))
        js("document.querySelector('#dlg-paint .pt-xturn button').click()"); time.sleep(.3)
        check('Reset shows the picture upright again', st()['rot'] == 0 and st()['flipped'] is False and js("return document.querySelector('#dlg-paint .pt-xturn').hidden"), str(st()))
        # the menu
        menu('View', 'Rotate view', 'Turn 15° right'); time.sleep(.2)
        check('View > Rotate view > Turn 15° right', abs(st()['rot'] - 15) < 1e-6, str(st()))
        menu('View', 'Rotate view', 'Reset rotation and flip')
        # R + drag: turns the view, then the brush comes back
        js("__T.app.setTool('brush')"); n0 = js('return __T.count(0, 0, 400, 300, "dark")')
        cx, cy = js('const v=__T.app.view, r=v.stage.getBoundingClientRect(); return [r.left + v.W / 2, r.top + v.H / 2]')
        pts = [(cx + 150 * math.cos(math.radians(a)), cy + 150 * math.sin(math.radians(a))) for a in range(0, 41, 5)]
        gesture_xy(pts, hold='r'); time.sleep(.3)
        s = st()
        check('hold R and drag: the view turns by the angle dragged', abs(s['rot'] - 40) < 2, str(s))
        check('  nothing was painted, and the brush is back', js('return __T.count(0, 0, 400, 300, "dark")') == n0 and s['tool'] == 'brush', str([s['tool'], n0, js('return __T.count(0, 0, 400, 300, "dark")')]))
        pts = [(cx + 150 * math.cos(math.radians(a)), cy + 150 * math.sin(math.radians(a))) for a in range(0, 24, 4)]
        ac = webdriver.ActionChains(d); ac.key_down(Keys.SHIFT).perform()
        gesture_xy(pts, hold='r')
        webdriver.ActionChains(d).key_up(Keys.SHIFT).perform(); time.sleep(.2)
        check('Shift while turning: steps of 15°', abs(st()['rot'] % 15) < 1e-6, str(st()))
        js("__T.app.view.setTurn(0, false)")
        # the Rotate view tool (in the hand's group): every drag turns the view; its options follow; Esc puts it upright
        adv = js("const a=__T.app.advanced; __T.app.setAdvanced(true); __T.app.setTool('rotate-view'); return a"); time.sleep(.4)
        # (the toolbox has Photoshop-style groups: the tool is in the hand's group, and its slot shows it once chosen)
        check('the Rotate view tool is in the toolbox with the hand and the magnifier', js("const b=document.querySelector('#dlg-paint .pt-tool[data-tool=\"rotate-view\"]'); return !!b && b.getClientRects().length > 0 && b.dataset.group === 'hand' && b.nextElementSibling?.dataset.tool === 'magnifier'"),
              str(js("return [...document.querySelectorAll('#dlg-paint .pt-toolbox .pt-tool[data-tool]')].map(b => (b.dataset.group || '-') + ':' + b.dataset.tool)")))
        n0 = js('return __T.count(0, 0, 400, 300, "dark")')
        cx, cy = js("const r=__T.app.view.stage.getBoundingClientRect(); return [r.left + r.width/2, r.top + r.height/2]") # (the panels of the Advanced view moved the middle)
        gesture_xy([(cx + 150 * math.cos(math.radians(a)), cy + 150 * math.sin(math.radians(a))) for a in range(0, 64, 4)])
        s = st()
        check('Rotate view tool: a drag turns the view by the angle dragged and paints nothing', abs(s['rot'] - 60) < 2 and s['tool'] == 'rotate-view' and js('return __T.count(0, 0, 400, 300, "dark")') == n0, str([s['rot'], s['tool']]))
        ang = js("const f=[...document.querySelectorAll('#dlg-paint .pt-optbar label, #dlg-paint .pt-optpop label')].find(l=>/Angle/.test(l.textContent)); return f ? +f.querySelector('input.pt-num, input[type=number]').value : null")
        check('  the Angle in the options bar follows the view', ang is not None and abs(ang - round(s['rot'])) <= 1, str([ang, s['rot']]))
        shot('b16-rotate-tool-1280', 'The Rotate view tool: the view turned 60° by a drag; the compass points to the top of the picture; Angle, Mirror, Reset view in the options bar')
        keys(Keys.ESCAPE)
        check('  Esc shows the picture upright again', st()['rot'] == 0)
        js("__T.app.setAdvanced(arguments[0])", adv); time.sleep(.3)
        # a path made from a selection stays drawn, turned with the view, while another tool is in use
        js("__T.app.setTool('select-rect')"); gesture([(50, 40), (100, 80), (150, 120)])
        js("return __T.app.ext.run('paths.from-selection', { tolerance: 1 })"); time.sleep(.5)
        js("__T.app.deselect(); __T.app.setTool('brush'); __T.app.view.setTurn(30)"); time.sleep(.5)
        on = js("const [X, Y] = __T.turnedXY(100, 40); return __T.ovBlue(X, Y)"); off = js("const [X, Y] = __T.turnedXY(100, 80); return __T.ovBlue(X, Y)")
        check('the current path is drawn turned with the view while the brush is in use', on and not off, str([on, off, js('return __T.app.paths.length')]))
        js("__T.app.view.setTurn(0, false)")
        errs = js('return __errs') or []
        check('turn: no page errors', not errs, str(errs[:6]))

    @part('navigator')
    def _():
        js("__T.newPicture(800, 600, 'grid'); __T.app.view.zoomTo(2)"); time.sleep(.3)
        menu('Window', 'Navigator'); time.sleep(.8)
        check('Window > Navigator shows the navigator panel', js("return !!document.querySelector('#dlg-paint .pt-nav-cv') && document.querySelector('#dlg-paint .pt-nav-cv').getBoundingClientRect().width > 100"),
              str(js("const c=document.querySelector('#dlg-paint .pt-nav-cv');return c?c.getBoundingClientRect().toJSON():null")))
        fr = js("""const c=document.querySelector('#dlg-paint .pt-nav-cv'), v=__T.app.view, r=c.getBoundingClientRect(), k=r.width/__T.app.doc.width, vr=v.visibleRect();
                   return {k, w: vr.w*k, h: vr.h*k, x: vr.x*k, y: vr.y*k, left: r.left, top: r.top, zoom: v.zoom}""")
        shot('b04-navigator-1280', 'Window > Navigator: the picture with the part on screen framed in red (zoom 200%)')
        c0 = js("const v=__T.app.view; return [(v.W/2-v.px)/v.zoom, (v.H/2-v.py)/v.zoom]")
        sx0, sy0 = fr['left'] + fr['x'] + fr['w'] / 2, fr['top'] + fr['y'] + fr['h'] / 2
        gesture_xy([(sx0, sy0), (sx0 + 20, sy0 + 10), (sx0 + 40, sy0 + 20)])
        c1 = js("const v=__T.app.view; return [(v.W/2-v.px)/v.zoom, (v.H/2-v.py)/v.zoom]")
        check('dragging the frame moves the view by the same part of the picture', abs((c1[0] - c0[0]) - 40 / fr['k']) < 3 and abs((c1[1] - c0[1]) - 20 / fr['k']) < 3, str([c0, c1, fr['k']]))
        z0 = st()['zoom']
        js("const s=document.querySelector('#dlg-paint .pt-nav input[type=range]'); s.value=String(+s.value-150); s.dispatchEvent(new Event('input',{bubbles:true}))"); time.sleep(.3)
        check('the navigator slider zooms out', st()['zoom'] < z0 * 0.8, str([z0, st()['zoom']]))
        js("__T.app.view.zoomTo(4)"); time.sleep(.4)
        fr2 = js("const c=document.querySelector('#dlg-paint .pt-nav-cv'), v=__T.app.view, r=c.getBoundingClientRect(); return [document.querySelector('#dlg-paint .pt-nav-pct').textContent, v.visibleRect().w * r.width / __T.app.doc.width]")
        check('the navigator follows a zoom of the view', fr2[0] == '400%', str(fr2))
        js("__T.app.view.setTurn(30)"); time.sleep(.3)
        shot('b05-navigator-turned-1280', 'Navigator while the view is turned 30°: the frame is turned too')
        js("__T.app.view.setTurn(0); __T.app.view.fit()")
        errs = js('return __errs') or []
        check('navigator: no page errors', not errs, str(errs[:6]))

    @part('views')
    def _():
        js("__T.newPicture(400, 300, 'marks'); __T.app.setAdvanced(false)"); time.sleep(.3)
        w0 = js('return __T.app.view.W')
        menu('Window', 'New view'); time.sleep(.6)
        M = '__T.app.view.mirrors.values().next().value'
        check('Window > New view opens a second view beside the first', js(f'return !!{M} && document.querySelector("#dlg-paint .pt-xv-pane") !== null') and js('return __T.app.view.W') < w0 * 0.6, str([w0, js('return __T.app.view.W')]))
        js(f"{M}.zoomTo(3, 0, 0)"); time.sleep(.3)
        check('each view has its own zoom', abs(js(f'return {M}.zoom') - 3) < 1e-6 and abs(st()['zoom'] - 3) > 0.5, str([js(f'return {M}.zoom'), st()['zoom']]))
        js(f"{M}.fit()")
        # paint in the main view: the second view shows it
        js("__T.app.setColor('fg',[0,0,0,255]); __T.app.setOpt('size', 8); __T.app.setTool('brush')")
        gesture([(150, 120), (200, 125), (250, 130)]); time.sleep(.4)
        X, Y = at(200, 125, M)
        check('a stroke in the main view shows in the second view', js(f'return __T.kind(__T.shown(arguments[0], arguments[1], {M}), "dark")', X, Y), str(js(f'return __T.shown(arguments[0], arguments[1], {M})', X, Y)))
        # paint in the second view: the picture changes
        n0 = js('return __T.count(100, 190, 220, 215, "dark")')
        gesture([(110, 200), (160, 203), (210, 205)], view=M); time.sleep(.3)
        check('painting in the second view changes the picture', js('return __T.count(100, 190, 220, 215, "dark")') > n0 + 200, str([n0, js('return __T.count(100, 190, 220, 215, "dark")')]))
        X, Y = at(160, 203)
        check('  and the main view shows it', js('return __T.kind(__T.shown(arguments[0], arguments[1]), "dark")', X, Y))
        js(f"{M}.setTurn(45)"); time.sleep(.3)
        check('each view has its own turn', abs(js(f'return {M}.rot') - 45) < 1e-6 and st()['rot'] == 0)
        X, Y = js(f'return __T.turnedXY(307, 67, {M})')
        check('the turned second view shows the red square where it belongs', js(f'return __T.kind(__T.shown(arguments[0], arguments[1], {M}), "red")', X, Y))
        shot('b06-two-views-1280', 'Window > New view: two views of one picture side by side, the second one turned 45°')
        js("__T.app.selectAll()"); time.sleep(.3)
        check('the selection shows in both views', js(f'return !!{M}.ants') and js('return !!__T.app.view.ants'))
        js("__T.app.deselect()")
        menu('Window', 'Views one above the other'); time.sleep(.5)
        check('Window > Views one above the other', js("return document.querySelector('#dlg-paint .pt-canvaswrap').classList.contains('pt-xv-v')"))
        menu('Window', 'Close the second view'); time.sleep(.5)
        check('closing gives the main view its room back', js("return !document.querySelector('#dlg-paint .pt-xv-pane')") and abs(js('return __T.app.view.W') - w0) <= 2 and js('return __T.app.view.mirrors.size') == 0, str(js('return __T.app.view.W')))
        errs = js('return __errs') or []
        check('views: no page errors', not errs, str(errs[:6]))

    @part('warp')
    def _():
        js("__T.app.setAdvanced(true); __T.newPicture(400, 300, 'marks'); __T.app.view.fit()"); time.sleep(.4)
        js("const a=__T.app, d=a.doc.layers[0].data, w=400; for (let y=80;y<100;y++) for (let x=100;x<120;x++) d.set([230,20,20,255],(y*w+x)*4); a.view.invalidate()")
        js("__T.app.setTool('select-rect')"); gesture([(100, 80), (200, 150), (300, 220)])
        b = js('return __T.app.selBounds()')
        check('warp: a selection to bend', b and abs(b['x'] - 100) <= 1 and abs(b['w'] - 200) <= 2, str(b))
        menu('Edit', 'Transform', 'Warp')
        check('Edit > Transform > Warp starts a warp of the selection', wait(lambda: js("return __T.app.toolId==='warp' && !!__T.app._tool.ses?.active"), 10), str(st()))
        s0 = js('return __T.sum()')
        net0 = js('return Array.from(__T.app._tool.net.slice(0,2))')
        check('  the grid starts on the selection box', near(net0, [b['x'], b['y']], 0.01), str(net0))
        gesture([(b['x'], b['y']), (80, 65), (60, 50)])
        net1 = js('return Array.from(__T.app._tool.net.slice(0,2))')
        check('warp: dragging the top left corner moves it', near(net1, [60, 50], 1.01), str(net1))
        check('  the live picture shows the change (and the picture is not changed yet)', js('return __T.app.view.extras.size>0') and js('return __T.sum()') == s0)
        time.sleep(.3); shot('b07-warp-1280', 'Edit > Transform > Warp: the corner of the grid dragged; live preview')
        keys(Keys.ENTER); idle(30); time.sleep(.3)
        red = js('return __T.count(60, 50, 85, 75, "red", 0)')
        check('warp: Enter puts it down (one undo step "Warp")', st()['names'][-1] == 'Warp' and not js('return !!__T.app._tool.ses?.active'), str(st()['names']))
        check('  the red corner moved with the grid corner', red > 60, str(red))
        js("__T.app.undo()"); idle()
        check('  Undo brings back the picture', js('return __T.sum()') == s0 and js('return __T.count(100, 80, 120, 100, "red", 0)') == 400)
        # a style: Arch, then Esc leaves the picture as it was
        js("__T.app.setTool('brush'); __T.api('transform.warp').settings.set('style','custom')"); menu('Edit', 'Transform', 'Warp'); wait(lambda: js("return !!__T.app._tool.ses?.active"), 10)
        sel = js("const s=[...document.querySelectorAll('#dlg-paint select')].find(x=>x.getAttribute('aria-label')==='Warp'); if(!s) return false; s.value='arch'; s.dispatchEvent(new Event('change',{bubbles:true})); return true")
        time.sleep(.5)
        top = js("const t=__T.app._tool, m=t.mesh(false); let y=1e9; for (let i=1;i<m.xy.length;i+=2) y=Math.min(y,m.xy[i]); return [y, t.rect.y]")
        check('warp: the Arch style bends the top up', sel and top[0] < top[1] - 20, str([sel, top]))
        shot('b08-warp-arch-1280', 'Warp style Arch (Bend 50%) with its bend handle; the options bar shows Bend, H and V')
        keys(Keys.ESCAPE); time.sleep(.3)
        check('warp: Esc cancels and leaves the picture unchanged', not js('return !!__T.app._tool.ses?.active') and js('return __T.sum()') == s0)
        js("__T.api('transform.warp').settings.set('style','custom'); __T.app.deselect()")
        # in a view turned by 30 degrees the handles are hit where they are shown
        js("__T.app.view.setTurn(30); __T.app.view.fit(); __T.app.setTool('brush')"); menu('Edit', 'Transform', 'Warp'); wait(lambda: js("return !!__T.app._tool.ses?.active"), 10)
        r = js('return __T.app._tool.rect')
        gesture_xy([turned_at(r['x'] + r['w'], r['y'] + r['h']), turned_at(r['x'] + r['w'] + 10, r['y'] + r['h'] - 10), turned_at(r['x'] + r['w'] + 20, r['y'] + r['h'] - 20)])
        net = js('return Array.from(__T.app._tool.net.slice(30,32))')
        check('warp at 30°: the corner handle follows the pointer', near(net, [r['x'] + r['w'] + 20, r['y'] + r['h'] - 20], 1.5), str([net, r]))
        time.sleep(.3); shot('b09-warp-turned-1280', 'Warp in a view turned 30°: the grid and handles turn with the picture')
        keys(Keys.ESCAPE); js("__T.app.view.setTurn(0)")
        # holding R and dragging turns the view during a warp; the warp stays open (R does not pick the blur tool)
        js("__T.app.setTool('brush')"); menu('Edit', 'Transform', 'Warp'); wait(lambda: js("return !!__T.app._tool.ses?.active"), 10)
        c = js("const r=__T.app.view.stage.getBoundingClientRect(); return [r.left + r.width/2, r.top + r.height/2]")
        gesture_xy([(c[0] + 150, c[1]), (c[0] + 140, c[1] + 40), (c[0] + 120, c[1] + 80)], hold='r'); time.sleep(.3)
        check('warp: R + drag turns the view and the warp stays open', abs(js('return __T.app.view.rot')) > 5 and js("return __T.app.toolId==='warp' && !!__T.app._tool.ses?.active"), str([js('return __T.app.view.rot'), st()['tool']]))
        keys(Keys.ESCAPE); js("__T.app.view.setTurn(0)")
        errs = js('return __errs') or []
        check('warp: no page errors', not errs, str(errs[:6]))

    @part('puppet')
    def _():
        js("__T.twoLayers(400, 300, rect => rect(100, 140, 300, 160, [230, 20, 20, 255])); __T.app.view.fit()"); time.sleep(.4)
        menu('Edit', 'Transform', 'Puppet warp')
        check('Edit > Transform > Puppet warp puts a mesh on the layer\'s content', wait(lambda: js("return __T.app.toolId==='puppet' && !!__T.app._tool.ses?.active && __T.app._tool.tris.length > 20"), 10), str(st()))
        for x in (110, 200, 290): gesture([(x, 150)]); time.sleep(.15)
        check('puppet: three clicks put three pins', js('return __T.app._tool.pins.length') == 3)
        gesture([(290, 150), (290, 130), (290, 110), (290, 100)]); time.sleep(.5)
        tip = js("const t=__T.app._tool, p=t.pins[2]; return [p.x, p.y]")
        check('puppet: the dragged pin is where it was dragged', near(tip, [290, 100], 1.5), str(tip))
        shot('b10-puppet-1280', 'Edit > Transform > Puppet warp: the mesh, three pins, the right end dragged up')
        keys(Keys.ENTER); idle(30); time.sleep(.3)
        check('puppet: Enter puts it down as one undo step', st()['names'][-1] == 'Puppet warp', str(st()['names']))
        up = js('return __T.count(280, 92, 300, 110, "red", 1)'); left = js('return __T.count(100, 140, 120, 160, "red", 1)'); mid0 = js('return __T.count(195, 140, 205, 160, "red", 1)')
        check('  the right end of the bar is up, the left end stays, the middle follows', up > 100 and left > 300 and mid0 > 0, str([up, left, mid0]))
        check('  the bar bends without tearing (it stays one piece)', js("let n=0; for (let x=110;x<=290;x+=5){ let f=false; for (let y=60;y<200;y++){ const p=__T.lp(x,y,1); if (p[3]>200){f=true;break;} } if(!f) n++; } return n") == 0)
        js("__T.app.undo()"); idle()
        errs = js('return __errs') or []
        check('puppet: no page errors', not errs, str(errs[:6]))

    @part('cage')
    def _():
        js("__T.app.setTool('brush'); __T.newPicture(400, 300, 'marks'); __T.app.view.fit()"); time.sleep(.4)
        s0 = js('return __T.sum()')
        menu('Edit', 'Transform', 'Cage'); time.sleep(.4)
        check('Edit > Transform > Cage chooses the cage tool', st()['tool'] == 'cage')
        for (x, y) in [(280, 40), (340, 40), (340, 100), (280, 100)]: gesture([(x, y)]); time.sleep(.1)
        gesture([(280, 40)]); time.sleep(.4)
        check('cage: clicking the first point closes the cage and lifts its inside', js("return __T.app._tool.closed && !!__T.app._tool.ses?.active"), str(js('return [__T.app._tool.closed, __T.app._tool.src]')))
        gesture([(340, 100), (360, 120), (380, 140)]); time.sleep(.5)
        shot('b11-cage-1280', 'Edit > Transform > Cage: the cage closed and its corner dragged; the inside follows')
        check('  the picture is not changed before Enter', js('return __T.sum()') == s0)
        keys(Keys.ENTER); idle(30); time.sleep(.3)
        grown = js('return __T.count(316, 76, 345, 105, "red", 0)')
        check('cage: Enter puts it down; the red square inside is stretched toward the dragged corner', st()['names'][-1] == 'Cage' and grown > 40, str([st()['names'][-1], grown]))
        js("__T.app.undo()"); idle()
        check('  Undo brings back the picture', js('return __T.sum()') == s0)
        # a cage made smaller: without Fill the original shows where the cage left; with Fill that place gets colour 2
        js("__T.app.setColor('bg', [10, 200, 10, 255])")
        def shrink(fill):
            js("__T.api('transform.cage').settings.set('fill', arguments[0]); __T.app.setTool('brush'); __T.app.setTool('cage')", fill); time.sleep(.4)
            for (x, y) in [(280, 40), (340, 40), (340, 100), (280, 100), (280, 40)]: gesture([(x, y)]); time.sleep(.1)
            gesture([(340, 100), (325, 85), (310, 70)]); time.sleep(.3); keys(Keys.ENTER); idle(30); time.sleep(.2)
            v = js('return __T.lp(336, 96, 0)'); js("__T.app.undo()"); idle(); return v
        keep, filled = shrink(False), shrink(True)
        check('cage: without Fill the original stays where the cage left (as in GIMP)', keep[:3] == [255, 255, 255], str(keep))
        check('cage: with Fill that place gets colour 2', filled[:3] == [10, 200, 10], str(filled))
        js("__T.api('transform.cage').settings.set('fill', false); __T.app.setColor('bg', [255, 255, 255, 255])")
        errs = js('return __errs') or []
        check('cage: no page errors', not errs, str(errs[:6]))

    @part('cubism')
    def _():
        js("__T.app.setTool('brush'); __T.newPicture(400, 300, 'photo'); __T.app.view.fit()"); time.sleep(.3)
        s0 = js('return __T.sum()')
        menu('Effects', 'Artistic*', 'Cubism*')
        check('Effects > Artistic > Cubism opens its window', dlg_wait(None, 15), str(js('return __T.dlgTitle()')))
        time.sleep(1.2); shot('b12-cubism-1280', 'Effects > Artistic > Cubism: Tile size, Tile saturation, Background colour, live preview')
        dlg_btn('OK'); no_dlg(20); idle(30)
        check('cubism: OK changes the picture as one undo step', js('return __T.sum()') != s0 and 'Cubism' in st()['names'][-1], str(st()['names'][-1:]))
        errs = js('return __errs') or []
        check('cubism: no page errors', not errs, str(errs[:6]))

    @part('cas')
    def _():
        # the red disc selected; Image > Content-aware scale… 75 %: the picture shrinks, the disc keeps its size and shape
        js("__T.app.setTool('brush'); __T.app.setAdvanced(true); __T.discPicture(160, 100, 80, 50, 25)"); time.sleep(.4)
        red0 = js('return __T.count(0, 0, 160, 100, "red", 0)')
        js("__T.app.setTool('select-ellipse')"); gesture([(50, 20), (80, 50), (110, 80)])
        check('content-aware scale: the disc is selected', js('return !!__T.app.sel'))
        menu('Image', 'Content-aware scale…')
        check('Image > Content-aware scale… opens its window', dlg_wait(None, 15) and js("return !!__T.topDlg()?._cas"), str(js('return __T.dlgTitle()')))
        pv = jsa("__T.topDlg()._cas.previewReady().then(p => done(p && [p.width, p.height, p.values.protect]))")
        check('  the preview starts at 80 % by 100 % and protects the selection', pv == [128, 100, 'selection'], str(pv))
        js("const k=__T.topDlg().querySelector('.pt-cas-keep'); if(!k.checked){k.checked=true; k.dispatchEvent(new Event('change',{bubbles:true}));} __T.setNum('.pt-cas-w input.pt-num', 75)")
        pv = jsa("__T.topDlg()._cas.previewReady().then(p => done(p && [p.width, p.height]))")
        check('  75 % with Keep the proportions: the preview is 120 × 75', pv == [120, 75], str(pv))
        time.sleep(.3); shot('b14-cas-1280', 'Image > Content-aware scale… at 75 %: the selected red disc keeps its shape in the preview')
        dlg_btn('OK'); no_dlg(30); idle(60); time.sleep(.3)
        size = js('return [__T.app.doc.width, __T.app.doc.height]')
        check('content-aware scale: OK makes the picture 120 × 75 as one undo step', size == [120, 75] and st()['names'][-1] == 'Content-aware scale', str([size, st()['names'][-1:]]))
        red1 = js('return __T.count(0, 0, 120, 75, "red", 0)')
        box = js("let x0=1e9,y0=1e9,x1=-1,y1=-1; for(let y=0;y<75;y++)for(let x=0;x<120;x++) if(__T.kind(__T.lp(x,y,0),'red')){x0=Math.min(x0,x);x1=Math.max(x1,x);y0=Math.min(y0,y);y1=Math.max(y1,y);} return [x1-x0+1,y1-y0+1]")
        check('  the protected red disc keeps its size and stays round', abs(red1 - red0) <= 0.03 * red0 and abs(box[0] - box[1]) <= 2 and abs(box[0] - 50) <= 2, str([red0, red1, box]))
        js("__T.app.undo()"); idle()
        check('  Undo gives back the 160 × 100 picture', js('return [__T.app.doc.width, __T.app.doc.height]') == [160, 100])
        # Cancel in the window changes nothing
        s0 = js('return __T.sum()'); menu('Image', 'Content-aware scale…'); dlg_wait(None, 15); dlg_btn('Cancel'); no_dlg(10)
        check('content-aware scale: Cancel leaves the picture as it was', js('return __T.sum()') == s0 and js('return [__T.app.doc.width, __T.app.doc.height]') == [160, 100])
        # a big picture: the progress bar's Cancel stops it and the picture stays
        js("__T.app.deselect(); __T.discPicture(1400, 900, 700, 450, 150)"); time.sleep(.4)
        s0 = js('return __T.sum()'); menu('Image', 'Content-aware scale…'); dlg_wait(None, 15)
        jsa("__T.topDlg()._cas.previewReady().then(() => done(1))")
        dlg_btn('OK'); no_dlg(10)
        got = wait(lambda: js("const b=document.querySelector('#dlg-paint .pt-progress'); return !!b && !b.hidden && !!b.querySelector('button')"), 15, .05)
        if got: js("document.querySelector('#dlg-paint .pt-progress button').click()")
        idle(30); time.sleep(.5)
        check('content-aware scale on 1.3 MP: the progress bar\'s Cancel stops it and the picture stays', got and js('return __T.sum()') == s0 and js('return [__T.app.doc.width, __T.app.doc.height]') == [1400, 900], str([got, js('return [__T.app.doc.width, __T.app.doc.height]')]))
        errs = js('return __errs') or []
        check('content-aware scale: no page errors', not errs, str(errs[:6]))

    @part('liquify')
    def _():
        L = '__T.topDlg()._liquify'
        def lq_drag(pts, tool, size):
            js(f"{L}.setTool(arguments[0]); {L}.opts.size = arguments[1]", tool, size)
            xy = [js(f"const p={L}.toClient(arguments[0], arguments[1]); return [p.x, p.y]", x, y) for x, y in pts]
            gesture_xy(xy, pause=.4)
        def ctrl(k, shift=False):
            ac = webdriver.ActionChains(d).key_down(Keys.CONTROL)
            if shift: ac = ac.key_down(Keys.SHIFT)
            ac = ac.send_keys(k)
            if shift: ac = ac.key_up(Keys.SHIFT)
            ac.key_up(Keys.CONTROL).perform(); time.sleep(.4)
        js("__T.app.setTool('brush'); __T.app.setAdvanced(true); __T.gridPicture(2000, 1500)"); time.sleep(.5)
        s0, n0 = js('return __T.sum()'), st()['index']
        menu('Effects', 'Liquify…')
        check('Effects > Liquify… opens the Liquify window', dlg_wait(None, 15) and js(f"return !!{L}"), str(js('return __T.dlgTitle()')))
        time.sleep(.8)
        r = js("const r=__T.topDlg().getBoundingClientRect(); return [r.left, r.top, r.width, r.height, innerWidth, innerHeight]")
        check('  the window fills Paint\'s window (1280 × 800)', r[0] <= 10 and r[1] <= 10 and r[2] >= r[4] - 20 and r[3] >= r[5] - 20, str(r))
        lq_drag([(1000 + 2 * k, 750) for k in range(21)], 'warp', 120)
        f = js(f"return {L}.field(1040, 750)")
        check('liquify: Forward warp moves the picture with the brush (field about -40, 0)', abs(f['dx'] + 40) <= 4 and abs(f['dy']) <= 2, str(f))
        stt = js(f"return {L}.stats()")
        print(f"  liquify frame times at 1280 x 800 on 2000 x 1500: {stt}", flush=True)
        check('  the brush draws at a smooth frame rate (95 % of frames under 33 ms)', stt['frames'] > 0 and stt['p95Ms'] < 33, str(stt))
        ctrl('z')
        check('liquify: Ctrl+Z in the window takes the stroke back', abs(js(f"return {L}.field(1040, 750)")['dx']) < 0.5, str(js(f"return {L}.field(1040, 750)")))
        ctrl('z', shift=True)
        check('  and Ctrl+Shift+Z brings it again', abs(js(f"return {L}.field(1040, 750)")['dx'] + 40) <= 4, str(js(f"return {L}.field(1040, 750)")))
        lq_drag([(900 + 10 * k, 1000) for k in range(21)], 'freeze', 30)
        check('liquify: Freeze paints a frozen strip', js(f"return {L}.freezeAt(1000, 1000)") > 0.9, str(js(f"return {L}.freezeAt(1000, 1000)")))
        lq_drag([(1000 + 2 * k, 1000) for k in range(21)], 'warp', 120)
        check('  a warp over the frozen strip leaves it where it was', abs(js(f"return {L}.field(1040, 1000)")['dx']) < 1, str(js(f"return {L}.field(1040, 1000)")))
        lq_drag([(700, 500)] * 12, 'twirl', 200)
        time.sleep(.3); shot('b15-liquify-1280', 'Effects > Liquify…: the black square pushed right (Forward warp), a twirl, a frozen strip (red); tools left, settings right')
        keys(Keys.ENTER); no_dlg(15); idle(60); time.sleep(.3)
        check('liquify: OK puts it into the picture as one undo step "Liquify"', st()['names'][-1] == 'Liquify' and st()['index'] == n0 + 1, str([st()['names'][-2:], st()['index'], n0]))
        check('  the black square was pushed right', js('return __T.kind(__T.lp(1060, 750, 0), "dark")') and not js('return __T.kind(__T.lp(1060, 700, 0), "dark")'), str([js('return __T.lp(1060, 750, 0)'), js('return __T.lp(1060, 700, 0)')]))
        js("__T.app.undo()"); idle()
        check('  Undo gives back the exact picture', js('return __T.sum()') == s0)
        menu('Effects', 'Liquify…'); dlg_wait(None, 15); time.sleep(.6)
        lq_drag([(1000 + 2 * k, 750) for k in range(21)], 'warp', 120)
        keys(Keys.ESCAPE); no_dlg(10); idle()
        check('liquify: Esc closes the window and leaves the picture as it was', js('return __T.sum()') == s0 and st()['index'] == n0 and not js('return !!__T.topDlg()'), str([st()['index'], n0]))
        errs = js('return __errs') or []
        check('liquify: no page errors', not errs, str(errs[:6]))

    @part('tabs')
    def _():
        # pictures in tabs (on by default): each picture keeps its own view turn; a new picture is upright
        js("__T.app.setTool('brush'); __T.newPicture(400, 300, 'marks')"); time.sleep(.4)
        tab = "return document.querySelector('#dlg-paint .pt-tab[aria-selected=true]')?.dataset.id || null"
        first = js(tab)
        js("__T.app.view.setTurn(30)"); time.sleep(.2)
        js("__T.newPicture(300, 200, 'marks')"); time.sleep(.5)
        second = js(tab)
        check('tabs: a picture opened in a new tab is shown upright', first and second and first != second and st()['rot'] == 0, str([first, second, st()['rot']]))
        d.find_element(By.CSS_SELECTOR, f'#dlg-paint .pt-tab[data-id="{first}"]').click(); time.sleep(.6)
        check('tabs: back on the first picture its view is turned 30° again', js(tab) == first and abs(st()['rot'] - 30) < 1e-6, str([js(tab), st()['rot']]))
        X, Y = turned_at(307, 67)
        check('  and shows the red square where it belongs', js('return __T.kind(__T.shown(arguments[0], arguments[1]), "red")', X, Y))
        d.find_element(By.CSS_SELECTOR, f'#dlg-paint .pt-tab[data-id="{second}"]').click(); time.sleep(.6)
        check('tabs: the second picture is still upright', js(tab) == second and st()['rot'] == 0, str([js(tab), st()['rot']]))
        js("__T.app.view.setTurn(0)")
        errs = js('return __errs') or []
        check('tabs: no page errors', not errs, str(errs[:6]))

    @part('featurelayers')
    def _():
        # group C's feature layers (an adjustment layer with a mask, a live filter) in a turned view and in the second view
        js("""__T.app.setTool('brush'); __T.app.setAdvanced(true); const W = 400, H = 300, d = new Uint8ClampedArray(W * H * 4);
          for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) d.set(x < 200 ? (y < 150 ? [200, 40, 40, 255] : [40, 60, 200, 255]) : (y < 150 ? [40, 160, 60, 255] : [220, 200, 40, 255]), (y * W + x) * 4);
          __T.app.openDoc({ width: W, height: H, resolution: 96, layers: [{ name: 'Background', x: 0, y: 0, width: W, height: H, data: d, opacity: 1, visible: true, blend: 'normal' }] }, 'test-quarters.png');
          __T.app.view.setTurn(0, false); __T.app.view.fit();
          const P = __T.api('view.turn'), m = P.makeMask(); for (let y = 0; y < H; y++) m.data.fill(255, y * W, y * W + 200); P.setSelection(m);""")
        time.sleep(.3)
        menu('Adjustments', 'New adjustment layer', 'Invert…')
        ok = dlg_wait('Invert'); dlg_btn('OK'); no_dlg(); time.sleep(.6)
        check('an Invert adjustment layer whose mask is the left half', ok and js("const l = __T.app.doc.layers[__T.app.doc.layers.length - 1]; return l.ext?.type === 'adjust' && !!l.mask"))
        def shown(x, y, mirror=False):
            v = '__T.app.view.mirrors.values().next().value' if mirror else '__T.app.view'
            return js(f"const v = {v}, s = v.stage.getBoundingClientRect(), p = v.toScreen(arguments[0], arguments[1]), r = v.cv.getBoundingClientRect(), k = v.cv.width / r.width; return Array.from(v.cv.getContext('2d').getImageData(Math.round((s.left + p.x - r.left) * k), Math.round((s.top + p.y - r.top) * k), 1, 1).data)", x, y)
        spots = [(100, 75), (300, 75), (100, 225), (300, 225)]
        # what each spot should look like: the flattened picture (feature layers included) there
        def want(): return js("const img = __T.api('view.turn').renderImage(), W = __T.app.doc.width; return arguments[0].map(([x, y]) => Array.from(img.data.subarray((y * W + x) * 4, (y * W + x) * 4 + 3)))", [list(p) for p in spots])
        def same(mirror=False):
            w = want(); r = [shown(x, y, mirror)[:3] for x, y in spots]
            return all(near(a, b, 12) for a, b in zip(r, w)), [r, w]
        w = want()
        check('upright: the left half is inverted, the right half is not', near(w[0], [55, 215, 215], 3) and near(w[1], [40, 160, 60], 3) and near(w[2], [215, 195, 55], 3) and same()[0], str(same()[1]))
        js("__T.app.view.setTurn(30)"); time.sleep(.6)
        ok, r = same(); check('turned 30°: the adjustment layer and its mask lie on the same picture parts', ok, str(r))
        js("__T.app.view.setTurn(-120, true)"); time.sleep(.6)
        ok, r = same(); check('turned −120° and mirrored: the same', ok, str(r))
        shot('b19-adjust-layer-turned-1280', 'an Invert adjustment layer masked to the left half, the view turned −120° and mirrored')
        js("__T.app.view.setTurn(0, false)"); menu('Window', 'New view'); time.sleep(.5)
        js("const m = __T.app.view.mirrors.values().next().value; m.setTurn(45); m.fit()"); time.sleep(.8)
        ok, r = same(True); check('the second view (turned 45°) shows the adjustment layer the same', ok, str(r))
        # a live filter (Posterize) on the picture layer instead
        js("const P = __T.api('view.turn'); for (const l of [...__T.app.doc.layers]) if (l.ext?.type === 'adjust') P.removeLayer(l); __T.app.setActive(0);")
        menu('Layer', 'Live filters', 'Add live filter…')
        ok = dlg_wait('Add a live filter')
        js("const g = __T.topDlg(), s = g.querySelector('input[type=search]'); s.value = 'Posterize'; s.dispatchEvent(new Event('input'));"); time.sleep(.3)
        dlg_btn('Next'); ok = ok and dlg_wait('Live filter: Posterize'); dlg_btn('OK'); no_dlg(); idle(30)
        live = lambda: js("return __T.app.doc.layers[0].ext?.type || null") == 'live' and not near(want()[1], [40, 160, 60], 2)
        check('a live Posterize filter on the picture layer', ok and wait(live, 15), str(want()))
        wait(lambda: same()[0], 10)
        ok, r = same(); check('upright main view: the picture is shown posterized', ok, str(r))
        wait(lambda: same(True)[0], 10)
        ok, r = same(True); check('the second view (turned 45°) shows the live filter too', ok, str(r))
        js("__T.app.view.setTurn(75)"); time.sleep(.8)
        ok, r = same(); check('the main view turned 75° shows it too', ok, str(r))
        shot('b19b-live-filter-two-views-1280', 'a live Posterize filter, main view turned 75°, second view turned 45°')
        menu('Window', 'Close the second view'); js("__T.app.view.setTurn(0, false)")
        errs = js('return __errs') or []
        check('feature layers: no page errors', not errs, str(errs[:6]))

    @part('proof')
    def _():
        # View > Proof colours (group E) in a turned view and in the second view: the proof lies on the picture where it is shown
        js("__T.app.setTool('brush'); __T.app.setAdvanced(true); __T.newPicture(400, 300, 'photo'); __T.app.view.setTurn(0, false); __T.app.view.fit()"); time.sleep(.4)
        menu('View', 'Proof colours'); time.sleep(1.5)
        # the overlay over a picture point is the proof of the picture shown under it (opaque, and close to the shown colour)
        probe = """const v = arguments[2] ? __T.app.view.mirrors.values().next().value : __T.app.view, r = v.ov.getBoundingClientRect(), k = v.ov.width / r.width;
          const x = Math.round((arguments[0] - r.left) * k), y = Math.round((arguments[1] - r.top) * k);
          const a = Array.from(v.ov.getContext('2d').getImageData(x, y, 1, 1).data), b = Array.from(v.cv.getContext('2d').getImageData(x, y, 1, 1).data); return [a, b];"""
        def proof_at(x, y, mirror=False):
            X, Y = js(f"const v = {'__T.app.view.mirrors.values().next().value' if mirror else '__T.app.view'}, r = v.stage.getBoundingClientRect(), p = v.toScreen(arguments[0], arguments[1]); return [r.left + p.x, r.top + p.y]", x, y)
            return js(probe, X, Y, mirror)
        # (a colour CMYK cannot print comes out duller, so a turned proof is compared with the upright proof of the same spot)
        def close(a, b, t=45): return a[3] > 200 and b[3] > 200 and all(abs(a[i] - b[i]) <= t for i in range(3))
        pts = [(60, 60), (340, 60), (200, 150), (60, 240), (340, 240), (150, 120), (250, 180)]
        up = [proof_at(x, y) for x, y in pts]
        a, b = up[2]
        check('proof colours: the proof covers the picture (upright view)', a[3] > 200 and all(abs(a[i] - b[i]) <= 60 for i in range(3)), str([a, b]))
        js("__T.app.view.setTurn(30)"); time.sleep(1.5)
        res = [proof_at(x, y) for x, y in pts[:5]]
        check('proof colours in a view turned 30°: the proof lies on the picture where it is shown (as the upright proof there)', all(close(r[0], u[0]) for r, u in zip(res, up)), str([(r[0], u[0]) for r, u in zip(res, up)]))
        out = js("const v=__T.app.view, r=v.ov.getBoundingClientRect(), k=v.ov.width/r.width; const q=v.toScreen(-20, -20); const d=v.ov.getContext('2d').getImageData(Math.round(q.x*k), Math.round(q.y*k), 1, 1).data; return Array.from(d)")
        check('  and the backdrop beside the turned picture shows no proof paper', out[3] < 30, str(out))
        shot('b17-proof-turned-1280', 'View > Proof colours with the view turned 30°: the proof lies on the turned picture')
        js("__T.app.view.setTurn(0)"); menu('Window', 'New view'); time.sleep(.5)
        js("const m=__T.app.view.mirrors.values().next().value; m.setTurn(45); m.zoomTo(1.5)"); time.sleep(1.5)
        res = [proof_at(x, y, True) for x, y in pts[5:] + pts[2:3]] # (spots the second view shows)
        check('proof colours in the second view (turned 45°, zoom 150 %): the proof lies on the picture there too', all(close(r[0], u[0]) for r, u in zip(res, up[5:] + up[2:3])), str([(r[0], u[0]) for r, u in zip(res, up[5:] + up[2:3])]))
        shot('b18-proof-two-views-1280', 'Proof colours in both views; the second view turned 45°')
        menu('Window', 'Close the second view'); menu('View', 'Proof colours'); time.sleep(.3)
        errs = js('return __errs') or []
        check('proof: no page errors', not errs, str(errs[:6]))

    @part('morebox')
    def _():
        # the options bar's "More" box opens under the bar, in the same place, also when the view is turned
        js("__T.app.setAdvanced(true); __T.twoLayers(400, 300, rect => rect(100, 140, 300, 160, [230, 20, 20, 255])); __T.app.view.fit(); __T.app.setTool('puppet')"); time.sleep(.6)
        box = "const b=document.querySelector('#dlg-paint .pt-optmore'); if(!b||b.hidden) return null; b.click(); const p=document.querySelector('#dlg-paint .pt-optpop'), bar=b.closest('.pt-optbar')||b.parentElement; const r=p.getBoundingClientRect(), q=bar.getBoundingClientRect(), out=[Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(q.bottom), p.hidden]; b.click(); return out"
        flat = js(box)
        js("__T.app.view.setTurn(30)"); time.sleep(.4)
        turned = js(box)
        check('the options bar has a More box to open (Puppet warp at 1280)', flat is not None, str(flat))
        check('the More box opens under the bar while the view is turned, where it opens unturned', turned is not None and turned == flat and abs(turned[1] - turned[3]) < 12 and not turned[4], str([flat, turned]))
        js("__T.app.view.setTurn(30); document.querySelector('#dlg-paint .pt-optmore').click()"); time.sleep(.3)
        shot('b13-morebox-turned-1280', 'The » More box of Puppet warp opened while the view is turned 30°: it stays under the bar')
        keys(Keys.ESCAPE); keys(Keys.ESCAPE); js("__T.app.view.setTurn(0); __T.app.setTool('brush')")

    # ================= phone width =================
    @part('phone')
    def _():
        launch(390, 780)
        check('Paint opens at 390 px', install_helpers() is True)
        js("__T.newPicture(400, 300, 'marks'); __T.app.view.setTurn(-20)"); time.sleep(.5)
        shot('b20-turned-390', 'Turned view at 390 px (status bar: angle and Reset)')
        X, Y = turned_at(307, 67)
        check('phone: the turned view shows the red square where it belongs', js('return __T.kind(__T.shown(arguments[0], arguments[1]), "red")', X, Y))
        rb = js("const b=document.querySelector('#dlg-paint .pt-xturn button'); if(!b) return null; const r=b.getBoundingClientRect(); return [r.right <= innerWidth + 1, r.width > 0]")
        check('phone: the Reset button of the turned view can be pressed', rb == [True, True], str(rb))
        js("__T.app.view.setTurn(0)")
        # on a phone (no R key) the Rotate view tool turns the view with one finger; the simple view reaches it from the View menu
        menu('View', 'Rotate view', 'Turn by dragging (Rotate view tool)'); time.sleep(.3)
        check('phone: View > Rotate view > Turn by dragging picks the Rotate view tool', st()['tool'] == 'rotate-view', str(st()['tool']))
        r = js("const r=__T.app.view.stage.getBoundingClientRect(); return [r.left + r.width/2, r.top + r.height/2]")
        ab = ActionBuilder(d, mouse=PointerInput(interaction.POINTER_TOUCH, 'finger'), duration=40); pa = ab.pointer_action
        pts = [(r[0] + 120 * math.cos(math.radians(a)), r[1] + 120 * math.sin(math.radians(a))) for a in range(0, 48, 4)]
        pa.move_to_location(int(pts[0][0]), int(pts[0][1])); pa.pointer_down()
        for X, Y in pts[1:]: pa.move_to_location(int(X), int(Y))
        pa.pointer_up(); ab.perform(); time.sleep(.4)
        check('phone: one finger turns the view with the Rotate view tool', abs(st()['rot'] - 44) < 3, str(st()['rot']))
        shot('b29-rotate-tool-390', 'Rotate view tool at 390 px after a one-finger turn (compass in the middle)')
        js("__T.app.view.setTurn(0); __T.app.setTool('brush')")
        menu('Window', 'New view'); time.sleep(.6)
        check('phone: a narrow window puts the second view below the first', js("return document.querySelector('#dlg-paint .pt-canvaswrap').classList.contains('pt-xv-v')"))
        shot('b21-two-views-390', 'Two views at 390 px, one above the other')
        bar = js("return [...document.querySelectorAll('#dlg-paint .pt-xv-bar button')].filter(b=>!b.hidden).map(b=>{const r=b.getBoundingClientRect();return r.right<=innerWidth+1&&r.left>=-1&&r.width>=20})")
        check('phone: every button of the second view can be pressed', bar and all(bar), str(bar))
        menu('Window', 'Close the second view'); time.sleep(.3)
        menu('Window', 'Navigator'); time.sleep(.8)
        shot('b22-navigator-390', 'Navigator at 390 px (the panels slide in over the picture)')
        nv = js("const c=document.querySelector('#dlg-paint .pt-nav-cv'); if(!c) return null; const r=c.getBoundingClientRect(); return [r.width, r.right <= innerWidth + 1]")
        check('phone: the navigator fits', nv and nv[0] > 100 and nv[1], str(nv))
        js("__T.app.shell.root.classList.remove('pt-panels-open'); __T.app.view.resize(); __T.app.setAdvanced(false); __T.newPicture(400, 300, 'marks'); __T.app.view.fit()"); time.sleep(.4)
        menu('Edit', 'Transform', 'Warp')
        check('phone: warp starts', wait(lambda: js("return !!__T.app._tool.ses?.active"), 10))
        time.sleep(.4); shot('b23-warp-390', 'Warp at 390 px: grid on the picture; Apply stays visible in the options bar')
        ap = js("const b=[...document.querySelectorAll('#dlg-paint .pt-optbar button')].find(x=>x.textContent.includes('Apply')); if(!b) return null; const r=b.getBoundingClientRect(); return [r.left>=0, r.right<=innerWidth+1, r.width>0]")
        check('phone: the Apply button of Warp can be pressed', ap == [True, True, True], str(ap))
        keys(Keys.ESCAPE)
        js("__T.twoLayers(400, 300, rect => rect(100, 140, 300, 160, [230, 20, 20, 255])); __T.app.view.fit()"); time.sleep(.3)
        menu('Edit', 'Transform', 'Puppet warp'); wait(lambda: js("return !!__T.app._tool.ses?.active"), 10)
        for x in (110, 290): gesture([(x, 150)]); time.sleep(.15)
        gesture([(290, 150), (290, 120), (290, 100)]); time.sleep(.5)
        shot('b24-puppet-390', 'Puppet warp at 390 px: pins and mesh')
        keys(Keys.ESCAPE)
        js("__T.app.setTool('brush'); __T.newPicture(400, 300, 'marks'); __T.app.view.fit()"); time.sleep(.3)
        menu('Edit', 'Transform', 'Cage'); time.sleep(.3)
        for (x, y) in [(280, 40), (340, 40), (340, 100), (280, 100), (280, 40)]: gesture([(x, y)]); time.sleep(.1)
        gesture([(340, 100), (360, 120), (380, 140)]); time.sleep(.5)
        check('phone: the cage closes and bends', js("return __T.app._tool.closed && !!__T.app._tool.ses?.active"))
        shot('b25-cage-390', 'Cage at 390 px: the cage and its dragged corner')
        keys(Keys.ESCAPE); js("__T.app.setTool('brush'); __T.newPicture(400, 300, 'photo'); __T.app.view.fit()")
        menu('Effects', 'Artistic*', 'Cubism*')
        check('phone: the Cubism window opens', dlg_wait(None, 15))
        time.sleep(1.2); shot('b26-cubism-390', 'Cubism window at 390 px')
        fit = js("const d=__T.topDlg(); if(!d) return null; const r=d.getBoundingClientRect(); return [r.left>=-1, r.right<=innerWidth+1]")
        check('phone: the Cubism window fits the screen', fit == [True, True], str(fit))
        dlg_btn('Cancel'); no_dlg(10)
        js("__T.discPicture(160, 100, 80, 50, 25)"); time.sleep(.3)
        menu('Image', 'Content-aware scale…')
        check('phone: the Content-aware scale window opens', dlg_wait(None, 15))
        jsa("__T.topDlg()._cas.previewReady().then(() => done(1))"); time.sleep(.3)
        shot('b27-cas-390', 'Content-aware scale window at 390 px')
        fit = js("const d=__T.topDlg(); if(!d) return null; const r=d.getBoundingClientRect(), ok=[...d.querySelectorAll('button')].filter(b=>b.getClientRects().length).every(b=>{const q=b.getBoundingClientRect(); return q.left>=-1&&q.right<=innerWidth+1;}); return [r.left>=-1, r.right<=innerWidth+1, ok]")
        check('phone: the Content-aware scale window and its buttons fit the screen', fit == [True, True, True], str(fit))
        dlg_btn('Cancel'); no_dlg(10)
        js("__T.newPicture(400, 300, 'photo')"); time.sleep(.3)
        menu('Effects', 'Liquify…')
        check('phone: the Liquify window opens', dlg_wait(None, 15) and js("return !!__T.topDlg()._liquify"))
        time.sleep(.8); shot('b28-liquify-390', 'Liquify window at 390 px')
        fit = js("const d=__T.topDlg(); const ok=[...d.querySelectorAll('.pt-dlg-actions button')].every(b=>{const q=b.getBoundingClientRect(); return q.width>0&&q.left>=-1&&q.right<=innerWidth+1&&q.bottom<=innerHeight+1;}); const r=d.getBoundingClientRect(); return [r.left>=-1, r.right<=innerWidth+1, ok]")
        check('phone: the Liquify window fits and OK / Cancel can be pressed', fit == [True, True, True], str(fit))
        dlg_btn('Cancel'); no_dlg(10)
        errs = js('return __errs') or []
        check('phone: no page errors', not errs, str(errs[:6]))
finally:
    try: quit_()
    finally:
        srv.shutdown()
        print('\nScreenshots:', flush=True)
        for p, what in SHOT_LIST: print(' ', p, '-', what)
        shutil.rmtree(tmp, ignore_errors=True) # this run's own folder, by its exact path (PAINT_SHOTS keeps the screenshots elsewhere)
print(f'\n{len(passes)} passed, {len(fails)} failed')
if fails: print('FAILED:', *fails, sep='\n  ')
sys.exit(1 if fails else 0)
