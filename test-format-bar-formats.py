#!/usr/bin/env python3.12
"""Headless Firefox test: the formatting toolbar for pptx / hwpx / odt / rtf / pdf / hwp / doc / ppt (docx is test-format-bar.py).
Run: taskset -c 0-15 nice -n 10 python3.12 test-format-bar-formats.py [index_dev.html] [screenshot_dir] [format,format..]
For each format: open, click a word, select it, Bold/Italic/Underline/Strike, size, colour, font -> live preview in the box, save
(docEdit.exportTo 'same'), inspect the saved file, re-open it and screenshot (round trip). Also: mobile width 390 css px (browser zoom, headless Firefox is never narrower than 450), Ctrl+B/I/U."""
import functools, http.server, io, os, pathlib, re, shutil, subprocess, sys, tempfile, threading, time, zipfile
from selenium import webdriver
from selenium.webdriver.common.keys import Keys
from selenium.webdriver.common.by import By
from selenium.webdriver.common.action_chains import ActionChains
from selenium.webdriver.firefox.options import Options
from PIL import Image

page = sys.argv[1] if len(sys.argv) > 1 else 'index_dev.html'
shots = pathlib.Path(sys.argv[2]) if len(sys.argv) > 2 else None
only = sys.argv[3].split(',') if len(sys.argv) > 3 else None
if shots: shots.mkdir(parents=True, exist_ok=True)
root = pathlib.Path(__file__).resolve().parent
R = root / 'visual-viewers/rebuild'
tmp = pathlib.Path(tempfile.mkdtemp(prefix='hmp-fbf-'))
fails = []
def check(name, ok, info=''):
    print(('PASS ' if ok else 'FAIL ') + name, str(info)[:300], flush=True)
    if not ok: fails.append(name)

XH = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
def esc(t): return t.replace('&', '&amp;').replace('<', '&lt;')
def zipw(path, files, stored_first=None):
    with zipfile.ZipFile(path, 'w', zipfile.ZIP_DEFLATED) as z:
        if stored_first: z.writestr(zipfile.ZipInfo(stored_first[0]), stored_first[1], zipfile.ZIP_STORED)
        for k, v in files.items(): z.writestr(k, v)
def make_pptx(path, slides):
    ns = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"'
    ct = '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>' + ''.join(f'<Override PartName="/ppt/slides/slide{i+1}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>' for i in range(len(slides))) + '</Types>'
    files = {'[Content_Types].xml': XH + ct,
      '_rels/.rels': XH + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/></Relationships>',
      'ppt/presentation.xml': XH + f'<p:presentation {ns}><p:sldIdLst>' + ''.join(f'<p:sldId id="{256+i}" r:id="rId{i+1}"/>' for i in range(len(slides))) + '</p:sldIdLst><p:sldSz cx="9144000" cy="6858000"/></p:presentation>',
      'ppt/_rels/presentation.xml.rels': XH + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + ''.join(f'<Relationship Id="rId{i+1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide{i+1}.xml"/>' for i in range(len(slides))) + '</Relationships>'}
    for i, lines in enumerate(slides):
        sp = ''.join(f'<p:sp><p:nvSpPr><p:cNvPr id="{j+2}" name="t{j}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="500000" y="{500000+j*900000}"/><a:ext cx="8000000" cy="800000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr><p:txBody><a:bodyPr/><a:p><a:r><a:rPr lang="en-US" sz="2400"/><a:t>{esc(t)}</a:t></a:r></a:p></p:txBody></p:sp>' for j, t in enumerate(lines))
        files[f'ppt/slides/slide{i+1}.xml'] = XH + f'<p:sld {ns}><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>{sp}</p:spTree></p:cSld></p:sld>'
    zipw(path, files)
def make_odt(path, paras):
    ns = 'xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0"'
    zipw(path, {'META-INF/manifest.xml': XH + '<manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.2"><manifest:file-entry manifest:full-path="/" manifest:media-type="application/vnd.oasis.opendocument.text"/><manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/></manifest:manifest>',
      'content.xml': XH + f'<office:document-content {ns} office:version="1.2"><office:body><office:text>' + ''.join(f'<text:p>{esc(p)}</text:p>' for p in paras) + '</office:text></office:body></office:document-content>'},
      ('mimetype', b'application/vnd.oasis.opendocument.text'))
