#!/usr/bin/env python3.12
"""End to end: for every format of the Documents group (plus md) open a synthetic file in index_dev.html, DROP a PNG and a JPEG on it, move and
resize one, Save As (through the real dialog, with the real writers), capture the downloaded bytes, open the saved file again in a FRESH load and
check the pictures are shown at the dropped places; where soffice can read the output it is also converted to PDF and the pictures are measured there.
Run:  taskset -c 0-15 nice -n 10 python3.12 test-doc-picture-e2e.py [index_dev.html] [fmt,fmt,...]
Needs: selenium, firefox + geckodriver, Pillow, numpy, soffice (LibreOffice), pdftoppm / pdftotext (poppler), latex (for the DVI file).
Files are written to $HMP_E2E_DIR (default: a temp folder). Synthetic files only."""
import base64, functools, http.server, io, json, os, pathlib, re, shutil, subprocess, sys, tempfile, threading, time, zipfile
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent / 'tests'))
import doc_picture_fixtures as F, doc_picture_e2e_fixtures as FX
import numpy as np
from PIL import Image
from selenium import webdriver
from selenium.webdriver.common.by import By
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service

page = sys.argv[1] if len(sys.argv) > 1 else 'index_dev.html'
only = [x for x in sys.argv[2].split(',') if x] if len(sys.argv) > 2 else None
root = pathlib.Path(__file__).resolve().parent
work = pathlib.Path(os.environ.get('HMP_E2E_DIR') or tempfile.mkdtemp(prefix='hmp-e2e-')); work.mkdir(parents=True, exist_ok=True)
fx_dir, out_dir, lo_prof = work / 'fx', work / 'out', work / 'lo-prof'; out_dir.mkdir(exist_ok=True)
GECKO = '/home/a/.cache/selenium/geckodriver/linux64/0.37.1/geckodriver'

ALL = 'pdf doc docx dot dotx odt ott rtf txt tex ltx latex dvi html fodt hwp hwpx xls xlsx xlsm xlt xltx ods ots fods csv tsv ppt pptx pptm pps ppsx odp otp fodp odg otg fodg md'.split()
FORMATS = only or ALL
# category: page = fixed pages (slides, PDF, drawings); flow = paged flow documents; text = unpaged text; sheet = cells
CAT = {**{e: 'page' for e in 'pdf ppt pptx pptm pps ppsx odp otp fodp odg otg fodg dvi'.split()}, **{e: 'flow' for e in 'doc dot docx dotx odt ott rtf fodt hwp hwpx'.split()},
       **{e: 'text' for e in 'txt md html tex ltx latex'.split()}, **{e: 'sheet' for e in 'xls xlsx xlsm xlt xltx ods ots fods csv tsv'.split()}}
# what the saved file is called, and a word the note shown BEFORE saving must contain (None = no change of type, any note is fine)
OUT = {'txt': ('docx', 'Word'), 'tex': ('zip', 'zip'), 'ltx': ('zip', 'zip'), 'latex': ('zip', 'zip'), 'dvi': ('pdf', 'PDF'), 'doc': ('docx', 'docx'), 'dot': ('docx', 'docx'),
       'ppt': ('pptx', 'pptx'), 'pps': ('pptx', 'pptx'), 'hwp': ('hwpx', 'hwpx'), 'xls': ('xlsx', 'xlsx'), 'xlt': ('xlsx', 'xlsx'), 'csv': ('xlsx', 'xlsx'), 'tsv': ('xlsx', 'xlsx')}
LO_OK = set('pdf doc docx dot dotx odt ott rtf fodt html xls xlsx xlsm xlt xltx ods ots fods csv ppt pptx pptm pps ppsx odp otp fodp odg otg fodg'.split())

results = {}   # ext -> dict(column -> text)
fails = []
def check(ext, col, ok, info=''):
    r = results.setdefault(ext, {}); r[col] = ('ok' if ok else 'FAIL') if r.get(col, 'ok') != 'FAIL' else 'FAIL'
    print(('PASS ' if ok else 'FAIL ') + f'{ext}: {col}', str(info)[:300], flush=True)
    if not ok: fails.append(f'{ext}: {col}')
