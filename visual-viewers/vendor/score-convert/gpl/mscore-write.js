// SPDX-License-Identifier: GPL-3.0-or-later
// MuseScore 4 writer (.mscx XML and .mscz ZIP) from .hmpscore lines. Written fresh for HMP from the publicly documented shape of the
// file (Score > Part > Staff/Instrument/Channel, then one Staff element per staff holding Measure > voice > Chord/Rest/...). No MuseScore
// source code was read. The whole score is held in memory (export is meant for scores that fit in memory, like the other exporters).
// Dropped things are listed in `warnings` and written as an XML comment `<!-- hmp-warnings: ... -->` before the root element.
import { WHOLE, ConvertError, BAD_FILE } from './common.js';
import { readScore, walk, evTicks, parsePitch, clefInfo, partGroups, measureLens } from './export.js';

export const MS_VERSION = '4.00';
const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const gcd = (a, b) => { a = Math.abs(a); b = Math.abs(b); while (b) { [a, b] = [b, a % b]; } return a || 1; };
const fr = t => { const g = gcd(t, WHOLE); return `${t / g}/${WHOLE / g}`; };
const TYPE = { 0.25: 'long', 0.5: 'breve', 1: 'whole', 2: 'half', 4: 'quarter', 8: 'eighth', 16: '16th', 32: '32nd', 64: '64th', 128: '128th', 256: '256th', 512: '512th', 1024: '1024th', 2048: '1024th', 4096: '1024th' };   // no MuseScore type for 2048th/4096th and none for a maxima (n=-3, which is written as a longa: lossy)
const STEP_FIFTHS = { C: 0, D: 2, E: 4, F: -1, G: 1, A: 3, B: 5 };
const STEP_SEMI = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const LETTERS = 'CDEFGAB';
const DIA_OF_SEMIS = [0, 1, 1, 2, 2, 3, 3, 4, 5, 5, 6, 6];
const ART = { stac: 'articStaccatoAbove', stacc: 'articStaccatissimoAbove', acc: 'articAccentAbove', ten: 'articTenutoAbove', marc: 'articMarcatoAbove', portato: 'articTenutoStaccatoAbove', upbow: 'stringsUpBow', downbow: 'stringsDownBow', trill: 'ornamentTrill', mord: 'ornamentMordent', 'mord-inv': 'ornamentShortTrill', turn: 'ornamentTurn', 'turn-inv': 'ornamentTurnInverse', prall: 'ornamentShortTrill', stopped: 'brassMuteClosed', open: 'brassMuteOpen', snap: 'pluckedSnapPizzicatoAbove' };
const TREM = { trem1: 'r8', trem2: 'r16', trem3: 'r32', trem4: 'r64', trem5: 'r64' };
const HEAD = { x: 'HEAD_CROSS', diamond: 'HEAD_DIAMOND', 'diamond-open': 'HEAD_DIAMOND', 'tri-up': 'HEAD_TRIANGLE_UP', 'tri-down': 'HEAD_TRIANGLE_DOWN', slash: 'HEAD_SLASH', square: 'HEAD_SQUARE', plus: 'HEAD_PLUS', 'circle-x': 'HEAD_XCIRCLE' };
const QACC = { '-1': 'accidentalMirroredFlat', '-3': 'accidentalMirroredFlat2', 1: 'accidentalSharpSlash', 3: 'accidentalSharpSlash4' };
const DYNS = new Set(['pppp', 'ppp', 'pp', 'p', 'mp', 'mf', 'f', 'ff', 'fff', 'ffff', 'fp', 'sf', 'sfz', 'sffz', 'rfz', 'rf', 'fz', 'sfp', 'sfpp', 'pf']);
const BAR = { double: 'double', final: 'end', dashed: 'dashed', dotted: 'dotted', heavy: 'heavy', 'heavy-heavy': 'double-heavy' };
const JUMP = {
  dc: ['start', 'end', ''], dcalfine: ['start', 'fine', ''], dcalcoda: ['start', 'coda', 'codab'],
  ds: ['segno', 'end', ''], dsalfine: ['segno', 'fine', ''], dsalcoda: ['segno', 'coda', 'codab'],
};
const GM_ID = n => (n < 8 ? 'piano' : n < 16 ? 'chromatic-percussion' : n < 24 ? 'organ' : n < 32 ? 'guitar-nylon' : n < 40 ? 'bass-guitar' : n === 40 ? 'violin' : n === 41 ? 'viola' : n === 42 ? 'violoncello' : n === 43 ? 'contrabass' : n === 56 ? 'trumpet' : n === 57 ? 'trombone' : n === 58 ? 'tuba' : n === 60 ? 'horn' : n === 68 ? 'oboe' : n === 71 ? 'bb-clarinet' : n === 73 ? 'flute' : n === 70 ? 'bassoon' : n === 65 ? 'alto-saxophone' : null);

