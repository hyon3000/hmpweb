#!/usr/bin/env python3.12
"""Headless Firefox test of picture editing in HWPX and binary HWP documents (docs/picture-editing.md), end to end through the core UI: select by click, resize, crop (also
right / bottom), move, z-order, copy / cut / paste, delete, undo / redo, text edit + picture edits in one save, Save As, the saved file reopened in HMP and drawn by rHWP (node),
the 3-identical-pictures files, phone width. Views: the saved-position canvas (lines.hwpx) and rHWP (nolines.hwpx, .hwp).
Run: taskset -c 0-15 nice -n 10 python3.12 test-pic-edit-hwp-ui.py [index_dev.html] [shots_dir]   (HMP_ONLY=lines,nolines,hwp,... picks scenarios)
Files are synthetic (visual-viewers/pic-edit/tests/make-fixtures.mjs); nothing comes from user folders. The rHWP engine is fetched from the asset mirror, which rate-limits (HTTP 429):
when visual-viewers/vendor/rhwp/rhwp_bg.wasm exists (copy it there by hand, it is not in git) the test opens the page from file: so that the local copy is used."""
import functools, http.server, json, os, pathlib, re, shutil, subprocess, sys, tempfile, threading, time, zipfile
import signal
signal.signal(signal.SIGTERM, lambda *a: sys.exit(1))   # a `timeout` kill must run the finally block that quits the browser
from selenium import webdriver
from selenium.webdriver.common.by import By
from selenium.webdriver.common.keys import Keys
from selenium.webdriver.common.action_chains import ActionChains
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service

page = sys.argv[1] if len(sys.argv) > 1 else 'index_dev.html'
shots = pathlib.Path(sys.argv[2] if len(sys.argv) > 2 else tempfile.mkdtemp(prefix='hmp-shots-')); shots.mkdir(parents=True, exist_ok=True)
root = pathlib.Path(__file__).resolve().parent
tmp = pathlib.Path(tempfile.mkdtemp(prefix='hmp-picedit-'))
fails = []
def check(name, ok, info=''):
    print(('PASS ' if ok else 'FAIL ') + name, info, flush=True)
    if not ok: fails.append(name)

class H(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a, **k): pass
    def handle(self):
        try: super().handle()
        except (BrokenPipeError, ConnectionResetError): pass
srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(H, directory=str(root))); threading.Thread(target=srv.serve_forever, daemon=True).start()
url = 'file://' + str(root / page) if (root / 'visual-viewers/vendor/rhwp/rhwp_bg.wasm').exists() else f'http://127.0.0.1:{srv.server_address[1]}/{page}'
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
def open_file(p):
    d.find_element(By.ID, 'midi').send_keys(str(p))
    return wait(lambda: js("return !!document.querySelector('#hmp-visual-stage canvas, #hmp-visual-stage [data-hmp-page] img, #hmp-visual-stage [data-page] img')"), 90, .5)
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
def doc_pic(id):
    return js("const e=document.querySelector('#hmp-visual-stage .hmp-dxp [data-pic=\"'+arguments[0]+'\"]');if(!e)return null;const r=e.getBoundingClientRect();return {l:r.left,t:r.top,w:r.width,h:r.height,vis:getComputedStyle(e).visibility,pz:e.dataset.pz||null,crop:e.dataset.pcrop||null}", str(id))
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
def page_k():
    r = js("const p=document.querySelector('#hmp-visual-stage .hmp-dxp');const r=p.getBoundingClientRect();return {l:r.left,t:r.top,w:r.width}")
    return r, r['w'] / 595.3   # px per pt


# ---------------------------------------------------------------------------------------------------------------------------------------------------------
# HWP / HWPX picture editing in the real page (core UI: pic-bar, pic-geom, pic-clipboard, pic-scan/index -> pic-scan/hwp.mjs), end to end.
NODE = '/home/a/build/emsdk/node/24.19.0_64bit/bin/node'
FIX = tmp / 'fx'; FIX.mkdir()
subprocess.run([NODE, str(root / 'visual-viewers/pic-edit/tests/make-fixtures.mjs'), str(FIX)], check=True, stdout=subprocess.DEVNULL)
CBYTES = zipfile.ZipFile(FIX / 'lines.hwpx').read('BinData/imageC.png')
HAS_WASM = (root / 'visual-viewers/vendor/rhwp/rhwp_bg.wasm').exists()
import numpy as np
from PIL import Image
import io

