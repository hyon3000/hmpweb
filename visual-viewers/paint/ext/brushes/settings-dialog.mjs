// The Brush settings window (loaded when first opened): Photoshop's Brush Settings panel for the current brush tool, with a
// live preview stroke drawn by Paint's own brush engine, and the pen settings with a pressure curve and a pad to try the pen.
// It stays open while you paint (it follows the tool you pick).
import { Stroke } from '../../paint-brush.mjs?v=d354ff1a';
import { strokeExtras, provided, TOOL_NAMES } from './hook.mjs?v=a2ead4cb';
import { DYN_DEFAULTS, CONTROLS, ANGLE_CONTROLS, CURVE_PRESETS, PRESETS, normDyn, dynActive, curveFn } from './dynamics-core.mjs?v=a4cd430a';

const TABS = [['tip', 'Tip shape'], ['shape', 'Shape dynamics', 'shape'], ['scatter', 'Scattering', 'scatter'], ['color', 'Colour dynamics', 'color'], ['transfer', 'Transfer', 'transfer'], ['pen', 'Pen']];

export function openBrushSettings(paint, ctx, toolId) {
  const ui = paint.ui, h = ui.h, opt = (k, d) => paint.option(k, d);
  let tool = toolId, d = { ...ctx.dynOf(tool) }, tab = 'tip', user = null, closed = false;
  const forName = h('span', { class: 'pt-bs-for' });
  const presetSel = h('select', { 'aria-label': 'Brush preset' }, h('option', { value: '', textContent: 'Choose a preset…' }), ...PRESETS.map(p => h('option', { value: p.id, textContent: p.name })));
  const resetBtn = h('button', { type: 'button', class: 'pt-obtn', textContent: 'Reset', title: 'Back to the plain brush (no tip, no dynamics) for this tool' });
  const cv = h('canvas', { class: 'pt-bs-cv', width: 360, height: 104, 'aria-label': 'Brush preview: draw here to try the brush' });
  const readout = h('div', { class: 'pt-bs-readout', textContent: 'Preview of a pen stroke (light, firm, light). Draw on it to try the brush.' });
  const tabs = h('div', { class: 'pt-tabs pt-bs-tabs', role: 'tablist' });
  const panel = h('div', { class: 'pt-bs-panel', role: 'tabpanel' });
  const body = h('div', { class: 'pt-bs' }, h('div', { class: 'pt-bs-head' }, forName, h('label', { class: 'pt-field' }, presetSel), resetBtn), h('div', { class: 'pt-bs-preview' }, cv, readout), tabs, panel);
  const { dlg, close } = paint.dialog('Brush settings', { body, buttons: [['Close', 'ok', { primary: true }]], modal: false, cls: 'pt-side pt-bsdlg' });
  dlg.addEventListener?.('close', () => { closed = true; });

  const save = () => { ctx.saveDyn(tool, d); d = { ...ctx.dynOf(tool) }; markTabs(); schedule(); };
  const set = (k, v, rerender = false) => { d[k] = v; save(); if (rerender) render(); };

  /* ----- controls bound to the tool's settings ----- */
  const num = (label, key, min, max, unit = '%', step = 1) => ui.numberField({ label, min, max, step, value: d[key], unit, onInput: v => set(key, v) });
  const chk = (label, key, rerender = false, title = '') => { const c = h('input', { type: 'checkbox', checked: !!d[key] }); c.addEventListener('change', () => set(key, c.checked, rerender)); return h('label', { class: 'pt-check pt-bs-chk', title: title || label }, c, h('span', { textContent: label })); };
  const sel = (label, key, choices) => { const s = h('select', { 'aria-label': label }, choices.map(([v, n]) => h('option', { value: v, textContent: n }))); s.value = String(d[key]); s.addEventListener('change', () => set(key, s.value, true)); return h('label', { class: 'pt-field' }, h('span', { class: 'pt-label', textContent: label }), s); };
  const control = (key, fadeKey, choices = CONTROLS) => [sel('Control', key, choices), d[key] === 'fade' ? num('Fade over', fadeKey, 1, 9999, 'steps') : null, d[key] === 'tilt' && !ctx.tilt() ? hint('Pen tilt needs a pen that reports tilt; with a mouse the brush stays upright.') : null];
  const hint = text => h('div', { class: 'pt-bs-sub', textContent: text });
  const group = (...kids) => h('div', { class: 'pt-bs-group' }, ...kids.flat().filter(Boolean));
  // a group switched on with all its numbers at zero would change nothing: it starts with a gentle setting instead
  const STARTERS = { shape: { sizeJitter: 40 }, scatter: { scatterAmt: 120 }, color: { hueJitter: 12, briJitter: 10 }, transfer: { opacityJitter: 40 } };
  const GROUPS = { shape: ['sizeJitter', 'angleJitter', 'roundJitter', 'flipXJitter', 'flipYJitter', 'sizeControl', 'angleControl', 'roundControl'], scatter: ['scatterAmt', 'countJitter', 'scatterControl', 'countControl'],
    color: ['fgbgJitter', 'hueJitter', 'satJitter', 'briJitter', 'purity', 'fgbgControl'], transfer: ['opacityJitter', 'flowJitter', 'opacityControl', 'flowControl'] };
  const onBox = (key, label) => {
    const c = h('input', { type: 'checkbox', checked: !!d[key] });
    c.addEventListener('change', () => {
      if (c.checked && GROUPS[key].every(k => d[k] === DYN_DEFAULTS[k]) && (key !== 'scatter' || d.count === 1)) Object.assign(d, STARTERS[key]);
      set(key, c.checked, true);
    });
    return h('div', { class: 'pt-bs-on' }, h('label', { class: 'pt-check pt-bs-chk', title: label }, c, h('span', { textContent: label })));
  };

  function tipRow() {
    const pick = provided('pickTip'), name = provided('tipName')?.(tool) || 'Round';
    if (!pick) return null;
    const b = h('button', { type: 'button', class: 'pt-obtn', textContent: 'Choose…', title: 'Pick a brush tip (Edit > Define brush preset… makes one from your picture)' });
    b.addEventListener('click', () => pick(tool, () => { if (!closed) { render(); schedule(); } }));
    return h('div', { class: 'pt-field' }, h('span', { class: 'pt-label', textContent: 'Tip: ' + name }), b);
  }
  function spacingRow() {
    const own = d.spacing != null, box = h('input', { type: 'checkbox', checked: own });
    const f = ui.numberField({ label: 'Spacing', min: 1, max: 1000, value: own ? d.spacing : Math.round(defaultSpacing() * 100), unit: '%', onInput: v => { if (d.spacing != null) set('spacing', v); } });
    f.input.disabled = !own;
    box.addEventListener('change', () => set('spacing', box.checked ? Math.round(defaultSpacing() * 100) : null, true));
    return [h('label', { class: 'pt-check pt-bs-chk', title: 'Off: the brush\'s own spacing' }, box, h('span', { textContent: 'Own spacing (distance between brush marks, % of the size)' })), f];
  }
  const defaultSpacing = () => { const t = provided('tip')?.(tool); return t ? t.spacing ?? 0.25 : tool === 'brush' && opt('brush') === 'airbrush' ? 0.12 : 0.08; };

  function penTab() {
    const pen = { ...ctx.penOf() };
    const savePen = () => { ctx.savePen(pen); schedule(); drawCurve(); };
    const coreChk = (label, key) => { const c = h('input', { type: 'checkbox', checked: key === 'pressureSize' ? opt(key) !== false : !!opt(key) }); c.addEventListener('change', () => { paint.setOption(key, c.checked); paint.refreshOptions(); schedule(); }); return h('label', { class: 'pt-check pt-bs-chk' }, c, h('span', { textContent: label })); };
    const flowBox = h('input', { type: 'checkbox', checked: pen.flow }); flowBox.addEventListener('change', () => { pen.flow = flowBox.checked; savePen(); });
    const curveSel = h('select', { 'aria-label': 'Pressure curve' }, [['soft', 'Soft (light touch gives more)'], ['normal', 'Normal'], ['firm', 'Firm (press harder for more)'], ['custom', 'Custom']].map(([v, n]) => h('option', { value: v, textContent: n })));
    curveSel.value = pen.curve;
    curveSel.addEventListener('change', () => { pen.curve = curveSel.value; if (CURVE_PRESETS[pen.curve]) pen.points = [...CURVE_PRESETS[pen.curve]]; savePen(); });
    const cc = h('canvas', { class: 'pt-bs-curvecv', width: 180, height: 120, 'aria-label': 'Pressure curve: drag the points' });
    const drawCurve = () => {
      const g = cc.getContext?.('2d'); if (!g) return;
      const W = cc.width, H = cc.height, m = 8, X = x => m + x * (W - 2 * m), Y = y => H - m - y * (H - 2 * m), f = curveFn(pen.points);
      g.clearRect(0, 0, W, H); g.strokeStyle = '#e3e7ef'; g.lineWidth = 1;
      for (let k = 0; k <= 4; k++) { g.beginPath(); g.moveTo(X(k / 4), Y(0)); g.lineTo(X(k / 4), Y(1)); g.moveTo(X(0), Y(k / 4)); g.lineTo(X(1), Y(k / 4)); g.stroke(); }
      g.setLineDash?.([3, 3]); g.strokeStyle = '#b7bfcd'; g.beginPath(); g.moveTo(X(0), Y(0)); g.lineTo(X(1), Y(1)); g.stroke(); g.setLineDash?.([]);
      g.strokeStyle = '#2a6edb'; g.lineWidth = 2; g.beginPath(); for (let k = 0; k <= 64; k++) { const x = k / 64; if (k) g.lineTo(X(x), Y(f(x))); else g.moveTo(X(x), Y(f(x))); } g.stroke();
      g.fillStyle = '#fff'; g.strokeStyle = '#2a6edb'; g.lineWidth = 1.5;
      pen.points.forEach((y, k) => { g.beginPath(); g.arc(X(k / 4), Y(y), 4, 0, Math.PI * 2); g.fill(); g.stroke(); });
      if (lastPressure != null) { g.fillStyle = '#e33'; g.beginPath(); g.arc(X(lastPressure), Y(f(lastPressure)), 3.5, 0, Math.PI * 2); g.fill(); }
    };
    let drag = -1;
    const at = e => { const r = cc.getBoundingClientRect(), m = 8 * r.width / cc.width; return { x: (e.clientX - r.left - m) / (r.width - 2 * m), y: 1 - (e.clientY - r.top - m * r.height / r.width) / (r.height - 2 * m * r.height / r.width) }; };
    cc.addEventListener('mousedown', e => e.preventDefault()); // a drag must not select the window's text
    cc.addEventListener('pointerdown', e => { e.preventDefault(); const p = at(e); drag = Math.max(0, Math.min(4, Math.round(p.x * 4))); try { cc.setPointerCapture(e.pointerId); } catch { /* fine */ } move(e); });
    const move = e => { if (drag < 0) return; const p = at(e), lo = drag ? pen.points[drag - 1] : 0, hi = drag < 4 ? pen.points[drag + 1] : 1; pen.points[drag] = Math.max(lo, Math.min(hi, p.y)); pen.curve = 'custom'; curveSel.value = 'custom'; savePen(); };
    cc.addEventListener('pointermove', move);
    cc.addEventListener('pointerup', () => { drag = -1; });
    penDraw = drawCurve;
    setTimeout(drawCurve, 0);
    const minF = ui.numberField({ label: 'Smallest size with light pressure', min: 0, max: 100, value: pen.minSize, unit: '%', onInput: v => { pen.minSize = v; savePen(); } });
    return [hint('Shared by every brush tool. A mouse always counts as full pressure.'),
      group(h('div', { class: 'pt-bs-sub', textContent: 'Pen pressure changes:' }), h('div', { class: 'pt-row' }, coreChk('Size', 'pressureSize'), coreChk('Opacity', 'pressureOpacity'), h('label', { class: 'pt-check pt-bs-chk' }, flowBox, h('span', { textContent: 'Flow' })))),
      group(h('label', { class: 'pt-field' }, h('span', { class: 'pt-label', textContent: 'Pressure curve' }), curveSel), h('div', { class: 'pt-bs-curve' }, cc, h('div', { class: 'pt-bs-sub', textContent: 'Across: how hard you press. Up: how much it counts. Drag the points to make your own curve. The red dot is your pen now.' }))),
      group(minF)];
  }

  function render() {
    forName.textContent = 'For: ' + (TOOL_NAMES[tool] || 'Brush');
    tabs.replaceChildren(...TABS.map(([id, name]) => { const b = h('button', { type: 'button', role: 'tab', 'aria-selected': String(id === tab), dataset: { tab: id }, textContent: name }); b.addEventListener('click', () => { tab = id; render(); }); return b; }));
    markTabs();
    penDraw = null;
    let kids;
    if (tab === 'tip') kids = [tipRow(), num('Angle', 'angle', -180, 180, '°'), num('Roundness', 'roundness', 1, 100), h('div', { class: 'pt-row' }, chk('Flip X', 'flipX'), chk('Flip Y', 'flipY')), group(spacingRow())];
    else if (tab === 'shape') kids = [onBox('shape', 'Shape dynamics'), group(num('Size jitter', 'sizeJitter', 0, 100), control('sizeControl', 'sizeFade'), num('Minimum diameter', 'minSize', 0, 100)),
      group(num('Angle jitter', 'angleJitter', 0, 100), control('angleControl', 'angleFade', ANGLE_CONTROLS)),
      group(num('Roundness jitter', 'roundJitter', 0, 100), control('roundControl', 'roundFade'), num('Minimum roundness', 'minRound', 1, 100)),
      group(h('div', { class: 'pt-row' }, chk('Flip X jitter', 'flipXJitter'), chk('Flip Y jitter', 'flipYJitter'))), tool === 'smudge' ? hint('The smudge tool keeps its size (no size jitter).') : null];
    else if (tab === 'scatter') kids = [onBox('scatter', 'Scattering'), ['heal', 'smudge', 'blur', 'sharpen', 'dodge', 'burn', 'sponge'].includes(tool) ? hint('This tool does not scatter.') : null,
      group(num('Scatter', 'scatterAmt', 0, 1000), chk('Both axes', 'bothAxes', false, 'On: in every direction. Off: only across the stroke.'), control('scatterControl', 'scatterFade')),
      group(num('Count', 'count', 1, 16, ''), num('Count jitter', 'countJitter', 0, 100), control('countControl', 'countFade'))];
    else if (tab === 'color') kids = [onBox('color', 'Colour dynamics'), tool !== 'brush' && tool !== 'pencil' ? hint('Colour changes work with the brush and the pencil.') : null, chk('Apply per tip', 'perTip', false, 'On: each brush mark gets its own colour. Off: once per stroke.'),
      group(num('Colour 1 / colour 2 jitter', 'fgbgJitter', 0, 100), control('fgbgControl', 'fgbgFade')),
      group(num('Hue jitter', 'hueJitter', 0, 100), num('Saturation jitter', 'satJitter', 0, 100), num('Brightness jitter', 'briJitter', 0, 100), num('Purity', 'purity', -100, 100))];
    else if (tab === 'transfer') kids = [onBox('transfer', 'Transfer'), group(num('Opacity jitter', 'opacityJitter', 0, 100), control('opacityControl', 'opacityFade'), num('Minimum', 'minOpacity', 0, 100)),
      group(num('Flow jitter', 'flowJitter', 0, 100), control('flowControl', 'flowFade'), num('Minimum', 'minFlow', 0, 100))];
    else kids = penTab();
    panel.replaceChildren(...kids.flat().filter(Boolean));
  }
  function markTabs() { for (const b of tabs.children || []) { const t = TABS.find(x => x[0] === b.dataset?.tab); b.classList?.toggle('pt-bs-dot', !!(t?.[2] && d[t[2]])); } }

  /* ----- the preview stroke (the real brush engine with this tool's settings) ----- */
  let pending = 0, lastPressure = null, penDraw = null;
  const schedule = () => { if (pending) return; pending = (globalThis.requestAnimationFrame || setTimeout)(() => { pending = 0; if (!user) drawPreview(); }); };
  const baseOptions = (img, size) => {
    const pencil = tool === 'pencil';
    return { target: img, tool: 'paint', brush: pencil ? 'pencil' : tool === 'brush' ? opt('brush') : 'brush', size, opacity: pencil ? 1 : opt('opacity', 100) / 100, flow: pencil ? 1 : opt('flow', 100) / 100,
      hardness: pencil ? undefined : opt('hardnessSet') || tool !== 'brush' ? opt('hardness', 80) / 100 : undefined, color: paint.color('fg'), pressureSize: opt('pressureSize') !== false, pressureOpacity: !!opt('pressureOpacity'), seed: 7 };
  };
  const previewSize = () => Math.max(3, Math.min(tool === 'pencil' ? opt('pencilSize') || 1 : opt('size') || 8, cv.height * 0.5));
  function newStroke(img) {
    const base = baseOptions(img, previewSize()), extra = strokeExtras(paint, tool, base) || {};
    return new Stroke({ ...base, ...extra, noHooks: true });
  }
  const blank = () => ({ x: 0, y: 0, width: cv.width, height: cv.height, data: new Uint8ClampedArray(cv.width * cv.height * 4).fill(255) });
  const show = img => { const g = cv.getContext?.('2d'); if (g && typeof ImageData !== 'undefined') g.putImageData(new ImageData(img.data, img.width, img.height), 0, 0); };
  function drawPreview() {
    if (closed) return;
    const img = blank(), s = newStroke(img), W = cv.width, H = cv.height;
    for (let k = 0; k <= 120; k++) { const t = k / 120; s.add(W * (0.07 + 0.86 * t), H / 2 + Math.sin(t * Math.PI * 2) * H * 0.2, Math.pow(Math.sin(Math.PI * t), 0.7)); }
    s.end(); show(img);
  }
  // draw on the preview to try the brush and the pen
  const padPoint = e => { const r = cv.getBoundingClientRect(); return { x: (e.clientX - r.left) * cv.width / r.width, y: (e.clientY - r.top) * cv.height / r.height, p: e.pointerType === 'pen' ? e.pressure || 0.5 : 1 }; };
  const tell = e => {
    lastPressure = e.pointerType === 'pen' ? e.pressure || 0.5 : null;
    if (e.pointerType === 'pen') ctx.setTilt({ x: e.tiltX || 0, y: e.tiltY || 0 });
    readout.textContent = e.pointerType === 'pen' ? `Pen pressure ${(e.pressure || 0).toFixed(2)} · tilt ${Math.round(Math.hypot(e.tiltX || 0, e.tiltY || 0))}°` : 'Mouse or touch: full pressure. Use a pen to see its pressure here.';
    penDraw?.();
  };
  cv.addEventListener('mousedown', e => e.preventDefault()); // a drag must not select the window's text
  cv.addEventListener('pointerdown', e => { e.preventDefault(); try { cv.setPointerCapture(e.pointerId); } catch { /* fine */ } tell(e); const img = blank(); user = { img, s: newStroke(img) }; const p = padPoint(e); user.s.add(p.x, p.y, p.p); show(img); });
  cv.addEventListener('pointermove', e => { tell(e); if (!user?.s) return; const list = e.getCoalescedEvents?.() || []; for (const ce of list.length ? list : [e]) { const p = padPoint(ce); user.s.add(p.x, p.y, p.p); } show(user.img); });
  const lift = () => { if (user?.s) { user.s.end(); show(user.img); user.s = null; } };
  cv.addEventListener('pointerup', lift); cv.addEventListener('pointercancel', lift);

  presetSel.addEventListener('change', () => {
    const p = PRESETS.find(x => x.id === presetSel.value); presetSel.value = '';
    if (!p) return;
    d = normDyn(p.dyn); provided('setTip')?.(tool, p.tip || null); user = null; save(); render();
    paint.toast(`Brush preset "${p.name}" is set for the ${(TOOL_NAMES[tool] || 'brush').toLowerCase()}.`);
  });
  resetBtn.addEventListener('click', () => { d = { ...DYN_DEFAULTS }; provided('setTip')?.(tool, null); user = null; save(); render(); });

  render(); drawPreview();
  return {
    isOpen: () => !closed && dlg.isConnected !== false,
    show(id) { if (id === tool) return; tool = id; d = { ...ctx.dynOf(tool) }; user = null; render(); schedule(); },
    close: () => close('ok'),
    get tool() { return tool; }, get settings() { return d; }, isActive: () => dynActive(d),
  };
}
