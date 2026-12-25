// Paint feature: Windows icons (.ico, saved) and TGA pictures (.tga, opened and saved), checklist 218.
// ICO: a sizes window (16, 24, 32, 48, 64, 128, 256; 16, 32, 48 and 256 ticked at first); the picture is centred on a
// transparent square and made smaller with an area average followed by Lanczos; 256 is stored as PNG, the smaller sizes
// as 32-bit bitmaps with their mask, as Windows expects. Opening .ico files stays with the browser's own reader.
// TGA: opens types 1, 2, 3, 9, 10 and 11 (big files are read in parts, as a smaller copy when needed); saves 32-bit with
// alpha (24-bit when every pixel is opaque), top-left origin, optional RLE (the TGA options window), TGA 2.0 footer.
import { flatPixels, layersNote } from './exr-flat.mjs?v=af4a7033';

const codec = () => import('./ico-tga-codec.mjs?v=a5b7b150');
export const ICO_SIZES = [16, 24, 32, 48, 64, 128, 256];
const ICO_DEFAULT = [16, 32, 48, 256];

/* ---------- ICO ---------- */
// The icon sizes window. Resolves with the ticked sizes (kept for next time), or null when cancelled.
export async function icoSizes(paint, width, height) {
  const ui = paint.ui, h = ui.h;
  const saved = paint.settings.get('icoSizes', ICO_DEFAULT);
  const on = new Set((Array.isArray(saved) ? saved : ICO_DEFAULT).filter(s => ICO_SIZES.includes(s)));
  const boxes = ICO_SIZES.map(s => {
    const c = h('input', { type: 'checkbox', checked: on.has(s), 'aria-label': `${s} × ${s}` });
    c.addEventListener('change', () => { if (c.checked) on.add(s); else on.delete(s); warn.textContent = ''; });
    return h('label', { class: 'pt-check' }, c, h('span', { textContent: `${s} × ${s}` }));
  });
  const warn = h('p', { class: 'pt-hint', role: 'status', textContent: '' });
  const side = Math.max(width, height);
  const note = text => h('p', { class: 'pt-hint', textContent: text });
  const body = h('div', { class: 'pt-ico-sizes' },
    h('div', { class: 'pt-label', textContent: 'Sizes (pixels)' }),
    h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '6px 16px', margin: '6px 0 4px' } }, boxes),
    note('Windows uses the size that fits best; 256 × 256 is stored as PNG and the smaller sizes as 32-bit bitmaps.'),
    width !== height ? note('The picture is not square, so it is centred on a transparent square.') : null,
    ICO_SIZES.some(s => s > side) ? note(`Sizes bigger than the picture (${side} pixels) are enlarged.`) : null,
    warn);
  const r = await paint.dialog('Icon sizes', {
    body, buttons: [['Save', 'ok', { primary: true }], ['Cancel', 'cancel']],
    onButton: v => { if (v === 'ok' && !on.size) { warn.textContent = 'Tick at least one size.'; return false; } return true; },
  }).result;
  if (r !== 'ok') return null;
  const sizes = ICO_SIZES.filter(s => on.has(s));
  paint.settings.set('icoSizes', sizes);
  return sizes;
}

// The picture centred on a transparent square
export function squared(img) {
  const S = Math.max(img.width, img.height);
  if (img.width === S && img.height === S) return img;
  const out = new Uint8ClampedArray(S * S * 4), ox = (S - img.width) >> 1, oy = (S - img.height) >> 1;
  for (let y = 0; y < img.height; y++) out.set(img.data.subarray(y * img.width * 4, (y + 1) * img.width * 4), ((y + oy) * S + ox) * 4);
  return { width: S, height: S, data: out };
}

// One icon size from the square picture: an area average down to a few times the size (cheap and exact), then Lanczos;
// whole-number enlargements stay sharp (each pixel becomes a block).
export async function iconImage(sq, n, { resizeArea, resize }, opts = {}) {
  const S = sq.width;
  if (S === n) return sq.data;
  if (S < n && n % S === 0) {
    const k = n / S, out = new Uint8ClampedArray(n * n * 4);
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) out.set(sq.data.subarray(((((y / k) | 0) * S) + ((x / k) | 0)) * 4, ((((y / k) | 0) * S) + ((x / k) | 0)) * 4 + 4), (y * n + x) * 4);
    return out;
  }
  const mid = S > 4 * n ? resizeArea(sq, 4 * n, 4 * n, opts) : sq;
  return (await resize(mid, n, n, { filter: 'lanczos' })).data;
}

