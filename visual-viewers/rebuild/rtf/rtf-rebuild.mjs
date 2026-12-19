// RTF rebuild-on-save. load() reads the file with the app's own RTF parser (../../rtf/rtf-parser.mjs) into an editable
// document model, applyEdits() changes text by paragraph id, save() writes a NEW RTF file from scratch (no original bytes
// are copied). Own MIT code, written from the public RTF Specification 1.9.1.
//
// Output is pure 7-bit ASCII: every non-ASCII character is written as \uN (signed 16-bit, UTF-16 unit by unit) with a
// '?' fallback, so the result never depends on a code page (CP949 / CP932 / CP1252 readers all agree).
import {RtfParser} from '../../rtf/rtf-parser.mjs';
import {newTables} from '../../rtf/rtf-tables.mjs';

export const outputExt = 'rtf';
export const outputMime = 'application/rtf';
// Editing needs the whole document model in RAM (measured: up to ~50x the file size for run-dense text, far less for
// normal documents; pictures are kept as Blobs). maxRuns bounds the worst case.
// Above this size the file stays view-only (the normal viewer still opens it with flat memory).
export const limits = {maxBytes: 8 * 1024 * 1024, maxParagraphs: 200000, maxRuns: 400000, maxImageBytes: 32 * 1024 * 1024};
export const note = 'Saving rebuilds this file as a new RTF; some advanced formatting (styles, headers, footers, footnotes, fields) may be simplified.';
export const tooBigNote = 'This document is too large to edit here, but you can still read it.';

const READ = 327680;
const MIN_FONT = 'Times New Roman';

export class RebuildError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

async function toBlob(src) {
  if (typeof Blob !== 'undefined' && src instanceof Blob) return src;
  if (src instanceof ArrayBuffer || ArrayBuffer.isView(src)) return new Blob([src]);
  throw new RebuildError('input', 'Unsupported input.');
}

// ---- load ------------------------------------------------------------------------------------------------------
export async function load(src, {signal} = {}) {
  const file = await toBlob(src);
  if (file.size > limits.maxBytes) throw new RebuildError('too-big', tooBigNote);
  const head = new Uint8Array(await file.slice(0, 4096).arrayBuffer());
  let i = 0;
  while (i < head.length && head[i] <= 32) i++;
  if (String.fromCharCode(...head.subarray(i, i + 5)) !== '{\\rtf') throw new RebuildError('format', 'This does not look like an RTF document.');
  const T = newTables(), blocks = [], blobs = [];
  let count = 0, runs = 0;
  const sink = b => {
    // flatten V8 rope strings (the parser appends char by char)
    const flat = x => { if (x.t === 'p') for (const r of x.rs) { if (r.s) r.s.charCodeAt(0); } else if (x.t === 'row') for (const c of x.cells) for (const y of c.bl) flat(y); };
    flat(b);
    runs += b.t === 'p' ? b.rs.length : 8;
    if (++count > limits.maxParagraphs || runs > limits.maxRuns) throw new RebuildError('too-big', tooBigNote);
    if (b.fn) return; // footnote bodies are dropped (listed in model.lost)
    blocks.push(b);
  };
  let snap = null, pos = 0;
  const warn = new Set();
  for (;;) {
    signal?.throwIfAborted();
    const p = RtfParser.restore(snap, pos, {T, collect: true, sink, blobs});
    let q = pos, r = 0;
    while (q < file.size) {
      const n = Math.min(READ, file.size - q);
      const u8 = new Uint8Array(await file.slice(q, q + n).arrayBuffer());
      r = p.feed(u8, 0, u8.length, q);
      if (r) break;
      q += u8.length;
    }
    if (r === 1) { p.finishWindow(p.boundaryAbs); snap = p.snapshot(); pos = p.boundaryAbs; for (const w of p.warn) warn.add(w); }
    else { p.finish(); for (const w of p.warn) warn.add(w); break; }
  }
  const model = {kind: 'rtf', doc: {...T.doc}, meta: {...T.meta}, blocks, blobs, paras: [], lost: ['styles', 'headers/footers', 'footnotes', 'fields except links', 'embedded objects', 'drawing shapes']};
  index(model);
  return model;
}

// Stable ids: 'p<N>' numbers every paragraph in document order, table-cell paragraphs included.
function index(model) {
  const paras = [];
  const walk = b => {
    if (b.t === 'row') { for (const c of b.cells) for (const x of c.bl) walk(x); }
    else if (b.t === 'p') { b.id = 'p' + paras.length; paras.push(b); }
  };
  for (const b of model.blocks) walk(b);
  model.paras = paras;
}

export function paragraphs(model) {
  return model.paras.map(p => ({id: p.id, text: textOf(p), label: p.lb || ''}));
}
export const textOf = p => (p.rs || []).map(r => r.s || '').join('');

