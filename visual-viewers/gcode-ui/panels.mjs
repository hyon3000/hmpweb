// Legend (colours, line types, options) and statistics panels. Pure DOM + the gmeta object; the renderer is reached through callbacks.
import { h } from './sliders.mjs?v=69a87761';

export const fmtTime = s => { if (!(s > 0)) return '–'; s = Math.round(s); const d = Math.floor(s / 86400), hh = Math.floor(s % 86400 / 3600), m = Math.floor(s % 3600 / 60), ss = s % 60; return [d && d + 'd', (hh || d) && hh + 'h', (m || hh || d) && m + 'm', !d && !hh && ss + 's'].filter(Boolean).join(' '); };
export const fmtLen = mm => (mm >= 1000 ? (mm / 1000).toFixed(2) + ' m' : mm.toFixed(0) + ' mm');
export const fmtNum = v => { const a = Math.abs(v); return a >= 1000 ? v.toFixed(0) : a >= 100 ? v.toFixed(1) : a >= 10 ? v.toFixed(2) : v.toFixed(3).replace(/0+$/, '').replace(/\.$/, ''); };

// "Color by" choices. value = renderer view type. NC borrows the same view types with their own words.
export const COLOR_BY = [
  ['feature', 'Line type'], ['height', 'Height'], ['width', 'Width'], ['speed', 'Speed'], ['fan', 'Fan speed'], ['temperature', 'Temperature'],
  ['flow', 'Volumetric flow'], ['layerTimeLinear', 'Layer time'], ['tool', 'Filament (tool)'], ['colorPrint', 'Color changes'],
];
export const COLOR_BY_NC = [['feature', 'Move type'], ['height', 'Depth (Z)'], ['speed', 'Feed rate'], ['fan', 'Spindle'], ['tool', 'Tool']];
const UNITS = { height: 'mm', width: 'mm', speed: 'mm/s', actualSpeed: 'mm/s', fan: '%', temperature: '°C', flow: 'mm³/s', actualFlow: 'mm³/s', layerTimeLinear: 's', layerTimeLog: 's' };
const UNITS_NC = { height: 'mm', speed: 'mm/s', fan: 'rpm' };

