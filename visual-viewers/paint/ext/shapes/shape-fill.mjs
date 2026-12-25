// Paint shapes: pattern fills. A shape keeps `pattern: { id, scale (%), ox, oy (px), fg, bg, tile? }` and is filled by repeating
// one tile. Built-in tiles come from paint-fill.mjs (11 patterns) and fx/textures.mjs (canvas weave, bricks); a "custom" one
// is a picture defined from a selection, kept in the shape as base64 so it is saved with the layer.
import { PATTERNS, makePattern } from '../../paint-fill.mjs?v=ef2b0380';
import { texture } from '../../fx/textures.mjs?v=3396e62b';

export const TEXTURE_PATTERNS = Object.freeze([['tex-canvas', 'Canvas weave'], ['tex-brick', 'Stone bricks']]);
export const BUILTIN_PATTERNS = Object.freeze([...PATTERNS, ...TEXTURE_PATTERNS]);
export const MAX_TILE = 128;

export const defaultPattern = (id = 'checker', fg = [0, 0, 0, 255], bg = [255, 255, 255, 255]) => ({ id, scale: 100, ox: 0, oy: 0, fg: fg.slice(), bg: bg.slice() });

// A tile as { width, height, data } for a pattern description (the custom one is decoded from base64).
export function patternTile(p) {
  if (p.id === 'custom' && p.tile) return decodeTile(p.tile);
  if (p.id === 'tex-canvas' || p.id === 'tex-brick') {
    const w = p.id === 'tex-canvas' ? 80 : 64, h = p.id === 'tex-canvas' ? 80 : 52, hts = texture(p.id === 'tex-canvas' ? 'canvas' : 'brick', w, h), data = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i++) { const k = hts[i]; for (let c = 0; c < 4; c++) data[i * 4 + c] = (p.bg[c] ?? 255) + ((p.fg[c] ?? 255) - (p.bg[c] ?? 255)) * k; }
    return { width: w, height: h, data };
  }
  return makePattern(p.id, p.fg, p.bg, 16);
}

export function encodeTile(img) {
  let bin = ''; const d = img.data;
  for (let i = 0; i < d.length; i += 8192) bin += String.fromCharCode.apply(null, d.subarray(i, i + 8192));
  return { w: img.width, h: img.height, b64: btoa(bin) };
}
export function decodeTile(t) {
  const bin = atob(t.b64), data = new Uint8ClampedArray(bin.length);
  for (let i = 0; i < bin.length; i++) data[i] = bin.charCodeAt(i);
  return { width: t.w, height: t.h, data };
}
// The picture shrunk (nearest, box average) so neither side is longer than MAX_TILE.
export function limitTile(img, max = MAX_TILE) {
  const k = Math.max(img.width, img.height) / max; if (k <= 1) return img;
  const w = Math.max(1, Math.round(img.width / k)), h = Math.max(1, Math.round(img.height / k)), out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const x0 = Math.floor(x * k), x1 = Math.max(x0 + 1, Math.floor((x + 1) * k)), y0 = Math.floor(y * k), y1 = Math.max(y0 + 1, Math.floor((y + 1) * k)); let r = 0, g = 0, b = 0, a = 0, n = 0;
    for (let j = y0; j < y1 && j < img.height; j++) for (let i = x0; i < x1 && i < img.width; i++) { const o = (j * img.width + i) * 4, al = img.data[o + 3]; r += img.data[o] * al; g += img.data[o + 1] * al; b += img.data[o + 2] * al; a += al; n++; }
    const o = (y * w + x) * 4; if (a) { out[o] = r / a; out[o + 1] = g / a; out[o + 2] = b / a; } out[o + 3] = n ? a / n : 0;
  }
  return { width: w, height: h, data: out };
}

const cache = new Map();
// A CanvasPattern for ctx (or null where patterns are not possible). The transform (scale, offset) is part of the pattern.
export function patternFill(ctx, p) {
  try {
    const key = JSON.stringify([p.id, p.fg, p.bg, p.tile?.b64?.length, p.tile?.b64?.slice(0, 64)]);
    let cv = cache.get(key);
    if (!cv) {
      const t = patternTile(p); cv = document.createElement('canvas'); cv.width = t.width; cv.height = t.height;
      cv.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(t.data), t.width, t.height), 0, 0);
      if (cache.size > 40) cache.clear(); cache.set(key, cv);
    }
    const pat = ctx.createPattern(cv, 'repeat'); if (!pat) return null;
    const k = Math.max(0.05, (+p.scale || 100) / 100); // a custom tile at 100 % is drawn at its own size; built-ins are 16 px tiles stretched to 32
    const base = p.id === 'custom' || p.id.startsWith('tex-') ? 1 : 2;
    pat.setTransform?.(new DOMMatrix().translate(+p.ox || 0, +p.oy || 0).scale(k * base));
    return pat;
  } catch { return null; }
}

// My patterns (made from a selection), by name: { w, h, b64 }. Filled by ext/shapes/shapes-ui.mjs from the saved settings.
export const customTiles = new Map();
// The pattern a new shape gets from the Paint options: a copy, with the tile of a custom pattern put in.
export function resolveShapePattern(p) {
  if (!p) return undefined;
  const q = JSON.parse(JSON.stringify(p));
  if (q.id === 'custom') { const t = customTiles.get(q.name); if (!t) return undefined; q.tile = { ...t }; }
  return q;
}
