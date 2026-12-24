#!/usr/bin/env python3.12
"""Headless Firefox: raw.githubusercontent.com answers HTTP 429 to everything; hosted engines must still load through the next source.
How the 429 is made: Firefox runs through a small local HTTPS proxy (this file). For raw.githubusercontent.com it terminates TLS with a
throw-away self-signed certificate (the profile accepts it) and answers 429 + Retry-After: 1 + CORS; every other host (jsDelivr) is tunnelled to
the real server. A proxy, not a fetch wrapper, so module workers and the service worker are affected exactly like the page.
Checks: (1) a module worker importing rhwp-loader.mjs boots the 11.8 MB rHWP wasm; (2) opening a real .hwp shows the rHWP view (not the text
fallback) with no raw error text on the page; (3) the proxy saw 429s for raw and a tunnel to jsDelivr.
SKIPs (exit 0, one SKIP line) when cdn.jsdelivr.net / raw.githubusercontent.com cannot be reached (CI without network).
Run: taskset -c 0-15 nice -n 10 python3.12 test-storage-429.py   (needs network for jsDelivr)"""
import functools, http.server, os, pathlib, select, shutil, signal, socket, socketserver, ssl, subprocess, sys, tempfile, threading, time
signal.signal(signal.SIGTERM, lambda *a: sys.exit(1))
from selenium import webdriver
from selenium.webdriver.common.by import By
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service

try: socket.create_connection(('cdn.jsdelivr.net', 443), 5).close(); socket.create_connection(('raw.githubusercontent.com', 443), 5).close()
except OSError: print('SKIP test-storage-429.py: no network to cdn.jsdelivr.net / raw.githubusercontent.com (the hosted engines are fetched for real)'); sys.exit(0)
root = pathlib.Path(__file__).resolve().parent
GECKO = '/home/a/.cache/selenium/geckodriver/linux64/0.37.1/geckodriver'
tmp = pathlib.Path(tempfile.mkdtemp(prefix='hmp-429-'))
fails = []; log = {'raw429': 0, 'tunnels': []}
def check(name, ok, info=''):
    print(('PASS ' if ok else 'FAIL ') + name, info, flush=True)
    if not ok: fails.append(name)

subprocess.run(['openssl', 'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=raw.githubusercontent.com', '-addext', 'subjectAltName=DNS:raw.githubusercontent.com',
                '-keyout', str(tmp / 'k.pem'), '-out', str(tmp / 'c.pem')], check=True, capture_output=True)
ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER); ctx.load_cert_chain(str(tmp / 'c.pem'), str(tmp / 'k.pem'))

class Proxy(socketserver.ThreadingMixIn, socketserver.TCPServer):
    allow_reuse_address = True; daemon_threads = True
class PH(socketserver.BaseRequestHandler):
    def handle(self):
        try:
            data = b''
            while b'\r\n\r\n' not in data:
                c = self.request.recv(4096)
                if not c: return
                data += c
            line = data.split(b'\r\n')[0].decode()
            if not line.startswith('CONNECT '): self.request.sendall(b'HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\n\r\n'); return
            host, port = line.split()[1].rsplit(':', 1)
            if host == 'raw.githubusercontent.com':
                self.request.sendall(b'HTTP/1.1 200 Connection established\r\n\r\n')
                s = ctx.wrap_socket(self.request, server_side=True)
                while True:
                    req = b''
                    while b'\r\n\r\n' not in req:
                        c = s.recv(4096)
                        if not c: return
                        req += c
                    log['raw429'] += 1
                    s.sendall(b'HTTP/1.1 429 Too Many Requests\r\nRetry-After: 1\r\nAccess-Control-Allow-Origin: *\r\nContent-Length: 0\r\nConnection: keep-alive\r\n\r\n')
            else:
                up = socket.create_connection((host, int(port)), timeout=20)
                log['tunnels'].append(host)
                self.request.sendall(b'HTTP/1.1 200 Connection established\r\n\r\n')
                socks = [self.request, up]
                while True:
                    r, _, _ = select.select(socks, [], [], 60)
                    if not r: break
                    for x in r:
                        b = x.recv(65536)
                        if not b: return
                        (up if x is self.request else self.request).sendall(b)
        except Exception: pass
proxy = Proxy(('127.0.0.1', 0), PH); threading.Thread(target=proxy.serve_forever, daemon=True).start()

class H(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a, **k): pass
    def handle(self):
        try: super().handle()
        except (BrokenPipeError, ConnectionResetError): pass
srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(H, directory=str(root))); threading.Thread(target=srv.serve_forever, daemon=True).start()
base = f'http://127.0.0.1:{srv.server_address[1]}/'
d = None; prof = tempfile.mkdtemp(prefix='ffp-')
try:
    o = Options(); o.add_argument('-headless'); o.add_argument('-profile'); o.add_argument(prof); o.accept_insecure_certs = True
    pp = proxy.server_address[1]
    for k, v in (('network.proxy.type', 1), ('network.proxy.ssl', '127.0.0.1'), ('network.proxy.ssl_port', pp), ('network.proxy.http', '127.0.0.1'), ('network.proxy.http_port', pp),
                 ('network.proxy.no_proxies_on', '127.0.0.1,localhost')):
        o.set_preference(k, v)
    d = webdriver.Firefox(options=o, service=Service(GECKO)); d.set_window_size(1280, 900)
    d.get(base + 'index_dev.html'); time.sleep(4)
    # (1) the real rHWP loader in a module worker (same code path as rhwp-body-worker / hwpx-window-worker)
    d.set_script_timeout(120)
    r = d.execute_async_script("""const done=arguments[arguments.length-1];
      const src="import {loadRhwp} from '"+new URL('visual-viewers/office-region/rhwp-loader.mjs?v=0',location.href).href+"';"+
        "try{const t=Date.now();const x=await loadRhwp(null);postMessage({ok:!!x.wasm&&!!x.HwpDocument,ms:Date.now()-t});}catch(e){postMessage({ok:false,err:String(e&&e.message||e)});}";
      const w=new Worker(URL.createObjectURL(new Blob([src],{type:'text/javascript'})),{type:'module'});
      w.onmessage=e=>{w.terminate();done(e.data)};w.onerror=e=>{done({ok:false,err:'worker error '+e.message})};""")
    check('rHWP wasm boots in a module worker while raw answers 429', r.get('ok') is True, str(r))
    check('raw really answered 429 (and was retried)', log['raw429'] >= 2, 'raw429=%d' % log['raw429'])
    check('jsDelivr was used', 'cdn.jsdelivr.net' in log['tunnels'], str(sorted(set(log['tunnels']))))
    # (2) a real .hwp through the page: rHWP view, no raw error text
    n429 = log['raw429']
    d.get(base + 'index_dev.html'); time.sleep(3)
    d.find_element(By.ID, 'midi').send_keys(str(root / 'visual-viewers/rebuild/tests/sample.hwp'))
    end = time.time() + 120; ok = False
    while time.time() < end and not ok:
        ok = d.execute_script("return [...document.querySelectorAll('#hmp-visual-stage img')].some(i=>i.hmpSvg)"); time.sleep(.5)
    check('.hwp opens in the rHWP view (no text fallback)', ok)
    txt = d.execute_script("return document.body.innerText")
    check('no raw error text on the page', not any(s in txt for s in ('429', 'Too Many', 'TypeError', 'NetworkError', 'Failed to fetch', 'HTTP ')), '')
    # (3) the same helper from the PAGE thread (not a worker): fetchStorage directly and through the asset layer (hmpFetchAsset)
    d.get(base + 'index_dev.html'); time.sleep(3); d.set_script_timeout(90); n429 = log['raw429']
    r = d.execute_async_script("""const done=arguments[arguments.length-1];(async()=>{const o={};
      try{await import(new URL('hmp-storage-fetch.js?v=0',location.href).href)}catch(e){}   // a module import runs the helper a second time (as the TeX engine module does)
      try{const r=await hmpStorage.fetchStorage('onnx-community/whisper-large-v3-turbo/resolve/main/preprocessor_config.json',{bytes:340});o.a=[r.status,(await r.arrayBuffer()).byteLength,r.url]}catch(e){o.a='ERR '+e}
      try{const r=await hmpFetchAsset('onnx-community/whisper-large-v3-turbo/resolve/main/config.json');o.b=[r.status,(await r.arrayBuffer()).byteLength,r.url]}catch(e){o.b='ERR '+e}
      done(o)})()""")
    a, b = r.get('a'), r.get('b')
    check('page thread: hmpStorage.fetchStorage returns 200, 340 bytes, via jsDelivr', isinstance(a, list) and a[0] == 200 and a[1] == 340 and 'cdn.jsdelivr.net' in a[2], str(a))
    check('page thread: hmpFetchAsset returns 200, 1332 bytes, via jsDelivr', isinstance(b, list) and b[0] == 200 and b[1] == 1332 and 'cdn.jsdelivr.net' in b[2], str(b))
    check('raw answered 429 for the page-thread reads', log['raw429'] > n429, 'raw429 +%d' % (log['raw429'] - n429))
    # A TeX compile under 429 is not part of this test: every TeX Live file is a separate request (about 0.7 s each through jsDelivr), so one
    # compile takes minutes. The TeX file reads are covered by test-storage-fetch-sync.cjs.
finally:
    if d:
        try: d.quit()
        except Exception: pass
    shutil.rmtree(prof, ignore_errors=True)
    for f in ('k.pem', 'c.pem'):
        try: (tmp / f).unlink()
        except Exception: pass
    try: tmp.rmdir()
    except Exception: pass
    proxy.shutdown(); srv.shutdown()
print('FAILED: ' + ', '.join(fails) if fails else 'all passed'); sys.exit(1 if fails else 0)
