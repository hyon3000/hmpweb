"""Synthetic fixtures for test-doc-picture-e2e.py: one small document per format (nothing from user folders).
Flow documents have PARAS paragraphs and a page break before paragraph SECOND_PAGE_AT (so there are two pages); sheets have two sheets;
slides have two slides. Formats that LibreOffice writes are converted from a hand-written flat ODF / HTML / CSV in a scratch folder."""
import os, pathlib, shutil, subprocess, sys, zipfile
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import doc_picture_fixtures as F

PARAS = [f'Paragraph number {i} lorem ipsum dolor sit amet consectetur' for i in range(1, 13)]
SECOND_PAGE_AT = 8   # 1-based paragraph that starts page 2 of the flow documents
NS = F._NS

def soffice(src, fmt, outdir, profile):
    """convert src to `fmt` (a --convert-to argument) in outdir; returns the new path or None"""
    outdir.mkdir(parents=True, exist_ok=True)
    r = subprocess.run(['soffice', f'-env:UserInstallation=file://{profile}', '--headless', '--norestore', '--convert-to', fmt, '--outdir', str(outdir), str(src)],
                       capture_output=True, text=True, timeout=180, env={**os.environ, 'HOME': str(profile)})
    ext = fmt.split(':')[0]
    out = outdir / (src.stem + '.' + ext)
    return out if out.exists() else None

def fodt_source(path):
    body = ''
    for i, p in enumerate(PARAS, 1):
        st = ' text:style-name="Pb"' if i == SECOND_PAGE_AT else ''
        body += f'<text:p{st}>{F.esc(p)}</text:p>'
    path.write_text(F.XH + f'<office:document {NS} office:version="1.2" office:mimetype="application/vnd.oasis.opendocument.text"><office:automatic-styles>'
        '<style:style style:name="Pb" style:family="paragraph"><style:paragraph-properties fo:break-before="page"/></style:style>'
        '<style:page-layout style:name="pm1"><style:page-layout-properties fo:page-width="21cm" fo:page-height="29.7cm" fo:margin-top="2cm" fo:margin-bottom="2cm" fo:margin-left="2cm" fo:margin-right="2cm"/></style:page-layout></office:automatic-styles>'
        '<office:master-styles><style:master-page style:name="Standard" style:page-layout-name="pm1"/></office:master-styles>'
        f'<office:body><office:text>{body}</office:text></office:body></office:document>', encoding='utf-8')

def fodp_source(path):
    pg = lambda n, t: (f'<draw:page draw:name="page{n}" draw:master-page-name="Default"><draw:frame svg:x="2cm" svg:y="2cm" svg:width="20cm" svg:height="3cm"><draw:text-box><text:p>{t}</text:p></draw:text-box></draw:frame></draw:page>')
    path.write_text(F.XH + f'<office:document {NS} office:version="1.2" office:mimetype="application/vnd.oasis.opendocument.presentation"><office:automatic-styles>'
        '<style:page-layout style:name="pm1"><style:page-layout-properties fo:page-width="28cm" fo:page-height="15.75cm" fo:margin-top="0cm" fo:margin-bottom="0cm" fo:margin-left="0cm" fo:margin-right="0cm"/></style:page-layout></office:automatic-styles>'
        '<office:master-styles><style:master-page style:name="Default" style:page-layout-name="pm1"/></office:master-styles>'
        f'<office:body><office:presentation>{pg(1, "Slide one title")}{pg(2, "Slide two title")}</office:presentation></office:body></office:document>', encoding='utf-8')

def fods_source(path):
    def sheet(name, k):
        rows = ''.join('<table:table-row>' + ''.join(f'<table:table-cell office:value-type="string"><text:p>{name} r{r}c{c}</text:p></table:table-cell>' for c in range(1, 9)) + '</table:table-row>' for r in range(1, 21))
        return f'<table:table table:name="{name}">{"<table:table-column table:number-columns-repeated=\"8\"/>"}{rows}</table:table>'
    path.write_text(F.XH + '<office:document xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" office:version="1.2" office:mimetype="application/vnd.oasis.opendocument.spreadsheet">'
        f'<office:body><office:spreadsheet>{sheet("First", 1)}{sheet("Second", 2)}</office:spreadsheet></office:body></office:document>', encoding='utf-8')

