// MIT License. Copyright (c) HMP Web contributors.
// A tiny tolerant XML reader for book metadata (OPF, NCX, container.xml, FB2, ComicInfo). No DOM needed, so it also runs in a worker or in node.
// Tree: {n: local name, a: {attribute local name: value}, c: [child nodes or text strings]}. Entities: the five XML names and numeric references only.
import { decodeXml } from '../office-region/xml-entities.mjs?v=8a250126';
import { sniffEncoding } from '../code/encoding.mjs?v=43770277'; // the app-wide encoding detector (windows-1251, EUC-KR, Shift_JIS ...)
const TOKEN = /<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<\?[\s\S]*?\?>|<!(?:DOCTYPE|ENTITY|ELEMENT|ATTLIST)[^>]*(?:\[[\s\S]*?\]\s*)?>|<(\/?)([A-Za-z_][\w:.\-]*)((?:\s+[^\s=\/>]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?)*)\s*(\/?)>|([^<]+)|</g;
const ATTR = /([^\s=\/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
const local = s => { const i = s.indexOf(':'); return i < 0 ? s : s.slice(i + 1); };
const VOID = new Set(['br', 'hr', 'img', 'meta', 'link', 'input', 'col', 'area', 'base', 'wbr', 'source', 'track']);
export function parseXml(src, { html = false, maxDepth = 400 } = {}) {
  const root = { n: '#root', a: {}, c: [] }, stack = [root];
  TOKEN.lastIndex = 0;
  let m;
  while ((m = TOKEN.exec(src))) {
    if (m[1] !== undefined) { stack.at(-1).c.push(m[1]); continue; }
    if (m[6] !== undefined) { stack.at(-1).c.push(decodeXml(m[6], m2 => m2)); continue; }
    if (m[3] === undefined) continue;
    const name = local(m[3]), lname = html ? name.toLowerCase() : name;
    if (m[2] === '/') {
      for (let i = stack.length - 1; i > 0; i--) if (stack[i].n === lname) { stack.length = i; break; }
      continue;
    }
    const a = {};
    ATTR.lastIndex = 0;
    for (let am; (am = ATTR.exec(m[4]));) { const v = decodeXml(am[2] ?? am[3] ?? am[4] ?? '', x => x); const k = local(am[1]); a[k] = v; if (k !== am[1]) a[am[1]] = v; }
    const node = { n: lname, a, c: [] };
    stack.at(-1).c.push(node);
    if (!m[5] && !(html && VOID.has(lname)) && stack.length < maxDepth) stack.push(node);
  }
  return root;
}
export const kids = (n, name) => (n?.c || []).filter(x => typeof x !== 'string' && (!name || x.n === name));
export const child = (n, name) => kids(n, name)[0] || null;
export function* walk(n) { for (const x of n?.c || []) if (typeof x !== 'string') { yield x; yield* walk(x); } }
export const find = (n, name) => { for (const x of walk(n)) if (x.n === name) return x; return null; };
export const findAll = (n, name) => { const o = []; for (const x of walk(n)) if (x.n === name) o.push(x); return o; };
export function textOf(n) { if (typeof n === 'string') return n; let s = ''; for (const x of n?.c || []) s += textOf(x); return s; }
export const clean = s => String(s ?? '').replace(/\s+/g, ' ').trim();
// Declared encoding of an XML/HTML byte buffer (first 1 KiB), or null.
export function declaredEncoding(b) {
  const head = new TextDecoder('latin1').decode(b.subarray(0, 1024));
  return /<\?xml[^>]*encoding\s*=\s*["']([\w.\-]+)["']/i.exec(head)?.[1] || /<meta[^>]*charset\s*=\s*["']?([\w.\-]+)/i.exec(head)?.[1] || null;
}
// Bytes -> string: BOM, then the declared encoding, then UTF-8, then Windows-1252. Never throws.
export function decodeText(b, hint) {
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(b.subarray(2));
  if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder('utf-16be').decode(b.subarray(2));
  if (b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) b = b.subarray(3);
  const enc = (hint || declaredEncoding(b) || '').toLowerCase();
  if (enc && !/^utf-?8$/.test(enc)) { try { return new TextDecoder(enc).decode(b); } catch { /* unknown label */ } }
  try { return new TextDecoder('utf-8', { fatal: true }).decode(b); } catch { /* not UTF-8 */ }
  try { return new TextDecoder(sniffEncoding(b.subarray(0, 65536)).encoding).decode(b); } catch { return new TextDecoder('windows-1252').decode(b); }
}
