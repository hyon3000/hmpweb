// Score window worker: owns the canvas, reads measures from a file or memory, lays out and draws only the visible systems (scroll mode)
// or whole pages (page mode, geometry from hdr.page). Only 64-measure blocks near the view are ever held, so memory stays flat for any size.
import { BLOCK, pageOf } from './score-model.mjs?v=ea6c3712';
import { Engraver, SvgCtx, resolveStatesX } from './score-engrave.mjs?v=a4e2b912';
import { FileSource, MemSource, OverlaySource, writeOut } from './score-source.mjs?v=daae6a44';
import { viewPlan, viewMeasures, cursorToView, selToView, hitsToReal, clearViewCache } from './score-staves.mjs?v=587e1d00';

let canvas = null, g = null, src = null, fontBytes = null, fontOK = false;
const eng = new Engraver({ sp: 8 });
const layouts = new Map();
const view = { concert: null, part: null, mmr: true, inv: false, fold: true, showHidden: false };
// staff groups drawn overlaid + hidden objects (score-staves.mjs): the real staff/voice numbers are translated at the worker border
let vSrc = null, vVer = -1, vKey = '';
async function withView(d, fn) {
  if (d.view) Object.assign(view, d.view);
  if (vSrc !== src || vVer !== src.version || vKey !== viewKey()) { clearViewCache(); vSrc = src; vVer = src.version; vKey = viewKey(); }
  const pl = viewPlan(staffList(), src.hdr, view), q = pl.fold ? { ...d, sel: selToView(d.sel, pl), cursor: cursorToView(d.cursor, pl) } : d;
  const res = await fn(q); hitsToReal(res.hits, pl, d.cursor); return res;
}
let pickOffset = 0, pageStarts = null, pageKey = '';

async function loadFont(url) {
  try {
    const r = await fetch(url); if (!r.ok) throw 0;
    fontBytes = await r.arrayBuffer();
    const face = new FontFace('Bravura', fontBytes.slice(0)); await face.load(); self.fonts.add(face); fontOK = true;
  } catch { fontOK = false; fontBytes = null; }
  eng.font = fontOK;
}
const partOf = () => (view.part != null && src && src.hdr && src.hdr.parts && src.hdr.parts[view.part]) || null;
const staffList = () => { const p = partOf(); return p ? eng.partView(src.staves, [], p).staves : src.staves; };
function setup() {
  const pl = viewPlan(staffList(), src.hdr, view); eng.setScore(pl.hdr, pl.staves, { concert: view.concert ?? !!(src.hdr && src.hdr.concert), mmr: view.mmr, total: src.count, pickOffset });
  eng.setInvert(view.inv);
}
const viewKey = () => [view.concert, view.part, view.mmr, view.inv, view.fold, view.showHidden].join(',');

async function blockLayout(b, W, sp) {
  const key = b + '|' + W + '|' + sp + '|' + src.version + '|' + viewKey();
  let L = layouts.get(key); if (L) { layouts.delete(key); layouts.set(key, L); return L; }
  setup();
  const from = Math.max(0, b - 1) * BLOCK, to = Math.min(src.count, (b + 1) * BLOCK);
  let ms = await src.range(from, to), staves = src.staves; const off = b * BLOCK - from;
  const part = partOf(); if (part) { const pv = eng.partView(src.staves, ms, part); ms = pv.measures; staves = pv.staves; }
  { const vp = viewPlan(staves, src.hdr, view); ms = viewMeasures(ms, vp); staves = vp.staves; }
  const sts = resolveStatesX(ms, staves);
  eng.sp = sp;
  const preps = eng.prepBlock(ms, sts, off, staves);
  const systems = eng.layoutBlock(preps, staves, W, b === 0);
  const verses = eng.verseCount(preps, staves);
  const ext = eng.extents(preps, staves, verses);
  const spans = eng.collectSpans(preps);
  L = { b, preps, systems, verses, staves, ext, spans, total: src.count, h: eng.systemHeight(staves, verses, ext) };
  layouts.set(key, L); while (layouts.size > 5) layouts.delete(layouts.keys().next().value);
  return L;
}
const sysL = (L, i, n = 0) => ({ preps: L.preps, sys: L.systems[i], staves: L.staves, verses: L.verses, ext: L.ext, spans: L.spans, total: L.total, sysIndex: n });
const sysOf = (L, m) => { for (let i = 0; i < L.systems.length; i++) { const s = L.systems[i]; if (m >= L.preps[s.a].m.m && m <= L.preps[s.b - 1].m.m) return i; } return Math.max(0, L.systems.length - 1); };
const bg = (gc, W, H) => { gc.fillStyle = eng.paper; gc.fillRect(0, 0, W, H); };
const titleHeight = (W, sp) => { eng.sp = sp; const t = new SvgCtx(W, 10); return eng.titleBlock(t, 0, 0, W); };

