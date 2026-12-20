// HMP PDF writer (MIT, HMP-written from ISO 32000-1 public structure: header, objects, xref table, trailer).
// Streaming: finished objects are appended to a chunk list; every ~4 MiB the list is folded into a Blob, so the
// writer itself does not hold the whole output as JS memory (browsers may back Blobs by disk).
const enc = new TextEncoder();
export const latin1 = s => { const u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i) & 255; return u; };

export async function deflate(u8) {
  if (typeof CompressionStream === 'undefined') return null; // caller stores raw
  const s = new Blob([u8]).stream().pipeThrough(new CompressionStream('deflate'));
  return new Uint8Array(await new Response(s).arrayBuffer());
}

export const pdfNum = n => { if (!Number.isFinite(n)) return '0'; const r = Math.round(n * 10000) / 10000; return Object.is(r, -0) ? '0' : String(r); };
export const pdfName = s => '/' + String(s).replace(/[^A-Za-z0-9._+-]/g, c => '#' + c.charCodeAt(0).toString(16).padStart(2, '0'));
// Text string: PDFDocEncoding-safe ASCII or UTF-16BE with BOM.
export function pdfTextString(s) {
  if (/^[\x20-\x7e]*$/.test(s)) return '(' + s.replace(/[\\()]/g, '\\$&') + ')';
  let h = 'FEFF'; for (const ch of s) { const c = ch.codePointAt(0); if (c > 0xffff) { const v = c - 0x10000; h += (0xd800 + (v >> 10)).toString(16).padStart(4, '0') + (0xdc00 + (v & 1023)).toString(16).padStart(4, '0'); } else h += c.toString(16).padStart(4, '0'); }
  return '<' + h.toUpperCase() + '>';
}

export class PdfWriter {
  constructor({ flushBytes = 4 * 1024 * 1024, sink = null } = {}) {
    this.blobs = []; this.cur = []; this.curBytes = 0; this.pos = 0; this.flushBytes = flushBytes; this.sink = sink;
    this.offsets = []; // objNum -> offset (index 0 unused)
    this.next = 1; this.peakBuffered = 0;
    this._emit(latin1('%PDF-1.5\n%\xE2\xE3\xCF\xD3\n'));
  }
  _emit(u8) {
    if (this.sink) { this.sink(u8); this.pos += u8.length; return; }
    this.cur.push(u8); this.curBytes += u8.length; this.pos += u8.length;
    if (this.curBytes > this.peakBuffered) this.peakBuffered = this.curBytes;
    if (this.curBytes >= this.flushBytes) { this.blobs.push(new Blob(this.cur)); this.cur = []; this.curBytes = 0; }
  }
  alloc() { return this.next++; }
  // body: string (ASCII PDF syntax). Writes "n 0 obj ... endobj".
  obj(id, body) {
    this.offsets[id] = this.pos;
    this._emit(latin1(id + ' 0 obj\n' + body + '\nendobj\n'));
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
  // Writes xref + trailer; returns a Blob (or null when a sink is used).
  finish(rootId, infoId, idHex) {
    const n = this.next, xrefPos = this.pos;
    let x = 'xref\n0 ' + n + '\n0000000000 65535 f \n';
    for (let i = 1; i < n; i++) {
      if (this.offsets[i] === undefined) throw new Error('PDF writer: object ' + i + ' was allocated but never written');
      x += String(this.offsets[i]).padStart(10, '0') + ' 00000 n \n';
    }
    x += 'trailer\n<< /Size ' + n + ' /Root ' + rootId + ' 0 R' + (infoId ? ' /Info ' + infoId + ' 0 R' : '') + ' /ID [<' + idHex + '> <' + idHex + '>] >>\nstartxref\n' + xrefPos + '\n%%EOF\n';
    this._emit(latin1(x));
    if (this.sink) return null;
    if (this.cur.length) { this.blobs.push(new Blob(this.cur)); this.cur = []; }
    return new Blob(this.blobs, { type: 'application/pdf' });
  }
}
