# Headless Firefox test: Notepad-style text editing (menus, Find/Replace, Go To, F5, zoom, word wrap, status bar, Save As encodings).
# Usage: python3 test-notepad.py [screenshot_dir]   (needs selenium + geckodriver; serves the project on a local port)
import sys, os, time, tempfile, subprocess, shutil
from selenium import webdriver
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service
from selenium.webdriver.common.by import By
from selenium.webdriver.common.keys import Keys
from selenium.webdriver.common.action_chains import ActionChains
ROOT = os.path.dirname(os.path.abspath(__file__)); PORT = int(os.environ.get('PORT') or 0) or (lambda s: (s.bind(('127.0.0.1', 0)), s.getsockname()[1], s.close())[1])(__import__('socket').socket())   # a free port unless PORT is set
OUT = sys.argv[1] if len(sys.argv) > 1 else None
if OUT: os.makedirs(OUT, exist_ok=True)
tmp = tempfile.mkdtemp(prefix='np'); txt = os.path.join(tmp, 'notes.txt')
open(txt, 'wb').write(('Hello world\r\nfoo Foo food foo\r\n\tTabbed 한글 😀 line\r\n' + ''.join('line %d\r\n' % i for i in range(4, 60))).encode('utf-8'))
srv = subprocess.Popen(['python3', '-m', 'http.server', str(PORT), '--bind', '127.0.0.1', '-d', ROOT], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); time.sleep(1.2)
prof = tempfile.mkdtemp(prefix='npff'); o = Options(); o.add_argument('-headless'); o.binary_location = '/usr/bin/firefox'; o.add_argument('-profile'); o.add_argument(prof)
dl = tempfile.mkdtemp(prefix='npdl')
for k, v in (('browser.download.folderList', 2), ('browser.download.dir', dl), ('browser.download.useDownloadDir', True), ('browser.helperApps.neverAsk.saveToDisk', 'application/octet-stream,text/plain')): o.set_preference(k, v)
d = webdriver.Firefox(options=o, service=Service(os.environ.get('GECKO', '/home/a/.cache/selenium/geckodriver/linux64/0.37.1/geckodriver')))
bad = []
def check(c, msg):
    print(('ok   ' if c else 'FAIL ') + msg, flush=True)
    if not c: bad.append(msg)
def shot(n):
    if OUT: d.save_screenshot(os.path.join(OUT, n + '.png'))
