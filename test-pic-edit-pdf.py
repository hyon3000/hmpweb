#!/usr/bin/env python3.12
"""Headless Firefox test: the PDF picture scanner (visual-viewers/pic-scan/pdf.mjs) in the real PDF viewer.
Opens a synthetic PDF in index_dev.html, imports the scanner in the page, builds ctx.pages the way doc-picture-dom.mjs pdfPages() does and
calls scan() directly. Boxes are checked against the known placements at two zoom levels, and the colour on the page canvas at the middle of each
box is checked too. image() is checked for the stored JPEG (byte for byte) and for a decoded Flate picture (PNG).
Run: taskset -c 0-15 nice -n 10 python3.12 test-pic-edit-pdf.py [index_dev.html]"""
import functools, http.server, io, pathlib, shutil, sys, tempfile, threading, time, zlib
from PIL import Image
from selenium import webdriver
import os as _os, sys as _sys; _sys.path.append(_os.path.join(_os.path.dirname(_os.path.abspath(__file__)), 'tests')); import page_modules  # in-page import() gets the page's own copy of each module (same ?v tag)
from selenium.webdriver.common.by import By
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service

page = sys.argv[1] if len(sys.argv) > 1 else 'index_dev.html'
root = pathlib.Path(__file__).resolve().parent
tmp = pathlib.Path(tempfile.mkdtemp(prefix='hmp-picpdf-'))
fails = []
def check(name, ok, info=''):
    print(('PASS ' if ok else 'FAIL ') + name, info, flush=True)
    if not ok: fails.append(name)

# ---- the synthetic PDF ------------------------------------------------------------------------------------------------
def rgb(w, h, f): return b''.join(bytes(f(x, y)) for y in range(h) for x in range(w))
im = Image.new('RGB', (80, 80), (0, 200, 0)); jb = io.BytesIO(); im.save(jb, 'JPEG', quality=90); JPEG = jb.getvalue()
flate = lambda d: zlib.compress(d)
def img(w, h, data, extra='/Filter /FlateDecode'): return (f'/Type /XObject /Subtype /Image /Width {w} /Height {h} /ColorSpace /DeviceRGB /BitsPerComponent 8 {extra}', data)
objs = {
  1: '<< /Type /Catalog /Pages 2 0 R >>', 2: '<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>',
  3: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] /Resources << /XObject << /ImA 20 0 R /ImB 21 0 R /ImD 23 0 R /ImF 24 0 R /Fm1 30 0 R >> >> /Contents 6 0 R >>',
  4: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Rotate 90 /Resources << /XObject << /ImA 20 0 R /ImB 21 0 R >> >> /Contents 8 0 R >>',
  6: ('', b'q 100 0 0 60 20 210 cm /ImA Do Q q 80 0 0 80 150 180 cm /ImB Do Q q 1 0 0 1 0 0 cm /Fm1 Do Q q 80 0 0 50 60 200 cm /ImD Do Q q 110 10 50 60 re W n q 100 0 0 60 110 10 cm /ImF Do Q Q\n'),
  8: ('', b'q 0 50 -100 0 140 30 cm /ImA Do Q q 60 0 0 60 200 100 cm /ImB Do Q\n'),
  20: img(60, 40, flate(rgb(60, 40, lambda x, y: (255, 0, 0) if x < 30 else (0, 0, 255)))),
  21: img(80, 80, JPEG, '/Filter /DCTDecode'), 23: img(8, 8, flate(rgb(8, 8, lambda x, y: (255, 0, 255)))), 24: img(8, 8, flate(rgb(8, 8, lambda x, y: (0, 255, 255)))), 25: img(8, 8, flate(rgb(8, 8, lambda x, y: (255, 255, 0)))),
  30: ('/Type /XObject /Subtype /Form /BBox [0 0 300 300] /Matrix [1 0 0 1 10 0] /Resources << /XObject << /ImC 25 0 R >> >>', b'q 60 0 0 60 30 70 cm /ImC Do Q\n'),
}
out = bytearray(b'%PDF-1.5\n%\xe2\xe3\xcf\xd3\n'); offs = {}
for n in sorted(objs):
    o = objs[n]; offs[n] = len(out)
    if isinstance(o, str): out += f'{n} 0 obj\n{o}\nendobj\n'.encode('latin1')
    else: out += f'{n} 0 obj\n<< {o[0]} /Length {len(o[1])} >>\nstream\n'.encode('latin1') + o[1] + b'\nendstream\nendobj\n'
