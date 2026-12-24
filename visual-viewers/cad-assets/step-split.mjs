// Split path for STEP files bigger than the in-memory budget of the stock Open CASCADE importer.
//  1. indexStep(): one streaming pass over the file in slices; entity id -> byte range (typed arrays, or a disk temp file when the ids are many)
//     plus small id lists of the entities that matter (solids, representations, assembly links, styled items).
//  2. planInstances(): resolves the assembly (which solid is placed where, as a 3x4 matrix in millimetres).
//  3. splitStepToStl(): per batch of solids, collects the closure of the entities they reference, writes a small STEP, lets Open CASCADE
//     mesh it, moves the triangles to their placements and appends them to a binary STL (same colour marker as the normal path).
// Memory: the file is never read as a whole; what stays is ~12 bytes per entity (or nothing, on disk) plus a few ids per part.
'use strict';
const KERNEL_RESET = 24 * 1024 * 1024; // mini-STEP bytes meshed before a fresh kernel instance replaces the old one
const SLICE = 8 * 1024 * 1024, HEAD_MAX = 200, MEM_INDEX_BYTES = 32 * 1024 * 1024, PAGE = 65536;
const ROOT_TYPES = new Set(['MANIFOLD_SOLID_BREP', 'BREP_WITH_VOIDS', 'FACETED_BREP', 'SHELL_BASED_SURFACE_MODEL']);
const dec = new TextDecoder('latin1');

class U32List { // growable Uint32Array
  constructor() { this.a = new Uint32Array(256); this.n = 0; }
  push(v) { if (this.n === this.a.length) { const b = new Uint32Array(this.n * 2); b.set(this.a); this.a = b; } this.a[this.n++] = v; }
  get view() { return this.a.subarray(0, this.n); }
}

// id -> (offset, length). In memory for small ids, else a temp file with 12-byte records at id*12 (sync access handle).
export class EntityIndex {
  constructor(access) {
    this.access = access || null; this.off = 0; this.len = 0; this.max = 0;
    if (!access) { this.offs = new Float64Array(1024); this.lens = new Uint32Array(1024); }
    else { this.page = new Uint8Array(PAGE * 12); this.pv = new DataView(this.page.buffer); this.pageStart = -1; this.rec = new Uint8Array(12); this.rv = new DataView(this.rec.buffer); }
  }
  static wantsDisk(fileSize) { return fileSize > MEM_INDEX_BYTES; }
  set(id, off, len) {
    if (id > this.max) this.max = id;
    if (!this.access) {
      if (id >= this.offs.length) { let n = this.offs.length; while (n <= id) n *= 2; const o = new Float64Array(n); o.set(this.offs); this.offs = o; const l = new Uint32Array(n); l.set(this.lens); this.lens = l; }
      this.offs[id] = off; this.lens[id] = len; return;
    }
    const ps = id - (id % PAGE);
    if (ps === this.pageStart) { const p = (id - ps) * 12; this.pv.setFloat64(p, off, true); this.pv.setUint32(p + 8, len, true); return; }
    if (ps > this.pageStart) { this.flush(); this.page.fill(0); this.pageStart = ps; const p = (id - ps) * 12; this.pv.setFloat64(p, off, true); this.pv.setUint32(p + 8, len, true); return; }
    this.rv.setFloat64(0, off, true); this.rv.setUint32(8, len, true); this.access.write(this.rec, { at: id * 12 });
  }
  flush() { if (this.access && this.pageStart >= 0) this.access.write(this.page, { at: this.pageStart * 12 }); }
  has(id) { return this.get(id) && this.len > 0; }
  get(id) { // sets this.off / this.len; false when unknown
    if (id > this.max || id < 0) { this.len = 0; return false; }
    if (!this.access) { this.off = this.offs[id]; this.len = this.lens[id]; return this.len > 0; }
    const ps = id - (id % PAGE);
    if (ps === this.pageStart) { const p = (id - ps) * 12; this.off = this.pv.getFloat64(p, true); this.len = this.pv.getUint32(p + 8, true); return this.len > 0; }
    this.access.read(this.rec, { at: id * 12 }); this.off = this.rv.getFloat64(0, true); this.len = this.rv.getUint32(8, true); return this.len > 0;
  }
}

async function readSlice(file, a, b) { return new Uint8Array(await file.slice(a, b).arrayBuffer()); }

