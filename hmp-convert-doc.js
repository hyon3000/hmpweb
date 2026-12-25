/* HMP document text export for Save As: TXT from Word, PowerPoint, OpenDocument text and slides,
   HWPX; CSV from the first sheet of XLSX and ODS. XML parts are streamed through the repo's own
   ZIP reader and XML scanner. Text is written as it is produced: each XML chunk is drained to the
   output before the next chunk is read, so memory stays at one chunk plus the XLSX shared-string
   table (one entry per unique string). No layout conversion is attempted. */
(function (g) {
  'use strict';
  const enc = new TextEncoder();
  const fail = msg => { const e = Error(msg); e.hmpFriendly = true; return e; };
  const TXT_FROM = new Set(['docx', 'pptx', 'odt', 'odp', 'hwpx', 'rtf']);
  const CSV_FROM = new Set(['xlsx', 'ods']);
  const ODF_TEXT = /:text:1\.0$/;

  let modsP = null;
  function mods() {
    modsP ??= Promise.all([
      import(new URL('visual-viewers/office-region/xlsx-region.mjs?v=328752b0', document.baseURI).href),
      import(new URL('visual-viewers/office-region/ooxml-parts.mjs?v=328752b0', document.baseURI).href),
      import(new URL('visual-viewers/office-region/hwpx-package.mjs?v=b27fa239', document.baseURI).href),
    ]).then(([x, p, h]) => ({ openZip: x.openZip, scanXml: p.scanXml, attr: p.attr, resolvePart: p.resolvePart, openHwpxPackage: h.openHwpxPackage }));
    return modsP;
  }

  // Collects text per step and writes it in one call. drain() is awaited between XML chunks.
  function sinkFor(out) {
    let parts = [], n = 0;
    return {
      add(s) { if (s) { parts.push(s); n += s.length; } },
      async drain() {
        if (!n) return;
        const bytes = enc.encode(parts.join(''));
        parts = []; n = 0;
        await out.write(bytes);
      },
    };
  }

  // Pulls the next XML chunk only after the previous chunk's text has been written.
  function paced(stream, sink, signal, onBytes) {
    const reader = stream.getReader();
    return new ReadableStream({
      async pull(ctl) {
        await sink.drain();
        signal?.throwIfAborted();
        const { value, done } = await reader.read();
        if (done) { ctl.close(); return; }
        onBytes?.(value.byteLength);
        ctl.enqueue(value);
      },
      cancel(reason) { return reader.cancel(reason); },
    }, { highWaterMark: 0 });
  }

  async function entry(zip, name) { return (await zip.find([name])).get(name) || null; }

  async function scanRaw(M, zip, name, signal, visit) {
    const e = await entry(zip, name);
    if (!e) return false;
    await M.scanXml(await zip.stream(e), visit, signal);
    return true;
  }

  async function scanText(M, zip, name, sink, signal, visit) {
    const e = await entry(zip, name);
    if (!e) return false;
    await M.scanXml(paced(await zip.stream(e), sink, signal), visit, signal);
    await sink.drain();
    return true;
  }

  async function relTargets(M, zip, relName, source, signal) {
    const map = new Map();
    await scanRaw(M, zip, relName, signal, t => {
      if (t.type !== 'start' || t.local !== 'Relationship') return;
      const id = M.attr(t, null, 'Id'), target = M.attr(t, null, 'Target');
      if (id && target && M.attr(t, null, 'TargetMode') !== 'External') map.set(id, M.resolvePart(source, target));
    });
    return map;
  }

  const csvField = s => (/[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s);
  // cells: [column index, text, repeat]. Missing columns become empty fields.
  function csvLine(cells) {
    let line = '', commas = 0;
    for (const [col, text, rep = 1] of cells) {
      for (let k = 0; k < rep; k++) {
        const c = col + k;
        while (commas < c) { line += ','; commas++; }
        line += csvField(text);
      }
    }
    return line;
  }

  // ---- TXT -------------------------------------------------------------

  async function docxTxt(M, zip, sink, signal) {
    let inT = 0, inRun = 0;
    const ok = await scanText(M, zip, 'word/document.xml', sink, signal, t => {
      if (t.type === 'start') {
        if (t.local === 'r') inRun++;
        else if (t.local === 't' && inRun) inT = 1;
        else if (inRun && t.local === 'tab') sink.add('\t');
        else if (inRun && (t.local === 'br' || t.local === 'cr')) sink.add('\n');
      } else if (t.type === 'end') {
        if (t.local === 'r') inRun--;
        else if (t.local === 't') inT = 0;
        else if (t.local === 'p' || t.local === 'tr') sink.add('\n');
        else if (t.local === 'tc') sink.add('\t');
      } else if (t.type === 'text' && inT) sink.add(t.text);
    });
    if (!ok) throw fail('This Word file has no document body.');
  }

  async function pptxTxt(M, zip, sink, signal) {
    const pres = 'ppt/presentation.xml';
    const rels = await relTargets(M, zip, 'ppt/_rels/presentation.xml.rels', pres, signal);
    const order = [];
    await scanRaw(M, zip, pres, signal, t => {
      if (t.type === 'start' && t.local === 'sldId') { const part = rels.get(M.attr(t, 'r', 'id')); if (part) order.push(part); }
    });
    if (!order.length) throw fail('This PowerPoint file has no slides.');
    for (const part of order) {
      let inT = 0;
      await scanText(M, zip, part, sink, signal, t => {
        if (t.type === 'start' && t.local === 't') inT = 1;
        else if (t.type === 'end' && t.local === 't') inT = 0;
        else if (t.type === 'start' && t.local === 'br') sink.add('\n');
        else if (t.type === 'end' && t.local === 'p') sink.add('\n');
        else if (t.type === 'text' && inT) sink.add(t.text);
      });
      sink.add('\n');
    }
  }

  // Sections in spine order through the viewers' package resolver (office-region/hwpx-package.mjs). A package whose
  // container/manifest cannot be read falls back to probing Contents/section0.xml, section1.xml, ... up to the first gap.
  async function hwpxSections(M, zip, signal) {
    try {
      const pkg = await M.openHwpxPackage(zip, { signal }), names = [];
      for (const s of pkg.sections) names.push(await pkg.resolve(s));
      if (names.length) return names;
    } catch (e) { if (signal?.aborted) throw e; }
    const names = [];
    for (let i = 0; i < 1000; i++) { const name = 'Contents/section' + i + '.xml'; if (!(await entry(zip, name))) break; names.push(name); }
    return names;
  }
  async function hwpxTxt(M, zip, sink, signal) {
    let any = false;
    for (const name of await hwpxSections(M, zip, signal)) {
      any = true;
      let inT = 0;
      await scanText(M, zip, name, sink, signal, t => {
        if (t.type === 'start' && t.local === 't') inT = 1;
        else if (t.type === 'end' && t.local === 't') inT = 0;
        else if (t.type === 'start' && t.local === 'tab') sink.add('\t');
        else if (t.type === 'start' && t.local === 'lineBreak') sink.add('\n');
        else if (t.type === 'end' && t.local === 'p') sink.add('\n');
        else if (t.type === 'text' && inT) sink.add(t.text);
      });
      sink.add('\n');
    }
    if (!any) throw fail('This HWPX file has no sections.');
  }

  // OpenDocument text (ODT) and slides (ODP): text:p and text:h only, with text:s, tab and line breaks.
  async function odfTxt(M, zip, sink, signal, isSlides) {
    let para = 0;
    const ok = await scanText(M, zip, 'content.xml', sink, signal, t => {
      const txt = ODF_TEXT.test(t.uri || '');
      if (t.type === 'start') {
        if (txt && (t.local === 'p' || t.local === 'h')) para++;
        else if (txt && para && t.local === 's') {
          const c = Number(t.attributes?.find(a => a.local === 'c')?.value || 1);
          sink.add(' '.repeat(Math.min(Math.max(c, 1), 1000)));
        } else if (txt && para && t.local === 'tab') sink.add('\t');
        else if (txt && para && t.local === 'line-break') sink.add('\n');
      } else if (t.type === 'end') {
        if (txt && (t.local === 'p' || t.local === 'h')) { para--; sink.add('\n'); }
        else if (isSlides && t.local === 'page') sink.add('\n');
      } else if (t.type === 'text' && para > 0) sink.add(t.text);
    });
    if (!ok) throw fail('This OpenDocument file has no content.');
  }

  // ---- CSV -------------------------------------------------------------

  async function xlsxCsv(M, zip, sink, signal, notes) {
    const wb = 'xl/workbook.xml';
    const sheets = [];
    await scanRaw(M, zip, wb, signal, t => {
      if (t.type === 'start' && t.local === 'sheet') sheets.push({ name: M.attr(t, null, 'name') || '', rid: M.attr(t, 'r', 'id'), state: M.attr(t, null, 'state') });
    });
    const visible = sheets.filter(s => s.state !== 'hidden' && s.state !== 'veryHidden');
    const first = visible[0] || sheets[0];
    if (!first) throw fail('This workbook has no sheets.');
    const rels = await relTargets(M, zip, 'xl/_rels/workbook.xml.rels', wb, signal);
    const part = rels.get(first.rid);
    if (!part) throw fail('The first sheet of this workbook could not be found.');
    if (sheets.length > 1) notes.push('Only the first sheet ("' + first.name + '") was saved. This workbook has ' + sheets.length + ' sheets.');

    // Unique shared strings are the one structure kept in memory (see CAPS for the measured cost).
    const sst = [];
    let cur = null, rph = 0, inT = 0;
    await scanRaw(M, zip, 'xl/sharedStrings.xml', signal, t => {
      if (t.type === 'start') {
        if (t.local === 'si') cur = '';
        else if (t.local === 'rPh') rph++;
        else if (t.local === 't') inT++;
      } else if (t.type === 'end') {
        if (t.local === 'si') { sst.push(cur ?? ''); cur = null; }
        else if (t.local === 'rPh') rph--;
        else if (t.local === 't') inT--;
      } else if (t.type === 'text' && cur !== null && inT > 0 && rph === 0) cur += t.text;
    });

    const colIndex = ref => {
      let c = 0, i = 0;
      for (; i < ref.length; i++) { const ch = ref.charCodeAt(i); if (ch < 65 || ch > 90) break; c = c * 26 + (ch - 64); }
      return c - 1;
    };
    let emitted = 0, row = null, cells = [], cell = null, inV = 0, inIs = 0, inTT = 0, lastCol = -1;
    const cellValue = c => {
      switch (c.type) {
        case 's': return sst[Number(c.v)] ?? '';
        case 'inlineStr': return c.text ?? '';
        case 'b': return c.v === '1' ? 'TRUE' : c.v === '0' ? 'FALSE' : c.v;
        default: return c.v;
      }
    };
    await scanText(M, zip, part, sink, signal, t => {
      if (t.type === 'start') {
        if (t.local === 'row') {
          row = Number(M.attr(t, null, 'r')) || emitted + 1; cells = []; lastCol = -1;
        } else if (t.local === 'c') {
          const ref = M.attr(t, null, 'r');
          cell = { col: ref ? colIndex(ref) : lastCol + 1, type: M.attr(t, null, 't') || 'n', v: '', text: null };
          lastCol = cell.col;
        } else if (t.local === 'v') inV = 1;
        else if (t.local === 'is') { inIs = 1; if (cell) cell.text = ''; }
        else if (t.local === 't' && inIs) inTT = 1;
      } else if (t.type === 'end') {
        if (t.local === 'v') inV = 0;
        else if (t.local === 'is') inIs = 0;
        else if (t.local === 't') inTT = 0;
        else if (t.local === 'c' && cell) {
          const val = cellValue(cell);
          if (val !== '') cells.push([cell.col, val]);
          cell = null;
        } else if (t.local === 'row' && row !== null) {
          while (emitted < row - 1) { sink.add('\n'); emitted++; }
          cells.sort((a, b) => a[0] - b[0]);
          sink.add(csvLine(cells) + '\n');
          emitted = row; row = null; cells = [];
        }
      } else if (t.type === 'text' && cell) {
        if (inV) cell.v += t.text;
        else if (inTT) cell.text += t.text;
      }
    });
  }

  // ODS: first table only; empty rows and cells at the end of the table are not written.
  async function odsCsv(M, zip, sink, signal, notes) {
    let tdepth = 0, tables = 0, firstDone = false, row = null, rowRep = 1, cells = [], col = 0;
    let cell = null, para = 0, ann = 0, blankRun = 0, sawSecond = false;
    const attrOf = (t, local) => t.attributes?.find(a => a.local === local)?.value;
    const isText = t => ODF_TEXT.test(t.uri || '');
    const ok = await scanText(M, zip, 'content.xml', sink, signal, t => {
      if (firstDone) {
        if (t.type === 'start' && t.local === 'table' && /:table:1\.0$/.test(t.uri || '')) sawSecond = true;
        return;
      }
      if (t.type === 'start') {
        if (t.local === 'table' && /:table:1\.0$/.test(t.uri || '')) {
          tdepth++;
          if (tdepth === 1) { tables++; if (tables > 1) sawSecond = true; }
        } else if (tdepth === 1 && t.local === 'table-row') {
          row = true; rowRep = Number(attrOf(t, 'number-rows-repeated')) || 1; cells = []; col = 0;
        } else if (row && tdepth === 1 && (t.local === 'table-cell' || t.local === 'covered-table-cell')) {
          const rep = Number(attrOf(t, 'number-columns-repeated')) || 1;
          const vt = attrOf(t, 'value-type');
          let v = '';
          if (vt === 'float' || vt === 'percentage' || vt === 'currency') v = attrOf(t, 'value') || '';
          else if (vt === 'date') v = attrOf(t, 'date-value') || '';
          else if (vt === 'boolean') v = (attrOf(t, 'boolean-value') || '') === 'true' ? 'TRUE' : 'FALSE';
          else if (vt === 'string') v = attrOf(t, 'string-value') ?? '';
          cell = { col, rep, vt, v, text: '' };
        } else if (cell && isText(t) && t.local === 'p') { if (ann === 0) { if (cell.text) cell.text += '\n'; para++; } }
        else if (cell && isText(t) && t.local === 's' && para && ann === 0) cell.text += ' '.repeat(Math.min(Math.max(Number(attrOf(t, 'c')) || 1, 1), 1000));
        else if (cell && isText(t) && t.local === 'tab' && para && ann === 0) cell.text += '\t';
        else if (cell && isText(t) && t.local === 'line-break' && para && ann === 0) cell.text += '\n';
        else if (t.local === 'annotation') ann++;
      } else if (t.type === 'end') {
        if (t.local === 'table' && /:table:1\.0$/.test(t.uri || '')) {
          tdepth--;
          if (tdepth === 0) { firstDone = true; }
        } else if (tdepth === 1 && t.local === 'table-row' && row) {
          row = null;
          const line = cells.length ? csvLine(cells) : null;
          if (line === null) blankRun += rowRep;
          else {
            for (let i = 0; i < blankRun; i++) sink.add('\n');
            blankRun = 0;
            for (let i = 0; i < rowRep; i++) sink.add(line + '\n');
          }
          cells = [];
        } else if (cell && (t.local === 'table-cell' || t.local === 'covered-table-cell') && tdepth === 1) {
          const value = cell.vt === 'string' || !cell.vt ? (cell.text || cell.v) : cell.v;
          if (value !== '') cells.push([cell.col, value, cell.rep]);
          col += cell.rep; cell = null; para = 0;
        } else if (t.local === 'annotation') ann--;
        else if (cell && isText(t) && t.local === 'p' && ann === 0) para--;
      } else if (t.type === 'text' && cell && para > 0 && ann === 0) cell.text += t.text;
    });
    if (!ok) throw fail('This spreadsheet has no content.');
    if (sawSecond) notes.push('Only the first sheet was saved. This spreadsheet has more than one sheet.');
  }

  // ---- entry point -------------------------------------------------------

  async function convertDoc(file, ext, originalExt, o) {
    const M = await mods();
    if (ext === 'txt' && originalExt === 'rtf') {
      const { writeRtfText } = await import(new URL('visual-viewers/rtf/rtf-text.mjs?v=644d999e', document.baseURI).href);
      const rtfSink = sinkFor(o.out);
      await writeRtfText(file, async s => { rtfSink.add(s); await rtfSink.drain(); }, o.signal);
      return { notes: [] };
    }
    let zip;
    try { zip = await M.openZip(file, o.signal); }
    catch { throw fail('This file is not a readable Office package. It may be damaged, or it may be an older binary format that has no text export.'); }
    const notes = [];
    const sink = sinkFor(o.out);
    if (ext === 'csv') sink.add('﻿');  // UTF-8 byte order mark so spreadsheet apps read non-ASCII text correctly
    if (ext === 'csv' && CSV_FROM.has(originalExt)) {
      if (originalExt === 'xlsx') await xlsxCsv(M, zip, sink, o.signal, notes);
      else await odsCsv(M, zip, sink, o.signal, notes);
    } else if (ext === 'txt' && TXT_FROM.has(originalExt)) {
      if (originalExt === 'docx') await docxTxt(M, zip, sink, o.signal);
      else if (originalExt === 'pptx') await pptxTxt(M, zip, sink, o.signal);
      else if (originalExt === 'hwpx') await hwpxTxt(M, zip, sink, o.signal);
      else await odfTxt(M, zip, sink, o.signal, originalExt === 'odp');
    } else throw fail('This file cannot be saved as ' + ext.toUpperCase() + '.');
    await sink.drain();
    return { notes };
  }

  const bridge = (g.HMPConvertSaveAs = g.HMPConvertSaveAs || {});
  bridge.handlesDoc = (ext, originalExt) => (ext === 'txt' && TXT_FROM.has(originalExt)) || (ext === 'csv' && CSV_FROM.has(originalExt));
  const previousFormatsFor = bridge.formatsFor;
  bridge.formatsFor = (kind, originalExt, list) => {
    if (kind !== 'document') return previousFormatsFor ? previousFormatsFor(kind, originalExt, list) : list;
    const extra = [];
    if (TXT_FROM.has(originalExt)) extra.push('txt');
    if (CSV_FROM.has(originalExt)) extra.push('csv');
    return [...list, ...extra];
  };
  bridge.docStage = async function ({ file, ext, originalExt, signal, check, progress, createStage, diskOutputs }) {
    const stage = await createStage(ext, 'Text export');
    let committed = false, stream = null;
    try {
      stream = await stage.target.createWritable();
      const r = await convertDoc(file, ext, originalExt, { out: stream, signal, check, progress });
      signal.throwIfAborted();
      await stream.close(); stream = null;
      const output = await stage.target.getFile();
      diskOutputs.set(output, stage.cleanup);
      committed = true;
      output.hmpNotes = r.notes;
      return output;
    } finally {
      if (stream) await stream.abort().catch(() => {});
      if (!committed) await stage.cleanup();
    }
  };
  bridge.docWriteTo = async function ({ file, ext, originalExt, signal, check, progress, openWritable }) {
    const stream = await openWritable();
    let committed = false, r = { notes: [] };
    try {
      r = await convertDoc(file, ext, originalExt, { out: stream, signal, check, progress });
      signal.throwIfAborted();
      await stream.close(); committed = true;
    } finally { if (!committed) await stream.abort().catch(() => {}); }
    return r;
  };
  g.HMPConvertDoc = { convertDoc };
})(globalThis);
