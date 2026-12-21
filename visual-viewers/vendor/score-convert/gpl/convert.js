// SPDX-License-Identifier: GPL-3.0-or-later
// Conversion pipeline: bytes -> neutral items -> per-staff spill -> .hmpscore lines. Runs inside the module worker (and under Node for tests).
import { ConvertError, BAD_FILE, NWC_UNSUPPORTED, chunkIter } from './common.js';
import { parseNwctxt } from './nwctxt.js';
import { parseMusicXml } from './musicxml.js';
import { parseNwcBinary } from './nwc-binary.js';
import { parseMuseScore } from './mscore.js';
import { parseGuitarPro } from './guitarpro.js';
import { parseGpif, gpxScoreBytes } from './gpif.js';
import { readerOfBytes, readerOfBlob, mxlRootChunks, listZip, zipEntryChunks } from './zip.js';
import { Spill } from './spill.js';
import { headerLines, measureLine } from './emit-hmpscore.js';

const MXL_STREAM_LIMIT = 512 * 1024 * 1024;
const GP_LIMIT = 256 * 1024 * 1024;

async function collect(src, limit) {
  const parts = []; let n = 0;
  for await (const c of chunkIter(src)) { n += c.length; if (n > limit) throw new ConvertError('This compressed score is too large to open from a stream'); parts.push(c); }
  const out = new Uint8Array(n); let p = 0; for (const c of parts) { out.set(c, p); p += c.length; }
  return out;
}

async function peek(src, count) {
  const it = chunkIter(src)[Symbol.asyncIterator]();
  let head = new Uint8Array(0); const held = [];
  while (head.length < count) {
    const { done, value } = await it.next(); if (done) break;
    held.push(value); const n = new Uint8Array(head.length + value.length); n.set(head); n.set(value, head.length); head = n;
  }
  const replay = (async function* () { for (const c of held) yield c; for (;;) { const n = await it.next(); if (n.done) return; yield n.value; } })();
  return { head, replay };
}

export function neutralItems(src, fromExt) {
  return (async function* () {
    const ext = String(fromExt || '').toLowerCase().replace(/^\./, '');
    if (!['nwctxt', 'nwc', 'musicxml', 'xml', 'mxl', 'mscx', 'mscz', 'gp', 'gp3', 'gp4', 'gp5', 'gpx', 'musx'].includes(ext)) throw new ConvertError(BAD_FILE);
    // Sniff the real content so a mis-named file still converts.
    let rd = null, chunks;
    if (typeof Blob !== 'undefined' && src instanceof Blob) { rd = readerOfBlob(src); const { head, replay } = await peek(src, 600); var h = head; chunks = replay; }
    else if (src instanceof Uint8Array) { rd = readerOfBytes(src); h = src.subarray(0, 600); chunks = chunkIter(src); }
    else { const p = await peek(src, 600); h = p.head; chunks = p.replay; }
    const head = new TextDecoder('latin1').decode(h);
    let kind;
    if (head.slice(1, 19) === 'FICHIER GUITAR PRO') kind = 'gpbin';
    else if (head.startsWith('BCFZ') || head.startsWith('BCFS')) kind = 'gpx';
    else if (head.startsWith('PK')) kind = 'mxl';
    else if (/^﻿?!NoteWorthyComposer/.test(head)) kind = 'nwctxt';
    else if (head.startsWith('[NoteWorthy Composer')) kind = 'nwc';
    else if (ext === 'nwctxt' || ext === 'nwc') kind = ext;
    else if (/<museScore\b/.test(head) || ext === 'mscx') kind = 'mscx';
    else kind = 'xml';
    if (kind === 'mxl') {
      if (!rd) rd = readerOfBytes(await collect(chunks, MXL_STREAM_LIMIT));
      const list = await listZip(rd);
      if (list.some(e => /\.mscx$/i.test(e.name))) yield* parseMuseScore(await zipEntryChunks(rd, list.some(e => /^[^/]+\.mscx$/i.test(e.name)) ? /^[^/]+\.mscx$/i : /\.mscx$/i));
      else if (list.some(e => /(^|\/)score\.gpif$/i.test(e.name))) yield* parseGpif(await zipEntryChunks(rd, /(^|\/)score\.gpif$/i));
      else if (ext === 'musx' || list.some(e => /(^|\/)score\.dat$/i.test(e.name))) {
        // Finale .musx: the score is stored in a private encoded form that cannot be read here; a MusicXML copy inside the archive is used when present
        if (!list.some(e => /\.(musicxml|xml)$/i.test(e.name) && !/^META-INF\//i.test(e.name) && !/NotationMetadata/i.test(e.name))) throw new ConvertError('This Finale file cannot be read yet. In Finale choose File > Export > MusicXML, then open that file');
        yield* parseMusicXml(await zipEntryChunks(rd, /^(?!.*NotationMetadata).*\.(musicxml|xml)$/i));
      }
      else yield* parseMusicXml(await mxlRootChunks(rd));
    } else if (kind === 'mscx') yield* parseMuseScore(chunks);
    else if (kind === 'gpx') yield* parseGpif(chunkIter(gpxScoreBytes(await collect(chunks, GP_LIMIT))));
    else if (kind === 'gpbin') yield* parseGuitarPro(await collect(chunks, GP_LIMIT));
    else if (kind === 'nwctxt') yield* parseNwctxt(chunks);
    else if (kind === 'nwc') yield* parseNwcBinary(chunks);
    else yield* parseMusicXml(chunks);
  })();
}

// Async generator of .hmpscore lines.
export async function* convertLines(src, fromExt) {
  const spill = new Spill();
  const staves = new Map(); // id -> staff record
  let info = { title: '', composer: '', lyricist: '', copyright: '' };
  const counts = new Map(); // id -> measures stored
  let maxN = 0, tmax = 0; const warns = new Set();
  try {
    try {
      for await (const it of neutralItems(src, fromExt)) {
        if (it.t === 'warn') warns.add(it.msg);
        else if (it.t === 'info') info = it;
        else if (it.t === 'staff') staves.set(it.id, it);
        else if (it.t === 'staffmeta') { const s = staves.get(it.id); if (s) { Object.assign(s, Object.fromEntries(Object.entries(it).filter(([k]) => k !== 't' && k !== 'id' && k !== 'x'))); if (it.x) s.x = Object.assign({}, s.x, it.x); }; }
        else if (it.t === 'm') {
          await spill.append(it.staff, JSON.stringify(it));
          const c = (counts.get(it.staff) || 0) + 1; counts.set(it.staff, c); if (c > maxN) maxN = c;
        }
      }
    } catch (e) {
      if (globalThis.HMP_SCORE_DEBUG) throw e;
      if (e instanceof ConvertError) throw e;
      throw new ConvertError(BAD_FILE);
    }
    if (!staves.size || !maxN) throw new ConvertError(BAD_FILE);
    const ids = [...staves.keys()].sort((a, b) => a - b);
    if (warns.size) info = { ...info, x: { ...(info.x || {}), warnings: [...warns] } };
    for (const l of headerLines(info, ids.map(i => staves.get(i)), maxN)) yield l;
    const iters = ids.map(i => spill.read(i)[Symbol.asyncIterator]());
    for (let n = 0; n < maxN; n++) {
      const row = [];
      for (let k = 0; k < ids.length; k++) {
        const r = await iters[k].next();
        row.push(r.done ? null : JSON.parse(r.value));
      }
      yield measureLine(n, ids, row, staves);
    }
  } finally { await spill.close(); }
}
