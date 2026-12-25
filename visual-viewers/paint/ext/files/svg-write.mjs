// Paint "Save as SVG": the pieces of the SVG file (MIT, HMP-written from SVG 1.1, CSS Compositing (mix-blend-mode) and CSS Masking).
// Shape layers and text layers become SVG elements that draw like Paint draws them (paint-tools.mjs: shapeCommands / drawShapeOn,
// renderText / wrapText); pen paths (pathCommands) become <path d>. Pictures are PNG data URIs. Pure: no DOM, runs in Node.
import { shapeCommands, pathCommands, wrapText, fontCss } from '../../paint-tools.mjs?v=6ff4752f';

// XML text and attribute values: escaped, without the characters XML 1.0 does not allow.
const BAD_XML = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g;
export const esc = s => { let t = String(s ?? ''); if (t.toWellFormed) t = t.toWellFormed(); return t.replace(BAD_XML, '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c])); };
export const num = v => { const r = Math.round((+v || 0) * 1000) / 1000; return Object.is(r, -0) ? '0' : String(r); };
const hex2 = v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
export const colour = c => '#' + hex2(c[0]) + hex2(c[1]) + hex2(c[2]);
// fill="..." / stroke="..." with its opacity when the colour is not opaque
export const paintAttr = (what, c) => `${what}="${colour(c)}"` + ((c[3] ?? 255) < 255 ? ` ${what}-opacity="${num((c[3] ?? 255) / 255)}"` : '');
export const pathData = cmds => cmds.map(c => c[0] + (c.length > 1 ? ' ' + c.slice(1).map(num).join(' ') : '')).join(' ');

export const SVG_HEAD = (w, h, title) => '<?xml version="1.0" encoding="UTF-8"?>\n' +
  `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" xmlns:sodipodi="http://sodipodi.sourceforge.net/DTD/sodipodi-0.dtd" version="1.1" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">\n` +
  (title ? `<title>${esc(title)}</title>\n` : '');

/** A shape layer's shape (paint-tools.mjs model: id, p | x0 y0 x1 y1, angle, fill, stroke, width, dash) as one <path>, moved by dx, dy. */
export function shapeElement(s, { dx = 0, dy = 0 } = {}) {
  const open = s.id === 'line' || s.id === 'curve' || (s.id === 'polygon' && !s.closed);
  const a = [`d="${pathData(shapeCommands(s))}"`];
  a.push(!open && s.fill ? paintAttr('fill', s.fill) : 'fill="none"');
  if (s.stroke && s.width > 0) {
    a.push(paintAttr('stroke', s.stroke), `stroke-width="${num(s.width)}"`, 'stroke-linejoin="round"', 'stroke-linecap="round"');
    if (s.dash === 'dash') a.push(`stroke-dasharray="${num(s.width * 3)} ${num(s.width * 2)}"`);
    else if (s.dash === 'dot') a.push(`stroke-dasharray="0.1 ${num(s.width * 2)}"`);
  }
  const t = [];
  if (dx || dy) t.push(`translate(${num(dx)} ${num(dy)})`);
  if (s.angle && !s.p) t.push(`rotate(${num(s.angle)} ${num((s.x0 + s.x1) / 2)} ${num((s.y0 + s.y1) / 2)})`);
  if (t.length) a.push(`transform="${t.join(' ')}"`);
  return `<path ${a.join(' ')}/>`;
}

/** The lines of a text layer as Paint lays them out (renderText in paint-tools.mjs), measured with ctx (a 2D context, or anything
 *  with font and measureText): { w, h, lh, lines: [{ text, width, x, top }] } in pixels from the text box's top left. */
export function textLayout(t, ctx) {
  ctx.font = fontCss(t);
  const lines = wrapText(ctx, t.content, t.w), lh = Math.ceil(t.size * 1.25), widths = lines.map(s => ctx.measureText(s).width);
  const w = Math.max(1, Math.ceil(t.w || Math.max(1, ...widths) + 2)), h = Math.max(1, Math.ceil(Math.max(t.h || 0, lines.length * lh)));
  const align = t.align || 'left';
  return { w, h, lh, lines: lines.map((text, k) => ({ text, width: widths[k], x: align === 'center' ? (w - widths[k]) / 2 : align === 'right' ? w - widths[k] - 1 : 1, top: k * lh + (lh - t.size) / 2 })) };
}
// Distance from the top of the em box (canvas textBaseline 'top', what Paint draws with) down to the alphabetic baseline (SVG's).
export function baselineDrop(ctx, t) {
  ctx.font = fontCss(t);
  let a = NaN, b = NaN;
  try { ctx.textBaseline = 'alphabetic'; a = ctx.measureText('Hg').actualBoundingBoxAscent; ctx.textBaseline = 'top'; b = ctx.measureText('Hg').actualBoundingBoxAscent; } catch { /* old browser */ }
  try { ctx.textBaseline = 'alphabetic'; } catch { /* fine */ }
  return Number.isFinite(a) && Number.isFinite(b) && a - b > 0 ? a - b : Math.max(1, t.size) * 0.8;
}
const familyOf = f => /\s/.test(f) && !/^['"]/.test(f) ? `'${f}'` : String(f || 'sans-serif');

/** A text layer as SVG: its background box, one <text> per line, underline and strike-through bars, the box at ox, oy.
 *  layout from textLayout, drop from baselineDrop. */
export function textElements(t, layout, drop, { ox = 0, oy = 0 } = {}) {
  const out = [], size = Math.max(1, t.size), th = Math.max(1, t.size / 14), align = t.align || 'left';
  if (t.opaque && t.bg) out.push(`<rect x="${num(ox)}" y="${num(oy)}" width="${num(layout.w)}" height="${num(layout.h)}" ${paintAttr('fill', t.bg)}/>`);
  const font = `font-family="${esc(familyOf(t.font))}" font-size="${num(size)}"${t.bold ? ' font-weight="bold"' : ''}${t.italic ? ' font-style="italic"' : ''}`;
  const anchor = align === 'center' ? 'middle' : align === 'right' ? 'end' : 'start';
  const ax = align === 'center' ? layout.w / 2 : align === 'right' ? layout.w - 1 : 1;
  for (const ln of layout.lines) {
    if (ln.text) out.push(`<text x="${num(ox + ax)}" y="${num(oy + ln.top + drop)}"${anchor !== 'start' ? ` text-anchor="${anchor}"` : ''} xml:space="preserve" style="white-space:pre" ${font} ${paintAttr('fill', t.color)}>${esc(ln.text)}</text>`);
    if (ln.width > 0 && t.underline) out.push(`<rect x="${num(ox + ln.x)}" y="${num(oy + ln.top + t.size * 0.95)}" width="${num(ln.width)}" height="${num(th)}" ${paintAttr('fill', t.color)}/>`);
    if (ln.width > 0 && t.strike) out.push(`<rect x="${num(ox + ln.x)}" y="${num(oy + ln.top + t.size * 0.55)}" width="${num(ln.width)}" height="${num(th)}" ${paintAttr('fill', t.color)}/>`);
  }
  return out.join('');
}

/** Pen paths ({ name, points: [{ x, y, hx, hy }], closed }) as a 'Paths' layer: no fill, a thin black line (as GIMP exports paths). */
export function pathsGroup(paths) {
  const items = (paths || []).filter(p => p?.points?.length > 1).map((p, k) => `<path id="path-${k + 1}" inkscape:label="${esc(p.name || 'Path ' + (k + 1))}" d="${pathData(pathCommands(p))}"/>`);
  return items.length ? `<g id="paths" inkscape:groupmode="layer" inkscape:label="Paths" fill="none" stroke="#000000" stroke-width="1" stroke-linejoin="round">\n${items.join('\n')}\n</g>\n` : '';
}

// Paint's blend modes are the canvas names, which are also the CSS mix-blend-mode names ('lighter' is CSS 'plus-lighter').
const BLEND_CSS = new Set(['multiply', 'screen', 'overlay', 'darken', 'lighten', 'color-dodge', 'color-burn', 'hard-light', 'soft-light', 'difference', 'exclusion', 'hue', 'saturation', 'color', 'luminosity', 'plus-lighter', 'plus-darker']);
export const blendCss = b => b === 'lighter' ? 'plus-lighter' : BLEND_CSS.has(b) ? b : null;

/** The opening tag of a layer (or folder) group: an Inkscape layer with its name, and Paint's look (opacity, blend, visibility, mask). */
export function layerOpen({ id, name, opacity = 1, blend = 'normal', visible = true, mask = null, locked = false }) {
  const style = [], mix = blendCss(blend);
  if (!visible) style.push('display:none');
  if (mix) style.push('mix-blend-mode:' + mix);
  return `<g id="${esc(id)}" inkscape:groupmode="layer" inkscape:label="${esc(name)}"` + (style.length ? ` style="${style.join(';')}"` : '') +
    (opacity < 1 ? ` opacity="${num(Math.max(0, opacity))}"` : '') + (mask ? ` mask="url(#${esc(mask)})"` : '') + (locked ? ' sodipodi:insensitive="true"' : '') + '>';
}

/** The parts of an <image> with a PNG (base64 parts) at x, y (w x h): an array for a Blob, so big pictures are never one string. */
export const imageParts = (x, y, w, h, b64) => [`<image x="${num(x)}" y="${num(y)}" width="${num(w)}" height="${num(h)}" preserveAspectRatio="none" xlink:href="data:image/png;base64,`, ...b64, '"/>'];

/** A PNG (Blob or bytes) as base64 pieces of at most 4 MiB each (3 MiB of bytes, a multiple of 3, so the pieces join cleanly). */
export async function base64Parts(png, chunk = 3 * 1024 * 1024) {
  const blob = png instanceof Blob ? png : new Blob([png]), out = [];
  for (let at = 0; at < blob.size; at += chunk) {
    const u = new Uint8Array(await blob.slice(at, at + chunk).arrayBuffer());
    let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000));
    out.push(btoa(s));
  }
  return out;
}

/** The layer group path changes between consecutive layers: which folders close and which open (folder names, outer first). */
export function folderSteps(open, next) {
  let common = 0; while (common < open.length && common < next.length && open[common] === next[common]) common++;
  return { close: open.length - common, opens: next.slice(common) };
}
