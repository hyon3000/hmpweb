// Synthetic PSD/PSB builder for tests (independent of Paint's writer). Composite image only, optional resources / layer section filler.
// makePsd({width,height,depth=8,mode=3,channels,rle=false,psb=false,pix:(c,x,y)=>value,layerFiller?:Uint8Array,resources?:Uint8Array,colorMode?:Uint8Array})
const be = (n, bytes) => { const o = new Uint8Array(bytes); for (let i = bytes - 1; i >= 0; i--) { o[i] = n % 256; n = Math.floor(n / 256); } return o; };
const cat = (...a) => { const n = a.reduce((s, x) => s + x.length, 0), o = new Uint8Array(n); let p = 0; for (const x of a) { o.set(x, p); p += x.length; } return o; };
export function packbits(row) {
  const out = []; let i = 0;
  while (i < row.length) {
    let run = 1; while (i + run < row.length && run < 128 && row[i + run] === row[i]) run++;
    if (run >= 2) { out.push(257 - run, row[i]); i += run; } else { let j = i + 1; while (j < row.length && j - i < 128 && row[j] !== row[j - 1]) j++; if (j < row.length && row[j] === row[j - 1]) j--; if (j === i) j = i + 1; out.push(j - i - 1, ...row.subarray(i, j)); i = j; }
  }
  return Uint8Array.from(out);
}
export function makePsd(o) {
  const { width, height, depth = 8, mode = 3, rle = false, psb = false } = o, channels = o.channels ?? (mode === 1 ? 1 : 3), bps = depth / 8;
  const parts = [new TextEncoder().encode('8BPS'), be(psb ? 2 : 1, 2), new Uint8Array(6), be(channels, 2), be(height, 4), be(width, 4), be(depth, 2), be(mode, 2)];
  const cm = o.colorMode || new Uint8Array(0); parts.push(be(cm.length, 4), cm);
  const rs = o.resources || new Uint8Array(0); parts.push(be(rs.length, 4), rs);
  const lf = o.layerFiller || new Uint8Array(0); parts.push(be(lf.length, psb ? 8 : 4), lf);
  parts.push(be(rle ? 1 : 0, 2));
  const rows = [];
  for (let c = 0; c < channels; c++) for (let y = 0; y < height; y++) { const r = new Uint8Array(width * bps); for (let x = 0; x < width; x++) { const v = o.pix(c, x, y); if (bps === 1) r[x] = v; else { r[2 * x] = v >> 8; r[2 * x + 1] = v & 255; } } rows.push(r); }
  if (!rle) parts.push(...rows);
  else { const enc = rows.map(packbits); parts.push(...enc.map(e => be(e.length, psb ? 4 : 2)), ...enc); }
  return cat(...parts);
}
export const resourceBlock = (id, payload) => { const pad = payload.length & 1 ? 1 : 0; return cat(new TextEncoder().encode('8BIM'), be(id, 2), new Uint8Array([0, 0]), be(payload.length, 4), payload, new Uint8Array(pad)); };
