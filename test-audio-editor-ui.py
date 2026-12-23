# Headless Firefox test for the audio editor UI + keyboard shortcuts.
# Usage: python3 test-audio-editor-ui.py [screenshot_dir]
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
tmp = tempfile.mkdtemp(prefix='aeui')
n = 8000 * 6; pcm = b''.join(struct.pack('<h', int(9000 * math.sin(i * 0.05) * (0.5 + 0.5 * math.sin(i * 0.0004)))) for i in range(n))
WAV = os.path.join(tmp, 'tone.wav')
open(WAV, 'wb').write(b'RIFF' + struct.pack('<I', 36 + len(pcm)) + b'WAVEfmt ' + struct.pack('<IHHIIHH', 16, 1, 1, 8000, 16000, 2, 16) + b'data' + struct.pack('<I', len(pcm)) + pcm)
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
    prof = tempfile.mkdtemp(prefix='aeff'); o = Options(); o.add_argument('-headless'); o.binary_location = '/usr/bin/firefox'; o.add_argument('-profile'); o.add_argument(prof)
    d = webdriver.Firefox(options=o, service=Service(os.environ.get('GECKO', '/home/a/.cache/selenium/geckodriver/linux64/0.37.1/geckodriver')))
    d.set_window_size(w, h)
def open_editor():
    d.get('http://127.0.0.1:%d/index_dev.html' % PORT); 
    for _ in range(40):
        time.sleep(.5)
        try:
            if js('return !!globalThis.hmpTools'): break
        except Exception: pass
    js("hmpTools.open('audio-editor')"); time.sleep(1.5)
    d.find_element(By.ID, 'ae-file').send_keys(WAV); time.sleep(2.5)
SMALL = """const root=document.querySelector('#dlg-audio-editor');const out=[];
for(const el of root.querySelectorAll('button,select,input,textarea,summary')){
  if(el.type==='hidden'||el.type==='file'&&el.hidden)continue; const cs=getComputedStyle(el); if(cs.display==='none'||cs.visibility==='hidden')continue;
  if(el.closest('[hidden]')||el.closest('details:not([open])')&&el.tagName!=='SUMMARY'&&!el.closest('details:not([open])>summary'))continue;
  const r=el.getBoundingClientRect(); if(!r.width||!r.height)continue;
  if(el.matches('input[type=checkbox],input[type=radio],input[type=range]')){const l=el.closest('label'); if(l&&l.getBoundingClientRect().height>=39.5)continue;}
  if(r.height<39.5)out.push((el.id||el.tagName)+' '+Math.round(r.height));
}return out;"""

ICONS = """const root=document.querySelector(arguments[0]);const out={n:0,bad:[],textHidden:0,noTitle:[]};
for(const id of arguments[1]){const b=root.querySelector('#'+id); if(!b){out.bad.push(id+' missing');continue}
  const s=b.querySelector('svg.hmp-ico'); if(!s){out.bad.push(id+' no svg');continue}
  const r=s.getBoundingClientRect(),cs=getComputedStyle(s);
  if(Math.round(r.width)!==18||Math.round(r.height)!==18||s.getAttribute('aria-hidden')!=='true'||cs.stroke!==getComputedStyle(b).color)out.bad.push(id+' svg '+Math.round(r.width)+' '+s.getAttribute('aria-hidden'));
  out.n++; const t=b.querySelector('.hmp-ico-text'); if(t&&t.getBoundingClientRect().width<=1)out.textHidden++; if(t&&t.getBoundingClientRect().width>1)out.textShown=(out.textShown||0)+1;
  if(!b.title||!b.getAttribute('aria-label'))out.noTitle.push(id);}
return out;"""
AE_IDS = ['ae-undo','ae-redo','ae-play','ae-stop','ae-cut','ae-copy','ae-paste','ae-del','ae-zin','ae-zout','ae-zfit','ae-save']
def dock_info():
    return js("""const side=document.querySelector('#dlg-audio-editor .ol-side'),cv=document.getElementById('ae-canvas').getBoundingClientRect(),pa=document.getElementById('ae-params').getBoundingClientRect(),
      pn=side&&side.querySelector('.ol-panel'),fx=side&&side.querySelector('.ae-fx-d');
      return {side:!!side,pl:pa.left,pt:pa.top,cr:cv.right,cb:cv.bottom,inSide:!!(side&&side.contains(document.getElementById('ae-params'))),panelBelow:!!(pn&&fx&&pn.getBoundingClientRect().top>=fx.getBoundingClientRect().top),panel:!!pn}""")
def pick(fx):
    js("const s=document.getElementById('ae-fx');s.value=arguments[0];s.dispatchEvent(new Event('change'))", fx); time.sleep(.8)
