// SPDX-License-Identifier: MIT
// node tests/write-test.mjs <in.pdf> <out.pdf>  : appends invisible OCR text (and one edit) with the incremental writer.
import fs from 'node:fs';
import { writeOcrText } from '../ocr-pdf-write.mjs';
const [inp, outp] = process.argv.slice(2);
const bytes = new Uint8Array(fs.readFileSync(inp));
const lines = [{ t: '한국어 문서 Hello world 123', x: 300, y: 600, w: 300, h: 14, a: 0, c: .99 }, { t: 'Second line', x: 300, y: 560, w: 150, h: 14, a: 0, c: .99 },
  { t: 'old words', x: 300, y: 500, w: 120, h: 14, a: 0, c: .9, e: '새로운 글자 new text' }];
const r = await writeOcrText(bytes, { getPage: async () => ({ lines }), pageIndices: [0], loadEditFont: async () => fs.readFileSync(new URL('../../../assets/fonts/nanum/NanumGothic-Regular.ttf', import.meta.url)) });
fs.writeFileSync(outp, Buffer.from(await r.blob.arrayBuffer())); console.log('written', r.written, r.notes);