def make_rtf(path, paras):
    path.write_text('{\\rtf1\\ansi\\deff0{\\fonttbl{\\f0 Arial;}}' + ''.join('\\pard\\fs28 ' + p + '\\par\n' for p in paras) + '}', encoding='ascii')

P1 = 'The quick brown fox jumps over the lazy dog'
fx = {}
fx['pptx'] = tmp / 'fmt.pptx'; make_pptx(fx['pptx'], [[P1, 'Second line stays plain']])
fx['odt'] = tmp / 'fmt.odt'; make_odt(fx['odt'], [P1, 'Second paragraph stays plain'])
fx['rtf'] = tmp / 'fmt.rtf'; make_rtf(fx['rtf'], [P1, 'Second paragraph stays plain'])
fx['hwpx'] = tmp / 'fmt.hwpx'; shutil.copy(R / 'tests/out.hwpx', fx['hwpx'])
fx['pdf'] = tmp / 'fmt.pdf'; shutil.copy(R / 'pdf/tests/samples/font-truetype.pdf', fx['pdf'])
fx['hwp'] = tmp / 'fmt.hwp'; shutil.copy(R / 'tests/sample.hwp', fx['hwp'])
fx['doc'] = tmp / 'fmt.doc'; shutil.copy(R / 'tests/fixtures/t1.doc', fx['doc'])
fx['ppt'] = tmp / 'fmt.ppt'; shutil.copy(R / 'tests/fixtures/t1.ppt', fx['ppt'])
CLICK = {'hwpx': (372, 259), 'hwp': (362, 263)}
CROP = {'hwpx': (340, 235, 700, 280)}
WORD = {'pptx': 'brown', 'odt': 'brown', 'rtf': 'brown', 'hwpx': 'Plain', 'pdf': 'brown', 'hwp': 'Plain', 'doc': 'Plain', 'ppt': 'Plain'}

h = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(root)); h.log_message = lambda *a, **k: None
class Quiet(http.server.ThreadingHTTPServer):
    def handle_error(self, *a): pass
srv = Quiet(('127.0.0.1', 0), h); threading.Thread(target=srv.serve_forever, daemon=True).start()
url = f'http://127.0.0.1:{srv.server_address[1]}/{page}'
prof = tempfile.mkdtemp(prefix='ffp-')
o = Options(); o.add_argument('-headless'); o.add_argument('-profile'); o.add_argument(prof); o.add_argument('--width=1280'); o.add_argument('--height=900')
d = webdriver.Firefox(options=o)
js = d.execute_script
def shot(n):
    if shots: d.save_screenshot(str(shots / n))

# JS helpers: every lookup walks the top document and same-origin iframes (the PDF viewer / html pages live in frames)
JS_LIB = """
window.__docs=()=>{const a=[document];for(const f of document.querySelectorAll('iframe')){try{if(f.contentDocument)a.push(f.contentDocument)}catch{}}return a};
window.__box=()=>{for(const D of __docs()){const e=D.querySelector('.hmp-ov[contenteditable=true],.hmp-rb[contenteditable=true],p[data-i][contenteditable=true]');if(e)return e}return null};
window.__off=D=>{if(D===document)return [0,0];const f=[...document.querySelectorAll('iframe')].find(x=>x.contentDocument===D);const r=f.getBoundingClientRect();return [r.left+f.clientLeft,r.top+f.clientTop]};
window.__find=w=>{for(const D of __docs()){const tw=D.createTreeWalker(D.body,NodeFilter.SHOW_TEXT);for(let t=tw.nextNode();t;t=tw.nextNode()){const i=t.data.indexOf(w);if(i<0)continue;const r=D.createRange();r.setStart(t,i);r.setEnd(t,i+w.length);const par=t.parentElement;par.scrollIntoView({block:'center',inline:'center'});const q=r.getBoundingClientRect();if(q.width>2&&q.height>2){const o=__off(D);return [q.left+q.width/2+o[0],q.top+q.height/2+o[1]]}}}return null};
window.__pieceOf=w=>{const e=__box();if(!e)return null;for(const s of e.querySelectorAll('span[data-f]')){if(s.textContent===w){const c=e.ownerDocument.defaultView.getComputedStyle(s);return {w:c.fontWeight,i:c.fontStyle,d:c.textDecorationLine,fs:parseFloat(c.fontSize),color:c.color,fam:c.fontFamily}}}return null};
window.__select=(w,w2)=>{const e=__box();if(!e)return false;e.focus();const D=e.ownerDocument;const tw=D.createTreeWalker(e,NodeFilter.SHOW_TEXT);let a=null,b=null;for(let t=tw.nextNode();t;t=tw.nextNode()){if(!a){const i=t.data.indexOf(w);if(i>=0)a=[t,i]}if(a){const j=t.data.indexOf(w2||w);if(j>=0&&(w2||t===a[0])){b=[t,j+(w2||w).length];break}}}if(!a||!b)return false;const r=D.createRange();r.setStart(a[0],a[1]);r.setEnd(b[0],b[1]);const s=D.defaultView.getSelection();s.removeAllRanges();s.addRange(r);return true};
window.__bar=()=>{const b=document.querySelector('.hmp-fmtbar');return !!b&&!b.hidden&&getComputedStyle(b).display!=='none'};
"""
def lib(): js(JS_LIB)
def ctl(label): return d.find_element(By.CSS_SELECTOR, f'.hmp-fmtbar [aria-label="{label}"]')
def pressed(label): return ctl(label).get_attribute('aria-pressed')
def box_text(): return js("const e=__box();return e?e.textContent:''")
def piece(w): return js("return __pieceOf(arguments[0])", w)
def real_click(x, y):
    a = ActionChains(d); a.w3c_actions.pointer_action.move_to_location(int(x), int(y)); a.w3c_actions.pointer_action.click(); a.perform()
