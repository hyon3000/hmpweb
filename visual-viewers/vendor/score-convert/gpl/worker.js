// SPDX-License-Identifier: GPL-3.0-or-later
// Module worker for the HMP score converter. Protocol (all messages are plain objects):
//   adapter -> worker   {t:'start', op:'convert', ext, kind:'bytes'|'blob'|'stream', data?}
//                       {t:'start', op:'export', ext, lines:[...]}                    (hmpscore lines -> text lines)
//                       {t:'chunk', data:Uint8Array} | {t:'eof'}      (answers to 'need' when kind is 'stream')
//                       {t:'next'}                                     (asks for the next batch of output lines)
//   worker -> adapter   {t:'ready'} | {t:'need'} | {t:'lines', lines:[...]} | {t:'done'} | {t:'error', message}
// The worker never throws raw errors to the page: `message` is always a short friendly English sentence.
import { convertLines } from './convert.js';
import { exportLines } from './export.js';
import { ConvertError, BAD_FILE } from './common.js';

let pendingChunk = null, pendingNext = null;
const waitChunk = () => new Promise(r => { pendingChunk = r; self.postMessage({ t: 'need' }); });
const waitNext = () => new Promise(r => { pendingNext = r; });

function streamSource() {
  return (async function* () { for (;;) { const m = await waitChunk(); if (m.t === 'eof') return; yield m.data; } })();
}

async function run(msg) {
  try {
    let gen;
    if (msg.op === 'export') gen = exportLines(msg.lines, msg.ext);
    else {
      const src = msg.kind === 'stream' ? streamSource() : msg.data;
      gen = convertLines(src, msg.ext);
    }
    let batch = [], size = 0;
    for await (const line of gen) {
      batch.push(line); size += line.length;
      if (batch.length >= 256 || size >= 256 * 1024) { self.postMessage({ t: 'lines', lines: batch }); batch = []; size = 0; await waitNext(); }
    }
    if (batch.length) { self.postMessage({ t: 'lines', lines: batch }); await waitNext(); }
    self.postMessage({ t: 'done' });
  } catch (e) {
    self.postMessage({ t: 'error', message: e instanceof ConvertError ? e.friendly : BAD_FILE });
  }
}

self.onmessage = ({ data: m }) => {
  if (m.t === 'start') run(m);
  else if (m.t === 'chunk' || m.t === 'eof') { const r = pendingChunk; pendingChunk = null; r?.(m); }
  else if (m.t === 'next') { const r = pendingNext; pendingNext = null; r?.(); }
};
self.postMessage({ t: 'ready' });
