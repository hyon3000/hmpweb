// The one font fallback list for the document renderers (own MIT code).
// Office fonts that are rarely installed get metric-compatible or look-alike substitutes; East Asian text always
// ends in the same list of Korean/CJK families before the generic family.

// Lower-case face name -> substitute families (already quoted inner list, inserted as "<value>").
export const FONT_SUBSTITUTES = Object.freeze({
  'calibri': 'Carlito', 'arial': 'Liberation Sans', 'times new roman': 'Liberation Serif', 'cambria': 'Caladea', 'courier new': 'Liberation Mono',
  '맑은 고딕': 'Malgun Gothic","Noto Sans CJK KR","NanumGothic', 'malgun gothic': 'Noto Sans CJK KR","NanumGothic',
  '바탕': 'Batang","Noto Serif CJK KR', 'batang': 'Noto Serif CJK KR', '함초롬바탕': 'Noto Serif CJK KR', '명조': 'Noto Serif CJK KR', '궁서': 'Noto Serif CJK KR',
  '굴림': 'Gulim","Noto Sans CJK KR","NanumGothic', '돋움': 'Dotum","Noto Sans CJK KR","NanumGothic', '함초롬돋움': 'Noto Sans CJK KR","NanumGothic', '나눔고딕': 'NanumGothic","Noto Sans CJK KR',
  'cambria math': 'STIX Two Math","DejaVu Serif',
});
/** Substitute list for a face name (case-insensitive), or null. */
export const fontSubstitute = (name) => { const k = String(name).toLowerCase(); return Object.hasOwn(FONT_SUBSTITUTES, k) ? FONT_SUBSTITUTES[k] : null; };
// Face names that should fall back to a serif family.
// "Sans Serif" / "sans-serif" faces (Microsoft Sans Serif, MS Sans Serif) are NOT serif faces.
export const SERIF_FACE = /(?<!sans[ -]?)serif|times|batang|myeongjo|명조|바탕|cambria|georgia|song|mincho|궁서|garamond|palatino|book/i;

// Korean first (the main audience), then other CJK. Used after the document's own face, before the generic family.
export const CJK_FALLBACK = Object.freeze(['Malgun Gothic', 'Apple SD Gothic Neo', 'Noto Sans KR', 'Noto Sans CJK KR', 'Nanum Gothic', 'NanumGothic', 'Noto Sans CJK SC']);
/** CSS font-family tail: the CJK list and a generic family. */
export const cjkTail = (generic = 'sans-serif') => CJK_FALLBACK.map((f) => `'${f}'`).join(',') + ',' + generic;
export const CJK_SANS_TAIL = cjkTail();

// Text that should use the East Asian face: Hangul Jamo, CJK radicals .. Yi, Hangul syllables, CJK compatibility,
// vertical/compat forms, full/half-width forms, and the supplementary ideograph planes.
export const EAST_ASIAN = /[ᄀ-ᇿ⺀-꓏ꥠ-꥿가-퟿豈-﫿︐-︟︰-﹏＀-￯\u{20000}-\u{3134f}]/u;
