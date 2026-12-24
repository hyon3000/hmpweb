// SVG export (checklist 189): the file is well-formed XML (checked by a strict little parser: one root, matched tags, quoted
// attributes, entities, declared namespace prefixes, unique ids); every layer is an Inkscape layer with its name, opacity, blend
// mode, visibility and mask; folders nest; pictures are exact PNGs (decoded here by an independent reader) cut to their
// content; shape and text layers become <path> and <text>; pen paths go in a 'Paths' layer; layer styles, clipping masks,
// adjustment layers, pattern fills and advanced text fall back to pixels with a note; flat and Copy-to-file pictures; the
// Save as SVG window (choices remembered, Cancel saves nothing).
import zlib from 'node:zlib';
import svgExport, { buildSvg } from '../svg-export.mjs?v=0';
import { esc, num, colour, paintAttr, pathData, shapeElement, textLayout, textElements, pathsGroup, layerOpen, blendCss, base64Parts, folderSteps } from '../svg-write.mjs?v=0';
import { shapeBounds } from '../../../paint-tools.mjs?v=0';
import { headlessApp, apiOf, image } from '../../colour/test/kit.mjs?v=0';

/* ---------- a strict little XML reader ---------- */
const ENT = '(?:amp|lt|gt|quot|apos|#\\d+|#x[0-9a-fA-F]+);';
const BAD_TEXT = new RegExp('<|&(?!' + ENT + ')');
const unesc = v => v.replace(new RegExp('&(' + ENT.slice(3, -2) + ');', 'g'), (m, e) => ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" })[e] ?? String.fromCodePoint(e[1] === 'x' ? parseInt(e.slice(2), 16) : +e.slice(1)));
export function parseXml(s) {
  const doc = { name: '#doc', attrs: {}, children: [] }, stack = [doc], NAME = /[A-Za-z_][\w.:-]*/y, ATTR = /\s+([A-Za-z_][\w.:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/y;
  let i = s.startsWith('<?xml') ? s.indexOf('?>') + 2 : 0;
  while (i < s.length) {
    if (s[i] !== '<') {
      const e = s.indexOf('<', i), text = s.slice(i, e < 0 ? s.length : e);
      if (BAD_TEXT.test(text)) throw new Error('a bare < or & in text');
      if (stack.length === 1 && text.trim()) throw new Error('text outside the root element');
      stack.at(-1).children.push({ text: unesc(text) }); i = e < 0 ? s.length : e; continue;
    }
    if (s.startsWith('<!--', i)) { const e = s.indexOf('-->', i); if (e < 0) throw new Error('open comment'); i = e + 3; continue; }
    if (s[i + 1] === '/') {
      NAME.lastIndex = i + 2; const m = NAME.exec(s); if (!m) throw new Error('bad closing tag');
      const top = stack.pop(); if (top.name !== m[0]) throw new Error(`</${m[0]}> closes <${top.name}>`);
      i = s.indexOf('>', NAME.lastIndex) + 1; if (s.slice(NAME.lastIndex, i - 1).trim()) throw new Error('junk in a closing tag'); continue;
    }
    NAME.lastIndex = i + 1; const m = NAME.exec(s); if (!m) throw new Error('bad tag at ' + i);
    const el = { name: m[0], attrs: {}, children: [], parent: stack.at(-1) }; i = NAME.lastIndex;
    for (;;) {
      ATTR.lastIndex = i; const a = ATTR.exec(s);
      if (a) { const v = a[2] ?? a[3]; if (a[1] in el.attrs) throw new Error('attribute twice: ' + a[1]); if (/</.test(v) || BAD_TEXT.test(v)) throw new Error('a bare < or & in ' + a[1]); el.attrs[a[1]] = unesc(v); i = ATTR.lastIndex; continue; }
      while (/\s/.test(s[i])) i++;
      if (s.startsWith('/>', i)) { i += 2; el.parent.children.push(el); break; }
      if (s[i] === '>') { i++; el.parent.children.push(el); stack.push(el); break; }
      throw new Error(`bad attribute in <${el.name}> at ${i}`);
    }
  }
  if (stack.length !== 1) throw new Error(`<${stack.at(-1).name}> is never closed`);
  const roots = doc.children.filter(c => c.name); if (roots.length !== 1) throw new Error('not exactly one root element');
  const ids = new Set();
  (function check(el, ns) {
    const mine = new Set(ns); for (const k in el.attrs) if (k.startsWith('xmlns:')) mine.add(k.slice(6));
    for (const n of [el.name, ...Object.keys(el.attrs)]) { const p = n.includes(':') ? n.split(':')[0] : null; if (p && p !== 'xmlns' && p !== 'xml' && !mine.has(p)) throw new Error('undeclared prefix ' + p); }
    if (el.attrs.id) { if (ids.has(el.attrs.id)) throw new Error('id twice: ' + el.attrs.id); ids.add(el.attrs.id); }
    for (const c of el.children) if (c.name) check(c, mine);
  })(roots[0], new Set());
  return roots[0];
}
const all = (el, pred, out = []) => { for (const c of el.children || []) if (c.name) { if (pred(c)) out.push(c); all(c, pred, out); } return out; };
const textOf = el => el.children.map(c => c.text ?? textOf(c)).join('');
const layerG = (root, label) => all(root, e => e.name === 'g' && e.attrs['inkscape:label'] === label)[0];
const kids = (el, name) => el.children.filter(c => c.name === name);
// a piece of SVG inside an element that declares the namespaces the whole file declares
const frag = s => parseXml(`<x xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" xmlns:sodipodi="http://sodipodi.sourceforge.net/DTD/sodipodi-0.dtd" xmlns:xlink="http://www.w3.org/1999/xlink">${s}</x>`).children.find(c => c.name);

/* ---------- an independent PNG reader (8-bit, every filter) ---------- */
export function readPng(bytes) {
  const b = Buffer.from(bytes), idat = [];
  let p = 8, w = 0, h = 0, ct = 0;
  while (p < b.length) {
    const len = b.readUInt32BE(p), type = b.toString('latin1', p + 4, p + 8), d = b.subarray(p + 8, p + 8 + len);
    if (type === 'IHDR') { w = d.readUInt32BE(0); h = d.readUInt32BE(4); ct = d[9]; if (d[8] !== 8 || d[12]) throw new Error('only 8-bit, not interlaced'); }
    if (type === 'IDAT') idat.push(d);
    p += 12 + len;
  }
  const ch = { 0: 1, 2: 3, 4: 2, 6: 4 }[ct], raw = zlib.inflateSync(Buffer.concat(idat)), stride = w * ch, out = new Uint8ClampedArray(w * h * 4);
  let prev = new Uint8Array(stride);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)], row = Uint8Array.from(raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)));
    for (let i = 0; i < stride; i++) {
      const a = i >= ch ? row[i - ch] : 0, up = prev[i], c = i >= ch ? prev[i - ch] : 0, q = a + up - c, pa = Math.abs(q - a), pb = Math.abs(q - up), pc = Math.abs(q - c);
      row[i] = (row[i] + [0, a, up, (a + up) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? up : c][f]) & 255;
    }
    for (let x = 0; x < w; x++) {
      const s = x * ch, o = (y * w + x) * 4;
      if (ch >= 3) { out[o] = row[s]; out[o + 1] = row[s + 1]; out[o + 2] = row[s + 2]; out[o + 3] = ch === 4 ? row[s + 3] : 255; }
      else { out[o] = out[o + 1] = out[o + 2] = row[s]; out[o + 3] = ch === 2 ? row[s + 1] : 255; }
    }
    prev = row;
  }
  return { width: w, height: h, data: out };
}
const pngOf = img => readPng(Buffer.from(img.attrs['xlink:href'].replace(/^data:image\/png;base64,/, ''), 'base64'));
const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
// text measured as in a monospace font: 0.6 em a letter; the alphabetic baseline 0.8 em under the top of the em box
const measure = () => ({ font: '10px serif', textBaseline: 'alphabetic', measureText(s) { const size = +/([\d.]+)px/.exec(this.font)[1]; return { width: s.length * size * 0.6, actualBoundingBoxAscent: this.textBaseline === 'top' ? -0.1 * size : 0.7 * size }; } });
const fakeCanvas = img => ({ width: img.width, height: img.height, getContext: () => ({ getImageData: (x, y, w, h) => ({ width: w, height: h, data: img.data.slice(0, w * h * 4) }) }) });

