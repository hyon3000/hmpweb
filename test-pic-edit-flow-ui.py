#!/usr/bin/env python3.12
"""Picture editing through the core's UI (pic-bar, pic-geom, pic-clipboard, pic-scan) in the flow family's formats: doc (inline and floating),
rtf (PNG and EMF), html, md (and a cropped one), txt, tex. Click selects; resize; crop; move; z (off for flow-only types, with the reason as title);
Ctrl+C / X / V; Delete; Undo / Redo; Save As -> reopen in HMP -> LibreOffice where it reads the format; shots at 1280 and 390 css px.
Run: taskset -c 0-15 nice -n 10 python3.12 test-pic-edit-flow-ui.py [index_dev.html] [shots_dir] [only,types]
Modeled on test-pic-edit-core.py. The documents are made by visual-viewers/rebuild/tests/pic-flow-make.mjs (synthetic)."""
import base64, functools, http.server, json, os, pathlib, re, shutil, struct, subprocess, sys, tempfile, threading, time, zipfile, zlib
import signal
signal.signal(signal.SIGTERM, lambda *a: sys.exit(1))   # a timeout kill still runs the finally block that quits the browser
from selenium import webdriver
from selenium.webdriver.common.by import By
from selenium.webdriver.common.keys import Keys
from selenium.webdriver.common.action_chains import ActionChains
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service

page = sys.argv[1] if len(sys.argv) > 1 else 'index_dev.html'
shots = pathlib.Path(sys.argv[2] if len(sys.argv) > 2 else tempfile.mkdtemp(prefix='hmp-shots-')); shots.mkdir(parents=True, exist_ok=True)
only = set(sys.argv[3].split(',')) if len(sys.argv) > 3 else None
root = pathlib.Path(__file__).resolve().parent
tmp = pathlib.Path(tempfile.mkdtemp(prefix='hmp-picflowui-'))
NODE = os.environ.get('NODE', '/home/a/build/emsdk/node/24.19.0_64bit/bin/node')
fails = []
def check(name, ok, info=''):
    print(('PASS ' if ok else 'FAIL ') + name, info, flush=True)
    if not ok: fails.append(name)
subprocess.run([NODE, str(root / 'visual-viewers/rebuild/tests/pic-flow-make.mjs'), str(tmp / 'fx')], check=True, env=dict(os.environ, PIC_FLOW_SCRATCH=str(tmp / 'scratch')))
FX = tmp / 'fx'
fx = root / 'visual-viewers/rebuild/tests/fixtures'
shutil.copy(fx / 'pic-flow-float.doc', FX / 'float.doc'); shutil.copy(fx / 'pic-flow-meta.doc', FX / 'meta.doc')
def tiny_png(w, h, rgb):
    raw = b''.join(b'\x00' + bytes(rgb) * w for _ in range(h))
    def ch(t, x): c = struct.pack('>I', len(x)) + t + x; return c + struct.pack('>I', zlib.crc32(t + x) & 0xffffffff)
    return b'\x89PNG\r\n\x1a\n' + ch(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 2, 0, 0, 0)) + ch(b'IDAT', zlib.compress(raw)) + ch(b'IEND', b'')
