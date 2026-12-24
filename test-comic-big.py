#!/usr/bin/env python3.12
"""Comic (CB7) whose solid run is over the unpacked limit: it is unpacked as a stream to disk files and the pages show from there.
The limit is lowered through the app's own module instance (setMaxUnpackedForTests), so a small generated fixture takes the big path.
Run: taskset -c 0-15 nice -n 10 python3.12 test-comic-big.py [--real MiB] [--shots DIR]
Checks: first and last page show, flipping works, temp files exist while open and are gone after close, no console errors,
a full disk gives a friendly message. --real N also builds a CB7 with an N MiB solid run (py7zr) and prints the browser's RSS."""
import functools, http.server, os, pathlib, re, shutil, sys, tempfile, threading, time
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent / 'visual-viewers' / 'ebook' / 'tests'))
import make_fixtures as fx
from selenium import webdriver
from selenium.webdriver.common.by import By
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service

args = sys.argv[1:]
shots = pathlib.Path(args[args.index('--shots') + 1]) if '--shots' in args else None
real = int(args[args.index('--real') + 1]) if '--real' in args else 0
root = pathlib.Path(__file__).resolve().parent
tmp = pathlib.Path(tempfile.mkdtemp(prefix='hmp-cbig-'))
fails = []
def check(name, ok, info=''):
    print(('PASS ' if ok else 'FAIL ') + name, info, flush=True)
    if not ok: fails.append(name)
if shots: shots.mkdir(parents=True, exist_ok=True)
class Q(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a, **k): pass
    def handle(self):
        try: super().handle()
        except (BrokenPipeError, ConnectionResetError): pass
srv = http.server.ThreadingHTTPServer(('127.0.0.1', int(os.environ.get('PORT', 0))), functools.partial(Q, directory=str(root))); threading.Thread(target=srv.serve_forever, daemon=True).start()
url = f'http://127.0.0.1:{srv.server_address[1]}/index_dev.html'
prof = tempfile.mkdtemp(prefix='ffp-cbig-'); d = None
def rss():
    import psutil
    r = psutil.Process(d.service.process.pid); return sum(p.memory_info().rss for p in [r] + r.children(recursive=True)) // 1048576
def wait(cond, t=20, step=.2):
    end = time.time() + t
    while time.time() < end:
        try:
            v = cond()
            if v: return v
        except Exception: pass
        time.sleep(step)
    return None
def temp_files():
    return d.execute_async_script("""const cb=arguments[arguments.length-1];(async()=>{try{const r=await navigator.storage.getDirectory();let n=0;const t=await r.getDirectoryHandle('hmp-temp-v1').catch(()=>null);if(t)for await(const [k] of t.entries())n++;cb(n)}catch(e){cb(-1)}})()""")
