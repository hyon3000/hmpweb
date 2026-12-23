// HMP score engraver: spacing, system line-breaking and drawing of measures.
// Works on any CanvasRenderingContext2D-like object (canvas, OffscreenCanvas, or SvgCtx below). MIT.
// Music symbols come from the Bravura font (SIL OFL 1.1, assets/fonts/Bravura.woff2; codepoints in score-glyphs.mjs);
// without the font simple shapes are drawn. Marks, spanners and page layout live in score-engrave-*.mjs (mixed into Engraver).
import { qaOf, accGlyph, accWidth, isMtEvent, isMicro } from './score-accidentals.mjs?v=d8381332';
import { WHOLE, TPQ, STEPS, parsePitch, midiOf, diaOf, keyAlters, evTicks, measureLen, beatTicks, clefInfo, spellMidi } from './score-model.mjs?v=ea6c3712';
import { GL, FLAG, cp, HEAD_W, headCode } from './score-glyphs.mjs?v=1e485e34';
import { marksMixin, bindKeyHelpers, placeMarks } from './score-engrave-marks.mjs?v=12d32d09';
import { keyMarkWidth } from './score-controls.mjs?v=132fbd1f';
import { ctlMixin } from './score-engrave-ctl.mjs?v=67c32a7c';
import { spansMixin } from './score-engrave-spans.mjs?v=c6e28dc6';
import { pageMixin } from './score-engrave-page.mjs?v=2ab613c2';
export { HEAD_W };

// ------------------------------------------------------------- state resolution (extends model resolveStates with key/time display state)
export function resolveStatesX(measures, staves) {
  let ts = [4, 4], ks = 0, tmp = 120, cl = staves.map(s => s.clef || 'g'), ka = null, kt = null, km = null, kd = 0, tsd = null, tsa = null;
  const out = []; let lastTmp = null;
  for (const m of measures) {
    const prev = { ts, ks, ka, cl: cl.slice(), tsd, tsa };
    if (m.ts) ts = m.ts; if (m.ks != null) ks = m.ks; if (m.tmp) tmp = m.tmp;
    if (m.cl) for (const k in m.cl) cl[+k] = m.cl[k];
    if (m.ks != null && !m.kf) { ka = m.ka || null; kt = m.kt || null; km = m.km || null; } else { if (m.ka) ka = m.ka; if (m.kt) kt = m.kt; if (m.km) km = m.km; }
    if (m.kd !== undefined) kd = m.kd;
    if (m.tsd !== undefined) tsd = m.tsd; else if (m.ts && !m.kf) tsd = null;
    if (m.tsa) tsa = m.tsa; else if (m.ts && !m.kf) tsa = null;
    const kaJ = a => a ? a.join() : '';
    const st = { ts, ks, tmp, ka, kt, km, kd, kh: m.kh ? 1 : 0, tsd, tsa, clefs: cl.slice(), prevKs: prev.ks, prevKa: prev.ka,
      tsChanged: ts[0] !== prev.ts[0] || ts[1] !== prev.ts[1] || tsd !== prev.tsd || kaJ(tsa) !== kaJ(prev.tsa),
      ksChanged: ks !== prev.ks || kaJ(ka) !== kaJ(prev.ka), clefChanged: cl.map((c, j) => c !== prev.cl[j]),
      tmpNew: (!!m.tmp && m.tmp !== lastTmp) || !!m.tmpt };
    if (m.tmp) lastTmp = m.tmp; else if (lastTmp == null) lastTmp = tmp;
    out.push(st);
  }
  return out;
}

// ------------------------------------------------------------- clef / key helpers
const CI = new Map();
export const ci = c => { let v = CI.get(c); if (!v) CI.set(c, v = clefInfo(c)); return v; };
const SH_ORDER = [3, 0, 4, 1, 5, 2, 6], FL_ORDER = [6, 2, 5, 1, 4, 0, 3];       // steps F C G D A E B / B E A D G C F
const SH_OFF = [0, -3, 1, -2, -5, -1, -4], FL_OFF = [0, 3, -1, 2, -2, 1, -3];
const keyBase = (info, flat) => { const lim = info.mid + 5, step = (flat ? FL_ORDER : SH_ORDER)[0]; let d = Math.floor(lim / 7) * 7 + step; while (d > lim) d -= 7; return d; };
// Accidentals of a key signature: [{dia, a: 1|2|-1|-2, step}] in drawing order. `ka` = explicit alters per step (C..B) overrides fifths.
export function keyEntries(clef, ks, ka) {
  const info = ci(clef), out = [];
  if (ka) {
    const sb = keyBase(info, false), fb = keyBase(info, true);
    SH_ORDER.forEach((st, i) => { if (ka[st] > 0) out.push({ dia: sb + SH_OFF[i], a: ka[st], step: st }); });
    FL_ORDER.forEach((st, i) => { if (ka[st] < 0) out.push({ dia: fb + FL_OFF[i], a: ka[st], step: st }); });
    return out;
  }
  if (ks > 7) ks -= 12; else if (ks < -7) ks += 12;
  const n = Math.min(7, Math.abs(ks || 0)), flat = ks < 0, base = keyBase(info, flat), ord = flat ? FL_ORDER : SH_ORDER, off = flat ? FL_OFF : SH_OFF;
  for (let i = 0; i < n; i++) out.push({ dia: base + off[i], a: flat ? -1 : 1, step: ord[i] });
  return out;
}
const altersOf = (ks, ka) => ka || keyAlters(ks || 0);
// Naturals that cancel the old key when the key changes to (ks, ka).
export function naturalEntries(clef, oks, oka, nks, nka) {
  const oa = altersOf(oks, oka), na = altersOf(nks, nka);
  return keyEntries(clef, oks, oka).filter(e => na[e.step] === 0 || Math.sign(na[e.step]) !== Math.sign(oa[e.step])).map(e => ({ ...e, a: 0 }));
}
const accW = a => (Math.abs(a) === 2 ? 1.6 : 1.1);

// ------------------------------------------------------------- staff geometry
export function staffKind(staff, clef) {
  const k = staff && staff.kind, b = ci(clef).base;
  if (k === 'tab' || b === 'tab' || clef === 'tab') return 'tab';
  if (k === 'perc' || b === 'p') return 'perc';
  if (k === 'rhythm' || k === 'chordchart') return k;
  return 'std';
}
export function staffLines(staff, kind) {
  if (staff && staff.lines != null) return Math.max(0, Math.min(8, staff.lines | 0));
  if (kind === 'tab') return Math.max(1, (staff.tab && staff.tab.strings && staff.tab.strings.length) || 6);
  if (kind === 'perc' && staff.perc && staff.perc.lines) return staff.perc.lines;
  if (kind === 'rhythm') return 1;
  if (kind === 'chordchart') return 0;
  return 5;
}
const strW = (s, px) => String(s).length * px * 0.62;

export class Engraver {
  constructor(o = {}) {
    this.sp = o.sp || 8; this.font = o.font !== false; this.family = o.family || 'Bravura'; this.ink = '#111'; this.paper = '#fff'; this.sel = '#1a5fd0';
    this.hdr = {}; this.staves = []; this.concert = false; this.mmr = true; this.total = 0; this.pickOffset = 0; this.ghost = '#a3a8ae';
  }
  // Score-wide context (header + staff records); the worker calls this whenever the source changes.
  setScore(hdr, staves, o = {}) { this.hdr = hdr || {}; this.staves = staves || []; this.concert = !!(o.concert ?? this.hdr.concert); this.mmr = o.mmr !== false && !(this.hdr.page && this.hdr.page.mmr === 0); this.total = o.total || 0; this.pickOffset = o.pickOffset || 0; this.manual = this.hdr.bars === 'manual'; }
  setInvert(on) { this.ink = on ? '#e8e8e8' : '#111'; this.paper = on ? '#141414' : '#fff'; this.ghost = on ? '#6f757c' : '#a3a8ae'; }
  // draw fn with the ghost colour as ink when `on` (hidden key / time / tempo shown in edit mode with "Show hidden"; the view copy carries m.ghv)
  ghosted(on, fn) { if (!on) return fn(); const o = this.ink; this.ink = this.ghost || '#a3a8ae'; try { return fn(); } finally { this.ink = o; } }
  // ------------------------------------------------------------- glyph helper
  glyph(g, code, x, y, scale = 1, color) {
    const sp = this.sp; if (color) g.fillStyle = color;
    g.font = (4 * sp * scale) + 'px ' + this.family; g.textAlign = 'left'; g.textBaseline = 'alphabetic';
    g.fillText(cp(code), x, y);
  }
  text(g, str, x, y, size, o = {}) {
    g.font = (o.style || '') + ' ' + size + 'px ' + (o.family || 'Georgia, serif'); g.textAlign = o.align || 'left'; g.textBaseline = 'alphabetic';
    g.fillText(str, x, y);
  }
  tw(g, str, size, o = {}) { g.font = (o.style || '') + ' ' + size + 'px ' + (o.family || 'Georgia, serif'); return g.measureText ? g.measureText(str).width : strW(str, size); }
  poly(g, pts) { g.beginPath(); g.moveTo(pts[0][0], pts[0][1]); for (let i = 1; i < pts.length; i++) g.lineTo(pts[i][0], pts[i][1]); g.closePath(); g.fill(); }
  dots(g, x, y, n) { const sp = this.sp; for (let k = 0; k < n; k++) { if (this.font) this.glyph(g, GL.dot, x + k * 0.7 * sp, y); else { g.beginPath(); g.arc(x + k * 0.7 * sp, y, sp * 0.2, 0, 7); g.fill(); } } }
  // tie/slur crescent
  arc(g, x0, y0, x1, y1, h, th) {
    const sp = this.sp, mx = (x0 + x1) / 2, my = (y0 + y1) / 2, t = th != null ? Math.max(1.2, th * 2.2) : Math.max(1.2, sp * 0.3);
    g.beginPath(); g.moveTo(x0, y0); g.quadraticCurveTo(mx, my + h * 2, x1, y1);
    g.quadraticCurveTo(mx, my + h * 2 + (h > 0 ? t : -t), x0, y0); g.closePath(); g.fill();
  }
  yOf(clef, top, dia) { return top + 2 * this.sp + (ci(clef).mid - dia) * this.sp / 2; }