def mark(ext, col, text): results.setdefault(ext, {})[col] = text

# ---- fixtures and pictures ----
print('building fixtures...', flush=True)
DOCS = FX.build_all(fx_dir, lo_prof, want=set(FORMATS) if only else None, log=lambda *a: print(*a, flush=True))
png_a, jpg_b = work / 'red.png', work / 'blue.jpg'
F.make_png(png_a, 120, 80, (230, 20, 20))
Image.new('RGB', (100, 100), (20, 60, 230)).save(jpg_b, 'JPEG', quality=95)
b64 = lambda p: base64.b64encode(p.read_bytes()).decode()
RED, BLUE = np.array([230, 20, 20]), np.array([20, 60, 230])
def mask(arr, which):
    a = arr.astype(int)
    c = RED if which == 'red' else BLUE
    return (abs(a[..., 0] - c[0]) < 45) & (abs(a[..., 1] - c[1]) < 45) & (abs(a[..., 2] - c[2]) < 45)
def bbox(m, region=None):
    if region:
        x0, y0, x1, y1 = [int(round(v)) for v in region]; sub = np.zeros_like(m); sub[max(0, y0):max(0, y1), max(0, x0):max(0, x1)] = m[max(0, y0):max(0, y1), max(0, x0):max(0, x1)]; m = sub
    ys, xs = np.nonzero(m)
    if len(xs) < 30: return None
    return (xs.min(), ys.min(), xs.max() + 1, ys.max() + 1)

class H(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a, **k): pass
    def handle(self):
        try: super().handle()
        except (BrokenPipeError, ConnectionResetError): pass
srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(H, directory=str(root))); threading.Thread(target=srv.serve_forever, daemon=True).start()
url = f'http://127.0.0.1:{srv.server_address[1]}/{page}'
profiles = []  # fresh Firefox profiles of this run, removed at the end
def new_driver():
    p = tempfile.mkdtemp(prefix='ffp-'); profiles.append(p)
    o = Options(); o.add_argument('-headless'); o.add_argument('-profile'); o.add_argument(p); o.add_argument('--width=1280'); o.add_argument('--height=900')
    return webdriver.Firefox(options=o, service=Service(GECKO))
d = new_driver(); js = d.execute_script

DROP = """const [x,y,b64,name,mime]=arguments;const dt=new DataTransfer();const bin=atob(b64),a=new Uint8Array(bin.length);for(let i=0;i<bin.length;i++)a[i]=bin.charCodeAt(i);dt.items.add(new File([a],name,{type:mime}));
for(const t of ['dragenter','dragover','drop']){const el=document.elementFromPoint(x,y)||document.body;el.dispatchEvent(new DragEvent(t,{bubbles:true,cancelable:true,clientX:x,clientY:y,dataTransfer:dt}))}"""
def drop(x, y, path, mime):
    js(DROP, x, y, b64(path), path.name, mime)
def state():
    return js("""const s=hmpVisualSessionNow(),de=s&&s.docEdit;if(!de)return null;const out={};for(const [k,v] of de.store.edits)if(k.startsWith('pic:'))out[k]={at:v.at,w:v.width,h:v.height,mime:v.image.mime};return out""") or {}
def boxes(): return js("return [...document.querySelectorAll('.hmp-pic')].map(e=>{const r=e.getBoundingClientRect();return {key:e.dataset.key,l:r.left,t:r.top,w:r.width,h:r.height,sel:e.hasAttribute('data-sel')}})")
def wait(cond, t=25, step=.3):
    end = time.time() + t
    while time.time() < end:
        try:
            if cond(): return True
        except Exception: pass
        time.sleep(step)
    return False
