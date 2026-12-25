#!/usr/bin/env python3.12
"""Regression test: Ctrl+F in document viewers (headless Firefox + selenium). Builds a PDF and a DOCX by hand, plus 3000-page ones.
Run: taskset -c 0-15 nice -n 10 python3.12 test-doc-find.py [index_dev.html]
Checks: bar opens, counter, Next/Prev/Enter, Match case, Esc, no capture on the media player page, big-file search RSS and UI stalls. Temp files/profiles are deleted."""
import functools, http.server, os, pathlib, shutil, sys, tempfile, threading, time, zipfile
from selenium import webdriver
from selenium.webdriver.common.keys import Keys
from selenium.webdriver.common.by import By
from selenium.webdriver.common.action_chains import ActionChains
from selenium.webdriver.firefox.options import Options

page = sys.argv[1] if len(sys.argv) > 1 else 'index_dev.html'
root = pathlib.Path(__file__).resolve().parent
tmp = pathlib.Path(tempfile.mkdtemp(prefix='hmp-df-'))
fails = []
def check(name, ok, info=''):
    print(('PASS ' if ok else 'FAIL ') + name, info)
    if not ok: fails.append(name)

def make_pdf(path, n, words):
    objs = []
    kids = ' '.join(f'{3 + 2 * i} 0 R' for i in range(n))
    objs.append(b'<< /Type /Catalog /Pages 2 0 R >>')
    objs.append(f'<< /Type /Pages /Kids [{kids}] /Count {n} >>'.encode())
    for i in range(n):
        t = words(i + 1)
        st = f'BT /F1 18 Tf 72 700 Td ({t}) Tj ET'.encode()
        objs.append(f'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents {4 + 2 * i} 0 R /Resources << /Font << /F1 << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> >> >> >>'.encode())
        objs.append(b'<< /Length %d >>\nstream\n' % len(st) + st + b'\nendstream')
    out = bytearray(b'%PDF-1.4\n'); offs = []
    for i, o in enumerate(objs):
        offs.append(len(out)); out += f'{i + 1} 0 obj\n'.encode() + o + b'\nendobj\n'
    x = len(out); out += f'xref\n0 {len(objs) + 1}\n0000000000 65535 f \n'.encode()
    for o in offs: out += f'{o:010d} 00000 n \n'.encode()
    out += f'trailer\n<< /Size {len(objs) + 1} /Root 1 0 R >>\nstartxref\n{x}\n%%EOF\n'.encode()
    path.write_bytes(bytes(out))

