#!/usr/bin/env python3.12
"""Big files in the real page: a 400 MB-section HWPX (169,040 pictures) and a 300 MB binary HWP (3,000 pictures, 75 picture files). Opens each in headless Firefox, selects a picture,
moves it, saves, and prints the time and the peak memory (RSS) of the browser process tree at each step. Manual run (minutes, GBs of RAM):
  HMP_BIG_DIR=<scratch dir> taskset -c 0-15 nice -n 10 python3.12 test-pic-edit-hwp-big.py [index_dev.html] [hwpx_MB=400] [hwp_MB=300]
Files are synthetic (visual-viewers/pic-edit/tests/hwpx-big.test.mjs and hwp-big.test.mjs write them); they are deleted at the end."""
import functools, http.server, os, pathlib, psutil, subprocess, sys, tempfile, threading, time
import signal
signal.signal(signal.SIGTERM, lambda *a: sys.exit(1))   # a `timeout` kill must run the finally block that quits the browser
from selenium import webdriver
from selenium.webdriver.common.by import By
from selenium.webdriver.common.action_chains import ActionChains
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service

page = sys.argv[1] if len(sys.argv) > 1 else 'index_dev.html'
HX, HW = (int(sys.argv[2]) if len(sys.argv) > 2 else 400), (int(sys.argv[3]) if len(sys.argv) > 3 else 300)
root = pathlib.Path(__file__).resolve().parent; NODE = '/home/a/build/emsdk/node/24.19.0_64bit/bin/node'
tmp = pathlib.Path(os.environ.get('HMP_BIG_DIR') or tempfile.mkdtemp(prefix='hmp-big-')); tmp.mkdir(parents=True, exist_ok=True)
class H(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a, **k): pass
    def handle(self):
        try: super().handle()
        except (BrokenPipeError, ConnectionResetError): pass
srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(H, directory=str(root))); threading.Thread(target=srv.serve_forever, daemon=True).start()
url = f'http://127.0.0.1:{srv.server_address[1]}/{page}'
if (root / 'visual-viewers/vendor/rhwp/rhwp_bg.wasm').exists(): url = 'file://' + str(root / page)   # the asset mirror rate-limits (429): use the local engine copy when there is one
d = None; prof = None; peak = [0]; stop = [False]
def tree_rss():
    try:
        p = psutil.Process(d.service.process.pid); return sum(c.memory_info().rss for c in [p] + p.children(recursive=True))
    except Exception: return 0
def sampler():
    while not stop[0]: peak[0] = max(peak[0], tree_rss()); time.sleep(.3)
def launch():
    global d, prof
    o = Options(); o.add_argument('-headless'); prof = tempfile.mkdtemp(prefix='ffp-'); o.add_argument('-profile'); o.add_argument(prof); o.add_argument('--width=1280'); o.add_argument('--height=900')
    d = webdriver.Firefox(options=o, service=Service('/home/a/.cache/selenium/geckodriver/linux64/0.37.1/geckodriver')); d.set_window_size(1280, 900); d.get(url); time.sleep(3)
    threading.Thread(target=sampler, daemon=True).start()
js = lambda s, *a: d.execute_script(s, *a)
def step(name, t0):
    print(f'{name}: {time.time() - t0:.1f} s, browser RSS now {tree_rss() / 1048576:.0f} MB, peak {peak[0] / 1048576:.0f} MB', flush=True)
def wait(cond, t, step_=.5):
    end = time.time() + t
    while time.time() < end:
        try:
            if cond(): return True
        except Exception: pass
        time.sleep(step_)
    return False