  // ------------------------------------------------------------- measure preparation (onsets, accidentals, per-item clef/key state)
  prepMeasure(m, st, staves, o = {}) {
    const sp = this.sp, ts = st.ts, len = measureLen(m, ts), beat = beatTicks(ts), hdr = this.hdr;
    const on = new Map();
    const items = staves.map(() => []);
    const need = t => { let x = on.get(t); if (!x) on.set(t, x = { lead: 0, lyr: 0, trail: 0, right: 0, solid: false }); return x; };
    const info = staves.map(() => ({})), accAll = [];
    for (let s = 0; s < staves.length; s++) {
      const staff = staves[s], sv = m.v[s] || [[]], flat = [];
      const clef0 = st.clefs[s], kind = staffKind(staff, clef0);
      info[s] = { kind, lines: staffLines(staff, kind) };
      const shift = this.concert && staff.tw ? Math.round((staff.tw.chr * 7) % 12) : 0;
      const sh = shift > 6 ? shift - 12 : shift < -6 ? shift + 12 : shift;
      let kalt = st.ka || keyAlters(wrapKs(this.concert ? st.ks + sh : st.ks));
      for (let vi = 0; vi < sv.length; vi++) {
        let t = 0, lastT = 0; const run = [];
        for (let i = 0; i < sv[vi].length; i++) {
          const e = sv[vi][i], it = { v: vi, i, e, t, mark: e.k === 'x' || e.k === 'o', gn: 0, gk: 0 };
          if (e.gr) { if (e.gt === 'after') { it.t = lastT; it.after = true; } else run.push(it); } else { for (let k = 0; k < run.length; k++) { run[k].gn = run.length; run[k].gk = k; } run.length = 0; if (!it.mark) lastT = t; }
          flat.push(it);
          if (!e.gr) t += evTicks(e);
        }
        for (let k = 0; k < run.length; k++) { run[k].gn = run.length; run[k].gk = k; }
        // after-grace order index
        let ak = 0; for (const it of flat) if (it.v === vi && it.after) it.gk = ak++;
      }
      const pri = it => (it.e.k === 'o' && (it.e.t === 'clef' || it.e.t === 'key' || it.e.t === 'time')) ? 0 : 1;
      flat.sort((a, b) => a.t - b.t || pri(a) - pri(b) || a.v - b.v || a.i - b.i);
      let clef = clef0; const state = new Map(this.manual && o.accIn && o.accIn[s] && !st.ksChanged ? o.accIn[s] : []);   // manual bars: accidentals last until the next user barline or key change
      const ptied = o.tieIn || null; accAll[s] = state;
      for (const it of flat) {
        const e = it.e; it.acc = null; it.clef = clef;
        if (e.k === 'o' && e.t === 'clef' && e.c) { clef = e.c; it.clef = clef; }
        if (e.k === 'o' && e.t === 'key') { it.pk = kalt; kalt = e.ka || keyAlters(e.ks || 0); state.clear(); }
        if (this.manual && e.k === 'o' && e.t === 'bar' && e.u === 1 && e.style !== 'none') state.clear();
        if (e.k === 'n' || e.k === 'c') {
          const strs = e.k === 'n' ? [e.p] : e.p; let pps = strs.map(parsePitch);
          if (this.concert && staff.tw) pps = pps.map(p => transposeP(p, staff.tw));
          // exact alteration in quarter tones (score-accidentals.mjs); after a concert-pitch respelling only the quarter-tone remainder is kept
          pps.forEach((p, k) => { const q0 = qaOf(e, k); p.q = this.concert && staff.tw ? 2 * p.alter + (isMicro(q0) ? (q0 < 0 ? -1 : 1) : 0) : q0; });
          it.pp = pps; it.acc = []; it.accMode = [];
          if (isMtEvent(e)) it.mtH = pps.map(p => !isMicro(p.q));   // heads of a quarter-tone stem that are not quarter tones themselves (hint tint)
          pps.forEach((p, k) => {
            const nd = e.nd && e.nd[k], mode = (nd && nd.acc) || e.acc || null;
            const key = diaOf(p), cur = state.has(key) ? state.get(key) : 2 * kalt[p.step];
            let show = p.q !== cur || e.fa || mode === 'show' || mode === 'par' || mode === 'cour';
            if (mode === 'hide') show = false;
            if (ptied && !state.size && ptied.has(it.v + ':' + strs[k]) && it.t === 0 && mode !== 'show') show = false;
            if (show) { it.acc.push(p.q); it.accMode.push(mode === 'par' || mode === 'cour' ? 'par' : ''); } else { it.acc.push(null); it.accMode.push(''); }
            state.set(key, p.q);
          });
        }
        const ox = need(it.t);
        // right extent of a note head / rest with its augmentation dots: the next column may not start inside it, however far the bar is squeezed
        if (e.k === 'r' || e.k === 'n' || e.k === 'c') ox.right = Math.max(ox.right, ((e.k === 'r' ? 1.4 : 1.18) + (e.dt ? (e.k === 'r' ? 0.5 : 0.4) + 0.6 * e.dt : 0)) * sp);
        if (it.acc && it.acc.some(a => a !== null)) ox.lead = Math.max(ox.lead, (1.3 + 0.9 * Math.max(0, it.acc.filter(a => a !== null).length > 3 ? 1 : 0) + it.acc.reduce((s, a) => s + (a === null ? 0 : Math.max(0, accWidth(a) - 0.95)), 0)) * sp);
        if (it.gn && !it.after) ox.lead = Math.max(ox.lead, (it.gn * 1.7 + 0.4) * sp);
        if (it.after) ox.trail = Math.max(ox.trail, (it.gk + 1) * 1.5 * sp);
        if (e.ly) { const l = Array.isArray(e.ly) ? e.ly : [e.ly]; for (const x of l) ox.lyr = Math.max(ox.lyr, (String(x).replace(/[-_]$/, '').length * 0.75 + 0.9) * sp); }
        if (e.cs) ox.lyr = Math.max(ox.lyr, (String(e.cs).length * 0.8 + 0.8) * sp);
        if (e.k === 'x' && e.txt) ox.lyr = Math.max(ox.lyr, Math.min(e.txt.length, 12) * 0.5 * sp + 0.6 * sp);
        if (e.k === 'o') {
          if (e.t === 'clef') ox.lead = Math.max(ox.lead, 2.6 * sp);
          else if (e.t === 'key') ox.lead = Math.max(ox.lead, e.u ? (keyMarkWidth(e, it.pk) + 0.5) * sp : ((e.ka ? 3 : Math.abs(e.ks || 0)) * 1.1 + 1) * sp);
          else if (e.t === 'time') ox.lead = Math.max(ox.lead, e.u ? (e.tsa ? 3 + 1.8 * e.tsa.length : 3.4) * sp : 3 * sp);
          else if (e.t === 'chord' && (e.s || e.r)) ox.lyr = Math.max(ox.lyr, ((e.s || e.r + (e.q || '')).length * 0.8 + 0.8) * sp);
          else if (e.t === 'bar') ox.lead = Math.max(ox.lead, e.u ? (e.style === 'repstart' || e.style === 'repboth' ? 3.2 : e.style === 'repend' || e.style === 'double' || e.style === 'final' ? 2.2 : 1.2) * sp : 0.8 * sp);
        } else if (!it.mark && !it.after) ox.solid = true;
        if (info[s].kind === 'tab' && (e.k === 'n' || e.k === 'c')) { it.tab = this.tabOf(staff, e, it.pp); const w = Math.max(...it.tab.map(q => String(q.fret).length)); ox.lyr = Math.max(ox.lyr, (w * 0.8 + 0.8) * sp); }
        items[s].push(it);
      }
    }
    // onsets: marks that do not sit on a note/rest/lead-bearing onset do not create spacing
    const keys = [...on.keys()].filter(t => { const x = on.get(t); return x.solid || x.lead > 0; }).sort((a, b) => a - b);
    const onsets = keys.map(t => ({ t, lead: on.get(t).lead, lyr: on.get(t).lyr, trail: on.get(t).trail, right: on.get(t).right }));
    const gapFor = d => sp * (2.4 + 1.55 * Math.log2(Math.max(1, d / (TPQ / 8))));
    let pos = 0; const posOf = new Map(); const mst = m.mst > 0 ? m.mst : 1;   // mst = stretch factor of this bar (Measure properties)
    for (let k = 0; k < onsets.length; k++) {
      const x = onsets[k]; pos += x.lead + (k === 0 ? 0.8 * sp : 0); x.pos = pos; posOf.set(x.t, pos);
      const next = k + 1 < onsets.length ? onsets[k + 1].t : len;
      x.gap = Math.max(gapFor(Math.max(TPQ / 8, next - x.t)), x.lyr, x.trail + 1.6 * sp, x.right + 0.6 * sp, 2.2 * sp) * mst;
      pos += x.gap;
    }
    const content = Math.max(pos, 4 * sp * Math.max(1, len / TPQ) * 0.6 * mst);
    const kcount = (this.keyShown(st) ? Math.max(...st.clefs.map((c, s) => keyEntries(c, st.ks + this.ksShift(this.staves[s]), st.ka).length)) : 0);
    const ncount = st.ksChanged && !st.kh && st.prevKs !== undefined ? Math.max(...st.clefs.map((c, s) => naturalEntries(c, st.prevKs + this.ksShift(this.staves[s]), st.prevKa, st.ks + this.ksShift(this.staves[s]), st.ka).length)) : 0;
    const pre = (st.ksChanged ? ((kcount + ncount) * 1.1 + 1) * sp : 0) + (st.tsChanged ? this.timeWidth(st) : 0) + (st.clefChanged.some(Boolean) ? 2.6 * sp : 0);
    const P = { accOut: this.manual ? accAll : null, m, st, len, beat, onsets, posOf, content, pre, natural: pre + content + 1.2 * sp, items, info, hidden: false, mmr: 0, keyW: st.ksChanged ? ((kcount + ncount) * 1.1 + 1.4) * sp : 0 };
    return P;
  }
  keyShown(st) { return !st.kd && !st.kh; }   // kd = stateful 'show key' switch; kh = per-measure view flag (hv:['k'] in view mode)
  ksShift(staff) { if (!this.concert || !staff || !staff.tw || !staff.tw.chr) return 0; const sh = Math.round((staff.tw.chr * 7) % 12); return sh > 6 ? sh - 12 : sh < -6 ? sh + 12 : sh; }
  timeWidth(st) { const n = st.tsd === 'none' ? 0 : st.tsd === 'add' || st.tsa ? 3 + 1.8 * (st.tsa ? st.tsa.length : 1) : Math.max(String(st.ts[0]).length, String(st.ts[1]).length) * 1.7 / 1 + 1.4; return n * this.sp; }
  tabOf(staff, e, pps) {
    const tuning = (staff.tab && staff.tab.strings || ['E2', 'A2', 'D3', 'G3', 'B3', 'E4']).map(s => midiOf(parsePitch(s))), capo = (staff.tab && staff.tab.capo) || 0, maxf = (staff.tab && staff.tab.frets) || 24;
    const used = new Set(), out = [];
    pps.forEach((p, k) => {
      const nd = e.nd && e.nd[k], src = nd || e;
      if (src.fret != null && src.str != null) { const ix = tuning.length - src.str; out.push({ str: ix, fret: src.fret }); used.add(ix); return; }
      const mi = midiOf(p); let best = null;
      for (let i = tuning.length - 1; i >= 0; i--) { const f = mi - tuning[i] - capo; if (f >= 0 && f <= maxf && !used.has(i)) { if (!best || f < best.fret) best = { str: i, fret: f }; } }
      if (!best) best = { str: 0, fret: Math.max(0, mi - tuning[0]) };
      used.add(best.str); out.push(best);
    });
    return out;
  }
  // Prepare all measures of a block. ms = measures from the previous keyframe on, sts = resolveStatesX over ms, off = index of the first measure of this block.
  prepBlock(ms, sts, off, staves) {
    const preps = []; let mmrLeft = 0, prevM = null, nadj = (ms[0] && ms[0].nadj) || 0;   // nadj: shift of the measure numbers at the keyframe (nocnt / mno of earlier bars)
    const depth = staves.map(() => []);
    for (let i = 0; i < ms.length; i++) {
      const m = ms[i]; nadj += m.mno || 0; const nadjHere = nadj; if (m.nocnt) nadj--;
      if (i >= off) {
        let tieIn = null;
        if (prevM) { tieIn = new Set(); prevM.v.forEach((sv, s) => sv.forEach((voice, vi) => { for (let k = voice.length - 1; k >= 0; k--) { const e = voice[k]; if (e.k === 'n' || e.k === 'c') { if (e.k === 'n' && e.tie) tieIn.add(vi + ':' + e.p); else if (e.k === 'c') e.p.forEach((p, q) => { if (e.tie || (e.nd && e.nd[q] && e.nd[q].tie)) tieIn.add(vi + ':' + p); }); break; } } })); }
        const P = this.prepMeasure(m, sts[i], staves, { tieIn, accIn: this.manual ? this._accIn(ms, sts, i, staves, preps) : null }); P.nadj = nadjHere;
        P.slurIn = depth.map(a => a.slice()); P.prevM = prevM;
        if (this.mmr) {
          if (mmrLeft > 0 && !m.mmr && !m.mmb && !hasNotes(m)) { P.hidden = true; mmrLeft--; }
          else { mmrLeft = 0; const run = mmrRun(ms, i); if (run > 1) { P.mmr = run; mmrLeft = run - 1; P.natural = P.pre + 7 * this.sp; P.content = 5 * this.sp; } }
        }
        preps.push(P);
      } else if (this.mmr) { if (m.mmb) mmrLeft = 0; if (mmrLeft > 0) mmrLeft--; if (m.mmr > 1) mmrLeft = mmrRun(ms, i) - 1; }
      m.v.forEach((sv, s) => sv.forEach((voice, vi) => { let d = depth[s][vi] || 0; for (const e of voice) { if (e.sl === 1) d++; else if (e.sl === -1) d = Math.max(0, d - 1); } depth[s][vi] = d; }));
      prevM = m;
    }
    return preps;
  }
  // ------------------------------------------------------------- layout
  nameWidth(staves, first) {
    const sp = this.sp; let w = 0;
    for (const s of staves) { if (s.vis === 0) continue; const t = first ? s.name : s.abbr; if (t) w = Math.max(w, strW(t, sp * 1.5)); }
    return w ? w + 1.2 * sp : 0;
  }
  headerWidth(st, staves, first) {
    const sp = this.sp, kmax = this.keyShown(st) ? Math.max(0, ...st.clefs.map((c, s) => keyEntries(c, st.ks + this.ksShift(this.staves[s]), st.ka).length)) : 0;
    return this.nameWidth(staves, first) + (3.6 + kmax * 1.1 + 0.8) * sp + (first || st.tsChanged ? this.timeWidth(st) : 0) + (this.groupDepth(staves) * 1.1) * sp;
  }
  groupDepth(staves) { const g = this.hdr.groups; return (g && g.length ? 1 + (g.length > 1 ? 1 : 0) : 0); }
  layoutBlock(preps, staves, width, firstGlobal = false) {
    const sp = this.sp, systems = []; let i = 0;
    const vis = preps.filter(p => !p.hidden);
    while (i < preps.length) {
      while (i < preps.length && preps[i].hidden) i++;
      if (i >= preps.length) break;
      const first = i === 0 && firstGlobal || (i > 0 && false);
      const hdr = this.headerWidth(preps[i].st, staves, first);
      let w = hdr, j = i;
      while (j < preps.length) {
        if (preps[j].hidden) { j++; continue; }
        const nat = preps[j].natural - (j === i ? preps[j].pre : 0);
        const court = preps[j + 1] && preps[j + 1].st.ksChanged && !preps[j + 1].hidden ? preps[j + 1].keyW : 0;
        if (j > i && w + nat + court > width) break;
        if (j > i && breakBefore(preps[j])) break;
        w += nat; j++;
      }
      while (j < preps.length && preps[j].hidden) j++;
      const room = width - hdr, nat = w - hdr, sc = sumContent(preps, i, j);
      let f = (room - (nat - sc)) / Math.max(1, sc);
      const isLast = j >= preps.length, forced = !isLast && breakBefore(preps[j]);
      if (!(f > 0) || ((isLast || forced) && f > 1.35)) f = Math.min(Math.max(f, .6), (isLast || forced) ? 1.0 : 3);
      f = Math.min(f, 3.2);
      f = Math.max(f, 0.8);   // never squeeze columns below 80% of their spacing: notes, rests and dots would run into each other (an over-full bar runs past the line instead)
      if (this.hdr.page && this.hdr.page.just === 0) f = Math.min(f, 1.0);
      const court = preps[j] && preps[j].st.ksChanged ? preps[j].keyW : 0;
      systems.push({ a: i, b: j, f, hdr, first, court, pb: !!(preps[i].m.pb || hasBreak(preps[i], 'page')) });
      i = j;
    }
    void vis;
    return systems;
  }
  // number of lyric verses used per staff (highest verse index holding text)
  verseCount(preps, staves) { return staves.map((s, k) => { let n = 0; for (const P of preps) for (const it of P.items[k]) { const l = it.e.ly; if (!l) continue; if (Array.isArray(l)) { for (let q = l.length - 1; q >= n; q--) if (l[q]) { n = q + 1; break; } } else if (l && n < 1) n = 1; } return n; }); }
  extents(preps, staves, verses) {
    const n = staves.length, above = new Array(n).fill(0), below = new Array(n).fill(0); let topExtra = false;
    // reach of the note heads, stems, flags and beams beyond the five lines, per measure (staff spaces; cheap: one pass over the items already prepared)
    const up = staves.map(() => new Float32Array(preps.length)), dn = staves.map(() => new Float32Array(preps.length));
    const dep = staves.map(() => ({}));   // open slur depth per voice, per staff
    for (let pi = 0; pi < preps.length; pi++) {
      const P = preps[pi];
      if (P.hidden) continue;
      const m = P.m; if (m.end || m.rehearsal || m.tmpt || P.st.tmpNew || (m.fl && m.fl.length) || (m.fl2 && m.fl2.length)) topExtra = true;
      for (let s = 0; s < n; s++) { const r = this.noteReach(P.items[s], staves[s], dep[s]); up[s][pi] = r[0]; dn[s][pi] = r[1]; }
      for (let s = 0; s < n; s++) for (const it of P.items[s]) {
        const e = it.e;
        if (e.cs || (e.k === 'o' && e.t === 'chord')) above[s] = Math.max(above[s], e.csg || e.gd ? 8.5 : 2.6);
        if (e.k === 'o' && e.t === 'chord' && e.gd) above[s] = Math.max(above[s], 8.5);
        if (e.fb || (e.k === 'o' && e.t === 'fb')) below[s] = Math.max(below[s], 2.6 * ((e.fb || e.f || []).length || 1));
        if (e.k === 'x' && e.txt && e.pos !== 'b') above[s] = Math.max(above[s], 1.8);
        if (e.k === 'o' && (e.t === 'text' || e.t === 'expr' || e.t === 'rehearsal' || e.t === 'flow' || e.t === 'tempo' || e.t === 'pstyle')) { if (s === 0) topExtra = true; else above[s] = Math.max(above[s], 2); }
        if (e.k === 'o' && (e.t === 'ottava' || e.t === 'trill' || e.t === 'bracket')) above[s] = Math.max(above[s], 2.4);
        if (e.k === 'o' && e.t === 'pedal') below[s] = Math.max(below[s], 2.6);
        if (e.fg || e.sn) above[s] = Math.max(above[s], 1.4);
      }
    }
    for (let s = 0; s < n; s++) { const k = P0kind(preps, s); if (k === 'tab') { above[s] = Math.max(above[s], 1.5); below[s] = Math.max(below[s], 1.5); } }
    return { above, below, topExtra, bt: staves.map(s => (s.bt || 0)), bb: staves.map(s => (s.bb || 0)), up, dn };
  }
  // How far (staff spaces) the notes of one staff in one measure reach above the top line / below the bottom line: heads, ledger lines, stems (ending at the
  // middle line at least, as engraved), flags and beams, and what is attached to them: articulations, ornaments, fermatas (placeMarks, the plan the drawing uses),
  // slurs, ties and tuplet brackets. The stem direction is the engraver's own rule; with several voices both directions are assumed.
  // dep: the open slur depth per voice of this staff, carried from measure to measure.
  noteReach(items, staff, dep) {
    if (staffKind(staff, staff.clef || 'g') === 'tab') return [0, 0];
    let up = 0, dn = 0, voices = 0, seen = 0, gs = null;   // gs: side(s) of the slur from the grace notes just before the next note
    for (const it of items) if (it.pp && !(seen & (1 << (it.v & 15)))) { seen |= 1 << (it.v & 15); voices++; }
    // runs of beamed notes (eighths and shorter, one voice): their stems follow the beam, so the extreme pitches of the run decide where the stems end
    const run = new Map(); { let cur = null, cv = -1;
      for (const it of items) { const e = it.e; if (!it.pp || !it.pp.length || e.k === 'r' || e.gr || !(e.d >= 8)) { cur = null; continue; }
        if (!cur || cv !== it.v) { cur = { hi: -1e9, lo: 1e9 }; cv = it.v; } const mid = ci(it.clef).mid; for (const p of it.pp) { const d = diaOf(p) - mid; if (d > cur.hi) cur.hi = d; if (d < cur.lo) cur.lo = d; } run.set(it, cur); } }
    for (const it of items) {
      const e = it.e; if (!it.pp || !it.pp.length || e.k === 'r') continue;
      const mid = ci(it.clef).mid, y = d => 2 + (mid - d) / 2; let hi = -1e9, lo = 1e9;
      for (const p of it.pp) { const d = diaOf(p); if (d > hi) hi = d; if (d < lo) lo = d; }
      const yTop = y(hi), yBot = y(lo), grace = e.gr ? 0.65 : 1;
      up = Math.max(up, 0.6 - yTop); dn = Math.max(dn, yBot - 4 + 0.6);
      const stems = !(e.d <= 1 && e.d !== 0.25 && e.d !== 0.125), len = (e.d >= 128 ? 6 : e.d >= 32 ? 4.6 : 3.5) * grace + (e.d >= 8 ? 1.6 : 0.2);
      const dir = e.st === 'u' || e.st === 'd' ? e.st : voices > 1 ? 'b' : (hi - mid) + (lo - mid) < 0 ? 'u' : 'd';
      if (stems) {
        if (dir !== 'd') up = Math.max(up, -Math.min(yTop - len, 2));
        if (dir !== 'u') dn = Math.max(dn, Math.max(yBot + len, 2) - 4);
      }
      if (e.gr) { if (!it.after && e.gt !== 'after' && (e.gsl !== undefined ? e.gsl : e.gt === 'app')) gs = dir === 'd' ? 'u' : dir === 'u' ? 'l' : 'b'; continue; }
      const gSide = gs; gs = null;
      // attached marks
      let ids = e.ar ? e.ar.slice() : []; if (e.nd) for (const q of e.nd) if (q && q.ar) for (const a of q.ar) if (!ids.includes(a)) ids.push(a);
      const tied = e.k === 'n' ? !!e.tie : !!(e.tie || (e.nd && e.nd.some(q => q && q.tie))), vd = dep && (dep[it.v] || 0);
      const slur = !!(e.sl || e.sl2 || vd > 0), midSlur = !e.sl && vd > 0; if (dep) { if (e.sl === 1) dep[it.v] = (dep[it.v] || 0) + 1; else if (e.sl === -1 && dep[it.v] > 0) dep[it.v]--; }
      if (!ids.length && !slur && !tied && !e.tp && !gSide) continue;
      const fg = e.fg ? (Array.isArray(e.fg) ? e.fg.length : 1) : 0;
      const both = dir === 'b' || (e.st !== 'u' && e.st !== 'd' && e.d >= 8);   // beamed notes take the direction of their group: either
      for (const upStem of both ? [true, false] : [dir === 'u']) {
        let arc2; const rn = run.get(it), tTop = rn ? Math.min(yTop, y(rn.hi + mid)) : yTop, tBot = rn ? Math.max(yBot, y(rn.lo + mid)) : yBot;   // beamed: the stem ends follow the beam of the run
        const tip = stems ? (upStem ? Math.min(tTop - len, 2) : Math.max(tBot + len, 2)) : null;
        const slurU = e.sld ? e.sld === 'u' : both ? null : dir !== 'u', arc = slur || tied ? { u: slurU == null || slurU, l: slurU == null || !slurU, mid: midSlur } : null;
        if (gSide) { const a2 = arc || { u: false, l: false }; if (gSide !== 'l') a2.u = true; if (gSide !== 'u') a2.l = true; a2.h = 2.0; arc2 = a2; } else arc2 = arc;
        let band = null; if (e.tp) { const ty = upStem ? Math.min(yTop, tip == null ? yTop : tip) - 1.3 : Math.max(yBot, tip == null ? yBot : tip) + 1.3; band = upStem ? { up: ty - 0.7, dn: -Infinity } : { up: Infinity, dn: ty + 0.7 }; if (upStem) up = Math.max(up, -(ty - 0.7)); else dn = Math.max(dn, ty + 0.7 - 4); }
        const pl = placeMarks(ids, { yMin: yTop, yMax: yBot, tip, up: upStem, rest: false, band, arc: arc2 }, fg, e.sn ? 1 : 0);
        up = Math.max(up, -pl.up); dn = Math.max(dn, pl.dn - 4);
      }
    }
    return [up, dn];
  }
  // The extents of one system: the whole-score marks extents plus the note reach of the measures of THIS system (a loud outlier elsewhere adds nothing here).
  sysExt(ext, sys) {
    if (!ext || !ext.up || !sys) return ext;
    if (sys.xe && sys.xe.src === ext) return sys.xe;
    const reach = a => a.map(v => { let m = 0; for (let i = sys.a; i < sys.b; i++) if (v[i] > m) m = v[i]; return m; });
    const reachUp = reach(ext.up), reachDown = reach(ext.dn);
    return sys.xe = { ...ext, src: ext, reachUp, reachDown, shiftB: reachDown.map(v => Math.max(0, v - 1.8)) };
  }
  staffHeights(staves, verses, ext) {
    const sp = this.sp;
    return staves.map((s, k) => {
      const e = ext || { above: [], below: [], bt: [], bb: [] };
      const base = k === 0 ? (ext && ext.topExtra ? 7.5 : 4.5) : 5.5;
      const lines = staffLines(s, staffKind(s, s.clef || 'g')), box = Math.max(4, lines - 1);
      const size = (s.size || 100) / 100;
      // bt/bb are NWC boundary units (half staff spaces): they set a minimum clear space, they do not add to the content-driven space
      // minAbove/minBelow: the content-driven tightest clear space; sa/sb: the user's explicit space above/below (FORMAT.md "Spacing")
      const ru = (e.reachUp && e.reachUp[k]) || 0, rd = (e.reachDown && e.reachDown[k]) || 0;   // note reach beyond the lines in this system: the gap grows to hold it, never less
      return { above: Math.max(base + (e.above[k] || 0), (e.bt[k] || 0) / 2, ru + 1.2 + (e.above[k] || 0), ru > this.aboveClear ? base + (e.above[k] || 0) + this.liftOf(ru) + 0.6 : 0) * sp, below: Math.max(5 + (verses[k] || 0) * 2.4 + (e.below[k] || 0), (e.bb[k] || 0) / 2, rd + 2.0 + (verses[k] || 0) * 2.4 + (e.below[k] || 0)) * sp, box: box * sp * size, lift: this.liftOf(ru) * sp, reach: ru * sp + 0.8 * sp,   // lift/reach: marks above the top staff rise by lift; notes reach 'reach' above the top line
        minAbove: Math.max(k === 0 ? (ext && ext.topExtra ? 5 : 2.5) : 2.5 + (e.above[k] || 0), ru + 0.8 + (e.above[k] || 0), ru > this.aboveClear ? 2.5 + (k === 0 ? 0 : e.above[k] || 0) + this.liftOf(ru) + 0.4 : 0) * sp, minBelow: Math.max(2.5 + (verses[k] || 0) * 2.4 + (e.below[k] || 0), rd + 0.8 + (verses[k] || 0) * 2.4 + (e.below[k] || 0)) * sp, sa: s.sa, sb: s.sb };
    });
  }
  // Vertical stacking of the visible staves of one system (px, relative to the system top): {tops, end}; end = bottom of the last staff incl. its space below.
  // Without hdr.page.stgap and sa/sb the classic automatic spacing is used. A given gap (staff spaces) is a minimum that never lets content collide; hdr.page.exact:1 makes it exact.
  stack(hts, vis, hdr) {
    const sp = this.sp, pg = ((hdr || this.hdr || {}).page) || {}, stgap = typeof pg.stgap === 'number' ? pg.stgap : null, exact = !!pg.exact;
    const fit = (want, min) => exact ? Math.max(0, want) * sp : Math.max(want * sp, min);
    const tops = new Array(hts.length).fill(0); let y = 0, prev = -1;
    for (let s = 0; s < hts.length; s++) {
      const h = hts[s]; if (!vis[s]) { tops[s] = y; continue; }
      if (prev < 0) y += typeof h.sa === 'number' ? fit(h.sa, h.minAbove * 0.5) : Math.max(h.above * 0.5 + (h.lift || 0), h.reach || 0);   // the top staff only needs half the usual space above, unless high notes (and the marks riding over them) need more
      else {
        const p = hts[prev], want = typeof h.sa === 'number' ? h.sa : typeof p.sb === 'number' ? p.sb : stgap;
        y += want == null ? p.below + h.above : fit(want, p.minBelow + h.minAbove);
      }
      tops[s] = y; y += h.box; prev = s;
    }
    if (prev >= 0) { const h = hts[prev]; y += typeof h.sb === 'number' ? fit(h.sb, h.minBelow) : h.below; }
    return { tops, end: y };
  }
  systemHeight(staves, verses, ext) {
    const h = this.staffHeights(staves, verses, ext);
    return this.stack(h, h.map(() => true)).end;
  }
  // Height drawSystem will use for this system (page layout needs it without drawing).
  systemHeightOf(L, sys) {
    const sp = this.sp, hts = this.staffHeights(L.staves, L.verses, this.sysExt(L.ext, sys)), vis = this.visibleStaves({ preps: L.preps, staves: L.staves }, sys);
    return this.stack(hts, vis).end + 2 * sp;
  }
  // visible staves of one system
  visibleStaves(L, sys) {
    const { preps, staves } = L, vis = staves.map((s, k) => s.vis !== 0);
    const first = preps[sys.a].m;
    if (first.nostaff) for (const k of first.nostaff) vis[k] = false;
    staves.forEach((s, k) => { if (s.hideEmpty && vis[k]) { let any = false; for (let q = sys.a; q < sys.b && !any; q++) any = preps[q].items[k].some(it => !it.mark && it.e.k !== 'r' || (it.mark && it.e.k === 'o' && it.e.t !== 'end')); if (!any) vis[k] = false; } });
    if (!vis.some(Boolean)) vis[0] = true;
    return vis;
  }
  // ------------------------------------------------------------- drawing
  // Draw one system. layout = {preps, sys, staves, verses, ext, spans}. Returns height used. opts: {sel:Set, cursor, hits}
  drawSystem(g, L, X, Y, W, opts = {}) {
    const sp0 = this.sp, { preps, sys, staves, verses } = L; L = { ...L, ext: this.sysExt(L.ext, sys) };
    const hts = this.staffHeights(staves, verses, L.ext);
    const vis = this.visibleStaves(L, sys), n = staves.length, hits = opts.hits;
    const stk = this.stack(hts, vis), tops = stk.tops.map(t => t + Y), boxes = new Array(n).fill(0); let yy = Y + stk.end, firstVis = -1, lastVis = -1;
    for (let s = 0; s < n; s++) if (vis[s]) { boxes[s] = hts[s].box; if (firstVis < 0) firstVis = s; lastVis = s; }
    const xEnd = X + W, ink = this.ink;
    const p0 = preps[sys.a], st0 = p0.st, firstSys = sys.first;
    const indent = this.nameWidth(staves, firstSys) + this.groupDepth(staves) * 1.1 * sp0;
    const lx = X + indent;
    const C = { g, L, staves, X, lx, Y, W, xEnd, tops, boxes, vis, hits, opts, recs: new Map(), ties: [], slurs: [], lyr: staves.map(() => []), mpos: [], n, firstVis, lastVis, hts, ink };
    // connected barline segments
    C.segs = this.segments(staves, vis);
    C.hasChord0 = preps.slice(sys.a, sys.b).some(P => P.items[firstVis].some(it => it.e.cs || (it.e.k === 'o' && it.e.t === 'chord')));

    g.strokeStyle = ink; g.fillStyle = ink;
    // staff lines (per staff)
    for (let s = 0; s < n; s++) if (vis[s]) this.drawStaffLines(g, C, s, lx, xEnd);
    // system barline, braces, brackets, names
    const yTop = tops[firstVis], yBot = tops[lastVis] + boxes[lastVis];
    g.fillStyle = ink; g.lineWidth = Math.max(1.4, sp0 * 0.18);
    for (const sg of C.segs) { g.beginPath(); g.moveTo(lx + 0.5, tops[sg.a]); g.lineTo(lx + 0.5, tops[sg.z] + boxes[sg.z]); g.stroke(); }
    this.drawGroups(g, C, lx);
    for (let s = 0; s < n; s++) if (vis[s]) { const nm = firstSys ? staves[s].name : staves[s].abbr; if (nm) { g.fillStyle = staves[s].color || ink; this.text(g, nm, X, tops[s] + boxes[s] / 2 + sp0 * 0.5, sp0 * 1.5, { family: 'Georgia, serif' }); } }
    // header: clef, key, time
    let x = lx + sp0 * 0.5; const clefW = 3.0 * sp0;
    for (let s = 0; s < n; s++) if (vis[s]) this.drawClef(g, st0.clefs[s], x, tops[s], 1, staves[s], C.segs && null);
    x += clefW;
    let kw = 0;
    const gh = preps[sys.a].m.ghv || [];
    if (this.keyShown(st0)) for (let s = 0; s < n; s++) if (vis[s] && staffKind(staves[s], st0.clefs[s]) === 'std') kw = Math.max(kw, this.ghosted(gh.includes('k'), () => this.drawKey(g, keyEntries(st0.clefs[s], st0.ks + this.ksShift(staves[s]), st0.ka), st0.clefs[s], x, tops[s], staves[s])));
    const hx = x + (kw + 0.6 * sp0);
    if (sys.first || st0.tsChanged) for (let s = 0; s < n; s++) if (vis[s] && staffKind(staves[s], st0.clefs[s]) !== 'perc' || (vis[s] && st0.tsd !== 'none')) this.ghosted(gh.includes('t'), () => this.drawTime(g, st0, hx, tops[s], staves[s]));
    // measures
    let mx = lx + (sys.hdr - this.nameWidth(staves, firstSys) - this.groupDepth(staves) * 1.1 * sp0);
    for (let k = sys.a; k < sys.b; k++) {
      const P = preps[k]; if (P.hidden) continue;
      const st = P.st, m = P.m, first = k === sys.a, last = k === sys.b - 1 || preps.slice(k + 1, sys.b).every(q => q.hidden);
      const pre = first ? 0 : P.pre, cw = P.content * sys.f;
      let width = pre + cw + 1.2 * sp0 + (last ? sys.court : 0);
      const x0 = mx, cx = x0 + pre;
      const mp = { k, P, x0, cx, cw, f: sys.f, width, xr: x0 + width };
      C.mpos[k - sys.a] = mp;
      if (!first) {
        let px = x0 + 0.2 * sp0;
        if (st.clefChanged.some(Boolean)) { for (let s = 0; s < n; s++) if (vis[s] && st.clefChanged[s]) this.drawClef(g, st.clefs[s], px, tops[s], 0.75, staves[s]); px += 2.6 * sp0; }
        const gm = m.ghv || [];
        if (st.ksChanged) px = this.ghosted(gm.includes('k'), () => this.drawKeyChange(g, C, st, px));
        if (st.tsChanged) for (let s = 0; s < n; s++) if (vis[s]) this.ghosted(gm.includes('t'), () => this.drawTime(g, st, px, tops[s], staves[s]));
      }
      const hm = { m: m.m, x0, x1: x0 + width, cx, cw, a: 0, staffs: tops.slice(), on: P.onsets.map(o => ({ t: o.t, x: cx + o.pos * sys.f })), sys: L.sysIndex, clefs: st.clefs };
      mp.hm = hm; if (hits) hits.measures.push(hm);
      this.drawMeasureHead(g, C, mp, first);
      if (P.mmr) this.drawMMR(g, C, mp);
      else for (let s = 0; s < n; s++) if (vis[s]) this.drawStaffMeasure(g, C, P, s, tops[s], cx, sys.f, hm, opts, mp);
      if (!this.manual) this.barlineAt(g, C, x0 + width, m.bar || this.endBar(m, staves), staves, false);
      mx += width;
    }
    if (sys.court && sys.b < preps.length) this.drawCourtesy(g, C, preps[sys.b], mx - sys.court);
    this.finishArcs(g, L, C);
    this.drawSpans(g, C);
    this.finishLyrics(g, C);
    if (hits) hits.systems.push({ y0: Y, y1: yy, x0: X, x1: xEnd, a: preps[sys.a].m.m, b: preps[sys.b - 1].m.m, tops: tops.slice() });
    this.sp = sp0;
    return yy - Y + 2 * sp0;
  }
  endBar(m, staves) { if (this.total && m.m === this.total - 1 && !m.bar) { const e = staves[0] && staves[0].endbar; if (e === 'final') return 'final'; if (e === 'none') return 'none'; } return 'single'; }
  // groups of consecutive visible staves joined by barlines
  segments(staves, vis) {
    const idx = staves.map((s, k) => k).filter(k => vis[k]), segs = [];
    const defined = staves.some(s => s.connect !== undefined || s.join !== undefined || s.brace) || (this.hdr.groups && this.hdr.groups.length);
    const grp = (a, b) => (this.hdr.groups || []).some(g => g.barlines !== 0 && g.style !== 'none' && g.staves.includes(a) && g.staves.includes(b));
    const joined = (a, b) => !defined || staves[a].connect || (staves[a].join && staves[a].join !== 'none') || staves[a].brace || grp(a, b);
    let cur = null;
    for (let q = 0; q < idx.length; q++) {
      const s = idx[q];
      if (!cur) cur = { a: s, z: s };
      if (q + 1 < idx.length && joined(s, idx[q + 1])) cur.z = idx[q + 1]; else { segs.push(cur); cur = null; }
    }
    return segs;
  }
  drawStaffLines(g, C, s, x0, x1) {
    const { staves, tops } = C, sp = this.sp, staff = staves[s], st0 = C.L.preps[C.L.sys.a].st, kind = staffKind(staff, st0.clefs[s]), n = staffLines(staff, kind);
    g.strokeStyle = staff.color || this.ink; g.lineWidth = Math.max(1, sp * 0.13);
    const k = (staff.size || 100) / 100, spc = sp * k, c = tops[s] + 2 * sp;
    for (let i = 0; i < n; i++) { const y = Math.round(c + (i - (n - 1) / 2) * spc) + 0.5; g.beginPath(); g.moveTo(x0, y); g.lineTo(x1, y); g.stroke(); }
    g.strokeStyle = this.ink;
  }
  drawGroups(g, C, lx) {
    const { staves, tops, boxes, vis } = C, sp = this.sp; g.strokeStyle = this.ink; g.fillStyle = this.ink;
    const range = (list) => { const ids = list.filter(k => vis[k]); if (!ids.length) return null; return [tops[ids[0]], tops[ids[ids.length - 1]] + boxes[ids[ids.length - 1]]]; };
    const draw = (style, y0, y1, depth) => {
      const x = lx - (0.7 + depth * 1.1) * sp;
      if (style === 'brace') this.brace(g, x, y0, y1);
      else if (style === 'bracket') { g.lineWidth = Math.max(2, sp * 0.45); g.beginPath(); g.moveTo(x - 0.1 * sp, y0 - 0.2 * sp); g.lineTo(x - 0.1 * sp, y1 + 0.2 * sp); g.stroke(); g.lineWidth = 1; g.beginPath(); g.moveTo(x - 0.3 * sp, y0 - 0.2 * sp); g.quadraticCurveTo(x + 0.8 * sp, y0 - 0.5 * sp, x + 0.9 * sp, y0 - 1.0 * sp); g.lineTo(x + 0.1 * sp, y0 - 0.2 * sp); g.fill(); g.beginPath(); g.moveTo(x - 0.3 * sp, y1 + 0.2 * sp); g.quadraticCurveTo(x + 0.8 * sp, y1 + 0.5 * sp, x + 0.9 * sp, y1 + 1.0 * sp); g.lineTo(x + 0.1 * sp, y1 + 0.2 * sp); g.fill(); }
      else if (style === 'line') { g.lineWidth = Math.max(1.2, sp * 0.16); g.beginPath(); g.moveTo(x + 0.4 * sp, y0); g.lineTo(x + 0.4 * sp, y1); g.stroke(); }
    };
    const done = new Set();
    (this.hdr.groups || []).forEach((gr, gi) => { const r = range(gr.staves); if (r && gr.style !== 'none') { draw(gr.style || 'bracket', r[0], r[1], gi ? 0 : 1); } for (const a of gr.staves) done.add(a); });
    for (let s = 0; s < staves.length - 1; s++) {
      const j = staves[s].join || (staves[s].brace ? 'brace' : 'none'); if (j === 'none' || !vis[s]) continue;
      let t = s + 1; while (t < staves.length && !vis[t]) t++; if (t >= staves.length) continue;
      if (j === 'brace' || j === 'bracebracket') draw('brace', tops[s], tops[t] + boxes[t], 0);
      if (j === 'bracket' || j === 'bracebracket') draw('bracket', tops[s], tops[t] + boxes[t], j === 'bracebracket' ? 1 : 0);
    }
  }
  brace(g, x, y0, y1) {
    const sp = this.sp, h = y1 - y0, mid = (y0 + y1) / 2, w = Math.min(1.6 * sp, 0.5 * sp + h * 0.03);
    g.beginPath(); g.moveTo(x + w, y0);
    g.bezierCurveTo(x - 0.2 * sp, y0 + h * 0.15, x + w * 0.9, mid - h * 0.12, x - w * 0.5, mid);
    g.bezierCurveTo(x + w * 0.9, mid + h * 0.12, x - 0.2 * sp, y1 - h * 0.15, x + w, y1);
    g.bezierCurveTo(x + w * 0.2, y1 - h * 0.12, x + w * 0.2, mid + h * 0.1, x - w * 0.9, mid);
    g.bezierCurveTo(x + w * 0.2, mid - h * 0.1, x + w * 0.2, y0 + h * 0.12, x + w, y0); g.closePath(); g.fill();
  }
  drawClef(g, clef, x, top, sc, staff) {
    const sp = this.sp, info = ci(clef); g.fillStyle = (staff && staff.color) || this.ink;
    if (info.base === 'n') return;
    const y = top + (5 - info.line) * sp, b = info.base, o = info.oct;
    let code;
    if (b === 'g') code = o === -8 ? GL.gClef8vb : o === 8 ? GL.gClef8va : o === -15 ? GL.gClef15mb : o === 15 ? GL.gClef15ma : GL.gClef;
    else if (b === 'f') code = o === -8 ? GL.fClef8vb : o === 8 ? GL.fClef8va : o === -15 ? GL.fClef15mb : o === 15 ? GL.fClef15ma : GL.fClef;
    else if (b === 'c') code = o === -8 ? GL.cClef8vb : GL.cClef;
    else if (b === 'tab') { if (this.font) this.glyph(g, GL.tabClef, x, top + 2 * sp, sc * 0.8); else this.text(g, 'TAB', x, top + 2.6 * sp, sp * 1.6 * sc, { style: 'bold', family: 'sans-serif' }); return; }
    else code = GL.pClef;
    if (b === 'p') { if (this.font) this.glyph(g, code, x + sp * 0.3, top + 2 * sp, sc); else g.fillRect(x + sp * 0.4, top + sp, 0.5 * sp, 2 * sp); return; }
    if (this.font) this.glyph(g, code, x, y, sc);
    else this.text(g, b === 'g' ? 'G' : b === 'f' ? 'F' : 'C', x, top + 3 * sp, sp * 3 * sc, { style: 'bold' });
  }
  drawKey(g, entries, clef, x, top, staff) {
    const sp = this.sp; g.fillStyle = (staff && staff.color) || this.ink; let w = 0;
    for (const e of entries) {
      const y = this.yOf(clef, top, e.dia), code = !Number.isInteger(e.a) ? accGlyph(Math.round(e.a * 2), GL) : e.a === 0 ? GL.n : e.a === 1 ? GL['#'] : e.a === -1 ? GL.b : e.a === 2 ? GL.x : GL.bb;
      if (this.font) this.glyph(g, code, x + w * sp, y); else this.text(g, e.a === 0 ? 'n' : e.a > 0 ? '#' : 'b', x + w * sp, y + sp * 0.5, sp * 2);
      w += accW(e.a);
    }
    return w * sp;
  }
  drawKeyChange(g, C, st, px) {
    const { staves, tops, vis } = C, sp = this.sp; let w = 0;
    for (let s = 0; s < staves.length; s++) if (vis[s] && staffKind(staves[s], st.clefs[s]) === 'std') {
      let x = px; const nat = naturalEntries(st.clefs[s], st.prevKs + this.ksShift(staves[s]), st.prevKa, st.ks + this.ksShift(staves[s]), st.ka);
      if (nat.length && !st.kh) x += this.drawKey(g, nat, st.clefs[s], x, tops[s], staves[s]);
      if (this.keyShown(st)) x += this.drawKey(g, keyEntries(st.clefs[s], st.ks + this.ksShift(staves[s]), st.ka), st.clefs[s], x, tops[s], staves[s]);
      w = Math.max(w, x - px);
    }
    return px + w + sp * 1.0;
  }
  drawCourtesy(g, C, nextP, x) {
    const { staves, tops, vis } = C, st = nextP.st;
    for (let s = 0; s < staves.length; s++) if (vis[s] && staffKind(staves[s], st.clefs[s]) === 'std') {
      let xx = x + this.sp * 0.3; const nat = naturalEntries(st.clefs[s], st.prevKs + this.ksShift(staves[s]), st.prevKa, st.ks + this.ksShift(staves[s]), st.ka);
      if (nat.length) xx += this.drawKey(g, nat, st.clefs[s], xx, tops[s], staves[s]);
      this.drawKey(g, keyEntries(st.clefs[s], st.ks + this.ksShift(staves[s]), st.ka), st.clefs[s], xx, tops[s], staves[s]);
    }
  }
  drawTime(g, st, x, top, staff) {
    const sp = this.sp; g.fillStyle = (staff && staff.color) || this.ink;
    const ts = st.ts, tsd = st.tsd;
    if (tsd === 'none') return;
    const digs = (str, cxm, base) => { const w = 1.7 * sp, x0 = cxm - str.length * w / 2; [...String(str)].forEach((c, i) => { if (this.font) this.glyph(g, 0xE080 + +c, x0 + i * w, base); else this.text(g, c, x0 + i * w, base, sp * 2.6, { style: 'bold' }); }); };
    if (tsd === 'c' || tsd === 'common') { if (this.font) this.glyph(g, GL.comm, x, top + 2 * sp); else this.text(g, 'C', x, top + 2.8 * sp, sp * 3, { style: 'bold' }); return; }
    if (tsd === 'cut') { if (this.font) this.glyph(g, GL.cut, x, top + 2 * sp); else this.text(g, '¢', x, top + 2.8 * sp, sp * 3, { style: 'bold' }); return; }
    if (tsd === 'num') { digs(String(ts[0]), x + 1.3 * sp, top + 3 * sp); return; }
    if (tsd === 'add' || st.tsa) {
      const grp = st.tsa || [ts[0]]; let xx = x;
      grp.forEach((n, i) => { if (i) { if (this.font) this.glyph(g, GL.tsPlus, xx, top + 2 * sp); else this.text(g, '+', xx, top + 2 * sp, sp * 2.4); xx += 1.5 * sp; } const s = String(n); digs(s, xx + s.length * 0.85 * sp, top + 2 * sp); xx += s.length * 1.7 * sp; });
      digs(String(ts[1]), x + (xx - x) / 2, top + 4 * sp); return;
    }
    const wd = Math.max(String(ts[0]).length, String(ts[1]).length) * 1.7 * sp;
    digs(String(ts[0]), x + wd / 2, top + 2 * sp); digs(String(ts[1]), x + wd / 2, top + 4 * sp);
  }
  // ---- barlines
  barlineAt(g, C, x, kind, staves, left) {
    const sp = this.sp, { segs, tops, boxes } = C; kind = kind || 'single';
    if (kind === 'none' || kind === 'invisible') return;
    g.fillStyle = this.ink; g.strokeStyle = this.ink;
    const thin = Math.max(1, sp * 0.14), thick = Math.max(2.5, sp * 0.5), gap = sp * 0.4;
    for (const sg of segs) {
      const y0 = tops[sg.a], y1 = tops[sg.z] + boxes[sg.z];
      const line = (xx, w, a = y0, b = y1) => g.fillRect(Math.round(xx - w), a, w, b - a);
      const dots = (xx) => { for (let s = sg.a; s <= sg.z; s++) if (C.vis[s]) for (const k of [1.5, 2.5]) { g.beginPath(); g.arc(xx, tops[s] + k * sp, sp * 0.25, 0, 7); g.fill(); } };
      switch (kind) {
        case 'final': case 'light-heavy': line(x, thick); line(x - gap - thin - 0.1 * sp, thin); break;
        case 'repend': line(x, thick); line(x - gap - thin - 0.1 * sp, thin); dots(x - gap - thin - 0.1 * sp - 0.9 * sp); break;
        case 'repboth': line(x + gap + thin, thin); line(x, thin); dots(x - 0.9 * sp); dots(x + gap + thin + 0.9 * sp); break;
        case 'double': line(x, thin); line(x - gap - thin, thin); break;
        case 'repstart': line(x, thick); line(x + gap + thin, thin); dots(x + gap + thin + 0.9 * sp); break;
        case 'heavy': line(x, thick); break;
        case 'heavy-heavy': line(x, thick); line(x - gap - thick, thick); break;
        case 'dashed': for (let y = y0; y < y1; y += sp * 0.9) g.fillRect(Math.round(x - thin), y, thin, Math.min(sp * 0.5, y1 - y)); break;
        case 'dotted': for (let y = y0; y <= y1; y += sp * 0.5) { g.beginPath(); g.arc(x - thin / 2, y, thin * 0.7, 0, 7); g.fill(); } break;
        case 'tick': for (let s = sg.a; s <= sg.z; s++) if (C.vis[s]) line(x, thin, tops[s] - 0.5 * sp, tops[s] + 0.5 * sp); break;
        case 'short': for (let s = sg.a; s <= sg.z; s++) if (C.vis[s]) line(x, thin, tops[s] + sp, tops[s] + boxes[s] - sp); break;
        default: line(x, thin);
      }
    }
    void left; void staves;
  }
  repeatStart(g, C, x) {
    const sp = this.sp, thin = Math.max(1, sp * 0.14), thick = Math.max(2.5, sp * 0.5), { segs, tops, boxes } = C;
    g.fillStyle = this.ink;
    for (const sg of segs) {
      const y0 = tops[sg.a], y1 = tops[sg.z] + boxes[sg.z];
      g.fillRect(Math.round(x), y0, thick, y1 - y0); g.fillRect(Math.round(x + thick + sp * 0.4), y0, thin, y1 - y0);
      for (let s = sg.a; s <= sg.z; s++) if (C.vis[s]) for (const k of [1.5, 2.5]) { g.beginPath(); g.arc(x + thick + sp * 0.4 + thin + 0.9 * sp, tops[s] + k * sp, sp * 0.25, 0, 7); g.fill(); }
    }
  }
  drawMMR(g, C, mp) {
    const sp = this.sp, { tops, boxes, staves, vis } = C, x0 = mp.cx + sp * 0.8, x1 = mp.xr - sp * 1.6;
    g.fillStyle = this.ink; g.strokeStyle = this.ink;
    for (let s = 0; s < staves.length; s++) if (vis[s]) {
      const yc = tops[s] + boxes[s] / 2; g.fillRect(x0, yc - 0.25 * sp, x1 - x0, 0.5 * sp);
      g.lineWidth = Math.max(1, sp * 0.14); g.beginPath(); g.moveTo(x0, yc - 0.9 * sp); g.lineTo(x0, yc + 0.9 * sp); g.moveTo(x1, yc - 0.9 * sp); g.lineTo(x1, yc + 0.9 * sp); g.stroke();
      const t = String(mp.P.mmr);
      if (this.font) [...t].forEach((c, i) => this.glyph(g, 0xE080 + +c, (x0 + x1) / 2 - t.length * 0.85 * sp + i * 1.7 * sp, tops[s] - 0.6 * sp, 0.9)); else this.text(g, t, (x0 + x1) / 2, tops[s] - 0.6 * sp, sp * 2, { align: 'center', style: 'bold' });
    }
  }
  // ---- one staff of one measure
  drawStaffMeasure(g, C, P, s, top, cx, f, hm, opts, mp) {
    const sp0 = this.sp, staff = C.staves[s], k = (staff.size || 100) / 100;
    this.sp = sp0 * k; const sp = this.sp;
    const m = P.m, sv = m.v[s] || [[]], items = P.items[s], info = P.info[s], kind = info.kind;
    const clefAt = it => it.clef || P.st.clefs[s];
    const multi = sv.filter(v => v.some(e => e.k === 'n' || e.k === 'c' || e.k === 'r')).length > 1;
    const posX = t => cx + this.posAt(P, t) * f;
    const byVoice = sv.map(() => []), L1 = [], marks = [];
    const hdrP = staff.perc && staff.perc.map;
    for (const it of items) {
      const e = it.e, vi = it.v;
      if (it.mark) { marks.push(it); continue; }
      const dirDef = multi ? (vi % 2 === 0 ? 'u' : 'd') : null;
      const xstOff = e.xst && C.vis[s + e.xst] ? e.xst : 0;
      const rec = { it, e, vi, x: posX(it.t), t: it.t, ys: [], dias: [], dir: e.st === 'n' ? (dirDef || null) : (e.st || dirDef), nostem: e.st === 'n', key: m.m + ':' + s + ':' + vi + ':' + it.i, grace: e.gr, cue: !!e.cue, midi: 0, clef: clefAt(it), kind, xst: xstOff, s, k: mp.k };
      if (e.gr) { C.anyG = true; if (it.after) rec.x += (1.2 + it.gk * 1.4) * sp + HEAD_W * sp; else rec.x -= ((it.gn - it.gk) * 1.7) * sp; }
      const tgtTop = xstOff ? C.tops[s + xstOff] : top, tgtClef = xstOff ? (C.L.preps[mp.k].st.clefs[s + xstOff] || rec.clef) : rec.clef;
      rec.top = tgtTop; rec.tclef = tgtClef;
      if (e.off) { rec.x += (e.off[0] || 0) * sp; rec.offy = -(e.off[1] || 0) * sp; }
      if (e.k === 'n' || e.k === 'c') {
        const pp = it.pp; rec.ps = pp;
        const mid = ci(tgtClef).mid;
        if (kind === 'perc' && !hdrP && tgtClef.startsWith('p')) rec.dias = pp.map(p => Math.max(26, Math.min(38, 30 + Math.round((midiOf(p) - 38) / 3.5))));
        else if (kind === 'rhythm' || kind === 'chordchart') rec.dias = pp.map(() => mid);
        else if (kind === 'tab') rec.dias = pp.map(() => mid);
        else rec.dias = pp.map(p => diaOf(p));
        rec.ys = rec.dias.map(d => this.yOf(tgtClef, tgtTop, d) + (rec.offy || 0));
        if (kind === 'tab') { rec.tab = it.tab; rec.ys = it.tab.map(q => top + 2 * sp + ((it.tab.length ? 0 : 0) + (staffLines(staff, 'tab') - 1) / 2 - q.str) * sp); rec.stemYs = [top - 1.0 * sp]; }
      } else if (e.k === 'r') { rec.ys = [top + 2 * sp]; rec.dias = [ci(rec.clef).mid]; }
      if (it.acc) { rec.acc = it.acc; rec.accMode = it.accMode; if (it.mtH) rec.mtH = it.mtH; }
      byVoice[vi].push(rec); L1.push(rec);
    }
    if (multi) for (const r of byVoice[1] || []) if (r.ps) for (const q of byVoice[0]) if (q.ps && Math.abs(q.t - r.t) < 1 && q.dias.some(a => r.dias.some(b => Math.abs(a - b) <= 1))) { r.shift = 1.25 * sp; break; }
    for (let vi = 0; vi < byVoice.length; vi++) this.drawVoice(g, C, P, s, top, vi, byVoice[vi], multi, opts, hm, cx, f, kind, staff);
    for (const r of L1) C.recs.set(r.key, r);
    // marks, dynamics, lyrics, chord symbols ...
    this.drawMarks(g, C, P, s, top, posX, L1, marks, mp, staff);
    // hit map
    if (opts.hits) for (const r of L1) { const ys = r.ys.length ? r.ys : [top + 2 * sp]; if (r.grace) { (opts.hits.graces ||= []).push({ m: m.m, s, v: r.vi, i: r.it.i, x: r.x - 0.3 * sp, w: HEAD_W * sp * 1.2, y0: Math.min(...ys) - 1.2 * sp, y1: Math.max(...ys) + 1.2 * sp, key: r.key, t: r.t }); continue; } opts.hits.events.push({ m: m.m, s, v: r.vi, i: r.it.i, x: r.x, w: HEAD_W * sp * 1.4, y0: Math.min(...ys) - sp, y1: Math.max(...ys) + sp, ys: r.ys.length ? r.ys.slice() : undefined, key: r.key, t: r.t }); }
    // caret
    const cur = opts.cursor;
    if (cur && cur.m === m.m && cur.s === s) {
      const vr = byVoice[cur.v] || []; let x;
      if (cur.i < vr.length) x = vr[cur.i].x - 0.7 * sp; else if (vr.length) x = vr[vr.length - 1].x + 2.4 * sp; else x = cx + 0.5 * sp;
      g.strokeStyle = '#d02020'; g.lineWidth = 1.6; g.beginPath(); g.moveTo(x, top - 2 * sp); g.lineTo(x, top + 6 * sp); g.stroke(); g.strokeStyle = this.ink;
      if (opts.hits) opts.hits.caret = { x, y: top };
    }
    this.sp = sp0;
  }
  // x position of tick t in a prepared measure (interpolates between onsets for marks that sit between notes)
  posAt(P, t) {
    const v = P.posOf.get(t); if (v !== undefined) return v;
    const o = P.onsets; if (!o.length) return 0;
    if (t <= o[0].t) return o[0].pos;
    for (let i = 0; i < o.length; i++) if (o[i].t > t) { const a = o[i - 1], b = o[i]; return a.pos + (b.pos - a.pos) * (t - a.t) / (b.t - a.t); }
    const a = o[o.length - 1], end = P.len; return a.pos + (P.content - a.pos - 1.0 * this.sp) * Math.min(1, (t - a.t) / Math.max(1, end - a.t));
  }
  hwOf(d) { const sp = this.sp; return (d === 0.125 ? 3.2 : d <= 0.5 ? 1.9 : d === 1 ? 1.68 : HEAD_W) * sp; }
  // ---- tuplet brackets and numbers of one voice's records (explicit tg roles first, otherwise grouped by ratio and duration)
  drawTuplets(g, recs, top) {
    const sp = this.sp;
    const tgs = []; let tg = null;
    const unsc = e => { let t = WHOLE / (e.d || 4); t = t * (2 - 1 / (1 << (e.dt || 0))); return t; };
    for (const r of recs) {
      const e = r.e;
      if (e.tp && !r.grace) {
        const same = tg && tg.tp[0] === e.tp[0] && tg.tp[1] === e.tp[1] && !tg.closed && e.tg !== 's';
        if (same) { tg.rs.push(r); tg.sum += unsc(e); tg.min = Math.min(tg.min, unsc(e)); } else { tg = { tp: e.tp, rs: [r], sum: unsc(e), min: unsc(e), closed: false }; tgs.push(tg); }
        if (e.tg === 'e' || (!recs.some(q => q.e.tg) && tg.sum >= tg.tp[0] * tg.min - 1)) tg.closed = true;
      } else if (!e.tp) tg = null;
    }
    for (const tg2 of tgs) {
      const hide = tg2.rs.some(r => r.e.tb === 'x'); if (hide) continue;
      const style = tg2.rs.find(r => r.e.tb)?.e.tb, a = tg2.rs[0], z = tg2.rs[tg2.rs.length - 1];
      const noteRs = tg2.rs.filter(r => r.ps);
      const allBeamed = noteRs.length > 1 && noteRs.every(r => r.group && !r.group.dead && r.group === noteRs[0].group);
      const up = a.dir ? a.dir === 'u' : true;
      const ys = tg2.rs.flatMap(r => r.ys.concat(r.tip != null ? [r.tip] : [])); let y = up ? Math.min(...ys) - 1.3 * sp : Math.max(...ys) + 1.3 * sp;
      if (a.rest && !a.ps) y = up ? top - 0.8 * sp : top + 4.8 * sp;
      const xa = a.x, xb = (z.xR || z.x + this.hwOf(4));
      const label = style === 'r' ? tg2.tp[0] + ':' + tg2.tp[1] : String(tg2.tp[0]);
      g.fillStyle = this.ink; g.strokeStyle = this.ink; g.lineWidth = 1;
      const bracket = style === 'b' || style === 'r' || (!style && !allBeamed);
      const mx = (xa + xb) / 2, tw = label.length * 0.9 * sp;
      if (bracket) { g.beginPath(); g.moveTo(xa, y + (up ? 0.6 : -0.6) * sp); g.lineTo(xa, y); g.lineTo(mx - tw / 2 - 0.3 * sp, y); g.moveTo(mx + tw / 2 + 0.3 * sp, y); g.lineTo(xb, y); g.lineTo(xb, y + (up ? 0.6 : -0.6) * sp); g.stroke(); }
      this.text(g, label, mx, y + sp * 0.5, sp * 1.5, { align: 'center', style: 'italic' });
      for (const r of tg2.rs) r.band = up ? { up: Math.min(y - 0.7 * sp, r.band ? r.band.up : Infinity), dn: r.band ? r.band.dn : -Infinity } : { up: r.band ? r.band.up : Infinity, dn: Math.max(y + 0.7 * sp, r.band ? r.band.dn : -Infinity) };   // ornaments and fermatas of these notes stay outside the bracket and its number
    }
  }
  drawVoice(g, C, P, s, top, vi, recs, multi, opts, hm, cx, f, kind, staff) {
    const sp = this.sp, beat = P.beat, st = P.st;
    const stemW = Math.max(1, sp * 0.13), hasTab = kind === 'tab', tabStems = hasTab && !(staff.tab && staff.tab.stems === 0);
    const additive = st.tsa ? (() => { const u = WHOLE / st.ts[1], out = []; let a = 0; for (const n of st.tsa) { a += n * u; out.push(a); } return out; })() : null;
    const bucket = t => additive ? additive.findIndex(a => t < a) : Math.floor(t / beat);
    const col = r => (opts.sel && opts.sel.has(r.key)) ? this.sel : (r.e.col || staff.color || this.ink);
    const midOf = r => ci(r.clef).mid;
    // ---- beaming groups (explicit roles bs / bm override the automatic grouping)
    const groups = []; let cur = null;
    const lv = r => r.e.d >= 4096 ? 10 : r.e.d >= 2048 ? 9 : r.e.d >= 1024 ? 8 : r.e.d >= 512 ? 7 : r.e.d >= 256 ? 6 : r.e.d >= 128 ? 5 : r.e.d >= 64 ? 4 : r.e.d >= 32 ? 3 : r.e.d >= 16 ? 2 : 1;
    for (const r of recs) {
      const e = r.e, role = e.bs, headless = hasTab && !tabStems;
      const beamable = (e.k === 'n' || e.k === 'c') && e.d >= 8 && e.bm !== 0 && role !== 'n' && !r.nostem && !headless;
      if (!beamable) { if (!(e.k === 'r' && cur && cur.explicit)) cur = null; continue; }
      if (role === 's' || !cur || (role === undefined && (cur.explicit || cur.bt !== bucket(r.t) || cur.cut || !!cur.tp !== !!e.tp || !!cur.gr !== !!e.gr || (cur.xst || 0) !== 0 && false))) { cur = { rs: [r], bt: bucket(r.t), tp: e.tp, gr: !!e.gr, explicit: role === 's' }; groups.push(cur); }
      else cur.rs.push(r);
      if (e.bm === 1) cur.cut = true;
      if (role === 'e') { cur = null; } else if (e.bm === 1) cur = null;
    }
    for (const gr of groups) if (gr.rs.length >= 2) for (const r of gr.rs) r.group = gr;
    // stem direction per group / note
    const decide = rs => { const mid = midOf(rs[0]); const hi = Math.max(...rs.flatMap(r => r.dias)), lo = Math.min(...rs.flatMap(r => r.dias)); return (hi - mid) + (lo - mid) < 0 ? 'u' : 'd'; };
    for (const gr of groups) if (gr.rs.length > 1) {
      const forced = gr.rs.find(r => r.e.st && r.e.st !== 'n')?.e.st || (multi ? (vi % 2 === 0 ? 'u' : 'd') : decide(gr.rs));
      gr.cross = gr.rs.some(r => r.xst);
      for (const r of gr.rs) r.dir = r.xst ? (r.xst < 0 ? 'd' : 'u') : forced;
      if (gr.cross) { const dd = gr.rs.filter(r => !r.xst); const base = dd.length ? dd[0].dir : forced; for (const r of gr.rs) if (!r.xst) r.dir = base; }
    }
    for (const r of recs) if (r.ps && !r.dir) r.dir = (hasTab ? 'u' : decide([r]));
    // ---- rests and noteheads
    for (const r of recs) {
      const e = r.e, c = col(r); g.fillStyle = c; g.strokeStyle = c;
      const scale = r.grace ? 0.65 : r.cue ? 0.75 : 1; r.hw = this.hwOf(e.d) * scale; r.scale = scale;
      if (e.k === 'r') {
        if (e.ghostr) continue;
        const sh = multi ? (vi % 2 === 0 ? -1 : 1) * sp : 0, posOff = -(e.pos || 0) * sp / 2;
        const rx = e.full ? cx + P.content * f / 2 - 0.6 * sp : r.x;
        if (e.full) r.x = rx;
        const d = e.full ? 1 : e.d, y = (d === 1 ? top + 1 * sp : d === 0.5 || d === 0.25 ? top + 1 * sp : top + 2 * sp) + sh + posOff;
        // maxima rest (d 0.125): SMuFL mensural maxima rest, a tall bar centred on the middle line; 2048th / 4096th rests: no SMuFL glyph, the 1024th rest is stacked (each level up 1 sp and right 0.26 sp)
        const code = d === 0.5 ? GL.r0 : d === 0.25 ? GL.r0 : d === 0.125 ? GL.rMaxima : d > 1024 ? GL.r1024 : GL['r' + d] || GL.r4; r.restY = y; r.restX = rx;
        if (this.font) { this.glyph(g, code, rx, y, scale); if (d > 1024) for (let k = 1; k <= Math.log2(d) - 10; k++) this.glyph(g, code, rx + 0.26 * sp * k * scale, y - sp * k * scale, scale); } else if (d === 0.125) g.fillRect(rx, y - 2 * sp, 0.6 * sp, 4 * sp); else g.fillRect(rx, d === 1 ? y : d === 2 ? y - 0.5 * sp : y - sp, 1.2 * sp, (d <= 2 ? 0.5 : 2) * sp);
        r.xR = rx + 1.4 * sp; r.ys = [y]; r.rest = true;
        if (e.dt) this.dots(g, rx + 1.9 * sp, y - sp * (d === 1 ? 0 : 0.5), e.dt);
        continue;
      }
      if (e.k !== 'n' && e.k !== 'c') continue;
      const dir = r.dir, n = r.dias.length, hw = r.hw, mid = midOf(r);
      const order = r.dias.map((d, i) => i).sort((a, b) => r.dias[a] - r.dias[b]);
      const flip = new Set();
      if (dir === 'u') { for (let k = 1; k < order.length; k++) if (r.dias[order[k]] - r.dias[order[k - 1]] === 1 && !flip.has(order[k - 1])) flip.add(order[k]); }
      else { for (let k = order.length - 2; k >= 0; k--) if (r.dias[order[k + 1]] - r.dias[order[k]] === 1 && !flip.has(order[k + 1])) flip.add(order[k]); }
      const headX = i => r.x + (r.shift || 0) + (flip.has(i) ? (dir === 'u' ? 1 : -1) * (hw - stemW) : 0);
      r.headX = headX; r.flip = flip; r.order = order;
      r.xL = Math.min(...r.dias.map((d, i) => headX(i))); r.xR = Math.max(...r.dias.map((d, i) => headX(i))) + hw;
      const ghostAll = e.ghost || (e.ar && e.ar.includes('ghost'));
      // accidentals: stagger columns for chords
      const accIdx = order.filter(i => r.acc && r.acc[i] !== null && r.acc[i] !== undefined).reverse(), cols = [];
      r.accX = {};
      for (const i of accIdx) { let ci_ = 0; while (cols[ci_] !== undefined && cols[ci_] - r.dias[i] < 6 && cols[ci_] - r.dias[i] > -6) ci_++; cols[ci_] = r.dias[i]; r.accX[i] = ci_; }
      r.accW = cols.length;
      // column widths: wide signs (triple, three-quarter) push the columns beside them; plain signs keep the classic 0.95 spacing
      r.accOff = cols.map(() => 0); { const cw = cols.map(() => 0.95); for (const i of accIdx) cw[r.accX[i]] = Math.max(cw[r.accX[i]], accWidth(r.acc[i])); let s = 0; r.accOff = cw.map(w => { const o = s; s += w; return o; }); r.accWd = s; }
      for (let k2 = 0; k2 < n; k2++) {
        const y = r.ys[k2], x = headX(k2), d = r.dias[k2], nd = e.nd && e.nd[k2];
        if (!hasTab && kind !== 'rhythm' && kind !== 'chordchart') {
          const lines = staffLines(staff, kind), topD = ci(r.tclef).mid + (lines > 0 ? Math.max(1, lines - 1) : 4), botD = ci(r.tclef).mid - (lines > 0 ? Math.max(1, lines - 1) : 4);
          const rtop = r.xst ? r.top : top; g.lineWidth = Math.max(1, sp * 0.13); g.strokeStyle = c;
          const lw = hw * 0.7;
          if (d > topD + 1) for (let ld = topD + 2; ld <= d; ld += 2) { const ly = Math.round(this.yOf(r.tclef, rtop, ld)) + 0.5; g.beginPath(); g.moveTo(x - lw, ly); g.lineTo(x + hw + lw, ly); g.stroke(); }
          if (d < botD - 1) for (let ld = botD - 2; ld >= d; ld -= 2) { const ly = Math.round(this.yOf(r.tclef, rtop, ld)) + 0.5; g.beginPath(); g.moveTo(x - lw, ly); g.lineTo(x + hw + lw, ly); g.stroke(); }
        }
        g.fillStyle = c; g.strokeStyle = c;
        if (hasTab) {
          const q = r.tab[k2], txt = String(q.fret), fs = sp * 1.5;
          g.fillStyle = this.paper; g.fillRect(x - 0.1 * sp, y - 0.75 * sp, Math.max(1, txt.length) * 0.95 * sp + 0.2 * sp, 1.5 * sp); g.fillStyle = c;
          if (e.ar && e.ar.includes('dead')) this.text(g, 'x', x, y + 0.5 * sp, fs, { family: 'sans-serif', style: 'bold' }); else this.text(g, (e.ghost || (nd && nd.ghost)) ? '(' + txt + ')' : txt, x, y + 0.5 * sp, fs, { family: 'sans-serif', style: 'bold' });
          continue;
        }
        let hd = (nd && nd.hd) || e.hd; if (!hd && kind === 'perc') { const mp = staff.perc && staff.perc.map && staff.perc.map[(e.k === 'n' ? e.p : e.p[k2])]; hd = (mp && mp.head) || (hdrPercDefault(staff)); }
        if (!hd && e.ar && e.ar.includes('dead')) hd = 'x';
        if (kind === 'rhythm' || kind === 'chordchart') hd = hd || 'slash';
        if (hd === 'cue') { hd = null; }
        if (hd !== 'none') {
          const code = headCode(hd, e.d), tint = r.mtH && r.mtH[k2] && this.mtHint !== false; // quarter-tone chord: the other heads get a small dotted underline (never a fill colour, so it cannot be mistaken for the selection colour)
          if (e.d === 0.125 && (!hd || hd === 'normal')) { // maxima (eight wholes): no modern sign exists, so it is drawn as a wide open box with thick side bars (a mensural-style block), plus the longa-style stem
            const bh = 0.55 * sp * scale, w = hw, t = 0.22 * sp * scale; g.fillRect(x, y - bh, t * 1.6, bh * 2); g.fillRect(x + w - t * 1.6, y - bh, t * 1.6, bh * 2); g.fillRect(x, y - bh, w, t); g.fillRect(x, y + bh - t, w, t);
          } else if (this.font) this.glyph(g, code, x, y, scale);
          else { g.beginPath(); g.ellipse(x + hw / 2, y, hw / 2, sp * 0.4 * scale, -0.35, 0, 7); if (e.d <= 2) { g.lineWidth = 1.3; g.stroke(); } else g.fill(); }
          if (tint) { const c0 = g.fillStyle; g.fillStyle = this.ghost || '#a3a8ae'; for (let q = -1; q <= 1; q++) { g.beginPath(); g.arc(x + hw / 2 + q * 0.38 * sp, y + 0.95 * sp * scale, 0.13 * sp, 0, 7); g.fill(); } g.fillStyle = c0; }
        }
        if (ghostAll || (nd && nd.ghost)) { if (this.font) { this.glyph(g, GL.accParenL, x - 0.75 * sp, y, scale); this.glyph(g, GL.accParenR, x + hw + 0.05 * sp, y, scale); } else this.text(g, '()', x, y, sp * 1.8); }
        if (r.acc && r.acc[k2] !== null && r.acc[k2] !== undefined) {
          const a = r.acc[k2], code = accGlyph(a, GL), par = r.accMode[k2] === 'par';
          const ax = r.xL - ((r.grace ? 0.9 : 1.15) + r.accOff[r.accX[k2] || 0] + Math.max(0, accWidth(a) - 0.95) + (par ? 0.7 : 0) + (ghostAll ? 0.6 : 0)) * sp;
          if (this.font) { this.glyph(g, code, ax, y, scale); if (par) { this.glyph(g, GL.accParenL, ax - 0.55 * sp, y, scale); this.glyph(g, GL.accParenR, ax + 0.85 * sp, y, scale); } } else this.text(g, QA_TXT[a] || '♮', ax, y + sp * 0.4, sp * 1.8 * scale);
        }
        if (e.dt && !hasTab) { const onLine = ((ci(r.tclef).mid - d) % 2 + 2) % 2 === 0; this.dots(g, r.xR + 0.35 * sp, y - (onLine ? sp * 0.5 : 0), e.dt); }
      }
      void mid;
    }
    // ---- stems (not for whole notes and breves) and flags
    const stemLenOf = r => { const n = r.e.d >= 512 ? 2.6 + 1.5 * (Math.log2(Math.min(4096, r.e.d)) - 8) : r.e.d >= 256 ? 2.6 : r.e.d >= 128 ? 2.1 : r.e.d >= 64 ? 1.6 : r.e.d >= 32 ? 1.1 : 0; return (3.5 + n * 0.5) * sp * r.scale; };
    for (const r of recs) {
      const e = r.e; if (!(e.k === 'n' || e.k === 'c') || (e.d <= 1 && e.d !== 0.25 && e.d !== 0.125) || r.nostem) continue;
      if (hasTab && !tabStems) continue;
      const up = e.d === 0.25 || e.d === 0.125 ? false : r.dir === 'u', ys = r.stemYs || r.ys, yMin = Math.min(...ys), yMax = Math.max(...ys), hw = r.hw;
      // the stem stays on the normal column; displaced (second) heads sit on the far side of it: O I O
      r.sx = hasTab ? r.x + hw * 0.4 : up ? r.x + (r.shift || 0) + hw - stemW / 2 : r.x + (r.shift || 0) + stemW / 2;
      r.up = up; const len = stemLenOf(r), midY = top + 2 * sp;
      r.tipNat = up ? Math.min(yMin - len, hasTab ? yMin - len : midY) : Math.max(yMax + len, hasTab ? yMax + len : midY);
      if (up && r.tipNat > yMin - len) r.tipNat = yMin - len; if (!up && r.tipNat < yMax + len) r.tipNat = yMax + len;
      r.base = up ? yMax : yMin;
    }
    for (const gr of groups) {
      const rs = gr.rs.filter(r => r.sx !== undefined); if (rs.length < 2) { gr.dead = true; continue; }
      const up = rs[0].dir === 'u', x0 = rs[0].sx, xN = rs[rs.length - 1].sx;
      if (gr.cross) {
        const tops2 = rs.map(r => r.top), t0 = Math.min(...tops2), t1 = Math.max(...tops2), yM = t0 === t1 ? t0 + 2 * sp : (t0 + 4 * sp + t1) / 2;
        gr.line = { x0, y0: yM, slope: 0, up: true, mixed: true }; for (const r of rs) { r.up = r.ys[0] > yM; r.dir = r.up ? 'u' : 'd'; r.sx = r.up ? r.x + (r.shift || 0) + r.hw - stemW / 2 : r.x + (r.shift || 0) + stemW / 2; r.base = r.up ? Math.max(...r.ys) : Math.min(...r.ys); }
        gr.rs = rs; continue;
      }
      let y0 = rs[0].tipNat, yN = rs[rs.length - 1].tipNat;
      let dy = Math.max(-1.5 * sp, Math.min(1.5 * sp, (yN - y0) * 0.5));
      const bsl = rs.find(r => r.e.bsl !== undefined); if (bsl) dy = -bsl.e.bsl * sp;
      const slope = xN > x0 ? dy / (xN - x0) : 0; let off = 0;
      const lineAt = x => y0 + slope * (x - x0);
      for (const r of rs) { const have = lineAt(r.sx), diff = up ? have - r.tipNat : r.tipNat - have; if (diff > off) off = diff; }
      y0 += (up ? -1 : 1) * off; gr.line = { x0, y0, slope, up }; gr.rs = rs;
    }
    for (const r of recs) {
      const e = r.e; if (!(e.k === 'n' || e.k === 'c') || r.sx === undefined) continue; const c = col(r); g.fillStyle = c; g.strokeStyle = c;
      let tip = r.tipNat; if (r.group?.line && !r.group.dead) { const l = r.group.line; tip = l.mixed ? l.y0 : l.y0 + l.slope * (r.sx - l.x0); }
      r.tip = tip; g.lineWidth = stemW;
      g.beginPath(); g.moveTo(r.sx, r.base); g.lineTo(r.sx, tip); g.stroke();
      if ((!r.group || r.group.dead) && e.d >= 8) {
        const fl = FLAG[Math.min(1024, e.d)] || FLAG[64], extra = e.d > 1024 ? Math.log2(e.d) - 10 : 0;   // 2048th / 4096th: the 1024th flag drawn again 0.75 sp further out per level, so the stack gets one flag more per level
        if (this.font) for (let k = 0; k <= extra; k++) this.glyph(g, fl[r.up ? 0 : 1], r.sx - stemW / 2, tip + (r.up ? -1 : 1) * 0.75 * sp * k * r.scale, r.scale);
        else { g.beginPath(); g.moveTo(r.sx, tip); g.quadraticCurveTo(r.sx + sp, tip + (r.up ? 1.5 : -1.5) * sp, r.sx + 0.8 * sp, tip + (r.up ? 2.8 : -2.8) * sp); g.stroke(); }
      }
      if (r.grace && r.e.gt !== 'app' && e.d >= 8 && (e.gt === 'acc' || e.gt === undefined)) { g.lineWidth = 1; g.beginPath(); g.moveTo(r.sx - sp * 0.2, tip + (r.up ? sp * 0.9 : -sp * 0.9)); g.lineTo(r.sx + sp * 0.9, tip + (r.up ? sp * 0.2 : -sp * 0.2)); g.stroke(); }
      else if (r.grace && e.gt === 'acc' && e.d < 8) { g.lineWidth = 1; g.beginPath(); g.moveTo(r.sx - sp * 0.5, r.tip + (r.up ? sp * 0.8 : -sp * 0.8)); g.lineTo(r.sx + sp * 0.7, r.tip + (r.up ? sp * 0.2 : -sp * 0.2)); g.stroke(); }
    }
    // ---- beams
    for (const gr of groups) {
      if (gr.dead || !gr.line) continue;
      const { x0, y0, slope, up } = gr.line, rs = gr.rs, sc = rs[0].scale, th = sp * 0.5 * sc;
      const maxL = Math.max(...rs.map(lv)); g.fillStyle = col(rs[0]);
      for (let l = 1; l <= maxL; l++) {
        let k = 0;
        while (k < rs.length) {
          if (lv(rs[k]) < l) { k++; continue; }
          let j = k; while (j + 1 < rs.length && lv(rs[j + 1]) >= l) j++;
          let xa = rs[k].sx, xb = rs[j].sx;
          if (k === j) { if (k > 0) xa = xb - 1.3 * sp * sc; else xb = xa + 1.3 * sp * sc; }
          const ya = y0 + slope * (xa - x0), yb = y0 + slope * (xb - x0);
          const o = gr.line.mixed ? (l - 1) * th * 1.5 - th / 2 : (up ? 1 : -1) * (l - 1) * th * 1.5 + (up ? 0 : -th);
          this.poly(g, [[xa - 0.6, ya + o], [xb + 0.6, yb + o], [xb + 0.6, yb + o + th], [xa - 0.6, ya + o + th]]);
          k = j + 1;
        }
      }
    }
    // ---- slur from a grace group to its main note (appoggiatura groups by default; gsl overrides); costs nothing without grace notes
    if (C.anyG) for (const r of recs) {
      if (!r.grace || r.it.after || r.it.gk !== r.it.gn - 1 || !r.ys.length) continue;
      if (!(r.e.gsl !== undefined ? r.e.gsl : r.e.gt === 'app')) continue;
      const g0 = recs.find(q => q.grace && !q.it.after && q.vi === r.vi && q.t === r.t && q.it.gk === 0) || r, mn = recs.find(q => q.vi === r.vi && !q.grace && q.t === r.t && q.ps && q.ys.length); if (!mn) continue;
      // a stem on the slur's side: the slur ends outside the stem end
      const up = !r.up, yy = q => up ? Math.min(Math.min(...q.ys) - 0.8 * sp, q.up && q.tip !== undefined ? q.tip - 0.5 * sp : Infinity) : Math.max(Math.max(...q.ys) + 0.8 * sp, q.up === false && q.tip !== undefined ? q.tip + 0.5 * sp : -Infinity), xa = g0.x + (g0.hw || sp) / 2, xb = mn.x + (mn.hw || sp) / 2, h = Math.min(2 * sp, Math.max(0.8 * sp, (xb - xa) * 0.15));
      { this.markPlan(mn, top); const ya = yy(g0), yb = up ? Math.min(yy(mn), mn.artUp != null ? mn.artUp - 0.3 * sp : Infinity) : Math.max(yy(mn), mn.artDn != null ? mn.artDn + 0.3 * sp : -Infinity), span = Math.max(1, xb - xa);   // the end on the main note stays outside its articulations
        const obs = []; for (const q of recs) if (q.ps && q.vi === r.vi && q.t === r.t && q.x >= g0.x && q.ys.length && q !== g0) { const o = this.beyondNote(q, up, false); for (const qx of [q.x - 0.3 * sp, q.x + (q.hw || sp) / 2, q.x + (q.hw || sp)]) { const t = (qx - xa) / span; if (t > 0.02 && t < 0.98) obs.push([t, o]); } }   // the heads between the grace note and the main note
        const [ya2, yb2, hh] = this.clearArc(xa, ya, xb, yb, up ? -h : h, obs);
        this.arc(g, xa, ya2, xb, yb2, hh, 0.15 * sp);
        const apex = (ya2 + yb2) / 2 + hh; mn.band = up ? { up: Math.min(apex, ya2, yb2) - 0.3 * sp, dn: mn.band ? mn.band.dn : -Infinity } : { up: mn.band ? mn.band.up : Infinity, dn: Math.max(apex, ya2, yb2) + 0.3 * sp }; mn.plan = null; }   // ornaments and fermatas of the main note stay outside the slur
    }
    this.drawTuplets(g, recs, top);
    { let d = (P.slurIn && P.slurIn[s] && P.slurIn[s][vi]) || 0; for (const r of recs) { if (!r.ps || r.grace) continue; const sl = r.e.sl; if (sl === 1) d++; if (d > 0 || sl) r.inSlur = true; if (sl === -1 && d > 0) d--; } }   // notes under a slur: their ornaments keep clear of it
    // ---- articulations / ornaments / fingering
    for (const r of recs) if (r.ps || r.rest) this.drawArtics(g, C, r, top, col(r), staff);
    // ---- tie / slur bookkeeping
    for (const r of recs) {
      const e = r.e;
      if (r.ps && !r.grace) {
        const tied = e.k === 'n' ? !!e.tie : (e.tie || (e.nd && e.nd.some(q => q && q.tie)));
        if (tied) C.ties.push({ r, vi, s, m: P.m.m, i: r.it.i, key: r.key });
      }
      if (r.ps && e.sl === 1) C.slurs.push({ r, vi, s, m: P.m.m, i: r.it.i, lvl: 1 });
      if (r.ps && e.sl === -1) C.slurs.push({ end: r, vi, s, m: P.m.m, i: r.it.i, lvl: 1 });
      if (r.ps && e.sl2 === 1) C.slurs.push({ r, vi, s, m: P.m.m, i: r.it.i, lvl: 2 });
      if (r.ps && e.sl2 === -1) C.slurs.push({ end: r, vi, s, m: P.m.m, i: r.it.i, lvl: 2 });
      if (e.hp && r.ps) C.slurs.push({ hp: e.hp, hpl: e.hpl, r, vi, s, m: P.m.m, top, i: r.it.i });
    }
  }
}
const QA_TXT = { '-6': 'b♭♭', '-4': 'bb', '-3': '♭↓', '-2': 'b', '-1': '♭½', 0: '♮', 1: '♯½', 2: '#', 3: '♯↑', 4: 'x', 6: '♯×' };
const hdrPercDefault = staff => (staff.perc && staff.perc.head) || 'x';
const wrapKs = k => k > 7 ? k - 12 : k < -7 ? k + 12 : k;
// length of the multi-measure rest that starts at ms[i]: m.mmr bars, cut short before a bar that breaks the rest (mmb)
const mmrRun = (ms, i) => { let n = ms[i].mmr || 0; for (let k = 1; k < n && i + k < ms.length; k++) if (ms[i + k].mmb) { n = k; break; } return n; };
const hasNotes = m => m.v.some(sv => sv.some(v => v.some(e => e.k === 'n' || e.k === 'c')));
const breakBefore = P => !!(P.m.sb || P.m.pb || hasBreak(P, 'sys') || hasBreak(P, 'page'));
const hasBreak = (P, kind) => P.m.v.some(sv => sv.some(v => v.some(e => e.k === 'o' && e.t === 'break' && (e.f === kind || e.style === kind || e.v === kind))));
const P0kind = (preps, s) => preps[0] ? preps[0].info[s].kind : 'std';
const sumContent = (preps, a, b) => { let s = 0; for (let i = a; i < b; i++) if (!preps[i].hidden) s += preps[i].content; return s; };
function transposeP(p, tw) {
  const dia = diaOf(p) + (tw.dia || 0), mi = midiOf(p) + (tw.chr || 0), step = ((dia % 7) + 7) % 7, oct = Math.floor(dia / 7);
  const natural = 12 * (oct + 1) + [0, 2, 4, 5, 7, 9, 11][step];
  return { step, oct, alter: mi - natural };
}
void spellMidi; void STEPS; void WHOLE;

