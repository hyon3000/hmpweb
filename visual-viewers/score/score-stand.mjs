// Music stand (performance mode): full-screen page view for playing from the screen. MIT.
// Pages come from the score worker (renderPage / exportPage), one page at a time, so scores of any length work; nothing here edits.
//   openStand({ items: [{ name, file?, overlay?, fresh? }], index, onClose }) -> api { close(), addFiles(files), items() }
// Controls: tap zones (left = back, right = forward, middle = menu), swipe, arrow / Space / PageUp / PageDown / Enter keys (page-turner
// pedals send these), game controller buttons, auto-turn while playing (with look-ahead), half-page turns, pen / highlighter notes that are
// kept per score in the browser (OPFS, else localStorage), a set list, night mode, and a screen wake lock.
import { startViewHost, MSG_INPAGE } from './score-view-host.mjs?v=53db2350';
import { createPlayback } from './score-play.mjs?v=dc34aebd';
import { convertToHmpscore } from './score-convert.mjs?v=a24d7cf8';

const FONT_URL = new URL('../../assets/fonts/Bravura.woff2', import.meta.url).href;
const PROBE_W = 800;
let current = null;

const CSS = `.ms-root{position:fixed;inset:0;z-index:99990;background:#111;color:#eee;font:15px system-ui,sans-serif;display:flex;flex-direction:column;user-select:none;-webkit-user-select:none}
.ms-root.night{background:#000}.ms-root.night .ms-bar{background:#14141a}
.ms-stage{position:relative;flex:1;min-height:0;overflow:hidden;touch-action:pan-y}.ms-stage.scroll{overflow-y:auto;overflow-x:hidden}
.ms-pages{position:relative;margin:0 auto}.ms-slot{position:absolute;left:0}.ms-slot canvas{position:absolute;left:0;top:0;display:block}
.ms-ink{position:absolute;inset:0;touch-action:none;z-index:5}
.ms-bar{position:absolute;left:0;right:0;top:0;z-index:10;display:flex;flex-wrap:wrap;gap:6px;align-items:center;padding:8px 10px;background:#262a31ee;transition:opacity .2s}
.ms-bar.hide{opacity:0;pointer-events:none}
.ms-bar button,.ms-bar select{font:inherit;padding:8px 12px;min-height:40px;background:#3a4150;color:#fff;border:1px solid #667;border-radius:6px;cursor:pointer}
.ms-bar button.on{background:#2f5fb8}.ms-bar button:disabled{opacity:.45}.ms-bar label{display:flex;gap:4px;align-items:center}
.ms-title{margin:0 auto 0 4px;font-size:15px;max-width:30vw;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ms-toast{position:absolute;left:50%;bottom:22px;transform:translateX(-50%);z-index:12;background:#000c;color:#fff;padding:10px 16px;border-radius:8px;max-width:80vw;text-align:center}
.ms-list{position:absolute;right:0;top:60px;bottom:0;width:min(360px,92vw);z-index:11;background:#1d2026f2;padding:10px;overflow:auto;border-left:1px solid #556}
.ms-list li{display:flex;gap:4px;align-items:center;margin:4px 0;list-style:none}.ms-list ol{padding:0;margin:8px 0}.ms-list li button{padding:6px 10px;background:#3a4150;color:#fff;border:1px solid #667;border-radius:5px}
.ms-list li .nm{flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;cursor:pointer;padding:6px}.ms-list li.cur .nm{color:#8cf;font-weight:600}
.ms-empty{margin:auto;text-align:center;padding:30px;max-width:30em;line-height:1.5}.ms-empty button{font:inherit;padding:10px 18px;margin:6px;border-radius:6px;border:1px solid #667;background:#2d5a9e;color:#fff;cursor:pointer}
.ms-root [hidden]{display:none!important}`;

