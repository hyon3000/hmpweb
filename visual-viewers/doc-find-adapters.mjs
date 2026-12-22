// MIT License. Copyright (c) HMP Web contributors.
// Whole-document search adapters for Ctrl+F (loaded lazily by doc-find.mjs on the first Ctrl+F; nothing here runs at page load).
// Every adapter STREAMS the file with O(1) memory: text arrives in bounded units (a paragraph, a slide paragraph, a spreadsheet row,
// a 1 MB chunk of a text file), each unit is matched and dropped, and only a tiny record per hit is kept (capped by doc-find.mjs).
// Text that flows (plain text, RTF parts, old Word pages) is cut into chunks with a short overlap, so a match that crosses a chunk
// boundary is still found exactly once. The matcher (NFC, case-insensitive, whitespace-run-insensitive) is the one from doc-find.mjs.
import { makeMatcher, matchesIn, domAdapter, paint, unpaint, rangesInDom, scrollToRange, tick, nfc } from './doc-find.mjs?v=4946f02b';
import { sheetClient } from './sheet-client.mjs?v=c472712f';

const SEP = '\u0001', ROW_END = '\u0003';                       // cell separator inside one spreadsheet row string; it is not whitespace, so a match never spans two cells
const sleep = ms => new Promise(r => setTimeout(r, ms));
const extOf = f => String(f?.name || '').split('.').pop().toLowerCase();
const squash = s => nfc(s || '').replace(/\s+/g, '');
const sideOk = (dom, want, tail) => { const a = squash(dom), b = squash(want); return tail ? (a.endsWith(b) || b.endsWith(a)) : (a.startsWith(b) || b.startsWith(a)); };

// ---------------------------------------------------------------------------------------------------------------- generic adapter
export function findProp(root, prop, depth = 5) {
  let level = [root];
  for (let d = 0; d <= depth && level.length; d++) {
    const next = [];
    for (const el of level) { if (el && el[prop]) return el[prop]; if (next.length < 400) for (const c of el.children || []) next.push(c); }
    level = next;
  }
  return null;
}
const flashSet = new WeakSet();
function flash(el) { try { el.style.outline = '3px solid #ff9632'; el.style.outlineOffset = '-3px'; flashSet.add(el); } catch {} }
function unflash(el) { try { if (el && flashSet.has(el)) { el.style.outline = ''; el.style.outlineOffset = ''; flashSet.delete(el); } } catch {} }

// spec: { units(signal, progress, q) -> async iterable, goto(hit, h) -> {scope?, el?, lenient?}|null, note?, waitMs? }
export function unitAdapter(container, spec) {
  const dom = domAdapter(container);
  let token = 0, marks = [], flashed = null;
  const adapter = {
    note: spec.note || '',
    async iterate(query, opts, onHit, signal, onProgress) {
      const re = makeMatcher(query, opts.matchCase); if (!re) return { total: 0 };
      let n = 0, chars = 0, work = performance.now(), any = false;
      try {
        for await (const u of spec.units(signal, label => onProgress?.(null, null, label), { query, qlen: query.trim().length })) {
          any = true;
          const text = u.norm ? u.text : nfc(u.text); chars += text.length;
          let ord = 0;
          for (const m of matchesIn(text, re)) {
            if (u.limit != null && m.index >= u.limit) break;
            const hit = Object.assign({}, u.locAt ? u.locAt(m.index) : u.loc);
            hit.ord = ord++;
            // context stays inside the match's row (spreadsheet units hold many rows, each ending with \u0003)
            let pre = text.slice(Math.max(0, m.index - 20), m.index), post = text.slice(m.index + m[0].length, m.index + m[0].length + 20);
            const pk = pre.lastIndexOf(ROW_END), qk = post.indexOf(ROW_END); if (pk >= 0) pre = pre.slice(pk + 1); if (qk >= 0) post = post.slice(0, qk);
            hit.pre = pre.replace(/\u0001/g, ' '); hit.post = post.replace(/\u0001/g, ' ');
            if (u.sep) { let c = 0; for (let k = text.indexOf(SEP); k >= 0 && k < m.index; k = text.indexOf(SEP, k + 1)) c++; hit.col = (u.col0 || 1) + c; }
            onHit(hit);
            if (++n >= opts.cap) return { total: n, truncated: true, chars };
          }
          if (performance.now() - work > 12) { await tick(); work = performance.now(); if (signal.aborted) return { total: n }; }
        }
      } catch (e) {
        if (signal.aborted) return { total: n };
        console.warn('[HMP] whole-document search fell back:', e);
        if (!any && !n) { this.note = spec.fallbackNote || 'Searching the pages shown on screen'; return dom.iterate(query, opts, onHit, signal, onProgress); }
        this.note = 'Part of this file could not be read, so the search stopped early.';
        return { total: n, chars };
      }
      return { total: n, chars, noText: chars === 0 };
    },
    async reveal(hit, { query, matchCase }) {
      const my = ++token, re = makeMatcher(query, matchCase);
      unflash(flashed); flashed = null;
      let nav = null;
      try { nav = await spec.goto(hit, { container, isCurrent: () => my === token }); } catch {}
      if (my !== token) return false;
      const deadline = performance.now() + (spec.waitMs ?? 4000);
      while (my === token && re) {
        const scope = (typeof nav?.scope === 'function' ? nav.scope() : nav?.scope) || container;
        if (scope.isConnected) {
          const all = rangesInDom(scope, document, re, 800);
          if (all.length) {
            let pick = all.find(x => sideOk(x.pre, hit.pre, true) && sideOk(x.post, hit.post, false));
            if (!pick && nav?.lenient) pick = all[Math.min(hit.ord || 0, all.length - 1)];
            if (pick) { marks = all.map(x => x.range); paint(document, marks, pick.range); scrollToRange(pick.range); return true; }
          }
        }
        if (performance.now() > deadline) break;
        await sleep(120);
      }
      if (my === token && nav?.el) { flashed = nav.el; flash(nav.el); }
      return !!nav;
    },
    clear() { token++; marks = []; unflash(flashed); flashed = null; unpaint(document); }
  };
  return adapter;
}

