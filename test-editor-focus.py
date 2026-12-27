# Headless Firefox test: one play button at a time while an editor with its own transport is open.
# Usage: python3 test-editor-focus.py [screenshot_dir]   (needs selenium + geckodriver; serves the project on a local port)
import sys, os, time, shutil, tempfile, subprocess, struct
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
trk = b''.join(vlq(0) + bytes([0x90, 60 + i, 90]) + vlq(240) + bytes([0x80, 60 + i, 0]) for i in range(40))
trk += vlq(0) + b'\xff\x2f\x00'
midi = b'MThd' + struct.pack('>IHHH', 6, 0, 1, 480) + b'MTrk' + struct.pack('>I', len(trk)) + trk
tmp = tempfile.mkdtemp(prefix='edfile'); mid = os.path.join(tmp, 'small.mid'); open(mid, 'wb').write(midi)
srv = subprocess.Popen(['python3', '-m', 'http.server', str(PORT), '--bind', '127.0.0.1', '-d', ROOT], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); time.sleep(1.2)
prof = tempfile.mkdtemp(prefix='edff'); o = Options(); o.add_argument('-headless'); o.binary_location = '/usr/bin/firefox'; o.add_argument('-profile'); o.add_argument(prof)
d = webdriver.Firefox(options=o, service=Service(os.environ.get('GECKO', '/home/a/.cache/selenium/geckodriver/linux64/0.37.1/geckodriver')))
bad = []
def check(c, msg):
    print(('ok   ' if c else 'FAIL ') + msg, flush=True)
    if not c: bad.append(msg)
JS_STATE = """const p=document.getElementById('play'),r=p.getBoundingClientRect(),f=document.querySelector('body>footer')||p.closest('footer');
 return {flag:document.documentElement.dataset.hmpEditor||'',playShown:!!(r.width&&r.height&&getComputedStyle(p).display!=='none'),
 playing:!!hmpMidiBridge.position().playing,bar:(()=>{const b=document.getElementById('hmp-editor-bar');if(!b)return null;const q=b.querySelector('button').getBoundingClientRect();return {vis:getComputedStyle(b).display!=='none'&&q.width>0,inView:q.top>=0&&q.bottom<=innerHeight&&q.left>=0&&q.right<=innerWidth}})()}"""
def st(): return d.execute_script(JS_STATE)
def wait_closed(key, t=5):
    t0 = time.time()
    while time.time() - t0 < t:
        if not d.execute_script("return !!document.getElementById('dlg-%s')?.open" % key): return True
        time.sleep(0.2)
    return False
try:
    for (w, h) in ((1280, 800), (360, 640)):
        d.set_window_size(w, h); d.get('http://127.0.0.1:%d/index_dev.html' % PORT); time.sleep(3)
        print('== window', w, h)
        s = st(); check(s['flag'] == '' and s['playShown'] and s['bar'] is None, 'no editor: main Play shown, no editor bar, no flag (%s)' % s)
        d.find_element(By.ID, 'midi').send_keys(mid); time.sleep(2)
        d.execute_script("document.getElementById('play').click()"); time.sleep(1.5)
        playing = st()['playing']; print('main playing before editors:', playing)
        for key, name in (('score-editor', 'score'), ('audio-editor', 'audio'), ('media-editor', 'media')):
            for rnd in range(3):
                if rnd == 0 and not playing:
                    d.execute_script("document.getElementById('play').click()"); time.sleep(1)
                if rnd == 0: d.execute_script("window.__p=0;const b=hmpMidiBridge;b.__op=b.__op||b.position;b.__pp=b.__pp||b.pause;const pp=b.__pp;b.position=()=>({playing:window.__p===0});b.pause=()=>{window.__p++;try{pp()}catch(e){}}")  # fake 'main player is playing' (headless has no audio)
                d.execute_script("hmpTools.open(arguments[0])", key); time.sleep(1.5 if rnd == 0 else 0.8)
                if rnd == 0:
                    check(d.execute_script("return window.__p")==1 and 'paused' in d.execute_script("return document.getElementById('hmp-editor-bar').lastChild.textContent"), key + ': open pauses the playing main player and says so')
                    d.execute_script("const b=hmpMidiBridge;b.position=()=>({playing:false})")
                s = st(); tag = '%s round %d' % (key, rnd)
                check(s['flag'] == name, tag + ': flag = ' + name + ' (%s)' % s['flag'])
                check(not s['playShown'], tag + ': main Play hidden')
                check(not s['playing'], tag + ': main player paused on open')
                check(bool(s['bar'] and s['bar']['vis'] and s['bar']['inView']), tag + ': Back to player visible in viewport (%s)' % s['bar'])
                if rnd == 0:
                    ae = d.switch_to.active_element
                    d.execute_script("document.body.focus()"); d.find_element(By.TAG_NAME, 'body').send_keys(Keys.SPACE); time.sleep(0.5)
                    check(not st()['playing'], tag + ': Space does not start the main player')
                    if OUT: d.save_screenshot('%s/%s-%d.png' % (OUT, key, w))
                if rnd == 1:
                    d.execute_script("document.getElementById('dlg-%s').close()" % key)   # closed by script
                elif rnd == 2:
                    d.execute_script("document.getElementById('hmp-editor-bar').querySelector('button').click()")  # exit button
                else:
                    d.find_element(By.TAG_NAME, 'body').send_keys(Keys.ESCAPE) if False else d.execute_script("hmpTools.close(arguments[0])", key)
                check(wait_closed(key), tag + ': editor closed')
                time.sleep(0.6); s = st()
                check(s['flag'] == '' and s['playShown'] and (not s['bar'] or not s['bar']['vis']), tag + ': main bar restored (%s)' % s['flag'])
                check(not s['playing'], tag + ': closing does not auto-resume')
        # removal safety net
        d.execute_script("hmpTools.open('audio-editor')"); time.sleep(1)
        check(st()['flag'] == 'audio', 'audio open before removal')
        d.execute_script("document.getElementById('dlg-audio-editor').remove()"); time.sleep(1.6)
        s = st(); check(s['flag'] == '' and s['playShown'], 'dialog removed -> flag cleared, bar back')
        # real Escape key on the score editor
        d.get('http://127.0.0.1:%d/index_dev.html' % PORT); time.sleep(3)
        # wait for the page and the (large) score editor instead of fixed sleeps: a busy machine needs longer than 2 s
        for _ in range(60):
            if d.execute_script("return !!globalThis.hmpTools"): break
            time.sleep(0.5)
        d.execute_script("hmpTools.open('score-editor')")
        found = []
        for _ in range(80):
            found = d.find_elements(By.CSS_SELECTOR, '#dlg-score-editor button')
            if found: break
            time.sleep(0.5)
        check(bool(found), 'score editor opened')
        time.sleep(1)
        if found: found[0].send_keys(Keys.ESCAPE); time.sleep(1.5)
        s = st(); check(s['flag'] == '' and s['playShown'], 'Esc in score editor closes it and restores the bar (%s)' % s['flag'])
        # modal tools keep the main bar
        d.execute_script("hmpTools.open('rec-audio')"); time.sleep(1)
        s = st(); check(s['flag'] == '' , 'recording dialog (modal, no main-bar change)')
        d.execute_script("document.getElementById('dlg-recording').close()"); time.sleep(0.5)
finally:
    d.quit(); srv.terminate(); shutil.rmtree(prof, ignore_errors=True); shutil.rmtree(tmp, ignore_errors=True)
print('FAILED: %d' % len(bad) if bad else 'ALL PASSED'); sys.exit(1 if bad else 0)
