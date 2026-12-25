#!/usr/bin/env python3.12
"""Headless Firefox test of Paint phase 2, group A (retouch and brushes), at 1280x800 and at 390 px (phone width, browser zoom).
Pen pressure with synthetic pen PointerEvents (pressure, tilt) on the picture: size and opacity follow the pressure, the
pressure curve changes them, a mouse keeps full size; Brush settings (scattering, the Pen tab's test pad); Define brush preset
and the tip picker; background and magic eraser; Edit > Content-aware fill (live preview, custom sampling, OK through the
worker, error against the true background, Cancel of a big fill); the Patch tool (lasso, live preview while dragging); Red
eye; Perspective clone; History brush. Screenshots of each tool and window at both widths.
Run: taskset -c 0-15 nice -n 10 python3.12 test-paint-a.py [index_dev.html]
PAINT_SHOTS=/some/folder keeps the screenshots."""
import functools, http.server, os, pathlib, shutil, signal, sys, tempfile, threading, time, traceback
from selenium import webdriver
from selenium.webdriver.common.by import By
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
tmp = pathlib.Path(tempfile.mkdtemp(prefix='hmp-paint-a-'))
keep = os.environ.get('PAINT_SHOTS'); shots = pathlib.Path(keep) if keep else tmp / 'shots'; shots.mkdir(parents=True, exist_ok=True)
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
def ajs(s, *a): return d.execute_async_script("const done = arguments[arguments.length - 1]; Promise.resolve().then(async () => {" + s + "}).then(v => done(v === undefined ? null : v), e => done('ERROR ' + (e && (e.stack || e.message) || e)))", *a)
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
    o = Options(); o.add_argument('-headless'); prof = tempfile.mkdtemp(prefix='ffp-paint-a-'); o.add_argument('-profile'); o.add_argument(prof)
    o.add_argument(f'--width={ww}'); o.add_argument(f'--height={hh}')
    d = webdriver.Firefox(options=o, service=Service(GECKO)); d.set_window_size(ww, hh); d.set_script_timeout(120); d.get(url); time.sleep(3)
    if z:
        d.set_context('chrome'); d.execute_script("gBrowser.selectedBrowser.browsingContext.fullZoom=arguments[0]", z); d.set_context('content'); time.sleep(1)
        ih = d.execute_script('return innerHeight')
        if ih < h: d.set_window_size(ww, hh + round((h - ih) * z)); time.sleep(.6)
    js("""window.__errs=[];addEventListener('error',e=>__errs.push('error: '+e.message+' @'+(e.filename||'')+':'+e.lineno));
      addEventListener('unhandledrejection',e=>__errs.push('rejection: '+String(e.reason&&(e.reason.stack||e.reason.message)||e.reason)));
      const ce=console.error;console.error=(...a)=>{__errs.push('console.error: '+a.map(x=>x&&x.stack||String(x)).join(' '));ce(...a)};""")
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
def section(name):
    class S:
        def __enter__(self): print(f'--- {name}', flush=True)
        def __exit__(self, et, ev, tb):
            if et:
                check(f'{name}: ran without a test error', False, ''.join(traceback.format_exception_only(et, ev)).strip()[:600])
                try: shot('error-' + name.replace(' ', '-').replace(':', '')[:30], 'state when this part failed: ' + name)
                except Exception: pass
            return True
    return S()

