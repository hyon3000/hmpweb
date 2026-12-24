// Pictures on a spreadsheet: the picture editor of the Documents group for xlsx xlsm xltx xltm xls xlt ods ots fods csv tsv.
// It gives doc-edit.mjs's startEditing the same small interface a document editor has (store, count, undo, formats, exportTo ...), and
// doc-picture.mjs's attachPictures its adapter (locate / boxRect) built on the grid's own hit test (root.hmpSheet.hit / .box).
// Save As: root.hmpSheet.picturePlan() says which file type the sheet becomes when it holds pictures (and what to tell the user first),
// root.hmpSheet.exportTo({pictures}) writes it (sheet-pictures.mjs: xlsx / ods / fods in place, .xls .csv .tsv as .xlsx).
import * as KEYS from './doc-picture-keys.mjs?v=a9f103c9';
import { picId } from './sheet-pic-xlsx.mjs?v=0';
import { odsId } from './sheet-pic-ods.mjs?v=0';
const { picturesOf, pictureCount } = KEYS;
// The edits of the pictures the file holds + stacking: editsOf(store) of the core once it is merged, otherwise read from the store keys.
const editsOf = store => KEYS.editsOf ? KEYS.editsOf(store) : {
  pictures: [...store.edits].filter(([k, v]) => typeof k === 'string' && k.startsWith('img:') && v).map(([, v]) => v),
  zorder: store.edits.get('zorder') || [],
};
// New pictures with the store key each one has (the stacking ops name them 'pic:<n>').
const keyedPictures = store => [...store.edits].filter(([k, v]) => typeof k === 'string' && k.startsWith('pic:') && v).sort((a, b) => +a[0].slice(4) - +b[0].slice(4)).map(([k, v]) => ({ ...v, key: k }));

export const SHEET_EXT = /^(xlsx|xlsm|xltx|xltm|xls|xlt|ods|ots|fods|csv|tsv)$/i;
const friendly = m => Object.assign(new Error(m), { friendly: true, hmpFriendly: true });

export async function startSheetPictures(ctx, store) {
  const { container } = ctx, grid = () => container.querySelector('.hsg')?.hmpSheet;
  if (!grid()) throw friendly('Pictures can be added once the sheet has finished opening.');
  let plan = null;
  try { plan = await grid().picturePlan(); } catch { plan = null; }
  const out = (plan && plan.ext) || 'xlsx';
  const api = {
    mode: 'sheet', ext: ctx.ext, store, pics: null, textKind: null, pictureOnly: false, overlay: false, nav: null,
    pictureExt: out, pictureCount: () => pictureCount(store),
    count: () => store.size, canUndo: () => store.canUndo(), canRedo: () => store.canRedo(),
    dirty: () => store.dirty() && store.size > 0,
    flush() { store.flush(); },
    undo() { if (store.undo()) api.pics?.refresh(); }, redo() { if (store.redo()) api.pics?.refresh(); },
    revert() { store.revertAll(); api.pics?.refresh(); },
    paraAt: async () => null, locate() {}, begin() {}, splice: () => Promise.resolve(false),
    get rebuildNote() { const n = pictureCount(store); return n ? [plan?.note, n + (n === 1 ? ' picture will be added where you placed it.' : ' pictures will be added where you placed them.')].filter(Boolean).join(' ') : ''; },
    formats: () => [{ value: out, label: 'Save as ' + out.toUpperCase() + ' (with pictures)' }],
    async exportTo({ onChunk, onProgress }) {
      const g = grid(); if (!g) throw friendly('The open file changed. Reopen Save As for the current file.');
      store.flush(); const pictures = keyedPictures(store), edits = editsOf(store);
      if (!pictures.length && !edits.pictures.length && !edits.zorder.length) throw friendly('Add a picture first, then save.');
      let r;
      try { r = await g.exportTo({ pictures, edits, onChunk: async u => { await onChunk(u); }, onProgress }); }
      catch (e) { console.debug('sheet save with pictures', e); if (e?.name === 'AbortError') throw e; throw friendly(e?.friendly || e?.hmpFriendly ? e.message : 'The pictures could not be saved into this sheet. Try saving without them, or as another file type.'); }
      if (r?.note) ctx.toast?.(r.note);
    },
    markSaved: () => store.markSaved(),
    destroy() {},
  };
  return api;
}

// attachPictures adapter: the grid knows cells; the picture's place is (sheet, row, col) plus a point inside that cell in pt.
export function makeSheetAdapter({ container }) {
  const g = () => container.querySelector('.hsg')?.hmpSheet;
  return {
    async locate(x, y) { return g()?.hit?.(x, y) || null; },
    boxRect(at, w, h) {
      const r = g()?.box?.(at.sheet, at.row, at.col); if (!r) return null;
      const k = r.k || 1; return { left: r.left + (at.dx || 0) * k, top: r.top + (at.dy || 0) * k, width: w * k, height: h * k };
    },
    viewport() { const r = container.querySelector('.hsg')?.getBoundingClientRect() || container.getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height }; },
  };
}

// ---- scanner (picture-editing.md section 2, family 'sheet'): the pictures a sheet file holds, as the grid shows them.
// Deviation from the page coordinates of the contract: a picture belongs to a cell, so every Existing also has
//   at = { kind: 'cell', sheet, row, col, dx, dy }   (the cell it is anchored to + the offset in pt, as the adapter's locate() gives)
// x, y (pt from the top-left of the sheet's cell area) and width, height (pt) are the SEEN box; page = the sheet index.
const XLSX_EXT = /^(xlsx|xlsm|xltx|xltm)$/i, ODS_EXT = /^(ods|ots|fods)$/i;
export const supports = (ext, container) => (XLSX_EXT.test(ext || '') || ODS_EXT.test(ext || '')) && !!container?.querySelector?.('.hsg');
export async function scan(ctx) {
  const { container, ext } = ctx, g = container.querySelector('.hsg')?.hmpSheet;
  if (!g?.pictures) return [];
  const xlsx = XLSX_EXT.test(ext || ''), list = await g.pictures(), out = [];
  for (const it of list) {
    const m = it.meta, id = xlsx ? picId(it.sheet, m.drawing, m.index) : odsId(it.sheet, m.index);
    const inChar = !xlsx && /as-char/.test(m.anchor || ''), isImg = /^image\/(png|jpeg)$/.test(m.mime || '');
    const can = { move: !inChar, resize: true, crop: xlsx || isImg, z: !inChar, delete: true, copy: true }, why = {};
    if (inChar) why.move = why.z = 'This picture is part of the text in its cell, so it cannot be moved or stacked here.';
    if (!can.crop) why.crop = 'Only PNG and JPEG pictures can be cropped in this kind of sheet.';
    out.push({
      id, page: it.sheet, part: xlsx ? m.drawing : undefined, x: it.x, y: it.y, width: it.w, height: it.h,
      at: { kind: 'cell', sheet: it.sheet, row: m.row, col: m.col, dx: m.dx, dy: m.dy },
      crop: { l: 0, t: 0, r: 0, b: 0, ...(m.crop || {}) }, z: m.z ?? it.k, kind: 'cell', can, why, el: it.el || undefined,
      async image() {
        const r = await g.pictureImage(it.k); if (!r) throw friendly('This picture could not be read.');
        const { prepareImage } = await import('./doc-picture-image.mjs?v=0');
        const name = m.name || 'picture', res = await prepareImage(new File([r.data], name, { type: r.mime }), name);
        return res.image;
      },
    });
  }
  return out;
}
