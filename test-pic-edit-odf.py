#!/usr/bin/env python3.12
"""Headless Firefox: the ODF views now DRAW the pictures the file holds (odt ott fodt, odp otp fodp, odg otg fodg) and pic-scan/odf.mjs finds them.
Fixtures are synthetic (tests/odf_pic_fixtures.mjs). For every file: screenshot, scan() called directly with ctx.pages built like doc-picture-dom.mjs pagesNow(),
and the scan boxes are checked against the pixels the view really painted.
Run: taskset -c 0-15 nice -n 10 python3.12 test-pic-edit-odf.py [index_dev.html] [ext,ext]"""
import functools, http.server, json, os, pathlib, shutil, subprocess, sys, tempfile, threading, time
from selenium import webdriver
import os as _os, sys as _sys; _sys.path.append(_os.path.join(_os.path.dirname(_os.path.abspath(__file__)), 'tests')); import page_modules  # in-page import() gets the page's own copy of each module (same ?v tag)
from selenium.webdriver.common.by import By
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service

page = sys.argv[1] if len(sys.argv) > 1 else 'index_dev.html'
only = set(sys.argv[2].split(',')) if len(sys.argv) > 2 else None
root = pathlib.Path(__file__).resolve().parent
SCR = pathlib.Path(os.environ.get('PIC_ODF_SCRATCH', '/tmp/claude-1000/s/820384823152/scratchpad/pic-odf')); SCR.mkdir(parents=True, exist_ok=True)
tmp = pathlib.Path(tempfile.mkdtemp(prefix='hmp-odfpic-'))
NODE = os.environ.get('NODE', '/home/a/build/emsdk/node/24.19.0_64bit/bin/node')
subprocess.run([NODE, str(root / 'tests/odf_pic_fixtures_cli.mjs'), str(tmp)], check=True)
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
url = f'http://127.0.0.1:{srv.server_address[1]}/{page}'
prof = tempfile.mkdtemp(prefix='ffp-')
o = Options(); o.add_argument('-headless'); o.add_argument('-profile'); o.add_argument(prof); o.add_argument('--width=%d' % int(os.environ.get('W', 1280))); o.add_argument('--height=%d' % int(os.environ.get('H', 800)))
d = page_modules.install(webdriver.Firefox(options=o, service=Service('/home/a/.cache/selenium/geckodriver/linux64/0.37.1/geckodriver')))
js = d.execute_script
def wait(cond, t=40, step=.4):
    end = time.time() + t
    while time.time() < end:
        try:
            if cond(): return True
        except Exception: pass
        time.sleep(step)
    return False

# scan(): ctx.pages is built the way doc-picture-dom.mjs pagesNow() does (the [data-hmp-page] elements and their pt size), then the box goes through the
# adapter's boxRect to the screen and the painted pixels are read there.
SCAN = """const cb=arguments[arguments.length-1];
(async()=>{
 const s=hmpVisualSessionNow(), container=s.container, ext=arguments[0];
 const pages=[];
 for(const el of container.querySelectorAll('[data-hmp-page],[data-page],.hmp-dxp,.rtf-paper')){
  const r=el.getBoundingClientRect(); if(!r.width||!r.height) continue; const cv0=el.querySelector('canvas'); const ds=el.dataset, index=ds.hmpPage?+ds.hmpPage-1:0; let ptW,ptH;
  if(ds.hmpPtW&&ds.hmpPtH){ptW=+ds.hmpPtW;ptH=+ds.hmpPtH}else if(ds.hmpPxW){ptW=+ds.hmpPxW*.75;ptH=ds.hmpPxH?+ds.hmpPxH*.75:ptW*r.height/r.width}else if(cv0&&cv0.style.width==='100%'&&cv0.style.height==='auto'){ptW=cv0.width;ptH=cv0.height}else{ptW=(el.offsetWidth||r.width)*.75;ptH=ptW*r.height/r.width}
  pages.push({index,el,rect:{left:r.left,top:r.top,width:r.width,height:r.height},ptW,ptH});
 }
 const m=await import('/visual-viewers/pic-scan/odf.mjs?v=0');
 const sup=m.supports(ext,container); const list=sup?await m.scan({container,ext,file:s.file,api:{},pages,signal:undefined}):[];
 const cvs=[...container.querySelectorAll('canvas')];
 const out=[];
 for(const e of list){
  const p=pages.find(q=>q.index===e.page); const k=p?p.rect.width/p.ptW:0;
  const box=p?{left:p.rect.left+e.x*k,top:p.rect.top+e.y*k,width:e.width*k,height:e.height*k}:null;
  const px=[];
  if(box) for(const [fx,fy] of [[.25,.5],[.75,.5],[.5,.5],[.03,.05]]){
   let col=null; const c=p.el.querySelector('canvas');
   if(c&&c.width){const t=document.createElement('canvas');t.width=c.width;t.height=c.height;const g=t.getContext('2d');g.drawImage(c,0,0);
    const x=Math.min(c.width-1,Math.max(0,Math.floor((e.x+fx*e.width)/p.ptW*c.width))), y=Math.min(c.height-1,Math.max(0,Math.floor((e.y+fy*e.height)/p.ptH*c.height))); col=[...g.getImageData(x,y,1,1).data].slice(0,3)}
   px.push(col)}
  out.push({id:e.id,part:e.part,page:e.page,x:e.x,y:e.y,w:e.width,h:e.height,crop:e.crop,z:e.z,kind:e.kind,can:e.can,why:e.why,box,px,hasImage:typeof e.image==='function'});
 }
 let img=null; if(list[0]){const i=await list[0].image();img={mime:i.mime,w:i.pxWidth,h:i.pxHeight,n:i.bytes.length,name:i.name}}
 return {sup,out,pages:pages.map(p=>({index:p.index,ptW:p.ptW,ptH:p.ptH})),img};
 })().then(cb).catch(e=>cb({error:String(e&&e.stack||e)}));"""
