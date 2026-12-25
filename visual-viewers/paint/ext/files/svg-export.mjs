// SVG export (checklist 189; SVG files already open through the browser). File > Save as > SVG picture asks how to save:
// - "Layers as separate pictures" (default): every layer is an Inkscape layer (<g inkscape:groupmode="layer">) with its name,
//   opacity, blend mode (mix-blend-mode), visibility (hidden layers are kept, hidden) and layer mask (an SVG luminance <mask>);
//   Paint's layer folders are nested layers. A layer's pixels are a PNG (exact, io/codec.mjs encodePng) at its place.
// - "One flat picture": the picture exactly as shown, one PNG.
// - "Keep text and shapes as vectors" (default on): text layers become <text>, shape layers <path>, drawn the way Paint draws them;
//   a layer whose look cannot be kept as a vector (a layer style, a clipping mask, a shape changed after drawing) stays pixels.
// - "Include paths" (on when there are pen paths): the paths in a 'Paths' layer, no fill and a thin line (as GIMP exports paths).
// Layer styles are drawn into the pixels the same way PSD and ORA saving does (App.docForSaving). The pieces are in svg-write.mjs.
let seq = 0;
const docRect = d => ({ x: 0, y: 0, w: d.width, h: d.height });
const union = (a, b) => { const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y); return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y }; };
const pathCount = paint => (paint.paths || []).filter(p => p?.points?.length > 1).length;

async function askOptions(paint) {
  const { h } = paint.ui, s = paint.settings, id = ++seq;
  const hasVec = paint.layers.some(l => l.text || l.shape), np = pathCount(paint), flat0 = s.get('layers', 'layers') === 'flat';
  const radio = (value, label, on) => { const i = h('input', { type: 'radio', name: 'svgx-layers-' + id, value, 'aria-label': label }); i.checked = !!on; return i; };
  const rLayers = radio('layers', 'Layers as separate pictures', !flat0), rFlat = radio('flat', 'One flat picture', flat0);
  const vec = h('input', { type: 'checkbox', 'aria-label': 'Keep text and shapes as vectors' }); vec.checked = s.get('vectors', true) !== false;
  const pth = h('input', { type: 'checkbox', 'aria-label': 'Include paths' }); pth.checked = s.get('paths', true) !== false;
  const row = (...k) => h('div', { class: 'pt-row' }, ...k), opt = (input, text) => h('label', { class: 'pt-check' }, input, h('span', { textContent: text }));
  const vecRow = row(opt(vec, 'Keep text and shapes as vectors')), hint = h('p', { class: 'pt-hint' });
  const sync = () => {
    vec.disabled = rFlat.checked; vecRow.style.opacity = rFlat.checked ? '0.55' : '';
    hint.textContent = rFlat.checked ? 'The picture exactly as shown, as one picture inside the SVG file.' : 'Inkscape and other drawing programs show each layer by its name. Hidden layers are kept, hidden.';
  };
  for (const r of [rLayers, rFlat]) r.addEventListener('change', sync);
  sync();
  const body = h('div', { class: 'pt-svgx' },
    h('div', { class: 'pt-sub', textContent: 'Layers' }),
    row(opt(rLayers, 'Layers as separate pictures')), row(opt(rFlat, 'One flat picture')),
    hasVec ? vecRow : null,
    np ? row(opt(pth, `Include paths (${np})`)) : null,
    hint);
  const r = await paint.dialog('Save as SVG', { body, buttons: [['Save', 'ok', { primary: true }], ['Cancel', 'cancel']] }).result;
  if (r !== 'ok') return null;
  const o = { mode: rFlat.checked ? 'flat' : 'layers', vectors: vec.checked, paths: np > 0 && pth.checked };
  s.set('layers', o.mode); if (hasVec) s.set('vectors', o.vectors); if (np) s.set('paths', pth.checked);
  return o;
}

// Does the vector still draw exactly the layer's pixels? (A shape or text moved, recoloured or transformed with tools that do not
// know about it would not.) Draws it again the way Paint did and compares; without a page (Node tests) the size check is enough.
async function sameAsPixels(l) {
  if (typeof document === 'undefined') return true;
  const T = await import('../../paint-tools.mjs?v=6ff4752f');
  let r; try { r = l.shape ? T.renderShape(l.shape) : T.renderText(l.text); } catch { return false; }
  const a = r.img.data, b = l.data;
  if (r.img.width !== l.width || r.img.height !== l.height || a.length !== b.length) return false;
  let bad = 0; const most = Math.max(2, Math.round(l.width * l.height * 0.003));
  for (let k = 0; k < a.length; k += 4) if (Math.abs(a[k] - b[k]) > 24 || Math.abs(a[k + 1] - b[k + 1]) > 24 || Math.abs(a[k + 2] - b[k + 2]) > 24 || Math.abs(a[k + 3] - b[k + 3]) > 24) { if (++bad > most) return false; }
  return true;
}

