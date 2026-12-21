// Synthetic tests for the binary .nwc reader: `node nwc-binary-test.mjs`. Every byte below is hand-made for these tests (no real files).
globalThis.HMP_SCORE_DEBUG = false;
import zlib from 'node:zlib';
import { convertLines } from '../gpl/convert.js';
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL:', m); } };
const all = async g => { const a = []; for await (const l of g) a.push(JSON.parse(l)); return a; };
const errOf = async (b, e) => { try { await all(convertLines(b, e)); return null; } catch (x) { return x.friendly || x.message; } };
const S = s => [...Buffer.from(s + '\0', 'latin1')];
const u16 = v => [v & 255, (v >> 8) & 255];
const Z = n => new Array(n).fill(0);

export function build({ minor = 1, b0 = 75, objs = [], staffName = 'Test', title = 'Synthetic', staves = 1 } = {}) {
  const v22 = minor >= 2;
  const o = [...Buffer.from('[NoteWorthy ArtWare]\0\0\0[NoteWorthy Composer]\0', 'latin1'), b0, minor, 2, 0, 0, 0];
  o.push(...S('user'), ...S('key'), ...Z(10), ...S(title), ...S('Me'));
  if (v22) o.push(...S('Lyr'));
  o.push(...S('c1'), ...S('c2'), ...S(''), ...S('YY_'), ...S('F2'), 4, 0, 1, 0, ...S('0.5 0.5 0.5 0.5'), ...Z(v22 ? 37 : 36), ...u16(16));
  for (let i = 0; i < 12; i++) o.push(...S('Arial'), 0, 10, 0, 0);
  o.push(...Z(v22 ? 5 : 4), ...u16(staves));
  const head = new Uint8Array(o), body = new Uint8Array(objs.flat()), one = [];
  if (v22) one.push(...Z(4));
  one.push(...S(staffName), ...S('Standard'), ...Z(11), ...u16(0), ...(v22 ? Z(8) : []), ...u16(0), ...u16(0xfffa), ...u16(4), ...Z(v22 ? 2 : 2 - 0), ...Z(7), ...Z(7), ...u16(objs.length + 2));
  const oneB = new Uint8Array(one), per = oneB.length + body.length, out = new Uint8Array(head.length + per * staves);
  out.set(head);
  for (let k = 0; k < staves; k++) { out.set(oneB, head.length + k * per); out.set(body, head.length + k * per + oneB.length); }
  return out;
}
const clef = (c = 0) => [0, 0, 0, ...u16(c), ...u16(0)];
const key = (fl = 0, sh = 0) => [1, 0, 0, ...u16(fl), ...u16(sh), ...Z(6)];
const ts = (n, e, st = 0) => [5, 0, 0, ...u16(n), ...u16(e), ...u16(st)];
const note = (dur, pos, tail = 5, C = 0) => [8, 0, 0, dur, 0, 0, 0, C, 0, pos & 255, tail];
const rest = dur => [9, 0, 0, dur, 0, 0, 0, 0, 0, 0, 0];
const bar = (st = 0) => [2, 0, 0, st, 0];
const notesOf = m => m.v[0].flat().filter(e => e.k === 'n' || e.k === 'c' || e.k === 'r');

const objs = [clef(0), key(0x13, 0), ts(4, 2), note(2, 0), note(2, 1), note(1, -2, 5, 4), bar(), [...note(2, 2, 5 | 0x40), 0], note(2, 2), rest(1), bar(1)];
const raw = build({ objs });
const r = await all(convertLines(raw, 'nwc'));
ok(r[0].title === 'Synthetic' && r[0].staves === 1, 'header and title');
ok(r[1].name === 'Test', 'staff name');
const m0 = r.find(x => x.m === 0), m1 = r.find(x => x.m === 1);
ok(m0 && m0.ks === -3 && m0.ts[0] === 4, 'key (3 flats) and time signature');
ok(JSON.stringify(notesOf(m0).map(e => e.p + ':' + e.d + ':' + (e.dt || 0))) === '["Bb4:4:0","C5:4:0","G4:2:1"]', 'pitches, durations, dotted: ' + JSON.stringify(notesOf(m0)));
ok(m1 && notesOf(m1)[0].tie === 1, 'tie flag keeps record in sync');
ok(m1 && notesOf(m1).length === 3, "records after tie byte are read: " + JSON.stringify(m1 && m1.v));

// containers
const z = zlib.deflateSync(Buffer.from(raw));
const nwz = new Uint8Array([...Buffer.from('[NWZ]\0'), ...z]);
ok(JSON.stringify(await all(convertLines(nwz, 'nwc'))) === JSON.stringify(r), '[NWZ] + zlib wrapper gives the same score');
const chunked = new ReadableStream({ start(c) { for (let p = 0; p < nwz.length; p += 7) c.enqueue(nwz.slice(p, p + 7)); c.close(); } });
ok(JSON.stringify(await all(convertLines(chunked, 'nwc'))) === JSON.stringify(r), 'NWZ in 7-byte stream chunks');
ok(JSON.stringify(await all(convertLines(build({ minor: 2, b0: 0, objs }), 'nwc')).then(a => a.find(x => x.m === 0).v)) === JSON.stringify(m0.v), '2.02 layout (extra staff bytes) gives the same notes');

