/* HMP "change over time" curve editor for the audio editors' effect dialogs (RAM editor and long-file editor).
 * A graph over the selection: the horizontal axis is seconds from the start of the selection, the vertical axis is the value of one effect
 * setting. Click empty space to add a point, drag a point to move it, the Time / Value boxes and the [+] / [-] buttons edit the selected point.
 * The result is a plain array [{x: 0..1 of the selection, y: value, m?: 's'|'c'}] stored in values[param.id] (so it is saved with the applied
 * effect, replayed by undo / bypass, and evaluated by hmp-curve-eval.js in the worker). Empty array = the setting stays constant.
 * Usage: HmpCurveEditor.mountSection(container, curveParams, values, { duration: () => seconds, onChange, idPrefix }).
 * Exposes globalThis.HmpCurveEditor = { mountSection, mountCurve, parseValue, parseTime, toText, fromText, refreshAll }. */
(function (g) {
  'use strict';
  if (typeof document !== 'undefined' && !document.getElementById('hmp-curve-editor-css')) {
    const st = document.createElement('style'); st.id = 'hmp-curve-editor-css';
    st.textContent = '.cv-box{grid-column:1/-1;max-width:640px;min-width:0;background:#f2f2f2;color:#222;border:1px solid #bbb;border-radius:4px;padding:6px 8px;margin:4px 0}.cv-box b{font-size:12px}.cv-svg{display:block;width:100%;height:150px;touch-action:none;user-select:none;cursor:crosshair;background:#fff;border-radius:3px}.cv-svg [data-cv-point]{cursor:move}.cv-row{display:flex;flex-wrap:wrap;align-items:center;gap:4px 10px;margin:4px 0}.cv-row label{display:flex;align-items:center;gap:4px;font-size:12px;color:#222}.cv-field{width:84px;height:24px;border:1px solid #999;background:#fff;color:#000;padding:2px 4px;text-align:right}.cv-field:disabled{background:#eee}.cv-btn{min-width:30px;font-weight:bold}.cv-msg{font-size:12px;color:#555;margin:2px 0}.cv-more{grid-column:1/-1}.cv-more>summary{cursor:pointer;font-size:13px}';
    document.head.appendChild(st);
  }
  const NS = 'http://www.w3.org/2000/svg', W = 320, H = 150, L = 38, R = 312, T = 10, B = 128, GAP = 0.0005;
  const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
  const registry = new Set(), seeded = new WeakMap(); // seeded: values object -> ids of always-shown curves that already got their starting shape
  const NUM = '([+-]?(?:\\d+\\.?\\d*|\\.\\d+))';
  // '1.5', '+3', '-6 dB', '40%', '250 ms' -> number (NaN when it is not a number). unit text after the number is ignored when it is a known unit.
  function parseValue(text, unit) { const m = String(text).trim().replace(',', '.').match(new RegExp('^' + NUM + '\\s*(db|%|ms|hz|s)?$', 'i')); if (!m) return NaN; return parseFloat(m[1]); }
  // seconds: '1.5', '1.5 s', '250 ms', '1:30'
  function parseTime(text) { const t = String(text).trim().replace(',', '.'); let m = t.match(/^(\d+):(\d+(?:\.\d+)?)$/); if (m) return +m[1] * 60 + parseFloat(m[2]); m = t.match(new RegExp('^' + NUM + '\\s*(s|sec|ms)?$', 'i')); if (!m) return NaN; return parseFloat(m[1]) / (m[2] && m[2].toLowerCase() === 'ms' ? 1000 : 1); }
  const fmtNum = v => String(+v.toFixed(Math.abs(v) >= 100 ? 1 : 2));
  const fmtVal = (v, q) => (q.unit === 'dB' && v > 0 ? '+' : '') + fmtNum(v) + (q.unit ? ' ' + q.unit : '');
  const fmtTime = s => fmtNum(s) + ' s';
  // text form used by the on-wave volume-envelope drawing: "seconds = dB, ..."
  function toText(points, dur) { return (points || []).map(p => (+(p.x * dur).toFixed(3)) + ' = ' + (+p.y.toFixed(1))).join(', '); }
  function fromText(text, dur, lo, hi) {
    const out = []; for (const part of String(text).split(/[;,\n]+/)) { const m = /^\s*(-?[\d.]+)\s*[=:@]\s*(-?[\d.]+|-inf|mute)\s*(?:db)?\s*$/i.exec(part); if (!m) continue; out.push({ x: clamp(Number(m[1]) / Math.max(dur, 1e-9), 0, 1), y: clamp(/inf|mute/i.test(m[2]) ? lo : Number(m[2]), lo, hi) }); }
    return out.sort((a, b) => a.x - b.x);
  }

  // q: {id, label, min, max, unit, base, noun, seed, syncText}; values[q.id] is the point array. opts: {duration():seconds, onChange(), idPrefix}
  function mountCurve(container, values, q, opts = {}) {
    const dur = () => { const d = opts.duration ? Number(opts.duration()) : 0; return d > 0 ? d : 1; };
    const idp = (opts.idPrefix || 'cv') + '-' + q.id, span = q.max - q.min;
    // Live plot size (CSS px, = the SVG viewBox via hmp-svg-fit.js): these shadow the default module constants so markers stay true circles at any size.
    let W = 320, H = 150, R = 312, B = 128;
    const box = document.createElement('div'); box.className = 'cv-box';
    const title = document.createElement('b'); title.textContent = q.label; box.append(title);
    const svg = document.createElementNS(NS, 'svg'); svg.setAttribute('class', 'cv-svg'); svg.setAttribute('aria-label', q.label + ': click to add a point, drag a point to move it'); svg.id = idp + '-graph'; svg.tabIndex = 0; box.append(svg);
    const row = document.createElement('div'); row.className = 'cv-row'; box.append(row);
    const field = (label, kind) => { const l = document.createElement('label'); l.append(label + ' '); const i = document.createElement('input'); i.type = 'text'; i.className = 'cv-field'; i.id = idp + '-' + kind; i.autocomplete = 'off'; l.append(i); row.append(l); return i; };
    const fT = field('Time', 'time'), fV = field('Value', 'value');
    const btn = (txt, id, tip, fn) => { const b = document.createElement('button'); b.type = 'button'; b.id = idp + '-' + id; b.className = 'cv-btn'; b.textContent = txt; b.title = b.ariaLabel = tip; b.onclick = fn; row.append(b); return b; };
    const bAdd = btn('+', 'add', 'Add a point after the selected one', () => addNext()), bDel = btn('−', 'del', 'Delete the selected point', () => delSel()), bClr = btn('Clear', 'clear', 'Remove all points (the setting stays constant)', () => { pts = []; sel = -1; commit(); });
    const shapeL = document.createElement('label'); shapeL.append('Shape '); const shapeS = document.createElement('select'); shapeS.id = idp + '-shape'; for (const [v, t] of [['', 'Straight'], ['s', 'Steps (hold)'], ['c', 'Smooth']]) shapeS.add(new Option(t, v)); shapeL.append(shapeS); row.append(shapeL);
    const msg = document.createElement('div'); msg.className = 'cv-msg'; box.append(msg);
    let pts = [], sel = -1, drag = null, shape = '', msgTimer = 0, busyMsg = false;
    const say = t => { msg.textContent = t; busyMsg = true; clearTimeout(msgTimer); msgTimer = setTimeout(() => { busyMsg = false; setHint(); }, 3000); };
    const base = () => (q.base && Number.isFinite(Number(values[q.base]))) ? Number(values[q.base]) : (q.min + q.max) / 2;
    const px = x => L + x * (R - L), py = y => T + (1 - (clamp(y, q.min, q.max) - q.min) / span) * (B - T);
    const shapeOf = () => pts.length ? pts[0].m || '' : shape;
    function setHint() { msg.textContent = pts.length ? 'Click empty space: add a point. Drag a point to move it. Type exact numbers in the boxes.' : 'No points yet: the setting stays at ' + fmtVal(base(), q) + '. Click the graph to make it change over time.'; }
    function el(name, attrs, text) { const e = document.createElementNS(NS, name); for (const k in attrs) e.setAttribute(k, attrs[k]); if (text !== undefined) e.textContent = text; svg.append(e); return e; }
    function curveY(x) { const f = g.HmpCurve && g.HmpCurve.evaluator(pts); return f ? f(x) : base(); }
    function draw() {
      svg.replaceChildren(); const d = dur();
      el('rect', { x: L, y: T, width: R - L, height: B - T, fill: '#fff', stroke: '#999', class: 'hmp-g-plot' });
      for (const v of [q.min, (q.min + q.max) / 2, q.max]) { const y = py(v); el('line', { x1: L, x2: R, y1: y, y2: y, stroke: '#ddd', class: 'hmp-g-grid' }); el('text', { x: L - 3, y: y + 4, 'text-anchor': 'end', 'font-size': 10, fill: '#333', class: 'hmp-g-text' }, fmtNum(v)); }
      for (let k = 0; k <= 4; k++) { const x = px(k / 4); el('line', { x1: x, x2: x, y1: T, y2: B, stroke: '#eee', class: 'hmp-g-grid' }); el('text', { x, y: B + 12, 'text-anchor': k === 0 ? 'start' : k === 4 ? 'end' : 'middle', 'font-size': 10, fill: '#333', class: 'hmp-g-text' }, fmtNum(d * k / 4) + (k === 4 ? ' s' : '')); }
      el('text', { x: 3, y: 9, 'font-size': 10, fill: '#333', class: 'hmp-g-text' }, q.unit || '');
      el('text', { x: (L + R) / 2, y: H - 3, 'text-anchor': 'middle', 'font-size': 10, fill: '#555', class: 'hmp-g-text' }, 'Time from the start of the selection');
      if (!pts.length) { const y = py(base()); el('line', { x1: L, x2: R, y1: y, y2: y, stroke: '#1768a2', 'stroke-width': 1.5, 'stroke-dasharray': '5 4', class: 'hmp-g-line' }); }
      else {
        const f = g.HmpCurve.evaluator(pts), dense = []; for (let k = 0; k <= 160; k++) dense.push(`${k ? 'L' : 'M'}${px(k / 160)},${py(f(k / 160))}`);
        el('path', { d: dense.join(' '), fill: 'none', stroke: '#1768a2', 'stroke-width': 2, class: 'hmp-g-line' });
        pts.forEach((p, i) => { const c = el('circle', { cx: px(p.x), cy: py(p.y), r: i === sel ? 7 : 5, fill: i === sel ? '#e07b00' : '#1768a2', stroke: 'white', 'stroke-width': 2, class: i === sel ? 'hmp-g-dot hmp-g-sel' : 'hmp-g-dot', 'data-cv-point': i }); const t = document.createElementNS(NS, 'title'); t.textContent = fmtTime(p.x * d) + ', ' + fmtVal(p.y, q); c.append(t); });
      }
      sync();
    }
    function sync() {
      const p = pts[sel], on = !!p; fT.disabled = fV.disabled = !on; fT.value = on ? fmtTime(p.x * dur()) : ''; fV.value = on ? fmtVal(p.y, q) : ''; fT.placeholder = fV.placeholder = on ? '' : '-';
      bDel.disabled = !on; bClr.disabled = !pts.length; shapeS.value = shapeOf(); shapeS.disabled = !pts.length; if (!busyMsg) setHint();
    }
    function commit() { values[q.id] = pts.map(p => p.m ? { x: p.x, y: p.y, m: p.m } : { x: p.x, y: p.y }); if (q.syncText) values[q.syncText] = toText(values[q.id], dur()); draw(); if (opts.onChange) opts.onChange(values[q.id]); }
    function insert(x, y) { // keep x strictly increasing; returns the index or -1
      x = clamp(x, 0, 1); if (pts.length >= 512) return -1; for (const p of pts) if (Math.abs(p.x - x) < GAP) return -1;
      const pt = { x, y: clamp(y, q.min, q.max) }; if (shapeOf()) pt.m = shapeOf(); pts.push(pt); pts.sort((a, b) => a.x - b.x); return pts.indexOf(pt);
    }
    function moveTo(i, x, y) { const lo = i > 0 ? pts[i - 1].x + GAP : 0, hi = i + 1 < pts.length ? pts[i + 1].x - GAP : 1; pts[i].x = clamp(x, lo, Math.max(lo, hi)); pts[i].y = clamp(y, q.min, q.max); }
    function addNext() {
      if (!pts.length) { sel = insert(0, base()); commit(); return; }
      if (sel < 0 || sel >= pts.length) sel = pts.length - 1;
      const cur = pts[sel], x1 = sel + 1 < pts.length ? pts[sel + 1].x : 1, at = insert((cur.x + x1) / 2, cur.y);
      if (at < 0) { say('There is no room for another point there.'); return; } sel = at; commit();
    }
    function delSel() { if (sel < 0 || sel >= pts.length) return; pts.splice(sel, 1); sel = Math.min(sel, pts.length - 1); commit(); }
    function coords(e) { const r = svg.getBoundingClientRect(); return { x: (e.clientX - r.left) * W / (r.width || 1), y: (e.clientY - r.top) * H / (r.height || 1) }; }
    const toX = x => clamp((x - L) / (R - L), 0, 1), toY = y => q.max - clamp((y - T) / (B - T), 0, 1) * span;
    svg.addEventListener('pointerdown', e => {
      if (e.button !== 0 || drag) return; const { x, y } = coords(e); if (x < L - 6 || x > R + 6 || y < T - 6 || y > B + 6) return; svg.focus();
      let at = pts.findIndex(p => Math.hypot(px(p.x) - x, py(p.y) - y) <= 8), created = false;
      if (at < 0) { at = insert(toX(x), toY(y)); if (at < 0) { say('There is no room for another point there.'); return; } created = true; sel = at; commit(); }
      sel = at; draw(); drag = { id: e.pointerId, moved: false, created, x, y }; try { svg.setPointerCapture(e.pointerId); } catch (_) { } e.preventDefault();
    });
    svg.addEventListener('pointermove', e => { if (!drag || drag.id !== e.pointerId) return; const { x, y } = coords(e); if (!drag.moved && Math.hypot(x - drag.x, y - drag.y) < 3) return; drag.moved = true; moveTo(sel, toX(x), toY(y)); commit(); });
    const end = e => { if (drag && drag.id === e.pointerId) { try { svg.releasePointerCapture(e.pointerId); } catch (_) { } drag = null; } };
    svg.addEventListener('pointerup', end); svg.addEventListener('pointercancel', end);
    svg.addEventListener('keydown', e => { if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); delSel(); } });
    const commitField = kind => {
      const p = pts[sel]; if (!p) return; const d = dur();
      if (kind === 'time') { const t = parseTime(fT.value); if (!Number.isFinite(t)) { sync(); say('Please type a time in seconds, for example 1.5.'); return; } moveTo(sel, t / d, p.y); }
      else { const v = parseValue(fV.value, q.unit); if (!Number.isFinite(v)) { sync(); say('Please type a number' + (q.unit ? ' such as 3 or -6 ' + q.unit : '') + '.'); return; } moveTo(sel, p.x, v); }
      commit();
    };
    for (const [inp, kind] of [[fT, 'time'], [fV, 'value']]) { inp.addEventListener('change', () => commitField(kind)); inp.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); commitField(kind); try { inp.select(); } catch (_) { } } else if (e.key === 'Escape') sync(); }); }
    shapeS.onchange = () => { shape = shapeS.value; pts = pts.map(p => { const o = { x: p.x, y: p.y }; if (shape) o.m = shape; return o; }); commit(); };
    // start from the stored curve (or the seed for curves that are always shown)
    const stored = g.HmpCurve ? g.HmpCurve.clean(values[q.id]) : []; const done = seeded.get(values) || new Set(); seeded.set(values, done);
    pts = stored.length ? stored : (q.always && q.seed && !done.has(q.id) ? q.seed.map(p => ({ ...p })) : []); done.add(q.id);
    values[q.id] = pts.map(p => ({ ...p })); if (q.syncText) values[q.syncText] = toText(values[q.id], dur());
    container.append(box); draw(); const fit = g.HmpSvgFit && g.HmpSvgFit.attach(svg, (w, h) => { W = w; H = h; R = w - 8; B = h - 22; draw(); }, { w: 320, h: 150 });
    const api = { el: box, refresh() { pts = g.HmpCurve.clean(values[q.id]); if (sel >= pts.length) sel = pts.length - 1; draw(); }, points: () => pts, setPoints(p) { pts = g.HmpCurve.clean(p); sel = -1; commit(); }, destroy() { registry.delete(api); if (fit) fit.dispose(); } };
    registry.add(api); return api;
  }

  // Mounts all curve params of one effect. Optional curves go into one collapsed "Change over time..." section; always-shown ones (the volume envelope) go inline.
  function mountSection(container, curves, values, opts = {}) {
    for (const a of [...registry]) if (!a.el.isConnected) registry.delete(a);
    const inline = curves.filter(q => q.always), optional = curves.filter(q => !q.always);
    for (const q of inline) mountCurve(container, values, q, opts);
    if (!optional.length) return;
    const det = document.createElement('details'); det.className = 'cv-more'; det.id = (opts.idPrefix || 'cv') + '-more';
    const sum = document.createElement('summary'); sum.textContent = 'Change over time…'; sum.title = 'Make this effect stronger or weaker as the sound plays'; det.append(sum);
    const note = document.createElement('div'); note.className = 'cv-msg'; note.textContent = 'Optional. Draw a graph so these settings change while the selection plays. Without points, the settings above are used for the whole selection.'; det.append(note);
    const inner = document.createElement('div'); inner.style.cssText = 'display:grid;gap:4px'; det.append(inner);
    const open = true; // graphs are shown by default so they are easy to find; the user can still fold the section
    for (const q of optional) mountCurve(inner, values, q, opts);
    det.open = open; det.addEventListener('toggle', () => { if (det.open) refreshAll(); });
    container.append(det);
  }
  const refreshAll = () => { for (const a of registry) if (a.el.isConnected) a.refresh(); };
  g.HmpCurveEditor = { mountSection, mountCurve, parseValue, parseTime, toText, fromText, refreshAll };
})(typeof globalThis !== 'undefined' ? globalThis : self);
