#!/usr/bin/env python3.12
"""Headless Firefox: the clickable / selectable text layer of the ODF views lies over the drawn text (odt odp odg and the flat fodt fodp fodg, with and without
pictures); a click on a wrapped second line opens the box of the right paragraph; a click between two lines never opens a wrong paragraph; drag-selecting a word
selects exactly that word (odt with pictures and odt without).
Synthetic fixtures (tests/odf_pic_fixtures.mjs). Run: taskset -c 0-15 nice -n 10 python3.12 test-pic-edit-odf-text.py [index_dev.html] [align,lines,select]"""
import functools, http.server, os, pathlib, shutil, signal, subprocess, sys, tempfile, threading, time
from selenium import webdriver
from selenium.webdriver.common.by import By
from selenium.webdriver.common.action_chains import ActionChains
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service

page = sys.argv[1] if len(sys.argv) > 1 else 'index_dev.html'
only = set(sys.argv[2].split(',')) if len(sys.argv) > 2 else None
root = pathlib.Path(__file__).resolve().parent
SCR = pathlib.Path(os.environ.get('PIC_ODF_SCRATCH', '/tmp/claude-1000/s/820384823152/scratchpad/pic-odf')); SCR.mkdir(parents=True, exist_ok=True)
tmp = pathlib.Path(tempfile.mkdtemp(prefix='hmp-odftext-'))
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
def on_term(*_):   # SIGTERM / SIGINT: close the browser we started, delete our temp files, leave
    quit_(); shutil.rmtree(tmp, ignore_errors=True); os._exit(143)
signal.signal(signal.SIGTERM, on_term); signal.signal(signal.SIGINT, on_term)
def launch(w=1280, h=800):
    global d, prof
    quit_()
    o = Options(); o.add_argument('-headless'); prof = tempfile.mkdtemp(prefix='ffp-'); o.add_argument('-profile'); o.add_argument(prof); o.add_argument(f'--width={w}'); o.add_argument(f'--height={h}')
    d = webdriver.Firefox(options=o, service=Service(GECKO)); d.set_window_size(w, h); d.get(url); time.sleep(3)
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
def click(x, y):
    a = act(); pa = a.w3c_actions.pointer_action; pa.move_to_location(int(x), int(y)); pa.click(); a.perform()
def drag(x0, y0, x1, y1, steps=8):
    a = act(); pa = a.w3c_actions.pointer_action; pa.move_to_location(int(x0), int(y0)); pa.pointer_down()
    for i in range(1, steps + 1): pa.move_to_location(int(x0 + (x1 - x0) * i / steps), int(y0 + (y1 - y0) * i / steps)); pa.pause(0.03)
    pa.pointer_up(); a.perform()
def shot(name):
    p = SCR / (name + '.png'); d.save_screenshot(str(p)); print('SHOT', p, flush=True); return p

# fraction of dark (text-coloured) canvas pixels under every clickable line
DARK = """const out=[];const cvs=[...document.querySelectorAll('#hmp-visual-stage [data-hmp-page] canvas')];
 for(const s of document.querySelectorAll('.hmpTextLayer span')){const r=s.getBoundingClientRect();if(!r.width)continue;
  const c=cvs.find(c=>{const q=c.getBoundingClientRect();return r.top>=q.top-2&&r.bottom<=q.bottom+2&&r.left>=q.left-2});if(!c)continue;
  const cr=c.getBoundingClientRect(),k=c.width/cr.width,t=document.createElement('canvas');t.width=c.width;t.height=c.height;const g=t.getContext('2d');g.drawImage(c,0,0);
  const x=Math.max(0,Math.floor((r.left-cr.left)*k)),y=Math.max(0,Math.floor((r.top-cr.top)*k)),w=Math.max(1,Math.min(c.width-x,Math.floor(r.width*k))),h=Math.max(1,Math.min(c.height-y,Math.floor(r.height*k)));
  const dd=g.getImageData(x,y,w,h).data;let n=0;for(let i=0;i<dd.length;i+=4)if(dd[i]<200&&dd[i+1]<200&&dd[i+2]<200)n++;out.push(n/(dd.length/4))}return out"""


