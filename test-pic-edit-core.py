#!/usr/bin/env python3.12
"""Headless Firefox test of picture editing in a Word document (docs/picture-editing.md): select by click, resize, crop, move, z-order,
copy / cut / paste, delete, undo / redo, Save As, the saved file read again in HMP and drawn by LibreOffice, phone width, keyboard.
Run: taskset -c 0-15 nice -n 10 python3.12 test-pic-edit-core.py [index_dev.html] [shots_dir]
The document is built here (a synthetic DOCX with 2 overlapping floating pictures and 1 inline picture); nothing comes from user folders."""
import functools, http.server, json, os, pathlib, re, shutil, subprocess, sys, tempfile, threading, time, zipfile
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent / 'tests'))
import doc_picture_fixtures as F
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

# ---- the document: A (red) and B (blue) float and overlap, C (green) is inline ----
XH = F.XH; REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/image'
NS = ('xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" '
      'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"')
E = 12700
def graphic(id, rid, cx, cy): return (f'<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="{id}" name="P{id}"/><pic:cNvPicPr/></pic:nvPicPr>'
    f'<pic:blipFill><a:blip r:embed="{rid}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="{cx}" cy="{cy}"/></a:xfrm><a:prstGeom prst="rect"/></pic:spPr></pic:pic></a:graphicData></a:graphic>')
def inline(id, rid, w, h): cx, cy = w * E, h * E; return f'<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="{cx}" cy="{cy}"/><wp:effectExtent l="0" t="0" r="0" b="0"/><wp:docPr id="{id}" name="Picture {id}"/><wp:cNvGraphicFramePr/>{graphic(id, rid, cx, cy)}</wp:inline></w:drawing></w:r>'
def anchor(id, rid, w, h, rh, x, y): cx, cy = w * E, h * E; return (f'<w:r><w:drawing><wp:anchor distT="0" distB="0" distL="0" distR="0" simplePos="0" relativeHeight="{rh}" behindDoc="0" locked="0" layoutInCell="1" allowOverlap="1"><wp:simplePos x="0" y="0"/>'
    f'<wp:positionH relativeFrom="page"><wp:posOffset>{x * E}</wp:posOffset></wp:positionH><wp:positionV relativeFrom="page"><wp:posOffset>{y * E}</wp:posOffset></wp:positionV><wp:extent cx="{cx}" cy="{cy}"/><wp:effectExtent l="0" t="0" r="0" b="0"/><wp:wrapNone/><wp:docPr id="{id}" name="Picture {id}"/><wp:cNvGraphicFramePr/>{graphic(id, rid, cx, cy)}</wp:anchor></w:drawing></w:r>')
A_POS, B_POS, SIZE = (200, 250), (260, 290), (150, 100)
def make_doc(path, apos=A_POS):
    for n, c in (('a', (220, 30, 30)), ('b', (30, 60, 220)), ('c', (30, 170, 60))): F.make_png(tmp / (n + '.png'), 120, 80, c)
    paras = [f'Paragraph number {i} lorem ipsum dolor sit amet consectetur adipiscing elit sed do' for i in range(1, 7)]
    body = ''.join(f'<w:p><w:r><w:t xml:space="preserve">{p}</w:t></w:r>' + (inline(1, 'rId5', 90, 60) if i == 1 else '') + (anchor(2, 'rId6', *SIZE, 251660000, *apos) + anchor(3, 'rId7', *SIZE, 251660100, *B_POS) if i == 3 else '') + '</w:p>' for i, p in enumerate(paras))
    F.zipw(path, {
      '[Content_Types].xml': XH + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
      '_rels/.rels': XH + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
      'word/_rels/document.xml.rels': XH + f'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId5" Type="{REL}" Target="media/c.png"/><Relationship Id="rId6" Type="{REL}" Target="media/a.png"/><Relationship Id="rId7" Type="{REL}" Target="media/b.png"/></Relationships>',
      'word/media/a.png': (tmp / 'a.png').read_bytes(), 'word/media/b.png': (tmp / 'b.png').read_bytes(), 'word/media/c.png': (tmp / 'c.png').read_bytes(),
      'word/document.xml': XH + f'<w:document {NS}><w:body>{body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>'})
DOC = tmp / 'pics.docx'; make_doc(DOC)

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
def open_file(p):
    d.find_element(By.ID, 'midi').send_keys(str(p))
    return wait(lambda: js("return !!document.querySelector('#hmp-visual-stage .hmp-dxp [data-pic]')"), 60, .5)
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
NOBOX = "for(const D of [document,...[...document.querySelectorAll('iframe')].map(f=>{try{return f.contentDocument}catch(e){return null}}).filter(Boolean)]){if(D.querySelector('.hmp-ov[contenteditable=true],.hmp-rb[contenteditable=true],p[data-i][contenteditable=true],textarea.hmp-ta'))return false}const a=document.activeElement;return !(a&&a!==document.body&&a.isContentEditable)"
def no_box(): time.sleep(1.2); return js("return (function(){" + NOBOX + "})()")   # a press the picture takes opens no text box and places no caret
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

