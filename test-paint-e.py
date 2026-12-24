#!/usr/bin/env python3.12
"""Headless Firefox checks of Paint group E (colour and files) on index_dev.html.
Run: taskset -c 0-15 nice -n 10 python3.12 test-paint-e.py [index_dev.html]
     PAINT_SHOTS=/some/folder keeps the screenshots; PAINT_ONLY=modes,icc runs only those parts (and 'start').
Parts: colour to alpha, selective colour, colour modes (grayscale, indexed, proof colours, CMYK export), ICC profiles and
metadata on open and save, 16-bit and 32-bit files, XCF / PDF / SVG / EXR / ICO / TGA / camera raw / AVIF files; every new
dialog at 1280x800 and at 390 px (phone width through the browser zoom, as test-paint.py does).
All pictures and files are made here; nothing from user folders.
The harness (launch, helpers, menu, dialogs, files) can be loaded by other scripts with importlib; parts run only from main()."""
import base64, functools, http.server, io, json, math, os, pathlib, shutil, signal, struct, subprocess, sys, tempfile, threading, time, traceback, zlib
from selenium import webdriver
from selenium.webdriver.common.by import By
from selenium.webdriver.common.keys import Keys
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service

root = pathlib.Path(__file__).resolve().parent
GECKO = '/home/a/.cache/selenium/geckodriver/linux64/0.37.1/geckodriver'
NODE = os.environ.get('NODE') or '/home/a/build/emsdk/node/24.19.0_64bit/bin/node'
tmp = pathlib.Path(tempfile.mkdtemp(prefix='hmp-paint-e-'))
dl = tmp / 'downloads'; dl.mkdir()
keep = os.environ.get('PAINT_SHOTS')
shots = pathlib.Path(keep) if keep else tmp / 'shots'; shots.mkdir(parents=True, exist_ok=True)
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
srv = None; url = None
def serve(page='index_dev.html'):
    global srv, url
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
    o = Options(); o.add_argument('-headless'); prof = tempfile.mkdtemp(prefix='ffp-paint-e-'); o.add_argument('-profile'); o.add_argument(prof)
    o.add_argument(f'--width={ww}'); o.add_argument(f'--height={hh}')
    for k, v in {'browser.download.folderList': 2, 'browser.download.dir': str(dl), 'browser.download.useDownloadDir': True,
                 'browser.download.always_ask_before_handling_new_types': False, 'browser.download.manager.showWhenStarting': False,
                 'browser.helperApps.neverAsk.saveToDisk': 'image/png,image/gif,image/jpeg,image/webp,image/tiff,image/avif,image/svg+xml,image/x-icon,image/vnd.microsoft.icon,image/x-tga,image/x-exr,image/openraster,image/x-xcf,image/vnd.adobe.photoshop,application/pdf,application/zip,application/octet-stream',
                 'pdfjs.disabled': True}.items():
        o.set_preference(k, v)
    d = webdriver.Firefox(options=o, service=Service(GECKO)); d.set_window_size(ww, hh); d.get(url); time.sleep(3)
    d.execute_script("localStorage.setItem('hmp-paint-app', JSON.stringify({tabs: false}))")  # one picture at a time, as in test-paint.py (tabs: test-paint-f.py)
    if z:
        d.set_context('chrome'); d.execute_script("gBrowser.selectedBrowser.browsingContext.fullZoom=arguments[0]", z); d.set_context('content'); time.sleep(1)
        ih = d.execute_script('return innerHeight')
        if ih < h: d.set_window_size(ww, hh + round((h - ih) * z)); time.sleep(.6)
    js("""window.__errs=[];addEventListener('error',e=>__errs.push('error: '+e.message+' @'+(e.filename||'')+':'+e.lineno));
      addEventListener('unhandledrejection',e=>__errs.push('rejection: '+String(e.reason&&(e.reason.stack||e.reason.message)||e.reason)));
      const ce=console.error;console.error=(...a)=>{__errs.push('console.error: '+a.map(x=>x&&x.stack||String(x)).join(' '));ce(...a)};
      window.__warns=[];const cw=console.warn;console.warn=(...a)=>{if(String(a[0]).startsWith('[paint'))__warns.push(a.map(x=>x&&x.stack||String(x)).join(' '));cw(...a)};""")
def js(s, *a): return d.execute_script(s, *a)
def ajs(s, *a, t=120):
    """Runs async code: the script gets `done` and must call it (await-able code: ajs('(async()=>{...})().then(done, e=>done(String(e)))'))."""
    d.set_script_timeout(t)
    return d.execute_async_script('const done = arguments[arguments.length - 1];' + s, *a)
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
T.lp = (x, y, li) => { const a = T.app, l = a.doc.layers[li ?? a.active]; if (!l) return [0, 0, 0, 0]; const X = Math.floor(x) - l.x, Y = Math.floor(y) - l.y; if (X < 0 || Y < 0 || X >= l.width || Y >= l.height) return [0, 0, 0, 0]; const o = (Y * l.width + X) * 4; return Array.from(l.data.subarray(o, o + 4)); };
T.topDlg = () => { const l = [...document.querySelectorAll('#dlg-paint dialog.pt-dlg')].filter(x => x.open); return l[l.length - 1] || null; };
T.dlgTitle = () => T.topDlg()?.getAttribute('aria-label') || null;
T.btn = text => { const dlg = T.topDlg(); if (!dlg) return false; const b = [...dlg.querySelectorAll('button')].find(x => x.textContent.trim() === text && !x.disabled); if (!b) return false; b.click(); return true; };
T.field = (label, value) => { const dlg = T.topDlg(); const i = [...dlg.querySelectorAll('input,select,textarea')].find(x => x.getAttribute('aria-label') === label && x.type !== 'range'); if (!i) return false; if (i.type === 'checkbox') i.checked = !!value; else i.value = String(value); i.dispatchEvent(new Event('input', { bubbles: true })); i.dispatchEvent(new Event('change', { bubbles: true })); return true; };
T.status = () => document.querySelector('#dlg-paint .pt-s-msg')?.textContent || '';
T.state = () => { const a = T.app, d = a.doc; return { w: d.width, h: d.height, layers: d.layers.length, names: d.layers.map(l => l.name), active: a.active, sel: !!a.sel, tool: a.toolId, steps: a.history.steps.length, index: a.history.index, dirty: a.dirty, file: a.fileName, ext: Object.keys(d.ext || {}) }; };
T.useWaitingPicker = () => { if (T.pickerHooked) return; T.pickerHooked = true; const orig = HTMLInputElement.prototype.click; HTMLInputElement.prototype.click = function () { if (this.type === 'file' && this.closest('#dlg-paint')) { this.dataset.waiting = '1'; return; } return orig.call(this); }; };
// A picture as a new document: data = RGBA array (plain numbers), w x h
T.setPicture = (w, h, data, name = 'test.png') => { const a = T.app; a.openDoc({ width: w, height: h, resolution: 96, layers: [{ name: 'Background', x: 0, y: 0, width: w, height: h, data: new Uint8ClampedArray(data), opacity: 1, visible: true, blend: 'normal' }] }, name); return [a.doc.width, a.doc.height]; };
T.layerData = (li) => { const l = T.app.doc.layers[li ?? T.app.active]; return [l.width, l.height, Array.from(l.data)]; };
// Opens a File through Paint's own reader path (the format features included), as File > Open does
T.openBytes = async (b64, name, type = '') => { const bin = atob(b64), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); await T.app.openFile(new File([u], name, { type })); return T.state(); };
// Encodes the picture with Paint's save path (feature formats included) without the save window: { b64, ext, notes }
T.encodeB64 = async (ext, o = {}) => { const m = await import(new URL('visual-viewers/paint/paint-files.mjs?v=0', location.href).href); const r = await m.encode(T.app, ext, { quality: 0.92, ...o }); if (!r) return null; const u = new Uint8Array(await r.blob.arrayBuffer()); let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return { b64: btoa(s), ext: r.ext || ext, notes: r.notes || [], type: r.blob.type }; };
T.fitDlg = () => { const x = T.topDlg(); if (!x) return null; const r = x.getBoundingClientRect();
  const bs = [...x.querySelectorAll('.pt-dlg-actions button')];
  const vis = bs.length > 0 && bs.every(b => { const q = b.getBoundingClientRect(), cx = q.left + q.width / 2, cy = q.top + q.height / 2, e = document.elementFromPoint(cx, cy); return q.width > 0 && cx >= 0 && cx <= innerWidth && cy >= 0 && cy <= innerHeight && (e === b || b.contains(e)); });
  return [r.left >= -1 && r.right <= innerWidth + 1 && r.top >= -1 && r.bottom <= innerHeight + 1, vis, [Math.round(r.left), Math.round(r.right), Math.round(r.top), Math.round(r.bottom)]]; };
"""
def install_helpers():
    js(HELPERS)
    ok = d.execute_async_script("const done = arguments[arguments.length - 1]; hmpPaint.open().then(a => { window.__T.app = a && a.app; done(!!(a && a.app)); }, e => done(String(e)))")
    js("__T.useWaitingPicker()")
    return ok
def st(): return js('return __T.state()')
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
def close_dialogs(): js("for(const x of [...document.querySelectorAll('#dlg-paint dialog.pt-dlg')])if(x.open){const b=x.querySelector('.pt-dlg-x');b&&b.click()}"); no_dlg(5)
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
def open_bytes(data, name, type_=''):
    """Opens bytes as a file through Paint's reader path (as File > Open does). Returns the state afterwards."""
    return ajs("__T.openBytes(arguments[0], arguments[1], arguments[2]).then(done, e => done('ERR ' + (e && e.message || e)))", base64.b64encode(data).decode(), name, type_)
def encode_file(ext, **o):
    """The picture as a file of type ext through Paint's save path, without the save window: (bytes, ext, notes) or None."""
    r = ajs("__T.encodeB64(arguments[0], arguments[1]).then(done, e => done('ERR ' + (e && e.message || e)))", ext, o)
    if r is None or isinstance(r, str): return r
    return base64.b64decode(r['b64']), r['ext'], r['notes']
def phone_fit(name):
    f = js('return __T.fitDlg()'); return check('phone: ' + name + ' fits and its buttons can be pressed', bool(f and f[0] and f[1]), str(f))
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
def open_paint():
    d.find_element(By.CSS_SELECTOR, 'details.menu > summary').click(); time.sleep(.3)
    d.find_element(By.CSS_SELECTOR, '#tools-group > summary').click(); time.sleep(.3)
    d.find_element(By.ID, 'tool-paint').click()
    ok = wait(lambda: js("return !!document.querySelector('#dlg-paint .pt-app') && document.getElementById('dlg-paint').open"), 30)
    return ok and install_helpers() is True

# ---- small file makers (independent of the code under test) ----
def png_bytes(w, h, rows, color_type=6, depth=8, chunks=()):
    """A PNG from raw rows (bytes per row without the filter byte); chunks: [(b'iCCP', data), ...] put before IDAT."""
    def chunk(t, b): return struct.pack('>I', len(b)) + t + b + struct.pack('>I', zlib.crc32(t + b) & 0xffffffff)
    raw = b''.join(b'\0' + r for r in rows)
    return b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, depth, color_type, 0, 0, 0)) + b''.join(chunk(t, b) for t, b in chunks) + chunk(b'IDAT', zlib.compress(raw, 9)) + chunk(b'IEND', b'')

PARTS = []
ONLY = set(filter(None, os.environ.get('PAINT_ONLY', '').split(',')))
def part(name, width=1280):
    """Registers a part: fn runs with Paint open at that width (1280: 1280x800; 390: phone)."""
    def reg(fn): PARTS.append((name, width, fn)); return fn
    return reg

# =====================================================================================================================
# The parts of group E. Each opens or makes what it needs; Paint is open (and __T installed) when a part starts.
# =====================================================================================================================

@part('start')
def _():
    check('test hooks ready', True)

def picture(w, h, fn, name='test.png'):
    """A new document from fn(x, y) -> [r, g, b, a]."""
    data = []
    for y in range(h):
        for x in range(w): data += fn(x, y)
    return js('return __T.setPicture(arguments[0], arguments[1], arguments[2], arguments[3])', w, h, data, name)
def visible_rows():
    """Labels of the setting rows that show in the top dialog."""
    return js("""const d = __T.topDlg(); if (!d) return null; const b = d.querySelector('.pt-params'); if (!b) return null;
      return [...b.children].filter(r => getComputedStyle(r).display !== 'none').map(r => (r.querySelector('.pt-label')?.textContent || r.textContent || '').trim())""")
def overlay_px(x, y):
    """The overlay canvas pixel over picture point x, y (the proof is drawn there)."""
    return js("const v = __T.app.view, o = v.ov.getContext('2d').getImageData(Math.round(v.sx(arguments[0])), Math.round(v.sy(arguments[1])), 1, 1).data; return Array.from(o)", x, y)

@part('colour to alpha')
def _():
    picture(40, 30, lambda x, y: [255, 255, 255, 255] if x < 20 else [40, 120, 200, 255])
    menu('Adjustments', 'Colour to alpha…')
    check('Colour to alpha window opens', dlg_wait('Colour to alpha'))
    check('Colour to alpha has GIMP\'s settings', visible_rows() == ['Colour', 'Transparency threshold', 'Opacity threshold'], str(visible_rows()))
    shot('e-colour-to-alpha-1280', 'Adjustments > Colour to alpha: colour, transparency and opacity thresholds, live preview')
    dlg_btn('OK'); no_dlg(); idle()
    check('white became transparent', js('return __T.lp(5, 5)') == [255, 255, 255, 0], str(js('return __T.lp(5, 5)')))
    check('blue stays (partly) as it looks on white', js('return __T.lp(30, 5)') == [0, 95, 190, 215], str(js('return __T.lp(30, 5)')))

@part('colour to alpha', 390)
def _():
    picture(40, 30, lambda x, y: [255, 255, 255, 255] if x < 20 else [40, 120, 200, 255])
    menu('Adjustments', 'Colour to alpha…')
    check('phone: Colour to alpha opens', dlg_wait('Colour to alpha'))
    phone_fit('Colour to alpha'); shot('e-colour-to-alpha-390', 'Colour to alpha at phone width')

@part('selective colour')
def _():
    picture(30, 20, lambda x, y: [180, 100, 50, 255])
    menu('Adjustments', 'Selective colour…')
    check('Selective colour window opens', dlg_wait('Selective colour'))
    rows = visible_rows()
    check('only the four sliders of the chosen colour show', rows == ['Colours', 'Reds: Cyan', 'Reds: Magenta', 'Reds: Yellow', 'Reds: Black', 'Method'], str(rows))
    dlg_field('Colours', 'neutrals'); time.sleep(.3)
    rows = visible_rows()
    check('another colour shows its own sliders', rows[1:5] == ['Neutrals: Cyan', 'Neutrals: Magenta', 'Neutrals: Yellow', 'Neutrals: Black'], str(rows))
    dlg_field('Colours', 'reds'); dlg_field('Reds: Cyan', 60); dlg_field('Method', 'absolute'); time.sleep(.5)
    shot('e-selective-colour-1280', 'Adjustments > Selective colour: Colours, four sliders, Method (Reds, cyan +60%, absolute)')
    dlg_btn('OK'); no_dlg(); idle()
    check('cyan +60% in the reds takes 48 from red (Photoshop)', js('return __T.lp(3, 3)') == [132, 100, 50, 255], str(js('return __T.lp(3, 3)')))

@part('selective colour', 390)
def _():
    picture(30, 20, lambda x, y: [180, 100, 50, 255])
    menu('Adjustments', 'Selective colour…')
    check('phone: Selective colour opens', dlg_wait('Selective colour'))
    phone_fit('Selective colour'); shot('e-selective-colour-390', 'Selective colour at phone width')

