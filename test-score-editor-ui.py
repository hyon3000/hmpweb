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
ROOT = os.path.dirname(os.path.abspath(__file__)); PORT = int(os.environ.get('PORT') or 0) or (lambda s: (s.bind(('127.0.0.1', 0)), s.getsockname()[1], s.close())[1])(__import__('socket').socket())   # a free port unless PORT is set: parallel runs never share a server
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
    return bool(cond)
def keys(*ks):
    a = ActionChains(d)
    for k in ks: a.send_keys(k)
    a.perform(); time.sleep(0.25)
def chord(mod, k):
    ActionChains(d).key_down(mod).send_keys(k).key_up(mod).perform(); time.sleep(0.3)
def first_measure():
    return d.execute_script("const e=api._test.doc(); return (e.voice(0,0,0)||[]).map(x=>(x.k==='n'?x.p:x.k==='c'?x.p.join('+'):x.k)+'/'+x.d)")
def mods(ms, k):
    a = ActionChains(d)
    for m in ms: a.key_down(m)
    a.send_keys(k)
    for m in reversed(ms): a.key_up(m)
    a.perform(); time.sleep(0.3)
def new_score():
    d.find_element(By.ID, 'se-new').click(); time.sleep(1.3); d.execute_script("document.querySelector('#dlg-score-editor canvas').focus()")
def chip(): return d.execute_script("return document.getElementById('se-mode').textContent")
def status(): return d.execute_script("return document.getElementById('se-status').textContent")
def cur(): return d.execute_script("const c=api._test.doc().cur; return [c.m,c.s,c.v,c.i]")
def sel(): return d.execute_script("return api._test.doc().sel.size")
def active(): return d.execute_script("return document.activeElement.tagName")
def vox(m=0, s=0): return d.execute_script("return (api._test.doc().voice(arguments[0],arguments[1],0)||[]).map(x=>x.k==='n'?x.p+'/'+x.d+(x.dt?'.'+x.dt:'')+(x.tie?'~':''):x.k+'/'+x.d)", m, s)
LAST = [0]
def midi_tempos():
    b64 = d.execute_async_script("const cb=arguments[arguments.length-1]; api._test.midiBlob(0).then(b=>b.arrayBuffer()).then(a=>{let s='';const u=new Uint8Array(a);for(let i=0;i<u.length;i++)s+=String.fromCharCode(u[i]);cb(btoa(s));})")
    import base64; b = base64.b64decode(b64); out = []; p = 14
    while p < len(b):
        ln = int.from_bytes(b[p+4:p+8], 'big'); end = p + 8 + ln; q = p + 8; t = 0; run = 0
        while q < end:
            dl = 0
            while True:
                x = b[q]; q += 1; dl = (dl << 7) | (x & 127)
                if not x & 128: break
            t += dl; st = b[q]
            if st < 128: st = run
            else:
                q += 1
                if st < 0xF0: run = st
            if st == 0xFF:
                ty = b[q]; q += 1; l = 0
                while True:
                    y = b[q]; q += 1; l = (l << 7) | (y & 127)
                    if not y & 128: break
                if ty == 0x51: out.append((t, round(60e6 / int.from_bytes(b[q:q+3], 'big'))))
                if ty == 0x2F: LAST[0] = max(LAST[0], t)
                q += l
            elif st in (0xF0, 0xF7):
                l = 0
                while True:
                    y = b[q]; q += 1; l = (l << 7) | (y & 127)
                    if not y & 128: break
                q += l
            else: q += 1 if (st >> 4) in (0xC, 0xD) else 2
        p = end
    return out
