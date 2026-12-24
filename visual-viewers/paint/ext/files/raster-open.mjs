// Paint: opening PNG, JPEG and WebP with their colour profile, bit depth and metadata.
// - Colours are converted from the file's colour profile to sRGB, the colours Paint works in (Little CMS through
//   colour/cms.mjs; PNG's cICP / sRGB / gAMA + cHRM chunks count as profiles too, in the PNG 3rd edition's order).
// - 16-bit PNGs become 8 bits with fine dithering. The samples of a 16-bit file or one with its own profile are kept for
//   Save, which writes them back where nothing changed (raster-deep.mjs).
// - Gray and palette PNGs open in Paint's Grayscale / Indexed colour mode, so saving keeps them that way.
// - What the file was (format, bits, colour space, profile, EXIF, XMP, text, location) is kept with the document as
//   'files.source' for Image properties and Save.
// PNGs are decoded here (png-codec.mjs keeps 16-bit samples and every chunk); JPEG and WebP by the browser, told to leave
// the colours alone (createImageBitmap colorSpaceConversion 'none') when a quick test shows it does. Anything else, and
// anything too big, goes to Paint's own readers (paint.files.decode builtin) with the metadata still kept.
import { toSrgb8, DEFAULT_CMYK_NAME as DEFAULT_CMYK } from '../colour/cms.mjs?v=0';
import { parseIcc, isSrgb, isSrgbGray, buildProfile, SRGB } from '../colour/icc.mjs?v=0';
import { MODE_KEY, SOURCE_KEY } from '../colour/modes.mjs?v=0';
import { keepOriginal } from './raster-deep.mjs?v=0';
import { decodePng, dpiFromPhys, PNG_LIMITS } from './png-codec.mjs?v=0';
import { readJpegMeta, readWebpMeta, writeJpegMeta, writeWebpMeta } from './jpeg-meta.mjs?v=0';
import { parseExif, buildExif, TAG } from './exif.mjs?v=0';

const P3 = { white: [0.3127, 0.3290], r: [0.680, 0.320], g: [0.265, 0.690], b: [0.150, 0.060] };
const near = (a, b, e) => Math.abs(a - b) <= e;
const u32 = (b, o) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
const isPngSig = b => b.length >= 26 && b[0] === 137 && b[1] === 80 && b[2] === 78 && b[3] === 71;
const abortError = () => Object.assign(new Error('Stopped.'), { name: 'AbortError' });

/* ---------- what the file was ---------- */
/** Location in an EXIF block or an XMP packet. */
export const hasGpsIn = (exif, xmp) => (!!exif && !!parseExif(exif).hasGps) || (typeof xmp === 'string' && /:gps(latitude|longitude)/i.test(xmp));
/** Dots per inch from EXIF resolution or a JPEG density ({ x, unit: 'inch' | 'cm' | 'none' }), or 0. */
export const dpiOf = r => !r || !(r.x > 0) ? 0 : r.unit === 'inch' ? r.x : r.unit === 'cm' ? r.x * 2.54 : 0;
const goodDpi = v => v >= 1 && v <= 100000 ? Math.round(v * 100) / 100 : 0;

/* ---------- PNG colours ---------- */
/**
 * The colour profile a PNG's chunks give (PNG 3rd edition: cICP, then iCCP, then sRGB, then gAMA with cHRM).
 * -> { icc: profile bytes | null (null = sRGB, nothing to convert), name, how: 'cicp' | 'icc' | 'srgb' | 'gamma' | 'none', note }
 */
export function pngColour(chunks, gray = false) {
  const c = chunks || {};
  if (c.cicp) {
    const { primaries: pr, transfer: tf } = c.cicp;
    if ((pr === 1 || pr === 2) && (tf === 13 || tf === 1 || tf === 6 || tf === 14 || tf === 15)) return { icc: null, name: '', how: 'cicp', note: '' };
    if ((pr === 1 || pr === 12) && tf === 8) return { icc: buildProfile({ desc: pr === 12 ? 'Display P3 (linear)' : 'sRGB primaries, linear', primaries: pr === 12 ? P3 : SRGB, gamma: 1, gray }), name: pr === 12 ? 'Display P3 (linear)' : 'Linear sRGB', how: 'cicp', note: '' };
    if (pr === 12 && (tf === 13 || tf === 1)) return { icc: gray ? null : buildProfile({ desc: 'Display P3', primaries: P3 }), name: 'Display P3', how: 'cicp', note: '' };
    if (tf === 16 || tf === 18) return { icc: null, name: '', how: 'cicp', note: 'This PNG is an HDR picture; Paint shows it as a normal picture, so its brightest parts may look flat.' };
    // other coding: fall through to the older chunks
  }
  if (c.iccp?.profile) {
    const p = parseIcc(c.iccp.profile);
    if (!p) return { icc: null, name: '', how: 'none', note: "The picture's colour profile is damaged, so its colours are shown as they are." };
    if (gray ? isSrgbGray(p) : isSrgb(p)) return { icc: null, name: p.desc || 'sRGB', how: 'srgb', note: '' };
    if ((p.space === 'GRAY') !== gray) return { icc: null, name: '', how: 'none', note: "The picture's colour profile does not fit its colours, so they are shown as they are." };
    return { icc: c.iccp.profile, name: p.desc || c.iccp.name || 'Embedded profile', how: 'icc', note: '' };
  }
  if (c.srgb != null) return { icc: null, name: 'sRGB', how: 'srgb', note: '' };
  if (c.gama > 0) {
    const ch = c.chrm, srgbPrim = !ch || (near(ch.rx, 0.64, 0.01) && near(ch.ry, 0.33, 0.01) && near(ch.gx, 0.30, 0.01) && near(ch.gy, 0.60, 0.01) && near(ch.bx, 0.15, 0.01) && near(ch.by, 0.06, 0.01) && near(ch.wx, 0.3127, 0.003) && near(ch.wy, 0.329, 0.003));
    if (near(c.gama, 1 / 2.2, 0.01) && srgbPrim) return { icc: null, name: '', how: 'gamma', note: '' }; // what sRGB pictures say in old PNGs
    const g = 1 / c.gama, prim = srgbPrim ? SRGB : { white: [ch.wx, ch.wy], r: [ch.rx, ch.ry], g: [ch.gx, ch.gy], b: [ch.bx, ch.by] };
    if (!(g > 0.2 && g < 5)) return { icc: null, name: '', how: 'none', note: '' };
    const name = (srgbPrim ? '' : 'Own primaries, ') + 'gamma ' + (Math.round(g * 100) / 100);
    try { return { icc: buildProfile({ desc: name, primaries: prim, gamma: g, gray }), name, how: 'gamma', note: '' }; } catch { return { icc: null, name: '', how: 'none', note: '' }; }
  }
  return { icc: null, name: '', how: 'none', note: '' };
}