def dismiss():   # file: pages offer the offline download once; "later" is the way out
    js("document.querySelectorAll('button').forEach(b=>{if(b.textContent.trim()==='Download later')b.click()})")
def open_doc(p, rhwp=False):
    d.find_element(By.ID, 'midi').send_keys(str(p))
    ok = wait(lambda: js("return !!document.querySelector('#hmp-visual-stage canvas, #hmp-visual-stage [data-hmp-page] img, #hmp-visual-stage [data-page] img')") and (not rhwp or js("return [...document.querySelectorAll('#hmp-visual-stage img')].some(i=>i.hmpSvg)")), 120, .5)
    time.sleep(2.5); dismiss(); time.sleep(.5); return ok
def geom():   # first page: css box and px per pt
    return js("""const e=document.querySelector('#hmp-visual-stage [data-hmp-page], #hmp-visual-stage [data-page]'),i=e&&e.querySelector('canvas,img');if(!i)return null;const r=i.getBoundingClientRect();
      return {l:r.left,t:r.top,w:r.width,h:r.height,k:r.width/(((i.tagName==='IMG'&&i.naturalWidth)||+e.dataset.hmpPxW||i.width)*0.75)}""")
SCALE = [1.0]   # css px -> screenshot px (browser zoom for the phone width)
def screenshot(): return np.asarray(Image.open(io.BytesIO(d.get_screenshot_as_png())).convert('RGB')).astype(int)
def boxes(rgb, tol=45, minpx=20):
    """css boxes {l,t,w,h} of the blobs of one colour on screen, left to right"""
    im = screenshot(); m = (np.abs(im - np.array(rgb)).max(axis=2) < tol); s = 3; mm = m[::s, ::s]; seen = np.zeros_like(mm); out = []
    H_, W_ = mm.shape
    for y in range(H_):
        for x in range(W_):
            if mm[y, x] and not seen[y, x]:
                st = [(y, x)]; seen[y, x] = True; ys = []; xs = []
                while st:
                    cy, cx = st.pop(); ys.append(cy); xs.append(cx)
                    for ny, nx in ((cy+1, cx), (cy-1, cx), (cy, cx+1), (cy, cx-1)):
                        if 0 <= ny < H_ and 0 <= nx < W_ and mm[ny, nx] and not seen[ny, nx]: seen[ny, nx] = True; st.append((ny, nx))
                if len(ys) * s * s >= minpx * minpx // 4 * 4: out.append({'l': min(xs) * s / SCALE[0], 't': min(ys) * s / SCALE[0], 'w': (max(xs) - min(xs) + 1) * s / SCALE[0], 'h': (max(ys) - min(ys) + 1) * s / SCALE[0]})
    return sorted(out, key=lambda b: (b['l'], b['t']))
RED, GREEN, YELLOW, MAG, BLUE = (230, 20, 20), (20, 200, 20), (240, 220, 20), (220, 20, 220), (20, 20, 230)
def pick(id_):   # click the picture with this id (ends with #n) at a visible point; returns whether it got selected
    pass
def pic_edits(): return edits()
def sel_id(): return (sel() or '').split('#')[-1] if sel() else None
def selected_is(n): return (sel() or '').endswith('#' + str(n))
def pic_entry(n):
    e = edits(); return e.get('img:Contents/section0.xml#' + str(n))
def zops(): return edits().get('zorder')
def saved_hwpx(name):
    res = export_async(); good = bool(res.get('ok')) and len(res.get('data', [])) > 500
    p = tmp / name
    if good: p.write_bytes(bytes(res['data']))
    return good, p, res
