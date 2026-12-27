#!/usr/bin/env python3.12
"""End to end picture editing on slides in headless Firefox (docs/picture-editing.md): a 2-slide deck as PPTX and as binary PPT (made by LibreOffice):
click selects, resize by corner and edge, crop (double-click, Done), drag, arrow nudges, z buttons and keys, copy / cut / paste (also onto another slide),
delete, undo / redo, a turned picture (move only, the reason as title), a text edit plus picture edits in one save, Save As, the saved file read again in
HMP, LibreOffice pixel probes; phone width 390 css px. With BIG=<path of a big .ppt> also: click a picture on a middle slide, move, save, time and RSS.
Run: taskset -c 0-15 nice -n 10 python3.12 test-pic-edit-slides-ui.py [shots_dir]      (BIG=/path/big70.ppt BIGSLIDE=35 for the big deck)"""
import base64, functools, http.server, json, os, pathlib, re, shutil, subprocess, sys, tempfile, threading, time, zipfile
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent / 'tests'))
import doc_picture_fixtures as F
from selenium import webdriver
import os as _os, sys as _sys; _sys.path.append(_os.path.join(_os.path.dirname(_os.path.abspath(__file__)), 'tests')); import page_modules  # in-page import() gets the page's own copy of each module (same ?v tag)
from selenium.webdriver.common.by import By
from selenium.webdriver.common.keys import Keys
from selenium.webdriver.common.action_chains import ActionChains
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service
import signal as _signal; _signal.signal(_signal.SIGTERM, lambda *a: sys.exit(143))   # `timeout` or a kill ends the run through the finally block, so the browser is always closed

root = pathlib.Path(__file__).resolve().parent
shots = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else tempfile.mkdtemp(prefix='hmp-shots-')); shots.mkdir(parents=True, exist_ok=True)
tmp = pathlib.Path(tempfile.mkdtemp(prefix='hmp-slui-'))
fails = []
def check(name, ok, info=''):
    print(('PASS ' if ok else 'FAIL ') + name, info, flush=True)
    if not ok: fails.append(name)

NS = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"'
XH = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'; RT = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
def pic(i, rid, x, y, cx, cy, rot=0):
    r = f' rot="{rot}"' if rot else ''
    return f'<p:pic><p:nvPicPr><p:cNvPr id="{i}" name="P{i}"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="{rid}"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr><a:xfrm{r}><a:off x="{x}" y="{y}"/><a:ext cx="{cx}" cy="{cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>'
def text(i, t, x=500000, y=100000):
    return f'<p:sp><p:nvSpPr><p:cNvPr id="{i}" name="T{i}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="{x}" y="{y}"/><a:ext cx="4000000" cy="400000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr><p:txBody><a:bodyPr/><a:p><a:r><a:rPr lang="en-US" sz="2400"/><a:t>{t}</a:t></a:r></a:p></p:txBody></p:sp>'
