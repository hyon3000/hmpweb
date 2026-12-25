// Group C, checklist 21: adjustment layers (Photoshop's Layer > New adjustment layer). An adjustment layer has no pixels:
// it changes the colours of everything below it (or, clipped, only of the layer below), through its mask, with its own
// opacity and blend mode. Double-click its thumbnail to change the settings. The colour code is Paint's own (adjust-kinds.mjs).
//
// Drawing: the layers below are already in the target canvas, so draw() reads them back, adjusts them and puts the result
// on top with 'source-atop' (the picture keeps its transparency). On screen the adjusted copy is kept, and the next frame
// redoes only the rectangle that changed below (painting on a lower layer stays fast). Saved files and merges get the full
// picture adjusted at full size.
import { ADJUST, isAdjust, effectsNow, effects, loadRunner, copyImage, isScreen, targetRect, canvasOf, resetCtx, drawMatte, diffBox, historyKey, openTiles } from './common.mjs?v=983fb691';
import { KINDS, KIND, resolveKind, kindRunner, defaultParams } from './adjust-kinds.mjs?v=cac34fbf';

const previews = new WeakMap(); // layer -> { params, ver } while its settings window is open (not in the history)
// layer -> { by: canvas -> what that screen showed last, last } (see screenAdjusted): one entry per view, so a second view
// (Window > New view) does not make the other one work the adjustment out again at every redraw
const screens = new WeakMap();
const screenOf = (l, canvas) => screens.get(l)?.by.get(canvas) || null;
function keepScreen(l, canvas, s) { let e = screens.get(l); if (!e) screens.set(l, e = { by: new WeakMap(), last: null }); e.by.set(canvas, s); e.last = s; }
export const settingsOf = l => { const a = l?.ext?.adjust; const pv = previews.get(l); return a ? { kind: a.kind, params: pv ? pv.params : a.params, key: pv ? 'p' + pv.ver : a } : null; };

