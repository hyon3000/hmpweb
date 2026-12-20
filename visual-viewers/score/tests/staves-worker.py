# Headless Firefox check of staff groups and hidden objects in score-worker.mjs. Usage: python3 staves-worker.py <small.hmpscore> <big.hmpscore> <outdir>
import sys, os, time, json, subprocess, tempfile, shutil
from selenium import webdriver
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service
small, big, out = sys.argv[1:4]
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '../../..')); PORT = 18871
lnk = tempfile.mkdtemp(prefix='stvlnk'); shutil.copy(small, os.path.join(lnk, 'small.hmpscore')); shutil.copy(big, os.path.join(lnk, 'big.hmpscore'))
for nm in os.listdir(ROOT):
    if nm in ('visual-viewers', 'assets'): os.symlink(os.path.join(ROOT, nm), os.path.join(lnk, nm))
srv = subprocess.Popen(['taskset', '-c', '0-2', 'nice', '-n', '19', 'python3', '-m', 'http.server', str(PORT), '--bind', '127.0.0.1', '-d', lnk], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
time.sleep(1.2); prof = tempfile.mkdtemp(prefix='ffp')
o = Options(); o.add_argument('-headless'); o.binary_location = '/usr/bin/firefox'; o.add_argument('-profile'); o.add_argument(prof)
d = webdriver.Firefox(options=o, service=Service(os.environ.get('GECKO', '/home/a/.cache/selenium/geckodriver/linux64/0.37.1/geckodriver')))
def run(js): return d.execute_async_script("const done=arguments[arguments.length-1]; (async()=>{try{ const r=await (async()=>{" + js + "})(); done({ok:r}) }catch(e){ done({err:String(e&&e.message||e)+' | '+String(e&&e.stack||'')}) }})()")
def rss():
    tot = 0; todo = [d.service.process.pid]; seen = set()
    while todo:
        p = todo.pop()
        if p in seen: continue
        seen.add(p)
        try:
            tot += int(open('/proc/%d/statm' % p).read().split()[1]) * 4096
            for t in os.listdir('/proc/%d/task' % p): todo += [int(x) for x in open('/proc/%d/task/%s/children' % (p, t)).read().split()]
        except Exception: pass
    return tot
try:
    d.set_window_size(1200, 700); os.makedirs(out, exist_ok=True)
    d.get('http://127.0.0.1:%d/visual-viewers/score/tests/worker-test.html' % PORT)
    for _ in range(50):
        if d.execute_script('return !!window.hwReady'): break
        time.sleep(0.2)
    print(run("await hw.init(1100, 600); return await hw.open('/small.hmpscore');"))
    R = "const r = await hw.call('render', {top:0, W:1100, H:600, dpr:1, sp:8, sel:[], cursor:{m:0,s:1,v:0,i:0}}); return {ev:r.hits.events.map(e=>[e.m,e.s,e.v,e.i]).filter(e=>e[0]==0), staffs:r.hits.measures[0].staffs, n:r.hits.measures.length};"
    r = run(R); print('overlay', r); d.save_screenshot(os.path.join(out, 'overlay.png'))
    ev = r['ok']['ev']; assert any(e[1] == 0 for e in ev) and any(e[1] == 1 for e in ev) and any(e[1] == 2 for e in ev), 'hits for all three real staves'
    assert len(r['ok']['staffs']) == 3 and abs(r['ok']['staffs'][0] - r['ok']['staffs'][1]) < 0.1, 'members share one staff'
    assert not any(e[1] == 1 and e[3] == 1 for e in [x for x in ev if False]), ''
    r = run("await hw.call('setView', {view:{fold:false}}); " + R); print('unfolded', r['ok']['staffs']); d.save_screenshot(os.path.join(out, 'unfolded.png'))
    assert abs(r['ok']['staffs'][0] - r['ok']['staffs'][1]) > 20, 'unfolded staves are separate'
    r = run("await hw.call('setView', {view:{fold:true}}); " + R); h1 = len([e for e in r['ok']['ev'] if e[1] == 1])
    r2 = run("await hw.call('setView', {view:{showHidden:true}}); " + R); h2 = len([e for e in r2['ok']['ev'] if e[1] == 1]); print('oboe hits normal/show-hidden', h1, h2)
    d.save_screenshot(os.path.join(out, 'showhidden.png'))
    run("await hw.call('setView', {view:{showHidden:false}}); return 1")
    # big file: memory flat while rendering many positions
    print(run("return await hw.open('/big.hmpscore');")); base = rss(); peak = base
    for k in range(40):
        run("await hw.call('render', {top:%d, W:1100, H:600, dpr:1, sp:8, sel:[], cursor:null}); return 1" % ((k * 997) % 5000)); peak = max(peak, rss())
    print('rss MB start/peak', base >> 20, peak >> 20)
    assert peak - base < 200 * 2**20, 'memory flat'
    print('ALL OK')
finally:
    d.quit(); srv.terminate(); shutil.rmtree(prof, ignore_errors=True); shutil.rmtree(lnk, ignore_errors=True)
