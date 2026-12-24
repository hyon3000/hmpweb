// HMP PDF "keep the original" page path (MIT, HMP-written from ISO 32000-1 text/font chapters). When a PDF is rebuilt, pages that can be
// read with pdf-objs.mjs keep their ORIGINAL content stream (only edited/removed text operators are rewritten) and their ORIGINAL resource
// graph (font programs, encodings, widths, ToUnicode, images, shadings ... copied object-for-object with new numbers, stream bytes
// untouched). New letters are encoded with the original font when its subset has them; others use a fallback font (see pdf-rebuild.mjs).
// Anything that cannot be proven safe returns null and the caller uses the old "re-typeset" path for that page only.
import { Name, Ref, Str, Stream, Op, Lexer, parseValue } from './pdf-objs.mjs?v=d7a6faf0';
import { runPieces, hasFmt, lineRects, coreName, familyOfName, isCjkName, FMT_NOTES } from './pdf-fmt.mjs?v=16524b50';
import { pdfNum, latin1 } from './pdf-writer.mjs?v=ead3f090';
import { stdWidth, stdFontName, winAnsi } from './std-metrics.mjs';

const STD14 = new Set(['Helvetica', 'Helvetica-Bold', 'Helvetica-Oblique', 'Helvetica-BoldOblique', 'Times-Roman', 'Times-Bold', 'Times-Italic', 'Times-BoldItalic', 'Courier', 'Courier-Bold', 'Courier-Oblique', 'Courier-BoldOblique']);
const ASCII_NAMES = 'space exclam quotedbl numbersign dollar percent ampersand quotesingle parenleft parenright asterisk plus comma hyphen period slash zero one two three four five six seven eight nine colon semicolon less equal greater question at'.split(' ');
const NAME2U = new Map(); ASCII_NAMES.forEach((n, i) => NAME2U.set(n, 32 + i));
for (let i = 0; i < 26; i++) { NAME2U.set(String.fromCharCode(65 + i), 65 + i); NAME2U.set(String.fromCharCode(97 + i), 97 + i); }
'bracketleft backslash bracketright asciicircum underscore grave'.split(' ').forEach((n, i) => NAME2U.set(n, 91 + i));
'braceleft bar braceright asciitilde'.split(' ').forEach((n, i) => NAME2U.set(n, 123 + i));
for (const [n, u] of Object.entries({ bullet: 0x2022, endash: 0x2013, emdash: 0x2014, quoteleft: 0x2018, quoteright: 0x2019, quotedblleft: 0x201c, quotedblright: 0x201d, ellipsis: 0x2026, fi: 0xfb01, fl: 0xfb02, minus: 0x2212, nbspace: 0xa0, Euro: 0x20ac, degree: 0xb0, copyright: 0xa9, registered: 0xae, section: 0xa7, multiply: 0xd7, divide: 0xf7, periodcentered: 0xb7, sterling: 0xa3, yen: 0xa5, cent: 0xa2 })) NAME2U.set(n, u);
const glyphNameToUni = (n) => { if (NAME2U.has(n)) return NAME2U.get(n); let m = /^uni([0-9A-Fa-f]{4})$/.exec(n) || /^u([0-9A-Fa-f]{4,6})$/.exec(n); return m ? parseInt(m[1], 16) : -1; };
const u16 = (b, o) => (b[o] << 8) | b[o + 1];
const utf16 = (b) => { let s = ''; for (let i = 0; i + 1 < b.length; i += 2) s += String.fromCharCode(u16(b, i)); return s; };

async function parseToUnicode(doc, st) {
  const map = new Map(); // code -> string
  const data = await doc.decode(st), lx = new Lexer(data, 0), toInt = (b) => { let v = 0; for (const c of b) v = v * 256 + c; return v; };
  for (;;) {
    const t = lx.next(); if (t === undefined) break;
    if (t instanceof Op && t.o === 'beginbfchar') { for (;;) { const a = lx.next(); if (!(a instanceof Str)) break; const b = lx.next(); if (b instanceof Str) map.set(toInt(a.b), utf16(b.b)); } }
    else if (t instanceof Op && t.o === 'beginbfrange') {
      for (;;) {
        const a = lx.next(); if (!(a instanceof Str)) break; const b = lx.next(); const c = lx.next();
        const lo = toInt(a.b), hi = toInt(b.b); if (hi - lo > 65535) continue;
        if (c instanceof Str) { const base = utf16(c.b); for (let k = 0; k <= hi - lo; k++) { const ch = base.charCodeAt(base.length - 1) + k; map.set(lo + k, base.slice(0, -1) + String.fromCharCode(ch)); } }
        else if (c instanceof Op && c.o === '[') { let k = 0; for (;;) { const e = lx.next(); if (!(e instanceof Str)) break; map.set(lo + k++, utf16(e.b)); } }
      }
    }
  }
  return map;
}
function glyfNonEmpty(fb, gid) { // TrueType: is glyph `gid` non-empty? (null when the tables cannot be read)
  try {
    const dv = new DataView(fb.buffer, fb.byteOffset, fb.byteLength), nt = dv.getUint16(4), T = {};
    for (let i = 0; i < nt; i++) { const o = 12 + 16 * i; T[String.fromCharCode(...fb.subarray(o, o + 4))] = { off: dv.getUint32(o + 8), len: dv.getUint32(o + 12) }; }
    if (!T.loca || !T.head || !T.maxp) return null;
    const fmt = dv.getInt16(T.head.off + 50), ng = dv.getUint16(T.maxp.off + 4); if (gid >= ng) return false;
    const off = (g) => fmt ? dv.getUint32(T.loca.off + 4 * g) : dv.getUint16(T.loca.off + 2 * g) * 2;
    return off(gid + 1) > off(gid);
  } catch { return null; }
}

