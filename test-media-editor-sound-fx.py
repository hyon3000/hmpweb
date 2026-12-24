# Headless Firefox end-to-end test: the media editor's sound effects (reverb, chorus, balance, spectral EQ) really change the exported sound.
# Regression for the bug where hmp-editor-fx.js replaced HMPEditorFx, so createMediaEffects / eqBins were undefined and the effects were silently dead.
# Each case: a fresh Firefox profile, open the editor, add a synthetic stereo WAV (noise bursts + silence), set the effect through the inspector
# controls (#ed-fx-reverb, #ed-fx-chorus, #ed-fx-balance, and the "FFT EQ" graph's Hz / dB fields + "Set point"), press Export (WAV), then decode the
# downloaded WAV in Python and compare with the dry export. Usage: python3.12 test-media-editor-sound-fx.py   (needs selenium, numpy, geckodriver)
import sys, os, time, shutil, tempfile, subprocess, signal, wave, socket, glob
import numpy as np
from selenium import webdriver
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service
from selenium.webdriver.common.by import By
from selenium.webdriver.common.keys import Keys
signal.signal(signal.SIGTERM, lambda *a: sys.exit(1))
ROOT = os.path.dirname(os.path.abspath(__file__))
def free_port():
    s = socket.socket(); s.bind(('127.0.0.1', 0)); p = s.getsockname()[1]; s.close(); return p
PORT = int(os.environ.get('PORT') or 0) or free_port()
tmp = tempfile.mkdtemp(prefix='edsfx')
SR, SECS = 44100, 2.0
BURSTS = [(0.15, 0.25), (0.50, 0.60)]   # seconds: noise bursts; everything after 0.60 s is silence in the source
LAST = BURSTS[-1][1]
rng = np.random.default_rng(7)
x = np.zeros(int(SR * SECS))
for a, b in BURSTS:
    i, j = int(a * SR), int(b * SR); x[i:j] = rng.uniform(-1, 1, j - i) * 0.5 * np.hanning(j - i) ** 0.3
pcm = (x * 32767).astype('<i2')
WAV = os.path.join(tmp, 'bursts.wav')
with wave.open(WAV, 'wb') as w:
    w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR); w.writeframes(np.column_stack([pcm, pcm]).tobytes())   # L == R
bad = []
OUT_SR = [SR]
def check(c, msg):
    print(('ok   ' if c else 'FAIL ') + msg, flush=True)
    if not c: bad.append(msg)
