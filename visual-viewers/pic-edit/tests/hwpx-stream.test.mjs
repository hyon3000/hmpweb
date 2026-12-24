// The streamed route of the HWPX writer (hwpx.mjs streamPart, used for huge sections) gives exactly the same part as the text route: resize, crop, move, delete and the stacking
// commands on a section built in memory, with the part read in odd-sized chunks (tags and pictures cut across chunk borders). streamMin 0 forces the stream route.
import { makeHwpxSame, readParts } from './hwpx-fixture.mjs';
import { hwpPicXml } from '../../rebuild/hwp/hwpx-pic.mjs';
import { applyEdits, listPics } from '../hwpx.mjs';
let pass = 0, fails = 0; const ok = (c, m) => { if (c) { pass++; console.log('ok  ', m); } else { fails++; console.log('FAIL', m); } };
const parts = await readParts(await makeHwpxSame({ kind: 'float' }));
const sec = new TextDecoder().decode(parts.get('Contents/section0.xml')), cut = sec.indexOf('</hp:p>') + 7;
const P = (inner) => `<hp:p id="0" paraPrIDRef="0" styleIDRef="0" pageBreak="0" columnBreak="0" merged="0">${inner}</hp:p>`;
let body = sec.slice(0, cut), nPics = 0;
for (let i = 0; i < 400; i++) {
  let inner = `<hp:run charPrIDRef="0"><hp:t>Paragraph ${i} é한글 ${'x'.repeat(30)}</hp:t></hp:run>`;
  if (i % 2 === 0) { const bin = nPics % 7 === 0 ? 'imageC' : 'imageA'; inner += `<hp:run charPrIDRef="0">${hwpPicXml({ id: 100000 + nPics, bin, w: 7200 + nPics, h: 7200, floating: nPics % 3 !== 0, x: 1000 + i, y: 2000 + i, zOrder: nPics % 3 === 0 ? 0 : 10 + (nPics % 5) })}</hp:run>`; nPics++; }
  body += P(inner);
}
body += '</hs:sec>';
const bytes = new TextEncoder().encode(body), NAME = 'Contents/section0.xml';
const hpf = new TextDecoder().decode(parts.get('Contents/content.hpf'));
const id = (k) => `${NAME}#${k}`, R = { l: 0, t: 0, r: 0, b: 0 };
const edits = {
  pictures: [
    { id: id(4), ref: {}, width: 120, height: 90, crop: R },
    { id: id(10), ref: {}, width: 80, height: 80, crop: { l: 0.1, t: 0.2, r: 0.1, b: 0 } },
    { id: id(30), ref: {}, deleted: true },
    { id: id(33), ref: {}, width: 80, height: 80, crop: R, at: { kind: 'flow', page: 0, x: 200, y: 300 } },      // an inline picture (every 3rd) made floating
    { id: id(34), ref: {}, width: 7200 / 100 + 34 / 100, height: 72, crop: R, at: { kind: 'flow', page: 0, x: 50, y: 60 } },
  ],
  zorder: [{ id: id(5), to: 'front' }, { id: id(8), to: 'back' }, { id: id(12), to: { above: id(14) } }, { id: id(20), to: { below: id(21) } }, { id: id(40), to: 'front' }],
};
async function run(streamMin, chunk) {
  const set = new Map(), streams = new Map();
  const chunks = (n) => (async function* () { const b = n === NAME ? bytes : parts.get(n); for (let o = 0; o < b.length; o += chunk) yield b.subarray(o, o + chunk); })();
  await applyEdits({ kind: 'hwpx', getPart: async (n) => (n === NAME ? bytes : parts.get(n) ?? null), setPart: (n, v) => set.set(n, v), removePart: (n) => set.set(n, null), names: [...parts.keys()], edits,
    partChunks: (n) => chunks(n), setPartStream: (n, fn) => streams.set(n, fn), streamMin });
  let xml = set.get(NAME);
  if (streams.has(NAME)) { const out = []; for await (const c of streams.get(NAME)(() => chunks(NAME))) out.push(c); xml = new TextDecoder().decode(await new Blob(out).arrayBuffer()); }
  return { xml, hpf: set.get('Contents/content.hpf'), removed: [...set].filter(([, v]) => v === null).map(([k]) => k), streamed: streams.has(NAME) };
}
const ref = await run(Infinity, 1 << 20);
ok(!ref.streamed && typeof ref.xml === 'string', 'text route: reference made');
for (const chunk of [1 << 20, 4096, 777, 61]) {
  const r = await run(0, chunk);
  ok(r.streamed, `stream route taken (chunks of ${chunk} bytes)`);
  ok(r.xml === ref.xml, `chunks of ${chunk}: the streamed section is identical to the text route's (${r.xml.length} chars)`);
  ok(r.hpf === ref.hpf && JSON.stringify(r.removed) === JSON.stringify(ref.removed), `chunks of ${chunk}: package list and removed picture files the same`);
}
const small = await run(1 << 30, 4096);
ok(!small.streamed && small.xml === ref.xml, 'a small part takes the text route');
ok(listPics(ref.xml).length === nPics - 1, 'one picture deleted');
console.log(`\n${pass} passed, ${fails} failed`); process.exit(fails ? 1 : 0);
