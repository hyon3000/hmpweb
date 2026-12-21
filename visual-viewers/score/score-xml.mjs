// MusicXML 3.1 (partwise) writer for the score model. Write only. Yields strings so the output can be streamed into a Blob.
import { qaOf, xmlAlter, xmlAccidental } from './score-accidentals.mjs';
import { TPQ, parsePitch, evTicks, measureLen, resolveStates } from './score-model.mjs';
import { ctlXml } from './score-xml-ctl.mjs';
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const TYPE = { 1: 'whole', 2: 'half', 4: 'quarter', 8: 'eighth', 16: '16th', 32: '32nd', 64: '64th' };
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
      const m = measures[mi], st = sts[mi], len = measureLen(m, st.ts); let x = `<measure number="${mi + 1}">\n`;
      const attrs = [];
      if (mi === 0) attrs.push(`<divisions>${TPQ}</divisions>`);
      if (mi === 0 || m.ks != null && st.ksChanged) attrs.push(`<key><fifths>${st.ks}</fifths></key>`);
      if (mi === 0 || st.tsChanged) attrs.push(`<time><beats>${st.ts[0]}</beats><beat-type>${st.ts[1]}</beat-type></time>`);
      if (stf.trans && mi === 0) attrs.push(`<transpose><chromatic>${-stf.trans}</chromatic></transpose>`);
      if (mi === 0 || st.clefChanged[s]) { const [sign, line] = CLEF[st.clefs[s]] || CLEF.g; attrs.push(`<clef><sign>${sign}</sign><line>${line}</line></clef>`); }
      if (attrs.length) x += '<attributes>' + attrs.join('') + '</attributes>\n';
      if (m.tmp && (mi === 0 || st.tmpNew)) x += `<direction placement="above"><direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>${st.tmp}</per-minute></metronome></direction-type><sound tempo="${st.tmp}"/></direction>\n`;
      if (m.rs || m.end) x += `<barline location="left">${m.rs ? '<repeat direction="forward"/>' : ''}${m.end ? `<ending number="${m.end.join(',')}" type="start"/>` : ''}</barline>\n`;
      const voices = m.v[s] || [[]];
      voices.forEach((voice, vi) => {
        if (vi > 0) x += `<backup><duration>${len}</duration></backup>\n`;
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
          ps.forEach((pstr, k) => {
            const p = parsePitch(pstr), qx = qaOf(e, k), xa = xmlAccidental(qx);   // quarter tones: <alter>0.5</alter> + <accidental>quarter-sharp</accidental>
            let n = '<note' + (e.hid ? ' print-object="no"' : '') + '>' + (e.gr ? '<grace' + (e.d >= 8 ? ' slash="yes"' : '') + '/>' : '') + (k ? '<chord/>' : '');
            n += `<pitch><step>${'CDEFGAB'[p.step]}</step>${p.alter || qx ? `<alter>${xmlAlter(qx)}</alter>` : ''}<octave>${p.oct}</octave></pitch>${common}${e.tie ? '<tie type="start"/>' : ''}<voice>${vnum}</voice><type>${type}</type>${dots}${xa ? `<accidental>${xa}</accidental>` : ''}${tm}`;
            if (e.dir) n += `<stem>${e.dir === 'u' ? 'up' : 'down'}</stem>`; else if (e.st) n += `<stem>${e.st === 'u' ? 'up' : 'down'}</stem>`;
            let nota = '';
            if (e.tie) nota += '<tied type="start"/>';
            if (e.sl === 1) nota += '<slur type="start"/>'; if (e.sl === -1) nota += '<slur type="stop"/>';
            const ar = (e.ar || []).map(a => a === 'stac' ? '<staccato/>' : a === 'acc' ? '<accent/>' : a === 'ten' ? '<tenuto/>' : a === 'marc' ? '<strong-accent/>' : '').join('');
            if (ar) nota += `<articulations>${ar}</articulations>`; if (e.ar?.includes('fer')) nota += '<fermata/>';
            if (nota) n += `<notations>${nota}</notations>`;
            if (e.ly && k === 0) { const l = Array.isArray(e.ly) ? e.ly : [e.ly]; l.forEach((syl, vi2) => { if (!syl) return; const hy = /-$/.test(syl); n += `<lyric number="${vi2 + 1}"><syllabic>${hy ? 'begin' : 'single'}</syllabic><text>${esc(syl.replace(/-$/, ''))}</text></lyric>`; }); }
            x += n + '</note>\n';
          });
          pos += dur;
        }
        void pos;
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