function runnerFor(view, l) {
  const s = settingsOf(l); if (!s) return null;
  const list = effectsNow(view.app, () => view.invalidate()); if (!list) return null;
  const r = resolveKind(s.kind, list);
  return r ? { run: kindRunner(view.app, r, s.params, () => { screens.delete(l); view.invalidate(); }), key: s.key } : null;
}
// adjusted pixels with alpha 255 (so 'source-atop' with the mask x opacity mixes them by exactly that amount)
function opaqueAdjusted(run, img) {
  let out = run(img);
  if (out.data === img.data) out = copyImage(out);
  const d = out.data;
  for (let i = 3; i < d.length; i += 4) d[i] = 255;
  return out;
}
function screenAdjusted(l, c, R, m, a, below) {
  let s = screenOf(l, c.canvas);
  const mk = m.join(',');
  if (!s || s.canvas !== c.canvas || s.R.x !== R.x || s.R.y !== R.y || s.R.w !== R.w || s.R.h !== R.h || s.mk !== mk || s.key !== a.key) {
    const out = opaqueAdjusted(a.run, below);
    const T = canvasOf(R.w, R.h, s?.T), tg = T.getContext('2d'), adj = new ImageData(out.data, R.w, R.h);
    tg.putImageData(adj, 0, 0);
    s = { canvas: c.canvas, R: { ...R }, mk, key: a.key, T, tg, adj, prev: new Uint32Array(below.data.slice().buffer), full: (s?.full || 0) + 1, part: s?.part || 0, T2: s?.T2, MC: s?.MC, S: s?.S, changed: 'all' };
    keepScreen(l, c.canvas, s);
    return s;
  }
  screens.get(l).last = s;
  const cur = new Uint32Array(below.data.buffer), box = diffBox(cur, s.prev, R.w, R.h);
  s.changed = box;
  if (box) { // only the part that changed below is adjusted again
    const part = { width: box.w, height: box.h, data: new Uint8ClampedArray(box.w * box.h * 4) };
    for (let j = 0; j < box.h; j++) part.data.set(below.data.subarray(((box.y + j) * R.w + box.x) * 4, ((box.y + j) * R.w + box.x + box.w) * 4), j * box.w * 4);
    const out = opaqueAdjusted(a.run, part);
    for (let j = 0; j < box.h; j++) {
      s.adj.data.set(out.data.subarray(j * box.w * 4, (j + 1) * box.w * 4), ((box.y + j) * R.w + box.x) * 4);
      s.prev.set(cur.subarray((box.y + j) * R.w + box.x, (box.y + j) * R.w + box.x + box.w), (box.y + j) * R.w + box.x);
    }
    s.tg.putImageData(s.adj, 0, 0, box.x, box.y, box.w, box.h);
    s.part++;
  }
  return s;
}
// A mask that shows everything (a new adjustment layer's white mask) costs nothing
export function maskFull(mask, d) {
  if ((mask.background ?? 0) !== 255 && !(mask.x <= 0 && mask.y <= 0 && mask.x + mask.width >= d.width && mask.y + mask.height >= d.height)) return false;
  const a = mask.data, n4 = (a.byteOffset % 4 === 0) ? a.length >> 2 : 0, w = n4 ? new Uint32Array(a.buffer, a.byteOffset, n4) : null;
  for (let i = 0; i < n4; i++) if (w[i] !== 0xffffffff) return false;
  for (let i = n4 * 4; i < a.length; i++) if (a[i] !== 255) return false;
  return true;
}
// On screen: the adjusted copy through the mask, kept and changed only where the copy or the mask changed
function screenMasked(view, o, l, s, mask, m, smooth) {
  const h = view.app.history, hk = historyKey(h), R = s.R, mm = s.mm;
  if (!mm || mm.mask !== mask || mm.data !== mask.data || mm.x !== mask.x || mm.y !== mask.y || mm.mk !== s.mk || mm.hk !== hk || mm.bg !== mask.background || mm.R !== R || openTiles(h, mask.data).length) {
    const full = maskFull(mask, view.doc); // (the Move tool moves a mask by changing its x and y)
    s.mm = { mask, data: mask.data, x: mask.x, y: mask.y, mk: s.mk, hk, bg: mask.background, R, full };
    if (!full) {
      const mt = drawMatte(view, o, mask, m, smooth);
      s.MC = canvasOf(R.w, R.h, s.MC); const g = s.MC.getContext('2d'); resetCtx(g); g.clearRect(0, 0, R.w, R.h); g.drawImage(mt, R.x, R.y, R.w, R.h, 0, 0, R.w, R.h);
    }
    s.changed = 'all';
  }
  if (s.mm.full) return s.T;
  if (s.changed) {
    const b = s.changed === 'all' ? { x: 0, y: 0, w: R.w, h: R.h } : s.changed;
    s.T2 = canvasOf(R.w, R.h, s.T2); const g = s.T2.getContext('2d'); resetCtx(g);
    g.clearRect(b.x, b.y, b.w, b.h); g.drawImage(s.T, b.x, b.y, b.w, b.h, b.x, b.y, b.w, b.h);
    g.globalCompositeOperation = 'destination-in'; g.drawImage(s.MC, b.x, b.y, b.w, b.h, b.x, b.y, b.w, b.h); resetCtx(g);
  }
  return s.T2;
}
// Draws the adjustment onto c (which holds the layers below). force: { opacity, op } from a clipping group.
export function drawAdjustment(c, l, m, o, view, force = {}) {
  const a = runnerFor(view, l); if (!a?.run) return;
  const cw = c.canvas.width, ch = c.canvas.height, screen = isScreen(view, c);
  const R = screen ? targetRect(m, view.doc.width, view.doc.height, cw, ch) : { x: 0, y: 0, w: cw, h: ch };
  if (!R) return;
  resetCtx(c);
  const below = c.getImageData(R.x, R.y, R.w, R.h);
  const opacity = force.opacity ?? l.opacity ?? 1, mask = l.mask && l.mask.enabled !== false ? l.mask : null, blend = l.blend || 'normal';
  let src, temp = [];
  if (screen) {
    const s = screenAdjusted(l, c, R, m, a, below);
    src = mask ? screenMasked(view, o, l, s, mask, m, c.imageSmoothingEnabled) : s.T;
  } else {
    const T = canvasOf(R.w, R.h); T.getContext('2d').putImageData(new ImageData(opaqueAdjusted(a.run, below).data, R.w, R.h), 0, 0);
    src = T; temp.push(T);
    if (mask && !maskFull(mask, view.doc)) { // the mask says where (and how much) the adjustment shows
      const mt = drawMatte(view, o, mask, m, c.imageSmoothingEnabled), g = T.getContext('2d');
      g.globalCompositeOperation = 'destination-in'; g.drawImage(mt, -R.x, -R.y); resetCtx(g);
    }
  }
  if (blend === 'normal') { c.globalAlpha = opacity; c.globalCompositeOperation = 'source-atop'; c.drawImage(src, R.x, R.y); }
  else { // blend modes: mix on an opaque copy of the picture below, then put the colours back with its own transparency
    const S = canvasOf(R.w, R.h, screen ? (screenOf(l, c.canvas).S ||= document.createElement('canvas')) : null), g = S.getContext('2d');
    const op = new Uint8ClampedArray(below.data); for (let i = 3; i < op.length; i += 4) op[i] = 255;
    resetCtx(g); g.putImageData(new ImageData(op, R.w, R.h), 0, 0);
    g.globalAlpha = opacity; g.globalCompositeOperation = blend; g.drawImage(src, 0, 0); resetCtx(g);
    c.save(); c.beginPath(); c.rect(R.x, R.y, R.w, R.h); c.clip(); c.globalCompositeOperation = 'source-in'; c.drawImage(S, R.x, R.y); c.restore();
    if (!screen) temp.push(S);
  }
  resetCtx(c);
  for (const t of temp) t.width = 0;
}
// For tests and the timing check: how often a screen (canvas: that view's; default: the one drawn last) redid everything and
// how often only a part
export const screenStats = (l, canvas) => { const s = canvas ? screenOf(l, canvas) : screens.get(l)?.last; return s ? { full: s.full, part: s.part } : null; };

