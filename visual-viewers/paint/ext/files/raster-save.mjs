// Paint: saving PNG, JPEG, WebP and GIF with a colour profile, metadata and (PNG) 16 bits, gray or a palette.
// The picture is drawn by Paint itself (paint.files.encode builtin: the same flat picture Paint's own Save makes), then:
// - colour profile: sRGB is written into the file (PNG: the 13-byte sRGB chunk; JPEG / WebP: a 2.5 KB sRGB profile), or
//   the colours are converted back to the profile the picture came with and that profile is embedded;
// - metadata (EXIF, XMP, PNG text) of the opened file goes back in, with the location (GPS) left out unless asked; the
//   orientation becomes 1 (Paint saves the picture upright) and the small preview picture is left out (it would still show
//   the picture before your changes);
// - where the picture is unchanged, the file's own samples go back (16-bit colours, colours outside sRGB in the original
//   profile; raster-deep.mjs);
// - PNG: 16 bits per colour, 8-bit gray, or a palette;
// - GIF: an indexed-colour picture keeps its exact colours (layers/gif-writer.mjs, no dithering);
// - TIFF: RGB, gray or CMYK (Image > Mode > CMYK colour's profile), 8 or 16 bits, with the profile and metadata
//   (tiff-codec.mjs).
// The options window shows only what matters for the picture, once per picture and type (again after File > Save as).
import { fromSrgb8 } from '../colour/cms.mjs?v=d1c07f41';
import { srgbProfile, graySrgbProfile, parseIcc } from '../colour/icc.mjs?v=90be4d52';
import { MODE_KEY, SOURCE_KEY, grayOf } from '../colour/modes.mjs?v=3d7f29fc';
import { compare, merge16, putBack } from './raster-deep.mjs?v=d0843907';
import { decodePng, encodePng, insertPngChunks, physFromDpi } from './png-codec.mjs?v=96f13283';
import { writeJpegMeta, writeWebpMeta } from './jpeg-meta.mjs?v=d90ff5b0';
import { editExif, dropXmpGps } from './exif.mjs?v=4623bfad';

export const KIND_NAMES = { png: 'PNG', jpg: 'JPEG', webp: 'WebP', gif: 'GIF', tif: 'TIFF', psd: 'Photoshop' };
const chosen = new WeakMap(); // doc -> { kind: options }

/* ---------- pixels ---------- */
// The flat picture Paint makes for a PNG, as RGBA 8-bit
export async function pixelsOf(blob) {
  const d = await decodePng(new Uint8Array(await blob.arrayBuffer()));
  const { width: w, height: h, colorType: ct, samples: s } = d, n = w * h, out = new Uint8ClampedArray(n * 4);
  if (d.depth !== 8 || ct === 3) throw new Error('unexpected PNG from the canvas');
  const ch = { 0: 1, 2: 3, 4: 2, 6: 4 }[ct];
  for (let i = 0, j = 0, o = 0; i < n; i++, j += ch, o += 4) {
    if (ch >= 3) { out[o] = s[j]; out[o + 1] = s[j + 1]; out[o + 2] = s[j + 2]; } else out[o] = out[o + 1] = out[o + 2] = s[j];
    out[o + 3] = ch === 4 ? s[j + 3] : ch === 2 ? s[j + 1] : 255;
  }
  return { width: w, height: h, data: out };
}
/** True when every pixel is fully opaque. */
export function allOpaque(d) { for (let o = 3; o < d.length; o += 4) if (d[o] !== 255) return false; return true; }
/** True when some pixel is partly see-through (alpha between 0 and 255). */
const someHalf = d => { for (let o = 3; o < d.length; o += 4) if (d[o] > 0 && d[o] < 255) return true; return false; };
/** True when every pixel is gray (R = G = B). */
export function allGray(d) { for (let o = 0; o < d.length; o += 4) if (d[o] !== d[o + 1] || d[o + 1] !== d[o + 2]) return false; return true; }
/** The distinct RGBA colours (fully transparent pixels count as one), or null when there are more than max. */
export function distinctColours(d, max = 256) {
  const seen = new Map(), list = [];
  for (let o = 0; o < d.length; o += 4) {
    const a = d[o + 3], key = a === 0 ? -1 : ((d[o] << 16) | (d[o + 1] << 8) | d[o + 2]) * 256 + a;
    if (seen.has(key)) continue;
    if (list.length >= max) return null;
    seen.set(key, list.length); list.push(a === 0 ? [0, 0, 0, 0] : [d[o], d[o + 1], d[o + 2], a]);
  }
  return list;
}
/**
 * A palette PNG of the picture: { colorType: 3, depth, samples (indices), palette (RGB bytes), trns (alphas) | null, mapped }.
 * With 256 colours or fewer the colours stay exact; with more they go to the nearest colour of `fallback` ([r, g, b] list;
 * mapped: true) and fully transparent pixels to a transparent entry.
 */