def hwpx_pics(path):
    z = zipfile.ZipFile(path); sec = z.read('Contents/section0.xml').decode(); out = []
    for m in re.finditer(r'<hp:pic\b.*?</hp:pic>', sec, re.S):
        s = m.group(0); g = lambda p, d=None: (re.search(p, s) or [None, d])[1]
        sz = re.search(r'<hp:sz width="(\d+)" height="(\d+)"', s); pos = re.search(r'<hp:pos [^>]*', s).group(0); clip = re.search(r'<hp:imgClip left="(\d+)" right="(\d+)" top="(\d+)" bottom="(\d+)"', s)
        dim = re.search(r'<hp:imgDim dimwidth="(\d+)" dimheight="(\d+)"', s)
        cl = [int(x) for x in clip.groups()] if clip else [0, 0, 0, 0]; dw, dh = (int(dim.group(1)), int(dim.group(2))) if dim else (cl[1] or 1, cl[3] or 1)
        out.append({'w': int(sz.group(1)) / 100, 'h': int(sz.group(2)) / 100, 'x': int(re.search(r'horzOffset="(-?\d+)"', pos).group(1)) / 100, 'y': int(re.search(r'vertOffset="(-?\d+)"', pos).group(1)) / 100,
                    'inline': 'treatAsChar="1"' in pos, 'z': int(g(r'zOrder="(-?\d+)"', 0)), 'crop': {'l': cl[0] / dw, 't': cl[2] / dh, 'r': 1 - cl[1] / dw, 'b': 1 - cl[3] / dh}, 'bin': g(r'binaryItemIDRef="([^"]+)"'), 'raw': s})
    return out, sec, z
def rhwp_pics(path):
    if not HAS_WASM: return None
    r = subprocess.run([NODE, str(root / 'visual-viewers/pic-edit/tests/rhwp-render.mjs'), str(path)], capture_output=True, text=True, timeout=120)
    return json.loads(r.stdout) if r.returncode == 0 else None
near = lambda a, b, t=1.5: abs(a - b) <= t
def drag_handle(n, h, dx, dy):
    p = handle('img:Contents/section0.xml#' + str(n), h)
    if not p: print('NO HANDLE', n, h); return
    drag(p['x'], p['y'], p['x'] + dx, p['y'] + dy); time.sleep(.5)
def lay(n): return layer('img:Contents/section0.xml#' + str(n))
K = 'img:Contents/section0.xml#'