/**
 * The RGBA 8-bit picture of a decoded PNG (decodePng's result) in sRGB.
 * -> { data, rgba16 (16-bit sRGB colours, 16-bit files only, when keep16), space: 'rgb' | 'gray' | 'indexed', palette (sRGB
 *      [r, g, b, a] list of a palette PNG), profile (name), icc (the profile bytes when not sRGB), by, notes,
 *      rec ({ samples, space, bits, alpha }: what was converted, for raster-deep.mjs; not for palette PNGs) }
 */
export async function pngPicture(d, { keep16 = true, signal, progress } = {}) {
  const { width: w, height: h, depth, colorType: ct, samples, palette, trns, chunks } = d, n = w * h, notes = [];
  const gray = ct === 0 || ct === 4, col = pngColour(chunks, gray);
  if (col.note) notes.push(col.note);
  let data, rgba16 = null, by = 'srgb', pal = null, rec = null;
  if (ct === 3) {
    const np = palette ? Math.floor(palette.length / 3) : 0;
    let colours = palette ? Uint8Array.from(palette.subarray(0, np * 3)) : new Uint8Array(0);
    if (col.icc && np) { const r = await toSrgb8({ samples: colours, width: np, height: 1, space: 'rgb', icc: col.icc, dither: false }); by = r.by; colours = Uint8Array.from({ length: np * 3 }, (_, i) => r.data[(i / 3 | 0) * 4 + i % 3]); if (r.note) notes.push(r.note); }
    pal = Array.from({ length: np }, (_, k) => [colours[k * 3], colours[k * 3 + 1], colours[k * 3 + 2], trns && k < trns.length ? trns[k] : 255]);
    data = new Uint8ClampedArray(n * 4);
    for (let i = 0, o = 0; i < n; i++, o += 4) {
      const k = samples[i];
      if (k < np) { const c = pal[k]; data[o] = c[0]; data[o + 1] = c[1]; data[o + 2] = c[2]; data[o + 3] = c[3]; } else data[o + 3] = 255; // an index past the palette: black
    }
  } else {
    let s = samples, bits = depth;
    if (depth < 8) { const k = 255 / ((1 << depth) - 1); s = new Uint8Array(samples.length); for (let i = 0; i < s.length; i++) s[i] = Math.round(samples[i] * k); bits = 8; }
    rec = { samples: s, space: gray ? 'gray' : 'rgb', bits, alpha: ct === 4 || ct === 6 };
    const r = await toSrgb8({ ...rec, width: w, height: h, icc: col.icc, keep16, signal, progress });
    data = r.data; rgba16 = r.rgba16 || null; by = r.by; if (r.note && !notes.includes(r.note)) notes.push(r.note);
    if (trns && (ct === 0 || ct === 2)) { // one colour is transparent
      const ch = ct === 0 ? 1 : 3;
      for (let i = 0; i < n; i++) {
        let same = true; for (let j = 0; j < ch; j++) if (samples[i * ch + j] !== trns[j]) { same = false; break; }
        if (same) { data[i * 4 + 3] = 0; if (rgba16) rgba16[i * 4 + 3] = 0; }
      }
    }
  }
  return { data, rgba16, space: ct === 3 ? 'indexed' : gray ? 'gray' : 'rgb', palette: pal, profile: col.icc ? col.name : (col.name || ''), icc: col.icc, by, notes, rec };
}

