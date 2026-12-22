// Editing of user control objects for ScoreEditor (mixin installed by score-editor.mjs): place / edit / move controls at any time position,
// barline mode, voltas, hairpin levels, dynamics table. Every operation is one undoable step. MIT.
import { makeTempo, makeTimeSig, makeKeyStd, makeKeyCustom, makePitchBend, makeBarline, makeVolta, makeNav, indexAtTick, snapTick, resolveLevel, hairpinLevels, dynTable, checkMonotone, isCtl } from './score-controls.mjs?v=132fbd1f';
import { evTicks, KINDS, measureLen, cloneJSON } from './score-model.mjs?v=ea6c3712';

const PLAYS = ev => ev.t === 'volta' || ev.t === 'flow' || (ev.t === 'bar' && /^rep/.test(ev.style || ''));
export function installCtlEdit(ScoreEditor) {
  const P = ScoreEditor.prototype;
  // Where does a control at `tick` of measure m, staff s go? snaps to the nearest note boundary so no note is split.
  P.ctlSnap = function (m, s, tick) { const v = this.M(m).v[s]?.[0] || []; return snapTick(v, tick); };
  P.ctlLength = function (m) { const sts = this.state(m); return measureLen(this.M(m), sts.ts); };
  // Insert a control object. ev = event made by the make* helpers. Time and key signatures at the very start of a measure become the
  // measure's own attributes (so the line header, the next lines and keyframes follow); elsewhere the object is placed and the NEXT measure
  // is told about the new time / key so later measures continue with it.
  P.placeControl = async function (ev, m = this.cur.m, s = this.cur.s, tick = 0, o = {}) {
    ev = cloneJSON(ev); if (!this.store.has(m)) await this.focus(m, m, m + 2);
    const snap = o.snap === false ? tick : this.ctlSnap(m, s, tick), atStart = snap === 0 && !o.event;
    const isTK = ev.t === 'time' || ev.t === 'key';
    if (isTK) await this.focus(m, m, m + 3);
    let at = null;
    const attr = async (mi, now) => {                                   // write the new time / key as the attribute of measure mi (and let later keyframes follow)
      const M = this.M(mi), touch = i => this.touch(i);
      if (ev.t === 'time') { M.ts = ev.ts.slice(); if (ev.tsd) M.tsd = ev.tsd; else delete M.tsd; if (ev.tsa) M.tsa = ev.tsa.slice(); else delete M.tsa; await this.store.carry(mi + 1, 'ts', now.ts, ev.ts, undefined, touch); }
      else { M.ks = ev.ks; if (ev.ka) M.ka = ev.ka.slice(); else delete M.ka; await this.store.carry(mi + 1, 'ks', now.ks, ev.ks, undefined, touch); }
    };
    const now0 = isTK ? this.state(m) : null, now1 = isTK && m + 1 < this.count ? this.state(m + 1) : null;
    await this.editAsync(isTK && m + 1 < this.count ? [m, m + 1] : [m], async () => {
      if (isTK && atStart) { await attr(m, now0); return; }
      const voice = this.M(m).v[s][0]; const i = indexAtTick(voice, snap); voice.splice(i, 0, ev); at = i;
      if (PLAYS(ev)) this.hdr.ctl = 1;
      if (isTK && m + 1 < this.count) { const nx = this.M(m + 1), explicit = ev.t === 'key' ? nx.ks != null && !nx.kf : nx.ts && !nx.kf; if (!explicit) await attr(m + 1, now1); }
    }, { bfx: isTK, meta: PLAYS(ev) && !this.hdr.ctl });
    if (at === null) return { attr: true };
    this.cur = { m, s, v: 0, i: at + 1 }; this._fire();
    return { index: at };
  };
  // change the object at ref (keeps position); `ev` replaces it
  P.setControl = function (ref, ev) { this.edit([ref[0]], () => { const v = this.M(ref[0]).v[ref[1]][ref[2]]; if (v[ref[3]]) v[ref[3]] = cloneJSON(ev); }); };
  // move a control (barline, tempo, ...) to another time position, possibly into another measure
  P.moveControl = async function (ref, m2, tick2) {
    const [m, s, v, i] = ref, ev = cloneJSON(this.eventAt(ref)); if (!ev || ev.k !== 'o') return false;
    if (!this.store.has(m2)) await this.focus(m2, m2, m2 + 2);
    const snap = this.ctlSnap(m2, s, tick2);
    this.edit([m, m2], () => {
      this.M(m).v[s][v].splice(i, 1);
      const voice = this.M(m2).v[s][0], j = indexAtTick(voice, snap); voice.splice(j, 0, ev);
    });
    return true;
  };
  // step a bar line / control to the previous (-1) or next (+1) event boundary (keyboard nudge)
  P.nudgeControl = async function (ref, dir) {
    const [m, s, , i] = ref, t = this.tickOf(m, s, ref[2], i), voice = this.M(m).v[s][0]; let acc = 0; const bounds = [0];
    for (const e of voice) { const l = evTicks(e); if (l > 0) { acc += l; bounds.push(acc); } }
    const k = bounds.findIndex(b => b >= t + (dir > 0 ? 1 : 0)), cand = dir > 0 ? bounds.find(b => b > t) : [...bounds].reverse().find(b => b < t);
    void k; if (cand === undefined) return false;
    return this.moveControl(ref, m, cand);
  };
  // volta from (m1, tick1) to (m2, tick2). o: {txt, closed}
  P.placeVolta = async function (m1, s, tick1, m2, tick2, o = {}) {
    if (!this.store.has(m2)) await this.focus(m1, m1, m2 + 2);
    const a = this.ctlSnap(m1, s, tick1), b = this.ctlSnap(m2, s, tick2), len = this.ticksBetween(m1, a, m2, b);
    return this.placeControl(makeVolta({ len, txt: o.txt, closed: o.closed }), m1, s, a, { snap: false });
  };
  // 'manual' | 'auto'
  P.setBarMode = function (mode) { this.setHdr({ bars: mode === 'manual' ? 'manual' : undefined }); };
  P.barMode = function () { return this.hdr.bars === 'manual' ? 'manual' : 'auto'; };
  // dynamics reference table (hdr.dyn). Values equal to the built-in default are not stored. Returns the list of monotonic warnings.
  P.setDynTable = function (t) {
    const def = dynTable({}), out = {}; for (const k of Object.keys(t || {})) if (t[k] !== def[k] && t[k] >= 1 && t[k] <= 127) out[k] = Math.round(t[k]);
    this.setHdr({ dyn: Object.keys(out).length ? out : undefined }); return checkMonotone(dynTable(this.hdr));
  };
  // crescendo / diminuendo over the selection with levels {from, to} (name | 1..127 | "60%"); without levels the old default behaviour
  P.addHairpin = function (dir, levels = null, opts = {}) {
    const props = { dir }; if (levels) Object.assign(props, hairpinLevels(levels, dynTable(this.hdr))); if (opts.show) props.lv = 1;
    return this.addSpan('hairpin', props);
  };
  // levels of an existing hairpin (undo/redo/copy keep them: plain fields of the event)
  P.setHairpinLevels = function (ref, levels, show) {
    const e = this.eventAt(ref); if (!e || e.t !== 'hairpin') return false;
    const n = { ...e }; delete n.v0; delete n.v1; delete n.lf; delete n.lt; delete n.lv;
    if (levels) Object.assign(n, hairpinLevels(levels, dynTable(this.hdr))); if (show) n.lv = 1; this.setControl(ref, n); return true;
  };
  // the dynamic in force at (m, s, tick): last dyn name before it, default mf
  P.dynAt = function (m, s, tick) {
    let last = 'mf'; for (let x = Math.max(0, m - 8); x <= m; x++) { if (!this.store.has(x)) continue; const voice = this.M(x).v[s]?.[0] || []; let t = 0; for (const e of voice) { if (x === m && t >= tick) break; if (e.dyn) last = e.dyn; else if (e.k === 'o' && e.t === 'dyn' && e.v) last = e.v; t += evTicks(e); } }
    return last;
  };
  P.isCtl = isCtl;
  // A new crescendo / diminuendo asks for its start and end volume first when the panel installed `ed.onHairpin(dir, {m, s, tick, dyn})`
  // (resolves to {v0, v1, ...} or null = cancelled). Without the hook (tests, scripts) the old immediate behaviour stays.
  const baseAddSpan = P.addSpan;
  P.addSpan = function (kind, props = {}, from = null, to = null) {
    if (kind === 'hairpin' && props.dir && props.v0 === undefined && typeof this.onHairpin === 'function') {
      const refs = this._refs(), f = from || refs[0], t = to || refs[refs.length - 1]; if (!f) return false;
      const tick = this.tickOf(f[0], f[1], f[2], f[3]), dyn = this.dynAt(f[0], f[1], tick);
      Promise.resolve(this.onHairpin(props.dir, { m: f[0], s: f[1], tick, dyn })).then(lv => { if (lv) baseAddSpan.call(this, kind, { ...props, ...lv }, f, t); }).catch(() => {});
      return true;
    }
    return baseAddSpan.call(this, kind, props, from, to);
  };
}
export { makeTempo, makeTimeSig, makeKeyStd, makeKeyCustom, makePitchBend, makeBarline, makeVolta, makeNav, resolveLevel, KINDS };