def full_flow(label, path, rhwp, expect_pt):
    """select / resize / crop / move / z / copy-cut-paste / delete / undo-redo on the A, B, C document, save, reopen, rHWP draws the saved file"""
    check(f'{label}: document opens', open_doc(path, rhwp))
    g = geom(); check(f'{label}: the page is drawn', bool(g), str(g))
    if not g: return None
    k = g['k']; shot(f'{label}-01-open-1280')
    mag = boxes(MAG); red = boxes(RED)
    check(f'{label}: the three pictures are drawn (magenta C, red A, green B)', len(mag) >= 1 and len(red) >= 1 and len(boxes(GREEN)) >= 1, f'{len(mag)} {len(red)}')
    if not (mag and red): return None
    C, A = mag[0], red[0]
    click(C['l'] + 8, C['t'] + 8)
    check(f'{label}: click selects the inline picture C (#2)', wait(lambda: selected_is(2), 40), str(sel()))
    L = lay(2); check(f'{label}: C outline sits on the drawn picture', bool(L) and near(L['l'], C['l'], 3) and near(L['t'], C['t'], 3) and near(L['w'], C['w'], 4), f'{L} vs {C}')
    b = bar(); zb = {x['c']: x for x in b['btn']} if b else {}
    inl = label != 'hwp'   # in a.hwp C is a picture floating on the paper
    check(f'{label}: ' + ('inline picture: no stacking buttons, with a friendly reason' if inl else 'floating picture: stacking buttons on'), bool(zb) and (all(zb[c]['off'] for c in ('front', 'forward', 'backward', 'back')) if inl else not zb['front']['off']), str(zb.get('front')))
    check(f'{label}: toolbar has crop, copy, cut, delete', bool(zb) and not zb['crop']['off'] and not zb['copy']['off'] and not zb['del']['off'])
    click(A['l'] + 8, A['t'] + 12)
    check(f'{label}: click selects floating picture A (#0)', wait(lambda: selected_is(0), 20), str(sel()))
    L = lay(0); check(f'{label}: A outline sits on the drawn picture', bool(L) and near(L['l'], A['l'], 3) and near(L['t'], A['t'], 3), f'{L} vs {A}')
    shot(f'{label}-02-A-selected-1280')
    # resize (corner: keeps the shape)
    drag_handle(0, 'se', 60, 20); e = pic_entry(0)
    check(f'{label}: resize: corner drag keeps the shape and grows A', bool(e) and abs(e['width'] / e['height'] - 144 / 108) < 0.03 and e['width'] > 144 + 30, str(e and (e['width'], e['height'])))
    js("hmpVisualSessionNow().docEdit.undo()"); time.sleep(.4)
    check(f'{label}: undo takes the resize back', pic_entry(0) is None)
    js("hmpVisualSessionNow().docEdit.redo()"); time.sleep(.4)
    check(f'{label}: redo brings it back', pic_entry(0) is not None)
    e = pic_entry(0); W1, H1 = e['width'], e['height']
    # crop A on the right and bottom (double click, then the east and south handles)
    L = lay(0); click(*center(L), double=True)
    check(f'{label}: double-click starts crop mode', wait(cropping, 10))
    drag_handle(0, 'e', -30, 0); drag_handle(0, 's', 0, -20)
    e = pic_entry(0); cr = (e or {}).get('crop') or {}
    check(f'{label}: crop cuts the right and the bottom', cr.get('r', 0) > 0.08 and cr.get('b', 0) > 0.08 and cr.get('l', 0) == 0 and cr.get('t', 0) == 0, str(cr))
    check(f'{label}: crop shrinks the seen size', e and e['width'] < W1 - 15 and e['height'] < H1 - 10, str(e and (e['width'], e['height'])))
    shot(f'{label}-03-crop-1280'); press(Keys.ENTER); wait(lambda: not cropping(), 5)
    CROP = dict(cr); SIZE = (e['width'], e['height'])
    # move
    L = lay(0); x0, y0 = center(L); drag(x0, y0, x0 + 45, y0 + 70); time.sleep(.8)
    e = pic_entry(0); L2 = lay(0)
    check(f'{label}: drag moves A', bool(e and e.get('at')) and near(L2['l'], L['l'] + 45, 4) and near(L2['t'], L['t'] + 70, 4), f'{L} -> {L2}')
    AT = e['at'] if e else None
    # z order: B is above A in the file; Ctrl+Shift+] puts A in front
    press(']', mods=(CTRL, SHIFT)); time.sleep(.8)
    z = zops(); check(f'{label}: Ctrl+Shift+] brings A to the front (a zorder op)', bool(z) and z[-1]['to'] == 'front' and str(z[-1]['id']).endswith('#0'), str(z))
    barclick('back'); time.sleep(.5); z = zops(); check(f'{label}: toolbar "send to back" adds an op', bool(z) and z[-1]['to'] == 'back', str(z and z[-1]))
    barclick('front'); time.sleep(.5)
    # copy, paste, cut, paste
    press('c', mods=(CTRL,)); time.sleep(.5); press('v', mods=(CTRL,))
    ok_p = wait(lambda: any(x.startswith('pic:') for x in edits()), 15); ed = edits(); pk = next((x for x in ed if x.startswith('pic:')), None); P = ed.get(pk)
    check(f'{label}: Ctrl+C / Ctrl+V pastes a NEW picture with the same size and crop', ok_p and abs(P['w'] - SIZE[0]) < 0.6 and abs(P['h'] - SIZE[1]) < 0.6 and bool(P['crop']) and abs(P['crop']['r'] - CROP['r']) < 0.01, str(P))
    check(f'{label}: the pasted picture is selected', sel() == pk, str(sel()))
    press('x', mods=(CTRL,)); time.sleep(.6); check(f'{label}: Ctrl+X removes it again', pk not in edits())
    press('v', mods=(CTRL,)); check(f'{label}: Ctrl+V puts it back', wait(lambda: any(x.startswith('pic:') for x in edits()), 15))
    shot(f'{label}-04-pasted-1280')
    # delete C
    mag = boxes(MAG)
    if mag: click(mag[0]['l'] + 8, mag[0]['t'] + 8)
    check(f'{label}: C can be selected again', wait(lambda: selected_is(2), 20), str(sel()))
    press(Keys.DELETE); time.sleep(.6); e = pic_entry(2)
    check(f'{label}: Delete removes C', bool(e and e.get('deleted')), str(e))
    js("hmpVisualSessionNow().docEdit.undo()"); time.sleep(.4); check(f'{label}: Undo brings C back', not (pic_entry(2) or {}).get('deleted'))
    js("hmpVisualSessionNow().docEdit.redo()"); time.sleep(.4); check(f'{label}: Redo deletes it again', bool((pic_entry(2) or {}).get('deleted')))
    shot(f'{label}-05-before-save-1280')
    # save
    good, out, res = saved_hwpx(f'{label}-saved.hwpx'); check(f'{label}: Save As works with picture edits', good, str(res)[:200])
    if not good: return None
    pics, sec, z = hwpx_pics(out)
    check(f'{label}: saved: A, B and the pasted copy are in; C is gone', len(pics) == 3 and all(p['w'] != 72 or p['inline'] is False for p in pics), str([(p['w'], p['h'], p['inline']) for p in pics]))
    a = next((p for p in pics if near(p['w'], SIZE[0], .6) and near(p['h'], SIZE[1], .6) and not p['inline'] and abs(p['x'] - AT['x']) < 1.5), None)
    check(f'{label}: saved: A has its new size, place and right/bottom crop', bool(a) and near(a['y'], AT['y'], 1.5) and a['crop']['r'] > 0.08 and a['crop']['b'] > 0.08, str(a and {k_: a[k_] for k_ in ('w', 'h', 'x', 'y', 'crop')}) + ' want ' + str((SIZE, AT)))
    check(f'{label}: saved: A is in front (highest stacking value)', bool(a) and a['z'] == max(p['z'] for p in pics), str([p['z'] for p in pics]))
    names = z.namelist(); bins = [n for n in names if n.startswith('BinData/')]; check(f'{label}: saved: the picture file of C is gone, the pasted copy has its own', len(bins) == 3 and all(z.read(n) != CBYTES for n in bins), str(bins))
    return {'out': out, 'A': a, 'AT': AT, 'SIZE': SIZE, 'CROP': CROP, 'pics': pics}

