#!/usr/bin/env python3.12
# SPDX-License-Identifier: MIT
"""Synthetic scan generator for the OCR tests: renders Korean + English paragraphs (any CJK font found via fc-list)
to page images (clean / small text / table / rotated / noisy JPEG) and wraps them in a pure-python PDF."""
import io, random, subprocess, zlib
from PIL import Image, ImageDraw, ImageFont, ImageFilter

KO = ['한국어 문서의 글자 인식을 시험하는 문장입니다. 이 문단은 스캔한 종이 문서처럼 보이도록 만들었습니다.',
      '오늘은 날씨가 맑고 바람이 시원합니다. 우리는 공원에서 점심을 먹고 천천히 산책을 했습니다.',
      '계약서 제3조에 따라 매월 25일까지 대금을 지급하며 지연될 경우 연 5퍼센트의 이자가 붙습니다.',
      '문의 사항은 고객센터로 연락해 주시기 바랍니다. 감사합니다.']
EN = ['The quick brown fox jumps over the lazy dog while the committee reviews the annual report.',
      'Please send the signed agreement to the finance department before the end of next month.',
      'Scanned documents cannot be searched until their text has been recognised by the computer.']
def font_path():
    out = subprocess.run(['fc-list', ':lang=ko', 'file'], capture_output=True, text=True).stdout.split('\n')
    for pref in ('NotoSansCJK-Regular', 'Nanum', 'NotoSansCJK', 'Noto'):
        for l in out:
            if pref in l and 'Serif' not in l and 'Bold' not in l: return l.split(':')[0].strip()
    raise RuntimeError('no Korean font')
def wrap(draw, text, font, width):
    lines, cur = [], ''
    for w in text.split(' '):
        t = (cur + ' ' + w).strip()
        if draw.textlength(t, font=font) <= width: cur = t
        else: lines.append(cur); cur = w
    if cur: lines.append(cur)
    return lines