def build_all(out, profile, want=None, log=print):
    """out/<name>.<ext> for every format that can be made; returns {ext: path}"""
    out = pathlib.Path(out); out.mkdir(parents=True, exist_ok=True); profile = pathlib.Path(profile); src = out / 'src'; src.mkdir(exist_ok=True)
    res = {}
    def ok(ext): return want is None or ext in want
    def put(ext, p):
        if p and p.exists():
            res[ext] = p
        else: log('fixture missing:', ext)
    # plain ones
    if ok('txt'): p = out / 'doc.txt'; F.make_txt(p, PARAS); put('txt', p)
    if ok('md'): p = out / 'doc.md'; p.write_text('# Title\n\n' + '\n\n'.join(PARAS) + '\n', encoding='utf-8'); put('md', p)
    if ok('html'): p = out / 'doc.html'; F.make_html(p, PARAS); put('html', p)
    tex = '\\documentclass{article}\n\\begin{document}\n' + '\n\n'.join(PARAS[:6]) + '\n\n\\newpage\n\n' + '\n\n'.join(PARAS[6:]) + '\n\\end{document}\n'
    for e in ('tex', 'ltx', 'latex'):
        if ok(e): p = out / f'doc.{e}'; p.write_text(tex, encoding='utf-8'); put(e, p)
    if ok('dvi'):
        t = src / 'doc.tex'; t.write_text(tex)
        subprocess.run(['latex', '-interaction=nonstopmode', '-output-directory', str(src), str(t)], capture_output=True, timeout=120, cwd=str(src))
        if (src / 'doc.dvi').exists(): shutil.copy(src / 'doc.dvi', out / 'doc.dvi'); put('dvi', out / 'doc.dvi')
    if ok('pdf'): p = out / 'doc.pdf'; F.make_pdf(p, 2, lambda n: f'Page {n} hello world'); put('pdf', p)
    # LibreOffice family
    s = src / 'doc.fodt'; fodt_source(s)
    if ok('fodt'): shutil.copy(s, out / 'doc.fodt'); put('fodt', out / 'doc.fodt')
    for ext, flt in (('odt', 'odt'), ('ott', 'ott'), ('rtf', 'rtf'), ('doc', 'doc:MS Word 97'), ('docx', 'docx:MS Word 2007 XML'), ('dotx', 'dotx:MS Word 2007 XML Template')):
        if ok(ext): put(ext, soffice(s, flt, out, profile))
    if ok('dot'):
        d = out / 'doc.doc'
        if d.exists(): shutil.copy(d, out / 'doc.dot'); put('dot', out / 'doc.dot')
    p = src / 'doc.fodp'; fodp_source(p)
    if ok('fodp'): shutil.copy(p, out / 'doc.fodp'); put('fodp', out / 'doc.fodp')
    for ext, flt in (('odp', 'odp'), ('otp', 'otp'), ('ppt', 'ppt:MS PowerPoint 97'), ('pptx', 'pptx:Impress MS PowerPoint 2007 XML'), ('pps', 'pps:MS PowerPoint 97 Autoplay'), ('ppsx', 'ppsx:Impress MS PowerPoint 2007 XML AutoPlay')):
        if ok(ext): put(ext, soffice(p, flt, out, profile))
    if ok('pps') and 'ppt' in res: shutil.copy(res['ppt'], out / 'doc.pps'); put('pps', out / 'doc.pps')   # same container as .ppt (the extension is what the editor keys on)
    if ok('pptm') and 'pptx' in res:   # macro-enabled flavour: same package, other main content type
        z = zipfile.ZipFile(res['pptx']); o = out / 'doc.pptm'
        with zipfile.ZipFile(o, 'w', zipfile.ZIP_DEFLATED) as w:
            for i in z.infolist():
                b = z.read(i.filename)
                if i.filename == '[Content_Types].xml': b = b.replace(b'presentationml.presentation.main+xml', b'presentationml.presentation.macroEnabled.main+xml')
                w.writestr(i.filename, b)
        put('pptm', o)
    # drawings
    g = src / 'doc.fodg'; F.make_fodg(g)
    if ok('fodg'): shutil.copy(g, out / 'doc.fodg'); put('fodg', out / 'doc.fodg')
    for ext, flt in (('odg', 'odg'), ('otg', 'otg')):
        if ok(ext): put(ext, soffice(g, flt, out, profile))
    # sheets
    s = src / 'sheet.fods'; fods_source(s)
    if ok('fods'): shutil.copy(s, out / 'sheet.fods'); put('fods', out / 'sheet.fods')
    for ext, flt in (('ods', 'ods'), ('ots', 'ots'), ('xls', 'xls:MS Excel 97'), ('xlt', 'xlt:MS Excel 97 Vorlage/Template'), ('xlsx', 'xlsx:Calc MS Excel 2007 XML'), ('xltx', 'xltx:Calc MS Excel 2007 XML Template'), ('xlsm', 'xlsm:Calc MS Excel 2007 VBA XML')):
        if ok(ext): put(ext, soffice(s, flt, out, profile))
    if ok('xltm') and 'xltx' in res:
        z = zipfile.ZipFile(res['xltx']); o = out / 'sheet.xltm'
        with zipfile.ZipFile(o, 'w', zipfile.ZIP_DEFLATED) as w:
            for i in z.infolist():
                b = z.read(i.filename)
                if i.filename == '[Content_Types].xml': b = b.replace(b'spreadsheetml.template.main+xml', b'spreadsheetml.template.macroEnabled.main+xml')
                w.writestr(i.filename, b)
        put('xltm', o)
    if ok('csv'): p = out / 'sheet.csv'; p.write_text('\n'.join(','.join(f'First r{r}c{c}' for c in range(1, 9)) for r in range(1, 21)) + '\n'); put('csv', p)
    if ok('tsv'): p = out / 'sheet.tsv'; p.write_text('\n'.join('\t'.join(f'First r{r}c{c}' for c in range(1, 9)) for r in range(1, 21)) + '\n'); put('tsv', p)
    # HWPX / HWP: the repo's own test files
    here = pathlib.Path(__file__).resolve().parent.parent / 'visual-viewers/rebuild/tests'
    if ok('hwpx') and (here / 'out.hwpx').exists(): shutil.copy(here / 'out.hwpx', out / 'doc.hwpx'); put('hwpx', out / 'doc.hwpx')
    if ok('hwp') and (here / 'sample.hwp').exists(): shutil.copy(here / 'sample.hwp', out / 'doc.hwp'); put('hwp', out / 'doc.hwp')
    return res

if __name__ == '__main__':
    r = build_all(sys.argv[1], sys.argv[2]); print({k: v.name for k, v in r.items()})
