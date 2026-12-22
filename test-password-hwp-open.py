#!/usr/bin/env python3.12
"""Headless-Firefox test: HWP 5 file with an ordinary password (123.hwp: password 11111, text 123; private sample read from ~/Downloads, skipped when absent).
  prompt appears -> wrong password -> friendly retry -> right password shows 123 + 'Decrypted view' -> reload + cancel -> 'password protected' note
Run: taskset -c 0-15 nice -n 10 python3.12 test-password-hwp-open.py [index_dev.html]"""
import functools, http.server, os, pathlib, shutil, sys, tempfile, threading, time
from selenium import webdriver
from selenium.webdriver.common.by import By
from selenium.webdriver.common.keys import Keys
from selenium.webdriver.common.action_chains import ActionChains
from selenium.webdriver.firefox.options import Options
page = sys.argv[1] if len(sys.argv) > 1 else 'index_dev.html'
root = pathlib.Path(__file__).resolve().parent; dl = pathlib.Path.home() / 'Downloads'
tmp = pathlib.Path(tempfile.mkdtemp(prefix='hmp-pwhwp-')); shot = pathlib.Path(os.environ.get('HMP_SHOT_DIR', tmp)); fails = []
def check(n, ok, info=''):
    print(('PASS ' if ok else 'FAIL ') + n, info)
    if not ok: fails.append(n)
need = [n for n in ('123.hwp',) if (dl / n).exists()]
if not need: print('SKIP: no samples in ~/Downloads'); sys.exit(0)
h = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(root)); h.log_message = lambda *a, **k: None
srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), h); srv.handle_error = lambda *a: None; threading.Thread(target=srv.serve_forever, daemon=True).start()
url = f'http://127.0.0.1:{srv.server_address[1]}/{page}'
prof = tempfile.mkdtemp(prefix='ffp-')
o = Options(); o.add_argument('-headless'); o.add_argument('-profile'); o.add_argument(prof); o.add_argument('--width=1280'); o.add_argument('--height=800')
d = webdriver.Firefox(options=o); js = d.execute_script
ALL = "const st=document.getElementById('hmp-visual-stage')||document.body;return st.textContent+' '+[...st.querySelectorAll('*')].map(e=>e.shadowRoot?e.shadowRoot.textContent:'').join(' ')+' '+[...st.querySelectorAll('iframe')].map(f=>{try{return f.contentDocument.body.textContent}catch(e){return ''}}).join(' ')"
def has(s, wait=30):
    for _ in range(wait * 2):
        if s in js(ALL): return True
        time.sleep(.5)
    return False
def dlg(wait=20):
    for _ in range(wait * 2):
        r = js("const x=document.querySelector('dialog[data-hmp-password]');return x&&x.open?{err:x.querySelector('[role=alert]').textContent}:null")
        if r: return r
        time.sleep(.5)
def noprompt(): return js("const x=document.querySelector('dialog[data-hmp-password]');return !(x&&x.open)")
def print_disabled():
    js("const m=document.querySelector('details.menu');m.open=false");  time.sleep(.3)
    js("const m=document.querySelector('details.menu');m.open=true"); time.sleep(1)
    v = js("return document.getElementById('file-print').disabled"); js("document.querySelector('details.menu').open=false"); return v
def load(name):
    p = tmp / name; shutil.copy(dl / name, p); d.get(url); time.sleep(5); d.find_element(By.ID, 'midi').send_keys(str(p))
def type_pw(pw):
    i = d.find_element(By.CSS_SELECTOR, 'dialog[data-hmp-password] input'); i.send_keys(pw); i.send_keys(Keys.ENTER); time.sleep(2)
try:
    load('123.hwp'); r = dlg(); check('123.hwp: prompt appears', bool(r))
    if r:
        type_pw('definitely-wrong'); r = dlg(); check('123.hwp: wrong password -> friendly retry', bool(r and "doesn't look right" in r['err']), r and r['err'])
        type_pw('11111')
        # the page view draws glyphs as SVG paths; the section view carries the text itself
        for _ in range(40):
            if js("const b=[...document.querySelectorAll('button')].find(b=>b.textContent==='Quick section view');if(b){b.click();return true}"): break
            time.sleep(.5)
        time.sleep(3)
        check('123.hwp: right password shows 123', has('123')); check('123.hwp: decrypted hint', has('Decrypted view'))
        time.sleep(2); d.save_screenshot(str(shot / 'hwp-password-123hwp.png'))
    load('123.hwp'); r = dlg()
    if r:
        js("[...document.querySelectorAll('dialog[data-hmp-password] button')].find(b=>b.textContent==='Cancel').click()")
        check('123.hwp: cancel -> friendly protected note', has('password protected'))
finally:
    d.quit(); shutil.rmtree(prof, ignore_errors=True); shutil.rmtree(tmp, ignore_errors=True) if not os.environ.get('HMP_SHOT_DIR') else None
print('FAILED: ' + ', '.join(fails) if fails else 'ALL PASSED'); sys.exit(1 if fails else 0)
