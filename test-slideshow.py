#!/usr/bin/env python3.12
"""Regression test: slide show mode (headless Firefox + selenium). Builds a small pptx by hand.
Run: taskset -c 0-15 nice -n 10 python3.12 test-slideshow.py [index_dev.html] [shotdir]
Checks F5 / Shift+F5, fallback overlay (headless refuses real fullscreen), stubbed fullscreen path, navigation,
number+Enter, black/white, Esc restore, F5 reload not blocked without a presentation. Temp files/profiles are deleted."""
import functools, http.server, pathlib, shutil, sys, tempfile, threading, time, zipfile
from selenium import webdriver
from selenium.webdriver.common.keys import Keys
from selenium.webdriver.common.action_chains import ActionChains
from selenium.webdriver.firefox.options import Options

page = sys.argv[1] if len(sys.argv) > 1 else 'index_dev.html'
shots = pathlib.Path(sys.argv[2]) if len(sys.argv) > 2 else None
root = pathlib.Path(__file__).resolve().parent
tmp = pathlib.Path(tempfile.mkdtemp(prefix='hmp-ss-'))
fails = []
def check(name, ok, info=''):
    print(('PASS ' if ok else 'FAIL ') + name, info)
    if not ok: fails.append(name)

N = 12
NS = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"'
R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
def rels(*items): return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + ''.join(f'<Relationship Id="{i}" Type="{R}/{t}" Target="{g}"/>' for i, t, g in items) + '</Relationships>'
def slide(n):
    col = '%02X%02X%02X' % (20 * n, 255 - 15 * n, 120)
    return f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:sld {NS}><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/><p:sp><p:nvSpPr><p:cNvPr id="2" name="Box"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="12192000" cy="6858000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val="{col}"/></a:solidFill></p:spPr><p:txBody><a:bodyPr anchor="ctr"/><a:lstStyle/><a:p><a:pPr algn="ctr"/><a:r><a:rPr lang="en-US" sz="12000"><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill></a:rPr><a:t>Slide {n}</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>'
pp = tmp / 'deck.pptx'
with zipfile.ZipFile(pp, 'w', zipfile.ZIP_DEFLATED) as z:
    z.writestr('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>' + ''.join(f'<Override PartName="/ppt/slides/slide{i}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>' for i in range(1, N + 1)) + '<Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/><Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/><Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/></Types>')
    z.writestr('_rels/.rels', rels(('rId1', 'officeDocument', 'ppt/presentation.xml')))
    z.writestr('ppt/presentation.xml', f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:presentation {NS}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId100"/></p:sldMasterIdLst><p:sldIdLst>' + ''.join(f'<p:sldId id="{255 + i}" r:id="rId{i}"/>' for i in range(1, N + 1)) + '</p:sldIdLst><p:sldSz cx="12192000" cy="6858000"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>')
    z.writestr('ppt/_rels/presentation.xml.rels', rels(*[(f'rId{i}', 'slide', f'slides/slide{i}.xml') for i in range(1, N + 1)], ('rId100', 'slideMaster', 'slideMasters/slideMaster1.xml')))
    for i in range(1, N + 1):
        z.writestr(f'ppt/slides/slide{i}.xml', slide(i)); z.writestr(f'ppt/slides/_rels/slide{i}.xml.rels', rels(('rId1', 'slideLayout', '../slideLayouts/slideLayout1.xml')))
    z.writestr('ppt/slideLayouts/slideLayout1.xml', f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:sldLayout {NS}><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree></p:cSld></p:sldLayout>')
    z.writestr('ppt/slideLayouts/_rels/slideLayout1.xml.rels', rels(('rId1', 'slideMaster', '../slideMasters/slideMaster1.xml')))
    z.writestr('ppt/slideMasters/slideMaster1.xml', f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:sldMaster {NS}><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst></p:sldMaster>')
    z.writestr('ppt/slideMasters/_rels/slideMaster1.xml.rels', rels(('rId1', 'slideLayout', '../slideLayouts/slideLayout1.xml'), ('rId2', 'theme', '../theme/theme1.xml')))
    z.writestr('ppt/theme/theme1.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="T"><a:themeElements><a:clrScheme name="c"><a:dk1><a:srgbClr val="000000"/></a:dk1><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="333333"/></a:dk2><a:lt2><a:srgbClr val="EEEEEE"/></a:lt2>' + ''.join(f'<a:accent{i}><a:srgbClr val="4472C4"/></a:accent{i}>' for i in range(1, 7)) + '<a:hlink><a:srgbClr val="0000FF"/></a:hlink><a:folHlink><a:srgbClr val="800080"/></a:folHlink></a:clrScheme><a:fontScheme name="f"><a:majorFont><a:latin typeface="Arial"/></a:majorFont><a:minorFont><a:latin typeface="Arial"/></a:minorFont></a:fontScheme><a:fmtScheme name="x"/></a:themeElements></a:theme>')

h = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(root)); h.log_message = lambda *a, **k: None
srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), h); threading.Thread(target=srv.serve_forever, daemon=True).start()
url = f'http://127.0.0.1:{srv.server_address[1]}/{page}'
prof = tempfile.mkdtemp(prefix='ffp-')
o = Options(); o.add_argument('-headless'); o.add_argument('-profile'); o.add_argument(prof); o.add_argument('--width=1280'); o.add_argument('--height=800')
d = webdriver.Firefox(options=o)
js = d.execute_script
def key(k, mods=None):
    a = ActionChains(d)
    if mods: a.key_down(mods)
    a.send_keys(k)
    if mods: a.key_up(mods)
    a.perform(); time.sleep(.6)
