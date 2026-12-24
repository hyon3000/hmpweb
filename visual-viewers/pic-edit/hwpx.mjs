// HWPX writer for edits of pictures the file already holds (picture-editing contract, section 4): resize, crop, move, stacking order, delete.
// Called by doc-picture-xml.mjs addPictures (kind 'hwpx') with the parts as they are after text edits and new pictures.
// Pure string work on the section parts (no DOM, so it also runs in node). Nothing is re-encoded: only hp:pic placement elements change.
//
// Picture ids (the scanner pic-scan/hwp.mjs makes the same ones): "<section part path>#<ordinal>", the ordinal counting every <hp:pic>
// of that part in document order, NOT counting the pictures added in this very save (`added`).
import { FORMATS, scan } from '../doc-edit-xml.mjs?v=0';

export class HwpxEditError extends Error { constructor(code, message) { super(message); this.code = code; } }
const fail = (code, msg) => { throw new HwpxEditError(code, msg); };
const SECTION = /(?:^|\/)section[^/]*\.xml$/i;
const dec8 = new TextDecoder('utf-8', { ignoreBOM: true });
const hwp = pt => Math.round(pt * 100);
const attr = (tag, name) => { const m = new RegExp(`\\s${name}\\s*=\\s*"([^"]*)"`).exec(tag); return m ? m[1] : null; };
const nattr = (tag, name, d = 0) => { const v = attr(tag, name); const n = v == null ? NaN : +v; return Number.isFinite(n) ? n : d; };
// Sets (or adds) attributes on a start tag string such as '<hp:pos a="1" b="2"/>'.
export function setAttrs(tag, kv) {
  let t = tag;
  for (const [k, v] of Object.entries(kv)) {
    const re = new RegExp(`(\\s${k}\\s*=\\s*)"[^"]*"`);
    if (re.test(t)) t = t.replace(re, `$1"${v}"`);
    else t = t.replace(/^(<[\w:.-]+)/, `$1 ${k}="${v}"`);
  }
  return t;
}
const sub = (xml, name) => { const m = new RegExp(`<hp:${name}\\b[^>]*?/?>`).exec(xml); return m ? { tag: m[0], a: m.index, b: m.index + m[0].length } : null; };
const subC = (xml, name) => { const m = new RegExp(`<hc:${name}\\b[^>]*?/?>`).exec(xml); return m ? { tag: m[0], a: m.index, b: m.index + m[0].length } : null; };

// Every <hp:pic> of a part: [{ a, b, open, id, inTable, inGroup, inHF }] in document order (a nested picture also counts).
export function listPics(xml) {
  const re = /<(\/?)hp:(pic|tbl|container|header|footer|footNote|endNote)\b[^>]*?(\/?)>/g, out = [], stack = [];
  let tbl = 0, grp = 0, hf = 0, m;
  while ((m = re.exec(xml))) {
    const closing = m[1] === '/', self = m[3] === '/', n = m[2];
    if (self) continue;
    if (n === 'pic') {
      if (!closing) { const p = { a: m.index, b: -1, open: m[0], inTable: tbl > 0, inGroup: grp > 0, inHF: hf > 0, nested: stack.length > 0 }; out.push(p); stack.push(p); }
      else { const p = stack.pop(); if (p) p.b = m.index + m[0].length; }
    } else {
      const d = closing ? -1 : 1;
      if (n === 'tbl') tbl += d; else if (n === 'container') grp += d; else hf += d;
      tbl = Math.max(0, tbl); grp = Math.max(0, grp); hf = Math.max(0, hf);
    }
  }
  for (const p of out) { p.id = attr(p.open, 'id'); p.instid = attr(p.open, 'instid'); }
  return out.filter(p => p.b > 0);
}
// The pictures of a part as the scanner and the writer both number them (pictures added in this save are skipped).
export function numbered(xml, skipIds = []) {
  const skip = new Set(skipIds.map(String));
  return listPics(xml).filter(p => !(p.id != null && skip.has(String(p.id))));
}
const picXmlAt = (xml, p) => xml.slice(p.a, p.b);