// ------------------------------------------------------------- scroll mode
// extra space between systems when the score sets hdr.page.sysgap (staff spaces); automatic = none, as before
const scrollGap = sp => { const v = src && src.hdr && src.hdr.page && src.hdr.page.sysgap; return typeof v === 'number' ? Math.max(0, v) * sp : 0; };
async function render(q) {
  const { W, H, dpr, sp } = q, margin = 28;
  if (q.view) Object.assign(view, q.view);
  setup(); eng.sp = sp;
  if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) { canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr); }
  g.setTransform(dpr, 0, 0, dpr, 0, 0); bg(g, W, H);
  const hits = { events: [], measures: [], systems: [], caret: null };
  const total = src.count; if (!total) return { hits, top: 0, next: 0, prev: 0, last: 0, total };
  const top = Math.max(0, Math.min(total - 1, q.top | 0));
  let b = Math.floor(top / BLOCK), L = await blockLayout(b, W - 2 * margin, sp), si = sysOf(L, top);
  const first = L.preps[L.systems[si].a].m.m, sel = new Set(q.sel || []);
  let y = 12, n = 0, last = first, nextTop = first, prevTop = 0;
  if (si > 0) prevTop = L.preps[L.systems[si - 1].a].m.m;
  else if (b > 0) { const PL = await blockLayout(b - 1, W - 2 * margin, sp); prevTop = PL.preps[PL.systems[PL.systems.length - 1].a].m.m; }
  if (b === 0 && si === 0 && !q.noTitle) { eng.sp = sp; g.fillStyle = eng.ink; y += eng.titleBlock(g, margin, y, W - 2 * margin); }
  let sysCount = 0;
  while (y < H && n < 400) {
    const sys = L.systems[si];
    y += eng.drawSystem(g, sysL(L, si, sysCount), margin, y, W - 2 * margin, { sel, cursor: q.cursor, hits, hint: q.hint }) + scrollGap(sp);
    last = L.preps[sys.b - 1].m.m + 1; sysCount++; n++; si++;
    if (si >= L.systems.length) { b++; if (b * BLOCK >= total) break; L = await blockLayout(b, W - 2 * margin, sp); si = 0; }
    if (sysCount === 1) nextTop = L.preps[L.systems[si].a].m.m;
  }
  return { hits, top: first, next: nextTop, prev: prevTop, last, total, bottom: y };
}

