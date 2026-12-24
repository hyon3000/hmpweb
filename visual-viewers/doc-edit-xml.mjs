// Text paragraphs inside the XML of Word, PowerPoint, OpenDocument and HWPX files: list them, and rewrite only the
// characters the user changed. Everything else (runs, tabs, styles, pictures) stays byte-for-byte as it was.
// Pure functions (no DOM) so they can be tested anywhere. Memory is proportional to one XML part (the caller caps it).
import { decodeXml } from './office-region/xml-entities.mjs?v=8a250126';
export const FORMATS = {
  docx: { p: ['w:p'], t: 'w:t', ppr: 'w:pPr', rpr: 'w:rPr', run: 'w:r', rich: ['w:drawing', 'w:pict', 'w:object', 'w:fldChar', 'w:fldSimple', 'w:footnoteReference', 'w:endnoteReference', 'w:commentReference', 'w:sectPr', 'w:sym', 'w:ruby'], skip: ['w:pPr', 'w:rPr'], marks: { 'w:tab': '\t', 'w:br': '\n', 'w:cr': '\n' }, preserve: true },
  pptx: { p: ['a:p'], t: 'a:t', ppr: 'a:pPr', rpr: 'a:rPr', run: 'a:r', rich: ['a:fld', 'a:graphic', 'a:graphicData'], shape: ['p:sp', 'p:pic', 'p:graphicFrame', 'p:cxnSp'], shapeId: 'p:cNvPr', marks: { 'a:br': '\n' } },
  odf: { p: ['text:p', 'text:h'], t: null, run: 'text:span', rich: ['draw:frame', 'text:note', 'draw:custom-shape', 'draw:g', 'text:section', 'text:table-of-content', 'text:alphabetical-index', 'text:date', 'text:time', 'text:page-number', 'text:variable-set', 'text:user-field-get', 'text:sequence', 'text:reference-mark-start', 'text:meta', 'text:ruby'], marks: { 'text:tab': '\t', 'text:line-break': '\n', 'text:s': ' ' }, skip: ['office:annotation', 'text:note-citation', 'text:bookmark-ref', 'office:binary-data'] },
  hwpx: { p: ['hp:p'], t: 'hp:t', run: 'hp:run', rich: ['hp:pic', 'hp:ctrl', 'hp:tbl', 'hp:equation', 'hp:ole', 'hp:container', 'hp:rect', 'hp:ellipse', 'hp:line', 'hp:arc', 'hp:polygon', 'hp:curve', 'hp:connectLine', 'hp:textart', 'hp:compose', 'hp:dutmal', 'hp:btn', 'hp:checkBtn', 'hp:radioBtn', 'hp:comboBox', 'hp:edit', 'hp:listBox', 'hp:scrollBar', 'hp:video', 'hp:chart', 'hp:secPr', 'hp:colPr', 'hp:fieldBegin', 'hp:fieldEnd'], marks: { 'hp:tab': '\t', 'hp:lineBreak': '\n', 'hp:fwSpace': ' ', 'hp:nbSpace': ' ' } },
};
// Also used by doc-edit-fmt.mjs (build a private copy with new RegExp(TOKEN.source, 'g'); lastIndex of this one is shared).
export const TOKEN = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|<!DOCTYPE[^>]*>|<(\/?)([A-Za-z_][\w:.-]*)((?:"[^"]*"|'[^']*'|[^>"'])*?)(\/?)>|([^<]+)/g;
// A reference to an unusable code point stays as written.
export const decode = s => decodeXml(s, m => m);
export const encode = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/g, '');

