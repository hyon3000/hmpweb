// JPEG and WebP metadata: segments read and replaced without touching the scans, ICC split into ordered chunks, EXIF too
// big for a segment, extended XMP, Adobe / JFIF headers; WebP simple to extended format, flags, sizes, padding, damage.
import { readJpegMeta, writeJpegMeta, jpegSegments, iccSegments, JPEG_LIMITS, readWebpMeta, writeWebpMeta, webpChunks } from '../jpeg-meta.mjs?v=0';
import { parseExif } from '../exif.mjs?v=0';
import { cameraExif } from './exif.mjs?v=0';

const cat = (...p) => { const a = p.map(x => x instanceof Uint8Array ? x : Uint8Array.from(x)); const o = new Uint8Array(a.reduce((s, x) => s + x.length, 0)); let k = 0; for (const x of a) { o.set(x, k); k += x.length; } return o; };
const seg = (m, payload) => cat([0xff, m, (payload.length + 2) >> 8, (payload.length + 2) & 255], payload);
const str = s => Uint8Array.from(s, c => c.charCodeAt(0));
/** A valid 8 x 8 gray baseline JPEG (one block, DC 0, end of block): a decoder shows flat gray. extra = segments after SOI. */
export function tinyJpeg(extra = [], { sof = 0xc0, trailer = [] } = {}) {
  const dqt = seg(0xdb, cat([0], new Array(64).fill(1)));
  const sof0 = seg(sof, [8, 0, 8, 0, 8, 1, 1, 0x11, 0]);
  const dhtDc = seg(0xc4, cat([0x00, 1], new Array(15).fill(0), [0])), dhtAc = seg(0xc4, cat([0x10, 1], new Array(15).fill(0), [0]));
  const sos = seg(0xda, [1, 1, 0x00, 0, 63, 0]);
  return cat([0xff, 0xd8], ...extra, dqt, sof0, dhtDc, dhtAc, sos, [0x3f], [0xff, 0xd9], trailer);
}
const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
const scanOf = b => { const { sos } = jpegSegments(b); return b.subarray(sos); };
const fakeIcc = n => { const p = Uint8Array.from({ length: n }, (_, i) => (i * 31 + 7) & 255); new DataView(p.buffer).setUint32(0, n); p.set(str('acsp'), 36); return p; };

