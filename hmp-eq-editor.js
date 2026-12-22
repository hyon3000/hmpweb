/* HMP graphical equalizer editor (drag-points curve with frequency / gain edit boxes and +/- buttons).
 * ONE implementation for the playback "FFT Equalizer" (Play Settings) and the audio editors' Equalizer effect.
 * Maths (frequency axis, +-24 dB, interpolation) comes from hmp-eq-math.js (globalThis.HmpEqMath).
 * Usage: const ed = new HmpEqEditor.EQEditor(svgElement, points => ..., {idPrefix}); ed.setPoints(pts, true); ed.reset().
 * Exposes globalThis.HmpEqEditor = { EQEditor }. */
(function (g) {
  'use strict';
  const M = g.HmpEqMath; if (!M) throw new Error('hmp-eq-math.js must be loaded before hmp-eq-editor.js');
  if (typeof document !== 'undefined' && !document.getElementById('hmp-eq-editor-css')) {
    const st = document.createElement('style'); st.id = 'hmp-eq-editor-css';
    st.textContent = '.eq-hint{font-size:12px;color:#555;margin:4px 0}.eq-readout{display:flex;flex-wrap:wrap;align-items:center;gap:6px 12px;margin:4px 0}.eq-readout label{display:flex;align-items:center;gap:4px}.eq-field{width:88px;height:24px;border:1px solid #999;background:#fff;padding:2px 4px;text-align:right}.eq-field:disabled{background:#eee}.eq-btn{min-width:30px;font-weight:600;padding:2px 10px}.eq-msg{font-size:11px;color:#8a4b00}svg.eq-svg{display:block;width:100%;height:188px;touch-action:none;user-select:none;cursor:crosshair}svg.eq-svg [data-eq-point]{cursor:move}.eq-tablewrap{flex:1 1 100%;max-height:116px;overflow:auto;border:1px solid #999;background:#fff;border-radius:3px}.eq-table{width:100%;border-collapse:collapse;font-size:12px;color:#222}.eq-table th{position:sticky;top:0;background:#e4e4e4;text-align:right;padding:2px 8px;font-weight:600}.eq-table td{text-align:right;padding:2px 8px;cursor:pointer;font-variant-numeric:tabular-nums}.eq-table th:first-child,.eq-table td:first-child{text-align:center;width:36px}.eq-table tr.eq-sel td{background:#e07b00;color:#fff}.eq-table tbody tr:focus{outline:2px solid #1768a2;outline-offset:-2px}.eq-count{font-size:11px;color:#9aa}';
    document.head.appendChild(st);
  }
// Layout margins in CSS pixels. The plot area is whatever is left of the REAL on-screen size (this.vw x this.vh, kept = viewBox by hmp-svg-fit.js),
  // so markers are true circles of constant pixel radius at any aspect ratio / zoom / devicePixelRatio.
  const NS = 'http://www.w3.org/2000/svg', L = 34, RM = 12, T = 14, BM = 34, DOT = 5, DOT_SEL = 7, HIT = DOT_SEL + 2;
  const SF = g.HmpSvgFit; if (!SF) throw new Error('hmp-svg-fit.js must be loaded before hmp-eq-editor.js');
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  class EQEditor {
      constructor(svg, change, opts = {}) { this.svg = svg; this.change = change; this.idp = opts.idPrefix || 'media-eq'; svg.classList.add('eq-svg'); this.points = []; this.drag = null; this.sel = -1; this.vw = 320; this.vh = 188; this.buildReadout(); this.fit = SF.attach(svg, (w, h) => { this.vw = w; this.vh = h; this.draw(); }, { w: 320, h: 188 }); this.draw(); svg.addEventListener('pointerdown', e => this.down(e)); svg.addEventListener('pointermove', e => this.move(e)); svg.addEventListener('pointerup', e => this.up(e)); svg.setAttribute('tabindex', '0'); svg.addEventListener('keydown', e => { if ((e.key === 'Delete' || e.key === 'Backspace') && this.sel >= 0) { e.preventDefault(); this.delSel(); } }); svg.addEventListener('pointercancel', e => this.cancel(e)); svg.addEventListener('lostpointercapture', e => this.cancel(e)); }
      el(name, attrs = {}, text) { const e = document.createElementNS(NS, name); for (const [k, v] of Object.entries(attrs))
          e.setAttribute(k, v); if (text !== undefined)
          e.textContent = text; this.svg.append(e); return e; }
      px(x) { return L + x * (this.vw - RM - L); }
      py(db) { return T + (M.EQ_DB - db) / (2 * M.EQ_DB) * (this.vh - BM - T); }
      draw() { const W = this.vw, H = this.vh, R = W - RM, B = H - BM, px = x => this.px(x), py = db => this.py(db); this.svg.replaceChildren(); this.el('rect', { x: L, y: T, width: R - L, height: B - T, fill: '#fff', stroke: '#999', class: 'hmp-g-plot' }); for (const db of [-24, -12, 0, 12, 24]) {
          const y = py(db);
          this.el('line', { x1: L, x2: R, y1: y, y2: y, stroke: db === 0 ? '#777' : '#ddd', class: db === 0 ? 'hmp-g-zero' : 'hmp-g-grid' });
          this.el('text', { x: L - 4, y: y + 3, 'text-anchor': 'end', 'font-size': 11, fill: '#333', class: 'hmp-g-text' }, String(db));
      } for (const f of [20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000]) {
          const x = px(M.freqX(f));
          this.el('line', { x1: x, x2: x, y1: T, y2: B, stroke: '#ddd', class: 'hmp-g-grid' });
          this.el('text', { x, y: B + 14, 'text-anchor': 'middle', 'font-size': 10, fill: '#333', class: 'hmp-g-text' }, f >= 1000 ? `${f / 1000}k` : String(f));
      } this.el('text', { x: 3, y: 11, 'font-size': 11, class: 'hmp-g-text' }, 'dB'); this.el('text', { x: R, y: H - 4, 'font-size': 11, 'text-anchor': 'end', class: 'hmp-g-text' }, 'Hz'); const path = [{ x: 0, db: M.eqDbAt(this.points, 0) }, ...this.points, { x: 1, db: M.eqDbAt(this.points, 1) }].map((p, i) => `${i ? 'L' : 'M'}${px(p.x)},${py(p.db)}`).join(' '); this.el('path', { d: path, fill: 'none', stroke: '#1768a2', 'stroke-width': 2, class: 'hmp-g-line', 'data-eq-line': '1' }); this.points.forEach((p, i) => { const dot = this.el('circle', { cx: px(p.x), cy: py(p.db), r: i === this.sel ? DOT_SEL : DOT, fill: i === this.sel ? '#e07b00' : '#1768a2', stroke: 'white', 'stroke-width': 2, class: i === this.sel ? 'hmp-g-dot hmp-g-sel' : 'hmp-g-dot', 'data-eq-point': i }); if (i === this.sel) dot.setAttribute('data-eq-selected', '1'); const title = document.createElementNS(NS, 'title'); title.textContent = `${Math.round(M.xFreq(p.x))} Hz, ${p.db.toFixed(1)} dB`; dot.append(title); }); this.syncReadout(); }
      coords(e) { const r = this.svg.getBoundingClientRect(); return { x: (e.clientX - r.left) * this.vw / (r.width || 1), y: (e.clientY - r.top) * this.vh / (r.height || 1) }; }
      down(e) { if (e.button !== 0 || this.drag)
          return; const act = document.activeElement; if (act && this.box.contains(act)) act.blur(); const { x, y } = this.coords(e), R = this.vw - RM, B = this.vh - BM; if (x < L - 6 || x > R + 6 || y < T - 6 || y > B + 6)
          return; let at = this.points.findIndex(p => Math.hypot(this.px(p.x) - x, this.py(p.db) - y) <= HIT), created = false; if (at < 0) {
          // empty spot: create the point right now at the pressed frequency/gain, then drag it like any other point
          at = this.insert(clamp((x - L) / (R - L), 0, 1)); if (at < 0)
              return; created = true; this.sel = at; this.place(at, x, y); this.emit();
      } this.sel = at; this.syncReadout(); this.drag = { id: e.pointerId, at, x, y, moved: false, created }; this.svg.setPointerCapture(e.pointerId); e.preventDefault(); }
      // addEqPoint refuses an x within EQ_GAP of an existing point (same pixel column twice): try just beside it; place() then snaps to neighbour+/-GAP
      insert(u) { return M.insertEqPoint(this.points, u); }
      place(i, x, y) { const R = this.vw - RM, B = this.vh - BM; M.moveEqPoint(this.points, i, (x - L) / (R - L), M.EQ_DB - (y - T) / (B - T) * 2 * M.EQ_DB); }
      move(e) { const d = this.drag; if (!d || d.id !== e.pointerId)
          return; const { x, y } = this.coords(e); if (!d.moved && Math.hypot(x - d.x, y - d.y) < 3)
          return; d.moved = true; this.place(d.at, x, y); this.emit(); }
      up(e) { const d = this.drag; if (!d || d.id !== e.pointerId)
          return; this.move(e); this.drag = null; if (this.svg.hasPointerCapture(e.pointerId))
          this.svg.releasePointerCapture(e.pointerId); if (!d.moved && !d.created) this.draw(); /* a plain click only selects the point; Delete or Remove point removes it */ }
      cancel(e) { if (this.drag?.id === e.pointerId)
          this.drag = null; }
      emit() { this.draw(); this.change(this.points.map(p => ({ ...p }))); }
      // Replace the whole curve (presets, restoring the last curve); `silent` skips the change callback.
      setPoints(points, silent) { this.points = M.cleanPoints(points); this.sel = -1; if (silent) this.draw(); else this.emit(); }
      reset() { this.points = []; this.sel = -1; this.emit(); }
      // Readout: two edit boxes (frequency, gain) for the selected (last touched) point
      buildReadout() { const box = this.box = document.createElement('div'); box.className = 'eq-readout'; const mk = (label, kind, tip) => { const l = document.createElement('label'); l.append(label + ' '); const i = document.createElement('input'); i.type = 'text'; i.className = 'eq-field'; i.id = this.idp + '-' + kind; i.setAttribute('inputmode', 'text'); i.setAttribute('autocomplete', 'off'); i.setAttribute('aria-label', tip); i.title = tip + ' (Up/Down arrows nudge, Shift for bigger steps)'; i.addEventListener('keydown', e => this.fieldKey(e, kind)); i.addEventListener('change', () => this.commit(kind)); i.addEventListener('focus', () => { try { i.select(); } catch (_) { } }); l.append(i); box.append(l); return i; };
          this.fFreq = mk('Frequency', 'freq', 'Frequency of the selected point'); this.fDb = mk('Gain', 'db', 'Gain of the selected point'); const bt = (txt, id, tip, fn) => { const b = document.createElement('button'); b.type = 'button'; b.id = id; b.className = 'eq-btn'; b.textContent = txt; b.title = b.ariaLabel = tip; b.addEventListener('click', fn); box.append(b); return b; }; this.bAdd = bt('Add point', this.idp + '-add', 'Add a new point next to the selected one', () => this.addNext()); this.bDel = bt('Remove point', this.idp + '-del', 'Remove the selected point (Delete key)', () => this.delSel()); this.hint = document.createElement('span'); this.hint.className = 'eq-msg'; this.hint.setAttribute('aria-live', 'polite'); box.append(this.hint); this.buildTable(box); this.svg.after(box); this.syncReadout(); }
      // Table of ALL points (index, frequency, gain). Click / Enter / Up / Down selects the point. The model has no Q or filter type (a point is just frequency + gain; the curve is straight lines in dB on a log-frequency axis).
      buildTable(box) { const wrap = this.tableWrap = document.createElement('div'); wrap.className = 'eq-tablewrap'; const t = document.createElement('table'); t.className = 'eq-table'; t.id = this.idp + '-table'; t.setAttribute('aria-label', 'All equalizer points'); t.innerHTML = '<thead><tr><th>#</th><th>Frequency</th><th>Gain</th></tr></thead>'; this.tbody = document.createElement('tbody'); t.append(this.tbody); wrap.append(t); box.append(wrap); this.count = document.createElement('span'); this.count.className = 'eq-count'; box.insertBefore(this.count, wrap);
          this.tbody.addEventListener('click', e => { const tr = e.target.closest('tr'); if (tr) this.pick(+tr.dataset.i); });
          this.tbody.addEventListener('keydown', e => { const tr = e.target.closest('tr'); if (!tr) return; const i = +tr.dataset.i; if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); this.pick(i); } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); this.pick(clamp(i + (e.key === 'ArrowDown' ? 1 : -1), 0, this.points.length - 1), true); } }); }
      pick(i, focus) { if (!(i >= 0 && i < this.points.length)) return; this.sel = i; this.draw(); if (focus) this.tbody.children[i]?.focus(); }
      syncTable() { const pts = this.points, tb = this.tbody; this.count.textContent = pts.length ? `${pts.length} point${pts.length > 1 ? 's' : ''}` : 'No points yet (flat, 0 dB). Click the graph or press + to add one.'; this.tableWrap.style.display = pts.length ? '' : 'none'; while (tb.children.length > pts.length) tb.lastChild.remove(); while (tb.children.length < pts.length) { const tr = document.createElement('tr'); tr.tabIndex = 0; tr.append(document.createElement('td'), document.createElement('td'), document.createElement('td')); tb.append(tr); }
          pts.forEach((p, i) => { const tr = tb.children[i], c = tr.children; tr.dataset.i = i; const f = EQEditor.fmtFreq(M.xFreq(p.x)), d = EQEditor.fmtDb(p.db); if (c[0].textContent !== String(i + 1)) c[0].textContent = i + 1; if (c[1].textContent !== f) c[1].textContent = f; if (c[2].textContent !== d) c[2].textContent = d; const on = i === this.sel; tr.classList.toggle('eq-sel', on); tr.setAttribute('aria-selected', on ? 'true' : 'false'); });
          const s = tb.children[this.sel]; if (s) { const w = this.tableWrap, top = s.offsetTop, bot = top + s.offsetHeight; if (top < w.scrollTop + 22) w.scrollTop = Math.max(0, top - 22); else if (bot > w.scrollTop + w.clientHeight) w.scrollTop = bot - w.clientHeight; } }
      static fmtFreq(f) { return f >= 1000 ? `${+(f / 1000).toFixed(2)} kHz` : `${f < 100 ? +f.toFixed(1) : Math.round(f)} Hz`; }
      static fmtDb(d) { const v = Math.round(d * 10) / 10; return `${v > 0 ? '+' : ''}${v.toFixed(1)} dB`; }
      syncReadout() { const p = this.points[this.sel], on = !!p; this.fFreq.disabled = this.fDb.disabled = !on; this.fFreq.value = on ? EQEditor.fmtFreq(M.xFreq(p.x)) : ''; this.fDb.value = on ? EQEditor.fmtDb(p.db) : ''; this.fFreq.placeholder = this.fDb.placeholder = on ? '' : 'pick a point'; this.syncTable(); this.bDel.disabled = !on || this.points.length < 2; this.bDel.title = this.bDel.disabled && on ? 'The last point cannot be deleted here (use Reset EQ to clear)' : 'Delete the selected point'; }
      // [+]: new point halfway (on screen / log-frequency axis) between the selected point and the next one (or the top end of the axis), same gain
      addNext() { const at = M.addEqAfter(this.points, this.sel); if (at < 0) { this.say('There is no room for another point here.'); return; } this.sel = at; this.emit(); }
      delSel() { if (this.sel < 0 || this.sel >= this.points.length) return; const s = M.removeEqPoint(this.points, this.sel); if (s < 0) { this.say('The last point cannot be deleted here. Use Reset EQ to clear.'); return; } this.sel = s; this.emit(); }
      say(t) { this.hint.textContent = t; clearTimeout(this.hintTimer); this.hintTimer = setTimeout(() => { this.hint.textContent = ''; }, 2600); }
      static parse(text, kind) { const m = String(text).trim().replace(',', '.').match(kind === 'freq' ? /^([+-]?(?:\d+\.?\d*|\.\d+))\s*(khz|hz|k)?$/i : /^([+-]?(?:\d+\.?\d*|\.\d+))\s*(db)?$/i); if (!m) return NaN; let v = parseFloat(m[1]); if (kind === 'freq' && m[2] && m[2].toLowerCase().startsWith('k')) v *= 1000; return v; }
      // move the selected point exactly as a drag would (same moveEqPoint + emit path)
      setSel(freq, db) { const p = this.points[this.sel]; if (!p) return; if (freq < M.EQ_MIN || freq > M.EQ_MAX) this.say('Frequency limited to 20 Hz - 20 kHz.'); else if (Math.abs(db) > M.EQ_DB) this.say('Gain limited to \u00b124 dB.'); const want = M.freqX(clamp(freq, M.EQ_MIN, M.EQ_MAX)); M.setEqPoint(this.points, this.sel, freq, db); if (Math.abs(p.x - want) > 1e-6) this.say('A point cannot pass its neighbour. Move the neighbour first.'); this.emit(); }
      commit(kind) { const p = this.points[this.sel]; if (!p) return; const v = EQEditor.parse((kind === 'freq' ? this.fFreq : this.fDb).value, kind); if (!Number.isFinite(v) || (kind === 'freq' && v <= 0)) { this.syncReadout(); this.say(kind === 'freq' ? 'Please type a frequency such as 440, 1200 or 1.2k.' : 'Please type a gain in dB such as -3 or +3.5.'); return; } const f = M.xFreq(p.x); if (kind === 'freq') this.setSel(v, p.db); else this.setSel(f, v); }
      fieldKey(e, kind) { if (e.key === 'Enter') { e.preventDefault(); this.commit(kind); const i = kind === 'freq' ? this.fFreq : this.fDb; try { i.select(); } catch (_) { } return; } if (e.key === 'Escape') { this.syncReadout(); return; } if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return; const p = this.points[this.sel]; if (!p) return; e.preventDefault(); const dir = e.key === 'ArrowUp' ? 1 : -1, f = M.xFreq(p.x); if (kind === 'freq') this.setSel(f * 2 ** (dir * (e.shiftKey ? 1 / 3 : 1 / 12)), p.db); else this.setSel(f, p.db + dir * (e.shiftKey ? 3 : 0.5)); }
  }
  
  // ---- ready-made block for an effect-parameter panel (audio editors): graph + edit boxes + Reset. Starts flat, then remembers the last curve of this page session.
  let lastPoints = [];
  function mountParam(container, values, idPrefix, onChange) {
    const NSV = 'http://www.w3.org/2000/svg', wrap = document.createElement('div'); wrap.className = 'eq-param'; wrap.style.cssText = 'grid-column:1/-1;max-width:640px;min-width:0';
    const svg = document.createElementNS(NSV, 'svg'); svg.setAttribute('aria-label', 'Equalizer curve: click an empty spot to add a point, drag a point to move it, click a point to select it, press Delete to remove the selected point'); svg.classList.add('hmp-g-svg'); svg.style.background = 'var(--hmp-surface-sunken, #f2f2f2)'; svg.style.borderRadius = '4px'; wrap.append(svg);
    const ed = new EQEditor(svg, pts => { lastPoints = pts; values.points = pts; if (onChange) onChange(pts); }, { idPrefix });
    const hint = document.createElement('div'); hint.className = 'eq-hint'; hint.textContent = 'Click the graph to add a point, click a point to select it, drag to move it. Delete removes the selected point.';
    const reset = document.createElement('button'); reset.type = 'button'; reset.id = idPrefix + '-reset'; reset.textContent = 'Reset EQ (flat)'; reset.onclick = () => ed.reset();
    wrap.append(hint, reset);
    container.append(wrap);
    ed.setPoints(M.cleanPoints(values.points).length ? values.points : lastPoints, true); values.points = ed.points.map(p => ({ ...p }));
    return ed;
  }
  g.HmpEqEditor = { EQEditor, mountParam, math: M };
})(typeof globalThis !== 'undefined' ? globalThis : self);
