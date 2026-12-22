// The one colour parser for the document renderers (own MIT code). Format-specific colour models (DrawingML theme
// colours with tint/shade, ODF drawing gradients) stay in their renderers; they call these for the plain cases.

/** '#rrggbb' from a bare 6-digit hex value (OOXML w:color / a:srgbClr), else null. */
export const hexColor = (v) => (/^[0-9a-fA-F]{6}$/.test(v || '') ? '#' + v : null);

// '#rrggbb' from a Windows COLORREF; defined in rebuild/common/bytes.mjs so the HWP/PPT readers share it.
export { colorFromBgr } from '../rebuild/common/bytes.mjs?v=2922f7f6';

// Word's 16 highlight colours (w:highlight names). The legacy DOC "ico" index uses the same 16 colours.
export const WORD_HIGHLIGHT = Object.freeze({
  yellow: '#ffff00', green: '#00ff00', cyan: '#00ffff', magenta: '#ff00ff', blue: '#0000ff', red: '#ff0000',
  darkBlue: '#000080', darkCyan: '#008080', darkGreen: '#008000', darkMagenta: '#800080', darkRed: '#800000',
  darkYellow: '#808000', darkGray: '#808080', lightGray: '#c0c0c0', black: '#000000', white: '#ffffff',
});
/** Highlight colour for a w:highlight name, else null ('none', unknown, or a prototype name such as 'constructor'). */
export const highlightColor = (name) => (Object.hasOwn(WORD_HIGHLIGHT, name) ? WORD_HIGHLIGHT[name] : null);
// [MS-DOC] Ico: 0 = auto (no colour), 1..16 as below.
export const WORD_ICO = Object.freeze(['', '#000000', '#0000ff', '#00ffff', '#00ff00', '#ff00ff', '#ff0000', '#ffff00', '#ffffff',
  '#000080', '#008080', '#008000', '#800080', '#800000', '#808000', '#808080', '#c0c0c0']);

const CSS_NAMED = Object.freeze({ black: '#000000', white: '#ffffff', red: '#ff0000', green: '#008000', blue: '#0000ff', yellow: '#ffff00', gray: '#808080', grey: '#808080', transparent: null });
/**
 * Small CSS-style colour parser: '#rgb', '#rrggbb' (longer values are cut to 7 characters), a few names and 'rgb(r,g,b)'.
 * Returns '#rrggbb' (or null for 'transparent'); `d` when the value is empty or not understood.
 */
export function parseCssColor(v, d = null) {
  if (!v) return d;
  if (v[0] === '#') return v.length === 4 ? '#' + v[1] + v[1] + v[2] + v[2] + v[3] + v[3] : v.length >= 7 ? v.slice(0, 7) : d;
  const l = v.toLowerCase();
  if (Object.hasOwn(CSS_NAMED, l)) return CSS_NAMED[l];
  const m = /^rgb\(\s*(\d+)[ ,]+(\d+)[ ,]+(\d+)/.exec(l);
  if (m) return '#' + [m[1], m[2], m[3]].map((x) => Math.min(255, +x).toString(16).padStart(2, '0')).join('');
  return d;
}
