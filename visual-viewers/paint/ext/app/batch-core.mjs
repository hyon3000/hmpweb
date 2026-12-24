// Batch (checklist 237): the pure parts: names of the result files, picture file types, the summary text.
export const FORMATS = [['same', 'Same as the original'], ['png', 'PNG'], ['jpg', 'JPEG'], ['webp', 'WebP']];
export const extOf = name => (/\.([a-z0-9]+)$/i.exec(name || '') || [])[1]?.toLowerCase() || '';
export const stem = name => String(name || 'Picture').replace(/\.[^.]+$/, '') || 'Picture';
// The file type of a result: the chosen one, or (same) the original's when Paint can save it, else PNG.
export function outExt(format, srcName, canSave) {
  if (format && format !== 'same') return format;
  const e = extOf(srcName), x = e === 'jpeg' ? 'jpg' : e === 'tiff' ? 'tif' : e;
  return canSave(x) ? x : 'png';
}
const clean = s => String(s || '').replace(/[\u0000-\u001f\\/:*?"<>|]/g, '_');
// "<prefix><name><suffix>[ 001].<ext>" (the number only when asked for)
export function outputName(srcName, { prefix = '', suffix = '', number = false, index = 0, total = 1 } = {}, ext) {
  const digits = Math.max(3, String(total).length);
  return clean(prefix) + clean(stem(srcName)) + clean(suffix) + (number ? ' ' + String(index + 1).padStart(digits, '0') : '') + '.' + ext;
}
// A name not in the set yet: "a.png", "a (2).png", ... The chosen name is added to the set.
export function uniqueName(name, taken) {
  const m = /^(.*?)(\.[^.]*)?$/.exec(name), base = m[1], ext = m[2] || '';
  let n = name, k = 2;
  while (taken.has(n.toLowerCase())) n = `${base} (${k++})${ext}`;
  taken.add(n.toLowerCase());
  return n;
}
export const isPicture = (name, exts) => exts.includes(extOf(name));
export function summaryText(r) {
  const parts = [`${r.ok} picture${r.ok === 1 ? '' : 's'} done`];
  if (r.failed.length) parts.push(`${r.failed.length} could not be done`);
  if (r.cancelled) parts.push('stopped before the end');
  return parts.join(', ') + '.';
}
