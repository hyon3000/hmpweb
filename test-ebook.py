#!/usr/bin/env python3.12
"""E-book / comic regression test (headless Firefox + selenium + node parser tests). Generated fixtures only; temp files are deleted.
Run: taskset -c 0-15 nice -n 10 python3.12 test-ebook.py [index_dev.html] [--shots DIR] [--only NAME] [--no-huge]
Covers: EPUB 2/3 (TOC, CSS, images, sanitising, theme, size, paged mode, RTL, vertical, search, position restore, DRM note),
MOBI/AZW3, FB2, CBZ/CBT/CBR, corrupt files, a 2 GB sparse EPUB (opens fast, flat memory)."""
import functools, http.server, os, pathlib, shutil, subprocess, sys, tempfile, threading, time
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent / 'visual-viewers' / 'ebook' / 'tests'))
import make_fixtures as fx
from selenium import webdriver
from selenium.webdriver.common.keys import Keys
from selenium.webdriver.common.by import By
from selenium.webdriver.common.action_chains import ActionChains
from selenium.webdriver.firefox.options import Options

args = sys.argv[1:]
shots = pathlib.Path(args[args.index('--shots') + 1]) if '--shots' in args else None
only = args[args.index('--only') + 1] if '--only' in args else None
page = next((a for a in args if a.endswith('.html')), 'index_dev.html')
root = pathlib.Path(__file__).resolve().parent
tmp = pathlib.Path(tempfile.mkdtemp(prefix='hmp-bk-'))
fails = []
def check(name, ok, info=''):
    print(('PASS ' if ok else 'FAIL ') + name, info)
    if not ok: fails.append(name)
if shots: shots.mkdir(parents=True, exist_ok=True)

files = fx.make_all(tmp / 'fx')
_node = os.environ.get('NODE') or '/home/a/build/emsdk/node/24.19.0_64bit/bin/node'
_dj = subprocess.run([_node, str(root / 'visual-viewers/ebook/tests/make-djvu.mjs'), str(tmp / 'djvu'), '2500000000'], capture_output=True, text=True, timeout=120)
if _dj.returncode: print(_dj.stderr[-400:]); sys.exit(2)
for _n in os.listdir(tmp / 'djvu'): files[_n] = str(tmp / 'djvu' / _n)
class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a, **k): pass
h = functools.partial(Quiet, directory=str(root))
srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), h); threading.Thread(target=srv.serve_forever, daemon=True).start()
url = f'http://127.0.0.1:{srv.server_address[1]}/{page}'
prof = tempfile.mkdtemp(prefix='ffp-bk-')
o = Options(); o.add_argument('-headless'); o.add_argument('-profile'); o.add_argument(prof); o.add_argument('--width=1280'); o.add_argument('--height=800')
d = webdriver.Firefox(options=o)
js = d.execute_script

def rss_mb():
    pids = {d.service.process.pid}; tot = 0; changed = True
    while changed:
        changed = False
        for p in os.listdir('/proc'):
            if p.isdigit() and int(p) not in pids:
                try: pp = int(open(f'/proc/{p}/stat').read().rsplit(')', 1)[1].split()[1])
                except Exception: continue
                if pp in pids: pids.add(int(p)); changed = True
    for p in pids:
        try: tot += int(open(f'/proc/{p}/statm').read().split()[1]) * 4096
        except Exception: pass
    return tot / 1048576
def shot(name):
    if shots: d.save_screenshot(str(shots / (name + '.png')))
def wait(cond, t=15, step=.15):
    end = time.time() + t
    while time.time() < end:
        try:
            v = cond()
            if v: return v
        except Exception: pass
        time.sleep(step)
    return None
def open_file(path):
    d.find_element(By.ID, 'midi').send_keys(str(path))
def open_book(path, t=20):
    t0 = time.time(); open_file(path)
    ok = wait(lambda: js("return !!document.querySelector('.hmpbk-bar, .hmpbk-notice, .hmpcmx, .hmpdjv')"), t)
    js("const p=document.getElementById('playlist');if(p&&p.open)p.close()")  # the app lists every opened file in its playlist window
    if ok and js("return !!document.querySelector('.hmpbk-notice')"): print('   notice:', notice())
    return time.time() - t0 if ok else None
def close_doc():
    js("document.getElementById('stop')?.click();const p=document.getElementById('playlist');if(p&&p.open)p.close()"); time.sleep(.8)
def st(): return js("const r=document.querySelector('.hmpbk,.hmpcmx,.hmpdjv');return (r&&r.parentElement.hmpBook&&r.parentElement.hmpBook.state)||null")
def bk(code, *a): return js("const c=(document.querySelector('.hmpbk,.hmpcmx,.hmpdjv')||{}).parentElement;const B=c&&c.hmpBook;" + code, *a)
def fdoc(code, *a): return js("const f=document.querySelector('.hmpbk iframe');const D=f.contentDocument;const W=f.contentWindow;" + code, *a)
def click_text(sel, text):
    for e in d.find_elements(By.CSS_SELECTOR, sel):
        if e.text.strip() == text: e.click(); return True
    return False
def notice(): return js("return document.querySelector('.hmpbk-notice')?.innerText||''")
def chapter_ready(n=None): return wait(lambda: (bk("return B&&B.state.chapter") == n) if n is not None else True, 10)
def ctrlf():
    ActionChains(d).key_down(Keys.CONTROL).send_keys('f').key_up(Keys.CONTROL).perform(); time.sleep(.5)

