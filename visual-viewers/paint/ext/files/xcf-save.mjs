// Save as a GIMP picture (.xcf) with its layers (Paint checklist 213). Opening XCF files is Paint's own (io/xcf.mjs readXcf);
// this feature adds the save type "GIMP picture (keeps layers) (.xcf)"; io/xcf.mjs writeXcf writes the file.
// What is saved: with a canvas (Copy to file, a script) one layer made from it; otherwise the whole picture as Paint prepares it
// for PSD and ORA (paint.docForSaving: layer styles drawn into the pixels, masks covering their layers, the features' save
// transforms, then toContract), plus what GIMP files hold beyond that contract: pixel, position and alpha locks, clipping masks
// (written as GIMP's Clip to backdrop) and the active layer. Fill opacity is drawn into the pixels; layers that a feature draws
// itself (such as adjustment layers) are saved as the pixels its save transform makes, else left out. Every loss is told in
// one sentence (notes).
// Runs on the page in short steps, so no layer is copied to a worker, with a progress bar and Cancel; Cancel saves nothing.

const TEXTISH = {
  t: 'Text layers were saved as pixels, so GIMP cannot edit them as text.',
  s: 'Shape layers were saved as pixels, so GIMP cannot edit them as shapes.',
  ts: 'Text and shape layers were saved as pixels, so GIMP cannot edit them as text or shapes.',
};
const DIFFERENT = { 'soft-light': 'Soft light', hue: 'Hue', saturation: 'Saturation', color: 'Color', luminosity: 'Luminosity' };
const list = (a) => a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a.at(-1);

export default {
  id: 'files.xcf',
  name: 'GIMP picture save',
  setup(paint) {
    paint.addFormat({ id: 'files.xcf', name: 'GIMP picture (keeps layers)', ext: ['xcf'], mime: 'image/x-xcf', layered: true, save });
  },
};

export async function save(paint, { canvas = null } = {}) {
  return paint.job('Saving as a GIMP picture…', async ({ signal, progress }) => {
    try {
      const [{ writeXcf }, { toContract }] = await Promise.all([import('../../io/xcf.mjs?v=fe748915'), import('../../paint-doc.mjs?v=87b894ff')]);
      const { doc, notes } = canvas ? fromCanvas(paint, canvas) : await fromPicture(paint, toContract);
      if (signal.aborted) throw paint.abortError();
      return { blob: await writeXcf(doc, { signal, onProgress: progress }), notes };
    } catch (e) {
      if (e?.name === 'AbortError') { paint.toast('Saving was stopped, so nothing was saved.'); return null; }
      if (e?.friendly) throw e;
      console.warn('[paint] xcf save', e);
      throw paint.friendly('The GIMP file could not be made. Try saving as PSD, which also keeps the layers.');
    }
  });
}

function fromCanvas(paint, canvas) {
  const w = canvas.width, h = canvas.height, data = canvas.getContext('2d').getImageData(0, 0, w, h).data;
  return { doc: { width: w, height: h, resolution: paint.doc?.resolution, layers: [{ name: 'Background', x: 0, y: 0, width: w, height: h, data, opacity: 1, visible: true, blend: 'normal' }] }, notes: [] };
}

// The picture as the io contract plus the extras writeXcf understands, and the notes for what a GIMP file cannot keep.
async function fromPicture(paint, toContract) {
  const app = paint.app, src = app.doc.layers;
  // (paint.docForSaving: also the features' save transforms, e.g. adjustment layers as the pixels they show; one copy per layer)
  const full = typeof app.docForSaving === 'function' ? await paint.docForSaving({ ext: 'xcf' }) : { width: app.doc.width, height: app.doc.height, resolution: app.doc.resolution, layers: src };
  const contract = toContract(full), keep = [], seen = { styles: 0, fill: 0, types: 0, clip: 0, text: 0, shape: 0 }, modes = new Set();
  let active = -1, baseLeftOut = false;
  for (let i = 0; i < src.length; i++) {
    const l = src[i], c = full.layers[i], o = contract.layers[i], clipped = !!l.clip && i > 0;   // as Paint draws them (paint-view drawLayers)
    if (clipped && baseLeftOut) continue;   // clipped to a layer that is left out: Paint does not draw it either
    if (!clipped) baseLeftOut = false;
    // a layer a feature draws itself (such as an adjustment layer) that no save transform turned into pixels: its pixels are not what Paint shows
    if (!clipped && c.ext?.type && app.ext?.layerType?.(c.ext.type)) { seen.types++; baseLeftOut = true; continue; }
    if (app.hasStyles?.(l)) seen.styles++;
    else if (Number.isFinite(l.fill) && l.fill < 1) {   // fill opacity: Paint draws the layer's own pixels with it (not its styles)
      const f = Math.max(0, l.fill), d = new Uint8ClampedArray(c.data); seen.fill++;
      for (let p = 3; p < d.length; p += 4) d[p] = Math.round(d[p] * f);
      o.data = d;
    }
    if (l.lockAlpha) o.lockAlpha = true;
    if (l.lockPixels) o.lockPixels = true;
    if (l.lockPosition) o.lockPosition = true;
    if (clipped) { o.clip = true; seen.clip++; }
    if (l.text) seen.text++;
    if (l.shape) seen.shape++;
    if (l.visible !== false && DIFFERENT[l.blend]) modes.add(DIFFERENT[l.blend]);
    if (i === app.active) active = keep.length;
    keep.push(o);
  }
  if (!keep.length) throw paint.friendly('GIMP files cannot keep the layers of this picture. Save it as PNG instead.');
  const notes = [...(full.notes || [])];
  if (seen.styles) notes.push('Layer styles were drawn into the layer pixels, because GIMP files cannot keep them.');
  if (seen.fill) notes.push('Fill opacity was drawn into the layer pixels, because GIMP files do not have it.');
  if (seen.types) notes.push('Special layers drawn by Paint, such as adjustment layers, were left out, because GIMP files cannot keep them.');
  if (seen.clip) notes.push('Each clipped layer was put in a group with the layer it is clipped to, which is how GIMP shows clipping.');
  if (seen.text || seen.shape) notes.push(TEXTISH[(seen.text ? 't' : '') + (seen.shape ? 's' : '')]);
  if (modes.size) notes.push(`GIMP mixes the ${list([...modes])} mode${modes.size > 1 ? 's' : ''} a little differently, so layers that use ${modes.size > 1 ? 'them' : 'it'} may look slightly different there.`);
  return { doc: { width: contract.width, height: contract.height, resolution: contract.resolution, layers: keep, ...(active >= 0 ? { active } : {}) }, notes };
}
