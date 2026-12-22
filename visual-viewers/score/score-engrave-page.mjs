// Engraver mixin: page geometry, title block, text frames, part extraction. MIT.
import { pageOf } from './score-model.mjs?v=ea6c3712';
import { pageSizeMm } from './score-glyphs.mjs?v=65187dec';

export const pageMixin = {
  // Geometry of a page rendered Wpx pixels wide. sp (staff space in px) follows hdr.page.staff (staff height mm) and scale.
  pageGeometry(Wpx) {
    const pg = pageOf(this.hdr), [wmm, hmm] = pageSizeMm(pg), pxmm = Wpx / wmm, sp = Math.max(2, pxmm * (pg.staff || 7) / 4 * (pg.scale || 100) / 100);
    const ml = (pg.ml ?? 15) * pxmm, mr = (pg.mr ?? 15) * pxmm, mt = (pg.mt ?? 15) * pxmm, mb = (pg.mb ?? 15) * pxmm;
    return { pg, wmm, hmm, pxmm, sp, W: Wpx, H: hmm * pxmm, ml, mr, mt, mb, cw: Wpx - ml - mr, ch: hmm * pxmm - mt - mb, sysgap: (typeof pg.sysgap === 'number' ? pg.sysgap * sp : 4 * sp), mirror: !!pg.mirror };
  },
  // Title block (title, subtitle, composer, lyricist, arranger). Returns the height used; 0 when the score has no titles.
  titleBlock(g, x, y, w) {
    const h = this.hdr, sp = this.sp; let yy = y; g.fillStyle = this.ink;
    const row = (role, txt, size, align, bold) => {
      if (!txt) return; const f = this.fontFor(role, size, 'Georgia, serif', bold ? 'bold' : '');
      const ax = align === 'c' ? x + w / 2 : align === 'r' ? x + w : x;
      const save = g.fillStyle; if (f.color) g.fillStyle = f.color;
      this.text(g, txt, ax, yy + f.px, f.px, { align: align === 'c' ? 'center' : align === 'r' ? 'right' : 'left', style: f.style, family: f.family }); g.fillStyle = save; return f.px;
    };
    const t = row('title', h.title, sp * 3.2, 'c', true); if (t) yy += t * 1.35;
    const st = row('subtitle', h.subtitle, sp * 1.9, 'c'); if (st) yy += st * 1.3;
    const left = [h.lyricist, h.arranger && 'Arr. ' + h.arranger].filter(Boolean).join(' / '), c0 = yy;
    const a = row('composer', h.composer, sp * 1.7, 'r'); const b = row('lyricist', left, sp * 1.7, 'l');
    if (a || b) yy = c0 + Math.max(a || 0, b || 0) * 1.4;
    if (yy > y) yy += sp * 1.2;
    return yy - y;
  },
  footer(g, x, y, w) {
    const h = this.hdr, sp = this.sp; g.fillStyle = this.ink;
    const lines = [h.copyright, h.copyright2].filter(Boolean); lines.forEach((l, i) => this.roleText(g, l, x + w / 2, y - (lines.length - 1 - i) * sp * 1.4, 'copyright', sp * 1.1, { align: 'center', family: 'sans-serif' }));
  },
  // hdr.frames: [{page,x,y,w,h,style,txt,just}] in mm on a 1-based page number (omitted page = every page)
  drawFrames(g, geo, pageNo) {
    for (const f of this.hdr.frames || []) {
      if (f.page && f.page !== pageNo) continue;
      const x = (f.x || 0) * geo.pxmm, y = (f.y || 0) * geo.pxmm, w = (f.w || 50) * geo.pxmm;
      this.sp = geo.sp; g.fillStyle = this.ink; this.textMark(g, f.just === 'c' ? x + w / 2 : f.just === 'r' ? x + w : x, y + geo.sp * 1.6, { txt: f.txt || '', style: f.style, just: f.just, sty: f.sty || 'n', frame: f.frame }, false);
    }
  },
  // Part extraction: keep only the staves listed in part.staves. Returns {staves, measures} (measures are shallow copies).
  partView(staves, measures, part) {
    const idx = part.staves.filter(i => staves[i]);
    if (!idx.length) return { staves, measures };
    const ns = idx.map((i, q) => { const s = { ...staves[i], staff: q }; if (idx[q + 1] !== i + 1) { delete s.join; delete s.brace; delete s.connect; } return s; });
    const map = new Map(idx.map((i, q) => [i, q]));
    const nm = measures.map(m => {
      const c = { ...m, v: idx.map(i => m.v[i] || [[]]) };
      if (m.cl) { c.cl = {}; for (const k in m.cl) if (map.has(+k)) c.cl[map.get(+k)] = m.cl[k]; }
      if (m.nostaff) c.nostaff = m.nostaff.filter(k => map.has(k)).map(k => map.get(k));
      if (m.sp) c.sp = m.sp.filter(o => map.has(o.st)).map(o => ({ ...o, st: map.get(o.st) }));
      return c;
    });
    return { staves: ns, measures: nm };
  },
};