export async function saveIco(paint, { canvas = null } = {}) {
  const W = canvas ? canvas.width : paint.doc.width, H = canvas ? canvas.height : paint.doc.height;
  const sizes = await icoSizes(paint, W, H);
  if (!sizes) return null;
  const [C, util, geom, png] = await Promise.all([codec(), import('../../layers/util.mjs?v=f3f2b050'), import('../../paint-geom.mjs?v=30277c2e'), import('../../io/codec.mjs?v=582f2b55')]);
  const img = await flatPixels(paint, canvas);
  const bytes = await paint.job('Making the icon…', async ({ signal, progress }) => {
    let sq = squared(img);
    if (sq.width > 1024) sq = util.resizeArea(sq, 1024, 1024, { signal }); // one cheap step first for very big pictures
    const entries = [];
    for (let i = 0; i < sizes.length; i++) {
      if (signal.aborted) throw paint.abortError();
      const n = sizes[i], rgba = await iconImage(sq, n, { resizeArea: util.resizeArea, resize: geom.resize }, { signal });
      entries.push(n === 256 ? { size: n, png: new Uint8Array(await (await png.encodePng(n, n, rgba)).arrayBuffer()) } : { size: n, rgba });
      progress((i + 1) / sizes.length);
    }
    return C.icoFile(entries);
  });
  const notes = layersNote(paint, 'ico');
  if (W !== H) notes.push('The picture was centred on a transparent square.');
  return { blob: new Blob([bytes], { type: 'image/x-icon' }), notes };
}

/* ---------- TGA ---------- */
export async function tgaOptions(paint) {
  const ui = paint.ui, h = ui.h, v = { rle: !!paint.settings.get('rle', false) };
  const box = h('input', { type: 'checkbox', checked: v.rle, 'aria-label': 'RLE compression' });
  box.addEventListener('change', () => { v.rle = box.checked; });
  const body = h('div', { class: 'pt-tga-options' },
    h('div', { class: 'pt-row' }, h('label', { class: 'pt-check' }, box, h('span', { textContent: 'RLE compression' }))),
    h('p', { class: 'pt-hint', textContent: 'Pictures with transparency are saved with 32 bits per pixel, others with 24; RLE makes files smaller, but a few old programs cannot read it.' }));
  const r = await paint.dialog('TGA options', { body, buttons: [['Save', 'ok', { primary: true }], ['Cancel', 'cancel']] }).result;
  if (r !== 'ok') return null;
  paint.settings.set('rle', v.rle);
  return v;
}

export async function saveTga(paint, { canvas = null } = {}) {
  const o = await tgaOptions(paint);
  if (!o) return null;
  const C = await codec(), img = await flatPixels(paint, canvas);
  const parts = await paint.job('Saving TGA…', ({ signal, progress }) => C.tgaParts(img, { rle: o.rle, signal, onProgress: progress }));
  return { blob: new Blob(parts, { type: 'image/x-tga' }), notes: layersNote(paint, 'tga') };
}

export async function openTga(file, paint) {
  const C = await codec();
  const info = await C.readTgaInfo(file).catch(e => { throw e?.friendly ? e : paint.friendly('This TGA file is damaged or incomplete, so it cannot be opened.'); });
  let scale = 1;
  if (info.width * info.height > await paint.files.maxPixels() || Math.max(info.width, info.height) > 16384) {
    const s = await paint.files.offerSmaller(info.width, info.height);
    if (!s) return null;
    scale = s.k;
  }
  const r = await paint.job(`Opening ${file.name}…`, ({ signal, progress }) => C.readTga(file, { scale, signal, onProgress: progress }))
    .catch(e => { throw e?.name === 'AbortError' || e?.friendly ? e : paint.friendly('This TGA file could not be read.'); });
  return { doc: { width: r.width, height: r.height, resolution: 96, layers: [paint.createLayer(r.width, r.height, { name: 'Background', data: r.data })] }, notes: r.notes };
}

export default {
  id: 'files.ico-tga',
  name: 'ICO and TGA pictures',
  setup(paint) {
    paint.addFormat({ id: 'files.ico', name: 'Windows icon', ext: ['ico'], mime: 'image/x-icon', save: (p, o) => saveIco(p, o) });
    paint.addFormat({ id: 'files.tga', name: 'TGA picture', ext: ['tga'], mime: 'image/x-tga', open: (file, p) => openTga(file, p), save: (p, o) => saveTga(p, o) });
  },
};
