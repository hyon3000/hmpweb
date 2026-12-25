// Paint feature: Edit > Content-aware fill… (Photoshop's name): fills the selection with picture made from what is around
// it, so an object disappears. The patch-based fill (inpaint.mjs) runs in a worker with progress and Cancel.
// Window: a small view of the area (red: to fill, green: copied from), sampling area Auto (around the selection) / The
// whole picture / Custom (painted on the view with Add and Remove), colour adaptation, sample all layers, output to the
// current layer or a new layer. Small selections preview at once on the picture; bigger ones with Preview.
// Command retouch.fill fills the current selection without the window: args { sampling: 'auto' | 'all', adapt (true),
// allLayers (false), output: 'layer' | 'new', seed }.
import { distanceToZero } from '../../fx/core.mjs?v=7a922d3f';
import { resizeArea } from '../../layers/util.mjs?v=f3f2b050';
import { retouchPreview } from './preview.mjs?v=58663dc8';

const WORKER = new URL('./inpaint-worker.mjs?v=ce362d5a', import.meta.url);
export const MAX_AREA = 4e6;        // the most picture one fill works on (memory and time); bigger pictures: the part around the selection
export const MAX_HOLE = 2.5e6;      // the biggest selection box
const LIVE_HOLE = 40000;            // selections up to this many pixels preview at once (about a second)
const friendly = text => Object.assign(new Error(text), { friendly: true });
const clampRect = (r, W, H) => { const x = Math.max(0, Math.floor(r.x)), y = Math.max(0, Math.floor(r.y)); return { x, y, w: Math.max(0, Math.min(W, Math.ceil(r.x + r.w)) - x), h: Math.max(0, Math.min(H, Math.ceil(r.y + r.h)) - y) }; };
// rectangle r cut out of a byte mask of width W
function cut(data, W, r) { const out = new Uint8Array(r.w * r.h); for (let y = 0; y < r.h; y++) out.set(data.subarray((r.y + y) * W + r.x, (r.y + y) * W + r.x + r.w), y * r.w); return out; }

// How wide the band around the hole is that patches come from (Auto): wider for bigger holes.
export const autoBand = radius => Math.round(Math.min(400, Math.max(32, 3 * radius + 24)));
// 1 where a pixel is outside the hole but within `band` pixels of it.
export function bandAround(hole, w, h, band) {
  const out = new Uint8Array(w * h), not = new Uint8Array(w * h);
  for (let p = 0; p < w * h; p++) not[p] = hole[p] ? 0 : 1;
  const d = distanceToZero(not, w, h);
  for (let p = 0; p < w * h; p++) if (!hole[p] && d[p] <= band) out[p] = 1;
  return out;
}
// The picture around box hb, at most maxArea pixels (all of a picture that is small enough).
export function aroundBox(hb, W, H, maxArea = MAX_AREA) {
  if (W * H <= maxArea) return { x: 0, y: 0, w: W, h: H };
  // the margin m with (w + 2m)(h + 2m) = maxArea, then what is cut off on one side goes to the other
  const m = Math.max(0, Math.floor((-(hb.w + hb.h) + Math.sqrt((hb.w + hb.h) ** 2 - 4 * (hb.w * hb.h - maxArea))) / 4));
  const span = (a, len, total, want) => { const L = Math.min(total, len + 2 * want); let s = a - want; s = Math.max(0, Math.min(total - L, s)); return [s, L]; };
  const [x, w] = span(hb.x, hb.w, W, m), [y, h] = span(hb.y, hb.h, H, m);
  return { x, y, w, h };
}

