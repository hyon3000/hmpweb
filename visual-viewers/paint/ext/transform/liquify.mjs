// Paint: Liquify (Photoshop's Filter > Liquify), in Effects > Liquify…: push, turn, pinch and swell parts of the active
// layer with a brush in a window of its own (liquify-dialog.mjs), then OK makes the full-size picture off the page
// (liquify-worker.mjs, with a progress bar and Cancel) and writes it as one undo step. Cancel leaves the picture as it was.
// The layer keeps its size and place: pixels pushed beyond its edge are cut off there (as at the canvas edge in Photoshop),
// and with a selection only the selected part changes.
// Key: Shift+Ctrl+X, as in Photoshop (Ctrl+X alone cuts).
const loadDialog = () => import('./liquify-dialog.mjs?v=870560d5');
const loadEngine = () => import('./liquify-field.mjs?v=5bc15cc2');
const WORKER = new URL('./liquify-worker.mjs?v=ca7bc1cc', import.meta.url);

let busy = false;
let last = null; // the changes of the last Liquify (OK or Cancel) for "Load last mesh": { w, h, s, gw, gh, d, fu }

// Why the layer cannot be liquified (a sentence), or null.
export function whyNot(paint, layer) {
  if (!layer) return 'There is no layer to liquify.';
  const type = layer.ext?.type ? paint.app?.ext?.layerType?.(layer.ext.type) : null; // a feature's layer without pixels
  if (type && type.pixels === false) return type.note || 'This layer has no pixels to liquify. Pick a picture layer.';
  if (layer.locked || layer.lockPixels) return 'This layer is locked. Unlock it in the Layers panel (Advanced) to change it.';
  if (!layer.visible) return 'This layer is hidden. Show it (the eye in the Layers panel) to change it.';
  if (!(layer.width > 0 && layer.height > 0) || !layer.data) return 'This layer has no pixels to liquify. Pick a picture layer.';
  return null;
}

// The full-size picture of field over layer (a worker when there is one, the page otherwise): { width, height, data }.
export async function renderLayer(paint, layer, field, pin, { signal, progress } = {}) {
  const { renderFullAsync } = await loadEngine();
  const W = layer.width, H = layer.height, pad = pin ? 0 : 2; // a clear border: pixels pulled in from outside are transparent
  const read = () => paint.read(layer, { x: layer.x - pad, y: layer.y - pad, w: W + 2 * pad, h: H + 2 * pad });
  const src = read(), fld = field.export();
  const m = await paint.runInWorker(WORKER, { op: 'liquify', src, pad, w: W, h: H, field: fld }, {
    transfer: [src.data.buffer, fld.d.buffer], signal, progress,
    // no worker here: the same engine on the page, in bands (the buffers above went to the worker, so read again)
    fallback: async () => ({ img: await renderFullAsync(read(), pad, W, H, field.export(), { onProgress: progress, signal }) }),
  });
  if (m?.error) throw paint.friendly(m.error);
  if (!m?.img?.data || m.img.width !== W || m.img.height !== H) throw paint.friendly('Liquify could not finish this picture.');
  return m.img;
}

async function open(paint) {
  if (busy) return;
  busy = true;
  try {
    await paint.step('Liquify', () => {}); // unfinished text and floating pictures are put down first (an empty step is not kept)
    const layer = paint.layer, why = whyNot(paint, layer);
    if (why) { paint.toast(why); return; }
    const W = layer.width, H = layer.height;
    const { liquifyDialog } = await loadDialog();
    const { action, field, pin } = await liquifyDialog(paint, layer, { last: last && last.w === W && last.h === H ? last : null });
    if (!field.isZero()) last = { w: W, h: H, s: field.s, gw: field.gw, gh: field.gh, d: field.d, fu: field.fu };
    if (action !== 'ok') return;
    if (field.isZero()) { paint.toast('Nothing was changed.'); return; }
    if (!paint.layers.includes(layer) || layer.width !== W || layer.height !== H) { paint.toast('The layer changed meanwhile, so Liquify was not applied.'); return; }
    const before = paint.historyIndex;
    const img = await paint.job('Liquify…', ({ signal, progress }) => renderLayer(paint, layer, field, pin, { signal, progress }));
    if (paint.historyIndex !== before || !paint.layers.includes(layer) || layer.width !== W || layer.height !== H) { paint.toast('The picture changed meanwhile, so Liquify was not applied.'); return; }
    await paint.step('Liquify', () => {
      if (layer.text || layer.shape) paint.setLayer(layer, { text: undefined, shape: undefined }); // now ordinary pixels (same step)
      const r = { x: layer.x, y: layer.y, w: W, h: H };
      const out = paint.limitToSelection(r, paint.read(layer, r), img);
      if (layer.lockAlpha) paint.write(layer, out, r.x, r.y); // keeps the layer's transparency
      else paint.setPixels(layer, out, r.x, r.y);
    });
  } catch (e) {
    if (e?.name === 'AbortError') paint.toast('Stopped. The picture is unchanged.');
    else paint.fail(e, 'Liquify could not finish this picture. Try again, or try a smaller picture.');
  } finally {
    busy = false;
  }
}

export default {
  id: 'transform.liquify',
  name: 'Liquify',
  setup(paint) {
    paint.addStyle(new URL('./liquify.css?v=62f3ddf5', import.meta.url));
    paint.addMenuItem({ menu: 'Effects', label: 'Liquify…', key: 'Shift+Ctrl+X', after: 'Fade the last effect…', separator: true, run: () => open(paint) });
    paint.addCommand({ id: 'transform.liquify', name: 'Liquify…', run: () => open(paint) });
  },
};
