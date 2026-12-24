#!/usr/bin/env python3.12
"""Headless Firefox: the ODF views now DRAW the pictures the file holds (odt ott fodt, odp otp fodp, odg otg fodg) and pic-scan/odf.mjs finds them.
Fixtures are synthetic (tests/odf_pic_fixtures.mjs). For every file: screenshot, scan() called directly with ctx.pages built like doc-picture-dom.mjs pagesNow(),
and the scan boxes are checked against the pixels the view really painted.
Run: taskset -c 0-15 nice -n 10 python3.12 test-pic-edit-odf.py [index_dev.html] [ext,ext]"""
import functools, http.server, json, os, pathlib, shutil, subprocess, sys, tempfile, threading, time
from selenium import webdriver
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
d = webdriver.Firefox(options=o, service=Service('/home/a/.cache/selenium/geckodriver/linux64/0.37.1/geckodriver'))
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
   const cx=box.left+box.width*fx, cy=box.top+box.height*fy; let col=null;
   const stack=document.elementsFromPoint(cx,cy).filter(n=>n.tagName==='CANVAS');
   for(const c of stack){const r=c.getBoundingClientRect(); if(cx<r.left||cx>r.right||cy<r.top||cy>r.bottom||!c.width) continue;
    const t=document.createElement('canvas');t.width=c.width;t.height=c.height;const g=t.getContext('2d');g.drawImage(c,0,0);
    const x=Math.min(c.width-1,Math.floor((cx-r.left)/r.width*c.width)), y=Math.min(c.height-1,Math.floor((cy-r.top)/r.height*c.height)); col=[...g.getImageData(x,y,1,1).data].slice(0,3);break}
   px.push(col)}
  out.push({id:e.id,page:e.page,x:e.x,y:e.y,w:e.width,h:e.height,crop:e.crop,z:e.z,kind:e.kind,can:e.can,why:e.why,box,px,hasImage:typeof e.image==='function'});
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
        if kind == 'odt':
            ins, A, B = L.get('n:Inline'), L.get('n:A'), L.get('n:B')
            check(f'{ext}: inline kind and size', ins and ins['kind'] == 'inline' and abs(ins['w'] - 3 * CM) < 1 and abs(ins['h'] - 2.25 * CM) < 1, str(ins and (ins['kind'], ins['w'], ins['h'])))
            check(f'{ext}: the preview draws the inline picture (red left, blue right)', ins and near(ins['px'][0], RED) and near(ins['px'][1], BLUE), str(ins and ins['px']))
            check(f'{ext}: A is green, B is magenta where the scan says', A and near(A['px'][2], GREEN) and B and near(B['px'][2], MAG), str(A and A['px']) + str(B and B['px']))
            check(f'{ext}: move and z are off in the preview with a friendly line', all(not e['can']['move'] and 'full page' in e['why']['move'] for e in r['out']))
            check(f'{ext}: resize, crop, delete, copy are on', all(e['can']['resize'] and e['can']['crop'] and e['can']['delete'] and e['can']['copy'] for e in r['out']))
        else:
            A, B, C = L.get('n:A'), L.get('n:B'), L.get('n:C')
            check(f'{ext}: A is at 2 cm, 2 cm and 6 x 4.5 cm', A and abs(A['x'] - 2 * CM) < .5 and abs(A['y'] - 2 * CM) < .5 and abs(A['w'] - 6 * CM) < .5 and abs(A['h'] - 4.5 * CM) < .5, str(A and (A['x'], A['y'], A['w'], A['h'])))
            check(f'{ext}: z order B above A, C above B', A and B and C and A['z'] < B['z'] < C['z'], str([e['z'] for e in (A, B, C) if e]))
            check(f'{ext}: top-left corner of A shows green, B shows magenta, in the view', A and near(A['px'][3], GREEN) and B and near(B['px'][2], MAG), str(A and A['px']) + str(B and B['px']))
            check(f'{ext}: C has the file\'s own crop (about 48% left and right)', C and abs(C['crop']['l'] - 0.48) < .01 and abs(C['crop']['r'] - 0.48) < .01, str(C and C['crop']))
            check(f'{ext}: all can-flags are on', all(all(e['can'].values()) for e in r['out']), str([e['can'] for e in r['out']][:1]))
        check(f'{ext}: Copy gets the original PNG', r['img'] and r['img']['mime'] == 'image/png' and r['img']['w'] == 40, str(r['img']))
        check(f'{ext}: page list has the page', bool(r['pages']), str(r['pages']))
finally:
    try: d.quit()
    except Exception: pass
    shutil.rmtree(tmp, ignore_errors=True); shutil.rmtree(prof, ignore_errors=True)
print(f"\n{'ALL PASSED' if not fails else str(len(fails)) + ' FAILED: ' + ', '.join(fails)}")
sys.exit(1 if fails else 0)
