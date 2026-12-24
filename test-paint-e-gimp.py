# Paint's GIMP XCF save (checklist 213) against GIMP 2.10 itself (gimp-console and script-fu). Skipped (exit 0) without gimp-console.
#   1. node writes XCF files with io/xcf.mjs writeXcf: tests/paint-io-sample.mjs makeSample() and the cases of
#      visual-viewers/paint/ext/files/test/xcf.mjs (folders nested, side by side and back to the top level; masks larger,
#      smaller, beside the layer, disabled, with a background; 1x1, clear, empty, 130x70 and 200x130 layers; negative offsets;
#      Unicode names; locks; clipping groups; the active layer; a v011 file with 64-bit offsets)
#   2. GIMP opens every file without a warning. Script-fu written here at run time dumps every item (kind, name, visibility,
#      opacity, mode, mask, offsets, size, depth, locks, apply mask, composite mode and spaces), each layer's pixels and mask
#      as PNG, the flattened picture, the resolution and the active layer; all are compared with what was written
#   3. GIMP saves XCF files of its own from some of them, and Paint's reader reads those back equal to ours
# Needs gimp-console (GIMP 2.10), Pillow and node. Run: python3.12 test-paint-e-gimp.py
import json, os, re, shutil, signal, subprocess, sys, tempfile
HERE = os.path.dirname(os.path.abspath(__file__))
GIMP = shutil.which('gimp-console') or ('/usr/bin/gimp-console' if os.path.exists('/usr/bin/gimp-console') else None)
if not GIMP:
    print('SKIP: gimp-console (GIMP 2.10) is not installed here, so the GIMP check of XCF files cannot run.'); sys.exit(0)
try:
    from PIL import Image
except ImportError:
    print('SKIP: Pillow is not installed here, so GIMP\'s PNG output cannot be compared.'); sys.exit(0)
NODE = os.environ.get('NODE') or '/home/a/build/emsdk/node/24.19.0_64bit/bin/node'
if not os.path.exists(NODE): NODE = shutil.which('node') or 'node'
SAVE_BACK = ('sample', 'masks', 'clip', 'sizes')   # GIMP saves these again as XCF files of its own
good = bad = 0
def check(c, m):
    global good, bad
    print(('ok   ' if c else 'FAIL ') + m); good += bool(c); bad += (not c)
    return c
def gimp_names(names):   # GIMP keeps item names unique in a picture: a later item of a taken name becomes "name #1", "name #2"...
    seen, out = set(), []
    for n in names:
        m = re.match(r'^(.*) #(\d+)$', n); stem, k = (m.group(1), int(m.group(2))) if m else (n, 0)
        while n in seen: k += 1; n = '%s #%d' % (stem, k)
        seen.add(n); out.append(n)
    return out
tmp = tempfile.mkdtemp(prefix='paint-xcf-gimp-')
def cleanup(*_):
    shutil.rmtree(tmp, ignore_errors=True); sys.exit(1)
signal.signal(signal.SIGTERM, cleanup)
def run(cmd, timeout=600): return subprocess.run(['taskset', '-c', '0-15', 'nice', '-n', '10'] + cmd, capture_output=True, text=True, timeout=timeout)