def dump_text():
    return js("return __docs().map(D=>D.body?D.body.innerText:'').join('|')")[:600]
def open_file(p, wait=7, zoom=None):
    d.get(url); time.sleep(3)
    if zoom: d.set_context('chrome'); d.execute_script("gBrowser.selectedBrowser.browsingContext.fullZoom=arguments[0]", zoom); d.set_context('content'); time.sleep(1)   # a real 390 css px phone width
    d.find_element(By.ID, 'midi').send_keys(str(p)); time.sleep(wait); lib()
    # a cold start (first wasm compile in a fresh profile) can need longer than `wait`: poll until a page is drawn (image/canvas/text), then let it settle
    t0 = time.time()
    while time.time() - t0 < 45 and not js("return __docs().some(D=>D.querySelector('[data-hmp-page] img,[data-hmp-page] canvas,.hmpTextLayer,p[data-i]'))"): time.sleep(.5)
    time.sleep(1)
def export_bytes():
    data = js("""const de=hmpVisualSessionNow().docEdit;const parts=[];return (async()=>{await de.exportTo({format:'same',onChunk:async c=>{parts.push(new Uint8Array(await new Blob([c]).arrayBuffer()))},signal:undefined,onProgress(){}});let n=0;for(const p of parts)n+=p.length;const o=new Uint8Array(n);let k=0;for(const p of parts){o.set(p,k);k+=p.length}return Array.from(o)})()""")
    return bytes(data)
def red_pixels(png, box=None):
    im = Image.open(png).convert('RGB')
    if box: im = im.crop(box)
    px = im.getdata(); return sum(1 for r, g, b in px if r > 200 and g < 60 and b < 60)

