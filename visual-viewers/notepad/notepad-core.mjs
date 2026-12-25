// Notepad-style text logic with no DOM: find / replace / go to / status-bar position / line endings / zoom / time-date.
// ONE search engine for the whole app: doc-find.mjs makeMatcher (the same one Ctrl+F in documents uses) builds the pattern; this file only walks it.
// Sections: a big file is edited 400 lines at a time (doc-edit.mjs), so find / replace walk "sections" through read(k) / write(k, text)
// callbacks and never hold more than one section. A match that crosses a section border (regular expressions with \\n or \\s) is found and replaced too, up to BORDER characters into the next section.
import { makeMatcher } from '../doc-find.mjs?v=34b30e57';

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
// A section's text has no closing line break, so a match (regular expressions only: `\n`, `\s`...) can start at the end of one section
// and finish in the next. To find it, the end of a section is searched together with the first BORDER chars of the next one
// (a "cross" match, never more than BORDER chars into the next section). Returns {k,start,end,wrapped,cross?} | null | {error:'pattern'}.
// For a cross match, end - text(k).length - 1 is how many characters of section k + 1 belong to it (see crossLength).
export const BORDER = 65536;
// Only a regular expression can match a line break (a plain query is typed in a one-line box): everything else skips the border work, so ordinary searches cost nothing extra.
export const canCrossBorder = (query, o = {}) => !!o.regex && /\\[nrsSWDvhRHV0]|\\x0|\\u000|\\u2028|\\p\{|\[\^|\(\?[a-z]*s|[\r\n]/.test(String(query));
export const crossLength = (secLen, end, sep = '\n') => (end > secLen ? end - secLen - sep.length : 0);
// A section whose closing line break was consumed by an earlier cross-border Replace is GLUED to the next one: there is no line break at that
// border any more, so the border text is joined with '' instead of '\n' (joined(k) -> true tells which). Otherwise a second search at the
// same spot would still see a line break there.
const sepOf = async (joined, k) => (joined && (await joined(k)) ? '' : '\n');
// Matches of `re` that START inside t (index <= t.length) in the text t + '\n' + head. Returns [{start,end}] (empty matches skipped).
function* sectionMatches(re, t, head, from = 0, sep = '\n') {
  const all = head == null ? t : t + sep + head, last = sep ? t.length : t.length - 1; re.lastIndex = from; let m; // glued: a match starting at t.length starts in the next section
  while ((m = re.exec(all))) {
    if (m.index > last) return;
    if (!m[0].length) { re.lastIndex = m.index + 1; if (re.lastIndex > all.length) return; continue; }
    yield { start: m.index, end: m.index + m[0].length };
    re.lastIndex = m.index + 1; // overlapping candidates: the caller takes the first or the last one
  }
}
export async function findAcross({ count, read: read0, joined, from, query, ...o }) {
  const keep = new Map(), read = async k => { if (keep.has(k)) return keep.get(k); const t = await read0(k); keep.set(k, t); if (keep.size > 3) keep.delete(keep.keys().next().value); return t; }; // a section is read once, not once as itself and once as its neighbour's border
  const fwd = o.dir !== 'up', k0 = Math.min(count - 1, Math.max(0, from?.k ?? 0)), off = from?.off ?? 0;
  const re = matcherFor(query, o); if (!re) return { error: 'pattern' };
  const cross = canCrossBorder(query, o);
  const look = async (k, f) => {
    const t = await read(k), at = f(t);
    if (!cross) { const r = findInText(t, query, { ...o, dir: fwd ? 'down' : 'up', from: at, wrap: false }); return r && !r.error ? { start: r.start, end: r.end, cross: false } : null; } // the usual search, one section at a time
    const head = k + 1 < count ? (await read(k + 1)).slice(0, BORDER) : null, sep = head == null ? '\n' : await sepOf(joined, k); let best = null;
    for (const r of sectionMatches(re, t, head, fwd ? Math.min(at, t.length) : 0, sep)) {
      if (fwd) { if (r.start >= at) return { ...r, cross: r.end > t.length }; continue; }
      if (r.end <= at) best = { ...r, cross: r.end > t.length }; else if (r.start >= at) break;
    }
    return best;
  };
  const done = (k, r, wrapped) => ({ k, start: r.start, end: r.end, wrapped, ...(r.cross ? { cross: true } : {}) });
  const END = t => t.length + 1 + BORDER; // "from the very end" for a backwards search
  let r = await look(k0, () => off); if (r) return done(k0, r, false);
  for (let k = fwd ? k0 + 1 : k0 - 1; fwd ? k < count : k >= 0; k += fwd ? 1 : -1) { r = await look(k, t => (fwd ? 0 : END(t))); if (r) return done(k, r, false); }
  if (!o.wrap) return null;
  for (let k = fwd ? 0 : count - 1; fwd ? k <= k0 : k >= k0; k += fwd ? 1 : -1) { r = await look(k, t => (fwd ? 0 : END(t))); if (r) return done(k, r, true); }
  return null;
}
// The text that replaces a cross match [start, end) found by findAcross. secText = section k, nextText = section k + 1.
// Returns {a, b, c}: new section k = secText.slice(0, start) + a, new section k + 1 = nextText.slice(b) (so section k loses its closing line break), or null.
export function crossReplacement(secText, nextText, start, end, query, repl, o = {}, sep = '\n') {
  const re = matcherFor(query, o); if (!re || end <= secText.length) return null;
  const all = secText + sep + nextText.slice(0, BORDER); re.lastIndex = start; const m = re.exec(all);
  if (!m || m.index !== start || m[0].length !== end - start) return null;
  return { text: piece(String(repl ?? ''), o)(m), nextFrom: crossLength(secText.length, end, sep) };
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
// One section for Replace All. skip: characters at its start already used by a match that began in the previous section.
// Returns {text, count, cross} (cross: null, or how many characters of the NEXT section the last match used; then text has no closing line break).
export function replaceInSection(t, head, skip, query, repl, o = {}, sep = '\n') {
  const re = matcherFor(query, o); if (!re) return { error: 'pattern' };
  const make = piece(String(repl ?? ''), o), all = head == null ? t : t + sep + head, limit = sep ? t.length : t.length - 1;
  let out = '', last = skip, count = 0, cross = null, m; re.lastIndex = skip;
  while ((m = re.exec(all))) {
    if (m.index > limit) break;
    if (!m[0].length) { re.lastIndex++; continue; }
    out += all.slice(last, m.index) + make(m); count++;
    if (m.index + m[0].length > t.length) { cross = crossLength(t.length, m.index + m[0].length, sep); last = t.length; break; }
    last = m.index + m[0].length;
  }
  return { text: out + t.slice(Math.min(last, t.length)), count, cross };
}
// Replace All over a sectioned document: first count (reads only), then change. maxSections bounds the work kept in memory by the editor.
// write(k, text, keepBreak): keepBreak false means the section's closing line break was consumed by a match that continues in the next section.
// Returns {count, sections} (count 0: nothing written) or {tooMany:true, sections}.
export async function replaceAllAcross({ count, read, write, joined, query, repl, maxSections = Infinity, maxChars = Infinity, ...o }) {
  const cross = canCrossBorder(query, o), hits = []; let skip = 0, total = 0, chars = 0, cur = null;
  const border = async k => (cross && k + 1 < count ? (await read(k + 1)).slice(0, BORDER) : null);
  for (let k = 0; k < count; k++) { // pass 1: count and remember which sections change (only a match that can cross a border needs the next section too)
    const t = cur ?? await read(k), head = cross && k + 1 < count ? await read(k + 1) : null;
    const r = replaceInSection(t, head == null ? null : head.slice(0, BORDER), skip, query, repl, o, head == null ? '\n' : await sepOf(joined, k)); if (r.error) return { count: 0, sections: 0, error: 'pattern' };
    if (r.count || skip) { hits.push([k, skip]); total += r.count; chars += r.text.length; if (hits.length > maxSections || chars > maxChars) return { tooMany: true, sections: hits.length, count: total }; }
    skip = r.cross ?? 0; cur = head;
  }
  if (!total) return { count: 0, sections: 0 };
  for (const [k, sk] of hits) { // pass 2: only those sections
    const bd = await border(k), sep = bd == null ? '\n' : await sepOf(joined, k), glued = !!joined && await joined(k);
    const r = replaceInSection(await read(k), bd, sk, query, repl, o, sep);
    await write(k, r.text, r.cross == null && !glued); // a glued section stays glued
  }
  return { count: total, sections: hits.length };
}
export const replacedMessage = n => n ? 'Replaced ' + n.toLocaleString('en-US') + (n === 1 ? ' occurrence' : ' occurrences') : '';
export const notFoundMessage = q => 'Cannot find "' + (q.length > 40 ? q.slice(0, 40) + '…' : q) + '"';

// ---- Tab / Shift+Tab ------------------------------------------------------------------------------------------------------------
// Notepad: Tab inserts a tab character; with several lines selected it indents each of them. Shift+Tab takes one indent unit (a tab, or
// up to INDENT_SPACES spaces) off the start of each selected line; with just a caret it first removes one tab / indent unit right before
// the caret, and if there is none there it outdents the caret's line. text uses \n line breaks.
export const INDENT_SPACES = 4;
// Returns {from, to, insert, start, end}: replace text[from, to) by insert, then select [start, end).
export function tabEdit(text, a, b, shift) {
  a = Math.max(0, Math.min(text.length, a)); b = Math.max(a, Math.min(text.length, b));
  const lineStart = i => text.lastIndexOf('\n', i - 1) + 1;
  const multi = text.slice(a, b).includes('\n');
  const stripOf = ls => { // how many characters of indentation line ls gives up
    if (text[ls] === '\t') return 1;
    let n = 0; while (n < INDENT_SPACES && text[ls + n] === ' ') n++; return n;
  };
  if (!shift) {
    if (!multi) return { from: a, to: b, insert: '\t', start: a + 1, end: a + 1 };
    const from = lineStart(a), lastEnd = text[b - 1] === '\n' && b > a ? b - 1 : b; // a selection that ends at the start of a line does not indent that line
    const body = text.slice(from, lastEnd), lines = body.split('\n'), insert = lines.map(l => '\t' + l).join('\n');
    return { from, to: lastEnd, insert, start: a === from ? a : a + 1, end: b + lines.length };
  }
  if (a === b) {
    if (text[a - 1] === '\t') return { from: a - 1, to: a, insert: '', start: a - 1, end: a - 1 };
    let n = 0; while (n < INDENT_SPACES && text[a - 1 - n] === ' ') n++;
    if (n) return { from: a - n, to: a, insert: '', start: a - n, end: a - n };
  }
  const from = lineStart(a), lastEnd = multi && text[b - 1] === '\n' ? b - 1 : b, body = text.slice(from, lastEnd), lines = body.split('\n');
  let off = from, firstCut = 0, total = 0; const out = [];
  lines.forEach((l, i) => { const n = stripOf(off); if (i === 0) firstCut = n; total += n; out.push(l.slice(n)); off += l.length + 1; });
  if (!total) return { from: a, to: a, insert: '', start: a, end: b }; // nothing to take off: change nothing
  return { from, to: lastEnd, insert: out.join('\n'), start: Math.max(from, a - firstCut), end: Math.max(from, b - total) };
}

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
