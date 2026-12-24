// Score editing operations (no DOM): cursor, selection, entry, generic event/property editing, spans, voices, measures, staves,
// clipboard and bounded undo/redo that works on any kind of data. Works on a ScoreStore, so scores of any size can be edited
// (only the measures around the cursor and the ones the user changed are held in memory). MIT.
import { STEPS, parsePitch, pitchStr, midiOf, diaOf, evTicks, voiceTicks, capacity, keyAlters, newMeasure, defaultStaff, cloneJSON, emptyScore, spellMidi, splitLength, measureLen, resolveStates, KINDS, ARTICS, HEADS, TPQ, WHOLE, beatTicks } from './score-model.mjs?v=ea6c3712';
import { ScoreStore, kfPos, nres } from './score-store.mjs?v=5e294033';
import { refreshNumbering } from './score-measure-props.mjs?v=e945bacb';
import { installAccEdit } from './score-editor-acc.mjs?v=d9754157';
import { installCtlEdit } from './score-editor-ctl.mjs?v=1cd7195c';
import { installObjEdit } from './score-editor-obj.mjs?v=3db13695';
import { installGraceEdit } from './score-editor-grace.mjs?v=ba422cff';
import { installOrnEdit } from './score-editor-orn.mjs?v=92ba97d7';
import { installEntry } from './score-editor-entry.mjs?v=023eb683';
import { installBars } from './score-editor-bars.mjs';
import { semisOf, centsOf, pitchWith, needsQa } from './score-accidentals.mjs?v=d8381332';

export const MAX_EDIT_MEASURES = Infinity;       // kept for older callers: there is no size limit any more
const HIST_MAX = 150, HIST_BYTES = 24e6;
const pitchOf = (step, alter, oct) => STEPS[step] + ['bb', 'b', '', '#', 'x'][alter + 2] + oct;
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const isNote = e => e && (e.k === 'n' || e.k === 'c');
const hasDur = e => e && (e.k === 'n' || e.k === 'c' || e.k === 'r');
export const DEFAULT_DRUMS = [
  { midi: 36, name: 'Bass drum', key: 'a' }, { midi: 38, name: 'Snare', key: 's' }, { midi: 42, name: 'Hi-hat (closed)', key: 'd', head: 'x' }, { midi: 46, name: 'Hi-hat (open)', key: 'f', head: 'x' },
  { midi: 49, name: 'Crash', key: 'g', head: 'x' }, { midi: 51, name: 'Ride', key: 'h', head: 'x' }, { midi: 48, name: 'Tom 1', key: 'j' }, { midi: 45, name: 'Tom 2', key: 'k' }, { midi: 41, name: 'Floor tom', key: 'l' }, { midi: 39, name: 'Clap', key: ';' },
];
export const DEFAULT_TUNING = ['E2', 'A2', 'D3', 'G3', 'B3', 'E4'];

