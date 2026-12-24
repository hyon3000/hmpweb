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
            if not keep: shutil.rmtree(tmp, ignore_errors=True)
            else: shutil.rmtree(dl, ignore_errors=True)
    print(f'\n{len(passes)} passed, {len(fails)} failed')
    if fails: print('FAILED:', *fails, sep='\n  ')
    return 1 if fails else 0

if __name__ == '__main__':
    sys.exit(main(sys.argv[1] if len(sys.argv) > 1 else 'index_dev.html'))
