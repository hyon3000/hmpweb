# Headless Firefox smoke test of the shared audio modules (hmp-fft.js, hmp-wav-header.js, formatClock, lin2db),
# the one analysis worker (hmp-chord-worker.js through the page's blob worker), the audio worklet that imports hmp-fft.js,
# and the score audio exporter's ES-module import of hmp-wav-header.js.   Usage: python3 test-shared-modules.py
import os, sys, time, shutil, tempfile, subprocess
from selenium import webdriver
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service
ROOT = os.path.dirname(os.path.abspath(__file__)); PORT = int(os.environ.get('PORT') or 0) or (lambda s: (s.bind(('127.0.0.1', 0)), s.getsockname()[1], s.close())[1])(__import__('socket').socket())   # a free port unless PORT is set: parallel runs never share a server
srv = subprocess.Popen(['python3', '-m', 'http.server', str(PORT), '--bind', '127.0.0.1', '-d', ROOT], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); time.sleep(1)
prof = tempfile.mkdtemp(prefix='shm'); o = Options(); o.add_argument('-headless'); o.binary_location = '/usr/bin/firefox'; o.add_argument('-profile'); o.add_argument(prof)
d = webdriver.Firefox(options=o, service=Service(os.environ.get('GECKO', '/home/a/.cache/selenium/geckodriver/linux64/0.37.1/geckodriver')))
bad = []
def check(c, msg):
    print(('ok   ' if c else 'FAIL ') + msg, flush=True)
    if not c: bad.append(msg)
try:
    d.set_script_timeout(60); d.get('http://127.0.0.1:%d/index_dev.html' % PORT); time.sleep(4)
    r = d.execute_script("return {fft:typeof HmpFft, wav:typeof HmpWavHeader, dsp:typeof HmpAudioDsp, l2d:typeof HmpAudioDsp.lin2db, clock:HmpAudioDsp.formatClock(59.9996,3), db:HmpAudioDsp.lin2db(0.5), an:1}")
    check(r['fft'] == 'object' and r['wav'] == 'object' and r['dsp'] == 'object' and r['l2d'] == 'function', 'globals defined: %s' % r)
    check(r['clock'] == '1:00.000', 'formatClock rounds as a whole: %s' % r['clock'])
    r = d.execute_async_script("""const done=arguments[arguments.length-1];
      const n=2048,a=new Float64Array(n),b=new Float64Array(n),ai=new Float64Array(n),bi=new Float64Array(n);for(let i=0;i<n;i++)a[i]=b[i]=Math.sin(i*.3)+Math.cos(i*.011);
      HmpFft.fft(a,ai);let ref=0;for(let k=0;k<n;k++){let re=0,im=0;if(k%97)continue;for(let i=0;i<n;i++){const ph=-2*Math.PI*k*i/n;re+=b[i]*Math.cos(ph);im+=b[i]*Math.sin(ph);}ref=Math.max(ref,Math.abs(re-a[k]),Math.abs(im-ai[k]));}
      done({ref});""")
    check(r['ref'] < 1e-8, 'FFT matches the direct DFT (max diff %.2e)' % r['ref'])
    r = d.execute_async_script("""const done=arguments[arguments.length-1];
      const rate=22050,N=rate*12,x=new Float32Array(N);for(let i=0;i<N;i++){const ch=[[261.63,329.63,392],[220,261.63,329.63]][Math.floor(i/rate/3)%2];let v=0;for(const f of ch)v+=Math.sin(2*Math.PI*f*i/rate)*.2;x[i]=v;}
      const url=URL.createObjectURL(new Blob(['self.__hmpBase='+JSON.stringify(new URL('./',location.href).href)+';importScripts(self.__hmpBase+"hmp-chord-worker.js?v=221");'],{type:'text/javascript'})),w=new Worker(url);
      const t=setTimeout(()=>done({err:'timeout'}),50000);
      w.onmessage=e=>{const m=e.data;if(m.progress!==undefined||m.partial)return;clearTimeout(t);w.terminate();done(m.ok?{ok:1,chords:(m.result.chords||[]).length,key:m.result.key&&m.result.key.name||JSON.stringify(m.result.key)}:{err:m.error});};
      w.onerror=e=>{clearTimeout(t);done({err:'worker error '+e.message});};
      w.postMessage({x,rate},[x.buffer]);""")
    check(r.get('ok') == 1 and r.get('chords', 0) > 0, 'analysis worker (blob -> hmp-chord-worker.js -> hmp-fft.js) works: %s' % r)
    r = d.execute_async_script("""const done=arguments[arguments.length-1];
      (async()=>{try{const ctx=new OfflineAudioContext(2,4096,44100);await ctx.audioWorklet.addModule('./hmp-segment-fx-worklet.js');const node=new AudioWorkletNode(ctx,'hmp-segment-fx',{outputChannelCount:[2]});
      const buf=ctx.createBuffer(2,4096,44100);for(let c=0;c<2;c++)for(let i=0;i<4096;i++)buf.getChannelData(c)[i]=Math.sin(i*.05)*.5;const s=ctx.createBufferSource();s.buffer=buf;s.connect(node).connect(ctx.destination);s.start();
      const out=await ctx.startRendering();let e=0;const y=out.getChannelData(0);for(let i=0;i<y.length;i++)e+=y[i]*y[i];done({ok:1,energy:e,nan:y.some(v=>v!==v)});}catch(e){done({err:String(e)})}})();""")
    check(r.get('ok') == 1 and not r.get('nan'), 'audio worklet with imported hmp-fft.js renders: %s' % r)
    r = d.execute_async_script("""const done=arguments[arguments.length-1];
      import('./visual-viewers/score/score-export-audio.mjs?v=221').then(m=>{const h=m.wavHeader(100,44100);done({len:h.length,riff:String.fromCharCode(...h.slice(0,4)),data:new DataView(h.buffer).getUint32(40,true)})}).catch(e=>done({err:String(e)}));""")
    check(r.get('len') == 44 and r.get('riff') == 'RIFF' and r.get('data') == 400, 'score exporter header through the shared module: %s' % r)
finally:
    d.quit(); srv.terminate(); shutil.rmtree(prof, ignore_errors=True)
print('FAILED: %d' % len(bad) if bad else 'ALL OK'); sys.exit(1 if bad else 0)