// ------------------------------------------------------------- page mode
// pageStarts[b] = {page, y}: pagination state at the start of block b. Built lazily; one small object per block.
function pageState(geo) {
  const key = [geo.W, geo.sp, src.version, viewKey(), src.count].join('|');
  if (key !== pageKey || !pageStarts) { pageKey = key; pageStarts = [{ page: 0, y: -1, done: false }]; }
  return pageStarts;
}
async function walkPages(geo, onSystem, stopAt) {
  // flow systems through pages starting at the latest known block; calls onSystem(page, yInPage, L, i) for each
  const ps = pageState(geo), nb = Math.ceil(src.count / BLOCK);
  let b = 0; for (let i = 0; i < ps.length && i < nb; i++) { if (stopAt != null && ps[i].page >= stopAt) break; b = i; }
  let { page, y } = ps[b]; if (y < 0) y = geo.firstY ?? 0;
  for (; b < nb; b++) {
    if (!ps[b]) ps[b] = { page, y };
    const L = await blockLayout(b, geo.cw, geo.sp);
    for (let i = 0; i < L.systems.length; i++) {
      const h = eng.systemHeightOf(L, L.systems[i]);
      if (y > 0 && (L.systems[i].pb && !(page === 0 && y <= (geo.firstY || 0)) || y + h > geo.ch)) { page++; y = 0; }
      if (page === 0 && y === 0 && geo.titleH && !geo.titled) { y = geo.titleH; geo.titled = true; }
      if (onSystem) { const r = onSystem(page, y, L, i); if (r === false) return { page, done: false }; }
      y += h + geo.sysgap;
    }
    ps[b + 1] = { page, y };
  }
  ps.total = page + 1;
  return { page, done: true };
}
async function renderPageTo(gc, q) {
  const W = q.W, geo = (setup(), eng.pageGeometry(W)); eng.sp = geo.sp;
  const p = Math.max(0, q.page | 0);
  geo.titleH = (src.hdr.title || src.hdr.composer || src.hdr.subtitle) && pageOf(src.hdr).firstpage !== 'none' ? titleHeight(geo.cw, geo.sp) : 0;
  geo.firstY = geo.titleH;
  const info = { geo, page: p };
  bg(gc, geo.W, geo.H);
  const hits = { events: [], measures: [], systems: [], caret: null }; const sel = new Set(q.sel || []);
  let drawn = 0, x0 = geo.ml;
  if (geo.mirror && p % 2 === 1) x0 = geo.mr;
  eng.sp = geo.sp;
  if (p === 0 && geo.titleH) { gc.fillStyle = eng.ink; eng.titleBlock(gc, x0, geo.mt, geo.cw); }
  const res = await walkPages(geo, (page, y, L, i) => {
    if (page < p) return true; if (page > p) return false;
    eng.sp = geo.sp;
    eng.drawSystem(gc, sysL(L, i, drawn++), x0, geo.mt + y, geo.cw, { sel, cursor: q.cursor, hits, hint: q.hint });
    return true;
  }, p);
  eng.sp = geo.sp; eng.drawFrames(gc, geo, p + 1); eng.footer(gc, x0, geo.H - geo.mb * 0.4, geo.cw);
  gc.fillStyle = eng.ink; eng.text(gc, String(p + 1), geo.W / 2, geo.H - geo.mb * 0.4 + geo.sp * 1.6 * (src.hdr.copyright ? 1 : 0), geo.sp * 1.3, { align: 'center', family: 'sans-serif' });
  info.hits = hits; info.done = res.done; info.empty = drawn === 0;
  const ps = pageStarts; info.pages = ps && ps.total ? ps.total : null;
  info.pagesKnown = ps ? Math.max(...ps.map(s => s.page)) + 1 : 1;
  if (info.empty && p > 0) info.pages = info.pagesKnown;
  return info;
}
async function renderPage(q) {
  const { W, H, dpr } = q;
  if (q.view) Object.assign(view, q.view);
  if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) { canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr); }
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  const info = await renderPageTo(g, { ...q, W });
  return { hits: info.hits, page: info.page, pages: info.pages, pagesKnown: info.pagesKnown, empty: info.empty, pageH: info.geo.H, pageW: info.geo.W, sp: info.geo.sp };
}
async function pageCount(q) {
  if (q.view) Object.assign(view, q.view);
  setup(); const geo = eng.pageGeometry(q.W); eng.sp = geo.sp;
  geo.titleH = (src.hdr.title || src.hdr.composer) && pageOf(src.hdr).firstpage !== 'none' ? titleHeight(geo.cw, geo.sp) : 0; geo.firstY = geo.titleH;
  const r = await walkPages(geo, null, null); return { pages: r.page + 1, geo: { W: geo.W, H: geo.H, sp: geo.sp } };
}
async function exportPage(q) {
  const W = q.width || 794; if (q.view) Object.assign(view, q.view); setup(); const geo = eng.pageGeometry(W);
  const g2 = q.kind === 'svg' ? new SvgCtx(geo.W, geo.H, fontBytes ? "@font-face{font-family:'Bravura';src:url(data:font/woff2;base64," + b64(fontBytes) + ") format('woff2')}" : '', eng.paper) : null;
  let oc = null, ctx = g2; if (!g2) { oc = new OffscreenCanvas(Math.round(geo.W * (q.scale || 2)), Math.round(geo.H * (q.scale || 2))); ctx = oc.getContext('2d'); ctx.setTransform(q.scale || 2, 0, 0, q.scale || 2, 0, 0); }
  const info = await renderPageTo(ctx, { ...q, W });
  if (g2) return { text: g2.toString(), pages: info.pages, pagesKnown: info.pagesKnown };
  return { blob: await oc.convertToBlob({ type: 'image/png' }), pages: info.pages, pagesKnown: info.pagesKnown };
}

