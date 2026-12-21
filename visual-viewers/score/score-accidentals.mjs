// Accidentals in quarter-tone units (double/triple sharps and flats, quarter tones). MIT, no dependencies. See FORMAT.md "Accidentals".
//
// A pitch alteration is an integer q in quarter tones: ..., -4 double flat, -3 three-quarter flat, -2 flat, -1 quarter flat, 0 natural,
// +1 quarter sharp, +2 sharp, +3 three-quarter sharp, +4 double sharp, +6 triple sharp (-6 triple flat). 5 and -5 have no sign and are not offered.
// Storage keeps old readers working: `p` always holds a plain pitch (the fallback spelling, alteration clamped to a semitone
// accidental between bb and x, quarter tones cut toward the natural), and only when the exact value differs (odd q, or |q| = 6) the
// event adds `qa` (single note) or `nd[k].qa` (chord head k). Plain files never contain `qa`.
export const QA_LIST = [-6, -4, -3, -2, -1, 0, 1, 2, 3, 4, 6];
const STEP_SEMI = [0, 2, 4, 5, 7, 9, 11], ALTER_STR = ['bb', 'b', '', '#', 'x'], STEPS = 'CDEFGAB';
const sgn = x => x < 0 ? -1 : 1;
export const QA_ID = { '': 0, n: 0, '#': 2, b: -2, x: 4, '##': 4, bb: -4, '###': 6, bbb: -6, qs: 1, tqs: 3, qf: -1, tqf: -3 };
// Friendly labels (tooltips) and the text used when no music font is available.
export const QA_INFO = {
  '-6': { id: 'bbb', name: 'Triple flat', txt: 'b♭♭' }, '-4': { id: 'bb', name: 'Double flat', txt: '♭♭' }, '-3': { id: 'tqf', name: 'Three-quarter flat (three quarter tones down)', txt: '♭↓' },
  '-2': { id: 'b', name: 'Flat', txt: '♭' }, '-1': { id: 'qf', name: 'Half flat (quarter tone down)', txt: '♭½' }, 0: { id: 'n', name: 'Natural', txt: '♮' },
  1: { id: 'qs', name: 'Half sharp (quarter tone up)', txt: '♯½' }, 2: { id: '#', name: 'Sharp', txt: '♯' }, 3: { id: 'tqs', name: 'Three-quarter sharp (three quarter tones up)', txt: '♯↑' },
  4: { id: 'x', name: 'Double sharp', txt: '×' }, 6: { id: '###', name: 'Triple sharp', txt: '♯×' },
};
// Accept a number (quarter tones), a name ('x', 'bb', '###', 'qs', 'tqs', 'qf', 'tqf', '#', 'b', 'n') or null. Returns the integer or null.
export function qaParse(v) {
  if (typeof v === 'number') return Number.isInteger(v) && v >= -6 && v <= 6 && v !== 5 && v !== -5 ? v : null;
  if (typeof v === 'string') { const s = v.trim(); if (/^-?\d$/.test(s)) return qaParse(+s); return Object.hasOwn(QA_ID, s) ? QA_ID[s] : null; }
  return null;
}
export const isMicro = q => (q & 1) !== 0;                       // a real quarter tone (needs pitch bend)
export const needsQa = q => isMicro(q) || q > 4 || q < -4;        // not representable in `p`
export const fallbackAlter = q => Math.max(-2, Math.min(2, Math.trunc(q / 2)));
const PRE = /^([A-G])(bb|b|n|x|##|#)?(-?\d)$/, AL = { '': 0, n: 0, '#': 1, b: -1, x: 2, '##': 2, bb: -2 };
export function parts(s) { const m = PRE.exec(s); return m ? { step: STEPS.indexOf(m[1]), alter: AL[m[2] || ''], oct: +m[3] } : { step: 0, alter: 0, oct: 4 }; }
export const spell = (step, alter, oct) => STEPS[step] + ALTER_STR[alter + 2] + oct;
// Exact alteration (quarter tones) of head k of a note or chord event.
export function qaOf(e, k = 0) {
  const nd = e.k === 'c' ? e.nd && e.nd[k] : e;
  if (nd && nd.qa !== undefined) { const q = qaParse(nd.qa); if (q !== null) return q; }
  const p = e.k === 'n' ? e.p : e.p && e.p[k];
  return 2 * parts(p || 'C4').alter;
}
// Pitch string (fallback spelling) for a step/octave with the quarter-tone alteration q.
export const pitchWith = (step, oct, q) => spell(step, fallbackAlter(q), oct);
// Set head k to q (updates p fallback, qa, and the chord-wide microtone flag). Works in place.
export function setHead(e, k, q) {
  const list = e.k === 'n' ? [e.p] : e.p, pp = parts(list[k]), ps = pitchWith(pp.step, pp.oct, q);
  if (e.k === 'n') { e.p = ps; if (needsQa(q)) e.qa = q; else delete e.qa; }
  else {
    e.p[k] = ps;
    if (needsQa(q)) { e.nd = padNd(e); e.nd[k].qa = q; } else if (e.nd && e.nd[k]) delete e.nd[k].qa;
  }
  return syncMt(e);
}
const padNd = e => { const nd = Array.isArray(e.nd) ? e.nd : []; while (nd.length < e.p.length) nd.push({}); return nd; };
// Is any head of this event a quarter tone? (the owner's rule: then EVERY head of the stem is in microtone mode)
export function isMtEvent(e) {
  if (!e || (e.k !== 'n' && e.k !== 'c')) return false;
  if (e.k === 'n') return e.qa !== undefined && qaParse(e.qa) !== null && isMicro(qaParse(e.qa));
  if (!Array.isArray(e.nd)) return false;
  for (let k = 0; k < e.p.length; k++) { const n = e.nd[k]; if (n && n.qa !== undefined) { const q = qaParse(n.qa); if (q !== null && isMicro(q)) return true; } }
  return false;
}
// Keep the stored `mt:1` flags equal to the rule: chords with a quarter-tone head flag every head, others carry none. Idempotent.
// Returns true when something changed. Single notes never carry mt (their only head is the quarter tone).
export function syncMt(e) {
  if (!e || (e.k !== 'n' && e.k !== 'c')) return false;
  let ch = false;
  if (e.k === 'n') { if (e.mt !== undefined) { delete e.mt; ch = true; } return ch; }
  const mt = isMtEvent(e);
  if (mt) { e.nd = padNd(e); for (const n of e.nd) if (n.mt !== 1) { n.mt = 1; ch = true; } }
  else if (Array.isArray(e.nd)) {
    for (const n of e.nd) if (n && n.mt !== undefined) { delete n.mt; ch = true; }
    if (ch && e.nd.every(n => !n || !Object.keys(n).length)) delete e.nd;
  }
  return ch;
}
// Enforce the rule on every note event of a measure (load, paste, undo). Cheap: only touches chords that need it.
export function syncMeasure(m) { let n = 0; if (m && m.v) for (const sv of m.v) for (const v of sv) for (const e of v) if (e.k === 'c' || e.qa !== undefined) { if (syncMt(e)) n++; } return n; }
// Sounding pitch as nearest-below-or-at semitone plus cents: note = natural + trunc(q/2), cents = 50 for an odd q (sign follows q).
export const semisOf = q => Math.trunc(q / 2);
export const centsOf = q => (q - 2 * Math.trunc(q / 2)) * 50;
export const bendOf = (cents, range = 2) => Math.max(0, Math.min(16383, Math.round(8192 + cents / (range * 100) * 8192)));
// MIDI note (before staff transposition) of a head: natural + q/2 truncated; and the cents bend.
export const midiBend = (pstr, q) => { const pp = parts(pstr); return { note: 12 * (pp.oct + 1) + STEP_SEMI[pp.step] + semisOf(q), cents: centsOf(q), alterFallback: pp.alter }; };
// Cycling: '+' / '-' go to the next even value (sharp, double, triple); stepQ moves through the whole list one sign at a time.
export const stepQ = (q, dir) => { let i = QA_LIST.indexOf(q); if (i < 0) i = QA_LIST.findIndex(x => x >= q); if (i < 0) i = QA_LIST.length - 1; return QA_LIST[Math.max(0, Math.min(QA_LIST.length - 1, i + dir))]; };
export const stepFull = (q, dir) => { let n = q + dir; if (n === 5) n = dir > 0 ? 6 : 4; else if (n === -5) n = dir < 0 ? -6 : -4; return Math.max(-6, Math.min(6, n)); };
export const stepWhole = (q, dir) => { const n = q % 2 === 0 ? q + 2 * dir : q + dir; return Math.max(-6, Math.min(6, n)); };
// Glyph code for q from a GL table (score-glyphs.mjs). Keys: accQS etc. Falls back to the nearest plain sign for unknown values.
export const accGlyph = (q, GL) => q === 0 ? GL.n : q === 2 ? GL['#'] : q === -2 ? GL.b : q === 4 ? GL.x : q === -4 ? GL.bb : q === 1 ? GL.accQS : q === 3 ? GL.accTQS : q === -1 ? GL.accQF : q === -3 ? GL.accTQF : q === 6 ? GL.accTS : q === -6 ? GL.accTF : q > 4 ? GL.x : q < -4 ? GL.bb : GL.n;
// Width of the sign in staff spaces for column layout (plain signs keep the engraver's classic 0.95).
export const accWidth = q => (q === 1 || q === -1 || q === 2 || q === -2 || q === 0 || q === 4 || q === -4) ? 0.95 : q === 3 ? 1.35 : q === -3 ? 1.95 : q === 6 ? 2.1 : q === -6 ? 2.45 : 0.95;
// ---- MusicXML
export const xmlAlter = q => q / 2;                                     // <alter> value in semitones (0.5, 1.5, -0.5 ...)
export const xmlAccidental = q => ({ 1: 'quarter-sharp', 3: 'three-quarters-sharp', '-1': 'quarter-flat', '-3': 'three-quarters-flat', 6: 'triple-sharp', '-6': 'triple-flat' })[q] || null;
// Read: <alter> (number or string) and optional <accidental> name -> q, or null when not representable.
export function qaFromXml(alter, accidental) {
  const a = Number(alter); if (!Number.isFinite(a)) return null;
  const q = Math.round(a * 2); if (Math.abs(a * 2 - q) > 0.01) return null;
  if (accidental === 'sharp-sharp' || accidental === 'double-sharp') return 4; if (accidental === 'flat-flat') return -4;
  return qaParse(q);
}
// ---- editing text: step + sign name + octave, e.g. "C#4", "Dqs3" (half sharp), "Ftqf5" (three-quarter flat), "G###2", "Ebbb4" (triple flat)
const TXT = /^([A-G])(bbb|bb|b|n|x|###|##|#|tqs|tqf|qs|qf)?(-?\d)$/;
export const isPitchText = s => TXT.test(s);
export function parseText(s) {
  const m = TXT.exec(s); if (!m) return null;
  const q = QA_ID[m[2] || ''], step = STEPS.indexOf(m[1]), oct = +m[3];
  return { p: pitchWith(step, oct, q), q, step, oct };
}
export function pitchText(e, k = 0) {
  const p = parts(e.k === 'n' ? e.p : e.p[k]), q = qaOf(e, k), id = QA_INFO[q] ? QA_INFO[q].id : '';
  return STEPS[p.step] + (q === 0 ? '' : id) + p.oct;
}