// What the fill needs about the current selection: the hole (selected pixels), its soft edge, the area around it (A) and
// the automatic sampling band in it. { error } with a sentence for the person when it cannot fill.
export function prepare(paint) {
  const sel = paint.selection, D = paint.doc, none = 'Select the area to fill first (for example with the lasso), then choose Content-aware fill.';
  if (!sel) return { error: none };
  const sb = paint.selectionBounds(); if (!sb) return { error: none };
  const hb = clampRect(sb, D.width, D.height);
  if (!hb.w || !hb.h) return { error: 'The selection is outside the picture.' };
  if (hb.w * hb.h > MAX_HOLE) return { error: 'This selection is too big to fill well. Select a smaller area, or fill it in a few parts.' };
  const A = aroundBox(hb, D.width, D.height);
  const soft = cut(sel.data, sel.width, A), hole = soft.map(v => v ? 1 : 0);
  let holes = 0; for (const v of hole) holes += v;
  if (holes >= A.w * A.h - 64) return { error: 'The whole picture is selected, so there is nothing around it to fill from. Select only the object to remove.' };
  // the hole's radius (the biggest circle inside it) sets the automatic band
  const pw = hb.w + 2, ph = hb.h + 2, inner = new Uint8Array(pw * ph);
  for (let y = 0; y < hb.h; y++) for (let x = 0; x < hb.w; x++) inner[(y + 1) * pw + x + 1] = sel.data[(hb.y + y) * sel.width + hb.x + x] ? 1 : 0;
  let radius = 0; for (const v of distanceToZero(inner, pw, ph)) if (v > radius) radius = v;
  const band = autoBand(radius);
  return { hb, A, soft, hole, holes, band, radius, auto: bandAround(hole, A.w, A.h, band) };
}

// The job for a sampling choice: rectangle r, the hole, what to leave out and the selection's soft edge, all cut to r.
// mode 'auto' | 'all' | 'custom' (custom: an A-size mask, 1 = copy from here).
export function plan(ctx, mode = 'auto', custom = null) {
  const A = ctx.A, src = mode === 'custom' && custom ? custom : mode === 'auto' ? ctx.auto : null;
  let x0 = A.w, y0 = A.h, x1 = -1, y1 = -1;
  if (!src) { x0 = 0; y0 = 0; x1 = A.w - 1; y1 = A.h - 1; }
  else for (let y = 0; y < A.h; y++) for (let x = 0; x < A.w; x++) { const p = y * A.w + x; if (ctx.hole[p] || src[p]) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; } }
  const r = { x: A.x + x0, y: A.y + y0, w: x1 - x0 + 1, h: y1 - y0 + 1 }, sub = a => cut(a, A.w, { x: x0, y: y0, w: r.w, h: r.h });
  const hole = sub(ctx.hole), soft = sub(ctx.soft), sampling = src ? sub(src) : null, exclude = new Uint8Array(r.w * r.h);
  let count = 0;
  for (let p = 0; p < exclude.length; p++) { if (hole[p]) continue; if (!sampling || sampling[p]) count++; else exclude[p] = 1; }
  return { r, hole, soft, exclude, count };
}

// Runs the fill in the worker (on the page when no worker can start). Returns the RGBA pixels of rectangle job.r.
export async function run(paint, job, { allLayers = false, adapt = true, seed = 1212, signal = null, progress = null } = {}) {
  if (job.count < 64) throw friendly('There is not enough picture around the selection to fill it from. Choose a bigger sampling area.');
  const { r } = job, src = allLayers ? paint.composite(r) : paint.read(paint.layer, r);
  const img = new Uint8ClampedArray(src.data), msg = { img: img.slice(), w: r.w, h: r.h, hole: job.hole.slice(), exclude: job.exclude.slice(), adapt, seed, patch: 4 };
  const res = await paint.runInWorker(WORKER, msg, {
    transfer: [msg.img.buffer, msg.hole.buffer, msg.exclude.buffer], signal, progress,
    fallback: async () => {
      const { inpaint } = await import('./inpaint.mjs?v=4da1b06c');
      return { img: inpaint(img, r.w, r.h, job.hole, { exclude: job.exclude, adapt, seed, patch: 4, progress, aborted: () => !!signal?.aborted }) };
    },
  }); // (a worker that cannot finish makes runInWorker throw its plain sentence)
  return { width: r.w, height: r.h, data: res.img instanceof Uint8ClampedArray ? res.img : new Uint8ClampedArray(res.img) };
}

// The filled pixels mixed into before by the selection's soft edge (straight alpha).
export function mixed(before, filled, soft) {
  const out = { width: before.width, height: before.height, data: new Uint8ClampedArray(before.data) }, B = before.data, F = filled.data, O = out.data;
  for (let p = 0; p < soft.length; p++) {
    const k = soft[p] / 255; if (!k) continue;
    const o = p * 4, ba = B[o + 3] / 255 * (1 - k), fa = F[o + 3] / 255 * k, a = ba + fa;
    if (a <= 0) { O[o] = O[o + 1] = O[o + 2] = O[o + 3] = 0; continue; }
    for (let c = 0; c < 3; c++) O[o + c] = Math.round((B[o + c] * ba + F[o + c] * fa) / a);
    O[o + 3] = Math.round(a * 255);
  }
  return out;
}