@part('colour modes')
def _():
    picture(48, 32, lambda x, y: [255, 0, 0, 255] if x < 16 else [0, 0, 255, 255] if x < 32 else [10, 200, 30, 255])
    js("__T.app.shell.closeMenus()")
    d.find_element(By.CSS_SELECTOR, '#dlg-paint .pt-menubtn[data-menu="Image"]').click(); time.sleep(.3)
    js("""const ms = [...document.querySelectorAll('#dlg-paint .pt-menu')], m = ms[ms.length - 1]; [...m.querySelectorAll(':scope > .pt-mi')].find(b => (b.querySelector('.pt-mlabel')?.textContent || '').trim() === 'Mode')?.click()""")
    time.sleep(.4); shot('e-mode-menu-1280', 'Image > Mode: RGB colour (ticked), Grayscale, Indexed colour, Lab colour, CMYK colour')
    js("__T.app.shell.closeMenus()")
    menu('Image', 'Mode', 'Grayscale'); idle()
    check('Grayscale: GIMP 2.10 grays (red 130, blue 70, green 173)', [js('return __T.lp(2, 2)'), js('return __T.lp(20, 2)'), js('return __T.lp(40, 2)')] == [[130, 130, 130, 255], [70, 70, 70, 255], [173, 173, 173, 255]], str([js('return __T.lp(2, 2)'), js('return __T.lp(20, 2)'), js('return __T.lp(40, 2)')]))
    check('the mode is kept with the picture', js("return __T.app.doc.ext?.['colour.mode']?.mode") == 'gray')
    js('__T.app.undo()'); idle()
    check('Undo brings the colours back', js('return __T.lp(2, 2)') == [255, 0, 0, 255])
    menu('Image', 'Mode', 'Indexed colour…')
    check('Indexed colour window opens', dlg_wait('Indexed colour'))
    shot('e-indexed-1280', 'Image > Mode > Indexed colour: palette, number of colours, dithering')
    dlg_field('Palette', 'web-safe'); dlg_field('Dithering', 'none'); dlg_btn('Convert'); no_dlg(); idle()
    px = js('return __T.lp(40, 2)')
    check('Indexed (web-safe, no dithering): colours on the 216-colour grid', all(v % 51 == 0 for v in px[:3]), str(px))
    check('the palette is kept for saving', js("return __T.app.doc.ext?.['colour.mode']?.palette?.length") == 216)
    js('__T.app.undo()'); idle()
    menu('Image', 'Mode', 'CMYK colour…')
    check('CMYK colour window opens', dlg_wait('CMYK colour'))
    shot('e-cmyk-1280', 'Image > Mode > CMYK colour: profile (Coated FOGRA39 or loaded), rendering intent, black point compensation')
    dlg_btn('OK'); no_dlg(); idle()
    ok = wait(lambda: overlay_px(24, 16)[3] == 255, 20)
    blue = overlay_px(24, 16)
    check('CMYK proof: pure blue shows as it prints (duller)', ok and blue[2] < 235 and blue[0] > 30, str(blue))
    shot('e-cmyk-proof-1280', 'CMYK colour with proof colours on: red, blue and green as Coated FOGRA39 prints them')
    menu('View', 'Gamut warning')
    check('Gamut warning: blue cannot be printed, it turns grey', wait(lambda: overlay_px(24, 16)[:3] == [128, 128, 128], 20), str(overlay_px(24, 16)))
    shot('e-gamut-1280', 'View > Gamut warning: colours outside the CMYK profile in grey')
    menu('View', 'Gamut warning'); menu('View', 'Proof setup…')
    check('Proof setup window opens', dlg_wait('Proof setup'))
    shot('e-proof-setup-1280', 'View > Proof setup: proof with CMYK printing or 8-bit Lab')
    dlg_btn('Cancel'); no_dlg()
    menu('Image', 'Mode', 'RGB colour'); idle()
    check('RGB colour: the proof goes away', wait(lambda: overlay_px(24, 16)[3] == 0, 10), str(overlay_px(24, 16)))
    menu('File', 'Image properties…')
    check('Image properties opens', dlg_wait('Image properties'))
    info = js("return document.querySelector('#dlg-paint .pt-colour-info')?.textContent || ''")
    check('Image properties tells the colour mode', 'Colour mode: RGB colour' in info, info)
    shot('e-properties-1280', 'Image properties with the colour mode line')

@part('colour modes', 390)
def _():
    picture(48, 32, lambda x, y: [255, 0, 0, 255] if x < 16 else [0, 0, 255, 255])
    menu('Image', 'Mode', 'Indexed colour…')
    check('phone: Indexed colour opens', dlg_wait('Indexed colour')); phone_fit('Indexed colour'); shot('e-indexed-390', 'Indexed colour at phone width'); close_dialogs()
    menu('Image', 'Mode', 'CMYK colour…')
    check('phone: CMYK colour opens', dlg_wait('CMYK colour')); phone_fit('CMYK colour'); shot('e-cmyk-390', 'CMYK colour at phone width'); close_dialogs()
    menu('View', 'Proof setup…')
    check('phone: Proof setup opens', dlg_wait('Proof setup')); phone_fit('Proof setup'); shot('e-proof-setup-390', 'Proof setup at phone width')

@part('xcf')
def _():
    # GIMP XCF save (checklist 213): a layered picture made here is saved as a GIMP picture through the Save as window (and
    # through Paint's save path), then opened again with the same layers
    js("""const a = __T.app, L = (name, x, y, w, h, c, o = {}) => { const d = new Uint8ClampedArray(w * h * 4); for (let i = 0; i < w * h; i++) d.set([c[0], (c[1] + (i % w) * 3) & 255, c[2], c[3] ?? 255], i * 4); return { name, x, y, width: w, height: h, data: d, opacity: 1, visible: true, blend: 'normal', ...o }; };
      a.openDoc({ width: 64, height: 48, resolution: 150, layers: [
        L('Background', 0, 0, 64, 48, [255, 255, 255]),
        L('Sticker ñ 日本', -6, 4, 30, 20, [250, 20, 20, 200], { opacity: 0.6, blend: 'multiply', group: ['Folder'] }),
        L('Inner', 20, 10, 16, 14, [10, 120, 40], { blend: 'screen', group: ['Folder', 'Nested'], mask: { x: 18, y: 9, width: 20, height: 16, data: Uint8Array.from({ length: 320 }, (_, i) => (i % 20) * 12), enabled: true } }),
        L('Locked, hidden', 5, 5, 8, 8, [0, 0, 200], { visible: false, locked: true }),
        L('Hue', 40, 20, 10, 10, [0, 100, 200], { blend: 'hue' }),
      ] }, 'layers.png'); return a.doc.layers.length""")
    LAYERS = "return __T.app.doc.layers.map(l => [l.name, (l.group || []).join('/'), l.x, l.y, l.width, l.height, l.blend, Math.round(l.opacity * 100), l.visible, !!l.locked, l.mask ? [l.mask.x, l.mask.y, l.mask.width, l.mask.height, l.mask.enabled, Array.from(l.mask.data.subarray(0, 6))] : null, Array.from(l.data.subarray(0, 8))])"
    before = js(LAYERS)
    # what comes back: the same, except that GIMP masks have their layer's box (Inner's 20x16 mask is cut to 16x14)
    want = [x[:10] + [[20, 10, 16, 14, True, [24, 36, 48, 60, 72, 84]] if x[0] == 'Inner' else x[10], x[11]] for x in before]
    menu('File', 'Save as…')
    check('Save as window opens', dlg_wait('Save as'))
    opts = js("return [...__T.topDlg().querySelectorAll('select[aria-label=\"File type\"] option')].map(o => o.textContent)")
    check('Save as lists "GIMP picture (keeps layers) (.xcf)"', 'GIMP picture (keeps layers) (.xcf)' in opts, str(opts))
    dlg_field('File type', 'xcf'); dlg_field('File name', 'layers')
    hint = js("return __T.topDlg().querySelector('.pt-hint')?.textContent || ''")
    check('choosing it says that every layer is kept', 'Keeps every layer' in hint, hint)
    dlg_btn('Save'); no_dlg(); idle()
    f = downloaded('layers', 'xcf')
    data = f.read_bytes() if f else b''
    check('Save as GIMP picture downloads layers.xcf (an XCF file, version 10)', data[:14] == b'gimp xcf v010\0', str(f) + ' ' + repr(data[:14]))
    status = js('return __T.status()')
    check('the status bar says it was saved, with the one note (GIMP mixes Hue a little differently)', status.startswith('Saved layers.xcf') and 'Hue mode a little differently' in status, status)
    r = encode_file('xcf')
    check('Paint\'s save path makes the same file', isinstance(r, tuple) and r[0] == data and r[1] == 'xcf', str(r)[:200])
    open_bytes(data, 'layers.xcf'); idle()
    after = js(LAYERS)
    check('the GIMP picture opens again with the same layers (names, folders, offsets, sizes, modes, opacity, visibility, lock, mask, pixels)', after == want, json.dumps(after, ensure_ascii=False)[:900])
    check('opened as layers.xcf at 150 dpi', js('return [__T.app.fileName, __T.app.doc.resolution]') == ['layers.xcf', 150], str(js('return [__T.app.fileName, __T.app.doc.resolution]')))

E_HELPERS = r"""
window.__E = window.__E || (() => {
  const base = new URL('visual-viewers/paint/', location.href).href, mod = p => import(base + p + '?v=0'), E = {};
  E.b64 = u => { let s = ''; for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode.apply(null, u.subarray(i, i + 8192)); return btoa(s); };
  E.unb64 = b => Uint8Array.from(atob(b), c => c.charCodeAt(0));
  E.mod = mod;
  E.adobe = async () => { const i = await mod('ext/colour/icc.mjs'); return i.buildProfile({ desc: 'Adobe RGB (1998) compatible', primaries: i.ADOBE_RGB, gamma: i.ADOBE_GAMMA }); };
  E.open = async (bytes, name, type = '') => { await __T.app.openFile(new File([bytes], name, { type })); return __T.state(); };
  // a JPEG of w x h drawn by fill(ctx), with metadata { icc, exif, xmp } put in
  E.jpeg = async (w, h, fill, meta) => { const c = document.createElement('canvas'); c.width = w; c.height = h; fill(c.getContext('2d')); const b = await new Promise(r => c.toBlob(r, 'image/jpeg', 1)); const u = new Uint8Array(await b.arrayBuffer()); return meta ? (await mod('ext/files/jpeg-meta.mjs')).writeJpegMeta(u, meta) : u; };
  E.raw = async (bytes, type) => { const bmp = await createImageBitmap(new Blob([bytes], { type }), { colorSpaceConversion: 'none' }); const c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height; const g = c.getContext('2d'); g.drawImage(bmp, 0, 0); return g.getImageData(0, 0, c.width, c.height).data; };
  // Paint's save path for type ext, left running (its options window may come): E.done, E.res { b64, ext, notes }
  E.start = ext => { E.done = false; E.res = null; mod('paint-files.mjs').then(m => m.encode(__T.app, ext, { quality: 0.92 })).then(async r => { E.res = r ? { b64: E.b64(new Uint8Array(await r.blob.arrayBuffer())), ext: r.ext || ext, notes: r.notes || [] } : null; E.done = true; }, e => { E.res = 'ERR ' + (e && e.message || e); E.done = true; }); return true; };
  return E;
})();
"""
def install_e(): js(E_HELPERS)
def save_through(ext, answers=None, title=None, shot_name=None, what=''):
    """Paint's save path for ext; answers the options window (if any) with answers {label: value}. -> (bytes, notes, asked)"""
    js('__E.start(arguments[0])', ext)
    asked = wait(lambda: js('return __E.done') or js('return __T.dlgTitle()') == title, 30) and js('return __T.dlgTitle()') == title if title else False
    if asked:
        for k, v in (answers or {}).items(): dlg_field(k, v)
        if shot_name: shot(shot_name, what)
        dlg_btn('Save')
    wait(lambda: js('return __E.done'), 60)
    r = js('return __E.res')
    if not r or isinstance(r, str): return None, [str(r)], asked
    return base64.b64decode(r['b64']), r['notes'], asked

@part('open with colour profiles')
def _():
    install_e()
    # a synthetic Adobe RGB PNG: the same colours as LittleCMS 2.17 (Pillow)
    r = ajs("""(async () => { const icc = await __E.adobe(), png = await (await __E.mod('ext/files/png-codec.mjs')).encodePng({ width: 5, height: 1, colorType: 2, depth: 8, samples: Uint8Array.of(0, 0, 128, 0, 128, 0, 0, 37, 0, 0, 0, 255, 255, 255, 255), chunks: { iccp: { name: 'Adobe RGB', profile: icc } } });
      await __E.open(png, 'adobe.png', 'image/png'); return [0, 1, 2, 3, 4].map(x => __T.lp(x, 0).slice(0, 3)); })().then(done, e => done('ERR ' + e.message))""")
    check('Adobe RGB PNG opens in sRGB exactly as LittleCMS converts it', r == [[0, 0, 132], [0, 129, 0], [0, 32, 0], [0, 0, 255], [255, 255, 255]], str(r))
    check('a note says the colours were converted', 'Adobe RGB' in js('return __T.status()'), js('return __T.status()'))
    # a synthetic Adobe RGB JPEG: the browser decodes the samples, Little CMS converts them
    r = ajs("""(async () => { const icc = await __E.adobe(), fill = g => { g.fillStyle = 'rgb(20,180,40)'; g.fillRect(0, 0, 16, 16); g.fillStyle = 'rgb(200,120,60)'; g.fillRect(16, 0, 16, 16); };
      const jpg = await __E.jpeg(32, 16, fill, { icc }), raw = await __E.raw(jpg, 'image/jpeg');
      const cms = await __E.mod('ext/colour/cms.mjs'), want = (await cms.toSrgb8({ samples: Uint8Array.of(raw[(8 * 32 + 8) * 4], raw[(8 * 32 + 8) * 4 + 1], raw[(8 * 32 + 8) * 4 + 2], raw[(8 * 32 + 24) * 4], raw[(8 * 32 + 24) * 4 + 1], raw[(8 * 32 + 24) * 4 + 2]), width: 2, height: 1, space: 'rgb', icc })).data;
      const pr = await (await __E.mod('ext/files/raster-open.mjs')).probe('jpeg');
      await __E.open(jpg, 'adobe.jpg', 'image/jpeg');
      return { probe: pr, raw: [Array.from(raw.slice((8 * 32 + 8) * 4, (8 * 32 + 8) * 4 + 3)), Array.from(raw.slice((8 * 32 + 24) * 4, (8 * 32 + 24) * 4 + 3))], want: [Array.from(want.slice(0, 3)), Array.from(want.slice(4, 7))], got: [__T.lp(8, 8).slice(0, 3), __T.lp(24, 8).slice(0, 3)], src: __T.app.doc.ext['files.source'].profile }; })().then(done, e => done('ERR ' + e.message))""")
    print('  JPEG probe and pixels:', r)
    ok = isinstance(r, dict)
    check('this browser leaves JPEG colours alone when asked (colorSpaceConversion none)', ok and r['probe']['raw'], str(r))
    check('Adobe RGB JPEG: Paint shows the Little CMS colours of the decoded samples', ok and r['got'] == r['want'], str(r))
    check('and they differ from the raw samples (the conversion really happened)', ok and r['got'][0] != r['raw'][0], str(r))
    check('the document knows the profile', ok and r['src'] == 'Adobe RGB (1998) compatible')
    # EXIF orientation 6: the picture is turned upright
    r = ajs("""(async () => { const ex = await __E.mod('ext/files/exif.mjs'), exif = ex.buildExif({ ifd0: [{ tag: ex.TAG.Orientation, type: 3, value: [6] }] });
      const jpg = await __E.jpeg(32, 16, g => { g.fillStyle = '#f00'; g.fillRect(0, 0, 16, 16); g.fillStyle = '#00f'; g.fillRect(16, 0, 16, 16); }, { exif });
      await __E.open(jpg, 'turned.jpg', 'image/jpeg'); const s = __T.state(); return [s.w, s.h, __T.lp(8, 4), __T.lp(8, 28)]; })().then(done, e => done('ERR ' + e.message))""")
    ok = isinstance(r, list) and r[0] == 16 and r[1] == 32
    check('EXIF orientation 6: opened upright (16 x 32, red on top)', ok and r[2][0] > 200 and r[2][2] < 60 and r[3][2] > 200, str(r))

