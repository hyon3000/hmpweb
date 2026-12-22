// Notepad logic tests. Run: node visual-viewers/notepad/tests/notepad-core.test.mjs
import * as C from '../notepad-core.mjs';
let fails = 0, n = 0;
const eq = (a, b, m) => { n++; if (JSON.stringify(a) !== JSON.stringify(b)) { fails++; console.error('FAIL', m, '\n  got ', JSON.stringify(a), '\n  want', JSON.stringify(b)); } };
const f = (t, q, o) => { const r = C.findInText(t, q, o); return r && !r.error ? [r.start, r.end, r.wrapped] : r; };

// ---- find: match case / whole word / wrap / direction ----
const T = 'Foo foo FOO food foo.';
eq(f(T, 'foo', { from: 0 }), [0, 3, false], 'down, ignore case, from 0');
eq(f(T, 'foo', { from: 3 }), [4, 7, false], 'down from end of the first match');
eq(f(T, 'foo', { from: 0, matchCase: true }), [4, 7, false], 'match case');
eq(f(T, 'foo', { from: 0, wholeWord: true }), [0, 3, false], 'whole word');
eq(f(T, 'foo', { from: 4, wholeWord: true, matchCase: true }), [4, 7, false], 'whole word + case');
eq(f(T, 'foo', { from: 7, wholeWord: true, matchCase: true }), [17, 20, false], 'whole word skips FOO and food (food is a longer word)');
eq(f(T, 'foo', { from: 20, wholeWord: true, matchCase: true }), null, 'no wrap: nothing after');
eq(f(T, 'foo', { from: 20, wholeWord: true, matchCase: true, wrap: true }), [4, 7, true], 'wrap around');
eq(f(T, 'foo', { from: 20, wrap: true }), [0, 3, true], 'wrap, ignore case');
eq(f(T, 'foo', { from: 7, dir: 'up' }), [4, 7, false], 'up: match ending at the caret');
eq(f(T, 'foo', { from: 4, dir: 'up' }), [0, 3, false], 'up from the start of a match');
eq(f(T, 'foo', { from: 0, dir: 'up' }), null, 'up, nothing before, no wrap');
eq(f(T, 'foo', { from: 0, dir: 'up', wrap: true }), [17, 20, true], 'up wraps to the last match');
eq(f(T, 'nothing', { from: 0, wrap: true }), null, 'not found');
eq(f(T, '', { from: 0 }), null, 'empty query');
eq(f('aaa', 'aa', { from: 3, dir: 'up' }), [1, 3, false], 'up finds overlapping match');
eq(f('a.b', '.', { from: 0 }), [1, 2, false], 'plain query: dot is literal');
eq(f('a.b axb', 'a.b', { from: 3, matchCase: true }), null, 'dot is literal (axb is no match)');
eq(f('a.b axb', 'a.b', { from: 3, regex: true }), [4, 7, false], 'regex mode: dot matches');
eq(C.findInText('x', '(', { regex: true }), { error: 'pattern' }, 'invalid regular expression is reported, not thrown');
eq(f(' x  y ', ' ', { from: 0 }), [0, 1, false], 'spaces are searched exactly (no trimming)');
eq(f('a  b', 'a b', { from: 0 }), null, 'whitespace is exact: two spaces differ from one');
eq(f('가나다 라마', '나다', { from: 0 }), [1, 3, false], 'CJK offsets');
eq(f('x😀y😀', '😀', { from: 3 }), [4, 6, false], 'surrogate pair offsets');
eq(f('x\ny', 'x\ny', { from: 0 }), [0, 3, false], 'a query with a line break');
eq(f('İ i', 'i', { from: 0, matchCase: true }), [2, 3, false], 'match case with non-ASCII');
eq(f('foo-bar foo_bar', 'foo', { from: 3, wholeWord: true }), null, 'whole word: underscore is part of a word; hyphen is not -> only first (before from)');
eq(f('foo-bar foo_bar', 'foo', { from: 0, wholeWord: true }), [0, 3, false], 'whole word: hyphen is a boundary');
eq(f('.foo.', '.foo.', { from: 0, wholeWord: true }), [0, 5, false], 'whole word with punctuation at the edges');

