/* HMP CRC-32 (IEEE 802.3, the ZIP/PNG polynomial). MIT, own code. One shared table and update loop for the lazily loaded
   converters (hmp-pcb-gerber.js, hmp-raster-svg.js). update() takes and returns the running (not yet inverted) state:
   start from 0xffffffff, finish with (state ^ 0xffffffff) >>> 0. */
(function (g) {
  'use strict';
  if (g.HmpCrc32) return;
  const table = Uint32Array.from({ length: 256 }, (_, i) => { let c = i; for (let j = 0; j < 8; j++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const update = (c, u8) => { for (let i = 0; i < u8.length; i++) c = table[(c ^ u8[i]) & 255] ^ (c >>> 8); return c; };
  g.HmpCrc32 = { table, update, of: u8 => (update(0xffffffff, u8) ^ 0xffffffff) >>> 0 };
})(globalThis);
