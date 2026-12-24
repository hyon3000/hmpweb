// TEST STUB (see doc-picture-xml.mjs): records the call and returns the original file.
const sum = ps => ps.map(p => ({ mime: p.image.mime, n: p.image.bytes.length, w: p.width, h: p.height, at: p.at }));
export async function savePdfWithPictures(file, pictures, opts = {}) { (window.__picCalls ||= []).push({ writer: 'savePdfWithPictures', pictures: sum(pictures), model: !!opts.model, textEdits: !!opts.textEdits }); return { blob: new Blob([await file.arrayBuffer()], { type: 'application/pdf' }), note: 'stub note' }; }
export async function saveDviAsPdf(source, pictures) { (window.__picCalls ||= []).push({ writer: 'saveDviAsPdf', pictures: sum(pictures) }); return { blob: new Blob(['%PDF-stub'], { type: 'application/pdf' }), note: '' }; }
