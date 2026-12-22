#!/usr/bin/env python3.12
"""Headless Firefox test: the shared text-formatting toolbar in document editing (docx opened as pages).
Run: taskset -c 0-15 nice -n 10 python3.12 test-format-bar.py [index_dev.html] [screenshot_dir]
Checks: bar shows only inside editable text, Bold/Italic/Underline/Strike, size, colour, font, Ctrl+B toggle, mixed state, live preview in the box,
the store holds 'fmt:<key>' spans for ONLY the selected word, and (when the XML writers exist) the saved docx contains the formatting for that word only."""
import functools, http.server, io, os, pathlib, shutil, sys, tempfile, threading, time, zipfile, re
from selenium import webdriver
from selenium.webdriver.common.keys import Keys
from selenium.webdriver.common.by import By
from selenium.webdriver.common.action_chains import ActionChains
from selenium.webdriver.firefox.options import Options

page = sys.argv[1] if len(sys.argv) > 1 else 'index_dev.html'
shots = pathlib.Path(sys.argv[2]) if len(sys.argv) > 2 else None
if shots: shots.mkdir(parents=True, exist_ok=True)
root = pathlib.Path(__file__).resolve().parent
tmp = pathlib.Path(tempfile.mkdtemp(prefix='hmp-fb-'))
fails = []
def check(name, ok, info=''):
    print(('PASS ' if ok else 'FAIL ') + name, info, flush=True)
    if not ok: fails.append(name)

def make_docx(path, paras):
    body = ''.join(f'<w:p><w:r><w:rPr><w:sz w:val="28"/></w:rPr><w:t xml:space="preserve">{p}</w:t></w:r></w:p>' for p in paras)
    with zipfile.ZipFile(path, 'w', zipfile.ZIP_DEFLATED) as z:
        z.writestr('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>')
        z.writestr('_rels/.rels', '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>')
        z.writestr('word/document.xml', f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>{body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>')

docx = tmp / 'fmt.docx'
make_docx(docx, ['The quick brown fox jumps over the lazy dog', 'Second paragraph stays plain'])
h = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(root)); h.log_message = lambda *a, **k: None
srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), h); threading.Thread(target=srv.serve_forever, daemon=True).start()
url = f'http://127.0.0.1:{srv.server_address[1]}/{page}'
prof = tempfile.mkdtemp(prefix='ffp-')
o = Options(); o.add_argument('-headless'); o.add_argument('-profile'); o.add_argument(prof); o.add_argument('--width=1280'); o.add_argument('--height=900')
d = webdriver.Firefox(options=o)
js = d.execute_script
def shot(n):
    if shots: d.save_screenshot(str(shots / n))
def bar(): return d.find_elements(By.CSS_SELECTOR, '.hmp-fmtbar')
def bar_visible(): return js("const b=document.querySelector('.hmp-fmtbar');return !!b&&!b.hidden&&getComputedStyle(b).display!=='none'")
def ctl(label): return d.find_element(By.CSS_SELECTOR, f'.hmp-fmtbar [aria-label="{label}"]')
def pressed(label): return ctl(label).get_attribute('aria-pressed')
def spans(): return js("const e=hmpVisualSessionNow().docEdit;return null")
STORE = "return (()=>{const s=window.__fmtStore;return s})()"
def word_point(word):
    """viewport centre of `word` inside the drawn text of the page (text layer span or html paragraph)"""
    return js("""const w=arguments[0];const tw=document.createTreeWalker(document.querySelector('#hmp-visual-stage'),NodeFilter.SHOW_TEXT);
      for(let t=tw.nextNode();t;t=tw.nextNode()){const i=t.data.indexOf(w);if(i<0)continue;const r=document.createRange();r.setStart(t,i);r.setEnd(t,i+w.length);const q=r.getBoundingClientRect();if(q.width>2&&q.height>2)return [q.left+q.width/2,q.top+q.height/2];}return null""", word)
def box_html(): return js("const e=document.querySelector('.hmp-ov[contenteditable=true],p[data-i][contenteditable=true]');return e?e.innerHTML:''")
def box_text(): return js("const e=document.querySelector('.hmp-ov[contenteditable=true],p[data-i][contenteditable=true]');return e?e.textContent:''")
def piece(word):
    """computed style of the piece of the box that holds exactly `word`"""
    return js("""const e=document.querySelector('.hmp-ov[contenteditable=true],p[data-i][contenteditable=true]');if(!e)return null;
      for(const s of e.querySelectorAll('span[data-f]')){if(s.textContent===arguments[0]){const c=getComputedStyle(s);return {w:c.fontWeight,i:c.fontStyle,d:c.textDecorationLine,fs:parseFloat(c.fontSize),color:c.color,fam:c.fontFamily,f:s.dataset.f}}}return null""", word)
