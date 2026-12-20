/* HMP long-audio engine (worker). Sound of any length lives on disk (OPFS, RAM fallback), the document is a "piece table":
 * a list of {s: source id (0 = silence), o: offset in frames, n: frames}. Cut/copy/paste/delete/silence only change that list
 * (O(pieces), not O(samples)). Effects stream chunk by chunk from the document into a NEW small source file and swap one piece in,
 * so undo is just the previous piece list. Waveform = min/max pyramid (256 / 4096 / 65536 frames per bin) built while writing.
 * RAM use is constant (a few chunks); everything else is on disk. */
'use strict';
importScripts('hmp-v120-stretch.js', 'hmp-equation.js?v=203', 'hmp-eq-math.js?v=215', 'hmp-curve-eval.js?v=216', 'hmp-audio-dsp.js?v=216');
const D = self.HmpAudioDsp;
const P0 = 256, P1 = 4096, P2 = 65536, RC = 1 << 22;
let CHUNK = 1 << 20, UNDO_CAP = 2.5e9;
let backend = 'ram', rootDir = null, docDir = null, cancelFlag = false, nextId = 1;
const post = (o, t) => self.postMessage(o, t || []);
const sources = new Map();
const doc = { pieces: [], nch: 0, sr: 48000, frames: 0, name: '', keepIds: new Set() };
let undoStack = [], redoStack = [], clip = null, trimmed = false;
const friendly = m => /cancel/i.test(m) ? 'Cancelled. Nothing was changed.' : m;

// ------------------------------------------------------------------ storage
class RamFile {
  constructor() { this.chunks = []; this.size = 0; }
  write(u8, at) { let p = 0; while (p < u8.length) { const pos = at + p, ci = Math.floor(pos / RC), off = pos % RC; if (!this.chunks[ci]) this.chunks[ci] = new Uint8Array(RC); const k = Math.min(RC - off, u8.length - p); this.chunks[ci].set(u8.subarray(p, p + k), off); p += k; } this.size = Math.max(this.size, at + u8.length); }
  read(u8, at) { let p = 0; while (p < u8.length) { const pos = at + p, ci = Math.floor(pos / RC), off = pos % RC, k = Math.min(RC - off, u8.length - p), c = this.chunks[ci]; if (c) u8.set(c.subarray(off, off + k), p); else u8.fill(0, p, p + k); p += k; } return u8.length; }
  close() { this.chunks = []; }
}
class OpfsFile {
  constructor(h) { this.h = h; }
  write(u8, at) { this.h.write(u8, { at }); }
  read(u8, at) { return this.h.read(u8, { at }); }
  close() { try { this.h.close(); } catch { } }
}
async function initStore() {
  if (docDir || backend === 'ram' && rootDir === false) return;
  try {
    {
      const root = await navigator.storage.getDirectory(), base = await root.getDirectoryHandle('hmp-audio-long', { create: true });
      try { for await (const [name] of base.entries()) { const t = +/-(\d+)$/.exec(name)?.[1]; if (!t || Date.now() - t > 6 * 3600e3) await base.removeEntry(name, { recursive: true }).catch(() => { }); } } catch { }
      docDir = await base.getDirectoryHandle('doc-' + Math.random().toString(36).slice(2, 8) + '-' + Date.now(), { create: true });
      const probe = await docDir.getFileHandle('probe', { create: true }), h = await probe.createSyncAccessHandle(); h.write(new Uint8Array(4), { at: 0 }); h.close(); await docDir.removeEntry('probe');
      rootDir = base; backend = 'opfs';
      try { const est = await navigator.storage.estimate(); if (est.quota) UNDO_CAP = Math.max(3e8, Math.min(2.5e9, (est.quota - est.usage) * 0.4)); } catch { }
    }
  } catch (e) { backend = 'ram'; rootDir = false; docDir = null; }
}
async function newFile(name) {
  if (backend === 'opfs') { const fh = await docDir.getFileHandle(name, { create: true }), h = await fh.createSyncAccessHandle(); h.truncate(0); return { f: new OpfsFile(h), fh }; }
  return { f: new RamFile(), fh: null };
}

// ------------------------------------------------------------------ peak pyramid (Int16 min/max pairs per bin)
class Peaks {
  constructor(nch, expect) {
    this.nch = nch; const cap = [P0, P1, P2].map(b => Math.ceil((expect || 0) / b) + 4);
    this.lv = [0, 1, 2].map(l => { const a = []; for (let c = 0; c < nch; c++) a.push(new Int16Array(cap[l] * 2)); return { a, n: 0 }; });
    this.cnt0 = 0; this.cur = []; for (let c = 0; c < nch; c++) this.cur.push([1e9, -1e9]);
    this.acc1 = []; this.acc2 = []; for (let c = 0; c < nch; c++) { this.acc1.push([32767, -32768]); this.acc2.push([32767, -32768]); } this.k1 = 0; this.k2 = 0;
  }
  push(l, c, mn, mx) { const L = this.lv[l]; let arr = L.a[c]; if (L.n * 2 + 2 > arr.length) { const b = new Int16Array(arr.length * 2 + 8); b.set(arr); L.a[c] = arr = b; } arr[L.n * 2] = mn; arr[L.n * 2 + 1] = mx; }
  closeL0() {
    for (let c = 0; c < this.nch; c++) {
      const mn = Math.max(-32768, Math.floor(this.cur[c][0] * 32768)), mx = Math.min(32767, Math.ceil(this.cur[c][1] * 32768));
      this.push(0, c, mn, mx); const a = this.acc1[c]; if (mn < a[0]) a[0] = mn; if (mx > a[1]) a[1] = mx; this.cur[c][0] = 1e9; this.cur[c][1] = -1e9;
    }
    this.lv[0].n++; this.cnt0 = 0;
    if (++this.k1 === 16) { for (let c = 0; c < this.nch; c++) { const a = this.acc1[c]; this.push(1, c, a[0], a[1]); const b = this.acc2[c]; if (a[0] < b[0]) b[0] = a[0]; if (a[1] > b[1]) b[1] = a[1]; a[0] = 32767; a[1] = -32768; } this.lv[1].n++; this.k1 = 0;
      if (++this.k2 === 16) { for (let c = 0; c < this.nch; c++) { const b = this.acc2[c]; this.push(2, c, b[0], b[1]); b[0] = 32767; b[1] = -32768; } this.lv[2].n++; this.k2 = 0; } }
  }
  add(planar, n) {
    let i = 0;
    while (i < n) {
      const take = Math.min(P0 - this.cnt0, n - i);
      for (let c = 0; c < this.nch; c++) { const x = planar[c], cur = this.cur[c]; let lo = cur[0], hi = cur[1]; for (let j = i, e = i + take; j < e; j++) { const v = x[j]; if (v < lo) lo = v; if (v > hi) hi = v; } cur[0] = lo; cur[1] = hi; }
      this.cnt0 += take; i += take; if (this.cnt0 === P0) this.closeL0();
    }
  }
  finish() { // close partial bins so the end of the sound is visible
    if (this.cnt0 > 0) { this.closeL0(); }
    if (this.k1 > 0) { for (let c = 0; c < this.nch; c++) { const a = this.acc1[c]; this.push(1, c, a[0], a[1]); const b = this.acc2[c]; if (a[0] < b[0]) b[0] = a[0]; if (a[1] > b[1]) b[1] = a[1]; a[0] = 32767; a[1] = -32768; } this.lv[1].n++; this.k1 = 0; this.k2++; }
    if (this.k2 > 0) { for (let c = 0; c < this.nch; c++) { const b = this.acc2[c]; this.push(2, c, b[0], b[1]); } this.lv[2].n++; this.k2 = 0; }
  }
}

