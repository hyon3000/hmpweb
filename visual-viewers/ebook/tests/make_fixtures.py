#!/usr/bin/env python3.12
"""Generates tiny e-book / comic fixtures for the e-book tests. Usage: make_fixtures.make_all(dir) -> dict name -> path."""
import base64, io, os, struct, zipfile, zlib, pathlib
from PIL import Image, ImageDraw

def png_bytes(w, h, color, text=''):
    im = Image.new('RGB', (w, h), color); d = ImageDraw.Draw(im)
    if w > 20 and h > 20: d.rectangle([4, 4, w - 5, h - 5], outline=(255, 255, 255), width=3)
    if text: d.text((12, 12), text, fill=(255, 255, 255))
    b = io.BytesIO(); im.save(b, 'PNG'); return b.getvalue()
def jpg_bytes(w, h, color, text=''):
    im = Image.new('RGB', (w, h), color); d = ImageDraw.Draw(im)
    if text: d.text((12, 12), text, fill=(255, 255, 255))
    b = io.BytesIO(); im.save(b, 'JPEG'); return b.getvalue()

def paras(prefix, n, extra=None):
    out = []
    for i in range(1, n + 1):
        t = f'{prefix} paragraph {i}. The quick brown fox jumps over the lazy dog while reading a long line of ordinary book text.'
        if extra and i == extra[0]: t += ' ' + extra[1]
        out.append(f'<p id="{prefix.lower().replace(" ", "")}p{i}">{t}</p>')
    return '\n'.join(out)

XHTML = '<?xml version="1.0" encoding="utf-8"?><!DOCTYPE html><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="{lang}"{dir}><head><meta charset="utf-8"/><title>{title}</title><link rel="stylesheet" type="text/css" href="style.css"/>{head}</head><body>{body}</body></html>'

def make_epub(path, version=3, rtl=False, vertical=False, nchap=3, drm=None, pad=None, extra_files=None):
    lang = 'ar' if rtl else ('ja' if vertical else 'en')
    css = 'body{font-family:serif;color:#222;background:#fafafa}h1{color:#a00;background-image:url(images/bg.png)}p{text-indent:1em}.big{font-size:2em}'
    if vertical: css += 'html,body{writing-mode:vertical-rl;-webkit-writing-mode:vertical-rl}'
    chapters = []
    for i in range(1, nchap + 1):
        if rtl: txt = '<h1 id="top">الفصل %d</h1>' % i + '\n'.join(f'<p id="c{i}p{k}">هذه فقرة رقم {k} من الفصل {i} في كتاب عربي قصير للاختبار.</p>' for k in range(1, 40))
        elif vertical: txt = '<h1 id="top">第%d章</h1>' % i + '\n'.join(f'<p id="c{i}p{k}">これは第{i}章の第{k}段落です。縦書きの日本語の本のテストです。</p>' for k in range(1, 30))
        else:
            extra = (7, 'A rare zebraword appears here.') if i == 3 else None
            txt = f'<h1 id="top">Chapter {i}</h1>' + paras(f'Chapter {i}', 60, extra)
            if i == 1:
                txt += '<p><img src="images/pic.png" alt="local picture" id="localpic"/> <img src="http://example.com/remote.png" alt="remote picture" id="remotepic"/></p>'
                txt += '<p><a id="lnk-ch2" href="ch2.xhtml">go to chapter two</a> <a id="lnk-note" href="ch2.xhtml#chapter2p5">note five</a> <a id="lnk-ext" href="https://example.com/">external</a> <a id="lnk-js" href="javascript:alert(1)">js link</a></p>'
                txt += '<script>document.title="PWNED";window.parent.postMessage("x","*")</script><p id="evil" onclick="alert(1)" style="background:url(http://example.com/track.png)">handler text</p><iframe src="http://example.com"></iframe><form action="http://example.com"><input name="q"/></form>'
        chapters.append((f'ch{i}.xhtml', f'Chapter {i}', XHTML.format(lang=lang, dir=' dir="rtl"' if rtl else '', title=f'Chapter {i}', head='', body=txt)))
    items = ''.join(f'<item id="c{i+1}" href="{n}" media-type="application/xhtml+xml"/>' for i, (n, _, _) in enumerate(chapters))
    spine = ''.join(f'<itemref idref="c{i+1}"/>' for i in range(len(chapters)))
    nav_pts = ''.join(f'<li><a href="{n}">{t}</a>' + (f'<ol><li><a href="{n}#chapter{i+1}p30">Section 30</a></li></ol>' if i == 1 and not rtl and not vertical else '') + '</li>' for i, (n, t, _) in enumerate(chapters))
    cover_meta = '<meta name="cover" content="cover-img"/>' if version == 2 else ''
    opf = f'<?xml version="1.0" encoding="utf-8"?><package xmlns="http://www.idpf.org/2007/opf" version="{version}.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:opf="http://www.idpf.org/2007/opf"><dc:identifier id="id">urn:uuid:12345</dc:identifier><dc:title>Test Book {"RTL" if rtl else "Vertical" if vertical else "EN"}</dc:title><dc:creator>Ada Tester</dc:creator><dc:language>{lang}</dc:language><dc:publisher>HMP Press</dc:publisher>{cover_meta}</metadata><manifest>{items}<item id="css" href="style.css" media-type="text/css"/><item id="cover-img" href="images/cover.png" media-type="image/png"{" properties=\"cover-image\"" if version == 3 else ""}/><item id="pic" href="images/pic.png" media-type="image/png"/><item id="bg" href="images/bg.png" media-type="image/png"/>' + ('<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>' if version == 3 else '<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>') + f'</manifest><spine{" page-progression-direction=\"rtl\"" if rtl else ""}{"" if version == 3 else " toc=\"ncx\""}>{spine}</spine></package>'
    nav = f'<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>nav</title></head><body><nav epub:type="toc"><ol>{nav_pts}</ol></nav></body></html>'
    ncx = '<?xml version="1.0" encoding="utf-8"?><ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1"><navMap>' + ''.join(f'<navPoint id="n{i}" playOrder="{i}"><navLabel><text>{t}</text></navLabel><content src="{n}"/></navPoint>' for i, (n, t, _) in enumerate(chapters, 1)) + '</navMap></ncx>'
    with zipfile.ZipFile(path, 'w') as z:
        z.writestr(zipfile.ZipInfo('mimetype'), 'application/epub+zip', zipfile.ZIP_STORED)
        z.writestr('META-INF/container.xml', '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>', zipfile.ZIP_DEFLATED)
        if drm == 'adobe': z.writestr('META-INF/encryption.xml', '<encryption xmlns="urn:oasis:names:tc:opendocument:xmlns:container" xmlns:enc="http://www.w3.org/2001/04/xmlenc#"><enc:EncryptedData><enc:EncryptionMethod Algorithm="http://www.w3.org/2001/04/xmlenc#aes128-cbc"/><enc:CipherData><enc:CipherReference URI="OEBPS/ch1.xhtml"/></enc:CipherData></enc:EncryptedData></encryption>')
        if drm == 'fonts': z.writestr('META-INF/encryption.xml', '<encryption xmlns="urn:oasis:names:tc:opendocument:xmlns:container" xmlns:enc="http://www.w3.org/2001/04/xmlenc#"><enc:EncryptedData><enc:EncryptionMethod Algorithm="http://www.idpf.org/2008/embedding"/><enc:CipherData><enc:CipherReference URI="OEBPS/f.otf"/></enc:CipherData></enc:EncryptedData></encryption>')
        z.writestr('OEBPS/content.opf', opf, zipfile.ZIP_DEFLATED)
        z.writestr('OEBPS/nav.xhtml' if version == 3 else 'OEBPS/toc.ncx', nav if version == 3 else ncx, zipfile.ZIP_DEFLATED)
        z.writestr('OEBPS/style.css', css, zipfile.ZIP_DEFLATED)
        z.writestr('OEBPS/images/cover.png', png_bytes(300, 450, (30, 80, 160), 'COVER'))
        z.writestr('OEBPS/images/pic.png', png_bytes(120, 80, (160, 40, 40), 'PIC'))
        z.writestr('OEBPS/images/bg.png', png_bytes(8, 8, (200, 200, 0)))
        for n, _, body in chapters: z.writestr('OEBPS/' + n, body, zipfile.ZIP_DEFLATED)
        for k, v in (extra_files or {}).items(): z.writestr(k, v)
        if pad: pad(z)

