// EXIF read / edit / build: camera-style blocks made here by hand in both byte orders (GPS with rationals, a maker note
// with absolute offsets into itself, an IFD1 thumbnail), location removal in place, orientation, thumbnail removal,
// damaged and looping blocks, XMP location removal.
import { parseExif, editExif, buildExif, unwrapExif, wrapExif, dropXmpGps, tiffHeader, readIfd, TAG } from '../exif.mjs?v=0';

const enc = new TextEncoder();
/** A camera-like EXIF block written byte by byte (not with the module's writer). Returns { bytes, at: { positions } }. */
export function cameraExif(le, { orientation = 6, lonRef = 'W', thumbnail = true, gps = true } = {}) {
  const b = new Uint8Array(8192), v = new DataView(b.buffer), at = {};
  const w16 = (o, x) => v.setUint16(o, x, le), w32 = (o, x) => v.setUint32(o, x, le);
  b.set(le ? [0x49, 0x49, 42, 0] : [0x4d, 0x4d, 0, 42]); w32(4, 8);
  let p = 8;
  const val = (type, values) => { // value bytes in this byte order
    if (type === 2) { const s = enc.encode(values + '\0'); return s; }
    if (type === 1 || type === 7) return Uint8Array.from(values);
    const size = { 3: 2, 4: 4, 5: 4 }[type], o = new Uint8Array(values.length * size), d = new DataView(o.buffer);
    values.forEach((x, i) => size === 2 ? d.setUint16(i * 2, x, le) : d.setUint32(i * 4, x, le));
    return o;
  };
  const patches = [];
  // writes a directory at p, its long values after it; entries: [tag, type, values] or [tag, 'ptr', name]
  const dir = (name, entries) => {
    const start = p; at[name] = start; w16(p, entries.length); p += 2;
    let extra = start + 2 + entries.length * 12 + 4;
    for (const [tag, type, values] of entries) {
      w16(p, tag);
      if (type === 'ptr') { w16(p + 2, 4); w32(p + 4, 1); patches.push([p + 8, values]); p += 12; continue; }
      const d = val(type, values), count = type === 5 ? d.length / 8 : type === 3 ? d.length / 2 : type === 4 ? d.length / 4 : d.length;
      w16(p + 2, type); w32(p + 4, count);
      if (d.length <= 4) b.set(d, p + 8);
      else { w32(p + 8, extra); b.set(d, extra); at[name + ':' + tag] = [extra, d.length]; extra += d.length + (d.length & 1); }
      p += 12;
    }
    at[name + ':next'] = p; w32(p, 0); p = extra;
  };
  dir('ifd0', [[0x010f, 2, 'Canon'], [0x0110, 2, 'Canon EOS R5'], ...(orientation ? [[0x0112, 3, [orientation]]] : []), [0x011a, 5, [72, 1]], [0x011b, 5, [72, 1]],
    [0x0128, 3, [2]], [0x0131, 2, 'Firmware 1.0.1'], [0x0132, 2, '2024:05:06 07:08:09'], [0x8769, 'ptr', 'exif'], ...(gps ? [[0x8825, 'ptr', 'gps']] : [])]);
  // maker note: an IFD of its own whose long values sit inside the note, at absolute offsets (as Canon writes them)
  const mnAt = () => at.mn;
  dir('exif', [[0x829a, 5, [1, 250]], [0x829d, 5, [28, 10]], [0x8827, 3, [400]], [0x9003, 2, '2024:05:06 07:08:09'], [0x927c, 'ptr', 'mnslot'],
    [0xa002, 4, [6000]], [0xa003, 4, [4000]], [0xa005, 'ptr', 'interop']]);
  { // the maker note value: 2 entries, one long string, one long array, offsets absolute
    const start = p; at.mn = start;
    w16(p, 2); const s = enc.encode('Private lens serial 0042\0'), arr = val(3, [11, 22, 33, 44, 55]);
    const sAt = start + 2 + 24 + 4, aAt = sAt + s.length + (s.length & 1);
    w16(p + 2, 0x0095); w16(p + 4, 2); w32(p + 6, s.length); w32(p + 10, sAt);
    w16(p + 14, 0x0001); w16(p + 16, 3); w32(p + 18, 5); w32(p + 22, aAt);
    w32(p + 26, 0); b.set(s, sAt); b.set(arr, aAt);
    p = aAt + arr.length; p += p & 1; at.mnLen = p - start;
  }
  dir('interop', [[0x0001, 2, 'R98'], [0x0002, 7, [0x30, 0x31, 0x30, 0x30]]]);
  if (gps) dir('gps', [[0x0000, 1, [2, 3, 0, 0]], [0x0001, 2, 'N'], [0x0002, 5, [37, 1, 33, 1, 1234, 100]], [0x0003, 2, lonRef], [0x0004, 5, [126, 1, 58, 1, 4321, 100]],
    [0x0005, 1, [0]], [0x0006, 5, [1234, 10]], [0x0007, 5, [7, 1, 8, 1, 9, 1]], [0x001d, 2, '2024:05:06']]);
  let thumb = null;
  if (thumbnail) {
    dir('ifd1', [[0x0103, 3, [6]], [0x011a, 5, [72, 1]], [0x011b, 5, [72, 1]], [0x0128, 3, [2]], [0x0201, 'ptr', 'thumb'], [0x0202, 4, [180]]]);
    thumb = new Uint8Array(180).map((_, i) => (i * 37 + 11) & 255); thumb[0] = 0xff; thumb[1] = 0xd8; thumb[178] = 0xff; thumb[179] = 0xd9;
    at.thumb = p; b.set(thumb, p); p += thumb.length;
    w32(at['ifd0:next'], at.ifd1);
  }
  for (const [o, name] of patches) {
    if (name === 'mnslot') { w16(o - 6, 7); w32(o - 4, at.mnLen); w32(o, at.mn); continue; }   // the maker note entry: UNDEFINED, its length
    w32(o, at[name]);
  }
  return { bytes: b.slice(0, p), at, thumb };
}
const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

