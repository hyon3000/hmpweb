// View > Proof colours and Gamut warning (Photoshop's names): the picture is shown as it comes out through a CMYK profile
// (or as 8-bit Lab), computed by Little CMS from what is on screen. Loaded by modes.mjs when a proof is first used.
// The proof is drawn on the overlay, under the selection outline, guides and tool marks; while a button is held on the
// picture (painting) the normal colours show, and the proof comes back when it is let go.
import { proofer, INTENTS, DEFAULT_CMYK_NAME } from './cms.mjs?v=0';
import { parseIcc } from './icc.mjs?v=0';
import { viewState, MODE_KEY } from './modes.mjs?v=0';

const loaded = []; // CMYK profiles loaded in this visit: [{ name, icc }]
let overlay = null, cache = null, tf = null, tfKey = '', busy = false, queued = false, hooked = false, current = null;

const keyOf = v => [v.zoom, v.px, v.py, v.cv?.width, v.cv?.height, v.dpr].join('|');
const setupKey = (s, gamut) => s.kind === 'lab' ? 'lab' : [s.name, s.icc?.length || 0, s.intent, s.bpc, gamut].join('|');
function setupOf(paint) {
  const v = viewState(paint.doc);
  if (!v.setup) { const m = paint.docData(MODE_KEY); v.setup = m?.mode === 'lab' ? { kind: 'lab' } : { kind: 'cmyk', ...(m?.cmyk || { name: DEFAULT_CMYK_NAME, icc: null, intent: 'relative', bpc: true }) }; }
  return v.setup;
}

// Turns the proof (which 'proof') or the gamut warning ('gamut') on or off for the open picture.
export async function toggle(paint, which) {
  const v = viewState(paint.doc), s = setupOf(paint);
  if (which === 'gamut' && !v.gamut && s.kind === 'lab') { paint.toast('Every colour fits in Lab, so there is nothing to warn about. Choose a CMYK profile in View > Proof setup.'); return; }
  v[which] = !v[which];
  await refresh(paint);
  if (v.proof && which === 'proof') paint.toast('Proof colours: ' + (s.kind === 'lab' ? '8-bit Lab' : s.name) + '. View > Proof setup changes it.');
}

// Brings the overlay up to date with the picture (after changes, zoom, scroll, another picture).
export async function refresh(paint) {
  const app = paint.app, v = viewState(paint.doc), on = v.proof || v.gamut;
  current = paint;
  if (!on) { stop(paint); return; }
  const s = setupOf(paint), key = setupKey(s, v.gamut);
  if (!tf || tfKey !== key) {
    tf?.free(); tf = null; tfKey = key; cache = null;
    tf = await proofer(s.kind === 'lab' ? { lab: true } : { icc: s.icc, intent: s.intent, bpc: s.bpc, gamut: v.gamut });
    if (!tf) { v.proof = v.gamut = false; paint.toast('Proof colours need a newer browser here.'); stop(paint); return; }
  }
  if (!overlay) overlay = paint.addOverlay((o, view) => { if (!cache || busy || cache.key !== keyOf(view)) return; o.globalCompositeOperation = 'destination-over'; o.drawImage(cache.canvas, 0, 0); });
  if (!hooked && app.view?.stage) { // painting: show the live picture while the button is held
    hooked = true;
    app.view.stage.addEventListener('pointerdown', () => { busy = true; app.view.drawOverlay(); }, true);
    const up = () => { if (!busy) return; busy = false; if (current) schedule(current); };
    addEventListener('pointerup', up, true); addEventListener('pointercancel', up, true);
  }
  schedule(paint);
}
function schedule(paint) { if (queued) return; queued = true; requestAnimationFrame(() => requestAnimationFrame(() => { queued = false; try { compute(paint); } catch (e) { console.warn('[paint] proof', e); } })); }
function stop(paint) { overlay?.(); overlay = null; cache = null; tf?.free(); tf = null; tfKey = ''; paint.app.view?.drawOverlay(); }

// The proof of what the view shows now: the composite the view drew (read only), through the proof, over the backdrop.
function compute(paint) {
  const v = paint.app.view, d = paint.doc;
  if (!tf || !v?.comp || !d) return;
  if (v.channel && v.channel !== 'rgb') { cache = null; v.drawOverlay(); return; } // a single channel is shown: no proof
  if (v.rotatePreview || paint.app.quickMask) { cache = null; v.drawOverlay(); return; }
  const cw = v.comp.width, ch = v.comp.height;
  const x0 = Math.max(0, Math.floor(v.sx(0))), y0 = Math.max(0, Math.floor(v.sy(0))), x1 = Math.min(cw, Math.ceil(v.sx(d.width))), y1 = Math.min(ch, Math.ceil(v.sy(d.height)));
  if (x1 <= x0 || y1 <= y0) { cache = null; return; }
  const w = x1 - x0, h = y1 - y0, img = v.comp.getContext('2d').getImageData(x0, y0, w, h);
  tf.apply(img.data, w * h);
  const c = cache?.canvas || document.createElement('canvas');
  if (c.width !== cw || c.height !== ch) { c.width = cw; c.height = ch; }
  const g = c.getContext('2d');
  g.clearRect(0, 0, cw, ch);
  g.fillStyle = '#fff'; g.fillRect(x0, y0, w, h);
  if (v.checker) { g.fillStyle = v.checker; g.fillRect(x0, y0, w, h); }
  const t = document.createElement('canvas'); t.width = w; t.height = h; t.getContext('2d').putImageData(img, 0, 0);
  g.drawImage(t, x0, y0); t.width = 0;
  cache = { canvas: c, key: keyOf(v) };
  v.drawOverlay();
}

