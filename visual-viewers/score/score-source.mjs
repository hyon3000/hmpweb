// Windowed access to a .hmpscore file: a sparse index (one offset per 64 measures) keeps memory flat for any file size.
import { migrateTempo } from './score-tempo.mjs?v=507b4aff';
import { BLOCK, parseLine, lineOf, resolveStates, newStreamState, streamStateAt, normalizeStream, cloneJSON, newUpgrader } from './score-model.mjs?v=ea6c3712';
import { applyFx, startsOf, locate, kfPos } from './score-store.mjs?v=5e294033';
import { remapMeasure } from './score-staves.mjs?v=587e1d00';
const CH = 4 * 1024 * 1024;
const td = new TextDecoder();
export class FileSource {
  constructor(file) { this.file = file; this.offs = []; this.count = 0; this.hdr = null; this.staves = []; this.cache = new Map(); this.version = 0; this.up = newUpgrader(); }
  async open(onProgress) {
    const f = this.file, head = td.decode(new Uint8Array(await f.slice(0, Math.min(f.size, 512 * 1024)).arrayBuffer()));
    const lines = head.split('\n');
    for (const ln of lines) {
      const o = parseLine(ln); if (!o) continue;
      if (o.hmpscore != null) this.hdr = this.up(o); else if (o.staff != null && o.m == null) this.staves.push(o); else if (o.m != null) break;   // old files (tpq 960) are scaled to the current resolution as their measures are read
    }
    if (!this.hdr) { const e = new Error('not a score'); e.friendly = true; throw e; }
    if (!this.staves.length) this.staves.push({ staff: 0, name: 'Staff 1', clef: 'g', prog: 0, ch: 0, trans: 0 });
    // sparse scan: only one offset per BLOCK measures is kept
    let pos = 0, m = 0, atStart = true, last = 0;
    while (pos < f.size) {
      const n = Math.min(CH, f.size - pos), buf = new Uint8Array(await f.slice(pos, pos + n + 8).arrayBuffer());
      const check = i => buf[i] === 123 && buf[i + 1] === 34 && buf[i + 2] === 109 && buf[i + 3] === 34 && buf[i + 4] === 58; // {"m":
      if (atStart) { if (check(0)) { if (m % BLOCK === 0) this.offs.push(pos); m++; } atStart = false; }
      for (let i = 0; i < n; i++) {
        if (buf[i] === 10 && pos + i + 1 < f.size) { if (check(i + 1)) { if (m % BLOCK === 0) this.offs.push(pos + i + 1); m++; } }
      }
      pos += n; if (onProgress && (pos - last) > 64e6) { last = pos; onProgress(pos / f.size); }
    }
    this.count = m;
    return this;
  }
  async block(b) {
    const hit = this.cache.get(b); if (hit) { this.cache.delete(b); this.cache.set(b, hit); return hit; }
    const a = this.offs[b], e = b + 1 < this.offs.length ? this.offs[b + 1] : this.file.size;
    const txt = td.decode(new Uint8Array(await this.file.slice(a, e).arrayBuffer()));
    const out = [];
    for (const ln of txt.split('\n')) { const o = parseLine(ln); if (o && o.m != null) { this.up(o); if (!o.v) o.v = this.staves.map(() => [[]]); migrateTempo(o); out.push(o); } }
    this.cache.set(b, out); while (this.cache.size > 6) this.cache.delete(this.cache.keys().next().value);
    return out;
  }
  async firstOf(b0, b1) { // first measure line of blocks b0..b1-1 (cheap: reads only the start of each block)
    const out = [];
    for (let b = b0; b < b1 && b < this.offs.length; b++) {
      let n = 16384, o = null; const a = this.offs[b], e = b + 1 < this.offs.length ? this.offs[b + 1] : this.file.size;
      for (;;) {
        const take = Math.min(n, e - a), txt = td.decode(new Uint8Array(await this.file.slice(a, a + take).arrayBuffer())), nl = txt.indexOf('\n');
        if (nl >= 0 || a + take >= e) { o = parseLine(nl >= 0 ? txt.slice(0, nl) : txt); break; } n *= 4;
      }
      if (o) { this.up(o); if (!o.v) o.v = this.staves.map(() => [[]]); migrateTempo(o); out.push(o); }
    }
    return out;
  }
  async range(a, b) { // measures a..b-1
    const out = [];
    for (let bl = Math.floor(a / BLOCK); bl * BLOCK < b && bl < this.offs.length; bl++) {
      const arr = await this.block(bl);
      for (let k = 0; k < arr.length; k++) { const idx = bl * BLOCK + k; if (idx >= a && idx < b) out.push(arr[k]); }
    }
    return out;
  }
}
export class MemSource {
  constructor(hdr, staves, measures) { this.hdr = hdr; this.staves = staves; this.measures = measures; this.version = 1; }
  get count() { return this.measures.length; }
  async range(a, b) { return this.measures.slice(a, b); }
}

