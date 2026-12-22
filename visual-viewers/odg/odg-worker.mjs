// HMP drawing renderer: render worker. Opens the package, reads the (small) style sections once, then renders one page at a time
// as a stream: shapes are parsed and painted as they arrive, so memory does not grow with the size of the document.
import { Tokenizer, TreeBuilder, kids } from './odg-xml.mjs';
import { openSource, readPart, contentBytes, scanPages, OdgError } from './odg-source.mjs?v=e24092ba';
import { Styles, len, PX_CM } from './odg-style.mjs?v=cc63899f';
import { Painter } from './odg-paint.mjs?v=9d0b780f';
const WANT = new Set(['office:font-face-decls', 'office:styles', 'office:automatic-styles', 'office:master-styles']);
const SKIP = new Set(['office:forms', 'anim:par', 'anim:seq', 'presentation:notes', 'svg:title', 'svg:desc', 'office:event-listeners', 'office:annotation', 'presentation:settings', 'draw:glue-point', 'draw:layer-set']);
let src = null, styles = new Styles(), firstOffset = -1, contentSize = 0;
const cancelled = new Set();
const pending = new Map(); let rid = 0;
const imgCache = new Map(); let imgPix = 0; const IMG_LIMIT = 24e6;
const fillBitmaps = new Map(); let fillLoaded = false;
const yieldNow = () => new Promise(r => setTimeout(r, 0));
function post(m, tr) { postMessage(m, tr); }
// ---- head: style sections
async function parseSections(iter, limit) {
  let depth = 0, builder = null, want = false;
  const h = {
    start: (name, attrs, self) => {
      depth++;
      if (builder) { builder.start(name, attrs, self); return; }
      if (depth === 2 && WANT.has(name)) { builder = new TreeBuilder(); builder.start(name, attrs, self); if (self) { styles.ingest(builder.root); builder = null; } }
    },
    end: (name) => { depth--; if (builder) { builder.end(); if (builder.depth === 0) { styles.ingest(builder.root); builder = null; } } },
    text: (t) => { if (builder) builder.text(t); }
  };
  const tok = new Tokenizer(h), dec = new TextDecoder('utf-8');
  let seen = 0;
  for await (const chunk of iter) {
    let c = chunk;
    if (limit != null) { if (seen >= limit) break; if (seen + c.length > limit) c = c.subarray(0, limit - seen); }
    seen += c.length;
    if (!tok.push(dec.decode(c, { stream: true }))) break;
  }
  return tok;
}
async function openDoc(file) {
  src = null; styles = new Styles(); imgCache.clear(); imgPix = 0; fillBitmaps.clear(); fillLoaded = false;
  src = await openSource(file);
  contentSize = src.contentSize || 0;
  if (src.encrypted) return { encrypted: true };
  if (src.kind === 'zip') {
    const e = src.ents.get('styles.xml');
    if (e && e.usize < 96 << 20) { async function* one() { yield await (await import('./odg-source.mjs?v=e24092ba')).readPart(src, 'styles.xml', 96 << 20); } await parseSections(one(), null); }
  }
  let total = 0;
  firstOffset = -1;
  await scanPages(src, offs => { if (firstOffset < 0 && offs.length) firstOffset = offs[0]; }, { stopAfterFirst: true });
  if (firstOffset < 0) return { pages: 0 };
  // the content head carries automatic styles (and, in flat files, all styles)
  const tok = await parseSections(contentBytes(src, 0), firstOffset);
  return { pages: 1, first: firstOffset, size: contentSize, kind: src.kind };
}
function pageGeom(attrs) {
  const mname = attrs['draw:master-page-name'];
  const master = styles.masters.get(mname) || styles.masters.values().next().value || null;
  const L = (master && styles.layouts.get(master.layout)) || styles.layouts.values().next().value || {};
  let w = len(L['fo:page-width'], 21 * PX_CM), h = len(L['fo:page-height'], 29.7 * PX_CM);
  if (!(w > 1 && h > 1)) { w = 21 * PX_CM; h = 29.7 * PX_CM; }
  const dp = Object.assign({}, master?.style ? styles.page(master.style) : {}, attrs['draw:style-name'] ? styles.page(attrs['draw:style-name']) : {});
  const bg = {}; for (const k in dp) bg[k] = dp[k];
  const objs = dp['presentation:background-objects-visible'] !== 'false';
  return { w, h, master, dp: bg, objs, ml: len(L['fo:margin-left'], 0), mt: len(L['fo:margin-top'], 0) };
}
async function pageHead(offset) {
  let text = '';
  const dec = new TextDecoder('utf-8');
  for await (const c of contentBytes(src, offset)) { text += dec.decode(c, { stream: true }); if (text.indexOf('>') > 0 || text.length > 262144) break; }
  const m = /^<draw:page\b([^>]*)>/.exec(text.trimStart()) || /<draw:page\b([^>]*)>/.exec(text);
  const attrs = {};
  if (m) { const re = /([^\s=\/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g; let q; while ((q = re.exec(m[1]))) attrs[q[1]] = q[2] !== undefined ? q[2] : q[3]; }
  return attrs;
}
// ---- pictures
function b64bytes(s) {
  s = s.replace(/[^A-Za-z0-9+\/=]/g, '');
  const bin = atob(s); const out = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i); return out;
}
function sniff(b) {
  if (b.length > 8 && b[0] === 0x89 && b[1] === 0x50) return 'png'; if (b[0] === 0xff && b[1] === 0xd8) return 'jpeg'; if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return 'gif';
  if (b.length > 12 && b[0] === 0x52 && b[1] === 0x49 && b[8] === 0x57 && b[9] === 0x45) return 'webp'; if (b[0] === 0x42 && b[1] === 0x4d) return 'bmp';
  const head = new TextDecoder().decode(b.subarray(0, 600)); if (/<svg[\s>]/.test(head)) return 'svg';
  if (b.length > 44 && b[40] === 0x20 && b[41] === 0x45 && b[42] === 0x4d && b[43] === 0x46) return 'emf';
  if ((b[0] === 0xd7 && b[1] === 0xcd && b[2] === 0xc6 && b[3] === 0x9a) || (b.length > 4 && b[0] === 1 && b[1] === 0 && b[2] === 9 && b[3] === 0) || (b[0] === 2 && b[1] === 0 && b[2] === 9 && b[3] === 0)) return 'wmf';
  if (b[0] === 0x49 && b[1] === 0x49 || b[0] === 0x4d && b[1] === 0x4d) return 'tiff';
  return 'unknown';
}
function askMain(type, payload, tr) { return new Promise((res) => { const id = ++rid; pending.set(id, res); post({ type, rid: id, ...payload }, tr); setTimeout(() => { if (pending.delete(id)) res(null); }, 20000); }); }
async function decodeBytes(bytes, hint) {
  const kind = sniff(bytes);
  if (kind === 'png' || kind === 'jpeg' || kind === 'gif' || kind === 'webp' || kind === 'bmp') {
    const blob = new Blob([bytes], { type: 'image/' + kind });
    try {
      let bm = await createImageBitmap(blob);
      if (bm.width * bm.height > 14e6) { const k = Math.sqrt(14e6 / (bm.width * bm.height)); const sm = await createImageBitmap(bm, { resizeWidth: Math.max(1, Math.floor(bm.width * k)), resizeHeight: Math.max(1, Math.floor(bm.height * k)), resizeQuality: 'medium' }); bm.close(); bm = sm; }
      return bm;
    } catch { return null; }
  }
  if (kind === 'svg' || kind === 'emf' || kind === 'wmf') {
    const copy = bytes.slice().buffer;
    return await askMain('decode', { kind, bytes: copy, hint }, [copy]);
  }
  return null;
}
async function loadImage(imNode, rect, S) {
  const a = imNode.a; let key, bytes = null;
  let href = a['xlink:href'];
  const bd = imNode.c.find(c => typeof c !== 'string' && c.n === 'office:binary-data');
  if (bd) { const t = bd.c.filter(c => typeof c === 'string').join(''); key = 'b:' + t.length + ':' + t.slice(0, 48) + t.slice(-48); }
  else if (href) { if (/^[a-z]+:/i.test(href) && !/^file:/i.test(href)) return null; key = 'p:' + href; } else return null;
  if (imgCache.has(key)) { const v = imgCache.get(key); imgCache.delete(key); imgCache.set(key, v); return v.bm; }
  if (bd) { try { bytes = b64bytes(bd.c.filter(c => typeof c === 'string').join('')); } catch { return null; } }
  else { try { bytes = await readPart(src, href.replace(/^\.\//, ''), 48 << 20); } catch { return null; } }
  if (!bytes || !bytes.length) return null;
  const bm = await decodeBytes(bytes, Math.min(4096, Math.ceil(Math.max(rect.w, rect.h) * S * 1.5)));
  if (!bm) return null;
  const pix = bm.width * bm.height;
  imgCache.set(key, { bm, pix }); imgPix += pix;
  while (imgPix > IMG_LIMIT && imgCache.size > 1) { const k = imgCache.keys().next().value; const v = imgCache.get(k); imgCache.delete(k); imgPix -= v.pix; try { v.bm.close?.(); } catch {} }
  return bm;
}
async function loadFillImages() {
  if (fillLoaded) return; fillLoaded = true;
  let n = 0;
  for (const [name, rec] of styles.fillImages) {
    if (++n > 24) break;
    try {
      let bytes = null;
      if (rec.data) bytes = b64bytes(rec.data); else if (rec.href && src.kind === 'zip') bytes = await readPart(src, rec.href.replace(/^\.\//, ''), 16 << 20);
      if (bytes) { const bm = await decodeBytes(bytes, 1024); if (bm) fillBitmaps.set(name, bm); }
    } catch (e) { console.warn('odg fill image', name, e?.message); }
  }
}
// ---- page rendering
async function renderPage(job) {
  const t0 = performance.now();
  const { id, n, offset, end, S, win, pageCount } = job;
  const attrs0 = await pageHead(offset);
  const geom = pageGeom(attrs0);
  await loadFillImages();
  const cw = Math.max(1, Math.min(16384, Math.ceil(win.w * S))), ch = Math.max(1, Math.min(16384, Math.ceil(win.h * S)));
  const canvas = new OffscreenCanvas(cw, ch);
  const ctx = canvas.getContext('2d');
  const painter = new Painter(ctx, styles, { S: cw / win.w, ox: win.x, oy: win.y, ww: win.w, wh: win.h, pageNo: n, pageCount, fillBitmaps, getImage: (im, r) => loadImage(im, r, S) });
  ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, cw, ch);
  const tp = geom.dp;
  painter.background(tp, geom.w, geom.h);
  let lastSnap = performance.now(), lastYield = lastSnap, consumed = 0;
  const snap = async (done, extra) => {
    const bm = await createImageBitmap(canvas);
    post({ type: 'frame', id, n, bitmap: bm, done, progress: done ? 1 : Math.min(0.99, consumed / Math.max(1, (end > offset ? end - offset : contentSize - offset))), ...extra }, [bm]);
    lastSnap = performance.now();
  };
  // master page shapes first (drawn under the page's own shapes)
  if (geom.master && geom.objs) {
    for (const c of geom.master.node.c) {
      if (typeof c === 'string' || c.n === 'style:header' || c.n === 'style:footer') continue;
      if (c.n.startsWith('draw:') || c.n.startsWith('dr3d:')) { const r = painter.tree(c); if (r) await r; }
    }
  }
  // page shapes: stream
  const evs = []; let elStack = [], builder = null, skipDepth = 0, stopped = false;
  const h = {
    start(name, attrs, self) {
      if (builder) { builder.start(name, attrs, self); if (!self) elStack.push('x'); return; }
      if (skipDepth) { if (!self) skipDepth++; return; }
      if (elStack.length === 0) { elStack.push('page'); if (self) { evs.push({ k: 'pe' }); elStack.pop(); } return; }
      if (name === 'draw:g' || name === 'draw:a') { evs.push({ k: 'gb', name, attrs }); if (self) evs.push({ k: 'ge', name }); else elStack.push(name); return; }
      if (SKIP.has(name)) { if (!self) skipDepth = 1; return; }
      builder = new TreeBuilder(40 << 20); builder.start(name, attrs, self);
      if (self) { evs.push({ k: 's', node: builder.root }); builder = null; } else elStack.push('leaf');
    },
    end(name) {
      if (skipDepth) { skipDepth--; return; }
      const top = elStack.pop();
      if (builder) { builder.end(); if (top === 'leaf') { evs.push({ k: 's', node: builder.root }); builder = null; } return; }
      if (top === 'page') { evs.push({ k: 'pe' }); stopped = true; return false; }
      if (top === 'draw:g' || top === 'draw:a') evs.push({ k: 'ge', name: top });
    },
    text(t) { if (builder) builder.text(t); }
  };
  const tok = new Tokenizer(h), dec = new TextDecoder('utf-8');
  let aborted = false, damaged = false, sawEnd = false;
  const stack = [];
  const process = async () => {
    for (let i = 0; i < evs.length; i++) {
      const e = evs[i];
      if (e.k === 's') { const r = painter.tree(e.node); if (r) await r; }
      else if (e.k === 'gb') { if (e.name === 'draw:g') painter.begin(e.attrs); else { stack.push(painter.curLink); painter.curLink = e.attrs['xlink:href'] || painter.curLink; } stack.push(e.name); }
      else if (e.k === 'ge') { const nm = stack.pop(); if (nm === 'draw:g') painter.end(); else painter.curLink = stack.pop(); }
      else if (e.k === 'pe') sawEnd = true;
    }
    evs.length = 0;
  };
  const iter = contentBytes(src, offset);
  try {
    for await (const chunk of iter) {
      if (cancelled.has(id)) { aborted = true; break; }
      consumed += chunk.length;
      const more = tok.push(dec.decode(chunk, { stream: true }));
      await process();
      if (!more) break;
      const now = performance.now();
      if (now - lastSnap > 300) await snap(false);
      if (now - lastYield > 40) { await yieldNow(); lastYield = performance.now(); }
    }
  } catch (e) { damaged = true; }
  if (tok.error) damaged = true;
  if (!aborted) { tok.push('', true); await process(); }
  cancelled.delete(id);
  if (aborted) { canvas.width = 1; return; }
  if (!sawEnd) damaged = true;
  const extra = { runs: painter.runs, links: painter.links.slice(0, 5000), warn: [...painter.warn], shapes: painter.shapes, ms: performance.now() - t0, damaged, w: geom.w, h: geom.h, win };
  await snap(true, extra);
  canvas.width = 1;
}
const queue = []; let busy = false;
async function pump() {
  if (busy) return; busy = true;
  try {
    while (queue.length) {
      const job = queue.shift();
      if (cancelled.has(job.id)) { cancelled.delete(job.id); continue; }
      try { await renderPage(job); } catch (e) { post({ type: 'frame', id: job.id, n: job.n, error: String(e?.message || e), done: true }); }
    }
  } finally { busy = false; }
}
self.onmessage = async ({ data }) => {
  try {
    switch (data.type) {
      case 'open': {
        const r = await openDoc(data.file);
        post({ type: 'opened', ...r });
        if (r.pages) { const attrs = await pageHead(firstOffset); const g = pageGeom(attrs); post({ type: 'geom', n: 1, w: g.w, h: g.h }); }
        break;
      }
      case 'info': { const g = pageGeom(await pageHead(data.offset)); post({ type: 'geom', n: data.n, w: g.w, h: g.h }); break; }
      case 'render': queue.push(data); pump(); break;
      case 'cancel': cancelled.add(data.id); break;
      case 'decoded': { const r = pending.get(data.rid); if (r) { pending.delete(data.rid); r(data.bitmap || null); } else data.bitmap?.close?.(); break; } // a reply after the 20 s wait gave up is closed, not leaked
    }
  } catch (e) {
    if (data.type === 'open') post({ type: 'opened', error: e instanceof OdgError ? e.code : 'unknown', message: String(e?.message || e) });
    else if (data.type === 'info') post({ type: 'geom', n: data.n, error: true });
  }
};
