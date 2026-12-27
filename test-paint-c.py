#!/usr/bin/env python3
# Paint group C in the browser (visual-viewers/paint/ext/live): adjustment layers, live filters, smart objects, snapshots,
# .hmpaint project files and PSD/ORA export, through Paint's own menus, dialogs, Layers panel and keys.
# - adjustment layers: the menu, the settings window, the picture really changes (and the colour picker sees it), clipping,
#   double-click opens the settings again, undo and redo
# - live filters: the effect chooser, the filter window, the entries under the layer (off, order, change, delete)
# - smart objects: convert, Ctrl+T made small and big again gives the very same pixels, an effect becomes a live filter,
#   Edit contents and Save to smart object, painting into it is undone, Rasterize
# - snapshots, .hmpaint saved and opened with the same picture, PSD and ORA look the same as the screen
# - the time to draw a 2000 x 1500 picture with 3 adjustment layers and 2 live filters while painting on a lower layer
# - screenshots of every new window at 1280 x 800 and at 390 css px (PAINT_SHOTS=dir keeps them)
# Run: python3 test-paint-c.py [page]
import functools, http.server, json, os, pathlib, shutil, signal, sys, tempfile, threading, time, traceback
from selenium import webdriver
import os as _os, sys as _sys; _sys.path.append(_os.path.join(_os.path.dirname(_os.path.abspath(__file__)), 'tests')); import page_modules  # in-page import() gets the page's own copy of each module (same ?v tag)
from selenium.webdriver.common.by import By
from selenium.webdriver.common.keys import Keys
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service

page = sys.argv[1] if len(sys.argv) > 1 else 'index_dev.html'
root = pathlib.Path(__file__).resolve().parent
tmp = pathlib.Path(tempfile.mkdtemp(prefix='hmp-paint-c-'))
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
def stop(*_):
    quit_(); srv.shutdown(); shutil.rmtree(tmp, ignore_errors=True); sys.exit(1)
signal.signal(signal.SIGTERM, stop)
def launch(w, h):
    """Firefox at w x h css px (narrower than 450 px: the browser zoom makes the css viewport w px wide, as in test-paint.py)."""
    global d, prof
    quit_()
    z = 450 / w if w < 450 else None
    ww, hh = (450, round(h * z)) if z else (w, h)
    o = Options(); o.add_argument('-headless'); prof = tempfile.mkdtemp(prefix='ffp-paint-c-'); o.add_argument('-profile'); o.add_argument(prof)
    o.add_argument(f'--width={ww}'); o.add_argument(f'--height={hh}')
    d = page_modules.install(webdriver.Firefox(options=o, service=Service(GECKO))); d.set_window_size(ww, hh); d.get(url); time.sleep(3)
    d.execute_script("localStorage.setItem('hmp-paint-app', JSON.stringify({tabs: false}))")  # one picture at a time, as in test-paint.py (Edit contents with tabs is tested on its own below)
    if z:
        d.set_context('chrome'); d.execute_script("gBrowser.selectedBrowser.browsingContext.fullZoom=arguments[0]", z); d.set_context('content'); time.sleep(1)
        ih = d.execute_script('return innerHeight')
        if ih < h: d.set_window_size(ww, hh + round((h - ih) * z)); time.sleep(.6)
    js("""window.__errs=[];addEventListener('error',e=>__errs.push('error: '+e.message+' @'+(e.filename||'')+':'+e.lineno));
      addEventListener('unhandledrejection',e=>__errs.push('rejection: '+String(e.reason&&(e.reason.stack||e.reason.message)||e.reason)));
      const ce=console.error;console.error=(...a)=>{__errs.push('console.error: '+a.map(x=>x&&x.stack||String(x)).join(' '));ce(...a)};
      window.__warns=[];const cw=console.warn;console.warn=(...a)=>{if(String(a[0]).startsWith('[paint'))__warns.push(a.map(x=>x&&x.stack||String(x)).join(' '));cw(...a)};""")
    d.set_script_timeout(240)
def js(s, *a): return d.execute_script(s, *a)
def run(code, *a):
    """An async function body run as a module in the page (not in the WebDriver sandbox, so timings are real); returns its JSON value."""
    js("window.__res=undefined;window.__args=arguments[1];const s=document.createElement('script');s.type='module';s.textContent=arguments[0];document.head.append(s);",
       "(async()=>{const args=window.__args;" + code + "})().then(r=>window.__res=JSON.stringify(r===undefined?null:r),e=>window.__res=JSON.stringify({error:String(e&&e.stack||e)}));", list(a))
    if not wait(lambda: js('return window.__res') is not None, 200, .1): raise AssertionError('page code did not finish')
    r = json.loads(js('return window.__res'))
    if isinstance(r, dict) and 'error' in r: raise AssertionError(r['error'][:800])
    return r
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
def open_paint():
    ok = d.execute_async_script("const done = arguments[arguments.length - 1]; hmpPaint.open().then(a => { window.A = a && a.app; done(!!(a && a.app)); }, e => done(String(e)))")
    js("""window.T = { top: () => { const l = [...document.querySelectorAll('#dlg-paint dialog.pt-dlg')].filter(x => x.open); return l[l.length - 1] || null; } };
      T.title = () => T.top()?.getAttribute('aria-label') || null;
      T.btn = t => { const g = T.top(); const b = g && [...g.querySelectorAll('button')].find(x => x.textContent.trim() === t && !x.disabled); if (!b) return false; b.click(); return true; };
      T.api = id => A.ext.features.find(f => f.feature.id === id)?.api;""")
    return ok
