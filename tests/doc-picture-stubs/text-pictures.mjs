// TEST STUB (see doc-picture-xml.mjs): records the call; the picture is written as a line of text.
const sum = ps => ps.map(p => ({ mime: p.image.mime, n: p.image.bytes.length, w: p.width, h: p.height, at: p.at }));
export async function saveTextWithPictures(kind, text, pictures, opts = {}) {
  (window.__picCalls ||= []).push({ writer: 'saveTextWithPictures', kind, textLength: text.length, text, pictures: sum(pictures), name: opts.name, encoding: opts.encoding });
  const lines = text.split('\n'); for (const p of [...pictures].reverse()) lines.splice(p.at.para + (p.at.after ? 1 : 0), 0, '[picture ' + p.image.name + ']');
  const ext = kind === 'txt' ? 'html' : kind;
  return { blob: new Blob([lines.join('\n')], { type: 'text/plain' }), ext, mime: 'text/plain', note: '' };
}