@part('save with metadata and profiles')
def _():
    install_e()
    r = ajs("""(async () => { const ex = await __E.mod('ext/files/exif.mjs'), exif = ex.buildExif({ ifd0: [{ tag: ex.TAG.Make, type: 2, value: 'TestCam' }], gps: [{ tag: 1, type: 2, value: 'N' }, { tag: 2, type: 5, value: [37, 1, 30, 1, 0, 1] }, { tag: 3, type: 2, value: 'E' }, { tag: 4, type: 5, value: [127, 1, 0, 1, 0, 1] }] });
      const jpg = await __E.jpeg(40, 30, g => { g.fillStyle = '#3a7'; g.fillRect(0, 0, 40, 30); }, { exif }); await __E.open(jpg, 'photo.jpg', 'image/jpeg'); return __T.status(); })().then(done, e => done('ERR ' + e.message))""")
    check('a photo with a location says so when it opens', 'where it was taken' in str(r), str(r))
    data, notes, asked = save_through('jpg', title='JPEG options', shot_name='e-jpeg-options-1280', what='JPEG options: camera details kept without the location (default)')
    check('JPEG options window asks about the camera details', asked)
    meta = ajs("""(async () => { const jm = await __E.mod('ext/files/jpeg-meta.mjs'), ex = await __E.mod('ext/files/exif.mjs'), icc = await __E.mod('ext/colour/icc.mjs'); const m = jm.readJpegMeta(__E.unb64(arguments[0])); const e = m.exif ? ex.parseExif(m.exif) : null; return { make: e && e.make, gps: e && e.hasGps, icc: m.icc ? icc.parseIcc(m.icc).desc : null }; })().then(done, e => done('ERR ' + e.message))""", base64.b64encode(data or b'').decode())
    check('saved JPEG: camera kept, location left out, sRGB profile embedded', meta == {'make': 'TestCam', 'gps': False, 'icc': 'sRGB IEC61966-2.1'}, str(meta))
    data, notes, asked = save_through('jpg', title='JPEG options')
    check('the next save of the same picture does not ask again', not asked and data is not None)
    # 16-bit PNG: Image properties tells it, and Save writes the 16-bit values back
    r = ajs("""(async () => { const pc = await __E.mod('ext/files/png-codec.mjs'), W = 64, H = 16, s = new Uint16Array(W * H * 3); for (let i = 0; i < s.length; i++) s[i] = (i * 2741) % 65536;
      __E.s16 = s; const png = await pc.encodePng({ width: W, height: H, colorType: 2, depth: 16, samples: s }); await __E.open(png, 'deep.png', 'image/png'); return __T.state(); })().then(done, e => done('ERR ' + e.message))""")
    menu('Image', 'Image properties…'); dlg_wait('Image properties')
    info = js("return document.querySelector('#dlg-paint .pt-colour-info')?.textContent || ''")
    check('Image properties: "16-bit file"', 'File: 16-bit RGB' in info and '16-bit file' in info, info)
    shot('e-properties-16bit-1280', 'Image properties of a 16-bit PNG: file depth and what Save can keep')
    close_dialogs()
    data, notes, asked = save_through('png', title='PNG options', shot_name='e-png-options-1280', what='PNG options for a 16-bit picture: colour depth')
    check('PNG options asks about the colour depth', asked)
    same = ajs("""(async () => { const pc = await __E.mod('ext/files/png-codec.mjs'), d = await pc.decodePng(__E.unb64(arguments[0])); return [d.depth, d.colorType, d.samples.every((v, i) => v === __E.s16[i])]; })().then(done, e => done('ERR ' + e.message))""", base64.b64encode(data or b'').decode())
    check('saved 16-bit PNG: every 16-bit value is the file\'s own', same == [16, 2, True], str(same))
    # palette PNG opens in Indexed colour and is saved as a palette PNG
    r = ajs("""(async () => { const pc = await __E.mod('ext/files/png-codec.mjs'); const png = await pc.encodePng({ width: 4, height: 2, colorType: 3, depth: 8, palette: Uint8Array.of(255, 0, 0, 0, 128, 255, 250, 250, 250), samples: Uint8Array.of(0, 1, 2, 0, 1, 1, 2, 2) });
      await __E.open(png, 'pal.png', 'image/png'); return __T.app.doc.ext['colour.mode']; })().then(done, e => done('ERR ' + e.message))""")
    check('palette PNG opens in Indexed colour', isinstance(r, dict) and r.get('mode') == 'indexed' and len(r.get('palette', [])) == 3, str(r))
    data, notes, asked = save_through('png', title='PNG options')
    pal = ajs("""(async () => { const pc = await __E.mod('ext/files/png-codec.mjs'), d = await pc.decodePng(__E.unb64(arguments[0])); return [d.colorType, d.depth, Array.from(d.palette || [])]; })().then(done, e => done('ERR ' + e.message))""", base64.b64encode(data or b'').decode())
    check('saved again as a palette PNG with its 3 colours', isinstance(pal, list) and pal[0] == 3 and sorted(map(tuple, [pal[2][i:i + 3] for i in range(0, 9, 3)])) == sorted([(255, 0, 0), (0, 128, 255), (250, 250, 250)]), str(pal))
    # Indexed colour saved as GIF keeps the exact colours
    picture(32, 16, lambda x, y: [255, 128, 0, 255] if x < 16 else [20, 40, 200, 255])
    menu('Image', 'Mode', 'Indexed colour…'); dlg_wait('Indexed colour'); dlg_field('Palette', 'from picture'); dlg_btn('Convert'); no_dlg(); idle()
    data, notes, asked = save_through('gif')
    gif = ajs("""(async () => { const bmp = await createImageBitmap(new Blob([__E.unb64(arguments[0])], { type: 'image/gif' })); const c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height; const g = c.getContext('2d'); g.drawImage(bmp, 0, 0); const d = g.getImageData(0, 0, c.width, c.height).data; return [Array.from(d.slice(0, 4)), Array.from(d.slice(20 * 4, 20 * 4 + 4))]; })().then(done, e => done('ERR ' + e.message))""", base64.b64encode(data or b'').decode())
    check('Indexed colour as GIF: the exact colours (no dithering)', gif == [[255, 128, 0, 255], [20, 40, 200, 255]], str(gif))

@part('tiff')
def _():
    install_e()
    # a CMYK TIFF without a profile: opens in CMYK colour mode (Coated FOGRA39) and is saved as CMYK with the same inks
    r = ajs("""(async () => { const tc = await __E.mod('ext/files/tiff-codec.mjs'), ink = new Uint8Array(32 * 16 * 4); for (let i = 0; i < 32 * 16; i++) ink.set(i % 32 < 16 ? [255, 0, 0, 0] : [0, 0, 0, 255], i * 4);
      __E.ink = ink; await __E.open(await tc.writeTiff({ width: 32, height: 16, photometric: 'cmyk', bits: 8, samples: ink }), 'print.tif', 'image/tiff');
      return [__T.app.doc.ext['colour.mode'], __T.lp(4, 4), __T.lp(20, 4)]; })().then(done, e => done('ERR ' + e.message))""")
    ok = isinstance(r, list)
    check('CMYK TIFF opens in CMYK colour mode with Coated FOGRA39', ok and r[0].get('mode') == 'cmyk' and r[0]['cmyk']['name'] == 'Coated FOGRA39', str(r))
    check('cyan ink shows as FOGRA39 cyan, black ink as near black', ok and abs(r[1][0] - 0) <= 1 and abs(r[1][1] - 159) <= 1 and abs(r[1][2] - 227) <= 1 and max(r[2][:3]) < 50, str(r))
    data, notes, asked = save_through('tif', title='TIFF options', shot_name='e-tiff-options-1280', what='TIFF options for a CMYK picture: CMYK (for printing) or RGB')
    check('TIFF options asks CMYK or RGB', asked)
    back = ajs("""(async () => { const tc = await __E.mod('ext/files/tiff-codec.mjs'), t = await tc.readTiff(__E.unb64(arguments[0])); return [t.photometric, t.bits, t.samples.every((v, i) => v === __E.ink[i])]; })().then(done, e => done('ERR ' + e.message))""", base64.b64encode(data or b'').decode())
    check('saved CMYK TIFF has the very same inks', back == ['cmyk', 8, True], str(back))
    # a 16-bit gray TIFF comes back exactly
    r = ajs("""(async () => { const tc = await __E.mod('ext/files/tiff-codec.mjs'), s = new Uint16Array(48 * 8).map((v, i) => (i * 1009) % 65536); __E.g16 = s;
      await __E.open(await tc.writeTiff({ width: 48, height: 8, photometric: 'gray', bits: 16, samples: s }), 'gray16.tif', 'image/tiff'); return __T.app.doc.ext['colour.mode']; })().then(done, e => done('ERR ' + e.message))""")
    check('16-bit gray TIFF opens in Grayscale mode', isinstance(r, dict) and r.get('mode') == 'gray', str(r))
    data, notes, asked = save_through('tif', title='TIFF options')
    back = ajs("""(async () => { const tc = await __E.mod('ext/files/tiff-codec.mjs'), t = await tc.readTiff(__E.unb64(arguments[0])); return [t.photometric, t.bits, t.samples.every((v, i) => v === __E.g16[i])]; })().then(done, e => done('ERR ' + e.message))""", base64.b64encode(data or b'').decode())
    check('saved again as 16-bit gray TIFF with every value the file\'s own', back == ['gray', 16, True], str(back))

@part('psd and webp')
def _():
    install_e()
    # a CMYK Photoshop file: CMYK colour mode, and saved as CMYK with the very same inks
    r = ajs("""(async () => { const pf = await __E.mod('ext/files/psd-flat.mjs'), ink = new Uint8Array(32 * 16 * 4); for (let i = 0; i < 32 * 16; i++) ink.set(i % 32 < 16 ? [0, 255, 0, 0] : [10, 20, 30, 40], i * 4);
      __E.pink = ink; await __E.open(await pf.writeFlatPsd({ width: 32, height: 16, mode: 'cmyk', bits: 8, samples: ink }), 'print.psd'); return [__T.app.doc.ext['colour.mode'], __T.lp(4, 4)]; })().then(done, e => done('ERR ' + e.message))""")
    check('CMYK Photoshop file opens in CMYK colour mode', isinstance(r, list) and r[0].get('mode') == 'cmyk', str(r))
    data, notes, asked = save_through('psd', title='Photoshop options', shot_name='e-psd-options-1280', what='Photoshop options for a CMYK picture: CMYK flat or RGB with layers')
    check('Photoshop options asks CMYK or RGB', asked)
    back = ajs("""(async () => { const pf = await __E.mod('ext/files/psd-flat.mjs'), c = await pf.readPsdComposite(__E.unb64(arguments[0])), icc = await __E.mod('ext/colour/icc.mjs'); return [c.mode, c.depth, c.samples.every((v, i) => v === __E.pink[i]), icc.parseIcc(c.icc).desc]; })().then(done, e => done('ERR ' + e.message))""", base64.b64encode(data or b'').decode())
    check('saved CMYK Photoshop file: the very same inks, with Coated FOGRA39', isinstance(back, list) and back[:3] == ['cmyk', 8, True] and 'FOGRA39' in back[3], str(back))
    # Paint's own layered Photoshop writer, with the sRGB profile added by the feature: the layers open again
    js("""const a = __T.app, L = (name, c, x) => { const d = new Uint8ClampedArray(20 * 20 * 4); for (let i = 0; i < 400; i++) d.set(c, i * 4); return { name, x, y: 4, width: 20, height: 20, data: d, opacity: 1, visible: true, blend: 'normal' }; };
      a.openDoc({ width: 48, height: 32, layers: [L('Back', [250, 250, 250, 255], 0), L('Red', [220, 30, 30, 255], 20)] }, 'two.png');""")
    data, notes, asked = save_through('psd')
    check('an RGB picture is saved as Photoshop without an options window', not asked and data is not None, str(notes))
    back = ajs("""(async () => { const pf = await __E.mod('ext/files/psd-flat.mjs'), c = await pf.readPsdComposite(__E.unb64(arguments[0])), icc = await __E.mod('ext/colour/icc.mjs'); return [c.mode, icc.parseIcc(c.icc)?.desc]; })().then(done, e => done('ERR ' + e.message))""", base64.b64encode(data or b'').decode())
    check('the Photoshop file has the sRGB profile in it', back == ['rgb', 'sRGB IEC61966-2.1'], str(back))
    open_bytes(data, 'two.psd'); idle()
    lay = js("return __T.app.doc.layers.map(l => [l.name, l.x, l.width])")
    check('and opens again with its two layers', lay == [['Back', 0, 20], ['Red', 20, 20]], str(lay))
    # WebP with a linear-light profile: Little CMS converts the decoded samples; saved again with sRGB
    r = ajs("""(async () => { const i = await __E.mod('ext/colour/icc.mjs'), icc = i.buildProfile({ desc: 'Linear test', primaries: i.SRGB, gamma: 1 });
      const c = document.createElement('canvas'); c.width = 32; c.height = 16; const g = c.getContext('2d'); g.fillStyle = 'rgb(128,128,128)'; g.fillRect(0, 0, 32, 16);
      const b = await new Promise(r => c.toBlob(r, 'image/webp', 1)); if (!b || b.type !== 'image/webp') return 'no webp encoder';
      const webp = (await __E.mod('ext/files/jpeg-meta.mjs')).writeWebpMeta(new Uint8Array(await b.arrayBuffer()), { icc }), raw = await __E.raw(webp, 'image/webp');
      const want = (await (await __E.mod('ext/colour/cms.mjs')).toSrgb8({ samples: Uint8Array.of(raw[0], raw[1], raw[2]), width: 1, height: 1, icc })).data;
      await __E.open(webp, 'linear.webp', 'image/webp'); return { raw: Array.from(raw.slice(0, 3)), want: Array.from(want.slice(0, 3)), got: __T.lp(8, 8).slice(0, 3), profile: __T.app.doc.ext['files.source'].profile }; })().then(done, e => done('ERR ' + e.message))""")
    if r == 'no webp encoder':
        print('  (this Firefox cannot make WebP files; WebP checks skipped)')
    else:
        ok = isinstance(r, dict)
        check('WebP with a linear-light profile: shown as Little CMS converts it (gray 128 becomes about 188)', ok and r['got'] == r['want'] and abs(r['got'][0] - 188) <= 2, str(r))
        check('the document knows the WebP profile', ok and r['profile'] == 'Linear test', str(r))
        data, notes, asked = save_through('webp', title='WebP options')
        meta = ajs("""(async () => { const jm = await __E.mod('ext/files/jpeg-meta.mjs'), icc = await __E.mod('ext/colour/icc.mjs'), m = jm.readWebpMeta(__E.unb64(arguments[0])); return m.icc ? icc.parseIcc(m.icc).desc : null; })().then(done, e => done('ERR ' + e.message))""", base64.b64encode(data or b'').decode())
        check('saved WebP: asked about the profile, sRGB embedded', asked and meta == 'sRGB IEC61966-2.1', f'{asked} {meta}')

# a YCCK JPEG as Photoshop writes CMYK (8 x 8 blocks: cyan, no ink, (30, 60, 90, 20), black ink), made by a flat-block JPEG writer
# and checked with Pillow / libjpeg-turbo; LittleCMS 2.17 gives its inks through Coated FOGRA39 the colours below
E_YCCK = '/9j/7gAOQWRvYmUAZAAAAAAC/9sAQwABAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEB/8AAFAgACAAgBAERAAIRAAMRAAQRAP/EADEAAAEFAQEBAQEBAAAAAAAAAAABAgMEBQYHCAkKCxABAAAAAAAAAAAAAAAAAAAAAP/aAA4EAQACAAMABAAAPwD8X35Tv9AB/fw/mffqw/z/AMP2wfUD53fL78T3y++iH+FO/9k='

@part('cmyk jpeg')
def _():
    install_e()
    r = ajs("""(async () => { const b = __E.unb64(arguments[0]), raw = await __E.raw(b, 'image/jpeg'); await __E.open(b, 'ycck.jpg', 'image/jpeg');
      return { mode: __T.app.doc.ext['colour.mode'], got: [4, 12, 20, 28].map(x => __T.lp(x, 4).slice(0, 3)), browser: Array.from(raw.slice((4 * 32 + 4) * 4, (4 * 32 + 4) * 4 + 3)), status: __T.status() }; })().then(done, e => done('ERR ' + e.message))""", E_YCCK)
    ok = isinstance(r, dict)
    want = [[0, 159, 228], [255, 255, 255], [216, 190, 163], [31, 31, 29]]
    check('YCCK (Photoshop CMYK) JPEG: its inks through Coated FOGRA39, as LittleCMS gives them', ok and all(abs(a - b) <= 1 for g, w in zip(r['got'], want) for a, b in zip(g, w)), str(r))
    check('which is not what the browser itself makes of them (so Paint\'s way ran)', ok and abs(r['browser'][1] - 159) > 20, str(r))
    check('opens in CMYK colour mode, with a note on the missing profile', ok and r['mode'].get('mode') == 'cmyk' and 'no colour profile' in r['status'], str(r))
    jobs = js("const q = [...__T.app.ext.queues.entries()].find(([k]) => k.includes('cmyk-jpeg-worker.mjs')); return q ? q[1].seq : 0")
    check('the JPEG was decoded in a worker (the page stays free)', jobs >= 1, str(jobs))
    data, notes, asked = save_through('tif', title='TIFF options')
    back = ajs("""(async () => { const tc = await __E.mod('ext/files/tiff-codec.mjs'), t = await tc.readTiff(__E.unb64(arguments[0])); return [t.photometric, [4, 12, 20, 28].map(x => Array.from(t.samples.slice((4 * 32 + x) * 4, (4 * 32 + x) * 4 + 4)))]; })().then(done, e => done('ERR ' + e.message))""", base64.b64encode(data or b'').decode())
    check('saved as a CMYK TIFF with the inks of the JPEG', back == ['cmyk', [[254, 0, 0, 0], [0, 0, 0, 0], [30, 59, 89, 20], [0, 0, 0, 255]]], str(back))

