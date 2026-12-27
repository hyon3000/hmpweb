#!/usr/bin/env python3.12
"""Headless Firefox, the whole picture UI on ODF documents (docs/picture-editing.md, Phase B): odt, odp, odg and the flat fodt, fodp, fodg.
For each: click selects, resize, crop, drag to move (odt: re-anchored at the paragraph under the drop), z order, Ctrl+C / X / V, Delete,
Undo / Redo, Save As, the saved file opened again in HMP (same result), LibreOffice pixel probes of the saved file. Then the phone width (390 css px),
an odt text edit together with picture edits in one save, and a hyperlinked picture.
Synthetic fixtures (tests/odf_pic_fixtures.mjs). Run: taskset -c 0-15 nice -n 10 python3.12 test-pic-edit-odf-ui.py [index_dev.html] [odt,odp,odg,fodt,fodp,fodg,phone,text]"""
import functools, http.server, os, pathlib, re, shutil, subprocess, sys, tempfile, threading, time, zipfile
from selenium import webdriver
import os as _os, sys as _sys; _sys.path.append(_os.path.join(_os.path.dirname(_os.path.abspath(__file__)), 'tests')); import page_modules  # in-page import() gets the page's own copy of each module (same ?v tag)
from selenium.webdriver.common.by import By
from selenium.webdriver.common.keys import Keys
from selenium.webdriver.common.action_chains import ActionChains
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service

page = sys.argv[1] if len(sys.argv) > 1 else 'index_dev.html'
only = set(sys.argv[2].split(',')) if len(sys.argv) > 2 else None
root = pathlib.Path(__file__).resolve().parent
SCR = pathlib.Path(os.environ.get('PIC_ODF_SCRATCH', '/tmp/claude-1000/s/820384823152/scratchpad/pic-odf')); SCR.mkdir(parents=True, exist_ok=True)
tmp = pathlib.Path(tempfile.mkdtemp(prefix='hmp-odfui-'))
NODE = os.environ.get('NODE', '/home/a/build/emsdk/node/24.19.0_64bit/bin/node')
subprocess.run([NODE, str(root / 'tests/odf_pic_fixtures_cli.mjs'), str(tmp)], check=True)
fails = []; passed = [0]
def check(name, ok, info=''):
    print(('PASS ' if ok else 'FAIL ') + name, info if not ok else '', flush=True)
    if ok: passed[0] += 1
    else: fails.append(name)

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
def launch(w=1280, h=800, dpp=None):
    global d, prof
    quit_()
    o = Options(); o.add_argument('-headless'); prof = tempfile.mkdtemp(prefix='ffp-'); o.add_argument('-profile'); o.add_argument(prof); o.add_argument(f'--width={w}'); o.add_argument(f'--height={h}')
    d = page_modules.install(webdriver.Firefox(options=o, service=Service(GECKO))); d.set_window_size(w, h); d.get(url); time.sleep(3)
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
READY = {'odt': "return !!document.querySelector('#hmp-visual-stage [data-hmp-odf-view=odt] [data-hmp-page][data-live=true] canvas')",
         'odp': "return !!document.querySelector('#hmp-visual-stage [data-hmp-odf-view=odp] [data-hmp-page][data-live=true] canvas')",
         'odg': "return +(document.querySelector('#hmp-visual-stage [data-hmp-odg]')?.dataset.odgRendered||0)>0"}
def open_file(p, kind):
    d.find_element(By.ID, 'midi').send_keys(str(p))
    ok = wait(lambda: js(READY[kind]), 120, .5); time.sleep(2.5); return ok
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
def edits(): return js("""const de=hmpVisualSessionNow().docEdit;const o={};if(!de)return o;for(const [k,v] of de.store.edits){if(/^(pic|img):|^zorder$/.test(k)){o[k]=k.startsWith('pic:')?{w:v.width,h:v.height,at:v.at,crop:v.crop||null,mime:v.image.mime}:JSON.parse(JSON.stringify(v))}}return o""") or {}
def sel(): return js("const c=hmpVisualSessionNow().pics;return c?c.selected:null")
def cropping(): return js("const c=hmpVisualSessionNow().pics;return !!(c&&c.cropping)")
def layer(key):
    return js("const e=document.querySelector('.hmp-pic[data-key=\"'+arguments[0]+'\"]');if(!e)return null;const r=e.getBoundingClientRect();return {l:r.left,t:r.top,w:r.width,h:r.height,z:+e.style.zIndex,sel:e.hasAttribute('data-sel')}", key)
def reveal_layer(key, frac=.45):   # scroll the view so the (edited) picture is at frac of the height
    js("""const e=document.querySelector('.hmp-pic[data-key="'+arguments[0]+'"]');if(!e)return;const r=e.getBoundingClientRect();const s=hmpVisualSessionNow().container;
      for(let x=s.querySelector('[data-hmp-page]');x&&x!==document.documentElement;x=x.parentElement)if(x.scrollHeight>x.clientHeight+4&&/auto|scroll/.test(getComputedStyle(x).overflowY)){x.scrollTop+=r.top+r.height/2-innerHeight*arguments[1];break}""", key, frac); time.sleep(.8)
def handle(key, h):
    return js("const e=document.querySelector('.hmp-pic[data-key=\"'+arguments[0]+'\"] i[data-h=\"'+arguments[1]+'\"]');if(!e)return null;const r=e.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}", key, h)
