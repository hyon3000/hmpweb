# Headless Firefox check of the Paint filter library: three filters run through the real worker and must give the same pixels as node.
import os, sys, json, time, shutil, tempfile, subprocess, socket
from selenium import webdriver
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service
ROOT = os.path.dirname(os.path.abspath(__file__))
PORT = int(os.environ.get('PORT') or 0) or (lambda s: (s.bind(('127.0.0.1', 0)), s.getsockname()[1], s.close())[1])(socket.socket())
NODE = os.environ.get('NODE', 'node')
bad = []
def check(c, msg):
    print(('ok   ' if c else 'FAIL ') + msg, flush=True)
    if not c: bad.append(msg)
expect = json.loads(subprocess.check_output([NODE, '--input-type=module', '-e', """
import * as fx from './visual-viewers/paint/fx/index.mjs'; import { synth, checksum, CASES } from './visual-viewers/paint/fx/checksum.mjs';
const o = {}; for (const [id, p] of CASES) o[id] = checksum((await (await fx.get(id)).apply(synth(), p)).data); console.log(JSON.stringify(o));"""], cwd=ROOT, text=True))
srv = subprocess.Popen([sys.executable, '-m', 'http.server', str(PORT), '--bind', '127.0.0.1', '-d', ROOT], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); time.sleep(1.0)
prof = tempfile.mkdtemp(prefix='pfxff'); d = None
try:
    o = Options(); o.add_argument('-headless'); o.binary_location = '/usr/bin/firefox'; o.add_argument('-profile'); o.add_argument(prof)
    d = webdriver.Firefox(options=o, service=Service(os.environ.get('GECKO', '/home/a/.cache/selenium/geckodriver/linux64/0.37.1/geckodriver')))
    d.get('http://127.0.0.1:%d/visual-viewers/paint/fx/browser-check.html' % PORT)
    r = None
    for _ in range(60):
        time.sleep(.5); r = d.execute_script('return window.RESULT || null')
        if r: break
    check(bool(r) and r.get('ok'), 'library loads and runs in the browser ' + (r.get('error', '') if r else 'timeout'))
    if r and r.get('ok'):
        check(r['workers'] >= 1, 'a real worker was started (%d)' % r['workers'])
        check(r['listed'] >= 55, 'list() offers %d filters' % r['listed'])
        for k, v in expect.items():
            check(r['out'][k]['worker'] == v, k + ' through the worker matches node')
            check(r['out'][k]['main'] == v, k + ' on the browser main thread matches node')
finally:
    if d: d.quit()
    srv.terminate(); shutil.rmtree(prof, ignore_errors=True)
print('FAILED' if bad else 'all ok'); sys.exit(1 if bad else 0)