def page(kind='clean', dpi=200, seed=1):
    """returns (PIL image 'L'/'RGB', expected text lines in reading order)"""
    rnd = random.Random(seed); W, H = int(8.27 * dpi), int(11.69 * dpi)
    im = Image.new('RGB', (W, H), 'white'); d = ImageDraw.Draw(im); fp = font_path()
    pt = 8 if kind == 'small' else 11
    f = ImageFont.truetype(fp, int(pt * dpi / 72)); ft = ImageFont.truetype(fp, int(18 * dpi / 72))
    m = int(0.9 * dpi); y = m; exp = []
    title = '분기 보고서 Quarterly Report'; d.text((m, y), title, font=ft, fill='black'); exp.append(title); y += int(0.5 * dpi)
    paras = []
    for i in range(8 if kind != 'small' else 12):
        src = KO if i % 2 == 0 else EN; paras.append(' '.join(src[(i // 2 + k) % len(src)] for k in range(3)))
    lh = int(pt * 1.6 * dpi / 72)
    for p in paras:
        if kind == 'table' and p is paras[3]: break
        for ln in wrap(d, p, f, W - 2 * m):
            d.text((m, y), ln, font=f, fill='black'); exp.append(ln); y += lh
        y += lh // 2
    if kind == 'table':
        cols = [m, m + int(2.2 * dpi), m + int(4.4 * dpi)]; rows = [('품목', 'Item', '수량 Qty'), ('사과', 'Apple', '12'), ('배', 'Pear', '7'), ('포도', 'Grape', '30')]
        y += lh
        for r in rows:
            for x, c in zip(cols, r): d.text((x, y), c, font=f, fill='black'); exp.append(c)
            d.line([(m, y + lh - 4), (W - m, y + lh - 4)], fill='gray', width=2); y += lh * 2
    if kind == 'rotated': im = im.rotate(2, resample=Image.BICUBIC, fillcolor='white')
    if kind == 'noisy':
        im = im.convert('L').filter(ImageFilter.GaussianBlur(0.8)); px = im.load()
        for _ in range(W * H // 60): px[rnd.randrange(W), rnd.randrange(H)] = rnd.randrange(60, 255)
        b = io.BytesIO(); im.save(b, 'JPEG', quality=45); im = Image.open(io.BytesIO(b.getvalue())).convert('RGB')
    return im, exp
def pdf_from_images(path, images, dpi=200, jpeg=True):
    """Minimal PDF writer: one full-page DCT/Flate image per page, no text at all (a 'scanned' PDF)."""
    objs = []; add = lambda b: (objs.append(b), len(objs))[1]
    add(b'<< /Type /Catalog /Pages 2 0 R >>'); add(None)
    kids = []
    for im in images:
        w, h = im.size
        if jpeg:
            b = io.BytesIO(); im.convert('L').save(b, 'JPEG', quality=85); data = b.getvalue(); flt, cs = b'/DCTDecode', b'/DeviceGray'
        else:
            data = zlib.compress(im.convert('L').tobytes()); flt, cs = b'/FlateDecode', b'/DeviceGray'
        iid = add(b'<< /Type /XObject /Subtype /Image /Width %d /Height %d /ColorSpace %s /BitsPerComponent 8 /Filter %s /Length %d >>\nstream\n' % (w, h, cs, flt, len(data)) + data + b'\nendstream')
        pw, ph = w * 72 / dpi, h * 72 / dpi; cont = b'q %f 0 0 %f 0 0 cm /Im0 Do Q' % (pw, ph)
        cid = add(b'<< /Length %d >>\nstream\n' % len(cont) + cont + b'\nendstream')
        kids.append(add(b'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 %f %f] /Resources << /XObject << /Im0 %d 0 R >> >> /Contents %d 0 R >>' % (pw, ph, iid, cid)))
    objs[1] = b'<< /Type /Pages /Count %d /Kids [%s] >>' % (len(kids), b' '.join(b'%d 0 R' % k for k in kids))
    out = bytearray(b'%PDF-1.5\n%\xe2\xe3\xcf\xd3\n'); offs = []
    for i, o in enumerate(objs, 1): offs.append(len(out)); out += b'%d 0 obj\n' % i + o + b'\nendobj\n'
    x = len(out); out += b'xref\n0 %d\n0000000000 65535 f \n' % (len(objs) + 1) + b''.join(b'%010d 00000 n \n' % o for o in offs)
    out += b'trailer\n<< /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n' % (len(objs) + 1, x)
    open(path, 'wb').write(out)
def lev(a, b):
    prev = list(range(len(b) + 1))
    for i, ca in enumerate(a, 1):
        cur = [i]
        for j, cb in enumerate(b, 1): cur.append(min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (ca != cb)))
        prev = cur
    return prev[-1]
def accuracy(expected, got):
    a = ''.join(''.join(expected).split()); b = ''.join(''.join(got).split())
    return max(0.0, 1 - lev(a, b) / max(1, len(a)))

def pdf_text(path, lines):
    """A tiny PDF with REAL text (Helvetica, no scan) - must NOT trigger the OCR prompt."""
    objs = [b'<< /Type /Catalog /Pages 2 0 R >>', b'<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
            b'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>']
    c = b'BT /F1 12 Tf 72 720 Td 16 TL ' + b' '.join(b'(' + l.encode('latin1') + b') Tj T*' for l in lines) + b' ET'
    objs += [b'<< /Length %d >>\nstream\n' % len(c) + c + b'\nendstream', b'<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>']
    out = bytearray(b'%PDF-1.4\n'); offs = []
    for i, o in enumerate(objs, 1): offs.append(len(out)); out += b'%d 0 obj\n' % i + o + b'\nendobj\n'
    x = len(out); out += b'xref\n0 %d\n0000000000 65535 f \n' % (len(objs) + 1) + b''.join(b'%010d 00000 n \n' % o for o in offs)
    out += b'trailer\n<< /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n' % (len(objs) + 1, x); open(path, 'wb').write(out)
def pdf_big_scan(path, pages):
    """Synthetic scanned PDF with many pages that all share one tiny image (stress test for the open/sample cost)."""
    import io
    b = io.BytesIO(); Image.new('L', (64, 64), 255).save(b, 'JPEG'); data = b.getvalue()
    objs = [None, None, b'<< /Type /XObject /Subtype /Image /Width 64 /Height 64 /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /DCTDecode /Length %d >>\nstream\n' % len(data) + data + b'\nendstream',
            b'<< /Length 33 >>\nstream\nq 595 0 0 842 0 0 cm /Im0 Do Q\nendstream']
    kids = []
    for _ in range(pages):
        objs.append(b'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /XObject << /Im0 3 0 R >> >> /Contents 4 0 R >>'); kids.append(len(objs))
    objs[0] = b'<< /Type /Catalog /Pages 2 0 R >>'; objs[1] = b'<< /Type /Pages /Count %d /Kids [%s] >>' % (pages, b' '.join(b'%d 0 R' % k for k in kids))
    out = bytearray(b'%PDF-1.4\n'); offs = []
    for i, o in enumerate(objs, 1): offs.append(len(out)); out += b'%d 0 obj\n' % i + o + b'\nendobj\n'
    x = len(out); out += b'xref\n0 %d\n0000000000 65535 f \n' % (len(objs) + 1) + b''.join(b'%010d 00000 n \n' % o for o in offs)
    out += b'trailer\n<< /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n' % (len(objs) + 1, x); open(path, 'wb').write(out)