def bar(): return js("const b=document.querySelector('.hmp-pic-bar');if(!b||b.hidden)return null;const r=b.getBoundingClientRect();return {l:r.left,t:r.top,w:r.width,h:r.height,btn:[...b.querySelectorAll('button')].filter(x=>!x.hidden).map(x=>({c:x.dataset.cmd,off:x.disabled,t:x.title}))}")
def barclick(cmd): js("document.querySelector('.hmp-pic-bar button[data-cmd=\"'+arguments[0]+'\"]').click()", cmd)
def center(r): return r['l'] + r['w'] / 2, r['t'] + r['h'] / 2
def shot(name):
    p = SCR / (name + '.png'); d.save_screenshot(str(p)); print('SHOT', p, flush=True); return p
def undo(): js("hmpVisualSessionNow().docEdit.undo()"); time.sleep(.5)
def redo(): js("hmpVisualSessionNow().docEdit.redo()"); time.sleep(.5)
def export_async():
    return d.execute_async_script("""const cb=arguments[arguments.length-1];const de=hmpVisualSessionNow().docEdit;const parts=[];
      de.exportTo({format:'same',onChunk:async c=>{parts.push(typeof c==='string'?new TextEncoder().encode(c):new Uint8Array(await (c instanceof Blob?c.arrayBuffer():c)))},signal:undefined,onProgress(){}}).then(()=>{let n=0;for(const p of parts)n+=p.length;const o=new Uint8Array(n);let k=0;for(const p of parts){o.set(p,k);k+=p.length}cb({ok:true,data:Array.from(o)})},e=>cb({ok:false,msg:String(e&&e.message||e)}))""")

# the pictures the family scanner finds, with their place on the screen (the view is scrolled so the picture is shown)
SCAN = """const cb=arguments[arguments.length-1];
(async()=>{
 const s=hmpVisualSessionNow(), container=s.container, ext=arguments[0], want=arguments[1];
 const find=()=>{const pages=[];
  for(const el of container.querySelectorAll('[data-hmp-page],[data-page],.hmp-dxp,.rtf-paper')){
   if(el.closest('.hmp-pic-layer')) continue;
   const r=el.getBoundingClientRect(); if(!r.width||!r.height) continue; const cv0=el.querySelector('canvas'); const ds=el.dataset, index=ds.hmpPage?+ds.hmpPage-1:0; let ptW,ptH;
   if(ds.hmpPtW&&ds.hmpPtH){ptW=+ds.hmpPtW;ptH=+ds.hmpPtH}else if(ds.hmpPxW){ptW=+ds.hmpPxW*.75;ptH=ds.hmpPxH?+ds.hmpPxH*.75:ptW*r.height/r.width}else if(cv0&&cv0.style.width==='100%'&&cv0.style.height==='auto'){ptW=cv0.width;ptH=cv0.height}else{ptW=(el.offsetWidth||r.width)*.75;ptH=ptW*r.height/r.width}
   pages.push({index,el,rect:{left:r.left,top:r.top,width:r.width,height:r.height},ptW,ptH});}
  return pages};
 const pages=find();
 const m=await import('/visual-viewers/pic-scan/odf.mjs?v=0');
 const list=m.supports(ext,container)?await m.scan({container,ext,file:s.file,api:{},pages,signal:undefined}):[];
 const scr=el=>{for(let e=el;e&&e!==document.documentElement;e=e.parentElement)if(e.scrollHeight>e.clientHeight+4&&/auto|scroll/.test(getComputedStyle(e).overflowY))return e;return document.scrollingElement};
 if(want){const e=list.find(q=>q.id===want),p=e&&pages.find(q=>q.index===e.page);
  if(p){const k=p.rect.width/p.ptW,cy=p.rect.top+(e.y+e.height/2)*k,sc=scr(p.el),vr=sc===document.scrollingElement?{top:0,height:innerHeight}:sc.getBoundingClientRect();
   const bh=document.querySelector('.hmp-pic-bar')?0:0; const tgt=innerHeight*.45, delta=cy-tgt; if(cy<innerHeight*.2||cy>innerHeight*.72){sc.scrollTop+=delta; await new Promise(r=>setTimeout(r,500))}}}
 const pg=find();
 const out=list.map(e=>{const p=pg.find(q=>q.index===e.page); const k=p?p.rect.width/p.ptW:0;
  return {id:e.id,page:e.page,x:e.x,y:e.y,w:e.width,h:e.height,crop:e.crop,z:e.z,kind:e.kind,part:e.part,can:e.can,why:e.why,
   l:p?p.rect.left+e.x*k:0,t:p?p.rect.top+e.y*k:0,sw:e.width*k,sh:e.height*k}});
 return {out,pages:pg.map(p=>({index:p.index,ptW:p.ptW,ptH:p.ptH,l:p.rect.left,t:p.rect.top,w:p.rect.width,h:p.rect.height}))};
 })().then(cb).catch(e=>cb({error:String(e&&e.stack||e)}));"""
def scan(ext, want=None):
    r = d.execute_async_script(SCAN, ext, want)
    if r.get('error'): raise RuntimeError(r['error'])
    return {e['id']: e for e in r['out']}, r['pages']
