// HMP: put pictures into a PDF (MIT, HMP-written from ISO 32000-1: file structure, incremental updates, page tree, image XObjects, standard security handler).
//
//   savePdfWithPictures(file, pictures, {model?, textEdits?, password?}) -> {blob, note}
//     Pictures only: an INCREMENTAL UPDATE. Result = [original bytes][new objects][new xref section]; the original bytes are never touched,
//     so signed revisions stay inside the file. Only the tail, the xref chain, the page tree nodes on the way to each page and (for object
//     streams) the stream holding the page are read: memory does not grow with the size of the file (the output is `new Blob([file, appended])`).
//     With text edits (textEdits, or a rebuild `model` that already has edits) the rebuild writer (pdf-rebuild.mjs) writes a new PDF and draws the pictures too.
//   saveDviAsPdf({pageCount, renderPage(i, hint), pageSizePt(i)}, pictures) -> {blob, note}   (DVI cannot hold pictures: new PDF, one image per page)
//
//   Existing pictures (opts.edits = {pictures:[img: entries], zorder:[ops]}, docs/picture-editing.md): the paint is removed from the page's content stream (only its bytes
//     are replaced; the rest of the stream is kept) and painted again at the same place in the painting order with the new matrix and clip. The picture itself is
//     never re-encoded. Pictures inside Form XObjects get a private copy of the form for that one page.
//   Every Picture may carry key:'pic:<n>' (z ops name new pictures by it; default 'pic:<index>') and crop:{l,t,r,b}.
// Picture = { image:{bytes, mime, pxWidth, pxHeight, name}, width, height, at:{kind:'page', page, x, y} }  (pt; x,y = top-left from the page's top-left as SHOWN)
import { Lexer, parseValue, Ref, Name, Str, Stream, Op, PdfDoc, serValue } from './pdf-objs.mjs?v=d7a6faf0';
import { PdfWriter, latin1, pdfNum } from './pdf-writer.mjs?v=ead3f090';
import { Rd, PdfFile } from './pdf-lazy.mjs?v=34abe89a';
import { writeImageXObject, writeRgbaXObject, putStream, parseJpeg } from './pdf-image.mjs?v=62109816';
import { walkPage, applySplices, imageShown, shownDeltaToUser, inv as invMat, IDENT, friendlyErr } from './pdf-paints.mjs?v=a1cdf2f6';

const friendly = (code, msg) => Object.assign(new Error(msg), { code, friendly: true });
const BAD_PDF = () => friendly('damaged', 'This PDF could not be prepared for adding pictures.');
const UNSUP = (m) => friendly('unsupported', m || 'This PDF cannot get pictures added without changing it.');
export const LIMIT_REBUILD = 25 * 1048576;
const concat = (...a) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let p = 0; for (const x of a) { o.set(x, p); p += x.length; } return o; };

// ---------------------------------------------------------------- geometry
/** Page box as shown: CropBox clipped to MediaBox, /Rotate and /UserUnit. */
export function pageGeometry({ mediaBox, cropBox, rotate = 0, userUnit = 1 }) {
  const norm = b => Array.isArray(b) && b.length >= 4 && b.every(Number.isFinite) ? [Math.min(b[0], b[2]), Math.min(b[1], b[3]), Math.max(b[0], b[2]), Math.max(b[1], b[3])] : null;
  const m = norm(mediaBox) || [0, 0, 612, 792]; let c = norm(cropBox) || m;
  c = [Math.max(c[0], m[0]), Math.max(c[1], m[1]), Math.min(c[2], m[2]), Math.min(c[3], m[3])];
  if (c[2] <= c[0] || c[3] <= c[1]) c = m;
  const rot = ((Math.round(rotate / 90) * 90) % 360 + 360) % 360;
  return { box: c, rotate: rot, userUnit: userUnit > 0 && Number.isFinite(userUnit) ? userUnit : 1 };
}
/** Size of the page as shown, in pt. */
export function shownSize(g) { const w = g.box[2] - g.box[0], h = g.box[3] - g.box[1], s = g.userUnit; return g.rotate % 180 ? { w: h * s, h: w * s } : { w: w * s, h: h * s }; }
/** Picture -> content stream matrix [a b c d e f] in the page's user space (shown top-left x/y in pt, any /Rotate, any box origin, /UserUnit). */
export function pictureMatrix(g, pic) {
  const [x0, y0, x1, y1] = g.box, uu = g.userUnit, u0 = pic.at.x / uu, v0 = pic.at.y / uu, w = pic.width / uu, h = pic.height / uu;
  const f = (u, v) => g.rotate === 0 ? [x0 + u, y1 - v] : g.rotate === 90 ? [x0 + v, y0 + u] : g.rotate === 180 ? [x1 - u, y0 + v] : [x1 - v, y1 - u];
  const bl = f(u0, v0 + h), br = f(u0 + w, v0 + h), tl = f(u0, v0);
  return [br[0] - bl[0], br[1] - bl[1], tl[0] - bl[0], tl[1] - bl[1], bl[0], bl[1]];
}
function checkPictures(pictures, edits) {
  if (edits && (edits.pictures?.length || edits.zorder?.length) && Array.isArray(pictures)) { for (const p of pictures) if (!p?.image?.bytes?.length || p.at?.kind !== 'page') throw friendly('bad-picture', 'A picture could not be placed. Please drop it onto a page again.'); return; }
  if (!Array.isArray(pictures) || !pictures.length) throw friendly('nothing', 'There are no pictures to add yet.');
  for (const p of pictures) {
    if (!p?.image?.bytes?.length || p.at?.kind !== 'page' || !Number.isInteger(p.at.page) || p.at.page < 0 || ![p.width, p.height, p.at.x, p.at.y].every(Number.isFinite) || p.width <= 0 || p.height <= 0) throw friendly('bad-picture', 'A picture could not be placed. Please drop it onto a page again.');
  }
}
const groupByPage = pictures => { const m = new Map(); for (const p of pictures) { if (!m.has(p.at.page)) m.set(p.at.page, []); m.get(p.at.page).push(p); } return m; };