// ---- edits -----------------------------------------------------------------------------------------------------
// edit: {id, text}                      replace the whole paragraph text (keeps the formatting of the first text run)
//       {id, offset, remove?, insert?}  replace `remove` characters at `offset` by `insert`
export function applyEdits(model, edits) {
  const byId = new Map(model.paras.map(p => [p.id, p]));
  let changed = 0;
  for (const e of edits) {
    const p = byId.get(e.id);
    if (!p) throw new RebuildError('id', 'Unknown paragraph ' + e.id);
    const cur = textOf(p);
    if (typeof e.text === 'string') {
      if (e.text === cur) continue;
      replaceRange(p, 0, cur.length, e.text);
    } else {
      const off = e.offset | 0, rem = e.remove | 0, ins = e.insert || '';
      if (off < 0 || rem < 0 || off + rem > cur.length) throw new RebuildError('range', 'Edit outside the paragraph.');
      if (!rem && !ins) continue;
      replaceRange(p, off, rem, ins);
    }
    changed++;
  }
  return changed;
}

export function replaceRange(p, off, rem, ins, runKey = 'rs') {
  const rs = p[runKey] || (p[runKey] = []), end = off + rem;
  // Which text run receives the inserted text: the one that ends at/after the offset (typing continues its formatting).
  let pos = 0, target = -1;
  rs.forEach((r, k) => {
    if (r.s === undefined) return;
    const a = pos, b = pos + r.s.length; pos = b;
    if (target < 0 && ((a < off && off <= b) || (off === 0 && a === 0))) target = k;
  });
  if (target < 0) { for (let k = rs.length - 1; k >= 0; k--) if (rs[k].s !== undefined) { target = k; break; } }
  const out = []; pos = 0;
  rs.forEach((r, k) => {
    if (r.s === undefined) { out.push(r); return; }
    const a = pos, b = pos + r.s.length; pos = b;
    let s = r.s;
    if (b > off && a < end) s = r.s.slice(0, Math.max(0, off - a)) + r.s.slice(Math.max(0, Math.min(r.s.length, end - a)));
    if (k === target) { const at = Math.min(s.length, Math.max(0, off - a)); s = s.slice(0, at) + ins + s.slice(at); }
    out.push(s === r.s ? r : {...r, s});
  });
  if (target < 0 && ins) out.push({s: ins});
  p[runKey] = out.filter(r => r.s === undefined || r.s !== '');
}

// ---- save ------------------------------------------------------------------------------------------------------
function esc(s) {
  let o = '';
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c === 92) o += '\\\\';
    else if (c === 123) o += '\\{';
    else if (c === 125) o += '\\}';
    else if (c === 9) o += '\\tab ';
    else if (c === 10) o += '\\line ';
    else if (c === 13) { /* dropped */ }
    else if (c >= 32 && c < 127) o += s[i];
    else if (c < 32) { /* other controls dropped */ }
    else o += '\\u' + (c > 32767 ? c - 65536 : c) + '?';
  }
  return o;
}
const rgb = s => { const m = /^rgb\((\d+),(\d+),(\d+)\)$/.exec(s || ''); return m ? [+m[1], +m[2], +m[3]] : null; };
const HANGUL = /[\u1100-\u11ff\u3130-\u318f\uac00-\ud7af]|malgun|batang|gulim|dotum|gungsuh|myeongjo|hamchorom|hy[a-z]*|nanum|noto sans cjk kr/i;

function collectTables(model) {
  const fonts = new Map(), colors = new Map();
  const addFont = n => { n = n || MIN_FONT; if (!fonts.has(n)) fonts.set(n, fonts.size); };
  const addColor = c => { const v = rgb(c); if (!v) return; const k = v.join(','); if (!colors.has(k)) colors.set(k, colors.size + 1); };
  addFont(MIN_FONT);
  const walkP = p => { for (const r of p.rs || []) { if (r.s !== undefined) { addFont(r.n); addColor(r.c); addColor(r.g); } } };
  const walk = b => {
    if (b.t === 'p') walkP(b);
    else if (b.t === 'row') for (const c of b.cells) { addColor(c.bg); for (const s of Object.values(c.bd || {})) addColor(s.c); for (const x of c.bl) walk(x); }
  };
  for (const b of model.blocks) walk(b);
  return {fonts, colors};
}

const BLIP = {png: '\\pngblip', jpeg: '\\jpegblip', emf: '\\emfblip', wmf: '\\wmetafile8'};
const hex = u8 => { let s = ''; for (let i = 0; i < u8.length; i++) s += (u8[i] < 16 ? '0' : '') + u8[i].toString(16); return s; };

