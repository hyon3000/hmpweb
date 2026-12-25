// Paint: the Content-aware scale window (cas.mjs opens it) and the full-size work behind its OK button.
// Width and height in pixels or percent ("Keep the proportions" links them), Amount (100 %: all of the change is
// content-aware; less: only that share, the rest is plain resizing), Protect (nothing, the selection or a saved channel),
// Protect skin tones, and what changes: the whole picture (every layer, hidden ones too, and the canvas: one undo step) or
// this layer only (its pixels change size around their centre; the canvas stays). The live preview is made from a small
// copy in seams-worker.mjs; OK makes the full-size result there too, with a progress bar and Cancel, and changes the
// picture only when everything is ready (Cancel leaves it as it was).
import { runJob, runAsync, contentSize, downMax, EXACT_MAX, MAX_PIXELS, MAX_GROW } from './seams.mjs?v=0';
import { resizeArea } from '../../layers/util.mjs?v=0';

const WORKER = new URL('./seams-worker.mjs?v=0', import.meta.url);
const PREVIEW_MAX = 0.12e6; // pixels of the preview's copy of the picture
const MAX_SIDE = 16384;     // Paint's biggest picture side (paint.mjs)
let session = 0;

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const commit = async paint => { await paint.app?.commitPending?.(); }; // unfinished text, shapes and floating pictures first

// A job in the worker, or on the page when no worker can start here (the same code, in slices, so the page stays usable).
// The message is copied to the worker, not handed over, so the page can still run it itself if the worker fails to start.
async function run(paint, msg, { signal = null, progress = null } = {}) {
  const res = await paint.runInWorker(WORKER, msg, { signal, progress, fallback: () => runAsync(runJob(msg), { signal, onProgress: progress }).then(r => r.result) });
  if (res?.error) throw paint.friendly(res.error);
  return res;
}

// What changes: the canvas with every layer, or the active layer's pixels (their bounding box).
export function scopeOf(paint, which) {
  const doc = paint.doc;
  if (which !== 'layer') return { layer: null, box: { x: 0, y: 0, w: doc.width, h: doc.height }, W: doc.width, H: doc.height };
  const layer = paint.layer;
  if (!layer) throw paint.friendly('Choose a layer first.');
  if (layer.locked || layer.lockPixels) throw paint.friendly('This layer is locked. Unlock it in the Layers panel (Advanced) to change it.');
  const b = paint.contentBounds(layer);
  if (!b) throw paint.friendly('This layer is empty: there is nothing to scale.');
  return { layer, box: b, W: b.w, H: b.h };
}

// Bytes of a mask (mw x mh at mx, my) inside rectangle r; fill outside it.
function cut(data, mx, my, mw, mh, r, fill = 0) {
  const out = new Uint8Array(r.w * r.h);
  if (fill) out.fill(fill);
  const x0 = Math.max(mx, r.x), y0 = Math.max(my, r.y), x1 = Math.min(mx + mw, r.x + r.w), y1 = Math.min(my + mh, r.y + r.h);
  if (x1 > x0) for (let y = y0; y < y1; y++) out.set(data.subarray((y - my) * mw + (x0 - mx), (y - my) * mw + (x1 - mx)), (y - r.y) * r.w + (x0 - r.x));
  return out;
}
// a layer mask inside r (its background outside its box), whether it is switched on or not
const maskBytes = (m, r) => cut(m.data, m.x || 0, m.y || 0, m.width, m.height, r, m.background ?? 0);

// The choices of the Protect list: [value, name]. Saved channels of another size (made before a resize) are left out.
export function protectChoices(paint) {
  const doc = paint.doc, out = [['none', 'Nothing']];
  if (paint.selection) out.push(['selection', 'The selection']);
  (doc.channels || []).forEach((c, i) => { if (c?.mask?.width === doc.width && c.mask.height === doc.height) out.push(['channel:' + i, 'Channel: ' + (c.name || 'Channel ' + (i + 1))]); });
  return out;
}
// The protect mask for rectangle box (0..255 per pixel), or null.
function protectMask(paint, protect, box) {
  const doc = paint.doc;
  if (protect === 'selection') { const s = paint.selection; return s ? cut(s.data, 0, 0, s.width, s.height, box) : null; }
  const m = /^channel:(\d+)$/.exec(protect || ''), c = m ? doc.channels?.[+m[1]] : null;
  if (!c?.mask || c.mask.width !== doc.width || c.mask.height !== doc.height) return null;
  return cut(c.mask.data, 0, 0, c.mask.width, c.mask.height, box);
}

