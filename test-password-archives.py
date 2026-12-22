#!/usr/bin/env python3.12
"""Headless-Firefox test of password-protected RAR and 7z archives: shared prompt -> unpack -> archive listing / comic viewer.
Fixtures: 7z made with py7zr (LZMA2 + AES, with and without header encryption, a CB7 of one PNG, a BZip2 one for the polite 'cannot open' note);
RAR from visual-viewers/archive/tests/fixtures (small real archives, see the README there). No RAR creator exists on the build machine.
Run: taskset -c 0-15 nice -n 10 python3.12 test-password-archives.py [index_dev.html]. Temp files and profiles are deleted."""
import functools, http.server, os, pathlib, shutil, struct, sys, tempfile, threading, time, zlib
from selenium import webdriver
from selenium.webdriver.common.by import By
from selenium.webdriver.common.keys import Keys
from selenium.webdriver.firefox.options import Options
import py7zr
page = sys.argv[1] if len(sys.argv) > 1 else 'index_dev.html'
root = pathlib.Path(__file__).resolve().parent
tmp = pathlib.Path(tempfile.mkdtemp(prefix='hmp-pwa-'))
fails = []
def check(name, ok, info=''):
    print(('PASS ' if ok else 'FAIL ') + name, info)
    if not ok: fails.append(name)
def png(path):
    raw = b''.join(b'\x00' + b'\xff\x00\x00' * 8 for _ in range(8))
    def ch(t, d): return struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d))
    path.write_bytes(b'\x89PNG\r\n\x1a\n' + ch(b'IHDR', struct.pack('>IIBBBBB', 8, 8, 8, 2, 0, 0, 0)) + ch(b'IDAT', zlib.compress(raw)) + ch(b'IEND', b''))
fx = tmp / 'fx'; fx.mkdir(); src = tmp / 'src'; src.mkdir()
(src / 'readme.txt').write_text('HMPARCHIVE secret text 한글\n' * 20); (src / 'data.bin').write_bytes(os.urandom(5000)); png(src / 'page1.png')
AES = {'id': py7zr.FILTER_CRYPTO_AES256_SHA256}; LZ = {'id': py7zr.FILTER_LZMA2, 'preset': 5}
def mk7(name, filters, pw=None, hdr=False, files=('readme.txt', 'data.bin')):
    with py7zr.SevenZipFile(fx / name, 'w', filters=filters, password=pw, header_encryption=hdr) as z:
        for f in files: z.write(src / f, f)
PW = 'pässword 1'
mk7('enc.7z', [LZ, AES], PW); mk7('hdr.7z', [LZ, AES], PW, True); mk7('plain.7z', [LZ]); mk7('comic.cb7', [LZ, AES], PW, files=('page1.png',))
mk7('bz.7z', [{'id': py7zr.FILTER_BZIP2}, AES], PW)
fixt = root / 'visual-viewers/archive/tests/fixtures'
for n in ('rar5-psw.rar', 'rar5-hpsw.rar', 'rar4-encrypted-filenames.rar'): shutil.copy(fixt / n, fx / n)
h = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(root)); h.log_message = lambda *a, **k: None
srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), h); threading.Thread(target=srv.serve_forever, daemon=True).start()
url = f'http://127.0.0.1:{srv.server_address[1]}/{page}'
prof = tempfile.mkdtemp(prefix='ffp-')
o = Options(); o.add_argument('-headless'); o.add_argument('-profile'); o.add_argument(prof); o.add_argument('--width=1280'); o.add_argument('--height=800')
d = webdriver.Firefox(options=o); js = d.execute_script
d.get(url); time.sleep(6)
def open_file(p): d.find_element(By.ID, 'midi').send_keys(str(p))
def dlg(wait=40):
    for _ in range(wait):
        r = js("const x=document.querySelector('dialog[data-hmp-password]');return x?{open:x.open,err:x.querySelector('[role=alert]').textContent,msg:x.querySelector('#hmp-pw-msg').textContent}:null")
        if r: return r
        time.sleep(.5)
def type_pw(pw):
    i = d.find_element(By.CSS_SELECTOR, 'dialog[data-hmp-password] input'); i.send_keys(pw); i.send_keys(Keys.ENTER)
