// Paint: adjustments and effects. One list made from HMP's own adjustments (paint-adjust.mjs) and the filter library
// (fx/index.mjs, which also brings in the effect packs), shown as menus and as an effects gallery with thumbnails, search,
// recent effects and a live preview on the picture. Effects work on the active layer, limited by the selection (soft mask).
import { hmpList, runHmp, defaultsOf, blendByMask, loadFx, STILL_ADDING } from './paint-adjust.mjs';
import { readRegion, writeRegion, layerRect, intersect, compositeInto, BLENDS } from './paint-doc.mjs';
import { h, openDialog, paramControls } from './paint-ui.mjs';

const RECENT_KEY = 'hmp-paint-recent-effects';
const GROUP_ORDER = ['Adjust', 'Sharpen', 'Blur', 'Noise', 'Artistic', 'Sketch', 'Brush strokes', 'Comic', 'Photo looks', 'Stylize', 'Texture', 'Distort', 'Lens', 'Light', 'Render', 'Edge', 'Pixelate', 'Glitch', 'Weather', 'Frame', 'Other'];
const FEATURED = [/blurry/i, /sepia/i, /comic|cartoon/i, /oil/i, /pencil|sketch/i, /water ?colou?r/i, /vintage|old photo/i, /emboss/i, /glow/i, /posterize/i, /black and white/i, /pop art|halftone/i];

let all = null;
// Every effect: { id, name, group, params, preview, sizeChange, source: 'hmp'|'fx', meta }
export async function effectList(app) {
  if (all) return all;
  const fx = await loadFx();
  let fxl = [];
  try { fxl = fx?.list ? fx.list() : []; } catch { fxl = []; }
  const fxNames = new Set(fxl.map(m => m.name.toLowerCase()));
  const hasSepia = fxl.some(m => /sepia/i.test(m.name));
  const out = [];
  for (const m of hmpList()) {
    if (!m.available) continue;
    if (m.id === 'hmp:sepia' && hasSepia) continue; // "Sepia tone" is listed once: the tone pack's
    const e = { ...m, source: 'hmp', group: m.group || (m.menu === 'adjust' ? 'Adjust' : 'Other') };
    if (m.id === 'hmp:sepia') e.name = 'Sepia tone';
    if (m.id === 'hmp:vignette') e.group = 'Photo looks';
    if (m.id === 'hmp:look' && hasSepia) e.params = e.params.map(p => p.key === 'preset' ? { ...p, choices: p.choices.filter(([id]) => id !== 'sepia') } : p);
    if (fxNames.has(e.name.toLowerCase())) e.name += ' (classic)';
    out.push(e);
  }
  for (const m of fxl) out.push({ ...m, source: 'fx', group: m.group || 'Other' });
  all = out;
  app.fxModule = fx;
  return out;
}
export const groupsOf = list => { const g = [...new Set(list.map(e => e.group))]; return g.sort((a, b) => (GROUP_ORDER.indexOf(a) + 1 || 99) - (GROUP_ORDER.indexOf(b) + 1 || 99) || a.localeCompare(b)); };
export function featured(list) { const out = []; for (const re of FEATURED) { const e = list.find(x => re.test(x.name) && !out.includes(x)); if (e) out.push(e); } return out; }
export const recent = () => { try { return JSON.parse(localStorage.getItem(RECENT_KEY) || '[]'); } catch { return []; } };
const remember = id => { try { const r = [id, ...recent().filter(x => x !== id)].slice(0, 8); localStorage.setItem(RECENT_KEY, JSON.stringify(r)); } catch { /* private mode */ } };
const defaults = e => e.source === 'hmp' ? defaultsOf(e) : Object.fromEntries((e.params || []).map(p => [p.key, typeof p.default === 'object' && p.default ? JSON.parse(JSON.stringify(p.default)) : p.default]));

// Runs one effect on img (a copy is made; img is not changed). mask: Uint8Array of img's size or null.
export async function runEffect(app, e, img, params, { mask = null, signal, onProgress } = {}) {
  if (e.source === 'hmp') {
    const copy = { width: img.width, height: img.height, data: new Uint8ClampedArray(img.data) };
    runHmp(e, copy, params, app.scratch);
    return mask ? blendByMask(img, copy, mask) : copy;
  }
  const fx = app.fxModule || await loadFx();
  if (!fx?.run) throw Object.assign(new Error(STILL_ADDING), { friendly: true });
  return fx.run(e.id, img, params, { mask: e.sizeChange ? null : mask, signal, onProgress });
}

