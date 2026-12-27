#!/usr/bin/env python3.12
"""Headless Firefox, end to end: editing the pictures a PDF already holds, from the UI (docs/picture-editing.md, family pdf).
Click selects; resize (corner, edge); crop (double-click, handle, Enter); drag and arrow keys; z buttons and keys; copy / cut / paste; delete; undo / redo;
a picture on a /Rotate 90 page, a turned picture (move only), a picture inside a form; text edit + picture edits in ONE save; Save As and reopen;
a password-protected PDF; phone width (fullZoom trick); screenshots. Poppler (pdftoppm, pdfimages) checks the saved files.
Run: taskset -c 0-15 nice -n 10 python3.12 test-pic-edit-pdf-ui.py [index_dev.html] [shots_dir]
Env: HMP_BIG=0 skips the 954 MB file. Needs pdftoppm, pdfimages and node (NODE=/path/to/node) for the password file; those parts skip when a tool is missing.
The PDF is built here (synthetic); nothing comes from user folders."""
import functools, http.server, io, json, os, pathlib, re, shutil, subprocess, sys, tempfile, threading, time, zlib
from PIL import Image
from selenium import webdriver
import os as _os, sys as _sys; _sys.path.append(_os.path.join(_os.path.dirname(_os.path.abspath(__file__)), 'tests')); import page_modules  # in-page import() gets the page's own copy of each module (same ?v tag)
from selenium.webdriver.common.by import By
from selenium.webdriver.common.keys import Keys
from selenium.webdriver.common.action_chains import ActionChains
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service

page = sys.argv[1] if len(sys.argv) > 1 else 'index_dev.html'
shots = pathlib.Path(sys.argv[2] if len(sys.argv) > 2 else tempfile.mkdtemp(prefix='hmp-pdfui-shots-')); shots.mkdir(parents=True, exist_ok=True)
root = pathlib.Path(__file__).resolve().parent
tmp = pathlib.Path(tempfile.mkdtemp(prefix='hmp-pdfui-'))
NODE = os.environ.get('NODE') or shutil.which('node') or '/home/a/build/emsdk/node/24.19.0_64bit/bin/node'
STOP = os.environ.get('STOP_AFTER', '')
fails = []
def check(name, ok, info=''):
    print(('PASS ' if ok else 'FAIL ') + name, info, flush=True)
    if not ok: fails.append(name)

# ---- the synthetic PDF ------------------------------------------------------------------------------------------------
def rgb(w, h, f): return b''.join(bytes(f(x, y)) for y in range(h) for x in range(w))
im = Image.new('RGB', (80, 80), (0, 200, 0)); jb = io.BytesIO(); im.save(jb, 'JPEG', quality=90); JPEG = jb.getvalue()
def img(w, h, data, extra='/Filter /FlateDecode'): return (f'/Type /XObject /Subtype /Image /Width {w} /Height {h} /ColorSpace /DeviceRGB /BitsPerComponent 8 {extra}', data)
RED, BLUE = (255, 0, 0), (0, 0, 255)
def build_pdf(objs, head=b'%PDF-1.5\n%\xe2\xe3\xcf\xd3\n', base=0):
    out = bytearray(); offs = {}; HL = len(head); base -= 0
    for n in sorted(objs):
        o = objs[n]; offs[n] = len(out) + HL + base
        if isinstance(o, str): out += f'{n} 0 obj\n{o}\nendobj\n'.encode('latin1')
        else: out += f'{n} 0 obj\n<< {o[0]} /Length {len(o[1])} >>\nstream\n'.encode('latin1') + o[1] + b'\nendstream\nendobj\n'
    x = len(out) + HL + base; mx = max(objs); out += f'xref\n0 {mx + 1}\n0000000000 65535 f \n'.encode()
    for n in range(1, mx + 1): out += (f'{offs[n]:010d} 00000 n \n' if n in offs else '0000000000 65535 f \n').encode()
    out += f'trailer\n<< /Size {mx + 1} /Root 1 0 R /ID [<00112233445566778899aabbccddeeff> <00112233445566778899aabbccddeeff>] >>\nstartxref\n{x}\n%%EOF\n'.encode()
    return head + bytes(out)
FONT = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>'
OBJS = {
  1: '<< /Type /Catalog /Pages 2 0 R >>', 2: '<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>',
  3: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] /Resources << /Font << /F1 31 0 R >> /XObject << /ImA 20 0 R /ImB 21 0 R /ImD 23 0 R /ImF 24 0 R /Fm1 30 0 R >> >> /Contents 6 0 R >>',
  4: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Rotate 90 /Resources << /Font << /F1 31 0 R >> /XObject << /ImA 20 0 R /ImB 21 0 R >> >> /Contents 8 0 R >>',
  6: ('', b'BT /F1 16 Tf 20 280 Td (Hello world) Tj ET q 100 0 0 60 20 210 cm /ImA Do Q q 80 0 0 80 150 180 cm /ImB Do Q q 1 0 0 1 0 0 cm /Fm1 Do Q q 80 0 0 50 60 200 cm /ImD Do Q q 110 10 50 60 re W n q 100 0 0 60 110 10 cm /ImF Do Q Q\n'),
  8: ('', b'BT /F1 14 Tf 150 20 Td (Second page) Tj ET q 0 50 -100 0 140 30 cm /ImA Do Q q 60 0 0 60 200 100 cm /ImB Do Q\n'),
  20: img(60, 40, zlib.compress(rgb(60, 40, lambda x, y: RED if x < 30 else BLUE))), 21: img(80, 80, JPEG, '/Filter /DCTDecode'),
  23: img(8, 8, zlib.compress(rgb(8, 8, lambda x, y: (255, 0, 255)))), 24: img(8, 8, zlib.compress(rgb(8, 8, lambda x, y: (0, 255, 255)))), 25: img(8, 8, zlib.compress(rgb(8, 8, lambda x, y: (255, 255, 0)))),
  30: ('/Type /XObject /Subtype /Form /BBox [0 0 300 300] /Matrix [1 0 0 1 10 0] /Resources << /XObject << /ImC 25 0 R >> >>', b'q 60 0 0 60 30 70 cm /ImC Do Q\n'),
  31: FONT,
}
PDF = tmp / 'pics.pdf'; PDF.write_bytes(build_pdf(OBJS))
# placements in shown pt (x, y, w, h), page index
A0 = (20, 30, 100, 60); B0 = (150, 40, 80, 80); C0 = (40, 170, 60, 60); D0 = (60, 50, 80, 50); F0 = (110, 230, 50, 60); G0 = (30, 40, 50, 100); H0 = (100, 200, 60, 60)
IDS = {'A': 'img:0:0:60x40', 'B': 'img:0:1:80x80', 'C': 'img:0:2:8x8', 'D': 'img:0:3:8x8', 'F': 'img:0:4:8x8', 'G': 'img:1:0:60x40', 'H': 'img:1:1:80x80'}

