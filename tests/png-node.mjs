// Test-only PNG helpers for node (the page uses HMPStreamPNG and the canvas): a decoder for 8-bit PNGs without interlace.
import zlib from 'node:zlib';
export function decodePngNode(b) {
  let o = 8, w, h, ct, idat = [], plte = null, trns = null;
  while (o < b.length) { const n = b[o] * 16777216 + b[o + 1] * 65536 + b[o + 2] * 256 + b[o + 3], t = String.fromCharCode(b[o + 4], b[o + 5], b[o + 6], b[o + 7]), d = b.subarray(o + 8, o + 8 + n); o += 12 + n;
    if (t === 'IHDR') { w = d[0] * 16777216 + d[1] * 65536 + d[2] * 256 + d[3]; h = d[4] * 16777216 + d[5] * 65536 + d[6] * 256 + d[7]; if (d[8] !== 8 || d[12]) throw Error('png: only 8-bit non-interlaced'); ct = d[9]; }
    else if (t === 'IDAT') idat.push(d); else if (t === 'PLTE') plte = d; else if (t === 'tRNS') trns = d; else if (t === 'IEND') break; }
  const raw = zlib.inflateSync(Buffer.concat(idat)), bpp = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[ct], stride = w * bpp, out = new Uint8ClampedArray(w * h * 4);
  const prev = new Uint8Array(stride); let cur = new Uint8Array(stride);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)], src = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let i = 0; i < stride; i++) { const a = i >= bpp ? cur[i - bpp] : 0, up = prev[i], c = i >= bpp ? prev[i - bpp] : 0; let v = src[i];
      if (f === 1) v += a; else if (f === 2) v += up; else if (f === 3) v += (a + up) >> 1; else if (f === 4) { const p = a + up - c, pa = Math.abs(p - a), pb = Math.abs(p - up), pc = Math.abs(p - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? up : c; } cur[i] = v & 255; }
    for (let x = 0; x < w; x++) { const q = (y * w + x) * 4, s = x * bpp;
      if (ct === 6) { out.set(cur.subarray(s, s + 4), q); } else if (ct === 2) { out[q] = cur[s]; out[q + 1] = cur[s + 1]; out[q + 2] = cur[s + 2]; out[q + 3] = 255; }
      else if (ct === 0) { out[q] = out[q + 1] = out[q + 2] = cur[s]; out[q + 3] = 255; } else if (ct === 4) { out[q] = out[q + 1] = out[q + 2] = cur[s]; out[q + 3] = cur[s + 1]; }
      else { const v = cur[s]; out[q] = plte[v * 3]; out[q + 1] = plte[v * 3 + 1]; out[q + 2] = plte[v * 3 + 2]; out[q + 3] = trns && v < trns.length ? trns[v] : 255; } }
    prev.set(cur);
  }
  return { width: w, height: h, data: out };
}
