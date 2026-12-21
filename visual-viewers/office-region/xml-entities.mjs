// The one entity decoder for the document readers (own MIT code).
// XML: only the five predefined names plus character references (no DTD, so nothing else can be defined).
// HTML (Markdown reader and editor): one fixed table of common named references, shared so that the editor's
// source <-> render mapping always agrees with what the reader shows.
// Every lookup uses Object.hasOwn, so "&constructor;" or "&__proto__;" stay plain text.

export const XML_ENTITIES = Object.freeze({ amp: '&', lt: '<', gt: '>', apos: "'", quot: '"' });

const refCode = (e) => (e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
// A code point a text node may hold: not NUL, not a surrogate half, not past U+10FFFF.
const usable = (n) => n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff);
// XML 1.0 Char production (what a strict reader accepts).
const xmlChar = (n) => n === 9 || n === 10 || n === 13 || (n >= 32 && n <= 0xd7ff) || (n >= 0xe000 && n <= 0xfffd) || (n >= 0x10000 && n <= 0x10ffff);

/**
 * Lenient XML text/attribute decoding: the five names and character references. An unknown name stays as written.
 * A reference to an unusable code point (&#0;, a surrogate, past U+10FFFF) becomes `bad`: a string, or a function
 * that gets the raw reference (pass `(m) => m` to keep it as written).
 */
export function decodeXml(s, bad = '�') {
  if (s.indexOf('&') < 0) return s;
  return s.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[A-Za-z_][\w.-]*);/g, (m, e) => {
    if (e[0] !== '#') return Object.hasOwn(XML_ENTITIES, e) ? XML_ENTITIES[e] : m;
    const n = refCode(e);
    return usable(n) ? String.fromCodePoint(n) : typeof bad === 'function' ? bad(m) : bad;
  });
}

/**
 * Strict XML decoding for readers that must reject malformed input: any "&...;" that is not one of the five names
 * or a valid XML character reference calls `fail(message)` (default: throws an Error with that message).
 */
export function decodeXmlStrict(s, fail = (msg) => { throw new Error(msg); }) {
  return s.replace(/&([^;]+);/g, (_, e) => {
    if (Object.hasOwn(XML_ENTITIES, e)) return XML_ENTITIES[e];
    if (!/^#(?:x[0-9a-fA-F]+|[0-9]+)$/.test(e)) return fail('Unsupported XML entity');
    const n = e[1] === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1));
    if (!xmlChar(n)) return fail('Invalid XML code point');
    return String.fromCodePoint(n);
  });
}

// Named HTML references understood by the Markdown reader/editor (a common subset of the HTML list).
export const HTML_ENTITIES = Object.freeze({
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'",
  nbsp: ' ', ensp: ' ', emsp: ' ', thinsp: ' ', shy: '­', zwnj: '‌', zwj: '‍', lrm: '‎', rlm: '‏',
  copy: '©', reg: '®', trade: '™', sect: '§', para: '¶', deg: '°', micro: 'µ', middot: '·',
  hellip: '…', ndash: '–', mdash: '—', bull: '•', dagger: '†', Dagger: '‡', prime: '′', Prime: '″',
  lsquo: '‘', rsquo: '’', sbquo: '‚', ldquo: '“', rdquo: '”', bdquo: '„', laquo: '«', raquo: '»',
  lsaquo: '‹', rsaquo: '›', iexcl: '¡', iquest: '¿',
  cent: '¢', pound: '£', yen: '¥', euro: '€', curren: '¤',
  times: '×', divide: '÷', plusmn: '±', minus: '−', le: '≤', ge: '≥', ne: '≠', asymp: '≈',
  equiv: '≡', infin: '∞', not: '¬', frac12: '½', frac14: '¼', frac34: '¾', sup1: '¹', sup2: '²', sup3: '³',
  larr: '←', uarr: '↑', rarr: '→', darr: '↓', harr: '↔', lArr: '⇐', rArr: '⇒', hArr: '⇔',
  hearts: '♥', spades: '♠', clubs: '♣', diams: '♦', check: '✓', star: '☆', starf: '★',
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε', theta: 'θ', lambda: 'λ', mu: 'μ',
  pi: 'π', sigma: 'σ', tau: 'τ', phi: 'φ', omega: 'ω', Delta: 'Δ', Sigma: 'Σ', Omega: 'Ω',
});
// Source of the reference pattern (group 1 = the part between "&" and ";"). Reader and editor must both use it.
export const HTML_ENTITY_SOURCE = '&(#\\d{1,7}|#[xX][\\da-fA-F]{1,6}|[a-zA-Z][a-zA-Z0-9]{1,31});';

/** Decodes one reference body ("amp", "#38", "#x26"); null when it is unknown or names an unusable code point. */
export function htmlEntity(e) {
  if (e[0] === '#') { const n = refCode(e); return usable(n) ? String.fromCodePoint(n) : null; }
  return Object.hasOwn(HTML_ENTITIES, e) ? HTML_ENTITIES[e] : null;
}
const HTML_RE = new RegExp(HTML_ENTITY_SOURCE, 'g');
/** Decodes every known reference in `s`; unknown or invalid ones stay as written. */
export const decodeHtml = (s) => (s.indexOf('&') < 0 ? s : s.replace(HTML_RE, (m, e) => htmlEntity(e) ?? m));