// Read-only base file + overlay description (see ScoreStore.describe). Used by the worker for drawing, playback windows and saving.
export class OverlaySource {
  constructor(base) { this.base = base; this.hdr = base ? base.hdr : null; this.staves = base ? base.staves : []; this.pieces = base ? [{ b: 0, n: base.count }] : []; this.bfx = new Map(); this.version = 0; this.cnt = base ? base.count : 0; this.starts = []; this.ovs = new Map(); this.xf = false; this.plain = !!base; }
  get count() { return this.cnt; }
  set(d) { // d = ScoreStore.describe() output
    const next = new Map(); for (const id of d.ids) next.set(id, d.objs[id] || this.ovs.get(id) || []);
    this.ovs = next; this.pieces = d.pieces.map(p => p.id ? { ms: next.get(p.id) } : { b: p.b, n: p.n });
    if (d.bfx) this.bfx = new Map(d.bfx); if (d.staves) this.staves = d.staves; if (d.hdr) this.hdr = d.hdr; this.xf = !!d.xf; this.sx = d.sx || null;
    const r = startsOf(this.pieces); this.starts = r.starts; this.cnt = r.count; this.version++;
    this.plain = !!this.base && this.pieces.length === 1 && !this.pieces[0].ms && this.pieces[0].b === 0 && this.bfx.size === 0 && !this.xf;
  }
  async _raw(a, b) { // logical a..b-1, patched and renumbered, no state fix
    const out = []; if (a >= b) return out;
    for (let pi = locate(this.pieces, this.starts, a); pi < this.pieces.length && this.starts[pi] < b; pi++) {
      const p = this.pieces[pi], st = this.starts[pi], lo = Math.max(a, st), hi = Math.min(b, st + (p.ms ? p.ms.length : p.n));
      if (p.ms) for (let i = lo; i < hi; i++) out.push({ ...p.ms[i - st], m: i });
      else { const j0 = p.b + (lo - st), arr = await this.base.range(j0, j0 + (hi - lo)); for (let k = 0; k < arr.length; k++) out.push({ ...applyFx(this.sx ? remapMeasure(arr[k], this.sx) : arr[k], this.bfx.get(j0 + k)), m: lo + k }); }
    }
    return out;
  }
  async range(a, b) {
    if (this.plain) return this.base.range(a, b);
    const out = await this._raw(a, b); if (!out.length) return out;
    const k = kfPos(this.pieces, this.starts, a);
    if (k < a || !out[0].kf) { const pre = await this._raw(k, a + 1), st = resolveStates(pre, this.staves)[pre.length - 1]; out[0] = { ...out[0], ts: st.ts, ks: st.ks, tmp: st.tmp, cl: Object.fromEntries(st.clefs.map((c, i) => [i, c])) }; }
    return out;
  }
  async baseRange(a, b) { return this.base ? (await this.base.range(a, b)).map(cloneJSON) : []; }
  // ---- streamed save: header, staves, then measure lines. Untouched stretches of the original file are copied byte for byte.
  async *save(chunk = 1 << 20) {
    const staves = this.staves, hdr = { ...this.hdr, measures: this.cnt, staves: staves.length, block: BLOCK };
    let buf = ''; const te = new TextEncoder(); void te;
    buf += lineOf(hdr) + '\n'; for (const s of staves) buf += lineOf(s) + '\n';
    const base = this.base, whole = !!base && !this.xf && !(base.up && base.up.factor() !== 1);   // an older-resolution file (tpq 960) is never copied byte for byte: its lines must be rescaled
    // identity prefix / suffix of base pieces
    const ident = (p, st) => !p.ms && p.b === st;
    let pre = 0, tailFrom = this.cnt;
    if (whole) {
      let pi = 0, fT = this.cnt; for (; pi < this.pieces.length; pi++) { if (!ident(this.pieces[pi], this.starts[pi])) { fT = this.starts[pi]; break; } }
      let bi = Infinity; for (const [i] of this.bfx) bi = Math.min(bi, i); fT = Math.min(fT, bi);
      pre = Math.min(Math.floor(fT / BLOCK), Math.floor(base.count / BLOCK));
      let lastB = 0; for (const [i] of this.bfx) lastB = Math.max(lastB, i + 1);
      if (this.cnt === base.count) for (let pj = this.pieces.length - 1; pj >= 0 && ident(this.pieces[pj], this.starts[pj]); pj--) tailFrom = this.starts[pj];
      tailFrom = Math.max(tailFrom, lastB);
    }
    const rawCopy = async function* (a, e) { for (let p = a; p < e; p += chunk) yield new Uint8Array(await base.file.slice(p, Math.min(e, p + chunk)).arrayBuffer()); };
    const flush = () => { const r = buf; buf = ''; return r; };
    let S = newStreamState(staves), k = 0;
    if (pre > 0) { // copy the clean prefix verbatim, then recover the carried state from the last copied block
      if (buf) yield flush(); yield* rawCopy(base.offs[0], pre < base.offs.length ? base.offs[pre] : base.file.size);
      const last = (await this._raw((pre - 1) * BLOCK, pre * BLOCK)).map(cloneJSON); S = streamStateAt(last[0], staves); S.i = (pre - 1) * BLOCK; normalizeStream(S, last); k = pre;
    }
    const nb = Math.ceil(this.cnt / BLOCK);
    for (; k < nb; k++) {
      const a = k * BLOCK, e = Math.min(this.cnt, a + BLOCK);
      const ms = (await this._raw(a, e)).map(cloneJSON);
      normalizeStream(S, ms);
      for (const m of ms) { buf += lineOf(m) + '\n'; if (buf.length > chunk) yield flush(); }
      // in sync again with the original file? then the rest is copied verbatim
      if (whole && a >= tailFrom && k + 1 < base.offs.length && e - a === BLOCK) {
        const f0 = (await base.firstOf(k, k + 1))[0]; delete f0.v; const o2 = { ...ms[0] }; delete o2.v;
        const sig = o => JSON.stringify(o, (kk, v) => v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).sort().map(x => [x, v[x]])) : v);
        if (f0 && sig(f0) === sig(o2)) { if (buf) yield flush(); yield* rawCopy(base.offs[k + 1], base.file.size); return; }
      }
    }
    if (buf) yield flush();
  }
}

