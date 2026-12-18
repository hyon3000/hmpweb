// RTF window worker: reads the file through Blob.slice, keeps a sparse index of part starts (one small JSON
// snapshot per part, about 256 KB of RTF each) and renders only the requested part. Own MIT code.
import {RtfParser} from './rtf-parser.mjs';
import {newTables} from './rtf-tables.mjs';

const READ = 2097152;
const RAW_PART = 65536;
let file = null, size = 0, raw = false, T = null;
let ck = [];                 // ck[k] = {pos, snap}: start of part k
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
    ck = [{pos: 0, snap: null}];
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
    await new Promise(r => { wake = r; });
  }
}

// One cached read window: parts are read from it, so the file is read in large blocks (not one read per part).
let cache = {start: -1, end: -1, u8: null};
async function bytesAt(pos) {
  if (pos >= cache.start && pos < cache.end) return cache.u8.subarray(pos - cache.start);
  const n = Math.min(READ, size - pos);
  cache = {start: pos, end: pos + n, u8: new Uint8Array(await file.slice(pos, pos + n).arrayBuffer())};
  return cache.u8;
}

// Reads from file and feeds the parser. Returns {p, end (-1 when the part reaches the end), error}.
async function parseFrom(snap, start, opts) {
  const p = RtfParser.restore(snap, start, {...opts, T});
  let pos = start;
  while (pos < size) {
    const u8 = await bytesAt(pos);
    const r = p.feed(u8, 0, u8.length, pos);
    if (r === 1) { p.finishWindow(p.boundaryAbs); return {p, end: p.boundaryAbs, error: ''}; }
    if (r === 2) { p.finish(); return {p, end: -1, error: p.error}; }
    pos += u8.length;
  }
  p.finish();
  return {p, end: -1, error: ''};
}

async function scanOne() {
  const last = ck[ck.length - 1];
  const r = await parseFrom(last.snap, last.pos, {T, collect: false});
  if (r.end >= 0) ck.push({pos: r.end, snap: r.p.snapshot()});
  else { scanDone = true; scanError = r.error || ''; }
  progress(true);
}

function progress(force) {
  const now = Date.now();
  if (!force && now - lastProgress < 150) return;
  lastProgress = now;
  self.postMessage({type: 'progress', pos: ck[ck.length - 1].pos, size, parts: ck.length, done: scanDone, error: scanError});
}

async function renderPart(k, plain) {
  const c = ck[k];
  const blocks = [];
  const blobs = [];
  const r = await parseFrom(c.snap, c.pos, {T, collect: true, plain, sink: b => blocks.push(b), blobs});
  if (r.end >= 0 && ck.length === k + 1) ck.push({pos: r.end, snap: r.p.snapshot()});
  return {index: k, blocks, blobs, meta: T.meta, doc: T.doc, last: r.end < 0, error: r.error, done: scanDone,
    parts: ck.length};
}

async function serve(m) {
  if (raw) return serveRaw(m);
  while (ck.length <= m.index && !scanDone) {
    await scanOne();
    if (queue) return;
  }
  if (queue) return;
  if (m.index >= ck.length) {
    self.postMessage({type: 'window', id: m.id, result: {index: m.index, end: true, parts: ck.length, done: scanDone, blocks: [], blobs: [],
      meta: T.meta, doc: T.doc}});
    return;
  }
  const result = await renderPart(m.index, !!m.plain);
  if (queue) return;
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