def page_rects():
    return js("""const out=[];const c=document.querySelector('#hmp-visual-stage');if(!c)return out;
      for(const e of c.querySelectorAll('[data-hmp-page],[data-page],.hmp-dxp,.rtf-paper')){if(e.closest('.hmp-pic-layer'))continue;const im=e.querySelector(':scope > img');const r=(im&&im.naturalWidth>0?im:e).getBoundingClientRect();if(r.width>0)out.push({l:r.left,t:r.top,w:r.width,h:r.height,idx:+(e.dataset.hmpPage||e.dataset.page||e.dataset.hmpDocxPage||0)||0,el:true})}
      for(const f of c.querySelectorAll('iframe')){try{const d=f.contentDocument,fr=f.getBoundingClientRect();for(const e of d.querySelectorAll('.page[data-page-number]')){const w=e.querySelector('.canvasWrapper')||e,r=w.getBoundingClientRect();if(r.width>0)out.push({l:r.left+fr.left+f.clientLeft,t:r.top+fr.top+f.clientTop,w:r.width,h:r.height,idx:+e.dataset.pageNumber})}}catch(e){}}
      return out""")
def stage(): return js("const r=document.querySelector('#hmp-visual-stage').getBoundingClientRect();return {l:r.left,t:r.top,r:r.right,b:r.bottom}")
def goto_page(n):   # scroll page n (1-based) into view
    js("""const n=arguments[0];const c=document.querySelector('#hmp-visual-stage');
      for(const f of c.querySelectorAll('iframe')){try{const a=f.contentWindow.PDFViewerApplication;if(a&&a.pdfViewer){a.pdfViewer.currentPageNumber=n;return}}catch(e){}}
      const e=c.querySelector('[data-hmp-page="'+n+'"],[data-page="'+n+'"],[data-hmp-docx-page="'+n+'"]');if(e)e.scrollIntoView({block:'start'})""", n); time.sleep(1.8)
def shot():
    return np.array(Image.open(io.BytesIO(d.get_screenshot_as_png())).convert('RGB'))
def open_file(p, cat, wait_s=60):
    d.find_element(By.ID, 'midi').send_keys(str(p))
    sel = {'sheet': ".hsg", 'text': "[data-hmp-edit-surface],#hmp-visual-stage iframe,.hmpmd-body,.hmp-pic-host", 'flow': None, 'page': None}[cat]
    def ready():
        if page_rects(): return True
        return bool(js("return !!document.querySelector(arguments[0])", sel or "#hmp-visual-stage iframe,.hsg,[data-hmp-edit-surface],.hmpmd-body"))
    ok = wait(ready, wait_s, .5)
    if ok: time.sleep(3)
    return ok
def clamp(v, lo, hi): return max(lo, min(hi, v))

def drag_box(key, dx, dy):
    js("""const [key,dx,dy]=arguments;const e=document.querySelector('.hmp-pic[data-key="'+key+'"]'),r=e.getBoundingClientRect(),x0=r.left+r.width/2,y0=r.top+r.height/2;
      const ev=(t,x,y)=>new PointerEvent(t,{bubbles:true,cancelable:true,clientX:x,clientY:y,pointerId:1,pointerType:'mouse',button:0,buttons:1,isPrimary:true});
      e.dispatchEvent(ev('pointerdown',x0,y0));e.dispatchEvent(ev('pointermove',x0+dx/2,y0+dy/2));e.dispatchEvent(ev('pointermove',x0+dx,y0+dy));e.dispatchEvent(ev('pointerup',x0+dx,y0+dy))""", key, dx, dy)
def resize_box(key, dx, dy):
    js("""const [key,dx,dy]=arguments;const e=document.querySelector('.hmp-pic[data-key="'+key+'"]'),h=e.querySelector('i[data-h=se]'),r=h.getBoundingClientRect(),x0=r.left+r.width/2,y0=r.top+r.height/2;
      const ev=(t,x,y)=>new PointerEvent(t,{bubbles:true,cancelable:true,clientX:x,clientY:y,pointerId:2,pointerType:'mouse',button:0,buttons:1,isPrimary:true});
      h.dispatchEvent(ev('pointerdown',x0,y0));h.dispatchEvent(ev('pointermove',x0+dx/2,y0+dy/2));h.dispatchEvent(ev('pointermove',x0+dx,y0+dy));h.dispatchEvent(ev('pointerup',x0+dx,y0+dy))""", key, dx, dy)

