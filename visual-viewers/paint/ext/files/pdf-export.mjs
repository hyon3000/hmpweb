// PDF export (checklist 216). File > Save as > PDF document asks how to make the pages:
// - Pages: "One page: the picture as shown", or "One page per layer" (visible layers, each as it looks, with the layers clipped to
//   it; bottom layer first or top layer first).
// - Pictures: "JPEG (smaller file)" with a quality, or "Lossless (exact pixels)". Transparency is kept either way (a soft mask).
// - Page size: "Picture size at N dpi" (the picture's resolution when it has one, else 300), "A4" or "Letter" (the picture fitted
//   and centred with a half-inch margin, the page turned to suit the picture).
// The choices are remembered. Copy the selection to a file makes one page from the selection with the remembered choices.
// The pages are written by pdf-pages.mjs with HMP's own PDF writer; big pictures go in bands with a progress bar and Cancel.
let seq = 0;
const ORDER = [['bottom', 'Bottom layer first'], ['top', 'Top layer first']];
const DEFAULTS = { pages: 'flat', order: 'bottom', picture: 'jpeg', quality: 90, size: 'picture', dpi: 300 };
const clampDpi = v => Math.min(10000, Math.max(1, Math.round(+v || 300)));

// The resolution a page gets by default: the picture's own (Paint's 96 means "never set"), else the last one typed, else 300.
const startDpi = paint => { const r = Number(paint.doc?.resolution); return r > 0 && r !== 96 ? r : clampDpi(paint.settings.get('dpi', DEFAULTS.dpi)); };
const remembered = paint => {
  const s = paint.settings;
  return { pages: s.get('pages', DEFAULTS.pages) === 'layers' ? 'layers' : 'flat', order: s.get('order', DEFAULTS.order) === 'top' ? 'top' : 'bottom',
    picture: s.get('picture', DEFAULTS.picture) === 'lossless' ? 'lossless' : 'jpeg', quality: Math.min(100, Math.max(10, +s.get('quality', DEFAULTS.quality) || 90)),
    size: ['picture', 'a4', 'letter'].includes(s.get('size')) ? s.get('size') : DEFAULTS.size, dpi: startDpi(paint) };
};

/** Visible layers as pages: each is a layer with the layers clipped to it (as Paint draws them). Layers a feature draws without
 *  pixels of their own (adjustment layers) have no page. Returns { units: [[layer, ...clipped]], skipped }. */
export function pageUnits(paint) {
  const L = paint.layers, units = []; let skipped = 0;
  for (let i = 0; i < L.length; i++) {
    const l = L[i];
    if (l.clip && i > 0) continue;
    const unit = [l]; for (let j = i + 1; j < L.length && L[j].clip; j++) unit.push(L[j]);
    if (!l.visible || !(l.opacity > 0)) continue;
    const type = l.ext?.type ? paint.app?.ext?.layerType?.(l.ext.type) : null;
    if (type && type.pixels === false) { skipped++; continue; }
    units.push(unit);
  }
  return { units, skipped };
}

const fmtSize = (wPt, hPt) => `${(wPt / 72 * 2.54).toFixed(1)} × ${(hPt / 72 * 2.54).toFixed(1)} cm (${(wPt / 72).toFixed(2)} × ${(hPt / 72).toFixed(2)} in)`;

