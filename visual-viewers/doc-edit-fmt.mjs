// Character formatting (bold, italic, underline, strike-through, size, colour, font) written INTO the XML of Word, PowerPoint,
// OpenDocument and HWPX files, changing only the runs the user formatted: every other byte of the part stays as it was.
// Pure functions (no DOM). Input spans come from rebuild/common/charfmt.mjs (SPANS over the paragraph's EDITED text).
//
//   applyFormats(xml, cfg, textEdits, fmtByParaIndex, extra) -> { xml, extra }
//       textEdits: Map(paraIndex -> edit) as for applyEdits; fmtByParaIndex: Map(paraIndex -> SPANS), paraIndex = scan() index in `xml`.
//       extra: hwpx { header: text of Contents/header.xml } (the new character styles are added there and returned in `extra.header`);
//       odf and docx/pptx need nothing (odf automatic styles live in the same content.xml).
//   baseSpans(xml, cfg, para, extra) -> SPANS describing the formatting the paragraph already has (for the toolbar state).
//       extra: hwpx { header }, odf { styles: text of styles.xml } (optional, for named styles).
//   fonts(cfg, xmls, extra) -> [font names used]
import { FORMATS, scan, applyEdits, TOKEN, decode, encode } from './doc-edit-xml.mjs?v=b8506a69';
import { cleanSpans, segments, sameDelta, ptToHalf, ptToHundredth, hex6, normColor } from './rebuild/common/charfmt.mjs?v=a7f94eec';

