#!/usr/bin/env python3.12
"""Headless-Firefox test: password-protected .ppt (RC4 CryptoAPI) -> shared prompt -> decrypt -> the normal PowerPoint viewer.
Fixtures are real files made by PowerPoint / Apache POI (visual-viewers/password/tests/fixtures; the 1.3 MB Windows one is optional via PPT_BIG).
Run: taskset -c 0-15 nice -n 10 python3.12 test-password-ppt.py [index_dev.html]   (HMP_SHOT_DIR = where screenshots go)"""
import functools, http.server, os, pathlib, shutil, sys, tempfile, threading, time
from selenium import webdriver
from selenium.webdriver.common.by import By
from selenium.webdriver.common.keys import Keys
from selenium.webdriver.firefox.options import Options
page = sys.argv[1] if len(sys.argv) > 1 else 'index_dev.html'
root = pathlib.Path(__file__).resolve().parent
tmp = pathlib.Path(tempfile.mkdtemp(prefix='hmp-pwppt-')); shot = pathlib.Path(os.environ.get('HMP_SHOT_DIR', tmp))
fx = root / 'visual-viewers/password/tests/fixtures'; fails = []
def check(n, ok, info=''):
    print(('PASS ' if ok else 'FAIL ') + n, info)
    if not ok: fails.append(n)
h = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(root)); h.log_message = lambda *a, **k: None
srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), h); threading.Thread(target=srv.serve_forever, daemon=True).start()
url = f'http://127.0.0.1:{srv.server_address[1]}/{page}'
prof = tempfile.mkdtemp(prefix='ffp-')
o = Options(); o.add_argument('-headless'); o.add_argument('-profile'); o.add_argument(prof); o.add_argument('--width=1280'); o.add_argument('--height=800')
d = webdriver.Firefox(options=o); js = d.execute_script
def dlg():
    for _ in range(40):
        r = js("const x=document.querySelector('dialog[data-hmp-password]');return x?{open:x.open,err:x.querySelector('[role=alert]').textContent}:null")
        if r: return r
        time.sleep(.5)
def has(s, wait=30):
    for _ in range(wait * 2):
        if s in js('return document.body.innerText') or js("return [...document.querySelectorAll('*')].some(e=>e.shadowRoot&&e.shadowRoot.textContent.includes(arguments[0]))", s): return True
        time.sleep(.5)
    return False
def case(name, src, pw, marker):
    p = tmp / name; shutil.copy(src, p)
    d.get(url); time.sleep(5); d.find_element(By.ID, 'midi').send_keys(str(p))
    r = dlg(); check(f'{name}: prompt appears', bool(r and r['open']))
    if not r: return
    i = d.find_element(By.CSS_SELECTOR, 'dialog[data-hmp-password] input'); i.send_keys('definitely-wrong'); i.send_keys(Keys.ENTER); time.sleep(2); r = dlg()
    check(f'{name}: wrong password -> friendly retry', bool(r and "doesn't look right" in r['err']), r and r['err'])
    i = d.find_element(By.CSS_SELECTOR, 'dialog[data-hmp-password] input'); i.send_keys(pw); i.send_keys(Keys.ENTER)
    check(f'{name}: right password shows the slides', has(marker)); check(f'{name}: decrypted hint', has('Decrypted view'))
    time.sleep(2); d.save_screenshot(str(shot / f'ppt-password-{name}.png'))
try:
    case('png40.ppt', fx / 'ppt-poi-png-rc4capi-40.ppt', 'password', 'Here is a PNG image')
    case('pp128.ppt', fx / 'ppt-powerpoint-rc4capi-128.ppt', 'Password1234_', 'Lorem')
    if os.environ.get('PPT_BIG'): case('big40.ppt', pathlib.Path(os.environ['PPT_BIG']), 'crypto', 'Dominic Salemno')
finally:
    d.quit(); shutil.rmtree(prof, ignore_errors=True); shutil.rmtree(tmp, ignore_errors=True) if not os.environ.get('HMP_SHOT_DIR') else None
print('FAILED: ' + ', '.join(fails) if fails else 'ALL PASSED'); sys.exit(1 if fails else 0)
