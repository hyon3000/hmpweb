// Group C: the parts of Paint that read layer pixels directly see adjustment layers, live filters and smart objects too.
// - PSD and ORA: those layers are saved as ordinary pixels that look the same (an adjustment layer becomes the colours it
//   changes; where the picture under it is see-through, the layers under it are merged so the colours stay exact).
// - The colour picker with "All layers", the magic wand and the bucket with "All layers", Channel to selection and Trim
//   use Paint's flattened picture: while the picture has such layers it is drawn the way the screen shows it.
import { toContract, contentBounds, readRegion, setFlattenHook } from '../../paint-doc.mjs?v=0';
import { ADJUST, typeOf } from './common.mjs?v=0';
import { resultFor, settle, activeFilters } from './live-render.mjs?v=0';

const special = l => !!l?.ext?.type && (typeOf(l) === ADJUST || activeFilters(l).length > 0);
const featureLayer = l => !!l?.ext?.type;
const tiny = () => ({ x: 0, y: 0, width: 1, height: 1, data: new Uint8ClampedArray(4) });

// The colours an adjustment layer changes, as an ordinary layer: { layer } (exact over an opaque picture) or { merged } (A)
function adjustmentPixels(paint, layers, i, R) {
  const A = paint.renderImage(R, { layers: layers.slice(0, i + 1) }), B = paint.renderImage(R, { layers: layers.slice(0, i) });
  const a = new Uint32Array(A.data.buffer), b = new Uint32Array(B.data.buffer), out = new Uint8ClampedArray(A.data.length), o = new Uint32Array(out.buffer);
  let exact = true;
  for (let p = 0; p < a.length; p++) {
    if (a[p] === b[p]) continue;
    if (B.data[p * 4 + 3] !== 255) { exact = false; break; }
    o[p] = a[p];
  }
  if (!exact) return { merged: A };
  return { layer: { x: R.x, y: R.y, width: R.w, height: R.h, data: out } };
}
// Smaller: the box that has pixels
function trimmed(l) { const b = contentBounds(l); if (!b) return { ...l, ...tiny() }; if (b.x === l.x && b.y === l.y && b.w === l.width && b.h === l.height) return l; return { ...l, x: b.x, y: b.y, width: b.w, height: b.h, data: readRegion(l, b).data }; }

export async function layeredDoc(paint) {
  const app = paint.app, layers = paint.layers, notes = [];
  await app.commitPending?.();
  await settle(app, layers);
  const doc = await app.docForSaving(); // copies with layer styles and masks put in (Paint's own)
  const R = { x: 0, y: 0, w: paint.doc.width, h: paint.doc.height };
  let out = [], adjusted = 0, filtered = 0;
  for (let i = 0; i < layers.length; i++) {
    const l = layers[i], c = doc.layers[i];
    if (typeOf(l) === ADJUST) {
      adjusted++;
      if (!l.visible || l.opacity <= 0) { out.push({ ...c, ...tiny(), mask: null }); continue; }
      const r = adjustmentPixels(paint, layers, i, R);
      if (r.layer) out.push({ ...c, ...trimmed(r.layer), mask: null, opacity: 1, blend: 'normal', clip: false, name: c.name });
      else {
        out = [{ name: l.name + ' (merged)', x: 0, y: 0, width: R.w, height: R.h, data: r.merged.data, opacity: 1, visible: true, blend: 'normal' }];
        notes.push(`The layers under the adjustment layer "${l.name}" were merged in the saved file, so the picture looks the same (they are see-through where it changes them).`);
      }
      continue;
    }
    if (activeFilters(l).length) {
      filtered++;
      const res = resultFor(app, null, l, { screen: false, full: true });
      if (res) {
        if (app.hasStyles?.(l)) { // the styles go round the filtered picture
          const img = paint.renderImage(R, { layers: [{ name: l.name, x: res.x, y: res.y, width: res.width, height: res.height, data: res.data, styles: l.styles, opacity: 1, visible: true, blend: 'normal' }] });
          Object.assign(c, trimmed({ x: 0, y: 0, width: R.w, height: R.h, data: img.data }));
        } else Object.assign(c, { x: res.x, y: res.y, width: res.width, height: res.height, data: res.data });
      }
    }
    out.push(c);
  }
  if (adjusted || filtered) notes.push('Adjustment layers, live filters and smart objects are saved as ordinary pixels in this type. To keep them editable, also save as a Paint project (.hmpaint).');
  return { doc: { ...doc, layers: out }, notes };
}
async function saveLayered(paint, ext) {
  if (!paint.layers.some(featureLayer)) return paint.files.encode(ext, { builtin: true });
  const { doc, notes } = await layeredDoc(paint);
  const io = await import('../../io/index.mjs?v=0');
  return { blob: await io.writeLayered(toContract(doc), ext), notes };
}

export default {
  id: 'live.export',
  name: 'Layered files with adjustment layers and live filters',
  setup(paint) {
    paint.addFormat({ id: 'live.psd', name: 'Photoshop file (keeps layers)', ext: 'psd', mime: 'image/vnd.adobe.photoshop', layered: true, save: p => saveLayered(p, 'psd') });
    paint.addFormat({ id: 'live.ora', name: 'OpenRaster file (keeps layers)', ext: 'ora', mime: 'image/openraster', layered: true, save: p => saveLayered(p, 'ora') });
    // Paint's flattened picture (colour picker, wand, bucket, Channel to selection, Trim) is drawn as on screen while the picture
    // has adjustment layers or live filters (the plain flatten cannot draw them)
    setFlattenHook((doc, r, { layers, background }) => {
      if (doc !== paint.doc || typeof document === 'undefined' || !layers.some(special)) return null;
      try { const img = paint.renderImage(r, { layers: layers.filter(l => l.visible), background }); return { width: img.width, height: img.height, data: img.data }; }
      catch { return null; }
    });
  },
};