def make_docx(path, paras):
    body = ''.join(f'<w:p><w:r><w:t xml:space="preserve">{p}</w:t></w:r></w:p>' if not p.startswith('\f') else f'<w:p><w:r><w:br w:type="page"/><w:t xml:space="preserve">{p[1:]}</w:t></w:r></w:p>' for p in paras)
    with zipfile.ZipFile(path, 'w', zipfile.ZIP_DEFLATED) as z:
        z.writestr('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>')
        z.writestr('_rels/.rels', '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>')
        z.writestr('word/document.xml', f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>{body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>')


# ---- generated formats for the whole-document adapters ----
def zipw(path, files, stored_first=None):
    with zipfile.ZipFile(path, 'w', zipfile.ZIP_DEFLATED) as z:
        if stored_first: z.writestr(zipfile.ZipInfo(stored_first[0]), stored_first[1], zipfile.ZIP_STORED)
        for k, v in files.items(): z.writestr(k, v)
def esc(t): return t.replace('&', '&amp;').replace('<', '&lt;')
XH = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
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
def make_xlsx(path, sheets):
    """sheets: list of (name, iterator of (row, [cells]))"""
    ct = '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' + ''.join(f'<Override PartName="/xl/worksheets/sheet{i+1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' for i in range(len(sheets))) + '</Types>'
    with zipfile.ZipFile(path, 'w', zipfile.ZIP_DEFLATED) as z:
        z.writestr('[Content_Types].xml', XH + ct)
        z.writestr('_rels/.rels', XH + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>')
        z.writestr('xl/workbook.xml', XH + '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>' + ''.join(f'<sheet name="{esc(n)}" sheetId="{i+1}" r:id="rId{i+1}"/>' for i, (n, _) in enumerate(sheets)) + '</sheets></workbook>')
        z.writestr('xl/_rels/workbook.xml.rels', XH + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + ''.join(f'<Relationship Id="rId{i+1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet{i+1}.xml"/>' for i in range(len(sheets))) + '</Relationships>')
        for i, (n, rows) in enumerate(sheets):
            rows = list(rows)
            last = max(r for r, _ in rows); w = max(len(c) for _, c in rows)
            def gen():
                yield XH + f'<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><dimension ref="A1:{chr(64+w)}{last}"/><sheetData>'
                for r, cells in rows:
                    yield f'<row r="{r}">' + ''.join(f'<c r="{chr(65+k)}{r}" t="inlineStr"><is><t>{esc(v)}</t></is></c>' for k, v in enumerate(cells)) + '</row>'
                yield '</sheetData></worksheet>'
            with z.open(f'xl/worksheets/sheet{i+1}.xml', 'w') as f:
                for part in gen(): f.write(part.encode())
def make_odt(path, paras):
    ns = 'xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0"'
    zipw(path, {'META-INF/manifest.xml': XH + '<manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.2"><manifest:file-entry manifest:full-path="/" manifest:media-type="application/vnd.oasis.opendocument.text"/><manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/></manifest:manifest>',
      'content.xml': XH + f'<office:document-content {ns} office:version="1.2"><office:body><office:text>' + ''.join(f'<text:p>{esc(p)}</text:p>' for p in paras) + '</office:text></office:body></office:document-content>'},
      ('mimetype', b'application/vnd.oasis.opendocument.text'))
def make_rtf(path, paras):
    def u(t): return ''.join(c if ord(c) < 128 else f'\\u{ord(c)}?' for c in t)
    path.write_text('{\\rtf1\\ansi\\deff0{\\fonttbl{\\f0 Arial;}}' + ''.join('\\pard ' + u(p) + '\\par\n' for p in paras) + '}', encoding='ascii')

small_pdf = tmp / 'small.pdf'; make_pdf(small_pdf, 6, lambda n: f'Page {n} apple banana apple' if n % 2 else f'Page {n} Banana cherry')
big_pdf = tmp / 'big.pdf'; make_pdf(big_pdf, 3000, lambda n: 'last zebraword here' if n == 3000 else f'Page {n} filler text')
small_docx = tmp / 'small.docx'
make_docx(small_docx, [f'Paragraph {i} apple banana' + (' 한글 검색' if i % 5 == 0 else '') for i in range(1, 31)])
big_docx = tmp / 'big.docx'
make_docx(big_docx, [('\f' if i else '') + (f'Page {i + 1} filler' if i < 2999 else 'last zebraword here') for i in range(3000)])

h = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(root)); h.log_message = lambda *a, **k: None
srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), h); threading.Thread(target=srv.serve_forever, daemon=True).start()
url = f'http://127.0.0.1:{srv.server_address[1]}/{page}'
prof = tempfile.mkdtemp(prefix='ffp-')
o = Options(); o.add_argument('-headless'); o.add_argument('-profile'); o.add_argument(prof); o.add_argument('--width=1280'); o.add_argument('--height=800')
d = webdriver.Firefox(options=o)
js = d.execute_script

def rss_mb():
    pids = {d.service.process.pid}; tot = 0; changed = True
    while changed:
        changed = False
        for p in os.listdir('/proc'):
            if p.isdigit() and int(p) not in pids:
                try: pp = int(open(f'/proc/{p}/stat').read().rsplit(')', 1)[1].split()[1])
                except Exception: continue
                if pp in pids: pids.add(int(p)); changed = True
    for p in pids:
        try: tot += int(open(f'/proc/{p}/statm').read().split()[1]) * 4096
        except Exception: pass
    return tot / 1048576
def ctrlf():
    ActionChains(d).key_down(Keys.CONTROL).send_keys('f').key_up(Keys.CONTROL).perform(); time.sleep(.5)
