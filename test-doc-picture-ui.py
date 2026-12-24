#!/usr/bin/env python3.12
"""Headless Firefox test: dropping / pasting / choosing a picture on a document, placing it, and handing it to the writer at Save As.
Run: taskset -c 0-15 nice -n 10 python3.12 test-doc-picture-ui.py [index_dev.html] [only,formats]
Documents are generated here (tests/doc_picture_fixtures.py) or taken from the repo's own rebuild tests; nothing from user folders.
The REAL writers (doc-picture-xml.mjs, rebuild/pdf/pdf-pictures.mjs, rebuild/text/text-pictures.mjs, the rebuild modules) are used; Save As is checked by what comes out.
test-doc-picture-e2e.py is the full end-to-end test (every format, saved files read again, LibreOffice)."""
import base64, functools, http.server, json, os, pathlib, shutil, sys, tempfile, threading, time, zipfile
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent / 'tests'))
import doc_picture_fixtures as F
from selenium import webdriver
from selenium.webdriver.common.by import By
from selenium.webdriver.common.keys import Keys
from selenium.webdriver.common.action_chains import ActionChains
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service

page = sys.argv[1] if len(sys.argv) > 1 else 'index_dev.html'
only = set(sys.argv[2].split(',')) if len(sys.argv) > 2 else None
root = pathlib.Path(__file__).resolve().parent
tmp = pathlib.Path(tempfile.mkdtemp(prefix='hmp-pic-'))
fails = []
def check(name, ok, info=''):
    print(('PASS ' if ok else 'FAIL ') + name, info, flush=True)
    if not ok: fails.append(name)

# ---- fixtures ----
paras = [f'Paragraph number {i} lorem ipsum dolor sit amet consectetur' for i in range(1, 9)]
png = tmp / 'pic.png'; F.make_png(png, 120, 80)
txt_pic = tmp / 'notes.txt'; txt_pic.write_text('not a picture\n')
DOCS = {}
def doc(name, maker, *a):
    p = tmp / name; maker(p, *a); DOCS[name.split('.')[-1]] = p
doc('a.docx', F.make_docx, paras); doc('a.odt', F.make_odt, paras); doc('a.rtf', F.make_rtf, paras)
doc('a.pdf', F.make_pdf, 2, lambda n: f'Page {n} hello world'); doc('a.pptx', F.make_pptx, [['Slide one title', 'second line'], ['Slide two']])
doc('a.html', F.make_html, paras); doc('a.txt', F.make_txt, paras)
shutil.copy(root / 'visual-viewers/rebuild/tests/out.hwpx', tmp / 'a.hwpx'); DOCS['hwpx'] = tmp / 'a.hwpx'
# page size in pt of each format's own page (the oracle for the expected x / y)
PAGE = {'docx': (595.3, 841.9), 'odt': (612, 792), 'hwpx': (595.3, 841.9), 'pdf': (612, 792), 'pptx': (720, 540), 'rtf': (612, None)}
FLOW_PARA = {'docx', 'odt', 'hwpx'}  # flow documents with pages: `para` is the editor's id ('<part>:<n>')

class H(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a, **k): pass
    def handle(self):
        try: super().handle()
        except (BrokenPipeError, ConnectionResetError): pass
srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(H, directory=str(root))); threading.Thread(target=srv.serve_forever, daemon=True).start()
url = f'http://127.0.0.1:{srv.server_address[1]}/{page}'
o = Options(); o.add_argument('-headless'); o.add_argument('-profile'); o.add_argument(tempfile.mkdtemp(prefix='ffp-')); o.add_argument('--width=1280'); o.add_argument('--height=900')
d = webdriver.Firefox(options=o, service=Service('/home/a/.cache/selenium/geckodriver/linux64/0.37.1/geckodriver'))
js = d.execute_script
PNG_B64 = base64.b64encode(png.read_bytes()).decode()

