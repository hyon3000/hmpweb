// MIT License. Copyright (c) HMP Web contributors.
import { inflate } from '../office-region/flate.mjs?v=7806cbf2';
// Block padding follows the end of the deflate stream and strict inflaters (Firefox, Node) reject it. Finds the exact end of the stream: the
// smallest length that is not "truncated" (a longer cut fails with "input after the end", a shorter one with "end of input") and cuts there.
// The data itself is not recompressed. Unchanged when the stream is already clean or its end cannot be found.
const JUNK = /after the end|trailing|junk/i;
async function probe(d, n) { try { await inflate(d.subarray(0, n), { raw: true, max: 1 << 30 }); return 'ok'; } catch (e) { return JUNK.test((e?.code || '') + ' ' + (e?.message || '')) ? 'long' : 'short'; } }
export async function tidyDeflate(data) {
  if (await probe(data, data.length) === 'ok') return data;
  let lo = 1, hi = data.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (await probe(data, mid) === 'short') lo = mid + 1; else hi = mid; }
  return lo < data.length && await probe(data, lo) === 'ok' ? data.slice(0, lo) : data;
}
// Same job for a stream that lives on disk (a Blob/File): nothing is held in memory (the inflated bytes are thrown away as they come).
// The padding after a deflate stream is a few bytes (DES 8, AES 16), so only the last `window` lengths are tried: -> the clean length.
async function probeBlob(b, n) {
  try { const r = b.slice(0, n).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader(); for (;;) { const { done } = await r.read(); if (done) break; } return 'ok'; }
  catch (e) { return JUNK.test((e?.code || '') + ' ' + (e?.message || '')) ? 'long' : 'short'; }
}
export async function tidyDeflateLength(blob, window = 32) {
  if (await probeBlob(blob, blob.size) === 'ok') return blob.size;
  let lo = Math.max(1, blob.size - window), hi = blob.size;
  while (lo < hi) { const mid = Math.floor((lo + hi) / 2); if (await probeBlob(blob, mid) === 'short') lo = mid + 1; else hi = mid; }
  return lo < blob.size && await probeBlob(blob, lo) === 'ok' ? lo : blob.size;
}