/* ---------- dialogs ---------- */
// The CMYK settings (Photoshop's Color Settings / Proof setup in short): profile, rendering intent, black point compensation.
// Resolves { name, icc (bytes or null for the built-in Coated FOGRA39), intent, bpc } or null (Cancel).
export async function cmykDialog(paint, title, cur, { extra = null } = {}) {
  const ui = paint.ui, h = ui.h;
  const s = { name: cur?.name || DEFAULT_CMYK_NAME, icc: cur?.icc || null, intent: cur?.intent || 'relative', bpc: cur?.bpc !== false };
  if (s.icc && !loaded.some(p => p.icc === s.icc)) loaded.push({ name: s.name, icc: s.icc });
  const pick = h('select', { 'aria-label': 'CMYK profile' });
  const fill = () => { pick.replaceChildren(h('option', { value: '-1', textContent: DEFAULT_CMYK_NAME + ' (ISO 12647-2, coated paper)' }), ...loaded.map((p, i) => h('option', { value: String(i), textContent: p.name }))); const k = loaded.findIndex(p => p.icc === s.icc); pick.value = String(s.icc ? k : -1); };
  fill();
  pick.addEventListener('change', () => { const k = +pick.value; if (k < 0) { s.name = DEFAULT_CMYK_NAME; s.icc = null; } else { s.name = loaded[k].name; s.icc = loaded[k].icc; } });
  const load = h('button', { type: 'button', class: 'pt-mini', textContent: 'Load a profile…', title: 'Use a CMYK profile (.icc) from your printer or print shop' });
  const note = ui.hint('');
  load.addEventListener('click', async () => {
    try {
      const f = await paint.files.pick('.icc,.icm');
      if (!f) return;
      if (f.size > 16 * 1048576) { note.textContent = 'That file is too big to be a colour profile.'; return; }
      const bytes = new Uint8Array(await f.arrayBuffer()), p = parseIcc(bytes);
      if (!p) { note.textContent = 'That file is not a colour profile.'; return; }
      if (p.space !== 'CMYK') { note.textContent = 'That is ' + (p.space === 'RGB' ? 'an RGB' : 'a ' + p.space) + ' profile; choose a CMYK one.'; return; }
      const name = p.desc || f.name.replace(/\.(icc|icm)$/i, '');
      loaded.push({ name, icc: bytes }); s.name = name; s.icc = bytes; fill(); note.textContent = '';
    } catch (e) { paint.fail(e, 'That profile could not be read.'); }
  });
  const values = { intent: s.intent, bpc: s.bpc };
  const box = ui.paramControls([
    { key: 'intent', label: 'Rendering intent', type: 'choice', choices: INTENTS.map(([id, name]) => [id, name]), default: 'relative' },
    { key: 'bpc', label: 'Black point compensation', type: 'bool', default: true },
  ], values, () => {});
  const body = h('div', {}, extra, h('label', { class: 'pt-field' }, h('span', { class: 'pt-label', textContent: 'Profile' }), pick, load), note, box,
    ui.hint('Ask your print shop which profile to use; ' + DEFAULT_CMYK_NAME + ' suits most offset printing on coated paper.'));
  const r = await paint.dialog(title, { body, buttons: [['OK', 'ok', { primary: true }], ['Cancel', 'cancel']] }).result;
  if (r !== 'ok') return null;
  return { name: s.name, icc: s.icc, intent: values.intent, bpc: !!values.bpc, kind: extra?.querySelector?.('select')?.value || 'cmyk' };
}

// View > Proof setup: proof with a CMYK profile or as 8-bit Lab.
export async function setupDialog(paint) {
  const v = viewState(paint.doc), s = setupOf(paint), h = paint.ui.h;
  const kind = h('select', { 'aria-label': 'Proof with' }, h('option', { value: 'cmyk', textContent: 'CMYK printing' }), h('option', { value: 'lab', textContent: '8-bit Lab' }));
  kind.value = s.kind;
  const extra = h('label', { class: 'pt-field' }, h('span', { class: 'pt-label', textContent: 'Proof with' }), kind);
  const r = await cmykDialog(paint, 'Proof setup', s.kind === 'cmyk' ? s : null, { extra });
  if (!r) return;
  v.setup = r.kind === 'lab' ? { kind: 'lab' } : { kind: 'cmyk', name: r.name, icc: r.icc, intent: r.intent, bpc: r.bpc };
  v.proof = true;
  await refresh(paint);
}