bindKeyHelpers(keyEntries, naturalEntries);
Object.assign(Engraver.prototype, marksMixin, spansMixin, pageMixin, ctlMixin);

// ------------------------------------------------------------- SVG recording context
// Implements the small part of the canvas API that the engraver uses, producing an SVG string.
export class SvgCtx {
  constructor(w, h, fontCss = '', paper = '#fff') { this.w = w; this.h = h; this.out = []; this.path = []; this.fillStyle = '#000'; this.strokeStyle = '#000'; this.lineWidth = 1; this.font = '10px serif'; this.textAlign = 'left'; this.textBaseline = 'alphabetic'; this.fontCss = fontCss; this.paper = paper; this.dash = null; }
  esc(s) { s = String(s); return /[&<>]/.test(s) ? s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;') : s; }
  beginPath() { this.path = []; } closePath() { this.path.push('Z'); }
  moveTo(x, y) { this.path.push(`M${r(x)} ${r(y)}`); } lineTo(x, y) { this.path.push(`L${r(x)} ${r(y)}`); }
  quadraticCurveTo(a, b, c, d) { this.path.push(`Q${r(a)} ${r(b)} ${r(c)} ${r(d)}`); }
  bezierCurveTo(a, b, c, d, e, f) { this.path.push(`C${r(a)} ${r(b)} ${r(c)} ${r(d)} ${r(e)} ${r(f)}`); }
  arc(x, y, rad) { this.path.push(`M${r(x - rad)} ${r(y)}A${r(rad)} ${r(rad)} 0 1 0 ${r(x + rad)} ${r(y)}A${r(rad)} ${r(rad)} 0 1 0 ${r(x - rad)} ${r(y)}Z`); }
  ellipse(x, y, rx, ry, rot) { const c = Math.cos(rot), s = Math.sin(rot), px = (dx, dy) => [r(x + dx * c - dy * s), r(y + dx * s + dy * c)]; const a = px(-rx, 0), b = px(rx, 0); this.path.push(`M${a[0]} ${a[1]}A${r(rx)} ${r(ry)} ${r(rot * 57.2958)} 1 0 ${b[0]} ${b[1]}A${r(rx)} ${r(ry)} ${r(rot * 57.2958)} 1 0 ${a[0]} ${a[1]}Z`); }
  setLineDash(a) { this.dash = a && a.length ? a : null; }
  measureText(t) { const m = /([\d.]+)px/.exec(this.font); return { width: String(t).length * (m ? +m[1] : 10) * 0.55 }; }
  fill() { this.out.push(`<path d="${this.path.join('')}" fill="${this.fillStyle}"/>`); }
  stroke() { this.out.push(`<path d="${this.path.join('')}" fill="none" stroke="${this.strokeStyle}" stroke-width="${r(this.lineWidth)}"${this.dash ? ` stroke-dasharray="${this.dash.join(' ')}"` : ''}/>`); }
  fillRect(x, y, w, h) { this.out.push(`<rect x="${r(x)}" y="${r(y)}" width="${r(w)}" height="${r(h)}" fill="${this.fillStyle}"/>`); }
  fillText(t, x, y) {
    let fa = FONT_ATTR.get(this.font);   // the font attributes of a font string, parsed once (the engraver sets only a handful of fonts)
    if (fa === undefined) {
      const m = /^(?:(italic|bold|italic bold|bold italic)\s+)?\s*([\d.]+)px\s+(.*)$/.exec(this.font.trim()) || [0, '', 10, 'serif'];
      fa = `font-size="${m[2]}" font-family="${this.esc(m[3]).replace(/"/g, "'")}"${/italic/.test(m[1] || '') ? ' font-style="italic"' : ''}${/bold/.test(m[1] || '') ? ' font-weight="bold"' : ''}`;
      if (FONT_ATTR.size > 256) FONT_ATTR.clear(); FONT_ATTR.set(this.font, fa);
    }
    const anchor = this.textAlign === 'center' ? 'middle' : this.textAlign === 'right' ? 'end' : 'start';
    this.out.push(`<text x="${r(x)}" y="${r(y)}" ${fa} text-anchor="${anchor}" fill="${this.fillStyle}">${this.esc(t)}</text>`);
  }
  save() { } restore() { }
  toString() { return `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="${r(this.w)}" height="${r(this.h)}" viewBox="0 0 ${r(this.w)} ${r(this.h)}">${this.fontCss ? `<style>${this.fontCss}</style>` : ''}<rect width="100%" height="100%" fill="${this.paper}"/>\n${this.out.join('\n')}\n</svg>\n`; }
}
const r = n => Math.round(n * 100) / 100;
const FONT_ATTR = new Map();