def make_huge_epub(path, size=2 * 1024 ** 3):
    """An EPUB whose archive is `size` bytes: one real chapter, one giant STORED filler member written sparsely (the file is a sparse file)."""
    make_epub(path, 3, nchap=2)
    base = pathlib.Path(path).read_bytes()
    # append a stored member of `size` zeros by rebuilding the zip by hand: local header + sparse data + new central directory
    zf = zipfile.ZipFile(io.BytesIO(base)); central_old = zf.infolist(); zf.close()
    eocd = base.rfind(b'PK\x05\x06')
    cd_off, cd_size, cnt = struct.unpack('<I', base[eocd + 16:eocd + 20])[0], struct.unpack('<I', base[eocd + 12:eocd + 16])[0], struct.unpack('<H', base[eocd + 10:eocd + 12])[0]
    head, cd = base[:cd_off], base[cd_off:cd_off + cd_size]
    name = b'OEBPS/filler.bin'; fsize = size
    with open(path, 'wb') as f:
        f.write(head); lho = f.tell()
        f.write(struct.pack('<IHHHHHIIIHH', 0x04034b50, 45, 0, 0, 0, 0x21, 0, 0xffffffff, 0xffffffff, len(name), 20) + name + struct.pack('<HHQQ', 1, 16, fsize, fsize))
        f.seek(fsize, 1); cd_pos = f.tell()
        f.write(cd)
        ext = struct.pack('<HHQQQ', 1, 24, fsize, fsize, lho)
        f.write(struct.pack('<IHHHHHHIIIHHHHHII', 0x02014b50, 45, 45, 0, 0, 0, 0x21, 0, 0xffffffff, 0xffffffff, len(name), len(ext), 0, 0, 0, 0, 0xffffffff) + name + ext)
        cd_end = f.tell()
        # ZIP64 EOCD + locator + EOCD
        z64 = f.tell()
        f.write(struct.pack('<IQHHIIQQQQ', 0x06064b50, 44, 45, 45, 0, 0, cnt + 1, cnt + 1, cd_end - cd_pos, cd_pos))
        f.write(struct.pack('<IIQI', 0x07064b50, 0, z64, 1))
        f.write(struct.pack('<IHHHHIIH', 0x06054b50, 0, 0, 0xffff, 0xffff, 0xffffffff, 0xffffffff, 0))


