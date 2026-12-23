// SMuFL glyph table for the Bravura font bundled in assets/fonts/Bravura.woff2 (SIL OFL 1.1, see THIRD_PARTY_NOTICES.md). MIT.
// Codepoints follow the SMuFL 1.4 standard; tests/glyph-sheet.mjs renders every entry so a human can verify them.
import { HEADS } from './score-model.mjs?v=ea6c3712';

export const HEAD_W = 1.18;
export const cp = n => String.fromCodePoint(n);

export const GL = {
  gClef: 0xE050, gClef15mb: 0xE051, gClef8vb: 0xE052, gClef8va: 0xE053, gClef15ma: 0xE054,
  cClef: 0xE05C, cClef8vb: 0xE05D, fClef: 0xE062, fClef15mb: 0xE063, fClef8vb: 0xE064, fClef8va: 0xE065, fClef15ma: 0xE066,
  pClef: 0xE069, tabClef: 0xE06D,
  brace: 0xE000, segno: 0xE047, coda: 0xE048, codaSquare: 0xE049, repeatDot: 0xE044,
  comm: 0xE08A, cut: 0xE08B, tsPlus: 0xE08C,
  hBreve: 0xE0A0, hBreveSq: 0xE0A1, h1: 0xE0A2, h2: 0xE0A3, h4: 0xE0A4,
  hx: 0xE0A9, hxHalf: 0xE0A8, hxWhole: 0xE0A7,
  hPlus: 0xE0AF, hPlusHalf: 0xE0AE, hPlusWhole: 0xE0AD,
  hCircleX: 0xE0B3, hCircleXHalf: 0xE0B2, hCircleXWhole: 0xE0B1,
  hSqWhite: 0xE0B8, hSqBlack: 0xE0B9,
  hTriUpWhole: 0xE0BB, hTriUpHalf: 0xE0BC, hTriUp: 0xE0BE,
  hTriDownWhole: 0xE0C5, hTriDownHalf: 0xE0C6, hTriDown: 0xE0C7,
  hSlashed1: 0xE0CF, hSlashed2: 0xE0D0, hSlashedHalf1: 0xE0D1, hSlashedHalf2: 0xE0D2, hSlashedWhole1: 0xE0D3,
  hDiaWhole: 0xE0D8, hDiaHalf: 0xE0D9, hDia: 0xE0DB,
  hSlashQ: 0xE101, hSlashHalf: 0xE103, hSlashWhole: 0xE102,
  '#': 0xE262, b: 0xE260, n: 0xE261, x: 0xE263, bb: 0xE264,
  // quarter-tone and triple accidentals (SMuFL: accidentalTripleSharp E265, accidentalTripleFlat E266, Stein-Zimmermann E280-E283)
  accTS: 0xE265, accTF: 0xE266, accQF: 0xE280, accTQF: 0xE281, accQS: 0xE282, accTQS: 0xE283,
  accParenL: 0xE26A, accParenR: 0xE26B,
  r0: 0xE4E2, r1: 0xE4E3, r2: 0xE4E4, r4: 0xE4E5, r8: 0xE4E6, r16: 0xE4E7, r32: 0xE4E8, r64: 0xE4E9, r128: 0xE4EA, r256: 0xE4EB, r512: 0xE4EC, r1024: 0xE4ED, rMaxima: 0xE9F0,   // rMaxima = SMuFL mensuralRestMaxima (a tall bar); no SMuFL rest exists for 2048th/4096th (the engraver stacks r1024 glyphs)
  dot: 0xE1E7, noteQ: 0xE1D5, noteH: 0xE1D3, noteW: 0xE1D2, note8: 0xE1D7, note16: 0xE1D9,
  fermataA: 0xE4C0, fermataB: 0xE4C1, fermataShortA: 0xE4C4, fermataShortB: 0xE4C5, fermataLongA: 0xE4C6, fermataLongB: 0xE4C7,
  breathComma: 0xE4CE, breathTick: 0xE4CF, breathSalzedo: 0xE4D5, caesura: 0xE4D1,
  trill: 0xE566, turn: 0xE567, turnInv: 0xE568, turnSlash: 0xE569, mordent: 0xE56D, mordentInv: 0xE56C,
  pedPed: 0xE650, pedUp: 0xE655, pedToe: 0xE665, pedHeel: 0xE661,
  upbow: 0xE612, downbow: 0xE610, harm: 0xE614, snap: 0xE631, open: 0xE5E7, stopped: 0xE5E5, thumb: 0xE624,
};
// Flags: [up, down] per duration (8 = eighth ... 256)
export const FLAG = { 8: [0xE240, 0xE241], 16: [0xE242, 0xE243], 32: [0xE244, 0xE245], 64: [0xE246, 0xE247], 128: [0xE248, 0xE249], 256: [0xE24A, 0xE24B], 512: [0xE24C, 0xE24D], 1024: [0xE24E, 0xE24F] };   // 2048th / 4096th: the engraver stacks extra 1024th flags (each flag level is 0.75 staff spaces)
export const DYNG = { p: 0xE520, m: 0xE521, f: 0xE522, r: 0xE523, s: 0xE524, z: 0xE525, n: 0xE526 };
// Articulation glyph pairs [above, below]
export const ARTG = {
  stac: [0xE4A2, 0xE4A3], acc: [0xE4A0, 0xE4A1], ten: [0xE4A4, 0xE4A5], marc: [0xE4AC, 0xE4AD],
  stacc: [0xE4A6, 0xE4A7], portato: [0xE4B2, 0xE4B3], stress: [0xE4B6, 0xE4B7], unstress: [0xE4B8, 0xE4B9],
};

