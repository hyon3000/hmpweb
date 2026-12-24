// Picture edits for OpenDocument files (odt ott odp otp odg otg, and the flat fodt fodp fodg) at Save As. Contract: docs/picture-editing.md section 4.
//   applyEdits({ kind, getPart, setPart, names, parts, edits, added })       zip packages (content.xml)
//   applyEditsFlat({ xml, edits, added }) -> xml                              flat ODF
// edits = { pictures: [{ id, ref, at?, width, height, crop, deleted? }], zorder: [{ page, id, to }] }
// Nothing is re-encoded: resize = svg:width/height, move = svg:x/y (an inline frame becomes an "in front of text" frame anchored to the page),
// crop = fo:clip in the frame's graphic style (a shared or common style is copied first), z = draw:z-index.
import { parseOdf, assignIds, stackOrder, setAttrs, xmlEsc, ptStr, imageDims, cropFromClip, clipFromCrop, parseClip } from './odf-frames.mjs?v=0';

const friendly = (code, msg) => Object.assign(new Error(msg), { code, friendly: true });
const MSG_MISSING = 'One of the pictures could not be found in the file any more, so it was left as it is.';
const FRONT_TEXT = { 'style:wrap': 'run-through', 'style:run-through': 'foreground', 'style:number-wrapped-paragraphs': 'no-limit', 'style:vertical-pos': 'from-top', 'style:vertical-rel': 'page', 'style:horizontal-pos': 'from-left', 'style:horizontal-rel': 'page' };

