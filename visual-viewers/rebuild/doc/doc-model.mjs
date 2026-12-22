// Legacy Word (.doc, MS-DOC in an MS-CFB container) -> editable document model.
// Reuses the viewer's own readers: cfb-range (container), legacy-doc-style (CHPX/PAPX + sprm decoding),
// legacy-doc-inheritance (style sheet), legacy-doc-resources (sections, pictures) and legacy-doc-dom
// (paragraph / table block builder). Everything above the byte level is new code.
import { openCfb } from '../../office-region/cfb-range.mjs?v=2bd701e9';
import { makeChpxReader, readDocFonts } from '../../office-region/legacy-doc-style.mjs?v=eb2326e8';
import { openDocStyles, applyCharacter } from '../../office-region/legacy-doc-inheritance.mjs?v=20b5c4d6';
import { openDocSections, readDocPicture } from '../../office-region/legacy-doc-resources.mjs?v=2da809af';
import { buildLegacyDocBlocks } from '../../office-region/legacy-doc-dom.mjs?v=a3a8f2cb';
import { makeRawPapx, listInfo, readListKinds } from './doc-lists.mjs?v=c323b2fa';
import { EditLimitError, memPart, readStream, toBlob, u16, u32 } from '../common/bytes.mjs?v=2922f7f6';

export const limits = Object.freeze({
  maxBytes: 24 * 1024 * 1024,      // source file size accepted for editing
  maxChars: 16_000_000,            // main-story characters
  maxMediaBytes: 48 * 1024 * 1024, // decoded pictures kept in the model
  maxPictureBytes: 16 * 1024 * 1024,
});
export const TOO_BIG = 'This Word file is too large to edit here (limit 24 MB). You can still view it normally.';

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
  const ccpText = u32(w, p + 12);
  p += clw * 4;
  const cb = u16(w, p);
  ok(cb >= 34, 'Word FIB pairs');
  const pair = (n) => w.subarray(p + 2 + n * 8, p + 10 + n * 8);
  return { tableName: flags & 0x200 ? '1Table' : '0Table', ccpText, pair };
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