rels = lambda l: XH + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + ''.join(f'<Relationship Id="{i}" Type="{RT}/{t}" Target="{g}"/>' for i, t, g in l) + '</Relationships>'
# slide 1: A red (4), B green (5, on top of A, overlapping), D blue turned 90 deg (9), title; slide 2: Y yellow (4), title.  Sizes in pt: 720 x 540.
E = 12700
A_BOX, B_BOX, D_BOX, Y_BOX = (500000 / E, 900000 / E, 3000000 / E, 2000000 / E), (1500000 / E, 1400000 / E, 3000000 / E, 2000000 / E), (6500000 / E, 900000 / E, 1500000 / E, 1000000 / E), (5000000 / E, 3500000 / E, 2000000 / E, 1500000 / E)
def make_deck(path):
    for n, c in {'red': (255, 0, 0), 'green': (0, 200, 0), 'blue': (0, 0, 255), 'yellow': (255, 255, 0)}.items(): F.make_png(tmp / f'{n}.png', 160, 120, c)
    s1 = pic(4, 'rId2', 500000, 900000, 3000000, 2000000) + pic(5, 'rId3', 1500000, 1400000, 3000000, 2000000) + pic(9, 'rId4', 6500000, 900000, 1500000, 1000000, rot=5400000) + text(2, 'Slide one')
    s2 = text(3, 'Covered text goes here', x=4600000, y=3700000) + pic(4, 'rId2', 5000000, 3500000, 2000000, 1500000) + text(2, 'Slide two')
    sl = lambda b: XH + f'<p:sld {NS}><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>{b}</p:spTree></p:cSld></p:sld>'
    with zipfile.ZipFile(path, 'w', zipfile.ZIP_DEFLATED) as z:
        z.writestr('[Content_Types].xml', XH + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/><Override PartName="/ppt/slides/slide1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/><Override PartName="/ppt/slides/slide2.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/></Types>')
        z.writestr('_rels/.rels', rels([('rId1', 'officeDocument', 'ppt/presentation.xml')]))
        z.writestr('ppt/presentation.xml', XH + f'<p:presentation {NS}><p:sldIdLst><p:sldId id="256" r:id="rId1"/><p:sldId id="257" r:id="rId2"/></p:sldIdLst><p:sldSz cx="9144000" cy="6858000"/></p:presentation>')
        z.writestr('ppt/_rels/presentation.xml.rels', rels([('rId1', 'slide', 'slides/slide1.xml'), ('rId2', 'slide', 'slides/slide2.xml')]))
        z.writestr('ppt/slides/slide1.xml', sl(s1)); z.writestr('ppt/slides/slide2.xml', sl(s2))
        z.writestr('ppt/slides/_rels/slide1.xml.rels', rels([('rId2', 'image', '../media/red.png'), ('rId3', 'image', '../media/green.png'), ('rId4', 'image', '../media/blue.png')]))
        z.writestr('ppt/slides/_rels/slide2.xml.rels', rels([('rId2', 'image', '../media/yellow.png')]))
        for n in ('red', 'green', 'blue', 'yellow'): z.write(tmp / f'{n}.png', f'ppt/media/{n}.png')
DECK = tmp / 'deck.pptx'; make_deck(DECK)
PPT = None
if shutil.which('soffice'):
    subprocess.run(['taskset', '-c', '0-15', 'nice', '-n', '10', 'soffice', '--headless', f'-env:UserInstallation=file://{tmp}/lo-profile0', '--convert-to', 'ppt', '--outdir', str(tmp), str(DECK)], capture_output=True, timeout=240)
    PPT = tmp / 'deck.ppt' if (tmp / 'deck.ppt').exists() else None

def make_ph_deck(path):
    """one slide: a title PLACEHOLDER with no position of its own (the layout gives it), a picture drawn over it"""
    F.make_png(tmp / 'red.png', 160, 120, (255, 0, 0))
    tree = lambda inner: f'<p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>{inner}</p:spTree></p:cSld>'
    ph = '<p:sp><p:nvSpPr><p:cNvPr id="2" name="Title"/><p:cNvSpPr/><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="500000" y="100000"/><a:ext cx="4000000" cy="500000"/></a:xfrm></p:spPr></p:sp>'
    title = '<p:sp><p:nvSpPr><p:cNvPr id="2" name="Title 1"/><p:cNvSpPr/><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:p><a:r><a:rPr lang="en-US" sz="2400"/><a:t>Placeholder title</a:t></a:r></a:p></p:txBody></p:sp>'
    sld = XH + f'<p:sld {NS}>' + tree(title + pic(3, 'rId2', 1400000, 150000, 1000000, 800000)) + '</p:sld>'
    with zipfile.ZipFile(path, 'w', zipfile.ZIP_DEFLATED) as z:
        z.writestr('[Content_Types].xml', XH + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/><Override PartName="/ppt/slides/slide1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/><Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/><Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/></Types>')
        z.writestr('_rels/.rels', rels([('rId1', 'officeDocument', 'ppt/presentation.xml')]))
        z.writestr('ppt/presentation.xml', XH + f'<p:presentation {NS}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId2"/></p:sldMasterIdLst><p:sldIdLst><p:sldId id="256" r:id="rId1"/></p:sldIdLst><p:sldSz cx="9144000" cy="6858000"/></p:presentation>')
        z.writestr('ppt/_rels/presentation.xml.rels', rels([('rId1', 'slide', 'slides/slide1.xml'), ('rId2', 'slideMaster', 'slideMasters/slideMaster1.xml')]))
        z.writestr('ppt/slideMasters/slideMaster1.xml', XH + f'<p:sldMaster {NS}>' + tree('') + '<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst></p:sldMaster>')
        z.writestr('ppt/slideMasters/_rels/slideMaster1.xml.rels', rels([('rId1', 'slideLayout', '../slideLayouts/slideLayout1.xml')]))
        z.writestr('ppt/slideLayouts/slideLayout1.xml', XH + f'<p:sldLayout {NS} type="title">' + tree(ph) + '</p:sldLayout>')
        z.writestr('ppt/slideLayouts/_rels/slideLayout1.xml.rels', rels([('rId1', 'slideMaster', '../slideMasters/slideMaster1.xml')]))
        z.writestr('ppt/slides/slide1.xml', sld)
        z.writestr('ppt/slides/_rels/slide1.xml.rels', rels([('rId1', 'slideLayout', '../slideLayouts/slideLayout1.xml'), ('rId2', 'image', '../media/red.png')]))
        z.write(tmp / 'red.png', 'ppt/media/red.png')
PHDECK = tmp / 'ph.pptx'; make_ph_deck(PHDECK)
PHPPT = None
if shutil.which('soffice'):
    subprocess.run(['taskset', '-c', '0-15', 'nice', '-n', '10', 'soffice', '--headless', f'-env:UserInstallation=file://{tmp}/lo-profile0', '--convert-to', 'ppt', '--outdir', str(tmp), str(PHDECK)], capture_output=True, timeout=240)
    PHPPT = tmp / 'ph.ppt' if (tmp / 'ph.ppt').exists() else None

class H(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a, **k): pass
    def handle(self):
        try: super().handle()
        except (BrokenPipeError, ConnectionResetError): pass
srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(H, directory=str(root))); threading.Thread(target=srv.serve_forever, daemon=True).start()
url = f'http://127.0.0.1:{srv.server_address[1]}/index_dev.html'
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
    d = page_modules.install(webdriver.Firefox(options=o, service=Service(GECKO))); d.set_window_size(w, h); d.set_script_timeout(240); d.get(url); time.sleep(3)
    if dpp:   # headless Firefox is never narrower than 450 css px: browser zoom makes the css viewport 390 px wide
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
def open_file(p, t=90):
    d.find_element(By.ID, 'midi').send_keys(str(p))
    ok = wait(lambda: js("return !!document.querySelector('#hmp-visual-stage [data-hmp-page] canvas')"), t, .5)
    time.sleep(1.5); js("document.querySelectorAll('.hmp-fmtbar').forEach(e=>e.style.setProperty('display','none','important'))")   # the text-format bar fills the stage (not part of this feature)
    return ok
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
def sel(): return js("const c=hmpVisualSessionNow().pics;return c?c.selected:null")
def cropping(): return js("const c=hmpVisualSessionNow().pics;return !!(c&&c.cropping)")
def edits(): return js("""const de=hmpVisualSessionNow().docEdit;const o={};for(const [k,v] of de.store.edits){if(/^(pic|img):|^zorder$/.test(k)){o[k]=k.startsWith('pic:')?{w:v.width,h:v.height,at:v.at,crop:v.crop||null}:k==='zorder'?v:{w:v.width,h:v.height,at:v.at,crop:v.crop||null,deleted:!!v.deleted,ref:v.ref}}}return o""")
def layer(key): return js("const e=document.querySelector('.hmp-pic[data-key=\"'+arguments[0]+'\"]');if(!e)return null;const r=e.getBoundingClientRect();return {l:r.left,t:r.top,w:r.width,h:r.height,z:+e.style.zIndex,fixed:e.dataset.fixed||null,title:e.title||e.getAttribute('aria-label')||''}", key)
def handle(key, h): return js("const e=document.querySelector('.hmp-pic[data-key=\"'+arguments[0]+'\"] i[data-h=\"'+arguments[1]+'\"]');if(!e)return null;const r=e.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2,title:e.title||''}", key, h)
def bar(): return js("const b=document.querySelector('.hmp-pic-bar');if(!b||b.hidden)return null;const r=b.getBoundingClientRect();return {l:r.left,t:r.top,w:r.width,h:r.height,btn:[...b.querySelectorAll('button')].filter(x=>!x.hidden).map(x=>({c:x.dataset.cmd,off:x.disabled||x.getAttribute('aria-disabled')==='true'||x.classList.contains('off'),t:x.title}))}")
def barclick(cmd): js("document.querySelector('.hmp-pic-bar button[data-cmd=\"'+arguments[0]+'\"]').click()", cmd)
def shot(name): p = shots / (name + '.png'); d.save_screenshot(str(p)); print('SHOT', p, flush=True); return p
def center(r): return r['l'] + r['w'] / 2, r['t'] + r['h'] / 2
def pg(n): return js("const e=document.querySelector('#hmp-visual-stage [data-hmp-page=\"'+arguments[0]+'\"]');const r=e.getBoundingClientRect();return {l:r.left,t:r.top,w:r.width,k:r.width/720}", n)
def at_pt(n, x, y, scroll=True):   # client point of slide n at (x, y) pt, slide scrolled into view first
    if scroll: js("document.querySelector('#hmp-visual-stage [data-hmp-page=\"'+arguments[0]+'\"]').scrollIntoView({block:'center'})", n); time.sleep(.6)
    p = pg(n); return p['l'] + x * p['k'], p['t'] + y * p['k']
def select_at(n, x, y):
    cx, cy = at_pt(n, x, y); click(cx, cy)
    return wait(lambda: sel() is not None, 25) and sel()
EXPORT = """const cb=arguments[arguments.length-1];const de=hmpVisualSessionNow().docEdit;const parts=[];let size=0;const keep=arguments[0];
  de.exportTo({format:'same',onChunk:async c=>{const u=typeof c==='string'?new TextEncoder().encode(c):new Uint8Array(await (c instanceof Blob?c.arrayBuffer():c));size+=u.length;if(keep)parts.push(u)},signal:undefined,onProgress(){}}).then(()=>{let b64=null;if(keep){const o=new Uint8Array(size);let k=0;for(const p of parts){o.set(p,k);k+=p.length}let s='';for(let i=0;i<o.length;i+=8192)s+=String.fromCharCode.apply(null,o.subarray(i,i+8192));b64=btoa(s)}cb({ok:true,size,b64})},e=>cb({ok:false,msg:String(e&&e.message||e)}))"""
def export(keep=True): return d.execute_async_script(EXPORT, keep)
SCAN = """const cb=arguments[arguments.length-1];(async()=>{const c=hmpVisualSessionNow();const reg=await import('/visual-viewers/pic-scan/index.mjs?v=0');
  const pages=[...document.querySelectorAll('#hmp-visual-stage [data-hmp-page]')].map(el=>{const r=el.getBoundingClientRect();return{index:+el.dataset.hmpPage-1,el,rect:{left:r.left,top:r.top,width:r.width,height:r.height},ptW:+el.dataset.hmpPxW*.75,ptH:+el.dataset.hmpPxH*.75}}).filter(p=>p.rect.width);
  const l=await reg.scanPictures({container:c.container,ext:arguments[0],file:c.file||c.docEdit.file,api:c.docEdit,pages});cb(l.map(p=>({id:p.id,page:p.page,x:p.x,y:p.y,w:p.width,h:p.height,z:p.z,rot:p.rotation||0,crop:p.crop,overText:!!p.overText})))})().catch(e=>cb({error:String(e)}))"""
def scan(ext): return d.execute_async_script(SCAN, ext)
def near(a, b, t=2.5): return a is not None and abs(a - b) <= t

def run_deck(kind, path):
    """kind 'pptx' or 'ppt'"""
    T = kind + ': '
    launch(1280, 900)
    check(T + 'deck opens as slides', open_file(path))
    pgs = js("return document.querySelectorAll('#hmp-visual-stage [data-hmp-page]').length"); check(T + 'two slides', pgs == 2, str(pgs))
    shot(f'{kind}-01-slides-1280')
    # ---- select ----
    ka = select_at(1, A_BOX[0] + 8, A_BOX[1] + 8)
    check(T + 'a click on a picture selects it', bool(ka) and 'img:' in ka, str(ka))
    L = layer(ka); p = pg(1)
    check(T + 'outline is where the picture is', bool(L) and near((L['l'] - p['l']) / p['k'], A_BOX[0]) and near((L['t'] - p['t']) / p['k'], A_BOX[1]) and near(L['w'] / p['k'], A_BOX[2]), str(L))
    b = bar(); check(T + 'toolbar shows Crop, order, Copy, Cut, Delete', bool(b) and [x['c'] for x in b['btn']][:8] == ['crop', 'front', 'forward', 'backward', 'back', 'copy', 'cut', 'del'], str(b and [(x['c'], x['off']) for x in b['btn']]))
    check(T + 'Copy and Cut are on for a picture the file holds', bool(b) and not any(x['off'] for x in b['btn'] if x['c'] in ('copy', 'cut', 'del')), str(b and [(x['c'], x['off']) for x in b['btn']]))
    shot(f'{kind}-02-selected-1280')
    kb = select_at(1, B_BOX[0] + 150, B_BOX[1] + 100)   # the middle of B (on top of A)
    check(T + 'overlapping pictures: the one on top is selected', bool(kb) and kb != ka, str(kb))
    t = at_pt(1, 40, 20, False); click(*t); time.sleep(.7)
    check(T + 'a click on empty slide deselects', sel() is None, str(sel()))
    # ---- over text (contract item 18): a picture in front of text is selected by a click; text beside it opens the text box ----
    OT = at_pt(2, Y_BOX[0] + 60, 307); click(*OT); ko = wait(lambda: sel() is not None, 25) and sel()
    check(T + 'overText: a click on the picture lying over text selects the picture', bool(ko) and ko.startswith('img:'), str(ko))
    click(*at_pt(2, 600, 307, False)); time.sleep(1.2)
    check(T + 'overText: a click on the text not covered by the picture does not select it', sel() is None, str(sel()))
    check(T + 'overText: ... and opens the text box', wait(lambda: js("const a=document.activeElement;return !!(a&&a.closest&&a.closest('.hmp-rb,.hmp-ov'))"), 8))
    shot(f'{kind}-00-over-text-1280'); press(Keys.ESCAPE); js('document.activeElement && document.activeElement.blur()'); time.sleep(.4)
    # ---- arrows ----
    click(*at_pt(1, A_BOX[0] + 8, A_BOX[1] + 8)); wait(lambda: sel() == ka)
    press(Keys.ARROW_RIGHT); press(Keys.ARROW_RIGHT); press(Keys.ARROW_DOWN, mods=(SHIFT,)); time.sleep(.6)
    e = edits().get(ka)
    check(T + 'arrows nudge 1 pt, Shift+arrow 10 pt', bool(e) and e.get('at') and near(e['at']['x'], A_BOX[0] + 2, 1.5) and near(e['at']['y'], A_BOX[1] + 10, 1.5) and e['at'].get('page') == 0, str(e and e.get('at')))
    js("hmpVisualSessionNow().docEdit.undo()"); time.sleep(.5); check(T + 'Undo takes the nudges back', ka not in edits(), str(list(edits())))
    js("hmpVisualSessionNow().docEdit.redo()"); time.sleep(.5); check(T + 'Redo brings them back', ka in edits())
    js("hmpVisualSessionNow().docEdit.undo()"); time.sleep(.5)
    # ---- resize ----
    click(*at_pt(1, A_BOX[0] + 8, A_BOX[1] + 8, False)); wait(lambda: sel() == ka)
    h = handle(ka, 'se'); drag(h['x'], h['y'], h['x'] + 50, h['y'] + 4); time.sleep(.7); e = edits().get(ka)
    check(T + 'corner drag resizes and keeps the shape', bool(e) and abs(e['w'] / e['h'] - A_BOX[2] / A_BOX[3]) < 0.02 and e['w'] > A_BOX[2] + 25, str(e and (e['w'], e['h'])))
    check(T + 'resize at the south-east corner leaves the top-left (no "at")', bool(e) and not e.get('at'), str(e and e.get('at')))
    h = handle(ka, 'e'); drag(h['x'], h['y'], h['x'] - 30, h['y']); time.sleep(.7); e2 = edits().get(ka)
    check(T + 'edge handle changes one side only', e2 and abs(e2['h'] - e['h']) < 0.3 and e2['w'] < e['w'] - 15, str(e2 and (e2['w'], e2['h'])))
    # ---- crop ----
    click(*center(layer(ka)), double=True); check(T + 'double-click starts crop mode', wait(cropping, 8))
    shot(f'{kind}-03-crop-1280')
    h = handle(ka, 'w'); drag(h['x'], h['y'], h['x'] + 25, h['y']); time.sleep(.6); e3 = edits().get(ka)
    check(T + 'crop: the west handle cuts the left side', e3 and e3['crop'] and e3['crop']['l'] > 0.05 and e3['crop']['r'] == 0, str(e3 and e3['crop']))
    check(T + 'crop: the seen width shrinks, the height stays', e3 and e3['w'] < e2['w'] - 5 and abs(e3['h'] - e2['h']) < 0.3, str(e3 and (e3['w'], e3['h'])))
    barclick('done'); check(T + 'Done ends crop mode', wait(lambda: not cropping(), 5))
    # ---- move ----
    L = layer(ka); cx0, cy0 = center(L); drag(cx0, cy0, cx0 - 30, cy0 + 40); time.sleep(.8)
    e4 = edits().get(ka); L2 = layer(ka)
    check(T + 'drag moves the picture', e4 and e4.get('at') and near(L2['l'], L['l'] - 30, 3) and near(L2['t'], L['t'] + 40, 3), f'{L} -> {L2}')
    check(T + 'moved picture: at is a place on the same slide', e4 and e4['at'].get('page') == 0, str(e4 and e4['at']))
    # ---- z order: A is under B ----
    press(']', mods=(CTRL, SHIFT)); time.sleep(.8); z = edits().get('zorder')
    check(T + 'Ctrl+Shift+] brings the picture to the front', z and z[-1]['to'] == 'front' and z[-1]['page'] == 0, str(z))
    la, lb = layer(ka), layer(kb); check(T + 'screen shows the true order (A above B)', la and lb and la['z'] > lb['z'], f'{la and la["z"]} {lb and lb["z"]}')
    shot(f'{kind}-04-front-1280')
    press('[', mods=(CTRL, SHIFT)); time.sleep(.6); z = edits().get('zorder'); check(T + 'Ctrl+Shift+[ sends it to the back', z and z[-1]['to'] == 'back' and layer(ka)['z'] < layer(kb)['z'], str(z))
    barclick('front'); time.sleep(.6); z = edits().get('zorder'); check(T + 'toolbar: To front', z and z[-1]['to'] == 'front', str(z))
    # ---- copy, paste onto slide 2, cut ----
    press('c', mods=(CTRL,)); time.sleep(.5)
    click(*at_pt(2, 40, 480)); js('document.activeElement && document.activeElement.blur()'); time.sleep(.7)   # an empty place on slide 2: deselects, slide 2 in view
    press('v', mods=(CTRL,)); ok_p = wait(lambda: any(k_.startswith('pic:') for k_ in edits()), 10); ed = edits()
    pk = next((k_ for k_ in ed if k_.startswith('pic:')), None); P = ed.get(pk)
    check(T + 'Ctrl+C, then Ctrl+V on slide 2 pastes a new picture of the same size with the crop', ok_p and near(P['w'], e4['w'], .6) and near(P['h'], e4['h'], .6) and P['crop'] and abs(P['crop']['l'] - e3['crop']['l']) < 1e-3, str(P))
    if not ok_p: print('DEBUG paste', sel(), list(ed), js("const a=document.activeElement;return a.tagName+'.'+a.className+' '+(hmpVisualSessionNow().docEdit.pictureEditCount())"), js("return [...document.querySelectorAll('[class*=toast],.hmp-pic-status')].map(e=>e.textContent).slice(-3)"))
    check(T + 'the pasted picture is on slide 2', P and P['at'].get('page') == 1, str(P and P['at']))
    check(T + 'the pasted picture is selected', sel() == pk, str(sel()))
    shot(f'{kind}-05-pasted-slide2-1280')
    press('x', mods=(CTRL,)); time.sleep(.7); check(T + 'Ctrl+X removes the pasted picture', pk not in edits(), str(list(edits())))
    # ---- delete the yellow picture on slide 2 (the pasted copy is out for now) ----
    ky = select_at(2, Y_BOX[0] + 10, Y_BOX[1] + 10); check(T + 'a picture on slide 2 can be selected', bool(ky) and ky != ka, str(ky))
    press(Keys.DELETE); time.sleep(.7); check(T + 'Delete removes it', edits().get(ky, {}).get('deleted') is True, str(edits().get(ky)))
    js("hmpVisualSessionNow().docEdit.undo()"); time.sleep(.5); check(T + 'Undo brings the deleted picture back', not edits().get(ky, {}).get('deleted'), str(edits().get(ky)))
    js("hmpVisualSessionNow().docEdit.redo()"); time.sleep(.5); check(T + 'Redo deletes it again', edits().get(ky, {}).get('deleted') is True)
    press('v', mods=(CTRL,)); check(T + 'Ctrl+V puts it back', wait(lambda: any(k_.startswith('pic:') for k_ in edits()), 10))
    # ---- the turned picture ----
    kd = select_at(1, D_BOX[0] + D_BOX[2] / 2, D_BOX[1] + D_BOX[3] / 2)
    check(T + 'the turned picture can be selected', bool(kd), str(kd))
    b = bar(); zb = {x['c']: x for x in b['btn']} if b else {}
    check(T + 'turned picture: Crop is off and says why', bool(zb) and zb['crop']['off'] and 'turned' in zb['crop']['t'], str(zb.get('crop')))
    Ld = layer(kd); hs = handle(kd, 'se')
    check(T + 'turned picture: no resize (handles are off)', bool(Ld) and Ld['fixed'] == '1' and (hs is None or hs['x'] == 0), f'{Ld} {hs}')
    if 'turned' not in (Ld['title'] or ''): print('NOTE the reason for "no resize" is only in the Crop button title, not on the picture (core: doc-picture.mjs sets data-fixed but no title)')
    dmov = None
    L0 = layer(kd); drag(*center(L0), center(L0)[0] - 50, center(L0)[1] + 30); time.sleep(.8); ed = edits().get(kd); L1 = layer(kd)
    dmov = ed
    check(T + 'turned picture: drag still moves it', ed and ed.get('at') and near(L1['l'], L0['l'] - 50, 3) and near(L1['t'], L0['t'] + 30, 3), str(ed and ed.get('at')))
    # ---- a text edit in the same save ----
    js("document.querySelector('#hmp-visual-stage [data-hmp-page=\"1\"]').scrollIntoView({block:'center'})"); time.sleep(.8)
    tx = js("const e=[...document.querySelectorAll('#hmp-visual-stage span')].find(s=>/^Slide ?one/.test(s.textContent.trim()));if(!e)return null;const b=e.getBoundingClientRect();return [b.left+b.width/2,b.top+b.height/2]")
    typed = False
    if tx:
        click(*tx); time.sleep(1.5)
        if wait(lambda: js("const a=document.activeElement;return !!(a&&a.closest&&a.closest('.hmp-rb,.hmp-ov'))"), 8):
            press(Keys.END); act().send_keys(' TYPEDHERE').perform(); time.sleep(1); typed = True
    check(T + 'text on the slide can be typed into (same session as the picture edits)', typed)
    shot(f'{kind}-06-before-save-1280')
    n = js("return hmpVisualSessionNow().docEdit.pictureEditCount()"); check(T + 'the picture edits are counted', n >= 4, str(n))
    res = export(); check(T + 'Save As works with picture and text edits', bool(res.get('ok')) and res.get('size', 0) > 1000, str(res)[:200])
    if not res.get('ok'): return
    out = tmp / f'edited-{kind}.pptx'; out.write_bytes(base64.b64decode(res['b64']))
    z = zipfile.ZipFile(out); s1 = z.read('ppt/slides/slide1.xml').decode(); s2 = z.read('ppt/slides/slide2.xml').decode()
    check(T + 'saved: the typed text is in slide 1', 'TYPEDHERE' in s1)
    check(T + 'saved: slide 1 keeps three pictures, one has a crop', len(re.findall(r'<p:pic[ >]', s1)) == 3 and 'a:srcRect' in s1, str(len(re.findall(r'<p:pic[ >]', s1))))
    check(T + 'saved: the turned picture is still turned', re.search(r'<a:xfrm[^>]*rot="5400000"', s1) is not None)
    check(T + 'saved: slide 2 has the pasted copy and no yellow original', len(re.findall(r'<p:pic[ >]', s2)) == 1 and 'a:srcRect' in s2, str(len(re.findall(r'<p:pic[ >]', s2))))
    # ---- reopened in HMP: same result ----
    launch(1280, 900); check(T + 'saved file opens in HMP', open_file(out)); time.sleep(1)
    r = scan('pptx'); ok = isinstance(r, list)
    check(T + 'reopened: scan ran', ok, str(r)[:200])
    if ok:
        s1p = [p for p in r if p['page'] == 0]; s2p = [p for p in r if p['page'] == 1]
        check(T + 'reopened: three pictures on slide 1 and one on slide 2', len(s1p) == 3 and len(s2p) == 1, f'{len(s1p)} {len(s2p)}')
        # A (resized, cropped, moved): the one with a crop on slide 1
        Ar = next((p for p in s1p if p['crop'] and p['crop']['l'] > 0.05), None)
        check(T + 'reopened: A has the size, the crop and the place of the edit', bool(Ar) and near(Ar['w'], e4['w'], 1.5) and near(Ar['h'], e4['h'], 1.5) and near(Ar['x'], e4['at']['x'], 1.5) and near(Ar['y'], e4['at']['y'], 1.5), f"{Ar} vs {e4}")
        Dr = next((p for p in s1p if p['rot']), None)
        check(T + 'reopened: the turned picture keeps its turn and its size, and sits where it was moved', bool(Dr) and near(Dr['rot'], 90, .5) and near(Dr['w'], D_BOX[2], 1.5) and near(Dr['h'], D_BOX[3], 1.5) and near(Dr['x'], dmov['at']['x'], 1.5) and near(Dr['y'], dmov['at']['y'], 1.5), f'{Dr} vs {dmov and dmov["at"]}')
        zs = sorted(s1p, key=lambda p: p['z']); check(T + 'reopened: A is last (in front) of slide 1', bool(Ar) and zs[-1] is not None and zs[-1]['id'] == Ar['id'], str([p['id'] for p in zs]))
    shot(f'{kind}-07-reopened-1280')
    # ---- LibreOffice draws the saved file the same ----
    lo = tmp / ('lo-' + kind); lo.mkdir()
    subprocess.run(['taskset', '-c', '0-15', 'nice', '-n', '10', 'soffice', '--headless', f'-env:UserInstallation=file://{tmp}/lo-profile', '--convert-to', 'pdf', '--outdir', str(lo), str(out)], capture_output=True, timeout=240)
    pdf = lo / out.with_suffix('.pdf').name
    if not pdf.exists(): check(T + 'LibreOffice converts the saved file', False); return
    subprocess.run(['pdftoppm', '-r', '72', '-png', str(pdf), str(lo / 'pg')], capture_output=True)
    pngs = sorted(lo.glob('pg*.png')); check(T + 'LibreOffice drew two slides', len(pngs) == 2, str(pngs))
    from PIL import Image
    im1 = Image.open(pngs[0]).convert('RGB'); s = im1.width / 720
    px = lambda im, x, y: im.getpixel((min(im.width - 1, max(0, int(x * s))), min(im.height - 1, max(0, int(y * s)))))
    red = lambda c: c[0] > 180 and c[1] < 90 and c[2] < 90; blue = lambda c: c[2] > 170 and c[0] < 90 and c[1] < 90; yel = lambda c: c[0] > 200 and c[1] > 200 and c[2] < 90; white = lambda c: min(c) > 235
    if ok and Ar and Dr:
        check(T + 'LibreOffice: A (red, in front) is where it was moved', red(px(im1, Ar['x'] + Ar['w'] * .5, Ar['y'] + Ar['h'] * .5)), str(px(im1, Ar['x'] + Ar['w'] * .5, Ar['y'] + Ar['h'] * .5)))
        dcx, dcy = Dr['x'] + Dr['w'] / 2, Dr['y'] + Dr['h'] / 2
        check(T + 'LibreOffice: the turned blue picture is at its new place (turned about its middle)', blue(px(im1, dcx, dcy)) and blue(px(im1, dcx, dcy - Dr['w'] / 2 + 6)), f'{px(im1, dcx, dcy)} {px(im1, dcx, dcy - Dr["w"] / 2 + 6)}')
        check(T + "LibreOffice: the turned picture's old place is empty", white(px(im1, D_BOX[0] + D_BOX[2] / 2 + 34, D_BOX[1] + D_BOX[3] / 2)), str(px(im1, D_BOX[0] + D_BOX[2] / 2 + 34, D_BOX[1] + D_BOX[3] / 2)))
    im2 = Image.open(pngs[1]).convert('RGB')
    check(T + 'LibreOffice: the deleted yellow picture is gone from slide 2', not yel(px(im2, Y_BOX[0] + Y_BOX[2] / 2, Y_BOX[1] + Y_BOX[3] / 2)))
    shutil.copy(pngs[0], shots / f'{kind}-08-libreoffice-slide1.png'); print('SHOT', shots / f'{kind}-08-libreoffice-slide1.png', flush=True)

HIDE = "document.querySelectorAll('.hmp-fmtbar').forEach(e=>e.style.setProperty('display','none','important'))"
def run_ph(kind, path):
    """a picture over a layout-positioned title placeholder: the click selects the picture; the title text beside it opens the text box"""
    T = kind + ' placeholder: '
    launch(1280, 900); check(T + 'deck opens as slides', open_file(path)); time.sleep(1)
    r = scan('pptx' if kind == 'pptx' else 'ppt'); pic0 = r[0] if isinstance(r, list) and r else None
    check(T + 'the scanner finds the picture and marks it overText (the title box comes from the layout)', bool(pic0) and pic0['overText'] is True, str(r)[:200])
    click(*at_pt(1, 150, 40)); ko = wait(lambda: sel() is not None, 25) and sel()
    check(T + 'a click on the picture over the title text selects the picture', bool(ko) and ko.startswith('img:'), str(ko))
    click(*at_pt(1, 60, 27, False)); time.sleep(1.2)
    check(T + 'a click on the title text outside the picture does not select it', sel() is None, str(sel()))
    check(T + '... and opens the text box', wait(lambda: js("const a=document.activeElement;return !!(a&&a.closest&&a.closest('.hmp-rb,.hmp-ov'))"), 8))
    shot(f'{kind}-ph-over-title-1280')

def run_phone(path, tag):
    launch(450, 844, dpp=round(450 / 390, 4))
    check(f'phone {tag}: css viewport is 390 px wide', abs(js("return window.innerWidth") - 390) <= 1, str(js("return window.innerWidth")))
    check(f'phone {tag}: deck opens', open_file(path))
    p = pg(1); k = p['k']; js("document.querySelector('#hmp-visual-stage [data-hmp-page=\"1\"]').scrollIntoView({block:'center'})"); time.sleep(.8)
    ka = select_at(1, A_BOX[0] + 40, A_BOX[1] + 40); check(f'phone {tag}: tap selects the picture', bool(ka), str(ka))
    time.sleep(.6); b = bar(); iw = js("return window.innerWidth")
    check(f'phone {tag}: toolbar fits the screen', bool(b) and b['l'] >= -0.5 and b['l'] + b['w'] <= iw + 0.5, str(b and (b['l'], b['w'], iw)))
    js(HIDE); shot(f'{tag}-09-phone-selected-390')
    barclick('crop'); time.sleep(.6); js(HIDE); check(f'phone {tag}: Crop button starts cropping', cropping()); shot(f'{tag}-10-phone-crop-390')
    barclick('done'); time.sleep(.4); check(f'phone {tag}: Done ends cropping', not cropping())

def rss():
    import psutil
    r = psutil.Process(d.service.process.pid); return sum(p.memory_info().rss for p in [r] + r.children(recursive=True)) >> 20

def run_big(path, n):
    launch(1280, 900); base = rss(); peak = [base]; run = [True]
    def loop():
        while run[0]:
            try: peak[0] = max(peak[0], rss())
            except Exception: pass
            time.sleep(.15)
    threading.Thread(target=loop, daemon=True).start()
    t0 = time.time(); ok = open_file(path, 300); check('big: deck opens as slides', ok, f'{time.time() - t0:.1f}s')
    js("document.querySelector('#hmp-visual-stage [data-hmp-page=\"%d\"]').scrollIntoView({block:'start'})" % n); time.sleep(3)
    ts0 = time.time(); r = scan('ppt'); print('scan took', round(time.time() - ts0, 1), 's'); mine = [p for p in r if p['page'] == n - 1] if isinstance(r, list) else []
    check(f'big: slide {n} has a picture to click', bool(mine), str(r)[:200])
    if not mine: run[0] = False; return
    p0 = mine[0]; pgv = pg(n); cx, cy = pgv['l'] + (p0['x'] + p0['w'] / 2) * pgv['k'], pgv['t'] + (p0['y'] + p0['h'] / 2) * pgv['k']
    t1 = time.time(); click(cx, cy); okk = wait(lambda: sel() is not None, 60); tsel = time.time() - t1
    check(f'big: a click on the picture of slide {n} selects it', okk, f'{tsel:.1f}s'); shot('big-01-selected-1280')
    k = sel(); L = layer(k); drag(*center(L), center(L)[0] - 60, center(L)[1] + 40); time.sleep(1); e = edits().get(k)
    check('big: the picture moves', bool(e) and e.get('at') and e['at'].get('page') == n - 1 and near(e['at']['x'], p0['x'] - 60 / pgv['k'], 3), str(e and e.get('at')))
    r0 = rss(); t2 = time.time(); res = export(False); ts = time.time() - t2
    check('big: Save As finishes', bool(res.get('ok')), str(res)[:200] + f' {ts:.0f}s, {res.get("size", 0) >> 20} MB')
    run[0] = False; time.sleep(.3)
    print('BIG numbers:', json.dumps({'idle_mb': base, 'peak_mb': peak[0], 'delta_mb': peak[0] - base, 'select_s': round(tsel, 1), 'save_s': round(ts), 'out_mb': res.get('size', 0) >> 20}), flush=True)
    check('big: RSS stays bounded (under 1100 MB over idle)', peak[0] - base < 1100, str(peak[0] - base))

try:
  if os.environ.get('ONLY_BIG'): run_big(os.environ['BIG'], int(os.environ.get('BIGSLIDE', '35')))
  else:
    run_deck('pptx', DECK)
    if PPT: run_deck('ppt', PPT)
    else: print('SKIP ppt: soffice not installed or could not make the .ppt')
    run_ph('pptx', PHDECK)
    if PHPPT: run_ph('ppt', PHPPT)
    run_phone(DECK, 'pptx')
    if PPT: run_phone(PPT, 'ppt')
    if os.environ.get('BIG'): run_big(os.environ['BIG'], int(os.environ.get('BIGSLIDE', '35')))
finally:
    quit_(); srv.shutdown()
    if not fails: shutil.rmtree(tmp, ignore_errors=True)
    else: print('kept', tmp)
print(f'{"FAILED: " + ", ".join(fails) if fails else "ALL PASSED"} ({len(fails)} failed)')
sys.exit(1 if fails else 0)
