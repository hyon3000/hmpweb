// Regression cases for executable-viewer parsing bugs found by exe-fuzz.mjs and by reading the parsers.
// Every input is built here with DataView/struct code (no binary fixtures). Run: node visual-viewers/exe/tests/exe-parse-safety.test.mjs
import { Src } from '../exe-core.mjs?v=221';
import { parseELF } from '../exe-elf.mjs?v=221';
import { parsePE } from '../exe-pe.mjs?v=221';
import { parseMachO } from '../exe-macho.mjs?v=221';
import { parseAR } from '../exe-ar.mjs?v=221';
import { loadWorker, FakeBlob } from './exe-fuzz.mjs';
let pass = 0, fail = 0; const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL:', m); } };
const blobOf = u8 => new Blob([u8]); const srcOf = u8 => new Src(blobOf(u8));
const enc = s => Uint8Array.from(s, c => c.charCodeAt(0));
function W(n) { const u = new Uint8Array(n); const d = new DataView(u.buffer); return { u, d, str(o, s) { u.set(enc(s), o); } }; }

// ---------- minimal ELF with .dynsym + .rela.plt (little- and big-endian, 32/64) ----------
function buildElf(cls64, be) {
  const E = !be; const w = W(0x400); const d = w.d;
  const es = cls64 ? 24 : 16, shsz = cls64 ? 64 : 40, ehsz = cls64 ? 64 : 52;
  w.u.set([0x7f, 0x45, 0x4c, 0x46, cls64 ? 2 : 1, be ? 2 : 1, 1], 0);
  const dynstr = '\0puts\0exported_fn\0'; const strOff = 0x100, symOff = 0x140, relOff = 0x1a0, shstrOff = 0x1e0, shOff = 0x240;
  w.str(strOff, dynstr);
  const sym = (o, name, info, shndx, val) => { if (cls64) { d.setUint32(o, name, E); d.setUint8(o + 4, info); d.setUint16(o + 6, shndx, E); d.setBigUint64(o + 8, BigInt(val), E); } else { d.setUint32(o, name, E); d.setUint32(o + 4, val, E); d.setUint8(o + 12, info); d.setUint16(o + 14, shndx, E); } };
  sym(symOff + es, 1, 0x12, 0, 0); sym(symOff + 2 * es, 6, 0x12, 1, 0x1000); // #1 undefined "puts", #2 defined "exported_fn"
  if (cls64) { d.setBigUint64(relOff, 0x3000n, E); d.setBigUint64(relOff + 8, (2n << 32n) | 7n, E); } // r_info = (sym 2 << 32) | type 7
  else { d.setUint32(relOff, 0x3000, E); d.setUint32(relOff + 4, (2 << 8) | 7, E); }
  const names = ['', '.text', '.dynstr', '.dynsym', '.rela.plt', '.shstrtab']; let sh = '\0', offs = [0]; for (let i = 1; i < names.length; i++) { offs[i] = sh.length; sh += names[i] + '\0'; } w.str(shstrOff, sh);
  const S = [[0, 0, 0, 0, 0, 0, 0, 0, 0], [offs[1], 1, 6, 0x1000, 0x40, 0x10, 0, 0, 0], [offs[2], 3, 2, 0x2800, strOff, dynstr.length, 0, 0, 0], [offs[3], 11, 2, 0x2900, symOff, es * 3, 2, 1, es], [offs[4], 4, 2, 0x2a00, relOff, cls64 ? 24 : 8, 3, 1, cls64 ? 24 : 8], [offs[5], 3, 0, 0, shstrOff, sh.length, 0, 0, 0]];
  S[4][1] = cls64 ? 4 : 9;
  S.forEach((s, i) => { const o = shOff + i * shsz; d.setUint32(o, s[0], E); d.setUint32(o + 4, s[1], E); if (cls64) { d.setBigUint64(o + 8, BigInt(s[2]), E); d.setBigUint64(o + 16, BigInt(s[3]), E); d.setBigUint64(o + 24, BigInt(s[4]), E); d.setBigUint64(o + 32, BigInt(s[5]), E); d.setUint32(o + 40, s[6], E); d.setUint32(o + 44, s[7], E); d.setBigUint64(o + 56, BigInt(s[8]), E); } else { d.setUint32(o + 8, s[2], E); d.setUint32(o + 12, s[3], E); d.setUint32(o + 16, s[4], E); d.setUint32(o + 20, s[5], E); d.setUint32(o + 24, s[6], E); d.setUint32(o + 28, s[7], E); d.setUint32(o + 36, s[8], E); } });
  if (cls64) { d.setUint16(16, 3, E); d.setUint16(18, 62, E); d.setUint32(20, 1, E); d.setBigUint64(24, 0x1000n, E); d.setBigUint64(40, BigInt(shOff), E); d.setUint16(52, 64, E); d.setUint16(58, 64, E); d.setUint16(60, S.length, E); d.setUint16(62, 5, E); }
  else { d.setUint16(16, 3, E); d.setUint16(18, 3, E); d.setUint32(20, 1, E); d.setUint32(24, 0x1000, E); d.setUint32(32, shOff, E); d.setUint16(40, 52, E); d.setUint16(46, 40, E); d.setUint16(48, S.length, E); d.setUint16(50, 5, E); }
  void ehsz; return w.u;
}
for (const [c64, be] of [[true, false], [true, true], [false, false], [false, true]]) {
  const tag = (c64 ? 'ELF64 ' : 'ELF32 ') + (be ? 'BE' : 'LE'); const M = await parseELF(srcOf(buildElf(c64, be)));
  ok(M && M.sections.length === 5, tag + ': sections parsed');
  ok(M && M.imports.some(i => i.name === 'puts'), tag + ': undefined dynsym "puts" is an import');
  // r_info of an ELF64 relocation is stored as one 64-bit word: in a big-endian file the symbol index is the FIRST 32-bit half (was read from the wrong half)
  ok(M && M.gotMap.get(0x3000) === 'exported_fn', tag + ': relocation symbol index/type are read per byte order (got ' + (M && M.gotMap.get(0x3000)) + ')');
}