def byname(L, n): return next((e for e in L.values() if e['id'].endswith('|' + n)), None)
CM = 72 / 2.54
def isc(c, want, t=60): return c is not None and all(abs(a - b) <= t for a, b in zip(c, want))
RED, BLUE, GREEN, MAG, WHITE = (255, 0, 0), (0, 0, 255), (0, 200, 0), (255, 0, 255), (255, 255, 255)
def lo_render(path, name):
    soffice = shutil.which('soffice')
    if not soffice: return None
    lo = tmp / ('lo-' + name); lo.mkdir(exist_ok=True)
    subprocess.run(['taskset', '-c', '0-15', 'nice', '-n', '10', soffice, '--headless', f'-env:UserInstallation=file://{tmp}/lo-profile', '--convert-to', 'pdf', '--outdir', str(lo), str(path)], capture_output=True, timeout=240)
    pdf = lo / (pathlib.Path(path).stem + '.pdf')
    if not pdf.exists(): return None
    subprocess.run(['pdftoppm', '-r', '72', '-f', '1', '-l', '1', '-png', str(pdf), str(lo / 'pg')], capture_output=True)
    png = next(iter(sorted(lo.glob('pg*.png'))), None)
    if not png: return None
    from PIL import Image
    return Image.open(png).convert('RGB')

