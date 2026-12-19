// Packs tests/sample.gpif into sample.gp (ZIP) and sample.gpx (BCFZ + BCFS): node gen-gpx.mjs <testsdir>
import fs from 'node:fs'; import zlib from 'node:zlib';
const dir = process.argv[2]; const xml = fs.readFileSync(dir + '/sample.gpif');
function zip(files) {
  const parts = [], cd = []; let off = 0;
  for (const [n, d] of files) {
    const nb = Buffer.from(n), c = zlib.deflateRawSync(d), crc = zlib.crc32 ? zlib.crc32(d) : 0;
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(8, 8); lh.writeUInt32LE(crc >>> 0, 14); lh.writeUInt32LE(c.length, 18); lh.writeUInt32LE(d.length, 22); lh.writeUInt16LE(nb.length, 26);
    parts.push(lh, nb, c);
    const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(8, 10); ch.writeUInt32LE(crc >>> 0, 16); ch.writeUInt32LE(c.length, 20); ch.writeUInt32LE(d.length, 24); ch.writeUInt16LE(nb.length, 28); ch.writeUInt32LE(off, 42);
    cd.push(ch, nb); off += 30 + nb.length + c.length;
  }
  const cdb = Buffer.concat(cd), end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(cdb.length, 12); end.writeUInt32LE(off, 16);
  return Buffer.concat([...parts, cdb, end]);
}
fs.writeFileSync(dir + '/sample.gp', zip([['Content/score.gpif', xml], ['Content/BinaryStylesheet', Buffer.from('x')]]));
// BCFS: sector 0 header, sector 1 = file entry, sector 2.. data
const S = 0x1000, nsec = 1 + Math.ceil(xml.length / S);
const bcfs = Buffer.alloc(S * (1 + nsec)); bcfs.write('BCFS', 0);
const e = S; bcfs.writeInt32LE(2, e); bcfs.write('score.gpif', e + 4); bcfs.writeInt32LE(xml.length, e + 0x8c);
for (let i = 0; i < nsec - 1; i++) bcfs.writeInt32LE(2 + i, e + 0x94 + 4 * i);
xml.copy(bcfs, 2 * S);
// BCFZ: literal runs (<=3 bytes) with a back-reference every time the previous 3 bytes repeat; bits MSB first
const bits = []; const put = (v, n) => { for (let i = n - 1; i >= 0; i--) bits.push((v >> i) & 1); }; const putRev = (v, n) => { for (let i = 0; i < n; i++) bits.push((v >> i) & 1); };
let p = 0;
while (p < bcfs.length) {
  // try a match of >= 8 bytes within the previous 4000 bytes
  let best = 0, bo = 0; const lim = Math.max(0, p - 4000);
  if (p > 8) for (let q = p - 1; q >= lim && best < 60; q--) { let k = 0; while (p + k < bcfs.length && bcfs[q + k] === bcfs[p + k] && k < 60 && q + k < p) k++; if (k > best) { best = k; bo = p - q; } }
  if (best >= 8 && bo < 4096) { bits.push(1); put(12, 4); putRev(bo, 12); putRev(best, 12); p += best; }
  else { const n = Math.min(3, bcfs.length - p); bits.push(0); putRev(n, 2); for (let i = 0; i < n; i++) put(bcfs[p + i], 8); p += n; }
}
while (bits.length % 8) bits.push(0);
const out = Buffer.alloc(8 + bits.length / 8); out.write('BCFZ', 0); out.writeUInt32LE(bcfs.length, 4);
for (let i = 0; i < bits.length; i++) out[8 + (i >> 3)] |= bits[i] << (7 - (i & 7));
fs.writeFileSync(dir + '/sample.gpx', out);