// Returns [{ i, text, locked, segs, marks }] for every paragraph that holds text. `i` is the paragraph's number in
// document order (all paragraphs counted), stable between scans of the same XML.
export function scan(xml, cfg) {
  const P = new Set(cfg.p), skip = new Set(cfg.skip || []), rich = new Set(cfg.rich || []), shapes = new Set(cfg.shape || []), out = [];
  const stack = [], els = [];
  let n = 0, m;
  TOKEN.lastIndex = 0;
  while ((m = TOKEN.exec(xml))) {
    const end = TOKEN.lastIndex, start = end - m[0].length;
    if (m[5] !== undefined) {
      const top = stack.at(-1);
      if (top && !top.skip && (cfg.t ? top.inT : true)) {
        top.parts.push({ k: 't', a: end - m[5].length, b: end, v: decode(m[5]) });
        if (top.runOpen === undefined && top.curRun && m[5]) { top.runOpen = top.curRun.open; top.rprRaw = top.curRun.rpr || ''; }
      }
      continue;
    }
    if (m[2] === undefined) { if (m[0].startsWith('<![CDATA[') && stack.length) stack.at(-1).locked = true; continue; }
    const closing = m[1] === '/', name = m[2], self = m[4] === '/', top = stack.at(-1);
    const parent = closing ? null : els.at(-1);
    if (closing) { const k = els.map(e => e.name).lastIndexOf(name); if (k >= 0) { const e = els[k]; els.length = k; if (e.cap === 'ppr' && e.para) e.para.pprRaw = xml.slice(e.a, end); else if (e.cap === 'rpr' && e.run) e.run.rpr = xml.slice(e.a, end); if (e.run === 'run' && e.para) { if (--e.para.runDepth === 0) e.para.curRun = null; } } }
    if (P.has(name)) {
      if (closing) { const p = stack.pop(); if (p) { p.b = end; out.push(p); } }
      else {
        let par = -1; for (let k = els.length - 1; k >= 0; k--) if (!P.has(els[k].name)) { par = els[k].a; break; }
        let sp = -1; for (let k = els.length - 1; k >= 0; k--) if (els[k].shape) { sp = els[k].id ?? -1; break; }
        if (!self) { const p = { i: n++, parts: [], inT: false, skip: 0, locked: false, a: start, ob: end, b: end, name, openRaw: m[0], rich: false, pprRaw: '', rprRaw: undefined, runOpen: undefined, par, sp, curRun: null, runDepth: 0 }; stack.push(p); els.push({ name, a: start, para: p }); }
        else n++;
      }
      continue;
    }
    let ent = null;
    if (!closing && !self) { ent = { name, a: start }; if (shapes.has(name)) { ent.shape = true; ent.id = undefined; } els.push(ent); }
    if (!closing && cfg.shapeId && name === cfg.shapeId) { for (let k = els.length - 1; k >= 0; k--) if (els[k].shape) { if (els[k].id === undefined) { const id = /\bid="(\d+)"/.exec(m[3]); if (id) els[k].id = +id[1]; } break; } }
    if (!top) continue;
    if (!closing && rich.has(name)) top.rich = true;
    if (!closing && parent?.para === top && name === cfg.ppr) { if (self) top.pprRaw = m[0]; else { ent.cap = 'ppr'; ent.para = top; } }
    else if (!closing && cfg.rpr && name === cfg.rpr && top.curRun && !top.curRun.rpr && parent?.run === 'run') { if (self) top.curRun.rpr = m[0]; else { ent.cap = 'rpr'; ent.run = top.curRun; } }
    else if (!closing && cfg.run && name === cfg.run && !self) { if (top.runDepth++ === 0) top.curRun = { open: m[0], rpr: '' }; ent.run = 'run'; ent.para = top; }
    if (name === cfg.t) { if (!self) top.inT = !closing; continue; }
    if (skip.has(name)) { if (!self) top.skip += closing ? -1 : 1; continue; }
    if (!closing && cfg.marks[name] !== undefined && !top.skip) {
      let ch = cfg.marks[name];
      if (name === 'text:s') { const c = /text:c="(\d+)"/.exec(m[3]); ch = ' '.repeat(Math.min(1000, c ? +c[1] : 1)); }
      top.parts.push({ k: 'm', v: ch });
    }
  }
  const res = [];
  for (const p of out.sort((a, b) => a.i - b.i)) {
    let text = '', has = false;
    const flags = [], segs = [];
    for (const q of p.parts) { if (q.k === 't') { if (q.v) has = true; segs.push({ a: q.a, b: q.b, off: text.length, len: q.v.length }); } text += q.v; for (let j = 0; j < q.v.length; j++) flags.push(q.k === 'm'); }
    if (!has) continue;
    res.push({ i: p.i, text, locked: p.locked, parts: p.parts, flags, segs, a: p.a, ob: p.ob, b: p.b, name: p.name, openRaw: p.openRaw, rich: p.rich, pprRaw: p.pprRaw, rprRaw: p.rprRaw ?? '', runOpen: p.runOpen ?? '', par: p.par, sp: p.sp });
  }
  return res;
}