HELPERS = r"""
window.__T = window.__T || {}; const T = window.__T;
T.api = id => T.app.ext.features.find(f => f.feature.id === id)?.api;
T.xy = (x, y) => { const a = T.app, r = a.view.stage.getBoundingClientRect(), p = a.view.toScreen(x, y); return [r.left + p.x, r.top + p.y]; };
T.noise = seed => { const h = (i, j) => { let n = (i * 374761393 + j * 668265263 + seed * 2654435761) | 0; n = Math.imul(n ^ (n >>> 13), 1274126177); return ((n ^ (n >>> 16)) >>> 0) / 4294967296; };
  const at = (x, y) => { const i = Math.floor(x), j = Math.floor(y), fx = x - i, fy = y - j, u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy), a = h(i, j), b = h(i + 1, j), c = h(i, j + 1), d = h(i + 1, j + 1); return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v; };
  return (x, y, oct = 4) => { let s = 0, amp = 1, f = 1, t = 0; for (let k = 0; k < oct; k++) { s += amp * at(x * f, y * f); t += amp; amp *= 0.5; f *= 2; } return s / t; }; };
// a new picture W x H painted by f(x, y) -> [r, g, b, a?]; the history starts empty
T.screen = (x0, y0, x1, y1) => { const v = T.app.view, g = document.querySelector('#dlg-paint .pt-cv').getContext('2d'), X0 = Math.round(v.sx(x0)), Y0 = Math.round(v.sy(y0)), X1 = Math.round(v.sx(x1)), Y1 = Math.round(v.sy(y1));
  const im = g.getImageData(X0, Y0, X1 - X0, Y1 - Y0); return { w: im.width, h: im.height, d: Array.from(im.data) }; };
T.picture = async (W, H, f) => { const a = T.app; await a.newImage(W, H, [255, 255, 255, 255]); const L = a.doc.layers[0], D = L.data;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const c = f(x, y), o = (y * W + x) * 4; D[o] = c[0]; D[o + 1] = c[1]; D[o + 2] = c[2]; D[o + 3] = c.length > 3 ? c[3] : 255; }
  a.history.clear(); a.view.invalidateAll(); a.view.fit?.(); return L; };
T.sum = () => { const D = T.app.doc.layers[0].data; let s = 0; for (let i = 0; i < D.length; i += 7) s = (s * 31 + D[i]) >>> 0; return s; };
T.px = (x, y, li = 0) => { const L = T.app.doc.layers[li]; const o = ((y - L.y) * L.width + (x - L.x)) * 4; return Array.from(L.data.slice(o, o + 4)); };
// the number of dark pixels in column x between y0 and y1 (a painted line's width there)
T.width = (x, y0, y1, thr = 128) => { let n = 0; for (let y = y0; y < y1; y++) if (T.px(x, y)[0] < thr) n++; return n; };
// synthetic pointer events on the picture: pts [[x, y, pressure]], o { type, tilt: [x, y] }
T.pointer = (pts, o = {}) => { const st = T.app.view.stage, type = o.type || 'pen', id = o.id || 23, [tx, ty] = o.tilt || [0, 0];
  const ev = (name, [x, y, p], buttons) => { const [cx, cy] = T.xy(x, y); st.dispatchEvent(new PointerEvent(name, { bubbles: true, cancelable: true, composed: true, pointerId: id, pointerType: type, isPrimary: true, clientX: cx, clientY: cy, pressure: p ?? 0.5, tiltX: tx, tiltY: ty, button: name === 'pointermove' ? -1 : 0, buttons })); };
  ev('pointerdown', pts[0], 1); for (const q of pts.slice(1)) ev('pointermove', q, 1); ev('pointerup', pts.at(-1), 0); };
T.mask = f => { const a = T.app, m = T.api('retouch.content-aware').makeMask(); for (let y = 0; y < m.height; y++) for (let x = 0; x < m.width; x++) if (f(x, y)) m.data[y * m.width + x] = 255; return m; };
T.select = f => T.api('retouch.content-aware').setSelection(T.mask(f));
T.lastStep = () => T.app.history.names()[T.app.history.index - 1] || '';
T.openDlg = label => [...document.querySelectorAll('#dlg-paint dialog.pt-dlg')].find(x => x.open && (!label || x.getAttribute('aria-label') === label)) || null;
T.closeDlgs = () => { for (const x of document.querySelectorAll('#dlg-paint dialog.pt-dlg')) if (x.open) x.querySelector('.pt-dlg-x')?.click(); };
T.tools = () => [...document.querySelectorAll('#dlg-paint .pt-toolbox .pt-tool[data-tool]')].map(b => b.dataset.tool);
// The toolbox's slots (Photoshop-style groups) as [group, [tool ids in flyout order]], read from the page's own toolbox module
// (an import() of the test gets a separate copy in Firefox's script sandbox; an inline module script shares the page's)
T.groups = async () => {
  if (!window.__pm_shell) { const s = document.createElement('script'); s.type = 'module'; s.textContent = "import * as m from './visual-viewers/paint/paint-shell.mjs?v=0'; window.__pm_shell = m;"; document.head.append(s); }
  for (let i = 0; i < 100 && !window.__pm_shell; i++) await new Promise(r => setTimeout(r, 50));
  return window.__pm_shell ? window.__pm_shell.toolSlots(T.app).map(s => [s.group, s.tools.map(r => r[0])]) : null;
};
"""
def gesture(pts, keys=()):
    xy = [js('return __T.xy(arguments[0], arguments[1])', x, y) for x, y in pts]
    ab = ActionBuilder(d, mouse=PointerInput(interaction.POINTER_MOUSE, 'mouse')); pa = ab.pointer_action
    for k in keys: ab.key_action.key_down(k)
    pa.move_to_location(int(round(xy[0][0])), int(round(xy[0][1]))); pa.pointer_down(button=0)
    for X, Y in xy[1:]: pa.move_to_location(int(round(X)), int(round(Y)))
    pa.pointer_up(button=0)
    for k in keys: ab.key_action.key_up(k)
    ab.perform(); time.sleep(.3)
def install():
    d.execute_script("localStorage.setItem('hmp-paint-app', JSON.stringify({tabs: false}))")  # one picture at a time (tabs are tested in test-paint-f.py)
    js(HELPERS)
    ok = d.execute_async_script("const done = arguments[arguments.length - 1]; hmpPaint.open().then(a => { window.__T.app = a && a.app; done(!!(a && a.app)); }, e => done(String(e)))")
    js("__T.app.setAdvanced(true)"); time.sleep(.8)
    js("__T.app.newImage(800, 600, [255,255,255,255])"); wait(lambda: not js("return __T.app.working"), 10); time.sleep(.3)
    return ok
def escape(): ActionChains(d).send_keys(Keys.ESCAPE).perform(); time.sleep(.2)
def opt_button(text):
    """A button of the options bar found by its text or its class; opens "» More" first when the button is in there."""
    find = "const t=arguments[0], bar=document.querySelector('#dlg-paint .pt-optbar'); return [...bar.querySelectorAll('button')].find(b => b.textContent.trim().startsWith(t) || b.classList.contains(t)) || null"
    b = js(find, text)
    if b is None: return None
    if not js("const b=arguments[0], f=document.querySelector('#dlg-paint .pt-optbar')._fit; return !f || !f.pop.contains(b) || !f.pop.hidden", b):
        d.find_element(By.CSS_SELECTOR, '#dlg-paint .pt-optmore').click(); time.sleep(.3)
    return b