const clefName = c => {
  const ci = clefInfo(c || 'g');
  if (ci.base === 'p') return 'PERC';
  if (/^tab/.test(c || '')) return 'TAB';
  const o = ci.oct === 8 ? '8va' : ci.oct === -8 ? '8vb' : ci.oct === 15 ? '15ma' : ci.oct === -15 ? '15mb' : '';
  if (ci.base === 'g') return ci.line === 1 && !o ? 'G1' : 'G' + o;
  if (ci.base === 'f') return (ci.line === 4 ? 'F' : 'F' + ci.line) + o;
  if (ci.base === 'c') return 'C' + ci.line;
  return 'G';
};
const wrap12 = x => { let v = ((x % 12) + 12) % 12; if (v > 6) v -= 12; return v; };
const diaOfSemis = c => (c < 0 ? -1 : 1) * (Math.floor(Math.abs(c) / 12) * 7 + DIA_OF_SEMIS[Math.abs(c) % 12]);

export function exportMuseScore(sc) {
  const warnings = new Set();
  const W = w => warnings.add(w);
  const out = [];
  const P = s => out.push(s);
  const nS = sc.staves.length;
  const lens = measureLens(sc);
  const nM = sc.measures.length;
  const hdr = sc.hdr;
  // ---------------------------------------------------------------- header
  const groups = partGroups(sc);
  P('<?xml version="1.0" encoding="UTF-8"?>');
  const bodyStart = out.length;
  P(`<museScore version="${MS_VERSION}">`);
  P('  <programVersion>4.0.2</programVersion>');
  P('  <programRevision>HMP</programRevision>');
  P('  <Score>');
  P('    <Division>480</Division>');
  let style = '';
  const pg = hdr.page;
  if (pg) {
    const PAGE_MM = { a4: [210, 297], letter: [215.9, 279.4], legal: [215.9, 355.6], a3: [297, 420] };
    let w = +pg.w, h = +pg.h;
    if (!(w > 0 && h > 0) && PAGE_MM[pg.size]) { [w, h] = PAGE_MM[pg.size]; if (pg.orient === 'l') [w, h] = [h, w]; }
    const inch = v => +(v / 25.4).toFixed(4);
    if (w > 0 && h > 0) style += `<pageWidth>${inch(w)}</pageWidth><pageHeight>${inch(h)}</pageHeight>`;
    if (pg.ml >= 0) style += `<pageEvenLeftMargin>${inch(pg.ml)}</pageEvenLeftMargin><pageOddLeftMargin>${inch(pg.ml)}</pageOddLeftMargin>`;
    if (pg.mt >= 0) style += `<pageEvenTopMargin>${inch(pg.mt)}</pageEvenTopMargin><pageOddTopMargin>${inch(pg.mt)}</pageOddTopMargin>`;
    if (pg.mb >= 0) style += `<pageEvenBottomMargin>${inch(pg.mb)}</pageEvenBottomMargin><pageOddBottomMargin>${inch(pg.mb)}</pageOddBottomMargin>`;
    if (pg.staff > 0) style += `<Spatium>${+(pg.staff / 4).toFixed(5)}</Spatium>`;
  }
  if (hdr.concert) style += '<concertPitch>1</concertPitch>';
  if (style) P(`    <Style>${style}</Style>`);
  const tag = (n, v) => { if (v) P(`    <metaTag name="${n}">${esc(v)}</metaTag>`); };
  tag('arranger', hdr.arranger); tag('composer', hdr.composer); tag('copyright', hdr.copyright); tag('lyricist', hdr.lyricist);
  tag('movementTitle', hdr.subtitle); tag('workTitle', hdr.title);
  // ---------------------------------------------------------------- parts
  const trOf = st => (st.tw ? st.tw.chr : st.trans) | 0;
  sc.staves.forEach((st, si) => {
    const perc = /^p/.test(st.clef || '') || st.kind === 'perc', tab = st.kind === 'tab' || /^tab/.test(st.clef || '');
    const name = st.name || 'Staff ' + (si + 1);
    P(`    <Part id="${si + 1}">`);
    P(`      <Staff id="${si + 1}">`);
    P(`        <StaffType group="${tab ? 'tablature' : perc ? 'percussion' : 'pitched'}"><name>${tab ? 'tab6StrCommon' : perc ? 'perc5Line' : 'stdNormal'}</name></StaffType>`);
    P(`        <defaultClef>${clefName(st.clef)}</defaultClef>`);
    for (const g of groups) if (g.a === si && g.b > g.a) P(`        <bracket type="${g.sym === 'brace' ? 1 : g.sym === 'line' ? 3 : 0}" span="${g.b - g.a + 1}"/>`);
    P('      </Staff>');
    P(`      <trackName>${esc(name)}</trackName>`);
    const id = perc ? 'drumset' : GM_ID(st.prog | 0);
    P(`      <Instrument${id ? ` id="${id}"` : ''}>`);
    P(`        <longName>${esc(st.inst || name)}</longName><shortName>${esc(st.abbr || '')}</shortName><trackName>${esc(st.inst || name)}</trackName>`);
    if (perc) P('        <useDrumset>1</useDrumset>');
    const chr = trOf(st);
    if (chr) P(`        <transposeDiatonic>${st.tw ? st.tw.dia : diaOfSemis(chr)}</transposeDiatonic><transposeChromatic>${chr}</transposeChromatic>`);
    if (tab && st.tab && st.tab.strings) {
      const mid = s => { const p = parsePitch(s); return (p.oct + 1) * 12 + STEP_SEMI[p.letter] + p.alt; };
      P(`        <StringData><frets>24</frets>${st.tab.strings.map(s => `<string>${mid(s)}</string>`).join('')}</StringData>`);
    }
    P(`        <Channel><program value="${st.prog | 0}"/><controller ctrl="7" value="${Math.max(0, Math.min(127, st.vol ?? 100))}"/><controller ctrl="10" value="${Math.max(0, Math.min(127, st.pan ?? 64))}"/>${st.rev !== undefined ? `<controller ctrl="91" value="${st.rev | 0}"/>` : ''}${st.cho !== undefined ? `<controller ctrl="93" value="${st.cho | 0}"/>` : ''}</Channel>`);
    P('      </Instrument>');
    P('    </Part>');
  });
  // ---------------------------------------------------------------- staves
  const titleBox = () => {
    const t = (style, txt) => (txt ? `<Text><style>${style}</style><text>${esc(txt)}</text></Text>` : '');
    const body = t('title', hdr.title) + t('subtitle', hdr.subtitle) + t('composer', hdr.composer) + t('lyricist', hdr.lyricist);
    return body ? `<VBox><height>10</height>${body}</VBox>` : '';
  };
  for (let si = 0; si < nS; si++) writeStaff(si);
  P('  </Score>');
  P('</museScore>');

  function writeStaff(si) {
    const st = sc.staves[si];
    const chr = trOf(st);
    const M = []; for (const w of walk(sc, si)) M.push(w);
    // ---- per-voice event streams with positions
    const maxV = Math.min(4, Math.max(1, ...M.map(w => w.voices.length)));
    for (const w of M) if (w.voices.length > 4) W('voices beyond 4');
    const posOf = (mi, vi) => {
      const w = M[mi], voice = (w.voices[vi] || []), cap = lens[mi] ?? WHOLE;
      const ps = []; let p = 0;
      for (const e of voice) { ps.push(p); p += (e.k === 'r' && e.full) ? cap : evTicks(e); }
      return { ps, total: p };
    };
    const POS = M.map((w, mi) => Array.from({ length: maxV }, (_, vi) => posOf(mi, vi)));
    const snap = (mi, vi, tick) => { const { ps, total } = POS[mi][vi]; const voice = M[mi].voices[vi] || []; for (let i = 0; i < ps.length; i++) if (ps[i] >= tick && !(voice[i].k === 'o' && false)) return ps[i]; return Math.max(total, tick); };
    const norm = (mi, t) => (t >= (lens[mi] ?? WHOLE) && mi + 1 < nM ? [mi + 1, 0] : [mi, t]);
    const pre = new Map(); // `${mi}|${vi}` -> [{tick, ord, xml}]
    const addPre = (mi, vi, tick, ord, xml) => { const k = mi + '|' + vi; if (!pre.has(k)) pre.set(k, []); pre.get(k).push({ tick, ord, xml }); };
    const loc = (a, b, sign) => { // location of b relative to a (sign +1 next), or a relative to b (sign -1 prev)
      const [m0, t0] = a, [m1, t1] = b; const k = m1 - m0;
      if (sign > 0) return `<location>${k ? `<measures>${k}</measures>` : ''}${(k ? t1 : t1 - t0) ? `<fractions>${fr(k ? t1 : t1 - t0)}</fractions>` : ''}</location>`;
      return `<location>${k ? `<measures>${-k}</measures>` : ''}${(k ? t0 : t0 - t1) ? `<fractions>${fr(k ? t0 : t0 - t1)}</fractions>` : ''}</location>`;
    };
    const spanner = (type, inner, a, b) => ({
      start: `<Spanner type="${type}">${inner}<next>${loc(a, b, 1)}</next></Spanner>`,
      end: `<Spanner type="${type}"><prev>${loc(a, b, -1)}</prev></Spanner>`,
    });
    // ---- staff-level spanners (hairpin, ottava, pedal) from generic events
    const ottIv = []; // {m0,t0,m1,t1,shift}
    const open = { hairpin: [], ottava: [], pedal: [] };
    const addSpan = (kind, s, endMt) => {
      const a = [s.mi, snap(s.mi, 0, s.pos)];
      const [em, et0] = endMt; const b = norm(em, em < nM ? snap(Math.min(em, nM - 1), 0, et0) : et0);
      const bb = em >= nM ? [nM - 1, lens[nM - 1]] : b;
      let inner;
      if (kind === 'hairpin') inner = `<HairPin><subtype>${s.e.dir === '>' ? 1 : 0}</subtype></HairPin>`;
      else if (kind === 'ottava') { const n = Math.abs(s.e.n); inner = `<Ottava><subtype>${n === 15 ? '15m' : n === 22 ? '22m' : '8v'}${s.e.n > 0 ? 'a' : 'b'}</subtype></Ottava>`; ottIv.push({ a, b: bb, shift: (s.e.n < 0 ? -1 : 1) * ({ 8: 12, 15: 24, 22: 36 }[n] || 12) }); }
      else inner = '<Pedal/>';
      const sp = spanner(kind === 'hairpin' ? 'HairPin' : kind === 'ottava' ? 'Ottava' : 'Pedal', inner, a, bb);
      addPre(a[0], 0, a[1], 1, sp.start);
      addPre(bb[0], 0, bb[1], 0, sp.end);
    };
    M.forEach((w, mi) => {
      const cap = lens[mi] ?? WHOLE;
      for (let vi = 0; vi < maxV; vi++) {
        const voice = w.voices[vi] || [];
        voice.forEach((e, i) => {
          if (e.k !== 'o') return;
          const pos = POS[mi][vi].ps[i];
          if (e.t === 'end' && open[e.of] && open[e.of].length) { const s = open[e.of].pop(); addSpan(e.of, s, [mi, pos]); }
          else if (open[e.t]) {
            if (e.len > 0) {
              let rem = e.len, k = mi, p = pos;
              while (k < nM && rem > (lens[k] - p)) { rem -= lens[k] - p; k++; p = 0; }
              addSpan(e.t, { mi, pos, e }, k < nM ? [k, p + rem] : [nM, 0]);
            } else open[e.t].push({ mi, pos, e });
          } else if (['trill', 'gliss', 'tremolo', 'bracket', 'slurx', 'lyricx', 'volta', 'pbend', 'bend'].includes(e.t)) W('spanner lines');
        });
      }
    });
    for (const k of Object.keys(open)) for (const s of open[k]) addSpan(k, s, [nM, 0]);
    const ottAt = (mi, t) => { let sh = 0; for (const o of ottIv) if ((mi > o.a[0] || (mi === o.a[0] && t >= o.a[1])) && (mi < o.b[0] || (mi === o.b[0] && t < o.b[1]))) sh = o.shift; return sh; };
    // ---- slurs, ties
    const slurOpen = Array.from({ length: maxV }, () => []);
    const seq = Array.from({ length: maxV }, () => []); // note events in voice order
    M.forEach((w, mi) => { for (let vi = 0; vi < maxV; vi++) (w.voices[vi] || []).forEach((e, i) => {
      const t = POS[mi][vi].ps[i];
      if (e.k === 'n' || e.k === 'c') { if (!e.gr) seq[vi].push({ mi, t, e }); }
      if (e.sl === 1) slurOpen[vi].push([mi, t]);
      else if (e.sl === -1 && slurOpen[vi].length) {
        const a = slurOpen[vi].pop(), b = [mi, t];
        const sp = spanner('Slur', '<Slur/>', a, b);
        addPre(a[0], vi, a[1], 1, sp.start); addPre(mi, vi, t, 0, sp.end);
      }
    }); });
    for (const o of slurOpen) if (o.length) W('unfinished slurs');
    const tieStart = new Map(), tieEnd = new Map(); // event -> {pitchIndex: xml}
    seq.forEach(list => list.forEach((cur, idx) => {
      const e = cur.e; if (!e.tie && !(e.nd && e.nd.some(x => x && x.tie))) return;
      const ps = e.k === 'n' ? [e.p] : e.p;
      ps.forEach((p, k) => {
        const tied = e.k === 'n' ? e.tie : (e.nd && e.nd[k] && e.nd[k].tie) || (e.tie && !(e.nd && e.nd.some(x => x && x.tie)));
        if (!tied) return;
        for (let j = idx + 1; j < list.length; j++) {
          const nx = list[j], nps = nx.e.k === 'n' ? [nx.e.p] : nx.e.p, nk = nps.indexOf(p);
          if (nk < 0) continue;
          const a = [cur.mi, cur.t], b = [nx.mi, nx.t];
          if (!tieStart.has(e)) tieStart.set(e, {}); if (!tieEnd.has(nx.e)) tieEnd.set(nx.e, {});
          tieStart.get(e)[k] = `<Spanner type="Tie"><Tie/><next>${loc(a, b, 1)}</next></Spanner>`;
          tieEnd.get(nx.e)[nk] = `<Spanner type="Tie"><prev>${loc(a, b, -1)}</prev></Spanner>`;
          break;
        }
      });
    }));
    // ---- volta spans from measure `end`
    let vs = 0;
    while (vs < nM) {
      const en = M[vs].m.end;
      if (!en) { vs++; continue; }
      let ve = vs; while (ve + 1 < nM && JSON.stringify(M[ve + 1].m.end) === JSON.stringify(en)) ve++;
      const a = [vs, 0], b = ve + 1 < nM ? [ve + 1, 0] : [ve, lens[ve]];
      const sp = spanner('Volta', `<Volta><endings>${en.join(',')}</endings><text>${esc(M[vs].m.endt || en.join('., ') + '.')}</text></Volta>`, a, b);
      if (si === 0 || true) { addPre(vs, 0, 0, 1, sp.start); addPre(b[0], 0, b[1], 0, sp.end); }
      vs = ve + 1;
    }
    // ---- emit
    P(`    <Staff id="${si + 1}">`);
    if (si === 0 || true) { const tb = si === 0 ? titleBox() : ''; if (tb) P('      ' + tb); }
    let carryStart = false; let tempoSent = false; let lastTempo = null;
    const lyOpen = [];
    M.forEach((w, mi) => {
      const { m, ch } = w; const cap = lens[mi] ?? WHOLE;
      const L = [];
      const pickLen = m.pick ? Math.max(...POS[mi].map(x => x.total)) : 0;
      let head = `<Measure${m.pick && pickLen > 0 && pickLen < cap ? ` len="${fr(pickLen)}"` : ''}>`;
      if (m.rs || carryStart) head += '<startRepeat/>';
      carryStart = false;
      if (m.bar === 'repend' || m.bar === 'repboth') { head += `<endRepeat>${m.rep > 2 ? m.rep : 2}</endRepeat>`; if (m.bar === 'repboth') carryStart = true; }
      for (const f of m.fl || []) head += flowXml(f);
      if (m.sb) head += '<LayoutBreak><subtype>line</subtype></LayoutBreak>'; else if (m.pb) head += '<LayoutBreak><subtype>page</subtype></LayoutBreak>';
      P('      ' + head);
      for (let vi = 0; vi < maxV; vi++) {
        const voice = w.voices[vi] || [];
        const key = mi + '|' + vi, prs = (pre.get(key) || []).sort((x, y) => x.tick - y.tick || x.ord - y.ord);
        const hasContent = voice.some(e => e.k !== 'r');
        if (vi > 0 && !hasContent && !prs.length) continue;
        const o = [];
        const flushPre = t => { while (prs.length && prs[0].tick <= t) o.push(prs.shift().xml); };
        if (vi === 0) {
          if (ch.cl !== undefined) o.push(`<Clef><concertClefType>${clefName(ch.cl)}</concertClefType><transposingClefType>${clefName(ch.cl)}</transposingClefType></Clef>`);
          if (ch.ks !== undefined) {
            if (m.ka) W('custom key signatures');
            const mode = m.km && /^(minor|dorian|phrygian|lydian|mixolydian|aeolian|locrian|ionian|major)$/.test(m.km) ? `<mode>${m.km}</mode>` : '';
            const conc = chr ? Math.max(-7, Math.min(7, ch.ks + wrap12(chr * 7))) : ch.ks;
            o.push(`<KeySig><concertKey>${conc}</concertKey>${chr ? `<actualKey>${ch.ks}</actualKey>` : ''}${mode}</KeySig>`);
          }
          if (ch.ts !== undefined) o.push(`<TimeSig><sigN>${ch.ts[0]}</sigN><sigD>${ch.ts[1]}</sigD></TimeSig>`);
          if (si === 0 && ch.tmp !== undefined && ch.tmp !== lastTempo) { lastTempo = ch.tmp; o.push(tempoXml(ch.tmp, 'quarter', 0, '')); }
        }
        // tuplet grouping
        const groupsAt = new Map(); // event index -> {start:[tuplet xml], end:n}
        { let i = 0;
          while (i < voice.length) {
            const e = voice[i];
            if (!e.tp || e.k === 'x' || e.k === 'o') { i++; continue; }
            let j = i; const run = [];
            while (j < voice.length && (voice[j].k === 'x' || voice[j].k === 'o' || (voice[j].tp && voice[j].tp[0] === e.tp[0] && voice[j].tp[1] === e.tp[1]))) { if (voice[j].k !== 'x' && voice[j].k !== 'o') run.push(j); j++; }
            const nom = ev => { let t = WHOLE / (ev.d || 4); return Math.round(t * (2 - 1 / (1 << (ev.dt || 0)))); };
            const bases = [...new Set(run.map(k => nom(voice[k])))].sort((a, b) => b - a);
            let p = 0;
            while (p < run.length) {
              let done = false;
              for (const base of [nom(voice[run[p]]), ...bases]) {
                let sum = 0, q = p; while (q < run.length && sum < e.tp[0] * base) { sum += nom(voice[run[q]]); q++; }
                if (sum === e.tp[0] * base) {
                  const bd = Math.round(WHOLE / base); const bn = TYPE[bd] || 'eighth';
                  groupsAt.set(run[p], { xml: `<Tuplet><normalNotes>${e.tp[1]}</normalNotes><actualNotes>${e.tp[0]}</actualNotes><baseNote>${bn}</baseNote></Tuplet>` });
                  const last = run[q - 1]; groupsAt.set(last, Object.assign(groupsAt.get(last) || {}, { end: 1 }));
                  p = q; done = true; break;
                }
              }
              if (!done) { W('irregular tuplets'); const q = run.length; const bd = Math.round(WHOLE / nom(voice[run[p]])); groupsAt.set(run[p], { xml: `<Tuplet><normalNotes>${e.tp[1]}</normalNotes><actualNotes>${e.tp[0]}</actualNotes><baseNote>${TYPE[bd] || 'eighth'}</baseNote></Tuplet>` }); groupsAt.set(run[q - 1], Object.assign(groupsAt.get(run[q - 1]) || {}, { end: 1 })); p = q; }
            }
            i = j;
          } }
        let pos = 0;
        voice.forEach((e, i) => {
          const g = groupsAt.get(i);
          const at = POS[mi][vi].ps[i];
          flushPre(at);
          if (g && g.xml) o.push(g.xml);
          if (e.k === 'x') { if (e.txt) o.push(`<StaffText>${e.pos === 'b' ? '<placement>below</placement>' : ''}<text>${esc(e.txt)}</text></StaffText>`); }
          else if (e.k === 'o') objXml(e, o);
          else {
            if (e.dyn) dynXml(e.dyn, o);
            if (e.k === 'r') {
              if (e.full) o.push(`<Rest><durationType>measure</durationType><duration>${fr(cap)}</duration></Rest>`);
              else o.push(`<Rest>${durXml(e)}${arts(e)}</Rest>`);
            } else o.push(chordXml(e, mi, at, vi));
          }
          if (g && g.end) o.push('<endTuplet/>');
          pos = at;
        });
        flushPre(Infinity);
        if (vi === 0 && !voice.length) o.push(`<Rest><durationType>measure</durationType><duration>${fr(cap)}</duration></Rest>`);
        if (vi === 0 && BAR[m.bar]) o.push(`<BarLine><subtype>${BAR[m.bar]}</subtype></BarLine>`);
        P('        <voice>'); for (const x of o) P('          ' + x); P('        </voice>');
      }
      P('      </Measure>');
    });
    P('    </Staff>');

    // ------------------------------------------------------------ helpers (closures over staff state)
    function durXml(e) {
      const d = e.d || 4;
      return `<durationType>${TYPE[d] || 'quarter'}</durationType>${e.dt ? `<dots>${Math.min(3, e.dt)}</dots>` : ''}`;
    }
    function arts(e) {
      let s = '';
      for (const a of e.ar || []) {
        if (ART[a]) s += `<Articulation><subtype>${ART[a]}</subtype></Articulation>`;
        else if (a === 'fer') s += '<Fermata><subtype>fermataAbove</subtype></Fermata>';
        else if (a === 'arp') s += '<Arpeggio><subtype>0</subtype></Arpeggio>';
        else if (TREM[a]) s += `<Tremolo><subtype>${TREM[a]}</subtype></Tremolo>`;
        else W('ornaments');
      }
      return s;
    }
    function lyricsXml(e, ticks) {
      const arr = e.ly === undefined ? [] : Array.isArray(e.ly) ? e.ly : [e.ly];
      let s = '';
      arr.forEach((t, v) => {
        if (!t) { return; }
        let txt = String(t), ext = false, hy = false;
        if (/[^\\]_$/.test(txt) || txt === '_') { ext = true; txt = txt.slice(0, -1); } else if (txt.endsWith('-')) { hy = true; txt = txt.slice(0, -1); }
        const was = lyOpen[v];
        const syl = hy ? (was ? 'middle' : 'begin') : (was ? 'end' : 'single');
        lyOpen[v] = hy;
        s += `<Lyrics>${v ? `<no>${v}</no>` : ''}${syl !== 'single' ? `<syllabic>${syl}</syllabic>` : ''}<text>${esc(txt.replace(/\\_/g, '_'))}</text>${ext ? `<ticks>${Math.round(ticks / 2)}</ticks>` : ''}</Lyrics>`;
      });
      return s;
    }
    function tpcOf(letter, alt) { return 14 + STEP_FIFTHS[letter] + 7 * alt; }
    function noteXml(e, k, p, mi, at) {
      const pp = parsePitch(p);
      const nd = e.k === 'c' ? ((e.nd && e.nd[k]) || {}) : e;
      const qa = (nd.qa !== undefined ? nd.qa : e.qa);
      const shift = ottAt(mi, at);
      const writtenMidi = (pp.oct + 1) * 12 + STEP_SEMI[pp.letter] + pp.alt;
      const snd = writtenMidi + chr + shift;
      let s = '<Note>';
      if (tieStart.has(e) && tieStart.get(e)[k] !== undefined) s += tieStart.get(e)[k];
      if (tieEnd.has(e) && tieEnd.get(e)[k] !== undefined) s += tieEnd.get(e)[k];
      const hd = nd.hd || e.hd; if (hd && HEAD[hd]) s += `<headGroup>${HEAD[hd]}</headGroup>`;
      for (const f of e.fg || []) if (k === 0) s += `<Fingering><text>${esc(f)}</text></Fingering>`;
      s += `<pitch>${snd}</pitch>`;
      if (chr) {
        const dia = (st.tw ? st.tw.dia : diaOfSemis(chr));
        const stepIdx = LETTERS.indexOf(pp.letter) + dia;
        const letter = LETTERS[((stepIdx % 7) + 7) % 7];
        const octave = pp.oct + Math.floor(stepIdx / 7);
        let alt = snd - shift - ((octave + 1) * 12 + STEP_SEMI[letter]); if (alt > 6) alt -= 12; if (alt < -6) alt += 12;
        alt = Math.max(-3, Math.min(3, alt));
        s += `<tpc>${tpcOf(letter, alt)}</tpc><tpc2>${tpcOf(pp.letter, pp.alt)}</tpc2>`;
      } else s += `<tpc>${tpcOf(pp.letter, pp.alt)}</tpc>`;
      if (qa && Math.abs(qa) % 2 === 1) {
        if (QACC[qa]) s += `<Accidental><subtype>${QACC[qa]}</subtype></Accidental><tuning>${qa > 0 ? 50 : -50}</tuning>`;
        else W('quarter tones (nearest semitone)');
      } else if (qa && Math.abs(qa) === 6) W('quarter tones (nearest semitone)');
      if (nd.fret !== undefined || e.fret !== undefined) { const f = nd.fret ?? e.fret, sg = nd.str ?? e.str; s += `<fret>${f}</fret>${sg ? `<string>${sg - 1}</string>` : ''}`; }
      return s + '</Note>';
    }
    function chordXml(e, mi, at, vi) {
      const ps = e.k === 'n' ? [e.p] : e.p;
      const ticks = evTicks(e);
      let s = '<Chord>';
      if (e.gr) s += e.gt === 'acc' ? '<acciaccatura/>' : e.gt === 'after' ? '<grace8after/>' : '<appoggiatura/>';
      s += durXml(e);
      if (e.st === 'u' || e.st === 'd') s += `<StemDirection>${e.st === 'u' ? 'up' : 'down'}</StemDirection>`;
      s += lyricsXml(e, ticks) + arts(e);
      for (let k = 0; k < ps.length; k++) s += noteXml(e, k, ps[k], mi, at);
      return s + '</Chord>';
    }
    function dynXml(v, o) { if (DYNS.has(v)) o.push(`<Dynamic><subtype>${v}</subtype></Dynamic>`); else if (v) o.push(`<StaffText><text>${esc(v)}</text></StaffText>`); }
    function tempoXml(bpm, base, dots, txt) {
      const q = { whole: 4, half: 2, quarter: 1, eighth: 0.5 }[base] || 1;
      const sym = { 1: 'metNoteQuarterUp', 2: 'metNoteHalfUp', 4: 'metNoteWhole', 0.5: 'metNote8thUp' }[q];
      return `<Tempo><tempo>${+(bpm * q / 60).toFixed(6)}</tempo><followText>1</followText><text>${txt ? esc(txt) + ' ' : ''}<sym>${sym}</sym>${dots ? '<sym>metAugmentationDot</sym>' : ''} = ${Math.round(bpm)}</text></Tempo>`;
    }
    function flowXml(f) {
      const mk = (label, text) => `<Marker><style>Repeat Text Right</style><text>${text}</text><label>${label}</label></Marker>`;
      if (f === 'segno') return mk('segno', '<sym>segno</sym>');
      if (f === 'coda') return mk('codab', '<sym>coda</sym>');
      if (f === 'tocoda') return mk('coda', 'To Coda');
      if (f === 'fine') return mk('fine', 'Fine');
      if (JUMP[f]) { const [to, until, cont] = JUMP[f]; const tx = { dc: 'D.C.', dcalfine: 'D.C. al Fine', dcalcoda: 'D.C. al Coda', ds: 'D.S.', dsalfine: 'D.S. al Fine', dsalcoda: 'D.S. al Coda' }[f]; return `<Jump><style>Repeat Text Right</style><text>${tx}</text><jumpTo>${to}</jumpTo><playUntil>${until}</playUntil><continueAt>${cont}</continueAt></Jump>`; }
      W('navigation marks'); return '';
    }
    function objXml(e, o) {
      switch (e.t) {
        case 'tempo': if (e.bpm) o.push(tempoXml(e.bpm, { 1: 'whole', 2: 'half', 4: 'quarter', 8: 'eighth' }[e.base || 4], e.bd, e.txt || '')); else if (e.txt) o.push(`<StaffText><text>${esc(e.txt)}</text></StaffText>`); break;
        case 'dyn': dynXml(e.v, o); break;
        case 'text': case 'expr': case 'pstyle': if (e.txt) o.push(`<StaffText><text>${esc(e.txt)}</text></StaffText>`); break;
        case 'rehearsal': o.push(`<RehearsalMark><text>${esc(e.txt || '')}</text></RehearsalMark>`); break;
        case 'flow': o.push(flowXml(e.f)); break;
        case 'chord': {
          if (!e.s) break;
          const r = e.r || e.s[0], m1 = /^([A-G])(#{1,2}|b{1,2})?/.exec(r);
          if (m1) o.push(`<Harmony><root>${tpcOf(m1[1], (m1[2] || '').startsWith('#') ? m1[2].length : -(m1[2] || '').length)}</root><name>${esc(e.q ?? e.s.slice(m1[0].length).replace(/\/.*$/, ''))}</name>${/\/([A-G][#b]*)$/.test(e.s) ? `<base>${(() => { const b = /\/([A-G])(#{1,2}|b{1,2})?$/.exec(e.s); return tpcOf(b[1], (b[2] || '').startsWith('#') ? b[2].length : -(b[2] || '').length); })()}</base>` : ''}</Harmony>`);
          else o.push(`<Harmony><name>${esc(e.s)}</name></Harmony>`);
          break;
        }
        case 'fb': if (e.f && e.f.length) o.push(`<FiguredBass><ticks>480</ticks>${e.f.map(x => { const mm = /^(bb|b|n|#|x)?(\d*)$/.exec(x); return mm ? `<FiguredBassItem>${mm[1] ? `<prefix>${{ bb: 1, b: 2, n: 3, '#': 4, x: 5 }[mm[1]]}</prefix>` : ''}${mm[2] ? `<digit>${mm[2]}</digit>` : ''}</FiguredBassItem>` : ''; }).join('')}</FiguredBass>`); break;
        case 'clef': o.push(`<Clef><concertClefType>${clefName(e.c)}</concertClefType><transposingClefType>${clefName(e.c)}</transposingClefType></Clef>`); break;
        case 'hairpin': case 'ottava': case 'pedal': case 'end': break; // handled as spanners
        case 'unk': case 'fmark': break;
        default: if (!['instr', 'mpc', 'sysex', 'swing', 'human', 'pedalpt', 'bar', 'break', 'cue', 'key', 'time'].includes(e.t)) W('other marks'); break;
      }
    }
  }
  const warn = [...warnings];
  if (warn.length) out.splice(bodyStart, 0, `<!-- hmp-warnings: ${warn.join('; ').replace(/--/g, '-')} -->`);
  return { lines: out, warnings: warn };
}

// ------------------------------------------------------------------ ZIP (mscz)
const CRC_T = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = u8 => { let c = 0xffffffff; for (let i = 0; i < u8.length; i++) c = CRC_T[(c ^ u8[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
async function deflateRaw(u8) {
  if (typeof CompressionStream === 'undefined') return null;
  const cs = new CompressionStream('deflate-raw');
  const w = cs.writable.getWriter(); w.write(u8); w.close();
  const parts = []; const r = cs.readable.getReader(); let n = 0;
  for (;;) { const { done, value } = await r.read(); if (done) break; parts.push(value); n += value.length; }
  const o = new Uint8Array(n); let p = 0; for (const c of parts) { o.set(c, p); p += c.length; }
  return o;
}
// files: [{name, data:Uint8Array}] -> Uint8Array (ZIP, deflated when the platform can, else stored)
export async function zipBytes(files) {
  const enc = new TextEncoder(); const chunks = []; const central = []; let off = 0;
  const u16 = v => [v & 255, (v >> 8) & 255], u32 = v => [v & 255, (v >> 8) & 255, (v >> 16) & 255, (v >>> 24) & 255];
  for (const f of files) {
    const nameB = enc.encode(f.name), crc = crc32(f.data);
    let comp = await deflateRaw(f.data), method = 8;
    if (!comp || comp.length >= f.data.length) { comp = f.data; method = 0; }
    const lh = Uint8Array.from([0x50, 0x4b, 3, 4, ...u16(20), ...u16(0x0800), ...u16(method), ...u16(0), ...u16(0x21), ...u32(crc), ...u32(comp.length), ...u32(f.data.length), ...u16(nameB.length), ...u16(0)]);
    chunks.push(lh, nameB, comp);
    central.push(Uint8Array.from([0x50, 0x4b, 1, 2, ...u16(20), ...u16(20), ...u16(0x0800), ...u16(method), ...u16(0), ...u16(0x21), ...u32(crc), ...u32(comp.length), ...u32(f.data.length), ...u16(nameB.length), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(off)]), nameB);
    off += lh.length + nameB.length + comp.length;
  }
  let cdSize = 0; for (const c of central) { chunks.push(c); cdSize += c.length; }
  chunks.push(Uint8Array.from([0x50, 0x4b, 5, 6, 0, 0, 0, 0, ...u16(files.length), ...u16(files.length), ...u32(cdSize), ...u32(off), 0, 0]));
  let n = 0; for (const c of chunks) n += c.length;
  const o = new Uint8Array(n); let p = 0; for (const c of chunks) { o.set(c, p); p += c.length; }
  return o;
}
const safeName = t => (String(t || 'score').replace(/[^\w\-. ]+/g, '').trim().slice(0, 60) || 'score');

// .mscz bytes from hmpscore lines (array or iterable of strings)
export async function museScoreZip(lines) {
  const sc = readScore(lines);
  const { lines: out, warnings } = exportMuseScore(sc);
  const name = safeName(sc.hdr.title) + '.mscx';
  const enc = new TextEncoder();
  const container = `<?xml version="1.0" encoding="UTF-8"?>\n<container>\n  <rootfiles>\n    <rootfile full-path="${esc(name)}">${esc(name)}</rootfile>\n  </rootfiles>\n</container>\n`;
  const data = await zipBytes([{ name: 'META-INF/container.xml', data: enc.encode(container) }, { name, data: enc.encode(out.join('\n') + '\n') }]);
  return { bytes: data, warnings, name };
}
export function museScoreText(lines) {
  const sc = readScore(lines);
  return exportMuseScore(sc);
}
void ConvertError; void BAD_FILE;
