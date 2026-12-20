/* HMP Web: MP3 frame index scanner (MIT). Runs in its own worker.
   FFmpeg finds a position in a constant-bitrate MP3 without a seek table by reading the file from
   the start up to that position, so every short decode far into a long file re-reads tens of MB.
   This worker walks the frame headers once, in 4 MiB sequential reads (memory stays O(1)), and
   reports the byte offset of every 4th frame. The page then hands FFmpeg only the few KB it needs.
   Input  : {file}
   Output : {type:'info', first, spf, rate, mono} once, then {type:'offs', at, offs:Float64Array}
            chunks (table index of offs[0] is `at`), then {type:'done', frames} or {type:'fail'}.
   Table entry k is the byte offset of audio frame 4*k (a Xing/Info/VBRI frame is not counted). */
'use strict';
const BR1 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 0];
const BR2 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160, 0];
const SR = { 3: [44100, 48000, 32000], 2: [22050, 24000, 16000], 0: [11025, 12000, 8000] };
const STRIDE = 4, CHUNK = 4 * 1048576, POST = 8 * 1048576;
// Frame length in bytes (0: not a layer III header). sig = what must stay equal from frame to frame.
function frameLen(b, i) {
  if (b[i] !== 0xFF || (b[i + 1] & 0xE0) !== 0xE0) return 0;
  const ver = (b[i + 1] >> 3) & 3, layer = (b[i + 1] >> 1) & 3;
  if (ver === 1 || layer !== 1) return 0;
  const bri = b[i + 2] >> 4, sri = (b[i + 2] >> 2) & 3;
  if (bri === 0 || bri === 15 || sri === 3) return 0;
  const v1 = ver === 3;
  return Math.floor((v1 ? 144 : 72) * (v1 ? BR1 : BR2)[bri] * 1000 / SR[ver][sri]) + ((b[i + 2] >> 1) & 1);
}
const sigOf = (b, i) => (b[i + 1] & 0x1A) | ((b[i + 2] & 0x0C) << 4) | ((b[i + 3] >> 6) === 3 ? 0x100 : 0);
const rd = new FileReaderSync();
const read = (file, a, b) => new Uint8Array(rd.readAsArrayBuffer(file.slice(a, Math.min(file.size, b))));

// A header counts as a real frame start when the next two headers follow at the expected distances.
function chain(b, i, n) {
  const sig = sigOf(b, i);
  for (let k = 0; k < n; k++) {
    if (i + 4 > b.length) return true; // ran out of buffer: accept what was verified
    const L = frameLen(b, i);
    if (!L || sigOf(b, i) !== sig) return false;
    i += L;
  }
  return true;
}
function isInfoFrame(b, i) {
  const ver = (b[i + 1] >> 3) & 3, mono = (b[i + 3] >> 6) === 3, crc = (b[i + 1] & 1) === 0 ? 2 : 0;
  const side = ver === 3 ? (mono ? 17 : 32) : (mono ? 9 : 17);
  const t = (o) => String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]);
  const o = i + 4 + crc + side;
  if (o + 4 <= b.length && (t(o) === 'Xing' || t(o) === 'Info')) return true;
  return i + 40 <= b.length && t(i + 36) === 'VBRI';
}

self.onmessage = ({ data }) => {
  try { scan(data.file); } catch (e) { self.postMessage({ type: 'fail', message: String(e?.message || e) }); }
};

function scan(file) {
  const size = file.size;
  // 1) skip an ID3v2 tag, 2) find the first frame (three headers in a row)
  let pos = 0, head = read(file, 0, 65536);
  if (head[0] === 0x49 && head[1] === 0x44 && head[2] === 0x33) {
    pos = 10 + (((head[6] & 127) << 21) | ((head[7] & 127) << 14) | ((head[8] & 127) << 7) | (head[9] & 127)) + ((head[5] & 16) ? 10 : 0);
  }
  let first = -1, b = read(file, pos, pos + 65536);
  for (let i = 0; i + 1500 < b.length || (b.length < 65536 && i + 4 < b.length); i++) {
    if (frameLen(b, i) && chain(b, i, 3)) { first = pos + i; break; }
  }
  if (first < 0) { self.postMessage({ type: 'fail', message: 'no frames' }); return; }
  b = read(file, first, first + 8192);
  const sig0 = sigOf(b, 0), ver = (b[1] >> 3) & 3, spf = ver === 3 ? 1152 : 576;
  self.postMessage({ type: 'info', first, spf, rate: SR[ver][(b[2] >> 2) & 3], mono: (b[3] >> 6) === 3 });
  let at = first, n = 0, skipInfo = isInfoFrame(b, 0), out = [], outAt = 0, sinceTable = 0, lastPost = at;
  let flush = (force) => {
    if (out.length && (force || at - lastPost >= POST)) {
      const a = Float64Array.from(out); self.postMessage({ type: 'offs', at: outAt, offs: a }, [a.buffer]);
      outAt += out.length; out = []; lastPost = at;
    }
  };
  while (at < size) {
    const buf = read(file, at, at + CHUNK), end = at + buf.length, last = end >= size;
    let i = 0;
    for (;;) {
      if (i + 4 > buf.length) break;
      if (!last && i + 2048 > buf.length) break; // keep a tail so the next read starts on a frame boundary
      const L = frameLen(buf, i);
      if (L && sigOf(buf, i) === sig0) {
        if (skipInfo) skipInfo = false;
        else { if (n % STRIDE === 0) out.push(at + i); n++; }
        i += L;
      } else {
        // junk or a damaged frame: look for the next header that starts a verified chain
        let j = i + 1;
        while (j + 4 <= buf.length && !(frameLen(buf, j) && sigOf(buf, j) === sig0 && chain(buf, j, 3))) j++;
        if (j + 4 > buf.length) { if (last) i = buf.length; else i = Math.max(i + 1, buf.length - 2048); break; }
        i = j;
      }
    }
    if (i <= 0) i = Math.min(buf.length, 1);
    at += i;
    flush(false);
  }
  flush(true);
  self.postMessage({ type: 'done', frames: n, end: at });
}