// The picture as it is shown (blend modes, masks, styles) when there is a page, else composed from the layers' pixels.
function pictureImage(paint, box) {
  if (typeof document !== 'undefined') { try { return paint.renderImage(box); } catch { /* no canvas here */ } }
  return paint.composite(box);
}
// A copy of at most PREVIEW_MAX pixels of what changes.
function smallCopy(paint, sc) {
  const k = Math.min(1, Math.sqrt(PREVIEW_MAX / (sc.W * sc.H))), w = Math.max(1, Math.round(sc.W * k)), hh = Math.max(1, Math.round(sc.H * k));
  let img = null;
  if (!sc.layer && typeof document !== 'undefined') {
    try { const c = paint.renderCanvas(sc.box, { scale: w / sc.W }), d = c.getContext('2d').getImageData(0, 0, c.width, c.height); c.width = 0; img = { width: d.width, height: d.height, data: d.data }; } catch { img = null; }
  }
  if (!img) img = sc.layer ? paint.read(sc.layer, sc.box) : paint.composite(sc.box);
  return img.width === w && img.height === hh ? img : resizeArea(img, w, hh);
}

async function maxPixels(paint) { try { return Math.min(MAX_PIXELS, await paint.files.maxPixels()); } catch { return MAX_PIXELS; } }
// Why a size cannot be made ('' when it can).
export function limitText(W, H, fw, fh, cap = MAX_PIXELS) {
  if (fw > MAX_SIDE || fh > MAX_SIDE) return `That is too big: a picture can be at most ${MAX_SIDE} pixels wide and high.`;
  if (fw > W * MAX_GROW || fh > H * MAX_GROW) return `Content-aware scale makes a picture at most ${MAX_GROW} times as wide or as high in one go. Do it again for more, or use Image > Resize and skew.`;
  if (Math.max(W * H, fw * fh) > cap) return `This picture is too big for content-aware scale on this device (${Math.round(cap / 1e6)} megapixels at most). Make it smaller first (Image > Resize and skew) or crop it.`;
  return '';
}

// Everything the picture is made of now: the result is put in only when nothing changed meanwhile.
const stampOf = p => ({ doc: p.doc, index: p.historyIndex, count: p.historyNames.length, w: p.doc.width, h: p.doc.height, sel: p.selection, layers: p.layers.slice(), data: p.layers.map(l => l.data), masks: p.layers.map(l => l.mask) });
const unchanged = (p, s) => p.doc === s.doc && p.historyIndex === s.index && p.historyNames.length === s.count && p.doc.width === s.w && p.doc.height === s.h && p.selection === s.sel &&
  p.layers.length === s.layers.length && p.layers.every((l, i) => l === s.layers[i] && l.data === s.data[i] && l.mask === s.masks[i]);