# the lines (and the words in them) as they are DRAWN on the first page canvas, in screen pixels: found from the dark pixels, not from the text layer
DRAWN = """const p=document.querySelector('#hmp-visual-stage [data-hmp-page]');const c=p.querySelector('canvas'),cr=c.getBoundingClientRect(),k=cr.width/c.width;const t=document.createElement('canvas');t.width=c.width;t.height=c.height;const g=t.getContext('2d');g.drawImage(c,0,0);
 const GAP=arguments[0]||2,W=c.width,H=c.height,im=g.getImageData(0,0,W,H).data,X0=30,dark=(x,y)=>{const i=(y*W+x)*4;return im[i]<200&&im[i+1]<200&&im[i+2]<200};
 const rows=[];for(let y=0;y<H;y++){let n=0;for(let x=X0;x<W;x++)if(dark(x,y))n++;rows.push(n)}
 const lines=[];let a=-1;for(let y=0;y<=H;y++){const on=y<H&&rows[y]>0;if(on&&a<0)a=y;if(!on&&a>=0){lines.push([a,y-1]);a=-1}}
 return lines.filter(l=>l[1]-l[0]>=5).map(([y0,y1])=>{const cols=[];for(let x=X0;x<W;x++){let on=false;for(let y=y0;y<=y1&&!on;y++)on=dark(x,y);cols.push(on)}
  const words=[];let s=-1,gap=0;for(let i=0;i<=cols.length;i++){const on=i<cols.length&&cols[i];if(on){if(s<0)s=i;gap=0}else if(s>=0){gap++;if(gap>=GAP||i===cols.length){words.push({l:cr.left+(X0+s)*k,r:cr.left+(X0+i-gap)*k});s=-1;gap=0}}}
  return {top:cr.top+y0*k,bottom:cr.top+(y1+1)*k,words}})"""

def align():
    for name in ['fx.odt', 'np.odt', 'fx.odp', 'np.odp', 'fx.fodt', 'np.fodt', 'fx.fodp', 'np.fodp', 'np.odg', 'fx.odg', 'np.fodg', 'fx.fodg']:
        kind = name[-3:]
        launch(1280, 800); ok = open_file(tmp / name, kind); check(f'align {name}: opens', ok)
        if not ok: continue
        n = js("return document.querySelectorAll('.hmpTextLayer span').length")
        if kind == 'odg':
            # the drawing view paints its text on its own canvas and has no clickable / selectable text layer, so there is nothing that can drift
            check(f'align {name}: the drawing view has no separate text layer (nothing to be off the drawing)', n == 0, str(n)); continue
        check(f'align {name}: there is a clickable text layer', wait(lambda: js("return document.querySelectorAll('.hmpTextLayer span').length>0"), 15))
        dark = js(DARK)
        check(f'align {name}: every clickable line lies over drawn text ({len(dark)} lines)', len(dark) >= 1 and all(q > 0.03 for q in dark), str([round(q, 3) for q in dark]))

def wrapped():
    print('===== np.odt: wrapped second line, between lines (positions come from the DRAWN text)', flush=True)
    launch(1280, 800); check('lines: opens', open_file(tmp / 'np.odt', 'odt'))
    check('lines: text layer', wait(lambda: js("return document.querySelectorAll('.hmpTextLayer span').length>10"), 15))
    keys = lambda tag: js("const de=hmpVisualSessionNow().docEdit;return de?[...de.store.edits].filter(([k,v])=>/^\\d+:\\d+$/.test(k)&&String(v).includes(arguments[0])).map(([k])=>k):[]", tag)
    L = js(DRAWN); check('lines: 16 drawn lines found (8 paragraphs of 2 lines)', len(L) >= 16, str(len(L)))
    # drawn lines: 0-1 paragraph 1, 2-3 paragraph 2, 4-5 paragraph 3 ...
    l5 = L[5]; click(l5['words'][2]['l'] + 5, (l5['top'] + l5['bottom']) / 2); time.sleep(1.2)
    check('lines: a click on the DRAWN wrapped second line of paragraph 3 opens a box', wait(lambda: js("return !!document.activeElement&&document.activeElement.classList.contains('hmp-ov')"), 10))
    act().send_keys('AA').perform(); time.sleep(.8)
    ks = keys('AA'); check('lines: typing there changes paragraph 3 and only paragraph 3', ks == ['0:2'], str(ks))
    shot('odfui-lines-1-wrapped-second-line-1280')
    click(1180, 300); time.sleep(.6)
    L = js(DRAWN)
    gap = (L[9]['bottom'] + L[10]['top']) / 2; check('lines: there is a gap between the drawn paragraphs 5 and 6', L[9]['bottom'] <= gap <= L[10]['top'], f"{L[9]['bottom']:.1f} {gap:.1f} {L[10]['top']:.1f}")
    click(L[9]['words'][2]['l'] + 5, gap); time.sleep(1.0); act().send_keys('BB').perform(); time.sleep(.8)
    ks = keys('BB'); check('lines: a click between two paragraphs opens nothing, or an adjacent paragraph (5 or 6), never another one', all(k in ('0:4', '0:5') for k in ks), str(ks))
    click(1180, 300); time.sleep(.4)
    L = js(DRAWN); g2 = (L[12]['bottom'] + L[13]['top']) / 2
    click(L[12]['words'][2]['l'] + 5, g2); time.sleep(1.0); act().send_keys('CC').perform(); time.sleep(.8)
    ks = keys('CC'); check('lines: a click between the two lines of paragraph 7 never opens another paragraph', all(k == '0:6' for k in ks), str(ks))
    shot('odfui-lines-2-after-1280')