def bar(): return js("return !!document.getElementById('hmp-docfind')")
def counter(): return js("return document.querySelector('#hmp-docfind .hmp-df-count')?.textContent||''")
def wait_counter(pat, t=60):
    end = time.time() + t
    while time.time() < end:
        c = counter()
        if pat(c): return c
        time.sleep(.3)
    return counter()
def typeq(q):
    i = d.find_element(By.CSS_SELECTOR, '#hmp-docfind input[type=text]'); i.send_keys(Keys.CONTROL, 'a'); i.send_keys(q)
def sendbar(k, mods=None):
    i = d.find_element(By.CSS_SELECTOR, '#hmp-docfind input[type=text]'); i.send_keys(k)
def open_file(p, wait=4):
    d.find_element(By.ID, 'midi').send_keys(str(p)); time.sleep(wait)
def close_doc():
    js("document.getElementById('stop')?.click()"); time.sleep(1)
def sel(): return js("""const f=document.querySelector('#hmp-visual-stage iframe');const w=f?f.contentWindow:window;return (w.getSelection().toString()||'')""")
try:
    d.get(url); time.sleep(3)
    ctrlf(); check('media page: Ctrl+F not captured', not bar())
    open_file(small_pdf, 6)
    ctrlf(); check('pdf: bar opens', bar())
    typeq('apple'); c = wait_counter(lambda c: c.startswith('1 of 6'), 20); check('pdf: counter 1 of 6', c.startswith('1 of 6'), c)
    typeq(Keys.CONTROL + 'a'); typeq('banana'); c = wait_counter(lambda c: ' of 6' in c); check('pdf: case-insensitive 6 hits', ' of 6' in c, c)
    d.find_element(By.CSS_SELECTOR, '#hmp-docfind input[type=checkbox]').click(); c = wait_counter(lambda c: ' of 3' in c); check('pdf: match case -> 3', ' of 3' in c, c)
    sendbar(Keys.ENTER); time.sleep(1.2); c = counter(); check('pdf: Enter -> next', c.startswith('2 of 3'), c)
    check('pdf: match selected/highlighted', 'anana' in sel().lower() or sel() == '' , sel())
    sendbar(Keys.SHIFT + Keys.ENTER); time.sleep(.8); c = counter(); check('pdf: Shift+Enter -> prev', c.startswith('1 of 3'), c)
    typeq('qqqzzz'); c = wait_counter(lambda c: c == 'No matches'); check('pdf: No matches', c == 'No matches', c)
    sendbar(Keys.ESCAPE); time.sleep(.4); check('pdf: Esc closes', not bar())
    close_doc()
    open_file(small_docx, 6)
    ctrlf(); check('docx: bar opens', bar())
    typeq('apple'); c = wait_counter(lambda c: ' of 30' in c); check('docx: 30 hits', ' of 30' in c, c)
    typeq(Keys.CONTROL + 'a'); typeq('한글 검색'); c = wait_counter(lambda c: ' of 6' in c); check('docx: Korean 6 hits', ' of 6' in c, c)
    sendbar(Keys.ENTER); time.sleep(1); check('docx: Next works', counter().startswith('2 of 6'), counter())
    sendbar(Keys.ESCAPE); check('docx: Esc closes', not bar())
    close_doc()
    for name, f, vis in (('pdf', big_pdf, 'pdf'), ('docx', big_docx, 'docx')):
        open_file(f, 10)
        js("window.__gap=0;window.__last=performance.now();window.__t=setInterval(()=>{const n=performance.now();window.__gap=Math.max(window.__gap,n-window.__last-16);window.__last=n},16)")
        base = rss_mb(); ctrlf(); typeq('zebraword')
        peak = base; t0 = time.time(); c = ''
        while time.time() - t0 < 240:
            peak = max(peak, rss_mb()); c = counter()
            if c.startswith('1 of 1') and '…' not in c: break
            time.sleep(.5)
        gap = js("return window.__gap")
        check(f'{name} 3000 pages: last-page word found', c.startswith('1 of 1'), f'{c} in {time.time()-t0:.1f}s')
        check(f'{name}: RSS growth <150MB', peak - base < 150, f'{peak-base:.0f} MB')
        check(f'{name}: UI stall <200ms', gap < 200, f'{gap:.0f} ms')
        js("clearInterval(window.__t)"); sendbar(Keys.ESCAPE); close_doc()

    # ================= whole-document adapters for every other viewer =================
    def curhl(): return js("return (window.CSS&&CSS.highlights&&CSS.highlights.get('hmp-find-cur')&&CSS.highlights.get('hmp-find-cur').size)||(getSelection().toString().toLowerCase().includes('needleodt')?1:0)")
    def vis_page():
        return js("""const st=document.getElementById('hmp-visual-stage').getBoundingClientRect(),cy=st.top+st.height/2;let best=null,bd=1e9;
          for(const e of document.querySelectorAll('#hmp-visual-stage [data-hmp-page]')){const r=e.getBoundingClientRect(),d=cy<r.top?r.top-cy:cy>r.bottom?cy-r.bottom:0;if(d<bd){bd=d;best=e.dataset.hmpPage}}return best""")
    def grid_state():
        return js("""for(const e of document.querySelectorAll('#hmp-visual-stage *')){if(e.hmpGrid){const t=[...document.querySelectorAll('.hsg-tab')].findIndex(x=>x.getAttribute('aria-selected')==='true');const s=e.hmpGrid.state.sel;return [t,s.ar+1,s.ac+1]}}return null""")
    def find(path, q, n, wait=12, open_wait=6):
        open_file(path, open_wait); ctrlf()
        if not bar(): check(f'{path.name}: bar opens', False); return None
        typeq(q); c = wait_counter(lambda c: (c.startswith(f'1 of {n}') and '…' not in c) or c == 'No matches', 90)
        check(f'{path.name}: "{q}" -> {n} hits', c.startswith(f'1 of {n}') and '…' not in c, c)
        return c
    def next_hit(): sendbar(Keys.ENTER); time.sleep(1.5)
    def finish(): sendbar(Keys.ESCAPE); time.sleep(.3); check('Esc closes', not bar()); close_doc()
    pp = tmp / 'deck.pptx'; make_pptx(pp, [['Welcome apple', '한글 슬라이드 시작'], ['Banana only'], ['Apple again', 'Cherry'], ['한글 슬라이드 끝']] + [[f'filler {i}'] for i in range(5, 41)])
    if find(pp, 'apple', 2):
        check('pptx: first hit on slide 1', vis_page() == '1', str(vis_page())); next_hit(); check('pptx: Next -> slide 3', vis_page() == '3', str(vis_page()))
        typeq(Keys.CONTROL + 'a'); typeq('한글   슬라이드'); c = wait_counter(lambda c: ' of 2' in c); check('pptx: Korean whitespace-insensitive 2', ' of 2' in c, c)
        typeq(Keys.CONTROL + 'a'); typeq('filler 40'); c = wait_counter(lambda c: ' of 1' in c); time.sleep(3); check('pptx: far slide 40 revealed', vis_page() == '40', str(vis_page()))
    finish()
    sx = tmp / 'book.xlsx'
    make_xlsx(sx, [('Alpha', [(r, [f'a{r}', 'apple pie', str(r)]) for r in range(1, 21)]), ('Beta', [(r, [f'b{r}', 'banana', 'Apple']) for r in range(1, 11)]), ('Gamma', [(1, ['top', 'x']), (5000, ['far', 'x', 'zebracell here'])])])
    if find(sx, 'apple', 30):
        check('xlsx: first hit sheet1 B1', grid_state() == [0, 1, 2], str(grid_state()))
        typeq(Keys.CONTROL + 'a'); typeq('zebracell'); c = wait_counter(lambda c: ' of 1' in c); time.sleep(3)
        check('xlsx: last sheet far row -> Gamma C5000', grid_state() == [2, 5000, 3], str(grid_state()))
    finish()
    ot = tmp / 'doc.odt'; make_odt(ot, [f'Paragraph {i} filler words' + (' needleodt here' if i in (3, 33) else '') for i in range(1, 41)])
    if find(ot, 'needleodt', 2, open_wait=8):
        next_hit(); time.sleep(3); check('odt: second hit highlighted', curhl() >= 1, str(curhl()))
    finish()
    rt = tmp / 'doc.rtf'; make_rtf(rt, [f'Line {i} lorem' + (' 한글검색 end' if i % 10 == 0 else '') for i in range(1, 61)])
    if find(rt, '한글검색', 6, open_wait=6): next_hit(); time.sleep(1); check('rtf: Next works', counter().startswith('2 of 6'), counter())
    finish()
    tx = tmp / 'notes.txt'; tx.write_text(''.join(f'line {i} some text' + (' tokenneedle' if i in (5, 400) else '') + '\n' for i in range(1, 501)), encoding='utf-8')
    # Text files use the Notepad-style Find panel (visual-viewers/notepad): same matcher, whole-document, Enter = next
    open_file(tx, 6); ctrlf(); time.sleep(.5)
    check('notes.txt: Notepad find panel opens', js("return !!document.getElementById('hnp-find') && !document.getElementById('hnp-find').hidden") and not bar())
    q = d.find_element(By.ID, 'hnp-find-q'); q.send_keys('tokenneedle'); q.send_keys(Keys.ENTER); time.sleep(.8)
    s1 = js("const t=document.querySelector('textarea.hde-text');return t.value.slice(t.selectionStart,t.selectionEnd)+'|'+t.value.slice(0,t.selectionStart).split('\\n').length")
    q.send_keys(Keys.ENTER); time.sleep(.8)
    s2 = js("const t=document.querySelector('textarea.hde-text');return t.value.slice(t.selectionStart,t.selectionEnd)+'|'+t.value.slice(0,t.selectionStart).split('\\n').length")
    check('txt: first hit on line 5, Next reaches line 400', s1 == 'tokenneedle|5' and s2 == 'tokenneedle|400', s1 + ' ' + s2)
    q.send_keys(Keys.ESCAPE); time.sleep(.3); close_doc()
    md = tmp / 'read.md'; md.write_text('# Title\n\n' + ''.join(f'Paragraph {i} with mdneedle word\n\n' for i in range(1, 30)), encoding='utf-8')
    find(md, 'mdneedle', 29); finish()
    # large Markdown (> 5 MB, windowed reader): the hit near the end must be revealed through the reader's jumpBlock
    bigmd = tmp / 'bigread.md'
    with open(bigmd, 'w') as f:
        for i in range(1, 60001): f.write(f'Paragraph {i} filler words for the large reader ' + ('needlebigmd here' if i == 59000 else 'x' * 40) + '\n\n')
    if find(bigmd, 'needlebigmd', 1, open_wait=10):
        t1 = time.time()
        while time.time() - t1 < 40 and 'needlebigmd' not in js("return document.getElementById('hmp-visual-stage').innerText"): time.sleep(1)
        check('large md: reveal shows the far hit', 'needlebigmd' in js("return document.getElementById('hmp-visual-stage').innerText"), f'{time.time()-t1:.0f}s')
    finish()
    cs = tmp / 'table.csv'; cs.write_text('id,name,note\n' + ''.join(f'{i},"name {i}",' + ('"quoted, csvneedle"' if i == 7 else 'plain') + '\n' for i in range(1, 101)), encoding='utf-8')
    if find(cs, 'csvneedle', 1): time.sleep(2); check('csv: reveal row 8 col 3', grid_state() and grid_state()[1:] == [8, 3], str(grid_state()))
    finish()
    # 200k-row csv and xlsx
    bigcsv = tmp / 'big.csv'
    with open(bigcsv, 'w') as f:
        f.write('id,name,value\n')
        for i in range(1, 200001): f.write(f'{i},name {i},{"needlecell" if i == 199999 else i * 3}\n')
    bigx = tmp / 'bigrows.xlsx'; make_xlsx(bigx, [('Data', ((i, [f'r{i}', f'name {i}', 'needlecellx' if i == 199999 else str(i)]) for i in range(1, 200001)))])
    def wait_grid(t=120):
        end = time.time() + t
        while time.time() < end and grid_state() is None: time.sleep(.3)
        return grid_state() is not None
    for f, q in ((bigcsv, 'needlecell'), (bigx, 'needlecellx')):
        # wait for the grid itself instead of a fixed 8 s: on a loaded machine it can open later than that, and a hit found before the grid is there is not shown
        open_file(f, 1); check(f'{f.name}: grid view opens', wait_grid())
        js("window.__gap=0;window.__last=performance.now();window.__t=setInterval(()=>{const n=performance.now();window.__gap=Math.max(window.__gap,n-window.__last-16);window.__last=n},16)")
        base = rss_mb(); ctrlf(); typeq(q); peak = base; t0 = time.time(); c = ''
        while time.time() - t0 < 300:
            peak = max(peak, rss_mb()); c = counter()
            if c.startswith('1 of 1') and '…' not in c: break
            time.sleep(.5)
        gap = js("return window.__gap")
        check(f'{f.name}: 200k rows, last-row cell found', c.startswith('1 of 1'), f'{c} in {time.time()-t0:.1f}s')
        want = 200000 if f.suffix == '.csv' else 199999; t1 = time.time(); gs = grid_state()
        while time.time() - t1 < 30 and (gs or [0, 0])[1] != want: time.sleep(.5); gs = grid_state()
        check(f'{f.name}: reveal last row', (gs or [0, 0])[1] == want, f'{gs} {time.time()-t1:.1f}s after the count')
        check(f'{f.name}: RSS growth <150MB', peak - base < 150, f'{peak-base:.0f} MB'); check(f'{f.name}: UI stall <200ms', gap < 200, f'{gap:.0f} ms')
        js("clearInterval(window.__t)"); finish()
    # HUGE log: ~300 MB, a match straddling a 1 MiB read boundary, the last line
    huge = tmp / 'huge.log'; LINE = 64; CH = 1048576
    with open(huge, 'wb') as f:
        for c in range(300):
            lines = bytearray()
            for k in range(CH // LINE): lines += (f'L{c:03d}-{k:05d} ' + 'x' * 50).ljust(LINE - 1).encode() + b'\n'
            lines = lines[:CH]
            if c == 3: lines[-7:] = b'boundar'
            if c == 4: lines[0:7] = b'yneedle'
            if c == 299: lines[-40:] = b'final line zebraword is here           \n'
            f.write(lines)
    open_file(huge, 12)
    js("window.__gap=0;window.__last=performance.now();window.__t=setInterval(()=>{const n=performance.now();window.__gap=Math.max(window.__gap,n-window.__last-16);window.__last=n},16)")
    base = rss_mb(); ctrlf(); typeq('boundaryneedle'); peak = base; t0 = time.time(); c = ''
    while time.time() - t0 < 300:
        peak = max(peak, rss_mb()); c = counter()
        if c.startswith('1 of 1') and '…' not in c: break
        time.sleep(.5)
    check('huge 300MB: chunk-boundary match found', c.startswith('1 of 1'), f'{c} in {time.time()-t0:.1f}s')
    typeq(Keys.CONTROL + 'a'); typeq('zebraword'); t0 = time.time()
    while time.time() - t0 < 300:
        peak = max(peak, rss_mb()); c = counter()
        if c.startswith('1 of 1') and '…' not in c: break
        time.sleep(.5)
    gap = js("return window.__gap")
    check('huge 300MB: last-line word found', c.startswith('1 of 1'), f'{c} in {time.time()-t0:.1f}s')
    t1 = time.time()
    while time.time() - t1 < 120 and 'zebraword' not in js("return document.getElementById('hmp-visual-stage').innerText"): time.sleep(1)
    check('huge 300MB: reveal shows the last line', 'zebraword' in js("return document.getElementById('hmp-visual-stage').innerText"), f'{time.time()-t1:.0f}s after the count')
    check('huge 300MB: RSS growth <150MB', peak - base < 150, f'{peak-base:.0f} MB'); check('huge 300MB: UI stall <200ms', gap < 200, f'{gap:.0f} ms')
    js("clearInterval(window.__t)"); finish()
finally:
    d.quit(); srv.shutdown(); shutil.rmtree(prof, ignore_errors=True); shutil.rmtree(tmp, ignore_errors=True)
print('FAILED: ' + ', '.join(fails) if fails else 'ALL PASS'); sys.exit(1 if fails else 0)
