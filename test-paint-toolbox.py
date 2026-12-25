#!/usr/bin/env python3.12
"""Headless Firefox test of Paint's Advanced toolbox with tool groups (like Photoshop) at 1280x800 and at 390 px (phone width,
browser zoom): every tool is reachable (its slot is on screen, or it is in the flyout of its group's slot); the colours, the
swap button and quick mask are fully visible with no scrolling; a right-click, holding the slot and a click on the corner
mark open the flyout; a tool picked from a flyout is chosen and shown in the slot (also at the next start); the tools' keys
still work and Shift+key goes round a group; a feature tool added while Paint is open lands in its group's flyout.
Run: taskset -c 0-15 nice -n 10 python3.12 test-paint-toolbox.py [index_dev.html]
PAINT_SHOTS=/some/folder keeps the screenshots (toolbox and an open flyout at both widths)."""
import functools, http.server, json, os, pathlib, shutil, signal, sys, tempfile, threading, time, traceback
from selenium import webdriver
from selenium.webdriver.common.by import By
from selenium.webdriver.common.keys import Keys
from selenium.webdriver.common.action_chains import ActionChains
from selenium.webdriver.common.actions.action_builder import ActionBuilder
from selenium.webdriver.common.actions.pointer_input import PointerInput
from selenium.webdriver.common.actions import interaction
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service

signal.signal(signal.SIGTERM, lambda *a: sys.exit(1))
page = sys.argv[1] if len(sys.argv) > 1 else 'index_dev.html'
root = pathlib.Path(__file__).resolve().parent
tmp = pathlib.Path(tempfile.mkdtemp(prefix='hmp-paint-toolbox-'))
keep = os.environ.get('PAINT_SHOTS'); shots = pathlib.Path(keep) if keep else tmp / 'shots'; shots.mkdir(parents=True, exist_ok=True)
GECKO = '/home/a/.cache/selenium/geckodriver/linux64/0.37.1/geckodriver'
fails, passes, SHOT_LIST = [], [], []
def check(name, ok, info=''):
    print(('PASS ' if ok else 'FAIL ') + name, info if not ok or os.environ.get('PAINT_VERBOSE') else '', flush=True)
    (passes if ok else fails).append(name); return ok

class Q(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a, **k): pass
    def handle(self):
        try: super().handle()
        except (BrokenPipeError, ConnectionResetError): pass
srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Q, directory=str(root))); threading.Thread(target=srv.serve_forever, daemon=True).start()
url = f'http://127.0.0.1:{srv.server_address[1]}/{page}'
d = None; prof = None
def js(s, *a): return d.execute_script(s, *a)
def quit_():
    global d, prof
    if d:
        try: d.quit()
        except Exception: pass
        d = None
    if prof: shutil.rmtree(prof, ignore_errors=True); prof = None
def launch(w, h):
    """Firefox at w x h css px. Headless Firefox is never narrower than 450 px: for phones the browser zoom makes the css viewport w px wide."""
    global d, prof
    quit_()
    z = 450 / w if w < 450 else None
    ww, hh = (450, round(h * z)) if z else (w, h)
    o = Options(); o.add_argument('-headless'); prof = tempfile.mkdtemp(prefix='ffp-paint-toolbox-'); o.add_argument('-profile'); o.add_argument(prof)
    o.add_argument(f'--width={ww}'); o.add_argument(f'--height={hh}')
    d = webdriver.Firefox(options=o, service=Service(GECKO)); d.set_window_size(ww, hh); d.get(url); time.sleep(3)
    if z:
        d.set_context('chrome'); d.execute_script("gBrowser.selectedBrowser.browsingContext.fullZoom=arguments[0]", z); d.set_context('content'); time.sleep(1)
        ih = d.execute_script('return innerHeight')
        if ih < h: d.set_window_size(ww, hh + round((h - ih) * z)); time.sleep(.6)
    js("""window.__errs=[];addEventListener('error',e=>__errs.push('error: '+e.message+' @'+(e.filename||'')+':'+e.lineno));
      addEventListener('unhandledrejection',e=>__errs.push('rejection: '+String(e.reason&&(e.reason.stack||e.reason.message)||e.reason)));
      const ce=console.error;console.error=(...a)=>{__errs.push('console.error: '+a.map(x=>x&&x.stack||String(x)).join(' '));ce(...a)};""")
