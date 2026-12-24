// doc-edit-zip.mjs writePatched: a name the package does not have yet is ADDED as a new entry (pictures put into a document),
// next to replaced parts and byte-for-byte copied ones. Synthetic package only. Run: node test-zip-add-entry.mjs
import { readDirectory, readEntry, writePatched } from './visual-viewers/doc-edit-zip.mjs?v=5c98d3c5';
import { deflateRawSync } from 'node:zlib';

let bad = 0, good = 0; const check = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (c) good++; else bad++; };
const enc = new TextEncoder(), dec = new TextDecoder();
const crcTable = new Uint32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = b => { let c = ~0; for (const x of b) c = crcTable[(c ^ x) & 255] ^ (c >>> 8); return ~c >>> 0; };
// a small package written the classic way: mimetype stored first, the rest deflated
function makeZip(files) {
  const parts = [], cds = []; let pos = 0;
  for (const [name, text, store] of files) {
    const data = enc.encode(text), body = store ? data : new Uint8Array(deflateRawSync(data)), nb = enc.encode(name);
    const h = new Uint8Array(30 + nb.length), v = new DataView(h.buffer);
    v.setUint32(0, 0x04034b50, true); v.setUint16(4, 20, true); v.setUint16(8, store ? 0 : 8, true); v.setUint32(14, crc(data), true);
    v.setUint32(18, body.length, true); v.setUint32(22, data.length, true); v.setUint16(26, nb.length, true); h.set(nb, 30);
    const c = new Uint8Array(46 + nb.length), w = new DataView(c.buffer);
    w.setUint32(0, 0x02014b50, true); w.setUint16(4, 20, true); w.setUint16(6, 20, true); w.setUint16(10, store ? 0 : 8, true); w.setUint32(16, crc(data), true);
    w.setUint32(20, body.length, true); w.setUint32(24, data.length, true); w.setUint16(28, nb.length, true); w.setUint32(42, pos, true); c.set(nb, 46);
    parts.push(h, body); cds.push(c); pos += h.length + body.length;
  }
  const cdLen = cds.reduce((n, c) => n + c.length, 0), e = new Uint8Array(22), ev = new DataView(e.buffer);
  ev.setUint32(0, 0x06054b50, true); ev.setUint16(8, files.length, true); ev.setUint16(10, files.length, true); ev.setUint32(12, cdLen, true); ev.setUint32(16, pos, true);
  return new Blob([...parts, ...cds, e]);
}
const src = makeZip([['mimetype', 'application/vnd.oasis.opendocument.text', true], ['content.xml', '<office:document-content>' + 'x'.repeat(5000) + '</office:document-content>'], ['META-INF/manifest.xml', '<manifest:manifest/>']]);
let seed = 2463534242; const png = new Uint8Array(2000).map(() => (seed ^= seed << 13, seed ^= seed >>> 17, seed ^= seed << 5, seed >>> 0) & 255);   // incompressible bytes, like a PNG
const dir = await readDirectory(src), chunks = [];
const n = await writePatched(dir, new Map([['META-INF/manifest.xml', enc.encode('<manifest:manifest><manifest:file-entry manifest:full-path="Pictures/p1.png"/></manifest:manifest>')], ['Pictures/p1.png', png], ['Pictures/한글.png', png.slice(0, 900)]]), async b => chunks.push(b instanceof Blob ? new Uint8Array(await b.arrayBuffer()) : b));
const out = new Blob(chunks), d2 = await readDirectory(out);
check(out.size === n, 'the byte count returned is the size written (' + n + ')');
check(d2.entries.map(e => e.name).join(',') === 'mimetype,content.xml,META-INF/manifest.xml,Pictures/p1.png,Pictures/한글.png', 'new entries come after the existing ones, in the order given: ' + d2.entries.map(e => e.name).join(','));
check(d2.entries[0].method === 0 && d2.entries[0].lho === 0, 'mimetype stays first and stored');
check(dec.decode(await readEntry(d2, 'content.xml')) === '<office:document-content>' + 'x'.repeat(5000) + '</office:document-content>', 'an untouched part is copied unchanged');
check(dec.decode(await readEntry(d2, 'META-INF/manifest.xml')).includes('Pictures/p1.png'), 'a replaced part has its new content');
const p1 = await readEntry(d2, 'Pictures/p1.png'), p2 = await readEntry(d2, 'Pictures/한글.png');
check(p1 && p1.length === png.length && p1.every((x, i) => x === png[i]), 'the new picture reads back byte for byte');
check(d2.byName.get('Pictures/p1.png').method === 0, 'incompressible new data is stored, not deflated');
check(p2 && p2.length === 900, 'a new entry with a non-ASCII (UTF-8) name reads back');
check(d2.byName.get('Pictures/한글.png').flags & 0x0800, 'the UTF-8 name flag is set on new entries');
const n2 = await writePatched(d2, new Map(), async () => {});
check(n2 === out.size, 'a package with added entries can itself be patched again (same size when nothing changes)');
console.log(bad ? 'FAILED ' + bad : 'all ' + good + ' passed'); process.exit(bad ? 1 : 0);