// ---------- ELF: a symbol table that claims 2^40 bytes must not loop for ever (and must stay fast) ----------
{
  const u = buildElf(true, false); const d = new DataView(u.buffer); const shOff = 0x240; d.setBigUint64(shOff + 3 * 64 + 32, 1n << 40n, true); // .dynsym size
  d.setUint32(shOff + 3 * 64 + 4, 2, true); // make it a plain SYMTAB so the loop runs the long path
  const t0 = performance.now(); const M = await parseELF(srcOf(u)); ok(M && performance.now() - t0 < 1500, 'ELF: huge symtab size is clamped to the file (' + Math.round(performance.now() - t0) + ' ms)');
}
// ---------- ELF: e_shentsize smaller than the struct, short header, bad class ----------
{
  const u = buildElf(true, false); new DataView(u.buffer).setUint16(58, 40, true); // 64-bit file with 40-byte section entries
  let thrown = null; try { await parseELF(srcOf(u)); } catch (e) { thrown = e; } ok(!thrown, 'ELF64 with e_shentsize 40 does not throw (' + (thrown && thrown.message) + ')');
  const v = buildElf(false, false).slice(0, 40); ok((await parseELF(srcOf(v))) === null, 'ELF cut inside its header: null (shown as raw bytes), not an exception');
  const x = buildElf(true, false); x[4] = 9; ok((await parseELF(srcOf(x))) === null, 'ELF with an invalid class byte: null');
}