def scan(ext): return d.execute_async_script(SCAN, ext)
def near(c, want, t=70): return c is not None and all(abs(a - b) <= t for a, b in zip(c, want))
RED, BLUE, GREEN, MAG = (255, 0, 0), (0, 0, 255), (0, 200, 0), (255, 0, 255)
CM = 72 / 2.54
def open_file(p, ready):
    d.get(url); time.sleep(3)
    d.find_element(By.ID, 'midi').send_keys(str(p))
    return wait(ready, 60, .5)
READY = {'odt': "return !!document.querySelector('#hmp-visual-stage [data-hmp-odf-view=odt] [data-hmp-page][data-live=true] canvas')",
         'odp': "return !!document.querySelector('#hmp-visual-stage [data-hmp-odf-view=odp] [data-hmp-page][data-live=true] canvas')",
         'odg': "return +(document.querySelector('#hmp-visual-stage [data-hmp-odg]')?.dataset.odgRendered||0)>0"}
try:
    for ext in ['odt', 'odp', 'odg', 'fodt', 'fodp', 'fodg']:
        if only and ext not in only: continue
        kind = ext[-3:]
        print('=====', ext, flush=True)
        ok = open_file(tmp / f'fx.{ext}', lambda: js(READY[kind])); check(f'{ext}: the view is shown', ok)
        if not ok:
            d.save_screenshot(str(SCR / f'odfpic-{ext}-fail.png')); continue
        time.sleep(2.5)
        shot = SCR / f'odfpic-{ext}-{d.get_window_size()["width"]}.png'; d.save_screenshot(str(shot)); print('screenshot', shot)
        r = scan(ext)
        if r.get('error'): check(f'{ext}: scan runs', False, r['error']); continue
        check(f'{ext}: the family supports this view', r['sup'])
        L = {e['id']: e for e in r['out']}
        check(f'{ext}: 3 pictures found', len(L) == 3, str(list(L)))
        if kind == 'odp': check(f'{ext}: the page box is the slide real size (28 x 15.75 cm)', abs(r['pages'][0]['ptW'] - 28 * CM) < 1 and abs(r['pages'][0]['ptH'] - 15.75 * CM) < 1, str(r['pages'][:1]))
        if kind == 'odt':
            ins, A, B = L.get('p2:0|Inline'), L.get('p3:0|A'), L.get('p3:1|B')
            check(f'{ext}: ids are place + name', ins and A and B, str(list(L)))
            tw = (21 - 4) / 2.54 * 96 + 56
            check(f'{ext}: the preview page has the real text width of the page layout', r['pages'] and abs(r['pages'][0]['ptW'] - tw * .75) < 1, str(r['pages'][:1]) + f' want ptW={tw*.75:.1f}')
            check(f'{ext}: inline picture kind and true size', ins and ins['kind'] == 'inline' and abs(ins['w'] - 3 * CM) < .6 and abs(ins['h'] - 2.25 * CM) < .6, str(ins and (ins['kind'], ins['w'], ins['h'])))
            check(f'{ext}: A and B are floating, true size 4 cm wide, B is 1 cm right and down from A', A and B and A['kind'] == 'float' and abs(A['w'] - 4 * CM) < .6 and abs(B['x'] - A['x'] - CM) < .6 and abs(B['y'] - A['y'] - CM) < .6, str(A and (A['kind'], A['x'], A['y'], A['w'])) + str(B and (B['x'], B['y'])))
            check(f'{ext}: the preview draws the inline picture (red left, blue right)', ins and near(ins['px'][0], RED) and near(ins['px'][1], BLUE), str(ins and ins['px']))
            check(f'{ext}: A is green at its corner, B (in front) is magenta in the middle', A and near(A['px'][3], GREEN) and B and near(B['px'][2], MAG), str(A and A['px']) + str(B and B['px']))
            check(f'{ext}: z of the floating pictures: A below B', A and B and A['z'] < B['z'], str(A and A['z']) + str(B and B['z']))
            check(f'{ext}: move is on for all, z only for the floating ones', all(e['can']['move'] for e in r['out']) and A['can']['z'] and B['can']['z'] and not ins['can']['z'] and 'line of text' in ins['why']['z'], str([e['can'] for e in r['out']]))
            check(f'{ext}: resize, crop, delete, copy are on', all(e['can']['resize'] and e['can']['crop'] and e['can']['delete'] and e['can']['copy'] for e in r['out']))
        else:
            A, B, C = L.get('s0:0|A'), L.get('s0:1|B'), L.get('s0:2|C')
            check(f'{ext}: A is at 2 cm, 2 cm and 6 x 4.5 cm', A and abs(A['x'] - 2 * CM) < .5 and abs(A['y'] - 2 * CM) < .5 and abs(A['w'] - 6 * CM) < .5 and abs(A['h'] - 4.5 * CM) < .5, str(A and (A['x'], A['y'], A['w'], A['h'])))
            check(f'{ext}: z order B above A, C above B', A and B and C and A['z'] < B['z'] < C['z'], str([e['z'] for e in (A, B, C) if e]))
            check(f'{ext}: top-left corner of A shows green, B shows magenta, in the view', A and near(A['px'][3], GREEN) and B and near(B['px'][2], MAG), str(A and A['px']) + str(B and B['px']))
            check(f'{ext}: C has the file\'s own crop (about 48% left and right)', C and abs(C['crop']['l'] - 0.48) < .01 and abs(C['crop']['r'] - 0.48) < .01, str(C and C['crop']))
            check(f'{ext}: all can-flags are on', all(all(e['can'].values()) for e in r['out']), str([e['can'] for e in r['out']][:1]))
        check(f'{ext}: Copy gets the original PNG', r['img'] and r['img']['mime'] == 'image/png' and r['img']['w'] == 40, str(r['img']))
        check(f'{ext}: page list has the page', bool(r['pages']), str(r['pages']))
    if not only or 'decks' in only:
        for name, (sw, sh) in {'fx43.odp': (25.4, 19.05), 'fx169.odp': (28, 15.75)}.items():
            print('=====', name, flush=True)
            ok = open_file(tmp / name, lambda: js(READY['odp'])); check(f'{name}: the view is shown', ok)
            if not ok: continue
            time.sleep(2.5); d.save_screenshot(str(SCR / f'odfpic-{name}-{d.get_window_size()["width"]}.png'))
            r = scan('odp'); L = {e['id']: e for e in r['out']}; A, B = L.get('s0:0|A'), L.get('s0:1|B')
            pg = r['pages'][0]
            check(f'{name}: page box = slide size {sw} x {sh} cm', abs(pg['ptW'] - sw * CM) < 1 and abs(pg['ptH'] - sh * CM) < 1, str(pg))
            check(f'{name}: pictures at their file coordinates, painted where the scan says', A and B and abs(A['x'] - 2 * CM) < .5 and near(A['px'][3], GREEN) and near(B['px'][2], MAG), str(A and A['px']) + str(B and B['px']))
    if not only or 'moved' in only:
        print('===== moved.odt (a saved file with moved and re-ordered pictures, opened again)', flush=True)
        ok = open_file(tmp / 'moved.odt', lambda: js(READY['odt'])); check('moved.odt: the view is shown', ok)
        if ok:
            time.sleep(2.5); d.save_screenshot(str(SCR / f'odfpic-moved-{d.get_window_size()["width"]}.png'))
            r = scan('odt'); L = {e['id']: e for e in r['out']}; A = next((e for e in r['out'] if e['id'].endswith('|A')), None); B = next((e for e in r['out'] if e['id'].endswith('|B')), None)
            top1 = next((t[1] for t in (A['part']['tops'] if A and A.get('part') else []) if t[0] == 1), None)
            left = A['part']['textLeft'] if A and A.get('part') else 0
            check('moved.odt: A is 100 pt right and 20 pt below the top of paragraph 1 (placed = reopened)', A and top1 is not None and abs(A['x'] - left - 100) < .6 and abs(A['y'] - top1 - 20) < .6, str(A and (A['x'], A['y'], top1, left)))
            check('moved.odt: B is 110 / 30 from it, 10 pt right and down of A', B and abs(B['x'] - A['x'] - 10) < .6 and abs(B['y'] - A['y'] - 10) < .6, str(B and (B['x'], B['y'])))
            check('moved.odt: A was brought to front: it is above B and covers B\'s middle in the picture', A and B and A['z'] > B['z'] and near(B['px'][2], GREEN), str(A and A['z']) + str(B and B['z']) + str(B and B['px']))
            check('moved.odt: both pictures are floating now, in paragraph 1', A and B and A['kind'] == 'float' and B['kind'] == 'float')
finally:
    try: d.quit()
    except Exception: pass
    shutil.rmtree(tmp, ignore_errors=True); shutil.rmtree(prof, ignore_errors=True)
print(f"\n{'ALL PASSED' if not fails else str(len(fails)) + ' FAILED: ' + ', '.join(fails)}")
sys.exit(1 if fails else 0)