// ---------------------------------------------------------------------------------------------------------------- flowing text
// chunks: async iterable of {text, loc?, label?}. Yields units whose text = carried tail + new chunk; only matches starting before
// `limit` are reported (the tail is searched again, with more text behind it, in the next unit).
// Line / block / byte positions are kept as counters that move forward only (cost O(text), never O(hits * text)).
export async function* flowUnits(chunks, qlen, progress, opt = {}) {
  const K = Math.min(4096, qlen + 256), BLOCK = 8192, RE = /\r\n?|\n/g;
  let tail = '', tailLoc = null, line = 1, blocks = 0, curLen = 0, bytesBase = opt.byteBase || 0;
  const u8 = c => c < 128 ? 1 : c < 2048 ? 2 : (c >= 0xD800 && c <= 0xDBFF) ? 4 : (c >= 0xDC00 && c <= 0xDFFF) ? 0 : 3;
  const mk = (text, limit, chunkLoc) => {
    const tl = tail.length; let pos = 0, lineStart = -curLen, bi = 0, bb = bytesBase;
    const advance = i => {
      if (i <= pos) return; RE.lastIndex = pos; let m;
      while ((m = RE.exec(text)) && m.index + m[0].length <= i) { const len = m.index - lineStart; blocks += len > BLOCK ? Math.ceil(len / BLOCK) : 1; line++; lineStart = m.index + m[0].length; }
      pos = i;
    };
    const unit = {
      text, limit, norm: true,
      locAt: i => {
        advance(i);
        const o = Object.assign({}, i < tl ? tailLoc : chunkLoc);
        o.line = line; o.block = blocks + 1 + Math.floor((i - lineStart) / BLOCK);
        if (opt.bytes) { for (; bi < i; bi++) bb += u8(text.charCodeAt(bi)); o.off = bb; }
        return o;
      },
      finish: cut => { advance(cut); curLen = cut - lineStart; if (opt.bytes) { for (; bi < cut; bi++) bb += u8(text.charCodeAt(bi)); bytesBase = bb; } }
    };
    return unit;
  };
  for await (const ch of chunks) {
    if (ch.label) progress?.(ch.label);
    const text = tail + nfc(ch.text), tl = tail.length;
    let cut = text.length - K;
    if (cut <= 0) { if (!tail) tailLoc = ch.loc; tail = text; continue; }
    const cc = text.charCodeAt(cut);
    if (cc >= 0xDC00 && cc <= 0xDFFF) cut--; else if (cc === 10 && text.charCodeAt(cut - 1) === 13) cut--;
    const u = mk(text, cut, ch.loc);
    yield u;
    u.finish(cut);
    tailLoc = cut < tl ? tailLoc : ch.loc; tail = text.slice(cut);
  }
  if (tail) { const u = mk(tail, undefined, tailLoc); yield u; }
}