// ------------------------------------------------------------------ sources
async function newSource(nch, fmt, name, expect) {
  const id = nextId++, { f, fh } = await newFile('s' + id + '.raw'), src = { id, nch, fmt, bps: fmt === 'i16' ? 2 : 4, frames: 0, f, fh, name, pk: new Peaks(nch, expect), name2: 's' + id + '.raw', done: false };
  sources.set(id, src); return src;
}
function srcAppend(src, planar, n) { // planar Float32 channels -> storage
  const nc = src.nch, bytes = n * nc * src.bps, buf = new ArrayBuffer(bytes);
  if (src.fmt === 'f32') { const o = new Float32Array(buf); for (let c = 0; c < nc; c++) { const x = planar[c]; for (let i = 0; i < n; i++) o[i * nc + c] = x[i]; } }
  else { const o = new Int16Array(buf); for (let c = 0; c < nc; c++) { const x = planar[c]; for (let i = 0; i < n; i++) { const v = Math.round(x[i] * 32768); o[i * nc + c] = v > 32767 ? 32767 : v < -32768 ? -32768 : v; } } }
  src.f.write(new Uint8Array(buf), src.frames * nc * src.bps); src.pk.add(planar, n); src.frames += n;
}
function srcAppendRaw(src, u8, planar, n) { // bytes already in the storage format (int16 interleaved or float32 interleaved)
  src.f.write(u8, src.frames * src.nch * src.bps); src.pk.add(planar, n); src.frames += n;
}
let scratch = new ArrayBuffer(0);
function srcRead(src, f0, cnt, out, outOff) {
  const nc = src.nch, bytes = cnt * nc * src.bps; if (scratch.byteLength < bytes) scratch = new ArrayBuffer(Math.max(bytes, 1 << 20));
  const u8 = new Uint8Array(scratch, 0, bytes); src.f.read(u8, f0 * nc * src.bps);
  if (src.fmt === 'f32') { const v = new Float32Array(scratch, 0, cnt * nc); for (let c = 0; c < nc; c++) { const o = out[c]; for (let i = 0; i < cnt; i++) o[outOff + i] = v[i * nc + c]; } }
  else { const v = new Int16Array(scratch, 0, cnt * nc); for (let c = 0; c < nc; c++) { const o = out[c]; for (let i = 0; i < cnt; i++) o[outOff + i] = v[i * nc + c] / 32768; } }
}
async function dropSource(id) { const s = sources.get(id); if (!s) return; sources.delete(id); s.f.close(); if (s.fh && docDir) { try { await docDir.removeEntry(s.name2); } catch { } } }
const srcBytes = s => s.frames * s.nch * s.bps;

// ------------------------------------------------------------------ piece table
const total = ps => ps.reduce((s, p) => s + p.n, 0);
function splitAt(ps, pos) { // make a piece boundary at pos; returns index of the piece that starts at pos
  let at = 0;
  for (let i = 0; i < ps.length; i++) {
    const p = ps[i];
    if (pos === at) return i;
    if (pos < at + p.n) { const k = pos - at; ps.splice(i, 1, { s: p.s, o: p.o, n: k }, { s: p.s, o: p.s ? p.o + k : 0, n: p.n - k }); return i + 1; }
    at += p.n;
  }
  return ps.length;
}
function slicePieces(ps, a, b) { const t = ps.map(p => ({ ...p })), i = splitAt(t, a), j = splitAt(t, b); return t.slice(i, j); }
function merged(ps) { const o = []; for (const p of ps) { if (p.n <= 0) continue; const l = o[o.length - 1]; if (l && l.s === p.s && (p.s === 0 || l.o + l.n === p.o)) l.n += p.n; else o.push({ ...p }); } return o; }
function replacePieces(ps, a, b, add) { const t = ps.map(p => ({ ...p })), i = splitAt(t, a), j = splitAt(t, b); t.splice(i, j - i, ...add.map(p => ({ ...p }))); return merged(t); }

async function docRead(a, n, ps) {
  ps = ps || doc.pieces; const out = []; for (let c = 0; c < doc.nch; c++) out.push(new Float32Array(n));
  let at = 0; const end = a + n;
  for (const p of ps) {
    const pa = at, pb = at + p.n; at = pb; if (pb <= a) continue; if (pa >= end) break;
    const lo = Math.max(a, pa), hi = Math.min(end, pb); if (!p.s) continue;
    const s = sources.get(p.s); if (!s) throw new Error('A piece of the sound is no longer available.');
    for (let q = lo; q < hi;) { const k = Math.min(hi - q, 1 << 21); srcRead(s, p.o + (q - pa), k, out, q - a); q += k; }
  }
  return out;
}

// ------------------------------------------------------------------ history
function liveSources() { const set = new Set(); const add = ps => ps.forEach(p => p.s && set.add(p.s)); add(doc.pieces); undoStack.forEach(u => add(u.pieces)); redoStack.forEach(u => add(u.pieces)); if (clip) add(clip.pieces); return set; }
async function gc() {
  const live = liveSources(); for (const id of [...sources.keys()]) if (!live.has(id)) await dropSource(id);
  let derived = 0; for (const id of live) if (!doc.keepIds.has(id) && sources.has(id)) derived += srcBytes(sources.get(id));
  while (derived > UNDO_CAP && undoStack.length) { undoStack.shift(); trimmed = true; const l2 = liveSources(); for (const id of [...sources.keys()]) if (!l2.has(id)) await dropSource(id); derived = 0; for (const id of l2) if (!doc.keepIds.has(id) && sources.has(id)) derived += srcBytes(sources.get(id)); }
  return derived;
}
async function commit(label, pieces, extra) {
  undoStack.push({ label, pieces: doc.pieces }); redoStack = []; doc.pieces = merged(pieces); doc.frames = total(doc.pieces);
  const derived = await gc(); const t = trimmed; trimmed = false;
  return { frames: doc.frames, canUndo: undoStack.length > 0, canRedo: false, undoN: undoStack.length, trimmed: t, derivedBytes: derived, ...extra };
}
const sizes = () => ({ frames: doc.frames, canUndo: undoStack.length > 0, canRedo: redoStack.length > 0, undoN: undoStack.length, redoN: redoStack.length });

