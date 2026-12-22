// Regression: "dense" bars (>= Skip Notation Details Threshold notes) are engraved by the SAME rhythm / voice / stem / beam path as every other bar.
// The setting may only skip special-symbol analysis (articulations, ornaments, fermatas, dynamics/pedal marks, slurs), never the notes themselves.
// Run: node test-dense-stems.cjs [index_dev.html]
const fs = require('fs'), path = require('path');
const file = process.argv[2] || path.join(__dirname, 'index_dev.html'), src = fs.readFileSync(file, 'utf8');
let bad = 0; const check = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) bad++; };
const lines = src.split('\n'), wi = lines.findIndex(l => l.startsWith('const workerSources='));
const worker = lines[wi], main = lines.filter((_, i) => i !== wi).join('\n');
// 1. No dense shortcut may remain in the note path (both the module copy and the escaped worker copy).
for (const [name, text, nl] of [['main copy', main, '\n'], ['worker copy', worker, '\\n']]) {
  check(!text.includes('if(m.dense){' + nl), name + ': no dense-only drawing branch');
  check(!text.includes('if(dense){const r=[];const base=i*128;'), name + ': no dense-only row builder (rows come from segs())');
  check(!text.includes('m.dense ? null : scoreMeasureStems'), name + ': stem voices/beams are built for dense bars too');
  check(!text.includes('if(left?.dense)left=null;'), name + ': ties are reconciled across dense bars too');
  check(!text.includes('if (!dense && !smpte && md === 4)'), name + ': triplet beats are applied in dense bars too');
  check(text.includes('if (rows && !dense)'), name + ': fermata inference is skipped in dense bars (special symbol)');
}
// 2. Engine behaviour on a dense-style bar: chord columns of 100+ notes, many staves.
function fn(name) { const a = main.indexOf('\nfunction ' + name + '('); if (a < 0) throw Error(name); const b = main.indexOf('\n}\n', a); return main.slice(a, b + 3); }
const constLine = n => main.split('\n').find(l => l.startsWith('const ' + n + ' ='));
const durLine = main.split('\n').find(l => /^const durValues\b/.test(l)) || '';
const code = [durLine, constLine('flags'), constLine('baseLength'), fn('scoreGlyphDuration'), fn('scoreDurations'), fn('scoreRestRuns'), fn('segs'), fn('scoreStemGroups')].join('\n');
const E = new Function(code + '\nreturn {segs, scoreStemGroups, flags};')();
function bar(hitEvery, len, pitches, cellsN = 64) {
  const size = 128, cells = [], attacks = [];
  for (let i = 0; i < cellsN; i++) { const c = new Uint8Array(size), a = new Uint8Array(size); const col = i % hitEvery === 0; for (let k = 0; k < pitches; k++) if (i % hitEvery < len) { c[30 + k] = 1; if (col) a[30 + k] = 1; } cells.push(c); attacks.push(a); }
  return { cells, attacks, used: new Uint8Array(size).fill(1) };
}
function engrave(hitEvery, len, pitches) {
  const b = bar(hitEvery, len, pitches), t0 = process.hrtime.bigint();
  const rows = E.segs(b.cells, b.attacks, new Uint8Array(128), null, 0, 16, 1, new Set(), b.used);
  const chords = new Map(); for (const n of rows) if (n.k >= 0) { const id = n.at + ':' + n.len; const c = chords.get(id); if (c) { c.top = Math.min(c.top, 40 - n.k); c.bottom = Math.max(c.bottom, 40 - n.k); } else chords.set(id, { at: n.at, len: n.len, written: n.written, top: 40 - n.k, bottom: 40 - n.k }); }
  const notes = [...chords.values()].sort((a, b) => a.at - b.at || b.len - a.len), groups = E.scoreStemGroups(notes, 16);
  return { rows, notes, groups, ms: Number(process.hrtime.bigint() - t0) / 1e6 };
}
// a) one 16th-note chord (96 pitches) every 4 cells: 16 columns -> 4 beamed groups of 4 (one stem per column, beam per beat)
let r = engrave(4, 4, 96);
check(r.rows.filter(n => n.k >= 0).length === 16 * 96, '16 columns x 96 notes engraved: ' + r.rows.filter(n => n.k >= 0).length);
check(r.notes.length === 16 && r.groups.length === 4 && r.groups.every(g => g.notes.length === 4), 'sixteenth chords: 16 stems, 4 beam groups of 4 (one per beat), not per note');
check(r.notes.every(q => q.written === 4 && E.flags(q.written) === 2), 'real duration class: 16th notes carry 2 flags/beams');
// b) one eighth chord every 8 cells: 8 columns -> 4 beat groups of 2
r = engrave(8, 8, 96); check(r.groups.length === 4 && r.groups.every(g => g.notes.length === 2) && r.notes.every(q => E.flags(q.written) === 1), 'eighth chords: 4 beams of 2, 1 beam each');
// c) quarters: no beams, no flags
r = engrave(16, 16, 96); check(r.groups.length === 4 && r.groups.every(g => g.notes.length === 1) && r.notes.every(q => E.flags(q.written) === 0), 'quarter chords: stems only');
// d) 64th-note chords of 128 pitches: finite, bounded work
r = engrave(1, 1, 98); check(r.notes.length === 64 && r.groups.length > 0 && r.groups.every(g => g.notes.every(q => Number.isFinite(q.top) && Number.isFinite(q.bottom))), '64th chords: 64 columns, finite geometry, ' + r.ms.toFixed(1) + ' ms');
check(r.ms < 2000, 'huge dense staff engraves in bounded time');
// e) held chord (half note, 96 notes): open head class (written 32), stem, no beam
r = engrave(32, 32, 96); check(r.notes.length === 2 && r.notes.every(q => q.written === 32 && E.flags(q.written) === 0), 'half-note chords keep their real duration');
console.log(bad ? 'FAILED ' + bad : 'all passed'); process.exit(bad ? 1 : 0);
