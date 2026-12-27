#!/usr/bin/env python3.12
"""Headless Firefox test of Paint core fixes that the retouch and transform groups found (round 4):
- paint.preview() leaves no light frame round a preview at an odd zoom (no see-through pixel along its edge);
- an adjustment layer with a second view open (Window > New view) is worked out once per view, not again at every redraw;
- Shift+Ctrl+X opens Liquify (as in Photoshop), the Effects menu shows that key, and Ctrl+X still cuts;
- the selection chip dragged onto another tab adds the selected part there (selectionIn gives bytes, not a mask object),
  and a dragged layer keeps its name, mask and feature data there (an adjustment layer stays one);
- at 390 px (phone width, browser zoom) a long hint in the options' More box wraps inside the box instead of being cut off.
Run: taskset -c 0-15 nice -n 10 python3.12 test-paint-fixes.py [index_dev.html]
PAINT_SHOTS=/some/folder keeps the screenshots."""
import functools, http.server, os, pathlib, shutil, signal, sys, tempfile, threading, time, traceback
from selenium import webdriver
import os as _os, sys as _sys; _sys.path.append(_os.path.join(_os.path.dirname(_os.path.abspath(__file__)), 'tests')); import page_modules  # in-page import() gets the page's own copy of each module (same ?v tag)
from selenium.webdriver.common.by import By
from selenium.webdriver.common.keys import Keys
from selenium.webdriver.common.action_chains import ActionChains
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service

signal.signal(signal.SIGTERM, lambda *a: sys.exit(1))
page = sys.argv[1] if len(sys.argv) > 1 else 'index_dev.html'
root = pathlib.Path(__file__).resolve().parent
tmp = pathlib.Path(tempfile.mkdtemp(prefix='hmp-paint-fixes-'))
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
def run(body, *a):
    """Runs an async function body in the page; returns its value, or 'ERR ...'."""
    return d.execute_async_script("const done = arguments[arguments.length - 1]; (async () => {" + body + "})().then(done, e => done('ERR ' + (e && (e.stack || e.message) || e)))", *a)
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
                try: shot('error-' + name.replace(' ', '-')[:30], 'state when this part failed: ' + name)
                except Exception: pass
            return True
    return S()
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
    o = Options(); o.add_argument('-headless'); prof = tempfile.mkdtemp(prefix='ffp-paint-fixes-'); o.add_argument('-profile'); o.add_argument(prof)
    o.add_argument(f'--width={ww}'); o.add_argument(f'--height={hh}')
    d = page_modules.install(webdriver.Firefox(options=o, service=Service(GECKO))); d.set_window_size(ww, hh); d.set_script_timeout(120); d.get(url); time.sleep(3)
    if z:
        d.set_context('chrome'); d.execute_script("gBrowser.selectedBrowser.browsingContext.fullZoom=arguments[0]", z); d.set_context('content'); time.sleep(1)
        ih = d.execute_script('return innerHeight')
        if ih < h: d.set_window_size(ww, hh + round((h - ih) * z)); time.sleep(.6)
    js(HELPERS)
    ok = run("const a = await hmpPaint.open(); __T.app = a && a.app; if (__T.app) { __T.app.setAdvanced(true); __T.app.newImage(200, 150, [200, 40, 40, 255]); } return !!__T.app;")
    time.sleep(.6)
    return ok
def menu(*path):
    js("__T.app.shell.closeMenus()")
    d.find_element(By.CSS_SELECTOR, f'#dlg-paint .pt-menubtn[data-menu="{path[0]}"]').click(); time.sleep(.3)
    for label in path[1:]:
        el = None
        def find():
            nonlocal el
            el = js("""const label = arguments[0], ms = [...document.querySelectorAll('#dlg-paint .pt-menu')], m = ms[ms.length - 1]; if (!m) return null;
              return [...m.querySelectorAll(':scope > .pt-mi')].find(b => (b.querySelector('.pt-mlabel')?.textContent || '').trim() === label && !b.disabled) || null""", label)
            return el is not None
        if not wait(find, 10): raise RuntimeError('menu item not found: ' + ' > '.join(path))
        el.click(); time.sleep(.3)