export default async function (t) {
  for (const le of [true, false]) {
    const tag = le ? 'II' : 'MM', lonRef = le ? 'W' : 'E';
    const { bytes, at, thumb } = cameraExif(le, { lonRef });
    const x = parseExif(bytes);
    t.eq([x.byteOrder, x.make, x.model, x.orientation, x.software, x.dateTime, x.dateTimeOriginal, x.iso, x.width, x.height, x.damaged],
      [tag, 'Canon', 'Canon EOS R5', 6, 'Firmware 1.0.1', '2024:05:06 07:08:09', '2024:05:06 07:08:09', 400, 6000, 4000, false], `${tag}: camera fields read`);
    t.near([x.exposureTime, x.fNumber], [0.004, 2.8], 1e-12, `${tag}: rationals read`);
    const lat = 37 + 33 / 60 + 12.34 / 3600, lon = (126 + 58 / 60 + 43.21 / 3600) * (lonRef === 'W' ? -1 : 1);
    t.ok(x.hasGps && x.gps && Math.abs(x.gps.lat - lat) < 1e-9 && Math.abs(x.gps.lon - lon) < 1e-9 && Math.abs(x.gps.alt - 123.4) < 1e-9, `${tag}: GPS position read (${JSON.stringify(x.gps)})`);
    t.eq(x.resolution, { x: 72, y: 72, unit: 'inch' }, `${tag}: resolution read`);
    t.ok(x.thumbnail && x.thumbnail.offset === at.thumb && same(x.thumbnail.bytes, thumb), `${tag}: thumbnail found`);
    t.ok(x.hasMakerNote && x.ifds.gps.length === 9 && x.ifds.interop.length === 2 && x.ifds.ifd1.length === 6, `${tag}: all directories listed`);

    // location removed in place, orientation set
    const before = bytes.slice(), out = editExif(bytes, { dropGps: true, orientation: 1 });
    t.ok(same(bytes, before), `${tag}: the input is not changed`);
    t.eq(out.length, bytes.length, `${tag}: same length after removing the location (nothing moves)`);
    const y = parseExif(out);
    t.ok(!y.hasGps && y.gps === null && y.ifds.gps.length === 0 && !y.damaged, `${tag}: no location left`);
    t.eq([y.orientation, y.make, y.model, y.dateTime, y.iso, y.width], [1, 'Canon', 'Canon EOS R5', '2024:05:06 07:08:09', 400, 6000], `${tag}: other fields kept`);
    t.eq(y.ifds.ifd0.length, x.ifds.ifd0.length - 1, `${tag}: one entry fewer in IFD0`);
    t.ok(y.thumbnail && y.thumbnail.offset === at.thumb && same(y.thumbnail.bytes, thumb), `${tag}: thumbnail kept in place`);
    t.ok(same(out.subarray(at.mn, at.mn + at.mnLen), bytes.subarray(at.mn, at.mn + at.mnLen)), `${tag}: maker note unchanged at the same offset`);
    const h = tiffHeader(out), mn = readIfd(h, out, at.mn);
    t.eq([mn.entries[0].value, mn.entries[1].value], ['Private lens serial 0042', [11, 22, 33, 44, 55]], `${tag}: maker note offsets still point at its data`);
    const gpsEnd = at.gps + 2 + 9 * 12 + 4, zeroed = [[at.gps, gpsEnd], ...[2, 4, 6, 7, 0x1d].map(k => at['gps:' + k]).map(([o, n]) => [o, o + n])];
    t.ok(zeroed.every(([s, e]) => out.subarray(s, e).every(v => v === 0)), `${tag}: GPS directory and its values are zeros`);
    const ifd0End = at['ifd0:next'] + 4;
    let outside = true;
    for (let i = 0; i < out.length; i++) {
      if ((i >= at.ifd0 && i < ifd0End) || zeroed.some(([s, e]) => i >= s && i < e)) continue;
      if (out[i] !== bytes[i]) { outside = false; break; }
    }
    t.ok(outside, `${tag}: nothing else changed`);
    const ifd0 = readIfd(h, out, at.ifd0);
    t.ok(!ifd0.entries.some(e => e.tag === TAG.GPSIFD) && ifd0.next === at.ifd1, `${tag}: IFD0 still points at IFD1`);

    // orientation only
    const o3 = parseExif(editExif(bytes, { dropGps: false, orientation: 3 }));
    t.ok(o3.orientation === 3 && o3.hasGps && Math.abs(o3.gps.lat - lat) < 1e-9, `${tag}: orientation set, location kept when asked`);
    // thumbnail dropped: the block gets shorter, the rest stays readable
    const nt = editExif(bytes, { dropGps: true, dropThumbnail: true }), z = parseExif(nt);
    t.ok(nt.length < bytes.length - 180 && z.thumbnail === null && z.ifds.ifd1.length === 0 && !z.damaged && z.make === 'Canon' && z.hasMakerNote, `${tag}: thumbnail dropped (${bytes.length} -> ${nt.length} bytes)`);
    t.ok(same(nt.subarray(at.mn, at.mn + at.mnLen), bytes.subarray(at.mn, at.mn + at.mnLen)), `${tag}: maker note kept when the thumbnail goes`);
    const zk = parseExif(editExif(bytes, { dropGps: false, dropThumbnail: true }));
    t.ok(zk.hasGps && zk.gps && zk.thumbnail === null && !zk.damaged, `${tag}: thumbnail dropped, location kept`);
    // orientation missing: IFD0 rewritten at the end with it
    const no = cameraExif(le, { orientation: 0 }), added = editExif(no.bytes, { orientation: 8 }), a = parseExif(added);
    t.ok(a.orientation === 8 && !a.hasGps && a.make === 'Canon' && a.thumbnail && same(a.thumbnail.bytes, no.thumb) && !a.damaged, `${tag}: missing orientation added`);
    t.eq(editExif(no.bytes, { dropGps: false, orientation: 1 }).length, no.bytes.length, `${tag}: orientation 1 needs no new entry`);
    // JPEG form keeps its header
    const w = editExif(wrapExif(bytes), { orientation: 1 });
    t.ok(String.fromCharCode(...w.subarray(0, 4)) === 'Exif' && same(unwrapExif(w), out), `${tag}: "Exif\\0\\0" form kept`);
    // a new block from the entries
    const built = buildExif({ ifd0: x.ifds.ifd0, exif: x.ifds.exif, gps: x.ifds.gps, interop: x.ifds.interop }, { littleEndian: !le }), r = parseExif(built);
    t.ok(r.byteOrder === (le ? 'MM' : 'II') && r.make === 'Canon' && r.orientation === 6 && Math.abs(r.gps.lat - lat) < 1e-9 && Math.abs(r.gps.lon - lon) < 1e-9 && r.iso === 400
      && Math.abs(r.exposureTime - 0.004) < 1e-12 && r.ifds.interop.length === 2 && !r.damaged, `${tag}: buildExif writes the same values in the other byte order`);
    // damage: every cut length, never throws
    let threw = false, damagedSeen = 0;
    for (let n = 0; n < bytes.length; n += 3) {
      try { const p = parseExif(bytes.subarray(0, n)); if (p.damaged) damagedSeen++; editExif(bytes.subarray(0, n), { dropGps: true, orientation: 1, dropThumbnail: true }); } catch { threw = true; }
    }
    t.ok(!threw && damagedSeen > 0, `${tag}: cut-short blocks are read without errors`);
    let threw2 = false;
    for (let k = 0; k < 400; k++) { // random bytes changed
      const c = bytes.slice(); for (let j = 0; j < 8; j++) c[(k * 131 + j * 977) % c.length] ^= (k * 7 + j * 13) & 255;
      try { parseExif(c); editExif(c, { dropGps: true, orientation: 1, dropThumbnail: true }); } catch { threw2 = true; }
    }
    t.ok(!threw2, `${tag}: corrupted blocks are read without errors`);
  }
  // a directory chain that loops back to itself
  const loop = cameraExif(true, { thumbnail: false }).bytes, lv = new DataView(loop.buffer);
  const n0 = lv.getUint16(8, true); lv.setUint32(8 + 2 + n0 * 12, 8, true);
  const L = parseExif(loop);
  t.ok(L.make === 'Canon' && L.ifds.ifd1.length === 0, 'a looping IFD chain ends');
  t.eq(editExif(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9])), null, 'not EXIF at all: null (leave it out)');
  t.eq(parseExif(new Uint8Array(0)).damaged, true, 'empty block: damaged, no error');
  // XMP location
  const xmp = '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:exif="http://ns.adobe.com/exif/1.0/" xmlns:drone-dji="http://www.dji.com/drone-dji/1.0/" exif:GPSLatitude="37,33.2N" exif:ExposureTime="1/250" drone-dji:GpsLongitude=\'126.97\' drone-dji:FlightYawDegree="1.5"><exif:GPSLongitude>126,58.7E</exif:GPSLongitude><exif:GPSAltitude rdf:resource="x"/><exif:FNumber>28/10</exif:FNumber></rdf:Description></rdf:RDF></x:xmpmeta>';
  const nx = dropXmpGps(xmp);
  t.ok(!/gps/i.test(nx.replace(/xmlns:[\w-]+="[^"]*"/g, '')) && nx.includes('exif:ExposureTime="1/250"') && nx.includes('<exif:FNumber>28/10</exif:FNumber>') && nx.includes('FlightYawDegree') && nx.includes('xmlns:exif='), 'XMP: location removed, the rest kept');
}
