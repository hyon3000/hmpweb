// Legacy Word (.doc, MS-DOC in an MS-CFB container) -> editable document model.
// Reuses the viewer's own readers: cfb-range (container), legacy-doc-style (CHPX/PAPX + sprm decoding),
// legacy-doc-inheritance (style sheet), legacy-doc-resources (sections, pictures) and legacy-doc-dom
// (paragraph / table block builder). Everything above the byte level is new code.
import { openCfb } from '../../office-region/cfb-range.mjs?v=2bd701e9';
import { makeChpxReader, readDocFonts } from '../../office-region/legacy-doc-style.mjs?v=eb2326e8';
import { openDocStyles, applyCharacter } from '../../office-region/legacy-doc-inheritance.mjs?v=20b5c4d6';
import { openDocSections, readDocPicture } from '../../office-region/legacy-doc-resources.mjs?v=2da809af';
import { buildLegacyDocBlocks } from '../../office-region/legacy-doc-dom.mjs?v=a3a8f2cb';
import { grpprlAt, listInfo, readListKinds } from './doc-lists.mjs?v=c323b2fa';
import { Rec, kids, findAll, parseOpt, shapeHead, cropOf, bstore, reader as blipReader, blipSource } from '../common/officeart.mjs?v=0';
import { EditLimitError, memPart, readStream, toBlob, u16, u32, i32, imageInfo } from '../common/bytes.mjs?v=2922f7f6';

export const limits = Object.freeze({
  maxBytes: Number.MAX_SAFE_INTEGER, // no size cap: big files are read in pieces (streams with random access, one picture at a time)
  maxChars: 16_000_000,            // main-story characters
  maxMediaBytes: 48 * 1024 * 1024, // decoded pictures kept in memory (a file over MEM_STREAM bytes keeps none: each picture is read again when it is written)
  maxPictureBytes: 16 * 1024 * 1024,
});
export const TOO_BIG = 'This Word file is too large to edit here. You can still view it normally.';
const MEM_STREAM = 16 * 1024 * 1024; // a stream up to this size is read into memory once; a bigger one is read in pieces on demand

const DEFAULT_GEOMETRY = { width: 12240, height: 15840, left: 1800, right: 1800, top: 1440, bottom: 1440 };
const GEO_KEYS = ['width', 'height', 'left', 'right', 'top', 'bottom', 'columnGap', 'columnsMinusOne', 'orientation'];

function fibLayout(w) {
  const ok = (v, m) => { if (!v) throw new Error(m); };
  ok(w.length > 200 && u16(w, 0) === 0xa5ec && u16(w, 2) >= 0xc1, 'Not a Word 97+ document');
  const flags = u16(w, 10);
  ok(!(flags & 0x0100), 'This Word file is password protected, so it cannot be edited.');
  ok(!(flags & 0x8000), 'Unsupported Word file');
  let p = 32;
  const csw = u16(w, p); p += 2 + csw * 2;
  const clw = u16(w, p); p += 2;
  ok(clw >= 4, 'Word FIB');
  const ccpText = u32(w, p + 12), ccpFtn = u32(w, p + 16), ccpHdd = u32(w, p + 20);
  p += clw * 4;
  const cb = u16(w, p);
  ok(cb >= 34, 'Word FIB pairs');
  const pair = (n) => w.subarray(p + 2 + n * 8, p + 10 + n * 8);
  return { tableName: flags & 0x200 ? '1Table' : '0Table', ccpText, ccpFtn, ccpHdd, pair };
}

function parsePieces(t, clx) {
  const fc = u32(clx), len = u32(clx, 4);
  if (fc + len > t.length) throw new Error('Word CLX');
  let pos = fc; const end = fc + len;
  while (pos < end) {
    const tag = t[pos++];
    if (tag === 1) pos += 2 + u16(t, pos);
    else if (tag === 2) {
      const n = u32(t, pos), base = pos + 4;
      if (n < 4 || (n - 4) % 12 || base + n > end) throw new Error('Word piece table');
      const count = (n - 4) / 12, pieces = [];
      for (let i = 0; i < count; i++) {
        const raw = u32(t, base + 4 * (count + 1) + 8 * i + 2), compressed = !!(raw & 0x40000000);
        pieces.push({ cp0: u32(t, base + 4 * i), cp1: u32(t, base + 4 * i + 4), compressed, offset: (raw & 0x3fffffff) / (compressed ? 2 : 1) });
      }
      return pieces;
    } else throw new Error('Word CLX record');
  }
  return [];
}

