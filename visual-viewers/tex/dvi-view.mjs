// DVI viewer: draws the pages of a compiled TeX file (DVI, format 2) on canvases. HMP-written from the public DVI file format
// description (TeX: The Program, part 31; the dvitype documentation). MIT.
//
// What is exact and what is approximate: every position, rule (line) and font size comes from the file. The DVI file does not
// contain the letter shapes or the letter widths (those are in TeX's font files, which a browser does not have), so letters are drawn
// with a system serif font, one letter at a time in the cell TeX reserved for it, and the advance of each letter is taken from the
// standard Computer Modern widths (CM_W below). Lines therefore end where TeX ended them; the letters look a little different.
//
//   openDvi(file) -> { pageCount, pageSizePt(i) -> {w, h} (pt), renderPage(i, {dpi, widthPx, heightPx}) -> canvas, close() }
//   mountDvi(file, container, {signal}) -> cleanup           pages as <div data-hmp-page data-hmp-pt-w data-hmp-pt-h><canvas></div>
//
// Memory: only the page start offsets (one number per page) are kept; a page is read when it is drawn (the file is read with slice()).
const friendly = m => Object.assign(new Error(m), { friendly: true, hmpFriendly: true });
const BAD = () => friendly('This DVI file could not be read. It may be damaged.');
export const LIMIT_PAGES = 200000;
const PT_PER_IN = 72, IN_PER_M = 1 / 0.0254;

// Computer Modern roman (cmr10) letter widths in em, by ASCII code; other text fonts are close enough for placing letters.
const CM_W = {};
(() => {
  const set = (chars, w) => { for (const c of chars) CM_W[c.charCodeAt(0)] = w; };
  set('abcdefghijklmnopqrstuvwxyz', 0.5); set('bhknuvxyq', 0.5556); set('m', 0.8333); set('w', 0.7222); set('i', 0.2778); set('l', 0.2778); set('f', 0.3056); set('j', 0.3056); set('r', 0.3917); set('s', 0.3944); set('t', 0.3889); set('c', 0.4444); set('e', 0.4444); set('z', 0.4444); set('a', 0.5); set('o', 0.5); set('g', 0.5); set('p', 0.5556); set('d', 0.5556); set('b', 0.5556);
  set('ABCDEFGHIJKLMNOPQRSTUVWXYZ', 0.75); set('B', 0.7083); set('C', 0.7222); set('D', 0.7639); set('E', 0.6806); set('F', 0.6528); set('G', 0.7847); set('I', 0.3611); set('J', 0.5139); set('L', 0.625); set('M', 0.9167); set('P', 0.6806); set('R', 0.7361); set('S', 0.5556); set('T', 0.7222); set('V', 0.75); set('W', 1.0278); set('Z', 0.6111);
  set('0123456789', 0.5); set('.,:;!\'', 0.2778); set('()[]', 0.3889); set('-', 0.3333); set('?', 0.4722); set('"', 0.5); set('+=', 0.7778); set('/', 0.5); set('*', 0.5); set('%', 0.8333); set('&', 0.7778); set('#', 0.8333);
  CM_W[0x0b] = 0.5833; CM_W[0x0c] = 0.5556; CM_W[0x0d] = 0.5556; CM_W[0x0e] = 0.8333; CM_W[0x0f] = 0.8333; CM_W[0x7b] = 0.5; CM_W[0x7c] = 1; CM_W[0x60] = 0.2778; CM_W[0x22] = 0.5;
})();
const LIG = { 0x0b: 'ff', 0x0c: 'fi', 0x0d: 'fl', 0x0e: 'ffi', 0x0f: 'ffl', 0x7b: '\u2013', 0x7c: '\u2014', 0x60: '\u2018', 0x27: '\u2019', 0x22: '\u201d', 0x3c: '¡', 0x3e: '¿' };
const SYM = { 0x00: '\u2212', 0x01: '\u00b7', 0x02: '\u00d7', 0x03: '*', 0x06: '\u00b1', 0x0f: '\u2022', 0x31: '\u221e', 0x32: '\u2208', 0x21: '\u2192', 0x30: '\u2032', 0x14: '\u2264', 0x15: '\u2265', 0x70: '\u221a' };

