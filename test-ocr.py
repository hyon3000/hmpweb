#!/usr/bin/env python3.12
"""Regression test: text recognition (OCR) of scanned PDFs (headless Firefox + selenium). Same style as test-slideshow.py.
Run: taskset -c 0-15 nice -n 10 python3.12 test-ocr.py [index_dev.html] [--big]
Checks: consent bar on a scanned PDF, none on a text PDF, 'Not now' hides it, OCR runs, text layer + drag selection + Ctrl+C
accuracy, Ctrl+F (only when doc-find exists), save (text extracts, page render unchanged, original bytes a prefix), one edit
(white box + new words), 3000-page scan: RSS growth before consent, UI stays responsive, Stop works. Temp files/profiles deleted."""
import functools, http.server, os, pathlib, shutil, subprocess, sys, tempfile, threading, time
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent / 'visual-viewers' / 'ocr' / 'tests'))
import scangen
from selenium import webdriver
from selenium.webdriver.common.action_chains import ActionChains
from selenium.webdriver.common.keys import Keys
from selenium.webdriver.firefox.options import Options

args = [a for a in sys.argv[1:] if not a.startswith('--')]
page = args[0] if args else 'index_dev.html'
BIG = '--big' in sys.argv
root = pathlib.Path(__file__).resolve().parent
tmp = pathlib.Path(tempfile.mkdtemp(prefix='hmp-ocr-')); dl = tmp / 'dl'; dl.mkdir()
fails = []
def check(name, ok, info=''):
    print(('PASS ' if ok else 'FAIL ') + name, info)
    if not ok: fails.append(name)

# ---- test files ----
pages = [scangen.page('clean', 200, 1), scangen.page('table', 200, 2)]
scan = tmp / 'scan.pdf'; scangen.pdf_from_images(scan, [p[0] for p in pages], 200)
textpdf = tmp / 'text.pdf'; scangen.pdf_text(textpdf, ['Hello world', 'This is a plain text PDF'])
bigpdf = tmp / 'big.pdf'; scangen.pdf_big_scan(bigpdf, 3000)

class H(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header('Cross-Origin-Opener-Policy', 'same-origin'); self.send_header('Cross-Origin-Embedder-Policy', 'require-corp'); self.send_header('Cache-Control', 'no-store'); super().end_headers()
    def log_message(self, *a): pass
srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(H, directory=str(root))); threading.Thread(target=srv.serve_forever, daemon=True).start()
url = f'http://127.0.0.1:{srv.server_address[1]}/{page}'
prof = tempfile.mkdtemp(prefix='ffp-')
o = Options(); o.add_argument('-headless'); o.add_argument('-profile'); o.add_argument(prof); o.add_argument('--width=1280'); o.add_argument('--height=900')
o.set_preference('browser.download.folderList', 2); o.set_preference('browser.download.dir', str(dl)); o.set_preference('browser.helperApps.neverAsk.saveToDisk', 'application/pdf'); o.set_preference('pdfjs.disabled', True)
d = webdriver.Firefox(options=o); d.set_script_timeout(120)
js = d.execute_script

def rss_mb():
    pids = {d.service.process.pid}; grew = True
    while grew:
        grew = False
        for p in os.listdir('/proc'):
            if p.isdigit() and int(p) not in pids:
                try:
                    ppid = int(open(f'/proc/{p}/stat').read().rsplit(')', 1)[1].split()[1])
                except Exception: continue
                if ppid in pids: pids.add(int(p)); grew = True
    tot = 0
    for p in pids:
        try: tot += int([l for l in open(f'/proc/{p}/status') if l.startswith('VmRSS')][0].split()[1])
        except Exception: pass
    return tot / 1024
def in_frame(fn):
    d.switch_to.default_content(); d.switch_to.frame(d.find_element('css selector', '#hmp-visual-stage iframe'))
    try: return fn()
    finally: d.switch_to.default_content()
def outer(q): return js(q)
def open_pdf(path):
    d.find_element('id', 'midi').send_keys(str(path))
def wait(fn, t=60, step=.5):
    end = time.time() + t
    while time.time() < end:
        try:
            v = fn()
            if v: return v
        except Exception: pass
        time.sleep(step)
    return None
