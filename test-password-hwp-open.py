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
    # ---- Save As an encrypted HWPX / old-format password HWP from the unlocked password .hwp ----
    def reopen(blobname, fname, pw, want):
        js("const dt=new DataTransfer();dt.items.add(new File([window.%s],'%s'));const i=document.getElementById('midi');i.files=dt.files;i.dispatchEvent(new Event('change',{bubbles:true}))" % (blobname, fname)); time.sleep(5)
        r = dlg(); ok1 = bool(r); check(fname + ' reopens through the password prompt', ok1)
        if r:
            type_pw('11111'); r = dlg(); check(fname + ': the old password is not accepted', bool(r and "doesn't look right" in r['err']), r and r['err'])
            type_pw(pw)
            for _ in range(40):
                if js("const b=[...document.querySelectorAll('button')].find(b=>(b.textContent==='Quick section view'||b.textContent==='Text fallback'));if(b){b.click();return true}"): break
                time.sleep(.5)
            time.sleep(3); d.save_screenshot(str(shot / ('saved-' + fname + '.png')))
            time.sleep(3); check(fname + ': new password shows the saved text ' + want, has(want))
    load('123.hwp'); r = dlg()
    if r:
        type_pw('11111'); has('Decrypted view'); time.sleep(3)
        ac = ActionChains(d); ac.w3c_actions.pointer_action.move_to_location(372, 240); ac.w3c_actions.pointer_action.click(); ac.perform(); time.sleep(4)
        ActionChains(d).send_keys('9').perform(); time.sleep(2)
        js("document.getElementById('file-save-as').click()"); time.sleep(2)
        r = js("const f=document.getElementById('save-as-format'),h=document.getElementById('save-as-pw');return {fmt:[...f.options].map(o=>o.value+'='+o.textContent),sel:f.value,label:h.querySelector('label[for=save-as-pw-input]').textContent,val:h.querySelector('#save-as-pw-input').value,hint:h.querySelector('#save-as-pw-hint').textContent,nopw:!h.querySelector('#save-as-nopw-row').hidden}")
        check('Save As: HWPX (AES-256) and HWP (Hancom password) offered, label for the protected original, nothing prefilled, empty = warning + confirm box', bool(r and r['fmt'][0] == 'hwpx=HWPX (AES-256)' and 'hwp=HWP (Hancom password)' in r['fmt'] and r['sel'] == 'hwpx' and r['label'] == 'Password for the saved HWPX (the original .hwp was password-protected)' and r['val'] == '' and 'no password' in r['hint'] and r['nopw']), str(r))
        d.save_screenshot(str(shot / 'hwp-save-as-encrypted-hwpx.png'))
        js("window.__blobs=[];const o=URL.createObjectURL;URL.createObjectURL=b=>{window.__blobs.push(b);return o.call(URL,b)}")
        btn = lambda: d.find_element(By.XPATH, "//dialog[@id='dlg-save-as']//button[text()='Save']")
        btn().click(); time.sleep(4)
        check('Save As: an empty password without the confirm is refused (no file written)', js("return window.__blobs.filter(b=>b.size>100).length") == 0 and 'password' in js("return document.querySelector('#dlg-save-as').innerText").lower())
        d.find_element(By.ID, 'save-as-pw-input').send_keys('22222'); btn().click(); time.sleep(8)
        r = d.execute_async_script("""const done=arguments[arguments.length-1];(async()=>{const b=window.__blobs.filter(x=>x.size>100).pop();if(!b)return done(null);window.__saved=b;
          const m=await import('/visual-viewers/password/odf.mjs?v=1'),c=await m.inspectOdf(b);if(!c)return done({enc:false});
          done({enc:true,old:!!(await m.unlockOdf(b,c,'11111')),neu:!!(await m.unlockOdf(b,c,'22222'))})})()""")
        check('saved HWPX is encrypted: the new password opens it, the old one does not', bool(r and r.get('enc') and r['neu'] and not r['old']), str(r))
        # now the same document as an old-format password HWP (experimental)
        ac = ActionChains(d); ac.w3c_actions.pointer_action.move_to_location(372, 240); ac.w3c_actions.pointer_action.click(); ac.perform(); time.sleep(3)
        ActionChains(d).send_keys('8').perform(); time.sleep(2)
        js("document.getElementById('file-save-as').click()"); time.sleep(2)
        js("const f=document.getElementById('save-as-format');f.value='hwp';f.dispatchEvent(new Event('change',{bubbles:true}))"); time.sleep(1)
        r = js("const h=document.getElementById('save-as-pw');return {label:h.querySelector('label[for=save-as-pw-input]').textContent,dist:!h.querySelector('#save-as-dist-box').hidden,nopw:!h.querySelector('#save-as-nopw-row').hidden}")
        check('Save As HWP: password label (not the distribution box), confirm box', bool(r and 'saved HWP' in r['label'] and not r['dist'] and r['nopw']), str(r))
        d.find_element(By.ID, 'save-as-pw-input').send_keys('33333')
        hint = js("return document.querySelector('#save-as-pw-hint').textContent"); check('Save As HWP: experimental note shown', 'Experimental' in hint and 'Hancom Office' in hint, hint)
        d.save_screenshot(str(shot / 'hwp-save-as-hancom-password.png'))
        js("window.__blobs=[]"); btn().click(); time.sleep(8)
        r = d.execute_async_script("""const done=arguments[arguments.length-1];(async()=>{const b=window.__blobs.filter(x=>x.size>100).pop();if(!b)return done(null);window.__savedhwp=b;
          const m=await import('/visual-viewers/password/hwp-dist.mjs?v=1'),w=await import('/visual-viewers/password/hwp-pw.mjs?v=1'),c=await m.inspectHwpDist(b);
          done({kind:c&&c.kind,neu:c&&c.kind==='password'?!!(await w.unlockHwpPw(c,'33333')):null,old:c&&c.kind==='password'?!!(await w.unlockHwpPw(c,'11111')):null})})()""")
        check('saved HWP is a password HWP: new password opens it, the old one does not', bool(r and r['kind'] == 'password' and r['neu'] and not r['old']), str(r))
        reopen('__savedhwp', 'saved-123.hwp', '33333', '12983')
        reopen('__saved', 'saved-123.hwpx', '22222', '1293')
    load('123.hwp'); r = dlg()
    if r:
        js("[...document.querySelectorAll('dialog[data-hmp-password] button')].find(b=>b.textContent==='Cancel').click()")
        check('123.hwp: cancel -> friendly protected note', has('password protected'))
finally:
    d.quit(); shutil.rmtree(prof, ignore_errors=True); shutil.rmtree(tmp, ignore_errors=True) if not os.environ.get('HMP_SHOT_DIR') else None
print('FAILED: ' + ', '.join(fails) if fails else 'ALL PASSED'); sys.exit(1 if fails else 0)
