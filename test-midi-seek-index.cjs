// Seek index (checkpoints) for very large MIDI files. Runs the REAL worker code extracted from index_dev.html (large-midi-worker.js):
//  1. cursor resume: events read from a checkpoint equal the tail of a full read (any rate / speed / channel mask)
//  2. tracker state: state saved at a checkpoint -> synthetic events -> fresh tracker == state of the full replay
//  3. render: PCM rendered after restoring from a checkpoint equals PCM rendered after replaying every earlier event
// Run: node test-midi-seek-index.cjs [seed-count]
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert');
const html = path.join(__dirname, process.env.HMP_HTML || 'index_dev.html');
function workerSources() {
  const line = fs.readFileSync(html, 'utf8').split('\n').find(l => l.startsWith('const workerSources='));
  return (0, eval)('(' + line.slice(line.indexOf('=') + 1).replace(/;\s*$/, '') + ')');
}
function embeddedWasm() {
  const line = fs.readFileSync(html, 'utf8').split('\n').find(l => l.includes('"wasm/core.wasm":"'));
  const m = line.match(/"wasm\/core\.wasm":"([^"]+)"/); return Uint8Array.from(Buffer.from(m[1], 'base64'));
}
const src = workerSources()['large-midi-worker.js'];
const msgs = []; globalThis.self = { postMessage: m => msgs.push(m) };
const patched = src.replace(/return require\("\.\/large-midi-worker\.js"\)\}\)\(\)\s*$/, 'return require})()');
assert.notStrictEqual(patched, src, 'bundle tail');
const req = (0, eval)(patched);
const mc = req('./midi-cursor.js'), sx = req('./seek-index.js');
req('./large-midi-worker.js'); const handler = globalThis.self.onmessage;
// ---- random SMF -------------------------------------------------------------------------------------------------------
function rng(seed) { let s = seed >>> 0 || 1; return () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296; }
const vlq = v => { const b = [v & 127]; v = Math.floor(v / 128); while (v) { b.push((v & 127) | 128); v = Math.floor(v / 128); } return b.reverse(); };
function randomSmf(seed, opts = {}) {
  const R = rng(seed), ri = n => Math.floor(R() * n), division = opts.division ?? ([96, 480, 960, 0xE728][ri(4)]);
  const nt = 1 + ri(5), tracks = [], noSost = true;
  for (let t = 0; t < nt; t++) {
    const b = [], n = opts.events ?? (300 + ri(900)); let run = 0, delay = ri(4);
    const put = (st, ...data) => { if (st < 240 && st === run && R() < .7) { /* running status */ } else { b.push(st); if (st < 240) run = st; } b.push(...data); };
    for (let i = 0; i < n; i++) {
      b.push(...vlq(R() < .5 ? 0 : R() < .9 ? ri(120) : ri(2000)));
      const ch = ri(4) === 0 ? ri(16) : (t * 3 + ri(3)) % 16, r = R();
      if (r < .46) put(0x90 | ch, 30 + ri(60), 1 + ri(127));
      else if (r < .66) put(R() < .5 ? 0x80 | ch : 0x90 | ch, 30 + ri(60), R() < .5 ? 0 : ri(127));
      else if (r < .84) { const cc = [0, 32, 1, 33, 7, 39, 10, 11, 91, 93, 64, 64, 64, 67, 101, 100, 6, 38, 98, 99, 121, 120, 123, 96, 97][ri(25)]; put(0xB0 | ch, cc, cc === 64 ? (R() < .5 ? 127 : 0) : ri(128)); }
      else if (r < .9) put(0xC0 | ch, ri(128));
      else if (r < .93) put(0xE0 | ch, ri(128), ri(128));
      else if (r < .95) put(0xD0 | ch, ri(128));
      else if (r < .965) b.push(0xFF, 0x51, 3, 0x03 + ri(6), ri(256), ri(256));   // tempo (any track)
      else if (r < .975) b.push(0xFF, 0x59, 2, (ri(15) - 7) & 255, ri(2));          // key signature
      else if (r < .985) b.push(0xFF, 0x01, 3, 65, 66, 67);                          // text
      else if (r < .99) b.push(0xF0, 5, 0x7E, 0x7F, 0x09, 0x01, 0xF7);               // GM reset sysex
      else b.push(0xF0, 3, 0x7D, 1, 0xF7);                                           // other sysex
      if (b[b.length - 1] === 0xF7) run = run; // sysex cancels running status per SMF; the parser keeps it, the generator never relies on it
    }
    b.push(0, 0xFF, 0x2F, 0); tracks.push(b);
  }
  const out = [0x4D, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, nt > 1 ? 1 : 0, 0, nt, division >> 8, division & 255];
  for (const t of tracks) out.push(0x4D, 0x54, 0x72, 0x6B, (t.length >>> 24) & 255, (t.length >>> 16) & 255, (t.length >>> 8) & 255, t.length & 255, ...t);
  return Buffer.from(out);
}
function memFile(buf) { return { size: buf.length, readAt(o, n) { return new Uint8Array(buf.buffer, buf.byteOffset + o, Math.min(n, buf.length - o)); } }; }
async function readAll(c, tracker, takeAt) {
  const ev = [], cps = [];
  for (let e, i = 0; (e = c.next()); i++) { ev.push(Float64Array.from(e)); if (tracker) { tracker.event(e); if (takeAt.has(i)) cps.push({ i, cp: tracker.take(c) }); } }
  return { ev, cps };
}
let fails = 0; const ok = (c, m) => { if (!c) { fails++; console.log('FAIL', m); } };
const same = (a, b, n = 9) => { for (let k = 0; k < n; k++) if (!(a[k] === b[k] || (Number.isNaN(a[k]) && Number.isNaN(b[k])))) return false; return true; };
(async () => {
  const seeds = +process.argv[2] || 40;
  let nCp = 0, nTail = 0;
  for (let seed = 1; seed <= seeds; seed++) {
    const buf = randomSmf(seed * 7919), file = memFile(buf), R = rng(seed);
    const probe = await mc.midiCursor(file, null, 22050, 1, 65535, 1048576);
    const tr0 = sx.SeekTracker(probe.division); let total = 0; for (let e; (e = probe.next());) total++;
    const idx = new Set(); for (let k = 0; k < 6; k++) idx.add(Math.floor(R() * Math.max(1, total - 1)));
    for (const [rate, speed] of [[22050, 1], [44100, 1], [48000, 2], [22050, .75]]) {
      const mask = R() < .5 ? 65535 : (Math.floor(R() * 65535) | 1);
      const full = await mc.midiCursor(file, null, rate, speed, mask, 1048576);
      const base = await mc.midiCursor(file, null, 22050, 1, 65535, 1048576), tracker = sx.SeekTracker(base.division);
      const { cps } = await readAll(base, tracker, idx);
      const ref = []; for (let e; (e = full.next());) ref.push(Float64Array.from(e));
      for (const { i, cp } of cps) {
        nCp++;
        const res = await mc.midiCursor(file, null, rate, speed, mask, 1048576, cp), tail = [];
        for (let e; (e = res.next());) tail.push(Float64Array.from(e));
        // the full stream's events after the checkpoint (by tick order position): all events of full with (index in the unmasked stream) > i
        const all = await mc.midiCursor(file, null, rate, speed, 65535, 1048576), keep = []; let j = 0;
        for (let e; (e = all.next()); j++) if (j > i && (e[2] >= 240 || (mask & (1 << (e[2] & 15))))) keep.push(Float64Array.from(e));
        ok(keep.length === tail.length, `seed ${seed} cp ${i} rate ${rate}: tail length ${tail.length} vs ${keep.length}`);
        for (let k = 0; k < Math.min(keep.length, tail.length); k++) {
          if (!same(keep[k], tail[k], 9) || Math.abs(keep[k][9] - tail[k][9]) > 1) { ok(false, `seed ${seed} cp ${i} rate ${rate} speed ${speed}: event ${k} differs ${Array.from(keep[k]).join(',')} | ${Array.from(tail[k]).join(',')}`); break; }
          nTail++;
        }
        // tracker state: resume == full replay; emitted synthetic events -> fresh tracker == saved state (modulo stacked-voice cap 4)
        const fin = sx.SeekTracker(base.division); const b2 = await mc.midiCursor(file, null, 22050, 1, 65535, 1048576, cp); fin.resume(cp);
        const fullT = sx.SeekTracker(base.division), b3 = await mc.midiCursor(file, null, 22050, 1, 65535, 1048576);
        for (let e; (e = b2.next());) fin.event(e); for (let e; (e = b3.next());) fullT.event(e);
        {const A=fin.save(),B=fullT.save();for(let q=0;q<A.ch.length;q++)if(A.ch[q]!==B.ch[q]){assert.fail(`seed ${seed} cp ${i}: tracker resume != full replay: ch ${q/28|0} field ${q%28}: ${A.ch[q]} vs ${B.ch[q]}`);}if(JSON.stringify([...A.v,A.rst,A.ks])!==JSON.stringify([...B.v,B.rst,B.ks]))assert.fail(`seed ${seed} cp ${i}: tracker resume != full replay (voices/global)`);}
        const fresh = sx.SeekTracker(base.division); sx.emitSeekState(cp.st, e => fresh.event(e));
        const a = fresh.save(), b = cp.st; const cap = st => { const o = Array.from(st.v);  return o; };
        ok(JSON.stringify([...a.ch]) === JSON.stringify([...b.ch]) && JSON.stringify(cap(a)) === JSON.stringify(cap(b)) && a.rst === b.rst && a.ks === b.ks, `seed ${seed} cp ${i}: emit(state) != state ${(()=>{for(let q=0;q<a.ch.length;q++)if(a.ch[q]!==b.ch[q])return 'ch '+(q/28|0)+' field '+(q%28)+': '+a.ch[q]+' vs '+b.ch[q];return JSON.stringify(cap(a))===JSON.stringify(cap(b))?'rst/ks':'voices differ';})()}`);
      }
    }
  }
  console.log('cursor/tracker: checkpoints', nCp, 'tail events compared', nTail);
  // ---- render equivalence through the real worker 'load'/'chunk' messages -------------------------------------------------
  const font = fs.readFileSync(path.join(__dirname, 'assets/gm.sf2')), fontBuf = font.buffer.slice(font.byteOffset, font.byteOffset + font.length), wasm = embeddedWasm();
  let id = 0; const call = async (type, fields) => { const myId = ++id; msgs.length = 0; await handler({ data: { id: myId, type, ...fields } }); const m = msgs.find(x => x.id === myId && !x.progress); if (m?.error) throw Error(m.error); return m; };
  const options = Array.from({ length: 16 }, () => ({ pitch: 0, ratio: 100, volume: 100, bank: -1, program: 129, bass: 100, mid: 100, treble: 100, reverb: 0, chorus: 0, modulation: 0, mute: false }));
  let rendered = 0, worst = 0;
  const renderSeeds = +process.env.RENDER_SEEDS || 6;
  for (let seed = 101; seed < 101 + renderSeeds; seed++) {
    const buf = randomSmf(seed * 104729, { events: 700 }), file = memFile(buf), rate = 22050;
    const probe = await mc.midiCursor(file, null, rate, 1, 65535, 1048576), tr = sx.SeekTracker(probe.division); const cpsAll = []; let n = 0;
    for (let e; (e = probe.next()); n++) { tr.event(e); if (n % 400 === 399) cpsAll.push(tr.take(probe)); }
    const dur = probe.duration;
    for (const cp of cpsAll.slice(1, 4)) {
      const position = cp.secs + 0.5 * Math.min(1, Math.max(.01, dur - cp.secs));
      if (position >= dur) continue;
      const mk = seek => ({ rate, speed: 1, pitch: 0, mode: 'pcm', channels: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15], position, duration: dur, file, wasm, font: fontBuf, options, tuning: 'equal', reference: 440, autoTuning: false, mirror: false, stereo: false, seek, midiCacheBytes: 1048576 });
      const out = [];
      for (const seek of [null, cp]) {
        await call('load', mk(seek)); const parts = [];
        for (let k = 0; k < 3; k++) parts.push(Float64Array.from((await call('chunk', { length: 8192 })).result));
        out.push(parts);
      }
      let worstHere = 0, peak = 0; for (let k = 0; k < 3; k++) for (let q = 0; q < out[0][k].length; q++) { worstHere = Math.max(worstHere, Math.abs(out[0][k][q] - out[1][k][q])); peak = Math.max(peak, Math.abs(out[0][k][q])); }
      worst = Math.max(worst, worstHere); rendered++;
      if (worstHere > 1e-9 && process.env.DEBUG_CH) { for (let ch = 0; ch < 16; ch++) { const o2 = []; for (const seek of [null, cp]) { await call('load', { ...mk(seek), channels: [ch] }); o2.push(Float64Array.from((await call('chunk', { length: 8192 })).result)); } let w = 0; for (let q = 0; q < o2[0].length; q++) w = Math.max(w, Math.abs(o2[0][q] - o2[1][q])); if (w > 1e-9) console.log('  channel', ch, 'differs', w, 'state', JSON.stringify(Array.from(cp.st.ch.slice(ch * 28, ch * 28 + 28))), 'voices', JSON.stringify(Array.from(cp.st.v).filter((_, q) => (cp.st.v[q - (q % 4)] >> 7) === ch))); } }
      ok(worstHere <= 1e-9 || worstHere <= peak * 1e-6, `seed ${seed} position ${position.toFixed(2)}: render differs by ${worstHere} (peak ${peak})`);
    }
  }
  console.log('render: windows compared', rendered, 'max abs difference', worst);
  // ---- main-thread index (hmp-automated-midi-pcm.js): lookup, waiting, background run, disable -------------------------------
  require('./hmp-automated-midi-pcm.js'); const Idx = globalThis.HMPSeekIndex, mk = n => Array.from({ length: n }, (_, i) => ({ secs: i * 10, used: i * 32e6, tr: new Float64Array(4), st: {} }));
  { const ix = new Idx({ cps: mk(5), done: false }, { size: 160e6 });
    ok(ix.find(0) === null && ix.find(.04) === null && ix.find(10.04).secs === 0, 'find: safety margin before a checkpoint');
    ok(ix.find(10.06).secs === 10 && ix.find(25).secs === 20 && ix.find(1e9).secs === 40, 'find: nearest earlier checkpoint');
    ok(ix.covered === 40 && !ix.settled === false, 'covered / settled (not running => settled)');
    ix.running = true; let notes = [], resolved = false; const p = ix.ready(70, { note: m => notes.push(m) }).then(() => { resolved = true; });
    await new Promise(r => setTimeout(r, 5)); ok(!resolved && notes.length === 1 && /\d+%/.test(notes[0]), 'ready waits and shows a friendly progress note: ' + notes[0]);
    ix.add([{ secs: 50, used: 5 * 32e6, tr: new Float64Array(4), st: {} }]); await new Promise(r => setTimeout(r, 5)); ok(!resolved && notes.length >= 2, 'progress note updates');
    ix.add([{ secs: 80, used: 6 * 32e6, tr: new Float64Array(4), st: {} }]); await p; ok(resolved, 'ready resolves when the index reaches the position');
    const ac = new AbortController(); const q = ix.ready(1e6, { signal: ac.signal }); ac.abort(); let err = null; await q.catch(e => { err = e; }); ok(err && err.name === 'AbortError', 'ready is cancellable (newer seek)');
    const w = ix.ready(1e6); ix.running = false; ix.wake(); await w; ok(true, 'ready resolves when indexing stops');
    ix.disable(); ok(ix.find(1e6) === null && ix.settled, 'disable drops checkpoints');
  }
  { const ix = new Idx({ cps: mk(2), done: false }, { size: 64e6 }); let closed = false, alive = true;
    const client = { request: (type, f, onP) => new Promise(res => { ok(type === 'seekIndex' && f.resume.secs === 10, 'run resumes from the last checkpoint'); setTimeout(() => { onP({ progress: .6, seekCps: mk(4).slice(2) }); }, 2); setTimeout(() => res({ result: { seekCps: mk(5).slice(4), done: true, duration: 99 } }), 8); }), close() { closed = true; } };
    let done = null; await ix.run({ wasm: async () => new ArrayBuffer(1), makeClient: () => client, alive: () => alive, onDone: i => { done = i; } });
    ok(ix.done && ix.cps.length === 5 && ix.fraction === 1 && done === ix && closed && !ix.running, 'background run completes, stores the table, releases the worker');
    const iy = new Idx({ cps: [], done: false }, { size: 64e6 }); alive = false; const c2 = { request: (t, f, onP) => new Promise((_, rej) => { c2.rej = rej; setTimeout(() => onP({ progress: .1, seekCps: [] }), 2); }), close() { c2.rej(Error('closed')); } };
    await iy.run({ wasm: async () => 0, makeClient: () => c2, alive: () => alive }); ok(iy.cancelled && !iy.failed && !iy.running, 'run stops quietly when the song is replaced');
  }
  // ---- Notes counter source (Sheet mode of a file too big to engrave): the scan's note-on histogram must reproduce the exact played-note count ----
  // The page counts with hmpOnsetCum (index_dev.html): exact at bin edges, linear inside a bin. Compare with the exact count from the cursor.
  for (const seed of [11, 12, 13]) {
    const buf = randomSmf(seed * 31337, { events: 2500 }), file = memFile(buf), r = (await call('scan', { file, wasm: embeddedWasm(), prepareMev: false })).result;
    const cur = await mc.midiCursor(file, null, 22050, 1, 65535, 1048576), times = []; for (let e; (e = cur.next());) if ((e[2] >> 4) === 9 && e[4]) times.push(e[10]);
    const bins = r.onsetBins, rate = r.onsetRate, P = new Float64Array(bins.length + 1); for (let i = 0; i < bins.length; i++) P[i + 1] = P[i] + bins[i];
    const cum = x => { if (!(x > 0)) return 0; const n = P.length - 1, f = x * rate, i = Math.floor(f); return i >= n ? P[n] : P[i] + (P[i + 1] - P[i]) * (f - i); };
    ok(P[P.length - 1] === times.length && r.noteCount === times.length, `seed ${seed}: histogram total ${P[P.length - 1]} / noteCount ${r.noteCount} vs exact ${times.length}`);
    let worstEdge = 0, worstMid = 0;
    for (let i = 0; i <= bins.length; i++) { const x = i / rate, exact = times.filter(t => t < x - 1e-9).length; worstEdge = Math.max(worstEdge, Math.abs(cum(x) - exact)); if (i < bins.length) worstMid = Math.max(worstMid, Math.abs(cum(x + .5 / rate) - times.filter(t => t < x + .5 / rate).length) - bins[i] / 2); }
    ok(worstEdge <= 1e-6, `seed ${seed}: counter at bin edges is exact (worst ${worstEdge})`); ok(worstMid <= 1e-6, `seed ${seed}: counter inside a bin is within half the bin's notes`);
  }
  if (fs.existsSync(process.env.HMP_BIG_MIDI || '')) { // optional: the 144-hour test piece
    const big = fs.readFileSync(process.env.HMP_BIG_MIDI), f = memFile(big), r = (await call('scan', { file: f, wasm: embeddedWasm(), quick: false })).result;
    const tot = Array.from(r.onsetBins).reduce((a, b) => a + b, 0); ok(r.noteCount > 0 && tot === r.noteCount, `big piece: histogram total ${tot} == noteCount ${r.noteCount}`);
  }
  console.log(fails ? 'FAILED ' + fails : 'PASS'); process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
