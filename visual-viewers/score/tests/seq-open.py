# Browser test (headless Firefox): opens several score files one after another on ONE page and checks that each shows ink and its own
# title, that no '[score]' warnings appear, and that Play/Pause/Stop never add playlist entries or open the Playlist dialog.
# Usage: python3 seq-open.py file1 file2 ... (.hmpscore/.nwc/...; default: five of /home/a/Desktop/stuff/nwc_samples)
import sys, os, time, io, json, shutil, tempfile, subprocess
from selenium import webdriver
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service
from selenium.webdriver.common.by import By
from PIL import Image
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '../../..')); PORT = 18872
NW = '/home/a/Desktop/stuff/nwc_samples'
files = sys.argv[1:] or [os.path.join(NW, f) for f in ('nwcv_nwcs_conop9-lesson1.nwc', 'nwcv_nwcs_dingdong.nwc', 'nwcv_nwcs_handalex-28.nwc', 'nwcv_samples_bwv140-2.nwc', 'nwcv_samples_WhatChildIsThis.nwc')]
srv = subprocess.Popen(['python3', '-m', 'http.server', str(PORT), '--bind', '127.0.0.1', '-d', ROOT], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); time.sleep(1.2)
prof = tempfile.mkdtemp(prefix='seqff'); o = Options(); o.add_argument('-headless'); o.binary_location = '/usr/bin/firefox'; o.add_argument('-profile'); o.add_argument(prof)
d = webdriver.Firefox(options=o, service=Service(os.environ.get('GECKO', '/home/a/.cache/selenium/geckodriver/linux64/0.37.1/geckodriver')))
bad = []
def ink():
    png = d.get_screenshot_as_png(); img = Image.open(io.BytesIO(png)).convert('L'); best = 0
    for cv in d.find_elements(By.CSS_SELECTOR, '#dlg-score-editor canvas'):
        if cv.size['width'] < 200: continue
        l, t = cv.location['x'], cv.location['y']; box = (int(l), int(t), int(l + min(cv.size['width'], 800)), int(t + cv.size['height']))
        c = img.crop(box); h = c.histogram(); best = max(best, sum(h[:160]) / (c.width * c.height) * 100)
    return best
try:
    d.set_window_size(1400, 1000); d.get('http://127.0.0.1:%d/index_dev.html' % PORT); time.sleep(3)
    d.execute_script("window.__w=[];const w=console.warn;console.warn=(...a)=>{__w.push(a.map(String).join(' ').slice(0,200));w(...a)}")
    for i, f in enumerate(files):
        d.find_element(By.ID, 'midi').send_keys(f); time.sleep(1); t0 = time.time(); title = None
        while time.time() - t0 < 90:
            time.sleep(0.5)
            st = d.execute_script("return [document.getElementById('se-status')?.textContent||'', document.getElementById('se-title')?.textContent||'']")
            if st[0].startswith('Opened'): break
        if os.environ.get('CLOSE'): pass
        time.sleep(3); title = d.execute_script("return document.getElementById('se-title').textContent"); k = ink()
        want = d.execute_script("return globalThis.hmpScoreEdit.test().doc().store?.hdr?.title ?? globalThis.hmpScoreEdit.test().doc().hdr?.title ?? ''")
        ok = k > 0.5 and (not want or want in title)
        print(i + 1, os.path.basename(f), '|', title, '| ink %.2f%%' % k, 'OK' if ok else 'FAIL', flush=True)
        if not ok: bad.append(f)
        if os.environ.get('CLOSE') and i < len(files) - 1: d.execute_script("globalThis.hmpTools.close('score-editor')"); time.sleep(1)
    pre = d.execute_script("return [...document.querySelectorAll('#playlistitems li')].map(l=>l.textContent.trim().slice(0,50))"); print('playlist before Play:', pre)
    d.execute_script("document.getElementById('playlist').close()")
    d.find_element(By.ID, 'se-play').click(); time.sleep(3); d.find_element(By.ID, 'se-pause').click(); time.sleep(1); d.find_element(By.ID, 'se-stop').click(); time.sleep(1)
    pl = d.execute_script("return [document.getElementById('playlist').open, document.querySelectorAll('#playlistitems li').length]")
    print('playlist open/items after play-pause-stop:', pl)
    if pl[0] or pl[1] != len(pre): bad.append('playlist')
    w = d.execute_script("return window.__w.filter(x=>x.startsWith('[score]'))"); print('score warnings:', w)
    if w: bad.append('warnings')
finally:
    try: d.quit()
    except Exception: pass
    srv.terminate(); shutil.rmtree(prof, ignore_errors=True)
print('PASS' if not bad else 'FAIL ' + str(bad)); sys.exit(1 if bad else 0)