HELPERS = r"""
window.__errs = [];
addEventListener('error', e => __errs.push('error: ' + e.message + ' @' + (e.filename || '') + ':' + e.lineno));
addEventListener('unhandledrejection', e => __errs.push('rejection: ' + String(e.reason && (e.reason.stack || e.reason.message) || e.reason)));
{ const ce = console.error; console.error = (...a) => { __errs.push('console.error: ' + a.map(x => x && x.stack || String(x)).join(' ')); ce(...a); }; }
window.__T = {};
const T = window.__T;
T.api = id => T.app.ext.features.find(f => f.feature.id === id).api;
T.topDlg = () => { const l = [...document.querySelectorAll('#dlg-paint dialog.pt-dlg')].filter(x => x.open); return l[l.length - 1] || null; };
T.btn = text => { const g = T.topDlg(), b = g && [...g.querySelectorAll('button')].find(x => x.textContent.trim() === text && !x.disabled); if (!b) return false; b.click(); return true; };
T.frames = (n = 2) => new Promise(r => { const f = k => k ? requestAnimationFrame(() => f(k - 1)) : r(); f(n); });
// A module as the page itself has it (the test's own import() gets separate copies in Firefox's script sandbox): an inline
// module script shares the page's modules and leaves the module in a page global.
T.pageModule = async path => {
  const k = '__pm_' + path.replace(/\W+/g, '_');
  if (!window[k]) { const s = document.createElement('script'); s.type = 'module'; s.textContent = `import * as m from ${JSON.stringify(path)}; window[${JSON.stringify(k)}] = m;`; document.head.append(s); }
  for (let i = 0; i < 100 && !window[k]; i++) await new Promise(r => setTimeout(r, 50));
  return window[k] || null;
};
"""

