// Picture edits for the RTF rebuild (docs/picture-editing.md, section 4): resize, crop, move and delete pictures the file already holds.
// A picture is named 'k<N>': N = the picture's number among the \pict groups of the file (the parser's `pi`, see visual-viewers/rtf/rtf-parser.mjs).
// Applied to the in-memory model for one save and taken back by `undo` (common/pictures.mjs Undo).
// RTF keeps pictures in the text flow: a moved picture goes on its own line before / after the paragraph at the drop point; stacking does not apply.
import { normCrop } from '../common/pictures.mjs?v=dcad9cdb';

const PX = 96 / 72; // pt -> CSS px, the unit the model keeps picture sizes in
const err = (msg, code) => Object.assign(new Error(msg), { code });

/** [{n, run, para, arr}] for every picture run of the model, in document order. */
export function pictureRuns(model) {
  const out = [];
  const walk = (arr) => { for (const b of arr) { if (b.t === 'p') { for (const r of b.rs || []) if (r.img !== undefined) out.push({ n: r.pi, run: r, para: b, arr }); } else if (b.t === 'row') for (const c of b.cells) walk(c.bl); } };
  walk(model.blocks);
  return out;
}
/** Sets the seen size (pt) and the crop of a picture run: r.w / r.h = what is seen, r.fw / r.fh = the whole picture at that scale. */
export function setSeen(r, widthPt, heightPt, crop) {
  const c = normCrop(crop);
  r.w = Math.max(1, Math.round(widthPt * PX)); r.h = Math.max(1, Math.round(heightPt * PX));
  delete r.gw; delete r.gh; // the size now comes from w / h
  if (c) { r.cr = c; r.fw = Math.round(r.w / (1 - c.l - c.r)); r.fh = Math.round(r.h / (1 - c.t - c.b)); } else { delete r.cr; delete r.fw; delete r.fh; }
}

export function applyExisting(model, list, undo) {
  if (!list?.length) return;
  const runs = new Map(pictureRuns(model).map((p) => [p.n, p]));
  const home = new Map();
  const walk = (arr) => { for (const b of arr) { if (b.t === 'p') home.set(b.id, [arr, b]); else if (b.t === 'row') for (const c of b.cells) walk(c.bl); } };
  walk(model.blocks);
  const key = (k) => String(k ?? '').replace(/^\d+:/, '');
  for (const e of list) {
    const m = /^k(\d+)$/.exec(String(e.id)); const p = m && runs.get(+m[1]);
    if (!p) throw err('A picture in this document could not be found any more. Reopen the file and try again.', 'id');
    const { run, para, arr } = p;
    const snap = { ...run };
    undo.add(() => { for (const k of Object.keys(run)) delete run[k]; Object.assign(run, snap); });
    if (e.deleted) { removeRun(para, arr, run, undo, model); continue; }
    if (Number.isFinite(e.width) && e.width > 0 && Number.isFinite(e.height) && e.height > 0) setSeen(run, e.width, e.height, e.crop);
    if (e.at) {
      const dest = home.get(key(e.at.para));
      if (!dest) throw err('This place in the document could not be found any more. Reopen the file and try again.', 'id');
      {
        removeRun(para, arr, run, undo, model);
        const np = { t: 'p', a: 0, rs: [run] };
        const i = dest[0].indexOf(dest[1]) + (e.at.after ? 1 : 0);
        dest[0].splice(i, 0, np);
        undo.add(() => { const j = dest[0].indexOf(np); if (j >= 0) dest[0].splice(j, 1); });
      }
    }
  }
}
function removeRun(para, arr, run, undo) {
  const i = para.rs.indexOf(run); if (i < 0) return;
  para.rs.splice(i, 1);
  undo.add(() => { para.rs.splice(Math.min(i, para.rs.length), 0, run); });
  if (!para.rs.some((r) => r.img !== undefined || (r.s !== undefined && r.s !== '')) && arr.length > 1) { // the picture was alone in its paragraph: that line goes too
    const j = arr.indexOf(para); if (j >= 0) { arr.splice(j, 1); undo.add(() => { arr.splice(Math.min(j, arr.length), 0, para); }); }
  }
}
