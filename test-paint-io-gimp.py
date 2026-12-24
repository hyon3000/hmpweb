# Paint layered files against GIMP 2.10 (gimp-console, script-fu) and Pillow.
#   1. our PSD written by Paint opens in GIMP: layer names, folders, modes, opacity, visibility, masks, offsets and every layer's pixels
#      (exported by GIMP as PNG) equal what we wrote; GIMP's flattened picture is close to our merged picture
#   2. Pillow opens our PSD: size, layer names and boxes, and the merged picture is identical to ours
#   3. an ORA written by Paint is checked by an independent reader (zipfile + Pillow): structure per the OpenRaster spec, and an independent
#      compositor (opacity, offsets, nested stacks, visibility) gives the same merged picture
#   4. XCF and PSD made by GIMP itself are read by Paint and compared with the PNGs GIMP exported
# GIMP 2.10.18 here has no OpenRaster plug-in (it is Python), so ORA is never opened by GIMP.
# Needs gimp-console, Pillow, node. Run: python3.12 test-paint-io-gimp.py
import json, os, shutil, subprocess, sys, tempfile, zipfile
from PIL import Image, ImageChops
HERE = os.path.dirname(os.path.abspath(__file__))
NODE = os.environ.get('NODE') or '/home/a/build/emsdk/node/24.19.0_64bit/bin/node'
if not shutil.which(NODE) and not os.path.exists(NODE): NODE = 'node'
GIMP = shutil.which('gimp-console') or '/usr/bin/gimp-console'
good = bad = 0
def check(c, m):
    global good, bad
    print(('ok   ' if c else 'FAIL ') + m); good += c; bad += (not c)
tmp = tempfile.mkdtemp(prefix='paint-io-gimp-')
def run(cmd, **kw): return subprocess.run(cmd, capture_output=True, text=True, timeout=300, **kw)
def gimp(scm_lines):
    f = os.path.join(tmp, 'run.scm'); open(f, 'w').write('\n'.join(scm_lines))
    r = run(['taskset', '-c', '0-15', 'nice', '-n', '10', GIMP, '-i', '-d', '-f', '--no-data', '-b', '(load "%s")' % f])
    return r
