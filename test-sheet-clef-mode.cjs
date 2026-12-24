// Sheet view (workers/sheet-worker.js): (1) the "Piano tracks" option - split at middle C (default) or keep each track on the clef with fewer ledger lines;
// (2) regression: with extreme low/high notes, beams and chords, no stem, beam or notehead of one staff is drawn inside another staff's band.
// Run: node test-sheet-clef-mode.cjs [index_dev.html]   (no browser needed)
const fs = require('fs'), path = require('path');
const { pageSource } = require('./tools/page-source.cjs');
const root = __dirname, worker = fs.readFileSync(path.join(root, 'workers', 'sheet-worker.js'), 'utf8');
const htmlLine = pageSource(process.argv[2] || path.join(root, 'index_dev.html')).split('\n').find(l => l.includes('"wasm/core.wasm":"'));
const wasm = Uint8Array.from(Buffer.from(htmlLine.match(/"wasm\/core\.wasm":"([^"]+)"/)[1], 'base64'));
let bad = 0, good = 0; const check = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (c) good++; else bad++; };
const vlq = n => { const o = [n & 127]; while (n >>= 7) o.unshift((n & 127) | 128); return o; };
// notes: [channel, startTick, lenTicks, key]
function smf(notes) {
  const ev = []; for (const [ch, t, l, k] of notes) ev.push([t, [0x90 | ch, k, 90]], [t + l, [0x80 | ch, k, 0]]);
  ev.sort((a, b) => a[0] - b[0] || (a[1][0] >> 4 === 8 ? -1 : 1));
  const tr = []; let last = 0; for (const [t, b] of ev) { tr.push(...vlq(t - last), ...b); last = t; } tr.push(0, 0xFF, 0x2F, 0);
  const u32 = n => [n >>> 24, n >> 16 & 255, n >> 8 & 255, n & 255];
  return Buffer.from([...Buffer.from('MThd'), ...u32(6), 0, 0, 0, 1, 1, 0xE0, ...Buffer.from('MTrk'), ...u32(tr.length), ...tr]);
}
globalThis.self = { postMessage() {} };
const req = (0, eval)(worker.replace(/return require\("\.\/sheet-worker\.js"\)\}\)\(\)\s*$/, 'return require})()'));
const sp = req('./score-pages.js');
async function sheet(notes, options = {}) {
  const b = smf(notes), f = { size: b.length, readAt: (p, n) => new Uint8Array(b.buffer, b.byteOffset + p, n) };
  return sp.prepareScore(f, wasm, 44100, 8, () => {}, false, options);
}
function stray(r) {   // drawn items that leave their staff's band
  const bands = r.sourceLayout.staffBands, svg = r.pages.map(p => p.svg).join('\n'), tr = +((svg.match(/translate\(0 (\d+)\)/) || [0, 0])[1]);
  const band = y => bands.findIndex(b => y >= b.top + tr - 0.01 && y <= b.bottom + tr + 0.01);
  const heads = [...svg.matchAll(/<ellipse [^>]*?cx="([-\d.]+)"[^>]*?cy="([-\d.]+)"/g)].map(m => [+m[1], +m[2] + tr]);
  let n = 0, out = 0;
  for (const h of heads) { n++; if (band(h[1]) < 0) out++; }
  for (const m of svg.matchAll(/<line x1="([-\d.]+)" y1="([-\d.]+)" x2="([-\d.]+)" y2="([-\d.]+)"[^>]*?(class="beam")?\/?>/g)) {
    const [x1, y1, x2, y2] = [+m[1], +m[2] + tr, +m[3], +m[4] + tr];
    const stem = x1 === x2 && heads.some(h => Math.abs(h[0] - x1) <= 6 && (Math.abs(h[1] - y1) < 0.6 || Math.abs(h[1] - y2) < 0.6));
    if (!stem && !m[5]) continue; n++;
    if (band(y1) < 0 || band(y1) !== band(y2)) out++;
  }
  return { n, out };
}
(async () => {
  // a track on one channel with a bass line and a melody: 60 and above / below
  const two = []; for (let i = 0; i < 16; i++) two.push([0, i * 240, 200, i % 2 ? 40 + (i % 3) : 76 + (i % 3)]);
  let r = await sheet(two);
  check(r.defs.length === 2 && r.defs.map(d => d.clef).join() === 'bass,treble' && r.clefMode === 'split', 'default: the track is split at middle C into bass + treble (' + r.defs.map(d => d.clef) + ')');
  r = await sheet(two, { clefMode: 'single' });
  check(r.defs.length === 1 && r.clefMode === 'single', 'single: the track stays on ONE staff (' + r.defs.length + ')');
  // ledger-line count decides the clef
  const lowHeavy = []; for (let i = 0; i < 12; i++) lowHeavy.push([0, i * 240, 200, i < 11 ? 41 + (i % 4) : 79]);
  r = await sheet(lowHeavy, { clefMode: 'single' }); check(r.defs.length === 1 && r.defs[0].clef === 'bass', 'single: mostly low notes -> bass clef (' + r.defs[0].clef + ')');
  const highHeavy = []; for (let i = 0; i < 12; i++) highHeavy.push([0, i * 240, 200, i < 11 ? 76 + (i % 4) : 45]);
  r = await sheet(highHeavy, { clefMode: 'single' }); check(r.defs.length === 1 && r.defs[0].clef === 'treble', 'single: mostly high notes -> treble clef (' + r.defs[0].clef + ')');
  r = await sheet(lowHeavy); check(r.defs.length === 2, 'default: same track is still split (' + r.defs.length + ' staves)');
  // two channels: every staff stays inside its own band with extreme notes, beams and chords
  const hard = []; for (let i = 0; i < 32; i++) { hard.push([0, i * 120, 100, i % 2 ? 24 + i % 5 : 100 + i % 5]); hard.push([1, i * 120, 100, i % 2 ? 108 - i % 3 : 21 + i % 3]); if (i % 4 === 0) { hard.push([0, i * 120, 100, 30]); hard.push([1, i * 120, 100, 100]); } }
  for (const mode of ['split', 'single']) {
    r = await sheet(hard, { clefMode: mode }); const s = stray(r);
    check(s.n > 50 && s.out === 0, mode + ': ' + s.n + ' noteheads/stems/beams of extreme notes, ' + s.out + ' outside their staff band');
  }
  // chord symbols (Show chord symbols) sit in their own band above the top staff: very high notes, ledger lines, stems and beams never reach them
  const chordy = []; for (let b = 0; b < 8; b++) for (const [k, n] of [[0, 96], [1, 100], [2, 103], [3, 108]]) { for (const key of [48, 52, 55]) chordy.push([0, b * 1920 + 0, 1900, key]); chordy.push([1, b * 1920 + k * 480, 440, n]); }
  for (const mode of ['split', 'single']) {
    r = await sheet(chordy, { clefMode: mode, chords: true }); const svg = r.pages.map(p => p.svg).join('\n'), tr = +((svg.match(/translate\(0 (\d+)\)/) || [0, 0])[1]);
    const texts = [...svg.matchAll(/class="chord-symbol"[^>]*?y="([-\d.]+)"/g)].map(m => +m[1]), ys = [...svg.matchAll(/<ellipse [^>]*?cy="([-\d.]+)"/g)].map(m => +m[1] + tr);
    for (const m of svg.matchAll(/<line x1="[-\d.]+" y1="([-\d.]+)" x2="[-\d.]+" y2="([-\d.]+)"/g)) ys.push(+m[1] + tr, +m[2] + tr);
    check(texts.length > 0 && ys.length > 50 && Math.min(...ys) > Math.max(...texts) + 4, mode + ': chord symbols (baseline ' + Math.max(...texts) + ') stay above the highest note/ledger/stem (' + Math.min(...ys).toFixed(0) + ') over ' + texts.length + ' symbols');
  }
  // marks attached to notes at extreme pitches (staccato dots, tuplet numbers, fermatas): never on a ledger line, never on a notehead, fermata above every note of its staff
  {
    const stac = [], trip = [], fer = [];
    for (let i = 0; i < 24; i++) { stac.push([0, i * 480, 90, [96, 100, 103, 108][i % 4]], [1, i * 480, 90, [21, 24, 28, 33][i % 4]]); }
    for (let i = 0; i < 18; i++) trip.push([0, i * 160, 150, [96, 100, 103, 108][i % 4]], [1, i * 160, 150, [21, 24, 28, 33][i % 4]]);
    for (let i = 0; i < 6; i++) fer.push([0, i * 480, 440, [96, 100, 103][i % 3]], [1, i * 480, 440, [21, 24, 28][i % 3]]); fer.push([0, 2880, 4000, 105], [1, 2880, 4000, 26]);
    const geo = async (notes) => { const r = await sheet(notes, { clefMode: 'single' }), svg = r.pages.map(p => p.svg).join('\n'), num = m => m.map(Number);
      return { svg, heads: [...svg.matchAll(/<ellipse [^>]*?cx="([-\d.]+)"[^>]*?cy="([-\d.]+)"/g)].map(m => num([m[1], m[2]])), ledger: [...svg.matchAll(/<line x1="([-\d.]+)" y1="([-\d.]+)" x2="([-\d.]+)" y2="([-\d.]+)"/g)].map(m => num(m.slice(1))).filter(l => l[1] === l[3] && l[2] - l[0] <= 20) }; };
    let g = await geo(stac); const dots = [...g.svg.matchAll(/<circle class="staccato" cx="([-\d.]+)" cy="([-\d.]+)"/g)].map(m => [+m[1], +m[2]]);
    check(dots.length >= 20 && !dots.some(d => g.ledger.some(l => l[0] - 3 <= d[0] && d[0] <= l[2] + 3 && Math.abs(d[1] - l[1]) < 2.6)) && !dots.some(d => g.heads.some(h => Math.hypot(h[0] - d[0], h[1] - d[1]) < 7)), 'staccato dots of ' + dots.length + ' extreme notes: none on a ledger line or a notehead');
    g = await geo(trip); const digits = [...g.svg.matchAll(/<text x="([-\d.]+)" y="([-\d.]+)"[^>]*class="triplet"/g)].map(m => [+m[1], +m[2]]);
    check(digits.length >= 6 && !digits.some(d => g.heads.some(h => Math.abs(h[0] - d[0]) < 8 && Math.abs(h[1] - d[1]) < 8) || g.ledger.some(l => l[0] - 6 <= d[0] && d[0] <= l[2] + 6 && Math.abs(l[1] - d[1]) < 6)), 'tuplet numbers over extreme notes (' + digits.length + '): clear of noteheads and ledger lines');
    g = await geo(fer); const fers = [...g.svg.matchAll(/<text x="([-\d.]+)" y="([-\d.]+)"[^>]*class="fermata/g)].map(m => [+m[1], +m[2]]);
    check(fers.length >= 2 && !fers.some(f => g.heads.some(h => Math.abs(h[0] - (f[0] + 7)) < 8 && Math.abs(h[1] - f[1]) < 8)), 'fermatas over extreme held notes (' + fers.length + '): not on a notehead');
  }
  console.log(bad ? 'FAILED ' + bad : 'all ' + good + ' passed'); process.exit(bad ? 1 : 0);
})();