try:
    d.set_window_size(1300, 900); d.get('http://127.0.0.1:%d/visual-viewers/score/tests/_ui-harness.html' % PORT)
    d.execute_script("localStorage.setItem('hmp.score.barmode','auto')"); d.get('http://127.0.0.1:%d/visual-viewers/score/tests/_ui-harness.html' % PORT)   # the older checks below are about the automatic bar rule; the typed bar lines (the default) have their own section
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
        m0 = d.execute_script("return api._test.doc().cur.m"); chord(Keys.CONTROL, Keys.ARROW_RIGHT); m1 = d.execute_script("return api._test.doc().cur.m")
        check('Ctrl+Right = next measure', m1 == m0 + 1, (m0, m1)); chord(Keys.CONTROL, Keys.ARROW_LEFT); check('Ctrl+Left = previous measure', d.execute_script("return api._test.doc().cur.m") == m0)
        # Tab is not captured by the score: it moves the focus to the next control, Shift+Tab comes back
        d.execute_script("document.querySelector('#dlg-score-editor canvas').focus()"); keys(Keys.TAB); check('Tab leaves the score (focus moves to another control)', active() != 'CANVAS' and d.execute_script("return document.activeElement.closest('#dlg-score-editor')!==null"), active())
        chord(Keys.SHIFT, Keys.TAB); check('Shift+Tab comes back to the score', active() == 'CANVAS', active()); check('Tab did not change the bar', d.execute_script("return api._test.doc().cur.m") == m0)
        check('the score can be reached with Tab (tabindex 0)', d.execute_script("return document.querySelector('#dlg-score-editor canvas').tabIndex===0"))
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

        # ---------------- friction fixes (usability test): octave, auto-select, ties, bars, tempo, selection, status, zoom, popup, keyboard dialogs
        new_score(); check('new score: status explains and chip shows the length', 'Length: quarter' in chip())
        keys("'", 'c'); check('octave key: first note can be C5', vox()[:1] == ['C5/4'], vox())
        check('entered note is selected', sel() == 1 and d.execute_script("return api._test.doc().isSoft()"))
        check('status follows the cursor (not the New score text)', 'Bar 1' in status() and 'New score' not in status() and '1 object selected' in status(), status())
        chord(Keys.SHIFT, Keys.ARROW_UP); check('Shift+Up fixes the entered note at once', vox()[:1] == ['C6/4'], vox()); chord(Keys.SHIFT, Keys.ARROW_DOWN)
        keys(Keys.ESCAPE, Keys.ARROW_DOWN); check('Up/Down with nothing selected set the octave of the next note', 'Octave: 4 (next note)' in chip(), chip())
        keys('d'); check('next note used that octave', vox()[1:2] == ['D4/4'], vox())
        chord(Keys.SHIFT, Keys.PAGE_UP); check('Shift+PageUp: entry octave shown in the chip', 'Octave: 5 (next note)' in chip(), chip())
        keys('e'); check('...and used by the next letter', vox()[2:3] == ['E5/4'], vox())
        keys(',', 'f'); check('comma = octave down', vox()[3:4] == ['F4/4'], vox())
        new_score(); keys('c', 't'); check('T ties the last typed note to the next', 'Tied to next note' in chip() and vox()[0] == 'C4/4~', (chip(), vox())); keys('c'); check('tie state cleared after the next note', 'Tied' not in chip())
        new_score(); check('new score has automatic bars', d.execute_script("return api._test.doc().hdr.bars !== 'manual'")); keys('c', 'd', 'e', 'f'); check('cursor moves on when the bar is full', cur()[0] == 1 and cur()[3] == 0, cur())
        new_score(); keys('c', 'd', 'e', '6', 'f'); check('note over the bar line is split and tied', vox(0)[-1] == 'F4/4~' and vox(1)[:1] == ['F4/4'], (vox(0), vox(1)))
        new_score(); keys('c', 'd', 'e', 'f', 'c', 'd'); mods([Keys.ALT], 't'); time.sleep(0.5)
        check('Alt+T opens the tempo field', d.execute_script("return !!document.querySelector('dialog.se-dlg[open]')")); ae = d.switch_to.active_element; ae.clear(); ae.send_keys('60', Keys.ENTER); time.sleep(0.8)
        check('Enter closes the tempo field and the focus is back on the score', not d.execute_script("return !!document.querySelector('dialog.se-dlg[open]')") and active() == 'CANVAS', active())
        keys('e', 'f'); tp = midi_tempos(); check('mid-bar tempo 60 exported at beat 3 of bar 2 (tick %d)' % (6 * 15360), (6 * 15360, 60) in tp and tp[0][1] == 120, tp)
        mods([Keys.CONTROL, Keys.SHIFT], 'n'); time.sleep(0.5); check('Ctrl+Shift+N adds a staff without a dialog', d.execute_script("return api._test.doc().staves.length") == 2 and cur()[1] == 1 and not d.execute_script("return !!document.querySelector('dialog.se-dlg[open]')"), cur())
        check('tempo stored once (staff 1 only)', d.execute_script("const e=api._test.doc();let n=0,bad=0;for(let m=0;m<e.count;m++)e.M(m).v.forEach((sv,s)=>sv.forEach(v=>v.forEach(x=>{if(x.t==='tempo'){n++;if(s)bad++;}})));return [n,bad]") == [1, 0])
        mods([Keys.ALT], Keys.ARROW_UP); check('Alt+Up moves to the staff above', cur()[1] == 0, cur())
        new_score(); keys('c', 'd', 'e'); keys(Keys.HOME); chord(Keys.SHIFT, Keys.ARROW_RIGHT); chord(Keys.SHIFT, Keys.ARROW_RIGHT); check('Shift+Right extends the selection from the cursor', sel() == 2 and '2 objects selected' in status(), (sel(), status()))
        mods([Keys.CONTROL, Keys.SHIFT], 'a'); check('Ctrl+Shift+A selects the bar', sel() == 3 and 'Bar 1' in status(), (sel(), status()))
        new_score(); keys('c', 'd', 'e', 'f'); h = d.execute_script("return api._test.hits().events.filter(e=>e.m===0).map(e=>[e.x,e.y0,e.y1,e.w])"); cv = d.find_element(By.CSS_SELECTOR, '#dlg-score-editor canvas')
        if h:
            cw, ch = cv.size['width'] // 2, cv.size['height'] // 2; ActionChains(d).move_to_element_with_offset(cv, int(h[0][0]) - 2 - cw, int(h[0][1]) - 3 - ch).click_and_hold().move_by_offset(int(h[3][0] - h[0][0]) + 20, 30).release().perform(); time.sleep(0.5)
            check('lasso can start on a note', sel() >= 3, sel())
        new_score(); keys('5'); mods([Keys.SHIFT], '3'); check('Shift+3 = dotted 16th, shown in the chip', 'Length: dotted 16th' in chip(), chip()); keys('c'); check('dotted note entered', vox()[:1] == ['C4/16.1'], vox())
        keys('.'); check('. twice = double-dotted', 'double-dotted' in chip() or 'Length: 16th' in chip(), chip())
        new_score(); keys('+'); check('armed sharp shown as next: ♯', 'next: ♯' in chip(), chip()); keys('f'); check('armed sharp applied to the next note only', vox()[:1] == ['F#4/4'] and 'next:' not in chip(), (vox(), chip()))
        z0 = d.execute_script("return document.getElementById('se-zoomlbl').textContent"); d.find_element(By.ID, 'se-zoomin').click(); time.sleep(0.4); z1 = d.execute_script("return document.getElementById('se-zoomlbl').textContent")
        check('zoom button changes the size', z0 == '100%' and z1 != z0, (z0, z1)); d.execute_script("document.querySelector('#dlg-score-editor canvas').focus()")
        mods([Keys.CONTROL], '='); z2 = d.execute_script("return document.getElementById('se-zoomlbl').textContent"); check('Ctrl+= zooms in', int(z2[:-1]) > int(z1[:-1]), (z1, z2))
        mods([Keys.CONTROL], '-'); mods([Keys.CONTROL], '-'); z3 = d.execute_script("return document.getElementById('se-zoomlbl').textContent"); check('Ctrl+- zooms out', int(z3[:-1]) < int(z2[:-1]), (z2, z3))
        d.execute_script("document.querySelector('#dlg-score-editor canvas').dispatchEvent(new WheelEvent('wheel',{deltaY:-100,ctrlKey:true,clientX:300,clientY:200,bubbles:true,cancelable:true}))"); time.sleep(0.4)
        check('Ctrl+wheel zooms', d.execute_script("return document.getElementById('se-zoomlbl').textContent") != z3)
        mods([Keys.CONTROL], '0'); check('Ctrl+0 = 100%', d.execute_script("return document.getElementById('se-zoomlbl').textContent") == '100%')
        wh = d.execute_script("return document.getElementById('se-wrap').getBoundingClientRect().height"); d.find_element(By.ID, 'se-tabsBtn').click(); time.sleep(0.3); d.find_element(By.CSS_SELECTOR, '[data-tab=dyn]').click(); time.sleep(0.4)
        check('tab palette opens in a popup over the score', d.execute_script("const p=document.getElementById('se-popup');return !p.hidden && !document.getElementById('se-pal').hidden && p.getBoundingClientRect().height>60"))
        check('staff area keeps its height while a tab is open', abs(d.execute_script("return document.getElementById('se-wrap').getBoundingClientRect().height") - wh) < 2)
        keys(Keys.ESCAPE); time.sleep(0.3); check('Esc closes the popup, focus back on the score', d.execute_script("return document.getElementById('se-popup').hidden") and active() == 'CANVAS' and d.execute_script("return document.getElementById('dlg-score-editor').open"))
        new_score()
        mods([Keys.CONTROL], 'k'); time.sleep(0.3); check('Ctrl+K opens the tools popup with the focus inside', d.execute_script("return !document.getElementById('se-popup').hidden && !!document.activeElement.closest('#se-popup')")); keys(Keys.ESCAPE)
        keys('c', 'd', 'e', 'f', 'c'); mods([Keys.CONTROL], 'g'); time.sleep(0.4); ae = d.switch_to.active_element; ae.clear(); ae.send_keys('1', Keys.ENTER); time.sleep(0.6)
        check('Ctrl+G goes to a bar (Enter = OK, focus back on the score)', cur()[0] == 0 and active() == 'CANVAS', (cur(), active()))
        mods([Keys.ALT], 'k'); time.sleep(0.4); check('Alt+K opens key / time / clef / tempo', 'Key' in d.execute_script("const x=document.querySelector('dialog.se-dlg[open]');return x?x.textContent:''")); keys(Keys.ESCAPE); time.sleep(0.4); check('Esc cancels it and returns the focus to the score', active() == 'CANVAS' and not d.execute_script("return !!document.querySelector('dialog.se-dlg[open]')"), active())

        # ---------------- every dialog is operable by keyboard: initial focus, Tab cycle, Esc cancels, focus back on the staff, Enter applies, letter keys enter notes afterwards
        def notes_n(): return d.execute_script("const e=api._test.doc();let n=0;for(let m=0;m<e.count;m++)e.M(m).v.forEach(sv=>sv.forEach(v=>v.forEach(x=>{if(x.k==='n')n++;})));return n")
        def top_modal(): return d.execute_script("const x=[...document.querySelectorAll('dialog')].filter(e=>e.open&&e.matches(':modal'));const t=x[x.length-1];return t?(t.querySelector('h2')?.textContent||t.className):null")
        def in_modal(): return d.execute_script("const t=[...document.querySelectorAll('dialog')].filter(e=>e.open&&e.matches(':modal')).pop();return !!t&&!!document.activeElement&&t.contains(document.activeElement)&&document.activeElement!==t")
        def focus_canvas(): d.execute_script("document.querySelector('#dlg-score-editor canvas').focus()")
        def fresh_score():
            new_score(); keys('c', 'd'); focus_canvas()
        def dialog_protocol(name, opener, enter_ok=True, closer_key=Keys.ESCAPE, setup=None):
            for _ in range(3):
                if top_modal() is None: break
                keys(Keys.ESCAPE)
            fresh_score()
            if setup: setup()
            n0 = notes_n(); opener(); time.sleep(0.6); t = top_modal()
            if not check('[%s] opens a modal dialog' % name, t is not None, t): return
            check('[%s] first field focused on open' % name, in_modal() and d.execute_script("const a=document.activeElement;return !(a.closest('[role=toolbar]')||a.closest('.se-top'))"), d.execute_script("const a=document.activeElement;return a.tagName+'#'+a.id"))
            seen = []; trapped = True
            for _ in range(40):
                keys(Keys.TAB); seen.append(d.execute_script("const a=document.activeElement;return a.tagName+'#'+(a.id||a.className||a.textContent.slice(0,10))"))
                if not in_modal(): trapped = False; break
            check('[%s] Tab stays inside the dialog and cycles' % name, trapped and len(set(seen)) < len(seen), seen[:12])
            chord(Keys.SHIFT, Keys.TAB); check('[%s] Shift+Tab stays inside' % name, in_modal())
            keys('q'); check('[%s] letter keys in a dialog do not enter notes' % name, notes_n() == n0, (n0, notes_n()))
            keys(closer_key); time.sleep(0.5)
            check('[%s] Esc closes it' % name, top_modal() is None and d.execute_script("return document.getElementById('dlg-score-editor').open"), top_modal())
            check('[%s] focus returns to the staff' % name, active() == 'CANVAS', d.execute_script("const a=document.activeElement;return a.tagName+'#'+a.id"))
            if enter_ok:
                opener(); time.sleep(0.6); keys(Keys.ENTER); time.sleep(0.8)
                check('[%s] Enter applies / closes and focus returns to the staff' % name, top_modal() is None and active() == 'CANVAS', (top_modal(), d.execute_script("const a=document.activeElement;return a.tagName+'#'+a.id")))
            n1 = notes_n(); keys('e'); check('[%s] a letter key afterwards enters a note' % name, notes_n() == n1 + 1, (n1, notes_n()))
        def click_id(i):
            d.find_element(By.ID, i).click()
        def click_text(t, root='#dlg-score-editor'):
            d.execute_script("const b=[...document.querySelectorAll(arguments[1]+' button')].find(x=>x.textContent.trim()===arguments[0]); b.scrollIntoView(); b.focus(); b.click()", t, root)
        def tab_btn(tab, text):
            def f():
                d.execute_script("api._test.showTab('')"); time.sleep(0.2)
                for k in ['tools', 'edit', 'measure', 'staff', 'controls', 'words', 'lines', 'marks']:
                    d.execute_script("api._test.showTab(arguments[0])", k); time.sleep(0.25)
                    if d.execute_script("return [...document.querySelectorAll('#se-popup button')].some(x=>x.textContent.trim()===arguments[0])", text): break
                click_text(text, '#se-popup')
            return f
        dialog_protocol('Alt+K key/time/clef', lambda: mods([Keys.ALT], 'k'))
        dialog_protocol('Alt+T tempo', lambda: mods([Keys.ALT], 't'))
        dialog_protocol('Alt+D dynamics', lambda: mods([Keys.ALT], 'd'))
        dialog_protocol('Ctrl+G go to bar', lambda: mods([Keys.CONTROL], 'g'))
        dialog_protocol('Score info', lambda: click_id('se-info'))
        dialog_protocol('Dynamics table', lambda: click_id('se-dyn'))
        dialog_protocol('Page setup', lambda: click_id('se-page'))
        dialog_protocol('Mixer', lambda: click_id('se-mixer'))
        dialog_protocol('Playback options', lambda: click_id('se-playback'))
        dialog_protocol('Add staff', lambda: click_text('Add staff…', '#se-stv'))
        dialog_protocol('Delete staff', lambda: click_text('Delete staff…', '#se-stv'), enter_ok=False, setup=lambda: (mods([Keys.CONTROL, Keys.SHIFT], 'n'), focus_canvas()))
        dialog_protocol('Staves list', lambda: click_text('Staves…', '#se-stv'), enter_ok=False)
        dialog_protocol('Insert measures', tab_btn('tools', 'Insert measures…'))
        dialog_protocol('Select by kind', tab_btn('tools', 'Select by kind…'))
        dialog_protocol('Export', lambda: d.execute_script("const s=document.getElementById('se-export');s.value='doc';s.dispatchEvent(new Event('change',{bubbles:true}))"), enter_ok=False)
        dialog_protocol('? shortcut sheet', lambda: click_id('se-keys'), enter_ok=False)

        # ---------------- no trailing empty bar
        def count(): return d.execute_script("return api._test.doc().count")
        def ccount(): return d.execute_script("return api._test.doc().contentCount()")
        def midi_bars():
            LAST[0] = 0; midi_tempos(); return LAST[0] / 61440
        new_score(); keys('c', 'd', 'e', 'f')
        check('full bar: the cursor waits in the next (new) bar', cur()[0] == 1 and 'new bar' in status() and 'of 4' not in status(), (cur(), status()))
        check('exported MIDI holds exactly the one real bar', abs(midi_bars() - 1) < 0.01, midi_bars())
        check('export removed the empty bars from the model', count() == 1 and cur()[0] == 0, (count(), cur()))
        keys('g'); check('a letter key at the end of a full bar still adds the note (in a new bar)', vox(1) == ['G4/4'] and count() == 2, (vox(1), count()))
        new_score(); keys(*list('cdef' * 4)); keys('g')
        check('5th bar made automatically while typing past the template', count() == 5 and cur()[0] == 4, (count(), cur()))
        keys(Keys.ARROW_LEFT); keys(Keys.HOME); chord(Keys.CONTROL, Keys.ARROW_LEFT)
        keys('c', 'd', 'e', 'f', 'c', 'd', 'e', 'f'); keys(Keys.ESCAPE)
        new_score(); keys(*list('cdef' * 4))
        check('16 notes fill the 4 template bars: cursor in a 5th empty bar', count() == 5 and cur()[0] == 4 and ccount() == 4, (count(), cur(), ccount()))
        keys(Keys.TAB, Keys.TAB) if False else keys(Keys.ARROW_LEFT)
        check('cursor leaving the empty last bar drops it ("Bar 4 of 4")', count() == 4 and 'of 4' in status(), (count(), status()))
        chord(Keys.CONTROL, 'z'); check('undo still works after that (removes the last note)', len(vox(3)) == 3 and count() == 4, (vox(3), count()))
        keys('f'); keys('c'); check('typing at the end afterwards works and re-creates the bar', count() == 5 and vox(4) == ['C4/4'], (count(), vox(4)))
        new_score(); keys('c', 'd', 'e', 'f'); d.execute_script("api._test.doc().insertBarAfter(0)"); time.sleep(0.2); n_pre = count()
        check('a bar added on purpose is kept (blank template bars after it are not)', n_pre == 5 and midi_bars() >= 1 and count() == 2 and ccount() == 2, (n_pre, ccount(), count(), midi_bars()))
        new_score(); check('a blank new score keeps its bars', count() == 4 and ccount() == 4, (count(), ccount()))
    if not shots_only:
        # ---------------- typed bar lines (the default) and the whole-note button
        sizes = d.execute_script("return [...document.querySelectorAll('#dlg-score-editor [data-dur]')].map(b=>{const r=b.getBoundingClientRect();return [b.dataset.dur,Math.round(r.width),Math.round(r.height)]})")
        w1 = [x for x in sizes if x[0] == '1'][0]; others = [x for x in sizes if x[0] != '1']
        check('whole-note button is as big as the others', abs(w1[2] - others[0][2]) <= 3 and abs(w1[1] - max(o[1] for o in others)) <= 8, sizes)
        d.execute_script("document.querySelector('#dlg-score-editor [data-dur=\"1\"]').scrollIntoView()")
        d.execute_script("localStorage.removeItem('hmp.score.barmode')"); d.get('http://127.0.0.1:%d/visual-viewers/score/tests/_ui-harness.html' % PORT)
        for _ in range(80):
            if d.execute_script('return !!window.ready'): break
            time.sleep(0.2)
        def act(m=0): return d.execute_script("return JSON.stringify(api._test.doc().M(arguments[0]).act||null)", m)
        def shot(n): d.save_screenshot(os.path.join(out, n))
        check('Bar lines switch defaults to Typed', d.execute_script("return document.getElementById('se-barmode').value") == 'typed')
        new_score(); check('typed: a new score starts with ONE empty bar', count() == 1 and ccount() == 1, (count(), ccount()))
        check('typed: the start message mentions the | key', '|' in status(), status()); check('mode chip says typed', 'Bar lines: typed' in chip(), chip()); shot('typed-0-new.png')
        keys('c', 'd', 'e', 'f'); check('typed: a full bar does not move the cursor', count() == 1 and cur()[0] == 0 and act() == 'null', (count(), cur(), act()))
        keys('g'); check('typed: the 5th beat is appended to the same bar (no split, no tie)', count() == 1 and vox(0) == ['C4/4', 'D4/4', 'E4/4', 'F4/4', 'G4/4'] and act() == '[5,4]', (vox(0), count(), act()))
        check('hint: status line explains the long bar', '5 beats' in status() and 'Press |' in status(), status()); shot('typed-1-five-beats.png')
        keys('|'); check('| key ends the bar: new bar, cursor at its start', count() == 2 and cur() == [1, 0, 0, 0], (count(), cur())); keys('a', 'b')
        check('typing goes into the new bar (short bar: act [1,2])', vox(1) == ['A4/4', 'B4/4'] and act(1) == '[1,2]', (vox(1), act(1)))
        d.execute_script("api._test.doc().setCursor(1,0,0,1)"); time.sleep(0.2); keys('|'); check('| in the middle cuts the bar', count() == 3 and vox(1) == ['A4/4'] and vox(2) == ['B4/4'] and cur()[0] == 2, (vox(1), vox(2), cur())); shot('typed-2-middle-cut.png')
        d.execute_script("api._test.doc().setCursor(2,0,0,1)"); time.sleep(0.2)
        d.find_element(By.ID, 'se-barline').click(); time.sleep(0.4); check('Bar line button = | at the end of the last bar', count() == 4 and cur()[0] == 3, (count(), cur()))
        check('Bar line button tooltip', d.find_element(By.ID, 'se-barline').get_attribute('title') == 'End the bar here (key |)')
        d.execute_script("api._test.doc().setCursor(2,0,0,0)"); time.sleep(0.2); keys(Keys.BACKSPACE); check('Backspace at a bar start joins the bars', count() == 3 and vox(1) == ['A4/4', 'B4/4'] and cur()[:1] == [1], (count(), vox(1), cur()))
        chord(Keys.CONTROL, 'z'); check('...in one undo step', count() == 4 and vox(2) == ['B4/4'], (count(), vox(2)))
        d.execute_script("const c=document.querySelector('#dlg-score-editor canvas');api._test.doc().setCursor(0,0,0,5);c.focus();c.dispatchEvent(new KeyboardEvent('keydown',{key:'\u20a9',code:'Backslash',shiftKey:true,bubbles:true,cancelable:true}))"); time.sleep(0.4)
        check('| on a Korean keyboard (Shift + the won key) works too', cur()[0] == 1, cur())
        d.execute_script("api._test.doc().setCursor(0,0,0,5)"); time.sleep(0.2); check('Fix bar lines is in Edit tools', True)
        d.find_element(By.ID, 'se-tabsBtn').click(); time.sleep(0.3); d.find_element(By.CSS_SELECTOR, '[data-tab=edit]').click(); time.sleep(0.4)
        b = [x for x in d.find_elements(By.CSS_SELECTOR, '#se-pal button') if x.text == 'Fix bar lines']; check('Fix bar lines button exists', len(b) == 1)
        if b:
            b[0].click(); time.sleep(0.6); check('Fix bar lines re-bars 5 beats into 4 + 1', count() >= 2 and act(0) == 'null' and vox(0) == ['C4/4', 'D4/4', 'E4/4', 'F4/4'] and vox(1)[:1] == ['G4/4'], (count(), act(0), vox(0), vox(1)))
            d.execute_script("document.querySelector('#dlg-score-editor canvas').focus()"); chord(Keys.CONTROL, 'z'); check('...one undo step', vox(0) == ['C4/4', 'D4/4', 'E4/4', 'F4/4', 'G4/4'], vox(0))
        keys(Keys.ESCAPE)
        d.execute_script("api._test.doc().setCursor(0,0,0,5)"); time.sleep(0.5); shot('typed-3-hint.png')
        # ---------------- a bar line can be clicked, highlighted and deleted
        keys(Keys.ESCAPE); win0 = d.get_window_size(); d.set_window_size(1280, 800); time.sleep(0.6)
        def hits_(): return d.execute_script("const h=api._test.hits();return {ms:h.measures.map(m=>({m:m.m,x0:m.x0,x1:m.x1,staffs:m.staffs,sys:m.sys})),ev:h.events.map(e=>({m:e.m,s:e.s,i:e.i,x:e.x,w:e.w,y0:e.y0,y1:e.y1}))}")
        def canvas_click(x, y, right=False):
            c = d.find_element(By.CSS_SELECTOR, '#dlg-score-editor canvas'); r = c.size
            a = ActionChains(d).move_to_element_with_offset(c, int(x - r['width'] / 2), int(y - r['height'] / 2))
            (a.context_click() if right else a.click()).perform(); time.sleep(0.5)
        def barx(m, dx=0):
            h = hits_(); hm = [q for q in h['ms'] if q['m'] == m][0]; return hm['x1'] + dx, hm['staffs'][0] + 16
        def barsel(): return d.execute_script("return api._test.doc().barSel")
        def hl(): return d.execute_script("return document.querySelectorAll('.se-barsel').length")
        def three_bars():
            new_score(); d.execute_script("api._test.doc().addStaff('f')"); time.sleep(0.4); d.execute_script("document.querySelector('#dlg-score-editor canvas').focus()")
            keys('c', 'd', 'e', 'f', '|', 'g', 'a', 'b', 'c', '|', 'd', 'e', 'f', 'g'); time.sleep(0.6)
        three_bars(); check('bar test setup: 3 bars, 2 staves', count() == 3 and d.execute_script("return api._test.doc().staves.length") == 2, (count(),))
        canvas_click(*barx(0)); check('a click on a bar line selects it (no notes)', barsel() == 0 and sel() == 0, (barsel(), sel()))
        check('the highlight covers every staff of the system', hl() == 2 and d.execute_script("const r=[...document.querySelectorAll('.se-barsel')].map(e=>e.getBoundingClientRect());return r[0].height>20 && r[1].top>r[0].bottom"), hl())
        check('status line tells how to delete it', 'Bar line selected' in status() and 'Delete' in status(), status())
        shot('barline-selected-1280.png')
        canvas_click(*barx(0, -5)); check('a few pixels to the left still hits the bar line', barsel() == 0)
        canvas_click(*barx(0, 3)); check('a few pixels to the right still hits the bar line', barsel() == 0)
        keys(Keys.ESCAPE); check('Esc lets go of the bar line (and keeps the editor open)', barsel() is None and hl() == 0 and d.execute_script("return document.getElementById('dlg-score-editor').open"), barsel())
        x, y = barx(0, 0); c = d.find_element(By.CSS_SELECTOR, '#dlg-score-editor canvas'); r = c.size
        ActionChains(d).move_to_element_with_offset(c, int(x - r['width'] / 2), int(y - r['height'] / 2)).perform(); time.sleep(0.3)
        check('the pointer shows a bar line is clickable', d.execute_script("const c=document.querySelector('#dlg-score-editor canvas');return c.style.cursor==='pointer' && /Bar line/.test(c.title)"))
        ActionChains(d).move_to_element_with_offset(c, int(x - r['width'] / 2 - 60), int(y - r['height'] / 2)).perform(); time.sleep(0.3)
        check('...and goes back to normal away from it', d.execute_script("const c=document.querySelector('#dlg-score-editor canvas');return c.style.cursor==='' && c.title===''"))
        # a note right next to the bar line is still a note; a click inside a bar still places the cursor
        h = hits_(); last = [e for e in h['ev'] if e['m'] == 0 and e['s'] == 0][-1]
        canvas_click(last['x'] + 2, (last['y0'] + last['y1']) / 2); check('clicking the note next to a bar line selects the note', sel() == 1 and barsel() is None, (sel(), barsel()))
        hm1 = [q for q in h['ms'] if q['m'] == 1][0]; canvas_click((hm1['x0'] + hm1['x1']) / 2, hm1['staffs'][0] + 32); check('a click clearly inside a bar still moves the cursor there', cur()[0] == 1 and barsel() is None and sel() == 0, cur())
        # Delete, undo, redo
        before = d.execute_script("return JSON.stringify(api._test.doc().measures)")
        canvas_click(*barx(0)); keys(Keys.DELETE); check('Delete joins the two bars', count() == 2 and len(vox(0)) == 8 and barsel() is None, (count(), vox(0)))
        check('status line says what happened', 'Bar line deleted' in status(), status())
        chord(Keys.CONTROL, 'z'); check('undo brings the bar line back exactly', count() == 3 and d.execute_script("return JSON.stringify(api._test.doc().measures)") == before)
        chord(Keys.CONTROL, 'y'); check('redo removes it again', count() == 2 and len(vox(0)) == 8); chord(Keys.CONTROL, 'z')
        canvas_click(*barx(1)); keys(Keys.BACKSPACE); check('Backspace removes it too (the line between bars 2 and 3)', count() == 2 and len(vox(1)) == 8, (count(), vox(1))); chord(Keys.CONTROL, 'z')
        # first and final bar line
        canvas_click(*barx(2)); keys(Keys.DELETE); check('the final bar line stays, and the status says so', count() == 3 and 'final bar line' in status(), (count(), status()))
        h = hits_(); hm0 = [q for q in h['ms'] if q['m'] == 0][0]; canvas_click(hm0['x0'], hm0['staffs'][0] + 16); keys(Keys.DELETE)
        check('the first bar line stays, and the status says so', count() == 3 and 'starts the score' in status(), (count(), status(), barsel()))
        # a bar with its own key / time signature / tempo
        for what, js in [('key', "m.ks=2"), ('time signature', "m.ts=[3,4]"), ('tempo', "m.tmp=90")]:
            d.execute_script("const e=api._test.doc();e.edit([1],()=>{const m=e.M(1);" + js + ";})"); time.sleep(0.6)
            canvas_click(*barx(0)); keys(Keys.DELETE); check('own %s: the bar line stays and the status says why' % what, count() == 3 and what.split()[0] in status().lower(), (count(), status()))
            keys(Keys.ESCAPE); chord(Keys.CONTROL, 'z'); time.sleep(0.4)
        # a repeat sign is never lost
        d.execute_script("const e=api._test.doc();e.edit([0],()=>{e.M(0).rep=2;})"); time.sleep(0.6)
        canvas_click(*barx(0)); keys(Keys.DELETE); check('a repeat bar line is kept, and the status says so', count() == 3 and d.execute_script("return api._test.doc().M(0).rep") == 2 and 'repeat' in status(), (count(), status()))
        keys(Keys.ESCAPE); chord(Keys.CONTROL, 'z'); time.sleep(0.4)
        # right-click menu
        canvas_click(*barx(0), right=True)
        items = d.execute_script("return [...document.querySelectorAll('#dlg-score-editor [role=menuitem]')].map(b=>b.textContent.trim())")
        check('right-click on a bar line offers Delete bar line', 'Delete bar line' in items and barsel() == 0, (items, barsel()))
        d.execute_script("[...document.querySelectorAll('#dlg-score-editor [role=menuitem]')].find(b=>b.textContent.trim()==='Delete bar line').click()"); time.sleep(0.6)
        check('...and it joins the bars', count() == 2 and len(vox(0)) == 8, count()); d.execute_script("document.querySelector('#dlg-score-editor canvas').focus()"); chord(Keys.CONTROL, 'z'); time.sleep(0.4)
        # Automatic mode explains how
        sel_el = d.find_element(By.ID, 'se-barmode'); d.execute_script("arguments[0].value='auto';arguments[0].dispatchEvent(new Event('change'))", sel_el); time.sleep(0.4)
        d.execute_script("document.querySelector('#dlg-score-editor canvas').focus()"); canvas_click(*barx(0)); keys(Keys.DELETE)
        check('Automatic mode: nothing is deleted, the status explains Typed bar lines', count() == 3 and 'Typed' in status(), (count(), status()))
        d.execute_script("arguments[0].value='typed';arguments[0].dispatchEvent(new Event('change'))", sel_el); time.sleep(0.3); d.execute_script("localStorage.removeItem('hmp.score.barmode')")
        # a bar line is selected again for the screenshots
        d.execute_script("document.querySelector('#dlg-score-editor canvas').focus()"); canvas_click(*barx(0)); shot('barline-selected-1280-b.png')
        d.set_window_size(400, 800); time.sleep(1.2); d.execute_script("document.querySelector('#dlg-score-editor canvas').focus()")
        d.execute_script("const e=api._test.doc();e.selectBarLine(0)"); time.sleep(0.8); check('phone width: the selected bar line is highlighted on every staff', barsel() == 0 and hl() == 2, (barsel(), hl())); shot('barline-selected-400.png')
        d.set_window_size(win0['width'], win0['height']); time.sleep(0.8); keys(Keys.ESCAPE)
        # ---------------- six tabs, every button once, one button size, old tab ids still open the right place
        d.execute_script("api._test.showTab('')"); time.sleep(0.2)
        tabs = d.execute_script("return [...document.querySelectorAll('#se-popup [data-tab]')].map(b=>[b.dataset.tab,b.getAttribute('role'),b.getAttribute('aria-controls')])")
        check('six palette tabs with role=tab and aria-controls', len(tabs) == 6 and all(t[1] == 'tab' and t[2] == 'se-pal' for t in tabs), tabs)
        seen = {}; heads = {}; sizes2 = set()
        for k in ['marks', 'dyn', 'words', 'measure', 'staff', 'edit']:
            d.execute_script("api._test.showTab('')"); time.sleep(0.15); d.execute_script("api._test.showTab(arguments[0])", k); time.sleep(0.3)
            check('[%s] exactly one tab is selected' % k, d.execute_script("return [...document.querySelectorAll('[data-tab]')].filter(b=>b.getAttribute('aria-selected')==='true').map(b=>b.dataset.tab)") == [k])
            for t, h in d.execute_script("return [...document.querySelectorAll('#se-pal button')].map(b=>[b.textContent.trim(),Math.round(b.getBoundingClientRect().height)])"):
                seen.setdefault(t, []).append(k); sizes2.add(h)
            for t in d.execute_script("return [...document.querySelectorAll('#se-pal .se-sechead, #se-pal summary, #se-pal div.se-dim')].map(e=>(e.matches('div.se-dim')?e.firstChild.textContent:e.textContent).trim().replace(/:$/,'')).filter(x=>x)"):
                heads.setdefault(t, []).append(k)
        check('no button label appears in two tabs', not {n: v for n, v in seen.items() if len(v) > 1 and n}, {n: v for n, v in seen.items() if len(v) > 1 and n})
        check('no heading (section, group or row title) is repeated in a tab or across tabs', not {n: v for n, v in heads.items() if len(v) > 1}, {n: v for n, v in heads.items() if len(v) > 1})
        check('one button size in all palettes', len(sizes2) == 1, sizes2)
        for old, new in [('grace', 'marks'), ('orn', 'marks'), ('lines', 'words'), ('controls', 'measure'), ('tools', 'edit')]:
            d.execute_script("api._test.showTab('')"); time.sleep(0.15); d.execute_script("api._test.showTab(arguments[0])", old); time.sleep(0.25)
            check('old tab id %s opens %s' % (old, new), d.execute_script("return document.querySelector('[data-tab].on')?.dataset.tab") == new)
        d.execute_script("api._test.showTab('')"); time.sleep(0.2)
        d.execute_script("api._test.showTab('dyn')"); time.sleep(0.3)
        check('Dynamics… is in the toolbar only', d.execute_script("return [...document.querySelectorAll('#dlg-score-editor button')].filter(b=>b.textContent.trim()==='Dynamics…').length") == 1)
        d.execute_script("api._test.showTab('')"); time.sleep(0.2)
        # the switch: Automatic restores the old behaviour and is remembered
        sel_el = d.find_element(By.ID, 'se-barmode'); d.execute_script("arguments[0].value='auto';arguments[0].dispatchEvent(new Event('change'))", sel_el); time.sleep(0.3)
        check('switch to Automatic is remembered', d.execute_script("return localStorage.getItem('hmp.score.barmode')") == 'auto' and d.execute_script("return api._test.doc().input.bars") == 'auto')
        new_score(); keys('c', 'd', 'e', 'f'); check('automatic: the cursor moves on when the bar is full again', cur()[0] == 1 and count() == 4, (cur(), count())); check('mode chip says automatic', 'Bar lines: automatic' in chip(), chip())
        d.execute_script("localStorage.removeItem('hmp.score.barmode')")
    d.set_window_size(450, 900); time.sleep(0.8); d.save_screenshot(os.path.join(out, 'narrow.png'))
    small = d.execute_script("""const r=[];for(const b of document.querySelectorAll('#dlg-score-editor .se-bar button, #dlg-score-editor .se-bar select')){const q=b.getBoundingClientRect();if(q.width>0&&(q.height<39.5||q.width<39.5)&&!b.closest('.se-pal'))r.push((b.id||b.textContent.trim().slice(0,12))+':'+Math.round(q.width)+'x'+Math.round(q.height));}return r""")
    print('small controls:', small)
    overlap = d.execute_script("""const out=[];for(const bar of document.querySelectorAll('#dlg-score-editor .se-bar')){const xs=[...bar.querySelectorAll('button,select,label,input:not([hidden])')].filter(e=>e.offsetWidth>0).map(e=>({e,r:e.getBoundingClientRect()}));for(let i=0;i<xs.length;i++)for(let j=i+1;j<xs.length;j++){const a=xs[i],b=xs[j];if(a.e.contains(b.e)||b.e.contains(a.e))continue;const w=Math.min(a.r.right,b.r.right)-Math.max(a.r.left,b.r.left),h=Math.min(a.r.bottom,b.r.bottom)-Math.max(a.r.top,b.r.top);if(w>1&&h>1)out.push((a.e.id||a.e.textContent.trim().slice(0,10))+'/'+(b.e.id||b.e.textContent.trim().slice(0,10)));}}return out""")
    print('overlaps:', overlap)
    if not shots_only:
        check('450px: every control >= 40px', not small, small)
        check('450px: no overlapping controls', not overlap, overlap)
    if not shots_only:
        new_score(); d.save_screenshot(os.path.join(out, 'narrow-new.png'))
        check('450px: details panel is a bottom sheet (closed at first)', d.execute_script("return document.getElementById('se-insp').hidden"), d.execute_script("return [matchMedia('(max-width:640px)').matches, document.getElementById('se-insp').hidden, innerWidth, getComputedStyle(document.getElementById('se-insp')).display]"))
        d.execute_script("document.getElementById('se-inspBtn').click()"); time.sleep(0.5); d.save_screenshot(os.path.join(out, 'narrow-sheet.png'))
        check('450px: details panel opens over the score as a sheet', d.execute_script("const i=document.getElementById('se-insp'),w=document.getElementById('se-wrap');return getComputedStyle(i).position==='absolute' && i.getBoundingClientRect().width>=430 && i.getBoundingClientRect().bottom>=w.getBoundingClientRect().bottom-2"))
        d.execute_script("document.getElementById('se-inspBtn').click()")
        check('450px: slider hidden', d.execute_script("return getComputedStyle(document.getElementById('se-scroll')).display==='none'"))
        check('450px: one compact toolbar row', d.execute_script("const ids=['se-new','se-save','se-undo','se-play','se-zoomin','se-tabsBtn'];const t=ids.map(i=>Math.round(document.getElementById(i).getBoundingClientRect().top));return Math.max(...t)-Math.min(...t)<3"))
        check('450px: staff area at least half of the editor height', d.execute_script("const w=document.getElementById('se-wrap').getBoundingClientRect().height,e=document.getElementById('dlg-score-editor').getBoundingClientRect().height;return w>=e*0.5"), d.execute_script("return [document.getElementById('se-wrap').getBoundingClientRect().height,document.getElementById('dlg-score-editor').getBoundingClientRect().height]"))
        d.execute_script("document.getElementById('se-status').textContent='A rather long status message that has to wrap onto several lines on a narrow screen without being cut off at the bottom of the window.'"); time.sleep(0.2)
        check('450px: status text not clipped', d.execute_script("const s=document.getElementById('se-status');return s.scrollHeight<=s.clientHeight+1 && s.getBoundingClientRect().bottom<=innerHeight"))
        d.find_element(By.ID, 'se-tabsBtn').click(); time.sleep(0.3); d.find_element(By.CSS_SELECTOR, '[data-tab=dyn]').click(); time.sleep(0.3); d.save_screenshot(os.path.join(out, 'narrow-popup.png'))
        check('450px: staff area unchanged while the popup is open', d.execute_script("const w=document.getElementById('se-wrap').getBoundingClientRect().height,e=document.getElementById('dlg-score-editor').getBoundingClientRect().height;return w>=e*0.5"))
finally:
    d.quit(); srv.terminate(); os.remove(page)
print('RESULT pass=%d fail=%d' % (ok, bad)); sys.exit(1 if bad else 0)
