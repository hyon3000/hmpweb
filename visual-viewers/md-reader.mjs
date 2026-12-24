// Markdown reader (GitHub-style rendering). Dependency-free, lazy module; safe: every node is created with
// createElement/textContent (no innerHTML), HTML in the source is escaped or reduced to a tiny attribute-free allowlist.
// Small files render progressively in time slices; files over 5 MB use a byte-offset block index plus windowed rendering.
import { createLocalContext, isLocalRef } from './local-folder.mjs?v=52515af4';
import { decodeHtml } from './office-region/xml-entities.mjs?v=8a250126';
import { detectEncoding } from './office-region/text-regions.mjs?v=ef3a1d94';   // the one encoding detector for the whole app
const BIG = 5 * 1048576, CHUNK = 2 << 20, HARD = 1 << 20, PLAIN_LIMIT = 200000;
const INL_MAX = 20000; // inline parsing is skipped (plain text) above this many chars: its worst cases are quadratic
const K_OTHER = 0, K_LIST = 1, K_ICODE = 2, K_HEAD = 3, K_FM = 4;
const dec = new TextDecoder('utf-8');
const ESCP = /[!-\/:-@\[-`{-~]/;

// ---------- growable typed columns ----------
class Col { constructor(T) { this.a = new T(1024); this.n = 0; } push(v) { if (this.n === this.a.length) { const b = new this.a.constructor(this.n * 2); b.set(this.a); this.a = b; } this.a[this.n++] = v; } }

// ---------- slugs ----------
const crude = t => (t.length > 1000 ? t.slice(0, 1000) : t).replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[`*~]/g, '').replace(/(^|[^\w])_([^_]+)_(?=[^\w]|$)/g, '$1$2').replace(/<[^>]+>/g, '').replace(/\\(.)/g, '$1').trim();
const slugify = t => t.toLowerCase().replace(/[^\p{L}\p{M}\p{N}\p{Pc} \-]/gu, '').replace(/ /g, '-') || 'heading';
const normLabel = s => s.trim().replace(/\s+/g, ' ').toLowerCase();
const REFDEF = /^\[((?:[^\[\]\\]|\\.){1,999})\]:[ \t]*(<[^>\n]*>|[^\s<]\S*)(?:[ \t]+("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\((?:[^)\\]|\\.)*\)))?[ \t]*$/;
function addRef(refs, line) {
  const m = REFDEF.exec(line); if (!m || m[1][0] === '^') return false;
  const k = normLabel(m[1]); if (!refs.has(k)) refs.set(k, { href: m[2][0] === '<' ? m[2].slice(1, -1) : m[2], title: m[3] ? m[3].slice(1, -1) : '' });
  return true;
}

// ---------- inline parser ----------
const isWs = c => c === undefined || /\s/.test(c);
const isP = c => c !== undefined && /[\p{P}\p{S}]/u.test(c);
const R_AUTO = /<([a-zA-Z][a-zA-Z0-9+.-]{1,31}:[^\s<>]*)>/y, R_MAIL = /<([^\s<>@]+@[^\s<>@.]+(?:\.[^\s<>@.]+)+)>/y,
  R_CMT = /<!--[\s\S]*?-->/y, R_BR = /<br\s*\/?>/iy, R_IMG = /<img\b[^>]{0,16000000}>/iy,
  // HMP's own crop wrapper (rebuild/text/text-picture-edits.mjs cropWrap): the crop comes from the data-hmp-crop numbers only, never from the style.
  R_CROP = /<span\b[^<>]{0,600}?\bdata-hmp-crop\s*=\s*"([^"]{1,80})"([^<>]{0,600})>\s*(<img\b[^>]{0,16000000}>)\s*<\/span>/iy,
  R_PAIR = /<(kbd|sub|sup|b|i|em|strong|u|s|del|ins|mark|small|code|a)(\s[^<>]{0,2000})?>/iy,
  R_STRIP = /<\/?(p|div|span|center|details|summary|section|figure|figcaption|picture|source|font|h[1-6]|table|thead|tbody|tr|td|th)(?:\s[^<>]{0,2000})?\/?>/iy,
  R_BARE = /(?:https?:\/\/|www\.)[^\s<>"]+/y;
function parseDest(s, i) {
  const n = s.length; while (i < n && /\s/.test(s[i])) i++;
  let href = '';
  if (s[i] === '<') { const q = s.indexOf('>', i); if (q < 0 || s.slice(i, q).includes('\n')) return null; href = s.slice(i + 1, q); i = q + 1; }
  else { let depth = 0, j = i; for (; j < n; j++) { const c = s[j]; if (c === '\\' && j + 1 < n) { j++; continue; } if (/\s/.test(c)) break; if (c === '(') depth++; else if (c === ')') { if (!depth) break; depth--; } } href = s.slice(i, j); i = j; }
  href = href.replace(/\\([!-\/:-@\[-`{-~])/g, '$1');
  let title = ''; const k = i; while (i < n && /\s/.test(s[i])) i++;
  const q = s[i];
  if (i > k && (q === '"' || q === "'" || q === '(')) {
    const close = q === '(' ? ')' : q; let j = i + 1; while (j < n && s[j] !== close) { if (s[j] === '\\') j++; j++; }
    if (j >= n) return null; title = s.slice(i + 1, j).replace(/\\(.)/g, '$1'); i = j + 1; while (i < n && /\s/.test(s[i])) i++;
  }
  if (s[i] !== ')') return null;
  return { href, title, end: i + 1 };
}
function emph(list) {
  for (let ci = 0; ci < list.length; ci++) {
    const cl = list[ci]; if (cl.t !== 'd' || !cl.close || cl.n === 0) continue;
    let found = -1;
    for (let oi = ci - 1; oi >= 0; oi--) {
      const op = list[oi]; if (op.t !== 'd' || op.ch !== cl.ch || !op.open || op.n === 0) continue;
      if ((op.both || cl.both) && (op.n + cl.n) % 3 === 0 && !(op.n % 3 === 0 && cl.n % 3 === 0)) continue;
      found = oi; break;
    }
    if (found < 0) continue;
    const op = list[found], use = cl.ch === '~' ? Math.min(op.n, cl.n, 2) : (op.n >= 2 && cl.n >= 2 ? 2 : 1);
    const kids = list.splice(found + 1, ci - found - 1);
    list.splice(found + 1, 0, { t: cl.ch === '~' ? 'del' : use === 2 ? 'strong' : 'em', c: finish(kids) });
    op.n -= use; cl.n -= use; ci = found + 1;
  }
  return finish(list);
}
function finish(list) {
  const out = [];
  for (const x of list) {
    if (x.t === 'd') { if (x.n > 0) out.push({ t: 'x', v: x.ch.repeat(x.n) }); }
    else if (x.t === '[') out.push({ t: 'x', v: x.img ? '![' : '[' });
    else out.push(x);
  }
  return out;
}
function attrs(a) { const o = {}; if (a) for (const m of a.matchAll(/\b(src|alt|width|height|href|title)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)) o[m[1].toLowerCase()] = m[2] ?? m[3]; return o; }
function inl(s, refs, depth = 0) {
  if (s.length > INL_MAX && !/^\s*(?:!\[[^\]\n]{0,200}\]\(\s*data:|<img\b|<span\b[^<>]{0,600}data-hmp-crop)/i.test(s.slice(0, 900))) return [{ t: 'x', v: s }]; // (a picture written as data: is not that kind of long text)
  const out = [], n = s.length, failed = new Set(); let buf = '', i = 0, open = 0, lower = null;
  const flush = () => { if (buf) { out.push({ t: 'x', v: buf }); buf = ''; } };
  while (i < n) {
    const c = s[i];
    if (c === '\\') {
      const d = s[i + 1];
      if (d === '\n') { flush(); out.push({ t: 'br' }); i += 2; while (s[i] === ' ') i++; continue; }
      if (d && ESCP.test(d)) { buf += d; i += 2; continue; }
      buf += c; i++; continue;
    }
    if (c === '`') {
      let j = i; while (s[j] === '`') j++; const run = j - i; let found = -1;
      if (!failed.has(run)) { let k = j; while (k < n) { const q = s.indexOf('`', k); if (q < 0) break; let r = q; while (s[r] === '`') r++; if (r - q === run) { found = q; break; } k = r; } if (found < 0) failed.add(run); }
      if (found < 0) { buf += s.slice(i, j); i = j; continue; }
      let v = s.slice(j, found).replace(/\n/g, ' '); if (v.length > 2 && v[0] === ' ' && v[v.length - 1] === ' ' && v.trim()) v = v.slice(1, -1);
      flush(); out.push({ t: 'code', v }); i = found + run; continue;
    }
    if (c === '\n') {
      let hard = false, e = buf.length; while (e > 0 && buf[e - 1] === ' ') e--; if (buf.length - e >= 2) hard = true; buf = buf.slice(0, e);
      flush(); out.push({ t: hard ? 'br' : 'sb' }); i++; while (s[i] === ' ') i++; continue;
    }
    if (c === '*' || c === '_' || c === '~') {
      let j = i; while (s[j] === c) j++; const run = j - i;
      if (c === '~' && run > 2) { buf += s.slice(i, j); i = j; continue; }
      const b = i > 0 ? s[i - 1] : ' ', a = j < n ? s[j] : ' ';
      const left = !isWs(a) && (!isP(a) || isWs(b) || isP(b)), right = !isWs(b) && (!isP(b) || isWs(a) || isP(a));
      const op = c === '_' ? left && (!right || isP(b)) : left, cl = c === '_' ? right && (!left || isP(a)) : right;
      flush(); out.push({ t: 'd', ch: c, n: run, open: op, close: cl, both: op && cl }); i = j; continue;
    }
    if (c === '!' && s[i + 1] === '[') { flush(); out.push({ t: '[', img: true, pos: i + 2, live: true }); open++; i += 2; continue; }
    if (c === '[') { flush(); out.push({ t: '[', img: false, pos: i + 1, live: true }); open++; i++; continue; }
    if (c === ']') {
      flush(); let k = out.length - 1; while (k >= 0 && out[k].t !== '[') k--;
      if (k < 0) { buf += c; i++; continue; }
      const op = out[k];
      if (!op.live) { out[k] = { t: 'x', v: op.img ? '![' : '[' }; open--; buf += c; i++; continue; }
      const label = s.slice(op.pos, i); let dest = null, title = '', end = i + 1;
      if (s[i + 1] === '(') { const r = parseDest(s, i + 2); if (r) { dest = r.href; title = r.title; end = r.end; } }
      if (dest === null && s[i + 1] !== '(') {
        let lab = label, e2 = i + 1;
        if (s[i + 1] === '[') { const q = s.indexOf(']', i + 2); if (q >= 0) { lab = s.slice(i + 2, q) || label; e2 = q + 1; } else lab = null; }
        const ref = lab != null && label.trim() ? refs.get(normLabel(lab)) : null;
        if (ref) { dest = ref.href; title = ref.title; end = e2; }
      }
      if (dest === null) { out[k] = { t: 'x', v: op.img ? '![' : '[' }; open--; buf += c; i++; continue; }
      const kids = emph(out.splice(k + 1)); out.pop(); open--;
      if (op.img) out.push({ t: 'img', src: dest, title, c: kids });
      else { out.push({ t: 'a', href: dest, title, c: kids }); for (const o of out) if (o.t === '[' && !o.img) o.live = false; }
      i = end; continue;
    }
    if (c === '<') {
      let m;
      R_AUTO.lastIndex = i; R_MAIL.lastIndex = i; R_CMT.lastIndex = i; R_BR.lastIndex = i; R_IMG.lastIndex = i; R_CROP.lastIndex = i; R_PAIR.lastIndex = i; R_STRIP.lastIndex = i;
      if ((m = R_AUTO.exec(s))) { flush(); out.push({ t: 'a', href: m[1], title: '', c: [{ t: 'x', v: m[1] }] }); i += m[0].length; continue; }
      if ((m = R_MAIL.exec(s))) { flush(); out.push({ t: 'a', href: 'mailto:' + m[1], title: '', c: [{ t: 'x', v: m[1] }] }); i += m[0].length; continue; }
      if ((m = R_CMT.exec(s))) { i += m[0].length; continue; }
      if ((m = R_BR.exec(s))) { flush(); out.push({ t: 'br' }); i += m[0].length; continue; }
      if (c === '<' && (m = R_CROP.exec(s))) {
        const cr = m[1].split(',').map(Number), at = attrs(m[3]), sz = /\bdata-hmp-size\s*=\s*"(\d{1,5}),(\d{1,5})"/i.exec(m[2]) || /(?:^|[\s;"])width\s*:\s*(\d{1,5})px\s*;[^"]*?height\s*:\s*(\d{1,5})px/i.exec(m[2]);
        const ok = cr.length === 4 && cr.every(v => Number.isFinite(v) && v >= 0 && v < 1) && cr[0] + cr[2] < 0.96 && cr[1] + cr[3] < 0.96;
        if (ok) { flush(); out.push({ t: 'img', src: at.src || '', title: at.title || '', c: [{ t: 'x', v: at.alt || '' }], crop: cr, sz: sz ? [+sz[1], +sz[2]] : null }); i += m[0].length; continue; }
      }
      if ((m = R_IMG.exec(s))) { const at = attrs(m[0]); flush(); out.push({ t: 'img', src: at.src || '', title: at.title || '', c: [{ t: 'x', v: at.alt || '' }], w: at.width, h: at.height }); i += m[0].length; continue; }
      if (depth < 6 && (m = R_PAIR.exec(s))) {
        const tag = m[1].toLowerCase(); lower ??= s.toLowerCase(); const q = lower.indexOf('</' + tag + '>', R_PAIR.lastIndex);
        if (q >= 0) { flush(); const kids = inl(s.slice(R_PAIR.lastIndex, q), refs, depth + 1); out.push(tag === 'a' ? { t: 'a', href: attrs(m[2]).href || '', title: attrs(m[2]).title || '', c: kids } : { t: 'h', tag, c: kids }); i = q + tag.length + 3; continue; }
      }
      if ((m = R_STRIP.exec(s))) { if (/^<\/?(p|div|center|h[1-6]|tr)\b/i.test(m[0])) { flush(); out.push({ t: 'sb' }); } i += m[0].length; continue; }
      buf += c; i++; continue;
    }
    if ((c === 'h' || c === 'w') && !open && (i === 0 || !/\w/.test(s[i - 1]))) {
      R_BARE.lastIndex = i; const m = R_BARE.exec(s);
      if (m) {
        let u = m[0];
        for (;;) {
          const l = u[u.length - 1];
          if ('?!.,:*_~\'";'.includes(l)) u = u.slice(0, -1);
          else if (l === ')' && (u.match(/\)/g).length > (u.match(/\(/g) || []).length)) u = u.slice(0, -1);
          else break;
        }
        if (u.length > 8 && (u[0] === 'h' || /^www\.[^.]+\./.test(u))) { flush(); out.push({ t: 'a', href: u[0] === 'w' ? 'http://' + u : u, title: '', c: [{ t: 'x', v: u }] }); i += u.length; continue; }
      }
    }
    buf += c; i++;
  }
  flush();
  return emph(out);
}
const plain = ns => ns.map(x => x.v ?? (x.c ? plain(x.c) : x.t === 'sb' ? ' ' : '')).join('');
// Same text as plain(), but iterative: deeply nested input must not overflow the stack in the fallback itself.
function plainText(ns) {
  let s = ''; const st = ns.slice().reverse();
  while (st.length) { const x = st.pop(); if (x.v != null) s += x.v; else if (x.c) for (let i = x.c.length - 1; i >= 0; i--) st.push(x.c[i]); else if (x.t === 'sb') s += ' '; }
  return s;
}

// ---------- block parser ----------
const RE_ATX = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/, RE_HR = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/,
  RE_FENCE = /^( {0,3})(`{3,}|~{3,})[ \t]*([^\n]*)$/, RE_CLOSE = /^ {0,3}(`{3,}|~{3,})[ \t]*$/,
  RE_LIST = /^( {0,3})([-+*]|\d{1,9}[.)])(?:([ \t]+)(.*))?$/, RE_TD = /^ {0,3}\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/;
const sqz = l => (l.length > 64 && /[ \t]{16}/.test(l) ? l.replace(/[ \t]{16,}/g, ' ') : l); // linear for ATX matching
function fenceOpen(l) { const m = RE_FENCE.exec(l); return m && !(m[2][0] === '`' && m[3].includes('`')) ? m : null; }
function blockStart(l) {
  if (fenceOpen(l) || RE_ATX.test(sqz(l)) || RE_HR.test(l) || /^ {0,3}>/.test(l)) return true;
  const m = RE_LIST.exec(l); return !!(m && m[4] && m[4].trim() && (!/\d/.test(m[2][0]) || /^1[.)]$/.test(m[2])));
}
function splitRow(l) {
  l = l.trim(); if (l[0] === '|') l = l.slice(1); if (l.endsWith('|') && !l.endsWith('\\|')) l = l.slice(0, -1);
  const cells = []; let cur = '';
  for (let i = 0; i < l.length; i++) { const c = l[i]; if (c === '\\' && l[i + 1] === '|') { cur += '|'; i++; } else if (c === '|') { cells.push(cur.trim()); cur = ''; } else cur += c; }
  cells.push(cur.trim()); return cells;
}
function blocks(L, refs, d) {
  const out = [], n = L.length; let i = 0, m;
  while (i < n) {
    const ln = L[i];
    if (!ln.trim()) { i++; continue; }
    if (d > 16) { out.push({ t: 'p', src: L.slice(i).join('\n') }); break; }
    if ((m = fenceOpen(ln))) {
      const ind = m[1].length, ch = m[2][0], len = m[2].length, lang = m[3].trim().split(/\s+/)[0] || '', body = []; i++;
      while (i < n) { const c = RE_CLOSE.exec(L[i]); if (c && c[1][0] === ch && c[1].length >= len) break; const l = L[i]; let k = 0; while (k < ind && l[k] === ' ') k++; body.push(l.slice(k)); i++; }
      i++; out.push({ t: 'code', lang, text: body.join('\n') }); continue;
    }
    if ((m = RE_ATX.exec(sqz(ln)))) { out.push({ t: 'h', n: m[1].length, src: (m[2] || '').trim() }); i++; continue; }
    if (RE_HR.test(ln)) { out.push({ t: 'hr' }); i++; continue; }
    if (/^ {0,3}>/.test(ln)) {
      const q = [];
      while (i < n) { const l = L[i]; if (/^ {0,3}>/.test(l)) { q.push(l.replace(/^ {0,3}> ?/, '')); i++; } else if (l.trim() && q.length && q[q.length - 1].trim() && !blockStart(l)) { q.push(l); i++; } else break; }
      out.push({ t: 'bq', c: blocks(q, refs, d + 1) }); continue;
    }
    if ((m = RE_LIST.exec(ln))) {
      const ordered = /\d/.test(m[2][0]), delim = ordered ? m[2].slice(-1) : m[2], start = ordered ? parseInt(m[2], 10) : 1, items = []; let loose = false;
      const same = l => { const x = RE_LIST.exec(l); return x && !RE_HR.test(l) && /\d/.test(x[2][0]) === ordered && (ordered ? x[2].slice(-1) === delim : x[2] === delim) ? x : null; };
      let mm;
      while (i < n && (mm = same(L[i]))) {
        const w = mm[1].length + mm[2].length, sp = mm[3] ? mm[3].replace(/\t/g, '    ').length : 0; let content = mm[4] ?? '', off;
        if (!content.trim()) { off = w + 1; content = ''; } else if (sp >= 5) { off = w + 1; content = ' '.repeat(sp - 1) + content; } else off = w + sp;
        const item = [content]; i++;
        while (i < n) {
          const l = L[i];
          if (!l.trim()) { item.push(''); i++; continue; }
          let ind = 0; while (l[ind] === ' ') ind++;
          if (ind >= off) { item.push(l.slice(off)); i++; continue; }
          if (item[item.length - 1].trim() && !blockStart(l) && !RE_LIST.test(l)) { item.push(l.trim()); i++; continue; }
          break;
        }
        let tb = 0; while (item.length > 1 && !item[item.length - 1].trim()) { item.pop(); tb++; }
        if (tb && i < n && same(L[i])) loose = true;
        for (let k = 1; k < item.length - 1; k++) if (!item[k].trim() && item[k + 1].trim() && item[k + 1][0] !== ' ' && item[k - 1].trim() && item[k - 1][0] !== ' ') { loose = true; break; }
        let task = null; const tm = /^\[([ xX])\](?:[ \t]+|$)/.exec(item[0]);
        if (tm) { task = tm[1] !== ' '; item[0] = item[0].slice(tm[0].length); }
        items.push({ c: blocks(item, refs, d + 1), task });
      }
      out.push({ t: 'list', ordered, start, loose, items }); continue;
    }
    if (/^( {4}|\t)/.test(ln)) {
      const body = []; while (i < n && (L[i].startsWith('    ') || !L[i].trim())) { body.push(L[i].slice(4)); i++; }
      while (body.length && !body[body.length - 1].trim()) body.pop();
      out.push({ t: 'code', lang: '', text: body.join('\n') }); continue;
    }
    if (ln.includes('|') && i + 1 < n && L[i + 1].includes('-') && RE_TD.test(L[i + 1])) {
      const hd = splitRow(ln), al = splitRow(L[i + 1]);
      if (hd.length === al.length) {
        const aligns = al.map(c => c[0] === ':' && c[c.length - 1] === ':' ? 'center' : c[c.length - 1] === ':' ? 'right' : c[0] === ':' ? 'left' : '');
        const rows = []; i += 2;
        while (i < n && L[i].trim() && !blockStart(L[i])) { const r = splitRow(L[i]); while (r.length < hd.length) r.push(''); rows.push(r.slice(0, hd.length)); i++; }
        out.push({ t: 'table', al: aligns, head: hd, rows }); continue;
      }
    }
    const p = [ln]; i++; let setext = 0;
    while (i < n) {
      const l = L[i]; if (!l.trim()) break;
      const su = /^ {0,3}(=+|-+)[ \t]*$/.exec(l); if (su) { setext = su[1][0] === '=' ? 1 : 2; i++; break; }
      if (blockStart(l)) break; p.push(l); i++;
    }
    while (p.length && !setext && REFDEF.test(p[0].trim())) p.shift();
    if (!p.length) continue;
    const text = p.map(s => s.replace(/^[ \t]+/, '')).join('\n').replace(/[ \t]+$/, '');
    out.push(setext ? { t: 'h', n: setext, src: text, setext: true } : { t: 'p', src: text });
  }
  return out;
}

// ---------- syntax colouring (light) ----------
const KW = s => new Set(s.split(' '));
const CKW = 'if else for while do switch case break continue return goto typedef struct union enum static const volatile extern inline void int char short long float double signed unsigned sizeof class public private protected namespace using template typename new delete this try catch throw final override virtual interface implements extends import package func fn let mut pub impl trait match use mod var go defer chan select range type string bool true false null nullptr NULL async await abstract readonly';
const LANG = {
  js: { kw: KW('var let const function return if else for while do switch case break continue new delete typeof instanceof in of this class extends super import export from default async await yield try catch finally throw null undefined true false void static get set interface type enum implements public private protected readonly as'), lc: ['//'], bc: true, q: '"\'`' },
  json: { kw: KW('true false null'), q: '"' },
  py: { kw: KW('def class return if elif else for while in not and or is import from as with try except finally raise pass break continue lambda yield None True False global nonlocal async await assert del self'), lc: ['#'], q: '"\'' },
  c: { kw: KW(CKW), lc: ['//'], bc: true, q: '"\'' },
  html: { html: true, q: '"\'' },
  css: { kw: KW('important'), bc: true, q: '"\'', css: true },
  sh: { kw: KW('if then else elif fi for while do done case esac function in echo export local return exit cd ls cat grep sed awk set unset source sudo apt npm git'), lc: ['#'], q: '"\'' },
  yaml: { kw: KW('true false null yes no'), lc: ['#'], q: '"\'' }
};
const ALIAS = { javascript: 'js', mjs: 'js', cjs: 'js', jsx: 'js', ts: 'js', tsx: 'js', typescript: 'js', node: 'js', json: 'json', jsonc: 'json', json5: 'json', python: 'py', py: 'py', python3: 'py', c: 'c', h: 'c', cpp: 'c', 'c++': 'c', cc: 'c', hpp: 'c', cs: 'c', csharp: 'c', java: 'c', go: 'c', rust: 'c', rs: 'c', kotlin: 'c', swift: 'c', php: 'c', html: 'html', xml: 'html', svg: 'html', htm: 'html', css: 'css', scss: 'css', less: 'css', sh: 'sh', bash: 'sh', shell: 'sh', zsh: 'sh', console: 'sh', yaml: 'yaml', yml: 'yaml', toml: 'yaml', ini: 'yaml' };
const rxCache = new Map();
function lexer(key) {
  let r = rxCache.get(key); if (r) return r; const cf = LANG[key], parts = [];
  if (cf.html) parts.push('(<!--[\\s\\S]*?(?:-->|$))', '(<\\/?[A-Za-z][^<>"\']*(?:"[^"]*"|\'[^\']*\'|[^<>"\'])*>?)'); else {
    const cm = []; if (cf.lc) cm.push(...cf.lc.map(x => x.replace(/[/#]/g, '\\$&') + '[^\\n]*')); if (cf.bc) cm.push('\\/\\*[\\s\\S]*?(?:\\*\\/|$)');
    parts.push('(' + (cm.join('|') || '(?!)') + ')');
    parts.push('(' + cf.q.split('').map(q => q === '`' ? '`(?:\\\\[\\s\\S]|[^`\\\\])*`?' : q + '(?:\\\\.|[^' + q + '\\\\\\n])*' + q + '?').join('|') + ')');
  }
  parts.push(cf.html ? '(?!)' : cf.css ? '(#[\\da-fA-F]{3,8}\\b|-?\\d[\\d.]*[a-z%]*)' : '(\\b0x[\\da-fA-F]+\\b|\\b\\d[\\d_.]*(?:[eE][+-]?\\d+)?\\b)');
  parts.push(cf.css ? '(@?[A-Za-z_-][\\w-]*)' : cf.html ? '(?!)' : '([A-Za-z_$][\\w$]*)');
  r = new RegExp(parts.join('|'), 'g'); rxCache.set(key, r); return r;
}
function highlight(code, lang, parent) {
  const key = ALIAS[(lang || '').toLowerCase()];
  if (!key || code.length > 30000) { parent.textContent = code; return; }
  const cf = LANG[key], re = lexer(key); re.lastIndex = 0; let last = 0, m; const frag = document.createDocumentFragment();
  const put = (cls, t) => { const s = document.createElement('span'); s.className = cls; s.textContent = t; frag.append(s); };
  while ((m = re.exec(code))) {
    if (!m[0]) { re.lastIndex++; continue; }
    if (m.index > last) frag.append(code.slice(last, m.index));
    let cls = null;
    if (cf.html) cls = m[1] ? 'c' : 'k'; else if (m[1]) cls = 'c'; else if (m[2]) cls = 's'; else if (m[3]) cls = 'n'; else if (m[4]) cls = cf.css ? (m[4][0] === '@' ? 'k' : null) : cf.kw.has(m[4]) ? 'k' : null;
    if (cls) put('hl-' + cls, m[0]); else frag.append(m[0]);
    last = m.index + m[0].length;
  }
  if (last < code.length) frag.append(code.slice(last));
  parent.append(frag);
}

// ---------- DOM rendering ----------
// Entity table and pattern are shared with md-edit.mjs (its source <-> render mapping must agree with this).
const ent = decodeHtml;
const HTML_OK = new Set('kbd sub sup b i em strong u s del ins mark small code'.split(' '));
function linkKind(h) {
  h = h.replace(/[\u0000- \u007f-\u009f​]+/g, '');
  if (h[0] === '#') return 'hash';
  const m = /^([a-z][a-z0-9+.\-]*):/i.exec(h);
  if (m) return /^(https?|mailto|tel)$/i.test(m[1]) ? 'ext' : null;
  return null;
}
function placeholder(alt, why) { const s = document.createElement('span'); s.className = 'md-imgph'; s.textContent = alt || 'Image'; s.title = why; return s; }
const STORED = 'This picture is stored next to the file. Choose the folder to show it.';
function loadLocalImg(loc, ph, x, alt) {
  const r = loc.resolver;
  if (!r) { loc.pending.add(ph); ph._x = x; ph.onclick = () => loc.pick(); ph.style.cursor = 'pointer'; loc.unresolved(); return; }
  const it = r.find(x.src);
  if (!it) {
    ph.textContent = loc.picked ? 'This picture was not found in the folder.' : STORED; ph.title = alt || ''; loc.pending.add(ph); ph._x = x;
    if (!loc.picked) { ph.onclick = () => loc.pick(); ph.style.cursor = 'pointer'; loc.unresolved(); }
    return;
  }
  r.blobUrl(it).then(url => {
    if (!url || !ph.isConnected) return;
    const im = document.createElement('img'); im.alt = alt; im.decoding = 'async';
    if (x.title) im.title = x.title; if (/^\d{1,4}$/.test(x.w || '')) im.width = +x.w; if (/^\d{1,4}$/.test(x.h || '')) im.height = +x.h;
    im.addEventListener('error', () => { if (im.isConnected) im.replaceWith(placeholder(alt, 'This picture could not be loaded.')); });
    im.dataset.mdSrc = x.src; im.src = url; loc.pending.delete(ph); ph.replaceWith(x.crop ? cropped(im, x) : im);
  }, () => { if (ph.isConnected) ph.textContent = 'This picture could not be loaded.'; });
}
// A cropped picture (<span data-hmp-crop="l,t,r,b">): a box of the seen size that clips the whole picture, which is shifted by the cut parts.
function cropped(im, x) {
  const [l, t, r, b] = x.crop, wrap = document.createElement('span');
  wrap.dataset.mdCrop = x.crop.join(',');
  wrap.style.cssText = 'display:inline-block;overflow:hidden;vertical-align:bottom;max-width:100%';
  const fit = (sw, sh) => { const fw = sw / (1 - l - r), fh = sh / (1 - t - b); wrap.style.width = sw + 'px'; wrap.style.height = sh + 'px'; Object.assign(im.style, { width: fw + 'px', height: fh + 'px', maxWidth: 'none', display: 'block', margin: `${-t * fh}px 0 0 ${-l * fw}px` }); };
  if (x.sz) fit(x.sz[0], x.sz[1]); else im.addEventListener('load', () => { if (im.naturalWidth) fit(im.naturalWidth * (1 - l - r), im.naturalHeight * (1 - t - b)); });
  wrap.append(im); return wrap;
}
function renderImg(x, parent, cx) {
  const alt = plain(x.c || []), src = (x.src || '').trim();
  if (/^data:image\/(png|jpe?g|gif|webp|avif|bmp|svg\+xml)[;,]/i.test(src) || /^https:\/\//i.test(src)) {
    const im = document.createElement('img'); im.alt = alt; im.loading = 'lazy'; im.decoding = 'async'; im.referrerPolicy = 'no-referrer';
    if (x.title) im.title = x.title; if (/^\d{1,4}$/.test(x.w || '')) im.width = +x.w; if (/^\d{1,4}$/.test(x.h || '')) im.height = +x.h;
    // Loaded the plain way (no crossOrigin attribute). On a cross-origin isolated page the browser may refuse a host without CORP: say so, with the link.
    im.addEventListener('error', () => {
      if (!im.isConnected) return;
      if (self.crossOriginIsolated && /^https:/i.test(src)) {
        const s = document.createElement('span'); s.className = 'md-imgph'; s.append("This picture can't be shown here. (");
        const a = document.createElement('a'); a.href = src; a.target = '_blank'; a.rel = 'noopener noreferrer'; a.textContent = 'Open the link to see it.'; s.append(a, ')'); im.replaceWith(s);
      } else im.replaceWith(placeholder(alt, 'This picture could not be loaded.'));
    });
    im.dataset.mdSrc = src; im.src = src; parent.append(x.crop ? cropped(im, x) : im); // mdSrc: the address as written in the source (pic-scan/flow.mjs)
  } else if (cx?.local && isLocalRef(src)) { const ph = placeholder(alt, ''); ph.textContent = STORED; ph.title = alt; parent.append(ph); loadLocalImg(cx.local, ph, x, alt); }
  else parent.append(placeholder(alt, 'This picture cannot be shown here.'));
}
function renderInl(ns, parent, cx, d = 0) {
  if (d > 50) { parent.append(document.createTextNode(plainText(ns))); return; } // deep nesting: plain text
  for (const x of ns) {
    switch (x.t) {
      case 'x': parent.append(document.createTextNode(ent(x.v))); break;
      case 'sb': parent.append(document.createTextNode('\n')); break;
      case 'br': parent.append(document.createElement('br')); break;
      case 'code': { const e = document.createElement('code'); e.textContent = x.v; parent.append(e); break; }
      case 'em': case 'strong': case 'del': { const e = document.createElement(x.t); renderInl(x.c, e, cx, d + 1); parent.append(e); break; }
      case 'h': { const e = document.createElement(HTML_OK.has(x.tag) ? x.tag : 'span'); renderInl(x.c, e, cx, d + 1); parent.append(e); break; }
      case 'img': renderImg(x, parent, cx); break;
      case 'a': {
        const k = linkKind(ent(x.href)); const e = document.createElement(k ? 'a' : 'span');
        if (k === 'ext') { e.href = ent(x.href).trim(); e.target = '_blank'; e.rel = 'noopener noreferrer'; }
        else if (k === 'hash') { let s = ent(x.href).trim().slice(1); try { s = decodeURIComponent(s); } catch { } e.dataset.anchor = s.toLowerCase(); e.href = '#' + encodeURIComponent(s.toLowerCase()); }
        else if (cx.local && isLocalRef(ent(x.href))) { e.className = 'md-loc'; e.dataset.local = ent(x.href).trim(); e.title = 'Open this file'; e.tabIndex = 0; e.setAttribute('role', 'link'); }
        else { e.className = 'md-dead'; e.title = 'This link points to another file and cannot be opened from here.'; }
        if (x.title && k) e.title = ent(x.title);
        renderInl(x.c, e, cx, d + 1); parent.append(e); break;
      }
    }
  }
}
const mk = (t, c) => { const e = document.createElement(t); if (c) e.className = c; return e; };
function renderBlocks(ns, parent, cx, tight) {
  for (const b of ns) {
    switch (b.t) {
      case 'p': {
        const inner = cx.plain ? [{ t: 'x', v: b.src }] : inl(b.src, cx.refs);
        if (!inner.length || (inner.length === 1 && inner[0].t === 'x' && !inner[0].v.trim())) break;
        if (tight) { renderInl(inner, parent, cx); parent.append(document.createTextNode('\n')); } else { const p = mk('p'); renderInl(inner, p, cx); parent.append(p); }
        break;
      }
      case 'h': {
        const e = mk('h' + b.n), ns2 = cx.plain ? [{ t: 'x', v: b.src }] : inl(b.src, cx.refs); renderInl(ns2, e, cx);
        const slug = cx.slugFor(b, plain(ns2)); e.id = 'user-content-' + slug; e.dataset.slug = slug; cx.headEl?.(slug, e);
        parent.append(e); break;
      }
      case 'hr': parent.append(mk('hr')); break;
      case 'bq': { const e = mk('blockquote'); renderBlocks(b.c, e, cx); parent.append(e); break; }
      case 'code': {
        const pre = mk('pre'), code = mk('code'); if (b.lang) { code.className = 'language-' + b.lang.replace(/[^\w+#.-]/g, ''); pre.dataset.lang = b.lang.slice(0, 20); }
        highlight(b.text, b.lang, code); pre.append(code); parent.append(pre); break;
      }
      case 'list': {
        const e = mk(b.ordered ? 'ol' : 'ul'); if (b.ordered && b.start !== 1) e.start = b.start;
        for (const it of b.items) {
          const li = mk('li');
          if (it.task !== null) { li.className = 'md-task'; const cb = mk('input'); cb.type = 'checkbox'; cb.checked = it.task; cb.disabled = true; li.append(cb); }
          renderBlocks(it.c, li, cx, !b.loose);
          if (li.lastChild?.nodeType === 3 && li.lastChild.data === '\n') li.lastChild.remove();
          e.append(li);
        }
        parent.append(e); break;
      }
      case 'table': {
        const wrap = mk('div', 'md-tw'), t = mk('table'), th = mk('thead'), tb = mk('tbody');
        const row = (cells, tag, g) => { const tr = mk('tr'); cells.forEach((c, i) => { const td = mk(tag); if (b.al[i]) td.style.textAlign = b.al[i]; renderInl(cx.plain ? [{ t: 'x', v: c }] : inl(c, cx.refs), td, cx); tr.append(td); }); g.append(tr); };
        row(b.head, 'th', th); for (const r of b.rows) row(r, 'td', tb); t.append(th, tb); wrap.append(t); parent.append(wrap); break;
      }
    }
  }
}
function renderFM(text, parent) {
  const d = mk('details', 'md-fm'), s = mk('summary'), pre = mk('pre');
  s.textContent = 'Document information'; pre.textContent = text; d.append(s, pre); parent.append(d);
}
function toLines(text) { return text.split(/\r\n|\r|\n/).map(l => l.includes('\t') ? l.replace(/^[ \t]+/, m => m.replace(/\t/g, '    ')) : l); }

// ---------- byte scanner: splits the file into top-level blocks without decoding it ----------
class Scan {
  constructor(host) {
    this.h = host; this.fence = null; this.s = -1; this.last = 0; this.kind = 0; this.pb = false; this.lines = 0; this.fl = false;
    this.refs = new Map(); this.heads = []; this.used = new Map(); this.slugOf = new Map(); this.bySlug = new Map();
  }
  feed(buf, base, final, force) {
    let p = 0; const n = buf.length;
    while (p < n) {
      let e = buf.indexOf(10, p), next;
      if (e < 0) { if (!final && !force) break; e = n; next = n; } else next = e + 1;
      let le = e; if (le > p && buf[le - 1] === 13) le--;
      this.line(buf, p, le, base + p, base + le);
      p = next;
    }
    if (final) this.close();
    return p;
  }
  close() {
    if (this.s < 0) return;
    const len = this.last - this.s, h = this.h; let ht;
    if (this.kind === K_HEAD) ht = 54; else if (this.fl) ht = this.lines * 21 + 34; else ht = Math.max(this.lines, Math.ceil(len / 85)) * 25 + 16;
    h.starts.push(this.s); h.lens.push(len); h.kinds.push(this.kind); h.hts.push(ht); this.s = -1;
  }
  uniq(base) { const c = this.used.get(base); if (c === undefined) { this.used.set(base, 0); return base; } let k = c + 1, s; do { s = base + '-' + k++; } while (this.used.has(s)); this.used.set(base, k - 1); this.used.set(s, 0); return s; }
  line(buf, ls, le, as, ae) {
    let k = ls, ind = 0;
    for (; k < le; k++) { const c = buf[k]; if (c === 32) ind++; else if (c === 9) ind = (ind | 3) + 1; else break; }
    if (k >= le) { if (this.fence) { this.last = ae; this.lines++; } else if (this.s >= 0) this.pb = true; return; }
    const c = buf[k];
    if (this.fence) {
      this.last = ae; this.lines++;
      if (c === this.fence.c && (ind < 4 || this.kind === K_LIST)) { let r = k; while (r < le && buf[r] === c) r++; if (r - k >= this.fence.n) { let q = r; while (q < le && (buf[q] === 32 || buf[q] === 9)) q++; if (q >= le) this.fence = null; } }
      if (this.last - this.s > HARD) { this.fence = null; this.close(); }
      return;
    }
    let head = 0;
    if (c === 35 && ind < 4) { let r = k; while (r < le && buf[r] === 35) r++; if (r - k <= 6 && (r >= le || buf[r] === 32 || buf[r] === 9)) head = r - k; }
    let lm = false;
    if (c === 45 || c === 43 || c === 42) lm = k + 1 >= le || buf[k + 1] === 32 || buf[k + 1] === 9;
    else if (c >= 48 && c <= 57) { let r = k; while (r < le && r - k < 10 && buf[r] >= 48 && buf[r] <= 57) r++; lm = r - k < 10 && (buf[r] === 46 || buf[r] === 41) && (r + 1 >= le || buf[r + 1] === 32 || buf[r + 1] === 9); }
    if (this.s >= 0) {
      if (this.pb) { let cont = (this.kind === K_LIST && (ind >= 2 || lm)) || (this.kind === K_ICODE && ind >= 4); if (head) cont = false; if (!cont) this.close(); }
      if (head && this.s >= 0) this.close();
    }
    if (this.s < 0) { this.s = as; this.kind = head ? K_HEAD : lm ? K_LIST : ind >= 4 ? K_ICODE : K_OTHER; this.lines = 0; this.fl = false; }
    this.pb = false; this.last = ae; this.lines++;
    if (head) {
      if (this.heads.length < 5000) {
        const t = dec.decode(buf.subarray(k + head, Math.min(le, k + head + 2000))).replace(/^[ \t]+/, '').replace(/[ \t]+#+[ \t]*$/, '').trim(), pl = crude(t), slug = this.uniq(slugify(pl)), idx = this.h.starts.n;
        this.heads.push({ level: head, text: pl || '(untitled)', slug, block: idx }); this.slugOf.set(idx, slug); this.bySlug.set(slug, idx);
      }
      this.close(); return;
    }
    if ((c === 96 || c === 126) && (ind < 4 || this.kind === K_LIST)) {
      let r = k; while (r < le && buf[r] === c) r++;
      if (r - k >= 3) { let ok = true; if (c === 96) for (let q = r; q < le; q++) if (buf[q] === 96) { ok = false; break; } if (ok) { this.fence = { c, n: r - k }; this.fl = true; } }
    } else if (c === 91 && ind < 4 && le - k < 2000 && this.refs.size < 30000) addRef(this.refs, dec.decode(buf.subarray(k, le)));
    if (this.last - this.s > HARD) this.close();
  }
}

// ---------- styles ----------
const MD_CSS = `
.hmpmd-root{--bg:#0d1117;--fg:#e6edf3;--mut:#9198a1;--bd:#30363d;--code:#161b22;--link:#58a6ff;--kw:#ff7b72;--str:#a5d6ff;--num:#79c0ff;--cm:#8b949e;--bar:#1b2129;height:100%;display:flex;flex-direction:column;position:relative;background:var(--bg);color:var(--fg);font:14px system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
.hmpmd-root.light{--bg:#fff;--fg:#1f2328;--mut:#59636e;--bd:#d1d9e0;--code:#f6f8fa;--link:#0969da;--kw:#cf222e;--str:#0a3069;--num:#0550ae;--cm:#59636e;--bar:#eef1f4}
.hmpmd-bar{display:flex;gap:8px;align-items:center;padding:5px 10px;background:var(--bar);border-bottom:1px solid var(--bd);flex:none}
.hmpmd-bar button{font:inherit;padding:3px 10px;border:1px solid var(--bd);border-radius:6px;background:var(--bg);color:var(--fg);cursor:pointer}
.hmpmd-bar button:hover{border-color:var(--link)}
.hmpmd-st{color:var(--mut);margin-left:auto;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}
.hmpmd-scroll{flex:1;min-height:0;overflow:auto;overflow-anchor:none;position:relative}
.hmpmd-src{flex:1;min-height:0;position:relative}
.hmpmd-body{box-sizing:border-box;max-width:860px;margin:0 auto;padding:24px 20px 80px;font-size:16px;line-height:1.6;overflow-wrap:anywhere;word-wrap:break-word}
.hmpmd-body>*:first-child{margin-top:0}
.hmpmd-body h1,.hmpmd-body h2,.hmpmd-body h3,.hmpmd-body h4,.hmpmd-body h5,.hmpmd-body h6{font-weight:600;line-height:1.25;margin:24px 0 16px}
.hmpmd-body h1{font-size:2em;padding-bottom:.3em;border-bottom:1px solid var(--bd)}
.hmpmd-body h2{font-size:1.5em;padding-bottom:.3em;border-bottom:1px solid var(--bd)}
.hmpmd-body h3{font-size:1.25em}.hmpmd-body h4{font-size:1em}.hmpmd-body h5{font-size:.875em}.hmpmd-body h6{font-size:.85em;color:var(--mut)}
.hmpmd-body p,.hmpmd-body ul,.hmpmd-body ol,.hmpmd-body blockquote,.hmpmd-body pre,.hmpmd-body .md-tw,.hmpmd-body details{margin:0 0 16px}
.hmpmd-body ul,.hmpmd-body ol{padding-left:2em}.hmpmd-body li ul,.hmpmd-body li ol{margin:0}.hmpmd-body li>p{margin:0 0 8px}
.hmpmd-body li.md-task{list-style:none;margin-left:-1.4em}.hmpmd-body li.md-task>input{margin:0 .5em 0 0;vertical-align:middle}
.hmpmd-body blockquote{padding:0 1em;color:var(--mut);border-left:.25em solid var(--bd)}
.hmpmd-body hr{height:.25em;padding:0;margin:24px 0;background:var(--bd);border:0}
.hmpmd-body a{color:var(--link);text-decoration:none}.hmpmd-body a:hover{text-decoration:underline}
.hmpmd-body .md-loc{color:var(--link);cursor:pointer;text-decoration:underline}
.hmpmd-body .md-dead{color:var(--link);opacity:.75;cursor:default}
.hmpmd-body code{font:85% ui-monospace,SFMono-Regular,Consolas,"Liberation Mono",monospace;background:rgba(128,138,150,.22);padding:.2em .4em;border-radius:6px}
.hmpmd-body pre{background:var(--code);border-radius:6px;padding:16px;overflow:auto;line-height:1.45;border:1px solid var(--bd)}
.hmpmd-body pre code{background:none;padding:0;font-size:85%;white-space:pre;overflow-wrap:normal}
.hmpmd-body .md-tw{overflow-x:auto;max-width:100%}
.hmpmd-body table{border-collapse:collapse;width:max-content;max-width:none}
.hmpmd-body th,.hmpmd-body td{padding:6px 13px;border:1px solid var(--bd)}.hmpmd-body th{font-weight:600}.hmpmd-body tbody tr:nth-child(even){background:rgba(128,138,150,.1)}
.hmpmd-body img{max-width:100%}
.hmpmd-body .md-imgph{display:inline-block;padding:4px 10px;border:1px dashed var(--bd);border-radius:6px;color:var(--mut);font-size:.9em}
.hmpmd-body .md-fm{background:var(--code);border:1px solid var(--bd);border-radius:6px;padding:6px 12px;font-size:.85em;color:var(--mut)}.hmpmd-body .md-fm pre{margin:8px 0 0;border:0;padding:0;background:none}
.hmpmd-body kbd{font:85% ui-monospace,Consolas,monospace;border:1px solid var(--bd);border-bottom-width:2px;border-radius:5px;padding:1px 5px}
.hmpmd-body .hl-k{color:var(--kw)}.hmpmd-body .hl-s{color:var(--str)}.hmpmd-body .hl-n{color:var(--num)}.hmpmd-body .hl-c{color:var(--cm);font-style:italic}
.hmpmd-body .md-blk{display:flow-root}
.hmpmd-body .md-b{display:contents}.hmpmd-body>.md-b:first-child>*:first-child{margin-top:0}
.hmpmd-body[contenteditable=true]{outline:none;caret-color:var(--link)}.hmpmd-body .md-ph{margin:0 0 16px;min-height:1.6em}
.hmpmd-msg{padding:40px 20px;text-align:center;color:var(--mut);font-size:16px}
.hmpmd-toc{position:absolute;top:42px;right:12px;width:min(320px,calc(100% - 24px));max-height:70%;overflow:auto;background:var(--bar);border:1px solid var(--bd);border-radius:8px;padding:6px;z-index:5;box-shadow:0 6px 24px rgba(0,0,0,.4)}
.hmpmd-toc[hidden]{display:none}
.hmpmd-toc a{display:block;padding:3px 8px;border-radius:4px;color:var(--fg);text-decoration:none;cursor:pointer;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.hmpmd-toc a:hover{background:rgba(128,138,150,.25)}
.hmpmd-toc .e{padding:6px 8px;color:var(--mut)}
@media (max-width:600px){.hmpmd-body{padding:16px 12px 60px}.hmpmd-bar{gap:5px;padding:4px 6px}.hmpmd-bar button{padding:3px 7px}}
`;

function bright(el) {
  for (let e = el; e; e = e.parentElement) {
    const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?/.exec(getComputedStyle(e).backgroundColor || '');
    if (m && (m[4] === undefined || +m[4] > 0.5)) return (0.2126 * m[1] + 0.7152 * m[2] + 0.0722 * m[3]) / 255 > 0.6;
  }
  return false;
}
async function readAll(file) {
  // Returns the file as UTF-8 bytes (re-encoded when the source is UTF-16 or a legacy code page) and the BOM length.
  const head = new Uint8Array(await file.slice(0, 65536).arrayBuffer());
  const enc = await detectEncoding(file);
  if (enc === 'utf-8') return { bom: head[0] === 0xef && head[1] === 0xbb && head[2] === 0xbf ? 3 : 0, mem: null };
  if (file.size > 32 * 1048576) throw Object.assign(new Error('encoding'), { fallback: true });
  const raw = await file.arrayBuffer(); let text;
  text = new TextDecoder(enc).decode(raw);
  return { bom: 0, mem: new TextEncoder().encode(text.replace(/^﻿/, '')) };
}

async function mountInner(file, container, signal) {
  signal?.throwIfAborted();
  const root = mk('section', 'hmpmd-root'), style = mk('style'), bar = mk('div', 'hmpmd-bar'), scroller = mk('div', 'hmpmd-scroll'), body = mk('article', 'hmpmd-body'), toc = mk('div', 'hmpmd-toc');
  style.textContent = MD_CSS; toc.hidden = true; toc.setAttribute('role', 'navigation'); toc.setAttribute('aria-label', 'Outline');
  const bOut = mk('button'), bSrc = mk('button'), st = mk('span', 'hmpmd-st');
  bOut.textContent = 'Outline'; bSrc.textContent = 'View source'; bOut.setAttribute('aria-expanded', 'false'); bar.append(bOut, bSrc, st);
  scroller.append(body); root.append(style, bar, scroller, toc); container.append(root);
  if (bright(container)) root.classList.add('light');
  const outline = [];
  let closed = false, srcAC = null, srcHost = null, srcCleanup = null, timer = 0;
  const live = () => !closed && !signal?.aborted;
  const msg = t => { body.replaceChildren(); const d = mk('div', 'hmpmd-msg'); d.textContent = t; body.append(d); };
  const cleanup = () => {
    if (closed) return; closed = true; clearTimeout(timer); signal?.removeEventListener('abort', cleanup);
    try { local.dispose(); } catch { } try { srcAC?.abort(); } catch { } try { srcCleanup?.(); } catch { } srcCleanup = null; root.remove(); body.replaceChildren(); outline.length = 0;
  };
  const local = createLocalContext(file, { insert: el => root.insertBefore(el, scroller) }); local.pending = new Set();
  local.onChange(() => { for (const ph of [...local.pending]) { local.pending.delete(ph); if (ph.isConnected) loadLocalImg(local, ph, ph._x, ph.title); } });
  signal?.addEventListener('abort', cleanup, { once: true });
  const size = file.size;
  if (!size) { msg('This Markdown file is empty.'); st.textContent = '0 bytes'; bOut.disabled = true; return cleanup; }

  // --- source toggle (plain text view of the same file) ---
  bSrc.onclick = async () => {
    if (!srcHost) {
      toc.hidden = true; scroller.hidden = true; bOut.disabled = true; bSrc.textContent = 'Rendered';
      srcHost = mk('div', 'hmpmd-src'); root.insertBefore(srcHost, toc); srcAC = new AbortController();
      try {
        const stem = file.name.replace(/\.[^.\\/]+$/, '') || file.name, plainFile = new File([file], stem + '.txt', { type: 'text/plain', lastModified: file.lastModified });
        const m = await import('./office-region/mount-text-region.mjs?v=cf8711b3'); const c = await m.mountTextRegion(plainFile, srcHost, { signal: srcAC.signal });
        if (!live() || !srcHost) { c?.(); return; } srcCleanup = c;
      } catch (e) { if (srcHost) { srcHost.textContent = 'The plain text view could not be opened.'; } }
    } else {
      srcAC?.abort(); try { srcCleanup?.(); } catch { } srcCleanup = null; srcAC = null; srcHost.remove(); srcHost = null;
      scroller.hidden = false; bOut.disabled = false; bSrc.textContent = 'View source';
    }
  };

  // --- source access ---
  const { bom, mem } = await readAll(file);
  signal?.throwIfAborted();
  const total = mem ? mem.length : size, windowed = total > BIG;
  const readRange = async (a, b) => mem ? mem.subarray(a, b) : new Uint8Array(await file.slice(a, b).arrayBuffer());
  const host = { starts: new Col(Float64Array), lens: new Col(Uint32Array), kinds: new Col(Uint8Array), hts: new Col(Float32Array) };
  const scan = new Scan(host);
  // YAML front matter
  let scanFrom = bom;
  {
    const head = await readRange(0, Math.min(total, 65536)), txt = dec.decode(head), m = /^﻿?---[ \t]*\r?\n([\s\S]*?)\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/.exec(txt);
    if (m && m[0].length < 60000) { const bytes = new TextEncoder().encode(m[0]).length; host.starts.push(bom); host.lens.push(bytes); host.kinds.push(K_FM); host.hts.push(60); scanFrom = bom + bytes; }
  }
  const slugExtra = new Map(); let sx = 0;
  const cx = {
    refs: scan.refs, plain: false, headEl: null, local,
    slugFor(b, text) { if (b.setext) { const key = cx.cur + ':' + (cx.sn++); let s = slugExtra.get(key); if (!s) { s = scan.uniq(slugify(text)); slugExtra.set(key, s); outline.push({ level: b.n, text: text || '(untitled)', slug: s, block: cx.cur }); scan.bySlug.set(s, cx.cur); sx++; } return s; } return scan.slugOf.get(cx.cur) || slugify(text); },
    cur: 0, sn: 0
  };
  const renderBlock = (i, text, parent) => {
    cx.cur = i; cx.sn = 0; const kind = host.kinds.a[i];
    if (kind === K_FM) { renderFM(text.replace(/^﻿?---[ \t]*\r?\n/, '').replace(/\r?\n(?:---|\.\.\.)[ \t]*$/, ''), parent); return; }
    cx.plain = text.length > PLAIN_LIMIT;
    const tmp = document.createDocumentFragment(); // a failed block adds nothing half-rendered
    try { renderBlocks(blocks(toLines(text), scan.refs, 0), tmp, cx, false); }
    catch (error) { console.warn('[HMP] markdown block shown as plain text', error); const p = mk('p'); p.textContent = text; tmp.replaceChildren(p); }
    parent.append(tmp);
  };
  let edit = null; // live editing (md-edit.mjs): edited block texts replace the original bytes of that block
  const bytesOf = (i, buf, base) => { const t = edit?.text(i); if (t !== undefined) return t; const s = host.starts.a[i] - base; return dec.decode(buf.subarray(s, s + host.lens.a[i])); };
  const editApi = body.hmpMdEdit = { body, scroller, file, bom, utf8: !mem, starts: host.starts, lens: host.lens, kinds: host.kinds, windowed: total > BIG, get jumpBlock() { return jumpBlock; }, attach(e) { edit = e; }, render(i, w, text) { w.replaceChildren(); w._src = text; renderBlock(i, text, w); edit?.post(w, i, text); } };
  const mkBlk = (i, text, cls) => { const w = mk('div', cls); w.dataset.blk = i; w._src = text; renderBlock(i, text, w); edit?.post(w, i, text); return w; };

  // --- outline ---
  const tocEntries = () => { const a = scan.heads.concat(outline); a.sort((x, y) => x.block - y.block); return a; };
  const buildToc = () => {
    toc.replaceChildren(); const list = tocEntries();
    if (!list.length) { const e = mk('div', 'e'); e.textContent = 'This document has no headings.'; toc.append(e); return; }
    const min = Math.min(...list.map(x => x.level)), f = document.createDocumentFragment();
    for (const h of list.slice(0, 5000)) { const a = mk('a'); a.textContent = h.text; a.style.paddingLeft = (8 + (h.level - min) * 14) + 'px'; a.title = h.text; a.dataset.slug = h.slug; a.dataset.block = h.block; a.setAttribute('role', 'link'); a.tabIndex = 0; f.append(a); }
    toc.append(f);
  };
  bOut.onclick = () => { toc.hidden = !toc.hidden; bOut.setAttribute('aria-expanded', String(!toc.hidden)); if (!toc.hidden) buildToc(); };
  const jump = (slug, block) => {
    if (block == null) block = scan.bySlug.get(slug);
    if (windowed) { if (block != null) jumpBlock(block); return; }
    renderUntil(block ?? Infinity);
    const el = body.querySelector('[data-slug="' + CSS.escape(slug) + '"]'); if (el) scroller.scrollTop = Math.max(0, scroller.scrollTop + el.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 12);
  };
  toc.addEventListener('click', e => { const a = e.target.closest('a'); if (!a) return; e.preventDefault(); jump(a.dataset.slug, +a.dataset.block); if (innerWidth < 700 || root.clientWidth < 700) { toc.hidden = true; bOut.setAttribute('aria-expanded', 'false'); } });
  toc.addEventListener('keydown', e => { if (e.key === 'Enter') e.target.click?.(); if (e.key === 'Escape') bOut.click(); });
  body.addEventListener('click', e => {
    const a = e.target.closest?.('a'); if (!a) return;
    if (a.dataset.anchor !== undefined) { e.preventDefault(); jump(a.dataset.anchor); }
  });
  const note = t => { setStatus(t); setTimeout(() => { if (live() && st.textContent === t) setStatus(statusKeep); }, 4000); };
  let statusKeep = '';
  const openLocal = async a => {
    const ref = a.dataset.local; statusKeep = st.textContent;
    if (!local.resolver && !(await local.pick())) return;
    const it = local.resolver?.find(ref);
    if (!it) { note('That file was not found in the folder.'); return; }
    if (!(await local.openLinked(it))) note('That file could not be opened from here.');
  };
  body.addEventListener('click', e => { const a = e.target.closest?.('[data-local]'); if (a) { e.preventDefault(); void openLocal(a); } });
  body.addEventListener('keydown', e => { if (e.key === 'Enter') { const a = e.target.closest?.('[data-local]'); if (a) { e.preventDefault(); void openLocal(a); } } });

  const MB = n => n < 1048576 ? Math.max(1, Math.round(n / 1024)) + ' KB' : (n / 1048576).toFixed(n < 1048576 * 10 ? 1 : 0) + ' MB';
  const setStatus = t => { st.textContent = t; };

  // ================= small files: progressive rendering =================
  let renderUntil = () => { }, jumpBlock = () => { };
  if (!windowed) {
    const buf = mem ?? new Uint8Array(await file.arrayBuffer());
    signal?.throwIfAborted();
    scan.feed(buf.subarray(scanFrom), scanFrom, true, true);
    const nb = host.starts.n; let next = 0;
    const step = (limit) => {
      const t0 = performance.now(); const frag = document.createDocumentFragment(); let c = 0;
      while (next < nb && next < limit && c < 500 && (limit !== Infinity || c < 20 || performance.now() - t0 < 12)) { frag.append(mkBlk(next, bytesOf(next, buf, 0), 'md-b')); next++; c++; }
      body.append(frag);
    };
    renderUntil = i => { while (next <= i && next < nb) step(i + 1); if (next >= nb) done(); };
    const done = () => { setStatus(MB(total) + ' · ' + nb + ' blocks'); };
    const loop = () => {
      if (!live()) return;
      if (next >= nb) { done(); return; }
      step(Infinity); setStatus('Rendering… ' + Math.round(next / nb * 100) + '%');
      if (next < nb) timer = setTimeout(loop, 0); else done();
    };
    if (!nb) { msg('This Markdown file has no readable text.'); return cleanup; }
    setStatus('Rendering…'); loop();
    body.hmpMdStats = () => ({ blocks: nb, rendered: next });
    return cleanup;
  }

  // ================= big files: block index + windowed rendering =================
  let top = new Float64Array(1024), dirty = true, first = -1, last = -1, tok = 0, scanned = scanFrom, scanning = true, pending = 0;
  const hts = () => host.hts.a;
  const tops = () => {
    if (!dirty) return top; const n = host.starts.n;
    if (top.length < n + 1) top = new Float64Array(Math.max(n + 1, top.length * 2));
    const h = hts(); let acc = 0; for (let i = 0; i < n; i++) { top[i] = acc; acc += h[i]; } top[n] = acc; dirty = false; return top;
  };
  const upper = (t, n, v) => { let lo = 0, hi = n; while (lo < hi) { const m = (lo + hi) >> 1; if (t[m] <= v) lo = m + 1; else hi = m; } return lo; };
  const padBottom = () => { const t = tops(), n = host.starts.n; body.style.paddingBottom = (first < 0 ? 80 : Math.max(0, t[n] - t[last + 1]) + 80) + 'px'; };
  async function renderWindow(a, b, target) {
    const my = ++tok, n = host.starts.n; if (!n) return;
    a = Math.max(0, a); b = Math.min(n - 1, b);
    const t0 = tops(); const st0 = scroller.scrollTop; let anchor = upper(t0, n, st0) - 1; if (anchor < 0) anchor = 0; if (anchor >= n) anchor = n - 1;
    const off = t0[anchor] - st0;
    const s0 = host.starts.a[a], e0 = host.starts.a[b] + host.lens.a[b];
    const buf = await readRange(s0, e0); if (my !== tok || !live()) return;
    const frag = document.createDocumentFragment(), els = [];
    for (let i = a; i <= b; i++) { const w = mkBlk(i, bytesOf(i, buf, s0), 'md-blk'); frag.append(w); els.push(w); }
    body.replaceChildren(frag); first = a; last = b;
    const h = hts(); let changed = false; for (let i = 0; i < els.length; i++) { const hh = els[i].offsetHeight; if (hh > 0 && Math.abs(h[a + i] - hh) > 0.5) { h[a + i] = hh; changed = true; } }
    if (changed) dirty = true;
    const t = tops(); body.style.paddingTop = t[a] + 'px'; padBottom();
    if (target != null) scroller.scrollTop = t[target]; else scroller.scrollTop = t[Math.max(a, Math.min(anchor, b))] - off;
    pending = 0; stat();
  }
  function ensure(target) {
    const n = host.starts.n; if (!n || !live()) return;
    const t = tops(), st0 = scroller.scrollTop, vh = scroller.clientHeight || 600;
    let i0 = upper(t, n, st0) - 1, i1 = upper(t, n, st0 + vh) - 1; i0 = Math.max(0, Math.min(n - 1, i0)); i1 = Math.max(i0, Math.min(n - 1, i1));
    if (target != null) { i0 = target; i1 = Math.min(n - 1, upper(t, n, t[target] + vh) - 1); }
    else if (first >= 0 && first <= i0 && last >= i1 && (first <= i0 - 10 || first === 0) && (last >= i1 + 10 || last === n - 1)) return;
    let a = Math.max(0, i0 - 30), b = Math.min(n - 1, i1 + 30);
    while (b > i1 && host.starts.a[b] + host.lens.a[b] - host.starts.a[a] > 1500000) b--;
    while (a < i0 && host.starts.a[b] + host.lens.a[b] - host.starts.a[a] > 1500000) a++;
    void renderWindow(a, b, target).catch(e => { if (live()) console.error('[HMP] markdown window failed', e); });
  }
  jumpBlock = i => { const n = host.starts.n; if (i < 0 || i >= n) return; const t = tops(); const bot = Math.min(n - 1, upper(t, n, t[i] + (scroller.clientHeight || 600)) - 1); void renderWindow(Math.max(0, i - 5), Math.min(n - 1, Math.max(i, bot) + 30), i); };
  editApi.relayout = (i, w) => { const hh = w.offsetHeight, h = hts(); if (hh > 0 && Math.abs(h[i] - hh) > 0.5) { h[i] = hh; dirty = true; padBottom(); } };
  let raf = 0; scroller.addEventListener('scroll', () => { if (raf) return; raf = requestAnimationFrame(() => { raf = 0; ensure(); }); }, { passive: true });
  const stat = () => setStatus(MB(total) + (scanning ? ' · indexing ' + Math.round(scanned / total * 100) + '%' : ' · ' + host.starts.n + ' blocks'));
  // first chunk: scan and show the first screen immediately
  const yieldTo = () => new Promise(r => { timer = setTimeout(r, 0); });
  let firstDone = false;
  while (scanned < total && live()) {
    const end = Math.min(total, scanned + (firstDone ? CHUNK : 512 * 1024)), buf = await readRange(scanned, end), fin = end >= total;
    let used = scan.feed(buf, scanned, fin, false); if (!used && !fin) used = scan.feed(buf, scanned, false, true); if (!used) used = buf.length;
    scanned += used; dirty = true;
    if (!firstDone && host.starts.n) { firstDone = true; await renderWindow(0, Math.min(host.starts.n - 1, 60)); if (!live()) return cleanup; }
    else if (firstDone) { padBottom(); }
    stat(); if (firstDone) ensure(); await yieldTo();
  }
  scanning = false; scan.close(); dirty = true; if (live()) { padBottom(); stat(); }
  if (!host.starts.n && live()) msg('This Markdown file has no readable text.');
  body.hmpMdStats = () => ({ blocks: host.starts.n, first, last, scanned, windowed: true });
  return cleanup;
}

export async function mountMdReader(file, container, { signal } = {}) {
  try { return await mountInner(file, container, signal); }
  catch (e) {
    for (const r of container.querySelectorAll(':scope > .hmpmd-root')) r.remove();
    if (e?.name === 'AbortError' || signal?.aborted) throw e;
    console.warn('[HMP] Markdown reader unavailable, showing plain text', e);
    const stem = file.name.replace(/\.[^.\\/]+$/, '') || file.name;
    const m = await import('./office-region/mount-text-region.mjs?v=cf8711b3');
    return m.mountTextRegion(new File([file], stem + '.txt', { type: 'text/plain' }), container, { signal });
  }
}