export class ScoreEditor {
  constructor(src) {
    this.store = src && src.pieces && src.describe ? src : new ScoreStore(src ? { hdr: src.hdr, staves: src.staves, measures: src.measures } : (() => { const s = emptyScore(); return { hdr: s.hdr, staves: s.staves, measures: s.measures }; })());
    this.cur = { m: 0, s: 0, v: 0, i: 0 }; this.sel = new Set();
    this.input = { d: 4, dt: 0, rest: false, alter: null, overwrite: false, tp: null, oct: null, advance: true, bars: 'typed' };
    this._keepTo = this.store.count - 1; this._pendMin = Infinity; this._autoMk = false;
    this.clip = []; this.undoS = []; this.redoS = []; this.bytes = 0; this.dirty = false; this.onChange = null; this._tx = null; this.lastErr = null;
  }
  get sc() { return { hdr: this.store.hdr, staves: this.store.staves, measures: this.store.measures }; }
  get hdr() { return this.store.hdr; } get staves() { return this.store.staves; } get measures() { return this.store.measures; } get count() { return this.store.count; }
  M(i) { return this.store.at(i); }
  voice(m = this.cur.m, s = this.cur.s, v = this.cur.v) { const ms = this.store.at(m); if (!ms) return null; const sv = ms.v[s]; if (!sv) return null; if (sv.length <= v) { if (!this._tx) return []; while (sv.length <= v) sv.push([]); } return sv[v]; }
  state(m) { return this.store.stateAt(m); }
  // Load what the next operations need (state keyframe .. cursor + a window). Cheap for small scores.
  async focus(m = this.cur.m, a = m, b = m + 1) {
    const st = this.store; if (!st.base) return; m = Math.max(0, Math.min(st.count - 1, m));
    const k = kfPos(st.pieces, st.starts, m), lo = Math.max(0, Math.min(k, a - 2)), hi = Math.min(st.count, Math.max(m + 72, b + 2));
    await st.ensure(lo, hi); st.compact(Math.min(lo, k), hi);
  }
  // ---------------- history. Entries hold, per changed measure, the JSON of its previous content (diffs, bounded by HIST_BYTES).
  _begin(meta, bfx) { return { ops: [], cur: { ...this.cur }, meta: meta ? JSON.stringify({ hdr: this.store.hdr, staves: this.store.staves, sx: this.store.sx }) : null, bfx: bfx ? JSON.stringify([...this.store.bfx]) : null, touched: new Set() }; }
  touch(i) {
    const tx = this._tx; const m = this.store.at(i);
    if (tx && tx.bars && tx.bars.get(i) === null) { this.store.touch(i); return m; }   // a bar inserted by this very step: its insertion already undoes it (and history must not point at a bar that is created later in the same step)
    if (tx && !tx.touched.has(i)) { tx.ops.push({ at: i, del: [JSON.stringify(m)], ins: 1 }); tx.touched.add(i); }
    if (tx && m) { const b = tx.bars ||= new Map(); if (!b.has(i)) b.set(i, JSON.stringify(m.v)); }   // typed bar lines: which bars to re-measure after the edit (index -> its voices before the edit)
    this.store.touch(i); return m;
  }
  splice(at, del, ins = []) {
    const tx = this._tx, removed = []; for (let k = 0; k < del; k++) removed.push(JSON.stringify(this.store.at(at + k)));
    if (!this._autoMk) { const n = ins.length - del; if (n > 0) this._keepTo = Math.max(this._keepTo >= at ? this._keepTo + n : this._keepTo, at + ins.length - 1); else if (n < 0 && this._keepTo >= at) this._keepTo = Math.max(at - 1, this._keepTo + n); }   // bars added or removed by the user are never trimmed away
    this.store.splice(at, del, ins); if (tx) { tx.ops.push({ at, del: removed, ins: ins.length }); tx.touched = new Set(); if (tx.bars) { const nb = new Map(); for (const [k, v] of tx.bars) { if (k < at) nb.set(k, v); else if (k >= at + del) nb.set(k + ins.length - del, v); } tx.bars = nb; } if (ins.length) { const b = tx.bars ||= new Map(); for (let k = 0; k < ins.length; k++) b.set(at + k, null); } }
  }
  _size(e) { let n = (e.meta?.length || 0) + (e.bfx?.length || 0); for (const o of e.ops) for (const t of o.del) n += t.length; return n; }
  _commit(tx) {
    if (!tx.ops.length && !tx.meta && !tx.bfx) return;
    this.undoS.push(tx); this.bytes += this._size(tx); this.redoS.length = 0;
    while (this.undoS.length > HIST_MAX || (this.bytes > HIST_BYTES && this.undoS.length > 1)) this.bytes -= this._size(this.undoS.shift());
    this.dirty = true; this.sel.clear(); this.barSel = null; this.store.rev++;
  }
  // Run `fn` as one undoable step. `touch` = measure indexes that fn will change (snapshotted first); fn may call this.touch/splice itself.
  edit(touch, fn, o = {}) {
    if (this._tx) { for (const i of touch || []) this.touch(i); fn(); return; }
    const tx = this._tx = this._begin(o.meta, o.bfx);
    try { for (const i of touch || []) this.touch(i); fn(); this._syncActs(tx); this._renum(tx); this._syncMt(tx); }
    catch (e) { this._tx = null; this._undoOps(tx); this.cur = tx.cur; if (tx.meta) this._restoreMeta(tx.meta); if (tx.bfx) this._restoreBfx(tx.bfx); throw e; }
    this._tx = null; this._commit(tx); this._runPost(); this._fire();
  }
  async editAsync(touch, fn, o = {}) {
    const tx = this._tx = this._begin(o.meta, o.bfx);
    try { for (const i of touch || []) this.touch(i); await fn(); this._syncActs(tx); this._renum(tx); this._syncMt(tx); }
    catch (e) { this._tx = null; this._undoOps(tx); this.cur = tx.cur; if (tx.meta) this._restoreMeta(tx.meta); if (tx.bfx) this._restoreBfx(tx.bfx); throw e; }
    this._tx = null; this._commit(tx); this._runPost(); this._fire();
  }
  // bars inserted / removed / pasted: the keyframes' measure-number shift (nadj) is stale -> refresh it (not for streamed huge files: their save re-derives nadj)
  _renum(tx) { if (!this.store.huge && tx.ops.some(o => o.ins !== o.del.length)) refreshNumbering(this); }
  _fire() { if (!this._tx) this.trimTail(false); this.onChange?.(); }
  _restoreMeta(t) { const o = JSON.parse(t), h = this.store.hdr; for (const k of Object.keys(h)) delete h[k]; Object.assign(h, o.hdr); if (o.sx !== undefined && (o.sx || this.store.sx)) { this.store.sx = o.sx; this.store.xf = !!o.sx; if (this._keep) this.store.dropDirty(this._keep); this.store.compact(0, 0); } this.store.staves.splice(0, this.store.staves.length, ...o.staves); this.store.rev++; this.store.bfxVer++; }
  _restoreBfx(t) { this.store.bfx = new Map(JSON.parse(t)); this.store.bfxVer++; this.store.rev++; }
  // apply the ops of an entry in reverse; returns the entry that undoes it
  _undoOps(e) {
    const inv = { ops: [], cur: { ...this.cur }, meta: null, bfx: null, touched: new Set() };
    for (const op of e.ops.slice().reverse()) {
      const now = []; for (let k = 0; k < op.ins; k++) now.push(JSON.stringify(this.store.at(op.at + k)));
      const back = op.del.map(t => JSON.parse(t));
      if (op.ins === op.del.length) for (let k = 0; k < back.length; k++) this.store.put(op.at + k, back[k]); else this.store.splice(op.at, op.ins, back);
      inv.ops.push({ at: op.at, del: now, ins: op.del.length });
    }
    return inv;
  }
  _revert(from, to) {
    const pk = from[from.length - 1]; if (pk) for (const op of pk.ops) for (let k = 0; k < op.ins; k++) if (!this.store.has(op.at + k)) throw nres(op.at + k); // history may refer to measures that were forgotten: ask the caller to load them first
    const e = from.pop(); if (!e) return false;
    const inv = this._undoOps(e); this._keep = e.meta ? new Set(e.ops.map(o => o.at)) : null; inv.meta = e.meta ? JSON.stringify({ hdr: this.store.hdr, staves: this.store.staves, sx: this.store.sx }) : null; inv.bfx = e.bfx ? JSON.stringify([...this.store.bfx]) : null;
    if (e.meta) this._restoreMeta(e.meta); if (e.bfx) this._restoreBfx(e.bfx);
    if (from === this.undoS) this.bytes -= this._size(e); to.push(inv); if (to === this.undoS) this.bytes += this._size(inv);   // only undo entries are counted in this.bytes (redo entries never were)
    this.cur = { ...e.cur }; this.sel.clear(); this.barSel = null; this.dirty = true; this.store.rev++; this._fire(); return true;
  }
  undo() { return this._revert(this.undoS, this.redoS); }
  redo() { return this._revert(this.redoS, this.undoS); }
  // ---------------- cursor
  moveCursor(dx) {
    const c = this.cur; const v = this.voice();
    if (dx > 0) { if (c.i < v.length) c.i++; else if (c.m + 1 < this.count) { c.m++; c.i = 0; } }
    else { if (c.i > 0) c.i--; else if (c.m > 0) { c.m--; c.i = this.voice().length; } }
    this._fire();
  }
  setCursor(m, s, v, i) { this.barSel = null; this.cur = { m: Math.max(0, Math.min(this.count - 1, m)), s: Math.max(0, Math.min(this.staves.length - 1, s)), v: Math.max(0, Math.min(7, v | 0)), i: i | 0 }; if (this.store.has(this.cur.m)) { const vv = this.voice(); this.cur.i = Math.min(this.cur.i, vv.length); } this._fire(); }
  // ---------------- selection
  keyOf(m, s, v, i) { return m + ':' + s + ':' + v + ':' + i; }
  select(keys, add) { this.barSel = null; if (!add) this.sel.clear(); for (const k of keys) { if (add && this.sel.has(k)) this.sel.delete(k); else this.sel.add(k); } this._fire(); }
  selected() { return [...this.sel].map(k => k.split(':').map(Number)).sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2] || a[3] - b[3]); }
  selectAllInStaff() { const keys = []; const { s, v } = this.cur; const lo = Math.max(0, this.cur.m - 64), hi = Math.min(this.count, this.cur.m + 64); for (let mi = lo; mi < hi; mi++) { if (!this.store.has(mi)) continue; (this.M(mi).v[s]?.[v] || []).forEach((e, i) => keys.push(this.keyOf(mi, s, v, i))); } this.select(keys); }
  // selection from a list of hit records {m,s,v,i} (rubber band)
  selectHits(hits, add) { this.select(hits.map(h => this.keyOf(h.m, h.s, h.v, h.i)), false); if (add) { /* union handled by caller passing prior keys */ } }
  eventAt(r) { return this.M(r[0]).v[r[1]]?.[r[2]]?.[r[3]]; }
  // ---------------- entry
  nearestOctave(step) {
    const c = this.cur, st = this.state(c.m), clef = st.clefs[c.s]; let ref = { g: 4 * 7 + 2, f: 2 * 7 + 4, c: 3 * 7 + 5, t: 3 * 7 + 3, p: 4 * 7 + 2 }[clef[0]] ?? 30;
    outer: for (let mi = c.m, i = c.i - 1; mi >= 0 && mi > c.m - 6; mi--, i = (this.store.has(mi) ? (this.M(mi).v[c.s]?.[c.v]?.length ?? 0) : 0) - 1) {
      const vv = this.store.has(mi) ? (this.M(mi).v[c.s]?.[c.v] || []) : [];
      for (; i >= 0; i--) { const e = vv[i]; const ps = e?.k === 'n' ? [e.p] : e?.k === 'c' ? e.p : null; if (ps) { ref = diaOf(parsePitch(ps[ps.length - 1])); break outer; } }
    }
    let best = 4, bd = 1e9; for (let o = 0; o <= 8; o++) { const d = Math.abs(o * 7 + step - ref); if (d < bd) { bd = d; best = o; } }
    return best;
  }
  _newEvent(base) { const e = { ...base, d: this.input.d }; if (this.input.dt) e.dt = this.input.dt; if (this.input.tp) e.tp = this.input.tp.slice(); return e; }
  // Insert a new event at the cursor (overwrite mode replaces what is there, keeping the bar length by adding rests).
  _put(e) {
    const c = this.cur, v = this.voice();
    if (this.input.overwrite && hasDur(e)) {
      const need = evTicks(e); let got = 0, k = c.i; const drop = [];
      while (got < need && k < v.length) { const t = evTicks(v[k]); if (t > 0 && !v[k].gr) { got += t; drop.push(k); } k++; }
      for (let x = drop.length - 1; x >= 0; x--) v.splice(drop[x], 1);
      v.splice(c.i, 0, e);
      if (got > need) { let pos = this.tickOf(c.m, c.s, c.v, c.i) + need; const beat = beatTicks(this.state(c.m).ts); const rests = splitLength(got - need, pos, beat).map(r => ({ k: 'r', d: r.d, ...(r.dt ? { dt: r.dt } : {}) })); v.splice(c.i + 1, 0, ...rests); }
    } else v.splice(c.i, 0, e);
    c.i++; this._reflow(c); this._ent = { m: c.m, s: c.s, v: c.v, i: c.i - 1 }; this._autoAdvance(c);
  }
  tickOf(m, s, v, i) { let t = 0; const vv = this.M(m).v[s]?.[v] || []; for (let k = 0; k < Math.min(i, vv.length); k++) t += evTicks(vv[k]); return t; }
  enterPitch(ps, addToChord = false, qa = null) {
    const c = this.cur; let midi = midiOf(parsePitch(ps));
    this.lastMt = qa === null ? null : { semi: semisOf(qa) - parsePitch(ps).alter, cents: centsOf(qa) };   // for the key-press preview (pitch bend)
    if (addToChord && c.i === 0 && c.m > 0 && this.store.has(c.m - 1)) { const pv = this.M(c.m - 1).v[c.s]?.[c.v] || []; if (pv.length && isNote(pv[pv.length - 1])) { c.m--; c.i = pv.length; } }   // the bar just filled up: the chord note goes on the last note of the previous bar
    const m0 = c.m;
    this.edit([m0, Math.min(this.count - 1, m0 + 1)], () => {
      this._ent = null; const v = this.voice(), staff = this.staves[c.s];
      if (addToChord && c.i > 0 && isNote(v[c.i - 1])) {
        this._addHead(v[c.i - 1], ps, qa === null ? 2 * parsePitch(ps).alter : qa);   // keeps heads sorted, per-head data aligned, quarter-tone stem rule
        this._ent = { m: c.m, s: c.s, v: c.v, i: c.i - 1 }; this._autoAdvance(c);
      } else { void staff; this._put(this._newEvent({ k: 'n', p: ps, ...(qa !== null && needsQa(qa) ? { qa } : {}) })); }
      this._entered();
    });
    this.input.alter = null; this.input.qa = null; this.input.oct = null; return midi;
  }
  enterNote(letter, addToChord = false, octOverride = null) {
    const step = STEPS.indexOf(letter.toUpperCase()); if (step < 0) return null;
    const c = this.cur, st = this.state(c.m), inKey = keyAlters(st.ks)[step], alter = this.input.alter ?? inKey, oct = octOverride ?? this.input.oct ?? this.nearestOctave(step);
    const qa = this.input.qa ?? null;   // exact quarter-tone alteration chosen in the accidental palette (null = key signature / semitone input)
    if (qa !== null) { const r = this.enterPitch(pitchWith(step, oct, qa), addToChord, qa); return r; }
    return this.enterPitch(pitchOf(step, alter, oct), addToChord);
  }
  // From a keyboard / MIDI note number (sounding pitch); spelled for the key, staff transposition removed.
  enterMidi(n, addToChord = false) {
    const c = this.cur, st = this.state(c.m), tr = this.staves[c.s].trans || 0;
    const sp = spellMidi(n - tr, st.ks); return this.enterPitch(pitchOf(sp.step, sp.alter, sp.oct), addToChord);
  }
  // "c#4", "Eb3", "g" (octave guessed), "r" for a rest. Returns false when the text is not a note.
  enterName(txt, addToChord = false) {
    const t = txt.trim(); if (/^r(est)?$/i.test(t)) { this.enterRest(); return true; }
    const m = /^([a-gA-G])(##|x|#|bb|b|n)?(-?\d)?$/.exec(t); if (!m) return false;
    const step = STEPS.indexOf(m[1].toUpperCase()), alt = m[2] ? ({ '#': 1, '##': 2, x: 2, b: -1, bb: -2, n: 0 })[m[2]] : this.state(this.cur.m).ks ? keyAlters(this.state(this.cur.m).ks)[step] : 0;
    this.enterPitch(pitchOf(step, alt, m[3] !== undefined ? +m[3] : this.nearestOctave(step)), addToChord); return true;
  }
  drumMap(s = this.cur.s) { const m = this.staves[s].perc?.map; if (m && Object.keys(m).length) return Object.entries(m).map(([p, o]) => ({ p, midi: o.midi, name: o.name || p, head: o.head })); return DEFAULT_DRUMS.map(d => { const q = spellMidi(d.midi, 0); return { p: pitchOf(q.step, q.alter, q.oct), midi: d.midi, name: d.name, head: d.head, key: d.key }; }); }
  enterDrum(midi, addToChord = false) {
    const d = this.drumMap().find(x => x.midi === midi); if (!d) return false;
    this.enterPitch(d.p, addToChord); if (d.head && d.head !== 'normal') this.edit([this.cur.m], () => { const v = this.voice(), e = v[this.cur.i - 1]; if (e?.k === 'n') e.hd = d.head; }); return true;
  }
  tuning(s = this.cur.s) { return this.staves[s].tab?.strings || DEFAULT_TUNING; }
  // fret entry: `str` 1 = highest string. Stores fret/str on the note; the pitch follows the tuning and capo.
  enterFret(str, fret, addToChord = false) {
    const tun = this.tuning(), idx = tun.length - str; if (idx < 0 || idx >= tun.length) return null;
    const n = midiOf(parsePitch(tun[idx])) + (this.staves[this.cur.s].tab?.capo || 0) + fret, st = this.state(this.cur.m), sp = spellMidi(n, st.ks), ps = pitchOf(sp.step, sp.alter, sp.oct);
    this.enterPitch(ps, addToChord);
    this.edit([this.cur.m], () => { const e = this.voice()[this.cur.i - 1]; if (e?.k === 'n') { e.fret = fret; e.str = str; } else if (e?.k === 'c') { const q = e.p.indexOf(ps); e.nd ||= e.p.map(() => ({})); while (e.nd.length < e.p.length) e.nd.push({}); if (q >= 0) Object.assign(e.nd[q], { fret, str }); } });
    return n;
  }
  enterRest() { this.edit([this.cur.m, Math.min(this.count - 1, this.cur.m + 1)], () => { this._ent = null; this._put(this._newEvent({ k: 'r' })); this._entered(); }); }
  // hands-free helpers
  tieLast() { const c = this.cur; if (c.i <= 0) return false; this.edit([c.m], () => { const e = this.voice()[c.i - 1]; if (isNote(e)) { if (e.tie) delete e.tie; else e.tie = 1; } }); return true; }
  repeatLast() { const c = this.cur; if (c.i <= 0) return false; const prev = this.voice()[c.i - 1]; if (!hasDur(prev)) return false; this.edit([c.m, Math.min(this.count - 1, c.m + 1)], () => { const e = cloneJSON(prev); delete e.tie; delete e.sl; delete e.ly; this._put(e); }); return true; }
  insertEvents(evs) { if (!evs.length) return; this.edit([this.cur.m, Math.min(this.count - 1, this.cur.m + 1)], () => { for (const e of evs) this._put(cloneJSON(e)); }); }
  patchSel(patch) { return this._forSel(e => { for (const k in patch) { if (patch[k] === undefined || patch[k] === null) delete e[k]; else e[k] = patch[k]; } }); }
  setPitches(ref, ps) { this.edit([ref[0]], () => { const e = this.eventAt(ref); if (!isNote(e)) return; const sorted = ps.slice().sort((a, b) => midiOf(parsePitch(a)) - midiOf(parsePitch(b))); if (sorted.length === 1) { e.k = 'n'; e.p = sorted[0]; delete e.nd; } else { e.k = 'c'; e.p = sorted; delete e.nd; } }); }
  setEvent(ref, obj) { this.setProps(ref, obj); }
  // generic zero-length event of a registered or unknown kind: o('dyn', {v:'p'}) etc.
  insertKind(t, props = {}) { this.edit([this.cur.m], () => { const e = { k: 'o', t, ...props }; this.voice().splice(this.cur.i, 0, e); this.cur.i++; }); }
  insertEvent(e) { this.edit([this.cur.m], () => { this.voice().splice(this.cur.i, 0, cloneJSON(e)); this.cur.i++; }); }
  // Move events that no longer fit in the measure to the start of the next measure (creating it when needed).
  _cap(m) { return capacity(this.M(m).act || this.state(m).ts); }   // length of bar m: its own actual length (short / irregular bar) or the time signature
  _reflow(c) {
    if (this.hdr.bars === 'manual' || (this._typed() && !this._fixing)) return;   // manual bars have no overflow rule (same as setHeadProps / setStemProps); typed bar lines never move notes over a bar line
    let m = c.m;
    for (let guard = 0; guard < 50; guard++) {
      if (m >= this.count) return; const ms = this.touch(m); const cap = this._cap(m), v = ms.v[c.s]?.[c.v]; if (!v) return;
      let t = 0, cut = -1; for (let i = 0; i < v.length; i++) {
        const t0 = t; t += evTicks(v[i]);
        if (t > cap && cut < 0) {
          if (t0 < cap && !ms.pick) { const sp = this._splitAt(v, i, cap - t0, beatTicks(this.state(m).ts)); if (sp) { v.splice(i, 1, ...sp.parts); if (c.m === m && c.i > i) c.i += sp.parts.length - 1; cut = i + sp.nA; break; } }   // a note over the bar line: split at the line, tie the parts
          if (i !== 0) cut = i;
        }
      }
      if (cut < 0 || ms.pick) return;
      const moved = v.splice(cut);
      if (m + 1 >= this.count) { this._autoMk = true; try { this.splice(this.count, 0, [newMeasure(m + 1, this.staves.length)]); } finally { this._autoMk = false; } }
      const nm = this.touch(m + 1), nv = nm.v[c.s]; while (nv.length <= c.v) nv.push([]);
      nv[c.v].unshift(...moved);
      if (c.m === m && c.i > cut) { c.m = m + 1; c.i -= cut; }
      m++;
    }
  }
  fillRests(m = this.cur.m) {
    this.edit([m], () => {
      const st = this.state(m), cap = this._cap(m), beat = beatTicks(st.ts);
      for (const sv of this.M(m).v) for (const v of sv) { const rem = cap - voiceTicks(v); if (rem <= 0) continue; for (const r of splitLength(rem, voiceTicks(v), beat)) v.push({ k: 'r', d: r.d, ...(r.dt ? { dt: r.dt } : {}) }); }
    });
  }
  // ---------------- selection edits
  _refs() { return this.selected(); }
  _ms(refs) { return [...new Set(refs.map(r => r[0]))]; }
  deleteSelection() {
    const refs = this._refs();
    if (!refs.length) { const c = this.cur; if (c.i > 0) this.edit([c.m], () => { this.voice().splice(c.i - 1, 1); c.i--; }); else if (c.m > 0 && this.store.has(c.m - 1) && (this.M(c.m - 1).v[c.s]?.[c.v] || []).length) this.edit([c.m - 1], () => { c.m--; const v = this.voice(); v.pop(); c.i = v.length; }); return; }   // at the start of a bar: take back the last event of the previous bar
    this.edit(this._ms(refs), () => { for (const [m, s, v, i] of refs.slice().reverse()) this.M(m).v[s][v].splice(i, 1); const f = refs[0]; this.cur = { m: f[0], s: f[1], v: f[2], i: Math.min(f[3], this.M(f[0]).v[f[1]][f[2]].length) }; });
  }
  _forSel(fn) { const refs = this._refs(); if (!refs.length) return false; const keys = [...this.sel]; this.edit(this._ms(refs), () => { for (const [m, s, v, i] of refs) { const e = this.M(m).v[s][v][i]; if (e) fn(e, [m, s, v, i]); } }); for (const k of keys) this.sel.add(k); this._fire(); return true; }
  // generic property edit: set (value !== undefined) or remove (value === undefined / null) a field on every selected event
  setProp(key, value) { return this._forSel(e => { if (value === undefined || value === null || value === '') delete e[key]; else e[key] = value; }); }
  setProps(ref, obj) { this.edit([ref[0]], () => { const v = this.M(ref[0]).v[ref[1]][ref[2]]; if (v[ref[3]]) v[ref[3]] = cloneJSON(obj); }); }
  patchEvent(ref, patch) { this.edit([ref[0]], () => { const e = this.M(ref[0]).v[ref[1]][ref[2]][ref[3]]; if (!e) return; for (const k in patch) { if (patch[k] === undefined || patch[k] === null) delete e[k]; else e[k] = patch[k]; } }); }
  _mapPitches(e, f) { if (e.k === 'n') e.p = f(e.p); else if (e.k === 'c') { e.p = e.p.map(f); } }
  transpose(semis) {
    const key = this.state(this.cur.m).ks;
    return this._forSel(e => this._mapPitches(e, p => { const q = parsePitch(p); if (semis % 12 === 0) return pitchStr({ ...q, oct: q.oct + semis / 12 }); const sp = spellMidi(midiOf(q) + semis, q.alter < 0 ? Math.min(-1, key) : key); return pitchOf(sp.step, sp.alter, sp.oct); }));
  }
  // diatonic step up/down keeping the accidental of the key (what the arrow keys do)
  shiftStep(n) {
    const key = this.state(this.cur.m).ks, ka = keyAlters(key);
    return this._forSel(e => this._mapPitches(e, p => { const q = parsePitch(p), d = diaOf(q) + n, step = ((d % 7) + 7) % 7, oct = Math.floor(d / 7); return pitchOf(step, ka[step], oct); }));
  }
  // enharmonic respelling: C# <-> Db, E# <-> F ...
  respell() {
    return this._forSel(e => this._mapPitches(e, p => { const q = parsePitch(p), n = midiOf(q), sharpSide = q.alter >= 0; const sp = spellMidi(n, sharpSide ? -1 : 1); if (sp.step === q.step && sp.alter === q.alter) { const o = spellMidi(n, sharpSide ? 1 : -1); return pitchOf(o.step, o.alter, o.oct); } return pitchOf(sp.step, sp.alter, sp.oct); }));
  }
  setDuration(d) { this.input.d = d; this._forSel(e => { if (hasDur(e)) e.d = d; }); this._fire(); }
  toggleDot() { this.input.dt = this.input.dt ? 0 : 1; this._forSel(e => { if (!hasDur(e)) return; if (e.dt) delete e.dt; else e.dt = 1; }); this._fire(); }
  setTuplet(tp) { this.input.tp = tp; this._forSel(e => { if (!hasDur(e)) return; if (tp) e.tp = tp.slice(); else delete e.tp; }); this._fire(); }
  toggleFlag(name, val = 1) { return this._forSel(e => { if (e[name]) delete e[name]; else e[name] = val; }); }
  setAccidental(a) { if (!this._forSel(e => this._mapPitches(e, p => { const q = parsePitch(p); return pitchOf(q.step, a, q.oct); }))) (this.input.alter = this.input.alter === a ? null : a, this.input.qa = null); this._fire(); }
  toggleArt(a) { return this._forSel(e => { if (!hasDur(e)) return; e.ar ??= []; const k = e.ar.indexOf(a); if (k >= 0) e.ar.splice(k, 1); else e.ar.push(a); if (!e.ar.length) delete e.ar; }); }
  setHead(hd) { return this._forSel(e => { if (!isNote(e)) return; if (!hd || hd === 'normal') delete e.hd; else e.hd = hd; }); }
  setDynamic(d) { return this._forSel(e => { if (d) e.dyn = d; else delete e.dyn; }); }
  setLyric(text) { const refs = this._refs(); if (!refs.length) return false; const syl = text.trim().split(/\s+/); let k = 0; return this._forSel(e => { if (isNote(e)) { const w = syl[k++]; if (w) e.ly = [w]; else delete e.ly; } }); }
  setCrossStaff(d) { return this._forSel(e => { if (!isNote(e)) return; if (!d) delete e.xst; else e.xst = d; }); }
  toggleSlur() { const refs = this._refs(); if (refs.length < 1) return false; const f = refs[0], l = refs[refs.length - 1]; this.edit(this._ms(refs), () => { const a = this.eventAt(f), b = this.eventAt(l); if (a.sl) delete a.sl; else a.sl = 1; if (b !== a) { if (b.sl === -1) delete b.sl; else b.sl = -1; } }); return true; }
  // ---------------- spanners: ottava, hairpin, trill, pedal ... drawn over a range. `from`/`to` = [m,s,v,i] refs (to = last included event) or null = selection.
  ticksBetween(am, at, bm, bt) { // ticks from (measure am, offset at) to (measure bm, offset bt)
    if (am === bm) return bt - at; const [k] = this.store.stateRange(am); const ms = []; for (let x = k; x <= bm; x++) ms.push(this.M(x));
    const sts = resolveStates(ms, this.staves); let t = -at; for (let x = am; x < bm; x++) t += measureLen(ms[x - k], sts[x - k].ts); return t + bt;
  }
  addSpan(kind, props = {}, from = null, to = null) {
    const refs = this._refs(); from ||= refs[0]; to ||= refs[refs.length - 1]; if (!from) return false; to ||= from;
    const [m1, s, v, i1] = from, [m2, , v2, i2] = to; const kd = KINDS[kind]; if (!kd || !kd.span) return false;
    const t1 = this.tickOf(m1, s, v, i1), e2 = this.eventAt(to), t2 = this.tickOf(m2, s, v2, i2) + (e2 ? evTicks(e2) : 0);
    const len = Math.max(0, this.ticksBetween(m1, t1, m2, t2));
    this.edit([m1], () => { this.M(m1).v[s][v].splice(i1, 0, { k: 'o', t: kind, ...props, len }); });
    return true;
  }
  // ---------------- voices
  // Move the selected events of one voice into another voice (same position in time; gaps are filled with rests).
  moveToVoice(target) {
    const refs = this._refs().filter(r => hasDur(this.eventAt(r))); if (!refs.length) return false;
    const groups = new Map(); for (const r of refs) { const k = r[0] + ':' + r[1] + ':' + r[2]; (groups.get(k) || groups.set(k, []).get(k)).push(r); }
    this.edit(this._ms(refs), () => {
      for (const list of groups.values()) {
        const [m, s, v] = list[0]; if (v === target) continue; const src = this.M(m).v[s][v]; while (this.M(m).v[s].length <= target) this.M(m).v[s].push([]);
        const dst = this.M(m).v[s][target], beat = beatTicks(this.state(m).ts); const picks = list.map(r => r[3]).sort((a, b) => a - b);
        const at = new Map(); let t = 0; src.forEach((e, i) => { at.set(i, t); t += evTicks(e); });
        // rebuild destination: existing events keep their time; moved ones are placed at their onset
        const timeline = []; let td = 0; for (const e of dst) { if (e.k !== 'r') timeline.push({ t: td, e }); td += evTicks(e); }   // zero-length events (dynamics, controls, spans, text) keep their time too
        for (const i of picks) timeline.push({ t: at.get(i), e: src[i] });
        timeline.sort((a, b) => a.t - b.t); const out = []; let pos = 0;
        for (const { t: ti, e } of timeline) { if (ti > pos) for (const r of splitLength(ti - pos, pos, beat)) out.push({ k: 'r', d: r.d, ...(r.dt ? { dt: r.dt } : {}) }); out.push(e); pos = Math.max(pos, ti) + evTicks(e); }
        { const cap = this._cap(m); if (pos < cap) for (const r of splitLength(cap - pos, pos, beat)) out.push({ k: 'r', d: r.d, ...(r.dt ? { dt: r.dt } : {}) }); }
        dst.length = 0; dst.push(...out);
        for (let x = picks.length - 1; x >= 0; x--) { const e = src[picks[x]]; src[picks[x]] = { k: 'r', d: e.d, ...(e.dt ? { dt: e.dt } : {}), ...(e.tp ? { tp: e.tp } : {}) }; }
      }
    });
    return true;
  }
  // Merge voice `from` of a staff/measure into voice 0 as chords where the onsets and lengths match; returns how many were merged.
  mergeVoices(m = this.cur.m, s = this.cur.s, from = 1) {
    const vs = this.M(m).v[s]; if (!vs[from] || !vs[0]) return 0; let n = 0;
    this.edit([m], () => {
      const a = vs[0], b = vs[from]; let ta = 0; const at = new Map(); for (const e of a) { at.set(ta + ':' + evTicks(e), e); ta += evTicks(e); }
      let tb = 0; const keep = [];
      for (const e of b) { const tgt = hasDur(e) && e.k !== 'r' ? at.get(tb + ':' + evTicks(e)) : null; if (tgt && tgt.k === 'r') { Object.keys(tgt).forEach(k => delete tgt[k]); Object.assign(tgt, e); n++; keep.push({ k: 'r', d: e.d, ...(e.dt ? { dt: e.dt } : {}) }); } else if (tgt && isNote(tgt)) { const ps = [...(tgt.k === 'n' ? [tgt.p] : tgt.p), ...(e.k === 'n' ? [e.p] : e.p)]; ps.sort((x, y) => midiOf(parsePitch(x)) - midiOf(parsePitch(y))); if (tgt.k === 'n') tgt.k = 'c'; tgt.p = ps; n++; keep.push({ k: 'r', d: e.d, ...(e.dt ? { dt: e.dt } : {}) }); } else keep.push(e); tb += evTicks(e); }
      if (n) { if (keep.every(e => e.k === 'r' || !hasDur(e))) vs.splice(from, 1); else vs[from] = keep; }
    });
    return n;
  }
  // ---------------- clipboard
  copy() { const refs = this._refs(); this.clip = refs.map(r => cloneJSON(this.eventAt(r))); return this.clip.length; }
  cut() { const n = this.copy(); if (n) this.deleteSelection(); return n; }
  // Block copy keeps staff, voice, measure and timing relations of the selected objects (plain data, safe to put on the system clipboard).
  copyBlock() {
    const refs = this._refs(); if (!refs.length) return null; const m0 = Math.min(...refs.map(r => r[0])), s0 = Math.min(...refs.map(r => r[1])), v0 = Math.min(...refs.map(r => r[2])), gs = new Map();
    for (const r of refs) { const k = r[0] + ':' + r[1] + ':' + r[2]; let g = gs.get(k); if (!g) gs.set(k, g = { dm: r[0] - m0, ds: r[1] - s0, dv: r[2] - v0, t: this.tickOf(r[0], r[1], r[2], r[3]), ev: [] }); g.ev.push(cloneJSON(this.eventAt(r))); }
    this.clip = refs.map(r => cloneJSON(this.eventAt(r))); return { v: 1, g: [...gs.values()] };
  }
  // Paste a block at the cursor (one undo step). Staves/measures that do not exist are skipped. Overflow uses the usual bar reflow.
  pasteBlock(blk) {
    const gs = blk && Array.isArray(blk.g) ? blk.g : null; if (!gs || !gs.length) return { n: 0, skipped: 0 }; const c = this.cur;
    const ok = gs.filter(g => c.m + g.dm < this.count && this.staves[c.s + g.ds] && c.v + g.dv < 8 && Array.isArray(g.ev)), skipped = gs.length - ok.length; if (!ok.length) return { n: 0, skipped };
    const t0 = Math.min(...ok.filter(g => g.dm === 0).map(g => g.t), Infinity), T0 = Number.isFinite(t0) ? t0 : 0, tc = this.tickOf(c.m, c.s, c.v, c.i), touch = new Set(); let n = 0, first = null;
    for (const g of ok) { touch.add(c.m + g.dm); touch.add(Math.min(this.count - 1, c.m + g.dm + 1)); }
    this.edit([...touch], () => {
      for (const g of ok) {
        const m = c.m + g.dm, s = c.s + g.ds, v = c.v + g.dv, vv = this.voice(m, s, v), want = g.dm === 0 ? tc + (g.t - T0) : g.t; let t = 0, i = 0; while (i < vv.length && t < want) { t += evTicks(vv[i]); i++; }
        vv.splice(i, 0, ...cloneJSON(g.ev)); n += g.ev.length; if (!first) first = { m, s, v, i: i + g.ev.length }; this._reflow({ m, s, v, i });
      }
      if (first) this.cur = first;
    });
    return { n, skipped };
  }
  paste() {
    if (!this.clip.length) return 0; const c = this.cur;
    this.edit([c.m, Math.min(this.count - 1, c.m + 1)], () => {
      const evs = cloneJSON(this.clip), v = this.voice();
      if (this.input.overwrite) { let need = 0; for (const e of evs) need += evTicks(e); let got = 0, k = c.i; while (got < need && k < v.length) { got += evTicks(v[k]); k++; } const gone = v.splice(c.i, k - c.i), keep = gone.filter(e => !evTicks(e)); if (got > need) { const rests = splitLength(got - need, this.tickOf(c.m, c.s, c.v, c.i) + need, beatTicks(this.state(c.m).ts)).map(r => ({ k: 'r', d: r.d, ...(r.dt ? { dt: r.dt } : {}) })); evs.push(...rests); } evs.unshift(...keep); }   // zero-length marks (dynamics, tempo, ...) inside the overwritten span stay
      v.splice(c.i, 0, ...evs); c.i += evs.length; this._reflow(c);
    });
    return this.clip.length;
  }
  // ---------------- measures
  addMeasure(after = this.cur.m) { this.edit([], () => { this.splice(after + 1, 0, [newMeasure(after + 1, this.staves.length)]); }); }
  // Remove a measure; key/time/tempo/clef changes it carried disappear with it.
  async removeMeasure(m = this.cur.m) {
    if (this.count <= 1) return false;
    await this.focus(m, m, m + 3);
    const before = m > 0 ? this.state(m - 1) : null, gone = this.state(m), nsame = (a, b) => eq(a, b);
    await this.editAsync([], async () => {
      this.splice(m, 1, []); this.cur = { m: Math.min(m, this.count - 1), s: this.cur.s, v: 0, i: 0 };
      const to = before || { ts: [4, 4], ks: 0, tmp: 120, clefs: this.staves.map(s => s.clef || 'g') };
      const hold = this.M(this.cur.m), touch = i => this.touch(i);
      for (const [attr, a, b] of [['ts', gone.ts, to.ts], ['ks', gone.ks, to.ks], ['tmp', gone.tmp, to.tmp]]) if (!nsame(a, b) && (hold[attr] === undefined || hold.kf)) await this.store.carry(this.cur.m, attr, a, b, undefined, touch);
      for (let s = 0; s < this.staves.length; s++) if (gone.clefs[s] !== to.clefs[s] && (hold.cl?.[s] === undefined || hold.kf)) await this.store.carry(this.cur.m, 'cl', gone.clefs[s], to.clefs[s], s, touch);
      if (this.cur.m === 0) { const h = this.touch(0); h.ts ??= to.ts.slice(); h.ks ??= to.ks; h.tmp ??= to.tmp; }
    }, { bfx: true });
    return true;
  }
  // Set a state attribute (ks, ts, tmp, clef) from measure m on: the measure gets it explicitly and later keyframes that only carried the old value follow.
  async setAttr(kind, val, m = this.cur.m) {
    await this.focus(m, m, m + 3);
    const s = this.cur.s, touch = i => this.touch(i), now = this.state(m);
    await this.editAsync([m], async () => {
      const M = this.M(m);
      if (kind === 'ks') { M.ks = val; delete M.ka; await this.store.carry(m + 1, 'ks', now.ks, val, undefined, touch); }
      else if (kind === 'ts') { M.ts = val; await this.store.carry(m + 1, 'ts', now.ts, val, undefined, touch); }
      else if (kind === 'tmp') { M.tmp = val; await this.store.carry(m + 1, 'tmp', now.tmp, val, undefined, touch); }
      else if (kind === 'clef') { M.cl = { ...(M.cl || {}), [s]: val }; if (m === 0) this.staves[s].clef = val; await this.store.carry(m + 1, 'cl', now.clefs[s], val, s, touch); }
      else if (kind === 'bar') { if (val === 'single') delete M.bar; else M.bar = val; }
      else if (kind === 'rs') { if (M.rs) delete M.rs; else M.rs = 1; }
      else if (kind === 'end') { if (val) M.end = val; else delete M.end; }
    }, { bfx: true });
  }
  // generic measure field edit: patch values (undefined/null = remove)
  setMeasure(m, patch) { this.edit([m], () => { const M = this.M(m); for (const k in patch) { if (patch[k] === undefined || patch[k] === null) delete M[k]; else M[k] = patch[k]; } }); }
  // ---------------- staves and header
  addStaff(clef = 'f') {
    if (this.store.huge) return false;
    this.edit([], () => { const n = this.staves.length; for (let i = 0; i < this.count; i++) this.touch(i); this.staves.push(defaultStaff(n, { clef, ch: Math.min(n, 15), name: 'Staff ' + (n + 1) })); for (let i = 0; i < this.count; i++) this.M(i).v.push([[]]); this.hdr.staves = this.staves.length; }, { meta: true });
    return true;
  }
  removeStaff(s = this.cur.s) {
    if (this.staves.length <= 1 || this.store.huge) return false;
    this.edit([], () => {
      for (let i = 0; i < this.count; i++) this.touch(i);
      this.staves.splice(s, 1); this.staves.forEach((x, i) => x.staff = i);
      for (let i = 0; i < this.count; i++) { const m = this.M(i); m.v.splice(s, 1); if (m.cl) { const o = {}; for (const k in m.cl) { const kk = +k; if (kk < s) o[kk] = m.cl[k]; else if (kk > s) o[kk - 1] = m.cl[k]; } m.cl = o; } }
      this.cur.s = Math.min(this.cur.s, this.staves.length - 1); this.hdr.staves = this.staves.length;
    }, { meta: true });
    return true;
  }
  // staff record fields (every field in FORMAT.md): patch with undefined/null = remove
  setStaff(s, patch) { this.edit([], () => { const st = this.staves[s]; for (const k in patch) { if (patch[k] === undefined || patch[k] === null || patch[k] === '') delete st[k]; else st[k] = patch[k]; } }, { meta: true }); }
  setStaffProp(s, k, val) { this.setStaff(s, { [k]: val }); }
  setHdr(patch) { this.edit([], () => { const h = this.hdr; for (const k in patch) { if (patch[k] === undefined || patch[k] === null) delete h[k]; else h[k] = patch[k]; } }, { meta: true }); }
}
export { nres };
installAccEdit(ScoreEditor);
installCtlEdit(ScoreEditor);
installObjEdit(ScoreEditor);
installGraceEdit(ScoreEditor);
installOrnEdit(ScoreEditor);
installEntry(ScoreEditor);
installBars(ScoreEditor);