const cp1252 = new TextDecoder('windows-1252'), utf16 = new TextDecoder('utf-16le');

/** A stream as a random-access part: small ones from memory, big ones read on demand in 64 KB steps. */
async function partOf(stream) {
  if (!stream) return null;
  if (stream.size <= MEM_STREAM) return memPart(await readStream(stream, MEM_STREAM));
  return { size: stream.size, async read(p, n) { if (n <= 65536) return stream.read(p, n); const out = new Uint8Array(n); for (let o = 0; o < n; o += 65536) out.set(await stream.read(p + o, Math.min(65536, n - o)), o); return out; } };
}
const readAll = async (part, p, n) => (n <= 0 ? new Uint8Array(0) : part.read(p, n));
const pair2 = (fc, len) => { const b = new Uint8Array(8); new DataView(b.buffer).setUint32(0, fc, true); new DataView(b.buffer).setUint32(4, len, true); return b; };
// The paragraph-property reader of doc-lists.mjs, on random-access parts: the bin table is read once, the 512-byte pages on demand.
async function rawPapxOf(wp, tp, pair) {
  const base = u32(pair, 0), len = u32(pair, 4);
  if (len < 12 || len % 8 !== 4 || base + len > tp.size) return async () => null;
  const plc = await readAll(tp, base, len), count = (len - 4) / 8, fc = (i) => u32(plc, 4 * i);
  let page = null;
  return async (at) => {
    if (!(page && at >= page.start && at < page.end)) {
      let a = 0, b = count;
      while (a < b) { const m = (a + b) >> 1; if (fc(m + 1) <= at) a = m + 1; else b = m; }
      if (a >= count || fc(a) > at) return null;
      const pn = u32(plc, 4 * (count + 1) + 4 * a) & 0x3fffff;
      if (pn * 512 + 512 > wp.size) return null;
      const data = await wp.read(pn * 512, 512), n = data[511];
      if (!n || 4 * (n + 1) + n * 13 > 511) return null;
      page = { data, n, start: u32(data, 0), end: u32(data, 4 * n) };
    }
    return grpprlAt(page, at);
  };
}

/**
 * Opens a .doc for reading by character position: readRange(a, b, {media, lazyMedia}) -> blocks of the model for the characters [a, b).
 * Streams of the file are read on demand (random access), so the cost of a call depends on the range, not on the size of the file.
 * load() reads the whole text through it; the page-by-page view (office-region/mount-legacy-doc.mjs) reads one range per page on screen.
 */
/**
 * A file seen through a small block cache. The CFB reader asks for 512-byte sectors one by one, and in a browser every file read is a trip to
 * another process (milliseconds, much more on a busy machine): a part of a 350 MB file took thousands of reads. Reads are made in 64 KB
 * blocks instead, the last 256 kept; a big read (a picture) goes straight to the file.
 */
function cachedFile(file) {
  const B = 65536, MAX = 256, blocks = new Map();
  const block = async (i) => {
    let p = blocks.get(i);
    if (p) { blocks.delete(i); blocks.set(i, p); return p; }
    p = file.slice(i * B, Math.min(file.size, (i + 1) * B)).arrayBuffer().then((b) => new Uint8Array(b));
    blocks.set(i, p); p.catch(() => blocks.delete(i));
    if (blocks.size > MAX) blocks.delete(blocks.keys().next().value);
    return p;
  };
  return {
    size: file.size, name: file.name,
    slice(a, b) {
      b = Math.min(b ?? file.size, file.size);
      return { async arrayBuffer() {
        if (b - a > 2 * B) return file.slice(a, b).arrayBuffer();
        const out = new Uint8Array(Math.max(0, b - a));
        for (let i = Math.floor(a / B), pos = a; pos < b; i++) {
          const blk = await block(i), from = pos - i * B, take = Math.min(b - pos, blk.length - from);
          if (take <= 0) break;
          out.set(blk.subarray(from, from + take), pos - a); pos += take;
        }
        return out.buffer;
      } };
    },
  };
}

