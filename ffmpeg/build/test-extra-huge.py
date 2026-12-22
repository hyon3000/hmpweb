#!/usr/bin/env python3
"""Huge-file proof: opens a multi-GB IVF (AV1) through the real app path, decodes frames near the start, middle and end,
and records Firefox RSS (sum over the browser process tree) to show memory stays flat. File is created by the caller.
Usage: python3 test-extra-huge.py HUGE.ivf MAIN_WASM EXTRA_WASM"""
import os, sys, re, time, json, shutil, tempfile, threading, http.server, hashlib, functools, subprocess
from selenium import webdriver
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service
root = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
huge, main_wasm, extra_wasm = sys.argv[1:4]
wasms = {'/__wasm/main': main_wasm, '/__wasm/extra': extra_wasm}
class H(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
    def do_GET(self):
        p = self.path.split('?')[0]
        if p in wasms:
            data = open(wasms[p], 'rb').read(); self.send_response(200); self.send_header('Content-Type', 'application/wasm'); self.send_header('Content-Length', str(len(data))); self.end_headers(); self.wfile.write(data); return
        return super().do_GET()
srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(H, directory=root)); threading.Thread(target=srv.serve_forever, daemon=True).start()
base = 'http://127.0.0.1:%d' % srv.server_address[1]
sha = lambda p: hashlib.sha256(open(p, 'rb').read()).hexdigest()
rows = [['ffmpeg/ffmpeg-core.wasm', os.path.getsize(main_wasm), sha(main_wasm), 's', base + '/__wasm/main'],
        ['ffmpeg/ffmpeg-core-extra.wasm', os.path.getsize(extra_wasm), sha(extra_wasm), 's', base + '/__wasm/extra'],
        ['ffmpeg/ffmpeg-core.js', os.path.getsize(root + '/ffmpeg/ffmpeg-core.js'), sha(root + '/ffmpeg/ffmpeg-core.js'), 'l'],
        ['ffmpeg/ffmpeg-core-extra.js', os.path.getsize(root + '/ffmpeg/ffmpeg-core-extra.js'), sha(root + '/ffmpeg/ffmpeg-core-extra.js'), 'l']]
def tree_rss(pid):
    tot = 0
    try:
        kids = subprocess.run(['ps', '-o', 'pid=', '--ppid', str(pid)], capture_output=True, text=True).stdout.split()
        for k in kids: tot += tree_rss(int(k))
        tot += int(open('/proc/%d/statm' % pid).read().split()[1]) * 4096
    except Exception: pass
    return tot
prof = tempfile.mkdtemp(prefix='xh-'); o = Options(); o.add_argument('-headless'); o.add_argument('-profile'); o.add_argument(prof)
svc = Service(os.environ.get('GECKO', '/home/a/.cache/selenium/geckodriver/linux64/0.37.1/geckodriver'))
d = webdriver.Firefox(options=o, service=svc); d.set_script_timeout(300)
mb = lambda b: round(b / 1048576)
try:
    d.get(base + '/index_dev.html'); time.sleep(5)
    d.execute_script('window.HMP_OFFLINE_MANIFEST_OVERRIDE=arguments[0]', rows)
    d.execute_script("document.getElementById('midi').addEventListener('change',e=>{window.__f=e.target.files[0]},true)")
    if os.environ.get('CORE') == 'extra': d.execute_script('window.hmpPreferExtraCore=()=>true')
    gpid = svc.process.pid; print('rss before open: %d MB' % mb(tree_rss(gpid)), flush=True)
    small = os.environ.get('SMALL')
    if small:
        d.find_element('id', 'midi').send_keys(small); time.sleep(8); print('rss after small baseline file: %d MB' % mb(tree_rss(gpid)), flush=True)
    t0 = time.time(); d.find_element('id', 'midi').send_keys(huge)
    while time.time() - t0 < 180:
        time.sleep(1); st = d.execute_script("return document.getElementById('file-status').textContent")
        if st.startswith('Loaded') or ('can' in st and 'open' in st): break
    print('status after %.1fs: %s' % (time.time() - t0, st), flush=True)
    print('rss after open: %d MB' % mb(tree_rss(gpid)), flush=True)
    r = d.execute_async_script("""const mode=arguments[0];const done=arguments[arguments.length-1];const o={stage:'start'};(async()=>{const f=window.__f;o.size=f.size;
      o.stage='open';const v=await HMPSegmentSource.openVideo(f,mode==='main'?{core:await hmpBundledCodecCore()}:{});o.duration=v.duration;o.codec=v.videoInfo&&v.videoInfo.codec_name;o.w=v.videoInfo&&v.videoInfo.width;o.frames=[];
      for(const at of [0,o.duration*0.5,o.duration*0.7,o.duration*0.75,o.duration*0.8,o.duration*0.9,o.duration-3]){o.stage='decode@'+Math.round(at);const t=Date.now();const b=await v.decode(at,0.04,160,120,25);const px=b.bytes;let s=0,nz=0;for(let i=0;i<px.length;i+=97){s+=px[i];if(px[i]>16)nz++}o.frames.push({at:Math.round(at),bytes:px.length,checksum:s,nonblack:nz,ms:Date.now()-t});}
      v.close();o.stage='done';return o})().then(done,e=>{o.err=String(e&&e.message);done(o)})""", os.environ.get('CORE', 'auto'))
    print(json.dumps(r), flush=True)
    print('rss after decoding start/middle/end: %d MB' % mb(tree_rss(gpid)), flush=True)
finally:
    d.quit(); shutil.rmtree(prof, ignore_errors=True)
