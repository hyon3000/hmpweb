#!/usr/bin/env python3.12
"""Regression test: the DOCX page view (office-region/mount-docx-html.mjs + word-rich-region.mjs + docx-html.mjs) and in-place editing
(doc-html-overlay.mjs). Run: taskset -c 0-15 nice -n 10 python3.12 docx-pages-test.py   (headless Firefox + selenium)
Hand-made docx (no real document content). Checks: a table with merged cells and borders is drawn as a real <table>, a picture is
shown (naturalWidth > 0), an equation is MathML, a list gets its number, an explicit page break gives a second page, tab stops
are not tab characters, and a click-edit goes to the edit store under the document.xml paragraph number. Env DOCX=<path> only
mounts that file and reports page count/timing (the file is never copied). Temp profile is deleted."""
import base64, functools, http.server, io, os, pathlib, shutil, struct, sys, tempfile, threading, time, zipfile, zlib
from selenium import webdriver
from selenium.webdriver.firefox.options import Options

root = pathlib.Path(__file__).resolve().parents[3]
NSD = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"'
def png():
    raw = b''.join(b'\x00' + b'\xff\x00\x00' * 8 for _ in range(8))
    def ch(t, d): return struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d) & 0xffffffff)
    return b'\x89PNG\r\n\x1a\n' + ch(b'IHDR', struct.pack('>IIBBBBB', 8, 8, 8, 2, 0, 0, 0)) + ch(b'IDAT', zlib.compress(raw)) + ch(b'IEND', b'')
def cell(t, extra=''): return f'<w:tc><w:tcPr><w:tcW w:w="2000" w:type="dxa"/>{extra}</w:tcPr><w:p><w:r><w:t>{t}</w:t></w:r></w:p></w:tc>'
BODY = (
    '<w:p><w:pPr><w:tabs><w:tab w:val="left" w:pos="720"/></w:tabs></w:pPr><w:r><w:t>Alpha</w:t></w:r><w:r><w:tab/><w:t>Beta</w:t></w:r></w:p>'
    '<w:p><w:r><w:t xml:space="preserve">Gain </w:t></w:r><m:oMath><m:f><m:num><m:r><m:t>a</m:t></m:r></m:num><m:den><m:r><m:t>b</m:t></m:r></m:den></m:f></m:oMath></w:p>'
    '<w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>Item</w:t></w:r></w:p>'
    '<w:tbl><w:tblPr><w:tblBorders><w:top w:val="single" w:sz="4"/><w:left w:val="single" w:sz="4"/><w:bottom w:val="single" w:sz="4"/><w:right w:val="single" w:sz="4"/><w:insideH w:val="single" w:sz="4"/><w:insideV w:val="single" w:sz="4"/></w:tblBorders></w:tblPr><w:tblGrid><w:gridCol w:w="2000"/><w:gridCol w:w="2000"/></w:tblGrid>'
    '<w:tr>' + cell('Merged', '<w:gridSpan w:val="2"/>') + '</w:tr><w:tr>' + cell('Left', '<w:vMerge w:val="restart"/>') + cell('Right') + '</w:tr><w:tr>' + cell('', '<w:vMerge/>') + cell('Right2') + '</w:tr></w:tbl>'
    '<w:p><w:r><w:drawing><wp:inline><wp:extent cx="952500" cy="476250"/><a:graphic><a:graphicData><pic:pic><pic:blipFill><a:blip r:embed="rId5"/></pic:blipFill></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>'
    '<w:p><w:r><w:br w:type="page"/></w:r></w:p>'
    '<w:p><w:r><w:t>Tail</w:t></w:r></w:p>')
def build():
    b = io.BytesIO()
    with zipfile.ZipFile(b, 'w', zipfile.ZIP_DEFLATED) as z:
        z.writestr('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>')
        z.writestr('_rels/.rels', '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>')
        z.writestr('word/_rels/document.xml.rels', '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId5" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image1.png"/><Relationship Id="rId6" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/></Relationships>')
        z.writestr('word/document.xml', f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document {NSD}><w:body>{BODY}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr></w:body></w:document>')
        z.writestr('word/numbering.xml', '<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1."/><w:pPr><w:ind w:left="720" w:hanging="360"/></w:pPr></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>')
        z.writestr('word/styles.xml', '<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"/>')
        z.writestr('word/media/image1.png', png())
    return b.getvalue()

h = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(root)); h.log_message = lambda *a, **k: None
srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), h); threading.Thread(target=srv.serve_forever, daemon=True).start()
prof = tempfile.mkdtemp(prefix='ffp-')
o = Options(); o.add_argument('-headless'); o.add_argument('-profile'); o.add_argument(prof); o.add_argument('--width=1100'); o.add_argument('--height=900')
d = webdriver.Firefox(options=o); d.set_script_timeout(120); fails = []
def check(name, ok, info=''):
    print(('PASS ' if ok else 'FAIL ') + name, info)
    if not ok: fails.append(name)
