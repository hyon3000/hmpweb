# Headless Firefox check of the Paint layer library (visual-viewers/paint/layers): the page imports the modules itself, then
# frames <-> layers (GIF, APNG, animated WebP), layer export, a 2 MP subject cut-out and a sheet picture are checked.
# Optional: SHEET_OUT=/path/sheet.png keeps the sheet picture.
import os, sys, json, time, shutil, tempfile, socket, base64, subprocess
from selenium import webdriver
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service
ROOT = os.path.dirname(os.path.abspath(__file__))
PORT = int(os.environ.get('PORT') or 0) or (lambda s: (s.bind(('127.0.0.1', 0)), s.getsockname()[1], s.close())[1])(socket.socket())
bad = []
def check(c, msg):
    print(('ok   ' if c else 'FAIL ') + msg, flush=True)
    if not c: bad.append(msg)
srv = subprocess.Popen([sys.executable, '-m', 'http.server', str(PORT), '--bind', '127.0.0.1', '-d', ROOT], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); time.sleep(1.0)
prof = tempfile.mkdtemp(prefix='playff'); d = None
try:
    o = Options(); o.add_argument('-headless'); o.binary_location = '/usr/bin/firefox'; o.add_argument('-profile'); o.add_argument(prof)
    d = webdriver.Firefox(options=o, service=Service(os.environ.get('GECKO', '/home/a/.cache/selenium/geckodriver/linux64/0.37.1/geckodriver')))
    d.set_script_timeout(120)
    d.get('http://127.0.0.1:%d/visual-viewers/paint/layers/browser-check.html' % PORT)
    r = None
    for _ in range(240):
        time.sleep(.5); r = d.execute_script('return window.RESULT || null')
        if r: break
    check(bool(r) and r.get('ok'), 'library loads and runs in a real page ' + (r.get('error', '') if r else 'timeout'))
    if r and r.get('ok'):
        s = r['subject2mp']; print('2 MP extractSubject (no box): %d ms, IoU %.3f, bounds %s' % (s['ms'], s['iou'], s['bounds']))
        check(s['isU8'] and s['iou'] >= 0.9, 'extractSubject on a 2 MP picture: mask is a Uint8Array, IoU %.3f' % s['iou'])
        check(s['ms'] < 20000, 'extractSubject on 2 MP took %d ms' % s['ms'])
        check(r['subject2mpRect']['iou'] >= 0.9, 'extractSubject on 2 MP with a box: IoU %.3f in %d ms' % (r['subject2mpRect']['iou'], r['subject2mpRect']['ms']))
        g = r['gif']; check(g['n'] == 3 and g['delays'] == [100, 250, 400] and max(g['diff']) < 3, 'GIF: 3 frames, delays %s, by %s' % (g['delays'], g['decoder']))
        a = r['apng']; check(a['n'] == 3 and a['delays'] == [100, 250, 400] and a['exact'], 'APNG: 3 frames, delays %s, exact pixels, by %s' % (a['delays'], a['decoder']))
        w = r['webp']; check('error' not in w and w['n'] == 3 and w['delays'] == [100, 250, 400] and max(w['diff']) < 3, 'animated WebP: %s' % json.dumps(w)[:300])
        z = r['zip']; check(z['names'] == ['01_one.png', '02_two.png', '03_three.png'] and all(x == [48, 36] for x in z['decoded']), 'exportLayers zip: %s, every PNG decodes in the browser' % z['names'])
        m = r['misc']; check(m['colors'] == 4 and m['tones'] == 4 and m['tiles'] == 4 and m['lab'], 'separate / decompose work in the page %s' % m)
        f = r['focus']; check(f['left'][2] > f['left'][0] * 1.2 and f['right'][2] > f['right'][1] * 1.2, 'focusStack sharper than both inputs in both halves %s' % f)
        if os.environ.get('SHEET_OUT'):
            open(os.environ['SHEET_OUT'], 'wb').write(base64.b64decode(r['sheet'].split(',', 1)[1]))
    elif r: print(r.get('error'))
finally:
    if d: d.quit()
    srv.terminate(); shutil.rmtree(prof, ignore_errors=True)
print('FAILED' if bad else 'all ok'); sys.exit(1 if bad else 0)
