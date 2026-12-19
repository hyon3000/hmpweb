// Writes a synthetic .nwctxt of roughly <MB> megabytes (4 staves, bars of 4 quarter notes/chords) to <path>. Usage: node gen-big.mjs <path> <MB>
import fs from 'node:fs';
const [, , out, mb = '100'] = process.argv;
const target = +mb * 1048576, staves = 4;
const fd = fs.openSync(out, 'w');
let written = 0;
const w = s => { const b = Buffer.from(s); fs.writeSync(fd, b); written += b.length; };
w('!NoteWorthyComposer(2.75)\n|SongInfo|Title:"Synthetic"|Author:"gen"|\n');
const perStaff = target / staves;
for (let s = 0; s < staves; s++) {
  w(`|AddStaff|Name:"Staff ${s + 1}"|Group:"Standard"|\n|Clef|Type:${s % 2 ? 'Bass' : 'Treble'}|\n|Key|Signature:Bb|\n|TimeSig|Signature:4/4|\n`);
  let size = 0, bar = 0, buf = '';
  while (size < perStaff) {
    for (let i = 0; i < 4; i++) buf += `|Note|Dur:Quarter|Pos:${(bar * 3 + i * 2) % 9 - 4}${i === 3 ? '^' : ''}|\n`;
    buf += '|Bar|\n';
    bar++;
    if (buf.length > 1 << 20) { w(buf); size += buf.length; buf = ''; }
  }
  w(buf); size += buf.length;
}
fs.closeSync(fd);
console.log('wrote', written, 'bytes');
