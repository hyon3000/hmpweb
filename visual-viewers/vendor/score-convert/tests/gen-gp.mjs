// Hand-authors small Guitar Pro 3/4/5 files from the layout the reader implements: node gen-gp.mjs <outdir>
import fs from 'node:fs';
class W {
  constructor() { this.a = []; }
  u8(v) { this.a.push(v & 255); return this; } i32(v) { for (let i = 0; i < 4; i++) this.a.push((v >> (8 * i)) & 255); return this; } i16(v) { this.a.push(v & 255, (v >> 8) & 255); return this; }
  zero(n) { for (let i = 0; i < n; i++) this.a.push(0); return this; }
  raw(s, n) { const b = Buffer.from(s, 'latin1'); for (let i = 0; i < n; i++) this.a.push(i < b.length ? b[i] : 0); return this; }
  bs(s, size) { this.u8(Math.min(s.length, size)); return this.raw(s, size); }
  ibs(s) { this.i32(s.length + 1); return this.bs(s, s.length); }
  bytes() { return new Uint8Array(this.a); }
}
function build(ver) { // ver: 3 | 4 | 5
  const w = new W();
  w.bs(ver === 3 ? 'FICHIER GUITAR PRO v3.00' : ver === 4 ? 'FICHIER GUITAR PRO v4.00' : 'FICHIER GUITAR PRO v5.00', 30);
  const info = ver === 5 ? ['GP Sample', '', 'Artist', '', 'Lyr', 'Comp', '(c) me', '', ''] : ['GP Sample', '', 'Artist', '', 'Comp', '(c) me', '', ''];
  for (const s of info) w.ibs(s);
  w.i32(0);
  if (ver < 5) w.u8(0);
  if (ver >= 4) { w.i32(0); for (let i = 0; i < 5; i++) { w.i32(0); w.i32(0); } }
  if (ver === 5) { for (let i = 0; i < 7; i++) w.i32(0); w.i16(0); for (let i = 0; i < 10; i++) w.ibs(''); w.ibs('Moderato'); }
  w.i32(100); // tempo
  if (ver === 5) { w.u8(255); w.zero(3); w.i32(0); } else if (ver === 4) { w.u8(1); w.zero(3); w.u8(0); } else { w.u8(1); w.zero(3); } // key (G major)
  for (let i = 0; i < 64; i++) { w.i32(i === 0 ? 25 : i === 1 ? 33 : 0); w.u8(13).u8(8).u8(0).u8(0).u8(0).u8(0).zero(2); }
  w.i32(3).i32(2); // measures, tracks
  // headers
  const hdr = (i, flags, extra) => { if (ver === 5 && i > 0) w.u8(0); w.u8(flags); extra(); if (ver === 5) { if (flags & 3) w.zero(4); if (!(flags & 0x10)) w.u8(0); w.u8(0); } };
  hdr(0, 0x01 | 0x02 | 0x04 | 0x40, () => { w.u8(4).u8(4); w.u8(ver === 5 ? 1 : 1).u8(0); });
  hdr(1, 0, () => {});
  hdr(2, 0x08, () => { w.u8(ver === 5 ? 2 : 1); });
  // tracks
  const track = (n, name, tun, ch) => {
    if (ver === 5) w.u8(0);
    w.u8(0).bs(name, 40).i32(tun.length); for (let i = 0; i < 7; i++) w.i32(i < tun.length ? tun[i] : 0);
    w.i32(1).i32(ch).i32(ch).i32(24).i32(0).zero(4);
    if (ver === 5) w.zero(44);
  };
  track(0, 'Guitar', [64, 59, 55, 50, 45, 40], 1);
  track(1, 'Bass', [43, 38, 33, 28], 2);
  if (ver === 5) w.u8(0).u8(0);
  const note = (str, fret, type, vel) => { // string 1..n
    let f = 0x20 | (vel ? 0x10 : 0); w.u8(f); w.u8(type); if (vel) w.u8(vel); w.u8(fret); if (ver === 5) w.u8(0);
  };
  const beat = (dur, notes, flags = 0, tup = 0, extra = null) => {
    w.u8(flags | (tup ? 0x20 : 0)); w.u8(dur & 255); if (tup) w.i32(tup);
    if (extra) extra();
    let mask = 0; for (const n of notes) mask |= 1 << (7 - n[0]); w.u8(notes.length ? mask : 0);
    for (const n of notes) note(n[0], n[1], n[2] || 1, n[3]);
    if (ver === 5) w.i16(0);
  };
  const rest = (dur) => { w.u8(0x40); w.u8(2); w.u8(dur & 255); w.u8(0); if (ver === 5) w.i16(0); };
  const measure = (fn) => { fn(0); };
  // measure 1, guitar: quarter e-string fret 3 (G3? string 1 high E fret 3 = G4), quarter + chord(str2 fret 1, str3 fret 0), eighth triplet x3, half? -> 4/4: q q h
  const m1 = (tr) => {
    const voice = (fn) => { fn(); };
    if (tr === 0) { w.i32(3); beat(0, [[1, 3, 1, 5]]); beat(0, [[2, 1], [3, 0]]); beat(-1, [[1, 5]]); }
    else { w.i32(2); beat(0, [[2, 0]]); beat(-1, [[3, 2]]); }
  };
  const m2 = (tr) => {
    if (tr === 0) { w.i32(4); beat(0, [[1, 5, 2]]); beat(1, [[1, 7]], 0, 3); beat(1, [[1, 8]], 0, 3); beat(1, [[1, 7]], 0, 3); }
    else { w.i32(1); rest(-2); }
  };
  const m3 = (tr) => { if (tr === 0) { w.i32(1); beat(-2, [[1, 3, 3]]); } else { w.i32(1); rest(-2); } };
  for (const fn of [m1, m2, m3]) for (let tr = 0; tr < 2; tr++) {
    if (ver === 5) { fn(tr); w.i32(0); w.u8(0); } else fn(tr);
  }
  return w.bytes();
}
const dir = process.argv[2];
for (const v of [3, 4, 5]) fs.writeFileSync(`${dir}/sample.gp${v}`, build(v));