/** Font facts needed to read, measure and re-encode text. Never throws; `info.ok` tells whether the font could be understood. */
export async function fontInfo(doc, ref) {
  const d = doc.resolve(ref); const info = { ref, dict: d, ok: false, kind: 'opaque', base: '', embedded: false, width: () => null, codes: () => null, inv: new Map(), uni: new Map(), canEdit: false };
  try {
    if (!d || typeof d !== 'object') return info;
    const sub = doc.resolve(d.Subtype)?.n; info.base = doc.resolve(d.BaseFont)?.n || ''; info.sub = sub;
    const tu = doc.resolve(d.ToUnicode); if (tu instanceof Stream) { try { info.uni = await parseToUnicode(doc, tu); } catch { /* optional */ } }
    if (sub === 'Type0') {
      const enc = doc.resolve(d.Encoding); const encName = enc instanceof Name ? enc.n : '';
      const df = doc.resolve(doc.resolve(d.DescendantFonts)?.[0]); if (!df) return info;
      info.kind = 'cid'; info.cidSub = doc.resolve(df.Subtype)?.n;
      const desc = doc.resolve(df.FontDescriptor); info.embedded = !!(desc && (desc.FontFile2 || desc.FontFile3 || desc.FontFile));
      const dw = doc.resolve(df.DW) ?? 1000, W = new Map(), wa = doc.resolve(df.W);
      if (Array.isArray(wa)) for (let i = 0; i < wa.length;) { const c = doc.resolve(wa[i]), n = doc.resolve(wa[i + 1]); if (Array.isArray(n)) { n.forEach((x, k) => W.set(c + k, doc.resolve(x))); i += 2; } else { const w = doc.resolve(wa[i + 2]); if (n - c < 70000) for (let k = c; k <= n; k++) W.set(k, w); i += 3; } }
      const identity = encName === 'Identity-H';
      if (identity) { info.width = (c) => W.get(c) ?? dw; info.codes = (b) => { const o = []; for (let i = 0; i + 1 < b.length; i += 2) o.push({ code: u16(b, i), n: 2 }); return o; }; info.bytes = (c) => [c >> 8, c & 255]; }
      else return info; // other CMaps: widths/lengths unknown here -> keep the original operators, never edit
      let ff = null, c2g = null;
      if (info.cidSub === 'CIDFontType2' && desc?.FontFile2) { const s = doc.resolve(desc.FontFile2); if (s instanceof Stream) { try { ff = await doc.decode(s); } catch { ff = null; } } const m = doc.resolve(df.CIDToGIDMap); if (m instanceof Stream) { try { c2g = await doc.decode(m); } catch { c2g = null; } } }
      info.hasGlyph = (cid) => { if (ff) { const gid = c2g ? u16(c2g, 2 * cid) : cid; const r = glyfNonEmpty(ff, gid); if (r === false) return false; } return W.has(cid) || info.embedded === false; };
      for (const [code, s] of info.uni) { const cp = s.codePointAt(0); if (s.length === (cp > 0xffff ? 2 : 1) && !info.inv.has(cp)) info.inv.set(cp, code); }
      info.ok = true; info.canEdit = info.inv.size > 0 && info.embedded; info.fixedWidthEncodeOnly = false;
      return info;
    }
    if (sub === 'Type1' || sub === 'TrueType' || sub === 'MMType1' || sub === 'Type3') {
      info.kind = sub === 'Type3' ? 'type3' : 'simple';
      const desc = doc.resolve(d.FontDescriptor); info.embedded = !!(desc && (desc.FontFile || desc.FontFile2 || desc.FontFile3));
      const first = doc.resolve(d.FirstChar), wa = doc.resolve(d.Widths), miss = doc.resolve(desc?.MissingWidth) ?? 0;
      const fm0 = sub === 'Type3' ? (doc.resolve(d.FontMatrix)?.[0] ?? 0.001) : 0.001;
      const std = (info.base && STD14.has(info.base) && !wa) ? info.base : null;
      if (Array.isArray(wa) && Number.isInteger(first)) info.width = (c) => { const v = doc.resolve(wa[c - first]); return typeof v === 'number' ? v * (fm0 / 0.001) : (c >= first && c < first + wa.length ? miss : miss); };
      else if (std) info.width = (c) => stdWidth(std, c);
      else return info;
      info.codes = (b) => Array.from(b, c => ({ code: c, n: 1 })); info.bytes = (c) => [c];
      // encoding: ToUnicode first, then base encoding + Differences
      const enc = doc.resolve(d.Encoding), codeU = new Map(info.uni);
      if (!info.uni.size) {
        const baseName = enc instanceof Name ? enc.n : doc.resolve(enc?.BaseEncoding)?.n;
        const symbolic = desc && ((doc.resolve(desc.Flags) || 0) & 4);
        const HI = [0x20AC,0,0x201A,0x0192,0x201E,0x2026,0x2020,0x2021,0x02C6,0x2030,0x0160,0x2039,0x0152,0,0x017D,0,0,0x2018,0x2019,0x201C,0x201D,0x2022,0x2013,0x2014,0x02DC,0x2122,0x0161,0x203A,0x0153,0,0x017E,0x0178];
        const win = baseName === 'WinAnsiEncoding' || (!baseName && !symbolic);
        if (baseName || !symbolic || std) for (let c = 32; c < 256; c++) {
          if (c < 127) codeU.set(c, String.fromCharCode(c));
          else if (win && c >= 128 && c < 160 && HI[c - 128]) codeU.set(c, String.fromCodePoint(HI[c - 128]));
          else if (win && c >= 160) codeU.set(c, String.fromCharCode(c));
        }
        const diff = doc.resolve(enc?.Differences);
        if (Array.isArray(diff)) { let c = 0; for (const x of diff.map(v => doc.resolve(v))) { if (typeof x === 'number') c = x; else if (x instanceof Name) { const u = glyphNameToUni(x.n); if (u >= 0) codeU.set(c, String.fromCodePoint(u)); else codeU.delete(c); c++; } } }
        info.uni = codeU;
      }
      for (const [code, s] of info.uni) { const cp = s.codePointAt(0); if (s.length === (cp > 0xffff ? 2 : 1) && !info.inv.has(cp)) info.inv.set(cp, code); }
      info.hasGlyph = (c) => { const w = info.width(c); return w !== null && (w > 0 || c === 32); };
      info.ok = true; info.canEdit = sub !== 'Type3' && info.inv.size > 0;
      if (std) info.canEdit = true; // non-embedded standard-14: any WinAnsi letter exists
      if (std && !info.inv.size) for (let c = 32; c < 256; c++) { for (const cp of [c]) if (winAnsi(cp) === c) info.inv.set(cp, c); }
      return info;
    }
  } catch { /* fall through: opaque */ }
  return info;
}
/** code for a Unicode character in this font, or -1 when the (subset) font has no glyph for it */
export function codeFor(info, cp) {
  if (!info.canEdit) return -1; if (cp === 0xa0) cp = 0x20;
  const c = info.inv.get(cp); if (c === undefined) return -1;
  return info.hasGlyph(c) ? c : -1;
}