# ---------------- MOBI / AZW3 ----------------
def palmdoc_compress(data):
    """Small real PalmDOC LZ77 compressor (back-references, space+letter pairs, literal runs)."""
    out = bytearray(); i = 0; n = len(data)
    while i < n:
        best = 0; dist = 0
        for d in range(1, min(i, 2047) + 1):
            l = 0
            while l < 10 and i + l < n and data[i + l - d] == data[i + l]: l += 1
            if l > best: best, dist = l, d
        if best >= 3:
            m = (dist << 3) | (best - 3); out += bytes([0x80 | (m >> 8), m & 255]); i += best; continue
        c = data[i]
        if c == 32 and i + 1 < n and 0x40 <= data[i + 1] <= 0x7f:
            out.append(data[i + 1] ^ 0x80); i += 2; continue
        if c == 0 or 9 <= c <= 0x7f: out.append(c); i += 1; continue
        j = i; lit = bytearray()
        while j < n and len(lit) < 8 and not (data[j] == 0 or 9 <= data[j] <= 0x7f): lit.append(data[j]); j += 1
        out.append(len(lit)); out += lit; i = j
    return bytes(out)

def fwd_varint(v):
    parts = []
    while True:
        parts.append(v & 0x7f); v >>= 7
        if not v: break
    parts.reverse(); parts[-1] |= 0x80
    return bytes(parts)

def build_records_text(text, comp, recsize=4096, extra_flags=0):
    recs = []
    for i in range(0, len(text), recsize):
        chunk = text[i:i + recsize]
        body = palmdoc_compress(chunk) if comp == 2 else chunk
        tail = b''
        if extra_flags & 2: tail = b'zz' + bytes([0x80 | 3])      # trailing entry: 2 data bytes + backward varint (total 3)
        if extra_flags & 1: tail = bytes([0]) + tail              # multibyte overlap byte (count 1)
        recs.append(body + tail)
    return recs

def png_or_jpg(kind, i): return png_bytes(80, 60, (40 + i * 40, 90, 160), 'IMG%d' % i) if kind == 'png' else jpg_bytes(80, 60, (40 + i * 40, 90, 160), 'IMG%d' % i)

def exth(items):
    body = b''
    for t, v in items:
        if isinstance(v, str): v = v.encode('utf-8')
        elif isinstance(v, int): v = struct.pack('>I', v)
        body += struct.pack('>II', t, 8 + len(v)) + v
    total = 12 + len(body); pad = (-total) % 4
    return b'EXTH' + struct.pack('>II', total + pad, len(items)) + body + b'\0' * pad

def mobi_header(version, textlen, nrec_text, comp, enc_flag, extra_flags, first_image, exthblob, title, huff=None):
    hl = 264
    h = bytearray(16 + hl)
    struct.pack_into('>HHIHHHH', h, 0, comp, 0, textlen, nrec_text, 4096, enc_flag, 0)
    h[16:20] = b'MOBI'; struct.pack_into('>III', h, 20, hl, 2, 65001); struct.pack_into('>II', h, 32, 12345, version)
    for o in range(40, 80, 4): struct.pack_into('>I', h, o, 0xffffffff)
    struct.pack_into('>I', h, 0x50, nrec_text + 1)
    struct.pack_into('>II', h, 0x54, 16 + hl + len(exthblob), len(title.encode()))
    struct.pack_into('>I', h, 0x5c, 9); struct.pack_into('>I', h, 0x68, version)
    struct.pack_into('>I', h, 0x6c, first_image)
    struct.pack_into('>I', h, 0x70, huff[0] if huff else 0xffffffff); struct.pack_into('>I', h, 0x74, huff[1] if huff else 0)
    struct.pack_into('>I', h, 0x80, 0x40)
    struct.pack_into('>I', h, 0xa8, 0xffffffff)
    struct.pack_into('>H', h, 0xf2, extra_flags)
    for o in (0xf4, 0xf8, 0xfc, 0x100, 0x104): struct.pack_into('>I', h, o, 0xffffffff)
    return bytes(h) + exthblob + title.encode('utf-8') + b'\0\0'

def palmdb(name, records, creator=b'MOBI', typ=b'BOOK'):
    n = len(records); off = 78 + n * 8 + 2; offs = []
    for r in records: offs.append(off); off += len(r)
    h = name.encode()[:31].ljust(32, b'\0') + b'\0' * 28 + typ + creator + struct.pack('>IIH', 0, 0, n)
    assert len(h) == 78, len(h)
    lst = b''.join(struct.pack('>I', o) + bytes([0, 0, 0, i & 255]) for i, o in enumerate(offs))
    return h + lst + b'\0\0' + b''.join(records)

MOBI_BOOK_HTML = ('<html><head><guide><reference type="toc" title="Contents" filepos="0000000000"/></guide></head><body>'
  '<h1>First Chapter</h1><p>Opening text with <b>bold</b> and an image <img recindex="00001"/> inside. Zebraword is here.</p>'
  + ''.join('<p>Paragraph %d of the first chapter, it has some words to fill the page of this small book.</p>' % i for i in range(1, 80))
  + '<mbp:pagebreak/><h2>Second Chapter</h2><p>Second chapter starts here. <a filepos="%(fp)010d">jump to the third</a> and a second image <img recindex="00002"/>.</p>'
  + ''.join('<p>Second paragraph %d, 日本語のテキスト and Ünïcödé text.</p>' % i for i in range(1, 60))
  + '<mbp:pagebreak/><h2 id="third">Third Chapter</h2><p>Third chapter text.</p></body></html>')

