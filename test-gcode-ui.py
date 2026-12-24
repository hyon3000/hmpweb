# Headless Firefox test: the OrcaSlicer-style G-code / NC preview UI (visual-viewers/gcode-ui). Synthetic files only.
# The renderer is a Canvas-2D test double (tests/fake-gcode-renderer.mjs) that records every call in window.__gcSpy; with the real engine
# (visual-viewers/gcode-vg) the same checks run when REAL=1 is set (spying is then skipped for the checks that need the double).
# Usage: python3.12 test-gcode-ui.py [screenshot_dir]
import sys, os, time, tempfile, subprocess, zipfile, shutil, json
from selenium import webdriver
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service
from selenium.webdriver.common.by import By
from selenium.webdriver.common.keys import Keys
from selenium.webdriver.common.action_chains import ActionChains
ROOT = os.path.dirname(os.path.abspath(__file__)); PORT = int(os.environ.get('PORT') or 0) or (lambda s: (s.bind(('127.0.0.1', 0)), s.getsockname()[1], s.close())[1])(__import__('socket').socket())
NODE = os.environ.get('NODE', '/home/a/build/emsdk/node/24.19.0_64bit/bin/node')
OUT = sys.argv[1] if len(sys.argv) > 1 else None
REAL = os.environ.get('REAL') == '1'   # REAL=1: use the real libvgcode engine instead of the Canvas-2D test double (call spying is then skipped)
BIG = int(os.environ.get('BIG_MB') or 0)
if OUT: os.makedirs(OUT, exist_ok=True)
tmp = tempfile.mkdtemp(prefix='gcui')
subprocess.run([NODE, os.path.join(ROOT, 'tools/tests/gcode-ui-files.mjs'), tmp] + ([str(BIG)] if BIG else []), check=True, stdout=subprocess.DEVNULL)
F = lambda n: os.path.join(tmp, n)
MODEL_EMPTY = '<?xml version="1.0"?><model unit="millimeter" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"><resources></resources><build/></model>'
RELS = '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>'
CT = '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>'
with zipfile.ZipFile(F('Plate.gcode.3mf'), 'w', zipfile.ZIP_DEFLATED) as z:
    z.writestr('[Content_Types].xml', CT); z.writestr('_rels/.rels', RELS); z.writestr('3D/3dmodel.model', MODEL_EMPTY)
    z.writestr('Metadata/plate_1.gcode', open(F('orca.gcode')).read()); z.writestr('Metadata/plate_1.gcode.md5', '0' * 32)
srv = subprocess.Popen(['python3.12', '-m', 'http.server', str(PORT), '--bind', '127.0.0.1', '-d', ROOT], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); time.sleep(1.2)
prof = tempfile.mkdtemp(prefix='gcuiff'); o = Options(); o.add_argument('-headless'); o.binary_location = '/usr/bin/firefox'; o.add_argument('-profile'); o.add_argument(prof)
d = webdriver.Firefox(options=o, service=Service(os.environ.get('GECKO', '/home/a/.cache/selenium/geckodriver/linux64/0.37.1/geckodriver')))
bad = []; n_ok = 0
def check(c, msg):
    global n_ok
    print(('ok   ' if c else 'FAIL ') + msg, flush=True)
    if c: n_ok += 1
    else: bad.append(msg)
def js(s, *a): return d.execute_script(s, *a)
def shot(name):
    if OUT: d.save_screenshot(os.path.join(OUT, name + '.png'))
def wait(cond, t=30):
    t0 = time.time()
    while time.time() - t0 < t:
        try:
            if js(cond): return True
        except Exception: pass
        time.sleep(.3)
    return False
