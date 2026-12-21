# Headless Firefox: export dialog + a rendered PNG page. Usage: python3 export-ui.py <hmpscore> <outdir>
import sys, os, time, json, subprocess, tempfile, base64
from selenium import webdriver
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service
src, out = sys.argv[1], sys.argv[2]
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '../../..')); PORT = 18871
srv = subprocess.Popen(['taskset', '-c', '0-15', 'nice', '-n', '10', 'python3', '-m', 'http.server', str(PORT), '--bind', '127.0.0.1', '-d', ROOT], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); time.sleep(1.2)
o = Options(); o.add_argument('-headless'); o.binary_location = '/usr/bin/firefox'; o.add_argument('-profile'); o.add_argument(tempfile.mkdtemp(prefix='ffp'))
d = webdriver.Firefox(options=o, service=Service(os.environ.get('GECKO', '/home/a/.cache/selenium/geckodriver/linux64/0.37.1/geckodriver')))
def run(js):
    return d.execute_async_script("const done=arguments[arguments.length-1]; (async()=>{try{ const r=await (async()=>{" + js + "})(); done({ok:r}) }catch(e){ done({err:String(e&&e.stack||e)}) }})()")
try:
    d.set_window_size(1000, 1100); d.get('http://127.0.0.1:%d/visual-viewers/score/tests/export-ui.html' % PORT)
    for _ in range(50):
        if d.execute_script('return !!window.hwReady'): break
        time.sleep(0.2)
    os.makedirs(out, exist_ok=True); rel = '/' + os.path.relpath(os.path.abspath(src), ROOT)
    print('load', run("return await load(%s)" % json.dumps(rel)))
    print('dialog', run("return dialog()")); time.sleep(0.8); d.save_screenshot(os.path.join(out, 'dialog.png'))
    r = run("const x = await pdf({}); return {pages:x.pages,size:x.size,head:x.head,b64:x.b64}"); print('pdf', {k: r['ok'][k] for k in ('pages', 'size', 'head')} if 'ok' in r else r)
    if 'ok' in r: open(os.path.join(out, 'out.pdf'), 'wb').write(base64.b64decode(r['ok']['b64']))
    r = run("document.getElementById('host').innerHTML=''; return await png({pages:'1', dpi:96})"); print('png', r)
    d.execute_script("document.body.style.background='#fff'"); d.save_screenshot(os.path.join(out, 'page.png'))
finally:
    d.quit(); srv.terminate()
