// Typed bar lines for ScoreEditor (mixin installed by score-editor.mjs). Editor only: nothing here is loaded by the playback sheet. MIT.
// NoteWorthy-style bars: while typing, nothing makes a bar by itself. A bar is as long as what is typed in it (its `act` is kept up to date after every edit:
// none when it equals the time signature, otherwise [n,d]); the | key ends the bar (endBar), Backspace at the start of a bar removes the bar line (mergeBarBack),
// and "Fix bar lines" (fixBars) re-bars a range by the time signature (NoteWorthy "Audit Bar Lines"). Mode: ed.input.bars = 'typed' (default) | 'auto' (the old rule:
// the cursor moves on when a bar is full, notes over the bar line are split and tied). hdr.bars === 'manual' (bar lines as free objects) is a separate mode and is left alone.
import { evTicks, voiceTicks, capacity, newMeasure, splitLength, beatTicks, WHOLE } from './score-model.mjs?v=ea6c3712';
import { readStream, writeStream } from './score-edit-tools.mjs?v=f0de28be';

const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const rests = (ticks, pos, beat) => splitLength(ticks, pos, beat).map(r => ({ k: 'r', d: r.d, ...(r.dt ? { dt: r.dt } : {}) }));
// bar fields that can be dropped silently when a bar line is removed (layout hints, bookkeeping); every other field of the removed bar must be empty or equal to what the bar before has
const DROPPABLE = new Set(['m', 'v', 'act', 'kf', 'nadj', 'sb', 'pb', 'mmb', 'mst', 'bar', 'rep', 'ts', 'ks', 'tmp', 'cl']);
export const MAX_FIX_BARS = 4000;   // streamed (huge) scores: Fix bar lines works on a selection of at most this many bars

// the smallest [n,d] (d = 1,2,4 ... 64) whose length is `ticks`; null when none is exact (tuplets): the nearest 64th is used then
export function actOf(ticks) {
  for (const d of [1, 2, 4, 8, 16, 32, 64]) { const n = ticks * d / WHOLE; if (Number.isInteger(n) && n > 0) return [n, d]; }
  return [Math.max(1, Math.round(ticks * 64 / WHOLE)), 64];
}

