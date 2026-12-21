// Lossless .nwctxt -> .hmpscore -> .nwctxt round trip on SYNTHETIC scores that use every object/option of the public NWC 2.75 text format
// that this project knows (nwc-roundtrip-1/2.nwctxt are hand made, no real music). Run: node nwc-roundtrip-test.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { convertLines } from '../gpl/convert.js';
import { exportLines } from '../gpl/export.js';
const dir = path.dirname(fileURLToPath(import.meta.url));
let pass = 0, fail = 0;
const ok = (c, msg) => { if (c) pass++; else { fail++; console.log('FAIL:', msg); } };
const all = async g => { const a = []; for await (const l of g) a.push(l); return a; };
const enc = s => new TextEncoder().encode(s);

// Normalisation (each item is semantically neutral in the nwctxt grammar): CRLF -> LF and trimmed lines; the "|Key:value" options of one object are
// an unordered set (sorted); the comma lists of Dur / Dur2 / Opts are flag sets (sorted; Pos lists keep their order); decimal numbers compare by value.
function split(line) { const p = []; let cur = '', q = false; for (let i = 1; i < line.length; i++) { const c = line[i]; if (c === '\\' && i + 1 < line.length) { cur += c + line[++i]; continue; } if (c === '"') { q = !q; cur += c; continue; } if (c === '|' && !q) { p.push(cur); cur = ''; continue; } cur += c; } if (cur || !p.length) p.push(cur); return p; }
function norm(line) {
  line = line.replace(/\r$/, '').trim(); if (!line) return null; if (line[0] !== '|') return line;
  const p = split(line), o = p.slice(1).map(s => { const k = s.indexOf(':'); let key = k < 0 ? s : s.slice(0, k), v = k < 0 ? '' : s.slice(k + 1); if (['Dur', 'Dur2', 'Opts'].includes(key)) v = v.split(',').map(x => x.trim()).sort().join(','); else if (/^-?\d+\.\d+$/.test(v)) v = String(parseFloat(v)); return key + ':' + v; }).sort();
  return '|' + p[0] + (o.length ? '|' + o.join('|') : '');
}
const normText = t => t.split('\n').map(norm).filter(l => l !== null);
const diff = (a, b) => { const m = new Map(); for (const l of a) m.set(l, (m.get(l) || 0) + 1); for (const l of b) m.set(l, (m.get(l) || 0) - 1); return [...m].filter(([, n]) => n).map(([l, n]) => (n > 0 ? '- ' : '+ ') + l); };

for (const f of ['nwc-roundtrip-1.nwctxt', 'nwc-roundtrip-2.nwctxt']) {
  const text = fs.readFileSync(path.join(dir, f), 'utf8');
  const hs = await all(convertLines(enc(text), 'nwctxt'));
  const back = (await all(exportLines(hs, 'nwctxt'))).join('\n');
  const d = diff(normText(text), normText(back));
  ok(d.length === 0, f + ' round trip differences: ' + d.slice(0, 6).join(' // '));
  const hs2 = await all(convertLines(enc(back), 'nwctxt')), back2 = (await all(exportLines(hs2, 'nwctxt'))).join('\n');
  ok(diff(normText(back), normText(back2)).length === 0, f + ' second pass is stable');
  ok(JSON.parse(hs[0]).nwc && JSON.parse(hs[1]).nwc, f + ' passthrough bags present (header and staff)');
}

// Edit semantics: the bag is kept while the attribute is untouched, and dropped / overridden when the user edits that attribute.
{
  const text = fs.readFileSync(path.join(dir, 'nwc-roundtrip-1.nwctxt'), 'utf8');
  const hs = await all(convertLines(enc(text), 'nwctxt'));
  const ed = hs.map(l => JSON.parse(l));
  ed[1].name = 'Renamed'; ed[1].nwcName = undefined; ed[1].trans = 2;
  const back = (await all(exportLines(ed.map(o => JSON.stringify(o)), 'nwctxt'))).join('\n');
  ok(/\|AddStaff\|Name:"Renamed"/.test(back), 'edited staff name is written');
  ok(/\|StaffProperties\|[^\n]*Device:0/.test(back), 'untouched staff option (Device) still written after a name edit');
  ok(/\|StaffInstrument\|[^\n]*Trans:2/.test(back), 'edited transposition is written');
  // delete an object: its bag goes with it
  const ms = ed.filter(o => o.m !== undefined);
  for (const m of ms) for (const sv of m.v) for (let i = 0; i < sv.length; i++) sv[i] = sv[i].filter(e => e.k !== 'o' || e.t !== 'pedalpt');
  const back2 = (await all(exportLines(ed.map(o => JSON.stringify(o)), 'nwctxt'))).join('\n');
  ok(!/SustainPedal/.test(back2), 'deleted object (and its bag) is gone');
}
console.log(`nwc round trip: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
