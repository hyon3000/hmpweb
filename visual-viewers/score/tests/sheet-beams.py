# Regression: eighth notes played slightly short (gate 7/8) must still be beamed in the MIDI sheet view.
# Generates a small MIDI, opens it in headless Firefox (fresh profile), screenshots the sheet and counts beam bars.
# Extra case: 16th notes with a 16th rest between them inside one beat must stay in one beam group (rest-bridged beams).
# Usage: python3 sheet-beams.py [page.html] [out.png]     exit code 0 = beams found. Needs selenium + geckodriver (see ff_driver.py in vendor/score-convert/tests).
import sys, os, time, struct, subprocess, tempfile, shutil
from selenium import webdriver
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service
from selenium.webdriver.common.by import By
from PIL import Image
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', '..'))
PAGE = sys.argv[1] if len(sys.argv) > 1 else 'index_dev.html'; OUT = sys.argv[2] if len(sys.argv) > 2 else None
GECKO = os.environ.get('GECKODRIVER', 'geckodriver'); PORT = int(os.environ.get('PORT', '18871'))
def vlq(n):
    b = [n & 127]; n >>= 7
    while n: b.append((n & 127) | 128); n >>= 7
    return bytes(reversed(b))
def make_midi(path, bars=4, gate=210):
    ev = b'\x00\xff\x51\x03\x07\xa1\x20'; t = 0; last = 0; pitches = [72, 74, 76, 77, 79, 77, 76, 74]
    for i in range(bars * 8):
        on = i * 240; ev += vlq(on - last) + bytes([0x90, pitches[i % 8], 90]); ev += vlq(gate) + bytes([0x80, pitches[i % 8], 0]); last = on + gate
    ev += b'\x00\xff\x2f\x00'
    open(path, 'wb').write(b'MThd' + struct.pack('>IHHH', 6, 0, 1, 480) + b'MTrk' + struct.pack('>I', len(ev)) + ev)
def make_midi_rests(path, bars=4):
    # per beat: a 16th at 0 and a 16th at +240 (a 16th rest between), gate 7/8 of a 16th; 4/4 at 120 bpm, 480 ppq
    ev = b'\x00\xff\x51\x03\x07\xa1\x20'; last = 0
    for i in range(bars * 4):
        for off, k in ((0, 72), (240, 76)):
            on = i * 480 + off; ev += vlq(on - last) + bytes([0x90, k, 90]); ev += vlq(105) + bytes([0x80, k, 0]); last = on + 105
    ev += b'\x00\xff\x2f\x00'
    open(path, 'wb').write(b'MThd' + struct.pack('>IHHH', 6, 0, 1, 480) + b'MTrk' + struct.pack('>I', len(ev)) + ev)
def beam_runs(img):
    # a beam is a dark line that runs at least 20 px sideways while changing by at most 1 px per column (noteheads are ~8 px wide, stems vertical)
    px = img.convert('L').load(); w, h = img.size; dark = lambda x, y: 0 <= x < w and 110 <= y < min(h, 520) and px[x, y] < 64; n = 0
    for y0 in range(110, min(h, 520)):
        for x0 in range(w):
            if not dark(x0, y0) or any(dark(x0 - 1, y0 + k) for k in (-1, 0, 1)): continue
            x, y = x0, y0
            while True:
                nxt = next((y + k for k in (0, 1, -1) if dark(x + 1, y + k)), None)
                if nxt is None: break
                x, y = x + 1, nxt
            if x - x0 >= 20: n += 1
    return n
tmp = tempfile.mkdtemp(prefix='sheetbeams'); prof = tempfile.mkdtemp(prefix='ffsb'); mid = os.path.join(tmp, 'short-eighths.mid'); make_midi(mid)
srv = subprocess.Popen([sys.executable, '-m', 'http.server', str(PORT), '--bind', '127.0.0.1', '-d', ROOT], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); time.sleep(1.5)
o = Options(); o.add_argument('-headless'); o.add_argument('-profile'); o.add_argument(prof)
d = webdriver.Firefox(options=o, service=Service(GECKO))
try:
    d.set_window_size(1280, 960); d.get('http://127.0.0.1:%d/%s?x=%d' % (PORT, PAGE, time.time())); time.sleep(3)
    d.find_element(By.ID, 'midi').send_keys(mid); time.sleep(9)
    results = []
    for name, maker, need in (('short-eighths', make_midi, 12), ('rest-bridged-16ths', make_midi_rests, 8)):
        if name != 'short-eighths':
            m2 = os.path.join(tmp, name + '.mid'); maker(m2); d.find_element(By.ID, 'midi').send_keys(m2); time.sleep(9)
        png = (OUT or os.path.join(tmp, 's.png')) if name == 'short-eighths' else os.path.join(tmp, name + '.png')
        if name != 'short-eighths' and OUT: png = OUT.replace('.png', '-' + name + '.png')
        d.save_screenshot(png); n = beam_runs(Image.open(png)); results.append(n >= need)
        print(name, 'beam bars found:', n, '(expected >= %d)' % need)
    sys.exit(0 if all(results) else 1)
finally:
    d.quit(); srv.terminate(); shutil.rmtree(tmp, ignore_errors=True); shutil.rmtree(prof, ignore_errors=True)