def run_node():
    node = os.environ.get('NODE') or '/home/a/build/emsdk/node/24.19.0_64bit/bin/node'
    p = subprocess.run([node, str(root / 'visual-viewers/ebook/tests/ebook-core.test.mjs'), str(tmp / 'fx')], capture_output=True, text=True, timeout=300)
    for line in p.stdout.splitlines():
        if line.startswith('PASS') or line.startswith('FAIL'): print('node ' + line); (fails.append(line) if line.startswith('FAIL') else None)
    p2 = subprocess.run([node, str(root / 'visual-viewers/ebook/tests/djvu.test.mjs')], capture_output=True, text=True, timeout=300)
    for line in p2.stdout.splitlines():
        if line.startswith('PASS') or line.startswith('FAIL'): print('node djvu ' + line); (fails.append(line) if line.startswith('FAIL') else None)
    if p2.returncode and not any(l.startswith('FAIL') for l in p2.stdout.splitlines()): check('node djvu tests ran', False, p2.stderr[-400:])
    if p.returncode and not any(l.startswith('FAIL') for l in p.stdout.splitlines()): check('node parser tests ran', False, p.stderr[-400:])

try:
    if only in (None, 'node'): run_node()
    d.get(url); time.sleep(3)
    if only in (None, 'epub'):
        t = open_book(files['book3.epub'])
        check('EPUB3 opens', t is not None and bk('return !!B'), f'{t and round(t, 2)}s')
        shot('epub3-first')
        s = st(); check('EPUB3 state', s and s['chapters'] == 3 and s['chapter'] == 0 and s['mode'] == 'scroll', str(s))
        check('title shown', 'Test Book EN' in js("return document.querySelector('.hmpbk-toc h2').textContent"))
        d.find_element(By.XPATH, "//button[text()='Contents']").click(); time.sleep(.3)
        n_toc = js("return document.querySelectorAll('.hmpbk-toc li button').length")
        check('TOC lists 4 entries (3 chapters + nested section)', n_toc == 4, str(n_toc))
        check('metadata (author/language) shown', 'Ada Tester' in js("return document.querySelector('.hmpbk-toc .meta').textContent") and 'Language: en' in js("return document.querySelector('.hmpbk-toc .meta').textContent"))
        check('cover thumbnail in TOC', wait(lambda: js("return !!document.querySelector('.hmpbk-toc img')?.naturalWidth")) is not None)
        shot('epub3-toc')
        txt = fdoc("return D.body.textContent")
        check('chapter text rendered', 'Chapter 1 paragraph 3' in txt)
        check('local picture is a blob: URL', fdoc("return (D.getElementById('localpic').getAttribute('src')||'').startsWith('blob:')"))
        check('remote picture blocked', fdoc("return !D.getElementById('remotepic').getAttribute('src')"))
        check('scripts, frames, forms removed', fdoc("return !D.querySelector('script,iframe,form,input')") and fdoc("return !D.getElementById('evil').hasAttribute('onclick')"))
        check('inline remote url() removed', 'example.com' not in (fdoc("return D.getElementById('evil').getAttribute('style')||''")))
        check('javascript: link neutralised', fdoc("const a=D.getElementById('lnk-js');return !/javascript/i.test(a.outerHTML)"))
        check('book script did not run', js("return document.title") != 'PWNED')
        check('sandbox has no scripts', 'allow-scripts' not in js("return document.querySelector('.hmpbk iframe').getAttribute('sandbox')"))
        check('book CSS applied (h1 colour)', fdoc("return W.getComputedStyle(D.querySelector('h1')).color") == 'rgb(170, 0, 0)')
        check('CSS url() resolved to blob', fdoc("return /blob:/.test(W.getComputedStyle(D.querySelector('h1')).backgroundImage)"))
        # next chapter
        d.find_element(By.XPATH, "//button[contains(text(),'Next')]").click(); chapter_ready(1)
        check('Next goes to chapter 2', st()['chapter'] == 1)
        # internal link
        d.find_element(By.XPATH, "//button[text()='Chapter 1']").click(); chapter_ready(0); time.sleep(.5)
        fdoc("D.getElementById('lnk-note').click()"); chapter_ready(1); time.sleep(.6)
        check('internal link with fragment', st()['chapter'] == 1 and fdoc("return D.scrollingElement.scrollTop") > 50, str(fdoc("return D.scrollingElement.scrollTop")))
        # TOC nested entry
        d.find_element(By.XPATH, "//button[text()='Chapter 1']").click(); chapter_ready(0)
        click_text('.hmpbk-toc li button', 'Section 30'); chapter_ready(1); time.sleep(.6)
        check('TOC nested entry scrolls to anchor', fdoc("return D.scrollingElement.scrollTop") > 500)
        # theme + size
        sel = d.find_element(By.CSS_SELECTOR, '.hmpbk-bar select[aria-label=Colors]'); sel.send_keys('Dark'); time.sleep(.5)
        check('dark theme', fdoc("return W.getComputedStyle(D.body).backgroundColor") == 'rgb(21, 23, 28)')
        shot('epub3-dark')
        sel.send_keys('Sepia'); time.sleep(.3); shot('epub3-sepia')
        fs0 = fdoc("return parseFloat(W.getComputedStyle(D.querySelector('p')).fontSize)")
        d.find_element(By.XPATH, "//button[text()='A+']").click(); time.sleep(.3)
        check('A+ enlarges text', fdoc("return parseFloat(W.getComputedStyle(D.querySelector('p')).fontSize)") > fs0)
        d.find_element(By.XPATH, "//button[text()='A−']").click(); d.find_element(By.XPATH, "//button[text()='A−']").click(); time.sleep(.3)
        check('A- shrinks text', fdoc("return parseFloat(W.getComputedStyle(D.querySelector('p')).fontSize)") < fs0)
        d.find_element(By.XPATH, "//button[text()='A+']").click(); time.sleep(.2)
        sel.send_keys('Light')
        # paged
        m = d.find_element(By.CSS_SELECTOR, '.hmpbk-bar select[aria-label="Reading style"]'); m.send_keys('Pages'); time.sleep(.8)
        s = st(); check('paged mode has several pages', s['mode'] == 'pages' and s['pages'] > 2, str(s))
        shot('epub3-paged')
        d.find_element(By.XPATH, "//button[contains(text(),'Next')]").click(); time.sleep(.3)
        check('Next turns the page', st()['page'] == 1 or st()['chapter'] != 1, str(st()))
        ActionChains(d).send_keys(Keys.ARROW_RIGHT).perform(); time.sleep(.3)
        check('Right arrow turns the page', st()['page'] >= 2, str(st()))
        # last page -> next chapter
        bk("B.show(1,{end:true})"); time.sleep(.8)
        s = st(); check('end of chapter = last page', s['page'] == s['pages'] - 1, str(s))
        d.find_element(By.XPATH, "//button[contains(text(),'Next')]").click(); chapter_ready(2); check('last page + Next -> next chapter', st()['chapter'] == 2)
        m.send_keys('Scroll'); time.sleep(.5)
        # search
        bk("B.root.focus()"); ctrlf()
        check('Ctrl+F opens find bar', js("return !!document.getElementById('hmp-docfind')"))
        inp = d.find_element(By.CSS_SELECTOR, '#hmp-docfind input[type=text]'); inp.send_keys('zebraword'); time.sleep(2)
        cnt = js("return document.querySelector('#hmp-docfind .hmp-df-count')?.textContent||''")
        check('whole-book search finds the word in chapter 3', cnt.startswith('1 of 1'), cnt)
        check('search jumped to chapter 3 and highlights', st()['chapter'] == 2 and fdoc("return W.CSS&&W.CSS.highlights?!!W.CSS.highlights.get('hmp-find-cur'):String(W.getSelection()).includes('zebraword')"), str(st()))
        shot('epub3-search')
        inp.send_keys(Keys.CONTROL, 'a'); inp.send_keys('Chapter 1 paragraph'); time.sleep(2.5)
        cnt = js("return document.querySelector('#hmp-docfind .hmp-df-count')?.textContent||''")
        check('search counts hits across chapters', ' of 60' in cnt, cnt)
        inp.send_keys(Keys.ESCAPE); time.sleep(.3)
        # position restore
        bk("B.show(1,{frac:0.5})"); time.sleep(1.2)
        f_before = st()['frac']; close_doc(); time.sleep(.5)
        open_book(files['book3.epub']); time.sleep(1.5)
        s = st(); check('reading position restored', s and s['chapter'] == 1 and abs(s['frac'] - f_before) < .08, f'{s} vs {f_before}')
        # print hook
        check('print hook present', bk("return typeof B !== 'undefined' && typeof c.hmpPrintNow==='function'") is True)
        # ctrl+f then close -> memory flat on repeated open/close
        close_doc()
    if only in (None, 'epub2'):
        open_book(files['book2.epub']); s = st()
        check('EPUB2 (NCX) opens, 3 TOC entries', s and js("return document.querySelectorAll('.hmpbk-toc li button').length") == 3, str(s))
        check('EPUB2 cover via meta cover', wait(lambda: js("return !!document.querySelector('.hmpbk-toc img')?.naturalWidth")) is not None)
        close_doc()
    if only in (None, 'rtl'):
        open_book(files['rtl.epub']); s = st()
        check('RTL book detected', s and s['rtl'], str(s))
        d.find_element(By.CSS_SELECTOR, '.hmpbk-bar select[aria-label="Reading style"]').send_keys('Pages'); time.sleep(.8)
        bk("B.root.focus()"); ActionChains(d).send_keys(Keys.ARROW_LEFT).perform(); time.sleep(.4)
        check('RTL paged: Left arrow advances (negative scrollLeft)', st()['page'] == 1 and fdoc("return D.scrollingElement.scrollLeft") < 0, str(st()))
        shot('epub-rtl')
        d.find_element(By.CSS_SELECTOR, '.hmpbk-bar select[aria-label="Reading style"]').send_keys('Scroll'); close_doc()
        open_book(files['vertical.epub']); time.sleep(.8); s = st()
        check('vertical CJK honoured (writing-mode)', s and s['vertical'] and fdoc("return W.getComputedStyle(D.body).writingMode").startswith('vertical'), str(s))
        shot('epub-vertical')
        sel_mode = d.find_element(By.CSS_SELECTOR, '.hmpbk-bar select[aria-label="Reading style"]'); sel_mode.send_keys('Pages'); time.sleep(.9); s = st()
        check('vertical EPUB: paged mode is honoured (not forced to scroll) with several pages', s and s['mode'] == 'pages' and s['vertical'] and s['pages'] > 1, str(s))
        bk("B.root.focus()"); ActionChains(d).send_keys(Keys.ARROW_LEFT).perform(); time.sleep(.5)
        check('vertical-rl paged: Left arrow turns to the next page (scrolls left)', st()['page'] == 1 and fdoc("return D.body.scrollLeft") < 0, str(st()))
        ActionChains(d).send_keys(Keys.ARROW_RIGHT).perform(); time.sleep(.4)
        check('vertical-rl paged: Right arrow goes back', st()['page'] == 0 and fdoc("return D.body.scrollLeft") == 0, str(st()))
        ActionChains(d).send_keys(Keys.ARROW_RIGHT).perform(); time.sleep(.4)
        check('vertical paged: Right arrow on the first page stays on it (no jump)', st()['page'] == 0 and st()['chapter'] == 0, str(st()))
        for _ in range(st()['pages']): ActionChains(d).send_keys(Keys.ARROW_LEFT).perform(); time.sleep(.15)
        time.sleep(.5); check('vertical paged: past the last page continues in chapter 2', st()['chapter'] == 1 and st()['page'] == 0, str(st()))
        check('vertical paged: every page is a whole number of columns wide, no horizontal page scrollbar', fdoc("return D.body.clientWidth>0 && D.documentElement.scrollWidth<=D.documentElement.clientWidth+1"))
        shot('epub-vertical-paged')
        sel_mode.send_keys('Scroll'); time.sleep(.6); check('vertical EPUB: scroll mode still available', st()['mode'] == 'scroll' and fdoc("return D.scrollingElement.scrollWidth>D.scrollingElement.clientWidth"), str(st()))
        close_doc()
    if only in (None, 'drm'):
        open_book(files['drm.epub']); check('DRM epub: friendly note', 'protected by DRM' in notice(), notice()); shot('drm-note'); close_doc()
        open_book(files['fontobf.epub']); check('font-obfuscated epub still opens', bk('return !!B')); close_doc()
    if only in (None, 'mobi'):
        t = open_book(files['book.mobi']); s = st()
        check('MOBI opens', s and s['chapters'] == 3, f'{t and round(t, 2)}s {s}')
        shot('mobi-first')
        check('MOBI title/author from EXTH', 'Test Mobi Book' in js("return document.querySelector('.hmpbk-toc h2').textContent") and 'Mobi Author' in js("return document.querySelector('.hmpbk-toc .meta').textContent"))
        check('MOBI picture from a record (blob:)', fdoc("const i=D.querySelector('img');return !!i&&i.getAttribute('src').startsWith('blob:')&&i.naturalWidth>0"))
        check('MOBI text + bold', fdoc("return D.body.textContent.includes('Opening text with bold')&&!!D.querySelector('b')"))
        d.find_element(By.XPATH, "//button[text()='Contents']").click(); click_text('.hmpbk-toc li button', 'Second Chapter'); chapter_ready(1); time.sleep(.5)
        check('MOBI contents navigation', st()['chapter'] == 1)
        fdoc("D.querySelector('a[data-hmp-ch]').click()"); chapter_ready(2); time.sleep(.4)
        check('MOBI filepos link goes to the third chapter', st()['chapter'] == 2 and fdoc("return D.body.textContent.includes('Third chapter text')"), str(st()))
        shot('mobi-third')
        close_doc()
        open_book(files['huff.mobi']); check('MOBI with HUFF/CDIC compression opens', (st() or {}).get('chapters') == 3 and fdoc("return D.body.textContent.includes('Opening text')"))
        close_doc()
        open_book(files['many.mobi']); check('MOBI with 65000 records opens like any other', (st() or {}).get('chapters') == 3 and fdoc("return D.body.textContent.includes('Opening text')")); close_doc()
        open_book(files['plain.prc']); check('Palm .prc plain text book opens (by content)', bk('return !!B') and fdoc("return D.body.textContent.includes('Line 1:')"))
        close_doc()
        open_book(files['book.azw3']); s = st()
        check('AZW3 (KF8) opens with 2 files', s and s['chapters'] == 2, str(s))
        check('AZW3 CSS flow + picture + text', fdoc("const h=D.querySelector('h1');return !!h&&W.getComputedStyle(h).color==='rgb(0, 170, 85)'&&D.querySelector('img').naturalWidth>0&&D.body.textContent.includes('Kindle paragraph 39')"))
        shot('azw3-first')
        d.find_element(By.XPATH, "//button[text()='Contents']").click(); n = js("return document.querySelectorAll('.hmpbk-toc li button').length"); check('AZW3 NCX contents (3 entries)', n == 3, str(n))
        fdoc("D.querySelector('a[data-hmp-ch]').click()"); chapter_ready(1); check('AZW3 kindle:pos link navigates', st()['chapter'] == 1)
        close_doc()
        open_book(files['drm.azw']); check('DRM Kindle/Mobi book: friendly note', 'protected by DRM' in notice(), notice()); shot('mobi-drm'); close_doc()
        open_book(files['trunc.mobi']); check('truncated MOBI: friendly note, no crash', 'could not be opened' in notice() or 'damaged' in notice(), notice()); close_doc()
    if only in (None, 'fb2'):
        for n in ('book.fb2', 'book.fb2.zip', 'utf8.fb2'):
            t = open_book(files[n]); s = st()
            check(f'{n} opens ({t and round(t, 2)}s)', s and s['chapters'] == 4, str(s))
            check(f'{n} Cyrillic text and picture', fdoc("return D.body.textContent.length>0") and 'Тестовая книга FB2' in js("return document.querySelector('.hmpbk-toc h2').textContent"))
            if n == 'book.fb2':
                shot('fb2-title'); bk("B.show(1,{})"); time.sleep(.8)
                check('FB2 windows-1251 decoded', fdoc("return D.body.textContent.includes('Привет, мир!')"))
                check('FB2 embedded base64 picture shown', fdoc("const i=D.querySelector('img');return !!i&&(i.getAttribute('src')||'').startsWith('blob:')&&i.naturalWidth>0"))
                check('FB2 poem and epigraph', fdoc("return !!D.querySelector('.poem .v')&&!!D.querySelector('.epigraph')"))
                shot('fb2-chapter')
                fdoc("D.querySelector('a.note').click()"); chapter_ready(3); time.sleep(.4)
                check('FB2 footnote link opens the notes', st()['chapter'] == 3 and fdoc("return D.body.textContent.includes('Текст сноски')"), str(st()))
                bk("B.root.focus()"); ctrlf(); i = d.find_element(By.CSS_SELECTOR, '#hmp-docfind input[type=text]'); i.send_keys('zebraword'); time.sleep(2)
                check('FB2 whole-book search', js("return document.querySelector('#hmp-docfind .hmp-df-count')?.textContent||''").startswith('1 of 1'))
                i.send_keys(Keys.ESCAPE)
            close_doc()
    if only in (None, 'comic'):
        t = open_book(files['book.cbz']); s = st()
        check('CBZ (200 pages) opens', s and s['pages'] == 200, f'{t and round(t, 2)}s {s}')
        check('comic: natural order (first page is page1.png)', js("return document.querySelector('.hmpcmx-page').alt")=='Page 1' and 'P1' != '')
        shot('cbz-first')
        bk("B.go(9)"); time.sleep(.6)
        check('comic: 10th page is page10 (natural sort)', st()['page'] == 9 and js("return document.querySelector('.hmpcmx-page').src.startsWith('blob:')"))
        ActionChains(d).send_keys(Keys.ARROW_RIGHT).perform(); time.sleep(.4); check('Right arrow = next page', st()['page'] == 10)
        ActionChains(d).send_keys(Keys.ARROW_LEFT).perform(); time.sleep(.3); check('Left arrow = previous page', st()['page'] == 9)
        d.find_element(By.XPATH, "//button[contains(text(),'Next')]").click(); time.sleep(.3); check('Next button', st()['page'] == 10)
        ni = d.find_element(By.CSS_SELECTOR, '.hmpcmx-bar input[type=number]'); ni.click(); ni.send_keys(Keys.BACKSPACE * 5 + '150' + Keys.ENTER); time.sleep(.5)
        check('jump to page number', st()['page'] == 149, str(st()))
        # RTL toggle: arrows flip
        d.find_element(By.XPATH, "//button[text()='Right to left']").click(); time.sleep(.3); bk("B.root.focus()")
        ActionChains(d).send_keys(Keys.ARROW_LEFT).perform(); time.sleep(.4); check('RTL: Left arrow = next page', st()['page'] == 150, str(st()))
        d.find_element(By.XPATH, "//button[text()='Right to left']").click()
        # two-page spread
        d.find_element(By.XPATH, "//button[text()='Two pages']").click(); time.sleep(.8)
        n_img = js("return document.querySelectorAll('.hmpcmx-page').length"); check('two-page spread shows 2 pictures', n_img == 2, str(n_img)); shot('cbz-spread')
        bk("B.go(0)"); time.sleep(.6); check('spread: the cover is shown alone', js("return document.querySelectorAll('.hmpcmx-page').length") == 1)
        d.find_element(By.XPATH, "//button[text()='Two pages']").click(); time.sleep(.3)
        # fit modes
        sel = d.find_element(By.CSS_SELECTOR, '.hmpcmx-bar select[aria-label=Fit]'); sel.send_keys('Fit width'); time.sleep(.5); shot('cbz-fitwidth')
        check('fit width fills the width', js("const i=document.querySelector('.hmpcmx-page');const s=document.querySelector('.hmpcmx-stage');return Math.abs(i.getBoundingClientRect().width-s.clientWidth)<30"))
        sel.send_keys('Fit page')
        # scroll layout
        d.find_element(By.CSS_SELECTOR, '.hmpcmx-bar select[aria-label=Layout]').send_keys('Scroll'); time.sleep(1)
        loaded = js("return document.querySelectorAll('.hmpcmx-slot img').length"); check('scroll layout decodes only pages near the view', 0 < loaded < 40, str(loaded)); shot('cbz-scroll')
        d.find_element(By.CSS_SELECTOR, '.hmpcmx-bar select[aria-label=Layout]').send_keys('Page by page'); time.sleep(.5)
        bk("B.go(77)"); time.sleep(.5); close_doc(); open_book(files['book.cbz']); time.sleep(1)
        check('comic position restored', st()['page'] == 77, str(st())); close_doc()
        open_book(files['manga.cbz']); s = st(); check('ComicInfo Manga=YesAndRightToLeft sets right-to-left', s and s['rtl'], str(s))
        check('ComicInfo title shown', 'Test Series #7 The Tester' in js("return document.querySelector('.hmpcmx-title').textContent")); close_doc()
        d.execute_script("localStorage.removeItem('hmp-comic-prefs')")
        open_book(files['book.cbt']); check('CBT opens', (st() or {}).get('pages') == 12); close_doc()
        for n in ('stored4.cbr', 'stored5.cbr'):
            open_book(files[n]); check(n + ' (RAR, stored) opens', (st() or {}).get('pages') == 8, str(st())); close_doc()
        open_book(files['zipnamedcbr.cbr']); check('a ZIP named .cbr opens', (st() or {}).get('pages') == 20); close_doc()
        open_book(files['packed.cbr']); check('compressed RAR: read by the shared RAR reader (this fixture holds no real LZ data: a friendly page note, never a raw error)', (st() or {}).get('pages') == 8 or 'could not' in notice().lower(), str(st()) + notice()); shot('cbr-note'); close_doc()
        open_book(files['encrypted.cbr']); time.sleep(2); check('password-protected RAR: the shared password prompt appears', bool(js("return !!document.querySelector('dialog[data-hmp-password]')")))
        js("document.querySelectorAll('dialog[data-hmp-password]').forEach(x=>x.remove())"); close_doc()
        open_book(files['nopics.cbz']); check('archive without pictures: friendly note', 'No pictures' in notice() or 'could not be opened' in notice(), notice()); close_doc()
        open_book(files['stub.cb7']); time.sleep(1); check('CB7 (a stub that is not a real 7z): friendly note', 'could not be opened' in notice().lower() or 'damaged' in notice().lower(), notice()); close_doc()
        # CB7: real 7-Zip archives written by make_fixtures.make_7z (no 7z tool needed): solid LZMA2, solid LZMA1 and stored (copy) variants
        t = open_book(files['book7.cb7']); s = st(); check('CB7 (solid LZMA2) opens like CBZ: 20 pages, natural order', s and s['pages'] == 20 and t is not None, f'{t and round(t, 2)}s {s}')
        check('CB7: ComicInfo.xml title shown, no "convert" note', 'Test Series #7 The Tester' in js("return document.querySelector('.hmpcmx-title').textContent") and 'convert' not in js("return document.body.innerText").lower())
        check('CB7: page 1 decodes to a real picture', wait(lambda: js("const i=document.querySelector('.hmpcmx-page');return i&&i.naturalWidth>0")) is not None)
        bk("B.go(2)"); time.sleep(.5); check('CB7: natural sort puts page3 (the wide one) third', js("const i=document.querySelector('.hmpcmx-page');return i.naturalWidth===120"), '')
        close_doc()
        open_book(files['manga7.cb7']); s = st(); check('CB7 (stored): ComicInfo Manga=YesAndRightToLeft sets right-to-left', s and s['rtl'] and s['pages'] == 12, str(s)); close_doc()
        d.execute_script("localStorage.removeItem('hmp-comic-prefs')")
        open_book(files['lzma1.cb7']); check('CB7 (solid LZMA1) opens', (st() or {}).get('pages') == 6, str(st())); close_doc()
    if only in (None, 'htmlz'):
        t = open_book(files['book.htmlz']); s = st()
        check('HTMLZ opens as a book (one chapter)', t is not None and s and s['chapters'] == 1, f'{t and round(t, 2)}s {s}')
        check('HTMLZ: title and author from metadata.opf', 'HTMLZ Test Title' in js("return document.querySelector('.hmpbk-toc h2').textContent") and 'Zed Zipper' in js("return document.querySelector('.hmpbk-toc .meta').textContent"))
        check('HTMLZ: text, book CSS and local picture shown', 'HTMLZ paragraph 59' in fdoc("return D.body.textContent") and fdoc("return W.getComputedStyle(D.querySelector('h1')).color") == 'rgb(170, 0, 0)' and fdoc("return (D.getElementById('localpic').getAttribute('src')||'').startsWith('blob:')"))
        check('HTMLZ: scripts, forms, remote pictures and handlers removed', fdoc("return !D.querySelector('script,form,input') && !D.getElementById('remotepic').getAttribute('src') && !D.getElementById('evil').hasAttribute('onclick')") and js("return document.title") != 'PWNED')
        d.find_element(By.XPATH, "//button[text()='Contents']").click(); time.sleep(.3)
        check('HTMLZ: cover.jpg shown as the cover', wait(lambda: js("return !!document.querySelector('.hmpbk-toc img')?.naturalWidth")) is not None, js("return document.querySelector('.hmpbk-toc')?.innerHTML.slice(0,300)"))
        shot('htmlz'); close_doc()
        open_book(files['named.htmlz']); check('HTMLZ whose page is not called index.html still opens', (st() or {}).get('chapters') == 1, str(st())); close_doc()
    if only in (None, 'djvu'):
        t = open_book(files['single.djvu']); s = st()
        check('DjVu (JB2 bitonal page) opens', t is not None and s and s['pages'] == 1 and s.get('djvu'), f'{t and round(t, 2)}s {s}')
        px = wait(lambda: js("const c=document.querySelector('.hmpdjv canvas');if(!c)return 0;const d=c.getContext('2d').getImageData(0,0,c.width,c.height).data;let n=0;for(let i=0;i<d.length;i+=4)if(d[i]<128)n++;return n"))
        check('DjVu: the page is really drawn (black pixels = the generated bitmap, 1431)', px == 1431, str(px)); shot('djvu-page'); close_doc()
        open_book(files['book.djvu']); s = st(); check('DjVu book with a shared symbol dictionary: 4 pages', s and s['pages'] == 4 and s['page'] == 0, str(s))
        bk("B.root.focus()"); ActionChains(d).send_keys(Keys.ARROW_RIGHT).perform(); time.sleep(.5)
        check('DjVu: Right arrow turns to page 2, which is drawn', st()['page'] == 1 and js("return !!document.querySelector('.hmpdjv canvas')"), str(st()))
        d.find_element(By.CSS_SELECTOR, '.hmpdjv-bar input').clear(); d.find_element(By.CSS_SELECTOR, '.hmpdjv-bar input').send_keys('4' + Keys.ENTER); time.sleep(.5)
        check('DjVu: page number box jumps to page 4; Next is then disabled', st()['page'] == 3 and js("return [...document.querySelectorAll('.hmpdjv-bar button')].find(b=>b.textContent.includes('Next')).disabled"), str(st()))
        js("const s=document.querySelector('.hmpdjv-bar select[aria-label=Fit]');s.value='width';s.dispatchEvent(new Event('change'))"); time.sleep(.3)  # not send_keys: a second typed choice right after would join the select's type-ahead
        check('DjVu: fit width (page taller than the stage) starts the page inside the stage, scrollable, toolbar on top', js("const c=document.querySelector('.hmpdjv canvas'),s=document.querySelector('.hmpdjv-stage'),b=document.querySelector('.hmpdjv-bar').getBoundingClientRect(),e=document.elementFromPoint(b.left+b.width/2,b.top+b.height/2),cr=c.getBoundingClientRect();return cr.height>s.clientHeight&&cr.top>=s.getBoundingClientRect().top-1&&s.scrollHeight>s.clientHeight&&!!e&&!!e.closest('.hmpdjv-bar')"), js("const c=document.querySelector('.hmpdjv canvas').getBoundingClientRect(),s=document.querySelector('.hmpdjv-stage');return [Math.round(c.top),Math.round(c.height),Math.round(s.getBoundingClientRect().top),s.scrollHeight,s.clientHeight]"))
        d.find_element(By.CSS_SELECTOR, '.hmpdjv-bar select[aria-label=Fit]').send_keys('Fit page'); time.sleep(.3); check('DjVu: fit page keeps the canvas inside the stage', js("const c=document.querySelector('.hmpdjv canvas'),s=document.querySelector('.hmpdjv-stage');return c.getBoundingClientRect().height<=s.clientHeight+2"))
        close_doc(); open_book(files['book.djvu']); time.sleep(.6); check('DjVu: reading position restored', st()['page'] == 3, str(st())); close_doc()
        open_book(files['picture.djvu']); check('DjVu picture-only page: friendly "not supported yet" note, no error', 'supported yet' in js("return document.querySelector('.hmpdjv-stage').innerText"), js("return document.querySelector('.hmpdjv-stage')?.innerText||''")); close_doc()
        open_book(files['garbage.djvu']); time.sleep(.8); nt = js("return (document.querySelector('.hmpbk-notice,.hmpdjv-stage')||{}).innerText||''"); check('DjVu garbage: friendly text, no raw error', nt != '' and 'TypeError' not in nt and 'undefined' not in nt, nt[:80]); close_doc()
        if '--no-huge' not in args:
            r0 = rss_mb(); t = open_book(files['huge.djvu'], 30); s = st(); time.sleep(.8)
            check('2.5 GB DjVu (hole between pages) opens in under 3 s as 2 pages', t is not None and t < 3 and s and s['pages'] == 2, f'{t and round(t, 2)}s {s}')
            bk("B.go(1)"); time.sleep(1); r1 = rss_mb()
            check('2.5 GB DjVu: the last page (past the hole) is drawn, memory flat', js("return !!document.querySelector('.hmpdjv canvas')") and r1 - r0 < 150, f'{r0:.0f} -> {r1:.0f} MB'); close_doc()
    if only in (None, 'corrupt'):
        for n, want in (('garbage.epub', 'could not be opened'), ('trunc.epub', 'could not be opened')):
            open_book(files[n]); nt = notice(); check(n + ': friendly note, no raw error', want in nt and 'Error' not in nt and 'undefined' not in nt and 'at ' not in nt, nt.replace('\n', ' ')[:90]); close_doc()
        open_file(files['empty.epub']); time.sleep(2); bt = js("return document.body.innerText")
        check('empty.epub: friendly "empty" message', 'file is empty' in bt and 'TypeError' not in bt, '')
        close_doc()
    if only in (None, 'huge') and '--no-huge' not in args:
        hp = tmp / 'huge.epub'; fx.make_huge_epub(hp, 2 * 1024 ** 3)
        node = os.environ.get('NODE') or '/home/a/build/emsdk/node/24.19.0_64bit/bin/node'
        p = subprocess.run([node, str(root / 'visual-viewers/ebook/tests/ebook-core.test.mjs'), str(tmp / 'fx'), '--huge', str(hp)], capture_output=True, text=True, timeout=300)
        for line in p.stdout.splitlines():
            if 'huge' in line: print('node ' + line); (fails.append(line) if line.startswith('FAIL') else None)
        bm, bf = tmp / 'big.mobi', tmp / 'big.fb2'; fx.make_big_mobi(bm, 300); fx.make_big_fb2(bf, 600)
        p = subprocess.run([node, '--expose-gc', str(root / 'visual-viewers/ebook/tests/ebook-core.test.mjs'), str(tmp / 'fx'), '--bigmobi', str(bm), '--bigfb2', str(bf)], capture_output=True, text=True, timeout=300)
        for line in p.stdout.splitlines():
            if 'big ' in line: print('node ' + line); (fails.append(line) if line.startswith('FAIL') else None)
        r0 = rss_mb(); t = open_book(bf, 30); s = st(); time.sleep(1.5); r1 = rss_mb()
        check('600 MB FB2 opens in the browser in under 3 s', t is not None and t < 3.0 and s and s['chapters'] == 4, f'{t and round(t, 2)}s'); check('600 MB FB2: browser memory flat (grew < 150 MB)', r1 - r0 < 150, f'{r0:.0f} -> {r1:.0f} MB'); close_doc()
        bm.unlink(); bf.unlink()
        r0 = rss_mb(); t = open_book(hp, 30); s = st(); time.sleep(1.5); r1 = rss_mb()
        check('2 GB EPUB opens in the browser in under 3 s', t is not None and t < 3.0 and s and s['chapters'] == 2, f'{t and round(t, 2)}s')
        check('2 GB EPUB: browser memory flat (grew < 150 MB)', r1 - r0 < 150, f'{r0:.0f} -> {r1:.0f} MB')
        shot('epub-huge'); close_doc()
        # open/close 20 times: DOM and memory stay flat
        base = js("return document.getElementById('hmp-visual-stage').getElementsByTagName('*').length"); m0 = rss_mb()
        for _ in range(20): open_book(files['book3.epub']); time.sleep(.2); close_doc()
        m1 = rss_mb(); after = js("return document.getElementById('hmp-visual-stage').getElementsByTagName('*').length")
        check('open/close 20 times leaves the page flat', after <= base + 5 and m1 - m0 < 150, f'dom {base}->{after}, rss {m0:.0f}->{m1:.0f} MB')
    if only in (None, 'long') and '--no-huge' not in args:
        # Long books (generated streamed, deleted after): .fb2.zip with a huge FB2 inside, one giant FB2 section, a giant EPUB chapter, UTF-16 FB2.
        def opfs_left(): return d.execute_async_script("const cb=arguments[arguments.length-1];(async()=>{try{const r=await navigator.storage.getDirectory();const dd=await r.getDirectoryHandle('hmp-ebook-unpack-v1');const a=[];for await(const [n] of dd.entries())a.push(n);cb(a.length)}catch(e){cb(0)}})()")
        def last_text(): return js("const f=document.querySelector('.hmpbk iframe');return f&&f.contentDocument&&f.contentDocument.body?f.contentDocument.body.innerText:''")
        def go_last():
            n = st()['chapters']; bk("B.show(arguments[0])", n - 1); wait(lambda: st()['chapter'] == n - 1, 20); time.sleep(1.2); return n
        open_book(files['book3.epub']); time.sleep(.5); close_doc()   # warm-up so module loading is not counted as growth
        sizes, grow = (100, 400, 1200), []
        for mb in sizes:
            lp = tmp / 'long.fb2.zip'; fx.make_long_fb2(lp, mb, 4, zipped=True)
            r0 = rss_mb(); t = open_book(lp, 120); s = st(); n = go_last() if s else 0; txt = last_text(); r1 = rss_mb()
            check(f'{mb} MB FB2 inside .fb2.zip opens segmented (windowed chapters)', t is not None and s and n > 4 * (mb // 4 // 1.1) // 4, f'{t and round(t, 2)}s, {n} parts, zip {lp.stat().st_size // 1048576} MB')
            check(f'{mb} MB .fb2.zip: last part reachable and shows THE-END-MARKER', 'THE-END-MARKER' in txt)
            grow.append(r1 - r0); print(f'   rss {r0:.0f} -> {r1:.0f} MB'); close_doc(); time.sleep(1.5)
            check(f'{mb} MB .fb2.zip: temp file removed on close', opfs_left() == 0, str(opfs_left())); lp.unlink()
        slope = (grow[-1] - grow[0]) / (sizes[-1] - sizes[0]); check('.fb2.zip memory slope < 0.1 MB per MB', slope < 0.1, f'growth {[round(g) for g in grow]} MB at {sizes} MB -> slope {slope:.3f} MB/MB')
        gp = tmp / 'giant.fb2'; fx.make_long_fb2(gp, 300, 1)
        r0 = rss_mb(); t = open_book(gp, 60); s = st(); n = go_last() if s else 0; txt = last_text(); r1 = rss_mb()
        check('300 MB FB2 with ONE giant section: windowed, last part has the end marker', t is not None and n > 100 and 'THE-END-MARKER' in txt, f'{t and round(t, 2)}s, {n} parts'); check('giant section: memory flat (grew < 150 MB)', r1 - r0 < 150, f'{r0:.0f} -> {r1:.0f} MB')
        close_doc(); gp.unlink()
        up = tmp / 'u16.fb2'; fx.make_long_fb2(up, 80, 2, utf16=True)
        t = open_book(up, 120); s = st(); n = go_last() if s else 0; check('80 MB UTF-16 FB2 opens (re-encoded to disk) and reaches the end', t is not None and n > 10 and 'THE-END-MARKER' in last_text(), f'{n} parts'); close_doc(); up.unlink(); time.sleep(1.2); check('UTF-16: temp file removed on close', opfs_left() == 0)
        ep = tmp / 'longch.epub'; fx.make_long_chapter_epub(ep, 120)
        r0 = rss_mb(); t = open_book(ep, 60); s = st(); n = s['chapters'] if s else 0
        check('EPUB with a 120 MB chapter: windowed into parts (not cut off)', t is not None and n > 100, f'{t and round(t, 2)}s, {n} chapters')
        if s:
            bk("B.show(arguments[0])", n - 2); wait(lambda: st()['chapter'] == n - 2, 20); time.sleep(1.2); tx = last_text()
            check('EPUB long chapter: last window ends with CH2-END', 'CH2-END' in tx); bk("B.show(arguments[0])", 0); time.sleep(.8)
            r1 = rss_mb(); check('EPUB long chapter: memory flat (grew < 150 MB)', r1 - r0 < 150, f'{r0:.0f} -> {r1:.0f} MB')
        close_doc(); time.sleep(1.2); check('EPUB long chapter: temp file removed on close', opfs_left() == 0); ep.unlink()
finally:
    try: d.quit()
    except Exception: pass
    srv.shutdown(); shutil.rmtree(tmp, ignore_errors=True); shutil.rmtree(prof, ignore_errors=True)
print('\n%d failed: %s' % (len(fails), fails) if fails else '\nALL PASSED')
sys.exit(1 if fails else 0)
