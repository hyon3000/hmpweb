// Save As for Word (.docx): applies the picture edits of the store (docs/picture-editing.md section 4) to the package parts.
//   resize  -> wp:extent and pic:spPr a:xfrm a:ext        crop -> a:srcRect (1/1000 %)
//   move    -> anchor positionH / positionV relative to the page; an inline picture becomes an anchored "in front of text" picture
//   z order -> relativeHeight of the anchors (behindDoc is never touched)
//   delete  -> the drawing goes; its image part and relationship go too when nothing else uses them
// Works on the XML text only (no DOM), so the node tests run it. Pictures are found by their wp:docPr id (the id the scanner gives).
import { applyOps } from '../pic-geom.mjs?v=0';
const EMU = 12700, dec = new TextDecoder('utf-8', { ignoreBOM: true }), enc = new TextEncoder();
const friendly = m => Object.assign(new Error(m), { friendly: true, hmpFriendly: true });
const emu = pt => Math.round(pt * EMU);
const esc = s => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
const attr = (tag, name) => { const m = new RegExp(`\\s${name}="([^"]*)"`).exec(tag); return m ? m[1] : null; };
const textOf = v => (v == null ? null : typeof v === 'string' ? v : dec.decode(v));

// Top-level drawings of a part that are not inside a text box: [{ a, b, xml, id, n, inline }].
function drawingsOf(xml) {
  const boxes = []; { const re = /<w:txbxContent\b[^>]*>|<\/w:txbxContent>/g; let d = 0, s = 0, m; while ((m = re.exec(xml))) { if (m[0][1] === '/') { if (--d === 0) boxes.push([s, m.index]); } else if (d++ === 0) s = m.index; } }
  const out = [], re = /<w:drawing\b[^>]*>|<\/w:drawing>/g, seen = new Map(); let d = 0, s = 0, m;
  while ((m = re.exec(xml))) {
    if (m[0][1] === '/') { if (--d === 0 && !boxes.some(([x, y]) => s > x && s < y)) { const b = m.index + m[0].length, text = xml.slice(s, b), dp = /<wp:docPr\b[^>]*>/.exec(text), id = dp ? attr(dp[0], 'id') : null; if (id != null) { const n = (seen.get(id) || 0) + 1; seen.set(id, n); out.push({ a: s, b, xml: text, id, n, inline: /^<w:drawing\b[^>]*>\s*<wp:inline\b/.test(text), anchor: /<wp:anchor\b/.test(text) }); } } }
    else if (d++ === 0) s = m.index;
  }
  return out;
}
const keyOf = d => (d.n > 1 ? d.id + '#' + d.n : d.id);
const cropXml = c => { const v = k => Math.round(Math.max(0, Math.min(0.95, +c?.[k] || 0)) * 1e5); const l = v('l'), t = v('t'), r = v('r'), b = v('b'); return l || t || r || b ? `<a:srcRect l="${l}" t="${t}" r="${r}" b="${b}"/>` : ''; };

