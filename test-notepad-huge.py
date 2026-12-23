# Headless Firefox: a large text file (sections of 400 lines) keeps working in Notepad mode: Ctrl+End, Go To, Find across sections, Replace all limits, RSS.
# Two huge files in two tabs: each tab holds only its own 400-line window, memory stays flat, each keeps its own cursor.
# Usage: python3 test-notepad-huge.py [MB=60] [screenshot_dir]
import sys, os, time, tempfile, subprocess, shutil
from selenium import webdriver
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service
from selenium.webdriver.common.by import By
from selenium.webdriver.common.keys import Keys
from selenium.webdriver.common.action_chains import ActionChains
MB = int(sys.argv[1]) if len(sys.argv) > 1 else 60; OUT = sys.argv[2] if len(sys.argv) > 2 else None
ROOT = os.path.dirname(os.path.abspath(__file__)); PORT = int(os.environ.get('PORT') or 0) or (lambda s: (s.bind(('127.0.0.1', 0)), s.getsockname()[1], s.close())[1])(__import__('socket').socket())   # a free port unless PORT is set
tmp = tempfile.mkdtemp(prefix='nph'); path = os.path.join(tmp, 'big.txt'); N = MB * 1024 * 1024 // 40
with open(path, 'w') as f:
    for i in range(1, N + 1): f.write('line %09d filler filler filler%s\n' % (i, ' NEEDLE' if i == N - 7 else ''))
path2 = os.path.join(tmp, 'second.txt')
with open(path2, 'w') as f:
    for i in range(1, N + 1): f.write('other %09d padding padding padding\n' % i)
srv = subprocess.Popen(['python3', '-m', 'http.server', str(PORT), '--bind', '127.0.0.1', '-d', ROOT], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); time.sleep(1.2)
prof = tempfile.mkdtemp(prefix='nphf'); o = Options(); o.add_argument('-headless'); o.binary_location = '/usr/bin/firefox'; o.add_argument('-profile'); o.add_argument(prof)
d = webdriver.Firefox(options=o, service=Service(os.environ.get('GECKO', '/home/a/.cache/selenium/geckodriver/linux64/0.37.1/geckodriver')))
bad = []
def check(c, msg):
    print(('ok   ' if c else 'FAIL ') + msg, flush=True)
    if not c: bad.append(msg)
js = d.execute_script
def chord(m, k): ActionChains(d).key_down(m).send_keys(k).key_up(m).perform(); time.sleep(0.5)
def wait_msg():  # Replace all reads the whole file section by section: wait until it says what it did
    time.sleep(1)
    for _ in range(90):
        if js("return document.querySelector('#hnp-find .hnp-msg').textContent") != 'Replacing…': break
        time.sleep(1)
def status(): return js("return [...document.querySelectorAll('.hnp-status>*')].map(e=>e.textContent)")
def rss():
    out = subprocess.run("ps -C firefox -o rss= | sort -n | tail -3", shell=True, capture_output=True, text=True).stdout.split(); return sum(int(x) for x in out) // 1024