def body_has(s, wait=30):
    for _ in range(wait * 2):
        if s in js('return document.body.innerText'): return True
        time.sleep(.5)
    return False
def close_doc():
    try: js("document.querySelectorAll('dialog[data-hmp-password]').forEach(x=>x.remove())"); d.get(url); time.sleep(4)
    except Exception: pass
def pick(name):  # click a file in the archive listing and return the preview text
    ok = js("const b=[...document.querySelectorAll('.hmparc button')].find(x=>x.textContent.startsWith(arguments[0]));if(b){b.click();return true}return false", name)
    return ok
def arc_has(s, wait=20):  # the preview pane of the archive viewer
    for _ in range(wait * 2):
        if s in js("return document.querySelector('.hmparc')?.innerText||''"): return True
        time.sleep(.5)
    return False
def case(name, path, pw, entry, marker, wrong='definitely-wrong'):
    open_file(path); r = dlg(); check(f'{name}: prompt appears', bool(r and r['open']), r and r['msg'])
    if not r: close_doc(); return
    check(f'{name}: no raw error shown first', r['err'] == '')
    type_pw(wrong); time.sleep(2); r = dlg()
    check(f'{name}: wrong password -> friendly retry', bool(r and "doesn't look right" in r['err']), r and r['err'])
    type_pw(pw); check(f'{name}: listing shows {entry}', body_has(entry, 40))
    check(f'{name}: entry opens', pick(entry) and arc_has(marker))
    check(f'{name}: decrypted hint', body_has('Decrypted view'))
    close_doc()
try:
    check('page ready', js('return !!document.getElementById("midi")'))
    case('7z AES', fx / 'enc.7z', PW, 'readme.txt', 'HMPARCHIVE secret text')
    case('7z AES + encrypted header', fx / 'hdr.7z', PW, 'readme.txt', 'HMPARCHIVE secret text')
    case('RAR5 AES (compressed+stored)', fx / 'rar5-psw.rar', 'password', 'stest1.txt', '000\n001')
    case('RAR5 encrypted header', fx / 'rar5-hpsw.rar', 'password', 'stest2.txt', '000\n001')
    case('RAR4 encrypted names', fx / 'rar4-encrypted-filenames.rar', 'password', 'a.txt', 'This is from a.txt')
    # cancel -> friendly note
    open_file(fx / 'enc.7z'); r = dlg(); d.find_element(By.XPATH, "//dialog[@data-hmp-password]//button[text()='Cancel']").click()
    check('7z: cancel -> friendly note', body_has('password protected, so it cannot be shown'), ''); close_doc()
    # unprotected archive: no prompt, listing opens
    open_file(fx / 'plain.7z'); check('plain 7z: listing without any prompt', body_has('readme.txt') and js("return !document.querySelector('dialog[data-hmp-password]')")); check('plain 7z: entry text', pick('readme.txt') and arc_has('HMPARCHIVE secret text')); close_doc()
    # CB7 comic with a password: the comic viewer shows the picture
    open_file(fx / 'comic.cb7'); r = dlg(); check('cb7: prompt appears', bool(r))
    if r:
        type_pw('nope-nope'); time.sleep(2); r = dlg(); check('cb7: wrong password -> retry', bool(r and "doesn't look right" in r['err']))
        type_pw(PW); ok = False
        for _ in range(60):
            if js("return !!document.querySelector('.hmpcmx img')"): ok = True; break
            time.sleep(.5)
        check('cb7: comic page shown after unlock', ok)
    close_doc()
    # a packing method we cannot read: polite note, never a raw error
    open_file(fx / 'bz.7z'); time.sleep(4)
    txt = js('return document.body.innerText'); check('bzip2 7z: friendly note', 'packing method that cannot be opened here' in txt or 'cannot be opened here' in txt, txt[-200:].replace('\n', ' '))
    close_doc()
finally:
    d.quit(); shutil.rmtree(prof, ignore_errors=True)
print('FAILED: ' + ', '.join(fails) if fails else 'ALL PASSED')
if not os.environ.get('HMP_KEEP'): shutil.rmtree(tmp, ignore_errors=True)
sys.exit(1 if fails else 0)