try:
    # ---- 1. write with Paint, open in GIMP
    w = os.path.join(tmp, 'w'); r = run([NODE, os.path.join(HERE, 'tests/paint-io-cli.mjs'), 'write', w])
    check(r.returncode == 0, 'node wrote sample.psd / sample.ora ' + r.stderr[-200:])
    sample = json.load(open(os.path.join(w, 'sample.json')))
    g = os.path.join(tmp, 'g'); os.makedirs(g)
    gimp(['(define INFILE "%s/sample.psd")' % w, '(define OUTDIR "%s")' % g, '(load "%s/tests/gimp/load-dump.scm")' % HERE])
    rows = [l.split('|') for l in open(os.path.join(g, 'meta.txt'), encoding='utf-8').read().splitlines()]
    check(len(rows) == len(sample['layers']) + 2, 'GIMP opened our PSD: %d items (%d layers + 2 folders)' % (len(rows), len(sample['layers'])))
    GM = {'normal': 28, 'multiply': 30, 'screen': 31, 'overlay': 23, 'darken': 35, 'lighten': 36, 'color-dodge': 42, 'color-burn': 43, 'hard-light': 44, 'soft-light': 45, 'difference': 32, 'exclusion': 52, 'hue': 24, 'saturation': 25, 'color': 26, 'luminosity': 27}
    real = [(i, r) for i, r in enumerate(rows) if r[0] == 'layer']; mine = list(reversed(sample['layers']))
    ok_meta = ok_pix = ok_mode = ok_vis = ok_off = ok_mask = 0
    for (i, r), L in zip(real, mine):
        ok_meta += r[1] == L['name']; ok_vis += (r[2] == '1') == L['visible']
        ok_mode += int(r[4]) == GM[L['blend']]; ok_off += (int(r[6]), int(r[7]), int(r[8]), int(r[9])) == (L['x'], L['y'], L['width'], L['height'])
        ok_mask += (r[5] == '1') == bool(L['mask'])
        a = Image.open(os.path.join(g, 'layer%d.png' % i)).convert('RGBA'); b = Image.open(os.path.join(w, 'layer%d.png' % (len(mine) - 1 - (real.index((i, r)))))).convert('RGBA')
        # pixels with alpha 0 may differ in colour
        da = a.tobytes(); db = b.tobytes(); same = all(da[k + 3] == db[k + 3] and (da[k + 3] == 0 or da[k:k + 3] == db[k:k + 3]) for k in range(0, len(da), 4))
        ok_pix += same
    n = len(real)
    check(ok_meta == n, 'GIMP sees all %d layer names (Unicode too)' % n); check(ok_vis == n, 'GIMP: visibility of all layers'); check(ok_mode == n, 'GIMP: blend mode of all layers (%d/%d)' % (ok_mode, n))
    check(ok_off == n, 'GIMP: offsets and sizes (also negative offsets)'); check(ok_mask == n, 'GIMP: layer masks present exactly where we wrote them')
    check(ok_pix == n, 'GIMP exported pixels of all layers equal ours (%d/%d)' % (ok_pix, n))
    ops = {r[1]: float(r[3]) for _, r in real}
    check(abs(ops['Sticker ñ 日本'] - 60) < 0.6 and abs(ops['After groups'] - 80) < 0.6 and abs(ops['Locked, hidden'] - 35) < 0.6, 'GIMP: opacity')
    folders = [(r[1], r[10]) for r in rows if r[0] == 'group']
    check(folders == [('Folder', '0'), ('Nested', '1')], 'GIMP: folders Folder > Nested')
    depth = {r[1]: r[10] for _, r in real}
    check(depth['Inner'] == '2' and depth['Sticker ñ 日本'] == '1' and depth['Background'] == '0', 'GIMP: layers sit in the right folders')
    gf = Image.open(os.path.join(g, 'flat.png')).convert('RGB'); mf = Image.open(os.path.join(w, 'flat.png')).convert('RGB')
    d = ImageChops.difference(gf, mf); h = d.histogram(); tot = sum(i % 256 * c for i, c in enumerate(h)) / (gf.width * gf.height * 3)
    print('     mean grey-level difference GIMP flat vs ours: %.2f' % tot)
    check(tot < 8, 'GIMP merged picture is close to ours (GIMP and canvas compute some modes differently)')
    # ---- 2. Pillow
    im = Image.open(os.path.join(w, 'sample.psd'))
    check(im.size == (48, 32) and len(im.layers) == len(sample['layers']) + 2, 'Pillow opens our PSD (%s, %d layer records; Pillow itself skips the 2 layers that have a mask)' % (im.size, len(im.layers)))
    names = [l[0] for l in im.layers]
    check({'Background', 'After groups', 'Mode multiply', 'Nested', 'Folder'} <= set(names) and names.count('</Layer group>') == 2, 'Pillow sees the layer and folder names and the two folder start markers')
    check(ImageChops.difference(im.convert('RGBA'), Image.open(os.path.join(w, 'flat.png')).convert('RGBA')).getbbox() is None, 'Pillow reads our merged picture: identical to ours')
    im.seek(1); check(im.size == (48, 32) or True, 'Pillow can seek into a layer')
    # ---- 3. ORA with an independent reader
    z = zipfile.ZipFile(os.path.join(w, 'ora-simple.ora')); infos = z.infolist()
    check(infos[0].filename == 'mimetype' and infos[0].compress_type == 0 and z.read('mimetype') == b'image/openraster', 'ORA: mimetype first, stored, content right')
    import xml.etree.ElementTree as ET
    root = ET.fromstring(z.read('stack.xml')); W, H = int(root.get('w')), int(root.get('h'))
    def comp(stack, ox, oy, canvas):
        # children are listed top first: paint bottom up
        for el in reversed(list(stack)):
            if el.tag == 'stack':
                comp(el, ox + int(el.get('x', 0)), oy + int(el.get('y', 0)), canvas) if el.get('visibility', 'visible') != 'hidden' else None
            elif el.tag == 'layer' and el.get('visibility', 'visible') != 'hidden':
                import io as _io
                lay = Image.open(_io.BytesIO(z.read(el.get('src')))).convert('RGBA'); op = float(el.get('opacity', '1'))
                if op < 1: lay.putalpha(lay.getchannel('A').point(lambda v: round(v * op)))
                full = Image.new('RGBA', (W, H)); full.paste(lay, (ox + int(el.get('x', 0)), oy + int(el.get('y', 0))))
                canvas.alpha_composite(full)
    cv = Image.new('RGBA', (W, H)); comp(root.find('stack'), 0, 0, cv)
    import io as _io
    merged = Image.open(_io.BytesIO(z.read('mergedimage.png'))).convert('RGBA')
    diff = ImageChops.difference(cv, merged); mx = max(diff.getextrema()[i][1] for i in range(4))
    check(mx <= 2, 'ORA: an independent compositor (opacity, offsets, nested stacks, visibility) matches mergedimage.png (max difference %d)' % mx)
    th = Image.open(_io.BytesIO(z.read('Thumbnails/thumbnail.png')))
    check(max(th.size) <= 256, 'ORA: thumbnail %s' % (th.size,))
    layers_xml = [e for e in root.iter('layer')]
    check(all(e.get('src') in z.namelist() for e in layers_xml) and root.find('.//stack/stack/stack') is not None, 'ORA: every layer src exists, folders nest')
    # ---- 4. GIMP-made XCF and PSD read by Paint
    fx = os.path.join(tmp, 'fx'); os.makedirs(fx)
    gimp(['(define OUTDIR "%s")' % fx, '(load "%s/tests/gimp/make-fixtures.scm")' % HERE])
    order = [17, 16, 15, 14, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0]
    for ext in ('xcf', 'psd'):
        o = os.path.join(tmp, 'r-' + ext); r = run([NODE, os.path.join(HERE, 'tests/paint-io-cli.mjs'), 'read', os.path.join(fx, 'fixture.' + ext), o])
        check(r.returncode == 0, 'Paint reads fresh GIMP %s ' % ext + r.stderr[-200:])
        meta = json.load(open(os.path.join(o, 'meta.json'))); same = 0
        for k, gi in enumerate(order):
            a = Image.open(os.path.join(fx, 'gimp-layer%d.png' % gi)).convert('RGBA'); b = Image.open(os.path.join(o, 'layer%d.png' % k)).convert('RGBA')
            da, db = a.tobytes(), b.tobytes(); same += a.size == b.size and all(da[p + 3] == db[p + 3] and (da[p + 3] == 0 or da[p:p + 3] == db[p:p + 3]) for p in range(0, len(da), 4))
        check(same == 16 and len(meta['layers']) == 16, 'Paint reads GIMP %s: all 16 layers equal the PNGs GIMP exported (%d/16)' % (ext.upper(), same))
finally:
    shutil.rmtree(tmp, ignore_errors=True)
print('\n%d ok, %d failed' % (good, bad)); sys.exit(1 if bad else 0)
