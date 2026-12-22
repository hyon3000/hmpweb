# Score editor UI test (headless Firefox). Usage: python3.12 test-score-editor-ui.py [outdir] [--shots-only]
import sys, os, re, time, subprocess, tempfile
from selenium import webdriver
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service
from selenium.webdriver.common.by import By
from selenium.webdriver.common.keys import Keys
from selenium.webdriver.common.action_chains import ActionChains
out = sys.argv[1] if len(sys.argv) > 1 and not sys.argv[1].startswith('--') else '/tmp/score-ui-shots'; os.makedirs(out, exist_ok=True)
shots_only = '--shots-only' in sys.argv
ROOT = os.path.dirname(os.path.abspath(__file__)); PORT = 18872
js = open(os.path.join(ROOT, 'hmp-score-edit.js')).read(); css = re.search(r'css\.textContent = `(.*?)`;', js, re.S).group(1)
link = '<link rel=stylesheet href="../../../hmp-editor-ui.css"><script src="../../../hmp-editor-shortcuts.js"></script>'
page = os.path.join(ROOT, 'visual-viewers/score/tests/_ui-harness.html')
open(page, 'w').write('<!doctype html><meta charset=utf-8>' + link + '<style>body{margin:0;background:#222;color:#eee;font:14px system-ui}' + css + '</style><dialog id="dlg-score-editor" class="hmp-editor"></dialog><script type="module">import {mountPanel} from "../score-panel.mjs"; const d=document.getElementById("dlg-score-editor"); window.api=mountPanel(d); d.show(); window.ready=true;</script>')
srv = subprocess.Popen(['taskset', '-c', '0-15', 'nice', '-n', '10', 'python3.12', '-m', 'http.server', str(PORT), '--bind', '127.0.0.1', '-d', ROOT], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
time.sleep(1)
o = Options(); o.add_argument('-headless'); o.binary_location = '/usr/bin/firefox'; o.add_argument('-profile'); o.add_argument(tempfile.mkdtemp(prefix='ffp'))
d = webdriver.Firefox(options=o, service=Service('/home/a/.cache/selenium/geckodriver/linux64/0.37.1/geckodriver'))
ok = 0; bad = 0
def check(name, cond, info=''):
    global ok, bad
    if cond: ok += 1; print('PASS', name)
    else: bad += 1; print('FAIL', name, info)
def keys(*ks):
    a = ActionChains(d)
    for k in ks: a.send_keys(k)
    a.perform(); time.sleep(0.25)
def chord(mod, k):
    ActionChains(d).key_down(mod).send_keys(k).key_up(mod).perform(); time.sleep(0.3)
def first_measure():
    return d.execute_script("const e=api._test.doc(); return (e.voice(0,0,0)||[]).map(x=>(x.k==='n'?x.p:x.k==='c'?x.p.join('+'):x.k)+'/'+x.d)")
try:
    d.set_window_size(1300, 900); d.get('http://127.0.0.1:%d/visual-viewers/score/tests/_ui-harness.html' % PORT)
    for _ in range(80):
        if d.execute_script('return !!window.ready'): break
        time.sleep(0.2)
    d.find_element(By.ID, 'se-new').click(); time.sleep(1.5)
    d.execute_script("document.querySelector('#dlg-score-editor canvas').focus()")
    d.save_screenshot(os.path.join(out, 'wide-empty.png'))
    t0 = time.time(); keys('5', 'c', 'd', 'e', 'f'); print('4 notes by keyboard: %.2fs' % (time.time() - t0))
    fm = first_measure(); print('measure 0:', fm)
    d.save_screenshot(os.path.join(out, 'wide-entered.png'))
    if not shots_only:
        check('4 quarter notes entered', len(fm) >= 4 and [x[0].lower() for x in fm[:4]] == list('cdef') and all(x.endswith('/4') for x in fm[:4]), fm)
        chord(Keys.CONTROL, 'z'); fm2 = first_measure()
        check('undo removes last note', len(fm2) == len(fm) - 1, fm2)
        ActionChains(d).key_down(Keys.CONTROL).key_down(Keys.SHIFT).send_keys('z').key_up(Keys.SHIFT).key_up(Keys.CONTROL).perform(); time.sleep(0.3)
        check('redo restores', len(first_measure()) == len(fm))
        m0 = d.execute_script("return api._test.doc().cur.m"); keys(Keys.TAB); m1 = d.execute_script("return api._test.doc().cur.m")
        check('Tab = next measure', m1 == m0 + 1, (m0, m1)); chord(Keys.SHIFT, Keys.TAB); check('Shift+Tab = previous measure', d.execute_script("return api._test.doc().cur.m") == m0)
        keys('?'); time.sleep(0.4)
        check('? opens shortcut sheet', d.execute_script("const s=document.querySelector('dialog.hmp-shortcuts'); return !!s && s.open && s.textContent.length>200"))
        d.save_screenshot(os.path.join(out, 'wide-sheet.png'))
        keys(Keys.ESCAPE); time.sleep(0.3)
        check('Esc closes sheet', d.execute_script("const s=document.querySelector('dialog.hmp-shortcuts'); return !s || !s.open"))
        check('Esc did not close editor', d.execute_script("return document.getElementById('dlg-score-editor').open"))
        d.execute_script("document.querySelector('#dlg-score-editor canvas').focus()")
        chord(Keys.CONTROL, 'a'); before = first_measure(); chord(Keys.SHIFT, Keys.ARROW_UP); after = first_measure()
        check('Shift+Up raises selection an octave', before != after and len(before) == len(after), (before, after))
        chord(Keys.CONTROL, 'z')
        d.execute_script("const e=api._test.doc(); e.select([]); e.setCursor(0,0,0,0)"); n_before = d.execute_script("return api._test.doc().voice(0,0,0).length")
        chord(Keys.CONTROL, 'c'); chord(Keys.CONTROL, 'v'); time.sleep(0.5)
        n_after = d.execute_script("return api._test.doc().measures.slice(0,3).reduce((a,m)=>a+((m.v&&m.v[0]&&m.v[0][0])||[]).length,0)")
        check('Ctrl+C/V copies the current measure', n_after >= 2 * n_before, (n_before, n_after))
        bare = d.execute_script("return [...document.querySelectorAll('#dlg-score-editor [role=toolbar] button')].filter(b=>!b.title&&!b.textContent.trim()&&!b.getAttribute('aria-label')).length")
        check('toolbar buttons all labelled', bare == 0, bare)
        tips = d.execute_script("return ['se-undo','se-redo','se-play','se-del','se-rest','se-tie'].map(i=>document.getElementById(i).title)")
        check('tooltips show shortcuts', all(re.search(r'\(.+\)', t) for t in tips), tips)
        check('mode chip visible', d.execute_script("const c=document.getElementById('se-mode'); return c.offsetWidth>0 && c.textContent.length>3"))
        check('? button in toolbar', d.execute_script("return !!document.getElementById('se-keys')"))
    d.set_window_size(450, 900); time.sleep(0.8); d.save_screenshot(os.path.join(out, 'narrow.png'))
    small = d.execute_script("""const r=[];for(const b of document.querySelectorAll('#dlg-score-editor .se-bar button, #dlg-score-editor .se-bar select')){const q=b.getBoundingClientRect();if(q.width>0&&(q.height<39.5||q.width<39.5)&&!b.closest('.se-pal'))r.push((b.id||b.textContent.trim().slice(0,12))+':'+Math.round(q.width)+'x'+Math.round(q.height));}return r""")
    print('small controls:', small)
    overlap = d.execute_script("""const out=[];for(const bar of document.querySelectorAll('#dlg-score-editor .se-bar')){const xs=[...bar.querySelectorAll('button,select,label,input:not([hidden])')].filter(e=>e.offsetWidth>0).map(e=>({e,r:e.getBoundingClientRect()}));for(let i=0;i<xs.length;i++)for(let j=i+1;j<xs.length;j++){const a=xs[i],b=xs[j];if(a.e.contains(b.e)||b.e.contains(a.e))continue;const w=Math.min(a.r.right,b.r.right)-Math.max(a.r.left,b.r.left),h=Math.min(a.r.bottom,b.r.bottom)-Math.max(a.r.top,b.r.top);if(w>1&&h>1)out.push((a.e.id||a.e.textContent.trim().slice(0,10))+'/'+(b.e.id||b.e.textContent.trim().slice(0,10)));}}return out""")
    print('overlaps:', overlap)
    if not shots_only:
        check('450px: every control >= 40px', not small, small)
        check('450px: no overlapping controls', not overlap, overlap)
finally:
    d.quit(); srv.terminate(); os.remove(page)
print('RESULT pass=%d fail=%d' % (ok, bad)); sys.exit(1 if bad else 0)