def make_mobi(path, comp=2, extra_flags=3, drm=False, truncate=None, huff=False, joint=False, pad_records=0):
    b = (MOBI_BOOK_HTML % {'fp': 0}).encode('utf-8'); fp = b.index(b'<h2 id="third">')
    text = (MOBI_BOOK_HTML % {'fp': fp}).encode('utf-8')
    trecs = build_records_text(text, 1 if huff else comp, extra_flags=extra_flags)
    imgs = [png_or_jpg('png', 1), png_or_jpg('jpg', 2)]
    first_image = 1 + len(trecs); extra = []; hf = None
    if huff:
        dict1 = struct.pack('>256I', *([(255 << 8) | 0x88] * 256)); dict2 = struct.pack('>64I', *([0] * 64))
        huffrec = b'HUFF' + struct.pack('>I', 0x18) + struct.pack('>II', 24, 24 + 1024) + b'\0' * 8 + dict1 + dict2
        slices = b''.join(struct.pack('>H', 1 | 0x8000) + bytes([255 - k]) for k in range(256))
        cdic = b'CDIC' + struct.pack('>III', 16, 256, 8) + struct.pack('>256H', *[512 + 3 * k for k in range(256)]) + slices
        extra = [huffrec, cdic]; hf = (first_image + len(imgs), 2)
    body_recs = trecs + imgs + extra + [b'\xe9\x8e\x0d\x0a']
    if pad_records: body_recs += [b'\0\0\0\0'] * pad_records   # a record table of the largest size a PalmDB can have (16-bit count)
    items = [(100, 'Mobi Author'), (503, 'Test Mobi Book'), (524, 'en'), (201, 0)]
    kf8 = []
    if joint:   # MOBI 6 part + BOUNDARY record + a complete KF8 book (EXTH 121 = record number of the KF8 header)
        kf8 = azw3_records(); items.append((121, 1 + len(body_recs) + 1))
    ex = exth(items)
    r0 = mobi_header(6, len(text), len(trecs), 17480 if huff else comp, 2 if drm else 0, extra_flags, first_image, ex, 'Test Mobi Book', hf)
    data = palmdb('Test Mobi Book', [r0] + body_recs + ([b'BOUNDARY'] + kf8 if joint else []))
    pathlib.Path(path).write_bytes(data[:truncate] if truncate else data)
    pathlib.Path(str(path) + '.expected').write_bytes(text)