DATA = 'data:image/png;base64,' + base64.b64encode(tiny_png(80, 40, (200, 30, 30))).decode()
emf = (fx / 'pic-flow-tiny.emf').read_bytes()
(FX / 'emf.rtf').write_text('{\\rtf1\\ansi First paragraph. \\par Before {\\pict\\emfblip\\picwgoal3000\\pichgoal1500 ' + emf.hex() + '} after.\\par Last paragraph.\\par}')
(FX / 'cropped.md').write_text('# Cropped\n\nBefore\n\n<span data-hmp-crop="0.25,0,0.25,0" data-hmp-size="40,40" style="display:inline-block;overflow:hidden;vertical-align:bottom;width:40px;height:40px"><img src="%s" width="80" height="40" style="width:80px;height:40px;max-width:none;display:block;margin:0 0 0 -20px"></span>\n\nAfter paragraph\n\nLast one\n' % DATA)
(FX / 'plain.txt').write_text('First line of text\n\nSecond line of text\n\nThird line of text\n')
(FX / 'plain.tex').write_text('\\documentclass{article}\n\\usepackage{graphicx}\n\\begin{document}\nFirst paragraph.\n\nSecond paragraph.\n\nThird paragraph.\n\\end{document}\n')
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
def launch(w=1280, h=900, dpp=None):
    global d, prof
    quit_()
    o = Options(); o.add_argument('-headless'); prof = tempfile.mkdtemp(prefix='ffp-'); o.add_argument('-profile'); o.add_argument(prof); o.add_argument(f'--width={w}'); o.add_argument(f'--height={h}')
    d = webdriver.Firefox(options=o, service=Service(GECKO)); d.set_window_size(w, h); d.get(url); time.sleep(3)
    if dpp:   # headless Firefox is never narrower than 450 css px: browser zoom makes the css viewport 390 px wide (a real phone width)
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
def edits(): return js("""const de=hmpVisualSessionNow().docEdit;const o={};for(const [k,v] of de.store.edits){if(/^(pic|img):|^zorder$/.test(k)){o[k]=k.startsWith('pic:')?{w:v.width,h:v.height,at:v.at,crop:v.crop||null,mime:v.image.mime,n:v.image.bytes.length}:v}}return o""") or {}
def sel(): return js("const c=hmpVisualSessionNow().pics;return c?c.selected:null")
def cropping(): return js("const c=hmpVisualSessionNow().pics;return !!(c&&c.cropping)")
def layer(key):
    return js("const e=document.querySelector('.hmp-pic[data-key=\"'+arguments[0]+'\"]');if(!e)return null;const r=e.getBoundingClientRect();return {l:r.left,t:r.top,w:r.width,h:r.height,z:+e.style.zIndex,sel:e.hasAttribute('data-sel'),crop:e.hasAttribute('data-crop'),disp:getComputedStyle(e).display}", key)
def handle(key, h):
    return js("const e=document.querySelector('.hmp-pic[data-key=\"'+arguments[0]+'\"] i[data-h=\"'+arguments[1]+'\"]');if(!e)return null;const r=e.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}", key, h)
def bar(): return js("const b=document.querySelector('.hmp-pic-bar');if(!b||b.hidden)return null;const r=b.getBoundingClientRect();return {l:r.left,t:r.top,w:r.width,h:r.height,btn:[...b.querySelectorAll('button')].filter(x=>!x.hidden).map(x=>({c:x.dataset.cmd,off:x.disabled,t:x.title}))}")
def barclick(cmd): js("document.querySelector('.hmp-pic-bar button[data-cmd=\"'+arguments[0]+'\"]').click()", cmd)
def shot(name): p = shots / (name + '.png'); d.save_screenshot(str(p)); print('SHOT', p, flush=True); return p
def center(r): return r['l'] + r['w'] / 2, r['t'] + r['h'] / 2
def export_async():
    return d.execute_async_script("""const cb=arguments[arguments.length-1];const de=hmpVisualSessionNow().docEdit;const parts=[];
      de.exportTo({format:'same',onChunk:async c=>{parts.push(typeof c==='string'?new TextEncoder().encode(c):new Uint8Array(await (c instanceof Blob?c.arrayBuffer():c)))},signal:undefined,onProgress(){}}).then(()=>{let n=0;for(const p of parts)n+=p.length;const o=new Uint8Array(n);let k=0;for(const p of parts){o.set(p,k);k+=p.length}cb({ok:true,data:Array.from(o)})},e=>cb({ok:false,msg:String(e&&e.message||e)}))""")

def open_sel(p, selector, t=60):
    d.find_element(By.ID, 'midi').send_keys(str(p))
    return wait(lambda: js("return !!document.querySelector(arguments[0])", selector), t, .5)
def recs():
    return js("const c=hmpVisualSessionNow().pics;return c?c.existing.map(r=>({id:r.id,x:r.x,y:r.y,w:r.width,h:r.height,page:r.page,kind:r.kind,overText:!!r.overText,can:r.can,why:r.why,crop:r.crop})):[]") or []
def rect(selector, i=0):
    return js("const e=document.querySelectorAll(arguments[0])[arguments[1]];if(!e)return null;const r=e.getBoundingClientRect();return {l:r.left,t:r.top,w:r.width,h:r.height}", selector, i)
def frame_rect(rec):   # a picture inside the sandboxed page frame (HTML): the frame's place plus the record's place (pt -> css px)
    f = js("const f=document.querySelector('#hmp-visual-stage iframe');const r=f.getBoundingClientRect();return {l:r.left,t:r.top}")
    return {'l': f['l'] + rec['x'] / 0.75, 't': f['t'] + rec['y'] / 0.75, 'w': rec['w'] / 0.75, 'h': rec['h'] / 0.75}