async function* fileChunks(file, signal, encoding, size = 1 << 20) {
  const dec = new TextDecoder(encoding), total = file.size;
  for (let pos = 0; pos < total;) {
    signal.throwIfAborted();
    const buf = await file.slice(pos, pos + size).arrayBuffer(); pos += buf.byteLength;
    const text = dec.decode(buf, { stream: pos < total }); try { buf.transfer?.(0); } catch {}  // free the chunk now, not at some later GC
    yield { text, label: `${Math.min(100, Math.floor(pos * 100 / total))}% of the file` };
  }
}

// ---------------------------------------------------------------------------------------------------------------- navigation helpers
async function gotoSlot(container, n, isCurrent, maxMs = 90000) {
  const t0 = performance.now();
  for (;;) {
    if (!isCurrent()) return null;
    const el = container.querySelector(`[data-hmp-page="${n}"]`);
    if (el) { el.scrollIntoView({ block: 'start' }); return { scope: el, el, lenient: true }; }
    const all = container.querySelectorAll('[data-hmp-page]'), last = all[all.length - 1];
    if (!last || performance.now() - t0 > maxMs) return null;
    last.scrollIntoView({ block: 'start' }); await sleep(200);
  }
}
const numberInput = (container, label) => container.querySelector(`input[type=number][aria-label="${label}"]`);
const clickGo = container => [...container.querySelectorAll('button')].find(b => b.textContent.trim() === 'Go');

// ---------------------------------------------------------------------------------------------------------------- Office Open XML / OpenDocument (single pass over the XML parts)
async function* pptxUnits(file, signal, progress) {
  const { openPackage, is, attr } = await import('./office-region/ooxml-parts.mjs?v=328752b0');
  const pkg = await openPackage(file, signal), rids = [];
  await pkg.scanPart(pkg.main, t => { if (t.type === 'start' && is(t, 'p', 'sldId')) rids.push(attr(t, 'r', 'id')); });
  for (let i = 0; i < rids.length; i++) {
    signal.throwIfAborted(); progress?.(`slide ${i + 1} of ${rids.length}`);
    const part = await pkg.relationship(pkg.main, (id, type) => id === rids[i] && type?.endsWith('/slide'));
    const paras = []; let cur = '', inT = false, chars = 0;
    await pkg.scanPart(part, t => {
      if (t.type === 'text') { if (inT && chars < 1048576) { cur += t.text; chars += t.text.length; } return; }
      if (is(t, 'a', 't')) inT = t.type === 'start';
      else if (t.type === 'start' && is(t, 'a', 'br')) cur += '\n';
      else if (t.type === 'end' && is(t, 'a', 'p')) { if (cur.trim()) paras.push(cur); cur = ''; }
    });
    let k = 0; for (const p of paras) yield { text: p, loc: { page: i + 1, k: k++ } };
    await tick();
  }
}
const ODF = k => `urn:oasis:names:tc:opendocument:xmlns:${k}:1.0`;
async function odfContent(file, signal) {
  if (/^fod[tsp]$/.test(extOf(file))) {
    let pos = 0;
    return new ReadableStream({ async pull(c) { try { signal.throwIfAborted(); if (pos >= file.size) { c.close(); return; } const end = Math.min(file.size, pos + 65536); c.enqueue(new Uint8Array(await file.slice(pos, end).arrayBuffer())); pos = end; } catch (e) { c.error(e); } } }, { highWaterMark: 1 });
  }
  const { openZip } = await import('./office-region/xlsx-region.mjs?v=328752b0');
  const z = await openZip(file, signal); return z.stream((await z.find(['content.xml'])).get('content.xml'));
}
// Paragraphs of an ODF text document (numbered like odf-region.mjs readOdfText) or slides of a presentation (draw:page).
async function* odfUnits(file, signal, progress, slides) {
  const { scanXml } = await import('./office-region/ooxml-parts.mjs?v=328752b0');
  const T = ODF('text'), D = ODF('draw'), O = ODF('office');
  const queue = []; let body = -1, p = null, idx = 0, page = 0, done = false, wake = null, err = null;
  // Back-pressure at chunk level (scanXml is a push parser and cannot pause inside a chunk): the next chunk is read only while fewer than
  // 256 paragraphs wait, so a huge content.xml never piles up in `queue`. `ac` stops the scan when the caller stops reading (cap reached).
  const raw = (await odfContent(file, signal)).getReader(), ac = new AbortController(), onAbort = () => ac.abort(); let low = null;
  signal.addEventListener('abort', onAbort);
  const stream = new ReadableStream({
    async pull(c) { while (queue.length >= 256 && !ac.signal.aborted) await new Promise(r => { low = r; }); ac.signal.throwIfAborted(); const r = await raw.read(); if (r.done) c.close(); else c.enqueue(r.value); },
    cancel() { return raw.cancel().catch(() => {}); }
  }, { highWaterMark: 0 });
  const run = scanXml(stream, t => {
    if (t.type === 'start' && t.uri === O && (t.local === (slides ? 'presentation' : 'text'))) body = t.depth;
    if (body < 0) return;
    if (t.type === 'end' && t.uri === O && t.depth === body) return false;
    if (slides && t.type === 'start' && t.uri === D && t.local === 'page') page++;
    if (t.type === 'start' && t.uri === T && (t.local === 'p' || t.local === 'h') && !p) { idx++; p = { depth: t.depth, text: '' }; return; }
    if (!p) return;
    if (t.type === 'end' && t.depth === p.depth && t.uri === T && (t.local === 'p' || t.local === 'h')) {
      if (p.text.trim()) queue.push({ text: p.text, loc: slides ? { page } : { para: idx, page: Math.floor((idx - 1) / 8) + 1 } });
      p = null; if (queue.length >= 256) return 'full'; return;
    }
    if (t.type === 'text') { if (p.text.length < 1048576) p.text += t.text; }
    else if (t.type === 'start' && t.uri === T) {
      if (t.local === 's') { const n = Math.min(1000, Number(t.attributes?.find(a => a.local === 'c')?.value || 1) || 1); p.text += ' '.repeat(n); }
      else if (t.local === 'tab') p.text += '\t'; else if (t.local === 'line-break') p.text += '\n';
    }
  }, ac.signal);
  run.then(() => { done = true; wake?.(); }, e => { err = e; done = true; wake?.(); });
  try {
    for (;;) {
      if (queue.length) { const b = queue.splice(0, queue.length); const l = low; low = null; l?.(); for (const u of b) yield u; progress?.(slides ? `slide ${page}` : `paragraph ${idx}`); await tick(); continue; }
      if (done) break;
      await new Promise(r => { wake = r; setTimeout(r, 50); });
    }
    if (err) throw err;
  } finally { signal.removeEventListener('abort', onAbort); ac.abort(); const l = low; low = null; l?.(); }
}

