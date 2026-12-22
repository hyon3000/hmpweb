#!/usr/bin/env python3.12
"""Headless-Firefox test: password-protected HWPX, HWP 5 distribution documents, and the unsupported HWP cases.
The user's Hancom samples are private: read from ~/Downloads, never copied into the repo; every case is skipped when its file is absent.
  123.hwpx (pw 11111, text 123) -> prompt, wrong, right -> '123' visible, cancel -> friendly note
  1234.hwp (distribution, text 1234) -> opens WITHOUT a prompt, shows '1234' and the 'distribution' note; wrong password stays locked; 11111 unlocks
  123.hwp (HWP 5 password) and 1234.hwpx (HWPX distribution) -> friendly 'cannot be opened here' notes
Run: taskset -c 0-15 nice -n 10 python3.12 test-password-hwp.py [index_dev.html]   (HMP_SHOT_DIR = where screenshots go)"""
import functools, http.server, os, pathlib, shutil, sys, tempfile, threading, time
from selenium import webdriver
from selenium.webdriver.common.by import By
from selenium.webdriver.common.keys import Keys
from selenium.webdriver.firefox.options import Options
page = sys.argv[1] if len(sys.argv) > 1 else 'index_dev.html'
root = pathlib.Path(__file__).resolve().parent; dl = pathlib.Path.home() / 'Downloads'
tmp = pathlib.Path(tempfile.mkdtemp(prefix='hmp-pwhwp-')); shot = pathlib.Path(os.environ.get('HMP_SHOT_DIR', tmp)); fails = []
def check(n, ok, info=''):
    print(('PASS ' if ok else 'FAIL ') + n, info)
    if not ok: fails.append(n)
need = [n for n in ('123.hwpx', '1234.hwp', '123.hwp', '1234.hwpx') if (dl / n).exists()]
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
def load(name):
    p = tmp / name; shutil.copy(dl / name, p); d.get(url); time.sleep(5); d.find_element(By.ID, 'midi').send_keys(str(p))
def type_pw(pw):
    i = d.find_element(By.CSS_SELECTOR, 'dialog[data-hmp-password] input'); i.send_keys(pw); i.send_keys(Keys.ENTER); time.sleep(2)
try:
    if '123.hwpx' in need:
        load('123.hwpx'); r = dlg(); check('123.hwpx: prompt appears', bool(r))
        if r:
            type_pw('definitely-wrong'); r = dlg(); check('123.hwpx: wrong password -> friendly retry', bool(r and "doesn't look right" in r['err']), r and r['err'])
            type_pw('11111'); check('123.hwpx: right password shows 123', has('123')); check('123.hwpx: decrypted hint', has('Decrypted view'))
            time.sleep(2); d.save_screenshot(str(shot / 'hwp-password-123hwpx.png'))
        load('123.hwpx'); r = dlg()
        if r:
            js("[...document.querySelectorAll('dialog[data-hmp-password] button')].find(b=>b.textContent==='Cancel').click()")
            check('123.hwpx: cancel -> friendly protected note', has('password protected'))
    if '1234.hwp' in need:
        load('1234.hwp'); check('1234.hwp: shows 1234 without asking for a password', has('1234') and noprompt())
        check('1234.hwp: read-only note with Enter password', has('This is a distribution document. Enter its password to edit it.') and has('Enter password'))
        d.save_screenshot(str(shot / 'hwp-password-1234hwp.png'))
        js("[...document.querySelectorAll('[data-hmp-pw-note] button')].find(b=>b.textContent==='Enter password').click()")
        r = dlg(); check('1234.hwp: Enter password opens the prompt', bool(r))
        if r:
            type_pw('00000'); r = dlg(); check('1234.hwp: wrong password -> friendly retry, still locked', bool(r and "doesn't look right" in r['err']), r and r['err'])
            type_pw('11111'); check('1234.hwp: 11111 unlocks editing', has('Editing is unlocked'))
    if '123.hwp' in need:
        load('123.hwp'); check('123.hwp: friendly note for the unsupported HWP password format', has('own password method') and noprompt())
    if '1234.hwpx' in need:
        load('1234.hwpx'); check('1234.hwpx: friendly note for HWPX distribution document', has('distribution document (HWPX)') and noprompt())
finally:
    d.quit(); shutil.rmtree(prof, ignore_errors=True); shutil.rmtree(tmp, ignore_errors=True) if not os.environ.get('HMP_SHOT_DIR') else None
print('FAILED: ' + ', '.join(fails) if fails else 'ALL PASSED'); sys.exit(1 if fails else 0)