export function installBars(ScoreEditor) {
  const P = ScoreEditor.prototype;
  P._typed = function () { return this.hdr.bars !== 'manual' && this.input.bars !== 'auto'; };
  P.notice = function (msg) { this.lastNotice = msg; this.onNotice?.(msg); };
  // length of a bar = the longest voice over all staves (0 for an empty bar)
  P._barLen = function (m) { let mx = 0; for (const sv of this.M(m).v) for (const v of sv) mx = Math.max(mx, voiceTicks(v)); return mx; };
  P._barCap = function (m) { return capacity(this.state(m).ts); };
  // 'ok' | 'long' | 'short' compared with the time signature (empty bars and pickup bars are always ok)
  P.barFit = function (m) { if (!this.store.has(m)) return 'ok'; const M = this.M(m); if (M.pick) return 'ok'; const len = this._barLen(m); if (!len) return 'ok'; const cap = this._barCap(m); return len > cap ? 'long' : len < cap ? 'short' : 'ok'; };
  // after an edit in typed mode: the touched bars get the length of their content
  P._syncActs = function (tx) {
    if (!tx || !tx.bars || !this._typed()) return;
    for (const [i, pre] of tx.bars) {
      if (!this.store.has(i)) continue; const M = this.store.at(i); if (!M || M.pick) continue;
      if (pre !== null && pre === JSON.stringify(M.v)) continue;   // only bar attributes changed: an act set in Measure properties stays
      const len = this._barLen(i); if (!len) continue;
      const cap = capacity(this.state(i).ts);
      if (len === cap) { if (M.act) delete M.act; } else { const a = actOf(len); if (!M.act || M.act[0] !== a[0] || M.act[1] !== a[1]) M.act = a; }
    }
  };
  // ---------------- the | key
  // returns 'next' (cursor moved on), 'new' (a bar was added at the end), 'split' (the bar was cut at the cursor) or false
  P.endBar = function () {
    const c = this.cur; if (this.hdr.bars === 'manual' || !this.store.has(c.m)) return false;
    const len = this._barLen(c.m), t = this.tickOf(c.m, c.s, c.v, c.i), vv = this.voice();
    if (c.i >= vv.length && t >= len) {
      if (c.m + 1 < this.count) { this.setCursor(c.m + 1, c.s, c.v, 0); return 'next'; }
      this.edit([], () => { this.splice(this.count, 0, [newMeasure(this.count, this.staves.length)]); this.cur = { m: c.m + 1, s: c.s, v: c.v, i: 0 }; });
      return 'new';
    }
    this.edit([c.m], () => {
      const M0 = this.M(c.m), nm = newMeasure(c.m + 1, this.staves.length), beat = beatTicks(this.state(c.m).ts);
      M0.v.forEach((sv, s) => sv.forEach((v, vi) => {
        let k = v.length;
        if (s === c.s && vi === c.v) k = Math.min(c.i, v.length);
        else {
          let pos = 0;
          for (let i = 0; i < v.length; i++) {
            const l = evTicks(v[i]);
            if (pos >= t) { k = i; break; }
            if (l > 0 && pos < t && pos + l > t) { const sp = this._splitAt(v, i, t - pos, beat); if (sp) { v.splice(i, 1, ...sp.parts); k = i + sp.nA; } else k = i + 1; break; }
            pos += l;
          }
        }
        const tail = v.splice(k); for (const e of tail) if (e.k === 'o' && e.t === 'tempo' && e.at !== undefined) { e.at -= t; if (e.at <= 0) delete e.at; }
        while (nm.v[s].length <= vi) nm.v[s].push([]); nm.v[s][vi] = tail;
      }));
      for (const key of ['bar', 'rep']) if (M0[key] !== undefined) { nm[key] = M0[key]; delete M0[key]; }   // the right bar line stays at the end of the music
      this.splice(c.m + 1, 0, [nm]); this.cur = { m: c.m + 1, s: c.s, v: c.v, i: 0 };
    });
    return 'split';
  };
  // ---------------- Backspace at the start of a bar: take the bar line away
  P.canMergeBar = function (m) {
    if (!(m > 0) || !this.store.has(m) || !this.store.has(m - 1)) return { ok: false, why: 'Nothing to join here.' };
    const B = this.M(m), a = this.state(m - 1), b = this.state(m);
    for (const k of Object.keys(B)) if (!DROPPABLE.has(k)) {
      const n = { rs: 'a repeat start', end: 'an ending (volta)', pick: 'a pickup bar', nocnt: 'its own numbering', mno: 'its own numbering' }[k] || 'its own settings';
      return { ok: false, why: 'Bar ' + (m + 1) + ' has ' + n + ', so the bar line before it stays. Remove that first, then try again.' };
    }
    if (B.ka || !eq(a.ts, b.ts)) return { ok: false, why: 'Bar ' + (m + 1) + ' changes the time signature, so the bar line before it stays.' };
    if (a.ks !== b.ks) return { ok: false, why: 'Bar ' + (m + 1) + ' changes the key, so the bar line before it stays.' };
    if (a.tmp !== b.tmp) return { ok: false, why: 'Bar ' + (m + 1) + ' changes the tempo, so the bar line before it stays.' };
    if (a.clefs.some((c, i) => c !== b.clefs[i])) return { ok: false, why: 'Bar ' + (m + 1) + ' changes a clef, so the bar line before it stays.' };
    return { ok: true };
  };
  P.mergeBarBack = function (m = this.cur.m) {
    const chk = this.canMergeBar(m); if (!chk.ok) return chk;
    this.edit([m - 1], () => {   // bar m is not touched first: it is removed below, and history must only refer to bars that still exist
      const A = this.M(m - 1), B = this.M(m), lenA = this._barLen(m - 1), beat = beatTicks(this.state(m - 1).ts); let at = null;
      const nS = Math.max(A.v.length, B.v.length);
      for (let s = 0; s < nS; s++) {
        const nV = Math.max(A.v[s]?.length || 0, B.v[s]?.length || 0);
        for (let vi = 0; vi < nV; vi++) {
          while (A.v[s].length <= vi) A.v[s].push([]); const a = A.v[s][vi], b = B.v[s]?.[vi] || [];
          if (!b.length) { if (s === this.cur.s && vi === this.cur.v) at = a.length; continue; }
          const ta = voiceTicks(a); if (ta < lenA) a.push(...rests(lenA - ta, ta, beat));
          if (s === this.cur.s && vi === this.cur.v) at = a.length;
          a.push(...b.map(e => (e.k === 'o' && e.t === 'tempo' && e.at !== undefined ? { ...e, at: e.at + lenA } : e)));
        }
      }
      for (const key of ['bar', 'rep']) { if (B[key] !== undefined) A[key] = B[key]; else delete A[key]; }
      this.splice(m, 1, []);
      this.cur = { m: m - 1, s: this.cur.s, v: this.cur.v, i: Math.min(at ?? 0, (this.M(m - 1).v[this.cur.s]?.[this.cur.v] || []).length) };
    });
    return { ok: true };
  };
  // ---------------- a selected bar line (click it, then Delete). barSel = the bar whose right-hand line it is; -1 = the line that opens the score.
  // Clicking only selects (nothing changes); the join itself is mergeBarBack, so the safety refusals are the same as for Backspace.
  P.selectBarLine = function (m) { if (!(m >= -1 && m < this.count)) return false; this.sel.clear(); this.barSel = m; this._fire(); return true; };
  // { ok:true } when the bar line after bar m can go, otherwise { ok:false, why } in plain words
  P.canDeleteBarLine = function (m) {
    if (m < 0) return { ok: false, why: 'This bar line starts the score, so it stays.' };
    if (m >= this.count - 1) return { ok: false, why: 'This is the final bar line, so it stays. You can delete the bar itself instead.' };
    if (this.hdr.bars === 'manual' || !this._typed()) return { ok: false, why: 'Bar lines follow the time signature right now. To remove one, switch the Bar lines setting to Typed first, then select it again and press Delete.' };
    if (!this.store.has(m) || !this.store.has(m + 1)) return { ok: false, why: 'That part of the score is still loading. Please try again in a moment.' };
    const A = this.M(m);   // the line to remove belongs to bar m: a repeat or a special style on it would be lost silently by the join
    if (A.rep) return { ok: false, why: 'This bar line ends a repeat, so it stays. Take the repeat away first (right-click the bar line, then Properties), then try again.' };
    if (A.bar) return { ok: false, why: 'This is a ' + A.bar + ' bar line, so it stays. Change it to a plain bar line first (right-click it, then Properties), then try again.' };
    if (A.end || A.endt) return { ok: false, why: 'This bar line closes an ending (volta), so it stays. Remove the ending first, then try again.' };
    return this.canMergeBar(m + 1);
  };
  P.deleteBarLine = function (m = this.barSel) {
    if (m === null || m === undefined) return { ok: false, why: 'Select a bar line first.' };
    const chk = this.canDeleteBarLine(m); if (!chk.ok) { this.notice(chk.why); return chk; }
    const c = this.cur; this.cur = { m: m + 1, s: c.s, v: c.v, i: 0 };   // mergeBarBack keeps the cursor on the same staff and voice
    const r = this.mergeBarBack(m + 1); if (!r.ok) { this.cur = c; this.notice(r.why); return r; }
    this.barSel = null; this.notice('Bar line deleted: bars ' + (m + 1) + ' and ' + (m + 2) + ' are now one bar. Ctrl+Z brings it back.'); this._fire(); return r;
  };
  const ds = P.deleteSelection;
  P.deleteSelection = function () {
    if (this.barSel !== null && this.barSel !== undefined && !this.sel.size) return this.deleteBarLine(this.barSel);
    if (this._typed() && (!this._refs().length || this.isSoft()) && this.cur.i === 0 && this.cur.m > 0) { const r = this.mergeBarBack(this.cur.m); if (!r.ok) this.notice(r.why); return r; }
    return ds.call(this);
  };
  // ---------------- Fix bar lines (NoteWorthy "Audit Bar Lines"): re-bar a range by the time signature, tying notes over the bar lines
  // a, b = bar range; without them the selection, or the whole score. Sections with a different time signature are fixed one by one.
  P.fixBars = function (a = null, b = null) {
    if (this.hdr.bars === 'manual') return { ok: false, reason: 'manualbars' };
    const refs = this.isSoft() ? [] : this.selected(); let m1 = 0, m2 = this.count - 1;
    if (a !== null) { m1 = a; m2 = b ?? a; } else if (refs.length) { m1 = Math.min(...refs.map(r => r[0])); m2 = Math.max(...refs.map(r => r[0])); }
    else if (this.store.huge) return { ok: false, reason: 'huge' };
    if (this.store.huge && m2 - m1 + 1 > MAX_FIX_BARS) return { ok: false, reason: 'huge' };
    for (let m = m1; m <= m2; m++) if (!this.store.has(m)) return { ok: false, reason: 'notloaded' };
    const secs = []; let st = m1;
    for (let m = m1 + 1; m <= m2; m++) if (this.M(m).ts && !eq(this.M(m).ts, this.state(m - 1).ts)) { secs.push([st, m - 1]); st = m; }
    secs.push([st, m2]);
    let changed = false;
    this.edit([], () => {
      for (let k = secs.length - 1; k >= 0; k--) {
        let [s1, s2] = secs[k]; if (this.M(s1).pick) s1++; if (s1 > s2) continue;
        const cap = this._barCap(s1), n0 = s2 - s1 + 1, beat = beatTicks(this.state(s1).ts), starts = [], lens = []; let tot = 0;
        for (let m = s1; m <= s2; m++) { const l = this._barLen(m) || capacity(this.M(m).act || this.state(m).ts); starts.push(tot); lens.push(l); tot += l; }
        const L = { m1: s1, m2: s2, starts, lens, total: tot, beat };
        const nb = Math.max(1, Math.ceil(tot / cap)), nv = this.staves.map((_, s) => { let x = 1; for (let m = s1; m <= s2; m++) x = Math.max(x, this.M(m).v[s]?.length || 0); return x; });
        const streams = []; this.staves.forEach((_, s) => { for (let v = 0; v < nv[s]; v++) streams.push([s, v, readStream(this, L, s, v)]); });
        if (nb > n0) { const add = []; for (let j = n0; j < nb; j++) add.push(newMeasure(s1 + j, this.staves.length)); this.splice(s2 + 1, 0, add); }
        const L2 = { m1: s1, m2: s1 + nb - 1, starts: Array.from({ length: nb }, (_, j) => j * cap), lens: Array.from({ length: nb }, () => cap), total: nb * cap, beat };
        for (const [s, v, items] of streams) writeStream(this, L2, s, v, items);
        let r0 = n0; while (r0 - 1 >= nb && Object.keys(this.M(s1 + r0 - 1)).every(k => k === 'm' || k === 'v' || k === 'act' || k === 'kf' || k === 'nadj')) r0--;   // trailing bars that are only left-overs (no key, repeat ... of their own) are removed
        for (let j = nb; j < r0; j++) { const M = this.touch(s1 + j); for (const sv of M.v) for (const v of sv) v.length = 0; delete M.act; }
        if (!this._typed()) for (let j = 0; j < Math.min(nb, n0); j++) { const M = this.touch(s1 + j); delete M.act; }
        for (let j = n0 - 1; j >= r0 && this.count > 1; j--) this.splice(s1 + j, 1, []);
        changed = true;
      }
      const c = this.cur; c.m = Math.min(c.m, this.count - 1); c.i = Math.min(c.i, (this.voice(c.m, c.s, c.v) || []).length);
    });
    return { ok: true, changed };
  };
}
