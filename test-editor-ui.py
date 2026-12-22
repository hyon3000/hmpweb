# Headless Firefox regression test for the editor UI (audio editor, media editor, video timeline):
#   at 450 px wide no visible control is under 40 px tall (listed exceptions only), trim grips are visible (>= 14 px),
#   a focused trim button shows a focus ring, and the settings of a picked audio effect are inside the visible window.
# Usage: python3 test-editor-ui.py [screenshot_dir]   (needs selenium + geckodriver; serves the project on a local port)
import sys, os, time, shutil, tempfile, subprocess, struct, math, zlib
from selenium import webdriver
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service
from selenium.webdriver.common.by import By
ROOT = os.path.dirname(os.path.abspath(__file__)); PORT = 18917
OUT = sys.argv[1] if len(sys.argv) > 1 else None
if OUT: os.makedirs(OUT, exist_ok=True)
tmp = tempfile.mkdtemp(prefix='edui')
n = 8000 * 6; pcm = b''.join(struct.pack('<h', int(9000 * math.sin(i * 0.05) * (0.5 + 0.5 * math.sin(i * 0.0004)))) for i in range(n))
WAV = os.path.join(tmp, 'tone.wav')
open(WAV, 'wb').write(b'RIFF' + struct.pack('<I', 36 + len(pcm)) + b'WAVEfmt ' + struct.pack('<IHHIIHH', 16, 1, 1, 8000, 16000, 2, 16) + b'data' + struct.pack('<I', len(pcm)) + pcm)
def chunk(t, b): return struct.pack('>I', len(b)) + t + b + struct.pack('>I', zlib.crc32(t + b) & 0xffffffff)
PNG = os.path.join(tmp, 'pic.png')
open(PNG, 'wb').write(b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', 32, 32, 8, 2, 0, 0, 0)) + chunk(b'IDAT', zlib.compress(b''.join(b'\x00' + bytes([200, 50, 50] * 32) for _ in range(32)))) + chunk(b'IEND', b''))
srv = subprocess.Popen(['python3', '-m', 'http.server', str(PORT), '--bind', '127.0.0.1', '-d', ROOT], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); time.sleep(1.2)
d = prof = None; bad = []
def check(c, msg):
    print(('ok   ' if c else 'FAIL ') + msg, flush=True)
    if not c: bad.append(msg)
def launch(w, h):
    global d, prof
    prof = tempfile.mkdtemp(prefix='edff'); o = Options(); o.add_argument('-headless'); o.binary_location = '/usr/bin/firefox'; o.add_argument('-profile'); o.add_argument(prof)
    d = webdriver.Firefox(options=o, service=Service(os.environ.get('GECKO', '/home/a/.cache/selenium/geckodriver/linux64/0.37.1/geckodriver')))
    d.set_window_size(w, h)
def shot(name):
    if OUT: d.save_screenshot(os.path.join(OUT, name + '.png'))
def js(src, *a): return d.execute_script(src, *a)
def load(): d.get('http://127.0.0.1:%d/index_dev.html' % PORT); time.sleep(3)
# visible controls under 40 px tall (a control counts when its own box or its wrapping label is >= 40 px; the thin native checkbox/radio/range need the label)
SMALL = """const root=document.querySelector(arguments[0]);const out=[];
for(const el of root.querySelectorAll('button,select,input,textarea,summary,[role=button]')){
  if(el.type==='hidden'||el.type==='file'&&el.hidden||el.classList.contains('hmp-grip'))continue; const cs=getComputedStyle(el); if(cs.display==='none'||cs.visibility==='hidden')continue;
  if(el.closest('[hidden]')||el.closest('details:not([open])')&&el.tagName!=='SUMMARY'&&!el.closest('details:not([open])>summary'))continue;
  let r=el.getBoundingClientRect(); if(!r.width||!r.height)continue;
  if(el.matches('input[type=checkbox],input[type=radio],input[type=range]')){const l=el.closest('label'); if(l){const q=l.getBoundingClientRect(); if(q.height>=39.5)continue;}}
  if(r.height<39.5)out.push((el.id?'#'+el.id:el.tagName.toLowerCase()+'.'+(el.className||el.type||''))+' '+Math.round(r.width)+'x'+Math.round(r.height)+' '+(el.textContent||el.getAttribute('aria-label')||el.title||'').trim().slice(0,24));
}return out;"""
def audio(w, h):
    print('== audio editor', w, h); launch(w, h)
    try:
        load(); js("hmpTools.open('audio-editor')"); time.sleep(1.5)
        d.find_element(By.ID, 'ae-file').send_keys(WAV); time.sleep(2.5)
        shot('a-audio-loaded-%d' % w)
        if w <= 600:
            sm = js(SMALL, '#dlg-audio-editor'); print('  small controls:', sm)
            check(not sm, 'audio editor at %d px: no visible control under 40 px (%d found)' % (w, len(sm)))
        for fx in ('chorus', 'eq', 'pitchShift'):
            ok = js("const s=document.getElementById('ae-fx');if(![...s.options].some(o=>o.value===arguments[0]))return null;s.value=arguments[0];s.dispatchEvent(new Event('change'));return true", fx)
            if not ok: print('  (no effect %s)' % fx); continue
            time.sleep(.8)
            r = js("""const m=document.querySelector('#dlg-audio-editor .ae-main').getBoundingClientRect(),p=document.getElementById('ae-params').getBoundingClientRect();
              const q=document.getElementById('ae-params').firstElementChild; const f=q?q.getBoundingClientRect():p;
              return {mt:m.top,mb:m.bottom,pt:p.top,pb:p.bottom,ft:f.top,fb:f.bottom,vh:innerHeight,kids:document.getElementById('ae-params').children.length}""")
            check(r['kids'] > 0 and r['ft'] >= max(r['mt'], 0) - 1 and r['ft'] < min(r['mb'], r['vh']) - 20, 'audio %d: settings of %s are in view after picking it (%s)' % (w, fx, r))
            shot('a-audio-%s-%d' % (fx, w))
            if w <= 600:
                sm = js(SMALL, '#dlg-audio-editor'); print('  small controls with', fx, ':', sm)
                check(not sm, 'audio %d with %s: no visible control under 40 px (%d)' % (w, fx, len(sm)))
    finally: d.quit(); shutil.rmtree(prof, ignore_errors=True)
def media(w, h):
    print('== media editor', w, h); launch(w, h)
    try:
        load(); js("hmpTools.open('media-editor')"); time.sleep(1.5)
        shot('m-empty-%d' % w)
        d.find_element(By.ID, 'ed-files').send_keys(WAV + '\n' + PNG); time.sleep(3)
        shot('m-loaded-%d' % w)
        info = js("""const t=document.querySelector('.ed-trim');if(!t)return null;const r=t.getBoundingClientRect(),cs=getComputedStyle(t),b=getComputedStyle(t,'::before');
          return {w:r.width,h:r.height,bg:cs.backgroundColor,hit:[b.width,b.height],clips:document.querySelectorAll('.ed-clip-bar').length}""")
        print('  trim grip:', info)
        check(info and info['w'] >= 13.5, 'media %d: trim grips are visible (width %s px)' % (w, info and info['w']))
        if w <= 600: check(info and (float(info['hit'][0][:-2] or 0) >= 39.5 if info['hit'][0].endswith('px') else False), 'media %d: trim grip hit area is 40 px (::before %s)' % (w, info and info['hit']))
        js("document.querySelector('.ed-trim').scrollIntoView({block:'center'})"); d.execute_script("document.querySelector('.ed-trim').focus()")
        ring = js("const t=document.querySelector('.ed-trim');t.focus();const cs=getComputedStyle(t);return [cs.outlineStyle,cs.outlineWidth,document.activeElement===t]")
        check(ring[2] and ring[0] != 'none' and float(ring[1][:-2]) >= 2, 'media %d: focus ring on a focused trim button (%s)' % (w, ring))
        shot('m-focus-%d' % w)
        js("document.getElementById('ed-timeline').scrollIntoView({block:'center'})"); time.sleep(.4); shot('m-timeline-%d' % w)
        over = js("return [...document.querySelectorAll('#dlg-media-editor .ed-track-head')].filter(h=>h.scrollHeight>h.clientHeight+1).length")
        check(over == 0, 'media %d: no track header overflows its lane (%s overflowing)' % (w, over))
        if w > 600:
            check(js("return document.querySelectorAll('#dlg-media-editor .ed-lane-remove').length") == 0, 'media %d: no on-clip x button' % w)
        if w > 600:
            K = webdriver.Keys
            count = lambda: js("return document.querySelectorAll('#dlg-media-editor .ed-clip-bar').length")
            ptime = lambda: float(js("return document.getElementById('ed-time-text').textContent").split('s')[0])
            def press(*keys):
                d.find_element(By.CSS_SELECTOR, '#dlg-media-editor .ed-clip-bar[data-kind=audio] .ed-clip-move').send_keys(*keys); time.sleep(.5)
            d.find_element(By.CSS_SELECTOR, '#dlg-media-editor .ed-clip-bar[data-kind=audio] .ed-clip-move').click(); time.sleep(.3)
            press(K.END); t_end = ptime(); press(K.HOME); t0 = ptime()
            check(t_end > 5 and t0 < 0.01, 'keys %d: End and Home move the playhead (%.2f -> %.2f)' % (w, t_end, t0))
            press(K.ALT, K.ARROW_RIGHT); t1 = ptime()
            check(0.02 < t1 < 0.05, 'keys %d: Alt+Right moves the playhead one frame (%.3f)' % (w, t1))
            n0 = count(); press('s'); n1 = count()
            check(n1 == n0 + 1, 'keys %d: S splits the clip at the playhead (%d -> %d clips)' % (w, n0, n1))
            press(K.CONTROL, 'z'); n2 = count()
            check(n2 == n0, 'keys %d: Ctrl+Z undoes the split (%d -> %d clips)' % (w, n1, n2))
            s0 = js("return document.getElementById('ed-snap').checked"); press('n'); s1 = js("return document.getElementById('ed-snap').checked")
            check(s0 != s1, 'keys %d: N toggles snapping (%s -> %s)' % (w, s0, s1))
            press('?'); op = js("return !!document.querySelector('.hmp-shortcuts[open]')")
            check(op, 'keys %d: ? opens the shortcut sheet' % w); shot('m-shortcuts-%d' % w)
            d.switch_to.active_element.send_keys(K.ESCAPE); time.sleep(.4)
            check(not js("return !!document.querySelector('.hmp-shortcuts[open]')") and js("return document.getElementById('dlg-media-editor').open"), 'keys %d: Esc closes only the sheet' % w)
            press(' '); time.sleep(.5); pl = js("return document.getElementById('ed-play').textContent")
            press(' '); pl2 = js("return document.getElementById('ed-play').textContent")
            check(pl != pl2, 'keys %d: Space toggles play/pause (%s -> %s)' % (w, pl, pl2))
        # Delete key removes the selected clip (the on-clip x is gone); Undo brings it back
        before = js("return document.querySelectorAll('#dlg-media-editor .ed-clip-bar').length")
        d.find_element(By.CSS_SELECTOR, '#dlg-media-editor .ed-clip-bar[data-kind=image] .ed-clip-move').click(); time.sleep(.3)
        d.find_element(By.CSS_SELECTOR, '#dlg-media-editor .ed-clip-bar[data-kind=image] .ed-clip-move').send_keys(webdriver.Keys.DELETE); time.sleep(.6)
        after = js("return document.querySelectorAll('#dlg-media-editor .ed-clip-bar').length")
        check(after == before - 1, 'media %d: Delete key removes the selected clip (%d -> %d)' % (w, before, after))
        if w <= 600:
            g = js("""return [...document.querySelectorAll('#dlg-media-editor .hmp-grip')].filter(e=>e.offsetParent).map(e=>{const b=getComputedStyle(e,'::before');return [e.className.split(' ')[0],parseFloat(b.width),parseFloat(b.height)]}).filter(x=>!(x[1]>=39.5&&x[2]>=39.5))""")
            check(not g, 'media %d: every drag grip has a 40 px hit area (short ones: %s)' % (w, g))
        if w <= 600:
            sm = js(SMALL, '#dlg-media-editor'); print('  small controls:', sm)
            check(not sm, 'media editor at %d px: no visible control under 40 px (%d found)' % (w, len(sm)))
    finally: d.quit(); shutil.rmtree(prof, ignore_errors=True)
try:
    for w, h in ((1280, 900), (450, 800)):
        audio(w, h); media(w, h)
finally:
    srv.kill(); shutil.rmtree(tmp, ignore_errors=True)
print('FAILED: %d' % len(bad) if bad else 'ALL OK'); sys.exit(1 if bad else 0)