// Vertical extent [bottom, top] (staff spaces above the glyph's baseline) of the glyphs of ARTIC_SPEC, from the Bravura outlines: marks are stacked by their real height, so nothing lands on the next one
export const GLY = { 0xE4A0: [0, 0.98], 0xE4A1: [-0.98, 0], 0xE4A2: [0, 0.34], 0xE4A3: [-0.34, 0], 0xE4A4: [0, 0.19], 0xE4A5: [-0.19, 0], 0xE4A6: [-0.01, 1.17], 0xE4A7: [-1.18, 0], 0xE4AC: [0, 1.01], 0xE4AD: [-1.02, 0], 0xE4B2: [0, 0.96], 0xE4B3: [-0.97, 0], 0xE4B6: [0.02, 0.95], 0xE4B7: [-0.94, 0], 0xE4B8: [0, 0.83], 0xE4B9: [-0.83, 0], 0xE4C0: [-0.01, 1.32], 0xE4C1: [-1.33, 0], 0xE4C4: [0, 1.36], 0xE4C5: [-1.36, 0], 0xE4C6: [0, 1.33], 0xE4C7: [-1.33, 0], 0xE4D1: [0, 2.13], 0xE566: [-0.04, 1.56], 0xE567: [0, 0.87], 0xE568: [0, 0.87], 0xE569: [-0.36, 1.22], 0xE56C: [0, 0.98], 0xE56D: [-0.29, 1.28], 0xE5E5: [0, 1.09], 0xE5E7: [0, 1.22], 0xE610: [0, 1.27], 0xE612: [0, 1.98], 0xE614: [0, 0.8], 0xE624: [0, 1.18], 0xE631: [0, 1.2], 0xE661: [0, 2.12], 0xE665: [0, 2.13] };
// Specification of every id in ARTICS. kind: 'g' glyph pair (pos 'stem' = on the side away from the stem, 'above' = always above),
// 't' text, 'draw' drawn by code (see marks mixin). A missing id is not drawn (forward compatible).
export const ARTIC_SPEC = {
  stac: { g: ARTG.stac, pos: 'stem' }, acc: { g: ARTG.acc, pos: 'stem' }, ten: { g: ARTG.ten, pos: 'stem' }, marc: { g: ARTG.marc, pos: 'stem' },
  stacc: { g: ARTG.stacc, pos: 'stem' }, portato: { g: ARTG.portato, pos: 'stem' }, stress: { g: ARTG.stress, pos: 'stem' }, unstress: { g: ARTG.unstress, pos: 'stem' },
  fer: { g: [GL.fermataA, GL.fermataB], pos: 'above' }, 'fer-short': { g: [GL.fermataShortA, GL.fermataShortB], pos: 'above' }, 'fer-long': { g: [GL.fermataLongA, GL.fermataLongB], pos: 'above' },
  'fer-below': { g: [GL.fermataB, GL.fermataB], pos: 'below' },
  breath: { draw: 'breath' }, caesura: { g: [GL.caesura, GL.caesura], pos: 'right' }, 'sfz-mark': { t: 'sfz', pos: 'below', style: 'bold italic' },
  trill: { g: [GL.trill, GL.trill], pos: 'above' }, 'trill-flat': { g: [GL.trill, GL.trill], pos: 'above', acc: 'b' }, 'trill-sharp': { g: [GL.trill, GL.trill], pos: 'above', acc: '#' }, 'trill-nat': { g: [GL.trill, GL.trill], pos: 'above', acc: 'n' },
  mord: { g: [GL.mordent, GL.mordent], pos: 'above' }, 'mord-inv': { g: [GL.mordentInv, GL.mordentInv], pos: 'above' }, prall: { g: [GL.mordentInv, GL.mordentInv], pos: 'above' },
  turn: { g: [GL.turn, GL.turn], pos: 'above' }, 'turn-inv': { g: [GL.turnInv, GL.turnInv], pos: 'above' }, 'turn-slash': { g: [GL.turnSlash, GL.turnSlash], pos: 'above' },
  trem1: { draw: 'trem', n: 1 }, trem2: { draw: 'trem', n: 2 }, trem3: { draw: 'trem', n: 3 }, trem4: { draw: 'trem', n: 4 }, trem5: { draw: 'trem', n: 5 }, 'trem-z': { draw: 'trem', n: 3, z: 1 },
  arp: { draw: 'arp' }, 'arp-up': { draw: 'arp', dir: 1 }, 'arp-down': { draw: 'arp', dir: -1 }, nonarp: { draw: 'nonarp' },
  gliss: { draw: 'slide', wavy: 1, dir: 1 }, 'slide-up': { draw: 'slide', dir: 1 }, 'slide-down': { draw: 'slide', dir: -1 },
  fall: { draw: 'fall' }, doit: { draw: 'doit' }, scoop: { draw: 'scoop' }, plop: { draw: 'plop' }, bend: { draw: 'bend' }, release: { draw: 'bend', rel: 1 }, 'dbl-bend': { draw: 'bend', dbl: 1 },
  upbow: { g: [GL.upbow, GL.upbow], pos: 'above' }, downbow: { g: [GL.downbow, GL.downbow], pos: 'above' },
  open: { g: [GL.open, GL.open], pos: 'above' }, stopped: { g: [GL.stopped, GL.stopped], pos: 'above' }, snap: { g: [GL.snap, GL.snap], pos: 'above' },
  harm: { g: [GL.harm, GL.harm], pos: 'above' }, 'harm-art': { g: [GL.harm, GL.harm], pos: 'above', t2: 'A.H.' }, 'harm-pinch': { g: [GL.harm, GL.harm], pos: 'above', t2: 'P.H.' }, 'harm-tap': { g: [GL.harm, GL.harm], pos: 'above', t2: 'T.H.' },
  tap: { t: 'T', pos: 'above', style: 'bold', box: 1 }, 'tap-hand': { t: 'T', pos: 'above', style: 'bold', box: 1 }, slap: { t: 'S', pos: 'above', style: 'bold', box: 1 }, pop: { t: 'P', pos: 'above', style: 'bold', box: 1 },
  pm: { t: 'P.M.', pos: 'above', style: 'italic' }, 'let-ring': { t: 'let ring', pos: 'above', style: 'italic' }, dead: { draw: 'dead' }, ghost: { draw: 'ghost' },
  vib: { draw: 'vib' }, 'vib-wide': { draw: 'vib', wide: 1 }, sawtooth: { draw: 'vib', saw: 1 },
  dive: { t: 'dive', pos: 'above', style: 'italic' }, whammy: { t: 'w/bar', pos: 'above', style: 'italic' },
  'tongue-double': { draw: 'tongue', n: 2 }, 'tongue-triple': { draw: 'tongue', n: 3 },
  'sul-pont': { t: 'sul pont.', pos: 'above', style: 'italic' }, 'sul-tasto': { t: 'sul tasto', pos: 'above', style: 'italic' },
  toe: { g: [GL.pedToe, GL.pedToe], pos: 'below' }, heel: { g: [GL.pedHeel, GL.pedHeel], pos: 'below' }, thumb: { g: [GL.thumb, GL.thumb], pos: 'above' },
};

