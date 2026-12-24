"""Headless Firefox: Paint starts whichever view was saved last time (simple or Advanced).
A saved Advanced view once stopped Paint from starting: its panels drew layer thumbnails before the view existed.
Usage: python3.12 test-paint-start.py [page]   (default index_dev.html)"""
import functools, http.server, json, os, shutil, signal, sys, tempfile, threading, time
from selenium import webdriver
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service

signal.signal(signal.SIGTERM, lambda *a: sys.exit(1))
root = os.path.dirname(os.path.abspath(__file__))
page = sys.argv[1] if len(sys.argv) > 1 else 'index_dev.html'
GECKO = os.environ.get('GECKODRIVER', '/home/a/.cache/selenium/geckodriver/linux64/0.37.1/geckodriver')

passed, failed = 0, []
def check(name, ok, info=''):
    global passed
    if ok: passed += 1; print('PASS', name, flush=True)
    else: failed.append(name); print('FAIL', name, info, flush=True)

class Q(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a, **k): pass
    def handle(self):
        try: super().handle()
        except (BrokenPipeError, ConnectionResetError): pass

srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Q, directory=root))
threading.Thread(target=srv.serve_forever, daemon=True).start()
url = f'http://127.0.0.1:{srv.server_address[1]}/{page}'
prof = tempfile.mkdtemp(prefix='ffp-paint-start-')
d = None
try:
    o = Options(); o.add_argument('-headless'); o.add_argument('-profile'); o.add_argument(prof)
    d = webdriver.Firefox(options=o, service=Service(GECKO)); d.set_window_size(1280, 800); d.set_script_timeout(90)
    d.get(url); time.sleep(3)
    for adv in (False, True, False):
        name = 'Advanced' if adv else 'simple'
        d.execute_script("localStorage.setItem('hmp-paint-prefs', JSON.stringify({advanced: arguments[0]}))", adv)
        d.get(url); time.sleep(3)
        d.execute_script("window.__errs=[];addEventListener('error',e=>__errs.push('error: '+e.message));"
                         "addEventListener('unhandledrejection',e=>__errs.push('rejection: '+String(e.reason&&(e.reason.stack||e.reason.message)||e.reason)))")
        r = d.execute_async_script("const done=arguments[arguments.length-1];hmpPaint.open().then(a=>{window.__app=a&&a.app;done({ok:!!(a&&a.app),adv:a&&a.app?a.app.advanced:null})},"
                                   "e=>done({ok:false,err:String(e&&(e.stack||e.message)||e)}))")
        check(f'saved {name} view: Paint starts', r.get('ok') is True, json.dumps(r)[:300])
        check(f'saved {name} view: Paint opens in that view', r.get('adv') is adv, json.dumps(r)[:300])
        if adv:
            time.sleep(1)
            p = d.execute_script("""const rows=[...document.querySelectorAll('#dlg-paint .pt-panel-body canvas')];
              const c=rows[0];if(!c)return {rows:0};const g=c.getContext('2d').getImageData(0,0,c.width,c.height).data;let n=0;for(let i=3;i<g.length;i+=4)if(g[i])n++;
              return {rows:rows.length,painted:n}""")
            check('saved Advanced view: the Layers panel shows a layer with its thumbnail drawn', p.get('rows', 0) > 0 and p.get('painted', 0) > 0, json.dumps(p))
        errs = d.execute_script('return window.__errs') or []
        check(f'saved {name} view: no script errors', not errs, json.dumps(errs)[:400])
        d.execute_script("try{window.__app&&window.__app.shell&&window.__app.shell.close&&window.__app.shell.close()}catch(e){}")
finally:
    if d:
        try: d.quit()
        except Exception: pass
    shutil.rmtree(prof, ignore_errors=True)
    srv.shutdown()

print(f'{passed} passed; ' + ('ALL PASSED' if not failed else f'{len(failed)} FAILED: ' + '; '.join(failed)), flush=True)
sys.exit(1 if failed else 0)
