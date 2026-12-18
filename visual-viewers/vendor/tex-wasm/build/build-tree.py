#!/usr/bin/env python3
# SPDX-License-Identifier: MIT OR Beerware
# Builds the static TeX Live tree for the HMP TeX engine module (see ../README.md).
# usage: build-tree.py <extracted-tlnet-2021-tree> <format-file> <out-dir>
# Layout written: <out>/pdftex/<kpse-format-number>/<name>  (+ <out>/manifest.json listing every "<n>/<name>").
import os, re, sys, json, shutil
src, fmtfile, out = sys.argv[1:4]
TEXSKIP = re.compile(r'(/hyph-utf8/|/babel/locale/|/unicode-data/|/dehyph|/hyphen-|/context/|/luatex/|/language\.(dat|def)\.orig)')
TEXEXT = re.compile(r'\.(sty|cls|clo|def|cfg|fd|ldf|tex|ltx|dfu|ini|mkii|mkiv|sto|prf|code\.tex|dat|bst|map|ist|pro|enc)$')
def prefer(paths):
    paths.sort(key=lambda p: (0 if re.search('/(latex|generic|plain)/', p) else 1, len(p)))
    return paths[0]
files = {}   # key "fmt/name" -> source path
def add(fmt, name, path, store):
    k = '%d/%s' % (fmt, name)
    store.setdefault(k, []).append(path)
cands = {}
for dp, dn, fn in os.walk(src):
    rel = os.path.relpath(dp, src) + '/'
    for f in fn:
        p = os.path.join(dp, f); r = '/' + os.path.relpath(p, src)
        if r.startswith('/tex/'):
            if TEXSKIP.search(r) or not TEXEXT.search(f) or f.endswith('.orig'): continue
            add(26, f, p, cands)
        elif r.startswith('/fonts/tfm/'):
            if '/tex-gyre/' in r: continue
            add(3, f[:-4], p, cands)
        elif r.startswith('/fonts/vf/'):
            add(33, f, p, cands); add(33, f[:-3], p, cands)
        elif r.startswith('/fonts/type1/'):
            if '/tex-gyre/' in r or not f.endswith(('.pfb', '.pfa')): continue
            add(32, f, p, cands)
        elif r.startswith('/fonts/enc/'):
            if '/tex-gyre/' in r: continue
            add(44, f, p, cands)
        elif r == '/fonts/map/pdftex/pdftex.map':
            add(11, f, p, cands)
chosen = {k: prefer(v) for k, v in cands.items()}
chosen['10/swiftlatexpdftex.fmt'] = fmtfile
shutil.rmtree(out, ignore_errors=True)
tot = 0
for k, p in sorted(chosen.items()):
    d = os.path.join(out, 'pdftex', k)
    os.makedirs(os.path.dirname(d), exist_ok=True); shutil.copyfile(p, d); tot += os.path.getsize(p)
json.dump(sorted(chosen), open(os.path.join(out, 'manifest.json'), 'w'), separators=(',', ':'))
print(len(chosen), 'files', tot, 'bytes')
