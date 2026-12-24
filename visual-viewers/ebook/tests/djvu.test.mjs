// DjVu reader tests (node, no browser): bitonal pages decode to exactly the generated bitmaps, a shared dictionary works, damaged files fail politely,
// and a file with a 3 GB hole between its pages opens at once and reads only the pages (windowed). Fixtures are generated; temp files are deleted.
import { openDjvu, DjvuError } from '../djvu-doc.mjs';
import { makeSinglePage, makeBook, makePicturePage, writeHugeBook, makePage, jb2Encode, paintExpected, makeBigPage } from './djvu-fixture.mjs';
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

// ---- pages above the old caps ----
{ // a 20000 x 10000 page (200 MP, over the 64 MP full-size limit): decoded as reduced cells; the black-pixel total is exact
  const W = 20000, H = 10000, { file, black: exp } = makeBigPage(W, H);
  const p = await (await openDjvu(blob(file))).page(0), m = p.mask;
  let sum = 0; for (let i = 0; i < m.counts.length; i++) sum += m.counts[i];
  t(`200 MP page decodes at reduced size (${m.rw} x ${m.rh} cells of ${m.scale} px), black total exact`, p.width === W && m.scale >= 3 && !m.bits && m.rw * m.rh <= 16.1e6 && sum === exp, `${sum} vs ${exp}`);
}
{ // a page whose FORM is over 256 MiB because of a huge photo layer: only INFO and Sjbz are read, the page still draws
  const path = join(tmpdir(), 'hmp-bigform-' + process.pid + '.djvu'), W = 120, H = 100;
  try {
    const { items, placed } = makePage(W, H, 0, null), sj = jb2Encode({ width: W, height: H, items });
    const be = n => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255], chunk = (id, d) => [...Buffer.from(id), ...be(d.length), ...d, ...(d.length & 1 ? [0] : [])];
    const info = chunk('INFO', [0, W, 0, H, 24, 0, 44, 1, 22, 1]), GAP = 300 * 1048576, sjc = chunk('Sjbz', [...sj]);
    const total = 4 + info.length + 8 + GAP + sjc.length, fs = await import('node:fs/promises'), fh = await fs.open(path, 'w');
    const head = Uint8Array.from([...Buffer.from('AT&TFORM'), ...be(total), ...Buffer.from('DJVU'), ...info, ...Buffer.from('BG44'), ...be(GAP)]);
    await fh.write(head, 0, head.length, 0); await fh.write(Uint8Array.from(sjc), 0, sjc.length, head.length + GAP); await fh.close();
    const d = await openDjvu(await openAsBlob(path)), p = await d.page(0);
    t('page with a 300 MiB photo layer (FORM over the old 256 MiB cap) draws exactly', eq(p.mask.bits, paintExpected(W, H, placed)));
  } finally { await rm(path, { force: true }); }
}
console.log(fails ? 'FAILED' : 'ALL PASSED'); process.exit(fails ? 1 : 0);
