// Paint: AVIF and HEIC pictures (checklist 211).
// Open (.avif, .heic, .heif): the browser's own decoder first (Paint's built-in readers). When the browser can't, HMP's own
// decoders run in a worker with a progress bar and Cancel: libavif + libaom for AVIF, libhevc (Ittiam / Android) for HEIC,
// compiled to WebAssembly in visual-viewers/vendor/libavif and visual-viewers/vendor/libhevc (BSD-2-Clause, Apache-2.0; no
// LGPL code: libheif and libde265 are not used). Colours become sRGB through the file's profile (colour/cms.mjs); HDR pictures
// (PQ, HLG) go through the HDR toning window. When nothing can decode a HEIC photo, one sentence says what to do.
// Save (.avif): the AVIF options window (Quality, Lossless, Encoder speed, Keep transparency), then libavif + libaom in the
// worker, 8-bit sRGB, with a progress bar and Cancel. When AVIF can't be made here, a PNG is saved and a sentence says so.
// Two formats: one that only opens (avif, heic, heif) and one that only saves (avif), so a HEIC photo is never written as AVIF
// bytes under a .heic name (Save then asks for a type, as for any type Paint can't write).
export const DEFAULTS = Object.freeze({ quality: 80, speed: 'balanced', lossless: false, keepAlpha: true });
// Encoder speed (GIMP's names), with libaom's speed: 6 is 10x faster than 4 for a file about 2% bigger
export const SPEEDS = Object.freeze([['slow', 'Slow (smallest file)', 4], ['balanced', 'Balanced', 6], ['fast', 'Fast', 8]]);
export const speedValue = id => (SPEEDS.find(s => s[0] === id) || SPEEDS[1])[2];
export const HEIC_NOTE = "This HEIC photo can't be opened in this browser. Open it in Safari, or set the iPhone camera to Most Compatible to take JPEG photos.";
// Switches for tests (also reachable as the feature's .switches through Paint's feature list): browser false skips the
// browser's own decoder, worker false runs the codecs on the page, codecs false acts as if HMP's codecs could not run here.
export const switches = { browser: true, worker: true, codecs: true };
const workerUrl = () => new URL('./avif-worker.mjs?v=c6c0798f', import.meta.url);
const extOf = name => (String(name || '').match(/\.([^.]+)$/)?.[1] || '').toLowerCase();

export default {
  id: 'files.avif-heic',
  name: 'AVIF and HEIC',
  switches,
  setup(paint) {
    paint.addFormat({ id: 'files.avif-heic', name: 'AVIF or HEIC picture', ext: ['avif', 'heic', 'heif'], mime: 'image/avif', open: file => openPicture(paint, file) });
    paint.addFormat({ id: 'files.avif', name: 'AVIF picture', ext: ['avif'], mime: 'image/avif', save: (p, o) => savePicture(paint, o) });
  },
};