// ---------- PE32+: import by ordinal (the 64-bit thunk 0x8000000000000005 is a double that has lost its low bits) ----------
function buildPe64() {
  const w = W(0x400), d = w.d; w.str(0, 'MZ'); d.setUint32(60, 0x40, true); w.str(0x40, 'PE\0\0');
  d.setUint16(0x44, 0x8664, true); d.setUint16(0x46, 1, true); d.setUint16(0x54, 240, true); d.setUint16(0x56, 0x22, true);
  const oo = 0x58; d.setUint16(oo, 0x20b, true); d.setUint32(oo + 16, 0x1000, true); d.setBigUint64(oo + 24, 0x140000000n, true); d.setUint32(oo + 32, 0x1000, true); d.setUint32(oo + 36, 0x200, true); d.setUint32(oo + 56, 0x2000, true); d.setUint32(oo + 60, 0x200, true); d.setUint16(oo + 68, 3, true); d.setUint32(oo + 108, 16, true);
  d.setUint32(oo + 112 + 8, 0x1000, true); d.setUint32(oo + 112 + 12, 40, true); // import directory
  const sh = oo + 240; w.str(sh, '.idata'); d.setUint32(sh + 8, 0x200, true); d.setUint32(sh + 12, 0x1000, true); d.setUint32(sh + 16, 0x200, true); d.setUint32(sh + 20, 0x200, true); d.setUint32(sh + 36, 0x40000040, true);
  const s = 0x200; d.setUint32(s, 0x1040, true); d.setUint32(s + 12, 0x1080, true); d.setUint32(s + 16, 0x1060, true);
  d.setUint32(s + 0x40, 5, true); d.setUint32(s + 0x44, 0x80000000, true); // thunk 0x8000000000000005
  w.str(s + 0x80, 'KERNEL32.dll'); return w.u;
}
{
  const M = await parsePE(srcOf(buildPe64())); ok(M && M.imports.length === 1, 'PE32+: one import');
  ok(M && M.imports[0] && M.imports[0].ordinal === 5 && M.imports[0].name === '#5', 'PE32+: import by ordinal keeps its number (got ' + (M && M.imports[0] && M.imports[0].name) + ')');
  ok(M && M.imports[0] && M.imports[0].lib === 'KERNEL32.dll', 'PE32+: DLL name');
}
// ---------- PE cut short in the middle of the optional header / section table: partial result, no exception ----------
{
  const full = buildPe64(); let thrown = 0; for (const n of [0x40, 0x44, 0x60, 0x100, 0x150, 0x1ff, 0x230]) { try { const M = await parsePE(srcOf(full.slice(0, n))); void M; } catch (e) { thrown++; console.log('  threw at cut', n, e.message); } }
  ok(thrown === 0, 'PE truncated at several offsets never throws');
}
// ---------- COFF object: long section names "/4" come from the string table ----------
{
  const w = W(0x80), d = w.d; d.setUint16(0, 0x8664, true); d.setUint16(2, 1, true); d.setUint32(8, 76, true); d.setUint32(12, 1, true);
  w.str(20, '/4'); d.setUint32(20 + 16, 16, true); d.setUint32(20 + 20, 60, true); d.setUint32(20 + 36, 0x60000020, true);
  w.str(76, 'x'); d.setUint32(76 + 8, 0, true); d.setInt16(76 + 12, 1, true); d.setUint8(76 + 16, 2); // symbol "x", section 1, external
  d.setUint32(94, 4 + '.long_name_sec\0'.length, true); w.str(98, '.long_name_sec');
  const M = await parsePE(srcOf(w.u)); ok(M && M.isObj && M.sections[0].name === '.long_name_sec', 'COFF object: section name "/4" resolved (got ' + (M && M.sections[0] && M.sections[0].name) + ')');
}
// ---------- Mach-O: LC_LOAD_UPWARD_DYLIB (0x80000023) counts as a library for two-level-namespace ordinals ----------
{
  const w = W(0x100), d = w.d; d.setUint32(0, 0xfeedfacf, true); d.setUint32(4, 0x01000007, true); d.setUint32(12, 1, true); d.setUint32(16, 3, true); d.setUint32(20, 88, true);
  let o = 32; for (const [cmd, nm] of [[0xc, 'liba'], [0x80000023, 'libb']]) { d.setUint32(o, cmd, true); d.setUint32(o + 4, 32, true); d.setUint32(o + 8, 24, true); w.str(o + 24, nm); o += 32; }
  d.setUint32(o, 2, true); d.setUint32(o + 4, 24, true); d.setUint32(o + 8, 120, true); d.setUint32(o + 12, 1, true); d.setUint32(o + 16, 136, true); d.setUint32(o + 20, 8, true);
  d.setUint32(120, 1, true); d.setUint8(124, 1); d.setUint16(126, 2 << 8, true); w.str(137, '_sym');
  const M = await parseMachO(srcOf(w.u)); ok(M && M.imports.length === 1 && M.imports[0].lib === 'libb', 'Mach-O: ordinal 2 is the upward dylib (got ' + (M && M.imports[0] && M.imports[0].lib) + ')');
  // a command whose size runs past the end of the load-command area must be shown as cut off, not throw
  const t = w.u.slice(0, 110); const M2 = await parseMachO(srcOf(t)); ok(M2 && M2.warn, 'Mach-O with a cut load command: partial result and a visible warning');
}
// ---------- Mach-O fat header with a claimed slice count larger than the file ----------
{
  const w = W(8 + 20); w.d.setUint32(0, 0xcafebabe, false); w.d.setUint32(4, 30, false); // 30 slices claimed, one present
  let thrown = null; try { await parseMachO(srcOf(w.u)); } catch (e) { thrown = e; } ok(!thrown, 'fat header claiming 30 slices in a 28-byte file does not throw');
}
// ---------- ar: odd long-name bytes, huge #1/N name length, bogus member size ----------
{
  const hdr = (name, size) => name.padEnd(16) + '0'.padEnd(12) + '0'.padEnd(6) + '0'.padEnd(6) + '644'.padEnd(8) + String(size).padEnd(10) + '`\n';
  const names = new Uint8Array([0x61, 0xe9, 0x80, 0x2f, 0x0a, 0x0a]); // "a", 0xE9, 0x80, "/", newline (+1 newline: members are padded to an even size)
  const parts = [enc('!<arch>\n'), enc(hdr('//', names.length)), names, enc(hdr('/0', 4)), enc('abcd')];
  const u = new Uint8Array(parts.reduce((s, p) => s + p.length, 0)); let o = 0; for (const p of parts) { u.set(p, o); o += p.length; }
  const M = await parseAR(srcOf(u)); ok(M && M.members.n === 1, 'ar: one member'); ok(M && M.members.name[0].charCodeAt(1) === 0xe9 && M.members.name[0].charCodeAt(2) === 0x80, 'ar: long-name bytes >= 0x80 are kept as latin-1 (TextDecoder latin1 would remap 0x80)');
  const bad = [enc('!<arch>\n'), enc(hdr('#1/99999999999', 5)), enc('hello')]; const u2 = new Uint8Array(bad.reduce((s, p) => s + p.length, 0)); o = 0; for (const p of bad) { u2.set(p, o); o += p.length; }
  const M2 = await parseAR(srcOf(u2)); ok(M2 && M2.members.size.every(s => s >= 0), 'ar: member sizes are never negative');
  // symbol table claiming 20 million entries inside a tiny file must not allocate hundreds of MB
  const st = new Uint8Array(4); new DataView(st.buffer).setUint32(0, 20000000, false); const sp = [enc('!<arch>\n'), enc(hdr('/', 9999999999)), st]; const u3 = new Uint8Array(sp.reduce((s, p) => s + p.length, 0)); o = 0; for (const p of sp) { u3.set(p, o); o += p.length; }
  const { arSymbols } = await import('../exe-ar.mjs?v=221'); const M3 = await parseAR(srcOf(u3)); const r = await arSymbols(srcOf(u3), M3, 0, 10); ok(r && r.total === 0, 'ar: symbol table larger than the file is ignored');
}

