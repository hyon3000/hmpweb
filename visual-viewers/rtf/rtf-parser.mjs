// Resumable RTF tokenizer and document model. Own MIT code written from the public RTF Specification 1.9.1.
// Bytes are read in blocks; the parser never recurses (its group stack is an array, capped at MAX_DEPTH).
// Windows: the document is cut into parts at token starts (never inside tables, footnotes, pictures or
// field instructions) so that each part can be re-read later from a small JSON snapshot.
import {codePageOf, decodeHighBytes, symbolAscii, formatNumber, bulletGlyph, colorCss, fontInfo} from './rtf-tables.mjs';
import {bmpFileHeader} from '../rebuild/common/bytes.mjs?v=2922f7f6';
import {TW_PER_PX, PX_PER_INCH, HIMETRIC_PER_INCH} from '../office-region/office-units.mjs?v=effa3dc7';

export const WIN_BYTES = 262144;
export const WIN_EVENTS = 300;
export const MAX_DEPTH = 1000;
const PIC_MAX = 24 * 1024 * 1024;
const PIC_BLOCK = 65536;

const TEXT = 0, ESC = 1, CW = 2, NUM = 3, HEX1 = 4, HEX2 = 5, BIN = 6;
const BUF = new Set(['fonttbl', 'colortbl', 'stylesheet', 'info', 'listtable', 'listoverridetable', 'leveltext', 'listtext', 'fldinst']);
const NOCUT = new Set(['object', 'footnote', 'pict', 'fldinst', 'leveltext', 'listtext', 'fonttbl', 'colortbl',
  'stylesheet', 'info', 'listtable', 'listoverridetable']);
const SKIP = new Set(['shp', 'shprslt', 'nonshppict', 'pgdsctbl', 'datastore', 'themedata', 'colorschememapping',
  'latentstyles', 'rsidtbl', 'generator', 'xmlnstbl', 'mmathPr', 'revtbl', 'filetbl', 'docvar', 'annotation', 'atnid',
  'atnauthor', 'atndate', 'atnref', 'do', 'dptxbxtext', 'wgrffmtfilter', 'fldtype', 'hlinkbase', 'ud', 'header',
  'headerl', 'headerr', 'headerf', 'footer', 'footerl', 'footerr', 'footerf', 'objdata', 'objclass', 'objname',
  'objalias', 'pn', 'pntxta', 'pntxtb', 'listname', 'nesttableprops', 'nonesttables', 'ftnsep', 'ftnsepc', 'aftnsep', 'aftnsepc', 'xe', 'tc',
  'fname', 'mhtmltag', 'password', 'protend', 'shpinst']);
const SPECIAL = {lquote: 0x2018, rquote: 0x2019, ldblquote: 0x201C, rdblquote: 0x201D, bullet: 0x2022,
  endash: 0x2013, emdash: 0x2014, emspace: 0x2003, enspace: 0x2002, qmspace: 0x2005, tab: 9, line: 10,
  zwj: -1, zwnj: -1, ltrmark: -1, rtlmark: -1, ltrch: -1, rtlch: -1, ldblquote2: -1};
const UL_WORDS = new Set(['uld', 'uldb', 'ulw', 'ulth', 'ulthd', 'ulthdash', 'ulthdashd', 'ulthdashdd', 'ulhwave',
  'ulwave', 'ulhair', 'ulldash', 'uldash', 'uldashd', 'uldashdd', 'ulth']);
const MIME = {png: 'image/png', jpeg: 'image/jpeg', dib: 'image/bmp', emf: 'image/emf', wmf: 'image/wmf'};
const PH = 256;

function freshState() {
  return {dest: 'body', od: 0, star: 0, uc: 1, sk: 0, f: 0, fs: 24, b: 0, i: 0, ul: 0, st: 0, sup: 0, sub: 0,
    caps: 0, scaps: 0, hid: 0, cf: 0, cb: 0, link: '', a: 0, li: 0, ri: 0, fi: 0, sb: 0, sa: 0, sl: 0, slm: 0,
    ls: 0, ilvl: 0, intbl: 0, om: 0, sn: 0};
}

function isBuf(d) {
  return BUF.has(d) || (d.charCodeAt(0) === 109 && d.charCodeAt(1) === 58); // 'm:' meta keys
}
function hexVal(c) {
  if (c >= 48 && c <= 57) return c - 48;
  if (c >= 97 && c <= 102) return c - 87;
  if (c >= 65 && c <= 70) return c - 55;
  return -1;
}
function isLetter(c) {
  return (c >= 65 && c <= 90) || (c >= 97 && c <= 122);
}

