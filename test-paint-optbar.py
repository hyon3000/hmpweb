#!/usr/bin/env python3.12
"""Headless Firefox test of Paint's tool options bar at 1280x800 and at 390 px (phone width, browser zoom).
For every tool of the toolbox, the Transform bar of a floating picture, the simple view, and a feature that adds many
options through addToolOptions: every control of the options bar is fully inside the visible bar or reachable through
"» More"; Done / Apply / Cancel / Crop stay fully visible; the bar keeps its height and the picture does not move when
More opens; More closes with Escape, with a click on the picture (which then paints nothing) and after an action.
Also the Pattern window of shapes at 390 px: full pattern names and both pattern colours on screen.
Run: taskset -c 0-15 nice -n 10 python3.12 test-paint-optbar.py [index_dev.html]
PAINT_SHOTS=/some/folder keeps the screenshots (Shapes re-edit, Text, Brush and Selection at both widths)."""
import functools, http.server, os, pathlib, shutil, signal, sys, tempfile, threading, time, traceback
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
tmp = pathlib.Path(tempfile.mkdtemp(prefix='hmp-paint-optbar-'))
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
    o = Options(); o.add_argument('-headless'); prof = tempfile.mkdtemp(prefix='ffp-paint-optbar-'); o.add_argument('-profile'); o.add_argument(prof)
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

HELPERS = r"""
window.__T = window.__T || {}; const T = window.__T;
T.bar = () => document.querySelector('#dlg-paint .pt-optbar');
T.label = el => (el.getAttribute('aria-label') || el.querySelector?.('.pt-label')?.textContent || el.textContent || el.className).trim().slice(0, 40);
T.screen = () => ({ left: 0, top: 0, right: document.documentElement.clientWidth, bottom: innerHeight });
T.clip = (a, b) => ({ left: Math.max(a.left, b.left), top: Math.max(a.top, b.top), right: Math.min(a.right, b.right), bottom: Math.min(a.bottom, b.bottom) });
T.inside = (el, r) => { const q = el.getBoundingClientRect(); return q.width > 0 && q.height > 0 && q.left >= r.left - 0.5 && q.right <= r.right + 0.5 && q.top >= r.top - 0.5 && q.bottom <= r.bottom + 0.5; };
// nothing else is drawn over the middle of the control
T.hit = el => { const q = el.getBoundingClientRect(), e = document.elementFromPoint(q.left + q.width / 2, q.top + q.height / 2); return !!e && (e === el || el.contains(e)); };
T.shown = el => !el.hidden && el.getClientRects().length > 0;
// The options bar as a person sees it: the controls fully visible in the bar, those in More, and those that cannot be reached.
T.report = () => {
  const bar = T.bar(), f = bar._fit, view = T.clip(bar.getBoundingClientRect(), T.screen());
  const ctrls = [...bar.children].filter(el => el !== f.end && el !== f.pop && !el.classList.contains('pt-optname'));
  const out = { inBar: [], lost: [], pinned: [], more: T.shown(f.more), moreOk: null, inMore: [...f.pop.children].map(T.label),
    popOpen: !f.pop.hidden, barH: Math.round(bar.getBoundingClientRect().height * 10) / 10, stage: Math.round(T.app.view.stage.getBoundingClientRect().top * 10) / 10,
    nameOk: !f.name || (T.inside(f.name, view) && T.hit(f.name)), all: ctrls.length + f.pop.children.length };
  for (const el of ctrls) { if (!T.shown(el)) continue; (T.inside(el, view) && T.hit(el) ? out.inBar : out.lost).push(T.label(el)); }
  for (const el of [...f.end.children].filter(x => x !== f.more)) out.pinned.push([T.label(el), T.inside(el, view) && T.hit(el)]);
  if (out.more) out.moreOk = T.inside(f.more, view) && T.hit(f.more);
  if (!out.more && f.pop.children.length) out.lost.push('controls in a closed More box without a More button');
  return out;
};
// The open More box: every control fully visible in it (no scrolling needed), the box inside the window and under the bar.
T.reportMore = () => {
  const bar = T.bar(), f = bar._fit; if (f.pop.hidden) return null;
  const pr = f.pop.getBoundingClientRect(), view = T.clip(pr, T.screen()), br = bar.getBoundingClientRect();
  const r = { inMore: [], lost: [], onScreen: T.inside(f.pop, T.screen()), scrolls: f.pop.scrollHeight > f.pop.clientHeight + 1, belowBar: pr.top >= br.bottom - 1,
    barH: Math.round(br.height * 10) / 10, stage: Math.round(T.app.view.stage.getBoundingClientRect().top * 10) / 10, expanded: f.more.getAttribute('aria-expanded') };
  for (const el of f.pop.children) { if (!T.shown(el)) continue; (T.inside(el, view) && T.hit(el) ? r.inMore : r.lost).push(T.label(el)); }
  // More is used only when needed: the first control in it would not fit between the last one in the bar and More / Done
  const cs = getComputedStyle(bar), gap = parseFloat(cs.columnGap) || 0, limit = br.right - (parseFloat(cs.paddingRight) || 0);
  const row = [...bar.children].filter(el => el !== f.end && el !== f.pop && T.shown(el)), last = row.length ? row[row.length - 1].getBoundingClientRect().right : br.left;
  const first = [...f.pop.children].find(T.shown);
  r.needed = !first || last + gap + first.getBoundingClientRect().width + gap + f.end.getBoundingClientRect().width > limit + 0.5;
  return r;
};
// every tool of the toolbox: the slots and the tools in their flyouts (tool groups)
T.tools = () => T.app.shell.toolSlots().flatMap(s => s.tools.map(r => r[0]));
T.popOpen = () => !T.bar()._fit.pop.hidden;
T.xy = (x, y) => { const a = T.app, r = a.view.stage.getBoundingClientRect(), p = a.view.toScreen(x, y); return [r.left + p.x, r.top + p.y]; };
"""
def gesture(pts):
    xy = [js('return __T.xy(arguments[0], arguments[1])', x, y) for x, y in pts]
    ab = ActionBuilder(d, mouse=PointerInput(interaction.POINTER_MOUSE, 'mouse')); pa = ab.pointer_action
    pa.move_to_location(int(round(xy[0][0])), int(round(xy[0][1]))); pa.pointer_down(button=0)
    for X, Y in xy[1:]: pa.move_to_location(int(round(X)), int(round(Y)))
    pa.pointer_up(button=0); ab.perform(); time.sleep(.3)