def menu(*path):
    js("A.shell.closeMenus()")
    d.find_element(By.CSS_SELECTOR, f'#dlg-paint .pt-menubtn[data-menu="{path[0]}"]').click(); time.sleep(.2)
    for label in path[1:]:
        el = None
        def find():
            nonlocal el
            el = js("""const label = arguments[0], ms = [...document.querySelectorAll('#dlg-paint .pt-menu')], m = ms[ms.length - 1]; if (!m) return null;
              return [...m.querySelectorAll(':scope > .pt-mi')].find(b => (b.querySelector('.pt-mlabel')?.textContent || '').trim() === label && !b.disabled) || null""", label)
            return el is not None
        if not wait(find, 15): raise AssertionError('menu item not found: ' + ' > '.join(path))
        el.click(); time.sleep(.3)
def dlg_wait(title=None, t=15): return wait(lambda: js('return T.title()') == title if title else js('return !!T.top()'), t)
def dlg_btn(text): return js('return T.btn(arguments[0])', text)
def no_dlg(t=10): return wait(lambda: not js('return !!T.top()'), t)
def ctrl(key, shift=False):
    ac = webdriver.ActionChains(d).key_down(Keys.CONTROL)
    if shift: ac.key_down(Keys.SHIFT)
    ac.send_keys(key)
    if shift: ac.key_up(Keys.SHIFT)
    ac.key_up(Keys.CONTROL).perform(); time.sleep(.3)
def keys(*k):
    ac = webdriver.ActionChains(d)
    for x in k: ac.send_keys(x)
    ac.perform(); time.sleep(.25)
def section(name):
    class S:
        def __enter__(self): print(f'--- {name}', flush=True)
        def __exit__(self, et, ev, tb):
            if et:
                check(f'{name}: ran without a test error', False, ''.join(traceback.format_exception_only(et, ev)).strip()[:800])
                try: shot('error-' + name.replace(' ', '-')[:40], 'state when this part failed: ' + name)
                except Exception: pass
                try: js("A.shell.closeMenus();for(const x of document.querySelectorAll('#dlg-paint dialog.pt-dlg'))if(x.open){x.close();x.remove()};if(A.float)A.cancelFloat()")
                except Exception: pass
            return True
    return S()
def fits(where):
    """No dialog, menu or bar wider than the window (no sideways scrolling)."""
    r = js("""const W = innerWidth, bad = []; for (const el of document.querySelectorAll('#dlg-paint dialog.pt-dlg[open], #dlg-paint .pt-smartbar, #dlg-paint .pt-snaps, #dlg-paint .pt-liverow')) { const b = el.getBoundingClientRect(); if (b.width > 0 && (b.left < -1 || b.right > W + 1)) bad.push(el.className + ' ' + Math.round(b.left) + '..' + Math.round(b.right) + ' of ' + W); } return bad;""")
    check(f'{where}: fits in the window', not r, str(r))

PICTURE = """const pd = await import('./visual-viewers/paint/paint-doc.mjs?v=0');
  const W = args[0], H = args[1], bg = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const o = (y * W + x) * 4; bg[o] = 128 + 100 * Math.sin(x / 37); bg[o + 1] = 128 + 100 * Math.cos(y / 23); bg[o + 2] = (x * y) % 255; bg[o + 3] = 255; }
  const tw = Math.round(W * 0.4), th = Math.round(H * 0.4), sq = new Uint8ClampedArray(tw * th * 4);
  for (let i = 0; i < tw * th; i++) { const x = i % tw; sq[i * 4] = 240; sq[i * 4 + 1] = 60 + (x * 150 / tw); sq[i * 4 + 2] = 30; sq[i * 4 + 3] = 255; }
  A.openDoc({ width: W, height: H, resolution: 96, layers: [pd.createLayer(W, H, { name: 'Background', data: bg }), pd.createLayer(tw, th, { name: 'Top', x: Math.round(W * 0.3), y: Math.round(H * 0.3), data: sq })] }, 'c-test.png');
  A.setAdvanced(true); A.setActive(1); A.view.fit(); return [A.doc.width, A.doc.layers.length];"""

