// RTF window worker: reads the file through Blob.slice in 1 MB blocks (one at a time), keeps a small sparse index of
// part starts (a typed position array plus one JSON snapshot per checkpoint; the stride doubles when the index is full,
// so the index never exceeds MAX_CK entries whatever the file size) and renders only the requested part, re-reading
// from the nearest checkpoint. Own MIT code.
import {RtfParser} from './rtf-parser.mjs?v=e30dcb81';
import {newTables} from './rtf-tables.mjs';

const READ = 1048576;
const MAX_CK = 1024;        // hard cap of stored checkpoints (about 1 MB of snapshots in total)
const RAW_PART = 65536;
let file = null, size = 0, raw = false, T = null;
let ckPos = new Float64Array(MAX_CK), ckSnap = [], ckN = 0, stride = 64;   // checkpoint j = start of part j * stride
let nPart = 0, lastPos = 0, lastSnap = null;                                // start of the newest known part
let scanDone = false, scanError = '';
let queue = null, wake = null, lastProgress = 0;

self.onmessage = ({data: m}) => {
  if (m.type === 'open') { file = m.file; size = file.size; void start(); return; }
  if (m.type === 'window') {
    queue = m;
    if (wake) { const w = wake; wake = null; w(); }
  }
};

async function start() {
  try {
    const head = new Uint8Array(await file.slice(0, 4096).arrayBuffer());
    let i = 0;
    while (i < head.length && head[i] <= 32) i++;
    const magic = String.fromCharCode(...head.subarray(i, i + 5));
    raw = size === 0 || magic !== '{\\rtf';
    T = newTables();
    ckPos[0] = 0; ckSnap[0] = null; ckN = 1;
    self.postMessage({type: 'ready', raw, size});
    await loop();
  } catch (e) {
    console.error('[HMP] RTF worker could not start', e);
    self.postMessage({type: 'fatal'});
  }
}

async function loop() {
  for (;;) {
    if (queue) { const m = queue; queue = null; await serve(m); continue; }
    if (!raw && !scanDone) { await scanOne(); continue; }
    closeReader();                            // idle: release the file stream (the 1 MB window stays)
    await new Promise(r => { wake = r; });
  }
}

// One reusable 1 MB read window. Where the browser supports byte streams the file is read sequentially into this single
// buffer (no new buffer per block, so no garbage that grows with the file); otherwise each block is a fresh slice read.
let cache = {start: -1, end: -1, u8: null};
let buf = null, rd = null, rdPos = -1, noByob = false;
function closeReader() { if (rd) { const r = rd; rd = null; rdPos = -1; r.cancel().catch(() => {}); } }
async function fillByob(pos, n) {
  if (!rd || rdPos !== pos) {
    closeReader();
    rd = file.slice(pos).stream().getReader({mode: 'byob'});
    rdPos = pos;
  }
  let got = 0, ab = buf.buffer;
  while (got < n) {
    const {value, done} = await rd.read(new Uint8Array(ab, got, n - got));
    if (!value) break;
    ab = value.buffer;
    got += value.byteLength;
    if (done) break;
  }
  buf = new Uint8Array(ab);
  rdPos = pos + got;
  return got;
}
async function bytesAt(pos) {
  if (pos >= cache.start && pos < cache.end) return cache.u8.subarray(pos - cache.start);
  const n = Math.min(READ, size - pos);
  let got = 0;
  if (!noByob) {
    try {
      buf ||= new Uint8Array(READ);
      cache = {start: -1, end: -1, u8: null};       // the buffer is rewritten: the old window is no longer valid
      got = await fillByob(pos, n);
    } catch { noByob = true; closeReader(); got = 0; buf = null; }
  }
  if (noByob) {
    const u8 = new Uint8Array(await file.slice(pos, pos + n).arrayBuffer());
    cache = {start: pos, end: pos + u8.length, u8};
    return u8;
  }
  if (got <= 0) { closeReader(); cache = {start: pos, end: pos, u8: new Uint8Array(0)}; return cache.u8; }
  cache = {start: pos, end: pos + got, u8: buf.subarray(0, got)};
  return cache.u8;
}