srv = subprocess.Popen([sys.executable, '-m', 'http.server', str(PORT), '--bind', '127.0.0.1', '-d', ROOT], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
time.sleep(1.2)
GECKO = os.environ.get('GECKO', '/home/a/.cache/selenium/geckodriver/linux64/0.37.1/geckodriver')
SPY = """window.__errs=[];addEventListener('error',e=>__errs.push('error: '+e.message));addEventListener('unhandledrejection',e=>__errs.push('rejection: '+(e.reason&&e.reason.message||e.reason)));
const ce=console.error;console.error=function(){__errs.push('console.error: '+[...arguments].join(' '));return ce.apply(console,arguments)};"""

def run_case(name, setup):
    """Fresh browser + profile; returns (stereo float array, status text, page errors)."""
    prof = tempfile.mkdtemp(prefix='edsfxp'); dl = tempfile.mkdtemp(prefix='edsfxd'); d = None
    try:
        o = Options(); o.add_argument('-headless'); o.binary_location = '/usr/bin/firefox'; o.add_argument('-profile'); o.add_argument(prof)
        o.set_preference('browser.download.folderList', 2); o.set_preference('browser.download.dir', dl)
        o.set_preference('browser.download.useDownloadDir', True); o.set_preference('browser.helperApps.neverAsk.saveToDisk', 'audio/wav,audio/x-wav,application/octet-stream')
        d = webdriver.Firefox(options=o, service=Service(GECKO)); d.set_window_size(1280, 900)
        d.get('http://127.0.0.1:%d/index_dev.html' % PORT); time.sleep(3)
        d.execute_script(SPY)
        d.execute_script("hmpTools.open('media-editor')"); time.sleep(1.5)
        d.find_element(By.ID, 'ed-files').send_keys(WAV); time.sleep(3)
        check(d.execute_script("return document.getElementById('ed-format').value") == 'audio', name + ': an audio-only project exports as WAV')
        sm = d.find_element(By.CSS_SELECTOR, '#ed-audio-effects > summary'); d.execute_script("arguments[0].scrollIntoView({block:'center'})", sm); sm.click(); time.sleep(.5)   # open the "Audio effects" panel like a user
        setup(d)
        d.execute_script("document.getElementById('ed-format').value='audio'")
        d.execute_script("document.getElementById('ed-export').click()")
        status = ''
        for _ in range(240):
            time.sleep(.5)
            status = d.execute_script("return document.getElementById('ed-status').textContent")
            if status.startswith('Saved') or (status and not status.startswith(('Preparing', 'Rendering', 'Exporting', 'Decoding')) and 'Saved' not in status and _ > 6 and not d.execute_script("return !document.getElementById('ed-cancel').hidden")):
                break
        got = None
        for _ in range(40):
            f = [p for p in glob.glob(os.path.join(dl, '*.wav'))]
            if f and not glob.glob(os.path.join(dl, '*.part')): got = f[0]; break
            time.sleep(.5)
        errs = d.execute_script("return window.__errs")
        data = None
        if got:
            time.sleep(.5)
            with wave.open(got) as w:
                ch, sw, sr, n = w.getnchannels(), w.getsampwidth(), w.getframerate(), w.getnframes()
                assert sw == 2, sw
                OUT_SR[0] = sr   # the export runs at the audio context's rate (48 kHz), not the source's
                data = np.frombuffer(w.readframes(n), '<i2').reshape(-1, ch).astype(float) / 32768
        return data, status, errs
    finally:
        if d: d.quit()
        shutil.rmtree(prof, ignore_errors=True); shutil.rmtree(dl, ignore_errors=True)

def key_value(d, ident, v):   # type into a real number field, then Tab so the change event fires like for a user
    el = d.find_element(By.ID, ident)
    d.execute_script("arguments[0].scrollIntoView({block:'center'})", el)
    el.click(); el.send_keys(Keys.CONTROL, 'a'); el.send_keys(str(v)); el.send_keys(Keys.TAB); time.sleep(.5)
def fx_number(ident, v): return lambda d: key_value(d, ident, v)
def eq_points(d, pts):
    # the "FFT EQ" graph in #ed-audio-eq: its first number field is the frequency (Hz), the second the gain (dB); "Set point" adds/moves a point; "New point" is the select default
    host = d.find_element(By.ID, 'ed-audio-eq')
    for hz, db in pts:
        nums = host.find_elements(By.CSS_SELECTOR, 'input[type=number]')
        sel = host.find_element(By.CSS_SELECTOR, 'select')
        d.execute_script("arguments[0].value='-1';arguments[0].dispatchEvent(new Event('change',{bubbles:true}))", sel)
        for el, v in ((nums[0], hz), (nums[1], db)):
            d.execute_script("arguments[0].scrollIntoView({block:'center'})", el); el.click(); el.send_keys(Keys.CONTROL, 'a'); el.send_keys(str(v)); el.send_keys(Keys.TAB)
        [b for b in host.find_elements(By.TAG_NAME, 'button') if b.text == 'Set point'][0].click(); time.sleep(.3)
def eq_setup(d):
    eq_points(d, [(100, 0), (2000, 18), (8000, 18), (15000, 0)])
    n = d.execute_script("return document.querySelectorAll('#ed-audio-eq circle').length")
    check(n == 4, 'eq: the graph shows 4 points after Set point (%d)' % n)

def rms(a): return float(np.sqrt(np.mean(np.square(a)))) if len(a) else 0.0
def band(mono, lo, hi):
    sp = np.abs(np.fft.rfft(mono * np.hanning(len(mono)))) ** 2; fr = np.fft.rfftfreq(len(mono), 1 / OUT_SR[0])
    return float(sp[(fr >= lo) & (fr < hi)].sum())
def tail(a): return rms(a[int((LAST + 0.1) * OUT_SR[0]):int((SECS - 0.05) * OUT_SR[0])])   # the silent part after the last burst (0.1 s margin for the source's own end)
def common(name, res):
    data, status, errs = res
    check(data is not None, name + ': export finished and produced a WAV file (status %r)' % status)
    check(status.startswith('Saved'), name + ': status says Saved (%r)' % status)
    check(not errs, name + ': no page / console errors (%s)' % errs)
    check(data is not None and len(data) > OUT_SR[0] and data.shape[1] == 2 and np.isfinite(data).all() and rms(data) > 0.01, name + ': output decodes, 2 channels, not silent')
    return data if data is not None else np.full((2 * OUT_SR[0], 2), 1e-9)   # a failed export: the checks below then fail too, instead of crashing
try:
    dry = common('dry', run_case('dry', lambda d: None))
    dryL, dryR = dry[:, 0], dry[:, 1]
    check(np.allclose(dryL, dryR, atol=1e-3), 'dry: reference has left == right')
    check(tail(dryL) < 1e-3, 'dry: reference has a silent tail (tail rms %.5f)' % tail(dryL))
    print('dry   : tail rms %.5f  L rms %.4f  R rms %.4f  band3-6k %.4g  band100-500 %.4g' % (tail(dryL), rms(dryL), rms(dryR), band(dryL, 3000, 6000), band(dryL, 100, 500)))

    rev = common('reverb', run_case('reverb', fx_number('ed-fx-reverb', 80)))
    tr, td = tail(rev.mean(1)), tail(dryL)
    print('reverb: tail rms %.5f (dry %.5f)' % (tr, td))
    check(tr > 20 * max(td, 1e-5) and tr > 0.002, 'reverb: much more energy after the last burst than dry (%.5f vs %.5f)' % (tr, td))

    cho = common('chorus', run_case('chorus', fx_number('ed-fx-chorus', 80)))
    diff = rms(cho[:len(dry)].mean(1)[:min(len(cho), len(dry))] - dryL[:min(len(cho), len(dry))])
    lr = rms(cho[:, 0] - cho[:, 1])
    print('chorus: rms(out - dry) %.4f, rms(L - R) %.4f, dry rms %.4f' % (diff, lr, rms(dryL)))
    check(diff > 0.2 * rms(dryL), 'chorus: waveform differs clearly from dry (difference %.4f vs dry %.4f)' % (diff, rms(dryL)))

    bal = common('balance', run_case('balance', fx_number('ed-fx-balance', -100)))
    l, r = rms(bal[:, 0]), rms(bal[:, 1])
    print('balance left: L rms %.4f  R rms %.4f (dry L %.4f R %.4f)' % (l, r, rms(dryL), rms(dryR)))
    check(r < 0.02 * max(l, 1e-9) and l > 0.5 * rms(dryL), 'balance left: right channel near silence (%.5f) while left stays (%.4f)' % (r, l))

    eq = common('eq', run_case('eq', eq_setup))
    m = eq[:, 0]; n = min(len(m), len(dryL))
    b_eq, b_dry = band(m[:n], 3000, 6000), band(dryL[:n], 3000, 6000)
    lo_eq, lo_dry = band(m[:n], 100, 400), band(dryL[:n], 100, 400)
    print('eq    : band 3-6k %.4g vs dry %.4g (x%.1f, %.1f dB); band 100-400 x%.2f' % (b_eq, b_dry, b_eq / b_dry, 10 * np.log10(b_eq / b_dry), lo_eq / lo_dry))
    check(b_eq > 8 * b_dry, 'eq: +18 dB around 2-8 kHz raises the 3-6 kHz band energy (>9 dB; got %.1f dB)' % (10 * np.log10(b_eq / b_dry)))
    check(b_eq / max(b_dry, 1e-30) > 3 * lo_eq / lo_dry, 'eq: the boosted band gains much more than the low band (x%.1f vs x%.2f)' % (b_eq / b_dry, lo_eq / lo_dry))
finally:
    srv.kill(); shutil.rmtree(tmp, ignore_errors=True)
print('FAILED: %d' % len(bad) if bad else 'ALL OK'); sys.exit(1 if bad else 0)