// ---------- Java: a MethodHandle constant that points at itself ----------
{
  const b = []; const u2 = v => b.push(v >> 8 & 255, v & 255), u4 = v => b.push(v >>> 24, v >> 16 & 255, v >> 8 & 255, v & 255), utf = s => { b.push(1); u2(s.length); for (const c of s) b.push(c.charCodeAt(0)); };
  u4(0xcafebabe); u2(0); u2(52); u2(7); b.push(15, 6); u2(1); /* #1 MethodHandle -> #1 */ utf('BootstrapMethods'); b.push(7); u2(4); utf('T'); b.push(7); u2(4); // #2 utf, #3 class T, #4 utf, #5 class T
  u2(0x21); u2(3); u2(5); u2(0); u2(0); u2(0); u2(1); u2(2); u4(6); u2(1); u2(1); u2(0); // class attrs: BootstrapMethods { 1 method: ref #1, no args }
  const call = await loadWorker(); const t0 = performance.now();
  const o = await call({ t: 'open', file: Object.assign(blobOf(Uint8Array.from(b)), { name: 'T.class' }), opts: {} }, 8000);
  ok(o.ok && o.sum.isJava, 'Java: self-referencing class opens');
  const r = await call({ t: 'jbsm', from: 0, count: 10 }, 8000); ok(r.ok && performance.now() - t0 < 3000, 'Java: jbsm on a MethodHandle that references itself returns quickly (was an endless async recursion filling the heap)');
  // ---------- the worker: tiny and truncated inputs open (as raw bytes with a note) instead of failing ----------
  for (const [n, bytes] of [['0 bytes', []], ['1 byte', [0x7f]], ['ELF magic only', [0x7f, 0x45, 0x4c, 0x46]], ['MZ only', [0x4d, 0x5a]], ['feedfacf only', [0xcf, 0xfa, 0xed, 0xfe]], ['cafebabe only', [0xca, 0xfe, 0xba, 0xbe]], ['wasm magic only', [0, 0x61, 0x73, 0x6d]], ['3 bytes', [1, 2, 3]]]) {
    const r2 = await call({ t: 'open', file: Object.assign(blobOf(Uint8Array.from(bytes)), { name: 'x.bin' }), opts: {} }, 8000);
    ok(r2.ok === true || !(r2.raw && /RangeError|TypeError/.test(r2.raw)), 'worker: ' + n + ' does not leak a raw JS error (' + (r2.raw || '').split('\n')[0] + ')');
  }
  const ef = await call({ t: 'open', file: Object.assign(blobOf(buildElf(true, false).slice(0, 40)), { name: 'x' }), opts: {} }, 8000); ok(ef.ok && /damaged|cut short/.test(ef.sum.warn), 'worker: ELF cut inside its header opens as raw bytes with a visible note (warn: ' + (ef.sum && ef.sum.warn) + ')');
  const tr = await call({ t: 'open', file: Object.assign(blobOf(buildPe64().slice(0, 0x230)), { name: 'x.exe' }), opts: {} }, 8000); ok(tr.ok && /cut short|damaged/.test(tr.sum.warn), 'worker: truncated PE opens with a visible note (warn: ' + (tr.sum && tr.sum.warn) + ')');
  // ---------- WebAssembly: a cut-short function section announcing 500,000 functions must not make "Save listing" walk 500,000 phantom functions ----------
  { const wb = Uint8Array.from([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0, 1, 4, 1, 0x60, 0, 0, 3, 0x7f, 0xa0, 0xc2, 0x1e, 0, 0]);
    await call({ t: 'open', file: Object.assign(blobOf(wb), { name: 'x.wasm' }), opts: {} }, 8000); const t1 = performance.now(); const l = await call({ t: 'listing' }, 15000);
    ok(l.ok && performance.now() - t1 < 3000, 'wasm: listing of a damaged module with an inflated function count ends quickly (' + Math.round(performance.now() - t1) + ' ms)'); }
  // ---------- string search with a filter over one huge printable run ----------
  const big = new Uint8Array(1 << 20).fill(0x41); await call({ t: 'open', file: Object.assign(blobOf(big), { name: 'x.bin' }), opts: {} }, 8000);
  const ss = await call({ t: 'strscan', q: 'a' }, 20000); ok(ss.ok && ss.n === 1, 'strings: filter over a 1 MB single run works (' + (ss.raw || ss.err || ss.n) + ')');
}
// ---------- .pyc cut off right after the code-object marker: "locate" used to read cps[0] of an empty list ----------
{
  const call = await loadWorker('pyc'); const hex = 'cb0d0d0a0000000062f9286b99010000e3'; const u = Uint8Array.from(hex.match(/../g), h => parseInt(h, 16));
  const o = await call({ t: 'open', file: new FakeBlob(u, 'x.pyc') }, 5000); ok(o.ok, 'pyc: header-only file opens');
  const r = await call({ t: 'locate', code: 0, off: 6 }, 5000); ok(!(r.raw && /TypeError/.test(r.raw)), 'pyc: locate on a code object without instructions does not throw (' + (r.raw || '').split('\n')[0] + ')');
}

