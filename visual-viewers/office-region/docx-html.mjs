import {xmlEsc} from '../rebuild/common/bytes.mjs?v=2922f7f6';
import {hexColor, highlightColor} from './colors.mjs?v=7596fc6e';
import {fontSubstitute, SERIF_FACE} from './font-fallback.mjs?v=67bf10ea';
import {TW_PER_PX, EMU_PER_PX, HALF_PT_PER_PX, PX_PER_PT, paraLineHeight} from './office-units.mjs?v=effa3dc7';
// WordprocessingML -> HTML for the page view (MIT, own code, no DOM needed: strings in, strings out).
// Input: small element trees ({n:'w:p',a:{'w:val':..},c:[...]}; text nodes {n:'#',t}) built by word-rich-region.mjs, one top-level
// body block at a time, so memory is bounded by the largest single block, never by the document.
// Drawn: paragraph and run formatting (styles resolved), lists, tables (merged cells, borders, shading), pictures (with crop),
// text boxes, equations (OMML -> MathML), explicit page breaks. Not drawn: headers/footers, footnote text, tab leaders.
export const NS = {
  'http://schemas.openxmlformats.org/wordprocessingml/2006/main': 'w', 'http://purl.oclc.org/ooxml/wordprocessingml/main': 'w',
  'http://schemas.openxmlformats.org/officeDocument/2006/math': 'm', 'http://purl.oclc.org/ooxml/officeDocument/math': 'm',
  'http://schemas.openxmlformats.org/drawingml/2006/main': 'a', 'http://purl.oclc.org/ooxml/drawingml/main': 'a',
  'http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing': 'wp', 'http://purl.oclc.org/ooxml/drawingml/wordprocessingDrawing': 'wp',
  'http://schemas.openxmlformats.org/officeDocument/2006/relationships': 'r', 'http://purl.oclc.org/ooxml/officeDocument/relationships': 'r',
  'urn:schemas-microsoft-com:vml': 'v', 'http://schemas.microsoft.com/office/word/2010/wordprocessingShape': 'wps',
  'http://schemas.openxmlformats.org/markup-compatibility/2006': 'mc', 'http://schemas.openxmlformats.org/drawingml/2006/picture': 'pic',
};
const esc = xmlEsc;
const clean = s => String(s ?? '').replace(/[^\p{L}\p{N} _.,()+-]/gu, '').slice(0, 64);
const kids = (n, name) => (n?.c || []).filter(k => k.n === name);
const first = (n, name) => (n?.c || []).find(k => k.n === name);
const W = (n, k) => n?.a?.['w:' + k];
const on = n => !!n && !['0', 'false', 'off'].includes(W(n, 'val'));
const tw = v => (Number.isFinite(+v) ? +v / TW_PER_PX : 0); // twips -> CSS px
const hex = hexColor;
const merge = (a, b) => Object.assign({}, a, b);
function fontCss(f) {
  const names = [f?.a, f?.e].filter(Boolean).map(clean).filter(Boolean), out = [];
  for (const n of names) { out.push('"' + n + '"'); const m = fontSubstitute(n); if (m) out.push('"' + m + '"'); }
  if (!out.length) return '';
  return out.join(',') + ',' + (names.some(n => SERIF_FACE.test(n)) ? 'serif' : 'sans-serif');
}
const BORDER = { single: 'solid', thick: 'solid', double: 'double', dotted: 'dotted', dashed: 'dashed', dashSmallGap: 'dashed', dotDash: 'dashed', dotDotDash: 'dashed', triple: 'double', wave: 'solid', nil: 'none', none: 'none' };
function border(n) {
  if (!n) return null; const v = W(n, 'val');
  if (!v || v === 'nil' || v === 'none') return 'none';
  const px = Math.max(1, Math.min(8, Math.round((+W(n, 'sz') || 4) / 8 * 4 / 3 * 10) / 10));
  return `${px}px ${BORDER[v] || 'solid'} ${hex(W(n, 'color')) || '#000'}`;
}
function borders(n) { const o = {}; if (n) for (const k of n.c) { const s = k.n.slice(2), side = { start: 'left', end: 'right' }[s] || s; if (['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].includes(side)) o[side] = border(k); } return o; }
const parseR = n => {
  const r = {}; if (!n) return r;
  for (const k of n.c) {
    const v = W(k, 'val');
    switch (k.n) {
      case 'w:b': r.b = on(k); break; case 'w:i': r.i = on(k); break;
      case 'w:u': r.u = !!v && v !== 'none'; break; case 'w:strike': case 'w:dstrike': r.s = on(k); break;
      case 'w:sz': if (Number.isFinite(+v)) r.sz = +v; break; case 'w:color': r.color = v === 'auto' ? '' : hex(v) || r.color; break;
      case 'w:rFonts': r.font = { a: W(k, 'ascii') || W(k, 'hAnsi') || W(k, 'cs'), e: W(k, 'eastAsia') }; break;
      case 'w:highlight': r.hl = v; break; case 'w:shd': r.shd = hex(W(k, 'fill')); break;
      case 'w:vertAlign': r.va = v; break; case 'w:caps': r.caps = on(k); break; case 'w:smallCaps': r.sc = on(k); break;
      case 'w:vanish': r.vanish = on(k); break; case 'w:spacing': if (Number.isFinite(+v)) r.sp = +v; break; case 'w:rStyle': r.rs = v; break;
    }
  }
  return r;
};
const parseP = n => {
  const p = {}; if (!n) return p;
  for (const k of n.c) {
    const v = W(k, 'val');
    switch (k.n) {
      case 'w:jc': p.jc = v; break; case 'w:bidi': p.bidi = on(k); break; case 'w:pStyle': p.ps = v; break; case 'w:pageBreakBefore': p.pbb = on(k); break;
      case 'w:ind': p.ind = defd({ l: W(k, 'left') ?? W(k, 'start'), r: W(k, 'right') ?? W(k, 'end'), fl: W(k, 'firstLine'), h: W(k, 'hanging') }); break;
      case 'w:spacing': p.sp = defd({ b: W(k, 'before'), a: W(k, 'after'), line: W(k, 'line'), rule: W(k, 'lineRule'), bl: W(k, 'beforeLines'), al: W(k, 'afterLines') }); break;
      case 'w:shd': p.shd = hex(W(k, 'fill')); break; case 'w:pBdr': p.bdr = borders(k); break;
      case 'w:numPr': p.num = { id: W(first(k, 'w:numId'), 'val'), lvl: +(W(first(k, 'w:ilvl'), 'val') || 0) }; break;
      case 'w:rPr': p.mark = parseR(k); break; case 'w:sectPr': p.sect = k; break; case 'w:contextualSpacing': p.ctx = on(k); break;
    }
  }
  return p;
};
// Only attributes that are really present: an absent one must not erase the value inherited from the style when the objects are merged.
const defd = o => { for (const k in o) if (o[k] === undefined) delete o[k]; return o; };
const pIndMerge = (a, b) => Object.assign({}, a, b, { ind: Object.assign({}, a?.ind, b?.ind), sp: Object.assign({}, a?.sp, b?.sp) });

// ---- numbering -------------------------------------------------------------------------------------------------------
const ROMAN = [[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']];
const roman = n => { let s = ''; for (const [v, r] of ROMAN) while (n >= v) { s += r; n -= v; } return s; };
const letters = n => { let s = ''; for (; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(97 + (n - 1) % 26) + s; return s; };
function fmtNum(n, f) {
  switch (f) {
    case 'decimalZero': return n < 10 ? '0' + n : '' + n; case 'lowerLetter': return letters(n); case 'upperLetter': return letters(n).toUpperCase();
    case 'lowerRoman': return roman(n); case 'upperRoman': return roman(n).toUpperCase();
    case 'ganada': return '가나다라마바사아자차카타파하'[(n - 1) % 14]; case 'chosung': return 'ㄱㄴㄷㄹㅁㅂㅅㅇㅈㅊㅋㅌㅍㅎ'[(n - 1) % 14];
    case 'decimalEnclosedCircle': case 'decimalEnclosedCircleChinese': return n >= 1 && n <= 20 ? String.fromCharCode(0x2460 + n - 1) : '' + n;
    case 'none': return ''; default: return '' + n;
  }
}
const BULLETS = { '': '•', '': '▪', '': '➢', '': '✓', '': '❖', '': '□', '': '■', '': '○', 'o': '◦', '': '→', '': '•', '': '■' };
const bulletChar = t => BULLETS[t] || (/[-]/.test(t) ? '•' : t);

export function makeConverter({ styles = [], numbering = [], rels = new Map(), defaults = {} } = {}) {
  // ---- styles
  const def = { p: {}, r: {} }, byId = new Map(); let defP = null;
  for (const t of styles) {
    if (t.n === 'w:docDefaults') { def.r = parseR(first(first(t, 'w:rPrDefault'), 'w:rPr')); def.p = parseP(first(first(t, 'w:pPrDefault'), 'w:pPr')); continue; }
    if (t.n !== 'w:style') continue;
    const id = W(t, 'styleId'), type = W(t, 'type'), tp = first(t, 'w:tblPr');
    const s = { type, based: W(first(t, 'w:basedOn'), 'val'), p: parseP(first(t, 'w:pPr')), r: parseR(first(t, 'w:rPr')), tbl: tp ? { b: borders(first(tp, 'w:tblBorders')), mar: first(tp, 'w:tblCellMar') } : null };
    if (id) byId.set(id, s); if (type === 'paragraph' && t.a?.['w:default'] === '1') defP = id;
  }
  const memo = new Map();
  function chain(id, depth = 0) { // merged {p,r,tbl} down the basedOn chain
    if (!id || depth > 12) return { p: {}, r: {}, tbl: null };
    if (memo.has(id)) return memo.get(id);
    const s = byId.get(id); if (!s) return { p: {}, r: {}, tbl: null };
    const b = chain(s.based, depth + 1), out = { p: pIndMerge(b.p, s.p), r: merge(b.r, s.r), tbl: s.tbl ? { b: merge(b.tbl?.b, s.tbl.b), mar: s.tbl.mar || b.tbl?.mar } : b.tbl };
    memo.set(id, out); return out;
  }
  // ---- numbering
  const abs = new Map(), nums = new Map();
  for (const t of numbering) {
    if (t.n === 'w:abstractNum') { const lv = []; for (const l of kids(t, 'w:lvl')) lv[+W(l, 'ilvl') || 0] = { start: +W(first(l, 'w:start'), 'val') || 1, fmt: W(first(l, 'w:numFmt'), 'val') || 'decimal', text: W(first(l, 'w:lvlText'), 'val') ?? '', suff: W(first(l, 'w:suff'), 'val') || 'tab', p: parseP(first(l, 'w:pPr')), r: parseR(first(l, 'w:rPr')) }; abs.set(W(t, 'abstractNumId'), lv); }
    else if (t.n === 'w:num') nums.set(W(t, 'numId'), { abs: W(first(t, 'w:abstractNumId'), 'val'), ov: new Map(kids(t, 'w:lvlOverride').map(o => [+W(o, 'ilvl') || 0, +W(first(o, 'w:startOverride'), 'val')])) });
  }
  const levels = id => abs.get(nums.get(id)?.abs);
  const css = r => { // run properties -> CSS
    const c = [], d = [];
    if (r.vanish) return 'display:none';
    if (r.b) c.push('font-weight:bold'); if (r.i) c.push('font-style:italic');
    if (r.u) d.push('underline'); if (r.s) d.push('line-through'); if (d.length) c.push('text-decoration:' + d.join(' '));
    if (r.sz) c.push('font-size:' + (r.sz / HALF_PT_PER_PX).toFixed(2) + 'px');
    if (r.color) c.push('color:' + r.color);
    const f = fontCss(r.font); if (f) c.push('font-family:' + f);
    const bg = r.hl && r.hl !== 'none' ? highlightColor(r.hl) : r.shd; if (bg) c.push('background:' + bg);
    if (r.va === 'superscript') c.push('vertical-align:super;font-size:.7em'); else if (r.va === 'subscript') c.push('vertical-align:sub;font-size:.7em');
    if (r.caps) c.push('text-transform:uppercase'); if (r.sc) c.push('font-variant:small-caps');
    if (r.sp) c.push('letter-spacing:' + (r.sp / TW_PER_PX).toFixed(2) + 'px');
    return c.join(';');
  };
  const base = merge({ sz: 22 }, def.r);

  // ---- OMML -> MathML
  const mk = (t, x, a = '') => `<${t}${a}>${x}</${t}>`;
  function mtext(s, plain) {
    let o = ''; const re = /(\d+(?:\.\d+)?)|(\p{L})|(\s+)|([\s\S])/gu; let m;
    if (plain && /^\p{L}[\p{L}\d]*$/u.test(s)) return mk('mi', esc(s), ' mathvariant="normal"');
    while ((m = re.exec(s))) o += m[1] ? mk('mn', m[1]) : m[2] ? mk('mi', esc(m[2])) : m[3] ? '' : mk('mo', esc(m[4]));
    return o;
  }
  function mml(n, depth = 0) {
    if (depth > 40) return '';
    const sub = (name) => mml1(first(n, name), depth + 1), ch = k => (k.c || []).filter(x => !x.n.endsWith('Pr') && x.n !== '#').map(x => mml(x, depth + 1)).join('');
    function mml1(x) { return x ? mk('mrow', ch(x)) : mk('mrow', ''); }
    const pr = (t, name) => W(first(first(n, t), 'm:' + name), 'val') ?? first(first(n, t), 'm:' + name)?.a?.['m:val'];
    const mv = (t, name) => { const x = first(first(n, t), 'm:' + name); return x?.a?.['m:val']; };
    switch (n.n) {
      case 'm:r': { const t = kids(n, 'm:t').map(x => (x.c || []).map(y => y.t || '').join('')).join(''); const sty = n.c.find(k => k.n === 'm:rPr'); const plain = mv('m:rPr', 'sty') === 'p' || !!sty && ['p', 'b'].includes(first(sty, 'm:sty')?.a?.['m:val']); return mtext(t, plain); }
      case 'm:f': { const typ = mv('m:fPr', 'type'); return mk('mfrac', sub('m:num') + sub('m:den'), typ === 'noBar' ? ' linethickness="0"' : ''); }
      case 'm:sSup': return mk('msup', sub('m:e') + sub('m:sup'));
      case 'm:sSub': return mk('msub', sub('m:e') + sub('m:sub'));
      case 'm:sSubSup': return mk('msubsup', sub('m:e') + sub('m:sub') + sub('m:sup'));
      case 'm:sPre': return mk('mmultiscripts', sub('m:e') + '<mprescripts/>' + sub('m:sub') + sub('m:sup'));
      case 'm:rad': return mv('m:radPr', 'degHide') === '1' || !first(n, 'm:deg')?.c?.length ? mk('msqrt', sub('m:e')) : mk('mroot', sub('m:e') + sub('m:deg'));
      case 'm:nary': {
        const chr = mv('m:naryPr', 'chr') ?? '∫', lim = mv('m:naryPr', 'limLoc') === 'subSup' || ['∫', '∬', '∭', '∮'].includes(chr), hs = mv('m:naryPr', 'subHide') === '1', hp = mv('m:naryPr', 'supHide') === '1';
        const op = mk('mo', esc(chr), ' largeop="true"'), s = hs ? '' : sub('m:sub'), p = hp ? '' : sub('m:sup'), e = sub('m:e');
        const o = hs && hp ? op : lim ? (hs ? mk('msup', op + p) : hp ? mk('msub', op + s) : mk('msubsup', op + s + p)) : (hs ? mk('mover', op + p) : hp ? mk('munder', op + s) : mk('munderover', op + s + p));
        return mk('mrow', o + e);
      }
      case 'm:d': { const b = mv('m:dPr', 'begChr') ?? '(', e = mv('m:dPr', 'endChr') ?? ')', s = mv('m:dPr', 'sepChr') ?? '|', es = kids(n, 'm:e').map(x => mml1(x)); return mk('mrow', (b ? mk('mo', esc(b), ' stretchy="true"') : '') + es.join(s ? mk('mo', esc(s)) : '') + (e ? mk('mo', esc(e), ' stretchy="true"') : '')); }
      case 'm:func': return mk('mrow', sub('m:fName') + mk('mo', '⁡') + sub('m:e'));
      case 'm:acc': return mk('mover', sub('m:e') + mk('mo', esc(mv('m:accPr', 'chr') ?? '̂')), ' accent="true"');
      case 'm:bar': return mv('m:barPr', 'pos') === 'bot' ? mk('munder', sub('m:e') + mk('mo', '¯')) : mk('mover', sub('m:e') + mk('mo', '¯'));
      case 'm:limLow': return mk('munder', sub('m:e') + sub('m:lim'));
      case 'm:limUpp': return mk('mover', sub('m:e') + sub('m:lim'));
      case 'm:groupChr': return mk('mover', sub('m:e') + mk('mo', esc(mv('m:groupChrPr', 'chr') ?? '⏟')));
      case 'm:m': return mk('mtable', kids(n, 'm:mr').map(r => mk('mtr', kids(r, 'm:e').map(e => mk('mtd', ch(e))).join(''))).join(''));
      case 'm:eqArr': return mk('mtable', kids(n, 'm:e').map(e => mk('mtr', mk('mtd', ch(e)))).join(''));
      case 'm:t': return '';
      default: return ch(n);
    }
  }
  const math = (n, display) => `<math xmlns="http://www.w3.org/1998/Math/MathML"${display ? ' display="block"' : ''}>${mk('mrow', (n.c || []).filter(x => !x.n.endsWith('Pr')).map(x => mml(x)).join(''))}</math>`;

  // ---- pictures, shapes
  const used = new Set(); let ctx = null, inBox = 0; // inBox: inside a text box (its pictures are not editable pictures of the page)
  // Picture edits (pic-scan/docx.mjs): every picture carries which drawing it is (wp:docPr id), inline or anchor, its crop and stacking number.
  const tagPic = (out, a) => (inBox || !out ? out : out.replace(/^<(img|span)\b/, `<$1 data-pic="${esc(String(a.id))}" data-pk="${a.kind}"${a.crop ? ` data-pcrop="${a.crop}"` : ''}${a.z != null ? ` data-pz="${a.z}"` : ''}${a.behind ? ' data-pbehind="1"' : ''}`));
  const EMU = EMU_PER_PX, ext = n => { const e = first(n, 'wp:extent'); return e ? { w: +e.a.cx / EMU, h: +e.a.cy / EMU } : null; };
  function find(n, name, depth = 0) { if (!n || depth > 24) return null; if (n.n === name) return n; for (const k of n.c || []) { const f = find(k, name, depth + 1); if (f) return f; } return null; }
  function imgTag(rid, w, h, crop) {
    const part = rels.get(rid); if (!part) return '';
    used.add(part);
    const sz = (w > 0 && h > 0) ? `width:${w.toFixed(1)}px;height:${h.toFixed(1)}px;` : '';
    if (crop && (crop.l || crop.t || crop.r || crop.b) && w > 0 && h > 0) {
      const fw = 1 - (crop.l + crop.r), fh = 1 - (crop.t + crop.b);
      if (fw > 0.02 && fh > 0.02) return `<span style="display:inline-block;overflow:hidden;position:relative;${sz}vertical-align:bottom"><img alt="" data-p="${esc(part)}" style="position:absolute;max-width:none;width:${(w / fw).toFixed(1)}px;height:${(h / fh).toFixed(1)}px;left:${(-crop.l * w / fw).toFixed(1)}px;top:${(-crop.t * h / fh).toFixed(1)}px"></span>`;
    }
    return `<img alt="" data-p="${esc(part)}" style="${sz}max-width:100%;vertical-align:bottom">`;
  }
  const crop = n => { const s = find(n, 'a:srcRect'); return s ? { l: (+s.a.l || 0) / 1e5, t: (+s.a.t || 0) / 1e5, r: (+s.a.r || 0) / 1e5, b: (+s.a.b || 0) / 1e5 } : null; };
  function box(w, h, label) { return `<span data-x="1" style="display:inline-block;box-sizing:border-box;${w > 0 ? `width:${w.toFixed(0)}px;height:${h.toFixed(0)}px;` : ''}border:1px dashed #bbb;background:#f6f6f6;color:#888;font:12px sans-serif;text-align:center;vertical-align:bottom;overflow:hidden">${esc(label)}</span>`; }
  // "In front of / behind text" pictures (wp:wrapNone): drawn at their own place on the PAGE. The span is absolutely positioned (so it
  // never changes the flow or the page height); the page view (mount-docx-html.mjs) reads the data-ab* values and sets left/top from
  // the page size and margins. Returns '' for anchors it cannot place (unknown relativeFrom): those stay inline as before.
  const H_FROM = new Set(['page', 'margin', 'column', 'leftMargin', 'rightMargin', 'insideMargin', 'outsideMargin']), V_FROM = new Set(['page', 'margin', 'topMargin', 'bottomMargin', 'insideMargin', 'outsideMargin', 'paragraph', 'line']);
  function absAnchor(inl, out) {
    const get = (p, set) => { const from = p?.a?.relativeFrom; if (!set.has(from)) return null; const al = first(p, 'wp:align')?.c?.[0]?.t?.trim(), po = first(p, 'wp:posOffset')?.c?.[0]?.t; if (al) return { from, al }; if (po !== undefined && Number.isFinite(+po)) return { from, off: +po / EMU }; return null; };
    const h = get(first(inl, 'wp:positionH'), H_FROM), v = get(first(inl, 'wp:positionV'), V_FROM);
    if (!h || !v) return '';
    const attr = (k, o) => ` data-ab${k}="${esc(o.from)}" data-ab${k}${o.al ? 'a' : 'o'}="${esc(o.al || o.off.toFixed(2))}"`;
    const behind = inl.a?.behindDoc === '1' || inl.a?.behindDoc === 'true';
    return `<span data-x="1" data-ab="1"${attr('h', h)}${attr('v', v)} style="position:absolute;z-index:${behind ? -1 : 2}${behind ? ';pointer-events:none' : ''}">${out}</span>`;
  }
  function drawing(d, st) {
    const inl = first(d, 'wp:inline') || first(d, 'wp:anchor') || d, e = ext(inl) || { w: 0, h: 0 }, anchored = inl.n === 'wp:anchor';
    let out = '';
    const blip = find(inl, 'a:blip'), tx = find(inl, 'w:txbxContent');
    if (blip && (blip.a['r:embed'] || blip.a['r:link'])) {
      const cr = crop(inl), dp = first(inl, 'wp:docPr'), rh = anchored ? +inl.a?.relativeHeight : null, behind = anchored && (inl.a?.behindDoc === '1' || inl.a?.behindDoc === 'true');
      out = imgTag(blip.a['r:embed'] || blip.a['r:link'], e.w, e.h, cr);
      if (dp?.a?.id != null) out = tagPic(out, { id: dp.a.id, kind: anchored ? 'anchor' : 'inline', crop: cr ? [cr.l, cr.t, cr.r, cr.b].map(v => +v.toFixed(5)).join(',') : '', z: Number.isFinite(rh) ? rh : null, behind });
    }
    else if (tx) { inBox++; try { out = `<span style="display:inline-block;box-sizing:border-box;${e.w ? `width:${e.w}px;` : ''}vertical-align:top;text-align:left;white-space:normal">${blocks(tx.c, 1)}</span>`; } finally { inBox--; } }
    else if (find(inl, 'c:chart') || /chart/.test(JSON.stringify(inl.a || {}))) out = box(e.w, e.h, 'Chart');
    else if (e.w) out = box(e.w, e.h, '');
    if (anchored && out) {
      const wrap = first(inl, 'wp:wrapNone') ? 'none' : first(inl, 'wp:wrapTopAndBottom') ? 'tb' : 'sq';
      if (wrap === 'none') { const a = absAnchor(inl, out); if (a) return a; }
      if (wrap === 'tb') return `<span style="display:block;text-align:center">${out}</span>`;
      if (wrap === 'sq') { const ph = first(inl, 'wp:positionH'), al = first(ph, 'wp:align')?.c?.[0]?.t, off = +first(ph, 'wp:posOffset')?.c?.[0]?.t; const right = al === 'right' || (!al && off / EMU > (ctx.pageW || 794) / 2); return `<span style="float:${right ? 'right' : 'left'};margin:0 8px 4px 0">${out}</span>`; }
    }
    return out;
  }
  function pict(n) {
    const im = find(n, 'v:imagedata'), tx = find(n, 'w:txbxContent'), shp = find(n, 'v:shape') || find(n, 'v:rect') || n;
    const style = shp.a?.style || '', wm = /width:([\d.]+)(pt|px)/.exec(style), hm = /height:([\d.]+)(pt|px)/.exec(style), k = u => (u === 'pt' ? PX_PER_PT : 1);
    const w = wm ? +wm[1] * k(wm[2]) : 0, h = hm ? +hm[1] * k(hm[2]) : 0;
    if (im && im.a['r:id']) return tagPic(imgTag(im.a['r:id'], w, h, null), { id: 'vml:' + (shp.a?.id || im.a['r:id']), kind: 'vml' });
    if (tx) { inBox++; try { return `<span style="display:inline-block;${w ? `width:${w}px;` : ''}border:1px solid #888;vertical-align:top;text-align:left;white-space:normal">${blocks(tx.c, 1)}</span>`; } finally { inBox--; } }
    return w ? box(w, h, '') : '';
  }

  // ---- paragraphs
  function paraProps(pn) {
    const direct = parseP(first(pn, 'w:pPr')), sid = direct.ps || defP, st = chain(sid);
    let p = pIndMerge(pIndMerge(def.p, st.p), direct), r = merge(base, merge(st.r, direct.mark && {}));
    let lvl = null; const num = direct.num ?? st.p.num;
    if (num && num.id && num.id !== '0') { const L = levels(num.id)?.[num.lvl]; if (L) { lvl = { L, id: num.id, i: num.lvl }; if (!direct.ind) p = pIndMerge(p, { ind: L.p.ind }); else p = pIndMerge(pIndMerge(p, { ind: L.p.ind }), { ind: direct.ind }); } }
    return { p, r, lvl, direct, sid };
  }
  function marker(pp, state) {
    const { lvl } = pp; if (!lvl) return '';
    const cnt = state.cnt[lvl.id] || (state.cnt[lvl.id] = []), lv = levels(lvl.id), ov = nums.get(lvl.id)?.ov;
    if (cnt[lvl.i] === undefined) cnt[lvl.i] = (ov?.get(lvl.i) || lv[lvl.i].start) - 1;
    cnt[lvl.i]++; for (let j = lvl.i + 1; j < 10; j++) cnt[j] = undefined;
    const L = lv[lvl.i];
    let t = L.fmt === 'bullet' ? bulletChar(L.text) : L.text.replace(/%(\d)/g, (_, d) => { const j = +d - 1, Lj = lv[j]; return fmtNum(cnt[j] ?? Lj?.start ?? 1, Lj?.fmt || 'decimal'); });
    if (!t) return '';
    const hang = tw(pp.p.ind?.h), rc = merge(pp.r, L.fmt === 'bullet' ? Object.assign({}, L.r, { font: undefined }) : L.r), minw = hang > 0 ? `min-width:${hang.toFixed(1)}px;` : '';
    return `<span data-x="1" style="display:inline-block;${minw}text-indent:0;${css(rc)}">${esc(t)}${L.suff === 'space' ? ' ' : ''}</span>`;
  }
  function paragraph(pn, state, idx) {
    const pp = paraProps(pn), { p } = pp, out = []; let seen = false, before = !!p.pbb, after = false;
    const brk = () => { if (seen) after = true; else before = true; };
    let txt = '', txtCss = '';
    const flush = () => { if (txt) out.push(`<span style="${txtCss}">${esc(txt)}</span>`); txt = ''; };
    function runs(n, rbase, depth) {
      if (depth > 30) return;
      for (const k of n.c) {
        switch (k.n) {
          case 'w:r': run(k, rbase); break;
          case 'w:hyperlink': case 'w:smartTag': case 'w:ins': case 'w:fldSimple': case 'w:sdt': case 'w:sdtContent': case 'w:customXml': runs(k, rbase, depth + 1); break;
          case 'mc:AlternateContent': { const c = first(k, 'mc:Choice') || first(k, 'mc:Fallback'); if (c) runs(c, rbase, depth + 1); break; }
          case 'm:oMath': flush(); out.push(math(k, false)); seen = true; break;
          case 'm:oMathPara': flush(); for (const m of kids(k, 'm:oMath')) out.push(math(m, true)); seen = true; break;
        }
      }
    }
    function run(rn, rbase) {
      const rp = parseR(first(rn, 'w:rPr')), rs = rp.rs ? chain(rp.rs).r : {}, r = merge(merge(rbase, rs), rp), c = css(r);
      if (r.vanish) return;
      const put = s => { if (!s) return; if (txtCss !== c) { flush(); txtCss = c; } txt += s; seen = true; };
      const kidsOf = (n, d = 0) => {
        if (d > 8) return;
        for (const k of n.c) {
          switch (k.n) {
            case 'w:t': put(k.c.map(x => x.t || '').join('')); break;
            case 'w:tab': case 'w:ptab': put('\t'); break;
            case 'w:noBreakHyphen': put('‑'); break; case 'w:softHyphen': break;
            case 'w:br': case 'w:cr': if (W(k, 'type') === 'page') { flush(); brk(); } else { flush(); out.push('<br>'); } break;
            case 'w:lastRenderedPageBreak': flush(); brk(); break;
            case 'w:sym': { const ch = parseInt(W(k, 'char') || '', 16); if (ch) put(bulletChar(String.fromCharCode(ch))); break; }
            case 'w:footnoteReference': case 'w:endnoteReference': flush(); out.push(`<sup data-x="1" style="${c}">${++state.fn}</sup>`); seen = true; break;
            case 'w:drawing': flush(); out.push(drawing(k, state)); seen = true; break;
            case 'w:pict': flush(); out.push(pict(k)); seen = true; break;
            case 'w:object': flush(); out.push(pict(k)); seen = true; break;
            case 'mc:AlternateContent': { const ch = first(k, 'mc:Choice') || first(k, 'mc:Fallback'); if (ch) kidsOf(ch, d + 1); break; }
          }
        }
      };
      kidsOf(rn);
    }
    runs(pn, pp.r, 0); flush();
    const mk0 = marker(pp, state);
    const sp = p.sp || {}, ind = p.ind || {}, st = [];
    // Right-to-left paragraph (w:bidi): the base direction flips and, as in Word/LibreOffice, "left"/"right" and the left/right indents mean start/end.
    const rtl = !!p.bidi; if (rtl) st.push('direction:rtl');
    if (p.jc) { const j = { center: 'center', right: rtl ? 'left' : 'right', end: rtl ? 'left' : 'right', both: 'justify', distribute: 'justify', left: rtl ? 'right' : 'left', start: rtl ? 'right' : 'left' }[p.jc]; if (j) st.push('text-align:' + j); }
    const l = tw(ind.l), rr = tw(ind.r), fl = tw(ind.fl), h = tw(ind.h);
    const [padS, padE] = rtl ? ['padding-right', 'padding-left'] : ['padding-left', 'padding-right'];
    if (l + h) st.push(`${padS}:${(l).toFixed(1)}px`); if (rr) st.push(`${padE}:${rr.toFixed(1)}px`);
    if (h) st.push(`text-indent:-${h.toFixed(1)}px`); else if (fl) st.push(`text-indent:${fl.toFixed(1)}px`);
    const sb = sp.b !== undefined ? tw(sp.b) : 0, sa = sp.a !== undefined ? tw(sp.a) : 0;
    if (sb) st.push(`margin-top:${sb.toFixed(1)}px`); if (sa) st.push(`margin-bottom:${sa.toFixed(1)}px`);
    // Shared rule (office-units.paraLineHeight): "auto" spacing is a multiple of single spacing, single = 1.2.
    const line = +sp.line, L = line > 0 ? paraLineHeight(line, sp.rule) : null;
    if (L) st.push(L.exact ? `line-height:${tw(L.exact).toFixed(1)}px` : L.atLeast ? `min-height:${tw(L.atLeast).toFixed(1)}px;line-height:1.25` : `line-height:${L.multiple.toFixed(3)}`);
    else st.push('line-height:1.2');
    if (p.shd) st.push('background:' + p.shd);
    for (const [s, v] of Object.entries(p.bdr || {})) if (['top', 'left', 'bottom', 'right'].includes(s) && v) st.push(`border-${s}:${v}`);
    st.push(css(pp.r));
    const inner = out.join('');
    const empty = !inner && !mk0 ? `<span style="${css(merge(pp.r, pp.direct.mark || {}))}">​</span>` : '';
    const sect = pp.direct.sect;
    return { html: `<p data-i="${idx}" style="margin:0;white-space:pre-wrap;overflow-wrap:anywhere;tab-size:48px;${st.filter(Boolean).join(';')}">${mk0}${inner}${empty}</p>`, before, after, sect };
  }

  // ---- tables
  function table(tn, state, depth) {
    if (depth > 6) return '';
    const pr = first(tn, 'w:tblPr'), grid = kids(first(tn, 'w:tblGrid'), 'w:gridCol').map(g => tw(W(g, 'w')));
    const sid = W(first(pr, 'w:tblStyle'), 'val'), sty = chain(sid || undefined), bd = merge(sty.tbl?.b, borders(first(pr, 'w:tblBorders')));
    const mar = { top: 0, left: 7.2, bottom: 0, right: 7.2 };
    for (const m of [sty.tbl?.mar, first(pr, 'w:tblCellMar')]) if (m) for (const k of m.c) { const s = { start: 'left', end: 'right' }[k.n.slice(2)] || k.n.slice(2); if (s in mar) mar[s] = tw(W(k, 'w')); }
    const tblW = first(pr, 'w:tblW'), total = grid.reduce((a, b) => a + b, 0);
    let width = ''; if (W(tblW, 'type') === 'pct' && +W(tblW, 'w') > 0) width = `width:${(+W(tblW, 'w') / 50).toFixed(1)}%;`; else if (total) width = `width:${total.toFixed(1)}px;`;
    const jc = W(first(pr, 'w:jc'), 'val'), ind = tw(W(first(pr, 'w:tblInd'), 'w'));
    const rows = [];
    for (const tr of kids(tn, 'w:tr')) {
      const row = { tr, cells: [] }; let pos = +W(first(first(tr, 'w:trPr'), 'w:gridBefore'), 'val') || 0;
      for (const tc of kids(tr, 'w:tc')) { const tp = first(tc, 'w:tcPr'), span = +W(first(tp, 'w:gridSpan'), 'val') || 1, vm = first(tp, 'w:vMerge'); row.cells.push({ tc, tp, col: pos, span, vm: vm ? (W(vm, 'val') === 'restart' ? 'restart' : 'cont') : null, rs: 1 }); pos += span; }
      rows.push(row);
    }
    rows.forEach((row, ri) => { for (const c of row.cells) if (c.vm === 'restart') { for (let j = ri + 1; j < rows.length; j++) { const m = rows[j].cells.find(x => x.col === c.col && x.vm === 'cont'); if (!m) break; m.skip = true; c.rs++; } } });
    const ncols = Math.max(grid.length, ...rows.map(r => r.cells.reduce((a, c) => Math.max(a, c.col + c.span), 0)), 1);
    const rtlTable = !!first(pr, 'w:bidiVisual'); // columns run right to left; the cell text direction stays with the paragraphs
    let h = `<table style="${rtlTable ? 'direction:rtl;' : ''}border-collapse:collapse;table-layout:${grid.length ? 'fixed' : 'auto'};${width}${jc === 'center' ? 'margin-left:auto;margin-right:auto;' : jc === 'right' ? 'margin-left:auto;' : ind ? `margin-left:${ind.toFixed(1)}px;` : ''}">`;
    if (grid.length) h += '<colgroup>' + grid.map(g => `<col style="width:${g.toFixed(1)}px">`).join('') + '</colgroup>';
    h += '<tbody>';
    rows.forEach((row, ri) => {
      const trp = first(row.tr, 'w:trPr'), hh = first(trp, 'w:trHeight'); h += `<tr${hh && +W(hh, 'val') ? ` style="height:${tw(W(hh, 'val')).toFixed(1)}px"` : ''}>`;
      for (const c of row.cells) {
        if (c.skip) continue;
        const cb = borders(first(c.tp, 'w:tcBorders')), st = [];
        const last = c.col + c.span >= ncols, bottom = ri + c.rs >= rows.length;
        const sides = { top: ri === 0 ? bd.top : bd.insideH, bottom: bottom ? bd.bottom : bd.insideH, left: c.col === 0 ? bd.left : bd.insideV, right: last ? bd.right : bd.insideV };
        for (const s of ['top', 'left', 'bottom', 'right']) { const v = cb[s] ?? sides[s]; if (v) st.push(`border-${s}:${v}`); }
        const fill = hex(W(first(c.tp, 'w:shd'), 'fill')); if (fill) st.push('background:' + fill);
        const va = W(first(c.tp, 'w:vAlign'), 'val'); st.push('vertical-align:' + (va === 'center' ? 'middle' : va === 'bottom' ? 'bottom' : 'top'));
        const cm = first(c.tp, 'w:tcMar'), m = { ...mar }; if (cm) for (const k of cm.c) { const s = { start: 'left', end: 'right' }[k.n.slice(2)] || k.n.slice(2); if (s in m) m[s] = tw(W(k, 'w')); }
        st.push(`padding:${m.top}px ${m.right}px ${m.bottom}px ${m.left}px`, 'overflow-wrap:anywhere');
        const tcW = first(c.tp, 'w:tcW'); if (!grid.length && W(tcW, 'type') === 'dxa') st.push(`width:${tw(W(tcW, 'w')).toFixed(1)}px`);
        const inner = blocks(c.tc.c, depth + 1, state);
        h += `<td${c.span > 1 ? ` colspan="${c.span}"` : ''}${c.rs > 1 ? ` rowspan="${c.rs}"` : ''} style="${st.join(';')}${rtlTable ? ';direction:ltr' : ''}"><div style="display:flex;flex-direction:column">${inner || '<p style="margin:0">​</p>'}</div></td>`;
      }
      h += '</tr>';
    });
    return h + '</tbody></table>';
  }

  // ---- blocks. `pIdx` is the running paragraph counter (every w:p start tag in document order, like doc-edit-xml.scan).
  let pIdx = 0, curState = null;
  const count = n => { let c = 0; const w = x => { if (x.n === 'w:p') c++; for (const k of x.c || []) w(k); }; w(n); return c; };
  function blocks(list, depth = 0, state = curState) {
    let h = '';
    for (const k of list || []) {
      if (k.n === 'w:p') { const r = paragraph(k, state, pIdx); pIdx += count(k); h += r.html; }
      else if (k.n === 'w:tbl') { const at = pIdx; pIdx += count(k); const save = pIdx; pIdx = at; h += table(k, state, depth); pIdx = save; }
      else if (k.n === 'w:sdt') h += blocks(first(k, 'w:sdtContent')?.c, depth + 1, state);
      else if (k.n === 'mc:AlternateContent') h += blocks((first(k, 'mc:Choice') || first(k, 'mc:Fallback'))?.c, depth + 1, state);
      else if (k.c) pIdx += count(k);
    }
    return h;
  }
  // Paragraph numbering inside a table: tables count paragraphs in cell order, so the paragraph index is assigned in order.
  function topBlock(node, state, startIdx) {
    pIdx = startIdx; curState = state; ctx = {}; used.clear();
    if (node.n === 'w:p') { const r = paragraph(node, state, pIdx); pIdx += count(node); return { html: r.html, before: r.before, after: r.after, sect: r.sect, pCount: pIdx - startIdx, used: [...used] }; }
    if (node.n === 'w:tbl') { const html = table(node, state, 0); return { html, before: false, after: false, pCount: count(node), used: [...used] }; }
    if (node.n === 'w:sdt') { const html = blocks(first(node, 'w:sdtContent')?.c, 1, state); return { html, before: false, after: false, pCount: count(node), used: [...used] }; }
    return { html: '', before: false, after: false, pCount: count(node), used: [] };
  }
  return { topBlock, count, baseSize: base.sz / HALF_PT_PER_PX };
}
export const pageProps = sect => {
  const sz = first(sect, 'w:pgSz'), mar = first(sect, 'w:pgMar'), cols = first(sect, 'w:cols');
  const o = W(sz, 'orient') === 'landscape', w = tw(W(sz, 'w')) || 794, h = tw(W(sz, 'h')) || 1123;
  return { w: Math.round(w), h: Math.round(h), l: tw(W(mar, 'left') ?? 1440), r: tw(W(mar, 'right') ?? 1440), t: tw(W(mar, 'top') ?? 1440), b: tw(W(mar, 'bottom') ?? 1440), cols: +W(cols, 'num') || 1, type: W(first(sect, 'w:type'), 'val') || 'nextPage', land: o };
};