// unknown record: earlier staves/measures are kept; nothing decoded: friendly error
const bad = build({ objs: [clef(0), ts(4, 2), note(2, 0), note(2, 0), note(2, 0), note(2, 0), bar(), [0xff, 0x7f, 0, 0, 0, 0]] });
const rb = await all(convertLines(bad, 'nwc'));
ok(rb.some(x => x.m === 0), 'unknown record type ends the staff but keeps what was decoded');
ok(/not supported yet/.test(await errOf(build({ objs: [[0xff, 0x7f, 0, 0]] }), 'nwc') || ''), 'unknown first record -> not supported yet');
ok(/not supported yet/.test(await errOf(build({ minor: 9 }), 'nwc') || ''), 'future version -> not supported yet');
ok((await errOf(raw.slice(0, 200), 'nwc')) !== null, 'truncated header gives a friendly error');
for (const cut of [60, 150, 330, raw.length - 3]) { const e = await errOf(raw.slice(0, cut), 'nwc'); ok(e === null || typeof e === 'string', 'truncated at ' + cut + ' never throws raw'); }

// unknown record types never truncate the score: skipped by resynchronising, with a friendly warning in the header
{
  const mid = [0x12, 0, 0, 1, 2, 3, 4, 5]; // unknown type 18 with 8 bytes
  const o2 = [clef(0), ts(4, 2), note(2, 0), note(2, 0), note(2, 0), note(2, 0), bar(), mid, note(2, 1), note(2, 1), note(2, 1), note(2, 1), bar(), note(2, 2), note(2, 2), note(2, 2), note(2, 2), bar()];
  const ru = await all(convertLines(build({ objs: o2 }), 'nwc'));
  ok(ru.filter(x => x.m !== undefined).length === 3 && notesOf(ru.find(x => x.m === 2)).length === 4, 'unknown record skipped, later bars kept');
  ok(JSON.stringify(ru[0].warnings) === '["Some NWC items were skipped"]', 'warning line in the header');
  const rc = await all(convertLines(build({ objs: [clef(0), ts(4, 2), note(2, 0), note(2, 0), note(2, 0), note(2, 0), bar(), note(2, 1), note(2, 1), note(2, 1), note(2, 1), bar()] }), 'nwc'));
  ok(rc[0].warnings === undefined, 'no warning when nothing was skipped');
  const re = await all(convertLines(build({ objs: [clef(0), ts(4, 2), [3, 0, 0, 3, 0, 0, 0], note(2, 0), note(2, 0), note(2, 0), note(2, 0), bar(), note(2, 1), note(2, 1), note(2, 1), note(2, 1), bar()] }), 'nwc'));
  ok(re.filter(x => x.m !== undefined).length === 2, 'Ending record (type 3) does not truncate the score');
}

// embedded 2.75 text
const txt = '!NoteWorthyComposer(2.75)\n|SongInfo|Title:"Embedded"|\n|AddStaff|Name:"A"|\n|Clef|Type:Treble|\n|TimeSig|Signature:4/4|\n|Note|Dur:4th|Pos:0|\n|Bar|\n!NoteWorthyComposer-End\n';
const emb = new Uint8Array([...Buffer.from('[NoteWorthy ArtWare]\0\0\0[NoteWorthy Composer]\0', 'latin1'), 75, 2, 2, 0, 0, 0, ...S('u'), ...S('k'), ...Z(10), ...Buffer.from(txt)]);
ok((await all(convertLines(emb, 'nwc')))[0].title === 'Embedded', 'text embedded in a binary file is passed through');

// memory: a few MB of notes decoded from a constructed file
const many = []; for (let i = 0; i < 12000; i++) { many.push(note(2, i % 9 - 4), note(2, i % 7 - 3), note(2, 0), note(2, 1), bar()); }
const big = build({ objs: [clef(0), ts(4, 2), ...many], staves: +(process.env.NWC_BIG_STAVES || 10) });
if (process.env.NWC_BIG_OUT) { (await import('node:fs')).writeFileSync(process.env.NWC_BIG_OUT, big); process.exit(0); } // for mem-test.mjs: NWC_BIG_OUT=/path node nwc-binary-test.mjs
const t0 = process.memoryUsage().rss; let cnt = 0;
for await (const l of convertLines(big, 'nwc')) cnt++;
console.log(`big: ${(big.length / 1048576).toFixed(1)} MB in, ${cnt} lines, rss delta ${((process.memoryUsage().rss - t0) / 1048576).toFixed(0)} MB`);
ok(cnt > 10000, 'large constructed file converts');
console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
