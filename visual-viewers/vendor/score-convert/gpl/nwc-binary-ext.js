// SPDX-License-Identifier: GPL-3.0-or-later
// Extensions for the binary NoteWorthy reader (nwc-binary.js): size-independent handling of record types the reader does not decode.
// Written fresh for HMP (same clean-room rules as nwc-binary.js, see ../NWC-BINARY-NOTES.md). Everything decoded here that no sample
// could confirm is marked "unverified" in the notes.
//
// Rule: an unknown record NEVER ends the score. Its length is found by trying candidate lengths and keeping the shortest one after which
// the next few records look valid (known type, plausible fields); if no length works the stream is re-synchronised on the next
// position where a chain of valid records starts. Only when nothing can be found is the staff ended (with a warning).

export const SKIP_WARNING = 'Some NWC items were skipped';

const u16 = (b, i) => b[i] | (b[i + 1] << 8);

// Raw length (bytes in the stream) of the record starting at buf[off], or 0 when it does not look like a valid record.
// E = era flags from nwc-binary.js (old: records lack the byte after the type id; nl: note length).
export function recordLength(buf, off, E) {
  if (off + 2 > buf.length) return 0;
  const t = u16(buf, off), sh = E.old ? 1 : 0;
  const fixed = { 0: 7, 1: 13, 2: 5, 4: 11, 5: 9, 7: 10, 9: 11, 11: 6, 12: E.old ? 9 : 7, 13: 37, 14: 7, 15: 6, 16: 6 }[t];
  const at = i => buf[off + i - sh];
  if (fixed !== undefined) {
    const n = fixed - sh;
    if (off + n > buf.length) return -1; // cannot tell yet (needs more bytes)
    if (t === 9 && (at(3) & 7) > 6) return 0;
    if (t === 5 && (u16(buf, off + 3 - sh) < 1 || u16(buf, off + 5 - sh) > 6)) return 0;
    if (t === 0 && u16(buf, off + 3 - sh) > 5) return 0;
    return n;
  }
  if (t === 8) {
    const n = E.nl - sh;
    if (off + n > buf.length) return -1;
    if ((at(3) & 7) > 6) return 0;
    return n + ((buf[off + 10 - sh] & 0x40) ? 1 : 0);
  }
  if (t === 10) {
    const hl = E.old ? 16 : E.nl === 13 ? 17 : 13, cp = E.old ? 14 : E.nl === 13 ? 15 : 11;
    if (off + hl > buf.length) return -1;
    const cnt = u16(buf, off + cp);
    if (cnt < 1 || cnt > 24) return 0;
    return hl + cnt * (E.nl - sh); // members with a tie byte are not accounted for here: fine for validation
  }
  if (t === 6 || t === 17) {
    const n = (t === 6 ? 8 : 6) - sh;
    if (off + n > buf.length) return -1;
    for (let i = off + n; i < Math.min(buf.length, off + n + 200); i++) if (buf[i] === 0) return i + 1 - off;
    return buf.length - off >= n + 200 ? 0 : -1;
  }
  return 0;
}

// Does a chain of `want` valid records start at buf[off]? (reaching the end of the available bytes counts as valid)
export function chainValid(buf, off, E, want = 3) {
  let p = off;
  for (let k = 0; k < want; k++) {
    if (p >= buf.length) return true;
    const n = recordLength(buf, p, E);
    if (n < 0) return true;
    if (n === 0) return false;
    p += n;
  }
  return true;
}

// Given the bytes starting at an unknown record, return how many bytes to skip (>= 2), or 0 when nothing consistent was found
// within the window. `resync` is true when no length fitted and the next valid chain was used instead.
export function findSkip(win, E) {
  for (let L = 4; L <= 64 && L < win.length; L++) if (chainValid(win, L, E, 3) && recordLength(win, L, E) > 0) return { n: L, resync: false };
  for (let L = 2; L < win.length; L++) if (recordLength(win, L, E) > 0 && chainValid(win, L, E, 4)) return { n: L, resync: true };
  return win.length < 256 ? { n: win.length, resync: true, end: true } : null;
}

// Ending (type 3): the bar-numbered 1st/2nd/... volta brackets. Unverified layout: after the 3 header bytes the first data byte is a bit mask
// (bit 0 = ending 1, bit 1 = ending 2, ...). Returns an .nwctxt line or '' when it cannot be read.
export function endingLine(rec) {
  if (rec.length < 4) return '';
  const mask = rec[3], list = [];
  for (let i = 0; i < 8; i++) if (mask & (1 << i)) list.push(i + 1);
  return list.length ? `|Ending|Endings:${list.join(',')}` : '';
}