// ---- replace all ----
const R = (t, q, r, o) => { const x = C.replaceAllInText(t, q, r, o); return [x.text, x.count]; };
eq(R('a a a', 'a', 'b'), ['b b b', 3], 'replace all counts');
eq(R('Aa aA', 'a', 'x'), ['xx xx', 4], 'replace all ignores case by default');
eq(R('Aa aA', 'a', 'x', { matchCase: true }), ['Ax xA', 2], 'replace all, match case');
eq(R('cat concat cat', 'cat', 'dog', { wholeWord: true }), ['dog concat dog', 2], 'replace all whole word');
eq(R('a$&b', '$&', '$$'), ['a$$b', 1], 'plain mode: $ in the replacement is literal');
eq(R('ab12', '(\\d)(\\d)', '$2$1', { regex: true }), ['ab21', 1], 'regex groups');
eq(R('x', 'y', 'z'), ['x', 0], 'nothing replaced');
eq(R('aaaa', 'aa', 'b'), ['bb', 2], 'non-overlapping');
eq(R('abc', 'b', ''), ['ac', 1], 'replace with nothing');
eq(R('a\r\nb', '\r\n', '|'), ['a|b', 1], 'line break replaced');
eq(C.replacedMessage(3), 'Replaced 3 occurrences', 'message plural');
eq(C.replacedMessage(1), 'Replaced 1 occurrence', 'message singular');
eq(C.replacedMessage(1234), 'Replaced 1,234 occurrences', 'message thousands');
eq(C.notFoundMessage('abc'), 'Cannot find "abc"', 'not found message');
eq(C.replacementFor('foo Foo', 0, 3, 'foo', 'bar', {}), 'bar', 'Replace on a match');
eq(C.replacementFor('foo Foo', 4, 7, 'foo', 'bar', { matchCase: true }), null, 'Replace on a non-match only finds the next');
eq(C.replacementFor('foo', 1, 3, 'foo', 'bar', {}), null, 'partial selection is not a match');
eq(C.countInText('a b a', 'a'), 2, 'count');

// ---- sections ----
{
  const secs = ['one two', 'two three', 'three two one', 'zero'];
  const read = async k => secs[k];
  const find = (from, o) => C.findAcross({ count: 4, read, query: 'two', from, ...o }).then(r => r && (r.error ? r : [r.k, r.start, r.wrapped]));
  eq(await find({ k: 0, off: 0 }), [0, 4, false], 'sections: first');
  eq(await find({ k: 0, off: 7 }), [1, 0, false], 'sections: next section');
  eq(await find({ k: 2, off: 13 }), null, 'sections: end without wrap');
  eq(await find({ k: 2, off: 13 }, { wrap: true }), [0, 4, true], 'sections: wrap to the first');
  eq(await find({ k: 1, off: 0 }, { dir: 'up' }), [0, 4, false], 'sections: previous');
  eq(await find({ k: 0, off: 0 }, { dir: 'up' }), null, 'sections: up without wrap');
  eq(await find({ k: 0, off: 0 }, { dir: 'up', wrap: true }), [2, 6, true], 'sections: up wraps to the last');
  eq(await find({ k: 0, off: 5 }, { wrap: true }), [1, 0, false], 'sections: wrap flag is false when found later');
  eq(await find({ k: 3, off: 0 }, { wrap: true }), [0, 4, true], 'sections: wrap from the last section');
  const w = [...secs], write = async (k, t) => { w[k] = t; };
  eq(await C.replaceAllAcross({ count: 4, read: async k => w[k], write, query: 'two', repl: '2' }), { count: 3, sections: 3 }, 'sections: replace all');
  eq(w, ['one 2', '2 three', 'three 2 one', 'zero'], 'sections: written');
  eq(await C.replaceAllAcross({ count: 4, read: async k => w[k], write, query: 'e', repl: '', maxSections: 2 }), { tooMany: true, sections: 3, count: 6 }, 'sections: too many to change at once: nothing written');
  eq(w, ['one 2', '2 three', 'three 2 one', 'zero'], 'sections: untouched after refusal');
}