// ---------------------------------------------------------------------------------------------------------------- docx (paragraph ranges, resumable)
async function* docxUnits(file, signal, progress) {
  // ONE streaming pass over word/document.xml (no per-range restart, no seek index); a small queue with back-pressure keeps it O(1).
  const mod = await import('./office-region/word-region.mjs?v=952ecd44');
  const q = [], ac = new AbortController(), onAbort = () => ac.abort(); signal.addEventListener('abort', onAbort);
  let wake = null, low = null, finished = false, failure = null, chars = 0, n = 0;
  const gate = () => (q.length >= 256 || chars > 1048576) ? new Promise(r => { low = r; }) : undefined;
  mod.readWordParagraphRange(file, 1, Number.MAX_SAFE_INTEGER, { signal: ac.signal, gate, onParagraph: p => { q.push(p); chars += p.text.length; wake?.(); } })
    .then(() => { finished = true; wake?.(); }, e => { failure = e; finished = true; wake?.(); });
  try {
    for (;;) {
      signal.throwIfAborted();
      if (q.length) {
        const p = q.shift(); chars -= p.text.length; if (q.length < 128 && chars < 524288) { const l = low; low = null; l?.(); }
        yield { text: p.text, loc: { para: p.number } };
        if (++n % 256 === 0) { progress?.(`paragraph ${p.number}`); await tick(); }
        continue;
      }
      if (finished) { if (failure) throw failure; return; }
      await new Promise(r => { wake = r; }); wake = null;
    }
  } finally { signal.removeEventListener('abort', onAbort); ac.abort(); const l = low; low = null; l?.(); }
}

