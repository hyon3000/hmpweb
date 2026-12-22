// Grace-note editing for ScoreEditor (mixin installed by score-editor.mjs). Editor only: nothing here is loaded by the playback sheet. MIT.
// Grace notes carry gr:1 and gt: 'acc' (slashed), 'app' (unslashed) or 'after' (played at the end of the previous note). They take no metric time.
// gsl (0/1) on a grace group's notes overrides the default slur to the main note (default: on for 'app', off for 'acc'/'after').
export const GRACE_KINDS = [['acc', 'Acciaccatura (slashed, very short)'], ['app', 'Appoggiatura (takes time from the main note)'], ['after', 'After-grace (after the main note)']];
import { setGraceKind } from './score-editor-obj.mjs?v=3db13695';
import { voiceTicks } from './score-model.mjs?v=ea6c3712';
const isNote = e => e && (e.k === 'n' || e.k === 'c');
export function installGraceEdit(C) {
  const P = C.prototype, newEvent = P._newEvent, enterPitch = P.enterPitch, enterRest = P.enterRest;
  P._newEvent = function (base) {
    const e = newEvent.call(this, base), g = this.input.grace;
    if (g && isNote(e)) { e.gr = 1; e.gt = g; delete e.dt; delete e.tp; if (!(e.d >= 8)) e.d = 16; }
    return e;
  };
  P.enterPitch = function (ps, addToChord = false, qa = null) {
    if (addToChord && this.cur.i > 0) { const prev = this.voice()[this.cur.i - 1]; if (!!(prev && prev.gr) !== !!this.input.grace) addToChord = false; }   // a chord never mixes grace and normal notes
    return enterPitch.call(this, ps, addToChord, qa);
  };
  P.enterRest = function () {
    if (this.input.grace) throw new Error('Grace notes need a pitch. Turn grace entry off (G) to enter a rest.');
    return enterRest.call(this);
  };
  // grace entry on/off: kind 'acc' | 'app' | 'after' | null. Notes entered at the cursor go BEFORE the note at the cursor (after-grace: after the one before it).
  P.setGraceMode = function (kind) {
    const inp = this.input; if (kind === inp.grace) return kind;
    if (kind && !inp.grace) { inp._d = inp.d; inp._dt = inp.dt; inp._tp = inp.tp; inp.rest = false; if (!(inp.d >= 8)) inp.d = 16; inp.dt = 0; inp.tp = null; }
    if (!kind && inp.grace) { inp.d = inp._d || 4; inp.dt = inp._dt || 0; inp.tp = inp._tp || null; }
    inp.grace = kind || null; this._fire(); return inp.grace;
  };
  P.toggleGraceMode = function (kind) { return this.setGraceMode(this.input.grace === kind ? null : kind); };
  // selected notes -> grace notes of `kind`, or (kind null) back to ordinary notes. One undo step. Returns the number of notes changed.
  P.convertGrace = function (kind) {
    let n = 0, skipped = 0; const vox = new Map(), refs = this._refs();
    this.edit(this._ms(refs), () => {
      this._forSel((e, [m, s, v]) => {
        if (!isNote(e)) { skipped++; return; }
        const key = m + ':' + s + ':' + v; if (!vox.has(key)) vox.set(key, { m, s, v, before: voiceTicks(this.M(m).v[s][v]) });
        setGraceKind(e, kind); n++;
      });
      // the note's time changed (an ordinary note takes its length): no bar may end up overfull
      for (const x of vox.values()) {
        // a shorter bar is legal (delete leaves it short too); an overfull one is not -> same overflow rule as note entry
        if (voiceTicks(this.M(x.m).v[x.s][x.v]) > this._cap(x.m)) this._reflow({ m: x.m, s: x.s, v: x.v, i: 0 });
      }
    });
    if (!n && skipped) throw new Error('Grace notes need a pitch. Rests cannot be grace notes.');
    return n;
  };
  P.toggleGraceSel = function (kind = 'acc') {
    const ev = this.selected().map(r => this.eventAt(r)).filter(isNote); if (!ev.length) throw new Error('Select a note first.');
    return this.convertGrace(ev.every(e => e.gr) ? null : kind);
  };
  // slur from the grace group to its main note: true / false, or null for the default of its kind
  P.setGraceSlur = function (on) { return this._forSel(e => { if (!e.gr) return; if (on === null) delete e.gsl; else e.gsl = on ? 1 : 0; }); };
  // insert a group of grace notes (pitch strings) before the note at the cursor ('after': after the note before it); the cursor ends after the group
  P.addGrace = function (pitches, kind = 'acc', o = {}) {
    if (!pitches || !pitches.length || pitches.length > 8) throw new Error('A grace group has 1 to 8 notes.');
    const c = this.cur, v = this.voice(); const near = kind === 'after' ? v[c.i - 1] : v[c.i];
    if (near && near.k === 'r') throw new Error('Grace notes cannot be put on a rest. Move the cursor to a note.');
    const d = o.d || (pitches.length > 1 ? 16 : 8);
    this.edit([c.m], () => {
      pitches.forEach((p, k) => { const e = { k: 'n', p, d, gr: 1, gt: kind }; if (o.slur !== undefined && k === 0) e.gsl = o.slur ? 1 : 0; this.voice().splice(c.i, 0, e); c.i++; });
      if (o.slur !== undefined) { const v2 = this.voice(); for (let k = 1; k < pitches.length; k++) if (o.slur !== undefined) v2[c.i - pitches.length + k].gsl = o.slur ? 1 : 0; }
    });
  };
}