def wait(cond, t=20, step=.25):
    end = time.time() + t
    while time.time() < end:
        try:
            if cond(): return True
        except Exception: pass
        time.sleep(step)
    return False
def shot(name, what):
    p = shots / f'{name}.png'; d.save_screenshot(str(p)); SHOT_LIST.append((str(p), what))
def section(name):
    class S:
        def __enter__(self): print(f'--- {name}', flush=True)
        def __exit__(self, et, ev, tb):
            if et:
                check(f'{name}: ran without a test error', False, ''.join(traceback.format_exception_only(et, ev)).strip()[:600])
                try: shot('error-' + name.replace(' ', '-')[:30], 'state when this part failed: ' + name)
                except Exception: pass
            return True
    return S()

# Paint's own tools (paint-shell.mjs TOOLBOX); the features add theirs (app.ext.toolSpecs)
BUILTIN = ['move', 'select-rect', 'select-ellipse', 'select-free', 'select-poly', 'wand', 'crop', 'heal', 'brush', 'pencil', 'clone', 'eraser', 'fill', 'gradient',
           'blur', 'sharpen', 'smudge', 'dodge', 'burn', 'sponge', 'pen', 'text', 'line', 'curve', 'shape', 'hand']
HELPERS = r"""
window.__T = window.__T || {}; const T = window.__T;
T.tb = () => document.querySelector('#dlg-paint .pt-toolbox');
T.screen = () => ({ left: 0, top: 0, right: document.documentElement.clientWidth, bottom: innerHeight });
T.clip = (a, b) => ({ left: Math.max(a.left, b.left), top: Math.max(a.top, b.top), right: Math.min(a.right, b.right), bottom: Math.min(a.bottom, b.bottom) });
T.inside = (el, r) => { const q = el.getBoundingClientRect(); return q.width > 0 && q.height > 0 && q.left >= r.left - 0.5 && q.right <= r.right + 0.5 && q.top >= r.top - 0.5 && q.bottom <= r.bottom + 0.5; };
// the element is what is under point (fx, fy) of its box (0..1)
T.hitAt = (el, fx = .5, fy = .5) => { const q = el.getBoundingClientRect(), e = document.elementFromPoint(q.left + q.width * fx, q.top + q.height * fy); return !!e && (e === el || el.contains(e)); };
T.slots = () => [...document.querySelectorAll('#dlg-paint .pt-toolbox .pt-slot')];
T.slot = g => T.slots().find(b => b.dataset.group === g);
T.slotOf = id => T.slots().find(b => b.dataset.tool === id);
T.fly = () => [...document.querySelectorAll('#dlg-paint .pt-flyout')].find(m => m.isConnected) || null;
T.flyItems = () => { const m = T.fly(); return m ? [...m.querySelectorAll('.pt-mi:not([disabled])')].map(b => b.querySelector('.pt-mlabel').textContent.replace(/^\S+\u2002/, '')) : null; };
T.name = id => (T.app.ext.tool(id)?.name) || null;
// the toolbox as a person sees it
T.report = () => {
  const tb = T.tb(), view = T.clip(tb.getBoundingClientRect(), T.screen()), cs = getComputedStyle(tb);
  const r = { scrolls: tb.scrollHeight > tb.clientHeight + 1, cols: cs.gridTemplateColumns.split(' ').length, width: Math.round(tb.getBoundingClientRect().width), lost: [], slots: T.slots().length, marks: [] };
  for (const b of T.slots()) if (!(T.inside(b, view) && T.hitAt(b, .4, .4))) r.lost.push(b.dataset.tool);
  const el = s => tb.querySelector(s);
  r.parts = { 'colour 1': [el('.pt-tb-fg'), .5, .5], 'colour 2': [el('.pt-tb-bg'), .8, .8], swap: [el('.pt-tb-swap'), .5, .5], 'quick mask': [el('.pt-qm'), .5, .5] };
  for (const [k, [e, fx, fy]] of Object.entries(r.parts)) r.parts[k] = !!e && T.inside(e, view) && T.hitAt(e, fx, fy);
  for (const b of T.slots()) { const m = b.querySelector('.pt-tmark'); if (m) r.marks.push([b.dataset.group, T.inside(m, b.getBoundingClientRect())]); }
  return r;
};
"""
def install():
    js(HELPERS)
    ok = d.execute_async_script("const done = arguments[arguments.length - 1]; hmpPaint.open().then(a => { window.__T.app = a && a.app; done(!!(a && a.app)); }, e => done(String(e)))")
    js("__T.app.setAdvanced(true)"); time.sleep(.8)
    js("__T.app.newImage(800, 600, [255,255,255,255])"); wait(lambda: not js("return __T.app.working"), 10); time.sleep(.3)
    return ok
