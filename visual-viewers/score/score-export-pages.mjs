// Page-accurate score export: PDF (vector, Bravura glyph subset embedded), PNG and SVG, one page at a time. MIT.
// Memory stays flat for any score length: measures are read in 64-measure blocks, the systems are flowed onto pages in ONE forward pass,
// and only the page being drawn exists (its drawing commands, or its canvas); a finished page is written/handed out and dropped.
// This file is separate from the on-screen page view (score-worker.mjs) on purpose: that code is not changed, so screen output is unchanged.
//
//   const doc = { hdr, staves, count, read(a, b) -> Promise<measure[]> };       // same shape as the panel's getDoc()
//   await exportScore(doc, { format: 'pdf', size: 'a4', orient: 'p', ml: 15, ..., pages: '1-3,5' }, { fonts, signal, onProgress, onPage })
//
// Hidden objects are omitted (the normal view, never the "show hidden" ghost view). Page breaks (system `pb` flag) and line breaks are the
// engraver's own (layoutBlock), the same ones the page view uses.
import { BLOCK, pageOf } from './score-model.mjs?v=ea6c3712';
import { Engraver, SvgCtx, resolveStatesX } from './score-engrave.mjs?v=a68748e4';
import { viewPlan, viewMeasures, clearViewCache } from './score-staves.mjs?v=587e1d00';
import { PAPER, pageSizeMm } from './score-glyphs.mjs?v=1e485e34';
import { PdfWriter, pdfNum, pdfTextString, latin1 } from '../rebuild/pdf/pdf-writer.mjs?v=ead3f090';
import { CidFontEmbed } from '../rebuild/pdf/sfnt-subset.mjs';
import { stdFontName, stdWidth, winAnsi, expandText } from '../rebuild/pdf/std-metrics.mjs';

export const PAPER_CHOICES = [['a4', 'A4'], ['letter', 'Letter'], ['a3', 'A3'], ['a5', 'A5'], ['legal', 'Legal'], ['tabloid', 'Tabloid'], ['custom', 'Custom size']];
export const MAX_PAGES = 5000;           // a runaway guard: an export never produces more pages than this
export const MAX_PNG_PIXELS = 36e6;      // one PNG page is a canvas: above this the resolution is lowered (friendly note) instead of failing
const PT_PER_MM = 72 / 25.4, PX_PER_MM = 96 / 25.4;
const num = (v, d, lo, hi) => { v = +v; return Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d; };