JS = """const done=arguments[arguments.length-1];(async()=>{
 document.body.innerHTML='';const c=document.createElement('div');c.style.cssText='position:fixed;inset:0;background:#fff';document.body.append(c);
 const f=new File([Uint8Array.from(atob(arguments[0]),x=>x.charCodeAt(0))],'x.docx');
 const v=await import('/visual-viewers/pdf-viewer-dev2.mjs');const t0=performance.now();
 const cl=await v.mountOfficeFile(f,c,{});await new Promise(r=>setTimeout(r,1500));
 const R={ms:Math.round(performance.now()-t0),pages:c.querySelectorAll('[data-hmp-docx-page]').length,tables:c.querySelectorAll('table').length,
  spans:[...c.querySelectorAll('td')].map(t=>[t.colSpan,t.rowSpan]),math:c.querySelectorAll('math').length,
  img:[...c.querySelectorAll('img')].map(i=>i.naturalWidth),texts:[...c.querySelectorAll('p[data-i]')].map(p=>p.textContent),
  idx:[...c.querySelectorAll('p[data-i]')].map(p=>+p.dataset.i),textOnly:!!c.querySelector('[role=status]')};
 // click-edit through the overlay
 const ov=await import('/visual-viewers/doc-html-overlay.mjs'),ed=await import('/visual-viewers/doc-edit-xml.mjs'),zz=await import('/visual-viewers/doc-edit-zip.mjs'),dm=await import('/visual-viewers/doc-edit.mjs');
 const dir=await zz.readDirectory(f),xml=new TextDecoder().decode(await zz.readEntry(dir,'word/document.xml')),paras=ed.scan(xml,ed.FORMATS.docx);
 const store=dm.makeStore(()=>{}),items=paras.map(p=>({pi:0,para:p,key:'0:'+p.i}));
 const o=ov.attachHtmlOverlay({container:c,model:{items,store},ui:{toast(){}}});
 const target=[...c.querySelectorAll('p[data-i]')].find(p=>p.textContent==='Tail');const r=target.getBoundingClientRect();
 R.located=await o.locate({target,x:r.left+3,y:r.top+3});target.focus();document.execCommand('insertText',false,'X');
 R.edits=[...store.edits.entries()];R.tailI=paras.find(p=>p.text==='Tail')?.i;
 cl();return R})().then(done,e=>done({err:String(e)+e.stack}))"""
try:
    d.get(f'http://127.0.0.1:{srv.server_address[1]}/pdf-test.html'); time.sleep(1)
    if os.environ.get('DOCX'):
        b = base64.b64encode(pathlib.Path(os.environ['DOCX']).read_bytes()).decode()
        r = d.execute_async_script(JS, b); print({k: v for k, v in r.items() if k in ('ms', 'pages', 'tables', 'math', 'textOnly', 'err')})
    else:
        r = d.execute_async_script(JS, base64.b64encode(build()).decode()); print(r)
        check('no error', 'err' not in r, r.get('err'))
        check('page view, not text-only', not r.get('textOnly'))
        check('two pages (explicit page break)', r.get('pages') == 2, r.get('pages'))
        check('real table drawn', r.get('tables') == 1)
        check('merged cells (colspan 2, rowspan 2)', [2, 1] in r.get('spans', []) and [1, 2] in r.get('spans', []), r.get('spans'))
        check('equation is MathML', r.get('math') == 1)
        check('picture decoded', r.get('img') and r['img'][0] > 0, r.get('img'))
        t = r.get('texts', [])
        check('tab stop is not a tab char / tab char kept', t and t[0] == 'Alpha\tBeta', repr(t[:1]))
        check('list number shown', any(x.startswith('1.') and x.endswith('Item') for x in t), t)
        check('click-edit goes to the store under the document.xml paragraph number', r.get('located') and len(r.get('edits', [])) == 1 and r['edits'][0][0] == f"0:{r['tailI']}" and r['edits'][0][1] in ('XTail', 'TailX'), (r.get('edits'), r.get('tailI')))
finally:
    d.quit(); shutil.rmtree(prof, ignore_errors=True)
print('FAILED: ' + ', '.join(fails) if fails else 'ALL PASS'); sys.exit(1 if fails else 0)