class H(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a, **k): pass
    def handle(self):
        try: super().handle()
        except (BrokenPipeError, ConnectionResetError): pass
srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(H, directory=str(root))); threading.Thread(target=srv.serve_forever, daemon=True).start()
url = f'http://127.0.0.1:{srv.server_address[1]}/{page}'
GECKO = '/home/a/.cache/selenium/geckodriver/linux64/0.37.1/geckodriver'
d = None; prof = None
def quit_():
    global d, prof
    if d:
        try: d.quit()
        except Exception: pass
        d = None
    if prof: shutil.rmtree(prof, ignore_errors=True); prof = None
def launch(w=1280, h=800, dpp=None):
    global d, prof
    quit_()
    o = Options(); o.add_argument('-headless'); prof = tempfile.mkdtemp(prefix='ffp-'); o.add_argument('-profile'); o.add_argument(prof); o.add_argument(f'--width={w}'); o.add_argument(f'--height={h}')
    d = page_modules.install(webdriver.Firefox(options=o, service=Service(GECKO))); d.set_window_size(w, h); d.set_script_timeout(120); d.get(url); time.sleep(3)
    if dpp:
        d.set_context('chrome'); d.execute_script("gBrowser.selectedBrowser.browsingContext.fullZoom=arguments[0]", dpp); d.set_context('content'); time.sleep(1)
def js(s, *a): return d.execute_script(s, *a)
def wait(cond, t=25, step=.3):
    end = time.time() + t
    while time.time() < end:
        try:
            if cond(): return True
        except Exception: pass
        time.sleep(step)
    return False
def firefox_rss_mb():
    r = subprocess.run(['bash', '-c', "ps -eo rss,args | grep -i '[f]irefox' | grep -F \"%s\" | awk '{s+=$1} END {print s/1024}'" % prof.split('/')[-1]], capture_output=True, text=True)
    try: return float(r.stdout.strip() or 0)
    except ValueError: return 0
def open_file(p, ready=None, t=90):
    d.find_element(By.ID, 'midi').send_keys(str(p))
    return wait(ready or (lambda: js("const f=document.querySelector('#hmp-visual-stage iframe');return !!f&&!!f.contentDocument&&f.contentDocument.querySelectorAll('.page[data-page-number] canvas').length>=1")), t, .5)
def act(): return ActionChains(d)
def click(x, y, double=False):
    a = act(); pa = a.w3c_actions.pointer_action; pa.move_to_location(x, y); pa.click()
    if double: pa.click()
    a.perform()
def drag(x0, y0, x1, y1, steps=8, pause=0.02):
    a = act(); pa = a.w3c_actions.pointer_action; pa.move_to_location(x0, y0); pa.pointer_down()
    for i in range(1, steps + 1): pa.move_to_location(x0 + (x1 - x0) * i / steps, y0 + (y1 - y0) * i / steps); pa.pause(pause)
    pa.pointer_up(); a.perform()
def press(*keys, mods=()):
    a = act()
    for m in mods: a.key_down(m)
    for k in keys: a.send_keys(k)
    for m in reversed(mods): a.key_up(m)
    a.perform()
CTRL, SHIFT = Keys.CONTROL, Keys.SHIFT
def sess(expr): return js("const s=hmpVisualSessionNow();return " + expr)
def edits(): return js("""const de=hmpVisualSessionNow().docEdit;const o={};for(const [k,v] of de.store.edits){if(/^(pic|img):|^zorder$/.test(k)){o[k]=k.startsWith('pic:')?{w:v.width,h:v.height,at:v.at,crop:v.crop||null,mime:v.image.mime}:Array.isArray(v)?v:{id:v.id,ref:v.ref,at:v.at||null,width:v.width,height:v.height,crop:v.crop||null,deleted:!!v.deleted}}}return o""")
def sel(): return js("const c=hmpVisualSessionNow().pics;return c?c.selected:null")
def cropping(): return js("const c=hmpVisualSessionNow().pics;return !!(c&&c.cropping)")
def layer(key): return js("const e=document.querySelector('.hmp-pic[data-key=\"'+arguments[0]+'\"]');if(!e)return null;const r=e.getBoundingClientRect();return {l:r.left,t:r.top,w:r.width,h:r.height,z:+e.style.zIndex,sel:e.hasAttribute('data-sel')}", key)
def handle(key, h): return js("const e=document.querySelector('.hmp-pic[data-key=\"'+arguments[0]+'\"] i[data-h=\"'+arguments[1]+'\"]');if(!e)return null;const r=e.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}", key, h)
def bar(): return js("const b=document.querySelector('.hmp-pic-bar');if(!b||b.hidden)return null;const r=b.getBoundingClientRect();return {l:r.left,t:r.top,w:r.width,h:r.height,btn:[...b.querySelectorAll('button')].filter(x=>!x.hidden).map(x=>({c:x.dataset.cmd,off:x.disabled,t:x.title}))}")
def barclick(cmd): js("document.querySelector('.hmp-pic-bar button[data-cmd=\"'+arguments[0]+'\"]').click()", cmd)
def shot(name): p = shots / (name + '.png'); d.save_screenshot(str(p)); print('SHOT', p, flush=True); return p
def center(r): return r['l'] + r['w'] / 2, r['t'] + r['h'] / 2
def pagebox(n):   # client rectangle of PDF page n (1-based) and px per pt
    r = js("""const f=document.querySelector('#hmp-visual-stage iframe'),fr=f.getBoundingClientRect(),w=f.contentDocument.querySelector('.page[data-page-number="'+arguments[0]+'"] .canvasWrapper');if(!w)return null;const r=w.getBoundingClientRect();return {l:fr.left+f.clientLeft+r.left,t:fr.top+f.clientTop+r.top,w:r.width,h:r.height}""", n)
    return r
PWIDTH = {2: 200}   # page widths in pt (the rotated page 2 is 200 wide as shown)
def at(n, box, fx=0.5, fy=0.5):  # client point at a fraction of a shown-pt box on page n
    p = pagebox(n); pw = PWIDTH.get(n, 300); k = p['w'] / pw
    return p['l'] + (box[0] + box[2] * fx) * k, p['t'] + (box[1] + box[3] * fy) * k, k
def goto_page(n):
    js("document.querySelector('#hmp-visual-stage iframe').contentWindow.PDFViewerApplication.pdfViewer.currentPageNumber=arguments[0]", n)
    wait(lambda: (lambda p: p and 0 < p['t'] < 600)(pagebox(n)), 10); time.sleep(1.2)