try:
    fx_dir = tmp / 'fx'; fx_dir.mkdir()
    cb7 = str(fx_dir / 'big.cb7')
    from PIL import Image
    import io
    def noisy(i):  # an incompressible picture over 4 MiB: such a page goes to a disk file (smaller ones stay in memory)
        b = io.BytesIO(); Image.frombytes('RGB', (1500, 1000), os.urandom(4500000)).save(b, 'PNG', compress_level=0); return b.getvalue()
    files = [('comic/page%d.png' % i, noisy(i) if i in (1, 2, 12) else fx.comic_page(i)) for i in range(1, 13)]
    files.append(('ComicInfo.xml', b'<?xml version="1.0"?><ComicInfo><Title>The Tester</Title><Series>Test Series</Series><Number>7</Number></ComicInfo>'))
    fx.make_7z(cb7, files)
    o = Options(); o.add_argument('-headless'); o.add_argument('-profile'); o.add_argument(prof); o.add_argument('--width=1280'); o.add_argument('--height=800')
    d = webdriver.Firefox(options=o, service=Service(os.environ.get('GECKO', '/home/a/.cache/selenium/geckodriver/linux64/0.37.1/geckodriver'))); js = d.execute_script; d.set_script_timeout(300)
    d.get(url); time.sleep(2); wait(lambda: js('return document.readyState')=='complete' and js('return !!window.crossOriginIsolated'), 15); time.sleep(3)  # the page may reload once for cross-origin isolation
    # the app's own module instances: same ?v tags as the importing files
    tag = re.search(r"common\.mjs\?v=(\w+)", (root / 'visual-viewers/archive/open.mjs').read_text()).group(1)
    js("window.__errs=[];addEventListener('error',e=>__errs.push(String(e.message)));addEventListener('unhandledrejection',e=>__errs.push('rej '+(e.reason&&e.reason.message||e.reason)));const ce=console.error;console.error=(...a)=>{__errs.push('console '+a.join(' '));ce.apply(console,a)}")
    def set_limit(n):  # runs as a module script of the page itself (an import() made by the webdriver sandbox would be a second module instance)
        js("window.__lim=null;const s=document.createElement('script');s.type='module';s.textContent=\"import('/visual-viewers/archive/common.mjs?v=%s').then(m=>{m.setMaxUnpackedForTests(\"+arguments[0]+\");window.__lim=m.MAX_UNPACKED})\";document.head.append(s)" % tag, n)
        return wait(lambda: js("return window.__lim"), 10)
    check('limit lowered in the app module instance', set_limit(2000) == 2000)
    def open_comic(path):
        d.find_element(By.ID, 'midi').send_keys(str(path))
        ok = wait(lambda: js("return !!document.querySelector('.hmpcmx, .hmpbk-notice')"), 40)
        js("const p=document.getElementById('playlist');if(p&&p.open)p.close()"); return ok
    def close_doc():
        js("document.getElementById('stop')?.click();const p=document.getElementById('playlist');if(p&&p.open)p.close()"); time.sleep(1)
    def st(): return js("const r=document.querySelector('.hmpcmx');return (r&&r.parentElement.hmpBook&&r.parentElement.hmpBook.state)||null")
    def page_ok(): return wait(lambda: js("const i=document.querySelector('.hmpcmx-page');return !!i&&i.naturalWidth>0"), 40)
    check('no temp files before', temp_files() == 0, str(temp_files()))
    # the ComicInfo.xml read unpacks the big run while the comic opens: a status box shows the share done, and is gone once the reader shows
    js("window.__unp=[];new MutationObserver(rs=>{for(const r of rs)for(const n of r.addedNodes)if(n.nodeType===1&&n.getAttribute('role')==='status'&&/Unpacking this big comic/.test(n.textContent))__unp.push(n.textContent)}).observe(document.body,{childList:true,subtree:true})")
    check('big CB7 opens', open_comic(cb7) and (st() or {}).get('pages') == 12, str(st()))
    check('opening: "Unpacking this big comic… N%" was shown', bool(js("return window.__unp.length")), str(js("return window.__unp")))
    check('opening: the status box is gone once the reader shows', js("return [...document.querySelectorAll('[role=status]')].filter(n=>!n.closest('.hmpcmx')&&/Unpacking this big comic/.test(n.textContent)).length") == 0)
    check('first page shows', page_ok() is not None)
    check('the page comes from a disk file (blob URL)', js("return document.querySelector('.hmpcmx-page').src.startsWith('blob:')"))
    check('temp files exist while open', temp_files() > 0, str(temp_files()))
    if shots: d.save_screenshot(str(shots / 'comic-big-first.png'))
    js("document.querySelector('.hmpcmx').parentElement.hmpBook.go(11)"); time.sleep(1)
    check('last page shows', st()['page'] == 11 and page_ok() is not None, str(st()))
    d.find_element(By.XPATH, "//div[contains(@class,'hmpcmx-bar')]/button[contains(text(),'Prev')]").click(); time.sleep(.6)
    check('Prev flips back', st()['page'] == 10 and page_ok() is not None, str(st()))
    d.find_element(By.XPATH, "//div[contains(@class,'hmpcmx-bar')]/button[contains(text(),'Next')]").click(); time.sleep(.6)
    check('Next flips forward', st()['page'] == 11, str(st()))
    check('ComicInfo title read from the big run', 'Test Series #7 The Tester' in js("return document.querySelector('.hmpcmx-title').textContent"))
    close_doc()
    check('temp files gone after close', wait(lambda: temp_files() == 0, 10) is not None, str(temp_files()))
    # a full disk: friendly message, no raw error
    js("window.__est=navigator.storage.estimate.bind(navigator.storage);navigator.storage.estimate=async()=>({quota:1e6,usage:0})")
    open_comic(cb7); time.sleep(3)
    txt = js("return document.body.innerText")
    check('not enough disk: a friendly note, no raw code', ('free space' in txt) and 'no-disk' not in txt, txt[-200:].replace('\n', ' '))
    js("navigator.storage.estimate=window.__est"); close_doc()
    check('temp files gone after the failed open', wait(lambda: temp_files() == 0, 10) is not None, str(temp_files()))
    # small comics are unchanged: with the normal limit nothing goes to disk
    set_limit(512*1024*1024)
    open_comic(cb7); page_ok(); check('small comic: opens, no temp file', (st() or {}).get('pages') == 12 and temp_files() == 0, f'{st()} {temp_files()}'); close_doc()
    errs = js("return window.__errs")
    check('no console errors', not errs, str(errs)[:300])
    if real:
        import py7zr, random
        big = tmp / 'real.cb7'; t0 = time.time(); page = fx.comic_page(1, 600, 900)
        rnd = random.Random(1)
        with py7zr.SevenZipFile(str(big), 'w', filters=[{'id': py7zr.FILTER_LZMA2, 'preset': 0, 'dict_size': 1 << 20}]) as z:
            for i in range(1, 9): z.writestr(fx.comic_page(i, 120, 160), 'p%02d.png' % i)
            pad = tmp / 'pad.bin'
            with open(pad, 'wb') as f:
                for _ in range(real // 8): f.write(bytes(rnd.getrandbits(8) for _ in range(1 << 16)) * 128)  # 8 MiB blocks, compress well
            z.write(str(pad), 'zz-filler/pad.bin'); z.writestr(b'<ComicInfo><Title>Real</Title></ComicInfo>', 'ComicInfo.xml')
        print(f'real fixture {real} MiB made in {time.time() - t0:.0f}s, file {big.stat().st_size >> 20} MiB', flush=True)
        set_limit(512*1024*1024)
        time.sleep(2); idle = rss(); peak = [idle]; run = [True]
        def sampler():
            while run[0]: peak[0] = max(peak[0], rss()); time.sleep(.2)
        threading.Thread(target=sampler, daemon=True).start()
        t0 = time.time(); ok = open_comic(big); got = page_ok(); print(f'real: first page after {time.time() - t0:.0f}s', flush=True)
        check('real big CB7: first page shows', ok and got is not None, str(st()))
        js("document.querySelector('.hmpcmx').parentElement.hmpBook.go(7)"); time.sleep(1)
        check('real big CB7: the 650 MiB run was unpacked to a disk file', temp_files() > 0, str(temp_files()))
        check('real big CB7: later page shows', st()['page'] == 7 and page_ok() is not None, str(st()))
        if shots: d.save_screenshot(str(shots / 'comic-big-real.png'))
        run[0] = False; time.sleep(.5); print(f'RSS idle {idle} MiB, peak {peak[0]} MiB, peak-idle {peak[0] - idle} MiB', flush=True)
        check('real: RSS growth under 400 MiB', peak[0] - idle < 400, str(peak[0] - idle)); close_doc()
        check('real: temp files gone after close', wait(lambda: temp_files() == 0, 15) is not None)
finally:
    try:
        if d: d.quit()
    except Exception: pass
    srv.shutdown(); shutil.rmtree(prof, ignore_errors=True); shutil.rmtree(tmp, ignore_errors=True)
print('FAILED: ' + ', '.join(fails) if fails else 'ALL PASS'); sys.exit(1 if fails else 0)