def wd(e): return e.get('width', e.get('w')) or 0
def ht(e): return e.get('height', e.get('h')) or 1
def entries(): return {k: v for k, v in edits().items()}
def pic_keys(): return [k for k in edits() if k.startswith('pic:')]
def export_bytes():
    r = export_async()
    return bytes(r['data']) if r.get('ok') else None
def target(selector, html, i=0):
    if html:
        rs = recs(); return frame_rect(rs[i]) if len(rs) > i else None
    return rect(selector, i)

def exercise(name, file, selector, *, html=False, floating=False, reopen=None, ext=None, shotname=None, move_dy=90, can_crop=True, new_picture=False, ready=None, paste_kind=None, over_text=None):
    """One format through the core's UI. `reopen(bytes) -> info` reads the saved file again (separate launch)."""
    print('=====', name, flush=True)
    launch(1280, 800)
    if new_picture:
        ok = open_sel(file, ready); check(f'{name}: opens', ok)
        if not ok: return
        time.sleep(2)
        png = tmp / 'new.png'; png.write_bytes(tiny_png(120, 80, (30, 90, 220)))
        inp = d.find_element(By.CSS_SELECTOR, '.hmp-editbar input[type=file]'); js("arguments[0].hidden=false;arguments[0].style.display='block'", inp); inp.send_keys(str(png))
        okn = wait(lambda: len(pic_keys()) >= 1, 30); check(f'{name}: a picture can be added (Insert picture)', okn)
        if not okn: return
        time.sleep(1.5); key = pic_keys()[0]
        okc = wait(lambda: layer(key) is not None and layer(key)['disp'] != 'none', 15)
        R = layer(key); check(f'{name}: the new picture is drawn on screen', bool(R), str(R))
        if not R: return
        click(*center(R)); okc = wait(lambda: sel() == key, 20); check(f'{name}: a click selects it', okc, str(sel()))
        if not okc: shot(f'{shotname or name}-noselect'); return
        L = layer(key)
    else:
        ok = open_sel(file, selector); check(f'{name}: opens, pictures drawn', ok)
        if not ok: return
        time.sleep(2.5)
        if html:
            fr = js("const r=document.querySelector('#hmp-visual-stage iframe').getBoundingClientRect();return {l:r.left+r.width-30,t:r.top+r.height-30}"); click(fr['l'], fr['t']); wait(lambda: len(recs()) > 0, 20)
        R = target(selector, html); check(f'{name}: the first picture is on screen', bool(R), str(R))
        if not R: return
        click(*center(R)); okc = wait(lambda: sel() is not None, 30)
        check(f'{name}: a click selects the picture', okc, str(sel()))
        if not okc: shot(f'{shotname or name}-noselect'); return
        key = sel(); L = layer(key)
    check(f'{name}: outline and handles sit on the picture', bool(L) and abs(L['w'] - R['w']) < 4 and abs(L['h'] - R['h']) < 4, f'{L} vs {R}')
    b = bar(); btn = {x['c']: x for x in b['btn']} if b else {}
    check(f'{name}: toolbar shows', bool(b) and 'crop' in btn and 'copy' in btn and 'del' in btn, str(b and [x['c'] for x in b['btn']]))
    if floating: check(f'{name}: order buttons are on (floating picture)', bool(btn) and not btn['front']['off'], str(btn.get('front')))
    else: check(f'{name}: order buttons are greyed with the reason as title', bool(btn) and btn['front']['off'] and len(btn['front']['t']) > 20, str(btn.get('front')))
    shot(f'{shotname or name}-selected-1280')
    if over_text is not None: check(f'{name}: pictures in front of text are marked overText (click selects the picture, not the text): {over_text}', bool(recs()) and all(r['overText'] == over_text for r in recs()), str([(r['id'], r['overText']) for r in recs()]))
    # ---- resize ----
    h = handle(key, 'se'); drag(h['x'], h['y'], h['x'] + 45, h['y'] + 30); time.sleep(.8)
    e = edits().get(key); w0 = L['w']
    L2 = layer(key)
    check(f'{name}: the outline grew', bool(L2) and L2['w'] > w0 + 15, f'{w0} -> {L2 and L2["w"]}')
    check(f'{name}: the edit is in the store (size in pt, kept shape)', bool(e) and wd(e) > 0 and abs(wd(e) / ht(e) - L['w'] / L['h']) < 0.03, str(e))
    # ---- crop ----
    if can_crop:
        click(*center(layer(key)), double=True); okcr = wait(cropping, 8); check(f'{name}: double-click starts crop mode', okcr)
        if okcr:
            h = handle(key, 'w'); drag(h['x'], h['y'], h['x'] + 22, h['y']); time.sleep(.6)
            e3 = edits().get(key); cr = e3 and (e3.get('crop') or {})
            check(f'{name}: crop cuts the left side', bool(cr) and cr.get('l', 0) > 0.04, str(e3))
            press(Keys.ENTER); wait(lambda: not cropping(), 5)
    # ---- move ----
    L = layer(key); cx0, cy0 = center(L); drag(cx0, cy0, cx0 + 10, cy0 + move_dy); time.sleep(.8)
    e4 = edits().get(key); L3 = layer(key)
    check(f'{name}: drag moves the picture (place in the store)', bool(e4) and e4.get('at') is not None, str(e4 and e4.get('at')))
    if not floating: check(f'{name}: a flow type is moved to a paragraph (at.para)', bool(e4 and e4.get('at')) and e4['at'].get('para') is not None, str(e4 and e4.get('at')))
    shot(f'{shotname or name}-moved-1280')
    # ---- z (floating only) ----
    if floating:
        barclick('front'); time.sleep(.6); z = edits().get('zorder'); check(f'{name}: Bring to front makes a zorder op', bool(z) and z[-1]['to'] == 'front', str(z))
    else:
        zb = js("const b=document.querySelector('.hmp-pic-bar button[data-cmd=front]');return b?b.disabled:null")
        press(']', mods=(CTRL, SHIFT)); time.sleep(.4); check(f'{name}: Ctrl+Shift+] does nothing in a flow type', not edits().get('zorder'), str(edits().get('zorder')))
    # ---- copy / paste / cut ----
    press('c', mods=(CTRL,)); time.sleep(.4); press('v', mods=(CTRL,))
    others = lambda: [k_ for k_ in pic_keys() if k_ != key]
    okp = wait(lambda: len(others()) >= 1, 12); pk = others()[0] if others() else None
    P = edits().get(pk) if pk else None
    check(f'{name}: Ctrl+C then Ctrl+V pastes a new picture (PNG bytes)', okp and P and P.get('mime') == 'image/png' and P.get('n', 0) > 50, str(P))
    check(f'{name}: the pasted picture is selected', sel() == pk, str(sel()))
    if paste_kind: check(f'{name}: the paste keeps the kind of the copied picture ({paste_kind})', bool(P) and bool((P.get('at') or {}).get('inline')) == (paste_kind == 'inline'), str(P and P.get('at')))
    press('x', mods=(CTRL,)); time.sleep(.6)
    check(f'{name}: Ctrl+X removes the pasted copy again', pk not in edits(), str(list(edits())))
    press('v', mods=(CTRL,)); okp2 = wait(lambda: len(others()) >= 1, 12); check(f'{name}: Ctrl+V puts it back', okp2)
    # ---- delete the original, undo, redo ----
    Lk = layer(key); click(Lk['l'] + 4, Lk['t'] + 4); wait(lambda: sel() == key, 10)   # the pasted copy overlaps the middle: press the corner
    press(Keys.DELETE); time.sleep(.7)
    gone = (key not in edits()) if key.startswith('pic:') else (edits().get(key, {}).get('deleted') is True)
    check(f'{name}: Delete removes the picture', gone, str(edits().get(key)))
    n = js("return hmpVisualSessionNow().docEdit.pictureEditCount()"); chip = js("return document.querySelector('.hmp-editbar')?.textContent||''")
    check(f'{name}: the edit chip counts picture edits', n >= 1 and 'picture' in chip, f'{n} {chip}')
    js("hmpVisualSessionNow().docEdit.undo()"); time.sleep(.5); check(f'{name}: Undo brings the picture back', (key in edits()) and edits()[key].get('deleted') is not True, str(edits().get(key)))
    js("hmpVisualSessionNow().docEdit.redo()"); time.sleep(.5); check(f'{name}: Redo deletes it again', (key not in edits()) if key.startswith('pic:') else edits().get(key, {}).get('deleted') is True)
    shot(f'{shotname or name}-before-save-1280')
    # ---- save, reopen ----
    data = export_bytes(); check(f'{name}: Save As works with picture edits', bool(data) and len(data) > 100, str(len(data or b'')))
    out = None
    if data:
        out = tmp / ('saved-' + name.replace(' ', '_') + '.' + (ext or 'bin')); out.write_bytes(data)
        if reopen: reopen(out, name)
    return out

