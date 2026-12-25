// RTF rebuild-on-save. load() reads the file with the app's own RTF parser (../../rtf/rtf-parser.mjs) into an editable
// document model, applyEdits() changes text by paragraph id, save() writes a NEW RTF file from scratch (no original bytes
// are copied). Own MIT code, written from the public RTF Specification 1.9.1.
//
// Output is pure 7-bit ASCII: every non-ASCII character is written as \uN (signed 16-bit, UTF-16 unit by unit) with a
// '?' fallback, so the result never depends on a code page (CP949 / CP932 / CP1252 readers all agree).
import {RtfParser} from '../../rtf/rtf-parser.mjs?v=0e5c560c';
import {newTables} from '../../rtf/rtf-tables.mjs';
import {toBlob as anyBlob} from '../common/bytes.mjs?v=2922f7f6';
import {applyRunEdits, replaceRunRange, baseSpansOf, uniqueNames} from '../common/edits.mjs?v=1b445f45';
import {capsFor, normColor, ptToHalf} from '../common/charfmt.mjs?v=a7f94eec';
import {groupByPara, withPictures, blobOf} from '../common/pictures.mjs?v=dcad9cdb';
import {applyExisting, setSeen} from './rtf-picture-edits.mjs?v=59a13694';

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
  try { return anyBlob(src); } catch { throw new RebuildError('input', 'Unsupported input.'); }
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
//       {id, fmt: SPANS}                character formatting over the (edited) paragraph text, see ../common/charfmt.mjs
const F_B = 1, F_I = 2, F_U = 4, F_S = 8;
const toRgb = hexc => { const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/.exec(hexc); return m ? `rgb(${parseInt(m[1], 16)},${parseInt(m[2], 16)},${parseInt(m[3], 16)})` : null; };
// One run <- one DELTA: flags f (bold/italic/underline/strike), z half-points, c 'rgb(r,g,b)', n font name. save() appends new fonts / colours to the tables.
function applyDelta(r, d) {
  let f = r.f | 0;
  for (const [k, bit] of [['bold', F_B], ['italic', F_I], ['underline', F_U], ['strike', F_S]]) if (typeof d[k] === 'boolean') f = d[k] ? f | bit : f & ~bit;
  if (f) r.f = f; else delete r.f;
  if (d.size !== undefined) { const z = ptToHalf(d.size); if (z === 24) delete r.z; else r.z = z; }
  if (d.color !== undefined) { if (d.color === 'auto') delete r.c; else { const c = toRgb(d.color); if (c) r.c = c; } }
  if (d.font !== undefined) r.n = d.font;
}
export const applyEdits = (model, edits) => applyRunEdits(model, edits, {Err: RebuildError, runKey: 'rs', apply: applyDelta});
export const fmtCaps = capsFor('rtf'); // every property can be stored (\b \i \ul \strike \fs \cf \f)
// The existing formatting of paragraph `id` as SPANS over its text (effective direct formatting of each run).
export function baseSpans(model, id) {
  const p = model.paras.find(q => q.id === id); if (!p) return [];
  return baseSpansOf(p.rs, r => {
    const f = r.f | 0, d = {bold: !!(f & F_B), italic: !!(f & F_I), underline: !!(f & F_U), strike: !!(f & F_S), size: (r.z || 24) / 2, color: (r.c && normColor(r.c)) || 'auto'};
    if (r.n) d.font = r.n;
    return d;
  });
}
// Font names used in the document (for the font list).
export function fonts(model) {
  const out = [];
  const walk = b => { if (b.t === 'p') for (const r of b.rs || []) { if (r.n) out.push(r.n); } else if (b.t === 'row') for (const c of b.cells) for (const x of c.bl) walk(x); };
  for (const b of model.blocks) walk(b);
  return uniqueNames(out);
}
// Shared with hwp-rebuild.mjs (one copy: ../common/edits.mjs).
export const replaceRange = replaceRunRange;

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

