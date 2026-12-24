# Headless Firefox test: the libvgcode WebAssembly G-code renderer (visual-viewers/gcode-vg/vg-api.mjs), synthetic rows only.
# Uses tests/gcode-vg-harness.html (a test page, not shipped). Checks by pixels: feature colours per role, speed/tool/colour-print view types, layer range,
# move range, role and travel visibility, vertexAt, colour ranges, role/layer times, resize, dispose (GL objects + wasm heap flat over 5 cycles),
# null without WebGL2, and a 2M-vertex load (time and libvgcode memory are printed).
# Usage: python3.12 test-gcode-vg.py [screenshot_dir]
import sys, os, time, tempfile, subprocess, json, base64
from selenium import webdriver
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service
ROOT = os.path.dirname(os.path.abspath(__file__)); PORT = int(os.environ.get('PORT') or 0) or (lambda s: (s.bind(('127.0.0.1', 0)), s.getsockname()[1], s.close())[1])(__import__('socket').socket())
OUT = sys.argv[1] if len(sys.argv) > 1 else None
if OUT: os.makedirs(OUT, exist_ok=True)
srv = subprocess.Popen(['python3.12', '-m', 'http.server', str(PORT), '--bind', '127.0.0.1', '-d', ROOT], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); time.sleep(1.2)
prof = tempfile.mkdtemp(prefix='vgff'); o = Options(); o.add_argument('-headless'); o.binary_location = '/usr/bin/firefox'; o.add_argument('-profile'); o.add_argument(prof)
d = webdriver.Firefox(options=o, service=Service(os.environ.get('GECKO', '/home/a/.cache/selenium/geckodriver/linux64/0.37.1/geckodriver')))
d.set_script_timeout(240)
bad = []; n_ok = 0
def check(c, msg):
    global n_ok
    print(('ok   ' if c else 'FAIL ') + msg, flush=True)
    if c: n_ok += 1
    else: bad.append(msg)
def run(body):   # body: async JS using H (harness) and window.R; returns a JSON-able value
    r = d.execute_async_script('const done=arguments[arguments.length-1];(async()=>{' + body + '})().then(done,e=>done({__err:String(e)+(e&&e.stack||"")}))')
    if isinstance(r, dict) and '__err' in r: check(False, 'script error: ' + r['__err'][:300]); return {}
    return r
def shot(name):
    if OUT:
        u = d.execute_script('return H.canvas.toDataURL()'); open(os.path.join(OUT, name + '.png'), 'wb').write(base64.b64decode(u.split(',')[1]))
def wait_ready():
    for _ in range(100):
        if d.execute_script('return !!(window.H&&window.H.ready)'): return True
        time.sleep(.2)
    return False
# colour helpers (python side): a lit pixel keeps the hue of its base colour (shading only scales it)
def hexrgb(h): return [int(h[i:i + 2], 16) for i in (1, 3, 5)]
def like(px, base, tol=.16):
    m = max(px) or 1; b = max(base) or 1
    return m > 60 and all(abs(px[i] / m - base[i] / b) <= tol for i in range(3))
