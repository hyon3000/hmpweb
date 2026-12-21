# Firefox screenshots of the Edit tools tab and the Measure properties dialog. Usage: python3 edit-tools-shots.py <outdir>
import sys, os, re, time, subprocess, tempfile
from selenium import webdriver
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service
from selenium.webdriver.common.by import By
out = sys.argv[1]; os.makedirs(out, exist_ok=True)
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '../../..')); PORT = 18871
js = open(os.path.join(ROOT, 'hmp-score-edit.js')).read(); css = re.search(r'css\.textContent = `(.*?)`;', js, re.S).group(1)
page = os.path.join(os.path.dirname(__file__), '_et-harness.html')
open(page, 'w').write('<!doctype html><meta charset=utf-8><style>body{margin:0;background:#222}' + css + '</style><dialog id="dlg-score-editor"></dialog><script type="module">import {mountPanel} from "../score-panel.mjs?v=219"; const d=document.getElementById("dlg-score-editor"); window.api=mountPanel(d); d.show(); window.ready=true;</script>')
srv = subprocess.Popen(['taskset', '-c', '0-15', 'nice', '-n', '10', 'python3', '-m', 'http.server', str(PORT), '--bind', '127.0.0.1', '-d', ROOT], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
time.sleep(1)
o = Options(); o.add_argument('-headless'); o.binary_location = '/usr/bin/firefox'; o.add_argument('-profile'); o.add_argument(tempfile.mkdtemp(prefix='ffp'))
d = webdriver.Firefox(options=o, service=Service(os.environ.get('GECKO', '/home/a/.cache/selenium/geckodriver/linux64/0.37.1/geckodriver')))
try:
    d.set_window_size(1300, 900); d.get('http://127.0.0.1:%d/visual-viewers/score/tests/_et-harness.html' % PORT)
    for _ in range(60):
        if d.execute_script('return !!window.ready'): break
        time.sleep(0.2)
    d.find_element(By.ID, 'se-new').click(); time.sleep(1.5)
    d.find_element(By.CSS_SELECTOR, '[data-tab=tools]').click(); time.sleep(0.5)
    n = d.execute_script("return document.querySelectorAll('#se-pal button').length"); print('tool buttons', n)
    d.save_screenshot(os.path.join(out, 'edit-tools.png'))
    btn = [b for b in d.find_elements(By.CSS_SELECTOR, '#se-pal button') if b.text.startswith('Measure')][0]; btn.click(); time.sleep(0.7)
    print('dialog', d.execute_script("return !!document.querySelector('dialog.se-dlg[open]') && document.querySelector('dialog.se-dlg h2').textContent"))
    d.save_screenshot(os.path.join(out, 'measure-properties.png'))
    errs = d.execute_script("return 0"); print('done')
finally:
    d.quit(); srv.terminate(); os.remove(page)
