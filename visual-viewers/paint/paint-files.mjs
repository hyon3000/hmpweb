// Paint: files. Opening any picture HMP can read (the browser's decoders, then HMP's own raster readers, layered PSD / ORA /
// XCF through the io library, or the picture already open in HMP's viewer), saving (PNG, JPEG, WebP, BMP, GIF, TIFF, and
// layered PSD / ORA), the clipboard and printing. Very big pictures open as a smaller copy so memory never runs out.
import { createLayer, fromContract, toContract } from './paint-doc.mjs?v=87b894ff';
import { resize } from './paint-geom.mjs?v=30277c2e';
import { composite } from './paint-view.mjs?v=559e5be6';
import { h, openDialog } from './paint-ui.mjs?v=ff480f9c';

const friendly = m => Object.assign(new Error(m), { friendly: true });
export const extOf = name => (/\.([a-z0-9]+)$/i.exec(name || '') || [])[1]?.toLowerCase() || '';
export const baseName = name => String(name || 'Untitled').replace(/\.[^.]+$/, '') || 'Untitled';
let ioModule = null, ioTried = null;
export async function loadIo() { if (ioModule) return ioModule; ioTried ||= import('./io/index.mjs?v=2cdeeeff').then(m => (ioModule = m), () => null); return ioTried; }

// The most pixels one picture may have on this device.
export function maxPixels() {
  const mem = navigator.deviceMemory, ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Macintosh/.test(navigator.userAgent));
  if (ios) return 16e6;
  if (mem && mem <= 2) return 8e6;
  if (mem && mem <= 4) return 16e6;
  if (mem && mem >= 8) return 48e6;
  return 32e6;
}
export const fitSize = (w, h, cap = maxPixels()) => { const k = Math.min(1, Math.sqrt(cap / (w * h)), 16384 / Math.max(w, h)); return { w: Math.max(1, Math.floor(w * k)), h: Math.max(1, Math.floor(h * k)), k }; };

// Asks before opening a smaller copy of a very big picture. Resolves with the smaller size, or null.
export async function offerSmaller(app, W, H) {
  const s = fitSize(W, H);
  const r = await openDialog(app, 'Very big picture', {
    body: h('p', { class: 'pt-msg', textContent: `This picture is very big (${W.toLocaleString()} × ${H.toLocaleString()} pixels). Paint will open a smaller copy (${s.w.toLocaleString()} × ${s.h.toLocaleString()}) so it fits in memory. The original file is not changed.` }),
    buttons: [['Open smaller copy', 'ok', { primary: true }], ['Cancel', 'cancel']],
  }).result;
  return r === 'ok' ? s : null;
}

const canvasOf = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
export const imageOfCanvas = c => ({ width: c.width, height: c.height, data: c.getContext('2d').getImageData(0, 0, c.width, c.height).data });

