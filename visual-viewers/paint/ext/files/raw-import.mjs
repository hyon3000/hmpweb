// Camera raw import on the page. The work runs in raw-worker.mjs (raw-ops.mjs here on the page when no worker can start).
//   openRawFile(paint, file) -> { doc, notes } | null (cancelled)
//   - a DNG Paint can decode opens through a small Camera Raw window (white balance, exposure, a preview), then develops in
//     the worker with a progress bar and Cancel; very big photos open smaller (fitted to this device's memory), with a note
//   - any other raw photo (and a DNG whose raw data Paint cannot decode) opens the camera's own preview, with a one-sentence
//     note on how to get the full raw data
//   - a file with neither: a friendly message
// Loaded on first use by camera-raw.mjs.
import { rawOp, makeState } from './raw-ops.mjs?v=3f3ae22c';
import { fitSize, baseName } from '../../paint-files.mjs?v=6e038783';
import { orient } from './orient.mjs?v=4e3a6c4e';

const WORKER = new URL('./raw-worker.mjs?v=8db4adad', import.meta.url);
export const WB_CHOICES = [['as-shot', 'As shot'], ['auto', 'Auto'], ['daylight', 'Daylight'], ['cloudy', 'Cloudy'], ['shade', 'Shade'], ['tungsten', 'Tungsten'], ['fluorescent', 'Fluorescent'], ['flash', 'Flash']];
export const NO_PREVIEW = "This raw photo can't be opened here: it has no picture Paint can read. Convert it to DNG with the free Adobe DNG Converter, then open the DNG.";
const CANCELLED = Symbol('cancelled');
const PREVIEW_SIDE = 720;

// the shared orientation helper (orient.mjs), also exported from here for the tests
export { orient };
const makeDoc = (paint, img) => ({ width: img.width, height: img.height, resolution: 96, layers: [paint.createLayer(img.width, img.height, { name: 'Background', data: img.data instanceof Uint8ClampedArray ? img.data : new Uint8ClampedArray(img.data.buffer || img.data) })] });
const size = (w, h) => `${w.toLocaleString('en')} × ${h.toLocaleString('en')}`;

export async function openRawFile(paint, file) {
  const page = makeState(), token = 'raw-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
  let alive = false; // the worker (or the page) holds this file's session
  // the page's answers look like the worker's: an error comes back as { error, unsupported }, a Cancel stays an AbortError
  const onPage = msg => o => rawOp(page, msg, { onProgress: o.progress, signal: o.signal }).catch(e => { if (e?.name === 'AbortError') throw e; return { error: String(e?.message || e), unsupported: e?.unsupported || null }; });
  const run = (msg, o = {}) => paint.runInWorker(WORKER, msg, { signal: o.signal || null, progress: o.progress || null, fallback: () => onPage(msg)(o), keepErrors: true }); // (an { error } answer means: try the next way)
  // a job on the session; a worker stopped by a Cancel lost it, so the file is opened there again first
  const call = async (msg, o) => {
    let r = await run(msg, o);
    if (r?.error === 'nocache') { const again = await run({ op: 'open', file, token }, o); alive = again?.kind === 'dng'; r = alive ? await run(msg, o) : { error: 'gone' }; }
    return r;
  };
  const job = async (title, work) => { try { return await paint.job(title, work); } catch (e) { if (e?.name === 'AbortError') { alive = false; return CANCELLED; } throw e; } };

  const opened = await job(`Reading ${file.name}…`, ({ signal, progress }) => run({ op: 'open', file, token }, { signal, progress }));
  if (opened === CANCELLED) return null;
  try {
    if (opened?.kind === 'dng') {
      alive = true;
      const r = await openDng(paint, file, opened.info, call, job, token);
      if (!r?.fallback) return r;
      // the raw data could not be decoded after all: the preview stored in the DNG
      const p = await job(`Reading ${file.name}…`, ({ signal }) => run({ op: 'previews', file }, { signal }));
      if (p === CANCELLED) return null;
      const pv = await openPreview(paint, file, p?.previews || [], run, r.reason || 'its raw data could not be read');
      if (pv !== undefined) return pv;
    } else if (opened?.previews?.length) {
      const pv = await openPreview(paint, file, opened.previews, run, opened.reason);
      if (pv !== undefined) return pv;
    }
  } finally {
    page.session = null;
    if (alive) run({ op: 'close', token }).catch(() => {});
  }
  if (opened?.error) throw paint.friendly(`Paint can't open "${file.name}": the file looks damaged.`);
  throw paint.friendly(NO_PREVIEW);
}

// A DNG Paint decodes: { doc, notes }, null (cancelled) or { fallback: true, reason }
async function openDng(paint, file, info, call, job, token) {
  const fit = fitSize(info.width, info.height);
  let opts = { wb: 'as-shot', ev: 0 };
  if (typeof window !== 'undefined' && typeof document !== 'undefined' && document.body) {
    opts = await importWindow(paint, file, info, fit, call, token);
    if (!opts) return null;
  }
  const r = await job(`Developing ${file.name}…`, ({ signal, progress }) => call({ op: 'render', token, opts: { ...opts, k: fit.k } }, { signal, progress }));
  if (r === CANCELLED) return null;
  if (!r || r.error || !r.data) return { fallback: true, reason: r?.unsupported || null };
  const notes = [...(r.notes || [])];
  if (r.width * r.height < info.width * info.height) notes.push(`The photo was opened at ${size(r.width, r.height)} pixels so it fits in memory; the camera recorded ${size(info.width, info.height)}.`);
  return { doc: makeDoc(paint, r), notes };
}