function escOdf(s, atStart) {
  let o = '';
  s = s.replace(/[\n\r]+/g, ' ');
  for (let k = 0; k < s.length;) {
    const c = s[k];
    if (c === '\t') { o += '<text:tab/>'; k++; continue; }
    if (c === ' ') { let e = k; while (s[e] === ' ') e++; const run = e - k; const lead = atStart && k === 0;
      if (run === 1 && !lead) o += ' '; else if (lead) o += `<text:s text:c="${run}"/>`; else o += ` <text:s text:c="${run - 1}"/>`; k = e; continue; }
    let e = k; while (e < s.length && s[e] !== '\t' && s[e] !== ' ') e++;
    o += encode(s.slice(k, e)); k = e;
  }
  return o;
}

// Which text did the user change inside one paragraph? Returns null when the change is not safe (it touches tabs or line
// breaks), otherwise { p, q, mid }: replace old[p..q) by mid.
export function diffParagraph(para, nextText) {
  const old = para.text;
  if (nextText === old) return { same: true };
  let p = 0; const lim = Math.min(old.length, nextText.length);
  while (p < lim && old[p] === nextText[p]) p++;
  let s = 0;
  while (s < lim - p && old[old.length - 1 - s] === nextText[nextText.length - 1 - s]) s++;
  const q = old.length - s, mid = nextText.slice(p, nextText.length - s).replace(/[\r\n\t]+/g, ' ');
  for (let k = p; k < q; k++) if (para.flags[k]) return null;
  return { p, q, mid };
}