export async function openStand(opts = {}) {
  if (current) { if (opts.items?.length) { await current.addItems(opts.items, true); } return current; }
  const items = [...(opts.items || [])]; let idx = Math.max(0, Math.min(items.length - 1, opts.index || 0));
  const S = { fit: 'page', half: false, inv: false, follow: true, look: 2, pos: 0, tool: null, color: '#d22', bar: true };
  try { const k = JSON.parse(localStorage.getItem('hmp-score-stand') || '{}'); for (const f of ['fit', 'half', 'inv', 'follow', 'look']) if (f in k) S[f] = k[f]; } catch { /* no saved settings */ }
  const saveSettings = () => { try { localStorage.setItem('hmp-score-stand', JSON.stringify({ fit: S.fit, half: S.half, inv: S.inv, follow: S.follow, look: S.look })); } catch { /* private mode */ } };

  if (!document.getElementById('ms-style')) { const st = document.createElement('style'); st.id = 'ms-style'; st.textContent = CSS; document.head.append(st); }
  const E = (tag, cls, text, parent) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; parent?.append(e); return e; };
  const root = E('div', 'ms-root'); root.setAttribute('role', 'application'); root.setAttribute('aria-label', 'Music stand');
  const stage = E('div', 'ms-stage', null, root), pages = E('div', 'ms-pages', null, stage);
  const slots = [0, 1].map(() => { const s = E('div', 'ms-slot', null, pages); const c = E('canvas', '', null, s), a = E('canvas', '', null, s); a.style.pointerEvents = 'none'; return { s, c, a, page: -1 }; });
  const ink = E('div', 'ms-ink', null, stage); ink.hidden = true;
  const empty = E('div', 'ms-empty', null, stage); empty.hidden = true;
  const bar = E('div', 'ms-bar', null, root), toastEl = E('div', 'ms-toast', null, root); toastEl.hidden = true;
  const listEl = E('div', 'ms-list', null, root); listEl.hidden = true;
  const fileIn = E('input'); fileIn.type = 'file'; fileIn.multiple = true; fileIn.hidden = true; fileIn.accept = '.hmpscore,.nwc,.nwctxt,.mxl,.musicxml,.mscx,.mscz,.gp,.gp3,.gp4,.gp5,.gpx,.musx'; root.append(fileIn);
  const btn = (label, fn, tip, parent = bar) => { const b = E('button', '', label, parent); b.type = 'button'; if (tip) { b.title = tip; b.setAttribute('aria-label', tip); } b.onclick = e => { e.stopPropagation(); fn(b); touchBar(); }; return b; };
  const nameEl = E('h2', 'ms-title', 'Music stand', bar);
  const bPrevPiece = btn('◀ Piece', () => void gotoItem(idx - 1), 'Previous piece in the set list'), bNextPiece = btn('Piece ▶', () => void gotoItem(idx + 1), 'Next piece in the set list');
  const bBack = btn('◀ Back', () => void turn(-1), 'Turn back a page'), bFwd = btn('Turn ▶', () => void turn(1), 'Turn the page forward');
  const bFit = btn('', () => { S.fit = S.fit === 'page' ? 'width' : 'page'; saveSettings(); syncBar(); void show(); }, 'Fit the whole page, or fill the width');
  const bHalf = btn('Half pages', () => { S.half = !S.half; if (!S.half) S.pos = Math.floor(S.pos); saveSettings(); syncBar(); void show(); }, 'Turn half a page at a time, so the music never stops at the page edge');
  const bPlay = btn('Play', () => void togglePlay(), 'Play the score from the page you are on'), bStop = btn('Stop', () => pb.stop(), 'Stop playing');
  const lf = E('label', '', null, bar), cf = E('input'); cf.type = 'checkbox'; lf.append(cf, 'Turn by itself'); cf.onchange = () => { S.follow = cf.checked; saveSettings(); };
  const lk = E('label', '', 'Early by ', bar), sk = E('select', '', null, lk); for (const n of [0, 1, 2, 4, 8]) { const o = E('option', '', n === 0 ? 'no measures' : n + (n === 1 ? ' measure' : ' measures'), sk); o.value = n; } sk.onchange = () => { S.look = +sk.value; saveSettings(); };
  const bNight = btn('Night', () => { S.inv = !S.inv; saveSettings(); syncBar(); void show(); }, 'Light notes on a dark page');
  const bPen = btn('Pen', () => setTool('pen'), 'Write on the page'), bHl = btn('Marker', () => setTool('hl'), 'Highlight on the page'), bEr = btn('Eraser', () => setTool('erase'), 'Rub out your notes');
  const bUndo = btn('Undo', () => void undoInk(), 'Undo the last note you wrote'), bClr = btn('Clear page', () => void clearInk(), 'Remove all your notes from this page');
  const bList = btn('Set list', () => { listEl.hidden = !listEl.hidden; renderList(); }, 'Choose or add pieces'), bFull = btn('Full screen', () => void fullscreen(), 'Fill the whole screen');
  const bClose = btn('Close', () => api.close(), 'Leave the music stand');

  // ---- worker plumbing
  let host = null, seq = 0; const pending = new Map();
  const call = (cmd, data = {}, tr = []) => new Promise((res, rej) => { if (!host) return rej(new Error('closed')); const id = ++seq; pending.set(id, { res, rej }); host.post({ cmd, id, ...data }, tr); });
  const onMsg = e => { const d = e.data; if (d.progress != null) { toast('Reading the score… ' + Math.round(d.progress * 100) + '%', 1500); return; } const p = pending.get(d.id); if (!p) return; pending.delete(d.id); d.err ? p.rej(Object.assign(new Error(d.err), { friendly: d.friendly })) : p.res(d.res); };
  let toastT = 0;
  function toast(t, ms = 3000) { toastEl.textContent = t; toastEl.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => { toastEl.hidden = true; }, ms); }

  // ---- document state
  let doc = null, ver = 0, aspect = Math.SQRT2, infoCache = new Map(), bmpCache = new Map(), showSeq = 0, manualHold = 0, endArmed = 0, closed = false, playM = null, lastFollowM = -1, annot = null, annKey = '', annTimer = 0;
  const undoS = [];
  const itemId = i => (items[i]?.name || '') + '|' + (items[i]?.size || items[i]?.file?.size || 0);

  async function probe(p, force) { // page layout facts at a fixed width: measure range and where each measure and system sits (normalised 0..1)
    const key = ver + '|' + p, c = infoCache.get(key); if (c && !force) { infoCache.delete(key); infoCache.set(key, c); return c; }
    const r = await call('renderPage', { W: PROBE_W, H: 8, dpr: 1, page: p, view: { inv: false } });
    const ms = r.hits.measures, W = r.pageW, H = r.pageH;
    const e = { p, empty: !!r.empty, pages: r.pages, known: r.pagesKnown, W, H, first: ms.length ? Math.min(...ms.map(m => m.m)) : -1, last: ms.length ? Math.max(...ms.map(m => m.m)) : -1,
      ms: ms.map(m => [m.m, m.x0 / W, m.x1 / W, m.sys]), sy: r.hits.systems.map(s => [s.y0 / H, s.y1 / H]) };
    if (!e.empty && H && W) aspect = H / W;
    infoCache.set(key, e); while (infoCache.size > 300) infoCache.delete(infoCache.keys().next().value);
    return e;
  }
  async function pageOfMeasure(t) {
    for (const e of infoCache.values()) if (!e.empty && e.first >= 0 && t >= e.first && t <= e.last) return e;
    let p = 0, e = await probe(0);
    if (t > e.last) { const per = Math.max(1, e.last - e.first + 1); p = Math.floor(t / per); }
    for (let g = 0; g < 80; g++) {
      e = await probe(p);
      if (e.empty) { p = Math.max(0, p > 0 ? p - 1 : 0); if (p === 0) return e; continue; }
      const per = Math.max(1, e.last - e.first + 1);
      if (t < e.first) { p = Math.max(0, p - Math.max(1, Math.floor((e.first - t) / per))); continue; }
      if (t > e.last) { const n = await probe(p + 1); if (n.empty || t < n.first) return e; p += Math.max(1, Math.floor((t - e.last) / per)); if (p === e.p) p++; continue; }
      return e;
    }
    return null;
  }
  const systemOf = (e, t) => { let best = null; for (const m of e.ms) if (m[0] <= t && (!best || m[0] > best[0])) best = m; return best || e.ms[0]; };

  // ---- annotations (per score): { pages: { "<page>": [ {k:'pen'|'hl', c, w, p:[x,y,...]} ] } }, kept in OPFS (".hmpscore.notes") or localStorage
  const safe = s => String(s).replace(/[^\w.\-]+/g, '_').slice(0, 90);
  async function loadInk() {
    annot = { pages: {} }; undoS.length = 0; annKey = itemId(idx); const it = items[idx]; if (!it) return;
    const fn = safe(annKey) + '.hmpscore.notes';
    try { const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('hmp-score-notes', { create: true }); const f = await (await dir.getFileHandle(fn)).getFile(); annot = JSON.parse(await f.text()); return; } catch { /* none there yet, or no OPFS */ }
    try { const t = localStorage.getItem('hmp-score-notes:' + fn); if (t) annot = JSON.parse(t); } catch { /* no saved notes */ }
    if (!annot || !annot.pages) annot = { pages: {} };
  }
  function saveInkSoon() {
    clearTimeout(annTimer); const a = annot, key = annKey; annTimer = setTimeout(async () => {
      const fn = safe(key) + '.hmpscore.notes', txt = JSON.stringify(a);
      try { const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('hmp-score-notes', { create: true }); const w = await (await dir.getFileHandle(fn, { create: true })).createWritable(); await w.write(txt); await w.close(); return; } catch { /* fall back */ }
      try { localStorage.setItem('hmp-score-notes:' + fn, txt); } catch { toast('Your notes could not be saved in this browser.'); }
    }, 500);
  }
  const strokesOf = p => (annot?.pages?.[p]) || [];
  function drawInk(slot) {
    const c = slot.a, g = c.getContext('2d'); g.clearRect(0, 0, c.width, c.height); if (slot.page < 0) return;
    const W = c.width, H = c.height;
    if (playM != null && slot.info && !slot.info.empty && slot.info.first >= 0 && playM >= slot.info.first && playM <= slot.info.last) {
      const m = systemOf(slot.info, playM), y = m && slot.info.sy[m[3]];
      if (m && y) { g.fillStyle = S.inv ? 'rgba(255,220,80,.28)' : 'rgba(255,170,0,.28)'; g.fillRect(m[1] * W, y[0] * H, Math.max(4, (m[2] - m[1]) * W), (y[1] - y[0]) * H); }
    }
    g.lineCap = 'round'; g.lineJoin = 'round';
    for (const s of strokesOf(slot.page)) paintStroke(g, s, W, H);
  }
  function paintStroke(g, s, W, H) {
    g.save(); g.strokeStyle = s.c; g.lineWidth = Math.max(1, s.w * W); if (s.k === 'hl') { g.globalAlpha = 0.35; g.globalCompositeOperation = S.inv ? 'screen' : 'multiply'; }
    g.beginPath(); const p = s.p; g.moveTo(p[0] * W, p[1] * H); if (p.length === 2) g.lineTo(p[0] * W + 0.1, p[1] * H); for (let i = 2; i < p.length; i += 2) g.lineTo(p[i] * W, p[i + 1] * H); g.stroke(); g.restore();
  }

  // ---- page images
  const dprOf = (w, h) => { let d = Math.min(2, globalThis.devicePixelRatio || 1); while (d > 1 && w * h * d * d > 12e6) d -= 0.25; return Math.max(1, d); };
  async function getPage(p, dW, dpr) {
    const key = [ver, dW, dpr, S.inv, p].join('|'), c = bmpCache.get(key); if (c) { bmpCache.delete(key); bmpCache.set(key, c); return c; }
    const info = await probe(p); if (info.empty && p > 0) return { info, bmp: null };
    const r = await call('exportPage', { kind: 'png', width: dW, page: p, scale: dpr, view: { inv: S.inv } });
    const bmp = await createImageBitmap(r.blob); const e = { info, bmp };
    bmpCache.set(key, e); while (bmpCache.size > 5) { const k = bmpCache.keys().next().value; try { bmpCache.get(k).bmp?.close(); } catch { /* done */ } bmpCache.delete(k); }
    return e;
  }
  function clearBitmaps() { for (const e of bmpCache.values()) try { e.bmp?.close(); } catch { /* ignore */ } bmpCache.clear(); }

  async function show() {
    const my = ++showSeq; if (closed) return;
    if (!doc) { for (const s of slots) { s.s.hidden = true; s.page = -1; } return; }
    const vw = stage.clientWidth, vh = stage.clientHeight; if (vw < 50 || vh < 50) return;
    const fitPage = S.fit === 'page' || S.half;
    const dW = Math.max(200, Math.floor(fitPage ? Math.min(vw, vh / aspect) : vw)), dH = Math.round(dW * aspect), dpr = dprOf(dW, dH);
    const p0 = Math.floor(S.pos), frac = S.pos - p0;
    try {
      const A = await getPage(p0, dW, dpr); if (my !== showSeq) return;
      if (A.info.empty && p0 > 0) { S.pos = Math.max(0, (A.info.known || 1) - 1); return show(); }
      const dH2 = Math.round(dW * aspect), second = S.half;
      const B = second ? await getPage(p0 + 1, dW, dpr) : null; if (my !== showSeq) return;
      stage.classList.toggle('scroll', !fitPage && dH2 > vh);
      pages.style.width = dW + 'px'; pages.style.height = (fitPage ? vh : Math.max(vh, dH2)) + 'px';
      const top0 = fitPage ? (second ? -frac * dH2 : Math.max(0, Math.round((vh - dH2) / 2))) : 0;
      const place = (slot, e, y, page) => {
        const ok = e && e.bmp; slot.s.hidden = !ok; slot.page = ok ? page : -1; slot.info = ok ? e.info : null; if (!ok) return;
        for (const c of [slot.c, slot.a]) { c.width = Math.round(dW * dpr); c.height = Math.round(dH2 * dpr); c.style.width = dW + 'px'; c.style.height = dH2 + 'px'; }
        slot.c.getContext('2d').drawImage(e.bmp, 0, 0, slot.c.width, slot.c.height); slot.s.style.top = y + 'px'; slot.s.style.width = dW + 'px'; slot.s.style.height = dH2 + 'px'; drawInk(slot);
      };
      place(slots[0], A, top0, p0); place(slots[1], B, top0 + dH2, p0 + 1);
      stage.style.background = S.inv ? '#000' : '#222'; if (!fitPage) stage.scrollTop = Math.min(stage.scrollTop, Math.max(0, dH2 - vh));
      const total = A.info.pages; nameEl.textContent = (items[idx]?.name || 'Music stand').replace(/\.hmpscore$/i, '') + ' — page ' + (p0 + 1) + (total ? ' of ' + total : '');
      void getPage(p0 + (second ? 2 : 1), dW, dpr).catch(() => {}); // next page ready before it is needed
    } catch (e) { if (e.message !== 'closed') { console.warn('[stand] show', e); toast('This page could not be drawn. Try turning the page.'); } }
  }

  // ---- turning pages
  async function turn(dir, manual = true) {
    if (!doc) return; if (manual && pb.state === 'playing') manualHold = Date.now() + 6000;
    if (S.fit === 'width' && !S.half) {
      const vh = stage.clientHeight, maxS = stage.scrollHeight - vh;
      if (dir > 0 && stage.scrollTop < maxS - 6) { stage.scrollBy({ top: Math.round(vh * 0.85), behavior: 'smooth' }); return; }
      if (dir < 0 && stage.scrollTop > 6) { stage.scrollBy({ top: -Math.round(vh * 0.85), behavior: 'smooth' }); return; }
    }
    const step = S.half ? 0.5 : 1, np = S.pos + dir * step;
    if (np < 0) { if (idx > 0 && Date.now() < endArmed) { await gotoItem(idx - 1); return; } if (idx > 0) { endArmed = Date.now() + 4000; toast('This is the first page. Go back again for the previous piece.'); } else toast('This is the first page.'); return; }
    const info = await probe(Math.floor(np));
    if (info.empty && Math.floor(np) > 0) {
      if (idx < items.length - 1) { if (Date.now() < endArmed) { await gotoItem(idx + 1); return; } endArmed = Date.now() + 4000; toast('End of the piece. Turn again for “' + items[idx + 1].name.replace(/\.hmpscore$/i, '') + '”.'); } else toast('This is the last page.');
      return;
    }
    S.pos = np; if (!S.half) stage.scrollTop = dir < 0 ? 1e9 : 0; await show();
  }

  // ---- playback with auto-turn
  const pb = createPlayback({
    getDoc: () => doc && { staves: doc.staves, hdr: doc.hdr, count: doc.count, read: (a, b) => call('range', { from: a, to: b }).then(r => r.measures), title: (items[idx]?.name || 'score').replace(/\.[^.]*$/, '') },
    say: toast,
    onState: st => { bPlay.textContent = st === 'playing' ? 'Pause' : st === 'paused' ? 'Continue' : 'Play'; if (st === 'stopped') { playM = null; slots.forEach(drawInk); } },
    onPos: m => { playM = m; void follow(m); },
  });
  async function togglePlay() {
    if (!globalThis.hmpMidiBridge) { toast('Playback is not available here.'); return; }
    if (pb.state !== 'stopped') { await pb.toggle(); return; }
    let from = 0; const e = await probe(Math.max(0, Math.floor(S.pos))); if (e && !e.empty && e.first >= 0) from = e.first; // start at the top of the page on show
    lastFollowM = -1; manualHold = 0; await pb.play(from);
  }
  async function follow(m) {
    if (m == null) return; slots.forEach(drawInk);
    if (!S.follow || Date.now() < manualHold || !doc || m === lastFollowM) return; lastFollowM = m;
    try {
      const t = Math.min(doc.count - 1, m + S.look), e = await pageOfMeasure(t); if (!e || m !== lastFollowM) return;
      let want = e.p; if (S.half) { const mm = systemOf(e, t), y = mm && e.sy[mm[3]]; if (y && (y[0] + y[1]) / 2 > 0.5) want += 0.5; }
      if (want !== S.pos) { S.pos = want; await show(); }
    } catch { /* following is best effort */ }
  }

  // ---- notes (pen / marker / eraser)
  function setTool(t) { S.tool = S.tool === t ? null : t; ink.hidden = !S.tool; syncBar(); if (S.tool) toast(t === 'erase' ? 'Touch your notes to rub them out. Tap the button again to go back to turning pages.' : 'Draw on the page. Tap the button again to go back to turning pages.', 3500); }
  let drawing = null, lastPen = 0;
  const slotAt = (cx, cy) => slots.find(s => { if (s.page < 0 || s.s.hidden) return false; const r = s.c.getBoundingClientRect(); return cx >= r.left && cx <= r.right && cy >= r.top && cy <= r.bottom; });
  ink.addEventListener('pointerdown', e => {
    if (e.pointerType === 'pen') lastPen = Date.now(); else if (e.pointerType === 'touch' && Date.now() - lastPen < 1500) return; // palm rejection
    const s = slotAt(e.clientX, e.clientY); if (!s) return; e.preventDefault(); ink.setPointerCapture(e.pointerId);
    const r = s.c.getBoundingClientRect(), x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
    if (S.tool === 'erase') { drawing = { s, erase: true, gone: [] }; eraseAt(drawing, x, y); return; }
    drawing = { s, st: { k: S.tool, c: S.tool === 'hl' ? '#ffd400' : S.color, w: S.tool === 'hl' ? 0.02 : 0.003, p: [x, y] } };
  });
  ink.addEventListener('pointermove', e => {
    if (!drawing) return; const r = drawing.s.c.getBoundingClientRect(), x = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)), y = Math.max(0, Math.min(1, (e.clientY - r.top) / r.height));
    if (drawing.erase) { eraseAt(drawing, x, y); return; }
    const p = drawing.st.p; if (Math.hypot(x - p[p.length - 2], (y - p[p.length - 1]) * aspect) < 0.002) return; p.push(x, y);
    const g = drawing.s.a.getContext('2d'), W = drawing.s.a.width, H = drawing.s.a.height, n = p.length; g.lineCap = 'round'; paintStroke(g, { ...drawing.st, p: p.slice(Math.max(0, n - 6)) }, W, H);
  });
  const endDraw = () => {
    if (!drawing) return; const d = drawing; drawing = null;
    if (d.erase) { if (d.gone.length) { undoS.push({ page: d.s.page, restore: d.gone }); saveInkSoon(); } return; }
    const pg = annot.pages[d.s.page] ||= []; pg.push(d.st); undoS.push({ page: d.s.page, added: d.st }); saveInkSoon(); drawInk(d.s);
  };
  ink.addEventListener('pointerup', endDraw); ink.addEventListener('pointercancel', endDraw);
  function eraseAt(d, x, y) {
    const pg = strokesOf(d.s.page), keep = []; let hit = false;
    for (const s of pg) { let near = false; for (let i = 0; i < s.p.length; i += 2) if (Math.hypot(s.p[i] - x, (s.p[i + 1] - y) * aspect) < 0.025) { near = true; break; } if (near) { d.gone.push(s); hit = true; } else keep.push(s); }
    if (hit) { annot.pages[d.s.page] = keep; drawInk(d.s); }
  }
  async function undoInk() {
    const u = undoS.pop(); if (!u) { toast('Nothing to undo.'); return; }
    if (u.added) annot.pages[u.page] = strokesOf(u.page).filter(s => s !== u.added); else if (u.restore) (annot.pages[u.page] ||= []).push(...u.restore); else if (u.all) annot.pages[u.page] = u.all;
    saveInkSoon(); slots.forEach(drawInk);
  }
  async function clearInk() { const p = Math.floor(S.pos); if (!strokesOf(p).length) { toast('There are no notes on this page.'); return; } undoS.push({ page: p, all: strokesOf(p) }); annot.pages[p] = []; saveInkSoon(); slots.forEach(drawInk); toast('Notes removed from this page. Undo brings them back.'); }

  // ---- loading pieces, set list
  async function loadItem(i) {
    const it = items[i]; if (!it) return; pb.stop(); clearTimeout(annTimer); idx = i; doc = null; ver++; infoCache.clear(); clearBitmaps(); S.pos = 0; playM = null; aspect = Math.SQRT2;
    for (const s of slots) { s.page = -1; s.s.hidden = true; }
    empty.hidden = true; nameEl.textContent = it.name; toast('Opening ' + it.name + '…', 1500);
    try {
      let r = null;
      if (it.file) r = await call('openFile', { file: it.file });
      if (it.overlay) { const o = await call('overlay', { desc: it.overlay, fresh: !it.file }); r = { ...(r || {}), count: o.count, hdr: it.overlay.hdr, staves: it.overlay.staves }; }
      if (!r) throw new Error('nothing to open');
      doc = { hdr: r.hdr, staves: r.staves, count: r.count };
      await loadInk(); await probe(0); S.pos = 0; await show(); syncBar();
    } catch (e) { if (e.message === 'closed') return; console.warn('[stand] open', e); showEmpty('“' + it.name + '” could not be opened on the music stand. It may be damaged.'); }
    renderList();
  }
  const gotoItem = async i => { if (i < 0 || i >= items.length) { toast(i < 0 ? 'This is the first piece.' : 'This is the last piece.'); return; } await loadItem(i); };
  function showEmpty(msg) {
    empty.hidden = false; empty.replaceChildren(); E('p', '', msg, empty);
    const b = E('button', '', 'Choose scores…', empty); b.onclick = () => fileIn.click();
    const c = E('button', '', 'Close', empty); c.onclick = () => api.close();
  }
  async function addFiles(files) {
    const fresh = [];
    for (const f of files) {
      let file = f; if (!/\.hmpscore$/i.test(f.name)) { toast('Opening ' + f.name + '…', 8000); const r = await convertToHmpscore(f); if (!r.file) { toast(r.message || 'That file could not be opened.', 5000); continue; } file = r.file; }
      fresh.push({ name: f.name.replace(/\.[^.]*$/, '') + '.hmpscore', file, size: f.size });
    }
    await addItems(fresh, !doc);
  }
  async function addItems(list, openFirst) { const was = items.length; items.push(...list); renderList(); if (list.length && (openFirst || !doc)) await loadItem(was); else if (list.length) toast(list.length + (list.length > 1 ? ' pieces added to the set list.' : ' piece added to the set list.')); }
  function renderList() {
    if (listEl.hidden) return; listEl.replaceChildren(); E('b', '', 'Set list', listEl); const ol = E('ol', '', null, listEl);
    items.forEach((it, i) => { const li = E('li', i === idx ? 'cur' : '', null, ol); const n = E('span', 'nm', (i + 1) + '. ' + it.name.replace(/\.hmpscore$/i, ''), li); n.onclick = () => void loadItem(i);
      const mv = (d, t, tip) => { const b = E('button', '', t, li); b.title = tip; b.setAttribute('aria-label', tip); b.onclick = () => { const j = i + d; if (j < 0 || j >= items.length) return; const cur = items[idx]; [items[i], items[j]] = [items[j], items[i]]; idx = items.indexOf(cur); renderList(); }; };
      mv(-1, '▲', 'Move up'); mv(1, '▼', 'Move down'); const x = E('button', '', '✕', li); x.title = 'Remove from the list'; x.setAttribute('aria-label', 'Remove from the list'); x.onclick = () => { if (i === idx) { toast('You cannot remove the piece that is open.'); return; } items.splice(i, 1); if (i < idx) idx--; renderList(); }; });
    const add = E('button', '', 'Add scores…', listEl); add.onclick = () => fileIn.click(); add.style.cssText = 'font:inherit;padding:8px 14px;margin-top:8px';
  }
  fileIn.onchange = () => { const f = [...fileIn.files]; fileIn.value = ''; if (f.length) void addFiles(f); };

  // ---- bar, taps, keys, controller, wake lock
  let barT = 0;
  function touchBar() { clearTimeout(barT); if (S.tool) return; barT = setTimeout(() => { if (listEl.hidden) { S.bar = false; bar.classList.add('hide'); } }, 6000); }
  function showBar(on) { S.bar = on; bar.classList.toggle('hide', !on); if (on) touchBar(); }
  function syncBar() {
    root.classList.toggle('night', S.inv); bFit.textContent = S.fit === 'page' ? 'Fit: whole page' : 'Fit: full width'; bFit.disabled = S.half;
    bHalf.classList.toggle('on', S.half); bNight.classList.toggle('on', S.inv); bPen.classList.toggle('on', S.tool === 'pen'); bHl.classList.toggle('on', S.tool === 'hl'); bEr.classList.toggle('on', S.tool === 'erase');
    cf.checked = S.follow; sk.value = String(S.look); bPrevPiece.disabled = idx <= 0; bNextPiece.disabled = idx >= items.length - 1; const has = !!doc;
    for (const b of [bBack, bFwd, bPlay, bStop, bPen, bHl, bEr, bUndo, bClr, bHalf, bFit, bNight]) if (b !== bFit) b.disabled = !has; if (S.half) bFit.disabled = true; else bFit.disabled = !has;
  }
  let down = null;
  stage.addEventListener('pointerdown', e => { if (e.target.closest('.ms-bar,.ms-list')) return; down = { x: e.clientX, y: e.clientY, t: Date.now(), id: e.pointerId }; });
  stage.addEventListener('pointerup', e => {
    if (!down || down.id !== e.pointerId || S.tool) { down = null; return; } const d = down; down = null;
    const dx = e.clientX - d.x, dy = e.clientY - d.y, w = stage.clientWidth;
    if (Math.abs(dx) > 70 && Math.abs(dy) < 50) { void turn(dx < 0 ? 1 : -1); return; }
    if (Math.hypot(dx, dy) > 12 || Date.now() - d.t > 600) return;
    const f = (e.clientX - stage.getBoundingClientRect().left) / w;
    if (!listEl.hidden) { listEl.hidden = true; return; }
    if (f < 0.3) void turn(-1); else if (f > 0.7) void turn(1); else showBar(!S.bar);
  });
  const onKey = e => {
    if (closed || e.ctrlKey || e.metaKey || e.altKey) return; if (e.target && /^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName) && e.key !== 'Escape') return;
    const k = e.key; let used = true;
    if (k === 'ArrowRight' || k === 'ArrowDown' || k === 'PageDown' || k === 'Enter' || (k === ' ' && !e.shiftKey) || k === 'n') void turn(1);
    else if (k === 'ArrowLeft' || k === 'ArrowUp' || k === 'PageUp' || k === 'Backspace' || (k === ' ' && e.shiftKey) || k === 'p') void turn(-1);
    else if (k === 'Home') { S.pos = 0; void show(); } else if (k === 'f') { S.fit = S.fit === 'page' ? 'width' : 'page'; saveSettings(); syncBar(); void show(); }
    else if (k === 'h') bHalf.click(); else if (k === 'b') bNight.click(); else if (k === 'm') showBar(!S.bar); else if (k === 'l') bList.click();
    else if (k === 'Escape') { if (!listEl.hidden) listEl.hidden = true; else if (S.tool) setTool(S.tool); else if (document.fullscreenElement) void document.exitFullscreen(); else api.close(); }
    else used = false;
    if (used) { e.preventDefault(); e.stopPropagation(); }
  };
  window.addEventListener('keydown', onKey, true);
  // game controllers (many Bluetooth pedals show up as one): any face/shoulder/d-pad button forward or back, edge triggered
  let gpRaf = 0, gpPrev = {};
  const FWD = [0, 5, 7, 13, 15], BACK = [1, 4, 6, 12, 14];
  function gpLoop() {
    gpRaf = 0; if (closed) return; const pads = (navigator.getGamepads?.() || []).filter(Boolean); if (!pads.length) return;
    for (const p of pads) {
      const pr = gpPrev[p.index] ||= {}; const hit = list => list.some(i => p.buttons[i]?.pressed) ; const ax = p.axes[0] || 0, ay = p.axes[1] || 0;
      const f = hit(FWD) || ax > 0.8 || ay > 0.8, b = hit(BACK) || ax < -0.8 || ay < -0.8;
      if (f && !pr.f) void turn(1); if (b && !pr.b) void turn(-1); pr.f = f; pr.b = b;
    }
    gpRaf = requestAnimationFrame(gpLoop);
  }
  const onPad = () => { if (!gpRaf && !closed) gpRaf = requestAnimationFrame(gpLoop); };
  window.addEventListener('gamepadconnected', onPad); onPad();
  let lock = null;
  const wake = async () => { try { if (!closed && !lock && navigator.wakeLock) { lock = await navigator.wakeLock.request('screen'); lock.addEventListener?.('release', () => { lock = null; }); } } catch { /* not allowed right now */ } };
  const onVis = () => { if (document.visibilityState === 'visible') void wake(); };
  document.addEventListener('visibilitychange', onVis); void wake();
  async function fullscreen() { try { if (document.fullscreenElement) await document.exitFullscreen(); else await root.requestFullscreen(); } catch { toast('Full screen is not available here.'); } }
  const ro = new ResizeObserver(() => { clearTimeout(ro.t); ro.t = setTimeout(() => void show(), 120); }); ro.observe(stage);

  const api = {
    items: () => items, addItems, addFiles,
    close() {
      if (closed) return; closed = true; current = null; pb.stop(); clearTimeout(annTimer); saveInkSoon(); ro.disconnect(); window.removeEventListener('keydown', onKey, true); window.removeEventListener('gamepadconnected', onPad);
      document.removeEventListener('visibilitychange', onVis); cancelAnimationFrame(gpRaf); try { lock?.release(); } catch { /* done */ } lock = null; clearBitmaps();
      if (document.fullscreenElement === root) void document.exitFullscreen().catch(() => {}); try { host?.terminate(); } catch { /* gone */ } host = null; for (const p of pending.values()) p.rej(new Error('closed')); pending.clear();
      root.remove(); try { opts.onClose?.(); } catch { /* caller's problem */ }
    },
    _test: { S, show, turn, probe, pageOfMeasure, follow: m => follow(m), state: () => ({ pos: S.pos, idx, ver, doc, aspect, playM }), pb, slots, host: () => host },
  };
  current = api; document.body.append(root); syncBar(); touchBar();
  try { root.requestFullscreen?.().catch(() => {}); } catch { /* optional */ }
  try {
    if (typeof OffscreenCanvas === 'undefined') throw new Error('no offscreen');
    host = await startViewHost(onMsg, () => toast('The music stand view had a problem. Close it and open it again.'));
    if (host.mode === 'page') toast(MSG_INPAGE, 6000);
    const oc = new OffscreenCanvas(1, 1); await call('init', { canvas: oc, fontUrl: FONT_URL }, host.mode === 'worker' ? [oc] : []);
  } catch (e) { console.warn('[stand] start', e); showEmpty('The music stand cannot draw pages in this browser. Please try a newer browser, or use the score editor instead.'); return api; }
  if (!items.length) showEmpty('Choose the scores you want to play from. You can add several and switch between them.');
  else await loadItem(idx);
  return api;
}