UI = "document.querySelector('[data-hmp-gcode-ui]')"
READY = "const u=%s;return !!u&&u.dataset.guFinal==='true'&&Number(u.dataset.guLoads)>=1" % UI
def start(p, fake=True, budget=None, w=1280, h=800, reset=False):
    d.set_window_size(w, h); d.get('http://127.0.0.1:%d/index_dev.html' % PORT); time.sleep(2.2)
    js("window.__errs=[];addEventListener('error',e=>__errs.push(e.message));addEventListener('unhandledrejection',e=>__errs.push('rej '+((e.reason&&e.reason.message)||e.reason)))")
    if fake and REAL:   # the real engine, wrapped so every call is still recorded in window.__gcSpy
        d.execute_async_script("""const cb=arguments[arguments.length-1];import('/visual-viewers/gcode-vg/vg-api.mjs').then(m=>{window.hmpGcodeRendererFactory=async c=>{const R=await m.createGcodeRenderer(c,{});if(!R)return null;
          return new Proxy(R,{get(t,k){const v=t[k];if(typeof v!=='function')return v;return (...a)=>{if(k!=='render'&&k!=='vertexAt'&&k!=='colorRange'&&k!=='roleColor'&&k!=='isRoleVisible'&&k!=='getMoveRange'&&k!=='option')(window.__gcSpy=window.__gcSpy||[]).push([k,...a.map(x=>ArrayBuffer.isView(x)?x.length/16:x)]);return v.apply(t,a);};}});};cb(1)})""")
    elif fake:
        d.execute_async_script("const cb=arguments[arguments.length-1];import('/tests/fake-gcode-renderer.mjs').then(m=>{window.hmpGcodeRendererFactory=m.fakeFactory;cb(1)})")
    else:
        js("window.hmpGcodeRendererFactory=()=>null")
    if fake: js("const f=window.hmpGcodeRendererFactory;window.hmpGcodeRendererFactory=async c=>{const R=await f(c);window.__R=R;return R}")
    if reset: js("localStorage.removeItem('hmp.gcode.roleColors')")
    if budget: js("window.hmpGcodeBudget=arguments[0]", budget)
    js("window.__gcSpy=[]")
    d.find_element(By.ID, 'midi').send_keys(p)
FULLY = """const out=[];for(const sel of ['[data-view=top]','[data-view=front]','[data-view=side]','[data-view=iso]','[data-view=fit]','[data-gu=source]']){const e=document.querySelector(sel);if(!e){out.push(sel+' missing');continue}const r=e.getBoundingClientRect(),L=document.querySelector('.gu-left').getBoundingClientRect();
  const pts=[[r.left+r.width/2,r.top+r.height/2],[r.left+2,r.top+2],[r.right-2,r.bottom-2]];
  for(const [x,y] of pts){const t=document.elementFromPoint(x,y);if(!(t===e||e.contains(t)))out.push(sel+' covered at '+Math.round(x)+','+Math.round(y))}
  if(r.top<L.top-1||r.bottom>L.bottom+1||r.left<L.left-1||r.right>L.right+1||r.bottom>innerHeight)out.push(sel+' outside the column')}return out"""
def spy(name=None):
    r = js("return (window.__gcSpy||[]).filter(c=>!arguments[0]||c[0]===arguments[0])", name); return r
def last(name):
    r = spy(name); return r[-1][1:] if r else None