x = len(out); mx = max(objs); out += f'xref\n0 {mx + 1}\n0000000000 65535 f \n'.encode()
for n in range(1, mx + 1): out += (f'{offs[n]:010d} 00000 n \n' if n in offs else '0000000000 65535 f \n').encode()
out += f'trailer\n<< /Size {mx + 1} /Root 1 0 R >>\nstartxref\n{x}\n%%EOF\n'.encode()
pdf = tmp / 'pics.pdf'; pdf.write_bytes(out)
# expected: (x, y, w, h) in pt from the page's top-left as shown, colour at the middle of the visible part
EXPECT = {0: [((20, 30, 100, 60), 'red-blue'), ((150, 40, 80, 80), 'green'), ((40, 170, 60, 60), 'yellow'), ((60, 50, 80, 50), 'magenta'), ((110, 230, 50, 60), 'cyan')], 1: [((30, 40, 50, 100), 'red-blue')]}

class H(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a, **k): pass
    def handle(self):
        try: super().handle()
        except (BrokenPipeError, ConnectionResetError): pass
srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(H, directory=str(root))); threading.Thread(target=srv.serve_forever, daemon=True).start()
url = f'http://127.0.0.1:{srv.server_address[1]}/{page}'
prof = tempfile.mkdtemp(prefix='ffp-')
o = Options(); o.add_argument('-headless'); o.add_argument('-profile'); o.add_argument(prof); o.add_argument('--width=1280'); o.add_argument('--height=900')
d = page_modules.install(webdriver.Firefox(options=o, service=Service('/home/a/.cache/selenium/geckodriver/linux64/0.37.1/geckodriver')))
js = d.execute_script
def wait(cond, t=30, step=.3):
    end = time.time() + t
    while time.time() < end:
        try:
            if cond(): return True
        except Exception: pass
        time.sleep(step)
    return False