NODE_SCRIPT = r'''
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
const [R, OUT, mode] = process.argv.slice(2), u = (p) => pathToFileURL(R + p).href + '?v=0';
const { writeXcf, readXcf } = await import(u('/visual-viewers/paint/io/xcf.mjs'));
const T = await import(u('/visual-viewers/paint/ext/files/test/xcf.mjs'));
if (mode === 'write') {
  const list = [];
  for (const c of T.xcfCases()) {
    const d = OUT + '/' + c.name; fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(d + '/in.xcf', new Uint8Array(await (await writeXcf(c.doc, c.opts)).arrayBuffer()));
    const e = T.gimpExpect(c.doc);
    e.items.forEach((it, k) => {
      if (it.layer >= 0) { const L = c.doc.layers[it.layer]; fs.writeFileSync(`${d}/want-layer${k}.raw`, L.width > 0 && L.height > 0 ? L.data : new Uint8ClampedArray(4)); }
      if (it.mask) { fs.writeFileSync(`${d}/want-mask${k}.raw`, it.mask.data); it.mask = { enabled: it.mask.enabled }; }
    });
    fs.writeFileSync(d + '/want-flat.raw', T.paintFlat(c.doc));
    fs.writeFileSync(d + '/want.json', JSON.stringify({ width: c.doc.width, height: c.doc.height, version: c.opts?.wide ? 11 : 10, ...e }));
    list.push(c.name);
  }
  fs.writeFileSync(OUT + '/cases.json', JSON.stringify(list));
} else {
  // GIMP's own XCF files read by Paint, against Paint reading ours
  const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
  const px = (a, b) => a.length === b.length && a.every((x, i) => (i % 4 === 3 ? x === b[i] : b[i - (i % 4) + 3] === 0 || x === b[i]));
  const res = {};
  for (const name of JSON.parse(fs.readFileSync(OUT + '/cases.json'))) {
    const g = OUT + '/' + name + '/gimp-saved.xcf'; if (!fs.existsSync(g)) continue;
    const a = await readXcf(new Blob([fs.readFileSync(OUT + '/' + name + '/in.xcf')])), b = await readXcf(new Blob([fs.readFileSync(g)])), out = [];
    const v = fs.readFileSync(g).subarray(0, 14).toString('latin1');
    if (a.layers.length !== b.layers.length) out.push(`layers ${a.layers.length} != ${b.layers.length}`);
    else a.layers.forEach((x, i) => {
      const y = b.layers[i], tag = x.name;
      for (const k of ['name', 'x', 'y', 'width', 'height', 'visible', 'blend']) if (x[k] !== y[k]) out.push(`${tag} ${k} ${x[k]} != ${y[k]}`);
      if (Math.abs(x.opacity - y.opacity) > 1e-6) out.push(`${tag} opacity ${x.opacity} != ${y.opacity}`);
      if (JSON.stringify(x.group || []) !== JSON.stringify(y.group || [])) out.push(`${tag} group`);
      if (!!x.locked !== !!y.locked) out.push(`${tag} lock`);
      if (!px(x.data, y.data)) out.push(`${tag} pixels`);
      if (!!x.mask !== !!y.mask || (x.mask && (x.mask.enabled !== y.mask.enabled || x.mask.x !== y.mask.x || x.mask.y !== y.mask.y || !same(x.mask.data, y.mask.data)))) out.push(`${tag} mask`);
    });
    if (a.resolution !== b.resolution) out.push(`resolution ${a.resolution} != ${b.resolution}`);
    if (JSON.stringify(a.notes) !== JSON.stringify(b.notes)) out.push(`notes ${JSON.stringify(a.notes)} != ${JSON.stringify(b.notes)}`);
    res[name] = { version: v.slice(9, 13), layers: b.layers.length, diff: out };
  }
  console.log(JSON.stringify(res));
}
'''