// ------------------------------------------------------------------ import WAV
async function readBytes(file, p, n) { return new Uint8Array(await file.slice(p, p + n).arrayBuffer()); }
async function opOpen(m) {
  await initStore();
  const file = m.file; let head = await readBytes(file, 0, 12); const dv0 = new DataView(head.buffer), tag = s => String.fromCharCode(...s);
  if (tag(head.subarray(0, 4)) !== 'RIFF' && tag(head.subarray(0, 4)) !== 'RF64' || tag(head.subarray(8, 12)) !== 'WAVE') throw new Error('NOT_WAV');
  let p = 12, fmt = null, dataAt = -1, dataLen = 0, ds64Data = -1; const metaChunks = [];
  while (p + 8 <= file.size) {
    const h = await readBytes(file, p, 8), id = tag(h.subarray(0, 4)); let sz = new DataView(h.buffer).getUint32(4, true);
    if (id === 'fmt ') { const b = await readBytes(file, p + 8, Math.min(sz, 40)), v = new DataView(b.buffer); let code = v.getUint16(0, true); if (code === 0xFFFE && b.length >= 26) code = v.getUint16(24, true); fmt = { code, nch: v.getUint16(2, true), sr: v.getUint32(4, true), bits: v.getUint16(14, true) }; }
    else if (id === 'ds64' && sz >= 28) { const b = await readBytes(file, p + 8, 28); ds64Data = Number(new DataView(b.buffer).getBigUint64(8, true)); }
    else if (id === 'data') { dataAt = p + 8; if (sz === 0xFFFFFFFF) sz = ds64Data >= 0 ? ds64Data : file.size - (p + 8); if (p + 8 + sz > file.size) sz = file.size - (p + 8); dataLen = sz; }
    else if ((id === 'cue ' || id === 'LIST' || id === 'smpl') && sz < 4e6) metaChunks.push({ id, data: await readBytes(file, p + 8, sz) });
    p += 8 + sz + (sz & 1);
  }
  if (!fmt || dataAt < 0) throw new Error('NOT_WAV');
  const { code, nch, bits } = fmt, ok = (code === 1 && [8, 16, 24, 32].includes(bits)) || (code === 3 && [32, 64].includes(bits));
  if (!ok || nch < 1 || nch > 8) throw new Error('UNSUPPORTED');
  const bpf = nch * bits / 8, frames = Math.floor(dataLen / bpf), direct = code === 1 && bits === 16 || code === 3 && bits === 32;
  await closeDoc();
  const src = await newSource(nch, bits === 16 && code === 1 ? 'i16' : 'f32', file.name, frames);
  doc.nch = nch; doc.sr = fmt.sr; doc.name = (file.name || 'audio').replace(/\.[^.]+$/, ''); doc.keepIds = new Set([src.id]); doc.pieces = []; doc.frames = 0; undoStack = []; redoStack = []; clip = null;
  const meta = D.parseWavMeta(metaChunks); cancelFlag = false;
  post({ type: 'opening', id: m.id, nch, sr: fmt.sr, frames, name: doc.name, bits, markers: meta.markers, regions: meta.regions, loop: meta.loop });
  let lastPost = 0;
  for (let f0 = 0; f0 < frames; f0 += CHUNK) {
    if (cancelFlag) { await closeDoc(); throw new Error('Cancelled'); }
    const n = Math.min(CHUNK, frames - f0), u8 = await readBytes(file, dataAt + f0 * bpf, n * bpf), planar = []; for (let c = 0; c < nch; c++) planar.push(new Float32Array(n));
    const dv = new DataView(u8.buffer);
    if (code === 1 && bits === 16) { const v = new Int16Array(u8.buffer, 0, n * nch); for (let c = 0; c < nch; c++) { const o = planar[c]; for (let i = 0; i < n; i++) o[i] = v[i * nch + c] / 32768; } srcAppendRaw(src, u8, planar, n); }
    else {
      for (let c = 0; c < nch; c++) { const o = planar[c];
        for (let i = 0; i < n; i++) { const q = (i * nch + c) * bits / 8; o[i] = code === 3 ? (bits === 32 ? dv.getFloat32(q, true) : dv.getFloat64(q, true)) : bits === 8 ? (u8[q] - 128) / 128 : bits === 24 ? (((u8[q + 2] << 24) | (u8[q + 1] << 16) | (u8[q] << 8)) >> 8) / 8388608 : dv.getInt32(q, true) / 2147483648; } }
      if (direct) srcAppendRaw(src, u8, planar, n); else srcAppend(src, planar, n);
    }
    doc.pieces = [{ s: src.id, o: 0, n: src.frames }]; doc.frames = src.frames;
    if (Date.now() - lastPost > 150) { lastPost = Date.now(); post({ type: 'progress', id: m.id, f: (f0 + n) / frames, phase: 'Reading', frames: doc.frames }); }
    await new Promise(r => setTimeout(r, 0));
  }
  src.pk.finish(); src.done = true; doc.pieces = frames ? [{ s: src.id, o: 0, n: frames }] : []; doc.frames = frames;
  return { nch, sr: fmt.sr, frames, name: doc.name, bits, markers: meta.markers, regions: meta.regions, loop: meta.loop, backend };
}
// ------------------------------------------------------------------ streaming import (decoded audio of any format arrives over a MessagePort)
// The page starts an FFmpeg worker that decodes mp3/flac/ogg/opus/m4a/aac/wma/aiff/video soundtracks in ONE run and posts f32le blocks to
// this port; every block is appended to a new source file (peaks are built on the fly). Nothing is kept in memory except one block.
let streamSt = null;
async function opStreamBegin(m) {
  await initStore(); await closeDoc();
  if (m.direct && backend === 'opfs') { // FFmpeg writes the raw file itself (sync handle in its own worker); we adopt it in streamEnd
    const id = nextId++, name2 = 's' + id + '.raw', fh = await docDir.getFileHandle(name2, { create: true });
    const nch = Math.max(1, Math.min(8, m.nch | 0));
    doc.nch = nch; doc.sr = m.sr | 0 || 48000; doc.name = (m.name || 'audio').replace(/\.[^.]+$/, ''); doc.pieces = []; doc.frames = 0; undoStack = []; redoStack = []; clip = null; cancelFlag = false;
    streamSt = { direct: true, id: m.id, sid: id, fh, name2, nch, fmt: m.fmt === 'i16' ? 'i16' : 'f32', name: m.name || 'audio', expect: m.expect || 0, finished: false, waiters: [] };
    return { handle: fh };
  }
  const nch = Math.max(1, Math.min(8, m.nch | 0)), src = await newSource(nch, m.fmt === 'i16' ? 'i16' : 'f32', m.name || 'audio', m.expect || 0);
  doc.nch = nch; doc.sr = m.sr | 0 || 48000; doc.name = (m.name || 'audio').replace(/\.[^.]+$/, ''); doc.keepIds = new Set([src.id]); doc.pieces = []; doc.frames = 0; undoStack = []; redoStack = []; clip = null; cancelFlag = false;
  const st = streamSt = { src, nch, id: m.id, expect: Math.max(1, m.expect || 1), finished: false, error: null, lastPost: 0, waiters: [] };
  st.done = new Promise((res, rej) => { st.res = res; st.rej = rej; }); st.done.catch(() => { });
  m.port.onmessage = e => {
    const d = e.data; if (st !== streamSt || st.finished) return;
    try {
      if (cancelFlag) throw new Error('Cancelled');
      if (d.pcm) {
        const n = d.pcm.byteLength / (4 * nch) | 0, v = new Float32Array(d.pcm, 0, n * nch), planar = []; for (let c = 0; c < nch; c++) planar.push(new Float32Array(n));
        for (let c = 0; c < nch; c++) { const o = planar[c]; for (let i = 0, k = c; i < n; i++, k += nch) { const x = v[k]; o[i] = x !== x ? 0 : x > 1 ? 1 : x < -1 ? -1 : x; } }
        srcAppend(src, planar, n); doc.pieces = [{ s: src.id, o: 0, n: src.frames }]; doc.frames = src.frames;
        const now = Date.now(); if (now - st.lastPost > 200) { st.lastPost = now; post({ type: 'progress', id: m.id, f: Math.min(1, src.frames / st.expect), phase: 'Decoding', frames: src.frames }); }
      } else if (d.done) { st.finished = true; src.pk.finish(); src.done = true; doc.pieces = src.frames ? [{ s: src.id, o: 0, n: src.frames }] : []; doc.frames = src.frames; st.res(src.frames); }
      else if (d.error) throw new Error(d.error);
    } catch (err) { st.finished = true; st.error = err; st.rej(err); }
  };
  return {};
}
async function adoptDirect(st, m) {
  const h = await st.fh.createSyncAccessHandle(), bps = st.fmt === 'i16' ? 2 : 4, frames = Math.floor(h.getSize() / (bps * st.nch));
  const src = { id: st.sid, nch: st.nch, fmt: st.fmt, bps, frames: 0, f: new OpfsFile(h), fh: st.fh, name: st.name, pk: new Peaks(st.nch, frames), name2: st.name2, done: false };
  sources.set(src.id, src); doc.keepIds = new Set([src.id]); cancelFlag = false;
  try {
    const CH = 1 << 19; let last = 0;
    for (let f0 = 0; f0 < frames; f0 += CH) { // build the waveform pyramid from the file (read-only pass)
      if (cancelFlag) throw new Error('Cancelled');
      const n = Math.min(CH, frames - f0), planar = []; for (let c = 0; c < st.nch; c++) planar.push(new Float32Array(n)); srcRead(src, f0, n, planar, 0);
      if (st.fmt === 'f32') for (const x of planar) for (let i = 0; i < n; i++) { const v = x[i]; if (v !== v) x[i] = 0; }
      src.pk.add(planar, n); src.frames = f0 + n;
      if (Date.now() - last > 200) { last = Date.now(); post({ type: 'progress', id: m.id, f: src.frames / Math.max(1, frames), phase: 'Preparing the waveform', frames: src.frames }); await new Promise(r => setTimeout(r, 0)); }
    }
  } catch (e) { await dropSource(src.id); throw e; }
  src.pk.finish(); src.done = true; doc.pieces = frames ? [{ s: src.id, o: 0, n: frames }] : []; doc.frames = frames;
  return frames;
}
async function opStreamEnd(m) {
  const st = streamSt; if (!st) throw new Error('Nothing is being opened.');
  if (st.direct) {
    try { const frames = await adoptDirect(st, m); streamSt = null; if (!frames) { await closeDoc(); throw new Error('NO_AUDIO'); } return { nch: st.nch, sr: doc.sr, frames, name: doc.name, bits: 32, markers: [], regions: [], loop: null, backend }; }
    catch (e) { streamSt = null; await closeDoc(); try { await docDir.removeEntry(st.name2); } catch { } throw e; }
  }
  try { await st.done; }
  catch (e) { streamSt = null; await closeDoc(); throw e; }
  streamSt = null; const frames = st.src.frames; if (!frames) { await closeDoc(); throw new Error('NO_AUDIO'); }
  return { nch: st.nch, sr: doc.sr, frames, name: doc.name, bits: 32, markers: [], regions: [], loop: null, backend };
}
function opStreamAbort() { if (streamSt && streamSt.direct) { const st = streamSt; streamSt = null; if (docDir) docDir.removeEntry(st.name2).catch(() => { }); return {}; } if (streamSt && !streamSt.finished) { streamSt.finished = true; streamSt.error = new Error('Cancelled'); streamSt.rej(streamSt.error); } return {}; }
async function closeDoc() { for (const id of [...sources.keys()]) await dropSource(id); doc.pieces = []; doc.frames = 0; undoStack = []; redoStack = []; clip = null; }