export function paletteImage(img, fallback = null) {
  const d = img.data, n = img.width * img.height, idx = new Uint8Array(n);
  let list = distinctColours(d, 256), mapped = false;
  if (!list) {
    if (!fallback?.length) return null;
    mapped = true; list = fallback.slice(0, 255).map(c => [c[0], c[1], c[2], 255]);
    if (!list.some(c => c[3] === 0)) list.push([0, 0, 0, 0]);
  }
  const key = (r, g, b, a) => a === 0 ? -1 : ((r << 16) | (g << 8) | b) * 256 + a, at = new Map(list.map((c, k) => [key(c[0], c[1], c[2], c[3]), k]));
  const opaque = list.map((c, k) => [c, k]).filter(([c]) => c[3] > 0), clear = list.findIndex(c => c[3] === 0);
  for (let i = 0, o = 0; i < n; i++, o += 4) {
    const r = d[o], g = d[o + 1], b = d[o + 2], a = d[o + 3], k = key(r, g, b, a);
    let v = at.get(k);
    if (v === undefined) { // only when mapped
      if (a < 128 && clear >= 0) v = clear;
      else { let best = Infinity; v = 0; for (const [c, j] of opaque) { const e = (c[0] - r) ** 2 + (c[1] - g) ** 2 + (c[2] - b) ** 2; if (e < best) { best = e; v = j; } } }
      at.set(k, v);
    }
    idx[i] = v;
  }
  const K = list.length, depth = K <= 2 ? 1 : K <= 4 ? 2 : K <= 16 ? 4 : 8;
  const palette = new Uint8Array(K * 3); list.forEach((c, k) => palette.set(c.slice(0, 3), k * 3));
  let last = -1; list.forEach((c, k) => { if (c[3] < 255) last = k; });
  return { colorType: 3, depth, samples: idx, palette, trns: last >= 0 ? Uint8Array.from(list.slice(0, last + 1).map(c => c[3])) : null, mapped };
}
/** Gray samples (1 or 2 channels with alpha) of an RGBA picture, 8 or 16 bits (rgba16: the 16-bit colours to use). */
export function grayImage(img, rgba16 = null) {
  const d = img.data, n = img.width * img.height, alpha = !allOpaque(d), ch = alpha ? 2 : 1;
  const out = rgba16 ? new Uint16Array(n * ch) : new Uint8Array(n * ch);
  for (let i = 0, o = 0; i < n; i++, o += 4) {
    if (rgba16) {
      const r = rgba16[o], g = rgba16[o + 1], b = rgba16[o + 2];
      out[i * ch] = r === g && g === b ? r : grayOf(d[o], d[o + 1], d[o + 2]) * 257;
      if (alpha) out[i * ch + 1] = rgba16[o + 3];
    } else {
      out[i * ch] = d[o] === d[o + 1] && d[o + 1] === d[o + 2] ? d[o] : grayOf(d[o], d[o + 1], d[o + 2]);
      if (alpha) out[i * ch + 1] = d[o + 3];
    }
  }
  return { colorType: alpha ? 4 : 0, depth: rgba16 ? 16 : 8, samples: out, channels: ch };
}