// ---------- content walking ----------
const mul = (m, n) => [m[0]*n[0]+m[1]*n[2], m[0]*n[1]+m[1]*n[3], m[2]*n[0]+m[3]*n[2], m[2]*n[1]+m[3]*n[3], m[4]*n[0]+m[5]*n[2]+n[4], m[4]*n[1]+m[5]*n[3]+n[5]];
const ID = [1, 0, 0, 1, 0, 0];
const SHOW = new Set(['Tj', 'TJ', "'", '"']);

export async function walkContent(doc, bytes, res, ctx, depth = 0, ctm0 = ID, inForm = false) {
  const lx = new Lexer(bytes, 0); let args = [], argStart = -1;
  let g = { ctm: ctm0, font: null, fname: null, size: 1, tc: 0, tw: 0, th: 1, tl: 0, rise: 0 }, tm = ID, tlm = ID; const stack = [];
  const fontRes = doc.resolve(res?.Font), xoRes = doc.resolve(res?.XObject);
  for (;;) {
    lx.skipWs(); const here = lx.p; const t = lx.next(); if (t === undefined) break;
    if (!(t instanceof Op) || t.o === '[' || t.o === '<<') { if (argStart < 0) argStart = here; try { args.push(t instanceof Op ? parseValue(lx, false, t) : t); } catch { if (!depth) ctx.partial = true; break; } continue; }
    const o = t.o, end = lx.p, s = argStart < 0 ? here : argStart; const n = args.length;
    switch (o) {
      // The page's own stream (depth 0): a Q with nothing to restore is ignored by viewers, so it is recorded (renderHybrid removes it: inside a wrapper it
      // would pop the wrapper's state); qBal > 0 at the end = q left open (renderHybrid closes them, so no state leaks into the cover or the new text).
      case 'q': stack.push({ ...g }); if (!depth) ctx.qBal = (ctx.qBal || 0) + 1; break;
      case 'Q': if (stack.length) { g = stack.pop(); if (!depth) ctx.qBal--; } else if (!depth) (ctx.extraQ ||= []).push([s, end]); break;
      case 'cm': if (n >= 6) g.ctm = mul(args.slice(n - 6), g.ctm); break;
      case 'BT': tm = tlm = ID; break;
      case 'Tm': if (n >= 6) tm = tlm = args.slice(n - 6); break;
      case 'Td': tlm = mul([1, 0, 0, 1, args[n - 2], args[n - 1]], tlm); tm = tlm; break;
      case 'TD': g.tl = -args[n - 1]; tlm = mul([1, 0, 0, 1, args[n - 2], args[n - 1]], tlm); tm = tlm; break;
      case 'T*': tlm = mul([1, 0, 0, 1, 0, -g.tl], tlm); tm = tlm; break;
      case 'TL': g.tl = args[n - 1]; break;
      case 'Tc': g.tc = args[n - 1]; break; case 'Tw': g.tw = args[n - 1]; break; case 'Tz': g.th = args[n - 1] / 100; break; case 'Ts': g.rise = args[n - 1]; break;
      case 'Tf': {
        g.fname = args[n - 2] instanceof Name ? args[n - 2].n : null; g.size = args[n - 1];
        const fr = fontRes && g.fname ? fontRes[g.fname] : null; g.font = null;
        if (fr instanceof Ref) { let fi = ctx.fonts.get(fr.num); if (!fi) { fi = await fontInfo(doc, fr); ctx.fonts.set(fr.num, fi); } g.font = fi; } break;
      }
      case 'Do': {
        const nm = args[n - 1] instanceof Name ? args[n - 1].n : null, xr = xoRes && nm ? xoRes[nm] : null, xo = xr ? doc.resolve(xr) : null;
        if (xo instanceof Stream && doc.resolve(xo.dict.Subtype)?.n === 'Form' && depth < 8) {
          let data; try { data = await doc.decode(xo); } catch { ctx.bad = 'form stream'; break; }
          const mt = doc.resolve(xo.dict.Matrix); const m = Array.isArray(mt) && mt.length === 6 ? mt.map(v => doc.resolve(v)) : ID;
          const fres = doc.resolve(xo.dict.Resources) || res, before = ctx.events.length;
          await walkContent(doc, data, fres, ctx, depth + 1, mul(m, g.ctm), true);
          if (depth === 0 && ctx.events.length > before) (ctx.textForms ||= []).push({ s, e: end }); // a form that draws text: left out of the cover replay
        } break;
      }
      case 'BI': { // inline image: skip to EI
        let p = lx.p; for (;;) { const k = lx.next(); if (k === undefined) break; if (k instanceof Op && k.o === 'ID') { p = lx.p; break; } }
        const b = bytes; p++; for (let i = p; i < b.length - 1; i++) if (b[i] === 69 && b[i + 1] === 73 && (i === 0 || b[i - 1] <= 32) && (i + 2 >= b.length || b[i + 2] <= 32)) { lx.p = i + 2; break; }
        break;
      }
      case 'Tj': case 'TJ': case "'": case '"': {
        if (o === "'" || o === '"') { tlm = mul([1, 0, 0, 1, 0, -g.tl], tlm); tm = tlm; if (o === '"' && n >= 3) { g.tw = args[n - 3]; g.tc = args[n - 2]; } }
        const m = mul(tm, g.ctm); const items = o === 'TJ' ? (Array.isArray(args[n - 1]) ? args[n - 1] : []) : [args[n - 1]];
        const ev = { ord: ctx.events.length, op: o, s, e: end, x: m[4], y: m[5], fname: g.fname, font: g.font, size: g.size, tc: g.tc, tw: g.tw, th: g.th, items, adv: 0, advKnown: !!g.font && g.font.ok, inForm, hasPre: o === "'" || o === '"' };
        let adv = 0;
        if (g.font?.ok) { for (const it of items) { if (typeof it === 'number') adv -= it / 1000 * g.size; else if (it instanceof Str) { const cs = g.font.codes(it.b); if (!cs) { ev.advKnown = false; break; } for (const c of cs) { const w = g.font.width(c.code); if (w === null) { ev.advKnown = false; break; } adv += w / 1000 * g.size + g.tc + (c.n === 1 && c.code === 32 ? g.tw : 0); } } } } else ev.advKnown = false;
        ev.adv = adv; if (!ev.advKnown) ctx.unreliable = true;
        ctx.events.push(ev); tm = mul([1, 0, 0, 1, adv * g.th, 0], tm); break;
      }
      default: break;
    }
    args = []; argStart = -1;
  }
}