async function exportRange(q) {
  const { from, to, kind } = q, W = q.width || 1100, sp = q.sp || 8, margin = 28;
  if (q.view) Object.assign(view, q.view); setup(); eng.sp = sp;
  const systems = []; let H = 40;
  for (let b = Math.floor(from / BLOCK); b * BLOCK < to && b * BLOCK < src.count; b++) {
    const L = await blockLayout(b, W - 2 * margin, sp);
    for (let i = 0; i < L.systems.length; i++) { const s = L.systems[i], a = L.preps[s.a].m.m, z = L.preps[s.b - 1].m.m; if (z < from || a >= to) continue; systems.push({ L, i }); H += eng.systemHeightOf(L, s) + 2 * sp; }
  }
  if (H > 15000 && kind === 'png') return { tooBig: true };
  const g2 = kind === 'svg' ? new SvgCtx(W, H, fontBytes ? "@font-face{font-family:'Bravura';src:url(data:font/woff2;base64," + b64(fontBytes) + ") format('woff2')}" : '', eng.paper) : null;
  let oc = null, ctx = g2;
  if (!g2) { oc = new OffscreenCanvas(W, H); ctx = oc.getContext('2d'); bg(ctx, W, H); }
  let y = 20, sc = 0;
  for (const { L, i } of systems) y += eng.drawSystem(ctx, sysL(L, i, sc++), margin, y, W - 2 * margin, {}) + scrollGap(sp);
  if (g2) return { text: g2.toString() };
  return { blob: await oc.convertToBlob({ type: 'image/png' }) };
}
function b64(buf) { const u = new Uint8Array(buf); let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(s); }
async function firstPick() { try { const m = await src.range(0, 1); pickOffset = m[0] && m[0].pick ? 1 : 0; } catch { pickOffset = 0; } }

let queue = Promise.resolve();
self.onmessage = e => {
  const d = e.data;
  queue = queue.then(async () => {
    try {
      let res;
      switch (d.cmd) {
        case 'init': canvas = d.canvas; g = canvas.getContext('2d'); await loadFont(d.fontUrl); res = { font: fontOK }; break;
        case 'openFile': { const s = new FileSource(d.file); await s.open(p => self.postMessage({ progress: p })); src = new OverlaySource(s); layouts.clear(); pageStarts = null; await firstPick(); res = { hdr: s.hdr, staves: s.staves, count: s.count }; break; }
        case 'setMem': src = new MemSource(d.hdr, d.staves, d.measures); layouts.clear(); pageStarts = null; await firstPick(); res = { count: src.count }; break;
        case 'patch': { if (d.staves) src.staves = d.staves; if (d.hdr) src.hdr = d.hdr; if (d.replace) src.measures = d.replace; else for (const [i, m] of d.set || []) src.measures[i] = m; src.version++; pageStarts = null; if (src.measures && src.measures[0]) pickOffset = src.measures[0].pick ? 1 : 0; res = { count: src.count }; break; }
        case 'setView': Object.assign(view, d.view || {}); layouts.clear(); pageStarts = null; res = { view: { ...view } }; break;
        case 'render': res = await withView(d, render); break;
        case 'renderPage': res = await withView(d, renderPage); break;
        case 'pageCount': res = await pageCount(d); break;
        case 'exportPage': res = await exportPage(d); break;
        case 'export': res = await exportRange(d); break;
        case 'range': res = { measures: await src.range(d.from, d.to) }; break;
        // editing: score-store.mjs on the main thread keeps the overlay (edits); the file stays read-only here
        case 'overlay': { if (d.fresh || !(src instanceof OverlaySource)) src = new OverlaySource(null); src.set(d.desc); layouts.clear(); pageStarts = null; await firstPick(); res = { count: src.count }; break; }
        case 'baseRange': res = { measures: await src.baseRange(d.from, d.to) }; break;
        case 'baseFirst': res = { measures: await src.base.firstOf(d.from, d.to) }; break;
        case 'save': res = await writeOut(src.save(), d.target || {}); break;
        case 'close': src = null; layouts.clear(); pageStarts = null; res = {}; break;
        default: res = {};
      }
      self.postMessage({ id: d.id, res });
    } catch (err) { self.postMessage({ id: d.id, err: String(err && err.message || err), friendly: !!(err && err.friendly) }); }
  });
};