function styleOf(name) {
  const n = String(name || '').toLowerCase();
  const bold = /bx|bf|cmb|b10|b12/.test(n) && !/cmbsy/.test(n), italic = /ti|sl|mi|it/.test(n.replace(/^(cm)?(ss|tt)/, '')), mono = /tt/.test(n), sans = /ss/.test(n), math = /^cmmi|^cmsy|^cmex|mi\d|msbm|msam/.test(n);
  return { bold, italic: italic || /^cmmi/.test(n), family: mono ? 'monospace' : sans ? 'Arial, Helvetica, sans-serif' : '"Times New Roman", Times, "Liberation Serif", serif', math, sym: /^cmsy|^cmex|msbm|msam/.test(n) };
}

// ---- file reading ------------------------------------------------------------------------------------------------------
class Reader {
  constructor(file) { this.file = file; }
  async bytes(at, n) { return new Uint8Array(await this.file.slice(at, Math.min(this.file.size, at + n)).arrayBuffer()); }
}
const s32 = (b, o) => (b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3], u32 = (b, o) => s32(b, o) >>> 0;
const sN = (b, o, n) => { let v = 0; for (let i = 0; i < n; i++) v = v * 256 + b[o + i]; return n === 4 ? s32(b, o) : v >= 2 ** (8 * n - 1) ? v - 2 ** (8 * n) : v; };
const uN = (b, o, n) => { let v = 0; for (let i = 0; i < n; i++) v = v * 256 + b[o + i]; return v; };

