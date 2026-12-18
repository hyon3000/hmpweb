// Intel HEX / Motorola S-record helpers. Small files: parseIntelHexBytes / parseSRecordBytes (sync).
// Huge files: openHexIndex(blob) builds a sparse line-offset index (one entry per 4096 lines)
// and readRange(address, len) re-parses only the needed chunks. Memory is bounded by the index
// (a few dozen bytes per 4096 lines) plus the requested range.
const HV = new Int8Array(256).fill(-1);
for (let i = 0; i < 10; i++) HV[48 + i] = i;
for (let i = 0; i < 6; i++) { HV[65 + i] = 10 + i; HV[97 + i] = 10 + i; }
const SREC_ADDR = [2, 2, 3, 4, 0, 2, 3, 4, 3, 2];
export const MAX_RANGE = 64 * 1024 * 1024;

// Parse one line [s,e) in format fmt into st. Returns kind: 0 skip, 1 data, 2 start, 3 eof, -1 bad
// st fields: addr (absolute, number), n, buf (decoded bytes), d (data offset in buf), base (ihex state)
function parseLine(b, s, e, fmt, st) {
  while (e > s && (b[e - 1] === 13 || b[e - 1] === 32 || b[e - 1] === 9)) e--;
  while (s < e && (b[s] === 32 || b[s] === 9)) s++;
  if (s >= e) return 0;
  const buf = st.buf;
  if (fmt === 'ihex') {
    if (b[s] !== 58) return -1;
    const nh = e - s - 1; if (nh < 10 || (nh & 1)) return -1;
    const n = nh >> 1; let sum = 0;
    for (let i = 0; i < n; i++) { const h = HV[b[s + 1 + 2 * i]], l = HV[b[s + 2 + 2 * i]]; if ((h | l) < 0) return -1; buf[i] = h << 4 | l; sum += buf[i]; }
    if (sum & 255) return -1;
    const len = buf[0]; if (n !== len + 5) return -1;
    const t = buf[3], a16 = buf[1] << 8 | buf[2];
    st.n = len; st.d = 4;
    switch (t) {
      case 0: st.addr = st.base + a16; return 1;
      case 1: return 3;
      case 2: if (len !== 2) return -1; st.base = (buf[4] << 8 | buf[5]) * 16; return 0;
      case 4: if (len !== 2) return -1; st.base = (buf[4] << 8 | buf[5]) * 65536; return 0;
      case 3: if (len !== 4) return -1; st.addr = (buf[4] << 8 | buf[5]) * 16 + (buf[6] << 8 | buf[7]); return 2;
      case 5: if (len !== 4) return -1; st.addr = ((buf[4] << 24 | buf[5] << 16 | buf[6] << 8 | buf[7]) >>> 0); return 2;
    }
    return -1;
  }
  // srec
  if (b[s] !== 83 || e - s < 10) return -1;
  const ty = b[s + 1] - 48; if (ty < 0 || ty > 9 || ty === 4) return -1;
  const nh = e - s - 2; if (nh & 1) return -1;
  const n = nh >> 1; let sum = 0;
  for (let i = 0; i < n; i++) { const h = HV[b[s + 2 + 2 * i]], l = HV[b[s + 3 + 2 * i]]; if ((h | l) < 0) return -1; buf[i] = h << 4 | l; sum += buf[i]; }
  if ((sum & 255) !== 255) return -1;
  if (buf[0] !== n - 1) return -1;
  const al = SREC_ADDR[ty]; let a = 0;
  for (let i = 0; i < al; i++) a = a * 256 + buf[1 + i];
  st.addr = a; st.d = 1 + al; st.n = n - 2 - al;
  if (st.n < 0) return -1;
  if (ty >= 1 && ty <= 3) return 1;
  if (ty >= 7) return 2;
  return 0;
}
function newState(fmt) { return { buf: new Uint8Array(300), n: 0, d: 0, addr: 0, base: 0 }; }