// The pieces to carve with the plan: every layer (cut to the canvas), its mask, and the selection; or the one layer.
function pictureJobs(paint) {
  const doc = paint.doc, r = { x: 0, y: 0, w: doc.width, h: doc.height }, jobs = [];
  for (const l of doc.layers) {
    const covers = l.x <= 0 && l.y <= 0 && l.x + l.width >= r.w && l.y + l.height >= r.h;
    jobs.push({ layer: l, read: () => paint.read(l, r).data, trim: !covers }); // a layer smaller than the canvas stays as small as its pixels
    if (l.mask) jobs.push({ layer: l, mask: true, one: true, read: () => maskBytes(l.mask, r) });
  }
  const s = paint.selection;
  if (s) jobs.push({ sel: true, one: true, read: () => cut(s.data, 0, 0, s.width, s.height, r) });
  return jobs;
}
function layerJobs(paint, sc) {
  const l = sc.layer, jobs = [{ layer: l, read: () => paint.read(l, sc.box).data }];
  if (l.mask) jobs.push({ layer: l, mask: true, one: true, read: () => maskBytes(l.mask, sc.box) });
  return jobs;
}
const NOT_TEXT = { text: undefined, shape: undefined, hi16: undefined }; // the pixels are the layer from now on (like Image > Resize)
function putPicture(paint, jobs, outs, fw, fh) {
  paint.saveStructure();
  const props = new Map();
  jobs.forEach((j, i) => {
    const r = outs[i];
    if (j.sel) { const m = paint.makeMask(fw, fh); m.data.set(new Uint8Array(r.data)); paint.setSelection(m); return; }
    const p = props.get(j.layer) || { ...NOT_TEXT };
    if (j.mask) p.mask = { ...j.layer.mask, x: 0, y: 0, width: r.width, height: r.height, data: new Uint8Array(r.data) };
    else Object.assign(p, { x: r.x, y: r.y, width: r.width, height: r.height, data: new Uint8ClampedArray(r.data) });
    props.set(j.layer, p);
  });
  for (const [l, p] of props) paint.setLayer(l, p);
  const d = paint.doc; d.width = fw; d.height = fh; // (saved for undo by saveStructure: the document's size is part of it)
}
function putLayer(paint, sc, outs, fw, fh) {
  const l = sc.layer, b = sc.box, x = b.x + Math.round((b.w - fw) / 2), y = b.y + Math.round((b.h - fh) / 2), r = outs[0];
  const p = { ...NOT_TEXT, x, y, width: r.width, height: r.height, data: new Uint8ClampedArray(r.data) };
  if (l.mask && outs[1]) p.mask = { ...l.mask, x, y, width: outs[1].width, height: outs[1].height, data: new Uint8Array(outs[1].data) };
  paint.setLayer(l, p);
}

// Makes the change at full size: o = { width, height (pixels; or widthPercent, heightPercent), amount (0..100, default
// 100), protect ('none' | 'selection' | 'channel:<index>'), skin, scope ('image' | 'layer') }. One undo step; resolves to
// true when the picture changed, false when there was nothing to do. Errors (also Cancel: an AbortError) go to the caller.
export async function applyCas(paint, o = {}) {
  await commit(paint);
  const sc = scopeOf(paint, o.scope === 'layer' ? 'layer' : 'image'), { W, H } = sc;
  const fw = Math.max(1, Math.round(+o.width || (o.widthPercent > 0 ? W * o.widthPercent / 100 : W)));
  const fh = Math.max(1, Math.round(+o.height || (o.heightPercent > 0 ? H * o.heightPercent / 100 : H)));
  if (fw === W && fh === H) return false;
  const lim = limitText(W, H, fw, fh, await maxPixels(paint));
  if (lim) throw paint.friendly(lim);
  const amount = clamp(Number.isFinite(+o.amount) ? +o.amount : 100, 0, 100) / 100, ca = contentSize(W, H, fw, fh, amount);
  const filter = paint.option('filter', 'bicubic'), stamp = stampOf(paint);
  const { jobs, outs } = await paint.job('Content-aware scale…', async ({ signal, progress }) => {
    const src = sc.layer ? paint.read(sc.layer, sc.box) : pictureImage(paint, sc.box);
    const plan = amount > 0 ? (await run(paint, { op: 'plan', width: W, height: H, data: src.data, protect: protectMask(paint, o.protect, sc.box), skin: !!o.skin, tw: ca.width, th: ca.height }, { signal, progress: v => progress(0.8 * v) })).plan
      : { W, H, outW: W, outH: H, passes: [] };
    const jobs = sc.layer ? layerJobs(paint, sc) : pictureJobs(paint), outs = [];
    for (let i = 0; i < jobs.length; i++) {
      const j = jobs[i];
      outs.push(await run(paint, { op: 'apply', plan, width: W, height: H, data: j.read(), channels: j.one ? 1 : 4, fw, fh, filter, trim: !!j.trim }, { signal }));
      progress(0.8 + 0.2 * (i + 1) / jobs.length);
    }
    if (signal.aborted) throw paint.abortError(); // Cancel pressed while the last piece was made
    return { jobs, outs };
  });
  if (!unchanged(paint, stamp)) throw paint.friendly('The picture changed while content-aware scale was working, so it was left as it is. Please try again.');
  await paint.step('Content-aware scale', () => { if (sc.layer) putLayer(paint, sc, outs, fw, fh); else putPicture(paint, jobs, outs, fw, fh); });
  try { paint.view.redraw(); if (!sc.layer) paint.view.fit(); } catch { /* no view (tests) */ }
  return true;
}

