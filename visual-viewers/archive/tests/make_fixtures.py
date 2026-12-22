#!/usr/bin/env python3.12
"""Writes the 7z fixtures of archive.test.mjs into the directory given as argv[1] (py7zr; 7z itself is not needed).
Also writes the expected plain files next to them (src-*)."""
import os, random, struct, sys, py7zr
d = sys.argv[1]; random.seed(7)
txt = ('Hello from HMP 7z test. \ud55c\uae00\ub3c4 \uc788\uc74c. ' * 50).encode()
rnd = bytes(random.randrange(256) for _ in range(70000))
words = ' '.join(random.choice(['alpha', 'beta', 'gamma', 'delta', 'call', 'mov']) for _ in range(40000)).encode()
exe = b''.join(b'\xe8' + struct.pack('<i', random.randrange(-5000, 5000)) + bytes([0x90]) * random.randrange(0, 6) for _ in range(3000))
for n, b in (('a.txt', txt), ('rnd.bin', rnd), ('w.txt', words), ('e.bin', exe)): open(os.path.join(d, 'src-' + n), 'wb').write(b)
AES = {'id': py7zr.FILTER_CRYPTO_AES256_SHA256}
def mk(name, filters, pw=None, hdr=False, files=('a.txt', 'rnd.bin', 'w.txt')):
    with py7zr.SevenZipFile(os.path.join(d, name), 'w', filters=filters, password=pw, header_encryption=hdr) as z:
        for f in files: z.write(os.path.join(d, 'src-' + f), f)
        z.writestr(b'in a folder', 'sub/in.txt')
mk('lzma2.7z', [{'id': py7zr.FILTER_LZMA2, 'preset': 5}])
mk('lzma2-pw.7z', [{'id': py7zr.FILTER_LZMA2, 'preset': 5}, AES], 'p\u00e4ssword 1')
mk('lzma2-hpw.7z', [{'id': py7zr.FILTER_LZMA2, 'preset': 5}, AES], 'p\u00e4ssword 1', True)
mk('lzma-pw.7z', [{'id': py7zr.FILTER_LZMA, 'preset': 3}, AES], 'pw')
mk('copy-pw.7z', [{'id': py7zr.FILTER_COPY}, AES], 'pw')
mk('bcj-pw.7z', [{'id': py7zr.FILTER_X86}, {'id': py7zr.FILTER_LZMA2, 'preset': 5}, AES], 'pw', files=('e.bin', 'a.txt'))
mk('deflate-pw.7z', [{'id': py7zr.FILTER_DEFLATE}, AES], 'pw')
mk('delta.7z', [{'id': py7zr.FILTER_DELTA, 'dist': 2}, {'id': py7zr.FILTER_LZMA2, 'preset': 5}])
mk('bzip2.7z', [{'id': py7zr.FILTER_BZIP2}])
