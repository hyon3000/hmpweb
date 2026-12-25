// Colour modes, as Photoshop's and GIMP's Image > Mode: RGB colour, Grayscale, Indexed colour, Lab colour, CMYK colour;
// View > Proof colours, Gamut warning and Proof setup; the colour mode, the file's bit depth and its colour profile in
// Image properties. Paint keeps editing in 8-bit sRGB: Grayscale and Indexed change the pixels for real (and saving can
// then write 8-bit gray PNG, palette PNG / GIF); Lab and CMYK keep the pixels and show how they come out through Little CMS
// (a soft proof), and TIFF / PSD can be saved in CMYK (files/raster-formats.mjs reads the mode).
import { srgbDecode, srgbEncode, SRGB_Y } from './icc.mjs?v=90be4d52';

export const MODE_KEY = 'colour.mode';     // { mode: 'rgb' | 'gray' | 'indexed' | 'lab' | 'cmyk', palette?, dither?, cmyk? }
export const SOURCE_KEY = 'files.source';  // what the opened file was (files/raster-formats.mjs): { format, bits, space, profile, ... }
export const NAMES = { rgb: 'RGB colour', gray: 'Grayscale', indexed: 'Indexed colour', lab: 'Lab colour', cmyk: 'CMYK colour' };
export const modeOf = paint => paint.docData(MODE_KEY)?.mode || 'rgb';

/* ---------- grayscale: luminance in linear light (sRGB's own weights, as GIMP 2.10), back to the sRGB curve ---------- */
const DEC = Float64Array.from({ length: 256 }, (_, v) => srgbDecode(v / 255));
const WS = SRGB_Y[0] + SRGB_Y[1] + SRGB_Y[2], WR = SRGB_Y[0] / WS, WG = SRGB_Y[1] / WS, WB = SRGB_Y[2] / WS;
let ENC = null;
const enc = () => ENC ||= Uint8Array.from({ length: 65537 }, (_, i) => Math.round(255 * srgbEncode(Math.min(1, i / 65536))));
export const grayOf = (r, g, b) => enc()[Math.round((WR * DEC[r] + WG * DEC[g] + WB * DEC[b]) * 65536)];
// RGBA data -> the same data in gray (alpha kept), in place
export function toGray(data) {
  const E = enc();
  for (let i = 0; i < data.length; i += 4) { const v = E[Math.round((WR * DEC[data[i]] + WG * DEC[data[i + 1]] + WB * DEC[data[i + 2]]) * 65536)]; data[i] = data[i + 1] = data[i + 2] = v; }
  return data;
}

/* ---------- colours kept in text and shape layers (so editing them later keeps the mode) ---------- */
const COLOUR_KEYS = /^(colou?r|bg|fill|stroke|background)$/i;
export function mapColours(obj, fn) {
  if (!obj || typeof obj !== 'object') return obj;
  const out = Array.isArray(obj) ? obj.slice() : { ...obj };
  for (const [k, v] of Object.entries(out)) {
    if (COLOUR_KEYS.test(k) && Array.isArray(v) && v.length >= 3 && v.slice(0, 3).every(x => typeof x === 'number')) { const c = fn(v[0], v[1], v[2]); out[k] = [c[0], c[1], c[2], ...v.slice(3)]; }
    else if (COLOUR_KEYS.test(k) && typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v)) { const n = parseInt(v.slice(1), 16), c = fn(n >> 16, (n >> 8) & 255, n & 255); out[k] = '#' + c.map(x => x.toString(16).padStart(2, '0')).join(''); }
  }
  return out;
}

/* ---------- converting every layer ---------- */
// Runs fn(data, layer) over the pixels of every layer (one undo step with the mode change); colours of text and shape layers
// follow through colourFn. Locked layers change too: a colour mode is the whole picture's (as in Photoshop and GIMP).
async function convertAll(paint, name, mode, fn, colourFn, { signal, progress } = {}) {
  await paint.step(name, async () => {
    const layers = paint.layers.slice();
    for (let i = 0; i < layers.length; i++) {
      const l = layers[i];
      if (signal?.aborted) throw paint.abortError();
      if (l.width && l.height && l.data) {
        paint.touch(l, { x: l.x, y: l.y, w: l.width, h: l.height });
        await fn(l.data, l);
        paint.view.invalidate(l);
      }
      const props = {};
      if (l.text) props.text = mapColours(l.text, colourFn);
      if (l.shape) props.shape = mapColours(l.shape, colourFn);
      if (l.hi16) props.hi16 = null; // a 16-bit copy kept by the channel tools would no longer match
      if (Object.keys(props).length) paint.setLayer(l, props, name);
      progress?.((i + 1) / layers.length);
    }
    paint.setDocData(MODE_KEY, mode, name);
  });
  paint.view.redraw();
}

