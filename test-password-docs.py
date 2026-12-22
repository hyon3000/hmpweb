#!/usr/bin/env python3.12
"""Headless-Firefox test of password-protected documents (shared prompt -> decrypt -> normal viewer), plus Save As with a password.
Fixtures: LibreOffice-made xls/doc/odt (python3 + UNO), our agile docx/xlsx, ZipCrypto cbz (zip tool), Ghostscript-encrypted PDF.
Run: taskset -c 0-15 nice -n 10 python3.12 test-password-docs.py [index_dev.html]. Temp files and profiles are deleted."""
import functools, http.server, os, pathlib, shutil, struct, subprocess, sys, tempfile, threading, time, zlib
from selenium import webdriver
from selenium.webdriver.common.by import By
from selenium.webdriver.common.keys import Keys
from selenium.webdriver.firefox.options import Options
NODE = '/home/a/build/emsdk/node/24.19.0_64bit/bin/node'
page = sys.argv[1] if len(sys.argv) > 1 else 'index_dev.html'
root = pathlib.Path(__file__).resolve().parent
tmp = pathlib.Path(tempfile.mkdtemp(prefix='hmp-pw-')); shot = pathlib.Path(os.environ.get('HMP_SHOT_DIR', tmp))
fails = []
def check(name, ok, info=''):
    print(('PASS ' if ok else 'FAIL ') + name, info)
    if not ok: fails.append(name)
# ---- fixtures ----
def png(path):
    raw = b''.join(b'\x00' + b'\xff\x00\x00' * 8 for _ in range(8))
    def ch(t, d): return struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d))
    path.write_bytes(b'\x89PNG\r\n\x1a\n' + ch(b'IHDR', struct.pack('>IIBBBBB', 8, 8, 8, 2, 0, 0, 0)) + ch(b'IDAT', zlib.compress(raw)) + ch(b'IEND', b''))
fx = tmp / 'fx'; fx.mkdir()
subprocess.run(['python3', str(root / 'tools/gen-password-fixtures-lo.py'), str(fx), str(tmp / 'lo')], check=True, timeout=300, stdout=subprocess.DEVNULL)
subprocess.run([NODE, str(root / 'tools/gen-password-fixtures.mjs'), str(fx)], check=True, stdout=subprocess.DEVNULL)
png(fx / 'page1.png'); subprocess.run(['zip', '-q', '-P', 'zip-pw', 'comic.cbz', 'page1.png'], cwd=fx, check=True)
ps = fx / 'in.ps'; ps.write_text('%!PS\n/Helvetica findfont 24 scalefont setfont 72 700 moveto (PDFSECRET words here) show showpage\n')
subprocess.run(['gs', '-q', '-dNOPAUSE', '-dBATCH', '-sDEVICE=pdfwrite', '-dCompatibilityLevel=1.6', '-o', str(fx / 'plain.pdf'), str(ps)], check=True)
subprocess.run(['gs', '-q', '-dNOPAUSE', '-dBATCH', '-sDEVICE=pdfwrite', '-sOwnerPassword=owner-pw', '-sUserPassword=pdf-pw', '-dEncryptionR=3', '-dKeyLength=128', '-dPDFSETTINGS=/default', '-o', str(fx / 'enc.pdf'), str(ps)], check=True)
h = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(root)); h.log_message = lambda *a, **k: None
srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), h); threading.Thread(target=srv.serve_forever, daemon=True).start()
url = f'http://127.0.0.1:{srv.server_address[1]}/{page}'
prof = tempfile.mkdtemp(prefix='ffp-')
o = Options(); o.add_argument('-headless'); o.add_argument('-profile'); o.add_argument(prof); o.add_argument('--width=1280'); o.add_argument('--height=800')
d = webdriver.Firefox(options=o); js = d.execute_script
d.get(url); time.sleep(6)
def open_file(p): d.find_element(By.ID, 'midi').send_keys(str(p))
def dlg():
    for _ in range(40):
        r = js("const x=document.querySelector('dialog[data-hmp-password]');return x?{open:x.open,err:x.querySelector('[role=alert]').textContent,msg:x.querySelector('#hmp-pw-msg').textContent}:null")
        if r: return r
        time.sleep(.5)
