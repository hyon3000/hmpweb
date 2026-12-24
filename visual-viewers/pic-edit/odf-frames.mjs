// OpenDocument pictures: ONE reader of content.xml (or a flat ODF file) for the scanner (pic-scan/odf.mjs), the writer (pic-edit/odf.mjs)
// and the tests. Pure strings, no DOM, so it runs in Node too. Positions are string offsets into the XML you gave, so edits can be
// applied from the end of the text to the start without re-reading.
// A "picture frame" is a draw:frame whose child is draw:image (no text box, no OLE object).

const TAG = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|<![A-Za-z][^>]*>|<(\/?)([A-Za-z_][\w:.-]*)((?:"[^"]*"|'[^']*'|[^>"'])*?)(\/?)>/g;
const ATTR = /([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
const SHAPES = new Set(['draw:frame', 'draw:g', 'draw:rect', 'draw:ellipse', 'draw:circle', 'draw:line', 'draw:polyline', 'draw:polygon', 'draw:path', 'draw:custom-shape',
  'draw:connector', 'draw:caption', 'draw:measure', 'draw:control', 'draw:regular-polygon', 'dr3d:scene', 'draw:page-thumbnail']);
const SKIP_BODY = new Set(['office:master-styles', 'office:styles', 'office:automatic-styles', 'office:font-face-decls', 'office:scripts']);

export const unxml = s => String(s).replace(/&(#x[0-9a-f]+|#\d+|lt|gt|amp|quot|apos);/gi, (m, e) => {
  e = e.toLowerCase();
  if (e[0] === '#') { const c = e[1] === 'x' ? parseInt(e.slice(2), 16) : +e.slice(1); try { return String.fromCodePoint(c); } catch { return m; } }
  return { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" }[e];
});
export const xmlEsc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
export function attrsOf(raw) {
  const o = Object.create(null); ATTR.lastIndex = 0; let m;
  while ((m = ATTR.exec(raw))) o[m[1]] = unxml(m[2] ?? m[3]);
  return o;
}
// "3.5cm" -> pt. null when it is not an absolute length (em, %, empty).
const UNIT = { cm: 72 / 2.54, mm: 72 / 25.4, in: 72, pt: 1, pc: 12, px: 0.75 };
export function lenPt(s) {
  const m = /^\s*([+-]?(?:\d+(?:\.\d*)?|\.\d+))\s*(cm|mm|in|pt|pc|px)\s*$/.exec(s ?? ''); if (!m) return null;
  const v = parseFloat(m[1]) * UNIT[m[2]]; return Number.isFinite(v) ? v : null;
}
export const ptStr = v => `${+(+v).toFixed(3)}pt`;
export const inStr = v => `${+(+v).toFixed(4)}in`;

// Replace / add / remove attributes in ONE open tag text ("<draw:frame a=\"1\" ...>"). value null removes it.
export function setAttrs(tag, changes) {
  let t = tag;
  for (const [k, v] of Object.entries(changes)) {
    const re = new RegExp(`(\\s)${k.replace(/[.*+?^${}()|[\]\\:]/g, '\\$&')}\\s*=\\s*(?:"[^"]*"|'[^']*')`);
    if (v == null) { t = t.replace(re, ''); continue; }
    const piece = `${k}="${xmlEsc(v)}"`;
    if (re.test(t)) t = t.replace(re, (_, sp) => sp + piece);
    else t = t.replace(/\s*(\/?)>$/, (_, sl) => ` ${piece}${sl}>`);
  }
  return t;
}

// fo:clip="rect(t, r, b, l)" -> { t, r, b, l } in pt, or null (auto / unreadable)
export function parseClip(v) {
  const m = /^\s*rect\(\s*([^,)\s]+)[\s,]+([^,)\s]+)[\s,]+([^,)\s]+)[\s,]+([^,)\s]+)\s*\)\s*$/.exec(v ?? ''); if (!m) return null;
  const a = m.slice(1, 5).map(x => (x === 'auto' ? 0 : lenPt(x))); if (a.some(x => x == null)) return null;
  return { t: a[0], r: a[1], b: a[2], l: a[3] };
}

