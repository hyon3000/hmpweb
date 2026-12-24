# Paint layered files in a real browser (headless Firefox, fresh profile): readLayered / writeLayered work in the page, with the canvas
# decoder and the OffscreenCanvas compositor, served from this worktree. Run: python3.12 test-paint-io-browser.py
import functools, http.server, json, os, pathlib, shutil, sys, tempfile, threading
from selenium import webdriver
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service
GECKO = os.environ.get('GECKO', '/home/a/.cache/selenium/geckodriver/linux64/0.37.1/geckodriver')
root = pathlib.Path(__file__).resolve().parent
good = bad = 0
def check(c, m):
    global good, bad
    print(('ok   ' if c else 'FAIL ') + m); good += bool(c); bad += (not c)
class H(http.server.SimpleHTTPRequestHandler):
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map, '.mjs': 'text/javascript', '.js': 'text/javascript'}
    def log_message(self, *a, **k): pass
srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(H, directory=str(root))); threading.Thread(target=srv.serve_forever, daemon=True).start()
prof = tempfile.mkdtemp(prefix='ffp-paint-io-')
o = Options(); o.add_argument('-headless'); o.add_argument('-profile'); o.add_argument(prof)
d = webdriver.Firefox(options=o, service=Service(GECKO))
SCRIPT = "const done = arguments[arguments.length - 1]; window.paintIoRun().then(done, e => done({ error: String(e && e.message) + ' | ' + String(e && e.stack) }));"
try:
    d.set_script_timeout(120)
    d.get('http://127.0.0.1:%d/tests/paint-io-browser.html' % srv.server_address[1])
    r = d.execute_async_script(SCRIPT)
    print(json.dumps(r)[:1500])
    check('error' not in r, 'the page ran without an error ' + str(r.get('error', ''))[:300])
    if 'error' not in r:
        check(r['formats'] == {'read': ['psd', 'psb', 'ora', 'xcf'], 'write': ['psd', 'ora']}, 'formats() in the page')
        n = 21
        for f in ('psd', 'ora'):
            x = r[f]; check(x['layers'] == n and x['names'][0] == 'Background' and x['names'][1].startswith('Sticker') and x['blend'].count('multiply') == 2, f.upper() + ': write then read in the page keeps %d layers, names and modes' % n)
            check(x['groups'] == '["Folder","Nested"]', f.upper() + ': nested folders kept')
        check(r['psd']['magic'] == '8BPS' and r['psd']['mask'] and r['psd']['pixelsSame'] == n, 'PSD in the page: signature, mask, all pixels exact')
        check(r['ora']['pixelsSame'] >= n - 3, 'ORA in the page: layer pixels identical (%d/%d; masked layers differ by design)' % (r['ora']['pixelsSame'], n))
        check(r['compose']['mean'] < 1.5 and r['compose']['max'] <= 12, 'OffscreenCanvas composite matches the pure-JS compositor (mean %.3f, max %d)' % (r['compose']['mean'], r['compose']['max']))
        check(r['low_psd'] == 0, 'PSD keeps colours of nearly transparent pixels exactly')
        check(r['low_ora'] == 0, 'ORA keeps colours of nearly transparent pixels exactly (largest error %s)' % r['low_ora'])
        check(r['gimp_xcf']['layers'] == 16 and r['gimp_psd']['layers'] == 16 and r['gimp_xcf']['folder'] == '["Folder A","Sub B"]', 'GIMP XCF and PSD open in the page with 16 layers and folders')
        check('not a Photoshop picture' in r['bad'] and 'at most 30,000' in r['big'], 'friendly messages in the page: "%s" / "%s"' % (r['bad'][:50], r['big'][:50]))
        check(r['region']['w'] == 64 and r['region']['format'] == 'PSD' and r['region']['nonBlack'] and r['region']['parserLoaded'] and not r['hadParserBefore'], 'raster-region.js (the picture viewer reader) loads the shared PSD parser by itself and shows the picture')
        check(r['worker'] == {'w': 64, 'h': 48}, 'the viewer worker opens the PSD through the shared parser: %s' % r['worker'])
        check(r['viewer'] == {'w': 64, 'h': 48, 'sameAsRegion': True, 'parser': True}, 'hmp-psd-viewer.js loads the shared parser by itself and draws the same pixels as raster-region.js: %s' % r['viewer'])
finally:
    d.quit(); shutil.rmtree(prof, ignore_errors=True)
print('\n%d ok, %d failed' % (good, bad)); sys.exit(1 if bad else 0)