def active(): return js("return !!document.getElementById('hmp-slideshow')")
def label(): return js("const e=document.getElementById('hmp-slideshow');return e?[...e.children].map(c=>c.textContent).join('|'):''")
def snap(name):
    if shots: shots.mkdir(parents=True, exist_ok=True); d.save_screenshot(str(shots / name))
def cnt(): return js("const e=document.getElementById('hmp-slideshow');return e?e.children[4].textContent:''")
def px(): return js("const c=document.querySelector('#hmp-slideshow canvas');const g=c.getContext('2d');return [...g.getImageData(c.width>>1,c.height>>1,1,1).data].join(',')")
try:
    d.get(url); time.sleep(5)
    check('no presentation: F5 not blocked', js("const e=new KeyboardEvent('keydown',{key:'F5',bubbles:true,cancelable:true});document.dispatchEvent(e);return !e.defaultPrevented"))
    d.find_element('id', 'midi').send_keys(str(pp)); time.sleep(8)
    n_slots = js("return document.querySelectorAll('[data-hmp-page]').length")
    check('pptx opened (slide pages shown)', n_slots >= 1, n_slots)
    check('Slide show button present with tooltip', js("const b=document.getElementById('hmp-slideshow-btn');return !!b&&b.title==='Start slide show (F5)'"))
    js("document.getElementById('hmp-visual-stage').querySelector('[data-hmp-page=\"5\"]')?.scrollIntoView()"); time.sleep(1)
    body = d.find_element('tag name', 'body')
    key(Keys.F5)
    check('F5 starts show (overlay)', active() and True)
    check('starts at slide 1, counter', cnt().startswith('1 / 12'), cnt())
    check('fallback hint shown', 'F11' in label(), label())
    snap('1-first.png')
    key(Keys.ARROW_RIGHT); check('Right -> 2', cnt().startswith('2 /'), cnt())
    key(Keys.SPACE); key(Keys.PAGE_DOWN); check('Space, PageDown -> 4', cnt().startswith('4 /'), cnt())
    key(Keys.ARROW_LEFT); check('Left -> 3', cnt().startswith('3 /'), cnt())
    key(Keys.END); check('End -> 12', cnt().startswith('12 /'), cnt())
    key(Keys.ARROW_RIGHT); check('Right at end stays 12', cnt().startswith('12 /'), cnt())
    key(Keys.HOME); check('Home -> 1', cnt().startswith('1 /'), cnt())
    key('7'); key(Keys.ENTER); check('7 Enter -> 7', cnt().startswith('7 /'), cnt()); snap('7.png')
    p7 = px()
    key('b'); check('B black cover', js("return getComputedStyle(document.getElementById('hmp-slideshow').children[2]).background.includes('0, 0, 0')&&document.getElementById('hmp-slideshow').children[2].style.display==='block'"))
    key('w'); check('W white cover', js("return document.getElementById('hmp-slideshow').children[2].style.background.includes('255')"))
    snap('white.png'); key('w'); check('W again hides cover', js("return document.getElementById('hmp-slideshow').children[2].style.display==='none'"))
    d.execute_script("document.getElementById('hmp-slideshow').dispatchEvent(new WheelEvent('wheel',{deltaY:100,cancelable:true}))"); time.sleep(.6)
    check('wheel -> next', cnt().startswith('8 /'), cnt())
    js("document.getElementById('hmp-slideshow').dispatchEvent(new PointerEvent('pointerdown',{clientX:100,clientY:100,bubbles:true}));document.getElementById('hmp-slideshow').dispatchEvent(new PointerEvent('pointerup',{clientX:100,clientY:100,bubbles:true}))"); time.sleep(.6)
    check('click -> next', cnt().startswith('9 /'), cnt())
    key(Keys.ESCAPE); check('Esc exits', not active())
    cur = js("const r=document.querySelector('[data-hmp-page=\"9\"]').getBoundingClientRect();return r.top<innerHeight&&r.bottom>0")
    check('viewer scrolled to last shown slide (9)', cur)
    key(Keys.F5, Keys.SHIFT) if False else (ActionChains(d).key_down(Keys.SHIFT).send_keys(Keys.F5).key_up(Keys.SHIFT).perform(), time.sleep(1.5))
    check('Shift+F5 starts at current slide', active() and cnt().split(' ')[0] in ('9', '8', '10'), cnt())
    key(Keys.ESCAPE)
    # stubbed fullscreen path
    js("""window.__fs=null;Object.defineProperty(document,'fullscreenElement',{get(){return window.__fs},configurable:true});
      Element.prototype.requestFullscreen=function(){window.__fs=this;setTimeout(()=>document.dispatchEvent(new Event('fullscreenchange')),0);return Promise.resolve()};
      document.exitFullscreen=function(){window.__fs=null;setTimeout(()=>document.dispatchEvent(new Event('fullscreenchange')),0);return Promise.resolve()}""")
    key(Keys.F5); time.sleep(.5)
    check('stub: fullscreenElement is the show container', js("return window.__fs&&window.__fs.id==='hmp-slideshow'"))
    check('stub: no F11 hint when fullscreen works', 'F11' not in label(), label())
    js("window.__fs=null;document.dispatchEvent(new Event('fullscreenchange'))"); time.sleep(.5)
    check('stub: leaving fullscreen ends the show', not active())
    key(Keys.F5); key(Keys.ESCAPE); check('stub: Esc exits show and leaves fullscreen', not active() and js("return window.__fs===null"))
    # refusing fullscreen
    js("Element.prototype.requestFullscreen=function(){return Promise.reject(new Error('denied'))}")
    key(Keys.F5); check('refused fullscreen -> overlay + hint', active() and 'F11' in label(), label()); key(Keys.ESCAPE)
finally:
    d.quit(); shutil.rmtree(prof, ignore_errors=True); shutil.rmtree(tmp, ignore_errors=True)
print('FAILED: ' + ', '.join(fails) if fails else 'ALL PASS'); sys.exit(1 if fails else 0)
