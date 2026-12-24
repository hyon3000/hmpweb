#!/usr/bin/env python3.12
"""Headless Firefox test of the flow family's picture scanners (visual-viewers/pic-scan/flow.mjs): doc, rtf, html, md.
Run: taskset -c 0-15 nice -n 10 python3.12 test-pic-edit-flow.py [index_dev.html] [only,types]
Documents are made by visual-viewers/rebuild/tests/pic-flow-make.mjs (synthetic; nothing from user folders). scan() is called directly with a ctx built the way
doc-picture-dom.mjs pagesNow() builds it (unpaged views: pages = []). Screenshots go to $PIC_FLOW_SHOTS (default: a temp folder)."""
import base64, functools, http.server, json, os, pathlib, shutil, subprocess, sys, tempfile, threading, time
from selenium import webdriver
from selenium.webdriver.common.by import By
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service

page = sys.argv[1] if len(sys.argv) > 1 else 'index_dev.html'
only = set(sys.argv[2].split(',')) if len(sys.argv) > 2 else None
root = pathlib.Path(__file__).resolve().parent
NODE = os.environ.get('NODE', '/home/a/build/emsdk/node/24.19.0_64bit/bin/node')
tmp = pathlib.Path(tempfile.mkdtemp(prefix='hmp-picflow-'))
shots = pathlib.Path(os.environ.get('PIC_FLOW_SHOTS') or tmp / 'shots'); shots.mkdir(parents=True, exist_ok=True)
fails = []
def check(name, ok, info=''):
    print(('PASS ' if ok else 'FAIL ') + name, info, flush=True)
    if not ok: fails.append(name)

env = dict(os.environ, PIC_FLOW_SCRATCH=str(tmp / 'scratch'))
subprocess.run([NODE, str(root / 'visual-viewers/rebuild/tests/pic-flow-make.mjs'), str(tmp / 'fx')], check=True, env=env)
FX = tmp / 'fx'
shutil.copy(root / 'visual-viewers/rebuild/tests/fixtures/t1.doc', FX / 'plain.doc')
shutil.copy(root / 'visual-viewers/rebuild/tests/fixtures/pic-flow-float.doc', FX / 'float.doc')
shutil.copy(root / 'visual-viewers/rebuild/tests/fixtures/pic-flow-meta.doc', FX / 'meta.doc')

import struct, zlib
def tiny_png(w, h, rgb):
    raw = b''.join(b'\x00' + bytes(rgb) * w for _ in range(h))
    def ch(t, x): c = struct.pack('>I', len(x)) + t + x; return c + struct.pack('>I', zlib.crc32(t + x) & 0xffffffff)
    return b'\x89PNG\r\n\x1a\n' + ch(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 2, 0, 0, 0)) + ch(b'IDAT', zlib.compress(raw)) + ch(b'IEND', b'')
DATA = 'data:image/png;base64,' + base64.b64encode(tiny_png(80, 40, (200, 30, 30))).decode()
(FX / 'script.html').write_text('<!doctype html><body><p>Real picture:</p><img src="%s" width="120" height="60"><script>var i=new Image();i.onload=function(){document.body.appendChild(i)};i.width=70;i.height=35;i.src="%s"</script></body>' % (DATA, DATA))
(FX / 'cropped.md').write_text('# Cropped\n\nBefore\n\n<span data-hmp-crop="0.25,0,0.25,0" data-hmp-size="40,40" style="display:inline-block;overflow:hidden;vertical-align:bottom;width:40px;height:40px"><img src="%s" width="80" height="40" style="width:80px;height:40px;max-width:none;display:block;margin:0 0 0 -20px"></span>\n\nAfter\n' % DATA)

class H(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a, **k): pass
    def handle(self):
        try: super().handle()
        except (BrokenPipeError, ConnectionResetError): pass
srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(H, directory=str(root))); threading.Thread(target=srv.serve_forever, daemon=True).start()
base = f'http://127.0.0.1:{srv.server_address[1]}/'
o = Options(); o.add_argument('-headless'); o.add_argument('-profile'); o.add_argument(tempfile.mkdtemp(prefix='ffp-')); o.add_argument('--width=1280'); o.add_argument('--height=900')
d = webdriver.Firefox(options=o, service=Service('/home/a/.cache/selenium/geckodriver/linux64/0.37.1/geckodriver'))
js = d.execute_script
def wait(cond, t=40, step=.4):
    end = time.time() + t
    while time.time() < end:
        try:
            if cond(): return True
        except Exception: pass
        time.sleep(step)
    return False

SCAN = """const [ext, b64, name] = arguments, cb = arguments[arguments.length - 1];
(async () => {
  const bin = atob(b64), u8 = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
  const file = new File([u8], name), mod = await import('/visual-viewers/pic-scan/flow.mjs?t=' + Date.now());
  const container = document.querySelector('#hmp-visual-stage'), PT = 0.75, pages = [];
  const pdfFrame = [...container.querySelectorAll('iframe')].find(f => { try { return !!f.contentWindow.PDFViewerApplication?.pdfViewer } catch { return false } });
  if (pdfFrame) { // the pdf.js pages, like doc-picture-dom.mjs pdfPages()
    const app = pdfFrame.contentWindow.PDFViewerApplication, fr = pdfFrame.getBoundingClientRect();
    for (const el of pdfFrame.contentDocument.querySelectorAll('.page[data-page-number]')) {
      const n = +el.dataset.pageNumber, view = app.pdfViewer.getPageView(n - 1)?.pdfPage?.view; if (!view) continue;
      const r = (el.querySelector('.canvasWrapper') || el).getBoundingClientRect(); if (!r.width) continue;
      pages.push({ index: n - 1, el, rect: { left: r.left + fr.left, top: r.top + fr.top, width: r.width, height: r.height }, ptW: view[2] - view[0], ptH: view[3] - view[1] });
    }
  } else for (const el of container.querySelectorAll('[data-hmp-page],[data-page],.hmp-dxp,.rtf-paper')) { // like pagesNow()
    const r = el.getBoundingClientRect(); if (!r.width || !r.height) continue; const ds = el.dataset;
    const index = ds.hmpPage ? +ds.hmpPage - 1 : 0; let ptW, ptH;
    if (ds.hmpPtW && ds.hmpPtH) { ptW = +ds.hmpPtW; ptH = +ds.hmpPtH } else if (ds.hmpPxW) { ptW = +ds.hmpPxW * PT; ptH = ptW * r.height / r.width } else { ptW = el.offsetWidth * PT; ptH = ptW * r.height / r.width }
    pages.push({ index, el, rect: { left: r.left, top: r.top, width: r.width, height: r.height }, ptW, ptH });
  }
  const sup = mod.supports(ext, container);
  const res = await mod.scan({ container, ext, file, api: {}, pages, signal: undefined });
  const out = [];
  for (const r of res) {
    let im = null; try { const i = await r.image(); im = { mime: i.mime, n: i.bytes.length, w: i.pxWidth, h: i.pxHeight, png: i.bytes[0] === 0x89 }; } catch (e) { im = { err: String(e) } }
    out.push({ id: r.id, page: r.page, x: r.x, y: r.y, w: r.width, h: r.height, crop: r.crop, z: r.z, kind: r.kind, can: r.can, why: r.why, el: !!r.el, cover: r.cover, im, rect: r.el ? (() => { const q = r.el.getBoundingClientRect(); return [q.left, q.top, q.width, q.height] })() : null });
  }
  cb({ sup, pages: pages.map(p => ({ index: p.index, rect: p.rect, ptW: p.ptW, ptH: p.ptH })), out });
})().catch(e => cb({ err: String(e && e.stack || e) }));"""
def scan(ext, path):
    return d.execute_async_script(SCAN, ext, base64.b64encode(path.read_bytes()).decode(), path.name)
def open_file(p, ready, t=60):
    d.get(base + page); time.sleep(2.5)
    d.find_element(By.ID, 'midi').send_keys(str(p))
    return wait(ready, t, .5)
def shot(name): d.save_screenshot(str(shots / name))
near = lambda a, b, t=3: a is not None and abs(a - b) <= t

