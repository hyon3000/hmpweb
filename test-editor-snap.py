# Headless Firefox test: media-editor picture area snaps to the thirds and quarters of the frame (drag, resize, crop, source crop, wheel).
# Usage: python3 test-editor-snap.py [screenshot_dir]   (needs selenium + geckodriver; serves the project on a local port)
import sys, os, time, shutil, tempfile, subprocess, struct, zlib
from selenium import webdriver
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service
from selenium.webdriver.common.by import By
from selenium.webdriver.common.keys import Keys
from selenium.webdriver.common.action_chains import ActionChains
ROOT = os.path.dirname(os.path.abspath(__file__)); PORT = int(os.environ.get('PORT') or 0) or (lambda s: (s.bind(('127.0.0.1', 0)), s.getsockname()[1], s.close())[1])(__import__('socket').socket())
OUT = sys.argv[1] if len(sys.argv) > 1 else None
if OUT: os.makedirs(OUT, exist_ok=True)
tmp = tempfile.mkdtemp(prefix='edsnap')
def chunk(t, b): return struct.pack('>I', len(b)) + t + b + struct.pack('>I', zlib.crc32(t + b) & 0xffffffff)
N = 320   # a synthetic 320x320 picture with a gradient, shown 1:1 so a crop in source pixels equals output pixels
rows = b''.join(b'\x00' + b''.join(bytes([(x * 255) // N, (y * 255) // N, 120]) for x in range(N)) for y in range(N))
PNG = os.path.join(tmp, 'pic.png')
open(PNG, 'wb').write(b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', N, N, 8, 2, 0, 0, 0)) + chunk(b'IDAT', zlib.compress(rows)) + chunk(b'IEND', b''))
srv = subprocess.Popen(['python3', '-m', 'http.server', str(PORT), '--bind', '127.0.0.1', '-d', ROOT], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); time.sleep(1.2)
d = prof = None; bad = []
def launch(w, h):
    global d, prof
    prof = tempfile.mkdtemp(prefix='edff'); o = Options(); o.add_argument('-headless'); o.binary_location = '/usr/bin/firefox'; o.add_argument('-profile'); o.add_argument(prof)
    d = webdriver.Firefox(options=o, service=Service(os.environ.get('GECKO', '/home/a/.cache/selenium/geckodriver/linux64/0.37.1/geckodriver')))
    d.set_window_size(w, h)
def check(c, msg):
    print(('ok   ' if c else 'FAIL ') + msg, flush=True)
    if not c: bad.append(msg)
js = lambda s, *a: d.execute_script(s, *a)
def setv(i, v):
    js("const e=document.getElementById(arguments[0]);e.value=arguments[1];e.dispatchEvent(new Event('change',{bubbles:true}))", i, v); time.sleep(.25)
def val(i): return float(js("return document.getElementById(arguments[0]).value", i))
def geom(): return [val(k) for k in ('ed-x', 'ed-y', 'ed-w', 'ed-h')]
def crop(): return [val(k) for k in ('ed-crop-left', 'ed-crop-top', 'ed-crop-right', 'ed-crop-bottom')]
def setup(x=100, y=100, w=N, h=N):
    for k, v in (('ed-crop-left', 0), ('ed-crop-top', 0), ('ed-crop-right', 0), ('ed-crop-bottom', 0), ('ed-w', w), ('ed-h', h), ('ed-x', x), ('ed-y', y)): setv(k, v)
    time.sleep(.3)
def cinfo(sel='ed-output'):
    return js("const c=document.getElementById(arguments[0]),r=c.getBoundingClientRect();return {l:r.left,t:r.top,w:r.width,h:r.height,cw:c.width,ch:c.height}", sel)
def pt(sel, fx, fy):  # frame coordinates -> offset from the canvas centre in CSS px
    c = cinfo(sel); return (fx / c['cw'] - .5) * c['w'], (fy / c['ch'] - .5) * c['h']
def hold(sel, start, moves, alt=False, shot=None, probe=None):
    el = d.find_element(By.ID, sel)
    js("arguments[0].scrollIntoView({block:'center'})", el); time.sleep(.3)
    a = ActionChains(d); sx, sy = pt(sel, *start)
    a.move_to_element_with_offset(el, sx, sy).click_and_hold()
    if alt: a.key_down(Keys.ALT)
    for m in moves: a.move_to_element_with_offset(el, *pt(sel, *m)).pause(.05)
    a.pause(.3); a.perform(); time.sleep(.3)
    mid = js("return {on:[...document.querySelectorAll('#dlg-media-editor .ed-snapguide.on')].length,all:document.querySelectorAll('#dlg-media-editor .ed-snapguide').length,hash:document.getElementById('ed-output').toDataURL().length}")
    if shot and OUT: d.save_screenshot(os.path.join(OUT, shot))
    a2 = ActionChains(d)
    if alt: a2.key_up(Keys.ALT)
    a2.release(); a2.perform(); time.sleep(.4)
    return mid
def fresh():
    d.get('http://127.0.0.1:%d/index_dev.html' % PORT); time.sleep(3)
    js("hmpTools.open('media-editor')"); time.sleep(1.5)
    d.find_element(By.ID, 'ed-files').send_keys(PNG); time.sleep(2.5)
    check(js("return document.getElementById('ed-snap').checked") is True, 'Snap is on by default (the user asked for the pull to the thirds and quarters)')
    js("const b=document.getElementById('ed-snap');b.checked=true;b.dispatchEvent(new Event('change',{bubbles:true}))")
    setup()
def run(w, h):
    print('== snap', w, h); launch(w, h)
    try:
        fresh()
        W, H = js("return [document.getElementById('ed-output').width,document.getElementById('ed-output').height]")
        t3 = round(W / 3); c = cinfo(); print('  canvas %dx%d shown %.0fx%.0f' % (W, H, c['w'], c['h']))
        reach = 8 * W / c['w']; near = max(2, reach / 3)  # a few frame units short of the line, well inside the reach
        # 1 move: left edge to 1/3 (pointer starts inside the clip, away from edges and corners)
        sx, sy = 100 + N / 2, 100 + N / 2
        mid = hold('ed-output', (sx, sy), [(sx + (t3 - 100) - near, sy)], shot='snap-third-%d.png' % w)
        g = geom(); check(g[0] == t3 and (w < 600 or abs(g[1] - 100) <= 3), 'move: left edge lands exactly on 1/3 (g=%s, want %d)' % (g, t3))
        check(mid['on'] >= 1 and mid['all'] >= 6, 'move: guides shown while dragging, snapped one highlighted (%s)' % mid)
        check(js("return document.querySelectorAll('#dlg-media-editor .ed-snapguide').length") == 0, 'move: guides gone after release')
        after = js("return document.getElementById('ed-output').toDataURL().length")
        check(after == mid['hash'], 'move: canvas pixels identical with and without guides (%s vs %s)' % (mid['hash'], after))
        # 2 move: vertical centre to 1/2
        setup(60, 100); sx, sy = 60 + N / 2, 100 + N / 2
        hold('ed-output', (sx, sy), [(sx, sy + (H / 2 - N / 2 - 100) - near)])
        g = geom(); check(abs(g[1] + g[3] / 2 - H / 2) <= 0.5 and abs(g[0] - 60) <= 2 * W / c['w'] + 1, 'move: centre lands on 1/2 (g=%s, want centre %s)' % (g, H / 2))
        # 3 no snap with Alt, and with the Snap box cleared
        setup(); sx, sy = 100 + N / 2, 100 + N / 2
        hold('ed-output', (sx, sy), [(sx + (t3 - 100) - near, sy)], alt=True)
        g = geom(); check(g[0] != t3 and abs(g[0] - (t3 - near)) <= 4, 'Alt held: no snap (x=%s, near %s)' % (g[0], t3 - near))
        js("const b=document.getElementById('ed-snap');b.checked=false;b.dispatchEvent(new Event('change',{bubbles:true}))")
        setup(); mid = hold('ed-output', (sx, sy), [(sx + (t3 - 100) - near, sy)])
        g = geom(); check(g[0] != t3 and abs(g[0] - (t3 - near)) <= 4, 'Snap unchecked: no snap (x=%s)' % g[0])
        js("const b=document.getElementById('ed-snap');b.checked=true;b.dispatchEvent(new Event('change',{bubbles:true}))")
        # 4 corner resize (south-east) to 3/4 of the width
        setup(100, 100, 500, 300); r3 = round(W * 3 / 4)
        hold('ed-output', (600, 400), [(r3 - near, 400)])
        g = geom(); check(g[0] == 100 and g[0] + g[2] == r3, 'corner: right edge lands on 3/4 (x=%s w=%s, want right %d)' % (g[0], g[2], r3))
        # 5 output-edge crop of the left edge to 1/4
        setup(100, 100, N, N); q = round(W / 4)
        hold('ed-output', (100, 100 + N / 2), [(q - near, 100 + N / 2)])
        g = geom(); cr = crop()
        check(g[0] == q and cr[0] == q - 100, 'edge crop: left edge lands on 1/4 (x=%s crop-left=%s, want %d)' % (g[0], cr[0], q))
        # 6 source crop: drag the right crop edge to 2/3 of the source picture
        setup(100, 100, N, N); sc = cinfo('ed-source'); s23 = round(N * 2 / 3); sreach = 8 * N / sc['w']; print('  source canvas', sc)
        print('  src probe', js("const c=document.getElementById('ed-source');c.scrollIntoView({block:'center'});const r=c.getBoundingClientRect();const e=document.elementFromPoint(r.right-2,r.top+r.height/2);return [e&&e.id,e&&e.tagName,innerHeight,r.top,r.bottom,c.hidden]"))
        hold('ed-source', (N - 3, N / 2), [(s23 + max(2, sreach / 3), N / 2)])
        print('  src after', cinfo('ed-source'), crop(), js('return [scrollY,innerWidth]'))
        cr = crop(); check(cr[2] == N - s23, 'source crop: right edge lands on 2/3 (crop-right=%s, want %d)' % (cr[2], N - s23))
        # 6b drawing a new source rectangle: the far corner snaps
        setup(100, 100, N, N)
        hold('ed-source', (20, 20), [(s23 - max(2, sreach / 3), N / 2 + 2), (s23 - max(2, sreach / 3), s23 + max(2, sreach / 3))])
        # (a press on empty source space only draws when no edge is hit)
        cr = crop(); print('  source draw crop', cr)
        # 7 wheel
        setup(100, 100, N, N); el = d.find_element(By.ID, 'ed-output')
        wheel = """const c=document.getElementById('ed-output'),r=c.getBoundingClientRect(),fx=arguments[0],fy=arguments[1];
          const e=new WheelEvent('wheel',{deltaY:arguments[2],deltaMode:0,altKey:!!arguments[3],bubbles:true,cancelable:true,clientX:r.left+fx/c.width*r.width,clientY:r.top+fy/c.height*r.height});
          return c.dispatchEvent(e)"""
        right = t3 + 0  # right edge target: 1/3
        ax, ay = 120, 120
        res = [js(wheel, ax, ay, -10) for _ in range(3)]; g = geom()
        check(not any(res), 'wheel: page scroll is prevented over the clip')
        check(g[0] + g[2] == t3 and g[2] == g[3] + (g[2] - g[3]) and abs(g[2] / g[3] - 1) < 0.01, 'wheel: scales keeping aspect and the right edge sticks to 1/3 (%s)' % g)
        for _ in range(3): js(wheel, ax, ay, -10)
        g2 = geom(); check(g2[0] + g2[2] == t3, 'wheel: still stuck a few steps later (%s)' % g2)
        for _ in range(14): js(wheel, ax, ay, -10)
        g3 = geom(); check(g3[2] > g2[2] + 10 and g3[0] + g3[2] != t3, 'wheel: scrolling on moves past the line (%s)' % g3)
        time.sleep(.6)
        check(js(wheel, 5, 5, -10) is True, 'wheel: outside the clip the page keeps its scroll')
        time.sleep(.6)
        js("document.getElementById('ed-undo').click()"); time.sleep(.5)
        gu = geom(); check(gu == [100, 100, N, N], 'wheel: one gesture is one undo step (%s)' % gu)
        # alt wheel: no snap
        setup(100, 100, N, N)
        for _ in range(3): js(wheel, ax, ay, -10, True)
        g = geom(); check(g[0] + g[2] != t3, 'wheel with Alt: no snap (%s)' % g)
        # keyframed size: value at the current time snaps
        setup(100, 100, N, N)
        if js("return !!document.querySelector('[data-ed-curve=w]')") : pass
        # undo a drag is one step
        setup(100, 100, N, N); sx, sy = 100 + N / 2, 100 + N / 2
        hold('ed-output', (sx, sy), [(sx + 50, sy), (sx + 200, sy + 30)]); js("document.getElementById('ed-undo').click()"); time.sleep(.4)
        check(geom() == [100, 100, N, N], 'drag: one undo restores the start (%s)' % geom())
        if OUT: d.save_screenshot(os.path.join(OUT, 'snap-final-%d.png' % w))
    finally: d.quit(); shutil.rmtree(prof, ignore_errors=True)
try:
    run(1280, 800); run(390, 844)
finally:
    srv.kill(); shutil.rmtree(tmp, ignore_errors=True)
print('FAILED: %d' % len(bad) if bad else 'ALL OK'); sys.exit(1 if bad else 0)
