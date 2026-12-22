// HMP PDF writer (MIT, HMP-written from ISO 32000-1 public structure: header, objects, xref table, trailer).
// Streaming: finished objects are appended to a chunk list; every ~4 MiB the list is folded into a Blob, so the
// writer itself does not hold the whole output as JS memory (browsers may back Blobs by disk).
import { deflate as flateDeflate } from '../../office-region/flate.mjs?v=7806cbf2';
const enc = new TextEncoder();
export const latin1 = s => { const u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i) & 255; return u; };

// zlib-framed deflate (shared implementation: office-region/flate.mjs); null when unsupported or failed, so the caller stores raw.
export const deflate = (u8) => flateDeflate(u8);

export const pdfNum = n => { if (!Number.isFinite(n)) return '0'; const r = Math.round(n * 10000) / 10000; return Object.is(r, -0) ? '0' : String(r); };
// Code point -> UTF-16BE hex (surrogate pair above U+FFFF), for ToUnicode CMaps and text strings.
export const utf16hex = (cp) => { const h = (n) => n.toString(16).padStart(4, '0'); return cp > 0xffff ? h(0xd800 + ((cp - 0x10000) >> 10)) + h(0xdc00 + ((cp - 0x10000) & 1023)) : h(cp); };
export const pdfName = s => '/' + String(s).replace(/[^A-Za-z0-9._+-]/g, c => '#' + c.charCodeAt(0).toString(16).padStart(2, '0'));
// Text string: PDFDocEncoding-safe ASCII or UTF-16BE with BOM.
export function pdfTextString(s) {
  if (/^[\x20-\x7e]*$/.test(s)) return '(' + s.replace(/[\\()]/g, '\\$&') + ')';
  let h = 'FEFF'; for (const ch of s) { const c = ch.codePointAt(0); if (c > 0xffff) { const v = c - 0x10000; h += (0xd800 + (v >> 10)).toString(16).padStart(4, '0') + (0xdc00 + (v & 1023)).toString(16).padStart(4, '0'); } else h += c.toString(16).padStart(4, '0'); }
  return '<' + h.toUpperCase() + '>';
}

