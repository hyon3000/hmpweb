// The registry of picture scanners (docs/picture-editing.md section 2): file extension -> the module of its format family.
// Each family module is imported lazily the first time a document of that type needs it. A module that is missing or fails to load gives
// null and no message: existing pictures simply cannot be edited in that type (new pictures still work).
export const FAMILY_OF = {};
const add = (family, list) => { for (const e of list.split(' ')) FAMILY_OF[e] = family; };
add('docx', 'docx dotx docm dotm');
add('pdf', 'pdf dvi');
add('hwp', 'hwp hwpx');
add('slides', 'ppt pptx pptm pps ppsx ppsm pot potx potm');
add('sheet', 'xls xlsx xlsm xlt xltx xltm ods ots fods csv tsv');
add('odf', 'odt ott fodt odp otp fodp odg otg fodg');
add('flow', 'doc dot rtf html htm xhtml md txt tex ltx latex');
export const familyOf = ext => FAMILY_OF[String(ext || '').toLowerCase().replace(/^\./, '')] || null;

// Literal import paths (so the page's cache tags can be found in them).
const LOADERS = {
  docx: () => import('./docx.mjs?v=3db3cdd6'),
  pdf: () => import('./pdf.mjs?v=cc71ae95'),
  hwp: () => import('./hwp.mjs?v=3c4ed933'),
  slides: () => import('./slides.mjs?v=08d6514b'),
  sheet: () => import('./sheet.mjs?v=3e3abd47'),
  odf: () => import('./odf.mjs?v=56b76616'),
  flow: () => import('./flow.mjs?v=889340da'),
};
const cache = new Map();
export function scannerFor(ext) {
  const fam = familyOf(ext); if (!fam) return Promise.resolve(null);
  if (!cache.has(fam)) {
    cache.set(fam, LOADERS[fam]().then(m => (m && typeof m.scan === 'function' && typeof m.supports === 'function' ? m : null)).catch(e => { console.debug('picture scanner unavailable', fam, e); return null; }));
  }
  return cache.get(fam);
}
// All the existing pictures the family can see now ([] when there is no scanner, the view is not one it can scan, or it fails).
export async function scanPictures(ctx) {
  try {
    const m = await scannerFor(ctx.ext); if (!m || !m.supports(ctx.ext, ctx.container)) return [];
    const list = await m.scan(ctx);
    return Array.isArray(list) ? list.filter(r => r && r.id != null && Number.isFinite(r.width) && Number.isFinite(r.height)) : [];
  } catch (e) { if (e?.name !== 'AbortError') console.debug('picture scan failed', e); return []; }
}
