#!/usr/bin/env python3.12
"""Regression test: diff viewer (headless Firefox + selenium). Builds a scratch git repo, opens `git diff` output, checks the UI.
Run: taskset -c 0-15 nice -n 10 python3.12 test-diff-viewer.py [index_dev.html] [shotdir] [--big]
--big also opens a ~500 MB synthetic diff (20 000 files, ~3 million changed lines) and measures time / memory / frame time.
Temp files, servers and the browser profile are removed at the end."""
import functools, http.server, os, pathlib, shutil, subprocess, sys, tempfile, threading, time
from selenium import webdriver
from selenium.webdriver.common.keys import Keys
from selenium.webdriver.common.action_chains import ActionChains
from selenium.webdriver.firefox.options import Options

args = [a for a in sys.argv[1:] if not a.startswith('--')]
BIG = '--big' in sys.argv
page = args[0] if args else 'index_dev.html'
shots = pathlib.Path(args[1]) if len(args) > 1 else None
root = pathlib.Path(__file__).resolve().parent
tmp = pathlib.Path(tempfile.mkdtemp(prefix='hmp-diff-'))
fails = []
def check(name, ok, info=''):
    print(('PASS ' if ok else 'FAIL ') + name, info)
    if not ok: fails.append(name)
def sh(*c, cwd=None): return subprocess.run(c, cwd=cwd, check=True, capture_output=True, text=True).stdout

# ---- scratch repo ----
repo = tmp / 'repo'; repo.mkdir()
env = dict(os.environ, GIT_AUTHOR_NAME='T', GIT_AUTHOR_EMAIL='t@example.org', GIT_COMMITTER_NAME='T', GIT_COMMITTER_EMAIL='t@example.org')
def git(*a): return subprocess.run(['git', '-c', 'core.autocrlf=false', *a], cwd=repo, check=True, capture_output=True, text=True, env=env).stdout
git('init', '-q'); (repo / 'src').mkdir()
body = '\n'.join(f'line {i}: the quick brown fox jumps over the lazy dog' for i in range(1, 61)) + '\n'
(repo / 'src/app.js').write_text('function greet(name) {\n  return "Hello, " + name;\n}\n' + body)
(repo / 'src/space.txt').write_text('alpha\nbeta  gamma\ndelta\n')
(repo / 'README.md').write_text('# Title\n\nSome text.\n')
(repo / 'old_name.py').write_text('print(1)\nprint(2)\nprint(3)\nprint(4)\nprint(5)\n')
(repo / 'gone.txt').write_text('bye\n'); (repo / 'run.sh').write_text('#!/bin/sh\necho hi\n'); (repo / 'logo.bin').write_bytes(bytes(range(256)) * 4)
git('add', '-A'); git('commit', '-qm', 'one')
(repo / 'src/app.js').write_text('function greet(name, punct) {\n  return "Hello, " + name + punct;\n}\n' + body.replace('line 30:', 'line 30 CHANGED:'))
(repo / 'src/space.txt').write_text('alpha\nbeta gamma\ndelta\n')
(repo / 'README.md').write_text('# Title\n\nSome text.\nMore text added.\n')
sh('git', 'mv', 'old_name.py', 'new_name.py', cwd=repo) if False else git('mv', 'old_name.py', 'new_name.py')
(repo / 'gone.txt').unlink(); (repo / 'added.txt').write_text('new file\nsecond\n'); os.chmod(repo / 'run.sh', 0o755); (repo / 'logo.bin').write_bytes(bytes(range(255, -1, -1)) * 4)
git('add', '-A'); git('commit', '-qm', 'two')
diff_text = git('diff', 'HEAD~1', 'HEAD', '-M')
(tmp / 'changes.diff').write_text(diff_text)
(tmp / 'notes.txt').write_text(diff_text)               # content sniff: a .txt that is a diff
(tmp / 'plain.txt').write_text('Just some notes.\nNothing to see here.\n')
patch = git('format-patch', '-2', '--stdout', 'HEAD')
(tmp / 'one.patch').write_text(patch)

srv_dir = root
h = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(srv_dir)); h.log_message = lambda *a, **k: None
srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), h); threading.Thread(target=srv.serve_forever, daemon=True).start()
url = f'http://127.0.0.1:{srv.server_address[1]}/{page}'
prof = tempfile.mkdtemp(prefix='ffp-')
def start(width=1280, height=800):
    o = Options(); o.add_argument('-headless'); o.add_argument('-profile'); o.add_argument(prof); o.add_argument(f'--width={width}'); o.add_argument(f'--height={height}')
    return webdriver.Firefox(options=o)
d = start(); js = d.execute_script
def snap(name):
    if shots: shots.mkdir(parents=True, exist_ok=True); d.save_screenshot(str(shots / name))
def open_file(p, wait=1.0):
    d.find_element('id', 'midi').send_keys(str(p)); t0 = time.time()
    while time.time() - t0 < 30:
        if js("return !!document.querySelector('.hmpdf')"): break
        time.sleep(.3)
    time.sleep(wait)
