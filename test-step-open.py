# Headless Firefox test: a FreeCAD/Open CASCADE AP214 STEP file opens as a shaded solid (synthetic file only).
#  1 generated block-with-hole STEP (multi-line entities, complex units, B-spline edge, colour) with a Korean name -> 3D viewer, triangles drawn
#  2 no console errors / no raw error text
# Usage: python3.12 test-step-open.py [screenshot_dir]   (needs network once for the pinned occt-import-js CDN fallback)
import sys, os, time, tempfile, subprocess, shutil
from selenium import webdriver
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service
from selenium.webdriver.common.by import By
ROOT = os.path.dirname(os.path.abspath(__file__)); PORT = int(os.environ.get('PORT') or 0) or (lambda s: (s.bind(('127.0.0.1', 0)), s.getsockname()[1], s.close())[1])(__import__('socket').socket())   # a free port unless PORT is set: parallel runs never share a server
OUT = sys.argv[1] if len(sys.argv) > 1 else None
if OUT: os.makedirs(OUT, exist_ok=True)
tmp = tempfile.mkdtemp(prefix='stepopen')
f = os.path.join(tmp, '블록 구멍-테스트.step')
subprocess.check_call([sys.executable, os.path.join(ROOT, 'visual-viewers/cad-assets/tests/make-step-fixture.py'), f])
srv = subprocess.Popen([sys.executable, '-m', 'http.server', str(PORT), '--bind', '127.0.0.1', '-d', ROOT], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); time.sleep(1.2)
o = Options(); o.add_argument('-headless'); o.binary_location = '/usr/bin/firefox'; o.add_argument('-profile'); o.add_argument(tempfile.mkdtemp(prefix='stepff'))
d = webdriver.Firefox(options=o, service=Service(os.environ.get('GECKO', '/home/a/.cache/selenium/geckodriver/linux64/0.37.1/geckodriver')))
bad = []; n_ok = 0
def check(c, msg):
    global n_ok
    print(('ok   ' if c else 'FAIL ') + msg, flush=True)
    if c: n_ok += 1
    else: bad.append(msg)
try:
    d.set_window_size(1280, 800); d.get('http://127.0.0.1:%d/index_dev.html' % PORT); time.sleep(2.5)
    d.execute_script("window.__errs=[];addEventListener('error',e=>__errs.push(e.message));addEventListener('unhandledrejection',e=>__errs.push('rej '+((e.reason&&e.reason.message)||e.reason)));const ce=console.error;console.error=function(){__errs.push('ce '+[...arguments].map(String).join(' '));ce.apply(console,arguments)}")
    d.find_element(By.ID, 'midi').send_keys(f)
    ok = False
    for _ in range(60):
        time.sleep(1)
        if d.execute_script("const c=document.querySelector('canvas[data-cad-count]');return !!c&&Number(c.dataset.cadCount)>100"): ok = True; break
    check(ok, 'STEP with Korean name opens in the 3D viewer: %s' % d.execute_script("return document.querySelector('canvas[data-cad-count]')?.dataset.cadCount"))
    check(d.execute_script("return !/could not|failed|Error/i.test(document.body.innerText)"), 'no error text shown')
    check(d.execute_script("return window.__errs.length")==0, 'no console errors: %s' % d.execute_script("return window.__errs"))
    if OUT: d.save_screenshot(os.path.join(OUT, 'step-synthetic.png'))
finally:
    d.quit(); srv.kill(); shutil.rmtree(tmp, ignore_errors=True)
print('%d ok, %d failed' % (n_ok, len(bad))); sys.exit(1 if bad else 0)
