#!/usr/bin/env python3.12
"""Headless-Firefox end-to-end: edit a plain PDF, open Save As (the shared password box must show), type a password, save, and check the
saved file is an AES-256 protected PDF that opens only with that password. Screenshot: $HMP_SHOT_DIR/save-dialog-pdf.png.
Run: taskset -c 0-15 nice -n 10 python3.12 test-pdf-save-password.py"""
import functools, http.server, os, pathlib, shutil, subprocess, sys, tempfile, threading, time
from selenium import webdriver
from selenium.webdriver.common.action_chains import ActionChains
from selenium.webdriver.common.by import By
from selenium.webdriver.firefox.options import Options
root = pathlib.Path(__file__).resolve().parent; tmp = pathlib.Path(tempfile.mkdtemp(prefix='hmp-pdfsave-')); shot = pathlib.Path(os.environ.get('HMP_SHOT_DIR', tmp)); fails = []
def check(n, ok, i=''):
    print(('PASS ' if ok else 'FAIL ') + n, i); (not ok) and fails.append(n)
(tmp / 'in.ps').write_text('%!PS\n/Helvetica findfont 24 scalefont setfont 72 700 moveto (ENCSECRET hello) show showpage\n')
subprocess.run(['gs', '-q', '-dNOPAUSE', '-dBATCH', '-sDEVICE=pdfwrite', '-dCompatibilityLevel=1.6', '-o', str(tmp / 'plain.pdf'), str(tmp / 'in.ps')], check=True)
h = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(root)); h.log_message = lambda *a, **k: None
srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), h); threading.Thread(target=srv.serve_forever, daemon=True).start()
prof = tempfile.mkdtemp(prefix='ffp-'); o = Options(); o.add_argument('-headless'); o.add_argument('-profile'); o.add_argument(prof); o.add_argument('--width=1280'); o.add_argument('--height=800')
d = webdriver.Firefox(options=o); js = d.execute_script
try:
    d.get(f'http://127.0.0.1:{srv.server_address[1]}/index_dev.html'); time.sleep(6)
    d.find_element(By.ID, 'midi').send_keys(str(tmp / 'plain.pdf')); time.sleep(8)
    d.switch_to.frame(d.find_element(By.CSS_SELECTOR, 'iframe[title="PDF document reader"]'))
    sp = d.find_elements(By.CSS_SELECTOR, '.textLayer span'); time.sleep(6)
    ActionChains(d).move_to_element(sp[0]).click().pause(1).send_keys('ZZ').perform(); time.sleep(4); d.switch_to.default_content()
    js("document.getElementById('file-save-as').click()"); time.sleep(3)
    check('save box shown for an edited PDF', js("const h=document.getElementById('save-as-pw');return !h.hidden&&h.innerText.includes('Password (optional)')"))
    d.save_screenshot(str(shot / 'save-dialog-pdf.png'))
    js("window.__blobs=[];const o=URL.createObjectURL;URL.createObjectURL=b=>{window.__blobs.push(b);return o.call(URL,b)}")
    d.find_element(By.ID, 'save-as-pw-input').send_keys('e2e-pw'); d.find_element(By.XPATH, "//dialog[@id='dlg-save-as']//button[text()='Save']").click(); time.sleep(10)
    r = d.execute_async_script("""const done=arguments[arguments.length-1];(async()=>{const b=window.__blobs.filter(x=>x.size>100).pop();if(!b)return done(null);const u=new Uint8Array(await b.arrayBuffer());
      const {PdfDoc}=await import('/visual-viewers/rebuild/pdf/pdf-objs.mjs?v=222');const m=await import('/visual-viewers/password/pdf-encrypt.mjs?v=1');const doc=await PdfDoc.open(u);const e=doc.resolve(doc.trailer.Encrypt);
      done({R:e&&e.R,ok:!!(e&&await m.unlockPdf(e,'e2e-pw')),bad:!!(e&&await m.unlockPdf(e,'x'))})})()""")
    check('saved PDF is protected (R6), opens with the typed password, rejects another', bool(r and r['R'] == 6 and r['ok'] and not r['bad']), str(r))
finally:
    d.quit(); shutil.rmtree(prof, ignore_errors=True); shutil.rmtree(tmp, ignore_errors=True) if not os.environ.get('HMP_SHOT_DIR') else None
print('FAILED: ' + ', '.join(fails) if fails else 'ALL PASSED'); sys.exit(1 if fails else 0)
