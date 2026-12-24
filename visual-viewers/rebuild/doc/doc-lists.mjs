// Minimal MS-DOC list support: which paragraphs are bulleted / numbered (ilfo + ilvl from the paragraph's PAPX)
// and whether that list's level uses a bullet (nfc 23) or a number. Number styles other than plain decimal are
// simplified to decimal on save.
import { u16, u32 } from '../common/bytes.mjs?v=2922f7f6';

/** Raw PAPX group-of-sprms reader (own FKP walk; the viewer's reader only returns decoded properties). */
export function makeRawPapx(w, t, pair) {
  const base = u32(pair, 0), len = u32(pair, 4);
  if (len < 12 || len % 8 !== 4 || base + len > t.length) return () => null;
  const count = (len - 4) / 8, fc = (i) => u32(t, base + 4 * i);
  let page = null;
  return (at) => {
    if (!(page && at >= page.start && at < page.end)) {
      let a = 0, b = count;
      while (a < b) { const m = (a + b) >> 1; if (fc(m + 1) <= at) a = m + 1; else b = m; }
      if (a >= count || fc(a) > at) return null;
      const pn = u32(t, base + 4 * (count + 1) + 4 * a) & 0x3fffff;
      if (pn * 512 + 512 > w.length) return null;
      const data = w.subarray(pn * 512, pn * 512 + 512), n = data[511];
      if (!n || 4 * (n + 1) + n * 13 > 511) return null;
      page = { data, n, start: u32(data, 0), end: u32(data, 4 * n) };
    }
    return grpprlAt(page, at);
  };
}

/** The group of sprms of the paragraph at file position `at`, in a PAPX FKP page {data (512 bytes), n}. */
export function grpprlAt(page, at) {
  const { data, n } = page;
  let i = 0; while (i < n && u32(data, 4 * (i + 1)) <= at) i++;
  if (i >= n) return null;
  const off = data[4 * (n + 1) + i * 13] * 2;
  if (!off || off >= 511) return null;
  const cb = data[off], start = off + (cb ? 1 : 2), l = cb ? 2 * cb - 1 : 2 * data[off + 1];
  if (l < 2 || start + l > 511) return null;
  return data.subarray(start + 2, start + l);
}

export function listInfo(grpprl) {
  if (!grpprl) return null;
  let ilfo = 0, ilvl = 0;
  for (let p = 0; p + 2 <= grpprl.length;) {
    const code = u16(grpprl, p); p += 2;
    const spra = code >>> 13;
    let n = [1, 1, 2, 4, 2, 2, 0, 3][spra];
    if (spra === 6) { if (p >= grpprl.length || code === 0xc615) break; n = code === 0xd608 ? 1 + u16(grpprl, p) : 1 + grpprl[p]; }
    if (p + n > grpprl.length) break;
    if (code === 0x460b) { ilfo = u16(grpprl, p); if (ilfo >= 0xf800) ilfo = 0; } // 0xF801/0xF802 = "no list"
    else if (code === 0x260a) ilvl = grpprl[p];
    p += n;
  }
  return ilfo > 0 ? { ilfo, ilvl: Math.min(ilvl, 8) } : null;
}

/** Returns Map(ilfo -> Array(level -> 'bullet'|'decimal')) from PlfLst + PlfLfo in the table stream. */
export function readListKinds(t, plfLst, plfLfo) {
  const out = new Map();
  try {
    const lb = u32(plfLst, 0), ll = u32(plfLst, 4), fb = u32(plfLfo, 0), fl = u32(plfLfo, 4);
    if (!ll || !fl || lb + ll > t.length || fb + fl > t.length) return out;
    const cLst = u16(t, lb);
    let p = lb + 2;
    const lsts = [], flagsAt = [];
    for (let i = 0; i < cLst; i++) { lsts.push(u32(t, p)); flagsAt.push(t[p + 26]); p += 28; }
    const kinds = new Map();
    for (let i = 0; i < cLst; i++) {
      const levels = (flagsAt[i] & 1) ? 1 : 9, ks = [];
      for (let l = 0; l < levels; l++) {
        if (p + 28 > t.length) break; // LVLs follow the PlfLst, outside its lcb
        const nfc = t[p + 4], cbP = t[p + 24], cbC = t[p + 25];
        p += 28 + cbP + cbC;
        const cch = u16(t, p); p += 2 + cch * 2;
        ks.push(nfc === 23 || nfc === 255 ? 'bullet' : 'decimal');
      }
      kinds.set(lsts[i], ks);
    }
    const lfoMac = u32(t, fb);
    for (let i = 0; i < lfoMac && fb + 4 + 16 * (i + 1) <= fb + fl; i++) {
      const ks = kinds.get(u32(t, fb + 4 + 16 * i));
      if (ks) out.set(i + 1, ks);
    }
  } catch { /* lists stay unsupported */ }
  return out;
}