// Pixel size and dpi of a PNG / JPEG (the dpi LibreOffice uses for the picture's own size); others: null.
export function imageDims(b) {
  if (!b || b.length < 24) return null;
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength), n = b.length;
  if (dv.getUint32(0) === 0x89504e47 && dv.getUint32(4) === 0x0d0a1a0a) {
    const o = { mime: 'image/png', w: dv.getUint32(16), h: dv.getUint32(20), dpiX: 96, dpiY: 96 };
    for (let p = 8; p + 12 <= n;) {
      const len = dv.getUint32(p), t = String.fromCharCode(b[p + 4], b[p + 5], b[p + 6], b[p + 7]);
      if (t === 'pHYs' && b[p + 16] === 1 && dv.getUint32(p + 8) > 0 && dv.getUint32(p + 12) > 0) { o.dpiX = dv.getUint32(p + 8) * 0.0254; o.dpiY = dv.getUint32(p + 12) * 0.0254; break; }
      if (t === 'IDAT' || t === 'IEND') break;
      p += 12 + len;
    }
    return o;
  }
  if (b[0] === 0xff && b[1] === 0xd8) {
    const o = { mime: 'image/jpeg', w: 0, h: 0, dpiX: 96, dpiY: 96 };
    for (let p = 2; p + 4 <= n;) {
      if (b[p++] !== 0xff) break; while (p < n && b[p] === 0xff) p++; const m = b[p++];
      if (m === 0xd9 || m === 0xda) break; if (m === 0x01 || (m >= 0xd0 && m <= 0xd7)) continue;
      if (p + 2 > n) break; const len = dv.getUint16(p);
      if (m === 0xe0 && len >= 16 && b[p + 2] === 0x4a && b[p + 3] === 0x46 && b[p + 4] === 0x49 && b[p + 5] === 0x46) {   // JFIF
        const u = b[p + 9], x = dv.getUint16(p + 10), y = dv.getUint16(p + 12);
        if (x > 0 && y > 0) { if (u === 1) { o.dpiX = x; o.dpiY = y; } else if (u === 2) { o.dpiX = x * 2.54; o.dpiY = y * 2.54; } }
      }
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc && len >= 8) { o.h = dv.getUint16(p + 3); o.w = dv.getUint16(p + 5); }
      p += len;
    }
    return o.w > 0 && o.h > 0 ? o : null;
  }
  return null;
}
// The picture's own width / height in pt (what fo:clip lengths are measured against).
export const naturalPt = d => ({ w: d.w / d.dpiX * 72, h: d.h / d.dpiY * 72 });
export function cropFromClip(clip, d) {
  if (!clip || !d) return { l: 0, t: 0, r: 0, b: 0 };
  const n = naturalPt(d), f = (v, s) => Math.max(0, Math.min(0.95, v / s)) || 0;
  return { l: f(clip.l, n.w), t: f(clip.t, n.h), r: f(clip.r, n.w), b: f(clip.b, n.h) };
}
export function clipFromCrop(c, d) {
  const n = naturalPt(d), f = (v, s) => (c && c[v] > 0 ? c[v] * s : 0);
  return `rect(${inStr(f('t', n.h) / 72)}, ${inStr(f('r', n.w) / 72)}, ${inStr(f('b', n.h) / 72)}, ${inStr(f('l', n.w) / 72)})`;
}