async function askOptions(paint, M, units) {
  const { h, numberField } = paint.ui, id = ++seq, o = remembered(paint), d = paint.doc;
  const radio = (group, value, label, on) => { const i = h('input', { type: 'radio', name: `pdfx-${group}-${id}`, value, 'aria-label': label }); i.checked = !!on; return i; };
  const opt = (input, text, ...more) => h('label', { class: 'pt-check' }, input, h('span', { textContent: text }), ...more);
  const row = (...k) => h('div', { class: 'pt-row' }, ...k), sub = text => h('div', { class: 'pt-sub', textContent: text });
  const n = units.length;
  const rFlat = radio('pages', 'flat', 'One page: the picture as shown', o.pages !== 'layers' || n < 1), rLayers = radio('pages', 'layers', 'One page per layer', o.pages === 'layers' && n > 0);
  rLayers.disabled = n < 1;
  const order = h('select', { 'aria-label': 'Page order' }, ORDER.map(([v, t]) => h('option', { value: v, textContent: t }))); order.value = o.order;
  const rJpeg = radio('pic', 'jpeg', 'JPEG (smaller file)', o.picture === 'jpeg'), rLossless = radio('pic', 'lossless', 'Lossless (exact pixels)', o.picture === 'lossless');
  const quality = numberField({ label: 'Quality', min: 10, max: 100, step: 1, value: o.quality, slider: true });
  const rPic = radio('size', 'picture', 'Picture size', o.size === 'picture'), rA4 = radio('size', 'a4', 'A4', o.size === 'a4'), rLetter = radio('size', 'letter', 'Letter', o.size === 'letter');
  const dpi = h('input', { type: 'number', min: 1, max: 10000, step: 1, value: String(o.dpi), class: 'pt-num', 'aria-label': 'Resolution', style: { width: '76px' } });
  const info = h('p', { class: 'pt-hint', role: 'status' });
  const orderRow = row(h('span', { class: 'pt-label', textContent: 'Page order' }), order); orderRow.style.paddingLeft = '22px';
  quality.style.paddingLeft = '22px';
  const sync = () => {
    order.disabled = !rLayers.checked; orderRow.style.opacity = rLayers.checked ? '' : '0.55';
    quality.hidden = !rJpeg.checked;
    const size = rA4.checked ? 'a4' : rLetter.checked ? 'letter' : 'picture', L = M.pageLayout(d.width, d.height, { size, dpi: clampDpi(dpi.value) });
    const pages = rLayers.checked ? n : 1;
    info.textContent = `Page: ${fmtSize(L.pageW, L.pageH)}. ${pages === 1 ? '1 page' : pages + ' pages'}.` +
      (size === 'picture' ? '' : ` The picture is fitted and centred (${Math.round(L.dpi)} dpi).`) + (L.capped ? ' The page is limited to 200 inches.' : '');
  };
  for (const el of [rFlat, rLayers, rJpeg, rLossless, rPic, rA4, rLetter]) el.addEventListener('change', sync);
  dpi.addEventListener('input', () => { if (!rPic.checked) { rPic.checked = true; } sync(); });
  dpi.addEventListener('focus', () => { if (!rPic.checked) { rPic.checked = true; sync(); } });
  sync();
  const body = h('div', { class: 'pt-pdfx' },
    sub('Pages'), row(opt(rFlat, 'One page: the picture as shown')), row(opt(rLayers, n === 1 ? 'One page per layer (1 visible layer)' : `One page per layer (${n} visible layers)`)), orderRow,
    sub('Pictures'), row(opt(rJpeg, 'JPEG (smaller file)')), quality, row(opt(rLossless, 'Lossless (exact pixels)')),
    sub('Page size'), row(opt(rPic, 'Picture size at', dpi, h('span', { textContent: 'dpi' }))), row(opt(rA4, 'A4')), row(opt(rLetter, 'Letter')),
    info);
  const r = await paint.dialog('Save as PDF', { body, buttons: [['Save', 'ok', { primary: true }], ['Cancel', 'cancel']] }).result;
  if (r !== 'ok') return null;
  const out = { pages: rLayers.checked ? 'layers' : 'flat', order: order.value === 'top' ? 'top' : 'bottom', picture: rLossless.checked ? 'lossless' : 'jpeg',
    quality: Math.min(100, Math.max(10, Math.round(quality.get()) || 90)), size: rA4.checked ? 'a4' : rLetter.checked ? 'letter' : 'picture', dpi: clampDpi(dpi.value) };
  const s = paint.settings;
  for (const k of ['pages', 'order', 'picture', 'quality', 'size']) s.set(k, out[k]);
  if (out.size === 'picture') s.set('dpi', out.dpi);
  return out;
}

// A picture source for pdf-pages.mjs: rows of what canvasOf(rect) draws (the picture as shown, or some of its layers).
const renderedSource = (W, H, draw) => ({
  width: W, height: H,
  async rows(y, n) { const c = draw({ x: 0, y, w: W, h: n }); try { return c.getContext('2d').getImageData(0, 0, W, n).data; } finally { c.width = 0; } },
});
const canvasSource = cv => ({ width: cv.width, height: cv.height, async rows(y, n) { return cv.getContext('2d').getImageData(0, y, cv.width, n).data; } });