def menu(name, label):
    d.find_element(By.CSS_SELECTOR, f'#dlg-paint .pt-menubtn[data-menu="{name}"]').click(); time.sleep(.4)
    item = js("const t=arguments[0]; return [...document.querySelectorAll('#dlg-paint .pt-mi')].find(b => b.textContent.trim().startsWith(t)) || null", label)
    if item is None or js("return arguments[0].disabled", item): escape(); return False
    d.execute_script("arguments[0].scrollIntoView({block:'nearest'})", item); item.click(); time.sleep(.5); return True
def set_curve(curve):
    """Brush settings > Pen > Pressure curve, through the window."""
    b = opt_button('Brush settings'); b.click(); wait(lambda: js("return !!__T.openDlg('Brush settings')"), 5); time.sleep(.3)
    js("document.querySelector('#dlg-paint .pt-bsdlg [data-tab=pen]').click()"); time.sleep(.2)
    js("const s=document.querySelector('#dlg-paint .pt-bsdlg select[aria-label=\"Pressure curve\"]'); s.value=arguments[0]; s.dispatchEvent(new Event('change'))", curve); time.sleep(.2)
    js("[...__T.openDlg('Brush settings').querySelectorAll('.pt-dlg-actions button')].find(b => b.textContent === 'Close').click()"); time.sleep(.3)
def shot_bar(sfx, name, what):
    """The options bar of the chosen tool, and with "» More" open when it has one."""
    shot(f'a-{sfx}-{name}', what)
    if js("const f=document.querySelector('#dlg-paint .pt-optbar')._fit; return !!f && !f.more.hidden"):
        d.find_element(By.CSS_SELECTOR, '#dlg-paint .pt-optmore').click(); time.sleep(.3); shot(f'a-{sfx}-{name}-more', what + ', More open'); escape()