def export_async():
    return d.execute_async_script("""const cb=arguments[arguments.length-1];const de=hmpVisualSessionNow().docEdit;const parts=[];
      de.exportTo({format:'same',onChunk:async c=>{parts.push(typeof c==='string'?new TextEncoder().encode(c):new Uint8Array(await (c instanceof Blob?c.arrayBuffer():c)))},signal:undefined,onProgress(){}}).then(()=>{let n=0;for(const p of parts)n+=p.length;const o=new Uint8Array(n);let q=0;for(const p of parts){o.set(p,q);q+=p.length}cb({ok:true,data:Array.from(o)})}).catch(e=>cb({ok:false,err:String(e&&e.message||e)}))""")
def ppm(file, pg, pw=''):
    base = tmp / 'rr'
    for f in tmp.glob('rr-*.ppm'): f.unlink()
    subprocess.run(['pdftoppm', '-r', '72', '-cropbox', '-f', str(pg), '-l', str(pg), *(['-upw', pw] if pw else []), str(file), str(base)], capture_output=True)
    f = next(tmp.glob('rr-*.ppm')); b = f.read_bytes(); f.unlink()
    m = re.match(rb'P6\s+(\d+)\s+(\d+)\s+255\s', b); W, o = int(m.group(1)), m.end()
    return lambda x, y: tuple(b[o + (int(round(y)) * W + int(round(x))) * 3: o + (int(round(y)) * W + int(round(x))) * 3 + 3])
def col(c):
    r, g, b = c
    if r > 200 and g < 70 and b < 70: return 'red'
    if b > 200 and r < 70 and g < 70: return 'blue'
    if g > 130 and r < 90 and b < 90: return 'green'
    if r > 200 and g > 200 and b < 80: return 'yellow'
    if r > 200 and b > 200 and g < 70: return 'magenta'
    if g > 200 and b > 200 and r < 70: return 'cyan'
    if r > 235 and g > 235 and b > 235: return 'white'
    return '?'
def probe(px, x, y, want, msg): c = col(px(x, y)); check(f'{msg}: ({x:.0f},{y:.0f}) is {want}', c == want, f'got {c} {px(x, y)}')
SCAN = """const done = arguments[arguments.length-1];
(async () => {
  const container = document.querySelector('#hmp-visual-stage'), pages = [];
  for (const f of container.querySelectorAll('iframe')) {
    let d, app; try { d = f.contentDocument; app = f.contentWindow?.PDFViewerApplication; } catch { continue; }
    if (!d || !app?.pdfViewer) continue;
    const fr = f.getBoundingClientRect(), ox = fr.left + f.clientLeft, oy = fr.top + f.clientTop;
    for (const el of d.querySelectorAll('.page[data-page-number]')) {
      const n = +el.dataset.pageNumber, pv = app.pdfViewer.getPageView?.(n - 1), view = pv?.pdfPage?.view; if (!view) continue;
      let w = view[2] - view[0], h = view[3] - view[1]; if (((pv.rotation || 0) + (pv.pdfPage.rotate || 0)) % 180) [w, h] = [h, w];
      const inner = el.querySelector('.canvasWrapper') || el, r = inner.getBoundingClientRect(); if (!r.width) continue;
      pages.push({ index: n - 1, el, rect: { left: r.left + ox, top: r.top + oy, width: r.width, height: r.height }, ptW: w, ptH: h });
    }
  }
  const frame = container.querySelector('iframe'), file = frame.contentWindow.HMPPdfBridge?.getFile?.();
  const mod = await import('/visual-viewers/pic-scan/pdf.mjs?v=0');
  const res = await mod.scan({ container, ext: 'pdf', file, api: null, pages, signal: new AbortController().signal });
  done(res.map(e => ({ id: e.id, page: e.page, x: e.x, y: e.y, w: e.width, h: e.height, crop: e.crop, z: e.z, can: e.can, over: !!e.overText })));
})().catch(e => done({ error: String(e && e.stack || e) }));"""
def scan(): return d.execute_async_script(SCAN)
def near(a, b, t=1.5): return all(abs(p - q) <= t for p, q in zip(a, b))
def box_of(e): return (e['x'], e['y'], e['w'], e['h'])

