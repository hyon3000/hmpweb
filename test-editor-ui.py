# Headless Firefox regression test for the editor UI (audio editor, media editor, video timeline):
#   at 450 px wide no visible control is under 40 px tall (listed exceptions only), trim grips are visible (>= 14 px),
#   a focused trim button shows a focus ring, and the settings of a picked audio effect are inside the visible window.
# Usage: python3 test-editor-ui.py [screenshot_dir]   (needs selenium + geckodriver; serves the project on a local port)
import sys, os, time, shutil, tempfile, subprocess, struct, math, zlib
from selenium import webdriver
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service
from selenium.webdriver.common.by import By
ROOT = os.path.dirname(os.path.abspath(__file__)); PORT = int(os.environ.get('PORT') or 0) or (lambda s: (s.bind(('127.0.0.1', 0)), s.getsockname()[1], s.close())[1])(__import__('socket').socket())   # a free port unless PORT is set: parallel runs never share a server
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
            check(r['kids'] > 0 and r['ft'] >= -1 and r['ft'] < r['vh'] - 20, 'audio %d: settings of %s are in view after picking it (%s)' % (w, fx, r))
            shot('a-audio-%s-%d' % (fx, w))
            if w <= 600:
                sm = js(SMALL, '#dlg-audio-editor'); print('  small controls with', fx, ':', sm)
                check(not sm, 'audio %d with %s: no visible control under 40 px (%d)' % (w, fx, len(sm)))
    finally: d.quit(); shutil.rmtree(prof, ignore_errors=True)