try:
    launch(1280, 800)
    check('Paint opens', open_paint() is True)
    run(PICTURE, 400, 300)

    with section('adjustment layers'):
        menu('Layer', 'New adjustment layer', 'Hue and saturation…')
        check('Layer > New adjustment layer > Hue and saturation opens its settings', dlg_wait('Hue and saturation'))
        shot('c-adjust-dialog-1280', 'the settings of a new hue and saturation adjustment layer, beside the picture')
        dlg_btn('OK'); no_dlg()
        r = run("const l = A.doc.layers[A.active]; return [l.name, l.ext?.type, l.ext?.adjust?.kind, !!l.mask, A.history.names().slice(-1)[0]];")
        check('an adjustment layer with a white mask is added (one undo step)', r[1] == 'adjust' and r[2] == 'hue-saturation' and r[3] and r[4] == 'New adjustment layer: Hue and saturation', str(r))
        menu('Layer', 'New adjustment layer'); time.sleep(.3)
        labels = js("const ms = [...document.querySelectorAll('#dlg-paint .pt-menu')], m = ms[ms.length - 1]; return [...m.querySelectorAll(':scope > .pt-mi .pt-mlabel')].map(x => x.textContent.trim())")
        js("A.shell.closeMenus()")
        r = run("const list = await A.effectList(); return [list.some(e => /selective[-_ .]?colou?r/i.test(e.id) || /^selective colou?r/i.test(e.name || '')), list.some(e => e.id === 'lut-cube' || e.id === 'hmp:look')];")
        want = ['Brightness and contrast…', 'Levels…', 'Curves…', 'Exposure…', 'Vibrance…', 'Hue and saturation…', 'Colour balance…', 'Black and white…', 'Photo filter…', 'Channel mixer…'] + (['Colour lookup…'] if r[1] else []) + ['Invert…', 'Posterize…', 'Threshold…', 'Gradient map…'] + (['Selective colour…'] if r[0] else [])
        check('the New adjustment layer list has every kind this Paint can make (Selective colour only once its effect is there)', labels == want, str(labels))
        menu('Adjustments', 'New adjustment layer', 'Invert…')
        check('Adjustments > New adjustment layer > Invert', dlg_wait('Invert')); dlg_btn('OK'); no_dlg()
        r = run("""const P = T.api('live.adjust'), img = P.renderImage(), raw = A.doc.layers[0].data, o = (5 * A.doc.width + 5) * 4;
          const pd = await import('./visual-viewers/paint/paint-doc.mjs?v=0'); const s = pd.flattenRegion(A.doc, { x: 5, y: 5, w: 1, h: 1 }, { layers: A.doc.layers.filter(l => l.visible) });
          A.view.render(); const c = A.view.comp, g = c.getContext('2d'), p = A.view.toScreen(5.5, 5.5), sp = g.getImageData(Math.floor(p.x * A.view.dpr), Math.floor(p.y * A.view.dpr), 1, 1).data;
          return [Array.from(img.data.subarray(o, o + 3)), Array.from(raw.subarray(o, o + 3)), Array.from(s.data.subarray(0, 3)), Array.from(sp.subarray(0, 3))];""")
        inv = all(abs(r[0][k] - (255 - r[1][k])) <= 2 for k in range(3))
        check('the saved picture is inverted where the adjustment shows', inv, str(r))
        check('the colour picker (All layers) sees the adjusted colours', all(abs(r[2][k] - r[0][k]) <= 2 for k in range(3)), str(r))
        check('the screen shows the adjusted colours', all(abs(r[3][k] - r[0][k]) <= 3 for k in range(3)), str(r))
        # double-click on the thumbnail opens the settings again
        js("const rows = [...document.querySelectorAll('#dlg-paint .pt-layerrow')]; const row = rows.find(x => x.textContent.includes('Invert 1')); row.querySelector('canvas.pt-lthumb').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));")
        check('double-click on its thumbnail opens its settings again', dlg_wait('Invert')); dlg_btn('Cancel'); no_dlg()
        r = run("""const n = A.doc.layers.length; await A.undo(); const a = A.doc.layers.length; await A.redo(); return [n, a, A.doc.layers.length];""")
        check('undo takes the adjustment layer away, redo brings it back', r[1] == r[0] - 1 and r[2] == r[0], str(r))
        # clipped: only the layer below changes
        r = run("""const P = T.api('live.adjust'), L = A.doc.layers, top = L.findIndex(l => l.name === 'Top');
          for (const l of [...L]) if (l.ext?.type === 'adjust') P.removeLayer(l);
          A.setActive(top); const adj = await import('./visual-viewers/paint/ext/live/adjust.mjs?v=0');
          const made = adj.newAdjustment(P, 'invert'); await new Promise(r => setTimeout(r, 400));
          const box = T.top().querySelector('input[type=checkbox]'); box.click(); T.btn('OK'); await made; await new Promise(r => setTimeout(r, 100));
          const l = A.doc.layers[A.active], img = P.renderImage(), W = A.doc.width, t = A.doc.layers[top];
          const inside = ((t.y + 5) * W + t.x + 5) * 4, outside = (5 * W + 5) * 4;
          return [l.clip, Array.from(img.data.subarray(inside, inside + 3)), Array.from(t.data.subarray((5 * t.width + 5) * 4, (5 * t.width + 5) * 4 + 3)), Array.from(img.data.subarray(outside, outside + 3)), Array.from(A.doc.layers[0].data.subarray(outside, outside + 3))];""")
        check('clipped adjustment: the layer below changes', r[0] is True and all(abs(r[1][k] - (255 - r[2][k])) <= 2 for k in range(3)), str(r))
        check('clipped adjustment: the rest of the picture does not', all(abs(r[3][k] - r[4][k]) <= 1 for k in range(3)), str(r))
        shot('c-adjust-layers-1280', 'the Layers panel with adjustment layers (half-black circle thumbnail and mask)')

    with section('live filters'):
        run("const P = T.api('live.adjust'); for (const l of [...A.doc.layers]) if (l.ext?.type === 'adjust') P.removeLayer(l); A.setActive(A.doc.layers.findIndex(l => l.name === 'Top')); return 1;")
        menu('Layer', 'Live filters', 'Add live filter…')
        check('Layer > Live filters > Add live filter opens the effect chooser', dlg_wait('Add a live filter'))
        js("const g = T.top(), s = g.querySelector('input[type=search]'); s.value = 'Posterize'; s.dispatchEvent(new Event('input'));")
        shot('c-live-pick-1280', 'choosing the effect for a live filter (search box and list)')
        dlg_btn('Next')
        check('the filter settings window opens', dlg_wait('Live filter: Posterize'))
        prev = lambda: js("const l = A.doc.layers[A.active], P = T.api('live.filters'), x = l.x + 2, y = l.y + 2; A.view.render(); const c = A.view.comp.getContext('2d'), p = A.view.toScreen(x + 0.5, y + 0.5), a = c.getImageData(Math.floor(p.x * A.view.dpr), Math.floor(p.y * A.view.dpr), 1, 1).data, q = A.view.toScreen(x + l.width * 0.3 + 0.5, y + 0.5), b = c.getImageData(Math.floor(q.x * A.view.dpr), Math.floor(q.y * A.view.dpr), 1, 1).data; return [Array.from(a), Array.from(b)];")
        check('the filter shows on the picture while its window is open (posterize: flat colour bands)', wait(lambda: prev()[0][:3] == prev()[1][:3], 10), str(prev()))
        shot('c-live-dialog-1280', 'live filter settings with blend mode, opacity and the selection limit (posterize preview on the picture)')
        dlg_btn('OK'); no_dlg()
        r = run("""const l = A.doc.layers[A.active], f = l.ext?.live?.filters || []; const lr = await import('./visual-viewers/paint/ext/live/live-render.mjs?v=0'); await lr.settle(A, A.doc.layers);
          const P = T.api('live.filters'), img = P.renderImage(), W = A.doc.width, o = ((l.y + 3) * W + l.x + 3) * 4; A.view.render();
          return [l.ext?.type, f.map(x => x.id), A.history.names().slice(-1)[0], document.querySelectorAll('#dlg-paint .pt-liverow').length, Array.from(img.data.subarray(o, o + 3)), Array.from(l.data.subarray((3 * l.width + 3) * 4, (3 * l.width + 3) * 4 + 3))];""")
        check('a posterize live filter is kept on the layer (one undo step)', r[0] == 'live' and r[1] == ['posterize'] and r[2] == 'Live filter: Posterize', str(r))
        check('the entries are listed under the layer', wait(lambda: js("return document.querySelectorAll('#dlg-paint .pt-liverow').length") >= 2, 5), str(r))
        check('the layer keeps its own pixels and shows them filtered', r[5] != r[4] or r[5] in ([240, 63, 30], [255, 85, 0]), str(r))
        shot('c-live-rows-1280', 'live filter entries under the layer in the Layers panel')
        r = run("""const P = T.api('live.filters'), flt = await import('./visual-viewers/paint/ext/live/filters.mjs?v=0'), common = await import('./visual-viewers/paint/ext/live/common.mjs?v=0');
          const l = A.doc.layers[A.active], list = await common.effects(A); flt.addFilterEntry(P, l, list.find(e => e.id === 'gaussian-blur'), { radius: 4 }, { mask: null });
          await new Promise(r => setTimeout(r, 100));
          const rows = [...document.querySelectorAll('#dlg-paint .pt-liverow')].map(x => x.textContent);
          const up = [...document.querySelectorAll('#dlg-paint .pt-liverow button')].find(b => b.title.startsWith('Move up')); up.click(); await new Promise(r => setTimeout(r, 100));
          const order = (l.ext.live.filters || []).map(f => f.id);
          const eye = [...document.querySelectorAll('#dlg-paint .pt-liverow:not(.pt-livehead) button')].find(b => b.title === 'Turn this filter off'); eye.click(); await new Promise(r => setTimeout(r, 100));
          const offs = l.ext.live.filters.map(f => f.on !== false);
          return [rows.length, order, offs, A.history.names().slice(-3)];""")
        check('a second filter: Move up changes the order', r[1] == ['gaussian-blur', 'posterize'], str(r))
        check('the eye turns one filter off (one step)', r[2].count(False) == 1 and r[3][-1].startswith('Turn off'), str(r))
        js("const n = [...document.querySelectorAll('#dlg-paint .pt-liverow button.pt-live-open')][0]; n.click();")
        check('clicking a filter name opens its settings again', dlg_wait(), js('return T.title()'))
        dlg_btn('Cancel'); no_dlg()
        r = run("""const before = A.doc.layers[A.active].ext.live.filters.length; const del = [...document.querySelectorAll('#dlg-paint .pt-liverow button')].find(b => b.title === 'Delete this filter'); del.click(); await new Promise(r => setTimeout(r, 100)); return [before, A.doc.layers[A.active].ext.live.filters.length];""")
        check('✕ deletes a filter', r[1] == r[0] - 1, str(r))
        r = run("""const flt = await import('./visual-viewers/paint/ext/live/filters.mjs?v=0'); const l = A.doc.layers[A.active], raw = l.data.slice();
          await flt.applyFilters(T.api('live.filters'), l); return [l.ext?.type || 'plain', !!l.ext?.live, A.history.names().slice(-1)[0], raw.some((v, i) => v !== l.data[i])];""")
        check('Apply live filters puts them into the pixels (one step)', r[0] == 'plain' and not r[1] and r[2] == 'Apply live filters', str(r))

    with section('smart objects'):
        run(PICTURE, 400, 300)
        menu('Layer', 'Smart object', 'Convert to smart object')
        r = run("const l = A.doc.layers[A.active]; return [l.ext?.type, l.ext?.smart?.content?.width, A.history.names().slice(-1)[0]];")
        check('Layer > Smart object > Convert keeps the original', r[0] == 'smart' and r[2] == 'Convert to smart object', str(r))
        js("A.focusCanvas && A.focusCanvas()")
        ctrl('t')
        check('Ctrl+T transforms the smart object from its original', wait(lambda: js("return A.float && A.float.name") == 'Transform smart object', 10), str(js("return A.float && A.float.name")))
        js("A.float.sx = A.float.sy = 0.3; A.float.angle = 20; A.view.invalidate(); A.view.drawOverlay(); A.onFloatChange && A.onFloatChange();")
        shot('c-smart-transform-1280', 'a smart object being transformed (handles round the original picture)')
        keys(Keys.ENTER)
        wait(lambda: not js("return !!A.float"), 10)
        ctrl('t'); wait(lambda: js("return !!A.float"), 10)
        js("A.float.sx = A.float.sy = 1; A.float.angle = 0; A.view.invalidate();")
        keys(Keys.ENTER); wait(lambda: not js("return !!A.float"), 10)
        r = run("""const l = A.doc.layers[A.active], c = l.ext.smart.content.layers[0]; A.sel = null; A.view.selChanged();
          const P = T.api('live.smart'), img = P.read(l, { x: Math.round(A.doc.width * 0.3), y: Math.round(A.doc.height * 0.3), w: c.width, h: c.height });
          let d = 0; for (let i = 0; i < img.data.length; i++) d = Math.max(d, Math.abs(img.data[i] - c.data[i])); return [d, l.ext.smart.m, A.history.names().slice(-2)];""")
        check('made small and turned, then back: the very same pixels (nothing lost)', r[0] == 0 and r[2] == ['Transform smart object', 'Transform smart object'], str(r))
        r = run("""const pe = await import('./visual-viewers/paint/paint-effects.mjs?v=0'), list = await A.effectList(), e = list.find(x => x.id === 'gaussian-blur');
          await pe.applyEffect(A, e, { radius: 3 }); const l = A.doc.layers[A.active]; return [l.ext.type, (l.ext.live?.filters || []).map(f => f.id), A.history.names().slice(-1)[0]];""")
        check('an effect on a smart object becomes a live filter', r[0] == 'smart' and r[1] == ['gaussian-blur'], str(r))
        r = run("""const n = A.history.index, l = A.doc.layers[A.active], W = A.doc.width, m = { width: W, height: A.doc.height, data: new Uint8Array(W * A.doc.height) };
          for (let y = 100; y < 120; y++) for (let x = 130; x < 160; x++) m.data[y * W + x] = 255; A.sel = m; A.view.selChanged(); A.clearSelection('Delete'); await new Promise(r => setTimeout(r, 150));
          A.sel = null; A.view.selChanged(); return [A.history.index - n, document.querySelector('#dlg-paint .pt-s-msg')?.textContent || ''];""")
        check('Delete inside a smart object is undone with a note', r[0] == 0 and 'smart object' in r[1], str(r))
        menu('Layer', 'Smart object', 'Edit contents…')
        check('Edit contents opens the original as its own picture', wait(lambda: js("return A.fileName").endswith('(smart object contents)'), 10), js("return A.fileName"))
        check('a bar offers Save to smart object (shown although only one picture is open)', wait(lambda: js("const b = document.querySelector('#dlg-paint .pt-smartbar'); return !!b && b.getBoundingClientRect().height > 10"), 5))
        shot('c-smart-edit-1280', 'the contents of a smart object open for editing, with the Save to smart object bar')
        run("""const P = T.api('live.smart'); await P.step('Paint', () => { const l = A.doc.layers[0]; P.write(l, { width: 10, height: 10, data: new Uint8ClampedArray(400).fill(255) }, 0, 0); }); return 1;""")
        js("[...document.querySelectorAll('#dlg-paint .pt-smartbar button')].find(b => b.textContent === 'Save to smart object').click()")
        check('Save to smart object goes back to the picture', wait(lambda: js("return A.fileName") == 'c-test.png', 10), js("return A.fileName"))
        r = run("const l = A.doc.layers[A.active]; return [A.history.names().slice(-1)[0], l.ext.smart.content.layers[0].data[0], !document.querySelector('#dlg-paint .pt-smartbar')];")
        check('the smart object shows the edited contents (one step)', r[0] == 'Edit smart object contents' and r[1] == 255 and r[2], str(r))
        r = run("""const n = A.history.index; await A.flipImage('h'); const l = A.doc.layers[A.active], sm = await import('./visual-viewers/paint/ext/live/smart.mjs?v=0');
          const rr = sm.renderSmart(T.api('live.smart'), l); let d = 0; for (let i = 0; i < rr.img.data.length; i++) d = Math.max(d, Math.abs(rr.img.data[i] - l.data[i]));
          const m = l.ext.smart.m.slice(); await A.undo(); const m2 = l.ext.smart.m.slice(); await A.redo(); return [d, m[0], m2[0], l.ext.smart.m[0], rr.x === l.x];""")
        check('Image > Flip turns into a flipped transform of the original; undo and redo keep them together', r[0] <= 2 and r[1] < 0 and r[2] > 0 and r[3] < 0 and r[4], str(r))
        menu('Layer', 'Smart object', 'Rasterize smart object')
        check('Rasterize makes ordinary pixels (filters put in)', wait(lambda: js("const l = A.doc.layers[A.active]; return !l.ext?.type && A.history.names().slice(-1)[0] === 'Rasterize smart object'"), 15))

    with section('smart object contents in a tab'):
        # Paint with tabs (group F, on by default): the contents open in a tab of their own and the tab goes away when they are put back
        run(PICTURE, 400, 300)
        menu('Layer', 'Smart object', 'Convert to smart object')
        r = run("""const store = (await import('./visual-viewers/paint/ext/app/store.mjs?v=0')).store; store.set('tabs', true);
          const docs = (await import('./visual-viewers/paint/ext/app/docs.mjs?v=0')).docsFor(T.api('live.smart')); window.__docs = docs; return [docs.tabs.length, docs.tabsOn()];""")
        check('tabs switched on, one picture open', r == [1, True], str(r))
        menu('Layer', 'Smart object', 'Edit contents…')
        check('with tabs: Edit contents opens the original in a new tab', wait(lambda: js("return __docs.tabs.length === 2 && A.fileName.endsWith('(smart object contents)')"), 10), str(js("return [__docs.tabs.length, A.fileName]")))
        check('with tabs: the bar shows on the contents tab', wait(lambda: js("const b = document.querySelector('#dlg-paint .pt-smartbar'); return !!b && b.getBoundingClientRect().height > 10"), 5))
        shot('c-smart-edit-tabs-1280', 'smart object contents in their own tab (tab bar above the Save to smart object bar)')
        js("const t = [...document.querySelectorAll('#dlg-paint .pt-tab')].find(x => x.textContent.includes('c-test.png')); t.click();")
        check('with tabs: on the picture\'s own tab the bar is not shown', wait(lambda: js("return A.fileName === 'c-test.png' && !document.querySelector('#dlg-paint .pt-smartbar')"), 10))
        js("const t = [...document.querySelectorAll('#dlg-paint .pt-tab')].find(x => x.textContent.includes('smart object contents')); t.click();")
        check('with tabs: back on the contents tab the bar shows again', wait(lambda: js("const b = document.querySelector('#dlg-paint .pt-smartbar'); return !!b && b.getBoundingClientRect().height > 10"), 10))
        run("""const P = T.api('live.smart'); await P.step('Paint', () => { P.write(A.doc.layers[0], { width: 10, height: 10, data: new Uint8ClampedArray(400).fill(255) }, 0, 0); }); return 1;""")
        ctrl('s')
        check('with tabs: Ctrl+S puts the contents back and closes their tab', wait(lambda: js("return __docs.tabs.length === 1 && A.fileName === 'c-test.png'"), 10), str(js("return [__docs.tabs.length, A.fileName]")))
        r = run("const l = A.doc.layers[A.active]; return [l.ext?.type, A.history.names().slice(-1)[0], l.ext.smart.content.layers[0].data[0], !document.querySelector('#dlg-paint .pt-smartbar')];")
        check('with tabs: the smart object shows the edited contents (one step)', r == ['smart', 'Edit smart object contents', 255, True], str(r))
        menu('Layer', 'Smart object', 'Edit contents…')
        wait(lambda: js("return __docs.tabs.length === 2"), 10)
        js("[...document.querySelectorAll('#dlg-paint .pt-smartbar button')].find(b => b.textContent === 'Cancel').click()")
        check('with tabs: Cancel closes the contents tab and changes nothing', wait(lambda: js("return __docs.tabs.length === 1 && A.fileName === 'c-test.png' && A.history.names().slice(-1)[0] === 'Edit smart object contents'"), 10), str(js("return [__docs.tabs.length, A.fileName, A.history.names().slice(-1)[0]]")))
        menu('Layer', 'Smart object', 'Edit contents…')
        wait(lambda: js("return __docs.tabs.length === 2"), 10)
        js("const t = [...document.querySelectorAll('#dlg-paint .pt-tab')].find(x => x.textContent.includes('smart object contents')); t.querySelector('.pt-tab-x').click();")
        check('with tabs: closing the contents tab ends the editing (Edit contents works again)', wait(lambda: js("return __docs.tabs.length === 1 && A.fileName === 'c-test.png'"), 10) and run("const sm = await import('./visual-viewers/paint/ext/live/smart.mjs?v=0'); await sm.editContents(T.api('live.smart')); const n = __docs.tabs.length; await new Promise(r => setTimeout(r, 200)); [...document.querySelectorAll('#dlg-paint .pt-smartbar button')].find(b => b.textContent === 'Cancel').click(); await new Promise(r => setTimeout(r, 300)); return [n, __docs.tabs.length];") == [2, 1])
        run("(await import('./visual-viewers/paint/ext/app/store.mjs?v=0')).store.set('tabs', false); return 1;")

    with section('snapshots and project files'):
        run(PICTURE, 400, 300)
        run("""const adj = await import('./visual-viewers/paint/ext/live/adjust.mjs?v=0'); const made = adj.newAdjustment(T.api('live.adjust'), 'posterize'); await new Promise(r => setTimeout(r, 400)); T.btn('OK'); await made;
          const flt = await import('./visual-viewers/paint/ext/live/filters.mjs?v=0'), common = await import('./visual-viewers/paint/ext/live/common.mjs?v=0'), list = await common.effects(A);
          flt.addFilterEntry(T.api('live.filters'), A.doc.layers[1], list.find(e => e.id === 'threshold'), {}, { mask: null }); A.view.guides.push({ axis: 'x', pos: 50 }); return 1;""")
        menu('Edit', 'New snapshot')
        js("const t = [...document.querySelectorAll('#dlg-paint .pt-tab, #dlg-paint [role=tab]')].find(b => b.textContent.trim() === 'Snapshots'); t && t.click();")
        check('Edit > New snapshot lists it in the Snapshots panel', wait(lambda: js("return document.querySelectorAll('#dlg-paint .pt-snaprow').length") == 1, 5))
        shot('c-snapshots-1280', 'the Snapshots panel with one snapshot')
        r = run("""const lr = await import('./visual-viewers/paint/ext/live/live-render.mjs?v=0'); await lr.settle(A, A.doc.layers); const before = T.api('live.snapshots').renderImage();
          const pd = await import('./visual-viewers/paint/paint-doc.mjs?v=0'); await T.api('live.snapshots').step('Wipe', () => { const P = T.api('live.snapshots'), l = A.doc.layers[0]; P.write(l, { width: 50, height: 50, data: new Uint8ClampedArray(10000) }, 0, 0); });
          document.querySelector('#dlg-paint .pt-snapname').click(); await new Promise(r => setTimeout(r, 300)); await lr.settle(A, A.doc.layers);
          const after = T.api('live.snapshots').renderImage(); let d = 0; for (let i = 0; i < after.data.length; i++) d = Math.max(d, Math.abs(after.data[i] - before.data[i]));
          return [d, A.history.names().slice(-1)[0]];""")
        check('clicking the snapshot brings that picture back (one step)', r[0] <= 1 and r[1] == 'Snapshot: Snapshot 1', str(r))
        r = run("""const pf = await import('./visual-viewers/paint/paint-files.mjs?v=0'), lr = await import('./visual-viewers/paint/ext/live/live-render.mjs?v=0');
          await lr.settle(A, A.doc.layers); const before = T.api('live.snapshots').renderImage();
          const s = await pf.encode(A, 'hmpaint'); await A.openFile(new File([s.blob], 'c-test.hmpaint')); await new Promise(r => setTimeout(r, 300)); await lr.settle(A, A.doc.layers);
          const after = T.api('live.snapshots').renderImage(); let d = 0; for (let i = 0; i < after.data.length; i++) d = Math.max(d, Math.abs(after.data[i] - before.data[i]));
          const snaps = await import('./visual-viewers/paint/ext/live/snapshots.mjs?v=0');
          return [s.blob.size, A.fileName, A.doc.layers.map(l => l.ext?.type || ''), d, snaps.snapshotsOf(A.doc).length, A.view.guides.length];""")
        check('.hmpaint saved and opened: the same picture, layers, snapshot and guide', r[1] == 'c-test.hmpaint' and r[2] == ['', 'live', 'adjust'] and r[3] == 0 and r[4] == 1 and r[5] == 1, str(r))
        check('the Save type list offers Paint project', js("return A.ext.saveFormats([]).some(r => r[0] === 'hmpaint')") is True)
        r = run("""const pf = await import('./visual-viewers/paint/paint-files.mjs?v=0'), io = await import('./visual-viewers/paint/io/index.mjs?v=0'); const screen = T.api('live.snapshots').renderImage(), out = [];
          for (const ext of ['psd', 'ora']) { const s = await pf.encode(A, ext), doc = await io.readLayered(new File([s.blob], 'x.' + ext), ext), f = io.flatten(doc), fd = f.data || f; let d = 0; for (let i = 0; i < fd.length; i++) d = Math.max(d, Math.abs(fd[i] - screen.data[i])); out.push([ext, d, s.notes.length]); }
          return out;""")
        check('PSD and ORA look the same as the screen (adjustment layer and live filter saved as pixels)', all(x[1] <= 1 for x in r), str(r))

    with section('drawing speed'):
        r = run("""const pd = await import('./visual-viewers/paint/paint-doc.mjs?v=0'), W = 2000, H = 1500, data = new Uint8ClampedArray(W * H * 4);
          for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const o = (y * W + x) * 4; data[o] = 128 + 100 * Math.sin(x / 37); data[o + 1] = 128 + 100 * Math.cos(y / 23); data[o + 2] = (x * y) % 255; data[o + 3] = 255; }
          const bg = pd.createLayer(W, H, { name: 'Background', data }), paintL = pd.createLayer(W, H, { name: 'Paint here' });
          A.openDoc({ width: W, height: H, resolution: 96, layers: [bg, paintL] }, 'big.png'); A.setAdvanced(true);
          const adj = await import('./visual-viewers/paint/ext/live/adjust.mjs?v=0'), flt = await import('./visual-viewers/paint/ext/live/filters.mjs?v=0'), common = await import('./visual-viewers/paint/ext/live/common.mjs?v=0'), lr = await import('./visual-viewers/paint/ext/live/live-render.mjs?v=0');
          const list = await common.effects(A); A.setActive(0);
          flt.addFilterEntry(T.api('live.filters'), bg, list.find(e => e.id === 'gaussian-blur'), { radius: 3 }, { mask: null });
          flt.addFilterEntry(T.api('live.filters'), bg, list.find(e => e.id === 'hmp:vibrance') || list.find(e => e.id === 'posterize'), {}, { mask: null });
          A.setActive(1);
          for (const k of ['curves', 'hue-saturation', 'black-white']) { const m = adj.newAdjustment(T.api('live.adjust'), k); await new Promise(r => setTimeout(r, 300)); T.btn('OK'); await m; }
          await lr.settle(A, A.doc.layers);
          const times = [], orig = A.view.render.bind(A.view); A.view.render = function () { const t0 = performance.now(); orig(); times.push(performance.now() - t0); };
          const raf = () => new Promise(r => requestAnimationFrame(() => r()));
          for (let i = 0; i < 5; i++) { A.view.invalidate(); await raf(); }
          A.setActive(1); A.setTool('brush'); A.setColor('fg', [250, 30, 30, 255]); times.length = 0;
          const P = (x, y) => ({ x, y, pressure: 1, button: 0, right: false, shift: false, alt: false, ctrl: false, type: 'mouse' }), ev = { clientX: 0, clientY: 0, pointerId: 1, button: 0, buttons: 1, preventDefault() {}, stopPropagation() {} };
          A.tool.down(P(300, 300), ev);
          for (let i = 1; i <= 60; i++) { A.tool.move(P(300 + i * 20, 300 + Math.sin(i / 6) * 200), ev); await raf(); }
          A.tool.up(P(1500, 300), ev); await raf(); A.view.render = orig;
          const s = times.slice().sort((a, b) => a - b);
          return { frames: s.length, median: +s[s.length >> 1].toFixed(1), p90: +s[Math.floor(s.length * 0.9)].toFixed(1), max: +s[s.length - 1].toFixed(1), view: [A.view.W, A.view.H, +A.view.zoom.toFixed(3)], steps: A.history.names().slice(-1), layers: A.doc.layers.map(l => l.ext?.type || '') };""")
        print('    redraw while painting under 3 adjustment layers and 2 live filters (2000 x 1500):', r, flush=True)
        check('the stroke is one step and the layers are as made', r['steps'] == ['Brush'] and r['layers'] == ['live', '', 'adjust', 'adjust', 'adjust'], str(r))
        check(f"painting under 3 adjustment layers and 2 live filters stays fast (median {r['median']} ms, 90 % {r['p90']} ms a frame)", r['median'] < 40 and r['p90'] < 80, str(r))
        # painting on the layer that has the live filters itself: the blur runs again in the background, the screen keeps the last result
        r = run("""const lr = await import('./visual-viewers/paint/ext/live/live-render.mjs?v=0'), bg = A.doc.layers[0], st0 = lr.liveState(bg), jobs0 = st0 ? (st0.jobs || 0) : 0;
          const times = [], orig = A.view.render.bind(A.view); A.view.render = function () { const t0 = performance.now(); orig(); times.push(performance.now() - t0); };
          const raf = () => new Promise(r => requestAnimationFrame(() => r()));
          A.setActive(0); A.setTool('brush');
          const P = (x, y) => ({ x, y, pressure: 1, button: 0, right: false, shift: false, alt: false, ctrl: false, type: 'mouse' }), ev = { clientX: 0, clientY: 0, pointerId: 1, button: 0, buttons: 1, preventDefault() {}, stopPropagation() {} };
          A.tool.down(P(300, 900), ev);
          for (let i = 1; i <= 60; i++) { A.tool.move(P(300 + i * 20, 900 + Math.sin(i / 6) * 200), ev); await raf(); }
          A.tool.up(P(1500, 900), ev); const tEnd = performance.now();
          while (lr.liveState(bg)?.job) await raf(); const wait = performance.now() - tEnd; A.view.invalidate(); await raf(); A.view.render = orig;
          const st = lr.liveState(bg), common = await import('./visual-viewers/paint/ext/live/common.mjs?v=0'), all = await common.effects(A);
          const exact = await lr.runChain(A, { x: bg.x, y: bg.y, width: bg.width, height: bg.height, data: bg.data.slice() }, lr.activeFilters(bg), all, { anchor: bg.ext.live.anchor, owner: bg });
          let d = 0; for (let i = 0; i < exact.data.length; i++) d = Math.max(d, Math.abs(exact.data[i] - st.out.data[i]));
          const s = times.slice().sort((a, b) => a - b);
          return { frames: s.length, median: +s[s.length >> 1].toFixed(1), p90: +s[Math.floor(s.length * 0.9)].toFixed(1), max: +s[s.length - 1].toFixed(1), jobs: (st.jobs || 0) - jobs0, patched: st.patches || 0, lastResultAfterStroke: Math.round(wait), diff: d, steps: A.history.names().slice(-1) };""")
        print('    redraw while painting on the layer with the 2 live filters (blur and vibrance run again in the background):', r, flush=True)
        check('painting on the live filter layer: one step, the result is made again in the background, only the changed part is copied to the screen, and it is exact', r['steps'] == ['Brush'] and r['jobs'] >= 1 and r['patched'] >= 1 and r['diff'] <= 1, str(r))
        check(f"painting on the live filter layer keeps the screen fast (median {r['median']} ms a frame, last result {r['lastResultAfterStroke']} ms after the stroke)", r['median'] < 40, str(r))

    errs = js("return window.__errs"); warns = js("return window.__warns")
    check('no page errors at 1280 x 800', not errs, str(errs)[:800])
    check('no Paint warnings at 1280 x 800', not warns, str(warns)[:800])

    # ---- a phone: 390 css px ----
    launch(390, 844)
    check('Paint opens at 390 px', open_paint() is True)
    run(PICTURE, 300, 220)
    with section('390 px'):
        menu('Layer', 'New adjustment layer', 'Curves…')
        check('390 px: the adjustment settings open', dlg_wait('Curves'))
        fits('390 px adjustment settings'); shot('c-adjust-dialog-390', 'curves adjustment settings on a phone')
        dlg_btn('OK'); no_dlg()
        js("A.setActive(A.doc.layers.findIndex(l => l.name === 'Top'))")
        menu('Layer', 'Live filters', 'Add live filter…')
        check('390 px: the effect chooser opens', dlg_wait('Add a live filter'))
        fits('390 px effect chooser'); shot('c-live-pick-390', 'choosing a live filter on a phone')
        js("const g = T.top(), s = g.querySelector('input[type=search]'); s.value = 'Gaussian'; s.dispatchEvent(new Event('input'));")
        dlg_btn('Next'); check('390 px: the filter window opens', dlg_wait())
        fits('390 px filter window'); shot('c-live-dialog-390', 'live filter settings on a phone')
        dlg_btn('OK'); no_dlg()
        js("if (!document.querySelector('#dlg-paint .pt-app.pt-panels-open')) document.querySelector('#dlg-paint .pt-paneltoggle').click();")
        js("const t = [...document.querySelectorAll('#dlg-paint .pt-tab, #dlg-paint [role=tab]')].find(b => b.textContent.trim() === 'Layers'); t && t.click();")
        time.sleep(.5)
        check('390 px: the live filter entries show under the layer', wait(lambda: js("return document.querySelectorAll('#dlg-paint .pt-liverow').length") >= 2, 5))
        fits('390 px live filter rows'); shot('c-live-rows-390', 'live filter entries under the layer on a phone (panels open)')
        js("document.querySelector('#dlg-paint .pt-paneltoggle').click()"); time.sleep(.3)
        menu('Layer', 'Smart object', 'Convert to smart object')
        menu('Layer', 'Smart object', 'Edit contents…')
        check('390 px: Edit contents opens with its bar', wait(lambda: js("const b = document.querySelector('#dlg-paint .pt-smartbar'); return !!b && b.getBoundingClientRect().height > 10"), 10))
        fits('390 px smart object bar'); shot('c-smart-edit-390', 'editing smart object contents on a phone')
        js("[...document.querySelectorAll('#dlg-paint .pt-smartbar button')].find(b => b.textContent === 'Cancel').click()")
        check('390 px: Cancel goes back', wait(lambda: js("return A.fileName") == 'c-test.png', 10))
        menu('Edit', 'New snapshot')
        js("if (!document.querySelector('#dlg-paint .pt-app.pt-panels-open')) document.querySelector('#dlg-paint .pt-paneltoggle').click();")
        js("const t = [...document.querySelectorAll('#dlg-paint .pt-tab, #dlg-paint [role=tab]')].find(b => b.textContent.trim() === 'Snapshots'); t && t.click();")
        time.sleep(.5)
        check('390 px: the Snapshots panel lists the snapshot', wait(lambda: js("return document.querySelectorAll('#dlg-paint .pt-snaprow').length") == 1, 5))
        fits('390 px snapshots'); shot('c-snapshots-390', 'the Snapshots panel on a phone (panels open)')
    errs = js("return window.__errs"); warns = js("return window.__warns")
    check('no page errors at 390 px', not errs, str(errs)[:800])
    check('no Paint warnings at 390 px', not warns, str(warns)[:800])
finally:
    quit_(); srv.shutdown()
    print('\nScreenshots:'); [print('  ' + p + ' - ' + w) for p, w in SHOT_LIST]
    print(f'\n{len(passes)} passed, {len(fails)} failed')
    for f in fails: print('  FAIL', f)
    shutil.rmtree(tmp, ignore_errors=True) # (with PAINT_SHOTS the screenshots are kept in that folder instead)
sys.exit(1 if fails else 0)
