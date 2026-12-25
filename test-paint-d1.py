#!/usr/bin/env python3.12
"""Headless Firefox test of Paint phase 2, group D1 (selection and paths): Selection to path and the Paths panel, the Pen
and Direct selection tools with real mouse input, path operations, the Magnetic lasso traced round a disk with the mouse,
the Quick selection brush (stroke, preview, Alt), Edit > Paste special > Paste into, and the options bars and windows at
1280x800 and 390 px. Run: taskset -c 0-15 nice -n 10 python3.12 test-paint-d1.py [index_dev.html]
PAINT_SHOTS=/some/folder keeps the screenshots."""
import functools, http.server, math, os, pathlib, shutil, signal, sys, tempfile, threading, time, traceback
from selenium import webdriver
from selenium.webdriver.common.keys import Keys
from selenium.webdriver.common.action_chains import ActionChains
from selenium.webdriver.common.actions.action_builder import ActionBuilder
from selenium.webdriver.common.actions.pointer_input import PointerInput
from selenium.webdriver.common.actions import interaction
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service

signal.signal(signal.SIGTERM, lambda *a: sys.exit(1))
page = sys.argv[1] if len(sys.argv) > 1 else 'index_dev.html'
root = pathlib.Path(__file__).resolve().parent
keep = os.environ.get('PAINT_SHOTS'); tmp = None if keep else pathlib.Path(tempfile.mkdtemp(prefix='hmp-paint-d1-'))
shots = pathlib.Path(keep) if keep else tmp / 'shots'; shots.mkdir(parents=True, exist_ok=True)
GECKO = '/home/a/.cache/selenium/geckodriver/linux64/0.37.1/geckodriver'
fails, passes, SHOT_LIST = [], [], []
def check(name, ok, info=''):
    print(('PASS ' if ok else 'FAIL ') + name, info if not ok or os.environ.get('PAINT_VERBOSE') else '', flush=True)
    (passes if ok else fails).append(name); return ok

class Q(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a, **k): pass
    def handle(self):
        try: super().handle()
        except (BrokenPipeError, ConnectionResetError): pass
srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Q, directory=str(root))); threading.Thread(target=srv.serve_forever, daemon=True).start()
url = f'http://127.0.0.1:{srv.server_address[1]}/{page}'
d = None; prof = None
def js(s, *a): return d.execute_script(s, *a)
def ajs(s, *a): return d.execute_async_script("const done = arguments[arguments.length - 1]; Promise.resolve().then(async () => {" + s + "}).then(done, e => done('ERR ' + (e && e.stack || e)))", *a)
def quit_():
    global d, prof
    if d:
        try: d.quit()
        except Exception: pass
        d = None
    if prof: shutil.rmtree(prof, ignore_errors=True); prof = None
def launch(w, h):
    global d, prof
    quit_()
    z = 450 / w if w < 450 else None
    ww, hh = (450, round(h * z)) if z else (w, h)
    o = Options(); o.add_argument('-headless'); prof = tempfile.mkdtemp(prefix='ffp-paint-d1-'); o.add_argument('-profile'); o.add_argument(prof)
    o.add_argument(f'--width={ww}'); o.add_argument(f'--height={hh}')
    d = webdriver.Firefox(options=o, service=Service(GECKO)); d.set_window_size(ww, hh); d.set_script_timeout(120); d.get(url); time.sleep(3)
    if z:
        d.set_context('chrome'); d.execute_script("gBrowser.selectedBrowser.browsingContext.fullZoom=arguments[0]", z); d.set_context('content'); time.sleep(1)
        ih = d.execute_script('return innerHeight')
        if ih < h: d.set_window_size(ww, hh + round((h - ih) * z)); time.sleep(.6)
    js("""window.__errs=[];addEventListener('error',e=>__errs.push('error: '+e.message+' @'+(e.filename||'')+':'+e.lineno));
      addEventListener('unhandledrejection',e=>__errs.push('rejection: '+String(e.reason&&(e.reason.stack||e.reason.message)||e.reason)));
      const ce=console.error;console.error=(...a)=>{__errs.push('console.error: '+a.map(x=>x&&x.stack||String(x)).join(' '));ce(...a)};
      window.__warns=[];const cw=console.warn;console.warn=(...a)=>{if(String(a[0]).startsWith('[paint'))__warns.push(a.map(x=>x&&x.stack||String(x)).join(' '));cw(...a)};""")
