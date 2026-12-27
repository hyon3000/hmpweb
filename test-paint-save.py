#!/usr/bin/env python3.12
"""Headless Firefox test of saving a Paint picture whose layers the features draw themselves (round 3 of the Paint API):
- one feature format per type: Save as lists one Photoshop type (group E's, with profiles and CMYK) and nobody warns of a clash;
- Save as PSD of a picture with an adjustment layer (group C) looks like the screen, keeps one layer per layer, carries the
  sRGB profile (group E) and says that the adjustment layer became pixels (paint.addSaveTransform);
- in CMYK mode the Photoshop options window still asks CMYK or RGB, and CMYK gives a CMYK file with the FOGRA39 profile;
- the Save of a close question on a smart object's "Edit contents" tab puts the contents back into the smart object
  (paint.setSaveHandler) instead of saving a separate file.
Run: taskset -c 0-15 nice -n 10 python3.12 test-paint-save.py [index_dev.html]
PAINT_SHOTS=/some/folder keeps the screenshots."""
import functools, http.server, os, pathlib, shutil, signal, sys, tempfile, threading, time, traceback
from selenium import webdriver
import os as _os, sys as _sys; _sys.path.append(_os.path.join(_os.path.dirname(_os.path.abspath(__file__)), 'tests')); import page_modules  # in-page import() gets the page's own copy of each module (same ?v tag)
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service

signal.signal(signal.SIGTERM, lambda *a: sys.exit(1))
page = sys.argv[1] if len(sys.argv) > 1 else 'index_dev.html'
root = pathlib.Path(__file__).resolve().parent
tmp = pathlib.Path(tempfile.mkdtemp(prefix='hmp-paint-save-'))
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

HELPERS = r"""
window.__errs = []; window.__warns = [];
addEventListener('error', e => __errs.push('error: ' + e.message + ' @' + (e.filename || '') + ':' + e.lineno));
addEventListener('unhandledrejection', e => __errs.push('rejection: ' + String(e.reason && (e.reason.stack || e.reason.message) || e.reason)));
{ const ce = console.error; console.error = (...a) => { __errs.push('console.error: ' + a.map(x => x && x.stack || String(x)).join(' ')); ce(...a); };
  const cw = console.warn; console.warn = (...a) => { __warns.push(a.map(x => x && x.message || String(x)).join(' ')); cw(...a); }; }
window.__T = {};
const T = window.__T;
T.api = id => T.app.ext.features.find(f => f.feature.id === id).api;
T.topDlg = () => { const l = [...document.querySelectorAll('#dlg-paint dialog.pt-dlg')].filter(x => x.open); return l[l.length - 1] || null; };
T.dialogTitle = () => T.topDlg()?.getAttribute('aria-label') || null;
T.btn = text => { const g = T.topDlg(), b = g && [...g.querySelectorAll('button')].find(x => x.textContent.trim() === text && !x.disabled); if (!b) return false; b.click(); return true; };
T.diff = (a, b) => { let m = 0; for (let i = 0; i < a.length; i++) m = Math.max(m, Math.abs(a[i] - b[i])); return m; };
// A module as the page itself has it (the test's own import() gets separate copies in Firefox's script sandbox, so module
// state such as live-render's pending work is not shared): an inline module script leaves it in a page global.
T.pageModule = async path => {
  const k = '__pm_' + path.replace(/\W+/g, '_');
  if (!window[k]) { const s = document.createElement('script'); s.type = 'module'; s.textContent = `import * as m from ${JSON.stringify(path)}; window[${JSON.stringify(k)}] = m;`; document.head.append(s); }
  for (let i = 0; i < 100 && !window[k]; i++) await new Promise(r => setTimeout(r, 50));
  return window[k] || null;
};
"""