// ---- the placement of one picture -----------------------------------------------------------------------------------------------------
// Reads a picture element: { w, h (pt, the seen size), crop, z, treatAsChar, angle, bin, org }
export function readPic(el) {
  const open = /^<hp:pic\b[^>]*>/.exec(el)?.[0] || '';
  const sz = sub(el, 'sz')?.tag, cur = sub(el, 'curSz')?.tag, org = sub(el, 'orgSz')?.tag, dim = sub(el, 'imgDim')?.tag, clip = sub(el, 'imgClip')?.tag, pos = sub(el, 'pos')?.tag, rot = sub(el, 'rotationInfo')?.tag;
  const w = nattr(sz || cur, 'width'), h = nattr(sz || cur, 'height');
  const dw = nattr(dim, 'dimwidth'), dh = nattr(dim, 'dimheight');
  let crop = { l: 0, t: 0, r: 0, b: 0 };
  if (clip && dw > 0 && dh > 0) {
    const l = nattr(clip, 'left'), t = nattr(clip, 'top'), r = nattr(clip, 'right', dw), b = nattr(clip, 'bottom', dh);
    if (r > l && b > t && !(l === 0 && t === 0 && r === 0 && b === 0)) crop = { l: Math.max(0, l / dw), t: Math.max(0, t / dh), r: Math.max(0, 1 - r / dw), b: Math.max(0, 1 - b / dh) };
  }
  const clean = c => (c.l + c.r > 0.95 || c.t + c.b > 0.95) ? { l: 0, t: 0, r: 0, b: 0 } : c;
  return {
    id: attr(open, 'id'), z: nattr(open, 'zOrder'), wrap: attr(open, 'textWrap'),
    w: w / 100, h: h / 100, crop: clean(crop), treatAsChar: attr(pos, 'treatAsChar') === '1', angle: nattr(rot, 'angle'),
    bin: attr(subC(el, 'img')?.tag || '', 'binaryItemIDRef'), org: { w: nattr(org, 'width', w), h: nattr(org, 'height', h) }, dim: { w: dw, h: dh },
    horzRelTo: attr(pos, 'horzRelTo'), vertRelTo: attr(pos, 'vertRelTo'), horzAlign: attr(pos, 'horzAlign'), vertAlign: attr(pos, 'vertAlign'), horzOffset: nattr(pos, 'horzOffset'), vertOffset: nattr(pos, 'vertOffset'),
  };
}

const near = (a, b, t = 0.02) => Math.abs((a || 0) - (b || 0)) <= t;
const sameCrop = (a, b) => near(a?.l, b?.l, 1e-4) && near(a?.t, b?.t, 1e-4) && near(a?.r, b?.r, 1e-4) && near(a?.b, b?.b, 1e-4);