export async function openDvi(file) {
  const rd = new Reader(file), size = file.size;
  if (size < 53) throw BAD();
  // the end of the file: padding bytes 223, the id byte (2), the pointer to the postamble
  const tail = await rd.bytes(Math.max(0, size - 1024), 1024); let e = tail.length;
  while (e > 0 && tail[e - 1] === 223) e--;
  if (e < 6 || tail[e - 1] !== 2 && tail[e - 1] !== 3) throw BAD();
  const postStart = u32(tail, e - 5);
  if (postStart >= size) throw BAD();
  const post = await rd.bytes(postStart, 29 + 16 * 1024);
  if (post[0] !== 248) throw BAD();
  let lastBop = u32(post, 1); const num = u32(post, 5), den = u32(post, 9), mag = u32(post, 13);
  if (!den || !num) throw BAD();
  // the page start offsets: walk back through the bop links
  const pageAt = [];
  for (let guard = 0; lastBop !== 0xffffffff && lastBop < size && guard < LIMIT_PAGES; guard++) {
    const b = await rd.bytes(lastBop, 45); if (b[0] !== 139) throw BAD();
    pageAt.push(lastBop); lastBop = u32(b, 41);
  }
  pageAt.reverse();
  // font definitions live in the postamble (and again in front of the pages that use them)
  const fonts = new Map(); let special = null;
  let tailBytes = await rd.bytes(postStart + 29, Math.min(size - postStart - 29, 1 << 20));
  for (let o = 0; o < tailBytes.length;) {
    const op = tailBytes[o];
    if (op >= 243 && op <= 246) { const k = uN(tailBytes, o + 1, op - 242), q = o + 1 + (op - 242), sc = u32(tailBytes, q + 4), ds = u32(tailBytes, q + 8), a = tailBytes[q + 12], l = tailBytes[q + 13], nm = new TextDecoder('latin1').decode(tailBytes.subarray(q + 14, q + 14 + a + l)); fonts.set(k, { num: k, scaled: sc, design: ds, name: nm.slice(a) }); o = q + 14 + a + l; }
    else if (op === 249) break; else if (op === 138) o++; else break;
  }
  tailBytes = null;
  const unitPt = (num / den) * 1e-7 * IN_PER_M * PT_PER_IN * (mag / 1000);   // 1 DVI unit in pt
  const pages = pageAt.length;
  if (!pages) throw friendly('This DVI file has no pages.');
  // paper size: a papersize special in the first page, else Letter
  async function sizeOfPage(i) {
    const b = await rd.bytes(pageAt[i], 4096); let o = 45, out = null;
    while (o < b.length && !out) { const op = b[o]; if (op >= 239 && op <= 242) { const n = uN(b, o + 1, op - 238), t = new TextDecoder('latin1').decode(b.subarray(o + 1 + op - 238, o + 1 + op - 238 + Math.min(n, 200))), m = /papersize\s*=\s*([\d.]+)(pt|bp|in|mm|cm)?\s*,\s*([\d.]+)(pt|bp|in|mm|cm)?/i.exec(t); if (m) { const f = { pt: 72 / 72.27, bp: 1, in: 72, mm: 72 / 25.4, cm: 72 / 2.54, undefined: 1 }; out = { w: +m[1] * f[(m[2] || '').toLowerCase() || 'undefined'], h: +m[3] * f[(m[4] || '').toLowerCase() || 'undefined'] }; } o += 1 + (op - 238) + n; } else if (op >= 243 && op <= 246) { const q = o + 1 + (op - 242); o = q + 14 + b[q + 12] + b[q + 13]; } else if (op === 138) o++; else break; }
    return out;
  }
  const first = await sizeOfPage(0).catch(() => null);
  const size0 = first && first.w > 20 && first.h > 20 ? first : { w: 612, h: 792 };
  const pageSizePt = async () => size0;

  async function pageOps(i) {   // the bytes of page i (from its bop to its eop), read in windows
    let at = pageAt[i] + 45, chunks = [], total = 0;
    for (; ;) {
      const b = await rd.bytes(at, 1 << 16); if (!b.length) break;
      chunks.push(b); total += b.length; at += b.length;
      // scan this window for eop only when it ends (cheap check below after assembling): stop once the next page start / postamble is behind us
      if (at > (i + 1 < pages ? pageAt[i + 1] : postStart)) break;
      if (total > 64 << 20) throw BAD();
    }
    const all = new Uint8Array(total); let p = 0; for (const c of chunks) { all.set(c, p); p += c.length; }
    return all;
  }
  async function renderPage(i, { dpi = 96, widthPx, heightPx } = {}) {
    if (!(i >= 0 && i < pages)) throw BAD();
    const { w: pw, h: ph } = size0, W = widthPx || Math.round(pw * dpi / 72), H = heightPx || Math.round(ph * dpi / 72);
    const cv = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(W, H) : Object.assign(document.createElement('canvas'), { width: W, height: H });
    const g = cv.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, W, H); g.fillStyle = '#000'; g.textBaseline = 'alphabetic';
    const k = (W / pw) * unitPt;               // DVI unit -> px
    const x0 = 72 * W / pw, y0 = 72 * H / ph;  // TeX's origin: one inch from the top-left corner
    const b = await pageOps(i);
    let h = 0, v = 0, w = 0, x = 0, y = 0, z = 0, f = null; const stack = [], seenFont = new Map();
    const setFont = n => { f = fonts.get(n) || { num: n, scaled: 10 * 65536, design: 10 * 65536, name: 'cmr10' }; };
    const adv = (code, fnt) => { const m = CM_W[code]; const base = m != null ? m : 0.5; const st = styleOf(fnt.name); return base * (st.bold ? 1.1 : 1) * fnt.scaled; };
    const glyph = (code, fnt) => {
      const st = seenFont.get(fnt.num) || seenFont.set(fnt.num, styleOf(fnt.name)).get(fnt.num);
      let ch; if (st.sym) ch = SYM[code] || ''; else ch = LIG[code] || (code >= 32 && code < 127 ? String.fromCharCode(code) : '');
      if (!ch) return;
      const px = fnt.scaled * k; if (px < 1) return;
      g.font = `${st.italic ? 'italic ' : ''}${st.bold ? 'bold ' : ''}${px}px ${st.family}`;
      const cell = adv(code, fnt) * k, wch = g.measureText(ch).width;
      const dx = wch < cell ? (cell - wch) / 2 : 0;
      g.fillText(ch, x0 + h * k + dx, y0 + v * k);
    };
    const rule = (a, bb) => { if (a > 0 && bb > 0) { const rw = Math.max(1, bb * k), rh = Math.max(1, a * k); g.fillRect(x0 + h * k, y0 + (v - a) * k, rw, rh); } };
    for (let o = 0; o < b.length;) {
      const op = b[o++];
      if (op < 128) { setFontIfNone(); glyph(op, f); h += adv(op, f); }
      else if (op <= 131) { const n = op - 127; const c = uN(b, o, n); o += n; setFontIfNone(); glyph(c, f); h += adv(c, f); }
      else if (op === 132) { const a = s32(b, o), bb = s32(b, o + 4); o += 8; rule(a, bb); h += bb; }
      else if (op >= 133 && op <= 136) { const n = op - 132; const c = uN(b, o, n); o += n; setFontIfNone(); glyph(c, f); }
      else if (op === 137) { const a = s32(b, o), bb = s32(b, o + 4); o += 8; rule(a, bb); }
      else if (op === 138) { /* nop */ }
      else if (op === 140) break;
      else if (op === 141) stack.push([h, v, w, x, y, z]);
      else if (op === 142) { const s = stack.pop(); if (s) [h, v, w, x, y, z] = s; }
      else if (op >= 143 && op <= 146) { const n = op - 142; h += sN(b, o, n); o += n; }
      else if (op === 147) h += w;
      else if (op >= 148 && op <= 151) { const n = op - 147; w = sN(b, o, n); o += n; h += w; }
      else if (op === 152) h += x;
      else if (op >= 153 && op <= 156) { const n = op - 152; x = sN(b, o, n); o += n; h += x; }
      else if (op >= 157 && op <= 160) { const n = op - 156; v += sN(b, o, n); o += n; }
      else if (op === 161) v += y;
      else if (op >= 162 && op <= 165) { const n = op - 161; y = sN(b, o, n); o += n; v += y; }
      else if (op === 166) v += z;
      else if (op >= 167 && op <= 170) { const n = op - 166; z = sN(b, o, n); o += n; v += z; }
      else if (op >= 171 && op <= 234) setFont(op - 171);
      else if (op >= 235 && op <= 238) { const n = op - 234; setFont(uN(b, o, n)); o += n; }
      else if (op >= 239 && op <= 242) { const n = op - 238, len = uN(b, o, n); o += n + len; }
      else if (op >= 243 && op <= 246) { const n = op - 242, q = o + n; o = q + 14 + b[q + 12] + b[q + 13]; }
      else break;   // not a page opcode: stop drawing (damaged file)
    }
    function setFontIfNone() { if (!f) setFont(-1); }
    return cv;
  }
  return { pageCount: pages, pageSizePt, renderPage, close() { /* nothing is held open */ } };
}

