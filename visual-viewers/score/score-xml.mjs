// MusicXML 3.1 (partwise) writer for the score model. Write only. Yields strings so the output can be streamed into a Blob.
import { qaOf, xmlAlter, xmlAccidental } from './score-accidentals.mjs?v=d8381332';
import { TPQ, parsePitch, evTicks, resolveStates } from './score-model.mjs?v=ea6c3712';
import { ctlXml } from './score-xml-ctl.mjs?v=ed632d9c';
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const TYPE = { 0.125: 'maxima', 0.25: 'long', 0.5: 'breve', 1: 'whole', 2: 'half', 4: 'quarter', 8: 'eighth', 16: '16th', 32: '32nd', 64: '64th', 128: '128th', 256: '256th', 512: '512th', 1024: '1024th', 2048: '1024th', 4096: '1024th' };   // MusicXML has no 2048th/4096th <type>; <duration> (divisions = TPQ) stays exact
const CLEF = { g: ['G', 2], f: ['F', 4], c: ['C', 3], t: ['C', 4], p: ['percussion', 2] };
const DYN = new Set(['ppp', 'pp', 'p', 'mp', 'mf', 'f', 'ff', 'fff', 'sf', 'sfz', 'fp', 'rfz']);
export function* scoreToXml(hdr, staves, measures, opts = {}) {
  const sts = resolveStates(measures, staves);
  yield '<?xml version="1.0" encoding="UTF-8" standalone="no"?>\n<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 3.1 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">\n<score-partwise version="3.1">\n';
  yield `<work><work-title>${esc(hdr.title || '')}</work-title></work>\n<identification>${hdr.composer ? `<creator type="composer">${esc(hdr.composer)}</creator>` : ''}<encoding><software>HMP Web score editor</software></encoding></identification>\n`;
  yield '<part-list>\n' + staves.map((s, i) => `<score-part id="P${i + 1}"><part-name>${esc(s.name || 'Staff ' + (i + 1))}</part-name><midi-instrument id="P${i + 1}-I1"><midi-channel>${(s.ch & 15) + 1}</midi-channel><midi-program>${(s.prog & 127) + 1}</midi-program></midi-instrument></score-part>`).join('\n') + '\n</part-list>\n';
  for (let s = 0; s < staves.length; s++) {
    yield `<part id="P${s + 1}">\n`;
    const stf = staves[s];
    for (let mi = 0; mi < measures.length; mi++) {
      const m = measures[mi], st = sts[mi]; let x = `<measure number="${mi + 1}">\n`;
      const attrs = [];
      if (mi === 0) attrs.push(`<divisions>${TPQ}</divisions>`);
      if (mi === 0 || m.ks != null && st.ksChanged) attrs.push(`<key><fifths>${st.ks}</fifths></key>`);
      if (mi === 0 || st.tsChanged) attrs.push(`<time><beats>${st.ts[0]}</beats><beat-type>${st.ts[1]}</beat-type></time>`);
      if (stf.trans && mi === 0) attrs.push(`<transpose><chromatic>${stf.trans}</chromatic></transpose>`);   // MusicXML: semitones from written to sounding = staff trans
      if (mi === 0 || st.clefChanged[s]) { const [sign, line] = CLEF[st.clefs[s]] || CLEF.g; attrs.push(`<clef><sign>${sign}</sign><line>${line}</line></clef>`); }
      if (attrs.length) x += '<attributes>' + attrs.join('') + '</attributes>\n';
      if (m.tmp && (mi === 0 || st.tmpNew)) x += `<direction placement="above"><direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>${st.tmp}</per-minute></metronome></direction-type><sound tempo="${st.tmp}"/></direction>\n`;
      if (m.rs || m.end) x += `<barline location="left">${m.rs ? '<repeat direction="forward"/>' : ''}${m.end ? `<ending number="${m.end.join(',')}" type="start"/>` : ''}</barline>\n`;
      const voices = m.v[s] || [[]]; let back = 0;   // backup = how far the previous voice actually moved (a short or overfull voice is not the bar length)
      voices.forEach((voice, vi) => {
        if (vi > 0 && back > 0) x += `<backup><duration>${back}</duration></backup>\n`;
        let pos = 0;
        const vnum = vi + 1;
        for (const e of voice) {
          if (e.k === 'o') { if (e.t === 'pbend' || e.u === 1) x += ctlXml(e); continue; }
          if (e.k === 'x') { if (e.txt && !e.hid) x += `<direction placement="${e.pos === 'b' ? 'below' : 'above'}"><direction-type><words>${esc(e.txt)}</words></direction-type></direction>\n`; continue; }
          if (e.dyn && DYN.has(e.dyn)) x += `<direction placement="below"><direction-type><dynamics><${e.dyn}/></dynamics></direction-type></direction>\n`;
          const dur = evTicks(e), type = TYPE[e.d] || 'quarter';
          const common = `${e.gr ? '' : `<duration>${dur}</duration>`}`;
          const tm = e.tp ? `<time-modification><actual-notes>${e.tp[0]}</actual-notes><normal-notes>${e.tp[1]}</normal-notes></time-modification>` : '';
          const dots = '<dot/>'.repeat(e.dt || 0);
          if (e.k === 'r') { x += `<note${e.hid ? ' print-object="no"' : ''}>${e.full ? '<rest measure="yes"/>' : '<rest/>'}<duration>${dur}</duration><voice>${vnum}</voice>${e.full ? '' : `<type>${type}</type>`}${dots}${tm}</note>\n`; pos += dur; continue; }
          if (e.k !== 'n' && e.k !== 'c') continue;
          if (e.hid === 2) { if (!e.gr) { x += `<note print-object="no"><rest/><duration>${dur}</duration><voice>${vnum}</voice><type>${type}</type>${dots}${tm}</note>\n`; pos += dur; } continue; } // hidden and silent: keeps the time, prints and plays nothing
          const ps = e.k === 'n' ? [e.p] : e.p;
          const hh = k => (e.k === 'c' && e.nd && e.nd[k] && e.nd[k].hid) || 0, live = k => hh(k) !== 2, anyLive = ps.some((_, k) => live(k));   // chord head nd[k].hid: 1 = not printed, 2 = not printed and silent (left out, unless every head is)
          ps.forEach((pstr, k) => {
            if (anyLive && !live(k)) return; const first = !ps.slice(0, k).some((_, q) => !anyLive || live(q));
            const p = parsePitch(pstr), qx = qaOf(e, k), xa = xmlAccidental(qx);   // quarter tones: <alter>0.5</alter> + <accidental>quarter-sharp</accidental>
            let n = '<note' + (e.hid || hh(k) ? ' print-object="no"' : '') + '>' + (e.gr ? '<grace' + ((e.gt ? e.gt === 'acc' : e.d >= 8) ? ' slash="yes"' : '') + (e.gt === 'after' ? ' steal-time-previous="20"' : '') + '/>' : '') + (first ? '' : '<chord/>');
            n += `<pitch><step>${'CDEFGAB'[p.step]}</step>${p.alter || qx ? `<alter>${xmlAlter(qx)}</alter>` : ''}<octave>${p.oct}</octave></pitch>${common}${e.tie ? '<tie type="start"/>' : ''}<voice>${vnum}</voice><type>${type}</type>${dots}${xa ? `<accidental>${xa}</accidental>` : ''}${tm}`;
            if (e.dir) n += `<stem>${e.dir === 'u' ? 'up' : 'down'}</stem>`; else if (e.st) n += `<stem>${e.st === 'u' ? 'up' : 'down'}</stem>`;
            let nota = '';
            if (e.tie) nota += '<tied type="start"/>';
            if (e.sl === 1) nota += '<slur type="start"/>'; if (e.sl === -1) nota += '<slur type="stop"/>';
            const ar = (e.ar || []).map(a => a === 'stac' ? '<staccato/>' : a === 'acc' ? '<accent/>' : a === 'ten' ? '<tenuto/>' : a === 'marc' ? '<strong-accent/>' : a === 'stacc' ? '<staccatissimo/>' : a === 'portato' ? '<detached-legato/>' : a === 'breath' ? '<breath-mark/>' : a === 'caesura' ? '<caesura/>' : '').join('');
            if (e.ar && e.ar.length) {   // ornaments, technical marks, arpeggio (MusicXML: mordent = with line = lower; inverted-mordent = upper)
              const orn = e.ar.map(a => ({ trill: '<trill-mark/>', 'trill-flat': '<trill-mark/><accidental-mark>flat</accidental-mark>', 'trill-sharp': '<trill-mark/><accidental-mark>sharp</accidental-mark>', 'trill-nat': '<trill-mark/><accidental-mark>natural</accidental-mark>', mord: '<mordent/>', 'mord-inv': '<inverted-mordent/>', prall: '<inverted-mordent/>', turn: '<turn/>', 'turn-inv': '<inverted-turn/>', 'turn-slash': '<turn slash="yes"/>', trem1: '<tremolo type="single">1</tremolo>', trem2: '<tremolo type="single">2</tremolo>', trem3: '<tremolo type="single">3</tremolo>', 'trem-z': '<tremolo type="single">3</tremolo>' })[a] || '').join('');
              const tech = e.ar.map(a => ({ upbow: '<up-bow/>', downbow: '<down-bow/>', open: '<open-string/>', stopped: '<stopped/>', snap: '<snap-pizzicato/>', harm: '<harmonic/>', thumb: '<thumb-position/>' })[a] || '').join('');
              if (orn) nota += `<ornaments>${orn}</ornaments>`; if (tech) nota += `<technical>${tech}</technical>`;
              if (e.ar.includes('arp') || e.ar.includes('arp-up')) nota += '<arpeggiate direction="up"/>'; else if (e.ar.includes('arp-down')) nota += '<arpeggiate direction="down"/>'; else if (e.ar.includes('nonarp')) nota += '<non-arpeggiate type="bottom"/>';
            }
            if (ar) nota += `<articulations>${ar}</articulations>`; if (e.ar?.includes('fer')) nota += '<fermata/>';
            if (nota) n += `<notations>${nota}</notations>`;
            if (e.ly && first) { const l = Array.isArray(e.ly) ? e.ly : [e.ly]; l.forEach((syl, vi2) => { if (!syl) return; const hy = /-$/.test(syl); n += `<lyric number="${vi2 + 1}"><syllabic>${hy ? 'begin' : 'single'}</syllabic><text>${esc(syl.replace(/-$/, ''))}</text></lyric>`; }); }
            x += n + '</note>\n';
          });
          pos += dur;
        }
        back = pos;
      });
      const right = m.bar === 'final' ? '<bar-style>light-heavy</bar-style>' : m.bar === 'double' ? '<bar-style>light-light</bar-style>' : '';
      const rep = m.bar === 'repend' || m.bar === 'repboth' ? `<repeat direction="backward"${m.rep > 2 ? ` times="${m.rep}"` : ''}/>` : '';
      if (right || rep || m.end) x += `<barline location="right">${right}${m.end ? `<ending number="${m.end.join(',')}" type="stop"/>` : ''}${rep}</barline>\n`;
      yield x + '</measure>\n';
    }
    yield '</part>\n';
  }
  yield '</score-partwise>\n';
}