def wait(cond, t=20, step=.25):
    end = time.time() + t
    while time.time() < end:
        try:
            if cond(): return True
        except Exception: pass
        time.sleep(step)
    return False
def shot(name, what):
    p = shots / f'{name}.png'; d.save_screenshot(str(p)); SHOT_LIST.append((str(p), what))
HELPERS = r"""
window.__T = window.__T || {}; const T = window.__T;
T.xy = (x, y) => { const a = T.app, r = a.view.stage.getBoundingClientRect(), p = a.view.toScreen(x, y); return [r.left + p.x, r.top + p.y]; };
T.topDlg = () => { const l = [...document.querySelectorAll('#dlg-paint dialog.pt-dlg')].filter(x => x.open); return l[l.length - 1] || null; };
T.dlgTitle = () => T.topDlg()?.getAttribute('aria-label') || null;
T.btn = text => { const dlg = T.topDlg(); if (!dlg) return false; const b = [...dlg.querySelectorAll('button')].find(x => x.textContent.trim() === text && !x.disabled); if (!b) return false; b.click(); return true; };
T.closeDlgs = () => { for (const x of [...document.querySelectorAll('#dlg-paint dialog.pt-dlg')]) if (x.open) x.querySelector('.pt-dlg-x')?.click(); };
T.bar = () => document.querySelector('#dlg-paint .pt-optbar');
T.last = () => { const H = T.app.history; return H.names().slice(0, H.index).at(-1) || null; };
// a disk on a noisy, textured background, in the active layer (one undo step); T.inside: the disk's pixels
T.scene = () => {
  const a = T.app, l = a.layer, W = l.width, H = l.height, cx = W / 2, cy = H / 2, r = Math.min(W, H) * 0.3;
  let s = 7; const rnd = () => (s = (s * 1103515245 + 12345) >>> 0) / 4294967296;
  a.beginStep('Test picture'); a.history.touch(l, { x: 0, y: 0, w: W, h: H });
  const inside = new Uint8Array(W * H), dd = l.data;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const p = y * W + x, cov = Math.max(0, Math.min(1, r - Math.hypot(x + 0.5 - cx, y + 0.5 - cy) + 0.5)), t = 25 * Math.sin(x * 0.35) * Math.sin(y * 0.27);
    const bg = [90 + t, 120 + t, 140 + t], fg = [200, 70, 60];
    for (let k = 0; k < 3; k++) dd[p * 4 + k] = (bg[k] + (rnd() - 0.5) * 50) * (1 - cov) + (fg[k] + (rnd() - 0.5) * 36) * cov;
    dd[p * 4 + 3] = 255; inside[p] = cov >= 0.5 ? 1 : 0;
  }
  a.endStep(); a.view.invalidateAll(); a.view.invalidate();
  T.inside = inside; T.disk = { cx, cy, r }; return T.disk;
};
T.iou = () => { const s = T.app.sel, n = T.inside; if (!s || !n) return 0; let i = 0, u = 0; for (let k = 0; k < n.length; k++) { const a = s.data[k] >= 128, b = n[k] === 1; if (a && b) i++; if (a || b) u++; } return i / u; };
T.selArea = () => { const s = T.app.sel; if (!s) return 0; let n = 0; for (const v of s.data) if (v >= 128) n++; return n; };
// where a control is: fully inside the window, and in the bar or in "More"
T.ctl = text => { const el = [...document.querySelectorAll('#dlg-paint .pt-optbar button, #dlg-paint .pt-optbar label, #dlg-paint .pt-optpop button, #dlg-paint .pt-optpop label')].find(x => x.textContent.trim().startsWith(text)); if (!el) return null; const r = el.getBoundingClientRect(), pop = !!el.closest('.pt-optpop'); return { pop, shown: r.width > 0 && r.left >= -1 && r.right <= innerWidth + 1, x: r.left, r: r.right }; };
T.fits = () => { const dl = T.topDlg(); if (!dl) return null; const r = dl.getBoundingClientRect(); return [r.left >= -1, r.right <= innerWidth + 1, [...dl.querySelectorAll('button')].filter(b => { const q = b.getBoundingClientRect(); return q.width > 0 && (q.right > innerWidth + 1 || q.left < -1); }).length]; };
"""
def install():
    js(HELPERS)
    ok = d.execute_async_script("const done = arguments[arguments.length - 1]; hmpPaint.open().then(a => { window.__T.app = a && a.app; done(!!(a && a.app)); }, e => done(String(e)))")
    js("__T.app.setAdvanced(true)"); time.sleep(.8); return ok
