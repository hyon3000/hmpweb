// SPDX-License-Identifier: MIT
// Copyright (c) HMP Web contributors
// Writes recognised text into a PDF as an INCREMENTAL UPDATE: the original file bytes are never touched (the result is
// [original bytes][new objects][new xref section]). For every page that has recognised text this adds
//   * one new content stream (after the original ones) with the text in render mode 3 (invisible) so other PDF readers can
//     select / search / copy it, and for lines the user edited: a white box over the old words + the new words, visibly;
//   * a new copy of the page object whose /Contents is [q, original..., Q + new stream] and whose /Resources lists our fonts.
// Invisible text uses ONE shared non-embedded Type0 / Identity-H / CIDFontType2 font with a ToUnicode map for the characters used.
// Edited (visible) words use a subset of an embedded font given by the caller (NanumGothic, SIL OFL, via sfnt-subset.mjs).
// Line geometry is in PDF user space (points): {t, x, y, w, h, a(degrees, counter-clockwise), c} with x,y = centre of the line box.
import { PdfDoc, Ref, serValue } from '../rebuild/pdf/pdf-objs.mjs?v=d7a6faf0';
import { PdfWriter, latin1, pdfNum, pdfName as nameStr, utf16hex } from '../rebuild/pdf/pdf-writer.mjs?v=ead3f090';

export const SAVE_LIMIT_BYTES = 256 * 1024 * 1024; // the file is read once to find its pages; larger files keep working in the viewer only
const friendly = (code, msg) => Object.assign(new Error(msg), { code, friendly: true });
const ser = v => serValue(v);
// rough advance widths (per 1000 em) so that selection boxes in other readers follow the printed words
export function guessWidth(ch) {
  const c = ch.codePointAt(0);
  if (c === 32) return 300;
  if (c < 128) { if ('il.,:;!|\'`'.includes(ch)) return 280; if ('mwMW@'.includes(ch)) return 800; if (c >= 48 && c <= 57) return 560; if (c >= 65 && c <= 90) return 650; if (c >= 97 && c <= 122) return 520; return 400; }
  return 1000;
}

/** writeOcrText(src, {pageIndices, getPage, includeText, loadEditFont, onProgress, signal})
 *  src: Blob | Uint8Array of the PDF. getPage(i) -> {lines:[...]} | null (called in order, one page at a time).
 *  Returns {blob, written, skipped, notes[]}. Throws friendly errors with .code ('encrypted'|'damaged'|'too-big'|'nothing'). */
