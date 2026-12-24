# Headless Firefox test: STEP files over the memory budget open part by part (synthetic files only).
#  1 a small assembly (nothing over budget) through the normal path and through the forced split path: part count, bounding box and triangle count agree
#  2 the split model opens in the 3D viewer (screenshot)
#  3 optional: big files (BIG=50,400,1200 in MB, or BIGFILE=path): open in the viewer, peak RSS of the browser process tree minus idle, timing
# Usage: python3.12 test-huge-step.py [screenshot_dir]      (needs network once for the pinned occt-import-js CDN fallback)
import sys, os, time, tempfile, subprocess, shutil, threading, struct, json
from selenium import webdriver
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service
from selenium.webdriver.common.by import By
ROOT = os.path.dirname(os.path.abspath(__file__)); PORT = int(os.environ.get('PORT') or 0) or (lambda s: (s.bind(('127.0.0.1', 0)), s.getsockname()[1], s.close())[1])(__import__('socket').socket())
OUT = sys.argv[1] if len(sys.argv) > 1 else None
if OUT: os.makedirs(OUT, exist_ok=True)
GEN = os.path.join(ROOT, 'visual-viewers/cad-assets/tests/make-step-assembly.py')
tmp = tempfile.mkdtemp(prefix='hugestep'); BIGDIR = os.environ.get('BIGDIR') or tmp
small = os.path.join(tmp, 'assembly small.step')
subprocess.check_call([sys.executable, GEN, small, '--parts', '300'], stdout=subprocess.DEVNULL)
srv = subprocess.Popen([sys.executable, '-m', 'http.server', str(PORT), '--bind', '127.0.0.1', '-d', ROOT], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); time.sleep(1.2)
d = None; svc = None
def cleanup():   # server, browser and temp files are always released, also after a failed start or a timeout
    try:
        if d: d.quit()
    except Exception: pass
    try:
        if svc and svc.process: svc.stop()
    except Exception: pass
    srv.kill(); shutil.rmtree(tmp, ignore_errors=True)
import atexit; atexit.register(cleanup)
o = Options(); o.add_argument('-headless'); o.binary_location = '/usr/bin/firefox'; o.add_argument('-profile'); o.add_argument(tempfile.mkdtemp(prefix='stepff'))
svc = Service(os.environ.get('GECKO', '/home/a/.cache/selenium/geckodriver/linux64/0.37.1/geckodriver'))
d = webdriver.Firefox(options=o, service=svc)
bad = []; n_ok = 0
def check(c, msg):
    global n_ok
    print(('ok   ' if c else 'FAIL ') + msg, flush=True)
    if c: n_ok += 1
    else: bad.append(msg)
def tree_rss(pid):
    rows = {}
    for l in subprocess.run(['ps', '-eo', 'pid=,ppid=,rss='], capture_output=True, text=True).stdout.splitlines():
        a, b, c = l.split(); rows[int(a)] = (int(b), int(c))
    kids = {}
    for k, (pp, r) in rows.items(): kids.setdefault(pp, []).append(k)
    tot, stack = 0, [pid]
    while stack:
        p = stack.pop(); tot += rows.get(p, (0, 0))[1] * 1024; stack += kids.get(p, [])
    return tot