export class RtfParser {
  constructor(T, opts = {}) {
    this.T = T;
    this.collect = !!opts.collect;
    this.plain = !!opts.plain;
    this.sink = opts.sink || null;
    this.st = freshState();
    this.stack = [];
    this.mode = TEXT;
    this.word = '';
    this.num = '';
    this.hexv = 0;
    this.binRem = 0;
    this.hi = [];
    this.hexPend = false;   // hi holds bytes of a hex escape (a DBCS lead waiting for its trail)
    this.labelTaken = false; // the list label of the current paragraph was already taken at a window cut
    this.txt = '';
    this.dbuf = '';
    this.cur = null;
    this.hasCur = false;
    this.cpFlag = 0;
    this.rowOpen = false;
    this.rowDefs = [];
    this.cellBlocks = [];
    this.cellIdx = 0;
    this.pend = {};
    this.bsel = '';
    this.prevX = 0;
    this.wev = 0;
    this.fnNo = 0;
    this.fnSaved = [];
    this.pendFn = [];
    this.pic = null;
    this.picCount = 0;
    this.counters = {};
    this.fieldUrl = '';
    this.pLabel = null;
    this.cR = 0; this.cG = 0; this.cB = 0; this.cH = 0;
    this.fid = 0; this.fcs = 0; this.fcp = 0;
    this.styleNo = 0;
    this.curList = -1; this.curLevel = -1; this.curOv = -1;
    this.error = '';
    this.boundaryAbs = -1;
    this.winStart = 0;
    this.blobs = opts.blobs || [];
    this.warn = new Set();
  }

  static restore(snap, start, opts) {
    const p = new RtfParser(opts.T, opts);
    p.winStart = start;
    if (snap) {
      const s = JSON.parse(snap);
      p.st = s.s; p.stack = s.k; p.cpFlag = s.c | 0; p.fnNo = s.n | 0;
      p.counters = s.l || {}; p.fieldUrl = s.u || ''; p.picCount = s.o | 0; p.pLabel = s.q || null;
      p.hi = s.h || []; p.hexPend = p.hi.length > 0; p.labelTaken = !!s.t;
    }
    return p;
  }

  snapshot() {
    return JSON.stringify({s: this.st, k: this.stack, c: this.cpFlag, n: this.fnNo, l: this.counters,
      u: this.fieldUrl, o: this.picCount, q: this.pLabel, h: this.hi, t: this.labelTaken});
  }

  canCut() {
    const d = this.st.dest;
    if (d !== 'body' && d !== 'skip') return false;
    if (this.rowOpen || this.st.sk > 0 || this.st.star) return false;
    for (const s of this.stack) if (NOCUT.has(s.dest)) return false;
    return true;
  }

  // Feeds one block of bytes. Returns 0 (continue), 1 (window boundary at boundaryAbs), 2 (stopped: error).
  feed(u8, from, to, base) {
    let i = from;
    while (i < to) {
      switch (this.mode) {
        case TEXT: {
          const c = u8[i];
          if (c === 92 || c === 123 || c === 125) {
            if ((base + i - this.winStart >= WIN_BYTES || this.wev >= WIN_EVENTS) && this.canCut()) {
              this.boundaryAbs = base + i;
              return 1;
            }
            // A backslash does not flush here: ESC flushes unless it is a hex escape, so DBCS byte pairs stay together.
            if (c === 92) { this.mode = ESC; i++; break; }
            this.flushText();
            if (c === 123) { this.openGroup(); if (this.error) return 2; }
            else this.closeGroup();
            i++;
            break;
          }
          let j = i + 1;
          while (j < to) {
            const d = u8[j];
            if (d === 92 || d === 123 || d === 125) break;
            j++;
          }
          this.textBytes(u8, i, j);
          i = j;
          break;
        }
        case ESC: {
          const c = u8[i];
          if (c === 39) { this.mode = HEX1; i++; break; }
          this.flushText();
          if (isLetter(c)) { this.word = String.fromCharCode(c); this.mode = CW; i++; }
          else if (c === 42) { this.st.star = 1; this.mode = TEXT; i++; }
          else if (c === 10 || c === 13) { this.mode = TEXT; i++; this.emitParagraph(); }
          else {
            this.mode = TEXT; i++;
            if (c === 126) this.emitChar(0xA0);
            else if (c === 95) this.emitChar(0x2011);
            else if (c === 123 || c === 125 || c === 92) this.emitChar(c);
          }
          break;
        }
        case CW: {
          const c = u8[i];
          if (isLetter(c)) { if (this.word.length < 32) this.word += String.fromCharCode(c); i++; }
          else if (c === 45 || (c >= 48 && c <= 57)) { this.num = c === 45 ? '-' : String.fromCharCode(c); this.mode = NUM; i++; }
          else {
            this.mode = TEXT;
            const w = this.word; this.word = '';
            this.doCW(w, undefined);
            if (c === 32) i++;
          }
          break;
        }
        case NUM: {
          const c = u8[i];
          if (c >= 48 && c <= 57) { if (this.num.length < 12) this.num += String.fromCharCode(c); i++; }
          else {
            this.mode = TEXT;
            const w = this.word; this.word = '';
            const n = this.num; this.num = '';
            const v = (n === '-' || n === '') ? undefined : parseInt(n, 10);
            this.doCW(w, v);
            if (c === 32) i++;
          }
          break;
        }
        case HEX1: {
          const v = hexVal(u8[i]);
          if (v < 0) { this.mode = TEXT; break; }
          this.hexv = v; this.mode = HEX2; i++;
          break;
        }
        case HEX2: {
          const v = hexVal(u8[i]);
          this.mode = TEXT;
          if (v < 0) break;
          this.hexByte(this.hexv * 16 + v);
          i++;
          break;
        }
        case BIN: {
          const n = Math.min(this.binRem, to - i);
          if (this.st.dest === 'pict' && this.collect) for (let k = 0; k < n; k++) this.picPush(u8[i + k]);
          i += n; this.binRem -= n;
          if (this.binRem <= 0) this.mode = TEXT;
          break;
        }
      }
    }
    return 0;
  }

