const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const html = fs.readFileSync(process.env.HMP_TRANSCRIPTION_TEST_HTML ||
  require('node:path').join(__dirname, 'index_dev2.html'), 'utf8');
const functionAt = html.indexOf('function hmpQuantize');
const keyAt = html.lastIndexOf('"reverse-worker.js":"', functionAt);
assert.notEqual(functionAt, -1, 'embedded reverse worker contains quantizer');
assert.notEqual(keyAt, -1, 'quantizer belongs to embedded reverse-worker.js');
const valueStart = keyAt + '"reverse-worker.js":"'.length;
const nextWorker = /","[a-z0-9-]+\.js":"/g;
nextWorker.lastIndex = valueStart;
const next = nextWorker.exec(html);
assert.ok(next, 'reverse worker source has a following worker boundary');
const worker = Function('return "' + html.slice(valueStart, next.index) + '"')();
const qStart = worker.indexOf('function hmpQuantize');
const qEnd = worker.indexOf('\n\nfunction quantizeTranscription', qStart);
const eStart = worker.indexOf('function projectDetectedNotes', qEnd);
const eEnd = worker.indexOf('\nasync function transcribe', eStart);
assert.ok(qStart >= 0 && qEnd > qStart && eStart > qEnd && eEnd > eStart, 'extracts actual quantizer and MIDI encoder');

const capturedTracks = [];
const context = {
  clamp: (x, lo, hi) => Math.max(lo, Math.min(hi, x)),
  ascii: s => Array.from(String(s), c => c.charCodeAt(0) & 255),
  be: (n, size) => Array.from({ length: size }, (_, i) => Math.floor(n / 256 ** (size - i - 1)) & 255),
  vlq: n => [n & 127],
  track: events => { capturedTracks.push(events); return new Uint8Array(); }
};
vm.createContext(context);
vm.runInContext(worker.slice(qStart, qEnd) + '\n' + worker.slice(eStart, eEnd) + '\nglobalThis.api={hmpQuantize,encodeMidi};', context);
const { hmpQuantize, encodeMidi } = context.api;
const beats = Array.from({ length: 25 }, (_, i) => i * 0.5);
const quantize = notes => hmpQuantize(notes, { beats }, 5, { grid: 1 });
const note = (start, pitch, extra = {}) => ({ start, end: start + 0.12, pitch, program: 0, instrument: 'Test', velocity: 90, confidence: 0.8, ...extra });

// Same-pitch and cross-pitch reattacks within one snapped cell retain measured spacing.
const rapid = quantize([note(0.08, 60), note(0.17, 60), note(0.08, 67), note(0.17, 65)]);
const rapidOnsets = rapid.notes.filter(n => n.pitch === 60).sort((a, b) => a.start - b.start).map(n => n.ta);
assert.equal(rapidOnsets.length, 2);
const secondsPerTick = 0.5 / 480;
const restoredSeconds = (rapidOnsets[1] - rapidOnsets[0]) * secondsPerTick;
assert.ok(Math.abs(restoredSeconds - 0.09) < 0.015, 'same-pitch retrigger retains about 90 ms');
const crossPitch = rapid.notes.filter(n => n.pitch === 67 || n.pitch === 65).sort((a, b) => a.start - b.start);
assert.equal(crossPitch.length, 2);
assert.ok(Math.abs((crossPitch[1].ta - crossPitch[0].ta) * secondsPerTick - 0.09) < 0.015, 'different-pitch attacks retain about 90 ms');
capturedTracks.length = 0;
encodeMidi(rapid.notes, rapid);
const encodedOnsets = capturedTracks.flat().filter(e => Array.isArray(e) && e[2]?.[0] >> 4 === 9 && (e[2][1] === 60)).map(e => e[0]).sort((a, b) => a - b);
assert.equal(encodedOnsets.length, 2);
assert.ok(Math.abs((encodedOnsets[1] - encodedOnsets[0]) * secondsPerTick - 0.09) < 0.015, 'MIDI encoder retains restored 90 ms timing');

// A true collision still coalesces, and missing/zero velocity never encodes a silent note-on.
const collision = quantize([note(0.08, 64, { velocity: 0 }), note(0.081, 64, { velocity: undefined })]);
assert.equal(collision.notes.filter(n => n.pitch === 64).length, 1, 'same attack collision coalesces');
assert.ok(collision.notes.find(n => n.pitch === 64).velocity > 1, 'merged velocity uses confidence fallback rather than silence or near muting');
capturedTracks.length = 0;
encodeMidi([note(0, 67, { velocity: 0 })], null);
const encodedVelocities = capturedTracks.flat().filter(e => Array.isArray(e) && e[2]?.[0] >> 4 === 9).map(e => e[2][2]);
assert.ok(encodedVelocities.length && encodedVelocities.every(v => v >= 1 && v <= 127), 'encoder clamps zero note-on velocity into MIDI range');

// Simultaneous chord tones and a drum hit remain aligned; later distinct attacks are retained.
const ensemble = quantize([
  note(0.08, 60), note(0.08, 64),
  note(0.08, 36, { drum: true, program: 0 }),
  note(0.13, 62),
]);
const at = pitch => ensemble.notes.find(n => n.pitch === pitch).ta;
assert.equal(at(60), at(64), 'chord pitches keep a shared onset');
assert.equal(at(60), at(36), 'drum hit stays aligned with the chord attack');
assert.ok(at(62) > at(60), 'later melody attack is preserved');
{
  const attacks = [
    note(.021, 60, { end: .0212 }),
    note(.13, 67),
    note(.131, 67, { velocity: undefined }),
    note(.39, 69),
    note(1.74, 72),
  ];
  const delayedBeats = [.062, .562, 1.092, 1.552, 2.091, 2.582, 3.1];
  const timed = hmpQuantize(attacks, { beats: delayedBeats }, 4, { grid: 1 });
  capturedTracks.length = 0;
  encodeMidi(attacks, timed);
  const tempo = capturedTracks[0].filter(e => e[2][0] === 255 && e[2][1] === 81);
  function secondsAt(target) {
    let previous = 0, seconds = 0, micros = 500000;
    for (const [tick, , bytes] of tempo) {
      if (tick > target) break;
      seconds += (tick - previous) * micros / 480e6;
      previous = tick;
      micros = bytes[3] * 65536 + bytes[4] * 256 + bytes[5];
    }
    return seconds + (target - previous) * micros / 480e6;
  }
  const actual = capturedTracks.slice(1).flat().filter(e => e[2][0] >> 4 === 9);
  assert.equal(actual.length, 4, 'same-pitch duplicates within 15 ms collapse once');
  for (const [tick, , bytes] of actual) {
    const source = attacks.find(n => n.pitch === bytes[1]);
    assert.ok(Math.abs(secondsAt(tick) - source.start) < .001,
      'playback start has less than 1 ms error on the emitted tempo map');
  }
  const shortOn = actual.find(e => e[2][1] === 60);
  const shortOff = capturedTracks.slice(1).flat().find(e => e[2][0] >> 4 === 8 && e[2][1] === 60);
  assert.ok(shortOff[0] > shortOn[0], 'note shorter than one tick still has an audible start');
  capturedTracks.length = 0;
  const weakDuplicate = [note(.25, 71, { velocity: 0 }), note(.26, 71, { velocity: undefined })];
  encodeMidi(weakDuplicate, timed);
  assert.ok(capturedTracks.slice(1).flat().find(e => e[2][0] >> 4 === 9)[2][2] > 1,
    'merging missing and zero velocities uses confidence');
}
console.log('transcription quantizer/encoder regressions passed');
