// Copy / cut / paste of pictures (doc-picture.mjs). HMP keeps its own copy (the ORIGINAL bytes, the crop and the size), so pasting inside HMP
// never re-encodes; the module is loaded once per tab, so a copy also survives opening another document. The system clipboard gets a PNG of
// what is seen (cropped), so other programs can paste it; if the browser refuses, that part is skipped without a message.
let clip = null; // { image: { bytes, mime, pxWidth, pxHeight, name }, width, height, crop, png: size of the PNG put on the system clipboard (0 = none), at }
export const getClip = () => clip;
export const hasClip = () => !!clip;
export const clearClip = () => { clip = null; };
export function setClip({ image, width, height, crop, src }) {
  clip = { image, width, height, src: src || null, // src: the kind of the picture that was copied ('inline' | 'floating'): a paste keeps it
    crop: crop ? { l: crop.l || 0, t: crop.t || 0, r: crop.r || 0, b: crop.b || 0 } : { l: 0, t: 0, r: 0, b: 0 }, png: 0, stamp: Date.now() };
  return clip;
}
// The PNG of the seen part of the picture (crop applied), as a Blob; null when it cannot be drawn.
export async function seenPng(image, crop) {
  try {
    const blob = new Blob([image.bytes], { type: image.mime }), bmp = await createImageBitmap(blob), c = crop || {};
    const sx = Math.round((c.l || 0) * bmp.width), sy = Math.round((c.t || 0) * bmp.height);
    const sw = Math.max(1, Math.round(bmp.width * (1 - (c.l || 0) - (c.r || 0)))), sh = Math.max(1, Math.round(bmp.height * (1 - (c.t || 0) - (c.b || 0))));
    const cv = document.createElement('canvas'); cv.width = sw; cv.height = sh; cv.style.cssText = 'position:fixed;left:-99999px';
    cv.getContext('2d').drawImage(bmp, sx, sy, sw, sh, 0, 0, sw, sh); bmp.close?.();
    return await new Promise(ok => cv.toBlob(ok, 'image/png'));
  } catch (e) { console.debug('picture copy: no PNG', e); return null; }
}
export async function toSystem(entry) {
  try {
    if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') return;
    const png = await seenPng(entry.image, entry.crop); if (!png) return;
    entry.png = png.size;
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
  } catch (e) { console.debug('system clipboard refused the picture', e?.name); }
}
// A picture file pasted from the system that is just the PNG HMP put there itself: paste the original instead.
export const isOwnPaste = file => !!clip && clip.png > 0 && file?.type === 'image/png' && file.size === clip.png;
