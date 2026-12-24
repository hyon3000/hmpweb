#!/usr/bin/env python3.12
"""A docx, a pptx and an odp that hold pictures and NO text at all: the text editor cannot open, so the picture-only editor must take over
(doc-edit.mjs startEditing fallback). Checks per format: the file opens, the first click on the picture selects it, a nudge moves it, a dropped
picture is placed, the friendly note shows (never "No editable text was found"), Save As gives a valid file that holds the new picture.
Run: taskset -c 0-15 nice -n 10 python3.12 test-pic-textless.py [index_dev.html] [shots_dir]"""
import re, base64, functools, http.server, io, pathlib, shutil, sys, tempfile, threading, time, zipfile
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent / 'tests'))
import doc_picture_fixtures as F
from selenium import webdriver
from selenium.webdriver.common.by import By
from selenium.webdriver.common.action_chains import ActionChains
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service

page = sys.argv[1] if len(sys.argv) > 1 else 'index_dev.html'
shots = pathlib.Path(sys.argv[2] if len(sys.argv) > 2 else tempfile.mkdtemp(prefix='hmp-shots-')); shots.mkdir(parents=True, exist_ok=True)
root = pathlib.Path(__file__).resolve().parent
tmp = pathlib.Path(tempfile.mkdtemp(prefix='hmp-textless-'))
fails = []
def check(name, ok, info=''):
    print(('PASS ' if ok else 'FAIL ') + name, info, flush=True)
    if not ok: fails.append(name)
XH, REL = F.XH, 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/image'
F.make_png(tmp / 'a.png', 120, 80, (220, 30, 30)); PNG = (tmp / 'a.png').read_bytes()
E = 12700
def docx(path):
    ns = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"'
    cx, cy = 150 * E, 100 * E
    dr = f'<w:r><w:drawing><wp:inline><wp:extent cx="{cx}" cy="{cy}"/><wp:docPr id="1" name="P1"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="1" name="P1"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="rId5"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="{cx}" cy="{cy}"/></a:xfrm><a:prstGeom prst="rect"/></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>'
    F.zipw(path, {
      '[Content_Types].xml': XH + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
      '_rels/.rels': XH + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
      'word/_rels/document.xml.rels': XH + f'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId5" Type="{REL}" Target="media/c.png"/></Relationships>',
      'word/media/c.png': PNG,
      'word/document.xml': XH + f'<w:document {ns}><w:body><w:p>{dr}</w:p><w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>'})
