// Writes the DjVu fixtures of test-ebook.py into the folder given as argv[2] and prints a JSON map {name: {path, ...}}.
import { writeFileSync, mkdirSync } from 'node:fs';
import { makeBigPage, makeSinglePage, makeBook, makePicturePage, writeHugeBook } from './djvu-fixture.mjs';
const dir = process.argv[2]; mkdirSync(dir, { recursive: true });
const out = {}, one = makeSinglePage(), book = makeBook(4);
writeFileSync(dir + '/single.djvu', one.file); out['single.djvu'] = { black: one.expected.reduce((a, b) => a + b, 0) };
writeFileSync(dir + '/book.djvu', book.file); out['book.djvu'] = { black: book.expected.map(e => e.reduce((a, b) => a + b, 0)) };
writeFileSync(dir + '/picture.djvu', makePicturePage());
writeFileSync(dir + '/trunc.djvu', book.file.subarray(0, Math.floor(book.file.length * 0.7)));
writeFileSync(dir + '/garbage.djvu', Buffer.concat([Buffer.from('AT&TFORM\0\0\x01\0DJVU'), Buffer.alloc(200, 0xa5)]));
if (process.argv[3]) { const h = await writeHugeBook(dir + '/huge.djvu', Number(process.argv[3])); out['huge.djvu'] = { black: h.expected.map(e => e.reduce((a, b) => a + b, 0)) }; }
if (process.argv[4]) { const b = makeBigPage(20000, 10000); writeFileSync(dir + '/bigpage.djvu', b.file); out['bigpage.djvu'] = { black: b.black }; } // 200 MP page
console.log(JSON.stringify(out));
