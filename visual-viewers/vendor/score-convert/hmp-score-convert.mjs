// SPDX-License-Identifier: MIT OR Beerware
// Thin HMP adapter for the optional score-converter module in this folder. It contains no converter code: the converter
// (GPL-3.0-or-later, ./gpl/) runs in its own Worker and talks to this file through plain messages only.
//   convert(bytes: Uint8Array | Blob | ReadableStream, fromExt, {signal}) -> async iterator of strings (one .hmpscore line each)
//                 an aborted signal terminates the worker and ends the iterator without an error (check signal.aborted to tell)
//   exportScore(lines: string[] | async iterable, toExt)        -> async iterator of strings (lines of the .nwctxt / MusicXML text)
// If this folder or its worker file is missing, importing this module throws (callers catch it and show "not installed").
// Errors thrown while iterating are ScoreConvertError with a short friendly English `message`.
export const HMP_SCORE_CONVERT_API = 1;
export const inputFormats = ['nwctxt', 'nwc', 'musicxml', 'xml', 'mxl', 'mscx', 'mscz', 'gp', 'gp3', 'gp4', 'gp5', 'gpx', 'musx'];
export const outputFormats = ['nwctxt', 'musicxml', 'mscx', 'mscz'];

const WORKER = new URL('./gpl/worker.js', import.meta.url).href;

// Refuse to load unless the worker file answers (a missing folder must look like "not installed", not like a conversion error).
{
  const r = await fetch(WORKER, { method: 'HEAD' });
  if (!r.ok) throw new Error('Score converter module is not installed');
}

export class ScoreConvertError extends Error {
  constructor(message) { super(message); this.name = 'ScoreConvertError'; }
}

const START_FAILED = 'The score converter could not start in this browser';

// Drive a worker as an async iterator of lines. `feed` (optional) answers the worker's 'need' requests for more input.
// `signal` (optional AbortSignal): on abort the worker is terminated and the iterator ends without throwing.
async function* drive(start, { feed, transfer, signal } = {}) {
  if (signal?.aborted) return;
  let w;
  try { w = new Worker(WORKER, { type: 'module' }); } catch (e) { throw new ScoreConvertError(START_FAILED); }
  const q = []; let waiter = null, failed = null, started = false, stopped = false;
  let resolveStart, rejectStart;
  const startup = new Promise((res, rej) => { resolveStart = res; rejectStart = rej; });
  const wake = () => { const x = waiter; waiter = null; x?.(); };
  const stop = () => { if (stopped) return; stopped = true; w.terminate(); resolveStart(); wake(); };
  w.onmessage = async ({ data: m }) => {
    if (stopped) return;
    if (m.t === 'ready') { started = true; resolveStart(); return; }
    if (m.t === 'need') { try { const r = await feed(); w.postMessage(r.done ? { t: 'eof' } : { t: 'chunk', data: r.value }, r.done ? [] : [r.value.buffer]); } catch (e) { failed = new ScoreConvertError('This score file could not be read'); wake(); } return; }
    q.push(m); wake();
  };
  // One handler for both phases. Before 'ready' an error means the module worker never started (blocked, missing or failed
  // to load), so it rejects `startup`, which is awaited below. Nothing overwrites it, so the caller cannot wait forever.
  w.onerror = () => {
    if (!started) rejectStart(new ScoreConvertError(START_FAILED));
    else { failed = new ScoreConvertError('The score converter stopped unexpectedly'); wake(); }
  };
  signal?.addEventListener('abort', stop, { once: true });
  try {
    await startup;
    if (stopped) return;
    w.postMessage(start, transfer || []);
    for (;;) {
      while (!q.length && !failed && !stopped) await new Promise(r => { waiter = r; });
      if (stopped) return;
      if (failed) throw failed;
      const m = q.shift();
      if (m.t === 'lines') { w.postMessage({ t: 'next' }); for (const l of m.lines) { if (stopped) return; yield l; } }
      else if (m.t === 'done') return;
      else if (m.t === 'error') throw new ScoreConvertError(m.message);
    }
  } finally { signal?.removeEventListener('abort', stop); w.terminate(); }
}

function convertRaw(input, fromExt, opts) {
  const ext = String(fromExt || '').toLowerCase().replace(/^\./, '');
  const signal = opts?.signal;
  if (input instanceof Uint8Array) return drive({ t: 'start', op: 'convert', ext, kind: 'bytes', data: input }, { signal });
  if (typeof Blob !== 'undefined' && input instanceof Blob) return drive({ t: 'start', op: 'convert', ext, kind: 'blob', data: input }, { signal });
  if (input && typeof input.getReader === 'function') {
    const r = input.getReader();
    return drive({ t: 'start', op: 'convert', ext, kind: 'stream' }, { signal, feed: async () => {
      const x = await r.read();
      if (!x.done && !(x.value instanceof Uint8Array)) throw new Error('bad chunk');
      return x.done ? { done: true } : { done: false, value: new Uint8Array(x.value) };
    } });
  }
  return (async function* () { throw new ScoreConvertError('This score file could not be read'); })();
}

// convert(): same lines as before, plus `result.warnings` (array of short friendly strings, filled once the first line has been read) and the
// optional opts.onWarnings(array) callback. Warnings come from the header line's `warnings` field (e.g. "Some NWC items were skipped").
export function convert(input, fromExt, opts) {
  const src = convertRaw(input, fromExt, opts);
  const out = { warnings: [], [Symbol.asyncIterator]() {
    const it = src[Symbol.asyncIterator](); let first = false;
    return {
      async next() {
        const r = await it.next();
        if (!r.done && !first) { first = true; try { const h = JSON.parse(r.value); if (Array.isArray(h.warnings) && h.warnings.length) { out.warnings.push(...h.warnings); opts?.onWarnings?.(h.warnings.slice()); } } catch { /* not a header */ } }
        return r;
      },
      async return(v) { return it.return ? it.return(v) : { done: true, value: v }; },
    };
  } };
  return out;
}

// MuseScore 4 export as bytes (.mscz ZIP or .mscx text) + friendly warnings: -> Promise<{bytes: Uint8Array, warnings: string[]}>
export async function exportScoreBytes(lines, toExt) {
  const ext = String(toExt || '').toLowerCase().replace(/^\./, '');
  const arr = []; for await (const l of exportScore(lines, ext)) arr.push(l);
  const warnings = []; let b64 = '', text = '';
  for (const l of arr) { if (l.startsWith('#warn:')) warnings.push(l.slice(6)); else { b64 += l; text += l + '\n'; } }
  if (ext !== 'mscz') { const m = /<!-- hmp-warnings: ([^]*?) -->/.exec(text); if (m) warnings.push(m[1]); return { bytes: new TextEncoder().encode(text), warnings }; }
  const bin = atob(b64), bytes = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return { bytes, warnings };
}

export function exportScore(lines, toExt) {
  const ext = String(toExt || '').toLowerCase().replace(/^\./, '');
  return (async function* () {
    const arr = [];
    for await (const l of lines) arr.push(l);
    yield* drive({ t: 'start', op: 'export', ext, lines: arr });
  })();
}