export function normText(s) { return s.replace(/\s+/g, '').normalize('NFKC'); }
export function decodeEvent(ev) { // original Unicode text of a show operator (null when the font cannot tell)
  const f = ev.font; if (!f?.ok) return null; let s = '';
  for (const it of ev.items) if (it instanceof Str) { const cs = f.codes(it.b); if (!cs) return null; for (const c of cs) { const u = f.uni.get(c.code); if (u === undefined) return null; s += u; } } else if (typeof it === 'number' && it < -200) s += ' ';
  return s;
}

/** Reads the original page: returns {content: Uint8Array, events, res, infos} or null (with .why) when the page must use the old path. */
export async function readPage(doc, pe) {
  let res0 = {}; try { res0 = doc.resolve(pe.inh.Resources) || {}; } catch { /* keep {} */ }
  const why = (m) => ({ why: m, res: res0 });
  try {
    const res = res0; const c = doc.resolve(pe.dict.Contents); const parts = [];
    for (const cr of Array.isArray(c) ? c : [c]) { const st = doc.resolve(cr); if (st instanceof Stream) parts.push(await doc.decode(st)); }
    let n = 0; for (const p of parts) n += p.length + 1; const content = new Uint8Array(n); let o = 0; for (const p of parts) { content.set(p, o); o += p.length; content[o++] = 10; }
    const ctx = { events: [], fonts: new Map(), unreliable: false, bad: null };
    await walkContent(doc, content, res, ctx);
    if (ctx.bad) return why(ctx.bad);
    const rp = { content, events: ctx.events, res, ctx }; rp.pageFonts = await pageFonts(doc, res, ctx); return rp;
  } catch (e) { return why(String(e?.message || e)); }
}

const sameFam = { mono: /mono|courier|consol|typewriter/i, serif: /times|serif|roman|georgia|minion|garamond|palatino|cambria|batang|myungjo/i };
export const styleOf = (base) => ({ bold: /bold|black|heavy|semibold|demi/i.test(base), italic: /italic|oblique/i.test(base), family: sameFam.mono.test(base) ? 'mono' : sameFam.serif.test(base) ? 'serif' : 'sans' });

/**
 * Plans the new text for one run. Items: {k:'o', codes} (original font) | {k:'gap', w} | {k:'s', codes} (standard font, WinAnsi) |
 * {k:'c', cps} (fallback CID font) | {k:'skip', cp}. `fb(cp)` returns 's' | 'c' | null (null = nobody has the glyph: skipped).
 * `missing` = characters the original font lacked and that need the user's / built-in font ('c' or skipped).
 */
