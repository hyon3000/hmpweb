#!/usr/bin/env python3.12
"""Regression test: the MIDI-playback sheet is windowed, so it renders for very long / huge MIDI (headless Firefox + selenium).
Run: taskset -c 0-15 nice -n 10 python3.12 test-playback-sheet-window.py [index_dev.html]
Uses the user's own files (never copied): ~/Downloads/Test piece.mid (16 MB, 6 days long), bad+apple.mid (small) and, if present, the 44 MB
Impossible Piano file. Checks, per file: a sheet (real images, not the old "up to 24 hours and 2 GB" note) at t=0, after a seek to the middle and
near the end, each within a few seconds, that the sheet shows the part of the piece around the playhead, and that the browser's memory
(RSS of the whole process tree) does not grow with the seek position. Prints the numbers; fails on a missing sheet, a slow seek or growth."""
import functools, http.server, os, pathlib, sys, tempfile, threading, time
import psutil
from selenium import webdriver
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service

page = sys.argv[1] if len(sys.argv) > 1 else 'index_dev.html'
root = pathlib.Path(__file__).resolve().parent
DL = pathlib.Path(os.environ.get('HMP_TEST_MIDI_DIR', os.path.expanduser('~/Downloads')))
fails = []
def check(name, ok, info=''):
    print(('PASS ' if ok else 'FAIL ') + name, info, flush=True)
    if not ok: fails.append(name)

class H(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
class Q(http.server.ThreadingHTTPServer):
    def handle_error(self, *a): pass
srv = Q(('127.0.0.1', 0), functools.partial(H, directory=str(root))); threading.Thread(target=srv.serve_forever, daemon=True).start()
url = f'http://127.0.0.1:{srv.server_address[1]}/{page}'

STATE = """const r=document.getElementById('sheet-score'),row=r.querySelector('.score-zoom-row'),imgs=r.querySelectorAll('img[src^="blob:"]');
return {imgs:imgs.length,ph:r.querySelectorAll('.score-render-ph').length,start:row&&row.dataset.startTime!==undefined?parseFloat(row.dataset.startTime):null,
 text:r.textContent.slice(0,80),src:[...imgs].map(i=>i.src).join(','),dur:(document.getElementById('seek')||{}).max}"""

def run(name, path, fracs, max_first=30, max_seek=8, rss_slack=700):
    if not path.exists():
        print('SKIP', name, '(file not present)'); return
    prof = tempfile.mkdtemp(prefix='hmp-sheetwin-')
    o = Options(); o.add_argument('-headless'); o.add_argument('-profile'); o.add_argument(prof)
    d = webdriver.Firefox(options=o, service=Service(os.environ.get('GECKO', '/home/a/.cache/selenium/geckodriver/linux64/0.37.1/geckodriver')))
    d.set_script_timeout(60)
    def rss():
        p = psutil.Process(d.service.process.pid); t = 0
        for c in [p] + p.children(recursive=True):
            try: t += c.memory_info().rss
            except Exception: pass
        return t // 1048576
    def sheet_state(): return d.execute_script(STATE)
    def wait_sheet(label, limit, changed_from=None):
        t0 = time.time()
        while time.time() - t0 < limit:
            s = sheet_state()
            if s['imgs'] > 0 and not s['ph'] and (changed_from is None or s['src'] != changed_from): return time.time() - t0, s
            time.sleep(.1)
        return None, sheet_state()
    try:
        d.get(url); time.sleep(6)
        d.find_element('id', 'midi').send_keys(str(path)); time.sleep(3)
        d.find_element('id', 'play').click()
        dt, s = wait_sheet('t0', max_first)
        check(f'{name}: sheet renders at t=0', dt is not None, f'{dt and round(dt,1)}s {s["text"]!r}')
        check(f'{name}: not the old "up to 24 hours and 2 GB" note', 'up to 24 hours' not in s['text'])
        base = rss(); rows = [('t=0', round(dt or -1, 2), base)]
        dur = float(s['dur'] or 0)
        for f in fracs:
            before = sheet_state()['src']
            d.execute_script("const s=document.getElementById('seek');s.value=arguments[0]*s.max;s.dispatchEvent(new Event('input',{bubbles:true}));s.dispatchEvent(new Event('change',{bubbles:true}))", f)
            dt, s = wait_sheet(f'{f}', max_seek + 20, changed_from=before)
            time.sleep(1.5)   # let the neighbour chunk arrive and the old ones be released
            r = rss(); rows.append((f'{int(f*100)}%', None if dt is None else round(dt, 2), r))
            check(f'{name}: sheet renders after seek to {int(f*100)}% within {max_seek}s', dt is not None and dt <= max_seek, f'{dt and round(dt,1)}s')
            if dur and s['start'] is not None:
                check(f'{name}: sheet at {int(f*100)}% shows music near the playhead', abs(s['start'] - f * dur) < 300 + 0.001 * dur, f'start={s["start"]:.0f}s target={f*dur:.0f}s')
        peak = max(r[2] for r in rows)
        print(f'{name}: seek time / RSS MB ->', rows, flush=True)
        check(f'{name}: memory bounded (peak - t0 < {rss_slack} MB)', peak - base < rss_slack, f'base {base} peak {peak}')
    finally:
        d.quit()

run('bad+apple (small, full score)', DL / 'bad+apple.mid', [], max_first=20)
run('Test piece (16 MB, 6 days)', DL / 'Test piece.mid', [0.5, 0.95])
run('Impossible Piano (44 MB)', next(iter(DL.glob('Impossible Piano*.mid')), DL / 'none.mid'), [0.5, 0.95], max_first=60, max_seek=15, rss_slack=1200)
print('FAILED: ' + ', '.join(fails) if fails else 'ALL PASSED'); sys.exit(1 if fails else 0)