// ------------------------------------------------------------------ peaks for drawing
async function opPeaks(m) {
  const { a, b, px } = m, nc = doc.nch, spp = (b - a) / px, mn = [], mx = [];
  for (let c = 0; c < nc; c++) { mn.push(new Float32Array(px).fill(0)); mx.push(new Float32Array(px).fill(0)); }
  if (spp < P0) {
    const n = Math.max(0, Math.min(b, doc.frames) - a), d = await docRead(a, n);
    for (let c = 0; c < nc; c++) for (let col = 0; col < px; col++) { const i0 = Math.floor(col * spp), i1 = Math.min(n, Math.max(i0 + 1, Math.floor((col + 1) * spp))); let lo = 1e9, hi = -1e9; for (let i = i0; i < i1; i++) { const v = d[c][i]; if (v < lo) lo = v; if (v > hi) hi = v; } if (lo <= hi) { mn[c][col] = lo; mx[c][col] = hi; } }
  } else {
    const lvl = spp >= P2 ? 2 : spp >= P1 ? 1 : 0, bin = [P0, P1, P2][lvl], seen = new Uint8Array(px); let at = 0;
    for (const p of doc.pieces) {
      const pa = at, pb = at + p.n; at = pb; if (pb <= a) continue; if (pa >= b) break;
      const lo = Math.max(a, pa), hi = Math.min(b, pb), c0 = Math.max(0, Math.floor((lo - a) / spp)), c1 = Math.min(px - 1, Math.floor((hi - 1 - a) / spp)), s = p.s ? sources.get(p.s) : null;
      for (let col = c0; col <= c1; col++) {
        const ds = Math.max(lo, a + col * spp), de = Math.min(hi, a + (col + 1) * spp); if (de <= ds) continue;
        if (!s) { for (let c = 0; c < nc; c++) { if (!seen[col]) { mn[c][col] = 0; mx[c][col] = 0; } else { if (mn[c][col] > 0) mn[c][col] = 0; if (mx[c][col] < 0) mx[c][col] = 0; } } seen[col] = 1; continue; }
        const so = p.o + (ds - pa), se = p.o + (de - pa), b0 = Math.floor(so / bin), b1 = Math.min(s.pk.lv[lvl].n, Math.max(b0 + 1, Math.ceil(se / bin)));
        for (let c = 0; c < nc; c++) { const arr = s.pk.lv[lvl].a[c]; let lo2 = 32767, hi2 = -32768; for (let k = b0; k < b1; k++) { if (arr[2 * k] < lo2) lo2 = arr[2 * k]; if (arr[2 * k + 1] > hi2) hi2 = arr[2 * k + 1]; }
          if (lo2 <= hi2) { const l = lo2 / 32768, h = hi2 / 32768; if (!seen[col]) { mn[c][col] = l; mx[c][col] = h; } else { if (l < mn[c][col]) mn[c][col] = l; if (h > mx[c][col]) mx[c][col] = h; } } }
        seen[col] = 1;
      }
    }
  }
  return { mn, mx, spp };
}

// ------------------------------------------------------------------ structural edits
async function opEdit(m) {
  const { op } = m; let a = Math.max(0, Math.min(doc.frames, m.a | 0)), b = Math.max(a, Math.min(doc.frames, m.b == null ? m.a : m.b | 0));
  if (op === 'copy') { clip = { pieces: slicePieces(doc.pieces, a, b), frames: b - a, fromMix: false }; clip.pieces = merged(clip.pieces); return { ...sizes(), clipFrames: clip.frames }; }
  if (op === 'noop') return await commit('Markers', doc.pieces.map(p => ({ ...p })), {}); // history step without audio change (marker edits are undoable too)
  if (op === 'delete') { const r = await commit('Delete', replacePieces(doc.pieces, a, b, []), { edit: { at: a, removed: b - a, added: 0 } }); return r; }
  if (op === 'cut') { clip = { pieces: merged(slicePieces(doc.pieces, a, b)), frames: b - a }; return await commit('Cut', replacePieces(doc.pieces, a, b, []), { edit: { at: a, removed: b - a, added: 0 }, clipFrames: clip.frames }); }
  if (op === 'crop') { return await commit('Keep selection', slicePieces(doc.pieces, a, b), { edit: { crop: [a, b] } }); }
  if (op === 'silence') { return await commit('Silence', replacePieces(doc.pieces, a, b, [{ s: 0, o: 0, n: b - a }]), { edit: { at: a, removed: 0, added: 0 } }); }
  if (op === 'insertSilence') { const n = Math.max(1, m.n | 0); return await commit('Insert silence', replacePieces(doc.pieces, a, b, [{ s: 0, o: 0, n }]), { edit: { at: a, removed: b - a, added: n } }); }
  if (op === 'paste') { if (!clip || !clip.frames) throw new Error('Copy something first.'); return await commit('Paste', replacePieces(doc.pieces, a, b, clip.pieces), { edit: { at: a, removed: b - a, added: clip.frames } }); }
  if (op === 'duplicate') { const pc = slicePieces(doc.pieces, a, b); return await commit('Duplicate', replacePieces(doc.pieces, b, b, pc), { edit: { at: b, removed: 0, added: b - a } }); }
  throw new Error('Unknown edit.');
}
async function opUndo(redo) {
  const from = redo ? redoStack : undoStack, to = redo ? undoStack : redoStack, e = from.pop(); if (!e) return sizes();
  to.push({ label: e.label, pieces: doc.pieces }); doc.pieces = e.pieces; doc.frames = total(doc.pieces); await gc(); return { ...sizes(), label: e.label };
}