// Decodes a picture file into { doc } (layered) or { img } (one picture); null when the person cancelled.
// Throws a friendly error when nothing can read it. A feature's format for the file's extension reads it first
// (builtin: true skips the features, so a feature can hand a file on to Paint's own readers).
export async function decodeFile(app, file, { builtin = false } = {}) {
  const ext = extOf(file.name);
  const own = !builtin && app.ext?.format(ext, 'open');
  if (own) return own.open(file);
  const io = await loadIo();
  if (io?.formats && io.formats().read.includes(ext)) {
    let d = null;
    try { d = await io.readLayered(file, ext); } catch (e) { if (e?.friendly && ext !== 'psd') throw e; d = null; }
    if (d) {
      let doc = fromContract(d);
      if (doc.width * doc.height > maxPixels()) { const s = await offerSmaller(app, doc.width, doc.height); if (!s) return null; doc = scaleDoc(doc, s.k); }
      return { doc, notes: d.notes || [] };
    }
  }
  let bmp = null; // the browser's own decoders
  try { bmp = await createImageBitmap(file); } catch { bmp = null; }
  if (bmp) {
    let W = bmp.width, H = bmp.height;
    if (W * H > maxPixels() || Math.max(W, H) > 16384) {
      const s = await offerSmaller(app, W, H); if (!s) { bmp.close?.(); return null; }
      try { const small = await createImageBitmap(file, { resizeWidth: s.w, resizeHeight: s.h, resizeQuality: 'high' }); bmp.close?.(); bmp = small; } catch { /* drawn smaller below */ }
      W = s.w; H = s.h;
    }
    const c = canvasOf(W, H); c.getContext('2d').drawImage(bmp, 0, 0, W, H); bmp.close?.();
    return { img: imageOfCanvas(c) };
  }
  const url = URL.createObjectURL(file); // SVG and a few others load only through <img>
  try {
    const im = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('img')); i.src = url; });
    let W = im.naturalWidth || 800, H = im.naturalHeight || 600;
    if (W * H > maxPixels()) { const s = fitSize(W, H); W = s.w; H = s.h; }
    const c = canvasOf(W, H); c.getContext('2d').drawImage(im, 0, 0, W, H);
    return { img: imageOfCanvas(c) };
  } catch { /* next */ } finally { setTimeout(() => URL.revokeObjectURL(url), 2000); }
  const C = globalThis.HMPConvertImg; // HMP's own raster readers (TIFF, PSD, BMP, big PNG)
  if (C?.openSource) {
    let src = null; try { src = await C.openSource(file); } catch { src = null; }
    const page = src ? await src.open(0).catch(() => null) : null;
    if (page) {
      try {
        let k = 1; const W = page.width, H = page.height;
        if (W * H > maxPixels()) { const s = await offerSmaller(app, W, H); if (!s) return null; k = s.k; }
        return { img: await readRows(page, W, H, k) };
      } finally { try { page.close?.(); } catch { /* fine */ } }
    }
  }
  throw friendly("Paint can't read this picture. Open it in HMP first (File > Open), then choose File > Tools > Paint to edit what you see.");
}
async function readRows(page, W, H, k) { // rows of a raster page into one picture, made smaller by k on the way
  const w = Math.max(1, Math.round(W * k)), hh = Math.max(1, Math.round(H * k)), out = canvasOf(w, hh), o = out.getContext('2d');
  const band = Math.max(1, Math.min(H, Math.floor(8e6 / (W * 4)))), tmp = canvasOf(W, band), t = tmp.getContext('2d'), dst = new Uint8ClampedArray(W * band * 4);
  o.imageSmoothingQuality = 'high';
  for (let y0 = 0; y0 < H; y0 += band) {
    const n = Math.min(band, H - y0); await page.rows(y0, n, dst);
    if (tmp.height !== n) tmp.height = n;
    t.putImageData(new ImageData(dst.subarray(0, W * n * 4), W, n), 0, 0);
    o.drawImage(tmp, 0, 0, W, n, 0, y0 * k, w, Math.max(1, n * k));
  }
  return imageOfCanvas(out);
}
function scaleDoc(doc, k) {
  for (const l of doc.layers) {
    const img = resize({ width: l.width, height: l.height, data: l.data }, Math.max(1, Math.round(l.width * k)), Math.max(1, Math.round(l.height * k)), { filter: 'bilinear' });
    Object.assign(l, { width: img.width, height: img.height, data: img.data, x: Math.round(l.x * k), y: Math.round(l.y * k) });
    if (l.mask) {
      const m = l.mask, mi = { width: m.width, height: m.height, data: new Uint8ClampedArray(m.width * m.height * 4) };
      for (let p = 0; p < m.data.length; p++) mi.data[p * 4 + 3] = m.data[p];
      const r = resize(mi, Math.max(1, Math.round(m.width * k)), Math.max(1, Math.round(m.height * k)), { filter: 'bilinear' }), d = new Uint8Array(r.width * r.height);
      for (let p = 0; p < d.length; p++) d[p] = r.data[p * 4 + 3];
      l.mask = { ...m, x: Math.round(m.x * k), y: Math.round(m.y * k), width: r.width, height: r.height, data: d };
    }
  }
  doc.width = Math.max(1, Math.round(doc.width * k)); doc.height = Math.max(1, Math.round(doc.height * k));
  return doc;
}