// Structural edits (Enter / Backspace at a paragraph start). Never for locked or rich paragraphs (pictures, fields, notes, ...).
export const canSplit = para => !!para && !para.locked && !para.rich && !!para.openRaw;
export const canMergeWithPrev = (prev, para) => !!prev && !!para && !prev.locked && !para.locked && !para.rich && prev.par === para.par && para.i === prev.i + 1;
// A new paragraph that copies the paragraph properties and the first run's properties of `para` and holds `text`.
// hwpx: the id attribute becomes "0" (as in files written by Hancom) and page/column breaks are not copied.
export function cloneParagraph(cfg, para, text) {
  text = String(text).replace(/[\r\n\t]+/g, ' ');
  let open = para.openRaw;
  if (cfg === FORMATS.docx) {
    open = open.replace(/\s+(?:w:rsid\w*|w14:paraId|w14:textId)="[^"]*"/g, '');
    return open + para.pprRaw + '<w:r>' + para.rprRaw + '<w:t xml:space="preserve">' + encode(text) + '</w:t></w:r></w:p>';
  }
  if (cfg === FORMATS.pptx) return '<a:p>' + para.pprRaw + '<a:r>' + para.rprRaw + '<a:t>' + encode(text) + '</a:t></a:r></a:p>';
  if (cfg === FORMATS.odf) {
    open = open.replace(/\s+(?:xml:id|text:id)="[^"]*"/g, '');
    const span = /^<text:span\b/.test(para.runOpen) ? para.runOpen : '';
    return open + span + escOdf(text, true) + (span ? '</text:span>' : '') + '</' + para.name + '>';
  }
  open = open.replace(/(\sid=")[^"]*"/, '$10"').replace(/(\s(?:pageBreak|columnBreak)=")1"/g, '$10"');
  return open + (para.runOpen || '<hp:run charPrIDRef="0">') + '<hp:t>' + encode(text) + '</hp:t></hp:run></hp:p>';
}
// edits: Map(paragraphIndex -> new text). Returns the new XML string.
// `log` (optional array): receives { a, b, off } for every change made, in order: the replaced range [a, b) of the INPUT xml and
// the running size difference (output length - input length) after it. Used to find a paragraph again after the edit.
export function applyEdits(xml, cfg, edits, scanned, log) {
  const paras = scanned || scan(xml, cfg), ops = [];
  const isOdf = cfg === FORMATS.odf;
  for (const para of paras) {
    if (!edits.has(para.i) || para.locked) continue;
    let ev = edits.get(para.i), extra = null;
    if (ev && typeof ev === 'object') {
      if (!canSplit(para)) continue;
      if (ev.gone) { ops.push({ a: para.a, b: para.b, raw: '', preserve: false }); continue; }
      if (!Array.isArray(ev.parts) || !ev.parts.length) continue;
      if (ev.parts.length > 1) extra = ev.parts.slice(1).map(t => cloneParagraph(cfg, para, t)).join('');
      ev = ev.parts[0];
    }
    if (extra !== null) ops.push({ a: para.b, b: para.b, raw: extra, preserve: false, ins: true });
    const d = diffParagraph(para, ev);
    if (!d || d.same) continue;
    // Walk text segments: each holds [off, off+len) of the paragraph text. Marks only add length.
    let off = 0; const segs = [];
    for (const q of para.parts) { const len = q.v.length; if (q.k === 't') segs.push({ q, off, len }); off += len; }
    let ins = null;
    if (d.q > d.p) ins = segs.find(s => d.p >= s.off && d.p < s.off + s.len) || null;
    if (!ins) for (const s of segs) if (d.p > s.off && d.p <= s.off + s.len) ins = s;
    if (!ins) ins = segs.find(s => d.p >= s.off && d.p <= s.off + s.len);
    if (!ins) { for (const s of segs) if (s.off + s.len <= d.p) ins = s; }
    if (!ins) ins = segs[0];
    for (const s of segs) {
      const a = Math.max(d.p, s.off), b = Math.min(d.q, s.off + s.len), del = b > a;
      if (!del && s !== ins) continue;
      let t = s.q.v;
      if (del) t = t.slice(0, a - s.off) + t.slice(b - s.off);
      if (s === ins) { const at = Math.min(Math.max(0, d.p - s.off), t.length); t = t.slice(0, at) + d.mid + t.slice(at); }
      ops.push({ a: s.q.a, b: s.q.b, raw: isOdf ? escOdf(t, s.off === 0) : encode(t), preserve: !!cfg.preserve && /^\s|\s$|\s\s/.test(t) });
    }
  }
  ops.sort((x, y) => x.a - y.a || (y.ins ? 1 : 0) - (x.ins ? 1 : 0));
  let out = '', pos = 0;
  for (const o of ops) {
    if (o.a < pos) continue;
    let head = xml.slice(pos, o.a);
    if (o.preserve) {
      // The text starts right after the '>' of its <w:t ...> tag: add xml:space="preserve" there.
      const lt = head.lastIndexOf('<');
      const tag = head.slice(lt);
      if (/^<w:t(\s[^>]*)?>$/.test(tag) && !/xml:space=/.test(tag)) head = head.slice(0, lt) + tag.replace(/^<w:t/, '<w:t xml:space="preserve"');
    }
    out += head + o.raw; pos = o.b;
    if (log) log.push({ a: o.a, b: o.b, off: out.length - pos });
  }
  return out + xml.slice(pos);
}

// Shared by the click-to-edit layers (doc-edit, doc-overlay, doc-rebuild-edit): text compared without any whitespace, and the first differing index.
export const WS = /[\s\u00a0\u200b]/;
export const norm = s => String(s).replace(/[\s\u00a0\u200b]+/g, '');
export const realAt = (text, n) => { let c = 0, i = 0; while (i < text.length && c < n) { if (!WS.test(text[i])) c++; i++; } return i; };
export const firstDiff = (a, b) => { const n = Math.min(a.length, b.length); let i = 0; while (i < n && a.charCodeAt(i) === b.charCodeAt(i)) i++; return i; };