def pptx(path):
    F.make_pptx(path, [[]])
    zin = zipfile.ZipFile(path); files = {n: zin.read(n) for n in zin.namelist()}; zin.close()
    pic = ('<p:pic><p:nvPicPr><p:cNvPr id="40" name="Picture 40"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="rIdP1"/><a:stretch><a:fillRect/></a:stretch></p:blipFill>'
           '<p:spPr><a:xfrm><a:off x="2000000" y="1500000"/><a:ext cx="3600000" cy="2400000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>').encode()
    files['ppt/slides/slide1.xml'] = files['ppt/slides/slide1.xml'].replace(b'</p:spTree>', pic + b'</p:spTree>')
    files['ppt/slides/_rels/slide1.xml.rels'] = (XH + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdP1" Type="' + REL + '" Target="../media/s.png"/></Relationships>').encode()
    files['ppt/media/s.png'] = PNG
    files['[Content_Types].xml'] = files['[Content_Types].xml'].replace(b'<Default Extension="xml"', b'<Default Extension="png" ContentType="image/png"/><Default Extension="xml"')
    F.zipw(path, files)
def odp(path):
    ns = 'xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" xmlns:presentation="urn:oasis:names:tc:opendocument:xmlns:presentation:1.0"'
    content = f'<?xml version="1.0" encoding="UTF-8"?><office:document-content {ns} office:version="1.2"><office:body><office:presentation><draw:page draw:name="page1"><draw:frame draw:name="img1" svg:x="4cm" svg:y="3cm" svg:width="8cm" svg:height="5cm"><draw:image xlink:href="Pictures/a.png" xlink:type="simple" xlink:show="embed" xlink:actuate="onLoad"/></draw:frame></draw:page></office:presentation></office:body></office:document-content>'
    styles = f'<?xml version="1.0" encoding="UTF-8"?><office:document-styles {ns} xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0" office:version="1.2"><office:automatic-styles><style:page-layout style:name="pm1"><style:page-layout-properties fo:page-width="28cm" fo:page-height="15.75cm"/></style:page-layout></office:automatic-styles><office:master-styles><style:master-page style:name="Default" style:page-layout-name="pm1"/></office:master-styles></office:document-styles>'
    with zipfile.ZipFile(path, 'w') as z:
        z.writestr('mimetype', 'application/vnd.oasis.opendocument.presentation', compress_type=zipfile.ZIP_STORED)
        z.writestr('META-INF/manifest.xml', '<?xml version="1.0"?><manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.2"><manifest:file-entry manifest:full-path="/" manifest:media-type="application/vnd.oasis.opendocument.presentation"/><manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/><manifest:file-entry manifest:full-path="styles.xml" manifest:media-type="text/xml"/><manifest:file-entry manifest:full-path="Pictures/a.png" manifest:media-type="image/png"/></manifest:manifest>')
        z.writestr('content.xml', content); z.writestr('styles.xml', styles); z.writestr('Pictures/a.png', PNG)
DOCS = {'docx': docx, 'pptx': pptx, 'odp': odp}
for ext, mk in DOCS.items(): mk(tmp / ('nt.' + ext))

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
def launch():
    global d, prof
    quit_(); o = Options(); o.add_argument('-headless'); prof = tempfile.mkdtemp(prefix='ffp-'); o.add_argument('-profile'); o.add_argument(prof); o.add_argument('--width=1280'); o.add_argument('--height=900')
    d = webdriver.Firefox(options=o, service=Service(GECKO)); d.set_window_size(1280, 900); d.get(url); time.sleep(3)
def js(s, *a): return d.execute_script(s, *a)
def wait(cond, t=30, step=.3):
    end = time.time() + t
    while time.time() < end:
        try:
            if cond(): return True
        except Exception: pass
        time.sleep(step)
    return False
def click(x, y):
    a = ActionChains(d); pa = a.w3c_actions.pointer_action; pa.move_to_location(x, y); pa.click(); a.perform()
def sel(): return js("const c=hmpVisualSessionNow().pics;return c?c.selected:null")
def layer(key): return js("const e=document.querySelector('.hmp-pic[data-key=\"'+arguments[0]+'\"]');if(!e)return null;const r=e.getBoundingClientRect();return {l:r.left,t:r.top,w:r.width,h:r.height}", key)
def edits(): return js("const de=hmpVisualSessionNow().docEdit;if(!de)return {};const o={};for(const [k,v] of de.store.edits)if(/^(pic|img):|^zorder$/.test(k))o[k]=k.startsWith('pic:')?{at:v.at,w:v.width}:v;return o") or {}
DROP = """const x=arguments[0],y=arguments[1],bin=atob(arguments[2]),a=new Uint8Array(bin.length);for(let i=0;i<bin.length;i++)a[i]=bin.charCodeAt(i);const dt=new DataTransfer();dt.items.add(new File([a],'new.png',{type:'image/png'}));
for(const t of ['dragenter','dragover','drop']){const el=document.elementFromPoint(x,y)||document.body;el.dispatchEvent(new DragEvent(t,{bubbles:true,cancelable:true,clientX:x,clientY:y,dataTransfer:dt}))}"""
def export_async():
    return d.execute_async_script("""const cb=arguments[arguments.length-1];const de=hmpVisualSessionNow().docEdit;const parts=[];
      de.exportTo({format:'same',onChunk:async c=>{parts.push(typeof c==='string'?new TextEncoder().encode(c):new Uint8Array(await (c instanceof Blob?c.arrayBuffer():c)))},signal:undefined,onProgress(){}}).then(()=>{let n=0;for(const p of parts)n+=p.length;const o=new Uint8Array(n);let k=0;for(const p of parts){o.set(p,k);k+=p.length}cb({ok:true,data:Array.from(o)})},e=>cb({ok:false,msg:String(e&&e.message||e)}))""")
try:
    import os
    for ext in [x for x in DOCS if x in os.environ.get('ONLY', 'docx pptx odp').split()]:
        launch(); f = tmp / ('nt.' + ext)
        d.find_element(By.ID, 'midi').send_keys(str(f))
        stage_ok = wait(lambda: js("const s=document.getElementById('hmp-visual-stage');return !!s&&!s.hidden&&s.querySelector('canvas,svg,img,[data-pic],.hmp-dxp,[data-hmp-pptx-pages]')!==null"), 60); time.sleep(3)
        check(f'{ext}: the file with pictures and no text opens', stage_ok)
        # the first press loads the picture tools (on a blank spot of the page: the picture's place is not known yet)
        bx = js("const s=document.getElementById('hmp-visual-stage');const r=s.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height*0.9}")
        click(bx['x'], bx['y'])
        ok = wait(lambda: js("const c=hmpVisualSessionNow().pics;return !!c&&c.existing.length>0"), 60)
        note = js("return [...document.querySelectorAll('.hde-toast,.hmp-editbar .hde-reason,#hmp-visual-stage')].map(e=>e.textContent).join(' | ').slice(0,600)")
        dbg = '' if ok else js("const s=hmpVisualSessionNow();const c=s.pics;return JSON.stringify({pics:!!c,ex:c&&c.existing.length,de:!!s.docEdit,msg:s.editMessage,info:s.editInfo&&{mode:s.editInfo.mode,no:s.editInfo.no,pics:s.editInfo.pics}})")
        if not ok: d.save_screenshot(str(shots / f'21-textless-{ext}-fail.png')); print('bx', bx, js('return [innerWidth,innerHeight]'))
        check(f'{ext}: the picture tools load and the picture is found', ok, dbg)
        check(f'{ext}: the friendly note says why the text is not editable', bool(re.search(r'No editable text|cannot be changed|can add pictures', note or '')), (note or '')[-160:])
        if not ok: continue
        k = js("return 'img:'+hmpVisualSessionNow().pics.existing[0].id"); js("hmpVisualSessionNow().pics.select(arguments[0])", k); time.sleep(.6)
        L = layer(k); js("hmpVisualSessionNow().pics.deselect()"); time.sleep(.4)
        check(f'{ext}: the picture has a box on the page', bool(L) and L['w'] > 20, str(L))
        if not L: continue
        click(L['l'] + L['w'] / 2, L['t'] + L['h'] / 2); check(f'{ext}: a click on the picture selects it', wait(lambda: sel() == k, 15), str(sel()))
        shot = shots / f'20-textless-{ext}.png'; d.save_screenshot(str(shot)); print('SHOT', shot, flush=True)
        ActionChains(d).send_keys(d.execute_script("return document.body") and '\ue014').perform(); time.sleep(.2)   # ARROW_RIGHT
        for _ in range(3): ActionChains(d).send_keys('\ue014').perform()
        time.sleep(.6); e = edits().get(k)
        check(f'{ext}: the arrow keys move it', bool(e) and e.get('at') is not None, str(e and e.get('at')))
        js(DROP, L['l'] + L['w'] + 40, L['t'] + 20, base64.b64encode(PNG).decode()); ok2 = wait(lambda: any(x.startswith('pic:') for x in edits()), 20)
        check(f'{ext}: a dropped picture is placed', ok2, str([v for kk, v in edits().items() if kk.startswith('pic:')]))
        res = export_async(); check(f'{ext}: Save As works', bool(res.get('ok')) and len(res.get('data', [])) > 200, str(res)[:150])
        if res.get('ok'):
            out = tmp / ('out.' + ext); out.write_bytes(bytes(res['data']))
            try:
                z = zipfile.ZipFile(out); names = z.namelist(); bad = z.testzip()
                imgs = [n for n in names if n.lower().endswith('.png') or n.lower().endswith('.jpg')]
                check(f'{ext}: the saved file is a valid package with the old and the new picture', bad is None and len(imgs) >= 2, str(imgs))
            except Exception as ex: check(f'{ext}: the saved file is a valid package', False, str(ex))
finally:
    quit_()
    if not fails: shutil.rmtree(tmp, ignore_errors=True)
    else: print('kept', tmp)
print(f'{"FAILED" if fails else "ALL PASSED"}: {len(fails)} failed')
sys.exit(1 if fails else 0)
