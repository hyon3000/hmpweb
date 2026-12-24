// The store entries of pictures (doc-picture.mjs): key 'pic:<n>', value = the Picture object (undefined = removed).
// Kept in a tiny module of its own so the editors can tell a picture from a text edit without loading the picture UI.
export const PIC = 'pic:', IMG = 'img:', ZORDER = 'zorder';
export const isPicKey = k => typeof k === 'string' && k.startsWith(PIC);
// 'img:<id>' = an edit of a picture the file already holds; 'zorder' = the one array of stacking ops (docs/picture-editing.md section 1).
export const isImgKey = k => typeof k === 'string' && k.startsWith(IMG);
export const isPicWorkKey = k => isPicKey(k) || isImgKey(k) || k === ZORDER; // every store key that is picture work, not a text edit
// New pictures. Each value carries its store key (`key`), which the writers give back as the `added` mark.
export const picturesOf = store => [...store.edits].filter(([k]) => isPicKey(k)).sort((a, b) => +a[0].slice(PIC.length) - +b[0].slice(PIC.length)).map(([k, v]) => ({ ...v, key: k }));
export const pictureCount = store => { let n = 0; for (const k of store.edits.keys()) if (isPicKey(k)) n++; return n; };
// The picture edits for the writers: { pictures: [img: values], zorder: [ops] }.
export const editsOf = store => {
  const pictures = []; for (const [k, v] of store.edits) if (isImgKey(k) && v) pictures.push(v);
  const z = store.edits.get(ZORDER); return { pictures, zorder: Array.isArray(z) ? z : [] };
};
export const hasEdits = e => !!(e && (e.pictures?.length || e.zorder?.length));
// How many pictures hold work (new ones, changed ones, and one for the stacking order): what "N pictures" in the chip and Save As means.
export const pictureEditCount = store => { let n = 0; for (const [k, v] of store.edits) if (isPicKey(k) || (isImgKey(k) && v)) n++; const z = store.edits.get(ZORDER); return n + (Array.isArray(z) && z.length ? 1 : 0); };
export const pictureWork = store => pictureEditCount(store) > 0;
// One friendly sentence for Save As: what will happen to the pictures.
export function pictureNoteFor(store) {
  let add = 0, chg = 0, del = 0; for (const [k, v] of store.edits) { if (isPicKey(k)) add++; else if (isImgKey(k) && v) v.deleted ? del++ : chg++; }
  const z = store.edits.get(ZORDER), order = Array.isArray(z) && z.length, pl = (n, w) => n + ' ' + w + (n === 1 ? '' : 's');
  const parts = [];
  if (add) parts.push(add === 1 ? '1 picture will be added where you placed it' : add + ' pictures will be added where you placed them');
  if (chg) parts.push(chg === 1 ? '1 picture will be changed' : chg + ' pictures will be changed');
  if (del) parts.push(del === 1 ? '1 picture will be removed' : del + ' pictures will be removed');
  if (order && !chg && !del) parts.push('the order of the pictures will be saved');
  return parts.length ? parts.join('; ').replace(/^./, c => c.toUpperCase()) + '.' : '';
}
// Which text writer a text-like file goes to when it carries pictures (rebuild/text/text-pictures.mjs); null = no pictures for this type.
export const textKindOf = ext => (/^(txt|text|log|nfo|asc|ascii|utf8)$/i.test(ext) ? 'txt' : /^(x?html?)$/i.test(ext) ? 'html' : /^(md|markdown|mdown|mkd|mkdn)$/i.test(ext) ? 'md' : /^(tex|ltx|latex)$/i.test(ext) ? 'tex' : null);
// A picture file by its MIME type or name (the browser often gives no type for HEIC, TIFF or PSD).
export const IMAGE_EXT = /\.(jpe?g|png|gif|webp|bmp|dib|tiff?|psd|psb|avif|apng|ico|cur|heic|heif|jxl|jp2|svg)$/i;
export const isImageFile = f => !!f && (/^image\//.test(f.type || '') || IMAGE_EXT.test(f.name || ''));
export const PICK_ACCEPT = 'image/*,.heic,.heif,.tif,.tiff,.psd,.bmp,.avif,.jxl,.svg';
