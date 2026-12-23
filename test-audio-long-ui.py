# Headless Firefox test for the long-file audio editor UI + keyboard shortcuts.
# Usage: python3 test-audio-long-ui.py [screenshot_dir]
import sys, os, time, shutil, tempfile, subprocess, struct, math
from selenium import webdriver
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service
from selenium.webdriver.common.by import By
from selenium.webdriver.common.keys import Keys
from selenium.webdriver.common.action_chains import ActionChains
ROOT = os.path.dirname(os.path.abspath(__file__)); PORT = int(os.environ.get('PORT') or 0) or (lambda s: (s.bind(('127.0.0.1', 0)), s.getsockname()[1], s.close())[1])(__import__('socket').socket())   # a free port unless PORT is set: parallel runs never share a server
OUT = sys.argv[1] if len(sys.argv) > 1 else None
if OUT: os.makedirs(OUT, exist_ok=True)
tmp = tempfile.mkdtemp(prefix='alui')
def hdr(n): return b'RIFF' + struct.pack('<I', 36 + n) + b'WAVEfmt ' + struct.pack('<IHHIIHH', 16, 1, 1, 8000, 16000, 2, 16) + b'data' + struct.pack('<I', n)
n = 8000 * 6; pcm = b''.join(struct.pack('<h', int(9000 * math.sin(i * 0.05) * (0.5 + 0.5 * math.sin(i * 0.0004)))) for i in range(n))
WAV = os.path.join(tmp, 'tone.wav'); open(WAV, 'wb').write(hdr(len(pcm)) + pcm)
BIG = os.path.join(tmp, 'sparse-big.wav'); SZ = 160 * 1000 * 1000  # above the 150 MB WAV threshold; sparse zeros
with open(BIG, 'wb') as f: f.write(hdr(SZ - 44)); f.truncate(SZ)
srv = subprocess.Popen(['python3', '-m', 'http.server', str(PORT), '--bind', '127.0.0.1', '-d', ROOT], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); time.sleep(1.2)
d = prof = None; bad = []
def check(c, msg):
    print(('ok   ' if c else 'FAIL ') + msg, flush=True)
    if not c: bad.append(msg)
def js(src, *a): return d.execute_script(src, *a)
def shot(name):
    if OUT: d.save_screenshot(os.path.join(OUT, name + '.png'))
def launch(w, h):
    global d, prof
    prof = tempfile.mkdtemp(prefix='alff'); o = Options(); o.add_argument('-headless'); o.binary_location = '/usr/bin/firefox'; o.add_argument('-profile'); o.add_argument(prof)
    d = webdriver.Firefox(options=o, service=Service(os.environ.get('GECKO', '/home/a/.cache/selenium/geckodriver/linux64/0.37.1/geckodriver')))
    d.set_window_size(w, h)
def boot():
    d.get('http://127.0.0.1:%d/index_dev.html' % PORT)
    for _ in range(40):
        time.sleep(.5)
        try:
            if js('return !!globalThis.hmpTools'): break
        except Exception: pass
def open_long(path=WAV):
    js("hmpTools.open('audio-long')"); time.sleep(1.2)
    d.find_element(By.ID, 'al-file').send_keys(path)
    for _ in range(40):
        time.sleep(.5)
        if js('return hmpAudioLong.state.frames')>0: break
    time.sleep(.8)
