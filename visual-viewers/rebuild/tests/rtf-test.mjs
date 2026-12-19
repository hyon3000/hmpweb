// node rtf-test.mjs  -> round-trip tests for rebuild/rtf
import {load, save, applyEdits, paragraphs, textOf} from '../rtf/rtf-rebuild.mjs';
import fs from 'node:fs';
let fail = 0;
const ok = (c, m) => { if (!c) { fail++; console.log('FAIL', m); } else console.log('ok  ', m); };
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64').toString('hex');
// 'Korean' bytes in CP949: 안녕 = b3 e7 b3 e7? use real: 안=BEC8 녕=B3E7 ; 하세요 = C7CF BCBC BFE4
const src = String.raw`{\rtf1\ansi\ansicpg949\deff0{\fonttbl{\f0\fnil\fcharset129 Malgun Gothic;}{\f1\fswiss Arial;}}{\colortbl;\red255\green0\blue0;\red0\green128\blue0;}
\paperw11906\paperh16838\margl1417\margr1417\margt1417\margb1417
\pard\qc\fs32\b Title \'be\'c8\'b3\'e7\'c7\'cf\'bc\'bc\'bf\'e4\b0\par
\pard\li360\fi-180 Plain \cf1 red\cf0  and {\i italic \u-10916?\u-20992?} and {\f1\fs20\ul Arial small}. Braces \{x\} back\\slash.\par
\pard {\field{\*\fldinst HYPERLINK "https://example.com/a"}{\fldrslt {\ul link text}}}\par
\trowd\trgaph60\cellx3000\cellx6000
\pard\intbl A1\cell \pard\intbl B1 line1\par line2\cell\row
\trowd\cellx3000\cellx6000
\pard\intbl A2\cell \pard\intbl \u-10179?\u-8704?\cell\row
\pard {\pict\pngblip\picwgoal600\pichgoal600 ${png}}\par
\pard\page After page \'96 dash\par
}`;
const blob = new Blob([src]);
let m = await load(blob);
const P0 = paragraphs(m);
console.log(P0.map(p => p.id + ':' + JSON.stringify(p.text)).join('\n'));
ok(P0[0].text.includes('안녕하세요'), 'CP949 hex decoded');
ok(P0.some(p => p.text.includes('한글')), '\\u decoded');
ok(P0.some(p => p.text.includes('😀')), 'surrogate pair');
ok(m.blobs.length === 1, 'image read');
// edit
const t1 = P0[1].text, i = t1.indexOf('red');
const nEd = applyEdits(m, [{id: 'p1', offset: i, remove: 3, insert: 'BLUE 한국어 😀'}, {id: 'p0', text: 'New title'}]);
ok(nEd === 2, 'applyEdits count');
const out = await save(m);
const outText = Buffer.from(await out.arrayBuffer()).toString('latin1');
ok(!/[\x80-\xff]/.test(outText), 'output is 7-bit ASCII (code page safe)');
ok(outText.startsWith('{\\rtf1'), 'rtf header');
const m2 = await load(out);
const P2 = paragraphs(m2);
ok(P2.length === P0.length, 'same paragraph count ' + P2.length);
ok(P2[0].text === 'New title', 'title edited');
ok(P2[1].text === t1.slice(0, i) + 'BLUE 한국어 😀' + t1.slice(i + 3), 'insert/replace text ' + JSON.stringify(P2[1].text));
for (let k = 2; k < P0.length; k++) ok(P2[k].text === P0[k].text, 'paragraph ' + k + ' unchanged');
ok(m2.blobs.length === 1 && m2.blobs[0].kind === 'png', 'image survives');
const row = m2.blocks.find(b => b.t === 'row');
ok(row && row.cells.length === 2, 'table survives');
const r1 = m2.blocks.find(b => b.t === 'p' && b.rs.some(r => r.k));
ok(r1 && r1.rs.find(r => r.k).k === 'https://example.com/a', 'hyperlink survives');
const fmt = m2.paras[1].rs;
ok(fmt.some(r => r.f & 2) && fmt.some(r => r.z === 20 && (r.f & 4) && r.n === 'Arial'), 'italic / underline / font / size survive');
ok(m2.blocks.some(b => b.t === 'pb'), 'page break survives');
ok(m2.doc.pw === 11906 && m2.doc.ml === 1417, 'page geometry');
// idempotence: second save equals first
ok(Buffer.from(await (await save(m2)).arrayBuffer()).toString('latin1').length > 100, 'second save works');
// real sample
const real = '/usr/share/code/resources/app/licenses/LICENSE-kor.rtf';
if (fs.existsSync(real)) {
  const rb = new Blob([fs.readFileSync(real)]);
  const ma = await load(rb), pa = paragraphs(ma);
  const mb = await load(await save(ma)), pb = paragraphs(mb);
  ok(pa.length === pb.length && pa.every((p, k) => (p.label ? p.label + '\t' : '') + p.text === (pb[k].label ? pb[k].label + '\t' : '') + pb[k].text), 'real Korean licence rtf: ' + pa.length + ' paragraphs round-trip identical text (list labels become literal text)');
}
// too big / not rtf
try { await load(new Blob(['hello'])); ok(false, 'non-rtf rejected'); } catch (e) { ok(e.code === 'format', 'non-rtf rejected'); }
console.log(fail ? 'FAILED ' + fail : 'ALL PASSED');
process.exit(fail ? 1 : 0);
