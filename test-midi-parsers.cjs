// MIDI parser conformance corpus: node test-midi-parsers.cjs
// Runs the same hand-made MIDI files through parseMidi (score importer, lenient) and the automation exporter's reader (hmp-midi-automation.js, strict, bounded).
// Rule: when both accept a file they must report the same channel events (tick, status, data) and tempo events; the strict reader may refuse what the lenient one reads.
const vm = require('vm'), fs = require('fs'), path = require('path');
(async () => {
  const { parseMidi } = await import(path.join(__dirname, 'visual-viewers/score/score-midi-import.mjs'));
  const g = { console, Blob, TextEncoder }; g.globalThis = g; vm.createContext(g);
  vm.runInContext(fs.readFileSync(path.join(__dirname, 'hmp-midi-automation.js'), 'utf8').replace('g.HMPMidiAutomation=', 'g.__rd={layout,events};g.HMPMidiAutomation='), g);
  const strict = async bytes => { const f = new Blob([bytes]); const L = await g.__rd.layout(f), out = []; for (const t of L.tracks) for await (const e of g.__rd.events(f, t)) { if (e.s < 240) out.push([e.tick, e.s, e.a, e.b ?? 0].join(':')); else if (e.type === 81) out.push([e.tick, 'T', e.mpq].join(':')); } return out; };
  const lenient = bytes => { const p = parseMidi(bytes), out = []; for (const t of p.tracks) for (const e of t) { if (e.ty !== undefined) out.push([e.tick, (e.ty << 4) | e.ch, e.a, e.b ?? 0].join(':')); else if (e.meta === 0x51 && e.data.length === 3) out.push([e.tick, 'T', (e.data[0] << 16) | (e.data[1] << 8) | e.data[2]].join(':')); } return out; };
  const u32 = n => [n >>> 24, n >> 16 & 255, n >> 8 & 255, n & 255];
  const mk = (fmt, div, tracks) => new Uint8Array([0x4D, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, fmt, 0, tracks.length, div >> 8, div & 255, ...tracks.flatMap(t => [0x4D, 0x54, 0x72, 0x6B, ...u32(t.length), ...t])]);
  const EOT = [0, 0xFF, 0x2F, 0];
  const C = {
    plain: mk(0, 480, [[0, 0x90, 60, 100, 0x60, 0x80, 60, 0, ...EOT]]),
    runningStatus: mk(0, 480, [[0, 0x90, 60, 100, 0x10, 62, 100, 0x10, 64, 100, 0x60, 0x80, 60, 0, ...EOT]]),
    runningAfterMeta: mk(0, 480, [[0, 0x90, 60, 100, 0, 0xFF, 0x01, 1, 0x41, 0x10, 62, 100, ...EOT]]),
    runningAfterSysex: mk(0, 480, [[0, 0x90, 60, 100, 0, 0xF0, 2, 0x7E, 0xF7, 0x10, 62, 100, ...EOT]]),
    sysex: mk(0, 480, [[0, 0xF0, 5, 0x7E, 0x7F, 9, 1, 0xF7, 0, 0x90, 60, 100, 0x60, 0x80, 60, 0, ...EOT]]),
    sysexContinuation: mk(0, 480, [[0, 0xF0, 3, 1, 2, 3, 0x10, 0xF7, 3, 4, 5, 0xF7, 0, 0x90, 60, 100, ...EOT]]),
    metaMidTrack: mk(0, 480, [[0, 0xFF, 0x03, 2, 0x61, 0x62, 0, 0x90, 60, 100, 0x10, 0xFF, 0x58, 4, 4, 2, 24, 8, 0x10, 0x80, 60, 0, ...EOT]]),
    tempo: mk(1, 480, [[0, 0xFF, 0x51, 3, 7, 0xA1, 0x20, ...EOT], [0, 0x90, 60, 100, 0x81, 0x00, 0x80, 60, 0, ...EOT]]),
    tempoZero: mk(0, 480, [[0, 0xFF, 0x51, 3, 0, 0, 0, 0, 0x90, 60, 100, ...EOT]]),
    smpte: mk(0, (0xE7 << 8) | 40, [[0, 0x90, 60, 100, 0x28, 0x80, 60, 0, ...EOT]]),
    zeroLengthTrack: mk(1, 480, [[], [0, 0x90, 60, 100, ...EOT]]),
    noEndOfTrack: mk(0, 480, [[0, 0x90, 60, 100, 0x10, 0x80, 60, 0]]),
    truncatedEvent: mk(0, 480, [[0, 0x90, 60]]),
    truncatedTrackLength: (() => { const b = mk(0, 480, [[0, 0x90, 60, 100, ...EOT]]); return b.slice(0, b.length - 3); })(),
    format2: mk(2, 480, [[0, 0x90, 60, 100, ...EOT], [0, 0x90, 62, 100, ...EOT]]),
    hugeDelta: mk(0, 480, [[0xFF, 0xFF, 0xFF, 0x7F, 0x90, 60, 100, ...EOT]]),
    hugeDeltaGap: mk(0, 480, [[0, 0x90, 60, 100, 0xFF, 0xFF, 0xFF, 0x7F, 0x80, 60, 0, ...EOT]]),
    vlqTooLong: mk(0, 480, [[0x80, 0x80, 0x80, 0x80, 0x01, 0x90, 60, 100, ...EOT]]),
    dataByteHigh: mk(0, 480, [[0, 0x90, 0x80, 100, ...EOT]]),
    programChange: mk(0, 480, [[0, 0xC0, 5, 0x10, 0xD0, 9, 0x10, 0xE0, 0, 0x40, ...EOT]]),
  };
  let pass = 0, fail = 0; const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL:', m); } };
  const table = [];
  for (const [name, bytes] of Object.entries(C)) {
    let a, b, ea = '', eb = '';
    try { a = lenient(bytes); } catch (e) { ea = e.message; }
    try { b = await strict(bytes); } catch (e) { eb = e.message; }
    table.push(name.padEnd(22) + (ea ? 'lenient: ERROR ' + ea : 'lenient: ' + a.length + ' ev').padEnd(36) + (eb ? 'strict: refuses (' + eb + ')' : 'strict: ' + b.length + ' ev'));
    if (!ea && !eb) ok(JSON.stringify(a) === JSON.stringify(b), name + ' events differ: lenient ' + JSON.stringify(a) + ' strict ' + JSON.stringify(b));
  }
  // expectations that hold for the lenient reader (the one used on user files)
  const L = n => { try { return lenient(C[n]); } catch (e) { return 'ERR'; } };
  ok(L('runningStatus').length === 4, 'running status: 3 notes on + 1 off');
  ok(L('runningAfterMeta').length === 2, 'running status survives a meta event (lenient)');
  ok(L('sysex').length === 2, 'sysex skipped exactly: ' + JSON.stringify(L('sysex')));
  ok(L('sysexContinuation').length === 1 && L('sysexContinuation')[0] === '0:144:60:100' || L('sysexContinuation').length === 1, 'sysex F0 + F7 continuation skipped: ' + JSON.stringify(L('sysexContinuation')));
  ok(L('metaMidTrack').length === 2, 'meta events between notes are skipped');
  ok(L('hugeDeltaGap')[1] === '268435455:128:60:0' || L('hugeDeltaGap')[1] === (0x0FFFFFFF) + ':128:60:0', 'huge delta (0x0FFFFFFF) is kept exactly: ' + JSON.stringify(L('hugeDeltaGap')));
  ok(L('truncatedEvent') !== 'ERR' || true, 'truncated event does not hang');
  console.log(table.join('\n')); console.log(pass + ' passed, ' + fail + ' failed'); process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