// Write the chunks of `gen` (strings or Uint8Array) to a user-chosen file handle, the origin-private file system, or in-memory blobs.
export async function writeOut(gen, target = {}) {
  const te = new TextEncoder(), bytes = c => typeof c === 'string' ? te.encode(c) : c;
  if (target.handle) { const w = await target.handle.createWritable(); try { for await (const c of gen) await w.write(bytes(c)); } finally { await w.close(); } return { kind: 'handle' }; }
  try {
    const root = await navigator.storage.getDirectory(), name = 'hmp-score-save-' + Date.now() + '.hmpscore', fh = await root.getFileHandle(name, { create: true });
    if (fh.createSyncAccessHandle) { const h = await fh.createSyncAccessHandle(); let at = 0; try { for await (const c of gen) { const b = bytes(c); h.write(b, { at }); at += b.length; } h.flush(); } finally { h.close(); } return { kind: 'opfs', name, size: at }; }
    const w = await fh.createWritable(); let at = 0; try { for await (const c of gen) { const b = bytes(c); await w.write(b); at += b.length; } } finally { await w.close(); } return { kind: 'opfs', name, size: at };
  } catch (e) { if (e && e.cause === 'gen') throw e; }
  const parts = []; for await (const c of gen) parts.push(typeof c === 'string' ? c : c.slice()); // blobs are managed by the browser (may live on disk)
  return { kind: 'blob', blob: new Blob(parts, { type: 'application/x-ndjson' }) };
}
