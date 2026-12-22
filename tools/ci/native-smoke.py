#!/usr/bin/env python3
"""Smoke test of the portable Linux app: python3 tools/ci/native-smoke.py bin/hmp-web-linux-x64
Checks --version, then starts it with --no-browser (prints the URL instead of opening a window) on a free port and checks
index.html with the cross-origin isolation headers, byte ranges, and the file-type chooser endpoints (403 without the per-run token)."""
import json, os, re, socket, subprocess, sys, tempfile, time, urllib.error, urllib.request
exe = os.path.abspath(sys.argv[1]); root = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
fails = []
def check(ok, msg, info=''):
    print(('PASS ' if ok else 'FAIL ') + msg + (' ' + str(info) if info else ''), flush=True)
    if not ok: fails.append(msg)
def get(url, headers=None):
    try:
        r = urllib.request.urlopen(urllib.request.Request(url, headers=headers or {}), timeout=15); return r.status, dict(r.headers), r.read()
    except urllib.error.HTTPError as e: return e.code, dict(e.headers), e.read()
v = subprocess.run([exe, '--version'], capture_output=True, text=True, timeout=30)
check(v.returncode == 0 and re.match(r'hmp-web \d+\.\d+', v.stdout), '--version', v.stdout.strip())
s = socket.socket(); s.bind(('127.0.0.1', 0)); port = s.getsockname()[1]; s.close()
env = dict(os.environ, HMP_ROOT=root, XDG_RUNTIME_DIR=tempfile.mkdtemp(prefix='hmp-run-'), HOME=tempfile.mkdtemp(prefix='hmp-home-'))
p = subprocess.Popen([exe, '--no-browser', '--associate', '--port', str(port), '--idle', '120'], stdout=subprocess.PIPE, text=True, env=env)
try:
    url = p.stdout.readline().strip(); m = re.search(r':(\d+)/__hmp_assoc\?t=([0-9a-f]{32})$', url)
    check(bool(m) and int(m.group(1)) == port, 'server started, chooser URL printed with a token', url)
    tok = m.group(2) if m else ''
    for _ in range(50):
        try: socket.create_connection(('127.0.0.1', port), 1).close(); break
        except OSError: time.sleep(.2)
    base = f'http://127.0.0.1:{port}'
    st, h, body = get(base + '/index_dev.html'); H = {k.lower(): v for k, v in h.items()}
    check(st == 200 and b'<html' in body[:4096].lower(), 'index_dev.html served', st)
    check(H.get('cross-origin-opener-policy') == 'same-origin' and H.get('cross-origin-embedder-policy') in ('credentialless', 'require-corp'), 'COOP/COEP headers', (H.get('cross-origin-opener-policy'), H.get('cross-origin-embedder-policy')))
    st, h, body = get(base + '/index_dev.html', {'Range': 'bytes=0-99'}); check(st == 206 and len(body) == 100, 'byte range request', st)
    check(get(base + '/__hmp_assoc')[0] == 403, 'chooser page without token: 403')
    check(get(base + '/__hmp_assoc/state')[0] == 403, 'chooser state without token: 403')
    check(get(base + '/__hmp_assoc/state', {'X-HMP-Token': '0' * 32})[0] == 403, 'chooser state with a wrong token: 403')
    st, h, body = get(base + '/__hmp_assoc?t=' + tok); check(st == 200 and b'<html' in body[:4096].lower(), 'chooser page with token', st)
    st, h, body = get(base + '/__hmp_assoc/state', {'X-HMP-Token': tok})
    check(st == 200 and 'exts' in json.loads(body), 'chooser state with token (JSON with exts)', st)
    # nothing is applied: this test never changes file associations
finally:
    p.terminate()
    try: p.wait(10)
    except subprocess.TimeoutExpired: p.kill()
print('FAILED: %d' % len(fails) if fails else 'ALL OK'); sys.exit(1 if fails else 0)