// ---------------------------------------------------------------------------------------------------------------- HWPX / HWP / legacy binary Word & PowerPoint
async function* hwpxUnits(file, signal, progress) {
  const { readHwpxRange } = await import('./office-region/hwpx-region.mjs?v=d34e752f');
  const STEP = 512;
  for (let section = 1; ; section++) {
    for (let first = 1; ; first += STEP) {
      signal.throwIfAborted();
      let r;
      try { r = await readHwpxRange(file, section, first, first + STEP - 1, { signal, includeNested: true }); }
      catch (e) { if (section > 1) return; throw e; }
      if (!r.paragraphs.length) { if (first === 1 && section === 1 && !r.part) return; break; }
      for (const p of r.paragraphs) yield { text: p.text, loc: { section, para: p.number } };
      progress?.(`section ${section}, paragraph ${first + STEP}`); await tick();
    }
  }
}
async function* hwpUnits(file, signal, progress) {
  // Same reader and the same paragraph numbering (body + table-cell paragraphs) as the viewer and the editor, one kept session: sequential ranges are O(1) each.
  const { openHwpRegion, readHwpRegion } = await import('./office-region/hwp-region.mjs?v=0205451d');
  const session = await openHwpRegion(file, signal), B = 128;
  try {
    for (let section = 1; ; section++) {
      for (let first = 1; ; first += B) {
        signal.throwIfAborted();
        let r;
        try { r = await readHwpRegion(file, section, first, first + B - 1, { signal, session }); }
        catch (e) { if (section > 1 && first === 1 && !signal.aborted) return; throw e; }
        for (const para of r.paragraphs) if (para.text.trim()) yield { text: para.text, loc: { section, para: para.number } };
        progress?.(`section ${section}, paragraph ${first + B - 1}`); await tick();
        if (r.paragraphs.length < B) break;
      }
    }
  } finally { await session.close(); }
}
async function* legacyUnits(file, signal, progress) {
  const { openLegacyRegion } = await import('./office-region/legacy-region.mjs?v=c4160ff2');
  const rd = await openLegacyRegion(file, signal), total = rd.total || 1;
  if (rd.kind === 'ppt') {
    for (let n = 1; n <= total; n++) {
      signal.throwIfAborted(); progress?.(`slide ${n} of ${total}`);
      const r = await rd.range(1, n); const t = typeof r.text === 'string' ? r.text : (r.paragraphs || []).map(x => x.text ?? x).join('\n');
      if (t.trim()) yield { text: t, loc: { page: n } };
    }
    return;
  }
  // Word 97-2003: the text is cut into 2048-character pages; the flow overlap catches words that cross a page edge.
  async function* pages() {
    for (let n = 1; n <= total; n++) {
      signal.throwIfAborted(); const r = await rd.range(1, n);
      const t = typeof r.text === 'string' ? r.text : (r.paragraphs || []).map(x => x.text ?? x).join('\n');
      yield { text: t, loc: { page: n }, label: `page ${n} of ${total}` };
    }
  }
  yield* flowUnits(pages(), 0, progress);
}

// ---------------------------------------------------------------------------------------------------------------- RTF (its own window worker, one part at a time)
async function* rtfUnits(file, signal, progress) {
  const { blockText } = await import('./rtf/rtf-parser.mjs?v=e30dcb81');
  const worker = new Worker(new URL('./rtf/rtf-window-worker.mjs?v=03bca078', import.meta.url), { type: 'module' });
  let waiter = null; const q = [];
  worker.onmessage = ({ data }) => { q.push(data); waiter?.(); };
  worker.onerror = () => { q.push({ type: 'fatal' }); waiter?.(); };
  const next = async pred => { for (;;) { signal.throwIfAborted(); const i = q.findIndex(pred); if (i >= 0) return q.splice(i, 1)[0]; await new Promise(r => { waiter = r; setTimeout(r, 200); }); } };
  try {
    worker.postMessage({ type: 'open', file });
    const ready = await next(m => m.type === 'ready' || m.type === 'fatal'); if (ready.type === 'fatal') throw new Error('RTF');
    async function* parts() {
      for (let i = 0; ; i++) {
        let res;
        for (;;) {
          worker.postMessage({ type: 'window', id: i + 1, index: i, plain: true });
          const m = await next(x => x.type === 'window' && x.id === i + 1 || x.type === 'fatal'); if (m.type === 'fatal') throw new Error('RTF');
          res = m.result; if (res.end && !res.done) { await sleep(150); continue; } break;
        }
        if (res.end) return;
        const text = res.raw ? res.text : (res.blocks || []).map(blockText).join('\n');
        yield { text, loc: { part: i + 1 }, label: `part ${i + 1} of ${res.parts}${res.done ? '' : '+'}` };
        if (res.last || res.raw && res.last) return;
      }
    }
    yield* flowUnits(parts(), 0, progress);
  } finally { worker.terminate(); }
}