/* ---------- the window ---------- */
// Draws the preview: the result over a checkerboard, the old size as a dashed frame, both fitted into the canvas.
function draw(cv, res, sc, v) {
  const ctx = cv.getContext?.('2d');
  if (!ctx || typeof ImageData === 'undefined') return;
  const dpr = globalThis.devicePixelRatio || 1, cw = Math.max(1, Math.round((cv.clientWidth || 320) * dpr)), ch = Math.max(1, Math.round((cv.clientHeight || 200) * dpr));
  if (cv.width !== cw || cv.height !== ch) { cv.width = cw; cv.height = ch; }
  const pad = 6 * dpr, s = Math.min((cw - 2 * pad) / Math.max(sc.W, v.width), (ch - 2 * pad) / Math.max(sc.H, v.height));
  const rw = Math.max(1, v.width * s), rh = Math.max(1, v.height * s), rx = Math.round((cw - rw) / 2), ry = Math.round((ch - rh) / 2), t = Math.round(6 * dpr);
  ctx.clearRect(0, 0, cw, ch);
  ctx.save(); ctx.beginPath(); ctx.rect(rx, ry, rw, rh); ctx.clip();
  ctx.fillStyle = '#ffffff'; ctx.fillRect(rx, ry, rw, rh); ctx.fillStyle = '#d9dde5';
  for (let y = 0; y * t < rh; y++) for (let x = y & 1; x * t < rw; x += 2) ctx.fillRect(rx + x * t, ry + y * t, t, t);
  const tmp = document.createElement('canvas'); tmp.width = res.width; tmp.height = res.height;
  tmp.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(res.data), res.width, res.height), 0, 0);
  ctx.imageSmoothingEnabled = true; ctx.drawImage(tmp, rx, ry, rw, rh); tmp.width = 0;
  ctx.restore();
  const ow = sc.W * s, oh = sc.H * s;
  ctx.setLineDash([4 * dpr, 3 * dpr]); ctx.strokeStyle = '#1a73e8'; ctx.lineWidth = dpr;
  ctx.strokeRect(Math.round((cw - ow) / 2) + 0.5, Math.round((ch - oh) / 2) + 0.5, Math.max(1, ow - 1), Math.max(1, oh - 1)); ctx.setLineDash([]);
}

