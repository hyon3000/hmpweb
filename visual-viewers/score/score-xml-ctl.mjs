// MusicXML for user control objects (best effort): tempo, time, key (also custom keys), bar lines and repeats, navigation marks.
// Pitch bends and volta brackets have no MusicXML form here and are skipped (a comment is written for bends). MIT.
import { xmlAccidental } from './score-accidentals.mjs?v=d8381332';
import { TPQ, WHOLE } from './score-model.mjs?v=ea6c3712';
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const UNIT = { 1: 'whole', 2: 'half', 4: 'quarter', 8: 'eighth', 16: '16th' };
const STEPS = 'CDEFGAB', ORDER_S = [3, 0, 4, 1, 5, 2, 6], ORDER_F = [6, 2, 5, 1, 4, 0, 3];
export function ctlXml(e) {
  switch (e.t) {
    case 'pbend': { const nz = x => Number.isFinite(+x) ? String(+x) : '?'; return `<!-- pitch bend ${e.c !== undefined && e.c !== null ? nz(e.c) : 'raw ' + nz(e.r)} skipped: MusicXML has no pitch bend -->\n`; }
    case 'tempo': {
      if (!(e.bpm > 0)) return '';
      const d = e.base || 4, dt = e.bd || 0, shown = e.bpm * TPQ / (WHOLE / d * (2 - 1 / (1 << dt))), unit = UNIT[d] || 'quarter';
      return `<direction placement="above"><direction-type>${e.txt ? `<words>${esc(e.txt)}</words>` : ''}<metronome><beat-unit>${unit}</beat-unit>${'<beat-unit-dot/>'.repeat(dt)}<per-minute>${+shown.toFixed(3)}</per-minute></metronome></direction-type><sound tempo="${+e.bpm.toFixed(3)}"/></direction>\n`;
    }
    case 'time': return `<attributes><time${e.tsd === 'c' ? ' symbol="common"' : e.tsd === 'cut' ? ' symbol="cut"' : e.tsd === 'none' ? ' print-object="no"' : ''}><beats>${e.tsa ? e.tsa.join('+') : e.ts[0]}</beats><beat-type>${e.ts[1]}</beat-type></time></attributes>\n`;
    case 'key': {
      if (!e.ka) return `<attributes><key><fifths>${e.ks || 0}</fifths></key></attributes>\n`;
      // custom: one key-step / key-alter (/ key-accidental) per altered step, in the usual order (sharps then flats)
      let k = '';
      for (const st of [...ORDER_S.filter(s => e.ka[s] > 0), ...ORDER_F.filter(s => e.ka[s] < 0)]) { const q = Math.round(e.ka[st] * 2), xa = xmlAccidental(q); k += `<key-step>${STEPS[st]}</key-step><key-alter>${e.ka[st]}</key-alter>${xa ? `<key-accidental>${xa}</key-accidental>` : q === 2 ? '<key-accidental>sharp</key-accidental>' : q === -2 ? '<key-accidental>flat</key-accidental>' : q === 4 ? '<key-accidental>double-sharp</key-accidental>' : q === -4 ? '<key-accidental>flat-flat</key-accidental>' : ''}`; }
      return `<attributes><key>${k}</key></attributes>\n`;
    }
    case 'bar': {
      if (e.u !== 1) return '';
      const st = e.style || 'single', times = e.n > 2 ? ` times="${e.n}"` : '';
      if (st === 'repstart') return '<barline location="left"><repeat direction="forward"/></barline>\n';
      if (st === 'repend') return `<barline location="right"><bar-style>light-heavy</bar-style><repeat direction="backward"${times}/></barline>\n`;
      if (st === 'repboth') return `<barline location="right"><bar-style>light-heavy</bar-style><repeat direction="backward"${times}/></barline>\n<barline location="left"><bar-style>heavy-light</bar-style><repeat direction="forward"/></barline>\n`;
      if (st === 'double') return '<barline location="right"><bar-style>light-light</bar-style></barline>\n';
      if (st === 'final') return '<barline location="right"><bar-style>light-heavy</bar-style></barline>\n';
      return '<barline location="right"><bar-style>regular</bar-style></barline>\n';
    }
    case 'flow': {
      if (e.u !== 1) return '';
      const W = { dc: 'D.C.', ds: 'D.S.', dcalfine: 'D.C. al Fine', dsalfine: 'D.S. al Fine', dcalcoda: 'D.C. al Coda', dsalcoda: 'D.S. al Coda', tocoda: 'To Coda', fine: 'Fine' };
      if (e.f === 'segno') return '<direction placement="above"><direction-type><segno/></direction-type><sound segno="s1"/></direction>\n';
      if (e.f === 'coda') return '<direction placement="above"><direction-type><coda/></direction-type><sound coda="c1"/></direction>\n';
      const snd = e.f === 'dc' || e.f === 'dcalfine' || e.f === 'dcalcoda' ? ' dacapo="yes"' : e.f === 'ds' || e.f === 'dsalfine' || e.f === 'dsalcoda' ? ' dalsegno="s1"' : e.f === 'fine' ? ' fine="yes"' : e.f === 'tocoda' ? ' tocoda="c1"' : '';
      return `<direction placement="above"><direction-type><words>${esc(e.txt || W[e.f] || e.f)}</words></direction-type><sound${snd}/></direction>\n`;
    }
    default: return '';
  }
}