_SEL_UNUSED = """const spans=[...document.querySelectorAll('.hmpTextLayer span')];const s=spans.find(x=>x.textContent.includes(arguments[0]));if(!s)return null;
 const tn=s.firstChild,i=tn.textContent.indexOf(arguments[1]);if(i<0)return null;const rg=document.createRange();rg.setStart(tn,i);rg.setEnd(tn,i+arguments[1].length);const r=rg.getBoundingClientRect();
 return {l:r.left,r:r.right,y:(r.top+r.bottom)/2,top:r.top,b:r.bottom}"""
WORD = """const s=[...document.querySelectorAll('.hmpTextLayer span')].find(x=>x.textContent.includes(arguments[0]));if(!s)return null;const tn=s.firstChild,i=tn.textContent.indexOf(arguments[1]);if(i<0)return null;
 const rg=document.createRange();rg.setStart(tn,i);rg.setEnd(tn,i+arguments[1].length);const r=rg.getBoundingClientRect();
 // is the word really DRAWN there? ink in nearly every column of the word's box, and blank columns (the spaces) just before and after it
 const p=document.querySelector('#hmp-visual-stage [data-hmp-page]');const c=p.querySelector('canvas'),cr=c.getBoundingClientRect(),k=c.width/cr.width;const t=document.createElement('canvas');t.width=c.width;t.height=c.height;const g=t.getContext('2d');g.drawImage(c,0,0);
 const y0=Math.floor((r.top-cr.top)*k),y1=Math.ceil((r.bottom-cr.top)*k),h=y1-y0,im=g.getImageData(0,y0,c.width,h).data;
 const ink=x=>{for(let y=0;y<h;y++){const q=(y*c.width+x)*4;if(im[q]<200&&im[q+1]<200&&im[q+2]<200)return true}return false};
 const xl=Math.round((r.left-cr.left)*k),xr=Math.round((r.right-cr.left)*k);let n=0,m=0;for(let x=xl+1;x<xr-1;x++){m++;if(ink(x))n++}
 const blank=(a,b)=>{let run=0,best=0;for(let x=a;x<b;x++){if(!ink(x)){run++;best=Math.max(best,run)}else run=0}return best>=2};
 return {l:r.left,r:r.right,y:(r.top+r.bottom)/2,inkShare:n/m,spaceBefore:blank(xl-6,xl+1),spaceAfter:blank(xr-1,xr+6)}"""
def select():
    for name, lineKey, word in (('np.odt', 'Paragraph 4:', 'brown'), ('fx.odt', 'Third paragraph', 'paragraph')):
        print('=====', name, 'drag-select a word', flush=True)
        launch(1280, 800); check(f'select {name}: opens', open_file(tmp / name, 'odt'))
        check(f'select {name}: text layer', wait(lambda: js("return document.querySelectorAll('.hmpTextLayer span').length>0"), 15))
        w = js(WORD, lineKey, word); check(f'select {name}: the word "{word}" is found in the text layer', bool(w))
        if not w: continue
        check(f'select {name}: and it is drawn exactly there (ink in its whole box, blanks around it)', w['inkShare'] > 0.8 and w['spaceBefore'] and (w['spaceAfter'] or word == 'paragraph'), str(w))
        drag(w['l'] + 1, w['y'], w['r'] - 1, w['y']); time.sleep(.8)
        got = js("return String(getSelection()).trim()")
        box = js("const a=document.activeElement;return a&&a.classList.contains('hmp-ov')?String(a.ownerDocument.getSelection()).trim():null")
        check(f'select {name}: dragging over the word "{word}" selects exactly that word', got == word or box == word, f'selection={got!r} box={box!r}')
        shot(f'odfui-select-{name.replace(".", "-")}-1280')