// ---------- Java: class files over 256 MB (and over 4 GiB) are parsed with windowed reads ----------
{
  const { openJava } = await import('../exe-java.mjs');   const b = []; const u2 = v => b.push(v >> 8 & 255, v & 255), u4 = v => b.push(v >>> 24, v >> 16 & 255, v >> 8 & 255, v & 255), utf = s => { b.push(1); u2(s.length); for (const c of s) b.push(c.charCodeAt(0)); };
  u4(0xcafebabe); u2(0); u2(52); u2(4); utf('Big'); utf('Blob'); utf('SourceDebugExtension'); u2(0x21); u2(0); u2(0); u2(0); u2(0); u2(0); // pool: 3 utf8; no interfaces, fields, methods
  const head = b.length, N = 3, LEN = 2200000000; u2(N); // three class attributes of 2.2 GB each (a 6.6 GB class file; offsets pass 2^32)
  // a virtual 6.6 GB file: the real bytes are only the head and the three attribute headers, everything else is zeros (node's own file Blob wraps sizes past 4 GiB)
  const pos0 = b.length, size = pos0 + N * (6 + LEN), heads = new Map(); for (let k = 0; k < N; k++) heads.set(pos0 + k * (6 + LEN), [0, 3, LEN >>> 24, LEN >> 16 & 255, LEN >> 8 & 255, LEN & 255]);
  const bytesAt = (a, z) => { const o = new Uint8Array(z - a); for (let i = 0; i < o.length; i++) { const p = a + i; if (p < pos0) o[i] = b[p]; } for (const [h, v] of heads) for (let i = 0; i < 6; i++) { const p = h + i - a; if (p >= 0 && p < o.length) o[p] = v[i]; } return o; };
  const vblob = { size, slice: (a, z) => ({ arrayBuffer: async () => bytesAt(a, Math.min(z, size)).buffer }) };
  try {
    const J = await openJava(vblob, 'Big.class'), t0 = performance.now();
    ok(J.size > 6e9 && !J.tooBig && !J.damage && J.cnt === 4, 'Java: a 6.6 GB class file is parsed (no 256 MB cap), no damage: ' + JSON.stringify(J.damage));
    ok(J.classAttr && J.classAttr.n === N && J.classAttr.off[2] > 2 ** 32 && J.classAttr.len[2] === LEN, 'Java: attribute offsets beyond 4 GiB are exact: ' + (J.classAttr && J.classAttr.off[2]));
    ok(performance.now() - t0 < 5000 && J.damageText() === '', 'Java: parsing the huge class file is quick and shows no warning');
  } finally { /* nothing on disk */ }
}
console.log(fail ? fail + ' FAILED, ' + pass + ' passed' : 'all ' + pass + ' passed'); process.exit(fail ? 1 : 0);
