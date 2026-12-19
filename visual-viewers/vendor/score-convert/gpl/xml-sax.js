// SPDX-License-Identifier: GPL-3.0-or-later
// Tiny streaming XML tokenizer (no DOM, O(chunk) memory). Written fresh for HMP.
// feed(text) / end(); callbacks: open(name, attrs, selfClosing), close(name), text(str).
const ENT = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
export function decodeEntities(s) {
  if (s.indexOf('&') < 0) return s;
  return s.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (m, e) => {
    if (e[0] === '#') { const cp = e[1] === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); try { return String.fromCodePoint(cp); } catch { return ''; } }
    return ENT[e] ?? m;
  });
}
const ATTR = /([^\s=\/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
export class Sax {
  constructor(h) { this.h = h; this.buf = ''; }
  feed(s) {
    let b = this.buf + s, i = 0;
    const h = this.h, n = b.length;
    while (i < n) {
      const lt = b.indexOf('<', i);
      if (lt < 0) {
        // no markup in the rest: emit text but keep a possible partial entity
        let cut = n; const amp = b.lastIndexOf('&');
        if (amp >= i && n - amp < 12 && b.indexOf(';', amp) < 0) cut = amp;
        if (cut > i) h.text(decodeEntities(b.slice(i, cut)));
        i = cut; break;
      }
      if (lt > i) h.text(decodeEntities(b.slice(i, lt)));
      i = lt;
      let end;
      if (b.startsWith('<!--', i)) { end = b.indexOf('-->', i + 4); if (end < 0) break; i = end + 3; continue; }
      if (b.startsWith('<![CDATA[', i)) { end = b.indexOf(']]>', i + 9); if (end < 0) break; h.text(b.slice(i + 9, end)); i = end + 3; continue; }
      if (b.startsWith('<?', i)) { end = b.indexOf('?>', i + 2); if (end < 0) break; i = end + 2; continue; }
      if (b.startsWith('<!', i)) {
        // DOCTYPE with optional [ internal subset ]
        let depth = 0, j = i + 2, found = -1;
        for (; j < n; j++) { const c = b[j]; if (c === '[') depth++; else if (c === ']') depth--; else if (c === '>' && depth <= 0) { found = j; break; } }
        if (found < 0) break; i = found + 1; continue;
      }
      // element tag: find '>' outside quotes
      let j = i + 1, q = '', found = -1;
      for (; j < n; j++) { const c = b[j]; if (q) { if (c === q) q = ''; } else if (c === '"' || c === "'") q = c; else if (c === '>') { found = j; break; } }
      if (found < 0) break;
      let body = b.slice(i + 1, found);
      if (body[0] === '/') h.close(body.slice(1).trim());
      else {
        const self = body.endsWith('/'); if (self) body = body.slice(0, -1);
        const sp = body.search(/\s/);
        const name = sp < 0 ? body : body.slice(0, sp);
        const attrs = {};
        if (sp > 0) { ATTR.lastIndex = 0; let m; const rest = body.slice(sp); while ((m = ATTR.exec(rest))) attrs[m[1]] = decodeEntities(m[2] ?? m[3]); }
        h.open(name, attrs, self);
        if (self) h.close(name);
      }
      i = found + 1;
    }
    this.buf = b.slice(i);
    if (this.buf.length > 256 * 1024 * 1024) throw new Error('xml token too large');
  }
}
