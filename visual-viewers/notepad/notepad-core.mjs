// Notepad-style text logic with no DOM: find / replace / go to / status-bar position / line endings / zoom / time-date.
// ONE search engine for the whole app: doc-find.mjs makeMatcher (the same one Ctrl+F in documents uses) builds the pattern; this file only walks it.
// Sections: a big file is edited 400 lines at a time (doc-edit.mjs), so find / replace walk "sections" through read(k) / write(k, text)
// callbacks and never hold more than one section. A match never crosses a section border (borders are line breaks).
import { makeMatcher } from '../doc-find.mjs?v=223';

export const ZOOM_MIN = 10, ZOOM_MAX = 500, ZOOM_STEP = 10;
export const EOLS = { crlf: '\r\n', lf: '\n', cr: '\r' };
export const EOL_NAMES = { crlf: 'Windows (CRLF)', lf: 'Unix (LF)', cr: 'Macintosh (CR)' };

const opts = o => ({ exact: true, wholeWord: !!o.wholeWord, regex: !!o.regex });
export function matcherFor(query, o = {}) { return makeMatcher(query, !!o.matchCase, opts(o)); }

// ---- find -------------------------------------------------------------------------------------------------------------
// o: { from, dir: 'down' | 'up', matchCase, wholeWord, regex, wrap }.  'down' looks from `from` (the end of the current selection),
// 'up' looks for the last match that ends at or before `from` (the start of the current selection). Returns {start,end,wrapped},
// null (nothing found) or {error:'pattern'} (a regular expression that is not valid).
export function findInText(text, query, o = {}) {
  if (!query) return null;
  const re = matcherFor(query, o); if (!re) return { error: 'pattern' };
  const n = text.length, from = Math.min(n, Math.max(0, o.from ?? 0));
  if (o.dir === 'up') {
    let best = null, pos = 0;
    for (;;) {
      re.lastIndex = pos; const m = re.exec(text); if (!m) break;
      pos = m.index + 1;
      if (!m[0].length) continue;
      if (m.index + m[0].length <= from) best = { start: m.index, end: m.index + m[0].length, wrapped: false }; else if (m.index >= from) break;
    }
    if (best) return best;
    if (!o.wrap) return null;
    let last = null; pos = 0;
    for (;;) { re.lastIndex = pos; const m = re.exec(text); if (!m) break; pos = m.index + 1; if (m[0].length) last = { start: m.index, end: m.index + m[0].length, wrapped: true }; }
    return last;
  }
  let m, pos = from;
  for (;;) { re.lastIndex = pos; m = re.exec(text); if (!m) break; if (m[0].length) return { start: m.index, end: m.index + m[0].length, wrapped: false }; pos = m.index + 1; if (pos > n) break; }
  if (!o.wrap) return null;
  pos = 0;
  for (;;) { re.lastIndex = pos; m = re.exec(text); if (!m) return null; if (m[0].length) return { start: m.index, end: m.index + m[0].length, wrapped: true }; pos = m.index + 1; }
}

// Search the document section by section. count sections, read(k) -> text of section k. from: {k, off}.
// Returns {k,start,end,wrapped} | null | {error:'pattern'}.
export async function findAcross({ count, read, from, query, ...o }) {
  const fwd = o.dir !== 'up', k0 = Math.min(count - 1, Math.max(0, from?.k ?? 0)), off = from?.off ?? 0;
  const look = async (k, f) => { const t = await read(k); return findInText(t, query, { ...o, dir: fwd ? 'down' : 'up', from: f(t), wrap: false }); };
  const done = (k, r, wrapped) => r.error ? r : { k, start: r.start, end: r.end, wrapped };
  let r = await look(k0, () => off); if (r) return done(k0, r, false);
  for (let k = fwd ? k0 + 1 : k0 - 1; fwd ? k < count : k >= 0; k += fwd ? 1 : -1) { r = await look(k, t => (fwd ? 0 : t.length)); if (r) return done(k, r, false); }
  if (!o.wrap) return null;
  for (let k = fwd ? 0 : count - 1; fwd ? k <= k0 : k >= k0; k += fwd ? 1 : -1) { r = await look(k, t => (fwd ? 0 : t.length)); if (r) return done(k, r, true); }
  return null;
}

