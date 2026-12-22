// HMP Python bytecode viewer worker (MIT). Reads the .pyc through Blob.slice with FileReaderSync; never runs it.
import { LIM, parseHeader, parseMarshal, lineRanges, excEntries, opTable, CodeBytes, indexCode, rowsFrom, argRepr, lineAt, flagNames, floatRepr, PycError } from './exe-pyc-core.mjs?v=c54c278c';

let W = null; let cancelled = { c: false }; const idxCache = new Map();
const post = (m) => postMessage(m);
const friendly = e => (e && e.friendly ? e.message : 'This file could not be read as a Python .pyc file (' + ((e && e.message) || e) + ').');

function srcFor(file) {
  const fr = new FileReaderSync();
  return { size: file.size, read: (off, len) => { if (len <= 0) return new Uint8Array(0); return new Uint8Array(fr.readAsArrayBuffer(file.slice(off, off + len))); } };
}
function localsOf(rec, lay, src) {
  if (lay.num < 311) return { varnames: rec.varnames || [], cellvars: rec.cellvars || [], freevars: rec.freevars || [] };
  const kinds = rec.kindLen ? src.read(rec.kindOff, rec.kindLen) : new Uint8Array(0);
  const out = { varnames: [], cellvars: [], freevars: [] };
  (rec.localNames || []).forEach((n, k) => { const kd = kinds[k] || 0; if (kd & 0x20) out.varnames.push(n); if (kd & 0x40) out.cellvars.push(n); if (kd & 0x80) out.freevars.push(n); });
  return out;
}
function entryView(e, i) {
  return { i, tc: e.tc, k: e.k, o: e.o, r: e.r, code: e.code !== undefined ? e.code : null, n: e.n !== undefined ? e.n : null, len: e.len !== undefined ? e.len : null };
}
function treeOrder() {
  if (W.order) return W.order;
  const ids = []; const depth = []; const seen = new Uint8Array(W.P.codes.length); const orphan = new Uint8Array(W.P.codes.length);
  const dfs = (startId, d0) => {
    const stack = [[startId, d0]];
    while (stack.length) {
      const [id, d] = stack.pop();
      if (seen[id]) { ids.push(id); depth.push(d); continue; }
      seen[id] = 1; ids.push(id); depth.push(d);
      const rec = W.P.codes[id]; const kids = [];
      for (const e of rec.consts) if (e.k === 'code' && e.code !== undefined && !seen[e.code]) kids.push(e.code);
      for (let j = kids.length - 1; j >= 0; j--) stack.push([kids[j], d + 1]);
    }
  };
  if (W.P.codes.length) dfs(0, 0);
  for (let i = 0; i < W.P.codes.length; i++) if (!seen[i]) { orphan[i] = 1; dfs(i, 0); }
  W.order = { ids: Int32Array.from(ids), depth: Uint16Array.from(depth), orphan };
  return W.order;
}
function codeTable(id) {
  if (idxCache.has(id)) return idxCache.get(id);
  const rec = W.P.codes[id]; const T = W.T;
  if (!T) return null;
  const ranges = lineRanges(rec, W.H.lay, W.src.read(rec.ltOff, rec.ltLen));
  const CB = new CodeBytes(W.src, rec.codeOff, rec.codeLen);
  let extra = [];
  if (W.H.lay.num >= 311 && rec.exLen) extra = excEntries(W.src.read(rec.exOff, rec.exLen)).map(x => x.target);
  let idx;
  if (rec.codeLen > LIM.indexBytes) idx = { cps: [[0, 0, 0]], targets: new Set(), total: Math.ceil(rec.codeLen / 2), big: true, endByte: rec.codeLen };
  else idx = indexCode(CB, rec, W.H.lay, T, extra);
  const v = { ranges, CB, idx, rec, T };
  idxCache.set(id, v); if (idxCache.size > 8) idxCache.delete(idxCache.keys().next().value);
  return v;
}
function summary() {
  const H = W.H, P = W.P, lay = H.lay;
  let codeBytes = 0; for (const c of P.codes) codeBytes += c.codeLen;
  const rootEntry = P.root;
  return {
    header: { magic: H.magic, crlf: H.crlf, ver: lay.label, approx: lay.approx || null, verified: !!lay.verified, known: !!lay.known, num: lay.num, size: H.size, hdrLen: H.hdrLen, flags: H.flags, hashBased: H.hashBased, checkSource: H.checkSource, mtime: H.mtime, srcSize: H.srcSize, srcHash: H.srcHash, truncated: !!H.truncated },
    root: rootEntry ? entryView(rootEntry, 0) : null,
    codes: P.codes.length, objs: P.objs, depthMax: P.depthMax, stop: P.stop, err: P.err, end: P.end, size: H.size,
    supported: !!W.T, codeBytes, rootIsCode: !!(rootEntry && rootEntry.k === 'code'), notPyc: !!W.notPyc, big: !!W.big,
  };
}
async function handle(m) {
  const id = m.id; const reply = (d) => post({ id, ok: true, ...d });
  try {
    switch (m.t) {
      case 'open': {
        const file = m.file;
        if (file.size > LIM.file) { W = null; const src = srcFor(file); const H = parseHeader(src.read(0, 16), file.size); W = { src, H, P: { root: null, codes: [], objs: 0, depthMax: 0, stop: 'This file is larger than 512 MB, so its objects are not read. The header is shown.', err: null, end: 0 }, T: null, file, big: true }; reply({ summary: summary() }); break; }
        const src = srcFor(file); const head = src.read(0, 16);
        const H = parseHeader(head, file.size);
        if (!H.crlf || file.size < 8) { W = { src, H, P: { root: null, codes: [], objs: 0, depthMax: 0, stop: null, err: null, end: 0 }, T: null, file, big: false, notPyc: true }; idxCache.clear(); reply({ summary: summary() }); break; }
        const T = opTable(H.lay);
        const P = parseMarshal(src, H.hdrLen, H.lay);
        W = { src, H, P, T, file, big: false }; idxCache.clear();
        reply({ summary: summary() });
        break;
      }
      case 'codes': { // [from, count] of the tree in depth-first order
        const o = treeOrder(); const out = [];
        const n = o.ids.length; const end = Math.min(n, m.from + m.count);
        for (let i = m.from; i < end; i++) { const rec = W.P.codes[o.ids[i]]; out.push({ id: rec.id, depth: o.depth[i], name: rec.name, qual: rec.qual, first: rec.first, off: rec.off, codeLen: rec.codeLen, nConsts: rec.consts.length, nNames: rec.names.length, flags: rec.flags, orphan: !!o.orphan[rec.id], tab: !!W.T }); }
        reply({ total: n, rows: out }); break;
      }
      case 'codeInfo': {
        const rec = W.P.codes[m.code]; if (!rec) throw new PycError('No such code object.'); const lay = W.H.lay;
        const L = localsOf(rec, lay, W.src);
        const info = { id: rec.id, off: rec.off, name: rec.name, qual: rec.qual, file: rec.file, first: rec.first, argc: rec.argc, posonly: rec.posonly, kwonly: rec.kwonly, nlocals: lay.num >= 311 ? L.varnames.length : rec.nlocals, stack: rec.stack, flags: rec.flags, flagNames: flagNames(rec.flags), codeOff: rec.codeOff, codeLen: rec.codeLen, nConsts: rec.consts.length, nNames: rec.names.length, names: rec.names.slice(0, 2000), varnames: L.varnames.slice(0, 2000), cellvars: L.cellvars.slice(0, 500), freevars: L.freevars.slice(0, 500), partial: !!rec.partial, supported: !!W.T, hasCache: !!(W.T && W.H.lay.num >= 311), ver: lay.label, approx: lay.approx || null, ltLen: rec.ltLen };
        if (lay.num >= 311 && rec.exLen) info.exc = excEntries(W.src.read(rec.exOff, rec.exLen)).slice(0, 200);
        reply({ info }); break;
      }
      case 'consts': { // consts of a code object, windowed
        const rec = W.P.codes[m.code]; if (!rec) throw new PycError('No such code object.');
        const end = Math.min(rec.consts.length, m.from + m.count);
        const rows = []; for (let i = m.from; i < end; i++) rows.push(entryView(rec.consts[i], i));
        reply({ total: rec.consts.length, rows }); break;
      }
      case 'dis': {
        const v = codeTable(m.code); if (!v) { reply({ raw: true }); break; }
        const rows = rowsFrom(v.CB, v.rec, W.H.lay, v.T, v.idx, v.ranges, m.from, m.count).map(r => ({ i: r.i, off: r.off, op: r.op, arg: r.arg, rep: argRepr(v.rec, W.H.lay, v.T, r), tgt: r.tgt, line: r.line, ls: r.ls, ext: r.ext, mark: v.idx.targets.has(r.off), cache: r.cache, opnum: r.opnum }));
        reply({ raw: false, total: v.idx.total, rows, cache: v.T.cache ? Object.keys(v.T.cache).length : 0, big: !!v.idx.big, hiddenCaches: W.H.lay.num >= 311 ? v.rec.codeLen : 0 }); break;
      }
      case 'locate': { // row index of a byte offset inside a code object
        const v = codeTable(m.code); if (!v) { reply({ i: -1 }); break; }
        const cps = v.idx.cps; if (!cps || !cps.length) { reply({ i: -1 }); break; } let lo = 0, hi = cps.length - 1, best = 0; while (lo <= hi) { const mid = (lo + hi) >> 1; if (cps[mid][1] <= m.off) { best = mid; lo = mid + 1; } else hi = mid - 1; }
        const rows = rowsFrom(v.CB, v.rec, W.H.lay, v.T, v.idx, v.ranges, cps[best][0], LIM.cpBlock * 2);
        let found = -1; for (const r of rows) if (r.off >= m.off) { found = r.i; break; }
        reply({ i: found < 0 ? cps[best][0] : found }); break;
      }
      case 'strs': { // searchable names and string constants
        const q = (m.q || '').toLowerCase();
        if (!W.strAll) { const all = []; let capped = false; for (const rec of W.P.codes) { for (const n of rec.names) { if (all.length >= 5e6) { capped = true; break; } all.push([n, rec.id, 'name']); } for (const n of (rec.varnames || [])) if (all.length < 5e6) all.push([n, rec.id, 'local']); if (W.H.lay.num >= 311) for (const n of (rec.localNames || [])) if (all.length < 5e6) all.push([n, rec.id, 'local']); for (const e of rec.consts) { if (e.k === 'str' && all.length < 5e6) all.push([e.v, rec.id, 'const', e.o]); else if (e.k === 'tuple' && e.strs && all.length < 5e6) for (const t of e.strs) if (all.length < 5e6) all.push([t, rec.id, 'const', e.o]); } } W.strAll = all; W.strCapped = capped; }
        if (W.hitQ !== q) { W.hitQ = q; W.hits = []; for (let i = 0; i < W.strAll.length; i++) { const x = W.strAll[i]; if (!q || x[0].toLowerCase().includes(q)) W.hits.push(i); } }
        const hits = W.hits;
        const end = Math.min(hits.length, m.from + m.count); const rows = [];
        for (let k = m.from; k < end; k++) { const x = W.strAll[hits[k]]; rows.push({ t: x[0], c: x[1], cn: W.P.codes[x[1]].name, kind: x[2], o: x[3] !== undefined ? x[3] : -1, i: hits[k] }); }
        reply({ total: hits.length, rows, capped: !!W.strCapped, all: W.strAll.length }); break;
      }
      case 'cancel': cancelled.c = true; reply({}); break;
      case 'sizeEstimate': reply({ estimate: W.P.codes.reduce((s, c) => s + c.codeLen, 0) * 24 + 4096 }); break;
      case 'listing': {
        cancelled = { c: false }; const my = cancelled; const ids = m.code === null || m.code === undefined ? W.P.codes.map(c => c.id) : [m.code];
        post({ id, t: 'listHead', text: '; Python bytecode listing\n; file: ' + m.name + '\n; python: ' + (W.H.lay.label || ('unknown (magic ' + W.H.magic + ')')) + '\n; code objects: ' + W.P.codes.length + '\n\n' });
        let total = 0;
        for (const cid of ids) {
          if (my.c) break;
          const rec = W.P.codes[cid]; let text = 'Disassembly of ' + rec.name + ' (code object at ' + '0x' + rec.off.toString(16) + ', first line ' + rec.first + '):\n';
          const v = codeTable(cid);
          if (!v) { text += '  Opcode names are not available for this Python version. Raw bytes follow:\n'; for (let p = 0; p < rec.codeLen; p += 32) { const u = W.src.read(rec.codeOff + p, Math.min(32, rec.codeLen - p)); text += '  ' + p.toString(16).padStart(6, '0') + '  ' + Array.from(u, b => b.toString(16).padStart(2, '0')).join(' ') + '\n'; } post({ id, t: 'listChunk', text }); total++; continue; }
          post({ id, t: 'listChunk', text });
          const CH = 2048; const lay = W.H.lay;
          for (let from = 0; from < v.idx.total; from += CH) {
            if (my.c) break;
            const rows = rowsFrom(v.CB, rec, lay, v.T, v.idx, v.ranges, from, CH); let t = '';
            for (const r of rows) {
              const rep = argRepr(rec, lay, v.T, r);
              t += (r.ls && r.line != null ? String(r.line).padStart(5) : '     ') + (v.idx.targets.has(r.off) ? ' >>' : '   ') + ' ' + String(r.off).padStart(6) + ' ' + r.op.padEnd(28) + (r.arg === null ? '' : String(r.arg).padStart(6) + (rep ? ' (' + rep + ')' : '')) + '\n';
              total++;
            }
            post({ id, t: 'listChunk', text: t, pct: from / Math.max(1, v.idx.total), secName: rec.name });
            await new Promise(r => setTimeout(r, 0));
          }
          post({ id, t: 'listChunk', text: '\n' });
        }
        reply({ cancelled: my.c, total }); break;
      }
      default: reply({ ok: false, err: 'unknown' });
    }
  } catch (e) { post({ id, ok: false, err: friendly(e), raw: String((e && e.stack) || e) }); }
}
onmessage = e => { handle(e.data); };
