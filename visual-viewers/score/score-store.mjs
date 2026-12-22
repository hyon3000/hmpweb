// Score store: the editable measure sequence as a piece table over a read-only base file plus a sparse overlay. MIT.
// Small scores live entirely in the overlay (one resident piece). Huge scores keep the file read-only on disk: only the
// measures the user touched (and a small window around the cursor) are resident, everything else is read from the file on demand.
// Positions are logical measure indices; `m` is derived from the position and never stored by the editor.
import { BLOCK, resolveStates } from './score-model.mjs?v=ea6c3712';
import { remapMeasure } from './score-staves.mjs?v=587e1d00';

export const nres = i => Object.assign(new Error('measure ' + i + ' is not loaded yet'), { nres: true, m: i });
// Patch applied to a base measure (used to carry key/time/tempo/clef changes into later keyframes without loading them).
export function applyFx(m, fx) {
  if (!fx) return m; const o = { ...m };
  for (const k in fx) { if (k === 'cl') o.cl = { ...(m.cl || {}), ...fx.cl }; else o[k] = fx[k]; }
  return o;
}
// ---- piece-table helpers shared with the worker's OverlaySource. Pieces: {b,n} = base measures b..b+n-1, {ms} = measures held in memory.
export const plen = p => p.ms ? p.ms.length : p.n;
export function startsOf(pieces) { const s = new Array(pieces.length); let a = 0; for (let i = 0; i < pieces.length; i++) { s[i] = a; a += plen(pieces[i]); } return { starts: s, count: a }; }
export function locate(pieces, starts, i) { // piece index containing logical position i
  let lo = 0, hi = pieces.length - 1;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (starts[mid] <= i) lo = mid; else hi = mid - 1; }
  return lo;
}
// Logical position of the nearest measure at or before `i` that carries a full state snapshot (kf) or 0.
export function kfPos(pieces, starts, i) {
  let pi = locate(pieces, starts, i), pos = i;
  for (; pi >= 0; pi--) {
    const p = pieces[pi], st = starts[pi];
    if (p.ms) { for (let k = Math.min(pos - st, p.ms.length - 1); k >= 0; k--) if (p.ms[k].kf) return st + k; }
    else { const j = p.b + (pos - st), c = j - (j % BLOCK); if (c >= p.b) return st + (c - p.b); }
    pos = st - 1; if (pos < 0) break;
  }
  return 0;
}