export default async function (t) {
  const icc = fakeIcc(150000), exif = cameraExif(false).bytes, xmp = '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"/></x:xmpmeta>';
  const jfif = seg(0xe0, cat(str('JFIF\0'), [1, 2, 1, 0, 150, 0, 150, 0, 0]));
  const src = tinyJpeg([jfif, seg(0xfe, str('made here'))], { trailer: str('TRAILER') });
  // write all three, read back
  const out = writeJpegMeta(src, { icc, exif, xmp }), m = readJpegMeta(out);
  t.ok(m.ok && same(m.icc, icc) && same(m.exif, exif) && m.xmp === xmp, 'ICC (3 segments), EXIF and XMP written and read back');
  t.ok(same(scanOf(out), scanOf(src)), 'scan data and the bytes after EOI copied byte for byte');
  const segs = jpegSegments(out).segments.map(s => s.marker.toString(16));
  t.eq(segs.slice(0, 6), ['e0', 'e1', 'e1', 'e2', 'e2', 'e2'], 'JFIF APP0 first, then EXIF, XMP and the ICC chunks');
  t.ok(m.density && m.density.x === 150 && m.density.unit === 'inch' && m.jfif.version === 1.02 && m.comments[0] === 'made here', 'JFIF density, version and comment read');
  t.ok(m.frame && m.frame.width === 8 && m.frame.height === 8 && m.frame.components === 1 && m.frame.process === 'baseline' && !m.frame.progressive, 'frame header read');
  t.eq(iccSegments(icc).map(s => [s[4 + 12], s[4 + 13], ((s[2] << 8) | s[3])]), [[1, 3, 65535], [2, 3, 65535], [3, 3, 150000 - 2 * JPEG_LIMITS.iccChunk + 16]], 'ICC chunks: sequence numbers, count, full segments');
  // replace one kind, keep the others; remove with null
  const again = writeJpegMeta(out, { xmp: '<y/>' }), r = readJpegMeta(again);
  t.ok(r.xmp === '<y/>' && same(r.icc, icc) && same(r.exif, exif) && jpegSegments(again).segments.filter(s => s.marker === 0xe1).length === 2, 'undefined keeps, a value replaces (one XMP segment)');
  const none = readJpegMeta(writeJpegMeta(out, { icc: null, exif: null, xmp: null }));
  t.ok(!none.icc && !none.exif && none.xmp === null && none.density.x === 150, 'null removes');
  // ICC chunks out of order are put back in order; a missing one leaves the profile out
  const parts = iccSegments(fakeIcc(140000));
  t.ok(same(readJpegMeta(tinyJpeg([parts[2], parts[0], parts[1]])).icc, fakeIcc(140000)), 'ICC chunks stored out of order are joined in sequence order');
  const miss = readJpegMeta(tinyJpeg([parts[0], parts[2]]));
  t.ok(miss.icc === null && miss.warnings.length === 1, 'an ICC chunk missing: profile left out with a note');
  // EXIF bigger than a segment: thumbnail dropped; still too big: left out with a note
  { const big = cameraExif(true).bytes, grown = new Uint8Array(70000); grown.set(big); // the thumbnail is the last thing; make it huge
    const x = parseExif(big), v = new DataView(grown.buffer), ifd1 = x.ifds.ifd1.find(e => e.tag === 0x0202);
    v.setUint32(ifd1.valueAt, 70000 - x.thumbnail.offset, true);
    const notes = [], w = readJpegMeta(writeJpegMeta(src, { exif: grown }, { notes }));
    t.ok(w.exif && w.exif.length < 65000 && parseExif(w.exif).make === 'Canon' && parseExif(w.exif).thumbnail === null && !notes.length, 'EXIF over 64 KB: written without its thumbnail');
    const huge = new Uint8Array(80000); huge.set(cameraExif(true, { thumbnail: false }).bytes); const n2 = [];
    const h2 = readJpegMeta(writeJpegMeta(src, { exif: Uint8Array.from(huge) }, { notes: n2 }));
    t.ok(h2.exif !== null || n2.length === 1, 'EXIF that cannot shrink: left out with a note, or kept when its tail is unused'); }
  { const n3 = []; readJpegMeta(writeJpegMeta(src, { xmp: 'x'.repeat(70000) }, { notes: n3 })); t.eq(n3.length, 1, 'XMP over 64 KB: left out with a note'); }
  // extended XMP, Adobe APP14, progressive
  { const guid = '0123456789ABCDEF0123456789ABCDEF', full = 'E'.repeat(100000), mk = (at, piece) => { const h = new Uint8Array(8); new DataView(h.buffer).setUint32(0, full.length); new DataView(h.buffer).setUint32(4, at); return seg(0xe1, cat(str('http://ns.adobe.com/xmp/extension/\0'), str(guid), h, str(piece))); };
    const main = seg(0xe1, cat(str('http://ns.adobe.com/xap/1.0/\0'), str(`<x xmpNote:HasExtendedXMP="${guid}"/>`)));
    const adobe = seg(0xee, cat(str('Adobe'), [0, 100, 0, 0, 0, 0, 2]));
    const e = readJpegMeta(tinyJpeg([main, mk(60000, full.slice(60000)), mk(0, full.slice(0, 60000)), adobe], { sof: 0xc2 }));
    t.ok(e.xmpExtended === full && e.adobe.transform === 2 && e.frame.progressive && e.frame.process === 'progressive', 'extended XMP joined, Adobe transform and progressive frame read'); }
  // damage never throws in the reader; the writer refuses non-JPEG bytes
  let threw = false;
  for (let n = 0; n < out.length; n += 997) try { readJpegMeta(out.subarray(0, n)); } catch { threw = true; }
  for (let k = 0; k < 200; k++) { const c = out.slice(); c[(k * 7919) % c.length] ^= 0xa5; try { readJpegMeta(c); writeJpegMeta(c, { icc }); } catch (e) { if (!e.friendly) threw = true; } }
  t.ok(!threw, 'cut or damaged JPEGs read and rewritten without errors');
  await t.throws(() => writeJpegMeta(new Uint8Array(10), { icc }), 'not a JPEG: friendly error', e => e.friendly);

  // ---- WebP ----
  const riff = (...chunks) => { const body = cat(str('WEBP'), ...chunks); const h = new Uint8Array(8); h.set(str('RIFF')); new DataView(h.buffer).setUint32(4, body.length, true); return cat(h, body); };
  const ch = (id, d) => { const h = new Uint8Array(8); h.set(str(id)); new DataView(h.buffer).setUint32(4, d.length, true); return cat(h, d, d.length & 1 ? [0] : []); };
  const vp8 = (w, h) => cat([0x50, 0x01, 0x00, 0x9d, 0x01, 0x2a, w & 255, w >> 8, h & 255, h >> 8], new Array(31).fill(0x11));   // 41 bytes: odd, padded
  const vp8l = (w, h, alpha) => { const v = (w - 1) | ((h - 1) << 14) | ((alpha ? 1 : 0) << 28); return cat([0x2f, v & 255, (v >>> 8) & 255, (v >>> 16) & 255, v >>> 24], new Array(20).fill(0x22)); };
  // simple lossy -> extended with all three
  const lossy = riff(ch('VP8 ', vp8(300, 200)));
  const wx = writeWebpMeta(lossy, { icc, exif: cat(str('Exif\0\0'), exif), xmp }), rx = readWebpMeta(wx), ids = webpChunks(wx).chunks.map(c => c.id);
  t.ok(rx.ok && same(rx.icc, icc) && same(rx.exif, exif) && rx.xmp === xmp && rx.width === 300 && rx.height === 200 && !rx.alpha && rx.extended, 'lossy WebP: VP8X made, ICC / EXIF / XMP read back, canvas size from the bitstream');
  t.eq(ids, ['VP8X', 'ICCP', 'VP8 ', 'EXIF', 'XMP '], 'WebP chunk order');
  const flags = webpChunks(wx).chunks[0].data[0];
  t.eq(flags, 0x20 | 0x08 | 0x04, 'VP8X flags: ICC, EXIF, XMP');
  t.eq(new DataView(wx.buffer).getUint32(4, true), wx.length - 8, 'RIFF size counts every chunk and padding byte');
  t.ok(same(webpChunks(wx).chunks[2].data, webpChunks(lossy).chunks[0].data), 'bitstream copied as it is');
  // lossless with the alpha hint, lossy + ALPH, animation, removal back to the simple format
  const ll = readWebpMeta(writeWebpMeta(riff(ch('VP8L', vp8l(64, 48, true))), { exif }));
  t.ok(ll.alpha && ll.lossless && ll.width === 64 && ll.height === 48 && (webpChunks(writeWebpMeta(riff(ch('VP8L', vp8l(64, 48, true))), { exif })).chunks[0].data[0] & 0x10), 'VP8L alpha hint sets the VP8X alpha flag');
  const withAlpha = riff(ch('VP8X', Uint8Array.of(0x10, 0, 0, 0, 99, 0, 0, 49, 0, 0)), ch('ALPH', new Uint8Array(13).fill(3)), ch('VP8 ', vp8(100, 50)));
  const wa = writeWebpMeta(withAlpha, { icc }), ra = readWebpMeta(wa);
  t.ok(ra.alpha && same(ra.icc, icc) && webpChunks(wa).chunks.map(c => c.id).join() === 'VP8X,ICCP,ALPH,VP8 ' && (webpChunks(wa).chunks[0].data[0] & 0x30) === 0x30, 'lossy with an alpha chunk: ICCP before ALPH, alpha and ICC flags');
  const stripped = writeWebpMeta(wa, { icc: null });
  t.ok(webpChunks(stripped).chunks.map(c => c.id).join() === 'VP8X,ALPH,VP8 ' && !readWebpMeta(stripped).icc, 'ICC removed, VP8X kept for the alpha chunk');
  const simple = writeWebpMeta(wx, { icc: null, exif: null, xmp: null });
  t.ok(webpChunks(simple).chunks.map(c => c.id).join() === 'VP8 ' && simple.length === lossy.length, 'all metadata removed: back to the simple format');
  const anim = riff(ch('VP8X', Uint8Array.of(0x02, 0, 0, 0, 9, 0, 0, 9, 0, 0)), ch('ANIM', new Uint8Array(6)), ch('ANMF', new Uint8Array(40).fill(5)), ch('ANMF', new Uint8Array(40).fill(6)));
  const wn = writeWebpMeta(anim, { xmp }), rn = readWebpMeta(wn);
  t.ok(rn.animated && rn.width === 10 && rn.xmp === xmp && webpChunks(wn).chunks.map(c => c.id).join() === 'VP8X,ANIM,ANMF,ANMF,XMP ' && (webpChunks(wn).chunks[0].data[0] & 0x06) === 0x06, 'animated WebP: frames kept, XMP added, flags');
  // damage
  let wthrew = false;
  for (let n = 0; n < wx.length; n += 101) try { readWebpMeta(wx.subarray(0, n)); } catch { wthrew = true; }
  t.ok(!wthrew && !readWebpMeta(wx.subarray(0, 60)).ok, 'cut-short WebP read without errors');
  await t.throws(() => writeWebpMeta(str('RIFF....WEBPJUNK'), { icc }), 'no picture chunk: friendly error', e => e.friendly);
}