def dlg_wait(title, t=10): return wait(lambda: js('return __T.dlgTitle()') == title, t)
def section(name):
    class S:
        def __enter__(self): print(f'--- {name}', flush=True)
        def __exit__(self, et, ev, tb):
            if et:
                check(f'{name}: ran without a test error', False, ''.join(traceback.format_exception_only(et, ev)).strip()[:600])
                try: shot('error-' + name.replace(' ', '-')[:30], 'state when this part failed: ' + name)
                except Exception: pass
                try: js('__T.closeDlgs()')
                except Exception: pass
            return True
    return S()
def screen(pts): return [js('return __T.xy(arguments[0], arguments[1])', x, y) for x, y in pts]
def builder(ms=16): return ActionBuilder(d, mouse=PointerInput(interaction.POINTER_MOUSE, 'mouse'), duration=ms)
def gesture(pts, double=False, keys=()):
    xy = screen(pts); ab = builder(40); pa = ab.pointer_action
    for k in keys: ab.key_action.key_down(k)
    pa.move_to_location(int(round(xy[0][0])), int(round(xy[0][1])))
    for rep in range(2 if double else 1):
        pa.pointer_down(button=0)
        for X, Y in xy[1:]: pa.move_to_location(int(round(X)), int(round(Y)))
        pa.pointer_up(button=0)
    for k in keys: ab.key_action.key_up(k)
    ab.perform(); time.sleep(.3)
def moves(pts):  # the mouse moves without a button
    xy = screen(pts); ab = builder(12); pa = ab.pointer_action
    for X, Y in xy: pa.move_to_location(int(round(X)), int(round(Y)))
    ab.perform()
def click_at(x, y, double=False):
    [[X, Y]] = screen([(x, y)]); ab = builder(12); pa = ab.pointer_action
    pa.move_to_location(int(round(X)), int(round(Y)))
    for rep in range(2 if double else 1): pa.pointer_down(button=0); pa.pointer_up(button=0)
    ab.perform(); time.sleep(.2)
def keys(*k): ActionChains(d).send_keys(*k).perform(); time.sleep(.25)
def ctrl(k): ActionChains(d).key_down(Keys.CONTROL).send_keys(k).key_up(Keys.CONTROL).perform(); time.sleep(.3)
def menu(*path):  # opens a menu of the menu bar and clicks through its items
    js("document.querySelector(`#dlg-paint .pt-menubtn[data-menu='${arguments[0]}']`).click()", path[0]); time.sleep(.3)
    for label in path[1:]:
        ok = wait(lambda: js("return [...document.querySelectorAll('#dlg-paint .pt-menu .pt-mi')].some(b => b.querySelector('.pt-mlabel')?.textContent === arguments[0] && !b.disabled)", label), 5)
        if not ok: return False
        js("[...document.querySelectorAll('#dlg-paint .pt-menu .pt-mi')].reverse().find(b => b.querySelector('.pt-mlabel')?.textContent === arguments[0]).click()", label); time.sleep(.35)
    return True

