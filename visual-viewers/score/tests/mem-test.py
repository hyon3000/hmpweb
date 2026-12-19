# Memory flatness test of the windowed renderer: opens a huge .hmpscore in score-worker.mjs (headless Firefox), renders at many positions
# (start, middle, end, random jumps, page mode) and samples the total RSS of the Firefox process tree. Usage: python3 mem-test.py <file> [rounds] [root]
import sys, os, time, json, subprocess, tempfile, random
from selenium import webdriver
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service
src = sys.argv[1]; rounds = int(sys.argv[2]) if len(sys.argv) > 2 else 120
ROOT = os.path.abspath(sys.argv[3]) if len(sys.argv) > 3 else os.path.abspath(os.path.join(os.path.dirname(__file__), '../../..'))
HARNESS = os.environ.get('HARNESS', '/visual-viewers/score/tests/worker-test.html')
PORT = 18868
PACE = float(os.environ.get('PACE', '0'))  # seconds between renders; a pause lets the garbage collector run like in real use

# the served root cannot contain the file: serve a second tiny dir via a symlink inside /tmp
lnk = tempfile.mkdtemp(prefix='memlnk'); os.symlink(os.path.abspath(src), os.path.join(lnk, 'big.hmpscore'))
for nm in os.listdir(ROOT):
    if nm in ('visual-viewers', 'assets'): os.symlink(os.path.join(ROOT, nm), os.path.join(lnk, nm))
srv = subprocess.Popen(['taskset', '-c', '0-2', 'nice', '-n', '19', 'python3', '-m', 'http.server', str(PORT), '--bind', '127.0.0.1', '-d', lnk], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
time.sleep(1.2)
o = Options(); o.add_argument('-headless'); o.binary_location = '/usr/bin/firefox'; o.add_argument('-profile'); o.add_argument(tempfile.mkdtemp(prefix='ffp'))
svc = Service(os.environ.get('GECKO', '/home/a/.cache/selenium/geckodriver/linux64/0.37.1/geckodriver'))
d = webdriver.Firefox(options=o, service=svc)
def tree_rss(pid):
    tot = 0; todo = [pid]; seen = set()
    while todo:
        p = todo.pop()
        if p in seen: continue
        seen.add(p)
        try:
            with open('/proc/%d/statm' % p) as f: tot += int(f.read().split()[1]) * 4096
            for t in os.listdir('/proc/%d/task' % p):
                try:
                    with open('/proc/%d/task/%s/children' % (p, t)) as f: todo += [int(x) for x in f.read().split()]
                except Exception: pass
        except Exception: pass
    return tot
def ff_pid():
    return [d.service.process.pid]
def run(js):
    return d.execute_async_script("const done=arguments[arguments.length-1]; (async()=>{try{ const r=await (async()=>{" + js + "})(); done({ok:r}) }catch(e){ done({err:String(e&&e.stack||e)}) }})()")
try:
    d.set_window_size(1200, 1000)
    d.get('http://127.0.0.1:%d%s' % (PORT, HARNESS))
    for _ in range(50):
        if d.execute_script('return !!window.hwReady'): break
        time.sleep(0.2)
    gk = [p for p in ff_pid()]
    def rss():
        return sum(tree_rss(p) for p in gk) / 1048576
    run("await hw.init(1100, 900); return 1;")
    # symlinked file is served from the tmp dir through a second server
    t0 = time.time()
    r = run("const b = await (await fetch('/big.hmpscore')).blob(); return await hw.call('openFile', {file: new File([b], 'big.hmpscore')});")
    if 'err' in r: print('OPEN ERR', r['err'][:400]); raise SystemExit(1)
    n = r['ok']['count']; print('opened', n, 'measures in %.1fs' % (time.time() - t0)); time.sleep(1)
    base = rss(); print('rss after open %.0f MB' % base)
    random.seed(7); samples = [base]; t1 = time.time()
    for i in range(rounds):
        top = [0, n // 2, n - 40][i % 3] if i < 9 else random.randrange(0, n)
        r = run("const r = await hw.call('render', {top: %d, W: 1100, H: 900, dpr: 1, sp: 8}); return r.hits.events.length;" % top)
        if 'err' in r: print('ERR', r['err'][:300]); break
        if PACE: time.sleep(PACE)
        if i % 20 == 19:
            samples.append(rss())
            if i % 200 == 199 or rounds <= 700: print('round', i + 1, 'rss %.0f MB' % samples[-1])
    print('render loop %.1fs for %d renders' % (time.time() - t1, rounds))
    for p in (0, 1, 2):
        r = run("const r = await hw.call('renderPage', {page: %d, W: 794, H: 1123, dpr: 1}); return r.empty;" % p)
    samples.append(rss()); print('after pages %.0f MB' % samples[-1])
    k = max(1, len(samples) // 4); q = [max(samples[j:j + k]) for j in range(1, len(samples), k)]; print('peak per quarter of the run (MB):', [round(x) for x in q])
    print('growth first->last: %.0f MB, peak %.0f MB' % (samples[-1] - samples[1], max(samples)))
finally:
    d.quit(); srv.terminate()