def type_pw(pw, submit=True, frame=None):
    i = d.find_element(By.CSS_SELECTOR, 'dialog[data-hmp-password] input'); i.send_keys(pw)
    if submit: i.send_keys(Keys.ENTER)
def body_has(s, wait=20):
    for _ in range(wait * 2):
        if js('return document.body.innerText').find(s) >= 0 or js("return [...document.querySelectorAll('*')].some(e=>e.shadowRoot&&e.shadowRoot.textContent.includes(arguments[0]))", s): return True
        time.sleep(.5)
    return False
def close_doc():
    try: js("document.querySelectorAll('dialog[data-hmp-password]').forEach(x=>x.remove())"); d.get(url); time.sleep(4)
    except Exception: pass
def case(name, path, pw, marker, wrong='definitely-wrong'):
    open_file(path); r = dlg(); check(f'{name}: prompt appears', bool(r and r['open']), r and r['msg'])
    if not r: close_doc(); return
    check(f'{name}: no raw error shown first', r['err'] == '')
    if name.startswith('docx agile'): d.save_screenshot(str(shot / 'password-prompt.png'))
    type_pw(wrong); time.sleep(3); r = dlg()
    check(f'{name}: wrong password -> friendly retry', r and "doesn't look right" in r['err'], r and r['err'])
    type_pw(pw); check(f'{name}: right password shows document', body_has(marker, 40))
    check(f'{name}: decrypted hint', body_has('Decrypted view'))
    close_doc()
def cancel_case(name, path):
    open_file(path); r = dlg(); d.find_element(By.XPATH, "//dialog[@data-hmp-password]//button[text()='Cancel']").click()
    check(f'{name}: cancel -> friendly note', body_has('password protected, so it cannot be shown'), '')
    close_doc()
