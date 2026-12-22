import { hex, RAW_CHOICES, ARCH } from './exe-core.mjs?v=eb1f56c6';
// Raw firmware images, Intel HEX and Motorola S-record. File is read once (<= 64 MB for text formats), the image is kept as a Blob.
export async function sniffText(src) {
  const u = await src.read(0, 64); const t = String.fromCharCode(...u);
  if (/^:[0-9A-Fa-f]{10}/.test(t)) return 'ihex'; if (/^S[0-9]/.test(t) && /^S[0-9][0-9A-Fa-f]{4}/.test(t)) return 'srec'; return null;
}
const hb = (s, i) => parseInt(s.substr(i, 2), 16);
export async function parseImageText(src, kind) {
  if (src.size > 64 << 20) return { error: 'This hex file is larger than 64 MB. Convert it to a raw binary to view it.' };
  const text = new TextDecoder('latin1').decode(await src.read(0, src.size)); const segs = []; let cur = null, up = 0, entry = null, bad = 0, lines = 0;
  const put = (addr, bytes) => { if (cur && cur.addr + cur.len === addr) { cur.parts.push(bytes); cur.len += bytes.length; } else { cur = { addr, len: bytes.length, parts: [bytes] }; segs.push(cur); } };
  for (const ln of text.split(/\r?\n/)) { if (!ln) continue; lines++;
    if (kind === 'ihex') { if (ln[0] !== ':' || ln.length < 11) { bad++; continue; } const n = hb(ln, 1), a = hb(ln, 3) << 8 | hb(ln, 5), t = hb(ln, 7); if (ln.length < 11 + n * 2) { bad++; continue; }
      if (t === 0) { const b = new Uint8Array(n); for (let i = 0; i < n; i++) b[i] = hb(ln, 9 + i * 2); put(up + a, b); } else if (t === 2) up = (hb(ln, 9) << 8 | hb(ln, 11)) * 16; else if (t === 4) up = (hb(ln, 9) << 8 | hb(ln, 11)) * 65536; else if (t === 5) entry = (hb(ln, 9) * 16777216) + (hb(ln, 11) << 16 | hb(ln, 13) << 8 | hb(ln, 15)); else if (t === 3) entry = (hb(ln, 9) << 8 | hb(ln, 11)) * 16 + (hb(ln, 13) << 8 | hb(ln, 15)); }
    else { if (ln[0] !== 'S' || ln.length < 8) { bad++; continue; } const t = ln[1]; const al = t === '1' ? 2 : t === '2' ? 3 : t === '3' ? 4 : 0; const n = hb(ln, 2); let a = 0; for (let i = 0; i < al; i++) a = a * 256 + hb(ln, 4 + i * 2);
      if (al && '123'.includes(t)) { const dl = n - al - 1; const b = new Uint8Array(Math.max(0, dl)); for (let i = 0; i < dl; i++) b[i] = hb(ln, 4 + al * 2 + i * 2); put(a, b); } else if ('789'.includes(t)) { const l2 = t === '7' ? 4 : t === '8' ? 3 : 2; let e = 0; for (let i = 0; i < l2; i++) e = e * 256 + hb(ln, 4 + i * 2); entry = e; } } }
  if (!segs.length) return { error: 'No data records were found in this file.' };
  const parts = [], sections = []; let off = 0;
  segs.sort((a, b) => a.addr - b.addr); segs.forEach((s, i) => { sections.push({ name: 'seg' + i + '@' + s.addr.toString(16), va: s.addr, vsize: s.len, off, fsize: s.len, r: true, w: false, x: true, nobits: false, type: 'data record' }); for (const p of s.parts) parts.push(p); off += s.len; });
  return { blob: new Blob(parts), sections, entry, bad, lines };
}
// Heuristic architecture guess from the first 256 KB.
export function guessArch(u) {
  const D = new DataView(u.buffer, u.byteOffset, u.byteLength); const n = u.length & ~3; const sc = {}; const add = (k, v) => sc[k] = (sc[k] || 0) + v;
  for (let i = 0; i < n; i += 4) { const w = D.getUint32(i, true), b = D.getUint32(i, false);
    if (w === 0xd65f03c0) add('aarch64', 8); if ((w >>> 26) === 0x25) add('aarch64', 1); if ((w & 0xffe0ffe0) === 0xa9a003e0) add('aarch64', 0); if ((w >>> 24) === 0x94) add('aarch64', 1); if ((w & 0xfffffc1f) === 0xd61f0000) add('aarch64', 2); if ((w & 0xff0003e0) === 0x910003e0) add('aarch64', 2);
    if (w === 0xe12fff1e) add('arm', 8); if ((w >>> 24) === 0xeb) add('arm', 2); if ((w >>> 20) === 0xe92) add('arm', 2); if ((w >>> 28) === 0xe && (w >>> 20 & 0xf) >= 5 && (w >>> 26 & 3) === 1) add('arm', .2);
    if (w === 0x00008067 || w === 0x8082 || (w & 0x7f) === 0x6f) add('riscv64', 1); if (w === 0x00008067) add('riscv64', 8);
    if (b === 0x03e00008 || w === 0x03e00008) add(b === 0x03e00008 ? 'mips32be' : 'mips32', 8); if ((b >>> 26) === 3) add('mips32be', .08); if ((w >>> 26) === 3) add('mips32', .08);
    if (b === 0x4e800020) add('ppc32', 8); if ((b >>> 26) === 18 && (b & 3) === 1) add('ppc32', 1); }
  for (let i = 0; i + 1 < u.length; i += 2) { const h = u[i] | u[i + 1] << 8; if (h === 0x4770) add('thumb', 6); if ((h & 0xff00) === 0xb500) add('thumb', 3); if ((h & 0xff00) === 0xbd00) add('thumb', 3); if ((h & 0xf800) === 0xf000) add('thumb', .5); }
  for (let i = 0; i + 3 < u.length; i++) { const b = u[i]; if (b === 0xc3 || b === 0xc2) add('x86_64', .6); if (b === 0x55 && u[i + 1] === 0x48 && u[i + 2] === 0x89 && u[i + 3] === 0xe5) add('x86_64', 10); if (b === 0x55 && u[i + 1] === 0x89 && u[i + 2] === 0xe5) add('x86_32', 8); if (b === 0xf3 && u[i + 1] === 0x0f && u[i + 2] === 0x1e && u[i + 3] === 0xfa) add('x86_64', 10); if (b === 0xe8) add('x86_64', .3); if (b === 0x48 && (u[i + 1] === 0x8b || u[i + 1] === 0x89 || u[i + 1] === 0x8d)) add('x86_64', 1.2); if (b === 0xcc) add('x86_64', .1); }
  // Cortex-M vector table: initial SP in SRAM, reset vector odd and in flash
  if (u.length >= 8) { const sp = D.getUint32(0, true), rv = D.getUint32(4, true); if ((sp >>> 24) === 0x20 && (rv & 1) && (rv >>> 24) <= 0x08) add('thumb', 200); }
  let best = null, bv = 0; for (const k in sc) if (sc[k] > bv) { bv = sc[k]; best = k; } const cortexM = u.length >= 8 && (D.getUint32(0, true) >>> 24) === 0x20 && (D.getUint32(4, true) & 1);
  return { arch: bv > 3 ? best : 'x86_64', confident: bv > 12, scores: sc, cortexM: !!cortexM };
}
export function rawModel(src, arch, base, extra = {}) {
  const key = ARCH[arch] ? arch : 'x86_64'; const M = { format: 'RAW', fmtName: extra.fmtName || 'Raw binary image', archKey: key, bits: ARCH[key].bits, le: true, imageBase: base, entry: extra.entry != null ? extra.entry : base, sections: extra.sections || [{ name: '.image', va: base, vsize: src.size, off: 0, fsize: src.size, r: true, w: false, x: true, nobits: false, type: 'raw' }], funcs: [], symbols: [], imports: [], exports: [], headers: [], gotMap: new Map(), info: [], rawChoice: true };
  M.info = [['Format', M.fmtName], ['Architecture', ARCH[key].name + (extra.auto ? ' (auto-detected)' : ' (your choice)')], ['Base address', hex(base)], ['Size', String(src.size) + ' bytes']];
  if (extra.note) M.info.push(['Note', extra.note]);
  return M;
}