// JPEG bytes of a source through the browser's canvas encoder, with the alpha kept apart for the soft mask. The JPEG gets the
// colours themselves (not mixed with black as a canvas would); fully transparent pixels become white, so the JPEG has no dark
// fringes on white paper. null when this browser cannot make a JPEG of it.
function jpegEncoder(paint, M) {
  return async (src, quality, { signal, tick }) => {
    if (typeof document === 'undefined' || typeof ImageData !== 'function') return null;
    const W = src.width, H = src.height, cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    try {
      const g = cv.getContext?.('2d', { alpha: false }); if (!g || typeof cv.toBlob !== 'function') return null;
      let alpha = null; const band = M.bandRows(W);
      for (let y = 0; y < H; y += band) {
        if (signal?.aborted) throw paint.abortError();
        const n = Math.min(band, H - y), got = await src.rows(y, n);
        const px = got instanceof Uint8ClampedArray && got.length === W * n * 4 ? got : new Uint8ClampedArray(got.subarray(0, W * n * 4)); // ours to change
        for (let i = 0, j = 3; i < W * n; i++, j += 4) {
          const a = px[j]; if (a === 255) continue;
          (alpha ||= new Uint8Array(W * H).fill(255))[y * W + i] = a;
          if (!a) { px[j - 3] = 255; px[j - 2] = 255; px[j - 1] = 255; }
          px[j] = 255;
        }
        g.putImageData(new ImageData(px, W, n), 0, y);
        tick(n);
      }
      const blob = await new Promise(res => cv.toBlob(res, 'image/jpeg', quality));
      if (!blob || blob.type !== 'image/jpeg') return null;
      return { bytes: new Uint8Array(await blob.arrayBuffer()), alpha };
    } finally { cv.width = 0; }
  };
}

async function savePdf(paint, { canvas = null } = {}) {
  const M = await import('./pdf-pages.mjs?v=b3a2ecc8');
  const { units, skipped } = canvas ? { units: [], skipped: 0 } : pageUnits(paint);
  const o = canvas ? { ...remembered(paint), pages: 'flat' } : await askOptions(paint, M, units);
  if (!o) return null;
  if (o.pages === 'layers' && !units.length) throw paint.friendly('There are no visible layers to put on pages. Show a layer, or choose "One page: the picture as shown".');
  const title = String(paint.fileName || '').replace(/\.[^.]+$/, '');
  return paint.job('Saving the PDF…', async ({ signal, progress }) => {
    const d = paint.doc, notes = [], pages = [];
    const layout = (w, hgt) => M.pageLayout(w, hgt, { size: o.size, dpi: o.dpi });
    if (canvas) pages.push({ source: canvasSource(canvas), layout: layout(canvas.width, canvas.height) });
    else if (o.pages === 'layers') {
      const list = o.order === 'top' ? units.slice().reverse() : units;
      for (const unit of list) pages.push({ source: renderedSource(d.width, d.height, r => paint.renderCanvas(r, { layers: unit })), layout: layout(d.width, d.height) });
      notes.push(`${list.length === 1 ? 'One page' : list.length + ' pages'}, one for each visible layer (${o.order === 'top' ? 'top' : 'bottom'} layer first).`);
      if (skipped) notes.push('Adjustment layers have no page of their own.');
    } else pages.push({ source: renderedSource(d.width, d.height, r => paint.renderCanvas(r)), layout: layout(d.width, d.height) });
    const r = await M.writePicturePdf({ pages, picture: o.picture, quality: o.quality / 100, title, encodeJpeg: jpegEncoder(paint, M), signal, progress });
    return { blob: r.blob, notes: [...notes, ...r.notes] };
  });
}

export default {
  id: 'files.pdf-export',
  name: 'PDF export',
  setup(paint) {
    paint.addFormat({ id: 'files.pdf-save', name: 'PDF document', ext: ['pdf'], mime: 'application/pdf', save: (p, o) => savePdf(p, o || {}) });
  },
};