export async function openCasDialog(paint) {
  await commit(paint);
  const doc = paint.doc, { h, numberField } = paint.ui, st = paint.settings, id = ++session, cap = await maxPixels(paint);
  const layerOk = (() => { try { return !!scopeOf(paint, 'layer'); } catch { return false; } })();
  let scope = 'image', sc = scopeOf(paint, scope); // (always starts on the whole picture; the rest is remembered)
  let unit = st.get('unit', 'pct') === 'px' ? 'px' : 'pct', keep = !!st.get('keep', false);
  const choices = protectChoices(paint);
  const pct0 = [clamp(+st.get('pw', 80) || 80, 1, 100 * MAX_GROW), clamp(+st.get('ph', 100) || 100, 1, 100 * MAX_GROW)];
  const px = (p, base) => Math.max(1, Math.round(base * p / 100)), r2 = v => Math.round(v * 100) / 100;

  const wf = numberField({ label: 'Width', min: 0.01, max: 100000, step: unit === 'pct' ? 0.1 : 1, value: unit === 'pct' ? pct0[0] : px(pct0[0], sc.W), unit: unit === 'pct' ? '%' : 'px', slider: false });
  const hf = numberField({ label: 'Height', min: 0.01, max: 100000, step: unit === 'pct' ? 0.1 : 1, value: unit === 'pct' ? pct0[1] : px(pct0[1], sc.H), unit: unit === 'pct' ? '%' : 'px', slider: false });
  wf.classList.add('pt-cas-w'); hf.classList.add('pt-cas-h');
  const pctR = h('input', { type: 'radio', name: 'pt-cas-unit-' + id, class: 'pt-cas-pct', checked: unit === 'pct' });
  const pxR = h('input', { type: 'radio', name: 'pt-cas-unit-' + id, class: 'pt-cas-px', checked: unit === 'px' });
  const keepC = h('input', { type: 'checkbox', class: 'pt-cas-keep', checked: keep });
  const amountF = numberField({ label: 'Amount', min: 0, max: 100, step: 1, value: clamp(+st.get('amount', 100), 0, 100), unit: '%', onInput: () => changed() });
  amountF.classList.add('pt-cas-amount'); amountF.title = 'How much of the change is content-aware; the rest is plain resizing';
  const protectS = h('select', { class: 'pt-cas-protect', 'aria-label': 'Protect' }, choices.map(([v, n]) => h('option', { value: v, textContent: n })));
  protectS.value = paint.selection ? 'selection' : 'none'; // a selection made just before is most likely the thing to keep
  const skinC = h('input', { type: 'checkbox', class: 'pt-cas-skin', checked: !!st.get('skin', false) });
  const scopeS = h('select', { class: 'pt-cas-scope', 'aria-label': 'Change' }, [['image', 'The whole picture'], ['layer', 'This layer only']].map(([v, n]) => h('option', { value: v, textContent: n })));
  scopeS.value = scope; if (!layerOk) scopeS.options[1].disabled = true;
  const cv = h('canvas', { class: 'pt-cas-preview', width: 320, height: 200, 'aria-label': 'Preview' });
  const busy = h('span', { class: 'pt-cas-busy pt-busy' }), size = h('p', { class: 'pt-cas-size pt-hint' }), note = h('p', { class: 'pt-cas-note pt-hint' });
  const body = h('div', { class: 'pt-cas' },
    h('div', { class: 'pt-cas-view' }, cv, busy), size,
    h('div', { class: 'pt-row pt-cas-units' }, h('label', { class: 'pt-check' }, pctR, h('span', { textContent: 'Percentage' })), h('label', { class: 'pt-check' }, pxR, h('span', { textContent: 'Pixels' }))),
    wf, hf, h('label', { class: 'pt-check' }, keepC, h('span', { textContent: 'Keep the proportions' })),
    amountF,
    h('label', { class: 'pt-field' }, h('span', { class: 'pt-label', textContent: 'Protect' }), protectS),
    h('label', { class: 'pt-check' }, skinC, h('span', { textContent: 'Protect skin tones' })),
    h('label', { class: 'pt-field' }, h('span', { class: 'pt-label', textContent: 'Change' }), scopeS),
    note);

  const num = (f, fallback) => { const v = f.get(); return Number.isFinite(v) && v > 0 ? v : fallback; };
  const target = () => unit === 'pct' ? { fw: px(num(wf, 100), sc.W), fh: px(num(hf, 100), sc.H) } : { fw: Math.max(1, Math.round(num(wf, sc.W))), fh: Math.max(1, Math.round(num(hf, sc.H))) };
  const values = () => { const { fw, fh } = target(); return { width: fw, height: fh, amount: clamp(Number.isFinite(amountF.get()) ? amountF.get() : 100, 0, 100), protect: protectS.value, skin: skinC.checked, scope }; };
  const outside = () => paint.layers.some(l => l.x < 0 || l.y < 0 || l.x + l.width > doc.width || l.y + l.height > doc.height);
  const noteText = v => limitText(sc.W, sc.H, v.width, v.height, cap) ||
    [scope === 'image' && outside() ? 'Parts of layers outside the canvas are cut off, as with Crop.' : '',
      sc.W * sc.H > EXACT_MAX ? 'Big picture: the full-size result follows a smaller copy and takes a few seconds.' : ''].filter(Boolean).join(' ');

  // the live preview: one at a time; while one is made the newest settings wait, and results of old settings are dropped
  let src = null, inFlight = false, pending = false, closed = false, last = null, waiters = [];
  const source = () => {
    if (!src || src.scope !== scope) { const img = smallCopy(paint, sc); src = { scope, img, prot: new Map() }; }
    const p = protectS.value;
    if (!src.prot.has(p)) { const full = protectMask(paint, p, sc.box); src.prot.set(p, full ? downMax(full, sc.W, sc.H, src.img.width, src.img.height) : null); }
    return { img: src.img, protect: src.prot.get(p) };
  };
  const settle = () => { if (inFlight || pending) return; const w = waiters; waiters = []; for (const f of w) f(last); };
  const pump = async () => {
    if (closed || !pending) { settle(); return; }
    pending = false; inFlight = true;
    const v = values(), key = JSON.stringify(v), slow = setTimeout(() => { busy.textContent = 'Making the preview…'; }, 250);
    try {
      if (!limitText(sc.W, sc.H, v.width, v.height, cap)) {
        const s = source(), kx = s.img.width / sc.W, ky = s.img.height / sc.H, ca = contentSize(sc.W, sc.H, v.width, v.height, v.amount / 100);
        const res = await run(paint, { op: 'preview', key: `${id}|${scope}|${v.protect}|${v.skin}`, width: s.img.width, height: s.img.height, data: s.img.data, protect: s.protect, skin: v.skin,
          tw: Math.max(1, Math.round(ca.width * kx)), th: Math.max(1, Math.round(ca.height * ky)), fw: Math.max(1, Math.round(v.width * kx)), fh: Math.max(1, Math.round(v.height * ky)), filter: paint.option('filter', 'bicubic') });
        if (!closed && key === JSON.stringify(values())) { last = { width: res.width, height: res.height, values: v }; draw(cv, res, sc, v); }
      }
    } catch (e) { if (!closed) note.textContent = e?.friendly ? e.message : 'The preview could not be made; OK still works.'; }
    finally { clearTimeout(slow); busy.textContent = ''; inFlight = false; if (pending && !closed) pump(); else settle(); }
  };
  const changed = () => {
    const v = values(), ca = contentSize(sc.W, sc.H, v.width, v.height, v.amount / 100);
    size.textContent = `New size: ${v.width} × ${v.height} pixels (now ${sc.W} × ${sc.H})` + (v.amount < 100 && (ca.width !== v.width || ca.height !== v.height) ? `, ${ca.width} × ${ca.height} of it content-aware` : '');
    note.textContent = noteText(v);
    pending = true; if (!inFlight) pump();
  };
  const setFields = (fw, fh) => { if (unit === 'pct') { wf.set(r2(fw / sc.W * 100)); hf.set(r2(fh / sc.H * 100)); } else { wf.set(fw); hf.set(fh); } };
  const setUnit = u => {
    const { fw, fh } = target(); unit = u;
    for (const f of [wf, hf]) { const el = f.querySelector('.pt-unit'); if (el) el.textContent = u === 'pct' ? '%' : 'px'; f.input.step = u === 'pct' ? '0.1' : '1'; }
    setFields(fw, fh); changed();
  };
  const follow = from => { if (!keep) return; if (unit === 'pct') (from === wf ? hf : wf).set(from.get()); else if (from === wf) hf.set(Math.max(1, Math.round(num(wf, sc.W) * sc.H / sc.W))); else wf.set(Math.max(1, Math.round(num(hf, sc.H) * sc.W / sc.H))); };
  pctR.addEventListener('change', () => setUnit('pct'));
  pxR.addEventListener('change', () => setUnit('px'));
  keepC.addEventListener('change', () => { keep = keepC.checked; follow(wf); changed(); });
  wf.input.addEventListener('input', () => { follow(wf); changed(); });
  hf.input.addEventListener('input', () => { follow(hf); changed(); });
  protectS.addEventListener('change', changed);
  skinC.addEventListener('change', changed);
  scopeS.addEventListener('change', () => {
    const { fw, fh } = target(), p = [fw / sc.W * 100, fh / sc.H * 100];
    try { sc = scopeOf(paint, scopeS.value); scope = scopeS.value; } catch (e) { scopeS.value = scope; note.textContent = e.message; return; }
    setFields(px(p[0], sc.W), px(p[1], sc.H)); changed();
  });

  const hooks = { previewReady: () => !inFlight && !pending ? Promise.resolve(last) : new Promise(r => waiters.push(r)), values, get preview() { return last; }, get note() { return note.textContent; } };
  const dl = paint.dialog('Content-aware scale', {
    body, cls: 'pt-cas-dlg',
    onButton: b => { if (b !== 'ok') return true; const t = limitText(sc.W, sc.H, values().width, values().height, cap); if (t) { note.textContent = t; return false; } return true; },
    onOpen: dlg => { Object.defineProperty(dlg, '_cas', { value: hooks, enumerable: false, configurable: true }); setTimeout(changed, 0); },
  });
  const res = await dl.result;
  closed = true; pending = false; settle();
  if (res !== 'ok') return false;
  const v = values();
  st.set('unit', unit); st.set('keep', keep); st.set('amount', v.amount); st.set('skin', v.skin);
  st.set('pw', r2(v.width / sc.W * 100)); st.set('ph', r2(v.height / sc.H * 100));
  try { return await applyCas(paint, v); } catch (e) { paint.fail(e, 'Content-aware scale could not finish this picture.'); return false; }
}