// New element text for one picture: size and crop (`size`, `crop` given when they changed). The original orgSz stays.
export function placeSizeCrop(el, { w, h, crop }) {
  const cur = readPic(el);
  let out = el;
  const rep = (name, f, ns = 'hp') => {
    const m = new RegExp(`<${ns}:${name}\\b[^>]*?/?>`).exec(out); if (!m) return;
    out = out.slice(0, m.index) + f(m[0]) + out.slice(m.index + m[0].length);
  };
  const W = w != null ? hwp(w) : hwp(cur.w), H = h != null ? hwp(h) : hwp(cur.h);
  const oldW = hwp(cur.w), oldH = hwp(cur.h);
  if (w != null || h != null) {
    rep('sz', t => setAttrs(t, { width: W, height: H, widthRelTo: 'ABSOLUTE', heightRelTo: 'ABSOLUTE' }));
    rep('curSz', t => setAttrs(t, { width: W, height: H }));
    // The rendering matrices stay consistent with curSz / orgSz.
    if (cur.org.w > 0 && cur.org.h > 0 && !cur.angle) {
      const sx = +(W / cur.org.w).toFixed(6), sy = +(H / cur.org.h).toFixed(6);
      out = out.replace(/(<hc:scaMatrix\b[^>]*?)\se1="[^"]*"([^>]*?)\se5="[^"]*"/, `$1 e1="${sx}"$2 e5="${sy}"`);
    }
    // imgRect (the picture's own corners) follows the size when it matched the old size.
    const ir = /<hp:imgRect>[\s\S]*?<\/hp:imgRect>/.exec(out);
    if (ir) {
      const pts = [...ir[0].matchAll(/<hc:pt(\d)\s+x="(-?\d+)"\s+y="(-?\d+)"\s*\/>/g)];
      const maxX = Math.max(...pts.map(p => +p[2])), maxY = Math.max(...pts.map(p => +p[3]));
      if (pts.length === 4 && maxX > 0 && maxY > 0 && !cur.angle) {
        const fx = (cur.org.w && Math.abs(maxX - cur.org.w) < 2) ? W / cur.org.w : W / Math.max(1, oldW), fy = (cur.org.h && Math.abs(maxY - cur.org.h) < 2) ? H / cur.org.h : H / Math.max(1, oldH);
        const fixed = ir[0].replace(/<hc:pt(\d)\s+x="(-?\d+)"\s+y="(-?\d+)"\s*\/>/g, (_, k, x, y) => `<hc:pt${k} x="${Math.round(x * fx)}" y="${Math.round(y * fy)}"/>`);
        out = out.replace(ir[0], fixed);
      }
    }
  }
  if (crop) {
    let dw = cur.dim.w, dh = cur.dim.h;
    if (!(dw > 0 && dh > 0)) {   // no picture dimension: take the original size so the shares mean something
      dw = cur.org.w || oldW; dh = cur.org.h || oldH;
      if (sub(out, 'imgDim')) rep('imgDim', t => setAttrs(t, { dimwidth: dw, dimheight: dh }));
      else out = out.replace(/(<hp:imgClip\b[^>]*?\/>)/, `$1<hp:imgDim dimwidth="${dw}" dimheight="${dh}"/>`);
    }
    const clip = `left="${Math.round(crop.l * dw)}" right="${dw - Math.round(crop.r * dw)}" top="${Math.round(crop.t * dh)}" bottom="${dh - Math.round(crop.b * dh)}"`;
    if (sub(out, 'imgClip')) rep('imgClip', () => `<hp:imgClip ${clip}/>`);
    else out = out.replace(/(<hp:imgRect>[\s\S]*?<\/hp:imgRect>)/, `$1<hp:imgClip ${clip}/>`);
  }
  return out;
}
// A picture that floats in front of the text at (x, y) pt from the page's top-left corner.
export function placeFloat(el, x, y, z) {
  let out = el;
  const m = /<hp:pos\b[^>]*?\/>/.exec(out);
  const pos = `<hp:pos treatAsChar="0" affectLSpacing="0" flowWithText="0" allowOverlap="1" holdAnchorAndSO="0" vertRelTo="PAPER" horzRelTo="PAPER" vertAlign="TOP" horzAlign="LEFT" vertOffset="${Math.max(0, hwp(y))}" horzOffset="${Math.max(0, hwp(x))}"/>`;
  if (m) out = out.slice(0, m.index) + pos + out.slice(m.index + m[0].length);
  else out = out.replace(/(<hp:sz\b[^>]*?\/>)/, `$1${pos}`);
  const open = /^<hp:pic\b[^>]*>/.exec(out)[0];
  out = setAttrs(open, { textWrap: 'IN_FRONT_OF_TEXT', ...(z != null ? { zOrder: z } : {}) }) + out.slice(open.length);
  return out;
}

// ---- the part set -----------------------------------------------------------------------------------------------------------------
const asText = b => (b == null ? null : typeof b === 'string' ? b : dec8.decode(b));
const sectionNames = names => [...names].filter(n => SECTION.test(n)).map(n => [n, +/(\d+)\.xml$/i.exec(n)?.[1] || 0]).sort((a, b) => a[1] - b[1]).map(x => x[0]);