// Where the result goes: { kind: 'layer', layer } or null (with a note to the person).
function outputTarget(paint, output) {
  if (output === 'new') return { kind: 'new' };
  const t = paint.target(); if (!t) return null;
  if (t.kind !== 'layer') { paint.toast('Content-aware fill works on picture layers. Switch off quick mask or mask painting first.'); return null; }
  return { kind: 'layer', layer: t.target };
}
// Puts the result into the picture as one undo step.
export async function commit(paint, job, filled, output = 'layer') {
  const to = outputTarget(paint, output); if (!to) return false;
  await paint.step('Content-aware fill', () => {
    if (to.kind === 'new') {
      const l = paint.createLayer(job.r.w, job.r.h, { name: 'Content-aware fill', x: job.r.x, y: job.r.y }), d = l.data, F = filled.data;
      for (let q = 0; q < job.soft.length; q++) { const k = job.soft[q]; if (!k) continue; const o = q * 4; d[o] = F[o]; d[o + 1] = F[o + 1]; d[o + 2] = F[o + 2]; d[o + 3] = Math.round(F[o + 3] * k / 255); }
      paint.addLayer(l, { name: 'Content-aware fill' });
    } else paint.write(to.layer, mixed(paint.read(to.layer, job.r), filled, job.soft), job.r.x, job.r.y);
  });
  return true;
}

// The small view of area A: the hole red, the sampling area green, the rest grey. In Custom mode the person paints the
// sampling area on it (Add / Remove), as in Photoshop's content-aware fill workspace.
function samplingView(paint, ctx, onChange) {
  const h = paint.ui.h, A = ctx.A, k = Math.min(1, 360 / A.w, 220 / A.h), tw = Math.max(1, Math.round(A.w * k)), th = Math.max(1, Math.round(A.h * k));
  const cv = h('canvas', { class: 'pt-caf-cv', width: tw, height: th, 'aria-label': 'Sampling area: red is filled, green is copied from' });
  let base = null, custom = null, mode = 'auto', brush = 16, add = true, painting = false;
  const at = (mask, x, y) => mask[Math.min(A.h - 1, Math.floor(y / k)) * A.w + Math.min(A.w - 1, Math.floor(x / k))];
  const draw = () => {
    const g = cv.getContext?.('2d'); if (!g || typeof ImageData === 'undefined') return;
    if (!base) { const big = paint.composite(A); base = k < 1 ? resizeArea(big, tw, th) : big; }
    const d = new Uint8ClampedArray(base.data), samp = mode === 'custom' ? custom : mode === 'auto' ? ctx.auto : null;
    for (let y = 0; y < th; y++) for (let x = 0; x < tw; x++) {
      const o = (y * tw + x) * 4, a = d[o + 3] / 255, hole = at(ctx.hole, x, y), s = samp ? at(samp, x, y) : !hole;
      for (let c = 0; c < 3; c++) d[o + c] = d[o + c] * a + 255 * (1 - a); // on white
      if (hole) { d[o] = d[o] * 0.4 + 235 * 0.6; d[o + 1] *= 0.4; d[o + 2] *= 0.4; }
      else if (s) { d[o] *= 0.65; d[o + 1] = d[o + 1] * 0.65 + 190 * 0.35; d[o + 2] *= 0.65; }
      else { const v = (d[o] + d[o + 1] + d[o + 2]) / 3 * 0.45 + 110; d[o] = d[o + 1] = d[o + 2] = v; }
      d[o + 3] = 255;
    }
    g.putImageData(new ImageData(d, tw, th), 0, 0);
  };
  const dab = e => {
    const b = cv.getBoundingClientRect(), x = (e.clientX - b.left) * tw / (b.width || tw) / k, y = (e.clientY - b.top) * th / (b.height || th) / k, R = brush / 2 / k;
    for (let j = Math.max(0, Math.floor(y - R)); j < Math.min(A.h, Math.ceil(y + R)); j++) for (let i = Math.max(0, Math.floor(x - R)); i < Math.min(A.w, Math.ceil(x + R)); i++) if ((i - x) ** 2 + (j - y) ** 2 <= R * R && !ctx.hole[j * A.w + i]) custom[j * A.w + i] = add ? 1 : 0;
    draw();
  };
  cv.addEventListener('pointerdown', e => { if (mode !== 'custom') return; e.preventDefault(); painting = true; try { cv.setPointerCapture(e.pointerId); } catch { /* fine without */ } dab(e); });
  cv.addEventListener('pointermove', e => { if (painting) dab(e); });
  const stop = () => { if (painting) { painting = false; onChange(); } };
  cv.addEventListener('pointerup', stop); cv.addEventListener('pointercancel', stop);
  return {
    el: cv,
    setMode(m) { mode = m; if (m === 'custom' && !custom) custom = ctx.auto.slice(); cv.classList?.toggle('pt-caf-paint', m === 'custom'); draw(); },
    setBrush(px) { brush = px; }, setAdd(v) { add = v; },
    reset() { custom = ctx.auto.slice(); draw(); onChange(); },
    get custom() { return custom; }, draw,
  };
}

