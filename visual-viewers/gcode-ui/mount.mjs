// G-code / NC preview UI (OrcaSlicer-style): camera, layer range, move slider, "Color by", legend, statistics.
// Entry: prepareGcodeUi(container) -> null (no WebGL2 / renderer: the caller keeps the old viewer) or {start(bus, hooks), dispose()}.
//   bus = {last: latest gmeta or null, fn: set by us -> called with every gmeta / gwindow message, post(msg)} (the worker connection, owned by the caller).
// The renderer comes from globalThis.hmpGcodeRendererFactory (tests) or visual-viewers/gcode-vg/vg-api.mjs (createGcodeRenderer(canvas, {})).
import { Camera, attachCameraInput } from './camera.mjs?v=fe0a6332';
import { pickBudget, isMobile, planRequest, needsReload, simplifiedNote } from './window-plan.mjs?v=e0146ba6';
import { createLayerSlider, createMoveBar, h } from './sliders.mjs?v=69a87761';
import { createLegend, createStats, fmtTime } from './panels.mjs?v=9e3719ef';
import { CSS } from './ui-style.mjs?v=5b44ee27';
import { defaultFeatureColor } from './feature-colors.mjs?v=7e21305a';

const LS_COLORS = 'hmp.gcode.roleColors';
const DEFAULT_TOOLS = ['#ff8a00', '#2f8cff', '#35c759', '#ff3b6b', '#c05cff', '#ffd60a', '#00c7be', '#a2845e'];

async function makeRenderer(canvas) {
  const f = globalThis.hmpGcodeRendererFactory;
  if (f) return await f(canvas, {});
  const mod = await import(new URL('../gcode-vg/vg-api.mjs?v=d5f341ed', import.meta.url).href);
  return await mod.createGcodeRenderer(canvas, {});
}

export async function prepareGcodeUi(container) {
  let R = null;
  const gl = h('canvas', { class: 'gu-gl', tabindex: '0', role: 'application', 'aria-label': 'G-code preview. Drag to rotate, right-drag to move, wheel to zoom.', 'data-gu': 'canvas' });
  try { R = await makeRenderer(gl); } catch { R = null; }
  if (!R) return null;
  if (!document.getElementById('gu-style')) document.head.append(h('style', { id: 'gu-style' }, CSS));
  let ui = null;
  return {
    renderer: R,
    start(bus, hooks = {}) { ui = createUi(container, gl, R, bus, hooks); return ui; },
    dispose() { ui?.dispose(); ui = null; try { R.dispose(); } catch { /* already gone */ } gl.remove(); },
  };
}