// The picture open in HMP's image viewer (any format the viewer can show): { img, name } or { file } or null.
export async function viewerPicture(app) {
  const s = globalThis.hmpVisualSessionNow?.();
  if (!s || s.kind !== 'image' || !s.container?.isConnected) return null;
  const ext = extOf(s.file?.name);
  if (s.file && ['psd', 'psb', 'ora', 'xcf'].includes(ext)) return { file: s.file };
  const surface = s.container.querySelector('canvas, img'), raster = surface?.hmpSaveAsRaster;
  if (raster?.render && raster.width && raster.height) {
    let k = 1; const W = raster.width, H = raster.height;
    if (W * H > maxPixels() || Math.max(W, H) > 16384) { const f = await offerSmaller(app, W, H); if (!f) return { cancelled: true }; k = f.k; }
    const w = Math.max(1, Math.round(W * k)), hh = Math.max(1, Math.round(H * k)), out = new Uint8ClampedArray(w * hh * 4), rowsPer = Math.max(1, Math.floor(4e6 / (w * 4)));
    try {
      for (let y = 0; y < hh; y += rowsPer) {
        const n = Math.min(rowsPer, hh - y), px = await raster.render({ x: 0, y: y / k, w: W, h: n / k, cols: w, rows: n, colorSpace: 'srgb' }, new AbortController().signal);
        out.set(px.subarray(0, w * n * 4), y * w * 4);
      }
      return { img: { width: w, height: hh, data: out }, name: s.file?.name };
    } catch { /* the file itself below */ }
  }
  if (surface?.tagName === 'IMG' && surface.naturalWidth) { const c = canvasOf(surface.naturalWidth, surface.naturalHeight); try { c.getContext('2d').drawImage(surface, 0, 0); return { img: imageOfCanvas(c), name: s.file?.name }; } catch { /* next */ } }
  return s.file ? { file: s.file } : null;
}

// Picture size from the first bytes of a file (PNG, JPEG, GIF, BMP, WebP, PSD): { w, h } or null. No decoding (paint.files.sniffSize).
export function sniffSize(b) {
  const u16 = i => b[i] << 8 | b[i + 1], u32 = i => (b[i] << 24 | b[i + 1] << 16 | b[i + 2] << 8 | b[i + 3]) >>> 0;
  const l16 = i => b[i] | b[i + 1] << 8, l32 = i => (b[i] | b[i + 1] << 8 | b[i + 2] << 16 | b[i + 3] << 24) >>> 0;
  const tag = (i, s) => [...s].every((c, k) => b[i + k] === c.charCodeAt(0));
  if (b.length < 24) return null;
  if (b[0] === 0x89 && tag(1, 'PNG')) return { w: u32(16), h: u32(20) };
  if (tag(0, 'GIF8')) return { w: l16(6), h: l16(8) };
  if (tag(0, 'BM')) { const w = l32(18), hh = l32(22); return { w, h: hh > 0x7fffffff ? 0x100000000 - hh : hh }; }
  if (tag(0, '8BPS')) return { w: u32(18), h: u32(14) };
  if (tag(0, 'RIFF') && tag(8, 'WEBP')) {
    if (tag(12, 'VP8X')) return { w: 1 + (b[24] | b[25] << 8 | b[26] << 16), h: 1 + (b[27] | b[28] << 8 | b[29] << 16) };
    if (tag(12, 'VP8L')) { const v = l32(21); return { w: 1 + (v & 0x3fff), h: 1 + (v >> 14 & 0x3fff) }; }
    if (tag(12, 'VP8 ')) return { w: l16(26) & 0x3fff, h: l16(28) & 0x3fff };
    return null;
  }
  if (b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) { i++; continue; }
      const m = b[i + 1];
      if (m === 0xff) { i++; continue; }
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { w: u16(i + 7), h: u16(i + 5) };
      if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue; }
      i += 2 + u16(i + 2);
    }
  }
  return null;
}
export async function sniffFile(file) {
  try { return sniffSize(new Uint8Array(await file.slice(0, 262144).arrayBuffer())); } catch { return null; }
}

