// Accidental editing for ScoreEditor (mixin, installed by score-editor.mjs): quarter tones, double/triple signs, the stem-wide microtone rule.
import { QA_LIST, qaOf, setHead, syncMeasure, stepWhole, stepFull, parseText, parts, pitchWith, fallbackAlter, semisOf, centsOf, needsQa, syncMt, isMicro, qaParse } from './score-accidentals.mjs?v=d8381332';
const isNote = e => e && (e.k === 'n' || e.k === 'c');
export function installAccEdit(ScoreEditor) {
  const P = ScoreEditor.prototype;
  // every edit ends by enforcing "one quarter-tone head makes all heads of its stem microtone-mode" on the measures it touched
  P._syncMt = function (tx) { if (!tx) return; for (const i of tx.touched) { try { const m = this.store.at(i); if (m) syncMeasure(m); } catch { /* measure not resident */ } } };
  // set one exact alteration (quarter tones) on all heads of the selection; with nothing selected it becomes the accidental of the next notes
  P.setAccidentalQ = function (q) {
    q = qaParse(q); if (q === null) return false;
    if (!this._forSel(e => { if (isNote(e)) for (let k = 0; k < (e.k === 'n' ? 1 : e.p.length); k++) setHead(e, k, q); })) { this.input.qa = this.input.qa === q ? null : q; this.input.alter = null; }
    this._fire(); return true;
  };
  // change one head of a chord (or the note): the siblings follow the microtone rule automatically
  P.setHeadAccidental = function (ref, k, q) {
    q = qaParse(q); if (q === null) return false;
    this.edit([ref[0]], () => { const e = this.eventAt(ref); if (isNote(e) && k >= 0 && k < (e.k === 'n' ? 1 : e.p.length)) setHead(e, k, q); });
    return true;
  };
  // '+' / '-' (whole = true): next sharp / flat sign (sharp, double, triple); '*' '/' (whole = false): one quarter tone at a time through the whole list
  P.stepAccidental = function (dir, whole = true) {
    const f = whole ? stepWhole : stepFull;
    if (!this._forSel(e => { if (isNote(e)) for (let k = 0; k < (e.k === 'n' ? 1 : e.p.length); k++) setHead(e, k, f(qaOf(e, k), dir)); })) {
      const cur = this.input.qa ?? (this.input.alter == null ? 0 : 2 * this.input.alter); this.input.qa = f(cur, dir); this.input.alter = null;
    }
    this._fire(); return true;
  };
  // pitches given as text ("C4", "Dqs3", "G###2"); keeps the quarter tones, sorts the heads low to high
  P.setPitches = function (ref, ps) {
    this.edit([ref[0]], () => {
      const e = this.eventAt(ref); if (!isNote(e)) return;
      const hs = ps.map(s => parseText(s) || { ...parts(s), q: 2 * parts(s).alter, p: s }).map(h => ({ ...h, key: 12 * (h.oct + 1) + [0, 2, 4, 5, 7, 9, 11][h.step] + h.q / 2 }));
      hs.sort((a, b) => a.key - b.key);
      for (const k of ['qa', 'mt']) delete e[k];
      delete e.nd; e.p = hs.length === 1 ? hs[0].p : hs.map(h => h.p); e.k = hs.length === 1 ? 'n' : 'c';
      hs.forEach((h, k) => { if (needsQa(h.q)) { if (e.k === 'n') e.qa = h.q; else { e.nd ||= hs.map(() => ({})); e.nd[k].qa = h.q; } } });
      syncMt(e);
    });
  };
  // add a head to an existing note/chord (chord entry). Keeps the heads sorted and per-head data (`nd`) aligned; the new head follows the microtone rule.
  P._addHead = function (e, ps, q) {
    const list = e.k === 'n' ? [e.p] : e.p.slice(), qs = list.map((_, k) => qaOf(e, k)), nd = e.k === 'c' ? (Array.isArray(e.nd) ? e.nd.map(x => ({ ...x })) : null) : [{ ...(e.qa !== undefined ? { qa: e.qa } : {}) }];
    if (list.includes(ps) && qs[list.indexOf(ps)] === q) return;
    const rows = list.map((p, k) => ({ p, q: qs[k], nd: nd ? nd[k] || {} : {}, key: 12 * (parts(p).oct + 1) + [0, 2, 4, 5, 7, 9, 11][parts(p).step] + qs[k] / 2 }));
    const pp = parts(ps); rows.push({ p: ps, q, nd: {}, key: 12 * (pp.oct + 1) + [0, 2, 4, 5, 7, 9, 11][pp.step] + q / 2 });
    rows.sort((a, b) => a.key - b.key);
    const keep = { ...e }; delete keep.p; delete keep.k; delete keep.nd; delete keep.qa; delete keep.mt;
    for (const k of Object.keys(e)) delete e[k];
    const anyNd = rows.some(r => Object.keys(r.nd).length || needsQa(r.q));
    Object.assign(e, { k: rows.length > 1 ? 'c' : 'n', p: rows.length > 1 ? rows.map(r => r.p) : rows[0].p }, keep);
    if (rows.length > 1) { if (anyNd) e.nd = rows.map(r => { const o = { ...r.nd }; delete o.qa; delete o.mt; if (needsQa(r.q)) o.qa = r.q; return o; }); } else if (needsQa(rows[0].q)) e.qa = rows[0].q;
    syncMt(e);
  };
  // explicit semitone accidental from the old toolbar buttons / keys: replaces any quarter-tone value of the selected heads
  P.setAccidental = function (a) {
    if (!this._forSel(e => { if (isNote(e)) for (let k = 0; k < (e.k === 'n' ? 1 : e.p.length); k++) setHead(e, k, 2 * a); })) { this.input.alter = this.input.alter === a ? null : a; this.input.qa = null; }
    this._fire();
  };
  // transposing / stepping / respelling rewrite `p`; a quarter tone (or triple sign) is carried along as the remainder beyond the plain semitone sign
  const mapOld = P._mapPitches;
  P._mapPitches = function (e, f) {
    const old = e.k === 'n' ? [qaOf(e, 0)] : e.k === 'c' ? e.p.map((_, k) => qaOf(e, k)) : [];
    mapOld.call(this, e, f);
    if (!old.some(needsQa)) { if (e.qa !== undefined || e.nd) syncMt(e); return; }
    old.forEach((q, k) => { const al = parts(e.k === 'n' ? e.p : e.p[k]).alter; let n = qaParse(2 * al + (q - 2 * fallbackAlter(q))); if (n === null) n = 2 * al; setHead(e, k, n); });
  };
  void QA_LIST; void pitchWith; void fallbackAlter; void semisOf; void centsOf; void isMicro;
}