def install():
    js(HELPERS)
    ok = d.execute_async_script("const done = arguments[arguments.length - 1]; hmpPaint.open().then(a => { window.__T.app = a && a.app; done(!!(a && a.app)); }, e => done(String(e)))")
    js("__T.app.setAdvanced(true)"); time.sleep(.8)
    js("__T.app.newImage(800, 600, [255,255,255,255])"); wait(lambda: not js("return __T.app.working"), 10); time.sleep(.3)
    return ok
def more_el(): return d.find_element(By.CSS_SELECTOR, '#dlg-paint .pt-optmore')
def escape(): ActionChains(d).send_keys(Keys.ESCAPE).perform(); time.sleep(.2)

def check_bar(tag, problems, base):
    """Looks at the bar of the tool now chosen, opens More (a real click) when it is there, and closes it again with Escape."""
    r = js('return __T.report()')
    if r['lost']: problems.append(f"{tag}: not reachable in the bar {r['lost']}")
    if not r['nameOk']: problems.append(f'{tag}: the tool name is cut')
    bad = [n for n, ok in r['pinned'] if not ok]
    if bad: problems.append(f'{tag}: main button not fully visible {bad}')
    if abs(r['barH'] - base['barH']) > .5 or abs(r['stage'] - base['stage']) > .5: problems.append(f"{tag}: bar height {r['barH']} / picture top {r['stage']} changed (was {base['barH']} / {base['stage']})")
    if r['more']:
        if not r['moreOk']: problems.append(f'{tag}: the More button is not fully visible'); return r
        more_el().click(); time.sleep(.25)
        m = js('return __T.reportMore()')
        if not m: problems.append(f'{tag}: More did not open'); return r
        if m['lost'] or not m['onScreen'] or m['scrolls'] or not m['belowBar'] or m['expanded'] != 'true': problems.append(f'{tag}: More box {m}')
        if not m['inMore']: problems.append(f'{tag}: More opened an empty box')
        if not m['needed']: problems.append(f'{tag}: a control went into More although it fits in the bar')
        if abs(m['barH'] - base['barH']) > .5 or abs(m['stage'] - base['stage']) > .5: problems.append(f"{tag}: opening More moved the picture ({m['barH']} / {m['stage']})")
        escape()
        if js('return __T.popOpen()'): problems.append(f'{tag}: Escape did not close More')
    return r

