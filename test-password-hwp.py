#!/usr/bin/env python3.12
"""Headless-Firefox test: password-protected HWPX, HWP 5 distribution documents, and the unsupported HWP cases.
The user's Hancom samples are private: read from ~/Downloads, never copied into the repo; every case is skipped when its file is absent.
  123.hwpx (pw 11111, text 123) -> prompt, wrong, right -> '123' visible, cancel -> friendly note
  1234.hwp (distribution, text 1234) -> opens WITHOUT a prompt, shows '1234' and the 'distribution' note; wrong password stays locked; 11111 unlocks
  1234.hwp unlocked, edited, Save As 'HWP (distribution document)' with a new password -> the saved file reopens WITHOUT a prompt, is locked,
    the new password (not the old one) unlocks it, copy / print flags read back as chosen, Print is disabled while locked (and not when the author allowed it)
  123.hwp (HWP 5 password) and 1234.hwpx (HWPX distribution) -> friendly 'cannot be opened here' notes
Run: taskset -c 0-15 nice -n 10 python3.12 test-password-hwp.py [index_dev.html]   (HMP_SHOT_DIR = where screenshots go)"""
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
def print_disabled():
    js("const m=document.querySelector('details.menu');m.open=false");  time.sleep(.3)
    js("const m=document.querySelector('details.menu');m.open=true"); time.sleep(1)
    v = js("return document.getElementById('file-print').disabled"); js("document.querySelector('details.menu').open=false"); return v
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
        check('1234.hwp: Print is greyed out with a reason while the document is locked (print flag)', print_disabled())
        js("globalThis.hmpPrint.open()"); time.sleep(1)
        check('1234.hwp: Ctrl+P / Print answers with a friendly note, no print dialog', 'turned printing off' in js("return document.getElementById('hmp-print-note')?.textContent||''") and not js("return !!document.getElementById('dlg-print')"))
        js("[...document.querySelectorAll('[data-hmp-pw-note] button')].find(b=>b.textContent==='Enter password').click()")
        r = dlg(); check('1234.hwp: Enter password opens the prompt', bool(r))
        if r:
            type_pw('00000'); r = dlg(); check('1234.hwp: wrong password -> friendly retry, still locked', bool(r and "doesn't look right" in r['err']), r and r['err'])
            type_pw('11111'); check('1234.hwp: 11111 unlocks editing', has('Editing is unlocked'))
            check('1234.hwp: after unlocking, Print is available again', not print_disabled())
    if '1234.hwp' in need:
        # ---- unlock, edit, Save As distribution document, reopen
        load('1234.hwp'); has('Enter password'); js("[...document.querySelectorAll('[data-hmp-pw-note] button')].find(b=>b.textContent==='Enter password').click()"); dlg(); type_pw('11111'); has('Editing is unlocked')
        ac = ActionChains(d); ac.w3c_actions.pointer_action.move_to_location(372, 240); ac.w3c_actions.pointer_action.click(); ac.perform(); time.sleep(4)
        ActionChains(d).send_keys('9').perform(); time.sleep(2)
        js("document.getElementById('file-save-as').click()"); time.sleep(2)
        r = js("const f=document.getElementById('save-as-format'),h=document.getElementById('save-as-pw');return {fmt:[...f.options].map(o=>o.value),sel:f.value,dist:h.querySelector('#save-as-dist').checked,copy:h.querySelector('#save-as-dist-copy').checked,print:h.querySelector('#save-as-dist-print').checked,pwShown:!h.querySelector('#save-as-pw-input').hidden,pwVal:h.querySelector('#save-as-pw-input').value}")
        check('Save As: an unlocked distribution document offers HWP first and defaults to "keep as distribution document" with its flags, nothing prefilled', r['fmt'][:2] == ['hwp', 'hwpx'] and r['sel'] == 'hwp' and r['dist'] and r['copy'] and r['print'] and r['pwShown'] and r['pwVal'] == '', str(r))
        d.save_screenshot(str(shot / 'hwp-save-as-distribution.png'))
        js("window.__blobs=[];const o=URL.createObjectURL;URL.createObjectURL=b=>{window.__blobs.push(b);return o.call(URL,b)}")
        btn = lambda: d.find_element(By.XPATH, "//dialog[@id='dlg-save-as']//button[text()='Save']")
        btn().click(); time.sleep(4)
        check('Save As: an empty distribution password is refused with a friendly message (no file is written)', js("return window.__blobs.filter(b=>b.size>100).length")==0 and 'password' in js("return document.querySelector('#dlg-save-as').innerText").lower())
        d.find_element(By.ID, 'save-as-pw-input').send_keys('22222'); js("document.getElementById('save-as-dist-print').click()"); btn().click(); time.sleep(8)
        r = d.execute_async_script("""const done=arguments[arguments.length-1];(async()=>{const b=window.__blobs.filter(x=>x.size>100).pop();if(!b)return done(null);
          const m=await import('/visual-viewers/password/hwp-dist.mjs?v=1'),rd=await import('/visual-viewers/rebuild/hwp/hwp-reader.mjs?v=228');const c=await m.inspectHwpDist(b);
          const m2=await rd.readHwp(await m.decryptHwpDist(b,c));window.__saved=b;
          done({kind:c.kind,copy:c.copyBlocked,print:c.printBlocked,newpw:await m.checkDistPassword(c,'22222'),oldpw:await m.checkDistPassword(c,'11111'),text:m.sha1Hex?m2.sections[0].blocks.map(p=>p.runs.map(r=>r.s||'').join('')).join('|'):''})})()""")
        check('saved HWP is a distribution document: new password only, copy blocked and print allowed as chosen, edited text inside', bool(r and r['kind'] == 'dist' and r['copy'] and not r['print'] and r['newpw'] and not r['oldpw'] and '9' in r['text'] and r['text'] != '1234'), str(r))
        # reopen the saved file in the same page (handed over as a picked file): no prompt, locked, edited text visible
        js("const dt=new DataTransfer();dt.items.add(new File([window.__saved],'saved-dist.hwp'));const i=document.getElementById('midi');i.files=dt.files;i.dispatchEvent(new Event('change',{bubbles:true}))"); time.sleep(5)
        check('saved HWP reopens without a password prompt, locked, with the Enter password button', has('Enter password') and noprompt() and has('This is a distribution document'))
        check('saved HWP: copy lock from the flags (print was switched off, so Print stays available)', js("return !!document.querySelector('[data-hmp-copy-locked]')||document.querySelector('#hmp-visual-stage [data-hmp-distribution]')?.dataset.hmpCopyLocked==='1'") and not print_disabled())
        js("[...document.querySelectorAll('[data-hmp-pw-note] button')].find(b=>b.textContent==='Enter password').click()")
        r = dlg(); check('saved HWP: Enter password opens the prompt', bool(r))
        if r:
            type_pw('11111'); r = dlg(); check('saved HWP: the OLD password does not unlock it', bool(r and "doesn't look right" in r['err']), r and r['err'])
            type_pw('22222'); check('saved HWP: the NEW password unlocks editing', has('Editing is unlocked'))
    if '123.hwp' in need:
        load('123.hwp'); check('123.hwp: friendly note for the unsupported HWP password format', has('own password method') and noprompt())
    if '1234.hwpx' in need:
        load('1234.hwpx'); check('1234.hwpx: friendly note for HWPX distribution document', has('distribution document (HWPX)') and noprompt())
finally:
    d.quit(); shutil.rmtree(prof, ignore_errors=True); shutil.rmtree(tmp, ignore_errors=True) if not os.environ.get('HMP_SHOT_DIR') else None
print('FAILED: ' + ', '.join(fails) if fails else 'ALL PASSED'); sys.exit(1 if fails else 0)