export function detectHexFormat(b) {
  for (let i = 0; i < b.length && i < 64; i++) { const c = b[i]; if (c === 58) return 'ihex'; if (c === 83) return 'srec'; if (c > 32) return null; }
  return null;
}
function parseAll(b, fmt) {
  fmt = fmt || detectHexFormat(b);
  if (!fmt) return { format: null, segments: [], errors: 1, firstError: 1, start: null, lines: 0 };
  const st = newState(fmt), segs = []; let cur = null, errors = 0, firstError = 0, start = null, line = 0, s = 0;
  const L = b.length;
  while (s < L) {
    let e = b.indexOf(10, s); if (e < 0) e = L;
    line++;
    const k = parseLine(b, s, e, fmt, st);
    if (k === 1) {
      const d = st.n; if (d > 0) {
        if (cur && cur.address + cur.len === st.addr) { if (cur.len + d > cur.cap) { const nb = new Uint8Array(Math.max(cur.cap * 2, cur.len + d)); nb.set(cur.bytes.subarray(0, cur.len)); cur.bytes = nb; cur.cap = nb.length; } }
        else { cur = { address: st.addr, bytes: new Uint8Array(Math.max(256, d * 4)), len: 0, cap: 0 }; cur.cap = cur.bytes.length; segs.push(cur); }
        cur.bytes.set(st.buf.subarray(st.d, st.d + d), cur.len); cur.len += d;
      }
    } else if (k === 2) start = st.addr;
    else if (k === -1) { errors++; if (!firstError) firstError = line; }
    else if (k === 3 && fmt === 'ihex') break;
    s = e + 1;
  }
  return { format: fmt, segments: segs.map((x) => ({ address: x.address, bytes: x.bytes.subarray(0, x.len) })), errors, firstError, start, lines: line };
}
export function parseIntelHexBytes(bytes) { return parseAll(bytes, 'ihex'); }
export function parseSRecordBytes(bytes) { return parseAll(bytes, 'srec'); }
// Accepts Uint8Array (sync result inside a resolved Promise) or Blob (refused above limit: use openHexIndex).
export async function parseIntelHex(x, maxBytes) { return parseBlobOrBytes(x, 'ihex', maxBytes); }
export async function parseSRecord(x, maxBytes) { return parseBlobOrBytes(x, 'srec', maxBytes); }
async function parseBlobOrBytes(x, fmt, maxBytes) {
  maxBytes = maxBytes || 64 * 1024 * 1024;
  if (x instanceof Uint8Array) return parseAll(x, fmt);
  if (x.size > maxBytes) return { format: fmt, segments: [], tooLarge: true, errors: 0, firstError: 0, start: null, lines: 0 };
  return parseAll(new Uint8Array(await x.arrayBuffer()), fmt);
}

const BLK = 4 * 1024 * 1024, EVERY = 4096;
export async function openHexIndex(src, fmt) {
  const blob = src instanceof Uint8Array ? new Blob([src]) : src;
  const size = blob.size;
  const head = new Uint8Array(await blob.slice(0, 64).arrayBuffer());
  fmt = fmt || detectHexFormat(head);
  if (!fmt) return null;
  const st = newState(fmt);
  const index = []; // {off, base, min, max}
  const ranges = []; let rangesTruncated = false, errors = 0, firstError = 0, start = null, lines = 0, eofSeen = false, dataBytes = 0;
  let carry = null, pos = 0, ent = null;
  while (pos < size && !eofSeen) {
    let chunk = new Uint8Array(await blob.slice(pos, Math.min(size, pos + BLK)).arrayBuffer());
    let off0 = pos; pos += chunk.length;
    if (carry) { const m = new Uint8Array(carry.length + chunk.length); m.set(carry); m.set(chunk, carry.length); off0 -= carry.length; chunk = m; carry = null; }
    const last = pos >= size;
    let end = chunk.length;
    if (!last) { const nl = chunk.lastIndexOf(10); if (nl < 0) { carry = chunk; continue; } end = nl + 1; if (end < chunk.length) carry = chunk.slice(end); }
    let s = 0;
    while (s < end) {
      let e = chunk.indexOf(10, s); if (e < 0 || e > end) e = end;
      if (lines % EVERY === 0) { ent = { off: off0 + s, base: st.base, min: Infinity, max: -1 }; index.push(ent); }
      const k = parseLine(chunk, s, e, fmt, st);
      lines++;
      if (k === 1 && st.n > 0) {
        const a = st.addr, z = a + st.n; dataBytes += st.n;
        if (a < ent.min) ent.min = a; if (z > ent.max) ent.max = z;
        const lr = ranges[ranges.length - 1];
        if (lr && lr[1] === a) lr[1] = z; else if (ranges.length < 100000) ranges.push([a, z]); else rangesTruncated = true;
      } else if (k === 2) start = st.addr;
      else if (k === -1) { errors++; if (!firstError) firstError = lines; }
      else if (k === 3 && fmt === 'ihex') { eofSeen = true; break; }
      s = e + 1;
    }
  }
  async function readRange(address, len) {
    len = Math.max(0, Math.min(len, MAX_RANGE));
    const out = new Uint8Array(len).fill(0xFF); let covered = 0;
    const st2 = newState(fmt), hi = address + len;
    for (let i = 0; i < index.length; i++) {
      const en = index[i];
      if (en.max < 0 || en.max <= address || en.min >= hi) continue;
      const to = i + 1 < index.length ? index[i + 1].off : size;
      const c = new Uint8Array(await blob.slice(en.off, to).arrayBuffer());
      st2.base = en.base; let s = 0;
      while (s < c.length) {
        let e = c.indexOf(10, s); if (e < 0) e = c.length;
        if (parseLine(c, s, e, fmt, st2) === 1 && st2.n > 0) {
          const a = st2.addr, z = a + st2.n;
          if (z > address && a < hi) {
            const from = Math.max(a, address), upto = Math.min(z, hi);
            out.set(st2.buf.subarray(st2.d + (from - a), st2.d + (upto - a)), from - address); covered += upto - from;
          }
        }
        s = e + 1;
      }
    }
    return { address, bytes: out, covered };
  }
  return { format: fmt, size, lines, errors, firstError, start, ranges, rangesTruncated, dataBytes, indexEntries: index.length, readRange };
}
export const openSRecIndex = (src) => openHexIndex(src, 'srec');
