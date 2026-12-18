// HMP drawing renderer: streaming XML tokenizer (no DOM, no DTD, no entity expansion beyond the five XML ones and
// character references) and a small tree builder. Own MIT code. Works in workers. Memory is bounded by the buffer
// limits below, never by the size of the document.
const NAMED = { amp: '&', lt: '<', gt: '>', apos: "'", quot: '"' };
export function decodeEntities(s) {
  if (s.indexOf('&') < 0) return s;
  return s.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+);/g, (m, e) => {
    if (e[0] !== '#') return Object.hasOwn(NAMED, e) ? NAMED[e] : m;
    const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : '';
  });
}
// Canonical ODF namespace prefixes. Documents that bind these URIs to other prefixes are remapped on the fly.
export const STD_NS = {
  'urn:oasis:names:tc:opendocument:xmlns:office:1.0': 'office', 'urn:oasis:names:tc:opendocument:xmlns:style:1.0': 'style',
  'urn:oasis:names:tc:opendocument:xmlns:text:1.0': 'text', 'urn:oasis:names:tc:opendocument:xmlns:drawing:1.0': 'draw',
  'urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0': 'fo', 'http://www.w3.org/1999/xlink': 'xlink',
  'urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0': 'svg', 'urn:oasis:names:tc:opendocument:xmlns:presentation:1.0': 'presentation',
  'urn:oasis:names:tc:opendocument:xmlns:table:1.0': 'table', 'urn:oasis:names:tc:opendocument:xmlns:dr3d:1.0': 'dr3d',
  'urn:oasis:names:tc:opendocument:xmlns:manifest:1.0': 'manifest', 'urn:oasis:names:tc:opendocument:xmlns:chart:1.0': 'chart',
  'urn:oasis:names:tc:opendocument:xmlns:meta:1.0': 'meta'
};
const ATTR = /([^\s=\/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
const QUOTES = /"[^"]*"|'[^']*'/g;
export class Tokenizer {
  // h = {start(name, attrs, selfClosing), end(name), text(str)}; any handler returning false stops the stream.
  constructor(h, { maxTag = 16 << 20 } = {}) { this.h = h; this.buf = ''; this.depth = 0; this.stopped = false; this.remap = null; this.maxTag = maxTag; this.rootSeen = false; this.error = null; }
  canon(name) {
    if (!this.remap) return name;
    const i = name.indexOf(':');
    if (i < 0) return name;
    const p = this.remap[name.slice(0, i)];
    return p ? p + name.slice(i) : name;
  }
  push(str, final = false) {
    if (this.stopped) return false;
    let buf = this.buf + str, p = 0;
    const h = this.h;
    try {
      while (p < buf.length && !this.stopped) {
        if (buf.charCodeAt(p) !== 60) {
          const q = buf.indexOf('<', p);
          if (q < 0) {
            if (!final) {
              // emit big text in pieces so base64 payloads never pile up in the buffer; keep a possibly split entity
              if (buf.length - p > 65536) {
                let e = buf.length; const a = buf.lastIndexOf('&');
                if (a > p && e - a < 12 && buf.indexOf(';', a) < 0) e = a;
                if (this.depth > 0 && h.text(decodeEntities(buf.slice(p, e))) === false) this.stopped = true;
                p = e;
              }
              break;
            }
            if (this.depth > 0 && h.text(decodeEntities(buf.slice(p))) === false) this.stopped = true;
            p = buf.length; break;
          }
          if (this.depth > 0 && q > p && h.text(decodeEntities(buf.slice(p, q))) === false) { this.stopped = true; p = q; break; }
          p = q; continue;
        }
        // markup
        if (p + 3 >= buf.length && !final) break;
        const c1 = buf.charCodeAt(p + 1);
        if (c1 === 33) { // <!
          if (buf.startsWith('<!--', p)) { const e = buf.indexOf('-->', p + 4); if (e < 0) { if (buf.length - p > this.maxTag) throw Error('token'); break; } p = e + 3; continue; }
          if (buf.startsWith('<![CDATA[', p)) { const e = buf.indexOf(']]>', p + 9); if (e < 0) { if (buf.length - p > this.maxTag) throw Error('token'); break; } if (this.depth > 0 && h.text(buf.slice(p + 9, e)) === false) this.stopped = true; p = e + 3; continue; }
          // DOCTYPE: skip, with an internal subset if present; entities declared there are never expanded
          let e = buf.indexOf('>', p), b = buf.indexOf('[', p);
          if (b >= 0 && (e < 0 || b < e)) { const f = buf.indexOf(']>', b); if (f < 0) { if (buf.length - p > this.maxTag) throw Error('token'); break; } e = f + 1; }
          if (e < 0) { if (buf.length - p > this.maxTag) throw Error('token'); break; }
          p = e + 1; continue;
        }
        if (c1 === 63) { const e = buf.indexOf('?>', p + 2); if (e < 0) { if (buf.length - p > this.maxTag) throw Error('token'); break; } p = e + 2; continue; }
        // element tag: find the closing '>' that is not inside a quoted value
        let e = buf.indexOf('>', p + 1);
        while (e >= 0) {
          const seg = buf.slice(p, e);
          if (seg.indexOf('"') < 0 && seg.indexOf("'") < 0) break;
          const rest = seg.replace(QUOTES, '');
          if (rest.indexOf('"') < 0 && rest.indexOf("'") < 0) break;
          e = buf.indexOf('>', e + 1);
        }
        if (e < 0) { if (buf.length - p > this.maxTag) throw Error('token'); break; }
        if (c1 === 47) { // end tag
          const name = this.canon(buf.slice(p + 2, e).trim());
          this.depth--;
          if (h.end(name) === false) this.stopped = true;
          p = e + 1; continue;
        }
        let selfClosing = buf.charCodeAt(e - 1) === 47;
        const tag = buf.slice(p + 1, selfClosing ? e - 1 : e);
        let ns = 0; while (ns < tag.length && tag.charCodeAt(ns) > 32) ns++;
        let name = tag.slice(0, ns);
        const attrs = {};
        if (ns < tag.length) {
          ATTR.lastIndex = ns;
          let m;
          while ((m = ATTR.exec(tag))) attrs[m[1]] = decodeEntities(m[2] !== undefined ? m[2] : m[3]);
        }
        if (!this.rootSeen) {
          this.rootSeen = true;
          let remap = null;
          for (const k in attrs) if (k.startsWith('xmlns:')) { const std = STD_NS[attrs[k]]; if (std && std !== k.slice(6)) (remap ??= {})[k.slice(6)] = std; }
          this.remap = remap;
        }
        if (this.remap) {
          name = this.canon(name);
          for (const k of Object.keys(attrs)) { const c = this.canon(k); if (c !== k) { attrs[c] = attrs[k]; delete attrs[k]; } }
        }
        this.depth++;
        if (h.start(name, attrs, false) === false) this.stopped = true; // a self-closing tag is reported as start followed by end
        if (selfClosing) { this.depth--; if (h.end(name) === false) this.stopped = true; }
        p = e + 1;
      }
    } catch (err) { this.error = err; this.stopped = true; }
    this.buf = buf.slice(p);
    if (this.buf.length > this.maxTag * 2) { this.error = Error('token'); this.stopped = true; }
    return !this.stopped;
  }
}
// Builds {n:name,a:attrs,c:[children and strings]} trees. text beyond maxText characters is dropped.
export class TreeBuilder {
  constructor(maxText = 48 << 20) { this.stack = []; this.root = null; this.budget = maxText; }
  start(name, attrs, self) {
    const node = { n: name, a: attrs, c: [] };
    const top = this.stack[this.stack.length - 1];
    if (top) top.c.push(node); else this.root = node;
    if (!self) this.stack.push(node);
    return node;
  }
  end() { return this.stack.pop(); }
  text(t) {
    const top = this.stack[this.stack.length - 1];
    if (!top || this.budget <= 0) return;
    this.budget -= t.length;
    const c = top.c;
    if (typeof c[c.length - 1] === 'string') c[c.length - 1] += t; else c.push(t);
  }
  get depth() { return this.stack.length; }
}
export function textOf(node) {
  if (typeof node === 'string') return node;
  let s = '';
  for (const c of node.c) s += textOf(c);
  return s;
}
export function* kids(node, name) { for (const c of node.c) if (typeof c !== 'string' && (!name || c.n === name)) yield c; }
export function kid(node, name) { for (const c of node.c) if (typeof c !== 'string' && c.n === name) return c; return null; }