// ---------------------------------------------------------------- options
export const defaultExportOptions = () => ({ format: 'pdf', size: 'a4', w: 210, h: 297, orient: 'p', ml: 15, mr: 15, mt: 15, mb: 15, scale: 100, staff: 7, dpi: 150, pages: '', part: null, staves: null, concert: null, pageNumbers: true, header: true });
// Clamp everything to sane values; returns a complete options object plus `notes` (friendly sentences about what was adjusted).
export function normalizeExportOptions(o = {}, hdr = {}) {
  const d = defaultExportOptions(), notes = [], pg = pageOf(hdr), r = { ...d };
  r.format = ['pdf', 'png', 'svg'].includes(o.format) ? o.format : d.format;
  r.size = o.size && (PAPER[o.size] || o.size === 'custom') ? o.size : (o.size == null && PAPER[pg.size] ? pg.size : d.size);
  r.w = num(o.w, 210, 50, 1500); r.h = num(o.h, 297, 50, 1500);
  r.orient = (o.orient || pg.orient) === 'l' ? 'l' : 'p';
  for (const k of ['ml', 'mr', 'mt', 'mb']) r[k] = num(o[k] ?? pg[k], 15, 0, 100);
  r.scale = num(o.scale ?? pg.scale, 100, 20, 400); r.staff = num(o.staff ?? pg.staff, 7, 2, 20);
  r.dpi = Math.round(num(o.dpi, 150, 36, 600));
  r.pages = String(o.pages || '').trim(); r.part = o.part == null || o.part === '' ? null : (+o.part | 0);
  r.staves = Array.isArray(o.staves) && o.staves.length ? o.staves.map(Number).filter(Number.isInteger) : null;
  r.concert = o.concert == null ? null : !!o.concert; r.pageNumbers = o.pageNumbers !== false; r.header = o.header !== false;
  const [wmm, hmm] = pageSizeMm({ size: r.size, w: r.w, h: r.h, orient: r.orient });
  if (r.ml + r.mr > wmm - 30) { const k = Math.max(0, (wmm - 30) / Math.max(1, r.ml + r.mr)); r.ml *= k; r.mr *= k; notes.push('The side margins were too wide for this paper, so they were made smaller.'); }
  if (r.mt + r.mb > hmm - 30) { const k = Math.max(0, (hmm - 30) / Math.max(1, r.mt + r.mb)); r.mt *= k; r.mb *= k; notes.push('The top and bottom margins were too big for this paper, so they were made smaller.'); }
  r.notes = notes; r.wmm = wmm; r.hmm = hmm; return r;
}
// "1-3, 5, 8-" -> predicate; null for "all pages". Invalid pieces are ignored (bad = list of them).
export function parsePageRange(str) {
  const s = String(str || '').trim(); if (!s) return { all: true, test: () => true, last: Infinity, bad: [] };
  const ranges = [], bad = [];
  for (const part of s.split(/[,;\s]+/).filter(Boolean)) {
    const m = /^(\d*)\s*-\s*(\d*)$/.exec(part) || /^(\d+)$/.exec(part);
    if (!m) { bad.push(part); continue; }
    if (m.length === 2) ranges.push([+m[1], +m[1]]); else ranges.push([m[1] ? +m[1] : 1, m[2] ? +m[2] : Infinity]);
  }
  const ok = ranges.filter(([a, b]) => a >= 1 && b >= a); if (!ok.length) return { all: true, test: () => true, last: Infinity, bad: bad.concat(ranges.length ? [s] : []) };
  return { all: false, test: p => ok.some(([a, b]) => p >= a && p <= b), last: Math.max(...ok.map(r => r[1])), bad };
}

