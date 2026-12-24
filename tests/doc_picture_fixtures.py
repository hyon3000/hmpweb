"""Tiny synthetic documents and pictures for test-doc-picture-ui.py (nothing is read from user folders)."""
import struct, zlib, zipfile

XH = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
def esc(t): return t.replace('&', '&amp;').replace('<', '&lt;')

def make_png(path, w=120, h=80, rgb=(200, 40, 40)):
    raw = b''.join(b'\x00' + bytes(rgb) * w for _ in range(h))
    def chunk(t, d): c = struct.pack('>I', len(d)) + t + d; return c + struct.pack('>I', zlib.crc32(t + d) & 0xffffffff)
    path.write_bytes(b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 2, 0, 0, 0)) + chunk(b'IDAT', zlib.compress(raw)) + chunk(b'IEND', b''))

def zipw(path, files, stored_first=None):
    with zipfile.ZipFile(path, 'w', zipfile.ZIP_DEFLATED) as z:
        if stored_first: z.writestr(zipfile.ZipInfo(stored_first[0]), stored_first[1], zipfile.ZIP_STORED)
        for k, v in files.items(): z.writestr(k, v)

def make_pdf(path, n, words):
    objs = [b'<< /Type /Catalog /Pages 2 0 R >>', f'<< /Type /Pages /Kids [{" ".join(f"{3 + 2 * i} 0 R" for i in range(n))}] /Count {n} >>'.encode()]
    for i in range(n):
        st = f'BT /F1 18 Tf 72 700 Td ({words(i + 1)}) Tj ET'.encode()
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
    body = ''.join(f'<w:p><w:r><w:rPr><w:sz w:val="28"/></w:rPr><w:t xml:space="preserve">{esc(p)}</w:t></w:r></w:p>' for p in paras)
    zipw(path, {
      '[Content_Types].xml': XH + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
      '_rels/.rels': XH + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
      'word/document.xml': XH + f'<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>{body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>'})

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
    def u(t): return ''.join(c if ord(c) < 128 else f'\\u{ord(c)}?' for c in t)
    path.write_text('{\\rtf1\\ansi\\deff0{\\fonttbl{\\f0 Arial;}}' + ''.join('\\pard ' + u(p) + '\\par\n' for p in paras) + '}', encoding='ascii')

def make_html(path, paras):
    path.write_text('<!doctype html><html><head><meta charset="utf-8"><title>t</title></head><body>' + ''.join(f'<p>{esc(p)}</p>\n' for p in paras) + '</body></html>', encoding='utf-8')

def make_txt(path, lines):
    path.write_text('\n'.join(lines) + '\n', encoding='utf-8')

_NS = ('xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" '
       'xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0" xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0"')
_LAYOUT = '<style:page-layout style:name="pm1"><style:page-layout-properties fo:page-width="21cm" fo:page-height="29.7cm" fo:margin-top="1cm" fo:margin-bottom="1cm" fo:margin-left="1cm" fo:margin-right="1cm"/></style:page-layout>'
def _draw_page(): return '<draw:page draw:name="page1" draw:master-page-name="Default"><draw:rect svg:x="2cm" svg:y="2cm" svg:width="8cm" svg:height="3cm"><text:p>Hello drawing</text:p></draw:rect></draw:page>'

def make_fodg(path):
    path.write_text(XH + f'<office:document {_NS} office:version="1.2" office:mimetype="application/vnd.oasis.opendocument.graphics"><office:automatic-styles>{_LAYOUT}</office:automatic-styles><office:master-styles><style:master-page style:name="Default" style:page-layout-name="pm1"/></office:master-styles><office:body><office:drawing>{_draw_page()}</office:drawing></office:body></office:document>', encoding='utf-8')

def make_odg(path):
    man = XH + '<manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.2"><manifest:file-entry manifest:full-path="/" manifest:media-type="application/vnd.oasis.opendocument.graphics"/><manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/><manifest:file-entry manifest:full-path="styles.xml" manifest:media-type="text/xml"/></manifest:manifest>'
    zipw(path, {'META-INF/manifest.xml': man,
      'styles.xml': XH + f'<office:document-styles {_NS} office:version="1.2"><office:automatic-styles>{_LAYOUT}</office:automatic-styles><office:master-styles><style:master-page style:name="Default" style:page-layout-name="pm1"/></office:master-styles></office:document-styles>',
      'content.xml': XH + f'<office:document-content {_NS} office:version="1.2"><office:body><office:drawing>{_draw_page()}</office:drawing></office:body></office:document-content>'},
      ('mimetype', b'application/vnd.oasis.opendocument.graphics'))

def make_fodt(path, paras):
    path.write_text(XH + f'<office:document {_NS} office:version="1.2" office:mimetype="application/vnd.oasis.opendocument.text"><office:body><office:text>' + ''.join(f'<text:p>{esc(p)}</text:p>' for p in paras) + '</office:text></office:body></office:document>', encoding='utf-8')
