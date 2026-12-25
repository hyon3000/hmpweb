// Paint: the Liquify window (Photoshop's Filter > Liquify). It fills Paint's window: the layer in a big view with its own
// zoom and scroll, a column of tools (each with its Photoshop key), a column of settings (brush, reconstruct, mask, view) and
// OK / Cancel. Nothing in the picture changes until OK; Cancel, Esc and × leave it as it was.
//
// Speed: the engine (liquify-field.mjs) bends a displacement field; the view is drawn only at screen size, from the smaller
// copy of the layer that fits the zoom, and each dab redraws only its own rectangle (the brush outline and the mesh are on
// a second canvas). Pointer moves are collected and worked off once per frame; the still tools (twirl, pucker, bloat,
// reconstruct, smooth) keep working while the button is held. The frame times are kept for stats().
//
// For tests the window carries a small hidden object, dlg._liquify: setTool(id), opts (size, density, pressure, rate),
// toClient(x, y) (picture point -> page position on the view), stats() -> { frames, avgMs, maxMs, p95Ms }, field(x, y) ->
// { dx, dy } and freezeAt(x, y) at a picture point.
import { LiquifyField, Stroke, TOOLS, DEFAULTS, buildLevels, renderView, viewRect, falloff, tool as toolInfo } from './liquify-field.mjs?v=5bc15cc2';
import { ZOOMS } from '../../paint-view.mjs?v=559e5be6';

const svg = inner => `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`;
const CW_ARROW = '<path d="M19 12a7 7 0 1 1-3-5.7"/><path d="M14.8 3 16 6.3h-3.5"/>';
const ICONS = {
  warp: '<circle cx="6.5" cy="16" r="3"/><path d="M9.5 15c3-.5 4-5 7.5-6"/><path d="M14 6.4 17.4 9 15 12.2"/>',
  reconstruct: '<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>',
  smooth: '<path d="M3 12c3-4 6-4 9 0s6 4 9 0"/>',
  twirl: CW_ARROW + '<circle cx="12" cy="12" r="1.6"/>',
  'twirl-ccw': '<g transform="matrix(-1 0 0 1 24 0)">' + CW_ARROW + '</g><circle cx="12" cy="12" r="1.6"/>',
  pucker: '<circle cx="12" cy="12" r="1.6"/><path d="M4 4l5 5M20 4l-5 5M4 20l5-5M20 20l-5-5"/><path d="M9 6v3H6M15 6v3h3M9 18v-3H6M15 18v-3h3"/>',
  bloat: '<circle cx="12" cy="12" r="1.6"/><path d="M9 9 4 4M15 9l5-5M9 15l-5 5M15 15l5 5"/><path d="M4 8V4h4M20 8V4h-4M4 16v4h4M20 16v4h-4"/>',
  push: '<path d="M19 20V4"/><path d="M16.5 6.5 19 4l2.5 2.5"/><path d="M15 12H4"/><path d="M8 8l-4 4 4 4"/>',
  freeze: '<path d="M12 3v18M4.2 7.5l15.6 9M4.2 16.5l15.6-9"/><path d="M9.5 4.5 12 6.5l2.5-2M9.5 19.5l2.5-2 2.5 2"/>',
  thaw: '<path d="M12 3.5s-6 6.8-6 10.8a6 6 0 0 0 12 0c0-4-6-10.8-6-10.8z"/>',
  hand: '<path d="M12 3v18M3 12h18"/><path d="M9 6l3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3M18 9l3 3-3 3"/>',
  zoom: '<circle cx="10.5" cy="10.5" r="6"/><path d="M15 15l5.5 5.5M8 10.5h5M10.5 8v5"/>',
};
const KEYS = { w: 'warp', r: 'reconstruct', e: 'smooth', c: 'twirl', s: 'pucker', b: 'bloat', o: 'push', f: 'freeze', d: 'thaw', h: 'hand', z: 'zoom' };
const BRUSH_TOOLS = new Set(TOOLS.filter(t => t.kind !== 'view').map(t => t.id));
const ZMIN = ZOOMS[0], ZMAX = ZOOMS.at(-1);
const clampN = (v, a, b) => Math.min(b, Math.max(a, v));
const LIMITS = { size: [1, 5000], density: [0, 100], pressure: [1, 100], rate: [0, 100] };