DROP = """const [x,y,b64,kind,name]=arguments;
const dt=new DataTransfer();
if(kind==='png'){const bin=atob(b64),a=new Uint8Array(bin.length);for(let i=0;i<bin.length;i++)a[i]=bin.charCodeAt(i);dt.items.add(new File([a],name||'picture.png',{type:'image/png'}))}
else if(kind==='url'){dt.setData('text/uri-list',b64);dt.setData('text/html','<img src="'+b64+'">')}
for(const t of ['dragenter','dragover','drop']){const el=document.elementFromPoint(x,y)||document.body;el.dispatchEvent(new DragEvent(t,{bubbles:true,cancelable:true,clientX:x,clientY:y,dataTransfer:dt}))}"""
def drop(x, y, kind='png', payload=None, name=None): js(DROP, x, y, payload if payload is not None else PNG_B64, kind, name)
def state(): return js("""const s=hmpVisualSessionNow(),de=s&&s.docEdit;if(!de)return null;const out={};for(const [k,v] of de.store.edits)if(k.startsWith('pic:'))out[k]={at:v.at,w:v.width,h:v.height,mime:v.image.mime,px:[v.image.pxWidth,v.image.pxHeight],n:v.image.bytes.length};return {pics:out,dirty:de.dirty(),count:de.count(),canUndo:de.canUndo(),canRedo:de.canRedo()}""")
def pics(): s = state(); return (s or {}).get('pics', {})
def boxes(): return js("return [...document.querySelectorAll('.hmp-pic')].map(e=>{const r=e.getBoundingClientRect();return {key:e.dataset.key,l:r.left,t:r.top,w:r.width,h:r.height,sel:e.hasAttribute('data-sel'),vis:getComputedStyle(e).display!=='none'}})")
def wait(cond, t=20, step=.3):
    end = time.time() + t
    while time.time() < end:
        try:
            if cond(): return True
        except Exception: pass
        time.sleep(step)
    return False
def open_file(p, ready, wait_s=40):
    d.find_element(By.ID, 'midi').send_keys(str(p))
    return wait(ready, wait_s, .5)
def page_rects():
    """client rectangles of the pages the picture module sees, plus the document's own page size (oracle in PAGE)"""
    return js("""const out=[];const c=document.querySelector('#hmp-visual-stage');
      for(const e of c.querySelectorAll('[data-hmp-page],.hmp-dxp,.rtf-paper')){const r=e.getBoundingClientRect();if(r.width>0)out.push({l:r.left,t:r.top,w:r.width,h:r.height,idx:e.dataset.hmpPage||e.dataset.hmpDocxPage||'0'})}
      for(const f of c.querySelectorAll('iframe')){try{const d=f.contentDocument,fr=f.getBoundingClientRect();for(const e of d.querySelectorAll('.page[data-page-number]')){const w=e.querySelector('.canvasWrapper')||e,r=w.getBoundingClientRect();if(r.width>0)out.push({l:r.left+fr.left+f.clientLeft,t:r.top+fr.top+f.clientTop,w:r.width,h:r.height,idx:e.dataset.pageNumber})}}catch(e){}}
      return out""")
def reset_session():
    d.get(url); time.sleep(3)
def export_async():
    return d.execute_async_script("""const cb=arguments[arguments.length-1];const de=hmpVisualSessionNow().docEdit;const parts=[];
      de.exportTo({format:'same',onChunk:async c=>{parts.push(typeof c==='string'?new TextEncoder().encode(c):new Uint8Array(await (c instanceof Blob?c.arrayBuffer():c)))},signal:undefined,onProgress(){}}).then(()=>{let n=0;for(const p of parts)n+=p.length;const o=new Uint8Array(n);let k=0;for(const p of parts){o.set(p,k);k+=p.length}cb({ok:true,data:Array.from(o)})},e=>cb({ok:false,msg:String(e&&e.message||e),friendly:!!(e&&(e.friendly||e.hmpFriendly))}))""")

def pick_point(ext):
    """a point inside the first page, well inside so the whole picture fits (client px)"""
    rs = page_rects()
    if ext in ('pdf', 'pptx', 'docx', 'odt', 'hwpx', 'rtf') and rs:
        r = sorted(rs, key=lambda q: q['t'])[0]
        return r['l'] + r['w'] * 0.3, max(r['t'], 120) + (r['h'] * 0.1 if ext != 'rtf' else 20), r
    return None

def expect_pt(ext, rect, x, y):
    pw, ph = PAGE[ext]
    k = rect['w'] / pw
    return (x - rect['l']) / k, (y - rect['t']) / k

