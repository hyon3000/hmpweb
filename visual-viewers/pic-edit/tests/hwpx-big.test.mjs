// A big synthetic HWPX (many pictures, a section part of hundreds of MB once inflated): the picture scanner reads it as a stream (no size cap, constant memory),
// and the writer edits one picture in it. Usage: node hwpx-big.test.mjs [MB of section XML, default 24] [file to write, default a temp file]
// Prints the time and the peak memory (RSS) of each step; with the default size it also runs in CI. Heavy runs: one at a time (node --max-old-space-size is not needed).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { makeHwpxSame, readParts } from './hwpx-fixture.mjs';
import { zipChunks } from '../../rebuild/common/zip-writer.mjs';
import { hwpPicXml } from '../../rebuild/hwp/hwpx-pic.mjs';
import { hwpxCandidates } from '../../pic-scan/hwp.mjs';
import { applyEdits, listPics } from '../hwpx.mjs';

const MB = +(process.argv[2] || 24), out = process.argv[3] || path.join(os.tmpdir(), `hmp-big-${process.pid}.hwpx`);
let pass = 0, fails = 0;
const ok = (c, m) => { if (c) { pass++; console.log('ok  ', m); } else { fails++; console.log('FAIL', m); } };
let peak = 0; const tick = setInterval(() => { peak = Math.max(peak, process.memoryUsage().rss); }, 50); tick.unref();
const mb = (n) => (n / 1048576).toFixed(0) + ' MB';
const step = async (name, f) => { peak = 0; const t = Date.now(), r = await f(); peak = Math.max(peak, process.memoryUsage().rss); console.log(`time ${name}: ${((Date.now() - t) / 1000).toFixed(1)} s, peak RSS ${mb(peak)}`); return r; };

// ---- build: head of a small HWPX, then many paragraphs (every 2nd one holds a picture), then the tail ----
const parts = await readParts(await makeHwpxSame({ kind: 'float' }));
const sec = new TextDecoder().decode(parts.get('Contents/section0.xml')), cut = sec.indexOf('</hp:p>') + 7, head = sec.slice(0, cut), tail = '</hs:sec>';
const P = (inner) => `<hp:p id="0" paraPrIDRef="0" styleIDRef="0" pageBreak="0" columnBreak="0" merged="0">${inner}</hp:p>`;
const filler = 'x'.repeat(400);   // keeps the part big without making every paragraph a picture
let nPics = 0, bytes = 0, nParas = 1;
async function* body() {
  yield head; bytes += head.length;
  for (let i = 0; bytes < MB * 1048576; i++) {
    let inner = `<hp:run charPrIDRef="0"><hp:t>Paragraph ${i} ${filler}</hp:t></hp:run>`;
    if (i % 2 === 0) inner += `<hp:run charPrIDRef="0">${hwpPicXml({ id: 100000 + nPics, bin: 'imageC', w: 7200 + (nPics % 50), h: 7200, floating: true, x: 1000 + (i % 100) * 400, y: 1000 + (i >> 3) % 700, zOrder: 1 + nPics % 90 })}</hp:run>`;
    const s = P(inner); bytes += s.length; nParas++; if (i % 2 === 0) nPics++;
    yield s;
  }
  yield tail;
}
await step(`build ${MB} MB fixture`, async () => {
  const entries = [{ name: 'mimetype', data: 'application/hwp+zip', store: true }];
  for (const [n, d] of parts) if (n !== 'mimetype' && n !== 'Contents/section0.xml') entries.push({ name: n, data: d, store: /\.png$/.test(n) });
  entries.push({ name: 'Contents/section0.xml', data: body });
  const ws = fs.createWriteStream(out); for await (const c of zipChunks(entries)) if (!ws.write(c)) await new Promise((r) => ws.once('drain', r)); await new Promise((r) => ws.end(r));
});
const file = await fs.openAsBlob(out);
console.log(`file ${mb(file.size)} on disk, section XML ${mb(bytes)}, ${nPics} pictures`);

// ---- scanner: a window in the middle and one at the end of the part ----
const total = nParas;
for (const [name, first] of [['window at the start', 1], ['window in the middle', Math.floor(total / 2)], ['window near the end', total - 80]]) {
  const r = await step(`scan ${name}`, () => hwpxCandidates(file, { section: 1, first, last: first + 31 }));
  ok(r.length > 0 && r.every((c) => c.id.startsWith('Contents/section0.xml#')) && r.every((c) => c.w >= 72 && c.size > 0), `scan ${name}: ${r.length} pictures found, ids and file sizes there`);
  ok(r.length === 0 || (Number(r[0].id.split('#')[1]) * 2 >= first - 4 - 2 * 4), `scan ${name}: picture numbers follow the part (${r[0]?.id.split('#')[1]})`);
}

