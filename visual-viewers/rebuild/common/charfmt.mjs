// ONE shared character-format model for every document editor (docx, pptx, odt/odp, hwpx, hwp, doc, ppt, rtf, pdf).
// Pure functions, no DOM, no I/O. MIT (own code).
//
// A DELTA is a small object that lists only the properties the user changed (absent = leave as it is in the file):
//   { bold: bool, italic: bool, underline: bool, strike: bool, size: number (points, 0.5 steps), color: '#rrggbb' | 'auto', font: 'Name' }
// `false` means "explicitly off" (it switches off bold that comes from a style); `color: 'auto'` means "automatic colour".
// A SPAN LIST describes a paragraph: [{ s, e, d }] with UTF-16 offsets into the paragraph's (edited) text, sorted, disjoint,
// non-empty deltas, equal neighbours merged. The edit store keeps one span list per edited paragraph under the key 'fmt:<key>'.
// Writers (one per file format) receive the span list and change only the runs it touches; everything else stays untouched.

export const PROPS = Object.freeze(['bold', 'italic', 'underline', 'strike', 'size', 'color', 'font']);
export const MIN_SIZE = 1, MAX_SIZE = 400;
export const COMMON_SIZES = Object.freeze([8, 9, 10, 10.5, 11, 12, 14, 16, 18, 20, 24, 28, 32, 36, 48, 72]);
// Fonts offered next to the ones found in the document: safe on most computers, plus the font that is bundled with the viewer.
export const COMMON_FONTS = Object.freeze(['Arial', 'Times New Roman', 'Courier New', 'Georgia', 'Verdana', 'Calibri', 'Malgun Gothic', 'Batang', 'NanumGothic']);
export const BUNDLED_FONTS = Object.freeze(['NanumGothic']);
export const RECENT_MAX = 8;
export const MIXED = 'mixed';

// What each file kind can store. A control whose property is false is shown disabled, with the reason as its tooltip.
const ALL = Object.freeze({ bold: true, italic: true, underline: true, strike: true, size: true, color: true, font: true });
export const FORMAT_CAPS = Object.freeze({
  docx: ALL, pptx: ALL, odf: ALL, hwpx: ALL, hwp: ALL, doc: ALL, ppt: ALL, rtf: ALL,
  pdf: ALL, // PDF can draw all of them; bold / italic / font may use the built-in font when the original one is not embedded
  text: Object.freeze({ bold: false, italic: false, underline: false, strike: false, size: false, color: false, font: false }),
});
export const CAP_REASON = 'This kind of file cannot store this kind of formatting.';
export const capsFor = (kind) => FORMAT_CAPS[kind] || FORMAT_CAPS.text;