  textBytes(u8, i, j) {
    const st = this.st;
    if (st.sk > 0) {
      while (i < j && st.sk > 0) { st.sk--; i++; }
      if (i >= j) return;
    }
    const d = st.dest;
    if (d === 'pict') {
      if (!this.collect) return;
      for (let k = i; k < j; k++) {
        const v = hexVal(u8[k]);
        if (v < 0) continue;
        const pic = this.pic;
        if (!pic) return;
        if (pic.pn < 0) pic.pn = v; else { this.picPush(pic.pn * 16 + v); pic.pn = -1; }
      }
      return;
    }
    if (d === 'skip') return;
    const buf = isBuf(d);
    if (!buf && !this.collect) {
      // Scan mode builds no text, but keeps the same pending bytes (hi) and paragraph flag as the rendering pass,
      // so window cuts and their snapshots match it.
      for (let k = i; k < j; k++) {
        const c = u8[k];
        if (c >= 0x80) { this.hi.push(c); this.hasCur = true; }
        else if (c >= 0x20 || c === 9) { if (this.hi.length) { this.hi.length = 0; this.hexPend = false; } this.hasCur = true; }
      }
      return;
    }
    for (let k = i; k < j; k++) {
      const c = u8[k];
      if (c >= 0x80) this.hi.push(c);
      else if (c === 59 && buf) this.semicolon(d);
      else if (c >= 0x20 || c === 9) this.addChar(c);
    }
  }

  hexByte(b) {
    const st = this.st;
    if (st.sk > 0) { st.sk--; return; }
    const d = st.dest;
    if (d === 'pict' || d === 'skip') return;
    this.hexPend = true;
    this.hi.push(b);
  }

  addChar(code) {
    if (this.hi.length) this.decodeHi();
    const d = this.st.dest;
    if (isBuf(d)) { this.dbuf += String.fromCharCode(code); return; }
    if (d === 'pict' || d === 'skip') return;
    this.hasCur = true;
    if (this.collect) this.txt += String.fromCharCode(code);
  }

  emitChar(code) {
    if (this.st.sk > 0) { this.st.sk--; return; }
    this.addChar(code);
  }

  decodeHi() {
    const st = this.st;
    this.hexPend = false;
    if (!this.collect && !isBuf(st.dest)) { this.hi.length = 0; this.hasCur = true; return; }   // scan mode: no text is built
    const font = fontInfo(this.T, st.f);
    const cp = font && font.cp ? font.cp : codePageOf(font ? font.cs : 0, this.T.doc.cp);
    const text = decodeHighBytes(this.hi, cp, font ? font.cs : 0, font ? font.n : '');
    this.hi.length = 0;
    if (isBuf(st.dest)) this.dbuf += text;
    else if (this.collect) this.txt += text;
  }

  flushText() {
    if (this.hi.length) this.decodeHi();
    if (this.txt) {
      if (this.st.hid) this.hasCur = true;
      else this.pushRun(this.plain ? {s: this.txt} : this.runProps(this.txt));
      this.txt = '';
    }
  }

  runProps(text) {
    const st = this.st, T = this.T;
    const r = {s: text};
    let f = 0;
    if (st.b) f |= 1;
    if (st.i) f |= 2;
    if (st.ul) f |= 4;
    if (st.st) f |= 8;
    if (st.sup) f |= 16;
    if (st.sub) f |= 32;
    if (st.caps) f |= 64;
    if (st.scaps) f |= 128;
    if (f) r.f = f;
    if (st.cf) { const c = colorCss(T.colors[st.cf]); if (c) r.c = c; }
    if (st.cb) { const c = colorCss(T.colors[st.cb]); if (c) r.g = c; }
    const fi = fontInfo(T, st.f);
    if (fi && fi.n) r.n = fi.n;
    if (st.fs !== 24) r.z = st.fs;
    if (st.link) r.k = st.link;
    return r;
  }

  // Adds a run to the current paragraph (collect) or just marks the paragraph as non-empty (scan).
  pushRun(r) {
    this.hasCur = true;
    if (!this.collect) return;
    if (!this.cur) this.cur = {t: 'p', rs: []};
    this.cur.rs.push(r);
  }

  semicolon(d) {
    this.flushText();
    const T = this.T;
    if (d === 'fonttbl') {
      T.fonts.set(this.fid, {n: this.dbuf.trim(), cs: this.fcs, cp: this.fcp});
    } else if (d === 'colortbl') {
      T.colors.push(this.cH ? [this.cR, this.cG, this.cB] : null);
      this.cR = 0; this.cG = 0; this.cB = 0; this.cH = 0;
    } else if (d === 'stylesheet') {
      if (this.styleNo) {
        const s = this.st;
        T.styles.set(this.styleNo, {n: this.dbuf.trim(), p: {b: s.b, i: s.i, fs: s.fs, f: s.f, cf: s.cf, a: s.a, li: s.li, ri: s.ri, fi: s.fi, sb: s.sb, sa: s.sa}});
      }
    } else if (d === 'leveltext') {
      const L = T.lists[this.curList];
      if (L && L.lv[this.curLevel]) L.lv[this.curLevel].tx = this.dbuf.slice(0, 64);
    } else {
      // ';' is literal text in listtext and fldinst; elsewhere it must not leave text behind for the next destination.
      if (d === 'listtext' || d === 'fldinst') this.dbuf += ';';
      else this.dbuf = '';
      return;
    }
    this.dbuf = '';
  }