// Opens the window for layer; resolves with { action: 'ok' | 'cancel', field, pin } when it closes.
// last: the field data of an earlier Liquify ({ s, gw, gh, d, fu }) for "Load last mesh", or null.
export async function liquifyDialog(paint, layer, { last = null } = {}) {
  const { h } = paint.ui, S = paint.settings, W = layer.width, H = layer.height;
  const field = new LiquifyField(W, H);
  const levels = buildLevels({ width: W, height: H, data: layer.data });
  const sel = paint.selection;
  if (sel) { // Photoshop works on the selection only: everything outside it starts (and stays) frozen
    const lx = layer.x, ly = layer.y, sw = sel.width, sh = sel.height, sd = sel.data;
    field.setFrozenOutside((x, y) => { const X = lx + x, Y = ly + y; return X < 0 || Y < 0 || X >= sw || Y >= sh ? 1 : 1 - sd[Y * sw + X] / 255; });
  }
  const opts = {};
  for (const k of ['size', 'density', 'pressure', 'rate']) { const v = Number(S.get(k, DEFAULTS[k])); opts[k] = clampN(Math.round(Number.isFinite(v) ? v : DEFAULTS[k]), ...LIMITS[k]); }
  opts.stylus = S.get('stylus', DEFAULTS.stylus) !== false;
  opts.pin = !!S.get('pin', DEFAULTS.pin);
  const st = {
    tool: toolInfo(S.get('tool', 'warp')) ? S.get('tool', 'warp') : 'warp', showMask: S.get('showMask', true) !== false, showMesh: !!S.get('showMesh', false),
    z: 1, dp: 1, ox: 0, oy: 0, CW: 0, CH: 0, fitted: true, img: null, raf: 0, needFull: true,
    stroke: null, queue: [], cursor: null, pointers: new Map(), pan: null, pinch: null, space: false, alt: false,
    times: [], frames: 0, mesh: null, meshKey: '', slowFull: 0,
  };
  let closed = false;

  /* ---------- the elements ---------- */
  const toolBtns = new Map();
  const toolbar = h('div', { class: 'pt-lq-tools', role: 'toolbar', 'aria-label': 'Liquify tools' });
  for (const t of TOOLS) {
    const b = h('button', { type: 'button', class: 'pt-lq-tool', title: `${t.name} (${t.key}): ${t.tip}`, 'aria-label': t.name, 'aria-pressed': 'false', dataset: { tool: t.id } });
    b.innerHTML = svg(ICONS[t.id] || '');
    b.addEventListener('click', () => { setTool(t.id); stage.focus({ preventScroll: true }); });
    toolBtns.set(t.id, b); toolbar.append(b);
  }
  const cv = h('canvas', { class: 'pt-lq-cv' }), ov = h('canvas', { class: 'pt-lq-ov' });
  const stage = h('div', { class: 'pt-lq-stage', tabindex: '0', autofocus: true, role: 'application', 'aria-label': 'The picture: drag on it with the chosen tool' }, cv, ov);
  const ctx = cv.getContext('2d', { alpha: false }), octx = ov.getContext('2d');
  const mini = (text, title, run, cls = '') => { const b = h('button', { type: 'button', class: 'pt-mini ' + cls, textContent: text, title, 'aria-label': title }); b.addEventListener('click', () => { Promise.resolve().then(run).catch(e => paint.fail(e, 'That did not work.')); stage.focus({ preventScroll: true }); }); return b; };
  const undoBtn = mini('↶ Undo', 'Undo the last change in Liquify (Ctrl+Z)', () => undo(), 'pt-lq-undo');
  const redoBtn = mini('↷ Redo', 'Redo (Ctrl+Shift+Z or Ctrl+Y)', () => redo(), 'pt-lq-redo');
  const zoomPct = h('span', { class: 'pt-lq-zpct', textContent: '100%' });
  const sizeIn = h('input', { type: 'number', class: 'pt-num pt-lq-qsizein', min: 1, max: 5000, step: 1, value: String(opts.size), 'aria-label': 'Brush size' });
  sizeIn.addEventListener('input', () => { const v = +sizeIn.value; if (Number.isFinite(v) && v >= 1) setOpt('size', v, sizeIn); });
  const quick = h('div', { class: 'pt-lq-quick' }, undoBtn, redoBtn,
    h('span', { class: 'pt-lq-zoom' }, mini('−', 'Zoom out (Ctrl+−)', () => zoomStep(-1)), zoomPct, mini('+', 'Zoom in (Ctrl++)', () => zoomStep(1)), mini('Fit', 'Fit the picture in the view (Ctrl+0)', () => fit()), mini('100%', 'Actual pixels (Ctrl+1)', () => zoomTo(1))),
    h('label', { class: 'pt-lq-qsize', title: 'Brush size ([ and ] change it)' }, h('span', { textContent: 'Size' }), sizeIn));
  const fields = {};
  const num = (k, label, unit, title) => { // Size: the slider goes to 1000, the box (and [ ]) to 5000
    const f = paint.ui.numberField({ label, min: LIMITS[k][0], max: k === 'size' ? 1000 : LIMITS[k][1], step: 1, value: opts[k], unit, onInput: v => setOpt(k, v, f) });
    if (k === 'size' && f.input) f.input.max = String(LIMITS.size[1]);
    f.title = title; f.dataset.opt = k; fields[k] = f; return f;
  };
  const check = (label, on, change, title) => { const c = h('input', { type: 'checkbox', checked: !!on }); c.addEventListener('change', () => { change(c.checked); stage.focus({ preventScroll: true }); }); return h('label', { class: 'pt-field pt-check', title }, c, h('span', { textContent: label })); };
  const loadBtn = mini('Load last mesh', 'Bring back the changes of the last Liquify (also one that was cancelled)', () => loadLast());
  loadBtn.disabled = !(last && last.gw === field.gw && last.gh === field.gh && last.s === field.s);
  const tipLine = h('p', { class: 'pt-hint pt-lq-tip' });
  const more = h('details', { class: 'pt-lq-more', open: true },
    h('summary', { textContent: 'Brush, mask and view' }),
    h('div', { class: 'pt-lq-sec' }, h('div', { class: 'pt-sub', textContent: 'Brush' }),
      num('size', 'Size', 'px', 'Brush diameter in picture pixels ([ and ] change it)'),
      num('density', 'Density', '', 'How the brush fades toward its edge: high is strong almost to the edge, low only in the middle'),
      num('pressure', 'Pressure', '%', 'How strongly each movement of the brush bends the picture'),
      num('rate', 'Rate', '', 'How fast Reconstruct, Smooth, Twirl, Pucker and Bloat work while you hold the button down'),
      check('Stylus pressure', opts.stylus, v => setOpt('stylus', v), 'With a pen, pressing harder makes the brush stronger'),
      check('Pin edges', opts.pin, v => { setOpt('pin', v); st.needFull = true; schedule(); }, 'Keep the picture\'s edges filled: where pixels are pulled in from beyond the edge, the edge repeats instead of becoming transparent')),
    h('div', { class: 'pt-lq-sec' }, h('div', { class: 'pt-sub', textContent: 'Reconstruct' }),
      h('div', { class: 'pt-row' }, mini('Restore all', 'Take back every change (frozen parts too)', () => act(() => field.restoreAll())), loadBtn)),
    h('div', { class: 'pt-lq-sec' }, h('div', { class: 'pt-sub', textContent: 'Mask' }),
      h('div', { class: 'pt-row' }, mini('Thaw all', 'Free every frozen part', () => act(() => field.thawAll())), mini('Freeze all', 'Freeze the whole picture (then thaw what may change)', () => act(() => field.freezeAll())), mini('Invert', 'Frozen parts become free and free parts frozen', () => act(() => field.invertFreeze()))),
      check('Show mask', st.showMask, v => { st.showMask = v; S.set('showMask', v); st.needFull = true; schedule(); }, 'Show frozen parts in red'),
      sel ? h('p', { class: 'pt-hint', textContent: 'Only the selected part changes; outside it stays frozen.' }) : null),
    h('div', { class: 'pt-lq-sec' }, h('div', { class: 'pt-sub', textContent: 'View' }),
      check('Show mesh', st.showMesh, v => { st.showMesh = v; S.set('showMesh', v); st.meshKey = ''; schedule(); }, 'Show a grid that bends with the picture')),
    h('p', { class: 'pt-hint pt-lq-layer', textContent: `Layer "${layer.name || 'Layer'}", ${W} × ${H} pixels.` }));
  const side = h('div', { class: 'pt-lq-side' }, tipLine, quick, more);
  const body = h('div', { class: 'pt-lq' }, toolbar, stage, side);
  if (typeof matchMedia === 'function' && matchMedia('(max-width: 700px)').matches) more.open = false; // phones: the settings fold away

  /* ---------- settings and tools ---------- */
  function setOpt(k, v, from) {
    if (k in LIMITS) { v = clampN(Math.round(Number(v) || 0), ...LIMITS[k]); }
    opts[k] = v; S.set(k, v);
    if (k === 'size') { if (from !== sizeIn) sizeIn.value = String(v); if (from !== fields.size) fields.size?.set(v); }
    else if (fields[k] && from !== fields[k]) fields[k].set(v);
    drawOverlay();
  }
  function setTool(id) {
    if (!toolInfo(id)) return false;
    st.tool = id; S.set('tool', id);
    for (const [k, b] of toolBtns) { const on = k === id; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); }
    const t = toolInfo(id);
    tipLine.textContent = `${t.name} (${t.key}): ${t.tip}`;
    stage.dataset.tool = id; cursorLook(); drawOverlay();
    return true;
  }
  const cursorLook = () => { stage.classList.toggle('pt-lq-grab', !!st.space); stage.classList.toggle('pt-lq-panning', !!st.pan); stage.classList.toggle('pt-lq-zoomout', st.tool === 'zoom' && st.alt); };
  function syncButtons() { undoBtn.disabled = !field.canUndo; redoBtn.disabled = !field.canRedo; }
  function act(fn) { if (st.stroke) return; fn(); syncButtons(); schedule(); }
  const undo = () => act(() => field.undo());
  const redo = () => act(() => field.redo());
  function loadLast() { if (!last || !field.load(last)) { paint.toast('There is no earlier Liquify of a picture this size.'); return; } syncButtons(); schedule(); }

  /* ---------- the view: zoom (CSS px per picture px), scroll (device px), drawing ---------- */
  const zd = () => st.z * st.dp;
  function clampPan() {
    const pw = W * zd(), ph = H * zd();
    st.ox = pw <= st.CW ? Math.round((st.CW - pw) / 2) : Math.round(clampN(st.ox, st.CW - pw, 0));
    st.oy = ph <= st.CH ? Math.round((st.CH - ph) / 2) : Math.round(clampN(st.oy, st.CH - ph, 0));
  }
  function fit() {
    if (!st.CW) return;
    const m = 12 * st.dp;
    st.z = clampN(Math.min((st.CW - m) / (W * st.dp), (st.CH - m) / (H * st.dp)), ZMIN, ZMAX);
    st.fitted = true; clampPan(); viewChanged();
  }
  // z: the new zoom; cx, cy: the canvas point (device px) that stays put (the middle by default)
  function zoomTo(z, cx = st.CW / 2, cy = st.CH / 2) {
    if (!st.CW) return;
    z = clampN(z, ZMIN, ZMAX);
    const px = (cx - st.ox) / zd(), py = (cy - st.oy) / zd();
    st.z = z; st.ox = Math.round(cx - px * zd()); st.oy = Math.round(cy - py * zd()); st.fitted = false;
    clampPan(); viewChanged();
  }
  function zoomStep(dir, cx, cy) {
    const z = st.z, next = dir > 0 ? ZOOMS.find(v => v > z * 1.001) : [...ZOOMS].reverse().find(v => v < z / 1.001);
    if (next) zoomTo(next, cx, cy);
  }
  function panBy(dx, dy) {
    const ox = st.ox, oy = st.oy;
    st.ox += Math.round(dx); st.oy += Math.round(dy); clampPan(); st.fitted = false;
    const sx = st.ox - ox, sy = st.oy - oy;
    if (!sx && !sy) return;
    if (st.needFull || !st.img || Math.abs(sx) > st.CW / 2 || Math.abs(sy) > st.CH / 2) { viewChanged(); return; }
    // move what is drawn and draw only the strips that came into view
    const buf = new Uint32Array(st.img.data.buffer), CW = st.CW, CH = st.CH;
    if (sy > 0) buf.copyWithin(sy * CW, 0, (CH - sy) * CW);
    else if (sy < 0) buf.copyWithin(0, -sy * CW, CH * CW);
    if (sx > 0) for (let y = 0; y < CH; y++) buf.copyWithin(y * CW + sx, y * CW, y * CW + CW - sx);
    else if (sx < 0) for (let y = 0; y < CH; y++) buf.copyWithin(y * CW, y * CW - sx, y * CW + CW);
    if (sy > 0) draw(0, 0, CW, sy, false); else if (sy < 0) draw(0, CH + sy, CW, -sy, false);
    if (sx > 0) draw(0, 0, sx, CH, false); else if (sx < 0) draw(CW + sx, 0, -sx, CH, false);
    ctx.putImageData(st.img, 0, 0);
    st.meshKey = ''; schedule();
  }
  function viewChanged() { zoomPct.textContent = (st.z >= 0.1 ? Math.round(st.z * 100) : +(st.z * 100).toFixed(1)) + '%'; st.needFull = true; st.meshKey = ''; schedule(); }
  function resize() {
    const r = cv.getBoundingClientRect(); // the canvas fills the stage inside its border
    if (!(r.width > 0 && r.height > 0)) return;
    const dpr = Math.min(2, globalThis.devicePixelRatio || 1), dp = st.slowFull >= 2 ? 1 : st.slowFull ? Math.min(dpr, 1.5) : dpr;
    const CW = Math.max(1, Math.round(r.width * dp)), CH = Math.max(1, Math.round(r.height * dp));
    if (CW === st.CW && CH === st.CH && dp === st.dp) return;
    const first = !st.CW, cx = st.CW ? (st.CW / 2 - st.ox) / zd() : 0, cy = st.CH ? (st.CH / 2 - st.oy) / zd() : 0;
    st.CW = CW; st.CH = CH; st.dp = dp;
    cv.width = ov.width = CW; cv.height = ov.height = CH;
    st.img = ctx.createImageData(CW, CH);
    if (first || st.fitted) fit();
    else { st.ox = Math.round(CW / 2 - cx * zd()); st.oy = Math.round(CH / 2 - cy * zd()); clampPan(); viewChanged(); }
  }
  // Draws device rectangle x, y, w, h of the view into the buffer (and onto the canvas when put).
  function draw(x, y, w, hh, put = true) {
    renderView(field, levels, { zd: zd(), ox: st.ox, oy: st.oy }, st.img, { x, y, w, h: hh }, { pin: opts.pin, mask: st.showMask, checker: Math.round(8 * st.dp) });
    if (put) ctx.putImageData(st.img, 0, 0, x, y, w, hh);
  }
  function drawAll() {
    const t0 = performance.now();
    draw(0, 0, st.CW, st.CH);
    const ms = performance.now() - t0;
    // a slow computer with a sharp screen: after two slow full draws in a row, draw at fewer device pixels (1.5, then 1)
    st.slowRow = ms > 45 ? (st.slowRow || 0) + 1 : 0;
    if (st.slowRow >= 2 && st.dp > 1 && st.slowFull < 2) { st.slowFull++; st.slowRow = 0; resize(); }
  }
  // only what the changed nodes can reach
  function drawNodes(r) { const v = viewRect(field, r, { zd: zd(), ox: st.ox, oy: st.oy }, st.CW, st.CH); if (v) draw(v.x, v.y, v.w, v.h); }
  function schedule() { if (!st.raf && !closed) st.raf = requestAnimationFrame(frame); }
  function frame(now) {
    st.raf = 0;
    if (closed || !st.img) return;
    const t0 = performance.now(), s = st.stroke;
    if (s) {
      for (const p of st.queue) s.move(p.x, p.y, p.t, p.pressure, p.pen);
      st.queue.length = 0;
      s.tick(Math.max(now, t0));
    }
    if (st.needFull) { st.needFull = false; field.takeDirty(); drawAll(); }
    else { const r = field.takeDirty(); if (r) drawNodes(r); }
    drawOverlay();
    if (s) { const ms = performance.now() - t0; st.frames++; st.times.push(ms); if (st.times.length > 2000) st.times.splice(0, st.times.length - 2000); }
    if (st.stroke && st.stroke.kind === 'still') schedule();
  }
  // The overlay: the bending grid (Show mesh) and the brush outline (inner ring: where the brush has half its strength).
  function drawOverlay() {
    if (!st.CW) return;
    const o = octx, k = zd();
    o.clearRect(0, 0, st.CW, st.CH);
    if (st.showMesh) {
      const step = Math.max(4, 2 ** Math.round(Math.log2(28 / st.z)));
      const key = [field.version, step, st.z, st.ox, st.oy].join();
      if (key !== st.meshKey) { // the grid of what can show on screen (engine coordinates), lines on whole multiples of step
        st.meshKey = key;
        st.mesh = field.mesh(step, { x0: -st.ox / k, y0: -st.oy / k, x1: (st.CW - st.ox) / k, y1: (st.CH - st.oy) / k });
      }
      const { nx, ny, pts } = st.mesh, X = i => (pts[i * 2] + 0.5) * k + st.ox, Y = i => (pts[i * 2 + 1] + 0.5) * k + st.oy;
      o.beginPath();
      for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
        const a = j * nx + i;
        if (i + 1 < nx) { o.moveTo(X(a), Y(a)); o.lineTo(X(a + 1), Y(a + 1)); }
        if (j + 1 < ny) { o.moveTo(X(a), Y(a)); o.lineTo(X(a + nx), Y(a + nx)); }
      }
      o.lineWidth = st.dp; o.strokeStyle = 'rgba(40, 40, 40, 0.55)'; o.stroke();
    }
    const c = st.cursor;
    if (c && BRUSH_TOOLS.has(st.tool) && !st.space && !st.pan && !st.pinch) {
      const cx = c.x * k + st.ox, cy = c.y * k + st.oy, R = Math.max(1.5, opts.size / 2 * k), r2 = R * halfRadius(opts.density);
      o.lineWidth = Math.max(1, st.dp);
      for (const [col, wd] of [['rgba(0,0,0,0.7)', 3], ['#fff', 1]]) {
        o.strokeStyle = col; o.lineWidth = wd * st.dp; o.setLineDash([]);
        o.beginPath(); o.arc(cx, cy, R, 0, Math.PI * 2); o.stroke();
      }
      o.lineWidth = st.dp; o.strokeStyle = '#fff'; o.setLineDash([3 * st.dp, 3 * st.dp]);
      o.beginPath(); o.arc(cx, cy, r2, 0, Math.PI * 2); o.stroke(); o.setLineDash([]);
    }
  }

  /* ---------- pointer: draw with one finger or the mouse, pan with the hand / Space / middle button, pinch to zoom ---------- */
  // client position -> layer point (Paint coordinates: pixel i covers [i, i + 1))
  const toPic = (cx, cy) => { const r = cv.getBoundingClientRect(), k = zd(); return { x: ((cx - r.left) * st.dp - st.ox) / k, y: ((cy - r.top) * st.dp - st.oy) / k }; };
  const sample = e => { const p = toPic(e.clientX, e.clientY); return { x: p.x - 0.5, y: p.y - 0.5, t: performance.now(), pressure: e.pressure, pen: e.pointerType === 'pen' }; };
  function startPinch() {
    const [a, b] = [...st.pointers.values()], r = cv.getBoundingClientRect();
    const mx = ((a.x + b.x) / 2 - r.left) * st.dp, my = ((a.y + b.y) / 2 - r.top) * st.dp;
    st.pinch = { d0: Math.max(10, Math.hypot(a.x - b.x, a.y - b.y)), z0: st.z, px: (mx - st.ox) / zd(), py: (my - st.oy) / zd() };
  }
  function movePinch() {
    const [a, b] = [...st.pointers.values()], r = cv.getBoundingClientRect(), p = st.pinch;
    const mx = ((a.x + b.x) / 2 - r.left) * st.dp, my = ((a.y + b.y) / 2 - r.top) * st.dp;
    st.z = clampN(p.z0 * Math.hypot(a.x - b.x, a.y - b.y) / p.d0, ZMIN, ZMAX); st.fitted = false;
    st.ox = Math.round(mx - p.px * zd()); st.oy = Math.round(my - p.py * zd()); clampPan(); viewChanged();
  }
  function endStroke(e) {
    const s = st.stroke; if (!s) return;
    if (e) for (const q of (e.getCoalescedEvents?.() || []).length ? e.getCoalescedEvents() : [e]) st.queue.push(sample(q));
    for (const p of st.queue) s.move(p.x, p.y, p.t, p.pressure, p.pen);
    st.queue.length = 0; st.stroke = null;
    s.up(performance.now());
    syncButtons(); schedule();
  }
  stage.addEventListener('pointerdown', e => {
    if (closed) return;
    stage.focus({ preventScroll: true });
    st.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    try { stage.setPointerCapture(e.pointerId); } catch { /* a synthetic pointer */ }
    if (e.pointerType === 'touch' && st.pointers.size === 2) { // a second finger: it was a pinch, not a stroke
      if (st.stroke) { st.stroke = null; st.queue.length = 0; field.cancel(); schedule(); }
      st.pan = null; startPinch(); e.preventDefault(); return;
    }
    if (st.pointers.size > 1 || st.pinch) return;
    if (e.button === 2) return;
    const p = toPic(e.clientX, e.clientY);
    st.cursor = p; st.alt = e.altKey;
    if (e.button === 1 || st.space || st.tool === 'hand') { st.pan = { x: e.clientX, y: e.clientY }; cursorLook(); e.preventDefault(); return; }
    if (st.tool === 'zoom') { const r = cv.getBoundingClientRect(); zoomStep(e.altKey ? -1 : 1, (e.clientX - r.left) * st.dp, (e.clientY - r.top) * st.dp); e.preventDefault(); return; }
    if (e.button !== 0) return;
    e.preventDefault();
    st.stroke = new Stroke(field, { tool: st.tool, ...opts, alt: e.altKey });
    const q = sample(e);
    st.stroke.down(q.x, q.y, q.t, q.pressure, q.pen);
    schedule();
  });
  stage.addEventListener('pointermove', e => {
    if (closed) return;
    if (st.pointers.has(e.pointerId)) st.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (st.pinch) { if (st.pointers.size >= 2) movePinch(); return; }
    st.cursor = toPic(e.clientX, e.clientY);
    if (st.pan) { panBy((e.clientX - st.pan.x) * st.dp, (e.clientY - st.pan.y) * st.dp); st.pan = { x: e.clientX, y: e.clientY }; return; }
    if (st.stroke) { const list = e.getCoalescedEvents?.() || []; for (const q of list.length ? list : [e]) st.queue.push(sample(q)); }
    schedule();
  });
  const up = e => {
    st.pointers.delete(e.pointerId);
    if (st.pinch) { if (st.pointers.size < 2) st.pinch = null; return; }
    if (st.pan) { st.pan = null; cursorLook(); schedule(); return; }
    if (st.stroke) endStroke(e.type === 'pointerup' ? e : null);
  };
  stage.addEventListener('pointerup', up);
  stage.addEventListener('pointercancel', up);
  stage.addEventListener('lostpointercapture', e => { if (st.pointers.has(e.pointerId)) up(e); });
  stage.addEventListener('pointerleave', () => { if (!st.stroke && !st.pan) { st.cursor = null; drawOverlay(); } });
  stage.addEventListener('contextmenu', e => e.preventDefault());
  stage.addEventListener('wheel', e => {
    e.preventDefault();
    const r = cv.getBoundingClientRect(), cx = (e.clientX - r.left) * st.dp, cy = (e.clientY - r.top) * st.dp;
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? st.CH / st.dp : 1;
    if (e.ctrlKey || e.metaKey) zoomTo(st.z * Math.pow(2, -e.deltaY * unit / 300), cx, cy);
    else if (e.shiftKey && !e.deltaX) panBy(-e.deltaY * unit * st.dp, 0);
    else panBy(-e.deltaX * unit * st.dp, -e.deltaY * unit * st.dp);
  }, { passive: false });

  /* ---------- keys (Photoshop's): tools, [ ], Space, Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y, Ctrl+0 / Ctrl+1 / Ctrl++ / Ctrl+− ---------- */
  function onKey(e) {
    if (closed || e.defaultPrevented) return; // Enter already pressed OK
    const t = e.target, typing = /^(INPUT|SELECT|TEXTAREA)$/.test(t?.tagName) && t.type !== 'checkbox' && t.type !== 'range';
    const ctrl = e.ctrlKey || e.metaKey, k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    if (e.key === 'Alt') { st.alt = true; cursorLook(); return; }
    if (ctrl && !e.altKey) {
      const code = String(e.code || ''), key = /^Key[A-Z]$/.test(code) ? code.slice(3).toLowerCase() : k;
      const run = fn => { e.preventDefault(); e.stopPropagation(); fn(); };
      if (key === 'z' && !typing) return run(() => e.shiftKey ? redo() : undo());
      if (key === 'y' && !typing) return run(redo);
      if (key === '0' || code === 'Digit0') return run(fit);
      if (key === '1' || code === 'Digit1') return run(() => zoomTo(1));
      if (key === '=' || key === '+') return run(() => zoomStep(1));
      if (key === '-') return run(() => zoomStep(-1));
      return;
    }
    if (typing || ctrl) return;
    if (k === ' ') { // Space: the hand while held (on a focused button or a heading Space still presses it)
      if (/^(BUTTON|SUMMARY|A)$/.test(t?.tagName)) return;
      e.preventDefault(); if (!st.space) { st.space = true; cursorLook(); drawOverlay(); } return;
    }
    if (k === '[' || k === ']') { e.preventDefault(); const v = opts.size; setOpt('size', k === ']' ? v * 1.15 + 1 : v / 1.15 - 1); return; }
    const id = e.altKey && (k === 'c' || e.code === 'KeyC') ? 'twirl-ccw' : !e.altKey && !e.shiftKey ? KEYS[k] : null;
    if (id) { e.preventDefault(); setTool(id); }
  }
  function onKeyUp(e) {
    if (e.key === ' ' && st.space) { st.space = false; cursorLook(); drawOverlay(); }
    if (e.key === 'Alt') { st.alt = false; cursorLook(); e.preventDefault(); }
  }
  // the window lost the keys (another program came to the front): Space and Alt are no longer held
  function onBlur() { if (st.space || st.alt) { st.space = st.alt = false; cursorLook(); drawOverlay(); } }

  /* ---------- open ---------- */
  let ro = null, dlgEl = null;
  const d = paint.dialog('Liquify', {
    body, cls: 'pt-liquify-dlg',
    buttons: [['OK', 'ok', { primary: true }], ['Cancel', 'cancel']],
    onButton: v => { if (v === 'ok' && st.stroke) endStroke(null); return true; },
    onOpen: dlg => {
      dlgEl = dlg;
      dlg.addEventListener('keydown', onKey);
      dlg.addEventListener('keyup', onKeyUp);
      globalThis.addEventListener?.('blur', onBlur);
      if (typeof ResizeObserver === 'function') { ro = new ResizeObserver(() => resize()); ro.observe(stage); }
      requestAnimationFrame(() => resize());
      Object.defineProperty(dlg, '_liquify', { enumerable: false, configurable: true, value: hooks() });
    },
  });
  setTool(st.tool); syncButtons();
  const action = await d.result;
  closed = true;
  if (st.raf) cancelAnimationFrame(st.raf);
  if (st.stroke) { const s = st.stroke; st.stroke = null; s.up(); }
  ro?.disconnect();
  if (dlgEl) { dlgEl.removeEventListener('keydown', onKey); dlgEl.removeEventListener('keyup', onKeyUp); }
  globalThis.removeEventListener?.('blur', onBlur);
  st.img = null; cv.width = ov.width = 1; levels.length = 0;
  return { action, field, pin: opts.pin };

  /* ---------- the small object for tests ---------- */
  function hooks() {
    const o = {};
    for (const k of ['size', 'density', 'pressure', 'rate']) Object.defineProperty(o, k, { enumerable: true, get: () => opts[k], set: v => setOpt(k, v) });
    return Object.freeze({
      setTool: id => setTool(id),
      opts: o,
      // picture point (document pixels) -> page position on the view
      toClient: (x, y) => { const r = cv.getBoundingClientRect(), k = zd(); return { x: r.left + ((x - layer.x) * k + st.ox) / st.dp, y: r.top + ((y - layer.y) * k + st.oy) / st.dp }; },
      stats: () => {
        const t = st.times.slice().sort((a, b) => a - b), n = t.length;
        return { frames: st.frames, avgMs: n ? +(t.reduce((a, b) => a + b, 0) / n).toFixed(2) : 0, maxMs: n ? +t[n - 1].toFixed(2) : 0, p95Ms: n ? +t[Math.min(n - 1, Math.floor(n * 0.95))].toFixed(2) : 0 };
      },
      field: (x, y) => { const r = field.sample(x - layer.x - 0.5, y - layer.y - 0.5); return { dx: +r.dx.toFixed(3), dy: +r.dy.toFixed(3) }; },
      freezeAt: (x, y) => +field.freezeAt(x - layer.x - 0.5, y - layer.y - 0.5).toFixed(3),
    });
  }
}

// Where the brush has half its strength (fraction of the radius), for the inner ring of the outline.
const halves = new Map();
function halfRadius(density) {
  const k = Math.round(density);
  if (halves.has(k)) return halves.get(k);
  let lo = 0, hi = 1;
  for (let i = 0; i < 30; i++) { const m = (lo + hi) / 2; if (falloff(m, k / 100) > 0.5) lo = m; else hi = m; }
  halves.set(k, lo);
  return lo;
}