export async function toGrayscale(paint) {
  if (modeOf(paint) === 'gray') { paint.toast('The picture is grayscale already.'); return; }
  await paint.job('Grayscale', ({ signal, progress }) => convertAll(paint, 'Grayscale', { mode: 'gray' }, data => toGray(data), (r, g, b) => { const v = grayOf(r, g, b); return [v, v, v]; }, { signal, progress }));
  paint.toast('The picture is grayscale now. Image > Mode > RGB colour lets you paint in colour again.');
}

/* ---------- indexed colour ---------- */
export const PALETTES = [['from picture', 'Optimum palette'], ['web-safe', 'Web-safe (216)'], ['16 colours', '16 colours'], ['8 colours', '8 colours'], ['4 greys', '4 grays'], ['black and white', 'Black and white']];
export const DITHERS = [['none', 'None'], ['floyd-steinberg', 'Floyd–Steinberg (normal)'], ['atkinson', 'Atkinson (less colour bleeding)'], ['bayer 8x8', 'Positioned (ordered)'], ['blue noise', 'Blue noise']];
// The palette for the picture and the conversion of RGBA data to it (the shared quantiser and dithering engine of the
// effects library: fx/pack-geometry-quantize.mjs)
export async function indexedPalette(img, { palette = 'from picture', colours = 256 } = {}, opts) {
  const q = await import('../../fx/pack-geometry-quantize.mjs?v=285449aa');
  return q.makePalette(palette, img, colours, opts);
}
export async function ditherTo(data, w, h, pal, method, opts) { const q = await import('../../fx/pack-geometry-quantize.mjs?v=285449aa'); return q.ditherPixels(data, w, h, pal, method, opts); }

async function toIndexed(paint) {
  const st = paint.settings;
  const values = { palette: st.get('palette', 'from picture'), colours: st.get('colours', 256), dither: st.get('dither', 'floyd-steinberg') };
  const params = [
    { key: 'palette', label: 'Palette', type: 'choice', choices: PALETTES, default: 'from picture' },
    { key: 'colours', label: 'Number of colours', type: 'int', min: 2, max: 256, default: 256 },
    { key: 'dither', label: 'Dithering', type: 'choice', choices: DITHERS, default: 'floyd-steinberg' },
  ];
  const ui = paint.ui, box = ui.paramControls(params, values, () => { count.style.display = values.palette === 'from picture' ? '' : 'none'; });
  const count = box.children[1]; count.style.display = values.palette === 'from picture' ? '' : 'none';
  const body = ui.h('div', {}, box, ui.hint('The optimum palette is made from the colours of the picture. Every layer gets the same palette; saving as PNG or GIF then writes a palette picture.'));
  const r = await paint.dialog('Indexed colour', { body, buttons: [['Convert', 'ok', { primary: true }], ['Cancel', 'cancel']] }).result;
  if (r !== 'ok') return;
  st.set('palette', values.palette); st.set('colours', values.colours); st.set('dither', values.dither);
  await paint.job('Indexed colour', async ({ signal, progress }) => {
    const img = paint.composite();
    const pal = await indexedPalette(img, values, { signal });
    const q = await import('../../fx/pack-geometry-quantize.mjs?v=285449aa'), nn = q.makeNearest(pal.colors);
    const colourFn = (r, g, b) => pal.colors[nn(r, g, b)];
    await convertAll(paint, 'Indexed colour', { mode: 'indexed', palette: pal.colors.map(c => c.slice(0, 3)), dither: values.dither, kind: values.palette },
      async (data, l) => { data.set(await ditherTo(data, l.width, l.height, pal, values.dither, { signal })); }, colourFn, { signal, progress });
  });
  paint.toast('The picture now uses ' + (paint.docData(MODE_KEY)?.palette?.length || 0) + ' colours.');
}

/* ---------- Lab and CMYK: the mode, and the proof ---------- */
const view = new WeakMap(); // per picture: { proof, gamut, setup: { kind: 'cmyk' | 'lab', name, icc, intent, bpc } } (not undone)
export const viewState = doc => { let v = view.get(doc); if (!v) view.set(doc, v = { proof: false, gamut: false, setup: null }); return v; };
let proofLoaded = false;
const proofModule = () => import('./proof.mjs?v=3d7f29fc').then(m => { proofLoaded = true; return m; });

