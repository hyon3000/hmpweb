// TEST STUB (served only by test-doc-picture-ui.py while the real writer is missing; never shipped): records what the UI hands over.
const sum = ps => ps.map(p => ({ mime: p.image.mime, n: p.image.bytes.length, w: p.width, h: p.height, at: p.at, name: p.image.name }));
export async function addPictures(kind, getPart, pictures) {
  (window.__picCalls ||= []).push({ writer: 'addPictures', kind, pictures: sum(pictures) });
  const names = { docx: 'word/document.xml', pptx: 'ppt/slides/slide1.xml', odf: 'content.xml', hwpx: 'Contents/section0.xml', odg: 'content.xml' };
  const cur = await getPart(names[kind]);
  return new Map([['stub/pictures.txt', new TextEncoder().encode(JSON.stringify(sum(pictures)) + ' part=' + (cur ? cur.length : 'none'))]]);
}
export function addPicturesFlatOdf(xml, pictures) { (window.__picCalls ||= []).push({ writer: 'addPicturesFlatOdf', pictures: sum(pictures) }); return xml; }
