// Paint feature: OpenEXR pictures (.exr), checklist 218 and the 32-bit part of 99.
// Open: the file is read in a worker (progress and Cancel) into 32-bit linear light; then the HDR toning window (like
// Photoshop's 32 to 8 bit conversion: method, exposure, gamma, Auto, live preview) makes the 8-bit picture. Files with
// nothing brighter than white and nothing below black open at once, exactly. Very big files open as a smaller copy.
// Save: an options window (bit depth 16-bit Half / 32-bit Float, compression ZIP / None, like Photoshop and GIMP), then
// the worker writes linear light from the picture's sRGB colours, so opening the file gives the same pixels back.
// The codec is exr-codec.mjs (pure, also used on the page when no worker can run); tone mapping is colour/tonemap.mjs.
import { flatPixels, layersNote } from './exr-flat.mjs?v=af4a7033';

const WORKER = new URL('./exr-worker.mjs?v=5a96a26f', import.meta.url);
const codec = () => import('./exr-codec.mjs?v=6b549d77');
const DAMAGED = 'This EXR file is damaged or incomplete, so it cannot be opened.';

// friendly words for any error (the codec's own errors already have them)
function friendlyError(paint, e, fallback) {
  if (e?.name === 'AbortError' || e?.friendly || e?.hmpFriendly) return e;
  if (e instanceof RangeError || /memory|allocation/i.test(String(e?.message))) return paint.friendly('This EXR picture is too big for the memory of this device.');
  return paint.friendly(fallback);
}

// reads the file in the worker (the page reads it when no worker can run here)
async function readHdr(paint, file, scale, signal, progress) {
  const C = await codec();
  const r = await paint.runInWorker(WORKER, { op: 'read', file, scale }, {
    signal, progress, keepErrors: true,
    fallback: () => C.readExr(file, { scale, signal, onProgress: progress, yieldEvery: 8 }), // block by block: a big file is never read whole
  });
  if (r?.error) throw r.friendly ? paint.friendly(r.error) : new Error(r.error);
  return r;
}

export async function openExr(file, paint) {
  const C = await codec();
  let info;
  try { info = await C.readExrInfo(file); } catch (e) { throw friendlyError(paint, e, DAMAGED); }
  let scale = 1;
  const max = await paint.files.maxPixels();
  if (info.width * info.height > max || Math.max(info.width, info.height) > 16384) {
    const s = await paint.files.offerSmaller(info.width, info.height);
    if (!s) return null;
    scale = s.k;
  }
  let hdr;
  try { hdr = await paint.job(`Opening ${file.name}…`, ({ signal, progress }) => readHdr(paint, file, scale, signal, progress)); }
  catch (e) { throw friendlyError(paint, e, DAMAGED); }
  const { toneMapDialog } = await import('../colour/tonemap.mjs?v=0c848f2b');
  const img = await toneMapDialog(paint, hdr, { title: 'HDR toning', fileName: file.name });
  if (!img) return null;
  const layer = paint.createLayer(img.width, img.height, { name: hdr.info?.layer || 'Background', data: img.data, x: hdr.x || 0, y: hdr.y || 0 });
  return {
    doc: { width: hdr.canvasWidth || img.width, height: hdr.canvasHeight || img.height, resolution: hdr.info?.resolution || 96, layers: [layer] },
    notes: hdr.notes || [],
  };
}

// The EXR options window: bit depth and compression (kept for next time only when Save is pressed). Null when cancelled.
export async function exrOptions(paint) {
  const ui = paint.ui, h = ui.h;
  const v = { type: paint.settings.get('pixelType', 'half'), compression: paint.settings.get('compression', 'zip') };
  if (v.type !== 'float') v.type = 'half';
  if (v.compression !== 'none') v.compression = 'zip';
  const select = (label, key, choices) => {
    const s = h('select', { 'aria-label': label }, choices.map(([value, name]) => h('option', { value, textContent: name })));
    s.value = v[key];
    s.addEventListener('change', () => { v[key] = s.value; });
    return h('label', { class: 'pt-field' }, h('span', { class: 'pt-label', textContent: label }), s);
  };
  const body = h('div', { class: 'pt-exr-options' },
    select('Bit depth', 'type', [['half', '16-bit (Half)'], ['float', '32-bit (Float)']]),
    select('Compression', 'compression', [['zip', 'ZIP'], ['none', 'None']]),
    h('p', { class: 'pt-hint', textContent: 'EXR keeps colours as linear light; 16-bit Half is the usual choice and keeps every colour of this picture exactly.' }));
  const r = await paint.dialog('EXR options', { body, buttons: [['Save', 'ok', { primary: true }], ['Cancel', 'cancel']] }).result;
  if (r !== 'ok') return null;
  paint.settings.set('pixelType', v.type);
  paint.settings.set('compression', v.compression);
  return v;
}

export async function saveExr(paint, { canvas = null } = {}) {
  const o = await exrOptions(paint);
  if (!o) return null;
  const img = await flatPixels(paint, canvas);
  const C = await codec();
  const resolution = paint.doc?.resolution || 0;
  const bytes = await paint.job('Saving EXR…', async ({ signal, progress }) => {
    const copy = new Uint8ClampedArray(img.data); // the worker owns the copy; the page keeps the picture for the fallback
    const r = await paint.runInWorker(WORKER, { op: 'write', width: img.width, height: img.height, data: copy, type: o.type, compression: o.compression, resolution }, {
      transfer: [copy.buffer], signal, progress, keepErrors: true,
      fallback: async () => ({ bytes: await C.writeExr(img, { type: o.type, compression: o.compression, resolution, signal, onProgress: progress }) }),
    });
    if (r?.error) throw r.friendly ? paint.friendly(r.error) : new Error(r.error);
    return r.bytes;
  }).catch(e => { throw friendlyError(paint, e, 'The EXR file could not be made. Try PNG.'); });
  return { blob: new Blob([bytes], { type: 'image/x-exr' }), notes: layersNote(paint, 'exr') };
}

export default {
  id: 'files.exr',
  name: 'OpenEXR pictures',
  setup(paint) {
    paint.addFormat({
      id: 'files.exr', name: 'OpenEXR picture (32-bit)', ext: ['exr'], mime: 'image/x-exr',
      open: (file, p) => openExr(file, p),
      save: (p, o) => saveExr(p, o),
    });
  },
};