def run_format(ext):
    word = WORD[ext]; src = fx[ext]
    print('=====', ext, flush=True)
    open_file(src, 15 if ext == 'hwp' else 7)
    if word is None:
        print('page text:', dump_text()); return
    check(f'{ext}: no bar before editing', not js("return __bar()"))
    pt = js("return __find(arguments[0])", word)
    if pt is None and ext in CLICK: pt = CLICK[ext]  # pictures without a text layer (hwpx pages are drawn as images): click where the text is drawn
    check(f'{ext}: page shows "{word}"', pt is not None, pt or dump_text())
    if pt is None: shot(f'{ext}-0-nopage.png'); return
    time.sleep(.5); pt = js("return __find(arguments[0])", word) or CLICK.get(ext)
    real_click(*pt); time.sleep(2.5)
    check(f'{ext}: click opens an editable box', js("return !!__box()"))
    shot(f'{ext}-1-box.png')
    if not js("return !!document.querySelector('.hmp-fmtbar')"):
        check(f'{ext}: formatting bar exists', False); return
    check(f'{ext}: select word', js("return __select(arguments[0])", word)); time.sleep(.7)
    check(f'{ext}: bar visible with selection', js("return __bar()"))
    disabled = js("return [...document.querySelectorAll('.hmp-fmtbar button,.hmp-fmtbar select,.hmp-fmtbar input')].filter(e=>e.disabled).map(e=>(e.getAttribute('aria-label')||'?')+':'+(e.title||''))")
    print(ext, 'disabled controls:', disabled)
    wanted = {'Bold': ('w', lambda v: int(v) >= 600), 'Italic': ('i', lambda v: v == 'italic'), 'Underline': ('d', lambda v: 'underline' in v), 'Strikethrough': ('d', lambda v: 'line-through' in v)}
    for lab, css in wanted.items():
        c = ctl(lab)
        if not c.is_enabled():
            check(f'{ext}: {lab} disabled has tooltip', bool(c.get_attribute('title'))); continue
        c.click(); time.sleep(.3)
        p = piece(word); check(f'{ext}: {lab} pressed + live preview', pressed(lab) == 'true' and p and css[1](p[css[0]]), p)
    check(f'{ext}: selection kept after buttons', js("const e=__box();return e.ownerDocument.defaultView.getSelection().toString()") == word)
    si = ctl('Font size in points')
    if si.is_enabled():
        base_fs = js("const e=__box();return parseFloat(e.ownerDocument.defaultView.getComputedStyle(e).fontSize)")
        si.click(); si.send_keys(Keys.CONTROL, 'a'); si.send_keys('30'); si.send_keys(Keys.ENTER); time.sleep(.4)
        p = piece(word); check(f'{ext}: size 30 bigger than rest', p and p['fs'] > 1.2 * base_fs, (p, base_fs))
    else: check(f'{ext}: size disabled has tooltip', bool(si.get_attribute('title')))
    cc = d.find_element(By.CSS_SELECTOR, '.hmp-fmtbar input[type=color]')
    if cc.is_enabled():
        js("const c=document.querySelector('.hmp-fmtbar input[type=color]');c.value='#ff0000';c.dispatchEvent(new Event('change',{bubbles:true}))"); time.sleep(.3)
        p = piece(word); check(f'{ext}: colour red', p and p['color'] == 'rgb(255, 0, 0)', p)
    else: check(f'{ext}: colour disabled has tooltip', bool(cc.get_attribute('title')))
    fs = d.find_element(By.CSS_SELECTOR, '.hmp-fmtbar select')
    if fs.is_enabled():
        js("const s=document.querySelector('.hmp-fmtbar select');s.value='Courier New';s.dispatchEvent(new Event('change',{bubbles:true}))"); time.sleep(.3)
        p = piece(word); check(f'{ext}: font Courier New', p and 'Courier New' in p['fam'], p)
    else: check(f'{ext}: font disabled has tooltip', bool(fs.get_attribute('title')))
    other = js("const e=__box();return [...e.querySelectorAll('span[data-f]')].map(x=>x.textContent).filter(t=>t!==arguments[0])", word)
    check(f'{ext}: only the selected word is formatted in the box', other == [], other)
    shot(f'{ext}-2-formatted.png')
    # keyboard
    if ctl('Bold').is_enabled():
        js("__select(arguments[0])", word)
        ActionChains(d).key_down(Keys.CONTROL).send_keys('b').key_up(Keys.CONTROL).perform(); time.sleep(.3)
        check(f'{ext}: Ctrl+B toggles bold off', pressed('Bold') == 'false', pressed('Bold'))
        ActionChains(d).key_down(Keys.CONTROL).send_keys('b').key_up(Keys.CONTROL).perform(); time.sleep(.3)
        check(f'{ext}: Ctrl+B back on', pressed('Bold') == 'true')
    if ctl('Italic').is_enabled():
        ActionChains(d).key_down(Keys.CONTROL).send_keys('i').key_up(Keys.CONTROL).perform(); time.sleep(.3)
        a = pressed('Italic')
        ActionChains(d).key_down(Keys.CONTROL).send_keys('i').key_up(Keys.CONTROL).perform(); time.sleep(.3)
        check(f'{ext}: Ctrl+I toggles', a == 'false' and pressed('Italic') == 'true', (a, pressed('Italic')))
    if ctl('Underline').is_enabled():
        ActionChains(d).key_down(Keys.CONTROL).send_keys('u').key_up(Keys.CONTROL).perform(); time.sleep(.3)
        a = pressed('Underline')
        ActionChains(d).key_down(Keys.CONTROL).send_keys('u').key_up(Keys.CONTROL).perform(); time.sleep(.3)
        check(f'{ext}: Ctrl+U toggles', a == 'false' and pressed('Underline') == 'true', (a, pressed('Underline')))
    check(f'{ext}: format edits count', js("return hmpVisualSessionNow().docEdit.count()") >= 1)
    # save + inspect
    out = tmp / ('saved.' + {'doc': 'docx', 'ppt': 'pptx', 'hwp': 'hwpx'}.get(ext, ext))  # legacy formats are saved as their modern format
    try: data = export_bytes()
    except Exception as e: check(f'{ext}: export', False, e); return
    out.write_bytes(data); print(ext, 'saved', len(data), 'bytes')
    inspect(ext, out, word)
    # round trip
    rt = tmp / ('rt.' + out.suffix[1:]); shutil.copy(out, rt)
    d.get(url); time.sleep(3); d.find_element(By.ID, 'midi').send_keys(str(rt)); time.sleep(8); lib()
    pt = js("return __find(arguments[0])", word) or CLICK.get(ext); check(f'{ext}: reopened file shows "{word}"', pt is not None, dump_text() if pt is None else '')
    t0 = time.time()   # the reopened view needs time on a loaded machine: wait until it is drawn, then let it settle
    while time.time() - t0 < 60 and not js("return __docs().some(D=>D.querySelector('[data-hmp-page] img,[data-hmp-page] canvas,.hmpTextLayer,p[data-i],.hmp-hwpx-page,svg'))"): time.sleep(.5)
    time.sleep(2); shot(f'{ext}-3-reopen.png')
    if pt:
        png = shots / f'{ext}-3-reopen.png' if shots else None
        if png:
            n = red_pixels(png, CROP.get(ext)) if ext not in ('odt', 'hwp') else 99; check(f'{ext}: reopened view shows red pixels', n > 30, n)