try:
    check('Paint opens at 1280 x 800', launch(1280, 800) is True)
    with section('preview edge'):
        r = run("""const A = __T.app, P = __T.api('live.adjust'), L = A.doc.layers[0];
          A.view.zoomTo(1.37); A.view.panBy(0.37, 0.61); await __T.frames(3);
          const img = { width: 40, height: 30, data: new Uint8ClampedArray(40 * 30 * 4) }; for (let k = 0; k < img.data.length; k += 4) img.data.set([30, 60, 220, 255], k);
          const pv = P.preview(L); pv.show(img, { x: 20, y: 15, w: 40, h: 30 }); await __T.frames(3);
          const c = A.view.comp, W = c.width, H = c.height, px = c.getContext('2d').getImageData(0, 0, W, H).data;
          const x0 = A.view.sx(20), y0 = A.view.sy(15), x1 = A.view.sx(60), y1 = A.view.sy(45);
          let min = 255, n = 0, blue = 0;
          for (let y = Math.floor(y0) - 3; y <= Math.ceil(y1) + 3; y++) for (let x = Math.floor(x0) - 3; x <= Math.ceil(x1) + 3; x++) {
            const near = Math.min(Math.abs(x - x0), Math.abs(x - x1), Math.abs(y - y0), Math.abs(y - y1)) <= 3; if (!near || x < 0 || y < 0 || x >= W || y >= H) continue;
            const a = px[(y * W + x) * 4 + 3]; n++; if (a < min) min = a;
          }
          { const cx = Math.round((x0 + x1) / 2), cy = Math.round((y0 + y1) / 2), o = (cy * W + cx) * 4; blue = px[o + 2] > 200 && px[o] < 60; }
          pv.stop(); await __T.frames(2);
          return [min, n, blue, [x0, y0, x1, y1].map(v => +v.toFixed(2)), A.view.zoom];""")
        check("a preview at an odd zoom shows (its middle is the preview's colour)", isinstance(r, list) and r[2] is True, str(r))
        check('  and leaves no light frame: every pixel along its edge stays solid', isinstance(r, list) and r[1] > 100 and r[0] >= 250, str(r))
    with section('adjustment layer and a second view'):
        r = run("""const A = __T.app, P = __T.api('live.adjust'), adj = await __T.pageModule('./visual-viewers/paint/ext/live/adjust.mjs?v=0');
          A.view.fit(); const made = adj.newAdjustment(P, 'posterize'); await new Promise(r => setTimeout(r, 500)); __T.btn('OK'); await made;
          return A.doc.layers.map(l => l.ext?.type || 'pixels');""")
        check('a posterize adjustment layer', r == ['pixels', 'adjust'], str(r))
        menu('Window', 'New view'); time.sleep(.8)
        r = run("""const A = __T.app, adj = await __T.pageModule('./visual-viewers/paint/ext/live/adjust.mjs?v=0'), l = A.doc.layers.find(x => x.ext?.type === 'adjust'), mv = A.view.mirrors.values().next().value;
          if (!mv) return 'no second view'; if (!adj || A.ext.layerType('adjust').draw !== adj.drawAdjustment) return 'not the page module';
          const redraw = async () => { A.view.invalidateAll(); A.view.invalidate(); mv.invalidate?.(); await __T.frames(3); };
          await redraw(); await redraw();
          const st = () => [adj.screenStats(l, A.view.comp), adj.screenStats(l, mv.comp)].map(s => s ? s.full : null), before = st();
          for (let k = 0; k < 6; k++) await redraw();
          return [before, st()];""")
        check('with two views each view works the adjustment out once, not again at every redraw', isinstance(r, list) and None not in r[0] and r[0] == r[1], str(r))
        shot('fixes-two-views-1280', 'an adjustment layer shown in two views (Window > New view)')
        js("const b = [...document.querySelectorAll('#dlg-paint .pt-xv-pane button')].find(x => /close/i.test(x.getAttribute('aria-label') || x.title || x.textContent)); b && b.click();")
        time.sleep(.4)
    with section('Liquify key'):
        js("__T.app.setActive(0); __T.app.focusCanvas()") # (the picture layer: Liquify does not work on the adjustment layer)
        ActionChains(d).key_down(Keys.CONTROL).key_down(Keys.SHIFT).send_keys('x').key_up(Keys.SHIFT).key_up(Keys.CONTROL).perform()
        opened = wait(lambda: js("return !!__T.topDlg()?._liquify"), 10)
        check('Shift+Ctrl+X opens Liquify (as in Photoshop)', opened, str(js("return [__T.topDlg()?.getAttribute('aria-label'), __T.app.history.names().slice(-1)[0]]")))
        if opened:
            shot('fixes-liquify-key-1280', 'Shift+Ctrl+X opened Liquify')
            js("__T.btn('Cancel')"); wait(lambda: not js("return !!__T.topDlg()"), 10)
        js("__T.app.shell.closeMenus()")
        d.find_element(By.CSS_SELECTOR, '#dlg-paint .pt-menubtn[data-menu="Effects"]').click()
        key = None
        if wait(lambda: js("return [...document.querySelectorAll('#dlg-paint .pt-menu .pt-mi')].some(b => b.querySelector('.pt-mlabel')?.textContent.trim() === 'Liquify…')"), 10):
            key = js("const b = [...document.querySelectorAll('#dlg-paint .pt-menu .pt-mi')].find(b => b.querySelector('.pt-mlabel')?.textContent.trim() === 'Liquify…'); return b.querySelector('.pt-mkey')?.textContent || ''")
        check('  the Effects menu shows Shift+Ctrl+X next to Liquify…', key in ('Shift+Ctrl+X', 'Ctrl+Shift+X'), str(key))
        js("__T.app.shell.closeMenus()")
        n0 = js("return __T.app.history.names().length")
        js("__T.app.selectAll(); __T.app.focusCanvas()")
        ActionChains(d).key_down(Keys.CONTROL).send_keys('x').key_up(Keys.CONTROL).perform()
        check('  Ctrl+X still cuts', wait(lambda: js("return __T.app.history.names().slice(-1)[0]") == 'Cut', 10) and not js("return !!__T.topDlg()"), str(js("return [__T.app.history.names().slice(-2), !!__T.topDlg()]")))
    with section('selection onto another tab'):
        r = run("""const A = __T.app, D = A.docsProvider; if (!D) return 'no tabs feature';
          await A.undo(); const first = window.__tabFirst = D.active; await D.addBlank(120, 90); await __T.frames(2); await D.switchTo(first); await __T.frames(2);
          const P = __T.api('live.adjust'), m = P.makeMask(); for (let y = 10; y < 30; y++) for (let x = 20; x < 60; x++) m.data[y * m.width + x] = 255;
          m.data[10 * m.width + 20] = 128; P.setSelection(m); await __T.frames(2);
          const chip = document.querySelector('#dlg-paint .pt-tab-chip'), tabs = document.querySelectorAll('#dlg-paint .pt-tab'); if (!chip || tabs.length < 2) return ['no chip or tabs', !!chip, tabs.length];
          const dt = new DataTransfer(); chip.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: dt }));
          tabs[1].dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
          for (let i = 0; i < 60 && !(A.doc.width === 120 && A.doc.layers.length > 1); i++) await new Promise(r => setTimeout(r, 50));
          const l = A.doc.layers[A.doc.layers.length - 1];
          return [A.doc.width, A.doc.layers.length, l.name, l.width, l.height, l.data[3], l.data[7]];""")
        check('the selection chip dragged onto another tab adds the selected part there as a new layer', isinstance(r, list) and r[0] == 120 and r[1] == 2 and str(r[2]).startswith('Selection from') and r[3:5] == [40, 20], str(r))
        check('  shaped by the selection (a half-selected pixel comes out half see-through)', isinstance(r, list) and len(r) > 6 and abs(r[5] - 128) <= 2 and r[6] == 255, str(r))
        r = run("""const A = __T.app, D = A.docsProvider; await D.switchTo(window.__tabFirst); await __T.frames(3);
          const row = [...document.querySelectorAll('#dlg-paint .pt-layerrow')].find(x => x.textContent.includes('Posterize')), tabs = document.querySelectorAll('#dlg-paint .pt-tab');
          if (!row || tabs.length < 2) return ['no layer row or tabs', !!row, tabs.length];
          const dt = new DataTransfer(); row.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: dt }));
          tabs[1].dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
          for (let i = 0; i < 60 && !(A.doc.width === 120 && A.doc.layers.length > 2); i++) await new Promise(r => setTimeout(r, 50));
          const l = A.doc.layers[A.doc.layers.length - 1];
          return [A.doc.width, A.doc.layers.length, l.name, l.ext?.type || null, !!l.mask?.data, A.history.names().slice(-1)[0]];""")
        check('a layer dragged onto another tab keeps its name, mask and feature data (an adjustment layer stays one), as one Drop layer step', isinstance(r, list) and r[0] == 120 and r[1] == 3 and r[2] == 'Posterize 1' and r[3] == 'adjust' and r[4] is True and r[5] == 'Drop layer', str(r))
    errs = js('return __errs') or []
    check('1280: no page errors', not errs, str(errs[:6]))

    check('Paint opens at 390 px', launch(390, 844) is True)
    with section('long hint in the More box'):
        LONG = 'Drag over the picture to try this test tool. ' * 6
        js("""const text = arguments[0]; __T.app.ext.add({ id: 'test.hint', setup(p) { p.addTool({ id: 'test-hint', name: 'Test hint', icon: '?', options: ui => [ui.hint(text)], create: () => ({ down() {}, move() {}, up() {} }) }); } });""", LONG)
        time.sleep(.4)
        js("__T.app.setTool('test-hint')"); time.sleep(.5)
        more = js("return !!document.querySelector('#dlg-paint .pt-optmore') && getComputedStyle(document.querySelector('#dlg-paint .pt-optmore')).display !== 'none'")
        if more: js("document.querySelector('#dlg-paint .pt-optmore').click()"); time.sleep(.4)
        r = js("""const pop = document.querySelector('#dlg-paint .pt-optpop'), hint = pop && [...pop.querySelectorAll('.pt-hint')].find(x => x.textContent.length > 100); if (!hint) return null;
          const p = pop.getBoundingClientRect(), q = hint.getBoundingClientRect();
          return { popW: Math.round(p.width), popRight: Math.round(p.right), hintRight: Math.round(q.right), hintH: Math.round(q.height), screen: document.documentElement.clientWidth, scroll: pop.scrollWidth - pop.clientWidth, cut: hint.scrollWidth - hint.clientWidth };""")
        check('the long hint goes into the More box', more and r is not None, str([more, r]))
        check('  and wraps inside it: nothing cut off, no sideways scrolling, the box stays on the screen', isinstance(r, dict) and r['hintRight'] <= r['popRight'] + 1 and r['scroll'] <= 1 and r['cut'] <= 1 and r['hintH'] > 20 and r['popRight'] <= r['screen'] + 1, str(r))
        shot('fixes-more-hint-390', 'a long hint in the More box at 390 px')
    errs = js('return __errs') or []
    check('390: no page errors', not errs, str(errs[:6]))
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