/* ---------- open ---------- */
export async function openPicture(paint, file) {
  if (switches.browser) {
    try { return await paint.files.decode(file, { builtin: true }); } // null: the person cancelled (e.g. a very big picture)
    catch (e) { if (e?.name === 'AbortError') return null; } // the browser can't: HMP's own decoders below
  }
  const ext = extOf(file.name), C = await import('./avif-codec.mjs?v=b79c92bc');
  const bytes = new Uint8Array(await file.arrayBuffer());
  const info = C.probe(bytes);
  if (!info.kind) throw openFailure(paint, { reason: 'not-heif' }, ext);
  if (info.error) throw openFailure(paint, { reason: 'damaged', container: true, codec: info.codec }, ext);
  if (!switches.codecs) throw openFailure(paint, { reason: 'unavailable', codec: info.codec }, ext);
  let k = 1;
  if (info.width && info.height) {
    if (info.width * info.height > C.LIMIT_PIXELS) throw openFailure(paint, { reason: 'memory' }, ext);
    if (info.width * info.height > await paint.files.maxPixels() || Math.max(info.width, info.height) > 16384) {
      const s = await paint.files.offerSmaller(info.width, info.height);
      if (!s) return null;
      k = s.k;
    }
  }
  let out;
  try {
    out = await paint.job(`Opening ${file.name}…`, async ({ signal, progress }) => {
      const page = () => decodeOnPage(file, C, signal, progress);
      const r = switches.worker ? await paint.runInWorker(workerUrl(), { op: 'decode', bytes }, { transfer: [bytes.buffer], signal, progress, fallback: page, keepErrors: true }) : await page();
      if (r.error) throw Object.assign(new Error(r.error), { why: { ...r.why, codec: r.why?.codec || info.codec } });
      return r.result;
    });
  } catch (e) {
    if (e?.name === 'AbortError') { paint.toast('Stopped. Nothing was opened.'); return null; }
    throw openFailure(paint, e?.why || { reason: 'damaged', codec: info.codec }, ext);
  }
  let { img, hdr, notes = [] } = out;
  if (hdr) { // PQ / HLG: Paint's HDR toning window (as for 32-bit files), on a smaller copy when one was asked for
    const T = await import('../colour/tonemap.mjs?v=0c848f2b');
    if (k < 1) hdr = T.shrinkHdr(hdr, Math.max(1, Math.round(hdr.width * k)), Math.max(1, Math.round(hdr.height * k)));
    img = await T.toneMapDialog(paint, hdr, { title: 'HDR toning', fileName: file.name });
    if (!img) return null;
  } else if (k < 1) {
    const { resize } = await import('../../paint-geom.mjs?v=30277c2e');
    img = await resize(img, Math.max(1, Math.round(img.width * k)), Math.max(1, Math.round(img.height * k)));
  }
  if (!notes.length) return { img };
  return { doc: { width: img.width, height: img.height, resolution: 96, layers: [paint.createLayer(img.width, img.height, { name: 'Background', data: img.data })] }, notes };
}
async function decodeOnPage(file, C, signal, progress) { // no worker here: the same work on the page (the bytes went to the worker, so read them again)
  const bytes = new Uint8Array(await file.arrayBuffer());
  try { return { result: await C.decodeForPaint(bytes, { progress, signal }) }; } catch (e) {
    if (e?.name === 'AbortError') throw e;
    return { error: String(e?.message || e), why: { reason: e?.reason || '', container: !!e?.container, codec: e?.codec || '' } };
  }
}
// One sentence for a picture that can't be opened. why: { reason, container, codec } (see avif-codec.mjs)
export function openFailure(paint, why = {}, ext = '') {
  const heic = why.codec ? why.codec === 'hevc' : ext !== 'avif', say = m => paint.friendly(m);
  if (why.reason === 'memory') return say('This picture is too big to open here.');
  if (why.reason === 'not-heif') return say(ext === 'avif' ? 'This file is damaged, or it is not an AVIF picture.' : 'This file is damaged, or it is not a HEIC photo.');
  if (heic) return say(why.container ? "This HEIC photo is damaged, so Paint can't open it." : HEIC_NOTE);
  if (why.reason === 'unavailable') return say("This AVIF picture can't be opened in this browser. A newer Chrome, Firefox or Safari can open it.");
  if (why.reason === 'unsupported') return say("This picture uses a kind of compression that Paint can't read.");
  return say("This AVIF picture is damaged, so Paint can't open it.");
}