export async function load(fileOrBytes, { signal } = {}) {
  const file = toBlob(fileOrBytes);
  if (file.size > limits.maxBytes) throw new EditLimitError(TOO_BIG);
  const warnings = [];
  const cfb = await openCfb(file, signal);
  const wStream = await cfb.open('WordDocument');
  if (!wStream) throw new Error('This does not look like a Word document.');
  const w = await readStream(wStream, limits.maxBytes);
  const fib = fibLayout(w);
  const tBytes = await readStream(await cfb.open(fib.tableName), limits.maxBytes);
  if (!tBytes) throw new Error('Word table stream missing');
  const dBytes = await readStream(await cfb.open('Data'), limits.maxBytes);
  const wp = memPart(w), tp = memPart(tBytes), dp = dBytes ? memPart(dBytes) : null;
  if (fib.ccpText > limits.maxChars) throw new EditLimitError('This Word file has too much text to edit here. You can still view it normally.');

  const pieces = parsePieces(tBytes, fib.pair(33));
  const styles = await openDocStyles(tp, fib.pair(1));
  const sections = await openDocSections(wp, tp, fib.pair(6));
  const fonts = await readDocFonts(tp, fib.pair(15));
  const chpx = await makeChpxReader(wp, tp, fib.pair(12), {});
  const papx = await makeChpxReader(wp, tp, fib.pair(13), { paragraph: true, dataStream: dp });
  if (!chpx || !papx) warnings.push('Character or paragraph formatting tables are damaged; text kept, formatting lost.');

  const rawPapx = makeRawPapx(w, tBytes, fib.pair(13)), listKinds = readListKinds(tBytes, fib.pair(73), fib.pair(74));
  const styleMemo = new Map(), media = [];
  let mediaBytes = 0, droppedPictures = 0, droppedObjects = 0, geometryMemo = null;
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

  // Field state machine (0x13 begin, 0x14 separator, 0x15 end). Field code text is dropped; result text kept.
  const fields = [];
  const fieldLink = () => { for (let i = fields.length - 1; i >= 0; i--) if (fields[i].link) return fields[i].link; return undefined; };
  const inCode = () => fields.some((f) => f.phase === 'code');
  function endCode(f) { const m = /^\s*HYPERLINK\s+(?:\\[a-z]\s+)*"([^"]+)"/i.exec(f.instr); if (m && /^(https?:|mailto:)/i.test(m[1])) f.link = m[1]; }

  const runs = [], pCache = new Map(), cCache = new Map();
  let last = null;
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
        let pic = null;
        if (c.special && c.pictureOffset !== undefined && dp) {
          try {
            const r = await readDocPicture(dp, c.pictureOffset, { maxBytes: limits.maxPictureBytes, maxPixels: 64_000_000 });
            if (r) {
              const bytes = new Uint8Array(await r.blob.arrayBuffer());
              if (mediaBytes + bytes.length <= limits.maxMediaBytes) {
                mediaBytes += bytes.length;
                media.push({ id: `m${media.length}`, mime: r.blob.type, ext: r.blob.type === 'image/png' ? 'png' : 'jpeg', bytes, pixels: r.pixels });
                const wTw = r.width > 0 && r.width < 31680 ? r.width : r.pixels[0] * 15, hTw = r.height > 0 && r.height < 31680 ? r.height : r.pixels[1] * 15;
                pic = { media: media.length - 1, width: wTw, height: hTw };
              } else droppedPictures++;
            } else droppedPictures++;
          } catch { droppedPictures++; }
        } else droppedPictures++;
        if (pic) { runs.push({ raw: '\x01', picture: pic, paragraph: p, geometry: undefined, ...props }); last = null; }
        continue;
      }
      if (code === 0x08) { droppedObjects++; continue; }
      if (code === 0x1e) { buf += '-'; continue; }
      // 0x02 footnote ref, 0x05 comment ref, 0x1f optional hyphen and other controls are dropped
    }
    take(text.length);
    flush(fieldLink());
  }

  // The viewer's block builder appends character by character (string ropes), so runs are handed to it in
  // batches ending on a paragraph boundary outside tables; finished blocks are cleaned and flattened at once.
  const blocks = [];
  let lastGeo = -1;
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

  for (const piece of pieces) {
    const l0 = Math.max(piece.cp0, 0), r0 = Math.min(piece.cp1, fib.ccpText);
    if (r0 <= l0) continue;
    const step = piece.compressed ? 1 : 2;
    for (let cp = l0; cp < r0;) {
      const n = Math.min(r0 - cp, 1024), fcA = piece.offset + (cp - piece.cp0) * step, fcB = fcA + n * step;
      if (fcB > w.length) throw new Error('Word text range');
      let cr = [{ start: fcA, end: fcB, style: {} }], pr = cr;
      try { if (chpx) cr = await chpx.ranges(fcA, fcB, step); } catch { warnings.push('Some character formatting could not be read.'); }
      try { if (papx) pr = await papx.ranges(fcA, fcB, step); } catch { warnings.push('Some paragraph formatting could not be read.'); }
      const cuts = new Set([fcA, fcB]);
      for (const r of cr) { cuts.add(Math.max(fcA, r.start)); cuts.add(Math.min(fcB, r.end)); }
      for (const r of pr) { cuts.add(Math.max(fcA, r.start)); cuts.add(Math.min(fcB, r.end)); }
      const pts = [...cuts].filter((x) => x >= fcA && x <= fcB).sort((a, b) => a - b);
      const bytes = w.subarray(fcA, fcB);
      const decoded = piece.compressed ? cp1252.decode(bytes) : utf16.decode(bytes);
      for (let i = 0; i + 1 < pts.length; i++) {
        const a = pts[i], b = pts[i + 1];
        if (b <= a) continue;
        const at = (list) => list.find((r) => a >= r.start && a < r.end)?.style ?? {};
        const from = (a - fcA) / step, to = (b - fcA) / step, first = runs.length;
        await emit(decoded.slice(from, to), cp + from, at(cr), at(pr), listInfo(rawPapx(a)));
        if (runs.length > first) runs[first].geometry = await geometryAt(cp + from);
      }
      drain(false);
      cp += n;
    }
  }

  drain(true);
  if (droppedPictures) warnings.push(`${droppedPictures} picture(s) could not be kept (unsupported picture type).`);
  if (droppedObjects) warnings.push(`${droppedObjects} floating drawing(s) or text box(es) were left out.`);
  warnings.push('Headers, footers, footnotes, comments and text boxes are not carried over; list numbering is simplified to bullets or 1. 2. 3.');
  return finalize({ format: 'doc', blocks, media, warnings: [...new Set(warnings)] });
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
