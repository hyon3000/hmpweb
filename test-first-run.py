# Headless Firefox test: first-run drop zone + chips, one-time welcome card, shared editor empty states,
# "?" shortcut sheet and the privacy-safe "Report a problem" dialog.
# Usage: python3.12 test-first-run.py [screenshot_dir]
import sys, os, time, shutil, tempfile, subprocess, struct, json, urllib.parse
from selenium import webdriver
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service
from selenium.webdriver.common.by import By
from selenium.webdriver.common.keys import Keys
ROOT = os.path.dirname(os.path.abspath(__file__)); PORT = int(os.environ.get('PORT') or 0) or (lambda s: (s.bind(('127.0.0.1', 0)), s.getsockname()[1], s.close())[1])(__import__('socket').socket())   # a free port unless PORT is set: parallel runs never share a server
OUT = sys.argv[1] if len(sys.argv) > 1 else None
if OUT: os.makedirs(OUT, exist_ok=True)
def vlq(n):
    b = [n & 127]; n >>= 7
    while n: b.append((n & 127) | 128); n >>= 7
    return bytes(reversed(b))
trk = b''.join(vlq(0) + bytes([0x90, 60 + i, 90]) + vlq(240) + bytes([0x80, 60 + i, 0]) for i in range(20)) + vlq(0) + b'\xff\x2f\x00'
midi = b'MThd' + struct.pack('>IHHH', 6, 0, 1, 480) + b'MTrk' + struct.pack('>I', len(trk)) + trk
tmp = tempfile.mkdtemp(prefix='frun'); mid = os.path.join(tmp, 'secret-name.mid'); open(mid, 'wb').write(midi)
srv = subprocess.Popen(['python3.12', '-m', 'http.server', str(PORT), '--bind', '127.0.0.1', '-d', ROOT], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); time.sleep(1.2)
prof = tempfile.mkdtemp(prefix='frff'); o = Options(); o.add_argument('-headless'); o.binary_location = '/usr/bin/firefox'; o.add_argument('-profile'); o.add_argument(prof)
d = webdriver.Firefox(options=o, service=Service(os.environ.get('GECKO', '/home/a/.cache/selenium/geckodriver/linux64/0.37.1/geckodriver')))
bad = []; n_ok = 0
def check(c, msg):
    global n_ok
    print(('ok   ' if c else 'FAIL ') + msg, flush=True)
    if c: n_ok += 1
    else: bad.append(msg)
def js(s, *a): return d.execute_script(s, *a)
def shot(name):
    if OUT: d.save_screenshot(os.path.join(OUT, name + '.png'))
URL = 'http://127.0.0.1:%d/index_dev.html' % PORT
def load(w, h):
    d.set_window_size(w, h); d.get(URL); time.sleep(3.5)
