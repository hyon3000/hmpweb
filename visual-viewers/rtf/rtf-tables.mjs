// RTF code pages, font charsets, colours and list-number formats.
// Own MIT code written from the public RTF Specification 1.9.1 (Microsoft) and the WHATWG Encoding labels.
// Bytes are decoded with TextDecoder where the browser has the legacy encoding; IBM 437 / 850 (not in
// the WHATWG list) use small own tables.

const CP437_HI = [0xC7,0xFC,0xE9,0xE2,0xE4,0xE0,0xE5,0xE7,0xEA,0xEB,0xE8,0xEF,0xEE,0xEC,0xC4,0xC5,
  0xC9,0xE6,0xC6,0xF4,0xF6,0xF2,0xFB,0xF9,0xFF,0xD6,0xDC,0xA2,0xA3,0xA5,0x20A7,0x0192,
  0xE1,0xED,0xF3,0xFA,0xF1,0xD1,0xAA,0xBA,0xBF,0x2310,0xAC,0xBD,0xBC,0xA1,0xAB,0xBB,
  0x2591,0x2592,0x2593,0x2502,0x2524,0x2561,0x2562,0x2556,0x2555,0x2563,0x2551,0x2557,0x255D,0x255C,0x255B,0x2510,
  0x2514,0x2534,0x252C,0x251C,0x2500,0x253C,0x255E,0x255F,0x255A,0x2554,0x2569,0x2566,0x2560,0x2550,0x256C,0x2567,
  0x2568,0x2564,0x2565,0x2559,0x2558,0x2552,0x2553,0x256B,0x256A,0x2518,0x250C,0x2588,0x2584,0x258C,0x2590,0x2580,
  0x03B1,0xDF,0x0393,0x03C0,0x03A3,0x03C3,0xB5,0x03C4,0x03A6,0x0398,0x03A9,0x03B4,0x221E,0x03C6,0x03B5,0x2229,
  0x2261,0xB1,0x2265,0x2264,0x2320,0x2321,0xF7,0x2248,0xB0,0x2219,0xB7,0x221A,0x207F,0xB2,0x25A0,0xA0];

const CP850_HI = [0xC7,0xFC,0xE9,0xE2,0xE4,0xE0,0xE5,0xE7,0xEA,0xEB,0xE8,0xEF,0xEE,0xEC,0xC4,0xC5,
  0xC9,0xE6,0xC6,0xF4,0xF6,0xF2,0xFB,0xF9,0xFF,0xD6,0xDC,0xF8,0xA3,0xD8,0xD7,0x0192,
  0xE1,0xED,0xF3,0xFA,0xF1,0xD1,0xAA,0xBA,0xBF,0xAE,0xAC,0xBD,0xBC,0xA1,0xAB,0xBB,
  0x2591,0x2592,0x2593,0x2502,0x2524,0xC1,0xC2,0xC0,0xA9,0x2563,0x2551,0x2557,0x255D,0xA2,0xA5,0x2510,
  0x2514,0x2534,0x252C,0x251C,0x2500,0x253C,0xE3,0xC3,0x255A,0x2554,0x2569,0x2566,0x2560,0x2550,0x256C,0xA4,
  0xF0,0xD0,0xCA,0xCB,0xC8,0x0131,0xCD,0xCE,0xCF,0x2518,0x250C,0x2588,0x2584,0xA6,0xCC,0x2580,
  0xD3,0xDF,0xD4,0xD2,0xF5,0xD5,0xB5,0xFE,0xDE,0xDA,0xDB,0xD9,0xFD,0xDD,0xAF,0xB4,
  0xAD,0xB1,0x2017,0xBE,0xB6,0xA7,0xF7,0xB8,0xB0,0xA8,0xB7,0xB9,0xB3,0xB2,0x25A0,0xA0];

// Symbol font (charset 2): Greek letters on the ASCII positions, plus a few symbols.
const SYMBOL_LOWER = 'αβχδεφγηιϕκλμνοπθρστυϖωξψζ';
const SYMBOL_UPPER = 'ΑΒΧΔΕΦΓΗΙϑΚΛΜΝΟΠΘΡΣΤΥςΩΞΨΖ';
const WINGDINGS = {0x6C: 0x25CF, 0x6E: 0x25A0, 0x71: 0x2751, 0x9F: 0x2022, 0xA7: 0x25AA, 0xA8: 0x25C6,
  0xD8: 0x27A2, 0xFB: 0x2717, 0xFC: 0x2713};

// Charset number -> code page (0 means: use the document's \ansicpg).
const CHARSET_CP = {128: 932, 129: 949, 130: 1361, 134: 936, 136: 950, 161: 1253, 162: 1254, 163: 1258,
  177: 1255, 178: 1256, 186: 1257, 204: 1251, 222: 874, 238: 1250, 255: 437, 77: 10000};

const LABELS = {932: 'shift_jis', 936: 'gbk', 949: 'euc-kr', 950: 'big5', 874: 'windows-874', 10000: 'macintosh',
  65001: 'utf-8', 1361: 'euc-kr'};

const decoders = new Map();
function decoderFor(label) {
  let d = decoders.get(label);
  if (d === undefined) {
    try { d = new TextDecoder(label, {fatal: false}); } catch { d = new TextDecoder('windows-1252', {fatal: false}); }
    decoders.set(label, d);
  }
  return d;
}