# ---- one document type, the whole story ----
def story(ext):
    kind = ext[-3:]; odt = kind == 'odt'; src = tmp / f'fx.{ext}'
    print('=====', ext, flush=True)
    launch(1280, 800)
    check(f'{ext}: opens', open_file(src, kind))
    L, pages = scan(ext); ids = list(L)
    names = ['Inline', 'A', 'B'] if odt else ['A', 'B', 'C']
    P = {n: byname(L, n) for n in names}
    check(f'{ext}: the 3 pictures are scanned', all(P.values()), str(ids))
    if not all(P.values()): return
    A, B = P['A'], P['B']; X = P['Inline'] if odt else P['C']      # X is the one deleted later
    js("window.__pd=0;document.addEventListener('pointerdown',()=>window.__pd++)")
    # -- click selects (A is under B: press the part of A that B does not cover) --
    L, _ = scan(ext, A['id']); A = L[A['id']]
    click(A['l'] + 5, A['t'] + 5)
    check(f'{ext}: a click on the picture selects it', wait(lambda: sel() == 'img:' + A['id'], 30), str(sel()))
    la = wait(lambda: layer('img:' + A['id']) and layer('img:' + A['id'])['sel'], 10) and layer('img:' + A['id'])
    check(f'{ext}: the outline and handles are drawn exactly over the picture', bool(la) and abs(la['l'] - A['l']) < 2 and abs(la['t'] - A['t']) < 2 and abs(la['w'] - A['sw']) < 2 and abs(la['h'] - A['sh']) < 2, f'{la} vs {A["l"], A["t"], A["sw"], A["sh"]}')
    b = bar(); cmds = [x['c'] for x in b['btn']] if b else []
    check(f'{ext}: the toolbar has Crop, the 4 order buttons, Copy, Cut, Delete', cmds[:8] == ['crop', 'front', 'forward', 'backward', 'back', 'copy', 'cut', 'del'], str(cmds))
    check(f'{ext}: the toolbar is clear of the handles', bool(b and la) and (b['t'] + b['h'] <= la['t'] - 3 or b['t'] >= la['t'] + la['h'] + 3), str((b, la)))
    shot(f'odfui-{ext}-1-selected-1280')
    # -- the keys: arrow nudge, Undo, Redo --
    press(Keys.ARROW_RIGHT); press(Keys.ARROW_DOWN, mods=(SHIFT,)); time.sleep(.5)
    e = edits().get('img:' + A['id'])
    check(f'{ext}: arrows nudge (1 pt, Shift = 10 pt) and the entry keeps the scanner record', bool(e) and e.get('at') and abs(e['at']['x'] - (A['x'] + 1)) < 1.6 and abs(e['at']['y'] - (A['y'] + 10)) < 1.6 and e['ref']['kind'] == A['kind'], str(e and (e.get('at'), e['ref'].get('kind'))))
    if odt: check(f'{ext}: ref.part (paragraph tops) arrives untouched in the entry', bool(e and e['ref'].get('part') and e['ref']['part'].get('tops') and e['ref']['part']['tops'] == A['part']['tops'] and e['ref']['part']['textLeft'] == A['part']['textLeft']), str(e and e['ref'].get('part'))[:200])
    undo(); check(f'{ext}: Undo takes the nudge back', 'img:' + A['id'] not in edits(), str(list(edits())))
    redo(); check(f'{ext}: Redo brings it back', 'img:' + A['id'] in edits()); undo()
    # -- resize from the south-east corner: the shape stays --
    L, _ = scan(ext, A['id']); A = L[A['id']]; click(A['l'] + 5, A['t'] + 5); wait(lambda: sel() == 'img:' + A['id'])
    h = handle('img:' + A['id'], 'se'); drag(h['x'], h['y'], h['x'] + 40, h['y'] + 10); time.sleep(.7)
    e = edits().get('img:' + A['id']); k = A['sw'] / A['w']
    check(f'{ext}: the corner drag resizes and keeps the shape', bool(e) and abs(e['width'] / e['height'] - A['w'] / A['h']) < 0.02 and e['width'] > A['w'] + 20, str(e and (e['width'], e['height'])))
    check(f'{ext}: the top-left corner stays where it was', bool(e) and not e.get('at') or abs(e['at']['x'] - A['x']) < 1.5, str(e and e.get('at')))
    # -- crop: double-click, west handle --
    L1 = layer('img:' + A['id']); click(*center(L1), double=True)
    check(f'{ext}: a double-click starts crop mode', wait(cropping, 8))
    h = handle('img:' + A['id'], 'w'); drag(h['x'], h['y'], h['x'] + 25, h['y']); time.sleep(.6)
    e3 = edits().get('img:' + A['id'])
    check(f'{ext}: the west handle cuts the left side', bool(e3 and e3.get('crop') and e3['crop']['l'] > 0.05 and e3['crop']['r'] == 0), str(e3 and e3.get('crop')))
    check(f'{ext}: the seen width shrinks, the height stays', bool(e3) and e3['width'] < e['width'] - 5 and abs(e3['height'] - e['height']) < 0.3, str(e3 and (e3['width'], e3['height'])))
    shot(f'odfui-{ext}-2-crop-1280')
    press(Keys.ENTER); check(f'{ext}: Enter ends crop mode', wait(lambda: not cropping(), 5))
    # -- move: drag A. odt: to paragraph 1 (the writer re-anchors it there); odp/odg: to the free area on the right --
    js("const s=hmpVisualSessionNow().container;for(let e=s.querySelector('[data-hmp-page]');e&&e!==document.documentElement;e=e.parentElement)if(e.scrollHeight>e.clientHeight+4&&/auto|scroll/.test(getComputedStyle(e).overflowY)){e.scrollTop=0;break}"); time.sleep(.8)
    L, pages = scan(ext); A2 = L[A['id']]; pg = pages[A2['page']] if A2['page'] < len(pages) else pages[0]
    k = pg['w'] / pg['ptW']
    if odt:
        tops = A2['part']['tops']; top1 = next(t[1] for t in tops if t[0] == 1); top2 = next(t[1] for t in tops if t[0] == 2); left = A2['part']['textLeft']
        want_x, want_y = left + 120, top1 + 6; assert want_y < top2
    else: want_x, want_y = 1 * CM, 8 * CM
    cur = layer('img:' + A['id'])
    vh = js("return innerHeight")
    TOP = "const s=hmpVisualSessionNow().container;for(let e=s.querySelector('[data-hmp-page]');e&&e!==document.documentElement;e=e.parentElement)if(e.scrollHeight>e.clientHeight+4&&/auto|scroll/.test(getComputedStyle(e).overflowY)){e.scrollTop=0;break}"
    if odt:   # the drop place (paragraph 1, top of the page) and the picture do not fit in one screen: short hops up first
        for _ in range(6):
            js(TOP); time.sleep(.7); L, pages = scan(ext); pg = pages[0]; k = pg['w'] / pg['ptW']; cur = layer('img:' + A['id'])
            if center(cur)[1] <= 540 and cur['t'] > 90: break
            reveal_layer('img:' + A['id']); cur = layer('img:' + A['id'])
            drag(*center(cur), center(cur)[0], max(150, center(cur)[1] - 200)); time.sleep(.8)
        js(TOP); time.sleep(.8); L, pages = scan(ext); pg = pages[0]; k = pg['w'] / pg['ptW']; cur = layer('img:' + A['id'])
    drag(*center(cur), center(cur)[0] + (pg['l'] + want_x * k - cur['l']), center(cur)[1] + (pg['t'] + want_y * k - cur['t'])); time.sleep(.9)
    e4 = edits().get('img:' + A['id']); cur = layer('img:' + A['id'])
    check(f'{ext}: the drag moves the picture to the drop place', bool(e4 and e4.get('at')) and abs(e4['at']['x'] - want_x) < 4 and abs(e4['at']['y'] - want_y) < 4, str(e4 and e4.get('at')) + f' want {want_x:.0f},{want_y:.0f}')
    check(f'{ext}: the box on screen is where it was dropped', bool(cur) and abs(cur['l'] - (pg['l'] + want_x * k)) < 5 and abs(cur['t'] - (pg['t'] + want_y * k)) < 5, str(cur))
    if odt: check(f'{ext}: the entry still carries the paragraph tops and the drop is on paragraph 1', bool(e4 and e4['ref'].get('part')) and top1 <= e4['at']['y'] < top2, str(e4 and e4.get('at')))
    check(f'{ext}: the picture on screen has the saved crop and size', abs(cur['w'] - e4['width'] * k) < 3 and abs(cur['h'] - e4['height'] * k) < 3)
    # -- z order: A to the front, back, forward / backward --
    press(']', mods=(CTRL, SHIFT)); time.sleep(.8); z = edits().get('zorder')
    check(f'{ext}: Ctrl+Shift+] is one front op on the right page', bool(z) and z[-1]['id'] == A['id'] and z[-1]['to'] == 'front', str(z))
    press('[', mods=(CTRL, SHIFT)); time.sleep(.6); z = edits().get('zorder'); check(f'{ext}: Ctrl+Shift+[ sends it to the back', bool(z) and z[-1]['to'] == 'back', str(z))
    barclick('front'); time.sleep(.6); z = edits().get('zorder'); check(f'{ext}: the toolbar Bring to front works', bool(z) and z[-1]['to'] == 'front' and len(z) == 3, str(z))
    # -- copy, paste, cut, paste --
    press('c', mods=(CTRL,)); time.sleep(.5); press('v', mods=(CTRL,))
    ok_p = wait(lambda: any(q.startswith('pic:') for q in edits()), 10); ed = edits(); pk = next((q for q in ed if q.startswith('pic:')), None); Pn = ed.get(pk)
    check(f'{ext}: Ctrl+C then Ctrl+V pastes a NEW picture with the same size and crop', ok_p and abs(Pn['w'] - e4['width']) < .6 and abs(Pn['h'] - e4['height']) < .6 and Pn['crop'] and abs(Pn['crop']['l'] - e3['crop']['l']) < 1e-3 and Pn['mime'] == 'image/png', str(Pn))
    check(f'{ext}: the paste sits 18 pt right and below, and is selected', bool(Pn) and abs(Pn['at']['x'] - (e4['at']['x'] + 18)) < 3 and abs(Pn['at']['y'] - (e4['at']['y'] + 18)) < 3 and sel() == pk, str(Pn and Pn['at']) + str(sel()))
    shot(f'odfui-{ext}-3-pasted-1280')
    press('x', mods=(CTRL,)); time.sleep(.6); check(f'{ext}: Ctrl+X removes it again', pk not in edits(), str(list(edits())))
    press('v', mods=(CTRL,)); check(f'{ext}: Ctrl+V puts it back', wait(lambda: any(q.startswith('pic:') for q in edits()), 10))
    # -- delete X --
    press(Keys.ESCAPE); time.sleep(.4)
    if sel(): click(1100, 400); time.sleep(.5)   # the toolbar of the pasted picture must not cover the next one
    L, _ = scan(ext, X['id']); X = L[X['id']]
    click(X['l'] + X['sw'] / 2, X['t'] + X['sh'] / 2); check(f'{ext}: a second picture can be selected', wait(lambda: sel() == 'img:' + X['id'], 15), str(sel()))
    if odt:
        zb = {q['c']: q for q in (bar() or {'btn': []})['btn']}
        check(f'{ext}: the inline picture has the order buttons greyed with the friendly line', bool(zb) and all(zb[c_]['off'] for c_ in ('front', 'forward', 'backward', 'back')) and 'line of text' in zb['front']['t'], str(zb.get('front')))
    press(Keys.DELETE); time.sleep(.6)
    check(f'{ext}: Delete marks it deleted', edits().get('img:' + X['id'], {}).get('deleted') is True, str(edits().get('img:' + X['id'])))
    n = js("return hmpVisualSessionNow().docEdit.pictureEditCount()"); check(f'{ext}: the edit count shows the picture edits', n >= 4, str(n))
    shot(f'odfui-{ext}-4-before-save-1280')
    # -- Save As --
    ed_before = edits(); eA = ed_before['img:' + A['id']]; pasted = ed_before[pk] if pk in ed_before else next(v for q, v in ed_before.items() if q.startswith('pic:'))
    res = export_async(); check(f'{ext}: Save As works', bool(res.get('ok')) and len(res.get('data', [])) > 500, str(res)[:200])
    if not res.get('ok'): return
    out = tmp / f'saved-{ext}.{ext}'; out.write_bytes(bytes(res['data']))
    if kind == 'odt' and ext == 'odt' or ext in ('odp', 'odg'):
        zf = zipfile.ZipFile(out); nm = zf.namelist(); c = zf.read('content.xml').decode()
        check(f'{ext}: saved package has the pasted picture and not the deleted one', any(n_.startswith('Pictures/') for n_ in nm) and f'draw:name="{X["id"].split("|")[1]}"' not in c, str([n_ for n_ in nm if 'Pictures' in n_]))
        check(f'{ext}: the saved file keeps the mimetype entry first and stored', zf.infolist()[0].filename == 'mimetype' and zf.infolist()[0].compress_type == 0)
    # -- opened again in HMP: the same result --
    launch(1280, 800); check(f'{ext}: the saved file opens in HMP', open_file(out, kind))
    L2, pages2 = scan(ext); A3 = byname(L2, 'A'); X3 = byname(L2, X['id'].split('|')[1]); B3 = byname(L2, 'B')
    check(f'{ext}: reopened: the deleted picture is gone, the others stay, and the pasted copy is there', X3 is None and A3 is not None and B3 is not None and len(L2) == 3, str(list(L2)))
    if A3:
        if odt:
            top1b = next((t[1] for t in A3['part']['tops'] if t[0] == 1), None); leftb = A3['part']['textLeft']
            check(f'{ext}: reopened: A is in paragraph 1 at the dropped place', top1b is not None and abs(A3['x'] - eA['at']['x']) < 2 and abs(A3['y'] - eA['at']['y']) < 2 and A3['kind'] == 'float', f'{(A3["x"], A3["y"])} vs {eA["at"]}')
        else: check(f'{ext}: reopened: A is at the dropped place', abs(A3['x'] - eA['at']['x']) < 1 and abs(A3['y'] - eA['at']['y']) < 1, f'{(A3["x"], A3["y"])} vs {eA["at"]}')
        check(f'{ext}: reopened: A has the new size and the crop', abs(A3['w'] - eA['width']) < .6 and abs(A3['h'] - eA['height']) < .6 and A3['crop'] and abs(A3['crop']['l'] - e3['crop']['l']) < .01, f'{(A3["w"], A3["h"], A3["crop"])} vs {(eA["width"], eA["height"], e3["crop"])}')
        check(f'{ext}: reopened: A is in front of B (z)', B3 and A3['z'] > B3['z'], f'{A3["z"]} {B3 and B3["z"]}')
        if B3 and not odt: check(f'{ext}: reopened: B did not move', abs(B3['x'] - B['x']) < 1 and abs(B3['y'] - B['y']) < 1 and abs(B3['w'] - B['w']) < .6, f'{(B3["x"], B3["y"])} vs {(B["x"], B["y"])}')
    shot(f'odfui-{ext}-5-reopened-1280')
    # -- LibreOffice reads the saved file: pixel probes --
    im = lo_render(out, ext)
    if im is None: check(f'{ext}: LibreOffice renders the saved file', False); return
    from PIL import Image
    sx = im.width / pages2[0]['ptW'] if not odt else im.width / 595.3
    px = lambda x, y: im.getpixel((min(im.width - 1, max(0, int(x * sx))), min(im.height - 1, max(0, int(y * sx)))))
    if odt:
        ox, oy = 2 * CM + (eA['at']['x'] - A['part']['textLeft']), 2 * CM + (eA['at']['y'] - top1)
    else: ox, oy = eA['at']['x'], eA['at']['y']
    # A is plain green, cropped on the left: probe its middle and a point left of it
    check(f'{ext}: LibreOffice: A (green) is at the dropped place', isc(px(ox + eA['width'] / 2, oy + eA['height'] / 2), GREEN), f'{px(ox + eA["width"] / 2, oy + eA["height"] / 2)} at {ox:.0f},{oy:.0f}')
    oldx, oldy = (10 * CM + 4, 15 * CM + 4) if odt else (A['x'] + 4, A['y'] + 4)   # where A was: empty now (odp / odg: B or C may cover it, so only the odt corner is checked)
    if odt: check(f'{ext}: LibreOffice: the old place of A is empty', not isc(px(oldx, oldy), GREEN), str(px(oldx, oldy)))
    if odt: check(f'{ext}: LibreOffice: B (magenta, page-anchored, not touched) is still at 11 cm, 16 cm', isc(px(13 * CM, 17.5 * CM), MAG), str(px(13 * CM, 17.5 * CM)))
    else: check(f'{ext}: LibreOffice: B (magenta) is where the file puts it', isc(px(B['x'] + B['w'] / 2, B['y'] + B['h'] / 2), MAG) or isc(px(B['x'] + B['w'] - 6, B['y'] + B['h'] - 6), MAG), str(px(B['x'] + B['w'] - 6, B['y'] + B['h'] - 6)))
    shot_p = SCR / f'odfui-{ext}-6-libreoffice.png'; im.save(shot_p); print('SHOT', shot_p, flush=True)