// The region an effect works on: the selection's box on the active layer, or the whole layer.
function target(app, e) {
  const l = app.layer;
  if (!l) return null;
  let r = layerRect(l);
  if (app.sel && !e.sizeChange) { const b = app.selBounds(); if (!b) return null; r = intersect(r, b); if (!r) return null; }
  return { l, r };
}
function selMask(app, r) {
  if (!app.sel) return null;
  const s = app.sel, m = new Uint8Array(r.w * r.h);
  for (let j = 0; j < r.h; j++) { const Y = r.y + j; if (Y < 0 || Y >= s.height) continue; for (let i = 0; i < r.w; i++) { const X = r.x + i; if (X >= 0 && X < s.width) m[j * r.w + i] = s.data[Y * s.width + X]; } }
  return m;
}

// Applies an effect to the active layer (inside a history step). Returns true when done.
export async function applyEffect(app, e, params) {
  const t = target(app, e);
  if (!t) { app.status(app.sel ? 'The selection is empty.' : 'There is no layer to work on.'); return false; }
  if (t.l.locked) { app.lockedNote(); return false; }
  let { l, r } = t;
  const margin = e.source === 'fx' && app.fxModule?.margin ? Math.ceil(app.fxModule.margin(e.id, params) || 0) : 0;
  if (margin > 0 && !app.sel) { // layer effects (shadow, glow, stroke) need room around the picture
    app.beginStep(e.name); app.padLayer(l, margin); r = layerRect(l);
  } else app.beginStep(e.name);
  const before = readRegion(l, r), mask = selMask(app, r);
  const ac = new AbortController(), big = r.w * r.h > 1.5e6;
  const stop = big ? app.progress('Applying ' + e.name + '…', () => ac.abort()) : null;
  try {
    const out = await runEffect(app, e, before, params, { mask, signal: ac.signal, onProgress: v => stop?.set(v) });
    if (e.sizeChange && (out.width !== r.w || out.height !== r.h)) {
      app.history.saveStructure();
      Object.assign(l, { width: out.width, height: out.height, data: new Uint8ClampedArray(out.data) });
    } else { app.history.touch(l, r); writeRegion(l, { width: r.w, height: r.h, data: out.data }, r.x, r.y); }
    app.view.invalidate(l, r);
    app.endStep();
    app.lastEffect = { e, params: JSON.parse(JSON.stringify(params)), layer: l, r, before };
    remember(e.id);
    return true;
  } catch (err) {
    app.cancelStep();
    if (err?.name === 'AbortError') { app.status('Stopped.'); return false; }
    app.fail(err, 'This effect could not be applied to this picture.');
    return false;
  } finally { stop?.done(); }
}

// Ctrl+F: the last effect again with the same settings.
export async function repeatLast(app) {
  const L = app.lastEffect; if (!L) { app.status('No effect has been used yet.'); return; }
  await applyEffect(app, L.e, L.params);
}
// Fade the last effect: mixes it with the picture before it, with an opacity and a blend mode.
export async function fadeLast(app) {
  const L = app.lastEffect;
  if (!L || !app.doc.layers.includes(L.layer) || L.layer.width < L.r.x - L.layer.x + L.r.w) { app.status('Fade works right after an effect.'); return; }
  const after = readRegion(L.layer, L.r);
  let opacity = 100, blend = 'normal';
  const show = () => {
    const base = { width: L.r.w, height: L.r.h, data: new Uint8ClampedArray(L.before.data) };
    compositeInto(base, after, blend, opacity / 100);
    writeRegion(L.layer, base, L.r.x, L.r.y); app.view.invalidate(L.layer, L.r);
  };
  const sel = h('select', { 'aria-label': 'Blend mode' }, BLENDS.map(([id, name]) => h('option', { value: id, textContent: name })));
  sel.addEventListener('change', () => { blend = sel.value; show(); });
  const body = h('div', {}, paramControls(app, [{ key: 'o', label: 'Opacity', type: 'int', min: 0, max: 100, step: 1, default: 100, unit: '%' }], { o: 100 }, v => { opacity = v.o; show(); }), h('label', { class: 'pt-field' }, h('span', { class: 'pt-label', textContent: 'Blend mode' }), sel));
  app.beginStep('Fade ' + L.e.name); app.history.touch(L.layer, L.r);
  const r = await openDialog(app, 'Fade ' + L.e.name, { body }).result;
  if (r === 'ok') { show(); app.endStep(); } else { writeRegion(L.layer, after, L.r.x, L.r.y); app.view.invalidate(L.layer, L.r); app.cancelStep(); }
}

