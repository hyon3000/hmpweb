#!/usr/bin/env python3.12
"""Browser test of the slide picture scanner (visual-viewers/pic-scan/slides.mjs): a synthetic PPTX is opened in HMP, the module is
imported in the page and scan() is called with ctx.pages built the way doc-picture-dom.mjs pagesNow() does. Each box is checked
against the colours the viewer really painted on the slide canvas.
Run: taskset -c 0-15 nice -n 10 python3.12 test-pic-edit-slides.py [index_dev.html]"""
import base64, functools, http.server, os, pathlib, shutil, subprocess, sys, tempfile, threading, time, zipfile
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent / 'tests'))
import doc_picture_fixtures as F
from selenium import webdriver
import os as _os, sys as _sys; _sys.path.append(_os.path.join(_os.path.dirname(_os.path.abspath(__file__)), 'tests')); import page_modules  # in-page import() gets the page's own copy of each module (same ?v tag)
from selenium.webdriver.common.by import By
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service
import signal as _signal; _signal.signal(_signal.SIGTERM, lambda *a: sys.exit(143))   # `timeout` or a kill ends the run through the finally block, so the browser is always closed

page = sys.argv[1] if len(sys.argv) > 1 else 'index_dev.html'
root = pathlib.Path(__file__).resolve().parent
tmp = pathlib.Path(tempfile.mkdtemp(prefix='hmp-pic-sl-'))
fails = []
def check(name, ok, info=''):
    print(('PASS ' if ok else 'FAIL ') + name, info, flush=True)
    if not ok: fails.append(name)

NS = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"'
XH = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
def pic(i, rid, x, y, cx, cy, rot=0, crop=''):
    return f'<p:pic><p:nvPicPr><p:cNvPr id="{i}" name="P{i}"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="{rid}"/>{crop}<a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr><a:xfrm{f" rot={chr(34)}{rot}{chr(34)}" if rot else ""}><a:off x="{x}" y="{y}"/><a:ext cx="{cx}" cy="{cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>'
