// Edits of pictures a binary HWP already holds, applied to the in-memory model for ONE save (picture-editing contract, section 4: "rebuild").
// The save writes a new HWPX from the model, so the edit is made on the model and taken back by the caller's Undo afterwards.
// Picture ids: "Contents/section<N>.xml#<ordinal>", the ordinal counting every picture of that section in the order the HWPX writer
// writes them (document order; table cells in row order; grey placeholders for drawings count too). The scanner pic-scan/hwp.mjs numbers them the same way.
import { RebuildError } from '../common/bytes.mjs?v=2922f7f6';

const bad = (msg, code = 'id') => new RebuildError(code, msg);

// The cut-away shares {l, t, r, b} of a picture read from a binary HWP: the crop rectangle against the picture's full size (hwp-reader pictureOf).
export function cropShares(pic) {
  if (pic.crop) return pic.crop;
  const c = pic.cropRect; if (!c) return { l: 0, t: 0, r: 0, b: 0 };
  const dw = pic.dim?.w || c.r, dh = pic.dim?.h || c.b;
  const s = { l: Math.max(0, c.l / dw), t: Math.max(0, c.t / dh), r: Math.max(0, 1 - c.r / dw), b: Math.max(0, 1 - c.b / dh) };
  return s.l + s.r > 0.95 || s.t + s.b > 0.95 ? { l: 0, t: 0, r: 0, b: 0 } : s;
}
// Every picture run of a section in writer order: [{ run, arr (the runs array holding it), para }]
export function picturesOf(model, si) {
  const out = [];
  const para = (p) => {
    for (const r of p.runs) {
      if (r.pic) out.push({ run: r, arr: p.runs, para: p });
      else if (r.tbl) for (const row of r.tbl.rows) for (const c of row) for (const q of c.paras) para(q);
    }
  };
  for (const p of model.sections[si]?.blocks || []) para(p);
  return out;
}
export const picId = (si, ord) => `Contents/section${si}.xml#${ord}`;
const parseId = (id) => { const m = /^Contents\/section(\d+)\.xml#(\d+)$/.exec(String(id)); return m ? { si: +m[1], ord: +m[2] } : null; };

const near = (a, b, t = 0.02) => Math.abs((a || 0) - (b || 0)) <= t;
const sameCrop = (a, b) => ['l', 't', 'r', 'b'].every((k) => near(a?.[k], b?.[k], 1e-4));

// paraIndex: { home: Map(paragraph id -> [array, para]), outerOf: Map(paragraph id -> top-level paragraph holding its table) } (also used for pictures added by the user)
export function paraIndex(model) {
  const home = new Map(), outerOf = new Map();
  const walk = (arr, outer) => { for (const p of arr) { home.set(p.id, [arr, p]); if (outer) outerOf.set(p.id, outer); for (const r of p.runs) if (r.tbl) for (const row of r.tbl.rows) for (const c of row) walk(c.paras, outer || p); } };
  model.sections.forEach((sec) => walk(sec.blocks, null));
  return { home, outerOf };
}

// Applies edits.pictures (move, resize, crop, delete) to the model. undo: the shared Undo (common/pictures.mjs). Returns Map(id -> run) of the pictures it found.
export function applyPictureEdits(model, edits, undo) {
  const found = new Map();
  const lists = new Map();
  const find = (id) => {
    const r = parseId(id); if (!r) throw bad('A picture could not be found in this document, so its change was not saved.');
    if (!lists.has(r.si)) lists.set(r.si, picturesOf(model, r.si));
    const e = lists.get(r.si)[r.ord];
    if (!e) throw bad('A picture could not be found in this document, so its change was not saved.');
    return e;
  };
  const { home, outerOf } = paraIndex(model);
  const set = (obj, k, v) => { const had = Object.prototype.hasOwnProperty.call(obj, k), old = obj[k]; obj[k] = v; undo.add(() => { if (had) obj[k] = old; else delete obj[k]; }); };
  const del = (obj, k) => { if (!Object.prototype.hasOwnProperty.call(obj, k)) return; const old = obj[k]; delete obj[k]; undo.add(() => { obj[k] = old; }); };
  const removed = [];
  for (const e of edits.pictures || []) {
    const hit = find(e.id), pic = hit.run.pic; found.set(e.id, hit);
    if (e.deleted) { const i = hit.arr.indexOf(hit.run); if (i >= 0) { hit.arr.splice(i, 1); undo.add(() => { hit.arr.splice(Math.min(i, hit.arr.length), 0, hit.run); }); } removed.push(pic.bin); continue; }
    const curW = pic.w / 100, curH = pic.h / 100;
    const sized = e.width != null && e.height != null && (!near(e.width, curW) || !near(e.height, curH));
    if (sized) { set(pic, 'w', Math.round(e.width * 100)); set(pic, 'h', Math.round(e.height * 100)); }
    const oldCrop = cropShares(pic);
    if (e.crop && !sameCrop(e.crop, oldCrop)) { set(pic, 'crop', { l: e.crop.l || 0, t: e.crop.t || 0, r: e.crop.r || 0, b: e.crop.b || 0 }); del(pic, 'cropRect'); }
    if (e.at && Number.isFinite(e.at.x) && Number.isFinite(e.at.y)) {
      const wasInline = !pic.place || pic.place.inline;
      set(pic, 'place', { inline: false, vertRelTo: 0, vertAlign: 0, horzRelTo: 0, horzAlign: 0, wrap: 5, vertOffset: Math.max(0, Math.round(e.at.y * 100)), horzOffset: Math.max(0, Math.round(e.at.x * 100)) });
      if (wasInline) { let top = 0; for (const sec of model.sections.keys()) for (const q of picturesOf(model, sec)) top = Math.max(top, q.run.pic.z | 0); set(pic, 'z', top + 1); }
      // anchored to the paragraph of the drop (never one inside a table cell: viewers drop page-anchored objects there)
      const target = e.at.kind === 'flow' && e.at.para != null ? home.get(String(e.at.para)) : null;
      if (target) {
        const host = outerOf.get(target[1].id) || target[1];
        if (host.runs !== hit.arr) {
          const i = hit.arr.indexOf(hit.run); hit.arr.splice(i, 1);
          host.runs.push(hit.run);
          undo.add(() => { const k = host.runs.indexOf(hit.run); if (k >= 0) host.runs.splice(k, 1); hit.arr.splice(Math.min(i, hit.arr.length), 0, hit.run); });
        }
      }
    }
  }
  // a picture file nothing uses any more goes away with its last picture
  for (const b of new Set(removed)) {
    let used = false;
    for (let si = 0; si < model.sections.length && !used; si++) used = picturesOf(model, si).some((q) => q.run.pic.bin === b);
    if (!used && model.bin.has(b)) { const v = model.bin.get(b); model.bin.delete(b); undo.add(() => model.bin.set(b, v)); }
  }
  return found;
}

// Stacking order: ops [{ page, id, to }] over the pictures of the model; `extra` = Map('pic:<n>' -> picture run) of pictures added in this save.
export function applyZOrder(model, ops, extra, undo) {
  if (!ops?.length) return;
  const find = (id) => {
    if (extra?.has(id)) return extra.get(id);
    const r = parseId(id); if (!r) return null;
    return picturesOf(model, r.si)[r.ord]?.run || null;
  };
  const all = () => { const out = []; for (let si = 0; si < model.sections.length; si++) for (const q of picturesOf(model, si)) out.push(q.run); return out; };
  for (const op of ops) {
    const run = find(op.id); if (!run) continue;
    const runs = all(), zs = runs.map((r) => r.pic.z | 0), rel = op.to?.above ?? op.to?.below, relRun = rel != null ? find(rel) : null;
    const olds = runs.map((r) => [r.pic, r.pic.z]);
    undo.add(() => { for (const [p, z] of olds) { if (z === undefined) delete p.z; else p.z = z; } });
    if (op.to === 'front') run.pic.z = Math.max(0, ...zs) + 1;
    else if (op.to === 'back') { run.pic.z = Math.min(0, ...zs) - 1; const lo = run.pic.z; if (lo < 0) for (const r of runs) r.pic.z = (r.pic.z | 0) - lo; }
    else if (relRun) {
      const t = relRun.pic.z | 0, from = op.to.above != null ? t + 1 : t;
      for (const r of runs) if (r !== run && (r.pic.z | 0) >= from) r.pic.z = (r.pic.z | 0) + 1;
      run.pic.z = from;
    }
  }
}