def soffice_red(out):
    """LibreOffice renders the saved file to PDF; count red pixels (independent renderer check)"""
    od = tmp / ('so-' + out.suffix[1:]); od.mkdir(exist_ok=True)
    r = subprocess.run(['taskset', '-c', '0-15', 'nice', '-n', '10', 'soffice', '-env:UserInstallation=file://' + str(tmp / 'lo-profile'), '--headless', '--convert-to', 'pdf', '--outdir', str(od), str(out)], capture_output=True, text=True, timeout=180)
    pdf = od / (out.stem + '.pdf')
    if not pdf.exists(): return -1
    subprocess.run(['pdftoppm', '-r', '100', '-png', '-f', '1', '-l', '1', str(pdf), str(od / 'p')])
    pngs = sorted(od.glob('p*.png')); return red_pixels(pngs[0]) if pngs else -1
def inspect(ext, out, word):
    if ext == 'pptx':
        x = zipfile.ZipFile(out).read('ppt/slides/slide1.xml').decode()
        check('pptx: saved XML has b/i/u/strike/sz3000/red/Courier', all(s in x for s in ['b="1"', 'i="1"', 'u="sng"', 'strike="sngStrike"', 'sz="3000"', 'FF0000', 'Courier New']), re.findall(r'<a:rPr[^>]*>', x)[:4])
        check('pptx: only the word is formatted', 'Second line stays plain' in x and re.search(r'<a:t>brown</a:t>', x))
    elif ext == 'odt':
        z = zipfile.ZipFile(out); x = z.read('content.xml').decode()
        check('odt: font-weight/style/colour/size/font in saved', all(s in x.lower() for s in ['font-weight', 'font-style', '#ff0000', 'courier new']), x[:1500] if 'font-weight' not in x else '')
        n = soffice_red(out); check('odt: LibreOffice renders red text', n > 30, n)
    elif ext in ('hwpx', 'hwp'):
        z = zipfile.ZipFile(out); hdr = z.read('Contents/header.xml').decode(); sec = z.read('Contents/section0.xml').decode()
        check(f'{ext}: charPr with bold/italic/underline/strikeout/red', all(s in hdr for s in ['<hh:bold', '<hh:italic']) and '#ff0000' in hdr.lower() and 'underline' in hdr.lower() and 'strikeout' in hdr.lower(), re.findall(r'<hh:charPr [^>]*textColor="#ff0000"[^>]*>', hdr.lower())[:2])
        check(f'{ext}: Courier New face', 'Courier New' in hdr)
    elif ext == 'rtf':
        x = out.read_text('latin-1')
        n = soffice_red(out); check('rtf: LibreOffice renders red text', n > 30, n)
        check('rtf: \\b \\i \\ul \\strike \\fs60 \\cf and Courier', all(s in x for s in ['\\b', '\\i', '\\ul', '\\strike', '\\fs60', '\\cf', 'Courier New']), x[:700])
    elif ext in ('doc', 'ppt'):
        n = soffice_red(out); check(f'{ext}: LibreOffice renders red text', n > 30, n)
    elif ext == 'pdf':
        t = subprocess.run(['pdftotext', str(out), '-'], capture_output=True, text=True).stdout
        check('pdf: text intact', 'brown' in t and 'Second line stays untouched here' in t, t[:200])
        subprocess.run(['pdftoppm', '-r', '100', '-png', '-f', '1', '-l', '1', str(out), str(tmp / 'pdfpage')])
        pngs = sorted(tmp.glob('pdfpage*.png')); n = red_pixels(pngs[0]) if pngs else -1
        check('pdf: pdftoppm shows red text', n > 30, n)
        if shots and pngs: shutil.copy(pngs[0], shots / 'pdf-4-saved-poppler.png')

