// Sheet view (workers/sheet-worker.js + index_dev.html SheetView): every staff is engraved into its OWN image, sized from what that staff really draws
// (heads, ledger lines, stems, beams, flags, marks) - the old design drew all staves into one page image and cut band-shaped slices out of it, so a stem or
// beam that left its (pitch-range) band was cut off and showed up inside another staff (bars 57, 58, 69 of a 5.5 million note black MIDI).
// Checks, on synthetic fixtures only: (1) every staff has its own layer and nothing it draws is outside its layer; (2) a stale / too narrow staff layout (what the
// windowed score used while the index pass result was lost) cannot cut anything; (3) dense bars (>= the notation-details threshold) the same; (4) the rows the view
// builds from the layers never overlap; (5) source guards for the pieces that caused the real-file failure; (6) the bar lines drawn over the staff images are
// painted at every zoom and pixel ratio (a div narrower than one device pixel is not painted when both edges round to the same pixel).
// Run: node test-sheet-staff-images.cjs [index_dev.html]   (no browser needed)
const fs = require('fs'), path = require('path');
const { pageSource } = require('./tools/page-source.cjs');
const root = __dirname, worker = fs.readFileSync(path.join(root, 'workers', 'sheet-worker.js'), 'utf8');
const html = pageSource(process.argv[2] || path.join(root, 'index_dev.html')), lines = html.split('\n');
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
  check(html.includes('const fin = r.result?.staves') && !html.includes('W.staves = r.staves;'), 'view: the index pass staves are read from r.result (the old r.staves was always undefined, so every chunk kept a provisional layout)');
  check(/function winLayoutSig\(defs,ranges\)/.test(html) && html.includes('winLayoutSig(r.defs, r.staves?.ranges)'), 'view: a chunk engraved from narrower provisional ranges is replaced by the final layout');
  check(!/function scoreLayerPlan\([^)]*\)\{[^\n]*staffBands/.test(html), 'view: the row plan no longer slices bands out of a shared page image');
  check(html.includes('if (!W.staves && W.earlyPending) return null;') && html.includes("request('prescan'") && html.includes('winSameStaves(W.early, fin)'), 'view: chunks wait only for the early (byte scan) layout, which the index pass verifies; a mismatch replaces the chunks');
  // F) the early layout (prescanStaves) must equal the index pass layout (skimScore staves) - synthetic multi-track files, running status, key signatures, drums
  const same = new Function(fnLine('winSameStaves') + '\nreturn winSameStaves;')();
  const u32 = n => [n >>> 24, n >> 16 & 255, n >> 8 & 255, n & 255];
  // tracks: array of event lists [tick, bytes]; running = drop repeated status bytes of channel events
  const smfTracks = (tracks, running) => { const out = [...Buffer.from('MThd'), ...u32(6), 0, 1, 0, tracks.length, 1, 0xE0]; for (const evs of tracks) { const ev = evs.slice().sort((a, b) => a[0] - b[0]); const tr = []; let last = 0, run = 0; for (const [t, b] of ev) { tr.push(...vlq(t - last)); last = t; if (running && b[0] < 0xF0 && b[0] === run) tr.push(...b.slice(1)); else { tr.push(...b); if (b[0] < 0xF0) run = b[0]; } } tr.push(0, 0xFF, 0x2F, 0); out.push(...Buffer.from('MTrk'), ...u32(tr.length), ...tr); } return Buffer.from(out); };
  const asSrc = b => ({ size: b.length, readAt: (p, n) => new Uint8Array(b.buffer, b.byteOffset, b.length).subarray(p, p + n) });
  const on = (t, ch, k, l = 60, v = 80) => [[t, [0x90 | ch, k, v]], [t + l, [0x80 | ch, k, 0]]];
  const key = (t, sf) => [t, [0xFF, 0x59, 2, sf & 255, 0]];
  let seed = 7; const rnd = n => (seed = (seed * 1103515245 + 12345) >>> 0, (seed >>> 8) % n);
  const fixtures = {
    'piano split + melody + drums, running status': [[...Array.from({ length: 400 }, (_, i) => on(i * 120, 0, 30 + rnd(60))).flat(), ...Array.from({ length: 200 }, (_, i) => on(i * 240, 1, 55 + rnd(30))).flat()], Array.from({ length: 300 }, (_, i) => on(i * 160, 9, 36 + rnd(10))).flat(), Array.from({ length: 300 }, (_, i) => on(i * 100, 2, 70 + rnd(20))).flat()],
    'flat key signature in track 0 at tick 0': [[key(0, -3), ...Array.from({ length: 300 }, (_, i) => on(i * 120, 0, 40 + rnd(40))).flat()], Array.from({ length: 300 }, (_, i) => on(i * 120, 0, 45 + rnd(35))).flat()],
    'key changes inside one track, notes of other tracks in between': [[key(0, 2), ...Array.from({ length: 200 }, (_, i) => on(i * 120, 0, 40 + rnd(40))).flat(), key(12000, -5), ...Array.from({ length: 200 }, (_, i) => on(24000 + i * 120, 3, 40 + rnd(40))).flat()], Array.from({ length: 300 }, (_, i) => on(i * 120, 4, 45 + rnd(35))).flat()],
    'one track per channel, wide ranges': Array.from({ length: 6 }, (_, c) => Array.from({ length: 200 }, (_, i) => on(i * 90, c, 10 + rnd(110))).flat()),
  };
  for (const [name, tracks] of Object.entries(fixtures)) for (const running of [false, true]) {
    const f = asSrc(smfTracks(tracks, running)), pre = sp.prescanStaves(f, {}), sk = await sp.skimScore(f, wasm, 44100, { staves: true }, () => {});
    check(pre && !pre.uncertain && same(pre.staves, sk.staves) && pre.staves.defs.length > 1, 'early layout == index pass layout: ' + name + (running ? ' (running status)' : '') + ' [' + (pre?.staves.defs.length) + ' staves]');
  }
  { // a flat key signature in a LATER track that starts before notes of an earlier track: the cost table of those notes depends on the merged clock order -> uncertain (the view then waits for the index pass)
    const f = asSrc(smfTracks([Array.from({ length: 100 }, (_, i) => on(i * 120, 0, 50 + rnd(20))).flat(), [key(0, -4)]], false)), pre = sp.prescanStaves(f, {});
    check(pre && pre.uncertain, 'late flat key signature before earlier notes is reported as uncertain');
    const bad = sp.prescanStaves({ size: 40, readAt: (p, n) => new Uint8Array(40).subarray(p, p + n) }, {});
    check(bad === null, 'an unreadable file gives no early layout (null), never an exception');
    const a = sp.prescanStaves(asSrc(smfTracks(fixtures['one track per channel, wide ranges'], false)), {}).staves, cdefs = { ...a, defs: a.defs.map((d, i) => i ? d : { ...d, clef: d.clef === 'bass' ? 'treble' : 'bass' }) };
    check(same(a, a) && !same(a, cdefs) && !same(a, null), 'winSameStaves tells a different layout apart (the fallback path replaces the chunks)');
  }
  for (const [name, t] of [['worker', worker], ['page copy', html]])
    check(t.includes('layers.push({ i: si, canvas: out') && t.includes('headerCanvas'), name + ': renderPage draws each staff into its own canvas');
  { // (6) bar lines over the staff images: at 50-60 % zoom about half of them vanished (both edges of a 0.53 px wide div rounded to the same pixel)
    const src = lines.find(l => l.startsWith('function hmpHairline(')), hair = src && new Function(src + '\nreturn hmpHairline;')();
    check(!!hair, 'page copy: hmpHairline exists');
    const snap = v => Math.round(Math.round(v * 1e6) / 1e6), painted = (a, b) => snap(b) - snap(a);   // device pixels painted for a box whose edges snap to the nearest device pixel (browsers place boxes in exact layout units; the 1e-6 step only removes float noise)
    let n = 0, missing = 0, worst = 0, oldMissing = 0;
    for (const dpr of [1, 1.25, 1.5, 2, 3]) for (let s = 0.2; s <= 2.5; s += 0.0137) for (let b = 0; b <= 4; b++) for (const off of [0, 0.3, 0.5, 0.71]) {
      const x = 100 + b * 560, h = hair ? hair(x, s, dpr) : { left: x * s, width: 0 }; n++;
      if (painted((off + h.left) * dpr, (off + h.left + h.width) * dpr) < 1) missing++;
      worst = Math.max(worst, Math.abs(h.left + h.width / 2 - x * s) * dpr);
      if (painted((off + x * s) * dpr, (off + x * s + Math.max(.5, s)) * dpr) < 1) oldMissing++;   // the old line: left x*s, width max(.5, s)
    }
    check(missing === 0, 'every bar line is painted at every zoom and pixel ratio (' + n + ' cases, ' + missing + ' missing)');
    check(worst <= 1, 'bar lines stay within one device pixel of their place (worst ' + worst.toFixed(2) + ' px)');
    check(oldMissing > 0, 'this check catches the old sub-pixel bar lines (' + oldMissing + ' of ' + n + ' would vanish)');
    const crop = lines.find(l => l.includes('for(let b=0;b<=4;b++){const bx=')) || '', edge = lines.find(l => l.includes('edge.style.cssText')) || '', sub = /Math\.max\(\.5, ?w\.scale\)/;
    check(crop.includes('hmpHairline(') && !sub.test(crop) && edge.includes('edgeLine.width') && !sub.test(edge), 'page copy: the bar lines and the closing line use hmpHairline (no sub-pixel widths)');
  }
  console.log(bad ? 'FAILED ' + bad : 'all ' + good + ' passed'); process.exit(bad ? 1 : 0);
})().catch(e => { console.log('FAIL ' + (e.stack || e)); process.exit(1); });