# ---- part for test-paint-e.py (byte codecs of checklist 98 / 99 / 100 / 221) ----
TIFF_JPEG_YCC = 'SUkqAIAAAAD/2P/AABEIABAAEAMBEQACEQEDEQH/2gAMAwEAAhEDEQA/APxt8F/CHOwi1+vy1NGsLh3iLbU9b8F/CHGz/RePpXq0ax+68PcQ7anpXgv4Q52f6Lz9K+Vo1j+E+HeIttT1vwX8Ic7CLX6/LXq0ax+78O8Rban/2QANAAABAwABAAAAEAAAAAEBAwABAAAAEAAAAAIBAwADAAAAIgEAAAMBAwABAAAABwAAAAYBAwABAAAABgAAABEBBAABAAAACAAAABUBAwABAAAAAwAAABYBAwABAAAAEAAAABcBBAABAAAAdwAAABwBAwABAAAAAQAAAFsBBwA+AgAAWAEAABICAwACAAAAAQABABQCBQAGAAAAKAEAAAAAAAAIAAgACAAAAAAAAQAAAP8AAAABAAAAgAAAAAEAAAD/AAAAAQAAAIAAAAABAAAA/wAAAAEAAAD/2P/bAEMAAgEBAQEBAgEBAQICAgICBAMCAgICBQQEAwQGBQYGBgUGBgYHCQgGBwkHBgYICwgJCgoKCgoGCAsMCwoMCQoKCv/bAEMBAgICAgICBQMDBQoHBgcKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCv/EAB8AAAEFAQEBAQEBAAAAAAAAAAABAgMEBQYHCAkKC//EALUQAAIBAwMCBAMFBQQEAAABfQECAwAEEQUSITFBBhNRYQcicRQygZGhCCNCscEVUtHwJDNicoIJChYXGBkaJSYnKCkqNDU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6g4SFhoeIiYqSk5SVlpeYmZqio6Slpqeoqaqys7S1tre4ubrCw8TFxsfIycrS09TV1tfY2drh4uPk5ebn6Onq8fLz9PX29/j5+v/EAB8BAAMBAQEBAQEBAQEAAAAAAAABAgMEBQYHCAkKC//EALURAAIBAgQEAwQHBQQEAAECdwABAgMRBAUhMQYSQVEHYXETIjKBCBRCkaGxwQkjM1LwFWJy0QoWJDThJfEXGBkaJicoKSo1Njc4OTpDREVGR0hJSlNUVVZXWFlaY2RlZmdoaWpzdHV2d3h5eoKDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uLj5OXm5+jp6vLz9PX29/j5+v/Z'   # 16 x 16 JPEG-in-TIFF with YCbCr colours made by libtiff (Pillow): r = x*8, g = y*8, b = (x+y)*4

@part('byte codecs')
def _():
    # files/exif.mjs, png-codec.mjs, jpeg-meta.mjs, tiff-codec.mjs, psd-flat.mjs in the browser: what they write still decodes,
    # Firefox uses the metadata they put in (a profile split into 3 JPEG segments, WebP ICCP, PNG iCCP), and the TIFF (with
    # UTIF for JPEG strips) and PSD codecs run here
    install_e()
    r = ajs(r"""(async () => {
      const M = p => __E.mod('ext/files/' + p), out = {};
      const [jm, pc, tc, pf, ex] = await Promise.all(['jpeg-meta.mjs', 'png-codec.mjs', 'tiff-codec.mjs', 'psd-flat.mjs', 'exif.mjs'].map(M));
      out.streams = typeof CompressionStream === 'function' && typeof DecompressionStream === 'function';
      const eq = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
      const pix = async (bytes, type, cs = 'none') => { const bmp = await createImageBitmap(new Blob([bytes], { type }), { colorSpaceConversion: cs }); const c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height; const g = c.getContext('2d'); g.drawImage(bmp, 0, 0); return Array.from(g.getImageData(0, 0, c.width, c.height).data); };
      const made = (type, q, alpha) => new Promise(res => { const c = document.createElement('canvas'); c.width = 48; c.height = 32; const g = c.getContext('2d'), gr = g.createLinearGradient(0, 0, 48, 32); gr.addColorStop(0, '#d02010'); gr.addColorStop(1, '#10a0e0'); g.fillStyle = gr; g.fillRect(0, 0, 48, 32); if (alpha) g.clearRect(0, 0, 16, 32); c.toBlob(async b => res(b && { type: b.type, bytes: new Uint8Array(await b.arrayBuffer()) }), type, q); });
      // a valid profile over 65,519 bytes: Adobe RGB plus a 150 KB private tag
      const grow = (p, extra) => { const dv = new DataView(p.buffer, p.byteOffset, p.byteLength), n = dv.getUint32(128), body = 132 + 12 * n, at = Math.ceil((p.length + 12) / 4) * 4, o = new Uint8Array(at + extra), ov = new DataView(o.buffer);
        o.set(p.subarray(0, 128)); ov.setUint32(128, n + 1);
        for (let i = 0; i < n; i++) { const e = 132 + 12 * i; ov.setUint32(e, dv.getUint32(e)); ov.setUint32(e + 4, dv.getUint32(e + 4) + 12); ov.setUint32(e + 8, dv.getUint32(e + 8)); }
        ov.setUint32(body, 0x7a7a7a7a); ov.setUint32(body + 4, at); ov.setUint32(body + 8, extra); o.set(p.subarray(body), body + 12);
        for (let i = 0; i < extra; i++) o[at + i] = (i * 13) & 255; ov.setUint32(0, o.length); return o; };
      const small = await __E.adobe(), big = grow(small, 150000);
      const exif = ex.buildExif({ ifd0: [{ tag: ex.TAG.Make, type: 2, value: 'TestCam' }] }), xmp = '<x:xmpmeta xmlns:x="adobe:ns:meta/"/>';
      // JPEG
      const jpg = (await made('image/jpeg', 0.95)).bytes, j1 = jm.writeJpegMeta(jpg, { icc: small, exif, xmp }), j3 = jm.writeJpegMeta(jpg, { icc: big, exif, xmp }), m3 = jm.readJpegMeta(j3);
      const p0 = await pix(jpg, 'image/jpeg'), p1 = await pix(j1, 'image/jpeg'), p3 = await pix(j3, 'image/jpeg'), c0 = await pix(jpg, 'image/jpeg', 'default'), c1 = await pix(j1, 'image/jpeg', 'default'), c3 = await pix(j3, 'image/jpeg', 'default');
      out.jpeg = { segments: jm.jpegSegments(j3).segments.filter(s => s.marker === 0xe2).length, read: eq(m3.icc, big) && ex.parseExif(m3.exif).make === 'TestCam' && m3.xmp === xmp,
        same: eq(p0, p1) && eq(p0, p3), untagged: eq(c0, p0), managed: !eq(c1, p1), bigLikeSmall: eq(c1, c3) };
      // WebP (lossy, and with transparency)
      const wf = await made('image/webp', 0.9), wa = await made('image/webp', 0.9, true);
      if (wf && wf.type === 'image/webp') {
        const w1 = jm.writeWebpMeta(wf.bytes, { icc: small, exif, xmp }), w3 = jm.writeWebpMeta(wf.bytes, { icc: big, exif, xmp }), wm = jm.readWebpMeta(w3), wa1 = jm.writeWebpMeta(wa.bytes, { icc: small, exif, xmp });
        const q0 = await pix(wf.bytes, 'image/webp'), q1 = await pix(w1, 'image/webp'), q3 = await pix(w3, 'image/webp'), d1 = await pix(w1, 'image/webp', 'default'), d3 = await pix(w3, 'image/webp', 'default');
        const a0 = await pix(wa.bytes, 'image/webp'), a1 = await pix(wa1, 'image/webp');
        out.webp = { simple: !jm.readWebpMeta(wf.bytes).extended, extended: jm.readWebpMeta(w1).extended, read: eq(wm.icc, big) && ex.parseExif(wm.exif).make === 'TestCam' && wm.xmp === xmp,
          same: eq(q0, q1) && eq(q0, q3), managed: !eq(d1, q1), bigLikeSmall: eq(d1, d3), alpha: jm.readWebpMeta(wa1).alpha && eq(a0, a1) && a1[3] === 0 && a1[(20 * 48 + 30) * 4 + 3] === 255 };
      } else out.webp = 'this Firefox made ' + (wf && wf.type) + ' instead of WebP';
      // PNG: 16 bits with profile, EXIF, XMP, text, resolution; chunks put into a canvas PNG
      const W = 20, H = 10, s16 = new Uint16Array(W * H * 3).map((_, i) => (i * 2741 + 999) % 65536);
      const p16 = await pc.encodePng({ width: W, height: H, colorType: 2, depth: 16, samples: s16, chunks: { iccp: { name: 'Adobe RGB', profile: small }, exif, xmp, text: [{ key: 'Comment', value: 'Grüße' }], phys: pc.physFromDpi(300) } });
      const r16 = await pix(p16, 'image/png'), back = await pc.decodePng(p16);
      let worst = 0; for (let i = 0; i < W * H; i++) for (let c = 0; c < 3; c++) worst = Math.max(worst, Math.abs(r16[i * 4 + c] - s16[i * 3 + c] / 257));
      const cp = (await made('image/png')).bytes, ins = await pc.insertPngChunks(cp, { iccp: { name: 'Adobe RGB', profile: small }, exif, phys: pc.physFromDpi(150) });
      const e0 = await pix(cp, 'image/png'), e1 = await pix(ins, 'image/png'), e1c = await pix(ins, 'image/png', 'default');
      out.png = { worst16: Math.round(worst * 100) / 100, back: eq(back.samples, s16) && eq(back.chunks.iccp.profile, small) && pc.dpiFromPhys(back.chunks.phys).x === 300 && back.chunks.text[0]?.value === 'Grüße' && back.chunks.xmp === xmp && ex.parseExif(back.chunks.exif).make === 'TestCam', same: eq(e0, e1), managed: !eq(e1c, e1) };
      // TIFF: 16-bit RGBA Deflate with profile / EXIF / XMP, 8-bit CMYK LZW, a libtiff JPEG-in-TIFF through UTIF
      const ts = new Uint16Array(37 * 21 * 4).map((_, i) => (i * 7919) % 65536), ck = new Uint8Array(37 * 21 * 4).map((_, i) => i * 13);
      const tr = await tc.readTiff(new Blob([await tc.writeTiff({ width: 37, height: 21, photometric: 'rgb', bits: 16, alpha: 'unassociated', samples: ts, compression: 'deflate', icc: small, exif, xmp })]), { wholeBelow: 0 });   // as a big File is read: piece by piece
      const tl = await tc.readTiff(await tc.writeTiff({ width: 37, height: 21, photometric: 'cmyk', samples: ck, compression: 'lzw' }));
      const tj = await tc.readTiff(__E.unb64(arguments[0]));
      let jerr = 0; for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) [x * 8, y * 8, (x + y) * 4].forEach((e, c) => { jerr = Math.max(jerr, Math.abs(tj.samples[(y * 16 + x) * 3 + c] - e)); });
      out.tiff = { deflate16: eq(tr.samples, ts) && tr.compression === 8 && tr.predictor === 2 && eq(tr.icc, small) && tr.xmp === xmp && ex.parseExif(tr.exif).make === 'TestCam',
        lzwCmyk: tl.photometric === 'cmyk' && tl.compression === 5 && eq(tl.samples, ck), jpeg: tj.compression === 7 && tj.photometric === 'rgb' ? jerr : 'got ' + tj.photometric };
      // PSD: 16-bit CMYK with transparency and profile, read from a Blob
      const ps = new Uint16Array(30 * 20 * 5).map((_, i) => (i * 4099) % 65536), pr = await pf.readPsdComposite(new Blob([await pf.writeFlatPsd({ width: 30, height: 20, mode: 'cmyk', bits: 16, samples: ps, alpha: true, icc: small })]));
      out.psd = eq(pr.samples, ps) && pr.alpha && pr.mode === 'cmyk' && pr.depth === 16 && eq(pr.icc, small);
      return out;
    })().then(done, e => done('ERR ' + (e && e.stack || e)))""", TIFF_JPEG_YCC, t=240)
    print('  byte codecs in Firefox:', json.dumps(r)[:1500] if not isinstance(r, str) else r[:1500])
    ok = isinstance(r, dict)
    j, w, p, t = (r.get(k) if ok else None for k in ('jpeg', 'webp', 'png', 'tiff'))
    check('CompressionStream and DecompressionStream exist (Deflate for PNG / TIFF)', ok and r['streams'])
    check('JPEG: a 150 KB profile goes into 3 APP2 segments and reads back with EXIF and XMP', ok and j['segments'] == 3 and j['read'], str(j))
    check('JPEG with the new metadata decodes to the same samples (scan untouched)', ok and j['same'] and j['untagged'], str(j))
    check('Firefox colour-manages the JPEG with the profile put in', ok and j['managed'], str(j))
    check('Firefox joins the 3-segment profile (same colours as the 1-segment one)', ok and j['bigLikeSmall'], str(j))
    check('WebP: simple file turned extended (VP8X), profile / EXIF / XMP read back', isinstance(w, dict) and w['simple'] and w['extended'] and w['read'], str(w))
    check('WebP with the new chunks decodes to the same samples; transparency kept', isinstance(w, dict) and w['same'] and w['alpha'], str(w))
    check('Firefox colour-manages the WebP with its ICCP chunk, also the 150 KB one', isinstance(w, dict) and w['managed'] and w['bigLikeSmall'], str(w))
    check('16-bit PNG with iCCP / eXIf / XMP / text / pHYs decodes in Firefox (8-bit view within 1 level) and reads back exactly', ok and p['worst16'] <= 1 and p['back'], str(p))
    check('canvas PNG with iCCP / eXIf / pHYs put in: same samples, Firefox applies the profile', ok and p['same'] and p['managed'], str(p))
    check('TIFF 16-bit RGBA Deflate + predictor with profile / EXIF / XMP read back exactly (from a Blob, piece by piece)', ok and t['deflate16'], str(t))
    check('TIFF 8-bit CMYK LZW read back exactly', ok and t['lzwCmyk'], str(t))
    check('TIFF with JPEG strips (libtiff, YCbCr) decoded through UTIF in the page (within 6 levels)', ok and isinstance(t['jpeg'], int) and t['jpeg'] <= 6, str(t))
    check('PSD 16-bit CMYK with transparency and profile read back exactly (from a Blob)', ok and r['psd'] is True, str(r.get('psd') if ok else r))

@part('save with metadata and profiles', 390)
def _():
    install_e()
    ajs("""(async () => { const ex = await __E.mod('ext/files/exif.mjs'), exif = ex.buildExif({ ifd0: [{ tag: ex.TAG.Make, type: 2, value: 'TestCam' }], gps: [{ tag: 1, type: 2, value: 'N' }, { tag: 2, type: 5, value: [37, 1, 30, 1, 0, 1] }] });
      const pc = await __E.mod('ext/files/png-codec.mjs'), s = new Uint16Array(32 * 16 * 3).map((v, i) => i * 37 % 65536); const png = await pc.encodePng({ width: 32, height: 16, colorType: 2, depth: 16, samples: s, chunks: { exif } }); await __E.open(png, 'deep.png', 'image/png'); })().then(done, e => done('ERR ' + e.message))""")
    js('__E.start("png")')
    check('phone: PNG options opens', dlg_wait('PNG options', 30)); phone_fit('PNG options'); shot('e-png-options-390', 'PNG options at phone width (camera details, colour depth)')
    dlg_btn('Cancel'); wait(lambda: js('return __E.done'), 20)
    check('Cancel saves nothing', js('return __E.res') is None)