def run_width(W, H, tag):
    launch(W, H)
    with section(f'{tag}: open'):
        check(f'{tag}: Paint opens with the test hooks', install() is True)
        js("__T.app.setTool('brush')"); time.sleep(.2)
        base = js('return __T.report()')
        check(f'{tag}: the options bar is one row 40 px high', abs(base['barH'] - 40) < .6, str(base['barH']))
        check(f'{tag}: the bar has no scroll bar', js("const b=__T.bar(); return getComputedStyle(b).overflowX") in ('hidden', 'clip'), js("return getComputedStyle(__T.bar()).overflowX"))
    with section(f'{tag}: every tool'):
        tools = js('return __T.tools()')
        check(f'{tag}: the toolbox lists the tools', len(tools) >= 28, str(tools))
        problems, used_more, done_seen = [], [], []
        for t in tools:
            js("__T.app.setTool(arguments[0])", t); time.sleep(.12)
            r = check_bar(t, problems, base)
            if r['more']: used_more.append(t)
            if r['pinned']: done_seen.append(t)
        check(f'{tag}: every control of every tool is fully in the bar or in More, and More shows them all', not problems, '\n    ' + '\n    '.join(problems[:20]))
        check(f'{tag}: Done / Crop stay at the right end and fully visible (text, shapes, crop)', all(x in done_seen for x in ['text', 'shape', 'line', 'curve', 'crop']), str(done_seen))
        print(f'  {tag}: tools that use More: {used_more}', flush=True)
        if W >= 1000: check(f'{tag}: at 1280 the short bars do not use More (text, pencil, selection, crop, move)', not [t for t in ['text', 'pencil', 'select-rect', 'crop', 'move', 'hand'] if t in used_more], str(used_more))
        else: check(f'{tag}: at 390 the long bars use More', 'shape' in used_more and 'text' in used_more, str(used_more))
    with section(f'{tag}: transform bar'):
        problems = []
        js("const a=__T.app; a.setTool('select-rect'); a.selectAll(); a.liftSelection({})"); time.sleep(.3)
        check(f'{tag}: a floating picture shows the Transform bar', js("return !!__T.app.float") and 'Transform' in js("return __T.bar().textContent"))
        r = check_bar('transform', problems, base)
        names = [n for n, ok in r['pinned']]
        check(f'{tag}: Apply and Cancel are pinned and fully visible', any('Apply' in n for n in names) and any('Cancel' in n for n in names) and not problems, f'{r["pinned"]} {problems}')
        js("__T.app.cancelFloat(); __T.app.deselect()"); time.sleep(.2)
    with section(f'{tag}: simple view'):
        problems = []
        js("__T.app.setAdvanced(false)"); time.sleep(.5)
        sbase = js('return __T.report()')
        for t in ['shape', 'text', 'brush', 'select-rect', 'fill', 'eraser', 'line']:
            js("__T.app.setTool(arguments[0])", t); time.sleep(.12)
            check_bar('simple ' + t, problems, sbase)
        check(f'{tag}: simple view: every control reachable, Done visible', not problems, '\n    ' + '\n    '.join(problems[:12]))
        js("__T.app.setAdvanced(true)"); time.sleep(.5)
    with section(f'{tag}: feature options'):
        # a feature that adds eight buttons to the brush through addToolOptions
        js("""const a=__T.app; window.__extra=0; a.ext.add({ id: 'test.many', setup(p) { p.addToolOptions(['brush'], ui => Array.from({ length: 8 }, (_, i) => ui.button({ label: 'Extra ' + (i + 1), title: 'Extra ' + (i + 1), run() { window.__extra = i + 1; } }))); } });
              a.setTool('brush'); a.shell.syncOptions(true);"""); time.sleep(.3)
        problems = []
        r = check_bar('brush with 8 feature buttons', problems, base)
        names = r['inBar'] + r['inMore']
        check(f'{tag}: options added by a feature are in the bar or in More', all(f'Extra {i}' in names for i in range(1, 9)) and not problems, f'{names} {problems}')
        where = 'bar' if 'Extra 8' in r['inBar'] else 'more'
        if where == 'more': more_el().click(); time.sleep(.25)
        b = d.find_element(By.CSS_SELECTOR, '#dlg-paint .pt-optbar button[title="Extra 8"]'); b.click(); time.sleep(.3)
        check(f'{tag}: a feature button works from the {where} (a real click)', js('return window.__extra') == 8, str(js('return window.__extra')))
        if where == 'more': check(f'{tag}: an action closes More', not js('return __T.popOpen()'))
        js("const a=__T.app; a.ext.toolOpts = a.ext.toolOpts.filter(o => o.feature !== 'test.many'); a.shell.syncOptions(true)"); time.sleep(.2)
    with section(f'{tag}: More box behaviour'):
        js("const a=__T.app; a.setOpt('shapeLayers', true); a.setOpt('shape', 'rect'); a.setTool('shape'); a.shell.syncOptions(true)"); time.sleep(.3)
        if js('return !__T.bar()._fit.more.hidden'):
            more_el().click(); time.sleep(.25)
            check(f'{tag}: More opens a box over the picture', js('return __T.popOpen()'))
            # a control inside the box works and the box stays open (the Size number, else the "As a new layer" box)
            ok = js("""const f=__T.bar()._fit, a=__T.app, i=[...f.pop.querySelectorAll('input.pt-num')].find(x=>x.getAttribute('aria-label')==='Size');
                     if (i) { i.value='7'; i.dispatchEvent(new Event('input',{bubbles:true})); return a.opts.shapeSize === 7 && !f.pop.hidden; }
                     const c=[...f.pop.querySelectorAll('label.pt-check')].find(x=>x.textContent.includes('As a new layer'));
                     if (!c) return 'neither Size nor As a new layer is in More: ' + [...f.pop.children].map(__T.label);
                     const was=!!a.opts.shapeLayers; c.querySelector('input').click(); const ok=!!a.opts.shapeLayers===!was && !f.pop.hidden; c.querySelector('input').click(); return ok;""")
            check(f'{tag}: a setting inside More works and keeps it open', ok is True, str(ok))
            # a click on the picture closes the box and paints nothing
            h0 = js('return __T.app.history.index')
            el = d.find_element(By.CSS_SELECTOR, '#dlg-paint .pt-stage')
            ActionChains(d).move_to_element(el).click().perform(); time.sleep(.3)
            check(f'{tag}: a click on the picture closes More and draws nothing', not js('return __T.popOpen()') and js('return __T.app.history.index') == h0 and js('return !__T.app._tool.s'), f"{js('return __T.app.history.index')} {h0}")
            more_el().click(); time.sleep(.2); js("__T.app.setTool('brush')"); time.sleep(.2)
            check(f'{tag}: choosing another tool closes More', not js('return __T.popOpen()'))
        else:
            check(f'{tag}: the Shapes bar fits, so More is not shown', js("const f=__T.bar()._fit; return f.pop.children.length===0"))
    with section(f'{tag}: screenshots'):
        sfx = '1280' if W >= 1000 else '390'
        # Shapes: a shape layer opened again (the state of D2's report), More open when it is there
        js("const a=__T.app; a.setColor('fg',[0,0,0,255]); a.setOpt('fillMode','bg'); a.setTool('shape'); a.view.fit()"); time.sleep(.3)
        gesture([(420, 60), (500, 120), (600, 180)]); js("__T.app._tool.commit()"); time.sleep(.3)
        js("const a=__T.app, l=a.doc.layers.find(x=>x.shape); a._tool.reedit(l); a.view.drawOverlay()"); time.sleep(.4)
        check(f'{tag}: a shape layer is open again for editing', js("return !!__T.app._tool.editing"))
        def shots_for(name, what):
            shot(f'optbar-{sfx}-{name}', f'{what}, More closed')
            if js('return !__T.bar()._fit.more.hidden'):
                more_el().click(); time.sleep(.3); shot(f'optbar-{sfx}-{name}-more', f'{what}, More open'); escape()
        shots_for('shapes-reedit', 'Shapes: a shape layer opened again')
        js("__T.app._tool.commit()"); time.sleep(.2)
        js("""const a=__T.app; a.setTool('text'); a._tool.open({content:'Hello', x:60, y:60, w:300, h:0, font:'Arial', size:40, bold:false, italic:false, underline:false, strike:false, align:'left', color:[0,0,0,255], bg:[255,255,255,255], opaque:false}, null)"""); time.sleep(.3)
        shots_for('text', 'Text with a text box open')
        js("__T.app._tool.cancel()"); js("__T.app.setTool('brush')"); time.sleep(.2); shots_for('brush', 'Brush')
        js("const a=__T.app; a.setTool('select-rect'); a.selectAll()"); time.sleep(.2); shots_for('select', 'Rectangular selection'); js("__T.app.deselect()")
    if W < 1000:
        with section(f'{tag}: pattern window'):
            js("__T.app.setTool('shape')"); time.sleep(.2)
            js("[...document.querySelectorAll('#dlg-paint .pt-optbar button')].find(b=>b.textContent.trim()==='Pattern…').click()")
            check(f'{tag}: the Pattern window opens', wait(lambda: js("return [...document.querySelectorAll('#dlg-paint dialog.pt-dlg')].some(x=>x.open && x.getAttribute('aria-label')==='Pattern fill for shapes')"), 8))
            time.sleep(.4)
            r = js("""const d=[...document.querySelectorAll('#dlg-paint dialog.pt-dlg')].find(x=>x.open), cells=[...d.querySelectorAll('.pt-patcell')];
                    const names=cells.map(c=>[c.title, c.querySelector('span:last-child')?.textContent||'', c.querySelector('span:last-child')]);
                    const cut=names.filter(([t,s,el])=>t!=='No pattern' && (s!==t || el.scrollWidth>el.clientWidth+1)).map(([t,s])=>t+' / '+s);
                    const cols=[...d.querySelectorAll('input[type=color]')].map(c=>{const q=c.getBoundingClientRect(), b=d.querySelector('.pt-dlg-body').getBoundingClientRect(); return [c.getAttribute('aria-label'), q.top>=b.top-1 && q.bottom<=b.bottom+1 && q.right<=innerWidth]});
                    return {cut, cols, n: cells.length}""")
            check(f'{tag}: pattern names are written in full', r['n'] >= 14 and not r['cut'], str(r['cut']))
            check(f'{tag}: both pattern colours are on screen without scrolling', len(r['cols']) == 2 and all(ok for _, ok in r['cols']), str(r['cols']))
            shot('optbar-390-pattern-window', 'Pattern window at 390 px')
            js("for (const x of document.querySelectorAll('#dlg-paint dialog.pt-dlg')) if (x.open) x.querySelector('.pt-dlg-x')?.click()")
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
        if not keep: shutil.rmtree(tmp, ignore_errors=True)
print(f'\n{len(passes)} passed, {len(fails)} failed')
if fails: print('FAILED:', *fails, sep='\n  ')
sys.exit(1 if fails else 0)