// Reads from file and feeds the parser. Returns {p, end (-1 when the part reaches the end), error}.
async function parseFrom(snap, start, opts) {
  if (!snap && start === 0) T = newTables();   // the header is parsed again: start from clean tables, so they never accumulate
  const p = RtfParser.restore(snap, start, {...opts, T});
  let pos = start;
  while (pos < size) {
    const u8 = await bytesAt(pos);
    if (!u8.length) break;                      // the file ended earlier than its reported size
    const r = p.feed(u8, 0, u8.length, pos);
    if (r === 1) { p.finishWindow(p.boundaryAbs); return {p, end: p.boundaryAbs, error: ''}; }
    if (r === 2) { p.finish(); return {p, end: -1, error: p.error}; }
    pos += u8.length;
  }
  p.finish();
  return {p, end: -1, error: ''};
}

// Records the start of the next part. Checkpoints are kept only every `stride` parts; a full index drops every other
// checkpoint and doubles the stride, so its size stays bounded.
function advance(end, snap) {
  nPart++;
  lastPos = end; lastSnap = snap;
  if (nPart % stride) return;
  if (ckN >= MAX_CK) {
    for (let i = 0; i < MAX_CK; i += 2) { ckPos[i >> 1] = ckPos[i]; ckSnap[i >> 1] = ckSnap[i]; }
    ckSnap.length = ckN = MAX_CK >> 1;
    stride *= 2;
    if (nPart % stride) return;
  }
  ckPos[ckN] = end; ckSnap[ckN] = snap; ckN++;
}

async function scanOne() {
  const r = await parseFrom(lastSnap, lastPos, {T, collect: false});
  if (r.end >= 0) advance(r.end, r.p.snapshot());
  else { scanDone = true; scanError = r.error || ''; }
  progress(true);
}

function progress(force) {
  const now = Date.now();
  if (!force && now - lastProgress < 150) return;
  lastProgress = now;
  self.postMessage({type: 'progress', pos: lastPos, size, parts: nPart + 1, done: scanDone, error: scanError});
}

async function renderPart(k, plain) {
  let cur, pos, snap;
  if (k === nPart) { cur = k; pos = lastPos; snap = lastSnap; }
  else { const j = Math.floor(k / stride); cur = j * stride; pos = ckPos[j]; snap = ckSnap[j]; }
  while (cur < k) {                          // walk from the checkpoint to part k without building any DOM data
    const w = await parseFrom(snap, pos, {T, collect: false});
    if (w.end < 0) break;
    cur++; pos = w.end; snap = w.p.snapshot();
    if (queue) return null;
  }
  const blocks = [];
  const blobs = [];
  const r = await parseFrom(snap, pos, {T, collect: true, plain, sink: b => blocks.push(b), blobs});
  if (r.end >= 0 && k === nPart) advance(r.end, r.p.snapshot());
  return {index: k, blocks, blobs, meta: T.meta, doc: T.doc, last: r.end < 0, error: r.error, done: scanDone,
    parts: nPart + 1};
}

async function serve(m) {
  if (raw) return serveRaw(m);
  while (nPart < m.index && !scanDone) {
    await scanOne();
    if (queue) return;
  }
  if (queue) return;
  if (m.index > nPart) {
    self.postMessage({type: 'window', id: m.id, result: {index: m.index, end: true, parts: nPart + 1, done: scanDone, blocks: [], blobs: [],
      meta: T.meta, doc: T.doc}});
    return;
  }
  const result = await renderPart(m.index, !!m.plain);
  if (queue || !result) return;
  self.postMessage({type: 'window', id: m.id, result});
}

async function serveRaw(m) {
  const pos = m.index * RAW_PART;
  const total = Math.ceil(size / RAW_PART);
  if (pos >= size) { self.postMessage({type: 'window', id: m.id, result: {index: m.index, end: true, parts: total, done: true, raw: true, text: ''}}); return; }
  const bytes = new Uint8Array(await file.slice(pos, Math.min(size, pos + RAW_PART)).arrayBuffer());
  const text = new TextDecoder('utf-8', {fatal: false}).decode(bytes);
  if (queue) return;
  self.postMessage({type: 'window', id: m.id, result: {index: m.index, raw: true, text, parts: total, done: true, last: pos + RAW_PART >= size}});
}
