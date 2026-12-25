// Put pictures the user dragged in into a text-family file and save it.
//
//   saveTextWithPictures(kind, text, pictures, { name, encoding, bom }) -> Promise<{ blob, ext, mime, note }>
//
//   kind      'html' (html/htm/xhtml) | 'md' | 'txt' | 'tex' (tex/ltx/latex)
//   text      the whole file as the editor shows it (decoded, line endings untouched, a BOM is either kept in the text as U+FEFF or given as `bom`)
//   pictures  the shared Picture list (common/pictures.mjs). Only { kind:'flow', para, after } is used here (page/x/y are ignored: a text file has no pages).
//   name      the file name (used for the alt text of nothing; for the .tex inside the zip and for picture file names)
//   encoding  the source encoding as code/encoding.mjs names it: 'utf-8' | 'utf-16le' | 'utf-16be' | 'euc-kr' (CP949) | 'windows-1252' | ... (html / md / tex are written back in it)
//
// ---- the `para` ids of the text family -------------------------------------------------------------------------------------------
// The text editors (doc-edit.mjs text editor, html-edit.mjs, md-edit.mjs) know a place in the file by its ORIGINAL LINE: html-edit.mjs reports
// {line (0-based), col} for the text under the pointer; the text editor works in lines; md-edit.mjs works in blocks (data-blk = i) whose source starts
// at byte offset md-reader's starts[i]. So for every kind:
//
//   'line:<n>'          0-based line of the WHOLE file (lines end at "\n"; a file with no "\n" but "\r" ends lines at "\r")
//   'line:<n>:<col>'    (html only, optional) the same with the 0-based column of the text node, for pages that put many blocks on one line
//   'byte:<b>'          (md / txt / tex / html) the byte offset of the first character of the block in the file bytes in `encoding`
//                       (a BOM counts); this is what md-reader's starts[i] holds for the block under the pointer
//
// The anchor BLOCK is found from that place:
//   html  the innermost block element (p, div, h1-h6, ul, ol, table, pre, blockquote, section, ...) around it. A picture goes before / after it as
//         <p><img src="data:...;base64,..." width height alt></p>. Inside a table cell (td, th) or list item (li, dd, dt) or body it goes inside, at the start / end.
//   md    the Markdown block (lines up to a blank line; a heading, a fenced code block and the front matter are blocks of their own). The line
//         ![name](data:image/png;base64,...) goes before / after it, separated by blank lines. (Markdown has no size: the picture shows at its natural size.)
//   txt   the line (one paragraph of the .docx per line); the picture is its own paragraph before / after that line.
//   tex   the LaTeX paragraph (lines up to a blank line); inside \begin{x}...\end{x} the whole outermost environment; in the preamble the start of the
//         document body. \begin{center}\includegraphics[width=<w>pt]{file}\end{center} goes before / after it.
// `after` true = after the block, false/missing = before it.
//
// Results: html / md -> same extension, the file otherwise byte-identical (same encoding, same line endings);
//          txt -> .docx (the text file cannot hold a picture) with a `note`; tex -> .zip with the .tex and the picture files, with a `note`.
// Errors are RebuildError with .code 'too-big' (over 64 M characters: view-only), 'id' (unknown place), 'format' (bad picture / unsupported kind) and a friendly .message.
import { RebuildError } from '../common/bytes.mjs?v=2922f7f6';
import { normalizePictures } from '../common/pictures.mjs?v=dcad9cdb';
import { encodeSource, bomBytes } from '../../code/encoding.mjs?v=43770277';
import { save as saveDocx } from '../doc/docx-writer.mjs?v=ac6c4bc2';
import { zipBlob } from '../common/zip-writer.mjs?v=0c7a7ca7';
import { existingOps, cropWrap, attrEsc } from './text-picture-edits.mjs?v=b719910a';

export const limits = Object.freeze({ maxChars: 64 * 1024 * 1024 });
export const tooBigNote = 'This file is too large to add pictures to here, but you can still read it.';
export const TXT_NOTE = "A text file can't hold pictures, so this copy is saved as a Word document (.docx).";
export const TEX_NOTE = 'Saved as a .zip with the TeX file and its pictures.';
const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const err = (code, msg) => new RebuildError(code, msg);