  setDest(name, own) {
    // A buffered destination collects only its own text: drop leftovers from an earlier destination.
    if (isBuf(name)) this.dbuf = '';
    this.st.dest = name;
    this.st.od = own ? 1 : 0;
  }

  openGroup() {
    if (this.stack.length >= MAX_DEPTH) { this.error = 'This file is nested too deeply to show past this point.'; return; }
    this.flushText();
    this.stack.push(this.st);
    this.st = {...this.st, star: 0, od: 0, sk: 0};
  }

  closeGroup() {
    this.flushText();
    if (!this.stack.length) { this.warn.add('extra'); return; }
    const s = this.st;
    if (s.od) this.ownedEnd(s);
    this.st = this.stack.pop();
  }

  ownedEnd(s) {
    const T = this.T;
    switch (s.dest) {
      case 'footnote': {
        this.flushText();
        if (this.hasCur && this.collect) {
          const p = this.cur || {t: 'p', rs: []};
          p.fn = 1;
          this.pendFn.push(p);
        }
        const sv = this.fnSaved.pop();
        this.cur = sv ? sv.c : null;
        this.hasCur = sv ? sv.h : false;
        return;
      }
      case 'pict': this.finishPict(); return;
      case 'object': if (s.om === this.picCount) this.pushRun({s: '[Embedded object]', f: PH}); return;
      case 'fldinst': {
        const m = /^\s*HYPERLINK\s+(?:"([^"]{1,2048})"|(\S{1,2048}))/i.exec(this.dbuf);
        let url = m ? (m[1] || m[2] || '').trim() : '';
        if (!/^(https?:\/\/|mailto:)/i.test(url)) url = '';
        this.fieldUrl = url;
        this.dbuf = '';
        return;
      }
      case 'listtext': {
        const t = this.dbuf.replace(/[\u0000-\u001f]/g, '').trim();
        this.pLabel = t ? t.slice(0, 32) : null;
        this.dbuf = '';
        return;
      }
      default:
        if (s.dest.charCodeAt(0) === 109 && s.dest.charCodeAt(1) === 58) {
          const key = s.dest.slice(2);
          T.meta[key] = this.dbuf.trim().slice(0, 500);
          this.dbuf = '';
        }
    }
  }

  picPush(b) {
    const pic = this.pic;
    if (!pic) return;
    pic.len++;
    if (!this.collect) return;
    if (pic.len > PIC_MAX) { pic.over = true; return; }
    if (!pic.cur) { pic.cur = new Uint8Array(PIC_BLOCK); pic.cn = 0; }
    pic.cur[pic.cn++] = b;
    if (pic.cn === PIC_BLOCK) { pic.chunks.push(pic.cur); pic.cur = null; }
  }

  finishPict() {
    const pic = this.pic;
    this.pic = null;
    this.picCount++;
    if (!this.collect || !pic) { this.pushRun({s: ''}); return; }
    let r;
    if (pic.over) r = {s: '[Picture too large to show here]', f: PH};
    else if (!pic.t || !pic.len) r = {s: '[Picture format not shown]', f: PH};
    else {
      const parts = pic.chunks.slice();
      if (pic.cur) parts.push(pic.cur.subarray(0, pic.cn));
      let blobParts = parts;
      if (pic.t === 'dib') blobParts = [bmpFileHeader(parts.length ? parts[0] : new Uint8Array(0), pic.len), ...parts];
      const blob = new Blob(blobParts, {type: MIME[pic.t] || 'application/octet-stream'});
      const idx = this.blobs.push({blob, kind: pic.t}) - 1;
      r = {img: idx, pi: this.picCount - 1};
      // Without \picwgoal: \picw/\pich are pixels for a DIB bitmap, otherwise HIMETRIC (0.01 mm), which is what
      // the spec says for metafiles and what Word writes for PNG/JPEG blips too.
      const natural = v => pic.t === 'dib' ? v : v * PX_PER_INCH / HIMETRIC_PER_INCH;
      const pxW = pic.gw ? pic.gw / TW_PER_PX * (pic.sx / 100) : pic.pw ? natural(pic.pw) * (pic.sx / 100) : 0;
      const pxH = pic.gh ? pic.gh / TW_PER_PX * (pic.sy / 100) : pic.ph ? natural(pic.ph) * (pic.sy / 100) : 0;
      // \piccropl/t/r/b are twips of the picture's goal size (\picwgoal / \pichgoal, else its own size); what is shown is (goal - crop) * scale. r.cr keeps the cut as shares of the whole picture.
      const goalW = pic.gw || pxW * TW_PER_PX / (pic.sx / 100), goalH = pic.gh || pxH * TW_PER_PX / (pic.sy / 100);
      let cr = null;
      if (goalW > 0 && goalH > 0 && (pic.cl > 0 || pic.ct > 0 || pic.cr > 0 || pic.cb > 0)) {
        const sh = (v, g) => Math.max(0, Math.min(0.9, v / g));
        cr = {l: sh(pic.cl, goalW), t: sh(pic.ct, goalH), r: sh(pic.cr, goalW), b: sh(pic.cb, goalH)};
        if (cr.l + cr.r > 0.95 || cr.t + cr.b > 0.95) cr = null;
      }
      if (cr) { r.cr = cr; if (pxW > 0) r.fw = Math.round(Math.min(pxW, 4096)); if (pxH > 0) r.fh = Math.round(Math.min(pxH, 4096)); }
      if (pxW > 0) r.w = Math.round(Math.min(pxW * (cr ? 1 - cr.l - cr.r : 1), 4096));
      if (pxH > 0) r.h = Math.round(Math.min(pxH * (cr ? 1 - cr.t - cr.b : 1), 4096));
    }
    this.pushRun(r);
  }

  // Paragraph and table emission
  paraProps(p, label) {
    if (label) p.lb = label;
    if (this.plain) return;
    const st = this.st;
    if (st.a) p.a = st.a;
    if (st.li) p.li = st.li;
    if (st.ri) p.ri = st.ri;
    if (st.fi) p.fi = st.fi;
    if (st.sb) p.sb = st.sb;
    if (st.sa) p.sa = st.sa;
    if (st.sl) { p.sl = st.sl; if (st.slm) p.slm = 1; }
  }

  emitBlock(b) {
    if (this.fnSaved.length) { b.fn = 1; this.pendFn.push(b); return; }
    if (this.rowOpen) { (this.cellBlocks[this.cellIdx] ||= []).push(b); return; }
    if (this.sink) this.sink(b);
  }

  flushPend() {
    if (this.fnSaved.length || this.rowOpen || !this.pendFn.length) return;
    const list = this.pendFn; this.pendFn = [];
    if (this.sink) for (const b of list) this.sink(b);
  }

  emitParagraph() {
    this.flushText();
    this.wev++;
    const had = this.hasCur, wasCp = this.cpFlag;
    const cur = this.cur;
    this.cur = null; this.hasCur = false; this.cpFlag = 0;
    const label = this.labelTaken ? '' : this.nextLabel();
    this.labelTaken = false;
    if (!this.collect) return;
    if (!had && wasCp) return;
    const p = cur || {t: 'p', rs: []};
    this.paraProps(p, wasCp ? '' : label);
    this.emitBlock(p);
    this.flushPend();
  }

  nextLabel() {
    const st = this.st;
    const pl = this.pLabel;
    this.pLabel = null;
    if (!st.ls) return pl || '';
    const li = this.listIndexFor(st.ls);
    if (li < 0) return pl || '';
    const L = this.T.lists[li];
    const lvl = Math.min(8, st.ilvl | 0);
    const lv = L.lv[lvl] || {nfc: 0, st: 1, tx: ''};
    const c = this.counters[li] || (this.counters[li] = []);
    const base = c[lvl];
    c[lvl] = (base === undefined || base === null ? (lv.st || 1) - 1 : base) + 1;
    for (let k = lvl + 1; k < 9; k++) c[k] = null;
    // The list definition decides the number (the spec's listtext is only a fallback for readers without lists).
    if (!this.collect) return '';
    return this.levelText(L, c, lvl);
  }

  listIndexFor(ls) {
    const T = this.T;
    let li = T.lsCache.get(ls);
    if (li !== undefined) return li;
    const ov = T.overrides.find(o => o.ls === ls) || null;
    li = -1;
    if (ov && ov.id !== undefined) li = T.lists.findIndex(L => L.id === ov.id);
    T.lsCache.set(ls, li);
    return li;
  }

  levelText(L, c, lvl) {
    const lv = L.lv[lvl] || {nfc: 0, tx: ''};
    if (lv.nfc === 255) return '';
    if (lv.nfc === 23) return bulletGlyph(lv.tx.replace(/[\u0000-\u0008]/g, ''));
    let s = '';
    const tx = lv.tx || '';
    if (!tx) return formatNumber((c[lvl] ?? 1), lv.nfc) + '.';
    for (const ch of tx) {
      const code = ch.charCodeAt(0);
      if (code <= 8) {
        const k = code;
        // A placeholder for a deeper level has no number at this level, so it prints nothing.
        if (k > lvl) continue;
        const dk = L.lv[k] || {nfc: 0, st: 1};
        const v = c[k] ?? ((dk.st || 1) - 1);
        s += formatNumber(v === null ? 1 : v, dk.nfc);
      } else s += ch;
    }
    return s;
  }

  emitPage() {
    this.flushText();
    if (this.hasCur) {
      const p = this.cur || {t: 'p', rs: []};
      this.cur = null; this.hasCur = false;
      this.cpFlag = 1;
      if (this.collect) { this.paraProps(p, ''); this.emitBlock(p); }
    }
    if (this.collect) this.emitBlock({t: 'pb'});
  }

  rowStart() {
    if (this.rowOpen) this.rowEnd();
    this.rowOpen = true;
    this.rowDefs = [];
    this.cellBlocks = [];
    this.cellIdx = 0;
    this.prevX = 0;
    this.pend = {};
    this.bsel = '';
  }

  cellEnd() {
    this.flushText();
    if (this.hasCur) {
      const p = this.cur || {t: 'p', rs: []};
      this.cur = null; this.hasCur = false;
      if (this.collect) { this.paraProps(p, ''); (this.cellBlocks[this.cellIdx] ||= []).push(p); }
    }
    this.cpFlag = 0;
    this.cellIdx++;
  }

  rowEnd() {
    if (!this.rowOpen) return;
    this.flushText();
    if (this.hasCur) this.cellEnd();
    this.rowOpen = false;
    this.wev++;
    if (!this.collect) return;
    const T = this.T;
    const n = Math.max(this.rowDefs.length, this.cellBlocks.length);
    const cells = [];
    for (let k = 0; k < n; k++) {
      const d = this.rowDefs[k] || {w: 0};
      if (d.mg === 'c' && cells.length) {
        const prev = cells[cells.length - 1];
        prev.sp = (prev.sp || 1) + 1;
        prev.w += d.w || 0;
        continue;
      }
      const c = {w: d.w || 0, bl: this.cellBlocks[k] || []};
      if (d.va) c.va = d.va;
      if (d.bg) { const col = colorCss(T.colors[d.bg]); if (col) c.bg = col; }
      if (d.bd) {
        const bd = {};
        for (const side of Object.keys(d.bd)) { const e = d.bd[side]; bd[side] = {s: e.s || 's', w: e.w || 0, c: colorCss(T.colors[e.c])}; }
        c.bd = bd;
      }
      cells.push(c);
    }
    if (this.plain) {
      const text = cells.map(c => c.bl.map(b => (b.lb ? b.lb + ' ' : '') + (b.rs || []).map(r => r.s).join('')).join(' ')).join('\t');
      this.emitBlock({t: 'p', rs: [{s: text}]});
    } else this.emitBlock({t: 'row', cells});
    this.flushPend();
  }

  cellDef(x) {
    if (!this.rowOpen) this.rowStart();
    const d = this.pend;
    d.w = Math.max(0, x - this.prevX);
    this.prevX = Math.max(this.prevX, x);
    this.rowDefs.push(d);
    this.pend = {};
    this.bsel = '';
  }

  finish() {
    this.flushText();
    if (this.rowOpen) this.rowEnd();
    if (this.hasCur) {
      const p = this.cur || {t: 'p', rs: []};
      this.cur = null; this.hasCur = false; this.cpFlag = 0;
      if (this.collect) { this.paraProps(p, ''); this.emitBlock(p); }
    }
    this.flushPend();
    if (this.stack.length) this.warn.add('unclosed');
  }

  // Ends a window at a token start: the partly read paragraph is emitted and continues in the next window.
  finishWindow(abs) {
    // A DBCS lead byte from a hex escape may still wait for its trail byte: it moves to the next part (kept in the
    // snapshot) instead of being decoded alone, so the character is not broken at the cut.
    const carry = this.hexPend ? this.hi.splice(0) : null;
    this.flushText();
    if (carry) this.hi = carry;
    if (this.hasCur) {
      // A list item cut in two keeps its number on the first part; the rest of the item continues without one.
      let lab = '';
      if (this.st.ls && !this.labelTaken && this.listIndexFor(this.st.ls) >= 0) { lab = this.nextLabel(); this.labelTaken = true; }
      const p = this.cur || {t: 'p', rs: []};
      this.cur = null; this.hasCur = false; this.cpFlag = 1;
      if (this.collect) { this.paraProps(p, lab); this.emitBlock(p); }
    } else this.cpFlag = 0;
    this.flushPend();
    this.boundaryAbs = abs;
  }

  // Document structure words (control words with their numeric parameter).
  doCW(w, v) {
    const st = this.st;
    const star = st.star;
    st.star = 0;
    const T = this.T;
    const on = v === undefined ? 1 : (v === 0 ? 0 : 1);
    switch (w) {
      case 'par': this.emitParagraph(); return;
      case 'pard':
        st.a = 0; st.li = 0; st.ri = 0; st.fi = 0; st.sb = 0; st.sa = 0; st.sl = 0; st.slm = 0;
        st.ls = 0; st.ilvl = 0; st.intbl = 0; st.sn = 0; this.bsel = ''; return;
      case 'plain':
        st.f = T.doc.deff; st.fs = 24; st.b = 0; st.i = 0; st.ul = 0; st.st = 0; st.sup = 0; st.sub = 0;
        st.caps = 0; st.scaps = 0; st.hid = 0; st.cf = 0; st.cb = 0; st.link = ''; return;
      case 'page': this.emitPage(); return;
      case 'sect': case 'sectd': case 'column': case 'nosectd': return;
      case 'row': this.rowEnd(); return;
      case 'cell': if (!this.rowOpen) this.rowStart(); this.cellEnd(); return;
      case 'nestcell': case 'nestrow': {
        // Nested tables are flattened into the enclosing cell: keep the inner paragraph, do not start a new cell.
        if (this.rowOpen && this.hasCur) {
          this.flushText();
          const p = this.cur || {t: 'p', rs: []};
          this.cur = null; this.hasCur = false;
          if (this.collect) { this.paraProps(p, ''); (this.cellBlocks[this.cellIdx] ||= []).push(p); }
        }
        return;
      }
      case 'trowd': this.rowStart(); return;
      case 'cellx': this.cellDef(v || 0); return;
      case 'trleft': if (this.rowOpen && !this.rowDefs.length) this.prevX = v || 0; return;
      case 'intbl': st.intbl = 1; return;
      case 'clmgf': this.pend.mg = 'f'; return;
      case 'clmrg': this.pend.mg = 'c'; return;
      case 'clvmgf': this.pend.vm = 'f'; return;
      case 'clvmrg': this.pend.vm = 'c'; return;
      case 'clbrdrt': case 'clbrdrb': case 'clbrdrl': case 'clbrdrr': this.bsel = w.slice(-1); return;
      case 'clvertalt': this.pend.va = 'top'; return;
      case 'clvertalc': this.pend.va = 'middle'; return;
      case 'clvertalb': this.pend.va = 'bottom'; return;
      case 'clcbpat': this.pend.bg = v || 0; return;
      case 'brdrs': case 'brdrth': case 'brdrdb': case 'brdrdot': case 'brdrdash': case 'brdrhair':
      case 'brdrtriple': case 'brdrnone': case 'brdrdashsm': case 'brdrdashd': case 'brdrdashdd': case 'brdrinset':
      case 'brdroutset': case 'brdrtnthsg': case 'brdrthtnsg':
        if (this.bsel) { const bd = (this.pend.bd ||= {}); bd[this.bsel] = {...(bd[this.bsel] || {w: 0, c: 0}), s: w.slice(4)}; }
        return;
      case 'brdrw':
        if (this.bsel) { const bd = (this.pend.bd ||= {}); bd[this.bsel] = {...(bd[this.bsel] || {s: 's', c: 0}), w: v || 0}; }
        return;
      case 'brdrcf':
        if (this.bsel) { const bd = (this.pend.bd ||= {}); bd[this.bsel] = {...(bd[this.bsel] || {s: 's', w: 0}), c: v || 0}; }
        return;
      case 'ql': st.a = 0; return;
      case 'qc': st.a = 1; return;
      case 'qr': st.a = 2; return;
      case 'qj': case 'qd': st.a = 3; return;
      case 'li': st.li = Math.max(0, v || 0); return;
      case 'ri': st.ri = v || 0; return;
      case 'fi': st.fi = v || 0; return;
      case 'sb': st.sb = Math.max(0, v || 0); return;
      case 'sa': st.sa = Math.max(0, v || 0); return;
      case 'sl': st.sl = v || 0; return;
      case 'slmult': st.slm = on; return;
      case 'ls':
        if (st.dest === 'listoverridetable' && this.curOv >= 0) T.overrides[this.curOv].ls = v || 0;
        else st.ls = v || 0;
        return;
      case 'ilvl': st.ilvl = Math.min(8, v || 0); return;
      case 's':
        if (st.dest === 'stylesheet') { this.styleNo = v || 0; return; }
        st.sn = v || 0;
        { const sty = T.styles.get(v || 0); if (sty) Object.assign(st, sty.p); }
        return;
      case 'b': st.b = on; return;
      case 'i': st.i = on; return;
      case 'ulnone': st.ul = 0; return;
      case 'ulc': return;
      case 'strike': case 'striked': st.st = w === 'striked' ? 1 : on; return;
      case 'v': st.hid = on; return;
      case 'super': st.sup = 1; st.sub = 0; return;
      case 'sub': st.sub = 1; st.sup = 0; return;
      case 'nosupersub': st.sup = 0; st.sub = 0; return;
      case 'caps': st.caps = on; return;
      case 'scaps': st.scaps = on; return;
      case 'fs': st.fs = v || 24; return;
      case 'cf': st.cf = v || 0; return;
      case 'cb': case 'highlight': st.cb = v || 0; return;
      case 'uc': st.uc = v === undefined ? 1 : Math.max(0, v); return;
      case 'u': {
        if (v === undefined) return;
        const code = v < 0 ? v + 65536 : v;
        this.addChar(code);
        st.sk = st.uc;
        return;
      }
      case 'ansi': T.doc.cp = 1252; return;
      case 'mac': T.doc.cp = 10000; return;
      case 'pc': T.doc.cp = 437; return;
      case 'pca': T.doc.cp = 850; return;
      case 'ansicpg': if (v) T.doc.cp = v; return;
      case 'deff': T.doc.deff = v || 0; st.f = v || 0; return;
      case 'f':
        if (st.dest === 'fonttbl') { this.fid = v || 0; this.fcs = 0; this.fcp = 0; }
        else st.f = v || 0;
        return;
      case 'fcharset': if (st.dest === 'fonttbl') this.fcs = v || 0; return;
      case 'cpg': if (st.dest === 'fonttbl') this.fcp = v || 0; return;
      case 'red': this.cR = v || 0; this.cH = 1; return;
      case 'green': this.cG = v || 0; this.cH = 1; return;
      case 'blue': this.cB = v || 0; this.cH = 1; return;
      case 'paperw': T.doc.pw = v || T.doc.pw; return;
      case 'paperh': T.doc.ph = v || T.doc.ph; return;
      case 'margl': T.doc.ml = v || 0; return;
      case 'margr': T.doc.mr = v || 0; return;
      case 'margt': T.doc.mt = v || 0; return;
      case 'margb': T.doc.mb = v || 0; return;
      case 'tab': this.emitChar(9); return;
      case 'line': this.emitChar(10); return;
      case 'bin': if (v && v > 0) { this.mode = BIN; this.binRem = v; } return;
      case 'lquote': case 'rquote': case 'ldblquote': case 'rdblquote': case 'bullet': case 'endash':
      case 'emdash': case 'emspace': case 'enspace': case 'qmspace':
        if (SPECIAL[w] > 0) this.emitChar(SPECIAL[w]);
        return;
      case 'pict':
        this.setDest('pict', 1);
        this.pic = {t: '', gw: 0, gh: 0, pw: 0, ph: 0, sx: 100, sy: 100, cl: 0, ct: 0, cr: 0, cb: 0, chunks: [], cur: null, cn: 0, len: 0, over: false, pn: -1};
        return;
      case 'pngblip': if (this.pic) this.pic.t = 'png'; return;
      case 'jpegblip': case 'jpgblip': if (this.pic) this.pic.t = 'jpeg'; return;
      case 'emfblip': if (this.pic) this.pic.t = 'emf'; return;
      case 'wmetafile': if (this.pic) this.pic.t = 'wmf'; return;
      case 'dibitmap': case 'wbitmap': if (this.pic) this.pic.t = 'dib'; return;
      case 'macpict': if (this.pic) this.pic.t = 'mac'; return;
      case 'picw': if (this.pic) this.pic.pw = v || 0; return;
      case 'pich': if (this.pic) this.pic.ph = v || 0; return;
      case 'picwgoal': if (this.pic) this.pic.gw = v || 0; return;
      case 'pichgoal': if (this.pic) this.pic.gh = v || 0; return;
      case 'piccropl': if (this.pic) this.pic.cl = v || 0; return;
      case 'piccropt': if (this.pic) this.pic.ct = v || 0; return;
      case 'piccropr': if (this.pic) this.pic.cr = v || 0; return;
      case 'piccropb': if (this.pic) this.pic.cb = v || 0; return;
      case 'picscalex': if (this.pic) this.pic.sx = v || 100; return;
      case 'picscaley': if (this.pic) this.pic.sy = v || 100; return;
      case 'object': this.setDest('object', 1); st.om = this.picCount; return;
      case 'objdata': this.setDest('skip', 0); return;
      case 'footnote': {
        this.flushText();
        this.fnNo++;
        this.pushRun({s: String(this.fnNo), f: 16});
        this.setDest('footnote', 1);
        this.fnSaved.push({c: this.cur, h: this.hasCur});
        this.cur = null; this.hasCur = false;
        return;
      }
      case 'field': this.fieldUrl = ''; return;
      case 'fldinst': this.setDest('fldinst', 1); return;
      case 'fldrslt': if (this.fieldUrl) st.link = this.fieldUrl; return;
      case 'listtext': case 'pntext': this.setDest('listtext', 1); return;
      case 'leveltext': this.setDest('leveltext', 0); return;
      case 'fonttbl': case 'colortbl': case 'stylesheet': case 'listtable': case 'listoverridetable': case 'info': {
        if (T.seen[w]) { this.setDest('skip', 0); return; }
        T.seen[w] = 1;
        this.setDest(w, 0);
        return;
      }
      case 'shppict': case 'shptxt': this.setDest('body', 0); return;
      case 'title': case 'subject': case 'author': case 'keywords': case 'company': case 'manager': case 'category': case 'operator':
        if (st.dest === 'info') this.setDest('m:' + w, 1);
        return;
      case 'list':
        if (st.dest === 'listtable') { T.lists.push({id: -1, lv: []}); this.curList = T.lists.length - 1; T.lsCache.clear(); }
        return;
      case 'listid':
        if (st.dest === 'listoverridetable' && this.curOv >= 0) T.overrides[this.curOv].id = v;
        else if (this.curList >= 0) T.lists[this.curList].id = v;
        T.lsCache.clear();
        return;
      case 'listlevel':
        if (this.curList >= 0) { T.lists[this.curList].lv.push({nfc: 0, st: 1, tx: ''}); this.curLevel = T.lists[this.curList].lv.length - 1; }
        return;
      case 'levelnfc': if (this.curList >= 0 && T.lists[this.curList].lv[this.curLevel]) T.lists[this.curList].lv[this.curLevel].nfc = v || 0; return;
      case 'levelstartat': if (this.curList >= 0 && T.lists[this.curList].lv[this.curLevel]) T.lists[this.curList].lv[this.curLevel].st = v || 1; return;
      case 'listoverride': T.overrides.push({id: -1, ls: -1}); this.curOv = T.overrides.length - 1; T.lsCache.clear(); return;
      case 'rtf': case 'pntxtb': return;
      default:
        if (w.startsWith('ul') && w !== 'ulc') { st.ul = on; return; }
        if (SPECIAL[w] !== undefined && SPECIAL[w] > 0) { this.emitChar(SPECIAL[w]); return; }
        if (SKIP.has(w)) { st.dest = 'skip'; st.od = 0; return; }
        if (star) st.dest = 'skip';
        return;
    }
  }
}

// Helper for the window driver: text (plain) of a paragraph or row block.
export function blockText(b) {
  if (!b) return '';
  if (b.t === 'pb') return '\f';
  if (b.t === 'row') return b.cells.map(c => c.bl.map(blockText).join('\n')).join('\t');
  return (b.rs || []).map(r => (r.s || '')).join('');
}