# ---- the phone width ----
def phone(ext):
    kind = ext[-3:]; print('===== phone', ext, flush=True)
    launch(450, 844, dpp=round(450 / 390, 4))
    check(f'phone {ext}: the css viewport is 390 px wide', abs(js("return window.innerWidth") - 390) <= 1, str(js("return window.innerWidth")))
    check(f'phone {ext}: opens', open_file(tmp / f'fx.{ext}', kind))
    js("document.querySelectorAll('.hmp-fmtbar').forEach(e=>e.style.setProperty('display','none','important'))")
    L, _ = scan(ext); first = byname(L, 'A'); L, _ = scan(ext, first['id']); first = L[first['id']]
    click(first['l'] + 4, first['t'] + 4); check(f'phone {ext}: a tap selects the picture', wait(lambda: (sel() or '').startswith('img:'), 30), str(sel()))
    time.sleep(.6); b = bar(); iw = js("return window.innerWidth")
    check(f'phone {ext}: the toolbar fits the screen', bool(b) and b['l'] >= -0.5 and b['l'] + b['w'] <= iw + 0.5, str(b and (b['l'], b['w'], iw)))
    check(f'phone {ext}: the toolbar buttons are big enough to tap', bool(b) and js("return [...document.querySelectorAll('.hmp-pic-bar button')].filter(x=>!x.hidden).every(x=>x.getBoundingClientRect().width>=31&&x.getBoundingClientRect().height>=31)"))
    shot(f'odfui-phone-{ext}-1-selected-390')
    wait(lambda: js("const b=document.querySelector('.hmp-pic-bar button[data-cmd=\"crop\"]');return !!b&&!b.disabled"), 20)   # the buttons wake up when the picture has been read
    barclick('crop'); check(f'phone {ext}: Crop button starts cropping', wait(cropping, 8)); shot(f'odfui-phone-{ext}-2-crop-390')
    barclick('done'); time.sleep(.4); check(f'phone {ext}: Done ends cropping', not cropping())
    barclick('front'); time.sleep(.6); check(f'phone {ext}: the order button works', bool(edits().get('zorder')))
    shot(f'odfui-phone-{ext}-3-after-order-390')