/* ---------- save ---------- */
export async function savePicture(paint, { canvas = null } = {}) {
  const [C, W] = await Promise.all([import('./avif-codec.mjs?v=b79c92bc'), import('./avif-wasm.mjs?v=d03abbb2')]);
  if (!switches.codecs || !W.canRunAvif()) return pngInstead(paint, canvas, "This browser can't make AVIF files, so a PNG file was made instead.");
  const o = await askOptions(paint);
  if (!o) return null;
  const notes = !canvas && paint.layers.length > 1 ? ['AVIF keeps one flat picture. To keep the layers, also save as PSD or ORA.'] : [];
  const picture = () => { // the picture as shown (or the given part), on white when transparency is not kept
    const img = canvas ? { width: canvas.width, height: canvas.height, data: canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data } : paint.renderImage();
    if (!o.keepAlpha) onWhite(img.data);
    return img;
  };
  try {
    const file = await paint.job('Saving as AVIF…', async ({ signal, progress }) => {
      const img = picture(), options = { ...optionsFor(o), transparent: C.hasTransparency(img.data) };
      const page = () => encodeOnPage(C, img.data.byteLength ? img : picture(), options, progress);
      const r = switches.worker ? await paint.runInWorker(workerUrl(), { op: 'encode', rgba: img.data, width: img.width, height: img.height, options }, { transfer: [img.data.buffer], signal, progress, fallback: page, keepErrors: true }) : await page();
      if (r.error) throw Object.assign(new Error(r.error), { why: r.why });
      return r.file;
    });
    return { blob: new Blob([file], { type: 'image/avif' }), notes };
  } catch (e) {
    if (e?.name === 'AbortError') { paint.toast('Stopped. Nothing was saved.'); return null; }
    // never just fail: the same picture as PNG, and one sentence why
    return pngInstead(paint, canvas, e?.why?.reason === 'memory' ? 'This picture is too big to save as AVIF here, so a PNG file was made instead.' : 'The AVIF file could not be made here, so a PNG file was made instead.');
  }
}
// The options window's answers -> encodeAvif's options
export const optionsFor = o => ({ quality: clampQuality(o.quality), speed: speedValue(o.speed), lossless: !!o.lossless, keepAlpha: o.keepAlpha !== false });
export const clampQuality = q => (q === '' || q == null || !Number.isFinite(+q)) ? DEFAULTS.quality : Math.max(0, Math.min(100, Math.round(+q)));
async function encodeOnPage(C, img, options, progress) {
  try { return { file: await C.encodeAvif(img.data, img.width, img.height, options, { progress }) }; } catch (e) { return { error: String(e?.message || e), why: { reason: e?.reason || '' } }; }
}
function onWhite(d) { for (let i = 0; i < d.length; i += 4) { const a = d[i + 3]; if (a === 255) continue; const k = a / 255; d[i] = d[i] * k + 255 * (1 - k); d[i + 1] = d[i + 1] * k + 255 * (1 - k); d[i + 2] = d[i + 2] * k + 255 * (1 - k); d[i + 3] = 255; } }
async function pngInstead(paint, canvas, sentence) {
  const r = await paint.files.encode('png', { canvas, builtin: true });
  return { blob: r.blob, notes: [...(r.notes || []), sentence], ext: 'png' };
}

// The AVIF options window (names as in GIMP's AVIF export). Settings are kept only when Save is pressed.
async function askOptions(paint) {
  const ui = paint.ui, h = ui.h, s = paint.settings;
  const saved = s.get('speed', DEFAULTS.speed);
  const v = { quality: clampQuality(s.get('quality', DEFAULTS.quality)), lossless: !!s.get('lossless', DEFAULTS.lossless), speed: SPEEDS.some(x => x[0] === saved) ? saved : DEFAULTS.speed, keepAlpha: s.get('keepAlpha', DEFAULTS.keepAlpha) !== false };
  const quality = ui.numberField({ label: 'Quality', min: 0, max: 100, step: 1, value: v.quality });
  const lossless = h('input', { type: 'checkbox', checked: v.lossless, 'aria-label': 'Lossless' });
  const speed = h('select', { 'aria-label': 'Encoder speed' }, SPEEDS.map(([id, name]) => h('option', { value: id, textContent: name })));
  speed.value = v.speed;
  const alpha = h('input', { type: 'checkbox', checked: v.keepAlpha, 'aria-label': 'Keep transparency' });
  const hint = ui.hint('');
  const sync = () => {
    for (const i of quality.querySelectorAll('input')) i.disabled = lossless.checked;
    hint.textContent = lossless.checked ? 'Lossless keeps every pixel exactly, so the file is much bigger.'
      : speed.value === 'slow' ? 'Slow makes the file a little smaller but takes much longer.'
        : 'Higher quality keeps more detail and makes a bigger file.';
  };
  lossless.addEventListener('change', sync); speed.addEventListener('change', sync); sync();
  const body = h('div', { class: 'pt-params pt-avif' },
    quality,
    h('label', { class: 'pt-field pt-check' }, lossless, h('span', { textContent: 'Lossless' })),
    h('label', { class: 'pt-field' }, h('span', { class: 'pt-label', textContent: 'Encoder speed' }), speed),
    h('label', { class: 'pt-field pt-check' }, alpha, h('span', { textContent: 'Keep transparency' })),
    hint);
  const r = await paint.dialog('AVIF options', { body, buttons: [['Save', 'ok', { primary: true }], ['Cancel', 'cancel']] }).result;
  if (r !== 'ok') return null;
  const out = { quality: clampQuality(quality.input.value), lossless: lossless.checked, speed: speed.value, keepAlpha: alpha.checked };
  for (const [key, value] of Object.entries(out)) s.set(key, value);
  return out;
}
