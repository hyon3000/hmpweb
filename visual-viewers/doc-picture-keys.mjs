// The store entries of pictures (doc-picture.mjs): key 'pic:<n>', value = the Picture object (undefined = removed).
// Kept in a tiny module of its own so the editors can tell a picture from a text edit without loading the picture UI.
export const PIC = 'pic:';
export const isPicKey = k => typeof k === 'string' && k.startsWith(PIC);
export const picturesOf = store => [...store.edits].filter(([k]) => isPicKey(k)).sort((a, b) => +a[0].slice(PIC.length) - +b[0].slice(PIC.length)).map(([, v]) => v);
export const pictureCount = store => { let n = 0; for (const k of store.edits.keys()) if (isPicKey(k)) n++; return n; };
// Which text writer a text-like file goes to when it carries pictures (rebuild/text/text-pictures.mjs); null = no pictures for this type.
export const textKindOf = ext => (/^(txt|text|log|nfo|asc|ascii|utf8)$/i.test(ext) ? 'txt' : /^(x?html?)$/i.test(ext) ? 'html' : /^(md|markdown|mdown|mkd|mkdn)$/i.test(ext) ? 'md' : /^(tex|ltx|latex)$/i.test(ext) ? 'tex' : null);
// A picture file by its MIME type or name (the browser often gives no type for HEIC, TIFF or PSD).
export const IMAGE_EXT = /\.(jpe?g|png|gif|webp|bmp|dib|tiff?|psd|psb|avif|apng|ico|cur|heic|heif|jxl|jp2|svg)$/i;
export const isImageFile = f => !!f && (/^image\//.test(f.type || '') || IMAGE_EXT.test(f.name || ''));
export const PICK_ACCEPT = 'image/*,.heic,.heif,.tif,.tiff,.psd,.bmp,.avif,.jxl,.svg';
