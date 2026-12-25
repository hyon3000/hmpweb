// Layered picture files for Paint: PSD (read + write), ORA (read + write), XCF (read), PSB (read, when it fits in memory).
//   readLayered(file, ext) -> Doc | null      writeLayered(doc, 'psd'|'ora') -> Blob      formats() -> {read, write}
// Doc   = { width, height, resolution?, layers: Layer[] /* bottom -> top */, notes?: string[] }
// Layer = { name, x, y, width, height, data /* RGBA, not premultiplied */, opacity 0..1, visible, blend, locked?, group?, text?, mask? }
// mask  = { x, y, width, height, data: Uint8Array 0..255, enabled } in document coordinates; outside the rectangle the layer is hidden.
import { readPsd, writePsd } from './psd.mjs?v=b92ac4f7';
import { readOra, writeOra } from './ora.mjs?v=77ebfca9';
import { readXcf } from './xcf.mjs?v=fe748915';
import { friendly } from './codec.mjs?v=582f2b55';
export { setCodecs } from './codec.mjs?v=582f2b55';
export { flatten } from './blend.mjs?v=e63ca072';

const READ = ['psd', 'psb', 'ora', 'xcf'], WRITE = ['psd', 'ora'];
export function formats() { return { read: READ.slice(), write: WRITE.slice() }; }
export async function readLayered(file, ext) {
  const e = String(ext || '').toLowerCase().replace(/^\./, '');
  if (!READ.includes(e)) return null;
  if (e === 'psd' || e === 'psb') return readPsd(file, e);
  if (e === 'ora') return readOra(file);
  return readXcf(file);
}
export async function writeLayered(doc, format) {
  const f = String(format || '').toLowerCase();
  if (!doc || !Array.isArray(doc.layers) || !(doc.width > 0) || !(doc.height > 0)) throw friendly('There is nothing to save yet.', 'empty');
  if (f === 'psd') return writePsd(doc);
  if (f === 'ora') return writeOra(doc);
  throw friendly('Paint can save layers as PSD (Photoshop) or ORA (OpenRaster) files.', 'format');
}