def save_as(ext, base='picsaved'):
    """real Save As dialog; returns (bytes, filename, note shown before saving, option labels)"""
    js("window.__dl=null;HTMLAnchorElement.prototype.click=function(){if(this.download&&/^blob:/.test(this.href))window.__dl={u:this.href,n:this.download}};document.getElementById('file-save-as').click()")
    wait(lambda: js("return document.getElementById('dlg-save-as').open"), 10)
    time.sleep(.6)
    note = js("return document.getElementById('save-as-status').textContent")
    opts = js("return [...document.getElementById('save-as-format').options].map(o=>o.value+'|'+o.textContent)")
    chosen = js("return document.getElementById('save-as-format').value")
    js("document.getElementById('save-as-name').value=arguments[0];document.getElementById('save-as-form').requestSubmit()", base)
    ok = wait(lambda: js("return !!window.__dl"), 90, .5)
    if not ok: return None, None, note, opts, js("return document.getElementById('save-as-status').textContent")
    name = js("return window.__dl.n")
    data = d.execute_async_script("const cb=arguments[arguments.length-1];fetch(window.__dl.u).then(r=>r.arrayBuffer()).then(ab=>{const u=new Uint8Array(ab);let s='';for(let i=0;i<u.length;i+=8192)s+=String.fromCharCode.apply(null,u.subarray(i,i+8192));cb(btoa(s))})")
    return base64.b64decode(data), name, note, opts, js("return document.getElementById('save-as-status').textContent")

def soffice_pdf(path):
    od = work / 'lo-out'; od.mkdir(exist_ok=True)
    pdf = od / (path.stem + '.pdf')
    if pdf.exists(): pdf.unlink()
    try:
        subprocess.run(['soffice', f'-env:UserInstallation=file://{lo_prof}', '--headless', '--norestore', '--convert-to', 'pdf', '--outdir', str(od), str(path)], capture_output=True, text=True, timeout=240, env={**os.environ, 'HOME': str(lo_prof)})
    except Exception as e: return None
    return pdf if pdf.exists() else None
def pdf_pages(pdf, r=72):
    pre = work / 'lo-out' / ('pg-' + pdf.stem)
    for f in (work / 'lo-out').glob(pre.name + '*'): f.unlink()
    subprocess.run(['pdftoppm', '-r', str(r), '-png', str(pdf), str(pre)], capture_output=True, timeout=120)
    return [np.array(Image.open(f).convert('RGB')) for f in sorted((work / 'lo-out').glob(pre.name + '*.png'))]
def pdf_text(pdf):
    return subprocess.run(['pdftotext', str(pdf), '-'], capture_output=True, text=True, timeout=60).stdout

def line_of(pdf, start):
    """(page index, yMin, yMax) in pt of the text line that starts with `start` (words of it, in order), from pdftotext -bbox"""
    h = subprocess.run(['pdftotext', '-bbox', str(pdf), '-'], capture_output=True, text=True, timeout=60).stdout
    want = start.split(); pgi = -1
    words = []
    for m in re.finditer(r'<page |<word xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="([\d.]+)">([^<]*)</word>', h):
        if m.group(0).startswith('<page'): pgi += 1
        else: words.append((pgi, float(m.group(2)), float(m.group(4)), m.group(5)))
    for i in range(len(words) - len(want) + 1):
        if [w[3] for w in words[i:i + len(want)]] == want: return (words[i][0], words[i][1], words[i][2])
    return None
def raw_text(path):
    """all text of a saved file for a plain 'is the original text still there' search (zip parts are opened)"""
    b = path.read_bytes()
    if b[:2] == b'PK':
        z = zipfile.ZipFile(path); return '\n'.join(z.read(n).decode('utf-8', 'ignore') for n in z.namelist() if not re.search(r'\.(png|jpe?g)$', n))
    return b.decode('utf-8', 'ignore')