/** Code page for a font charset number, or undefined when the charset does not name one (0 = ANSI, 2 = symbol...). */
export const charsetCodePage = (charset) => (Object.hasOwn(CHARSET_CP, charset) ? CHARSET_CP[charset] : undefined);

/** WHATWG label for a code page: '' for IBM 437/850 (own tables), null when unknown. */
export function codePageLabel(cp) {
  if (cp === 437 || cp === 850) return '';
  if (Object.hasOwn(LABELS, cp)) return LABELS[cp];
  return cp >= 1250 && cp <= 1258 ? 'windows-' + cp : null;
}

/**
 * A new, unshared decoder for a code page (TextDecoder-like: decode(bytes, {stream})), for callers that stream.
 * IBM 437/850 use the tables above; an unknown page or a label the browser lacks decodes as Windows-1252.
 */
export function newCodePageDecoder(cp) {
  if (cp === 437 || cp === 850) {
    const table = cp === 437 ? CP437_HI : CP850_HI;
    return { decode(b = new Uint8Array(0)) { let out = ''; for (const x of b) out += x < 0x80 ? String.fromCharCode(x) : String.fromCodePoint(table[x - 0x80]); return out; } };
  }
  try { return new TextDecoder(codePageLabel(cp) ?? 'windows-1252'); } catch { return new TextDecoder('windows-1252'); }
}

export function codePageOf(charset, docCp) {
  const cp = CHARSET_CP[charset];
  if (cp) return cp;
  return docCp || 1252;
}

// Decode a run of high bytes (>= 0x80) for a font. bytes: array of numbers.
export function decodeHighBytes(bytes, cp, charset, fontName) {
  if (charset === 2 || /symbol|wingding/i.test(fontName || '')) {
    const wing = /wingding/i.test(fontName || '');
    let out = '';
    for (const b of bytes) {
      if (wing) out += String.fromCodePoint(WINGDINGS[b] || 0x2022);
      else if (b < 0x80) out += symbolAscii(b);
      else out += String.fromCodePoint(b === 0xB7 ? 0x2022 : b === 0xA0 ? 0xA0 : 0x2022);
    }
    return out;
  }
  if (cp === 437 || cp === 850) {
    const table = cp === 437 ? CP437_HI : CP850_HI;
    let out = '';
    for (const b of bytes) out += b < 0x80 ? String.fromCharCode(b) : String.fromCodePoint(table[b - 0x80]);
    return out;
  }
  const label = LABELS[cp] || (cp >= 1250 && cp <= 1258 ? 'windows-' + cp : 'windows-1252');
  return decoderFor(label).decode(Uint8Array.from(bytes));
}

// Symbol font text that is plain ASCII (letters that stand for Greek letters).
export function symbolAscii(code) {
  if (code >= 0x61 && code <= 0x77) return SYMBOL_LOWER[code - 0x61] || String.fromCharCode(code);
  if (code >= 0x41 && code <= 0x5A) return SYMBOL_UPPER[code - 0x41] || String.fromCharCode(code);
  return String.fromCharCode(code);
}

export function romanNumber(n, upper) {
  if (n <= 0 || n > 3999) return String(n);
  const t = [[1000,'m'],[900,'cm'],[500,'d'],[400,'cd'],[100,'c'],[90,'xc'],[50,'l'],[40,'xl'],[10,'x'],[9,'ix'],[5,'v'],[4,'iv'],[1,'i']];
  let s = '';
  for (const [v, r] of t) while (n >= v) { s += r; n -= v; }
  return upper ? s.toUpperCase() : s;
}

export function alphaNumber(n, upper) {
  if (n <= 0) return String(n);
  let s = '';
  while (n > 0) { n--; s = String.fromCharCode(97 + (n % 26)) + s; n = Math.floor(n / 26); }
  return upper ? s.toUpperCase() : s;
}

// Formats a counter with an RTF \levelnfc number format.
export function formatNumber(n, nfc) {
  switch (nfc) {
    case 1: return romanNumber(n, true);
    case 2: return romanNumber(n, false);
    case 3: return alphaNumber(n, true);
    case 4: return alphaNumber(n, false);
    case 22: return String(n).padStart(2, '0');
    default: return String(n);
  }
}

// Turns a bullet glyph from list text into something readable.
export function bulletGlyph(text) {
  const t = text.replace(/[\u0000-\u0008\t]/g, '').trim();
  if (!t) return '•';
  const c = t.codePointAt(0);
  if (c >= 0xF000 && c <= 0xF0FF) return '•';
  if (c < 0x20) return '•';
  return t;
}

export function colorCss(c) {
  if (!c) return undefined;
  return `rgb(${c[0]},${c[1]},${c[2]})`;
}

export function newTables() {
  return {
    fonts: new Map(),      // id -> {n, cs, cp}
    colors: [],            // [r,g,b] | null (index 0 is automatic)
    styles: new Map(),     // \s number -> {n, p}
    lists: [],             // {id, lv:[{nfc, st, tx}]}
    overrides: [],         // {id, ls}
    lsCache: new Map(),
    seen: {},              // header tables already read (avoid duplicates when a window is re-read)
    doc: {cp: 1252, deff: 0, pw: 12240, ph: 15840, ml: 1800, mr: 1800, mt: 1440, mb: 1440},
    meta: {},
  };
}

export function fontInfo(T, id) {
  return T.fonts.get(id) || null;
}
