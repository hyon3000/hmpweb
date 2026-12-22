# Headless Firefox: a large text file (sections of 400 lines) keeps working in Notepad mode: Ctrl+End, Go To, Find across sections, Replace all limits, RSS.
# Usage: python3 test-notepad-huge.py [MB=60] [screenshot_dir]
import sys, os, time, tempfile, subprocess, shutil
from selenium import webdriver
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service
from selenium.webdriver.common.by import By
from selenium.webdriver.common.keys import Keys
from selenium.webdriver.common.action_chains import ActionChains
MB = int(sys.argv[1]) if len(sys.argv) > 1 else 60; OUT = sys.argv[2] if len(sys.argv) > 2 else None
ROOT = os.path.dirname(os.path.abspath(__file__)); PORT = 18929
tmp = tempfile.mkdtemp(prefix='nph'); path = os.path.join(tmp, 'big.txt'); N = MB * 1024 * 1024 // 40
with open(path, 'w') as f:
    for i in range(1, N + 1): f.write('line %09d filler filler filler%s\n' % (i, ' NEEDLE' if i == N - 7 else ''))
srv = subprocess.Popen(['python3', '-m', 'http.server', str(PORT), '--bind', '127.0.0.1', '-d', ROOT], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); time.sleep(1.2)
prof = tempfile.mkdtemp(prefix='nphf'); o = Options(); o.add_argument('-headless'); o.binary_location = '/usr/bin/firefox'; o.add_argument('-profile'); o.add_argument(prof)
d = webdriver.Firefox(options=o, service=Service(os.environ.get('GECKO', '/home/a/.cache/selenium/geckodriver/linux64/0.37.1/geckodriver')))
bad = []
def check(c, msg):
    print(('ok   ' if c else 'FAIL ') + msg, flush=True)
    if not c: bad.append(msg)
js = d.execute_script
def chord(m, k): ActionChains(d).key_down(m).send_keys(k).key_up(m).perform(); time.sleep(0.5)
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
    chord(Keys.CONTROL, 'h'); q.clear(); q.send_keys('filler'); r = d.find_element(By.ID, 'hnp-find-r'); r.clear(); r.send_keys('F'); d.find_element(By.ID, 'hnp-replace-all').click(); time.sleep(8)
    m = js("return document.querySelector('#hnp-find .hnp-msg').textContent"); check('too many' in m and 'Replaced' not in m, 'Replace all on a huge file is refused politely: %s' % m[:80])
    q.clear(); q.send_keys('NEEDLE'); r.clear(); r.send_keys('FOUND'); d.find_element(By.ID, 'hnp-replace-all').click(); time.sleep(8)
    m = js("return document.querySelector('#hnp-find .hnp-msg').textContent"); check(m == 'Replaced 1 occurrence', 'Replace all with one hit works: %s' % m)
    peak = rss(); print('RSS MB before/after open:', base, peak, 'slope MB/MB:', round((peak - base) / MB, 2))
    if OUT: os.makedirs(OUT, exist_ok=True); d.save_screenshot(os.path.join(OUT, 'huge-%dmb.png' % MB))
finally:
    d.quit(); srv.terminate(); shutil.rmtree(prof, ignore_errors=True); shutil.rmtree(tmp, ignore_errors=True)
print('FAILED: %d' % len(bad) if bad else 'ALL OK'); sys.exit(1 if bad else 0)
