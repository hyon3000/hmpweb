// node tex/dvi-view.test.mjs -> the DVI reader: page count, page offsets, paper size from a papersize special, damaged files give a friendly error.
// The DVI file is built here byte by byte (preamble, pages with a letter and a rule, postamble).
import { openDvi } from './dvi-view.mjs?v=450eb313';
let fail = 0;
const ok = (c, m) => { if (!c) { fail++; console.log('FAIL', m); } else console.log('ok  ', m); };
const u32 = n => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
function makeDvi(pages, special) {
  const out = [247, 2, ...u32(25400000), ...u32(473628672), ...u32(1000), 0];   // pre: id, num, den, mag, no comment
  const fontdef = [243, 0, ...u32(0), ...u32(10 * 65536), ...u32(10 * 65536), 0, 5, ...[...'cmr10'].map(c => c.charCodeAt(0))];
  out.push(...fontdef);
  let prev = -1; const starts = [];
  for (let i = 0; i < pages; i++) {
    starts.push(out.length);
    out.push(139, ...u32(i + 1), ...Array(36).fill(0), ...u32(prev));   // bop: c0..c9 then the pointer to the previous bop
    prev = starts[i];
    if (special && i === 0) { const t = [...special].map(c => c.charCodeAt(0)); out.push(239, t.length, ...t); }
    out.push(171, 141, 143, 0, 0x10, 0, 157, 0, 0x20, 0, 65, 142, 132, ...u32(65536), ...u32(65536 * 100), 140);   // font 0, push, right, down, 'A', pop, rule, eop
  }
  const post = out.length;
  out.push(248, ...u32(prev), ...u32(25400000), ...u32(473628672), ...u32(1000), ...u32(0), ...u32(0), ...u32(0), 0, 1, 0, pages & 255, ...fontdef, 249, ...u32(post), 2, 223, 223, 223, 223);
  while (out.length % 4) out.push(223);
  return new Blob([new Uint8Array(out)]);
}
const d = await openDvi(makeDvi(3));
ok(d.pageCount === 3, 'three pages are found through the bop links');
const sz = await d.pageSizePt(0); ok(sz.w === 612 && sz.h === 792, 'no papersize special: Letter');
const d2 = await openDvi(makeDvi(1, 'papersize=595pt,842pt')); const s2 = await d2.pageSizePt(0); ok(Math.abs(s2.w - 595 * 72 / 72.27) < 0.01 || s2.w === 595, 'a papersize special sets the paper size (' + s2.w + ')');
let e = null; try { await openDvi(new Blob([new Uint8Array(100)])); } catch (x) { e = x; }
ok(e && e.friendly && !/TypeError|undefined/.test(e.message), 'a damaged file gives a friendly error');
if (fail) { console.log(fail + ' failed'); process.exit(1); }