try:
    launch(1280, 900)
    check('document opens and the pictures are drawn by the Word view', open_file(DOC))
    check('the picture module is not loaded before the first press', not js("return performance.getEntriesByType('resource').some(r=>/doc-picture\\.mjs/.test(r.name))"))
    js("window.__pd=0;document.addEventListener('pointerdown',()=>window.__pd++)")   # presses that reach the page (text clicks) are counted
    time.sleep(1.5)
    r0, k = page_k()
    A, B, C = doc_pic(2), doc_pic(3), doc_pic(1)
    check('scanner marks: 3 pictures with docPr ids on page 1', all([A, B, C]), str([A, B, C]))
    if not all([A, B, C]): raise SystemExit
    check('floating picture A is where the file puts it (200,250 pt)', abs((A['l'] - r0['l']) / k - 200) < 3 and abs((A['t'] - r0['t']) / k - 250) < 3, f"{(A['l']-r0['l'])/k:.1f},{(A['t']-r0['t'])/k:.1f}")
    shot('01-document-1280')
    click(tx0 := js("const p=document.querySelector('#hmp-visual-stage .hmp-dxp p');const r=p.getBoundingClientRect();return r.left+20")  , js("const p=document.querySelector('#hmp-visual-stage .hmp-dxp p');const r=p.getBoundingClientRect();return r.top+r.height/2")); time.sleep(.8)
    fb = js("const b=document.querySelector('.hmp-fmtbar');if(!b||b.hidden)return null;const r=b.getBoundingClientRect();return {h:r.height,top:b.style.top,bottom:b.style.bottom}")
    check('1280: format bar is one row, only top set', bool(fb) and fb['h'] < 60 and fb['bottom'] in ('', 'auto'), str(fb)); shot('01a-text-clicked-1280')
    click(A['l'] + 10, A['t'] + 10)    # A only (B starts 60 pt to the right and 40 pt lower)
    check('first click on a picture selects it (same click that loads the tools)', wait(lambda: sel() == 'img:2', 30), str(sel()))
    check('the picture module is loaded by the first press', js("return performance.getEntriesByType('resource').some(r=>/doc-picture\\.mjs/.test(r.name))"))
    L = wait(lambda: layer('img:2') and layer('img:2')['sel'], 10) and layer('img:2')
    check('selected picture has outline and handles at the same place', bool(L) and abs(L['l'] - A['l']) < 2 and abs(L['t'] - A['t']) < 2 and abs(L['w'] - A['w']) < 2, str(L))
    b = bar(); check('toolbar shows over the picture without covering the handles', bool(b) and (b['t'] + b['h'] <= L['t'] - 4 or b['t'] >= L['t'] + L['h'] + 4), str(b))
    check('toolbar has Crop, 4 order buttons, Copy, Cut, Delete', bool(b) and [x['c'] for x in b['btn']][:8] == ['crop', 'front', 'forward', 'backward', 'back', 'copy', 'cut', 'del'], str(b and [x['c'] for x in b['btn']]))
    shot('02-A-selected-1280')
    check('a picture selected: the text-format bar is hidden (no text selection)', wait(lambda: js("const b=document.querySelector('.hmp-fmtbar');return !b||b.hidden||getComputedStyle(b).display==='none'"), 5, .1) and js("return !!document.querySelector('.hmp-pic[data-sel]')") and js("const b=document.querySelector('.hmp-fmtbar');return !b||b.getBoundingClientRect().height===0"))
    click(A['l'] + 30, A['t'] + 30); time.sleep(.3)   # first free the selection ...
    js("hmpVisualSessionNow().pics.deselect()"); time.sleep(.3)
    click(A['l'] + 3, A['t'] + 3); check('a tap 3 px inside the corner of a picture selects it', wait(lambda: sel() == 'img:2', 10), str(sel()))
    js("hmpVisualSessionNow().pics.deselect()"); time.sleep(.3)
    click(A['l'] - 3, A['t'] - 3); check('a tap 3 px outside the corner still selects it (touch margin)', wait(lambda: sel() == 'img:2', 10), str(sel()))
    js("hmpVisualSessionNow().pics.deselect()"); time.sleep(.3)
    click(B['l'] + 20, B['t'] + 20); check('overlapping pictures: the topmost one is selected', wait(lambda: sel() == 'img:3', 15), str(sel()))
    n0 = js("return window.__pd"); tx = js("const p=document.querySelector('#hmp-visual-stage .hmp-dxp p');const r=p.getBoundingClientRect();return {x:r.left+20,y:r.top+r.height/2}")
    click(tx['x'], tx['y']); time.sleep(.6)
    check('a click on text deselects the picture', sel() is None, str(sel()))
    check('and the click still reaches the text (caret as before)', js("return window.__pd") > n0)
    if os.environ.get('HMP_CORE_FIRST_ONLY'): raise SystemExit   # repeat runs of the first scenario (flake hunting)
    # ---- keys: arrows nudge ----
    click(A['l'] + 10, A['t'] + 10); wait(lambda: sel() == 'img:2')
    press(Keys.ARROW_RIGHT); press(Keys.ARROW_RIGHT); press(Keys.ARROW_DOWN, mods=(SHIFT,)); time.sleep(.5)
    e = edits().get('img:2')
    check('arrows nudge 1 pt, Shift+arrow 10 pt', bool(e) and e.get('at') and abs(e['at']['x'] - 202) < 1.5 and abs(e['at']['y'] - 260) < 1.5, str(e and e.get('at')))
    check('the entry keeps the scanner record as ref', bool(e) and abs(e['ref']['width'] - 150) < 1 and abs(e['ref']['x'] - 200) < 2 and e['ref']['kind'] == 'float', str(e and e['ref']))
    js("hmpVisualSessionNow().docEdit.undo()"); time.sleep(.4)
    check('Undo takes the nudges back (typing burst = one step)', 'img:2' not in edits(), str(list(edits().keys())))
    js("hmpVisualSessionNow().docEdit.redo()"); time.sleep(.4); check('Redo brings them back', 'img:2' in edits())
    js("hmpVisualSessionNow().docEdit.undo()"); time.sleep(.4)
    # ---- resize: corner keeps the shape ----
    click(A['l'] + 10, A['t'] + 10); wait(lambda: sel() == 'img:2')
    h = handle('img:2', 'se'); drag(h['x'], h['y'], h['x'] + 60, h['y'] + 5); time.sleep(.6)
    e = edits().get('img:2'); a = doc_pic(2)
    check('corner drag resizes and keeps the shape', bool(e) and abs(e['width'] / e['height'] - 1.5) < 0.02 and e['width'] > 150 + 30, str(e and (e['width'], e['height'])))
    check('the original picture is taken away while it is edited', a and a['vis'] == 'hidden', str(a))
    check('resize at the south-east corner leaves the top-left where it was (no "at")', e and not e.get('at'), str(e and e.get('at')))
    h = handle('img:2', 'e'); drag(h['x'], h['y'], h['x'] - 30, h['y']); time.sleep(.6); e2 = edits().get('img:2')
    check('edge handle changes one side only', e2 and abs(e2['height'] - e['height']) < 0.2 and e2['width'] < e['width'] - 15, str(e2 and (e2['width'], e2['height'])))
    # ---- crop ----
    click(*center(layer('img:2')), double=True)
    check('double-click starts crop mode', wait(cropping, 8))
    shot('03-crop-mode-1280')
    h = handle('img:2', 'w'); drag(h['x'], h['y'], h['x'] + 25, h['y']); time.sleep(.5)
    e3 = edits().get('img:2')
    check('crop: west handle cuts the left side', e3 and e3['crop']['l'] > 0.05 and e3['crop']['r'] == 0, str(e3 and e3['crop']))
    check('crop: the seen width shrinks, the height stays', e3 and e3['width'] < e2['width'] - 5 and abs(e3['height'] - e2['height']) < 0.2, str(e3 and (e3['width'], e3['height'])))
    check('crop: the left edge moved, so `at` is present', e3 and e3.get('at') is not None, str(e3 and e3.get('at')))
    press(Keys.ENTER); check('Enter ends crop mode', wait(lambda: not cropping(), 5))
    # ---- move ----
    L = layer('img:2'); cx0, cy0 = center(L); drag(cx0, cy0, cx0 - 40, cy0 + 50); time.sleep(.7)
    e4 = edits().get('img:2'); L2 = layer('img:2')
    check('drag moves the picture', e4 and e4.get('at') and abs(L2['l'] - (L['l'] - 40)) < 3 and abs(L2['t'] - (L['t'] + 50)) < 3, f"{L} -> {L2}")
    check('moved picture: at is a page place in pt', e4 and e4['at'].get('page') == 0 and abs(e4['at']['y'] - (e3['at']['y'] + 50 / k)) < 3, str(e4 and e4['at']))
    # ---- z order ----
    press(']', mods=(CTRL, SHIFT)); time.sleep(.8)
    z = edits().get('zorder')
    check('Ctrl+Shift+] brings the picture to the front (one zorder op)', z and z[-1]['id'] == '2' and z[-1]['to'] == 'front' and z[-1]['page'] == 0, str(z))
    la, lb = layer('img:2'), layer('img:3')
    check('the overlapping picture is drawn here too, so the screen shows the true order', la and lb and la['z'] > lb['z'], f'{la} {lb}')
    shot('04-A-in-front-1280')
    press('[', mods=(CTRL, SHIFT)); time.sleep(.6); z = edits().get('zorder')
    check('Ctrl+Shift+[ sends it to the back', z and z[-1]['to'] == 'back' and layer('img:2')['z'] < layer('img:3')['z'], str(z))
    press(']', mods=(CTRL,)); time.sleep(.6); z = edits().get('zorder')
    check('Ctrl+] brings it forward: above the overlapping picture', z and z[-1]['to'] == {'above': '3'} and layer('img:2')['z'] > layer('img:3')['z'], str(z[-1:]))
    press('[', mods=(CTRL,)); time.sleep(.6); z = edits().get('zorder')
    check('Ctrl+[ sends it backward: below the overlapping picture', z and z[-1]['to'] == {'below': '3'}, str(z[-1:]))
    barclick('front'); time.sleep(.6); z = edits().get('zorder'); check('toolbar: Bring to front', z and z[-1]['to'] == 'front' and len(z) == 5, str(z))
    # ---- copy / paste / cut ----
    press('c', mods=(CTRL,)); time.sleep(.5)
    press('v', mods=(CTRL,)); ok_p = wait(lambda: any(k_.startswith('pic:') for k_ in edits()), 10); ed = edits()
    pk = next((k_ for k_ in ed if k_.startswith('pic:')), None); P = ed.get(pk)
    check('Ctrl+C then Ctrl+V pastes a NEW picture with the same size, crop and original bytes', ok_p and abs(P['w'] - e4['width']) < 0.5 and abs(P['h'] - e4['height']) < 0.5 and P['crop'] and abs(P['crop']['l'] - e3['crop']['l']) < 1e-3 and P['mime'] == 'image/png', str(P))
    check('the paste is 18 pt below and right of the original', P and abs(P['at']['x'] - (e4['at']['x'] + 18)) < 3 and abs(P['at']['y'] - (e4['at']['y'] + 18)) < 3, f"{P and P['at']} vs {e4['at']}")
    check('the pasted picture is selected', sel() == pk, str(sel()))
    shot('05-after-paste-1280')
    press('x', mods=(CTRL,)); time.sleep(.6)
    check('Ctrl+X removes the picture (a new picture: its entry disappears)', pk not in edits(), str(list(edits().keys())))
    press('v', mods=(CTRL,)); check("and Ctrl+V puts it back from HMP's own copy", wait(lambda: any(k_.startswith('pic:') for k_ in edits()), 10))
    pk = next(k_ for k_ in edits() if k_.startswith('pic:'))
    # ---- delete the inline picture ----
    click(C['l'] + C['w'] / 2, C['t'] + C['h'] / 2); check('an inline picture can be selected', wait(lambda: sel() == 'img:1', 15), str(sel()))
    b = bar(); zb = {x['c']: x for x in b['btn']} if b else {}
    check('inline picture: order buttons are greyed with a friendly title', bool(zb) and all(zb[c]['off'] for c in ('front', 'forward', 'backward', 'back')) and 'overlap' in zb['front']['t'], str(zb.get('front')))
    press(Keys.DELETE); time.sleep(.6)
    check('Delete removes it (deleted: true) and the original is hidden', edits().get('img:1', {}).get('deleted') is True and doc_pic(1)['vis'] == 'hidden', str(edits().get('img:1')))
    n = js("return hmpVisualSessionNow().docEdit.pictureEditCount()")
    chip = js("return document.querySelector('.hmp-editbar')?.textContent||''")
    check('the edit chip counts picture edits', n >= 4 and 'picture' in chip, f'{n} {chip}')
    shot('06-before-save-1280')
    # ---- Save As ----
    res = export_async(); check('Save As works with picture edits', bool(res.get('ok')) and len(res.get('data', [])) > 500, str(res)[:200])
    out = tmp / 'edited.docx'
    if res.get('ok'):
        out.write_bytes(bytes(res['data']))
        z = zipfile.ZipFile(out); doc = z.read('word/document.xml').decode()
        def drawing(i):
            for m in re.finditer(r'<w:drawing>.*?</w:drawing>', doc, re.S):
                if re.search(r'<wp:docPr id="%s"' % i, m.group(0)): return m.group(0)
            return ''
        a = drawing(2); bb = drawing(3)
        check('saved: picture C (inline) is gone, A and B stay', not drawing(1) and a and bb)
        check('saved: A has its crop as a:srcRect', re.search(r'<a:srcRect l="\d+"', a) is not None, a[:100])
        rh = lambda s: int(re.search(r'relativeHeight="(\d+)"', s).group(1))
        check('saved: A is in front of B (relativeHeight)', rh(a) > rh(bb), f'{rh(a)} {rh(bb)}')
        names = z.namelist(); check('saved: the unused picture C media part is gone', 'word/media/c.png' not in names, str(names))
        check('saved: the pasted copy is a new picture with a crop', len(re.findall(r'<a:srcRect', doc)) >= 2)
        # ---- the saved file opens again in HMP: sizes, places, crop and order ----
        launch(1280, 900)
        check('saved file opens in HMP', open_file(out))
        time.sleep(1.5); r0, k = page_k()
        pics = js("return [...document.querySelectorAll('#hmp-visual-stage .hmp-dxp [data-pic]')].map(e=>{const r=e.getBoundingClientRect();return {id:e.dataset.pic,l:r.left,t:r.top,w:r.width,h:r.height,pz:+e.dataset.pz,crop:e.dataset.pcrop}})")
        byid = {p['id']: p for p in pics}
        check('reopened: three pictures (A, B and the pasted copy)', len(pics) == 3 and '2' in byid and '3' in byid and '1' not in byid, str([p['id'] for p in pics]))
        A2, B2 = byid.get('2'), byid.get('3')
        check('reopened: A is above B by relativeHeight', A2 and B2 and A2['pz'] > B2['pz'], str(A2 and A2['pz']) + ' ' + str(B2 and B2['pz']))
        check('reopened: A has the crop', A2 and A2['crop'] and float(A2['crop'].split(',')[0]) > 0.05, str(A2 and A2['crop']))
        check('reopened: A size in pt equals the edit', A2 and abs(A2['w'] / k - e4['width']) < 1.5 and abs(A2['h'] / k - e4['height']) < 1.5, f"{A2 and (A2['w']/k, A2['h']/k)} vs {(e4['width'], e4['height'])}")
        check('reopened: A is where it was moved to', A2 and abs((A2['l'] - r0['l']) / k - e4['at']['x']) < 2 and abs((A2['t'] - r0['t']) / k - e4['at']['y']) < 2, f"{A2 and ((A2['l']-r0['l'])/k, (A2['t']-r0['t'])/k)} vs {e4['at']['x']},{e4['at']['y']}")
        check('reopened: B did not change', B2 and abs((B2['l'] - r0['l']) / k - 260) < 2 and abs((B2['t'] - r0['t']) / k - 290) < 2 and abs(B2['w'] / k - 150) < 1.5)
        zi = js("const z=id=>+getComputedStyle(document.querySelector('#hmp-visual-stage .hmp-dxp [data-pic=\"'+id+'\"]').closest('[data-ab]')).zIndex;return [z(2),z(3)]")
        check('reopened: the view draws A in front of B (stacking follows relativeHeight)', zi[0] > zi[1], str(zi))
        shot('07-reopened-1280')
        soffice = shutil.which('soffice')
        if soffice:
            lo = tmp / 'lo'; lo.mkdir()
            subprocess.run(['taskset', '-c', '0-15', 'nice', '-n', '10', soffice, '--headless', f'-env:UserInstallation=file://{tmp}/lo-profile', '--convert-to', 'pdf', '--outdir', str(lo), str(out)], capture_output=True, timeout=240)
            pdf = lo / 'edited.pdf'
            if pdf.exists():
                subprocess.run(['pdftoppm', '-r', '72', '-f', '1', '-l', '1', '-png', str(pdf), str(lo / 'pg')], capture_output=True)
                png = next(iter(sorted(lo.glob('pg*.png'))), None)
                if png:
                    from PIL import Image
                    im = Image.open(png).convert('RGB'); sx = im.width / 595.3
                    px_ = lambda x, y: im.getpixel((min(im.width - 1, int(x * sx)), min(im.height - 1, int(y * sx))))
                    isred = lambda c: c[0] > 180 and c[1] < 90 and c[2] < 90; isblue = lambda c: c[2] > 170 and c[0] < 90
                    ax, ay, aw, ah = e4['at']['x'], e4['at']['y'], e4['width'], e4['height']
                    check('LibreOffice: A (red) is drawn at its new place', isred(px_(ax + aw / 2, ay + ah / 2)), str(px_(ax + aw / 2, ay + ah / 2)))
                    check('LibreOffice: B (blue) is drawn where the file puts it', isblue(px_(B_POS[0] + 140, B_POS[1] + 90)), str(px_(B_POS[0] + 140, B_POS[1] + 90)))
                    ox_, oy_ = max(ax, B_POS[0]) + 5, max(ay, B_POS[1]) + 5
                    if ox_ < ax + aw and oy_ < ay + ah and ox_ < B_POS[0] + 150 and oy_ < B_POS[1] + 100: check('LibreOffice: in the overlap A (in front) is on top', isred(px_(ox_, oy_)), str(px_(ox_, oy_)))
                    check("LibreOffice: A's old place is empty (white)", all(c > 235 for c in px_(A_POS[0] + 2, A_POS[1] + 2)) or (ax <= A_POS[0] + 2 <= ax + aw and ay <= A_POS[1] + 2 <= ay + ah), str(px_(A_POS[0] + 2, A_POS[1] + 2)))
                    shutil.copy(png, shots / '08-libreoffice-saved.png'); print('SHOT', shots / '08-libreoffice-saved.png', flush=True)
                else: check('LibreOffice: page image made', False)
            else: check('LibreOffice converts the saved file', False)
        else: print('SKIP LibreOffice not installed')
    # ---- phone width: the toolbar is usable at 390 css px ----
    launch(450, 844, dpp=round(450 / 390, 4))
    check('phone: css viewport is 390 px wide', abs(js("return window.innerWidth") - 390) <= 1, str(js("return window.innerWidth")))
    check('phone: document opens', open_file(DOC))
    time.sleep(1.5); time.sleep(0.1)
    tx = js("const p=document.querySelector('#hmp-visual-stage .hmp-dxp p');const r=p.getBoundingClientRect();return {x:r.left+20,y:r.top+r.height/2}"); click(tx['x'], tx['y']); time.sleep(.8)
    FB = "const b=document.querySelector('.hmp-fmtbar');if(!b||b.hidden)return null;const r=b.getBoundingClientRect();return {h:r.height,top:b.style.top,bottom:b.style.bottom,w:r.width}"
    fb = js(FB); check('phone: format bar shows and is one or two rows, never the whole page', bool(fb) and fb['h'] < 130 and fb['bottom'] in ('', 'auto'), str(fb))
    press('Z'); time.sleep(.5); check('phone: typing still works', js("return document.querySelector('#hmp-visual-stage .hmp-dxp').textContent.includes('Z')"))
    COVER = """const out=[];for(const root of document.querySelectorAll('.hmp-fmtbar,.hmp-chip,.hde-chip')){if(root.hidden||getComputedStyle(root).display==='none')continue;
      for(const c of (root.matches('button')?[root]:root.querySelectorAll('button,select,input'))){if(c.hidden||c.closest('[hidden]'))continue;const r=c.getBoundingClientRect();if(!r.width||!r.height)continue;
        const x=r.left+r.width/2,y=r.top+r.height/2,e=document.elementFromPoint(x,y);if(x<0||y<0||x>innerWidth||y>innerHeight||!(e===c||c.contains(e)))out.push((c.getAttribute('aria-label')||c.title||c.className||c.tagName)+'@'+Math.round(x)+','+Math.round(y)+' -> '+(e&&(e.className||e.tagName)))}}return out"""
    def covered(name):
        fi = js("return [...document.querySelectorAll('.hmp-chip input[type=file],#hmp-visual-stage input[type=file]')].filter(i=>{const r=i.getBoundingClientRect();return r.width>0&&r.height>0&&getComputedStyle(i).display!=='none'&&getComputedStyle(i).visibility!=='hidden'}).length")
        check('phone: no raw file box is visible (' + name + ')', fi == 0, str(fi))
        zt = js("const t=document.querySelector('.hde-toast'),c=document.querySelector('.hmp-chip');return t&&c?[+getComputedStyle(t).zIndex,+getComputedStyle(c).zIndex]:null")
        check('phone: a toast is drawn above the edit strip (' + name + ')', bool(zt) and zt[0] > zt[1], str(zt))
        bad = js(COVER); check('phone: every format-bar control and chip button is fully visible (' + name + ')', not bad, str(bad)); n = js("return document.querySelectorAll('.hmp-fmtbar button,.hmp-chip button,.hde-chip').length"); check('phone: controls were found (' + name + ')', n >= 9, str(n))
        ov = js("const a=document.querySelector('.hde-chip'),b=document.querySelector('.hmp-chip');if(!a||a.hidden||!b)return false;const x=a.getBoundingClientRect(),y=b.getBoundingClientRect();return !(x.right<=y.left||x.left>=y.right||x.bottom<=y.top||x.top>=y.bottom)"); check('phone: the Save as pill and the edit chip do not overlap (' + name + ')', not ov)
    covered('text near the top'); shot('09a-phone-text-clicked-390')
    ch = js("const c=document.querySelector('.hmp-chip');const r=c.getBoundingClientRect();return {h:r.height,w:r.width}")
    check('phone: the edit chip is compact (one row of icon buttons)', ch and ch['h'] < 60 and ch['w'] < 390, str(ch))
    js("hmpVisualSessionNow().docEdit.undo()"); time.sleep(.3)
    js("document.querySelector('#hmp-visual-stage .hmp-dxp p:last-of-type').scrollIntoView({block:'end'})"); time.sleep(.6)
    tb = js("const ps=[...document.querySelectorAll('#hmp-visual-stage .hmp-dxp p')];const p=ps[ps.length-1];const r=p.getBoundingClientRect();return {x:r.left+20,y:r.top+r.height/2}")
    click(tb['x'], tb['y']); time.sleep(.5); press('Y'); time.sleep(.8)
    covered('text near the bottom'); shot('09b-phone-text-bottom-390')
    js("hmpVisualSessionNow().docEdit.undo()"); time.sleep(.3)
    js("document.querySelector('#hmp-visual-stage .hmp-dxp [data-pic=\"2\"]').scrollIntoView({block:'center'})"); time.sleep(.8)
    A = doc_pic(2); click(A['l'] + 10, A['t'] + 10)
    check('phone: tap selects the picture', wait(lambda: sel() in ('img:2', 'img:3'), 30), str(sel()))
    time.sleep(.6); b = bar(); iw = js("return window.innerWidth")
    check('phone: toolbar fits the screen', bool(b) and b['l'] >= -0.5 and b['l'] + b['w'] <= iw + 0.5, str(b and (b['l'], b['w'], iw)))
    check('phone: toolbar buttons are big enough to tap (>= 31 px)', bool(b) and js("return [...document.querySelectorAll('.hmp-pic-bar button')].filter(x=>!x.hidden).every(x=>x.getBoundingClientRect().width>=31&&x.getBoundingClientRect().height>=31)"))
    shot('09-phone-selected-390')
    barclick('crop'); time.sleep(.6); check('phone: Crop button starts cropping', cropping()); shot('10-phone-crop-390')
    barclick('done'); time.sleep(.4); check('phone: Done ends cropping', not cropping())
    barclick('front'); time.sleep(.6); check('phone: toolbar button changes the order', bool(edits().get('zorder')))
    L = layer(sel()); bar2 = bar(); check('phone: toolbar stays clear of the handles', bool(bar2 and L) and (bar2['t'] + bar2['h'] <= L['t'] - 3 or bar2['t'] >= L['t'] + L['h'] + 3), str((bar2, L)))
    shot('11-phone-after-order-390')
    js("document.querySelector('#hmp-visual-stage .hmp-dxp [data-pic=\"3\"]').scrollIntoView({block:'end'})"); time.sleep(.8)
    B3 = doc_pic(3); click(B3['l'] + 20, B3['t'] + B3['h'] / 2); wait(lambda: sel() == 'img:3', 10); time.sleep(.6)
    pb = bar(); L = layer('img:3'); ih = js("return innerHeight")
    check('phone: picture near the bottom: toolbar is on screen and clear of the picture', bool(pb and L) and pb['t'] >= 0 and pb['t'] + pb['h'] <= ih and (pb['t'] + pb['h'] <= L['t'] + 2 or pb['t'] >= L['t'] + L['h'] - 2), str((pb, L, ih)))
    ovl = js("const b=document.querySelector('.hmp-pic-bar'),c=document.querySelector('.hmp-chip');if(!b||!c||getComputedStyle(c).display==='none')return false;const x=b.getBoundingClientRect(),y=c.getBoundingClientRect();return !(x.right<y.left||x.left>y.right||x.bottom<y.top||x.top>y.bottom)")
    check('phone: picture toolbar does not overlap the edit chip', not ovl)
    check('phone: picture toolbar buttons are all reachable', not js("const b=document.querySelector('.hmp-pic-bar');return [...b.querySelectorAll('button')].filter(x=>!x.hidden).filter(c=>{const r=c.getBoundingClientRect(),e=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);return !(e===c||c.contains(e))}).map(c=>c.dataset.cmd)"))
    shot('11b-phone-picture-bottom-390')

    # ---- 360 css px: the Save as pill stacks above the chip when the row does not fit ----
    launch(450, 844, dpp=round(450 / 360, 4))
    check('phone 360: css viewport is 360 px wide', abs(js("return window.innerWidth") - 360) <= 1, str(js("return window.innerWidth")))
    check('phone 360: document opens', open_file(DOC)); time.sleep(1.5)
    tx = js("const p=document.querySelector('#hmp-visual-stage .hmp-dxp p');const r=p.getBoundingClientRect();return {x:r.left+20,y:r.top+r.height/2}"); click(tx['x'], tx['y']); time.sleep(.8); press('Z'); time.sleep(.8)
    covered('360 px, text near the top'); shot('12-phone-360-text-390'.replace('390', '360'))
    js("document.querySelector('#hmp-visual-stage .hmp-dxp [data-pic=\"3\"]').scrollIntoView({block:'end'})"); time.sleep(.8)
    B3 = doc_pic(3); click(B3['l'] + 20, B3['t'] + B3['h'] / 2); wait(lambda: sel() == 'img:3', 10); time.sleep(.6)
    covered('360 px, picture selected'); shot('13-phone-360-picture-360')
    # ---- a 16:9 slide at 390 css px: format bar vs picture, crop, corner taps ----
    def make_deck(path):
        F.make_png(tmp / 's.png', 120, 80, (230, 120, 20)); F.make_pptx(path, [['Slide one title', 'second line']])
        zin = zipfile.ZipFile(path); files = {n: zin.read(n) for n in zin.namelist()}; zin.close()
        files['ppt/presentation.xml'] = files['ppt/presentation.xml'].replace(b'cx="9144000" cy="6858000"', b'cx="12192000" cy="6858000"')
        pic = ('<p:pic><p:nvPicPr><p:cNvPr id="40" name="Picture 40"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="rIdP1"/><a:stretch><a:fillRect/></a:stretch></p:blipFill>'
               '<p:spPr><a:xfrm><a:off x="7200000" y="3200000"/><a:ext cx="3600000" cy="2400000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>').encode()
        files['ppt/slides/slide1.xml'] = files['ppt/slides/slide1.xml'].replace(b'</p:spTree>', pic + b'</p:spTree>')
        files['ppt/slides/_rels/slide1.xml.rels'] = (XH + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdP1" Type="' + REL + '" Target="../media/s.png"/></Relationships>').encode()
        files['ppt/media/s.png'] = (tmp / 's.png').read_bytes()
        files['[Content_Types].xml'] = files['[Content_Types].xml'].replace(b'<Default Extension="xml"', b'<Default Extension="png" ContentType="image/png"/><Default Extension="xml"')
        F.zipw(path, files)
    DECK = tmp / 'deck.pptx'; make_deck(DECK)
    launch(450, 844, dpp=round(450 / 390, 4))
    d.find_element(By.ID, 'midi').send_keys(str(DECK))
    check('deck: opens and shows a slide', wait(lambda: js("return document.querySelectorAll('#hmp-visual-stage [data-hmp-page],#hmp-visual-stage .hmp-slide,#hmp-visual-stage svg').length>0"), 60, .5)); time.sleep(3)
    sc = js("const r=document.querySelector('#hmp-visual-stage [data-hmp-pptx-pages]').getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+30}"); click(sc['x'], sc['y'])   # the first press loads the picture tools
    ids = wait(lambda: js("const c=hmpVisualSessionNow().pics;return !!c&&c.existing.length>0"), 60)
    check('deck: the picture scanner found the slide picture', ids)
    pr = None
    if ids:
        k_ = js("return 'img:'+hmpVisualSessionNow().pics.existing[0].id"); js("const c=hmpVisualSessionNow().pics;c.select(arguments[0])", k_); time.sleep(.6)
        pr = layer(k_); js("hmpVisualSessionNow().pics.deselect()"); time.sleep(.4)
    check('deck: the picture box is on the slide', bool(pr) and pr['w'] > 10, str(pr))
    if pr:
        pr['l'], pr['t'] = pr['l'], pr['t']
        FBH = "const b=document.querySelector('.hmp-fmtbar');return !b||b.hidden||getComputedStyle(b).display==='none'"
        click(pr['l'] + 3, pr['t'] + 3); check('deck: a tap 3 px inside the picture corner selects it', wait(lambda: str(sel()).startswith('img:'), 40), str(sel()))
        time.sleep(.5); check('deck: format bar is hidden while the picture is selected', js(FBH))
        check('deck: and no text box or caret opens for the press the picture took', no_box())
        shot('14-deck-picture-selected-390')
        barclick('crop'); time.sleep(.6); check('deck: crop mode starts', cropping()); check('deck: format bar stays hidden while cropping', js(FBH)); shot('15-deck-crop-390')
        barclick('done'); time.sleep(.3)
        # the slide text is drawn on the canvas: its first line sits at the top left of the slide (see 14-deck-picture-selected-390.png)
        sr = js("const r=document.querySelector('#hmp-visual-stage [data-hmp-pptx-pages]').getBoundingClientRect();return {l:r.left,t:r.top}")
        click(sr['l'] + 50, sr['t'] + 60); time.sleep(1.2); press('Q'); time.sleep(.8)
        fb = js("const b=document.querySelector('.hmp-fmtbar');if(!b||b.hidden)return null;const r=b.getBoundingClientRect();return {t:r.top,b:r.bottom}")
        cr = js("const a=document.activeElement;if(!a||a===document.body)return null;const r=a.getBoundingClientRect();return {t:r.top,b:r.bottom,tag:a.tagName}")
        check('deck: text editing started and the format bar shows', bool(fb) and bool(cr), str((fb, cr)))
        check('deck: the edited text is not covered by the format bar', not (fb and cr and cr['t'] < fb['b'] and cr['b'] > fb['t']), str((fb, cr))); shot('16-deck-text-390')
    # ---- a slide whose picture really overlaps a text box (drawn in front of the title): the press selects the picture and opens no text box; a press on the same title outside the picture opens it ----
    DECK2 = tmp / 'deck2.pptx'; make_deck(DECK2)
    z2 = zipfile.ZipFile(DECK2); f2 = {n: z2.read(n) for n in z2.namelist()}; z2.close()
    f2['ppt/slides/slide1.xml'] = f2['ppt/slides/slide1.xml'].replace(b'<a:off x="7200000" y="3200000"/><a:ext cx="3600000" cy="2400000"/>', b'<a:off x="400000" y="350000"/><a:ext cx="2600000" cy="1000000"/>')   # over the left of the title box (x 500000..8500000, y 500000..1300000)
    F.zipw(DECK2, f2)
    launch(1280, 900); d.find_element(By.ID, 'midi').send_keys(str(DECK2))
    check('deck over text: opens and shows a slide', wait(lambda: js("return !!document.querySelector('#hmp-visual-stage [data-hmp-pptx-pages]')"), 60, .5)); time.sleep(3)
    sp = js("const r=document.querySelector('#hmp-visual-stage [data-hmp-pptx-pages]').getBoundingClientRect();return {l:r.left,t:r.top,w:r.width,h:r.height}")
    kx = sp['w'] / 12192000; px_ = lambda ex, ey: (sp['l'] + ex * kx, sp['t'] + ey * kx)
    click(*px_(1200000, 900000))   # on the title text, under the picture; the first press loads the picture tools
    check('deck over text: a press on the title where the picture covers it selects the picture', wait(lambda: str(sel()).startswith('img:'), 60), str(sel()))
    check('deck over text: and no text box or caret opens for that press', no_box())
    press(Keys.ESCAPE); click(sp['l'] + 5, sp['t'] + sp['h'] - 5); time.sleep(.6)
    click(*px_(5000000, 900000)); time.sleep(2.5)   # the same title, right of the picture
    check('deck over text: a press on the same title outside the picture opens the text box and selects no picture', sel() is None and not no_box(), str(sel()))
    # ---- a floating picture drawn in front of text: a press on a letter under it selects the picture ----
    OVER = tmp / 'over.docx'; make_doc(OVER, (150, 80)); launch(1280, 900)
    check('over text: document opens', open_file(OVER)); time.sleep(2)
    gp = js("""const a=document.querySelector('#hmp-visual-stage .hmp-dxp [data-pic="2"]');if(!a)return null;const R=a.getBoundingClientRect();const w=document.createTreeWalker(document.querySelector('#hmp-visual-stage .hmp-dxp'),NodeFilter.SHOW_TEXT);
      for(let n=w.nextNode();n;n=w.nextNode()){if(a.contains(n)||!n.textContent.trim())continue;for(let i=0;i<n.length;i++){const r=document.createRange();r.setStart(n,i);r.setEnd(n,i+1);const b=r.getBoundingClientRect();if(b.width>2&&b.left>R.left+8&&b.right<R.right-8&&b.top>R.top+8&&b.bottom<R.bottom-8&&n.textContent[i].trim())return {x:(b.left+b.right)/2,y:(b.top+b.bottom)/2}}}return null""")
    check('over text: a letter lies under the picture', bool(gp), str(gp))
    if gp:
        click(gp['x'], gp['y']); check('over text: a press on that letter selects the picture drawn in front of it', wait(lambda: sel() == 'img:2', 40), str(sel()))
        check('over text: and no text box or caret opens under the selected picture for that same click', no_box(), js("const a=document.activeElement;return a&&[a.tagName,a.className]"))
        # ---- the edit strip gets out of the way of a selected picture ----
        press(Keys.ARROW_RIGHT); time.sleep(.6)   # one edit, so the strip is shown
        cb = js("const c=document.querySelector('.hmp-chip');const r=c.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}")
        L = layer('img:2'); cx0, cy0 = center(L); drag(cx0, cy0, cb['x'], cb['y']); time.sleep(1.0)
        st_ = js("const c=document.querySelector('.hmp-chip');return [c.style.opacity,c.style.pointerEvents]")
        check('a picture dragged under the edit strip: the strip fades and lets presses through', st_ == ['0.3', 'none'], str(st_)); shot('04a-chip-faded-1280')
        L = layer('img:2'); cx0, cy0 = center(L); drag(cx0, cy0, 640, 300); time.sleep(1.0)
        st_ = js("const c=document.querySelector('.hmp-chip');return [c.style.opacity,c.style.pointerEvents]")
        check('and the strip is back when nothing is under it', st_ == ['', ''], str(st_))
    # ---- a picture that cannot be resized says why ----
    VDOC = tmp / 'vml.docx'
    zi = zipfile.ZipFile(DOC); vf = {n: zi.read(n) for n in zi.namelist()}; zi.close()
    vf['word/document.xml'] = vf['word/document.xml'].replace(b'<w:body>', b'<w:body><w:p><w:r><w:pict><v:shape xmlns:v="urn:schemas-microsoft-com:vml" style="width:90pt;height:60pt" type="#t"><v:imagedata r:id="rId5"/></v:shape></w:pict></w:r></w:p>', 1)
    F.zipw(VDOC, vf)
    launch(1280, 900); check('vml: document opens', open_file(VDOC) or wait(lambda: js("return !!document.querySelector('#hmp-visual-stage .hmp-dxp')"), 30)); time.sleep(2)
    vp = js("const e=[...document.querySelectorAll('#hmp-visual-stage .hmp-dxp [data-pic]')].find(x=>x.dataset.pk==='vml');if(!e)return null;const r=e.getBoundingClientRect();return {l:r.left,t:r.top,w:r.width,h:r.height}")
    if vp:
        click(vp['l'] + vp['w'] / 2, vp['t'] + vp['h'] / 2); wait(lambda: sel() is not None, 30); time.sleep(.5)
        lt = js("const e=document.querySelector('.hmp-pic[data-sel]');return e?[e.title,e.dataset.fixed||'',document.querySelector('.hmp-pic-status').textContent]:null")
        check('fixed picture: the layer title and the hint line give the reason', bool(lt) and lt[1] == '1' and len(lt[0]) > 10 and lt[2] == lt[0], str(lt))
    else: check('vml: the picture is found in the view', False)
finally:
    quit_()
    if not fails: shutil.rmtree(tmp, ignore_errors=True)
    else: print('kept', tmp)
print(f'{"FAILED" if fails else "ALL PASSED"}: {len(fails)} failed')
sys.exit(1 if fails else 0)