function setSize(x, e) {
  x = x.replace(/<wp:extent\b[^>]*\/>/, `<wp:extent cx="${emu(e.width)}" cy="${emu(e.height)}"/>`);
  const sp = x.search(/<pic:spPr\b/); if (sp >= 0) { const head = x.slice(0, sp), tail = x.slice(sp).replace(/<a:ext\b[^>]*\/>/, `<a:ext cx="${emu(e.width)}" cy="${emu(e.height)}"/>`); x = head + tail; }
  return x;
}
function setCrop(x, c) {
  const bf = /<pic:blipFill\b[\s\S]*?<\/pic:blipFill>/.exec(x); if (!bf) return x;
  let b = bf[0].replace(/<a:srcRect\b[^>]*\/>/, '');
  const src = cropXml(c);
  if (src) { if (/<\/a:blip>/.test(b)) b = b.replace('</a:blip>', '</a:blip>' + src); else b = b.replace(/(<a:blip\b[^>]*\/>)/, '$1' + src); }
  return x.slice(0, bf.index) + b + x.slice(bf.index + bf[0].length);
}
const posXml = (x, y) => `<wp:positionH relativeFrom="page"><wp:posOffset>${emu(x)}</wp:posOffset></wp:positionH><wp:positionV relativeFrom="page"><wp:posOffset>${emu(y)}</wp:posOffset></wp:positionV>`;
function setMove(x, at, inline, height) {
  if (!Number.isFinite(at?.x) || !Number.isFinite(at?.y)) throw friendly('A picture could not be moved in this document.');
  if (inline) { // an inline picture becomes an anchored picture in front of the text at that place on the page
    const ext = /<wp:extent\b[^>]*\/>/.exec(x)?.[0] || '<wp:extent cx="0" cy="0"/>', eff = /<wp:effectExtent\b[^>]*\/>/.exec(x)?.[0] || '<wp:effectExtent l="0" t="0" r="0" b="0"/>';
    const dp = /<wp:docPr\b[^>]*?(?:\/>|>[\s\S]*?<\/wp:docPr>)/.exec(x)?.[0] || '', fr = /<wp:cNvGraphicFramePr\b[\s\S]*?(?:<\/wp:cNvGraphicFramePr>|\/>)/.exec(x)?.[0] || '', g = /<a:graphic\b[\s\S]*<\/a:graphic>/.exec(x)?.[0] || '';
    const open = /^<w:drawing\b[^>]*>/.exec(x)[0], ns = (/<wp:inline\b([^>]*)>/.exec(x)?.[1] || '').replace(/\s(dist[TBLR])="[^"]*"/g, '');
    return `${open}<wp:anchor${ns} distT="0" distB="0" distL="0" distR="0" simplePos="0" relativeHeight="@@Z@@" behindDoc="0" locked="0" layoutInCell="1" allowOverlap="1"><wp:simplePos x="0" y="0"/>${posXml(at.x, at.y)}${ext}${eff}<wp:wrapNone/>${dp}${fr}${g}</wp:anchor></w:drawing>`;
  }
  x = x.replace(/<wp:positionH\b[\s\S]*?<\/wp:positionH>/, '').replace(/<wp:positionV\b[\s\S]*?<\/wp:positionV>/, '');
  x = x.replace(/(<wp:simplePos\b[^>]*\/>)/, '$1' + posXml(at.x, at.y)).replace(/(<wp:anchor\b[^>]*?)\ssimplePos="1"/, '$1 simplePos="0"');
  return x;
}
const blipRid = x => /<a:blip\b[^>]*\sr:(?:embed|link)="([^"]+)"/.exec(x)?.[1] || null;