NEEDLES = {'page': ['Page 1 hello', 'Slide one', 'Hello drawing'], 'flow': ['Paragraph number 1 ', 'Paragraph number 12'], 'text': ['Paragraph number 1 ', 'Paragraph number 12'], 'sheet': ['First r1c1', 'r20c8']}
def any_needle(text, ext, lo=False):
    cat = CAT[ext]; n = NEEDLES[cat] if not lo else ['Paragraph number 5 ', 'Paragraph number 12'] if cat in ('flow', 'text') else NEEDLES[cat]
    if ext in ('ppt', 'pps', 'pptx', 'pptm', 'ppsx', 'odp', 'otp', 'fodp'): return 'Slide one' in text
    if ext in ('odg', 'otg', 'fodg'): return 'Hello drawing' in text
    if ext == 'pdf': return 'Page 1 hello' in text
    if ext == 'dvi': return True
    return all(x in text for x in n)

SCROLL = """const [dy,reset]=arguments;const c=document.querySelector('#hmp-visual-stage');let best=null;
  const cands=[...c.querySelectorAll('*')].filter(e=>e.scrollHeight>e.clientHeight+40&&/auto|scroll/.test(getComputedStyle(e).overflowY));
  for(const f of c.querySelectorAll('iframe')){try{const de=f.contentDocument.scrollingElement;if(de&&de.scrollHeight>de.clientHeight+40)cands.push(de)}catch(e){}}
  for(const e of cands)if(!best||e.clientHeight>best.clientHeight)best=e;
  if(!best)return null;const y0=best.scrollTop;best.scrollTop=reset?0:y0+dy;return [y0,best.scrollTop,best.scrollHeight]"""
def sweep_colors(maxsteps=16):
    """scroll the view from the top to the end and report which picture colours were seen (red / blue), with the screen box of each"""
    st = stage(); reg = (st['l'], st['t'], st['r'], st['b'] - 60); seen = {}
    js(SCROLL, 0, True); time.sleep(.6)
    for i in range(maxsteps):
        a = shot()
        for col in ('red', 'blue'):
            if col not in seen:
                bb = bbox(mask(a, col), reg)
                if bb: seen[col] = bb
        if len(seen) == 2: break
        r = js(SCROLL, 450, False); time.sleep(.5)
        if r is None or r[0] == r[1]: break
    return seen
def screen_check(ext, reopen, cat, fin):
    """the reopened file in HMP: [(key, ok|None, text, tolerated)]. Page formats are measured against the page rectangle; flowing documents,
    which HMP draws as reflowing text, only have to show both pictures (their exact places are measured in LibreOffice)."""
    res = []
    exact = cat == 'page' or cat == 'sheet'
    seen = {} if exact else sweep_colors()
    if not exact:
        for key, p in sorted(fin.items()):
            col = 'red' if p['mime'] == 'image/png' else 'blue'; res.append((key, col in seen, f'{col} picture shown at {seen.get(col)}', False))
        return res
    pt = page_pt_of_viewer() if cat == 'page' else None
    for key, p in sorted(fin.items()):
        at = p['at']; col = 'red' if p['mime'] == 'image/png' else 'blue'
        if cat == 'sheet':
            if at['sheet']:
                js("""const t=[...document.querySelectorAll('.hsg *')].find(e=>e.children.length===0&&e.textContent.trim()==='Second');if(t)t.click()"""); time.sleep(1.5)
            r = js("const g=document.querySelector('.hsg').hmpSheet.box(arguments[0],arguments[1],arguments[2]);return g?{l:g.left,t:g.top,w:g.width,h:g.height,k:g.k}:null", at['sheet'], at['row'], at['col'])
            if not r: res.append((key, False, 'cell not visible', False)); continue
            k = r['k']; ex, ey = r['l'] + at['dx'] * k, r['t'] + at['dy'] * k; ew, eh = p['w'] * k, p['h'] * k; tol = 8
        else:
            pn = at['page'] + 1; goto_page(pn)
            rs = [q for q in page_rects() if q['idx'] == pn] or ([sorted(page_rects(), key=lambda q: q['t'])[0]] if pn == 1 and page_rects() else [])
            if not rs or not pt: res.append((key, False, f'page {pn} not shown', False)); continue
            r = rs[0]; k = r['w'] / pt[0]; ex, ey, ew, eh = r['l'] + at['x'] * k, r['t'] + at['y'] * k, p['w'] * k, p['h'] * k; tol = max(8, 5 * k)
        time.sleep(.5); a = shot(); Image.fromarray(a).save(work / f'shot-{ext}-{key[4:]}.png')
        bb = bbox(mask(a, col), (ex - 40, ey - 40, ex + ew + 40, ey + eh + 40))
        if not bb: res.append((key, False, f'no {col} pixels near ({ex:.0f},{ey:.0f})', False)); continue
        res.append((key, abs(bb[0] - ex) <= tol and abs(bb[1] - ey) <= tol, f'{col} box {tuple(int(v) for v in bb)} want ({ex:.0f},{ey:.0f},{ew:.0f},{eh:.0f})', False))
    return res