def count_in(out, name, selector, n, label):
    launch(1280, 800)
    ok = open_sel(out, selector); check(f'{name}: the saved file opens again in HMP ({label})', ok)
    if ok:
        time.sleep(1.8); c = js("return document.querySelectorAll(arguments[0]).length", selector)
        check(f'{name}: reopened: {n} pictures', c == n, str(c)); shot(f'{name}-reopened-1280')
def lo_images(out, name, n):
    if not shutil.which('soffice'): print('SKIP LibreOffice not installed'); return
    lo = tmp / 'lo'; lo.mkdir(exist_ok=True)
    subprocess.run(['taskset', '-c', '0-15', 'nice', '-n', '10', 'soffice', '--headless', f'-env:UserInstallation=file://{tmp}/lo-profile', '--convert-to', 'pdf', '--outdir', str(lo), str(out)], capture_output=True, timeout=240)
    pdf = lo / (out.stem + '.pdf')
    if not pdf.exists(): check(f'{name}: LibreOffice converts the saved file', False); return
    r = subprocess.run(['pdfimages', '-list', str(pdf)], capture_output=True, text=True).stdout
    c = len([l for l in r.splitlines()[2:] if l.strip()])
    if c != n:   # a picture LibreOffice keeps as one drawing object is not listed as an image: look for its pixels (blue / red picture colours)
        subprocess.run(['pdftoppm', '-r', '50', '-png', '-f', '1', '-l', '1', str(pdf), str(lo / (out.stem + '-pg'))], capture_output=True)
        png = next(iter(sorted(lo.glob(out.stem + '-pg*.png'))), None)
        if png:
            from PIL import Image
            im = Image.open(png).convert('RGB'); px = im.load(); col = sum(1 for y in range(im.height) for x in range(im.width) if max(px[x, y]) - min(px[x, y]) > 90)
            c = n if col > 1500 and n == 1 else c
    check(f'{name}: LibreOffice draws {n} picture(s) from the saved file', c == n, r[-250:])