try:
    d.set_window_size(1280, 800); d.get('http://127.0.0.1:%d/index_dev.html' % PORT); time.sleep(3)
    base = rss(); d.find_element(By.ID, 'midi').send_keys(path); time.sleep(6)
    check(js("return !!document.querySelector('.hnp-menubar')"), 'menu bar on a %d MB file (%d lines)' % (MB, N))
    # no auto-begin above 32 MB: click starts editing
    if MB > 32: chord(Keys.CONTROL, 'g')   # starts editing (indexing the file once)
    t0 = time.time()
    for _ in range(240):
        if js("return !!document.querySelector('textarea.hde-text')"): break
        time.sleep(1)
    print('textarea after %.0fs' % (time.time() - t0))
    js("document.getElementById('hnp-goto')&&(document.getElementById('hnp-goto').hidden=true)"); d.find_element(By.CSS_SELECTOR, 'textarea.hde-text').click(); chord(Keys.CONTROL, Keys.END); time.sleep(2.5)
    st = status(); check(st[0].startswith('Ln %s,' % format(N + 1, ',')), 'Ctrl+End goes to the end of the whole file: %s' % st[0])
    chord(Keys.CONTROL, Keys.HOME); time.sleep(1); check(status()[0].startswith('Ln 1,'), 'Ctrl+Home goes to the start: %s' % status()[0])
    chord(Keys.CONTROL, 'g'); js("document.getElementById('hnp-goto-n').value=%d" % (N // 2)); d.find_element(By.ID, 'hnp-goto-n').send_keys(Keys.ENTER); time.sleep(1.5)
    check(status()[0].startswith('Ln %s,' % format(N // 2, ',')), 'Go To the middle: %s' % status()[0])
    t = js("const t=document.querySelector('textarea.hde-text');return t.value.split('\\n')[%d]" % ((N // 2 - 1) % 400)); check(t.startswith('line %09d' % (N // 2)), 'the shown line is the right one: %s' % t[:20])
    chord(Keys.CONTROL, 'f'); q = d.find_element(By.ID, 'hnp-find-q'); q.clear(); q.send_keys('NEEDLE'); q.send_keys(Keys.ENTER)
    for _ in range(60):
        if js("const t=document.querySelector('textarea.hde-text');return t&&t.value.slice(t.selectionStart,t.selectionEnd)")=='NEEDLE': break
        time.sleep(1)
    check(js("const t=document.querySelector('textarea.hde-text');return t.value.slice(t.selectionStart,t.selectionEnd)") == 'NEEDLE', 'Find reaches a hit in the last sections')
    js('window.__e=[];window.addEventListener("error",e=>__e.push(String(e.message)));window.addEventListener("unhandledrejection",e=>__e.push(String(e.reason&&e.reason.stack||e.reason)))')
    chord(Keys.CONTROL, 'h'); q.clear(); q.send_keys('filler'); r = d.find_element(By.ID, 'hnp-find-r'); r.clear(); r.send_keys('F'); d.find_element(By.ID, 'hnp-replace-all').click(); js('window.__e=[];window.addEventListener("error",e=>__e.push(String(e.message)));window.addEventListener("unhandledrejection",e=>__e.push(String(e.reason&&e.reason.stack||e.reason)))'); time.sleep(8); print(js('return window.__e'))
    m = js("return document.querySelector('#hnp-find .hnp-msg').textContent"); check('too many' in m and 'Replaced' not in m, 'Replace all on a huge file is refused politely: %s' % m[:80])
    q.clear(); q.send_keys('NEEDLE'); r.clear(); r.send_keys('FOUND'); d.find_element(By.ID, 'hnp-replace-all').click(); wait_msg()
    m = js("return document.querySelector('#hnp-find .hnp-msg').textContent"); print(js('return window.__e')); check(m == 'Replaced 1 occurrence', 'Replace all with one hit works: %s' % m)
    # ---- a second huge file in a second tab ----
    VIS = "const t=[...document.querySelectorAll('textarea.hde-text')].find(x=>x.offsetParent!==null);"
    js("document.getElementById('hnp-find').hidden=true"); d.find_element(By.CSS_SELECTOR, 'textarea.hde-text').click(); chord(Keys.CONTROL, Keys.HOME); time.sleep(1.5); one = rss()
    d.find_element(By.ID, 'hnp-open-input').send_keys(path2)
    for _ in range(240):
        if js(VIS + "return !!t&&t.value.startsWith('other')"): break
        time.sleep(1)
    check(js(VIS + "return !!t&&t.value.startsWith('other')"), 'second huge file opens in its own tab')
    check(js("return [...document.querySelectorAll('.hnp-tab .hnp-tname')].map(x=>x.textContent)") == ['big.txt', 'second.txt'], 'two tabs')
    d.find_element(By.CSS_SELECTOR, '.hnp-tabhost textarea').click(); chord(Keys.CONTROL, Keys.END); time.sleep(2.5)
    check(status()[0].startswith('Ln %s,' % format(N + 1, ',')), 'tab 2: Ctrl+End reaches the end of its own file: %s' % status()[0])
    two = rss()
    js("[...document.querySelectorAll('.hnp-tab')][0].click()"); time.sleep(1.5)
    check(js(VIS + "return t.value.includes('NEEDLE')||t.value.includes('FOUND')||t.value.startsWith('line')"), 'tab 1 shows its own file again (not the other one)')
    check(status()[0].startswith('Ln 1,'), 'tab 1 keeps its own position (the start) while tab 2 was at its end: %s' % status()[0])
    for _ in range(4):
        js("[...document.querySelectorAll('.hnp-tab')][1].click()"); time.sleep(0.8); js("[...document.querySelectorAll('.hnp-tab')][0].click()"); time.sleep(0.8)
    three = rss(); n_ta = js("return document.querySelectorAll('textarea.hde-text').length"); big = js("return Math.max(...[...document.querySelectorAll('textarea.hde-text')].map(t=>t.value.length))")
    check(n_ta == 2 and big < 100000, 'each tab holds one 400-line window only (%d textareas, largest %d chars)' % (n_ta, big))
    print('RSS MB: one file %d, two files in tabs %d, after 8 tab switches %d; second tab costs %.1f MB for a %d MB file' % (one, two, three, two - one, MB))
    check(two - one < max(150, MB * 0.5) and three - two < 60, 'memory flat: the second tab adds %d MB for a %d MB file, switching adds %d MB' % (two - one, MB, three - two))
    # ---- reload: the tab list comes back lightly (a huge file keeps only its identity; the unsaved change is offered when the file is opened again) ----
    time.sleep(3.5)
    stored = js("return localStorage.getItem('hmp.notepad.tabs.v1')"); check(stored is not None and len(stored) < 3000 and 'FOUND' not in stored, 'the stored tab list of two huge files is light: %d bytes' % len(stored or ''))
    js("window.addEventListener('beforeunload',e=>e.stopImmediatePropagation(),true)"); d.get('http://127.0.0.1:%d/index_dev.html' % PORT); time.sleep(3)
    r0 = rss(); d.find_element(By.ID, 'midi').send_keys(path2); time.sleep(6)
    ntc = js("return document.querySelector('.hnp-notice:not([hidden])')?.textContent||''"); print(ntc)
    check('big.txt' in ntc and 'large file' in ntc, 'after a reload the huge tab with unsaved changes is named, with how to get the change back: %s' % ntc[:150])
    r1 = rss(); check(js("return document.querySelectorAll('.hnp-tab').length") == 1 and r1 - r0 < max(150, MB * 0.5), 'nothing big is loaded by the restore step: tabs=1, RSS +%d MB' % (r1 - r0))
    d.find_element(By.ID, 'hnp-open-input').send_keys(path)
    for _ in range(120):
        if js("return (document.querySelector('.hnp-notice:not([hidden])')?.textContent||'').includes('last visit')"): break
        time.sleep(1)
    ntc = js("return document.querySelector('.hnp-notice:not([hidden])')?.textContent||''"); check('unsaved changes from your last visit' in ntc, 'opening the big file again offers its unsaved change: %s' % ntc[:100])
    js("[...document.querySelectorAll('.hnp-notice button')].find(b=>b.textContent.startsWith('Restore')).click()"); time.sleep(3)
    r2 = rss(); check(r2 - r1 < max(150, MB * 0.5), 'memory stays flat while the big tab comes back: RSS +%d MB' % (r2 - r1))
    peak = rss(); print('RSS MB before/after open:', base, peak, 'slope MB/MB:', round((peak - base) / MB, 2))
    if OUT: os.makedirs(OUT, exist_ok=True); d.save_screenshot(os.path.join(OUT, 'huge-%dmb.png' % MB))
finally:
    d.quit(); srv.terminate(); shutil.rmtree(prof, ignore_errors=True); shutil.rmtree(tmp, ignore_errors=True)
print('FAILED: %d' % len(bad) if bad else 'ALL OK'); sys.exit(1 if bad else 0)