const cropOf = c => (c && [c.l, c.t, c.r, c.b].every(v => Number.isFinite(v) && v >= 0) && (c.l || c.t || c.r || c.b) && c.l + c.r <= 0.95 && c.t + c.b <= 0.95 ? c : null);
/** A seen box {x, y, width, height, crop?} (shown pt) -> { M: matrix of the WHOLE picture, clip: [x y w h] of the seen part in user space | null }. */
export function placement(g, box) {
  const c = cropOf(box.crop), seen = { at: { x: box.x ?? box.at.x, y: box.y ?? box.at.y }, width: box.width, height: box.height };
  if (!c) return { M: pictureMatrix(g, seen), clip: null };
  const Fw = seen.width / (1 - c.l - c.r), Fh = seen.height / (1 - c.t - c.b), M = pictureMatrix(g, { at: { x: seen.at.x - c.l * Fw, y: seen.at.y - c.t * Fh }, width: Fw, height: Fh });
  const m = pictureMatrix(g, seen), pts = [[0, 0], [1, 0], [0, 1], [1, 1]].map(([x, y]) => [x * m[0] + y * m[2] + m[4], x * m[1] + y * m[3] + m[5]]);
  const x0 = Math.min(...pts.map(q => q[0])), y0 = Math.min(...pts.map(q => q[1])), x1 = Math.max(...pts.map(q => q[0])), y1 = Math.max(...pts.map(q => q[1]));
  return { M, clip: [x0, y0, x1 - x0, y1 - y0] };
}
/** `q [inverse-of-ctm cm] [clip] M cm /Name Do Q` (ctm = the matrix in force where this text goes; it is undone so M is in page user space). */
// (the undo matrix is written with more digits than pdfNum keeps: 1/160 must not become 0.0063)
export function paintText(M, clip, what, ctmHere) {
  let t = 'q ';
  if (ctmHere && ctmHere.some((v, i) => Math.abs(v - IDENT[i]) > 1e-9)) { const i = invMat(ctmHere); if (!i) throw friendlyErr('singular', 'This picture could not be edited in this PDF.'); t += i.map(n => { const r = n.toFixed(12).replace(/\.?0+$/, ''); return r === '-0' || r === '' ? '0' : r; }).join(' ') + ' cm '; }
  if (clip) t += clip.map(pdfNum).join(' ') + ' re W n ';
  return t + M.map(pdfNum).join(' ') + ' cm ' + what + ' Q\n';
}

/** Shared by the incremental writer, the rebuild writer and the DVI writer: embeds the pictures of one page.
 *  Returns (pageIndex, geometry, takenNames?) -> {content, xo:[[name, objNum]...], items:[{key, text(ctmHere)}]} | null. Equal image byte arrays are embedded once.
 *  A picture with a crop is drawn through a clip path (the whole image under the clip), so the file keeps the whole picture. */
export function makePicturePlacer(w, pictures, { enc = null } = {}) {
  const by = groupByPage(pictures), cache = new Map(); let seq = 0;
  return async (pageIndex, geom, taken = null) => {
    const list = by.get(pageIndex); if (!list) return null;
    let content = '', xo = [], items = [];
    for (const pic of list) {
      let id = cache.get(pic.image.bytes); if (!id) { id = (await writeImageXObject(w, pic.image, { enc })).id; cache.set(pic.image.bytes, id); }
      let name = cache.get('n' + id + ':' + pageIndex);
      if (!name) { do { name = 'HmpPic' + (++seq); } while (taken?.has(name)); cache.set('n' + id + ':' + pageIndex, name); xo.push([name, id]); }
      const { M, clip } = placement(geom, { x: pic.at.x, y: pic.at.y, width: pic.width, height: pic.height, crop: pic.crop });
      content += paintText(M, clip, `/${name} Do`, null);
      items.push({ key: pic.key ?? ('pic:' + pictures.indexOf(pic)), text: ctmHere => paintText(M, clip, `/${name} Do`, ctmHere) });
    }
    return { content, xo, items };
  };
}