function createUi(container, glCanvas, R, bus, hooks) {
  const cam = new Camera(), ov = h('canvas', { class: 'gu-ov' }), host = h('div', { class: 'gu-host', 'data-hmp-gcode-ui': '1', tabindex: '-1' });
  const budget = pickBudget({ override: globalThis.hmpGcodeBudget, deviceMemory: navigator.deviceMemory, mobile: isMobile() });
  const ov2 = ov.getContext('2d');
  const S = { meta: null, win: null, sel: { lo: 0, hi: 0 }, followTop: true, viewType: 'feature', options: { travels: false, retractions: false, unretractions: false, wipes: false, seams: false, toolChanges: false, colorChanges: false }, toolColors: [], ccColors: [],
    moveFull: [0, 0], moveVal: 0, markerOn: false, playing: false, speed: 1, ticket: 0, lastReq: '', loading: false, closed: false, boundsFit: false, rapid: null, loaded: false };
  const saved = new Map(), hiddenRoles = new Map();
  // Colours the user picked are remembered by FEATURE NAME (lower case), so "Bottom surface" keeps its colour in the next file.
  try { for (const [k, v] of Object.entries(JSON.parse(localStorage.getItem(LS_COLORS) || '{}'))) if (/^#[0-9a-f]{6}$/i.test(v) && !/^\d+$/.test(k)) saved.set(k, v); } catch { /* no saved colours */ }
  const savedStore = { set(name, c) { saved.set(name.trim().toLowerCase(), c); try { localStorage.setItem(LS_COLORS, JSON.stringify(Object.fromEntries(saved))); } catch { /* storage off */ } } };
  const toast = h('div', { class: 'gu-toast', 'data-gu': 'toast', role: 'status' });
  const note = h('div', { class: 'gu-note gu-panel', 'data-gu': 'lod-note', hidden: true });
  const layerLabel = i => { const L = S.meta?.layers[i]; return (S.meta?.nc ? 'Level ' : 'Layer ') + (i + 1) + (L && Number.isFinite(L.z) ? ' · ' + (+L.z.toFixed(3)) + ' mm' : ''); };

  const legend = createLegend({
    getR: () => R, getMeta: () => S.meta, getState: () => S, savedColors: savedStore,
    onViewType: t => setViewType(t),
    onRole: (vg, on) => { if (on !== null) { hiddenRoles.set(vg, on); R.setRoleVisible(vg, on); } legend.refreshSwatches(); draw(); },
    onOption: (k, on) => { S.options[k] = on; R.setOption(k, on); draw(); },
  });
  const stats = createStats({ getMeta: () => S.meta, getSel: () => S.sel, getRapid: () => S.rapid });
  const layers = createLayerSlider({
    labelOf: layerLabel, noun: 'Layer',
    onChange: (lo, hi) => { S.sel = { lo, hi }; S.followTop = hi >= S.meta.layers.length - 1; S.markerOn = false; stopPlay(); applyLayers(); schedule(300); stats.update(); },
  });
  const move = createMoveBar({ onSeek: v => seek(v), onPlay: () => togglePlay(), onSpeed: v => { S.speed = v; } });
  const view = h('div', { class: 'gu-views', 'data-gu': 'views' },
    ...[['top', 'Top'], ['front', 'Front'], ['side', 'Side'], ['iso', 'Iso']].map(([k, t]) => h('button', { type: 'button', 'data-view': k, onclick: () => { cam.setView(k); draw(); } }, t)),
    h('button', { type: 'button', 'data-view': 'fit', title: 'Fit the whole print in the view', onclick: () => { cam.fit(); draw(); } }, 'Fit'));
  const foot = h('div', { class: 'gu-panel gu-foot' }, h('a', { href: new URL('../gcode-vg/README.md', import.meta.url).href, target: '_blank', rel: 'noopener', 'data-gu': 'source' }, 'Source and licence'));
  const viewPanel = h('div', { class: 'gu-panel gu-viewrow', 'aria-label': 'View' }, view);
  // Left column: the View row on top, the scrolling part (legend, statistics, notes) in the middle, the source link at the bottom; nothing overlaps.
  const scroller = h('div', { class: 'gu-scroll', tabindex: '0', 'aria-label': 'Legend and statistics' }, legend.root, stats.root, note);
  const left = h('div', { class: 'gu-left' }, viewPanel, scroller, foot);
  host.append(glCanvas, ov, left, layers.root, move.root, toast);
  container.append(host);

  // After every R.load() everything the user chose is sent again (the renderer may reset it).
  function applyColors() {
    const m = S.meta, seen = new Set();                    // colour per feature name; when names share a slot the first one wins
    if (m) m.roles.forEach((name, i) => { const slot = m.libvgcodeRoleOf[i]; if (slot === undefined || seen.has(slot)) return; seen.add(slot); R.setRoleColor(slot, saved.get(name.trim().toLowerCase()) || defaultFeatureColor(name)); });
  }
  function applyAll() {
    R.setViewType(S.viewType);
    applyColors();
    for (const [k, v] of Object.entries(S.options)) R.setOption(k, v);
    for (const [vg, on] of hiddenRoles) R.setRoleVisible(vg, on);
  }
  function applyLayers() {
    if (!S.win || !S.loaded) return;
    const base = S.win.base, last = Math.max(0, R.layerCount - 1);
    R.setLayers(Math.max(0, Math.min(last, S.sel.lo - base)), Math.max(0, Math.min(last, S.sel.hi - base)));
    syncMove(true); updateNote(); draw();
  }
  // The move slider follows the TOP layer only, like OrcaSlicer: lower layers stay fully drawn, the top layer is drawn up to the slider.
  // moveAll0 = first move of the whole layer range (the lower layers keep showing); the slider itself runs from the first move of the top layer.
  function moveFullOf() {
    const mr = R.getMoveRange(); let f = mr?.full;
    if (f && !Array.isArray(f)) f = [f.min ?? f.first ?? f[0], f.max ?? f.last ?? f[1]];
    f = f && Number.isFinite(f[0]) ? [f[0], f[1]] : [0, Math.max(0, R.vertexCount - 1)];
    S.moveAll0 = f[0]; let top = f[0];
    try { // ask the engine itself where its top layer starts (its "top layer only" view range), then switch that mode off again so the lower layers are not greyed
      R.setTopLayerOnly(true); const e = R.getMoveRange()?.enabled; if (Array.isArray(e) && Number.isFinite(e[0]) && e[0] >= f[0] && e[0] <= f[1]) top = e[0];
    } catch { top = f[0]; }
    try { R.setTopLayerOnly(false); } catch { /* engine without it */ }
    return [top, f[1]];
  }
  function syncMove(reset) {
    const f = moveFullOf(); S.moveFull = f; move.setRange(f[0], f[1]);
    if (reset) { S.moveVal = f[1]; R.setMoveRange(S.moveAll0, f[1]); }
    move.setValue(S.moveVal); readout();
  }
  function seek(v) { S.moveVal = Math.max(S.moveFull[0], Math.min(S.moveFull[1], Math.round(v))); S.markerOn = true; R.setMoveRange(S.moveAll0, S.moveVal); move.setValue(S.moveVal); readout(); draw(); }
  function readout() {
    const v = R.vertexAt(S.moveVal); if (!v) { move.line.textContent = 'Line –'; return; }
    const names = S.meta?.roles, idx = S.meta ? S.meta.libvgcodeRoleOf.indexOf(v.role) : -1;
    let tm = ''; try { const t = R.timeAt?.(S.moveVal); if (Number.isFinite(t)) tm = ' · ' + fmtTime(t); } catch { /* engine without timeAt */ }
    move.line.textContent = 'Line ' + v.line.toLocaleString() + ' · move ' + (S.moveVal - S.moveFull[0] + 1) + '/' + (S.moveFull[1] - S.moveFull[0] + 1) + tm;
    move.line.title = (names && idx >= 0 ? names[idx] + ' · ' : '') + 'x ' + (+v.x.toFixed(2)) + ' y ' + (+v.y.toFixed(2)) + ' z ' + (+v.z.toFixed(2)) + (v.feed ? ' · ' + (+v.feed.toFixed(1)) + ' mm/s' : '');
    move.line.dataset.line = String(v.line); move.line.dataset.vertex = String(S.moveVal);
  }
  let playRaf = 0, playLast = 0, playAcc = 0;
  function stopPlay() { if (!S.playing) return; S.playing = false; cancelAnimationFrame(playRaf); move.setPlaying(false); }
  function togglePlay() {
    if (S.playing) { stopPlay(); return; }
    if (S.moveFull[1] <= S.moveFull[0]) return;
    if (S.moveVal >= S.moveFull[1]) S.moveVal = S.moveFull[0];
    S.playing = true; move.setPlaying(true); playLast = performance.now(); playAcc = S.moveVal;
    const tick = now => {
      if (!S.playing || S.closed) return;
      const n = S.moveFull[1] - S.moveFull[0] + 1, per = Math.max(20, Math.min(2000, n / 10)) * S.speed;
      playAcc += per * Math.min(0.1, (now - playLast) / 1000); playLast = now; seek(playAcc);
      if (S.moveVal >= S.moveFull[1]) { stopPlay(); return; }
      playRaf = requestAnimationFrame(tick);
    };
    playRaf = requestAnimationFrame(tick);
  }
  function setViewType(t) { S.viewType = t; R.setViewType(t); legend.rebuild(); draw(); }
  function updateNote() { const t = simplifiedNote(S.win, S.sel); note.hidden = !t; note.textContent = t; }

  // ---- loading windows from the worker (gget -> gwindow), debounced
  let timer = 0, reqId = 1; const pending = new Map();
  const request = (from, to) => new Promise((res, rej) => { const id = ++reqId; pending.set(id, { res, rej }); bus.post({ type: 'gget', id, from, to, budget }); });
  function schedule(ms) { clearTimeout(timer); timer = setTimeout(reload, ms); }
  const say = t => { toast.textContent = t || ''; };
  const progressText = () => 'Reading the file… ' + S.meta.layers.length + ' layers so far. You can already look around.';
  async function reload() {
    const m = S.meta; if (S.closed || !m || !m.layers.length) return;
    if (S.win && !needsReload(S.win, S.sel, m, budget)) return;
    const req = planRequest(m, budget, S.sel), key = req.from + '-' + req.to + '-' + m.layers.length;
    if (S.win && key === S.lastReq) return;
    S.lastReq = key; const t = ++S.ticket; S.loading = true; say('Loading layers…');
    let w;
    try { w = await request(req.from, req.to); } catch { if (t === S.ticket && !S.closed) { S.loading = false; say('These layers could not be loaded. Try a smaller layer range.'); } return; }
    if (S.closed || t !== S.ticket) return;
    S.loading = false;
    if (!w.rowCount) { say(m.final ? '' : 'Reading the file…'); return; }
    S.win = { from: w.from, to: w.to, base: w.layerBase, fullFrom: w.fullFrom, truncated: w.truncated, rowCount: w.rowCount };
    S.toolColors = m.tools.map((x, i) => x.colour || DEFAULT_TOOLS[i % DEFAULT_TOOLS.length]); if (!S.toolColors.length) S.toolColors = [DEFAULT_TOOLS[0]];
    S.ccColors = [S.toolColors[0], ...(m.colorChanges || []).map((c, i) => c.colour || DEFAULT_TOOLS[(i + 1) % DEFAULT_TOOLS.length])];
    try { R.load(w.rows, { toolColors: S.toolColors, colorPrintColors: S.ccColors }); } catch { hooks.onFail?.('load'); return; }
    S.loaded = true;
    if (!S.boundsFit) { cam.setBounds(boundsOf(w.rows, m.nc)); cam.setSize(host.clientWidth, host.clientHeight); cam.fit(); S.boundsFit = true; }
    S.rapid = m.nc ? rapidOf(w.rows, w) : null;
    applyAll(); legend.rebuild(); applyLayers(); stats.update(); say(m.final ? '' : progressText());
    host.dataset.guWindow = JSON.stringify(S.win); host.dataset.guVertices = String(R.vertexCount); host.dataset.guLoads = String((+host.dataset.guLoads || 0) + 1);
  }
  function onMsg(m) {
    if (S.closed) return;
    if (m.type === 'gwindow') { const p = pending.get(m.id); if (p) { pending.delete(m.id); m.error ? p.rej(Error(m.error)) : p.res(m); } return; }
    if (m.type !== 'gmeta') return;
    if (m.error) { hooks.onFail?.(m.error); return; }
    const first = !S.meta; S.meta = m; const N = m.layers.length;
    if (!N) { say('Reading the file…'); return; }
    layers.setCount(N, S.followTop || first);
    const g = layers.get(); S.sel = { lo: first ? 0 : g.lo, hi: S.followTop || first ? N - 1 : Math.min(g.hi, N - 1) };
    layers.setRange(S.sel.lo, S.sel.hi);
    if (S.loaded) { applyColors(); legend.update(); }
    stats.update(m.final ? '' : progressText());
    if (!m.final) say(progressText()); else if (!S.loading) say('');
    host.dataset.guLayers = String(N); host.dataset.guFinal = String(!!m.final); host.dataset.guNc = String(!!m.nc);
    schedule(first ? 0 : 150);
  }

  // ---- bounds / grid / marker
  function boundsOf(rows, nc) {
    const n = rows.length / 16, u = new Uint32Array(rows.buffer, rows.byteOffset, rows.length), stride = Math.max(1, Math.floor(n / 60000)), xs = [], ys = [];
    let z0 = Infinity, z1 = -Infinity;
    for (let pass = 0; pass < 2 && !xs.length; pass++) for (let i = 0; i < n; i += stride) {
      if (pass === 0 && !nc && ((u[i * 16 + 11] >>> 8) & 255) === 8) continue;
      xs.push(rows[i * 16]); ys.push(rows[i * 16 + 1]); const z = rows[i * 16 + 2]; if (z < z0) z0 = z; if (z > z1) z1 = z;
    }
    if (!xs.length) return [0, 0, 0, 100, 100, 100];
    xs.sort((a, b) => a - b); ys.sort((a, b) => a - b);
    const q = (a, f) => a[Math.max(0, Math.min(a.length - 1, Math.round((a.length - 1) * f)))];
    return [q(xs, 0.0025), q(ys, 0.0025), z0, q(xs, 0.9975), q(ys, 0.9975), z1];
  }
  function rapidOf(rows, w) {
    const n = rows.length / 16, u = new Uint32Array(rows.buffer, rows.byteOffset, rows.length); let d = 0;
    for (let i = 1; i < n; i++) if (((u[i * 16 + 11] >>> 8) & 255) === 8) d += Math.hypot(rows[i * 16] - rows[(i - 1) * 16], rows[i * 16 + 1] - rows[(i - 1) * 16 + 1], rows[i * 16 + 2] - rows[(i - 1) * 16 + 2]);
    return { d, partial: w.layerBase > 0 || w.truncated || !S.meta.final };
  }
  let raf = 0;
  function draw() { if (raf || S.closed) return; raf = requestAnimationFrame(frame); }
  function frame() {
    raf = 0; if (S.closed) return;
    const w = host.clientWidth, hh = host.clientHeight, d = Math.min(devicePixelRatio || 1, 2);
    if (w < 2 || hh < 2) return;
    cam.setSize(w, hh);
    const W = Math.round(w * d), H = Math.round(hh * d);
    if (glCanvas.width !== W || glCanvas.height !== H) { R.resize(W, H); if (glCanvas.width !== W) glCanvas.width = W; if (glCanvas.height !== H) glCanvas.height = H; }
    if (ov.width !== W || ov.height !== H) { ov.width = W; ov.height = H; }
    if (S.loaded) R.render(cam.viewMatrix(), cam.projMatrix());
    ov2.setTransform(d, 0, 0, d, 0, 0); ov2.clearRect(0, 0, w, hh);
    drawGrid(); drawMarker();
    host.dataset.guCam = [cam.yaw, cam.pitch, cam.dist, ...cam.target].map(x => +x.toFixed(4)).join(',');
  }
  function drawGrid() {
    const b = cam.bounds; if (!b) return;
    const r = Math.max(b[3] - b[0], b[4] - b[1]), step = r > 600 ? 100 : r > 120 ? 50 : r > 40 ? 10 : 5;
    const x0 = Math.floor(Math.min(b[0], 0) / step) * step, x1 = Math.ceil(Math.max(b[3], step) / step) * step, y0 = Math.floor(Math.min(b[1], 0) / step) * step, y1 = Math.ceil(Math.max(b[4], step) / step) * step, z = Math.min(0, b[2]);
    if ((x1 - x0) / step > 80 || (y1 - y0) / step > 80) return;
    ov2.lineWidth = 1; ov2.strokeStyle = '#ffffff18'; ov2.beginPath();
    const seg = (a, c) => { const p = cam.project(a), q = cam.project(c); if (p && q) { ov2.moveTo(p[0], p[1]); ov2.lineTo(q[0], q[1]); } };
    for (let x = x0; x <= x1; x += step) seg([x, y0, z], [x, y1, z]);
    for (let y = y0; y <= y1; y += step) seg([x0, y, z], [x1, y, z]);
    ov2.stroke();
    const O = cam.project([0, 0, z]), L = Math.min(30, step * 3);
    for (const [v, c] of [[[L, 0, 0], '#e5484d'], [[0, L, 0], '#46a758'], [[0, 0, L], '#3e63dd']]) { const p = cam.project([v[0], v[1], v[2] + z]); if (O && p) { ov2.strokeStyle = c; ov2.lineWidth = 2; ov2.beginPath(); ov2.moveTo(O[0], O[1]); ov2.lineTo(p[0], p[1]); ov2.stroke(); } }
  }
  function drawMarker() {
    if (!S.loaded || !(S.markerOn || S.playing)) return;
    const v = R.vertexAt(S.moveVal); if (!v) return; const p = cam.project([v.x, v.y, v.z]); if (!p) return;
    ov2.lineWidth = 2; ov2.strokeStyle = '#fff'; ov2.fillStyle = '#ff3b3bcc'; ov2.beginPath(); ov2.arc(p[0], p[1], 7, 0, 7); ov2.stroke();
    ov2.beginPath(); ov2.moveTo(p[0], p[1]); ov2.lineTo(p[0] - 6, p[1] - 18); ov2.lineTo(p[0] + 6, p[1] - 18); ov2.closePath(); ov2.fill(); ov2.stroke();
    host.dataset.guMarker = p.slice(0, 2).map(x => Math.round(x)).join(',');
  }
  const offCam = attachCameraInput(glCanvas, cam, { onChange: draw, onDouble: (x, y) => { if (cam.centerOn(x, y, S.meta?.layers[S.sel.hi]?.z)) draw(); } });
  const ro = new ResizeObserver(() => { layers.refresh(); draw(); }); ro.observe(host);

  // Keys: Up/Down move the top layer (Shift, or focus on the bottom handle = the bottom one), PageUp/PageDown by 10, Left/Right step the move slider, Space plays.
  host.addEventListener('keydown', e => {
    const tg = e.target; if (/^(INPUT|SELECT|TEXTAREA)$/.test(tg.tagName)) return;
    if (tg === scroller && /^(Arrow(Up|Down)|Page(Up|Down)|Home|End| )$/.test(e.key)) return; // focus is on the legend scroll area: these keys scroll it
    const which = e.shiftKey || tg.dataset?.thumb === 'lo' ? 'lo' : 'hi'; let used = true;
    if (e.key === 'ArrowUp') layers.move(which, 1); else if (e.key === 'ArrowDown') layers.move(which, -1);
    else if (e.key === 'PageUp') layers.move(which, 10); else if (e.key === 'PageDown') layers.move(which, -10);
    else if (e.key === 'ArrowRight') seek(S.moveVal + (e.shiftKey ? 10 : 1)); else if (e.key === 'ArrowLeft') seek(S.moveVal - (e.shiftKey ? 10 : 1));
    else if (e.key === ' ' && !/^(BUTTON|A)$/.test(tg.tagName)) togglePlay(); else used = false;
    if (used) e.preventDefault();
  });
  bus.fn = onMsg; if (bus.last) onMsg(bus.last); else say('Reading the file…');
  draw();
  const dispose = () => {
    if (S.closed) return; S.closed = true; stopPlay(); clearTimeout(timer); cancelAnimationFrame(raf); offCam(); ro.disconnect(); bus.fn = null;
    for (const p of pending.values()) p.rej(Error('closed')); host.remove();
  };
  return { dispose, host, state: S, cam };
}