const cssCol = c => { if (typeof c === 'string') return c; if (c && c.length >= 3) { const k = Math.max(c[0], c[1], c[2]) <= 1 ? 255 : 1; return `rgb(${Math.round(c[0] * k)},${Math.round(c[1] * k)},${Math.round(c[2] * k)})`; } return '#888'; };
export const toHex = c => { const s = cssCol(c); if (/^#[0-9a-f]{6}$/i.test(s)) return s.toLowerCase(); const m = /rgb\((\d+),(\d+),(\d+)\)/.exec(s); return m ? '#' + [m[1], m[2], m[3]].map(x => (+x).toString(16).padStart(2, '0')).join('') : '#888888'; };

// Per-feature totals summed over the layer table: [{i, name, vg, t, mm, g}] for features that exist in the file.
export function roleTotals(meta) {
  const R = meta.roles.length, out = [];
  for (let r = 0; r < R; r++) { let t = 0, mm = 0, g = 0, n = 0; for (const L of meta.layers) { t += L.roleT[r] || 0; mm += L.roleMm[r] || 0; g += L.roleG[r] || 0; n += L.roleN[r] || 0; } if (n > 0 || t > 0) out.push({ i: r, name: meta.roles[r], vg: meta.libvgcodeRoleOf[r] ?? 14, t, mm, g, n }); }
  return out;
}
export function totalTime(meta) { const t = meta.totals || {}; return t.slicerTime > 0 ? { s: t.slicerTime, from: 'slicer' } : { s: t.computedTime || 0, from: 'viewer' }; }

export function createLegend({ getR, getMeta, onViewType, onRole, onOption, getState, savedColors }) {
  const root = h('div', { class: 'gu-left-inner', 'data-gu': 'legend-wrap' });
  const sel = h('select', { 'aria-label': 'Color by', 'data-gu': 'colorby', title: 'Color the toolpath by…' });
  const logBox = h('input', { type: 'checkbox', 'data-gu': 'logscale' });
  const logRow = h('label', { class: 'gu-row', hidden: true }, logBox, 'Logarithmic scale');
  const body = h('div', { 'data-gu': 'legend-body' }), opts = h('div', { 'data-gu': 'options' });
  const det = h('details', { class: 'gu-panel', open: true, 'data-gu': 'legend' }, h('summary', {}, 'Legend'), h('div', { class: 'gu-row' }, sel), logRow, body, opts);
  let sig = '', rows = new Map(), lastType = null;
  sel.addEventListener('change', () => { logBox.checked = false; onViewType(sel.value); });
  logBox.addEventListener('change', () => onViewType(logBox.checked ? 'layerTimeLog' : 'layerTimeLinear'));
  const roleRow = (r) => {
    const R = getR(), vg = r.vg, cb = h('input', { type: 'checkbox', checked: true, 'aria-label': 'Show ' + r.name, 'data-role': String(vg), 'data-name': r.name });
    const col = h('input', { type: 'color', value: toHex(R.roleColor(vg)), 'aria-label': 'Color of ' + r.name, title: 'Click to change the color', 'data-role-color': String(vg), 'data-name': r.name });
    cb.addEventListener('change', () => onRole(vg, cb.checked)); col.addEventListener('input', () => { savedColors.set(r.name, col.value); getR().setRoleColor(vg, col.value); refreshSwatches(); onRole(vg, null); });
    const nm = h('span', { class: 'gu-name', title: r.name }, r.name), tm = h('span', { class: 'gu-num' }), fl = h('span', { class: 'gu-num' });
    const row = h('div', { class: 'gu-row', 'data-feature': r.name }, col, h('label', { title: r.name }, cb, nm), tm, fl);
    rows.set(r.i, { row, cb, col, tm, fl, vg }); return row;
  };
  const refreshSwatches = () => { const R = getR(); for (const o of rows.values()) { o.col.value = toHex(R.roleColor(o.vg)); o.cb.checked = R.isRoleVisible(o.vg); } };
  function fillBar(type) {
    const R = getR(), nc = getMeta().nc, rg = R.colorRange(type), u = (nc ? UNITS_NC : UNITS)[type === 'layerTimeLog' ? 'layerTimeLinear' : type] || '';
    const cols = (rg.colors || []).map(cssCol), bar = h('div', { class: 'gu-bar', 'data-gu': 'colorbar' });
    bar.style.background = cols.length > 1 ? 'linear-gradient(90deg,' + cols.join(',') + ')' : (cols[0] || '#888');
    const ticks = h('div', { class: 'gu-ticks', 'data-gu': 'ticks' });
    for (let i = 0; i < 5; i++) { const f = i / 4, v = rg.log && rg.min > 0 && rg.max > 0 ? rg.min * Math.pow(rg.max / rg.min, f) : rg.min + (rg.max - rg.min) * f; ticks.append(h('span', {}, fmtNum(v))); }
    body.append(bar, ticks, h('div', { class: 'gu-note', style: 'color:#c7d0dc' }, (u ? 'Unit: ' + u : '') + (Number.isFinite(rg.min) ? '' : '')));
  }
  function build() {
    const meta = getMeta(), R = getR(), st = getState(), type = st.viewType; body.textContent = ''; opts.textContent = ''; rows.clear();
    const list = meta.nc ? COLOR_BY_NC : COLOR_BY; const cur = type === 'layerTimeLog' ? 'layerTimeLinear' : type;
    if (sel.options.length !== list.length || sel.dataset.nc !== String(!!meta.nc)) { sel.textContent = ''; for (const [v, t] of list) sel.append(h('option', { value: v }, t)); sel.dataset.nc = String(!!meta.nc); }
    sel.value = cur; logRow.hidden = cur !== 'layerTimeLinear'; logBox.checked = type === 'layerTimeLog';
    if (type === 'feature') { const tot = roleTotals(meta), owner = new Map(); for (const r of tot) { const row = roleRow(r); if (owner.has(r.vg)) { row.dataset.shared = owner.get(r.vg); row.title = 'Shares colour and visibility with ' + owner.get(r.vg) + ' (this file has more line types than the viewer has colour slots)'; row.querySelector('.gu-name').textContent = r.name + ' ↔'; } else owner.set(r.vg, r.name); body.append(row); } if (!tot.length) body.append(h('div', { class: 'gu-note' }, 'No line types found yet.')); }
    else if (type === 'tool') {
      const tools = meta.tools.filter(t => t.used || meta.tools.length === 1), cl = st.toolColors;
      for (const t of tools.length ? tools : meta.tools) body.append(h('div', { class: 'gu-row', 'data-tool': String(t.id) }, h('span', { class: 'gu-sw', style: 'background:' + (cl[t.id] || '#888') }), h('span', { class: 'gu-name' }, (meta.nc ? 'Tool T' : 'Filament ') + (meta.nc ? t.id : t.id + 1) + (meta.cfg?.filamentTypes?.[t.id] ? ' · ' + meta.cfg.filamentTypes[t.id] : ''))));
    } else if (type === 'colorPrint') {
      const cc = meta.colorChanges || [], cl = st.ccColors;
      body.append(h('div', { class: 'gu-row' }, h('span', { class: 'gu-sw', style: 'background:' + (cl[0] || '#888') }), h('span', { class: 'gu-name' }, 'Start')));
      cc.forEach((c, i) => body.append(h('div', { class: 'gu-row', 'data-cc': String(i) }, h('span', { class: 'gu-sw', style: 'background:' + (cl[i + 1] || c.colour || '#888') }), h('span', { class: 'gu-name' }, (c.kind === 'tool' ? 'Tool change' : c.kind === 'pause' ? 'Pause' : 'Color change') + ' ' + (i + 1) + ' · layer ' + (c.layer + 1) + (Number.isFinite(c.z) ? ' (' + c.z.toFixed(2) + ' mm)' : '')))));
      if (!cc.length) body.append(h('div', { class: 'gu-note', style: 'color:#c7d0dc' }, 'This file has no color changes.'));
    } else fillBar(type);
    const O = meta.nc ? [['travels', 'Rapid moves'], ['toolChanges', 'Tool changes']] : [['travels', 'Travel'], ['retractions', 'Retractions'], ['unretractions', 'Unretractions'], ['wipes', 'Wipes'], ['seams', 'Seams'], ['toolChanges', 'Tool changes'], ['colorChanges', 'Color changes']];
    const g = h('div', { class: 'gu-views', style: 'flex-direction:column;gap:1px' }); for (const [k, t] of O) { const cb = h('input', { type: 'checkbox', 'data-option': k, checked: !!st.options[k] }); cb.addEventListener('change', () => onOption(k, cb.checked)); g.append(h('label', { class: 'gu-row' }, cb, t)); }
    opts.append(h('div', { class: 'gu-note', style: 'color:#c7d0dc;margin-top:4px' }, 'Show'), g);
    sig = type + '|' + meta.nc + '|' + meta.roles.join(',') + '|' + meta.tools.length + '|' + (meta.colorChanges || []).length; lastType = type; fill();
  }
  function fill() {
    const meta = getMeta(), st = getState();
    if (st.viewType === 'feature') {
      const tot = roleTotals(meta), all = tot.reduce((a, r) => a + r.t, 0) || 1;
      for (const r of tot) { const o = rows.get(r.i); if (!o) continue; o.tm.textContent = fmtTime(r.t) + ' ' + (r.t / all * 100).toFixed(1) + '%'; o.fl.textContent = r.mm > 0 ? fmtLen(r.mm) + ' ' + r.g.toFixed(1) + ' g' : ''; o.fl.title = 'Filament used'; }
      refreshSwatches();
    }
  }
  function update() {
    const meta = getMeta(), st = getState(), s = st.viewType + '|' + meta.nc + '|' + meta.roles.join(',') + '|' + meta.tools.length + '|' + (meta.colorChanges || []).length;
    if (s !== sig || lastType !== st.viewType) build(); else fill();
  }
  return { root: det, update, rebuild: build, refreshSwatches };
}

export function createStats({ getMeta, getSel, getRapid }) {
  const body = h('div', { 'data-gu': 'stats-body' }), det = h('details', { class: 'gu-panel', 'data-gu': 'stats' }, h('summary', {}, 'Statistics'), body);
  const kv = (k, v, attr) => h('div', { class: 'gu-kv', ...(attr ? { 'data-stat': attr } : {}) }, h('span', {}, k), h('span', {}, v));
  function update(progress) {
    const m = getMeta(), tt = totalTime(m), t = m.totals || {}, sel = getSel(), L = m.layers[sel.hi]; body.textContent = '';
    body.append(kv(m.nc ? 'Estimated machining time' : 'Estimated time', fmtTime(tt.s), 'time'), h('div', { class: 'gu-note', style: 'color:#c7d0dc;margin-bottom:3px', 'data-stat': 'time-source' }, tt.from === 'slicer' ? 'Time from the ' + (m.nc ? 'program' : 'slicer') + '.' : 'Estimated by this viewer (the file has no time of its own).'));
    const tot = roleTotals(m);
    if (m.nc) {
      const cut = tot.filter(r => r.name !== 'None').reduce((a, r) => a + r.t, 0), rest = Math.max(0, (t.computedTime || 0) - cut);
      body.append(kv('Cutting time', fmtTime(cut), 'cut'), kv('Rapid moves time', fmtTime(rest), 'rapid'));
      const rd = getRapid?.(); if (rd) body.append(kv('Rapid distance', fmtLen(rd.d) + (rd.partial ? ' (shown part)' : ''), 'rapid-dist'));
      const used = m.tools.filter(x => x.used); body.append(kv('Tools used', used.length ? used.map(x => 'T' + x.id).join(', ') : 'T0', 'tools'));
      body.append(kv('Levels', String(m.layers.length), 'layers'));
    } else {
      const mm = t.slicerFilamentMm > 0 ? t.slicerFilamentMm : t.filamentMm || 0, g = t.slicerFilamentG > 0 ? t.slicerFilamentG : t.filamentG || 0;
      body.append(kv('Filament', fmtLen(mm) + ' · ' + g.toFixed(1) + ' g', 'filament'), kv('Layers', String(m.totalLayers || m.layers.length), 'layers'));
    }
    if (L) body.append(kv((m.nc ? 'Level ' : 'Layer ') + (sel.hi + 1) + ' time', fmtTime(L.t), 'layer-time'));
    if (!m.nc && tot.length) { const all = tot.reduce((a, r) => a + r.t, 0) || 1, tb = h('table', { class: 'gu-table', 'data-gu': 'role-table' }, h('tr', {}, h('th', {}, 'Feature'), h('th', {}, 'Time'), h('th', {}, '%'), h('th', {}, 'Filament'))); for (const r of tot) tb.append(h('tr', {}, h('td', { title: r.name }, r.name), h('td', {}, fmtTime(r.t)), h('td', {}, (r.t / all * 100).toFixed(1)), h('td', {}, r.mm > 0 ? fmtLen(r.mm) + ' ' + r.g.toFixed(1) + ' g' : '–'))); body.append(tb); }
    if (progress) body.append(h('div', { class: 'gu-note' }, progress));
  }
  return { root: det, update };
}