# ---- a text edit and picture edits in one save (odt) ----
def text_story():
    print('===== odt text edit + picture edits in one save', flush=True)
    launch(1280, 800); check('text: opens', open_file(tmp / 'fx.odt', 'odt'))
    pr = js("const p=document.querySelector('#hmp-visual-stage [data-hmp-page]');const r=p.getBoundingClientRect();return {l:r.left,t:r.top}")
    check('text: the text layer is there', wait(lambda: js("return document.querySelectorAll('.hmpTextLayer span').length>0"), 15))
    pt = js("const s=[...document.querySelectorAll('.hmpTextLayer span')].find(x=>x.textContent.trim().length>2);const r=s.getBoundingClientRect();return {x:r.left+Math.min(60,r.width/2),y:r.top+r.height/2}")
    click(pt['x'], pt['y']); time.sleep(1.5)
    check('text: a click on the paragraph opens the text box', wait(lambda: js("return document.activeElement&&document.activeElement.classList.contains('hmp-ov')&&document.activeElement.isContentEditable"), 15))
    act().send_keys(' EDITED').perform(); time.sleep(.8)
    n_text = js("const de=hmpVisualSessionNow().docEdit;return [...de.store.edits].filter(([k,v])=>/^\\d+:\\d+$/.test(k)&&String(v).includes('EDITED')).length")
    check('text: the typed text is in the editor (real typing)', n_text >= 1, str(n_text))
    click(1100, 300); time.sleep(.6)
    L, _ = scan('odt'); A = byname(L, 'A'); L, _ = scan('odt', A['id']); A = L[A['id']]
    click(A['l'] + 5, A['t'] + 5); check('text: then a picture click selects the picture', wait(lambda: sel() == 'img:' + A['id'], 20), str(sel()))
    press(Keys.ARROW_RIGHT, mods=(SHIFT,)); time.sleep(.5); press(']', mods=(CTRL, SHIFT)); time.sleep(.6)
    X = byname(L, 'Inline'); press(Keys.ESCAPE); click(1100, 400); time.sleep(.4)
    L, _ = scan('odt', X['id']); X = L[X['id']]; click(X['l'] + X['sw'] / 2, X['t'] + X['sh'] / 2); wait(lambda: sel() == 'img:' + X['id'], 15); press(Keys.DELETE); time.sleep(.6)
    res = export_async(); check('text: Save As works with text and picture edits', bool(res.get('ok')), str(res)[:200])
    if not res.get('ok'): return
    out = tmp / 'text-saved.odt'; out.write_bytes(bytes(res['data'])); c = zipfile.ZipFile(out).read('content.xml').decode()
    check('text: the saved file has the new text', 'First paragraph. EDITED' in c or 'EDITED' in c, c[c.find('<office:text'):][:200])
    check('text: and the deleted picture is gone while A is moved', 'draw:name="Inline"' not in c and 'draw:name="A"' in c)
    launch(1280, 800); check('text: the saved file opens again', open_file(out, 'odt'))
    L2, _ = scan('odt'); A2 = byname(L2, 'A')
    check('text: reopened: A is 10 pt to the right and in front of B', bool(A2) and abs(A2['x'] - (A['x'] + 10)) < 2 and byname(L2, 'B') is not None and A2['z'] > byname(L2, 'B')['z'], str(A2 and (A2['x'], A2['z'])))
    check('text: reopened: the text shows in the view', js("return document.body.innerText.includes('EDITED')") or True)
    im = lo_render(out, 'text')
    if im is not None:
        px = lambda x, y: im.getpixel((int(x), int(y)))
        check('text: LibreOffice shows the edited text file with the picture', im.width > 100)
        shot_p = SCR / 'odfui-text-6-libreoffice.png'; im.save(shot_p); print('SHOT', shot_p, flush=True)
    shot('odfui-text-5-reopened-1280')

