// HMP PDF character formatting helpers (MIT): turns the shared charfmt SPANS of an edited run into drawable pieces, reads the formatting a run
// already has (baseSpans), lists the fonts of the PDF (fonts) and tells the toolbar which properties fall back to a built-in font (fmtCaps).
// The drawing itself lives in pdf-hybrid.mjs (original content kept) and pdf-rebuild.mjs (re-typeset pages).
import { segments, cleanSpans, cleanDelta } from '../common/charfmt.mjs?v=a7f94eec';

export const FMT_NOTES = Object.freeze({
  bold: 'Uses the built-in bold font because this PDF does not include one.',
  italic: 'Uses the built-in italic font because this PDF does not include one.',
  font: 'Only fonts that are already in this PDF, or the built-in fonts, can be used here.',
});
const SUBSET = /^[A-Z]{6}\+/;
export const cleanName = (n) => String(n || '').replace(SUBSET, '');
// font name without subset prefix, style words and vendor suffixes: "ABCDEF+Arial-BoldMT" -> "arial"
export const coreName = (n) => cleanName(n).toLowerCase().replace(/bold|italic|oblique|regular|roman|medium|black|heavy|semibold|demi|ital|[^a-z0-9]/g, '').replace(/(mt|ps)+$/, '');
const CJK = /nanum|malgun|gothic|gulim|dotum|batang|gungsuh|myungjo|myeongjo|noto\s*(sans|serif)\s*(cjk|kr|jp|sc|tc)|apple\s*sd|ming|simsun|simhei|mincho|meiryo|hangul|han\s*sans|ko?pub/i;
export const isCjkName = (n) => CJK.test(String(n || ''));
export const familyOfName = (n) => /courier|mono|consol|typewriter|lucida\s*console/i.test(n) ? 'mono' : /times|serif|roman|georgia|minion|garamond|palatino|cambria|book|batang|myungjo/i.test(n) && !/sans/i.test(n) ? 'serif' : 'sans';

/** Pieces of an edited run: [{text, bold, italic, size, color, underline, strike, font, changed}] (changed = bold/italic/font differs from the run's own font). */
export function runPieces(r) {
  const str = r.str || '', spans = cleanSpans(r.fmt || [], str.length), core = coreName(r.psName);
  const out = [];
  for (const sg of segments(spans, str.length)) {
    const d = sg.d || {};
    const bold = d.bold ?? !!r.bold, italic = d.italic ?? !!r.italic;
    const font = d.font && coreName(d.font) !== core ? d.font : null;
    out.push({ text: str.slice(sg.s, sg.e), bold, italic, size: d.size || r.size || 12, color: d.color && d.color !== 'auto' ? d.color : (r.color || '#000000'),
      underline: !!d.underline, strike: !!d.strike, font, changed: bold !== !!r.bold || italic !== !!r.italic || !!font });
  }
  if (!out.length) out.push({ text: '', bold: !!r.bold, italic: !!r.italic, size: r.size || 12, color: r.color || '#000000', underline: false, strike: false, font: null, changed: false });
  return out;
}
export const hasFmt = (r) => !!(r.fmt && r.fmt.length);
/** Underline / strike-through rectangles for a piece of width `w` pt, in the pieces's own text space (1 unit = 1 pt along the baseline), as PDF `re f` operators. */
export function lineRects(p, w) {
  if (!(w > 0) || !(p.underline || p.strike)) return '';
  const h = Math.max(0.4, p.size * 0.06), f = (v) => +v.toFixed(3);
  let s = '';
  if (p.underline) s += `0 ${f(-p.size * 0.14)} ${f(w)} ${f(h)} re `;
  if (p.strike) s += `0 ${f(p.size * 0.3 - h / 2)} ${f(w)} ${f(h)} re `;
  return s + 'f ';
}

/** Existing formatting of run `id` as SPANS over the ORIGINAL run text (underline / strike are not known and stay absent). */
export function baseSpans(model, id) {
  for (const p of model.pages || []) for (const r of p.runs) if (r.id === id) {
    const len = (r.orig !== undefined && !r.added ? r.orig : r.str || '').length; if (!len) return [];
    const d = cleanDelta({ bold: !!r.bold, italic: !!r.italic, size: r.size, color: r.color, font: cleanName(r.psName) || undefined });
    return d ? [{ s: 0, e: len, d }] : [];
  }
  return [];
}
/** Fonts found in the PDF: [{name, family, bold, italic, embedded, runs}] (embedded: true | false | null when unknown). */
export function fonts(model) {
  const m = new Map();
  for (const p of model.pages || []) for (const r of p.runs) {
    const name = cleanName(r.psName); if (!name) continue;
    const e = m.get(name) || { name, family: r.family || 'sans', bold: !!r.bold, italic: !!r.italic, embedded: r.embedded ?? null, runs: 0 };
    e.runs++; m.set(name, e);
  }
  return [...m.values()].sort((a, b) => b.runs - a.runs);
}
/** Which properties of run `id` (or of the document when no id) fall back to a built-in font: {bold?, italic?, font?} -> friendly sentences. */
export function fmtCaps(model, id) {
  const fl = fonts(model); let r = null;
  if (id) for (const p of model.pages || []) for (const x of p.runs) if (x.id === id) r = x;
  const out = { font: FMT_NOTES.font };
  const core = r ? coreName(r.psName) : null;
  const has = (bold, italic) => fl.some(f => f.embedded && (core === null || coreName(f.name) === core) && f.bold === bold && f.italic === italic);
  const wantBold = r ? !r.bold : true, wantItalic = r ? !r.italic : true;
  if (!has(wantBold, r ? !!r.italic : false)) out.bold = FMT_NOTES.bold;
  if (!has(r ? !!r.bold : false, wantItalic)) out.italic = FMT_NOTES.italic;
  return out;
}