const HEX6 = /^#?([0-9a-fA-F]{6})$/, HEX3 = /^#([0-9a-fA-F]{3})$/;
export function normColor(c) {
  if (c == null) return null;
  const s = String(c).trim();
  if (/^auto(matic)?$/i.test(s)) return 'auto';
  let m = HEX6.exec(s); if (m) return '#' + m[1].toLowerCase();
  m = HEX3.exec(s); if (m) return '#' + [...m[1]].map(x => x + x).join('').toLowerCase();
  m = /^rgba?\(\s*(\d{1,3})\s*[, ]\s*(\d{1,3})\s*[, ]\s*(\d{1,3})/i.exec(s);
  if (m) return '#' + [m[1], m[2], m[3]].map(x => Math.min(255, +x).toString(16).padStart(2, '0')).join('');
  return null;
}
export const normFont = (f) => { if (f == null) return null; const s = String(f).replace(/[\u0000-\u001f<>"&]/g, '').trim().slice(0, 100); return s || null; };
export function normSize(v) {
  const n = typeof v === 'string' ? parseFloat(v) : v;
  if (!Number.isFinite(n)) return null;
  return Math.min(MAX_SIZE, Math.max(MIN_SIZE, Math.round(n * 2) / 2));
}

// Validate / normalise a delta. Unknown or invalid properties are dropped. Returns null when nothing is left.
export function cleanDelta(d) {
  if (!d || typeof d !== 'object') return null;
  const o = {};
  for (const k of ['bold', 'italic', 'underline', 'strike']) if (typeof d[k] === 'boolean') o[k] = d[k];
  if (d.size !== undefined) { const v = normSize(d.size); if (v !== null) o.size = v; }
  if (d.color !== undefined) { const v = normColor(d.color); if (v) o.color = v; }
  if (d.font !== undefined) { const v = normFont(d.font); if (v) o.font = v; }
  return Object.keys(o).length ? o : null;
}
export const sameDelta = (a, b) => { if (a === b) return true; if (!a || !b) return false; for (const k of PROPS) if (a[k] !== b[k]) return false; return true; };
// `top` wins over `base`.
export const mergeDelta = (base, top) => { const o = { ...(base || {}) }; for (const k of PROPS) if (top && top[k] !== undefined) o[k] = top[k]; return Object.keys(o).length ? o : null; };

// ---- span lists ----------------------------------------------------------------------------------------------------
function tidy(spans) {
  const out = [];
  for (const sp of spans) {
    if (!(sp.e > sp.s) || !sp.d) continue;
    const last = out.at(-1);
    if (last && last.e === sp.s && sameDelta(last.d, sp.d)) last.e = sp.e; else out.push({ s: sp.s, e: sp.e, d: sp.d });
  }
  return out;
}
export const cleanSpans = (spans, len = Infinity) => {
  // later spans win over earlier ones where they overlap (should not happen): paint them in order
  let out = [];
  for (const sp of spans || []) { const d = cleanDelta(sp.d), s = Math.max(0, sp.s | 0), e = Math.min(len, sp.e | 0); if (d && e > s) out = replaceRange(out, s, e, d); }
  return tidy(out);
};
function replaceRange(spans, s, e, d) {
  const out = [];
  for (const sp of spans) {
    if (sp.e <= s || sp.s >= e) { out.push(sp); continue; }
    if (sp.s < s) out.push({ s: sp.s, e: s, d: sp.d });
    if (sp.e > e) out.push({ s: e, e: sp.e, d: sp.d });
  }
  out.push({ s, e, d });
  return out.sort((a, b) => a.s - b.s);
}

// Apply `delta` to the characters [s, e). Returns a NEW span list (the input is not changed).
export function addDelta(spans, s, e, delta, len = Infinity) {
  const d = cleanDelta(delta);
  e = Math.min(e, len); s = Math.max(0, s);
  if (!d || !(e > s)) return (spans || []).map(x => ({ ...x }));
  const out = []; let at = s;
  for (const sp of spans || []) {
    if (sp.e <= s || sp.s >= e) { out.push({ ...sp }); continue; }
    if (sp.s < s) out.push({ s: sp.s, e: s, d: sp.d });
    if (sp.s > at) out.push({ s: at, e: sp.s, d });
    const a = Math.max(sp.s, s), b = Math.min(sp.e, e);
    out.push({ s: a, e: b, d: mergeDelta(sp.d, d) });
    at = b;
    if (sp.e > e) out.push({ s: e, e: sp.e, d: sp.d });
  }
  if (at < e) out.push({ s: at, e, d });
  return tidy(out.sort((a, b) => a.s - b.s));
}

// The text changed: `rem` units at `off` were replaced by `ins` units. Spans move with their text; inserted text takes the
// formatting of the character before it (typing continues the formatting), or of the span that starts at the replaced text.
export function editSpans(spans, off, rem, ins) {
  const end = off + rem, out = [];
  for (const sp of spans || []) {
    const { s, e } = sp;
    const takes = (s < off && e >= off) || (s === off && e > off && (rem > 0 || off === 0));
    const ns = s < off ? s : s >= end && !(s === off && takes) ? s - rem + ins : off;
    const ne = e <= off ? (takes && e === off ? off + ins : e) : e >= end ? e - rem + ins : off + (takes ? ins : 0);
    if (ne > ns) out.push({ s: ns, e: ne, d: sp.d });
  }
  return tidy(out.sort((a, b) => a.s - b.s));
}

export const clipSpans = (spans, len) => tidy((spans || []).filter(x => x.s < len).map(x => ({ s: x.s, e: Math.min(x.e, len), d: x.d })));

// The delta in force over [s, e): per property either one value, or MIXED when it differs inside the range, or undefined when
// no span sets it anywhere (the file's own formatting applies). Used by the toolbar together with the file's base formatting.
export function deltaOver(spans, s, e) {
  const res = {}; if (e <= s) e = s + 1;
  const segs = []; let at = s;
  for (const sp of [...(spans || [])].sort((a, b) => a.s - b.s)) {
    if (sp.e <= s || sp.s >= e) continue;
    if (sp.s > at) segs.push(null);
    segs.push(sp.d); at = Math.min(e, sp.e);
  }
  if (at < e) segs.push(null);
  for (const k of PROPS) {
    let val, first = true, mixed = false;
    for (const d of segs) { const v = d ? d[k] : undefined; if (first) { val = v; first = false; } else if (v !== val) mixed = true; }
    res[k] = mixed ? MIXED : val;
  }
  return res;
}

// Cut [0, len) into consecutive segments { s, e, d } (d = null where no span applies). Writers iterate this.
export function segments(spans, len) {
  const out = []; let at = 0;
  for (const sp of clipSpans(spans, len)) { if (sp.s > at) out.push({ s: at, e: sp.s, d: null }); out.push({ s: sp.s, e: sp.e, d: sp.d }); at = sp.e; }
  if (at < len) out.push({ s: at, e: len, d: null });
  return out;
}

// ---- run lists (the models of the rebuild modules: [{ s: 'text', ...formatting }, picture-run...]) ------------------------------
// Split the text runs at the span edges and let `apply(run, delta)` set the formatting fields on each piece. Runs without text stay.
// Neighbouring pieces with equal formatting (compared by `same(a, b)`, default: JSON of everything but the text) are merged again.
export function formatRuns(runs, spans, { key = 's', apply, same } = {}) {
  const sp = clipSpans(spans, Infinity); if (!sp.length) return runs;
  const out = []; let pos = 0;
  const sig = r => JSON.stringify({ ...r, [key]: 0 });
  const eq = same || ((a, b) => sig(a) === sig(b));
  for (const r of runs) {
    if (r[key] === undefined) { out.push(r); continue; }
    const text = r[key], a = pos, b = pos + text.length; pos = b;
    let cut = a;
    const pieces = [];
    for (const x of sp) {
      if (x.e <= a || x.s >= b) continue;
      const s = Math.max(x.s, a), e = Math.min(x.e, b);
      if (s > cut) pieces.push({ t: text.slice(cut - a, s - a), d: null });
      pieces.push({ t: text.slice(s - a, e - a), d: x.d }); cut = e;
    }
    if (!pieces.length) { out.push(r); continue; }
    if (cut < b) pieces.push({ t: text.slice(cut - a), d: null });
    for (const p of pieces) { const n = { ...r, [key]: p.t }; if (p.d) apply(n, p.d); out.push(n); }
  }
  const merged = [];
  for (const r of out) { const l = merged.at(-1); if (l && l[key] !== undefined && r[key] !== undefined && eq(l, r)) l[key] += r[key]; else merged.push({ ...r }); }
  return merged;
}

// ---- recent colours (small, remembered by the toolbar) ------------------------------------------------------------------
export function pushRecent(list, color) {
  const c = normColor(color); if (!c || c === 'auto') return list || [];
  return [c, ...(list || []).filter(x => x !== c)].slice(0, RECENT_MAX);
}

// ---- helpers shared by writers ---------------------------------------------------------------------------------------
export const ptToHalf = pt => Math.round(pt * 2);              // w:sz
export const ptToHundredth = pt => Math.round(pt * 100);       // a:rPr sz, hh:charPr height
export const hex6 = c => (normColor(c) || '').slice(1).toUpperCase(); // 'RRGGBB'
// A human sentence for the toolbar when a chosen font may not be present in the viewer or the saved file.
export function fontNote(name, available) {
  const has = (available || []).some(f => String(f).toLowerCase() === String(name).toLowerCase());
  return has ? '' : '"' + name + '" is saved in the file. If it is not installed on a computer, that computer shows a similar font instead.';
}