// ---- writer: resize one picture far into the part ----
const zip = new Map(parts); let sectionStr = null;
const target = Math.floor(nPics / 2);
if (!process.env.HMP_SKIP_TEXT) {   // the text route (what a small part takes): holds the whole part, about 6x its size in memory; HMP_SKIP_TEXT=1 measures the stream route alone
{
  const { openZip } = await import('../../office-region/xlsx-region.mjs?v=0');
  const z = await openZip(file), e = (await z.find(['Contents/section0.xml'])).get('Contents/section0.xml');
  sectionStr = await step('read the whole part as one string (what applyEdits is given)', async () => new TextDecoder().decode(new Uint8Array(await new Response(await z.stream(e)).arrayBuffer())));
}
const edited = new Map();
await step(`edit picture #${target} (resize)`, async () => applyEdits({ kind: 'hwpx', getPart: async (n) => (n === 'Contents/section0.xml' ? sectionStr : zip.get(n) ?? null), setPart: (n, v) => edited.set(n, v), removePart: () => {}, names: [...zip.keys()],
  edits: { pictures: [{ id: `Contents/section0.xml#${target}`, ref: {}, width: 100, height: 100, crop: { l: 0, t: 0, r: 0, b: 0 } }], zorder: [] } }));
const xml = edited.get('Contents/section0.xml');
ok(typeof xml === 'string' && xml.length > 0.99 * sectionStr.length, 'edit: the part is written back whole');
const L = listPics(xml); ok(L.length === nPics, `edit: all ${nPics} pictures are still there`);
const r = xml.slice(L[target].a, L[target].b); ok(/<hp:sz width="10000" height="10000"/.test(r), 'edit: the picture is now 100 x 100 pt');
const r2 = xml.slice(L[target + 1].a, L[target + 1].b), o2 = sectionStr.slice(listPics(sectionStr)[target + 1].a, listPics(sectionStr)[target + 1].b); ok(r2 === o2, 'edit: the next picture is untouched');
}
// ---- writer, streamed: the same edit (plus a move, a z command and a delete) without ever holding the part ----
{
  const { openZip } = await import('../../office-region/xlsx-region.mjs?v=0');
  const z = await openZip(file), en = (await z.find(['Contents/section0.xml'])).get('Contents/section0.xml');
  const chunksOf = () => (async function* () { const rd = (await z.stream(en)).getReader(); for (;;) { const r = await rd.read(); if (r.done) return; yield r.value; } })();
  const set = new Map(); let fn = null;
  await step('streamed edit: plan (two reads of the part)', () => applyEdits({ kind: 'hwpx', getPart: async (n) => (n === 'Contents/section0.xml' ? (() => { throw new Error('the whole part must not be read'); })() : zip.get(n) ?? null), setPart: (n, v) => set.set(n, v), removePart: () => {}, names: [...zip.keys()],
    partChunks: () => chunksOf(), setPartStream: (n, f) => { fn = f; },
    edits: { pictures: [{ id: `Contents/section0.xml#${target}`, ref: {}, width: 100, height: 100, crop: { l: 0, t: 0, r: 0, b: 0 } }, { id: `Contents/section0.xml#${target + 5}`, ref: {}, deleted: true }, { id: `Contents/section0.xml#${target + 8}`, ref: {}, width: 72, height: 72, crop: { l: 0, t: 0, r: 0, b: 0 }, at: { kind: 'flow', page: 0, x: 300, y: 400 } }], zorder: [{ id: `Contents/section0.xml#${target + 2}`, to: 'front' }] } }));
  ok(typeof fn === 'function', 'streamed edit: the part is handed back as a stream');
  let n = 0;
  const back = await step('streamed edit: write the part (one pass)', async () => { for await (const c of fn(chunksOf)) n += c.length; return n; });
  ok(n > 0.98 * bytes && n < 1.02 * bytes, `streamed edit: ${mb(n)} written for a ${mb(bytes)} part`);
  void back;
}
if (!process.argv[3]) fs.rmSync(out, { force: true });
console.log(`\n${pass} passed, ${fails} failed`);
process.exit(fails ? 1 : 0);