// The thumbnail: Photoshop's half-black circle (the name says which adjustment it is)
function thumb(cv) {
  const g = cv.getContext('2d'), W = cv.width, H = cv.height, r = H * 0.36, cx = W / 2, cy = H / 2;
  g.fillStyle = '#fff'; g.fillRect(0, 0, W, H);
  g.fillStyle = '#2b2f36'; g.beginPath(); g.arc(cx, cy, r, Math.PI / 2, Math.PI * 1.5); g.closePath(); g.fill();
  g.strokeStyle = '#2b2f36'; g.lineWidth = 1.5; g.beginPath(); g.arc(cx, cy, r, 0, Math.PI * 2); g.stroke();
  return true;
}
const uniqueName = (paint, base) => { const names = new Set(paint.layers.map(l => l.name)); let n = 1; while (names.has(`${base} ${n}`)) n++; return `${base} ${n}`; };

export async function newAdjustment(paint, kind) {
  const k = KIND.get(kind), r = resolveKind(kind, await effects(paint.app));
  if (!r) { paint.toast(`${k?.name || 'This adjustment'} is not available in this version of Paint yet.`); return null; }
  for (const e of r.effects) await loadRunner(paint.app, e);
  const d = paint.doc, name = uniqueName(paint, k.name), sel = paint.selection;
  const l = paint.createLayer(1, 1, { name });
  l.ext = { type: ADJUST, adjust: { kind, params: defaultParams(r.params) } };
  // a new adjustment layer gets a white mask (Photoshop): with a selection, only the selected part changes
  l.mask = sel ? { x: 0, y: 0, width: d.width, height: d.height, data: new Uint8Array(sel.data), background: 0, enabled: true }
    : { x: 0, y: 0, width: d.width, height: d.height, data: new Uint8Array(d.width * d.height).fill(255), background: 255, enabled: true };
  await paint.step('New adjustment layer: ' + k.name, () => { paint.addLayer(l, { name }); if (sel) paint.setSelection(null); }, { selection: !!sel });
  editAdjustment(paint, l, { isNew: true });
  return l;
}

