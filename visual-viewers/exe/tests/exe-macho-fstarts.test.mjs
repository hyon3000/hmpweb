// node visual-viewers/exe/tests/exe-macho-fstarts.test.mjs — a damaged LC_FUNCTION_STARTS run of continuation bytes must not
// produce Infinity / unsafe addresses (the ULEB128 value overflowed to Infinity before).
import { Src } from '../exe-core.mjs?v=221';
import { parseMachO } from '../exe-macho.mjs?v=221';
const u = new Uint8Array(64 + 260), d = new DataView(u.buffer);
d.setUint32(0, 0xfeedfacf, true); d.setUint32(4, 0x01000007, true); d.setUint32(12, 2, true); d.setUint32(16, 1, true); d.setUint32(20, 16, true);
d.setUint32(32, 0x26, true); d.setUint32(36, 16, true); d.setUint32(40, 64, true); d.setUint32(44, 260, true);
u[64] = 0x10; u.fill(0xff, 65, 64 + 250); u[64 + 250] = 0x01; u[64 + 251] = 0x20;
const M = await parseMachO(new Src(new Blob([u])));
const bad = M.symbols.filter(s => !Number.isSafeInteger(s.va));
if (!M.symbols.length || bad.length) { console.log('FAIL', M.symbols.length, bad.slice(0, 2)); process.exit(1); }
console.log('macho function starts ok', M.symbols.map(s => s.va));