# ---------- PDF and SVG (items 216, 217, 189) ----------
import base64, re, time, xml.etree.ElementTree as ET
PDFSVG_JS = r"""
window.__P = window.__P || {};
const P = window.__P;
P.fillOf = (f, x, y, w, h) => f === 'grad' ? [(x * 4) & 255, (y * 6) & 255, 128, 255] : f === 'half' ? (x < w / 2 ? [220, 30, 30, 255] : [0, 0, 0, 0])
  : f === 'soft' ? [30, 60, 220, Math.round(255 * y / Math.max(1, h - 1))] : f;
// A document from layer specs: { name, fill ('grad' | 'half' | 'soft' | [r, g, b, a]), w, h, x, y, opacity, blend, visible, group, mask, clip }
P.doc = (W, H, specs, name, res = 96) => {
  const layers = specs.map(s => { const w = s.w || W, h = s.h || H, data = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data.set(P.fillOf(s.fill, x, y, w, h), (y * w + x) * 4);
    const l = { name: s.name, x: s.x || 0, y: s.y || 0, width: w, height: h, data, opacity: s.opacity ?? 1, visible: s.visible ?? true, blend: s.blend || 'normal' };
    if (s.group) l.group = s.group; if (s.clip) l.clip = true; if (s.mask) l.mask = { ...s.mask, data: Uint8Array.from(s.mask.data) };
    return l; });
  __T.app.openDoc({ width: W, height: H, resolution: res, layers }, name); return __T.state();
};
// Save through Paint's save path (the format's own window opens; the test drives it), the result lands in __P.enc
P.start = ext => { P.enc = null; P.err = null; __T.encodeB64(ext).then(r => { P.enc = r || 'cancelled'; }, e => { P.err = String(e && e.message || e); }); return true; };
P.result = () => P.err ? 'ERR ' + P.err : P.enc;
P.radio = label => { const d = __T.topDlg(), i = d && [...d.querySelectorAll('input[type=radio]')].find(x => x.getAttribute('aria-label') === label); if (!i) return false; i.click(); return i.checked; };
P.value = label => { const d = __T.topDlg(), i = d && [...d.querySelectorAll('input,select')].find(x => x.getAttribute('aria-label') === label && x.type !== 'range'); return i ? (i.type === 'radio' || i.type === 'checkbox' ? i.checked : i.value) : null; };
P.labels = () => { const d = __T.topDlg(); return d ? [...d.querySelectorAll('input,select')].filter(x => x.type !== 'range' && x.getClientRects().length).map(x => x.getAttribute('aria-label')) : null; };
P.composite = async layers => { const v = await import(new URL('visual-viewers/paint/paint-view.mjs?v=0', location.href).href), a = __T.app, d = a.doc; const c = v.composite(a.view, layers || d.layers, { x: 0, y: 0, w: d.width, h: d.height }); const px = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; c.width = 0; return px; };
P.expectUnits = async () => { P.expected = []; for (const l of __T.app.doc.layers) if (l.visible && !l.clip) P.expected.push(await P.composite([l])); return P.expected.length; };
// differences of two RGBA pictures (colours premultiplied, so invisible colours do not count): max, mean, pixels off by more than 48
P.diff = (a, b, W, r, skip = []) => { let max = 0, sum = 0, n = 0, bad = 0, px = 0; const H = a.length / 4 / W; r = r || { x: 0, y: 0, w: W, h: H }; { const x0 = Math.max(0, r.x), y0 = Math.max(0, r.y); r = { x: x0, y: y0, w: Math.min(W, r.x + r.w) - x0, h: Math.min(H, r.y + r.h) - y0 }; }
  for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) { if (skip.some(s => x >= s.x && y >= s.y && x < s.x + s.w && y < s.y + s.h)) continue; px++; const i = (y * W + x) * 4; let worst = 0;
    for (let k = 0; k < 4; k++) { const p = k < 3 ? a[i + k] * a[i + 3] / 255 : a[i + k], q = k < 3 ? b[i + k] * b[i + 3] / 255 : b[i + k], dd = Math.abs(p - q); worst = Math.max(worst, dd); sum += dd; n++; }
    max = Math.max(max, worst); if (worst > 48) bad++; }
  return { max: Math.round(max * 10) / 10, mean: Math.round(sum / Math.max(1, n) * 1000) / 1000, bad, px }; };
P.pages = () => P.expected.map((e, i) => { const l = __T.app.doc.layers[i]; return l.width === __T.app.doc.width ? P.diff(e, l.data, l.width) : { size: [l.width, l.height] }; });
P.svgDoc = async () => {
  const T = await import(new URL('visual-viewers/paint/paint-tools.mjs?v=0', location.href).href);
  P.doc(96, 64, [
    { name: 'Background', fill: [250, 250, 245, 255] },
    { name: 'Soft', fill: 'soft', w: 40, h: 30, x: 4, y: 4, opacity: 0.7, blend: 'multiply', group: ['Folder'] },
    { name: 'Masked', fill: [30, 140, 60, 255], w: 30, h: 20, x: 52, y: 6, mask: { x: 56, y: 8, width: 12, height: 10, data: Array.from({ length: 120 }, (_, i) => (i * 7) & 255), background: 0, enabled: true }, group: ['Folder', 'Inner'] },
    { name: 'Hidden', fill: [255, 0, 255, 255], w: 10, h: 10, x: 80, y: 50, visible: false },
  ], 'drawing.png');
  const a = __T.app, d = a.doc;
  const s = { id: 'oval', x0: 24, y0: 30, x1: 62, y1: 56, width: 3, stroke: [180, 20, 20, 255], fill: [40, 80, 220, 170], dash: 'solid', angle: 25, radius: 0 }, r = T.renderShape(s);
  d.layers.push({ name: 'Shape', x: r.x, y: r.y, width: r.img.width, height: r.img.height, data: new Uint8ClampedArray(r.img.data), opacity: 1, visible: true, blend: 'normal', shape: s });
  const t = { content: 'Hello SVG\nsecond line', x: 6, y: 34, w: 0, h: 0, font: 'monospace', size: 12, bold: true, italic: false, underline: true, strike: false, align: 'left', color: [20, 90, 20, 255], bg: [255, 255, 200, 255], opaque: true }, q = T.renderText(t);
  d.layers.push({ name: 'Text', x: q.x, y: q.y, width: q.img.width, height: q.img.height, data: new Uint8ClampedArray(q.img.data), opacity: 1, visible: true, blend: 'normal', text: t });
  a.paths = [{ name: 'Path 1', points: [{ x: 10, y: 10, hx: 10, hy: 0 }, { x: 80, y: 40, hx: 0, hy: 10 }], closed: false }];
  a.view.invalidateAll(); a.view.invalidate(); a.refreshPanels?.();
  P.boxes = { shape: { x: r.x, y: r.y, w: r.img.width, h: r.img.height }, text: { x: q.x, y: q.y, w: q.img.width, h: q.img.height } };
  return __T.state();
};
// draws an SVG file in an <img> at the picture's size and compares it with the picture as Paint shows it (the pen paths, which
// are not pixels of the picture, are taken out first)
P.svgCompare = async text => { const d = __T.app.doc, url = URL.createObjectURL(new Blob([text.replace(/<g id="paths"[\s\S]*?<\/g>\n?/, '')], { type: 'image/svg+xml' }));
  try { const img = new Image(); img.src = url; await img.decode(); const c = document.createElement('canvas'); c.width = d.width; c.height = d.height; const g = c.getContext('2d'); g.drawImage(img, 0, 0, d.width, d.height);
    const got = g.getImageData(0, 0, d.width, d.height).data, want = await P.composite(), W = d.width, B = P.boxes || {};
    const out = { all: P.diff(want, got, W) };
    if (B.text) { out.text = P.diff(want, got, W, B.text); out.shape = P.diff(want, got, W, B.shape); out.pictures = P.diff(want, got, W, null, [B.text, B.shape]); }
    return out; } finally { URL.revokeObjectURL(url); } };
"""
def pdf_pages(data): return len(re.findall(rb'/Type /Page\b(?!s)', data))
def pdf_boxes(data): return [[float(v) for v in m.split()] for m in re.findall(rb'/MediaBox \[([^\]]+)\]', data)]
def enc_wait(t=60):
    r = [None]
    def got():
        r[0] = js('return __P.result()'); return r[0] is not None
    wait(got, t); return r[0]
def enc_bytes(r): return base64.b64decode(r['b64']) if isinstance(r, dict) else None

@part('pdf export')
def _():
    js(PDFSVG_JS)
    js("return __P.doc(60, 40, [{ name: 'Background', fill: 'grad' }, { name: 'Half', fill: 'half' }, { name: 'Hidden', fill: [0, 255, 0, 255], visible: false }, { name: 'Soft', fill: 'soft', w: 30, h: 20, x: 20, y: 10 }], 'pages.png', 150)")
    check('PDF: expected pages drawn', ajs('__P.expectUnits().then(done, e => done(String(e)))') == 3)
    menu('File', 'Save as…'); check('PDF: Save as window opens', dlg_wait('Save as'))
    check('PDF: "PDF document" is a file type', dlg_field('File type', 'pdf')); dlg_btn('Save')
    check('PDF: the "Save as PDF" window opens', dlg_wait('Save as PDF'))
    check('PDF: the picture\'s own 150 dpi is the default', js("return __P.value('Resolution')") == '150', str(js("return __P.value('Resolution')")))
    check('PDF: JPEG with a quality is the default', js("return __P.value('JPEG (smaller file)')") is True and js("return __P.labels().includes('Quality')"), str(js('return __P.labels()')))
    shot('e-pdf-save-1280', 'File > Save as > PDF document: pages (one / per layer, order), pictures (JPEG + quality / lossless), page size (picture at N dpi / A4 / Letter), page size line')
    check('PDF: one page per layer', js("return __P.radio('One page per layer')")); check('PDF: lossless', js("return __P.radio('Lossless (exact pixels)')"))
    check('PDF: the quality hides for lossless', not js("return __P.labels().includes('Quality')"))
    info = js("return __T.topDlg().querySelector('[role=status]').textContent")
    check('PDF: the window tells page size and count', '3 pages' in info and '1.0 × 0.7 cm' in info, info)
    dlg_btn('Save'); no_dlg()
    f = downloaded('pages', 'pdf'); check('PDF: saved through the browser (download)', f is not None)
    data = f.read_bytes() if f else b''
    check('PDF: three pages, one per visible layer', pdf_pages(data) == 3, str(pdf_pages(data)))
    check('PDF: page size is the picture at 150 dpi (28.8 x 19.2 pt)', all(abs(b[2] - 28.8) < .01 and abs(b[3] - 19.2) < .01 for b in pdf_boxes(data)), str(pdf_boxes(data)))
    check('PDF: lossless pictures (Flate), transparency as soft masks', b'/FlateDecode' in data and b'/SMask' in data and b'/DCTDecode' not in data)
    check('PDF: status tells about the pages', 'one for each visible layer' in js('return __T.status()'), js('return __T.status()'))
    (tmp / 'pages.pdf').write_bytes(data)
    # JPEG, A4: through the save path without the Save as window
    js("__P.start('pdf')"); check('PDF: window again', dlg_wait('Save as PDF'))
    check('PDF: the choices were remembered', js("return __P.value('One page per layer')") is True and js("return __P.value('Lossless (exact pixels)')") is True)
    js("__P.radio('One page: the picture as shown')"); js("__P.radio('JPEG (smaller file)')"); js("__P.radio('A4')"); dlg_btn('Save')
    r = enc_wait(); b = enc_bytes(r) or b''
    check('PDF: JPEG picture, one A4 page turned for the wide picture', pdf_pages(b) == 1 and b'/DCTDecode' in b and pdf_boxes(b) and abs(pdf_boxes(b)[0][2] - 841.89) < .01, str(r)[:200] if not b else str(pdf_boxes(b)))
    js("return __P.doc(40, 30, [{ name: 'Soft', fill: 'soft' }], 'soft.png')")
    js("__P.start('pdf')"); dlg_wait('Save as PDF'); js("__P.radio('Picture size')"); dlg_btn('Save')
    b = enc_bytes(enc_wait()) or b''
    check('PDF: a transparent picture as JPEG keeps its transparency (soft mask)', b'/DCTDecode' in b and b'/SMask' in b)
    js("__P.start('pdf')"); dlg_wait('Save as PDF'); dlg_btn('Cancel')
    check('PDF: Cancel saves nothing', enc_wait() == 'cancelled')

@part('pdf import')
def _():
    js(PDFSVG_JS)
    menu('File', 'Open…'); check('PDF open: file chosen', pick_file(tmp / 'pages.pdf'))
    check('PDF open: the "Import PDF" window opens', dlg_wait('Import PDF', 30))
    check('PDF open: page thumbnails drawn', wait(lambda: js("return __T.topDlg().querySelectorAll('.pt-pdfi-grid canvas').length") == 3, 20))
    shot('e-pdf-import-1280', 'Opening a PDF: page thumbnails, page number, Open (this page / every page / from-to), resolution, background, size line')
    js("__P.radio('Every page as a layer')"); dlg_field('Resolution', '150'); dlg_field('Background', 'transparent'); time.sleep(.3)
    info = js("return __T.topDlg().querySelector('[role=status]').textContent")
    check('PDF open: the window tells the size', '3 layers' in info and '60 × 40' in info, info)
    dlg_btn('Open'); no_dlg(20); idle()
    s = st()
    check('PDF open: every page a layer, page 1 at the bottom', s['names'] == ['Page 1', 'Page 2', 'Page 3'] and [s['w'], s['h']] == [60, 40], str(s))
    check('PDF open: resolution 150 dpi kept', js('return __T.app.doc.resolution') == 150)
    res = ajs("Promise.resolve(__P.expected ? __P.pages() : 'run the pdf export part first').then(done, e => done(String(e)))")
    check('PDF open: each page has the pixels it was saved with (transparent background)', isinstance(res, list) and len(res) == 3 and all(x.get('max', 99) <= 3 for x in res), str(res))
    # this page only, chosen by its thumbnail, at 300 dpi on white
    menu('File', 'Open…'); pick_file(tmp / 'pages.pdf'); dlg_wait('Import PDF', 30)
    wait(lambda: js("return __T.topDlg().querySelectorAll('.pt-pdfi-grid canvas').length") == 3, 20)
    js("[...__T.topDlg().querySelectorAll('.pt-pdfi-grid button')][1].click()"); js("__P.radio('This page')"); dlg_field('Resolution', '300'); dlg_field('Background', 'white'); time.sleep(.3)
    check('PDF open: the page field follows the thumbnail', js("return __P.value('Page')") == '2')
    dlg_btn('Open'); no_dlg(20); idle()
    s = st()
    check('PDF open: page 2 alone at 300 dpi (twice the size)', s['names'] == ['Page 2'] and [s['w'], s['h']] == [120, 80], str(s))
    px = js('return __T.lp(110, 40, 0)')
    check('PDF open: white paper behind a transparent part', px == [255, 255, 255, 255], str(px))
    check('PDF open: note says which page', 'page 2 of 3' in js('return __T.status()'), js('return __T.status()'))

@part('pdf password')
def _():
    js(PDFSVG_JS)
    plain = (tmp / 'pages.pdf').read_bytes()
    b64 = ajs("""(async () => { const m = await import(new URL('visual-viewers/password/pdf-encrypt.mjs?v=b775d1e1', location.href).href);
      const bin = atob(arguments[0]), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
      const r = await m.encryptPdf(new Blob([u]), 'secret'), blob = r.blob || r, o = new Uint8Array(await blob.arrayBuffer()); let s = ''; for (let i = 0; i < o.length; i += 0x8000) s += String.fromCharCode(...o.subarray(i, i + 0x8000)); return btoa(s); })().then(done, e => done('ERR ' + e))""", base64.b64encode(plain).decode())
    check('password: test file made', isinstance(b64, str) and not b64.startswith('ERR'), str(b64)[:200])
    (tmp / 'locked.pdf').write_bytes(base64.b64decode(b64))
    menu('File', 'Open…'); pick_file(tmp / 'locked.pdf')
    pw = lambda: js("return !!document.querySelector('dialog[data-hmp-password]')")
    check('password: HMP\'s password window asks', wait(pw, 30))
    shot('e-pdf-password-1280', 'A password-protected PDF: HMP\'s own password window over Paint')
    js("const d = document.querySelector('dialog[data-hmp-password]'); d.querySelector('input').value = 'nope'; d.querySelector('button[type=submit]').click()")
    check('password: a wrong one asks again, kindly', wait(lambda: js("const d = document.querySelector('dialog[data-hmp-password]'); return !!d && /look right/.test(d.textContent)"), 20))
    js("const d = document.querySelector('dialog[data-hmp-password]'); d.querySelector('input').value = 'secret'; d.querySelector('button[type=submit]').click()")
    check('password: the right one opens the pages', dlg_wait('Import PDF', 30))
    dlg_btn('Open'); no_dlg(20); idle()
    check('password: page 1 opened', st()['names'] == ['Page 1'], str(st()))
    menu('File', 'Open…'); pick_file(tmp / 'locked.pdf'); wait(pw, 30)
    js("const d = document.querySelector('dialog[data-hmp-password]'); [...d.querySelectorAll('button')].find(b => b.textContent === 'Cancel').click()")
    time.sleep(1)
    check('password: Cancel opens nothing and shows no error', st()['names'] == ['Page 1'] and not js('return !!__T.topDlg()') and not re.search(r"can't|could not|cannot", js('return __T.status()')), js('return __T.status()'))