const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const q = s => encode(s).replace(/"/g, '&quot;');
const tokenRe = () => new RegExp(TOKEN.source, 'g');
const attrOf = (tag, n) => { const m = new RegExp('\\s' + esc(n) + '=(?:"([^"]*)"|\'([^\']*)\')').exec(tag); return m ? decode(m[1] ?? m[2]) : undefined; };
function setAttr(tag, n, v) {
  const re = new RegExp('(\\s' + esc(n) + '=)(?:"[^"]*"|\'[^\']*\')'), val = '"' + q(String(v)) + '"';
  return re.test(tag) ? tag.replace(re, (_, a) => a + val) : tag.replace(/\s*(\/?>)$/, ' ' + n + '=' + val + '$1');
}
const delAttr = (tag, n) => tag.replace(new RegExp('\\s' + esc(n) + '=(?:"[^"]*"|\'[^\']*\')'), '');

// ---- a paragraph as a list of tokens with character positions (mirrors the counting rules of scan()) ----------------------
function walk(xml, cfg, para) {
  const re = tokenRe(); re.lastIndex = para.a;
  const P = new Set(cfg.p), SK = new Set(cfg.skip || []), toks = [];
  let lvl = 0, skip = 0, inT = false, cum = 0, m, done = false;
  while (!done && (m = re.exec(xml))) {
    const a = m.index, b = re.lastIndex;
    if (a >= para.b) break;
    if (m[5] !== undefined) {
      const t = { k: 'x', a, b, raw: m[0], lvl, counted: lvl === 1 && !skip && (cfg.t ? inT : true) };
      if (t.counted) { t.v = decode(m[5]); t.len = t.v.length; t.cs = cum; cum += t.len; }
      toks.push(t); continue;
    }
    if (m[2] === undefined) { toks.push({ k: 'z', a, b, raw: m[0], lvl }); continue; }
    const closing = m[1] === '/', name = m[2], self = m[4] === '/';
    if (P.has(name)) {
      if (self) { toks.push({ k: 's', name, a, b, raw: m[0], lvl: lvl + 1 }); continue; }
      if (!closing) { lvl++; if (lvl === 1) continue; toks.push({ k: 'o', name, a, b, raw: m[0], lvl }); continue; }
      if (lvl === 1) { done = true; continue; }
      toks.push({ k: 'c', name, a, b, raw: m[0], lvl }); lvl--; continue;
    }
    const t = { k: closing ? 'c' : self ? 's' : 'o', name, a, b, raw: m[0], lvl, counted: false };
    toks.push(t);
    if (lvl !== 1) continue;
    if (name === cfg.t) { if (!self) inT = !closing; continue; }
    if (SK.has(name)) { if (!self) skip += closing ? -1 : 1; continue; }
    if (!closing && !skip && cfg.marks[name] !== undefined) {
      let ch = cfg.marks[name];
      if (name === 'text:s') { const c = /text:c="(\d+)"/.exec(m[3]); ch = ' '.repeat(Math.min(1000, c ? +c[1] : 1)); }
      t.counted = true; t.mark = true; t.len = ch.length; t.cs = cum; cum += t.len;
    }
  }
  return { toks, len: cum };
}

// Runs (w:r / a:r / hp:run) directly in the paragraph: token index range, character range, and the run's property element.
function findRuns(xml, cfg, toks) {
  const runs = []; let cur = null;
  toks.forEach((t, i) => {
    if (t.lvl !== 1 || t.name !== cfg.run) return;
    if (t.k === 'o') { if (!cur) cur = { i0: i, depth: 1 }; else cur.depth++; }
    else if (t.k === 'c' && cur && --cur.depth === 0) { cur.i1 = i; runs.push(cur); cur = null; }
  });
  const out = [];
  for (const r of runs) {
    let rs = Infinity, re = -1;
    for (let i = r.i0 + 1; i < r.i1; i++) { const t = toks[i]; if (t.counted) { rs = Math.min(rs, t.cs); re = Math.max(re, t.cs + t.len); } }
    if (re < 0) continue;
    r.rs = rs; r.re = re; r.open = toks[r.i0]; r.close = toks[r.i1]; r.rprI = null; r.rpr = '';
    if (cfg.rpr) {
      for (let i = r.i0 + 1; i < r.i1; i++) {
        const t = toks[i]; if (t.k === 'x' || t.k === 'z') continue;
        if (t.lvl === 1 && t.name === cfg.rpr && (t.k === 'o' || t.k === 's')) {
          let j = i;
          if (t.k === 'o') { let d = 1; for (j = i + 1; j < r.i1 && d; j++) { const u = toks[j]; if (u.lvl === 1 && u.name === cfg.rpr) d += u.k === 'o' ? 1 : u.k === 'c' ? -1 : 0; if (!d) break; } }
          r.rprI = [i, j]; r.rpr = xml.slice(t.a, toks[j].b);
        }
        break;
      }
    }
    out.push(r);
  }
  return out;
}

// Top-level children of one element given as text: { open, kids: [{ name, raw }], close, self }.
function parseEl(raw) {
  const re = tokenRe(); let m, depth = 0, start = -1, cname = '';
  const el = { open: '', kids: [], close: '', self: false, name: '' };
  while ((m = re.exec(raw))) {
    if (m[2] === undefined) { if (depth === 1 && m[0].trim()) el.kids.push({ name: '#', raw: m[0] }); continue; }
    if (m[5] !== undefined) { continue; }
    const closing = m[1] === '/', self = m[4] === '/';
    if (depth === 0) { el.open = m[0]; el.name = m[2]; if (self) { el.self = true; break; } depth = 1; continue; }
    if (closing) { depth--; if (depth === 0) { el.close = m[0]; break; } if (depth === 1) el.kids.push({ name: cname, raw: raw.slice(start, re.lastIndex) }); continue; }
    if (depth === 1) { start = m.index; cname = m[2]; if (self) el.kids.push({ name: m[2], raw: m[0] }); else depth++; } else if (!self) depth++;
  }
  return el;
}
const buildEl = el => !el.kids.length ? el.open.replace(/\s*\/?>$/, '/>') : (el.self ? el.open.replace(/\s*\/>$/, '>') : el.open) + el.kids.map(k => k.raw).join('') + (el.close || '</' + el.name + '>');
function setKid(el, order, names, raw) {
  const idx = n => order.indexOf(n);
  const at = el.kids.findIndex(k => names.includes(k.name));
  if (at >= 0) { if (raw == null) el.kids.splice(at, 1); else el.kids[at] = { name: raw.name, raw: raw.raw }; for (let j = el.kids.length - 1; j > at; j--) if (names.includes(el.kids[j].name)) el.kids.splice(j, 1); return; }
  if (raw == null) return;
  const mine = idx(raw.name); let pos = el.kids.length;
  for (let j = 0; j < el.kids.length; j++) { const o = idx(el.kids[j].name); if (o > mine) { pos = j; break; } }
  el.kids.splice(pos, 0, { name: raw.name, raw: raw.raw });
}
const kid = (name, attrs) => ({ name, raw: '<' + name + Object.entries(attrs).map(([k, v]) => ' ' + k + '="' + q(String(v)) + '"').join('') + '/>' });
const fix = n => String(+n.toFixed(2));

// ---- docx --------------------------------------------------------------------------------------------------------------
const DOCX_ORDER = ['w:rStyle', 'w:rFonts', 'w:b', 'w:bCs', 'w:i', 'w:iCs', 'w:caps', 'w:smallCaps', 'w:strike', 'w:dstrike', 'w:outline', 'w:shadow', 'w:emboss', 'w:imprint', 'w:noProof', 'w:snapToGrid', 'w:vanish', 'w:webHidden', 'w:color', 'w:spacing', 'w:w', 'w:kern', 'w:position', 'w:sz', 'w:szCs', 'w:highlight', 'w:u', 'w:effect', 'w:bdr', 'w:shd', 'w:fitText', 'w:vertAlign', 'w:rtl', 'w:cs', 'w:em', 'w:lang', 'w:eastAsianLayout', 'w:specVanish', 'w:oMath', 'w:rPrChange'];
function docxRpr(raw, d) {
  const el = raw ? parseEl(raw) : { open: '<w:rPr>', kids: [], close: '</w:rPr>', self: false, name: 'w:rPr' };
  const O = DOCX_ORDER, onoff = (n, v) => kid(n, v ? {} : { 'w:val': '0' });
  if (d.bold !== undefined) { setKid(el, O, ['w:b'], onoff('w:b', d.bold)); setKid(el, O, ['w:bCs'], onoff('w:bCs', d.bold)); }
  if (d.italic !== undefined) { setKid(el, O, ['w:i'], onoff('w:i', d.italic)); setKid(el, O, ['w:iCs'], onoff('w:iCs', d.italic)); }
  if (d.strike !== undefined) { setKid(el, O, ['w:dstrike'], null); setKid(el, O, ['w:strike'], onoff('w:strike', d.strike)); }
  if (d.underline !== undefined) {
    const old = el.kids.find(k => k.name === 'w:u'), v = old && attrOf(old.raw, 'w:val');
    if (d.underline) { if (!(old && v && v !== 'none')) setKid(el, O, ['w:u'], kid('w:u', { 'w:val': 'single' })); }
    else setKid(el, O, ['w:u'], kid('w:u', { 'w:val': 'none' }));
  }
  if (d.size !== undefined) { const h = ptToHalf(d.size); setKid(el, O, ['w:sz'], kid('w:sz', { 'w:val': h })); setKid(el, O, ['w:szCs'], kid('w:szCs', { 'w:val': h })); }
  if (d.color !== undefined) setKid(el, O, ['w:color'], kid('w:color', { 'w:val': d.color === 'auto' ? 'auto' : hex6(d.color) }));
  if (d.font !== undefined) {
    const old = el.kids.find(k => k.name === 'w:rFonts');
    if (old) { let t = old.raw; for (const a of ['w:asciiTheme', 'w:hAnsiTheme', 'w:eastAsiaTheme', 'w:cstheme']) t = delAttr(t, a); for (const a of ['w:ascii', 'w:hAnsi', 'w:eastAsia', 'w:cs']) t = setAttr(t, a, d.font); old.raw = t; }
    else setKid(el, O, ['w:rFonts'], kid('w:rFonts', { 'w:ascii': d.font, 'w:hAnsi': d.font, 'w:eastAsia': d.font, 'w:cs': d.font }));
  }
  return buildEl(el);
}
function docxBase(rpr) {
  if (!rpr) return null;
  const el = parseEl(rpr), d = {}, K = n => el.kids.find(k => k.name === n);
  const tog = n => { const k = K(n); if (!k) return undefined; const v = attrOf(k.raw, 'w:val'); return !(v === '0' || v === 'false' || v === 'off'); };
  const b = tog('w:b'), i = tog('w:i'), s = tog('w:strike') ?? tog('w:dstrike');
  if (b !== undefined) d.bold = b; if (i !== undefined) d.italic = i; if (s !== undefined) d.strike = s;
  const u = K('w:u'); if (u) { const v = attrOf(u.raw, 'w:val'); d.underline = !!v && v !== 'none'; }
  const sz = K('w:sz'); if (sz) { const v = +attrOf(sz.raw, 'w:val'); if (v > 0) d.size = v / 2; }
  const c = K('w:color'); if (c) { const v = attrOf(c.raw, 'w:val'); if (v === 'auto') d.color = 'auto'; else if (v && normColor('#' + v)) d.color = normColor('#' + v); }
  const f = K('w:rFonts'); if (f) { const v = attrOf(f.raw, 'w:ascii') || attrOf(f.raw, 'w:hAnsi') || attrOf(f.raw, 'w:eastAsia') || attrOf(f.raw, 'w:cs'); if (v) d.font = v; }
  return d;
}

// ---- pptx --------------------------------------------------------------------------------------------------------------
const FILLS = ['a:noFill', 'a:solidFill', 'a:gradFill', 'a:blipFill', 'a:pattFill', 'a:grpFill'];
const PPTX_ORDER = ['a:ln', ...FILLS, 'a:effectLst', 'a:effectDag', 'a:highlight', 'a:uLnTx', 'a:uLn', 'a:uFillTx', 'a:uFill', 'a:latin', 'a:ea', 'a:cs', 'a:sym', 'a:hlinkClick', 'a:hlinkMouseOver', 'a:rtl', 'a:extLst'];
const pptxIdx = n => (FILLS.includes(n) ? 1 : PPTX_ORDER.indexOf(n));
function pptxRpr(raw, d) {
  const el = raw ? parseEl(raw) : { open: '<a:rPr>', kids: [], close: '</a:rPr>', self: false, name: 'a:rPr' };
  let open = el.open;
  if (d.bold !== undefined) open = setAttr(open, 'b', d.bold ? '1' : '0');
  if (d.italic !== undefined) open = setAttr(open, 'i', d.italic ? '1' : '0');
  if (d.underline !== undefined) { const v = attrOf(open, 'u'); open = d.underline ? (v && v !== 'none' ? open : setAttr(open, 'u', 'sng')) : setAttr(open, 'u', 'none'); }
  if (d.strike !== undefined) open = setAttr(open, 'strike', d.strike ? 'sngStrike' : 'noStrike');
  if (d.size !== undefined) open = setAttr(open, 'sz', ptToHundredth(d.size));
  el.open = open;
  const ord = { indexOf: n => pptxIdx(n) };
  if (d.color !== undefined) setKid(el, ord, FILLS, d.color === 'auto' ? null : { name: 'a:solidFill', raw: '<a:solidFill><a:srgbClr val="' + hex6(d.color) + '"/></a:solidFill>' });
  if (d.font !== undefined) for (const n of ['a:latin', 'a:ea', 'a:cs']) setKid(el, ord, [n], kid(n, { typeface: d.font }));
  return buildEl(el);
}
function pptxBase(rpr) {
  if (!rpr) return null;
  const el = parseEl(rpr), o = el.open, d = {};
  const b = attrOf(o, 'b'), i = attrOf(o, 'i'), u = attrOf(o, 'u'), s = attrOf(o, 'strike'), sz = attrOf(o, 'sz');
  if (b !== undefined) d.bold = b === '1' || b === 'true'; if (i !== undefined) d.italic = i === '1' || i === 'true';
  if (u !== undefined) d.underline = u !== 'none'; if (s !== undefined) d.strike = s !== 'noStrike';
  if (sz && +sz > 0) d.size = +sz / 100;
  const fill = el.kids.find(k => k.name === 'a:solidFill'), c = fill && /<a:srgbClr\s[^>]*val="([0-9a-fA-F]{6})"/.exec(fill.raw);
  if (c) d.color = '#' + c[1].toLowerCase();
  const lat = el.kids.find(k => k.name === 'a:latin') || el.kids.find(k => k.name === 'a:ea'), f = lat && attrOf(lat.raw, 'typeface');
  if (f && !/^\+/.test(f)) d.font = f;
  return d;
}

// ---- hwpx: character styles live in Contents/header.xml -------------------------------------------------------------------
const HWPX_ORDER = ['hh:fontRef', 'hh:ratio', 'hh:spacing', 'hh:relSz', 'hh:offset', 'hh:italic', 'hh:bold', 'hh:underline', 'hh:strikeout', 'hh:outline', 'hh:shadow', 'hh:emboss', 'hh:engrave', 'hh:supscript', 'hh:subscript'];
const HWPX_LANGS = { HANGUL: 'hangul', LATIN: 'latin', HANJA: 'hanja', JAPANESE: 'japanese', OTHER: 'other', SYMBOL: 'symbol', USER: 'user' };
const CHARPR = /<hh:charPr\b[^>]*?(?:\/>|>[\s\S]*?<\/hh:charPr>)/g;
class HwpxHeader {
  constructor(xml) { this.xml = xml; this.cache = new Map(); this.list(); }
  list() { this.prs = []; for (const m of this.xml.matchAll(CHARPR)) { const id = attrOf(m[0].match(/^<hh:charPr\b[^>]*>/)[0], 'id'); if (id !== undefined) this.prs.push({ id: +id, raw: m[0] }); } }
  get(id) { return this.prs.find(p => p.id === id); }
  norm(raw) { return raw.replace(/^(<hh:charPr\b[^>]*?)\s+id="\d+"/, '$1'); }
  // id of the font named `name` in every language group (added when missing); null when the header has no font table.
  fontIds(name) {
    const ids = {}; let any = false;
    this.xml = this.xml.replace(/<hh:fontface\b([^>]*)>([\s\S]*?)<\/hh:fontface>/g, (all, at, body) => {
      const lang = attrOf('<x' + at + '>', 'lang'), key = HWPX_LANGS[lang]; if (!key) return all;
      let id = null, max = -1;
      for (const f of body.matchAll(/<hh:font\b[^>]*>/g)) { const i = +attrOf(f[0], 'id'); max = Math.max(max, i); if (id === null && (attrOf(f[0], 'face') || '').toLowerCase() === name.toLowerCase()) id = i; }
      any = true;
      if (id !== null) { ids[key] = id; return all; }
      id = max + 1; ids[key] = id;
      const cnt = attrOf('<x' + at + '>', 'fontCnt');
      const at2 = cnt !== undefined ? setAttr('<x' + at + '>', 'fontCnt', +cnt + 1).slice(2, -1) : at;
      return '<hh:fontface' + at2 + '>' + body + '<hh:font id="' + id + '" face="' + q(name) + '" type="TTF" isEmbedded="0"/></hh:fontface>';
    });
    return any ? ids : null;
  }
  derive(baseId, d) {
    const key = baseId + '|' + JSON.stringify(d); if (this.cache.has(key)) return this.cache.get(key);
    const base = this.get(baseId) || this.prs[0]; if (!base) return baseId;
    const el = parseEl(base.raw), O = HWPX_ORDER;
    let open = el.open;
    if (d.bold !== undefined) setKid(el, O, ['hh:bold'], d.bold ? kid('hh:bold', {}) : null);
    if (d.italic !== undefined) setKid(el, O, ['hh:italic'], d.italic ? kid('hh:italic', {}) : null);
    if (d.underline !== undefined) {
      const old = el.kids.find(k => k.name === 'hh:underline'), t = old && attrOf(old.raw, 'type');
      if (d.underline) { if (!(old && t && t !== 'NONE')) setKid(el, O, ['hh:underline'], kid('hh:underline', { type: 'BOTTOM', shape: 'SOLID', color: '#000000' })); }
      else if (old) old.raw = setAttr(old.raw, 'type', 'NONE'); else setKid(el, O, ['hh:underline'], kid('hh:underline', { type: 'NONE', shape: 'SOLID', color: '#000000' }));
    }
    if (d.strike !== undefined) {
      const old = el.kids.find(k => k.name === 'hh:strikeout'), t = old && attrOf(old.raw, 'shape');
      if (d.strike) { if (!(old && t && t !== 'NONE')) setKid(el, O, ['hh:strikeout'], kid('hh:strikeout', { shape: 'SOLID', color: '#000000' })); }
      else if (old) old.raw = setAttr(old.raw, 'shape', 'NONE'); else setKid(el, O, ['hh:strikeout'], kid('hh:strikeout', { shape: 'NONE', color: '#000000' }));
    }
    if (d.size !== undefined) open = setAttr(open, 'height', ptToHundredth(d.size));
    if (d.color !== undefined) open = setAttr(open, 'textColor', d.color === 'auto' ? '#000000' : '#' + hex6(d.color));
    if (d.font !== undefined) {
      const ids = this.fontIds(d.font);
      if (ids) { const old = el.kids.find(k => k.name === 'hh:fontRef'); let t = old ? old.raw : '<hh:fontRef/>'; for (const [k, v] of Object.entries(ids)) t = setAttr(t, k, v); setKid(el, O, ['hh:fontRef'], { name: 'hh:fontRef', raw: t }); }
    }
    el.open = open;
    const raw = buildEl(el), nraw = this.norm(raw);
    const same = this.prs.find(p => this.norm(p.raw) === nraw);
    let id;
    if (same) id = same.id;
    else {
      id = Math.max(...this.prs.map(p => p.id)) + 1;
      const fresh = raw.replace(/^(<hh:charPr\b[^>]*?\s)id="\d+"/, '$1id="' + id + '"');
      const at = this.xml.indexOf('</hh:charProperties>');
      if (at < 0) return baseId;
      this.xml = this.xml.slice(0, at) + fresh + this.xml.slice(at);
      this.xml = this.xml.replace(/(<hh:charProperties\b[^>]*?\sitemCnt=")(\d+)(")/, (_, a, n, c) => a + (+n + 1) + c);
      this.prs.push({ id, raw: fresh });
    }
    this.cache.set(key, id); return id;
  }
}
const hdrCache = { src: null, data: null };
function hwpxData(header) {
  if (hdrCache.src === header) return hdrCache.data;
  const faces = {};
  for (const m of header.matchAll(/<hh:fontface\b([^>]*)>([\s\S]*?)<\/hh:fontface>/g)) {
    const lang = attrOf('<x' + m[1] + '>', 'lang'), map = {};
    for (const f of m[2].matchAll(/<hh:font\b[^>]*>/g)) map[attrOf(f[0], 'id')] = attrOf(f[0], 'face');
    faces[lang] = map;
  }
  const prs = new Map();
  for (const m of header.matchAll(CHARPR)) {
    const el = parseEl(m[0]), id = attrOf(el.open, 'id'), d = {}, K = n => el.kids.find(k => k.name === n);
    d.bold = !!K('hh:bold'); d.italic = !!K('hh:italic');
    const u = K('hh:underline'); d.underline = !!u && attrOf(u.raw, 'type') !== 'NONE';
    const s = K('hh:strikeout'); d.strike = !!s && attrOf(s.raw, 'shape') !== 'NONE';
    const h = +attrOf(el.open, 'height'); if (h > 0) d.size = h / 100;
    const c = normColor(attrOf(el.open, 'textColor')); if (c) d.color = c;
    const fr = K('hh:fontRef'), fid = fr && (attrOf(fr.raw, 'latin') ?? attrOf(fr.raw, 'hangul')), f = fid !== undefined && (faces.LATIN?.[fid] || faces.HANGUL?.[fid]);
    if (f) d.font = f;
    if (id !== undefined) prs.set(id, d);
  }
  return (hdrCache.src = header, hdrCache.data = prs);
}

// ---- odf: automatic text styles in content.xml ----------------------------------------------------------------------------
const odfAttrs = tag => { const o = {}; for (const m of tag.matchAll(/([\w:.-]+)="([^"]*)"/g)) o[m[1]] = decode(m[2]); return o; };
function parseOdfStyles(xml, into, auto) {
  for (const m of xml.matchAll(/<style:style\b[^>]*?(?:\/>|>[\s\S]*?<\/style:style>)/g)) {
    const open = /^<style:style\b[^>]*>/.exec(m[0])[0], tp = /<style:text-properties\b([^>]*?)\/?>/.exec(m[0]);
    const name = attrOf(open, 'style:name'), family = attrOf(open, 'style:family'); if (!name) continue;
    into.set(family + '\u0000' + name, { name, family, parent: attrOf(open, 'style:parent-style-name'), props: tp ? odfAttrs(tp[1]) : {}, auto });
  }
}
function odfResolve(styles, family, name, depth = 0) {
  const s = name && styles.get(family + '\u0000' + name); if (!s || depth > 8) return {};
  return { ...odfResolve(styles, family, s.parent, depth + 1), ...s.props };
}
const odfLen = v => { const m = /^(-?[\d.]+)(pt|mm|cm|in|px)?$/.exec(v || ''); if (!m) return null; const n = +m[1]; return { pt: n, mm: n / 0.3528, cm: n * 28.35, in: n * 72, px: n * 0.75 }[m[2] || 'pt']; };
function odfDelta(p) {
  const d = {};
  if (p['fo:font-weight']) d.bold = p['fo:font-weight'] === 'bold' || +p['fo:font-weight'] >= 600;
  if (p['fo:font-style']) d.italic = p['fo:font-style'] !== 'normal';
  if (p['style:text-underline-style']) d.underline = p['style:text-underline-style'] !== 'none';
  if (p['style:text-line-through-style']) d.strike = p['style:text-line-through-style'] !== 'none';
  const sz = odfLen(p['fo:font-size']); if (sz) d.size = Math.round(sz * 2) / 2;
  if (p['style:use-window-font-color'] === 'true') d.color = 'auto'; else { const c = normColor(p['fo:color']); if (c) d.color = c; }
  const f = p['style:font-name'] || (p['fo:font-family'] || '').replace(/^['"]|['"]$/g, ''); if (f) d.font = f;
  return d;
}
function odfSet(props, d) {
  const o = { ...props };
  const del = (...k) => k.forEach(x => delete o[x]);
  const trio = (a, v) => { o['fo:' + a] = v; o['style:' + a + '-asian'] = v; o['style:' + a + '-complex'] = v; };
  if (d.bold !== undefined) trio('font-weight', d.bold ? 'bold' : 'normal');
  if (d.italic !== undefined) trio('font-style', d.italic ? 'italic' : 'normal');
  if (d.underline !== undefined) {
    if (d.underline) { if (!o['style:text-underline-style'] || o['style:text-underline-style'] === 'none') Object.assign(o, { 'style:text-underline-style': 'solid', 'style:text-underline-type': 'single', 'style:text-underline-width': 'auto', 'style:text-underline-color': 'font-color' }); }
    else { del('style:text-underline-type', 'style:text-underline-width', 'style:text-underline-color'); o['style:text-underline-style'] = 'none'; }
  }
  if (d.strike !== undefined) {
    if (d.strike) { if (!o['style:text-line-through-style'] || o['style:text-line-through-style'] === 'none') Object.assign(o, { 'style:text-line-through-style': 'solid', 'style:text-line-through-type': 'single' }); }
    else { del('style:text-line-through-type'); o['style:text-line-through-style'] = 'none'; }
  }
  if (d.size !== undefined) { const v = fix(d.size) + 'pt'; trio('font-size', v); }
  if (d.color !== undefined) { if (d.color === 'auto') { del('fo:color'); o['style:use-window-font-color'] = 'true'; } else { del('style:use-window-font-color'); o['fo:color'] = '#' + hex6(d.color).toLowerCase(); } }
  if (d.font !== undefined) { del('fo:font-family', 'style:font-family-asian', 'style:font-family-complex', 'style:font-family-generic'); o['style:font-name'] = d.font; o['style:font-name-asian'] = d.font; o['style:font-name-complex'] = d.font; }
  return o;
}
class OdfCtx {
  constructor(xml) {
    this.styles = new Map(); const m = /<office:automatic-styles\b[^>]*>[\s\S]*?<\/office:automatic-styles>/.exec(xml);
    if (m) parseOdfStyles(m[0], this.styles, true);
    this.used = new Set([...xml.matchAll(/style:name="([^"]*)"/g)].map(x => x[1]));
    this.fresh = []; this.fontsNew = []; this.cache = new Map(); this.n = 0;
    this.faces = new Set([...xml.matchAll(/<style:font-face\b[^>]*?style:name="([^"]*)"/g)].map(x => decode(x[1])));
  }
  styleFor(base, d) {
    const key = (base || '') + '|' + JSON.stringify(d); if (this.cache.has(key)) return this.cache.get(key);
    const s = base && this.styles.get('text\u0000' + base);
    const parent = s ? s.parent : base || undefined, props = odfSet(s ? s.props : {}, d);
    let name = null;
    for (const t of this.styles.values()) if (t.family === 'text' && t.parent === parent && sameProps(t.props, props)) { name = t.name; break; }
    if (!name) {
      do name = 'HMPT' + (++this.n); while (this.used.has(name));
      this.used.add(name);
      const attrs = Object.entries(props).map(([k, v]) => ' ' + k + '="' + q(v) + '"').join('');
      this.fresh.push('<style:style style:name="' + name + '" style:family="text"' + (parent ? ' style:parent-style-name="' + q(parent) + '"' : '') + '><style:text-properties' + attrs + '/></style:style>');
      this.styles.set('text\u0000' + name, { name, family: 'text', parent, props, auto: true });
    }
    if (d.font && !this.faces.has(d.font)) { this.faces.add(d.font); this.fontsNew.push('<style:font-face style:name="' + q(d.font) + '" svg:font-family="\'' + q(d.font) + '\'" style:font-pitch="variable"/>'); }
    this.cache.set(key, name); return name;
  }
  finish(xml) {
    if (this.fresh.length) {
      const add = this.fresh.join('');
      if (xml.includes('</office:automatic-styles>')) xml = xml.replace('</office:automatic-styles>', () => add + '</office:automatic-styles>');
      else if (/<office:automatic-styles\s*\/>/.test(xml)) xml = xml.replace(/<office:automatic-styles\s*\/>/, () => '<office:automatic-styles>' + add + '</office:automatic-styles>');
      else xml = xml.replace(/<office:body\b/, () => '<office:automatic-styles>' + add + '</office:automatic-styles><office:body');
    }
    if (this.fontsNew.length) {
      const add = this.fontsNew.join('');
      if (xml.includes('</office:font-face-decls>')) xml = xml.replace('</office:font-face-decls>', () => add + '</office:font-face-decls>');
      else if (/<office:font-face-decls\s*\/>/.test(xml)) xml = xml.replace(/<office:font-face-decls\s*\/>/, () => '<office:font-face-decls>' + add + '</office:font-face-decls>');
      else xml = xml.replace(/<office:automatic-styles\b/, m => '<office:font-face-decls>' + add + '</office:font-face-decls>' + m);
    }
    // a minimal file may not declare the prefixes the new styles use: add them on the root element (a real ODF file has them all)
    if (this.fresh.length || this.fontsNew.length) {
      const NS = { style: 'urn:oasis:names:tc:opendocument:xmlns:style:1.0', fo: 'urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0', svg: 'urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0' };
      xml = xml.replace(/<(office:document-content|office:document-styles|office:document)\b([^>]*?)(\/?)>/, (m, tag, attrs, slash) => {
        let add = ''; for (const [k, v] of Object.entries(NS)) if (!new RegExp('\\sxmlns:' + k + '\\s*=').test(attrs)) add += ' xmlns:' + k + '="' + v + '"';
        return add ? '<' + tag + attrs + add + slash + '>' : m;
      });
    }
    return xml;
  }
}
const sameProps = (a, b) => { const ka = Object.keys(a), kb = Object.keys(b); return ka.length === kb.length && ka.every(k => a[k] === b[k]); };

function formatOdf(xml, cfg, para, W, segs, ctx) {
  const out = []; let group = null; const stack = [];
  const richSet = new Set(cfg.rich || []);
  const spanBase = () => { for (let i = stack.length - 1; i >= 0; i--) if (stack[i].name === 'text:span') return attrOf(stack[i].raw, 'text:style-name'); return undefined; };
  const flush = () => { if (!group) return; out.push('<text:span text:style-name="' + ctx.styleFor(group.base, group.d) + '">' + group.raws.join('') + '</text:span>'); group = null; };
  const emit = (raw, d) => {
    const parent = stack.length ? stack[stack.length - 1] : null;
    if (!d || (parent && richSet.has(parent.name))) { flush(); out.push(raw); return; }
    if (group && group.parent === parent && sameDelta(group.d, d)) group.raws.push(raw);
    else { flush(); group = { parent, d, base: spanBase(), raws: [raw] }; }
  };
  let last = para.ob, any = false;
  for (const t of W.toks) {
    if (!t.counted) { flush(); out.push(t.raw); if (t.k === 'o') stack.push(t); else if (t.k === 'c') { const k = stack.map(s => s.name).lastIndexOf(t.name); if (k >= 0) stack.length = k; } continue; }
    const ds = segs.filter(s => s.e > t.cs && s.s < t.cs + t.len);
    if (ds.length === 1 && !ds[0].d) { emit(t.raw, null); continue; }
    for (const s of ds) {
      const a = Math.max(s.s, t.cs) - t.cs, b = Math.min(s.e, t.cs + t.len) - t.cs, whole = a === 0 && b === t.len;
      let raw = t.raw;
      if (!whole) raw = t.k === 'x' ? encode(t.v.slice(a, b)) : /^<text:s\b/.test(t.raw) ? (b - a === 1 ? '<text:s/>' : '<text:s text:c="' + (b - a) + '"/>') : t.raw;
      if (s.d) any = true;
      emit(raw, s.d);
    }
  }
  flush();
  if (!any) return null;
  // the paragraph's own opening tag (kept verbatim) + rewritten body + its closing tag
  return xml.slice(para.a, para.ob) + out.join('') + xml.slice(W.toks.at(-1)?.b ?? para.ob, para.b);
}
function odfBaseSpans(xml, cfg, para, W, extra) {
  const styles = new Map(); if (extra?.styles) parseOdfStyles(extra.styles, styles, false);
  const m = /<office:automatic-styles\b[^>]*>[\s\S]*?<\/office:automatic-styles>/.exec(xml); if (m) parseOdfStyles(m[0], styles, true);
  if (!m && !styles.size) parseOdfStyles(xml, styles, true);
  const out = [], stack = [], pbase = odfDelta(odfResolve(styles, 'paragraph', attrOf(para.openRaw, 'text:style-name')));
  for (const t of W.toks) {
    if (!t.counted) { if (t.k === 'o') stack.push(t); else if (t.k === 'c') { const k = stack.map(s => s.name).lastIndexOf(t.name); if (k >= 0) stack.length = k; } continue; }
    let d = { ...pbase };
    for (const s of stack) if (s.name === 'text:span') d = { ...d, ...odfDelta(odfResolve(styles, 'text', attrOf(s.raw, 'text:style-name'))) };
    out.push({ s: t.cs, e: t.cs + t.len, d });
  }
  return out;
}

// ---- run-based rewriting (docx, pptx, hwpx) -------------------------------------------------------------------------------
const fixPreserve = body => body.replace(/<w:t(\s[^>]*)?>([^<]*)<\/w:t>/g, (all, at, tx) => (!/xml:space=/.test(at || '') && /^\s|\s$/.test(tx)) ? '<w:t xml:space="preserve"' + (at || '') + '>' + tx + '</w:t>' : all);
function formatRunBased(xml, cfg, para, W, segs, ctx, kind) {
  const runs = findRuns(xml, cfg, W.toks); let out = '', last = para.a, any = false;
  for (const r of runs) {
    const pieces = [];
    for (const s of segs) if (s.e > r.rs && s.s < r.re) pieces.push({ s: Math.max(s.s, r.rs), e: Math.min(s.e, r.re), d: s.d });
    if (!pieces.some(p => p.d)) continue;
    // body tokens of the run (without its property element), cut at the piece edges
    const bodies = pieces.map(() => ''); let buf = [], pi = 0, cum = r.rs, pending = false; const stack = [];
    const cut = () => { bodies[pi] = buf.join('') + [...stack].reverse().map(t => '</' + t.name + '>').join(''); buf = stack.map(t => t.raw); pi++; };
    for (let i = r.i0 + 1; i < r.i1; i++) {
      if (r.rprI && i >= r.rprI[0] && i <= r.rprI[1]) continue;
      const t = W.toks[i];
      if (pending && t.k !== 'c') { cut(); pending = false; }
      if (t.counted) {
        let v = t.v, split = false;
        if (t.k === 'x') {
          while (pi < pieces.length - 1 && cum + v.length > pieces[pi].e) { const n = pieces[pi].e - cum; buf.push(encode(v.slice(0, n))); v = v.slice(n); cum += n; cut(); split = true; }
          buf.push(split ? encode(v) : t.raw); cum += v.length;
        } else { buf.push(t.raw); cum += t.len; }
        if (pi < pieces.length - 1 && cum === pieces[pi].e) pending = true;
        continue;
      }
      buf.push(t.raw);
      if (t.k === 'o') stack.push(t); else if (t.k === 'c') { const k = stack.map(s => s.name).lastIndexOf(t.name); if (k >= 0) stack.length = k; }
    }
    bodies[pi] = buf.join('') + [...stack].reverse().map(t => '</' + t.name + '>').join('');
    const closeRaw = r.close.raw; let built = '';
    pieces.forEach((p, k) => {
      let open = r.open.raw, rpr = r.rpr, body = bodies[k];
      if (p.d) {
        any = true;
        if (kind === 'docx') rpr = docxRpr(r.rpr, p.d);
        else if (kind === 'pptx') rpr = pptxRpr(r.rpr, p.d);
        else { const base = +(attrOf(open, 'charPrIDRef') ?? 0); open = setAttr(open, 'charPrIDRef', ctx.derive(base, p.d)); }
      }
      if (kind === 'docx') body = fixPreserve(body);
      built += open + rpr + body + closeRaw;
    });
    out += xml.slice(last, r.open.a) + built; last = r.close.b;
  }
  return any ? out + xml.slice(last, para.b) : null;
}

const kindOf = cfg => cfg === FORMATS.docx ? 'docx' : cfg === FORMATS.pptx ? 'pptx' : cfg === FORMATS.odf ? 'odf' : cfg === FORMATS.hwpx ? 'hwpx' : null;
function formatSlice(xml, cfg, para, spans, ctx) {
  const kind = kindOf(cfg); if (!kind || para.locked) return null;
  const W = walk(xml, cfg, para); if (W.len !== para.text.length) return null;
  const segs = segments(cleanSpans(spans, W.len), W.len); if (!segs.some(s => s.d)) return null;
  return kind === 'odf' ? formatOdf(xml, cfg, para, W, segs, ctx) : formatRunBased(xml, cfg, para, W, segs, ctx, kind);
}

// ---- public API -------------------------------------------------------------------------------------------------------------
export function applyFormats(xml, cfg, textEdits, fmtByParaIndex, extra = {}) {
  const edits = textEdits || new Map(), kind = kindOf(cfg);
  const fmts = fmtByParaIndex instanceof Map ? fmtByParaIndex : new Map(Object.entries(fmtByParaIndex || {}).map(([k, v]) => [+k, v]));
  const orig = scan(xml, cfg), log = [];
  const x1 = edits.size ? applyEdits(xml, cfg, edits, orig, log) : xml;
  const shiftAt = at => { let off = 0; for (const l of log) { if (l.b <= at) off = l.off; else break; } return off; };
  let ctx = null;
  if (kind === 'hwpx') ctx = extra?.header ? new HwpxHeader(extra.header) : null;
  else if (kind === 'odf') ctx = new OdfCtx(x1);
  if (!kind || !fmts.size || (kind === 'hwpx' && !ctx)) return { xml: x1, extra };
  const paras = new Map(scan(x1, cfg).map(p => [p.a, p])), byI = new Map(orig.map(p => [p.i, p])), jobs = [];
  for (const [i, spans] of fmts) {
    const p0 = byI.get(i); if (!p0 || !spans?.length) continue;
    const ev = edits.get(i); if (ev && typeof ev === 'object' && ev.gone) continue;
    const np = paras.get(p0.a + shiftAt(p0.a)); if (!np) continue;
    const raw = formatSlice(x1, cfg, np, spans, ctx);
    if (raw !== null) jobs.push({ a: np.a, b: np.b, raw });
  }
  jobs.sort((x, y) => y.a - x.a);
  let x2 = x1; for (const j of jobs) x2 = x2.slice(0, j.a) + j.raw + x2.slice(j.b);
  if (kind === 'odf') x2 = ctx.finish(x2);
  return { xml: x2, extra: kind === 'hwpx' ? { ...extra, header: ctx.xml } : extra };
}

const tidyBase = spans => { const o = []; for (const s of spans) { if (!s.d || !Object.keys(s.d).length) continue; const l = o.at(-1); if (l && l.e === s.s && sameDelta(l.d, s.d)) l.e = s.e; else o.push({ ...s }); } return o; };
export function baseSpans(xml, cfg, para, extra) {
  const kind = kindOf(cfg); if (!kind || !para || para.locked) return [];
  const W = walk(xml, cfg, para); if (W.len !== para.text.length) return [];
  if (kind === 'odf') return tidyBase(odfBaseSpans(xml, cfg, para, W, extra));
  const hp = kind === 'hwpx' ? (extra?.header ? hwpxData(extra.header) : null) : null;
  if (kind === 'hwpx' && !hp) return [];
  const out = [];
  for (const r of findRuns(xml, cfg, W.toks)) {
    const d = kind === 'docx' ? docxBase(r.rpr) : kind === 'pptx' ? pptxBase(r.rpr) : hp.get(attrOf(r.open.raw, 'charPrIDRef') ?? '0');
    if (d) out.push({ s: r.rs, e: r.re, d });
  }
  return tidyBase(out);
}

export function fonts(cfg, xmls, extra) {
  const kind = kindOf(cfg), set = new Set(), add = v => { v = v && decode(v).trim(); if (v && !/^[+@]/.test(v)) set.add(v); };
  const list = kind === 'hwpx' ? [extra?.header || ''] : xmls || [];
  for (const x of list) {
    if (kind === 'docx') for (const m of x.matchAll(/<w:rFonts\b[^>]*>/g)) for (const a of ['w:ascii', 'w:hAnsi', 'w:eastAsia', 'w:cs']) add(attrOf(m[0], a));
    else if (kind === 'pptx') for (const m of x.matchAll(/<a:(?:latin|ea|cs)\b[^>]*>/g)) add(attrOf(m[0], 'typeface'));
    else if (kind === 'odf') for (const m of x.matchAll(/<style:font-face\b[^>]*>/g)) add(attrOf(m[0], 'style:name'));
    else if (kind === 'hwpx') for (const m of x.matchAll(/<hh:font\b[^>]*>/g)) add(attrOf(m[0], 'face'));
  }
  return [...set].sort((a, b) => a.localeCompare(b));
}