// ---- the reader ---------------------------------------------------------------------------------------------------------
// parseOdf(xml) -> {
//   kind: 'text' | 'presentation' | 'drawing' | 'spreadsheet' | null,
//   frames: [{ idx, a, b, oe (end of the open tag), tag (open tag text), name, styleName, anchor, pageNum, x, y, w, h (pt or null), z (explicit or null),
//              page (draw:page index or null), para (text paragraph number, 1-based, or null), href, bin: {from,to}|null, transform, nested, grouped, linked,
//              shape (its entry in shapes) }],
//   shapes: [{ a, oe, tag, z, scope, order, frame|null }]   // every top-level drawn object, in document order (the stacking order space)
//   styles: Map(name -> { name, a, b, oe, tag, selfClose, gp: { a, oe, tag, selfClose } | null, parent }),
//   autoEnd: offset of </office:automatic-styles> (or -1), bodyAt: offset of <office:body>, pages: count of draw:page in the body }
export function parseOdf(xml) {
  const frames = [], shapes = [], styles = new Map(), stack = [], pageList = [];
  let kind = null, bodyAt = -1, autoEnd = -1, autoEmptyAt = -1, pages = 0, paras = 0, page = null, inBody = false, skip = 0, paraDepth = -1;
  function close(e, endPos, closeAt) {
    if (e.name === 'office:automatic-styles' && !e.self && !inBody) autoEnd = closeAt;
    if (SKIP_BODY.has(e.name) && !e.self) skip--;
    if (e.name === 'office:body') inBody = false;
    if (e.name === 'style:style') { const st = styles.get(attrsOf(e.raw)['style:name']); if (st && !st.b) st.b = endPos; }
    if (e.name === 'draw:page' && !stack.some(x => x.name === 'draw:page') && inBody) pageList.push({ a: e.a, oe: e.oe, close: closeAt, b: endPos, self: e.self });
    if (e.name === 'draw:page' && page != null && !stack.some(x => x.name === 'draw:page')) page = null;
    if ((e.name === 'text:p' || e.name === 'text:h') && e.depth === paraDepth) paraDepth = -1;
    if (e.binFor) e.binFor.bin = { from: e.oe, to: closeAt };
    if (e.frame && e.frame.hasImage && !e.frame.bad) {
      const at = attrsOf(e.raw), f = e.frame;
      const fr = { idx: frames.length, a: e.a, b: endPos, oe: e.oe, tag: xml.slice(e.a, e.oe), name: at['draw:name'] ?? '', styleName: at['draw:style-name'] ?? null, anchor: at['text:anchor-type'] ?? null,
        pageNum: at['text:anchor-page-number'] != null ? +at['text:anchor-page-number'] : null,
        x: lenPt(at['svg:x']), y: lenPt(at['svg:y']), w: lenPt(at['svg:width']), h: lenPt(at['svg:height']), z: /^\d+$/.test(at['draw:z-index'] ?? '') ? +at['draw:z-index'] : null,
        page: f.page, para: f.para, href: f.href, bin: f.bin, transform: at['draw:transform'] ?? null, nested: f.nested, grouped: f.grouped, linked: f.linked, shape: null };
      // the shape entry that starts at this frame (a frame inside draw:a / draw:g has its own entry only when it is top level)
      fr.shape = shapes.find(s => s.a === e.a) ?? null; if (fr.shape) fr.shape.frame = fr;
      frames.push(fr);
    }
  }
  TAG.lastIndex = 0; let m;
  while ((m = TAG.exec(xml))) {
    if (m[2] === undefined) continue;
    const name = m[2], end = m.index + m[0].length;
    if (m[1]) {   // closing tag
      let i = stack.length - 1; while (i >= 0 && stack[i].name !== name) i--;
      if (i < 0) continue;
      while (stack.length > i + 1) close(stack.pop(), m.index, m.index);
      close(stack.pop(), end, m.index);
      continue;
    }
    const el = { name, a: m.index, oe: end, raw: m[3], self: !!m[4], depth: stack.length };
    if (name === 'office:automatic-styles' && el.self && !inBody) autoEmptyAt = m.index;
    if (name === 'office:body') { bodyAt = m.index; inBody = true; }
    if (inBody && !skip) {
      if (name === 'office:text' || name === 'office:presentation' || name === 'office:drawing' || name === 'office:spreadsheet') kind = name.slice(7);
      if (name === 'draw:page' && (kind === 'presentation' || kind === 'drawing') && !stack.some(e => e.name === 'draw:page')) { page = pages++; }
      if ((name === 'text:p' || name === 'text:h') && paraDepth < 0) { paras++; paraDepth = stack.length; }
    }
    if (SKIP_BODY.has(name) && !el.self) skip++;
    // style elements (content.xml automatic styles, or flat ODF office:automatic-styles / office:styles)
    if (name === 'style:style' || name === 'style:graphic-properties') {
      if (name === 'style:style') { const at = attrsOf(m[3]); if (at['style:family'] === 'graphic' || at['style:family'] === 'presentation') styles.set(at['style:name'], { name: at['style:name'], a: m.index, oe: end, tag: m[0], selfClose: el.self, gp: null, parent: at['style:parent-style-name'] || null, family: at['style:family'], auto: stack.some(e => e.name === 'office:automatic-styles') }); }
      else { const par = stack[stack.length - 1]; if (par?.name === 'style:style') { const s = styles.get(attrsOf(par.raw)['style:name']); if (s && !s.gp) s.gp = { a: m.index, oe: end, tag: m[0], selfClose: el.self }; } }
    }
    if (inBody && !skip) {
      const par = stack[stack.length - 1];
      if (name === 'draw:frame') {
        const anc = stack.filter(e => e.name === 'draw:frame'), gp = stack.some(e => e.name === 'draw:g');
        el.frame = { nested: anc.length > 0, grouped: gp, linked: !!stack.length && stack[stack.length - 1].name === 'draw:a', page, para: paraDepth >= 0 ? paras : null, hasImage: false, bad: false, href: null, bin: null };
        if (anc.length) anc[anc.length - 1].frame.bad = true;   // a frame holding a frame is a text frame
      }
      if (name === 'draw:image' && par?.name === 'draw:frame' && par.frame) { par.frame.hasImage = true; par.frame.href = attrsOf(m[3])['xlink:href'] ?? null; }
      if (par?.frame && (name === 'draw:text-box' || name === 'draw:object' || name === 'draw:object-ole' || name === 'draw:applet' || name === 'draw:plugin' || name === 'draw:floating-frame')) par.frame.bad = true;
      if (name === 'office:binary-data' && par?.name === 'draw:image') { const fr = stack[stack.length - 2]; if (fr?.frame) el.binFor = fr.frame; }
      if (SHAPES.has(name) && !stack.some(e => SHAPES.has(e.name))) {
        const at = attrsOf(m[3]);
        el.shape = { a: m.index, oe: end, tag: m[0], name, z: at['draw:z-index'] != null && /^\d+$/.test(at['draw:z-index']) ? +at['draw:z-index'] : null, scope: kind === 'presentation' || kind === 'drawing' ? page : 'doc', order: shapes.length, frame: null };
        shapes.push(el.shape);
      }
    }
    if (el.self) { close(el, end, end); } else stack.push(el);

  }
  return { kind, frames, shapes, styles, pageList, autoEnd, autoEmptyAt, bodyAt, pages };
}

// unique draw:name -> 'n:<name>', else 'i:<index among picture frames>'
export function assignIds(frames, exclude = null) {
  const count = new Map(); for (const f of frames) if (f.name) count.set(f.name, (count.get(f.name) || 0) + 1);
  let k = 0; const out = new Map();
  for (const f of frames) {
    const skipIt = exclude?.has(f.name);
    const id = f.name && count.get(f.name) === 1 ? 'n:' + f.name : 'i:' + (skipIt ? 'x' + f.idx : k);
    if (!skipIt) k++;
    out.set(f, id);
  }
  return out;
}
// Effective stacking value of a shape in its scope (explicit z-index, else document order inside the scope)
export function stackOrder(shapes, scope) {
  const list = shapes.filter(s => s.scope === scope);
  return list.map((s, i) => ({ s, i, z: s.z ?? i })).sort((p, q) => p.z - q.z || p.i - q.i).map(e => e.s);
}