SCM_HEAD = r'''
(gimp-message-set-handler 1)
(define (num x) (number->string x))
(define (item-line l depth)
  (let* ((g (car (gimp-item-is-group l))) (off (gimp-drawable-offsets l)) (m (car (gimp-layer-get-mask l))))
    (string-append (if (= g 1) "group" "layer") "|" (car (gimp-item-get-name l)) "|" (num (car (gimp-item-get-visible l))) "|"
      (num (car (gimp-layer-get-opacity l))) "|" (num (car (gimp-layer-get-mode l))) "|" (num (if (= m -1) 0 1)) "|"
      (num (car off)) "|" (num (cadr off)) "|" (num (car (gimp-drawable-width l))) "|" (num (car (gimp-drawable-height l))) "|" (num depth) "|"
      (num (car (gimp-item-get-lock-content l))) "|" (num (car (gimp-item-get-lock-position l))) "|" (num (car (gimp-layer-get-lock-alpha l))) "|"
      (num (if (= m -1) 0 (car (gimp-layer-get-apply-mask l)))) "|" (num (car (gimp-layer-get-composite-mode l))) "|"
      (num (car (gimp-layer-get-composite-space l))) "|" (num (car (gimp-layer-get-blend-space l))) "\n")))
(define (walk ls depth)
  (let loop ((ids ls) (acc '()))
    (if (null? ids) acc
      (let ((l (car ids)))
        (loop (cdr ids) (append acc (list (cons l depth)) (if (= (car (gimp-item-is-group l)) 1) (walk (vector->list (cadr (gimp-item-get-children l))) (+ depth 1)) '())))))))
(define (png-of img l file)
  (let* ((w (car (gimp-drawable-width l))) (h (car (gimp-drawable-height l))) (ni (car (gimp-image-new w h RGB))) (nl (car (gimp-layer-new-from-drawable l ni))))
    (gimp-image-insert-layer ni nl 0 0) (gimp-item-set-lock-position nl FALSE) (gimp-item-set-lock-content nl FALSE) (gimp-layer-set-offsets nl 0 0)
    (if (not (= (car (gimp-layer-get-mask nl)) -1)) (gimp-layer-remove-mask nl MASK-DISCARD))
    (gimp-layer-set-opacity nl 100) (gimp-item-set-visible nl TRUE) (gimp-layer-set-mode nl LAYER-MODE-NORMAL)
    (file-png-save-defaults RUN-NONINTERACTIVE ni nl file file)
    (gimp-image-delete ni)))
(define (mask-line l i)   ; the mask's values one by one, as GIMP's procedures show them (sRGB-encoded: GIMP keeps masks linear)
  (let* ((m (car (gimp-layer-get-mask l))) (w (car (gimp-drawable-width m))) (h (car (gimp-drawable-height m))) (out '()))
    (do ((y 0 (+ y 1))) ((= y h))
      (do ((x 0 (+ x 1))) ((= x w))
        (set! out (cons (num (vector-ref (cadr (gimp-drawable-get-pixel m x y)) 0)) out))))
    (let loop ((v (reverse out)) (acc (string-append "mask|" (num i) "|")))
      (if (null? v) (string-append acc "\n") (loop (cdr v) (string-append acc (car v) (if (null? (cdr v)) "" ",")))))))
(define (dump-case infile outdir saveback)
  (gimp-message (string-append "MARK load " infile))
  (let* ((img (car (gimp-xcf-load 0 infile infile))) (OUT (string-append outdir "/")) (port (open-output-file (string-append OUT "meta.txt")))
         (items (walk (vector->list (cadr (gimp-image-get-layers img))) 0)))
    (gimp-message (string-append "MARK loaded " infile))
    (if saveback (gimp-xcf-save 0 img (car (gimp-image-get-active-drawable img)) (string-append OUT "gimp-saved.xcf") (string-append OUT "gimp-saved.xcf")))
    (let loop ((its items) (i 0))
      (if (not (null? its))
        (let ((l (car (car its))))
          (display (item-line l (cdr (car its))) port)
          (if (= (car (gimp-item-is-group l)) 0) (png-of img l (string-append OUT "layer" (num i) ".png")))
          (if (not (= (car (gimp-layer-get-mask l)) -1)) (display (mask-line l i) port))
          (loop (cdr its) (+ i 1)))))
    (let* ((r (gimp-image-get-resolution img)) (a (car (gimp-image-get-active-layer img))))
      (display (string-append "image|" (num (car r)) "|" (num (cadr r)) "|" (if (= a -1) "" (car (gimp-item-get-name a))) "\n") port))
    (let* ((d (car (gimp-image-duplicate img))) (fl (car (gimp-image-merge-visible-layers d CLIP-TO-IMAGE))) (off (gimp-drawable-offsets fl)))
      (display (string-append "flat|" (num (car off)) "|" (num (cadr off)) "|" (num (car (gimp-drawable-width fl))) "|" (num (car (gimp-drawable-height fl))) "\n") port)
      (file-png-save-defaults RUN-NONINTERACTIVE d fl (string-append OUT "flat.png") (string-append OUT "flat.png"))
      (gimp-image-delete d))
    (close-output-port port)
    (gimp-image-delete img)
    (gimp-message (string-append "MARK done " infile))))
'''
BLEND_SPACE_2 = {30, 31, 23, 42, 43, 44, 45, 32, 52}   # modes written with blend space RGB perceptual (the others: none of their own, or LCH)

def raw(path): return open(path, 'rb').read()
def srgb8(v):
    c = v / 255; return round(255 * (12.92 * c if c <= 0.0031308 else 1.055 * c ** (1 / 2.4) - 0.055))