// ---------------------------------------------------------------- PDF drawing context (the small canvas subset the engraver uses)
const hex2 = v => Math.max(0, Math.min(255, Math.round(v))) / 255;
function parseColor(s) {
  s = String(s || '').trim(); let m;
  if ((m = /^#([0-9a-f]{3})$/i.exec(s))) return [...m[1]].map(c => parseInt(c + c, 16) / 255);
  if ((m = /^#([0-9a-f]{6})/i.exec(s))) return [0, 2, 4].map(i => parseInt(m[1].slice(i, i + 2), 16) / 255);
  if ((m = /^rgba?\(([^)]+)\)/i.exec(s))) { const p = m[1].split(',').map(Number); return [hex2(p[0]), hex2(p[1]), hex2(p[2])].map(v => v); }
  return [0, 0, 0];
}
const ALIASES = new Map([[0x266D, 'b'], [0x266F, '#'], [0x266E, 'n'], [0x2013, '-'], [0x2014, '-']]);
export class PdfCtx {
  // k = PDF points per drawing unit. fonts = shared font registry of the document (see PdfDoc)
  constructor(w, h, k, fonts, paper) {
    this.w = w; this.h = h; this.k = k; this.fonts = fonts; this.out = []; this.path = []; this.cur = [0, 0];
    this.fillStyle = '#000'; this.strokeStyle = '#000'; this.lineWidth = 1; this.font = '10px serif'; this.textAlign = 'left'; this.textBaseline = 'alphabetic'; this.dash = null;
    const f = n => pdfNum(n); this.out.push(`${f(k)} 0 0 ${f(-k)} 0 ${f(h * k)} cm`);
    if (paper && paper !== '#fff' && paper !== '#ffffff') { this.out.push(this.rgb(paper, 'rg'), `0 0 ${f(w)} ${f(h)} re f`); }
  }
  rgb(c, op) { return parseColor(c).map(v => pdfNum(v)).join(' ') + ' ' + op; }
  beginPath() { this.path = []; } closePath() { this.path.push('h'); }
  moveTo(x, y) { this.path.push(`${pdfNum(x)} ${pdfNum(y)} m`); this.cur = [x, y]; }
  lineTo(x, y) { this.path.push(`${pdfNum(x)} ${pdfNum(y)} l`); this.cur = [x, y]; }
  quadraticCurveTo(a, b, c, d) { const [x0, y0] = this.cur; this.bezierCurveTo(x0 + 2 / 3 * (a - x0), y0 + 2 / 3 * (b - y0), c + 2 / 3 * (a - c), d + 2 / 3 * (b - d), c, d); }
  bezierCurveTo(a, b, c, d, e, f) { this.path.push([a, b, c, d, e, f].map(pdfNum).join(' ') + ' c'); this.cur = [e, f]; }
  ellipse(x, y, rx, ry, rot = 0) { // full ellipse from four Bezier arcs
    const q = 0.5522847498, c = Math.cos(rot), s = Math.sin(rot), P = (dx, dy) => [x + dx * c - dy * s, y + dx * s + dy * c];
    const pts = [[rx, 0], [rx, ry * q], [rx * q, ry], [0, ry], [-rx * q, ry], [-rx, ry * q], [-rx, 0], [-rx, -ry * q], [-rx * q, -ry], [0, -ry], [rx * q, -ry], [rx, -ry * q], [rx, 0]].map(p => P(p[0], p[1]));
    this.moveTo(...pts[0]); for (let i = 1; i < 13; i += 3) this.bezierCurveTo(...pts[i], ...pts[i + 1], ...pts[i + 2]); this.closePath();
  }
  arc(x, y, rad) { this.ellipse(x, y, rad, rad, 0); }
  setLineDash(a) { this.dash = a && a.length ? a : null; }
  fill() { this.out.push(this.rgb(this.fillStyle, 'rg'), this.path.join(' '), 'f'); }
  stroke() { this.out.push(this.rgb(this.strokeStyle, 'RG'), pdfNum(this.lineWidth) + ' w', this.dash ? `[${this.dash.map(pdfNum).join(' ')}] 0 d` : '[] 0 d', this.path.join(' '), 'S'); }
  fillRect(x, y, w, h) { this.out.push(this.rgb(this.fillStyle, 'rg'), `${pdfNum(x)} ${pdfNum(y)} ${pdfNum(w)} ${pdfNum(h)} re f`); }
  save() { } restore() { }
  _font() {
    const m = /^(?:((?:italic|bold|\s)+))?\s*([\d.]+)px\s+(.*)$/.exec(this.font.trim()) || [0, '', '10', 'serif'], st = m[1] || '', fam = m[3];
    if (/Bravura/i.test(fam)) return { music: true, size: +m[2] };
    const lc = fam.toLowerCase(), kind = /mono|courier/.test(lc) ? 'mono' : /sans/.test(lc) || /arial|helvetica|verdana/.test(lc) ? 'sans' : /serif|georgia|times/.test(lc) ? 'serif' : 'sans';
    return { music: false, size: +m[2], name: stdFontName(kind, /bold/.test(st), /italic/.test(st)) };
  }
  measureText(t) { const f = this._font(); t = String(t); if (f.music) { let w = 0; for (const ch of t) w += this.fonts.musicAdvance(ch.codePointAt(0)); return { width: w * f.size / 1000 }; } let w = 0; for (const ch of expandText(t)) { const b = winAnsi(ALIASES.has(ch.codePointAt(0)) ? ALIASES.get(ch.codePointAt(0)).charCodeAt(0) : ch.codePointAt(0)); w += b < 0 ? 0 : stdWidth(f.name, b); } return { width: w * f.size / 1000 }; }
  fillText(t, x, y) {
    t = String(t); if (!t) return; const f = this._font(), wd = this.measureText(t).width;
    if (this.textAlign === 'center') x -= wd / 2; else if (this.textAlign === 'right' || this.textAlign === 'end') x -= wd;
    let show, res;
    if (f.music) { let hx = ''; for (const ch of t) { const g = this.fonts.musicGlyph(ch.codePointAt(0)); if (g) hx += g.cid.toString(16).padStart(4, '0'); } if (!hx) return; show = '<' + hx + '> Tj'; res = this.fonts.musicName; }
    else { let s = ''; for (const ch of expandText(t)) { let c = ch.codePointAt(0); if (ALIASES.has(c)) c = ALIASES.get(c).charCodeAt(0); const b = winAnsi(c); s += String.fromCharCode(b < 0 ? 63 : b); } show = '(' + s.replace(/[\\()]/g, '\\$&').replace(/[^\x20-\x7e]/g, ch => '\\' + ch.charCodeAt(0).toString(8).padStart(3, '0')) + ') Tj'; res = this.fonts.stdName(f.name); }
    this.out.push(this.rgb(this.fillStyle, 'rg'), `BT /${res} ${pdfNum(f.size)} Tf 1 0 0 -1 ${pdfNum(x)} ${pdfNum(y)} Tm ${show} ET`);
  }
  content() { return latin1(this.out.join('\n') + '\n'); }
}

// ---------------------------------------------------------------- PDF document (streams pages into PdfWriter)
class PdfDoc {
  constructor(bravuraOtf, info) {
    this.w = new PdfWriter(); this.info = info; this.pagesId = this.w.alloc(); this.resId = this.w.alloc(); this.kids = []; this.std = new Map();
    this.music = new CidFontEmbed(bravuraOtf, { label: 'HMPB' }); this.musicName = 'FM'; this.musicId = this.w.alloc();
    this.fonts = { musicAdvance: cp => this.music.advance1000(cp), musicGlyph: cp => this.music.glyph(cp), musicName: 'FM', stdName: n => { let e = this.std.get(n); if (!e) { e = { id: this.w.alloc(), res: 'S' + (this.std.size + 1) }; this.std.set(n, e); } return e.res; } };
  }
  newPage(wmm, hmm, paper, unitW, unitH) { return new PdfCtx(unitW, unitH, wmm * PT_PER_MM / unitW, this.fonts, paper); }
  async addPage(ctx, wmm, hmm) {
    const cid = this.w.alloc(), pid = this.w.alloc();
    await this.w.stream(cid, '', ctx.content()); this.kids.push(pid);
    this.w.obj(pid, `<< /Type /Page /Parent ${this.pagesId} 0 R /MediaBox [0 0 ${pdfNum(wmm * PT_PER_MM)} ${pdfNum(hmm * PT_PER_MM)}] /Resources ${this.resId} 0 R /Contents ${cid} 0 R >>`);
  }
  async finish() {
    const w = this.w; await this.music.write(w, true, this.musicId);
    let fonts = `/FM ${this.musicId} 0 R`; for (const [name, e] of this.std) { w.obj(e.id, `<< /Type /Font /Subtype /Type1 /BaseFont /${name} /Encoding /WinAnsiEncoding >>`); fonts += ` /${e.res} ${e.id} 0 R`; }
    w.obj(this.resId, `<< /Font << ${fonts} >> /ProcSet [/PDF /Text] >>`);
    w.obj(this.pagesId, `<< /Type /Pages /Count ${this.kids.length} /Kids [${this.kids.map(k => k + ' 0 R').join(' ')}] >>`);
    const rootId = w.alloc(), infoId = w.alloc(); w.obj(rootId, `<< /Type /Catalog /Pages ${this.pagesId} 0 R /PageMode /UseNone >>`);
    const i = this.info; w.obj(infoId, `<< /Producer ${pdfTextString('HMP Web score export')}${i.title ? ' /Title ' + pdfTextString(i.title) : ''}${i.composer ? ' /Author ' + pdfTextString(i.composer) : ''} >>`);
    let id = ''; for (let n = 0; n < 32; n++) id += Math.floor(Math.random() * 16).toString(16);
    return w.finish(rootId, infoId, id);
  }
}

// ---------------------------------------------------------------- the pagination engine
// hooks: begin(pageNo, geo) -> ctx | null (null = this page is not wanted), end(pageNo, ctx, geo) -> Promise.
// Returns { pages } (number of pages in the whole score; stops early after the last wanted page, then `complete` is false).
export async function paginate(doc, opts, hooks, { signal, onProgress } = {}) {
  const o = opts.pagesNorm ? opts : normalizeExportOptions(opts, doc.hdr), range = parsePageRange(o.pages);
  const part = (o.part != null && doc.hdr.parts && doc.hdr.parts[o.part]) || (o.staves ? { staves: o.staves } : null);
  const hdr0 = { ...doc.hdr, page: { ...pageOf(doc.hdr), size: o.size, w: o.w, h: o.h, orient: o.orient, ml: o.ml, mr: o.mr, mt: o.mt, mb: o.mb, scale: o.scale, staff: o.staff } };
  const view = { concert: o.concert, part: null, mmr: true, inv: false, fold: true, showHidden: false };
  const eng = new Engraver({ sp: 8 }); eng.font = true; eng.setInvert(false);
  const rawStaves = part ? eng.partView(doc.staves, [], part).staves : doc.staves;
  const plan = viewPlan(rawStaves, hdr0, view);
  eng.setScore(plan.hdr, plan.staves, { concert: view.concert ?? !!hdr0.concert, mmr: true, total: doc.count, pickOffset: 0 }); eng.mtHint = false;   // prints stay clean: no editing hints
  try { const m0 = (await doc.read(0, 1))[0]; eng.pickOffset = m0 && m0.pick ? 1 : 0; } catch { /* fine */ }
  const geo = eng.pageGeometry(Math.round(o.wmm * PX_PER_MM)); eng.sp = geo.sp;
  const titleHeight = () => { eng.sp = geo.sp; const t = new SvgCtx(geo.cw, 10); return eng.titleBlock(t, 0, 0, geo.cw); };
  const hasTitle = !!(plan.hdr.title || plan.hdr.composer || plan.hdr.subtitle) && pageOf(plan.hdr).firstpage !== 'none';
  geo.titleH = hasTitle ? titleHeight() : 0; const firstY = geo.titleH;
  clearViewCache();
  const nb = Math.ceil(doc.count / BLOCK); let page = 0, y = firstY, cur = null, curNo = -1, drawn = 0, stop = false;
  const x0 = p => (geo.mirror && p % 2 === 1 ? geo.mr : geo.ml);
  const flush = async () => { if (cur) { finishPage(cur, curNo); await hooks.end(curNo, cur, geo); cur = null; } };
  const finishPage = (g, p) => {
    eng.sp = geo.sp; const xx = x0(p); eng.drawFrames(g, geo, p + 1);
    if (o.header && p > 0 && (plan.hdr.title || plan.hdr.composer)) {
      const hy = Math.max(geo.sp * 2, geo.mt * 0.55), size = geo.sp * 1.2;
      g.fillStyle = eng.ink; if (plan.hdr.title) eng.text(g, plan.hdr.title, xx, hy, size, { family: 'Georgia, serif', style: 'italic' });
      if (plan.hdr.composer) eng.text(g, plan.hdr.composer, geo.W - (geo.mirror && p % 2 === 1 ? geo.ml : geo.mr), hy, size, { align: 'right', family: 'Georgia, serif', style: 'italic' });
    }
    eng.footer(g, xx, geo.H - geo.mb * 0.4, geo.cw);
    if (o.pageNumbers) { g.fillStyle = eng.ink; eng.text(g, String(p + 1), geo.W / 2, geo.H - geo.mb * 0.4 + geo.sp * 1.6 * (plan.hdr.copyright ? 1 : 0), geo.sp * 1.3, { align: 'center', family: 'sans-serif' }); }
  };
  const open = p => { if (!range.test(p + 1)) return null; const g = hooks.begin(p, geo); if (g && p === 0 && geo.titleH) { eng.sp = geo.sp; g.fillStyle = eng.ink; eng.titleBlock(g, x0(0), geo.mt, geo.cw); } return g; };
  cur = open(0); curNo = 0;
  const hits = { events: [], measures: [], systems: [], caret: null };
  let complete = true;
  for (let b = 0; b < nb && !stop; b++) {
    signal?.throwIfAborted(); onProgress && onProgress(b * BLOCK / Math.max(1, doc.count), page + 1);
    // block layout (same recipe as the page view: one block of context on each side)
    const from = Math.max(0, b - 1) * BLOCK, to = Math.min(doc.count, (b + 1) * BLOCK), off = b * BLOCK - from;
    let ms = await doc.read(from, to), staves = doc.staves;
    if (part) { const pv = eng.partView(doc.staves, ms, part); ms = pv.measures; staves = pv.staves; }
    { const vp = viewPlan(staves, hdr0, view); ms = viewMeasures(ms, vp); staves = vp.staves; }
    const sts = resolveStatesX(ms, staves); eng.sp = geo.sp;
    const preps = eng.prepBlock(ms, sts, off, staves), systems = eng.layoutBlock(preps, staves, geo.cw, b === 0), verses = eng.verseCount(preps, staves);
    const ext = eng.extents(preps, staves, verses), spans = eng.collectSpans(preps), L = { preps, staves, verses, ext, spans, total: doc.count };
    for (let i = 0; i < systems.length; i++) {
      const sys = systems[i], h = eng.systemHeightOf({ ...L, sys }, sys);
      if (y > 0 && ((sys.pb && !(page === 0 && y <= firstY)) || y + h > geo.ch)) {
        await flush(); page++; y = 0; if (page >= MAX_PAGES) { complete = false; stop = true; break; }
        if (page + 1 > range.last) { complete = false; stop = true; break; }
        cur = open(page); curNo = page;
      }
      if (page === 0 && y === 0 && geo.titleH && !geo.titled) { y = geo.titleH; geo.titled = true; }
      if (cur) { eng.sp = geo.sp; hits.events.length = hits.measures.length = hits.systems.length = 0; eng.drawSystem(cur, { ...L, sys, sysIndex: drawn++ }, x0(page), geo.mt + y, geo.cw, { sel: new Set(), hits }); }
      y += h + geo.sysgap;
    }
  }
  if (!stop || cur) await flush();
  return { pages: page + 1, complete };
}

export async function countPages(doc, opts, run = {}) {
  const o = normalizeExportOptions({ ...opts, pages: '' }, doc.hdr); let n = 0;
  const r = await paginate(doc, o, { begin: () => null, end: async () => { } }, run); n = r.pages; return n;
}

// ---------------------------------------------------------------- fonts
async function fetchBytes(url) { const r = await fetch(url); if (!r.ok) throw new Error('font fetch'); return new Uint8Array(await r.arrayBuffer()); }
export const defaultFontLoaders = () => ({
  otf: () => fetchBytes(new URL('../../assets/fonts/Bravura.otf', import.meta.url).href),
  woff2: () => fetchBytes(new URL('../../assets/fonts/Bravura.woff2', import.meta.url).href),
});
function b64(u8) { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); }
let canvasFontReady = false;
async function ensureCanvasFont(woff2) {
  if (canvasFontReady || typeof FontFace === 'undefined') return; const face = new FontFace('Bravura', woff2.slice().buffer); await face.load(); (globalThis.document ? document.fonts : self.fonts).add(face); canvasFontReady = true;
}

// ---------------------------------------------------------------- the export itself
// run = { fonts: {otf(), woff2()}, signal, onProgress(fraction, page), onPage({index, page, name, blob|text}) }
// PDF: returns { blob, pages, notes }. PNG/SVG: each wanted page goes to onPage and is dropped; returns { pages, files, notes }.
export async function exportScore(doc, opts, run = {}) {
  const o = normalizeExportOptions(opts, doc.hdr), notes = [...o.notes], fonts = { ...defaultFontLoaders(), ...(run.fonts || {}) };
  const range = parsePageRange(o.pages); if (range.bad.length) notes.push('Some page numbers were not understood and were ignored: ' + range.bad.join(', ') + '.');
  const base = String(doc.hdr.title || doc.title || 'score').replace(/[\\/:*?"<>|]+/g, '_').trim() || 'score';
  const common = { signal: run.signal, onProgress: run.onProgress };
  if (o.format === 'pdf') {
    const otf = await fonts.otf(), pdf = new PdfDoc(otf, { title: doc.hdr.title, composer: doc.hdr.composer }); let wmm = o.wmm, hmm = o.hmm, count = 0;
    const r = await paginate(doc, o, {
      begin: (p, geo) => { wmm = geo.wmm; hmm = geo.hmm; return pdf.newPage(geo.wmm, geo.hmm, '#fff', geo.W, geo.H); },
      end: async (p, ctx, geo) => { await pdf.addPage(ctx, geo.wmm, geo.hmm); count++; },
    }, common);
    if (!count) { notes.push('That page range has no pages in this score (it has ' + r.pages + ').'); return { blob: null, pages: r.pages, notes }; }
    return { blob: await pdf.finish(), pages: r.pages, written: count, notes, name: base + '.pdf' };
  }
  if (o.format === 'svg') {
    const css = "@font-face{font-family:'Bravura';src:url(data:font/woff2;base64," + b64(await fonts.woff2()) + ") format('woff2')}"; let files = 0;
    const r = await paginate(doc, o, { begin: (p, geo) => new SvgCtx(geo.W, geo.H, css, '#fff'), end: async (p, ctx) => { files++; await run.onPage?.({ index: files - 1, page: p + 1, name: `${base}-p${p + 1}.svg`, text: ctx.toString(), type: 'image/svg+xml' }); } }, common);
    return { pages: r.pages, written: files, notes };
  }
  // PNG
  const woff2 = await fonts.woff2(); await ensureCanvasFont(woff2);
  let sc = o.dpi / 96; const wpx0 = o.wmm * PX_PER_MM, hpx0 = o.hmm * PX_PER_MM;
  if (wpx0 * hpx0 * sc * sc > MAX_PNG_PIXELS) { sc = Math.sqrt(MAX_PNG_PIXELS / (wpx0 * hpx0)); notes.push(`That resolution makes pictures too large for this browser, so ${Math.floor(sc * 96)} dpi was used instead.`); }
  const mk = (w, h) => typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(w, h) : Object.assign(document.createElement('canvas'), { width: w, height: h });
  let files = 0; const cvs = new WeakMap();
  const r = await paginate(doc, o, {
    begin: (p, geo) => { const c = mk(Math.round(geo.W * sc), Math.round(geo.H * sc)), g = c.getContext('2d'); g.setTransform(sc, 0, 0, sc, 0, 0); g.fillStyle = '#fff'; g.fillRect(0, 0, geo.W, geo.H); cvs.set(g, c); return g; },
    end: async (p, g) => { const c = cvs.get(g), blob = c.convertToBlob ? await c.convertToBlob({ type: 'image/png' }) : await new Promise(res => c.toBlob(res, 'image/png')); c.width = c.height = 1; files++; await run.onPage?.({ index: files - 1, page: p + 1, name: `${base}-p${p + 1}.png`, blob, type: 'image/png' }); },
  }, common);
  return { pages: r.pages, written: files, notes };
}
