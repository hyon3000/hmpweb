// Object settings for ScoreEditor (mixin installed by score-editor.mjs): notehead, stem/flag object (duration 2^n, dots, rest, stem, beam,
// slur, marks), visibility (`hid`, per-head `nd[k].hid`, parts `hx`, measure parts `hv`), measure attributes in ONE undo step, staff groups.
// Every operation here is a single undoable step. Plain data in, plain data out: no DOM. MIT.
import { DURATIONS, WHOLE, TPQ, evTicks } from './score-model.mjs?v=ea6c3712';
import { parseText, needsQa } from './score-accidentals.mjs?v=d8381332';
import { midiOf, parsePitch } from './score-model.mjs?v=ea6c3712';

export const EXP_MIN = -3, EXP_MAX = 12, DOTS_MAX = 4;
// n -> note value 1/2^n: n=0 whole, 1 half, 2 quarter ... 8 = 256th ... 12 = 4096th; n=-1 breve (double whole), n=-2 longa (four wholes), n=-3 maxima (eight wholes).
// The limits are -3..12 (score ticks: TPQ 15360, so a 4096th note is 15 ticks).
const EXP_NAMES = { '-3': 'maxima (eight whole notes)', '-2': 'longa (four whole notes)', '-1': 'breve (double whole note)', 0: 'whole note', 1: 'half note', 2: 'quarter note', 3: 'eighth note', 4: '16th note', 5: '32nd note', 6: '64th note', 7: '128th note', 8: '256th note', 9: '512th note', 10: '1024th note', 11: '2048th note', 12: '4096th note' };
export const expName = n => EXP_NAMES[n] || null;
export const expLabel = n => 'n=' + n + ' → ' + (EXP_NAMES[n] || 'not available');
export function expToDur(n) {
  if (typeof n === 'string' && n.trim() !== '') n = Number(n);
  if (!Number.isInteger(n)) throw new RangeError('Use a whole number from ' + EXP_MIN + ' to ' + EXP_MAX + ' for the note length (n=2 is a quarter note).');
  if (n < EXP_MIN || n > EXP_MAX) throw new RangeError('Note lengths go from n=' + EXP_MIN + ' (maxima) to n=' + EXP_MAX + ' (4096th note).');
  return 2 ** n;
}
export const durToExp = d => { const n = Math.log2(d || 4); return Number.isInteger(n) ? n : null; };
// "3/2" = three halves of a quarter-note beat. Returns {d, dt} when exactly one note (with up to 4 dots) has that length.
export function beatsToDur(text) {
  const m = /^\s*(\d+(?:\.\d+)?)\s*(?:\/\s*(\d+))?\s*$/.exec(String(text)); if (!m || +(m[2] ?? 1) === 0) throw new RangeError('Type the length in beats as a fraction, like 3/2 (a dotted quarter note) or 1 (one quarter note).');
  const ticks = Math.round(+m[1] / +(m[2] ?? 1) * TPQ);
  for (const d of DURATIONS) for (let dt = 0; dt <= DOTS_MAX; dt++) if (Math.round(WHOLE / d * (2 - 1 / (1 << dt))) === ticks) return { d, dt };
  throw new RangeError('That length cannot be written as one note. Use a tuplet, or tie two notes together.');
}
export const beatsOf = e => { const q = evTicks({ ...e, tp: undefined }), g = (a, b) => b ? g(b, a % b) : a, k = g(q, TPQ) || 1; return TPQ / k === 1 ? String(q / k) : (q / k) + '/' + (TPQ / k); };   // exact fraction of a quarter (any n down to 4096th)
const isNote = e => e && (e.k === 'n' || e.k === 'c');
const hasDur = e => e && (e.k === 'n' || e.k === 'c' || e.k === 'r');
const padNd = e => { const nd = Array.isArray(e.nd) ? e.nd : []; while (nd.length < e.p.length) nd.push({}); return nd; };
const put = (o, k, v) => { if (v === undefined || v === null || v === '' || v === false) delete o[k]; else o[k] = v; };
const restPitch = c => ({ g: 'B4', f: 'D3', c: 'C4', t: 'A3' })[String(c || 'g')[0]] || 'B4';
// the one rule for turning a note into a grace note (kind 'acc' | 'app' | 'after') or back (kind null); shared by convertGrace and setStemProps({gt})
export function setGraceKind(e, kind) {
  if (kind) { e.gr = 1; e.gt = kind; delete e.dt; delete e.tp; if (!(e.d >= 8)) e.d = 16; delete e.tie; }
  else { delete e.gr; delete e.gt; delete e.gsl; if (e.d >= 16) e.d = 8; }
}
export const HEAD_KEEP = ['d', 'dt', 'tp', 'tg', 'tb', 'hid', 'hx', 'col', 'off', 'full'];

