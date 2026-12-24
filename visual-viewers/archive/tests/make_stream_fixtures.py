#!/usr/bin/env python3.12
"""Writes the 7z fixtures of stream.test.mjs into the directory given as argv[1] (py7zr; 7z itself is not needed): one solid folder of about 29 MB
with a 1 MiB dictionary (so the decoder window slides many times), once per coder chain. Also writes the plain files (src-*)."""
import os, random, struct, sys, py7zr
d = sys.argv[1]; random.seed(3)
words = [bytes(random.choices(b'abcdefghijklmnop ', k=random.randrange(3, 9))) for _ in range(3000)]
def gen(n):
    out = bytearray()
    while len(out) < n:
        r = random.random()
        if r < 0.7: out += b' '.join(random.choice(words) for _ in range(200))
        elif r < 0.85: out += os.urandom(random.randrange(100, 5000))
        else: out += b''.join(b'\xe8' + struct.pack('<i', random.randrange(-70000, 70000)) + b'\x90' * random.randrange(0, 4) for _ in range(300))
    return bytes(out[:n])
sizes = {'a.bin': 5_000_000, 'b.txt': 12_000_000, 'c.bin': 3_000_000, 'empty': 0, 'd.bin': 9_000_000}
for k, n in sizes.items(): open(os.path.join(d, 'src-' + k), 'wb').write(gen(n))
AES = {'id': py7zr.FILTER_CRYPTO_AES256_SHA256}
def mk(name, filters, pw=None):
    with py7zr.SevenZipFile(os.path.join(d, name), 'w', filters=filters, password=pw) as z:
        for k in sizes: z.write(os.path.join(d, 'src-' + k), k)
M = 1 << 20
mk('s-lzma2.7z', [{'id': py7zr.FILTER_LZMA2, 'preset': 3, 'dict_size': M}])
mk('s-lzma.7z', [{'id': py7zr.FILTER_LZMA, 'preset': 3, 'dict_size': M}])
mk('s-bcj-delta.7z', [{'id': py7zr.FILTER_DELTA, 'dist': 4}, {'id': py7zr.FILTER_X86}, {'id': py7zr.FILTER_LZMA2, 'preset': 2, 'dict_size': M}])
mk('s-aes.7z', [{'id': py7zr.FILTER_LZMA2, 'preset': 3, 'dict_size': M}, AES], 'pw1')
mk('s-deflate.7z', [{'id': py7zr.FILTER_DEFLATE}])