# the scanner, run inside the page; ctx.pages built like doc-picture-dom.mjs pdfPages()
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
  const out = [];
  for (const e of res) {
    const p = pages.find(q => q.index === e.page), k = p.rect.width / p.ptW, cv = p.el.querySelector('canvas'), cr = cv.getBoundingClientRect();
    const cx = (e.x + e.width * 0.25) * k * cv.width / p.rect.width, cy = (e.y + e.height * 0.25) * k * cv.height / p.rect.height;
    const px = cv.getContext('2d') ? null : null; let col = null;
    try { const c2 = document.createElement('canvas'); c2.width = 1; c2.height = 1; const x2 = c2.getContext('2d'); x2.drawImage(cv, Math.round(cx) - 1, Math.round(cy) - 1, 3, 3, 0, 0, 1, 1); col = [...x2.getImageData(0, 0, 1, 1).data]; } catch (err) { col = String(err); }
    out.push({ id: e.id, page: e.page, x: e.x, y: e.y, w: e.width, h: e.height, crop: e.crop, z: e.z, can: e.can, rotation: e.rotation ?? null, col, scale: k });
  }
  window.__scan = res; done({ out, nPages: pages.length });
})().catch(e => done({ error: String(e && e.stack || e) }));"""
IMG = """const done = arguments[arguments.length-1];
(async () => { const r = window.__scan, o = []; for (const e of r) { try { const im = await Promise.race([e.image(), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 8000))]); o.push({ id: e.id, mime: im.mime, px: [im.pxWidth, im.pxHeight], len: im.bytes.length, head: [...im.bytes.slice(0, 4)], b64: im.mime === 'image/jpeg' ? btoa(String.fromCharCode(...im.bytes)) : null }); } catch (err) { o.push({ id: e.id, error: String(err) }); } } done(o); })();"""
def near(a, b, t=0.8): return all(abs(p - q) <= t for p, q in zip(a, b))
def classify(c):
    if not isinstance(c, list): return str(c)
    r, g, b = c[:3]
    if r > 200 and g < 70 and b < 70: return 'red'
    if b > 200 and r < 70 and g < 70: return 'blue'
    if g > 140 and r < 90 and b < 90: return 'green'
    if r > 200 and g > 200 and b < 80: return 'yellow'
    if r > 200 and b > 200 and g < 70: return 'magenta'
    if g > 200 and b > 200 and r < 70: return 'cyan'
    return 'other'

try:
    d.get(url); time.sleep(3)
    d.set_script_timeout(60)
    d.find_element(By.ID, 'midi').send_keys(str(pdf))
    ready = wait(lambda: js("const f=document.querySelector('#hmp-visual-stage iframe');return !!f&&!!f.contentDocument&&f.contentDocument.querySelectorAll('.page[data-page-number] canvas').length>=1"), 60)
    check('the PDF opens in the viewer', ready)
    if not ready: raise SystemExit
    for zoom in (None, 1.6):
        if zoom:
            js("const a=document.querySelector('#hmp-visual-stage iframe').contentWindow.PDFViewerApplication;a.pdfViewer.currentScaleValue=arguments[0]", zoom); time.sleep(2.5)
            wait(lambda: js("const a=document.querySelector('#hmp-visual-stage iframe').contentWindow.PDFViewerApplication;const v=a.pdfViewer.getPageView(0);return v&&v.renderingState===3"), 30)
        tag = f'zoom {zoom or "default"}'
        r = d.execute_async_script(SCAN)
        if 'error' in r: check(f'{tag}: scan() runs', False, r['error']); continue
        res = r['out']; p0 = [e for e in res if e['page'] == 0]; p1 = [e for e in res if e['page'] == 1]
        scale = p0[0]['scale'] if p0 else 0
        check(f'{tag}: page 1 gives 5 pictures', len(p0) == 5, str(len(p0)))
        for (box, colour), e in zip(EXPECT[0], sorted(p0, key=lambda q: q['z'])):
            check(f'{tag}: box {box} found', near((e['x'], e['y'], e['w'], e['h']), box), str((round(e['x'], 1), round(e['y'], 1), round(e['w'], 1), round(e['h'], 1))))
            c = classify(e['col']); okc = c == colour if colour != 'red-blue' else c == 'red'
            check(f'{tag}: the canvas shows {colour} at a quarter of {box}', okc, str(e['col']))
        f = [e for e in p0 if abs(e['y'] - 230) < 2][0] if p0 else None
        check(f'{tag}: the clipped picture reports a 50 % crop on the right', f and abs(f['crop']['r'] - 0.5) < 0.02 and f['crop']['l'] == 0, str(f and f['crop']))
        check(f'{tag}: rotated page: the upright picture is found with all tools', len(p1) == 2 and any(near((e['x'], e['y'], e['w'], e['h']), (30, 40, 50, 100)) and e['can']['move'] for e in p1), str(p1 and [(e['x'], e['y'], e['w'], e['h'], e['can']['move']) for e in p1]))
        check(f'{tag}: rotated page: the picture turned by the file can move but not resize or crop', any(e['can']['move'] and (not e['can']['resize']) and (not e['can']['crop']) and e['can']['delete'] and e['rotation'] is not None for e in p1))
        check(f'{tag}: z order follows painting order', [e['z'] for e in sorted(p0, key=lambda q: q['z'])] == sorted(e['z'] for e in p0) and len({e['z'] for e in p0}) == 5)
        check(f'{tag}: the scale really changed' if zoom else f'{tag}: scale known', scale > 0 and (zoom is None or scale > 1.4), f'scale={scale:.2f}')
    ims = d.execute_async_script(IMG)
    bykey = {i['id']: i for i in ims}
    jp = [i for i in ims if i.get('mime') == 'image/jpeg']
    import base64
    check('image(): the JPEG comes back exactly as stored in the file', len(jp) >= 1 and base64.b64decode(jp[0]['b64']) == JPEG, str(jp and (jp[0]['len'], len(JPEG))))
    pn = [i for i in ims if i.get('mime') == 'image/png']
    check('image(): flate pictures come back as PNG with their pixel size', len(pn) >= 3 and all(i['head'] == [137, 80, 78, 71] for i in pn) and any(i['px'] == [60, 40] for i in pn), str(pn[:2]))
    check('image(): no picture failed', not [i for i in ims if 'error' in i], str([i for i in ims if 'error' in i]))
finally:
    try: d.quit()
    except Exception: pass
    shutil.rmtree(prof, ignore_errors=True); shutil.rmtree(tmp, ignore_errors=True)
print('FAILED: ' + ', '.join(fails) if fails else 'ALL PASSED'); sys.exit(1 if fails else 0)
