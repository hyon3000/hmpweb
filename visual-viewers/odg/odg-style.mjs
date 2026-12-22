// HMP drawing renderer: lengths, colours, transforms and the style registry (office:styles, automatic styles, master pages).
// Only the public OASIS OpenDocument 1.3 vocabulary is used. Own MIT code.
import { kids, kid, textOf } from './odg-xml.mjs';
import { parseCssColor } from '../office-region/colors.mjs?v=7596fc6e';
import { PX_PER_CM } from '../office-region/office-units.mjs?v=effa3dc7';
export const PX_CM = PX_PER_CM;
// Length to CSS px (96 dpi). pct = what 100% means. Returns d when the text is not a length.
export function len(v, d = 0, pct = 0) {
  if (v == null || v === '') return d;
  if (typeof v !== 'string') return typeof v === 'number' ? v : d;
  const n = parseFloat(v);
  if (!(n === n)) return d;
  const u = v.charCodeAt(v.length - 1);
  if (u >= 48 && u <= 57 || u === 46) return n;
  if (u === 37) return n * pct / 100;
  const s = v.slice(-2);
  switch (s) {
    case 'cm': return n * PX_CM; case 'mm': return n * PX_CM / 10; case 'in': return n * 96; case 'pt': return n * 96 / 72;
    case 'pc': return n * 16; case 'px': return n; case 'em': return n * 16; default: return n;
  }
}
// Text properties layered parent -> child: a child's percent font size is a share of the size it inherits, not of the default size.
export function assignText(dst, src) {
  const f = src['fo:font-size'], prev = dst['fo:font-size'];
  Object.assign(dst, src);
  if (f && prev && f.endsWith('%')) {
    const k = parseFloat(f) / 100, base = prev.endsWith('%') ? parseFloat(prev) : len(prev, NaN);
    if (k === k && base === base) dst['fo:font-size'] = prev.endsWith('%') ? (base * k) + '%' : (base * k).toFixed(3) + 'px';
  }
  return dst;
}
export function pct(v, d = 100) { if (v == null) return d; const n = parseFloat(v); return n === n ? n : d; }
export function bool(v, d = false) { return v == null ? d : v === 'true' || v === '1'; }
export function angle(v, d = 0) { // degrees
  if (v == null) return d;
  const n = parseFloat(v); if (!(n === n)) return d;
  if (/rad$/.test(v)) return n * 180 / Math.PI;
  if (/grad$/.test(v)) return n * 0.9;
  if (/deg$/.test(v)) return n;
  return n;
}
// ---- colours
// One colour parser for all document renderers (office-region/colors.mjs).
export const color = parseCssColor;
export function rgb(c) { const n = parseInt((c || '#000000').slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; }
export function hex(r, g, b) { return '#' + [r, g, b].map(x => Math.max(0, Math.min(255, Math.round(x))).toString(16).padStart(2, '0')).join(''); }
export function mix(a, b, t) { const A = rgb(a), B = rgb(b); return hex(A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t, A[2] + (B[2] - A[2]) * t); }
export function scaleColor(c, k) { const A = rgb(c); return hex(A[0] * k, A[1] * k, A[2] * k); }
// ---- affine matrices [a b c d e f] (SVG order)
export const ID = [1, 0, 0, 1, 0, 0];
export function mul(m, n) { return [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]]; }
// draw:transform / SVG-style transform list. Rotation angles are radians unless suffixed (ODF); lengths in translate/matrix carry units.
export function parseTransform(s) {
  let m = ID;
  if (!s) return m;
  const re = /(matrix|translate|scale|rotate|skewX|skewY)\s*\(([^)]*)\)/g; let r;
  while ((r = re.exec(s))) {
    const a = r[2].trim().split(/[\s,]+/).filter(Boolean);
    const ang = x => angle(x, 0) * (/(deg|rad|grad)$/.test(x) ? Math.PI / 180 : 180 / Math.PI) ;
    const rad = x => /(deg|grad)$/.test(x) ? angle(x) * Math.PI / 180 : parseFloat(x) || 0;
    let t = ID;
    switch (r[1]) {
      case 'matrix': t = [parseFloat(a[0]) || 0, parseFloat(a[1]) || 0, parseFloat(a[2]) || 0, parseFloat(a[3]) || 0, len(a[4]), len(a[5])]; break;
      case 'translate': t = [1, 0, 0, 1, len(a[0]), len(a[1] ?? '0')]; break;
      case 'scale': { const sx = parseFloat(a[0]); const sy = a.length > 1 ? parseFloat(a[1]) : sx; t = [sx, 0, 0, sy, 0, 0]; break; }
      case 'rotate': { const q = -rad(a[0]); const c = Math.cos(q), n = Math.sin(q); t = [c, n, -n, c, 0, 0]; break; } // ODF rotate is counter-clockwise
      case 'skewX': t = [1, 0, Math.tan(-rad(a[0])), 1, 0, 0]; break;
      case 'skewY': t = [1, Math.tan(-rad(a[0])), 0, 1, 0, 0]; break;
    }
    m = mul(t, m); // ODF applies the listed transformations in order: the first one acts on the shape, later ones on the result
  }
  return m;
}
// ---- style registry
const GENERIC = { roman: 'serif', swiss: 'sans-serif', modern: 'monospace', decorative: 'fantasy', script: 'cursive', system: 'sans-serif' };
function propsOf(node, tag) { const k = kid(node, tag); return k ? k.a : null; }
export class Styles {
  constructor() {
    this.fonts = new Map(); this.fam = Object.create(null); this.defaults = Object.create(null);
    this.gradients = new Map(); this.hatches = new Map(); this.dashes = new Map(); this.markers = new Map(); this.fillImages = new Map(); this.opacities = new Map();
    this.masters = new Map(); this.layouts = new Map(); this.layers = new Map(); this.lists = new Map();
    this.cache = new Map(); this.pageDefault = null;
  }
  style(family, name) { return (this.fam[family] ??= new Map()).get(name); }
  ingest(sec) {
    for (const n of sec.c) {
      if (typeof n === 'string') continue;
      switch (n.n) {
        case 'style:font-face': {
          const a = n.a; let f = a['svg:font-family'] || a['style:name'];
          this.fonts.set(a['style:name'], { family: f, generic: a['style:font-family-generic'] });
          break;
        }
        case 'style:default-style': {
          const fam = n.a['style:family'];
          this.defaults[fam] = { gp: propsOf(n, 'style:graphic-properties'), pp: propsOf(n, 'style:paragraph-properties'), tp: propsOf(n, 'style:text-properties') };
          break;
        }
        case 'style:style': {
          const a = n.a, fam = a['style:family'];
          const rec = { parent: a['style:parent-style-name'], next: a['style:next-style-name'], list: a['style:list-style-name'], gp: propsOf(n, 'style:graphic-properties'), pp: propsOf(n, 'style:paragraph-properties'), tp: propsOf(n, 'style:text-properties'), dp: propsOf(n, 'style:drawing-page-properties'), tc: propsOf(n, 'style:table-cell-properties'), col: propsOf(n, 'style:table-column-properties'), row: propsOf(n, 'style:table-row-properties'), tb: propsOf(n, 'style:table-properties') };
          (this.fam[fam] ??= new Map()).set(a['style:name'], rec);
          break;
        }
        case 'draw:gradient': this.gradients.set(n.a['draw:name'], n.a); break;
        case 'draw:hatch': this.hatches.set(n.a['draw:name'], n.a); break;
        case 'draw:stroke-dash': this.dashes.set(n.a['draw:name'], n.a); break;
        case 'draw:marker': this.markers.set(n.a['draw:name'], n.a); break;
        case 'draw:opacity': this.opacities.set(n.a['draw:name'], n.a); break;
        case 'draw:fill-image': {
          const rec = { href: n.a['xlink:href'], data: null };
          const bd = kid(n, 'office:binary-data'); if (bd) rec.data = textOf(bd);
          this.fillImages.set(n.a['draw:name'], rec); break;
        }
        case 'style:page-layout': {
          const p = propsOf(n, 'style:page-layout-properties') || {};
          this.layouts.set(n.a['style:name'], p); break;
        }
        case 'style:master-page': this.masters.set(n.a['style:name'], { layout: n.a['style:page-layout-name'], style: n.a['draw:style-name'], node: n }); break;
        case 'draw:layer-set': for (const l of kids(n, 'draw:layer')) this.layers.set(l.a['draw:name'], l.a['draw:display'] || 'always'); break;
        case 'text:list-style': this.lists.set(n.a['style:name'], n); break;
        case 'text:outline-style': break;
        default: if (n.n === 'office:master-styles') this.ingest(n);
      }
    }
  }
  fontCss(name, generic, fam) {
    const f = name ? this.fonts.get(name) : null;
    let family = fam || f?.family || name || '';
    generic = generic || f?.generic;
    family = family.replace(/&apos;/g, "'");
    const q = family.split(',').map(x => x.trim()).filter(Boolean).map(x => /^['"]/.test(x) || /^(serif|sans-serif|monospace|cursive|fantasy)$/i.test(x) ? x : `"${x.replace(/"/g, '')}"`);
    q.push(GENERIC[generic] || 'sans-serif');
    return q.join(', ');
  }
  // Flattened property bag for a style name (parents first, own last). which: 'gp' | 'pp' | 'tp'
  props(family, name, which) {
    const key = family + '\u0001' + name + '\u0001' + which;
    let r = this.cache.get(key);
    if (r) return r;
    r = {};
    const chain = []; let cur = name, guard = 0;
    while (cur && guard++ < 16) { const s = this.style(family, cur); if (!s) break; chain.push(s); cur = s.parent; }
    const d = this.defaults[family]?.[which], merge = which === 'tp' ? assignText : Object.assign; if (d) merge(r, d);
    for (let i = chain.length - 1; i >= 0; i--) { const p = chain[i][which]; if (p) merge(r, p); }
    if (this.cache.size > 20000) this.cache.clear();
    this.cache.set(key, r);
    return r;
  }
  graphic(name) { return name ? (this.style('graphic', name) ? this.props('graphic', name, 'gp') : this.props('presentation', name, 'gp')) : this.props('graphic', '', 'gp'); }
  page(name) { return name ? this.props('drawing-page', name, 'dp') : {}; }
  para(name) { return name ? this.props('paragraph', name, 'pp') : this.props('paragraph', '', 'pp'); }
  paraText(name) { return name ? this.props('paragraph', name, 'tp') : this.props('paragraph', '', 'tp'); }
  text(name) { return name ? this.props('text', name, 'tp') : {}; }
}