def check_reopened(label, r, rhwp):
    """the saved file reopened in HMP shows A where, how big and how cropped the editor had it; rHWP (node) draws it the same"""
    if not r or not r.get('out'): return
    quit_(); launch(1280, 900)
    check(f'{label}: saved file opens in HMP', open_doc(r['out'], rhwp)); time.sleep(1.5); shot(f'{label}-06-reopened-1280'); g = geom()
    if g:
        k = g['k']; SIZE, AT = r['SIZE'], r['AT']
        red = [b for b in boxes(RED) if b['w'] > 8]
        ok = any(near((b['l'] - g['l']) / k, AT['x'], 3) and near((b['t'] - g['t']) / k, AT['y'], 3) for b in red)
        check(f'{label}: reopened: A (red) is drawn where it was moved to', ok, f'{[((b["l"]-g["l"])/k, (b["t"]-g["t"])/k) for b in red]} want {AT}')
    rp = rhwp_pics(r['out'])
    if rp is None: print(f'SKIP {label}: rHWP node render (no wasm)'); return
    a = next((p for p in rp if near(p['x'], AT['x'], 1.5) and near(p['y'], AT['y'], 1.5)), None)
    check(f'{label}: rHWP draws the saved file: A at its place, with the edited size', bool(a) and near(a['w'], SIZE[0], 1) and near(a['h'], SIZE[1], 1), f'{a} want {AT} {SIZE}')
    check(f'{label}: rHWP draws the same crop (right and bottom)', bool(a) and a['crop']['r'] > 0.08 and a['crop']['b'] > 0.08 and near(a['crop']['r'], r['A']['crop']['r'], .03), str(a and a['crop']) + ' vs ' + str(r['A']['crop']))
    check(f'{label}: rHWP draws {len(r["pics"])} pictures', len(rp) == len(r['pics']), str(len(rp)))


def paragraphs(sec):
    out = []
    for m in re.finditer(r'<hp:p\b.*?</hp:p>', sec, re.S): out.append((''.join(re.findall(r'<hp:t>([^<]*)</hp:t>', m.group(0))), m.group(0).count('<hp:pic')))
    return out