// ---------------------------------------------------------------- the plan for existing pictures (edits) of one document
const parseId = id => { const m = /^(\d+):(\d+):(\d+)x(\d+)$/.exec(String(id)); return m ? { page: +m[1], k: +m[2], w: +m[3], h: +m[4] } : null; };
const near = (a, b) => Math.abs(a - b) < 0.02;
const sameCrop = (a, b) => { const z = { l: 0, t: 0, r: 0, b: 0 }; a = a || z; b = b || z; return near(a.l, b.l) && near(a.t, b.t) && near(a.r, b.r) && near(a.b, b.b); };
const latin1str = u8 => { let t = ''; for (let i = 0; i < u8.length; i += 8192) t += String.fromCharCode.apply(null, u8.subarray(i, i + 8192)); return t; };
function planEdits(edits) {
  const ex = new Map(), ops = Array.isArray(edits?.zorder) ? edits.zorder : [];
  for (const e of Array.isArray(edits?.pictures) ? edits.pictures : []) {
    const p = parseId(e?.id); if (!p) throw friendlyErr('bad-picture', 'A picture of this PDF could not be found again. Please open the file again and retry.');
    ex.set(e.id, { e, p });
  }
  const pageOfOp = op => Number.isInteger(op.page) ? op.page : parseId(op.id)?.page;
  const subj = new Set(ops.map(o => o.id)), isChanged = ({ e }) => !!(e.deleted || e.at || !e.ref || subj.has(e.id) || !near(e.width, e.ref.width) || !near(e.height, e.ref.height) || !sameCrop(e.crop, e.ref.crop));
  const pages = new Set(); let changed = 0;
  for (const x of ex.values()) if (isChanged(x)) { pages.add(x.p.page); changed++; }
  for (const op of ops) { const pg = pageOfOp(op); if (Number.isInteger(pg)) pages.add(pg); }
  return {
    pages, changed,
    forPage(index, newItems) {
      const here = [...ex.values()].filter(x => x.p.page === index && isChanged(x)), opsHere = ops.filter(op => pageOfOp(op) === index);
      const targets = new Map(), mark = (id, remove) => { const p = parseId(id); if (p && p.page === index) targets.set(p.k, { w: p.w, h: p.h, remove: remove || targets.get(p.k)?.remove || false }); };
      for (const x of here) mark(x.e.id, true);
      for (const op of opsHere) { if (parseId(op.id)) mark(op.id, ex.has(op.id) ? isChanged(ex.get(op.id)) : true); const o = op.to; if (o && typeof o === 'object') mark(o.above ?? o.below, false); }
      return {
        needsContent: targets.size > 0, targets,
        layout(found, geom, nameFor) {
          const buckets = new Map(), where = new Map(), item = new Map(), splices = [];
          const bucket = (pt) => { const pos = pt.pos, key = pos === Infinity ? 'end' : pos < 0 ? 'start' : String(pos); let b = buckets.get(key); if (!b) buckets.set(key, b = { pos, ctm: pos === Infinity || pos < 0 ? IDENT : pt.ctm, list: [] }); return b; };
          const detach = it => { const old = where.get(it); if (old) { old.list.splice(old.list.indexOf(it), 1); where.delete(it); } };
          const put = (it, b, at) => { detach(it); if (at === undefined) b.list.push(it); else b.list.splice(at, 0, it); where.set(it, b); };
          for (const x of here) {
            if (x.e.deleted) continue;
            const k = x.p.k, f = found.get(k), e = x.e, ref = e.ref;
            if (!f) throw friendlyErr('changed', 'A picture of this page could not be found in the PDF any more. Please open the file again and retry.');
            const sh = imageShown(geom, f.ctm); let M = f.ctm, clip = null;
            if (!sh.upright && ref && e.at) { const [dx, dy] = shownDeltaToUser(geom, e.at.x - ref.x, e.at.y - ref.y); M = [...f.ctm.slice(0, 4), f.ctm[4] + dx, f.ctm[5] + dy]; }   // turned or mirrored: only moved, the file's matrix stays
            if (sh.upright && ref) ({ M, clip } = placement(geom, { x: e.at?.x ?? ref.x, y: e.at?.y ?? ref.y, width: e.width ?? ref.width, height: e.height ?? ref.height, crop: e.crop ?? ref.crop }));
            const it = { key: e.id, text: ctmHere => paintText(M, clip, f.inline ? latin1str(f.inline) : '/' + nameFor(f.ref) + ' Do', ctmHere) };
            item.set(e.id, it); put(it, bucket(f.pts.after));
          }
          // z-only subjects without an entry (the picture itself is unchanged): painted again as it was
          for (const op of opsHere) {
            if (item.has(op.id) || ex.has(op.id) || !parseId(op.id)) continue; const p = parseId(op.id), f = found.get(p.k); if (!f) continue;
            if (f.clipped) throw friendlyErr('clipped', "This picture's place in the stacking order could not be saved in this PDF.");
            const it = { key: op.id, text: ctmHere => paintText(f.ctm, null, f.inline ? latin1str(f.inline) : '/' + nameFor(f.ref) + ' Do', ctmHere) };
            item.set(op.id, it); put(it, bucket(f.pts.after));
          }
          const endB = bucket({ pos: Infinity });
          for (const n of newItems) { item.set(n.key, n); put(n, endB); }
          for (const op of opsHere) {
            const it = item.get(op.id); if (!it) continue; const to = op.to;
            if (to === 'front') put(it, endB);
            else if (to === 'back') put(it, bucket({ pos: -1 }), 0);
            else if (to && typeof to === 'object') {
              const aid = to.above ?? to.below, other = item.get(aid);
              if (other && where.get(other)) { const b = where.get(other); detach(it); put(it, b, b.list.indexOf(other) + (to.above != null ? 1 : 0)); }
              else { const p = parseId(aid), f = p && found.get(p.k); if (f) { if (to.above != null) put(it, bucket(f.pts.after), 0); else put(it, bucket(f.pts.before)); } }
            }
          }
          let start = '', end = '';
          for (const [key, b] of buckets) {
            if (!b.list.length) continue; const text = b.list.map(it => it.text(b.ctm)).join('');
            if (key === 'start') start = text; else if (key === 'end') end = text; else splices.push({ s: b.pos, e: b.pos, text: ' ' + text });
          }
          return { splices, start, end };
        },
      };
    },
  };
}