@part('svg export')
def _():
    js(PDFSVG_JS)
    r = ajs('__P.svgDoc().then(done, e => done(String(e)))')
    check('SVG: test picture', isinstance(r, dict) and r['layers'] == 6, str(r))
    js("__P.start('svg')"); check('SVG: the "Save as SVG" window opens', dlg_wait('Save as SVG'))
    check('SVG: layers / flat, vectors, paths', js('return __P.labels()') == ['Layers as separate pictures', 'One flat picture', 'Keep text and shapes as vectors', 'Include paths'], str(js('return __P.labels()')))
    shot('e-svg-save-1280', 'File > Save as > SVG picture: layers as separate pictures / one flat picture, keep text and shapes as vectors, include paths')
    dlg_btn('Save'); r = enc_wait(); b = enc_bytes(r) or b''
    text = b.decode('utf-8', 'replace')
    try: root = ET.fromstring(b); ok = True
    except Exception as e: root = None; ok = False; text = str(e)
    check('SVG: well-formed XML', ok, text[:300])
    if root is not None:
        NS = {'svg': 'http://www.w3.org/2000/svg', 'ink': 'http://www.inkscape.org/namespaces/inkscape'}
        labels = [g.get('{http://www.inkscape.org/namespaces/inkscape}label') for g in root.iter('{http://www.w3.org/2000/svg}g')]
        check('SVG: layers, folders and paths by name', labels == ['Background', 'Folder', 'Soft', 'Inner', 'Masked', 'Hidden', 'Shape', 'Text', 'Paths'], str(labels))
        check('SVG: text and shape as vectors, a mask', len(root.findall('.//svg:text', NS)) == 2 and len(root.findall('.//svg:mask', NS)) == 1 and len(root.findall('.//svg:path', NS)) == 2, text[:200])
        cmp = ajs('__P.svgCompare(arguments[0]).then(done, e => done(String(e)))', text)
        print('   SVG vs Paint:', cmp, flush=True)
        check('SVG: pictures, blend, opacity and mask look the same in a browser', isinstance(cmp, dict) and cmp['pictures']['max'] <= 3, str(cmp))
        check('SVG: the shape looks the same (edges may differ a little)', isinstance(cmp, dict) and cmp['shape']['bad'] <= cmp['shape']['px'] * 0.02, str(cmp))
        check('SVG: the text looks nearly the same', isinstance(cmp, dict) and cmp['text']['bad'] <= cmp['text']['px'] * 0.08, str(cmp))
    js("__P.start('svg')"); dlg_wait('Save as SVG'); js("__P.radio('One flat picture')")
    check('SVG: vectors are not offered for a flat picture', js("return __T.topDlg().querySelector('input[aria-label=\"Keep text and shapes as vectors\"]').disabled"))
    dlg_btn('Save'); b = enc_bytes(enc_wait()) or b''
    cmp = ajs('__P.svgCompare(arguments[0]).then(done, e => done(String(e)))', b.decode('utf-8', 'replace'))
    check('SVG: one flat picture looks exactly like Paint', isinstance(cmp, dict) and cmp['all']['max'] <= 1, str(cmp))
    js("__P.start('svg')"); dlg_wait('Save as SVG'); dlg_btn('Cancel')
    check('SVG: Cancel saves nothing', enc_wait() == 'cancelled')

def simple_pdf(content, w, h, resources=b'', pages=1):
    """A PDF of `pages` pages of w x h pt that all show this content stream (no compression)."""
    objs = [b'<< /Type /Catalog /Pages 2 0 R >>', b'<< /Type /Pages /Kids [%s] /Count %d >>' % (b' '.join(b'%d 0 R' % (5 + k) for k in range(pages)), pages),
            b'<< /Length %d >>\nstream\n' % len(content) + content + b'\nendstream', b'<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>']
    objs += [b'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 %d %d] /Resources << %s >> /Contents 3 0 R >>' % (w, h, resources) for _ in range(pages)]
    out, offs = bytearray(b'%PDF-1.4\n'), []
    for i, o in enumerate(objs): offs.append(len(out)); out += b'%d 0 obj\n' % (i + 1) + o + b'\nendobj\n'
    x = len(out); out += b'xref\n0 %d\n0000000000 65535 f \n' % (len(objs) + 1) + b''.join(b'%010d 00000 n \n' % o for o in offs)
    out += b'trailer\n<< /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n' % (len(objs) + 1, x)
    return bytes(out)
def grid_pdf(n=300, pages=8):
    """Pages that are slow to draw: n x n small squares, each in its own colour."""
    return simple_pdf(b''.join(b'%.3f %.3f 0.5 rg %d %d 2 2 re f\n' % (i / n, j / n, 3 * i, 3 * j) for i in range(n) for j in range(n)), 3 * n, 3 * n, pages=pages)
def text_pdf():
    """A one-page PDF (200 x 100 pt) with the word Hello in Helvetica (not embedded: PDF.js uses its standard fonts)."""
    return simple_pdf(b'BT /F1 36 Tf 10 30 Td (Hello) Tj ET', 200, 100, b'/Font << /F1 4 0 R >>')

@part('pdf big')
def _():
    js(PDFSVG_JS)
    js("return __P.doc(4000, 3000, [{ name: 'Background', fill: 'grad' }], 'big.png', 150)")
    t0 = time.time(); js("__P.start('pdf')"); dlg_wait('Save as PDF')
    js("__P.radio('One page: the picture as shown')"); js("__P.radio('Lossless (exact pixels)')"); js("__P.radio('Picture size')"); dlg_btn('Save')
    r = enc_wait(240); b = enc_bytes(r) or b''
    print(f'   big PDF: 4000 x 3000 lossless in {time.time() - t0:.1f} s, {len(b) / 1e6:.1f} MB', flush=True)
    check('big PDF: 12 MP saved in exact pixels, compressed band by band', pdf_pages(b) == 1 and re.search(rb'/Length \d+ 0 R', b) is not None and abs(pdf_boxes(b)[0][2] - 1920) < .01, str(r)[:200] if not b else str(pdf_boxes(b)))
    (tmp / 'big.pdf').write_bytes(b)
    menu('File', 'Open…'); pick_file(tmp / 'big.pdf'); check('big PDF: Import PDF opens', dlg_wait('Import PDF', 60))
    dlg_field('Resolution', '300'); time.sleep(.3)
    info = js("return __T.topDlg().querySelector('[role=status]').textContent")
    check('big PDF: the window says a smaller copy will be offered', '8,000 × 6,000' in info and 'smaller copy' in info, info)
    dlg_btn('Open'); check('big PDF: "Very big picture" asks first', dlg_wait('Very big picture', 30))
    t0 = time.time(); dlg_btn('Open smaller copy'); no_dlg(); idle(240)
    s = st(); res = js('return __T.app.doc.resolution')
    print(f'   big PDF: opened {s["w"]} x {s["h"]} at {res} dpi in {time.time() - t0:.1f} s', flush=True)
    check('big PDF: a smaller copy that fits, in proportion, with its resolution', s['w'] * s['h'] <= 32e6 and abs(s['w'] / s['h'] - 4 / 3) < .01 and abs(res - 300 * s['w'] / 8000) < 1, str([s, res]))
    k = s['w'] / 4000
    pts = [(int((32 + 64 * i) * k), int((21 + 42.67 * j) * k)) for i in (3, 30, 55) for j in (5, 40, 66)]
    vals = [js('return __T.lp(arguments[0], arguments[1], 0)', x, y) for x, y in pts]
    check('big PDF: the pixels drawn in bands match the saved picture', all(abs(v[0] - 128) <= 12 and abs(v[1] - 128) <= 16 and v[2] == 128 for v in vals), str(vals))
    before = st()
    (tmp / 'grid.pdf').write_bytes(grid_pdf())
    menu('File', 'Open…'); pick_file(tmp / 'grid.pdf'); dlg_wait('Import PDF', 60); js("__P.radio('Every page as a layer')"); dlg_field('Resolution', '300'); time.sleep(.3)
    t0 = time.time(); dlg_btn('Open')
    btn = lambda: js("const b = document.querySelector('#dlg-paint .pt-progress:not([hidden]) button'); if (b && !b.disabled) { b.click(); return true; } return false")
    check('big PDF: Cancel on the progress bar', wait(btn, 30, .05), f'{time.time() - t0:.1f} s')
    idle(60)
    check('big PDF: Cancel changes nothing', st() == before and 'Stopped' in js('return __T.status()'), str([st(), js('return __T.status()')]))
    # text in a standard font
    (tmp / 'hello.pdf').write_bytes(text_pdf())
    menu('File', 'Open…'); pick_file(tmp / 'hello.pdf'); check('text PDF: Import PDF opens', dlg_wait('Import PDF', 30))
    dlg_field('Resolution', '72'); dlg_field('Background', 'white'); dlg_btn('Open'); no_dlg(20); idle()
    dark = js("const l = __T.app.doc.layers[0]; let n = 0; for (let y = 20; y < 80; y++) for (let x = 0; x < 200; x++) if (l.data[(y * 200 + x) * 4] < 90) n++; return [l.width, l.height, n]")
    check('text PDF: the page with its text (PDF.js standard fonts)', dark[:2] == [200, 100] and dark[2] > 150, str(dark))
    shot('e-pdf-text-1280', 'A PDF with text in Helvetica opened as a picture')

@part('pdf as layers')
def _():
    js(PDFSVG_JS)
    js("return __P.doc(60, 40, [{ name: 'Background', fill: [255, 255, 255, 255] }], 'base.png')")
    js("__T.app.advanced = true")
    menu('File', 'Open as layers…'); check('as layers: file chosen', pick_file(tmp / 'pages.pdf'))
    check('as layers: Import PDF opens', dlg_wait('Import PDF', 30))
    js("__P.radio('Pages from–to as layers')"); dlg_field('From page', 2); dlg_field('To page', 3); dlg_field('Resolution', '150'); time.sleep(.3)
    dlg_btn('Open'); no_dlg(20); idle()
    check('as layers: pages 2 and 3 added to the picture', st()['names'] == ['Background', 'Page 2', 'Page 3'], str(st()))

@part('pdf and svg windows', 390)
def _():
    js(PDFSVG_JS)
    js("return __P.doc(60, 40, [{ name: 'Background', fill: 'grad' }, { name: 'Half', fill: 'half' }], 'phone.png')")
    js("__P.start('pdf')"); check('phone: Save as PDF opens', dlg_wait('Save as PDF')); phone_fit('Save as PDF'); shot('e-pdf-save-390', 'Save as PDF at phone width')
    js("__P.radio('One page per layer')"); js("__P.radio('Lossless (exact pixels)')"); dlg_btn('Save'); b = enc_bytes(enc_wait()) or b''
    (tmp / 'phone.pdf').write_bytes(b)
    js("__P.start('svg')"); check('phone: Save as SVG opens', dlg_wait('Save as SVG')); phone_fit('Save as SVG'); shot('e-svg-save-390', 'Save as SVG at phone width'); dlg_btn('Cancel'); enc_wait()
    menu('File', 'Open…'); pick_file(tmp / 'phone.pdf'); check('phone: Import PDF opens', dlg_wait('Import PDF', 30))
    wait(lambda: js("return __T.topDlg().querySelectorAll('.pt-pdfi-grid canvas').length") == 2, 20)
    phone_fit('Import PDF'); shot('e-pdf-import-390', 'Import PDF at phone width')
    dlg_btn('Cancel'); no_dlg(); time.sleep(.5)
    check('phone: Cancel keeps the picture', st()['file'] == 'phone.png', str(st()))

# ---- AVIF and HEIC (checklist 211): save with the AVIF options window, reopen, HMP's own decoders, the HEIC note ----
# Two HEIC photos of a synthetic 64 x 48 picture (red = 4x, green = 5y, blue = 255 - 2x, a red square at 8..23): x265
# 4:4:4 streams in HEIF boxes written by the node test's writer; the second has a 64 x 48 gray ramp (4x) as its alpha.
AVIF_HEIC = 'AAAAGGZ0eXBoZWljAAAAAGhlaWNtaWYxAAABKm1ldGEAAAAAAAAAIWhkbHIAAAAAAAAAAHBpY3QAAAAAAAAAAAAAAAAAAAAADnBpdG0AAAAAAAEAAAAeaWxvYwAAAABEAAABAAEAAAABAAABSgAAAlYAAAAjaWluZgAAAAAAAQAAABVpbmZlAgAAAAABAABodmMxAAAAAK5pcHJwAAAAkWlwY28AAAB1aHZjQwEBYAAAAJAAAAAAAF3wAPz/+PgAAA8DoAABABdAAQwB//8ECAAAAwCeKAAAAwAAHroCQKEAAQAoQgEBBAgAAAMAnigAAAMAAB6QBBBiy3VyZXNwENBQQAAAAwBAAAAGQqIAAQAIRAHBcxgwCJAAAAAUaXNwZQAAAAAAAABAAAAAMAAAABVpcG1hAAAAAAAAAAEAAQKBggAAAl5tZGF0AAACUigBrwV47liyLbhMk8U8D3v9n/UKGqfs4a/s/QQtp36/JtsRH3BkL7Mi7mTtlCfYA3BVF/0tiA279W9Te6ObWnAoEpGlDkHruS60Av/8mWKD1TYt7aamo3o/AcIDJjvuiJglvYhcPJXQMPtfZwvDr4786AB+dakZkZYo3/3RFxWnr9P6vhOwMNLB6Y7gpayEYktyZodd3VAtHffyvGA3nm9NgV1q3zhLpxtaS2Y7WOSWzrUqXp+LyFxiipMqaY50ZQlUYy4Ht150dZR/GU2E7b/3WfkH6PCOhTSybr+3e9AJYwuG+vB+xwa4p/10oCXhuk7ID1Nnm9Hzi2VPpsUXJkCT09Zy2Tw+xCq3K9T9jdJlvmsmW2t+HtCOIwoLNJqDJjARrwQwsf4b8JvwKObuk3CZtN1lSoRd90kJl9sTWPTvLH9l36Vdf+3qcR/cYn4lZXhlrTk6BGa8sVgIWJYAoTRbJjUOlXeA7e7n2E41rd2MaD8T/1+m6Nn9LsA2fdW/pyhSCgC0ywGr5bxn7Kn1/9SNpqhVK40LMw7xhbOTmYqOLMLYZmq/uFXnpGHlhm0P1/ZHlhWzUmQRJPbIlMCpifLhU0wWZFP0UOtXmOY7VGNJwH2RTE8KLvAnDreXZRoMpSjqiDrjHp1y0kGDDeXkV+mK+onROTTz5YqNEZ1gBWUufhYbKMkMPPQr+9rBZZF2p6/AkcZvh/Ng/gjw3PEfsG7fMAICHkkhd3p8/NdAsTMOk6uMFcJ+cNEOSisEOF9rI66ZlwvAbvI19746KJbV8CN0MA=='
AVIF_HEIC_ALPHA = 'AAAAGGZ0eXBoZWljAAAAAGhlaWNtaWYxAAACFm1ldGEAAAAAAAAAIWhkbHIAAAAAAAAAAHBpY3QAAAAAAAAAAAAAAAAAAAAADnBpdG0AAAAAAAEAAAAsaWxvYwAAAABEAAACAAEAAAABAAACNgAAAlYAAgAAAAEAAASMAAAA/gAAADhpaW5mAAAAAAACAAAAFWluZmUCAAAAAAEAAGh2YzEAAAAAFWluZmUCAAAAAAIAAGh2YzEAAAAAGmlyZWYAAAAAAAAADmF1eGwAAgABAAEAAAFdaXBycAAAATppcGNvAAAAdWh2Y0MBAWAAAACQAAAAAABd8AD8//j4AAAPA6AAAQAXQAEMAf//BAgAAAMAnigAAAMAAB66AkChAAEAKEIBAQQIAAADAJ4oAAADAAAekAQQYst1cmVzcBDQUEAAAAMAQAAABkKiAAEACEQBwXMYMAiQAAAAFGlzcGUAAAAAAAAAQAAAADAAAABxaHZjQwEBYAAAAJAAAAAAAF3wAPz8+PgAAA8DoAABABdAAQwB//8ECAAAAwCf6AAAAwAAHroCQKEAAQAmQgEBBAgAAAMAn+gAAAMAAB7AggxZbq5MrmwIAAADAAgAAAMAyECiAAEABkQBwXPAiQAAADhhdXhDAAAAAHVybjptcGVnOm1wZWdCOmNpY3A6c3lzdGVtczphdXhpbGlhcnk6YWxwaGEAAAAAG2lwbWEAAAAAAAAAAgABAoGCAAIDg4KEAAADXG1kYXQAAAJSKAGvBXjuWLItuEyTxTwPe/2f9Qoap+zhr+z9BC2nfr8m2xEfcGQvsyLuZO2UJ9gDcFUX/S2IDbv1b1N7o5tacCgSkaUOQeu5LrQC//yZYoPVNi3tpqajej8BwgMmO+6ImCW9iFw8ldAw+19nC8OvjvzoAH51qRmRlijf/dEXFaev0/q+E7Aw0sHpjuClrIRiS3Jmh13dUC0d9/K8YDeeb02BXWrfOEunG1pLZjtY5JbOtSpen4vIXGKKkyppjnRlCVRjLge3XnR1lH8ZTYTtv/dZ+Qfo8I6FNLJuv7d70AljC4b68H7HBrin/XSgJeG6TsgPU2eb0fOLZU+mxRcmQJPT1nLZPD7EKrcr1P2N0mW+ayZba34e0I4jCgs0moMmMBGvBDCx/hvwm/Ao5u6TcJm03WVKhF33SQmX2xNY9O8sf2XfpV1/7epxH9xifiVleGWtOToEZryxWAhYlgChNFsmNQ6Vd4Dt7ufYTjWt3YxoPxP/X6bo2f0uwDZ91b+nKFIKALTLAavlvGfsqfX/1I2mqFUrjQszDvGFs5OZio4swthmar+4VeekYeWGbQ/X9keWFbNSZBEk9siUwKmJ8uFTTBZkU/RQ61eY5jtUY0nAfZFMTwou8CcOt5dlGgylKOqIOuMenXLSQYMN5eRX6Yr6idE5NPPlio0RnWAFZS5+FhsoyQw89Cv72sFlkXanr8CRxm+H82D+CPDc8R+wbt8wAgIeSSF3enz810CxMw6Tq4wVwn5w0Q5KKwQ4X2sjrpmXC8Bu8jX3vjooltXwI3QwAAAA+igBrgzwurkb9ApHTQWXBRODIoZ1k/wkZjffhfHu7DL+LR/ntC/HxwmOwDqDq/CCrXWqZ/hccL/8OSJZ9/Hv/0TP/k58dT3udgZC4WPkELmBaTtJQ6RuFYEqSuSm/2rMSM2V5YNTbAiIylc7muczupyCPMq06T82SquOcJASqQKeoDEMgMOU00nLSjXdrPQ9IhEmXPejT5ut/R+M+a/KFQuIxI1oEmRS1I3j6Uxm7KOppvZQrgq9ltTs9ukPa7e7UtgCWZx5KO+EiNMxuzQUY/9WQlCX7mETQ25CBXpApRgV/LWpKNqN2hWs1qjOkv65Oz4cfR+b+b/Q/8A='
def avif_src(x, y): return [230, 20, 30] if 8 <= x < 24 and 8 <= y < 24 else [min(255, x * 4), min(255, y * 5), 255 - x * 2]
def avif_photo(x, y):
    s = math.sin(x / 9) * math.cos(y / 7) * 40
    return [max(0, min(255, round(v))) for v in (120 + s + x / 2, 90 - s + y / 2, 160 + s / 2)] + [255]