try:
    launch(1280, 800)
    with section('open'):
        check('Paint opens with the test hooks', install() is True)
        # the toolbox groups tools like Photoshop: one slot per group, the others in the slot's flyout
        slots = js("return __T.app.shell.toolSlots().map(s => [s.group, s.tools.map(r => r[0])])")
        groups = {g: t for g, t in slots if g}
        check('the toolbox has Direct selection, Magnetic lasso and Quick selection', 'direct-select' in groups.get('path-select', []) and 'magnetic-lasso' in groups.get('lasso', []) and 'quick-select' in groups.get('quick-select', []), str(slots))
        order = [g for g, _ in slots]
        check('  in their groups and places (lasso: after the polygon lasso; with the magic wand; Direct selection after the Pen)', groups['lasso'] == ['select-free', 'select-poly', 'magnetic-lasso'] and groups['quick-select'] == ['wand', 'quick-select'] and order.index('path-select') == order.index('pen') + 1, str(slots))
        check('no feature failed to start', not [w for w in (js('return __warns') or []) if 'could not start' in w], str(js('return __warns')))
        js("__T.app.view.actual()"); time.sleep(.3)

    with section('selection to path and the Paths panel'):
        js("__T.app.setTool('select-ellipse')"); gesture([(120, 100), (420, 330)])
        check('an oval selection is made', js('return !!__T.app.sel'))
        check('Select > Selection to path… opens its window', menu('Select', 'Selection to path…') and dlg_wait('Make work path'))
        shot('d1-01-make-work-path-1280', 'Select > Selection to path…: the Make work path window with Tolerance')
        js("__T.btn('OK')")
        check('it makes "Work path" with a few smooth anchors', wait(lambda: js("return __T.app.paths.length") == 1, 15) and js("return __T.app.paths[0].name") == 'Work path' and 3 <= js("return __T.app.paths[0].points.length") <= 10, str(js("return __T.app.paths.map(p => [p.name, p.points.length])")))
        check('  in one undo step', js('return __T.last()') == 'Make work path', str(js('return __T.last()')))
        js("__T.app.showPanel('paths')"); time.sleep(.5)
        rows = js("return [...document.querySelectorAll('#dlg-paint .pt-pathlist .pt-chrow')].map(b => b.textContent)")
        check('the Paths panel lists it', rows == ['Work path'], str(rows))
        btns = js("return [...document.querySelectorAll('#dlg-paint .pt-paths button')].map(b => b.textContent)")
        check('  with its buttons (From selection…, Make selection, Direct selection tool, …)', all(b in btns for b in ['From selection…', 'Duplicate', 'Make selection', 'Fill with colour 1', 'Stroke with the brush', 'Direct selection tool']), str(btns))
        js("__T.app.deselect()"); time.sleep(.3)
        shot('d1-02-paths-panel-1280', 'Paths panel with the work path; the path stays drawn over the picture with the selection tool')

    with section('pen and direct selection'):
        js("__T.app.setTool('pen'); __T.app.currentPath = null"); time.sleep(.2)
        for x, y in [(500, 80), (700, 90), (650, 260)]: click_at(x, y); time.sleep(.5)
        click_at(500, 80); time.sleep(.3)
        p = js("const p = __T.app.currentPath || __T.app.paths.at(-1); return p && [p.points.length, p.closed]")
        check('Pen: three clicks and a click on the first point make a closed path', p == [3, True], str(p))
        js("__T.app.view.stage.focus()"); keys('a')
        check('A picks the Direct selection tool', js("return __T.app.toolId") == 'direct-select', js("return __T.app.toolId"))
        js("__T.app.selectPath(__T.app.paths.at(-1))"); time.sleep(.2)
        gesture([(700, 90), (730, 110)]); time.sleep(.3)
        q = js("const p = __T.app.currentPath; return [p.points[1].x, p.points[1].y]")
        check('dragging an anchor with the mouse moves it', abs(q[0] - 730) < 1.5 and abs(q[1] - 110) < 1.5 and js('return __T.last()') == 'Move anchor points', f'{q} {js("return __T.last()")}')
        n = js("return __T.app.currentPath.points.length")
        gesture([(600, 95)], double=True); time.sleep(.4)  # near the middle of the first side
        check('double-click on a side adds an anchor there', js("return __T.app.currentPath.points.length") == n + 1, str(js("return __T.app.currentPath.points.length")))
        k = js("return __T.app.currentPath.points.findIndex(q => Math.abs(q.x - 730) < 2 && Math.abs(q.y - 110) < 2)")
        gesture([(730, 110)], double=True); time.sleep(.4)
        check('double-click on an anchor makes it smooth (handles)', js("const q = __T.app.currentPath.points[arguments[0]]; return Math.hypot(q.hx, q.hy) > 1", k))
        shot('d1-03-direct-selection-1280', 'Direct selection: a pen path with a smooth anchor and its handles shown')
        ctrl('z'); time.sleep(.3)
        check('Ctrl+Z takes the last change back', js("const q = __T.app.currentPath.points[arguments[0]]; return Math.hypot(q.hx, q.hy) < 0.01", k))
        js("__T.app.setTool('pen')"); time.sleep(.2)
        shot('d1-04-pen-options-1280', 'Pen tool options bar')

    with section('path operations'):
        js("__T.app.setTool('direct-select'); __T.app.showPanel('paths')"); time.sleep(.4)
        before = js("return __T.app.paths.length")
        js("const s = [...document.querySelectorAll('#dlg-paint .pt-paths select')].find(x => x.getAttribute('aria-label') === 'Combine with'); s.value = String(__T.app.paths.indexOf(__T.app.paths[0])); s.dispatchEvent(new Event('change'))")
        ok = js("const b = [...document.querySelectorAll('#dlg-paint .pt-paths button')].find(x => x.textContent === 'Unite'); if (!b) return false; b.click(); return true")
        check('the Paths panel unites the current path with another one', ok and wait(lambda: js("return __T.app.paths.length") == before - 1, 5) and js('return __T.last()') == 'Unite paths', f'{ok} {js("return __T.app.paths.length")} {js("return __T.last()")}')
        time.sleep(.4); shot('d1-05-paths-united-1280', 'Paths panel after Unite: the oval and the pen path are one path')
        ctrl('z'); time.sleep(.3)
        check('undo brings both paths back', js("return __T.app.paths.length") == before)

    with section('magnetic lasso'):
        js("__T.app.paths = []; __T.app.currentPath = null; __T.app.deselect()")
        disk = js("return __T.scene()"); cx, cy, r = disk['cx'], disk['cy'], disk['r']
        js("__T.app.view.fit()"); time.sleep(.4)
        js("__T.app.setTool('magnetic-lasso')")
        check('the edge map is ready soon after the tool is picked', wait(lambda: js("return !!(__T.app._tool.edges && __T.app._tool.edges.get())"), 20))
        ring = [(cx + (r + 3 * math.sin(i * 0.7)) * math.cos(2 * math.pi * i / 90), cy + (r + 3 * math.sin(i * 0.7)) * math.sin(2 * math.pi * i / 90)) for i in range(91)]
        click_at(*ring[0]); moves(ring[1:55]); time.sleep(.4)
        check('while tracing, the line snaps along the edge with anchors of its own', js("return __T.app._tool.tr.anchors.length") >= 3, str(js("return __T.app._tool.tr.anchors.length")))
        shot('d1-06-magnetic-lasso-1280', 'Magnetic lasso half way round the disk: blue line on the edge, orange live part, anchors')
        moves(ring[55:89]); click_at(*ring[0]); time.sleep(.5)
        iou = js("return __T.iou()")
        check('a click on the first anchor closes it into a selection of the disk', iou > 0.93 and js('return __T.last()') == 'Select', f'IoU {iou:.4f} {js("return __T.last()")}')
        shot('d1-07-magnetic-lasso-done-1280', 'Magnetic lasso closed: the disk selected')
        js("__T.app.deselect()")
        click_at(*ring[0]); moves(ring[1:20]); keys(Keys.ESCAPE)
        check('Esc cancels a trace', not js("return __T.app._tool.tr.started") and not js("return !!__T.app.sel"))

    with section('quick selection'):
        js("__T.app.deselect(); __T.app.setTool('quick-select'); __T.app.ext.tool('quick-select').api.settings.set('mode', 'new'); __T.app.ext.tool('quick-select').api.settings.set('size', 24); __T.app.shell.syncOptions(true)"); time.sleep(.6)
        stroke = [(cx - r * 0.5 + i * r * 0.08, cy + i * 2) for i in range(11)]
        xy = screen(stroke); ab = builder(30); pa = ab.pointer_action
        pa.move_to_location(int(xy[0][0]), int(xy[0][1])); pa.pointer_down(button=0)
        for X, Y in xy[1:]: pa.move_to_location(int(X), int(Y))
        ab.perform(); time.sleep(1.2)
        prev = js("const t = __T.app._tool; return !!(t.preview && t.preview.loops.length)")
        shot('d1-08-quick-selection-preview-1280', 'Quick selection while painting: the area it will select is shown (blue)')
        ab = builder(30); ab.pointer_action.pointer_up(button=0); ab.perform()
        check('while painting, the area it will select is shown', prev is True)
        check('a stroke selects the disk', wait(lambda: js("return !!__T.app.sel && !__T.app._tool.pending"), 20) and js("return __T.iou()") > 0.9 and js('return __T.last()') == 'Quick selection', f'IoU {js("return __T.iou()"):.4f} {js("return __T.last()")}')
        check('  and the tool now adds (Mode: Add)', js("return __T.app.ext.tool('quick-select').api.settings.get('mode')") == 'add')
        time.sleep(.3); shot('d1-09-quick-selection-1280', 'Quick selection after one stroke: the disk selected; options Size, Mode, Auto-enhance')
        h0 = js("return __T.app.history.index")
        gesture([(cx + r + 40, cy - 60), (cx + r + 45, cy + 60)], keys=[Keys.ALT]); time.sleep(.3)
        wait(lambda: not js("return __T.app._tool.pending"), 20)
        check('Alt+stroke on the background takes nothing from the disk', js("return __T.app.history.index") == h0 and js("return __T.iou()") > 0.9, f'{js("return __T.app.history.index")} {h0}')
        keys(']'); check('] makes the brush bigger', js("return __T.app.ext.tool('quick-select').api.settings.get('size')") > 24)

    with section('paste into'):
        js("__T.app.setTool('select-rect'); __T.app.deselect()")
        gesture([(cx - 60, cy - 60), (cx + 60, cy + 60)])  # a red square from inside the disk
        ok = ajs("await __T.app.copy(); return true")
        js("__T.app.setTool('select-ellipse')"); gesture([(40, 40), (140, 120)])  # a smaller oval on the background
        n = js("return __T.app.doc.layers.length")
        check('Edit > Paste special > Paste into', menu('Edit', 'Paste special', 'Paste into'), '')
        time.sleep(.6)
        st = js("const a = __T.app, l = a.doc.layers[a.doc.layers.length - 1]; return [a.doc.layers.length, !!l.mask, !!a.float, a.toolId, !!a.sel]")
        check('  makes a new layer with the selection as its mask, the picture floating over it', st[:3] == [n + 1, True, True] and not st[4], str(st))
        shot('d1-10-paste-into-1280', 'Paste into: a red square copied from the disk floats over the background, clipped to the small oval')
        keys(Keys.ENTER); time.sleep(.5)
        check('Enter puts it down: one undo step, no selection', js('return __T.last()') == 'Paste into' and not js("return !!__T.app.sel") and not js("return !!__T.app.float"), f'{js("return __T.last()")} {js("return !!__T.app.sel")}')
        px = js("const api = __T.app.ext.features[0].api, at = (x, y) => Array.from(api.composite({ x, y, w: 1, h: 1 }).data.slice(0, 3)); return [at(90, 80), at(34, 24), at(146, 136)]")
        red = lambda c: c[0] > 150 and c[1] < 110 and c[2] < 110
        check('  only the part inside the oval shows (red in the middle, the old picture at the corners of the pasted square)', red(px[0]) and not red(px[1]) and not red(px[2]), str(px))
        ctrl('z'); time.sleep(.4)
        check('undo takes the layer away and brings the selection back', js("return __T.app.doc.layers.length") == n and js("return !!__T.app.sel"))

    with section('options bars at 1280'):
        for tool, name, need in [('magnetic-lasso', 'magnetic', ['Width', 'Contrast', 'Frequency', 'Mode', '✔ Close']), ('quick-select', 'quick', ['Size', 'Mode', 'Auto-enhance', 'All layers']), ('direct-select', 'direct', ['Mode', 'Shape'])]:
            js("__T.app.setTool(arguments[0])", tool); time.sleep(.4)
            got = {t: js("return __T.ctl(arguments[0])", t) for t in need}
            check(f'1280: {tool} options are all in the bar', all(g and g['shown'] and not g['pop'] for g in got.values()), str(got))
            shot(f'd1-11-options-{name}-1280', f'{tool} options bar at 1280')
        errs = js('return __errs') or []
        check('no page errors', not errs, str(errs[:6]))

    launch(390, 844)
    with section('phone width'):
        check('Paint opens at 390', install() is True)
        js("__T.app.setTool('magnetic-lasso')"); time.sleep(.5)
        c = js("return __T.ctl('✔ Close')")
        check('phone: the Close button of the Magnetic lasso stays in the bar, fully visible', c and c['shown'] and not c['pop'], str(c))
        more = js("return !!document.querySelector('#dlg-paint .pt-optmore:not([hidden])')")
        shot('d1-p1-magnetic-390', 'Magnetic lasso options at 390 px: Close pinned, the rest behind » More')
        if more:
            js("document.querySelector('#dlg-paint .pt-optmore').click()"); time.sleep(.4)
            got = {t: js("return __T.ctl(arguments[0])", t) for t in ['Width', 'Contrast', 'Frequency', 'Feather']}
            check('phone: the other lasso options are reachable in » More', all(g and g['shown'] for g in got.values()), str(got))
            shot('d1-p2-magnetic-more-390', 'Magnetic lasso options at 390 px with » More open'); keys(Keys.ESCAPE)
        for tool, name in [('quick-select', 'quick'), ('direct-select', 'direct')]:
            js("__T.app.setTool(arguments[0])", tool); time.sleep(.4); shot(f'd1-p3-{name}-390', f'{tool} options at 390 px')
        js("__T.app.setTool('select-ellipse')"); js("__T.app.view.fit()"); time.sleep(.3)
        gesture([(150, 120), (600, 450)])
        js("__T.app.ext.run('paths.from-selection')"); ok = dlg_wait('Make work path', 8); time.sleep(.3)
        f = js("return __T.fits()")
        check('phone: the Make work path window fits', ok and f and f[0] and f[1] and f[2] == 0, str(f))
        shot('d1-p4-make-work-path-390', 'Make work path window at 390 px'); js("__T.btn('OK')")
        wait(lambda: js("return __T.app.paths.length") == 1, 10)
        js("__T.app.shell.root.classList.add('pt-panels-open'); __T.app.view.resize(); __T.app.showPanel('paths')"); time.sleep(.6)
        bad = js("return [...document.querySelectorAll('#dlg-paint .pt-paths button, #dlg-paint .pt-paths select')].filter(b => { const q = b.getBoundingClientRect(); return q.width > 0 && (q.right > innerWidth + 1 || q.left < -1); }).map(b => b.textContent)")
        check('phone: the Paths panel fits', bad == [], str(bad))
        shot('d1-p5-paths-panel-390', 'Paths panel at 390 px')
        errs = js('return __errs') or []
        check('phone: no page errors', not errs, str(errs[:6]))
finally:
    try: quit_()
    finally:
        srv.shutdown()
        print('\nScreenshots:', flush=True)
        for p, what in SHOT_LIST: print(' ', p, '-', what)
        if tmp: shutil.rmtree(tmp, ignore_errors=True)
print(f'\n{len(passes)} passed, {len(fails)} failed')
if fails: print('FAILED:', *fails, sep='\n  ')
sys.exit(1 if fails else 0)