def run(name, path):
    t0 = time.time(); d.find_element(By.ID, 'midi').send_keys(str(path))
    shown = wait(lambda: js("return !!document.querySelector('#hmp-visual-stage canvas, #hmp-visual-stage [data-hmp-page] img, #hmp-visual-stage [data-page] img')"), 900)
    js("document.querySelectorAll('button').forEach(b=>{if(b.textContent.trim()==='Download later')b.click()})")
    step(f'{name}: document shown ({shown})', t0)
    time.sleep(3)
    g = js("""const e=document.querySelector('#hmp-visual-stage [data-hmp-page], #hmp-visual-stage [data-page]'),i=e&&e.querySelector('canvas,img');if(!i)return null;const r=i.getBoundingClientRect();return {l:r.left,t:r.top,w:r.width,h:r.height}""")
    print(name, 'page box', g, flush=True)
    if not g: return
    # the first picture of the synthetic file sits near (20, 20) pt of page 1 (the HWP: paper-relative; the HWPX: see hwpx-big.test.mjs) - click its middle; pictures are 40 x 40 pt
    k = g['w'] / 595.3; x, y = g['l'] + (20 + 20) * k, g['t'] + (20 + 20) * k
    d.set_script_timeout(900)
    def pick(x, y, label):
        t1 = time.time(); a = ActionChains(d); pa = a.w3c_actions.pointer_action; pa.move_to_location(x, y); pa.click(); a.perform()
        ok = wait(lambda: js("const c=hmpVisualSessionNow()&&hmpVisualSessionNow().pics;return !!(c&&c.selected)"), 120)
        step(f'{name}: click on a picture ({label}) -> selected = {ok}', t1); return ok
    def move_selected(label):
        L = js("const e=document.querySelector('.hmp-pic[data-sel]');if(!e)return null;const r=e.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}")
        if not L: print(name, 'no selection layer'); return False
        t2 = time.time(); a = ActionChains(d); pa = a.w3c_actions.pointer_action; pa.move_to_location(L['x'], L['y']); pa.pointer_down()
        for i in range(1, 9): pa.move_to_location(L['x'] + 6 * i, L['y'] + 4 * i); pa.pause(.03)
        pa.pointer_up(); a.perform(); time.sleep(1)
        edits = js("return [...hmpVisualSessionNow().docEdit.store.edits.keys()]"); print(name, label, 'edits', edits); step(f'{name}: move ({label})', t2)
        return any(str(e).startswith(('img:', 'pic:')) for e in edits)
    ok = pick(x, y, 'page 1')
    moved = move_selected('page 1') if ok else False
    if name == 'hwp':   # a picture deep inside: scroll to a page in the middle, click the first picture drawn there
        t4 = time.time()
        js("const s=document.querySelector('[data-hmp-scroll=\"hwp-pages\"]');const n=s.querySelectorAll('[data-page]').length;s.scrollTop=s.querySelectorAll('[data-page]')[Math.floor(n/2)].offsetTop+5")
        shown = wait(lambda: js("const s=document.querySelector('[data-hmp-scroll=\"hwp-pages\"]');const n=s.querySelectorAll('[data-page]').length;return !!s.querySelectorAll('[data-page]')[Math.floor(n/2)].querySelector('img')"), 120); step(f'{name}: middle page drawn ({shown})', t4)
        time.sleep(3)
        g2 = js("const s=document.querySelector('[data-hmp-scroll=\"hwp-pages\"]');const n=s.querySelectorAll('[data-page]').length;const i=s.querySelectorAll('[data-page]')[Math.floor(n/2)].querySelector('img');const r=i.getBoundingClientRect();return {l:r.left,t:r.top,w:r.width,n:n,pg:i.hmpPage,bigsvg:i.hmpSvg.length}")
        print(name, 'middle page', g2)
        if g2:
            k2 = g2['w'] / 595.3
            wait(lambda: js("const p=hmpVisualSessionNow().pics;return Object.values(p.existing).some(e=>e.page===arguments[0])", g2['pg'] - 1), 60)
            e = js("const p=hmpVisualSessionNow().pics;const e=Object.values(p.existing).filter(e=>e.page===arguments[0]);return e.length?{x:e[e.length-1].x,y:e[e.length-1].y,w:e[e.length-1].width,h:e[e.length-1].height,n:e.length,id:e[e.length-1].id}:null", g2['pg'] - 1)
            print(name, 'pictures known on the middle page:', e)
            if e and pick(g2['l'] + (e['x'] + e['w'] / 2) * k2, g2['t'] + (e['y'] + e['h'] / 2) * k2, f"page {g2['pg']}"): move_selected(f"page {g2['pg']}")
    if ok:
        t3 = time.time(); res = d.execute_async_script("""const cb=arguments[arguments.length-1];const de=hmpVisualSessionNow().docEdit;let n=0;
          de.exportTo({format:'same',onChunk:async c=>{n+=(typeof c==='string'?c.length:(c.size??c.byteLength))},signal:undefined,onProgress(){}}).then(()=>cb({ok:true,n}),e=>cb({ok:false,msg:String(e&&e.stack||e).slice(0,1500)}))""")
        print(name, 'Save As ->', res); step(f'{name}: Save As', t3)
    print(name, 'status text:', js("return (document.querySelector('.hmp-editbar')||{}).textContent||''")[:200])
try:
    for name, mb, script, ext in (('hwpx', HX, 'hwpx-big.test.mjs', 'hwpx'), ('hwp', HW, 'hwp-big.test.mjs', 'hwp')):
        if os.environ.get('HMP_BIG_ONLY') and os.environ['HMP_BIG_ONLY'] != name: continue
        f = tmp / f'big.{ext}'
        t0 = time.time(); subprocess.run([NODE, str(root / 'visual-viewers/pic-edit/tests' / script), str(mb), str(f)], check=False, stdout=subprocess.DEVNULL, env={**os.environ, 'HMP_LIFT_LIMITS': ''})
        print(f'{name}: built {f.stat().st_size / 1048576:.0f} MB file in {time.time() - t0:.0f} s', flush=True)
        peak[0] = 0; launch(); run(name, f)
        stop[0] = True; time.sleep(.5)
        try: d.quit()
        except Exception: pass
        stop[0] = False; f.unlink(missing_ok=True)
finally:
    stop[0] = True
    try: d.quit()
    except Exception: pass