export function installObjEdit(ScoreEditor) {
  const P = ScoreEditor.prototype;
  // ---- notehead: shape, tie (on/off, direction, length), per-head visibility. k = head index (0 for a single note)
  P.setHeadProps = function (ref, k, patch) {
    this.edit([ref[0]], () => {
      const e = this.eventAt(ref); if (!isNote(e)) return; const t = e.k === 'c' ? (e.nd = padNd(e))[k] : e; if (!t) return;
      if ('hd' in patch) put(t, 'hd', patch.hd === 'normal' ? '' : patch.hd);
      if ('tie' in patch) { if (e.k === 'c' && e.tie) { delete e.tie; e.nd.forEach((d, q) => { if (q !== k) d.tie = 1; }); } put(t, 'tie', patch.tie ? 1 : ''); }
      if ('tied' in patch) put(e, 'tied', patch.tied);                       // the engraver reads the tie direction from the stem object
      if ('tl' in patch) put(t, 'tl', patch.tl ? +patch.tl : '');
      if ('vis' in patch) put(e.k === 'c' ? t : e, 'hid', patch.vis ? '' : (patch.hs === 2 ? 2 : 1));
      if (e.k === 'c' && e.nd.every(d => !Object.keys(d).length)) delete e.nd;
      if ('pitch' in patch) this.setHeadPitch(ref, k, patch.pitch);   // nested: same undo step (a refused pitch rolls the whole step back)
    });
    return true;
  };
  // new pitch text for one head ("C#4", "Dqs3"); keeps quarter tones and the head data aligned; heads stay sorted low to high
  P.setHeadPitch = function (ref, k, text) {
    const h = parseText(String(text).trim()); if (!h) throw new RangeError('Pitches look like C4, F#3, Bb5, Dqs3 (half sharp) or Ftqf4 (three-quarter flat).');
    this.edit([ref[0]], () => {
      const e = this.eventAt(ref); if (!isNote(e)) return;
      if (e.k === 'n') { e.p = h.p; put(e, 'qa', needsQa(h.q) ? h.q : ''); return; }
      const nd = padNd(e), rows = e.p.map((p, q) => ({ p: q === k ? h.p : p, d: q === k ? { ...nd[q], ...(needsQa(h.q) ? { qa: h.q } : {}) } : nd[q] })); if (!needsQa(h.q)) delete rows[k].d.qa;
      rows.forEach(r => { r.key = midiOf(parsePitch(r.p)) + (r.d.qa ? r.d.qa / 2 : 0); }); rows.sort((a, b) => a.key - b.key);
      if (rows.some((r, q) => q && r.key === rows[q - 1].key)) throw new RangeError('That chord already has a note on this pitch. Pick a different pitch for this note head.');
      e.p = rows.map(r => r.p); e.nd = rows.map(r => r.d); if (e.nd.every(d => !Object.keys(d).length)) delete e.nd;
    });
    return true;
  };
  // ---- stem / flag object. patch: n | beats, dt, tp, rest, st, beam, sl, sld, slp, gt, dyn, ar:{id:bool}, hx:[...], vis, hs
  P.setStemProps = function (ref, patch) {
    let dur = null; if (patch.beats !== undefined && String(patch.beats).trim() !== '') dur = beatsToDur(patch.beats); else if (patch.n !== undefined && patch.n !== '') dur = { d: expToDur(patch.n) };
    if (patch.dt !== undefined && (!Number.isInteger(+patch.dt) || +patch.dt < 0 || +patch.dt > DOTS_MAX)) throw new RangeError('Dots go from 0 to ' + DOTS_MAX + '.');
    this.edit([ref[0], Math.min(this.count - 1, ref[0] + 1)], () => {
      let e = this.eventAt(ref); if (!hasDur(e)) return;
      if (dur) { e.d = dur.d; if (dur.dt !== undefined) put(e, 'dt', dur.dt); delete e.full; }
      if (patch.dt !== undefined && !(dur && dur.dt !== undefined)) put(e, 'dt', +patch.dt);
      if ('tp' in patch) put(e, 'tp', patch.tp ? patch.tp.slice() : '');
      if ('rest' in patch && patch.rest !== (e.k === 'r')) {
        const v = this.M(ref[0]).v[ref[1]][ref[2]], o = {};
        if (patch.rest) { o.k = 'r'; for (const k of HEAD_KEEP) if (e[k] !== undefined) o[k] = e[k]; }
        else { o.k = 'n'; o.p = patch.pitch || restPitch(this.state(ref[0]).clefs[ref[1]]); for (const k of HEAD_KEEP) if (e[k] !== undefined && k !== 'full') o[k] = e[k]; }
        v[ref[3]] = e = o;
      }
      if (e.k !== 'r') {
        if ('st' in patch) put(e, 'st', patch.st);
        if ('beam' in patch) { delete e.bs; delete e.bm; if (patch.beam === 'break') e.bm = 1; else if (patch.beam === 'none') e.bs = 'n'; }
        if ('sl' in patch) put(e, 'sl', patch.sl || '');
        if ('sld' in patch) put(e, 'sld', patch.sld); if ('slp' in patch) put(e, 'slp', patch.slp);
        if ('gsl' in patch) { if (patch.gsl === undefined || patch.gsl === null) delete e.gsl; else e.gsl = patch.gsl; }
        if ('gt' in patch) setGraceKind(e, patch.gt);
        if ('dyn' in patch) put(e, 'dyn', patch.dyn);
        if (patch.ar) { const ar = new Set(e.ar || []); for (const [id, on] of Object.entries(patch.ar)) { if (on) ar.add(id); else ar.delete(id); } put(e, 'ar', ar.size ? [...ar] : ''); }
      }
      if ('hx' in patch) put(e, 'hx', patch.hx && patch.hx.length ? patch.hx.slice() : '');
      if ('vis' in patch) put(e, 'hid', patch.vis ? '' : (patch.hs === 2 ? 2 : 1));
      if (dur && this.hdr.bars !== 'manual') this._reflow({ m: ref[0], s: ref[1], v: ref[2], i: ref[3] + 1 });   // automatic bars: the usual overflow rule; manual bars have no overflow
    });
    return true;
  };
  // any event (text, dynamic, tempo, hairpin, bend, bar line, volta, navigation ...) or one head of a chord: 0 visible, 1 hidden, 2 hidden and silent
  P.setObjVisible = function (ref, level, head = null) {
    this.edit([ref[0]], () => { const e = this.eventAt(ref); if (!e) return; if (head !== null && e.k === 'c') { padNd(e); put(this.eventAt(ref).nd[head], 'hid', level || ''); if (e.nd.every(d => !Object.keys(d).length)) delete e.nd; } else put(e, 'hid', level || ''); });
  };
  // measure attributes that need carrying to later measures (key, time, tempo) plus plain fields, in ONE undo step
  P.setMeasureAttrs = async function (m, p) {
    await this.focus(m, m, m + 3); const now = this.state(m), touch = i => this.touch(i), plain = ['ka', 'kd', 'tsd', 'tsa', 'tmpt', 'tmpb', 'tmpd', 'tmpn', 'hv', 'tmpv'];
    await this.editAsync([m], async () => {
      const M = this.M(m);
      if (p.ks !== undefined) { M.ks = p.ks; await this.store.carry(m + 1, 'ks', now.ks, p.ks, undefined, touch); }
      if (p.ts !== undefined) { M.ts = p.ts.slice(); await this.store.carry(m + 1, 'ts', now.ts, p.ts, undefined, touch); }
      if (p.tmp !== undefined) { M.tmp = p.tmp; await this.store.carry(m + 1, 'tmp', now.tmp, p.tmp, undefined, touch); }
      for (const k of plain) if (k in p) { if (p[k] === undefined || p[k] === null || (Array.isArray(p[k]) && !p[k].length)) delete M[k]; else M[k] = Array.isArray(p[k]) ? p[k].slice() : p[k]; }
    }, { bfx: true });
  };
  // staff group of the header (`hdr.groups[gi]`): name, style, staves, barlines, hid
  P.setGroupProps = function (gi, patch) {
    const groups = JSON.parse(JSON.stringify(this.hdr.groups || [])); if (!groups[gi]) return false;
    for (const k of Object.keys(patch)) put(groups[gi], k, patch[k]);
    this.setHdr({ groups }); return true;
  };
}
