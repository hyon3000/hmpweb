/* The one WAV/RF64 header writer of HMP Web (pure, dependency free). Loads as a classic script, with importScripts in workers,
 * in Node (vm context or require) and, through a side-effect import, in ES modules; it defines globalThis.HmpWavHeader.
 * make({frames | dataBytes, rate, channels, bits = 16, float = false, extra = 0, rf64 = false}) -> Uint8Array(44) or Uint8Array(80) for RF64.
 *   extra = bytes that follow the sample data inside the RIFF chunk (pad byte, marker/region chunks).
 *   rf64  = the caller decides (forced, or the file would pass 4 GB); the 32-bit size fields then hold 0xFFFFFFFF and a 'ds64' chunk holds the real sizes.
 *   junk  = write the plain RIFF header 80 bytes long, with a 'JUNK' chunk where RF64 keeps 'ds64': a recorder that rewrites its header in place reserves 80 bytes and can still switch to RF64 at the end. */
(function (g) {
  'use strict';
  function make(o) {
    const channels = o.channels | 0, bits = o.bits || 16, bps = bits / 8, rate = o.rate, extra = o.extra || 0, rf64 = !!o.rf64;
    const data = o.dataBytes != null ? o.dataBytes : o.frames * channels * bps, frames = o.frames != null ? o.frames : data / (channels * bps);
    const junk = !!o.junk && !rf64, hl = rf64 || junk ? 80 : 44, b = new Uint8Array(hl), d = new DataView(b.buffer);
    const tx = (p, s) => { for (let i = 0; i < s.length; i++) b[p + i] = s.charCodeAt(i); }, u32 = (p, v) => d.setUint32(p, v, true), u16 = (p, v) => d.setUint16(p, v, true);
    let q = 12;
    if (rf64) {
      tx(0, 'RF64'); u32(4, 0xffffffff); tx(8, 'WAVE'); tx(12, 'ds64'); u32(16, 28);
      d.setBigUint64(20, BigInt(hl - 8 + data + extra), true); d.setBigUint64(28, BigInt(data), true); d.setBigUint64(36, BigInt(frames), true); u32(44, 0); q = 48;
    } else { tx(0, 'RIFF'); u32(4, hl - 8 + data + extra); tx(8, 'WAVE'); if (junk) { tx(12, 'JUNK'); u32(16, 28); q = 48; } }
    tx(q, 'fmt '); u32(q + 4, 16); u16(q + 8, o.float ? 3 : 1); u16(q + 10, channels); u32(q + 12, rate); u32(q + 16, rate * channels * bps); u16(q + 20, channels * bps); u16(q + 22, bits);
    tx(q + 24, 'data'); u32(q + 28, rf64 ? 0xffffffff : data);
    return b;
  }
  g.HmpWavHeader = { make };
})(typeof globalThis !== 'undefined' ? globalThis : self);
