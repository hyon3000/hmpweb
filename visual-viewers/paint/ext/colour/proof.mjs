// View > Proof colours and Gamut warning (Photoshop's names): the picture is shown as it comes out through a CMYK profile
// (or as 8-bit Lab), computed by Little CMS from what is on screen. Loaded by modes.mjs when a proof is first used.
// The proof is drawn on the overlay, under the selection outline, guides and tool marks; while a button is held on the
// picture (painting) the normal colours show, and the proof comes back when it is let go.
import { proofer, INTENTS, DEFAULT_CMYK_NAME } from './cms.mjs?v=d1c07f41';
import { parseIcc } from './icc.mjs?v=90be4d52';
import { viewState, MODE_KEY } from './modes.mjs?v=3d7f29fc';

const loaded = []; // CMYK profiles loaded in this visit: [{ name, icc }]
let overlay = null, tf = null, tfKey = '', busy = false, queued = false, upHooked = false, current = null;
let caches = new WeakMap(); // per view of the picture (Window > New view): { canvas (null: nothing to show), key }
const hooked = new WeakSet(); // the views whose pointerdown hides the proof

const keyOf = v => [v.zoom, v.px, v.py, v.cv?.width, v.cv?.height, v.dpr, v.rot || 0, v.flipped ? 1 : 0].join('|');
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
    tf?.free(); tf = null; tfKey = key; caches = new WeakMap();
    tf = await proofer(s.kind === 'lab' ? { lab: true } : { icc: s.icc, intent: s.intent, bpc: s.bpc, gamut: v.gamut });
    if (!tf) { v.proof = v.gamut = false; paint.toast('Proof colours need a newer browser here.'); stop(paint); return; }
  }
  // the proof is a picture of the screen (the view may be turned: drawn without the overlay's turn); a view whose proof is
  // out of date (the second view zoomed, say) asks for a new one
  if (!overlay) overlay = paint.addOverlay((o, view) => {
    const c = caches.get(view);
    if (!c || c.key !== keyOf(view)) { if (!busy && current) schedule(current); return; }
    if (!c.canvas || busy) return;
    o.setTransform(1, 0, 0, 1, 0, 0); o.globalCompositeOperation = 'destination-over'; o.drawImage(c.canvas, 0, 0);
  });
  if (!upHooked) { upHooked = true; const up = () => { if (!busy) return; busy = false; if (current) schedule(current); }; addEventListener('pointerup', up, true); addEventListener('pointercancel', up, true); }
  hookView(app.view);
  schedule(paint);
}
function schedule(paint) { if (queued) return; queued = true; requestAnimationFrame(() => requestAnimationFrame(() => { queued = false; try { compute(paint); } catch (e) { console.warn('[paint] proof', e); } })); }
// painting in a view: show the live picture while the button is held
function hookView(v) { if (!v?.stage || hooked.has(v.stage)) return; hooked.add(v.stage); v.stage.addEventListener('pointerdown', () => { busy = true; v.drawOverlay(); }, true); }
function stop(paint) { overlay?.(); overlay = null; caches = new WeakMap(); tf?.free(); tf = null; tfKey = ''; paint.app.view?.drawOverlay(); }

// The proof of what each view shows now: the composite the view drew (read only), through the proof, over the backdrop.
function compute(paint) {
  const main = paint.app.view;
  for (const v of [main, ...(main?.mirrors || [])]) computeView(paint, v);
}
function computeView(paint, v) {
  const d = paint.doc;
  if (!tf || !v?.comp || !d) return;
  hookView(v);
  const none = () => { caches.set(v, { canvas: null, key: keyOf(v) }); v.drawOverlay(); };
  if (v.channel && v.channel !== 'rgb') return none(); // a single channel is shown: no proof
  if (v.rotatePreview || paint.app.quickMask) return none();
  // the picture's corners on screen (a turned or mirrored view too) and the box around them
  const cw = v.comp.width, ch = v.comp.height, m = v.viewMatrix?.() || [v.zoom * v.dpr, 0, 0, v.zoom * v.dpr, v.sx(0), v.sy(0)];
  const pts = [[0, 0], [d.width, 0], [d.width, d.height], [0, d.height]].map(([x, y]) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]);
  const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
  const x0 = Math.max(0, Math.floor(Math.min(...xs))), y0 = Math.max(0, Math.floor(Math.min(...ys))), x1 = Math.min(cw, Math.ceil(Math.max(...xs))), y1 = Math.min(ch, Math.ceil(Math.max(...ys)));
  if (x1 <= x0 || y1 <= y0) return none();
  const w = x1 - x0, h = y1 - y0, img = v.comp.getContext('2d').getImageData(x0, y0, w, h);
  tf.apply(img.data, w * h);
  const c = caches.get(v)?.canvas || document.createElement('canvas');
  if (c.width !== cw || c.height !== ch) { c.width = cw; c.height = ch; }
  const g = c.getContext('2d');
  g.clearRect(0, 0, cw, ch);
  g.save();
  if (v.turned) { g.beginPath(); pts.forEach(([x, y], i) => i ? g.lineTo(x, y) : g.moveTo(x, y)); g.closePath(); g.clip(); } // the paper is the turned picture
  g.fillStyle = '#fff'; g.fillRect(x0, y0, w, h);
  if (v.checker) { g.fillStyle = v.checker; g.fillRect(x0, y0, w, h); }
  g.restore();
  const t = document.createElement('canvas'); t.width = w; t.height = h; t.getContext('2d').putImageData(img, 0, 0);
  g.drawImage(t, x0, y0); t.width = 0;
  caches.set(v, { canvas: c, key: keyOf(v) });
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
  const fill = () => { pick.replaceChildren(h('option', { value: '-1', textContent: DEFAULT_CMYK_NAME }), ...loaded.map((p, i) => h('option', { value: String(i), textContent: p.name }))); const k = loaded.findIndex(p => p.icc === s.icc); pick.value = String(s.icc ? k : -1); };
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
    ui.hint('Ask your print shop which profile to use; ' + DEFAULT_CMYK_NAME + ' (ISO 12647-2) suits most offset printing on coated paper.'));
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
