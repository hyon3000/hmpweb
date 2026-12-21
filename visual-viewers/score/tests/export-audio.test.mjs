// Audio export of a score: node tests/export-audio.test.mjs  (uses a tiny deterministic test renderer that reads the MIDI notes; the real synth is the app's)
import * as M from '../score-model.mjs';
import { exportAudio, wavHeader, countInFrames } from '../score-export-audio.mjs';
let pass = 0, fail = 0; const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL:', m); } };
const staves = [M.defaultStaff(0, { name: 'P', clef: 'g' })], ms = [];
for (let i = 0; i < 2; i++) { const m = M.newMeasure(i, 1); m.ts = [4, 4]; m.ks = 0; m.tmp = 120; m.v[0][0] = ['C5', 'E5', 'G5', 'C6'].map(p => ({ k: 'n', p, d: 4 })); ms.push(m); }
const sc = M.normalizeScore({ hdr: M.defaultHeader(), staves, measures: ms });
const doc = { hdr: { ...sc.hdr, title: 'Aud' }, staves: sc.staves, count: sc.measures.length, read: async (a, b) => sc.measures.slice(a, b) };
// test synth: parses note-ons from the SMF and renders sines (deterministic), pushes 5000-frame chunks
const smfNotes = u8 => { const out = []; let i = 14; const be = (o, n) => { let v = 0; for (let k = 0; k < n; k++) v = v * 256 + u8[o + k]; return v; }; const div = be(12, 2); let tempo = 500000;
  while (i < u8.length) { if (String.fromCharCode(...u8.slice(i, i + 4)) !== 'MTrk') break; const len = be(i + 4, 4); let p = i + 8, t = 0, st = 0; const end = p + len; const on = {};
    while (p < end) { let d = 0, b; do { b = u8[p++]; d = d * 128 + (b & 127); } while (b & 128); t += d; let s = u8[p]; if (s & 128) { st = s; p++; } else s = st;
      if (s === 255) { const ty = u8[p++]; const l = u8[p++]; if (ty === 81 && !out.tempo) tempo = be(p, 3); p += l; } else if (s === 240 || s === 247) { const l = u8[p++]; p += l; } else { const hi = s & 240, a = u8[p++], v = (hi === 192 || hi === 208) ? 0 : u8[p++]; if (hi === 144 && v) on[a] = t; else if ((hi === 128 || (hi === 144 && !v)) && on[a] != null) { out.push({ n: a, t0: on[a] * tempo / 1e6 / div, t1: t * tempo / 1e6 / div }); delete on[a]; } } }
    i = end; } return out; };
const synth = { async renderPcm({ midi, rate, signal, onChunk }) { const notes = smfNotes(new Uint8Array(await midi.arrayBuffer())); const total = Math.ceil(Math.max(...notes.map(n => n.t1)) * rate);
  for (let f = 0; f < total; f += 5000) { signal?.throwIfAborted(); const n = Math.min(5000, total - f), c = new Float32Array(n * 2); for (let k = 0; k < n; k++) { const t = (f + k) / rate; let v = 0; for (const x of notes) if (t >= x.t0 && t < x.t1) v += 0.2 * Math.sin(2 * Math.PI * 440 * Math.pow(2, (x.n - 69) / 12) * t); c[2 * k] = v; c[2 * k + 1] = v; } await onChunk(c); } } };