export async function writeOcrText(src, { pageIndices, getPage, includeText = true, loadEditFont, onProgress, signal } = {}) {
  const size = src.size ?? src.length;
  if (size > SAVE_LIMIT_BYTES) throw friendly('too-big', 'This scanned PDF is too large to add the recognised text into the file (limit ' + (SAVE_LIMIT_BYTES >> 20) + ' MB). The text still works while you read it here.');
  const bytes = src instanceof Uint8Array ? src : new Uint8Array(await src.arrayBuffer());
  let doc;
  try { doc = await PdfDoc.open(bytes); } catch { throw friendly('damaged', 'This PDF could not be prepared for saving the recognised text.'); }
  if (doc.encrypted) throw friendly('encrypted', 'This PDF is protected, so the recognised text cannot be saved into it.');
  if (doc.rebuilt) throw friendly('damaged', 'This PDF is damaged, so the recognised text cannot be saved into it.');
  const pages = doc.pages();
  // where the previous cross-reference section starts, and which kind it is
  let prev = -1;
  { const tail = new TextDecoder('latin1').decode(bytes.subarray(Math.max(0, bytes.length - 2048))); const m = [...tail.matchAll(/startxref\s+(\d+)/g)].pop(); if (m) prev = +m[1]; }
  if (prev < 0) throw friendly('damaged', 'This PDF could not be prepared for saving the recognised text.');
  const prevIsStream = String.fromCharCode(...bytes.subarray(prev, prev + 4)) !== 'xref';
  let maxNum = (doc.trailer.Size | 0); for (const k of doc.xref.keys()) if (k + 1 > maxNum) maxNum = k + 1;
  const needNl = bytes[bytes.length - 1] !== 10;
  const w = new PdfWriter({ append: { startNum: maxNum, startPos: bytes.length + (needNl ? 1 : 0) } });   // incremental update: no header
  const stubOpen = w.alloc(), stubClose = w.alloc(), fontId = w.alloc();
  await w.stream(stubOpen, '', latin1('q\n'), { compress: false }); await w.stream(stubClose, '', latin1('\nQ\n'), { compress: false });
  const cidOf = new Map(), chars = []; // char -> cid (1..)
  const cidFor = (ch) => { let c = cidOf.get(ch); if (!c) { c = cidOf.size + 1; if (c > 65000) return 0; cidOf.set(ch, c); chars.push(ch); } return c; };
  let editFont = null, editFontId = 0, editFontFailed = false;
  let written = 0; const skipped = [], notes = [];
  const idx = pageIndices ?? pages.map((_, i) => i);
  for (let n = 0; n < idx.length; n++) {
    signal?.throwIfAborted();
    const i = idx[n], pg = pages[i]; if (!pg) continue;
    const rec = await getPage(i); const lines = rec?.lines || [];
    if (!lines.length) continue;
    let out = '';
    for (const l of lines) {
      const th = (l.a || 0) * Math.PI / 180, co = Math.cos(th), si = Math.sin(th), hh = l.h, size = Math.max(1, hh / 1.2);
      // text origin: left edge, baseline a little above the bottom of the box
      const ox2 = l.x - (l.w / 2) * co + (hh / 2 - 0.24 * hh) * si, oy2 = l.y - (l.w / 2) * si - (hh / 2 - 0.24 * hh) * co;
      const tm = [co, si, -si, co, ox2, oy2].map(pdfNum).join(' ');
      if (l.e !== undefined && l.e !== null) { // edited: white box + visible new words (the old recognised words are dropped)
        const pad = 0.12 * hh;
        out += `q 1 1 1 rg ${[co, si, -si, co, l.x, l.y].map(pdfNum).join(' ')} cm ${pdfNum(-l.w / 2 - pad)} ${pdfNum(-hh / 2 - pad)} ${pdfNum(l.w + 2 * pad)} ${pdfNum(hh + 2 * pad)} re f Q\n`;
        if (l.e && !editFontFailed) {
          if (!editFont) {
            try { const { CidFontEmbed } = await import('../rebuild/pdf/sfnt-subset.mjs'); editFont = new CidFontEmbed(new Uint8Array(await loadEditFont()), { label: 'HMPOCRE' }); editFontId = w.alloc(); }
            catch (e) { editFontFailed = true; notes.push('The edited words could not be written (no font available); the boxes were still drawn.'); console.debug('edit font', e); }
          }
          if (editFont) {
            let hx = '', miss = 0;
            for (const ch of l.e) { const g = editFont.glyph(ch.codePointAt(0)); if (g) hx += utf16hex(g.cid); else if (ch.trim()) miss++; }
            if (miss) notes.push(miss + ' typed character(s) are not in the built-in font and were left out.');
            if (hx) out += `q 0 g BT 0 Tr /HMPOcrE ${pdfNum(size)} Tf 100 Tz ${tm} Tm <${hx}> Tj ET Q\n`;
          }
        }
        continue;
      }
      if (!includeText) continue;
      let hx = '', adv = 0;
      for (const ch of l.t) { if (ch === '\n' || ch === '\r') continue; const c = cidFor(ch); if (!c) continue; hx += utf16hex(c); adv += guessWidth(ch); }
      if (!hx) continue;
      const tz = Math.max(10, Math.min(400, l.w / Math.max(1, adv * size / 1000) * 100));
      out += `BT 3 Tr /HMPOcr ${pdfNum(size)} Tf ${pdfNum(tz)} Tz ${tm} Tm <${hx}> Tj ET\n`;
    }
    if (!out) continue;
    const cid = w.alloc();
    await w.stream(cid, '', latin1('q\n' + out + 'Q\n'));
    // page object copy
    const d = pg.dict, res0 = doc.resolve(pg.inh.Resources) || {};
    const fonts0 = doc.resolve(res0.Font) || {};
    const fonts = {}; for (const k in fonts0) fonts[k] = fonts0[k];
    fonts.HMPOcr = new Ref(fontId, 0);
    if (editFont) fonts.HMPOcrE = new Ref(editFontId, 0);
    const res = {}; for (const k in res0) if (k !== 'Font') res[k] = res0[k]; res.Font = fonts;
    const rc = doc.resolve(d.Contents), co = d.Contents === undefined ? [] : Array.isArray(rc) ? rc : [d.Contents];
    const contents = [new Ref(stubOpen, 0), ...co, new Ref(stubClose, 0), new Ref(cid, 0)];
    let body = '<<'; for (const k in d) { if (k === 'Contents' || k === 'Resources') continue; body += nameStr(k) + ' ' + ser(d[k]) + ' '; }
    body += '/Contents ' + ser(contents) + ' /Resources ' + ser(res) + '>>';
    w.obj(pg.ref.num, body, pg.ref.gen || 0);
    written++;
    if (onProgress && (n % 10 === 0 || n === idx.length - 1)) onProgress(Math.round((n + 1) / idx.length * 100));
  }
  if (!written) throw friendly('nothing', 'There is no recognised text to save yet.');
  // shared fonts
  if (editFont) await editFont.write(w, true, editFontId);
  {
    const cidFont = w.alloc(), desc = w.alloc(), tu = w.alloc();
    w.obj(desc, '<< /Type /FontDescriptor /FontName /HMPOcrInvisible /Flags 4 /FontBBox [0 -250 1000 900] /ItalicAngle 0 /Ascent 900 /Descent -250 /CapHeight 700 /StemV 80 >>');
    let W = '[';
    for (let k = 0; k < chars.length; k++) W += ` ${k + 1} [${guessWidth(chars[k])}]`;
    W += ' ]';
    w.obj(cidFont, `<< /Type /Font /Subtype /CIDFontType2 /BaseFont /HMPOcrInvisible /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /FontDescriptor ${desc} 0 R /DW 1000 /W ${W} /CIDToGIDMap /Identity >>`);
    w.obj(fontId, `<< /Type /Font /Subtype /Type0 /BaseFont /HMPOcrInvisible /Encoding /Identity-H /DescendantFonts [${cidFont} 0 R] /ToUnicode ${tu} 0 R >>`);
    let cm = '/CIDInit /ProcSet findresource begin 12 dict begin begincmap /CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def /CMapName /Adobe-Identity-UCS def /CMapType 2 def 1 begincodespacerange <0000> <FFFF> endcodespacerange\n';
    for (let s = 0; s < chars.length; s += 100) {
      const chunk = chars.slice(s, s + 100); cm += chunk.length + ' beginbfchar\n';
      chunk.forEach((ch, j) => { cm += '<' + utf16hex(s + j + 1) + '> <' + utf16hex(ch.codePointAt(0)) + '>\n'; });
      cm += 'endbfchar\n';
    }
    cm += 'endcmap CMapName currentdict /CMap defineresource pop end end';
    await w.stream(tu, '', latin1(cm));
  }
  // cross-reference section for the new / replaced objects
  const rootRef = doc.trailer.Root instanceof Ref ? doc.trailer.Root : null;
  if (!rootRef) throw friendly('damaged', 'This PDF could not be prepared for saving the recognised text.');
  const idStr = doc.trailer.ID ? ' /ID ' + ser(doc.trailer.ID) : '', infoStr = doc.trailer.Info instanceof Ref ? ' /Info ' + ser(doc.trailer.Info) : '';
  const added = await w.finishAppend({ prev, xrefStream: prevIsStream, trailer: `/Root ${ser(rootRef)}${infoStr}${idStr}` });
  const head = needNl ? [src, latin1('\n')] : [src];
  return { blob: new Blob([...head, added], { type: 'application/pdf' }), written, skipped, notes: [...new Set(notes)] };
}