// ------------------------------------------------------------------ effects (streaming)
// kind 0: sample-by-sample, no context. kind 1: needs warm-up audio before each chunk (filters, dynamics, FFT effects).
const STREAM = { amplify: 0, invert: 0, fadeIn: 0, fadeOut: 0, envelope: 0, pan: 0, swap: 0, stereoWidth: 0, filter: 1, eq: 1, geq: 1, peq: 1, hum: 1, compressor: 1, multiband: 1, limiter: 1, gate: 1, noiseReduce: 1, declip: 1, declick: 1, distortion: 0, spectralEdit: 1 };
const STATEFUL = new Set(['expr', 'duck', 'echo', 'reverb', 'chorus', 'flanger', 'vibrato', 'tremolo', 'phaser', 'wah']); // run chunk by chunk with the filter/delay state carried over (ctx.carry)
const SPECIAL = ['normalize', 'dc', 'reverse', 'toMono', 'toStereo', 'resample'];
const chunkFor = sr => { const g = (a, b) => b ? g(b, a % b) : a, unit = Math.round(sr) / g(Math.round(sr), 48000); return unit * Math.max(1, Math.floor(CHUNK / unit)); };
function checkCancel() { if (cancelFlag) throw new Error('Cancelled'); }
let lastPostT = 0;
function prog(id, f, phase) { const now = Date.now(); if (now - lastPostT > 120) { lastPostT = now; post({ type: 'progress', id, f, phase }); } }