/** The SVG file of the picture: { blob, notes }. o: { mode: 'layers' | 'flat', vectors, paths, canvas, signal, progress }.
 *  deps (tests): encodePng(w, h, rgba), render(rect, layers) -> image, measure (a 2D-context-like text measurer), verify(layer),
 *  fonts (the fonts the page loaded itself, like document.fonts). */
export async function buildSvg(paint, { mode = 'layers', vectors = true, paths = true, canvas = null, signal = null, progress = null } = {}, deps = {}) {
  const S = await import('./svg-write.mjs?v=e38b923e'), T = await import('../../paint-tools.mjs?v=6ff4752f'), { hasAdvanced } = await import('../text/text-layout.mjs?v=fac0f6d8');
  const encodePng = deps.encodePng || (await import('../../io/codec.mjs?v=582f2b55')).encodePng;
  const app = paint.app, doc = paint.doc, notes = [], defs = [], body = [];
  const W = canvas ? canvas.width : doc.width, H = canvas ? canvas.height : doc.height;
  const title = String(paint.fileName || '').replace(/\.[^.]+$/, '');
  const stop = () => { if (signal?.aborted) throw paint.abortError(); };
  const render = deps.render || ((r, layers) => { const c = paint.renderCanvas(r, layers ? { layers } : undefined); try { const d = c.getContext('2d').getImageData(0, 0, c.width, c.height); return { width: d.width, height: d.height, data: d.data }; } finally { c.width = 0; } });
  const pngParts = async (img, x, y) => S.imageParts(x, y, img.width, img.height, await S.base64Parts(await encodePng(img.width, img.height, img.data)));
  // a layer-like picture cut to its non-transparent pixels: [img, x, y] or null when it is empty
  const trimmed = src => {
    const b = paint.contentBounds(src); if (!b) return null;
    if (b.x === src.x && b.y === src.y && b.w === src.width && b.h === src.height) return [src, src.x, src.y];
    return [paint.read(src, b), b.x, b.y];
  };
  const pictureOf = async src => { const t = trimmed(src); return t ? pngParts(...t) : []; };
  if (canvas) {
    const d = canvas.getContext('2d').getImageData(0, 0, W, H);
    body.push(...await pngParts({ width: W, height: H, data: d.data }, 0, 0));
  } else if (mode === 'flat') {
    body.push(...await pngParts(render(docRect(doc), null), 0, 0));
  } else {
    const live = paint.layers, hasStyles = l => !!app?.hasStyles?.(l), typeOf = l => l.ext?.type ? app?.ext?.layerType?.(l.ext.type) : null;
    const saved = live.some(hasStyles) ? await paint.docForSaving({ ext: 'svg' }) : null, pix = i => saved ? saved.layers[i] : live[i];
    const open = []; let gid = 0, lid = 0, mid = 0, keptAsPixels = 0, clipGroups = 0;
    const enter = path => {
      const st = S.folderSteps(open, path);
      for (let k = 0; k < st.close; k++) { open.pop(); body.push('</g>\n'); }
      for (const name of st.opens) { body.push(S.layerOpen({ id: 'group-' + (++gid), name }) + '\n'); open.push(name); }
    };
    const maskOf = async (l, src) => {
      const m = l.mask && l.mask.enabled !== false && l.mask.width > 0 && l.mask.height > 0 ? l.mask : null; if (!m) return null;
      const id = 'mask-' + (++mid), r = union({ x: m.x, y: m.y, w: m.width, h: m.height }, { x: src.x, y: src.y, w: src.width, h: src.height }), bg = m.background ?? 0;
      const gray = new Uint8ClampedArray(m.width * m.height * 4);
      for (let p = 0, o = 0; p < m.width * m.height; p++, o += 4) { const v = m.data[p]; gray[o] = gray[o + 1] = gray[o + 2] = v; gray[o + 3] = 255; }
      defs.push(`<mask id="${id}" maskUnits="userSpaceOnUse" x="${r.x}" y="${r.y}" width="${r.w}" height="${r.h}">`,
        bg ? `<rect x="${r.x}" y="${r.y}" width="${r.w}" height="${r.h}" fill="${S.colour([bg, bg, bg])}"/>` : '',
        ...await pngParts({ width: m.width, height: m.height, data: gray }, m.x, m.y), '</mask>\n');
      return id;
    };
    const vectorOf = async l => {
      if (l.shape) {
        if (l.shape.pattern) return null;                                   // a pattern fill (ext/shapes) stays pixels
        const b = T.shapeBounds(l.shape);
        if (Math.max(1, b.w) !== l.width || Math.max(1, b.h) !== l.height || !await (deps.verify || sameAsPixels)(l)) return null;
        return S.shapeElement(l.shape, { dx: l.x - b.x, dy: l.y - b.y });
      }
      if (hasAdvanced(l.text)) return null;                                 // outline, spacing, scale, path or warp (ext/text): pixels
      const ctx = deps.measure || document.createElement('canvas').getContext('2d'), lay = S.textLayout(l.text, ctx);
      if (lay.w !== l.width || lay.h !== l.height || !await (deps.verify || sameAsPixels)(l)) return null;
      if (visitFonts.has(String(l.text.font || '').replace(/^['"]|['"]$/g, ''))) fontNote = true;
      return S.textElements(l.text, lay, S.baselineDrop(ctx, l.text), { ox: l.x, oy: l.y });
    };
    // fonts this page loaded itself (a font file opened for this visit): an SVG file cannot take them along
    const visitFonts = new Set(); let fontNote = false;
    try { for (const f of (deps.fonts ?? globalThis.document?.fonts) || []) if (f?.family) visitFonts.add(String(f.family).replace(/^['"]|['"]$/g, '')); } catch { /* no font list */ }
    // Layers drawn by a feature (adjustment layers and the like) change what is below them, which SVG cannot say: they are merged
    // with everything below into one picture (hidden layers there are still kept, hidden).
    let top = -1; live.forEach((l, i) => { if (typeOf(l)) top = i; });
    while (top >= 0 && top + 1 < live.length && live[top + 1].clip) top++;
    if (top >= 0) {
      body.push(S.layerOpen({ id: 'layer-' + (++lid), name: 'Merged layers' }), ...await pictureOf({ ...render(docRect(doc), live.slice(0, top + 1)), x: 0, y: 0 }), '</g>\n');
      for (let i = 0; i <= top; i++) if (!live[i].visible && !typeOf(live[i])) { const l = live[i]; body.push(S.layerOpen({ id: 'layer-' + (++lid), name: l.name, visible: false }), ...await pictureOf(pix(i)), '</g>\n'); }
      notes.push('Adjustment layers and other special layers were merged with the layers below them.');
    }
    for (let i = top + 1; i < live.length; i++) {
      stop(); progress?.((i - top - 1) / Math.max(1, live.length - top - 1));
      const l = live[i]; enter(l.group || []);
      const unit = [i]; for (let j = i + 1; j < live.length && live[j].clip; j++) unit.push(j);
      if (unit.length > 1) { // a layer with layers clipped to it: one picture, drawn as Paint draws the group
        const objs = unit.map((k, n) => ({ ...pix(k), styles: null, ...(n === 0 ? { opacity: 1, blend: 'normal', visible: true } : {}) }));
        body.push(S.layerOpen({ id: 'layer-' + (++lid), name: l.name, opacity: l.opacity, blend: l.blend, visible: l.visible, locked: l.locked }), ...await pictureOf({ ...render(docRect(doc), objs), x: 0, y: 0 }), '</g>\n');
        clipGroups++; if (vectors) keptAsPixels += unit.filter(k => live[k].text || live[k].shape).length;
        i = unit[unit.length - 1]; continue;
      }
      const src = pix(i), styled = hasStyles(l);
      const vec = vectors && (l.text || l.shape) && !styled && !typeOf(l) ? await vectorOf(l) : null;
      if (vectors && (l.text || l.shape) && !vec) keptAsPixels++;
      const maskId = await maskOf(l, src);
      body.push(S.layerOpen({ id: 'layer-' + (++lid), name: l.name, opacity: (l.opacity ?? 1) * (styled ? 1 : (l.fill ?? 1)), blend: l.blend, visible: l.visible !== false, mask: maskId, locked: l.locked }));
      if (vec) body.push(vec); else body.push(...await pictureOf(src));
      body.push('</g>\n');
    }
    enter([]);
    if (clipGroups) notes.push('Layers clipped to the layer below were saved together with it as one picture.');
    if (keptAsPixels) notes.push(keptAsPixels === 1 ? 'One text or shape layer was saved as pixels so that it keeps its look.' : `${keptAsPixels} text or shape layers were saved as pixels so that they keep their look.`);
    if (fontNote) notes.push('Some text uses a font opened from a file, which shows as another font where that font is not installed.');
  }
  if (paths && !canvas) body.push(S.pathsGroup(paint.paths));
  progress?.(1);
  const parts = [S.SVG_HEAD(W, H, title)];
  if (defs.length) parts.push('<defs>\n', ...defs, '</defs>\n');
  parts.push(...body, '</svg>\n');
  return { blob: new Blob(parts, { type: 'image/svg+xml' }), notes };
}

async function saveSvg(paint, { canvas = null } = {}) {
  const o = canvas ? { mode: 'flat', vectors: false, paths: false } : await askOptions(paint);
  if (!o) return null;
  return paint.job('Saving the SVG file…', ({ signal, progress }) => buildSvg(paint, { ...o, canvas, signal, progress }));
}

export default {
  id: 'files.svg-export',
  name: 'SVG export',
  setup(paint) {
    // not marked layered: Paint itself opens an SVG file as one flat picture, so Save as must not promise "go on editing later"
    paint.addFormat({ id: 'files.svg-save', name: 'SVG picture', ext: ['svg'], mime: 'image/svg+xml', save: (p, o) => saveSvg(p, o || {}) });
  },
};