try:
    d.set_window_size(1280, 900)
    # ---------------------------------------------------------------- DOC (the page-by-page view drawn from the model; Firefox has no LibreOffice layout)
    if not only or 'doc' in only:
        print('===== doc', flush=True)
        ok = open_file(FX / 'plain.doc', lambda: js("return !!document.querySelector('#hmp-visual-stage section,#hmp-visual-stage pre,#hmp-visual-stage div')") and js("return document.querySelector('#hmp-visual-stage').innerText.includes('Quarterly')"))
        check('doc: a document without pictures opens', ok)
        check('doc: a picture-free document keeps the old text view (no model view)', not js("return !!document.querySelector('[data-hmp-doc-model]')"))
        shot('doc-plain-1280.png')
        ok = open_file(FX / 'a.doc', lambda: js("return !!document.querySelector('#hmp-visual-stage img[data-hmp-doc-run]')"))
        check('doc: the pictures of the file are drawn', ok, str(js("return document.querySelector('#hmp-visual-stage').innerText.slice(0,80)")))
        if ok:
            time.sleep(1.5)
            check('doc: both pictures are decoded', js("return [...document.querySelectorAll('#hmp-visual-stage img[data-hmp-doc-run]')].every(i=>i.naturalWidth>0)") and js("return document.querySelectorAll('#hmp-visual-stage img[data-hmp-doc-run]').length") == 2)
            check('doc: the pages are marked for the picture module', js("return document.querySelectorAll('#hmp-visual-stage [data-hmp-page][data-hmp-pt-w]').length>=1"))
            shot('doc-pictures-1280.png')
            r = scan('doc', FX / 'a.doc'); check('doc: scan ran', 'err' not in r, str(r.get('err'))[:300])
            out = r.get('out', [])
            check('doc: supports() is true for this view', r.get('sup') is True)
            check('doc: scan finds the two pictures', len(out) == 2, str([(o['id'], o['w'], o['h']) for o in out]))
            if len(out) == 2:
                a, b = out
                check('doc: sizes 200 x 120 pt and 90 x 90 pt', near(a['w'], 200, 4) and near(a['h'], 120, 4) and near(b['w'], 90, 4) and near(b['h'], 90, 4), str([(o['w'], o['h']) for o in out]))
                pg = r['pages'][0]; k = pg['rect']['width'] / pg['ptW']
                check('doc: x / y map back onto the picture on screen', near(pg['rect']['left'] + a['x'] * k, a['rect'][0], 2) and near(pg['rect']['top'] + a['y'] * k, a['rect'][1], 2), str((a['x'], a['y'], pg['rect'], a['rect'])))
                check('doc: inline, page 0, crop zeros, id is c<character position>', a['kind'] == 'inline' and a['page'] == 0 and a['crop'] == {'l': 0, 't': 0, 'r': 0, 'b': 0} and a['id'].startswith('c') and a['id'][1:].isdigit(), str(a))
                check('doc: can: move resize crop delete copy yes, z no with a reason', a['can'] == {'move': True, 'resize': True, 'crop': True, 'z': False, 'delete': True, 'copy': True} and a['why'].get('z'), str(a['can']))
                check('doc: image() gives the original PNG (100 x 60 px)', a['im'].get('mime') == 'image/png' and a['im'].get('png') and a['im'].get('w') == 100 and a['im'].get('h') == 60, str(a['im']))
                check('doc: ids differ and the picture element is given', a['id'] != b['id'] and a['el'] and b['el'])
        ok = open_file(FX / 'float.doc', lambda: js("return !!document.querySelector('#hmp-visual-stage img[data-hmp-doc-float]')"))
        check('doc: floating pictures are drawn', ok)
        if ok:
            time.sleep(1.5); shot('doc-float-1280.png')
            r = scan('doc', FX / 'float.doc'); out = r.get('out', [])
            check('doc: scan finds the two floating pictures', len(out) == 2 and all(o['kind'] == 'floating' and o['can']['z'] for o in out), str([(o['id'], o['kind'], o['x'], o['y'], o['w'], o['h']) for o in out]))
            if len(out) == 2:
                a, b = sorted(out, key=lambda o: o['x'])
                check('doc: first at 150,100 pt size 100 x 50, second at 300,200 pt size 100 x 100', near(a['x'], 150, 3) and near(a['y'], 100, 3) and near(a['w'], 100, 3) and near(a['h'], 50, 3) and near(b['x'], 300, 3) and near(b['y'], 200, 3) and near(b['w'], 100, 3) and near(b['h'], 100, 3), str([(o['x'], o['y'], o['w'], o['h']) for o in out]))
                check('doc: the crop of the second floating picture is shown and reported (25 % off left and right)', abs(b['crop']['l'] - .25) < .01 and abs(b['crop']['r'] - .25) < .01 and a['crop']['l'] == 0, str((a['crop'], b['crop'])))
        ok = open_file(FX / 'meta.doc', lambda: js("return document.querySelectorAll('#hmp-visual-stage img[data-hmp-doc-run]').length>=4"))
        check('doc: EMF, WMF and bitmap pictures are all drawn', ok)
        if ok:
            time.sleep(1.5); shot('doc-meta-1280.png')
            r = scan('doc', FX / 'meta.doc'); out = r.get('out', [])
            check('doc: the 4 pictures can be copied, each image() is a PNG', len(out) == 4 and all(o['can']['copy'] and o['im'].get('png') for o in out), str([(o['id'], o['can']['copy'], o['im']) for o in out])[:500])
        # the layout of the page-by-page view (Chrome): the pictures are found in the drawing instructions of a PDF made from the same file
        pdf = subprocess.run(['soffice', '-env:UserInstallation=file://' + str(tmp / 'lo'), '--headless', '--convert-to', 'pdf', '--outdir', str(tmp), str(FX / 'a.doc')], capture_output=True, timeout=240)
        if (tmp / 'a.pdf').exists():
            ok = open_file(tmp / 'a.pdf', lambda: js("return [...document.querySelectorAll('#hmp-visual-stage iframe')].some(f=>{try{return f.contentDocument.querySelectorAll('.page[data-page-number] canvas').length>0}catch(e){return false}})"))
            check('doc (page layout): the PDF of the file is shown', ok)
            if ok:
                time.sleep(2)
                r = scan('doc', FX / 'a.doc'); out = r.get('out', [])
                check('doc (page layout): the pictures are found in the PDF page and matched to the file\'s pictures', len(out) == 2 and out[0]['id'] != out[1]['id'] and near(out[0]['w'], 200, 4) and near(out[0]['h'], 120, 4), str(r.get('err') or [(o['id'], round(o['x']), round(o['y']), round(o['w']), round(o['h'])) for o in out]))
                shot('doc-pdfjs-1280.png')
        else: print('skip: soffice made no pdf')
    # ---------------------------------------------------------------- RTF
    if not only or 'rtf' in only:
        print('===== rtf', flush=True)
        emf = (root / 'visual-viewers/rebuild/tests/fixtures/pic-flow-tiny.emf').read_bytes()
        (FX / 'emf.rtf').write_text('{\\rtf1\\ansi Before {\\pict\\emfblip\\picwgoal3000\\pichgoal1500 ' + emf.hex() + '} after.\\par}')
        ok = open_file(FX / 'emf.rtf', lambda: js("return document.querySelectorAll('#hmp-visual-stage .rtf-paper img,#hmp-visual-stage .rtf-paper canvas').length>=1"))
        check('rtf: an EMF picture is drawn', ok)
        if ok:
            time.sleep(1.0); shot('rtf-emf-1280.png')
            r = scan('rtf', FX / 'emf.rtf'); out = r.get('out', [])
            check('rtf: the EMF is found, can be copied, and image() is a PNG made by the metafile renderer', len(out) == 1 and out[0]['can']['copy'] and out[0]['im'].get('png') and out[0]['im'].get('mime') == 'image/png' and out[0]['im'].get('w', 0) > 10, str(r)[:700])
        ok = open_file(FX / 'a.rtf', lambda: js("return document.querySelectorAll('#hmp-visual-stage .rtf-paper img').length>=1"))
        check('rtf: the pictures are drawn', ok)
        if ok:
            time.sleep(1.5)
            shot('rtf-1280.png')
            r = scan('rtf', FX / 'a.rtf'); out = r.get('out', [])
            check('rtf: scan finds two pictures k0 and k1', 'err' not in r and [o['id'] for o in out] == ['k0', 'k1'], str(r.get('err') or [(o['id'], round(o['w']), round(o['h'])) for o in out]))
            if len(out) == 2:
                a, b = out
                check('rtf: seen sizes 200 x 120 (cropped) and 90 x 90 pt', near(a['w'], 200, 4) and near(a['h'], 120, 4) and near(b['w'], 90, 4) and near(b['h'], 90, 4), str([(round(o['w']), round(o['h'])) for o in out]))
                check('rtf: the file\'s own crop is reported (left 25 %, bottom 50 %)', near(a['crop']['l'], .25, .02) and near(a['crop']['b'], .5, .02) and b['crop']['l'] == 0, str(a['crop']))
                pg = r['pages'][0]; k = pg['rect']['width'] / pg['ptW']
                check('rtf: x / y map back onto the picture on screen', near(pg['rect']['left'] + a['x'] * k, a['rect'][0], 2) and near(pg['rect']['top'] + a['y'] * k, a['rect'][1], 2), str((a['x'], a['y'])))
                check('rtf: can: z is off, the rest on', a['can'] == {'move': True, 'resize': True, 'crop': True, 'z': False, 'delete': True, 'copy': True}, str(a['can']))
                check('rtf: image() is the whole PNG, not the cropped part', a['im'].get('png') and a['im'].get('w') == 100 and a['im'].get('h') == 60, str(a['im']))
                crop_ok = js("""const h=document.querySelector('#hmp-visual-stage [data-rtf-pic="0"]');const i=h.querySelector('img');return !!i&&h.style.overflow==='hidden'&&parseFloat(i.style.marginLeft)<0""")
                check('rtf: the crop is shown in the view (wrapper clips the picture)', crop_ok)
    # ---------------------------------------------------------------- HTML
    if not only or 'html' in only:
        print('===== html', flush=True)
        ok = open_file(FX / 'a.html', lambda: js("const f=document.querySelector('#hmp-visual-stage iframe');try{return !!f&&f.contentDocument.images.length>=0&&f.contentDocument.readyState==='complete'}catch(e){return false}") or js("return !!document.querySelector('#hmp-visual-stage iframe')"))
        check('html: the page is shown', ok)
        if ok:
            time.sleep(2.5); shot('html-1280.png')
            r = scan('html', FX / 'a.html'); out = r.get('out', [])
            check('html: scan finds two pictures h0 and h1', 'err' not in r and [o['id'] for o in out] == ['h0', 'h1'], str(r.get('err') or [(o['id'], round(o['w']), round(o['h'])) for o in out]))
            if len(out) == 2:
                a, b = out
                check('html: sizes 150 x 90 pt and 67.5 x 67.5 pt (200 x 120 and 90 x 90 css px)', near(a['w'], 150, 2) and near(a['h'], 90, 2) and near(b['w'], 67.5, 2), str([(round(o['w'], 1), round(o['h'], 1)) for o in out]))
                check('html: page is null (an unpaged view), y grows down the page', a['page'] is None and b['y'] > a['y'] > 20, str((a['y'], b['y'])))
                check('html: can: move resize crop delete copy yes, z off with a reason', a['can'] == {'move': True, 'resize': True, 'crop': True, 'z': False, 'delete': True, 'copy': True} and a['why'].get('z'), str(a['can']))
                check('html: image() is the PNG from the source', a['im'].get('png') and a['im'].get('w') == 100, str(a['im']))
                check('html: a cover colour for the frame', isinstance(a['cover'], str) and len(a['cover']) > 2, str(a['cover']))
                check('html: x is the body margin (20 css px = 15 pt), in the page\'s own coordinates', near(a['x'], 15, 1.5) and near(b['x'], 15, 1.5), str((a['x'], b['x'])))
    # ---------------------------------------------------------------- MD
    if not only or 'html' in only:
        ok = open_file(FX / 'script.html', lambda: js("const f=document.querySelector('#hmp-visual-stage iframe');return !!f"))
        time.sleep(3.0)
        r = scan('html', FX / 'script.html'); out = r.get('out', [])
        check('html: a picture the page makes itself is listed but locked, the real one is not', len(out) == 2 and out[0]['id'].startswith('h') and out[0]['can']['resize'] and out[1]['id'].startswith('x') and not any(out[1]['can'].values()) and 'made by the page itself' in (out[1]['why'].get('resize') or ''), str([(o['id'], o['can'], o['why']) for o in out])[:600])
    if not only or 'md' in only:
        print('===== md', flush=True)
        ok = open_file(FX / 'a.md', lambda: js("return document.querySelectorAll('#hmp-visual-stage .hmpmd-body img').length>=2"))
        check('md: the pictures are shown', ok)
        if ok:
            time.sleep(1.5); shot('md-1280.png')
            r = scan('md', FX / 'a.md'); out = r.get('out', [])
            check('md: scan finds two pictures, named by their place in the file (b<byte>)', 'err' not in r and len(out) == 2 and all(o['id'].startswith('b') and o['id'][1:].isdigit() for o in out), str(r.get('err') or [(o['id'], round(o['w']), round(o['h'])) for o in out]))
            if len(out) == 2:
                a, b = out
                check('md: the second has the size of its width / height (90 px = 67.5 pt)', near(b['w'], 67.5, 2) and near(b['h'], 67.5, 2), str((b['w'], b['h'])))
                check('md: every action is on, crop too', a['can']['crop'] is True and a['can']['resize'] and a['can']['move'] and a['can']['delete'] and a['can']['copy'], str(a['can']))
                check('md: image() is the PNG from the source', a['im'].get('png') and a['im'].get('w') == 100, str(a['im']))
                check('md: the picture element is given and matches the screen', a['el'] and near(a['rect'][2] * 0.75, a['w'], 1), str((a['rect'], a['w'])))
    if not only or 'md' in only:
        ok = open_file(FX / 'cropped.md', lambda: js("return document.querySelectorAll('#hmp-visual-stage .hmpmd-body img').length>=1"))
        check('md: a cropped picture is shown cropped (HMP crop wrapper read from its attribute)', ok)
        if ok:
            time.sleep(1.0); shot('md-cropped-1280.png')
            vis = js("const i=document.querySelector('#hmp-visual-stage .hmpmd-body img');const w=i.closest('[data-md-crop]');const r=w?w.getBoundingClientRect():null;const q=i.getBoundingClientRect();return {wrap:!!w,ww:r&&r.width,wh:r&&r.height,iw:q.width,il:r?q.left-r.left:0}")
            check('md: the wrapper is 40 x 40 px with the 80 px wide picture pulled 20 px left', vis['wrap'] and abs(vis['ww'] - 40) < 1.5 and abs(vis['wh'] - 40) < 1.5 and abs(vis['iw'] - 80) < 1.5 and abs(vis['il'] + 20) < 1.5, str(vis))
            r = scan('md', FX / 'cropped.md'); out = r.get('out', [])
            check('md: scan reports the crop (25 % left and right) and the seen size 30 x 30 pt', len(out) == 1 and abs(out[0]['crop']['l'] - .25) < .01 and abs(out[0]['crop']['r'] - .25) < .01 and abs(out[0]['w'] - 30) < 1.5 and out[0]['can']['crop'], str(out)[:500])
    d.set_window_size(390, 844); time.sleep(1); shot('md-390.png')
finally:
    try: d.quit()
    except Exception: pass
    srv.shutdown()
    print('screenshots:', shots)
    shutil.rmtree(tmp / 'fx', ignore_errors=True)
print('FAILED: ' + ', '.join(fails) if fails else 'ALL PASSED'); sys.exit(1 if fails else 0)
