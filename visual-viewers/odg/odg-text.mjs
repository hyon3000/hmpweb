// HMP drawing renderer: text inside drawing shapes (text:p, text:h, text:list, text:span, text:a, text:s, text:tab, text:line-break, fields).
// Own layout: greedy word wrap, alignment, spacing, bullets and numbers, vertical anchoring. Paints with fillText and reports runs.
import { len, pct, color, bool, assignText } from './odg-style.mjs?v=cc63899f';
import { cjkTail } from '../office-region/font-fallback.mjs?v=67bf10ea';
const CJK = '\\u2e80-\\u9fff\\uac00-\\ud7af\\uff00-\\uffef\\u3040-\\u30ff';
const ATOM = new RegExp(`[ \\t]+|[${CJK}]|[^ \\t${CJK}]+`, 'g');
const FIELDS = new Set(['text:page-number', 'text:page-count', 'text:date', 'text:time', 'text:file-name', 'text:title', 'text:subject', 'text:author-name', 'text:initial-creator', 'text:creator', 'text:description', 'text:keywords', 'text:placeholder', 'text:variable-set', 'text:variable-get', 'text:user-defined', 'text:sender-firstname', 'text:modification-date', 'text:creation-date', 'text:print-date', 'text:page-continuation', 'text:chapter', 'text:word-count', 'text:character-count', 'text:paragraph-count', 'text:text-input', 'text:expression', 'text:sequence', 'text:reference-ref', 'text:bookmark-ref', 'text:meta-field', 'text:meta', 'text:ruby-base', 'text:user-field-get', 'text:database-display', 'text:dde-connection', 'text:script', 'text:measure', 'text:presentation-footer', 'text:presentation-header', 'text:presentation-date-time']);
const SKIP = new Set(['office:annotation', 'office:annotation-end', 'text:note', 'text:bookmark', 'text:bookmark-start', 'text:bookmark-end', 'text:soft-page-break', 'text:reference-mark', 'text:reference-mark-start', 'text:reference-mark-end', 'text:index-title-template', 'text:toc-mark', 'draw:frame', 'text:ruby-text']);
const wcache = new Map();
const fcache = new Map();
export function fontInfo(styles, tp, defSize = 18 * 96 / 72) {
  const key = (tp['fo:font-size'] || '') + '|' + (tp['fo:font-weight'] || '') + (tp['fo:font-style'] || '') + '|' + (tp['style:font-name'] || '') + '|' + (tp['fo:font-family'] || '') + (tp['style:font-name-asian'] || '') + '|' + (tp['fo:color'] || '') + '|' + (tp['style:text-underline-style'] || '') + (tp['style:text-line-through-style'] || '') + '|' + (tp['style:text-position'] || '') + (tp['fo:text-transform'] || '') + (tp['fo:font-variant'] || '') + '|' + (tp['style:text-underline-color'] || '') + (tp['fo:background-color'] || '') + (tp['fo:letter-spacing'] || '') + (tp['style:font-size-asian'] || '');
  let r = fcache.get(key);
  if (r) return r;
  let size = defSize;
  const fs = tp['fo:font-size'];
  if (fs) size = fs.endsWith('%') ? defSize * parseFloat(fs) / 100 : len(fs, defSize);
  let pos = tp['style:text-position'], sup = 0;
  if (pos) { const m = /^(super|sub|[-+]?\d+)%?\s*(\d+)?%?/.exec(pos); if (m) { sup = m[1] === 'super' ? 33 : m[1] === 'sub' ? -33 : parseFloat(m[1]); size *= m[2] ? parseFloat(m[2]) / 100 : 0.58; } }
  const bold = /^(bold|[6-9]00)$/.test(tp['fo:font-weight'] || ''), italic = /^(italic|oblique)$/.test(tp['fo:font-style'] || '');
  const fam = styles.fontCss(tp['style:font-name'] || tp['style:font-name-asian'], null, tp['fo:font-family']) + ', ' + cjkTail('sans-serif');
  const ul = tp['style:text-underline-style'] && tp['style:text-underline-style'] !== 'none', st = tp['style:text-line-through-style'] && tp['style:text-line-through-style'] !== 'none';
  r = { size: Math.max(1, Math.min(2000, size)), font: `${italic ? 'italic ' : ''}${bold ? 'bold ' : ''}${tp['fo:font-variant'] === 'small-caps' ? 'small-caps ' : ''}${Math.max(1, Math.min(2000, size)).toFixed(2)}px ${fam}`, family: fam, color: color(tp['fo:color'], '#000000'), ul: !!ul, st: !!st, ulColor: color(tp['style:text-underline-color']), sup, bg: color(tp['fo:background-color']), tt: tp['fo:text-transform'] || '', ls: len(tp['fo:letter-spacing'], 0), bold, italic };
  if (fcache.size > 3000) fcache.clear();
  fcache.set(key, r);
  return r;
}
function merge(a, b) { return b ? assignText(Object.assign({}, a), b) : a; }
// Convert text:* nodes into paragraphs: [{runs:[{t,fi,href,br,tab}], pp, label, indent}]
export function flatten(styles, node, base, ctxInfo) {
  const paras = []; const counters = [];
  const info = ctxInfo || {};
  const lstyleLevel = (ls, level) => { if (!ls) return null; for (const c of ls.c) if (typeof c !== 'string' && /^text:list-level-style-/.test(c.n) && +c.a['text:level'] === level + 1) return c; return null; };
  function para(p, listCtx) {
    const pname = p.a['text:style-name'] || info.defaultPara;
    let ptp = merge(base, styles.paraText(pname));
    const pp = info.basePP ? Object.assign({}, info.basePP, pname ? styles.para(pname) : {}) : (pname ? styles.para(pname) : {});
    const runs = [];
    let lastRunStyleKey = null;
    function walk(n, tp, href) {
      for (const c of n.c) {
        if (typeof c === 'string') { const t = c.replace(/[\r\n\t]+/g, ' '); if (t) runs.push({ t, fi: fontInfo(styles, tp), href, tp }); continue; }
        switch (c.n) {
          case 'text:span': walk(c, merge(tp, styles.text(c.a['text:style-name'])), href); break;
          case 'text:a': walk(c, merge(tp, styles.text(c.a['text:style-name'])), c.a['xlink:href'] || href); break;
          case 'text:s': runs.push({ t: ' '.repeat(Math.min(500, +c.a['text:c'] || 1)), fi: fontInfo(styles, tp), href, tp }); break;
          case 'text:tab': runs.push({ tab: true, fi: fontInfo(styles, tp), tp }); break;
          case 'text:line-break': runs.push({ br: true, fi: fontInfo(styles, tp), tp }); break;
          case 'text:page-number': runs.push({ t: String(info.pageNo || 1), fi: fontInfo(styles, tp), href, tp }); break;
          case 'text:page-count': runs.push({ t: String(info.pageCount || 1), fi: fontInfo(styles, tp), href, tp }); break;
          default:
            if (SKIP.has(c.n)) break;
            walk(c, FIELDS.has(c.n) && c.a['text:style-name'] ? merge(tp, styles.text(c.a['text:style-name'])) : tp, href);
        }
      }
    }
    walk(p, ptp, null);
    const para = { runs, pp, fi: fontInfo(styles, ptp), label: null, level: listCtx ? listCtx.level : 0, listIndent: listCtx ? listCtx.indent : 0, head: p.n === 'text:h' };
    if (listCtx && listCtx.first) { para.label = listCtx.label; listCtx.first = false; }
    paras.push(para);
  }
  function list(l, level, ls0) {
    const lsName = l.a['text:style-name']; const ls = lsName ? styles.lists.get(lsName) : ls0;
    const cnt = counters[level] ??= { n: 0 };
    if (l.a['text:continue-numbering'] !== 'true' && !(counters[level].open)) cnt.n = 0;
    cnt.open = true;
    for (const it of l.c) {
      if (typeof it === 'string' || (it.n !== 'text:list-item' && it.n !== 'text:list-header')) continue;
      cnt.n++;
      const lv = lstyleLevel(ls, level);
      let label = '', indent = 0;
      if (lv) {
        const lp = lv.c.find(x => typeof x !== 'string' && x.n === 'style:list-level-properties');
        indent = len(lp?.a['text:space-before'], 0) + len(lp?.a['text:min-label-width'], 0) + len(lp?.a['text:list-level-position-and-space-mode'] === 'label-alignment' ? lp.c.find(x => typeof x !== 'string')?.a['text:list-tab-stop-position'] : 0, 0);
        if (lv.n === 'text:list-level-style-bullet') label = lv.a['text:bullet-char'] || '•';
        else if (lv.n === 'text:list-level-style-number') label = (lv.a['style:num-prefix'] || '') + numFmt(cnt.n + (+lv.a['text:start-value'] || 1) - 1, lv.a['style:num-format']) + (lv.a['style:num-suffix'] || '');
        if (lp && indent === 0) indent = len(lp.a['text:min-label-width'], 0) || 0;
      } else { label = ''; }
      const lc = { level, indent: indent || (level + 1) * 18, label, first: true };
      for (const ch of it.c) {
        if (typeof ch === 'string') continue;
        if (ch.n === 'text:p' || ch.n === 'text:h') para(ch, lc);
        else if (ch.n === 'text:list') { counters.length = level + 1; list(ch, level + 1, ls); }
      }
    }
    counters.length = level + 1;
  }
  for (const c of node.c) {
    if (typeof c === 'string') continue;
    if (c.n === 'text:p' || c.n === 'text:h') para(c, null);
    else if (c.n === 'text:list') { counters.length = 0; list(c, 0, null); }
  }
  return paras;
}
function numFmt(n, f) {
  if (f === 'a' || f === 'A') { let s = ''; let k = n; while (k > 0) { k--; s = String.fromCharCode(97 + k % 26) + s; k = Math.floor(k / 26); } return f === 'A' ? s.toUpperCase() : s; }
  if (f === 'i' || f === 'I') { const R = [[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']]; let s = ''; for (const [v, r] of R) while (n >= v) { s += r; n -= v; } return f === 'I' ? s.toUpperCase() : s; }
  return String(n);
}
const metr = new Map();
export function measure(ctx, font, text) {
  const k = font + '\u0001' + text;
  let w = wcache.get(k);
  if (w === undefined) { ctx.font = font; w = ctx.measureText(text).width; if (wcache.size > 60000) wcache.clear(); wcache.set(k, w); }
  return w;
}
function vmetrics(ctx, fi) {
  let m = metr.get(fi.font);
  if (!m) { ctx.font = fi.font; const t = ctx.measureText('Hg'); const a = t.fontBoundingBoxAscent, d = t.fontBoundingBoxDescent; m = a > 0 ? { a, d } : { a: fi.size * 0.9, d: fi.size * 0.22 }; if (metr.size > 2000) metr.clear(); metr.set(fi.font, m); }
  return m;
}
// Layout paragraphs into lines for a given width. Returns {lines, height}
export function layout(ctx, paras, width, opts = {}) {
  const lines = []; let y = 0, prevAfter = 0;
  const wrap = opts.wrap !== false;
  for (const p of paras) {
    const pp = p.pp, ml = len(pp['fo:margin-left'], 0), mr = len(pp['fo:margin-right'], 0), indent0 = len(pp['fo:text-indent'], 0);
    const mt = len(pp['fo:margin-top'], 0, p.fi.size), mb = len(pp['fo:margin-bottom'], 0, p.fi.size);
    const align = pp['fo:text-align'] || 'start';
    const lhS = pp['fo:line-height'];
    y += Math.max(0, mt - 0) ; if (lines.length) y += Math.max(0, 0);
    const listIn = p.label !== null && p.listIndent ? p.listIndent : (p.listIndent || 0);
    const left = ml + listIn, avail = Math.max(10, width - left - mr);
    // atoms
    const atoms = [];
    if (p.label) atoms.push({ lab: true, t: p.label, fi: p.runs[0]?.fi || p.fi, w: 0 });
    for (const r of p.runs) {
      if (r.br) { atoms.push({ br: true, fi: r.fi }); continue; }
      if (r.tab) { atoms.push({ tab: true, fi: r.fi, w: 0 }); continue; }
      let txt = r.t;
      if (r.fi.tt === 'uppercase') txt = txt.toUpperCase(); else if (r.fi.tt === 'lowercase') txt = txt.toLowerCase(); else if (r.fi.tt === 'capitalize') txt = txt.replace(/\b\w/g, c => c.toUpperCase());
      let m; ATOM.lastIndex = 0;
      while ((m = ATOM.exec(txt))) atoms.push({ t: m[0], fi: r.fi, href: r.href, sp: m[0].charCodeAt(0) <= 32, w: measure(ctx, r.fi.font, m[0]) + r.fi.ls * m[0].length, tp: r.tp });
    }
    let line = null, x = 0, firstLine = true;
    const newLine = () => { line = { atoms: [], x0: left + (firstLine ? indent0 : 0), w: 0, asc: 0, desc: 0, align, last: false, h: 0, para: p, lhS, avail }; x = 0; firstLine = false; lines.push(line); return line; };
    const tabW = len('1.25cm');
    newLine();
    for (let ai = 0; ai < atoms.length; ai++) {
      const a = atoms[ai];
      if (a.br) { line.atoms.push(a); line.last = true; const ref = a.fi; line.h = Math.max(line.h, ref.size); newLine(); continue; }
      if (a.tab) { const nx = (Math.floor((x + line.x0 - left) / tabW) + 1) * tabW - (line.x0 - left); a.w = Math.max(1, nx - x); line.atoms.push(a); x += a.w; continue; }
      if (a.lab) { a.w = measure(ctx, a.fi.font, a.t) + a.fi.size * 0.4; line.atoms.push(a); a.labelPos = true; continue; }
      const lineAvail = Math.max(10, avail - (line.x0 - left));
      if (wrap && !a.sp && x + a.w > lineAvail && x > 0.5 && line.atoms.some(q => !q.sp && !q.lab)) { // trim trailing spaces, wrap
        newLine(); x = 0;
      }
      if (a.sp && x === 0 && line.atoms.length && !line.atoms.some(q => !q.lab)) { /* keep leading spaces */ }
      if (wrap && a.w > Math.max(10, avail - (line.x0 - left)) && !a.sp && a.t.length > 1) { // break very long words
        let s = a.t, k = s.length; const lim = Math.max(10, avail - (line.x0 - left)) - x;
        while (k > 1 && measure(ctx, a.fi.font, s.slice(0, k)) > Math.max(lim, 10)) k = Math.max(1, Math.floor(k * 0.7));
        if (k < s.length) { const head = { ...a, t: s.slice(0, k), w: measure(ctx, a.fi.font, s.slice(0, k)) }; line.atoms.push(head); newLine(); x = 0; const rest = { ...a, t: s.slice(k), w: measure(ctx, a.fi.font, s.slice(k)) }; atoms.splice(ai + 1, 0, rest); continue; } // the rest of a broken word stays in place, before the following words
      }
      line.atoms.push(a); x += a.w;
    }
    if (line.atoms.length === 0 && p.runs.length === 0) { line.h = p.fi.size; }
    line.last = true;
    // measure lines
    const startIdx = lines.length - 1; let i0 = startIdx; while (i0 > 0 && lines[i0 - 1].para === p) i0--;
    for (let i = i0; i < lines.length; i++) {
      const L = lines[i]; let asc = 0, desc = 0, w = 0;
      let end = L.atoms.length; while (end > 0 && L.atoms[end - 1].sp) end--;
      for (let k = 0; k < L.atoms.length; k++) { const a = L.atoms[k]; const vm = vmetrics(ctx, a.fi); if (vm.a > asc) asc = vm.a; if (vm.d > desc) desc = vm.d; if (k < end) w += a.w; }
      if (!L.atoms.length) { const vm = vmetrics(ctx, p.fi); asc = vm.a; desc = vm.d; }
      L.asc = asc; L.desc = desc; L.w = w; L.trim = end;
      let lh = asc + desc;
      if (lhS) { if (lhS.endsWith('%')) lh *= parseFloat(lhS) / 100; else lh = Math.max(lh * 0.5, len(lhS, lh)); }
      L.lh = lh; L.y = y; y += lh;
    }
    y += mb;
  }
  const last = lines[lines.length - 1];
  return { lines, height: last ? last.y + last.lh : 0, total: y };
}
// Paint laid out lines inside box (x, y, w, h) with vertical anchor.
export function paint(painter, lay, box, { vAlign = 'top', hAlignBlock = null, scale = 1 } = {}) {
  const ctx = painter.ctx;
  const H = lay.total * scale;
  let y0 = box.y; if (vAlign === 'middle') y0 = box.y + (box.h - H) / 2; else if (vAlign === 'bottom') y0 = box.y + box.h - H;
  ctx.textBaseline = 'alphabetic';
  for (const L of lay.lines) {
    const avail = (box.w / scale) - L.x0 - len(L.para.pp['fo:margin-right'], 0);
    let x = box.x + L.x0 * scale, lw = L.w;
    const al = L.align;
    let extra = 0, spaces = 0;
    if (al === 'center') x += (avail - lw) / 2 * scale; else if (al === 'end' || al === 'right') x += (avail - lw) * scale;
    else if (al === 'justify' && !L.last) { for (let k = 0; k < L.trim; k++) if (L.atoms[k].sp) spaces++; if (spaces) extra = Math.max(0, (avail - lw) / spaces); }
    const by = y0 + (L.y + L.asc) * scale;
    let cx = x;
    for (let k = 0; k < L.atoms.length; k++) {
      const a = L.atoms[k];
      if (a.br) continue;
      let aw = a.w;
      if (a.sp && extra && k < L.trim) aw += extra;
      if (a.tab || (a.sp && !a.fi)) { cx += aw * scale; continue; }
      if (a.lab) { painter.text(a.t, box.x + (L.x0 * scale) - aw * scale, by, a.fi, scale, null); continue; }
      if (k >= L.trim && a.sp) { cx += aw * scale; continue; }
      painter.text(a.t, cx, by, a.fi, scale, a.href, aw * scale, L);
      cx += aw * scale;
    }
  }
}