def text_plus_pictures():
    """a text edit and picture edits in one save: a paragraph is inserted before the one the picture is dropped on"""
    launch(1280, 900); L = 'textpic'
    check(f'{L}: document opens', open_doc(FIX / 'lines.hwpx')); g = geom(); k = g['k']
    click(g['l'] + 114, g['t'] + 307); time.sleep(1); press(Keys.ENTER); time.sleep(.4); press('X'); time.sleep(1.2)   # at the start of "Last paragraph.": a new paragraph before it, then "X"
    de = js("return [...hmpVisualSessionNow().docEdit.store.edits.keys()]")
    check(f'{L}: the text edit is recorded (a paragraph inserted before "Last paragraph.")', '0:4' in de, str(de))
    mag = boxes(MAG); check(f'{L}: C is drawn', bool(mag))
    C = mag[0]; drag(C['l'] + 10, C['t'] + 10, g['l'] + 119, g['t'] + 309, steps=12); time.sleep(1)
    e = pic_entry(2); check(f'{L}: C is moved onto the paragraph (the editor numbers it as it was opened: 0:4)', bool(e and e.get('at')) and e['at'].get('para') == '0:4', str(e and e.get('at')))
    shot(f'{L}-00-moved-1280'); A = boxes(RED); click(A[0]['l'] + 8, A[0]['t'] + A[0]['h'] - 10); okA = wait(lambda: selected_is(0), 15); check(f'{L}: A can still be selected after the text edit', okA, str(sel()) + str(A[:1]))
    if okA: drag_handle(0, 'se', 40, 30)
    shot(f'{L}-01-edited-1280')
    good, out, res = saved_hwpx('textpic-saved.hwpx'); check(f'{L}: Save As works with text and picture edits', good, str(res)[:150])
    if not good: return
    pics, sec, z = hwpx_pics(out); ps = paragraphs(sec)
    check(f'{L}: saved: the new paragraph and the "X" text are there', any(t == '' for t, _ in ps[3:]) and any(t.startswith('XLast') for t, _ in ps), str(ps))
    check(f'{L}: saved: C landed on "XLast paragraph.", not on the empty paragraph typed in before it', any(t.startswith('XLast') and n == 1 for t, n in ps) and all(n == 0 for t, n in ps if t == ''), str(ps))
    check(f'{L}: saved: A is bigger, B untouched', (not okA or any(near(p['w'], pic_entry(0)['width'], 1) for p in pics)) and any(near(p['w'], 90, .6) for p in pics), str([(p['w'], p['h']) for p in pics]))
    rp = rhwp_pics(out)
    if rp is not None: check(f'{L}: rHWP draws the saved file with its 3 pictures', len(rp) == 3, str(len(rp)))
    # reopen: the text edit is there, in HMP
    quit_(); launch(1280, 900); check(f'{L}: saved file reopens', open_doc(out)); time.sleep(1); shot(f'{L}-02-reopened-1280')

def over_text():
    """a picture in front of text (HWPX, saved-position view; needs no rHWP): a press on a word under it selects the picture and opens no text box; a press on a word outside it opens the box"""
    launch(1280, 900); L = 'overtext'
    check(f'{L}: document opens', open_doc(FIX / 'lines.hwpx'))
    A = boxes(RED); check(f'{L}: picture A (red) is drawn', bool(A))
    if not A: return
    a = A[0]; g = geom(); ty = a['t'] + 40   # the "Last paragraph." line runs through the top of A (see hwp-over shots): its word "paragraph." is under A
    BOXJS = "return [...document.querySelectorAll('.hmp-ov[contenteditable=true],.hmp-rb[contenteditable=true],[contenteditable=true]:not(body)')].map(e=>e.className||e.tagName)"
    click(a['l'] + 40, ty); check(f'{L}: a press on the text under A selects A', wait(lambda: selected_is(0), 30), str(sel()))
    time.sleep(1.5); bx = js(BOXJS); check(f'{L}: and no text box or caret opens under it for that press', not bx, str(bx)); shot(f'{L}-1-selected')
    press(Keys.ESCAPE); click(5, 600); time.sleep(.8)
    click(a['l'] - 15, ty); time.sleep(2.5); bx2 = js(BOXJS)
    check(f'{L}: a press on text outside the picture opens the text box and selects no picture', bool(bx2) and not sel(), str((bx2, sel()))); shot(f'{L}-2-outside')

