#!/usr/bin/env python3.12
"""Picture edits in sheets, seen by LibreOffice: node test-pic-edit-sheet.mjs saves synthetic files (PICSHEET_OUT), soffice renders
them to PDF, pixel probes check crop, move, size and stacking. Skips when soffice, pdftoppm or node is missing."""
import os, shutil, subprocess, sys, tempfile, glob
import numpy as np
from PIL import Image

ROOT = os.path.dirname(os.path.abspath(__file__))
NODE = os.environ.get('NODE') or ('/home/a/build/emsdk/node/24.19.0_64bit/bin/node' if os.path.exists('/home/a/build/emsdk/node/24.19.0_64bit/bin/node') else shutil.which('node'))
if not (shutil.which('soffice') and shutil.which('pdftoppm') and NODE):
    print('skip: soffice, pdftoppm or node is not installed'); sys.exit(0)
tmp = tempfile.mkdtemp(prefix='picsheet-')
bad = good = 0
def check(c, m):
    global bad, good
    print(('ok   ' if c else 'FAIL ') + m); good += c; bad += (not c)
def col(p):
    r, g, b = [int(x) for x in p]
    return 'red' if r > 200 and g < 60 and b < 60 else 'blue' if b > 200 and r < 60 and g < 60 else 'green' if g > 120 and r < 60 and b < 60 else 'white' if min(r, g, b) > 230 else '?'
try:
    out = os.path.join(tmp, 'out'); pdf = os.path.join(tmp, 'pdf'); os.makedirs(pdf)
    r = subprocess.run([NODE, 'test-pic-edit-sheet.mjs'], cwd=ROOT, env={**os.environ, 'PICSHEET_OUT': out}, capture_output=True, text=True)
    check(r.returncode == 0, 'node test-pic-edit-sheet.mjs passes')
    for f in sorted(glob.glob(out + '/lo-*')):
        subprocess.run(['taskset', '-c', '0-15', 'nice', '-n', '10', 'soffice', '--headless', '-env:UserInstallation=file://' + tmp + '/lo-profile', '--convert-to', 'pdf', '--outdir', pdf, f], capture_output=True, timeout=180)
    def page(name):
        p = os.path.join(pdf, name + '.pdf')
        if not os.path.exists(p): return None
        subprocess.run(['pdftoppm', '-r', '72', '-png', '-f', '1', '-l', '1', p, p[:-4]], check=True)
        return np.array(Image.open(glob.glob(p[:-4] + '-*.png')[0]).convert('RGB')).astype(int)
    def runs(m):
        rows = np.where(m.any(axis=1))[0]; segs = []; s = p = rows[0]
        for y in rows[1:]:
            if y != p + 1: segs.append((s, p)); s = y
            p = y
        segs.append((s, p)); return segs
    for ext in ('xlsx', 'ods', 'fods'):
        a = page('lo-%s-crop' % ext)
        if a is None: check(False, ext + ': LibreOffice opened the saved file'); continue
        blue = (a[:, :, 2] > 200) & (a[:, :, 0] < 60) & (a[:, :, 1] < 60); red = (a[:, :, 0] > 200) & (a[:, :, 1] < 60) & (a[:, :, 2] < 60)
        segs = runs(blue); ws = [int(np.ptp(np.where(blue[s:e + 1].any(axis=0))[0]) + 1) for s, e in segs]; hs = [e - s + 1 for s, e in segs]
        check(len(segs) == 3, ext + ': three pictures are drawn')
        check(all(abs(h - 40) <= 2 for h in hs), ext + ': each is 40 pt high %s' % hs)
        check(abs(ws[0] - 40) <= 2 and abs(ws[1] - 40) <= 2 and abs(ws[2] - 40) <= 2, ext + ': cropped and plain pictures: blue half is 40 pt wide %s' % ws)
        check(len(runs(red)) == 1, ext + ': red (the cropped-away half) only shows on the uncropped picture')
        check(abs((segs[1][0] - segs[0][0]) - 6 * 12.8) <= 3 and abs((segs[2][0] - segs[1][0]) - 5 * 12.8) <= 3, ext + ': the moved picture and the new ones sit in the cells they were placed in %s' % [s for s, e in segs])
        for mode, want in (('default', ('green', 'green')), ('red-front', ('red', 'green')), ('existing-back', ('red', 'blue'))):
            a = page('lo-z-%s-%s' % (ext, mode))
            if a is None: check(False, '%s z %s: opened' % (ext, mode)); continue
            m = (a[:, :, 0] > 200) & (a[:, :, 1] < 60) & (a[:, :, 2] < 60); ys, xs = np.where(m); x0 = xs.min(); y0 = ys[xs == x0].min()
            got = (col(a[y0 + 20, x0 + 30]), col(a[y0 + 20, x0 + 55]))
            check(got == want, '%s stacking "%s": at the two overlap points %s (want %s)' % (ext, mode, got, want))
finally:
    shutil.rmtree(tmp, ignore_errors=True)
print('all %d passed' % good if not bad else 'FAILED %d of %d' % (bad, good + bad)); sys.exit(1 if bad else 0)