// ---- places ----------------------------------------------------------------------------------------------------------------------
function lineStarts(text) {
  const brk = text.indexOf('\n') < 0 && text.indexOf('\r') >= 0 ? '\r' : '\n';
  const out = [0];
  for (let i = text.indexOf(brk); i >= 0; i = text.indexOf(brk, i + 1)) out.push(i + 1);
  return out;
}
const lineEnd = (text, starts, n) => { let e = n + 1 < starts.length ? starts[n + 1] - 1 : text.length; if (e > starts[n] && text[e - 1] === '\r' && text[e] === '\n') e--; return e; };   // end without the line break
const eolOf = (text) => { const i = text.search(/[\r\n]/); return i < 0 ? '\r\n' : text[i] === '\r' ? (text[i + 1] === '\n' ? '\r\n' : '\r') : '\n'; };
function byteToChar(text, b, encoding, bomLen) {
  let bytes = bomLen, i = 0;
  const cache = new Map();
  const size = (c) => { if (encoding === 'utf-8') { const u = c.codePointAt(0); return u < 0x80 ? 1 : u < 0x800 ? 2 : u < 0x10000 ? 3 : 4; } if (encoding.startsWith('utf-16')) return 2 * c.length; let s = cache.get(c); if (s === undefined) { try { s = encodeSource(c, encoding).length; } catch { s = 1; } cache.set(c, s); } return s; };
  if (text.charCodeAt(0) === 0xfeff) bytes = 0;   // a BOM kept in the text counts through the loop
  while (i < text.length && bytes < b) { const c = String.fromCodePoint(text.codePointAt(i)); bytes += size(c); i += c.length; }
  return i;
}
// -> { line, col } : the place the id names, as a line number and an optional column
function parsePlace(id, text, starts, encoding, bomLen) {
  if (Number.isInteger(id) && id >= 0) id = 'line:' + id;   // a moved picture names its place by the line number the view reports
  const m = /^line:(\d+)(?::(\d+))?$/.exec(id || '') || null, b = /^byte:(\d+)$/.exec(id || '');
  if (m) {
    const line = +m[1];
    if (line >= starts.length) throw err('id', `This place (line ${line + 1}) is not in the file.`);
    return { line, col: m[2] === undefined ? null : +m[2] };
  }
  if (b) {
    const at = byteToChar(text, +b[1], encoding, bomLen);
    let lo = 0, hi = starts.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (starts[mid] <= at) lo = mid; else hi = mid - 1; }
    return { line: lo, col: at - starts[lo] };
  }
  throw err('id', 'This place in the file is not known (' + id + ').');
}
const b64 = (u8) => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); };
const apply = (text, ins) => {   // ins: [{pos, phase, str}] applied from the end so positions stay valid; equal positions keep the given order
  const list = ins.map((x, i) => ({ ...x, i })).sort((a, c) => a.pos - c.pos || (a.end !== undefined) - (c.end !== undefined) || a.phase - c.phase || a.i - c.i);
  const parts = []; let at = 0;
  for (const x of list) { if (x.pos < at) continue; parts.push(text.slice(at, x.pos), x.str); at = x.end ?? x.pos; }   // x.end: a replacement of [pos, end)
  parts.push(text.slice(at));
  return parts.join('');
};
const attr = (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/[\r\n]+/g, ' ');
const px = (pt) => Math.max(1, Math.round(pt * 96 / 72));
const num = (v) => String(Math.round(v * 100) / 100);