/* ---------- saving ---------- */
export const SAVE_FORMATS = [
  ['png', 'PNG picture', 'image/png'], ['jpg', 'JPEG picture', 'image/jpeg'], ['webp', 'WebP picture', 'image/webp'], ['bmp', 'BMP picture', 'image/bmp'],
  ['gif', 'GIF picture', 'image/gif'], ['tif', 'TIFF picture', 'image/tiff'], ['psd', 'Photoshop file (keeps layers)', 'image/vnd.adobe.photoshop'], ['ora', 'OpenRaster file (keeps layers)', 'image/openraster'],
];
// The types Save as offers: Paint's own and the features' (ext/index.mjs; one with a built-in's extension takes its place).
// Rows [ext, name, mime, { layered, quality }?]
export const saveFormats = app => app?.ext ? app.ext.saveFormats(SAVE_FORMATS) : SAVE_FORMATS;
const layeredType = f => f[3]?.layered || f[0] === 'psd' || f[0] === 'ora';
const toBlob = (c, type, q) => new Promise(res => c.toBlob(b => res(b), type, q));
// The picture (or a given canvas) as a file of type ext. Returns { blob, notes, ext? (when another type had to be used) },
// or null when a feature format's own options window was cancelled. builtin: true skips the features' formats.
export async function encode(app, ext, { quality = 0.92, canvas = null, builtin = false } = {}) {
  const own = !builtin && app.ext?.format(ext, 'save');
  if (own) return own.save({ quality, canvas });
  const d = app.doc, rect = { x: 0, y: 0, w: d.width, h: d.height };
  if (ext === 'psd' || ext === 'ora') {
    const io = await loadIo();
    if (!io?.writeLayered) throw friendly('This part of Paint is still being added.');
    const doc = await app.docForSaving({ ext, layered: true });
    return { blob: await io.writeLayered(toContract(doc), ext), notes: doc.notes || [] };
  }
  const opaque = ext === 'jpg' || ext === 'bmp', notes = [];
  let cv = canvas || composite(app.view, d.layers, rect, { background: opaque ? [255, 255, 255, 255] : null });
  if (canvas && opaque) { const c = canvasOf(canvas.width, canvas.height), g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(canvas, 0, 0); cv = c; }
  if (!canvas && d.layers.length > 1) notes.push(`${ext.toUpperCase()} keeps one flat picture. To keep the layers, also save as PSD or ORA.`);
  if (ext === 'png') return { blob: await toBlob(cv, 'image/png'), notes };
  if (ext === 'jpg' || ext === 'webp') {
    const type = ext === 'jpg' ? 'image/jpeg' : 'image/webp', b = await toBlob(cv, type, quality);
    if (b && b.type === type) return { blob: b, notes };
    return { blob: await toBlob(cv, 'image/png'), notes: [...notes, 'This browser cannot make ' + ext.toUpperCase() + ' files, so a PNG file was made instead.'], ext: 'png' };
  }
  const C = globalThis.HMPConvertImg, png = await toBlob(cv, 'image/png'); // BMP, GIF, TIFF: HMP's own writers, from a PNG of the picture
  if (!C?.convertTo) return { blob: png, notes: [...notes, 'This type is not available right now, so a PNG file was made instead.'], ext: 'png' };
  const parts = [];
  const r = await C.convertTo(new File([png], 'paint.png', { type: 'image/png' }), ext, { out: { write(bytes) { parts.push(new Uint8Array(bytes)); } }, signal: new AbortController().signal, check() {}, progress() {} });
  if (ext === 'gif') notes.push('GIF pictures have at most 256 colours, so colours may look a little rougher.');
  return { blob: new Blob(parts, { type: SAVE_FORMATS.find(f => f[0] === ext)[2] }), notes: [...notes, ...(r?.notes || [])] };
}
// Writes a blob through the browser's save window (keeping the file handle for the next Save) or as a download.
export async function writeFile(app, blob, name, ext, handle) {
  const mime = blob.type || 'application/octet-stream';
  if (handle?.createWritable) { try { const w = await handle.createWritable(); await w.write(blob); await w.close(); return { handle, name: handle.name, where: 'disk' }; } catch (e) { if (e?.name === 'AbortError') return null; } }
  if (typeof globalThis.showSaveFilePicker === 'function') {
    try {
      const fh = await showSaveFilePicker({ suggestedName: name, types: [{ description: (saveFormats(app).find(f => f[0] === ext) || [0, 'Picture'])[1], accept: { [mime]: ['.' + ext] } }] });
      const w = await fh.createWritable(); await w.write(blob); await w.close();
      return { handle: fh, name: fh.name, where: 'disk' };
    } catch (e) { if (e?.name === 'AbortError') return null; }
  }
  const file = new File([blob], name, { type: mime });
  if (globalThis.HMPRecCommon?.download) globalThis.HMPRecCommon.download(file); // the app's own download helper
  else { const a = h('a', { href: URL.createObjectURL(file), download: name }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); }
  return { name, where: 'download' };
}
export async function saveAsDialog(app, { selectionOnly = false } = {}) {
  const types = saveFormats(app), find = id => types.find(f => f[0] === id);
  const fmt = h('select', { 'aria-label': 'File type' }, types.filter(f => !selectionOnly || !layeredType(f)).map(([id, name]) => h('option', { value: id, textContent: name + ' (.' + id + ')' })));
  const cur = extOf(app.fileName);
  fmt.value = [...fmt.options].some(o => o.value === cur) ? cur : 'png';
  const name = h('input', { type: 'text', value: baseName(app.fileName) + (selectionOnly ? ' selection' : ''), 'aria-label': 'File name', class: 'pt-wideinput' });
  const q = h('input', { type: 'range', min: 10, max: 100, step: 1, value: '92', 'aria-label': 'Quality' }), qv = h('span', { textContent: '92' });
  q.addEventListener('input', () => { qv.textContent = q.value; });
  const qrow = h('label', { class: 'pt-field' }, h('span', { class: 'pt-label', textContent: 'Quality' }), q, qv), hint = h('p', { class: 'pt-hint' });
  const sync = () => { const f = find(fmt.value) || []; qrow.hidden = !(['jpg', 'webp'].includes(fmt.value) || f[3]?.quality); hint.textContent = layeredType(f) ? 'Keeps every layer, so you can go on editing later.' : app.doc.layers.length > 1 && !selectionOnly ? 'This type keeps one flat picture of all visible layers.' : ''; };
  fmt.addEventListener('change', sync); sync();
  const r = await openDialog(app, selectionOnly ? 'Copy to a file' : 'Save as', { body: h('div', {}, h('label', { class: 'pt-field' }, h('span', { class: 'pt-label', textContent: 'File name' }), name), h('label', { class: 'pt-field' }, h('span', { class: 'pt-label', textContent: 'Type' }), fmt), qrow, hint), buttons: [['Save', 'ok', { primary: true }], ['Cancel', 'cancel']] }).result;
  if (r !== 'ok') return null;
  const typed = (name.value.trim() || 'Untitled'), dot = typed.lastIndexOf('.'), tail = dot > 0 ? typed.slice(dot + 1).toLowerCase() : '';
  const known = tail && (find(tail) || ['jpeg', 'tiff'].includes(tail)); // "photo.png" typed as the name: the type list decides the extension
  return { ext: fmt.value, name: known ? typed.slice(0, dot) : typed, quality: +q.value / 100 };
}