// ---------------------------------------------------------------- password-protected files (standard security handler: RC4 40/128, AES-128, AES-256)
const PAD = Uint8Array.from([0x28, 0xbf, 0x4e, 0x5e, 0x4e, 0x75, 0x8a, 0x41, 0x64, 0x00, 0x4e, 0x56, 0xff, 0xfa, 0x01, 0x08, 0x2e, 0x2e, 0x00, 0xb6, 0xd0, 0x68, 0x3e, 0x80, 0x2f, 0x0c, 0xa9, 0xfe, 0x64, 0x53, 0x69, 0x7a]);
const WRONG_PW = () => friendly('password', 'This PDF needs its password before pictures can be added. Please enter the password and try again.');
async function makeCrypt(pdf, password) {
  const C = await import('../../password/crypto.mjs?v=ea39d5cf');
  const e = await pdf.resDeep1(await pdf.res(pdf.trailer.Encrypt));
  if (!e || (e.Filter && e.Filter.n !== 'Standard')) throw UNSUP('This PDF uses a kind of protection that pictures cannot be added to here.');
  const R = e.R | 0, V = e.V | 0, rnd = n => globalThis.crypto.getRandomValues(new Uint8Array(n));
  let cf = await pdf.resDeep1(e.CF) || {}; for (const k in cf) cf[k] = await pdf.resDeep1(cf[k]);
  const method = name => { if (V < 4) return 'RC4'; if (!name || name.n === 'Identity') return 'None'; const m = cf[name.n]?.CFM?.n; return m === 'V2' ? 'RC4' : m === 'AESV2' ? 'AESV2' : m === 'AESV3' ? 'AESV3' : 'None'; };
  let fileKey, n = 32;
  if (R >= 5) {
    const { unlockPdf } = await import('../../password/pdf-encrypt.mjs?v=b775d1e1'); let k = null;
    try { k = await unlockPdf(e, password ?? ''); } catch { throw UNSUP('This PDF uses a kind of protection that pictures cannot be added to here.'); }
    if (!k) throw WRONG_PW(); fileKey = k;
  } else {
    if (!e.O?.b || !e.U?.b || R < 2 || R > 4) throw UNSUP('This PDF uses a kind of protection that pictures cannot be added to here.');
    n = R === 2 ? 5 : V === 4 ? 16 : Math.max(5, Math.min(16, ((e.Length | 0) || 40) / 8));
    const O = e.O.b.subarray(0, 32), U = e.U.b, P = e.P | 0, idv = await pdf.res(pdf.trailer.ID), id0 = Array.isArray(idv) && idv[0]?.b ? idv[0].b : new Uint8Array(0), encMeta = e.EncryptMetadata !== false;
    const padPw = pw => { const s = String(pw ?? ''), b = /^[\x00-\xff]*$/.test(s) ? Uint8Array.from(s, c => c.charCodeAt(0)) : new TextEncoder().encode(s); return concat(b.subarray(0, 32), PAD).subarray(0, 32); };
    const pb = Uint8Array.of(P & 255, (P >> 8) & 255, (P >> 16) & 255, (P >> 24) & 255);
    const derive = padded => { let h = C.md5(concat(padded, O, pb, id0, R >= 4 && !encMeta ? Uint8Array.of(255, 255, 255, 255) : new Uint8Array(0))); if (R >= 3) for (let i = 0; i < 50; i++) h = C.md5(h.subarray(0, n)); return h.slice(0, n); };
    const check = key => {
      if (R === 2) return C.eq(new C.RC4(key).apply(PAD.slice()), U.subarray(0, 32));
      let x = new C.RC4(key).apply(C.md5(concat(PAD, id0)).slice(0, 16));
      for (let i = 1; i < 20; i++) x = new C.RC4(key.map(b => b ^ i)).apply(x);
      return C.eq(x, U.subarray(0, 16));
    };
    let key = derive(padPw(password)); if (!check(key)) {
      let h = C.md5(padPw(password)); if (R >= 3) for (let i = 0; i < 50; i++) h = C.md5(h); const ok = h.slice(0, n); let up = O.slice();
      if (R === 2) up = new C.RC4(ok).apply(up); else for (let i = 19; i >= 0; i--) up = new C.RC4(ok.map(b => b ^ i)).apply(up);
      key = derive(up); if (!check(key)) throw WRONG_PW();
    }
    fileKey = key;
  }
  const stm = method(e.StmF), str = method(e.StrF);
  const objKey = (num, gen, aes) => V >= 5 ? fileKey : C.md5(concat(fileKey, Uint8Array.of(num & 255, (num >> 8) & 255, (num >> 16) & 255, gen & 255, (gen >> 8) & 255), aes ? Uint8Array.of(0x73, 0x41, 0x6c, 0x54) : new Uint8Array(0))).subarray(0, Math.min(n + 5, 16));
  const encrypt = (m, num, gen, data) => {
    if (m === 'None') return data;
    if (m === 'RC4') return new C.RC4(objKey(num, gen, false)).apply(data.slice());
    const pad = 16 - (data.length % 16), p = new Uint8Array(data.length + pad).fill(pad); p.set(data); const iv = rnd(16);
    return concat(iv, C.aesCbcEncrypt(objKey(num, gen, true), iv, p));
  };
  const decrypt = (m, num, gen, data) => {
    if (m === 'None') return data;
    if (m === 'RC4') return new C.RC4(objKey(num, gen, false)).apply(data.slice());
    if (data.length < 32 || data.length % 16) return data;
    const o = C.aesCbcDecrypt(objKey(num, gen, true), data.subarray(0, 16), data.subarray(16)), pad = o[o.length - 1];
    return pad >= 1 && pad <= 16 ? o.subarray(0, o.length - pad) : o;
  };
  return { method: stm, encStream: (num, gen, d) => encrypt(stm, num, gen, d), decStream: (num, gen, d) => decrypt(stm, num, gen, d), encStr: (num, gen, d) => encrypt(str, num, gen, d), hasStrCrypt: str !== 'None' };
}
const hasStr = v => v instanceof Str || (Array.isArray(v) ? v.some(hasStr) : v && typeof v === 'object' && !(v instanceof Ref) && !(v instanceof Name) && Object.values(v).some(hasStr));
const mapStr = (v, f) => v instanceof Str ? new Str(f(v.b)) : Array.isArray(v) ? v.map(x => mapStr(x, f)) : (v && typeof v === 'object' && !(v instanceof Ref) && !(v instanceof Name)) ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, mapStr(x, f)])) : v;

