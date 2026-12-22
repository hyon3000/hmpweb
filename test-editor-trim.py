# Headless Firefox regression test: media-editor timeline trim handles (left edge trims, only the body moves the clip).
# Usage: python3 test-editor-trim.py [screenshot_dir]   (needs selenium + geckodriver; serves the project on a local port)
import sys, os, time, shutil, tempfile, subprocess, struct, math, zlib
from selenium import webdriver
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service
from selenium.webdriver.common.by import By
from selenium.webdriver.common.action_chains import ActionChains
ROOT = os.path.dirname(os.path.abspath(__file__)); PORT = 18914
OUT = sys.argv[1] if len(sys.argv) > 1 else None
if OUT: os.makedirs(OUT, exist_ok=True)
tmp = tempfile.mkdtemp(prefix='edtrim')
n = 8000 * 4; pcm = b''.join(struct.pack('<h', int(8000 * math.sin(i * 0.05))) for i in range(n))
WAV = os.path.join(tmp, 'tone.wav')
open(WAV, 'wb').write(b'RIFF' + struct.pack('<I', 36 + len(pcm)) + b'WAVEfmt ' + struct.pack('<IHHIIHH', 16, 1, 1, 8000, 16000, 2, 16) + b'data' + struct.pack('<I', len(pcm)) + pcm)
def chunk(t, b): return struct.pack('>I', len(b)) + t + b + struct.pack('>I', zlib.crc32(t + b) & 0xffffffff)
PNG = os.path.join(tmp, 'pic.png')
open(PNG, 'wb').write(b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', 32, 32, 8, 2, 0, 0, 0)) + chunk(b'IDAT', zlib.compress(b''.join(b'\x00' + bytes([200, 50, 50] * 32) for _ in range(32)))) + chunk(b'IEND', b''))
srv = subprocess.Popen(['python3', '-m', 'http.server', str(PORT), '--bind', '127.0.0.1', '-d', ROOT], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); time.sleep(1.2)
def launch(w, h):  # a fresh profile per scenario: the editor restores the previous project from browser storage
    global d, prof
    prof = tempfile.mkdtemp(prefix='edff'); o = Options(); o.add_argument('-headless'); o.binary_location = '/usr/bin/firefox'; o.add_argument('-profile'); o.add_argument(prof)
    d = webdriver.Firefox(options=o, service=Service(os.environ.get('GECKO', '/home/a/.cache/selenium/geckodriver/linux64/0.37.1/geckodriver')))
    d.set_window_size(w, h)
d = prof = None
bad = []
def check(c, msg):
    print(('ok   ' if c else 'FAIL ') + msg, flush=True)
    if not c: bad.append(msg)
def state():  # (start, in, out) of the selected clip from the inspector
    return d.execute_script("const g=i=>+document.getElementById(i).value;return [g('ed-start'),g('ed-in'),g('ed-out')]")
def setv(i, v):
    d.execute_script("const e=document.getElementById(arguments[0]);e.value=arguments[1];e.dispatchEvent(new Event('change',{bubbles:true}))", i, v); time.sleep(.3)
def click(i): d.execute_script("document.getElementById(arguments[0]).click()", i); time.sleep(.4)
def fresh(path, start=1):
    d.get('http://127.0.0.1:%d/index_dev.html' % PORT); time.sleep(3)
    d.execute_script("hmpTools.open('media-editor')"); time.sleep(1.5)
    d.find_element(By.ID, 'ed-files').send_keys(path); time.sleep(2.5)
    setv('ed-start', start)
def target(kind):
    sel = '.ed-clip-move' if kind == 'body' else '.ed-trim[data-ed-trim=%s]' % kind
    el = d.find_element(By.CSS_SELECTOR, sel)
    d.execute_script("arguments[0].scrollIntoView({block:'center'})", el); time.sleep(.2)
    return el
def drag(kind, dx, shot=None):
    el = target(kind)
    if dx == 'max': dx = int(d.execute_script('return innerWidth') - el.rect['x'] - el.rect['width'] / 2 - 3)
    a = ActionChains(d).move_to_element(el).click_and_hold().move_by_offset(dx, 0); a.perform(); time.sleep(.4)
    mid = d.execute_script("""const b=document.querySelector('.ed-clip-bar'),q=b.getBoundingClientRect(),c=b.querySelector(':scope > canvas');
      return {box:[q.left,q.right],art:c?[c.getBoundingClientRect().left,c.getBoundingClientRect().right]:null}""")
    if shot and OUT: d.save_screenshot(os.path.join(OUT, shot))
    ActionChains(d).release().perform(); time.sleep(.4)
    return mid
close = lambda a, b, t=0.02: abs(a - b) <= t
def scenario(name, size, path, prep=None, reverse=False):
    print('==', name, size)
    launch(*size)
    try: run(name, path, prep, reverse)
    finally: d.quit(); shutil.rmtree(prof, ignore_errors=True)
def run(name, path, prep, reverse):
    fresh(path)
    if prep: prep()
    s0 = state(); end0 = s0[0] + s0[2] - s0[1]
    mid = drag('left', 60, 'trim-left-%s.png' % name); s1 = state(); end1 = s1[0] + s1[2] - s1[1]
    check(s1[0] > s0[0] + 0.1, name + ': left drag moves the left edge right (start %.3f -> %.3f)' % (s0[0], s1[0]))
    check(close(end1, end0), name + ': left drag keeps the right edge fixed (end %.3f -> %.3f)' % (end0, end1))
    if reverse: check(close(s1[1], s0[1]) and s1[2] < s0[2] - 0.1, name + ': reversed: source end trimmed, source start kept (%s -> %s)' % (s0, s1))
    else: check(close(s1[1] - s0[1], s1[0] - s0[0]), name + ': content under the edge stays put (in moved with start; %s -> %s)' % (s0, s1))
    if mid['art']: check(mid['art'][0] >= mid['box'][0] - 1.5 and mid['art'][1] <= mid['box'][1] + 1.5, name + ': waveform stays inside the clip bar while dragging (box %s art %s)' % (mid['box'], mid['art']))
    s0 = s1; end0 = end1
    drag('right', -40); s1 = state(); end1 = s1[0] + s1[2] - s1[1]
    check(close(s1[0], s0[0]) and end1 < end0 - 0.1, name + ': right drag trims the right edge only (%s -> %s)' % (s0, s1))
    if not reverse: check(close(s1[1], s0[1]), name + ': right drag keeps the source start')
    s0 = s1
    drag('body', 50); s1 = state()
    check(s1[0] > s0[0] + 0.1 and close(s1[1], s0[1]) and close(s1[2], s0[2]), name + ': body drag moves the clip, source range unchanged (%s -> %s)' % (s0, s1))
    # left drag into the beginning of the clip must clamp, never move the start past the end
    drag('left', 'max'); s2 = state()
    check(s2[2] - s2[1] >= 0.005, name + ': left drag past the clip end keeps a positive length (%s)' % s2)
def fade():
    setv('ed-fade-in', 0.5); click('ed-fade-apply')
def rev(): click('ed-reverse')
try:
    for size in ((1280, 800), (360, 640)):
        scenario('wav-%d' % size[0], size, WAV)
        if size[0] == 1280:
            scenario('wav-reversed', size, WAV, rev, reverse=True)
            scenario('wav-fade', size, WAV, fade)
            scenario('image', size, PNG)
finally:
    srv.kill(); shutil.rmtree(tmp, ignore_errors=True)
print('FAILED: %d' % len(bad) if bad else 'ALL OK'); sys.exit(1 if bad else 0)