def run_width(W, H, tag):
    sfx = '1280' if W >= 1000 else '390'
    launch(W, H)
    with section(f'{tag}: open'):
        check(f'{tag}: Paint opens with the test hooks', install() is True)
        # the toolbox has one slot per group (the slot shows the group's last tool, its flyout lists the group in this order)
        slots = ajs('return await __T.groups()')
        if not isinstance(slots, list): print('  toolbox slots could not be read:', slots, flush=True); slots = []
        groups = {g: ids for g, ids in slots if g}
        def in_group(g, ids):
            t = groups.get(g) or []
            return all(x in t for x in ids) and [t.index(x) for x in ids] == list(range(t.index(ids[0]), t.index(ids[0]) + len(ids)))
        order = [g for g, _ in slots]
        check(f'{tag}: eraser group: Eraser, Background eraser, Magic eraser', in_group('eraser', ['eraser', 'bg-eraser', 'magic-eraser']), str(slots))
        check(f'{tag}: healing group: Healing brush, Patch, Red eye', in_group('healing', ['heal', 'patch', 'red-eye']), str(groups.get('healing')))
        check(f'{tag}: clone group: Clone stamp, Perspective clone (then the History brush in the next slot, as in Photoshop)', in_group('clone', ['clone', 'persp-clone'])
              and ('history-brush' not in groups.get('history', []) or ('clone' in order and order.index('history') == order.index('clone') + 1)), str(slots))
        d.find_element(By.CSS_SELECTOR, '#dlg-paint .pt-menubtn[data-menu="Edit"]').click(); time.sleep(.4)
        items = js("return [...document.querySelectorAll('#dlg-paint .pt-mi')].map(b => b.textContent.trim())")
        shot(f'a-{sfx}-edit-menu', 'Edit menu with Content-aware fill, Define brush preset and Brush settings')
        escape()
        def idx(t): return next((i for i, x in enumerate(items) if x.startswith(t)), -1)
        check(f'{tag}: Edit menu: Stroke the selection…, Content-aware fill…, Define brush preset…, Brush settings…', 0 <= idx('Stroke the selection') < idx('Content-aware fill') < idx('Define brush preset') < idx('Brush settings'), str(items))

    with section(f'{tag}: pen pressure'):
        ajs("const a=__T.app; await __T.picture(400, 200, () => [255,255,255]); a.setColor('fg',[0,0,0,255]); a.setTool('brush'); a.setOpt('brush','brush'); a.setOpt('size', 24); a.setOpt('opacity', 100); a.setOpt('flow', 100); a.setOpt('pressureSize', true); a.setOpt('pressureOpacity', false); a.view.fit()"); time.sleep(.3)
        js("__T.pointer(Array.from({length: 41}, (_, i) => [40 + i * 8, 60, 0.1 + 0.9 * i / 40]), { tilt: [30, 0] })"); time.sleep(.3)
        w_lo, w_hi = js("return [__T.width(60, 30, 95), __T.width(340, 30, 95)]")
        check(f'{tag}: pen pressure sets the size: light end {w_lo} px, firm end {w_hi} px wide', w_lo < 12 and w_hi > 18 and js("return __T.lastStep()") == 'Brush', f'{w_lo} {w_hi} {js("return __T.lastStep()")}')
        js("__T.pointer(Array.from({length: 41}, (_, i) => [40 + i * 8, 150, 0.5]), { type: 'mouse', id: 1 })"); time.sleep(.3)
        m_lo, m_hi = js("return [__T.width(60, 120, 185), __T.width(340, 120, 185)]")
        check(f'{tag}: a mouse paints at full size ({m_lo} / {m_hi} px)', abs(m_lo - 24) <= 3 and abs(m_hi - 24) <= 3, f'{m_lo} {m_hi}')
        shot(f'a-{sfx}-pen-strokes', 'pen stroke with a pressure ramp (top) and a mouse stroke (bottom)')
        # the pressure curve (Brush settings > Pen): soft gives more for a light touch than firm
        widths = {}
        for curve in ['soft', 'firm', 'normal']:
            set_curve(curve)
            if curve == 'normal': break
            ajs("const a=__T.app; await __T.picture(400, 200, () => [255,255,255]); a.view.fit()"); time.sleep(.2)
            js("__T.pointer(Array.from({length: 31}, (_, i) => [50 + i * 10, 100, 0.3]))"); time.sleep(.3)
            widths[curve] = js("return __T.width(200, 60, 140)")
        check(f'{tag}: pressure curve: at light pressure Soft paints {widths["soft"]} px, Firm {widths["firm"]} px', widths['soft'] >= widths['firm'] + 4, str(widths))
        # pressure on opacity: a light pen leaves a light line, a mouse a full one
        ajs("const a=__T.app; a.setOpt('pressureSize', false); a.setOpt('pressureOpacity', true); await __T.picture(400, 200, () => [255,255,255]); a.view.fit()"); time.sleep(.2)
        js("__T.pointer(Array.from({length: 31}, (_, i) => [50 + i * 10, 60, 0.4]))"); time.sleep(.2)
        js("__T.pointer(Array.from({length: 31}, (_, i) => [50 + i * 10, 140, 0.4]), { type: 'mouse', id: 2 })"); time.sleep(.3)
        pen_v, mouse_v = js("return [__T.px(200, 60)[0], __T.px(200, 140)[0]]")
        check(f'{tag}: pen pressure on opacity: pressure 0.4 leaves grey {pen_v} (a mouse: {mouse_v})', 115 <= pen_v <= 190 and mouse_v < 20, f'{pen_v} {mouse_v}')
        js("const a=__T.app; a.setOpt('pressureSize', true); a.setOpt('pressureOpacity', false)")

    with section(f'{tag}: brush settings'):
        ajs("const a=__T.app; await __T.picture(400, 200, () => [255,255,255]); a.setTool('brush'); a.setOpt('size', 12); a.view.fit()"); time.sleep(.3)
        b = opt_button('Brush settings')
        check(f'{tag}: the options bar has Brush settings…', b is not None)
        if b is not None: b.click(); time.sleep(.6)
        check(f'{tag}: Brush settings opens', wait(lambda: js("return !!__T.openDlg('Brush settings')"), 5))
        shot(f'a-{sfx}-brush-settings', 'Brush settings window (Tip shape)')
        js("document.querySelector('#dlg-paint .pt-bsdlg [data-tab=scatter]').click()"); time.sleep(.3)
        js("[...document.querySelectorAll('#dlg-paint .pt-bsdlg label.pt-check')].find(l => l.textContent.trim() === 'Scattering').querySelector('input').click()"); time.sleep(.3)
        shot(f'a-{sfx}-brush-settings-scatter', 'Brush settings: Scattering on')
        phone = W < 1000
        if phone: # on a phone the window covers the lower half of the screen: close it, paint, open it again
            js("[...__T.openDlg('Brush settings').querySelectorAll('.pt-dlg-actions button')].find(b => b.textContent === 'Close').click()"); time.sleep(.3)
        gesture([(60, 100), (150, 100), (250, 100), (340, 100)])
        if phone:
            opt_button('Brush settings').click(); wait(lambda: js("return !!__T.openDlg('Brush settings')"), 5); time.sleep(.3)
        spread = js("let n = 0; for (let y = 0; y < 200; y++) for (let x = 40; x < 360; x++) if (Math.abs(y - 100) > 12 && __T.px(x, y)[0] < 128) n++; return n")
        check(f'{tag}: with Scattering the brush leaves marks away from the line ({spread} dark pixels beyond 12 px)', spread > 20, str(spread))
        js("[...document.querySelectorAll('#dlg-paint .pt-bsdlg button')].find(b => b.textContent === 'Reset').click()"); time.sleep(.2)
        js("document.querySelector('#dlg-paint .pt-bsdlg [data-tab=pen]').click()"); time.sleep(.3)
        js("""const cv = document.querySelector('#dlg-paint .pt-bsdlg .pt-bs-cv'), r = cv.getBoundingClientRect();
              const ev = (n, x, p) => cv.dispatchEvent(new PointerEvent(n, { bubbles: true, cancelable: true, pointerId: 31, pointerType: 'pen', isPrimary: true, clientX: r.left + x, clientY: r.top + r.height / 2, pressure: p, tiltX: 30, tiltY: 0, button: n === 'pointermove' ? -1 : 0, buttons: n === 'pointerup' ? 0 : 1 }));
              ev('pointerdown', 20, 0.3); for (let k = 1; k <= 10; k++) ev('pointermove', 20 + k * 20, 0.3 + k * 0.05); ev('pointerup', 220, 0.8);"""); time.sleep(.3)
        readout = js("return document.querySelector('#dlg-paint .pt-bsdlg .pt-bs-readout').textContent")
        check(f'{tag}: the Pen tab test pad shows the pen pressure and tilt', 'Pen pressure 0.80' in readout and 'tilt 30°' in readout, readout)
        shot(f'a-{sfx}-brush-settings-pen', 'Brush settings: Pen tab after drawing on the test pad with a pen')
        # the Pen tab is taller than the room under the options bar: the window scrolls inside, ends above the status bar (zoom), its Close button in view
        fit = js("const d=__T.openDlg('Brush settings'), r=d.getBoundingClientRect(), q=[...d.querySelectorAll('.pt-dlg-actions button')].find(b => b.textContent === 'Close').getBoundingClientRect(), s=document.querySelector('#dlg-paint .pt-statusbar').getBoundingClientRect(); return [Math.round(r.top), Math.round(r.bottom), Math.round(s.top), innerHeight, q.top >= 0 && q.bottom <= s.top + 1]")
        check(f'{tag}: Brush settings (Pen tab) fits on the screen above the status bar, its Close button in view', fit[1] <= fit[2] + 1 and fit[4], 'top, bottom, status bar top, innerHeight, Close in view: %s' % fit)
        js("[...__T.openDlg('Brush settings').querySelectorAll('.pt-dlg-actions button')].find(b => b.textContent === 'Close').click()"); time.sleep(.3)
        check(f'{tag}: Brush settings closes', not js("return !!__T.openDlg('Brush settings')"))

    with section(f'{tag}: brush tips'):
        ajs("""const a=__T.app; await __T.picture(400, 200, (x, y) => Math.abs(x - 200) + Math.abs(y - 100) < 30 ? [0,0,0] : [255,255,255]); a.setTool('brush'); a.view.fit();
              __T.select((x, y) => x >= 160 && x < 240 && y >= 60 && y < 140)"""); time.sleep(.3)
        check(f'{tag}: Edit > Define brush preset… is there', menu('Edit', 'Define brush preset'))
        check(f'{tag}: the Define brush preset window opens', wait(lambda: js("return !!__T.openDlg('Define brush preset')"), 5))
        shot(f'a-{sfx}-define-tip', 'Define brush preset window')
        js("[...__T.openDlg('Define brush preset').querySelectorAll('.pt-dlg-actions button')].find(b => b.textContent === 'OK').click()")
        check(f'{tag}: the new tip becomes the brush tip', wait(lambda: str(js("return __T.api('brushes.tips').settings.get('tool:brush')") or '').startswith('user:'), 5), str(js("return __T.api('brushes.tips').settings.get('tool:brush')")))
        js("__T.app.deselect()"); time.sleep(.2)
        b = opt_button('pt-tipbtn')
        if b is not None: b.click(); time.sleep(.5)
        check(f'{tag}: the Tip button opens the tip picker with the new tip', wait(lambda: js("const d=[...document.querySelectorAll('#dlg-paint dialog.pt-dlg.pt-tipdlg')].find(x=>x.open); return !!d && d.querySelectorAll('.pt-tipcell').length >= 9"), 5))
        shot(f'a-{sfx}-tip-picker', 'Brush tip picker')
        js("__T.closeDlgs()"); time.sleep(.2)
        js("const a=__T.app; a.ext.run('brushes.set-tip', { tool: 'brush', tip: null })"); time.sleep(.2)

    with section(f'{tag}: background and magic eraser'):
        ajs("""const a=__T.app, n=__T.noise(3); await __T.picture(400, 300, (x, y) => Math.hypot(x - 200, y - 150) < 50 ? [40, 70, 210] : [40 + 12 * n(x / 3, y / 3), 170 + 12 * n(x / 3 + 9, y / 3), 60]); a.view.fit();
              const e=__T.api('retouch.erasers'); e.settings.set('bgSampling','continuous'); e.settings.set('bgLimits','contiguous'); e.settings.set('bgTolerance',50); e.settings.set('bgProtect',false);
              a.setOpt('size', 40); a.setTool('bg-eraser')"""); time.sleep(.3)
        gesture([(20, 40), (120, 40), (220, 40), (380, 40)])
        gesture([(60, 150), (100, 150), (128, 150)])
        bg_a, edge_a, obj_a = js("return [__T.px(200, 40)[3], __T.px(120, 150)[3], __T.px(160, 150)[3]]")
        check(f'{tag}: Background eraser: the green background under the brush becomes transparent, the blue disc stays (alpha {bg_a} / {edge_a} / disc {obj_a})', bg_a == 0 and edge_a == 0 and obj_a == 255, f'{bg_a} {edge_a} {obj_a}')
        shot_bar(sfx, 'bg-eraser', 'Background eraser after two strokes')
        js("const e=__T.api('retouch.erasers'); e.settings.set('magicTolerance', 13); e.settings.set('magicContiguous', true); __T.app.setTool('magic-eraser')"); time.sleep(.2)
        gesture([(380, 280), (380, 280)])
        far_a, disc_a = js("return [__T.px(10, 290)[3], __T.px(200, 150)[3]]")
        check(f'{tag}: Magic eraser: a click clears the connected background (alpha {far_a}), the disc stays ({disc_a})', far_a == 0 and disc_a == 255, f'{far_a} {disc_a}')
        shot_bar(sfx, 'magic-eraser', 'Magic eraser after a click on the background')

    with section(f'{tag}: content-aware fill'):
        ajs("""const a=__T.app, n=__T.noise(5), n2=__T.noise(9), W=480, H=320, hill=x=>120+20*Math.sin(x/50)+12*n2(x/28,0.5,3);
              const truth=(x,y)=>{const hy=hill(x); if(y<hy){const t=y/hy; return [120+60*t,165+40*t,235+10*t];} const v=n(x/3.5,y/3.5,4), l=0.75+0.45*(1-x/W), dd=0.85+0.15*(y-hy)/(H-hy); return [(55+70*v)*l*dd,(105+80*v)*l*dd,(30+40*v)*l*dd];};
              const ball=(x,y)=>Math.hypot(x-250,y-190)<34||(Math.abs(x-250)<5&&y>95&&y<190);
              __T.truth = []; for (let y=0;y<H;y++) for (let x=0;x<W;x++) __T.truth.push(...truth(x,y).map(Math.round));
              await __T.picture(W, H, (x,y)=>ball(x,y)?[205,30,35]:truth(x,y)); a.view.fit();
              __T.hole = (x,y)=>{ for (let dy=-5;dy<=5;dy++) for (let dx=-5;dx<=5;dx++) if (dx*dx+dy*dy<=25 && ball(x+dx,y+dy)) return true; return false; };
              __T.select(__T.hole); a.setTool('select-rect')"""); time.sleep(.4)
        check(f'{tag}: Edit > Content-aware fill… is there', menu('Edit', 'Content-aware fill'))
        check(f'{tag}: the Content-aware fill window opens', wait(lambda: js("return !!__T.openDlg('Content-aware fill')"), 5))
        live = wait(lambda: js("const d=__T.openDlg('Content-aware fill'); return !!d && d.querySelector('.pt-caf-prog').hidden && d.querySelector('.pt-caf-msg').textContent === ''"), 30)
        time.sleep(.5)
        check(f'{tag}: a small selection previews at once', live)
        red_screen = js("const s=__T.screen(226,166,274,214); let n=0; for (let k=0;k<s.d.length;k+=4) if (s.d[k]>150 && s.d[k+1]<90) n++; return n")
        check(f'{tag}: the preview shows the fill on the picture ({red_screen} red screen pixels left where the ball was)', live and red_screen == 0, str(red_screen))
        shot(f'a-{sfx}-caf-dialog', 'Content-aware fill window with the live preview on the picture')
        js("const s=[...__T.openDlg('Content-aware fill').querySelectorAll('select')].find(x=>x.getAttribute('aria-label')==='Sampling area'); s.value='custom'; s.dispatchEvent(new Event('change'))"); time.sleep(.4)
        check(f'{tag}: Custom sampling shows Add, Remove, Reset and the brush size', js("const r=__T.openDlg('Content-aware fill').querySelector('.pt-caf-tools'); return !!r && !r.hidden && r.textContent.includes('Remove')"))
        js("""const d=__T.openDlg('Content-aware fill'); [...d.querySelectorAll('.pt-caf-tools button')].find(b=>b.textContent==='Remove').click();
              const cv=d.querySelector('.pt-caf-cv'), r=cv.getBoundingClientRect(), ev=(n,x,y)=>cv.dispatchEvent(new PointerEvent(n,{bubbles:true,cancelable:true,pointerId:41,pointerType:'mouse',isPrimary:true,clientX:r.left+x*r.width,clientY:r.top+y*r.height,button:n==='pointermove'?-1:0,buttons:n==='pointerup'?0:1}));
              ev('pointerdown',0.1,0.9); for(let k=1;k<=8;k++) ev('pointermove',0.1+k*0.03,0.9); ev('pointerup',0.34,0.9);"""); time.sleep(.6)
        shot(f'a-{sfx}-caf-custom', 'Content-aware fill: Custom sampling area, a part removed with the brush')
        js("const s=[...__T.openDlg('Content-aware fill').querySelectorAll('select')].find(x=>x.getAttribute('aria-label')==='Sampling area'); s.value='auto'; s.dispatchEvent(new Event('change'))"); time.sleep(.3)
        h0 = js("return __T.app.history.index")
        js("[...__T.openDlg('Content-aware fill').querySelectorAll('.pt-dlg-actions button')].find(b=>b.textContent==='OK').click()")
        check(f'{tag}: OK fills the selection as one undo step', wait(lambda: js("return __T.app.history.index") == h0 + 1 and js("return __T.lastStep()") == 'Content-aware fill', 40), js("return __T.lastStep()"))
        r = js("""const L=__T.app.doc.layers[0], W=480; let e=0, k=0, red=0; for (let y=0;y<320;y++) for (let x=0;x<W;x++) { if (!__T.hole(x,y)) continue; const o=(y*W+x)*4; for (let c=0;c<3;c++) { e+=Math.abs(L.data[o+c]-__T.truth[(y*W+x)*3+c]); k++; } if (L.data[o]>150 && L.data[o+1]<90) red++; }
                  const q=[...__T.app.ext.queues.entries()].find(([u])=>u.includes('inpaint-worker')); return { mae: e/k, red, worker: !!q && !q[1].broken && !!q[1].w };""")
        check(f'{tag}: the fill is close to the true background (error {r["mae"]:.1f}) and nothing red is left ({r["red"]})', r['mae'] < 12 and r['red'] == 0, str(r))
        check(f'{tag}: the fill ran in the worker', r['worker'], str(r))
        js("__T.app.deselect()"); time.sleep(.3)
        shot(f'a-{sfx}-caf-done', 'after Content-aware fill (the red ball removed)')
        # a big fill can be cancelled from the progress bar: nothing changes
        ajs("""const a=__T.app, n=__T.noise(2); await __T.picture(1600, 1000, (x,y)=>{const v=n(x/4,y/4,3); return [80+100*v,110+80*v,70+50*v];}); a.view.fit();
              __T.select((x,y)=>x>=500&&x<1000&&y>=300&&y<700); __T.sum0=__T.sum(); __T.h0=a.history.index; __T.fillDone=false;
              a.ext.run('retouch.fill', {}).then(()=>{__T.fillDone=true;});"""); time.sleep(.2)
        shown = wait(lambda: js("const p=document.querySelector('#dlg-paint .pt-progress'); return !!p && !p.hidden && !!p.querySelector('button')"), 10, .1)
        check(f'{tag}: a big fill shows a progress bar with Cancel', shown)
        if shown:
            shot(f'a-{sfx}-caf-progress', 'Content-aware fill of a big area: progress bar with Cancel')
            js("document.querySelector('#dlg-paint .pt-progress button').click()")
        check(f'{tag}: Cancel stops the fill and leaves the picture as it was', wait(lambda: js("return __T.fillDone"), 20) and js("return __T.sum() === __T.sum0 && __T.app.history.index === __T.h0"))
        js("__T.app.deselect()")

    with section(f'{tag}: patch tool'):
        ajs("""const a=__T.app, n=__T.noise(4), W=480, H=320; await __T.picture(W, H, (x,y)=>{ if (Math.hypot(x-200,y-160)<16) return [70,40,35]; const v=n(x/3,y/3,4), l=0.6+0.5*x/W; return [(170+50*v)*l,(130+45*v)*l,(110+40*v)*l]; });
              a.view.fit(); a.setTool('patch'); __T.api('retouch.patch').settings.set('mode','source'); a.shell.syncOptions(true)"""); time.sleep(.3)
        import math
        gesture([(200 + 26 * math.cos(t / 24 * 2 * math.pi), 160 + 26 * math.sin(t / 24 * 2 * math.pi)) for t in range(25)])
        sb = js("const b=__T.app.selBounds(); return b && [b.x, b.y, b.w, b.h]")
        check(f'{tag}: the Patch tool draws a selection around the spot ({sb})', bool(sb) and abs(sb[2] - 52) <= 4, str(sb))
        xy = [js('return __T.xy(arguments[0], arguments[1])', x, y) for x, y in [(200, 160), (240, 160), (290, 160), (330, 160)]]
        js("window.__grab = [__T.screen(140, 100, 260, 220)]")
        ab = ActionBuilder(d, mouse=PointerInput(interaction.POINTER_MOUSE, 'mouse')); pa = ab.pointer_action
        pa.move_to_location(int(xy[0][0]), int(xy[0][1])); pa.pointer_down(button=0)
        for X, Y in xy[1:]: pa.move_to_location(int(X), int(Y))
        ab.perform(); time.sleep(.6)
        shot(f'a-{sfx}-patch-drag', 'Patch: dragging the selection onto good skin (live preview and the moved outline)')
        # the live preview: the spot looks repaired at once, and around it the screen stays exactly as it was (no frame)
        far, spot = js("""const a = window.__grab[0], b = __T.screen(140, 100, 260, 220), sc = a.w / 120; let far = 0, spot = 0, n = 0;
          for (let j = 0; j < a.h; j++) for (let i = 0; i < a.w; i++) { const x = 140 + (i + .5) / sc, y = 100 + (j + .5) / sc, r = Math.hypot(x - 200, y - 160), k = (j * a.w + i) * 4;
            if (r > 39) for (let c = 0; c < 3; c++) far = Math.max(far, Math.abs(a.d[k + c] - b.d[k + c])); // the soft edge ends 26 + 12 px out
            else if (r < 10) { spot += b.d[k] - a.d[k]; n++; } }
          return [far, Math.round(spot / Math.max(1, n))]""")
        check(f'{tag}: while dragging, the spot already looks repaired (+{spot} brighter) and nothing around it changes on the screen (largest difference {far})', spot > 40 and far <= 6, f'{spot} {far}') # (a frame shows as 15 or more; below zoom 1 the smoothed edge may differ by a few levels)
        ab2 = ActionBuilder(d, mouse=PointerInput(interaction.POINTER_MOUSE, 'mouse')); ab2.pointer_action.pointer_up(button=0); ab2.perform(); time.sleep(.3)
        check(f'{tag}: releasing patches the spot (one undo step "Patch")', wait(lambda: js("return __T.lastStep()") == 'Patch', 10), js("return __T.lastStep()"))
        dark = js("let n=0; for (let y=140;y<181;y++) for (let x=180;x<221;x++) if (__T.px(x,y)[0] < 110) n++; return n")
        check(f'{tag}: the dark spot is gone ({dark} dark pixels left)', dark == 0, str(dark))
        js("__T.app.deselect()"); time.sleep(.2)
        shot_bar(sfx, 'patch-done', 'Patch tool after the patch')

    with section(f'{tag}: red eye'):
        ajs("""const a=__T.app, n=__T.noise(6); await __T.picture(400, 240, (x,y)=>{ for (const cx of [140, 260]) { const r=Math.hypot(x-cx,y-120); if (Math.hypot(x-cx-3,y-117)<2.5) return [250,250,250]; if (r<9) return [200+20*n(x,y),35,40]; if (r<16) return [110,80,50]; if (Math.hypot((x-cx)/1.9,y-120)<17) return [240,238,232]; }
              const v=n(x/4,y/4,3); return [205+20*v,160+15*v,135+15*v]; }); a.view.fit(); a.setTool('red-eye')"""); time.sleep(.3)
        gesture([(140, 120), (140, 120)])
        red = js("let s=0, k=0; for (let y=113;y<128;y++) for (let x=133;x<148;x++) { if (Math.hypot(x-140,y-120)>=8 || Math.hypot(x-143,y-117)<3) continue; const [r,g,b]=__T.px(x,y); s+=r-(g+b)/2; k++; } return s/k")
        other = js("let s=0, k=0; for (let y=113;y<128;y++) for (let x=253;x<268;x++) { if (Math.hypot(x-260,y-120)>=8 || Math.hypot(x-263,y-117)<3) continue; const [r,g,b]=__T.px(x,y); s+=r-(g+b)/2; k++; } return s/k")
        check(f'{tag}: Red eye: a click on the pupil takes the red out (redness {red:.0f}; the other eye still {other:.0f})', red < 25 and other > 120 and js("return __T.lastStep()") == 'Red eye', f'{red} {other} {js("return __T.lastStep()")}')
        shot_bar(sfx, 'red-eye', 'Red eye tool after fixing the left eye')

    with section(f'{tag}: perspective clone'):
        ajs("""const a=__T.app; await __T.picture(600, 400, (x,y)=>((Math.floor(x/40)+Math.floor(y/40))%2)?[230,230,230]:[60,90,150]); a.view.fit(); a.setTool('persp-clone')"""); time.sleep(.4)
        gesture([(1, 1), (60, 30), (150, 60)])
        gesture([(599, 1), (540, 30), (450, 60)])
        quad = js("const s=__T.app._tool; return JSON.stringify(s?.P?.get?.()?.quad || s?.planes?.get?.()?.quad || null)")
        shot_bar(sfx, 'persp-plane', 'Perspective clone: the plane with its corners dragged in')
        done = opt_button('Done: clone')
        check(f'{tag}: Done: clone is in the options bar', done is not None)
        if done is not None: done.click(); time.sleep(.3)
        gesture([(300, 330), (300, 330)], keys=(Keys.ALT,))
        h0 = js("return __T.app.history.index")
        js("__T.app.setOpt('size', 30)")
        gesture([(150, 120), (220, 120), (300, 120)])
        check(f'{tag}: Perspective clone paints along the plane (one undo step)', js("return __T.app.history.index") == h0 + 1 and js("return __T.lastStep()") == 'Perspective clone', f'{js("return __T.lastStep()")} plane {quad}')
        shot_bar(sfx, 'persp-clone', 'Perspective clone after a stroke')

    with section(f'{tag}: history brush'):
        if 'history-brush' not in js('return __T.tools()'):
            print('  (no History brush in this build)', flush=True)
        else:
            ajs("""const a=__T.app; await __T.picture(300, 200, (x,y)=>[200, 210, 220]); a.view.fit(); a.setColor('fg',[200,30,30,255]); a.setTool('brush'); a.setOpt('size', 30); a.setOpt('pressureSize', true)"""); time.sleep(.3)
            gesture([(30, 100), (150, 100), (270, 100)])
            check(f'{tag}: a red stroke is painted first', js("return __T.px(150, 100)[0] > 180 && __T.px(150, 100)[1] < 60"))
            js("__T.app.setTool('history-brush')"); time.sleep(.3)
            gesture([(100, 100), (150, 100), (200, 100)])
            back = js("return __T.px(150, 100)")
            check(f'{tag}: the History brush paints the opened picture back ({back})', abs(back[0] - 200) <= 3 and abs(back[1] - 210) <= 3 and js("return __T.lastStep()") == 'History brush', f'{back} {js("return __T.lastStep()")}')
            shot_bar(sfx, 'history-brush', 'History brush: the middle of the red stroke painted back')
            if W >= 1000: # (on a phone the panels are behind the Layers button)
                js("__T.app.showPanel('history')"); time.sleep(.5)
                marks = js("return document.querySelectorAll('#dlg-paint .pt-histrow .pt-histbrush').length")
                check(f'{tag}: the History panel shows the source mark on its rows ({marks})', marks >= 3, str(marks))
                # a real click on the red stroke's mark makes that step the source; painting then brings the red back
                b = js("return document.querySelectorAll('#dlg-paint .pt-histrow .pt-histbrush')[1] || null")
                if b is not None:
                    b.click(); time.sleep(.4)
                    pressed = js("return [...document.querySelectorAll('#dlg-paint .pt-histrow .pt-histbrush')].map(x => x.getAttribute('aria-pressed') === 'true' ? 1 : 0).join('')")
                    source = js("const s = document.querySelector('#dlg-paint select[aria-label=\"Source\"]'); return s ? s.options[s.selectedIndex].textContent : null")
                    shot(f'a-{sfx}-history-panel', 'History panel with the History brush marks (the red stroke chosen as the source)')
                    gesture([(135, 100), (165, 100)])
                    red = js("return __T.px(150, 100)")
                    check(f'{tag}: a click on a row mark makes that step the source ({pressed}, Source "{source}"); painting brings the red back ({red})', pressed == '010' and str(source).startswith('1. ') and red[0] > 180 and red[1] < 60, f'{pressed} {source} {red}')
                js("__T.app.showPanel('layers')"); time.sleep(.2)

    errs = js('return __errs') or []
    check(f'{tag}: no page errors', not errs, str(errs[:6]))

try:
    run_width(1280, 800, '1280')
    run_width(390, 844, '390')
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