BG = [31, 33, 41]
def bg(px): return sum(abs(px[i] - BG[i]) for i in range(3)) < 20
try:
    d.get('http://127.0.0.1:%d/tests/gcode-vg-harness.html' % PORT)
    check(wait_ready(), 'harness page loaded')
    r = run('''const b=H.build();window.B=b;H.cnt0=H.cnt.live;
      window.R=await H.createGcodeRenderer(H.canvas);if(!window.R)return{none:1};
      R.load(b.all,{toolColors:['#ff0000','#0000ff'],colorPrintColors:['#00ff00','#ffff00']});R.render(H.view,H.proj);
      return{rows:b.n,vc:R.vertexCount,lc:R.layerCount,gl:H.cnt.live,pts:{ext:H.at(H.canvas,20,30),perim:H.at(H.canvas,20,60),infill:H.at(H.canvas,50,30),top:H.at(H.canvas,80,30),empty:H.at(H.canvas,50,90)},roles:[1,2,4,6].map(x=>R.roleColor(x))}''')
    check(r.get('none') is None, 'createGcodeRenderer returned a renderer (WebGL2 + wasm)')
    check(r['lc'] == 3 and r['vc'] >= r['rows'], 'layerCount 3, vertexCount %d (rows %d plus path-start vertices)' % (r['vc'], r['rows']))
    p = r['pts']; rc = r['roles']
    check(all(like(p[k], hexrgb(rc[i])) for i, k in enumerate(['perim', 'ext', 'infill', 'top'])), 'feature view: each role is drawn in its own role colour %s %s' % (rc, p))
    check(bg(p['empty']), 'empty area stays background')
    shot('feature')
    # speed
    r = run('''R.setViewType('speed');R.render(H.view,H.proj);const cr=R.colorRange('speed');
      return{cr,ext:H.at(H.canvas,20,30),top:H.at(H.canvas,80,30),perim:H.at(H.canvas,20,60)}''')
    cr = r['cr']
    check(cr['min'] == 20 and cr['max'] == 120 and not cr['log'] and len(cr['colors']) >= 2, 'speed colorRange 20..120 mm/s, %d colours' % len(cr['colors']))
    check(like(r['ext'], hexrgb(cr['colors'][0])) and like(r['top'], hexrgb(cr['colors'][-1])), 'speed view: slowest = first range colour, fastest = last (%s / %s)' % (r['ext'], r['top']))
    check(not like(r['perim'], hexrgb(cr['colors'][0])) and not like(r['perim'], hexrgb(cr['colors'][-1])), 'speed view: a middle speed gets a middle colour')
    shot('speed')
    r = run('''const o={};for(const t of['fan','temperature','height','width','flow','layerTimeLinear','layerTimeLog','actualSpeed','actualFlow'])o[t]=R.colorRange(t);R.setViewType('fan');R.render(H.view,H.proj);o.fanpx=[H.at(H.canvas,20,30),H.at(H.canvas,50,30)];return o''')
    check(r['fan']['min'] == 0 and r['fan']['max'] == 100, 'fan colorRange 0..100')
    check(r['temperature']['min'] == 200 and r['temperature']['max'] == 215, 'temperature colorRange 200..215')
    check(abs(r['width']['min'] - 1.5) < 1e-3 and abs(r['height']['max'] - .2) < 1e-3, 'width/height colorRange from the rows')
    check(r['layerTimeLog']['log'] is True and r['layerTimeLinear']['log'] is False, 'layer time ranges: linear / logarithmic flag')
    check(like(r['fanpx'][0], hexrgb(r['fan']['colors'][0])) and like(r['fanpx'][1], hexrgb(r['fan']['colors'][-1])), 'fan view: 0 % and 100 % at the two ends of the palette')
    # tool
    r = run('''R.setViewType('tool');R.render(H.view,H.proj);return{a:H.at(H.canvas,20,30),b:H.at(H.canvas,50,30),c:H.at(H.canvas,80,30)}''')
    check(like(r['a'], [255, 0, 0]) and like(r['b'], [0, 0, 255]) and like(r['c'], [255, 0, 0]), 'tool view: tool 0 red, tool 1 blue, as given %s' % r)
    shot('tool')
    r = run('''R.setViewType('colorPrint');R.render(H.view,H.proj);return{a:H.at(H.canvas,20,30),b:H.at(H.canvas,50,30),c:H.at(H.canvas,80,30)}''')
    check(like(r['a'], [0, 255, 0]) and like(r['b'], [0, 255, 0]) and like(r['c'], [255, 255, 0]), 'colour-print view: palette index 0 green before the colour change, index 1 yellow after %s' % r)
    shot('colorprint')
    run("R.setViewType('feature')")
    # layers
    r = run('''R.setLayers(1,1);R.render(H.view,H.proj);const o={l:R.getLayers(),ext:H.at(H.canvas,20,30),inf:H.at(H.canvas,50,30),top:H.at(H.canvas,80,30)};
      R.setLayers(0,2);R.render(H.view,H.proj);o.all=[H.at(H.canvas,20,30),H.at(H.canvas,50,30),H.at(H.canvas,80,30)];return o''')
    check(r['l'] == [1, 1] and bg(r['ext']) and not bg(r['inf']) and bg(r['top']), 'setLayers(1,1): only layer 1 visible, getLayers() = [1,1]')
    check(all(not bg(x) for x in r['all']), 'setLayers(0,2): everything back')
    # move range
    r = run('''const mr0=R.getMoveRange();let k=-1;for(let i=0;i<R.vertexCount;i++){const v=R.vertexAt(i);if(v.role===6&&v.type===10){k=i;break}}
      R.setMoveRange(mr0.enabled[0],k-1);R.render(H.view,H.proj);const mr=R.getMoveRange();
      const o={mr0,mr,k,top:H.at(H.canvas,80,30),inf:H.at(H.canvas,50,30)};R.setMoveRange(mr0.full[0],mr0.full[1]);R.render(H.view,H.proj);o.back=H.at(H.canvas,80,30);return o''')
    check(r['mr0']['full'][0] <= r['mr0']['enabled'][0] and r['mr']['visible'][1] == r['k'] - 1, 'getMoveRange: full/enabled/visible %s' % json.dumps(r['mr']))
    check(bg(r['top']) and not bg(r['inf']), 'setMoveRange cuts the path: the last segment disappears, earlier ones stay')
    check(not bg(r['back']), 'setMoveRange(full) restores it')
    # role visibility
    r = run('''R.setRoleVisible(2,false);R.render(H.view,H.proj);const o={vis:R.isRoleVisible(2),ext:H.at(H.canvas,20,30),perim:H.at(H.canvas,20,60)};
      R.setRoleVisible(2,true);R.render(H.view,H.proj);o.vis2=R.isRoleVisible(2);o.ext2=H.at(H.canvas,20,30);return o''')
    check(r['vis'] is False and bg(r['ext']) and not bg(r['perim']) and r['vis2'] is True and not bg(r['ext2']), 'setRoleVisible hides and shows one role %s' % r)
    # role colour
    r = run('''R.setRoleColor(2,'#00ff00');R.render(H.view,H.proj);const o={c:R.roleColor(2),px:H.at(H.canvas,20,30)};R.setRoleColor(2,o.c==='#00ff00'?'#ff7d38':'#ff7d38');return o''')
    check(r['c'] == '#00ff00' and like(r['px'], [0, 255, 0]), 'setRoleColor changes the drawn colour %s' % r)
    run("R.setRoleColor(2,'#ff7d38')")
    # travels / options
    r = run('''R.setTravelRadius(1.5);const o={def:R.option('travels')};R.render(H.view,H.proj);o.off=H.at(H.canvas,20,45);
      R.setOption('travels',true);R.render(H.view,H.proj);o.on=H.at(H.canvas,20,45);o.on2=R.option('travels');
      R.setOption('travels',false);R.render(H.view,H.proj);o.off2=H.at(H.canvas,20,45);
      o.names={};for(const n of['travels','wipes','retractions','unretractions','seams','toolChanges','colorChanges','pausePrints','customGCodes']){R.setOption(n,true);const a=R.option(n);R.setOption(n,false);o.names[n]=[a,R.option(n)]}
      R.setOption('seams',true);R.setOption('retractions',true);R.render(H.view,H.proj);o.marks=H.inked(H.canvas);R.setOption('seams',false);R.setOption('retractions',false);R.render(H.view,H.proj);o.nomarks=H.inked(H.canvas);
      R.setTravelColor('#00ffff');o.tc=R.optionColor('travels');return o''')
    check(r['def'] is False and bg(r['off']) and not bg(r['on']) and r['on2'] is True and bg(r['off2']), "setOption('travels'): travel line shown and hidden (hidden by default) %s" % r)
    check(all(v == [True, False] for v in r['names'].values()), 'every option name toggles on and off')
    check(r['marks'] > r['nomarks'], 'seam and retraction markers add pixels (%d > %d)' % (r['marks'], r['nomarks']))
    check(r['tc'] == '#00ffff', 'setTravelColor / optionColor round trip')
    # vertexAt, times
    r = run('''let v=null,ids=[];for(let i=0;i<R.vertexCount;i++){const q=R.vertexAt(i);if(q.line===4&&q.type===10&&q.time>0)v=q}
      const rt=[1,2,4,6].map(x=>R.roleTime(x)),lt=Array.from(R.layerTimes());
      return{v,rt,lt,want:B.t.layerT,tot:R.totalTime(),wtot:B.t.total,neg:R.vertexAt(-1),big:R.vertexAt(R.vertexCount)}''')
    v = r['v'] or {}
    want = dict(x=30, y=30, z=.2, height=.2, width=1.5, feed=20, fan=0, temp=200, role=2, type=10, tool=0, line=4, layer=0, time=2)
    check(v and all(abs(v[k] - want[k]) < 1e-4 for k in want), 'vertexAt returns the row values %s' % json.dumps(v))
    check(r['neg'] is None and r['big'] is None, 'vertexAt out of range gives null')
    check(r['rt'] == [2, 2, 2, 2], 'roleTime = sum of the row times per role %s' % r['rt'])
    check(abs(r['tot'] - r['wtot']) < 1e-3, 'totalTime %.3f = sum of row times %.3f' % (r['tot'], r['wtot']))
    check(len(r['lt']) == 3 and all(abs(a - b) < 1e-3 for a, b in zip(r['lt'], r['want'])), 'layerTimes %s' % [round(x, 2) for x in r['lt']])
    # resize
    r = run('''R.resize(100,100);R.render(H.view,H.proj);return{w:H.canvas.width,h:H.canvas.height,px:H.at(H.canvas,20,30),ink:H.inked(H.canvas)}''')
    check(r['w'] == 100 and r['h'] == 100 and not bg(r['px']) and r['ink'] > 50, 'resize(100,100): canvas follows, picture still drawn %s' % r)
    r = run('''R.resize(200,200);const s=R.stats();return{s,gl:H.cnt.live,base:H.cnt0}''')
    check(r['s']['cpuBytes'] > 0 and r['s']['gpuBytes'] > 0, 'stats(): libvgcode reports cpu %d / gpu %d bytes' % (r['s']['cpuBytes'], r['s']['gpuBytes']))
    # dispose
    r = run('''R.dispose();let thrown=false;try{R.totalTime()}catch(e){thrown=true}window.R=null;return{live:H.cnt.live,base:H.cnt0,thrown}''')
    check(r['live'] == r['base'] and r['thrown'], 'dispose(): every GL object freed (%d live, baseline %d), further calls throw' % (r['live'], r['base']))
    r = run('''const o={heaps:[],live:[]};for(let i=0;i<5;i++){const Q=await H.createGcodeRenderer(H.canvas);if(!Q)return{none:1};Q.load(B.all,{toolColors:['#ff0000'],colorPrintColors:[]});Q.render(H.view,H.proj);
        if(H.inked(H.canvas)<100)o.blank=1;o.heaps.push(Q.stats().heapBytes);o.live.push(H.cnt.live);Q.dispose();o.after=(o.after||[]);o.after.push(H.cnt.live)}
      o.base=H.cnt0;return o''')
    check(not r.get('none') and not r.get('blank'), '5 create/load/render/dispose cycles all draw')
    check(len(set(r['heaps'])) == 1, 'wasm heap size identical in all 5 cycles %s' % r['heaps'])
    check(all(a == r['base'] for a in r['after']), 'GL object count back to baseline after every dispose %s (baseline %d)' % (r['after'], r['base']))
    # no WebGL2
    d.get('http://127.0.0.1:%d/tests/gcode-vg-harness.html?nogl2=1' % PORT); wait_ready()
    r = run('''const R=await H.createGcodeRenderer(document.createElement('canvas'));return{isNull:R===null}''')
    check(r.get('isNull') is True, 'createGcodeRenderer returns null when WebGL2 is unavailable')
    # bad wasm url -> null, no throw
    d.get('http://127.0.0.1:%d/tests/gcode-vg-harness.html' % PORT); wait_ready()
    r = run('''const R=await H.createGcodeRenderer(document.createElement('canvas'),{wasmUrl:'/nope/vg.wasm'});return{isNull:R===null}''')
    check(r.get('isNull') is True, 'createGcodeRenderer returns null when the wasm cannot be fetched')
    # 2M vertices
    r = run('''const N=2000000,rows=new Float32Array(N*16),u=new Uint32Array(rows.buffer);const L=20;let t0=performance.now();
      for(let i=0;i<N;i++){const o=i*16,l=Math.min(L-1,Math.floor(i/(N/L))),a=i*.0013;rows[o]=50+(30+ (i%1000)*.01)*Math.cos(a);rows[o+1]=50+(30+(i%1000)*.01)*Math.sin(a);rows[o+2]=.2*(l+1);rows[o+3]=.2;rows[o+4]=.45;rows[o+5]=30+i%90;rows[o+6]=rows[o+5];rows[o+7]=.1;rows[o+8]=i%100;rows[o+9]=210;
        u[o+11]=(i===0?0:10<<8)|(i%5===0?2:4);u[o+12]=i+1;u[o+13]=l;rows[o+14]=.01;rows[o+15]=.01}
      const tgen=performance.now()-t0;const R=await H.createGcodeRenderer(H.canvas);t0=performance.now();R.load(rows,{toolColors:['#ff0000'],colorPrintColors:[]});const tload=performance.now()-t0;
      t0=performance.now();R.render(H.view,H.proj);const trender=performance.now()-t0;const o={tgen,tload,trender,vc:R.vertexCount,lc:R.layerCount,s:R.stats(),ink:H.inked(H.canvas),tot:R.totalTime()};R.dispose();return o''')
    check(r.get('vc', 0) >= 2000000 and r['lc'] == 20 and r['ink'] > 100, '2M vertices load and draw (%d vertices, %d layers)' % (r.get('vc', 0), r.get('lc', 0)))
    print('LOAD 2M: load %.0f ms, first render %.0f ms, row generation %.0f ms; libvgcode cpu %.1f MB, gpu %.1f MB, wasm heap %.0f MB; total time %.0f s'
          % (r['tload'], r['trender'], r['tgen'], r['s']['cpuBytes'] / 1048576, r['s']['gpuBytes'] / 1048576, r['s']['heapBytes'] / 1048576, r['tot']))
finally:
    try: d.quit()
    except Exception: pass
    srv.terminate()
print('%d passed, %d failed' % (n_ok, len(bad)))
for m in bad: print('  FAIL: ' + m)
sys.exit(1 if bad else 0)