// ---- Huge parts: a part that does not fit in memory as one string is read twice in pieces (partChunks): the first pass finds the pictures, the second writes the part
// again with only those pictures changed (setPartStream). Memory stays at a few pieces plus the pictures' own XML. ----
// Splits the text of a part into { t: 'text' | 'drawing', s, boxed }: a top-level <w:drawing>…</w:drawing> is one piece (boxed = inside a text box, never edited here).
async function* pieces(chunks) {
  const td = new TextDecoder('utf-8', { ignoreBOM: true }), re = /<w:txbxContent\b[^>]*>|<\/w:txbxContent>|<w:drawing\b[^>]*>|<\/w:drawing>/g;
  let buf = '', box = 0, dd = 0, boxed = false, segStart = 0, from = 0;
  const run = function* (final) {
    const lt = buf.lastIndexOf('<'), limit = final || lt < 0 || buf.indexOf('>', lt) >= 0 ? buf.length : lt;
    re.lastIndex = from; let m;
    while ((m = re.exec(buf)) && m.index + m[0].length <= limit) {
      const i = m.index, close = m[0][1] === '/', end = i + m[0].length;
      if (/txbxContent/.test(m[0])) { box += close ? -1 : 1; continue; }
      if (!close) { if (dd++ === 0) { if (i > segStart) yield { t: 'text', s: buf.slice(segStart, i) }; segStart = i; boxed = box > 0; } }
      else if (--dd === 0) { yield { t: 'drawing', s: buf.slice(segStart, end), boxed }; segStart = end; }
    }
    if (dd === 0) { if (limit > segStart) yield { t: 'text', s: buf.slice(segStart, limit) }; buf = buf.slice(limit); segStart = 0; from = 0; }
    else { buf = buf.slice(segStart); const keep = Math.max(0, limit - segStart); segStart = 0; from = keep; }
  };
  for await (const c of chunks) { buf += td.decode(c, { stream: true }); yield* run(false); }
  buf += td.decode(); yield* run(true);
}
const ridCount = (s, into) => { for (const m of s.matchAll(/\sr:(?:embed|link|id)="([^"]+)"/g)) into.set(m[1], (into.get(m[1]) || 0) + 1); };
async function streamLoad(chunks) {
  const list = [], rids = new Map(), seen = new Map(); let idx = 0, any = false;
  for await (const pc of pieces(chunks)) {
    any = true;
    if (pc.t !== 'drawing') { ridCount(pc.s, rids); continue; }
    ridCount(pc.s, rids);
    if (pc.boxed) continue;
    const piece = idx++, d = drawingsOf(pc.s)[0]; if (!d) continue;
    const n = (seen.get(d.id) || 0) + 1; seen.set(d.id, n); d.n = n; d.piece = piece; list.push(d);
  }
  return any ? { list, rids } : null;
}
export async function applyEdits({ getPart, setPart, removePart, names = [], edits, added = [], partChunks, setPartStream }) {
  const pics = (edits?.pictures || []).filter(Boolean), ops = edits?.zorder || [];
  if (!pics.length && !ops.length) return;
  const partNames = ['word/document.xml', ...names.filter(n => /^word\/(header|footer)\d*\.xml$/.test(n))];
  const parts = new Map(); // name -> { xml, list, changed }
  for (const n of partNames) {
    const t = textOf(await getPart(n));
    if (t != null) { parts.set(n, { xml: t, list: drawingsOf(t), changed: false }); continue; }
    if (n === 'word/document.xml' && partChunks && setPartStream) { const s = await streamLoad(partChunks(n)); if (s) parts.set(n, { xml: null, stream: true, list: s.list, rids: s.rids, changed: false }); }   // too big for one string
  }
  if (!parts.size) throw friendly('This document has no body to change pictures in.');
  const byKey = new Map(); // scanner id -> { name, d }
  for (const [name, p] of parts) for (const d of p.list) byKey.set(keyOf(d), { name, d });
  const idOfNew = new Map(added.map(a => [a.key, String(a.mark)])); // 'pic:3' -> its docPr id
  const resolve = id => (String(id).startsWith('pic:') ? (idOfNew.get(id) != null ? idOfNew.get(id) : null) : id);
  // stacking: the anchors of each part, bottom first; the ops are applied to that list and the numbers are handed out again in the new order
  const heights = new Map();
  if (ops.length) {
    for (const [name, p] of parts) {
      const anchors = p.list.filter(d => d.anchor && !d.inline).map(d => ({ key: keyOf(d), h: +attr(/<wp:anchor\b[^>]*>/.exec(d.xml)[0], 'relativeHeight') || 0 }));
      const order = anchors.map((a, i) => ({ ...a, i })).sort((a, b) => a.h - b.h || a.i - b.i).map(a => a.key);
      const mine = new Set(order), mapped = [];
      for (const op of ops) {
        const id = resolve(op.id); if (id == null || !mine.has(id)) continue;
        const to = op.to && typeof op.to === 'object' ? { [op.to.above != null ? 'above' : 'below']: resolve(op.to.above ?? op.to.below) } : op.to;
        if (to && typeof to === 'object' && !mine.has(Object.values(to)[0])) continue;
        mapped.push({ id, to });
      }
      if (!mapped.length) continue;
      const next = applyOps(order, mapped), base = Math.max(251658240, ...anchors.map(a => a.h).filter(h => h < 4e9)) - 0;
      const start = Math.min(...anchors.map(a => a.h)) > 0 ? Math.min(...anchors.map(a => a.h)) : 251658240;
      next.forEach((k, i) => heights.set(name + '|' + k, start + i * 2 + 2));
    }
  }
  const dropRids = []; // [{ name, rid }] images whose drawing was removed
  for (const e of pics) {
    const hit = byKey.get(String(e.id)); if (!hit) { if (/^vml:/.test(String(e.id)) && e.deleted) { deleteVml(parts, String(e.id)); continue; } throw friendly('A picture you changed was not found in the saved document. Nothing was saved; try saving again after reopening the file.'); }
    const p = parts.get(hit.name), d = hit.d;
    if (e.deleted) { d.out = ''; if (blipRid(d.xml)) dropRids.push({ name: hit.name, rid: blipRid(d.xml) }); p.changed = true; continue; }
    let x = d.out ?? d.xml;
    const r = e.ref || {};
    if (e.width && e.height && (Math.abs(e.width - r.width) > 0.01 || Math.abs(e.height - r.height) > 0.01)) x = setSize(x, e);
    if (e.crop && !(Math.abs((e.crop.l || 0) - (r.crop?.l || 0)) < 1e-4 && Math.abs((e.crop.t || 0) - (r.crop?.t || 0)) < 1e-4 && Math.abs((e.crop.r || 0) - (r.crop?.r || 0)) < 1e-4 && Math.abs((e.crop.b || 0) - (r.crop?.b || 0)) < 1e-4)) x = setCrop(x, e.crop);
    if (e.at) { x = setMove(x, e.at, d.inline && !/<wp:anchor\b/.test(x)); if (/@@Z@@/.test(x)) { const top = Math.max(251658240, ...[...parts.values()].flatMap(q => q.list.map(z => +attr(/<wp:anchor\b[^>]*>/.exec(z.xml)?.[0] || '', 'relativeHeight') || 0))); x = x.replace('@@Z@@', String(top + 2)); } }
    if (x !== d.xml) { d.out = x; p.changed = true; }
  }
  const finalXml = (name, d) => {
    let x = d.out ?? d.xml; const h = heights.get(name + '|' + keyOf(d));
    if (h != null && /<wp:anchor\b/.test(x)) x = x.replace(/(<wp:anchor\b[^>]*?)\srelativeHeight="[^"]*"/, `$1 relativeHeight="${h}"`).replace(/<wp:anchor\b(?![^>]*relativeHeight)/, `<wp:anchor relativeHeight="${h}"`);
    return x;
  };
  for (const [name, p] of parts) {
    if (!p.changed && ![...p.list].some(d => heights.has(name + '|' + keyOf(d)))) continue;
    if (p.stream) {   // the second pass: the part again, in pieces, with only the changed pictures replaced
      const byPiece = new Map(p.list.map(d => [d.piece, d]));
      setPartStream(name, async function* (original) { let idx = 0; for await (const pc of pieces(original())) { if (pc.t === 'drawing' && !pc.boxed) { const d = byPiece.get(idx++); if (d) { yield enc.encode(finalXml(name, d)); continue; } } yield enc.encode(pc.s); } });
      continue;
    }
    let out = '', pos = 0;
    for (const d of p.list) {
      out += p.xml.slice(pos, d.a); pos = d.b;
      let x = d.out ?? d.xml; const h = heights.get(name + '|' + keyOf(d));
      if (h != null && /<wp:anchor\b/.test(x)) x = x.replace(/(<wp:anchor\b[^>]*?)\srelativeHeight="[^"]*"/, `$1 relativeHeight="${h}"`).replace(/<wp:anchor\b(?![^>]*relativeHeight)/, `<wp:anchor relativeHeight="${h}"`);
      out += x;
    }
    out += p.xml.slice(pos); p.xml = out; setPart(name, out);
  }
  for (const { name, rid } of dropRids) await dropMedia(name, rid, parts, { getPart, setPart, removePart, names });
}
function deleteVml(parts, id) {
  const sid = id.slice(4);
  for (const [name, p] of parts) {
    if (p.stream) throw friendly('This picture cannot be removed from such a large document yet. You can still move, resize and crop pictures, or remove it in your word processor.');
    const re = /<w:pict\b[\s\S]*?<\/w:pict>/g; let m, out = p.xml, hit = false;
    while ((m = re.exec(p.xml))) if (m[0].includes(` id="${sid}"`) || new RegExp(`r:id="${sid}"`).test(m[0])) { out = out.replace(m[0], ''); hit = true; break; }
    if (hit) { p.xml = out; p.changed = true; p.vml = true; return; }
  }
}
const resolveTarget = (from, target) => { if (/^[a-z]+:/i.test(target)) return null; if (target.startsWith('/')) return target.slice(1); const dir = from.split('/').slice(0, -1); for (const s of target.split('/')) { if (s === '..') dir.pop(); else if (s && s !== '.') dir.push(s); } return dir.join('/'); };
// The relationship and the image part of a removed picture go when nothing else in the package uses them.
async function dropMedia(partName, rid, parts, { getPart, setPart, removePart, names }) {
  const p = parts.get(partName);
  if (p?.stream) { const gone = new Map(); for (const d of p.list) if (d.out === '') ridCount(d.xml, gone); if ((p.rids.get(rid) || 0) > (gone.get(rid) || 0)) return; }   // a huge part: counted in the first pass
  else if (p && new RegExp(`["']${rid}["']`).test(p.xml)) return; // another drawing in the part still uses it
  const relName = partName.replace(/([^/]+)$/, '_rels/$1.rels'), rels = textOf(await getPart(relName)); if (rels == null) return;
  const rm = new RegExp(`<Relationship\\b[^>]*\\sId="${rid}"[^>]*/?>(?:</Relationship>)?`).exec(rels); if (!rm) return;
  const target = resolveTarget(partName, attr(rm[0], 'Target') || ''); if (!target) return;
  const next = rels.replace(rm[0], ''); setPart(relName, next);
  for (const n of names) {
    if (!/\.rels$/.test(n)) continue;
    const t = n === relName ? next : textOf(await getPart(n)); if (t == null) continue;
    const src = n.replace(/_rels\/([^/]+)\.rels$/, '$1');
    for (const m of t.matchAll(/<Relationship\b[^>]*>/g)) { const tg = attr(m[0], 'Target'); if (tg && attr(m[0], 'TargetMode') !== 'External' && resolveTarget(src, tg) === target) return; }
  }
  removePart(target);
}