PWD = 'p@ss wörd'
try:
    check('page ready', js('return !!document.getElementById("midi")'))
    case('docx agile', fx / 'agile.docx', PWD, 'HMPWORD')
    case('docx standard', fx / 'standard.docx', PWD, 'HMPWORD')
    case('xlsx agile', fx / 'agile.xlsx', PWD, 'HMPCELL')
    case('xls RC4', fx / 'enc.xls', 's3cret!', 'HMPCELL')
    case('doc RC4', fx / 'enc.doc', 's3cret!', 'HMPWORD')
    case('odt AES', fx / 'enc.odt', 's3cret!', 'HMPWORD')
    cancel_case('docx', fx / 'agile.docx')
    # cbz: the ebook viewer shows the first page as an image
    open_file(fx / 'comic.cbz'); r = dlg(); check('cbz zipcrypto: prompt appears', bool(r))
    if r:
        type_pw('bad-bad'); time.sleep(2); r = dlg(); check('cbz: wrong password -> retry message', r and "doesn't look right" in r['err'])
        type_pw('zip-pw'); time.sleep(6); check('cbz: comic page shown', js("return !!document.querySelector('canvas,img')"))
    close_doc()
    # pdf: PDF.js (decrypts) + our dialog inside the viewer frame
    open_file(fx / 'enc.pdf'); time.sleep(8)
    fr = d.find_elements(By.CSS_SELECTOR, 'iframe[title="PDF document reader"]')
    check('pdf: viewer frame present', len(fr) == 1)
    if fr:
        d.switch_to.frame(fr[0])
        r = dlg(); check('pdf: shared prompt appears in the viewer', bool(r and r['open']))
        if r:
            type_pw('nope'); time.sleep(3); r = dlg(); check('pdf: wrong password -> friendly retry', r and "doesn't look right" in r['err'], r and r['err'])
            type_pw('pdf-pw'); ok = False
            for _ in range(40):
                if 'PDFSECRET' in js("return document.querySelector('#viewer')?.innerText||''"): ok = True; break
                time.sleep(.5)
            check('pdf: right password shows text', ok)
        d.switch_to.default_content()
    # ---- Save As with a password: shared component visibility + hint texts, and a saved-with-password file reopens only through the prompt ----
    r = d.execute_async_script("""const done=arguments[arguments.length-1];(async()=>{const m=await import('/visual-viewers/password/save-password.mjs?v=2');const out={};
      for (const [ext,dec] of [['docx',false],['xlsx',true],['odt',false],['pdf',false],['csv',false],['txt',false],['doc',false]]) { const h=document.createElement('p'); document.body.append(h); const shown=m.sync(h,{ext,decrypted:dec});
        out[ext]={shown,hidden:h.hidden,label:h.querySelector('label')?.textContent||'',hint:h.querySelector('#save-as-pw-hint')?.textContent||''}; h.remove(); }
      done(out)})()""")
    check('save box shown only for formats with a password writer', r['docx']['shown'] and r['xlsx']['shown'] and r['odt']['shown'] and r['pdf']['shown'] and not any(r[e]['shown'] for e in ('csv', 'txt', 'doc')), str({k: v['shown'] for k, v in r.items()}))
    check('save box label: plain file', r['docx']['label'] == 'Password (optional)')
    check('save box label: decrypted-origin file', r['xlsx']['label'].startswith('Password for the saved file (leave empty to save without a password)'))
    check('save hint with empty box', r['xlsx']['hint'] == 'The saved file will have no password.' and r['docx']['hint'] == 'The saved file will not have a password.')
    d.execute_async_script("""const done=arguments[arguments.length-1];(async()=>{const m=await import('/visual-viewers/password/save-password.mjs?v=2');
      const plain=new Blob([Uint8Array.from(atob(arguments[0]),c=>c.charCodeAt(0))]);const enc=await m.encryptBlob(plain,'docx','saved-pw');const dt=new DataTransfer();dt.items.add(new File([enc],'saved.docx'));
      const i=document.getElementById('midi');i.files=dt.files;i.dispatchEvent(new Event('change',{bubbles:true}));done('ok')})()""", __import__('base64').b64encode((fx / 'plain.docx').read_bytes()).decode())
    time.sleep(1)
    r = dlg(); check('saved-with-password docx: reopening asks for the password', bool(r and r['open']), r and r['msg'])
    if r:
        type_pw('saved-pw'); check('saved-with-password docx: opens with the new password', body_has('HMPWORD', 40))
    close_doc()
    # PDF: plain PDF saved with password X reopens only through the prompt with X
    d.execute_async_script("""const done=arguments[arguments.length-1];(async()=>{const m=await import('/visual-viewers/password/save-password.mjs?v=2');
      const plain=new Blob([Uint8Array.from(atob(arguments[0]),c=>c.charCodeAt(0))]);const enc=await m.encryptBlob(plain,'pdf','saved-pdf-pw');const dt=new DataTransfer();dt.items.add(new File([enc],'saved.pdf',{type:'application/pdf'}));
      const i=document.getElementById('midi');i.files=dt.files;i.dispatchEvent(new Event('change',{bubbles:true}));done('ok')})()""", __import__('base64').b64encode((fx / 'plain.pdf').read_bytes()).decode())
    time.sleep(8)
    fr = d.find_elements(By.CSS_SELECTOR, 'iframe[title="PDF document reader"]'); check('saved pdf: viewer frame present', len(fr) == 1)
    if fr:
        d.switch_to.frame(fr[0]); r = dlg(); check('saved-with-password pdf: reopening asks for the password', bool(r and r['open']))
        if r:
            type_pw('nope'); time.sleep(3); r = dlg(); check('saved pdf: wrong password -> friendly retry', r and "doesn't look right" in r['err'], r and r['err'])
            type_pw('saved-pdf-pw'); ok = False
            for _ in range(40):
                if 'PDFSECRET' in js("return document.querySelector('#viewer')?.innerText||''"): ok = True; break
                time.sleep(.5)
            check('saved pdf: opens with the new password', ok)
        d.switch_to.default_content()
    close_doc()
finally:
    d.quit(); shutil.rmtree(prof, ignore_errors=True)
    if not os.environ.get('HMP_SHOT_DIR'): pass
print('FAILED: ' + ', '.join(fails) if fails else 'ALL PASSED')
if not os.environ.get('HMP_KEEP'): shutil.rmtree(tmp, ignore_errors=True)
sys.exit(1 if fails else 0)