/* ---------- the browser's decoder, colours left alone ---------- */
const probes = {};
// What this browser's createImageBitmap does with JPEG / WebP: { raw: colours left alone with colorSpaceConversion 'none',
// orient: EXIF orientation followed }. Made from a 16 x 16 test picture (gray over black) with a linear profile (a browser
// that converts shows the gray as about 188) and orientation 3 (turned 180°: the gray comes to the bottom).
export function probe(kind) { return probes[kind] ||= runProbe(kind).catch(() => ({ raw: false, orient: true })); }
async function runProbe(kind) {
  const type = kind === 'jpeg' ? 'image/jpeg' : 'image/webp', c = document.createElement('canvas');
  c.width = 16; c.height = 16;
  const g = c.getContext('2d'); g.fillStyle = '#808080'; g.fillRect(0, 0, 16, 8); g.fillStyle = '#000'; g.fillRect(0, 8, 16, 8);
  const blob = await new Promise(r => c.toBlob(r, type, 1)); c.width = 0;
  if (!blob || blob.type !== type) return kind === 'webp' ? probe('jpeg') : { raw: false, orient: true };
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const meta = { icc: buildProfile({ desc: 'Linear test', primaries: SRGB, gamma: 1 }), exif: buildExif({ ifd0: [{ tag: TAG.Orientation, type: 3, value: [3] }] }) };
  const tagged = kind === 'jpeg' ? writeJpegMeta(bytes, meta) : writeWebpMeta(bytes, meta);
  const d = await bitmapPixels(new Blob([tagged], { type }), true);
  if (!d) return { raw: false, orient: true };
  const top = d.data[(2 * 16 + 8) * 4], bottom = d.data[(13 * 16 + 8) * 4], orient = top < 60 && bottom > 90, grayV = orient ? bottom : top;
  return { raw: Math.abs(grayV - 128) <= 8, orient };
}
async function bitmapPixels(blob, raw) {
  let bmp;
  try { bmp = await createImageBitmap(blob, raw ? { colorSpaceConversion: 'none' } : {}); } catch { return null; }
  try {
    const c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height;
    const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(bmp, 0, 0);
    const img = { width: c.width, height: c.height, data: g.getImageData(0, 0, c.width, c.height).data };
    c.width = 0;
    return img;
  } finally { bmp.close?.(); }
}

/** A picture turned upright by EXIF orientation o (2..8; 1 = as it is). */
export function orient(img, o) {
  if (!(o >= 2 && o <= 8)) return img;
  const { width: W, height: H, data: s } = img, swap = o >= 5, w = swap ? H : W, h = swap ? W : H, out = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let X, Y;
    switch (o) {
      case 2: X = W - 1 - x; Y = y; break;
      case 3: X = W - 1 - x; Y = H - 1 - y; break;
      case 4: X = x; Y = H - 1 - y; break;
      case 5: X = y; Y = x; break;
      case 6: X = H - 1 - y; Y = x; break;
      case 7: X = H - 1 - y; Y = W - 1 - x; break;
      default: X = y; Y = W - 1 - x; // 8
    }
    const i = (y * W + x) * 4, j = (Y * w + X) * 4;
    out[j] = s[i]; out[j + 1] = s[i + 1]; out[j + 2] = s[i + 2]; out[j + 3] = s[i + 3];
  }
  return { width: w, height: h, data: out };
}

/* ---------- documents ---------- */
function makeDoc(paint, img, { resolution = 0, source, mode = null }) {
  const layer = paint.createLayer(img.width, img.height, { name: 'Background', data: img.data instanceof Uint8ClampedArray ? img.data : new Uint8ClampedArray(img.data) });
  const ext = { [SOURCE_KEY]: source };
  if (mode) ext[MODE_KEY] = mode;
  return { width: img.width, height: img.height, resolution: goodDpi(resolution) || 96, layers: [layer], ext };
}
// Paint's own readers, with what we know about the file kept with the document
async function builtin(paint, file, source, { resolution = 0, fix = null, notes = [] } = {}) {
  const r = await paint.files.decode(file, { builtin: true });
  if (!r) return null;
  if (r.doc) { r.doc.ext = { ...(r.doc.ext || {}), [SOURCE_KEY]: source }; return { doc: r.doc, notes: [...(r.notes || []), ...notes] }; }
  const img = fix ? fix(r.img) : r.img;
  return { doc: makeDoc(paint, img, { resolution, source }), notes };
}
function sourceNotes(src) {
  const notes = [];
  if (src.icc && src.profile) notes.push(`The colours were converted from the picture's colour profile (${src.profile}) to the screen colours Paint works in.`);
  if (src.float) { /* the HDR toning note says it */ }
  else if (src.layered16) notes.push('This picture has 16 bits per colour; Paint keeps its layers and edits them in 8 bits.');
  else if (src.deepLost) notes.push('This picture has 16 bits per colour; it is very big, so Paint keeps only its 8-bit colours.');
  else if (src.bits > 8) notes.push('This picture has 16 bits per colour; Paint edits it in 8 bits. Save as PNG or TIFF can keep the 16 bits where you change nothing.');
  if (src.gps) notes.push('This photo records where it was taken; saving leaves the location out unless you choose to keep it.');
  return notes;
}

/* ---------- PNG ---------- */
export async function openPng(paint, file, { signal } = {}) {
  const head = new Uint8Array(await file.slice(0, 32).arrayBuffer());
  if (!isPngSig(head)) return builtin(paint, file, { format: 'png', bits: 8, space: 'rgb' });
  const W = u32(head, 16), H = u32(head, 20);
  if (W * H > await paint.files.maxPixels() || file.size > PNG_LIMITS.maxBytes) return builtin(paint, file, { format: 'png', bits: head[24] > 8 ? 16 : 8, space: 'rgb' }); // Paint's reader offers a smaller copy (never read whole here)
  const d = await decodePng(new Uint8Array(await file.arrayBuffer()));
  if (signal?.aborted) throw abortError();
  const pic = await pngPicture(d, { signal });
  const c = d.chunks, source = {
    format: 'png', bits: d.depth > 8 ? 16 : 8, depth: d.depth, space: pic.space, profile: pic.profile, icc: pic.icc,
    exif: c.exif || null, xmp: c.xmp || null, text: c.text?.length ? c.text : null, gps: hasGpsIn(c.exif, c.xmp), orientation: 1,
  };
  const mode = pic.space === 'gray' ? { mode: 'gray' } : pic.space === 'indexed' ? { mode: 'indexed', palette: pic.palette.map(p => p.slice(0, 3)), dither: 'none', fromFile: true } : null;
  const doc = makeDoc(paint, { width: d.width, height: d.height, data: pic.data }, { resolution: dpiFromPhys(c.phys)?.x || 0, source, mode });
  if (pic.rec && (d.depth > 8 || pic.icc) && pic.by !== 'none' && !keepOriginal(doc, { w: d.width, h: d.height, ...pic.rec, icc: pic.icc })) source.deepLost = d.depth > 8;
  const notes = [...pic.notes, ...sourceNotes(source), ...(d.warnings || [])];
  if (source.deepLost) notes.push('This 16-bit picture is very big, so Paint keeps only its 8-bit colours.');
  return { doc, notes };
}