// ---- replace ----------------------------------------------------------------------------------------------------------
// $$ $& $1..$99 (regular-expression mode only; in plain mode the replacement is used exactly as typed).
function expand(repl, m) {
  return repl.replace(/\$(\$|&|\d{1,2})/g, (x, c) => c === '$' ? '$' : c === '&' ? m[0] : (+c < m.length && m[+c] != null ? m[+c] : x));
}
const piece = (repl, o) => m => (o.regex ? expand(repl, m) : repl);
// Replace every match in one text. Returns {text, count}.
export function replaceAllInText(text, query, repl, o = {}) {
  const re = matcherFor(query, o); if (!re) return { text, count: 0, error: 'pattern' };
  const make = piece(String(repl ?? ''), o); let out = '', last = 0, count = 0, m;
  re.lastIndex = 0;
  while ((m = re.exec(text))) {
    if (!m[0].length) { re.lastIndex++; continue; }
    out += text.slice(last, m.index) + make(m); last = m.index + m[0].length; count++;
  }
  return count ? { text: out + text.slice(last), count } : { text, count: 0 };
}
// If [a, b) is exactly one match, the text that would replace it, else null (Notepad: Replace on a non-match only moves to the next match).
export function replacementFor(text, a, b, query, repl, o = {}) {
  if (a === b) return null;
  const re = matcherFor(query, o); if (!re) return null;
  re.lastIndex = a; const m = re.exec(text);
  return m && m.index === a && m[0].length === b - a ? piece(String(repl ?? ''), o)(m) : null;
}
export function countInText(text, query, o = {}) { const re = matcherFor(query, o); if (!re) return 0; let n = 0, m; re.lastIndex = 0; while ((m = re.exec(text))) { if (!m[0].length) { re.lastIndex++; continue; } n++; } return n; }
// Replace All over a sectioned document: first count (reads only), then change. maxSections bounds the work kept in memory by the editor.
// Returns {count, sections} (count 0: nothing written) or {tooMany:true, sections}.
export async function replaceAllAcross({ count, read, write, query, repl, maxSections = Infinity, maxChars = Infinity, ...o }) {
  const hit = []; let total = 0, chars = 0;
  for (let k = 0; k < count; k++) {
    const r = replaceAllInText(await read(k), query, repl, o); if (r.error) return { count: 0, sections: 0, error: 'pattern' };
    if (r.count) { hit.push(k); total += r.count; chars += r.text.length; if (hit.length > maxSections || chars > maxChars) return { tooMany: true, sections: hit.length, count: total }; }
  }
  for (const k of hit) { const r = replaceAllInText(await read(k), query, repl, o); await write(k, r.text); }
  return { count: total, sections: hit.length };
}
export const replacedMessage = n => n ? 'Replaced ' + n.toLocaleString('en-US') + (n === 1 ? ' occurrence' : ' occurrences') : '';
export const notFoundMessage = q => 'Cannot find "' + (q.length > 40 ? q.slice(0, 40) + '…' : q) + '"';

// ---- go to line / position ---------------------------------------------------------------------------------------------------
// A document of n line breaks has n + 1 lines (the empty last line counts, as in Notepad).
export const totalLines = breaks => breaks + 1;
export const clampLine = (n, total) => { n = Math.floor(Number(n)); return !Number.isFinite(n) || n < 1 ? 1 : Math.min(n, Math.max(1, total)); };
// Offset of the first character of line n (1-based) in text, line clamped to the text. {line, offset}
export function lineOffset(text, n) {
  const want = clampLine(n, Infinity); let line = 1, pos = 0;
  while (line < want) { const j = text.indexOf('\n', pos); if (j < 0) break; pos = j + 1; line++; }
  return { line, offset: pos };
}
export const codePoints = s => { let n = 0; for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); if (c >= 0xd800 && c <= 0xdbff && (s.charCodeAt(i + 1) & 0xfc00) === 0xdc00) i++; n++; } return n; };
// Status bar: Ln / Col (1-based; one Col per character: a tab, a CJK letter or an emoji each count 1) and the selection length in characters.
// text uses \n line breaks. baseLine is the line number of the first line of text (sections of a big file).
export function position(text, start, end = start, baseLine = 1) {
  start = Math.min(text.length, Math.max(0, start)); end = Math.min(text.length, Math.max(start, end));
  const nl = text.lastIndexOf('\n', start - 1);
  let line = baseLine; for (let i = text.indexOf('\n'); i >= 0 && i < start; i = text.indexOf('\n', i + 1)) line++;
  return { line, col: codePoints(text.slice(nl + 1, start)) + 1, sel: codePoints(text.slice(start, end)) };
}

// ---- line endings ------------------------------------------------------------------------------------------------------------
// The first line break decides (as in Notepad). null when the text has none.
export function detectEol(text) {
  const m = /\r\n|\n|\r/.exec(text); return m ? (m[0] === '\r\n' ? 'crlf' : m[0] === '\n' ? 'lf' : 'cr') : null;
}
export function hasMixedEol(text) { const k = new Set(text.match(/\r\n|\n|\r/g) || []); return k.size > 1; }
export const convertEol = (text, to) => text.replace(/\r\n|\r|\n/g, EOLS[to] ?? to);
// Streaming version: feed chunks in order (a CR at the end of a chunk waits for the next one); call with last = true at the end.
export function eolConverter(to) {
  const eol = EOLS[to] ?? to; let held = '';
  return (chunk, last = false) => {
    let s = held + chunk; held = '';
    if (!last && s.endsWith('\r')) { held = '\r'; s = s.slice(0, -1); }
    return s.replace(/\r\n|\r|\n/g, eol);
  };
}

// ---- time / date (F5) ---------------------------------------------------------------------------------------------------------
// Notepad inserts the short time and the short date: "3:45 PM 12/22/2026".
export function formatTimeDate(d = new Date(), locale) {
  return d.toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' }) + ' ' + d.toLocaleDateString(locale);
}

// ---- zoom ---------------------------------------------------------------------------------------------------------------------
export const clampZoom = z => { const v = Number(z); return Number.isFinite(v) ? Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.round(v))) : 100; };
export const stepZoom = (z, dir) => clampZoom(Math.round((z + (dir > 0 ? ZOOM_STEP : -ZOOM_STEP)) / ZOOM_STEP) * ZOOM_STEP);

// ---- font ---------------------------------------------------------------------------------------------------------------------
export const FONT_STYLES = ['Regular', 'Italic', 'Bold', 'Bold Italic'];
export function fontCss({ family, style = 'Regular', size = 14 } = {}, zoom = 100) {
  const px = Math.max(1, Math.round(size * 4 / 3 * zoom) / 100); // points -> CSS pixels, then the zoom
  return { fontFamily: family || '', fontStyle: /Italic/.test(style) ? 'italic' : 'normal', fontWeight: /Bold/.test(style) ? '700' : '400', fontSize: px + 'px' };
}
