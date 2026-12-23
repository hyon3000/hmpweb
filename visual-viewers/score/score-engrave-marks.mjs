// Engraver mixin: articulations, ornaments, text, dynamics, tempo, chord symbols, figured bass, flow marks, lyrics, measure heads. MIT.
import { GL, GLY, DYNG, ARTIC_SPEC, cp, fontOf } from './score-glyphs.mjs?v=1e485e34';
import { WHOLE, TPQ } from './score-model.mjs?v=ea6c3712';

const DYN_OK = s => s && [...s].every(c => DYNG[c]);
const wavy = (g, x0, y0, x1, y1, amp, wl, from = 0) => { // polyline wave along a segment
  const L = Math.hypot(x1 - x0, y1 - y0), n = Math.max(2, Math.round(L / (wl / 4))), ux = (x1 - x0) / L, uy = (y1 - y0) / L, nx = -uy, ny = ux;
  g.beginPath(); for (let i = 0; i <= n; i++) { const t = i / n * L, a = Math.sin((i / 4 + from) * Math.PI * 2) * amp; const px = x0 + ux * t + nx * a, py = y0 + uy * t + ny * a; if (i) g.lineTo(px, py); else g.moveTo(px, py); } g.stroke();
};
export const wave = wavy;

export const marksMixin = {
  liftOf(r) { return r > this.aboveClear ? r - this.aboveClear + 0.5 : 0; },   // staff spaces the marks above the staff rise over notes reaching r above the top line (0.5 sp: air above the highest note)
  aboveClear: 1.7,   // notes reaching no more than this many staff spaces above the top line leave the row of marks above the staff where it is (chord symbols sit 2.2 sp above)
  fontFor(role, size, family, style) { return fontOf(this.hdr.fonts, role, size, family || 'Georgia, serif', style, this.sp); },
  // text with a font role; returns width
  roleText(g, str, x, y, role, defSize, o = {}) {
    const f = this.fontFor(role, defSize, o.family, o.style); const save = g.fillStyle; if (f.color) g.fillStyle = f.color;
    this.text(g, str, x, y, f.px, { style: f.style, family: f.family, align: o.align }); g.fillStyle = save;
    return this.tw(g, str, f.px, { style: f.style, family: f.family });
  },
  frame(g, x, y, w, h, kind) {
    g.strokeStyle = this.ink; g.lineWidth = 1;
    if (kind === 'circle') { const rr = Math.max(w, h) / 2; g.beginPath(); g.arc(x + w / 2, y + h / 2, rr, 0, 7); g.stroke(); } else { g.beginPath(); g.moveTo(x, y); g.lineTo(x + w, y); g.lineTo(x + w, y + h); g.lineTo(x, y + h); g.closePath(); g.stroke(); }
  },
  drawDyn(g, x, y, str, scale = 0.8, align = 'l') {
    const sp = this.sp; g.fillStyle = this.ink;
    if (this.font && DYN_OK(str)) {
      const adv = { p: 1.45, m: 2.0, f: 1.4, r: 1.2, s: 1.1, z: 1.1, n: 1.4 };
      let w = 0; for (const c of str) w += adv[c] * sp * scale; if (align === 'c') x -= w / 2;
      for (const c of str) { this.glyph(g, DYNG[c], x, y, scale); x += adv[c] * sp * scale; }
      return w;
    }
    const px = sp * 1.7; const w = this.tw(g, str, px, { style: 'italic bold' }); this.text(g, str, align === 'c' ? x - w / 2 : x, y, px, { style: 'italic bold' }); return w;
  },
  // ---- chord symbols and guitar diagrams
  chordRuns(c) {
    let root = c.r, q = c.q || '', bass = c.b, s = c.s;
    if (s) { const m = /^([A-G][#b♯♭]?)(.*?)(?:\/([A-G][#b♯♭]?))?$/.exec(s.trim()); if (m) { root = m[1]; q = m[2]; bass = m[3]; } else return [{ t: s }]; }
    const runs = [], acc = t => t.replace('♯', '#').replace('♭', 'b');
    const pushAcc = t => { const a = acc(t); runs.push({ t: a[0] }); if (a[1]) runs.push({ a: a[1] }); };
    if (root) pushAcc(root);
    if (q || c.alt) { const full = q + (c.alt || ''); const parts = full.split(/([#b])(?=\d|\))/); parts.forEach((p, i) => { if (i % 2) runs.push({ a: p, sup: 1 }); else if (p) runs.push({ t: p, sup: !!root && i > 0 }); }); }
    if (bass) { runs.push({ t: '/' }); pushAcc(bass); }
    return runs;
  },
  chordSymbol(g, x, y, c, size) {
    const sp = this.sp; let xx = x; g.fillStyle = this.ink;
    const f = this.fontFor('chord', size, 'sans-serif', 'bold');
    for (const r of this.chordRuns(c)) {
      if (r.t !== undefined) { this.text(g, r.t, xx, y - (r.sup ? 0.35 * sp : 0), r.sup ? f.px * 0.8 : f.px, { style: f.style, family: f.family }); xx += this.tw(g, r.t, r.sup ? f.px * 0.8 : f.px, { style: f.style, family: f.family }); }
      else { if (this.font) this.glyph(g, r.a === '#' ? GL['#'] : GL.b, xx, y - (r.sup ? 0.7 : 0.55) * sp, 0.4); else this.text(g, r.a === '#' ? '#' : 'b', xx, y - 0.5 * sp, f.px * 0.8); xx += 0.8 * sp; }
    }
    return xx - x;
  },
  guitarDiagram(g, cx, yTop, gd) {
    const sp = this.sp, frets = gd.frets || [], n = Math.max(2, frets.length || 6), gap = 0.85 * sp, w = (n - 1) * gap, rows = 4, rh = 0.95 * sp, x0 = cx - w / 2, fr = gd.fr || 1;
    g.strokeStyle = this.ink; g.fillStyle = this.ink; g.lineWidth = 0.8;
    for (let i = 0; i < n; i++) { g.beginPath(); g.moveTo(x0 + i * gap, yTop); g.lineTo(x0 + i * gap, yTop + rows * rh); g.stroke(); }
    for (let j = 0; j <= rows; j++) { g.lineWidth = j === 0 && fr <= 1 ? Math.max(2, sp * 0.3) : 0.8; g.beginPath(); g.moveTo(x0, yTop + j * rh); g.lineTo(x0 + w, yTop + j * rh); g.stroke(); }
    if (fr > 1) this.text(g, String(fr), x0 + w + 0.3 * sp, yTop + 0.75 * rh, sp * 1.0, { family: 'sans-serif' });
    if (gd.barre) { const b = gd.barre, a = Math.min(b.from, b.to), z = Math.max(b.from, b.to); g.lineWidth = rh * 0.6; g.beginPath(); g.moveTo(x0 + a * gap, yTop + (b.fret - fr + 0.5) * rh); g.lineTo(x0 + z * gap, yTop + (b.fret - fr + 0.5) * rh); g.stroke(); g.lineWidth = 1; }
    frets.forEach((f, i) => {
      const xx = x0 + i * gap;
      if (f === 'x' || f < 0) { g.lineWidth = 0.9; g.beginPath(); g.moveTo(xx - 0.25 * sp, yTop - 0.7 * sp); g.lineTo(xx + 0.25 * sp, yTop - 0.2 * sp); g.moveTo(xx + 0.25 * sp, yTop - 0.7 * sp); g.lineTo(xx - 0.25 * sp, yTop - 0.2 * sp); g.stroke(); }
      else if (f === 0) { g.lineWidth = 0.9; g.beginPath(); g.arc(xx, yTop - 0.45 * sp, 0.22 * sp, 0, 7); g.stroke(); }
      else { g.beginPath(); g.arc(xx, yTop + (f - fr + 0.5) * rh, 0.3 * sp, 0, 7); g.fill(); }
    });
  },
  // ---- measure-level things above the first visible staff
  drawMeasureHead(g, C, mp, first) {
    const sp = this.sp, { P, x0, cx, xr } = mp, m = P.m, st = P.st, topY = C.tops[C.firstVis] - this.liftAbove(C, C.firstVis, m.end ? C.L.sys.a : mp.k, m.end ? C.L.sys.b - 1 : mp.k), hdr = this.hdr, pg = hdr.page || {};
    g.fillStyle = this.ink; g.strokeStyle = this.ink;
    if (!this.manual && m.bl && m.bl !== 'single') this.barlineAt(g, C, x0 + 0.3 * sp, m.bl, C.staves, true);
    if (m.rs && !this.manual) this.repeatStart(g, C, x0 + 0.1 * sp);
    // measure number
    const mode = pg.num === undefined ? 'system' : pg.num;
    let label = null;
    if (m.nn !== undefined) label = m.nn === '' ? null : String(m.nn);
    else if (mode !== 'none') {
      const num = m.m + (pg.numstart != null ? pg.numstart : 1) - (this.pickOffset || 0) + (P.nadj || 0);   // nadj: nocnt / mno of this and earlier bars
      if (mode === 'every' || (mode === 'system' && first) || (typeof mode === 'number' && mode > 0 && (m.m - (this.pickOffset || 0)) % mode === 0 && m.m >= (this.pickOffset || 0)) || (/^\d+$/.test(String(mode)) && (num - 1) % +mode === 0)) label = String(num);
      if (m.pick && !first) label = null;
    }
    if (label && !this.manual) { g.fillStyle = this.ink === '#111' ? '#666' : '#aaa'; this.text(g, label, x0 + 0.15 * sp, topY - 1.4 * sp, sp * 1.1, { family: 'sans-serif' }); g.fillStyle = this.ink; }
    // editor-only hint (never printed or exported: only the editor's view passes opts.hint): a bar whose length differs from the time signature gets its length in orange and a thin orange line under it
    const hint = C.opts && C.opts.hint;
    if (hint && !this.manual && m.act && !m.pick && !(m.act[0] * st.ts[1] === st.ts[0] * m.act[1]) && !(hint.skip === m.m && m.act[0] * st.ts[1] < st.ts[0] * m.act[1])) {
      const txt = m.act[0] + '/' + m.act[1], lw = label ? this.tw(g, label, sp * 1.1, { family: 'sans-serif' }) + 0.5 * sp : 0, bot = C.tops[C.lastVis] + 4 * sp + 2.6 * sp;
      g.fillStyle = '#e07800'; this.text(g, txt, x0 + 0.15 * sp + lw, topY - 1.4 * sp, sp * 1.1, { family: 'sans-serif', style: 'bold' });
      g.strokeStyle = '#e07800'; g.lineWidth = Math.max(1, sp * 0.18); g.beginPath(); g.moveTo(x0 + 0.3 * sp, bot); g.lineTo(xr - 0.3 * sp, bot); g.stroke(); g.fillStyle = this.ink; g.strokeStyle = this.ink;
    }
    // tempo mark
    let chordUp = C.hasChord0 ? 2.6 * sp : 0;
    if (st.tmpNew && m.tmpv !== 0 && m.v[0]) {   // marks above the first note of the staff push the tempo mark up (only measures that show a tempo are scanned)
      let nAbove = 0; for (const vv of m.v[0]) { const e0 = vv[0]; if (e0 && e0.ar) for (const a of e0.ar) if (/^(trill|mord|prall|turn|fer|breath|caesura|marc|stress|upbow|downbow|stopped|open|snap)/.test(a)) nAbove++; }
      if (nAbove) chordUp += (1.2 + 1.5 * nAbove) * sp;
    }
    let ty = topY - 3.2 * sp - chordUp; const hasVolta = !!m.end;
    if (hasVolta) ty = topY - 5.0 * sp - chordUp;
    if (st.tmpNew && m.tmpv !== 0) this.ghosted((m.ghv || []).includes('p'), () => this.tempoMark(g, cx + 0.2 * sp, ty, { bpm: m.tmp || st.tmp, base: m.tmpb, dots: m.tmpd, n: m.tmpn, txt: m.tmpt }));
    // volta
    if (m.end) {
      const preps = C.L.preps, prev = preps[mp.k - 1] && mp.k - 1 >= C.L.sys.a ? preps[mp.k - 1].m.end : null, next = preps[mp.k + 1] && mp.k + 1 < C.L.sys.b ? preps[mp.k + 1].m.end : null;
      const same = prev && prev.join() === m.end.join(), cont = next && next.join() === m.end.join();
      const yv = topY - 3.4 * sp; g.lineWidth = 1; g.beginPath(); g.moveTo(x0 + 0.5, yv); g.lineTo(xr - 0.5, yv);
      if (!same) { g.moveTo(x0 + 0.5, yv + 1.3 * sp); g.lineTo(x0 + 0.5, yv); }
      if (!cont && !m.endc) { g.moveTo(xr - 0.5, yv); g.lineTo(xr - 0.5, yv + 1.3 * sp); }
      g.stroke();
      if (!same) this.text(g, m.endt || m.end.join(',') + '.', x0 + 0.6 * sp, yv + 1.1 * sp, sp * 1.1, { family: 'sans-serif' });
    }
    // flow marks
    (m.fl || []).forEach((f, i) => this.flowMark(g, f, cx + i * 6 * sp, topY - 2.2 * sp, 'l'));
    (m.fl2 || []).forEach((f, i) => this.flowMark(g, f, xr - 0.6 * sp - i * 6 * sp, topY - 2.2 * sp, 'r'));
    void WHOLE;
  },
  tempoMark(g, x, y, o) {
    const sp = this.sp, px = sp * 1.5; g.fillStyle = this.ink;
    let xx = x;
    if (o.txt) { this.text(g, o.txt, xx, y, px, { family: 'sans-serif', style: 'bold' }); xx += this.tw(g, o.txt, px, { family: 'sans-serif', style: 'bold' }) + sp * 0.8; }
    if (o.vis === 0) return;
    if (o.bpm || o.n) {
      const base = o.base || 4, dots = o.dots || 0, glyph = base === 1 ? GL.noteW : base === 2 ? GL.noteH : base === 8 ? GL.note8 : base === 16 ? GL.note16 : GL.noteQ;
      if (this.font) { this.glyph(g, glyph, xx, y, 0.5); xx += 1.0 * sp; for (let d = 0; d < dots; d++) { this.glyph(g, GL.dot, xx - 0.1 * sp, y, 0.8); xx += 0.5 * sp; } } else xx += 1.0 * sp;
      const unit = WHOLE / base * (2 - 1 / (1 << dots)) / TPQ;
      const num = o.n || Math.round((o.bpm || 120) / unit);
      this.text(g, '= ' + num, xx + 0.2 * sp, y, px, { family: 'sans-serif' });
    }
  },
  flowMark(g, f, x, y, align) {
    const sp = this.sp; g.fillStyle = this.ink;
    const TXT = { tocoda: 'To Coda', fine: 'Fine', dc: 'D.C.', ds: 'D.S.', dcalfine: 'D.C. al Fine', dsalfine: 'D.S. al Fine', dcalcoda: 'D.C. al Coda', dsalcoda: 'D.S. al Coda', capo: 'Capo', ptp: 'Play to point' };
    if (f === 'segno' || f === 'segnoVar') { if (this.font) this.glyph(g, GL.segno, align === 'r' ? x - 2 * sp : x, y + 0.6 * sp, 0.9); else this.text(g, 'S', x, y, sp * 2); return; }
    if (f === 'coda' || f === 'codaVar') { if (this.font) this.glyph(g, f === 'codaVar' ? GL.codaSquare : GL.coda, align === 'r' ? x - 2.4 * sp : x, y + 0.6 * sp, 0.9); else this.text(g, 'O', x, y, sp * 2); return; }
    const t = TXT[f] || f; this.text(g, t, x, y, sp * 1.4, { family: 'Georgia, serif', style: 'italic bold', align: align === 'r' ? 'right' : 'left' });
    if (f === 'tocoda' && this.font) this.glyph(g, GL.coda, align === 'r' ? x - this.tw(g, t, sp * 1.4, { style: 'italic bold' }) - 2.6 * sp : x + this.tw(g, t, sp * 1.4, { style: 'italic bold' }) + 0.4 * sp, y + 0.6 * sp, 0.6);
  },
  // Staff spaces the marks above staff s must rise over the notes of the measures a..b (indexes of preps): 0 for notes inside the usual clear space above the staff.
  // The same per-measure reach (ext.up) that sizes the gap above the staff, so a lifted mark never leaves its own gap.
  liftAbove(C, s, a, b) {
    const up = C.L.ext && C.L.ext.up && C.L.ext.up[s]; if (!up) return 0; let r = 0;
    for (let i = Math.max(a, C.L.sys.a); i <= b && i < C.L.sys.b; i++) if (up[i] > r) r = up[i];
    return this.liftOf(r) * this.sp;
  },
  // ---- all per-staff marks of one measure
  drawMarks(g, C, P, s, top, posX, L1, marks, mp, staff) {
    const sp = this.sp, bottom = top + 4 * sp, m = P.m, ext = C.L.ext || { below: [] }, sb = ((ext.shiftB && ext.shiftB[s]) || 0) * sp, below0 = bottom + 3.4 * sp + sb;   // sb: low notes of this system push the marks under the staff further down
    g.fillStyle = this.ink; g.strokeStyle = this.ink;
    const ta = top - this.liftAbove(C, s, mp.k, mp.k);   // ta: the 'top' of the marks above the staff, raised over the high notes of this measure
    let chordRow = false;
    // note-attached marks
    for (const r of L1) {
      const e = r.e; if (r.grace) continue;
      const hx = r.x + (r.hw || 0) / 2;
      this.collectLyrics(C, s, top, r);
      if (e.dyn) this.drawDyn(g, r.x, below0, e.dyn);
      if (e.dv) this.text(g, e.dv, r.x, below0, sp * 1.6, { style: 'italic bold', family: 'Georgia, serif' });
      if (e.cs || e.csg) { chordRow = true; if (e.csg) this.guitarDiagram(g, hx, ta - 6.1 * sp, e.csg); if (e.cs) this.chordSymbol(g, r.x - 0.2 * sp, e.csg ? ta - 7.7 * sp : ta - 2.2 * sp, { s: e.cs }, sp * 1.7); }
      if (e.fb) this.figured(g, hx, bottom + 3.0 * sp + sb, e.fb);
    }
    // marks (text kinds, tempo, chord ...)
    for (const it of marks) {
      const e = it.e, x = posX(e.t === 'tempo' && e.at != null ? e.at : it.t) + (e.x ? e.x * sp : 0), yo = e.y ? -e.y * sp : 0;
      if (C.opts?.hits) { const below = e.pos === 'b' || (e.k === 'x' && e.dyn && !e.txt) || e.t === 'dyn', w = Math.max(3, 1.5 + 0.7 * String(e.txt ?? e.dyn ?? e.v ?? e.t ?? '').length) * sp; (C.opts.hits.marks ||= []).push({ m: m.m, s, v: it.v, i: it.i, x: x - 0.3 * sp, w, y0: below ? bottom + 1.2 * sp + yo : ta - 3.4 * sp + yo, y1: below ? bottom + 4.8 * sp + yo : ta - 0.4 * sp + yo, key: m.m + ':' + s + ':' + it.v + ':' + it.i, t: it.t }); }
      if (e.k === 'x') {
        if (e.dyn && !e.txt) { this.drawDyn(g, x, below0 + yo, e.dyn); continue; }
        if (e.vis === 0) continue;
        this.textMark(g, x, e.pos === 'b' ? bottom + 4.4 * sp + sb + yo : ta - 2.2 * sp - (chordRow ? 2.4 * sp : 0) + yo, e, e.pos === 'b');
        continue;
      }
      if (e.k !== 'o') continue;
      switch (e.t) {
        case 'text': case 'expr': case 'pstyle': {
          if (e.vis === 0) continue; const below = e.pos ? e.pos === 'b' : e.t === 'expr';
          const txt = e.t === 'pstyle' ? (e.style || e.txt || '') : (e.txt || '');
          this.textMark(g, x, below ? bottom + 4.4 * sp + sb + yo : ta - 2.2 * sp - (chordRow ? 2.4 * sp : 0) + yo, { ...e, txt, sty: e.t === 'pstyle' || e.t === 'expr' ? 'i' : e.sty }, below); break;
        }
        case 'dyn': this.drawDyn(g, x, (e.pos === 'a' ? ta - 2.2 * sp : below0) + yo, e.v || '', 0.8); break;
        case 'tempo': {
          if (s !== C.firstVis) break;   // a tempo belongs to the whole score: drawn once, above the top staff
          const y = ta - 3.2 * sp - (s === C.firstVis && P.m.end ? 1.8 * sp : 0);
          const txt = [e.txt, e.var && e.var !== 'fermata-delay' ? (e.var === 'a-tempo' ? 'a tempo' : e.var === 'rit' ? 'rit.' : e.var === 'accel' ? 'accel.' : e.var) : null].filter(Boolean).join(' ');
          if (e.vis === 0 && !txt) break;
          this.tempoMark(g, x, y, { bpm: e.bpm, base: e.base, dots: e.bd, txt, vis: e.vis }); break;
        }
        case 'rehearsal': { const t = String(e.txt || ''), px = sp * 1.8, w = this.tw(g, t, px, { style: 'bold', family: 'sans-serif' }), y = ta - (P.st.tmpNew && s === C.firstVis ? 6.2 : 3.6) * sp - (s === C.firstVis && C.hasChord0 ? 2.6 * sp : 0); this.text(g, t, x, y, px, { style: 'bold', family: 'sans-serif' }); this.frame(g, x - 0.5 * sp, y - 1.4 * sp, w + sp, 2.0 * sp, e.circle ? 'circle' : e.box === 0 ? 'none' : 'box'); break; }
        case 'flow': { const fy = ta - 2.2 * sp - (e.u === 1 && s === C.firstVis && P.st.tmpNew && it.t === 0 ? 1.8 * sp : 0), right = e.u === 1 && e.f !== 'segno' && e.f !== 'coda'; if (e.u === 1 && e.txt) this.flowMarkU(g, e, x, fy, right); else this.flowMark(g, e.f, x, fy, right ? 'r' : 'l'); break; }
        case 'pbend': if (e.vis !== 0) this.pbendMark(g, x, ta - 1.4 * sp, e); break;
        case 'chord': { chordRow = true; if (e.gd) this.guitarDiagram(g, x + sp, ta - 6.1 * sp, e.gd); this.chordSymbol(g, x, e.gd ? ta - 7.7 * sp : ta - 2.2 * sp, e, sp * 1.7); break; }
        case 'fb': this.figured(g, x, bottom + 3.0 * sp + sb, e.f || []); break;
        case 'fingering': (e.f || []).forEach((t, i) => this.text(g, String(t), x, ta - (1.4 + i * 1.3) * sp, sp * 1.2, { family: 'sans-serif' })); break;
        case 'string': (Array.isArray(e.s) ? e.s : [e.n ?? e.s]).forEach((t, i) => this.circled(g, x, ta - (1.6 + i * 1.8) * sp, String(t))); break;
        case 'breath': if (this.font) this.glyph(g, e.style === 'tick' ? GL.breathTick : e.style === 'salzedo' ? GL.breathSalzedo : GL.breathComma, x, ta - 0.4 * sp); else this.text(g, ',', x, top, sp * 2); break;
        case 'caesura': if (this.font) this.glyph(g, GL.caesura, x, top + 0.4 * sp); else this.text(g, '//', x, top, sp * 2); break;
        case 'fermata': if (this.font) this.glyph(g, e.style === 'short' ? GL.fermataShortA : e.style === 'long' ? GL.fermataLongA : GL.fermataA, x - 1.0 * sp, ta - 1.4 * sp); break;
        case 'bar': { const sv = C.segs; C.segs = e.all ? sv.filter(q => q.a <= s && s <= q.z) : [{ a: s, z: s }]; if (e.u === 1 && e.style === 'repstart') this.barlineAt(g, C, x - 2.6 * sp, 'repstart', C.staves, false); else if (e.u === 1 && /^rep(end|both)$|^(double|final)$/.test(e.style || '')) this.barlineAt(g, C, x - 1.0 * sp, e.style, C.staves, false); else this.barlineAt(g, C, x - (e.u === 1 ? 0.8 : 0.6) * sp, e.style || 'single', C.staves, false); C.segs = sv; break; }
        case 'clef': this.drawClef(g, e.c, x - 2.4 * sp, top, 0.75, staff); break;
        case 'key': { const clef = it.clef; if (e.u === 1) { const nat = it.pk ? require_natural(clef, it.pk, e) : []; this.keyMark(g, e, it, x, top, staff, clef, require_keyEntries(clef, e.ks || 0, e.ka), nat); break; } this.drawKey(g, require_keyEntries(clef, e.ks || 0, e.ka), clef, x - ((e.ka ? 3 : Math.abs(e.ks || 0)) * 1.1 + 0.6) * sp, top, staff); break; }
        case 'time': this.drawTime(g, { ts: e.ts, tsd: e.tsd, tsa: e.tsa }, x - (e.u === 1 ? (e.tsa ? 3 + 1.8 * e.tsa.length : 3.4) : 3) * sp, top, staff); break;
        case 'cue': if (e.txt || e.name) this.text(g, String(e.txt || e.name), x, ta - 2.2 * sp, sp * 1.2, { style: 'italic', family: 'Georgia, serif' }); break;
        case 'bend': this.bendArrow(g, x, ta - 0.5 * sp, e); break;
        case 'harm': if (e.txt || e.kind) this.text(g, e.txt || (e.kind === 'art' ? 'A.H.' : e.kind === 'pinch' ? 'P.H.' : e.kind === 'tap' ? 'T.H.' : 'N.H.'), x, ta - 1.6 * sp, sp * 1.2, { style: 'italic' }); break;
        case 'pedalpt': if (this.font) { if (e.s === 'up') this.glyph(g, GL.pedUp, x, below0 + 1 * sp, 0.8); else this.glyph(g, GL.pedPed, x, below0 + 1 * sp, 0.8); } else this.text(g, e.s === 'up' ? '*' : 'Ped.', x, below0 + sp, sp * 1.6, { style: 'italic' }); break;
        case 'instr': if (e.name) this.text(g, String(e.name), x, ta - 2.2 * sp, sp * 1.3, { style: 'italic', family: 'Georgia, serif' }); break;
        case 'fmark': if (e.txt) this.text(g, String(e.txt), x, ta - 2.2 * sp, sp * 1.2, { style: 'italic' }); break;
        default: break;
      }
    }
    void m; void ext;
  },
  textMark(g, x, y, e, below) {
    const sp = this.sp, size = sp * 1.5, role = e.style || 'text', f = this.fontFor(role, size, 'Georgia, serif', e.sty === 'b' ? 'bold' : e.sty === 'i' || (!e.sty && !below) ? 'italic' : e.sty === 'bi' ? 'italic bold' : 'italic');
    const lines = String(e.txt || '').split('\n'); g.fillStyle = f.color || this.ink;
    const w = Math.max(...lines.map(l => this.tw(g, l, f.px, { style: f.style, family: f.family }))), just = e.just || 'l';
    const x0 = just === 'c' ? x - w / 2 : just === 'r' ? x - w : x;
    lines.forEach((l, i) => this.text(g, l, x0, y + i * f.px * 1.15, f.px, { style: f.style, family: f.family }));
    if (e.frame && e.frame !== 'none') this.frame(g, x0 - 0.4 * sp, y - f.px * 0.95, w + 0.8 * sp, f.px * 1.3 * lines.length, e.frame);
    g.fillStyle = this.ink;
  },
  circled(g, x, y, t) { const sp = this.sp; g.strokeStyle = this.ink; g.lineWidth = 0.8; g.beginPath(); g.arc(x + 0.4 * sp, y - 0.4 * sp, 0.75 * sp, 0, 7); g.stroke(); this.text(g, t, x + 0.4 * sp, y, sp * 1.1, { align: 'center', family: 'sans-serif' }); },
  figured(g, x, y, fb) {
    const sp = this.sp; g.fillStyle = this.ink; (Array.isArray(fb) ? fb : [fb]).forEach((t, i) => { const s = String(t).replace(/^b$/, '♭').replace(/#/g, '♯'); this.text(g, s, x, y + i * 1.3 * sp, sp * 1.3, { align: 'center', family: 'serif' }); });
  },
  bendArrow(g, x, y, e) {
    const sp = this.sp; g.strokeStyle = this.ink; g.fillStyle = this.ink; g.lineWidth = 1;
    const pts = e.pts || [[0, 0], [0.5, 1]], rel = e.release; const W = 4 * sp, H = 2.4 * sp;
    g.beginPath(); pts.forEach((p, i) => { const px = x + p[0] * W, py = y - Math.min(1, p[1] / 2) * H; if (i) g.lineTo(px, py); else g.moveTo(px, py); }); g.stroke();
    const l = pts[pts.length - 1], ex = x + l[0] * W, ey = y - Math.min(1, l[1] / 2) * H, d = rel ? 1 : -1;
    this.poly(g, [[ex, ey], [ex - 0.4 * sp, ey - d * 0.8 * sp], [ex + 0.4 * sp, ey - d * 0.8 * sp]]);
  },
  // ---- articulations / ornaments / techniques on a note or rest
  // The plan (placeMarks) for the marks of one record; cached on it. It is the same plan the staff gap uses, so the marks never leave the room reserved for them.
  // Also leaves r.artUp / r.artDn (outer edge of the articulations, px): slurs start outside of them.
  markPlan(r, top, ids, nFing = 0, nStr = 0) {
    if (r.plan) return r.plan; const sp = this.sp, e = r.e, rel = y => (y - top) / sp, ys = r.ys;
    if (!ids) { ids = (e.ar || []).slice(); if (e.nd) for (const q of e.nd) if (q && q.ar) for (const a of q.ar) if (!ids.includes(a)) ids.push(a); }
    const slur = !!(e.sl || e.sl2 || r.inSlur), tied = e.k === 'n' ? !!e.tie : !!(e.tie || (e.nd && e.nd.some(q => q && q.tie)));
    const slurU = e.sld ? e.sld === 'u' : r.dir !== 'u', tieU = tied && this.tieUp(r, e), arc = slur || tied ? { u: (slur && slurU) || (tied && tieU), l: (slur && !slurU) || (tied && !tieU), mid: r.inSlur && !e.sl } : null;   // mid: a note inside a slur: the slur passes outside its marks
    const pl = placeMarks(ids, { yMin: rel(Math.min(...ys)), yMax: rel(Math.max(...ys)), tip: r.tip !== undefined ? rel(r.tip) : null, up: r.rest ? false : r.up !== false, rest: !!r.rest, band: r.band && { up: rel(r.band.up), dn: rel(r.band.dn) }, arc }, nFing, nStr);
    r.artUp = pl.artUp == null ? undefined : top + pl.artUp * sp; r.artDn = pl.artDn == null ? undefined : top + pl.artDn * sp;
    r.markUp = pl.mu == null ? undefined : top + pl.mu * sp; r.markDn = pl.md == null ? undefined : top + pl.md * sp;   // outer edge of all marks above / below the note (a slur over the note passes outside them)
    return r.plan = pl;
  },
  drawArtics(g, C, r, top, color, staff) {
    const sp = this.sp, e = r.e; let ids = (e.ar || []).slice();
    if (e.nd) for (const q of e.nd) if (q && q.ar) for (const a of q.ar) if (!ids.includes(a)) ids.push(a);
    const fg = e.fg || (e.nd && e.nd.some(q => q && q.fing) ? e.nd.map(q => q && q.fing) : null), sn = e.sn || (e.nd && e.nd.some(q => q && q.str != null && q.fret == null) ? null : null);
    if (!ids.length && !fg && !sn) return;
    g.fillStyle = color; g.strokeStyle = color;
    const ys = r.ys, yMin = Math.min(...ys), yMax = Math.max(...ys);
    const cxm = r.xL !== undefined ? (r.xL + r.xR) / 2 : (r.restX !== undefined ? r.restX + 0.6 * sp : r.x + 0.6 * sp);
    const arr = fg ? (Array.isArray(fg) ? fg : [fg]) : [], at = q => top + q * sp;
    const fgOne = fg && arr.length === ys.length && ys.length > 1;   // one fingering per head, written beside the heads
    const pl = this.markPlan(r, top, ids, fg && !fgOne ? arr.length : 0, sn ? (Array.isArray(sn) ? sn.length : 1) : 0);
    let fi = 0, si = 0;
    for (const p of pl) {
      const sp_ = ARTIC_SPEC[p.id], y = at(p.y);
      if (p.id === '@fg') { const t = arr[fi++]; if (t != null && t !== '') this.text(g, String(t), cxm, y + 0.3 * sp, sp * 1.1, { align: 'center', family: 'sans-serif' }); continue; }
      if (p.id === '@sn') { this.circled(g, cxm - 0.4 * sp, y, String((Array.isArray(sn) ? sn : [sn])[si++])); continue; }
      if (!sp_) continue;
      if (sp_.g) {
        const glyphIdx = p.side === 'l' ? 1 : 0;
        if (sp_.pos === 'stem' && !this.font) { g.beginPath(); g.arc(cxm, y, sp * 0.22, 0, 7); g.fill(); continue; }
        const w = ({ stac: 0.4, stacc: 0.4, acc: 1.3, ten: 1.3, marc: 1.1, portato: 1.2, stress: 1.0, unstress: 1.2, caesura: 1.4 })[p.id] ?? (p.id.startsWith('fer') ? 2.4 : /trill|mord|prall|turn/.test(p.id) ? 1.9 : 1.1);
        if (sp_.pos === 'right') { if (this.font) this.glyph(g, sp_.g[0], (r.xR || r.x) + 0.6 * sp, top + 0.6 * sp, 1); else this.text(g, '*', cxm, top + 0.6 * sp, sp * 2); continue; }
        const gx = cxm - w * sp / 2;
        if (this.font) this.glyph(g, sp_.g[glyphIdx], gx, y, 1); else this.text(g, '*', cxm, y, sp * 2);
        if (sp_.acc && this.font) this.glyph(g, GL[sp_.acc], cxm + 1.0 * sp, y - 1.0 * sp, 0.5);
        if (sp_.t2) this.text(g, sp_.t2, cxm + 0.8 * sp, y - 0.9 * sp, sp * 1.0, { style: 'italic', family: 'sans-serif' });
      } else if (sp_.t) {
        const w = this.tw(g, sp_.t, sp * 1.3, { style: sp_.style || '' });
        this.text(g, sp_.t, cxm - w / 2, y + 0.3 * sp, sp * 1.3, { style: sp_.style || '', family: 'Georgia, serif' });
        if (sp_.box) this.frame(g, cxm - w / 2 - 0.3 * sp, y - 0.8 * sp, w + 0.6 * sp, 1.6 * sp, 'box');
      } else if (sp_.draw) this.drawTech(g, sp_, r, cxm, { top, above: () => y, yMin, yMax, color });
    }
    if (fgOne) {
      { const ord = ys.map((y, i) => i).sort((a, b) => ys[b] - ys[a]); arr.forEach((t, i) => { if (t != null && t !== '') this.text(g, String(t), (r.xR || r.x) + 0.3 * sp, ys[ord[i]] + 0.45 * sp, sp * 1.1, { family: 'sans-serif' }); }); }
    }
  },
  drawTech(g, spec, r, x, c) {
    const sp = this.sp, d = spec.draw, yH = Math.min(...r.ys), yL = Math.max(...r.ys), yc = (yH + yL) / 2; g.lineWidth = Math.max(1, sp * 0.14);
    const xl = (r.xL !== undefined ? r.xL : r.x), xr = (r.xR !== undefined ? r.xR : r.x + sp);
    switch (d) {
      case 'trem': {
        const n = spec.n, up = r.up, sx = r.sx; const tipY = r.tip, base = r.base; const hasStem = sx !== undefined && tipY !== undefined;
        const cxs = hasStem ? sx : x, y0 = hasStem ? (up ? tipY + 1.0 * sp : tipY - 1.0 * sp) - (r.group && r.e.d >= 8 ? (up ? -1 : 1) * 0.5 * sp * 0 : 0) : yH - 1.8 * sp;
        const dir = hasStem ? (up ? 1 : -1) : -1;
        g.fillStyle = c.color; for (let i = 0; i < n; i++) { const yy = y0 + dir * i * 0.55 * sp; this.poly(g, [[cxs - 0.9 * sp, yy + 0.3 * sp], [cxs + 0.9 * sp, yy - 0.3 * sp], [cxs + 0.9 * sp, yy + 0.05 * sp], [cxs - 0.9 * sp, yy + 0.65 * sp]]); }
        void base; break;
      }
      case 'arp': case 'nonarp': {
        const ax = xl - (r.accW ? ((r.accWd ?? r.accW * 0.95) + 1.3) : 0.9) * sp - 0.3 * sp, y0 = yH - 0.4 * sp, y1 = yL + 0.4 * sp;
        if (d === 'nonarp') { g.beginPath(); g.moveTo(ax + 0.4 * sp, y0); g.lineTo(ax, y0); g.lineTo(ax, y1); g.lineTo(ax + 0.4 * sp, y1); g.stroke(); break; }
        const a = spec.dir === -1 ? y0 : y0 + (spec.dir ? 0.7 * sp : 0), b = spec.dir === 1 ? y1 : y1 - (spec.dir ? 0.7 * sp : 0);
        wavyV(g, ax, Math.min(a, b), Math.max(a, b), 0.3 * sp, 0.8 * sp);
        if (spec.dir === 1) this.poly(g, [[ax, y0 - 0.1 * sp], [ax - 0.4 * sp, y0 + 0.8 * sp], [ax + 0.4 * sp, y0 + 0.8 * sp]]);
        if (spec.dir === -1) this.poly(g, [[ax, y1 + 0.1 * sp], [ax - 0.4 * sp, y1 - 0.8 * sp], [ax + 0.4 * sp, y1 - 0.8 * sp]]);
        break;
      }
      case 'slide': { const dir = spec.dir, x1 = xl - 0.5 * sp, x0 = x1 - 2.6 * sp, y1 = yc, y0 = yc + dir * -1 * -1.2 * sp * (dir === 1 ? 1 : -1); if (spec.wavy) wavy(g, x0, yc + 1.3 * sp * dir, x1, yc, 0.18 * sp, 0.9 * sp); else { g.beginPath(); g.moveTo(x0, yc + 1.3 * sp * dir); g.lineTo(x1, y1); g.stroke(); } void y0; break; }
      case 'fall': { g.beginPath(); g.moveTo(xr + 0.3 * sp, yc); g.quadraticCurveTo(xr + 1.4 * sp, yc + 0.2 * sp, xr + 2.4 * sp, yc + 1.8 * sp); g.stroke(); break; }
      case 'doit': { g.beginPath(); g.moveTo(xr + 0.3 * sp, yc); g.quadraticCurveTo(xr + 1.4 * sp, yc - 0.2 * sp, xr + 2.4 * sp, yc - 1.8 * sp); g.stroke(); break; }
      case 'scoop': { g.beginPath(); g.moveTo(xl - 2.4 * sp, yc + 1.8 * sp); g.quadraticCurveTo(xl - 1.2 * sp, yc + 0.2 * sp, xl - 0.3 * sp, yc); g.stroke(); break; }
      case 'plop': { g.beginPath(); g.moveTo(xl - 2.4 * sp, yc - 1.8 * sp); g.quadraticCurveTo(xl - 1.2 * sp, yc - 0.2 * sp, xl - 0.3 * sp, yc); g.stroke(); break; }
      case 'bend': this.bendArrow(g, x, c.top - 0.5 * sp, { pts: spec.rel ? [[0, 1], [1, 0]] : spec.dbl ? [[0, 0], [0.5, 2], [1, 0]] : [[0, 0], [1, 1]], release: spec.rel }); break;
      case 'vib': { const y = c.above(); const w = (spec.wide ? 5 : 3.2) * sp; if (spec.saw) { g.beginPath(); for (let i = 0; i <= 8; i++) { const xx = x - w / 2 + i * w / 8, yy = y + (i % 2 ? -0.4 : 0.4) * sp; if (i) g.lineTo(xx, yy); else g.moveTo(xx, yy); } g.stroke(); } else wavy(g, x - w / 2, y, x + w / 2, y, (spec.wide ? 0.5 : 0.3) * sp, 0.8 * sp); break; }
      case 'tongue': { const y = c.above(); g.fillStyle = c.color; for (let i = 0; i < spec.n; i++) { g.beginPath(); g.arc(x + (i - (spec.n - 1) / 2) * 0.7 * sp, y, 0.2 * sp, 0, 7); g.fill(); } break; }
      case 'breath': { const y = c.top - 0.4 * sp; if (this.font) this.glyph(g, GL.breathComma, xr + 0.6 * sp, y); else this.text(g, ',', xr + 0.6 * sp, y, sp * 2); break; }
      default: break;
    }
  },
  // ---- lyrics
  collectLyrics(C, s, top, r) {
    (C.notesX ||= [])[s] ||= []; C.notesX[s].push(r.x + (r.hw || this.hwOf(4)) / 2);
    const e = r.e; if (!e.ly) return; const sp = this.sp, l = Array.isArray(e.ly) ? e.ly : [e.ly], ext = ((C.L.ext && C.L.ext.below[s]) || 0) + ((C.L.ext && C.L.ext.shiftB && C.L.ext.shiftB[s]) || 0);
    l.forEach((syl, k) => {
      if (!syl) return; let t = String(syl), hy = false, mel = false;
      if (/\\_$/.test(t)) t = t.slice(0, -2) + '_'; else if (/_$/.test(t)) { mel = true; t = t.slice(0, -1); }
      if (/-$/.test(t)) { hy = true; t = t.slice(0, -1); }
      t = t.replace(/~/g, '‿');
      (C.lyr[s][k] ||= []).push({ x: r.x + (r.hw || this.hwOf(4)) / 2, t, hy, mel, y: top + 4 * sp + (5.2 + ext + k * 2.4) * sp, sp, xl: r.x + (r.hw || 0) / 2 });
    });
  },
  finishLyrics(g, C) {
    const sp = this.sp; g.fillStyle = '#222'; if (this.ink !== '#111') g.fillStyle = this.ink; g.strokeStyle = g.fillStyle; g.lineWidth = Math.max(0.8, sp * 0.1);
    C.lyr.forEach((verses, s) => verses.forEach(list => {
      if (!list) return; const f = this.fontFor('lyric', sp * 1.55, 'Georgia, serif', ''); const save = g.fillStyle; if (f.color) g.fillStyle = f.color;
      for (let i = 0; i < list.length; i++) {
        const a = list[i], w = this.tw(g, a.t, f.px, { style: f.style, family: f.family }), nx = list[i + 1];
        this.text(g, a.t, a.x, a.y, f.px, { align: 'center', style: f.style, family: f.family });
        const xr = a.x + w / 2;
        if (a.hy) { const x1 = nx ? nx.x - this.tw(g, nx.t, f.px, { style: f.style, family: f.family }) / 2 : C.xEnd - sp; const mx = (xr + x1) / 2; if (x1 - xr > sp * 0.4) this.text(g, '-', mx, a.y, f.px, { align: 'center', style: f.style, family: f.family }); }
        else if (a.mel) { const lim = nx ? nx.x - this.tw(g, nx.t, f.px, { style: f.style, family: f.family }) / 2 - 0.4 * sp : Infinity, xs = (C.notesX && C.notesX[s] || []).filter(v => v > a.x + 0.1 && v < (nx ? nx.x - 0.5 * sp : Infinity)), x1 = Math.min(lim, xs.length ? xs[xs.length - 1] + 0.8 * sp : xr + 2 * sp, C.xEnd - sp); if (x1 > xr + 0.3 * sp) { g.beginPath(); g.moveTo(xr + 0.2 * sp, a.y + 0.1 * sp); g.lineTo(x1, a.y + 0.1 * sp); g.stroke(); } }
      }
      g.fillStyle = save;
    }));
  },
};
// Where the marks attached to one note go, in staff spaces from the top line (downward positive). Used by drawArtics (to draw) and noteReach (staff gap).
// geo: { yMin, yMax: head extent; tip: stem end or null; up: stem up (the heads' side of the marks is below); rest; band: {up, dn} edges already taken by a tuplet bracket }
// Order outwards on each side: articulation (next to the head, never on a ledger line), ornament or technique, fermata. Returns the placements [{ id, side, y, rank, lo, hi }]
// (y: baseline of the glyph; lo/hi: its top and bottom edge) plus up/dn: the farthest edge of all marks above / below, artUp/artDn: of the articulations alone.
const MARK_H = 1.4;   // height of a text mark / technique, staff spaces
export function placeMarks(ids, geo, nFing = 0, nStr = 0) {
  const { yMin, yMax, tip, up, rest, band, arc } = geo, out = [];
  let artU = yMin - 1.15, artL = yMax + 1.15;   // next baseline of an articulation on the upper side / top edge on the lower side
  let ornU = rest ? -0.8 : Math.min(yMin, 0) - 1.3, ornL = rest ? 5.3 : Math.max(yMax, 4) + 1.3;
  if (tip != null) { if (up) ornU = Math.min(ornU, tip - 0.9); else ornL = Math.max(ornL, tip + 0.9); }
  let usedU = false, usedL = false;   // a text mark is moved off the stack edge by its own depth only once something is stacked before it (ordinary scores keep their place)
  if (band) { ornU = Math.min(ornU, band.up - 0.3); ornL = Math.max(ornL, band.dn + 0.3); usedU = band.up < Infinity; usedL = band.dn > -Infinity; }
  const list = [];
  for (const id of ids) {
    const sp_ = ARTIC_SPEC[id]; if (!sp_) continue;
    if (sp_.g && sp_.pos === 'right') { out.push({ id, side: 'r', y: 0.6, rank: 9, lo: 0.6, hi: 0.6 }); continue; }
    if (sp_.draw && sp_.draw !== 'vib' && sp_.draw !== 'tongue') { out.push({ id, side: 'n', y: 0, rank: 8, lo: 0, hi: 0 }); continue; }   // drawn by code beside the head, no stack
    const below = sp_.pos === 'below', stem = sp_.pos === 'stem', fer = id.startsWith('fer');
    let h = MARK_H; if (sp_.g) { const b = GLY[sp_.g[below ? 1 : 0]]; if (b) h = b[1] - b[0]; }
    list.push({ id, side: stem ? (up ? 'l' : 'u') : below ? 'l' : 'u', rank: stem ? 0 : fer ? 2 : 1, h, step: sp_.g ? (fer ? 1.9 : stem ? 0.95 : 1.5) : 1.5, glyph: !!sp_.g, box: !!sp_.box, stem });
  }
  for (let i = 0; i < nFing; i++) list.push({ id: '@fg', side: 'u', rank: 1, h: 1.2, step: 1.2 });
  for (let i = 0; i < nStr; i++) list.push({ id: '@sn', side: 'u', rank: 1, h: 1.8, step: 1.8 });
  list.sort((a, b) => a.rank - b.rank);
  let upE = 0, dnE = 4, artUp = null, artDn = null, arcDone = false, mu = null, md = null;
  // slurs and ties on a side: they start beside the head (outside the articulations) and rise about 1.2 sp; ornaments and fermatas go outside them
  const arcs = () => {
    if (arcDone) return; arcDone = true; if (!arc) return;
    if (arc.u) { const t = Math.min(yMin - 0.9, artUp != null ? artUp - 0.3 : Infinity) - (arc.h || 1.2); upE = Math.min(upE, t); ornU = Math.min(ornU, t - 0.9); usedU = true; }   // 0.9: the curve is steeper than 1.2 sp a sp away from its end
    if (arc.l) { const t = Math.max(yMax + 0.9, artDn != null ? artDn + 0.3 : -Infinity) + (arc.h || 1.2); dnE = Math.max(dnE, t); ornL = Math.max(ornL, t + 0.9); usedL = true; }
  };
  for (const it of list) {
    if (it.rank > 0) arcs();
    let y, lo, hi;
    if (it.side === 'u') {
      if (it.stem) {
        let b = artU; const c = b - it.h / 2;
        if (c < 0 || c > 4) b = Math.floor(c - 0.5 + 1e-9) + 0.5 + it.h / 2;   // outside the staff: in a space between two ledger lines, not on one
        usedU = true; y = b; lo = b - it.h; hi = b; artU = lo - 0.25; ornU = Math.min(ornU, lo - 0.3); artUp = artUp == null ? lo : Math.min(artUp, lo);
      } else {
        const dn_ = it.glyph ? 0 : it.box ? 0.8 : 0.3, up_ = it.glyph ? it.h : it.box ? 0.8 : 1.0;   // how far the mark reaches below / above its baseline
        y = ornU - (usedU ? dn_ : 0); usedU = true; lo = y - up_; hi = y + dn_; ornU = lo - Math.max(it.step - it.h, 0.3);
      }
      upE = Math.min(upE, lo); mu = mu == null ? lo : Math.min(mu, lo);
    } else {
      if (it.stem) {
        let t = artL; const c = t + it.h / 2;
        if (c < 0 || c > 4) t = Math.ceil(c - 0.5 - 1e-9) + 0.5 - it.h / 2;
        usedL = true; y = t; lo = t; hi = t + it.h; artL = hi + 0.25; ornL = Math.max(ornL, hi + 0.3); artDn = artDn == null ? hi : Math.max(artDn, hi);
      } else {
        const up_ = it.glyph ? 0 : it.box ? 0.8 : 0.65, dn_ = it.glyph ? it.h : it.box ? 0.8 : 0.3;
        y = ornL + (usedL ? up_ : 0); usedL = true; lo = y - up_; hi = y + dn_; ornL = hi + Math.max(it.step - it.h, 0.3);
      }
      dnE = Math.max(dnE, hi); md = md == null ? hi : Math.max(md, hi);
    }
    out.push({ id: it.id, side: it.side, y, rank: it.rank, lo, hi });
  }
  arcs();
  if (arc && arc.mid) { if (arc.u && mu != null) upE = Math.min(upE, mu - 0.6); if (arc.l && md != null) dnE = Math.max(dnE, md + 0.6); }
  out.up = upE; out.dn = dnE; out.artUp = artUp; out.artDn = artDn; out.mu = mu; out.md = md;
  return out;
}
// The key helpers live in score-engrave.mjs, which registers them here (no import cycle, so any module may be loaded first).
let _ke = () => [], _ne = () => [];
export function bindKeyHelpers(ke, ne) { _ke = ke; _ne = ne; }
function require_keyEntries(...a) { return _ke(...a); }
function require_natural(clef, pk, e) { return _ne(clef, 0, pk, e.ks || 0, e.ka); }
function wavyV(g, x, y0, y1, amp, wl) { g.beginPath(); const n = Math.max(2, Math.round((y1 - y0) / (wl / 4))); for (let i = 0; i <= n; i++) { const yy = y0 + (y1 - y0) * i / n, xx = x + Math.sin(i / 4 * Math.PI * 2) * amp; if (i) g.lineTo(xx, yy); else g.moveTo(xx, yy); } g.stroke(); }
void cp;