try:
    o = Options(); o.add_argument('-headless'); prof = tempfile.mkdtemp(prefix='ffp-paint-save-'); o.add_argument('-profile'); o.add_argument(prof)
    o.add_argument('--width=1280'); o.add_argument('--height=800')
    d = page_modules.install(webdriver.Firefox(options=o, service=Service(GECKO))); d.set_window_size(1280, 800); d.set_script_timeout(120); d.get(url); time.sleep(3)
    js(HELPERS)
    ok = run("const a = await hmpPaint.open(); __T.app = a && a.app; return !!__T.app;")
    check('Paint opens', ok is True, str(ok))
    A = 'const A = __T.app, P = __T.api("live.adjust");'
    with section('one Photoshop type'):
        r = run(A + "return [A.ext.format('psd', 'save')?.spec.feature, A.ext.saveFormats([]).filter(x => x[0] === 'psd').map(x => x[3]?.feature), A.ext.format('ora', 'save')?.spec.feature || null, __warns.filter(w => /already (saves|opens)/.test(w))];")
        check('Save as PSD is group E\'s (colour profiles, CMYK), and Save as lists it once', r[0] == 'files.raster-formats' and r[1] == ['files.raster-formats'], str(r))
        check('ORA is Paint\'s own, and no feature warned of a clash', r[2] is None and r[3] == [], str(r))
    with section('PSD with an adjustment layer'):
        r = run(A + """A.setAdvanced(true); A.newImage(160, 120, [255, 255, 255, 255]); await new Promise(r => setTimeout(r, 300));
          const L = A.doc.layers[0]; for (let y = 0; y < L.height; y++) for (let x = 0; x < L.width; x++) L.data.set([x * 1.5, y * 2, 255 - x, 255], (y * L.width + x) * 4);
          A.view.invalidateAll();
          const adj = await __T.pageModule('./visual-viewers/paint/ext/live/adjust.mjs?v=0'), made = adj.newAdjustment(P, 'posterize');
          await new Promise(r => setTimeout(r, 500)); __T.btn('OK'); await made;
          return A.doc.layers.map(l => l.ext?.type || 'pixels');""")
        check('a picture with a posterize adjustment layer', r == ['pixels', 'adjust'], str(r))
        shot('save-adjust-1280', 'the picture with the posterize adjustment layer that is saved as PSD')
        r = run(A + """const lr = await __T.pageModule('./visual-viewers/paint/ext/live/live-render.mjs?v=0'); await lr.settle(A, A.doc.layers);
          const screen = P.renderImage(), pf = await import('./visual-viewers/paint/paint-files.mjs?v=0'), io = await import('./visual-viewers/paint/io/index.mjs?v=0');
          const s = await pf.encode(A, 'psd'), back = await io.readLayered(new File([s.blob], 'x.psd'), 'psd'), f = io.flatten(back);
          const flat = await import('./visual-viewers/paint/ext/files/psd-flat.mjs?v=0'), icc = await import('./visual-viewers/paint/ext/colour/icc.mjs?v=0');
          const c = await flat.readPsdComposite(new Uint8Array(await s.blob.arrayBuffer()));
          return [T.diff(f.data || f, screen.data), back.layers.length, c.mode, icc.parseIcc(c.icc)?.desc || null, s.notes.join(' ')];""".replace('T.diff', '__T.diff'))
        check('Save as PSD looks like the screen (the adjustment layer saved as the pixels it shows)', isinstance(r, list) and r[0] <= 1, str(r)[:300])
        check('  one layer per layer, an RGB file with the sRGB profile (group E\'s writer)', isinstance(r, list) and r[1] == 2 and r[2] == 'rgb' and 'sRGB' in str(r[3]), str(r)[:300])
        check('  and the note says adjustment layers became pixels', isinstance(r, list) and 'ordinary pixels' in r[4], str(r)[:300])
    with section('CMYK Photoshop file with an adjustment layer'):
        js("__T.api('live.adjust').setDocData('colour.mode', { mode: 'cmyk' }, 'CMYK colour')")
        js("window.__saved = null; import('./visual-viewers/paint/paint-files.mjs?v=0').then(pf => pf.encode(__T.app, 'psd')).then(s => { window.__saved = s; }, e => { window.__saved = 'ERR ' + e.message; })")
        asked = wait(lambda: js('return __T.dialogTitle()') == 'Photoshop options', 15)
        check('in CMYK mode the Photoshop options window asks CMYK or RGB', asked and js("return /CMYK, one flat picture/.test(__T.topDlg().textContent) && /RGB, keeps the layers/.test(__T.topDlg().textContent)"), str(js('return __T.dialogTitle()')))
        shot('save-cmyk-options-1280', 'Photoshop options for the CMYK picture with an adjustment layer')
        js("__T.btn('Save')")
        wait(lambda: js('return !!window.__saved'), 30)
        r = run("""const s = window.__saved; if (typeof s === 'string' || !s) return String(s); const flat = await import('./visual-viewers/paint/ext/files/psd-flat.mjs?v=0'), icc = await import('./visual-viewers/paint/ext/colour/icc.mjs?v=0');
          const c = await flat.readPsdComposite(new Uint8Array(await s.blob.arrayBuffer())); return [c.mode, icc.parseIcc(c.icc)?.desc || null, c.width, c.height];""")
        check('  CMYK: a CMYK Photoshop file with the FOGRA39 profile, the picture\'s size', isinstance(r, list) and r[0] == 'cmyk' and 'FOGRA39' in str(r[1]) and r[2:] == [160, 120], str(r)[:300])
        js("__T.api('live.adjust').setDocData('colour.mode', { mode: 'rgb' }, 'RGB colour')")
    with section('smart object contents: Save in the close question'):
        r = run("""const A = __T.app, S = __T.api('live.smart'), sm = await import('./visual-viewers/paint/ext/live/smart.mjs?v=0');
          A.fileName = 'save-test.png'; window.__tabs0 = S.documents.list().length;
          const red = { width: 40, height: 30, data: new Uint8ClampedArray(40 * 30 * 4) }; for (let k = 0; k < red.data.length; k += 4) red.data.set([255, 0, 0, 255], k);
          const l = S.createLayer(40, 30, { name: 'Red', x: 10, y: 10, data: red.data }); S.addLayer(l, { name: 'Red' }); S.setActive(S.layers.indexOf(l));
          await sm.convert(S); await new Promise(r => setTimeout(r, 200));
          const so = S.layer; if (so?.ext?.type !== 'smart') return 'not a smart object: ' + so?.ext?.type;
          await sm.editContents(S, so); await new Promise(r => setTimeout(r, 300));
          const tabs = S.documents.list().length - window.__tabs0, name = A.fileName;
          await S.step('Paint blue', () => { const c = S.layers[0], blue = { width: 10, height: 10, data: new Uint8ClampedArray(400) }; for (let k = 0; k < 400; k += 4) blue.data.set([0, 0, 255, 255], k); S.write(c, blue, 0, 0); });
          return [tabs, name, A.dirty];""")
        check('Edit contents opens the smart object\'s contents in a tab of their own, and painting there makes it unsaved', isinstance(r, list) and r[0] == 1 and 'contents' in r[1] and r[2] is True, str(r))
        js("const t = [...document.querySelectorAll('#dlg-paint .pt-tab')].find(x => x.textContent.includes('contents')); t.querySelector('.pt-tab-x').click();")
        asked = wait(lambda: js("return [...document.querySelectorAll('#dlg-paint dialog[open]')].some(x => /Save changes/.test(x.textContent))"), 10)
        check('closing that tab asks about saving', asked)
        shot('save-smart-close-1280', 'closing the smart object contents tab asks Save / Don\'t save / Cancel')
        js("__T.btn('Save')")
        r = None
        if wait(lambda: js("return __T.api('live.smart').documents.list().length === window.__tabs0 && __T.app.fileName === 'save-test.png' && !__T.topDlg()"), 15):
            r = run("""const S = __T.api('live.smart'), so = S.layers.find(l => l.ext?.type === 'smart'), c = so?.ext.smart.content.layers[0];
              return [!!so, c ? Array.from(c.data.slice(0, 4)) : null, S.layer === so, document.querySelectorAll('#dlg-paint .pt-smartbar').length, __T.app.history.names().slice(-1)[0]];""")
        check('  Save puts the contents back into the smart object (one step) and closes their tab (no file is saved)', isinstance(r, list) and r[0] and r[1] == [0, 0, 255, 255] and r[4] == 'Edit smart object contents', str(r) + ' ' + str(js("return [__T.api('live.smart').documents.list().map(i => i.name), __T.app.fileName, __T.dialogTitle()]")))
        check('  the smart object bar is gone', isinstance(r, list) and r[3] == 0, str(r))
    errs = js('return __errs') or []
    check('no page errors', not errs, str(errs[:6]))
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