export async function openDocReader(rawFile, { signal } = {}) {
  const file = cachedFile(rawFile);
  const warnings = [];
  const cfb = await openCfb(file, signal);
  const wStream = await cfb.open('WordDocument');
  if (!wStream) throw new Error('This does not look like a Word document.');
  const wp = await partOf(wStream);
  const fib = fibLayout(await wp.read(0, Math.min(wp.size, 8192)));
  const tStream = await cfb.open(fib.tableName);
  if (!tStream) throw new Error('Word table stream missing');
  const tp = await partOf(tStream);
  const dStream = await cfb.open('Data'), dp = dStream ? await partOf(dStream) : null;
  if (fib.ccpText > limits.maxChars) throw new EditLimitError('This Word file has too much text to edit here. You can still view it normally.');

  const clx = fib.pair(33);
  const pieces = parsePieces(await readAll(tp, u32(clx, 0), u32(clx, 4)), pair2(0, u32(clx, 4)));
  const styles = await openDocStyles(tp, fib.pair(1));
  const sections = await openDocSections(wp, tp, fib.pair(6));
  const fonts = await readDocFonts(tp, fib.pair(15));
  const chpx = await makeChpxReader(wp, tp, fib.pair(12), {});
  const papx = await makeChpxReader(wp, tp, fib.pair(13), { paragraph: true, dataStream: dp });
  if (!chpx || !papx) warnings.push('Character or paragraph formatting tables are damaged; text kept, formatting lost.');
  const rawPapx = await rawPapxOf(wp, tp, fib.pair(13));
  let listKinds = new Map();
  { // the list tables: one window of the table stream holds both, offsets shifted
    const pl = fib.pair(73), pf = fib.pair(74), lb = u32(pl, 0), ll = u32(pl, 4), fb = u32(pf, 0), fl = u32(pf, 4);
    if (ll && fl) {
      const lo = Math.min(lb, fb), hi = Math.min(tp.size, Math.max(lb + ll, fb + fl) + 262144);
      if (hi > lo && hi - lo <= 64 * 1024 * 1024) listKinds = readListKinds(await readAll(tp, lo, hi - lo), pair2(lb - lo, ll), pair2(fb - lo, fl));
    }
  }
  const styleMemo = new Map();
  const st = { mediaBytes: 0, droppedPictures: 0, droppedObjects: 0 };
  let droppedPictures = 0, droppedObjects = 0, geometryMemo = null, media = [], lazyMedia = false;
  const para = async (id) => { let v = styleMemo.get(id); if (!v) { v = await styles.resolve(id ?? 0); styleMemo.set(id ?? 0, v); } return v; };
  const geometryAt = async (cp) => {
    const g = await sections.at(cp);
    if (!g) return geometryMemo ?? { number: 1, ...DEFAULT_GEOMETRY };
    if (geometryMemo && geometryMemo.number === g.number) return geometryMemo;
    const out = { number: g.number };
    for (const k of GEO_KEYS) out[k] = Number.isFinite(g[k]) && (g[k] !== 0 || ['columnsMinusOne', 'orientation', 'columnGap'].includes(k)) ? g[k] : DEFAULT_GEOMETRY[k];
    if (g.orientation === 1 && out.width < out.height) [out.width, out.height] = [out.height, out.width];
    return (geometryMemo = out);
  };
  const EXT = { 'image/png': 'png', 'image/jpeg': 'jpeg', 'image/x-emf': 'emf', 'image/x-wmf': 'wmf', 'image/bmp': 'bmp' };
  // One picture of the file: its place in the Data stream is `offset`. lazyMedia: nothing is kept but how to read it again (one picture at a time in memory).
  async function pictureAt(offset, charCp) {
    try {
      const read = () => readDocPicture(dp, offset, { maxBytes: limits.maxPictureBytes, maxPixels: 64_000_000 });
      const r = lazyMedia ? await readDocPicture(dp, offset, { maxBytes: limits.maxPictureBytes, maxPixels: 64_000_000, peek: true }) : await read(); // lazy: only the picture's head is read (its size and shape), the rest when it is written
      if (!r) { droppedPictures++; return null; }
      const mime = r.blob.type, wTw = r.width > 0 && r.width < 31680 ? r.width : r.pixels[0] * 15, hTw = r.height > 0 && r.height < 31680 ? r.height : r.pixels[1] * 15;
      if (lazyMedia) media.push({ id: `m${media.length}`, mime, ext: EXT[mime] || 'png', bytes: null, size: r.size ?? r.blob.size, pixels: r.pixels, load: async () => new Uint8Array(await (await read()).blob.arrayBuffer()) });
      else {
        const bytes = new Uint8Array(await r.blob.arrayBuffer());
        if (st.mediaBytes + bytes.length > limits.maxMediaBytes) { droppedPictures++; return null; }
        st.mediaBytes += bytes.length;
        media.push({ id: `m${media.length}`, mime, ext: EXT[mime] || 'png', bytes, pixels: r.pixels });
      }
      return { media: media.length - 1, width: wTw, height: hTw, cp: charCp };
    } catch { droppedPictures++; return null; }
  }


  // ---- floating pictures (MS-DOC PlcfSpa + MS-ODRAW drawing layer): the shared Office Art reader, rebuild/common/officeart.mjs ----
  // The anchors (character 0x08 in the text) come from PlcfSpaMom (body) and PlcfSpaHdr (headers), the shapes from the OfficeArtContent at
  // fcDggInfo of the table stream, the pictures from its BStore: each BLIP is read from the WordDocument stream only when it is needed.
  let floatsP = null, blipRd = null;
  const floatMap = () => (floatsP ??= buildFloats().catch((e) => { warnings.push('Some floating pictures could not be read.'); return new Map(); }));
  async function buildFloats() {
    const out = new Map(), dgg = fib.pair(50), dfc = u32(dgg, 0), dlen = u32(dgg, 4);
    if (!dlen || dfc + dlen > tp.size || dlen > 128 * 1024 * 1024) return out;
    const buf = await readAll(tp, dfc, dlen);
    const head = new Rec(buf, 0, buf.length);
    if (head.type !== 0xf000) return out;
    const store = [...kids(buf, head)].find((r) => r.type === 0xf001), blips = store ? bstore(buf, store) : [];
    // one drawing per story kind: the first is the body, the second the headers and footers
    const dgs = []; for (let q = head.end; q + 9 <= buf.length;) { q += 1; let r; try { r = new Rec(buf, q, buf.length); } catch { break; } if (r.type !== 0xf002) break; dgs.push(r); q = r.end; }
    const shapes = [new Map(), new Map()];
    dgs.slice(0, 2).forEach((dg, di) => {
      let z = 0;
      for (const sp of findAll(buf, dg, 0xf004)) {
        let id = null, props = null;
        for (const k of kids(buf, sp)) { if (k.type === 0xf00a) id = shapeHead(buf, k).id; else if (k.type === 0xf00b) props = parseOpt(buf, k); }
        z++;
        if (id == null || !props || !props.blip.has(0x104)) continue;
        const pib = props.get(0x104); if (pib < 1 || !blips[pib - 1]) continue;
        shapes[di].set(id, { blip: blips[pib - 1], crop: cropOf(props), z, buf });
      }
    });
    if (!shapes[0].size && !shapes[1].size) return out;
    blipRd = wStream.size <= MEM_STREAM ? wp : blipReader(file, { cfb, entry: await cfb.lookup(cfb.root, 'WordDocument') });
    const origin = fib.ccpText + fib.ccpFtn;
    for (const [di, pr] of [[0, fib.pair(40)], [1, fib.pair(41)]]) {
      const base = u32(pr, 0), len = u32(pr, 4); if (len < 34 || base + len > tp.size) continue;
      const plc = await readAll(tp, base, len), n = Math.floor((len - 4) / 30);
      for (let i = 0; i < n; i++) {
        const cp = u32(plc, 4 * i), o = 4 * (n + 1) + i * 26, spid = u32(plc, o), sh = shapes[di].get(spid); if (!sh) continue;
        const fl = u16(plc, o + 20), l = i32(plc, o + 4), t = i32(plc, o + 8), r = i32(plc, o + 12), b = i32(plc, o + 16), wr = (fl >> 5) & 15;
        out.set((di ? origin : 0) + cp, { sh, x: l, y: t, width: r - l, height: b - t, relH: ['column', 'margin', 'page'][(fl >> 1) & 3] ?? 'column', relV: ['paragraph', 'margin', 'page'][(fl >> 3) & 3] ?? 'paragraph', wrap: wr === 1 ? 'topAndBottom' : wr === 3 ? 'none' : 'square', behind: !!(fl & 0x4000) && wr === 3 });
      }
    }
    return out;
  }
  async function floatAt(f, charCp) {
    try {
      const src = blipSource(blipRd, f.sh.blip.fo, { maxBytes: limits.maxPictureBytes, id: `m${media.length}` });
      if (f.sh.blip.fo < 0 || !(await src.ready())) { droppedPictures++; return null; }
      const w = Math.max(20, f.width), h = Math.max(20, f.height);
      let pixels = [Math.round(w / 15), Math.round(h / 15)];
      if (lazyMedia) media.push({ id: `m${media.length}`, mime: src.mime, ext: src.ext, bytes: null, size: src.size, pixels, load: async () => { const b = await blipSource(blipRd, f.sh.blip.fo, { maxBytes: limits.maxPictureBytes }).read(); if (!b) throw new Error('picture'); return b.slice(); } });
      else {
        const got = await src.read(), bytes = got && got.slice();   // an own copy: the reader may hand out a view of a bigger buffer
        if (!bytes || st.mediaBytes + bytes.length > limits.maxMediaBytes) { droppedPictures++; return null; }
        st.mediaBytes += bytes.length;
        try { const inf = imageInfo(bytes); if (inf?.w > 0 && inf?.h > 0) pixels = [inf.w, inf.h]; } catch { /* the shape's own size stays */ }
        media.push({ id: `m${media.length}`, mime: src.mime, ext: src.ext, bytes, pixels });
      }
      const pic = { media: media.length - 1, width: w, height: h, cp: charCp, float: { x: f.x, y: f.y, relH: f.relH, relV: f.relV }, wrap: f.wrap, z: f.sh.z };
      if (f.behind) pic.behind = true;
      if (f.sh.crop) pic.crop = f.sh.crop;
      return pic;
    } catch { droppedPictures++; return null; }
  }

  // run state (one range at a time)
  let runs = [], last = null, blocks = [], lastGeo = -1, floats = new Map();
  const fields = [];
  // Field state machine (0x13 begin, 0x14 separator, 0x15 end). Field code text is dropped; result text kept.
  const fieldLink = () => { for (let i = fields.length - 1; i >= 0; i--) if (fields[i].link) return fields[i].link; return undefined; };
  const inCode = () => fields.some((f) => f.phase === 'code');
  function endCode(f) { const m = /^\s*HYPERLINK\s+(?:\\[a-z]\s+)*"([^"]+)"/i.exec(f.instr); if (m && /^(https?:|mailto:)/i.test(m[1])) f.link = m[1]; }

  const pCache = new Map(), cCache = new Map();
  async function emit(text, cp, charStyle, paraStyle, list) {
    const ps = await para(paraStyle.styleId);
    let base = ps.character;
    if (charStyle.characterStyleId !== undefined) { const cs = await para(charStyle.characterStyleId); if (cs.kind === 2) base = applyCharacter(base, cs.character); }
    const c = applyCharacter(base, charStyle);
    const { styleId, ...direct } = paraStyle;
    // Interned (shared) paragraph / character property objects keep the transient run list small.
    const pKey = `${styleId}|${JSON.stringify(direct)}|${list ? list.ilfo + ':' + list.ilvl : ''}`;
    let p = pCache.get(pKey);
    if (!p) {
      p = { ...ps.paragraph, ...direct };
      if (/^heading\s*([1-9])/i.test(ps.name ?? '')) p.heading = Number(/([1-9])/.exec(ps.name)[1]);
      else if (/^title$/i.test(ps.name ?? '')) p.heading = 0;
      if (ps.name) p.styleName = ps.name;
      if (list) { const ks = listKinds.get(list.ilfo); if (ks) p.list = { kind: ks[Math.min(list.ilvl, ks.length - 1)] ?? 'bullet', level: list.ilvl }; }
      pCache.set(pKey, p);
    }
    const cKey = `${styleId}|${JSON.stringify(charStyle)}`;
    let props = cCache.get(cKey);
    if (!props) {
      props = {
        bold: !!c.bold, italic: !!c.italic, strike: !!c.strike, underline: !!c.underline,
        color: c.color, points: c.points, script: c.script || undefined,
        font: fonts.get(c.fontId), eastFont: fonts.get(c.eastFontId),
      };
      if (cCache.size < 4096) cCache.set(cKey, props);
    }
    const geo = (await geometryAt(cp)).number;
    // Split raw text so that each picture char and each field boundary is handled individually.
    let buf = '';
    const inTable = !!(p.inTable || p.tableDepth > 0);
    const flush = (link) => {
      if (!buf) return;
      if (inTable && buf.includes('\x07')) {
        // The block builder needs every cell / row end mark at the END of its run.
        for (const part of buf.split(/(?<=\x07)/)) if (part) runs.push({ raw: part, paragraph: p, geometry: undefined, link, ...props });
        last = null;
      } else if (!inTable && last && last.p === p && last.props === props && last.link === link && last.geo === geo) runs[runs.length - 1].raw += buf;
      else { runs.push({ raw: buf, paragraph: p, geometry: undefined, link, ...props }); last = inTable ? null : { p, props, link, geo }; }
      buf = '';
    };
    // Text is sliced into segments between special characters (no per-character concatenation, so no string ropes).
    let from = 0;
    const take = (to) => {
      if (to <= from) return;
      if (!inCode()) buf += text.slice(from, to);
      else { const f = fields.at(-1); if (f.phase === 'code' && f.instr.length < 2048) f.instr += text.slice(from, to); }
    };
    for (let i = 0; i < text.length; i++) {
      const code = text.charCodeAt(i);
      if (code >= 0x20 || code === 0x0d || code === 0x09 || code === 0x07 || code === 0x0b || code === 0x0c) continue;
      take(i); from = i + 1;
      if (code === 0x13) { flush(fieldLink()); fields.push({ phase: 'code', instr: '' }); continue; }
      if (code === 0x14) { const f = fields.at(-1); if (f) { endCode(f); f.phase = 'result'; } continue; }
      if (code === 0x15) { flush(fieldLink()); fields.pop(); continue; }
      if (inCode()) continue;
      if (code === 0x01) {
        flush(fieldLink());
        const pic = c.special && c.pictureOffset !== undefined && dp ? await pictureAt(c.pictureOffset, cp + i) : (droppedPictures++, null);
        if (pic) { runs.push({ raw: '\x01', picture: pic, paragraph: p, geometry: undefined, ...props }); last = null; }
        continue;
      }
      if (code === 0x08) {
        const fl = floats.get(cp + i);
        if (fl) { flush(fieldLink()); const pic = await floatAt(fl, cp + i); if (pic) { runs.push({ raw: '\x01', picture: pic, paragraph: p, geometry: undefined, ...props }); last = null; } } else droppedObjects++;
        continue;
      }
      if (code === 0x1e) { buf += '-'; continue; }
      // 0x02 footnote ref, 0x05 comment ref, 0x1f optional hyphen and other controls are dropped
    }
    take(text.length);
    flush(fieldLink());
  }

  // The viewer's block builder appends character by character (string ropes), so runs are handed to it in
  // batches ending on a paragraph boundary outside tables; finished blocks are cleaned and flattened at once.
  function drain(force) {
    if (!force && runs.length < 4000) return;
    let end = runs.length - 1;
    if (!force) {
      while (end >= 0) { const r = runs[end]; if (!r.picture && r.raw.endsWith('\r') && !r.paragraph.inTable && !(r.paragraph.tableDepth > 0)) break; end--; }
      if (end < 0) return;
    }
    const batch = runs.splice(0, end + 1);
    if (!runs.length) last = null;
    for (const r of batch) { if (r.geometry && r.geometry.number !== lastGeo) lastGeo = r.geometry.number; else r.geometry = undefined; }
    for (const b of buildLegacyDocBlocks({ runs: batch })) blocks.push(cleanBlock(b));
  }


  async function readRange(a, b, opts = {}) {
    runs = []; last = null; blocks = []; lastGeo = -1; fields.length = 0;
    media = opts.media ?? []; lazyMedia = !!opts.lazyMedia; st.mediaBytes = 0;
    const lim = opts.beyond ? Infinity : fib.ccpText;
    floats = await floatMap();
  for (const piece of pieces) {
    const l0 = Math.max(piece.cp0, a, 0), r0 = Math.min(piece.cp1, b, lim);
    if (r0 <= l0) continue;
    const step = piece.compressed ? 1 : 2;
    for (let cp = l0; cp < r0;) {
      const n = Math.min(r0 - cp, 1024), fcA = piece.offset + (cp - piece.cp0) * step, fcB = fcA + n * step;
      if (fcB > wp.size) throw new Error('Word text range');
      let cr = [{ start: fcA, end: fcB, style: {} }], pr = cr;
      try { if (chpx) cr = await chpx.ranges(fcA, fcB, step); } catch { warnings.push('Some character formatting could not be read.'); }
      try { if (papx) pr = await papx.ranges(fcA, fcB, step); } catch { warnings.push('Some paragraph formatting could not be read.'); }
      const cuts = new Set([fcA, fcB]);
      for (const r of cr) { cuts.add(Math.max(fcA, r.start)); cuts.add(Math.min(fcB, r.end)); }
      for (const r of pr) { cuts.add(Math.max(fcA, r.start)); cuts.add(Math.min(fcB, r.end)); }
      const pts = [...cuts].filter((x) => x >= fcA && x <= fcB).sort((a, b) => a - b);
      const bytes = await wp.read(fcA, fcB - fcA);
      const decoded = piece.compressed ? cp1252.decode(bytes) : utf16.decode(bytes);
      for (let i = 0; i + 1 < pts.length; i++) {
        const a = pts[i], b = pts[i + 1];
        if (b <= a) continue;
        const at = (list) => list.find((r) => a >= r.start && a < r.end)?.style ?? {};
        const from = (a - fcA) / step, to = (b - fcA) / step, first = runs.length;
        await emit(decoded.slice(from, to), cp + from, at(cr), at(pr), listInfo(await rawPapx(a)));
        if (runs.length > first) runs[first].geometry = await geometryAt(cp + from);
      }
      drain(false);
      cp += n;
    }
  }


  drain(true);
  return blocks;
  }
  /** The text of [a, b) without formatting (for finding where a paragraph starts). */
  async function textOf(a, b) {
    let out = '';
    for (const piece of pieces) {
      const l0 = Math.max(piece.cp0, a, 0), r0 = Math.min(piece.cp1, b); if (r0 <= l0) continue;
      const step = piece.compressed ? 1 : 2, fcA = piece.offset + (l0 - piece.cp0) * step, bytes = await wp.read(fcA, (r0 - l0) * step);
      out += piece.compressed ? cp1252.decode(bytes) : utf16.decode(bytes);
    }
    return out;
  }
  /** cp itself when a paragraph starts there, else the start of the next paragraph. */
  async function snap(cp) {
    if (cp <= 0) return 0;
    if (cp >= fib.ccpText) return fib.ccpText;
    for (let from = cp - 1; from < fib.ccpText;) {
      const to = Math.min(fib.ccpText, from + 2048), t = await textOf(from, to), k = t.search(/[\r\x07]/);
      if (k >= 0) return from + k + 1;
      from = to;
    }
    return fib.ccpText;
  }

  /**
   * The header and footer stories of every section (the default and the first-page ones): [{section, kind: 'header'|'footer', type: 'default'|'first', blocks}].
   * Their pictures go into the same `media` list as the body's. Stories without text or picture are left out.
   */
  async function readHeaders(opts = {}) {
    const pair = fib.pair(11), base = u32(pair, 0), len = u32(pair, 4), out = [];
    if (!len || len < 8 || base + len > tp.size || !fib.ccpHdd) return out;
    const plc = await readAll(tp, base, len), n = Math.floor(len / 4), cps = Array.from({ length: n }, (_, i) => u32(plc, 4 * i)), origin = fib.ccpText + fib.ccpFtn;
    const kinds = [[1, 'header', 'default'], [3, 'footer', 'default'], [4, 'header', 'first'], [5, 'footer', 'first']];
    for (let sec = 0; 6 + sec * 6 + 5 < n - 1 + 1; sec++) {
      for (const [t, kind, type] of kinds) {
        const i = 6 + sec * 6 + t; if (i + 1 >= n) continue;
        const a = origin + cps[i], b = origin + cps[i + 1];
        if (!(b > a) || b - a > 1_000_000) continue;
        const text = await textOf(a, b);
        if (!/[^\r\x07\s]/.test(text.replace(/[\x13\x14\x15]/g, '')) && !text.includes('\x01')) continue;
        const blocks = (await readRange(a, b, { media: opts.media, lazyMedia: opts.lazyMedia, beyond: true })).filter((x) => x.kind !== 'section' && x.kind !== 'pageBreak');
        if (blocks.length) out.push({ section: sec, kind, type, blocks });
      }
    }
    return out;
  }
  return { ccpText: fib.ccpText, readHeaders, hasPictures: async () => {
      if ((await floatMap()).size > 0) return true;
      if (!dp) return false;
      if (dp.size > MEM_STREAM) return true;   // a big Data stream holds pictures
      const d = await readAll(dp, 0, dp.size);   // PICF: cbHeader 0x44 and mfpf.mm 0x64 / 0x66 at offset 4..7
      for (let i = 0; i + 8 <= d.length; i++) if (d[i + 4] === 0x44 && d[i + 5] === 0 && (d[i + 6] === 0x64 || d[i + 6] === 0x66) && d[i + 7] === 0) return true;
      return false;
    }, readRange, geometryAt, snap, warnings, stats: () => ({ droppedPictures, droppedObjects }), isBig: wStream.size > MEM_STREAM || (dStream?.size ?? 0) > MEM_STREAM };
}

