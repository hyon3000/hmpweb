// Paint: small DOM helpers, the parameter controls (built from effect descriptions) and the dialogs.
// Sub-windows are <dialog class="pt-dlg"> with a .caption, so the app's window code lets people move them by the title bar.

export function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k in el && !['list', 'form', 'type'].includes(k) && typeof v !== 'string') el[k] = v;
    else if (k === 'value' || k === 'checked' || k === 'textContent' || k === 'title' || k === 'disabled' || k === 'hidden') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat(Infinity)) if (c !== null && c !== undefined && c !== false) el.append(c.nodeType ? c : document.createTextNode(String(c)));
  return el;
}
export const hex = c => '#' + [0, 1, 2].map(i => Math.round(c[i]).toString(16).padStart(2, '0')).join('');
export const parseHex = (s, a = 255) => { const m = /^#?([0-9a-f]{6})$/i.exec(String(s).trim()); if (!m) return null; const n = parseInt(m[1], 16); return [n >> 16 & 255, n >> 8 & 255, n & 255, a]; };
export const clampN = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/* ---------- sub-windows ---------- */
// Opens a dialog inside Paint. buttons: [label, value, {primary}] ... Resolves with the value of the button (or 'cancel').
export function openDialog(app, title, { body, buttons = [['OK', 'ok', { primary: true }], ['Cancel', 'cancel']], wide = false, cls = '', onButton, onOpen, modal = true } = {}) {
  const dlg = h('dialog', { class: 'pt-dlg ' + (wide ? 'pt-wide ' : '') + (modal ? '' : 'pt-modeless ') + cls, 'aria-label': title });
  const x = h('button', { type: 'button', class: 'pt-dlg-x', 'aria-label': 'Close', textContent: '×' });
  const actions = h('div', { class: 'pt-dlg-actions' });
  dlg.append(h('div', { class: 'caption' }, h('span', { textContent: title }), x), h('div', { class: 'pt-dlg-body' }, body), actions);
  let done;
  const result = new Promise(r => { done = r; });
  const finish = v => { if (!dlg.isConnected) return; dlg.close(); dlg.remove(); if (!app.dialog.querySelector('dialog.pt-dlg[open]')) app.focusCanvas?.(); done(v); }; // the keys go back to the picture
  for (const [label, value, o = {}] of buttons) {
    const b = h('button', { type: 'button', class: o.primary ? 'pt-primary' : '', textContent: label });
    b.addEventListener('click', async () => { if (onButton && await onButton(value, b) === false) return; finish(value); });
    actions.append(b);
  }
  x.addEventListener('click', () => finish('cancel'));
  dlg.addEventListener('cancel', e => { e.preventDefault(); finish('cancel'); });
  dlg.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Escape' && !modal) { e.preventDefault(); finish('cancel'); return; } if (e.key === 'Enter' && !e.shiftKey && e.target.tagName !== 'TEXTAREA' && e.target.tagName !== 'BUTTON' && e.target.tagName !== 'SELECT') { const p = actions.querySelector('.pt-primary'); if (p) { e.preventDefault(); p.click(); } } });
  app.dialog.append(dlg);
  if (modal) dlg.showModal(); else dlg.show(); // modeless: the picture stays usable (zoom, scroll, pick a point)
  onOpen?.(dlg);
  setTimeout(() => { const f = dlg.querySelector('[autofocus]') || dlg.querySelector('input:not([type=range]):not([type=checkbox]):not([type=radio]),select,textarea') || actions.querySelector('.pt-primary'); f?.focus(); f?.select?.(); }, 0);
  return { dlg, result, close: finish };
}
export async function ask(app, title, text, buttons) { return openDialog(app, title, { body: h('p', { class: 'pt-msg', textContent: text }), buttons }).result; }
export function note(app, title, text) { return ask(app, title, text, [['OK', 'ok', { primary: true }]]); }

/* ---------- number field with a slider ---------- */
export function numberField({ label, min, max, step = 1, value, unit = '', onInput, wide = false, slider = true }) {
  const num = h('input', { type: 'number', min, max, step, value: String(value), class: 'pt-num', 'aria-label': label });
  const range = slider && Number.isFinite(min) && Number.isFinite(max) ? h('input', { type: 'range', min, max, step, value: String(value), 'aria-label': label, tabIndex: -1 }) : null;
  const fire = v => onInput?.(v);
  num.addEventListener('input', () => { const v = +num.value; if (!Number.isFinite(v)) return; if (range) range.value = String(v); fire(v); });
  range?.addEventListener('input', () => { num.value = range.value; fire(+range.value); });
  const row = h('label', { class: 'pt-field pt-numfield' + (wide ? ' pt-field-wide' : '') }, h('span', { class: 'pt-label', textContent: label }), range, num, unit ? h('span', { class: 'pt-unit', textContent: unit }) : null);
  row.set = v => { num.value = String(v); if (range) range.value = String(v); };
  row.get = () => +num.value;
  row.input = num;
  return row;
}

/* ---------- parameter controls from an effect's description ---------- */
// params: [{ key, label, type, min, max, step, default, choices }]; values: object changed in place; onChange(values)
export function paramControls(app, params, values, onChange, extra = {}) {
  const box = h('div', { class: 'pt-params' });
  const fire = () => onChange?.(values);
  for (const p of params) {
    const v = values[p.key] ?? p.default;
    if (p.type === 'number' || p.type === 'int' || p.type === 'angle' || p.type === 'seed') {
      const min = p.type === 'angle' ? (p.min ?? -360) : p.min ?? 0, max = p.type === 'angle' ? (p.max ?? 360) : p.max ?? 99999, whole = p.type === 'int' || p.type === 'seed';
      const f = numberField({ label: p.label, min, max, step: p.step ?? (whole ? 1 : (max - min) / 200), value: v, unit: p.unit || (p.type === 'angle' ? '°' : ''), onInput: x => { values[p.key] = whole ? Math.round(x) : x; fire(); } });
      box.append(f);
      if (p.type === 'seed' || p.key === 'seed') { // a new random pattern
        const dice = h('button', { type: 'button', class: 'pt-mini', textContent: 'New pattern', title: 'Try another random pattern' });
        dice.addEventListener('click', () => { const x = Math.floor(Math.random() * (max - min + 1)) + min; f.set(x); values[p.key] = x; fire(); });
        f.append(dice);
      }
    } else if (p.type === 'bool') {
      const c = h('input', { type: 'checkbox', checked: !!v });
      c.addEventListener('change', () => { values[p.key] = c.checked; fire(); });
      box.append(h('label', { class: 'pt-field pt-check' }, c, h('span', { textContent: p.label })));
    } else if (p.type === 'choice') {
      const s = h('select', { 'aria-label': p.label });
      for (const ch of p.choices || []) { const [id, name] = Array.isArray(ch) ? ch : [ch, ch[0].toUpperCase() + ch.slice(1)]; s.append(h('option', { value: id, textContent: name })); }
      s.value = v; s.addEventListener('change', () => { values[p.key] = s.value; fire(); });
      box.append(h('label', { class: 'pt-field' }, h('span', { class: 'pt-label', textContent: p.label }), s));
    } else if (p.type === 'color') {
      const c = h('input', { type: 'color', value: typeof v === 'string' ? v : hex(v || [0, 0, 0]), 'aria-label': p.label });
      c.addEventListener('input', () => { values[p.key] = c.value; fire(); });
      const use1 = h('button', { type: 'button', class: 'pt-mini', textContent: 'Colour 1', title: 'Use colour 1' }); use1.addEventListener('click', () => { c.value = hex(app.colors.fg); values[p.key] = c.value; fire(); });
      box.append(h('label', { class: 'pt-field' }, h('span', { class: 'pt-label', textContent: p.label }), c, use1));
    } else if (p.type === 'levels') {
      const cur = { ...(p.default || {}), ...(v || {}) };
      values[p.key] = cur;
      const row = h('div', { class: 'pt-levels' }, h('span', { class: 'pt-label', textContent: p.label }));
      for (const [k, lab, lo, hi, st] of [['inBlack', 'Input black', 0, 254, 1], ['gamma', 'Gamma', 0.1, 9.99, 0.01], ['inWhite', 'Input white', 1, 255, 1], ['outBlack', 'Output black', 0, 255, 1], ['outWhite', 'Output white', 0, 255, 1]]) {
        const f = h('input', { type: 'number', min: lo, max: hi, step: st, value: String(cur[k]), 'aria-label': p.label + ' ' + lab, title: lab });
        f.addEventListener('input', () => { const x = +f.value; if (Number.isFinite(x)) { cur[k] = x; fire(); } });
        row.append(h('label', { class: 'pt-lv' }, h('small', { textContent: lab }), f));
      }
      box.append(row);
    } else if (p.type === 'point') {
      const cur = { ...(p.default || { x: 0.5, y: 0.5 }), ...(v || {}) }; values[p.key] = cur;
      const fx = numberField({ label: p.label + ' X', min: 0, max: 1, step: 0.01, value: cur.x, onInput: x => { cur.x = x; fire(); } });
      const fy = numberField({ label: p.label + ' Y', min: 0, max: 1, step: 0.01, value: cur.y, onInput: y => { cur.y = y; fire(); } });
      const pick = h('button', { type: 'button', class: 'pt-mini', textContent: 'Pick on the picture' });
      pick.addEventListener('click', () => extra.pickPoint?.(q => { cur.x = q.x; cur.y = q.y; fx.set(+q.x.toFixed(3)); fy.set(+q.y.toFixed(3)); fire(); }));
      box.append(fx, fy, extra.pickPoint ? pick : null);
    } else if (p.type === 'text') {
      const t = h('textarea', { rows: 4, value: v || '', 'aria-label': p.label });
      t.addEventListener('change', () => { values[p.key] = t.value; fire(); });
      const file = h('input', { type: 'file', hidden: true });
      const load = h('button', { type: 'button', class: 'pt-mini', textContent: 'Load from a file…' });
      load.addEventListener('click', () => file.click());
      file.addEventListener('change', async () => { const f = file.files[0]; if (!f) return; if (f.size > 64 * 1048576) { app.status('That file is too big for this setting.'); return; } t.value = await f.text(); values[p.key] = t.value; fire(); });
      box.append(h('div', { class: 'pt-field pt-field-wide' }, h('span', { class: 'pt-label', textContent: p.label }), t, load, file));
    } else if (p.type === 'curve') {
      box.append(curveEditor(values, p, fire));
    }
  }
  return box;
}

// Tone curve editor (HMP's curves): drag points, click to add, double-click a point to remove; presets from HMPEditorFx.CURVES.
function curveEditor(values, p, fire) {
  const S = 220, cv = h('canvas', { width: S, height: S, class: 'pt-curve', 'aria-label': 'Tone curve' });
  let pts = (values[p.key] || p.default).map(q => ({ ...q })), drag = -1;
  const draw = () => {
    const g = cv.getContext('2d'); g.clearRect(0, 0, S, S); g.fillStyle = '#fff'; g.fillRect(0, 0, S, S);
    g.strokeStyle = '#ddd'; g.beginPath(); for (let k = 1; k < 4; k++) { g.moveTo(k * S / 4, 0); g.lineTo(k * S / 4, S); g.moveTo(0, k * S / 4); g.lineTo(S, k * S / 4); } g.stroke();
    g.strokeStyle = '#bbb'; g.beginPath(); g.moveTo(0, S); g.lineTo(S, 0); g.stroke();
    const sorted = [...pts].sort((a, b) => a.x - b.x);
    g.strokeStyle = '#1a73e8'; g.lineWidth = 2; g.beginPath(); sorted.forEach((q, k) => k ? g.lineTo(q.x * S, (1 - q.y) * S) : g.moveTo(q.x * S, (1 - q.y) * S)); g.stroke();
    g.fillStyle = '#1a73e8'; for (const q of pts) { g.beginPath(); g.arc(q.x * S, (1 - q.y) * S, 4, 0, Math.PI * 2); g.fill(); }
  };
  const at = e => { const r = cv.getBoundingClientRect(); return { x: clampN((e.clientX - r.left) / r.width, 0, 1), y: clampN(1 - (e.clientY - r.top) / r.height, 0, 1) }; };
  const commit = () => { values[p.key] = [...pts].sort((a, b) => a.x - b.x).map(q => ({ ...q })); fire(); };
  cv.addEventListener('pointerdown', e => {
    const q = at(e); drag = pts.findIndex(o => Math.hypot(o.x - q.x, o.y - q.y) < 0.04);
    if (drag < 0) { pts.push(q); drag = pts.length - 1; }
    cv.setPointerCapture(e.pointerId); draw(); commit();
  });
  cv.addEventListener('pointermove', e => { if (drag < 0) return; const q = at(e); pts[drag] = q; draw(); commit(); });
  cv.addEventListener('pointerup', () => { drag = -1; });
  cv.addEventListener('dblclick', e => { const q = at(e), k = pts.findIndex(o => Math.hypot(o.x - q.x, o.y - q.y) < 0.04); if (k >= 0 && pts.length > 2) { pts.splice(k, 1); draw(); commit(); } });
  const presets = h('select', { 'aria-label': 'Curve presets' }, h('option', { value: '', textContent: 'Presets…' }));
  for (const [id, name, cpts] of p.presets || []) presets.append(h('option', { value: id, textContent: name, dataset: { pts: JSON.stringify(cpts || [{ x: 0, y: 0 }, { x: 1, y: 1 }]) } }));
  presets.addEventListener('change', () => { const o = presets.selectedOptions[0]; if (!o?.dataset.pts) return; pts = JSON.parse(o.dataset.pts).map(q => ({ ...q })); draw(); commit(); presets.value = ''; });
  draw();
  return h('div', { class: 'pt-curvebox' }, cv, h('div', {}, presets, h('p', { class: 'pt-hint', textContent: 'Drag the line. Click to add a point; double-click a point to remove it.' })));
}

/* ---------- colour picker (Edit colours) ---------- */
const BASIC = ['#000000', '#7f7f7f', '#880015', '#ed1c24', '#ff7f27', '#fff200', '#22b14c', '#00a2e8', '#3f48cc', '#a349a4', '#ffffff', '#c3c3c3', '#b97a57', '#ffaec9', '#ffc90e', '#efe4b0', '#b5e61d', '#99d9ea', '#7092be', '#c8bfe7'];
export const PALETTE = BASIC;
function rgb2hsv(r, g, b) { r /= 255; g /= 255; b /= 255; const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn; let hh = 0; if (d) hh = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; return [(hh * 60 + 360) % 360, mx ? d / mx : 0, mx]; }
function hsv2rgb(hh, s, v) { const f = n => { const k = (n + hh / 60) % 6; return v - v * s * Math.max(0, Math.min(k, 4 - k, 1)); }; return [Math.round(f(5) * 255), Math.round(f(3) * 255), Math.round(f(1) * 255)]; }
export async function editColours(app, which = 'fg') {
  const start = app.colors[which].slice();
  let [hh, s, v] = rgb2hsv(...start), a = start[3];
  const sv = h('canvas', { width: 200, height: 160, class: 'pt-sv', 'aria-label': 'Saturation and brightness' }), hue = h('canvas', { width: 20, height: 160, class: 'pt-hue', 'aria-label': 'Hue' });
  const swatch = h('div', { class: 'pt-swatch-big', title: 'New' }), old = h('div', { class: 'pt-swatch-big', title: 'Before' });
  old.style.setProperty('--c', `rgba(${start[0]},${start[1]},${start[2]},${start[3] / 255})`);
  const fields = {};
  const mk = (k, label, max) => { const f = h('input', { type: 'number', min: 0, max, step: 1, class: 'pt-num', 'aria-label': label }); fields[k] = f; return h('label', { class: 'pt-field' }, h('span', { class: 'pt-label', textContent: label }), f); };
  const hexIn = h('input', { type: 'text', maxLength: 7, class: 'pt-hex', 'aria-label': 'Hex colour code' });
  const cur = () => [...hsv2rgb(hh, s, v), a];
  const paint = () => {
    const g = sv.getContext('2d'), base = hsv2rgb(hh, 1, 1);
    const gx = g.createLinearGradient(0, 0, 200, 0); gx.addColorStop(0, '#fff'); gx.addColorStop(1, `rgb(${base})`); g.fillStyle = gx; g.fillRect(0, 0, 200, 160);
    const gy = g.createLinearGradient(0, 0, 0, 160); gy.addColorStop(0, 'rgba(0,0,0,0)'); gy.addColorStop(1, '#000'); g.fillStyle = gy; g.fillRect(0, 0, 200, 160);
    g.strokeStyle = v > 0.5 ? '#000' : '#fff'; g.beginPath(); g.arc(s * 200, (1 - v) * 160, 5, 0, Math.PI * 2); g.stroke();
    const k = hue.getContext('2d'); for (let y = 0; y < 160; y++) { k.fillStyle = `rgb(${hsv2rgb(y / 160 * 360, 1, 1)})`; k.fillRect(0, y, 20, 1); }
    k.strokeStyle = '#000'; k.strokeRect(0.5, hh / 360 * 160 - 1.5, 19, 3);
    const c = cur(); swatch.style.setProperty('--c', `rgba(${c[0]},${c[1]},${c[2]},${a / 255})`);
    const [H, S, V] = [hh, s, v]; fields.r.value = c[0]; fields.g.value = c[1]; fields.b.value = c[2]; fields.a.value = a; fields.h.value = Math.round(H); fields.s.value = Math.round(S * 100); fields.v.value = Math.round(V * 100);
    if (document.activeElement !== hexIn) hexIn.value = hex(c);
  };
  const drag = (el, fn) => { el.addEventListener('pointerdown', e => { el.setPointerCapture(e.pointerId); fn(e); const mv = ev => fn(ev), up = () => { el.removeEventListener('pointermove', mv); el.removeEventListener('pointerup', up); }; el.addEventListener('pointermove', mv); el.addEventListener('pointerup', up); }); };
  drag(sv, e => { const r = sv.getBoundingClientRect(); s = clampN((e.clientX - r.left) / r.width, 0, 1); v = clampN(1 - (e.clientY - r.top) / r.height, 0, 1); paint(); });
  drag(hue, e => { const r = hue.getBoundingClientRect(); hh = clampN((e.clientY - r.top) / r.height, 0, 0.9999) * 360; paint(); });
  const grid = (list, title) => h('div', { class: 'pt-colgrid', 'aria-label': title }, list.map(c => { const b = h('button', { type: 'button', class: 'pt-chip', title: c, style: { background: c }, 'aria-label': c }); b.addEventListener('click', () => { const x = parseHex(c); [hh, s, v] = rgb2hsv(...x); paint(); }); return b; }));
  const body = h('div', { class: 'pt-colours' },
    h('div', { class: 'pt-col-left' }, h('div', { class: 'pt-sub', textContent: 'Basic colours' }), grid(BASIC, 'Basic colours'), h('div', { class: 'pt-sub', textContent: 'Recent colours' }), grid(app.recent.map(hex), 'Recent colours'),
      h('div', { class: 'pt-sub', textContent: 'Custom colours' }), grid(app.custom.map(hex), 'Custom colours')),
    h('div', { class: 'pt-col-right' }, h('div', { class: 'pt-svrow' }, sv, hue, h('div', { class: 'pt-swatches' }, swatch, old)),
      h('div', { class: 'pt-colfields' }, mk('r', 'Red', 255), mk('g', 'Green', 255), mk('b', 'Blue', 255), mk('a', 'Opacity', 255), mk('h', 'Hue', 360), mk('s', 'Sat %', 100), mk('v', 'Bright %', 100), h('label', { class: 'pt-field' }, h('span', { class: 'pt-label', textContent: 'Hex' }), hexIn))));
  for (const k of ['r', 'g', 'b']) fields[k].addEventListener('input', () => { const c = ['r', 'g', 'b'].map(q => clampN(+fields[q].value || 0, 0, 255)); [hh, s, v] = rgb2hsv(...c); paint(); });
  fields.a.addEventListener('input', () => { a = clampN(+fields.a.value || 0, 0, 255); paint(); });
  for (const k of ['h', 's', 'v']) fields[k].addEventListener('input', () => { hh = clampN(+fields.h.value || 0, 0, 359.99); s = clampN(+fields.s.value || 0, 0, 100) / 100; v = clampN(+fields.v.value || 0, 0, 100) / 100; paint(); });
  hexIn.addEventListener('input', () => { const c = parseHex(hexIn.value); if (c) { [hh, s, v] = rgb2hsv(...c); paint(); } });
  paint();
  const r = await openDialog(app, 'Edit colours', { body, cls: 'pt-coldlg', buttons: [['Add to custom colours', 'custom'], ['OK', 'ok', { primary: true }], ['Cancel', 'cancel']], onButton: val => { if (val === 'custom') { app.addCustom(cur()); return true; } } }).result;
  if (r === 'ok' || r === 'custom') { app.setColor(which, cur()); return cur(); }
  return null;
}

/* ---------- unit conversion (px, cm, inches) ---------- */
export const toPx = (v, unit, dpi) => unit === 'in' ? v * dpi : unit === 'cm' ? v * dpi / 2.54 : v;
export const fromPx = (px, unit, dpi) => unit === 'in' ? px / dpi : unit === 'cm' ? px * 2.54 / dpi : px;
export const fmtUnit = (px, unit, dpi = 96) => unit === 'px' ? String(Math.round(px)) : String(+fromPx(px, unit, dpi).toFixed(2)); // pixels shown in the chosen unit