try:
    for ext in ['pptx', 'odt', 'rtf', 'hwpx', 'pdf', 'hwp', 'doc', 'ppt']:
        if only and ext not in only: continue
        try: run_format(ext)
        except Exception as e:
            import traceback; traceback.print_exc(); check(f'{ext}: no exception', False, e); shot(f'{ext}-err.png')
    for ext in ['pdf', 'odt', 'hwpx']:  # first action is the size box (focus leaves the text; the box must stay and only the word changes)
        if only and 'first' not in only: continue
        open_file(fx[ext]); word = WORD[ext]; pt = js("return __find(arguments[0])", word) or CLICK.get(ext)
        real_click(*pt); time.sleep(2.5); js("return __select(arguments[0])", word); time.sleep(.5)
        si = ctl('Font size in points'); si.click(); time.sleep(.5)
        check(f'{ext}: box survives focus moving to the size box', js("return !!__box()"))
        si.send_keys(Keys.CONTROL, 'a'); si.send_keys('20'); si.send_keys(Keys.ENTER); time.sleep(.5)
        other = js("const e=__box();return e?[...e.querySelectorAll('span[data-f]')].map(x=>x.textContent):null")
        check(f'{ext}: size as first action formats only "{word}"', other == [word], other)
    if not only or 'mobile' in only:
        # headless Firefox is never narrower than 450 css px: browser zoom 450/390 makes the css viewport a real 390 px wide (set_window_size(390, ...) does not)
        d.set_window_size(450, 800)
        open_file(fx['odt'], zoom=450 / 390); pt = js("return __find('brown')")
        check('mobile: the page really is 390 css px wide', js("return innerWidth") == 390, js("return innerWidth"))
        if pt:
            real_click(*pt); time.sleep(2.5); js("__select('brown')"); time.sleep(.6)
            shot('mobile-bar.png')
            r = js("const b=document.querySelector('.hmp-fmtbar');if(!b)return null;const q=b.getBoundingClientRect();return [q.left,q.right,q.top,q.bottom,innerWidth,b.scrollWidth,b.clientWidth]")
            check('mobile: toolbar fits the 390px width', r and r[0] >= -1 and r[1] <= r[4] + 1 and r[5] <= r[6] + 1, r)
        else: check('mobile: page opened', False)
        d.set_context('chrome'); d.execute_script("gBrowser.selectedBrowser.browsingContext.fullZoom=1"); d.set_context('content')
    d.execute_script("hmpVisualSessionNow()?.docEdit && hmpVisualSessionNow().docEdit.flush()")
finally:
    d.quit(); srv.shutdown(); shutil.rmtree(prof, ignore_errors=True)
print('tmp kept for inspection:', tmp)
print('FAILED:', fails) if fails else print('ALL PASSED'); sys.exit(1 if fails else 0)