export function planText(info, text, fb) {
  const items = [], missing = []; let cur = null;
  for (const ch of text) {
    const cp = ch.codePointAt(0);
    const code = info ? codeFor(info, cp) : -1;
    if (code >= 0) { if (cur?.k !== 'o') items.push(cur = { k: 'o', codes: [] }); cur.codes.push(code); continue; }
    if (info && (cp === 0x20 || cp === 0xa0 || cp === 0x09)) { items.push(cur = { k: 'gap', w: stdWidth('Helvetica', 32) }); continue; }
    const via = fb(cp);
    if (via === 's') { if (cur?.k !== 's') items.push(cur = { k: 's', codes: [] }); cur.codes.push(winAnsi(cp)); continue; }
    missing.push(ch);
    if (via === 'c') { if (cur?.k !== 'c') items.push(cur = { k: 'c', cps: [] }); cur.cps.push(cp); } else items.push(cur = { k: 'skip', cp });
  }
  return { items, missing };
}
/** Characters of `text` that need the user's/built-in font (does not need the fallback font to be loaded). */
export function missingChars(info, text) { return planText(info, text, cp => (!info && winAnsi(cp) >= 0) ? 's' : 'c').missing; }

/** Reads the page fonts that can carry NEW text (page-level /Font resources). */
export async function pageFonts(doc, res, ctx) {
  const out = new Map(), fr = doc.resolve(res?.Font); if (!fr) return out;
  for (const k in fr) { const r = fr[k]; if (!(r instanceof Ref)) continue; let fi = ctx.fonts.get(r.num); if (!fi) { fi = await fontInfo(doc, r); ctx.fonts.set(r.num, fi); } out.set(k, fi); }
  return out;
}
/** A page font with exactly this style: {core?, family, bold, italic}; with `core` the font name must match (same family of fonts). null when there is none. */
export function pickFont(fonts, want) {
  let best = null, bs = -1;
  for (const [name, fi] of fonts) {
    if (!fi.canEdit) continue; const base = fi.base.replace(/^[A-Z]{6}\+/, ''), st = styleOf(base);
    if (st.bold !== !!want.bold || st.italic !== !!want.italic) continue;
    if (want.core ? coreName(base) !== want.core : st.family !== (want.family || 'sans')) continue;
    const sc = fi.embedded ? 2 : 1; if (sc > bs) { bs = sc; best = { name, info: fi }; }
  }
  return best;
}
export function pickAddedFont(fonts, r) {
  let best = null, bs = 3;
  for (const [name, fi] of fonts) { if (!fi.canEdit) continue; const st = styleOf(fi.base.replace(/^[A-Z]{6}\+/, '')); const sc = (st.family === (r.family || 'sans') ? 2 : 0) + (st.bold === !!r.bold ? 1 : 0) + (st.italic === !!r.italic ? 1 : 0) + (fi.embedded ? 0.5 : 0); if (sc > bs) { bs = sc; best = { name, info: fi }; } }
  return best;
}

/**
 * Decides, for one page, which show operators belong to which edited run. Returns {ok:true, edits, adds} or {ok:false, why}.
 */
export async function planPage(doc, mp, rp, nEv) {
  if (!rp) return { ok: false, why: 'unreadable' };
  // Never drop the page's pictures/lines: whatever cannot be patched in place is covered by a replay of the page graphics under the old words and the new text is drawn on top (overlay).
  const edits = [], adds = [], overlays = [], notes = [], blank = new Set();
  const raw = !!rp.why; if (raw) { rp.raw = true; rp.pageFonts = new Map(); notes.push(rp.why); }
  const events = rp.events || [];
  const allOverlay = raw || events.length !== nEv; if (!raw && allOverlay) notes.push(`show-operator count differs (${events.length} vs ${nEv})`);
  for (const r of mp.runs) {
    if (r.added) { if (!r.removed && r.str) adds.push({ r }); continue; }
    if (!r.edited && !r.removed) continue;
    const tol = Math.max(0.75, r.size * 0.05), near = (e) => Math.abs(e.x - r.x) <= tol && Math.abs(e.y - r.y) <= tol;
    let ev = raw || r.noInPlace ? null : events[r.ord]; // r.noInPlace: test hook that forces the overlay path
    // The ordinal can be off (count differs, or the run maps to another operator): look for THE operator that sits at the run's position and
    // reads as the start of its text. Only a unique hit is used; anything else is an overlay (the old text is covered by a replay of the page graphics).
    if (!raw && !r.noInPlace && (allOverlay || !ev || r.ord < 0 || ev.inForm || !near(ev))) {
      const want0 = normText(r.orig), hits = events.filter(e => !e.inForm && near(e) && (() => { const d = decodeEvent(e); const n = d === null ? '' : normText(d); return n.length > 0 && want0.startsWith(n); })());
      ev = hits.length === 1 ? hits[0] : null;
    }
    if (!ev) {
      overlays.push(r);
      // The old words of an overlay run are also taken out of the page when whole show operators can be recognised as lying inside the run (same
      // baseline, text a substring of the run's old text): the pen advance is kept, so nothing after them moves. What cannot be recognised stays
      // under the cover (renderHybrid).
      if (!raw && r.orig) {
        const sz = r.size || 1, t = r.tf || [sz, 0, 0, sz, r.x, r.y], dx = t[0] / sz, dy = t[1] / sz, wd = r.width || 0, want0 = normText(r.orig);
        for (const e of events) {
          if (e.inForm || blank.has(e)) continue;
          const px = e.x - r.x, py = e.y - r.y, along = px * dx + py * dy, across = Math.abs(px * dy - py * dx);
          if (across > tol || along < -tol || along > wd + tol) continue;
          const d = decodeEvent(e); const n = d === null ? '' : normText(d); if (n.length && want0.includes(n) && e.advKnown) blank.add(e);
        }
      }
      notes.push(`run ${r.id}: drawn as overlay, the old text is covered by a replay of the page graphics`); continue; }
    const covered = [ev]; const want = normText(r.orig); let acc = decodeEvent(ev);
    if (acc !== null && normText(acc).length < want.length) {
      for (let j = ev.ord + 1; j < events.length; j++) {
        const nx = events[j]; if (nx.inForm || nx.font !== ev.font) break; const d = decodeEvent(nx); if (d === null) break;
        covered.push(nx); acc += d; if (normText(acc).length >= want.length) break;
      }
    }
    edits.push({ r, ev, covered });
  }
  return { ok: true, edits, adds, overlays, blank: [...blank], notes, fonts: rp.pageFonts };
}

