#!/usr/bin/env python3.12
"""Headless Firefox: a RAR / 7z archive with one solid run over 512 MiB unpacked (visual-viewers/archive streaming decoders, row 2 of docs/huge-file-exceptions.md).
  1. a plain 7z (LZMA2, one solid folder, 8 MiB dictionary) of UNPACKED_MB (default 1200) opens in the archive viewer; a member of it is shown from a disk temp
     file (size, three slices compared with the originals); temp files exist while open and are gone after close; peak RSS minus idle is printed.
  2. a password-protected 7z (AES, solid) of ENC_MB (default 600) is unlocked by the password module: the rebuilt ZIP is returned as a disk-backed file.
  3. 7z with an unreadable window (dictionary 1.5 GB declared, big run) is refused politely (checked in node by stream.test.mjs; here only the page note path).
Needs python3.12 with py7zr and psutil. Environment: ROOT=<folder holding visual-viewers/> to test another tree (for example the code before this change), SCRATCH=<folder for the big
fixtures, default a temp dir; they are deleted at the end unless KEEP=1, and reused when KEEP=1 left them there>. Run: taskset -c 0-15 nice -n 10 python3.12 test-huge-archive.py [UNPACKED_MB] [ENC_MB]"""
import functools, hashlib, http.server, json, os, pathlib, random, re, shutil, struct, sys, tempfile, threading, time
import py7zr
from selenium import webdriver
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service
UMB = int(sys.argv[1]) if len(sys.argv) > 1 else 1200; EMB = int(sys.argv[2]) if len(sys.argv) > 2 else 600
root = pathlib.Path(os.environ.get('ROOT', pathlib.Path(__file__).resolve().parent))
KEEP = os.environ.get('KEEP') == '1'; PART = os.environ.get('PART', '12')  # PART=1 or 2 runs only that half, so RSS is measured in a fresh browser
tmp = pathlib.Path(os.environ['SCRATCH']) if KEEP and os.environ.get('SCRATCH') else pathlib.Path(tempfile.mkdtemp(prefix='hmp-bigarc-', dir=os.environ.get('SCRATCH'))); fails = []
def check(name, ok, info=''):
    print(('PASS ' if ok else 'FAIL ') + name, info, flush=True)
    if not ok: fails.append(name)
def make(name, mb, pw=None, dict_mb=8):
    if KEEP and (tmp / (name + '.json')).exists(): return {k: (v[0], v[1]) for k, v in json.load(open(tmp / (name + '.json'))).items()}
    info = _make(name, mb, pw, dict_mb)
    if KEEP: json.dump(info, open(tmp / (name + '.json'), 'w'))
    return info