export default {
  id: 'retouch.content-aware',
  name: 'Content-aware fill',
  setup(paint) {
    const say = err => paint.toast(err?.friendly ? err.message : 'Content-aware fill did not work this time. Try a smaller selection.', 'error');
    const stopped = () => paint.toast('Stopped. The picture was not changed.');
    // retouch.fill: the selection filled with these settings, no window
    async function fillNow(args = {}) {
      const ctx = prepare(paint);
      if (ctx.error) { paint.toast(ctx.error); return null; }
      if (!outputTarget(paint, args.output)) return null;
      const job = plan(ctx, args.sampling === 'all' ? 'all' : 'auto');
      try {
        const filled = await paint.job('Content-aware fill', ({ signal, progress }) => run(paint, job, { allLayers: !!args.allLayers, adapt: args.adapt !== false, seed: args.seed ?? 1212, signal, progress }));
        return await commit(paint, job, filled, args.output) ? filled : null;
      } catch (err) { if (err?.name === 'AbortError') stopped(); else say(err); return null; }
    }
    function openWindow() {
      const ctx = prepare(paint);
      if (ctx.error) { paint.toast(ctx.error); return; }
      const s = paint.settings, h = paint.ui.h;
      const st = { sampling: s.get('sampling', 'auto'), adapt: s.get('adapt', true), allLayers: s.get('allLayers', false), output: s.get('output', 'layer') };
      if (st.sampling === 'custom' || !['auto', 'all'].includes(st.sampling)) st.sampling = 'auto'; // a painted area belongs to one selection
      if (st.output === 'layer' && !outputTarget(paint, 'layer')) return;
      const live = ctx.holes <= LIVE_HOLE;
      let result = null, pending = null, pv = null, timer = 0, closed = false, customVersion = 0;
      const changed = () => { result = null; if (live) { clearTimeout(timer); timer = setTimeout(() => { if (!closed) previewNow(); }, 350); } else { pv?.hide(); status(''); } };
      const view = samplingView(paint, ctx, () => { customVersion++; changed(); });
      const key = () => [st.sampling, st.adapt, st.allLayers, st.sampling === 'custom' ? customVersion : 0].join('|');
      const field = (label, el) => h('label', { class: 'pt-field' }, h('span', { class: 'pt-label', textContent: label }), el);
      const choice = (label, k, choices, after) => {
        const sel = h('select', { 'aria-label': label }, choices.map(([v, n]) => h('option', { value: v, textContent: n })));
        sel.value = String(st[k]);
        sel.addEventListener('change', () => { st[k] = sel.value; s.set(k, sel.value); after?.(); if (k !== 'output') changed(); });
        return field(label, sel);
      };
      const check = (label, k, title) => { const c = h('input', { type: 'checkbox', checked: !!st[k] }); c.addEventListener('change', () => { st[k] = c.checked; s.set(k, c.checked); changed(); }); return h('label', { class: 'pt-check', title }, c, h('span', { textContent: label })); };
      const addBtn = h('button', { type: 'button', class: 'pt-obtn on', textContent: 'Add', title: 'Paint where the fill may copy from' });
      const remBtn = h('button', { type: 'button', class: 'pt-obtn', textContent: 'Remove', title: 'Paint where the fill must not copy from' });
      const resetBtn = h('button', { type: 'button', class: 'pt-obtn', textContent: 'Reset', title: 'Back to the automatic area' });
      const size = paint.ui.numberField({ label: 'Brush', min: 2, max: 80, value: 16, unit: 'px', slider: false, onInput: v => view.setBrush(v) });
      addBtn.addEventListener('click', () => { view.setAdd(true); addBtn.classList.add('on'); remBtn.classList.remove('on'); });
      remBtn.addEventListener('click', () => { view.setAdd(false); remBtn.classList.add('on'); addBtn.classList.remove('on'); });
      resetBtn.addEventListener('click', () => view.reset());
      const paintRow = h('div', { class: 'pt-row pt-caf-tools' }, addBtn, remBtn, resetBtn, size);
      const prog = h('progress', { class: 'pt-caf-prog', max: 1, value: 0 }), msg = h('div', { class: 'pt-caf-msg', role: 'status' });
      const status = (text, p = null) => { msg.textContent = text; prog.hidden = p === null; if (p !== null) prog.value = p; };
      const showMode = () => { view.setMode(st.sampling); paintRow.hidden = st.sampling !== 'custom'; };
      const body = h('div', { class: 'pt-caf' },
        h('div', { class: 'pt-caf-view' }, view.el),
        h('div', { class: 'pt-caf-legend' }, h('span', { class: 'pt-caf-red', textContent: 'to fill' }), h('span', { class: 'pt-caf-green', textContent: 'copied from' })),
        choice('Sampling area', 'sampling', [['auto', 'Auto (around the selection)'], ['all', 'The whole picture'], ['custom', 'Custom (paint it above)']], showMode),
        paintRow,
        check('Colour adaptation', 'adapt', 'Brightness and colour of the fill blend smoothly into what is around it'),
        check('Sample all layers', 'allLayers', 'Copy from the picture as you see it, not only from the current layer'),
        choice('Output to', 'output', [['layer', 'Current layer'], ['new', 'New layer']]),
        prog, msg);
      showMode(); status(live ? '' : 'Press Preview to see the result on the picture first, or OK to fill.');
      // one fill per set of choices; asking again while it runs waits for the same one
      const compute = () => {
        const k = key();
        if (result && result.key === k) return Promise.resolve(result);
        if (pending && pending.key === k) return pending.promise;
        pending?.ac.abort();
        const ac = new AbortController(), job = plan(ctx, st.sampling, view.custom);
        status('Filling… 0 %', 0);
        const promise = run(paint, job, { allLayers: st.allLayers, adapt: st.adapt, signal: ac.signal, progress: v => { if (pending?.ac === ac) status(`Filling… ${Math.round(v * 100)} %`, v); } })
          .then(img => { if (ac.signal.aborted) return null; result = { key: k, job, img }; status(''); return result; })
          .catch(err => { if (err?.name !== 'AbortError' && !closed) { status(''); say(err); } return null; })
          .finally(() => { if (pending?.ac === ac) pending = null; });
        pending = { key: k, ac, promise };
        return promise;
      };
      const show = r => {
        if (!r || closed) return;
        const layer = paint.layer; if (!layer) return;
        try { pv ||= retouchPreview(paint, layer); pv.show(mixed(paint.read(layer, r.job.r), r.img, r.job.soft), r.job.r); }
        catch { /* the preview is a convenience: OK still fills */ }
      };
      const previewNow = async () => show(await compute());
      const { result: done } = paint.dialog('Content-aware fill', {
        body, cls: 'pt-cafdlg',
        buttons: [['Preview', 'preview'], ['OK', 'ok', { primary: true }], ['Cancel', 'cancel']],
        onButton: async v => {
          if (v === 'preview') { await previewNow(); return false; }
          if (v !== 'ok') return true;
          const r = await compute(); if (!r || closed) return false;
          pv?.stop(); pv = null;
          try { await commit(paint, r.job, r.img, st.output); } catch (err) { say(err); return false; }
          return true;
        },
      });
      done.then(() => { closed = true; clearTimeout(timer); pending?.ac.abort(); pv?.stop(); pv = null; });
      if (live) previewNow();
    }
    paint.addMenuItem({ menu: 'Edit', label: 'Content-aware fill…', after: 'Stroke the selection…', run: () => openWindow(), enabled: p => !!p.selection });
    paint.addCommand({ id: 'retouch.fill', name: 'Content-aware fill', run: (p, args) => fillNow(args || {}) });
    paint.addStyle(new URL('./retouch.css?v=c23e1da6', import.meta.url).href);
  },
};