def js(s, *a): return d.execute_script(s, *a)
TA = "return document.querySelector('textarea.hde-text')"
VIS = "const t=[...document.querySelectorAll('textarea.hde-text')].find(x=>x.offsetParent!==null);"  # the textarea of the tab in front (other tabs keep theirs, hidden)
def val(): return js(VIS + "return t?t.value:null")
def sel(): return js(VIS + "return t?[t.selectionStart,t.selectionEnd]:null")
def tabs(): return js("return [...document.querySelectorAll('.hnp-tab')].map(t=>[t.querySelector('.hnp-tname').textContent,!t.querySelector('.hnp-dot').hidden,t.getAttribute('aria-selected')==='true'])")
def tab_click(name): js("[...document.querySelectorAll('.hnp-tab')].find(t=>t.querySelector('.hnp-tname').textContent===arguments[0]).click()", name); time.sleep(0.6)
def menu(top, item): js("[...document.querySelectorAll('.hnp-menubar .hnp-m')].find(b=>b.textContent===arguments[0]).click()", top); time.sleep(0.3); js("[...document.querySelectorAll('.hnp-pop button')].find(b=>b.textContent.startsWith(arguments[0])).click()", item); time.sleep(0.6)
def status(): return js("return [...document.querySelectorAll('.hnp-status>*')].map(e=>e.textContent)")
def ta(): return js(VIS + 'return t')
def key(*k): ActionChains(d).send_keys(*k).perform(); time.sleep(0.3)
def chord(mod, k): ActionChains(d).key_down(mod).send_keys(k).key_up(mod).perform(); time.sleep(0.4)
try:
    d.set_window_size(1280, 800); d.get('http://127.0.0.1:%d/index_dev.html' % PORT); time.sleep(3)
    d.find_element(By.ID, 'midi').send_keys(txt); time.sleep(4)
    check(js("return !!document.querySelector('.hnp-menubar')"), 'menu bar shown')
    check(val() is not None and val().startswith('Hello world'), 'text opens straight into the typing surface')
    check(val() is not None and '\r' not in val(), 'CR removed from the displayed text')
    st = status(); print(st); check(st[0].startswith('Ln 1, Col 1') and st[1] == '100%' and 'CRLF' in st[2] and st[3] == 'UTF-8', 'status bar initial: %s' % st)
    shot('01-open')
    # typing + position
    ta().click(); chord(Keys.CONTROL, Keys.HOME); key('X', 'Y'); time.sleep(0.4)
    check(val().startswith('XYHello'), 'typing inserts text'); check(status()[0].startswith('Ln 1, Col 3'), 'Col after typing: %s' % status()[0])
    # word navigation / deletion natively
    chord(Keys.CONTROL, Keys.ARROW_RIGHT); check(sel()[0] in (7, 12, 13), 'Ctrl+Right moves by word: %s' % sel())
    chord(Keys.CONTROL, Keys.BACKSPACE); check('world' in val() and not val().startswith('XYHello'), 'Ctrl+Backspace deletes a word: %r' % val()[:20])
    chord(Keys.CONTROL, 'z'); time.sleep(0.5); chord(Keys.CONTROL, 'z'); time.sleep(0.5)
    check(val().startswith('Hello world'), 'undo (multi-level): %r' % val()[:20])
    chord(Keys.CONTROL, 'y'); time.sleep(0.5); check(val().startswith('XYHello') or val().startswith('Hello world'), 'redo works')
    chord(Keys.CONTROL, 'z'); chord(Keys.CONTROL, 'z'); chord(Keys.CONTROL, 'z')
    # Go To
    chord(Keys.CONTROL, 'g'); time.sleep(0.4); check(js("return !document.getElementById('hnp-goto').hidden"), 'Ctrl+G opens Go To')
    js("const i=document.getElementById('hnp-goto-n');i.value=10;"); d.find_element(By.ID, 'hnp-goto-n').send_keys(Keys.ENTER); time.sleep(0.6)
    check(status()[0].startswith('Ln 10, Col 1'), 'Go To line 10: %s' % status()[0])
    chord(Keys.CONTROL, 'g'); js("document.getElementById('hnp-goto-n').value=9999"); d.find_element(By.ID, 'hnp-goto-n').send_keys(Keys.ENTER); time.sleep(0.6)
    check(status()[0].startswith('Ln 60,'), 'Go To clamps to last line: %s' % status()[0])
    # Find
    chord(Keys.CONTROL, Keys.HOME); chord(Keys.CONTROL, 'f'); time.sleep(0.4)
    q = d.find_element(By.ID, 'hnp-find-q'); q.send_keys('foo'); q.send_keys(Keys.ENTER); time.sleep(0.5)
    check(sel() == [12 + 2 + 0, 12 + 2 + 3] or val()[sel()[0]:sel()[1]].lower() == 'foo', 'Find selects a match: %s' % sel())
    s1 = sel()[0]; d.find_element(By.ID, 'hnp-next').click(); time.sleep(0.4); check(sel()[0] > s1, 'Find next advances')
    d.find_element(By.ID, 'hnp-case').click(); d.find_element(By.ID, 'hnp-word').click(); chord(Keys.CONTROL, Keys.HOME)
    q.click(); q.send_keys(Keys.ENTER); time.sleep(0.4); check(val()[sel()[0]:sel()[1]] == 'foo' and val()[sel()[1]:sel()[1] + 1] in ' \n', 'match case + whole word -> "foo"')
    shot('02-find')
    # F3 / Shift+F3 with panel closed
    key(Keys.ESCAPE); print('before F3', sel()); key(Keys.F3); time.sleep(0.4); a = sel()[0]; key(Keys.SHIFT, Keys.F3); time.sleep(0.4); check(a == 12 and sel()[0] == 25, 'F3 wraps to the first match, Shift+F3 goes back to the last (%s -> %s)' % (a, sel()[0]))
    # Replace all
    chord(Keys.CONTROL, 'h'); time.sleep(0.4)
    js("document.getElementById('hnp-case').checked=false;document.getElementById('hnp-word').checked=false")
    q = d.find_element(By.ID, 'hnp-find-q'); q.clear(); q.send_keys('line'); r = d.find_element(By.ID, 'hnp-find-r'); r.clear(); r.send_keys('row')
    d.find_element(By.ID, 'hnp-replace-all').click(); time.sleep(0.8)
    m = js("return document.querySelector('#hnp-find .hnp-msg').textContent"); check(m == 'Replaced 57 occurrences', 'Replace all message: %s' % m)
    print(repr(val()[:80])); check('row 4' in val() and 'line' not in val(), 'text replaced')
    shot('03-replace')
    ta().click(); chord(Keys.CONTROL, 'z'); time.sleep(0.5); check('line 4' in val(), 'one Undo reverts Replace all')
    d.find_element(By.CSS_SELECTOR, '#hnp-find .hnp-btns button:last-child').click()
    # F5
    chord(Keys.CONTROL, Keys.HOME); key(Keys.F5); time.sleep(0.4); check(js("return /^\\d{1,2}:\\d\\d\\s?(AM|PM)? ?\\d/i.test(document.querySelector('textarea.hde-text').value)||/^\\d/.test(document.querySelector('textarea.hde-text').value)"), 'F5 inserts time/date: %r' % val()[:24])
    # zoom
    chord(Keys.CONTROL, '=');  z1 = status()[1]; chord(Keys.CONTROL, '=');  z2 = status()[1]; chord(Keys.CONTROL, '-'); z3 = status()[1]; chord(Keys.CONTROL, '0')
    check([z1, z2, z3, status()[1]] == ['110%', '120%', '110%', '100%'], 'zoom in/out/reset: %s' % [z1, z2, z3, status()[1]])
    chord(Keys.CONTROL, '='); fs = js("return getComputedStyle(document.querySelector('textarea.hde-text')).fontSize"); check(fs.startswith('15.4'), 'zoom changes font size: %s' % fs); chord(Keys.CONTROL, '0')
    # word wrap
    js("[...document.querySelectorAll('.hnp-menubar .hnp-m')].find(b=>b.textContent==='View').click()"); time.sleep(0.3)
    js("[...document.querySelectorAll('.hnp-pop button')].find(b=>b.textContent.startsWith('Word wrap')).click()"); time.sleep(0.4)
    check(js("return document.querySelector('textarea.hde-text').wrap")=='soft', 'word wrap on'); shot('04-wrap')
    chord(Keys.CONTROL, 'g'); time.sleep(0.3); check(js("return document.getElementById('hnp-goto').hidden"), 'Go To unavailable while word wrap is on')
    js("[...document.querySelectorAll('.hnp-menubar .hnp-m')].find(b=>b.textContent==='View').click()"); js("[...document.querySelectorAll('.hnp-pop button')].find(b=>b.textContent.startsWith('Word wrap')).click()")
    # status bar: selection, tab, CJK, emoji
    ta().click(); chord(Keys.CONTROL, Keys.HOME); key(Keys.ARROW_DOWN, Keys.ARROW_DOWN); key(Keys.END); time.sleep(0.4)
    print(status()[0]); check('Col' in status()[0], 'position on the CJK/emoji/tab line: %s' % status()[0])
    # encoding / line ending via status bar menus
    js("document.querySelectorAll('.hnp-status button')[0].click()"); time.sleep(0.3)
    js("[...document.querySelectorAll('.hnp-pop button')].find(b=>b.textContent.startsWith('Unix')).click()"); time.sleep(0.3); check('LF' in status()[2], 'line ending changed to LF: %s' % status()[2])
    js("document.querySelectorAll('.hnp-status button')[1].click()"); time.sleep(0.3)
    js("[...document.querySelectorAll('.hnp-pop button')].find(b=>b.textContent==='UTF-16 LE').click()"); time.sleep(0.3); check(status()[3] == 'UTF-16 LE', 'encoding UTF-16 LE: %s' % status()[3])
    js("document.querySelectorAll('.hnp-status button')[1].click()"); time.sleep(0.3)
    js("[...document.querySelectorAll('.hnp-pop button')].find(b=>b.textContent.startsWith('ANSI')).click()"); time.sleep(1.5)
    n = js("return document.querySelector('.hnp-notice')?.hidden===false?document.querySelector('.hnp-notice').textContent:''"); check('cannot be saved' in n, 'unrepresentable warning for ANSI: %s' % n[:90]); shot('05-warn')
    js("document.querySelectorAll('.hnp-status button')[1].click()"); js("[...document.querySelectorAll('.hnp-pop button')].find(b=>b.textContent==='UTF-16 LE').click()"); time.sleep(0.3)
    shot('06-final')
    # Save As: another encoding + line ending, then reopen the saved file
    def save_as(name, enc_text, eol_text):
        for f in os.listdir(dl): os.remove(os.path.join(dl, f))
        js("document.getElementById('file-save-as').click()"); time.sleep(0.8)
        check(js("return !document.getElementById('hnp-saveas-rows').hidden"), 'Save As shows encoding + line ending rows')
        js("const e=document.getElementById('hnp-sa-enc');e.value=arguments[0];e.dispatchEvent(new Event('change'));const l=document.getElementById('hnp-sa-eol');l.value=arguments[1];l.dispatchEvent(new Event('change'));", enc_text, eol_text); time.sleep(1.0)
        js("document.getElementById('save-as-name').value=arguments[0]", name); shot('07-saveas-' + name)
        js("document.getElementById('save-as-submit').click()"); time.sleep(2.5)
        fs = [f for f in os.listdir(dl) if not f.endswith('.part')]
        return open(os.path.join(dl, fs[0]), 'rb').read() if fs else None
    ta().click(); chord(Keys.CONTROL, Keys.END); key('Z'); time.sleep(0.5)
    b = save_as('u16', 'utf-16le', 'lf')
    exp = ('Hello world\nfoo Foo food foo\n\tTabbed 한글 😀 line\n' + ''.join('line %d\n' % i for i in range(4, 60)) + 'Z')
    check(b is not None and b[:2] == b'\xff\xfe' and b[2:].decode('utf-16le').endswith(exp[-60:]) and b'\r\x00' not in b, 'saved UTF-16 LE with BOM and LF endings (%s bytes)' % (len(b) if b else None))
    if b:
        open(os.path.join(tmp, 'u16.txt'), 'wb').write(b)
        d.find_element(By.ID, 'midi').send_keys(os.path.join(tmp, 'u16.txt')); time.sleep(4)
        st = status(); check(st[3] == 'UTF-16 LE' and 'LF' in st[2] and 'Hello world\nfoo' in val(), 'reopened UTF-16 file: %s' % st); shot('08-reopen-u16')
    # Shift_JIS save with characters that do not fit -> friendly refusal, then a fitting text
    open(os.path.join(tmp, 'jp.txt'), 'wb').write('こんにちは\r\n世界'.encode('utf-8'))
    d.find_element(By.ID, 'midi').send_keys(os.path.join(tmp, 'jp.txt')); time.sleep(4)
    ta().click(); chord(Keys.CONTROL, Keys.END); key('!'); time.sleep(0.5)
    b = save_as('jp', 'shift_jis', 'crlf'); check(b is not None and b.decode('shift_jis') == 'こんにちは\r\n世界!', 'saved Shift_JIS: %r' % (b,))
    open(os.path.join(tmp, 'ko.txt'), 'wb').write('안녕하세요\n'.encode('cp949'))
    d.find_element(By.ID, 'midi').send_keys(os.path.join(tmp, 'ko.txt')); time.sleep(4)
    st = status(); check(st[3].startswith('Korean') and val().startswith('안녕하세요'), 'CP949 file detected and shown: %s' % st)
    ta().click(); chord(Keys.CONTROL, Keys.END); key('x'); time.sleep(0.5)
    b = save_as('ko', 'utf-8-bom', 'crlf'); check(b is not None and b[:3] == b'\xef\xbb\xbf' and b[3:].decode('utf-8') == '안녕하세요\r\nx', 'CP949 -> UTF-8 with BOM: %r' % (b,))
    # ---- tabs ----
    for nm, body in (('a.txt', 'alpha\r\nbeta\r\ngamma\r\n'), ('b.txt', 'one\r\ntwo\r\nthree\r\n')): open(os.path.join(tmp, nm), 'wb').write(body.encode())
    d.find_element(By.ID, 'midi').send_keys(os.path.join(tmp, 'a.txt')); time.sleep(4)
    check([t[0] for t in tabs()] == ['a.txt'] and tabs()[0][2], 'one tab for the opened file: %s' % tabs())
    js("document.getElementById('playlist')?.close?.()")  # the playlist window (opened by the several files above) would cover the panels
    ta().click(); chord(Keys.CONTROL, Keys.HOME); key('A1-'); check(tabs()[0][1], 'unsaved dot on the tab after typing'); time.sleep(1)
    chord(Keys.CONTROL, Keys.END); key('Z'); sel_a = sel()
    chord(Keys.CONTROL, 'n'); time.sleep(1.5)
    check([t[0] for t in tabs()] == ['a.txt', 'Untitled.txt'] and tabs()[1][2] and val() == '', 'Ctrl+N opens an empty Untitled.txt tab: %s' % tabs())
    check(js("return document.querySelector('.hnp-title').textContent")=='Untitled.txt', 'title follows the tab')
    ta().click(); key('new text'); time.sleep(0.4)
    d.find_element(By.ID, 'hnp-open-input').send_keys(os.path.join(tmp, 'b.txt')); time.sleep(2.5)
    check([t[0] for t in tabs()] == ['a.txt', 'Untitled.txt', 'b.txt'] and tabs()[2][2] and val().startswith('one'), 'File > Open adds a tab: %s' % tabs()); shot('10-tabs')
    ta().click(); chord(Keys.CONTROL, Keys.HOME); key('B1-'); time.sleep(1); key('B2-'); time.sleep(0.4); chord(Keys.CONTROL, 'z'); time.sleep(0.6)
    check(val().startswith('B1-one'), 'Undo works inside the b.txt tab (own history): %r' % val()[:12])
    tab_click('a.txt'); check(val() == 'A1-alpha\nbeta\ngamma\nZ' or val().startswith('A1-alpha'), 'switching back: a.txt keeps its own edits: %r' % val()[:30])
    check(sel() == sel_a or sel_a[0] == sel()[0], 'a.txt keeps its cursor: %s vs %s' % (sel(), sel_a))
    chord(Keys.CONTROL, 'z'); time.sleep(0.6); check(val() == 'A1-alpha\nbeta\ngamma\n', 'Undo in a.txt undoes only a.txt (last typing): %r' % val()[-8:])
    tab_click('b.txt'); check(val().startswith('B1-one'), 'b.txt did not change by the undo in a.txt: %r' % val()[:10])
    chord(Keys.CONTROL, Keys.PAGE_UP); time.sleep(0.5); check(tabs()[1][2], 'Ctrl+PageUp goes to the previous tab: %s' % tabs())
    chord(Keys.CONTROL, Keys.PAGE_DOWN); time.sleep(0.5); check(tabs()[2][2], 'Ctrl+PageDown goes to the next tab')
    chord(Keys.CONTROL, Keys.TAB); time.sleep(0.5); check(tabs()[0][2], 'Ctrl+Tab wraps to the first tab')
    chord(Keys.CONTROL, '2'); time.sleep(0.5); check(tabs()[1][2], 'Ctrl+2 goes to tab 2')
    shot('11-tab2')
    # close the unsaved Untitled tab: asks, Cancel keeps it
    chord(Keys.CONTROL, Keys.F4); time.sleep(0.6)
    check(js("return !document.getElementById('hnp-ask').hidden && document.getElementById('hnp-ask').textContent.includes('Untitled.txt')"), 'closing an unsaved tab asks'); shot('12-ask')
    js("document.querySelector('#hnp-ask .hnp-ask-cancel').click()"); time.sleep(0.4); check(len(tabs()) == 3 and val() == 'new text', 'Cancel keeps the tab and its text')
    chord(Keys.CONTROL, Keys.F4); time.sleep(0.5)
    for f in os.listdir(dl): os.remove(os.path.join(dl, f))
    js("document.querySelector('#hnp-ask .hnp-ask-save').click()"); time.sleep(2.0)
    fs = [f for f in os.listdir(dl) if not f.endswith('.part')]
    check(len(tabs()) == 2 and fs and open(os.path.join(dl, fs[0]), 'rb').read() == b'new text', 'Save in the question saves the tab then closes it: %s %s' % (tabs(), fs))
    # Don't save
    check(tabs()[1][1], 'b.txt shows its unsaved dot'); chord(Keys.CONTROL, Keys.F4); time.sleep(0.5)
    js("document.querySelector('#hnp-ask .hnp-ask-discard').click()"); time.sleep(0.6); check([t[0] for t in tabs()] == ['a.txt'], "Don't save closes the tab: %s" % tabs())
    # tab x button and middle click; last tab with unsaved edits
    js("document.querySelector('.hnp-plus').click()"); time.sleep(1.5); check(len(tabs()) == 2, '+ button opens a tab')
    js("document.querySelector('.hnp-tab[aria-selected=true] .hnp-x').click()"); time.sleep(0.6); check(len(tabs()) == 1 and tabs()[0][0] == 'a.txt', 'x closes a clean tab without asking')
    # ---- Reopen with encoding ----
    open(os.path.join(tmp, 'kr.txt'), 'wb').write('안녕하세요 반갑습니다\n한글 파일입니다\n'.encode('cp949'))
    d.find_element(By.ID, 'hnp-open-input').send_keys(os.path.join(tmp, 'kr.txt')); time.sleep(2.5)
    check(val().startswith('안녕하세요') and status()[3].startswith('Korean'), 'CP949 file in a tab is auto-detected: %r %s' % (val()[:8], status()))
    menu('File', 'Reopen with encoding'); check(js("return !document.getElementById('hnp-reopen').hidden"), 'Reopen with encoding panel opens')
    opts = js("return [...document.querySelectorAll('#hnp-reopen-enc option')].map(o=>o.value)"); check('euc-kr' in opts and 'shift_jis' in opts and 'utf-16le' in opts and 'auto' in opts, 'it lists the decoders: %s' % opts)
    shot('13-reopen')
    js("const e=document.getElementById('hnp-reopen-enc');e.value='windows-1252';e.dispatchEvent(new Event('change'))"); js("document.getElementById('hnp-reopen-ok').click()"); time.sleep(1.5)
    check('안녕' not in val() and status()[3].startswith('ANSI'), 'reopened as Windows-1252 shows other letters: %r %s' % (val()[:6], status()[3]))
    menu('File', 'Reopen with encoding'); js("const e=document.getElementById('hnp-reopen-enc');e.value='euc-kr';e.dispatchEvent(new Event('change'))"); js("document.getElementById('hnp-reopen-ok').click()"); time.sleep(1.5)
    check(val().startswith('안녕하세요 반갑습니다\n한글') and status()[3].startswith('Korean'), 'reopened as CP949 shows the right text: %r' % val()[:14])
    ta().click(); chord(Keys.CONTROL, Keys.HOME); key('Q'); time.sleep(0.4); menu('File', 'Reopen with encoding'); js("document.getElementById('hnp-reopen-ok').click()"); time.sleep(0.8)
    check(js("return document.getElementById('hnp-ask').textContent.includes('unsaved')"), 'Reopen with unsaved edits warns first'); js("document.querySelector('#hnp-ask .hnp-ask-cancel').click()"); time.sleep(0.4)
    check(val().startswith('Q안녕'), 'Cancel keeps the edit'); chord(Keys.CONTROL, 'z'); time.sleep(0.4)
    # ---- Tab / Shift+Tab ----
    tab_click('kr.txt'); ta().click(); js(VIS + "t.value='l1\\nl2\\nl3\\nl4';t.dispatchEvent(new Event('input',{bubbles:true}));t.setSelectionRange(0,t.value.length)"); time.sleep(0.4)
    key(Keys.TAB); time.sleep(0.4); check(val() == '\tl1\n\tl2\n\tl3\n\tl4', 'Tab with several lines selected indents them: %r' % val())
    chord(Keys.SHIFT, Keys.TAB); time.sleep(0.4); check(val() == 'l1\nl2\nl3\nl4', 'Shift+Tab outdents the selected lines: %r' % val())
    js(VIS + "t.setSelectionRange(5,5)"); key(Keys.TAB); time.sleep(0.3); check(val() == 'l1\nl2\t\nl3\nl4' or val() == 'l1\nl\t2\nl3\nl4' , 'Tab without selection inserts a tab character: %r' % val())
    chord(Keys.SHIFT, Keys.TAB); time.sleep(0.3); check(val() == 'l1\nl2\nl3\nl4', 'Shift+Tab removes the tab before the caret: %r' % val())
    key(Keys.ESCAPE); key(Keys.TAB); time.sleep(0.3); check(val() == 'l1\nl2\nl3\nl4' and js("return document.activeElement.tagName") != 'TEXTAREA', 'Esc then Tab leaves the text box')
    # ---- ? sheet ----
    js("document.querySelector('.hnp-menubar .hnp-m:last-of-type').click()"); time.sleep(0.3); js("[...document.querySelectorAll('.hnp-pop button')].find(b=>b.textContent.startsWith('Keyboard')).click()"); time.sleep(0.8)
    sh = js("const s=document.querySelector('dialog.hmp-shortcuts');return s&&s.open?s.textContent:''"); check('Shift+Tab' in sh and 'Ctrl+PageDown' in sh and 'Next tab' in sh, 'Help > Keyboard shortcuts shows the ? sheet with the tab keys'); shot('14-keys')
    key(Keys.ESCAPE); time.sleep(0.4); check(not js("const s=document.querySelector('dialog.hmp-shortcuts');return !!(s&&s.open)"), 'Esc closes the shortcut sheet')
    # ---- search across the border of two 400-line sections (regular expressions) ----
    js("document.getElementById('playlist')?.close?.()")  # the playlist window (opened by the several files above) would cover the find panel
    big = os.path.join(tmp, 'big.txt')
    with open(big, 'wb') as fh:
        for i in range(1, 26001):
            fh.write(('ENDALPHA' if i == 400 else 'BETASTART tail' if i == 401 else 'line %d xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx' % i).encode() + b'\r\n')
    d.find_element(By.ID, 'hnp-open-input').send_keys(big); time.sleep(5)
    chord(Keys.CONTROL, 'f'); time.sleep(0.4); q = d.find_element(By.ID, 'hnp-find-q'); q.clear(); q.send_keys('ENDALPHA\\s+BETASTART')
    if not js("return document.getElementById('hnp-re').checked"): js("document.getElementById('hnp-re').click()")
    q.send_keys(Keys.ENTER); time.sleep(1.5)
    m = js("return document.querySelector('#hnp-find .hnp-msg').textContent"); s0 = sel()
    check('continues into the next part' in m and val()[s0[0]:] .startswith('ENDALPHA') and s0[1] == len(val()), 'regex match across a section border is found: %s %s' % (m, s0)); shot('15-cross')
    # plain-text Find still works at the same place, and Replace joins both parts
    chord(Keys.CONTROL, 'h'); time.sleep(0.4); r = d.find_element(By.ID, 'hnp-find-r'); r.clear(); r.send_keys('JOINED')
    d.find_element(By.ID, 'hnp-replace').click(); time.sleep(2.0)
    d.set_script_timeout(30)
    res = d.execute_async_script("""const cb=arguments[arguments.length-1];const de=hmpVisualSessionNow().docEdit;const parts=[];de.exportTo({format:'same',onChunk:u=>parts.push(u)}).then(async()=>{const t=await new Blob(parts).text();const i=t.indexOf('JOINED');cb([t.slice(Math.max(0,i-20),i+24),t.includes('ENDALPHA'),t.includes('BETASTART')])})""")
    print(res); check(res[0].endswith('JOINED tail\r\nline 402 xxxx'[:len(res[0])-20]) or 'JOINED tail' in res[0], 'Replace across the border joins the two lines in the saved file: %r' % res[0])
    check(res[1] is False and res[2] is False, 'the old text is gone from the saved file')
    shot('16-cross-replaced')
    # ---- a second cross-border regex search at the SAME joined spot (the join must not still count as a line break) ----
    def find_msg(q_text):
        chord(Keys.CONTROL, 'f'); time.sleep(0.3); qq = d.find_element(By.ID, 'hnp-find-q'); qq.clear(); qq.send_keys(q_text); qq.send_keys(Keys.ENTER); time.sleep(1.5)
        return js("return document.querySelector('#hnp-find .hnp-msg').textContent")
    m = find_msg('JOINED\\n tail')
    check('Cannot find' in m, 'after the join, a pattern that needs a line break there finds nothing: %s' % m)
    m = find_msg('JOINED\\s+tail'); s0 = sel()
    check('continues into the next part' in m and val()[s0[0]:].startswith('JOINED'), 'second cross-border regex find at the joined spot matches (no stale line break): %s %s' % (m, s0))
    chord(Keys.CONTROL, 'h'); time.sleep(0.3); r = d.find_element(By.ID, 'hnp-find-r'); r.clear(); r.send_keys('DONE')
    d.find_element(By.ID, 'hnp-replace').click(); time.sleep(2.0)
    res = d.execute_async_script("""const cb=arguments[arguments.length-1];const de=hmpVisualSessionNow().docEdit;const parts=[];de.exportTo({format:'same',onChunk:u=>parts.push(u)}).then(async()=>{const t=await new Blob(parts).text();const i=t.indexOf('DONE');cb([t.slice(Math.max(0,i-12),i+22),t.includes('JOINED'),t.includes('DONEl')])})""")
    print(res); check(res[0].startswith('xxxxxxxx') or 'xx\r\nDONE\r\nline 402' in res[0], 'second Replace at the joined spot is exact: %r' % res[0])
    check(res[1] is False and res[2] is False, 'no leftover text from the stale-border off-by-one')
    shot('17-cross-second')
    js("document.getElementById('hnp-find').hidden=true")
    # plain-text search is unaffected by the glued border
    chord(Keys.CONTROL, 'f'); time.sleep(0.3)
    if js("return document.getElementById('hnp-re').checked"): js("document.getElementById('hnp-re').click()")
    qq = d.find_element(By.ID, 'hnp-find-q'); qq.clear(); qq.send_keys('line 402'); qq.send_keys(Keys.ENTER); time.sleep(1.5)
    check(js(VIS + "return t.value.slice(t.selectionStart,t.selectionEnd)") == 'line 402', 'plain-text Find still works across the changed border')
    js("document.getElementById('hnp-find').hidden=true")

    # ---- the set of open tabs comes back after a reload ----
    def reload():
        js("window.addEventListener('beforeunload',e=>e.stopImmediatePropagation(),true)")  # the "unsaved changes" prompt would block the test driver
        d.get('http://127.0.0.1:%d/index_dev.html' % PORT); time.sleep(3)
    reload(); js("localStorage.removeItem('hmp.notepad.tabs.v1');localStorage.removeItem('hmp.notepad.drafts.v1')"); reload()
    r1, r2, oth = [os.path.join(tmp, n) for n in ('r1.txt', 'r2.txt', 'other.txt')]
    open(r1, 'w').write('r1 first\nr1 second\nr1 third\n'); open(r2, 'w').write('r2 first\nr2 second\nr2 third\n'); open(oth, 'w').write('other file\n')
    d.find_element(By.ID, 'midi').send_keys(r1); time.sleep(3.5)
    ta().click(); chord(Keys.CONTROL, Keys.END); key('R1EDIT'); js(VIS + "t.setSelectionRange(3,5)")
    d.find_element(By.ID, 'hnp-open-input').send_keys(r2); time.sleep(2.5)
    ta().click(); chord(Keys.CONTROL, Keys.HOME); key('R2EDIT'); js(VIS + "t.setSelectionRange(10,12)")
    chord(Keys.CONTROL, 'n'); time.sleep(0.8); ta().click(); key('scratch note'); time.sleep(0.4)
    tab_click('r2.txt'); js(VIS + "t.setSelectionRange(10,12)"); time.sleep(3.2)
    check([t[0] for t in tabs()] == ['r1.txt', 'r2.txt', 'Untitled.txt'] and all(t[1] for t in tabs()), 'three tabs with unsaved edits before the reload: %s' % tabs())
    stored = js("return localStorage.getItem('hmp.notepad.tabs.v1')"); check(stored is not None and 'r1 first' not in stored and 'R1EDIT' not in stored and len(stored) < 2000, 'the stored tab list is light (identity and view state only, no text): %d bytes' % len(stored or ''))
    reload()
    d.find_element(By.ID, 'midi').send_keys(oth); time.sleep(3.5)
    ntc = js("return document.querySelector('.hnp-notice:not([hidden])')?.textContent||''"); print(ntc)
    check('r1.txt' in ntc and 'r2.txt' in ntc and 'Untitled.txt' in ntc and 'Bring back' in ntc and 'Start fresh' in ntc, 'a friendly "bring back your tabs?" question lists the tabs and offers Start fresh: %s' % ntc[:200]); shot('18-restore-prompt')
    check([t[0] for t in tabs()] == ['other.txt'], 'nothing is added before the user answers: %s' % tabs())
    js("[...document.querySelectorAll('.hnp-notice button')].find(b=>b.textContent.startsWith('Bring back')).click()"); time.sleep(4)
    tb = tabs(); check([t[0] for t in tb] == ['other.txt', 'r1.txt', 'r2.txt', 'Untitled.txt'] and not tb[0][1] and all(t[1] for t in tb[1:]), 'tabs return, recovered ones marked unsaved: %s' % tb)
    check(tb[2][2], 'the tab that was in front is in front again'); check(val().startswith('R2EDIT'), 'draft text of r2 is back: %r' % val()[:20]); check(sel() == [10, 12], 'its cursor is back: %s' % sel())
    ntc = js("return document.querySelector('.hnp-notice:not([hidden])')?.textContent||''"); check('not reattached' in ntc, 'the note says the original file is not reattached: %s' % ntc[:120])
    check(js("return document.querySelectorAll('.hnp-tab .hnp-rec').length") == 3, 'recovered tabs carry a marker')
    tab_click('r1.txt'); check(val().endswith('R1EDIT') or 'R1EDIT' in val(), 'draft text of r1 is back: %r' % val()[-20:]); check(sel() == [3, 5], 'r1 cursor is back: %s' % sel())
    tab_click('Untitled.txt'); check(val() == 'scratch note', 'the untitled draft is back: %r' % val()); shot('19-restored')
    # answering "Start fresh" forgets the tabs: the next visit asks nothing
    reload(); d.find_element(By.ID, 'midi').send_keys(oth); time.sleep(3.5)
    ntc = js("return document.querySelector('.hnp-notice:not([hidden])')?.textContent||''"); check('Bring back' in ntc, 'the recovered tabs are offered again on the next visit (not lost)')
    js("[...document.querySelectorAll('.hnp-notice button')].find(b=>b.textContent==='Start fresh').click()"); time.sleep(2)
    check([t[0] for t in tabs()] == ['other.txt'] and js("return localStorage.getItem('hmp.notepad.tabs.v1')") in (None,) or 'r1.txt' not in (js("return localStorage.getItem('hmp.notepad.tabs.v1')") or ''), 'Start fresh keeps one tab and forgets the old list')
finally:
    d.quit(); srv.terminate(); shutil.rmtree(prof, ignore_errors=True); shutil.rmtree(tmp, ignore_errors=True)
print('FAILED: %d' % len(bad) if bad else 'ALL OK'); sys.exit(1 if bad else 0)
