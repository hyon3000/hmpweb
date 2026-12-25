#!/usr/bin/env python3.12
"""Headless Firefox test of Paint phase 2, group D2 (text and shapes): fonts, text outline, spacing, warp, text on a path,
pattern-filled shapes, editable shape layers. Run: taskset -c 0-15 nice -n 10 python3.12 test-paint-d2.py [index_dev.html]
PAINT_SHOTS=/some/folder keeps the screenshots (1280x800 and 390 px)."""
import functools, http.server, os, pathlib, shutil, signal, sys, tempfile, threading, time, traceback
from selenium import webdriver
from selenium.webdriver.common.by import By
from selenium.webdriver.common.actions.action_builder import ActionBuilder
from selenium.webdriver.common.actions.pointer_input import PointerInput
from selenium.webdriver.common.actions import interaction
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service

signal.signal(signal.SIGTERM, lambda *a: sys.exit(1))
page = sys.argv[1] if len(sys.argv) > 1 else 'index_dev.html'
root = pathlib.Path(__file__).resolve().parent
tmp = pathlib.Path(tempfile.mkdtemp(prefix='hmp-paint-d2-'))
keep = os.environ.get('PAINT_SHOTS'); shots = pathlib.Path(keep) if keep else tmp / 'shots'; shots.mkdir(parents=True, exist_ok=True)
GECKO = '/home/a/.cache/selenium/geckodriver/linux64/0.37.1/geckodriver'
FONT = pathlib.Path('/usr/share/fonts/fonts-go/Go-Regular.ttf')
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
    o = Options(); o.add_argument('-headless'); prof = tempfile.mkdtemp(prefix='ffp-paint-d2-'); o.add_argument('-profile'); o.add_argument(prof)
    o.add_argument(f'--width={ww}'); o.add_argument(f'--height={hh}')
    d = webdriver.Firefox(options=o, service=Service(GECKO)); d.set_window_size(ww, hh); d.get(url); time.sleep(3)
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
T.lp = (x, y, li) => { const a = T.app, l = a.doc.layers[li ?? a.active]; if (!l) return [0, 0, 0, 0]; const X = Math.floor(x) - l.x, Y = Math.floor(y) - l.y; if (X < 0 || Y < 0 || X >= l.width || Y >= l.height) return [0, 0, 0, 0]; const o = (Y * l.width + X) * 4; return Array.from(l.data.subarray(o, o + 4)); };
T.stats = (li) => { const l = T.app.doc.layers[li ?? T.app.active]; let x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1, n = 0, red = 0, dark = 0, white = 0, green = 0; for (let y = 0; y < l.height; y++) for (let x = 0; x < l.width; x++) { const o = (y * l.width + x) * 4, a = l.data[o + 3]; if (a > 128) { n++; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); const r = l.data[o], g = l.data[o + 1], b = l.data[o + 2]; if (r > 150 && g < 90 && b < 90) red++; if (r + g + b < 120) dark++; if (r > 235 && g > 235 && b > 235) white++; if (g > 150 && r < 90 && b < 120) green++; } } return { x: l.x, y: l.y, w: l.width, h: l.height, n, red, dark, white, green, box: n ? [x0 + l.x, y0 + l.y, x1 + l.x + 1, y1 + l.y + 1] : null }; };
T.topDlg = () => { const l = [...document.querySelectorAll('#dlg-paint dialog.pt-dlg')].filter(x => x.open); return l[l.length - 1] || null; };
T.dlgTitle = () => T.topDlg()?.getAttribute('aria-label') || null;
T.btn = text => { const dlg = T.topDlg(); if (!dlg) return false; const b = [...dlg.querySelectorAll('button')].find(x => x.textContent.trim() === text && !x.disabled); if (!b) return false; b.click(); return true; };
T.obtn = text => { const b = [...document.querySelectorAll('#dlg-paint .pt-optbar button, #dlg-paint .pt-obtn')].find(x => x.textContent.trim() === text); if (!b) return false; b.click(); return true; };
T.closeDlgs = () => { for (const x of [...document.querySelectorAll('#dlg-paint dialog.pt-dlg')]) if (x.open) x.querySelector('.pt-dlg-x')?.click(); };
T.useWaitingPicker = () => { if (T.pickerHooked) return; T.pickerHooked = true; const orig = HTMLInputElement.prototype.click; HTMLInputElement.prototype.click = function () { if (this.type === 'file' && this.closest('#dlg-paint')) { this.dataset.waiting = '1'; return; } return orig.call(this); }; };
T.textLayer = (t, li) => { const a = T.app; a.setTool('text'); const tool = a._tool; tool.open({ content: '', x: 20, y: 20, w: 400, h: 0, font: 'Arial', size: 48, bold: false, italic: false, underline: false, strike: false, align: 'left', color: [20, 20, 20, 255], bg: [255, 255, 255, 255], opaque: false, ...t }, null); tool.box.content = t.content; tool.ed.value = t.content; tool.commit(); return a.doc.layers.length; };
T.inkBox = (l, f) => { const a = T.app; const o = {}; return o; };
"""
def install():
    js(HELPERS)
    ok = d.execute_async_script("const done = arguments[arguments.length - 1]; hmpPaint.open().then(a => { window.__T.app = a && a.app; done(!!(a && a.app)); }, e => done(String(e)))")
    js("__T.useWaitingPicker(); __T.app.setAdvanced(true)"); time.sleep(.8); return ok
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
def gesture(pts, double=False):
    xy = [js('return __T.xy(arguments[0], arguments[1])', x, y) for x, y in pts]
    ab = ActionBuilder(d, mouse=PointerInput(interaction.POINTER_MOUSE, 'mouse')); pa = ab.pointer_action
    pa.move_to_location(int(round(xy[0][0])), int(round(xy[0][1])))
    for rep in range(2 if double else 1):
        pa.pointer_down(button=0)
        for X, Y in xy[1:]: pa.move_to_location(int(round(X)), int(round(Y)))
        pa.pointer_up(button=0)
    ab.perform(); time.sleep(.3)

try:
    launch(1280, 800)
    with section('open'):
        check('Paint opens with the test hooks', install() is True)
        js("__T.app.setTool('text')"); time.sleep(.4)
        names = js("return [...document.querySelectorAll('#dlg-paint .pt-obtn')].map(b => b.textContent.trim())")
        check('text options bar has Fonts… and Character…', all(x in names for x in ['Fonts…', 'Character…']), str(names))
        js("__T.app.setTool('shape')"); time.sleep(.3)
        names = js("return [...document.querySelectorAll('#dlg-paint .pt-obtn')].map(b => b.textContent.trim())")
        check('shape options bar has Pattern… and Edit shape layer', 'Pattern…' in names and 'Edit shape layer' in names, str(names))
        check('no feature failed to start', not [w for w in (js('return __warns') or []) if 'could not start' in w], str(js('return __warns')))

    with section('fonts'):
        js("__T.app.setTool('text')"); js("__T.obtn('Fonts…')"); check('Fonts window opens', dlg_wait('Fonts'))
        n = js("return document.querySelectorAll('.pt-fontitem').length"); check('it lists the 17 built-in fonts', n == 17, str(n))
        ff = js("return [...document.querySelectorAll('.pt-fontitem')].every(b => b.style.fontFamily && b.style.fontFamily.replace(/['\"]/g,'').startsWith(b.textContent))")
        check('each name is written in its own font', ff is True)
        js("const i=document.querySelector('.pt-fontsearch');i.value='ari';i.dispatchEvent(new Event('input'))"); time.sleep(.2)
        check('the search box narrows the list', js("return [...document.querySelectorAll('.pt-fontitem')].map(b=>b.textContent).join()") == 'Arial')
        note = js("return document.querySelector('.pt-fontnote').textContent"); has = js("return typeof queryLocalFonts === 'function'")
        check('a friendly note about computer fonts', len(note) > 20, note); shot('d2-01-fonts-1280', 'Fonts window with search box, names in their own fonts')
        js("document.querySelector('.pt-fontitem').click()"); time.sleep(.4)
        check('choosing a font sets it', js("return __T.app.opts.font") == 'Arial' and not js('return !!__T.topDlg()'))
        # a font file
        js("__T.obtn('Fonts…')"); dlg_wait('Fonts')
        js("[...document.querySelectorAll('.pt-fontbtns button')].find(b=>b.textContent.startsWith('Use a font file')).click()")
        if wait(lambda: js("return !!document.querySelector('#dlg-paint input[type=file][data-waiting]')"), 10):
            el = d.find_element(By.CSS_SELECTOR, '#dlg-paint input[type=file][data-waiting]'); js("arguments[0].removeAttribute('data-waiting')", el); el.send_keys(str(FONT))
            check('a font file is loaded and chosen', wait(lambda: js("return __T.app.opts.font") == 'Go', 10), str(js("return __T.app.opts.font")))
            check('  it is in the browser and in the Font list', js("return [...document.fonts].some(f=>f.family.replace(/['\"]/g,'')==='Go')") and js("return [...document.querySelectorAll('#dlg-paint select option')].some(o=>o.value==='Go')"))
            js("__T.textLayer({content: 'Hello', font: 'Go', size: 40})"); st = js('return __T.stats()')
            check('  text in that font is drawn', st['n'] > 300, str(st))
        else: check('font file chooser asked', False)
        js("__T.app.setOpt('font','Segoe UI')")

    with section('text outline and spacing'):
        js("__T.app.setTool('text')")
        base = js("__T.textLayer({content: 'Hi', size: 80, bold: true}); return __T.stats()")
        check('plain text has no fx and keeps the classic look', js("return __T.app.layer.text.fx") is None and base['n'] > 500, str(base))
        # tracking widens
        js("__T.textLayer({content: 'Wide', size: 60})"); a = js('return __T.stats()')
        js("__T.textLayer({content: 'Wide', size: 60, fx: {tracking: 400}})"); b = js('return __T.stats()')
        check('tracking spreads the letters', (b['box'][2] - b['box'][0]) > (a['box'][2] - a['box'][0]) + 40, f"{a['box']} {b['box']}")
        check('  and is kept on the text layer', js("return __T.app.layer.text.fx.tracking") == 400)
        js("__T.textLayer({content: 'Tall', size: 60, fx: {vscale: 200}})"); c = js('return __T.stats()')
        js("__T.textLayer({content: 'Tall', size: 60})"); c0 = js('return __T.stats()')
        check('vertical scale makes taller letters', c['box'][3] - c['box'][1] > 1.6 * (c0['box'][3] - c0['box'][1]), f"{c['box']} {c0['box']}")
        js("__T.textLayer({content: 'A\\nB', size: 40, fx: {leading: 250}})"); l1 = js('return __T.stats()')
        js("__T.textLayer({content: 'A\\nB', size: 40})"); l0 = js('return __T.stats()')
        check('leading spaces the lines', l1['box'][3] - l1['box'][1] > l0['box'][3] - l0['box'][1] + 40, f"{l1['box']} {l0['box']}")
        js("__T.textLayer({content: 'Up', size: 40, y: 100, fx: {baseline: 30}})"); u = js('return __T.stats()')
        js("__T.textLayer({content: 'Up', size: 40, y: 100})"); u0 = js('return __T.stats()')
        check('baseline shift raises the text', u['box'][1] < u0['box'][1] - 15, f"{u['box']} {u0['box']}")
        # outline
        red = [255, 0, 0, 255]
        js("__T.textLayer({content: 'I', size: 160, bold: true, color: [0,0,0,255], fx: {outline: {on: true, width: 10, color: [255,0,0,255], pos: 'outside', fill: true}}})"); o = js('return __T.stats()')
        js("__T.textLayer({content: 'I', size: 160, bold: true, color: [0,0,0,255]})"); o0 = js('return __T.stats()')
        check('outline (outside, filled) adds a red rim and keeps the black letter', o['red'] > 400 and o['dark'] > 0.8 * o0['dark'] and o['w'] > o0['w'], f'{o} {o0}')
        js("__T.textLayer({content: 'I', size: 160, bold: true, color: [0,0,0,255], fx: {outline: {on: true, width: 10, color: [255,0,0,255], pos: 'inside', fill: true}}})"); oi = js('return __T.stats()')
        check('outline inside stays within the letter', oi['red'] > 300 and oi['dark'] > 100 and oi['box'][2] - oi['box'][0] <= o0['box'][2] - o0['box'][0] + 2, str(oi))
        js("__T.textLayer({content: 'I', size: 160, bold: true, color: [0,0,0,255], fx: {outline: {on: true, width: 10, color: [255,0,0,255], pos: 'outside', fill: false}}})"); on = js('return __T.stats()')
        check('fill off draws only the outline', on['red'] > 300 and on['dark'] == 0, str(on))
        js("__T.textLayer({content: 'I', size: 160, bold: true, color: [0,0,0,255], fx: {outline: {on: true, width: 10, color: [255,0,0,255], pos: 'center', fill: true}}})"); oc = js('return __T.stats()')
        check('outline centred', oc['red'] > 300 and oc['dark'] > 100, str(oc))
        # kerning: none vs metric for AV
        js("__T.textLayer({content: 'AVAVAV', font: 'Go', size: 60, fx: {kerning: 'none'}})"); k0 = js('return __T.stats()')
        js("__T.textLayer({content: 'AVAVAV', font: 'Go', size: 60, fx: {kerning: 'manual', kernPairs: 'AV:-200'}})"); k1 = js('return __T.stats()')
        check('manual kerning pairs tighten AV', k1['box'][2] - k1['box'][0] < k0['box'][2] - k0['box'][0] - 15, f"{k0['box']} {k1['box']}")

    with section('warp text'):
        js("__T.app.setTool('text')")
        js("__T.textLayer({content: 'Warp me', size: 60})"); w0 = js('return __T.stats()')
        res = {}
        for st in ['arc', 'arch', 'bulge', 'flag', 'wave', 'fish', 'rise', 'inflate', 'squeeze', 'twist']:
            js("__T.textLayer({content: 'Warp me', size: 60, fx: {warp: {style: arguments[0], bend: 60, hdist: 0, vdist: 0}}})", st); s = js('return __T.stats()')
            res[st] = (s['n'], s['h'])
        check('all ten warp styles draw text', all(n > 300 for n, h in res.values()), str(res))
        check('arc and wave change the shape of the text box', res['arc'][1] > w0['h'] + 10 and res['wave'][1] > w0['h'], f"{res} {w0['h']}")
        check('the warp is kept editable on the layer', js("return __T.app.layer.text.fx.warp.style") == 'twist')
        js("__T.textLayer({content: 'Warp me', size: 60, fx: {warp: {style: 'arc', bend: 70, hdist: 0, vdist: 0}}}); __T.app.doc.layers.forEach(l=>l.visible=false); __T.app.layer.visible=true; __T.app.view.invalidateAll()"); shot('d2-02-warp-arc-1280', 'Text warped with the Arc style')

    with section('text on a path'):
        js("__T.app.doc.layers.forEach(l=>l.visible=false); __T.app.view.invalidateAll(); __T.app.setTool('text'); __T.app.paths = [{name:'p', closed:false, points:[{x:40,y:300,hx:60,hy:-120},{x:240,y:300,hx:60,hy:120},{x:440,y:300,hx:0,hy:0}]}]")
        js("__T.app.view.actual()"); time.sleep(.3)
        n0 = js('return __T.app.doc.layers.length')
        gesture([(40, 300)]); time.sleep(.3)
        check('a click on a path starts text along the path', js("return !!(__T.app._tool.box && __T.app._tool.box.fx && __T.app._tool.box.fx.path)"))
        js("const t=__T.app._tool; t.box.content='Along the path'; t.box.size=36; t.ed.value='Along the path'; t.commit()"); time.sleep(.4)
        s = js('return __T.stats()')
        check('the text sits along the curve (taller than a straight line of text)', js('return __T.app.doc.layers.length') == n0 + 1 and s['n'] > 300 and s['h'] > 80, str(s))
        check('  and keeps its path, so it stays editable', js("return __T.app.layer.text.fx.path.points.length") > 5)
        js("__T.app.doc.layers.forEach(l=>l.visible=false); __T.app.layer.visible=true; __T.app.view.invalidateAll()")
        shot('d2-03-text-on-path-1280', 'Text typed along a curved pen path')
        # click on the text layer again: editing opens with the path kept
        gesture([(60, 290)]); time.sleep(.3)
        check('clicking the text layer opens it again with its path', js("return !!(__T.app._tool.box && __T.app._tool.box.fx && __T.app._tool.box.fx.path)"))
        js("__T.app._tool.cancel()")
        # character panel
        js("__T.app.setTool('text')");         js("__T.obtn('Character…')"); check('Character window opens', dlg_wait('Character'))
        # change tracking through the window while a text is open: the box takes it
        js("__T.app._tool.open({content:'Sp', x:20,y:20,w:300,h:0,font:'Arial',size:40,bold:false,italic:false,underline:false,strike:false,align:'left',color:[0,0,0,255],bg:[255,255,255,255],opaque:false}, null)")
        js("const dlg=__T.topDlg(); const i=[...dlg.querySelectorAll('input')].find(x=>x.getAttribute('aria-label')==='Tracking'&&x.type!=='range'); i.value='300'; i.dispatchEvent(new Event('input',{bubbles:true}))")
        check('Character window changes the open text', js("return __T.app._tool.box.fx && __T.app._tool.box.fx.tracking") == 300)
        check('  and shows a live preview', wait(lambda: js("return !!document.querySelector('.pt-text-preview')"), 5))
        shot('d2-06-character-window-1280', 'Character window with the live preview under the text box'); js('__T.closeDlgs(); __T.app._tool.cancel(); __T.app.opts.textFx = undefined')
        js("__T.app.shell.syncOptions(true)")

    with section('shapes: pattern and shape layers'):
        js("__T.app.opts.textFx = undefined; __T.app.setOpt('shapeLayers', true); __T.app.setOpt('outline','fg'); __T.app.setOpt('fillMode','none'); __T.app.setOpt('shape','rect'); __T.app.setColor('fg',[0,0,0,255]); __T.app.setColor('bg',[255,255,255,255]); __T.app.setTool('shape')")
        js("__T.app.paths = []; __T.app.view.actual()"); time.sleep(.3)
        n0 = js('return __T.app.doc.layers.length')
        gesture([(500, 40), (620, 130)]); js("__T.app._tool.commit()"); time.sleep(.3)
        check('a shape put down as a layer is a shape layer', js('return __T.app.doc.layers.length') == n0 + 1 and js('return !!__T.app.layer.shape'))
        # pattern
        js("__T.obtn('Pattern…')"); check('Pattern window opens', dlg_wait('Pattern fill for shapes'))
        cells = js("return document.querySelectorAll('.pt-patcell').length"); check('it offers built-in patterns', cells >= 14, str(cells)); shot('d2-07-pattern-window-1280', 'Pattern fill window')
        # a side window that is taller than the room under the options bar scrolls inside; it ends above the status bar (zoom), its Close button in view
        fit = js("const d=__T.topDlg(), r=d.getBoundingClientRect(), q=d.querySelector('.pt-dlg-actions .pt-primary').getBoundingClientRect(), s=document.querySelector('#dlg-paint .pt-statusbar').getBoundingClientRect(); return [Math.round(r.top), Math.round(r.bottom), Math.round(s.top), innerHeight, q.top >= 0 && q.bottom <= s.top + 1]")
        check('  it fits on the screen at 1280x800 above the status bar, its Close button in view', fit[1] <= fit[2] + 1 and fit[4], 'top, bottom, status bar top, innerHeight, Close in view: %s' % fit)
        js("[...document.querySelectorAll('.pt-patcell')].find(b=>b.title==='Checkerboard').click()"); time.sleep(.3)
        check('choosing a pattern sets the next shapes', js("return __T.app.opts.shapePattern && __T.app.opts.shapePattern.id") == 'checker')
        js('__T.closeDlgs()')
        gesture([(500, 160), (620, 260)]); js("__T.app._tool.commit()"); time.sleep(.3)
        s = js('return __T.stats()'); check('a shape with a checkerboard pattern has black and white squares', s['dark'] > 400 and s['white'] > 400, str(s))
        check('  the pattern is kept on the shape layer', js("return __T.app.layer.shape.pattern.id") == 'checker')
        # define pattern from selection: draw red/green
        js("__T.app.setTool('select-rect')"); gesture([(500, 40), (540, 80)])
        js("__T.app.setTool('shape'); __T.obtn('Pattern…')"); dlg_wait('Pattern fill for shapes')
        js("__T.btn('Define pattern from selection')"); time.sleep(.5)
        check('Define pattern from selection saves a pattern and chooses it', js("return __T.app.opts.shapePattern && __T.app.opts.shapePattern.id") == 'custom' and js("return [...document.querySelectorAll('.pt-patcell')].some(b=>b.title.startsWith('My pattern'))"))
        shot('d2-08-pattern-custom-1280', 'Pattern window with a pattern made from the selection'); js('__T.closeDlgs()')
        js("__T.app.deselect()")
        gesture([(500, 300), (620, 380)]); js("__T.app._tool.commit()"); time.sleep(.3)
        check('a shape filled with my own pattern', js("return __T.app.layer.shape.pattern.id") == 'custom' and js("return __T.stats().n") > 1000)
        js("__T.app.opts.shapePattern = undefined")
        # re-edit by double click
        li = js('return __T.app.active'); nL = js('return __T.app.doc.layers.length'); steps = js('return __T.app.history.steps.length')
        js("__T.app.setTool('shape')"); gesture([(560, 85)], double=True); time.sleep(.4)
        check('a double click on a shape layer opens its shape again', js("return !!__T.app._tool.s && !!__T.app._tool.editing"), str(js("return !!__T.app._tool.s")))
        js("const t=__T.app._tool; t.s.x1 += 60; t.s.fill = [0,200,0,255]; t.s.pattern = undefined; t.restyle({width: 6})"); shot('d2-09-shape-reedit-1280', 'A shape layer opened again: handles shown, geometry and fill changed')
        js("__T.app._tool.commit()"); time.sleep(.3)
        st = js('return __T.stats()')
        check('the same layer got the new shape in one undo step', js('return __T.app.doc.layers.length') == nL and js("return __T.app.layer.shape.x1") > 650 and st['green'] > 500 and js('return __T.app.history.steps.length') == steps + 1, f'{st}')
        js("__T.app.undo()"); time.sleep(.3)
        check('undo brings the old shape back', js("return __T.app.layer.shape.x1") < 650 and js('return __T.app.doc.layers.length') == nL)
        js("__T.app.redo()")
        # crisp at zoom: the extra drawing is attached, and the screen differs from the raster
        js("__T.app.setActive(%d)" % (nL - 1 - (nL - 1 - 0)) if False else "0")
        okx = js("const L=__T.app.doc.layers.find(l=>l.shape); return !!(L && __T.app.view.extras.get(L) && __T.app.view.extras.get(L).length)")
        check('shape layers are drawn from their shape for crisp zoom', okx is True)
        L = js("return __T.app.doc.layers.findIndex(l=>l.shape && l.shape.id==='oval')")
        js("__T.app.setTool('hand')")
        # an oval at 8x: compare the screen with and without the crisp drawing
        js("__T.app.setActive(0); __T.app.setTool('shape'); __T.app.setOpt('shape','oval'); __T.app.setColor('fg',[200,0,0,255]);")
        gesture([(100, 400), (180, 450)]); js("__T.app._tool.commit()"); time.sleep(.3)
        js("const a=__T.app; const l=a.layer; a.view.zoomTo(8, 0, 0); a.view.panBy && 0; a.view.redraw && a.view.redraw()"); time.sleep(.5)
        # centre on the oval
        js("const a=__T.app,l=a.layer; a.view.fitRect({x:l.x,y:l.y,w:30,h:20}); a.view.zoomTo(8); a.view.redraw&&a.view.redraw()"); time.sleep(.5)
        snap = lambda: js("const c=__T.app.view.stage.querySelector('canvas'); const g=c.getContext('2d'); const d=g.getImageData(0,0,c.width,c.height).data; let h=0; for(let i=0;i<d.length;i+=4){h=(h*31+d[i]+d[i+1]*3+d[i+2]*7)|0} return h")
        h1 = snap(); shot('d2-10-crisp-zoom-1280', 'A shape layer at 8x zoom, drawn from its shape')
        js("const a=__T.app,l=a.layer; a.view.extras.delete(l); a.view.invalidate(); a.view.redraw&&a.view.redraw()"); time.sleep(.4); h2 = snap()
        check('at high zoom the screen is drawn from the shape, not the pixels', h1 != h2, f'{h1} {h2}')
        js("__T.app.view.actual()")
        # rasterize
        js("const a=__T.app; a.rasterizeLayer(a.layer)"); check('Rasterize makes the shape layer ordinary pixels', js("return !__T.app.layer.shape && __T.app.layer.data.length>0"))
        errs = js('return __errs') or []
        check('no page errors', not [e for e in errs if 'paint' in e.lower()], str(errs[:6]))

    launch(390, 844)
    with section('phone width'):
        check('Paint opens at 390', install() is True)
        js("__T.app.setTool('text')"); time.sleep(.4)
        for title, btn in [('Fonts', 'Fonts…'), ('Character', 'Character…')]:
            js("__T.obtn(arguments[0])", btn); ok = dlg_wait(title, 8); time.sleep(.3)
            fit = js("const d=__T.topDlg(); if(!d) return null; const r=d.getBoundingClientRect(); return [r.left>=-1, r.right<=innerWidth+1, [...d.querySelectorAll('button')].filter(b=>{const q=b.getBoundingClientRect();return q.width>0&&(q.right>innerWidth+1||q.left<-1)}).length]")
            check(f'phone: {title} window fits', ok and fit and fit[0] and fit[1] and fit[2] == 0, str(fit))
            shot('d2-phone-' + title.lower().replace(' ', '-'), f'{title} at 390 px'); js('__T.closeDlgs()'); time.sleep(.2)
        js("__T.app.setTool('shape')"); js("__T.obtn('Pattern…')"); ok = dlg_wait('Pattern fill for shapes', 8); time.sleep(.3)
        fit = js("const d=__T.topDlg(); if(!d) return null; const r=d.getBoundingClientRect(); return [r.left>=-1, r.right<=innerWidth+1]")
        check('phone: Pattern window fits', ok and fit and fit[0] and fit[1], str(fit)); shot('d2-phone-pattern', 'Pattern window at 390 px'); js('__T.closeDlgs()')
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
