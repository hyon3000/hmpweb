// Legacy PowerPoint (.ppt, MS-PPT in an MS-CFB container) -> editable slide model.
// Container access reuses the viewer's cfb-range.mjs. The record walker, persist-directory resolution,
// OfficeArt (Escher) shape parsing and text-style decoding are new, written from the public MS-PPT / MS-ODRAWING
// layouts and checked against files produced by LibreOffice.
import { openCfb } from '../../office-region/cfb-range.mjs?v=2bd701e9';
import { EditLimitError, readStream, toBlob, u16, i16, u32, i32, dibToBmp, inflate, sniffImage, imageSize, colorFromBgr } from '../common/bytes.mjs?v=2922f7f6';

export const limits = Object.freeze({
  maxBytes: 48 * 1024 * 1024,
  maxSlides: 500,
  maxShapesPerSlide: 2000,
  maxMediaBytes: 64 * 1024 * 1024,
});
export const TOO_BIG = 'This PowerPoint file is too large to edit here (limit 48 MB). You can still view it normally.';
const U = 576; // master units per inch
const utf16 = new TextDecoder('utf-16le'), cp1252 = new TextDecoder('windows-1252');

class Rec {
  constructor(buf, p, limit) {
    if (p + 8 > limit) throw new Error('PPT record header');
    const v = u16(buf, p);
    this.ver = v & 15; this.inst = v >>> 4; this.type = u16(buf, p + 2); this.len = u32(buf, p + 4);
    this.p = p + 8; this.end = this.p + this.len; this.at = p;
    if (this.end > limit) throw new Error('PPT record size');
    this.buf = buf;
  }
  data() { return this.buf.subarray(this.p, this.end); }
}
function* kids(buf, rec) { for (let p = rec.p; p + 8 <= rec.end;) { const r = new Rec(buf, p, rec.end); yield r; p = r.end; } }

function colorOf(v, scheme) {
  const r = v & 255, f = v >>> 24;
  if (f & 0x08) return scheme?.[r] ?? null;
  if (f & 0x10) return null;
  return colorFromBgr(v);
}