def make_plain_palmdoc(path):
    text = ('\n'.join('Line %d: the plain PalmDOC book text for line number %d.' % (i, i) for i in range(1, 400))).encode('latin-1')
    recs = [struct.pack('>HHIHHHH', 2, 0, len(text), (len(text) + 4095) // 4096, 4096, 0, 0)] + [palmdoc_compress(text[i:i + 4096]) for i in range(0, len(text), 4096)]
    pathlib.Path(path).write_bytes(palmdb('Plain', recs, creator=b'REAd', typ=b'TEXt'))

def indx_pair(entries, tagx_def, cncx_count=0):
    """-> (primary INDX record with TAGX, one data record)"""
    hl = 192
    tagx = b'TAGX' + struct.pack('>II', 12 + 4 * len(tagx_def), 1) + b''.join(bytes(t) for t in tagx_def)
    body = b''; offs = []
    for label, cbs, vals in entries:
        offs.append(hl + len(body)); body += bytes([len(label)]) + label.encode() + cbs + vals
    idxt_off = hl + len(body); idxt = b'IDXT' + b''.join(struct.pack('>H', o) for o in offs); idxt += b'\0' * ((-len(idxt)) % 4)
    d = bytearray(hl); d[0:4] = b'INDX'; struct.pack_into('>I', d, 4, hl); struct.pack_into('>I', d, 20, idxt_off); struct.pack_into('>I', d, 24, len(entries)); struct.pack_into('>I', d, 28, 65001)
    head = bytearray(hl); head[0:4] = b'INDX'; struct.pack_into('>I', head, 4, hl); struct.pack_into('>I', head, 24, 1); struct.pack_into('>I', head, 28, 65001); struct.pack_into('>I', head, 52, cncx_count)
    return bytes(head) + tagx, bytes(d) + body + idxt

def azw3_records():
    css = b'h1{color:#0a5} p{margin:.3em 0}'
    raw = b''; skels = []; chunks = []
    for fi in range(2):
        skel = b'<html><head><link rel="stylesheet" href="kindle:flow:0001?mime=text/css"/><title>x</title></head><body aid="0"></body></html>'
        ins = skel.index(b'</body>')
        bodies = [('<div><h1>Kindle Chapter %d</h1>' % (fi + 1) + ''.join('<p>Kindle paragraph %d in chapter %d with words.</p>' % (i, fi + 1) for i in range(1, 40)) + '</div>').encode(),
                  ('<div><p>Tail of chapter %d <img src="kindle:embed:0001?mime=image/png"/> <a href="kindle:pos:fid:0002:off:0000000000">to chapter 2</a> zebraword%d</p></div>' % (fi + 1, fi)).encode()]
        start = len(raw); raw += skel; ptr = ins; c0 = 0
        for k, b in enumerate(bodies):
            raw += b; chunks.append((start + ptr, fi, k, c0, len(b))); ptr += len(b); c0 += len(b)
        skels.append((start, len(skel), len(bodies)))
    flow0_len = len(raw); raw += css
    fdst = b'FDST' + struct.pack('>II', 12, 2) + struct.pack('>II', 0, flow0_len) + struct.pack('>II', flow0_len, len(raw))
    trecs = [raw[i:i + 4096] for i in range(0, len(raw), 4096)]
    sk_ent = [('SKEL%010d' % i, bytes([0x05]), fwd_varint(cnt) + fwd_varint(st) + fwd_varint(ln)) for i, (st, ln, cnt) in enumerate(skels)]
    ch_ent = [('%010d' % ip, bytes([0x0f]), fwd_varint(0) + fwd_varint(fi) + fwd_varint(k) + fwd_varint(c0) + fwd_varint(ln)) for (ip, fi, k, c0, ln) in chunks]
    sk_head, sk_data = indx_pair(sk_ent, [(1, 1, 0x03, 0), (6, 2, 0x0c, 0), (0, 0, 0, 1)])
    ch_head, ch_data = indx_pair(ch_ent, [(2, 1, 0x01, 0), (3, 1, 0x02, 0), (4, 1, 0x04, 0), (6, 2, 0x08, 0), (0, 0, 0, 1)])
    labels = ['Kindle Chapter 1', 'Kindle Chapter 2', 'Nested Section']; cncx = b''; offs = []
    for l in labels: offs.append(len(cncx)); cncx += fwd_varint(len(l.encode())) + l.encode()
    # NCX tags: 3 label (mask 4), 6 [fid, off] (mask 8), 4 parent (mask 0x10); values follow the table order
    ncx_ent = [('00', bytes([0x0c]), fwd_varint(offs[0]) + fwd_varint(0) + fwd_varint(0)),
               ('01', bytes([0x0c]), fwd_varint(offs[1]) + fwd_varint(2) + fwd_varint(0)),
               ('02', bytes([0x1c]), fwd_varint(offs[2]) + fwd_varint(2) + fwd_varint(0) + fwd_varint(1))]
    nc_head, nc_data = indx_pair(ncx_ent, [(3, 1, 0x04, 0), (6, 2, 0x08, 0), (4, 1, 0x10, 0), (0, 0, 0, 1)], cncx_count=1)
    imgs = [png_or_jpg('png', 1)]
    n_text = len(trecs); first_image = 1 + n_text; idx_start = first_image + len(imgs)
    rec_ncx, rec_skel, rec_chunk, rec_fdst = idx_start, idx_start + 3, idx_start + 5, idx_start + 7
    ex = exth([(100, 'Kindle Author'), (503, 'Test Azw3 Book'), (524, 'en'), (201, 0)])
    r0 = bytearray(mobi_header(8, len(raw), n_text, 1, 0, 0, first_image, ex, 'Test Azw3 Book'))
    struct.pack_into('>I', r0, 0xc0, rec_fdst); struct.pack_into('>I', r0, 0xc4, 2)
    struct.pack_into('>I', r0, 0xf4, rec_ncx); struct.pack_into('>I', r0, 0xf8, rec_chunk); struct.pack_into('>I', r0, 0xfc, rec_skel)
    return [bytes(r0)] + trecs + imgs + [nc_head, nc_data, cncx, sk_head, sk_data, ch_head, ch_data, fdst, b'\xe9\x8e\x0d\x0a']

def make_azw3(path):
    pathlib.Path(path).write_bytes(palmdb('Test Azw3 Book', azw3_records()))

# ---------------- FB2 ----------------
def make_fb2(path, enc='windows-1251', zipped=False):
    ru = 'Привет, мир! Это тестовая книга. Съешь ещё этих мягких французских булок.'
    cover = base64.b64encode(png_bytes(120, 180, (20, 120, 60), 'COVER')).decode(); pic = base64.b64encode(png_bytes(90, 60, (140, 60, 20), 'PIC')).decode()
    paras = ''.join('<p>Абзац номер %d. %s</p>' % (i, ru) for i in range(1, 50))
    xml = ('<?xml version="1.0" encoding="%s"?>\n<FictionBook xmlns="http://www.gribuser.ru/xml/fictionbook/2.0" xmlns:l="http://www.w3.org/1999/xlink"><description><title-info><genre>prose</genre><author><first-name>Иван</first-name><last-name>Тестов</last-name></author><book-title>Тестовая книга FB2</book-title><annotation><p>Annotation text</p></annotation><coverpage><image l:href="#cover.png"/></coverpage><lang>ru</lang></title-info><publish-info><publisher>HMP</publisher></publish-info></description>\n' % enc
      + '<body><title><p>Тестовая книга</p></title>\n<section id="s1"><title><p>Глава первая</p></title><epigraph><p>Эпиграф</p><text-author>Автор</text-author></epigraph><p>' + ru + ' <strong>жирный</strong> и <emphasis>курсив</emphasis>. Сноска<a l:href="#n1" type="note">[1]</a>.</p><image l:href="#pic.png"/><poem><stanza><v>Строка стиха раз</v><v>Строка стиха два</v></stanza></poem>' + paras
      + '\n<section id="s1a"><title><p>Подраздел</p></title><p>Вложенный раздел zebraword.</p></section></section>\n<section id="s2"><title><p>Глава вторая</p></title><p>Вторая глава. <a l:href="#s1">назад к первой</a></p><empty-line/><cite><p>Цитата</p></cite></section></body>\n'
      + '<body name="notes"><section id="n1"><title><p>1</p></title><p>Текст сноски.</p></section></body>\n<binary id="cover.png" content-type="image/png">' + cover + '</binary><binary id="pic.png" content-type="image/png">' + pic + '</binary></FictionBook>')
    data = xml.encode(enc)
    if zipped:
        with zipfile.ZipFile(path, 'w', zipfile.ZIP_DEFLATED) as z: z.writestr('book.fb2', data)
    else: pathlib.Path(path).write_bytes(data)

# ---------------- comics ----------------
def comic_page(i, w=80, h=120):
    return png_bytes(w, h, ((i * 37) % 200 + 30, (i * 91) % 200 + 30, (i * 53) % 200 + 30), 'P%d' % i)
def make_cbz(path, n=200, rtl=False):
    import random
    order = list(range(1, n + 1)); random.Random(5).shuffle(order)
    with zipfile.ZipFile(path, 'w', zipfile.ZIP_STORED) as z:
        for i in order: z.writestr('comic/page%d.png' % i, comic_page(i, 120 if i == 3 else 80, 80 if i == 3 else 120))
        z.writestr('comic/Thumbs.db', b'junk'); z.writestr('__MACOSX/comic/._page1.png', b'junk')
        z.writestr('ComicInfo.xml', '<?xml version="1.0"?><ComicInfo><Title>The Tester</Title><Series>Test Series</Series><Number>7</Number><Writer>Pat Pen</Writer>' + ('<Manga>YesAndRightToLeft</Manga>' if rtl else '') + '</ComicInfo>')
def _n7(v):  # 7z variable-length number
    if v < 0x80: return bytes([v])
    for k in range(1, 8):
        if v < 1 << (7 * (k + 1)): return bytes([(0xFF << (8 - k)) & 0xFF | (v >> (8 * k))]) + (v & ((1 << (8 * k)) - 1)).to_bytes(k, 'little')
    return b'\xff' + v.to_bytes(8, 'little')
def make_7z(path, files, method='lzma2'):
    """A real solid 7-Zip archive written by hand (no 7z tool needed): one folder, files = [(name, bytes)], method copy | lzma2 | lzma."""
    import zlib, lzma, struct
    raw = b''.join(b for _, b in files)
    if method == 'copy': packed, cid, props = raw, b'\x00', b''
    elif method == 'lzma2': packed, cid, props = lzma.compress(raw, lzma.FORMAT_RAW, filters=[{'id': lzma.FILTER_LZMA2, 'dict_size': 1 << 20}]), b'\x21', bytes([16])
    else:
        packed = lzma.compress(raw, lzma.FORMAT_RAW, filters=[{'id': lzma.FILTER_LZMA1, 'dict_size': 1 << 20, 'lc': 3, 'lp': 0, 'pb': 2}]); cid = b'\x03\x01\x01'
        props = bytes([(2 * 5 + 0) * 9 + 3]) + struct.pack('<I', 1 << 20)
    h = b'\x01\x04\x06\x00\x01\x09' + _n7(len(packed)) + b'\x00'                       # PackInfo
    h += b'\x07\x0b\x01\x00\x01' + bytes([len(cid) | (0x20 if props else 0)]) + cid + ((_n7(len(props)) + props) if props else b'') + b'\x0c' + _n7(len(raw)) + b'\x00'  # UnpackInfo
    h += b'\x08\x0d' + _n7(len(files)) + b'\x09' + b''.join(_n7(len(b)) for _, b in files[:-1]) + b'\x0a\x01' + b''.join(struct.pack('<I', zlib.crc32(b)) for _, b in files) + b'\x00\x00'  # SubStreams
    names = b''.join(n.encode('utf-16-le') + b'\0\0' for n, _ in files)
    h += b'\x05' + _n7(len(files)) + b'\x11' + _n7(len(names) + 1) + b'\x00' + names + b'\x00\x00'
    sh = struct.pack('<QQI', len(packed), len(h), zlib.crc32(h))
    open(path, 'wb').write(b'7z\xbc\xaf\x27\x1c\x00\x04' + struct.pack('<I', zlib.crc32(sh)) + sh + packed + h)
def make_cb7(path, n=200, rtl=False, method='lzma2'):
    import random
    order = list(range(1, n + 1)); random.Random(5).shuffle(order)
    fl = [('comic/page%d.png' % i, comic_page(i, 120 if i == 3 else 80, 80 if i == 3 else 120)) for i in order]
    fl.append(('ComicInfo.xml', ('<?xml version="1.0"?><ComicInfo><Title>The Tester</Title><Series>Test Series</Series><Number>7</Number><Writer>Pat Pen</Writer>' + ('<Manga>YesAndRightToLeft</Manga>' if rtl else '') + '</ComicInfo>').encode()))
    make_7z(path, fl, method)
def make_htmlz(path, main='index.html', evil=True):
    """A zipped HTML book as calibre writes it: index.html + style.css + images/ + metadata.opf + cover.jpg."""
    body = '<h1 id="top">HTMLZ Test Book</h1>' + ''.join('<p id="p%d">HTMLZ paragraph %d. The quick brown fox jumps over the lazy dog.</p>' % (i, i) for i in range(1, 60))
    body += '<p><img id="localpic" src="images/pic.png" alt="pic"/></p><p><img id="remotepic" src="http://example.com/x.png"/></p>'
    if evil: body += '<script>document.title="PWNED"</script><p id="evil" onclick="document.title=1" style="background:url(http://example.com/a.png)">evil</p><form><input name="x"></form>'
    html = '<!DOCTYPE html><html><head><meta charset="utf-8"><title>T</title><link rel="stylesheet" href="style.css"/></head><body>' + body + '</body></html>'
    opf = '<?xml version="1.0" encoding="utf-8"?><package xmlns="http://www.idpf.org/2007/opf" version="2.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>HTMLZ Test Title</dc:title><dc:creator>Zed Zipper</dc:creator><dc:language>en</dc:language></metadata><manifest/><spine/></package>'
    with zipfile.ZipFile(path, 'w', zipfile.ZIP_DEFLATED) as z:
        z.writestr(main, html); z.writestr('style.css', 'h1{color:#aa0000}'); z.writestr('images/pic.png', png_bytes(80, 60, (10, 120, 200), 'HZ'))
        z.writestr('metadata.opf', opf); z.writestr('cover.jpg', jpg_bytes(60, 80, (200, 30, 30), 'COVER'))
def make_cbt(path, n=12):
    import tarfile
    with tarfile.open(path, 'w') as t:
        for i in range(1, n + 1):
            b = comic_page(i); ti = tarfile.TarInfo('pages/p%03d.png' % i); ti.size = len(b); t.addfile(ti, io.BytesIO(b))
def make_cbr(path, n=8, v5=False, packed=False, encrypted=False):
    out = bytearray(b'Rar!\x1a\x07\x01\x00' if v5 else b'Rar!\x1a\x07\x00')
    def vi(v):
        r = bytearray()
        while True:
            b = v & 0x7f; v >>= 7
            if v: r.append(b | 0x80)
            else: r.append(b); break
        return bytes(r)
    if not v5:
        out += struct.pack('<HBHH', 0, 0x73, 0x80 if encrypted else 0, 13) + b'\0' * 6
        for i in range(1, n + 1):
            data = comic_page(i); name = ('page%d.png' % i).encode()
            body = struct.pack('<IIBIIBBHI', len(data), len(data), 2, zlib.crc32(data), 0, 29, 0x33 if packed else 0x30, len(name), 0x20) + name
            out += struct.pack('<HBHH', 0, 0x74, 0x8000, 7 + len(body)) + body + data
        out += struct.pack('<HBHH', 0, 0x7b, 0x4000, 7)
    else:
        mh = vi(1) + vi(0) + vi(0); out += b'\0\0\0\0' + vi(len(mh)) + mh
        for i in range(1, n + 1):
            data = comic_page(i); name = ('page%d.png' % i).encode()
            hdr = vi(2) + vi(2) + vi(len(data)) + vi(4) + vi(len(data)) + vi(0) + struct.pack('<I', zlib.crc32(data)) + vi(0x80 if packed else 0) + vi(0) + vi(len(name)) + name
            out += b'\0\0\0\0' + vi(len(hdr)) + hdr + data
        eh = vi(5) + vi(0) + vi(0); out += b'\0\0\0\0' + vi(len(eh)) + eh
    pathlib.Path(path).write_bytes(bytes(out))


def make_big_mobi(path, mb=300):
    """A real MOBI with `mb` MB of extra picture-like records after the text (only the record list may be read to open it)."""
    make_mobi(path, 2, 3)
    raw = pathlib.Path(path).read_bytes(); n = struct.unpack('>H', raw[76:78])[0]
    offs = [struct.unpack('>I', raw[78 + i * 8:82 + i * 8])[0] for i in range(n)] + [len(raw)]
    recs = [raw[offs[i]:offs[i + 1]] for i in range(n)]
    junk = b'\xff\xd8\xff' + b'\0' * (80 * 1024)
    extra = [junk] * int(mb * 1024 // 80)
    data = palmdb('Big Mobi', recs[:-1] + extra + recs[-1:])
    pathlib.Path(path).write_bytes(data)

def make_big_fb2(path, mb=600):
    """A real FictionBook whose last <binary> holds `mb` MB of base64 text (text sections are tiny)."""
    make_fb2(path, 'utf-8')
    data = pathlib.Path(path).read_bytes(); i = data.rindex(b'</FictionBook>')
    with open(path, 'wb') as f:
        f.write(data[:i]); f.write(b'<binary id="huge.bin" content-type="application/octet-stream">')
        blk = b'A' * (1024 * 1024 - 1) + b'\n'
        for _ in range(mb): f.write(blk)
        f.write(b'</binary></FictionBook>')

def _lorem_block(tag, n=40):
    return ''.join('<p>%s paragraph %d. The quick brown fox jumps over the lazy dog while reading a very long book.</p>' % (tag, i) for i in range(n))

def make_long_fb2(path, mb=100, sections=4, zipped=False, utf16=False):
    """A FictionBook of ~mb MB of text. sections=1 makes ONE giant section (windowed by the reader). Streamed (never held in memory).
    The text holds markers 'SEC<k>-START' and 'SEC<k>-END' and the last paragraph 'THE-END-MARKER'. zipped -> .fb2.zip (deflate: small on disk)."""
    import zipfile
    blk = _lorem_block('Filler', 400).encode('utf-8'); per = max(1, int(mb * 1024 * 1024 / sections / len(blk)))
    def gen():
        yield b'<?xml version="1.0" encoding="utf-8"?>\n<FictionBook xmlns="http://www.gribuser.ru/xml/fictionbook/2.0" xmlns:l="http://www.w3.org/1999/xlink"><description><title-info><genre>prose</genre><author><first-name>Long</first-name><last-name>Writer</last-name></author><book-title>Long Test Book</book-title><lang>en</lang></title-info></description><body>'
        for k in range(1, sections + 1):
            yield ('<section id="s%d"><title><p>Section %d</p></title><p>SEC%d-START</p>' % (k, k, k)).encode()
            for _ in range(per): yield blk
            yield ('<p>SEC%d-END</p>%s</section>' % (k, '<p>THE-END-MARKER</p>' if k == sections else '')).encode()
        yield b'</body></FictionBook>'
    if utf16:
        with open(path, 'wb') as f:
            f.write(b'\xff\xfe')
            for c in gen(): f.write(c.decode('utf-8').replace('encoding="utf-8"', 'encoding="utf-16"').encode('utf-16-le'))
    elif zipped:
        with zipfile.ZipFile(path, 'w', zipfile.ZIP_DEFLATED, compresslevel=1) as z, z.open('long.fb2', 'w', force_zip64=True) as f:
            for c in gen(): f.write(c)
    else:
        with open(path, 'wb') as f:
            for c in gen(): f.write(c)

def make_long_chapter_epub(path, mb=60):
    """An EPUB whose chapter 2 is ONE xhtml file of ~mb MB (deflated, streamed). Markers CH2-START / CH2-END; chapters 1 and 3 are small."""
    import zipfile
    blk = _lorem_block('Filler', 400).encode('utf-8'); per = max(1, int(mb * 1024 * 1024 / len(blk)))
    X = '<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>%s</title></head><body>%s'
    opf = '<?xml version="1.0" encoding="utf-8"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">urn:uuid:777</dc:identifier><dc:title>Long Chapter Book</dc:title><dc:language>en</dc:language></metadata><manifest><item id="c1" href="c1.xhtml" media-type="application/xhtml+xml"/><item id="c2" href="c2.xhtml" media-type="application/xhtml+xml"/><item id="c3" href="c3.xhtml" media-type="application/xhtml+xml"/><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/></manifest><spine><itemref idref="c1"/><itemref idref="c2"/><itemref idref="c3"/></spine></package>'
    nav = '<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>nav</title></head><body><nav epub:type="toc"><ol><li><a href="c1.xhtml">One</a></li><li><a href="c2.xhtml">Two (long)</a></li><li><a href="c3.xhtml">Three</a></li></ol></nav></body></html>'
    with zipfile.ZipFile(path, 'w') as z:
        z.writestr(zipfile.ZipInfo('mimetype'), 'application/epub+zip', zipfile.ZIP_STORED)
        z.writestr('META-INF/container.xml', '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>', zipfile.ZIP_DEFLATED)
        z.writestr('OEBPS/content.opf', opf, zipfile.ZIP_DEFLATED); z.writestr('OEBPS/nav.xhtml', nav, zipfile.ZIP_DEFLATED)
        z.writestr('OEBPS/c1.xhtml', X % ('One', '<h1>One</h1><p>Small first chapter.</p></body></html>'), zipfile.ZIP_DEFLATED)
        zi = zipfile.ZipInfo('OEBPS/c2.xhtml'); zi.compress_type = zipfile.ZIP_DEFLATED
        with z.open(zi, 'w', force_zip64=True) as f:
            f.write((X % ('Two', '<h1>Two</h1><p>CH2-START</p>')).encode())
            for _ in range(per): f.write(blk)
            f.write(b'<p>CH2-END</p></body></html>')
        z.writestr('OEBPS/c3.xhtml', X % ('Three', '<h1>Three</h1><p>Small last chapter.</p></body></html>'), zipfile.ZIP_DEFLATED)

def make_all(d):
    d = pathlib.Path(d); d.mkdir(parents=True, exist_ok=True); out = {}
    def reg(name, fn, *a, **k):
        p = d / name; fn(p, *a, **k); out[name] = str(p)
    reg('book3.epub', make_epub, 3)
    reg('book2.epub', make_epub, 2)
    reg('rtl.epub', make_epub, 3, rtl=True)
    reg('vertical.epub', make_epub, 3, vertical=True)
    reg('drm.epub', make_epub, 3, drm='adobe')
    reg('fontobf.epub', make_epub, 3, drm='fonts')
    reg('book.mobi', make_mobi, 2, 3)
    reg('huff.mobi', make_mobi, 2, 0, huff=True)
    reg('many.mobi', make_mobi, 2, 3, pad_records=65000)
    reg('plain.prc', make_plain_palmdoc)
    reg('book.azw3', make_azw3)
    reg('joint.azw3', make_mobi, 2, 3, joint=True)
    reg('drm.azw', make_mobi, 2, 3, drm=True)
    reg('trunc.mobi', make_mobi, 2, 3, truncate=3000)
    reg('book.fb2', make_fb2, 'windows-1251')
    reg('book.fb2.zip', make_fb2, 'windows-1251', zipped=True)
    reg('utf8.fb2', make_fb2, 'utf-8')
    reg('book.cbz', make_cbz, 200)
    reg('manga.cbz', make_cbz, 20, True)
    reg('book.cbt', make_cbt, 12)
    reg('book.htmlz', make_htmlz)
    reg('named.htmlz', make_htmlz, 'my book.html')
    reg('book7.cb7', make_cb7, 20)
    reg('manga7.cb7', make_cb7, 12, True, 'copy')
    reg('lzma1.cb7', make_cb7, 6, False, 'lzma')
    reg('stored4.cbr', make_cbr, 8)
    reg('stored5.cbr', make_cbr, 8, True)
    reg('packed.cbr', make_cbr, 8, False, True)
    reg('encrypted.cbr', make_cbr, 8, False, False, True)
    def raw(name, data): (d / name).write_bytes(data); out[name] = str(d / name)
    raw('garbage.epub', os.urandom(5000)); raw('empty.epub', b'')
    b = pathlib.Path(out['book3.epub']).read_bytes(); raw('trunc.epub', b[:len(b) // 2])
    with zipfile.ZipFile(d / 'nopics.cbz', 'w') as z: z.writestr('readme.txt', 'no pictures')
    out['nopics.cbz'] = str(d / 'nopics.cbz')
    raw('zipnamedcbr.cbr', pathlib.Path(out['manga.cbz']).read_bytes())
    raw('book.djvu', b'AT&TFORM\0\0\0\x10DJVMDIRM' + b'\0' * 100)
    raw('stub.cb7', b'7z\xbc\xaf\x27\x1c' + b'\0' * 100)
    return out

if __name__ == '__main__':
    import sys; print(make_all(sys.argv[1]))