export default async function (t) {
  /* ---------- pieces ---------- */
  t.eq(esc('a<b & "c" \'d\'>'), 'a&lt;b &amp; &quot;c&quot; &apos;d&apos;&gt;', 'escaping: the five XML characters');
  t.eq(esc('x\u0001y\u000bz\ud800'), 'xyz\ufffd', 'escaping: characters XML does not allow are left out, a lone surrogate is mended');
  t.eq([num(1 / 3), num(-0.0001), num(2), num('x')], ['0.333', '0', '2', '0'], 'numbers: short, no -0');
  t.eq([colour([255, 0, 16]), paintAttr('fill', [1, 2, 3, 255]), paintAttr('stroke', [255, 255, 255, 128])], ['#ff0010', 'fill="#010203"', 'stroke="#ffffff" stroke-opacity="0.502"'], 'colours with their opacity');
  t.eq(pathData([['M', 1, 2], ['C', 1, 2, 3, 4, 5.5, 6], ['Z']]), 'M 1 2 C 1 2 3 4 5.5 6 Z', 'path data');
  const rect = { id: 'rect', x0: 10, y0: 10, x1: 30, y1: 20, width: 2, stroke: [255, 0, 0, 255], fill: [0, 0, 255, 128], dash: 'dash', angle: 30, radius: 0 };
  let el = parseXml(shapeElement(rect, { dx: 3, dy: -1 }));
  t.ok(el.name === 'path' && el.attrs.fill === '#0000ff' && el.attrs['fill-opacity'] === '0.502' && el.attrs.stroke === '#ff0000' && el.attrs['stroke-width'] === '2', 'shape: fill and outline');
  t.ok(el.attrs['stroke-dasharray'] === '6 4' && el.attrs['stroke-linejoin'] === 'round' && el.attrs['stroke-linecap'] === 'round', 'shape: dashes and round joins as Paint draws');
  t.eq(el.attrs.transform, 'translate(3 -1) rotate(30 20 15)', 'shape: moved, and turned about its centre');
  el = parseXml(shapeElement({ id: 'line', p: [[0, 0], [10, 5]], width: 3, stroke: [0, 0, 0, 255], fill: [9, 9, 9, 255], dash: 'dot' }));
  t.ok(el.attrs.fill === 'none' && el.attrs['stroke-dasharray'] === '0.1 6' && !el.attrs.transform && el.attrs.d === 'M 0 0 L 10 5', 'a line: never filled, dotted');
  el = parseXml(shapeElement({ id: 'polygon', p: [[0, 0], [10, 0], [5, 8]], closed: true, width: 0, stroke: [0, 0, 0, 255], fill: [1, 2, 3, 255] }));
  t.ok(el.attrs.fill === '#010203' && !el.attrs.stroke && /Z$/.test(el.attrs.d), 'a closed polygon without outline: filled only');
  const tx = { content: 'Hi <&>\nsecond line', x: 0, y: 0, w: 0, h: 0, font: 'Comic Sans MS', size: 10, bold: true, italic: true, underline: true, strike: true, align: 'center', color: [0, 128, 0, 255], bg: [255, 255, 0, 255], opaque: true };
  const lay = textLayout(tx, measure());
  t.eq([lay.w, lay.h, lay.lh, lay.lines.length], [Math.ceil(11 * 6 + 2), 26, 13, 2], 'text: the box as Paint makes it (widest line + 2, 1.25 line height)');
  el = parseXml('<g>' + textElements(tx, lay, 8, { ox: 5, oy: 7 }) + '</g>');
  const texts = kids(el, 'text'), rects = kids(el, 'rect');
  t.eq(texts.map(textOf), ['Hi <&>', 'second line'], 'text: one <text> a line, characters kept');
  t.ok(texts.every(x => x.attrs['text-anchor'] === 'middle' && x.attrs.x === num(5 + lay.w / 2) && x.attrs['font-family'] === "'Comic Sans MS'" && x.attrs['font-weight'] === 'bold' && x.attrs['font-style'] === 'italic' && x.attrs.fill === '#008000' && x.attrs['xml:space'] === 'preserve'), 'text: centred, font, bold, italic, colour, spaces kept');
  t.eq(texts.map(x => x.attrs.y), [num(7 + 1.5 + 8), num(7 + 13 + 1.5 + 8)], 'text: each baseline where Paint draws the line');
  t.ok(rects.length === 5 && rects[0].attrs.fill === '#ffff00' && rects[0].attrs.width === String(lay.w), 'text: the box background, then underline and strike-through for each line');
  el = frag(pathsGroup([{ name: 'My path', points: [{ x: 1, y: 1, hx: 2, hy: 0 }, { x: 10, y: 5, hx: 0, hy: 0 }], closed: false }, { name: 'dot', points: [{ x: 0, y: 0, hx: 0, hy: 0 }] }]));
  t.ok(el.attrs['inkscape:label'] === 'Paths' && el.attrs.fill === 'none' && el.attrs.stroke === '#000000' && kids(el, 'path').length === 1 && kids(el, 'path')[0].attrs.d === 'M 1 1 C 3 1 10 5 10 5', 'paths: a Paths layer, no fill, a thin line; a single point is left out');
  t.eq(pathsGroup([]), '', 'no paths: nothing');
  el = frag(layerOpen({ id: 'l1', name: 'A & B', opacity: 0.25, blend: 'lighter', visible: false, mask: 'mask-1', locked: true }).replace(/>$/, '/>'));
  t.ok(el.attrs['inkscape:label'] === 'A & B' && el.attrs.opacity === '0.25' && el.attrs.style === 'display:none;mix-blend-mode:plus-lighter' && el.attrs.mask === 'url(#mask-1)' && el.attrs['sodipodi:insensitive'] === 'true', 'a layer: name, opacity, hidden, blend, mask, locked');
  t.eq([blendCss('multiply'), blendCss('normal'), blendCss('dissolve')], ['multiply', null, null], 'blend modes: CSS names only');
  t.eq(folderSteps(['A', 'B'], ['A', 'C', 'D']), { close: 1, opens: ['C', 'D'] }, 'folders: close B, open C and D');
  const bytes = Uint8Array.from({ length: 20 }, (_, i) => i * 13), parts = await base64Parts(bytes, 6);
  t.ok(parts.length === 4 && same(Buffer.from(parts.join(''), 'base64'), bytes), 'base64 in pieces that join into the same bytes');

  /* ---------- a picture with every kind of layer ---------- */
  const adjust = { id: 'test.adjust-type', name: 'test', setup(p) { p.addLayerType({ type: 'test.adjust', pixels: false, draw() {} }); } };
  const app = headlessApp([svgExport, adjust], { w: 40, h: 30 }), api = apiOf(app, 'files.svg-export'), doc = app.doc;
  const L = (name, w, h, x, y, fn, o = {}) => Object.assign(api.createLayer(w, h, { name, x, y, data: image(w, h, fn).data }), o);
  const shapeB = shapeBounds(rect), shapeL = L('Shape', shapeB.w, shapeB.h, shapeB.x + 2, shapeB.y, () => [0, 0, 255, 128], { shape: structuredClone(rect) });
  const textL = L('Text', lay.w, lay.h, 3, 2, () => [0, 128, 0, 255], { text: { ...tx, x: 3, y: 2 } });
  const maskData = Uint8Array.from({ length: 12 }, (_, i) => i * 20);
  doc.layers = [
    L('Background', 40, 30, 0, 0, () => [255, 255, 255, 255]),
    L('Photo', 10, 8, 5, 4, (x, y) => x < 2 || y > 5 ? [0, 0, 0, 0] : [x * 25, y * 30, 99, 200], { opacity: 0.5, blend: 'multiply', group: ['Folder A'] }),
    L('Hidden', 6, 6, 20, 20, () => [1, 2, 3, 255], { visible: false, group: ['Folder A', 'Inner'] }),
    L('Masked', 12, 10, 2, 2, () => [200, 100, 50, 255], { mask: { x: 4, y: 4, width: 4, height: 3, data: maskData, background: 255, enabled: true }, fill: 0.5, opacity: 0.8 }),
    shapeL, textL,
    L('Pattern shape', shapeB.w, shapeB.h, shapeB.x, shapeB.y, () => [9, 9, 9, 255], { shape: { ...structuredClone(rect), pattern: { id: 'checker', scale: 100, ox: 0, oy: 0, fg: [0, 0, 0, 255], bg: [255, 255, 255, 255] } } }),
    L('Locked', 4, 4, 0, 0, () => [5, 5, 5, 255], { locked: true }),
    L('Base', 8, 8, 30, 20, () => [0, 200, 0, 255]),
    L('Clipped', 8, 8, 32, 22, () => [200, 0, 0, 255], { clip: true }),
  ];
  app.paths = [{ name: 'Path 1', points: [{ x: 1, y: 1, hx: 2, hy: 0 }, { x: 10, y: 5, hx: 0, hy: 0 }], closed: false }];
  const deps = { measure: measure(), verify: () => true, fonts: [{ family: '"Comic Sans MS"' }], render: (r, layers) => api.composite(r, { layers: layers || doc.layers }) };
  let res = await buildSvg(api, {}, deps), svg = await res.blob.text(), root = parseXml(svg);
  t.ok(res.blob.type === 'image/svg+xml' && root.name === 'svg', 'layers: well-formed SVG');
  t.ok(root.attrs.width === '40' && root.attrs.height === '30' && root.attrs.viewBox === '0 0 40 30' && root.attrs.xmlns === 'http://www.w3.org/2000/svg', 'layers: size and viewBox in pixels');
  t.eq(textOf(kids(root, 'title')[0]), 'Untitled', 'layers: the title is the file name');
  const top = kids(root, 'g').map(g => g.attrs['inkscape:label']);
  t.eq(top, ['Background', 'Folder A', 'Masked', 'Shape', 'Text', 'Pattern shape', 'Locked', 'Base', 'Paths'], 'layers: every layer and folder in order, clipped layers inside their base');
  const folder = layerG(root, 'Folder A'), inner = layerG(root, 'Inner');
  t.ok(kids(folder, 'g').map(g => g.attrs['inkscape:label']).join() === 'Photo,Inner' && kids(inner, 'g')[0].attrs['inkscape:label'] === 'Hidden', 'layers: folders nest as in Paint');
  t.eq(all(root, e => e.attrs['inkscape:groupmode'] === 'layer').length, 12, 'layers: Inkscape layers (9 for the layers, 2 for the folders, 1 for the paths)');
  const photo = layerG(root, 'Photo'), pimg = kids(photo, 'image')[0];
  t.ok(photo.attrs.opacity === '0.5' && photo.attrs.style === 'mix-blend-mode:multiply', 'Photo: opacity and blend mode');
  t.ok(pimg.attrs.x === '7' && pimg.attrs.y === '4' && pimg.attrs.width === '8' && pimg.attrs.height === '6', 'Photo: the picture cut to its pixels, in place');
  t.ok(same(pngOf(pimg).data, api.read(doc.layers[1], { x: 7, y: 4, w: 8, h: 6 }).data), 'Photo: exactly its pixels');
  const hid = layerG(root, 'Hidden');
  t.ok(hid.attrs.style === 'display:none' && kids(hid, 'image').length === 1, 'Hidden: kept, hidden');
  const masked = layerG(root, 'Masked'), maskEl = all(root, e => e.name === 'mask')[0];
  t.ok(masked.attrs.mask === 'url(#' + maskEl.attrs.id + ')' && masked.attrs.opacity === '0.4', 'Masked: its mask, opacity times fill');
  t.ok(maskEl.attrs.maskUnits === 'userSpaceOnUse' && maskEl.attrs.x === '2' && maskEl.attrs.width === '12' && kids(maskEl, 'rect')[0]?.attrs.fill === '#ffffff', 'mask: the whole layer, white outside the mask box');
  const mimg = kids(maskEl, 'image')[0], mpix = pngOf(mimg);
  t.ok(mimg.attrs.x === '4' && mimg.attrs.y === '4' && mpix.width === 4 && mpix.height === 3 && [...maskData].every((v, i) => mpix.data[i * 4] === v && mpix.data[i * 4 + 1] === v && mpix.data[i * 4 + 3] === 255), 'mask: the mask values as an opaque grey picture at the mask box');
  const shapeG = layerG(root, 'Shape'), sp = kids(shapeG, 'path')[0];
  t.ok(sp && !kids(shapeG, 'image').length && sp.attrs.transform === 'translate(2 0) rotate(30 20 15)', 'Shape: a vector path (moved with its layer)');
  const textG = layerG(root, 'Text');
  t.ok(kids(textG, 'text').length === 2 && textOf(kids(textG, 'text')[0]) === 'Hi <&>' && kids(textG, 'text')[0].attrs.x === num(3 + lay.w / 2), 'Text: vector text in its box');
  t.ok(kids(layerG(root, 'Pattern shape'), 'image').length === 1, 'a pattern-filled shape: pixels');
  t.eq(layerG(root, 'Locked').attrs['sodipodi:insensitive'], 'true', 'a locked layer stays locked in Inkscape');
  const base = layerG(root, 'Base');
  t.ok(kids(base, 'image').length === 1 && !layerG(root, 'Clipped'), 'a clipped layer: one picture with its base');
  t.eq(kids(layerG(root, 'Paths'), 'path').length, 1, 'the pen path');
  t.ok(res.notes.some(n => /clipped/.test(n)) && res.notes.some(n => /One text or shape layer was saved as pixels/.test(n)) && res.notes.some(n => /font opened from a file/.test(n)), 'notes: clipping, the pattern shape as pixels, the font from a file');
  // a shape whose pixels were changed after it was drawn (verify says no): pixels
  res = await buildSvg(api, {}, { ...deps, verify: l => !l.shape });
  root = parseXml(await res.blob.text());
  t.ok(kids(layerG(root, 'Shape'), 'image').length === 1 && res.notes.some(n => /2 text or shape layers/.test(n)), 'a changed shape layer: pixels, counted in the note');
  // without vectors and without paths
  res = await buildSvg(api, { vectors: false, paths: false }, deps); root = parseXml(await res.blob.text());
  t.ok(!all(root, e => e.name === 'text' || e.name === 'path').length && kids(layerG(root, 'Text'), 'image').length === 1 && !layerG(root, 'Paths'), 'vectors off: text and shapes as pixels; paths off: no Paths layer');
  t.ok(!res.notes.some(n => /text or shape/.test(n)), 'vectors off: no note about them');
  // one flat picture
  res = await buildSvg(api, { mode: 'flat', paths: false }, deps); root = parseXml(await res.blob.text());
  const flat = all(root, e => e.name === 'image');
  t.ok(flat.length === 1 && !all(root, e => e.name === 'g').length && same(pngOf(flat[0]).data, api.composite({ x: 0, y: 0, w: 40, h: 30 }).data), 'flat: one picture, exactly the picture as shown');
  // Copy the selection to a file
  const selImg = image(7, 5, (x, y) => [x * 30, y * 40, 5, 255]);
  res = await buildSvg(api, { canvas: fakeCanvas(selImg) }, deps); root = parseXml(await res.blob.text());
  t.ok(root.attrs.width === '7' && root.attrs.height === '5' && all(root, e => e.name === 'image').length === 1 && same(pngOf(all(root, e => e.name === 'image')[0]).data, selImg.data) && !layerG(root, 'Paths'), 'Copy to file: the selection, its own size, no paths');
  // layer styles: drawn into the pixels (as for PSD), opacity without fill, styled text as pixels
  const st = doc.layers[3]; st.styles = [{ on: true, id: 'drop-shadow', params: {} }]; textL.styles = [{ on: true, id: 'stroke', params: {} }];
  const big = image(14, 12, () => [7, 7, 7, 255]);
  app.docForSaving = async () => ({ width: 40, height: 30, resolution: 96, layers: doc.layers.map(l => l === st ? { ...l, x: 1, y: 1, width: 14, height: 12, data: big.data } : { ...l }) });
  res = await buildSvg(api, {}, deps); root = parseXml(await res.blob.text());
  const stImg = kids(layerG(root, 'Masked'), 'image')[0];
  t.ok(stImg.attrs.x === '1' && stImg.attrs.width === '14' && same(pngOf(stImg).data, big.data) && layerG(root, 'Masked').attrs.opacity === '0.8', 'a styled layer: its style drawn in, opacity without fill');
  t.ok(kids(layerG(root, 'Text'), 'image').length === 1, 'a styled text layer: pixels');
  st.styles = null; textL.styles = null; delete app.docForSaving;
  // an adjustment layer: merged with the layers under it
  doc.layers.splice(4, 0, L('Adjust', 1, 1, 0, 0, () => [0, 0, 0, 0], { ext: { type: 'test.adjust' } }));
  res = await buildSvg(api, { paths: false }, deps); root = parseXml(await res.blob.text());
  const tops = kids(root, 'g').map(g => g.attrs['inkscape:label']);
  t.eq(tops.slice(0, 3), ['Merged layers', 'Hidden', 'Shape'], 'an adjustment layer: everything up to it in one picture, the hidden layer kept hidden');
  t.ok(same(pngOf(kids(layerG(root, 'Merged layers'), 'image')[0]).data, api.read({ ...api.composite({ x: 0, y: 0, w: 40, h: 30 }, { layers: doc.layers.slice(0, 5) }), x: 0, y: 0 }, { x: 0, y: 0, w: 40, h: 30 }).data), 'an adjustment layer: the merged picture as shown');
  t.ok(res.notes.some(n => /special layers were merged/.test(n)), 'an adjustment layer: a note');
  doc.layers.splice(4, 1);

  /* ---------- the feature: Save as SVG ---------- */
  const fmt = app.ext.format('svg', 'save');
  t.ok(fmt && fmt.spec.id === 'files.svg-save' && fmt.spec.name === 'SVG picture' && fmt.spec.mime === 'image/svg+xml' && !fmt.spec.layered, 'Save as offers "SVG picture"');
  const walk = (e, out = []) => { if (e && e.nodeType === 1) { out.push(e); for (const k of e.children) walk(k, out); } return out; };
  let title = null, labels = null;
  api.renderCanvas = (r, { layers } = {}) => fakeCanvas(api.composite(r, { layers }));
  for (const l of doc.layers) { delete l.text; delete l.shape; }
  api.dialog = (tt, { body }) => {
    title = tt; const els = walk(body); labels = els.map(e => e.attrs?.['aria-label']).filter(Boolean);
    els.find(e => e.attrs?.['aria-label'] === 'Layers as separate pictures').checked = false; els.find(e => e.attrs?.['aria-label'] === 'One flat picture').checked = true;
    return { dlg: null, close() {}, result: Promise.resolve('ok') };
  };
  res = await fmt.save({}); root = parseXml(await res.blob.text());
  t.eq(title, 'Save as SVG', 'the options window is "Save as SVG"');
  t.eq(labels, ['Layers as separate pictures', 'One flat picture', 'Include paths'], 'the window: layers or flat, paths (no vector choice without text or shape layers)');
  t.ok(kids(root, 'image').length === 1 && kids(root, 'g').map(g => g.attrs['inkscape:label']).join() === 'Paths', 'the window: a flat picture plus the paths, with Paint\'s own PNG writer');
  t.eq(api.settings.get('layers'), 'flat', 'the choice is remembered');
  api.dialog = () => ({ dlg: null, close() {}, result: Promise.resolve('cancel') });
  t.eq(await fmt.save({}), null, 'Cancel: nothing is saved');
  api.dialog = () => { throw new Error('no window for Copy to file'); };
  res = await fmt.save({ canvas: fakeCanvas(selImg) }); root = parseXml(await res.blob.text());
  t.ok(root.attrs.width === '7' && kids(root, 'image').length === 1, 'Copy to file: no window, the selection');
}