async function streamInto(a, b, id, fn, phase, outNch) { // fn(planarChunk, posInRange) -> planar result chunk (same frames)
  const out = await newSource(outNch || doc.nch, 'f32', 'effect', b - a), CH = chunkFor(doc.sr);
  try {
    for (let pos = a; pos < b; pos += CH) {
      checkCancel(); const n = Math.min(CH, b - pos), d = await docRead(pos, n), r = await fn(d, pos - a, n); srcAppend(out, r, n);
      prog(id, (pos - a + n) / (b - a), phase); await new Promise(r2 => setTimeout(r2, 0));
    }
  } catch (e) { await dropSource(out.id); throw e; }
  out.pk.finish(); out.done = true; return out;
}
async function opEffect(m) {
  const id = m.effect, a = Math.max(0, m.a | 0), b = Math.min(doc.frames, m.b == null ? doc.frames : m.b | 0), sr = doc.sr, nch = doc.nch; cancelFlag = false;
  if (b - a < 2) throw new Error('Select some sound first.');
  if (m.chunk) CHUNK = m.chunk | 0 || CHUNK;
  const fx = D.EFFECTS[id]; if (!fx) throw new Error('Unknown effect.');
  const p = Object.assign(D.defaultsOf(id), m.params || {}), N = b - a;
  const swapIn = (out, label, extra) => commit(label, replacePieces(doc.pieces, a, b, [{ s: out.id, o: 0, n: out.frames }]), extra);
  let out;
  if (id === 'normalize') {
    const groups = p.linked || nch === 1 ? [[...Array(nch).keys()]] : [...Array(nch).keys()].map(c => [c]), CH = chunkFor(sr);
    const st = groups.map(g => ({ peak: 0, ss: 0, n: 0, meter: p.mode === 'lufs' ? new D.LoudMeter(sr, g.length) : null }));
    for (let pos = a; pos < b; pos += CH) { checkCancel(); const n = Math.min(CH, b - pos), d = await docRead(pos, n);
      groups.forEach((g, k) => { const s = st[k]; for (const c of g) { const x = d[c]; let pk = s.peak, ss = s.ss; for (let i = 0; i < n; i++) { const v = x[i], av = v < 0 ? -v : v; if (av > pk) pk = av; ss += v * v; } s.peak = pk; s.ss = ss; } s.n += n * g.length; if (s.meter) s.meter.push(g.map(c => d[c])); });
      prog(m.id, 0.5 * (pos - a + n) / N, 'Measuring'); await new Promise(r => setTimeout(r, 0)); }
    const gains = st.map(s => { if (p.mode === 'lufs') { const l = s.meter.finish(); return isFinite(l.lufs) ? D.dbToLin(p.target - l.lufs) : 1; } const mm = p.mode === 'peak' ? s.peak : Math.sqrt(s.ss / Math.max(1, s.n)); return mm > 1e-9 ? D.dbToLin(p.target) / mm : 1; });
    out = await streamInto(a, b, m.id, (d) => { groups.forEach((g, k) => { for (const c of g) { const x = d[c], gk = gains[k]; for (let i = 0; i < x.length; i++) x[i] *= gk; } }); return d; }, 'Applying');
    return await swapIn(out, 'Normalize', { gains });
  }
  if (id === 'dc') {
    if (p.mode === 'highpass') { /* falls through to the generic streaming path below */ }
    else {
      const CH = chunkFor(sr), sum = new Float64Array(nch);
      if (p.mode === 'auto') for (let pos = a; pos < b; pos += CH) { checkCancel(); const n = Math.min(CH, b - pos), d = await docRead(pos, n); for (let c = 0; c < nch; c++) { let s = 0; const x = d[c]; for (let i = 0; i < n; i++) s += x[i]; sum[c] += s; } prog(m.id, 0.5 * (pos - a + n) / N, 'Measuring'); await new Promise(r => setTimeout(r, 0)); }
      const offs = Array.from(sum, s => p.mode === 'auto' ? s / N : p.offset / 100);
      out = await streamInto(a, b, m.id, d => { d.forEach((x, c) => { const o = offs[c]; for (let i = 0; i < x.length; i++) x[i] -= o; }); return d; }, 'Applying');
      return await swapIn(out, 'Remove DC offset', {});
    }
  }
  if (id === 'reverse') {
    out = await newSource(nch, 'f32', 'effect', N); const CH = chunkFor(sr);
    try { for (let end = b; end > a; end -= CH) { checkCancel(); const start = Math.max(a, end - CH), d = await docRead(start, end - start); for (const x of d) x.reverse(); srcAppend(out, d, end - start); prog(m.id, (b - start) / N, 'Applying'); await new Promise(r => setTimeout(r, 0)); } }
    catch (e) { await dropSource(out.id); throw e; }
    out.pk.finish(); return await swapIn(out, 'Reverse', {});
  }
  if (id === 'toMono' || id === 'toStereo' || id === 'resample') return await opWhole(m, id, p);
  if (STATEFUL.has(id)) {
    const tailN = (id === 'echo' || id === 'reverb') ? Math.round((p.tail || 0) * sr) : 0, pp = { ...p }; if (tailN) pp.tail = 0;
    const carry = {}, CH = chunkFor(sr), tick = async () => { checkCancel(); };
    out = await newSource(nch, 'f32', 'effect', N + tailN);
    try {
      for (let pos = a; pos < b; pos += CH) {
        checkCancel(); const n = Math.min(CH, b - pos), d = await docRead(pos, n), r = await fx.run(d, sr, pp, { carry, offset: pos - a, total: N, profile: null, markers: null, tick });
        const res = r && r.data ? r.data : Array.isArray(r) ? r : d; srcAppend(out, res.map(x => x.length === n ? x : x.subarray(0, n)), n);
        prog(m.id, (pos - a + n) / (N + tailN), 'Applying'); await new Promise(r2 => setTimeout(r2, 0));
      }
      for (let t = 0; t < tailN; t += CH) { // let the echoes / reverb ring out: feed silence, same carried state
        checkCancel(); const k = Math.min(CH, tailN - t), z = []; for (let c = 0; c < nch; c++) z.push(new Float32Array(k));
        const r = await fx.run(z, sr, pp, { carry, offset: N + t, total: N, profile: null, markers: null, tick }); srcAppend(out, r && r.data ? r.data : z, k);
        prog(m.id, (N + t + k) / (N + tailN), 'Applying'); await new Promise(r2 => setTimeout(r2, 0));
      }
    } catch (e) { await dropSource(out.id); throw e; }
    out.pk.finish(); out.done = true;
    return await swapIn(out, fx.name, Object.assign(tailN ? { edit: { at: a, removed: N, added: N + tailN } } : {}, carry.runner ? { bad: carry.runner.bad() } : {}));
  }
  if (id === 'pitch' || id === 'tempo') return await opStretch(m, id, p, a, b, swapIn);
  if (!(id in STREAM)) throw new Error('LONG_UNSUPPORTED');
  if ((id === 'pan' || id === 'swap' || id === 'stereoWidth') && nch < 2) throw new Error('This effect needs a stereo sound.');
  const kind = STREAM[id], PRE = kind ? Math.round(sr * 2.5 / 8192 + 1) * 8192 : 0, POST = kind ? 16384 : 0, CH = chunkFor(sr);
  const learnProfile = m.profile;
  out = await newSource(nch, 'f32', 'effect', N);
  try {
    for (let pos = a; pos < b; pos += CH) {
      checkCancel(); const n = Math.min(CH, b - pos), lo = Math.max(a, a + Math.floor((pos - PRE - a) / 1024) * 1024), hi = Math.min(b, pos + n + POST), d = await docRead(lo, hi - lo); // lo sits on the 1024-sample grid of the range start, so FFT frames are the same as in a one-piece run
      const ctx = { profile: learnProfile, markers: null, offset: lo - a, total: N, tick: async () => { checkCancel(); } };
      let r = await fx.run(d, sr, p, ctx), res = d; if (r && r.data) res = r.data; else if (Array.isArray(r)) res = r;
      const o = pos - lo; srcAppend(out, res.map(x => x.subarray(o, o + n)), n);
      prog(m.id, (pos - a + n) / N, 'Applying'); await new Promise(r2 => setTimeout(r2, 0));
    }
  } catch (e) { await dropSource(out.id); throw e; }
  out.pk.finish(); out.done = true;
  return await swapIn(out, fx.name, {});
}
// pitch / tempo: the stretch engine (HMPMediaStretch, public constructor + read) works on a source window per output piece; pieces are joined with a
// short cross-fade (the engine needs the whole signal in memory, so a fresh instance is used for each ~20 s piece; memory stays constant).
// Expression generator: makes new sound from a formula, chunk by chunk (insert / replace the selection / mix into it). Memory stays constant.
async function opGenerate(m) {
  cancelFlag = false; const sr = doc.sr, nch = doc.nch, a = Math.max(0, Math.min(doc.frames, m.a | 0)), place = m.place || 'insert', p = m.params || {};
  const N = Math.max(1, m.n | 0), CH = chunkFor(sr);
  if (place === 'mix' && Math.min(doc.frames, a + N) - a < 1) throw new Error('Move the cursor inside the sound to mix there.');
  const E = self.HmpEquation, rn = E.createRunner(p.expr, { sr, nch, len: N, seed: p.seed, clamp: p.clamp }); if (rn.error) throw new Error(rn.error);
  const gn = Math.pow(10, (+p.gainDb || 0) / 20);
  const make = (pos, n) => { const o = Array.from({ length: nch }, () => new Float32Array(n)); rn.process(null, o, n, pos); if (gn !== 1) for (const x of o) for (let i = 0; i < n; i++) x[i] *= gn; return o; };
  if (place === 'mix') {
    const b = Math.min(doc.frames, a + N), out = await streamInto(a, b, m.id, (d, pos, n) => { const g = make(pos, n); for (let c = 0; c < nch; c++) { const x = d[c], y = g[c]; for (let i = 0; i < n; i++) x[i] += y[i]; } return d; }, 'Generating');
    return await commit('Expression (mix)', replacePieces(doc.pieces, a, b, [{ s: out.id, o: 0, n: out.frames }]), { bad: rn.bad(), edit: { at: a, removed: b - a, added: b - a } });
  }
  const b = place === 'replace' ? Math.min(doc.frames, a + (m.removeN != null ? m.removeN | 0 : N)) : a, out = await newSource(nch, 'f32', 'effect', N);
  try { for (let pos = 0; pos < N; pos += CH) { checkCancel(); const n = Math.min(CH, N - pos); srcAppend(out, make(pos, n), n); prog(m.id, (pos + n) / N, 'Generating'); await new Promise(r => setTimeout(r, 0)); } }
  catch (e) { await dropSource(out.id); throw e; }
  out.pk.finish(); out.done = true;
  return await commit('Expression (generate)', replacePieces(doc.pieces, a, b, [{ s: out.id, o: 0, n: out.frames }]), { bad: rn.bad(), edit: { at: a, removed: b - a, added: N } });
}
async function opStretch(m, id, p, a, b, swapIn) {
  const S = self.HMPMediaStretch; if (!S) throw new Error('The time-stretch engine is not loaded.');
  const sr = doc.sr, nch = doc.nch, N = b - a, speed = id === 'tempo' ? p.percent / 100 : 1, semis = id === 'pitch' ? p.semitones + p.cents / 100 : 0, pitchR = 2 ** (semis / 12);
  const outN = Math.max(1, Math.ceil(N / speed)), SEG = chunkFor(sr), OV = Math.round(sr * 0.1), M = Math.ceil(sr * (0.2 + 0.1 * Math.max(1, pitchR) * 2));
  const out = await newSource(nch, 'f32', 'effect', outN), LM = Math.round(sr * 0.02); let tailPrev = null;
  try {
    for (let o = 0; o < outN; o += SEG) {
      checkCancel(); const n = Math.min(SEG, outN - o), ext = Math.min(OV, outN - (o + n)), lead = tailPrev ? Math.min(LM, o) : 0, want = lead + n + ext + (tailPrev ? LM : 0);
      const o0 = o - lead, wlo = Math.max(0, Math.floor(o0 * speed) - M), whi = Math.min(N, Math.ceil((o0 + want) * speed) + M), win = await docRead(a + wlo, whi - wlo);
      const st = new S(win, sr, o0 * speed - wlo, speed, semis), blk = st.read(want);
      const full = blk.map(x => { if (x.length >= want) return x; const y = new Float32Array(want); y.set(x); return y; });
      let L = 0; // join: pick the shift (+-20 ms) at which this piece best continues the tail of the previous piece, so the cross-fade does not cancel
      if (tailPrev) {
        const k = Math.min(OV, n, tailPrev[0].length); let best = -2;
        for (let l = -lead; l <= LM; l++) { let dot = 0, aa = 0, bb = 0; for (let c = 0; c < nch; c++) { const t = tailPrev[c], x = full[c]; for (let i = 0; i < k; i += 2) { const u = t[i], v = x[lead + l + i]; dot += u * v; aa += u * u; bb += v * v; } } const q = aa * bb > 1e-20 ? dot / Math.sqrt(aa * bb) : -1 + Math.abs(l) * 1e-6; if (q > best) { best = q; L = l; } }
      }
      const seg = full.map(x => x.subarray(lead + L, lead + L + n + ext));
      if (tailPrev) { const k = Math.min(OV, n, tailPrev[0].length); for (let c = 0; c < nch; c++) { const x = seg[c], t = tailPrev[c]; for (let i = 0; i < k; i++) { const w = (i + 0.5) / k; x[i] = t[i] * (1 - w) + x[i] * w; } } }
      srcAppend(out, seg.map(x => x.subarray(0, n)), n); tailPrev = ext ? seg.map(x => x.slice(n, n + ext)) : null;
      prog(m.id, (o + n) / outN, 'Applying'); await new Promise(r2 => setTimeout(r2, 0));
    }
  } catch (e) { await dropSource(out.id); throw e; }
  out.pk.finish(); out.done = true;
  return await swapIn(out, id === 'pitch' ? 'Change pitch' : 'Change tempo', out.frames !== N ? { edit: { at: a, removed: N, added: out.frames } } : {});
}
async function opWhole(m, id, p) { // changes channel count or rate: the whole document is rewritten
  const sr = doc.sr, nch = doc.nch, N = doc.frames, CH = chunkFor(sr); cancelFlag = false;
  let outNch = id === 'toMono' ? 1 : id === 'toStereo' ? 2 : nch, outSr = id === 'resample' ? +p.rate : sr;
  if (id === 'toStereo' && nch >= 2) throw new Error('This sound already has two or more channels.');
  if (id === 'toMono' && nch === 1) throw new Error('This sound is already mono.');
  const out = await newSource(outNch, 'f32', 'effect', N), CTX = id === 'resample' ? chunkFor(sr) : 0;
  try {
    for (let pos = 0; pos < N; pos += CH) {
      checkCancel(); const n = Math.min(CH, N - pos); let res;
      if (id === 'resample') {
        const lo = Math.max(0, pos - CTX), hi = Math.min(N, pos + n + CTX), d = await docRead(lo, hi - lo), ratio = outSr / sr, skip = Math.round((pos - lo) * ratio), want = pos + n >= N ? Math.round(N * ratio) - Math.round(pos * ratio) : Math.round(n * ratio);
        res = d.map(x => D.resampleChannel(x, sr, outSr, p.quality).subarray(skip, skip + want));
        srcAppend(out, res, want);
      } else {
        const d = await docRead(pos, n);
        if (id === 'toMono') { const o = new Float32Array(n); if (p.mode === 'left') o.set(d[0]); else if (p.mode === 'right') o.set(d[nch - 1]); else for (let i = 0; i < n; i++) { let s = 0; for (const x of d) s += x[i]; o[i] = s / nch; } res = [o]; } else res = [d[0], d[0]];
        srcAppend(out, res, n);
      }
      prog(m.id, (pos + n) / N, 'Applying'); await new Promise(r => setTimeout(r, 0));
    }
  } catch (e) { await dropSource(out.id); throw e; }
  out.pk.finish();
  undoStack.push({ label: id, pieces: doc.pieces, nch: doc.nch, sr: doc.sr, whole: true });
  doc.nch = outNch; doc.sr = outSr; doc.pieces = [{ s: out.id, o: 0, n: out.frames }]; doc.frames = out.frames; redoStack = [];
  // history entries from before the change cannot be mixed with the new channel layout: keep only this one
  for (const u of undoStack) if (!u.whole) { u.dead = true; } undoStack = undoStack.filter(u => !u.dead);
  const derived = await gc(); return { frames: doc.frames, nch: doc.nch, sr: doc.sr, canUndo: undoStack.length > 0, canRedo: false, undoN: undoStack.length, derivedBytes: derived, whole: true };
}
// undo of channel/rate change restores layout
const _undo = opUndo;
async function opUndo2(redo) { const stack = redo ? redoStack : undoStack, top = stack[stack.length - 1]; const r = await _undo(redo); if (top && top.whole) { const cur = { nch: doc.nch, sr: doc.sr }; doc.nch = top.nch; doc.sr = top.sr; const other = redo ? undoStack : redoStack, e = other[other.length - 1]; if (e) { e.whole = true; e.nch = cur.nch; e.sr = cur.sr; } r.layout = { nch: doc.nch, sr: doc.sr }; } return r; }