export async function readStepHeader(file) {
  const first = await readSlice(file, 0, Math.min(file.size, 2 * 1024 * 1024)), text = dec.decode(first), m = /\bDATA\s*;/.exec(text);
  if (!m) throw new Error('This STEP file has no data section.');
  return { header: text.slice(0, m.index) + 'DATA;\n', dataStart: m.index + m[0].length };
}

function classifyHead(h, lists, id) {
  // h = text after '='; simple entity: NAME(, complex: ( NAME(...) NAME(...) )
  const m = /^\s*(\()?\s*([A-Z][A-Z0-9_]*)/.exec(h); if (!m) return;
  const type = m[2];
  if (!m[1]) {
    if (ROOT_TYPES.has(type)) lists.roots.push(id);
    else if (type === 'SHAPE_DEFINITION_REPRESENTATION') lists.sdr.push(id);
    else if (type === 'PRODUCT_DEFINITION_SHAPE') lists.pds.push(id);
    else if (type === 'NEXT_ASSEMBLY_USAGE_OCCURRENCE') lists.nauo.push(id);
    else if (type === 'CONTEXT_DEPENDENT_SHAPE_REPRESENTATION') lists.cdsr.push(id);
    else if (type === 'PRODUCT_DEFINITION') lists.pd.push(id);
    else if (type === 'STYLED_ITEM' || type === 'OVER_RIDING_STYLED_ITEM') lists.styled.push(id);
    else if (type.endsWith('SHAPE_REPRESENTATION') && type !== 'CONTEXT_DEPENDENT_SHAPE_REPRESENTATION') lists.reps.push(id);
  } else if (/\b(MANIFOLD_SOLID_BREP|BREP_WITH_VOIDS)\s*\(/.test(h)) lists.roots.push(id);
}

// One pass over the data section. Resolves {index, lists, count, maxId}.
export async function indexStep(file, { access = null, onProgress, slice = SLICE } = {}) {
  const { header, dataStart } = await readStepHeader(file);
  const index = new EntityIndex(access);
  return indexInto(index, file, header, dataStart, { onProgress, slice });
}
export async function indexInto(index, file, header, dataStart, { onProgress, slice = SLICE } = {}) {
  const lists = { roots: new U32List(), reps: new U32List(), sdr: new U32List(), pds: new U32List(), nauo: new U32List(), cdsr: new U32List(), pd: new U32List(), styled: new U32List() };
  let st = 0 /*0 outside,1 id digits,2 to '=',3 head*/, id = 0, start = 0, inStr = false, inCmt = false, prevStar = false, prevSlash = false;
  const head = new Uint8Array(HEAD_MAX); let hl = 0, count = 0, lastReport = 0;
  const finish = () => { if (hl) classifyHead(dec.decode(head.subarray(0, hl)), lists, id); };
  for (let base = dataStart; base < file.size; base += slice) {
    const buf = await readSlice(file, base, Math.min(file.size, base + slice));
    for (let i = 0; i < buf.length; i++) {
      const c = buf[i];
      if (inCmt) { if (prevStar && c === 47) inCmt = false; prevStar = c === 42; continue; }
      if (inStr) { if (c === 39) inStr = false; if (st === 3 && hl < HEAD_MAX) head[hl++] = c; continue; }
      if (st === 0) { if (c === 35) { st = 1; id = 0; start = base + i; hl = 0; } continue; }
      if (c === 39) { inStr = true; if (st === 3 && hl < HEAD_MAX) head[hl++] = c; continue; }
      if (c === 42 && prevSlash) { inCmt = true; prevStar = false; prevSlash = false; continue; }
      prevSlash = c === 47;
      if (c === 59) { // end of entity
        if (st === 3) { finish(); index.set(id, start, base + i + 1 - start); count++; }
        st = 0; continue;
      }
      if (st === 1) { if (c >= 48 && c <= 57) id = id * 10 + (c - 48); else if (c === 61) st = 3; else if (c > 32) st = 2; else st = 2; continue; }
      if (st === 2) { if (c === 61) st = 3; continue; }
      if (st === 3 && hl < HEAD_MAX) head[hl++] = c;
    }
    if (onProgress && Date.now() - lastReport > 300) { lastReport = Date.now(); onProgress(Math.min(1, (base + buf.length) / file.size)); }
  }
  index.flush && index.flush();
  return { index, lists: Object.fromEntries(Object.entries(lists).map(([k, v]) => [k, v.view])), count, header, maxId: index.max };
}

// ---- reading entity texts ------------------------------------------------------------------------------------------------
export class EntityReader {
  constructor(file, index) { this.file = file; this.index = index; this.win = null; this.winOff = 0; this.hot = new Map(); }
  async window(off) { // load an 8 MiB window starting a little before off
    const a = Math.max(0, off - 65536), b = Math.min(this.file.size, a + 8 * 1024 * 1024); this.win = await readSlice(this.file, a, b); this.winOff = a;
  }
  inWin(off, len) { return this.win && off >= this.winOff && off + len <= this.winOff + this.win.length; }
  // ids -> Map(id -> text); unknown ids are left out.
  async read(ids, out = new Map()) {
    const far = [];
    for (const id of ids) {
      if (out.has(id)) continue;
      const h = this.hot.get(id); if (h !== undefined) { out.set(id, h); continue; }
      if (!this.index.get(id)) continue;
      const off = this.index.off, len = this.index.len;
      if (this.inWin(off, len)) { const t = dec.decode(this.win.subarray(off - this.winOff, off - this.winOff + len)); out.set(id, t); if (len < 2000) this.remember(id, t); }
      else far.push([off, len, id]);
    }
    if (far.length) {
      far.sort((x, y) => x[0] - y[0]);
      let i = 0;
      while (i < far.length) {
        let j = i, end = far[i][0] + far[i][1];
        while (j + 1 < far.length && far[j + 1][0] - end < 262144 && far[j + 1][0] + far[j + 1][1] - far[i][0] < 8 * 1024 * 1024) { j++; end = Math.max(end, far[j][0] + far[j][1]); }
        const buf = await readSlice(this.file, far[i][0], end);
        for (let k = i; k <= j; k++) { const t = dec.decode(buf.subarray(far[k][0] - far[i][0], far[k][0] - far[i][0] + far[k][1])); out.set(far[k][2], t); if (far[k][1] < 2000) this.remember(far[k][2], t); }
        i = j + 1;
      }
    }
    return out;
  }
  // Calls cb(id, text) for every id, in file order, reading the file in one forward sweep (never holds more than one window).
  async each(ids, cb) {
    const items = []; for (const id of ids) if (this.index.get(id)) items.push([this.index.off, this.index.len, id]);
    items.sort((x, y) => x[0] - y[0]); let i = 0;
    while (i < items.length) {
      let j = i, end = items[i][0] + items[i][1];
      while (j + 1 < items.length && items[j + 1][0] - end < 262144 && items[j + 1][0] + items[j + 1][1] - items[i][0] < 8 * 1024 * 1024) { j++; end = Math.max(end, items[j][0] + items[j][1]); }
      const buf = await readSlice(this.file, items[i][0], end);
      for (let k = i; k <= j; k++) cb(items[k][2], dec.decode(buf.subarray(items[k][0] - items[i][0], items[k][0] - items[i][0] + items[k][1])));
      i = j + 1;
    }
  }
  remember(id, t) { if (this.hot.size > 30000) this.hot.clear(); this.hot.set(id, t); }
}

const stripStrings = t => t.replace(/'(?:[^']|'')*'/g, "''");
export function refsOf(text) { const out = []; const re = /#(\d+)/g; let m; const s = stripStrings(text); const eq = s.indexOf('='); while ((m = re.exec(s))) if (m.index > eq) out.push(+m[1]); return out; }
function bodyOf(text) { const i = text.indexOf('='); return i < 0 ? text : text.slice(i + 1); }
// refs inside the balanced group that follows NAME( ... )
function groupRefs(text, name) {
  const s = stripStrings(bodyOf(text)), i = s.search(new RegExp('\\b' + name + '\\s*\\(')); if (i < 0) return [];
  let d = 0, k = s.indexOf('(', i); const st = k;
  for (; k < s.length; k++) { if (s[k] === '(') d++; else if (s[k] === ')') { d--; if (!d) break; } }
  return [...s.slice(st, k).matchAll(/#(\d+)/g)].map(m => +m[1]);
}
function argRefs(text) { return [...stripStrings(bodyOf(text)).matchAll(/#(\d+)/g)].map(m => +m[1]); }
function nums(text) { const m = /\(\s*\(?\s*([-+0-9.eE,\s]+?)\s*\)/.exec(stripStrings(bodyOf(text))); return m ? m[1].split(',').map(Number) : []; }

// ---- matrices: 12 numbers, row-major 3x4 [r00 r01 r02 tx; r10 ...] ----------------------------------------------------------
const I12 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];
const mul = (a, b) => { const o = new Array(12); for (let r = 0; r < 3; r++) for (let c = 0; c < 4; c++) o[r * 4 + c] = a[r * 4] * b[c] + a[r * 4 + 1] * b[4 + c] + a[r * 4 + 2] * b[8 + c] + (c === 3 ? a[r * 4 + 3] : 0); return o; };
const inv = a => { const o = new Array(12); for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) o[r * 4 + c] = a[c * 4 + r]; for (let r = 0; r < 3; r++) o[r * 4 + 3] = -(o[r * 4] * a[3] + o[r * 4 + 1] * a[7] + o[r * 4 + 2] * a[11]); return o; };
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = v => { const l = Math.hypot(...v) || 1; return v.map(x => x / l); };
function frame(o, z, x) { z = unit(z); x = unit(x); const d = x[0] * z[0] + x[1] * z[1] + x[2] * z[2]; x = unit(x.map((v, i) => v - d * z[i])); const y = cross(z, x); return [x[0], y[0], z[0], o[0], x[1], y[1], z[1], o[1], x[2], y[2], z[2], o[2]]; }

// Millimetres per file unit of a representation context (closure of the context entity is small).
async function unitScale(reader, ctxId, cache) {
  if (cache.has(ctxId)) return cache.get(ctxId);
  const seen = new Map(); let frontier = [ctxId];
  for (let depth = 0; depth < 6 && frontier.length; depth++) { const got = await reader.read(frontier.filter(i => !seen.has(i))); const next = []; for (const [i, t] of got) { seen.set(i, t); next.push(...refsOf(t)); } frontier = next.filter(i => !seen.has(i)); }
  const all = [...seen.values()].join('\n'); let s = 1;
  const prefix = p => ({ MILLI: 1, CENTI: 10, DECI: 100, MICRO: 0.001, KILO: 1e6 }[p] ?? 1000);
  const conv = /CONVERSION_BASED_UNIT\s*\(/.test(all), lm = /LENGTH_MEASURE_WITH_UNIT\s*\(\s*LENGTH_MEASURE\s*\(\s*([-+0-9.eE]+)\s*\)/.exec(all);
  const si = /LENGTH_UNIT\s*\(\s*\)[^;]*?SI_UNIT\s*\(\s*(?:\.(\w+)\.|\$|\*)\s*,\s*\.METRE\.\s*\)/.exec(all) || /SI_UNIT\s*\(\s*(?:\.(\w+)\.|\$|\*)\s*,\s*\.METRE\.\s*\)/.exec(all);
  if (conv && lm) { s = +lm[1] * (si ? prefix(si[1]) : 1); if (!(s > 0)) s = 1; } else if (si) s = prefix(si[1]);
  cache.set(ctxId, s); return s;
}

// One forward sweep over every skeleton entity (representations, links, styled items): keeps small parsed facts, never the texts.
async function loadSkeleton(file, indexed) {
  if (indexed.skeleton) return indexed.skeleton;
  const { index, lists } = indexed, reader = new EntityReader(file, index), rootSet = new Set(lists.roots);
  const sk = { reader, items: new Map(), ctxOf: new Map(), rootCtx: new Map(), pdsTarget: new Map(), pdRep: new Map(), nauoPds: new Map(), cdsr: [], styleMap: new Map(), fallbackCtx: null };
  const sdr = [], k2 = new Map();
  for (const [k, ids] of [['rep', lists.reps], ['sdr', lists.sdr], ['pds', lists.pds], ['nauo', lists.nauo], ['cdsr', lists.cdsr], ['sty', lists.styled]]) for (const id of ids) k2.set(id, k);
  const all = new Uint32Array(k2.size); let n = 0; for (const id of k2.keys()) all[n++] = id;
  await reader.each(all, (id, t) => {
    const k = k2.get(id), r = argRefs(t);
    if (k === 'rep') { const c = r.at(-1); sk.ctxOf.set(id, c); if (sk.fallbackCtx === null) sk.fallbackCtx = c; const it = r.slice(0, -1).filter(x => rootSet.has(x)); sk.items.set(id, it); for (const x of it) sk.rootCtx.set(x, c); }
    else if (k === 'sdr') sdr.push(r); else if (k === 'pds') sk.pdsTarget.set(id, r.at(-1)); else if (k === 'nauo') sk.nauoPds.set(id, [r.at(-2), r.at(-1)]);
    else if (k === 'cdsr') sk.cdsr.push(r); else { const item = r.at(-1); let a = sk.styleMap.get(item); if (!a) sk.styleMap.set(item, a = []); a.push(id); }
  });
  k2.clear();
  for (const r of sdr) { const pd = sk.pdsTarget.get(r[0]); if (pd !== undefined) sk.pdRep.set(pd, r[1]); }
  sk.pdsOfNauo = new Map(); for (const [id, tgt] of sk.pdsTarget) if (sk.nauoPds.has(tgt)) sk.pdsOfNauo.set(id, tgt);
  return indexed.skeleton = sk;
}

// Returns {instances: Map(rootId -> number[] of 12*k), roots: Uint32Array}
export async function planInstances(file, indexed) {
  const { lists } = indexed, roots = lists.roots, instances = new Map();
  const add = (r, m) => { let a = instances.get(r); if (!a) instances.set(r, a = []); a.push(...m); };
  const sk = await loadSkeleton(file, indexed), reader = sk.reader;
  if (!sk.cdsr.length || !sk.items.size) { for (const r of roots) add(r, I12); return { instances, roots, assembly: false }; }
  const unitCache = new Map();
  // level 1: the relation entities, level 2: the transformations, level 3: placements, level 4: points and directions (each one sweep)
  const rrText = new Map(); await reader.each(sk.cdsr.map(r => r[0]), (id, t) => rrText.set(id, t));
  const info = sk.cdsr.map(([rr, pds]) => {
    const rt = rrText.get(rr); if (!rt) return null;
    let reps = groupRefs(rt, 'REPRESENTATION_RELATIONSHIP').slice(0, 2); if (reps.length < 2) reps = argRefs(rt).slice(0, 2);
    let child = reps[0], parent = reps[1]; const nauoId = sk.pdsOfNauo.get(pds);
    if (nauoId !== undefined) { const [ppd, cpd] = sk.nauoPds.get(nauoId), pr = sk.pdRep.get(ppd), cr = sk.pdRep.get(cpd); if (pr !== undefined && cr !== undefined) { parent = pr; child = cr; } }
    return { child, parent, trans: groupRefs(rt, 'REPRESENTATION_RELATIONSHIP_WITH_TRANSFORMATION')[0] };
  }).filter(Boolean); rrText.clear();
  const idt = new Map(); await reader.each(info.map(x => x.trans).filter(x => x !== undefined), (id, t) => { if (/ITEM_DEFINED_TRANSFORMATION/.test(t)) idt.set(id, argRefs(t).slice(0, 2)); });
  const axes = new Map(); { const ids = new Set(); for (const v of idt.values()) for (const a of v) ids.add(a); await reader.each(ids, (id, t) => axes.set(id, argRefs(t))); }
  const vec = new Map(); { const ids = new Set(); for (const v of axes.values()) for (const a of v) ids.add(a); await reader.each(ids, (id, t) => vec.set(id, nums(t))); }
  const frameOf = id => { const a = axes.get(id); if (!a) return I12; const v = (i, d) => { const n = vec.get(i); return n && n.length === 3 && n.every(Number.isFinite) ? n : d; }; return frame(v(a[0], [0, 0, 0]), v(a[1], [0, 0, 1]), v(a[2], [1, 0, 0])); };
  const edges = new Map(), isChild = new Set();
  for (const e of info) {
    let M = I12; const tr = e.trans !== undefined ? idt.get(e.trans) : null;
    if (tr) M = mul(frameOf(tr[1]), inv(frameOf(tr[0])));
    const ctx = sk.ctxOf.get(e.parent) ?? sk.ctxOf.get(e.child), sc = ctx === undefined ? 1 : await unitScale(reader, ctx, unitCache); M = M.slice(); M[3] *= sc; M[7] *= sc; M[11] *= sc;
    let l = edges.get(e.parent); if (!l) edges.set(e.parent, l = []); l.push([e.child, M]); isChild.add(e.child);
  }
  const visit = (rep, M, depth) => {
    for (const r of sk.items.get(rep) || []) add(r, M);
    if (depth > 64) return;
    for (const [c, T] of edges.get(rep) || []) visit(c, mul(M, T), depth + 1);
  };
  for (const rep of sk.items.keys()) if (!isChild.has(rep)) visit(rep, I12, 0);
  for (const r of roots) if (!instances.has(r)) add(r, I12);
  return { instances, roots, assembly: true };
}

// ---- mini STEP ------------------------------------------------------------------------------------------------------------
export async function buildStyleMap(file, indexed) { return (await loadSkeleton(file, indexed)).styleMap; }
const NAME_RE = /^(\s*#\d+\s*=\s*[A-Z_0-9]+\s*\(\s*)'(?:[^']|'')*'/;

// Add one root (and what it needs) to a batch; returns false when it alone is bigger than limit (nothing kept).
async function closeOver(reader, roots, styleMap, seen, texts, limitBytes) {
  let frontier = [], bytes = 0; const added = [];
  for (const r of roots) { if (!seen.has(r)) frontier.push(r); }
  const take = async ids => { const got = await reader.read(ids); const next = []; for (const [id, t] of got) { seen.add(id); texts.set(id, t); added.push(id); bytes += t.length; next.push(...refsOf(t)); const s = styleMap.get(id); if (s) for (const sid of s) if (!seen.has(sid)) next.push(sid); } return next; };
  while (frontier.length) {
    frontier = [...new Set(frontier)].filter(i => !seen.has(i));
    if (!frontier.length) break;
    let est = 0; for (const id of frontier) if (reader.index.get(id)) est += reader.index.len; // never read a level that already breaks the limit
    if (bytes + est > limitBytes) { for (const id of added) { seen.delete(id); texts.delete(id); } return -1; }
    frontier = await take(frontier);
    if (bytes > limitBytes) { for (const id of added) { seen.delete(id); texts.delete(id); } return -1; }
  }
  return bytes;
}

export async function splitStepToStl({ file, indexed, plan, styleMap, openKernel, meshStep, params, sink, onProgress, partBudget, batchBytes = 3 * 1024 * 1024, batchRoots = 1500 }) {
  const { header, index } = indexed, reader = new EntityReader(file, index);
  const order = Array.from(plan.roots).sort((a, b) => { index.get(a); const x = index.off; index.get(b); return x - index.off; });
  const maxId = indexed.maxId; let nextId = maxId + 1;
  let occt = await openKernel(), occtBytes = 0, done = 0, skipped = 0, written = 0, failedBig = 0, instancesDone = 0;
  const total = order.length; let lastReport = 0;
  const writeBatch = async (batch, texts) => {
    // synthetic product + representation per root; the file's own context entity is reused
    const syn = [];
    const base = nextId; let k = 0; const N = () => '#' + (base + k++);
    const ac = N(), apd = N(), pc = N(), pdc = N();
    syn.push(`${ac} = APPLICATION_CONTEXT('core data for automotive mechanical design processes');`, `${apd} = APPLICATION_PROTOCOL_DEFINITION('international standard','automotive_design',2000,${ac});`, `${pc} = PRODUCT_CONTEXT('',${ac},'mechanical');`, `${pdc} = PRODUCT_DEFINITION_CONTEXT('part definition',${ac},'design');`);
    const names = [];
    for (const r of batch.roots) {
      const pr = N(), pf = N(), pd = N(), pds = N(), rep = N(), sdr = N(), nm = 'hmp' + r;
      syn.push(`${pr} = PRODUCT('${nm}','${nm}','',(${pc}));`, `${pf} = PRODUCT_DEFINITION_FORMATION('','',${pr});`, `${pd} = PRODUCT_DEFINITION('design','',${pf},${pdc});`, `${pds} = PRODUCT_DEFINITION_SHAPE('','',${pd});`, `${rep} = SHAPE_REPRESENTATION('',(#${r}),${batch.ctxRef});`, `${sdr} = SHAPE_DEFINITION_REPRESENTATION(${pds},${rep});`);
      names.push(nm);
    }
    nextId = base + k;
    const parts = [header]; for (const [id, t] of texts) parts.push(t.replace(/\s*;?\s*$/, ';'), '\n'); parts.push(syn.join('\n'), '\nENDSEC;\nEND-ISO-10303-21;\n');
    const bytes = new TextEncoder().encode(parts.join('')); occtBytes += bytes.length;
    return { bytes, names };
  };
  // The normal path measures deflection against the bounding box of the WHOLE model. Here the size of the whole model is estimated
  // from the placements plus the size of the first batch's parts, then an absolute deflection is used for every part.
  let absParams = null;
  const originsDiag = () => { const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity]; for (const a of plan.instances.values()) for (let i = 0; i < a.length; i += 12) for (let k = 0; k < 3; k++) { const v = a[i + 3 + 4 * k]; if (v < mn[k]) mn[k] = v; if (v > mx[k]) mx[k] = v; } return Number.isFinite(mn[0]) ? Math.hypot(mx[0] - mn[0], mx[1] - mn[1], mx[2] - mn[2]) : 0; };
  const meshMini = async (bytes) => { try { return meshStep(occt, bytes, absParams || params); } catch { return null; } };
  const probe = async (bytes) => { // size of the biggest part of the first batch
    const res = await meshMini(bytes); let diag = 0;
    if (res?.success) for (const m of res.meshes) { const p = m.attributes.position.array, mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity]; for (let i = 0; i < p.length; i++) { const k = i % 3; if (p[i] < mn[k]) mn[k] = p[i]; if (p[i] > mx[k]) mx[k] = p[i]; } if (p.length) diag = Math.max(diag, Math.hypot(mx[0] - mn[0], mx[1] - mn[1], mx[2] - mn[2])); }
    const D = originsDiag() + 2 * diag; if (D > 0 && params.linearDeflectionType === 'bounding_box_ratio') absParams = { ...params, linearDeflectionType: 'absolute_value', linearDeflection: params.linearDeflection * D };
    else absParams = params;
  };
  const flushBatch = async batch => {
    if (!batch.roots.length) return;
    let { bytes, names } = await writeBatch(batch, batch.texts);
    if (!absParams) await probe(bytes);
    let result = await meshMini(bytes); bytes = null;
    const handle = (res, ids) => {
      const byName = new Map(); if (res?.success) for (const m of res.meshes) { const n = m.name; if (!byName.has(n)) byName.set(n, []); byName.get(n).push(m); }
      const miss = [];
      for (const r of ids) { const ms = byName.get('hmp' + r); if (!ms || !ms.some(m => m.index.array.length)) { miss.push(r); continue; } for (const mtx of batch.inst(r)) { for (const m of ms) written += sink(m, mtx); instancesDone++; } }
      return miss;
    };
    let miss = handle(result, batch.roots); result = null;
    if (miss.length && miss.length < batch.roots.length || (miss.length && batch.roots.length > 1)) { // retry the missing ones one by one (an empty batch result can come from one bad solid)
      const again = []; for (const r of miss) { const one = { ...batch, roots: [r] }; const { bytes: b1 } = await writeBatch(one, batch.texts); const res = await meshMini(b1); const left = handle(res, [r]); again.push(...left); }
      miss = again;
    }
    skipped += miss.length;
    if (occtBytes > KERNEL_RESET) { occt = null; occt = await openKernel(); occtBytes = 0; } // new kernel instance: the heap of the old one is released
  };
  const mk = () => ({ roots: [], texts: new Map(), seen: new Set(), bytes: 0, ctxRef: null, inst: r => { const a = plan.instances.get(r); const out = []; for (let i = 0; i < a.length; i += 12) out.push(a.slice(i, i + 12)); return out; } });
  // the representation context entity: one per file in practice; found through the first representation of each root
  const ctxFor = await rootContexts(file, indexed);
  let batch = mk();
  for (const r of order) {
    if (!index.get(r)) continue; if (!reader.inWin(index.off, index.len)) await reader.window(index.off);
    const ctxId = ctxFor(r); if (ctxId === null || ctxId === undefined) { skipped++; done++; continue; }
    // closure over the batch so shared entities are written once
    const addedTexts = new Map();
    const ctxRoots = [r]; if (!batch.seen.has(ctxId)) ctxRoots.push(ctxId);
    const got = await closeOver(reader, ctxRoots, styleMap, batch.seen, addedTexts, partBudget);
    if (got < 0) { skipped++; failedBig++; done++; continue; }
    if (batch.roots.length && (batch.bytes + got > batchBytes || batch.roots.length >= batchRoots)) {
      // roll the new roots' entities out of this batch, flush it, start a new one
      for (const id of addedTexts.keys()) batch.seen.delete(id);
      await flushBatch(batch); batch = mk();
      const again = await closeOver(reader, ctxRoots, styleMap, batch.seen, addedTexts, partBudget); if (again < 0) { skipped++; failedBig++; done++; continue; }
    }
    // style entity of the solid: rename the solid so the mesh can be matched, keep everything else verbatim
    for (const [id, t] of addedTexts) batch.texts.set(id, t);
    batch.bytes += got; batch.roots.push(r); batch.ctxRef = '#' + ctxId; done++;
    const nt = batch.texts.get(r); if (nt) batch.texts.set(r, nt.replace(NAME_RE, "$1'hmp" + r + "'"));
    if (onProgress && Date.now() - lastReport > 250) { lastReport = Date.now(); onProgress({ done, total, instances: instancesDone }); }
  }
  await flushBatch(batch); occt = null;
  if (onProgress) onProgress({ done, total, instances: instancesDone });
  return { parts: total, skipped, tooBig: failedBig, instances: instancesDone, written };
}

// root id -> context entity id (through the representation that lists it)
async function rootContexts(file, indexed) { const sk = await loadSkeleton(file, indexed); return r => sk.rootCtx.get(r) ?? sk.fallbackCtx; }

// ---- binary STL output (same layout and colour marker as the normal path) -------------------------------------------------------
// write(u8) receives pages of whole 50-byte facets. add(mesh, M) moves an OCCT mesh by the 3x4 matrix M and returns the facet count.
export class StlOut {
  constructor(write, facets = 4096) { this.write = write; this.page = new Uint8Array(facets * 50); this.view = new DataView(this.page.buffer); this.used = 0; this.cap = facets; this.count = 0; this.coloured = false; this.min = [Infinity, Infinity, Infinity]; this.max = [-Infinity, -Infinity, -Infinity]; this.queue = Promise.resolve(); }
  add(m, M) {
    const idx = m.index.array, pos = m.attributes.position.array, bf = m.brep_faces || []; let fi = 0, n = 0; const v = this.view;
    for (let i = 0; i < idx.length; i += 3) {
      while (fi < bf.length - 1 && i / 3 > bf[fi].last) fi++;
      const c = (bf[fi] && bf[fi].color) || m.color; let attr = 0; if (c) { attr = 0x8000 | Math.round(c[0] * 31) << 10 | Math.round(c[1] * 31) << 5 | Math.round(c[2] * 31); this.coloured = true; }
      const o = this.used * 50; v.setUint16(o + 48, attr, true); let ok = true;
      for (let k = 0; k < 3; k++) {
        const id = idx[i + k]; if (!(id >= 0 && id * 3 + 2 < pos.length)) { ok = false; break; }
        const x = pos[id * 3], y = pos[id * 3 + 1], z = pos[id * 3 + 2];
        const X = M[0] * x + M[1] * y + M[2] * z + M[3], Y = M[4] * x + M[5] * y + M[6] * z + M[7], Z = M[8] * x + M[9] * y + M[10] * z + M[11];
        if (!Number.isFinite(X + Y + Z)) { ok = false; break; }
        v.setFloat32(o + 12 + 12 * k, X, true); v.setFloat32(o + 16 + 12 * k, Y, true); v.setFloat32(o + 20 + 12 * k, Z, true);
        if (X < this.min[0]) this.min[0] = X; if (Y < this.min[1]) this.min[1] = Y; if (Z < this.min[2]) this.min[2] = Z; if (X > this.max[0]) this.max[0] = X; if (Y > this.max[1]) this.max[1] = Y; if (Z > this.max[2]) this.max[2] = Z;
      }
      if (!ok) continue;
      this.used++; n++; this.count++;
      if (this.used === this.cap) this.flushPage();
    }
    return n;
  }
  flushPage() { if (!this.used) return; this.write(this.page.slice(0, this.used * 50)); this.used = 0; }
}