WORKER = """const [name, force, done] = [arguments[0], arguments[1], arguments[arguments.length-1]];
(async () => { try {
  const input = document.getElementById('hmp-test-file').files[0];
  const root = await navigator.storage.getDirectory(); const dir = await root.getDirectoryHandle('t-' + name, {create: true});
  const w = new Worker('visual-viewers/cad-assets/exchange-worker.js'); const msgs = [];
  const r = await new Promise((res, rej) => { w.onmessage = e => e.data.progress ? msgs.push(e.data.progress) : res(e.data); w.onerror = e => rej(e.message); w.postMessage({file: input, extension: 'step', dir, quality: force ? {splitStep: true} : undefined}); });
  w.terminate(); if (r.error) { done({error: r.error}); return; }
  const buf = new DataView(await r.mesh.arrayBuffer()); const n = buf.getUint32(80, true); const mn = [1e30,1e30,1e30], mx = [-1e30,-1e30,-1e30];
  for (let i = 0; i < n; i++) for (let v = 0; v < 3; v++) for (let k = 0; k < 3; k++) { const x = buf.getFloat32(84 + i*50 + 12 + v*12 + k*4, true); if (x < mn[k]) mn[k] = x; if (x > mx[k]) mx[k] = x; }
  const marker = new TextDecoder().decode(new Uint8Array(buf.buffer, 0, 12));
  await root.removeEntry('t-' + name, {recursive: true});
  done({count: r.count, parts: r.parts, mn, mx, mode: r.inputMode, marker, note: r.note || null, progress: msgs.length});
} catch (e) { done({error: String(e)}); } })();"""
try:
    d.set_window_size(1280, 800); d.get('http://127.0.0.1:%d/index_dev.html' % PORT); time.sleep(2.5)
    d.execute_script("window.__errs=[];addEventListener('error',e=>__errs.push(e.message));addEventListener('unhandledrejection',e=>__errs.push('rej '+((e.reason&&e.reason.message)||e.reason)));const i=document.createElement('input');i.type='file';i.id='hmp-test-file';i.style.cssText='position:fixed;left:0;top:0;opacity:.01;width:5px;height:5px;z-index:99999';document.body.append(i)")
    d.find_element(By.ID, 'hmp-test-file').send_keys(small)
    d.set_script_timeout(300)
    a = d.execute_async_script(WORKER, 'a', False); b = d.execute_async_script(WORKER, 'b', True)
    print('normal', a, '\nsplit ', b, flush=True)
    check('error' not in a and 'error' not in b, 'both paths return a mesh')
    if 'error' not in a and 'error' not in b:
        check(a['mode'] == 'legacy-buffer' and b['mode'] == 'split', 'normal path unchanged, forced path is the split path: %s / %s' % (a['mode'], b['mode']))
        check(a['parts'] == b['parts'] == 300, 'part count equal: %s / %s' % (a['parts'], b['parts']))
        check(abs(a['count'] - b['count']) <= max(2, a['count'] * 0.01), 'triangle count within 1%%: %s / %s' % (a['count'], b['count']))
        diag = sum((a['mx'][k] - a['mn'][k]) ** 2 for k in range(3)) ** .5
        check(all(abs(a['mn'][k] - b['mn'][k]) < diag * 1e-4 and abs(a['mx'][k] - b['mx'][k]) < diag * 1e-4 for k in range(3)), 'bounding box equal: %s %s / %s %s' % (a['mn'], a['mx'], b['mn'], b['mx']))
        check(a['marker'] == b['marker'] == 'HMPSTLCOLOR1', 'file colours kept in both paths')
    # 2: the viewer
    d.execute_script("window.hmpCadExchangeQuality={splitStep:true}")
    d.find_element(By.ID, 'midi').send_keys(small)
    ok = False
    for _ in range(120):
        time.sleep(1)
        if d.execute_script("const c=document.querySelector('canvas[data-cad-count]');return !!c&&Number(c.dataset.cadCount)>1000"): ok = True; break
    check(ok, 'split model opens in the 3D viewer: %s triangles' % d.execute_script("return document.querySelector('canvas[data-cad-count]')?.dataset.cadCount"))
    check(d.execute_script("return !/could not|failed|Error/i.test(document.body.innerText)"), 'no error text shown')
    check(d.execute_script("return window.__errs.length")==0, 'no console errors: %s' % d.execute_script("return window.__errs"))
    time.sleep(2)
    if OUT: d.save_screenshot(os.path.join(OUT, 'huge-step-small-split.png'))
    # 3: big files (not in CI)
    bigs = []
    if os.environ.get('BIGFILE'): bigs = os.environ['BIGFILE'].split(',')
    for mb in [x for x in os.environ.get('BIG', '').split(',') if x]:
        f = os.path.join(BIGDIR, 'big-%s.step' % mb); t0 = time.time()
        subprocess.check_call([sys.executable, GEN, f, '--mb', mb], stdout=subprocess.DEVNULL); print('generated %s MB in %.0fs' % (mb, time.time() - t0), flush=True); bigs.append(f)
    for f in bigs:
        d.get('http://127.0.0.1:%d/index_dev.html?x=%d' % (PORT, time.time())); time.sleep(3)
        d.execute_script("window.hmpCadExchangeQuality=" + ("{splitStep:true}" if os.path.getsize(f) < 90 * 1048576 else "undefined"))
        pid = svc.process.pid; idle = tree_rss(pid); peak = [idle]; stop = [False]
        def poll():
            while not stop[0]: peak[0] = max(peak[0], tree_rss(pid)); time.sleep(0.4)
        th = threading.Thread(target=poll); th.start(); t0 = time.time()
        d.find_element(By.ID, 'midi').send_keys(f); ok = False
        while time.time() - t0 < 3 * 3600:
            time.sleep(2)
            if int(time.time() - t0) % 20 < 2: print('  %.0fs: %s | rss %.0fMB' % (time.time() - t0, d.execute_script("return [...document.querySelectorAll('p')].map(p=>p.textContent).filter(t=>/^(Showing|Reading|Working|Loading CAD|Restoring)/.test(t)).join(' / ').slice(0,120)"), tree_rss(pid) / 1e6), flush=True)
            if d.execute_script("const c=document.querySelector('canvas[data-cad-count]');return !!c&&Number(c.dataset.cadCount)>1000"): ok = True; break
        secs = time.time() - t0
        for _ in range(180):   # the viewer draws pages after it knows the total
            if d.execute_script("return /\\b[1-9][0-9]* \\/ [0-9]+ primitives/.test(document.body.innerText)"): break
            time.sleep(1)
        stop[0] = True; th.join(); time.sleep(2)
        cnt = d.execute_script("return document.querySelector('canvas[data-cad-count]')?.dataset.cadCount")
        print('BIG %s: ok=%s open=%.0fs triangles=%s idleRSS=%.0fMB peakRSS=%.0fMB delta=%.0fMB' % (os.path.basename(f), ok, secs, cnt, idle / 1e6, peak[0] / 1e6, (peak[0] - idle) / 1e6), flush=True)
        check(ok, 'big file %s opens' % os.path.basename(f))
        if OUT:
            from selenium.webdriver import ActionChains
            c = d.find_element(By.CSS_SELECTOR, 'canvas[data-cad-count]'); time.sleep(15); ActionChains(d).double_click(c).perform(); time.sleep(8)   # double click = fit the whole model
            d.save_screenshot(os.path.join(OUT, 'huge-step-%s.png' % os.path.basename(f)))
            d.execute_script("const c=document.querySelector('canvas[data-cad-count]');const r=c.getBoundingClientRect();for(let i=0;i<6;i++)c.dispatchEvent(new WheelEvent('wheel',{deltaY:-240,clientX:r.left+r.width/2,clientY:r.top+r.height/2,bubbles:true,cancelable:true}))"); time.sleep(10)
            d.save_screenshot(os.path.join(OUT, 'huge-step-%s-zoom.png' % os.path.basename(f)))
        if not os.environ.get('KEEP') and f.startswith(BIGDIR) and os.path.basename(f).startswith('big-'): os.remove(f)
finally:
    cleanup()
print('%d ok, %d failed' % (n_ok, len(bad))); sys.exit(1 if bad else 0)