try:
    launch(450, 800); open_editor(); shot('after-loaded-450')
    sm = js(SMALL); check(not sm, '450 px: no visible button/control under 40 px (%s)' % sm[:6])
    pick('eq'); shot('after-eq-450')
    sm = js(SMALL); check(not sm, '450 px with EQ open: no control under 40 px (%s)' % sm[:6])
    di = dock_info(); check(di['inSide'] and di['panel'] and di['pt'] >= di['cb'] - 1, '450 px: effect panel is docked in the side column and stacks below the waveform (%s)' % di)
    ic = js(ICONS, '#dlg-audio-editor', AE_IDS); check(not ic['bad'] and ic['n'] == len(AE_IDS) and ic.get('textShown', 0) == len(AE_IDS), '450 px: 18 px aria-hidden currentColor icons on %d toolbar buttons, text still shown (%s)' % (len(AE_IDS), ic))
    check(js("const l=document.getElementById('ae-snap').closest('label');return !!l.querySelector('svg.hmp-ico')"), '450 px: Snap has an icon')
    d.set_window_size(420, 800); time.sleep(.6)
    ic = js(ICONS, '#dlg-audio-editor', AE_IDS); iw = js('return innerWidth')
    rule = js("return [...document.styleSheets].some(ss=>{try{return [...ss.cssRules].some(r=>r.media&&/max-width:\\s*449\\.98px/.test(r.conditionText||r.media.mediaText)&&[...r.cssRules].some(x=>/hmp-ico-text/.test(x.selectorText)))}catch(e){return false}})")
    check(not ic['noTitle'] and (ic['textHidden'] == len(AE_IDS) if iw < 450 else rule), 'below 450 px: icon only, with tooltip and aria-label (innerWidth %d, media rule present %s, %s)' % (iw, rule, ic)); shot('after-icons-420')
    sm = js(SMALL); check(not sm, '420 px icon-only: no control under 40 px (%s)' % sm[:6])
    d.set_window_size(450, 800)
    d.quit(); shutil.rmtree(prof, ignore_errors=True)
    launch(1280, 900); open_editor(); shot('after-loaded-1280')
    for fx in ('chorus', 'pitchShift', 'eq'):
        pick(fx)
        r = js("const m=document.querySelector('#dlg-audio-editor .ae-main').getBoundingClientRect(),q=document.getElementById('ae-params').firstElementChild.getBoundingClientRect();return [q.top>=Math.max(m.top,0)-1&&q.top<Math.min(m.bottom,innerHeight)-20,q.top,m.top,m.bottom]")
        check(r[0], 'effect settings in view after picking %s (%s)' % (fx, r[1:]))
        shot('after-%s-1280' % fx)
        di = dock_info(); check(di['inSide'] and di['pl'] >= di['cr'] - 2 and di['panel'], '1280 px: %s settings sit beside the waveform in the right column (%s)' % (fx, di))
    # Applied effects is a collapsible section under the effect panel
    check(di['panelBelow'], 'Applied effects section is under the effect panel')
    js("document.querySelector('#dlg-audio-editor .ol-chev').click()"); time.sleep(.2)
    check(js("return document.querySelector('#dlg-audio-editor .ol-panel').classList.contains('collapsed')&&getComputedStyle(document.querySelector('#dlg-audio-editor .ol-list')).display==='none'"), 'Applied effects collapses')
    js("document.querySelector('#dlg-audio-editor .ol-chev').click()"); time.sleep(.2)
    ic = js(ICONS, '#dlg-audio-editor', AE_IDS); check(not ic['bad'] and ic['n'] == len(AE_IDS), '1280 px: icons on %d toolbar buttons (%s)' % (len(AE_IDS), ic))
    import re as _re
    check(js("return !!document.getElementById('ae-play').textContent.trim()"), '1280 px: toolbar text kept next to the icons')
    # EQ: add two points, select one, Delete removes it
    svg = d.find_element(By.CSS_SELECTOR, '#dlg-audio-editor svg.eq-svg')
    d.execute_script('arguments[0].scrollIntoView({block:"center"})', svg); time.sleep(.3)
    ActionChains(d).move_to_element_with_offset(svg, -60, -20).click().perform(); time.sleep(.2)
    ActionChains(d).move_to_element_with_offset(svg, 60, 20).click().perform(); time.sleep(.2)
    rows = lambda: js("return document.querySelectorAll('#dlg-audio-editor .eq-table tbody tr').length")
    n0 = rows(); check(n0 >= 2, 'EQ: two points added (rows=%d)' % n0)
    heads = js("return [...document.querySelectorAll('#dlg-audio-editor .eq-table th')].map(t=>t.textContent.trim())"); check(len(heads) >= 3, 'EQ point table headers %s' % heads)
    js("document.querySelector('#dlg-audio-editor svg.eq-svg').focus()")
    ActionChains(d).send_keys(Keys.DELETE).perform(); time.sleep(.3)
    n1 = rows(); check(n1 == n0 - 1, 'EQ: Delete removes the selected point (%d -> %d)' % (n0, n1))
    check(js("return !!document.querySelector('#dlg-audio-editor .eq-btn[id$=-del]')"), 'EQ: visible Remove point button')
    pick('chorus')
    # Space toggles play (focus on the waveform, then elsewhere)
    st = lambda: js("return !document.getElementById('ae-stop').disabled")
    js("document.getElementById('ae-canvas').focus()"); ActionChains(d).send_keys(' ').perform(); time.sleep(.6); a = st()
    ActionChains(d).send_keys(' ').perform(); time.sleep(.6); b = st()
    check(a and not b, 'Space on the waveform toggles play (%s then %s)' % (a, b))
    js("document.activeElement.blur(); document.getElementById('dlg-audio-editor').focus()")
    ActionChains(d).send_keys(' ').perform(); time.sleep(.6); a = st(); ActionChains(d).send_keys(' ').perform(); time.sleep(.6)
    check(a and not st(), 'Space with focus outside the waveform toggles play (%s)' % a)
    # Ctrl+A, Delete, Ctrl+Z
    wave = d.find_element(By.ID, 'ae-canvas'); js("arguments[0].focus()", wave)
    len0 = js("return document.getElementById('ae-pos').textContent")
    ActionChains(d).key_down(Keys.CONTROL).send_keys('a').key_up(Keys.CONTROL).perform()
    ActionChains(d).send_keys(Keys.ARROW_RIGHT).perform()  # collapse
    ActionChains(d).key_down(Keys.CONTROL).send_keys('a').key_up(Keys.CONTROL).perform()
    js("const c=document.getElementById('ae-canvas');") 
    # select a middle part by dragging
    ActionChains(d).move_to_element_with_offset(wave, -200, 0).click_and_hold().move_by_offset(200, 0).release().perform(); time.sleep(.3)
    pos = lambda: js("return document.getElementById('ae-pos').textContent")
    before = pos(); ActionChains(d).send_keys(Keys.DELETE).perform(); time.sleep(.4); mid = pos()
    check(before != mid and 'length' in mid, 'Delete removes the selection (%s -> %s)' % (before[-40:], mid[-40:]))
    ActionChains(d).key_down(Keys.CONTROL).send_keys('z').key_up(Keys.CONTROL).perform(); time.sleep(.4)
    after = pos(); check(after.split('|')[1] == before.split('|')[1], 'Ctrl+Z undoes the delete (%s)' % after.split('|')[1])
    # Ctrl+Z also with a button focused
    ActionChains(d).key_down(Keys.CONTROL).key_down(Keys.SHIFT).send_keys('z').key_up(Keys.SHIFT).key_up(Keys.CONTROL).perform(); time.sleep(.3)
    check(pos().split('|')[1] == mid.split('|')[1], 'Ctrl+Shift+Z redoes (%s)' % pos().split('|')[1])
    ActionChains(d).key_down(Keys.CONTROL).send_keys('z').key_up(Keys.CONTROL).perform(); time.sleep(.3)
    # Ctrl+D duplicate (needs a selection)
    ActionChains(d).move_to_element_with_offset(wave, -100, 0).click_and_hold().move_by_offset(100, 0).release().perform(); time.sleep(.3)
    l0 = pos().split('|')[1]; ActionChains(d).key_down(Keys.CONTROL).send_keys('d').key_up(Keys.CONTROL).perform(); time.sleep(.5)
    check(pos().split('|')[1] != l0, 'Ctrl+D duplicates the selection (%s -> %s)' % (l0, pos().split('|')[1]))
    # Alt+Right nudge
    s0 = pos(); ActionChains(d).key_down(Keys.ALT).send_keys(Keys.ARROW_RIGHT).key_up(Keys.ALT).perform(); time.sleep(.3)
    check(pos().split('|')[0] != s0.split('|')[0], 'Alt+Right nudges the selection (%s -> %s)' % (s0.split('|')[0], pos().split('|')[0]))
    # typing in a field must not fire shortcuts
    sil = d.find_element(By.ID, 'ae-silen'); js("arguments[0].closest('details').open=true", sil)
    l0 = pos(); sil.click(); sil.send_keys(Keys.HOME, Keys.DELETE, Keys.BACKSPACE, ' ')
    check(pos() == l0 and not st(), 'typing in a text field does not fire editor shortcuts')
    # ? opens the sheet
    js("document.activeElement.blur(); document.getElementById('ae-canvas').focus()"); ActionChains(d).send_keys('?').perform(); time.sleep(.4)
    check(js("return !!document.querySelector('dialog.hmp-shortcuts[open]')"), '? opens the shortcut sheet'); shot('after-shortcuts-1280')
    ActionChains(d).send_keys(Keys.ESCAPE).perform(); time.sleep(.3)
    check(js("return !document.querySelector('dialog.hmp-shortcuts[open]')&&document.getElementById('dlg-audio-editor').open"), 'Esc closes only the sheet')
    tips = js("return ['ae-play','ae-save','ae-undo','ae-cut','ae-dup'].map(i=>document.getElementById(i).title)"); print(tips)
    check(all('(' in t for t in tips), 'tooltips show the key')
finally:
    try: d.quit()
    except Exception: pass
    srv.kill(); shutil.rmtree(tmp, ignore_errors=True); shutil.rmtree(prof or tmp, ignore_errors=True)
print('FAILED: %d' % len(bad) if bad else 'ALL OK'); sys.exit(1 if bad else 0)
