// Engraver additions for user control objects (pitch bend marker, manual-barline accidental carry, navigation text, key courtesy). MIT.
// Mixed into Engraver by score-engrave.mjs. Draws only text and lines (no new glyphs); music symbols still come from Bravura.
import { bendLabel, keyMarkWidth } from './score-controls.mjs?v=132fbd1f';
import { keyAlters } from './score-model.mjs?v=ea6c3712';

export const ctlMixin = {
  // Accidental memory entering measure i of a block in Manual-bars mode: the memory of the previous measure (looked up a few measures back
  // when the block starts here). Returns the per-staff Map list or null.
  _accIn(ms, sts, i, staves, preps) {
    if (!this.manual || i <= 0) return null;
    const last = preps[preps.length - 1];
    if (last && last.m === ms[i - 1]) return last.accOut;
    let acc = null;
    for (let j = Math.max(0, i - 8); j < i; j++) { const P = this.prepMeasure(ms[j], sts[j], staves, { accIn: acc }); acc = P.accOut; }
    return acc;
  },
  // small marker for a user pitch bend, above the staff
  pbendMark(g, x, y, e) {
    const sp = this.sp, t = bendLabel(e); g.fillStyle = this.ink; g.strokeStyle = this.ink;
    g.lineWidth = Math.max(1, sp * 0.12); g.beginPath(); g.moveTo(x, y + 0.3 * sp); g.lineTo(x, y - 1.0 * sp); g.moveTo(x - 0.3 * sp, y - 0.6 * sp); g.lineTo(x, y - 1.0 * sp); g.lineTo(x + 0.3 * sp, y - 0.6 * sp); g.stroke();
    this.text(g, t, x + 0.5 * sp, y - 0.2 * sp, sp * 1.05, { family: 'sans-serif', style: 'italic' });
  },
  // naturals that cancel the previous key, then the new signs, drawn left of x on every note staff
  keyMark(g, e, it, x, top, staff, clef, entries, naturals) {
    const sp = this.sp; let xx = x - keyMarkWidth(e, it.pk || keyAlters(0)) * sp;
    if (e.cn !== 0 && naturals.length) xx += this.drawKey(g, naturals, clef, xx, top, staff);
    this.drawKey(g, entries, clef, xx, top, staff);
  },
  // navigation mark with the user's own words (D.C. al Fine, "Da capo", ...): signs keep their Bravura glyph and get the words beside it
  flowMarkU(g, e, x, y, right) {
    const sp = this.sp, f = e.f, sign = f === 'segno' || f === 'coda';
    g.fillStyle = this.ink;
    if (sign) { this.flowMark(g, f, x, y, 'l'); this.text(g, e.txt, x + 2.6 * sp, y, sp * 1.4, { family: 'Georgia, serif', style: 'italic bold' }); return; }
    this.text(g, e.txt, x, y, sp * 1.4, { family: 'Georgia, serif', style: 'italic bold', align: right ? 'right' : 'left' });
    if (f === 'tocoda' && this.font) this.glyph(g, 0xE048, right ? x + 0.4 * sp : x + this.tw(g, e.txt, sp * 1.4, { style: 'italic bold' }) + 0.4 * sp, y + 0.6 * sp, 0.6);
  },
  // dynamics 'p -> f' label of a hairpin when the user asked to see the levels (e.lv)
  levelsLabel(g, x, y, e) {
    const sp = this.sp; this.text(g, (e.lf || e.v0) + ' → ' + (e.lt || e.v1), x, y, sp * 1.1, { family: 'sans-serif', style: 'italic' });
  },
};