// original(name) (optional): the part's bytes before this save's text edits. at.para numbers the paragraphs as the editor showed them, so with it a paragraph typed in
// before the drop target does not shift the drop. The core's own paragraph matcher (doc-picture-xml.mjs `alignParagraphs`) is used when it exports one;
// otherwise paragraphs are matched by their text, in order.
// Reads an XML stream (a section part, as inflated chunk by chunk) and hands every top-level <hp:p> paragraph, as text, to visit(text, number from 1).
// Memory stays at one paragraph plus one chunk, whatever the size of the part. visit may return false to stop early.
export async function eachTopParagraph(stream, visit) {
  const reader = stream.getReader(), re = /<(\/?)hp:p\b[^>]*?(\/?)>/g;
  let dec = null, buf = '', depth = 0, start = 0, scanned = 0, n = 0, done = false;
  try {
    while (!done) {
      const r = await reader.read(); done = r.done;
      if (!dec) { const b = r.value || new Uint8Array(); dec = new TextDecoder(b.length > 1 && ((b[0] === 0xff && b[1] === 0xfe) || (b[0] === 0x3c && b[1] === 0)) ? 'utf-16le' : 'utf-8'); }
      buf += dec.decode(r.value || new Uint8Array(), { stream: !done });
      for (;;) {
        re.lastIndex = scanned; const m = re.exec(buf);
        if (!m) { scanned = Math.max(scanned, buf.lastIndexOf('<')); break; }
        scanned = m.index + m[0].length;
        if (m[2] === '/') continue;
        if (m[1] !== '/') { if (depth++ === 0) start = m.index; continue; }
        if (--depth === 0) {
          const span = buf.slice(start, scanned); buf = buf.slice(scanned); scanned = 0; start = 0; n++;
          if ((await visit(span, n)) === false) return;
        }
      }
      if (depth === 0 && buf.length > 65536) { buf = buf.slice(buf.lastIndexOf('<')); scanned = 0; }   // text between paragraphs is never needed
    }
  } finally { try { await reader.cancel(); } catch { /* already closed */ } }
}
async function alignParas(O, E) {
  if (O.length === E.length && O.every((o, k) => o.i === E[k].i)) return new Map(O.map((o, k) => [o.i, E[k]]));
  try { const core = await import('../doc-picture-xml.mjs?v=0'); if (typeof core.alignParagraphs === 'function') return core.alignParagraphs(O, E); } catch { /* core not there: match by text */ }
  const m = new Map(); let j = 0, prev = null;
  for (const o of O) {
    let f = -1; for (let k = j; k < E.length && k < j + 40; k++) if (E[k].text === o.text) { f = k; break; }
    if (f >= 0) { m.set(o.i, E[f]); j = f + 1; prev = E[f]; } else if (prev) m.set(o.i, prev);
  }
  return m;
}
export async function applyEdits({ kind = 'hwpx', getPart, setPart, removePart, names, parts, edits, added = [], original }) {
  const pics = edits?.pictures || [], ops = edits?.zorder || [];
  if (!pics.length && !ops.length) return;
  const all = names ? [...names] : [];
  const secs = parts?.length ? parts : sectionNames(all.length ? all : await probeSections(getPart));
  const cache = new Map(), dirty = new Set();
  const text = async n => { if (cache.has(n)) return cache.get(n); const t = asText(await getPart(n)); cache.set(n, t); return t; };
  const put = (n, t) => { cache.set(n, t); dirty.add(n); };
  const addedBy = new Map();   // part -> ids of pictures added in this save
  for (const a of added) { if (!a?.part) continue; (addedBy.get(a.part) || addedBy.set(a.part, []).get(a.part)).push(String(a.mark)); }
  const addedKey = new Map(added.map(a => [a.key, a]));

  // 1. mark every targeted picture with a temporary key so later steps find it by key, whatever the text around it did
  let kSeq = 0;
  const keyOf = new Map();   // id -> key
  const marks = new Map();   // part -> [{ at, key }]
  const want = new Map();    // part -> Set of ordinals
  const parse = id => { const m = /^(.*)#(\d+)$/.exec(String(id)); return m ? { part: m[1], ord: +m[2] } : null; };
  const ids = new Set([...pics.map(p => p.id), ...ops.map(o => o.id), ...ops.map(o => o.to?.above), ...ops.map(o => o.to?.below)].filter(x => x && !String(x).startsWith('pic:')));
  for (const id of ids) {
    const r = parse(id); if (!r) fail('bad-id', 'One of the pictures could not be found in the saved file.');
    (want.get(r.part) || want.set(r.part, new Set()).get(r.part)).add(r.ord);
  }
  for (const [part, set] of want) {
    const xml = await text(part); if (xml == null) fail('no-part', 'A part of this document is missing, so the picture cannot be changed.');
    const list = numbered(xml, addedBy.get(part) || []);
    const ins = [];
    for (const ord of set) {
      const p = list[ord]; if (!p) fail('pic-missing', 'A picture could not be found in the saved file, so its change was not saved.');
      const key = 'k' + (++kSeq); keyOf.set(`${part}#${ord}`, key); ins.push({ at: p.a + '<hp:pic'.length, text: ` hmpk="${key}"` });
    }
    ins.sort((a, b) => b.at - a.at);
    let t = xml; for (const i of ins) t = t.slice(0, i.at) + i.text + t.slice(i.at);
    put(part, t);
  }
  for (const a of added) {   // new pictures that a z op names
    const need = ops.some(o => o.id === a.key || o.to?.above === a.key || o.to?.below === a.key); if (!need) continue;
    const xml = await text(a.part); const m = xml && new RegExp(`<hp:pic\\b[^>]*\\sid="${String(a.mark).replace(/[^\w-]/g, '')}"`).exec(xml);
    if (!m) continue;
    const key = 'k' + (++kSeq); keyOf.set(a.key, key);
    put(a.part, xml.slice(0, m.index + '<hp:pic'.length) + ` hmpk="${key}"` + xml.slice(m.index + '<hp:pic'.length));
  }
  const keyFor = id => keyOf.get(String(id));
  // finds a marked element: { part, a, b, el }
  const locate = async key => {
    for (const part of [...cache.keys()]) {
      const xml = cache.get(part); if (!xml) continue;
      const i = xml.indexOf(`hmpk="${key}"`); if (i < 0) continue;
      const a = xml.lastIndexOf('<hp:pic', i), b = endOfPic(xml, a);
      return { part, a, b, el: xml.slice(a, b) };
    }
    return null;
  };
  const replaceAt = (loc, text) => { const xml = cache.get(loc.part); put(loc.part, xml.slice(0, loc.a) + text + xml.slice(loc.b)); };

  // 2. the edits of each picture
  const deletedBins = new Set();
  const moves = [];
  for (const e of pics) {
    const key = keyFor(e.id); const loc = key && await locate(key);
    if (!loc) fail('pic-missing', 'A picture could not be found in the saved file, so its change was not saved.');
    if (e.deleted) { const b = readPic(loc.el).bin; if (b) deletedBins.add(b); replaceAt(loc, ''); continue; }
    const cur = readPic(loc.el), ref = e.ref || {};
    const dw = e.width != null && !near(e.width, cur.w, 0.02), dh = e.height != null && !near(e.height, cur.h, 0.02);
    const dc = e.crop && !sameCrop(e.crop, cur.crop);
    let el = loc.el;
    if (dw || dh || dc) el = placeSizeCrop(el, { w: dw || dc ? e.width : null, h: dh || dc ? e.height : null, crop: dc ? e.crop : null });
    if (e.at) moves.push({ key, e, wasInline: cur.treatAsChar });
    replaceAt(loc, el);
  }

  // 3. moves: a floating picture in front of the text at the page position; anchored to the paragraph of the drop when that is another one
  if (moves.length) {
    const zMax = async () => { let z = 0; for (const [, xml] of cache) if (xml) for (const m of xml.matchAll(/\szOrder="(-?\d+)"/g)) z = Math.max(z, +m[1]); return z; };
    let top = await zMax();
    for (const mv of moves) {
      const loc = await locate(mv.key); if (!loc) continue;
      const at = mv.e.at, x = at.x, y = at.y;
      if (!Number.isFinite(x) || !Number.isFinite(y)) fail('bad-place', 'Please drop the picture on a page.');
      const z = mv.wasInline ? ++top : null;
      let el = placeFloat(loc.el, x, y, z);
      let target = null;
      if (at.kind === 'flow' && at.para != null) target = await findPara(String(at.para));
      const xml = cache.get(loc.part);
      const inside = target && target.name === loc.part && loc.a >= target.para.a && loc.b <= target.para.b;
      if (!target || inside) { replaceAt(loc, el); continue; }
      // take it out of its run and put it into a run of the target paragraph
      const cut = xml.slice(0, loc.a) + xml.slice(loc.b);   // an emptied run is harmless
      put(loc.part, cut);
      const t2 = await text(target.name); const E2 = scan(t2, FORMATS.hwpx), para2 = E2.find(p => p.i === target.para.i); if (!para2) { put(loc.part, xml); fail('para-missing', 'The place for the picture was not found. It stays where it was.'); }
      const cs = /charPrIDRef="(\d+)"/.exec(para2.runOpen || '')?.[1] ?? '0';
      const lineseg = t2.lastIndexOf('<hp:linesegarray', para2.b), at2 = lineseg > para2.a && lineseg < para2.b ? lineseg : para2.b - (para2.name.length + 3);
      put(target.name, t2.slice(0, at2) + `<hp:run charPrIDRef="${cs}">${el}</hp:run>` + t2.slice(at2));
    }
  }
  async function findPara(id) {
    const m = /^(?:(\d+):)?(\d+)$/.exec(id); if (!m) return null;
    const name = secs[+(m[1] ?? 0)]; if (!name) return null;
    const xml = await text(name); if (xml == null) return null;
    const E = scan(xml, FORMATS.hwpx); let para = null;
    const ob = original ? await original(name) : null;
    if (ob) { const O = scan(asText(ob), FORMATS.hwpx), map = await alignParas(O, E); para = map.get(+m[2]) || null; } else para = E.find(p => p.i === +m[2]);
    if (!para) return null;
    const inTable = q => { const pre = xml.slice(0, q.a); return (pre.match(/<hp:tbl\b/g) || []).length > (pre.match(/<\/hp:tbl>/g) || []).length; };
    if (inTable(para)) { const k = E.indexOf(para), near2 = E.map((q, i) => [q, Math.abs(i - k)]).filter(([q]) => !inTable(q)).sort((p, q) => p[1] - q[1])[0]; if (near2) para = near2[0]; }
    return { name, para };
  }

  // 4. stacking order: renumber so that only the order between pictures changes
  for (const op of ops) {
    const key = keyFor(op.id); if (!key) continue;
    const loc = await locate(key); if (!loc) continue;
    const xml = cache.get(loc.part);
    const zs = [...xml.matchAll(/\szOrder="(-?\d+)"/g)].map(m => +m[1]);
    const mine = readPic(loc.el).z;
    let target = null;
    const rel = op.to?.above ?? op.to?.below, relKey = rel != null ? keyFor(rel) : null;
    let relLoc = relKey ? await locate(relKey) : null;
    if (relLoc && relLoc.part !== loc.part) relLoc = null;
    let newZ, shift = null;   // shift: (from, by) all z >= from move up by `by`
    if (op.to === 'front') newZ = Math.max(...zs, 0) + 1;
    else if (op.to === 'back') { const lo = Math.min(...zs, 0); newZ = lo - 1; }
    else if (relLoc) {
      target = readPic(relLoc.el).z;
      if (op.to.above != null) { shift = { from: target + 1, by: 1 }; newZ = target + 1; }
      else { shift = { from: target, by: 1 }; newZ = target; }
    } else continue;
    let t = xml;
    if (shift) t = t.replace(/(\szOrder=")(-?\d+)(")/g, (m, a, v, c) => (+v >= shift.from ? a + (+v + shift.by) + c : m));
    // the moved picture itself: set its own zOrder (after the shift, its element is found again by key)
    const i = t.indexOf(`hmpk="${key}"`), a = t.lastIndexOf('<hp:pic', i), end = t.indexOf('>', i) + 1;
    t = t.slice(0, a) + setAttrs(t.slice(a, end), { zOrder: newZ }) + t.slice(end);
    if (newZ < 0) t = t.replace(/(\szOrder=")(-?\d+)(")/g, (m, p, v, c) => p + (+v - newZ) + c);
    put(loc.part, t);
  }

  // 5. clean up: temporary keys out, then pictures nothing uses any more
  for (const [part, t] of [...cache]) if (dirty.has(part) && t) cache.set(part, t.replace(/\shmpk="k\d+"/g, ''));
  if (deletedBins.size) {
    const hpfName = all.find(n => /(^|\/)content\.hpf$/i.test(n)) || 'Contents/content.hpf';
    const hpf = await text(hpfName);
    const users = new Set();
    for (const n of all.length ? all : secs) if (/\.xml$/i.test(n) && !/^META-INF\//i.test(n) && n !== hpfName) { const x = await text(n); if (x) for (const m of x.matchAll(/binaryItemIDRef="([^"]*)"/g)) users.add(m[1]); }
    let h = hpf;
    for (const b of deletedBins) {
      if (users.has(b) || h == null) continue;
      const m = new RegExp(`<(\\w+:)?item\\b[^>]*\\sid="${b.replace(/[^\w-]/g, '')}"[^>]*?/?>`).exec(h); if (!m) continue;
      const href = attr(m[0], 'href'); h = h.replace(m[0], '');
      if (href && removePart) removePart(href);   // the picture file goes with its last picture (ctx.removePart, contract item 14)
    }
    if (h !== hpf) put(hpfName, h);
  }
  for (const n of dirty) setPart(n, cache.get(n));
}
function endOfPic(xml, a) {
  const re = /<(\/?)hp:pic\b[^>]*?(\/?)>/g; re.lastIndex = a; let d = 0, m;
  while ((m = re.exec(xml))) { if (m[2] === '/') continue; d += m[1] ? -1 : 1; if (d === 0) return m.index + m[0].length; }
  return xml.length;
}
async function probeSections(getPart) { const out = []; for (let i = 0; i < 64; i++) { const n = `Contents/section${i}.xml`; if (await getPart(n)) out.push(n); else if (i > 0) break; } return out; }