def _make(name, mb, pw, dict_mb):
    """One solid folder of 3 files (together `mb` MiB) made of 4 MiB blocks: text-like words, random bytes, x86-like calls; each file also gets a unique counter so
    nothing repeats exactly. Returns {member: (size, [sha256 of first MiB, middle MiB, last MiB])}."""
    rnd = random.Random(5); words = [bytes(rnd.choices(b'abcdefghijklmnopqrstuvwxyz', k=rnd.randrange(2, 10))) for _ in range(4000)]
    def block(n, k):
        out = bytearray(b'%08d' % k)
        while len(out) < n:
            r = rnd.random()
            if r < 0.75: out += b' '.join(rnd.choices(words, k=300)) + b'\n'
            elif r < 0.85: out += os.urandom(rnd.randrange(50, 2000))
            else: out += b''.join(b'\xe8' + struct.pack('<i', rnd.randrange(-90000, 90000)) + b'\x90' * rnd.randrange(0, 4) for _ in range(200))
        return bytes(out[:n])
    pool = [block(4 << 20, k) for k in range(12)]; info = {}
    for member, part in (('a.bin', .4), ('b.txt', .35), ('c.dat', .25)):
        n = int(mb * (1 << 20) * part); p = tmp / member; h = []
        with open(p, 'wb') as f:
            for i in range(n // (4 << 20) + 1):
                b = bytearray(pool[(i * 7 + len(member)) % 12]); b[:8] = b'%08d' % i; b[100:104] = struct.pack('<I', i * 2654435761 & 0xffffffff); f.write(b[:min(len(b), n - i * (4 << 20))] if n - i * (4 << 20) > 0 else b'')
        with open(p, 'rb') as f:
            for off in (0, max(0, n // 2 - (1 << 19)), max(0, n - (1 << 20))): f.seek(off); h.append(hashlib.sha256(f.read(1 << 20)).hexdigest())
        info[member] = (n, h)
    filt = [{'id': py7zr.FILTER_LZMA2, 'preset': 1, 'dict_size': dict_mb << 20}]
    if pw: filt.append({'id': py7zr.FILTER_CRYPTO_AES256_SHA256})
    with py7zr.SevenZipFile(tmp / name, 'w', filters=filt, password=pw) as z:
        for m in info: z.write(tmp / m, m)
    for m in info: (tmp / m).unlink()
    return info
class Q(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a, **k): pass
    def do_GET(self):
        if self.path == '/__blank.html': b = b'<!doctype html><title>t</title><body></body>'; self.send_response(200); self.send_header('Content-Type', 'text/html'); self.send_header('Content-Length', str(len(b))); self.end_headers(); self.wfile.write(b); return
        super().do_GET()
    def handle(self):
        try: super().handle()
        except (BrokenPipeError, ConnectionResetError): pass
srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Q, directory=str(root))); threading.Thread(target=srv.serve_forever, daemon=True).start()
base = f'http://127.0.0.1:{srv.server_address[1]}'
prof = tempfile.mkdtemp(prefix='ffp-')
o = Options(); o.add_argument('-headless'); o.binary_location = '/usr/bin/firefox'; o.add_argument('-profile'); o.add_argument(prof)
d = webdriver.Firefox(options=o, service=Service(os.environ.get('GECKO', '/home/a/.cache/selenium/geckodriver/linux64/0.37.1/geckodriver'))); js = d.execute_script; d.set_script_timeout(1500)
def rss():
    import psutil
    r = psutil.Process(d.service.process.pid); return sum(p.memory_info().rss for p in [r] + r.children(recursive=True)) // 1048576
class Peak:
    def start(self): self.base = rss(); self.m = self.base; self.run = True; threading.Thread(target=self.loop, daemon=True).start()
    def loop(self):
        while self.run: self.m = max(self.m, rss()); time.sleep(.2)
    def stop(self): self.run = False; time.sleep(.4); return self.m - self.base
def run_async(body, *args, wait=1500):
    """Runs `body` (an async function body, args in arguments[0..]) in the page without blocking the webdriver connection (it times out after 120 s), polls for the result."""
    js("window.__job=null;(async(...a)=>{"+body+"})(...arguments).then(r=>{window.__job={ok:r}},e=>{window.__job={err:String(e&&(e.code||e.message)||e)}})", *args)
    t = time.time()
    while time.time() - t < wait:
        r = js('return window.__job')
        if r is not None: return r.get('ok') if 'ok' in r else {'err': r['err']}
        time.sleep(2)
    return {'err': 'timeout'}
def temp_files():
    return js("""const cb=arguments[arguments.length-1];(async()=>{try{const r=await navigator.storage.getDirectory();let n=0;const t=await r.getDirectoryHandle('hmp-temp-v1').catch(()=>null);if(t)for await(const [k] of t.entries())n++;cb(n)}catch(e){cb(-1)}})()""") if False else d.execute_async_script("""const cb=arguments[arguments.length-1];(async()=>{try{const r=await navigator.storage.getDirectory();let n=0;const t=await r.getDirectoryHandle('hmp-temp-v1').catch(()=>null);if(t)for await(const [k] of t.entries())n++;cb(n)}catch(e){cb(-1)}})()""")
try:
  if '1' in PART:
    t0 = time.time(); info = make('big.7z', UMB); print(f'fixture 1: {UMB} MiB unpacked -> {(tmp / "big.7z").stat().st_size >> 20} MiB, {time.time() - t0:.0f}s', flush=True)
    d.get(base + '/__blank.html'); time.sleep(1)
    js("const i=document.createElement('input');i.type='file';i.id='tf';document.body.append(i)"); d.find_element('id', 'tf').send_keys(str(tmp / 'big.7z'))
    pk = Peak(); pk.start(); time.sleep(1); idle = rss()
    r = d.execute_async_script("""const cb=arguments[arguments.length-1];(async()=>{
      const {mountArchive}=await import('/visual-viewers/archive/viewer.mjs'+(location.hash||''));
      const f=document.getElementById('tf').files[0],c=document.createElement('div');c.style.cssText='position:fixed;inset:0;background:#fff;z-index:9';document.body.append(c);
      const close=await mountArchive(f,c,{}); window.__close=close; window.__c=c; cb({entries:c.hmpArchive?c.hmpArchive.entries.map(e=>[e.name,e.size]):null,text:c.innerText.slice(0,200)});
    })().catch(e=>cb({err:String(e&&e.message||e)}))""")
    print('opened:', r, flush=True)
    check('archive with a >512 MiB solid run lists its files (no refusal)', bool(r.get('entries')) and len(r['entries']) == 3, str(r)[:150])
    if r.get('entries'):
        for member in info:  # unpack each member (the first one decodes the whole solid run; the others come from the disk files) while RSS is sampled
            t1 = time.time(); res = run_async("await window.__c.hmpArchive.show(a[0]); return {note: window.__c.innerText.slice(-80)}", member)
            print(f'unpacked {member}: {time.time() - t1:.0f}s {res}', flush=True)
        peak = pk.stop(); print(f'RSS: idle {idle} MB, peak minus idle {peak} MB for {UMB} MiB unpacked (one solid run, decode + disk files only)', flush=True)
        for member, (n, hs) in info.items():  # then verify the content (this reads the files back and is not part of the RSS figure)
            t1 = time.time()
            res = run_async("""const name=a[0],c=window.__c;await c.hmpArchive.show(name);
              const l=c.querySelector('a[download]');if(!l)return {err:'no save link: '+c.innerText.slice(0,160)};const b=await (await fetch(l.href)).blob();
              const dig=async(o)=>[...new Uint8Array(await crypto.subtle.digest('SHA-256',await b.slice(o,o+(1<<20)).arrayBuffer()))].map(x=>x.toString(16).padStart(2,'0')).join('');
              return {size:b.size,h:[await dig(0),await dig(Math.max(0,Math.floor(b.size/2)-(1<<19))),await dig(Math.max(0,b.size-(1<<20)))]}""", member) or {}
            check(f'{member}: size and 3 slices equal the original ({n >> 20} MiB)', res.get('size') == n and res.get('h') == hs, f'{time.time() - t1:.0f}s ' + str(res)[:60])
        nt = temp_files(); check('disk temp files exist while the archive is open', nt >= 1, f'{nt} files')
        js("window.__close()"); time.sleep(1.5); nt2 = temp_files(); check('disk temp files are removed after close', nt2 == 0, f'{nt2} left')
    if not KEEP: (tmp / 'big.7z').unlink()
  if '2' in PART:
    # encrypted
    t0 = time.time(); einfo = make('enc.7z', EMB, 'secret'); print(f'fixture 2: {EMB} MiB unpacked AES -> {(tmp / "enc.7z").stat().st_size >> 20} MiB, {time.time() - t0:.0f}s', flush=True)
    d.get(base + '/__blank.html'); time.sleep(1)
    js("const i=document.createElement('input');i.type='file';i.id='tf';document.body.append(i)"); d.find_element('id', 'tf').send_keys(str(tmp / 'enc.7z'))
    pk = Peak(); pk.start(); time.sleep(1); idle = rss()
    r = run_async("""const gate=await (await fetch('/visual-viewers/password/gate.mjs')).text(), q=(gate.match(/\\.\\/archive\\.mjs(\\?v=[0-9a-f]+)?/)||['./archive.mjs'])[0];
      const m=await import('/visual-viewers/password/'+q.slice(2)), {tempScope}=await import('/visual-viewers/opfs-temp.mjs');
      const f=document.getElementById('tf').files[0], c=await m.inspectArchive(f); if(!c)return {err:'not detected as protected'};
      if(await m.unlockArchive(f,c,'wrong')!==null)return {err:'wrong password accepted'};
      const u=await m.unlockArchive(f,c,'secret'); if(!u)return {err:'password refused'}; const scope=tempScope(); window.__scope=scope;
      const t=Date.now(), z=await m.decryptArchive(f,c,u,{temp:scope}); return {size:z.size,ms:Date.now()-t,type:z.type}""")
    peak = pk.stop(); print('decrypt:', r, f'RSS idle {idle} MB, peak minus idle {peak} MB', flush=True)
    total = sum(n for n, _ in einfo.values())
    check('encrypted 7z over 512 MiB unlocks into a ZIP of the right size', not r.get('err') and total < r.get('size', 0) < total + 4096, str(r))
    js("window.__scope.dispose()"); time.sleep(1.5); nt = temp_files(); check('disk temp files are removed after dispose', nt == 0, f'{nt} left')
finally:
    d.quit(); srv.shutdown(); shutil.rmtree(prof, ignore_errors=True)
    if not KEEP: shutil.rmtree(tmp, ignore_errors=True)
print('ALL PASSED' if not fails else f'{len(fails)} FAILED: ' + ', '.join(fails)); sys.exit(1 if fails else 0)