/* ---------- live preview on the picture ---------- */
class Preview {
  constructor(app, e) {
    this.app = app; this.e = e; this.t = target(app, e); this.seq = 0; this.canvas = document.createElement('canvas');
    if (!this.t) return;
    const { l, r } = this.t, v = app.view;
    // big regions: the preview covers what is on screen (at full detail), or a smaller copy when zoomed far out
    let pr = r;
    if (r.w * r.h > 2e6) {
      const vis = intersect(r, { x: Math.floor(-v.px / v.zoom), y: Math.floor(-v.py / v.zoom), w: Math.ceil(v.W / v.zoom) + 1, h: Math.ceil(v.H / v.zoom) + 1 });
      pr = vis && vis.w * vis.h <= 2e6 ? vis : r;
    }
    this.pr = pr; this.k = pr.w * pr.h > 2e6 ? Math.sqrt(2e6 / (pr.w * pr.h)) : 1;
    this.src = readRegion(l, pr);
    if (this.k < 1) this.src = shrink(this.src, this.k);
    this.mask = selMask(app, pr); if (this.mask && this.k < 1) this.mask = shrinkMask(this.mask, pr.w, pr.h, this.src.width, this.src.height);
    this.fn = ctx => { if (!this.ready) return; ctx.clearRect(this.pr.x, this.pr.y, this.pr.w, this.pr.h); ctx.imageSmoothingEnabled = true; ctx.drawImage(this.canvas, this.pr.x, this.pr.y, this.pr.w, this.pr.h); };
    const list = v.extras.get(l) || []; list.push(this.fn); v.extras.set(l, list);
  }
  async update(params) {
    if (!this.t) return;
    const n = ++this.seq;
    this.ac?.abort(); this.ac = new AbortController();
    try {
      const out = await runEffect(this.app, this.e, this.src, params, { mask: this.mask, signal: this.ac.signal });
      if (n !== this.seq) return;
      if (this.e.sizeChange && (out.width !== this.src.width || out.height !== this.src.height)) { this.ready = false; this.app.view.invalidate(); return; }
      this.canvas.width = out.width; this.canvas.height = out.height;
      this.canvas.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(out.data), out.width, out.height), 0, 0);
      this.ready = true; this.app.view.invalidate();
    } catch (err) { if (err?.name !== 'AbortError' && n === this.seq) this.app.status(err?.friendly || err?.message === STILL_ADDING ? err.message : 'The preview could not be made for these settings.'); }
  }
  stop() { this.seq++; this.ac?.abort(); if (!this.t) return; const v = this.app.view, list = (v.extras.get(this.t.l) || []).filter(f => f !== this.fn); if (list.length) v.extras.set(this.t.l, list); else v.extras.delete(this.t.l); v.invalidate(); }
}
function shrink(img, k) {
  const w = Math.max(1, Math.round(img.width * k)), hh = Math.max(1, Math.round(img.height * k));
  const a = document.createElement('canvas'); a.width = img.width; a.height = img.height; a.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(img.data), img.width, img.height), 0, 0);
  const b = document.createElement('canvas'); b.width = w; b.height = hh; const g = b.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(a, 0, 0, w, hh);
  return { width: w, height: hh, data: g.getImageData(0, 0, w, hh).data };
}
function shrinkMask(m, W, H, w, hh) { const out = new Uint8Array(w * hh); for (let j = 0; j < hh; j++) for (let i = 0; i < w; i++) out[j * w + i] = m[Math.min(H - 1, Math.floor(j * H / hh)) * W + Math.min(W - 1, Math.floor(i * W / w))]; return out; }

