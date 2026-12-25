// Save every layer as its own PNG file in one zip (HMP's zip writer and PNG writer).
import { check, checkImg, fail, alphaBounds, cropData, progress } from './util.mjs?v=f3f2b050';
import { encodePng } from '../io/codec.mjs?v=582f2b55';
import { zipBlob } from '../../rebuild/common/zip-writer.mjs?v=0c7a7ca7';

export function safeName(name, fallback = 'layer') {
  let s = String(name ?? '').normalize('NFC').replace(/[\u0000-\u001f\u007f\\/:*?"<>|#%&{}$!'`@+=^~[\];,]/g, ' ').replace(/\s+/g, ' ').trim().replace(/^[. ]+|[. ]+$/g, '').replace(/ /g, '-');
  if (s.length > 60) s = s.slice(0, 60).replace(/[-. ]+$/, '');
  if (/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(s)) s = '_' + s;
  return s || fallback;
}
export async function exportLayers(layers, o = {}, opts = o) {
  if (!Array.isArray(layers) || !layers.length) throw fail('There are no layers to export.', 'no-layers');
  const digits = Math.max(2, String(layers.length).length), entries = [], files = [], names = o.names;
  for (let i = 0; i < layers.length; i++) {
    check(opts); progress(opts, i / layers.length);
    const l = layers[i]; checkImg(l, `Layer ${i + 1}`);
    let { width: w, height: h, data } = l;
    if (o.trim) { const b = alphaBounds(data, w, h); if (b && (b.width !== w || b.height !== h)) { data = cropData(data, w, b); w = b.width; h = b.height; } }
    const label = typeof names === 'function' ? names(l, i) : Array.isArray(names) && names[i] != null ? names[i] : l.name;
    const file = `${String(i + 1).padStart(digits, '0')}_${safeName(label, `layer-${i + 1}`)}.png`;
    entries.push({ name: file, data: await encodePng(w, h, data) }); files.push(file);
  }
  const blob = await zipBlob(entries, 'application/zip');
  progress(opts, 1);
  blob.files = files;
  return blob;
}