// ---------------------------------------------------------------- pictures only: incremental update
const plural = n => n + (n === 1 ? ' picture was' : ' pictures were');
async function incremental(src, pictures, { password, edits } = {}) {
  const rd = new Rd(src), pdf = new PdfFile(rd); await pdf.open();
  if (pdf.trailer.Encrypt) pdf.crypt = await makeCrypt(pdf, password);
  const crypt = pdf.crypt, enc = crypt ? (id, u8) => crypt.encStream(id, 0, u8) : null;
  const root = await pdf.res(pdf.trailer.Root), acro = await pdf.res(root?.AcroForm), signed = !!((Number(await pdf.res(acro?.SigFlags)) || 0) & 1);
  const needNl = rd.size && (await rd.slice(rd.size - 1, rd.size))[0] !== 10;
  const w = new PdfWriter({ append: { startNum: pdf.maxNum, startPos: rd.size + (needNl ? 1 : 0) - pdf.H } });
  const by = groupByPage(pictures), place = makePicturePlacer(w, pictures, { enc }), plan = planEdits(edits);
  let stubs = null, pages = 0;
  const mkStubs = async () => { if (!stubs) { stubs = [w.alloc(), w.alloc()]; await putStream(w, stubs[0], '', latin1('q\n'), { compress: false, enc }); await putStream(w, stubs[1], '', latin1('\nQ\n'), { compress: false, enc }); } };
  const dec = new PdfDoc(new Uint8Array(0));
  const streamBytes = async (ref, obj) => { // decoded (and decrypted) bytes of a stream object
    const gen = (await pdf.getObjEx(ref.num)).gen; let raw = await rd.slice(obj.pos, obj.pos + obj.len); if (crypt) raw = crypt.decStream(ref.num, gen, raw);
    try { return await dec.decode(new Stream(obj.dict, raw)); } catch { throw friendlyErr('filter', 'This PDF page uses a kind of compression that pictures cannot be edited in here.'); }
  };
  const pageNums = new Set([...by.keys(), ...plan.pages]);
  for (const index of [...pageNums].sort((a, b) => a - b)) {
    const pg = await pdf.findPage(index), d = pg.dict, inh = pg.inh, r = x => pdf.res(x);
    const arr = async k => { const v = await r(inh[k]); return Array.isArray(v) ? await Promise.all(v.map(r)) : null; };
    const uu = Number(await r(d.UserUnit)) || 1;
    const geom = pageGeometry({ mediaBox: await arr('MediaBox'), cropBox: await arr('CropBox'), rotate: Number(await r(inh.Rotate)) || 0, userUnit: uu });
    // resources: a private copy (pages may share a Resources dictionary or inherit it)
    const res0 = (await r(inh.Resources)) || {}, foreign = !(d.Resources && !(d.Resources instanceof Ref)), xo0 = (await r(res0.XObject)) || {};
    if (crypt && (foreign ? hasStr(res0) : false)) throw UNSUP('This protected PDF cannot get pictures added without changing it.');
    const placed = await place(index, geom, new Set(Object.keys(xo0))), xoNew = new Map(), pagePlan = plan.forPage(index, placed?.items || []);
    await mkStubs();
    const rc = await r(d.Contents), co = d.Contents === undefined ? [] : Array.isArray(rc) ? rc : [d.Contents];
    let contents, endText = placed?.content || '', startText = '';
    if (!pagePlan.needsContent) { contents = [new Ref(stubs[0], 0), ...co, new Ref(stubs[1], 0)]; const out = pagePlan.layout(new Map(), geom, null); endText = out.end; startText = out.start; }
    else {
      // the page's own content is read once, edited at the byte level, and written back as ONE stream
      const parts = []; for (const c of co) { const obj = await r(c); if (!obj?.dict) continue; parts.push(await streamBytes(c, obj)); parts.push(Uint8Array.of(10)); }
      const bytes = new Uint8Array(parts.reduce((n, u) => n + u.length, 0)); { let o = 0; for (const u of parts) { bytes.set(u, o); o += u.length; } }
      const env = { pdf, streamBytes, alloc: () => w.alloc(), putForm: (num, entries, data) => putStream(w, num, '/Type /XObject ' + entries, data, { enc }) };
      const walk = await walkPage(env, bytes, res0, pagePlan.targets);
      for (const k of pagePlan.targets.keys()) if (!walk.found.has(k)) throw friendlyErr('changed', 'A picture of this page could not be found in the PDF any more. Please open the file again and retry.');
      const out = pagePlan.layout(walk.found, geom, (ref) => { const n = 'HmpEd' + (xoNew.size + 1); xoNew.set(n, ref); return n; });
      const mod = applySplices(bytes, [...walk.splices, ...out.splices]);
      for (const [n, rf] of walk.xoAdds) xoNew.set(n, rf);
      const mid = w.alloc(); await putStream(w, mid, '', mod, { enc });
      contents = [new Ref(stubs[0], 0), new Ref(mid, 0), new Ref(stubs[1], 0)]; endText = out.end; startText = out.start;
    }
    if (startText) { const sid = w.alloc(); await putStream(w, sid, '', latin1(startText), { enc }); contents.unshift(new Ref(sid, 0)); }
    if (endText) { const cid = w.alloc(); await putStream(w, cid, '', latin1(endText), { enc }); contents.push(new Ref(cid, 0)); }
    const xo = { ...xo0 }; for (const [name, id] of placed?.xo || []) xo[name] = new Ref(id, 0); for (const [name, ref] of xoNew) xo[name] = ref;
    const res = {}; for (const k in res0) if (k !== 'XObject') res[k] = res0[k]; res.XObject = xo;
    const fix = v => (crypt && pg.inStm && crypt.hasStrCrypt) ? mapStr(v, b => crypt.encStr(pg.ref.num, pg.gen, b)) : v;
    let body = '<<'; for (const k in d) { if (k === 'Contents' || k === 'Resources') continue; body += '/' + k.replace(/[^A-Za-z0-9._+-]/g, c => '#' + c.charCodeAt(0).toString(16).padStart(2, '0')) + ' ' + serValue(fix(d[k])) + ' '; }
    body += '/Contents ' + serValue(contents) + ' /Resources ' + serValue(fix(res)) + '>>';
    w.obj(pg.ref.num, body, pg.gen || 0); pages++;
  }
  const t = pdf.trailer, ser = v => serValue(v);
  const tr = `/Root ${ser(t.Root)}${t.Info instanceof Ref ? ' /Info ' + ser(t.Info) : ''}${t.ID ? ' /ID ' + ser(t.ID) : ''}${t.Encrypt ? ' /Encrypt ' + ser(t.Encrypt) : ''}`;
  const added = await w.finishAppend({ prev: pdf.prev, xrefStream: pdf.sections[0].kind === 'stm', trailer: tr });
  const blob = new Blob([src, ...(needNl ? [latin1('\n')] : []), added], { type: 'application/pdf' });
  let note = pictures.length ? `${plural(pictures.length)} added on top of your original PDF: its pages, text and fonts are exactly as they were.` : 'Your picture changes were saved on top of your original PDF: its pages, text and fonts are exactly as they were.';
  if (pictures.length && plan.changed) note += ` ${plan.changed} picture${plan.changed === 1 ? ' was' : 's were'} also changed.`;
  if (signed) note += ' This PDF is digitally signed: the signed version is still inside the file, but PDF readers will tell you it was changed after signing.';
  if (crypt) note += ' The file keeps its password.';
  return { blob, note, mode: 'incremental', stats: { pages, pictures: pictures.length, edited: plan.changed, appendedBytes: added.size } };
}

