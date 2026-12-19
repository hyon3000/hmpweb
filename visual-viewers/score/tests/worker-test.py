# Headless Firefox test of score-worker.mjs: scroll render, page render, export, memory measurement. Usage: python3 worker-test.py <hmpscore path> <outdir> [top]
import sys, os, time, json, subprocess, tempfile
from selenium import webdriver
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service
src, out = sys.argv[1], sys.argv[2]
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '../../..'))
PORT = 18867
srv = subprocess.Popen(['taskset', '-c', '0-2', 'nice', '-n', '19', 'python3', '-m', 'http.server', str(PORT), '--bind', '127.0.0.1', '-d', ROOT], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
time.sleep(1.2)
o = Options(); o.add_argument('-headless'); o.binary_location = '/usr/bin/firefox'
o.add_argument('-profile'); o.add_argument(tempfile.mkdtemp(prefix='ffp'))
d = webdriver.Firefox(options=o, service=Service(os.environ.get('GECKO', '/home/a/.cache/selenium/geckodriver/linux64/0.37.1/geckodriver')))
def run(js, *a):
    return d.execute_async_script("const done=arguments[arguments.length-1]; (async()=>{try{ const r=await (async()=>{" + js + "})(); done({ok:r}) }catch(e){ done({err:String(e&&e.stack||e)}) }})()", *a)
try:
    d.set_window_size(1200, 1000)
    d.get('http://127.0.0.1:%d/visual-viewers/score/tests/worker-test.html' % PORT)
    for _ in range(50):
        if d.execute_script('return !!window.hwReady'): break
        time.sleep(0.2)
    os.makedirs(out, exist_ok=True)
    rel = '/' + os.path.relpath(os.path.abspath(src), ROOT)
    r = run("await hw.init(1100, 900); return await hw.open(arguments[0]);".replace('arguments[0]', json.dumps(rel)))
    print('open', json.dumps(r)[:200])
    top = int(sys.argv[3]) if len(sys.argv) > 3 else 0
    r = run("const r = await hw.call('render', {top: %d, W: 1100, H: 900, dpr: 1, sp: 8}); return {top:r.top,next:r.next,last:r.last,total:r.total,ev:r.hits.events.length,ms:r.hits.measures.length};" % top)
    print('render', r)
    d.save_screenshot(os.path.join(out, 'scroll.png'))
    r = run("await hw.call('setView',{view:{}}); const r = await hw.call('pageCount',{W: 800}); return r;")
    print('pageCount', r)
    r = run("const r = await hw.call('renderPage', {page: 0, W: 794, H: 1123, dpr: 1}); return {pages:r.pages, known:r.pagesKnown, pw:r.pageW, ph:r.pageH, sp:r.sp, ev:r.hits.events.length, empty:r.empty};")
    print('page0', r)
    d.set_window_size(1200, 1300); time.sleep(0.3)
    d.save_screenshot(os.path.join(out, 'page0.png'))
    r = run("const r = await hw.call('renderPage', {page: 1, W: 794, H: 1123, dpr: 1}); return {pages:r.pages, known:r.pagesKnown, empty:r.empty};")
    print('page1', r); d.save_screenshot(os.path.join(out, 'page1.png'))
    r = run("const r = await hw.call('exportPage', {page: 0, kind:'svg', width: 794}); return {len:r.text.length, pages:r.pages};")
    print('exportPage svg', r)
    r = run("const r = await hw.call('export', {from:0, to:20, kind:'png', width: 1000}); return {size: r.blob ? r.blob.size : null, tooBig: r.tooBig};")
    print('export png', r)
finally:
    d.quit(); srv.terminate()
