// Audio export of a score: MIDI plan -> offline synth -> streamed 16-bit WAV (optionally MP3/OGG through the app's FFmpeg). MIT.
// The synth itself lives in the app (soundfont + PCM workers), so this file talks to it through a tiny renderer contract:
//     renderer.renderPcm({ midi: Blob, rate, signal, onChunk(Float32Array interleaved L,R) }) -> Promise<void>
// (globalThis.hmpMidiBridge.renderPcm is used when present). Chunks are consumed as they arrive, so memory does not grow with length;
// the WAV goes to a File System Access writable when the browser has one, otherwise into a list of small Blobs.
// No renderer? Nothing fails: the result says so, and carries the MIDI file so the dialog can offer "Export MIDI" instead.
import { scoreToMidiBlob } from './score-midi.mjs?v=220';
import { settings as pbSettings } from './score-playback-ext.mjs?v=220';

export const RATES = [44100, 48000];
export const defaultAudioOptions = () => ({ format: 'wav', rate: 44100, countIn: false, tail: 2, normalize: false, pbPrefs: false });
const clampN = (v, d, lo, hi) => { v = +v; return Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d; };
export function normalizeAudioOptions(o = {}) {
  const r = { ...defaultAudioOptions() }; r.format = ['wav', 'mp3', 'ogg'].includes(o.format) ? o.format : 'wav';
  r.rate = RATES.includes(+o.rate) ? +o.rate : 44100; r.countIn = !!o.countIn; r.tail = clampN(o.tail, 2, 0, 30); r.normalize = !!o.normalize; r.pbPrefs = !!o.pbPrefs; return r;
}
export function wavHeader(frames, rate, channels = 2) {
  const data = frames * channels * 2, b = new Uint8Array(44), d = new DataView(b.buffer), s = (p, t) => { for (let i = 0; i < t.length; i++) b[p + i] = t.charCodeAt(i); };
  if (!Number.isSafeInteger(data) || data + 36 > 0xffffffff) throw Object.assign(new Error('too long'), { friendly: true });
  s(0, 'RIFF'); d.setUint32(4, data + 36, true); s(8, 'WAVE'); s(12, 'fmt '); d.setUint32(16, 16, true); d.setUint16(20, 1, true); d.setUint16(22, channels, true); d.setUint32(24, rate, true);
  d.setUint32(28, rate * channels * 2, true); d.setUint16(32, channels * 2, true); d.setUint16(34, 16, true); s(36, 'data'); d.setUint32(40, data, true); return b;
}
// Output: File System Access when the caller passes a writable, else Blob parts folded every 4 MiB.
class BlobSink { constructor(type) { this.type = type; this.parts = []; this.cur = []; this.n = 0; } write(u8) { this.cur.push(u8); this.n += u8.length; if (this.n >= 4 << 20) { this.parts.push(new Blob(this.cur)); this.cur = []; this.n = 0; } } async close() { if (this.cur.length) this.parts.push(new Blob(this.cur)); return new Blob(this.parts, { type: this.type }); } async abort() { this.parts = []; this.cur = []; } }
class FileSink { constructor(w) { this.w = w; } async write(u8) { await this.w.write(u8); } async close() { await this.w.close(); return null; } async abort() { try { await this.w.abort(); } catch { /* gone */ } } }

// Count-in: one bar of clicks at the first tempo/time signature (accent on beat 1). Synthesised here: short decaying sine blips.
export function countInFrames(m0, rate) {
  const num = m0 && m0.ts ? m0.ts[0] : 4, den = m0 && m0.ts ? m0.ts[1] : 4, bpm = Math.max(20, Math.min(300, (m0 && m0.tmp) || 120)), beat = 60 / bpm * (4 / den);
  return { beats: num, beatFrames: Math.round(beat * rate), total: Math.round(beat * rate) * num };
}
function clickChunk(ci, from, n, rate, out) {
  for (let i = 0; i < n; i++) { const f = from + i, b = Math.floor(f / ci.beatFrames), t = (f - b * ci.beatFrames) / rate; if (t < 0.04) { const v = Math.sin(2 * Math.PI * (b % ci.beats === 0 ? 1600 : 1000) * t) * Math.exp(-t * 90) * 0.5; out[2 * i] = v; out[2 * i + 1] = v; } else { out[2 * i] = 0; out[2 * i + 1] = 0; } }
}
const toI16 = (src, gain, dst) => { for (let i = 0; i < src.length; i++) { const v = Math.max(-1, Math.min(1, src[i] * gain)); dst[i] = Math.round(v * (v < 0 ? 32768 : 32767)); } };

// Streams a frame source into a WAV: pull = async (frames) => Float32Array interleaved stereo (exactly frames long).
async function writeWav(sink, frames, rate, pull, gain, signal, onProgress) {
  await sink.write(wavHeader(frames, rate));
  const CH = 16384; const pcm = new Int16Array(CH * 2); const bytes = new Uint8Array(pcm.buffer);
  for (let done = 0; done < frames;) { signal?.throwIfAborted(); const n = Math.min(CH, frames - done), f = await pull(n); toI16(f, gain, pcm); await sink.write(bytes.slice(0, n * 4)); done += n; onProgress && onProgress(done / frames); }
}