def avif_psnr(px, w, h, want):
    se = n = 0
    for y in range(h):
        for x in range(w):
            o, wv = (y * w + x) * 4, want(x, y)
            for c in range(3): se += (px[o + c] - wv[c]) ** 2; n += 1
    return 99.0 if se == 0 else 10 * math.log10(255 * 255 * n / se)
def avif_layer(): return js('return __T.layerData(0)')
def avif_feature(**sw):
    """The switches of the AVIF / HEIC feature that Paint runs (browser: its own decoder first, worker: the codecs in a
    worker, codecs: HMP's codecs may run)."""
    return js("const f = __T.app.ext.features.find(x => x.feature.id === 'files.avif-heic').feature; Object.assign(f.switches, arguments[0]); return Object.assign({}, f.switches)", sw)
def avif_jobs():
    """How many jobs the AVIF / HEIC worker has been given."""
    return js("const q = [...__T.app.ext.queues.entries()].find(([k]) => k.includes('avif-worker.mjs')); return q ? q[1].seq : 0")
def avif_page_fetched(name): return js("return performance.getEntriesByType('resource').some(e => e.name.includes(arguments[0]))", name)

@part('avif and heic')
def _():
    install_e()
    # which files the page fetches is read from resource timing, whose buffer (250 entries) the earlier parts fill up
    js('performance.setResourceTimingBufferSize(100000); performance.clearResourceTimings()')
    W, H = 160, 120
    picture(W, H, avif_photo, 'photo.png')
    menu('File', 'Save as…'); dlg_wait('Save as')
    types = js("return [...__T.topDlg().querySelectorAll('select option')].map(o => o.value)")
    check('Save as offers AVIF, not HEIC', 'avif' in types and 'heic' not in types, str(types))
    close_dialogs()
    data, notes, asked = save_through('avif', answers={'Quality': 80}, title='AVIF options', shot_name='e-avif-options-1280', what='File > Save as AVIF: AVIF options (Quality 80, Lossless, Encoder speed, Keep transparency)')
    check('AVIF options window opens', asked)
    check('an AVIF file is made', bool(data) and data[4:8] == b'ftyp' and b'avif' in data[8:32], str(notes))
    from PIL import Image
    im = Image.open(io.BytesIO(data)).convert('RGBA'); pil = [v for p in im.getdata() for v in p]
    q = avif_psnr(pil, W, H, avif_photo)
    check('Pillow (libavif) reads the AVIF: PSNR above 35 dB at quality 80', im.size == (W, H) and q > 35, f'{q:.1f} dB, {len(data)} bytes')
    jobs = avif_jobs()
    st = open_bytes(data, 'saved.avif', 'image/avif'); lw, lh, px = avif_layer()
    q1 = avif_psnr(px, lw, lh, avif_photo)
    check('reopened in Paint (the browser decoder): PSNR above 35 dB', (lw, lh) == (W, H) and q1 > 35 and avif_jobs() == jobs, f'{q1:.1f} dB, worker jobs {jobs} -> {avif_jobs()}')
    avif_feature(browser=False)
    try:
        st = open_bytes(data, 'saved.avif', 'image/avif'); lw2, lh2, px2 = avif_layer()
        q2 = avif_psnr(px2, lw2, lh2, avif_photo)
        diff = max(abs(a - b) for a, b in zip(px, px2))
        check("reopened with HMP's decoder in the worker (browser decoder off): PSNR above 35 dB, as the browser's", (lw2, lh2) == (W, H) and q2 > 35 and diff <= 4 and avif_jobs() == jobs + 1, f'{q2:.1f} dB, largest difference {diff}, worker jobs {jobs} -> {avif_jobs()}')
    finally: avif_feature(browser=True)
    jobs = avif_jobs()
    st = open_bytes(base64.b64decode(AVIF_HEIC), 'photo.heic', 'image/heic'); hw, hh, hp = avif_layer()
    qh = avif_psnr(hp, hw, hh, avif_src)
    check('a HEIC photo opens (HMP decoder in the worker): 64 x 48, PSNR above 45 dB', (hw, hh) == (64, 48) and qh > 45 and avif_jobs() == jobs + 1, f'{qh:.1f} dB, worker jobs {jobs} -> {avif_jobs()}, status: {js("return __T.status()")}')
    js('__T.app.view.zoomTo(6)'); time.sleep(.3)
    shot('e-heic-open-1280', 'a HEIC photo opened in Firefox with HMP\'s HEIC decoder (synthetic 64 x 48)')
    st = open_bytes(base64.b64decode(AVIF_HEIC_ALPHA), 'alpha.heic', 'image/heic'); aw, ah, ap = avif_layer()
    check('HEIC with alpha: the alpha picture is kept', (aw, ah) == (64, 48) and all(ap[(20 * 64 + x) * 4 + 3] == min(255, 4 * x) for x in range(64)), str([ap[(20 * 64 + x) * 4 + 3] for x in range(0, 64, 9)]))
    avif_feature(codecs=False)
    try:
        open_bytes(base64.b64decode(AVIF_HEIC), 'photo.heic', 'image/heic')
        msg = js('return __T.status()')
        check('no HEIC decoder: one friendly sentence', msg == "This HEIC photo can't be opened in this browser. Open it in Safari, or set the iPhone camera to Most Compatible to take JPEG photos.", msg)
        shot('e-heic-note-1280', 'the HEIC note in the status bar when no HEIC decoder can run')
        data2, notes2, asked2 = save_through('avif')
        check('no AVIF encoder: a PNG is saved instead, with one sentence', bool(data2) and data2[:4] == b'\x89PNG' and any('PNG file was made instead' in n for n in notes2), str(notes2))
    finally: avif_feature(codecs=True)
    check('so far the HEIC decoder ran only in the worker', not avif_page_fetched('hevc_dec.wasm'))
    avif_feature(worker=False)
    try:
        jobs = avif_jobs()
        st = open_bytes(base64.b64decode(AVIF_HEIC), 'photo.heic', 'image/heic'); pw, ph, pp = avif_layer()
        check('HEIC on the page when no worker can run: the same picture', (pw, ph) == (64, 48) and pp == hp and avif_jobs() == jobs and avif_page_fetched('hevc_dec.wasm'), f'worker jobs {jobs} -> {avif_jobs()}')
    finally: avif_feature(worker=True)
    # Cancel while the AVIF encoder works: nothing is saved, the picture is unchanged
    js("""const w = 2400, h = 1800, d = new Uint8ClampedArray(w * h * 4); for (let i = 0, y = 0; y < h; y++) for (let x = 0; x < w; x++, i += 4) { d[i] = x * 255 / w; d[i + 1] = y * 255 / h; d[i + 2] = (x ^ y) & 255; d[i + 3] = 255; } __T.setPicture(w, h, d, 'big.png');""")
    before = js('return __T.state()')
    js('__E.start("avif")'); dlg_wait('AVIF options', 30); dlg_field('Encoder speed', 'slow'); dlg_btn('Save')
    moving = wait(lambda: js("const p = document.querySelector('#dlg-paint .pt-progress'); return !!p && !p.hidden && p.querySelector('progress').value > 0 && !!p.querySelector('button')"), 60)
    check('the AVIF encoder shows its progress with a Cancel button', moving)
    shot('e-avif-progress-1280', 'saving a big picture as AVIF: progress bar with Cancel')
    js("document.querySelector('#dlg-paint .pt-progress button')?.click()")
    wait(lambda: js('return __E.done'), 30)
    check('Cancel: nothing is saved', js('return __E.res') is None, str(js('return __E.res'))[:200])
    check('Cancel: the picture is unchanged and Paint says so', js('return __T.state()') == before and 'Nothing was saved' in js('return __T.status()'), js('return __T.status()'))

@part('avif and heic', 390)
def _():
    install_e()
    picture(64, 48, lambda x, y: avif_src(x, y) + [255])
    js('__E.start("avif")')
    check('phone: AVIF options opens', dlg_wait('AVIF options', 30)); phone_fit('AVIF options'); shot('e-avif-options-390', 'AVIF options at phone width')
    dlg_btn('Cancel'); wait(lambda: js('return __E.done'), 20)
    check('Cancel in AVIF options saves nothing', js('return __E.res') is None)

# ---- EXR, HDR toning, ICO and TGA (files/exr.mjs, files/ico-tga.mjs, colour/tonemap.mjs) ----
# Paste-ready for test-paint-e.py: uses only its helpers (part, check, js, ajs, wait, shot, st, idle, picture, open_bytes,
# install_e, save_through, dlg_wait, dlg_btn, dlg_field, phone_fit) and struct / base64 / time, which it imports.
def exr_bytes(w, h, fn, half=False):
    """An uncompressed scanline OpenEXR file made here (channels A, B, G, R as 32-bit float or 16-bit half) from fn(x, y) -> (r, g, b, a)."""
    pt, code = (1, 'e') if half else (2, 'f')
    def attr(name, typ, data): return name.encode() + b'\0' + typ.encode() + b'\0' + struct.pack('<i', len(data)) + data
    box = struct.pack('<4i', 0, 0, w - 1, h - 1)
    head = (struct.pack('<ii', 20000630, 2)
            + attr('channels', 'chlist', b''.join(c.encode() + b'\0' + struct.pack('<iB3xii', pt, 0, 1, 1) for c in 'ABGR') + b'\0')
            + attr('compression', 'compression', b'\0') + attr('dataWindow', 'box2i', box) + attr('displayWindow', 'box2i', box)
            + attr('lineOrder', 'lineOrder', b'\0') + attr('pixelAspectRatio', 'float', struct.pack('<f', 1))
            + attr('screenWindowCenter', 'v2f', struct.pack('<ff', 0, 0)) + attr('screenWindowWidth', 'float', struct.pack('<f', 1)) + b'\0')
    lines = []
    for y in range(h):
        px = [fn(x, y) for x in range(w)]
        data = b''.join(struct.pack(f'<{w}{code}', *[p[c] for p in px]) for c in (3, 2, 1, 0))
        lines.append(struct.pack('<ii', y, len(data)) + data)
    at, table = len(head) + 8 * h, b''
    for l in lines: table += struct.pack('<Q', at); at += len(l)
    return head + table + b''.join(lines)
def srgb_lin(k):
    v = k / 255
    return v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4
SKY = lambda x, y: (4 * srgb_lin(x), 4 * srgb_lin(255 - x), 4 * srgb_lin(x * 7 & 255), 1.0)  # 4 times as bright as 8-bit sRGB levels
def ico_dir(b):
    """[(size, 'png' | 'bmp')] of an ICO file (read here)."""
    out = []
    for i in range(struct.unpack_from('<H', b, 4)[0]):
        size, off = b[6 + 16 * i] or 256, struct.unpack_from('<I', b, 6 + 16 * i + 12)[0]
        out.append((size, 'png' if b[off:off + 4] == b'\x89PNG' else 'bmp'))
    return out
def open_waiting(data, name):
    """Starts opening bytes as a file and leaves it running (a window may come); __E.op gets the state afterwards."""
    js("__E.op = undefined; __E.open(__E.unb64(arguments[0]), arguments[1]).then(s => __E.op = s, e => __E.op = 'ERR ' + (e && e.message || e))", base64.b64encode(data).decode(), name)
def preview_mean():
    """The mean red value of the HDR toning preview."""
    return js("const c = __T.topDlg()?.querySelector('canvas.pt-hdr-preview'); if (!c) return null; const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let s = 0; for (let i = 0; i < d.length; i += 4) s += d[i]; return s / (d.length / 4)")
def exposure_value(): return js("return +__T.topDlg().querySelector('input[type=number][aria-label=\"Exposure\"]').value")
def same_visible(a, b):
    """Two RGBA lists agree: alpha everywhere, colour where alpha > 0 (EXR keeps no colour under fully transparent pixels)."""
    return len(a) == len(b) and all(a[i + 3] == b[i + 3] and (a[i + 3] == 0 or a[i:i + 3] == b[i:i + 3]) for i in range(0, len(a), 4))