// Notehead glyph for a head id and duration (d: 0.125 maxima (drawn by the engraver as a wide box, see drawVoice), 0.25 longa, 0.5 breve, 1 whole, 2 half, 4+ filled).
export function headCode(hd, d) {
  const w = d <= 0.5 ? 0 : d === 1 ? 1 : d === 2 ? 2 : 4;
  const pick = (a, b, c, e) => w === 4 ? e : w === 2 ? c : w === 1 ? b : (a ?? b);
  switch (hd) {
    case 'x': return pick(GL.hxWhole, GL.hxWhole, GL.hxHalf, GL.hx);
    case 'diamond': case 'harmonic': return pick(GL.hDiaWhole, GL.hDiaWhole, GL.hDiaHalf, GL.hDia);
    case 'diamond-open': return pick(GL.hDiaWhole, GL.hDiaWhole, GL.hDiaHalf, GL.hDiaHalf);
    case 'tri-up': return pick(GL.hTriUpWhole, GL.hTriUpWhole, GL.hTriUpHalf, GL.hTriUp);
    case 'tri-down': return pick(GL.hTriDownWhole, GL.hTriDownWhole, GL.hTriDownHalf, GL.hTriDown);
    case 'square': return pick(GL.hSqWhite, GL.hSqWhite, GL.hSqWhite, GL.hSqBlack);
    case 'circle-x': case 'cross-circle': return pick(GL.hCircleXWhole, GL.hCircleXWhole, GL.hCircleXHalf, GL.hCircleX);
    case 'plus': return pick(GL.hPlusWhole, GL.hPlusWhole, GL.hPlusHalf, GL.hPlus);
    case 'slashed': return pick(GL.hSlashedWhole1, GL.hSlashedWhole1, GL.hSlashedHalf1, GL.hSlashed1);
    case 'back-slash': return pick(GL.hSlashedWhole1, GL.hSlashedWhole1, GL.hSlashedHalf2, GL.hSlashed2);
    case 'slash': return pick(GL.hSlashWhole, GL.hSlashWhole, GL.hSlashHalf, GL.hSlashQ);
    default: return pick(GL.hBreve, GL.h1, GL.h2, GL.h4);
  }
}
export const KNOWN_HEADS = new Set(HEADS);