// Turns the renderer's push (onChunk) into a pull. Chunks are consumed in order; a small queue holds at most a few chunks because the
// renderer is awaited (backpressure) before it produces the next one.
function pullFrom(renderer, midi, rate, signal) {
  let queue = [], q0 = 0, finished = false, err = null, wake = null, resume = null, draining = false;
  const notify = () => { if (wake) { wake(); wake = null; } };
  const task = renderer.renderPcm({ midi, rate, signal, onChunk: async c => { if (draining) return; queue.push(c); notify(); if (queue.length > 4) await new Promise(r => { resume = r; }); } }).then(() => { finished = true; notify(); }, e => { err = e; finished = true; notify(); });
  async function pull(n) {
    const out = new Float32Array(n * 2); let have = 0;
    while (have < n) {
      signal?.throwIfAborted(); if (err) throw err;
      if (!queue.length) { if (finished) break; await new Promise(r => { wake = r; }); continue; }
      const c = queue[0], avail = c.length / 2 - q0, take = Math.min(avail, n - have); out.set(c.subarray(q0 * 2, (q0 + take) * 2), have * 2); have += take; q0 += take;
      if (q0 * 2 >= c.length) { queue.shift(); q0 = 0; if (resume && queue.length <= 2) { resume(); resume = null; } }
    }
    return out; // anything missing at the end stays silent
  }
  return { pull, done: () => { draining = true; queue = []; if (resume) { resume(); resume = null; } return task; } };
}

// opts: normalizeAudioOptions input. run: { renderer, signal, onProgress(fraction, text), sink (FileSystemWritableFileStream), encode(blob, 'mp3'|'ogg') }
// Returns { ok, blob|null, name, seconds, notes, unavailable?, midi? }.
export async function exportAudio(doc, opts, run = {}) {
  const o = normalizeAudioOptions(opts), notes = [], signal = run.signal, base = String(doc.hdr.title || doc.title || 'score').replace(/[\\/:*?"<>|]+/g, '_').trim() || 'score';
  const renderer = run.renderer || (globalThis.hmpMidiBridge && typeof globalThis.hmpMidiBridge.renderPcm === 'function' ? globalThis.hmpMidiBridge : null);
  run.onProgress?.(0, 'Preparing the music…');
  const plan = await scoreToMidiBlob({ staves: doc.staves, hdr: doc.hdr, count: doc.count, read: doc.read, opts: { title: doc.title, repeats: true, signal, ...(o.pbPrefs ? { pbPrefs: true, pbSettings: { ...pbSettings(), countInExport: false } } : { pbOff: true }) } });   // fixed defaults unless the user ticked 'include my playback options' (the count-in is this dialog's own option)
  if (!renderer) return { ok: false, unavailable: true, midi: plan.blob, name: base + '.mid', notes: ['Audio export is not available in this browser view right now. You can export the music as a MIDI file instead.'] };
  const m0 = doc.count ? (await doc.read(0, 1))[0] : null, ci = o.countIn ? countInFrames(m0, o.rate) : { total: 0 };
  const body = Math.ceil(plan.seconds * o.rate), tail = Math.round(o.tail * o.rate), frames = ci.total + body + tail;
  if (!(frames > 0)) return { ok: false, notes: ['This score has no music to play yet.'] };
  if (frames * 4 + 44 > 0xffffffff) return { ok: false, notes: ['This score is too long for one WAV file. Try exporting a part of it.'] };
  const gainPass = async () => { // pass 1 for "normalise": same render, only the peak is kept
    let peak = 0; const src = pullFrom(renderer, plan.blob, o.rate, signal);
    for (let done = 0; done < body;) { const n = Math.min(16384, body - done), f = await src.pull(n); for (let i = 0; i < f.length; i++) { const a = Math.abs(f[i]); if (a > peak) peak = a; } done += n; run.onProgress?.(done / body * 0.4, 'Measuring the loudest part…'); }
    await src.done().catch(() => { }); return peak;
  };
  let gain = 1, pass = 0, sink = null;
  try {
    if (o.normalize) { const pk = await gainPass(); gain = pk > 1e-6 ? 0.891 / pk : 1; pass = 0.4; if (pk <= 1e-6) notes.push('The music is silent, so it could not be made louder.'); }
    const wantEnc = o.format !== 'wav' && typeof run.encode === 'function';
    if (o.format !== 'wav' && !wantEnc) notes.push('MP3 and OGG are not available here, so a WAV file was made instead.');
    sink = run.sink && !wantEnc ? new FileSink(run.sink) : new BlobSink('audio/wav');
    const src = pullFrom(renderer, plan.blob, o.rate, signal); let at = 0;
    const pull = async n => { const out = new Float32Array(n * 2); let have = 0;
      while (have < n) { const g = at + have; if (g < ci.total) { const k = Math.min(n - have, ci.total - g), tmp = new Float32Array(k * 2); clickChunk(ci, g, k, o.rate, tmp); out.set(tmp, have * 2); have += k; }
        else if (g < ci.total + body) { const k = Math.min(n - have, ci.total + body - g), f = await src.pull(k); out.set(f, have * 2); have += k; } else break; }
      at += n; return out; };
    await writeWav(sink, frames, o.rate, pull, gain, signal, p => run.onProgress?.(pass + p * (1 - pass), 'Rendering audio…'));
    await src.done().catch(() => { });
    let blob = await sink.close(), name = base + '.wav';
    if (wantEnc && blob) { run.onProgress?.(0.97, 'Making ' + o.format.toUpperCase() + '…'); try { blob = await run.encode(blob, o.format); name = base + '.' + o.format; } catch (e) { if (e && e.name === 'AbortError') throw e; notes.push('Could not make ' + o.format.toUpperCase() + ', so a WAV file was made instead.'); } }
    run.onProgress?.(1, 'Done'); return { ok: true, blob, name, seconds: frames / o.rate, frames, notes, gain };
  } catch (e) {
    if (e && e.name === 'AbortError') { try { await sink?.abort?.(); } catch { /* gone */ } throw e; }
    try { await sink?.abort?.(); } catch { /* gone */ }
    return { ok: false, midi: plan.blob, name: base + '.mid', notes: ['The audio could not be made. You can export the music as a MIDI file instead.'], error: String(e && e.message || e) };
  }
}