/* ---------- JPEG and WebP ---------- */
export async function openBrowserKind(paint, file, kind) {
  const all = file.size <= 64 * 1048576, bytes = new Uint8Array(await (all ? file : file.slice(0, 4 * 1048576)).arrayBuffer());
  const meta = kind === 'jpeg' ? readJpegMeta(bytes) : readWebpMeta(bytes);
  const fr = kind === 'jpeg' ? meta.frame : meta, W = fr?.width || 0, H = fr?.height || 0;
  const comps = kind === 'jpeg' ? fr?.components || 3 : 3, gray = comps === 1, cmyk = comps === 4;
  const ex = meta.exif ? parseExif(meta.exif) : null, o = kind === 'jpeg' ? ex?.orientation || 1 : 1;
  const p = meta.icc ? parseIcc(meta.icc) : null, srgbLike = !p || (gray ? isSrgbGray(p) : isSrgb(p));
  const source = {
    format: kind, bits: kind === 'jpeg' && fr?.precision > 8 ? fr.precision : 8, space: gray ? 'gray' : cmyk ? 'cmyk' : 'rgb',
    profile: p ? p.desc || 'Embedded profile' : '', icc: p && !srgbLike ? meta.icc : null,
    exif: meta.exif || null, xmp: meta.xmp || null, gps: hasGpsIn(meta.exif, meta.xmp), orientation: o, cmykIcc: cmyk && p ? meta.icc : null,
  };
  const resolution = dpiOf(ex?.resolution) || (kind === 'jpeg' ? dpiOf(meta.density) : 0);
  let first = '';
  if (cmyk && all && W > 0 && W * H <= await paint.files.maxPixels()) { // its own inks through its profile
    const r = await openCmykJpeg(paint, bytes, meta, source, { W, H, o, resolution, p, name: file.name });
    if (r !== undefined) return r;
  }
  if (cmyk) { source.icc = null; first = 'This JPEG uses printing colours (CMYK); they are shown as the browser turns them into screen colours.'; }
  else if (source.icc && (gray ? p.space !== 'GRAY' : p.space !== 'RGB')) { source.icc = null; first = "The picture's colour profile does not fit its colours, so they are shown as they are."; }
  const fits = W > 0 && W * H <= await paint.files.maxPixels();
  const pr = (source.icc && fits) || (o !== 1 && kind === 'jpeg') ? await probe(kind) : { raw: false, orient: true };
  const turn = img => (!pr.orient && o !== 1 ? orient(img, o) : img);
  const notesFor = converted => [first, ...sourceNotes({ ...source, icc: converted ? source.icc : null })].filter(Boolean);
  if (!(source.icc && fits && pr.raw)) { // nothing to convert, too big, or the browser converts the colours itself
    const extra = source.icc && !fits ? ['This picture is very big, so its colours are shown as the browser shows them.'] : [];
    return builtin(paint, file, source, { resolution, fix: turn, notes: [...notesFor(!!source.icc && fits), ...extra] });
  }
  const raw = await bitmapPixels(file, true);
  if (!raw) return builtin(paint, file, source, { resolution, fix: turn, notes: notesFor(false) });
  const img = turn(raw), n = img.width * img.height, alpha = kind === 'webp', ch = gray ? 1 : alpha ? 4 : 3;
  let samples = img.data;
  if (ch !== 4) { samples = new Uint8Array(n * ch); for (let i = 0; i < n; i++) for (let c = 0; c < ch; c++) samples[i * ch + c] = img.data[i * 4 + c]; }
  const rec = { samples, space: gray ? 'gray' : 'rgb', bits: 8, alpha };
  const r = await toSrgb8({ ...rec, width: img.width, height: img.height, icc: source.icc });
  const doc = makeDoc(paint, { width: img.width, height: img.height, data: r.data }, { resolution, source });
  if (r.by !== 'none') keepOriginal(doc, { w: img.width, h: img.height, ...rec, icc: source.icc });
  return { doc, notes: [r.note, ...notesFor(r.by !== 'none')].filter(Boolean) };
}

/**
 * A CMYK JPEG with its own inks (cmyk-jpeg.mjs, in a worker with progress and Cancel): through the file's CMYK profile, or
 * Coated FOGRA39 when it has none. Opens in CMYK colour mode, keeping the inks for CMYK TIFF / Photoshop files.
 * -> { doc, notes }, null when cancelled, undefined when this way can't do it (the browser's conversion is used then).
 */