/* ---------- clipboard ---------- */
export async function writeClipboard(app, img) {
  app.clip = { img };
  try {
    if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') return false;
    const cv = canvasOf(img.width, img.height); cv.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(img.data), img.width, img.height), 0, 0);
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': toBlob(cv, 'image/png') })]);
    return true;
  } catch { return false; }
}
// A picture file from the system clipboard (when the browser allows it), or null.
export async function readClipboard() {
  if (!navigator.clipboard?.read) return null;
  try {
    for (const item of await navigator.clipboard.read()) {
      const type = item.types.find(t => t.startsWith('image/'));
      if (type) return new File([await item.getType(type)], 'pasted.' + (type.split('/')[1] || 'png'), { type });
    }
  } catch { /* permission refused */ }
  return null;
}

/* ---------- printing (the app's own print window) ---------- */
export async function printPicture(app) {
  const d = app.doc, dpi = d.resolution || 96;
  const host = app.printHost ||= h('div', { hidden: true });
  if (!host.isConnected) app.dialog.append(host);
  host.hmpPrintSource = { count: 1, current: () => 1, render: () => { const canvas = composite(app.view, d.layers, { x: 0, y: 0, w: d.width, h: d.height }, { background: [255, 255, 255, 255] }); return dpi !== 96 ? { canvas, wPt: d.width / dpi * 72, hPt: d.height / dpi * 72 } : canvas; } };
  try { const m = await import('../print-job.mjs'); await m.openPrintDialog({ container: host, file: { name: app.fileName }, kind: 'image' }); }
  catch (e) { console.warn('[paint] print', e); app.status('Printing is not available right now. Save the picture and print it from another program.'); }
}
export const docFromImage = img => ({ width: img.width, height: img.height, resolution: 96, layers: [createLayer(img.width, img.height, { name: 'Background', data: img.data })] });