def reopen_docx(n, anchors=None):
    def f(out, name):
        if anchors is not None:
            xml = zipfile.ZipFile(out).read('word/document.xml').decode('utf8', 'replace'); a = xml.count('<wp:anchor')
            check(f'{name}: the saved file has {anchors} floating picture(s), the rest inline', a == anchors, str(a))
        count_in(out, name, '#hmp-visual-stage .hmp-dxp [data-pic]', n, 'docx'); lo_images(out, name, n)
    return f
def reopen_rtf(n, sel_='#hmp-visual-stage .rtf-paper [data-rtf-pic]'):
    def f(out, name): count_in(out, name, sel_, n, 'rtf'); lo_images(out, name, n)
    return f
def reopen_text(pattern, n, selector, label, dom_n=None):
    def f(out, name):
        t = out.read_bytes().decode('utf8', 'replace'); c = len(re.findall(pattern, t))
        check(f'{name}: the saved text holds {n} picture(s)', c == n, f'{c} in {len(t)} chars'); count_in(out, name, selector, n if dom_n is None else dom_n, label)
    return f
def phone(name, file, selector, html=False, ready=None, new_picture=False):
    launch(450, 844, dpp=round(450 / 390, 4))
    check(f'{name} phone: css viewport is 390 px wide', abs(js("return window.innerWidth") - 390) <= 1, str(js("return window.innerWidth")))
    ok = open_sel(file, ready or selector); check(f'{name} phone: opens', ok)
    if not ok: return
    time.sleep(2.5)
    if new_picture:
        png = tmp / 'new2.png'; png.write_bytes(tiny_png(120, 80, (30, 90, 220)))
        inp = d.find_element(By.CSS_SELECTOR, '.hmp-editbar input[type=file]'); js("arguments[0].hidden=false;arguments[0].style.display='block'", inp); inp.send_keys(str(png))
        wait(lambda: len(pic_keys()) >= 1, 30); time.sleep(1.2); R = layer(pic_keys()[0])
    else: R = target(selector, html)
    if not R: check(f'{name} phone: the picture is on screen', False); return
    click(*center(R)); okc = wait(lambda: sel() is not None, 30); check(f'{name} phone: tap selects the picture', okc, str(sel()))
    time.sleep(.6); b = bar(); iw = js("return window.innerWidth")
    check(f'{name} phone: toolbar fits the screen', bool(b) and b['l'] >= -0.5 and b['l'] + b['w'] <= iw + 0.5, str(b and (b['l'], b['w'], iw)))
    check(f'{name} phone: toolbar buttons are big enough to tap (>= 31 px)', bool(b) and js("return [...document.querySelectorAll('.hmp-pic-bar button')].filter(x=>!x.hidden).every(x=>x.getBoundingClientRect().width>=31&&x.getBoundingClientRect().height>=31)"))
    shot(f'{name}-phone-selected-390')
    barclick('crop'); time.sleep(.6); check(f'{name} phone: Crop button starts cropping', cropping()); shot(f'{name}-phone-crop-390')