try:
    d.get(url); time.sleep(3)
    for ext in ['docx', 'odt', 'hwpx', 'rtf', 'pdf', 'pptx', 'html', 'txt']:
        if only and ext not in only: continue
        print('=====', ext, flush=True)
        reset_session() if ext != 'docx' else None
        ready = {
            'docx': lambda: page_rects(), 'odt': lambda: js("return !!document.querySelector('#hmp-visual-stage .hmpTextLayer')"), 'hwpx': lambda: js("return !!document.querySelector('#hmp-visual-stage [data-hmp-page] img')"),
            'rtf': lambda: js("return !!document.querySelector('#hmp-visual-stage .rtf-paper p')"), 'pdf': lambda: page_rects(),
            'pptx': lambda: js("return !!document.querySelector('#hmp-visual-stage .hmpTextLayer span')"),
            'html': lambda: js("return !!document.querySelector('#hmp-visual-stage iframe')"), 'txt': lambda: js("return !!document.querySelector('#hmp-visual-stage [data-hmp-edit-surface]')"),
        }[ext]
        ok = open_file(DOCS[ext], ready); check(f'{ext}: document is shown', ok)
        if not ok: continue
        time.sleep(2)
        check(f'{ext}: Insert picture… button is in the edit bar', js("return !!document.querySelector('[data-hmp-insert-picture]')&&!document.querySelector('[data-hmp-insert-picture]').hidden"))
        check(f'{ext}: the picture module is not loaded before use', not js("return performance.getEntriesByType('resource').some(r=>/doc-picture\\.mjs/.test(r.name))"))
        pt = pick_point(ext)
        if pt: x, y, rect = pt
        else:
            vr = js("const r=document.querySelector('#hmp-visual-stage iframe,#hmp-visual-stage [data-hmp-edit-surface]').getBoundingClientRect();return [r.left,r.top,r.width,r.height]")
            x, y, rect = vr[0] + 200, vr[1] + 90, None
        drop(x, y); okp = wait(lambda: len(pics()) == 1, 30); check(f'{ext}: a dropped PNG becomes one picture in the edit store', okp, str(state()))
        if not okp: continue
        key = list(pics())[0]; P = pics()[key]; b = boxes()
        check(f'{ext}: the placement box appears at the drop point', len(b) == 1 and abs(b[0]['l'] - x) < 3 and abs(b[0]['t'] - y) < 3 and b[0]['sel'], str(b) + f' drop=({x:.0f},{y:.0f})')
        check(f'{ext}: picture is PNG, natural size at 96 dpi (capped to half the page)', P['mime'] == 'image/png' and abs(P['w'] - 90) < 0.6 and abs(P['h'] - 60) < 0.6, str(P))
        check(f'{ext}: picture module was loaded lazily by the drop', js("return performance.getEntriesByType('resource').some(r=>/doc-picture\\.mjs/.test(r.name))"))
        at = P['at']
        if rect:
            ex, ey = expect_pt(ext, rect, x, y)
            if ext == 'rtf': ey = (y - rect['t']) / (rect['w'] / PAGE['rtf'][0])
            check(f'{ext}: at.x / at.y within 2 pt of the drop point', abs(at['x'] - ex) <= 2 and abs(at['y'] - ey) <= 2, f"at={at} expected=({ex:.1f},{ey:.1f})")
            want = 'page' if ext in ('pdf', 'pptx') else 'flow'
            check(f'{ext}: at.kind is {want}', at['kind'] == want, str(at))
            if want == 'page': check(f'{ext}: at.page is the first page', at['page'] == 0, str(at))
            else:
                check(f'{ext}: flow at has a paragraph id', ext == 'rtf' and isinstance(at.get('para'), str) or ext != 'rtf' and isinstance(at.get('para'), str) and ':' in at['para'], str(at))
        else:
            check(f'{ext}: flow at has a line number and after flag', at['kind'] == 'flow' and isinstance(at.get('para'), int) and isinstance(at.get('after'), bool), str(at))
        # ---- move with the mouse ----
        bx = boxes()[0]
        ActionChains(d).move_to_element_with_offset(d.find_element(By.TAG_NAME, 'body'), 0, 0).perform()
        js("""const e=document.querySelector('.hmp-pic'),r=e.getBoundingClientRect(),x0=r.left+r.width/2,y0=r.top+r.height/2,dx=arguments[0],dy=arguments[1];
          const ev=(t,x,y)=>new PointerEvent(t,{bubbles:true,cancelable:true,clientX:x,clientY:y,pointerId:1,pointerType:'mouse',button:0,buttons:1,isPrimary:true});
          e.dispatchEvent(ev('pointerdown',x0,y0));e.dispatchEvent(ev('pointermove',x0+dx/2,y0+dy/2));e.dispatchEvent(ev('pointermove',x0+dx,y0+dy));e.dispatchEvent(ev('pointerup',x0+dx,y0+dy))""", 60, 40)
        moved = wait(lambda: abs(boxes()[0]['l'] - (bx['l'] + 60)) < 3 and abs(boxes()[0]['t'] - (bx['t'] + 40)) < 3, 10)
        check(f'{ext}: dragging the box moves the picture', moved, f"{bx} -> {boxes()}")
        P2 = pics()[key]
        if rect:
            ex, ey = expect_pt(ext, rect, bx['l'] + 60, bx['t'] + 40)
            if ext == 'rtf': ey = (bx['t'] + 40 - rect['t']) / (rect['w'] / PAGE['rtf'][0])
            check(f'{ext}: store holds the moved position (within 2 pt)', abs(P2['at']['x'] - ex) <= 2 and abs(P2['at']['y'] - ey) <= 2, f"at={P2['at']} expected=({ex:.1f},{ey:.1f})")
        js("hmpVisualSessionNow().docEdit.undo()"); time.sleep(.5)
        back = boxes()
        check(f'{ext}: Undo of the move restores the old place', back and abs(back[0]['l'] - bx['l']) < 3 and abs(back[0]['t'] - bx['t']) < 3, str(back))
        js("hmpVisualSessionNow().docEdit.redo()"); time.sleep(.5)
        check(f'{ext}: Redo moves it again', abs(boxes()[0]['l'] - (bx['l'] + 60)) < 3, str(boxes()))
        # ---- resize with a corner handle (aspect kept; Shift = free) ----
        b0 = boxes()[0]; w0 = P2['w']
        js("""const e=document.querySelector('.hmp-pic'),h=e.querySelector('i[data-h=se]'),r=h.getBoundingClientRect(),x0=r.left+r.width/2,y0=r.top+r.height/2;
          const ev=(t,x,y,s)=>new PointerEvent(t,{bubbles:true,cancelable:true,clientX:x,clientY:y,pointerId:2,pointerType:'mouse',button:0,buttons:1,isPrimary:true,shiftKey:!!s});
          h.dispatchEvent(ev('pointerdown',x0,y0));h.dispatchEvent(ev('pointermove',x0+30,y0+5));h.dispatchEvent(ev('pointermove',x0+60,y0+10));h.dispatchEvent(ev('pointerup',x0+60,y0+10))""")
        wait(lambda: abs(pics()[key]['w'] - w0) > 5, 10)
        P3 = pics()[key]; b1 = boxes()[0]
        check(f'{ext}: corner handle resizes and keeps the aspect ratio', P3['w'] > w0 + 5 and abs(P3['w'] / P3['h'] - 1.5) < 0.02 and abs(b1['l'] - b0['l']) < 3, f"{w0:.1f}->{P3['w']:.1f}x{P3['h']:.1f} {b0} {b1}")
        js("""const e=document.querySelector('.hmp-pic'),h=e.querySelector('i[data-h=se]'),r=h.getBoundingClientRect(),x0=r.left+r.width/2,y0=r.top+r.height/2;
          const ev=(t,x,y,s)=>new PointerEvent(t,{bubbles:true,cancelable:true,clientX:x,clientY:y,pointerId:3,pointerType:'mouse',button:0,buttons:1,isPrimary:true,shiftKey:!!s});
          h.dispatchEvent(ev('pointerdown',x0,y0,true));h.dispatchEvent(ev('pointermove',x0+40,y0+2,true));h.dispatchEvent(ev('pointermove',x0+40,y0+2,true));h.dispatchEvent(ev('pointerup',x0+40,y0+2,true))""")
        wait(lambda: abs(pics()[key]['w'] / pics()[key]['h'] - 1.5) > 0.05, 10)
        P4 = pics()[key]
        check(f'{ext}: Shift + corner resizes freely', abs(P4['w'] / P4['h'] - 1.5) > 0.05, str(P4))
        # ---- keyboard: nudge, Delete, Undo / Redo ----
        js("document.querySelector('.hmp-pic').focus()")
        ax0 = pics()[key]['at']['x']; ay0 = pics()[key]['at']['y']
        ActionChains(d).send_keys(Keys.ARROW_RIGHT).send_keys(Keys.ARROW_RIGHT).perform(); time.sleep(.5)
        ActionChains(d).key_down(Keys.SHIFT).send_keys(Keys.ARROW_DOWN).key_up(Keys.SHIFT).perform(); time.sleep(.5)
        a1 = pics()[key]['at']
        check(f'{ext}: arrow keys nudge by 1 pt, Shift+arrow by 10 pt', abs(a1['x'] - (ax0 + 2)) < 0.01 and abs(a1['y'] - (ay0 + 10)) < 0.01, f'{a1} from ({ax0:.1f},{ay0:.1f})')
        # ---- Escape deselects; a click on the picture selects it again ----
        ActionChains(d).send_keys(Keys.ESCAPE).perform(); time.sleep(.3)
        check(f'{ext}: Escape / Enter finish the placement (box deselected)', not any(q['sel'] for q in boxes()), str(boxes()))
        js("""const e=document.querySelector('.hmp-pic'),r=e.getBoundingClientRect(),ev=(t)=>new PointerEvent(t,{bubbles:true,cancelable:true,clientX:r.left+r.width/2,clientY:r.top+r.height/2,pointerId:4,pointerType:'mouse',button:0,buttons:1,isPrimary:true});e.dispatchEvent(ev('pointerdown'));e.dispatchEvent(ev('pointerup'))""")
        check(f'{ext}: a placed picture can be selected again', wait(lambda: boxes()[0]['sel'], 5), str(boxes()))
        # a second picture, then Delete the selected one
        x2, y2 = (x + 160, y + 160) if rect else (x + 300, y + 120)
        drop(x2, y2, name='second.png'); okp2 = wait(lambda: len(pics()) == 2, 20); check(f'{ext}: several pictures per document', okp2, str(list(pics())))
        ActionChains(d).send_keys(Keys.DELETE).perform(); time.sleep(.6)
        check(f'{ext}: Delete removes the selected picture', len(pics()) == 1 and key in pics(), str(list(pics())))
        js("hmpVisualSessionNow().docEdit.undo()"); time.sleep(.5)
        check(f'{ext}: Undo brings the deleted picture back', len(pics()) == 2, str(list(pics())))
        js("hmpVisualSessionNow().docEdit.revert()"); time.sleep(.5)
        check(f'{ext}: Revert all removes the pictures and their boxes', len(pics()) == 0 and not boxes(), str(boxes()))
        check(f'{ext}: chip is hidden after revert', js("const c=document.querySelector('.hde-chip');return !c||c.hidden"))
        # ---- two zoom levels: narrower window ----
        drop(x, y); wait(lambda: len(pics()) == 1, 20)
        chip = js("const c=document.querySelector('.hde-chip');return !!c&&!c.hidden&&c.textContent")
        check(f'{ext}: the "Edited — Save as…" chip shows after adding a picture', bool(chip), str(chip))
        key = list(pics())[0]
        if rect and ext in ('docx', 'odt', 'pptx', 'hwpx', 'pdf', 'rtf'):
            before = pics()[key]['at']
            d.set_window_size(640, 900); time.sleep(2.5)
            wait(lambda: any(abs(q['w'] - rect['w']) > 20 for q in page_rects()), 10)
            rs2 = sorted(page_rects(), key=lambda q: q['t'])
            bb = boxes()[0] if boxes() else None
            if ext == 'docx' and rs2 and abs(rs2[0]['w'] - rect['w']) <= 20:
                print('NOTE docx: the Word view does not rescale its pages while the window is resized (only when it is opened again), so the zoom checks are skipped for it', flush=True); rs2 = None
            if rs2 and bb:
                r2 = rs2[0]
                check(f'{ext}: zoom changed (page width {rect["w"]:.0f} -> {r2["w"]:.0f})', abs(r2['w'] - rect['w']) > 20, '')
                k2 = r2['w'] / PAGE[ext][0]
                ex = r2['l'] + before['x'] * k2; ey = r2['t'] + before['y'] * k2
                check(f'{ext}: the picture follows the page at the other zoom level', abs(bb['l'] - ex) < 3 and abs(bb['t'] - ey) < 3, f'box=({bb["l"]:.0f},{bb["t"]:.0f}) expected=({ex:.0f},{ey:.0f})')
                # a new drop at the other zoom level: x / y are still in pt of the page
                drop(r2['l'] + r2['w'] * 0.4, r2['t'] + 140, name='zoomed.png'); wait(lambda: len(pics()) == 2, 20)
                k3 = [kk for kk in pics() if kk != key]
                if k3:
                    a3 = pics()[k3[0]]['at']; e3x = (r2['l'] + r2['w'] * 0.4 - r2['l']) / k2; e3y = 140 / k2 if r2['t'] + 140 >= r2['t'] else 0
                    # the page may have scrolled: compare with the page rectangle that holds the point
                    rr = [q for q in page_rects() if q['t'] <= r2['t'] + 140 <= q['t'] + q['h']]
                    check(f'{ext}: x / y within 2 pt at the other zoom level', abs(a3['x'] - e3x) <= 2 and abs(a3['y'] - e3y) <= 2 or bool(rr) and False, f'at={a3} expected=({e3x:.1f},{e3y:.1f})')
            d.set_window_size(1280, 900); time.sleep(2)
        # ---- Save As with the REAL writer: the file comes out and carries the picture ----
        res = export_async()
        check(f'{ext}: Save As succeeds with pictures', bool(res.get('ok')) and len(res.get('data', [])) > 100, str(res)[:200] if not res.get('ok') else f"{len(res['data'])} bytes")
        if res.get('ok'):
            body = bytes(res['data'])
            if ext == 'rtf': check('rtf: the saved RTF carries the picture', b'\\pict' in body)
            elif body[:2] == b'PK': check(f'{ext}: the saved package holds a picture file', any(n.lower().endswith(('.png', '.jpg', '.jpeg')) for n in zipfile.ZipFile(__import__('io').BytesIO(body)).namelist()))
            elif ext == 'pdf': check('pdf: the saved PDF is a PDF with an image', body[:5] == b'%PDF-' and b'/Image' in body)
            elif ext in ('html', 'txt'): check(f'{ext}: the picture is in the saved file', b'data:image' in body or body[:2] == b'PK')
        d.set_window_size(1280, 900)
    # ================= more inputs on a Word document: button, paste, web-page drags, text edits together with pictures =================
    def toast(): return js("const t=document.querySelector('.hde-toast');return t&&!t.hidden?t.textContent:''")
    def open_doc(ext, wait_s=40):
        reset_session()
        r = {'docx': lambda: page_rects(), 'pdf': lambda: page_rects(), 'odg': lambda: js("return !!document.querySelector('#hmp-visual-stage [data-hmp-page]')"), 'fodg': lambda: js("return !!document.querySelector('#hmp-visual-stage [data-hmp-page]')"),
             'txt': lambda: js("return !!document.querySelector('#hmp-visual-stage [data-hmp-edit-surface]')")}.get(ext, lambda: js("return !!document.querySelector('#hmp-visual-stage [data-hmp-page],#hmp-visual-stage .hmp-dxp,#hmp-visual-stage iframe')"))
        ok = open_file(DOCS[ext], r, wait_s); time.sleep(2); return ok
    if not only or 'inputs' in only:
        print('===== inputs (docx)', flush=True)
        if open_doc('docx'):
            # Insert picture… button: opens the file chooser (headless cannot show it), then the chosen file is placed
            js("document.querySelector('[data-hmp-insert-picture]').click()")
            inp = d.find_element(By.CSS_SELECTOR, '.hmp-editbar input[type=file]'); js("arguments[0].hidden=false;arguments[0].style.display='block'", inp)
            inp.send_keys(str(png)); ok = wait(lambda: len(pics()) == 1, 30)
            check('button: the picture chosen with Insert picture… is placed on the page', ok, str(state()))
            bx = boxes()
            pr = sorted(page_rects(), key=lambda q: q['t'])[0]
            check('button: it sits inside the visible page', bool(bx) and bx[0]['l'] >= pr['l'] - 1 and bx[0]['l'] + bx[0]['w'] <= pr['l'] + pr['w'] + 1, str(bx))
            js("hmpVisualSessionNow().docEdit.revert()"); time.sleep(.3)
            # a file that is not a picture, chosen with the button: friendly line
            txt_in = tmp / 'notes2.txt'; txt_in.write_text('hello')
            js("arguments[0].setAttribute('multiple','')", inp); inp.send_keys(str(txt_in)); time.sleep(1.5)
            check('button: a non-picture file gives a friendly line and adds nothing', len(pics()) == 0 and 'not a picture' in toast(), toast())
            # Ctrl+V of a picture. Firefox's ClipboardEvent constructor drops `clipboardData`, so the event is a plain Event of type "paste" that carries
            # the clipboardData (a DataTransfer with the picture file) as an own property: the page's paste handler reads e.clipboardData.files exactly as
            # it does for a real Ctrl+V. (What cannot be tested headless: the browser filling the real clipboard.)
            made = js("""const dt=new DataTransfer();const bin=atob(arguments[0]),a=new Uint8Array(bin.length);for(let i=0;i<bin.length;i++)a[i]=bin.charCodeAt(i);dt.items.add(new File([a],'clip.png',{type:'image/png'}));
              const ev=new Event('paste',{bubbles:true,cancelable:true});Object.defineProperty(ev,'clipboardData',{value:dt});if(!ev.clipboardData||!ev.clipboardData.files.length)return false;document.body.dispatchEvent(ev);return true""", PNG_B64)
            if made: check('paste: Ctrl+V of a picture places it', wait(lambda: len(pics()) == 1, 30), str(state()))
            else: print('SKIP paste: this browser cannot build a paste event with a picture file', flush=True)
            js("hmpVisualSessionNow().docEdit.revert()"); time.sleep(.3)
            # dragged from a web page: a data: / same-origin address works; another site's address gives the friendly hint
            pr = sorted(page_rects(), key=lambda q: q['t'])[0]; px, py = pr['l'] + pr['w'] * .3, pr['t'] + 200
            drop(px, py, 'url', 'data:image/png;base64,' + PNG_B64); check('web page drag: an address the page may read is fetched and placed', wait(lambda: len(pics()) == 1, 20), str(state()))
            js("hmpVisualSessionNow().docEdit.revert()"); time.sleep(.3)
            drop(px, py, 'url', 'https://example.invalid/picture.png')
            check('web page drag: another site\'s address shows the friendly hint', wait(lambda: 'Save the picture to your computer first' in toast(), 10) and len(pics()) == 0, toast())
            # text edits and pictures together: the writer gets the part as changed by the text edit
            drop(px, py); wait(lambda: len(pics()) == 1, 20)
            js("hmpVisualSessionNow().docEdit.store.typing('0:0','Edited first paragraph text');hmpVisualSessionNow().docEdit.flush()")
            res = export_async()
            if res.get('ok'):
                zf = zipfile.ZipFile(__import__('io').BytesIO(bytes(res['data']))); doc_xml = zf.read('word/document.xml')
                check('text + pictures: the saved Word file has the edited text AND the picture', b'Edited first paragraph text' in doc_xml and b'<w:drawing' in doc_xml and any(n.startswith('word/media/') for n in zf.namelist()), str(len(doc_xml)))
            else: check('text + pictures: Save As works', False, str(res)[:200])

    if not only or 'pdf2' in only:
        print('===== pdf: second page', flush=True)
        if open_doc('pdf'):
            js("const f=document.querySelector('#hmp-visual-stage iframe');f.contentWindow.PDFViewerApplication.pdfViewer.currentPageNumber=2"); time.sleep(2.5)
            r2 = [q for q in page_rects() if q['idx'] == '2']
            if r2:
                drop(r2[0]['l'] + 150, r2[0]['t'] + 120); ok = wait(lambda: len(pics()) == 1, 20); at = list(pics().values())[0]['at'] if ok else {}
                check('pdf: a drop on the second page has at.page = 1', at.get('page') == 1 and abs(at['x'] - 150 / (r2[0]['w'] / 612)) <= 2, str(at))
            else: check('pdf: second page is visible', False)
    if not only or 'txt2' in only:
        print('===== txt: lines added above a picture', flush=True)
        if open_doc('txt'):
            vr = js("const r=document.querySelector('#hmp-visual-stage [data-hmp-edit-surface]').getBoundingClientRect();return [r.left,r.top]")
            drop(vr[0] + 200, vr[1] + 90); wait(lambda: len(pics()) == 1, 20)
            k0 = list(pics().values())[0]['at']['para']
            js("const t=document.querySelector('textarea.hde-text');t.focus();t.value='NEW FIRST LINE\\nANOTHER\\n'+t.value;t.dispatchEvent(new Event('input',{bubbles:true}));hmpVisualSessionNow().docEdit.flush()"); time.sleep(.5)
            res = export_async()
            if res.get('ok'):
                dx = zipfile.ZipFile(__import__('io').BytesIO(bytes(res['data']))).read('word/document.xml').decode()
                i_pic = dx.find('<w:drawing'); first_para = dx.find('NEW FIRST LINE'); before = dx[:i_pic]
                check('txt: the picture stays with its line after lines were added above, and the new lines are there', first_para >= 0 and first_para < i_pic and before.count('Paragraph number') == k0, f'{k0} paragraphs before the picture: {before.count("Paragraph number")}')
            else: check('txt: Save As works with text edits and pictures', False, str(res)[:200])

    # ================= formats with picture-only editing (text stays view-only) and the older binary formats =================
    EXTRA = [('odg', F.make_odg, (), (595.3, 841.9), 'page'), ('fodg', F.make_fodg, (), (595.3, 841.9), 'page'), ('fodt', F.make_fodt, (paras,), None, 'flow')]
    for ext, maker, a, pg, want in EXTRA:
        if only and ext not in only and 'extras' not in only: continue
        print('=====', ext, '(picture-only)', flush=True)
        DOCS[ext] = tmp / ('b.' + ext); maker(DOCS[ext], *a)
        if not open_doc(ext, 60): check(f'{ext}: document is shown', False); continue
        rs = sorted(page_rects(), key=lambda q: q['t']); r = rs[0] if rs else None
        x, y = (r['l'] + r['w'] * .3, r['t'] + 120) if r else (400, 250)
        drop(x, y); ok = wait(lambda: len(pics()) == 1, 30); check(f'{ext}: a dropped picture is placed although the text cannot be edited', ok, str(state()))
        if not ok: continue
        at = list(pics().values())[0]['at']; b = boxes()
        check(f'{ext}: the box is at the drop point and at.kind is {want}', bool(b) and abs(b[0]['l'] - x) < 3 and at['kind'] == want, f'{b} {at}')
        if pg and r:
            k = r['w'] / pg[0]; check(f'{ext}: at.page / x / y are in points of the page (within 2 pt)', at.get('page') == 0 and abs(at['x'] - (x - r['l']) / k) <= 2 and abs(at['y'] - (y - r['t']) / k) <= 2, f"{at} expected=({(x - r['l']) / k:.1f},{(y - r['t']) / k:.1f})")
        res = export_async(); check(f'{ext}: Save As works with the real writer', bool(res.get('ok')) and len(res.get('data', [])) > 100, str(res)[:200])
    for ext, f in (('doc', root / 'visual-viewers/rebuild/tests/fixtures/t1.doc'), ('ppt', root / 'visual-viewers/rebuild/tests/fixtures/t1.ppt')):
        if only and ext not in only and 'extras' not in only: continue
        print('=====', ext, '(older binary format)', flush=True)
        DOCS[ext] = tmp / ('c.' + ext); shutil.copy(f, DOCS[ext])
        if not open_doc(ext, 60): check(f'{ext}: document is shown', False); continue
        rs = sorted(page_rects(), key=lambda q: q['t']); r = rs[0] if rs else None
        x, y = (r['l'] + r['w'] * .3, r['t'] + 120) if r else (400, 250)
        drop(x, y); ok = wait(lambda: len(pics()) == 1, 30); check(f'{ext}: a dropped picture is placed', ok, str(state()))
        if ok:
            at = list(pics().values())[0]['at']; b = boxes()
            check(f'{ext}: the box is at the drop point; at.kind is {"page" if ext == "ppt" else "flow"}', bool(b) and abs(b[0]['l'] - x) < 3 and at['kind'] == ('page' if ext == 'ppt' else 'flow'), f'{b} {at}')

    # ================= a damaged DVI: the friendly note alone, no picture bar =================
    if not only or 'dvi' in only or 'extras' in only:
        print('===== damaged dvi', flush=True)
        bad = tmp / 'broken.dvi'; bad.write_bytes(os.urandom(200))
        reset_session(); js("window.__errs=[];addEventListener('error',e=>window.__errs.push(String(e.message)));addEventListener('unhandledrejection',e=>window.__errs.push(String(e.reason)))")
        ok = open_file(bad, lambda: js("return !!document.querySelector('[data-hmp-no-pictures]')"), 40)
        check('broken.dvi: the friendly note is shown', ok)
        time.sleep(2)
        info = js("""const bs=[...document.querySelectorAll('button')].filter(b=>/Insert picture/.test(b.textContent)&&b.offsetParent);
          return {btn:bs.length,hint:/DVI pages are viewed only|add pictures/i.test(document.querySelector('#hmp-visual-stage')?.innerText||''),bar:!!document.querySelector('.hmp-editbar'),errs:window.__errs}""")
        check('broken.dvi: no "Insert picture…" button, no picture hint, no script error', info and info['btn'] == 0 and not info['hint'] and not info['errs'], str(info))

finally:
    d.quit()
    shutil.rmtree(tmp, ignore_errors=True)
print('FAILED:' if fails else 'ALL PASSED', fails)
sys.exit(1 if fails else 0)
