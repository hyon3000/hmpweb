// Text paragraphs inside the XML of Word, PowerPoint, OpenDocument and HWPX files: list them, and rewrite only the
// characters the user changed. Everything else (runs, tabs, styles, pictures) stays byte-for-byte as it was.
// Pure functions (no DOM) so they can be tested anywhere. Memory is proportional to one XML part (the caller caps it).
export const FORMATS = {
  docx: { p: ['w:p'], t: 'w:t', skip: ['w:pPr', 'w:rPr'], marks: { 'w:tab': '\t', 'w:br': '\n', 'w:cr': '\n' }, preserve: true },
  pptx: { p: ['a:p'], t: 'a:t', marks: { 'a:br': '\n' } },
  odf: { p: ['text:p', 'text:h'], t: null, marks: { 'text:tab': '\t', 'text:line-break': '\n', 'text:s': ' ' }, skip: ['office:annotation', 'text:note-citation', 'text:bookmark-ref'] },
  hwpx: { p: ['hp:p'], t: 'hp:t', marks: { 'hp:tab': '\t', 'hp:lineBreak': '\n', 'hp:fwSpace': ' ', 'hp:nbSpace': ' ' } },
};
const TOKEN = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|<!DOCTYPE[^>]*>|<(\/?)([A-Za-z_][\w:.-]*)((?:"[^"]*"|'[^']*'|[^>"'])*?)(\/?)>|([^<]+)/g;
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
export const decode = s => s.indexOf('&') < 0 ? s : s.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-z]+);/g, (m, e) => {
  if (e[0] === '#') { const c = e[1] === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); try { return String.fromCodePoint(c); } catch { return m; } }
  return ENT[e] ?? m;
});
export const encode = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/g, '');

// Returns [{ i, text, locked, segs, marks }] for every paragraph that holds text. `i` is the paragraph's number in
// document order (all paragraphs counted), stable between scans of the same XML.
export function scan(xml, cfg) {
  const P = new Set(cfg.p), skip = new Set(cfg.skip || []), out = [];
  const stack = [];
  let n = 0, m;
  TOKEN.lastIndex = 0;
  while ((m = TOKEN.exec(xml))) {
    const end = TOKEN.lastIndex;
    if (m[5] !== undefined) {
      const top = stack.at(-1);
      if (top && !top.skip && (cfg.t ? top.inT : true)) top.parts.push({ k: 't', a: end - m[5].length, b: end, v: decode(m[5]) });
      continue;
    }
    if (m[2] === undefined) { if (m[0].startsWith('<![CDATA[') && stack.length) stack.at(-1).locked = true; continue; }
    const closing = m[1] === '/', name = m[2], self = m[4] === '/', top = stack.at(-1);
    if (P.has(name)) {
      if (closing) { const p = stack.pop(); if (p) out.push(p); }
      else if (!self) stack.push({ i: n++, parts: [], inT: false, skip: 0, locked: false });
      else n++;
      continue;
    }
    if (!top) continue;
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
    const flags = [];
    for (const q of p.parts) { text += q.v; if (q.k === 't') { if (q.v) has = true; } for (let j = 0; j < q.v.length; j++) flags.push(q.k === 'm'); }
    if (!has) continue;
    res.push({ i: p.i, text, locked: p.locked, parts: p.parts, flags });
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

// edits: Map(paragraphIndex -> new text). Returns the new XML string.
export function applyEdits(xml, cfg, edits, scanned) {
  const paras = scanned || scan(xml, cfg), ops = [];
  const isOdf = cfg === FORMATS.odf;
  for (const para of paras) {
    if (!edits.has(para.i) || para.locked) continue;
    const d = diffParagraph(para, edits.get(para.i));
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
  ops.sort((x, y) => x.a - y.a);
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
  }
  return out + xml.slice(pos);
}