MICONS = """const out={n:0,bad:[],shown:0,noTitle:[]};
for(const id of arguments[0]){const b=document.getElementById(id); if(!b){out.bad.push(id+' missing');continue}
  const s=b.querySelector('svg.hmp-ico'); if(!s){out.bad.push(id+' no svg');continue}
  const r=s.getBoundingClientRect(); if(Math.round(r.width)!==18||s.getAttribute('aria-hidden')!=='true'||getComputedStyle(s).stroke!==getComputedStyle(b).color)out.bad.push(id);
  out.n++; const t=b.querySelector('.hmp-ico-text'); if(t&&t.getBoundingClientRect().width>1)out.shown++; if(!b.title&&!b.getAttribute('aria-label'))out.noTitle.push(id); if(!b.getAttribute('aria-label')&&!b.textContent.trim())out.noTitle.push(id+' (name)');}
return out;"""
M_IDS = ['ed-tl-split','ed-tl-delete','ed-tl-undo','ed-tl-redo','ed-play','ed-zoom-in','ed-zoom-out','ed-zoom-fit','ed-export','ed-add-marker']
def media(w, h):
    print('== media editor', w, h); launch(w, h)
    try:
        load(); js("hmpTools.open('media-editor')"); time.sleep(1.5)
        shot('m-empty-%d' % w)
        em = js("const z=document.querySelector('#ed-empty .hmp-empty .hmp-dropzone');return z?{b:z.tagName,txt:z.textContent.trim().slice(0,40),vis:!!z.offsetParent,h:Math.round(z.getBoundingClientRect().height)}:null")
        check(em and em['vis'], 'media %d: empty state uses the shared HmpEmptyState drop zone (%s)' % (w, em))
        d.find_element(By.ID, 'ed-files').send_keys(WAV + '\n' + PNG); time.sleep(3)
        shot('m-loaded-%d' % w)
        ic = js(MICONS, M_IDS); check(not ic['bad'] and ic['n'] == len(M_IDS) and not ic['noTitle'], 'media %d: 18 px aria-hidden currentColor icons on the %d toolbar buttons, each with a name (%s)' % (w, len(M_IDS), ic))
        check(ic['shown'] >= 7, 'media %d: button text stays next to the icons at >= 450 px (%d shown)' % (w, ic['shown']))
        check(js("return !!document.getElementById('ed-snap').closest('label').querySelector('svg.hmp-ico')"), 'media %d: Snap has an icon' % w)
        check(js("return document.querySelectorAll('#dlg-media-editor .ed-time-resize').length")==0, 'media %d: the stretch square is gone from clips' % w)
        sp = js("const l=document.getElementById('ed-speed-factor').closest('label');const row=l.closest('.ed-speed-row');return row?{label:l.textContent.trim().split(' ')[0],btn:document.getElementById('ed-speed-apply').textContent,group:row.closest('details').querySelector('summary').textContent}:null")
        check(sp and sp['label'] == 'Speed' and 'Clip tools' in sp['group'], 'media %d: labelled Speed control in the clip tools (%s)' % (w, sp))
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
            check(op, 'keys %d: ? opens the shortcut sheet' % w)
            check(js("return document.querySelector('.hmp-shortcuts').textContent.includes('drag right edge')"), 'keys %d: sheet lists the Ctrl+drag right edge stretch' % w); shot('m-shortcuts-%d' % w)
            d.switch_to.active_element.send_keys(K.ESCAPE); time.sleep(.4)
            check(not js("return !!document.querySelector('.hmp-shortcuts[open]')") and js("return document.getElementById('dlg-media-editor').open"), 'keys %d: Esc closes only the sheet' % w)
            press(' '); time.sleep(.5); pl = js("return document.getElementById('ed-play').textContent")
            press(' '); pl2 = js("return document.getElementById('ed-play').textContent")
            check(pl != pl2, 'keys %d: Space toggles play/pause (%s -> %s)' % (w, pl, pl2))
        # Volume row: [number][dB readout][...] on one line
        d.find_element(By.CSS_SELECTOR, '#dlg-media-editor .ed-clip-bar[data-kind=audio] .ed-clip-move').click(); time.sleep(.4)
        js("document.getElementById('ed-volume').scrollIntoView({block:'center'})"); time.sleep(.3)
        vr = js("const i=document.getElementById('ed-volume').getBoundingClientRect(),o=document.getElementById('ed-volume-db').getBoundingClientRect(),b=document.querySelector('[data-ed-curve=volume]').getBoundingClientRect();return {it:i.top,ot:o.top,bt:b.top,ih:i.height,iw:i.width,em:parseFloat(getComputedStyle(document.getElementById('ed-volume')).fontSize),vis:i.width>0,l1:i.left<o.left&&o.left<b.left}")
        check(vr['vis'] and abs(vr['it'] - vr['bt']) < 24 and vr['ot'] > vr['it'] - 24 and abs(vr['bt'] + 20 - (vr['it'] + vr['ih'] / 2)) < 12 and vr['l1'] and vr['iw'] >= vr['em'] * 6 - 1, 'media %d: Volume row is [input][dB][...] on one line, input >= 6em (%s)' % (w, vr))
        # Speed control changes the selected clip
        d.find_element(By.CSS_SELECTOR, '#dlg-media-editor .ed-clip-bar[data-kind=audio] .ed-clip-move').click(); time.sleep(.3)
        s0 = float(js("return document.getElementById('ed-stretch').value"))
        js("document.getElementById('ed-speed-factor').closest('details').open=true; const f=document.getElementById('ed-speed-factor'); f.value='2'; f.dispatchEvent(new Event('input',{bubbles:true})); f.dispatchEvent(new Event('change',{bubbles:true})); document.getElementById('ed-speed-apply').click()"); time.sleep(.6)
        s1 = float(js("return document.getElementById('ed-stretch').value"))
        check(abs(s1 - s0 / 2) < 1 and 'Now 2.00' in js("return document.getElementById('ed-speed-now').textContent"), 'media %d: Speed 2 halves the clip length (stretch %.0f%% -> %.0f%%)' % (w, s0, s1))
        js("document.getElementById('ed-undo').click()"); time.sleep(.5)
        # accent snap line while a drag snaps; gone after release
        js("document.getElementById('ed-snap').checked=true"); js("document.getElementById('ed-timeline').scrollIntoView({block:'center'})"); time.sleep(.3)
        from selenium.webdriver.common.action_chains import ActionChains
        bar = d.find_element(By.CSS_SELECTOR, '#dlg-media-editor .ed-clip-bar[data-kind=audio] .ed-clip-move')
        ac = ActionChains(d); ac.move_to_element(bar).click_and_hold().move_by_offset(60, 0).pause(.2).move_by_offset(-57, 0).pause(.4); ac.perform()
        sl = js("const l=document.querySelector('#dlg-media-editor .ed-snapline');if(!l)return null;const r=l.getBoundingClientRect();return {w:r.width,h:r.height,bg:getComputedStyle(l).backgroundColor}")
        ActionChains(d).release().perform(); time.sleep(.5)
        check(sl and sl['h'] > 20 and sl['w'] >= 1.5, 'media %d: accent snap line shown while dragging with snap on (%s)' % (w, sl))
        check(js("return document.querySelectorAll('#dlg-media-editor .ed-snapline').length") == 0, 'media %d: snap line is gone after release' % w)
        shot('m-snap-%d' % w)
        # narrow: header column is a 36-48 px icon strip
        hw = js("const h=document.querySelector('#dlg-media-editor .ed-track-head');return h?Math.round(h.getBoundingClientRect().width):null")
        if w <= 600: check(hw is not None and 36 <= hw <= 48 and js("return document.getElementById('ed-timeline').classList.contains('ed-narrow')"), 'media %d: track header collapses to a %s px icon strip' % (w, hw))
        else: check(hw and hw > 100, 'media %d: full track header on wide screens (%s px)' % (w, hw))
        # pinch-zoom (two touch pointers moving apart zooms the timeline)
        z0 = js("return document.getElementById('ed-zoom-text').textContent")
        js("""const t=document.getElementById('ed-timeline'),r=t.getBoundingClientRect(),y=r.top+r.height/2,cx=r.left+r.width/2;
          const ev=(type,id,x)=>t.dispatchEvent(new PointerEvent(type,{pointerId:id,pointerType:'touch',clientX:x,clientY:y,bubbles:true,isPrimary:id===11}));
          ev('pointerdown',11,cx-30);ev('pointerdown',12,cx+30);for(let i=1;i<=8;i++){ev('pointermove',11,cx-30-i*8);ev('pointermove',12,cx+30+i*8)}
          ev('pointerup',11,cx-94);ev('pointerup',12,cx+94);""")
        time.sleep(.5); z1 = js("return document.getElementById('ed-zoom-text').textContent")
        check(z0 != z1 and 'Zoom' in z1, 'media %d: two-finger pinch zooms the timeline (%s -> %s)' % (w, z0, z1))
        js("document.getElementById('ed-zoom-fit').click()")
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