try:
    launch(1280, 800)
    check('the PDF opens in the viewer', open_file(PDF))
    time.sleep(2.5)
    check('the picture module is not loaded before the first press', not js("return performance.getEntriesByType('resource').some(r=>/doc-picture\\.mjs/.test(r.name))"))
    shot('01-pdf-1280')
    # ---------------- select ----------------
    x, y, k = at(1, A0, .2, .3); click(x, y)
    check('click on an existing picture selects it (first press loads the tools)', wait(lambda: sel() == IDS['A'], 40), str(sel()))
    L = wait(lambda: layer(IDS['A']) and layer(IDS['A'])['sel'], 10) and layer(IDS['A'])
    px0, py0, _ = at(1, A0, 0, 0)
    check('the outline sits on the picture (20,30 pt, 100 x 60)', bool(L) and abs(L['l'] - px0) < 3 and abs(L['t'] - py0) < 3 and abs(L['w'] - 100 * k) < 3, str(L))
    b = bar(); check('toolbar: Crop, 4 order buttons, Copy, Cut, Delete', bool(b) and [x['c'] for x in b['btn']][:8] == ['crop', 'front', 'forward', 'backward', 'back', 'copy', 'cut', 'del'], str(b and [x['c'] for x in b['btn']]))
    shot('02-A-selected-1280')
    x, y, _ = at(1, D0, .5, .8); click(x, y); check('overlapping pictures: the topmost (D, painted later) is selected', wait(lambda: sel() == IDS['D'], 15), str(sel()))
    x, y, _ = at(1, (20, 6, 110, 14)); click(x, y); time.sleep(.7)
    check('a click on text deselects the picture and reaches the text', sel() is None, str(sel()))
    if STOP == 'select': raise SystemExit
    # ---------------- nudge, undo, redo ----------------
    x, y, _ = at(1, A0, .2, .3); click(x, y); wait(lambda: sel() == IDS['A'])
    press(Keys.ARROW_RIGHT); press(Keys.ARROW_RIGHT); press(Keys.ARROW_DOWN, mods=(SHIFT,)); time.sleep(.6)
    e = edits().get(IDS['A'])
    check('arrows nudge 1 pt, Shift+arrow 10 pt', bool(e) and e.get('at') and abs(e['at']['x'] - 22) < 1.2 and abs(e['at']['y'] - 40) < 1.2, str(e and e.get('at')))
    check('the entry keeps the scanner record as ref', bool(e) and e['ref']['page'] == 0 and abs(e['ref']['width'] - 100) < 1 and e['ref']['kind'] == 'page', str(e and e['ref']))
    press('z', mods=(CTRL,)); time.sleep(.5); check('Ctrl+Z takes the nudges back (one step)', IDS['A'] not in edits(), str(list(edits())))
    press('y', mods=(CTRL,)); time.sleep(.5); check('Ctrl+Y brings them back', IDS['A'] in edits())
    js("hmpVisualSessionNow().docEdit.undo()"); time.sleep(.5)
    # ---------------- resize ----------------
    click(*at(1, A0, .2, .3)[:2]); wait(lambda: sel() == IDS['A'])
    h = handle(IDS['A'], 'se'); drag(h['x'], h['y'], h['x'] + 40, h['y'] + 3); time.sleep(.7)
    e = edits().get(IDS['A']); a = layer(IDS['A'])
    check('corner drag resizes and keeps the shape', bool(e) and abs(e['width'] / e['height'] - 100 / 60) < 0.03 and e['width'] > 100 / 1 + 15, str(e and (e['width'], e['height'])))
    check('resize at the south-east corner leaves the top-left where it was (no "at")', e and not e.get('at'), str(e and e.get('at')))
    h = handle(IDS['A'], 'e'); drag(h['x'], h['y'], h['x'] - 30, h['y']); time.sleep(.7); e2 = edits().get(IDS['A'])
    check('edge handle changes one side only', e2 and abs(e2['height'] - e['height']) < 0.5 and e2['width'] < e['width'] - 12, str(e2 and (e2['width'], e2['height'])))
    # ---------------- crop ----------------
    click(*center(layer(IDS['A'])), double=True)
    check('double-click starts crop mode', wait(cropping, 8))
    shot('03-crop-mode-1280')
    h = handle(IDS['A'], 'w'); drag(h['x'], h['y'], h['x'] + 25, h['y']); time.sleep(.6); e3 = edits().get(IDS['A'])
    check('crop: the west handle cuts the left side', e3 and e3['crop'] and e3['crop']['l'] > 0.05 and e3['crop']['r'] == 0, str(e3 and e3['crop']))
    check('crop: the seen width shrinks, the height stays', e3 and e3['width'] < e2['width'] - 5 and abs(e3['height'] - e2['height']) < 0.5, str(e3 and (e3['width'], e3['height'])))
    check('crop: the left edge moved, so `at` is present', e3 and e3.get('at') is not None)
    press(Keys.ENTER); check('Enter ends crop mode', wait(lambda: not cropping(), 5))
    # ---------------- move ----------------
    L = layer(IDS['A']); cx, cy = center(L); drag(cx, cy, cx + 20, cy + 70); time.sleep(.8)
    e4 = edits().get(IDS['A']); L2 = layer(IDS['A'])
    check('drag moves the picture', e4 and abs(L2['l'] - (L['l'] + 20)) < 3 and abs(L2['t'] - (L['t'] + 70)) < 3, f'{L} -> {L2}')
    check('moved picture: at is a place on page 0, in pt', e4 and e4['at'].get('kind') == 'page' and e4['at'].get('page') == 0, str(e4 and e4['at']))
    # ---------------- z order ----------------
    press(']', mods=(CTRL, SHIFT)); time.sleep(.8); z = edits().get('zorder')
    check('Ctrl+Shift+] brings it to the front (a zorder op with the scanner id)', z and z[-1]['id'] == IDS['A'][4:] and z[-1]['to'] == 'front' and z[-1]['page'] == 0, str(z))
    press('[', mods=(CTRL, SHIFT)); time.sleep(.6); z = edits().get('zorder'); check('Ctrl+Shift+[ sends it to the back', z and z[-1]['to'] == 'back', str(z[-1:]))
    barclick('front'); time.sleep(.6); z = edits().get('zorder'); check('toolbar: Bring to front', z and z[-1]['to'] == 'front', str(z[-1:]))
    check('the picture has its img: entry also for a z-only command (contract item 10)', IDS['A'] in edits())
    shot('04-A-moved-front-1280')
    if STOP == 'move': raise SystemExit
    # ---------------- copy / paste / cut ----------------
    press('c', mods=(CTRL,)); time.sleep(.5)
    press('v', mods=(CTRL,)); ok_p = wait(lambda: any(k_.startswith('pic:') for k_ in edits()), 12); ed = edits()
    pk = next((k_ for k_ in ed if k_.startswith('pic:')), None); P = ed.get(pk)
    check('Ctrl+C then Ctrl+V pastes a NEW picture with the same size, crop and original bytes (PNG)', ok_p and abs(P['w'] - e4['width']) < 0.6 and abs(P['h'] - e4['height']) < 0.6 and P['crop'] and abs(P['crop']['l'] - e3['crop']['l']) < 1e-3 and P['mime'] == 'image/png', str(P))
    check('the paste is 18 pt below and right of the original', P and abs(P['at']['x'] - (e4['at']['x'] + 18)) < 3 and abs(P['at']['y'] - (e4['at']['y'] + 18)) < 3, f"{P and P['at']} vs {e4['at']}")
    check('the pasted picture is selected', sel() == pk, str(sel()))
    shot('05-after-paste-1280')
    press('x', mods=(CTRL,)); time.sleep(.7); check('Ctrl+X removes the pasted picture (a new picture: its entry goes)', pk not in edits(), str(list(edits())))
    press('v', mods=(CTRL,)); check("and Ctrl+V puts it back from HMP's own copy", wait(lambda: any(k_.startswith('pic:') for k_ in edits()), 12))
    pk = next(k_ for k_ in edits() if k_.startswith('pic:')); PP = edits()[pk]
    # ---------------- delete + undo / redo (the JPEG) ----------------
    click(*at(1, B0, .5, .5)[:2]); check('the JPEG picture can be selected', wait(lambda: sel() == IDS['B'], 15), str(sel()))
    press(Keys.DELETE); time.sleep(.7)
    check('Delete removes it (deleted: true)', edits().get(IDS['B'], {}).get('deleted') is True, str(edits().get(IDS['B'])))
    js("hmpVisualSessionNow().docEdit.undo()"); time.sleep(.5); check('Undo brings the deleted picture back', IDS['B'] not in edits() or not edits()[IDS['B']].get('deleted'))
    js("hmpVisualSessionNow().docEdit.redo()"); time.sleep(.5); check('Redo deletes it again', edits().get(IDS['B'], {}).get('deleted') is True)
    # ---------------- a picture inside a form XObject ----------------
    click(*at(1, C0, .5, .5)[:2]); check('a picture inside a form XObject can be selected', wait(lambda: sel() == IDS['C'], 15), str(sel()))
    L = layer(IDS['C']); cx, cy = center(L); kk = at(1, C0)[2]; drag(cx, cy, cx + 50 * kk, cy - 20 * kk); time.sleep(.8)
    eC = edits().get(IDS['C']); check('the form picture moves (+50, -20 pt)', eC and eC.get('at') and abs(eC['at']['x'] - (C0[0] + 50)) < 2 and abs(eC['at']['y'] - (C0[1] - 20)) < 2, str(eC and eC.get('at')))
    # ---------------- the picture the file clips: shows as a 50 % crop ----------------
    click(*at(1, F0, .5, .5)[:2]); check('a picture the file itself clips is selectable and its box is the visible part', wait(lambda: sel() == IDS['F'], 15) and near((lambda r: ((r['l'] - at(1, (0, 0, 0, 0))[0]) / kk, (r['t'] - at(1, (0, 0, 0, 0))[1]) / kk, r['w'] / kk, r['h'] / kk))(layer(IDS['F'])), F0, 2), str(layer(IDS['F'])))
    click(5, 400)  # empty grey area: deselect
    time.sleep(.5)
    if STOP == 'page1': raise SystemExit
    # ---------------- page 2: /Rotate 90, an upright picture and a turned one ----------------
    goto_page(2); shot('06-page2-1280')
    click(*at(2, G0, .5, .5)[:2]); check('rotated page: the upright picture is selected', wait(lambda: sel() == IDS['G'], 20), str(sel()))
    L = layer(IDS['G']); p2 = pagebox(2); k2 = p2['w'] / 200
    check('rotated page: the outline is on the picture (30,40 pt, 50 x 100)', near(((L['l'] - p2['l']) / k2, (L['t'] - p2['t']) / k2, L['w'] / k2, L['h'] / k2), G0, 2), str(L))
    cx, cy = center(L); drag(cx, cy, cx + 30 * k2, cy + 20 * k2); time.sleep(.8); eG = edits().get(IDS['G'])
    check('rotated page: drag moves it (+30, +20 pt) on page 1 (0-based)', eG and eG.get('at') and eG['at']['page'] == 1 and abs(eG['at']['x'] - 60) < 2 and abs(eG['at']['y'] - 60) < 2, str(eG and eG.get('at')))
    click(*at(2, H0, .5, .5)[:2]); check('rotated page: the turned picture is selected', wait(lambda: sel() == IDS['H'], 20), str(sel()))
    b = bar(); zb = {x['c']: x for x in b['btn']} if b else {}
    check('turned picture: Crop is greyed out and its title says why', bool(zb) and zb['crop']['off'] and 'turned' in zb['crop']['t'], str(zb.get('crop')))
    check('turned picture: the order buttons and Delete stay on', bool(zb) and not zb['del']['off'] and not zb['copy']['off'], str([(k_, v['off']) for k_, v in zb.items()]))
    shot('07-turned-selected-1280')
    n_before = json.dumps(edits().get(IDS['H']))
    h = handle(IDS['H'], 'se')
    if h and h['x'] > 1: drag(h['x'], h['y'], h['x'] + 30, h['y'] + 30); time.sleep(.6)
    check('turned picture: no resize handle is offered, and nothing changed', (not h or h['x'] < 1) and json.dumps(edits().get(IDS['H'])) == n_before and sel() == IDS['H'], str((h, edits().get(IDS['H']))))
    L = layer(IDS['H']); cx, cy = center(L); drag(cx, cy, cx - 40 * k2, cy + 10 * k2); time.sleep(.8); eH = edits().get(IDS['H'])
    check('turned picture: it can be moved (-40, +10 pt)', eH and eH.get('at') and abs(eH['at']['x'] - (H0[0] - 40)) < 2 and abs(eH['at']['y'] - (H0[1] + 10)) < 2, str(eH and eH.get('at')))
    goto_page(1)
    # ---------------- text edit AND picture edits in ONE save ----------------
    sp = js("const f=document.querySelector('#hmp-visual-stage iframe'),fr=f.getBoundingClientRect();const s=[...f.contentDocument.querySelectorAll('.page[data-page-number=\"1\"] .textLayer span')].find(e=>/Hello/.test(e.textContent));if(!s)return null;const r=s.getBoundingClientRect();return {x:fr.left+f.clientLeft+r.left+r.width/2,y:fr.top+f.clientTop+r.top+r.height/2}")
    check('the text layer has the page text', bool(sp))
    if sp:
        click(sp['x'], sp['y']); time.sleep(1.2); act().send_keys('ZZ').perform(); time.sleep(1.5)
        tx = js("const de=hmpVisualSessionNow().docEdit;return de.hasEdits?de.hasEdits():null")
        shot('08-text-edited-1280')
    js("window.__dbg=[];const o=console.debug;console.debug=(...a)=>{window.__dbg.push(a.map(x=>x&&x.stack||String(x)).join(' '));o.apply(console,a)}")
    res = export_async(); print('DBG', js('return window.__dbg')) if not res.get('ok') else 0; check('Save As works with text and picture edits together', bool(res.get('ok')) and len(res.get('data', [])) > 2000, str(res)[:200])
    out = tmp / 'edited.pdf'
    if res.get('ok'):
        out.write_bytes(bytes(res['data']))
        txt = subprocess.run(['pdftotext', '-f', '1', '-l', '1', str(out), '-'], capture_output=True, text=True).stdout if shutil.which('pdftotext') else ''
        check('saved: the text change is in the file', 'ZZ' in txt, txt.strip()[:40])
        px = ppm(out, 1); at_ = e4['at']; fr = e3['crop']['l']
        sx0, sy0 = at_['x'], at_['y']; sw, sh = e4['width'], e4['height']
        probe(px, sx0 + sw * 0.95, sy0 + sh * 0.9, 'blue', 'saved: A (resized, cropped, moved) shows its right part'); probe(px, sx0 + 3, sy0 + sh * 0.9, 'red', 'saved: A shows its red part left of the colour change')
        probe(px, 30, 40, 'white', "saved: A's old place is empty"); probe(px, 190, 80, 'white', 'saved: B (deleted) is gone')
        probe(px, C0[0] + 50 + 30, C0[1] - 20 + 30, 'yellow', 'saved: C (inside the form) is at its new place'); probe(px, C0[0] + 30, C0[1] + 30 + 10, 'white', "saved: C's old place is empty")
        probe(px, F0[0] + 20, F0[1] + 30, 'cyan', 'saved: the clipped picture is unchanged'); probe(px, F0[0] + 70, F0[1] + 30, 'white', 'saved: its cut part is still cut')
        probe(px, PP['at']['x'] + PP['w'] * 0.95, PP['at']['y'] + PP['h'] * 0.9, 'blue', 'saved: the pasted picture is in the file')
        p2px = ppm(out, 2)
        probe(p2px, 60 + 10, 60 + 50, 'red', 'saved page 2: G moved (left half red)'); probe(p2px, 60 + 40, 60 + 50, 'blue', 'saved page 2: G (right half blue)')
        probe(p2px, H0[0] - 40 + 30, H0[1] + 10 + 30, 'green', 'saved page 2: the turned picture H moved'); probe(p2px, H0[0] + 30, H0[1] + 30 + 30, 'white', "saved page 2: H's old place is empty")
        if shutil.which('pdfimages'):
            n1 = len([l for l in subprocess.run(['pdfimages', '-list', '-f', '1', '-l', '1', str(out)], capture_output=True, text=True).stdout.split('\n')[2:] if l.strip()])
            check('saved: page 1 holds A, C, D, F and the pasted picture (B deleted) = 5 images', n1 == 5, str(n1))
        # ---------------- reopen in HMP: same places, sizes, crops, order ----------------
        launch(1280, 800); check('the saved PDF opens in HMP', open_file(out)); time.sleep(2.5)
        sc = scan(); p1 = [e for e in sc if e['page'] == 0]
        def find(box): return next((e for e in p1 if near(box_of(e), box, 2.5)), None)
        a2 = find((sx0, sy0, sw, sh)); check('reopened: A is where it was put, same size', a2 is not None, str([box_of(e) for e in p1]))
        check('reopened: A keeps its crop', a2 and abs(a2['crop']['l'] - fr) < 0.02, str(a2 and a2['crop']))
        check('reopened: B is gone, C is at its new place', find(B0) is None and find((C0[0] + 50, C0[1] - 20, C0[2], C0[3])) is not None)
        f2 = find(F0); check('reopened: the clipped picture still reports its 50 % crop', f2 and abs(f2['crop']['r'] - 0.5) < 0.02, str(f2 and f2['crop']))
        pz = find((PP['at']['x'], PP['at']['y'], PP['w'], PP['h'])); check('reopened: the pasted picture is there; A (brought to the front by its z command) is above it, as the editor showed', pz and a2 and pz['z'] < a2['z'], str((pz and pz['z'], a2 and a2['z'])))
        check('reopened: A is above D (it was brought to the front)', a2 and find(D0) and a2['z'] > find(D0)['z'])
        p2s = [e for e in sc if e['page'] == 1]
        check('reopened: page 2 has G and H at their new places', any(near(box_of(e), (60, 60, 50, 100), 2.5) for e in p2s) and any(near(box_of(e), (H0[0] - 40, H0[1] + 10, 60, 60), 2.5) for e in p2s), str([box_of(e) for e in p2s]))
        shot('09-reopened-1280')
        x, y, _ = at(1, (sx0, sy0, sw, sh), .5, .5); click(x, y); check('reopened: the edited picture can be selected and edited again', wait(lambda: sel() is not None and sel().startswith('img:0:'), 40), str(sel()))

    # ---------------- a password-protected PDF: open with the password, edit pictures, save, reopen with the same password ----------------
    enc = tmp / 'locked.pdf'; js_ = tmp / 'enc.mjs'
    js_.write_text(f"import fs from 'node:fs'; import {{ encryptPdf }} from '{root}/visual-viewers/password/pdf-encrypt.mjs';\nconst o = new Uint8Array(await (await encryptPdf(new Blob([fs.readFileSync('{PDF}')]), 'sesame-42')).arrayBuffer()); fs.writeFileSync('{enc}', o);\n")
    r = subprocess.run([NODE, str(js_)], capture_output=True, text=True); have_enc = enc.exists()
    check('a password-protected copy of the fixture was made (AES, with node)', have_enc, r.stderr[-200:])
    PWOPEN = "const f=document.querySelector('#hmp-visual-stage iframe');return !!f&&!!f.contentDocument&&f.contentDocument.querySelectorAll('.page[data-page-number] canvas').length>=1"
    def type_pw():   # the password box lives inside the PDF viewer frame
        okd = wait(lambda: js("const f=document.querySelector('#hmp-visual-stage iframe');return !!f&&!!f.contentDocument.querySelector('dialog[data-hmp-password][open]')"), 40)
        check('the password box asks for the password', okd)
        d.switch_to.frame(d.find_element(By.CSS_SELECTOR, '#hmp-visual-stage iframe'))
        try:
            i = d.find_element(By.CSS_SELECTOR, 'dialog[data-hmp-password] input'); i.send_keys('sesame-42'); i.send_keys(Keys.ENTER)
        finally: d.switch_to.default_content()
        return wait(lambda: js(PWOPEN), 60)
    if have_enc and not os.environ.get('SKIP_PW'):
        launch(1280, 800); d.find_element(By.ID, 'midi').send_keys(str(enc))
        check('the protected PDF opens with its password', type_pw()); time.sleep(2.5)
        click(*at(1, A0, .2, .3)[:2]); picsok = wait(lambda: sel() == IDS['A'], 40); msg = sess('s.editMessage || ""')
        check('protected PDF: a picture is selected by a click (picture tools for a PDF whose text cannot be opened)', picsok, msg)
        if picsok:
            for _ in range(3): press(Keys.ARROW_DOWN, mods=(SHIFT,))
            press(Keys.ARROW_RIGHT, mods=(SHIFT,)); time.sleep(.8)
            click(*at(1, F0, .5, .5)[:2]); wait(lambda: sel() == IDS['F']); press(Keys.DELETE); time.sleep(.7)
            eP = edits(); check('protected PDF: moved (30 down, 10 right) and a picture deleted', eP.get(IDS['A'], {}).get('at') and abs(eP[IDS['A']]['at']['y'] - 60) < 1.5 and eP.get(IDS['F'], {}).get('deleted') is True, str(eP.get(IDS['A'])))
            click(*at(1, B0, .5, .5)[:2]); wait(lambda: sel() == IDS['B'])
            h = handle(IDS['B'], 'se'); drag(h['x'], h['y'], h['x'] + 25, h['y'] + 25); time.sleep(.7)
            click(*at(1, B0, .1, .5)[:2], double=True); check('protected PDF: double-click starts crop', wait(cropping, 8))
            h = handle(IDS['B'], 'w'); drag(h['x'], h['y'], h['x'] + 20, h['y']); time.sleep(.5); press(Keys.ENTER); time.sleep(.5)
            eB = edits().get(IDS['B']); check('protected PDF: a picture is resized and cropped', bool(eB) and eB['width'] > 82 and eB['crop'] and eB['crop']['l'] > 0.05, str(eB))
            res = export_async(); check('protected PDF: Save As works', bool(res.get('ok')) and len(res.get('data', [])) > 2000, str(res)[:200])
            if res.get('ok'):
                sv = tmp / 'locked-edited.pdf'; sv.write_bytes(bytes(res['data']))
                nopw = subprocess.run(['pdftoppm', '-r', '72', '-f', '1', '-l', '1', str(sv), str(tmp / 'nopw')], capture_output=True, text=True)
                check('protected PDF: the saved file still needs its password', nopw.returncode != 0 and not list(tmp.glob('nopw*')), nopw.stderr[:80])
                px = ppm(sv, 1, 'sesame-42')
                probe(px, 40, 100, 'red', 'protected PDF: A moved (red part at its new place)'); probe(px, 30, 40, 'white', "protected PDF: A's old place is empty")
                probe(px, F0[0] + 20, F0[1] + 30, 'white', 'protected PDF: the deleted picture is gone'); probe(px, 190, 80, 'green', 'protected PDF: the JPEG is untouched')
                launch(1280, 800); d.find_element(By.ID, 'midi').send_keys(str(sv))
                check('the saved protected PDF opens with the same password', type_pw()); time.sleep(2.5)
                sc = [e for e in scan() if e['page'] == 0]
                check('reopened protected PDF: B keeps its size and crop', any(abs(e['w'] - eB['width']) < 1.5 and abs(e['h'] - eB['height']) < 1.5 and abs(e['crop']['l'] - eB['crop']['l']) < 0.02 for e in sc), str([(e['w'], e['crop']) for e in sc]))
                check('reopened protected PDF: A is at its new place, F is gone', any(near(box_of(e), (A0[0] + 10, A0[1] + 30, 100, 60), 2.5) for e in sc) and not any(near(box_of(e), F0, 2.5) for e in sc), str([box_of(e) for e in sc]))
                shot('10-protected-reopened-1280')
    # ---------------- phone width: selected and cropping ----------------
    launch(450, 844, dpp=round(450 / 390, 4)); check('phone width: the PDF opens', open_file(PDF)); time.sleep(2.5)
    vw = js("return [innerWidth, innerHeight]"); check('phone width is 390 css px', abs(vw[0] - 390) <= 3, str(vw))
    pb = pagebox(1); k = pb['w'] / 300; check('phone: the page fits the screen', pb['l'] >= -1 and pb['l'] + pb['w'] <= vw[0] + 1, str(pb))
    click(*at(1, A0, .2, .3)[:2]); check('phone: a picture is selected by a tap', wait(lambda: sel() == IDS['A'], 40), str(sel())); time.sleep(.5)
    b = bar(); check('phone: the picture toolbar is inside the screen', bool(b) and b['l'] >= -1 and b['l'] + b['w'] <= vw[0] + 1 and b['t'] >= 0, str(b and {x: b[x] for x in 'ltwh'}))
    shot('11-phone-selected-390')
    click(*at(1, A0, .1, .5)[:2], double=True); check('phone: double-tap starts crop', wait(cropping, 8)); time.sleep(.5)
    b = bar(); check('phone: the crop toolbar is inside the screen', bool(b) and b['l'] >= -1 and b['l'] + b['w'] <= vw[0] + 1 and b['t'] >= 0, str(b and {x: b[x] for x in 'ltwh'}))
    shot('12-phone-crop-390')
    # ---------------- overText (contract item 18): a picture painted over visible text sets it; invisible OCR text on top of a scan does not ----------------
    OT = {1: '<< /Type /Catalog /Pages 2 0 R >>', 2: '<< /Type /Pages /Kids [3 0 R 4 0 R 5 0 R 9 0 R] /Count 4 >>', 31: FONT, 20: OBJS[20], 21: OBJS[21],
          5: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] /Resources << /Font << /F1 31 0 R >> /XObject << /ImA 20 0 R /ImB 21 0 R >> >> /Contents 10 0 R >>',
          9: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] /Resources << /Font << /F1 31 0 R >> /XObject << /ImA 20 0 R /ImB 21 0 R >> >> /Contents 11 0 R >>',
          10: ('', b'q 300 0 0 300 0 0 cm /ImA Do Q BT /F1 40 Tf 20 240 Td (TITLE) Tj ET\n'),
          11: ('', b'BT /F1 16 Tf 20 280 Td (Header line) Tj ET q 100 0 0 100 100 150 cm /ImB Do Q BT /F1 30 Tf 110 170 Td (CAPTION) Tj ET\n'),
          3: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] /Resources << /Font << /F1 31 0 R >> /XObject << /ImA 20 0 R >> >> /Contents 6 0 R >>',
          4: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] /Resources << /Font << /F1 31 0 R >> /XObject << /ImA 20 0 R >> >> /Contents 8 0 R >>',
          6: ('', b'BT /F1 40 Tf 20 240 Td (OVER TEXT) Tj ET q 100 0 0 60 40 230 cm /ImA Do Q\n'),
          8: ('', b'q 100 0 0 60 40 230 cm /ImA Do Q BT 3 Tr /F1 40 Tf 20 240 Td (SCANNED) Tj ET\n')}
    (tmp / 'over.pdf').write_bytes(build_pdf(OT))
    launch(1280, 800); check('overText: the test PDF opens', open_file(tmp / 'over.pdf')); time.sleep(2.5)
    sc = scan(); o1 = [e for e in sc if e['page'] == 0]; o2 = [e for e in sc if e['page'] == 1]
    check('overText: a picture painted after visible text carries overText', len(o1) == 1 and o1[0]['over'] is True, str(o1))
    check('overText: a scan with invisible text painted after the image does not (glyph wins)', len(o2) == 1 and o2[0]['over'] is False, str(o2))
    goto_page(3); time.sleep(2); o3 = [e for e in scan() if e['page'] == 2]; goto_page(4); time.sleep(2); o4 = [e for e in scan() if e['page'] == 3]
    check('overText (a): a full-page photo with a title painted over it has no flag', len(o3) == 1 and o3[0]['over'] is False, str(o3))
    check('overText (b): header, photo, caption over the photo: no flag', len(o4) == 1 and o4[0]['over'] is False, str(o4))
    goto_page(1); time.sleep(1); click(*at(1, (40, 10, 100, 60), .3, .5)[:2]); check('overText: a click on the picture where the text is under it selects the picture', wait(lambda: sel() is not None and sel().startswith('img:0:'), 40), str(sel()))
    BOXJS = """const out=[];for(const D of [document,...[...document.querySelectorAll('iframe')].map(f=>{try{return f.contentDocument}catch(e){return null}}).filter(Boolean)]){const e=D.querySelector('.hmp-ov[contenteditable=true],.hmp-rb[contenteditable=true],[contenteditable=true]:not(body)');if(e)out.push(e.className||e.tagName)}return out"""
    time.sleep(1.5); bx = js(BOXJS); check('overText: and no text box or caret opens under the picture for that same click (frameClick path)', not bx, str(bx))
    press(Keys.ESCAPE); click(5, 400); time.sleep(.5); goto_page(1); time.sleep(1)
    click(*at(1, (40, 10, 100, 60), 1.4, .5)[:2]); time.sleep(2.5)   # the same line of text, right of the picture's edge (the picture is 100 pt wide, the text about 180 pt)
    bx2 = js(BOXJS); check('overText: a click on the same text outside the picture opens the text box and selects no picture', bool(bx2) and sel() is None, str((bx2, sel())))
    press(Keys.ESCAPE); click(5, 400); time.sleep(.5); goto_page(3)
    click(*at(3, (40, 40, 60, 20), .5, .5)[:2]); time.sleep(2.5)
    check('overText (a): a click on the title over the full-page photo does not select the photo (the text opens)', sel() is None and not sess("(s.pics&&s.pics.selected)||''"), str(sel()))
    check('overText (a): and the text editor started for that click', bool(sess('!!s.docEdit')))
    # ---------------- the 954 MB PDF in the browser ----------------
    if os.environ.get('HMP_BIG') != '0':
        NP = 121; objs = {1: '<< /Type /Catalog /Pages 2 0 R >>', 2: '<< /Type /Pages /Kids [' + ' '.join(f'{300 + i} 0 R' for i in range(NP)) + f'] /Count {NP} >>', 20: OBJS[20], 21: OBJS[21], 31: FONT}
        for i in range(NP):
            objs[300 + i] = f'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] /Resources << /Font << /F1 31 0 R >> /XObject << /ImA 20 0 R /ImB 21 0 R >> >> /Contents {500 + i} 0 R >>'
            objs[500 + i] = ('', f'BT /F1 16 Tf 20 280 Td (Page {i + 1} Hello) Tj ET q 100 0 0 60 20 210 cm /ImA Do Q q 80 0 0 80 150 180 cm /ImB Do Q\n'.encode())
        GAP = 954 * 1024 * 1024; headb = b'%PDF-1.5\n1000 0 obj\n<< /Length ' + str(GAP).encode() + b' >>\nstream\n'; tailb = b'\nendstream\nendobj\n'
        bigf = tmp / 'big.pdf'
        with open(bigf, 'wb') as f:
            f.write(headb); f.truncate(len(headb) + GAP); f.seek(len(headb) + GAP); f.write(tailb); f.write(build_pdf(objs, head=b'', base=len(headb) + GAP + len(tailb)))
        PWIDTH = {}; MID = 61; BIGID = f'img:{MID - 1}:0:60x40'; BIGB = f'img:{MID - 1}:1:80x80'
        launch(1280, 800); t0 = time.time(); ok_open = open_file(bigf, t=240); t_open = time.time() - t0
        check('the 954 MB PDF (121 pages) opens in the viewer', ok_open, f'{t_open:.1f} s'); rss_open = firefox_rss_mb()
        goto_page(MID); t1 = time.time(); click(*at(MID, A0, .2, .3)[:2])
        okc = wait(lambda: sel() == BIGID, 240, .1); t_sel = time.time() - t1
        check('big PDF: a picture on a middle page is selected by a click', okc, f'{t_sel:.1f} s ' + str(sess('s.editMessage || ""')))
        shot('13-big-selected-1280')
        if okc:
            press(Keys.ARROW_RIGHT, mods=(SHIFT,)); press(Keys.ARROW_DOWN, mods=(SHIFT,)); time.sleep(1)
            check('big PDF: the picture is moved 10 pt right and down', (edits().get(BIGID) or {}).get('at', {}).get('x') is not None and abs(edits()[BIGID]['at']['x'] - 30) < 1.5, str(edits().get(BIGID)))
            t3 = time.time(); click(*at(MID, B0, .5, .5)[:2]); ok2 = wait(lambda: sel() == BIGB, 20, .05); t_sel2 = time.time() - t3
            check('timing: a second click on another picture selects it within 0.5 s', ok2 and t_sel2 < 0.5, f'{t_sel2:.2f} s')
            h = handle(BIGB, 'se'); drag(h['x'], h['y'], h['x'] + 25, h['y'] + 25); time.sleep(.7)
            click(*at(MID, B0, .1, .5)[:2], double=True); wait(cropping, 8); h = handle(BIGB, 'w'); drag(h['x'], h['y'], h['x'] + 20, h['y']); time.sleep(.5); press(Keys.ENTER); time.sleep(.5)
            eBB = edits().get(BIGB); check('big PDF: a second picture is resized and cropped', bool(eBB) and eBB['width'] > 82 and eBB['crop'] and eBB['crop']['l'] > 0.05, str(eBB))
            t2 = time.time()
            r = d.execute_async_script("""const cb=arguments[arguments.length-1];const de=hmpVisualSessionNow().docEdit;let size=0,tail=null;
              de.exportTo({format:'same',onChunk:async c=>{size=c.size;tail=new Uint8Array(await c.slice(c.size-30000).arrayBuffer());},onProgress(){}}).then(()=>cb({ok:true,size,tail:Array.from(tail||[])})).catch(e=>cb({ok:false,err:String(e&&e.message||e)}))""")
            t_save = time.time() - t2; rss_save = firefox_rss_mb()
            check('big PDF: Save As finishes', bool(r.get('ok')), str(r)[:200])
            if r.get('ok'):
                tl = bytes(r['tail']); check('big PDF: the saved file is the original plus a small update (%.0f MB)' % (r['size'] / 1048576), r['size'] > GAP and r['size'] - bigf.stat().st_size < 400000, str(r['size']))
                check('big PDF: the update ends like a PDF update', b'%%EOF' in tl[-40:] and b'/Prev' in tl, tl[-80:])
                add_n = r['size'] - bigf.stat().st_size
                if 0 < add_n <= len(tl):   # the saved file = the original + the update: rebuild it on disk (sparse copy) and open it again
                    out2 = tmp / 'big-saved.pdf'; subprocess.run(['cp', '--sparse=always', str(bigf), str(out2)], check=True)
                    with open(out2, 'ab') as f: f.write(tl[-add_n:])
                    px = ppm(out2, MID); probe(px, 30 + 10, 40 + 30, 'red', 'big saved: the moved picture is at its new place'); probe(px, 30 + 3, 40 + 30, 'red', 'big saved: its left part is red'); probe(px, 24, 34, 'white', "big saved: the old place of the moved picture is empty")
                    launch(1280, 800); check('the saved 954 MB PDF opens again', open_file(out2, t=240)); goto_page(MID); time.sleep(2)
                    sc = [e for e in scan() if e['page'] == MID - 1]
                    check('big reopened: A moved by (10, 10) pt, same size', any(near(box_of(e), (30, 40, 100, 60), 2) for e in sc), str([box_of(e) for e in sc]))
                    check('big reopened: B has its new size and crop', any(abs(e['w'] - eBB['width']) < 1.5 and abs(e['crop']['l'] - eBB['crop']['l']) < 0.02 for e in sc), str([(e['w'], e['crop']) for e in sc]))
                    try: out2.unlink()
                    except OSError: pass
            print(f'BIG-NUMBERS open {t_open:.1f} s | click->selected {t_sel:.1f} s | second click {t_sel2:.2f} s | save {t_save:.1f} s | Firefox RSS after open {rss_open:.0f} MB, after save {rss_save:.0f} MB', flush=True)
        try: bigf.unlink()
        except OSError: pass
finally:
    quit_()
    if not fails and not STOP: shutil.rmtree(tmp, ignore_errors=True)
    else: print('kept', tmp)
print(f'{"FAILED" if fails else "ALL PASSED"}: {len(fails)} failed')
sys.exit(1 if fails else 0)