def rgba(png): return Image.open(png).convert('RGBA')
def same_pixels(a, b):   # alpha exact, colour exact where alpha > 0
    if len(a) != len(b): return False
    for k in range(0, len(a), 4):
        if a[k + 3] != b[k + 3] or (a[k + 3] and a[k:k + 3] != b[k:k + 3]): return False
    return True

try:
    # ---- 1. node writes the files and what GIMP must see
    ns = os.path.join(tmp, 'xcf-cases.mjs'); open(ns, 'w').write(NODE_SCRIPT)
    r = run([NODE, ns, HERE, tmp, 'write'])
    cases = json.load(open(os.path.join(tmp, 'cases.json'))) if check(r.returncode == 0, 'node wrote the XCF files ' + r.stderr[-400:]) else []
    # ---- 2. GIMP opens and dumps them all in one run
    scm = [SCM_HEAD] + ['(dump-case "%s/%s/in.xcf" "%s/%s" %s)' % (tmp, c, tmp, c, '#t' if c in SAVE_BACK else '#f') for c in cases] + ['(gimp-quit 0)']
    f = os.path.join(tmp, 'run.scm'); open(f, 'w').write('\n'.join(scm))
    r = run([GIMP, '-i', '-d', '-f', '--no-data', '-b', '(load "%s")' % f, '-b', '(gimp-quit 0)'], timeout=900)   # the second -b quits even after a script error
    err = r.stderr.splitlines()
    loaded = [l for l in err if 'MARK loaded ' in l]
    check(cases and len(loaded) == len(cases), 'GIMP %s opened all %d files (%s)' % (subprocess.run([GIMP, '--version'], capture_output=True, text=True).stdout.strip(), len(cases), ', '.join(cases)))
    noise = [l for l in err if l.strip() and 'MARK ' not in l and not re.search(r'GeglBuffers leaked|gegl_tile_cache_destroy', l)]
    for l in noise: print('     GIMP said: ' + l)
    # every warning line between "MARK load" and "MARK loaded" belongs to that file
    current, warned = None, {}
    for l in err:
        m = re.search(r'MARK (load|loaded|done) (.*)$', l)
        if m: current = os.path.basename(os.path.dirname(m.group(2))) if m.group(1) == 'load' else None; continue
        if current and re.search(r'GIMP-(Warning|Error|Critical)|xcf|XCF|Gimp-|GLib', l): warned.setdefault(current, []).append(l)
    check(not warned, 'GIMP opened every file without a warning %s' % json.dumps(warned, ensure_ascii=False)[:600])
    for c in cases:
        d = os.path.join(tmp, c); want = json.load(open(os.path.join(d, 'want.json')))
        mt = os.path.join(d, 'meta.txt')
        rows = [l.split('|') for l in open(mt, encoding='utf-8').read().splitlines()] if os.path.exists(mt) else []
        items = [x for x in rows if x[0] in ('group', 'layer')]; image = [x for x in rows if x[0] == 'image']; flat = [x for x in rows if x[0] == 'flat']
        masks = {int(x[1]): bytes(int(v) for v in x[2].split(',')) for x in rows if x[0] == 'mask'}
        if not check(items and image and flat, '%s: GIMP\'s description of the file is complete' % c): continue
        image, flat = image[0], flat[0]
        W = want['items']
        for w, n in zip(W, gimp_names([w['name'] for w in W])): w['name'] = n
        probs = []
        if len(items) != len(W): probs.append('%d items, want %d' % (len(items), len(W)))
        for k, (g, w) in enumerate(zip(items, W)):
            tag = '%s %d (%s)' % (w['kind'], k, w['name'][:24])
            if g[0] != w['kind']: probs.append(tag + ' kind ' + g[0])
            if g[1] != w['name']: probs.append(tag + ' name ' + g[1][:30])
            if (g[2] == '1') != w['visible']: probs.append(tag + ' visible')
            if abs(float(g[3]) - w['opacity']) > 0.01: probs.append(tag + ' opacity %s != %s' % (g[3], w['opacity']))
            if int(g[4]) != w['mode']: probs.append(tag + ' mode %s != %s' % (g[4], w['mode']))
            if (g[5] == '1') != bool(w['mask']): probs.append(tag + ' mask presence')
            if [int(x) for x in g[6:10]] != [w['x'], w['y'], w['w'], w['h']]: probs.append(tag + ' box %s != %s' % (g[6:10], [w['x'], w['y'], w['w'], w['h']]))
            if int(g[10]) != w['depth']: probs.append(tag + ' depth %s != %s' % (g[10], w['depth']))
            if [g[11] == '1', g[12] == '1', g[13] == '1'] != [w['lockContent'], w['lockPosition'], w['lockAlpha']]: probs.append(tag + ' locks %s' % g[11:14])
            if w['mask'] and (g[14] == '1') != w['mask']['enabled']: probs.append(tag + ' apply mask')
            if int(g[15]) != w['composite']: probs.append(tag + ' composite mode %s != %s' % (g[15], w['composite']))
            if int(g[16]) != 2: probs.append(tag + ' composite space ' + g[16])
            if int(g[17]) != (2 if w['mode'] in BLEND_SPACE_2 else 0): probs.append(tag + ' blend space %s (mode %s)' % (g[17], w['mode']))
            if g[0] == 'layer':
                a = rgba(os.path.join(d, 'layer%d.png' % k)).tobytes(); b = raw(os.path.join(d, 'want-layer%d.raw' % k))
                if not same_pixels(a, b): probs.append(tag + ' pixels differ')
            if w['mask']:   # GIMP stores our mask bytes as linear values and its procedures hand them out sRGB-encoded
                a = masks.get(k, b''); b = bytes(srgb8(v) for v in raw(os.path.join(d, 'want-mask%d.raw' % k)))
                if len(a) != len(b) or any(abs(x - y) > 1 for x, y in zip(a, b)): probs.append(tag + ' mask values differ (%s)' % ([(x, y) for x, y in zip(a, b) if abs(x - y) > 1][:5] or 'size'))
        check(not probs, '%s: GIMP sees all %d items as written (kind, name, depth, visibility, opacity, mode, offsets, size, locks, masks, composite, pixels) %s' % (c, len(W), probs[:6]))
        res = (float(image[1]), float(image[2]))
        active = [w['name'] for w in W if w['layer'] == want['activeLayer']][0]
        check(abs(res[0] - want['resolution']) < 0.01 and abs(res[1] - want['resolution']) < 0.01 and image[3] == active, '%s: resolution %s dpi and active layer "%s" (GIMP: %s, "%s")' % (c, want['resolution'], active[:24], res, image[3][:24]))
        # flattened: GIMP's merge of the visible layers against Paint's own look
        fx, fy, fw, fh = [int(x) for x in flat[1:5]]
        canvas = Image.new('RGBA', (want['width'], want['height'])); canvas.paste(rgba(os.path.join(d, 'flat.png')), (fx, fy))
        a = canvas.tobytes(); b = raw(os.path.join(d, 'want-flat.raw'))
        diffs = [abs(a[k] - b[k]) for k in range(len(b)) if (k % 4 == 3 or (a[k - k % 4 + 3] and b[k - k % 4 + 3]))]
        mean = sum(diffs) / max(1, len(diffs)); mx = max(diffs or [0])
        lch = any(w['mode'] in (24, 25, 26, 27, 45) and w['visible'] for w in W)
        check(mean < (1.5 if lch else 0.2) and (lch or mx <= 2), '%s: GIMP\'s flattened picture matches Paint\'s (mean difference %.3f, largest %d%s)' % (c, mean, mx, '; GIMP mixes soft light and LCH hue / saturation / color / luminosity a little differently' if lch else ''))
    # ---- 3. GIMP's own XCF files read by Paint
    r = run([NODE, ns, HERE, tmp, 'compare'])
    back = json.loads(r.stdout.strip().splitlines()[-1]) if r.returncode == 0 and r.stdout.strip() else {}
    for c in SAVE_BACK:
        x = back.get(c)
        check(x is not None and not x['diff'], '%s: GIMP saved it again (%s, %s layers) and Paint reads that back like ours %s' % (c, x and x['version'], x and x['layers'], (x and x['diff'][:4]) or r.stderr[-300:]))
finally:
    shutil.rmtree(tmp, ignore_errors=True)
print('\n%d ok, %d failed' % (good, bad)); sys.exit(1 if bad else 0)
