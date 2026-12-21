// One-off helper (MIT): turns assets/fonts/Bravura.woff2 into assets/fonts/Bravura.otf so the PDF exporter can embed a glyph subset
// (browsers cannot inflate Brotli natively). Only works for fonts whose tables are NOT transformed (CFF fonts: no glyf/loca/hmtx transform).
// Usage: node woff2-cff-to-otf.mjs in.woff2 out.otf
import fs from 'node:fs'; import zlib from 'node:zlib';
const KNOWN = ['cmap','head','hhea','hmtx','maxp','name','OS/2','post','cvt ','fpgm','glyf','loca','prep','CFF ','VORG','EBDT','EBLC','gasp','hdmx','kern','LTSH','PCLT','VDMX','vhea','vmtx','BASE','GDEF','GPOS','GSUB','EBSC','JSTF','MATH','CBDT','CBLC','COLR','CPAL','SVG ','sbix','acnt','avar','bdat','bloc','bsln','cvar','fdsc','feat','fmtx','fvar','gvar','hsty','just','lcar','mort','morx','opbd','prop','trak','Zapf','Silf','Glat','Gloc','Feat','Sill'];
export function convert(b) {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength); if (dv.getUint32(0) !== 0x774F4632) throw Error('not a WOFF2 file');
  const flavor = dv.getUint32(4), n = dv.getUint16(12), comp = dv.getUint32(20); let o = 48; const tabs = [];
  const u128 = () => { let v = 0; for (let i = 0; i < 5; i++) { const c = b[o++]; v = v * 128 + (c & 127); if (!(c & 128)) break; } return v; };
  for (let i = 0; i < n; i++) { const fl = b[o++]; let tag = KNOWN[fl & 63]; if ((fl & 63) === 63) { tag = String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]); o += 4; } const xf = (fl >> 6) & 3, ol = u128(); let tl = ol; const transformed = (tag === 'glyf' || tag === 'loca') ? xf !== 3 : xf !== 0; if (transformed) { if (tag === 'hmtx' || tag === 'glyf' || tag === 'loca') throw Error('transformed table ' + tag + ': only CFF fonts are supported'); tl = u128(); } tabs.push({ tag, ol, tl }); }
  const data = zlib.brotliDecompressSync(b.subarray(o, o + comp)); let p = 0;
  const sorted = tabs.map(t => { const d = data.subarray(p, p + t.tl); p += t.tl; return { tag: t.tag, d }; }).sort((a, c) => a.tag < c.tag ? -1 : 1);
  const hdr = 12 + 16 * sorted.length; let off = hdr; for (const t of sorted) { t.off = off; off += (t.d.length + 3) & ~3; }
  const out = Buffer.alloc(off), od = new DataView(out.buffer, out.byteOffset); od.setUint32(0, flavor); od.setUint16(4, sorted.length);
  const sr = 2 ** Math.floor(Math.log2(sorted.length)) * 16; od.setUint16(6, sr); od.setUint16(8, Math.log2(sr / 16)); od.setUint16(10, sorted.length * 16 - sr);
  sorted.forEach((t, i) => { const e = 12 + 16 * i; out.write(t.tag, e, 'latin1'); let s = 0; const pad = Buffer.concat([t.d, Buffer.alloc((4 - t.d.length % 4) % 4)]); for (let k = 0; k < pad.length; k += 4) s = (s + pad.readUInt32BE(k)) >>> 0; od.setUint32(e + 4, s); od.setUint32(e + 8, t.off); od.setUint32(e + 12, t.d.length); pad.copy(out, t.off); });
  return out;
}
if (process.argv[2]) fs.writeFileSync(process.argv[3], convert(fs.readFileSync(process.argv[2])));