// ---------------------------------------------------------------- text edits (or a fallback): the rebuild writer draws the pictures too
const hasTextEdits = m => !!m?.pages?.some(p => p.runs.some(r => r.edited || r.removed));
async function viaRebuild(file, pictures, { model, textEdits, password } = {}, why = '') {
  const R = await import('./pdf-rebuild.mjs?v=d75dced2'); let m = model, own = false;
  if (!m) { if ((file.size ?? file.length) > LIMIT_REBUILD) throw friendly('too-big', 'This PDF is too large to add pictures to here (limit for this kind of file: 25 MB). Pictures can be added to smaller PDFs.'); m = await R.load(file, password ? { docParams: { password } } : {}); own = true; }
  try {
    if (!m.editable) throw friendly('too-big', m.note || 'This PDF cannot get pictures added here.');
    if (textEdits?.length) R.applyEdits(m, textEdits);
    const r = await R.save(m, { pictures });
    const note = R.describeChange(m) + ` ${plural(pictures.length)} added.` + why;
    return { blob: r.blob, note, warnings: r.warnings, mode: 'rebuild', stats: r.stats };
  } finally { if (own) await m.close?.(); }
}


// ---------------------------------------------------------------- text edits AND existing-picture edits in one save
// Stage 1: the picture edits (and new pictures) as an incremental update of the original. Stage 2: the text edits through the rebuild writer, on the result of stage 1.
// Text runs are found again in the stage-1 file by their id (PDF.js reads text in content order, which stage 1 does not change) and checked against the original wording.
const runEditsOf = model => { // the edits a rebuild model already holds
  const out = [];
  for (const p of model?.pages || []) for (const r of p.runs) {
    if (r.added) out.push({ page: p.number, add: { x: r.x, y: r.y, size: r.size, text: r.str, color: r.color, bold: r.bold, italic: r.italic, family: r.family } });
    else if (r.removed) out.push({ id: r.id, remove: true, orig: r.orig, page: p.number, x: r.x, y: r.y });
    else if (r.edited) out.push({ id: r.id, text: r.str, ...(r.fmt ? { fmt: r.fmt } : {}), orig: r.orig, page: p.number, x: r.x, y: r.y });
  }
  return out;
};
async function twoStage(file, pictures, opts) {
  let src = file; try { const { recall } = await import('../../password/unlocked.mjs?v=07e223bd'); const plain = recall(file); if (plain) src = plain; } catch { /* no unlocked copy */ }
  const a = await incremental(src, pictures, opts);
  if (a.blob.size > LIMIT_REBUILD) throw friendly('too-big', 'This PDF is too large to change its text and its pictures in one save (limit: 25 MB). Save the text first, then the pictures.');
  const R = await import('./pdf-rebuild.mjs?v=d75dced2'), m = await R.load(a.blob, opts.password ? { docParams: { password: opts.password } } : {});
  try {
    if (!m.editable) throw friendly('too-big', m.note || 'This PDF cannot be edited here.');
    const want = [...runEditsOf(opts.model), ...(Array.isArray(opts.textEdits) ? opts.textEdits : [])], byId = new Map(); for (const p of m.pages) for (const r of p.runs) byId.set(r.id, [p, r]);
    const mapped = [];
    for (const e of want) {
      if (e.add) { mapped.push(e); continue; }
      let hit = byId.get(e.id);
      if (hit && e.orig !== undefined && hit[1].orig !== e.orig) hit = null;   // not the same words: look by place
      if (!hit && e.orig !== undefined) { for (const p of m.pages) if (p.number === e.page) for (const r of p.runs) if (!hit && r.orig === e.orig && Math.abs(r.x - e.x) < 1.5 && Math.abs(r.y - e.y) < 1.5) hit = [p, r]; }
      if (!hit) throw friendly('text-moved', 'The text could not be found again after the picture changes. Save the text changes first, then the picture changes.');
      const { orig, page, x, y, ...rest } = e; mapped.push({ ...rest, id: hit[1].id });
    }
    R.applyEdits(m, mapped);
    const r = await R.save(m, {});
    return { blob: r.blob, note: R.describeChange(m) + ` Your picture changes were saved too.${pictures.length ? ' ' + plural(pictures.length) + ' added.' : ''}`, warnings: r.warnings, mode: 'rebuild', stats: { ...r.stats, edited: a.stats.edited } };
  } finally { await m.close?.(); }
}