export async function openCmykJpeg(paint, bytes, meta, source, { W, H, o = 1, resolution = 0, p = null, name = 'picture.jpg' }) {
  const icc = p?.space === 'CMYK' ? meta.icc : null, notes = [];
  const job = { bytes: bytes.slice(), width: W, height: H, inverted: !!meta.adobe, icc }; // Adobe files: 0 = full ink
  let out;
  try {
    out = await paint.job(`Opening ${name}…`, async ({ signal, progress }) => {
      const page = async () => ({ result: await (await import('./cmyk-jpeg.mjs?v=0')).cmykJpegPixels(job.bytes, { ...job, signal, progress }) });
      const r = await paint.runInWorker(new URL('./cmyk-jpeg-worker.mjs?v=0', import.meta.url), job, { transfer: [job.bytes.buffer], signal, progress, fallback: page });
      if (r?.error) throw new Error(r.error);
      return r?.result || null;
    });
  } catch (e) {
    if (e?.name === 'AbortError') { paint.toast('Stopped. Nothing was opened.'); return null; }
    return undefined;
  }
  if (!out || out.by === 'none') return undefined; // no picture, or no colour engine here: the browser's own conversion is as good
  if (p && !icc) notes.push("The picture's colour profile does not fit its colours, so its inks were converted as for printing on coated paper (" + DEFAULT_CMYK + ').');
  else if (!icc) notes.push('This CMYK picture has no colour profile, so its colours were converted as for printing on coated paper (' + DEFAULT_CMYK + ').');
  let img = { width: W, height: H, data: out.data };
  if (o !== 1) img = orient(img, o);
  const src = { ...source, icc: null, cmykIcc: icc, profile: icc ? p.desc || 'Embedded CMYK profile' : '' };
  const mode = { mode: 'cmyk', cmyk: { name: icc ? src.profile : DEFAULT_CMYK, icc, intent: 'relative', bpc: true } };
  const doc = makeDoc(paint, img, { resolution, source: src, mode });
  if (o === 1) keepOriginal(doc, { w: W, h: H, samples: out.samples, space: 'cmyk', bits: 8, alpha: false, icc });
  if (icc) notes.unshift(`The printing colours (CMYK) were converted with the picture's colour profile (${src.profile}) to the screen colours Paint works in.`);
  return { doc, notes: [out.note, ...notes, ...sourceNotes({ ...src, icc: null })].filter(Boolean) };
}

/* ---------- TIFF ---------- */
// 16-bit Lab stored the ICC v2 way (a / b: 0x8000 for 0, 256 steps per unit; TIFF CIELab after the sign flip, TIFF ICCLab,
// Photoshop) to the ICC v4 way Little CMS reads (0x8080 for 0, 257 steps): channels `chans` times 257 / 256, in place.
// TIFF ICCLab's L (0xFF00 for 100) gets the same factor; CIELab's and Photoshop's L (0xFFFF for 100) need none.
export function labV2toV4(s, n, ch, chans) {
  for (let i = 0; i < n; i++) for (const c of chans) { const k = i * ch + c; s[k] = Math.min(65535, Math.round(s[k] * 257 / 256)); }
}
// Samples of the channels `take` (indexes) of interleaved samples with `ch` channels per pixel
function pick(src, n, ch, take) {
  if (take.length === ch && take.every((c, i) => c === i)) return src;
  const out = new src.constructor(n * take.length), k = take.length;
  for (let i = 0; i < n; i++) for (let j = 0; j < k; j++) out[i * k + j] = src[i * ch + take[j]];
  return out;
}
// Colour stored multiplied by alpha (TIFF associated alpha) back to straight colour, in place
function unpremultiply(s, n, ch, max) {
  const a = ch - 1;
  for (let i = 0; i < n; i++) { const al = s[i * ch + a]; if (al > 0 && al < max) for (let c = 0; c < a; c++) s[i * ch + c] = Math.min(max, Math.round(s[i * ch + c] * max / al)); }
}
/**
 * Opens a TIFF (tiff-codec.mjs readTiff: every depth, strips or tiles, planar, the usual compressions). RGB, gray, palette,
 * CMYK and Lab go through their profile (or Coated FOGRA39 for CMYK without one, Lab D50) to sRGB; 32-bit float goes to the
 * HDR toning window (colour/tonemap.mjs). Gray / palette / CMYK / Lab files open in that colour mode.
 */