/** Copies the page's non-form annotations (link borders, shapes, notes ...). Links to other pages lose their target (the page tree is rebuilt); web links stay. */
async function copyAnnots(env, pe) {
  const { doc, copier, w } = env; let a; try { a = doc.resolve(pe.dict.Annots); } catch { return ''; }
  if (!Array.isArray(a)) return ''; const ids = [];
  for (const r of a) {
    try {
      const d = doc.resolve(r); if (!d || typeof d !== 'object' || d instanceof Stream) continue;
      const st = doc.resolve(d.Subtype)?.n; if (!st || st === 'Widget' || st === 'Popup') continue;
      const skip = new Set(['P', 'Parent', 'Popup', 'IRT']);
      const act = doc.resolve(d.A); if (d.Dest !== undefined || (act && doc.resolve(act.S)?.n !== 'URI')) { skip.add('Dest'); skip.add('A'); }
      const id = w.alloc(); w.obj(id, copier.dict(d, skip)); ids.push(id);
    } catch { copier.flush(); }
  }
  return ids.length ? '[' + ids.map(i => i + ' 0 R').join(' ') + ']' : '';
}

/** Writes one page that keeps its original content stream and resources. env: {w, copier, doc, pagesId, stdId, getFallback, hex2rgb, log, stats} */
const COVER_REPLAY_MAX = 16 * 1048576;
export async function renderHybrid(env, mp, pe, rp, plan, compress) {
  const { w, copier, doc } = env; const patches = []; const extraFonts = new Map(); const stdName = new Map();
  const fontKey = (kind, key, id) => { const nm = kind === 's' ? 'HMPs' + key : 'HMPc' + key; extraFonts.set(nm, id); return nm; };
  const hex = (arr) => '<' + arr.map(c => c.toString(16).padStart(2, '0')).join('') + '>';
  // builds the operator text for new `text` using original font `info` (may be null); ev = geometry context (or null for added text)
  const emitRun = async (info, text, st, ev, origAdv, origFontName, size, tc, tw, meas) => {
    const bold = !!st.bold; let fb = null;
    if (st.useBundled || missingChars(info, text).length) fb = await env.getFallback(bold);
    const stdN = stdFontName(st.family || 'sans', bold, !!st.italic);
    const plan = planText(info, text, cp => st.useBundled ? ((fb && fb.cid.glyph(cp)) ? 'c' : winAnsi(cp) >= 0 ? 's' : null) : (!info && winAnsi(cp) >= 0) ? 's' : (fb && fb.cid.glyph(cp)) ? 'c' : null);
    const skipped = plan.items.filter(i => i.k === 'skip').map(i => String.fromCodePoint(i.cp)); for (const ch of skipped) env.skipped.add(ch);
    if (plan.missing.length && fb && plan.missing.length > skipped.length) env.fallbackUsed = true;
    let out = '', arr = [], width = 0; const flush = () => { if (arr.length) { out += '[' + arr.join(' ') + '] TJ '; arr = []; } };
    let switched = false;
    for (const it of plan.items) {
      if (switched && (it.k === 'o' || it.k === 'gap') && origFontName) { flush(); out += `/${origFontName} ${pdfNum(size)} Tf `; switched = false; }
      if (it.k === 'o') { const bytes = []; for (const c of it.codes) { bytes.push(...info.bytes(c)); width += info.width(c) / 1000 * size + tc + (info.kind === 'simple' && c === 32 ? tw : 0); } arr.push(hex(bytes)); }
      else if (it.k === 'gap') { arr.push(String(-it.w)); width += it.w / 1000 * size; }
      else if (it.k === 's') { flush(); const nm = fontKey('s', stdN, env.stdId(stdN)); out += `/${nm} ${pdfNum(size)} Tf ${hex(it.codes)} Tj `; for (const c of it.codes) width += stdWidth(stdN, c) / 1000 * size + tc; switched = true; }
      else if (it.k === 'c') { flush(); const nm = fontKey('c', fb.id, fb.id); out += `/${nm} ${pdfNum(size)} Tf <${it.cps.map(cp => fb.cid.glyph(cp).cid.toString(16).padStart(4, '0')).join('')}> Tj `; for (const cp of it.cps) width += fb.cid.advance1000(cp) / 1000 * size + tc; switched = true; }
    }
    if (ev) { // keep the pen where the original text ended, so following text does not move
      if (ev.advKnown && size) { const n = (width - origAdv) * 1000 / size; if (Math.abs(n) > 0.01) arr.push(pdfNum(n)); }
    }
    flush();
    if (switched && origFontName) out += `/${origFontName} ${pdfNum(size)} Tf `;
    if (meas) meas.width = width;
    return out;
  };
  // Formatted run (character formatting spans): drawn piece by piece after the page content, each piece with its own font/size/colour and the
  // correct advance; underline / strike are filled rectangles in the piece's colour. base = {info,name} of the run's original font (or null).
  const note = (m) => { (env.fmtNotes ||= new Set()).add(m); };
  const drawFormatted = async (r, base) => {
    const sz0 = r.size || 12, t = r.tf || [sz0, 0, 0, sz0, r.x, r.y], u = [t[0] / sz0, t[1] / sz0, t[2] / sz0, t[3] / sz0]; let off = 0, outS = '';
    for (const p of runPieces(r)) {
      if (!p.text) continue;
      let info = null, name = null; const st = { family: r.family || 'sans', bold: p.bold, italic: p.italic };
      if (p.font) { st.family = familyOfName(p.font); }
      if (p.font && isCjkName(p.font)) { st.useBundled = true; note(`"${p.font}" is not in this PDF, so the built-in font is used instead.`); }
      else if (!p.changed) { if (base?.info) { info = base.info; name = base.name; } }
      else {
        const hit = pickFont(rp.pageFonts || new Map(), { core: p.font ? coreName(p.font) : coreName(r.psName), family: st.family, bold: p.bold, italic: p.italic });
        if (hit) { info = hit.info; name = hit.name; }
        else if (p.font) note(`"${p.font}" is not in this PDF, so a similar built-in font is used instead.`);
        else if (p.bold !== !!r.bold) note(FMT_NOTES.bold); else note(FMT_NOTES.italic);
      }
      const meas = {}, body = await emitRun(info, p.text, st, null, 0, name, p.size, 0, 0, meas); if (!body) continue;
      const tm = [u[0], u[1], u[2], u[3], t[4] + off * u[0], t[5] + off * u[1]].map(pdfNum).join(' ');
      outS += `q ${env.hex2rgb(p.color).map(pdfNum).join(' ')} rg BT ${tm} Tm ${info ? '/' + name + ' ' + pdfNum(p.size) + ' Tf ' : ''}${body}ET `;
      const ln = lineRects(p, meas.width); if (ln) outS += `${tm} cm ${ln}`;
      outS += 'Q\n'; off += meas.width;
    }
    return outS;
  };
  const fmtDraws = [];
  for (const { r, ev, covered } of plan.edits) {
    const text = r.removed ? '' : r.str;
    if (!r.removed && hasFmt(r)) { fmtDraws.push({ r, base: ev.font?.ok && ev.fname ? { info: ev.font, name: ev.fname } : null }); }
    const fd = fmtDraws.at(-1)?.r === r;
    for (let k = 0; k < covered.length; k++) {
      const e = covered[k]; let pre = '';
      if (e.op === "'" || e.op === '"') pre = (e.op === '"' ? `${pdfNum(e.tw)} Tw ${pdfNum(e.tc)} Tc ` : '') + 'T* ';
      let rep;
      if (fd) rep = pre + (e.advKnown && e.size && Math.abs(e.adv) > 1e-6 ? `[${pdfNum(-e.adv * 1000 / e.size)}] TJ ` : ''); // formatted run: old operator kept as a pen move, new text drawn below
      else if (k === 0) rep = pre + await emitRun(ev.font?.ok ? ev.font : null, text, r, ev, ev.adv, ev.fname, ev.size, ev.tc, ev.tw);
      else rep = pre + (e.advKnown && e.size && Math.abs(e.adv) > 1e-6 ? `[${pdfNum(-e.adv * 1000 / e.size)}] TJ ` : '');
      patches.push({ s: e.s, e: e.e, rep });
    }
  }
  for (const e of plan.blank || []) { // overlay runs: the old words are removed, the pen keeps its place
    const pre = (e.op === "'" || e.op === '"') ? (e.op === '"' ? `${pdfNum(e.tw)} Tw ${pdfNum(e.tc)} Tc ` : '') + 'T* ' : '';
    patches.push({ s: e.s, e: e.e, rep: pre + (e.size && Math.abs(e.adv) > 1e-6 ? `[${pdfNum(-e.adv * 1000 / e.size)}] TJ ` : '') });
  }
  patches.sort((a, b) => a.s - b.s);
  const qe = rp.raw ? 0 : Math.max(0, rp.ctx?.qBal || 0), extraQ = rp.raw ? [] : rp.ctx?.extraQ || []; // q the stream leaves open / Q it has nothing to restore for
  for (const [s, e] of extraQ) patches.push({ s, e, rep: ' ' });
  patches.sort((a, b) => a.s - b.s);
  const parts = [latin1('q\n')]; let pos = 0; const c = rp.content || new Uint8Array(0);
  if (!rp.raw) { for (const p of patches) { if (p.s < pos) continue; parts.push(c.subarray(pos, p.s), latin1(p.rep)); pos = p.e; } parts.push(c.subarray(pos)); }
  parts.push(latin1('\n' + 'Q\n'.repeat(1 + qe)));
  // overlay: text that could not be patched inside the original stream. The old words are covered by REPLAYING the page's own graphics
  // (fills, shadings, patterns, pictures, lines, with the same alpha / blend settings) inside the words' box with every text operator left
  // out, so whatever lies under the old text (a coloured table cell, a gradient, a picture) is drawn again exactly and the old words vanish;
  // white paper is the base under the replay. Then the new words go on top (in the run's own text space, so rotation/skew follow).
  const ovl = plan.overlays || [];
  if (ovl.length) {
    const boxes = ovl.map(r => { const sz = r.size || 1, t = r.tf || [sz, 0, 0, sz, r.x, r.y], wd = Math.max((r.width || 0) / sz, 0.1) + 0.06;
      return [[-0.03, -0.25], [-0.03 + wd, -0.25], [-0.03 + wd, 0.95], [-0.03, 0.95]].map(([x, y]) => [t[0] * x + t[2] * y + t[4], t[1] * x + t[3] * y + t[5]]); });
    const path = boxes.map(q => q.map(([x, y], i) => `${pdfNum(x)} ${pdfNum(y)} ${i ? 'l' : 'm'}`).join(' ') + ' h').join(' ');
    parts.push(latin1(`q 1 1 1 rg ${path} f Q\n`));
    if (!rp.raw && !rp.ctx?.partial && c.length <= COVER_REPLAY_MAX) { // a stream the walker could not read to the end may hold text it never saw: white cover only
      const cut = [...(rp.events || []).filter(e => !e.inForm).map(e => [e.s, e.e]), ...(rp.ctx?.textForms || []).map(f => [f.s, f.e]), ...extraQ].sort((x, y) => x[0] - y[0]);
      parts.push(latin1(`q ${path} W n\nq\n`)); let at = 0;
      for (const [x, y] of cut) { if (x < at) continue; parts.push(c.subarray(at, x), latin1(' ')); at = y; }
      parts.push(c.subarray(at), latin1('\n' + 'Q\n'.repeat(1 + qe) + 'Q\n')); // back to the state before the clip, whatever the stream left open
    }
  }
  for (const r of ovl) {
    const sz = r.size || 1, t = r.tf || [sz, 0, 0, sz, r.x, r.y];
    if (!r.removed && r.str && hasFmt(r)) parts.push(latin1(await drawFormatted(r, null)));
    else if (!r.removed && r.str) {
      const body = await emitRun(null, r.str, r, null, 0, null, sz, 0, 0);
      parts.push(latin1(`q ${env.hex2rgb(r.color).map(pdfNum).join(' ')} rg BT ${[t[0] / sz, t[1] / sz, t[2] / sz, t[3] / sz, t[4], t[5]].map(pdfNum).join(' ')} Tm ${body}ET Q\n`));
    }
  }
  for (const { r, base } of fmtDraws) parts.push(latin1(await drawFormatted(r, base)));
  for (const { r } of plan.adds) {
    const pick = pickAddedFont(rp.pageFonts, r); const size = r.size || 12;
    if (hasFmt(r)) { parts.push(latin1(await drawFormatted(r, pick))); continue; }
    const body = await emitRun(pick?.info || null, r.str, r, null, 0, pick?.name, size, 0, 0);
    // emitRun switches fonts only for fallbacks; the chosen page font must be selected first
    parts.push(latin1(`q ${env.hex2rgb(r.color).map(pdfNum).join(' ')} rg BT ${pick ? '/' + pick.name + ' ' + pdfNum(size) + ' Tf ' : ''}${pdfNum(r.x)} ${pdfNum(r.y)} Td ${body}ET Q\n`));
  }
  let picXo = null; if (env.picturesFor) { const pp = await env.picturesFor(mp, Number(doc.resolve(pe.dict.UserUnit)) || 1); if (pp) { parts.push(latin1('q\n' + pp.content + 'Q\n')); picXo = pp.xo; } }   // pictures dropped onto the page (pdf-pictures.mjs)
  let n = 0; for (const p of parts) n += p.length; const all = new Uint8Array(n); let o = 0; for (const p of parts) { all.set(p, o); o += p.length; }
  // resources: original graph, plus the fallback fonts
  let rs = '<<'; const res = rp.res;
  for (const k in res) {
    if (k === 'Font' || (picXo && k === 'XObject')) continue; rs += ` /${k} ${copier.ser(res[k])}`;
  }
  if (picXo) { const xr = doc.resolve(res.XObject) || {}, mine = new Set(picXo.map(x => x[0])); let xs = '<<'; for (const k in xr) if (!mine.has(k)) xs += ` /${k} ${copier.ser(xr[k])}`; for (const [k, id] of picXo) xs += ` /${k} ${id} 0 R`; rs += ' /XObject ' + xs + ' >>'; }
  const fr = doc.resolve(res.Font) || {}; let fs = '<<'; for (const k in fr) fs += ` /${k} ${copier.ser(fr[k])}`; for (const [k, id] of extraFonts) fs += ` /${k} ${id} 0 R`;
  rs += ' /Font ' + fs + ' >> >>';
  const d = pe.dict, inh = pe.inh; let pg = `<< /Type /Page /Parent ${env.pagesId} 0 R /Resources ${rs}`;
  for (const k of ['MediaBox', 'CropBox', 'Rotate']) if (inh[k] !== undefined) pg += ` /${k} ${copier.ser(inh[k])}`;
  for (const k of ['TrimBox', 'BleedBox', 'ArtBox', 'UserUnit', 'Group']) if (d[k] !== undefined) pg += ` /${k} ${copier.ser(d[k])}`;
  const cId = w.alloc(); await w.stream(cId, '', all, { compress });
  let contents = cId + ' 0 R';
  if (rp.raw) { // original stream could not be decoded here: keep its bytes untouched and add our stream after it
    const hId = w.alloc(); await w.stream(hId, '', latin1('q\n'), { compress: false });
    const cc = doc.resolve(pe.dict.Contents); const refs = Array.isArray(cc) ? cc : [pe.dict.Contents];
    contents = '[' + hId + ' 0 R ' + refs.map(x => copier.ser(x)).join(' ') + ' ' + cId + ' 0 R]';
  }
  const annots = await copyAnnots(env, pe);
  const pId = w.alloc(); w.obj(pId, pg + (annots ? ` /Annots ${annots}` : '') + ` /Contents ${contents} >>`);
  return pId;
}
export { Name, Ref, Str, Stream, pdfNum, latin1, stdFontName };