ST = lambda k: js("return JSON.stringify(hmpAudioLong.state.%s)" % k)
SMALL = """const root=document.querySelector('#dlg-audio-long');const out=[];
for(const el of root.querySelectorAll('button,select,input,textarea,summary')){
  if(el.type==='hidden'||el.type==='file')continue; const cs=getComputedStyle(el); if(cs.display==='none'||cs.visibility==='hidden')continue;
  if(el.closest('[hidden]')||el.closest('details:not([open])')&&el.tagName!=='SUMMARY'&&!el.closest('details:not([open])>summary'))continue;
  const r=el.getBoundingClientRect(); if(!r.width||!r.height)continue;
  if(el.matches('input[type=checkbox],input[type=radio],input[type=range]')){const l=el.closest('label'); if(l&&l.getBoundingClientRect().height>=39.5)continue;}
  if(r.height<39.5)out.push((el.id||el.tagName)+' '+Math.round(r.height));
}return out;"""
ICONS = """const root=document.querySelector('#dlg-audio-long');const out={n:0,bad:[],noTitle:[],shown:0};
for(const id of arguments[0]){const b=root.querySelector('#'+id); if(!b){out.bad.push(id+' missing');continue}
  const s=b.querySelector('svg.hmp-ico'); if(!s){out.bad.push(id+' no svg');continue}
  const r=s.getBoundingClientRect(); if(Math.round(r.width)!==18||s.getAttribute('aria-hidden')!=='true'||getComputedStyle(s).stroke!==getComputedStyle(b).color)out.bad.push(id);
  out.n++; const t=b.querySelector('.hmp-ico-text'); if(t&&t.getBoundingClientRect().width>1)out.shown++; if(!b.title||!b.getAttribute('aria-label'))out.noTitle.push(id);}
return out;"""
AL_IDS = ['al-undo','al-redo','al-play','al-stop','al-cut','al-copy','al-paste','al-del','al-zin','al-zout','al-zfit','al-save']
DOCK = """const side=document.querySelector('#dlg-audio-long .ol-side'),pop=document.getElementById('al-fxpop'),cv=document.getElementById('al-canvas').getBoundingClientRect(),pr=pop.getBoundingClientRect(),pn=side&&side.querySelector('.ol-panel');
return {side:!!side,inSide:!!(side&&side.contains(pop)),panel:!!pn,pl:pr.left,pt:pr.top,cr:cv.right,cb:cv.bottom,panelBelow:!!(pn&&pn.getBoundingClientRect().top>=pr.top)}"""
def pick(fx):
    js("document.querySelector('#al-fxrow button[data-fx=\"'+arguments[0]+'\"]').click()", fx); time.sleep(.8)
def key(k, ctrl=False, shift=False, alt=False):
    a = ActionChains(d)
    if ctrl: a.key_down(Keys.CONTROL)
    if shift: a.key_down(Keys.SHIFT)
    if alt: a.key_down(Keys.ALT)
    a.send_keys(k)
    if alt: a.key_up(Keys.ALT)
    if shift: a.key_up(Keys.SHIFT)
    if ctrl: a.key_up(Keys.CONTROL)
    a.perform(); time.sleep(.5)