export async function load(fileOrBytes, { signal } = {}) {
  const file = toBlob(fileOrBytes);
  const rd = await openDocReader(file, { signal });
  const media = [], warnings0 = [];
  const blocks = await rd.readRange(0, rd.ccpText, { media, lazyMedia: rd.isBig });
  let headerFooters = [];
  try { headerFooters = await rd.readHeaders({ media, lazyMedia: rd.isBig }); } catch { warnings0.push('Headers and footers could not be read.'); }
  const { droppedPictures, droppedObjects } = rd.stats(), warnings = [...rd.warnings, ...warnings0];
  if (droppedPictures) warnings.push(`${droppedPictures} picture(s) could not be kept (unsupported picture type).`);
  if (droppedObjects) warnings.push(`${droppedObjects} floating drawing(s) or text box(es) were left out.`);
  warnings.push('Footnotes, comments and text boxes are not carried over; list numbering is simplified to bullets or 1. 2. 3.');
  return finalize({ format: 'doc', blocks, headerFooters, media, warnings: [...new Set(warnings)] });
}


const RUN_KEYS = ['bold', 'italic', 'underline', 'strike', 'color', 'points', 'script', 'font', 'eastFont', 'link'];
const PARA_KEYS = ['align', 'left', 'right', 'firstLine', 'before', 'after', 'lineSpacing', 'lineMultiple', 'keepNext', 'keepLines', 'pageBreakBefore', 'heading', 'styleName', 'list'];
const same = (a, b) => RUN_KEYS.every((k) => a[k] === b[k]);
function cleanPara(b) {
  const style = {};
  for (const k of PARA_KEYS) if (b.style?.[k] !== undefined && b.style[k] !== false) style[k] = b.style[k];
  const runs = [];
  for (const r of b.runs ?? []) {
    if (r.picture) { runs.push({ picture: r.picture }); continue; }
    if (!r.text) continue;
    const run = { text: r.text };
    for (const k of RUN_KEYS) if (r[k] !== undefined && r[k] !== false) run[k] = r[k];
    const last = runs.at(-1);
    if (last && !last.picture && same(last, run)) last.text += run.text; else runs.push(run);
  }
  for (const r of runs) if (r.text) r.text = (' ' + r.text).slice(1); // flat copy: drops the viewer builder's string ropes
  return { kind: 'paragraph', style, runs };
}
function cleanBlock(b) {
  if (b.kind === 'paragraph') return cleanPara(b);
  if (b.kind === 'table') return { kind: 'table', rows: b.rows.map((r) => ({ widths: r.widths ?? null, cells: r.cells.map((c) => ({ paragraphs: c.paragraphs.map(cleanPara) })) })) };
  if (b.kind === 'section') { const g = {}; for (const k of GEO_KEYS) if (b.geometry[k] !== undefined) g[k] = b.geometry[k]; return { kind: 'section', geometry: g }; }
  return b;
}

// Assigns stable ids: paragraphs p0.. in document order (table cells included), runs pN.rM, tables tN.
export function finalize(model) {
  let p = 0, t = 0;
  const ids = (para) => { para.id = `p${p++}`; para.runs.forEach((r, i) => { r.id = `${para.id}.r${i}`; }); };
  for (const b of model.blocks) {
    if (b.kind === 'paragraph') ids(b);
    else if (b.kind === 'table') { b.id = `t${t++}`; for (const r of b.rows) for (const c of r.cells) c.paragraphs.forEach(ids); }
  }
  if (!model.blocks.some((b) => b.kind === 'section')) model.blocks.unshift({ kind: 'section', geometry: { ...DEFAULT_GEOMETRY } });
  model.nextId = { p, t };
  return model;
}
export function* paragraphs(model) {
  for (const b of model.blocks) {
    if (b.kind === 'paragraph') yield b;
    else if (b.kind === 'table') for (const r of b.rows) for (const c of r.cells) yield* c.paragraphs;
  }
}