export async function openTiff(paint, file) {
  const { readTiff } = await import('./tiff-codec.mjs?v=0');
  let t;
  try { t = await readTiff(file, { maxPixels: await paint.files.maxPixels() }); }
  catch (e) { if (e?.code === 'too-big' || e?.code === 'unsupported') return builtin(paint, file, { format: 'tiff', bits: 8, space: 'rgb' }); throw e; }
  const W = t.width, H = t.height, n = W * H, notes = [...(t.warnings || [])];
  if (t.pages > 1) notes.push(`This TIFF has ${t.pages} pages; Paint opened the first one.`);
  const ph = t.photometric === 'separated' ? 'cmyk' : t.photometric, base = { gray: 1, rgb: 3, cmyk: 4, lab: 3, palette: 1 }[ph];
  if (!base || t.channels < base || (ph === 'lab' && t.labEncoding === 'itulab')) return builtin(paint, file, { format: 'tiff', bits: 8, space: 'rgb' });
  const alpha = t.alpha !== 'none' && t.channels > base, take = [...Array(base).keys(), ...(alpha ? [base] : [])], ch = take.length;
  const p = t.icc ? parseIcc(t.icc) : null, ex = t.exif ? parseExif(t.exif) : null;
  const space = ph === 'palette' ? 'indexed' : ph;
  const source = { format: 'tiff', bits: t.float ? 32 : t.bits > 8 ? 16 : 8, float: !!t.float, space, profile: p?.desc || '', icc: null,
    exif: t.exif || null, xmp: t.xmp || null, gps: hasGpsIn(t.exif, t.xmp), orientation: t.orientation || 1 };
  const resolution = dpiOf(t.resolution) || 0;
  let data, mode = null, rec = null, by = 'srgb';
  if (t.float) { // scene light: the HDR toning window
    if (ph !== 'rgb' && ph !== 'gray') return builtin(paint, file, source);
    const hdr = new Float32Array(n * 4), gammaCoded = !!p && (ph === 'gray' ? isSrgbGray(p) : isSrgb(p)), lin = v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    for (let i = 0; i < n; i++) {
      const s = i * t.channels, a = alpha ? t.samples[s + base] : 1, k = alpha && t.alpha === 'associated' && a > 0 ? 1 / a : 1;
      for (let c = 0; c < 3; c++) { const v = t.samples[s + (ph === 'gray' ? 0 : c)] * k; hdr[i * 4 + c] = gammaCoded ? (v > 0 ? lin(v) : v) : v; }
      hdr[i * 4 + 3] = alpha ? Math.min(1, Math.max(0, a)) : 1;
    }
    const { toneMapDialog } = await import('../colour/tonemap.mjs?v=0');
    const img = await toneMapDialog(paint, { width: W, height: H, data: hdr }, { title: 'HDR toning', fileName: file.name });
    if (!img) return null;
    data = img.data;
    notes.push('This is a 32-bit (HDR) picture; Paint made an 8-bit picture of it with the toning you chose.');
  } else {
    let s = pick(t.samples, n, t.channels, take), bits = t.bits > 8 ? 16 : 8;
    if (ph !== 'palette' && t.bits !== 8 && t.bits !== 16) { // 1..7 bits to 8; 9..15 bits, and 32-bit whole numbers (read as 0..1), to 16
      const o = bits === 16 ? new Uint16Array(s.length) : new Uint8Array(s.length), k = t.bits === 32 ? 65535 : (bits === 16 ? 65535 : 255) / ((1 << t.bits) - 1);
      for (let i = 0; i < s.length; i++) o[i] = Math.min(bits === 16 ? 65535 : 255, Math.round(s[i] * k));
      s = o;
    }
    if (s === t.samples && alpha && t.alpha === 'associated') s = s.slice();
    if (alpha && t.alpha === 'associated') unpremultiply(s, n, ch, bits === 16 ? 65535 : 255);
    let sp = ph, icc = null;
    if (ph === 'palette') { // 16-bit palette colours
      const np = t.palette ? t.palette.length / 3 : 0, rgb = new Uint16Array(n * (alpha ? 4 : 3)), oc = alpha ? 4 : 3;
      for (let i = 0; i < n; i++) { const k = s[i * ch]; for (let c = 0; c < 3; c++) rgb[i * oc + c] = k < np ? t.palette[k * 3 + c] : 0; if (alpha) rgb[i * oc + 3] = bits === 16 ? s[i * ch + 1] : s[i * ch + 1] * 257; }
      s = rgb; bits = 16; sp = 'rgb';
      const pal = []; for (let k = 0; k < Math.min(256, np); k++) pal.push([0, 1, 2].map(c => Math.round(t.palette[k * 3 + c] / 257)));
      mode = { mode: 'indexed', palette: pal, dither: 'none', fromFile: true };
    }
    if (ph === 'lab') {
      if (s === t.samples) s = s.slice();
      if (t.labEncoding !== 'icclab') { const flip = bits === 16 ? 0x8000 : 0x80; for (let i = 0; i < n; i++) { s[i * ch + 1] ^= flip; s[i * ch + 2] ^= flip; } } // CIELab a*, b*: signed to ICC's offset
      if (bits === 16) labV2toV4(s, n, ch, t.labEncoding === 'icclab' ? [0, 1, 2] : [1, 2]);
    }
    if (p && p.space.toLowerCase() === (sp === 'lab' ? 'lab' : sp)) icc = t.icc;
    else if (p) notes.push("The picture's colour profile does not fit its colours, so they are shown as they are.");
    if (sp === 'cmyk') { mode = { mode: 'cmyk', cmyk: { name: icc ? p.desc || 'Embedded CMYK profile' : DEFAULT_CMYK, icc, intent: 'relative', bpc: true } }; if (!icc) notes.push('This CMYK picture has no colour profile, so its colours were converted as for printing on coated paper (' + DEFAULT_CMYK + ').'); }
    if (sp === 'gray') mode = { mode: 'gray' };
    if (sp === 'lab') mode = { mode: 'lab' };
    const r = await toSrgb8({ samples: s, width: W, height: H, space: sp, bits, alpha, inverted: false, icc });
    data = r.data; by = r.by; if (r.note) notes.unshift(r.note);
    if ((sp === 'rgb' || sp === 'gray') && icc && !(sp === 'gray' ? isSrgbGray(p) : isSrgb(p))) source.icc = icc;
    if (sp === 'cmyk') source.cmykIcc = icc;
    if (ph !== 'palette' && by !== 'none' && (bits > 8 || source.icc || sp === 'cmyk')) rec = { samples: s, space: sp, bits, alpha, icc };
  }
  let img = { width: W, height: H, data };
  if (source.orientation !== 1) { img = orient(img, source.orientation); rec = null; }
  const doc = makeDoc(paint, img, { resolution, source, mode });
  if (rec && !keepOriginal(doc, { w: W, h: H, ...rec }) && rec.bits > 8) source.deepLost = true;
  notes.push(...sourceNotes(source));
  return { doc, notes };
}