/* ---------- metadata ---------- */
const uprightXmp = x => x.replace(/(tiff:Orientation\s*=\s*["'])\d(["'])/gi, (m, a, b) => a + '1' + b).replace(/(<tiff:Orientation>)\s*\d\s*(<\/tiff:Orientation>)/gi, (m, a, b) => a + '1' + b);
/** The metadata to write: { exif (TIFF bytes) | null, xmp | null, text | null } for choice 'nogps' | 'all' | 'none'. */
export function metadataFor(src, choice = 'nogps') {
  if (!src || choice === 'none') return { exif: null, xmp: null, text: null };
  const exif = src.exif ? editExif(src.exif, { dropGps: choice !== 'all', orientation: 1, dropThumbnail: true }) : null;
  let xmp = typeof src.xmp === 'string' ? src.xmp : null;
  if (xmp) { xmp = uprightXmp(xmp); if (choice !== 'all') xmp = dropXmpGps(xmp); }
  return { exif: exif || null, xmp, text: src.text || null };
}

/* ---------- the options window ---------- */
// The rows that matter for this picture and type: [{ key, label, type: 'choice', choices, default }] and hints
export function optionRows(kind, { src, mode, gray = null, few = null, cmykName = '' }) {
  const rows = [], hints = [];
  if (src && (src.exif || src.xmp || src.text) && kind !== 'gif' && kind !== 'psd') {
    if (src.gps) hints.push('Camera details: the date, camera and settings. The location (GPS) is left out unless you keep it.');
    rows.push(src.gps
      ? { key: 'meta', label: 'Camera details', type: 'choice', choices: [['nogps', 'Keep (no location)'], ['all', 'Keep with location'], ['none', 'Leave out']], default: 'nogps' }
      : { key: 'meta', label: 'Camera details', type: 'choice', choices: [['nogps', 'Keep'], ['none', 'Leave out']], default: 'nogps' });
  }
  const p = src?.icc ? parseIcc(src.icc) : null;
  if (p && ['png', 'jpg', 'webp', 'tif'].includes(kind) && (p.space === 'RGB' || (p.space === 'GRAY' && ['png', 'tif'].includes(kind) && mode === 'gray'))) {
    rows.push({ key: 'profile', label: 'Colour profile', type: 'choice', choices: [['srgb', 'sRGB'], ['original', 'Original']], default: 'srgb' });
    hints.push('Colour profile: sRGB suits screens and the web; Original keeps ' + (p.desc || 'the profile the picture came with') + '.');
  }
  if (src && (src.bits > 8 || src.float) && ['png', 'tif'].includes(kind)) {
    rows.push({ key: 'bits', label: 'Colour depth', type: 'choice', choices: [['16', '16 bits per colour'], ['8', '8 bits per colour']], default: '16' });
  }
  if (kind === 'psd' && mode === 'cmyk') {
    rows.push({ key: 'colours', label: 'Colours', type: 'choice', choices: [['cmyk', 'CMYK, one flat picture'], ['rgb', 'RGB, keeps the layers']], default: 'cmyk' });
    hints.push('CMYK uses ' + (cmykName || 'the profile of Image > Mode > CMYK colour') + '. Photoshop opens it ready for printing.');
  }
  if (kind === 'tif' && mode === 'cmyk') {
    rows.push({ key: 'colours', label: 'Colours', type: 'choice', choices: [['cmyk', 'CMYK (for printing)'], ['rgb', 'RGB colour']], default: 'cmyk' });
    hints.push('CMYK uses ' + (cmykName || 'the profile of Image > Mode > CMYK colour') + '.');
  }
  if ((kind === 'png' || kind === 'tif') && mode === 'gray') {
    rows.push({ key: 'colours', label: 'Colours', type: 'choice', choices: [['gray', 'Gray (smaller file)'], ['rgb', 'RGB colour']], default: gray === false ? 'rgb' : 'gray' });
    if (gray === false) hints.push('The picture has colours now; Gray would turn them gray.');
  }
  if (kind === 'png' && mode === 'indexed') {
    rows.push({ key: 'colours', label: 'Colours', type: 'choice', choices: [['palette', 'Palette (smaller file)'], ['rgb', 'RGB colour']], default: few === false ? 'rgb' : 'palette' });
    if (few === false) hints.push('The picture has more than 256 colours now; Palette would change some of them to the nearest palette colour.');
  }
  return { rows, hints };
}
async function ask(paint, kind, rows, hints, prev) {
  const ui = paint.ui, values = {};
  for (const r of rows) values[r.key] = prev && r.choices.some(c => c[0] === prev[r.key]) ? prev[r.key] : r.default;
  const body = ui.h('div', {}, ui.paramControls(rows, values, () => {}), ...hints.map(t => ui.h('p', { class: 'pt-hint', textContent: t }))); // one line each (ui.hint is inline)
  const r = await paint.dialog(KIND_NAMES[kind] + ' options', { body, buttons: [['Save', 'ok', { primary: true }], ['Cancel', 'cancel']] }).result;
  return r === 'ok' ? values : null;
}

/* ---------- saving ---------- */
const bytesOf = async blob => new Uint8Array(await blob.arrayBuffer());
const blobOf = (bytes, type) => new Blob([bytes], { type });
function overWhite(img) {
  const d = img.data, out = new Uint8ClampedArray(d.length);
  for (let o = 0; o < d.length; o += 4) { const a = d[o + 3] / 255, w = 255 * (1 - a); out[o] = d[o] * a + w; out[o + 1] = d[o + 1] * a + w; out[o + 2] = d[o + 2] * a + w; out[o + 3] = 255; }
  return { width: img.width, height: img.height, data: out };
}
async function canvasBlob(img, type, quality) {
  const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
  c.getContext('2d').putImageData(new ImageData(img.data instanceof Uint8ClampedArray ? img.data : new Uint8ClampedArray(img.data), img.width, img.height), 0, 0);
  const b = await new Promise(r => c.toBlob(r, type, quality)); c.width = 0;
  return b;
}
function modeNote(kind, mode) {
  if (mode === 'lab') return 'Lab colour is for viewing here; the file has RGB colours (sRGB).';
  if (mode === 'cmyk' && !['tif', 'psd'].includes(kind)) return KIND_NAMES[kind] + ' files hold screen colours, so it was saved in RGB. Save as TIFF or PSD for a CMYK file.';
  return '';
}

/**
 * Saves the picture (or `canvas`, Copy the selection to a file) as kind 'png' | 'jpg' | 'webp' | 'gif'.
 * askNow: show the options window even when this picture was saved in this type before (File > Save as).
 * -> { blob, notes, ext? } or null when the options window was cancelled.
 */
export async function saveRaster(paint, { quality = 0.92, canvas = null } = {}, kind, { askNow = false } = {}) {
  const doc = paint.doc, src = canvas ? null : paint.docData(SOURCE_KEY) || null, mode = canvas ? 'rgb' : paint.docData(MODE_KEY)?.mode || 'rgb';
  if (kind === 'psd' && mode !== 'cmyk') return savePsdRgb(paint, { quality, canvas }, []); // Paint's layered PSD
  const flat = kind === 'jpg' || kind === 'webp' ? kind : 'png';
  const base = await paint.files.encode(flat, { builtin: true, quality, canvas });
  if (!base) return null;
  if (base.ext && base.ext !== flat) return base; // this browser could not make that type: Paint already made a PNG
  const notes = [...(base.notes || [])], mnote = modeNote(kind, mode);
  // what the picture is like (only when it matters for the options)
  let img = null;
  const pixels = async () => img ||= await pixelsOf(flat === 'png' ? base.blob : (await paint.files.encode('png', { builtin: true, canvas })).blob);
  let gray = null, few = null;
  if ((kind === 'png' || kind === 'tif') && mode === 'gray') gray = allGray((await pixels()).data);
  if (kind === 'png' && mode === 'indexed') few = !!distinctColours((await pixels()).data, 256);
  const { rows, hints } = optionRows(kind, { src, mode, gray, few, cmykName: paint.docData(MODE_KEY)?.cmyk?.name || '' });
  let opts = {};
  if (rows.length) {
    const mine = chosen.get(doc) || {}, prev = mine[kind];
    if (prev && !askNow) opts = prev;
    else { opts = await ask(paint, kind, rows, hints, prev); if (!opts) return null; mine[kind] = opts; chosen.set(doc, mine); }
  }
  const meta = metadataFor(src, opts.meta || 'nogps');
  const useOriginal = opts.profile === 'original' && src?.icc;
  let out;
  if (kind === 'png') out = await savePng(paint, doc, base, pixels, { src, mode, opts, meta, useOriginal, notes, canvas });
  else if (kind === 'jpg' || kind === 'webp') out = await saveLossy(doc, kind, base, pixels, { src, meta, useOriginal, quality, notes });
  else if (kind === 'tif') out = await saveTiff(paint, doc, pixels, { src, mode, opts, meta, useOriginal, notes, canvas });
  else if (kind === 'psd') out = opts.colours === 'rgb' ? await savePsdRgb(paint, { quality, canvas }, notes) : await savePsdCmyk(paint, doc, pixels, { notes, canvas });
  else out = await saveGif(paint, base, pixels, { mode, notes });
  if (mnote) out.notes.push(mnote);
  return out;
}

async function savePng(paint, doc, base, pixels, { src, mode, opts, meta, useOriginal, notes, canvas }) {
  const dpi = canvas ? 0 : doc.resolution || 0;
  const chunks = { phys: dpi && dpi !== 96 ? physFromDpi(dpi) : null, exif: meta.exif, xmp: meta.xmp, text: meta.text };
  const deep = opts.bits === '16', grayOut = opts.colours === 'gray', palOut = opts.colours === 'palette';
  if (!deep && !grayOut && !palOut && !useOriginal) { // the canvas's own PNG, with the colour and metadata chunks added
    const bytes = await insertPngChunks(await bytesOf(base.blob), { ...chunks, srgb: 0 }, { notes });
    return { blob: blobOf(bytes, 'image/png'), notes };
  }
  const img = await pixels(), { width, height } = img;
  const cmp = deep || useOriginal ? await compare(doc, img) : null;
  const rgba16 = deep ? deep16(img, cmp, notes) : null;
  let enc;
  if (palOut) {
    const pal = paletteImage(img, paint.docData(MODE_KEY)?.palette || null);
    if (pal) { enc = { ...pal }; if (pal.mapped) notes.push('Colours that are not in the palette were changed to the nearest palette colour.'); }
    else notes.push('The picture has too many colours for a palette, so it was saved in RGB colour.');
  }
  if (!enc && grayOut) enc = grayImage(img, rgba16);
  if (!enc) {
    const opaque = allOpaque(img.data), ch = opaque ? 3 : 4, n = width * height;
    const s = deep ? new Uint16Array(n * ch) : new Uint8Array(n * ch), from = deep ? rgba16 : img.data;
    for (let i = 0, o = 0; i < n; i++, o += 4) for (let c = 0; c < ch; c++) s[i * ch + c] = from[o + c];
    enc = { colorType: opaque ? 2 : 6, depth: deep ? 16 : 8, samples: s, channels: ch };
  }
  if (useOriginal && enc.colorType !== 3) {
    const space = enc.colorType === 0 || enc.colorType === 4 ? 'gray' : 'rgb', p = parseIcc(src.icc);
    if (p && p.space.toLowerCase() === space) {
      try {
        const alpha = enc.colorType === 4 || enc.colorType === 6, r = await fromSrgb8(deep ? rgba16 : img.data, width, height, { space, icc: src.icc, bits: enc.depth, alpha });
        putBack(r.samples, { space, bits: enc.depth, alpha }, cmp); // the file's own colours where nothing changed
        enc.samples = r.samples; chunks.iccp = { name: (p.desc || 'ICC profile').slice(0, 79), profile: src.icc };
      } catch (e) { if (!e?.friendly) throw e; notes.push(e.message); }
    } else notes.push('The original colour profile does not fit this kind of PNG, so it was saved in sRGB.');
  }
  if (!chunks.iccp) chunks.srgb = 0;
  const bytes = await encodePng({ width, height, colorType: enc.colorType, depth: enc.depth, samples: enc.samples, palette: enc.palette || null, trns: enc.trns || null, chunks, notes });
  return { blob: blobOf(bytes, 'image/png'), notes };
}

// 16-bit sRGB colours to save, with a note on what could be kept
function deep16(img, cmp, notes) {
  if (cmp && !cmp.sized) notes.push('The picture changed size since it was opened, so its 16-bit colours could not be kept; the file has Paint\'s 8-bit colours in 16 bits.');
  else if (!cmp?.rgba16) notes.push('This picture has only 8-bit colours here, so the 16-bit file holds them as they are.');
  else if (cmp.kept < cmp.total) notes.push('The parts you changed are saved from Paint\'s 8-bit colours.');
  return merge16(img, cmp);
}
const sameBytes = (a, b) => a === b || (!!a && !!b && a.length === b.length && a.every((v, i) => v === b[i]));

async function saveTiff(paint, doc, pixels, { src, mode, opts, meta, useOriginal, notes, canvas }) {
  const { writeTiff } = await import('./tiff-codec.mjs?v=a903b772');
  const img = await pixels(), { width, height } = img, n = width * height, alpha = !allOpaque(img.data);
  const deep = opts.bits === '16', bits = deep ? 16 : 8, out = opts.colours || (mode === 'cmyk' ? 'cmyk' : 'rgb');
  const cmp = (deep || useOriginal || out === 'cmyk') && !canvas ? await compare(doc, img) : null;
  const rgba16 = deep ? deep16(img, cmp, notes) : null, from = deep ? rgba16 : img.data;
  let photometric = out, samples, icc, channels;
  if (out === 'cmyk') {
    const cm = paint.docData(MODE_KEY)?.cmyk || {};
    const r = await fromSrgb8(from, width, height, { space: 'cmyk', icc: cm.icc || null, bits, alpha, intent: cm.intent || 'relative', bpc: cm.bpc !== false });
    if (cmp?.rec?.space === 'cmyk' && sameBytes(cmp.rec.icc || null, cm.icc || null)) putBack(r.samples, { space: 'cmyk', bits, alpha }, cmp); // the file's own inks where nothing changed
    samples = r.samples; icc = r.icc; channels = 4 + (alpha ? 1 : 0);
  } else if (out === 'gray') {
    const g = grayImage(img, rgba16); samples = g.samples; channels = g.channels; icc = graySrgbProfile();
    const p = useOriginal ? parseIcc(src.icc) : null;
    if (p?.space === 'GRAY') {
      try { const r = await fromSrgb8(from, width, height, { space: 'gray', icc: src.icc, bits, alpha: channels === 2 }); putBack(r.samples, { space: 'gray', bits, alpha: channels === 2 }, cmp); samples = r.samples; icc = src.icc; }
      catch (e) { if (!e?.friendly) throw e; notes.push(e.message); }
    }
  } else {
    channels = alpha ? 4 : 3; samples = deep ? new Uint16Array(n * channels) : new Uint8Array(n * channels); icc = srgbProfile();
    for (let i = 0, o = 0; i < n; i++, o += 4) for (let c = 0; c < channels; c++) samples[i * channels + c] = from[o + c];
    const p = useOriginal ? parseIcc(src.icc) : null;
    if (p?.space === 'RGB') {
      try { const r = await fromSrgb8(from, width, height, { space: 'rgb', icc: src.icc, bits, alpha }); putBack(r.samples, { space: 'rgb', bits, alpha }, cmp); samples = r.samples; icc = src.icc; }
      catch (e) { if (!e?.friendly) throw e; notes.push(e.message); }
    }
  }
  const dpi = canvas ? 0 : doc.resolution || 0;
  const bytes = await writeTiff({ width, height, channels, photometric, bits, samples, alpha: channels > { rgb: 3, gray: 1, cmyk: 4 }[photometric] ? 'unassociated' : 'none',
    icc, exif: meta.exif, xmp: meta.xmp, resolution: dpi ? { x: dpi, y: dpi, unit: 'inch' } : null, notes });
  return { blob: blobOf(bytes, 'image/tiff'), notes };
}

/**
 * A Photoshop file (bytes) with `icc` added as its colour profile (image resource 1039), unless it has one already.
 * Paint's own PSD writer leaves the profile out; its colours are sRGB.
 */
export function withPsdProfile(bytes, icc) {
  const b = bytes, v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (b.length < 34 || v.getUint32(0) !== 0x38425053) return b; // '8BPS'
  const at = 30 + v.getUint32(26); // the image resources section's length
  if (at + 4 > b.length) return b;
  const len = v.getUint32(at), end = at + 4 + len;
  if (end > b.length) return b;
  for (let p = at + 4; p + 12 <= end;) {
    if (v.getUint32(p) !== 0x3842494d) break; // '8BIM'
    const id = v.getUint16(p + 4), lp = p + 6 + ((1 + b[p + 6] + 1) & ~1);
    if (lp + 4 > end) break;
    if (id === 1039) return b;
    const z = v.getUint32(lp); p = lp + 4 + z + (z & 1);
  }
  const blk = new Uint8Array(12 + icc.length + (icc.length & 1)), bv = new DataView(blk.buffer);
  bv.setUint32(0, 0x3842494d); bv.setUint16(4, 1039); bv.setUint32(8, icc.length); blk.set(icc, 12); // name: empty, padded to 2 bytes
  const out = new Uint8Array(b.length + blk.length);
  out.set(b.subarray(0, at)); new DataView(out.buffer).setUint32(at, len + blk.length);
  out.set(b.subarray(at + 4, end), at + 4); out.set(blk, end); out.set(b.subarray(end), end + blk.length);
  return out;
}
// Paint's layered Photoshop file, with the sRGB profile in it
async function savePsdRgb(paint, { quality, canvas }, notes) {
  const r = await paint.files.encode('psd', { builtin: true, quality, canvas });
  if (!r?.blob || (r.ext && r.ext !== 'psd')) return r;
  return { ...r, blob: blobOf(withPsdProfile(await bytesOf(r.blob), srgbProfile()), r.blob.type || 'image/vnd.adobe.photoshop'), notes: [...notes, ...(r.notes || [])] };
}

// A CMYK Photoshop file of the flat picture (psd-flat.mjs), with the file's own inks where nothing changed
async function savePsdCmyk(paint, doc, pixels, { notes, canvas }) {
  const { writeFlatPsd } = await import('./psd-flat.mjs?v=118d5495');
  const img = await pixels(), { width, height } = img, alpha = !allOpaque(img.data), cm = paint.docData(MODE_KEY)?.cmyk || {};
  const cmp = canvas ? null : await compare(doc, img);
  const bits = cmp?.rec?.space === 'cmyk' && cmp.rec.bits === 16 ? 16 : 8;
  const r = await fromSrgb8(img.data, width, height, { space: 'cmyk', icc: cm.icc || null, bits, alpha, intent: cm.intent || 'relative', bpc: cm.bpc !== false });
  if (cmp?.rec?.space === 'cmyk' && sameBytes(cmp.rec.icc || null, cm.icc || null)) putBack(r.samples, { space: 'cmyk', bits, alpha }, cmp);
  if (doc.layers.length > 1 && !canvas) notes.push('The CMYK Photoshop file keeps one flat picture. To keep the layers, save it in RGB.');
  const dpi = canvas ? 0 : doc.resolution || 0;
  const bytes = await writeFlatPsd({ width, height, mode: 'cmyk', bits, samples: r.samples, alpha, icc: r.icc, resolution: dpi ? { x: dpi, y: dpi, unit: 'inch' } : null, notes });
  return { blob: blobOf(bytes, 'image/vnd.adobe.photoshop'), notes };
}

async function saveLossy(doc, kind, base, pixels, { src, meta, useOriginal, quality, notes }) {
  const write = kind === 'jpg' ? writeJpegMeta : writeWebpMeta, type = kind === 'jpg' ? 'image/jpeg' : 'image/webp';
  let bytes = await bytesOf(base.blob), icc = srgbProfile();
  if (useOriginal) {
    try {
      let img = await pixels();
      const cmp = await compare(doc, img);
      if (kind === 'jpg') img = overWhite(img);
      const r = await fromSrgb8(img.data, img.width, img.height, { space: 'rgb', icc: src.icc, bits: 8, alpha: true });
      putBack(r.samples, { space: 'rgb', bits: 8, alpha: true }, cmp);
      const b = await canvasBlob({ width: img.width, height: img.height, data: new Uint8ClampedArray(r.samples.buffer, r.samples.byteOffset, r.samples.length) }, type, quality);
      if (b && b.type === type) { bytes = await bytesOf(b); icc = src.icc; }
    } catch (e) { if (!e?.friendly) throw e; notes.push(e.message); }
  }
  const out = write(bytes, { icc, exif: meta.exif, xmp: meta.xmp }, { notes });
  return { blob: blobOf(out, type), notes };
}

async function saveGif(paint, base, pixels, { mode, notes }) {
  const img = await pixels(), cut = new Uint8ClampedArray(img.data);
  for (let o = 3; o < cut.length; o += 4) cut[o] = cut[o] < 128 ? 0 : 255; // GIF: a pixel is solid or clear
  const list = distinctColours(cut, 256), fits = !!list && list.filter(c => c[3]).length <= 255;
  if (mode !== 'indexed' && !fits) { // a photo: Paint's own GIF writer
    const r = await paint.files.encode('gif', { builtin: true });
    return { blob: r.blob, notes: [...(r.notes || [])] };
  }
  const { writeGif } = await import('../../layers/gif-writer.mjs?v=875de81f');
  const blob = writeGif(img.width, img.height, [{ data: img.data, delayMs: 0 }], { loops: 1, dither: false });
  if (!fits) notes.push('GIF pictures have at most 255 colours, so some colours were changed to the nearest one.');
  if (someHalf(img.data)) notes.push('GIF has no partly see-through pixels, so they became either solid or clear.');
  return { blob, notes };
}