/* ---------- one effect with its settings (menus open this) ---------- */
export async function effectDialog(app, e, initial) {
  if (!app.layer) { app.status('There is no layer to work on.'); return; }
  const params = { ...defaults(e), ...(initial || {}) };
  if (!e.params?.length) { await applyEffect(app, e, params); return; }
  const pv = new Preview(app, e), live = h('input', { type: 'checkbox', checked: e.preview !== false });
  let timer = 0;
  const refresh = () => { clearTimeout(timer); if (live.checked) timer = setTimeout(() => pv.update(params), 60); };
  const pickPoint = cb => app.pickPointOnce(p => { const l = app.layer; cb({ x: Math.min(1, Math.max(0, (p.x - l.x) / l.width)), y: Math.min(1, Math.max(0, (p.y - l.y) / l.height)) }); });
  const controls = paramControls(app, e.params, params, refresh, { pickPoint });
  const previewBtn = h('button', { type: 'button', class: 'pt-mini', textContent: 'Preview now' });
  previewBtn.addEventListener('click', () => pv.update(params));
  live.addEventListener('change', () => { if (live.checked) pv.update(params); else { pv.ready = false; app.view.invalidate(); } });
  const body = h('div', {}, controls, h('div', { class: 'pt-previewrow' }, h('label', { class: 'pt-check' }, live, h('span', { textContent: 'Preview on the picture' })), previewBtn),
    app.sel ? h('p', { class: 'pt-hint', textContent: 'Only the selected part changes.' }) : null,
    e.preview === false ? h('p', { class: 'pt-hint', textContent: 'This effect takes a moment, so the preview runs when you press "Preview now".' }) : null);
  if (live.checked) pv.update(params);
  const d = openDialog(app, e.name, { body, buttons: [['Reset', 'reset'], ['OK', 'ok', { primary: true }], ['Cancel', 'cancel']], onButton: v => { if (v === 'reset') { Object.assign(params, defaults(e)); const fresh = paramControls(app, e.params, params, refresh, { pickPoint }); controls.replaceWith(fresh); refresh(); return false; } } });
  const r = await d.result;
  pv.stop();
  if (r === 'ok') await applyEffect(app, e, params);
}

