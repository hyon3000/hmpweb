// Sheet view (workers/sheet-worker.js + index_dev.html SheetView): every staff is engraved into its OWN image, sized from what that staff really draws
// (heads, ledger lines, stems, beams, flags, marks) - the old design drew all staves into one page image and cut band-shaped slices out of it, so a stem or
// beam that left its (pitch-range) band was cut off and showed up inside another staff (bars 57, 58, 69 of a 5.5 million note black MIDI).
// Checks, on synthetic fixtures only: (1) every staff has its own layer and nothing it draws is outside its layer; (2) a stale / too narrow staff layout (what the
// windowed score used while the index pass result was lost) cannot cut anything; (3) dense bars (>= the notation-details threshold) the same; (4) the rows the view
// builds from the layers never overlap; (5) source guards for the pieces that caused the real-file failure.
// Run: node test-sheet-staff-images.cjs [index_dev.html]   (no browser needed)
const fs = require('fs'), path = require('path');
const root = __dirname, worker = fs.readFileSync(path.join(root, 'workers', 'sheet-worker.js'), 'utf8');
const html = fs.readFileSync(process.argv[2] || path.join(root, 'index_dev.html'), 'utf8'), lines = html.split('\n');
const wasm = Uint8Array.from(Buffer.from(lines.find(l => l.includes('"wasm/core.wasm":"')).match(/"wasm\/core\.wasm":"([^"]+)"/)[1], 'base64'));
let bad = 0, good = 0; const check = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (c) good++; else bad++; };
const vlq = n => { const o = [n & 127]; while (n >>= 7) o.unshift((n & 127) | 128); return o; };
function smf(notes) {   // notes: [channel, startTick, lenTicks, key]
  const ev = []; for (const [ch, t, l, k] of notes) ev.push([t, [0x90 | ch, k, 90]], [t + l, [0x80 | ch, k, 0]]);
  ev.sort((a, b) => a[0] - b[0] || (a[1][0] >> 4 === 8 ? -1 : 1));
  const tr = []; let last = 0; for (const [t, b] of ev) { tr.push(...vlq(t - last), ...b); last = t; } tr.push(0, 0xFF, 0x2F, 0);
  const u32 = n => [n >>> 24, n >> 16 & 255, n >> 8 & 255, n & 255];
  return Buffer.from([...Buffer.from('MThd'), ...u32(6), 0, 0, 0, 1, 1, 0xE0, ...Buffer.from('MTrk'), ...u32(tr.length), ...tr]);
}
globalThis.self = { postMessage() {} };
const req = (0, eval)(worker.replace(/return require\("\.\/sheet-worker\.js"\)\}\)\(\)\s*$/, 'return require})()'));
const sp = req('./score-pages.js');
const src = notes => { const b = smf(notes); return { size: b.length, readAt: (p, n) => new Uint8Array(b.buffer, b.byteOffset, b.length).subarray(p, p + n) }; };
const sheet = (notes, options = {}) => sp.prepareScore(src(notes), wasm, 44100, 8, () => {}, false, options);
// the row planner of the view (index_dev.html), taken from the page itself
const fnLine = n => lines.find(l => l.startsWith('function ' + n + '('));
let View = null; try { View = new Function(fnLine('scoreLayerExtents') + '\n' + fnLine('scoreLayerPlan') + '\nreturn {scoreLayerExtents, scoreLayerPlan};')(); } catch { }
// every y that a layer's svg draws, against the svg's own viewBox
function layerFits(l) {
  const vb = l.svg.match(/viewBox="0 (-?[\d.]+) [\d.]+ (-?[\d.]+)"/), top = +vb[1], bot = top + +vb[2], ys = [];
  const body = l.svg.slice(l.svg.indexOf('>') + 1);
  for (const m of body.matchAll(/<line [^>]*?y1="([-\d.]+)"[^>]*?y2="([-\d.]+)"/g)) ys.push(+m[1], +m[2]);
  for (const m of body.matchAll(/<(?:ellipse|circle) [^>]*?cy="([-\d.]+)"/g)) ys.push(+m[1]);
  for (const m of body.matchAll(/<text [^>]*? y="([-\d.]+)"/g)) ys.push(+m[1]);
  return { n: ys.length, out: ys.filter(y => y < top || y > bot).length, top, bot };
}
const count = (s, re) => (s.match(re) || []).length;
function staffChecks(label, r) {
  let layers = 0, heads = 0, headsInLayers = 0, items = 0, out = 0, ok = true;
  for (const p of r.pages) {
    ok = ok && Array.isArray(p.layers) && p.layers.length === r.defs.length && p.layers.every((l, i) => l.i === i && Number.isFinite(l.above) && Number.isFinite(l.below) && typeof l.svg === 'string');
    if (!ok) break;
    heads += count(p.svg, /<ellipse /g);
    for (const l of p.layers) { layers++; headsInLayers += count(l.svg, /<ellipse /g); const f = layerFits(l); items += f.n; out += f.out; }
  }
  check(ok && layers >= r.defs.length, label + ': every staff has its own layer (' + layers + ' layers for ' + r.defs.length + ' staves)');
  check(items > 100 && out === 0, label + ': ' + items + ' drawn items, ' + out + ' outside their own staff layer');
  check(heads > 0 && heads === headsInLayers, label + ': every notehead of the page is in exactly one staff layer (' + heads + '/' + headsInLayers + ')');
}
function planChecks(label, r, groups) {
  if (!View || !r.pages.every(p => p.layers)) { check(false, label + ': the view plans rows from per-staff layers'); return; }
  const ext = []; View.scoreLayerExtents(ext, r.pages, r.defs);
  const plan = View.scoreLayerPlan(r.defs, ext, { groups }); let prevEnd = plan.header, ordered = true, inside = true;
  for (const row of plan.rows) {
    const top = row.anchor - Math.max(...row.layers.map(l => l.above)), bottom = row.anchor + Math.max(...row.layers.map(l => l.below));
    if (top < prevEnd - 1e-6) ordered = false; prevEnd = bottom;
    for (const l of row.layers) for (const p of r.pages) { const L = p.layers[l.i]; if (row.anchor - L.above < top - 1e-6 || row.anchor + L.below > bottom + 1e-6) inside = false; }
  }
  check(plan.rows.length > 0 && ordered && inside && plan.height >= prevEnd, label + ': ' + plan.rows.length + ' rows stacked without overlap, every staff image inside its row');
}
(async () => {
  // A) a dense bass staff: sixteenth chords over the whole bass range (beamed groups with a huge pitch span) + a very high melody + a second voice channel
  const A = []; for (let bar = 0; bar < 8; bar++) for (let i = 0; i < 16; i++) { const t = bar * 1920 + i * 120; for (let k = 21; k < 60; k += 2) A.push([0, t, 100, k]); A.push([1, t, 100, 96 + (i % 12)]); A.push([2, t, 100, 21 + (i % 4)]); }
  let r = await sheet(A); staffChecks('dense bass beams', r); planChecks('dense bass beams', r);
  // B) the failing real-file case: the layout was a stale, narrow one (ranges of a quiet first window) while later bars are wide. The page of the old design was cut
  // into bands from those ranges, so everything beyond them was cut; layers are sized from the drawing and cannot be.
  const quiet = []; for (let i = 0; i < 16; i++) quiet.push([0, i * 120, 100, 55 + (i % 3)], [0, i * 120, 100, 62 + (i % 3)]);
  const sk = await sp.skimScore(src(quiet), wasm, 44100, { staves: true }, () => {});
  r = await sheet(A, { staves: sk.staves });
  staffChecks('stale narrow layout', r);
  const L = r.sourceLayout, over = r.pages.some(p => p.layers.some(l => { const i = l.i, b = L.staffBands[i]; return l.above > L.offsets[i] - b.top + 0.01 || l.below > b.bottom - L.offsets[i] + 0.01; }));
  check(over, 'stale narrow layout: some staff really draws beyond its old pitch-range band (the old crop cut exactly this)');
  planChecks('stale narrow layout', r);
  // C) a dense bar (>= notation-details threshold notes in one measure) goes through the same path: 52000 notes, all pitches
  const D = []; for (let i = 0; i < 52000; i++) D.push([i % 2, (i * 37) % 1900, 2, 24 + (i * 7) % 80]);
  const t0 = Date.now(); r = await sheet(D); const ms = Date.now() - t0;
  check(r.denseMeasures.length >= 1, 'dense bar fixture is a dense measure (' + r.denseMeasures.length + ')');
  staffChecks('dense bar', r); planChecks('dense bar', r);
  check(ms < 20000, 'dense bar engraved per staff in bounded time (' + ms + ' ms)');
  // D) the groups option: two channels merged into one group of rows still stack without overlap
  r = await sheet(A); planChecks('merged group', r, Array.from({ length: 16 }, () => 1));
  // E) source guards: the index-pass result must be read as the worker's reply ({result:{staves}}), the layout signature includes pitch ranges, and the view no longer crops a shared page image
  check(html.includes('W.staves = r.result?.staves') && !html.includes('W.staves = r.staves;'), 'view: the index pass staves are read from r.result (the old r.staves was always undefined, so every chunk kept a provisional layout)');
  check(/function winLayoutSig\(defs,ranges\)/.test(html) && html.includes('winLayoutSig(r.defs, r.staves?.ranges)'), 'view: a chunk engraved from narrower provisional ranges is replaced by the final layout');
  check(!/function scoreLayerPlan\([^)]*\)\{[^\n]*staffBands/.test(html), 'view: the row plan no longer slices bands out of a shared page image');
  check(html.includes('if (!W.staves && !W.done && (W.chunks.size || W.prov)) return null;'), 'view: after the first chunk, chunks wait for the final layout instead of being engraved twice');
  for (const [name, t] of [['worker', worker], ['page copy', html]])
    check(t.includes('layers.push({ i: si, canvas: out') && t.includes('headerCanvas'), name + ': renderPage draws each staff into its own canvas');
  console.log(bad ? 'FAILED ' + bad : 'all ' + good + ' passed'); process.exit(bad ? 1 : 0);
})().catch(e => { console.log('FAIL ' + (e.stack || e)); process.exit(1); });
