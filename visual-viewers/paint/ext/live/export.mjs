// Group C: the parts of Paint that read layer pixels directly see adjustment layers, live filters and smart objects too.
// - Layered files (PSD, ORA, XCF, ... - every writer that uses paint.docForSaving): those layers are saved as ordinary pixels
//   that look the same (an adjustment layer becomes the colours it changes; where the picture under it is see-through, the
//   layers under it are merged into it so the colours stay exact). This is a save transform (paint.addSaveTransform), so
//   the file types themselves stay with whoever writes them (Paint, or group E's Photoshop with CMYK and profiles).
// - The colour picker with "All layers", the magic wand and the bucket with "All layers", Channel to selection and Trim
//   use Paint's flattened picture: while the picture has such layers it is drawn the way the screen shows it.
import { contentBounds, readRegion } from '../../paint-doc.mjs?v=87b894ff';
import { ADJUST, typeOf } from './common.mjs?v=983fb691';
import { resultFor, settle, activeFilters } from './live-render.mjs?v=5a8b5697';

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

// The save transform: the copies of feature layers become ordinary pixel layers (one copy per layer stays, in order)
export async function toPixels(paint, doc, info) {
  const app = paint.app, layers = paint.layers;
  if (!layers.some(featureLayer)) return;
  await settle(app, layers);
  const R = { x: 0, y: 0, w: paint.doc.width, h: paint.doc.height }, L = doc.layers, shown = l => !l || (l.visible !== false && (l.opacity ?? 1) > 0);
  let adjusted = 0, filtered = 0;
  for (let k = 0; k < L.length; k++) {
    const c = L[k], l = info.source(c), i = l ? layers.indexOf(l) : -1;
    if (i < 0 || !featureLayer(l)) continue;
    let n = c;
    if (typeOf(l) === ADJUST) {
      adjusted++;
      if (!l.visible || l.opacity <= 0) n = { ...c, ...tiny(), mask: null };
      else {
        const r = adjustmentPixels(paint, layers, i, R);
        if (r.layer) n = { ...c, ...trimmed(r.layer), mask: null, opacity: 1, blend: 'normal', clip: false };
        else { // the picture under it is see-through where it changes it: the layers under it are merged into it
          for (let j = 0; j < k; j++) if (shown(info.source(L[j]))) { L[j] = { ...L[j], ...tiny(), mask: null }; delete L[j].ext; }
          n = { ...c, name: l.name + ' (merged)', x: 0, y: 0, width: R.w, height: R.h, data: r.merged.data, opacity: 1, visible: true, blend: 'normal', mask: null, clip: false };
          delete n.group;
          info.note(`The layers under the adjustment layer "${l.name}" were merged into it in the saved file, so the picture looks the same (they are see-through where it changes them).`);
        }
      }
    } else if (activeFilters(l).length) {
      filtered++;
      const res = resultFor(app, null, l, { screen: false, full: true });
      if (res) {
        if (app.hasStyles?.(l)) { // the styles go round the filtered picture
          const img = paint.renderImage(R, { layers: [{ name: l.name, x: res.x, y: res.y, width: res.width, height: res.height, data: res.data, styles: l.styles, opacity: 1, visible: true, blend: 'normal' }] });
          n = { ...c, ...trimmed({ x: 0, y: 0, width: R.w, height: R.h, data: img.data }) };
        } else n = { ...c, x: res.x, y: res.y, width: res.width, height: res.height, data: res.data };
      }
    }
    n = { ...n }; delete n.ext; // ordinary pixels now (a writer treats it as a plain layer)
    L[k] = n;
  }
  if (adjusted || filtered) info.note('Adjustment layers, live filters and smart objects are saved as ordinary pixels in this type. To keep them editable, also save as a Paint project (.hmpaint).');
}
// The layered copy with those layers as pixels, and the notes (as paint.docForSaving gives it)
export async function layeredDoc(paint, ext = 'psd') { await paint.app.commitPending?.(); const doc = await paint.docForSaving({ ext }); return { doc, notes: doc.notes }; }

export default {
  id: 'live.export',
  name: 'Layered files with adjustment layers and live filters',
  setup(paint) {
    paint.addSaveTransform((doc, info) => toPixels(paint, doc, info));
    // Paint's flattened picture (colour picker, wand, bucket, Channel to selection, Trim) is drawn as on screen while the picture
    // has adjustment layers or live filters (the plain flatten cannot draw them)
    paint.addFlattenHook((doc, r, { layers, background }) => {
      if (doc !== paint.doc || typeof document === 'undefined' || !layers.some(special)) return null;
      try { const img = paint.renderImage(r, { layers: layers.filter(l => l.visible), background }); return { width: img.width, height: img.height, data: img.data }; }
      catch { return null; }
    });
  },
};