def escape(): ActionChains(d).send_keys(Keys.ESCAPE).perform(); time.sleep(.2)
def keys(*k): ActionChains(d).send_keys(*k).perform(); time.sleep(.15)
def shift_key(ch):
    ActionChains(d).key_down(Keys.SHIFT).send_keys(ch).key_up(Keys.SHIFT).perform(); time.sleep(.15)
def slot_el(group): return d.execute_script("return __T.slot(arguments[0])", group)
def right_click(el): ActionChains(d).context_click(el).perform(); time.sleep(.3)
def tool(): return js('return __T.app.toolId')
def hold(el, secs=.8):
    r = js("const q=arguments[0].getBoundingClientRect(); return [q.left+q.width*.4, q.top+q.height*.4]", el)
    ab = ActionBuilder(d, mouse=PointerInput(interaction.POINTER_MOUSE, 'mouse')); pa = ab.pointer_action
    pa.move_to_location(int(r[0]), int(r[1])); pa.pointer_down(button=0); pa.pause(secs); pa.pointer_up(button=0); ab.perform(); time.sleep(.3)
def click_at(x, y):
    ab = ActionBuilder(d, mouse=PointerInput(interaction.POINTER_MOUSE, 'mouse')); pa = ab.pointer_action
    pa.move_to_location(int(x), int(y)); pa.pointer_down(button=0); pa.pointer_up(button=0); ab.perform(); time.sleep(.3)