const rd = async r => { const u = new Uint8Array(await r.blob.arrayBuffer()); return { u, dv: new DataView(u.buffer) }; };
const a = await exportAudio(doc, { rate: 44100, tail: 1 }, { renderer: synth });
ok(a.ok && a.blob, 'rendered: ' + JSON.stringify(a.notes) + (a.error || ''));
const { u, dv } = await rd(a);
ok(String.fromCharCode(...u.slice(0, 4)) === 'RIFF' && String.fromCharCode(...u.slice(8, 12)) === 'WAVE' && dv.getUint32(24, true) === 44100 && dv.getUint16(22, true) === 2 && dv.getUint16(34, true) === 16, 'WAV header fields');
const frames = dv.getUint32(40, true) / 4; ok(u.length === 44 + frames * 4 && dv.getUint32(4, true) === u.length - 8, 'sizes consistent');
ok(Math.abs(frames / 44100 - (4 + 1)) < 0.2, 'length = 2 bars at 120 bpm (4 s) + 1 s tail: ' + (frames / 44100).toFixed(3) + ' s');
let peak = 0, nz = 0; for (let i = 44; i + 1 < u.length; i += 2) { const v = Math.abs(dv.getInt16(i, true)); if (v > peak) peak = v; if (v > 100) nz++; }
ok(peak > 2000 && nz > 10000, 'not silent (peak ' + peak + ')');
let tailPeak = 0; for (let i = u.length - 44100 * 2; i + 1 < u.length; i += 2) tailPeak = Math.max(tailPeak, Math.abs(dv.getInt16(i, true))); ok(tailPeak < 50, 'the tail is silent');
const b = await exportAudio(doc, { rate: 44100, tail: 1 }, { renderer: synth }); const ub = (await rd(b)).u; ok(ub.length === u.length && ub.every((v, i) => v === u[i]), 'deterministic: identical bytes on a second run');
const n48 = await exportAudio(doc, { rate: 48000, tail: 0 }, { renderer: synth }); ok(new DataView(await n48.blob.arrayBuffer()).getUint32(24, true) === 48000, '48 kHz');
const ci = await exportAudio(doc, { countIn: true, tail: 0 }, { renderer: synth }); const fc = (await ci.blob.arrayBuffer()).byteLength; ok(Math.abs((fc - 44) / 4 / 44100 - 6) < 0.2, 'count-in adds one bar (2 s): ' + ((fc - 44) / 4 / 44100).toFixed(2));
const nm = await exportAudio(doc, { normalize: true, tail: 0 }, { renderer: synth }); const un = await rd(nm); let pk2 = 0; for (let i = 44; i + 1 < un.u.length; i += 2) pk2 = Math.max(pk2, Math.abs(un.dv.getInt16(i, true))); ok(pk2 > 28000 && pk2 <= 32767, 'normalised peak near -1 dB: ' + pk2);
const ac = new AbortController(); const prog = []; let aborted = false; try { await exportAudio(doc, {}, { renderer: synth, signal: ac.signal, onProgress: f => { prog.push(f); if (f > 0.3) ac.abort(); } }); } catch (e) { aborted = e.name === 'AbortError'; } ok(aborted && prog.length > 1, 'progress reported and cancel works');
const none = await exportAudio(doc, {}, {}); ok(!none.ok && none.unavailable && none.midi && /MIDI/.test(none.notes[0]), 'no synth: friendly MIDI fallback');
const bad = await exportAudio(doc, {}, { renderer: { renderPcm: async () => { throw new Error('boom'); } } }); ok(!bad.ok && bad.midi && !/boom/.test(bad.notes.join('')), 'synth failure: friendly message + MIDI');
const mp = await exportAudio(doc, { format: 'mp3', tail: 0 }, { renderer: synth }); ok(mp.ok && mp.name.endsWith('.wav') && /WAV file was made/.test(mp.notes[0]), 'mp3 without encoder falls back to WAV');
const mp2 = await exportAudio(doc, { format: 'mp3', tail: 0 }, { renderer: synth, encode: async blob => new Blob([new Uint8Array([1, 2, 3])]) }); ok(mp2.name.endsWith('.mp3') && mp2.blob.size === 3, 'mp3 through the app encoder');
// extra chunks beyond the plan must not hang the export (10 x 16384 extra frames)
const flood = { async renderPcm(a) { await synth.renderPcm(a); for (let k = 0; k < 12; k++) await a.onChunk(new Float32Array(16384 * 2)); } };
const fl = await Promise.race([exportAudio(doc, { tail: 0 }, { renderer: flood }), new Promise(r => setTimeout(() => r('HANG'), 8000))]); ok(fl !== 'HANG' && fl.ok, 'synth delivering extra chunks does not hang');
const ev = []; const wsink = { write: async () => { }, close: async () => ev.push('close'), abort: async () => ev.push('abort') }; const ac2 = new AbortController(); let ab2 = false; try { await exportAudio(doc, {}, { renderer: synth, sink: wsink, signal: ac2.signal, onProgress: f => { if (f > 0.3) ac2.abort(); } }); } catch (e) { ab2 = e.name === 'AbortError'; } ok(ab2 && ev.includes('abort') && !ev.includes('close'), 'cancel aborts the partial file writable');
ok(wavHeader(10, 44100).length === 44 && countInFrames({ ts: [3, 4], tmp: 60 }, 1000).total === 3000, 'helpers');
console.log(`${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