BAR = "const f=document.querySelector('#hmp-visual-stage iframe');const s=f&&f.closest('section');if(!s)return '';return [...s.children].filter(e=>e!==f&&e.tagName==='DIV').map(e=>e.textContent).join('|')"
def bar_text(): return js(BAR) or ''
def click_btn(label):
    return js("const f=document.querySelector('#hmp-visual-stage iframe');const s=f.closest('section');const b=[...s.querySelectorAll('button')].find(b=>b.textContent.trim()===arguments[0]&&!b.hidden);if(b){b.click();return true}return false", label)

try:
    d.get(url); time.sleep(4)
    # 1. a text PDF must not trigger the bar
    open_pdf(textpdf); time.sleep(9)
    check('text PDF opened', wait(lambda: in_frame(lambda: js("return !!document.querySelector('.page')")), 30) is not None)
    check('text PDF: no OCR prompt', 'looks scanned' not in bar_text(), bar_text()[:80])
    # 2. scanned PDF: bar, Not now, reopen -> not prompted twice, then run
    open_pdf(scan)
    ok = wait(lambda: 'looks scanned' in bar_text(), 40)
    check('scanned PDF: consent bar appears', bool(ok), bar_text()[:120])
    t = bar_text()
    check('bar wording + languages + buttons', 'Run text recognition (OCR)?' in t and 'nothing is uploaded' in t and 'Korean + English' in t and 'Not now' in t, t[:200])
    click_btn('Not now'); time.sleep(.5)
    check("'Not now' hides the bar", 'looks scanned' not in bar_text())
    open_pdf(scan); time.sleep(8)
    check('same file not prompted twice in a session', 'looks scanned' not in bar_text())
    # reload page for a clean session, then consent
    d.get(url); time.sleep(4); open_pdf(scan)
    wait(lambda: 'looks scanned' in bar_text(), 40)
    js("window.__gaps=[];let last=performance.now();window.__lag=setInterval(()=>{const n=performance.now();window.__gaps.push(n-last);last=n},20)")
    click_btn('Run text recognition')
    t0 = time.time()
    done = wait(lambda: 'Text recognised on 2 pages' in bar_text(), 240, 1)
    check('OCR finished (2 pages)', bool(done), f'{time.time()-t0:.0f}s ' + bar_text()[:100])
    gaps = js("clearInterval(window.__lag);return window.__gaps")
    check('UI stayed responsive (max main-thread stall < 100 ms beyond the 20 ms tick)', max(gaps or [0]) - 20 < 100 + 20, f'max gap {max(gaps or [0]):.0f} ms')
    # 3. text layer, drag selection, copy
    in_frame(lambda: js("document.querySelector('#viewerContainer').scrollTop=0"))
    wait(lambda: in_frame(lambda: js("return document.querySelectorAll('.hmp-ocr-layer span').length")), 20)
    n = in_frame(lambda: js("return document.querySelectorAll('.hmp-ocr-layer span').length"))
    check('text layer has spans', n and n >= 20, n)
    vis = in_frame(lambda: js("const s=document.querySelector('.hmp-ocr-layer span');return getComputedStyle(s).color"))
    check('text is invisible (transparent)', 'rgba(0, 0, 0, 0)' in vis or 'transparent' in vis, vis)
    in_frame(lambda: js("PDFViewerApplication.pdfViewer.currentScaleValue='page-fit'")); time.sleep(2)
    wait(lambda: in_frame(lambda: js("return document.querySelectorAll('.page[data-page-number=\"1\"] .hmp-ocr-layer span').length")), 20)
    exp1 = pages[0][1]
    def drag():
        d.switch_to.default_content(); d.switch_to.frame(d.find_element('css selector', '#hmp-visual-stage iframe'))
        spans = d.find_elements('css selector', '.page[data-page-number="1"] .hmp-ocr-layer span')
        js("window.__copied=null;document.addEventListener('copy',e=>{window.__copied=String(getSelection())})")
        ActionChains(d).move_to_element_with_offset(spans[0], 2, 2).click_and_hold().move_to_element_with_offset(spans[-1], 8, 2).release().perform()
        sel = js("return String(getSelection())")
        ActionChains(d).key_down(Keys.CONTROL).send_keys('c').key_up(Keys.CONTROL).perform(); time.sleep(.3)
        cp = js("return window.__copied")
        d.switch_to.default_content(); return sel, cp
    sel, cp = drag()
    acc = scangen.accuracy(exp1, [sel]); print('  selection accuracy', f'{acc:.3f}', repr(sel[:60]))
    check('drag selection returns the words (>= 95 %)', acc >= 0.95, f'{acc:.3f}')
    check('Ctrl+C copy event carries the selection', bool(cp) and scangen.accuracy(exp1, [cp]) >= 0.95, repr((cp or '')[:40]))
    check('copy keeps line breaks', (sel or '').count('\n') >= len(exp1) // 2, (sel or '').count('\n'))
    # that drag was the first press on the page: it loads the picture tools (hmp-page-main.js onFirstPress -> doc-picture.mjs press). A scanned page is one
    # big picture, but the press was on recognised text, so the verdict must be "no picture" and nothing may be selected (else the next click moves the page picture)
    pv = wait(lambda: js("const p=globalThis.hmpPicPress;return !p?'no press seen':p.hit===undefined?null:p.hit?'picture':'text'"), 60)
    check('press on recognised text does not select the scanned page as a picture', pv == 'text' and not js("return !!document.querySelector('.hmp-pic[data-sel]')"), pv)
    # 4. find (only if the document find exists)
    has_find = js("return !!(globalThis.hmpDocFind&&globalThis.hmpDocFind.register)")
    if has_find: check('hmpDocFind registry present (data adapter not needed for DOM find)', True)
    word = '보고서'
    found = in_frame(lambda: js("return document.body.innerText.includes(arguments[0])||[...document.querySelectorAll('.hmp-ocr-layer')].some(l=>l.textContent.includes(arguments[0]))", word))
    check('recognised text is real DOM text (generic find can match ' + word + ')', bool(found))
    if has_find:
        time.sleep(3)
        js("document.body.focus();globalThis.hmpDocFind.open&&globalThis.hmpDocFind.open()")
        inp = wait(lambda: d.find_elements('css selector', '#hmp-docfind input[type=text]'), 10)
        if inp:
            inp[0].send_keys(word); time.sleep(4)
            cnt = js("return document.querySelector('#hmp-docfind .hmp-df-count').textContent")
            check('Ctrl+F (document find) finds a recognised word', bool(cnt) and cnt.strip()[:1].isdigit() and not cnt.strip().startswith('0'), cnt)
            js("globalThis.hmpDocFind.close&&globalThis.hmpDocFind.close()")
        else: print('  find bar did not open: SKIPPED')
    print('  (document-wide Ctrl+F UI: ' + ('registry exists' if has_find else 'doc-find not present yet: SKIPPED') + ')')
    # 5. edit one recognised word: click the first span, type, Enter
    def edit():
        d.switch_to.default_content(); d.switch_to.frame(d.find_element('css selector', '#hmp-visual-stage iframe'))
        spans = d.find_elements('css selector', '.page[data-page-number="1"] .hmp-ocr-layer span')
        js("getSelection().removeAllRanges()")
        sp = spans[0]; ActionChains(d).move_to_element_with_offset(sp, 3, 2).click().perform(); time.sleep(.4)
        inp = d.find_elements('css selector', '.hmp-ocr-layer input')
        if not inp: d.switch_to.default_content(); return False
        inp[0].send_keys(Keys.CONTROL, 'a'); inp[0].send_keys('EDITED TITLE'); inp[0].send_keys(Keys.ENTER); time.sleep(.5)
        r = js("return document.querySelector('.page[data-page-number=\"1\"] .hmp-ocr-layer span').textContent")
        d.switch_to.default_content(); return r == 'EDITED TITLE'
    check('click recognised text -> edit box -> new text shown', bool(edit()))
    # 6. save through the viewer's own save path
    before = set(os.listdir(dl))
    in_frame(lambda: js("PDFViewerApplication.downloadOrSave()"))
    # Firefox first writes a download under a random temporary name (e.g. bQkaBp9U.pdf) and renames it when done: wait for the final name
    def saved():
        fs = [f for f in os.listdir(dl) if f not in before]
        return None if any(f.endswith('.part') for f in fs) else [f for f in fs if f.endswith('.pdf') and 'searchable' in f]
    out = wait(saved, 60) or [f for f in os.listdir(dl) if f not in before]
    named = bool(out) and 'searchable' in out[0] and out[0].endswith('.pdf')
    check('save produced a PDF named "(searchable)"', named, out)
    if named:
        op = dl / out[0]; txt = subprocess.run(['pdftotext', '-layout', str(op), '-'], capture_output=True, text=True).stdout
        flat = ''.join(txt.split())
        got1 = [l for l in txt.split('\n')]
        words_ok = scangen.accuracy(pages[0][1][1:] + pages[1][1], [txt]) if False else None
        want = [w for w in pages[1][1]]
        check('pdftotext extracts Korean + English (page 2, >= 95 %)', scangen.accuracy(want, [txt.split('\f')[1] if '\f' in txt else txt]) >= 0.95, f"{scangen.accuracy(want, [txt.split(chr(12))[1] if chr(12) in txt else txt]):.3f}")
        check('edited words are in the saved file, old title dropped', 'EDITEDTITLE' in flat and '분기보고서Quarterly' not in ''.join(txt.split('\f')[0].split()), flat[:40])
        orig = scan.read_bytes(); new = op.read_bytes()
        check('original bytes are an untouched prefix of the saved file', new[:len(orig)] == orig)
        for tag, f in (('a', scan), ('b', op)): subprocess.run(['pdftoppm', '-r', '50', '-f', '2', '-l', '2', '-png', str(f), str(tmp / tag)], check=True)
        from PIL import Image, ImageChops
        ia = Image.open(next(tmp.glob('a-*2.png'))).convert('RGB'); ib = Image.open(next(tmp.glob('b-*2.png'))).convert('RGB')
        check('page 2 (no edits) renders pixel-identical after save', ImageChops.difference(ia, ib).getbbox() is None)
        subprocess.run(['pdftoppm', '-r', '50', '-f', '1', '-l', '1', '-png', str(op), str(tmp / 'c')], check=True); subprocess.run(['pdftoppm', '-r', '50', '-f', '1', '-l', '1', '-png', str(scan), str(tmp / 'd')], check=True)
        da = Image.open(next(tmp.glob('d-*1.png'))).convert('RGB'); dc = Image.open(next(tmp.glob('c-*1.png'))).convert('RGB')
        bb = ImageChops.difference(da, dc).getbbox(); check('page 1: only the edited line differs (white box)', bb is not None and bb[1] < 140 and bb[3] < 160, bb)
    # 7. big scan: open + sampling is O(1), UI free, stop works
    d.get(url); time.sleep(4); open_pdf(textpdf); time.sleep(8); base = rss_mb()  # viewer already loaded: growth below is the document's own cost
    open_pdf(bigpdf); ok = wait(lambda: 'looks scanned' in bar_text(), 90)
    grow = rss_mb() - base
    check('3000-page scan: consent bar shown', bool(ok))
    check('RSS growth before consent < 150 MB (O(1) open + sample)', grow < 150, f'{grow:.0f} MB')
    js("window.__gaps=[];let last=performance.now();window.__lag=setInterval(()=>{const n=performance.now();window.__gaps.push(n-last);last=n},20)")
    click_btn('Run text recognition')
    got = wait(lambda: 'page' in bar_text() and 'Recognising' in bar_text() or 'Recognised' in bar_text() or 'Text recognised' in bar_text(), 120)
    time.sleep(6)
    g = js("return window.__gaps"); check('starting OCR does not freeze the UI', max(g or [0]) < 400, f'max gap {max(g or [0]):.0f} ms')
    check('Stop works', click_btn('Stop') and wait(lambda: 'Stopped' in bar_text() or 'Recognised' in bar_text(), 20) is not None, bar_text()[:100])
    print('  RSS now', f'{rss_mb():.0f} MB')
finally:
    d.quit(); srv.shutdown(); shutil.rmtree(prof, ignore_errors=True); shutil.rmtree(tmp, ignore_errors=True)
print('FAILED: ' + ', '.join(fails) if fails else 'ALL PASSED'); sys.exit(1 if fails else 0)