const BLIP = {png: '\\pngblip', jpeg: '\\jpegblip', emf: '\\emfblip', wmf: '\\wmetafile8', dib: '\\dibitmap0'};
const hex = u8 => { let s = ''; for (let i = 0; i < u8.length; i++) s += (u8[i] < 16 ? '0' : '') + u8[i].toString(16); return s; };

// Async generator of string chunks (ASCII). Memory: the model plus one chunk.
// opts.pictures: pictures the user added (common/pictures.mjs). Each is written as {\pict\pngblip|\jpegblip ...} in its own
// paragraph before / after the paragraph `at.para` ('p<N>'); the model itself is left unchanged.
export async function* saveChunks(model, opts = {}) {
  const ed = opts.edits;
  yield* withPictures(model, opts.pictures, (m, p, u) => addPictures(m, p, u, ed), () => saveChunks0(model, opts), {always: !!ed?.pictures?.length});
}
function addPictures(model, pics, undo, edits) {
  applyExisting(model, edits?.pictures, undo);
  const groups = groupByPara(pics, {floating: false});
  const home = new Map();   // paragraph -> array holding it
  const walk = (arr) => { for (const b of arr) { if (b.t === 'p') home.set(b.id, [arr, b]); else if (b.t === 'row') for (const c of b.cells) walk(c.bl); } };
  walk(model.blocks);
  const n0 = model.blobs.length;
  undo.add(() => { model.blobs.length = n0; });
  for (const [para, g] of groups) {
    const h = home.get(para);
    if (!h) throw new RebuildError('id', 'Unknown paragraph ' + para + '.');
    const mk = (p) => {
      const idx = model.blobs.push({blob: new Blob([p.bytes], {type: p.mime}), kind: p.ext}) - 1;
      const pw = p.pxW ? Math.round(p.pxW * 2540 / 96) : 0, ph = p.pxH ? Math.round(p.pxH * 2540 / 96) : 0;
      const run = {img: idx, gw: Math.round(p.w * 20), gh: Math.round(p.h * 20), pw, ph, w: Math.round(p.w * 96 / 72), h: Math.round(p.h * 96 / 72)};
      if (p.crop) setSeen(run, p.w, p.h, p.crop);
      return {t: 'p', a: 0, rs: [run]};
    };
    if (g.before.length) undo.insert(h[0], h[1], false, g.before.map(mk));
    if (g.after.length) undo.insert(h[0], h[1], true, g.after.map(mk));
  }
}
async function* saveChunks0(model, {signal} = {}) {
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
        if (r.pw && r.ph) hd += `\\picw${r.pw}\\pich${r.ph}`;   // natural size, HIMETRIC (pictures added by the user)
        if (r.cr) {
          // Cropped: goal = the whole picture, \piccrop* = the cut parts in twips of that goal, shown = (goal - crop) * scale / 100 (Word's rule).
          // The scale is 101, not 100: LibreOffice ignores the crop words at exactly 100.
          const S = 101, gw = Math.round((r.fw || r.w) * 15 * 100 / S), gh = Math.round((r.fh || r.h) * 15 * 100 / S);
          hd += `\\picscalex${S}\\picscaley${S}\\piccropl${Math.round(r.cr.l * gw)}\\piccropt${Math.round(r.cr.t * gh)}\\piccropr${Math.round(r.cr.r * gw)}\\piccropb${Math.round(r.cr.b * gh)}\\picwgoal${gw}\\pichgoal${gh}`;
        } else if (r.gw && r.gh) hd += `\\picwgoal${r.gw}\\pichgoal${r.gh}`;   // shown size, twips
        else {
          if (r.w) hd += `\\picwgoal${Math.round(r.w * 15)}`;
          if (r.h) hd += `\\pichgoal${Math.round(r.h * 15)}`;
        }
        yield hd + '\n';
        const skip = bl.kind === 'dib' ? 14 : 0;   // the viewer put a BMP file header in front of a DIB; RTF holds the bare DIB
        for (let o = skip; o < bl.blob.size; o += 32768) {
          const u8 = new Uint8Array(await bl.blob.slice(o, Math.min(bl.blob.size, o + 32768)).arrayBuffer());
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

export const save = (model, opts) => blobOf(saveChunks(model, opts), outputMime);