export async function load(fileOrBytes, { signal } = {}) {
  const file = toBlob(fileOrBytes);
  if (file.size > limits.maxBytes) throw new EditLimitError(TOO_BIG);
  const cfb = await openCfb(file, signal);
  const pd = await readStream(await cfb.open('PowerPoint Document'), limits.maxBytes);
  const cu = await readStream(await cfb.open('Current User'), 4096);
  if (!pd || !cu) throw new Error('This does not look like a PowerPoint presentation.');
  if (cu.length < 20 || u32(cu, 12) !== 0xe391c05f) throw new Error('This PowerPoint file is password protected or uses an unsupported format, so it cannot be edited.');
  const pictures = await readStream(await cfb.open('Pictures'), limits.maxBytes);
  const warnings = [];

  // ---- persist directory chain (newest edit wins) ----
  const persist = new Map();
  let editAt = u32(cu, 16), docId = null;
  for (let n = 0; n < 100000 && editAt; n++) {
    const e = new Rec(pd, editAt, pd.length);
    if (e.type !== 4085 || e.len < 28) throw new Error('PPT edit record');
    const prev = u32(pd, e.p + 8), dir = new Rec(pd, u32(pd, e.p + 12), pd.length);
    if (docId === null) docId = u32(pd, e.p + 16);
    for (let p = dir.p; p + 4 <= dir.end;) {
      const x = u32(pd, p); p += 4;
      const first = x & 0xfffff, cnt = x >>> 20;
      if (p + cnt * 4 > dir.end) throw new Error('PPT persist run');
      for (let i = 0; i < cnt; i++) if (!persist.has(first + i)) persist.set(first + i, u32(pd, p + i * 4));
      p += cnt * 4;
    }
    if (!prev) break;
    if (prev >= editAt) throw new Error('PPT edit cycle');
    editAt = prev;
  }
  const doc = new Rec(pd, persist.get(docId) ?? -1, pd.length);
  if (doc.type !== 1000) throw new Error('PPT document container');

  // ---- document-level: slide size, fonts, picture store, slide / master lists ----
  let slideW = 5760, slideH = 4320;
  const fonts = [], bse = [], slideRefs = [], masterRefs = new Map();
  const findAll = (rec, type, out, depth = 0) => { for (const r of kids(pd, rec)) { if (r.type === type) out.push(r); else if (r.ver === 15 && depth < 8) findAll(r, type, out, depth + 1); } return out; };
  for (const r of kids(pd, doc)) {
    if (r.type === 1001) { slideW = i32(pd, r.p) || slideW; slideH = i32(pd, r.p + 4) || slideH; }
    else if (r.type === 1010) for (const f of findAll(r, 4023, [])) { let e = f.p; while (e + 1 < f.p + 64 && (pd[e] || pd[e + 1])) e += 2; fonts.push(utf16.decode(pd.subarray(f.p, e))); }
    else if (r.type === 1035) for (const store of findAll(r, 0xf001, [])) for (const b of kids(pd, store)) if (b.type === 0xf007) bse.push({ fo: u32(pd, b.p + 28), size: u32(pd, b.p + 20) }); else bse.push(null);
    else if (r.type === 4080) {
      let last = null;
      for (const s of kids(pd, r)) {
        if (s.type === 1011) {
          last = { persist: u32(pd, s.p), slideId: u32(pd, s.p + 12), texts: [] };
          if (r.inst === 0) slideRefs.push(last); else if (r.inst === 1) masterRefs.set(last.slideId, last.persist);
        } else if (last && r.inst === 0) {
          if (s.type === 3999) last.texts.push({ type: u32(pd, s.p), text: '', style: null });
          else if (last.texts.length) {
            const t = last.texts.at(-1);
            if (s.type === 4000) t.text = utf16.decode(pd.subarray(s.p, s.p + (s.len & ~1)));
            else if (s.type === 4008) t.text = cp1252.decode(pd.subarray(s.p, s.end));
            else if (s.type === 4001) t.style = pd.subarray(s.p, s.end);
          }
        }
      }
    }
  }
  if (slideRefs.length > limits.maxSlides) throw new EditLimitError('This presentation has too many slides to edit here. You can still view it normally.');
  if (!slideRefs.length) warnings.push('No slides were found.');

  // ---- media ----
  const media = [];
  let mediaBytes = 0, lostPictures = 0;
  const mediaMemo = new Map();
  async function pictureFor(bid) {
    if (mediaMemo.has(bid)) return mediaMemo.get(bid);
    let result = null;
    const b = bse[bid - 1];
    try {
      if (b && pictures && b.fo + 8 <= pictures.length) {
        const r = new Rec(pictures, b.fo, pictures.length), skip = (r.inst & 1) ? 17 + 16 : 17;
        let bytes = null;
        if ([0xf01d, 0xf01e, 0xf02a, 0xf029].includes(r.type)) bytes = pictures.slice(r.p + skip, r.end);
        else if (r.type === 0xf01f) bytes = dibToBmp(pictures.slice(r.p + skip, r.end));
        else if ([0xf01a, 0xf01b].includes(r.type)) {
          const h = r.p + ((r.inst & 1) ? 32 : 16), comp = pictures[h + 32], cb = u32(pictures, h + 28);
          const raw = pictures.subarray(h + 34, Math.min(r.end, h + 34 + cb));
          bytes = comp === 0 ? await inflate(raw, { max: Math.max(0, limits.maxMediaBytes - mediaBytes) + 1 }) : raw.slice();   // a compressed picture can never expand past the media budget
        }
        const kind = bytes && sniffImage(bytes);
        if (kind && ['png', 'jpeg', 'bmp', 'gif', 'tiff', 'emf', 'wmf'].includes(kind.ext) && mediaBytes + bytes.length <= limits.maxMediaBytes) {
          mediaBytes += bytes.length;
          media.push({ id: `m${media.length}`, mime: kind.mime, ext: kind.ext, bytes, pixels: imageSize(bytes) });
          result = media.length - 1;
        }
      }
    } catch { /* counted below */ }
    if (result === null) lostPictures++;
    mediaMemo.set(bid, result);
    return result;
  }

  // ---- text style decoding ----
  function parseStyle(style, textLen) {
    const out = { pf: [], cf: [] };
    if (!style) return out;
    try {
      let p = 0, n = 0;
      while (n < textLen + 1 && p + 10 <= style.length) {
        const count = u32(style, p), level = u16(style, p + 4), m = u32(style, p + 6); p += 10;
        const f = { count, level };
        if (m & 0xf) { const fl = u16(style, p); p += 2; if (m & 1) f.bullet = !!(fl & 1); }
        if (m & 0x80) { f.bulletChar = u16(style, p); p += 2; }
        if (m & 0x10) p += 2;
        if (m & 0x40) p += 2;
        if (m & 0x20) p += 4;
        if (m & 0x800) { f.align = ['left', 'center', 'right', 'justify'][u16(style, p)]; p += 2; }
        if (m & 0x1000) { f.lineSpacing = i16(style, p); p += 2; }
        if (m & 0x2000) { f.before = i16(style, p); p += 2; }
        if (m & 0x4000) { f.after = i16(style, p); p += 2; }
        if (m & 0x100) { f.marL = u16(style, p); p += 2; }
        if (m & 0x400) { f.indent = u16(style, p); p += 2; }
        if (m & 0x8000) p += 2;
        if (m & 0x100000) { const c = u16(style, p); p += 2 + c * 4; }
        if (m & 0x10000) p += 2;
        if (m & 0xe0000) p += 2;
        if (m & 0x200000) p += 2;
        out.pf.push(f); n += count;
      }
      n = 0;
      while (n < textLen + 1 && p + 8 <= style.length) {
        const count = u32(style, p), m = u32(style, p + 4); p += 8;
        const f = { count };
        if (m & 0xffff) { const fl = u16(style, p); p += 2; if (m & 1) f.bold = !!(fl & 1); if (m & 2) f.italic = !!(fl & 2); if (m & 4) f.underline = !!(fl & 4); }
        if (m & 0x10000) { f.fontRef = u16(style, p); p += 2; }
        if (m & 0x200000) p += 2;
        if (m & 0x400000) p += 2;
        if (m & 0x800000) p += 2;
        if (m & 0x20000) { f.points = u16(style, p); p += 2; }
        if (m & 0x40000) { f.color = u32(style, p); p += 4; }
        if (m & 0x80000) { const pos = i16(style, p); p += 2; if (pos > 0) f.script = 1; else if (pos < 0) f.script = 2; }
        out.cf.push(f); n += count;
      }
    } catch { /* partial style is fine */ }
    return out;
  }
  const at = (list, i) => { let n = 0; for (const f of list) { if (i < n + f.count) return f; n += f.count; } return list.at(-1) ?? {}; };

  // Build paragraphs from raw text + StyleTextProp. type: TextHeaderAtom type.
  function buildParagraphs(text, style, type, scheme) {
    const st = parseStyle(style, text.length), paras = [];
    let pos = 0;
    const isTitle = type === 0 || type === 6, isBody = type === 1 || type === 5 || type === 7 || type === 8;
    for (const line of text.split('\r')) {
      const start = pos; pos += line.length + 1;
      const pf = at(st.pf, start), runs = [];
      let i = 0;
      while (i < line.length) {
        const cf = at(st.cf, start + i);
        let n = 0; for (const f of st.cf) { if (start + i < n + f.count) { n += f.count; break; } n += f.count; }
        const runEnd = st.cf.length ? Math.min(line.length, Math.max(i + 1, n - start)) : line.length;
        const t = line.slice(i, runEnd).replace(/\x0b/g, '\n').replace(/[\u0000-\u0008\u000c-\u001f]/g, '');
        const run = { text: t };
        if (cf.bold) run.bold = true; if (cf.italic) run.italic = true; if (cf.underline) run.underline = true;
        if (cf.points) run.points = cf.points;
        if (cf.fontRef !== undefined && fonts[cf.fontRef]) run.font = fonts[cf.fontRef];
        if (cf.color !== undefined) { const b3 = cf.color >>> 24; const c = b3 === 0xfe ? colorOf(cf.color & 0xffffff, null) : (b3 < 8 ? scheme?.[b3] : null); if (c) run.color = c; }
        if (cf.script) run.script = cf.script;
        if (!run.color && scheme) run.color = scheme[isTitle ? 3 : 1];
        if (t) runs.push(run);
        i = runEnd;
      }
      const para = { runs, level: pf.level ?? 0 };
      if (pf.align) para.align = pf.align;
      const explicit = pf.bullet;
      para.bullet = explicit !== undefined ? explicit : isBody;
      if (para.bullet) para.bulletChar = pf.bulletChar > 31 && pf.bulletChar < 0xe000 ? String.fromCharCode(pf.bulletChar) : '\u2022'; // symbol-font / private-use bullets become \u2022
      if (pf.marL !== undefined) para.marL = pf.marL;
      if (pf.indent !== undefined) para.indent = pf.indent;
      if (pf.before > 0) para.before = pf.before; // percent of line (PPT stores >=0 as percent)
      if (pf.lineSpacing > 0) para.lineSpacing = pf.lineSpacing;
      para.defaultPoints = isTitle ? 44 : isBody ? Math.max(14, 32 - 4 * para.level) : type === 2 ? 12 : 18;
      paras.push(para);
    }
    return paras;
  }

  // ---- Escher ----
  const shapeTypes = { 1: 'rect', 2: 'roundRect', 3: 'ellipse', 4: 'diamond', 5: 'triangle', 6: 'rtTriangle', 7: 'parallelogram', 8: 'trapezoid', 9: 'hexagon', 10: 'octagon', 11: 'plus', 13: 'rightArrow', 15: 'homePlate', 16: 'cube', 19: 'arc', 22: 'can', 23: 'donut', 56: 'pentagon', 202: 'rect', 75: 'rect', 20: 'line' };
  const isLine = (t) => t === 20 || (t >= 32 && t <= 40);

  function parseOpt(rec) {
    const props = new Map(), n = rec.inst;
    for (let i = 0; i < n && rec.p + i * 6 + 6 <= rec.end; i++) {
      const id = u16(pd, rec.p + i * 6), v = u32(pd, rec.p + i * 6 + 2);
      props.set(id & 0x3fff, v);
    }
    return props;
  }
  async function shapeFromContainer(sp, ctx, tf, out, slide, grpDepth) {
    let kind = null, flags = 0, props = new Map(), anchor = null, texts = null, placeholder = null, isGroup = false, outlineRef = null, textbox = null;
    for (const r of kids(pd, sp)) {
      if (r.type === 0xf00a) { kind = r.inst; flags = u32(pd, r.p + 4); isGroup = !!(flags & 1); }
      else if (r.type === 0xf00b) for (const [k, v] of parseOpt(r)) props.set(k, v);
      else if (r.type === 0xf00f && r.len >= 16) anchor = { l: i32(pd, r.p), t: i32(pd, r.p + 4), r: i32(pd, r.p + 8), b: i32(pd, r.p + 12) };
      else if (r.type === 0xf010) {
        if (r.len >= 16) anchor = { t: i32(pd, r.p), l: i32(pd, r.p + 4), r: i32(pd, r.p + 8), b: i32(pd, r.p + 12) };
        else if (r.len >= 8) anchor = { t: i16(pd, r.p), l: i16(pd, r.p + 2), r: i16(pd, r.p + 4), b: i16(pd, r.p + 6) };
      } else if (r.type === 0xf011) {
        for (const c of kids(pd, r)) { if (c.type === 3011) placeholder = pd[c.p + 4]; }
      } else if (r.type === 0xf00d) textbox = r;
    }
    let box = anchor ? { x: tf.ox + anchor.l * tf.sx, y: tf.oy + anchor.t * tf.sy, w: (anchor.r - anchor.l) * tf.sx, h: (anchor.b - anchor.t) * tf.sy } : null;
    if (isGroup) return box;
    const shape = { kind: 'shape', geom: shapeTypes[kind] ?? 'rect' };
    if (isLine(kind)) shape.kind = 'line';
    if (flags & 0x40) shape.flipH = true; if (flags & 0x80) shape.flipV = true;
    if (props.has(4)) { const deg = ((props.get(4) | 0) / 65536) % 360; if (deg) shape.rot = (deg + 360) % 360; }
    // text
    let paragraphs = null, textType = 4;
    if (textbox) {
      let type = null, text = null, style = null;
      for (const c of kids(pd, textbox)) {
        if (c.type === 3999) type = u32(pd, c.p);
        else if (c.type === 4000) text = utf16.decode(pd.subarray(c.p, c.p + (c.len & ~1)));
        else if (c.type === 4008) text = cp1252.decode(pd.subarray(c.p, c.end));
        else if (c.type === 4001) style = pd.subarray(c.p, c.end);
        else if (c.type === 3998) outlineRef = u32(pd, c.p);
      }
      if (text !== null) { textType = type ?? 4; paragraphs = buildParagraphs(text, style, textType, slide.scheme); }
    }
    if (!paragraphs && outlineRef !== null) {
      const t = slide.texts[outlineRef];
      if (t) { textType = t.type; paragraphs = buildParagraphs(t.text, t.style, t.type, slide.scheme); }
    }
    if (placeholder !== null && !paragraphs && slide.texts.length) { /* empty placeholder */ }
    if (paragraphs) shape.paragraphs = paragraphs;
    shape.textType = textType;
    if (shape.geom === 'roundRect') shape.adj = Math.min(50000, Math.round(((props.get(0x147) ?? 3600) * 100000) / 21600));
    if (props.has(0x87)) shape.anchor = ['t', 'ctr', 'b', 't', 'ctr', 'b'][props.get(0x87)] ?? 't';
    if (props.get(0x85) === 2) shape.wrap = false;
    if (placeholder !== null) shape.placeholder = placeholder;
    // default boxes for placeholders without an anchor (the master layout is not parsed)
    if (!box) {
      if (slide.isMaster) return null;
      const W = slideW, H = slideH, isT = textType === 0 || textType === 6;
      box = isT ? { x: W * 0.08, y: H * 0.05, w: W * 0.84, h: H * 0.2 } : textType === 1 || textType === 5 || textType === 7 ? { x: W * 0.08, y: H * 0.28, w: W * 0.84, h: H * 0.62 } : { x: W * 0.08, y: H * 0.28, w: W * 0.84, h: H * 0.2 };
      shape.defaultedBox = true;
    }
    Object.assign(shape, { x: box.x, y: box.y, w: box.w, h: box.h });
    // fill / line
    const fb = props.get(0x1bf) ?? 0, lb = props.get(0x1ff) ?? 0;
    if (props.has(0x181)) { const c = colorOf(props.get(0x181), slide.scheme); if (c) shape.fill = c; }
    if (shape.fill && (fb & 0x100000) && !(fb & 0x10)) delete shape.fill;
    if (!props.has(0x181) && (fb & 0x10)) shape.fill = slide.scheme?.[4] ?? '#cccccc';
    if (shape.kind !== 'line' && !(fb & 0x10) && !props.has(0x181)) delete shape.fill;
    const hasLine = (lb & 0x8) || (props.has(0x1c0) && !((lb & 0x80000) && !(lb & 8)));
    if (hasLine || shape.kind === 'line') {
      shape.line = { color: (props.has(0x1c0) ? colorOf(props.get(0x1c0), slide.scheme) : null) ?? '#000000', width: props.has(0x1cb) ? Math.max(1, props.get(0x1cb)) : 9525 };
    }
    // picture
    if (props.has(0x104)) {
      const idx = await pictureFor(props.get(0x104));
      if (idx !== null) {
        shape.kind = 'picture'; shape.media = idx; delete shape.geom;
        // the picture's own crop: 16.16 fractions of the full picture (top, bottom, left, right)
        const cf = (id) => ((props.get(id) ?? 0) | 0) / 65536, crop = { t: cf(0x100), b: cf(0x101), l: cf(0x102), r: cf(0x103) };
        if ((crop.t || crop.b || crop.l || crop.r) && crop.l + crop.r < 0.99 && crop.t + crop.b < 0.99 && Math.min(crop.t, crop.b, crop.l, crop.r) >= 0) shape.crop = crop;
      }
    }
    if (shape.kind === 'shape' && shape.geom === 'rect' && !shape.fill && !shape.line && !shape.paragraphs && !shape.defaultedBox) return null;
    if (shape.kind === 'shape' && !shape.fill && !shape.line && !shape.paragraphs) return null;
    out.push(shape);
    return null;
  }
  // transform inside nested groups: computed lazily by walking with the group's own transform
  async function walkRoot(spgr, out, slide) {
    const identity = { sx: 1, sy: 1, ox: 0, oy: 0 };
    const rec = async (container, tf, depth) => {
      if (depth > 8) return;
      let first = true, own = tf;
      for (const r of kids(pd, container)) {
        if (out.length >= limits.maxShapesPerSlide) return;
        if (r.type === 0xf004) {
          if (first) {
            first = false;
            if (depth > 0) {
              let child = null, anchor = null;
              for (const c of kids(pd, r)) {
                if (c.type === 0xf009 && c.len >= 16) child = { l: i32(pd, c.p), t: i32(pd, c.p + 4), r: i32(pd, c.p + 8), b: i32(pd, c.p + 12) };
                else if (c.type === 0xf00f && c.len >= 16) anchor = { l: i32(pd, c.p), t: i32(pd, c.p + 4), r: i32(pd, c.p + 8), b: i32(pd, c.p + 12) };
                else if (c.type === 0xf010) anchor = c.len >= 16 ? { t: i32(pd, c.p), l: i32(pd, c.p + 4), r: i32(pd, c.p + 8), b: i32(pd, c.p + 12) } : { t: i16(pd, c.p), l: i16(pd, c.p + 2), r: i16(pd, c.p + 4), b: i16(pd, c.p + 6) };
              }
              if (child && anchor && child.r !== child.l && child.b !== child.t) {
                const sx = ((anchor.r - anchor.l) / (child.r - child.l)) * tf.sx, sy = ((anchor.b - anchor.t) / (child.b - child.t)) * tf.sy;
                own = { sx, sy, ox: tf.ox + anchor.l * tf.sx - child.l * sx, oy: tf.oy + anchor.t * tf.sy - child.t * sy };
              }
              continue;
            }
            // depth 0: the first SpContainer is the page background shape holder / group descriptor; may also be a real shape
            const isGroupDesc = [...kids(pd, r)].some((c) => c.type === 0xf009);
            if (isGroupDesc) continue;
          }
          await shapeFromContainer(r, null, own, out, slide, depth);
        } else if (r.type === 0xf003) await rec(r, own, depth + 1);
      }
    };
    await rec(spgr, identity, 0);
  }

  async function parsePPDrawing(rec, slide) {
    const shapes = [];
    for (const dg of kids(pd, rec)) {
      if (dg.type !== 0xf002) continue;
      for (const c of kids(pd, dg)) {
        if (c.type === 0xf003) await walkRoot(c, shapes, slide);
        else if (c.type === 0xf004) {
          // background shape
          const props = new Map();
          for (const r of kids(pd, c)) if (r.type === 0xf00b) for (const [k, v] of parseOpt(r)) props.set(k, v);
          if (props.has(0x181)) { const col = colorOf(props.get(0x181), slide.scheme); if (col) slide.bg = col; }
        }
      }
    }
    return shapes;
  }
  function schemeOf(rec) {
    for (const r of kids(pd, rec)) if (r.type === 2032 && r.len >= 32) {
      return Array.from({ length: 8 }, (_, i) => '#' + [pd[r.p + i * 4], pd[r.p + i * 4 + 1], pd[r.p + i * 4 + 2]].map((x) => x.toString(16).padStart(2, '0')).join(''));
    }
    return null;
  }
  const masterCache = new Map();
  function masterInfo(slideId) {
    if (masterCache.has(slideId)) return masterCache.get(slideId);
    let info = { scheme: null, bg: null };
    const off = persist.get(masterRefs.get(slideId));
    if (off !== undefined) {
      try {
        const m = new Rec(pd, off, pd.length);
        info.scheme = schemeOf(m);
        for (const r of kids(pd, m)) if (r.type === 1036) {
          const tmp = { scheme: info.scheme, bg: null, texts: [], isMaster: true };
          parsePPDrawingBgOnly(r, tmp); info.bg = tmp.bg;
        }
      } catch { /* master unreadable: defaults */ }
    }
    masterCache.set(slideId, info);
    return info;
  }
  function parsePPDrawingBgOnly(rec, slide) {
    for (const dg of kids(pd, rec)) if (dg.type === 0xf002) for (const c of kids(pd, dg)) if (c.type === 0xf004) {
      const props = new Map();
      for (const r of kids(pd, c)) if (r.type === 0xf00b) for (const [k, v] of parseOpt(r)) props.set(k, v);
      if (props.has(0x181)) { const col = colorOf(props.get(0x181), slide.scheme); if (col) slide.bg = col; }
    }
  }

  const slides = [];
  let bad = 0;
  for (const ref of slideRefs) {
    signal?.throwIfAborted();
    const off = persist.get(ref.persist);
    const slide = { kind: 'slide', persistId: ref.persist, bg: null, shapes: [], scheme: null, texts: ref.texts };
    try {
      const c = new Rec(pd, off ?? -1, pd.length);
      if (c.type !== 1006) throw new Error('slide');
      let masterId = null;
      for (const r of kids(pd, c)) if (r.type === 1007 && r.len >= 16) masterId = u32(pd, r.p + 12);
      const master = masterId !== null ? masterInfo(masterId) : { scheme: null, bg: null };
      slide.scheme = schemeOf(c) ?? master.scheme;
      slide.bg = master.bg;
      for (const r of kids(pd, c)) if (r.type === 1036) slide.shapes = await parsePPDrawing(r, slide);
    } catch { bad++; }
    delete slide.scheme; delete slide.texts;
    slides.push(slide);
  }
  if (bad) warnings.push(`${bad} slide(s) could not be read completely.`);
  if (lostPictures) warnings.push(`${lostPictures} picture(s) could not be kept (unsupported or missing picture).`);
  warnings.push('Slide masters, layouts, notes, animations, transitions, charts and embedded objects are not carried over; theme colours and fonts are simplified.');
  return finalize({ format: 'ppt', size: { w: slideW, h: slideH }, slides, media, warnings: [...new Set(warnings)] });
}

export function finalize(model) {
  model.slides.forEach((s, si) => {
    s.id = `s${si}`;
    s.shapes.forEach((sh, hi) => {
      sh.id = `s${si}.sh${hi}`;
      (sh.paragraphs ?? []).forEach((p, pi) => { p.id = `${sh.id}.p${pi}`; p.runs.forEach((r, ri) => { r.id = `${p.id}.r${ri}`; }); });
    });
  });
  return model;
}
export function* paragraphs(model) { for (const s of model.slides) for (const sh of s.shapes) yield* sh.paragraphs ?? []; }