// Font roles stored in hdr.fonts: {face,size,b,i,color}. Returns {css style prefix, px, family, color} for the engraver.
export function fontOf(fonts, role, defSize, defFamily, defStyle, sp) {
  const f = (fonts && fonts[role]) || {};
  const px = f.size ? f.size * sp * 0.155 : defSize;
  const bold = f.b !== undefined ? f.b : /bold/.test(defStyle || ''), ital = f.i !== undefined ? f.i : /italic/.test(defStyle || '');
  return { px, family: f.face ? `${/\s/.test(f.face) ? '"' + f.face + '"' : f.face}, ${defFamily}` : defFamily, style: (ital ? 'italic ' : '') + (bold ? 'bold' : '').trim(), color: f.color || null };
}

// Page sizes in millimetres (portrait).
export const PAPER = { a4: [210, 297], a3: [297, 420], a5: [148, 210], letter: [215.9, 279.4], legal: [215.9, 355.6], tabloid: [279.4, 431.8] };
export function pageSizeMm(pg) {
  let [w, h] = pg.size === 'custom' && pg.w && pg.h ? [pg.w, pg.h] : (PAPER[pg.size] || PAPER.a4);
  if (pg.orient === 'l' && w < h) [w, h] = [h, w];
  return [w, h];
}