// ---------------------------------------------------------------------------------------------------------------- spreadsheets
const SHEET_KIND = { csv: 'csv', tsv: 'tsv', xlsx: 'xlsx', xlsm: 'xlsx', xltx: 'xlsx', xltm: 'xlsx', xls: 'xls', xlt: 'xls', ods: 'ods', ots: 'ods', fods: 'ods' };
// .xlsx: one streaming pass in a small dedicated worker (sheet-scan-worker.mjs): no seek index, no second copy of the viewer's sheet index.
// It is terminated as soon as the search ends. If it cannot run (huge shared-string table, worker failure) nothing was yielded yet or the
// rows seen so far are skipped, and the indexed reader below takes over from the same row.
async function* xlsxScanUnits(file, signal, progress, state) {
  const worker = new Worker(new URL('./sheet-scan-worker.mjs?v=a1f317dd', import.meta.url), { type: 'module' });
  const q = []; let wake = null;
  worker.onmessage = ({ data }) => { q.push(data); wake?.(); };
  worker.onerror = e => { q.push({ t: 'error', error: e.message || 'scan failed' }); wake?.(); };
  const onAbort = () => wake?.(); signal.addEventListener('abort', onAbort);
  try {
    worker.postMessage({ t: 'scan', file });
    let sheets = 0;
    for (;;) {
      signal.throwIfAborted();
      if (!q.length) { await new Promise(r => { wake = r; }); wake = null; continue; }
      const m = q.shift();
      if (m.t === 'error') throw new Error(m.error);
      if (m.t === 'done') return;
      if (m.t === 'sheets') { sheets = m.n; continue; }
      if (m.t !== 'rows') continue;
      if (m.starts.length) {
        state.sheet = m.sheet; state.row = m.nums[m.nums.length - 1];
        const text = m.text, st = m.starts, nums = m.nums, c0 = m.c0;
        const locAt = i => {   // which row holds offset i, and which column (the cells before it are separated by SEP)
          let lo = 0, hi = st.length - 1; while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (st[mid] <= i) lo = mid; else hi = mid - 1; }
          let c = 0; for (let k = text.indexOf(SEP, st[lo]); k >= 0 && k < i; k = text.indexOf(SEP, k + 1)) c++;
          return { sheet: m.sheet, row: nums[lo], col: c0[lo] + c };
        };
        yield { text, norm: true, locAt };
      }
      worker.postMessage({ t: 'ack' }); progress?.(`sheet ${m.sheet + 1} of ${sheets}, row ${state.row}`); await tick();
    }
  } finally { signal.removeEventListener('abort', onAbort); try { worker.postMessage({ t: 'stop' }); } catch {} worker.terminate(); }
}
async function* sheetUnits(file, signal, progress) {
  if (SHEET_KIND[extOf(file)] === 'xlsx') {
    const state = { sheet: 0, row: 0 };
    try { yield* xlsxScanUnits(file, signal, progress, state); return; }
    catch (e) { if (signal.aborted || state.row > 0) throw e; /* nothing delivered yet: use the indexed reader */ }
  }
  yield* indexedSheetUnits(file, signal, progress);
}
async function* indexedSheetUnits(file, signal, progress) {
  const c = sheetClient(file, SHEET_KIND[extOf(file)]);
  try {
    const opened = await c.open(), count = opened.sheets.length, B = 200;
    for (let si = 0; si < count; si++) {
      signal.throwIfAborted();
      const meta = await c.sheet(si);
      const rowsNow = () => Math.max(meta.rows || 0, c.ext.get(si)?.rows || 0), colsNow = () => Math.max(1, Math.min(16384, Math.max(meta.cols || 0, c.ext.get(si)?.cols || 0)));
      // the worker indexes the sheet in the background (the same ZIP stream the reads use): let that finish first, then the reads are quick
      for (let w = 0; w < 6000 && !c.ext.get(si)?.final; w++) { signal.throwIfAborted(); if (w % 10 === 0) progress?.(`sheet ${si + 1} of ${count}, preparing…`); await sleep(100); }
      let r = 1, waited = 0;
      for (;;) {
        signal.throwIfAborted();
        if (r > rowsNow()) { if (c.ext.get(si)?.final || waited > 600) break; waited++; await sleep(100); continue; }
        let res;
        for (let tries = 0; ; tries++) { try { res = await c.read(si, r, r + B - 1, 1, colsNow()); break; } catch (e) { if (tries > 30 || !/Concurrent/.test(String(e.message) + ' ' + String(e.detail ?? ''))) throw e; await sleep(200); } }
        const cells = res.cells.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
        let row = -1, text = '', prev = 0, col0 = 1;
        const out = []; const flushRow = () => { if (row >= 0 && text.trim()) out.push({ text, loc: { sheet: si, row }, sep: true, col0 }); };
        for (const t of cells) {
          if (t[0] !== row) { flushRow(); row = t[0]; text = ''; prev = t[1]; col0 = t[1]; }
          else text += SEP.repeat(t[1] - prev);
          prev = t[1]; text += String(t[2] ?? '');
        }
        flushRow();
        for (const u of out) yield u;
        progress?.(`sheet ${si + 1} of ${count}, row ${Math.min(r + B - 1, Math.max(rowsNow(), 1))} of ${rowsNow()}`);
        r += B; await tick();
      }
    }
  } finally { c.close(); }
}
// CSV / TSV: one streaming pass (office-region/csv-rows.mjs, the grid's own quote rules). Each unit is up to ~1 MiB of rows joined as
// cell \u0001 cell ... \u0003, so the matcher runs once per unit instead of once per row and no per-row objects are made.
async function* csvUnits(file, signal, progress) {
  const { csvSearchText } = await import('./office-region/csv-rows.mjs?v=3b9a1761');
  const sep = extOf(file) === 'tsv' ? '\t' : ',';
  for await (const u of csvSearchText(file, { sep, signal })) {
    const text = nfc(u.text), row0 = u.row, col0 = u.col;
    // matches arrive in increasing order: walk forward through the row ends (\u0003), restart only if asked for an earlier offset
    let at = 0, row = row0, rowStart = -1;
    const locAt = i => {
      if (i < at) { at = 0; row = row0; rowStart = -1; }
      for (let k = text.indexOf(ROW_END, at); k >= 0 && k < i; k = text.indexOf(ROW_END, k + 1)) { row++; rowStart = k; }
      at = i;
      let c = 0; for (let k = text.indexOf(SEP, rowStart + 1); k >= 0 && k < i; k = text.indexOf(SEP, k + 1)) c++;
      return { row, col: (rowStart < 0 ? col0 : 1) + c };
    };
    yield { text, norm: true, locAt };
    progress?.(`${Math.min(100, Math.floor(u.pos * 100 / (u.size || 1)))}% of the file, row ${row0}`);
  }
}

