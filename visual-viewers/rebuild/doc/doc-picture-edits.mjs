// Picture edits for the .doc -> .docx rebuild (docs/picture-editing.md, section 4): resize, crop, move, delete and stacking of pictures
// the file already holds, and the crop / key of pictures the user added. Everything is applied to the in-memory model for one save
// and taken back by `undo` (common/pictures.mjs Undo), so the model is unchanged afterwards.
//
// An existing picture is named by its run id ('p3.r1', doc-model.mjs finalize). edits = { pictures: [{id, width, height, crop, at?, deleted?}], zorder: [{page, id, to}] }.
// Sizes arrive in pt; the model keeps twips. A moved floating picture keeps floating (wp:anchor, page-relative); a moved inline picture stays inline and goes to the paragraph at.para.
import { RebuildError } from '../common/bytes.mjs?v=2922f7f6';
import { hasPlace, normCrop } from '../common/pictures.mjs?v=0b19a581';

const bad = (msg, code = 'id') => new RebuildError(code, msg);
const tw = (pt) => Math.max(20, Math.round(pt * 20));

/** Index of the model: paragraph id -> {arr, para}; run id -> {para, run}. */
export function indexModel(model) {
  const paras = new Map(), runs = new Map();
  const walk = (arr) => { for (const b of arr) { if (b.kind === 'paragraph') { paras.set(b.id, { arr, para: b }); b.runs.forEach((r) => { if (r.id) runs.set(r.id, { para: b, run: r }); if (r.picture?.cp !== undefined) runs.set('c' + r.picture.cp, { para: b, run: r }); }); } else if (b.kind === 'table') for (const r of b.rows) for (const c of r.cells) walk(c.paragraphs); } };
  walk(model.blocks);
  return { paras, runs };
}
/** The picture runs of the model in document order: [{id, run, para, picture}]. */
export function pictureRuns(model) {
  const out = [];
  const walk = (arr) => { for (const b of arr) { if (b.kind === 'paragraph') { for (const r of b.runs) if (r.picture) out.push({ id: r.picture.cp !== undefined ? 'c' + r.picture.cp : r.id, run: r, para: b, picture: r.picture }); } else if (b.kind === 'table') for (const r of b.rows) for (const c of r.cells) walk(c.paragraphs); } };
  walk(model.blocks);
  return out;
}

/** Applies edits.pictures to the existing pictures. Returns nothing; `undo` takes everything back. */
export function applyExisting(model, list, undo) {
  if (!list?.length) return;
  const ix = indexModel(model);
  const paraKey = (k) => String(k ?? '').replace(/^\d+:/, '');
  for (const e of list) {
    const h = ix.runs.get(e.id);
    if (!h || !h.run.picture) throw bad('A picture in this document could not be found any more. Reopen the file and try again.');
    const { para, run } = h;
    if (e.deleted) {
      const i = para.runs.indexOf(run); if (i < 0) continue;
      para.runs.splice(i, 1);
      undo.add(() => { para.runs.splice(Math.min(i, para.runs.length), 0, run); });
      continue;
    }
    const snap = run.picture;
    run.picture = { ...snap };
    undo.add(() => { run.picture = snap; });
    if (Number.isFinite(e.width) && e.width > 0 && Number.isFinite(e.height) && e.height > 0) { run.picture.width = tw(e.width); run.picture.height = tw(e.height); }
    const crop = normCrop(e.crop); if (crop) run.picture.crop = crop; else delete run.picture.crop;
    if (e.at && hasPlace(e.at)) {
      // A picture that sits in a line of text stays in a line of text: it goes to the paragraph at the drop point. A floating one keeps its page place.
      const inlineMove = e.at.kind === 'flow' && !snap.float;
      if (!inlineMove) run.picture.float = { x: Math.round(e.at.x * 20), y: Math.round(e.at.y * 20) };
      const dest = e.at.para != null ? ix.paras.get(paraKey(e.at.para)) : null;
      if (dest && dest.para !== para) {
        const i = para.runs.indexOf(run);
        if (i >= 0) para.runs.splice(i, 1);
        if (inlineMove && e.at.after === false) dest.para.runs.unshift(run); else dest.para.runs.push(run);
        undo.add(() => { const j = dest.para.runs.indexOf(run); if (j >= 0) dest.para.runs.splice(j, 1); para.runs.splice(Math.min(i, para.runs.length), 0, run); });
      }
    } else if (e.at) throw bad('This picture could not be moved to that place.', 'range');
  }
}

/** Applies edits.zorder to the floating pictures (new, moved). Inline pictures do not overlap, so ops that name them are ignored. */
export function applyZ(model, ops, undo) {
  if (!ops?.length) return;
  const floats = pictureRuns(model).filter((p) => p.picture.float);
  if (!floats.length) return;
  const idOf = (p) => p.picture.key || p.id;
  let order = floats.map(idOf);
  for (const op of ops) {
    const id = op.id; if (!order.includes(id)) continue;
    const without = order.filter((x) => x !== id);
    const to = op.to;
    if (to === 'front') order = [...without, id];
    else if (to === 'back') order = [id, ...without];
    else {
      const ref = to?.above ?? to?.below; const i = without.indexOf(ref);
      if (i < 0) continue;
      without.splice(to.above != null ? i + 1 : i, 0, id); order = without;
    }
  }
  for (const p of floats) {
    const had = Object.prototype.hasOwnProperty.call(p.picture, 'z'), old = p.picture.z;
    p.picture.z = order.indexOf(idOf(p));
    undo.add(() => { if (had) p.picture.z = old; else delete p.picture.z; });
  }
}