// ---- go to / position ----
eq(C.clampLine(0, 10), 1, 'goto clamps low'); eq(C.clampLine(99, 10), 10, 'goto clamps high'); eq(C.clampLine('7', 10), 7, 'goto string'); eq(C.clampLine(NaN, 10), 1, 'goto NaN'); eq(C.clampLine(2.9, 10), 2, 'goto fraction');
eq(C.totalLines(0), 1, 'empty text has 1 line'); eq(C.totalLines(5), 6, 'n breaks = n+1 lines');
eq(C.lineOffset('a\nbb\nccc', 2), { line: 2, offset: 2 }, 'lineOffset 2'); eq(C.lineOffset('a\nbb\nccc', 3), { line: 3, offset: 5 }, 'lineOffset 3');
eq(C.lineOffset('a\nbb\nccc', 99), { line: 3, offset: 5 }, 'lineOffset clamps to the last line'); eq(C.lineOffset('a\n', 2), { line: 2, offset: 2 }, 'empty last line exists');
eq(C.position('abc\ndef', 0), { line: 1, col: 1, sel: 0 }, 'pos start');
eq(C.position('abc\ndef', 5), { line: 2, col: 2, sel: 0 }, 'pos line 2');
eq(C.position('abc\ndef', 3), { line: 1, col: 4, sel: 0 }, 'pos end of line 1');
eq(C.position('a\tb', 2), { line: 1, col: 3, sel: 0 }, 'a tab counts as one column');
eq(C.position('가나다라', 3), { line: 1, col: 4, sel: 0 }, 'CJK letters count one each');
eq(C.position('a😀b', 3), { line: 1, col: 3, sel: 0 }, 'a surrogate pair counts one');
eq(C.position('a😀b', 1, 3), { line: 1, col: 2, sel: 1 }, 'selection of one emoji = 1 character');
eq(C.position('x\ny\nz', 4, 5, 401), { line: 403, col: 1, sel: 1 }, 'base line of a section');
eq(C.position('abc', 99), { line: 1, col: 4, sel: 0 }, 'offset clamps');

// ---- line endings ----
eq([C.detectEol('a\r\nb\n'), C.detectEol('a\nb\r\n'), C.detectEol('a\rb'), C.detectEol('ab')], ['crlf', 'lf', 'cr', null], 'first break decides');
eq(C.hasMixedEol('a\r\nb\n'), true, 'mixed'); eq(C.hasMixedEol('a\nb\n'), false, 'not mixed');
eq(C.convertEol('a\r\nb\nc\rd', 'crlf'), 'a\r\nb\r\nc\r\nd', 'to CRLF'); eq(C.convertEol('a\r\nb\nc\rd', 'lf'), 'a\nb\nc\nd', 'to LF'); eq(C.convertEol('a\r\nb\nc\rd', 'cr'), 'a\rb\rc\rd', 'to CR');
eq(C.convertEol('a\n\nb', 'crlf'), 'a\r\n\r\nb', 'blank lines kept'); eq(C.convertEol('', 'lf'), '', 'empty');
{ // streaming conversion equals one-shot conversion for every split point
  const src = 'a\r\nb\nc\rd\r\n\r\ne\r', want = C.convertEol(src, 'lf'); let bad = 0;
  for (let i = 0; i <= src.length; i++) for (let j = i; j <= src.length; j++) { const c = C.eolConverter('lf'); const got = c(src.slice(0, i)) + c(src.slice(i, j)) + c(src.slice(j), true); if (got !== want) bad++; }
  eq(bad, 0, 'streaming converter == bulk converter for every 3-way split');
}

// ---- time / zoom / font ----
eq(C.formatTimeDate(new Date(2026, 11, 22, 15, 5), 'en-US'), '3:05 PM 12/22/2026', 'F5 time and date');
eq(C.formatTimeDate(new Date(2026, 0, 3, 0, 7), 'en-US'), '12:07 AM 1/3/2026', 'F5 midnight');
eq([C.stepZoom(100, 1), C.stepZoom(100, -1), C.stepZoom(500, 1), C.stepZoom(10, -1), C.stepZoom(95, 1)], [110, 90, 500, 10, 110], 'zoom steps and limits');
eq([C.clampZoom(5), C.clampZoom(9999), C.clampZoom('x')], [10, 500, 100], 'clamp zoom');
eq(C.fontCss({ family: 'Consolas', style: 'Bold Italic', size: 12 }, 150), { fontFamily: 'Consolas', fontStyle: 'italic', fontWeight: '700', fontSize: '24px' }, 'font css');
if (fails) { console.error(fails + ' of ' + n + ' failed'); process.exit(1); }
console.log('notepad-core tests ok (' + n + ' checks)');