const dec8 = new TextDecoder('utf-8'), enc8 = new TextEncoder();
const asText = b => (b == null ? null : typeof b === 'string' ? b : dec8.decode(b));
function b64bytes(s) {
  const t = s.replace(/\s+/g, '');
  if (typeof Buffer !== 'undefined') return new Uint8Array(Buffer.from(t, 'base64'));
  const bin = atob(t), o = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) o[i] = bin.charCodeAt(i); return o;
}
const sameHref = h => String(h || '').replace(/^\.\//, '');

function resolve(xml, added) {
  const p = parseOdf(xml), addedNames = new Set((added || []).map(a => (typeof a === 'string' ? a : a?.mark)).filter(Boolean));
  const ids = assignIds(p.frames, addedNames), byId = new Map(); for (const [f, id] of ids) byId.set(id, f);
  const keyToName = new Map(); for (const a of added || []) if (a && typeof a === 'object' && a.key && a.mark) keyToName.set(a.key, a.mark);
  const frameOfId = id => byId.get(id) ?? (keyToName.has(id) ? p.frames.find(f => f.name === keyToName.get(id)) : null) ?? (/^pic:/.test(id) ? p.frames.find(f => f.name === 'HmpImage' + id.slice(4)) : null);
  return { p, frameOfId };
}
// bytesOf(frame) -> Uint8Array | null (synchronous: the callers read the pictures they need first)
function editXml(xml, edits, added, bytesOf) {
  const { p, frameOfId } = resolve(xml, added);

  const ops = [];                       // { a, b, text } on the ORIGINAL offsets
  const tagEdits = new Map();           // shape/frame open-tag start -> { oe, tag, changes }
  const tagOf = (obj) => { let t = tagEdits.get(obj.a); if (!t) tagEdits.set(obj.a, t = { oe: obj.oe, tag: obj.tag ?? xml.slice(obj.a, obj.oe), changes: {} }); return t; };
  const styleWant = new Map();          // frame -> { attrs }
  const deleted = new Set(), moves = [];

  for (const e of edits?.pictures || []) {
    const f = frameOfId(e.id); if (!f) throw friendly('picture-missing', MSG_MISSING);
    if (e.deleted) { deleted.add(f); ops.push({ a: f.a, b: f.b, text: '' }); continue; }
    const t = tagOf(f);
    if (Number.isFinite(e.width) && Number.isFinite(e.height) && (f.w == null || Math.abs(e.width - f.w) > 0.01 || f.h == null || Math.abs(e.height - f.h) > 0.01)) { t.changes['svg:width'] = ptStr(e.width); t.changes['svg:height'] = ptStr(e.height); }
    if (e.at && Number.isFinite(e.at.x) && Number.isFinite(e.at.y)) {
      const inDraw = f.page != null;
      if (inDraw) {
        t.changes['svg:x'] = ptStr(e.at.x); t.changes['svg:y'] = ptStr(e.at.y);
        if (e.at.page != null && e.at.page !== f.page && p.pageList[e.at.page]) moves.push({ f, to: e.at.page });
      } else {
        t.changes['svg:x'] = ptStr(e.at.x); t.changes['svg:y'] = ptStr(e.at.y);
        t.changes['text:anchor-type'] = 'page'; t.changes['text:anchor-page-number'] = String((e.at.page ?? 0) + 1);
        const w = styleWant.get(f) || styleWant.set(f, { attrs: {} }).get(f); Object.assign(w.attrs, FRONT_TEXT);
        if (f.anchor === 'as-char' || f.anchor === 'char') t.frontOfText = true;
      }
    }
    if (e.crop) {
      const bytes = bytesOf(f), d = bytes && imageDims(bytes);
      const cur = cropFromClip(clipOf(f), d), want = e.crop, same = ['l', 't', 'r', 'b'].every(k => Math.abs((cur[k] || 0) - (want[k] || 0)) < 0.0005);
      if (!same) {
        if (!d) throw friendly('crop-unsupported', "This picture's format cannot be cropped here. Try a PNG or JPEG copy of it.");
        const w = styleWant.get(f) || styleWant.set(f, { attrs: {} }).get(f); w.attrs['fo:clip'] = clipFromCrop(want, d);
      }
    }
  }
  function clipOf(f) {
    const st = f.styleName && p.styles.get(f.styleName); if (!st?.gp) return null;
    const m = /\sfo:clip\s*=\s*"([^"]*)"/.exec(st.gp.tag); return m ? parseClip(m[1]) : null;
  }

  // ---- z-order ----------------------------------------------------------------------------------------------------
  const dirty = new Set(), orders = new Map();
  const live = s => !(s.frame && deleted.has(s.frame));
  const orderOf = scope => { let o = orders.get(scope); if (!o) orders.set(scope, o = stackOrder(p.shapes, scope).filter(live)); return o; };
  for (const op of edits?.zorder || []) {
    const f = frameOfId(op.id); if (!f || !f.shape || deleted.has(f)) continue;
    const s = f.shape, list = orderOf(s.scope), i = list.indexOf(s); if (i < 0) continue;
    if (f.anchor === 'as-char' || f.anchor === 'char') continue;       // inline pictures cannot overlap
    list.splice(i, 1);
    let at = list.length;
    if (op.to === 'front') at = list.length;
    else if (op.to === 'back') at = 0;
    else if (op.to && typeof op.to === 'object') {
      const other = frameOfId(op.to.above ?? op.to.below), k = other?.shape ? list.indexOf(other.shape) : -1;
      at = k < 0 ? (op.to.below ? 0 : list.length) : op.to.above ? k + 1 : k;
    }
    list.splice(at, 0, s); dirty.add(s.scope);
  }
  for (const scope of dirty) orderOf(scope).forEach((s, i) => { if (s.z !== i || !/draw:z-index/.test(s.tag)) { const t = tagOf(s); t.changes['draw:z-index'] = String(i); } });
  // a frame that was inline and is now in front of the text goes on top of its page (or of the document)
  for (const t of tagEdits.values()) if (t.frontOfText) { const f = p.frames.find(x => x.a === [...tagEdits].find(([, v]) => v === t)[0]); const o = f?.shape && orderOf(f.shape.scope); if (o) { const k = o.indexOf(f.shape); if (k >= 0 && !dirty.has(f.shape.scope)) { o.splice(k, 1); o.push(f.shape); o.forEach((s, i) => { if (s.z !== i) tagOf(s).changes['draw:z-index'] = String(i); }); } } }

  // ---- styles -----------------------------------------------------------------------------------------------------
  let sn = 0; for (const m of xml.matchAll(/style:name="hmpGr(\d+)"/g)) sn = Math.max(sn, +m[1]);
  const newStyles = [], refCount = name => { let n = 0; const re = new RegExp(`(?:draw|presentation):style-name\\s*=\\s*["']${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}["']`, 'g'); while (re.exec(xml)) n++; return n; };
  const inPlace = new Set();
  for (const [f, want] of styleWant) {
    const st = f.styleName && p.styles.get(f.styleName), t = tagOf(f);
    if (st && st.auto && st.b && refCount(st.name) <= 1 && !inPlace.has(st.name)) {
      inPlace.add(st.name);
      if (st.gp) ops.push({ a: st.gp.a, b: st.gp.oe, text: setAttrs(st.gp.tag, want.attrs) });
      else if (st.selfClose) ops.push({ a: st.a, b: st.oe, text: st.tag.replace(/\s*\/>$/, '>') + `<style:graphic-properties${attrsText(want.attrs)}/></style:style>` });
      else ops.push({ a: st.oe, b: st.oe, text: `<style:graphic-properties${attrsText(want.attrs)}/>` });
      continue;
    }
    const name = 'hmpGr' + ++sn;
    if (st && st.auto && st.b) {
      let copy = xml.slice(st.a, st.b);
      if (st.gp) copy = copy.slice(0, st.gp.a - st.a) + setAttrs(st.gp.tag, want.attrs) + copy.slice(st.gp.oe - st.a);
      else copy = copy.replace(/(<style:style\b[^>]*?)\s*(\/?)>/, (m0, a0, sl) => sl ? `${a0}><style:graphic-properties${attrsText(want.attrs)}/></style:style>` : `${m0}<style:graphic-properties${attrsText(want.attrs)}/>`);
      newStyles.push(copy.replace(/(<style:style\b[^>]*?\sstyle:name\s*=\s*)(?:"[^"]*"|'[^']*')/, `$1"${name}"`));
    } else {
      newStyles.push(`<style:style style:name="${name}" style:family="graphic"${f.styleName ? ` style:parent-style-name="${xmlEsc(f.styleName)}"` : ''}><style:graphic-properties${attrsText(want.attrs)}/></style:style>`);
    }
    t.changes['draw:style-name'] = name;
  }
  function attrsText(a) { return Object.entries(a).map(([k, v]) => ` ${k}="${xmlEsc(v)}"`).join(''); }

  // ---- frames that change page (slides / drawing pages) -------------------------------------------------------------
  for (const mv of moves) { const dst = p.pageList[mv.to]; if (dst.self) dst.tag0 = xml.slice(dst.a, dst.oe).replace(/\s*\/>$/, '>'); const t = tagEdits.get(mv.f.a); const text = (t ? setAttrs(mv.f.tag, t.changes) : mv.f.tag) + xml.slice(mv.f.oe, mv.f.b); tagEdits.delete(mv.f.a); ops.push({ a: mv.f.a, b: mv.f.b, text: '' }, dst.self ? { a: dst.a, b: dst.b, text: dst.tag0 + text + '</draw:page>' } : { a: dst.close, b: dst.close, text }); }

  for (const [a, t] of tagEdits) { const keys = Object.keys(t.changes); if (keys.length) ops.push({ a, b: t.oe, text: setAttrs(t.tag, t.changes) }); }
  if (newStyles.length) {
    const add = newStyles.join('');
    if (p.autoEnd >= 0) ops.push({ a: p.autoEnd, b: p.autoEnd, text: add });
    else if (p.autoEmptyAt >= 0) { const m = /<office:automatic-styles\s*\/>/.exec(xml.slice(p.autoEmptyAt)); ops.push({ a: p.autoEmptyAt, b: p.autoEmptyAt + m[0].length, text: `<office:automatic-styles>${add}</office:automatic-styles>` }); }
    else if (p.bodyAt >= 0) ops.push({ a: p.bodyAt, b: p.bodyAt, text: `<office:automatic-styles>${add}</office:automatic-styles>` });
    else throw friendly('bad-package', 'This document could not be changed here.');
  }
  // apply from the end; equal positions keep their order of insertion
  const order = ops.map((o, i) => ({ ...o, i })).sort((x, y) => y.a - x.a || y.b - x.b || y.i - x.i);
  let out = xml, lastA = Infinity;
  for (const o of order) { if (o.b > lastA) continue; out = out.slice(0, o.a) + o.text + out.slice(o.b); lastA = o.a; }
  return { xml: out, deleted: [...deleted] };
}

const hrefUsed = (xml, href) => xml.includes(`"${href}"`) || xml.includes(`"./${href}"`);

// the frames whose pictures a crop edit has to look at, read before the (synchronous) edit
async function prefetch(xml, edits, added, read) {
  const { frameOfId } = resolve(xml, added), cache = new Map();
  for (const e of edits.pictures || []) if (e.crop && !e.deleted) { const f = frameOfId(e.id); if (f && !cache.has(f.idx)) cache.set(f.idx, await read(f)); }
  return f => cache.get(f.idx) ?? null;
}
export async function applyEdits({ kind, getPart, setPart, names, parts, edits, added, removePart }) {
  if (!edits || (!edits.pictures?.length && !edits.zorder?.length)) return;
  const xml = asText(await getPart('content.xml')); if (xml == null) throw friendly('bad-package', 'This document has no content to change.');
  const read = async f => { if (f.bin) return b64bytes(xml.slice(f.bin.from, f.bin.to)); if (!f.href || /^[a-z]+:/i.test(f.href)) return null; const b = await getPart(sameHref(f.href)); return b == null ? null : typeof b === 'string' ? enc8.encode(b) : b; };
  const r = editXml(xml, edits, added, await prefetch(xml, edits, added, read));
  setPart('content.xml', r.xml);
  // Pictures that nothing uses any more: removed only where the caller can remove a part (never a shared one).
  if (typeof removePart === 'function' && r.deleted.length) {
    const styles = asText(await getPart('styles.xml')) || '';
    for (const f of r.deleted) {
      const h = f.href && !f.bin && !/^[a-z]+:/i.test(f.href) ? sameHref(f.href) : null; if (!h || hrefUsed(r.xml, h) || hrefUsed(styles, h)) continue;
      removePart(h);
      const mx = asText(await getPart('META-INF/manifest.xml'));
      if (mx) setPart('META-INF/manifest.xml', mx.replace(new RegExp(`<manifest:file-entry\\b[^>]*manifest:full-path="${h.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"[^>]*/>`), ''));
    }
  }
}

// Flat ODF: synchronous, pictures are base64 inside the file.
export function applyEditsFlat({ xml, edits, added }) {
  if (!edits || (!edits.pictures?.length && !edits.zorder?.length)) return xml;
  return editXml(xml, edits, added, f => (f.bin ? b64bytes(xml.slice(f.bin.from, f.bin.to)) : null)).xml;
}