// ---------------------------------------------------------------------------------------------------------------- choosing the adapter
const PPTX = new Set('pptx pptm ppsx ppsm potx potm'.split(' ')), ODP = new Set('odp otp fodp'.split(' ')), ODT = new Set('odt ott fodt'.split(' '));
const LEGACY = new Set('doc dot ppt pps pot'.split(' '));
const NOT_TEXT = new Set('pdf docx docm dotx dotm html htm tex dvi ai eps odg otg fodg'.split(' '));

function pageGoto(pageOf) { return (hit, h) => gotoSlot(h.container, pageOf(hit), h.isCurrent); }

export function adapterFor(session) {
  const c = session.container, file = session.file, ext = extOf(file);
  if (!file) return null;
  if (c.querySelector('[data-hmp-html-doc="docx"]')) {
    return unitAdapter(c, { units: (s, p) => docxUnits(file, s, p), goto: async (hit, h) => {
      const root = c.querySelector('[data-hmp-html-doc="docx"]'), api = root?.hmpDocxPages;
      if (api?.reach) { const pg = await api.reach(hit.para, () => !h.isCurrent()); if (pg?.el?.isConnected) { pg.el.scrollIntoView({ block: 'start' }); return { scope: root, el: pg.el }; } }
      return { scope: root };
    }, waitMs: 6000 });
  }
  if (PPTX.has(ext)) return unitAdapter(c, { units: (s, p) => pptxUnits(file, s, p), goto: pageGoto(h => h.page) });
  if (ODP.has(ext)) return unitAdapter(c, { units: (s, p) => odfUnits(file, s, p, true), goto: pageGoto(h => h.page) });
  if (ODT.has(ext)) return unitAdapter(c, { units: (s, p) => odfUnits(file, s, p, false), goto: pageGoto(h => h.page) });
  if (SHEET_KIND[ext]) {
    const goto = async (hit, h) => {
      const grid = findProp(c, 'hmpGrid');
      if (!grid) return gotoSlot(c, Math.floor((hit.row - 1) / 30) + 1, h.isCurrent);
      const si = hit.sheet || 0, tabs = () => [...c.querySelectorAll('.hsg-tab')];
      if (tabs().length > 1 && tabs()[si]?.getAttribute('aria-selected') !== 'true') { tabs()[si].click(); await sleep(300); }
      // the grid opens a sheet asynchronously and resets the selection when it is ready: set the cell until it sticks
      for (let i = 0; i < 100 && h.isCurrent(); i++) {
        if (tabs()[si]?.getAttribute('aria-selected') === 'true' && (grid.state.dRows ?? 0) >= hit.row) {
          grid.setSel(hit.row - 1, hit.col - 1, hit.row - 1, hit.col - 1, 'cell', true); await sleep(200);
          const s = grid.state.sel; if (s.ar === hit.row - 1 && s.ac === hit.col - 1 && tabs()[si]?.getAttribute('aria-selected') === 'true') break;
        }
        await sleep(100);
      }
      return h.isCurrent() ? { scope: c } : null;
    };
    const a = unitAdapter(c, { units: (s, p) => (SHEET_KIND[ext] === 'csv' || SHEET_KIND[ext] === 'tsv') ? csvUnits(file, s, p) : sheetUnits(file, s, p), goto, waitMs: 600 });
    // The grid paints its own cell selection; the text highlight is only a bonus when the cell text is in the DOM.
    return a;
  }
  if (ext === 'hwpx') return unitAdapter(c, { units: (s, p) => hwpxUnits(file, s, p), goto: async (hit, h) => {
    const sec = numberInput(c, 'Section'), para = numberInput(c, 'First paragraph'), go = clickGo(c);
    if (sec && para && go) { sec.value = hit.section; para.value = hit.para; go.click(); return { scope: c }; }
    return null;
  }, waitMs: 3000 });
  if (ext === 'hwp') return unitAdapter(c, { units: (s, p) => hwpUnits(file, s, p), goto: async () => ({ scope: c }), waitMs: 500 });
  if (LEGACY.has(ext)) return unitAdapter(c, { units: (s, p) => legacyUnits(file, s, p), goto: pageGoto(h => h.page) });
  if (ext === 'rtf') return unitAdapter(c, { units: (s, p) => rtfUnits(file, s, p), goto: async (hit, h) => {
    const inp = numberInput(c, 'Part number'); if (!inp) return null;
    inp.value = hit.part; inp.dispatchEvent(new Event('change', { bubbles: true })); await sleep(300); return { scope: c };
  }, waitMs: 5000 });
  // Plain text, logs, Markdown and source code: any size, streamed in chunks (huge files too).
  const codeRow = numberInput(c, 'Source row or long-line segment'), textBlock = numberInput(c, 'Text block'), md = findProp(c, 'hmpMdEdit');
  if (!NOT_TEXT.has(ext) && (codeRow || textBlock || md)) {
    return unitAdapter(c, {
      units: async function* (s, p, q) {
        const { detectEncoding } = await import('./office-region/text-regions.mjs?v=ef3a1d94');
        const enc = file.size ? await detectEncoding(file) : 'utf-8';
        yield* flowUnits(fileChunks(file, s, enc), q.qlen, p, { bytes: !!md && enc === 'utf-8' });
      },
      goto: async (hit, h) => {
        const go = clickGo(c);
        if (md?.jumpBlock && md.windowed) {
          const st = md.starts; let lo = 0, hi = st.n - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (st.a[m] <= hit.off) lo = m; else hi = m - 1; }
          md.jumpBlock(lo); await sleep(300); return { scope: c };
        }
        const inp = codeRow || textBlock;
        if (inp && go) { inp.value = codeRow ? hit.line : hit.block; go.click(); await sleep(300); return { scope: c }; }
        return { scope: c };
      }, waitMs: 90000 // a block far down a huge file is read from the start by the viewer, which can take a while; Next/Prev cancel it
    });
  }
  return null;
}