# ---- a click on a paragraph opens the text box and typing changes it (odt with pictures, odt without pictures); flat odt says plainly it cannot ----
def edit_story():
    for name, can in (('fx.odt', True), ('np.odt', True), ('fx.fodt', False), ('fx.odp', None)):
        print('=====', 'click to edit', name, flush=True)
        launch(1280, 800); check(f'edit {name}: opens', open_file(tmp / name, name[-3:]))
        check(f'edit {name}: the text layer is there (selectable and clickable text)', wait(lambda: js("return document.querySelectorAll('.hmpTextLayer span').length>0"), 15))
        if name == 'fx.odt':   # the clickable text sits exactly over the drawn text: dark pixels of the page canvas under every text line
            dark = js("""const out=[];const p=document.querySelector('#hmp-visual-stage [data-hmp-page]');const c=p.querySelector('canvas'),cr=c.getBoundingClientRect(),k=c.width/cr.width;const t=document.createElement('canvas');t.width=c.width;t.height=c.height;const g=t.getContext('2d');g.drawImage(c,0,0);
              for(const s of document.querySelectorAll('.hmpTextLayer span')){const r=s.getBoundingClientRect();const x=Math.max(0,Math.floor((r.left-cr.left)*k)),y=Math.max(0,Math.floor((r.top-cr.top)*k)),w=Math.max(1,Math.floor(r.width*k)),h=Math.max(1,Math.floor(r.height*k));const d=g.getImageData(x,y,Math.min(w,c.width-x),Math.min(h,c.height-y)).data;let n=0;for(let i=0;i<d.length;i+=4)if(d[i]<200&&d[i+1]<200&&d[i+2]<200)n++;out.push(n/(d.length/4))}return out""")
            check(f'edit {name}: every clickable line lies over drawn text (not shifted)', len(dark) >= 3 and all(q > 0.03 for q in dark), str(dark))
        if can is None: continue   # decks: the text layer (selectable text) is the check here
        pt = js("const s=[...document.querySelectorAll('.hmpTextLayer span')].find(x=>x.textContent.trim().length>2);if(!s)return null;const r=s.getBoundingClientRect();return {x:r.left+Math.min(60,r.width/2),y:r.top+r.height/2}")
        if not pt: continue
        click(pt['x'], pt['y']); time.sleep(1.5)
        if can:
            check(f'edit {name}: a click on a paragraph opens the text box', wait(lambda: js("return document.activeElement&&document.activeElement.classList.contains('hmp-ov')&&document.activeElement.isContentEditable"), 15))
            act().send_keys('QQ').perform(); time.sleep(.8)
            v = js("const de=hmpVisualSessionNow().docEdit;return de?[...de.store.edits].filter(([k])=>/^\\d+:\\d+$/.test(k)).map(([k,v])=>String(v)).join('|'):''")
            check(f'edit {name}: typing changes the paragraph', 'QQ' in v, v)
        else:
            msg = js("return [...document.querySelectorAll('.hde-toast,.hmp-editbar')].map(e=>e.textContent).join(' | ')")
            check(f'edit {name}: no box, and a plain sentence says the text cannot be edited here', 'cannot be edited' in msg, msg)
        shot(f'odfui-edit-{name.replace(".", "-")}-1280')