/* ---------- Photoshop ---------- */
// What a PSD / PSB file says about itself, without its pixels: header, profile (resource 1039), EXIF (1058), XMP (1060) and
// resolution (1005), through the shared parser visual-viewers/psd-parse.js.
export async function psdInfo(file) {
  await import('./psd-flat.mjs?v=0'); // brings the shared parser (HMPPsdParse)
  const P = globalThis.HMPPsdParse, read = async (at, n) => new Uint8Array(await file.slice(at, at + n).arrayBuffer());
  const hdr = P.parseHeader(await read(0, 26)), where = await P.locate(read, file.size, hdr), out = { hdr, icc: null, exif: null, xmp: null, resolution: null, layers: 0 };
  try { out.layers = (await P.readLayerInfo(read, file.size, hdr, where.layers)).records.filter(r => !r.divider).length; } catch { out.layers = 0; }
  await P.walkResources(read, where.resources.off, where.resources.len, async (id, at, n) => {
    if (n > 64 << 20) return;
    if (id === 1039) out.icc = await read(at, n);
    else if (id === 1058) out.exif = await read(at, n);
    else if (id === 1060) out.xmp = new TextDecoder().decode(await read(at, n));
    else if (id === 1005) out.resolution = P.resolutionFrom(await read(at, n));
  });
  return out;
}
/**
 * Opens a Photoshop file. RGB and grayscale files (8 / 16 bits) keep their layers (Paint's own reader, paint/io/psd.mjs)
 * with every layer converted from the file's profile to sRGB; CMYK, Lab, 32-bit, indexed, bitmap and duotone files open
 * as their merged picture at full depth (psd-flat.mjs readPsdComposite) through their profile (Coated FOGRA39 for CMYK
 * without one), 32-bit through the HDR toning window, in the matching colour mode.
 */
