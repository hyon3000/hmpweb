#!/usr/bin/env python3.12
"""Regression test: the DOCX text preview (office-region/word-region.mjs) and the click-to-edit patch path.
Run: taskset -c 0-2 nice -n 19 python3.12 docx-preview-test.py   (headless Firefox + selenium; no node needed)
Hand-made docx (no real document content). Checks: tab STOP definitions in pPr are not tab characters, equations (OMML)
show as linear text with fractions, pictures/objects show a label (once, mc:Fallback copy ignored), and that an edit
through doc-edit-xml/doc-edit-zip leaves every untouched package part byte-identical. Env DOCX=<path> also runs the
edit check on any other docx. Temp profile is deleted."""
import base64, functools, http.server, io, json, os, pathlib, shutil, sys, tempfile, threading, time, zipfile
from selenium import webdriver
from selenium.webdriver.firefox.options import Options

root = pathlib.Path(__file__).resolve().parents[3]
W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"'
BODY = (
    '<w:p><w:pPr><w:tabs><w:tab w:val="left" w:pos="720"/></w:tabs></w:pPr><w:r><w:t>Alpha</w:t></w:r><w:r><w:tab/><w:t>Beta</w:t></w:r></w:p>'
    '<w:p><w:r><w:t xml:space="preserve">Gain </w:t></w:r><m:oMath><m:f><m:num><m:r><m:t>a</m:t></m:r></m:num><m:den><m:r><m:t>b</m:t></m:r></m:den></m:f></m:oMath></w:p>'
    '<w:p><mc:AlternateContent><mc:Choice><w:r><w:drawing><wp:inline><a:graphic/></wp:inline></w:drawing></w:r></mc:Choice>'
    '<mc:Fallback><w:r><w:pict/></w:r></mc:Fallback></mc:AlternateContent></w:p>'
    '<w:p><w:r><w:t>Tail</w:t></w:r></w:p>')
def build():
    b = io.BytesIO()
    with zipfile.ZipFile(b, 'w', zipfile.ZIP_DEFLATED) as z:
        z.writestr('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>')
        z.writestr('_rels/.rels', '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>')
        z.writestr('word/document.xml', f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document {W}><w:body>{BODY}</w:body></w:document>')
        z.writestr('word/styles.xml', '<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"/>')
        z.writestr('word/media/image1.png', bytes(range(256)) * 3)
    return b.getvalue()

h = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(root)); h.log_message = lambda *a, **k: None
srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), h); threading.Thread(target=srv.serve_forever, daemon=True).start()
prof = tempfile.mkdtemp(prefix='ffp-')
o = Options(); o.add_argument('-headless'); o.add_argument('-profile'); o.add_argument(prof)
d = webdriver.Firefox(options=o); fails = []
def check(name, ok, info=''):
    print(('PASS ' if ok else 'FAIL ') + name, info)
    if not ok: fails.append(name)
JS_PREVIEW = """const done=arguments[arguments.length-1];(async()=>{
 const f=new File([Uint8Array.from(atob(arguments[0]),c=>c.charCodeAt(0))],'x.docx');
 const m=await import('/visual-viewers/office-region/word-region.mjs');
 const r=await m.readWordParagraphRange(f,1,20);return r.paragraphs.map(p=>p.text)})().then(done,e=>done('ERR '+e))"""
JS_EDIT = """const done=arguments[arguments.length-1];(async()=>{
 const f=new File([Uint8Array.from(atob(arguments[0]),c=>c.charCodeAt(0))],'x.docx');
 const x=await import('/visual-viewers/doc-edit-xml.mjs'),z=await import('/visual-viewers/doc-edit-zip.mjs');
 const dir=await z.readDirectory(f),xml=new TextDecoder().decode(await z.readEntry(dir,'word/document.xml'));
 const paras=x.scan(xml,x.FORMATS.docx),p=paras.find(q=>!q.locked&&q.text);
 const out=x.applyEdits(xml,x.FORMATS.docx,new Map([[p.i,p.text+' EDITED']]),paras);
 const parts=[];await z.writePatched(dir,new Map([['word/document.xml',new TextEncoder().encode(out)]]),async c=>{parts.push(new Uint8Array(await new Blob([c]).arrayBuffer()))});
 const b=new Uint8Array(await new Blob(parts).arrayBuffer());let s='';for(let i=0;i<b.length;i+=8192)s+=String.fromCharCode(...b.subarray(i,i+8192));return btoa(s)})().then(done,e=>done('ERR '+e))"""
def edit_check(label, data):
    out = d.execute_async_script(JS_EDIT, base64.b64encode(data).decode())
    if out.startswith('ERR'): check(label + ' edit runs', False, out); return
    a, b = zipfile.ZipFile(io.BytesIO(data)), zipfile.ZipFile(io.BytesIO(base64.b64decode(out)))
    check(label + ' re-saved zip is valid', b.testzip() is None)
    check(label + ' same part list', a.namelist() == b.namelist())
    same = [n for n in a.namelist() if n != 'word/document.xml' and a.read(n) != b.read(n)]
    check(label + ' untouched parts byte-identical', not same, same)
    check(label + ' edit applied', b'EDITED' in b.read('word/document.xml'))
try:
    d.get(f'http://127.0.0.1:{srv.server_address[1]}/pdf-test.html'); time.sleep(1)
    data = build()
    t = d.execute_async_script(JS_PREVIEW, base64.b64encode(data).decode())
    check('preview reads', isinstance(t, list), t)
    if isinstance(t, list):
        check('tab stop is not a tab character', t[0] == 'Alpha\tBeta', repr(t[0]))
        check('equation fraction shown as text', t[1] == 'Gain (a)/(b)', repr(t[1]))
        check('picture label once (fallback ignored)', t[2] == '[Picture]', repr(t[2]))
        check('plain paragraph unchanged', t[3] == 'Tail', repr(t[3]))
    edit_check('synthetic', data)
    if os.environ.get('DOCX'): edit_check('DOCX env', pathlib.Path(os.environ['DOCX']).read_bytes())
finally:
    d.quit(); shutil.rmtree(prof, ignore_errors=True)
print('FAILED: ' + ', '.join(fails) if fails else 'ALL PASS'); sys.exit(1 if fails else 0)
