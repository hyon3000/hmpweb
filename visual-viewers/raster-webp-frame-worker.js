'use strict';
// Worker for raster-webp-anim.js: decodes ONE huge animated-WebP frame (a standalone WebP made of the frame's ALPH/VP8/VP8L chunks) with the
// bounded row decoders that also open huge still WebPs (raster-webp-ll.js lossless, raster-webp-vp8.js lossy + ALPH) and box-averages the rows
// on the fly into a small RGBA picture. The full-size frame never exists in memory (or on disk): only the decoder's own windows and the reduced result.
// Message in: {id, blob, w, h, rw, rh}  (w x h = frame size, rw x rh = wanted size). Out: {id, rgba: ArrayBuffer} or {id, error, unsupported}.
importScripts('./raster-webp-ll.js', './raster-webp-vp8.js');
// A sink the decoders write rows to (write(u8,{at}) with whole RGBA rows); a restart from row 0 (the lossy decoder's JS retry) clears the state.
function reducer(W, H, rw, rh, spare) {
  const rowBytes = W * 4, out = spare && spare.byteLength === rw * rh * 4 ? new Uint8ClampedArray(spare) : new Uint8ClampedArray(rw * rh * 4), acc = new Uint32Array(rw * 4), xmap = new Int32Array(W), colCnt = new Uint32Array(rw);
  for (let x = 0; x < W; x++) { const t = Math.min(rw - 1, Math.floor(x * rw / W)); xmap[x] = t * 4; colCnt[t]++; }
  let cur = -1, rowsIn = 0, next = 0;
  const flush = () => {
    if (cur < 0) return;
    for (let t = 0; t < rw; t++) { const n = rowsIn * colCnt[t] || 1, o = (cur * rw + t) * 4, a = t * 4; for (let c = 0; c < 4; c++) out[o + c] = (acc[a + c] + (n >> 1)) / n; }
    acc.fill(0); rowsIn = 0;
  };
  return {
    write(u8, { at }) {
      let y = Math.floor(at / rowBytes);
      if (y < next) { out.fill(0); acc.fill(0); cur = -1; rowsIn = 0; }   // restart
      const rows = Math.floor(u8.length / rowBytes);
      for (let r = 0; r < rows; r++, y++) {
        const ty = Math.min(rh - 1, Math.floor(y * rh / H));
        if (ty !== cur) { flush(); cur = ty; }
        let o = r * rowBytes;
        for (let x = 0; x < W; x++, o += 4) { const a = xmap[x]; acc[a] += u8[o]; acc[a + 1] += u8[o + 1]; acc[a + 2] += u8[o + 2]; acc[a + 3] += u8[o + 3]; }
        rowsIn++;
      }
      next = y; return u8.length;
    },
    close() { },
    finish() { flush(); cur = -1; return out; },
  };
}
let spare = null; // a result buffer handed back by the player, reused for the next frame
const ac = new AbortController();
self.onmessage = async ({ data: m }) => {
  if (m.give) { spare = m.give; return; }
  try {
    const red = reducer(m.w, m.h, m.rw, m.rh, spare), opts = { sink: red };
    let info = await self.HMPRasterWebpLL.open(m.blob, ac.signal, opts);
    if (!info) info = await self.HMPRasterWebpVP8.open(m.blob, ac.signal, opts);
    if (!info) { self.postMessage({ id: m.id, error: 'frame type', unsupported: true }); return; }
    if (info.width !== m.w || info.height !== m.h) throw Error('frame size mismatch');
    spare = null; const out = red.finish(); self.postMessage({ id: m.id, rgba: out.buffer }, [out.buffer]);
  } catch (e) { self.postMessage({ id: m.id, error: String(e?.message ?? e) }); }
};