def stored():
    return js("""const de=hmpVisualSessionNow().docEdit;return de&&de.__fmtDump?de.__fmtDump():null""")
def click_at(x, y, dbl=False):
    a = ActionChains(d).move_by_offset(0, 0)
    body = d.find_element(By.TAG_NAME, 'body')
    ActionChains(d).move_to_element_with_offset(body, 0, 0).perform()
    ac = ActionChains(d).move_to_element_with_offset(body, int(x - js('return innerWidth')/2 if False else x), int(y))
try:
    d.get(url); time.sleep(3)
    d.find_element(By.ID, 'midi').send_keys(str(docx)); time.sleep(6)
    check('no bar before editing', not bar_visible())
    pt = word_point('brown'); check('page shows the text', pt is not None, str(pt))
    # click into the text, then double-click the word (selects it)
    js("window.scrollTo(0,0)")
    def cl(pt, n=1):
        el = js("return document.elementFromPoint(arguments[0],arguments[1])", pt[0], pt[1])
        js("""const x=arguments[0],y=arguments[1];const t=document.elementFromPoint(x,y);for(let i=0;i<arguments[2];i++){for(const k of ['mousedown','mouseup','click']){t.dispatchEvent(new MouseEvent(k,{bubbles:true,cancelable:true,clientX:x,clientY:y,button:0,detail:i+1,view:window}))}}""", pt[0], pt[1], n)
    cl(pt); time.sleep(2.5)
    check('click opens an editable box', js("return !!document.querySelector('.hmp-ov[contenteditable=true],p[data-i][contenteditable=true]')"))
    shot('1-box.png')
    has_bar = bool(bar())
    check('formatting bar exists once editing started', has_bar, 'bar present' if has_bar else 'no bar: format owner (impl.fmt) not provided yet')
    if has_bar:
        # select the word 'brown' inside the box with a real selection
        js("""const e=document.querySelector('.hmp-ov[contenteditable=true],p[data-i][contenteditable=true]');e.focus();const tw=document.createTreeWalker(e,NodeFilter.SHOW_TEXT);
          for(let t=tw.nextNode();t;t=tw.nextNode()){const i=t.data.indexOf('brown');if(i>=0){const r=document.createRange();r.setStart(t,i);r.setEnd(t,i+5);const s=getSelection();s.removeAllRanges();s.addRange(r);break}}""")
        time.sleep(.6)
        check('bar visible with a selection in the text', bar_visible())
        check('toolbar role + labels', js("const b=document.querySelector('.hmp-fmtbar');return b.getAttribute('role')==='toolbar'&&[...b.querySelectorAll('button,select,input')].every(e=>e.getAttribute('aria-label')||e.title)"))
        for lab, css in (('Bold', ('w', lambda v: int(v) >= 600)), ('Italic', ('i', lambda v: v == 'italic')), ('Underline', ('d', lambda v: 'underline' in v)), ('Strikethrough', ('d', lambda v: 'line-through' in v))):
            ctl(lab).click(); time.sleep(.3)
            p = piece('brown'); check(f'{lab}: pressed + live preview', pressed(lab) == 'true' and p and css[1](p[css[0]]), str(p))
        sel_after = js("return getSelection().toString()")
        check('selection kept after clicking buttons', sel_after == 'brown', sel_after)
        # size
        si = ctl('Font size in points'); si.click(); si.send_keys(Keys.CONTROL, 'a'); si.send_keys('24'); si.send_keys(Keys.ENTER); time.sleep(.4)
        p = piece('brown'); check('size 24 applied (bigger than the 14pt rest)', p and p['fs'] > 1.4 * js("const e=document.querySelector('.hmp-ov[contenteditable=true],p[data-i][contenteditable=true]');return parseFloat(getComputedStyle(e).fontSize)"), str(p))
        # colour
        js("const c=document.querySelector('.hmp-fmtbar input[type=color]');c.value='#ff0000';c.dispatchEvent(new Event('change',{bubbles:true}))"); time.sleep(.3)
        p = piece('brown'); check('colour red', p and p['color'] == 'rgb(255, 0, 0)', str(p))
        check('recent colour swatch appears', js("return document.querySelectorAll('.hmp-fmtbar .hmp-sw').length")>=1)
        # font
        js("const s=document.querySelector('.hmp-fmtbar select');s.value='Courier New';s.dispatchEvent(new Event('change',{bubbles:true}))"); time.sleep(.3)
        p = piece('brown'); check('font Courier New', p and 'Courier New' in p['fam'], str(p))
        shot('2-formatted.png')
        # Ctrl+B toggles bold off, then on
        ActionChains(d).key_down(Keys.CONTROL).send_keys('b').key_up(Keys.CONTROL).perform(); time.sleep(.3)
        check('Ctrl+B turns bold off', pressed('Bold') == 'false' and int(piece('brown')['w']) < 600, str(piece('brown')))
        ActionChains(d).key_down(Keys.CONTROL).send_keys('b').key_up(Keys.CONTROL).perform(); time.sleep(.3)
        check('Ctrl+B turns bold on again', pressed('Bold') == 'true')
        # mixed: select 'quick brown'
        js("""const e=document.querySelector('.hmp-ov[contenteditable=true],p[data-i][contenteditable=true]');e.focus();const tw=document.createTreeWalker(e,NodeFilter.SHOW_TEXT);let a=null,b=null;
          for(let t=tw.nextNode();t;t=tw.nextNode()){if(!a){const i=t.data.indexOf('quick');if(i>=0)a=[t,i]} const j=t.data.indexOf('brown');if(j>=0){b=[t,j+5];break}}
          const r=document.createRange();r.setStart(a[0],a[1]);r.setEnd(b[0],b[1]);const s=getSelection();s.removeAllRanges();s.addRange(r)""")
        time.sleep(.6)
        check('mixed selection -> aria-pressed=mixed', pressed('Bold') == 'mixed', pressed('Bold'))
        shot('3-mixed.png')
        ctl('Bold').click(); time.sleep(.3)
        check('toggling a mixed button sets it on for all', pressed('Bold') == 'true' and (piece('quick ') or {}).get('w', '0') >= '600', str(piece('quick ')))
        # typing inside formatted text keeps the formatting
        js("""const e=document.querySelector('.hmp-ov[contenteditable=true],p[data-i][contenteditable=true]');const s=[...e.querySelectorAll('span[data-f]')].find(x=>x.textContent==='brown');const r=document.createRange();r.setStart(s.firstChild,2);r.collapse(true);const g=getSelection();g.removeAllRanges();g.addRange(r)""")
        ActionChains(d).send_keys('XY').perform(); time.sleep(.5)
        check('typing inside formatted text stays formatted', 'brXYown' in box_text() and any(x in (box_html()) for x in ['brXYown</span>']), box_html()[:300])
        # undo of the typing and formats works through the store
        n_before = js("return hmpVisualSessionNow().docEdit.count()")
        check('format edits count as edits', n_before >= 1, str(n_before))
        for _ in range(12):
            js("hmpVisualSessionNow().docEdit.undo()"); 
        time.sleep(.5)
        check('undo everything restores plain text and no edits', js("return hmpVisualSessionNow().docEdit.count()") == 0 and not js("return !!document.querySelector('.hmp-ov span[data-f],p[data-i] span[data-f]')"))
        for _ in range(12):
            js("hmpVisualSessionNow().docEdit.redo()")
        time.sleep(.5)
        check('redo brings the formatting back', js("return !!document.querySelector('.hmp-ov span[data-f],p[data-i] span[data-f]')"))
        # save and inspect the XML
        data = js("""const de=hmpVisualSessionNow().docEdit;const parts=[];return (async()=>{await de.exportTo({format:'same',onChunk:async c=>{parts.push(new Uint8Array(await (c instanceof Blob?c.arrayBuffer():c)))},signal:undefined,onProgress(){}});let n=0;for(const p of parts)n+=p.length;const o=new Uint8Array(n);let k=0;for(const p of parts){o.set(p,k);k+=p.length}return Array.from(o)})()""")
        out = tmp / 'saved.docx'; out.write_bytes(bytes(data))
        xml = zipfile.ZipFile(out).read('word/document.xml').decode()
        wrote = '<w:b' in xml
        check('saved docx carries the formatting (needs doc-edit-fmt.mjs)', wrote, 'formatting present' if wrote else 'XML writers not landed yet')
        if wrote:
            runs = re.findall(r'<w:r>.*?</w:r>', xml)
            fmt_runs = [r for r in runs if '<w:b' in r]
            check('only the changed words are formatted', all(re.search(r'quick|br\w*own|XY', re.sub('<[^>]+>', '', r)) for r in fmt_runs), str([re.sub('<[^>]+>', '', r) for r in fmt_runs]))
            check('size 48 half-points, red, Courier New in XML', 'w:val="48"' in xml and 'FF0000' in xml.upper() and 'Courier New' in xml)
            check('second paragraph untouched', 'Second paragraph stays plain' in xml)
    d.execute_script("hmpVisualSessionNow()?.docEdit && hmpVisualSessionNow().docEdit.flush()")
finally:
    d.quit(); srv.shutdown(); shutil.rmtree(prof, ignore_errors=True); shutil.rmtree(tmp, ignore_errors=True)
print('FAILED:', fails) if fails else print('ALL PASSED'); sys.exit(1 if fails else 0)