grp = f'<p:grpSp><p:nvGrpSpPr><p:cNvPr id="10" name="G"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="5000000" y="3500000"/><a:ext cx="2000000" cy="2000000"/><a:chOff x="0" y="0"/><a:chExt cx="1000000" cy="1000000"/></a:xfrm></p:grpSpPr>{pic(11, "rId4", 100000, 100000, 500000, 500000)}</p:grpSp>'
body = pic(4, 'rId2', 500000, 500000, 3000000, 2000000) + pic(5, 'rId3', 1500000, 1000000, 3000000, 2000000) + grp + pic(8, 'rId5', 500000, 4500000, 2000000, 1000000, crop='<a:srcRect l="25000" r="25000"/>') + pic(9, 'rId2', 6500000, 600000, 1500000, 1000000, rot=5400000)
body += '<p:sp><p:nvSpPr><p:cNvPr id="2" name="Title"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="500000" y="100000"/><a:ext cx="4000000" cy="400000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr><p:txBody><a:bodyPr/><a:p><a:r><a:rPr lang="en-US" sz="2400"/><a:t>Slide</a:t></a:r></a:p></p:txBody></p:sp>'   # drawn last: the picture numbers stay 0..4
RT = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
rels = lambda l: XH + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + ''.join(f'<Relationship Id="{i}" Type="{RT}/{t}" Target="{g}"/>' for i, t, g in l) + '</Relationships>'
colors = {'red': (255, 0, 0), 'green': (0, 200, 0), 'blue': (0, 0, 255), 'yellow': (255, 255, 0)}
for n, c in colors.items(): F.make_png(tmp / f'{n}.png', 40, 30, c)
f = tmp / 'deck.pptx'
with zipfile.ZipFile(f, 'w', zipfile.ZIP_DEFLATED) as z:
    z.writestr('[Content_Types].xml', XH + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/><Override PartName="/ppt/slides/slide1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/></Types>')
    z.writestr('_rels/.rels', rels([('rId1', 'officeDocument', 'ppt/presentation.xml')]))
    z.writestr('ppt/presentation.xml', XH + f'<p:presentation {NS}><p:sldIdLst><p:sldId id="256" r:id="rId1"/></p:sldIdLst><p:sldSz cx="9144000" cy="6858000"/></p:presentation>')
    z.writestr('ppt/_rels/presentation.xml.rels', rels([('rId1', 'slide', 'slides/slide1.xml')]))
    z.writestr('ppt/slides/slide1.xml', XH + f'<p:sld {NS}><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>{body}</p:spTree></p:cSld></p:sld>')
    z.writestr('ppt/slides/_rels/slide1.xml.rels', rels([('rId2', 'image', '../media/red.png'), ('rId3', 'image', '../media/green.png'), ('rId4', 'image', '../media/blue.png'), ('rId5', 'image', '../media/yellow.png')]))
    for n in colors: z.write(tmp / f'{n}.png', f'ppt/media/{n}.png')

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
def wait(cond, t=40, step=.5):
    end = time.time() + t
    while time.time() < end:
        try:
            if cond(): return True
        except Exception: pass
        time.sleep(step)
    return False

SCAN = """const done=arguments[arguments.length-1];(async()=>{
 const c=document.querySelector('#hmp-visual-stage'),mod=await import('/visual-viewers/pic-scan/slides.mjs?v=0');
 const PT=0.75,pages=[];for(const el of c.querySelectorAll('[data-hmp-page]')){const r=el.getBoundingClientRect();if(!r.width)continue;const ds=el.dataset;pages.push({index:+ds.hmpPage-1,el,rect:{left:r.left,top:r.top,width:r.width,height:r.height},ptW:+ds.hmpPxW*PT,ptH:+ds.hmpPxH*PT})}
 const bytes=Uint8Array.from(atob(arguments[0]),ch=>ch.charCodeAt(0)),EXT=arguments[1],file=new File([bytes],'deck.'+EXT);
 const sup=mod.supports(EXT,c),supPpt=mod.supports('ppt',c);
 const list=await mod.scan({container:c,ext:EXT,file,pages});
 // what the viewer painted: the colour at a point of the slide, in pt
 const cv=pages[0].el.querySelector('canvas'),ctx=cv.getContext('2d'),k=cv.width/pages[0].ptW;
 const at=(x,y)=>Array.from(ctx.getImageData(Math.round(x*k),Math.round(y*k),1,1).data).slice(0,3);
 const out=list.map(p=>({id:p.id,x:p.x,y:p.y,w:p.width,h:p.height,z:p.z,rot:p.rotation||0,can:p.can,corner:at(p.x+4,p.y+4),center:at(p.x+p.width/2,p.y+p.height/2),outside:at(p.x-6,p.y+p.height/2),crop:p.crop}));
 // hide(): the slide is redrawn without that picture (and with it again)
 const byId=k=>list.find(p=>p.id.endsWith(k)),B=byId(EXT==='ppt'?'.sh1':'#5'),A=byId(EXT==='ppt'?'.sh0':'#4');
 const cB=[B.x+B.width/2,B.y+B.height/2],cA=[A.x+4,A.y+4];
 const hasHide=typeof B.hide==='function';let hid=null,shown=null,hidA=null;
 if(hasHide){await B.hide(true);hid=at(...cB);await B.hide(false);shown=at(...cB);await A.hide(true);hidA=at(...cA);await A.hide(false)}
 done({sup,supPpt,out,ptW:pages[0].ptW,hasHide,hid,shown,hidA,ids:list.map(p=>p.id)});
})().catch(e=>done({error:String(e&&e.stack||e)}))"""
try:
    d.get(url); time.sleep(3)
    d.find_element(By.ID, 'midi').send_keys(str(f))
    ok = wait(lambda: js("return !!document.querySelector('#hmp-visual-stage [data-hmp-page] canvas')")); check('deck is shown', ok)
    time.sleep(2)
    r = d.execute_async_script(SCAN, base64.b64encode(f.read_bytes()).decode(), 'pptx')
    check('scan ran', 'error' not in r, str(r.get('error', ''))[:400])
    if 'error' not in r:
        check('supports(): pptx slide view yes, binary ppt no', r['sup'] is True and r['supPpt'] is False)
        check('slide is 720 pt wide', abs(r['ptW'] - 720) < 0.5, str(r['ptW']))
        P = {p['id'].split('#')[1]: p for p in r['out']}
        check('five pictures found', len(P) == 5, str(sorted(P)))
        near = lambda c, t, e=40: all(abs(a - b) <= e for a, b in zip(c, t))
        check('A (red) painted red in its own box', near(P['4']['corner'], (255, 0, 0)), str(P['4']['corner']))
        check('B (green) painted green in its box', near(P['5']['center'], (0, 200, 0)), str(P['5']['center']))
        check('B outside its left edge is not green', not near(P['5']['outside'], (0, 200, 0)))
        check('picture in the group is blue inside the scanned box', near(P['11']['center'], (0, 0, 255)) and not near(P['11']['outside'], (0, 0, 255)), str(P['11']['center']) + str(P['11']['outside']))
        check('cropped picture: yellow in its box', near(P['8']['center'], (255, 255, 0)), str(P['8']['center']))
        check('rotated picture: red at the centre of its frame, 90 degrees', near(P['9']['center'], (255, 0, 0)) and abs(P['9']['rot'] - 90) < .1, str(P['9']['center']))
        check('z order follows drawing order', P['4']['z'] < P['5']['z'] < P['11']['z'] < P['8']['z'] < P['9']['z'])
        check('overlap: A\'s box and B\'s box share area and B is on top', P['4']['x'] + P['4']['w'] > P['5']['x'] and P['5']['z'] > P['4']['z'])
        check('tools: group picture has no z, rotated has no resize', not P['11']['can']['z'] and not P['9']['can']['resize'] and P['4']['can']['resize'])
        check('hide(): hiding the top picture shows the one under it, showing it again restores it', r['hasHide'] and near(r['hid'], (255, 0, 0)) and near(r['shown'], (0, 200, 0)), f"{r['hid']} {r['shown']}")
        check('hide(): a hidden picture leaves white behind (no flat cover over other things)', near(r['hidA'], (255, 255, 255)), str(r['hidA']))

    # ---- the same deck as a binary .ppt (made by LibreOffice) ----
    lo = tmp / 'lo'; lo.mkdir()
    subprocess.run(['taskset', '-c', '0-15', 'nice', '-n', '10', 'soffice', '--headless', f'-env:UserInstallation=file://{tmp}/lo-profile', '--convert-to', 'ppt', '--outdir', str(lo), str(f)], capture_output=True, timeout=240)
    ppt = lo / 'deck.ppt'
    check('LibreOffice made the .ppt fixture', ppt.exists())
    if ppt.exists():
        d.get(url); time.sleep(3)
        d.find_element(By.ID, 'midi').send_keys(str(ppt))
        ok = wait(lambda: js("return !!document.querySelector('#hmp-visual-stage [data-hmp-page] canvas')")); check('ppt with pictures is shown as slides', ok)
        time.sleep(2)
        r = d.execute_async_script(SCAN, base64.b64encode(ppt.read_bytes()).decode(), 'ppt')
        check('ppt scan ran', 'error' not in r, str(r.get('error', ''))[:400])
        if 'error' not in r:
            check('supports(ppt) is true for the slide view of a deck with pictures', r['sup'] is True)
            check('ppt ids are the ones the PPT save resolves: s<slide>.sh<n>', all(__import__('re').fullmatch(r's0\.sh\d+', i) for i in r['ids']) and len(r['ids']) == 5, str(r['ids']))
            P = list(r['out'])
            check('ppt: 5 pictures, painted at their scanned boxes', len(P) == 5 and all(p['w'] > 5 and p['corner'] != [255, 255, 255] for p in P if p['rot'] == 0 and p['can']['crop']), str([(p['id'], p['corner']) for p in P]))
            check('ppt: hide() redraws the slide without the picture and with it again', r['hasHide'] and near(r['hid'], (255, 0, 0)) and near(r['shown'], (0, 200, 0)) and near(r['hidA'], (255, 255, 255)), f"{r['hid']} {r['shown']} {r['hidA']}")
        # a deck without pictures keeps the plain text view it always had
        plain = tmp / 'plain.pptx'
        with zipfile.ZipFile(plain, 'w') as z:
            F.make_pptx(tmp / 'plain0.pptx', [['Only text here', 'second line']])
        subprocess.run(['taskset', '-c', '0-15', 'nice', '-n', '10', 'soffice', '--headless', f'-env:UserInstallation=file://{tmp}/lo-profile', '--convert-to', 'ppt', '--outdir', str(lo), str(tmp / 'plain0.pptx')], capture_output=True, timeout=240)
        if (lo / 'plain0.ppt').exists():
            d.get(url); time.sleep(3)
            d.find_element(By.ID, 'midi').send_keys(str(lo / 'plain0.ppt'))
            ok = wait(lambda: js("return /Only text here/.test(document.querySelector('#hmp-visual-stage')?.textContent||'')"))
            check('ppt without pictures: text view as before (no slide canvas)', ok and not js("return !!document.querySelector('#hmp-visual-stage [data-hmp-pptx-pages]')"))

    # ---- type into the slide view of the .ppt, Save As, reopen: the text is there and the pictures are kept ----
    if ppt.exists():
        from selenium.webdriver.common.keys import Keys
        d.get(url); time.sleep(3)
        d.find_element(By.ID, 'midi').send_keys(str(ppt))
        wait(lambda: js("return !!document.querySelector('#hmp-visual-stage [data-hmp-page] canvas')")); time.sleep(2)
        FIND = "const e=[...document.querySelectorAll('#hmp-visual-stage span')].find(s=>s.textContent.trim()==='Slide');if(!e)return null;const b=e.getBoundingClientRect();return [b.left+b.width/2,b.top+b.height/2]"
        wait(lambda: js(FIND), 20); t = js(FIND)
        check('ppt slide view: the title text is there to click', bool(t))
        if t:
            js("const x=arguments[0],y=arguments[1],el=document.elementFromPoint(x,y);for(const k of ['mousedown','mouseup','click'])el.dispatchEvent(new MouseEvent(k,{bubbles:true,clientX:x,clientY:y}))", t[0], t[1]); time.sleep(2)
            ok = wait(lambda: js("return !!document.querySelector('.hmp-rb')"), 10); check('ppt slide view: click opens the text box for editing', ok)
            if ok:
                box = d.find_element(By.CSS_SELECTOR, '.hmp-rb'); box.send_keys(Keys.END); box.send_keys(' TYPEDHERE'); time.sleep(1)
                res = d.execute_async_script("""const cb=arguments[arguments.length-1];const de=hmpVisualSessionNow().docEdit;const parts=[];
                  de.exportTo({format:'same',onChunk:async c=>{parts.push(typeof c==='string'?new TextEncoder().encode(c):new Uint8Array(await (c instanceof Blob?c.arrayBuffer():c)))},signal:undefined,onProgress(){}}).then(()=>{let n=0;for(const p of parts)n+=p.length;const o=new Uint8Array(n);let k=0;for(const p of parts){o.set(p,k);k+=p.length}let b='';for(let i=0;i<o.length;i+=8192)b+=String.fromCharCode.apply(null,o.subarray(i,i+8192));cb({ok:true,b64:btoa(b)})},e=>cb({ok:false,msg:String(e&&e.message||e)}))""")
                check('ppt slide view: Save As writes a file', res.get('ok'), str(res.get('msg', '')))
                if res.get('ok'):
                    out = tmp / 'edited.pptx'; out.write_bytes(base64.b64decode(res['b64']))
                    with zipfile.ZipFile(out) as z:
                        s1 = z.read('ppt/slides/slide1.xml').decode(); pic_n = s1.count('<p:pic>'); media = [n for n in z.namelist() if n.startswith('ppt/media/')]
                    check('saved PPTX: the typed text is in slide 1', 'TYPEDHERE' in s1)
                    check('saved PPTX: the five pictures are kept', pic_n == 5 and len(media) >= 4, f'{pic_n} pictures, {len(media)} media files')
                    d.get(url); time.sleep(3)
                    d.find_element(By.ID, 'midi').send_keys(str(out))
                    wait(lambda: js("return !!document.querySelector('#hmp-visual-stage [data-hmp-page] canvas')")); time.sleep(2)
                    check('reopened in HMP: the typed text shows', wait(lambda: js("return /TYPEDHERE/.test(document.querySelector('#hmp-visual-stage')?.textContent||'')"), 10))
                    r2 = d.execute_async_script(SCAN, base64.b64encode(out.read_bytes()).decode(), 'pptx')
                    check('reopened in HMP: five pictures found', 'error' not in r2 and len(r2['out']) == 5, str(r2.get('error', ''))[:200])
                    lo2 = tmp / 'lo2'; lo2.mkdir()
                    subprocess.run(['taskset', '-c', '0-15', 'nice', '-n', '10', 'soffice', '--headless', f'-env:UserInstallation=file://{tmp}/lo-profile', '--convert-to', 'pdf', '--outdir', str(lo2), str(out)], capture_output=True, timeout=240)
                    txt = subprocess.run(['pdftotext', str(lo2 / 'edited.pdf'), '-'], capture_output=True, text=True).stdout if (lo2 / 'edited.pdf').exists() else ''
                    check('LibreOffice opens the saved PPTX and shows the typed text', 'TYPEDHERE' in txt)
finally:
    try: d.quit()
    except Exception: pass
    shutil.rmtree(prof, ignore_errors=True); shutil.rmtree(tmp, ignore_errors=True); srv.shutdown()
print('FAILED: ' + ', '.join(fails) if fails else 'all passed'); sys.exit(1 if fails else 0)
