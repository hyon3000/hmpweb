import assert from 'node:assert/strict';
import * as F from '../common/charfmt.mjs';
const J = x => JSON.stringify(x);
// cleaning
assert.deepEqual(F.cleanDelta({ bold: true, size: 11.3, color: 'FF0000', font: ' Arial ', x: 1 }), { bold: true, size: 11.5, color: '#ff0000', font: 'Arial' });
assert.equal(F.cleanDelta({}), null); assert.equal(F.cleanDelta({ size: 'abc' }), null);
assert.equal(F.normColor('rgb(255, 0, 0)'), '#ff0000'); assert.equal(F.normColor('#f00'), '#ff0000'); assert.equal(F.normColor('Automatic'), 'auto');
// addDelta: split + merge
let s = F.addDelta([], 2, 5, { bold: true });
assert.equal(J(s), J([{ s: 2, e: 5, d: { bold: true } }]));
s = F.addDelta(s, 4, 8, { italic: true });
assert.equal(J(s), J([{ s: 2, e: 4, d: { bold: true } }, { s: 4, e: 5, d: { bold: true, italic: true } }, { s: 5, e: 8, d: { italic: true } }]));
s = F.addDelta(s, 0, 10, { bold: true, italic: true });
assert.equal(J(s), J([{ s: 0, e: 10, d: { bold: true, italic: true } }]));        // equal neighbours merge
s = F.addDelta(s, 3, 6, { bold: false });
assert.equal(s.length, 3); assert.equal(s[1].d.bold, false);
assert.equal(J(F.addDelta(s, 5, 5, { bold: true })), J(s));                          // empty range: no change
// deltaOver / mixed
const o = F.deltaOver(s, 0, 10); assert.equal(o.bold, F.MIXED); assert.equal(o.italic, true); assert.equal(o.size, undefined);
assert.equal(F.deltaOver(s, 3, 6).bold, false);
// segments
assert.equal(J(F.segments([{ s: 2, e: 4, d: { bold: true } }], 6).map(x => [x.s, x.e, !!x.d])), J([[0, 2, false], [2, 4, true], [4, 6, false]]));
// editSpans
const sp = [{ s: 2, e: 5, d: { bold: true } }];
assert.equal(J(F.editSpans(sp, 0, 0, 2)), J([{ s: 4, e: 7, d: { bold: true } }]));           // typing before shifts
assert.equal(J(F.editSpans(sp, 5, 0, 3)), J([{ s: 2, e: 8, d: { bold: true } }]));           // typing at the end continues
assert.equal(J(F.editSpans(sp, 3, 0, 1)), J([{ s: 2, e: 6, d: { bold: true } }]));           // inside
assert.equal(J(F.editSpans(sp, 2, 3, 3)), J([{ s: 2, e: 5, d: { bold: true } }]));           // replace whole span text
assert.equal(J(F.editSpans(sp, 1, 6, 0)), J([]));                                            // all deleted
assert.equal(J(F.editSpans(sp, 6, 0, 2)), J(sp));                                            // after: untouched
// formatRuns
const runs = [{ s: 'Hello ', b: 0 }, { pic: 1 }, { s: 'world!', b: 0 }];
const r = F.formatRuns(runs, [{ s: 3, e: 8, d: { bold: true } }], { apply: (n, d) => { if (d.bold !== undefined) n.b = d.bold ? 1 : 0; } });
assert.equal(J(r), J([{ s: 'Hel', b: 0 }, { s: 'lo ', b: 1 }, { pic: 1 }, { s: 'wo', b: 1 }, { s: 'rld!', b: 0 }]));
// untouched runs identical objects
assert.equal(F.formatRuns(runs, [], { apply() {} }), runs);
// recent / helpers
assert.deepEqual(F.pushRecent(['#111111'], '#222'), ['#222222', '#111111']); assert.deepEqual(F.pushRecent(['#111111'], 'auto'), ['#111111']);
assert.equal(F.ptToHalf(10.5), 21); assert.equal(F.hex6('#ff8800'), 'FF8800');
assert.equal(F.capsFor('text').bold, false); assert.equal(F.capsFor('docx').bold, true);
console.log('charfmt tests ok');