// ---- html ------------------------------------------------------------------------------------------------------------------------
const BLOCKS = new Set('p div h1 h2 h3 h4 h5 h6 ul ol li dl dd dt table td th blockquote pre section article header footer nav aside main figure form fieldset address details center body'.split(' '));
const INNER = new Set(['td', 'th', 'li', 'dd', 'dt', 'body']);
const CLOSES = { p: ['p'], li: ['li'], dd: ['dd', 'dt'], dt: ['dd', 'dt'], td: ['td', 'th'], th: ['td', 'th'], tr: ['td', 'th', 'tr'] };
const P_ENDERS = new Set('div h1 h2 h3 h4 h5 h6 ul ol table blockquote pre section article header footer nav aside main figure form fieldset address details center p li dl dd dt'.split(' '));
// Every block element of the page as { name, start, openEnd, closeStart, end } (the same tokenizer is used for the whole file once).
function htmlBlocks(text) {
  const re = /<!--[\s\S]*?-->|<(script|style|textarea|title|noscript)\b(?:"[^"]*"|'[^']*'|[^>"'])*>[\s\S]*?<\/\1\s*>|<(\/?)([A-Za-z][A-Za-z0-9:-]*)((?:"[^"]*"|'[^']*'|[^>"'])*)>|<![^>]*>|<\?[\s\S]*?\?>/gi;
  const out = [], stack = [];
  const close = (el, at, closeStart) => { el.closeStart = closeStart; el.end = at; out.push(el); };
  let m;
  while ((m = re.exec(text))) {
    if (!m[3]) continue;
    const name = m[3].toLowerCase(), end = m.index + m[0].length;
    const isTr = name === 'tr';
    if (!BLOCKS.has(name) && !isTr) continue;
    if (m[2]) {   // closing tag: pops through the nearest element of that name (elements closed that way get the tag start as end of their content)
      let k = stack.length - 1; while (k >= 0 && stack[k].name !== name) k--;
      if (k < 0) continue;
      while (stack.length - 1 > k) { const e = stack.pop(); close(e, m.index, m.index); }
      close(stack.pop(), end, m.index);
    } else {
      if (/\/\s*$/.test(m[4])) continue;   // <div/> is not an element that has content
      const top = stack[stack.length - 1];
      if (top && CLOSES[name]?.includes(top.name) || (top && top.name === 'p' && P_ENDERS.has(name))) { const e = stack.pop(); close(e, m.index, m.index); }
      if (name === 'li' || name === 'dd' || name === 'dt' || name === 'td' || name === 'th') { /* handled above */ }
      stack.push({ name, start: m.index, openEnd: end });
    }
  }
  while (stack.length) { const e = stack.pop(); close(e, text.length, text.length); }
  return out;
}
function htmlPlan(text, groups, resolve, extra = []) {
  const els = htmlBlocks(text), ins = [...extra], eol = eolOf(text);
  const body = els.filter((e) => e.name === 'body').sort((a, b) => a.start - b.start)[0];
  // leading whitespace of the line when `pos` is the first thing on it, else null (then the picture is inserted without line breaks)
  const indentAt = (pos) => { const ls = Math.max(text.lastIndexOf('\n', pos - 1), text.lastIndexOf('\r', pos - 1)) + 1; const lead = /^[ \t]*/.exec(text.slice(ls, pos))[0]; return ls + lead.length === pos ? lead : null; };
  for (const [para, g] of groups) {
    const { line, col } = resolve(para);
    const ls = resolve.starts[line];
    let pos = ls + (col ?? (/^\s*/.exec(text.slice(ls, resolve.end(line)))[0].length));
    pos = Math.min(pos, text.length);
    let best = null;
    for (const e of els) if (e.name !== 'tr' && e.start <= pos && pos < Math.max(e.end, e.start + 1) && (!best || e.start >= best.start && e.end <= best.end)) best = e;
    const target = best || body || null;
    const mk = (p) => (p.raw !== undefined ? `<p>${p.raw}</p>` : p.crop ? `<p>${cropWrap(`<img src="data:${p.mime};base64,${b64(p.bytes)}" alt="${attr(p.name)}">`, p.w, p.h, p.crop)}</p>` : `<p><img src="data:${p.mime};base64,${b64(p.bytes)}" width="${px(p.w)}" height="${px(p.h)}" alt="${attr(p.name)}"></p>`);
    const emit = (list, after) => {
      if (!list.length) return;
      if (target) {
        const ind = indentAt(target.start), sep = ind === null ? '' : eol + ind;
        if (INNER.has(target.name)) {   // inside the cell / item / body: at its start, or at its end (before the closing tag)
          if (!after) ins.push({ pos: target.openEnd, phase: 1, str: list.map((p) => sep + mk(p)).join('') });
          else { const ci = indentAt(target.closeStart); ins.push({ pos: target.closeStart, phase: 0, str: list.map((p) => mk(p) + (ci === null ? '' : eol + ci)).join('') }); }
        }
        else if (after) ins.push({ pos: target.end, phase: 0, str: list.map((p) => sep + mk(p)).join('') });
        else ins.push({ pos: target.start, phase: 1, str: list.map((p) => mk(p) + sep).join('') });
      } else if (after) ins.push({ pos: text.length, phase: 0, str: list.map((p) => eol + mk(p)).join('') });
      else ins.push({ pos: 0, phase: 1, str: list.map((p) => mk(p) + eol).join('') });
    };
    emit(g.before, false); emit(g.after, true);
  }
  return apply(text, ins);
}

// ---- markdown --------------------------------------------------------------------------------------------------------------------
const FENCE = /^ {0,3}(`{3,}|~{3,})/;
function mdBlockOf(lines, n) {
  // fenced code and front matter are blocks of their own
  let fence = null, fm = lines.length && /^---[ \t]*$/.test(lines[0]) ? lines.findIndex((l, i) => i > 0 && /^(---|\.\.\.)[ \t]*$/.test(l)) : -1;
  const ranges = [];
  if (fm > 0) ranges.push([0, fm]);
  for (let i = fm > 0 ? fm + 1 : 0; i < lines.length; i++) {
    const m = FENCE.exec(lines[i]);
    if (!fence) { if (m) fence = { c: m[1][0], n: m[1].length, at: i }; }
    else if (m && m[1][0] === fence.c && m[1].length >= fence.n && /^\s*$/.test(lines[i].replace(FENCE, ''))) { ranges.push([fence.at, i]); fence = null; }
  }
  if (fence) ranges.push([fence.at, lines.length - 1]);
  const inRange = ranges.find(([a, b]) => a <= n && n <= b);
  if (inRange) return inRange;
  const blank = (i) => /^\s*$/.test(lines[i]), head = (i) => /^ {0,3}#{1,6}([ \t]|$)/.test(lines[i]);
  const fenceStart = (i) => ranges.some(([a]) => a === i), fenceEnd = (i) => ranges.some(([, b]) => b === i);
  if (blank(n) || head(n)) return [n, n];
  let s = n, e = n;
  while (s > 0 && !blank(s - 1) && !head(s - 1) && !fenceEnd(s - 1)) s--;
  while (e + 1 < lines.length && !blank(e + 1) && !head(e + 1) && !fenceStart(e + 1)) e++;
  return [s, e];
}
function mdPlan(text, groups, resolve, extra = []) {
  const starts = resolve.starts, eol = eolOf(text), ins = [...extra];
  const lines = starts.map((s, i) => text.slice(s, resolve.end(i)));
  const plain = (p) => `![${String(p.name).replace(/[\\\[\]\r\n]/g, (c) => (/[\r\n]/.test(c) ? ' ' : '\\' + c))}](data:${p.mime};base64,${b64(p.bytes)})`;
  // Markdown has no size and no crop of its own: a picture at its natural size stays ![](...); a resized one is an <img width height> tag, a cropped one has the wrapper too.
  const natural = (p) => p.pxW > 0 && p.pxH > 0 && Math.abs(p.pxW * 0.75 - p.w) <= 1 && Math.abs(p.pxH * 0.75 - p.h) <= 1;
  const mk = (p) => (p.raw !== undefined ? p.raw : p.crop || !natural(p) ? cropWrap(`<img src="data:${p.mime};base64,${b64(p.bytes)}" alt="${attrEsc(p.name)}">`, p.w, p.h, p.crop) : plain(p));
  for (const [para, g] of groups) {
    const [s, e] = mdBlockOf(lines, resolve(para).line);
    if (g.before.length) ins.push({ pos: starts[s], phase: 1, str: g.before.map((p) => mk(p) + eol + eol).join('') });
    if (g.after.length) ins.push({ pos: resolve.end(e), phase: 0, str: g.after.map((p) => eol + eol + mk(p)).join('') });
  }
  return apply(text, ins);
}

// ---- tex -------------------------------------------------------------------------------------------------------------------------
const stripComment = (l) => l.replace(/(^|[^\\])%.*$/, '$1');
function texPlan(text, groups, resolve, files) {
  const starts = resolve.starts, eol = eolOf(text), ins = [];
  const lines = starts.map((s, i) => text.slice(s, resolve.end(i)));
  const code = lines.map(stripComment);
  const docBegin = code.findIndex((l) => /\\begin\s*\{document\}/.test(l)), docEnd = code.findIndex((l) => /\\end\s*\{document\}/.test(l));
  // environments (outermost, except document) as [firstLine, lastLine]
  const envs = []; const open = [];
  code.forEach((l, i) => { for (const m of l.matchAll(/\\(begin|end)\s*\{([^}]*)\}/g)) { if (m[2] === 'document') continue; if (m[1] === 'begin') open.push({ name: m[2], at: i }); else { let k = open.length - 1; while (k >= 0 && open[k].name !== m[2]) k--; if (k >= 0) { const o = open.splice(k)[0]; if (!open.length) envs.push([o.at, i]); } } } });
  const blank = (i) => /^\s*$/.test(code[i]);
  // A crop is written as trim=l b r t with the picture's own \width / \height, so no pixel size has to be known; width= is the size of what is left (the cropped part).
  const trim = (c) => (c ? `,trim={${num4(c.l)}\\width ${num4(c.b)}\\height ${num4(c.r)}\\width ${num4(c.t)}\\height},clip` : '');
  const num4 = (v) => String(Math.round(v * 10000) / 10000);
  const mk = (p, name) => `\\begin{center}\\includegraphics[width=${num(p.w)}pt${trim(p.crop)}]{${name}}\\end{center}`;
  const file = (p) => { const name = files.add(p); return mk(p, name); };
  for (const [para, g] of groups) {
    let n = resolve(para).line, s, e;
    if (docBegin >= 0 && n <= docBegin) { s = e = docBegin; g.after.push(...g.before.splice(0)); }   // preamble: the pictures start the document body
    else if (docEnd >= 0 && n >= docEnd) { s = e = docEnd; g.before.push(...g.after.splice(0)); }
    else {
      const env = envs.find(([a, b]) => a <= n && n <= b);
      if (env) [s, e] = env;
      else { s = e = n; while (s > 0 && !blank(s - 1) && s - 1 !== docBegin) s--; while (e + 1 < lines.length && !blank(e + 1) && e + 1 !== docEnd) e++; if (blank(n)) s = e = n; }
    }
    if (g.before.length) ins.push({ pos: starts[s], phase: 1, str: g.before.map((p) => file(p) + eol + eol).join('') });
    if (g.after.length) ins.push({ pos: resolve.end(e), phase: 0, str: g.after.map((p) => eol + eol + file(p)).join('') });
  }
  let out = apply(text, ins);
  // \usepackage{graphicx} after \documentclass, unless it is already loaded
  const live = out.split(/\r\n|\r|\n/).map(stripComment).join('\n');
  if (!/\\usepackage\s*(\[[^\]]*\])?\s*\{[^}]*\bgraphicx\b[^}]*\}/.test(live)) {
    const m = /\\documentclass\s*(\[[^\]]*\])?\s*\{[^}]*\}/.exec(out);
    if (m) { const at = m.index + m[0].length; out = out.slice(0, at) + eol + '\\usepackage{graphicx}' + out.slice(at); }
  }
  return out;
}

// ---- txt -> docx -----------------------------------------------------------------------------------------------------------------
async function txtToDocx(text, groups, resolve, pics) {
  const starts = resolve.starts;
  let n = starts.length; if (n > 1 && starts[n - 1] === text.length) n--;   // a closing line break does not start another line
  const media = [], maxW = (11906 - 2 * 1440);
  const pict = (p) => {
    let w = p.w * 20, h = p.h * 20; if (w > maxW) { h = h * maxW / w; w = maxW; }
    media.push({ ext: p.ext, bytes: p.bytes });
    return { kind: 'paragraph', style: {}, runs: [{ picture: { media: media.length - 1, width: Math.round(w), height: Math.round(h), ...(p.crop ? { crop: p.crop } : {}) } }] };
  };
  const at = new Map();
  for (const [para, g] of groups) { const l = resolve(para).line; if (l >= n) throw err('id', `This place (line ${l + 1}) is not in the file.`); at.set(l, g); }
  const blocks = [{ kind: 'section', geometry: { width: 11906, height: 16838, left: 1440, right: 1440, top: 1440, bottom: 1440 } }];
  for (let i = 0; i < n; i++) {
    const g = at.get(i);
    if (g) for (const p of g.before) blocks.push(pict(p));
    const line = text.slice(starts[i], resolve.end(i));
    blocks.push({ kind: 'paragraph', style: {}, runs: line ? [{ text: line }] : [] });
    if (g) for (const p of g.after) blocks.push(pict(p));
  }
  return saveDocx({ blocks, media });
}

// ---- entry -----------------------------------------------------------------------------------------------------------------------
const norm = (e) => { e = String(e || 'utf-8').toLowerCase().replace('_', '-'); return { 'utf8': 'utf-8', 'utf-8-bom': 'utf-8', cp949: 'euc-kr', 'ks-c-5601-1987': 'euc-kr', 'utf-16': 'utf-16le', ansi: 'windows-1252' }[e] || e; };
const stem = (name) => (String(name || 'document').split(/[\\/]/).pop().replace(/\.[^.]*$/, '').replace(/[^A-Za-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '') || 'document');
export async function saveTextWithPictures(kind, text, pictures, { name = '', encoding = 'utf-8', bom = false, edits = null } = {}) {
  if (!['html', 'md', 'txt', 'tex'].includes(kind)) throw err('format', 'Pictures cannot be added to this kind of file.');
  if (typeof text !== 'string') throw err('format', 'The text of the file is missing.');
  if (text.length > limits.maxChars) throw err('too-big', tooBigNote);
  const pics = normalizePictures(pictures);
  const enc = norm(encoding), wantBom = bom || /^utf-8-bom$/i.test(String(encoding));
  const bomLen = text.charCodeAt(0) === 0xfeff ? 0 : bomBytes(enc, wantBom).length;
  const starts = lineStarts(text);
  const resolve = (id) => parsePlace(id, text, starts, enc, bomLen);
  resolve.starts = starts; resolve.end = (n) => lineEnd(text, starts, n);
  const groups = new Map();
  for (const p of pics) {
    if (p.at.kind !== 'flow') throw err('range', 'A text file takes pictures placed in its text.');
    const g = groups.get(p.at.para) || groups.set(p.at.para, { before: [], after: [], float: [] }).get(p.at.para);
    (p.at.after ? g.after : g.before).push(p);
    resolve(p.at.para);   // unknown place -> friendly error before any work
  }
  // Pictures the file already holds (docs/picture-editing.md): resized, cropped, cut or moved on the same original text, in the same pass.
  const ex = kind === 'html' || kind === 'md' ? existingOps(kind, text, edits?.pictures, { byteToChar: (b) => byteToChar(text, b, enc, bomLen) }) : { ops: [], moves: [] };
  for (const mv of ex.moves) {
    const g = groups.get(mv.para) || groups.set(mv.para, { before: [], after: [], float: [] }).get(mv.para);
    (mv.after ? g.after : g.before).push({ raw: mv.str, w: 0, h: 0 });
    resolve(mv.para);
  }
  const base = String(name || '').split(/[\\/]/).pop();
  const extOf = (d) => { const m = /\.([A-Za-z0-9]+)$/.exec(base); return m ? m[1].toLowerCase() : d; };
  const encode = (s) => { const head = text.charCodeAt(0) !== 0xfeff && wantBom ? bomBytes(enc, true) : new Uint8Array(0), body = encodeSource(s, enc); if (!head.length) return body; const o = new Uint8Array(head.length + body.length); o.set(head); o.set(body, head.length); return o; };
  if (!pics.length && !ex.ops.length && !ex.moves.length) {
    if (kind === 'txt') return { blob: await txtToDocx(text, groups, resolve, pics), ext: 'docx', mime: DOCX_MIME, note: TXT_NOTE };
    if (kind === 'tex') { const z = await zipBlob([{ name: base || 'document.tex', data: encode(text) }], 'application/zip'); return { blob: z, ext: 'zip', mime: 'application/zip', note: TEX_NOTE }; }
    return { blob: new Blob([encode(text)], { type: kind === 'md' ? 'text/markdown' : 'text/html' }), ext: extOf(kind), mime: kind === 'md' ? 'text/markdown' : 'text/html', note: '' };
  }
  if (kind === 'html') return { blob: new Blob([encode(htmlPlan(text, groups, resolve, ex.ops))], { type: 'text/html' }), ext: extOf('html'), mime: 'text/html', note: '' };
  if (kind === 'md') return { blob: new Blob([encode(mdPlan(text, groups, resolve, ex.ops))], { type: 'text/markdown' }), ext: extOf('md'), mime: 'text/markdown', note: '' };
  if (kind === 'txt') return { blob: await txtToDocx(text, groups, resolve, pics), ext: 'docx', mime: DOCX_MIME, note: TXT_NOTE };
  // tex
  const s = stem(base), used = [];
  const files = { add(p) { const name = `${s}_img${used.length + 1}.${p.ext === 'jpeg' ? 'jpg' : 'png'}`; used.push({ name, bytes: p.bytes }); return name; } };
  const tex = texPlan(text, groups, resolve, files);
  const zip = await zipBlob([{ name: base || 'document.tex', data: encode(tex) }, ...used.map((u) => ({ name: u.name, data: u.bytes, store: true }))], 'application/zip');
  return { blob: zip, ext: 'zip', mime: 'application/zip', note: TEX_NOTE };
}