async function setLab(paint) {
  await paint.step('Lab colour', async () => paint.setDocData(MODE_KEY, { mode: 'lab' }, 'Lab colour'));
  const v = viewState(paint.doc); v.setup = { kind: 'lab' }; v.proof = true;
  (await proofModule()).refresh(paint);
  paint.toast('Lab colour: View > Proof colours shows the picture as 8-bit Lab. Files are saved in RGB.');
}
async function setCmyk(paint) {
  const s = await (await proofModule()).cmykDialog(paint, 'CMYK colour', paint.docData(MODE_KEY)?.cmyk || viewState(paint.doc).setup);
  if (!s) return;
  await paint.step('CMYK colour', async () => paint.setDocData(MODE_KEY, { mode: 'cmyk', cmyk: s }, 'CMYK colour'));
  const v = viewState(paint.doc); v.setup = { kind: 'cmyk', ...s }; v.proof = true;
  (await proofModule()).refresh(paint);
  paint.toast('CMYK colour (' + s.name + '): the picture shows how it prints. Save as TIFF or PSD to get a CMYK file.');
}
async function setRgb(paint) {
  if (modeOf(paint) === 'rgb') return;
  await paint.step('RGB colour', async () => paint.setDocData(MODE_KEY, { mode: 'rgb' }, 'RGB colour'));
  const v = viewState(paint.doc); if (v.proof) { v.proof = false; (await proofModule()).refresh(paint); }
}

/* ---------- Image properties: mode, bit depth, profile ---------- */
export function describe(paint) {
  const m = paint.docData(MODE_KEY) || { mode: 'rgb' }, src = paint.docData(SOURCE_KEY) || null, lines = [];
  let mode = NAMES[m.mode] || NAMES.rgb;
  if (m.mode === 'indexed' && m.palette) mode += ' (' + m.palette.length + ' colours)';
  if (m.mode === 'cmyk' && m.cmyk?.name) mode += ' (' + m.cmyk.name + ')';
  lines.push('Colour mode: ' + mode + ' · Paint edits in 8 bits per channel, sRGB');
  if (src) {
    const bits = src.float ? '32-bit float' : (src.bits || 8) + '-bit';
    let file = 'File: ' + bits + ' ' + ({ gray: 'gray', cmyk: 'CMYK', lab: 'Lab', indexed: 'palette', rgb: 'RGB' }[src.space] || 'RGB');
    if (src.profile) file += ' · profile: ' + src.profile;
    lines.push(file);
    if (src.float) lines.push('32-bit float file: shown in 8 bits with the toning chosen when it was opened.');
    else if (src.bits === 16) lines.push('16-bit file: ' + (src.layered16 ? 'its layers are shown and edited in 8 bits.'
      : src.deepLost ? 'shown in 8 bits; it is very big, so only its 8-bit colours are kept.'
        : 'shown in 8 bits with fine dithering. Save as PNG or TIFF writes its 16 bits again where nothing changed.'));
  }
  return lines;
}
function addToProperties(paint) {
  const host = paint.app.dialog, dlg = host?.querySelector?.('dialog.pt-dlg[aria-label="Image properties"]');
  const body = dlg?.querySelector('.pt-dlg-body > div');
  if (!body || body.querySelector('.pt-colour-info')) return false;
  const info = paint.ui.h('div', { class: 'pt-colour-info' }, describe(paint).map(t => paint.ui.h('p', { class: 'pt-hint', textContent: t })));
  const first = body.firstElementChild;
  if (first) first.after(info); else body.prepend(info);
  return true;
}

export default {
  id: 'colour.modes',
  name: 'Colour modes',
  setup(paint) {
    const is = m => () => modeOf(paint) === m;
    const run = fn => () => fn(paint).catch(e => paint.fail(e));
    paint.addMenuItem({
      menu: 'Image', label: 'Mode', before: 'Image properties…', separator: 'after',
      sub: [
        { label: 'RGB colour', run: run(setRgb), checked: is('rgb') },
        { label: 'Grayscale', run: run(toGrayscale), checked: is('gray') },
        { label: 'Indexed colour…', run: run(toIndexed), checked: is('indexed') },
        { label: 'Lab colour', run: run(setLab), checked: is('lab') },
        { label: 'CMYK colour…', run: run(setCmyk), checked: is('cmyk') },
      ],
    });
    paint.addMenuItem({ menu: 'View', label: 'Proof colours', separator: 'before', run: () => proofModule().then(m => m.toggle(paint, 'proof')).catch(e => paint.fail(e)), checked: () => viewState(paint.doc).proof });
    paint.addMenuItem({ menu: 'View', label: 'Gamut warning', run: () => proofModule().then(m => m.toggle(paint, 'gamut')).catch(e => paint.fail(e)), checked: () => viewState(paint.doc).gamut });
    paint.addMenuItem({ menu: 'View', label: 'Proof setup…', run: () => proofModule().then(m => m.setupDialog(paint)).catch(e => paint.fail(e)) });
    paint.on('command', c => { if (/^image properties/i.test(c?.label || '')) setTimeout(() => addToProperties(paint), 0); });
    // the proof follows the picture: after changes, zoom and scroll (loaded only once a proof was turned on)
    const follow = () => { const v = viewState(paint.doc); if (proofLoaded || v.proof || v.gamut) proofModule().then(m => m.refresh(paint)).catch(() => {}); };
    paint.on('history', follow); paint.on('view', follow); paint.on('doc', follow);
  },
};
