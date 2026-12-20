# python3 -I pixdiff.py a.png b.png  -> JSON {bbox:[x0,y0,x1,y1]|null, n:<differing pixels>}   (also: crop mode below)
# python3 -I pixdiff.py --glyph a.png ax0 ay0 ax1 ay1 b.png bx0 by0 bx1 by1 -> {score}: best-shift mismatch / ink for two word crops
import sys, json
from PIL import Image, ImageChops
def ink(im): return im.convert('L').point(lambda v: 255 if v < 128 else 0)
if sys.argv[1] == '--glyph':
    a = ink(Image.open(sys.argv[2]).crop(tuple(map(int, sys.argv[3:7])))); b = ink(Image.open(sys.argv[7]).crop(tuple(map(int, sys.argv[8:12]))))
    w, h = a.size; best = 9
    for dx in range(-4, 5):
        for dy in range(-2, 3):
            bb = ImageChops.offset(b, dx, dy).crop((0, 0, w, h)) if b.size == (w, h) else b.resize((w, h))
            d = ImageChops.difference(a, bb); n = sum(1 for v in d.getdata() if v); k = max(1, sum(1 for v in a.getdata() if v)); best = min(best, n / k)
    print(json.dumps({'score': best}))
else:
    a = Image.open(sys.argv[1]).convert('RGB'); b = Image.open(sys.argv[2]).convert('RGB')
    if a.size != b.size: print(json.dumps({'bbox': None, 'n': -1, 'size': [a.size, b.size]})); sys.exit()
    d = ImageChops.difference(a, b).convert('L').point(lambda v: 255 if v > 24 else 0)
    print(json.dumps({'bbox': d.getbbox(), 'n': sum(1 for v in d.getdata() if v)}))