/** savePdfWithPictures(file, pictures, {model?, textEdits?, password?}) -> Promise<{blob, note}> */
export async function savePdfWithPictures(file, pictures, opts = {}) {
  pictures = pictures || []; const edits = opts.edits, hasEdits = !!(edits?.pictures?.length || edits?.zorder?.length);
  checkPictures(pictures, edits);
  if (opts.textEdits?.length || hasTextEdits(opts.model)) {
    if (hasEdits) return twoStage(file, pictures, opts);
    return viaRebuild(file, pictures, opts);
  }
  let src = file;
  try { const { recall } = await import('../../password/unlocked.mjs?v=07e223bd'); const plain = recall(file); if (plain) src = plain; } catch { /* no unlocked copy */ }
  try { return await incremental(src, pictures, opts); }
  catch (e) {
    if (hasEdits && (e?.code === 'damaged' || e?.code === 'unsupported')) throw friendly('unsupported', 'This PDF could not be prepared for editing its pictures. It may be damaged or protected in a way that is not supported here.');
    if (e?.code === 'damaged' || e?.code === 'unsupported') {
      if ((src.size ?? src.length) <= LIMIT_REBUILD) { try { return await viaRebuild(src, pictures, opts, ' (This PDF had to be written again, so links and form fields are not kept.)'); } catch (e2) { if (e2?.friendly) throw e2; } }
      throw friendly('unsupported', e.friendly && e.code === 'unsupported' ? e.message : 'This PDF could not be prepared for adding pictures. It may be damaged.');
    }
    throw e;
  }
}


