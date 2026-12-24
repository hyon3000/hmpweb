// Existing pictures of a Word document as the page view draws them (docs/picture-editing.md section 2). The view marks each picture with
// data-pic (the wp:docPr id), data-pk (inline | anchor | vml), data-pcrop and data-pz (office-region/docx-html.mjs); this reads those marks and
// the boxes the pictures have on their page. The writer (pic-edit/docx.mjs) finds the same drawing by that id.
const PT = 0.75;
export const supports = (ext, container) => /^(docx|dotx|docm|dotm)$/i.test(ext || '') && !!container.querySelector('[data-hmp-html-doc]');
const WHY_INLINE = { z: 'A picture in a line of text cannot overlap another one. Move it first to put it in front or behind.' };
const WHY_VML = { move: 'This picture is an older Word drawing. It can be copied or removed, not moved or resized.', resize: 'This picture is an older Word drawing. It can be copied or removed, not moved or resized.', crop: 'This picture is an older Word drawing. It can be copied or removed, not cropped.', z: 'This picture is an older Word drawing and cannot be put in front or behind.' };
const BEHIND = 4e9;
async function toPng(blob) {
  const bmp = await createImageBitmap(blob), c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height; c.getContext('2d').drawImage(bmp, 0, 0); bmp.close?.();
  return await new Promise(ok => c.toBlob(ok, 'image/png'));
}
// The original picture (PNG / JPEG bytes as they are in the file; any other type becomes PNG).
async function imageOf(el, id) {
  const im = el.matches('img') ? el : el.querySelector('img'); if (!im?.src) throw new Error('no picture');
  let blob = await (await fetch(im.src)).blob(); const bytes0 = new Uint8Array(await blob.arrayBuffer());
  const png = bytes0[0] === 0x89 && bytes0[1] === 0x50, jpg = bytes0[0] === 0xff && bytes0[1] === 0xd8;
  let bytes = bytes0, mime = png ? 'image/png' : 'image/jpeg';
  if (!png && !jpg) { blob = await toPng(blob); bytes = new Uint8Array(await blob.arrayBuffer()); mime = 'image/png'; }
  const bmp = await createImageBitmap(new Blob([bytes], { type: mime })), out = { bytes, mime, pxWidth: bmp.width, pxHeight: bmp.height, name: (im.dataset.p || 'picture').split('/').pop() || 'picture.png' }; bmp.close?.();
  return out;
}
export async function scan({ container, pages }) {
  const out = [], seen = new Map();
  for (const pg of pages || []) {
    const root = pg.el; if (!root?.querySelectorAll) continue;
    const k = pg.rect.width / pg.ptW; if (!(k > 0)) continue;
    for (const el of root.querySelectorAll('[data-pic]')) {
      const r = el.getBoundingClientRect(); if (r.width < 1 || r.height < 1) continue;
      let id = el.dataset.pic; const n = (seen.get(id) || 0) + 1; seen.set(id, n); if (n > 1) id = id + '#' + n; // a drawing id used twice in the file: told apart by order
      const kind = el.dataset.pk, inline = kind === 'inline', vml = kind === 'vml', c = (el.dataset.pcrop || '0,0,0,0').split(',').map(Number);
      let z = el.dataset.pz != null ? +el.dataset.pz : 0; if (el.dataset.pbehind) z -= BEHIND;
      const why = vml ? WHY_VML : inline ? WHY_INLINE : {};
      out.push({
        id, page: pg.index, part: 'word/document.xml', x: (r.left - pg.rect.left) / k, y: (r.top - pg.rect.top) / k, width: r.width / k, height: r.height / k,
        crop: { l: c[0] || 0, t: c[1] || 0, r: c[2] || 0, b: c[3] || 0 }, z, kind: inline || vml ? 'inline' : 'float', overText: !inline && !vml && !el.dataset.pbehind,   // drawn in front of the text under it (docs/picture-editing.md section 6, item 18)
        can: { move: !vml, resize: !vml, crop: !vml, z: !inline && !vml, delete: true, copy: true }, why, el,
        image: () => imageOf(el, id),
      });
    }
  }
  return out;
}