export class ScoreStore {
  // opts: hdr, staves, measures (array, memory mode) or base {count, readBase(a,b) -> fresh measures, firstOf(b0,b1) -> first measures of blocks}
  constructor(o) {
    this.hdr = o.hdr; this.staves = o.staves; this.base = o.base || null; this.rev = 0; this.pid = 0; this.bfx = new Map(); this.bfxVer = 0; this.pieces = []; this.huge = !!o.base; this.xf = false; this.sx = null; this.sxn = null;
    if (this.base) this.pieces.push({ b: 0, n: this.base.count });
    else this.pieces.push(this._res(o.measures, -1));
    this._ix();
  }
  _res(ms, b0, dirtyAll = true) { const p = { id: ++this.pid, ms, b0, dirty: new Set(), ver: ++this.rev, vb: ++this.rev, cv: [] }; if (dirtyAll || b0 < 0) ms.forEach((_, k) => p.dirty.add(k)); return p; }
  _ix() { const r = startsOf(this.pieces); this.starts = r.starts; this.count = r.count; }
  get measures() { return this._list ||= makeList(this); }
  has(i) { if (i < 0 || i >= this.count) return false; return !!this.pieces[locate(this.pieces, this.starts, i)].ms; }
  at(i) {
    if (i < 0 || i >= this.count) return undefined;
    const pi = locate(this.pieces, this.starts, i), p = this.pieces[pi];
    if (!p.ms) throw nres(i);
    const m = p.ms[i - this.starts[pi]]; if (m.m !== i) m.m = i; return m;
  }
  touch(i) { const pi = locate(this.pieces, this.starts, i), p = this.pieces[pi]; if (!p.ms) throw nres(i); const k = i - this.starts[pi]; p.dirty.add(k); p.ver = ++this.rev; p.cv[k >> 6] = p.ver; return p.ms[k]; }
  put(i, obj) { const pi = locate(this.pieces, this.starts, i), p = this.pieces[pi]; if (!p.ms) throw nres(i); const k = i - this.starts[pi]; obj.m = i; p.ms[k] = obj; p.dirty.add(k); p.ver = ++this.rev; p.cv[k >> 6] = p.ver; }
  _coalesce() {
    const out = [];
    for (const p of this.pieces) {
      const l = out[out.length - 1];
      if (l && l.ms && p.ms && (l.b0 < 0 ? p.b0 < 0 : p.b0 >= 0 && p.b0 === l.b0 + l.ms.length)) { const n = l.ms.length; for (const k of p.dirty) l.dirty.add(k + n); l.ms = l.ms.concat(p.ms); l.ver = ++this.rev; l.vb = ++this.rev; l.cv = []; }
      else out.push(p);
    }
    if (out.length !== this.pieces.length) { this.pieces = out; this._ix(); }
  }
  // make a piece boundary at logical position `at`; returns the index of the piece that starts there
  _cut(at) {
    if (at >= this.count) return this.pieces.length; if (at <= 0) return 0;
    const pi = locate(this.pieces, this.starts, at), st = this.starts[pi], p = this.pieces[pi]; if (st === at) return pi;
    const k = at - st; let a, b;
    if (p.ms) {
      a = { id: p.id, ms: p.ms.slice(0, k), b0: p.b0, dirty: new Set([...p.dirty].filter(x => x < k)), ver: p.ver, vb: p.vb, cv: p.cv.slice(0, (k >> 6) + 1) }; a.cv[k >> 6] = ++this.rev;
      b = { id: ++this.pid, ms: p.ms.slice(k), b0: p.b0 < 0 ? -1 : p.b0 + k, dirty: new Set([...p.dirty].filter(x => x >= k).map(x => x - k)), ver: ++this.rev, vb: ++this.rev, cv: [] };
    } else { a = { b: p.b, n: k }; b = { b: p.b + k, n: p.n - k }; }
    this.pieces.splice(pi, 1, a, b); this._ix(); return pi + 1;
  }
  // Replace `del` measures at `at` with the measures `ins` (may be empty). Needs no residency.
  splice(at, del, ins = []) {
    at = Math.max(0, Math.min(this.count, at)); del = Math.max(0, Math.min(del, this.count - at));
    const a = this._cut(at), b = this._cut(at + del);
    const add = ins.length ? [this._res(ins, -1)] : []; this.pieces.splice(a, b - a, ...add); this._ix(); this.rev++; this._list = null; this._coalesce();
    if (!this.pieces.length) { this.pieces.push(this._res([], -1)); this._ix(); }
  }
  // Load logical measures [a,b) into memory (from the base file when needed).
  async ensure(a, b) {
    a = Math.max(0, a); b = Math.min(this.count, b); if (a >= b || !this.base) return;
    const jobs = [];
    for (let pi = locate(this.pieces, this.starts, a); pi < this.pieces.length && this.starts[pi] < b; pi++) {
      const p = this.pieces[pi]; if (p.ms) continue;
      const lo = Math.max(a, this.starts[pi]), hi = Math.min(b, this.starts[pi] + p.n); jobs.push([lo, hi, p.b + (lo - this.starts[pi])]);
    }
    for (const [lo, hi, bb] of jobs) {
      const ms = await this.base.readBase(bb, bb + (hi - lo)); if (ms.length !== hi - lo) throw new Error('short read');
      for (let k = 0; k < ms.length; k++) { if (this.sx) ms[k] = remapMeasure(ms[k], this.sx); const fx = this.bfx.get(bb + k); if (fx) ms[k] = applyFx(ms[k], fx); }
      // the structure may not have changed (edits run one at a time), but check before swapping
      const pi = locate(this.pieces, this.starts, lo), p = this.pieces[pi];
      if (p.ms || p.b + (lo - this.starts[pi]) !== bb || this.starts[pi] + p.n < hi) continue;
      const s = this._cut(lo), e = this._cut(hi); void e;
      this.pieces.splice(s, 1, this._res(ms, bb, false)); this._ix();
    }
  }
  // After the staff layout changed (undo/redo): measures loaded or edited later are plain file content in the other layout, so forget them (except `keep`, restored from history); they are re-read lazily.
  dropDirty(keep) { for (const p of this.pieces) if (p.ms && p.b0 >= 0) { for (const k of [...p.dirty]) if (!keep.has(this.starts[this.pieces.indexOf(p)] + k)) p.dirty.delete(k); p.ver = ++this.rev; } }
  // Drop clean resident measures outside the window [wa,wb) (they can be re-read from the file). Dirty and new ones stay.
  compact(wa, wb) {
    if (!this.base) return; const out = [];
    for (let pi = 0; pi < this.pieces.length; pi++) {
      const p = this.pieces[pi], st = this.starts[pi];
      if (!p.ms || p.b0 < 0) { out.push(p); continue; }
      let k = 0; const n = p.ms.length;
      while (k < n) {
        const keep = x => p.dirty.has(x) || (st + x >= wa && st + x < wb); const kk = keep(k); let e = k + 1; while (e < n && keep(e) === kk) e++;
        if (kk) out.push({ id: k === 0 && e === n ? p.id : ++this.pid, ms: p.ms.slice(k, e), b0: p.b0 + k, dirty: new Set([...p.dirty].filter(x => x >= k && x < e).map(x => x - k)), ver: p.ver, vb: k === 0 && e === n ? p.vb : ++this.rev, cv: k === 0 && e === n ? p.cv : [] });
        else out.push({ b: p.b0 + k, n: e - k });
        k = e;
      }
    }
    const merged = []; for (const p of out) { const l = merged[merged.length - 1]; if (l && !l.ms && !p.ms && l.b + l.n === p.b) l.n += p.n; else merged.push(p.ms ? p : { ...p }); }
    this.pieces = merged; this._ix(); this._list = null; this._coalesce();
  }
  // Compact description for the worker: base pieces by reference, changed measures by value. `sent` = ids the worker already has.
  describe(sent = new Set()) {
    const pieces = [], objs = {}, ids = [];
    const addBase = (b, n) => { const l = pieces[pieces.length - 1]; if (l && l.b !== undefined && l.b + l.n === b) l.n += n; else pieces.push({ b, n }); };
    for (const p of this.pieces) {
      if (!p.ms) { addBase(p.b, p.n); continue; }
      if (p.b0 < 0) { for (let s0 = 0; s0 < p.ms.length; s0 += 64) { const id = p.id + ':' + p.vb + ':' + (s0 >> 6) + ':' + (p.cv[s0 >> 6] || 0), e0 = Math.min(p.ms.length, s0 + 64); pieces.push({ id, n: e0 - s0 }); ids.push(id); if (!sent.has(id)) objs[id] = p.ms.slice(s0, e0); } continue; }
      let k = 0; const n = p.ms.length;
      while (k < n) {
        const d = p.dirty.has(k); let e = k + 1; while (e < n && p.dirty.has(e) === d) e++;
        if (d) { const id = p.id + ':' + p.vb + ':r' + k + ':' + p.ver; pieces.push({ id, n: e - k }); ids.push(id); if (!sent.has(id)) objs[id] = p.ms.slice(k, e); } else addBase(p.b0 + k, e - k);
        k = e;
      }
    }
    return { count: this.count, pieces, objs, ids, hdr: this.hdr, staves: this.staves, bfx: [...this.bfx], bfxVer: this.bfxVer, xf: this.xf, sx: this.sx };
  }
  // "Set `attr` to V1 from logical position `pos` on, until the next explicit change". `pos` itself was just set by the caller.
  // Carries into later base measures lazily: only keyframes that merely carried the old value V0 are patched.
  async carry(pos, attr, V0, V1, sub, touch) {
    const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    const val = m => sub === undefined ? m[attr] : m[attr]?.[sub];
    const put = (m, v) => { if (sub === undefined) m[attr] = v; else m[attr] = { ...(m[attr] || {}), [sub]: v }; };
    for (let pi = locate(this.pieces, this.starts, Math.min(pos, this.count - 1)); pi < this.pieces.length; pi++) {
      const p = this.pieces[pi], st = this.starts[pi];
      if (p.ms) {
        for (let k = Math.max(0, pos - st); k < p.ms.length; k++) {
          const m = p.ms[k], v = val(m); if (v === undefined) continue;
          if (m.kf && same(v, V0)) { touch?.(st + k); put(m, V1); p.dirty.add(k); p.ver = ++this.rev; p.cv[k >> 6] = p.ver; } else return;
        }
      } else {
        const lo = p.b + Math.max(0, pos - st), hi = p.b + p.n; let b0 = Math.ceil(lo / BLOCK); // only keyframes need patching: other base measures inherit through the state fold
        while (b0 * BLOCK < hi) {
          const e = Math.min(b0 + 256, Math.ceil(hi / BLOCK)), firsts = await this.base.firstOf(b0, e);
          for (let k = 0; k < firsts.length; k++) {
            const idx = (b0 + k) * BLOCK, m = applyFx(this.sx ? remapMeasure(firsts[k], this.sx) : firsts[k], this.bfx.get(idx)), v = val(m);
            if (v === undefined || same(v, V0)) this._fx(idx, attr, V1, sub); else return;
          }
          b0 = e;
        }
      }
    }
  }
  _fx(idx, attr, v, sub) { const fx = { ...(this.bfx.get(idx) || {}) }; if (sub === undefined) fx[attr] = v; else fx[attr] = { ...(fx[attr] || {}), [sub]: v }; this.bfx.set(idx, fx); this.bfxVer++; this.rev++; }
  // state (ts, ks, tmp, clefs) at logical position i; needs measures kfPos(i)..i resident
  stateAt(i) { const k = kfPos(this.pieces, this.starts, i), ms = []; for (let x = k; x <= i; x++) ms.push(this.at(x)); const r = resolveStates(ms, this.staves); return r[r.length - 1]; }
  stateRange(i) { return [kfPos(this.pieces, this.starts, i), i + 1]; }
  residentCount() { let n = 0; for (const p of this.pieces) if (p.ms) n += p.ms.length; return n; }
}
// Array-like read access (index, length, slice, forEach, map) for code that wants `measures[i]`.
function makeList(st) {
  const arr = { length: 0 };
  return new Proxy(arr, {
    get(_, k) {
      if (k === 'length') return st.count;
      if (typeof k === 'string' && /^\d+$/.test(k)) return st.at(+k);
      if (k === 'slice') return (a = 0, b = st.count) => { const o = []; for (let i = a; i < Math.min(b, st.count); i++) o.push(st.at(i)); return o; };
      if (k === 'forEach') return f => { for (let i = 0; i < st.count; i++) f(st.at(i), i); };
      if (k === 'map') return f => { const o = []; for (let i = 0; i < st.count; i++) o.push(f(st.at(i), i)); return o; };
      if (k === 'push') return (...x) => { st.splice(st.count, 0, x); return st.count; };
      if (k === Symbol.iterator) return function* () { for (let i = 0; i < st.count; i++) yield st.at(i); };
      return undefined;
    },
    set(_, k, v) { if (typeof k === 'string' && /^\d+$/.test(k)) { st.touch(+k); const pi = locate(st.pieces, st.starts, +k); st.pieces[pi].ms[+k - st.starts[pi]] = v; return true; } return true; },
  });
}