async function opLearn(m) { const a = m.a | 0, b = Math.min(doc.frames, m.b | 0, a + doc.sr * 60), d = await docRead(a, b - a); const prof = await D.learnNoise(d, doc.sr, { tick: async () => { } }); return { profile: prof }; }

// ------------------------------------------------------------------ analysis (two passes over the range, constant memory)
async function opAnalyze(m) {
  const a = Math.max(0, m.a | 0), b = Math.min(doc.frames, m.b == null ? doc.frames : m.b | 0), nch = doc.nch, sr = doc.sr, CH = chunkFor(sr), meter = new D.LoudMeter(sr, nch); cancelFlag = false;
  const st = []; for (let c = 0; c < nch; c++) st.push({ peak: 0, peakAt: 0, ss: 0, sum: 0, clipped: 0 });
  for (let pos = a; pos < b; pos += CH) {
    checkCancel(); const n = Math.min(CH, b - pos), d = await docRead(pos, n);
    for (let c = 0; c < nch; c++) { const x = d[c], s = st[c]; let pk = s.peak, at = s.peakAt, ss = s.ss, sum = s.sum, cl = s.clipped; for (let i = 0; i < n; i++) { const v = x[i], av = v < 0 ? -v : v; if (av > pk) { pk = av; at = pos - a + i; } ss += v * v; sum += v; if (av >= 0.9999) cl++; } s.peak = pk; s.peakAt = at; s.ss = ss; s.sum = sum; s.clipped = cl; }
    meter.push(d); prog(m.id, (pos - a + n) / (b - a), 'Measuring'); await new Promise(r => setTimeout(r, 0));
  }
  const N = b - a, db = v => v > 0 ? 20 * Math.log10(v) : -Infinity;
  const mid = Math.max(a, Math.min(b - 8192, a + (N >> 1) - 4096)), sd = await docRead(mid, Math.min(8192, b - a)), mix = new Float32Array(sd[0].length); for (const x of sd) for (let i = 0; i < mix.length; i++) mix[i] += x[i] / nch;
  const sp = D.spectrum(mix, sr, 8192);
  return { stats: st.map(s => ({ peakDb: db(s.peak), peakAt: s.peakAt, rmsDb: db(Math.sqrt(s.ss / N)), dc: s.sum / N, clipped: s.clipped })), loud: meter.finish(), spectrum: sp.db, binHz: sp.binHz };
}
async function findSilences(a, b, thr, minLen, id) { // streaming findSilence (all channels within thr for >= minLen frames)
  const CH = chunkFor(doc.sr), spans = []; let start = -1, last = a;
  for (let pos = a; pos < b; pos += CH) {
    checkCancel(); const n = Math.min(CH, b - pos), d = await docRead(pos, n);
    for (let i = 0; i < n; i++) { let quiet = true; for (const x of d) if (Math.abs(x[i]) > thr) { quiet = false; break; } if (quiet) { if (start < 0) start = pos + i; } else if (start >= 0) { if (pos + i - start >= minLen) spans.push([start, pos + i]); start = -1; } }
    prog(id, (pos - a + n) / (b - a), 'Looking for silence'); await new Promise(r => setTimeout(r, 0));
  }
  if (start >= 0 && b - start >= minLen) spans.push([start, b]);
  return spans;
}
async function opSilences(m) {
  const a = m.a | 0, b = Math.min(doc.frames, m.b == null ? doc.frames : m.b | 0), sr = doc.sr; cancelFlag = false;
  const spans = await findSilences(a, b, D.dbToLin(m.threshold), Math.round(m.minlen * sr / 1000), m.id);
  if (m.truncate) { // delete the middle of each long gap in the piece table
    const keep = Math.min(Math.round(m.keep * sr / 1000), Math.round(m.minlen * sr / 1000)); let ps = doc.pieces, removed = 0, regions = 0;
    const cuts = spans.filter(([x, y]) => y - x > keep).map(([x, y]) => { const rem = y - x - keep, front = Math.floor(keep / 2); return [x + front, x + front + rem]; });
    for (let k = cuts.length - 1; k >= 0; k--) { ps = replacePieces(ps, cuts[k][0], cuts[k][1], []); removed += cuts[k][1] - cuts[k][0]; regions++; }
    if (!regions) return { ...sizes(), removed: 0, regions: 0 };
    return { ...(await commit('Truncate silence', ps, { edit: { cuts } })), removed, regions };
  }
  return { spans };
}

