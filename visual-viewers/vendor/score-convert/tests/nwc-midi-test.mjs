// MIDI semantics of .nwctxt scores on a SYNTHETIC piece: our player (score-midi.mjs scoreToMidi, default playback) against the independent
// reference nwc-ref-midi.mjs (what NWC's MIDI export is documented / known to do; real NWC-app MIDI was not available, see NWC-COVERAGE.md).
// Run: node nwc-midi-test.mjs
globalThis.HMP_SCORE_DEBUG = false;
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { convertLines } from '../gpl/convert.js';
import { scoreToMidi } from '../../../score/score-midi.mjs';
import { refEvents, midiEvents } from './nwc-ref-midi.mjs';
const dir = path.dirname(fileURLToPath(import.meta.url));
let pass = 0, fail = 0;
const ok = (c, msg) => { if (c) pass++; else { fail++; console.log('FAIL:', msg); } };
const all = async g => { const a = []; for await (const l of g) a.push(l); return a; };
const text = fs.readFileSync(path.join(dir, 'nwc-midi.nwctxt'), 'utf8');
const hs = (await all(convertLines(new TextEncoder().encode(text), 'nwctxt'))).map(l => JSON.parse(l));
const hdr = hs[0], staves = hs.filter(o => o.staff !== undefined && o.v === undefined), measures = hs.filter(o => o.m !== undefined);
const ours = midiEvents(scoreToMidi(staves, measures, { hdr })), ref = refEvents(text);
const pick = (a, t) => a.filter(e => e[2] === t).map(e => e.slice(0, t === 'tempo' || t === 'prog' ? 4 : 5).join(','));
for (const t of ['on', 'off', 'prog', 'tempo']) ok(JSON.stringify(pick(ours, t)) === JSON.stringify(pick(ref, t)), 'MIDI ' + t + ' events equal the reference: first difference ' + (() => { const a = pick(ours, t), b = pick(ref, t); let i = 0; while (i < a.length && a[i] === b[i]) i++; return i + ' ours ' + a[i] + ' ref ' + b[i]; })());
const cc64 = a => a.filter(e => e[2] === 'cc' && e[3] === 64).map(e => e.slice(0, 5).join(','));
ok(JSON.stringify(cc64(ours)) === JSON.stringify(cc64(ref)) && cc64(ref).length === 2, 'sustain pedal down/up -> CC64 127/0');
// the semantics fixed for NWC files, one by one
ok(ours.filter(e => e[2] === 'on').every(e => e[1] === 2 || e[1] === 4), 'StaffProperties Channel (1-based) is the MIDI channel');
ok(pick(ours, 'tempo')[0].split(',')[3] === '68', 'dotted-eighth = 90 is 67.5 quarter notes per minute (rounded to 68)');
const v0 = ours.find(e => e[2] === 'on' && e[1] === 2);
ok(v0 && v0[4] === 75, 'a staff without a Dynamic starts at ITS table mf (DynVel entry 5)');
// staves run on their own clocks: pad / zero-length bars, a whole rest in 2/4, a partly tied chord, a clef with an octave sign
{
  const text2 = fs.readFileSync(path.join(dir, 'nwc-midi-2.nwctxt'), 'utf8');
  const h2 = (await all(convertLines(new TextEncoder().encode(text2), 'nwctxt'))).map(l => JSON.parse(l));
  const o2 = midiEvents(scoreToMidi(h2.filter(o => o.staff !== undefined && o.v === undefined), h2.filter(o => o.m !== undefined), { hdr: h2[0] })), r2 = refEvents(text2);
  for (const t of ['on', 'off']) ok(JSON.stringify(pick(o2, t)) === JSON.stringify(pick(r2, t)), 'staff clocks: ' + t + ' events equal the reference');
  ok(o2.find(e => e[2] === 'on' && e[1] === 0)[3] === 62, 'bass clef with Octave Up: position 0 sounds D4 once (not twice)');
  const b = o2.filter(e => e[2] === 'on' && e[1] === 1).map(e => e[0]);
  ok(b[3] === 2 * 1920 && b[2] === 1920, 'a bar without notes/rests has no length: the next bar of that staff follows at once (' + b.join(',') + ')');
  ok(o2.filter(e => e[2] === 'on' && e[1] === 2).map(e => e[0])[0] === 1920, 'a whole rest in 2/4 lasts the bar');
  const on0 = t => o2.filter(e => e[1] === 0 && e[2] === 'on' && e[0] === t).length;
  ok(on0(1920) === 2 && on0(2880) === 1, 'a tie on one head of a chord ties only that head (heads sounding: ' + on0(1920) + ' then ' + on0(2880) + ')');
}
console.log(`nwc midi: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