export async function openPsd(paint, file) {
  let info;
  try { info = await psdInfo(file); } catch { return builtin(paint, file, { format: 'psd', bits: 8, space: 'rgb' }); }
  const { hdr } = info, MODES = { 0: 'bitmap', 1: 'gray', 2: 'indexed', 3: 'rgb', 4: 'cmyk', 7: 'multichannel', 8: 'duotone', 9: 'lab' };
  const kind = MODES[hdr.mode] || 'rgb', p = info.icc ? parseIcc(info.icc) : null, resolution = info.resolution?.x || 0;
  const source = { format: 'psd', bits: hdr.depth === 32 ? 32 : hdr.depth > 8 ? 16 : 8, float: hdr.depth === 32, space: kind === 'bitmap' || kind === 'duotone' ? 'gray' : kind,
    profile: p?.desc || '', icc: null, exif: info.exif, xmp: info.xmp, gps: hasGpsIn(info.exif, info.xmp), orientation: 1 };
  const flat16 = hdr.depth === 16 && !info.layers; // a flattened 16-bit photo: its merged picture at full depth, dithered and kept
  if ((kind === 'rgb' || kind === 'gray') && hdr.depth !== 32 && !flat16) { // layers
    const r = await paint.files.decode(file, { builtin: true });
    if (!r) return null;
    const notes = [...(r.notes || [])];
    if (!r.doc) return { doc: makeDoc(paint, r.img, { resolution, source }), notes };
    const space = kind === 'gray' ? 'GRAY' : 'RGB', convert = p && p.space === space && !(kind === 'gray' ? isSrgbGray(p) : isSrgb(p));
    if (p && p.space !== space) notes.push("The picture's colour profile does not fit its colours, so they are shown as they are.");
    if (convert) {
      for (const l of r.doc.layers) {
        const n = l.width * l.height;
        if (!n) continue;
        let samples = l.data;
        if (kind === 'gray') { samples = new Uint8Array(n * 2); for (let i = 0; i < n; i++) { samples[i * 2] = l.data[i * 4]; samples[i * 2 + 1] = l.data[i * 4 + 3]; } }
        const c = await toSrgb8({ samples, width: l.width, height: l.height, space: kind, bits: 8, alpha: true, icc: info.icc });
        l.data.set(c.data);
        if (c.note && !notes.includes(c.note)) notes.unshift(c.note);
      }
      source.icc = info.icc;
    }
    if (hdr.depth === 16) source.layered16 = true;
    r.doc.ext = { ...(r.doc.ext || {}), [SOURCE_KEY]: source, ...(kind === 'gray' ? { [MODE_KEY]: { mode: 'gray' } } : {}) };
    return { doc: r.doc, notes: [...notes.filter(x => !/16 bits per colour/.test(x)), ...sourceNotes(source)] };
  }
  if (kind === 'multichannel') return builtin(paint, file, source);
  const { readPsdComposite } = await import('./psd-flat.mjs?v=0');
  let c;
  try { c = await readPsdComposite(file, { maxPixels: await paint.files.maxPixels() }); }
  catch (e) { if (e?.code === 'too-big' || e?.code === 'unsupported') return builtin(paint, file, source); throw e; }
  const W = c.width, H = c.height, n = W * H, notes = [...(c.warnings || [])];
  if (c.extraChannels) notes.push('Extra channels of this file (spot colours or saved selections) were left out.');
  const base = { gray: 1, bitmap: 1, duotone: 1, indexed: 1, rgb: 3, cmyk: 4, lab: 3 }[kind], alpha = !!c.alpha, ch = c.channels;
  let data, mode = null, rec = null;
  if (c.depth === 32) {
    const hdr32 = new Float32Array(n * 4), gammaCoded = !!p && (kind === 'gray' ? isSrgbGray(p) : isSrgb(p)), lin = v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    if (kind !== 'rgb' && kind !== 'gray') return builtin(paint, file, source);
    for (let i = 0; i < n; i++) {
      for (let k = 0; k < 3; k++) { const v = c.samples[i * ch + (kind === 'gray' ? 0 : k)]; hdr32[i * 4 + k] = gammaCoded && v > 0 ? lin(v) : v; }
      hdr32[i * 4 + 3] = alpha ? Math.min(1, Math.max(0, c.samples[i * ch + ch - 1])) : 1;
    }
    const { toneMapDialog } = await import('../colour/tonemap.mjs?v=0');
    const img = await toneMapDialog(paint, { width: W, height: H, data: hdr32 }, { title: 'HDR toning', fileName: file.name });
    if (!img) return null;
    data = img.data;
    notes.push('This is a 32-bit (HDR) picture; Paint made an 8-bit picture of it with the toning you chose.');
  } else {
    let s = c.samples, bits = c.depth === 16 ? 16 : 8, sp = kind, rebuilt = false;
    if (kind === 'indexed') {
      const rgb = new Uint8Array(n * (alpha ? 4 : 3)), oc = alpha ? 4 : 3;
      for (let i = 0; i < n; i++) { const k = s[i * ch]; for (let q = 0; q < 3; q++) rgb[i * oc + q] = c.palette ? c.palette[k * 3 + q] : k; if (alpha) rgb[i * oc + 3] = s[i * ch + ch - 1]; }
      s = rgb; sp = 'rgb'; rebuilt = true;
      const pal = []; if (c.palette) for (let k = 0; k < 256; k++) pal.push([c.palette[k * 3], c.palette[k * 3 + 1], c.palette[k * 3 + 2]]);
      mode = { mode: 'indexed', palette: pal, dither: 'none', fromFile: true };
    } else if (kind === 'bitmap' || kind === 'duotone') { sp = 'gray'; mode = { mode: 'gray' }; if (kind === 'duotone') notes.push('This duotone picture is shown in gray (its inks are not mixed in).'); }
    if (!rebuilt && base + (alpha ? 1 : 0) !== ch) s = pick(s, n, ch, [...Array(base).keys(), ...(alpha ? [ch - 1] : [])]);
    if (sp === 'lab' && bits === 16) { if (s === c.samples) s = s.slice(); labV2toV4(s, n, base + (alpha ? 1 : 0), [1, 2]); }
    let icc = null;
    if (p && p.space.toLowerCase() === (sp === 'lab' ? 'lab' : sp)) icc = info.icc;
    else if (p) notes.push("The picture's colour profile does not fit its colours, so they are shown as they are.");
    if (sp === 'cmyk') { mode = { mode: 'cmyk', cmyk: { name: icc ? p.desc || 'Embedded CMYK profile' : DEFAULT_CMYK, icc, intent: 'relative', bpc: true } }; if (!icc) notes.push('This CMYK picture has no colour profile, so its colours were converted as for printing on coated paper (' + DEFAULT_CMYK + ').'); }
    if (sp === 'lab') mode = { mode: 'lab' };
    if (sp === 'gray' && !mode) mode = { mode: 'gray' };
    const r = await toSrgb8({ samples: s, width: W, height: H, space: sp, bits, alpha, inverted: false, icc });
    data = r.data; if (r.note) notes.unshift(r.note);
    if (sp === 'cmyk') source.cmykIcc = icc;
    if ((sp === 'rgb' || sp === 'gray') && icc && !(sp === 'gray' ? isSrgbGray(p) : isSrgb(p))) source.icc = icc;
    if (r.by !== 'none' && (sp === 'cmyk' || bits > 8 || source.icc) && kind !== 'indexed') rec = { samples: s, space: sp, bits, alpha, icc };
    if (info.layers > 1) notes.push('This ' + ({ cmyk: 'CMYK', lab: 'Lab', indexed: 'indexed-colour', bitmap: 'bitmap', duotone: 'duotone' }[kind] || '') + ' Photoshop file opens as one flat picture, without its layers.');
  }
  const doc = makeDoc(paint, { width: W, height: H, data }, { resolution: resolution || c.resolution?.x || 0, source, mode });
  if (rec && !keepOriginal(doc, { w: W, h: H, ...rec }) && rec.bits > 8) source.deepLost = true;
  return { doc, notes: [...notes, ...sourceNotes(source)] };
}

/** Opens a PNG, JPEG, WebP, TIFF or PSD file: { doc, notes }, or null when the person cancelled. Never fails where Paint's own readers work. */
export async function openRaster(paint, file, kind) {
  try {
    return kind === 'png' ? await openPng(paint, file) : kind === 'tiff' ? await openTiff(paint, file) : kind === 'psd' ? await openPsd(paint, file) : await openBrowserKind(paint, file, kind);
  } catch (e) {
    if (e?.name === 'AbortError') return null;
    const r = await paint.files.decode(file, { builtin: true }); // damaged for our reader: the browser's may still read it
    if (r?.doc) return { doc: r.doc, notes: r.notes || [] };
    return r ? { doc: makeDoc(paint, r.img, { source: { format: kind, bits: 8, space: 'rgb' } }), notes: [] } : null;
  }
}