/* ---------- the effects gallery ---------- */
export async function gallery(app, startGroup) {
  if (!app.layer) { app.status('There is no layer to work on.'); return; }
  const list = await effectList(app);
  if (!list.length) { app.status(STILL_ADDING); return; }
  const groups = groupsOf(list), feats = featured(list);
  let cur = feats[0] || list[0], params = defaults(cur), pv = null, timer = 0, group = startGroup || (feats.length ? 'Popular' : groups[0]);
  const search = h('input', { type: 'search', placeholder: 'Search effects', class: 'pt-search', 'aria-label': 'Search effects' });
  const side = h('div', { class: 'pt-gal-groups', role: 'list' }), grid = h('div', { class: 'pt-gal-grid' }), right = h('div', { class: 'pt-gal-params' });
  const title = h('div', { class: 'pt-gal-title' });
  const live = h('input', { type: 'checkbox', checked: true });
  const thumbSrc = makeThumbSource(app);
  const thumbs = new Map();
  const groupBtn = (name, label = name) => { const b = h('button', { type: 'button', class: 'pt-gal-group' + (name === group ? ' on' : ''), textContent: label, role: 'listitem' }); b.addEventListener('click', () => { group = name; search.value = ''; fill(); }); return b; };
  const fillGroups = () => { side.replaceChildren(...(feats.length ? [groupBtn('Popular', '★ Popular')] : []), ...(recent().length ? [groupBtn('Recent', 'Recent')] : []), ...groups.map(g => groupBtn(g))); };
  const shown = () => {
    const q = search.value.trim().toLowerCase();
    if (q) return list.filter(e => e.name.toLowerCase().includes(q) || e.group.toLowerCase().includes(q));
    if (group === 'Popular') return feats;
    if (group === 'Recent') return recent().map(id => list.find(e => e.id === id)).filter(Boolean);
    const g = list.filter(e => e.group === group);
    if (group === 'Sharpen') g.sort((a, b) => (/blurry/i.test(b.name) ? 1 : 0) - (/blurry/i.test(a.name) ? 1 : 0)); // "Fix blurry photo" first
    return g;
  };
  const queue = [];
  let running = false;
  const pump = async () => {
    if (running) return; running = true;
    while (queue.length) {
      const [e, cv] = queue.shift();
      if (!cv.isConnected || thumbs.get(e.id)) continue;
      try {
        const out = await runEffect(app, e, thumbSrc, defaults(e), {});
        thumbs.set(e.id, out);
        drawThumb(cv, out);
      } catch { const g = cv.getContext('2d'); g.fillStyle = '#eee'; g.fillRect(0, 0, cv.width, cv.height); }
      await new Promise(r => setTimeout(r, 0));
    }
    running = false;
  };
  const fill = () => {
    fillGroups();
    const items = shown();
    grid.replaceChildren(...items.map(e => {
      const cv = h('canvas', { width: 88, height: 66, class: 'pt-thumb' });
      const b = h('button', { type: 'button', class: 'pt-gal-item' + (e === cur ? ' on' : ''), title: e.name }, cv, h('span', { textContent: e.name }));
      b.addEventListener('click', () => choose(e));
      b.addEventListener('dblclick', () => choose(e, true));
      const done = thumbs.get(e.id);
      if (done) drawThumb(cv, done); else { drawThumb(cv, thumbSrc, true); queue.push([e, cv]); }
      return b;
    }));
    if (!items.length) grid.append(h('p', { class: 'pt-hint', textContent: 'No effect has that name.' }));
    pump();
  };
  const refresh = () => { clearTimeout(timer); if (live.checked && cur.preview !== false) timer = setTimeout(() => pv?.update(params), 80); };
  const pickPoint = cb => app.pickPointOnce(p => { const l = app.layer; cb({ x: Math.min(1, Math.max(0, (p.x - l.x) / l.width)), y: Math.min(1, Math.max(0, (p.y - l.y) / l.height)) }); });
  const choose = (e, applyNow) => {
    cur = e; params = defaults(e);
    pv?.stop(); pv = new Preview(app, e);
    title.textContent = e.name;
    const previewBtn = h('button', { type: 'button', class: 'pt-mini', textContent: 'Preview now' });
    previewBtn.addEventListener('click', () => pv.update(params));
    right.replaceChildren(title, e.params?.length ? paramControls(app, e.params, params, refresh, { pickPoint }) : h('p', { class: 'pt-hint', textContent: 'This effect has no settings.' }),
      h('div', { class: 'pt-previewrow' }, h('label', { class: 'pt-check' }, live, h('span', { textContent: 'Preview on the picture' })), previewBtn),
      e.preview === false ? h('p', { class: 'pt-hint', textContent: 'This effect takes a moment: press "Preview now" to see it.' }) : null);
    for (const b of grid.querySelectorAll('.pt-gal-item')) b.classList.toggle('on', b.title === e.name);
    if (live.checked && e.preview !== false) pv.update(params);
    if (applyNow) d.close('ok');
  };
  live.addEventListener('change', () => { if (live.checked) pv?.update(params); else if (pv) { pv.ready = false; app.view.invalidate(); } });
  search.addEventListener('input', fill);
  const body = h('div', { class: 'pt-gallery' }, h('div', { class: 'pt-gal-left' }, search, side), grid, right);
  const d = openDialog(app, 'Effects', { body, wide: true, cls: 'pt-gallery-dlg', buttons: [['Apply', 'ok', { primary: true }], ['Cancel', 'cancel']] });
  fill(); choose(cur);
  const r = await d.result;
  pv?.stop(); queue.length = 0;
  if (r === 'ok') await applyEffect(app, cur, params);
}
// A small copy of the active layer (or the selected part) for the thumbnails.
function makeThumbSource(app) {
  const l = app.layer, b = app.sel ? app.selBounds() : null, r = b ? intersect(layerRect(l), b) || layerRect(l) : layerRect(l);
  const src = readRegion(l, r), k = Math.min(1, 132 / Math.max(r.w, r.h));
  return k < 1 ? shrink(src, k) : src;
}
function drawThumb(cv, img, dim) {
  const g = cv.getContext('2d'); g.clearRect(0, 0, cv.width, cv.height);
  g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height);
  const t = document.createElement('canvas'); t.width = img.width; t.height = img.height;
  t.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(img.data), img.width, img.height), 0, 0);
  const k = Math.min(cv.width / img.width, cv.height / img.height), w = img.width * k, hh = img.height * k;
  g.imageSmoothingQuality = 'high'; g.globalAlpha = dim ? 0.35 : 1; g.drawImage(t, (cv.width - w) / 2, (cv.height - hh) / 2, w, hh); g.globalAlpha = 1;
}
