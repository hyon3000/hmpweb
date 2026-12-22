// DjVu reader tests (node, no browser): bitonal pages decode to exactly the generated bitmaps, a shared dictionary works, damaged files fail politely,
// and a file with a 3 GB hole between its pages opens at once and reads only the pages (windowed). Fixtures are generated; temp files are deleted.
import { openDjvu, DjvuError } from '../djvu-doc.mjs';
import { makeSinglePage, makeBook, makePicturePage, writeHugeBook } from './djvu-fixture.mjs';
import { openAsBlob } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
let fails = 0; const t = (n, ok, info = '') => { console.log((ok ? 'PASS ' : 'FAIL ') + n, info); if (!ok) fails++; };
const eq = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
const blob = u8 => new Blob([u8]);

{ const s = makeSinglePage(), d = await openDjvu(blob(s.file)), p = await d.page(0);
  t('single JB2 page: size, black pixels and every pixel match', d.count === 1 && p.width === 120 && p.height === 100 && eq(p.mask.bits, s.expected), `${p.width}x${p.height}`); }
{ const b = makeBook(4), d = await openDjvu(blob(b.file)); let ok = d.count === 4;
  for (let i = 0; i < 4; i++) ok = ok && eq((await d.page(i)).mask.bits, b.expected[i]);
  t('4-page book with a shared symbol dictionary (INCL + Djbz): all pages exact', ok); }
{ const p = await (await openDjvu(blob(makePicturePage()))).page(0); t('picture-only page: no mask, flagged unsupported (friendly note in the viewer)', !p.mask && p.unsupported === 'photo' && p.layers.includes('BG44')); }
{ let code = ''; try { const d = await openDjvu(blob(Uint8Array.from(Buffer.from('AT&TFORM\0\0\x01\0DJVU' + '\xa5'.repeat(200), 'latin1')))); const pg = await d.page(0); code = pg.unsupported || 'drawn'; } catch (e) { code = e instanceof DjvuError ? e.code : 'RAW:' + e; }
  t('garbage after a DjVu header: friendly error or an empty page, no raw exception', code === 'corrupt' || code === 'empty', code); }
{ const b = makeBook(4); let code = 'none'; try { const d = await openDjvu(blob(b.file.subarray(0, 380))); for (let i = 0; i < d.count; i++) await d.page(i); } catch (e) { code = e instanceof DjvuError ? e.code : 'RAW:' + e; }
  t('truncated book: friendly DjvuError or fewer pages, no raw exception', !String(code).startsWith('RAW'), code); }
{ let code = ''; try { await openDjvu(blob(Uint8Array.from(Buffer.from('not a djvu file at all, just text')))); } catch (e) { code = e.code; } t('not DjVu: friendly error', code === 'corrupt', code); }
{ const path = join(tmpdir(), 'hmp-huge-' + process.pid + '.djvu'); const GAP = 3 * 1024 ** 3;
  try {
    const h = await writeHugeBook(path, GAP); const f = await openAsBlob(path); const rss0 = process.memoryUsage().rss, t0 = Date.now();
    const d = await openDjvu(f), p1 = await d.page(1), p0 = await d.page(0); const ms = Date.now() - t0, grow = (process.memoryUsage().rss - rss0) / 1048576;
    t(`3 GB DjVu (sparse hole between pages) opens in ${ms} ms and both pages decode exactly`, d.count === 2 && eq(p0.mask.bits, h.expected[0]) && eq(p1.mask.bits, h.expected[1]) && ms < 3000);
    t(`3 GB DjVu: memory flat (grew ${grow.toFixed(1)} MB)`, grow < 100);
  } finally { await rm(path, { force: true }); } }
console.log(fails ? 'FAILED ' + fails : 'ALL PASSED'); process.exit(fails ? 1 : 0);