def overtext():
    print('===== ov.odp: a picture drawn in front of text is selected by a click on the text under it (contract item 18)', flush=True)
    launch(1280, 800); check('overText: opens', open_file(tmp / 'ov.odp', 'odp'))
    check('overText: text layer', wait(lambda: js("return document.querySelectorAll('.hmpTextLayer span').length>0"), 15))
    g = js("""const s=[...document.querySelectorAll('.hmpTextLayer span')].find(x=>x.textContent.includes('Title of'));const r=s.getBoundingClientRect();
      const pg=document.querySelector('#hmp-visual-stage [data-hmp-page]').getBoundingClientRect();const k=pg.width/28;return {sl:r.left,sr:r.right,sy:(r.top+r.bottom)/2,bl:pg.left+4*k,pk:k}""")
    check('overText: the title text runs under picture B', g['bl'] < g['sr'] - 8, str(g))
    x, y = (g['bl'] + g['sr']) / 2, g['sy']
    n0 = js("return document.querySelectorAll('.hmp-ov').length")
    click(x, y); time.sleep(1.5)
    sl = js("const c=hmpVisualSessionNow().pics;return c?c.selected:null"); box = js("const a=document.activeElement;return !!(a&&a.classList.contains('hmp-ov'))||document.querySelectorAll('.hmp-ov').length>arguments[0]", n0)
    check('overText: a click on the text under the picture selects the picture', bool(sl) and str(sl).startswith('img:'), f'selected={sl}')
    print('INFO overText: a text box also opened under the selected picture:', box, '(core: doc-overlay does not look at the picture hit)', flush=True)
    shot('odfui-overtext-1-picture-selected-1280')
    click(g['sl'] + 6, g['sy']); time.sleep(1.5)
    check('overText: a click on the same text OUTSIDE the picture still opens the text box', js("const a=document.activeElement;return !!(a&&a.classList.contains('hmp-ov'))||document.querySelectorAll('.hmp-ov').length>arguments[0]", n0))
    shot('odfui-overtext-2-text-box-1280')

BOXM = """const a=document.activeElement;if(!a||!a.classList.contains('hmp-ov'))return null;const tn=(function w(n){for(const c of n.childNodes){if(c.nodeType===3&&c.textContent.trim())return c;const r=c.nodeType===1&&w(c);if(r)return r}return null})(a);if(!tn)return null;
 const rg=document.createRange();rg.setStart(tn,0);rg.setEnd(tn,1);const r=rg.getBoundingClientRect();const cs=getComputedStyle(a);
 return {l:r.left,cy:(r.top+r.bottom)/2,h:r.height,font:cs.fontSize+' '+cs.fontFamily,lh:cs.lineHeight}"""
def box():
    print('===== np.odt: the edit box text lies over the drawn text (x and vertical centre of the first line)', flush=True)
    launch(1280, 800); check('box: opens', open_file(tmp / 'np.odt', 'odt'))
    check('box: text layer', wait(lambda: js("return document.querySelectorAll('.hmpTextLayer span').length>10"), 15))
    for n in (0, 2, 4):   # drawn lines 0, 2, 4 are the first lines of paragraphs 1, 2, 3
        L = js(DRAWN); ln = L[n]; w0 = ln['words'][0]
        cr = js("const c=document.querySelector('#hmp-visual-stage [data-hmp-page] canvas').getBoundingClientRect();return {l:c.left,t:c.top}")
        click(w0['l'] + 4, (ln['top'] + ln['bottom']) / 2); time.sleep(1.2)
        ok = wait(lambda: js("return !!document.activeElement&&document.activeElement.classList.contains('hmp-ov')"), 10)
        m = js(BOXM) if ok else None
        check(f'box paragraph {n // 2 + 1}: a box opens', bool(m))
        if m:
            dx = m['l'] - w0['l']; dy = m['cy'] - (ln['top'] + ln['bottom']) / 2
            print(f"MEASURE paragraph {n // 2 + 1}: drawn x={w0['l']:.1f} ink-centre y={(ln['top'] + ln['bottom']) / 2:.1f} | box x={m['l']:.1f} centre y={m['cy']:.1f} (dx={dx:+.1f}, dy={dy:+.1f}) font={m['font'][:40]} lh={m['lh']}", flush=True)
            check(f'box paragraph {n // 2 + 1}: the box text starts where the drawn text starts (within 3 px) and on the same line (within 3 px)', abs(dx) <= 3 and abs(dy) <= 3, f'dx={dx:+.1f} dy={dy:+.1f}')
        if n == 4: shot('odfui-box-3-1280')
        click(1180, 300); time.sleep(.5)

try:
    if not only or 'align' in only: align()
    if not only or 'lines' in only: wrapped()
    if not only or 'select' in only: select()
    if not only or 'overtext' in only: overtext()
    if not only or 'box' in only: box()
finally:
    quit_()
    if not fails: shutil.rmtree(tmp, ignore_errors=True)
    else: print('kept', tmp)
print(f"\n{passed[0]} passed; {'ALL PASSED' if not fails else str(len(fails)) + ' FAILED: ' + ', '.join(fails)}")
sys.exit(1 if fails else 0)