// Options: version (header), sink (sync callback per chunk instead of building a Blob), and for an INCREMENTAL UPDATE appended to an
// existing file (ocr-pdf-write.mjs): append:{startNum, startPos} = first new object number and the byte length already in front of us;
// no header is written then and finishAppend() closes the section. Classic xref offsets have 10 digits, so output stops before 1e10 bytes.
export const XREF_LIMIT = 1e10;
export class PdfWriter {
  constructor({ flushBytes = 4 * 1024 * 1024, sink = null, version = '1.5', append = null } = {}) {
    this.blobs = []; this.cur = []; this.curBytes = 0; this.pos = append ? append.startPos : 0; this.flushBytes = flushBytes; this.sink = sink;
    this.offsets = []; // objNum -> offset (index 0 unused)
    this.gens = [];    // objNum -> generation when not 0 (only for replaced objects of an incremental update)
    this.next = append ? append.startNum : 1; this.peakBuffered = 0;
    if (!append) this._emit(latin1('%PDF-' + version + '\n%\xE2\xE3\xCF\xD3\n'));
  }
  _emit(u8) {
    if (this.pos + u8.length >= XREF_LIMIT) throw new Error('PDF exceeds the classic cross-reference size limit.');
    if (this.sink) { this.sink(u8); this.pos += u8.length; return; }
    this.cur.push(u8); this.curBytes += u8.length; this.pos += u8.length;
    if (this.curBytes > this.peakBuffered) this.peakBuffered = this.curBytes;
    if (this.curBytes >= this.flushBytes) { this.blobs.push(new Blob(this.cur)); this.cur = []; this.curBytes = 0; }
  }
  alloc() { return this.next++; }
  // body: string (ASCII PDF syntax). Writes "n 0 obj ... endobj".
  obj(id, body, gen = 0) {
    this.offsets[id] = this.pos; if (gen) this.gens[id] = gen;
    this._emit(latin1(id + ' ' + gen + ' obj\n' + body + '\nendobj\n'));
  }
  // dict: string of entries without << >> and without Length/Filter. data: Uint8Array. compress: boolean
  async stream(id, dictEntries, data, { compress = true } = {}) {
    let body = data, filter = '';
    if (compress && data.length > 64) { const z = await deflate(data); if (z && z.length < data.length) { body = z; filter = '/Filter /FlateDecode '; } }
    this.offsets[id] = this.pos;
    this._emit(latin1(id + ' 0 obj\n<< ' + dictEntries + ' ' + filter + '/Length ' + body.length + ' >>\nstream\n'));
    this._emit(body);
    this._emit(latin1('\nendstream\nendobj\n'));
  }
  // Copies an existing stream unchanged: dictEntries must already describe it (Filter, DecodeParms, ...); /Length is added here.
  rawStream(id, dictEntries, data) {
    this.offsets[id] = this.pos;
    this._emit(latin1(id + ' 0 obj\n<< ' + dictEntries + ' /Length ' + data.length + ' >>\nstream\n'));
    this._emit(data);
    this._emit(latin1('\nendstream\nendobj\n'));
  }
  // Writes xref + trailer; returns a Blob (or null when a sink is used). idHex is optional (no /ID when omitted). extraTrailer: more trailer entries as text (e.g. /Encrypt 5 0 R).
  finish(rootId, infoId, idHex, extraTrailer = '') {
    const n = this.next, xrefPos = this.pos;
    let x = 'xref\n0 ' + n + '\n0000000000 65535 f \n';
    for (let i = 1; i < n; i++) {
      if (this.offsets[i] === undefined) throw new Error('PDF writer: object ' + i + ' was allocated but never written');
      x += String(this.offsets[i]).padStart(10, '0') + ' 00000 n \n';
      if (x.length >= 20480) { this._emit(latin1(x)); x = ''; }   // emitted in pieces: no single huge string for many objects
    }
    x += 'trailer\n<< /Size ' + n + ' /Root ' + rootId + ' 0 R' + (infoId ? ' /Info ' + infoId + ' 0 R' : '') + (idHex ? ' /ID [<' + idHex + '> <' + idHex + '>]' : '') + (extraTrailer ? ' ' + extraTrailer : '') + ' >>\nstartxref\n' + xrefPos + '\n%%EOF\n';
    this._emit(latin1(x));
    return this._done();
  }
  _done() {
    if (this.sink) return null;
    if (this.cur.length) { this.blobs.push(new Blob(this.cur)); this.cur = []; this.curBytes = 0; }
    return new Blob(this.blobs, { type: 'application/pdf' });
  }
  // Closes an incremental update (constructed with append): a cross-reference section for the objects written here, as an xref
  // STREAM when the previous section is one (xrefStream) or a classic table otherwise. trailer: extra trailer entries (/Root ...).
  // Returns a Blob of the appended bytes only (or null with a sink).
  async finishAppend({ prev, xrefStream, trailer }) {
    const xrefPos = this.pos, gen = i => this.gens[i] || 0;
    if (xrefStream) { const xid = this.alloc(); this.offsets[xid] = xrefPos; }
    const nums = []; this.offsets.forEach((o, i) => { if (o !== undefined) nums.push(i); });   // ascending
    if (xrefStream) {
      const xid = this.next - 1, index = [];
      for (const nn of nums) { if (index.length && index[index.length - 2] + index[index.length - 1] === nn) index[index.length - 1]++; else index.push(nn, 1); }
      const data = new Uint8Array(nums.length * 8); let p = 0;
      for (const nn of nums) { data[p++] = 1; let o = this.offsets[nn]; for (let b = 4; b >= 0; b--) { data[p + b] = o % 256; o = Math.floor(o / 256); } p += 5; data[p++] = (gen(nn) >> 8) & 255; data[p++] = gen(nn) & 255; }
      this.offsets[xid] = undefined;   // stream() records it again at the same position
      await this.stream(xid, `/Type /XRef /Size ${this.next} /W [1 5 2] /Index [${index.join(' ')}] ${trailer} /Prev ${prev}`, data.subarray(0, p), { compress: false });
      this._emit(latin1(`startxref\n${xrefPos}\n%%EOF\n`));
    } else {
      let x = 'xref\n'; let i = 0;
      while (i < nums.length) { let j = i; while (j + 1 < nums.length && nums[j + 1] === nums[j] + 1) j++; x += nums[i] + ' ' + (j - i + 1) + '\n'; for (let k = i; k <= j; k++) x += String(this.offsets[nums[k]]).padStart(10, '0') + ' ' + String(gen(nums[k])).padStart(5, '0') + ' n \n'; i = j + 1; }
      x += `trailer\n<< /Size ${this.next} ${trailer} /Prev ${prev} >>\nstartxref\n${xrefPos}\n%%EOF\n`;
      this._emit(latin1(x));
    }
    return this._done();
  }
}