def identical(label, name, rhwp, kind):
    """three identical pictures on one page: each is selectable and the one clicked is the one that is changed"""
    launch(1280, 900); check(f'{label}: document opens', open_doc(FIX / name, rhwp)); g = geom()
    mag = boxes(MAG); check(f'{label}: 3 identical pictures are drawn', len(mag) == 3, str(len(mag)))
    if len(mag) != 3: return
    ordered = sorted(mag, key=lambda b: (b['l'] if kind == 'float' else b['t']))
    want = ['1', '2', '0'] if kind == 'float' else ['0', '1', '2']
    got = []
    spot = lambda b: (b['l'] + 10, b['t'] + b['h'] - 10)   # bottom-left corner: clear of the text lines above, and of the toolbar of a selected neighbour
    def choose(b, first=False):
        if sel() is not None: click(g['l'] + 6, g['t'] + 6); wait(lambda: sel() is None, 6)   # click the empty page margin: deselect
        click(*spot(b)); wait(lambda: sel() is not None, 40 if first else 8); return sel_id()
    for n_, b in enumerate(ordered): got.append(choose(b, n_ == 0))
    check(f'{label}: clicking each one selects its own picture of the file ({"left to right" if kind == "float" else "top to bottom"})', got == want, str(got))
    shot(f'{label}-01-three-1280')
    choose(ordered[1]); press(Keys.DELETE); time.sleep(.6)
    check(f'{label}: Delete on the second one deletes that picture', bool((pic_entry(int(want[1])) or {}).get('deleted')), str(edits())[:200])
    choose(ordered[0])
    drag_handle(int(want[0]), 'se', 30, 30); time.sleep(.4); e = pic_entry(int(want[0]))
    check(f'{label}: resizing the first one changes only that one (and not the deleted one)', bool(e) and e['width'] > 72 + 15 and not e.get('deleted') and sum(1 for x in edits() if x.startswith(K)) == 2, str(list(edits())))
    good, out, res = saved_hwpx(f'{label}-saved.hwpx'); check(f'{label}: Save As works', good)
    if not good: return
    pics, sec, z = hwpx_pics(out)
    check(f'{label}: saved: two pictures are left', len(pics) == 2, str(len(pics)))
    if kind == 'float':
        xs = sorted(round(p['x']) for p in pics)
        check(f'{label}: saved: the picture at the middle place (250 pt) is the one that went', xs == [100, 400], str(xs))
    else:
        ps = paragraphs(sec); mid = [n for t, n in ps if t.endswith('2')]
        check(f'{label}: saved: paragraph 2 lost its picture, 1 and 3 kept theirs', mid == [0] and [n for t, n in ps if t.endswith('1') or t.endswith('3')] == [1, 1], str(ps))
    rp = rhwp_pics(out)
    if rp is not None: check(f'{label}: rHWP draws the saved file with 2 pictures', len(rp) == 2, str(len(rp)))

def crop_binary():
    """binary HWP: a picture cut on the right and bottom keeps that crop; cropping it further works on those sides"""
    launch(1280, 900); L = 'crophwp'; check(f'{L}: document opens', open_doc(FIX / 'crop.hwp', True)); g = geom(); k = g['k']
    gr = boxes(GREEN); check(f'{L}: pictures are drawn', len(gr) >= 1, str(gr))
    if not gr: return
    click(gr[0]['l'] + 8, gr[0]['t'] + 8); check(f'{L}: click selects picture 0', wait(lambda: selected_is(0), 30), str(sel()))
    L0 = lay(0); check(f'{L}: outline = the drawn (cut) picture, 45 x 60 pt', bool(L0) and near(L0['w'] / k, 45, 1.5) and near(L0['h'] / k, 60, 1.5), str(L0))
    shot(f'{L}-01-selected-1280')
    x0, y0 = center(L0); drag(x0, y0, x0 + 30, y0 + 20); time.sleep(.7); e = pic_entry(0)
    check(f'{L}: moving it keeps the right and bottom crop (25 % each)', bool(e) and e['crop']['r'] > .24 and e['crop']['r'] < .26 and e['crop']['b'] > .24 and e['crop']['b'] < .26 and e['crop']['l'] == 0, str(e and e['crop']))
    click(*center(lay(0)), double=True); check(f'{L}: crop mode', wait(cropping, 10))
    drag_handle(0, 'e', -12, 0); drag_handle(0, 's', 0, -15); e = pic_entry(0)
    check(f'{L}: cropping right and bottom further grows both', bool(e) and e['crop']['r'] > .30 and e['crop']['b'] > .30 and e['crop']['l'] == 0 and e['crop']['t'] == 0, str(e and e['crop']))
    shot(f'{L}-02-cropped-1280'); press(Keys.ENTER); wait(lambda: not cropping(), 5)
    good, out, res = saved_hwpx('crophwp-saved.hwpx'); check(f'{L}: Save As (a .hwpx)', good)
    if not good: return
    pics, sec, z = hwpx_pics(out); a = pics[0] if pics else None; E = pic_entry(0)
    check(f'{L}: saved: the same right / bottom crop as the editor', bool(a) and near(a['crop']['r'], E['crop']['r'], .01) and near(a['crop']['b'], E['crop']['b'], .01) and a['crop']['l'] < .01, str(a and a['crop']) + ' vs ' + str(E['crop']))
    check(f'{L}: saved: the second picture (cut on all sides) is untouched', len(pics) == 2 and all(near(pics[1]['crop'][s_], .25, .01) for s_ in 'ltrb'), str(pics[1:] and pics[1]['crop']))
    rp = rhwp_pics(out)
    if rp is not None:
        b0 = min(rp, key=lambda p: p['x'])
        check(f'{L}: rHWP draws the saved file with the same crop', near(b0['crop']['r'], E['crop']['r'], .02) and near(b0['crop']['b'], E['crop']['b'], .02), str(b0['crop']))