// ---------------------------------------------------------------- the stored JPEG of one paint (for Copy)
/** The JPEG bytes exactly as stored for paint k of a page (a plain DCT image without transparency, gray or RGB), or null (then PDF.js decodes it). Not for protected files. */
export async function jpegOfPaint(file, pageIndex, k, w, h) {
  const rd = new Rd(file), pdf = new PdfFile(rd); await pdf.open(); if (pdf.trailer.Encrypt) return null;
  const pg = await pdf.findPage(pageIndex), r = x => pdf.res(x), dec = new PdfDoc(new Uint8Array(0));
  const streamBytes = async (ref, obj) => dec.decode(new Stream(obj.dict, await rd.slice(obj.pos, obj.pos + obj.len)));
  const rc = await r(pg.dict.Contents), co = pg.dict.Contents === undefined ? [] : Array.isArray(rc) ? rc : [pg.dict.Contents], parts = [];
  for (const c of co) { const obj = await r(c); if (obj?.dict) { parts.push(await streamBytes(c, obj)); parts.push(Uint8Array.of(10)); } }
  const bytes = concat(...parts), env = { pdf, streamBytes, alloc: () => 0, putForm: async () => {} };
  const { found } = await walkPage(env, bytes, (await r(pg.inh.Resources)) || {}, new Map([[k, { w, h, remove: false }]]));
  const f = found.get(k); if (!f?.ref) return null;
  const obj = await r(f.ref), d = obj?.dict; if (!d || d.SMask !== undefined || d.Mask !== undefined) return null;
  const flt = await r(d.Filter), n = Array.isArray(flt) ? (flt.length === 1 ? (await r(flt[0]))?.n : '') : flt?.n; if (n !== 'DCTDecode' && n !== 'DCT') return null;
  const raw = await rd.slice(obj.pos, obj.pos + obj.len), j = parseJpeg(raw); if (![1, 3].includes(j.comps) || !j.width || !j.height) return null;
  return { bytes: raw, width: j.width, height: j.height };
}

// ---------------------------------------------------------------- DVI: a new PDF, one picture per page
const toBytes = async (cv, type, q) => { const b = cv.convertToBlob ? await cv.convertToBlob({ type, quality: q }) : await new Promise(res => cv.toBlob(res, type, q)); return new Uint8Array(await b.arrayBuffer()); };
async function pageImage(bmp) {
  if (bmp?.data && bmp.width) return { rgba: bmp };
  let cv = bmp;
  if (typeof ImageBitmap !== 'undefined' && bmp instanceof ImageBitmap) { cv = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(bmp.width, bmp.height) : Object.assign(document.createElement('canvas'), { width: bmp.width, height: bmp.height }); cv.getContext('2d').drawImage(bmp, 0, 0); }
  const jpg = await toBytes(cv, 'image/jpeg', 0.92); let png = null; try { png = await toBytes(cv, 'image/png'); } catch { /* jpeg only */ }
  return { bytes: png && png.length < jpg.length ? png : jpg };
}
export const DVI_NOTE = "A DVI file can't hold pictures, so this copy is saved as a PDF.";
/** saveDviAsPdf({pageCount, renderPage(i, {dpi, widthPx, heightPx}), pageSizePt(i)}, pictures, {dpi?, onProgress?, signal?}) */
export async function saveDviAsPdf(dvi, pictures, { dpi = 300, onProgress, signal } = {}) {
  checkPictures(pictures);
  const w = new PdfWriter({ version: '1.5' }), catalog = w.alloc(), pagesId = w.alloc(), infoId = w.alloc(), kids = [], place = makePicturePlacer(w, pictures);
  for (let i = 0; i < dvi.pageCount; i++) {
    signal?.throwIfAborted();
    const { w: pw, h: ph } = await dvi.pageSizePt(i), bmp = await dvi.renderPage(i, { dpi, widthPx: Math.round(pw * dpi / 72), heightPx: Math.round(ph * dpi / 72) });
    const pi = await pageImage(bmp), img = pi.rgba ? await writeRgbaXObject(w, pi.rgba) : await writeImageXObject(w, { bytes: pi.bytes });
    bmp?.close?.();
    const placed = await place(i, { box: [0, 0, pw, ph], rotate: 0, userUnit: 1 });
    const cid = w.alloc(); await putStream(w, cid, '', latin1(`q ${pdfNum(pw)} 0 0 ${pdfNum(ph)} 0 0 cm /Pg Do Q\n` + (placed?.content || '')));
    const pid = w.alloc();
    w.obj(pid, `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${pdfNum(pw)} ${pdfNum(ph)}] /Resources << /XObject << /Pg ${img.id} 0 R ${(placed?.xo || []).map(([k, id]) => `/${k} ${id} 0 R`).join(' ')} >> >> /Contents ${cid} 0 R >>`);
    kids.push(pid); onProgress?.(i + 1, dvi.pageCount);
  }
  if (!kids.length) throw friendly('nothing', 'This DVI file has no pages.');
  w.obj(pagesId, `<< /Type /Pages /Kids [${kids.map(k => k + ' 0 R').join(' ')}] /Count ${kids.length} >>`);
  w.obj(catalog, `<< /Type /Catalog /Pages ${pagesId} 0 R >>`);
  w.obj(infoId, '<< /Producer (HMP DVI to PDF) >>');
  const blob = w.finish(catalog, infoId, Array.from({ length: 16 }, () => Math.floor(Math.random() * 256).toString(16).padStart(2, '0')).join(''));
  return { blob, note: DVI_NOTE };
}