try:
    launch(450, 800); boot(); open_long(); shot('long-after-loaded-450')
    check(js("return document.getElementById('dlg-audio-long').classList.contains('hmp-editor')"), 'dialog has class hmp-editor')
    sm = js(SMALL); check(not sm, '450 px: no visible control under 40 px (%s)' % sm[:8])
    pick('chorus'); shot('long-after-chorus-450')
    sm = js(SMALL); check(not sm, '450 px with effect settings open: no control under 40 px (%s)' % sm[:8])
    di = js(DOCK); check(di['inSide'] and di['panel'] and di['pt'] >= di['cb'] - 1, '450 px: effect settings are in the side column, stacked below the waveform (%s)' % di)
    ic = js(ICONS, AL_IDS); check(not ic['bad'] and ic['n'] == len(AL_IDS) and ic['shown'] == len(AL_IDS) and not ic['noTitle'], '450 px: icons (18 px, aria-hidden, currentColor) with text kept on %d buttons (%s)' % (len(AL_IDS), ic))
    check(js("return document.querySelectorAll('#dlg-audio-long .hmp-toolbar .hmp-group').length>=5"), 'toolbar uses hmp-toolbar / hmp-group')
    d.quit(); shutil.rmtree(prof, ignore_errors=True)
    launch(1280, 900); boot(); open_long(); shot('long-after-loaded-1280')
    for fx in ('chorus', 'eq', 'amplify'):
        pick(fx)
        r = js("const q=document.getElementById('al-params').firstElementChild.getBoundingClientRect(),p=document.getElementById('al-fxpop');return [!p.hidden&&q.height>0&&q.top>=0&&q.top<innerHeight-60,q.top,q.bottom,innerHeight]")
        check(r[0], 'effect settings in view after picking %s (%s)' % (fx, r[1:]))
        shot('long-after-%s-1280' % fx)
        di = js(DOCK); check(di['inSide'] and di['pl'] >= di['cr'] - 2 and di['panelBelow'], '1280 px: %s settings sit beside the waveform, Applied effects under them (%s)' % (fx, di))
    ic = js(ICONS, AL_IDS); check(not ic['bad'] and ic['n'] == len(AL_IDS), '1280 px: icons on %d toolbar buttons (%s)' % (len(AL_IDS), ic))
    js("document.getElementById('al-fxpop-close').click()")
    # graph colours are dark
    bg = js("return getComputedStyle(document.getElementById('al-canvas')).backgroundColor"); check(bg.replace(' ', '') in ('rgb(18,21,26)',), 'waveform box is dark (%s)' % bg)
    # keys on the waveform
    cv = d.find_element(By.ID, 'al-canvas'); js("arguments[0].focus()", cv)
    fr = js("return hmpAudioLong.state.frames")
    key('a', ctrl=True); sel = js("return hmpAudioLong.state.sel"); check(sel == [0, fr], 'Ctrl+A selects all %s' % sel)
    key(Keys.ARROW_RIGHT); key(Keys.HOME); check(js("return hmpAudioLong.state.cursor") == 0 and js("return hmpAudioLong.state.sel")==[0,0], 'Home goes to the start')
    key(Keys.END); check(js("return hmpAudioLong.state.cursor") == fr, 'End goes to the end')
    key(Keys.HOME)
    # select a middle part
    js("hmpAudioLong.state.sel=[8000,16000]; hmpAudioLong.refresh()"); js("arguments[0].focus()", cv)
    key(Keys.DELETE); time.sleep(.8); f1 = js("return hmpAudioLong.state.frames"); check(f1 == fr - 8000, 'Delete removes the selection (%d -> %d)' % (fr, f1))
    key('z', ctrl=True); time.sleep(.8); check(js("return hmpAudioLong.state.frames") == fr, 'Ctrl+Z undoes')
    key('z', ctrl=True, shift=True); time.sleep(.8); check(js("return hmpAudioLong.state.frames") == f1, 'Ctrl+Shift+Z redoes')
    key('z', ctrl=True); time.sleep(.8)
    key('y', ctrl=True); time.sleep(.8); check(js("return hmpAudioLong.state.frames") == f1, 'Ctrl+Y redoes')
    key('z', ctrl=True); time.sleep(.8)
    js("hmpAudioLong.state.sel=[8000,16000]; hmpAudioLong.refresh()"); js("arguments[0].focus()", cv)
    key('d', ctrl=True); time.sleep(.8); check(js("return hmpAudioLong.state.frames") == fr + 8000, 'Ctrl+D duplicates the selection')
    key('z', ctrl=True); time.sleep(.8)
    js("hmpAudioLong.state.sel=[8000,16000]; hmpAudioLong.refresh()"); js("arguments[0].focus()", cv)
    key('c', ctrl=True); time.sleep(.5); js("hmpAudioLong.state.sel=[0,0];hmpAudioLong.state.cursor=0"); key('v', ctrl=True); time.sleep(.8)
    check(js("return hmpAudioLong.state.frames") == fr + 8000, 'Ctrl+C then Ctrl+V pastes')
    key('z', ctrl=True); time.sleep(.8)
    js("hmpAudioLong.state.sel=[8000,16000]; hmpAudioLong.refresh()"); js("arguments[0].focus()", cv)
    key('x', ctrl=True); time.sleep(.8); check(js("return hmpAudioLong.state.frames") == fr - 8000, 'Ctrl+X cuts')
    key('z', ctrl=True); time.sleep(.8)
    js("hmpAudioLong.state.sel=[8000,16000]; hmpAudioLong.refresh()"); js("arguments[0].focus()", cv)
    key(Keys.ARROW_RIGHT, alt=True); s = js("return hmpAudioLong.state.sel"); check(s == [8080, 16080], 'Alt+Right nudges by 10 ms %s' % s)
    key(Keys.ARROW_LEFT, alt=True); check(js("return hmpAudioLong.state.sel") == [8000, 16000], 'Alt+Left nudges back')
    js("hmpAudioLong.state.sel=[0,0];hmpAudioLong.state.cursor=4000;hmpAudioLong.refresh()"); js("arguments[0].focus()", cv)
    key('m'); time.sleep(.6); check(js("return hmpAudioLong.state.markers.length") == 1, 'M adds a marker')
    s0 = js("return hmpAudioLong.state.spp"); key('+'); s1 = js("return hmpAudioLong.state.spp"); key('-'); check(s1 < s0, '+ zooms in (%s -> %s)' % (s0, s1))
    st = lambda: js("return !document.getElementById('al-stop').disabled")
    key(' '); time.sleep(.6); a = st(); key(' '); time.sleep(.6); b = st(); check(a and not b, 'Space toggles play (%s then %s)' % (a, b))
    # Space with focus on dialog (not the wave)
    js("document.activeElement.blur(); document.getElementById('dlg-audio-long').focus()")
    key(' '); time.sleep(.6); a = st(); key(' '); time.sleep(.6); check(a and not st(), 'Space with focus outside the waveform toggles play')
    # typing in a field fires nothing
    sil = d.find_element(By.ID, 'al-silen'); f0 = js("return hmpAudioLong.state.frames"); sil.click(); sil.send_keys(Keys.HOME, Keys.DELETE, Keys.BACKSPACE, ' ')
    check(js("return hmpAudioLong.state.frames") == f0 and not st(), 'typing in a text field does not fire shortcuts')
    # Ctrl+S saves (download is triggered): status changes from idle
    js("document.activeElement.blur(); arguments[0].focus()", cv)
    key('?', shift=False); time.sleep(.4)
    check(js("return !!document.querySelector('dialog.hmp-shortcuts[open]')"), '? opens the shortcut sheet')
    txt = js("return document.querySelector('dialog.hmp-shortcuts').textContent")
    check('Ctrl+D' in txt and 'Alt+Left' in txt and 'Mix paste' not in txt, 'sheet lists supported keys only'); shot('long-after-shortcuts-1280')
    key(Keys.ESCAPE); check(js("return !document.querySelector('dialog.hmp-shortcuts[open]')&&document.getElementById('dlg-audio-long').open"), 'Esc closes only the sheet')
    tips = js("return ['al-play','al-save','al-undo','al-redo','al-dup','al-all'].map(i=>document.getElementById(i).title)"); print(tips)
    check(all('(' in t for t in tips), 'tooltips show the key')
    # the real long path: a sparse 160 MB WAV through the normal editor hands over to the long editor
    js("hmpAudioLong.state.dirty=false; document.getElementById('dlg-audio-long').close()")
    js("hmpTools.open('audio-editor')"); time.sleep(1.2)
    d.find_element(By.ID, 'ae-file').send_keys(BIG)
    ok = False
    for _ in range(60):
        time.sleep(.5)
        if js("return document.getElementById('dlg-audio-long').open&&hmpAudioLong.state.frames>0"): ok = True; break
    check(ok, 'sparse 160 MB WAV opens in the long editor automatically'); shot('long-after-sparse-1280')
finally:
    try: d.quit()
    except Exception: pass
    srv.kill(); shutil.rmtree(tmp, ignore_errors=True); shutil.rmtree(prof or tmp, ignore_errors=True)
print('FAILED: %d' % len(bad) if bad else 'ALL OK'); sys.exit(1 if bad else 0)
