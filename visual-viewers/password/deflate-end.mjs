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
// Same job for a stream that lives on disk (a Blob/File), without inflating anything: the deflate blocks are walked symbol by symbol (no output, no
// window, so memory stays at one 1 MiB read buffer whatever the size) and the end of the last block is the clean length. Written after zlib's puff.c.
// -> the length in bytes, or blob.size when the data is not a deflate stream this walk understands (the caller then keeps it unchanged).
const LEXT = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0], DEXT = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
const ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];
function huff(lengths, n) { const count = new Uint16Array(16), symbol = new Uint16Array(n), offs = new Uint16Array(16); for (let i = 0; i < n; i++) count[lengths[i]]++; for (let l = 1; l < 15; l++) offs[l + 1] = offs[l] + count[l]; for (let i = 0; i < n; i++) if (lengths[i]) symbol[offs[lengths[i]]++] = i; return { count, symbol }; }
let FIXED = null;
const fixed = () => FIXED ||= { lit: huff(Uint8Array.from({ length: 288 }, (_, i) => i < 144 ? 8 : i < 256 ? 9 : i < 280 ? 7 : 8), 288), dist: huff(new Uint8Array(30).fill(5), 30) };
export async function deflateEndLength(blob) {
  const STEP = 1 << 20, size = blob.size; let buf = new Uint8Array(0), base = 0, p = 0; // buf = bytes from `base`; p = bit position inside buf
  const load = async (abs, bit = 0) => { base = abs; buf = new Uint8Array(await blob.slice(abs, Math.min(size, abs + STEP)).arrayBuffer()); p = bit; };
  const ensure = async () => { const at = base + (p >> 3); if ((p >> 3) + 16 > buf.length && base + buf.length < size) await load(at, p & 7); };
  const bit = () => { const i = p >> 3; if (i >= buf.length) throw new RangeError('end'); const v = (buf[i] >> (p & 7)) & 1; p++; return v; };
  const bits = n => { let v = 0; for (let k = 0; k < n; k++) v |= bit() << k; return v; };
  const decode = h => { let code = 0, first = 0, index = 0; for (let len = 1; len <= 15; len++) { code |= bit(); const c = h.count[len]; if (code - c < first) return h.symbol[index + (code - first)]; index += c; first += c; first <<= 1; code <<= 1; } throw new RangeError('code'); };
  try {
    await load(0);
    for (let last = 0; !last;) {
      await ensure(); last = bit(); const type = bits(2);
      if (type === 0) {
        p = (p + 7) & ~7; await ensure(); const i = p >> 3; if (i + 4 > buf.length) throw new RangeError('end');
        const len = buf[i] | (buf[i + 1] << 8); if ((len ^ 0xffff) !== (buf[i + 2] | (buf[i + 3] << 8))) throw new RangeError('stored');
        const next = base + i + 4 + len; if (next > size) throw new RangeError('end'); if (last) return next; await load(next); continue;
      }
      let t;
      if (type === 1) t = fixed();
      else if (type === 2) {
        const nlen = bits(5) + 257, ndist = bits(5) + 1, ncode = bits(4) + 4; if (nlen > 286 || ndist > 30) throw new RangeError('table');
        const cl = new Uint8Array(19); for (let k = 0; k < ncode; k++) cl[ORDER[k]] = bits(3);
        const ch = huff(cl, 19), lens = new Uint8Array(nlen + ndist);
        for (let k = 0; k < nlen + ndist;) {
          await ensure(); const sym = decode(ch);
          if (sym < 16) lens[k++] = sym;
          else { let prev = 0, rep; if (sym === 16) { if (!k) throw new RangeError('table'); prev = lens[k - 1]; rep = 3 + bits(2); } else if (sym === 17) rep = 3 + bits(3); else rep = 11 + bits(7); if (k + rep > nlen + ndist) throw new RangeError('table'); while (rep--) lens[k++] = prev; }
        }
        t = { lit: huff(lens.subarray(0, nlen), nlen), dist: huff(lens.subarray(nlen), ndist) };
      } else throw new RangeError('type');
      for (;;) { // symbols of one block: 16 bytes of look-ahead cover the longest one (15 + 5 + 15 + 13 bits)
        await ensure(); const sym = decode(t.lit);
        if (sym === 256) break;
        if (sym < 256) continue;
        if (sym > 285) throw new RangeError('symbol'); bits(LEXT[sym - 257]); const d = decode(t.dist); if (d > 29) throw new RangeError('distance'); bits(DEXT[d]);
      }
    }
    return base + ((p + 7) >> 3);
  } catch (e) { if (e instanceof RangeError) return size; throw e; }
}
export const tidyDeflateLength = deflateEndLength;