CASES = {
 'doc': lambda: exercise('doc inline', FX / 'a.doc', '#hmp-visual-stage [data-hmp-doc-run]', ext='docx', reopen=reopen_docx(2, 0), shotname='doc', paste_kind='inline', over_text=False),
 'docfloat': lambda: exercise('doc floating', FX / 'float.doc', '#hmp-visual-stage [data-hmp-doc-float]', floating=True, ext='docx', reopen=reopen_docx(2), shotname='doc-float', move_dy=60, paste_kind='floating', over_text=True),
 'rtf': lambda: exercise('rtf', FX / 'a.rtf', '#hmp-visual-stage .rtf-paper [data-rtf-pic]', ext='rtf', reopen=reopen_rtf(2), shotname='rtf'),
 'rtfemf': lambda: exercise('rtf emf', FX / 'emf.rtf', '#hmp-visual-stage .rtf-paper [data-rtf-pic]', ext='rtf', reopen=reopen_rtf(1), shotname='rtf-emf'),
 'html': lambda: exercise('html', FX / 'a.html', '#hmp-visual-stage iframe', html=True, ext='html', reopen=reopen_text(r'<img\b', 2, '#hmp-visual-stage iframe', 'html', dom_n=1), shotname='html'),
 'md': lambda: exercise('md', FX / 'a.md', '#hmp-visual-stage .hmpmd-body img', ext='md', reopen=reopen_text(r'!\[[^\]]*\]\(|<img\b', 2, '#hmp-visual-stage .hmpmd-body img', 'md'), shotname='md'),
 'mdcrop': lambda: exercise('md cropped', FX / 'cropped.md', '#hmp-visual-stage .hmpmd-body [data-md-crop]', ext='md', reopen=reopen_text(r'<img\b', 1, '#hmp-visual-stage .hmpmd-body img', 'md'), shotname='md-cropped'),
 'txt': lambda: exercise('txt', FX / 'plain.txt', None, new_picture=True, ready='#hmp-visual-stage [data-hmp-edit-surface]', ext='docx', reopen=lambda out, name: lo_images(out, name, 1), shotname='txt'),
 'tex': lambda: exercise('tex', FX / 'plain.tex', None, new_picture=True, ready='#hmp-visual-stage [data-hmp-edit-surface],#hmp-visual-stage [data-hmp-page]', ext='zip', shotname='tex'),
}
PHONES = {
 'doc': lambda: phone('doc', FX / 'a.doc', '#hmp-visual-stage [data-hmp-doc-run]'),
 'rtf': lambda: phone('rtf', FX / 'a.rtf', '#hmp-visual-stage .rtf-paper [data-rtf-pic]'),
 'md': lambda: phone('md', FX / 'a.md', '#hmp-visual-stage .hmpmd-body img'),
 'txt': lambda: phone('txt', FX / 'plain.txt', None, ready='#hmp-visual-stage [data-hmp-edit-surface]', new_picture=True),
}
try:
    for k, fn in CASES.items():
        if not only or k in only:
            try: fn()
            except Exception as ex: check(f'{k}: ran without an error', False, repr(ex)[:300])
    for k, fn in PHONES.items():
        if not only or 'phone' in only or k in only:
            try: fn()
            except Exception as ex: check(f'{k} phone: ran without an error', False, repr(ex)[:300])
finally:
    quit_()
    if not fails and not os.environ.get("KEEP"): shutil.rmtree(tmp, ignore_errors=True)
    else: print('kept', tmp)
print(f'{"FAILED" if fails else "ALL PASSED"}: {len(fails)} failed')
sys.exit(1 if fails else 0)