STUB = "window.__clicks=[];HTMLInputElement.prototype.click=function(){if(this.type==='file')window.__clicks.push(this.accept||'');};window.__opened=[];window.open=function(u){window.__opened.push(u);return null;};"
try:
    for (w, h) in ((1280, 800), (450, 800)):
        print('== window', w, h)
        d.get(URL); js("localStorage.clear()"); load(w, h)
        console_errors = []
        r = js("""const z=document.querySelector('#hmp-first-run .hmp-dropzone'),r=z&&z.getBoundingClientRect();
          return {zone:!!r&&r.width>0&&r.height>0,text:z?z.textContent:'',chips:[...document.querySelectorAll('#hmp-first-run .hmp-chip')].map(c=>c.textContent),
          hint:(document.querySelector('#hmp-first-run .hmp-keyhint')||{}).textContent||'',
          welcome:!!document.getElementById('hmp-welcome')&&!document.getElementById('hmp-welcome').hidden,
          overflow:document.documentElement.scrollWidth>innerWidth+1, bodyOverflow:document.body.scrollWidth>innerWidth+1,
          zoneIn:r?(r.left>=0&&r.right<=innerWidth):false}""")
        check(r['zone'], 'drop zone visible on empty player')
        check('Drop a file here or click to open' in r['text'] and 'scores, code' in r['text'], 'drop zone text')
        check(len(r['chips']) >= 5 and 'Music' in r['chips'], 'example chips: %s' % r['chips'])
        check('Press ? for keyboard shortcuts' in r['hint'], 'keyboard hint line')
        check(r['welcome'], 'welcome card shown on first run')
        check(not r['overflow'] and not r['bodyOverflow'], 'no horizontal overflow')
        check(r['zoneIn'], 'drop zone inside the viewport')
        # The media editor's sound (createMediaEffects, eqBins from the page script) and its picture looks (hmp-editor-fx.js) share one object: neither may replace the other.
        fx = js("""const f=globalThis.HMPEditorFx||{};let eq=-1;try{eq=f.eqBins([{x:1000,db:6}],2048,44100).length}catch(e){}
          return {types:[typeof f.createMediaEffects,typeof f.eqBins,typeof f.process,typeof f.release],eq:eq}""")
        check(fx['types'] == ['function'] * 4 and fx['eq'] > 0, 'media editor sound and picture effects both present: %s' % fx)
        shot('first-run-%d' % w)
        js(STUB)
        js("document.querySelector('#hmp-first-run .hmp-chip').click()")
        js("[...document.querySelectorAll('#hmp-first-run .hmp-chip')].find(c=>c.textContent==='Documents').click()")
        acc = js("return window.__clicks")
        check(len(acc) == 2 and '.mp3' in acc[0] and '.pdf' not in acc[0], 'Music chip picker accept: %s' % acc[0][:40])
        check(len(acc) == 2 and '.pdf' in acc[1] and '.mp3' not in acc[1], 'Documents chip picker accept')
        # welcome: dismiss persists
        js("document.getElementById('hmp-welcome-ok').click()")
        check(js("return document.getElementById('hmp-welcome').hidden") and js("return localStorage.getItem('hmp-welcome-dismissed')") == '1', 'dismiss hides the card and sets the flag')
        load(w, h)
        check(js("const e=document.getElementById('hmp-welcome');return !e||e.hidden"), 'welcome not shown again after reload')
        check(js("return !!document.querySelector('#hmp-first-run .hmp-dropzone')"), 'drop zone still there after dismiss')
        shot('after-dismiss-%d' % w)
        # ? sheet
        js(STUB)
        d.find_element(By.TAG_NAME, 'body').send_keys('?')
        time.sleep(.4)
        check(js("return !!document.getElementById('hmp-help-sheet')?.open"), '? opens the shortcut sheet')
        txt = js("return document.getElementById('hmp-help-sheet').textContent")
        check('Space' in txt and 'Ctrl+O' in txt and 'Volume' in txt, 'sheet lists real shortcuts')
        shot('sheet-%d' % w)
        d.switch_to.active_element.send_keys('?'); time.sleep(.3)
        check(not js("return document.getElementById('hmp-help-sheet').open"), '? again closes the sheet')
        d.find_element(By.TAG_NAME, 'body').send_keys('?'); time.sleep(.3); d.switch_to.active_element.send_keys(Keys.ESCAPE); time.sleep(.3)
        check(not js("return document.getElementById('hmp-help-sheet').open"), 'Esc closes the sheet')
        # ? must not fire while typing
        js("const i=document.createElement('input');i.id='tmp-in';document.body.append(i);i.focus()")
        d.find_element(By.ID, 'tmp-in').send_keys('?'); time.sleep(.3)
        check(not js("return !!document.getElementById('hmp-help-sheet').open"), '? typed in a text box does not open the sheet')
        js("document.getElementById('tmp-in').remove()")
        # open a file named secret-name.mid, then report
        d.find_element(By.ID, 'midi').send_keys(mid); time.sleep(3)
        check(js("const e=document.getElementById('hmp-welcome');return !e||e.hidden"), 'opening a file keeps the welcome card away')
        js("document.querySelector('.titlebar')&&0"); 
        js("[...document.querySelectorAll('details.menu')].find(m=>/Help/.test(m.querySelector('summary').textContent)).open=true")
        js("document.getElementById('hmp-help-report').click()"); time.sleep(.4)
        check(js("return !!document.getElementById('hmp-report')?.open"), 'Report a problem opens the dialog')
        check(js("return document.getElementById('hmp-report-go').disabled"), 'Open report disabled until something is typed')
        ta = d.find_element(By.ID, 'hmp-report-text'); ta.send_keys('The sound cut out after a minute & stopped.'); time.sleep(.3)
        prev = js("return document.getElementById('hmp-report-preview').textContent")
        shot('report-%d' % w)
        check('.mid' in prev and 'under 1 MB' in prev and 'App version: v' in prev and 'Browser: Mozilla' in prev, 'preview shows version, browser, extension and size class')
        check('secret-name' not in prev, 'preview has no file name')
        js("document.getElementById('hmp-report-go').click()"); time.sleep(.3)
        urls = js("return window.__opened")
        check(len(urls) == 1 and urls[0].startswith('https://github.com/hyon3000/hmpweb/issues/new?'), 'new tab opened to the issue form')
        u = urls[0] if urls else ''
        check('secret-name' not in urllib.parse.unquote_plus(u) and 'secret-name' not in u, 'URL contains no file name')
        q = urllib.parse.parse_qs(urllib.parse.urlparse(u).query)
        check(sorted(q.keys()) == ['body', 'title'], 'only title and body params')
        body = q.get('body', [''])[0]
        lines = [l for l in body.split('\n') if l.strip() and l.strip() != '---']
        check(all(l.startswith(('App version:', 'Browser:', 'File:')) or 'The sound cut out' in l for l in lines), 'body has only allowed fields')
        check('File: .mid, under 1 MB' in body, 'file extension and size class in body')
        check('Title: ' + q['title'][0] + '\n\n' + body == prev, 'preview equals what is sent')
        check(not js("return document.getElementById('hmp-report').open"), 'dialog closes after opening the report')
        # editor empty states
        load(w, h)
        for key, sel in (('audio-editor', '#ae-empty .hmp-empty'), ('media-editor', '#ed-empty .hmp-empty'), ('score-editor', '#se-empty .hmp-empty')):
            js("hmpTools.open(arguments[0])", key); time.sleep(2.5)
            r = js("""const e=document.querySelector(arguments[0]);if(!e)return null;const z=e.querySelector('.hmp-dropzone'),b=z.getBoundingClientRect(),eb=e.getBoundingClientRect();
              return {hint:(e.querySelector('.hmp-empty-hint')||{}).textContent||'',zone:b.width>0&&b.height>0,hidden:!!e.closest('[hidden]'),inView:eb.left>=0&&eb.right<=innerWidth}""", sel)
            check(bool(r) and r['zone'] and not r['hidden'], key + ' empty state visible (hint + drop zone)')
            check(bool(r) and len(r['hint']) > 10 and r['inView'], key + ' hint line present, inside the window')
            shot('empty-%s-%d' % (key, w))
            js("hmpTools.close(arguments[0])", key); time.sleep(.6)
            js("document.querySelectorAll('dialog[open]').forEach(x=>{try{x.close()}catch(e){}})")
finally:
    d.quit(); srv.terminate(); shutil.rmtree(tmp, ignore_errors=True); shutil.rmtree(prof, ignore_errors=True)
print('\n%d passed, %d failed' % (n_ok, len(bad)))
for b in bad: print('  FAIL:', b)
sys.exit(1 if bad else 0)
