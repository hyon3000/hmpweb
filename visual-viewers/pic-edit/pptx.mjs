// Picture edits in PresentationML (pptx pptm ppsx ppsm potx potm): move, resize, crop, delete and stacking order of the pictures a slide
// already holds and of the ones the user added. Contract: docs/picture-editing.md (writers). Entry: applyEdits(ctx), called by
// doc-picture-xml.mjs addPictures(kind 'pptx'). Also exports the slide parser the scanner (pic-scan/slides.mjs) shares, so there is one
// reading of "which pictures are on a slide and where".
//
// Everything is text surgery on the slide XML with a small tag tree (offsets into the original text), so nothing else in a part changes:
// no DOM, no re-serialising, works in Node and in the page.
import { resolvePart, relPart } from '../office-region/ooxml-parts.mjs?v=328752b0';

export const EMU_PT = 12700;
const dec = new TextDecoder(), enc = new TextEncoder();
const REL_IMAGE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/image';
const fail = (msg, code = 'pic-edit') => Object.assign(new Error(msg), { friendly: true, code });
const esc = s => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

// ---- a tiny XML tag tree --------------------------------------------------------------------------------------------------
export function parseXml(xml) {
  const TAG = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[[\s\S]*?\]\]>|<(\/?)([A-Za-z_][\w.:-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/g;
  const root = { name: '#root', attrs: '', kids: [], parent: null, s: 0, e: xml.length, cs: 0, ce: xml.length };
  let cur = root, m;
  while ((m = TAG.exec(xml))) {
    if (!m[2]) continue;
    if (m[1]) {
      if (cur.name !== m[2]) throw fail('This slide could not be read.');
      cur.ce = m.index; cur.e = m.index + m[0].length; cur = cur.parent; continue;
    }
    const self = m[3].endsWith('/'), end = m.index + m[0].length;
    const n = { name: m[2], attrs: m[3], kids: [], parent: cur, s: m.index, cs: end, ce: end, e: end, self };
    cur.kids.push(n);
    if (!self) cur = n;
  }
  if (cur !== root) throw fail('This slide could not be read.');
  return root;
}
export const local = n => n.name.slice(n.name.indexOf(':') + 1);
export const prefixOf = n => (n.name.includes(':') ? n.name.slice(0, n.name.indexOf(':')) : '');
export const kid = (n, k) => n?.kids.find(c => local(c) === k) ?? null;
export const kidsOf = (n, k) => (n ? n.kids.filter(c => local(c) === k) : []);
export const path = (n, ...ks) => ks.reduce((x, k) => (x ? kid(x, k) : null), n);
const unesc = s => s.replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
export function attr(n, k) {   // exact attribute name
  const m = new RegExp(`(?:^|\\s)${k.replace(/[.:]/g, '\\$&')}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(n?.attrs ?? '');
  return m ? unesc(m[1] ?? m[2]) : null;
}
export function rattr(n, k) {   // attribute with any namespace prefix (r:embed)
  const m = new RegExp(`(?:^|\\s)(?:[\\w.-]+:)?${k}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(n?.attrs ?? '');
  return m ? unesc(m[1] ?? m[2]) : null;
}
function walk(n, f) { for (const c of n.kids) { if (f(c) === false) continue; walk(c, f); } }
export const textOf = (xml, n) => xml.slice(n.s, n.e);
const splice = (xml, ops) => { for (const o of [...ops].sort((a, b) => b.s - a.s)) xml = xml.slice(0, o.s) + o.t + xml.slice(o.e); return xml; };
const num = v => { const n = Number(v); return Number.isFinite(n) ? n : 0; };

// ---- shapes, groups and their transforms ----------------------------------------------------------------------------------
// Affine matrices [a, b, c, d, e, f]: x' = a x + c y + e, y' = b x + d y + f.
const ID = [1, 0, 0, 1, 0, 0];
const mul = (m, n) => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
const move = (x, y) => [1, 0, 0, 1, x, y];
const scale = (x, y) => [x, 0, 0, y, 0, 0];
const rotate = deg => { const r = deg * Math.PI / 180, c = Math.cos(r), s = Math.sin(r); return [c, s, -s, c, 0, 0]; };
export const apply = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];

export function xfrmInfo(xf) {   // a:xfrm -> { x, y, w, h, rot (deg), flipH, flipV, chX, chY, chW, chH } in EMU, or null
  if (!xf) return null;
  const off = kid(xf, 'off'), ext = kid(xf, 'ext'); if (!off || !ext) return null;
  const co = kid(xf, 'chOff'), ce = kid(xf, 'chExt');
  return {
    x: num(attr(off, 'x')), y: num(attr(off, 'y')), w: num(attr(ext, 'cx')), h: num(attr(ext, 'cy')),
    rot: num(attr(xf, 'rot')) / 60000, flipH: /^(1|true)$/.test(attr(xf, 'flipH') ?? ''), flipV: /^(1|true)$/.test(attr(xf, 'flipV') ?? ''),
    chX: co ? num(attr(co, 'x')) : null, chY: co ? num(attr(co, 'y')) : null, chW: ce ? num(attr(ce, 'cx')) : null, chH: ce ? num(attr(ce, 'cy')) : null,
  };
}
// child coordinates -> parent coordinates of a group (the same maths the slide renderer uses)
export function groupMatrix(grp) {
  const f = xfrmInfo(path(grp, 'grpSpPr', 'xfrm'));
  if (!f || !f.chW || !f.chH) return null;
  let m = move(f.x + f.w / 2, f.y + f.h / 2);
  if (f.rot) m = mul(m, rotate(f.rot));
  if (f.flipH || f.flipV) m = mul(m, scale(f.flipH ? -1 : 1, f.flipV ? -1 : 1));
  m = mul(m, move(-f.w / 2, -f.h / 2));
  m = mul(m, scale(f.w / f.chW, f.h / f.chH));
  return mul(m, move(-f.chX, -f.chY));
}
const plain = m => Math.abs(m[1]) < 1e-9 && Math.abs(m[2]) < 1e-9 && m[0] > 0 && m[3] > 0;   // only scale + shift

// Every p:pic of a slide in drawing order (groups flattened): { node, id, name, rid, groups, m, plainGroups, hidden, xf (own, may be null), ph }
export function parseSlide(xml) {
  const root = parseXml(xml), sld = root.kids.find(k => local(k) === 'sld' || local(k) === 'sldLayout' || local(k) === 'sldMaster') ?? null;
  const tree = path(sld, 'cSld', 'spTree');
  const pics = [], texts = [];   // texts: the shapes that carry words, with their place in the drawing order (`order` counts every drawn shape, pictures too)
  let order = 0;
  const visit = (parent, groups, m, broken) => {
    for (const n of parent.kids) {
      const k = local(n);
      if (k === 'sp' || k === 'pic' || k === 'cxnSp' || k === 'graphicFrame') order++;
      if (k === 'sp') { const tb = kid(n, 'txBody'); if (tb && /<a:t(?:\s[^>]*)?>[^<]*\S/.test(xml.slice(tb.s, tb.e))) texts.push({ node: n, order, groups, m, ph: path(n, 'nvSpPr', 'nvPr', 'ph'), xf: xfrmInfo(path(n, 'spPr', 'xfrm')) }); }
      if (k === 'grpSp') {
        const gm = groupMatrix(n);
        visit(n, [...groups, n], gm ? mul(m, gm) : m, broken || !gm);
      } else if (k === 'pic') {
        const c = path(n, 'nvPicPr', 'cNvPr'), blip = path(n, 'blipFill', 'blip');
        pics.push({
          order, node: n, id: attr(c, 'id'), name: attr(c, 'name') ?? '', descr: attr(c, 'descr') ?? '', hidden: /^(1|true)$/.test(attr(c, 'hidden') ?? ''),
          rid: blip ? rattr(blip, 'embed') : null, link: blip ? rattr(blip, 'link') : null, blip,
          groups, m, brokenGroup: broken, plainGroups: !broken && plain(m), xf: xfrmInfo(path(n, 'spPr', 'xfrm')), ph: path(n, 'nvPicPr', 'nvPr', 'ph'),
        });
      }
    }
  };
  if (tree) visit(tree, [], ID, false);
  return { root, sld, tree, pics, texts };
}
export function srcRect(blipFill) {   // the file's own crop as shares of the full picture: { l, t, r, b }
  const r = kid(blipFill, 'srcRect'), g = k => (r ? num(attr(r, k)) / 100000 : 0);
  return { l: g('l'), t: g('t'), r: g('r'), b: g('b') };
}

// ---- package helpers ------------------------------------------------------------------------------------------------------
const safe = (src, t) => { try { return resolvePart(src, t); } catch { return null; } };
const asText = b => (b == null ? null : typeof b === 'string' ? b : dec.decode(b));
function relsOf(xml) {   // [{ id, type, target (as written), mode, node }]
  const out = [];
  for (const m of xml.matchAll(/<Relationship\b[^>]*?\/?>/g)) {
    const t = m[0], f = k => new RegExp(`\\s${k}="([^"]*)"`).exec(t)?.[1] ?? null;
    out.push({ id: f('Id'), type: f('Type') ?? '', target: f('Target'), mode: f('TargetMode'), s: m.index, e: m.index + t.length });
  }
  return out;
}
const sourceOfRels = rn => { const m = /^(.*)_rels\/([^/]*)\.rels$/.exec(rn); return m ? m[1] + m[2] : null; };
function relPath(from, to) {
  const a = from.split('/').slice(0, -1), b = to.split('/'); let i = 0;
  while (i < a.length && i < b.length - 1 && a[i] === b[i]) i++;
  return [...a.slice(i).map(() => '..'), ...b.slice(i)].join('/');
}

// ---- timing / animation, connectors ---------------------------------------------------------------------------------------
// Every reference to shape `id` that PowerPoint would complain about when the shape is gone.
function dropReferences(xml, id) {
  for (let guard = 0; guard < 400; guard++) {
    const root = parseXml(xml), sld = root.kids.find(k => local(k) === 'sld'); if (!sld) return xml;
    const timing = kid(sld, 'timing'); let hit = null, ops = null;
    if (timing) walk(timing, n => { if (!hit && local(n) === 'spTgt' && attr(n, 'spid') === String(id)) { hit = n; return false; } });
    if (hit) {
      // the effect (a par with a preset id) it belongs to; else the nearest par or seq
      let eff = null, any = null;
      for (let p = hit.parent; p && p !== timing; p = p.parent) {
        const k = local(p);
        if ((k === 'par') && !eff && kid(p, 'cTn') && attr(kid(p, 'cTn'), 'presetID') != null) eff = p;
        if ((k === 'par' || k === 'seq') && !any) any = p;
      }
      let victim = eff || any; if (!victim) { ops = [{ s: hit.s, e: hit.e, t: '' }]; }
      else {
        // an emptied click group goes too; the main sequence itself stays
        for (let up = victim.parent; up; up = up.parent) {
          if (local(up) !== 'childTnLst' || up.kids.length > 1) break;
          const owner = up.parent?.parent;   // childTnLst -> cTn -> par
          if (!owner || local(owner) !== 'par' || !kid(owner, 'cTn') || /mainSeq|tmRoot/.test(attr(kid(owner, 'cTn'), 'nodeType') ?? '')) break;
          victim = owner; up = owner.parent;
        }
        ops = [{ s: victim.s, e: victim.e, t: '' }];
      }
      xml = splice(xml, ops); continue;
    }
    const drop = [];
    if (timing) {
      const bld = kid(timing, 'bldLst');
      if (bld) { for (const b of bld.kids) if (attr(b, 'spid') === String(id)) drop.push(b); if (drop.length && drop.length === bld.kids.length) { drop.length = 0; drop.push(bld); } }
    }
    walk(sld, n => { const k = local(n); if ((k === 'stCxn' || k === 'endCxn') && attr(n, 'id') === String(id)) drop.push(n); });
    if (drop.length) { xml = splice(xml, drop.map(n => ({ s: n.s, e: n.e, t: '' }))); continue; }
    break;
  }
  // nothing left to animate: drop the (now empty) timing tree
  const root = parseXml(xml), sld = root.kids.find(k => local(k) === 'sld'), timing = sld && kid(sld, 'timing');
  if (timing) { let live = false; walk(timing, n => { if (local(n) === 'spTgt' || attr(n, 'presetID') != null) live = true; }); if (!live && / (?:spid|presetID)=/.test(xml.slice(timing.s, timing.e)) === false && /<[\w:]*childTnLst\s*\/>|<[\w:]*childTnLst>\s*<\/[\w:]*childTnLst>/.test(xml.slice(timing.s, timing.e))) xml = splice(xml, [{ s: timing.s, e: timing.e, t: '' }]); }
  return xml;
}

// ---- the edits ------------------------------------------------------------------------------------------------------------
const emuInt = v => Math.round(v);
function xfrmText(prefix, attrs, x, y, cx, cy) {
  const a = attrs.replace(/\/\s*$/, '');
  return `<${prefix}:xfrm${a}><${prefix}:off x="${emuInt(x)}" y="${emuInt(y)}"/><${prefix}:ext cx="${emuInt(cx)}" cy="${emuInt(cy)}"/></${prefix}:xfrm>`;
}
// geometry: { x, y, cx, cy } in the picture's own coordinates (EMU)
function geometryOps(xml, pic, g) {
  const n = pic.node, spPr = kid(n, 'spPr'), ap = pic.blip ? prefixOf(pic.blip) || 'a' : 'a', pp = prefixOf(n) || 'p';
  if (!spPr) {
    const bf = kid(n, 'blipFill'), at = bf ? bf.e : kid(n, 'nvPicPr')?.e ?? n.cs;
    return [{ s: at, e: at, t: `<${pp}:spPr>${xfrmText(ap, '', g.x, g.y, g.cx, g.cy)}<${ap}:prstGeom prst="rect"><${ap}:avLst/></${ap}:prstGeom></${pp}:spPr>` }];
  }
  const xf = kid(spPr, 'xfrm');
  if (xf) return [{ s: xf.s, e: xf.e, t: xfrmText(prefixOf(xf) || ap, xf.attrs, g.x, g.y, g.cx, g.cy) }];
  const t = xfrmText(ap, '', g.x, g.y, g.cx, g.cy);
  if (spPr.self) return [{ s: spPr.s, e: spPr.e, t: `<${prefixOf(spPr) || pp}:spPr>${t}</${prefixOf(spPr) || pp}:spPr>` }];
  return [{ s: spPr.cs, e: spPr.cs, t }];
}
function cropOps(pic, crop) {
  const bf = kid(pic.node, 'blipFill'), blip = pic.blip; if (!bf || !blip) return [];
  const ap = prefixOf(blip) || 'a', old = kid(bf, 'srcRect');
  const v = k => Math.round(Math.max(0, num(crop?.[k])) * 100000);
  const at = ['l', 't', 'r', 'b'].filter(k => v(k) > 0).map(k => ` ${k}="${v(k)}"`).join('');
  const t = at ? `<${ap}:srcRect${at}/>` : '';
  if (old) return [{ s: old.s, e: old.e, t }];
  return t ? [{ s: blip.e, e: blip.e, t }] : [];
}
const close = (a, b, eps) => Math.abs(a - b) <= eps;
const cropSame = (a, b) => ['l', 't', 'r', 'b'].every(k => close(num(a?.[k]), num(b?.[k]), 1e-6));

export async function applyEdits({ kind, getPart, setPart, names, parts, edits, added, removePart } = {}) {
  const pictures = (edits?.pictures ?? []), zorder = (edits?.zorder ?? []);
  if (!pictures.length && !zorder.length) return;
  const text = new Map(), dirty = new Set(), gone = new Set();
  const read = async n => { if (text.has(n)) return text.get(n); const t = asText(await getPart(n)); text.set(n, t); return t; };
  const write = (n, t) => { text.set(n, t); dirty.add(n); };
  const split = id => { const i = String(id).lastIndexOf('#'); if (i < 0) throw fail('That picture is not in this presentation any more.'); return [String(id).slice(0, i), String(id).slice(i + 1)]; };
  const slideText = async part => { const t = await read(part); if (t == null) throw fail('A slide of this presentation could not be found.'); return t; };
  const find = (xml, cid) => { const s = parseSlide(xml), pic = s.pics.find(p => p.id === String(cid)); if (!pic) throw fail('A picture on this slide could not be found.'); return { s, pic }; };
  const where = new Map();   // scanner id / 'pic:<n>' -> { part, cid } (a picture that moved to another slide changes place)
  for (const a of added ?? []) where.set(a.key, { part: a.part, cid: String(a.mark) });
  const locate = id => { if (where.has(id)) return where.get(id); if (String(id).includes('#')) { const [part, cid] = split(id); return { part, cid }; } return undefined; };

  // ---- 1. properties of existing pictures, deletions -----------------------------------------------------------------------
  for (const e of pictures) {
    const [part, cid] = split(e.id); let xml = await slideText(part);
    where.set(e.id, { part, cid });
    const { pic } = find(xml, cid);
    if (e.deleted) {
      xml = splice(xml, [{ s: pic.node.s, e: pic.node.e, t: '' }]);
      xml = dropReferences(xml, cid); write(part, xml); where.delete(e.id);
      await dropRelIfUnused(part, pic.rid);
      continue;
    }
    const ref = e.ref ?? {}, ops = [];
    const sizeSame = pic.xf && close(num(e.width), num(ref.width), 0.01) && close(num(e.height), num(ref.height), 0.01);
    const moved = e.at && Number.isFinite(e.at.x) && Number.isFinite(e.at.y);
    const crossSlide = moved && e.at.page != null && ref.page != null && e.at.page !== ref.page;
    if (crossSlide) { await moveToSlide(e, part, cid, pic, xml); continue; }
    if (moved || !sizeSame) {
      if (!pic.plainGroups) throw fail('This picture sits in a group that is turned or flipped, so it cannot be moved or resized here.');
      const m = pic.m, w = num(e.width) * EMU_PT, h = num(e.height) * EMU_PT;
      const sx = m[0], sy = m[3];
      const sxEmu = moved ? e.at.x * EMU_PT : (ref.x ?? 0) * EMU_PT, syEmu = moved ? e.at.y * EMU_PT : (ref.y ?? 0) * EMU_PT;
      const x = pic.xf && !moved ? pic.xf.x : (sxEmu - m[4]) / sx, y = pic.xf && !moved ? pic.xf.y : (syEmu - m[5]) / sy;
      const cx = sizeSame ? pic.xf.w : w / sx, cy = sizeSame ? pic.xf.h : h / sy;
      if (!(cx >= 0 && cy >= 0)) throw fail('That size is not possible for this picture.');
      ops.push(...geometryOps(xml, pic, { x, y, cx, cy }));
    }
    if (e.crop && !cropSame(e.crop, ref.crop ?? srcRect(kid(pic.node, 'blipFill')))) ops.push(...cropOps(pic, e.crop));
    if (ops.length) write(part, splice(xml, ops));
  }

  // a picture dragged onto another slide: it is added there (same image part) and removed here
  async function moveToSlide(e, part, cid, pic, xml) {
    const slides = parts?.filter(p => /^ppt\/slides\/slide\d+\.xml$/.test(p));
    const target = e.at.part ?? (slides && slides[e.at.page]) ?? null;
    if (!target) throw fail('That picture could not be moved to the other slide.');
    let txml = await slideText(target); if (target === part) throw fail('That picture could not be moved to the other slide.');
    const srcRels = relsOf((await read(relPart(part))) ?? ''), rel = srcRels.find(r => r.id === pic.rid);
    if (!rel || rel.mode === 'External') throw fail('That picture could not be moved to the other slide.');
    const media = resolvePart(part, rel.target), rid = await addRel(target, media);
    let nid = 1; for (const m of txml.matchAll(/<[\w:]*cNvPr\b[^>]*\sid="(\d+)"/g)) nid = Math.max(nid, +m[1] + 1);
    let body = textOf(xml, pic.node).replace(new RegExp(`(\\bembed\\s*=\\s*)(["'])${pic.rid}\\2`), `$1$2${rid}$2`).replace(/(<[\w:]*cNvPr\b[^>]*\sid=)"\d+"/, `$1"${nid}"`);
    // own geometry, in slide coordinates (the group it came from does not exist there)
    const WRAP = '<p:sld xmlns:p="p" xmlns:a="a" xmlns:r="r"><p:cSld><p:spTree>', END = '</p:spTree></p:cSld></p:sld>';
    let w1 = WRAP + body + END; const sp = parseSlide(w1).pics[0];
    const gops = geometryOps(w1, sp, { x: e.at.x * EMU_PT, y: e.at.y * EMU_PT, cx: num(e.width) * EMU_PT, cy: num(e.height) * EMU_PT });
    w1 = splice(w1, gops); body = w1.slice(WRAP.length, w1.length - END.length);
    const tp = parseSlide(txml); if (!tp.tree) throw fail('That picture could not be moved to the other slide.');
    let at = tp.tree.ce; const ext = kid(tp.tree, 'extLst'); if (ext) at = ext.s;
    txml = txml.slice(0, at) + body + txml.slice(at); write(target, txml);
    where.set(e.id, { part: target, cid: String(nid) });
    let sx = xml; sx = splice(sx, [{ s: pic.node.s, e: pic.node.e, t: '' }]); sx = dropReferences(sx, cid); write(part, sx);
    await dropRelIfUnused(part, pic.rid);
    if (e.crop && !cropSame(e.crop, e.ref?.crop)) { const r = find(await read(target), String(nid)); write(target, splice(await read(target), cropOps(r.pic, e.crop))); }
  }
  async function addRel(slide, media) {
    const rn = relPart(slide); let x = await read(rn);
    if (x == null) x = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>';
    const list = relsOf(x), ex = list.find(r => r.mode !== 'External' && r.target && safe(slide, r.target) === media && r.type === REL_IMAGE);
    if (ex) return ex.id;
    let k = 1; for (const r of list) { const m = /^rId(\d+)$/.exec(r.id ?? ''); if (m) k = Math.max(k, +m[1] + 1); }
    const id = 'rId' + k, rel = `<Relationship Id="${id}" Type="${REL_IMAGE}" Target="${esc(relPath(slide, media))}"/>`;
    x = /<\/Relationships\s*>/.test(x) ? x.replace(/<\/Relationships\s*>/, rel + '</Relationships>') : x.replace(/<Relationships\b([^>]*)\/>/, `<Relationships$1>${rel}</Relationships>`);
    write(rn, x); return id;
  }
  // after a picture is gone: its relationship (when nothing else on the slide uses the id), then its image part (when nothing else uses it)
  async function dropRelIfUnused(part, rid) {
    if (!rid) return;
    const xml = await read(part); if (new RegExp(`["']${rid}["']`).test(xml)) return;
    const rn = relPart(part), rx = await read(rn); if (rx == null) return;
    const rel = relsOf(rx).find(r => r.id === rid); if (!rel) return;
    write(rn, rx.slice(0, rel.s) + rx.slice(rel.e));
    if (rel.mode === 'External' || rel.type !== REL_IMAGE || !rel.target || !names) return;
    const media = safe(part, rel.target); if (!media || gone.has(media)) return;
    for (const n of names) {
      if (!n.endsWith('.rels')) continue;
      const rt = await read(n); if (!rt) continue; const src = sourceOfRels(n) ?? '';
      for (const r of relsOf(rt)) if (r.mode !== 'External' && r.target && (src ? safe(src, r.target) : safe('x', r.target)) === media) return;
    }
    if (typeof removePart === 'function') { removePart(media); gone.add(media); }
  }

  // ---- 2. stacking order ---------------------------------------------------------------------------------------------------
  for (const op of zorder) {
    const at = locate(op.id); if (!at) { if (String(op.id).startsWith('pic:')) continue; throw fail('A picture of this slide could not be found.'); }
    let xml = await slideText(at.part); const { s, pic } = find(xml, at.cid);
    if (pic.groups.length) throw fail('Pictures inside a group keep their order inside that group.');
    const tree = s.tree, self = pic.node;
    let ref = null, side = 'front';
    if (op.to === 'front') side = 'front'; else if (op.to === 'back') side = 'back';
    else {
      const key = op.to?.above ?? op.to?.below, other = locate(key);
      if (!other || other.part !== at.part) { if (String(key).startsWith('pic:') || other === undefined) continue; throw fail('Those two pictures are not on the same slide.'); }
      const o = s.pics.find(q => q.id === String(other.cid)); if (!o) throw fail('A picture of this slide could not be found.'); let top = o.node; while (top.parent && top.parent !== tree) top = top.parent;
      ref = top; side = op.to.above != null ? 'above' : 'below';
      if (top === self) continue;
    }
    const piece = xml.slice(self.s, self.e); let pos;
    if (side === 'front') { const ext = kid(tree, 'extLst'); pos = ext ? ext.s : tree.ce; }
    else if (side === 'back') { const lead = tree.kids.filter(k => /^(nvGrpSpPr|grpSpPr)$/.test(local(k))); pos = lead.length ? Math.max(...lead.map(k => k.e)) : tree.cs; }
    else pos = side === 'above' ? ref.e : ref.s;
    if (pos >= self.s && pos <= self.e) continue;   // already there
    xml = pos > self.e ? xml.slice(0, self.s) + xml.slice(self.e, pos) + piece + xml.slice(pos) : xml.slice(0, pos) + piece + xml.slice(pos, self.s) + xml.slice(self.e);
    write(at.part, xml);
  }

  for (const n of dirty) setPart(n, text.get(n));
}