// The Camera Raw window: { wb, ev } or null (Cancel)
async function importWindow(paint, file, info, fit, call, token) {
  const { ui } = paint, h = ui.h, opts = { wb: 'as-shot', ev: 0 };
  const k = Math.min(1, PREVIEW_SIDE / Math.max(info.width, info.height));
  const canvas = h('canvas', { width: Math.max(1, Math.round(info.width * k)), height: Math.max(1, Math.round(info.height * k)), 'aria-label': 'Preview', style: { display: 'block', maxWidth: '100%', maxHeight: '44vh', margin: '0 auto 6px', background: '#808080' } });
  const status = ui.hint('Making the preview…'), white = ui.hint(info.colour ? `As shot: ${info.temp.toLocaleString('en')} K, tint ${info.tint > 0 ? '+' : ''}${info.tint}` : '');
  let refresh = () => {};
  const wbField = ui.choice({ label: 'White balance', choices: WB_CHOICES, default: 'as-shot', onChange: v => { opts.wb = v; refresh(); } });
  const evField = ui.number({ label: 'Exposure', min: -4, max: 4, step: 0.1, default: 0, unit: 'EV', onChange: v => { opts.ev = Number.isFinite(v) ? Math.max(-4, Math.min(4, v)) : 0; refresh(); } });
  if (!info.colour) wbField.hidden = true;
  const body = h('div', { class: 'pt-rawimport' }, canvas, h('p', { class: 'pt-msg' }, status), wbField, h('p', { class: 'pt-msg' }, white), evField,
    h('p', { class: 'pt-msg' }, ui.hint(`Size: ${size(fit.w, fit.h)} pixels${fit.k < 1 ? ' (made smaller to fit in memory)' : ''}.`)));
  let busy = false, again = false, open = true;
  const stop = new AbortController(); // a preview still being made when the window closes is stopped (Open does not need it)
  const fail = () => { if (open) status.textContent = 'The preview is not available, but Open still works.'; };
  refresh = async () => { // one preview at a time; changes made meanwhile are drawn right after
    if (busy) { again = true; return; }
    busy = true;
    try {
      do {
        again = false;
        const r = await call({ op: 'preview', token, opts: { ...opts, maxSide: PREVIEW_SIDE } }, { signal: stop.signal });
        if (!open) return;
        if (!r || r.error || !r.data) { fail(); continue; }
        canvas.width = r.width; canvas.height = r.height;
        canvas.getContext('2d').putImageData(new ImageData(r.data instanceof Uint8ClampedArray ? r.data : new Uint8ClampedArray(r.data), r.width, r.height), 0, 0);
        status.textContent = '';
        if (info.colour && r.wb) white.textContent = `${opts.wb === 'as-shot' ? 'As shot' : 'Now'}: ${r.wb.temp.toLocaleString('en')} K, tint ${r.wb.tint > 0 ? '+' : ''}${r.wb.tint}`;
      } while (again && open);
    } catch { fail(); } finally { busy = false; }
  };
  const d = paint.dialog('Camera Raw', { body, buttons: [['Open', 'ok', { primary: true }], ['Cancel', 'cancel']], onOpen: () => { refresh(); } });
  const res = await d.result;
  open = false; canvas.width = 0; canvas.height = 0; stop.abort();
  return res === 'ok' ? { ...opts } : null;
}

// The camera's preview: { doc, notes }, null (cancelled) or undefined (none could be read)
async function openPreview(paint, file, previews, run, reason) {
  for (const pv of previews) { // largest first; the next one when one cannot be read
    const img = await previewImage(paint, file, pv, run);
    if (img === CANCELLED) return null;
    if (!img) continue;
    const pic = orient(img, pv.orient);
    const s = size(pic.width, pic.height);
    const note = reason
      ? `Paint can't decode the raw data of this DNG (${reason}), so it opened the preview stored in the file (${s} pixels).`
      : `Paint opened the camera's own preview of this raw photo (${s} pixels); for the full raw data, convert it to DNG with the free Adobe DNG Converter.`;
    return { doc: makeDoc(paint, pic), notes: [note] };
  }
  return undefined;
}
async function previewImage(paint, file, pv, run) {
  if (pv.kind === 'rgb') { const r = await run({ op: 'rgb', file, preview: pv }); return r && !r.error && r.data ? r : null; }
  // the JPEG without its EXIF block, so no browser turns it on its own (the orientation is applied once, afterwards)
  const parts = []; let at = 0;
  for (const [s, e] of pv.exif || []) { parts.push(file.slice(pv.offset + at, pv.offset + s)); at = e; }
  parts.push(file.slice(pv.offset + at, pv.offset + pv.length));
  let r = null, failed = false;
  try { r = await paint.files.decode(new File(parts, baseName(file.name) + '.jpg', { type: 'image/jpeg' }), { builtin: true }); } catch { failed = true; }
  if (!failed) {
    if (!r) return CANCELLED; // the person said no to a smaller copy of a very big preview
    const l = r.doc?.layers;
    const img = r.img || (l && l.length === 1 && l[0].x === 0 && l[0].y === 0 ? { width: l[0].width, height: l[0].height, data: l[0].data } : null);
    if (img) return img;
  }
  const d = await run({ op: 'jpeg', file, preview: pv }).catch(() => null); // UTIF's decoder: also where the browser's cannot
  return d && !d.error && d.data ? d : null;
}