// The settings window (modeless, beside the picture, live on the canvas). OK keeps the change as one undo step.
export async function editAdjustment(paint, l, { isNew = false } = {}) {
  if (!isAdjust(l)) return;
  const a = l.ext.adjust, k = KIND.get(a.kind), r = resolveKind(a.kind, await effects(paint.app));
  if (!r) { paint.toast(`${k?.name || 'This adjustment'} is not available in this version of Paint, so its settings cannot be changed here.`); return; }
  for (const e of r.effects) await loadRunner(paint.app, e);
  const ui = paint.ui, values = { ...defaultParams(r.params), ...JSON.parse(JSON.stringify(a.params || {})) }, pv = { params: values, ver: 0 };
  previews.set(l, pv);
  const redraw = () => { pv.ver++; paint.view.invalidate(); };
  let controls = r.params.length ? ui.paramControls(r.params, values, redraw) : ui.hint('This adjustment has no settings.');
  const clip = ui.h('input', { type: 'checkbox', checked: !!l.clip }), clipRow = ui.h('label', { class: 'pt-field pt-check' }, clip, ui.h('span', { textContent: 'Only change the layer below (clipping mask)' }));
  const body = ui.h('div', { class: 'pt-effect pt-live-adjust' }, controls, clipRow, ui.hint('Paint on the layer mask (its white thumbnail) to choose where the picture changes.'));
  const dlg = paint.dialog(k.name, { body, cls: 'pt-effect-dlg pt-side', modal: false, buttons: [['Reset', 'reset'], ['OK', 'ok', { primary: true }], ['Cancel', 'cancel']],
    onButton: v => { if (v !== 'reset') return; for (const key of Object.keys(values)) delete values[key]; Object.assign(values, defaultParams(r.params)); const fresh = r.params.length ? ui.paramControls(r.params, values, redraw) : controls; controls.replaceWith(fresh); controls = fresh; redraw(); return false; } });
  const res = await dlg.result;
  previews.delete(l); screens.delete(l);
  const alive = paint.layers.includes(l);
  if (res === 'ok' && alive) {
    const changed = JSON.stringify(values) !== JSON.stringify(a.params) || !!l.clip !== clip.checked;
    if (changed) paint.setLayer(l, { ext: { ...l.ext, adjust: { kind: a.kind, params: JSON.parse(JSON.stringify(values)) } }, clip: clip.checked && paint.layers.indexOf(l) > 0 }, 'Change ' + k.name.toLowerCase());
  } else if (res !== 'ok' && isNew && alive) { // Cancel on a new adjustment layer takes it away again
    const names = paint.historyNames;
    if (names[paint.historyIndex - 1] === 'New adjustment layer: ' + k.name && paint.layers.includes(l)) paint.undo(); else paint.removeLayer(l);
  }
  paint.view.invalidate();
}

export default {
  id: 'live.adjust',
  name: 'Adjustment layers',
  setup(paint) {
    paint.addStyle(new URL('./live.css?v=3600acf1', import.meta.url));
    paint.addLayerType({
      type: ADJUST, pixels: false, mark: '◐',
      note: 'This is an adjustment layer: it has no pixels. Paint on its mask (the white thumbnail) to choose where it changes the picture, or pick a picture layer.',
      draw: drawAdjustment,
      thumb: thumb,
      edit: l => editAdjustment(paint, l),
    });
    // the kinds this Paint has the code for (Selective colour once group E's effect is there; Colour lookup with a look or a .cube reader)
    const items = async () => {
      const list = await effects(paint.app), out = [];
      for (const k of KINDS) {
        if (!k) { if (out.length && out[out.length - 1] !== '-') out.push('-'); continue; }
        if (list.length && !resolveKind(k.kind, list)) continue;
        out.push({ label: k.name + '…', run: p => newAdjustment(p, k.kind) });
      }
      if (out[out.length - 1] === '-') out.pop();
      return out;
    };
    paint.addMenuItem({ menu: 'Layer', label: 'New adjustment layer', after: 'New layer', sub: items });
    paint.addMenuItem({ menu: 'Adjustments', label: 'New adjustment layer', separator: 'before', sub: items });
    paint.addMenuItem({ menu: 'Layer', label: 'Adjustment layer settings…', after: 'New adjustment layer', enabled: p => isAdjust(p.layer), run: p => editAdjustment(p, p.layer) });
    paint.on('doc', () => effectsNow(paint.app));
  },
};