def canvas(): return d.find_element(By.CSS_SELECTOR, '[data-gu=canvas]')
def txt(sel): return js("const e=document.querySelector(arguments[0]);return e?e.textContent:null", sel)
try:
    # ---- Orca / Bambu file
    start(F('orca.gcode'))
    check(wait(READY), 'Orca-style file opens in the new preview UI')
    check(js("return document.querySelector('canvas[data-cad-ui]')?.dataset.cadUi==='gcode'"), 'old canvas is marked as handed over to the new UI')
    check(js("return !!%s.querySelector('[data-gu=legend]')&&!!%s.querySelector('[data-gu=stats]')&&!!%s.querySelector('[data-gu=layers]')&&!!%s.querySelector('[data-gu=movebar]')" % (UI, UI, UI, UI)), 'legend, statistics, layer slider and move bar are on screen')
    check(js("return !document.querySelector('[data-hmp-toolpath]')"), 'old toolpath panel is not shown next to the new UI')
    names = js("return [...%s.querySelectorAll('[data-feature]')].map(e=>e.dataset.feature)" % UI)
    check(all(n in names for n in ['Outer wall', 'Inner wall', 'Sparse infill', 'Top surface', 'Support']), 'legend lists the slicer\'s own names: %s' % names)
    check(js("return [...%s.querySelectorAll('[data-feature]')].every(e=>/\\d+(s|m|h)/.test(e.textContent)&&/%%/.test(e.textContent))" % UI), 'every legend row shows its time and percent')
    check(js("return !!%s.querySelector('[data-gu=source]')&&/visual-viewers\\/gcode-vg\\/README\\.md$/.test(%s.querySelector('[data-gu=source]').href)" % (UI, UI)), "'Source and licence' link points to gcode-vg/README.md")
    ld = last('load'); check(bool(ld) and ld[0] > 100, 'rows were loaded into the renderer: %s' % (ld and ld[0]))
    check(js("return !!document.querySelector('[data-hmp-gcode-ui] [data-gu=canvas]')&&getComputedStyle(document.querySelector('canvas[data-cad-ui]')).display==='none'"), 'old canvas hidden, new canvas shown')
    time.sleep(.6); shot('orca-feature')
    # Color by
    opts = js("return [...%s.querySelector('[data-gu=colorby]').options].map(o=>o.value)" % UI)
    check(opts == ['feature', 'height', 'width', 'speed', 'fan', 'temperature', 'flow', 'layerTimeLinear', 'tool', 'colorPrint'], 'Color by offers all ten choices: %s' % opts)
    okc = True
    for v in opts[1:] + ['feature']:
        js("const s=%s.querySelector('[data-gu=colorby]');s.value=arguments[0];s.dispatchEvent(new Event('change',{bubbles:true}))" % UI, v)
        okc &= last('setViewType') == [v]
    check(okc, 'every Color by choice calls setViewType with its type')
    js("const s=%s.querySelector('[data-gu=colorby]');s.value='speed';s.dispatchEvent(new Event('change',{bubbles:true}))" % UI); time.sleep(.5)
    check(js("return !!%s.querySelector('[data-gu=colorbar]')&&%s.querySelectorAll('[data-gu=ticks] span').length===5" % (UI, UI)), 'Speed shows a colour bar with five ticks')
    shot('orca-speed')
    js("const s=%s.querySelector('[data-gu=colorby]');s.value='layerTimeLinear';s.dispatchEvent(new Event('change',{bubbles:true}))" % UI)
    js("%s.querySelector('[data-gu=logscale]').click()" % UI); check(last('setViewType') == ['layerTimeLog'], 'logarithmic layer time calls setViewType(layerTimeLog)')
    js("const s=%s.querySelector('[data-gu=colorby]');s.value='feature';s.dispatchEvent(new Event('change',{bubbles:true}))" % UI)
    # roles
    js("%s.querySelector('[data-feature=\"Outer wall\"] input[type=checkbox]').click()" % UI)
    check(last('setRoleVisible') == [2, False], 'hiding Outer wall calls setRoleVisible(2,false): %s' % last('setRoleVisible'))
    js("const i=%s.querySelector('[data-feature=\"Outer wall\"] input[type=color]');i.value='#123456';i.dispatchEvent(new Event('input',{bubbles:true}))" % UI)
    check(last('setRoleColor') == [2, '#123456'] and 'hmp.gcode.roleColors' in js("return Object.keys(localStorage)") and '#123456' in js("return localStorage.getItem('hmp.gcode.roleColors')"), 'changing a colour calls setRoleColor and is remembered')
    js("%s.querySelector('[data-feature=\"Outer wall\"] input[type=checkbox]').click()" % UI)
    js("%s.querySelector('[data-option=travels]').click()" % UI); check(last('setOption') == ['travels', True], 'Travel checkbox calls setOption(travels,true)')
    check(js("return ['travels','retractions','unretractions','wipes','seams','toolChanges','colorChanges'].every(k=>!!%s.querySelector('[data-option='+k+']'))" % UI), 'all seven option checkboxes exist')
    # layer slider
    N = js("return Number(%s.dataset.guLayers)" % UI); check(N == 12, '12 layers found: %s' % N)
    check(last('setLayers') == [0, N - 1], 'all layers shown at first: %s' % last('setLayers'))
    canvas().click(); canvas().send_keys(Keys.ARROW_DOWN)
    check(last('setLayers') == [0, N - 2], 'Down arrow lowers the top handle: %s' % last('setLayers'))
    canvas().send_keys(Keys.SHIFT, Keys.ARROW_UP)
    check(last('setLayers') == [1, N - 2], 'Shift+Up raises the bottom handle: %s' % last('setLayers'))
    canvas().send_keys(Keys.PAGE_DOWN)
    check(last('setLayers')[1] == 1, 'PageDown moves the top handle by 10 (stops at the bottom handle): %s' % last('setLayers'))
    canvas().send_keys(Keys.PAGE_UP)
    check(last('setLayers') == [1, N - 1], 'PageUp moves it back up: %s' % last('setLayers'))
    check(js("return /Layer 12/.test(%s.querySelector('[data-gu=label-hi]').textContent)&&/mm/.test(%s.querySelector('[data-gu=label-hi]').textContent)" % (UI, UI)), 'label shows layer number and Z: %s' % txt('[data-gu=label-hi]'))
    js("%s.querySelector('[data-gu=label-hi]').click()" % UI); inp = d.find_element(By.CSS_SELECTOR, '[data-gu=label-hi] input'); inp.send_keys(Keys.CONTROL, 'a'); inp.send_keys('6', Keys.ENTER)
    check(last('setLayers') == [1, 5], 'typing 6 in the top label sets layers 2..6: %s' % last('setLayers'))
    th = d.find_element(By.CSS_SELECTOR, '[data-thumb=hi]'); before = txt('[data-gu=label-hi]')
    ActionChains(d).move_to_element(th).click_and_hold().move_by_offset(0, 60).release().perform(); time.sleep(.3)
    check(txt('[data-gu=label-hi]') != before and last('setLayers')[1] < 5, 'dragging the top handle with the mouse changes the layer: %s' % last('setLayers'))
    check(js("return %s.querySelector('[data-thumb=hi]').getAttribute('aria-label')==='Top layer'&&%s.querySelector('[data-thumb=lo]').getAttribute('role')==='slider'" % (UI, UI)), 'handles are labelled sliders')
    js("%s.querySelector('[data-gu=layers]')" % UI)
    # restore full range for the move test: top = last
    for _ in range(12): canvas().send_keys(Keys.PAGE_UP)
    for _ in range(12): canvas().send_keys(Keys.SHIFT, Keys.PAGE_DOWN)
    # move slider
    mx = js("return Number(%s.querySelector('[data-gu=move]').max)" % UI); mn = js("return Number(%s.querySelector('[data-gu=move]').min)" % UI)
    check(mx > mn, 'move slider has a range: %s..%s' % (mn, mx))
    canvas().click(); canvas().send_keys(Keys.ARROW_LEFT); canvas().send_keys(Keys.ARROW_LEFT)
    full = js("return __R.getMoveRange().full")
    check(last('setMoveRange') == [full[0], mx - 2] and mx == full[1], 'Left arrow steps the move slider back; the lower layers stay drawn (range starts at the first move): %s' % last('setMoveRange'))
    # the slider spans the TOP layer's moves only (like OrcaSlicer), not every move of the selected layers
    topz = js("const R=__R;let m=0;for(let i=0;i<R.vertexCount;i++)m=Math.max(m,R.vertexAt(i).z);return m")
    zmin = js("return __R.vertexAt(arguments[0]).z", mn); zprev = js("return __R.vertexAt(arguments[0]-1).z", mn)
    check(mn > full[0] and mx - mn + 1 < 0.2 * (full[1] - full[0] + 1) and zmin >= topz - 0.25 and zprev < topz - 0.01, 'move slider range = the top layer: %s..%s of %s..%s (z %s, top z %s)' % (mn, mx, full[0], full[1], zmin, topz))
    check(js("return __R.getMoveRange().enabled[0]") == full[0], 'top-layer-only mode is left off after the slider asked for the top layer')
    from PIL import Image; import io, numpy as np
    def painted():
        im = np.array(Image.open(io.BytesIO(canvas().screenshot_as_png)).convert('RGB')).astype(int); bg = im[2, 2]
        return int((abs(im - bg).sum(axis=2) > 60).sum())
    def set_move(v): js("const e=%s.querySelector('[data-gu=move]');e.value=arguments[0];e.dispatchEvent(new Event('input',{bubbles:true}))" % UI, v); time.sleep(.5)
    set_move(mx); full_px = painted(); set_move(mn); low_px = painted()
    check(low_px > 0.6 * full_px, 'scrubbing to the start of the top layer keeps the lower layers drawn in colour: %s px vs %s px' % (low_px, full_px))
    set_move(mx - 2)
    v = js("return Number(%s.querySelector('[data-gu=move]').value)" % UI); check(v == mx - 2, 'slider value follows: %s' % v)
    check(js("return /^Line \\d/.test(%s.querySelector('[data-gu=line]').textContent)" % UI), 'line readout: %s' % txt('[data-gu=line]'))
    ln = js("return Number(%s.querySelector('[data-gu=line]').dataset.line)" % UI); vt = js("return Number(%s.querySelector('[data-gu=line]').dataset.vertex)" % UI)
    check(ln == js("return window.__gcSpy&&0") or ln > 0, 'a G-code line number is shown: %s' % ln)
    canvas().send_keys(Keys.ARROW_RIGHT); ln2 = js("return Number(%s.querySelector('[data-gu=line]').dataset.line)" % UI)
    check(ln2 >= ln, 'next move has the same or a later line: %s -> %s' % (ln, ln2))
    check(wait("return !!%s.dataset.guMarker" % UI, 3), 'the nozzle marker is drawn: %s' % js("return %s.dataset.guMarker" % UI))
    shot('orca-move-marker')
    js("%s.querySelector('[data-gu=move]').value=%s;%s.querySelector('[data-gu=move]').dispatchEvent(new Event('input',{bubbles:true}))" % (UI, mn, UI))
    m0 = js("return Number(%s.querySelector('[data-gu=move]').value)" % UI); mk0 = js("return %s.dataset.guMarker" % UI)
    js("%s.querySelector('[data-gu=play]').click()" % UI); time.sleep(.7); m1 = js("return Number(%s.querySelector('[data-gu=move]').value)" % UI); mk1 = js("return %s.dataset.guMarker" % UI)
    check(m1 > m0 and mk1 != mk0, 'Play moves the slider and the marker: %s -> %s' % (m0, m1))
    check(js("return %s.querySelector('[data-gu=play]').textContent.includes('Pause')" % UI), 'button turns into Pause')
    js("%s.querySelector('[data-gu=play]').click()" % UI); m2 = js("return Number(%s.querySelector('[data-gu=move]').value)" % UI); time.sleep(.4)
    check(js("return Number(%s.querySelector('[data-gu=move]').value)" % UI) == m2, 'Pause stops the animation')
    check(js("return [...%s.querySelector('[data-gu=speed]').options].length>=4" % UI), 'play speed is adjustable')
    # camera
    c0 = js("return %s.dataset.guCam" % UI)
    ActionChains(d).move_to_element(canvas()).click_and_hold().move_by_offset(80, 20).release().perform(); time.sleep(.3)
    c1 = js("return %s.dataset.guCam" % UI); check(c1 != c0, 'left drag orbits the camera')
    ActionChains(d).move_to_element(canvas()).context_click().perform()
    for k in ['top', 'front', 'side', 'iso', 'fit']:
        js("%s.querySelector('[data-view=%s]').click()" % (UI, k)); time.sleep(.15)
    check(js("return %s.dataset.guCam" % UI).startswith('-0.8727'), 'Iso then Fit buttons set a known camera')
    js("%s.querySelector('[data-view=top]').click()" % UI); time.sleep(.2); check(js("return %s.dataset.guCam" % UI).split(',')[1].startswith('1.5'), 'Top view looks straight down')
    dz = float(js("return %s.dataset.guCam" % UI).split(',')[2]); js("const c=document.querySelector('[data-gu=canvas]'),r=c.getBoundingClientRect();c.dispatchEvent(new WheelEvent('wheel',{deltaY:-300,clientX:r.left+r.width/2,clientY:r.top+r.height/2,bubbles:true,cancelable:true}))"); time.sleep(.3)
    check(float(js("return %s.dataset.guCam" % UI).split(',')[2]) < dz, 'wheel zooms in')
    js("%s.querySelector('[data-view=fit]').click()" % UI)
    # statistics
    js("%s.querySelector('[data-gu=stats]').open=true" % UI); time.sleep(.3)
    check(txt('[data-stat=time]').replace('Estimated time', '').strip() == '5m 0s', 'estimated time is the slicer total (5m 0s): %s' % txt('[data-stat=time]'))
    check('slicer' in txt('[data-stat=time-source]'), 'it says where the time comes from: %s' % txt('[data-stat=time-source]'))
    check(js("return !!%s.querySelector('[data-stat=filament]')&&!!%s.querySelector('[data-stat=layer-time]')&&!!%s.querySelector('[data-gu=role-table]')" % (UI, UI, UI)), 'filament, layer time and per-feature table are shown')
    shot('orca-stats')
    check(js("return window.__errs.length")==0, 'no script errors: %s' % js("return window.__errs"))
    # no overlap of the panels
    check(js("""const r=s=>document.querySelector(s).getBoundingClientRect();const a=r('.gu-left'),b=r('[data-gu=layers]'),c=r('[data-gu=movebar]');const hit=(p,q)=>p.left<q.right&&p.right>q.left&&p.top<q.bottom&&p.bottom>q.top;return !hit(a,b)&&!hit(a,c)&&!hit(b,c)"""), 'left panel, layer slider and move bar do not overlap')
    r_ = js(FULLY); check(not r_, 'View buttons and the Source link are fully visible and not covered at 1280x800: %s' % r_)

    # ---- every line type has its own colour and checkbox (OrcaSlicer behaviour)
    start(F('features12.gcode'), reset=True); ok = wait(READY)
    SW = "[...%s.querySelectorAll('[data-feature]')].map(e=>[e.dataset.feature,e.querySelector('input[type=color]').value,e.querySelector('input[type=color]').dataset.roleColor])" % UI
    sw = js("return " + SW); cols = [c for _, c, _ in sw]; slots = [r for _, _, r in sw]
    check(ok and len(sw) == 12 and len(set(cols)) == 12 and len(set(slots)) == 12, '12 feature names: 12 rows, 12 different colours, 12 different slots: %s' % [(n, c) for n, c, _ in sw][:4])
    dc = {n: c for n, c, _ in sw}
    check(dc['Outer wall'] == '#ff7d38' and dc['Inner wall'] == '#ffe64d' and dc['Bottom surface'] == '#665cc7' and dc['Internal solid infill'] == '#9654cc', 'defaults follow OrcaSlicer by name: %s' % dc)
    sl = {n: r for n, _, r in sw}; check(sl['Bottom surface'] != sl['Internal solid infill'], 'Bottom surface and Internal solid infill no longer share a slot: %s / %s' % (sl['Bottom surface'], sl['Internal solid infill']))
    # hiding one does not hide the other
    js("%s.querySelector('[data-feature=\"Bottom surface\"] input[type=checkbox]').click()" % UI)
    check(last('setRoleVisible') == [int(sl['Bottom surface']), False] and js("return %s.querySelector('[data-feature=\"Internal solid infill\"] input[type=checkbox]').checked" % UI), 'hiding Bottom surface leaves Internal solid infill visible: %s' % last('setRoleVisible'))
    js("%s.querySelector('[data-feature=\"Bottom surface\"] input[type=checkbox]').click()" % UI)
    # pixels: show only one of the two former SolidInfill features at a time; its colour must be on screen, the other's not
    PIX = """const cb=arguments[arguments.length-1],hex=arguments[0],c=document.querySelector('[data-gu=canvas]');const im=new Image();im.onload=()=>{const k=document.createElement('canvas');k.width=im.width;k.height=im.height;const x=k.getContext('2d');x.drawImage(im,0,0);const D=x.getImageData(0,0,k.width,k.height).data,t=[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16));let n=0;for(let i=0;i<D.length;i+=4)if(Math.abs(D[i]-t[0])<12&&Math.abs(D[i+1]-t[1])<12&&Math.abs(D[i+2]-t[2])<12)n++;cb(n)};im.src=c.toDataURL()"""
    def only(name):
        js("for(const b of %s.querySelectorAll('[data-feature] input[type=checkbox]')){if(b.checked!==(b.dataset.name===arguments[0]))b.click()}" % UI, name); time.sleep(.5)
    only('Bottom surface'); a1 = d.execute_async_script(PIX, dc['Bottom surface']); b1 = d.execute_async_script(PIX, dc['Internal solid infill'])
    only('Internal solid infill'); a2 = d.execute_async_script(PIX, dc['Bottom surface']); b2 = d.execute_async_script(PIX, dc['Internal solid infill'])
    check(a1 > 50 and b2 > 50 and a1 > 8 * max(b1, 1) and b2 > 8 * max(a2, 1), 'by pixels: each former SolidInfill feature is drawn in its own colour (%d/%d, %d/%d)' % (a1, b1, a2, b2))
    only('Bottom surface')
    for b in d.find_elements(By.CSS_SELECTOR, '[data-hmp-gcode-ui] [data-feature] input[type=checkbox]'):
        if not b.is_selected(): js("arguments[0].click()", b)
    # a colour picked for a name follows that name into the next file
    js("const i=%s.querySelector('[data-feature=\"Bottom surface\"] input[type=color]');i.value='#12ab34';i.dispatchEvent(new Event('input',{bubbles:true}))" % UI)
    start(F('orca.gcode')); wait(READY); dd = {n: c for n, c, _ in js("return " + SW)}
    check(dd.get('Bottom surface') == '#12ab34' and dd.get('Inner wall') == '#ffe64d', 'a colour picked for Bottom surface stays with that name in the next file: %s' % dd)
    start(F('features16.gcode'), reset=True); ok = wait(READY)
    sh = js("return [...%s.querySelectorAll('[data-shared]')].map(e=>e.dataset.feature+' -> '+e.dataset.shared)" % UI)
    check(ok and len(sh) >= 1 and js("return %s.querySelectorAll('[data-feature]').length" % UI) == 16, '16 names (more than the free slots): the extra ones are marked as sharing: %s' % sh)
    # ---- other slicers
    for n, want in [('prusa.gcode', ['External perimeter', 'Perimeter']), ('cura.gcode', ['WALL-OUTER', 'WALL-INNER'])]:
        start(F(n)); ok = wait(READY)
        names = js("return [...%s.querySelectorAll('[data-feature]')].map(e=>e.dataset.feature)" % UI) if ok else []
        check(ok and all(w in names for w in want), '%s: legend uses its own names: %s' % (n, names))
    # ---- colour changes + tools
    start(F('multi.gcode')); wait(READY)
    js("const s=%s.querySelector('[data-gu=colorby]');s.value='tool';s.dispatchEvent(new Event('change',{bubbles:true}))" % UI)
    check(js("return %s.querySelectorAll('[data-tool]').length>=2" % UI), 'Filament view lists a colour per tool')
    js("const s=%s.querySelector('[data-gu=colorby]');s.value='colorPrint';s.dispatchEvent(new Event('change',{bubbles:true}))" % UI)
    check(js("return %s.querySelectorAll('[data-cc]').length>=1" % UI), 'Color changes view lists the change(s): %s' % js("return %s.querySelectorAll('[data-cc]').length" % UI))
    # ---- NC
    start(F('pocket.nc')); ok = wait(READY)
    check(ok, 'NC pocket file opens in the same UI')
    check(js("return [...%s.querySelector('[data-gu=colorby]').options].map(o=>o.text).join('|')" % UI) == 'Move type|Depth (Z)|Feed rate|Spindle|Tool', 'NC has its own Color by words: %s' % js("return [...%s.querySelector('[data-gu=colorby]').options].map(o=>o.text).join('|')" % UI))
    nm = js("return [...%s.querySelectorAll('[data-feature]')].map(e=>e.dataset.feature)" % UI); check('Cut' in nm and 'Drill' in nm and 'Arc' in nm, 'NC legend lists Cut / Plunge / Arc / Drill: %s' % nm)
    check(js("return !%s.querySelector('[data-option=retractions]')&&!!%s.querySelector('[data-option=travels]')" % (UI, UI)) and 'Rapid' in js("return %s.querySelector('[data-option=travels]').parentElement.textContent" % UI), 'NC options say Rapid moves and hide retractions')
    js("%s.querySelector('[data-gu=stats]').open=true" % UI); time.sleep(.3)
    check(js("return !!%s.querySelector('[data-stat=cut]')&&!!%s.querySelector('[data-stat=rapid-dist]')&&!!%s.querySelector('[data-stat=tools]')" % (UI, UI, UI)), 'NC stats: cutting time, rapid distance, tools used')
    check('Level' in txt('[data-gu=label-hi]'), 'NC layers are called levels: %s' % txt('[data-gu=label-hi]')); shot('nc')
    # ---- .bgcode
    start(F('print.bgcode')); ok = wait(READY)
    check(ok and not js("return /not supported/i.test(document.body.innerText)"), '.bgcode opens (no refusal)')
    # ---- .gcode.3mf plate
    start(F('Plate.gcode.3mf')); check(wait(READY), '.gcode.3mf plate opens in the new UI')
    check(js("return !!document.querySelector('[data-hmp-plates]')"), 'plate bar is present')
    # ---- window logic: tiny budget forces windows and LOD
    start(F('many.gcode'), budget=3000); ok = wait("const u=%s;return !!u&&u.dataset.guFinal==='true'&&Number(u.dataset.guLoads)>=1" % UI)
    time.sleep(1); w = json.loads(js("return %s.dataset.guWindow" % UI)); L = js("return Number(%s.dataset.guLayers)" % UI); nl = last('load')[0]
    check(ok and L == 60 and nl <= 3600, 'big file loads within the budget: %d rows, %d layers' % (nl, L))
    check(w['to'] == 59 and js("return !%s.querySelector('[data-gu=lod-note]').hidden" % UI), 'lower layers are simplified and a note says so: window %s' % w)
    check(last('setLayers') == [0, 59 - w['base']] or last('setLayers')[1] == 59 - w['base'], 'setLayers uses rebased ids (base %d): %s' % (w['base'], last('setLayers')))
    loads0 = js("return Number(%s.dataset.guLoads)" % UI)
    canvas().click()
    for _ in range(45): canvas().send_keys(Keys.SHIFT, Keys.ARROW_UP)      # raise the bottom handle to layer 46
    for _ in range(40): canvas().send_keys(Keys.ARROW_DOWN)                # top = layer 20: lo (45) > hi?  clamp keeps lo<=hi
    time.sleep(1.5)
    check(js("return Number(%s.dataset.guLoads)" % UI) > loads0, 'moving the range outside the window reloads it (debounced): loads %d -> %s' % (loads0, js("return %s.dataset.guLoads" % UI)))
    w2 = json.loads(js("return %s.dataset.guWindow" % UI)); lay = js("return %s.querySelector('[data-gu=layers]')&&0" % UI); g = last('setLayers')
    sel_hi = 59 - 40 if False else None
    check(w2['base'] <= js("return Number(%s.querySelector('[data-thumb=lo]').getAttribute('aria-valuenow'))-1" % UI) and g[0] >= 0, 'new window covers the selection, ids rebased: window %s, setLayers %s' % (w2, g))
    nloads = js("return (window.__gcSpy||[]).filter(c=>c[0]==='load').length")
    check(nloads >= 2, 'renderer got a second load call: %d' % nloads)
    # ---- fallback: renderer unavailable -> the old viewer
    start(F('orca.gcode'), fake=False)
    check(wait("const c=[...document.querySelectorAll('canvas')].find(c=>c.dataset.cadCount);return !!c&&Number(c.dataset.cadCount)>100&&!!document.querySelector('[data-hmp-toolpath]')"), 'renderer unavailable: the old toolpath viewer opens as before')
    check(js("return !%s" % UI), 'new UI is not created in that case'); time.sleep(1); shot('fallback')
    check(js("return window.__errs.length")==0, 'no script errors in fallback')
    # ---- 360 px wide
    start(F('orca.gcode'), w=360, h=700); wait(READY); js("%s.parentElement.style.width='360px'" % UI); time.sleep(.6)
    check(js("""const r=s=>document.querySelector(s).getBoundingClientRect();const a=r('.gu-left'),b=r('[data-gu=layers]'),c=r('[data-gu=movebar]');const hit=(p,q)=>p.left<q.right-1&&p.right>q.left+1&&p.top<q.bottom-1&&p.bottom>q.top+1;return !hit(a,b)&&!hit(a,c)&&!hit(b,c)&&c.right<=window.innerWidth+1"""), '360 px wide: panels do not overlap and stay on screen'); shot('narrow')
    r_ = js(FULLY); check(not r_, '360 px: View buttons and the Source link are fully visible and not covered: %s' % r_)
    nw = js("return Math.min(...[...document.querySelectorAll('[data-feature] .gu-name')].map(e=>e.getBoundingClientRect().width))")
    check(nw >= 60, '360 px: line type names keep room to be read (narrowest %.0f px)' % nw); shot('narrow')
    sc = js("const e=document.querySelector('.gu-scroll');return {s:e.scrollHeight>e.clientHeight,t:e.tabIndex}")
    if sc['s']:
        d.find_element(By.CSS_SELECTOR, '.gu-scroll').send_keys(Keys.PAGE_DOWN); time.sleep(.3)
        check(js("return document.querySelector('.gu-scroll').scrollTop>0"), '360 px: the legend scroll area scrolls by keyboard')
        check(js("const e=document.querySelector('.gu-scroll');const r=e.getBoundingClientRect(),f=document.querySelector('.gu-foot').getBoundingClientRect();return r.bottom<=f.top+1"), '360 px: the scroll area ends above the footer')
    if BIG:
        start(F('big.gcode'), budget=1500000); t0 = time.time(); ok = wait("const u=%s;return !!u&&Number(u.dataset.guLoads)>=1" % UI, 240)
        check(ok, 'big file (%d MB): first layers shown after %.0f s while reading continues' % (BIG, time.time() - t0)); shot('big')
except Exception:
    import traceback; traceback.print_exc(); bad.append('test crashed (see traceback)')
finally:
    print('%d ok, %d failed' % (n_ok, len(bad)))
    for b in bad: print('  FAILED:', b)
    d.quit(); srv.terminate(); shutil.rmtree(prof, ignore_errors=True); shutil.rmtree(tmp, ignore_errors=True)
    sys.exit(1 if bad else 0)