@part('exr ico tga')
def _():
    install_e()
    # an EXR brighter than white: the HDR toning window; its preview follows Exposure; Open gives the chosen 8-bit picture
    open_waiting(exr_bytes(256, 16, SKY), 'sky.exr')
    check('EXR brighter than white: the HDR toning window comes', dlg_wait('HDR toning', 60))
    start = exposure_value()
    dlg_field('Exposure', 0); time.sleep(.6); bright = preview_mean()
    dlg_btn('Auto'); time.sleep(.6); auto, dark = exposure_value(), preview_mean()
    check('Auto darkens a picture brighter than white and the preview follows', auto < -1 and bright is not None and dark is not None and bright > dark + 20, f'start {start}, Auto {auto}, mean red at 0 EV {bright}, at Auto {dark}')
    dlg_field('Exposure', -2); time.sleep(.4)
    shot('e-hdr-toning-1280', 'HDR toning while an EXR brighter than white opens: method, exposure, gamma, Auto, preview')
    dlg_btn('Open'); wait(lambda: js('return __E.op !== undefined'), 60); idle()
    s = st()
    check('opened as sky.exr, 256 x 16, one layer', [s['file'], s['w'], s['h'], s['layers']] == ['sky.exr', 256, 16, 1], str(s))
    px, want = js('return __T.layerData()')[2], []
    for y in range(16):
        for x in range(256): want += [x, 255 - x, x * 7 & 255, 255]
    check('-2 EV of a picture 4 times as bright as white gives back exactly its 8-bit levels', px == want, str([(i // 4, px[i:i + 4], want[i:i + 4]) for i in range(0, len(px), 4) if px[i:i + 4] != want[i:i + 4]][:4]))
    # save as EXR: the options window (16-bit Half and ZIP at first); the file opens back with the very same pixels
    picture(64, 32, lambda x, y: [x * 4, y * 8, 255 - x * 4, (x * 37 + y * 11) % 256])
    orig = js('return __T.layerData()')[2]
    data, notes, asked = save_through('exr', title='EXR options', shot_name='e-exr-options-1280', what='EXR options: bit depth (16-bit Half, 32-bit Float) and compression (ZIP, None)')
    check('EXR save asks for the bit depth and compression', asked and data is not None and data[:4] == b'\x76\x2f\x31\x01', str(notes))
    check('saved EXR: 16-bit Half channels, ZIP compression', data is not None and b'A\0\x01\0\0\0' in data and b'compression\0compression\0\x01\0\0\0\x03' in data)
    s = open_bytes(data or b'', 'back.exr'); idle()
    check('the saved EXR opens again (no window) with the very same pixels and alpha', isinstance(s, dict) and s['file'] == 'back.exr' and same_visible(js('return __T.layerData()')[2], orig), str(s)[:300])
    data, notes, asked = save_through('exr', {'Bit depth': 'float', 'Compression': 'none'}, title='EXR options')
    check('saved EXR: 32-bit Float, no compression, when chosen', data is not None and b'A\0\x02\0\0\0' in data and b'compression\0compression\0\x01\0\0\0\x00' in data)
    s = open_bytes(data or b'', 'float.exr'); idle()
    check('the 32-bit EXR opens again with the very same pixels and alpha', isinstance(s, dict) and same_visible(js('return __T.layerData()')[2], orig), str(s)[:300])
    # save as ICO: the sizes window (16, 32, 48 and 256 at first); 256 as PNG, the others as bitmaps; the browser reads it
    data, notes, asked = save_through('ico', title='Icon sizes', shot_name='e-ico-sizes-1280', what='Icon sizes: 16 to 256 pixels (16, 32, 48 and 256 ticked at first)')
    check('ICO save asks for the sizes', asked and data is not None, str(notes))
    check('the icon holds 16, 32, 48 (bitmaps) and 256 (PNG)', data is not None and ico_dir(data) == [(16, 'bmp'), (32, 'bmp'), (48, 'bmp'), (256, 'png')], str(data and ico_dir(data)))
    check('a note says the wide picture was centred on a transparent square', any('square' in n for n in notes), str(notes))
    r = ajs("""(async () => { const b = await createImageBitmap(new Blob([__E.unb64(arguments[0])], { type: 'image/x-icon' })), c = document.createElement('canvas'); c.width = b.width; c.height = b.height;
      const g = c.getContext('2d'); g.drawImage(b, 0, 0); return [b.width, b.height, Array.from(g.getImageData(0, 0, 1, 1).data), Array.from(g.getImageData(b.width >> 1, b.height >> 1, 1, 1).data)]; })().then(done, e => done('ERR ' + e.message))""", base64.b64encode(data or b'').decode())
    check('the browser reads the icon: square, transparent above the picture, the picture in the middle', isinstance(r, list) and r[0] == r[1] and r[0] in (16, 32, 48, 256) and r[2][3] == 0 and abs(r[3][3] - 80) <= 3 and all(abs(a - b) <= 4 for a, b in zip(r[3][:3], [128, 128, 127])), str(r))
    data, notes, asked = save_through('ico', {'64 × 64': True, '256 × 256': False}, title='Icon sizes')
    check('ICO with the sizes chosen: 16, 32, 48 and 64', data is not None and ico_dir(data) == [(16, 'bmp'), (32, 'bmp'), (48, 'bmp'), (64, 'bmp')], str(data and ico_dir(data)))
    js('__E.start("ico")'); dlg_wait('Icon sizes', 30)
    for n in (16, 24, 32, 48, 64, 128, 256): dlg_field(f'{n} × {n}', False)
    dlg_btn('Save'); time.sleep(.4)
    check('no size ticked: the window stays and says what to do', js('return __T.dlgTitle()') == 'Icon sizes' and 'Tick at least one size' in (js('return __T.topDlg().textContent') or ''))
    dlg_btn('Cancel'); wait(lambda: js('return __E.done'), 20)
    check('Cancel saves no icon', js('return __E.res') is None)
    # save as TGA with RLE: 32 bits with alpha, top-left origin, TGA 2.0 footer; opens back with the very same pixels
    data, notes, asked = save_through('tga', {'RLE compression': True}, title='TGA options', shot_name='e-tga-options-1280', what='TGA options: RLE compression')
    check('TGA save asks about RLE', asked and data is not None, str(notes))
    check('saved TGA: RLE, 32 bits with 8 alpha bits, top-left origin, TGA 2.0 footer', data is not None and data[2] == 10 and data[16] == 32 and data[17] == 0x28 and data[-18:] == b'TRUEVISION-XFILE.\0', str(data[:18] if data else None))
    s = open_bytes(data or b'', 'back.tga'); idle()
    check('the saved TGA opens again with the very same pixels and alpha', isinstance(s, dict) and s['file'] == 'back.tga' and same_visible(js('return __T.layerData()')[2], orig), str(s)[:300])

@part('exr ico tga', 390)
def _():
    install_e()
    before = st()['file']
    open_waiting(exr_bytes(256, 16, SKY), 'sky.exr')
    check('phone: HDR toning opens', dlg_wait('HDR toning', 60)); phone_fit('HDR toning'); shot('e-hdr-toning-390', 'HDR toning at phone width')
    dlg_btn('Cancel'); wait(lambda: js('return __E.op !== undefined'), 30)
    check('phone: Cancel in HDR toning opens nothing', st()['file'] == before, str(st()))
    for ext, title, name in (('exr', 'EXR options', 'e-exr-options-390'), ('ico', 'Icon sizes', 'e-ico-sizes-390'), ('tga', 'TGA options', 'e-tga-options-390')):
        js('__E.start(arguments[0])', ext)
        check(f'phone: {title} opens', dlg_wait(title, 30)); phone_fit(title); shot(name, f'{title} at phone width')
        dlg_btn('Cancel'); wait(lambda: js('return __E.done'), 20)
        check(f'phone: Cancel in {title} saves nothing', js('return __E.res') is None)

RAW_TEST = 'visual-viewers/paint/ext/files/test/camera-raw.mjs?v=0'
def raw_files():
    """Synthetic raw files from the camera raw node test's own builders, kept in the page as __RAW."""
    return ajs("""import(new URL(arguments[0], location.href).href).then(async m => {
      window.__RAW = { chart: await m.makeDng({ w: 640, h: 440, scene: m.chart }), tall: await m.makeDng({ w: 480, h: 330, scene: m.chart, orientation: 6 }),
        lj: await m.makeDng({ w: 256, h: 176, scene: m.chart, compression: 7, tiles: [64, 64] }),
        nef: m.previewRaw('tiff'), none: m.previewRaw('none') };
      window.__RAWP = m.chartPatch; window.__RAWNO = (await import(new URL('visual-viewers/paint/ext/files/raw-import.mjs?v=0', location.href).href)).NO_PREVIEW;
      done(Object.values(window.__RAW).map(b => b.length));
    }, e => done('ERR ' + e))""", RAW_TEST)
def raw_open(name, key):
    """Starts opening __RAW[key] without waiting for it (the Camera Raw window waits for an answer)."""
    js("window.__rawDone = null; __T.app.openFile(new File([__RAW[arguments[1]]], arguments[0])).then(() => { window.__rawDone = 'ok'; }, e => { window.__rawDone = 'ERR ' + e; })", name, key)
def raw_worker():
    """[started, ready, broken] of Paint's queue for raw-worker.mjs, or None when there is none."""
    return js("const q = [...__T.app.ext.queues.entries()].find(([k]) => k.includes('raw-worker.mjs')); return q ? [!!q[1].w, !!q[1].ready, !!q[1].broken] : null")
def raw_canvas_px(i, j):
    """The Camera Raw preview's pixel at the centre of chart patch (i, j)."""
    return js("""const c = __T.topDlg()?.querySelector('canvas'); if (!c || !c.width) return null; const [fx, fy] = __RAWP(arguments[0], arguments[1]);
      return Array.from(c.getContext('2d').getImageData(Math.floor(fx * c.width), Math.floor(fy * c.height), 1, 1).data)""", i, j)
def raw_doc_px(i, j, turned=False):
    """The opened picture's pixel at the centre of chart patch (i, j) (turned: the chart was stored with orientation 6)."""
    return js("""const a = __T.app, [fx, fy] = __RAWP(arguments[0], arguments[1]), W = a.doc.width, H = a.doc.height;
      return arguments[2] ? __T.lp((1 - fy) * W, fx * H) : __T.lp(fx * W, fy * H)""", i, j, turned)
def raw_ready(t=40): return wait(lambda: (raw_canvas_px(3, 3) or [0, 0, 0, 0])[3] == 255, t)
def raw_dlg_text(): return js("return __T.topDlg()?.textContent || ''")
neutral = lambda p, tol=8: p is not None and abs(p[0] - p[1]) <= tol and abs(p[2] - p[1]) <= tol

@part('camera raw')
def _():
    check('camera raw: test files made', isinstance(raw_files(), list))
    before = st()
    raw_open('chart.dng', 'chart')
    if not check('camera raw: a DNG opens the Camera Raw window', dlg_wait('Camera Raw', 40), str(js('return __T.dlgTitle()'))): return
    check('camera raw: the preview is drawn', raw_ready())
    g0, red = raw_canvas_px(3, 3), raw_canvas_px(2, 2)
    check('camera raw: preview gray patch is neutral (as shot)', neutral(g0), str(g0))
    check('camera raw: preview red patch is red', red and red[0] > red[1] + 60 and red[0] > red[2] + 50, str(red))
    check('camera raw: the as-shot white balance is shown', 'As shot: 6,5' in raw_dlg_text(), raw_dlg_text()[:200])
    dlg_field('White balance', 'tungsten')
    check('camera raw: Tungsten white balance makes the daylight preview blue', wait(lambda: (lambda p: p and p[2] > p[0] + 25)(raw_canvas_px(3, 3)), 30), str(raw_canvas_px(3, 3)))
    check('camera raw: the new white balance is shown', 'Now: 2,850 K' in raw_dlg_text(), raw_dlg_text()[:200])
    dlg_field('White balance', 'as-shot')
    check('camera raw: back to As shot', wait(lambda: neutral(raw_canvas_px(3, 3)), 30), str(raw_canvas_px(3, 3)))
    dlg_field('Exposure', '1')
    check('camera raw: Exposure +1 EV brightens the preview', wait(lambda: (lambda p: p and p[1] > g0[1] + 25 and neutral(p))(raw_canvas_px(3, 3)), 30), f'{g0} -> {raw_canvas_px(3, 3)}')
    shot('e-raw-camera-raw', 'Camera Raw window at 1280x800: synthetic colour chart DNG, Exposure +1 EV')
    check('camera raw: Open', dlg_btn('Open'))
    check('camera raw: the DNG is developed', wait(lambda: js('return __rawDone') == 'ok', 60) and idle(), str(js('return __rawDone')))
    s = st()
    check('camera raw: full size picture opened', [s['w'], s['h'], s['file']] == [640, 440, 'chart.dng'], str(s))
    g, r, wh = raw_doc_px(3, 3), raw_doc_px(2, 2), raw_doc_px(0, 3)
    check('camera raw: gray patch neutral and brighter with +1 EV', neutral(g) and g[1] > 190, str(g))
    check('camera raw: red patch red', r[0] > r[1] + 60 and r[0] > r[2] + 50, str(r))
    check('camera raw: white patch white', min(wh[:3]) >= 250, str(wh))
    wk = raw_worker()
    check('camera raw: the work ran in the raw worker', wk is not None and wk[1] and not wk[2], str(wk))
    shot('e-raw-opened', 'the developed colour chart DNG in Paint at 1280x800')
    r2 = ajs("__T.app.openFile(new File([__RAW.nef], 'camera.nef')).then(() => done(__T.state()), e => done('ERR ' + e))")
    check("camera raw: a NEF opens the camera's preview, turned upright", isinstance(r2, dict) and [r2['w'], r2['h']] == [32, 48], str(r2))
    check("camera raw: the note says how to get the raw data", 'Adobe DNG Converter' in js('return __T.status()'), js('return __T.status()'))
    idle(); time.sleep(.5)
    lp = js('return __T.lp(3, 44)')
    check('camera raw: the preview is turned by its orientation', lp[0] > 200 and lp[2] > 200, str(lp))
    shot('e-raw-preview-note', "a NEF opened as the camera's preview, with the note in the status bar")
    r3 = ajs("__T.app.openFile(new File([__RAW.none], 'nothing.orf')).then(() => done(__T.state()), e => done('ERR ' + e))")
    check('camera raw: a raw without any picture gets a friendly message', js('return __T.status()') == js('return __RAWNO'), js('return __T.status()'))
    check('camera raw: and the open picture stays', isinstance(r3, dict) and [r3['w'], r3['h']] == [32, 48], str(r3))
    raw_open('lossless.dng', 'lj')
    if check('camera raw: a lossless JPEG DNG opens the Camera Raw window', dlg_wait('Camera Raw', 40)):
        check('camera raw: its preview is drawn (UTIF in the worker)', raw_ready())
        dlg_btn('Open')
        check('camera raw: the lossless JPEG DNG is developed', wait(lambda: js('return __rawDone') == 'ok', 60) and idle() and [st()['w'], st()['h']] == [256, 176], str(st()))
        g, r = raw_doc_px(3, 3), raw_doc_px(2, 2)
        check('camera raw: lossless JPEG DNG colours (gray neutral, red red)', neutral(g) and r[0] > r[1] + 60, f'{g} {r}')
        wk = raw_worker()
        check('camera raw: the raw worker is still working', wk is not None and wk[1] and not wk[2], str(wk))
    before = st()
    raw_open('chart.dng', 'chart')
    if check('camera raw: the Camera Raw window opens again', dlg_wait('Camera Raw', 40)):
        dlg_btn('Cancel')
        check('camera raw: Cancel while the preview is being made ends the opening', wait(lambda: js('return __rawDone') == 'ok', 20), str(js('return __rawDone')))
        s = st()
        check('camera raw: and changes nothing', [s['w'], s['h'], s['file'], s['steps']] == [before['w'], before['h'], before['file'], before['steps']], f'{before} -> {s}')

@part('camera raw', 390)
def _():
    check('phone: camera raw test files made', isinstance(raw_files(), list))
    before = st()
    raw_open('tall.dng', 'tall')
    if not check('phone: the Camera Raw window opens', dlg_wait('Camera Raw', 40)): return
    check('phone: the Camera Raw preview is drawn', raw_ready())
    c = js("const c = __T.topDlg().querySelector('canvas'); return [c.width, c.height]")
    check('phone: the preview is upright (orientation 6)', c[1] > c[0], str(c))
    phone_fit('Camera Raw')
    shot('e-raw-camera-raw-390', 'Camera Raw window at phone width (390 px): a portrait DNG (orientation 6)')
    dlg_btn('Cancel')
    check('phone: Cancel ends the opening', wait(lambda: js('return __rawDone') == 'ok', 20), str(js('return __rawDone')))
    s = st()
    check('phone: Cancel in Camera Raw changes nothing', [s['w'], s['h'], s['file'], s['steps']] == [before['w'], before['h'], before['file'], before['steps']], f'{before} -> {s}')
    raw_open('tall.dng', 'tall')
    if dlg_wait('Camera Raw', 40):
        dlg_btn('Open')
        check('phone: a portrait DNG opens upright', wait(lambda: js('return __rawDone') == 'ok', 60) and idle() and [st()['w'], st()['h']] == [330, 480], str(st()))
        g = raw_doc_px(3, 3, True)
        check('phone: its gray patch is neutral', neutral(g), str(g))

def main(page='index_dev.html', only=None):
    only = set(only or ONLY)
    signal.signal(signal.SIGTERM, lambda *a: sys.exit(1))
    serve(page)
    try:
        for width in (1280, 390):
            todo = [(n, w, f) for n, w, f in PARTS if w == width and (not only or n in only or n == 'start')]
            if not [p for p in todo if p[0] != 'start'] and only: continue
            launch(width, 800 if width == 1280 else 844)
            if not check(f'Paint opens at {width} px', open_paint()): continue
            for name, w, fn in todo:
                with section(name if width == 1280 else name + ' (phone)'):
                    fn()
                    close_dialogs()
            errs = js('return __errs') or []
            check(f'no page errors at {width} px', not [e for e in errs if 'paint' in e.lower()], str(errs[:8]))
            warns = js('return __warns') or []
            check(f'every feature of group E started at {width} px', not [x for x in warns if 'could not' in x and ('colour' in x or 'files' in x)], str(warns[:6]))
    finally:
        try: quit_()
        finally:
            if srv: srv.shutdown()
            print('\nScreenshots:', flush=True)
            for p, what in SHOT_LIST: print(' ', p, '-', what)
            shutil.rmtree(tmp, ignore_errors=True)  # this run's own folder; screenshots kept with PAINT_SHOTS are elsewhere
    print(f'\n{len(passes)} passed, {len(fails)} failed')
    if fails: print('FAILED:', *fails, sep='\n  ')
    return 1 if fails else 0

if __name__ == '__main__':
    sys.exit(main(sys.argv[1] if len(sys.argv) > 1 else 'index_dev.html'))