def run_width(W, H, tag):
    launch(W, H)
    with section(f'{tag}: open'):
        check(f'{tag}: Paint opens with the test hooks', install() is True)
        js("__T.app.setTool('brush')"); time.sleep(.3)
    with section(f'{tag}: everything on screen'):
        r = js('return __T.report()')
        print(f"  {tag}: {r['slots']} slots in {r['cols']} column(s), toolbox {r['width']} px wide", flush=True)
        check(f'{tag}: the toolbox does not scroll', not r['scrolls'])
        check(f'{tag}: every slot is fully on screen', not r['lost'], str(r['lost']))
        check(f'{tag}: colour 1, colour 2, swap and quick mask are fully visible', all(r['parts'].values()), str(r['parts']))
        check(f'{tag}: the corner marks are inside their slots', r['marks'] and all(ok for _, ok in r['marks']), str(r['marks']))
        check(f'{tag}: groups make the toolbox short (at most 22 slots)', r['slots'] <= 22, str(r['slots']))
        shot(f'toolbox-{tag}', f'Advanced toolbox at {tag} px')
    with section(f'{tag}: every tool is reachable'):
        expect = set(BUILTIN) | set(js("return __T.app.ext.toolSpecs.map(t => t.id)"))
        slots = js("return __T.slots().map(b => [b.dataset.group, b.dataset.tool, !!b.querySelector('.pt-tmark')])")
        reach, problems = {t for _, t, _ in slots}, []
        for g, shown, mark in slots:
            if not mark: continue
            right_click(slot_el(g))
            items = js('return __T.flyItems()')
            if not items: problems.append(f'{g}: no flyout'); continue
            fly_ok = js("const m=__T.fly(); return __T.inside(m, __T.screen()) && m.scrollHeight <= m.clientHeight + 1")
            if not fly_ok: problems.append(f'{g}: the flyout is not fully on screen')
            # the names the flyout shows, matched to the group's tools by their names in Paint
            want = js("const s=__T.app.shell.toolSlots().find(x => x.group === arguments[0]); return s.tools.map(([id]) => [id, __T.app.shell.toolName(id)])", g)
            for tid, nm in want:
                if nm in items: reach.add(tid)
                else: problems.append(f'{g}: "{nm}" ({tid}) is not in the flyout {items}')
            escape()
            if js('return !!__T.fly()'): problems.append(f'{g}: Escape did not close the flyout')
        check(f'{tag}: every grouped slot has a flyout with its tools, fully on screen', not problems, '\n    ' + '\n    '.join(problems[:12]))
        check(f'{tag}: every tool is visible or in its group\'s flyout', not (expect - reach), str(sorted(expect - reach)))
    with section(f'{tag}: picking from a flyout'):
        right_click(slot_el('lasso'))
        if W >= 1000: shot(f'toolbox-{tag}-flyout', 'the Lasso flyout open (right-click)')
        else: shot(f'toolbox-{tag}-flyout', 'the Lasso flyout open at phone width (right-click)')
        item = js("return [...document.querySelectorAll('#dlg-paint .pt-flyout .pt-mi')].find(b => b.textContent.includes('Magnetic lasso'))")
        check(f'{tag}: the Lasso flyout lists the Magnetic lasso', bool(item))
        if item:
            item.click(); time.sleep(.3)
            check(f'{tag}: a tool picked from the flyout is chosen', tool() == 'magnetic-lasso', str(tool()))
            check(f'{tag}:   the flyout closes and the slot now shows it', not js('return !!__T.fly()') and js("const b=__T.slot('lasso'); return b.dataset.tool==='magnetic-lasso' && b.classList.contains('on') && b.textContent.includes('🧲')"))
            check(f'{tag}:   and Paint remembers it for the next start', js("return JSON.parse(localStorage.getItem('hmp-paint-prefs')||'{}').toolSlots?.lasso") == 'magnetic-lasso')
        js("__T.app.focusCanvas()"); keys('l')
        check(f'{tag}: L still chooses the Lasso', tool() == 'select-free', str(tool()))
        shift_key('L'); a = tool(); shift_key('L'); b = tool(); shift_key('L'); c = tool()
        check(f'{tag}: Shift+L goes round the lasso group', [a, b, c] == ['select-poly', 'magnetic-lasso', 'select-free'], str([a, b, c]))
        js("__T.app.setTool('brush')"); time.sleep(.1); js("__T.app.focusCanvas()")
        shift_key('M'); a = tool(); shift_key('M'); b = tool()
        check(f'{tag}: Shift+M from another tool goes to the next marquee tool, then back', [a, b] == ['select-ellipse', 'select-rect'], str([a, b]))
        keys('m'); check(f'{tag}: M alone chooses the rectangle as before', tool() == 'select-rect', str(tool()))
        ActionChains(d).key_down(Keys.ALT).send_keys('r').key_up(Keys.ALT).perform(); time.sleep(.2)
        check(f'{tag}: Alt+R chooses the Measure tool from inside the eyedropper flyout', tool() == 'measure', str(tool()))
        check(f'{tag}:   and its slot shows it', js("return __T.slot('eyedropper').dataset.tool") == 'measure')
        keys('i'); check(f'{tag}: I chooses the colour picker again', tool() == 'picker' and js("return __T.slot('eyedropper').dataset.tool") == 'picker', str(tool()))
        js("__T.app.setTool('brush')"); time.sleep(.2)
    with section(f'{tag}: hold and the corner mark'):
        b = slot_el('brush'); hold(b)
        check(f'{tag}: holding a slot opens its flyout and keeps the tool', js('return !!__T.fly()') and tool() == 'brush', f"{js('return !!__T.fly()')} {tool()}")
        check(f'{tag}:   it lists Brush and Pencil with their keys', js("const m=__T.fly(); return !!m && [...m.querySelectorAll('.pt-mi')].some(x => x.textContent.includes('Pencil') && x.querySelector('.pt-mkey').textContent === 'N')"))
        escape()
        m = js("const r=__T.slot('marquee').querySelector('.pt-tmark').getBoundingClientRect(); return [r.left + r.width*.6, r.top + r.height*.6]")
        click_at(*m)
        check(f'{tag}: a click on the corner mark opens the flyout', js('return !!__T.fly()') and tool() == 'brush', f"{js('return !!__T.fly()')} {tool()}")
        escape()
        js("__T.slot('marquee').click()"); time.sleep(.2)
        check(f'{tag}: a click on the slot chooses its tool', tool() == 'select-rect', str(tool()))
    with section(f'{tag}: a feature tool added while Paint is open'):
        n0 = js('return __T.slots().length')
        js("""__T.app.ext.add({ id: 'test.grouped', setup(p) { p.addTool({ id: 'test-eraser', name: 'Test eraser', icon: '⌧', group: 'eraser', after: 'eraser', create: () => ({ down() {}, move() {}, up() {} }) }); } });""")
        time.sleep(.3)
        check(f'{tag}: it joins its group (no new slot)', js('return __T.slots().length') == n0, f"{js('return __T.slots().length')} {n0}")
        right_click(slot_el('eraser'))
        items = js('return __T.flyItems()') or []
        check(f'{tag}: it is in the Eraser flyout', 'Test eraser' in items and 'Eraser' in items, str(items))
        it = js("return [...document.querySelectorAll('#dlg-paint .pt-flyout .pt-mi')].find(b => b.textContent.includes('Test eraser'))")
        if it: it.click(); time.sleep(.3)
        check(f'{tag}:   and can be chosen from there', tool() == 'test-eraser' and js("return __T.slot('eraser').dataset.tool") == 'test-eraser', str(tool()))
        r = js('return __T.report()')
        check(f'{tag}: everything still fits', not r['scrolls'] and not r['lost'] and all(r['parts'].values()), str(r))
        js("__T.app.setTool('brush')")
    with section(f'{tag}: short window'):
        # a short window (a phone on its side): more columns, still no scrolling
        if W >= 1000:
            d.set_window_size(W, 560); time.sleep(1)
            r = js('return __T.report()')
            check(f'{tag}: at 560 px high the toolbox takes more columns and still fits', not r['scrolls'] and not r['lost'] and all(r['parts'].values()) and r['cols'] >= 2, str(r))
            shot(f'toolbox-{tag}-short', 'Advanced toolbox in a window 560 px high')
            d.set_window_size(W, H); time.sleep(1)
    errs = js('return __errs') or []
    check(f'{tag}: no page errors', not errs, str(errs[:6]))

try:
    run_width(1280, 800, '1280')
    run_width(390, 844, '390')
finally:
    try: quit_()
    finally:
        srv.shutdown()
        print('\nScreenshots:', flush=True)
        for p, what in SHOT_LIST: print(' ', p, '-', what)
        shutil.rmtree(tmp, ignore_errors=True) # this run's own folder, by its exact path (PAINT_SHOTS keeps the screenshots elsewhere)
print(f'\n{len(passes)} passed, {len(fails)} failed')
if fails: print('FAILED:', *fails, sep='\n  ')
sys.exit(1 if fails else 0)