// Async generator of string chunks (ASCII). Memory: the model plus one chunk.
export async function* saveChunks(model, {signal} = {}) {
  const {fonts, colors} = collectTables(model);
  const d = model.doc;
  let h = '{\\rtf1\\ansi\\ansicpg1252\\uc1\\deff0\n{\\fonttbl';
  for (const [n, id] of fonts) h += `{\\f${id}\\fnil${HANGUL.test(n) ? '\\fcharset129' : '\\fcharset0'} ${esc(n)};}`;
  h += '}\n{\\colortbl;';
  for (const k of colors.keys()) { const [r, g, b] = k.split(','); h += `\\red${r}\\green${g}\\blue${b};`; }
  h += '}\n';
  const title = model.meta?.title;
  if (title) h += `{\\info{\\title ${esc(title)}}}\n`;
  h += `\\paperw${d.pw}\\paperh${d.ph}\\margl${d.ml}\\margr${d.mr}\\margt${d.mt}\\margb${d.mb}\n`;
  yield h;
  const cidx = c => { const v = rgb(c); return v ? colors.get(v.join(',')) : 0; };
  const dropped = {images: 0};

  async function* para(p, inCell) {
    let s = inCell ? '\\pard\\intbl' : '\\pard';
    if (p.a) s += ['', '\\qc', '\\qr', '\\qj'][p.a] || '';
    if (p.li) s += '\\li' + p.li;
    if (p.ri) s += '\\ri' + p.ri;
    if (p.fi) s += '\\fi' + p.fi;
    if (p.sb) s += '\\sb' + p.sb;
    if (p.sa) s += '\\sa' + p.sa;
    if (p.sl) s += '\\sl' + p.sl + '\\slmult' + (p.slm ? 1 : 0);
    s += ' ';
    if (p.lb) s += esc(p.lb) + '\\tab ';
    yield s;
    for (const r of p.rs || []) {
      if (r.img !== undefined) {
        const bl = model.blobs[r.img];
        const tag = bl && BLIP[bl.kind];
        if (!tag || bl.blob.size > limits.maxImageBytes) { dropped.images++; continue; }
        let hd = '{\\pict' + tag;
        if (r.w) hd += `\\picwgoal${Math.round(r.w * 15)}`;
        if (r.h) hd += `\\pichgoal${Math.round(r.h * 15)}`;
        yield hd + '\n';
        for (let o = 0; o < bl.blob.size; o += 32768) {
          const u8 = new Uint8Array(await bl.blob.slice(o, o + 32768).arrayBuffer());
          let t = hex(u8), line = '';
          for (let k = 0; k < t.length; k += 128) line += t.slice(k, k + 128) + '\n';
          yield line;
        }
        yield '}';
        continue;
      }
      if (r.s === undefined || r.s === '') continue;
      let g = '{';
      const f = r.f | 0;
      if (r.n && fonts.get(r.n)) g += '\\f' + fonts.get(r.n);
      if (r.z) g += '\\fs' + r.z;
      if (f & 1) g += '\\b';
      if (f & 2) g += '\\i';
      if (f & 4) g += '\\ul';
      if (f & 8) g += '\\strike';
      if (f & 16) g += '\\super';
      if (f & 32) g += '\\sub';
      if (f & 64) g += '\\caps';
      if (f & 128) g += '\\scaps';
      const c = cidx(r.c); if (c) g += '\\cf' + c;
      const bg = cidx(r.g); if (bg) g += '\\chcbpat' + bg + '\\highlight' + bg;
      g += ' ';
      const body = g + esc(r.s) + '}';
      if (r.k) yield `{\\field{\\*\\fldinst HYPERLINK "${r.k.replace(/["\\{}\r\n]/g, '')}"}{\\fldrslt ${body}}}`;
      else yield body;
    }
  }
  const BD = {t: 'clbrdrt', l: 'clbrdrl', b: 'clbrdrb', r: 'clbrdrr'};
  // A cell's last paragraph ends with \cell instead of \par: emit \par only between paragraphs.
  async function* row(b) {
    let s = '\\trowd\\trgaph60';
    let x = 0;
    for (const c of b.cells) {
      if (c.va === 1 || c.va === 'c') s += '\\clvertalc';
      for (const [k, v] of Object.entries(c.bd || {})) {
        if (!BD[k]) continue;
        s += `\\${BD[k]}\\brdrs\\brdrw${Math.max(10, v.w || 10)}`;
        const ci = cidx(v.c); if (ci) s += '\\brdrcf' + ci;
      }
      const bg = cidx(c.bg); if (bg) s += '\\clcbpat' + bg;
      x += Math.max(1, c.w || 1000);
      s += '\\cellx' + x;
    }
    yield s + '\n';
    for (const c of b.cells) {
      const ps = c.bl.filter(z => z.t === 'p');
      if (!ps.length) yield '\\pard\\intbl ';
      let k = 0;
      for (const p of ps) { if (k++) yield '\\par\n'; yield* para(p, true); }
      yield '\\cell\n';
    }
    yield '\\row\n';
  }
  let n = 0;
  for (const b of model.blocks) {
    if (++n % 256 === 0) signal?.throwIfAborted();
    if (b.t === 'pb') yield '\\pard\\page\n';
    else if (b.t === 'row') yield* row(b);
    else if (b.t === 'p') { yield* para(b, false); yield '\\par\n'; }
  }
  yield '}\n';
  model.saveReport = {droppedImages: dropped.images};
}

export async function save(model, opts) {
  const parts = [];
  for await (const c of saveChunks(model, opts)) parts.push(c);
  return new Blob(parts, {type: outputMime});
}