// ---- the viewer ----------------------------------------------------------------------------------------------------------------
export async function mountDvi(file, container, { signal } = {}) {
  const el = (tag, css, text) => { const e = document.createElement(tag); if (css) e.style.cssText = css; if (text) e.textContent = text; return e; };
  const root = el('div', 'position:absolute;inset:0;overflow:auto;background:#6b7280;padding:12px 0;font:14px system-ui,sans-serif');
  root.dataset.hmpDviView = '1';
  container.append(root);
  let dvi = null;
  const cleanup = () => { observer?.disconnect(); root.remove(); try { dvi?.close(); } catch { /* ignore */ } signal?.removeEventListener('abort', cleanup); };
  let observer = null;
  try { dvi = await openDvi(file); }
  catch (e) {
    // Not a DVI this viewer can draw (damaged, or another engine's variant such as XeTeX's XDV): fall back to the friendly DVI note
    // that points to the LaTeX source, instead of a bare error.
    console.debug('dvi open', e); root.remove();
    return (await import('./tex-build.mjs?v=91d64414')).mountDviNote(file, container, { signal });
  }
  const { w, h } = await dvi.pageSizePt(0), PX = 96 / 72;
  root.append(el('div', 'text-align:center;color:#e5e7eb;margin:0 0 10px', 'Letters are drawn with a plain font here; the layout is exactly as TeX set it.'));
  const slots = [];
  for (let i = 0; i < dvi.pageCount; i++) {
    const page = el('div', `position:relative;margin:0 auto 12px;background:#fff;box-shadow:0 1px 6px #0006;width:${w * PX}px;height:${h * PX}px`);
    page.dataset.hmpPage = String(i + 1); page.dataset.hmpPtW = String(w); page.dataset.hmpPtH = String(h);
    root.append(page); slots.push(page);
  }
  const done = new Set();
  const draw = async i => {
    if (done.has(i)) return; done.add(i);
    try {
      const cv = await dvi.renderPage(i, { dpi: 96 * Math.min(2, window.devicePixelRatio || 1), widthPx: Math.round(w * PX * Math.min(2, window.devicePixelRatio || 1)), heightPx: Math.round(h * PX * Math.min(2, window.devicePixelRatio || 1)) });
      const out = el('canvas', 'width:100%;height:100%;display:block'); out.width = cv.width; out.height = cv.height;
      out.getContext('2d').drawImage(cv, 0, 0); slots[i].append(out);
    } catch (e) { console.debug('dvi page', e); slots[i].append(el('div', 'padding:20px;color:#555', 'This page could not be drawn.')); }
  };
  observer = new IntersectionObserver(es => { for (const en of es) if (en.isIntersecting) draw(slots.indexOf(en.target)); }, { root, rootMargin: '600px' });
  slots.forEach(s => observer.observe(s));
  signal?.addEventListener('abort', cleanup, { once: true });
  return cleanup;
}