// ------------------------------------------------------------------ export WAV
async function opExport(m) {
  const a = Math.max(0, m.a | 0), b = Math.min(doc.frames, m.b == null ? doc.frames : m.b | 0), N = b - a, nch = doc.nch, sr = doc.sr, bits = +m.bits || 16, float = bits === 32, bps = bits / 8, name = m.fileName || 'export.wav'; cancelFlag = false;
  const dataBytes = N * nch * bps, meta = D.wavMetaChunks({ markers: m.markers || [], regions: m.regions || [], loop: m.loop || null, sr }), pad = dataBytes & 1;
  // Over 4 GB (or when forced) the file is written as RF64 (EBU Tech 3306): 'ds64' chunk carries the 64-bit sizes, the 32-bit size fields hold 0xFFFFFFFF.
  const rf64 = !!m.rf64 || 36 + dataBytes + pad + meta.length > 4294967000, hl = rf64 ? 80 : 44, totalSize = hl - 8 + dataBytes + pad + meta.length;
  const head = new DataView(new ArrayBuffer(hl)), tx = (o, s) => { for (let i = 0; i < 4; i++) head.setUint8(o + i, s.charCodeAt(i)); };
  let o0 = 0; if (rf64) { tx(0, 'RF64'); head.setUint32(4, 0xFFFFFFFF, true); tx(8, 'WAVE'); tx(12, 'ds64'); head.setUint32(16, 28, true); head.setBigUint64(20, BigInt(totalSize), true); head.setBigUint64(28, BigInt(dataBytes), true); head.setBigUint64(36, BigInt(N), true); head.setUint32(44, 0, true); o0 = 36; }
  else { tx(0, 'RIFF'); head.setUint32(4, totalSize, true); tx(8, 'WAVE'); }
  tx(o0 + 12, 'fmt '); head.setUint32(o0 + 16, 16, true); head.setUint16(o0 + 20, float ? 3 : 1, true); head.setUint16(o0 + 22, nch, true); head.setUint32(o0 + 24, sr, true); head.setUint32(o0 + 28, sr * nch * bps, true); head.setUint16(o0 + 32, nch * bps, true); head.setUint16(o0 + 34, bits, true); tx(o0 + 36, 'data'); head.setUint32(o0 + 40, rf64 ? 0xFFFFFFFF : dataBytes, true);
  const fileName = 'export-' + Date.now() + '.wav', { f, fh } = await newFile(fileName), ramParts = backend === 'ram' ? [] : null; let at = 0;
  const wr = u8 => { if (ramParts) ramParts.push(u8.slice()); else f.write(u8, at); at += u8.length; };
  wr(new Uint8Array(head.buffer)); const rand = D.rng(12345), CH = chunkFor(sr), ns = []; for (let c = 0; c < nch; c++) ns.push({ e1: 0, e2: 0 });
  const dith = m.dither === 'shaped' ? 'shaped' : !!m.dither && bits < 32;
  try {
    for (let pos = a; pos < b; pos += CH) {
      checkCancel(); const n = Math.min(CH, b - pos), d = await docRead(pos, n), buf = new ArrayBuffer(n * nch * bps), v = new DataView(buf);
      for (let c = 0; c < nch; c++) {
        const x = d[c]; if (float) { for (let i = 0; i < n; i++) v.setFloat32((i * nch + c) * 4, x[i], true); continue; }
        const q = D.quantize(x, bits, dith, rand, ns[c]);
        if (bits === 16) for (let i = 0; i < n; i++) v.setInt16((i * nch + c) * 2, q[i], true);
        else if (bits === 8) for (let i = 0; i < n; i++) v.setUint8(i * nch + c, q[i] + 128);
        else for (let i = 0; i < n; i++) { const o = (i * nch + c) * 3, s = q[i]; v.setUint8(o, s & 255); v.setUint8(o + 1, (s >> 8) & 255); v.setUint8(o + 2, (s >> 16) & 255); }
      }
      wr(new Uint8Array(buf)); prog(m.id, (pos - a + n) / Math.max(1, N), 'Writing'); await new Promise(r => setTimeout(r, 0));
    }
    if (dataBytes & 1) wr(new Uint8Array(1)); if (meta.length) wr(meta);
  } catch (e) { f.close(); if (fh && docDir) await docDir.removeEntry(fileName).catch(() => { }); throw e; }
  let file;
  if (ramParts) file = new File(ramParts, name, { type: 'audio/wav' });
  else { f.close(); file = await fh.getFile(); file = new File([file], name, { type: 'audio/wav' }); exportsMade.push(fileName); }
  return { file, bytes: totalSize + 8, frames: N, rf64 };
}
const exportsMade = [];
async function opCleanExports() { for (const n of exportsMade.splice(0)) await docDir?.removeEntry(n).catch(() => { }); return {}; }

// ------------------------------------------------------------------ message loop
let chain = Promise.resolve();
const MUT = new Set(['open', 'streamBegin', 'streamEnd', 'edit', 'undo', 'redo', 'effect', 'generate', 'silences', 'export', 'learn', 'analyze', 'cleanExports', 'close']);
self.onmessage = e => {
  const m = e.data;
  if (m.type === 'cancel') { cancelFlag = true; return; }
  const run = async () => {
    try {
      let r;
      switch (m.type) {
        case 'init': await initStore(); r = { backend, undoCap: UNDO_CAP }; break;
        case 'open': r = await opOpen(m); break;
        case 'streamBegin': r = await opStreamBegin(m); break;
        case 'streamEnd': r = await opStreamEnd(m); break;
        case 'streamAbort': r = opStreamAbort(); break;
        case 'peaks': r = await opPeaks(m); post({ type: 'result', id: m.id, ...r }, [...r.mn.map(x => x.buffer), ...r.mx.map(x => x.buffer)]); return;
        case 'read': { const d = await docRead(m.a, Math.max(0, Math.min(m.n, doc.frames - m.a))); post({ type: 'result', id: m.id, chs: d }, d.map(x => x.buffer)); return; }
        case 'edit': r = await opEdit(m); break;
        case 'undo': r = await opUndo2(false); break;
        case 'redo': r = await opUndo2(true); break;
        case 'effect': r = await opEffect(m); break;
        case 'generate': r = await opGenerate(m); break;
        case 'learn': r = await opLearn(m); break;
        case 'analyze': r = await opAnalyze(m); break;
        case 'silences': r = await opSilences(m); break;
        case 'export': r = await opExport(m); break;
        case 'cleanExports': r = await opCleanExports(); break;
        case 'status': r = { ...sizes(), backend, sources: sources.size, pieces: doc.pieces.length, nch: doc.nch, sr: doc.sr, undoCap: UNDO_CAP, clip: clip ? clip.frames : 0, derived: [...liveSources()].reduce((s, id) => s + (doc.keepIds.has(id) || !sources.has(id) ? 0 : srcBytes(sources.get(id))), 0) }; break;
        case 'setCap': UNDO_CAP = m.cap; r = {}; break;
        case 'setChunk': CHUNK = m.n; r = {}; break;
        case 'close': await closeDoc(); r = {}; break;
        default: throw new Error('Unknown request.');
      }
      post({ type: 'result', id: m.id, ...r });
    } catch (err) { cancelFlag = false; post({ type: 'error', id: m.id, message: String(err && err.message || err) }); }
  };
  if (MUT.has(m.type)) chain = chain.then(run, run); else run();
};
