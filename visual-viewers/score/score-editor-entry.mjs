// Note entry helpers for ScoreEditor (mixin installed by score-editor.mjs). Editor only: nothing here is loaded by the playback sheet. MIT.
//  - entry octave (input.oct) for the next typed letter, the entered note becomes selected ("soft" selection: length / dot / accidental keys then still
//    set the NEXT note instead of changing the selected one), tie to the next note, extend selection from the cursor, bar / staff helpers,
//    tempo marks stored once for the whole score (staff 0, voice 0, exact time in `at`), automatic bars (cursor moves on when a bar is full).
import { evTicks, cloneJSON, newMeasure, splitLength } from './score-model.mjs?v=ea6c3712';
import { tempoAt } from './score-tempo.mjs?v=507b4aff';

const isNote = e => e && (e.k === 'n' || e.k === 'c');
const hasDur = e => e && (e.k === 'n' || e.k === 'c' || e.k === 'r');

export function installEntry(ScoreEditor) {
  const P = ScoreEditor.prototype;
  // ---------------- soft selection (the note that was just entered)
  P.isSoft = function () { return !!this.softSel && this.sel.size > 0; };
  const wrap = (name, f) => { const o = P[name]; P[name] = function (...a) { return f.call(this, o, ...a); }; };
  wrap('_forSel', function (o, fn) { const soft = this.isSoft(); const r = o.call(this, fn); if (soft && this.sel.size) this.softSel = true; return r; });   // fixing the note you just typed keeps it the entry selection
  wrap('select', function (o, keys, add) { this.softSel = false; if (!this._keepAnchor) this._anchor = null; return o.call(this, keys, add); });
  wrap('_commit', function (o, tx) { this.softSel = false; return o.call(this, tx); });
  wrap('_revert', function (o, a, b) { this.softSel = false; this._anchor = null; return o.call(this, a, b); });
  wrap('setCursor', function (o, ...a) { if (!this._keepAnchor) this._anchor = null; return o.apply(this, a); });
  wrap('moveCursor', function (o, ...a) { if (!this._keepAnchor) this._anchor = null; return o.apply(this, a); });
  // run fn as if nothing were selected (the input state changes, the soft-selected note does not)
  const noSel = function (fn) { const s = this.sel; this.sel = new Set(); this.softSel = false; try { return fn(); } finally { this.sel = s; this.softSel = true; } };
  P._post = null;
  P._runPost = function () { const f = this._post; this._post = null; if (f) f.call(this); };
  // after the edit has been committed: select the note that was just entered (m,s,v,i in this._ent)
  P._entered = function () {
    const r = this._ent; this._ent = null;
    this._post = () => { if (r && this.store.has(r.m) && this.M(r.m).v[r.s]?.[r.v]?.[r.i]) { this.sel.clear(); this.sel.add(this.keyOf(r.m, r.s, r.v, r.i)); this.softSel = true; } };
  };
  // ---------------- length, dot
  P.setLength = function (d, dt = 0) {
    this.input.d = d; this.input.dt = dt;
    if (!this.isSoft()) this._forSel(e => { if (hasDur(e)) { e.d = d; if (dt) e.dt = dt; } });
    this._fire();
  };
  const od = P.setDuration; P.setDuration = function (d) { if (this.isSoft()) { this.input.d = d; this._fire(); return; } return od.call(this, d); };
  P.toggleDot = function () {
    const n = ((this.input.dt || 0) + 1) % 3; this.input.dt = n;
    if (!this.isSoft()) this._forSel(e => { if (!hasDur(e)) return; const k = ((e.dt || 0) + 1) % 3; if (k) e.dt = k; else delete e.dt; });
    this._fire();
  };
  const ot = P.setTuplet; P.setTuplet = function (tp) { if (this.isSoft()) return noSel.call(this, () => ot.call(this, tp)); return ot.call(this, tp); };
  for (const n of ['setAccidental', 'stepAccidental']) { const o = P[n]; P[n] = function (...a) { if (this.isSoft()) { const r = noSel.call(this, () => o.apply(this, a)); this._fire(); return r; } return o.apply(this, a); }; }
  // ---------------- entry octave
  P.entryOct = function () { return this.input.oct ?? null; };
  P.shiftEntryOct = function (d) { const base = this.input.oct ?? this.nearestOctave(0); this.input.oct = Math.max(0, Math.min(8, base + d)); this._fire(); return this.input.oct; };
  // ---------------- previous note (for ties and chords): the note before the cursor, or the last one of the previous bar
  P.prevNote = function () {
    const c = this.cur; let m = c.m, i = c.i - 1;
    for (let n = 0; n < 2; n++, m--) {
      if (m < 0 || !this.store.has(m)) return null; const v = this.M(m).v[c.s]?.[c.v] || [];
      if (n === 1) i = v.length - 1;
      for (; i >= 0; i--) { if (isNote(v[i])) return { m, s: c.s, v: c.v, i, e: v[i] }; if (hasDur(v[i])) return null; }
    }
    return null;
  };
  P.tieNext = function () {
    if (this.sel.size && !this.isSoft()) return this.toggleFlag('tie');
    const r = this.prevNote(); if (!r) return false;
    this._ent = { m: r.m, s: r.s, v: r.v, i: r.i };
    this.edit([r.m], () => { const e = this.M(r.m).v[r.s][r.v][r.i]; if (e.tie) delete e.tie; else e.tie = 1; this._entered(); });
    return true;
  };
  P.tieState = function () { try { const r = this.prevNote(); return !!(r && r.e.tie); } catch { return false; } };
  // ---------------- selection from the cursor (Shift+Left / Right)
  P.extendSel = function (dx) {
    const c = this.cur;
    if (!this._anchor) {
      if (this.sel.size && !this.isSoft()) { const r = this.selected(), f = r[0], l = r[r.length - 1]; this._anchor = dx > 0 ? { m: f[0], s: f[1], v: f[2], i: f[3] } : { m: l[0], s: l[1], v: l[2], i: l[3] + 1 }; Object.assign(c, dx > 0 ? { m: l[0], s: l[1], v: l[2], i: l[3] + 1 } : { m: f[0], s: f[1], v: f[2], i: f[3] }); }
      else this._anchor = { m: c.m, s: c.s, v: c.v, i: c.i };
    }
    const a = this._anchor; this._keepAnchor = true;
    try {
      if (c.s !== a.s || c.v !== a.v) { c.s = a.s; c.v = a.v; }
      const v = this.voice();
      if (dx > 0) { if (c.i < v.length) c.i++; else if (c.m + 1 < this.count && this.store.has(c.m + 1)) { c.m++; c.i = 0; if (!this.voice().length) { /* empty bar: stay at its start */ } } }
      else { if (c.i > 0) c.i--; else if (c.m > 0 && this.store.has(c.m - 1)) { c.m--; c.i = this.voice().length; } }
      const lo = (c.m < a.m || (c.m === a.m && c.i < a.i)) ? c : a, hi = lo === c ? a : c, keys = [];
      for (let m = lo.m; m <= hi.m; m++) { if (!this.store.has(m)) continue; const vv = this.M(m).v[a.s]?.[a.v] || [], from = m === lo.m ? lo.i : 0, to = m === hi.m ? hi.i : vv.length; for (let i = from; i < to; i++) keys.push(this.keyOf(m, a.s, a.v, i)); }
      this.sel = new Set(keys); this.softSel = false; this._fire();
    } finally { this._keepAnchor = false; }
    return this.sel.size;
  };
  P.selectBar = function (m = this.cur.m, s = this.cur.s) {
    if (!this.store.has(m)) return 0; const keys = [];
    this.M(m).v[s]?.forEach((vv, v) => vv.forEach((_, i) => keys.push(this.keyOf(m, s, v, i))));
    this.select(keys); return keys.length;
  };
  // ---------------- bars
  P.gotoBar = function (n) { const m = Math.max(0, Math.min(this.count - 1, (n | 0) - 1)); this.setCursor(m, this.cur.s, this.cur.v, 0); return m; };
  P.insertBarAfter = function (m = this.cur.m) { this.addMeasure(m); this.setCursor(m + 1, this.cur.s, this.cur.v, 0); };
  P.duplicateBar = function (m = this.cur.m) {
    const s = this.cur.s; if (!this.store.has(m)) return false;
    this.edit([m], () => { const nm = newMeasure(m + 1, this.staves.length); nm.v = cloneJSON(this.M(m).v); for (const vs of nm.v) for (const v of vs) for (let i = v.length - 1; i >= 0; i--) if (v[i].k === 'o' && v[i].t === 'tempo') v.splice(i, 1); this.splice(m + 1, 0, [nm]); });
    this.setCursor(m + 1, s, this.cur.v, 0); return true;
  };
  // ---------------- automatic bars
  P._autoBars = function () { return this.hdr.bars !== 'manual' && this.input.advance !== false && !this._typed(); };
  P._autoAdvance = function (c) {
    if (!this._autoBars() || this.input.overwrite) return;
    const v = this.voice(c.m, c.s, c.v); if (!v || c.i !== v.length) return;
    let t = 0; for (const e of v) t += evTicks(e);
    if (t < this._cap(c.m)) return;
    if (c.m + 1 >= this.count) { this._autoMk = true; try { this.splice(this.count, 0, [newMeasure(c.m + 1, this.staves.length)]); } finally { this._autoMk = false; } this._pendMin = Math.min(this._pendMin, c.m + 1); }   // the bar the cursor moves into: it only exists until a note is put in it
    c.m++; c.i = 0;
  };
  // ---------------- no empty bar at the end of the score
  // Trailing empty bars that the user did not add on purpose (the bar the cursor moved into after a full bar, or the blank bars of a new score) are not part of the music.
  // trimTail(false): drops the automatic bar once the cursor left it (called whenever the cursor moves). trimTail(true): before export / save / play: drops every such bar,
  // and moves the cursor to the end of the last real bar. A blank score is left alone. Bars that hold anything (notes, rests, key / time / tempo ...) and bars added with Insert bar are never dropped.
  P._isBlankBar = function (i) { if (!this.store.has(i)) return false; const m = this.M(i); for (const k in m) if (k !== 'm' && k !== 'v') return false; return m.v.every(sv => sv.every(v => !v.length)); };
  P._tailChain = function (force) {
    if (this.store.huge || !this.count) return 0; let n = 0, i = this.count - 1; const lo = Math.max(1, this._keepTo + 1, force ? 0 : this._pendMin, force ? 0 : this.cur.m + 1);
    while (i >= lo && this._isBlankBar(i)) { n++; i--; }
    if (force && i < 1 && n && this.M(0).v.every(sv => sv.every(v => !v.length))) return 0;   // nothing in the score at all
    return n;
  };
  P.contentCount = function () { return this.count - this._tailChain(true); };
  P.trimTail = function (force = false) {
    if (this._tx) return false; let n = this._tailChain(force); if (!n) { if (!force && this._pendMin !== Infinity && this._pendMin >= this.count) this._pendMin = Infinity; return false; }
    const p = this.count - n, strippable = o => o.at >= p && ((o.del.length === 0 && o.ins === 1) || (o.ins === 1 && o.del.length === 1) || (o.ins === 0 && o.del.length === 1));
    for (const st of [this.undoS, this.redoS]) for (const e of st) for (const o of e.ops) if (o.at >= p && !strippable(o)) return false;   // history that depends on those bars: keep them
    for (const st of [this.undoS, this.redoS]) for (const e of st) if (e.ops.some(o => o.at >= p)) { if (st === this.undoS) this.bytes -= this._size(e); e.ops = e.ops.filter(o => o.at < p); if (st === this.undoS) this.bytes += this._size(e); }
    this.store.splice(p, n, []); this._pendMin = Infinity; this._keepTo = Math.min(this._keepTo, this.count - 1); this.store.rev++;
    if (this.cur.m >= this.count) { this.cur.m = this.count - 1; this.cur.i = (this.voice(this.cur.m, this.cur.s, this.cur.v) || []).length; }
    return true;
  };
  // an event that runs over the bar line is split at the line and the parts are tied (rests are simply split)
  P._splitAt = function (v, i, room, beat) {
    const e = v[i]; if (this.hdr.nosplit || !hasDur(e) || e.tp || e.gr) return null;
    const total = evTicks(e), rest = total - room; if (room <= 0 || rest <= 0) return null;
    const a = splitLength(room, this.tickOfVoice(v, i), beat), b = splitLength(rest, 0, beat); if (!a.length || !b.length) return null;
    const mk = (p, first, last) => { const x = cloneJSON(e); x.d = p.d; if (p.dt) x.dt = p.dt; else delete x.dt; if (!first) { delete x.ar; delete x.dyn; delete x.ly; delete x.sl; delete x.hp; } if (e.k !== 'r') { if (!last) x.tie = 1; else if (e.tie) x.tie = 1; else delete x.tie; } return x; };
    const parts = [...a.map((p, k) => mk(p, k === 0, false)), ...b.map((p, k) => mk(p, false, k === b.length - 1))];
    return { parts, nA: a.length };
  };
  P.tickOfVoice = function (v, i) { let t = 0; for (let k = 0; k < i; k++) t += evTicks(v[k]); return t; };
  // ---------------- tempo: stored once, on staff 0 / voice 0, at its exact time (`at` = ticks from the bar start when it is not at a note boundary)
  P.placeTempo = async function (props, m = this.cur.m, tick = 0) {
    props = { ...props }; delete props.k; delete props.t; delete props.at;
    if (!this.store.has(m)) await this.focus(m, m, m + 2);
    const plain = Object.keys(props).every(k => k === 'bpm' || (k === 'txt' && !props.txt) || (k === 'var' && !props.var));
    const atTick = (v, i) => tempoAt(v, i);
    if (tick === 0 && plain && props.bpm > 0) {   // at the very start of a bar the tempo is the bar's own tempo (the Measure panel field)
      const v0 = this.M(m).v[0][0]; if (v0.some((q, i) => q.k === 'o' && q.t === 'tempo' && atTick(v0, i) === 0)) this.edit([m], () => { for (let i = v0.length - 1; i >= 0; i--) if (v0[i].k === 'o' && v0[i].t === 'tempo' && atTick(v0, i) === 0) v0.splice(i, 1); });
      await this.setAttr('tmp', Math.round(props.bpm * 1000) / 1000, m); return { attr: true };
    }
    const ev = { k: 'o', t: 'tempo', ...props };
    this.edit([m], () => {
      const v = this.M(m).v[0][0];
      for (let i = v.length - 1; i >= 0; i--) if (v[i].k === 'o' && v[i].t === 'tempo' && atTick(v, i) === tick) v.splice(i, 1);   // one tempo mark per time
      let t = 0, ins = v.length; for (let i = 0; i < v.length; i++) { if (t >= tick && evTicks(v[i]) > 0) { ins = i; break; } t += evTicks(v[i]); }
      if (ins === v.length) t = this.tickOfVoice(v, v.length);
      if (t !== tick) ev.at = tick;
      v.splice(ins, 0, ev);
      const c = this.cur; if (c.m === m && c.s === 0 && c.v === 0 && ins <= c.i) c.i++;   // the cursor stays behind the new mark, so the next note comes after it
    });
    return { index: 0 };
  };
  const ik = P.insertKind;
  P.insertKind = function (t, props = {}) { if (t === 'tempo') { const c = this.cur; const tick = this.tickOf(c.m, c.s, c.v, c.i); return this.placeTempo(props, c.m, tick); } return ik.call(this, t, props); };
  const pc = P.placeControl;
  P.placeControl = function (ev, m = this.cur.m, s = this.cur.s, tick = 0, o = {}) { if (ev && ev.t === 'tempo') return this.placeTempo(ev, m, tick); return pc.call(this, ev, m, s, tick, o); };
}
