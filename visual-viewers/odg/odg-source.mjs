// HMP drawing renderer: package access. ODG/OTG are ZIP packages (content.xml, styles.xml, Pictures/...), FODG is one flat XML file.
// Everything is read as streams from the File; nothing is loaded whole except small parts (styles, one picture).
import { openZip } from '../office-region/xlsx-region.mjs?v=328752b0';
const PAT = new TextEncoder().encode('<draw:page');
const MAX_SMALL = 96 << 20;
export class OdgError extends Error { constructor(code, msg) { super(msg || code); this.code = code; } }
async function head(file, n = 4096) { return new Uint8Array(await file.slice(0, Math.min(n, file.size)).arrayBuffer()); }
export async function openSource(file) {
  if (!file || file.size < 8) throw new OdgError('empty');
  const h = await head(file);
  if (h[0] === 0x50 && h[1] === 0x4b) {
    let zip;
    try { zip = await openZip(file); } catch (e) { throw new OdgError('zip', String(e?.message || e)); }
    let ents;
    try { ents = await zip.find(['content.xml', 'styles.xml', 'META-INF/manifest.xml', 'mimetype']); } catch (e) { throw new OdgError('zip', String(e?.message || e)); }
    const src = { kind: 'zip', file, zip, ents, encrypted: false };
    const man = ents.get('META-INF/manifest.xml');
    if (man && man.usize < (8 << 20)) {
      try { const t = new TextDecoder().decode(await readAll(src, man, 8 << 20)); if (/<manifest:encryption-data|manifest:algorithm-name/.test(t)) src.encrypted = true; } catch {}
    }
    if (!ents.get('content.xml')) { if (src.encrypted) return src; throw new OdgError('nocontent'); }
    src.content = ents.get('content.xml');
    src.contentSize = src.content.usize;
    return src;
  }
  // flat XML: must look like XML and contain office:document
  const t = new TextDecoder('utf-8').decode(h);
  if (!/<\s*(\?xml|office:document|!--)/.test(t.slice(0, 2048)) && t.indexOf('<') < 0) throw new OdgError('notxml');
  if (h[0] === 0xff || h[0] === 0xfe) throw new OdgError('utf16');
  return { kind: 'flat', file, contentSize: file.size };
}
export async function readAll(src, entry, max = MAX_SMALL) {
  if (entry.usize > max) throw new OdgError('toolarge');
  const out = new Uint8Array(entry.usize); let pos = 0;
  const r = (await src.zip.stream(entry)).getReader();
  for (;;) { const { value, done } = await r.read(); if (done) break; if (pos + value.length > out.length) throw new OdgError('zip'); out.set(value, pos); pos += value.length; }
  return pos === out.length ? out : out.subarray(0, pos);
}
export async function readPart(src, name, max = 32 << 20) {
  if (src.kind !== 'zip') return null;
  name = name.replace(/^\.\//, '');
  let e = src.ents.get(name);
  if (!e) { const m = await src.zip.find([name]); e = m.get(name); if (e) src.ents.set(name, e); }
  if (!e) return null;
  return readAll(src, e, max);
}
// Async iterator over the bytes of the main document from byte offset `start` (uncompressed coordinates).
export async function* contentBytes(src, start = 0, signal) {
  if (src.kind === 'flat') {
    const reader = src.file.slice(start).stream().getReader();
    try { for (;;) { signal?.throwIfAborted(); const { value, done } = await reader.read(); if (done) return; yield value; } } finally { try { reader.cancel(); } catch {} }
    return;
  }
  const e = src.content;
  if (e.method === 0) {
    const s = await src.zip.memberStart(e);
    const reader = src.file.slice(s + start, s + e.csize).stream().getReader();
    try { for (;;) { signal?.throwIfAborted(); const { value, done } = await reader.read(); if (done) return; yield value; } } finally { try { reader.cancel(); } catch {} }
    return;
  }
  const reader = (await src.zip.stream(e)).getReader();
  let skip = start;
  try {
    for (;;) {
      signal?.throwIfAborted();
      const { value, done } = await reader.read();
      if (done) return;
      if (skip >= value.length) { skip -= value.length; continue; }
      yield skip ? value.subarray(skip) : value; skip = 0;
    }
  } finally { try { reader.cancel(); } catch {} }
}
export async function* stylesBytes(src) {
  const e = src.ents.get('styles.xml');
  if (!e) return;
  yield await readAll(src, e, MAX_SMALL);
}
// Scans for "<draw:page" start tags. Calls onBatch(Float64Array offsets) every ~80 ms; stopAfterFirst finishes at the first hit.
export async function scanPages(src, onBatch, { signal, stopAfterFirst = false, maxPages = 6_000_000 } = {}) {
  let carry = new Uint8Array(0), base = 0, batch = [], total = 0, last = Date.now();
  const flush = (force) => { if (batch.length && (force || Date.now() - last > 80)) { onBatch(Float64Array.from(batch)); batch = []; last = Date.now(); } };
  for await (const chunk of contentBytes(src, 0, signal)) {
    let buf = chunk;
    if (carry.length) { buf = new Uint8Array(carry.length + chunk.length); buf.set(carry); buf.set(chunk, carry.length); }
    const bufBase = base - carry.length;
    let i = 0; const lim = buf.length - PAT.length - 1;
    for (;;) {
      i = buf.indexOf(60, i);
      if (i < 0 || i > lim) break;
      let k = 1;
      while (k < PAT.length && buf[i + k] === PAT[k]) k++;
      if (k === PAT.length) {
        const c = buf[i + PAT.length];
        if (c === 32 || c === 62 || c === 47 || c === 10 || c === 13 || c === 9) {
          batch.push(bufBase + i); total++;
          if (stopAfterFirst) { flush(true); return total; }
          if (total >= maxPages) { flush(true); return total; }
        }
      }
      i++;
    }
    base += chunk.length;
    const keep = Math.min(buf.length, PAT.length);
    carry = buf.slice(buf.length - keep);
    if (!stopAfterFirst) flush(false);
  }
  flush(true);
  return total;
}