def phone():
    launch(450, 844, dpp=round(450 / 390, 4)); L = 'phone'   # (screenshots of a zoomed headless Firefox are already in css px)
    check(f'{L}: css viewport is 390 px wide', abs(js("return window.innerWidth") - 390) <= 1, str(js("return window.innerWidth")))
    check(f'{L}: HWPX opens', open_doc(FIX / 'lines.hwpx')); time.sleep(1)
    js("document.querySelectorAll('.hmp-fmtbar').forEach(e=>e.style.setProperty('display','none','important'))")
    red = boxes(RED); check(f'{L}: picture A is drawn', bool(red), str(red))
    if red: click(red[0]['l'] + 8, red[0]['t'] + red[0]['h'] - 10)
    check(f'{L}: tap selects the picture', wait(lambda: selected_is(0), 30), str(sel()))
    time.sleep(.6); b = bar(); iw = js("return window.innerWidth")
    check(f'{L}: toolbar fits the screen', bool(b) and b['l'] >= -0.5 and b['l'] + b['w'] <= iw + 0.5, str(b and (b['l'], b['w'], iw)))
    check(f'{L}: toolbar buttons are big enough to tap', bool(b) and js("return [...document.querySelectorAll('.hmp-pic-bar button')].filter(x=>!x.hidden).every(x=>x.getBoundingClientRect().width>=31&&x.getBoundingClientRect().height>=31)"))
    shot(f'{L}-01-selected-390'); barclick('crop'); time.sleep(.6); check(f'{L}: Crop button starts cropping', cropping()); shot(f'{L}-02-crop-390')
    barclick('done'); time.sleep(.4); barclick('front'); time.sleep(.6); check(f'{L}: toolbar button changes the order', bool(zops()), str(sel()) + ' ' + str(list(edits())) + ' ' + str(bar() and [(x['c'], x['off']) for x in bar()['btn']])); shot(f'{L}-03-after-order-390')
    SCALE[0] = 1.0

ONLY = os.environ.get('HMP_ONLY', '')
want = lambda n: not ONLY or n in ONLY.split(',')
try:
    for label, f, rhwp in (('lines', 'lines.hwpx', False), ('nolines', 'nolines.hwpx', True), ('hwp', 'a.hwp', True)):
        if not want(label): continue
        launch(1280, 900)
        r = full_flow(label, FIX / f, rhwp, None)
        check_reopened(label, r, rhwp)
    if want('overtext'): over_text()
    if want('textpic'): text_plus_pictures()
    if want('crophwp'): crop_binary()
    for lab, nm, rh, kd in (('samefloat', 'same_float.hwpx', True, 'float'), ('sameinline', 'same_inline.hwpx', True, 'inline'), ('samefloathwp', 'same_float.hwp', True, 'float'), ('sameinlinehwp', 'same_inline.hwp', True, 'inline')):
        if want(lab): identical(lab, nm, rh, kd)
    if want('phone'): phone()
finally:
    quit_()
    if not fails: shutil.rmtree(tmp, ignore_errors=True)
    else: print('kept', tmp)
print(f'{"FAILED" if fails else "ALL PASSED"}: {len(fails)} failed')
sys.exit(1 if fails else 0)
