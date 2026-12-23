# One CRC-32 (hmp-crc32.js): PNG encoders (hmp-stream-png.js, hmp-convert-img.js), the PNG readers (hmp-viewport-raster.js,
# visual-viewers/raster-png-bmp.js) and the FCStd ZIP reader all use it; checked on index_dev.html and on the production index.html
# (which does not list hmp-crc32.js, so the document.write shims must supply it).   Usage: python3.12 test-crc-shared.py
import os, sys, time, shutil, tempfile, threading, http.server, functools
from selenium import webdriver
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service
ROOT = os.path.dirname(os.path.abspath(__file__)); PORT = int(os.environ.get('PORT') or 0) or (lambda s: (s.bind(('127.0.0.1', 0)), s.getsockname()[1], s.close())[1])(__import__('socket').socket())   # a free port unless PORT is set: parallel runs never share a server
class H(http.server.SimpleHTTPRequestHandler):
    def translate_path(self, p):
        if p.split('?')[0] == '/prod-copy.html': return os.path.join(ROOT, 'index.html')
        return super().translate_path(p)
    def log_message(self, *a): pass
srv = http.server.ThreadingHTTPServer(('127.0.0.1', PORT), functools.partial(H, directory=ROOT)); threading.Thread(target=srv.serve_forever, daemon=True).start()
prof = tempfile.mkdtemp(prefix='crc'); o = Options(); o.add_argument('-headless'); o.binary_location = '/usr/bin/firefox'; o.add_argument('-profile'); o.add_argument(prof)
d = webdriver.Firefox(options=o, service=Service(os.environ.get('GECKO', '/home/a/.cache/selenium/geckodriver/linux64/0.37.1/geckodriver')))
bad = []
def check(c, msg):
    print(('ok   ' if c else 'FAIL ') + msg, flush=True)
    if not c: bad.append(msg)
JS = """const done=arguments[arguments.length-1];(async()=>{try{
 const R={crc:typeof HmpCrc32, known:HmpCrc32.of(new TextEncoder().encode('123456789'))};
 const W=48,Hh=40;const parts=[];await HMPStreamPNG.encode(W,Hh,async(x,y,n)=>{const a=new Uint8Array(n*4);for(let i=0;i<n;i++){a[i*4]=(x+i)*5;a[i*4+1]=y*6;a[i*4+2]=99;a[i*4+3]=255}return a},async b=>{parts.push(b.slice())},undefined);
 const png=new Blob(parts,{type:'image/png'});R.pngSize=png.size;const bm=await createImageBitmap(png);R.dec=bm.width+'x'+bm.height;
 const f=new File([png],'a.png',{type:'image/png'});const v=await HMPViewportRaster.open(f);await v.validate();R.valid=v.validated;await v.close();
 const bytes=new Uint8Array(await png.arrayBuffer());const bad=bytes.slice();bad[bad.length-1]^=1;
 let e1='';try{const v2=await HMPViewportRaster.open(new File([bad],'b.png'));await v2.validate();e1='none'}catch(e){e1=String(e.message||e)}R.corrupt=e1;
 await new Promise((res,rej)=>{if(globalThis.HMPPngBmp)return res();const s=document.createElement('script');s.src='./visual-viewers/raster-png-bmp.js';s.onload=res;s.onerror=rej;document.head.append(s)});
 const pg=await HMPPngBmp.open(f);R.pb=pg.width+'x'+pg.height;
 const out=[];const w={write:async b=>{out.push(b.slice())},close:async()=>{}};
 const cv=document.createElement('canvas');cv.width=W;cv.height=Hh;const cx=cv.getContext('2d');cx.fillStyle='#369';cx.fillRect(0,0,W,Hh);
 const bl=await new Promise(r=>cv.toBlob(r,'image/bmp'));
 await HMPConvertImg.convertTo(new File([png],'a.png',{type:'image/png'}),'png',{out:w,signal:undefined,progress(){}});
 const c2=new Blob(out,{type:'image/png'});R.conv=(await createImageBitmap(c2)).width;
 const vv=await HMPViewportRaster.open(new File([c2],'c.png'));await vv.validate();R.convValid=vv.validated;
 done(R)}catch(e){done({err:String(e&&e.stack||e)})}})()"""
try:
    d.set_script_timeout(90)
    for page in ('index_dev.html', 'prod-copy.html'):
        d.get('http://127.0.0.1:%d/%s' % (PORT, page)); time.sleep(5)
        r = d.execute_async_script(JS); print(page, r)
        check(r.get('crc') == 'object' and r.get('known') == 0xcbf43926, page + ': HmpCrc32 present, CRC("123456789")=cbf43926')
        check(r.get('dec') == '48x40' and r.get('valid') is True, page + ': streamed PNG decodes and the viewport reader validates every chunk CRC')
        check('CRC' in str(r.get('corrupt')), page + ': corrupt byte is caught by CRC: %s' % r.get('corrupt'))
        check(r.get('pb') == '48x40', page + ': raster-png-bmp reads it')
        check(r.get('conv') == 48 and r.get('convValid') is True, page + ': hmp-convert-img PNG output has correct chunk CRCs')
finally:
    d.quit(); srv.shutdown(); shutil.rmtree(prof, ignore_errors=True)
print('FAILED: %d' % len(bad) if bad else 'ALL OK'); sys.exit(1 if bad else 0)