def q(sel): return js(f"return document.querySelector({sel!r})")
def txt(sel): return js(f"const e=document.querySelector({sel!r});return e?e.textContent:null")
def cnt(sel): return js(f"return document.querySelectorAll({sel!r}).length")
def press(k, mods=None):
    a = ActionChains(d)
    if mods: a.key_down(mods)
    a.send_keys(k)
    if mods: a.key_up(mods)
    a.perform(); time.sleep(.5)
def click(sel): js(f"document.querySelector({sel!r}).click()"); time.sleep(.6)
def top_y(): return js("return __hmpDiff.docY")
try:
    d.get(url); time.sleep(4)
    open_file(tmp / 'changes.diff')
    s = txt('.hmpdf-sum') or ''
    check('summary counts', '8 files changed' in s and '+' in s, s)
    check('file list rows', cnt('.hmpdf-fr') == 8, cnt('.hmpdf-fr'))
    names = js("return [...document.querySelectorAll('.hmpdf-fr .nm')].map(e=>e.textContent).join('|')")
    check('file names listed', 'app.js' in names and 'new_name.py' in names, names)
    badges = js("return [...document.querySelectorAll('.hmpdf-fr .bg')].map(e=>e.title).join('|')")
    check('status badges', all(x in badges for x in ['Added', 'Deleted', 'Renamed', 'Modified', 'Binary']), badges)
    check('side by side by default at 1280', js("return __hmpDiff.S.mode") == 'side')
    check('side rows drawn', cnt('.hmpdf-r .h') >= 2)
    check('word-level marks exist', cnt('.hmpdf-r .w') > 0, cnt('.hmpdf-r .w'))
    snap('side-light-or-dark-1280.png')
    click('.hmpdf-seg button:first-child')
    check('unified toggle', js("return __hmpDiff.S.mode") == 'unified' and cnt('.hmpdf-r .g') >= 2)
    check('line numbers are not text', not any(c.isdigit() for c in (txt('.hmpdf-r .g') or '')))
    snap('unified-1280.png')
    check('mode remembered', 'unified' in (js("return localStorage.getItem('hmp-diff-prefs')") or ''))
    click('.hmpdf-seg button:last-child')
    # ignore whitespace: space.txt becomes a no-change file => counts drop
    before = txt('.hmpdf-sum')
    js("const l=[...document.querySelectorAll('.hmpdf-bar label')].find(x=>x.textContent.includes('Ignore'));l.querySelector('input').click()"); time.sleep(2.5)
    after = txt('.hmpdf-sum')
    check('ignore whitespace changes counts', before != after and 'recounting' not in after, f'{before} -> {after}')
    js("const l=[...document.querySelectorAll('.hmpdf-bar label')].find(x=>x.textContent.includes('Ignore'));l.querySelector('input').click()"); time.sleep(2)
    check('ignore whitespace off restores', txt('.hmpdf-sum') == before, txt('.hmpdf-sum'))
    # keyboard
    js("__hmpDiff.gotoOffset(0)"); time.sleep(.8); y0 = top_y()
    d.find_element('css selector', '.hmpdf-doc').click(); d.find_element('tag name', 'body')
    press('n'); y1 = top_y(); check('n goes to next change', y1 > y0, f'{y0}->{y1}')
    press('n'); y2 = top_y(); press('p'); y3 = top_y(); check('p goes back', y3 < y2, f'{y2}->{y3}')
    press(']'); y4 = top_y(); press('['); y5 = top_y(); check('] / [ move between files', y4 != y5, f'{y4},{y5}')
    # file list click
    js("document.querySelectorAll('.hmpdf-fr')[3].click()"); time.sleep(1); check('file click jumps', top_y() > 0, top_y())
    # copy excludes line numbers
    sel = js("""const r=document.querySelector('.hmpdf-r:not(.x)');if(!r)return '';const s=getSelection();s.removeAllRanges();const g=document.createRange();g.selectNodeContents(r);s.addRange(g);return s.toString()""")
    check('selection (copy) has no line numbers or +/- glyphs', sel != '' and not sel.strip()[:1].isdigit() and sel.strip()[:1] not in '+-\u2212', repr(sel[:40]))
    # Ctrl+F
    d.find_element('css selector', '.hmpdf-doc').click()
    press('f', Keys.CONTROL); time.sleep(.5)
    check('find bar opens', q('#hmp-docfind') is not None)
    inp = d.find_element('css selector', '#hmp-docfind input[type=text]'); inp.send_keys('CHANGED'); inp.send_keys(Keys.ENTER); time.sleep(2)
    cn = txt('#hmp-docfind .hmp-df-count') or ''
    check('Ctrl+F finds text in the whole diff', cn.strip() not in ('', '0', '0 / 0') and '/' in cn or cn.strip().startswith('1'), cn)
    check('found line is shown', js("return !!document.querySelector('.hmpdf-r.hit')"))
    press(Keys.ESCAPE)
    # themes + narrow
    snap('dark-or-light-1280-found.png')
    d.set_window_size(360, 800); time.sleep(1.5); snap('narrow-360.png')
    check('narrow defaults still usable', cnt('.hmpdf-r') > 0)
    d.set_window_size(1280, 800); time.sleep(1)
    # format-patch
    d.get(url); time.sleep(3); open_file(tmp / 'one.patch')
    check('format-patch header card', cnt('.hmpdf-card') >= 1 and 'one' in (txt('.hmpdf-card h3') or ''), txt('.hmpdf-card h3'))
    snap('mail-1280.png')
    # content sniff
    d.get(url); time.sleep(3)
    d.find_element('id', 'midi').send_keys(str(tmp / 'notes.txt')); time.sleep(4)
    bar_txt = js("return [...document.querySelectorAll('div[role=status]')].map(e=>e.textContent).join('|')")
    check('content sniff bar for .txt diff', 'looks like a diff' in bar_txt, bar_txt)
    snap('sniff-bar.png')
    js("[...document.querySelectorAll('div[role=status] button')].find(b=>b.textContent.includes('View as changes')).click()"); time.sleep(3)
    check('View as changes switches to diff', q('.hmpdf') is not None)
    d.get(url); time.sleep(3)
    d.find_element('id', 'midi').send_keys(str(tmp / 'plain.txt')); time.sleep(3)
    check('no bar for plain text', 'looks like a diff' not in (js("return [...document.querySelectorAll('div[role=status]')].map(e=>e.textContent).join('|')") or ''))

    if BIG:
        import re
        big = tmp / 'big.diff'
        subprocess.run([sys.executable, str(root / 'visual-viewers/diff/tests/gen-big-diff.py'), str(big), '20000', '500'], check=True)
        print('big diff MB', round(big.stat().st_size / 1e6))
        def mem():
            out = subprocess.run(['ps', '-eo', 'pid=,ppid='], capture_output=True, text=True).stdout.split(); kids = {}
            for i in range(0, len(out), 2): kids.setdefault(int(out[i + 1]), []).append(int(out[i]))
            pids = [d.service.process.pid]; i = 0
            while i < len(pids): pids += kids.get(pids[i], []); i += 1
            rss = 0
            for p in pids:
                try:
                    for l in open(f'/proc/{p}/smaps_rollup'):
                        if l.startswith('Rss:'): rss += int(l.split()[1])
                except Exception: pass
            return rss / 1024
        d.get(url); time.sleep(4); m0 = mem(); t0 = time.time(); peak = m0
        d.find_element('id', 'midi').send_keys(str(big))
        while time.time() - t0 < 120 and not js("return !!document.querySelector('.hmpdf-sum .a')"): time.sleep(.05)
        t_first = time.time() - t0; print('time to first summary s', round(t_first, 2))
        check('big: summary within seconds', t_first < 10, round(t_first, 2))
        while time.time() - t0 < 900 and js("return /reading/i.test(document.querySelector('.hmpdf-sum').textContent)"): peak = max(peak, mem()); time.sleep(.5)
        print('indexed in s', round(time.time() - t0, 1), txt('.hmpdf-sum'), 'peak RSS growth MB', round(peak - m0))
        check('big: files counted', '20,000 files' in (txt('.hmpdf-sum') or ''), txt('.hmpdf-sum'))
        res = d.execute_async_script("""const cb=arguments[arguments.length-1];new Promise(res=>{const doc=document.querySelector('.hmpdf-doc');const t=[];let last=performance.now(),n=0;const tot=doc.scrollHeight;function step(){const now=performance.now();t.push(now-last);last=now;doc.scrollTop+=Math.max(300,tot/400);if(++n<150)requestAnimationFrame(step);else res(t)}requestAnimationFrame(step)}).then(cb)""")
        res.sort(); p95 = res[int(len(res) * .95)]; print('frame ms p50/p95/max', round(res[len(res) // 2], 1), round(p95, 1), round(res[-1], 1))
        check('big: frame time < 50 ms (p95)', p95 < 50, round(p95, 1))
        m2 = mem(); peak = max(peak, m2); print('RSS growth after scrolling MB', round(m2 - m0), 'peak', round(peak - m0))
        check('big: RSS growth < 200 MB', peak - m0 < 200, round(peak - m0))
        snap('big-scrolled.png')
        d.find_element('css selector', '.hmpdf-doc').click(); press(Keys.END); time.sleep(2); check('big: End shows rows', cnt('.hmpdf-r') > 0)
finally:
    try: d.quit()
    except Exception: pass
    srv.shutdown(); shutil.rmtree(prof, ignore_errors=True); shutil.rmtree(tmp, ignore_errors=True)
print('\nFAILED: ' + ', '.join(fails) if fails else '\nall passed'); sys.exit(1 if fails else 0)