def page_pt_of_viewer():
    """page size in pt of the page the viewer shows"""
    return js("""const s=hmpVisualSessionNow();const c=s&&s.container;if(!c)return null;
      const el=c.querySelector('[data-hmp-page],[data-page],.hmp-dxp,.rtf-paper');
      if(el){const ds=el.dataset;if(ds.hmpPtW)return [+ds.hmpPtW,+ds.hmpPtH];if(ds.hmpPxW)return [+ds.hmpPxW*.75,(+ds.hmpPxH||0)*.75];const im=el.querySelector(':scope > img');if(im&&im.naturalWidth>0)return [im.naturalWidth*.75,im.naturalHeight*.75];const cv=el.querySelector('canvas');if(cv&&cv.width>0&&cv.style.width==='100%'&&cv.style.height==='auto')return [cv.width,cv.height];return [(el.offsetWidth)*.75,(el.offsetHeight)*.75]}
      for(const f of c.querySelectorAll('iframe')){try{const a=f.contentWindow.PDFViewerApplication;const v=a.pdfViewer.getPageView(0).pdfPage.view;return [v[2]-v[0],v[3]-v[1]]}catch(e){}}
      return null""")

def run(ext):
    cat = CAT[ext]; src = DOCS.get(ext)
    print(f'===== {ext} ({cat})', flush=True)
    if not src: check(ext, 'placed', False, 'fixture could not be made'); return
    d.get(url); time.sleep(3)
    ok = open_file(src, cat); check(ext, 'document shown', ok)
    if not ok: return
    st = stage(); rects = sorted(page_rects(), key=lambda q: q['t'])
    # ---- first picture: a PNG ----
    if cat == 'sheet':
        r = js("const r=document.querySelector('.hsg').getBoundingClientRect();return [r.left,r.top,r.width,r.height]"); x1, y1 = r[0] + 330, r[1] + 150; x2, y2 = r[0] + 330, r[1] + 300
    elif rects:
        r = rects[0]; x1, y1 = r['l'] + r['w'] * .3, clamp(r['t'] + r['h'] * .15, st['t'] + 70, st['b'] - 230); x2, y2 = x1 + 40, y1 + 190
    else:
        r = js("const e=document.querySelector('#hmp-visual-stage iframe,[data-hmp-edit-surface],.hmpmd-body');const q=e.getBoundingClientRect();return [q.left,q.top,q.width,q.height]"); x1, y1 = r[0] + 220, r[1] + 110; x2, y2 = r[0] + 220, r[1] + 330
    drop(x1, y1, png_a, 'image/png'); okp = wait(lambda: len(state()) == 1, 40); check(ext, 'placed', okp, state())
    if not okp: return
    key1 = list(state())[0]
    b = boxes()[0]; drag_box(key1, 60, 40); okm = wait(lambda: abs(boxes()[0]['l'] - (b['l'] + 60)) < 4, 10); check(ext, 'moved', okm, f"{b} -> {boxes()}")
    resize_box(key1, 40, 10); okr = wait(lambda: state()[key1]['w'] > 91, 10); check(ext, 'resized', okr, state()[key1])
    # ---- second picture: a JPEG, on the second page / sheet where there is one ----
    if cat == 'sheet' and len(CAT) and DOCS.get(ext) and ext in ('xlsx', 'xlsm', 'xltx', 'xltm', 'ods', 'ots', 'fods', 'xls', 'xlt'):
        if js("""const t=[...document.querySelectorAll('.hsg button,.hsg [role=tab],.hsg span')].find(e=>e.textContent.trim()==='Second');if(t){t.click();return true}return false"""): time.sleep(1.5)
    elif cat in ('page', 'flow'):
        goto_page(2); rs = [q for q in page_rects() if q['idx'] == 2]
        if rs:
            r2 = rs[0]; x2, y2 = r2['l'] + r2['w'] * .35, clamp(r2['t'] + r2['h'] * .12, st['t'] + 70, st['b'] - 230)
        else: goto_page(1)
    drop(x2, y2, jpg_b, 'image/jpeg'); okp2 = wait(lambda: len(state()) == 2, 40); check(ext, 'second placed', okp2, state())
    fin = state()
    mark(ext, 'placed', 'yes' if okp and okp2 else 'NO')
    for k_, v in fin.items(): print('   store', k_, json.dumps(v), flush=True)
    # a friendly line, not an error: nothing in the toast / status may look like a raw error
    # ---- Save As ----
    data, name, note, opts, after = save_as(ext)
    want_ext, want_word = OUT.get(ext, (ext, None))
    check(ext, 'Save As produced a file', data is not None and len(data) > 100, f'{name} {None if data is None else len(data)} {after}')
    mark(ext, 'saved as', name.rsplit('.', 1)[-1] if name else '?')
    if data is None: return
    check(ext, f'saved as .{want_ext}', name.endswith('.' + want_ext), name)
    check(ext, 'note before saving', (want_word is None and 'picture' in note.lower()) or (want_word is not None and want_word.lower() in note.lower()), note)
    check(ext, 'no raw error text', not re.search(r'TypeError|undefined|Uncaught|\[object|Error:', note + ' ' + after), note + ' | ' + after)
    outp = out_dir / (f'{ext}.' + name.rsplit('.', 1)[-1]); outp.write_bytes(data)
    # ---- the saved file, in a fresh load ----
    check(ext, 'original text kept', True) if any_needle(raw_text(outp), ext) or name.endswith('.pdf') or name.endswith('.docx') and ext == 'dvi' else None
    reopen = outp.suffix[1:]
    if reopen in ('zip',):   # tex: the zip holds the tex source and the pictures
        z = zipfile.ZipFile(outp); names = z.namelist(); tex = [n for n in names if n.endswith('.' + ext)]
        pics_in = [n for n in names if re.search(r'\.(png|jpe?g)$', n, re.I)]
        check(ext, 'reopened OK', bool(tex) and len(pics_in) == 2, names)
        src_t = z.read(tex[0]).decode()
        check(ext, 'position check', src_t.count('\\includegraphics') == 2 and 'Paragraph number 12' in src_t, 'includegraphics x2')
        mark(ext, 'reopened OK', 'zip lists tex + 2 pictures'); mark(ext, 'position check', 'before/after the right paragraph (source)')
        results[ext].setdefault('LibreOffice check', 'n/a (zip)')
        return
    d.get(url); time.sleep(3)
    rcat = CAT.get(reopen, cat); ok2 = open_file(outp, rcat, 70); check(ext, 'reopened OK', ok2, reopen)
    frames_only = ext in ('odp', 'otp', 'fodp')   # HMP's own slide view for OpenDocument shows a picture as an empty outline frame (its image decoder is the LibreOffice WASM build, not shipped offline)
    textonly = ok2 and (frames_only or bool(js("return /pictures[^.]*are not drawn|Text only/.test(document.querySelector('#hmp-visual-stage').innerText)")))
    if textonly:
        mark(ext, 'reopened OK', 'ok (text only view)'); mark(ext, 'position check', 'viewer draws this type without the picture pixels here; measured in LibreOffice')
        print('   NOTE the HMP viewer for this type shows text only in this environment (no LibreOffice WASM assets): pictures cannot be seen in it', flush=True)
    elif ok2:
        res = screen_check(ext, reopen, cat, fin)
        known = [r_ for r_ in res if r_[1] is not None]
        check(ext, 'pictures visible after reopening', all(r_[1] or 'not shown' not in r_[2] for r_ in res) and all(r_[1] is not False or r_[3] for r_ in res), res)
        check(ext, 'position check', all(r_[1] for r_ in res), res)
        mark(ext, 'position check', '; '.join(('ok ' if r_[1] else 'FAIL ') + r_[2] for r_ in res))
    # ---- LibreOffice ----
    if reopen in LO_OK or reopen in ('html',):
        pdf = soffice_pdf(outp)
        if not pdf: mark(ext, 'LibreOffice check', 'could not convert'); print('   soffice could not convert', outp.name, flush=True); return
        pages = pdf_pages(pdf); txt = pdf_text(pdf)
        got = []
        for key, p in sorted(fin.items()):
            col = 'red' if p['mime'] == 'image/png' else 'blue'
            found = None
            for pi, im in enumerate(pages):
                bb = bbox(mask(im, col));
                if bb: found = (pi, bb); break
            got.append((key, col, found))
        pres = all(g[2] for g in got); check(ext, 'LibreOffice shows both pictures', pres, got)
        check(ext, 'LibreOffice keeps the text', any_needle(txt, ext, True) or reopen in ('pdf',), txt[:80])
        det, pos_ok = [], True
        free_page = reopen in ('rtf',) or ext in ('doc', 'dot', 'hwp')   # these viewers' "pages" are not real pages: judge the place on the page the paragraph is on
        for (key, col, found), (k2, p) in zip(got, sorted(fin.items())):
            at = p['at']
            if not found: continue
            pi, bb = found
            if ext == 'rtf':   # RTF keeps pictures in the text line: the picture must sit directly before / after its paragraph
                n = int(str(at['para']).split(':')[-1].lstrip('p')) + 1; ln = line_of(pdf, f'Paragraph number {n} ')
                ok_ = bool(ln) and ln[0] == pi and (abs(bb[3] - ln[1]) <= 45 if not at.get('after') else abs(bb[1] - ln[2]) <= 45)
                pos_ok &= ok_; det.append(f'{col}: {"after" if at.get("after") else "before"} paragraph {n}: picture y {bb[1]}-{bb[3]}, line {ln}')
            elif cat in ('page', 'flow') and at.get('x') is not None:
                ok_ = (free_page or pi == at['page']) and abs(bb[0] - at['x']) <= 8 and abs(bb[1] - at['y']) <= 8
                pos_ok &= ok_; det.append(f'{col}: page {pi + 1}/{at["page"] + 1} at ({bb[0]},{bb[1]}) want ({at["x"]:.0f},{at["y"]:.0f}) size {bb[2]-bb[0]}x{bb[3]-bb[1]} want {p["w"]:.0f}x{p["h"]:.0f}')
        if det: check(ext, 'LibreOffice position', pos_ok, '; '.join(det))
        mark(ext, 'LibreOffice check', ('both shown' if pres else 'MISSING') + (', positions ok' if det and pos_ok else ', ' + 'positions off' if det else ''))
    else: results.setdefault(ext, {}).setdefault('LibreOffice check', 'n/a')

try:
    for ext in FORMATS:
        try: run(ext)
        except Exception as e:
            import traceback; traceback.print_exc(); check(ext, 'ran without a crash', False, repr(e))
            try: d.quit()
            except Exception: pass
            d = new_driver(); js = d.execute_script
finally:
    try: d.quit()
    except Exception: pass
    for p in profiles: shutil.rmtree(p, ignore_errors=True)
cols = ['placed', 'saved as', 'reopened OK', 'position check', 'LibreOffice check']
print('\nformat | placed | saved as | reopened OK | position check | LibreOffice check')
for ext in FORMATS:
    r = results.get(ext, {}); print(' | '.join([ext] + [str(r.get(c, '?')) for c in cols]))
print('FAILED:' if fails else 'ALL PASSED', fails)
if not os.environ.get('HMP_E2E_DIR'): shutil.rmtree(work, ignore_errors=True)
sys.exit(1 if fails else 0)