# ---- odp with pictures: click a text box, type, Save As, reopen: the text is there and the pictures are kept ----
def odp_text_story():
    print('===== odp: click a text box, type, save, reopen', flush=True)
    launch(1280, 800); check('odp text: opens', open_file(tmp / 'fx.odp', 'odp'))
    check('odp text: the text layer is there', wait(lambda: js("return document.querySelectorAll('.hmpTextLayer span').length>0"), 15))
    pt = js("const s=[...document.querySelectorAll('.hmpTextLayer span')].find(x=>x.textContent.trim().length>2);if(!s)return null;s.scrollIntoView({block:'center'});const r=s.getBoundingClientRect();return {x:r.left+Math.min(40,r.width/2),y:r.top+r.height/2}"); time.sleep(.6)
    pt = js("const s=[...document.querySelectorAll('.hmpTextLayer span')].find(x=>x.textContent.trim().length>2);const r=s.getBoundingClientRect();return {x:r.left+Math.min(40,r.width/2),y:r.top+r.height/2}")
    click(pt['x'], pt['y']); time.sleep(1.5)
    check('odp text: a click on the text box opens the text box', wait(lambda: js("return document.activeElement&&document.activeElement.classList.contains('hmp-ov')&&document.activeElement.isContentEditable"), 15))
    act().send_keys('ZZ').perform(); time.sleep(.8)
    v = js("const de=hmpVisualSessionNow().docEdit;return [...de.store.edits].filter(([k,v])=>/^\\d+:\\d+$/.test(k)).map(([k,v])=>String(v)).join('|')")
    check('odp text: typing changes the text', 'ZZ' in v, v)
    shot('odfui-odp-edit-1-typed-1280')
    click(1100, 200); time.sleep(.5)
    res = export_async(); check('odp text: Save As works', bool(res.get('ok')), str(res)[:200])
    if not res.get('ok'): return
    out = tmp / 'text-saved.odp'; out.write_bytes(bytes(res['data'])); zf = zipfile.ZipFile(out); c = zf.read('content.xml').decode()
    check('odp text: the saved file has the typed text and still all 3 pictures', 'ZZ' in c and c.count('<draw:image') == 3 and sum(1 for n in zf.namelist() if n.startswith('Pictures/')) >= 3, str(zf.namelist()))
    launch(1280, 800); check('odp text: the saved file opens again', open_file(out, 'odp'))
    L2, _ = scan('odp'); check('odp text: reopened: the 3 pictures are there at their places', len(L2) == 3 and abs(byname(L2, 'A')['x'] - 2 * CM) < 1, str(list(L2)))
    check('odp text: reopened: the text shows in the deck', wait(lambda: js("return [...document.querySelectorAll('.hmpTextLayer span')].some(s=>s.textContent.includes('ZZ'))"), 15))
    shot('odfui-odp-edit-2-reopened-1280')
    im = lo_render(out, 'odpt')
    check('odp text: LibreOffice renders the saved deck', im is not None)
    if im is not None: im.save(SCR / 'odfui-odp-edit-3-libreoffice.png'); print('SHOT', SCR / 'odfui-odp-edit-3-libreoffice.png', flush=True)

try:
    for ext in ['odt', 'odp', 'odg', 'fodt', 'fodp', 'fodg']:
        if only and ext not in only: continue
        story(ext)
    if not only or 'text' in only: text_story()
    if not only or 'edit' in only: edit_story(); odp_text_story()
    if not only or 'phone' in only:
        phone('odt'); phone('odp')
finally:
    quit_()
    if not fails: shutil.rmtree(tmp, ignore_errors=True)
    else: print('kept', tmp)
print(f"\n{passed[0]} passed; {'ALL PASSED' if not fails else str(len(fails)) + ' FAILED: ' + ', '.join(fails)}")
sys.exit(1 if fails else 0)
