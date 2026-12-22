// Node unit test: an encrypted RAR/7z whose unpacked total is over the 512 MiB in-memory cap is no longer refused when a disk temp scope is given
// (each member is unpacked, written to the temp file, freed); without a scope the old friendly refusal stays. The archive reader is a stub
// (no wasm unpacker in node); the scope is a counting stand-in for visual-viewers/opfs-temp.mjs (OPFS is browser-only).
// Run: node test-password-spill.mjs
import { decryptArchive } from './visual-viewers/password/archive.mjs?v=5d668262';
import { tempScope, SPILL_MIN } from './visual-viewers/opfs-temp.mjs';
let bad = 0; const ok = (n, v, i = '') => { console.log((v ? 'PASS ' : 'FAIL ') + n, i); if (!v) bad++; };
const MB = 1048576, size = 200 * MB;
const entries = [{ name: 'a.bin', size }, { name: 'b.bin', size }, { name: 'c.bin', size }, { name: 'dir/', dir: true }, { name: 'small.txt', size: 5 }];
const arc = { entries, read: async n => new Uint8Array(entries.find(e => e.name === n).size).fill(n.charCodeAt(0)) };
let written = 0, sinks = 0, maxAlive = 0, alive = 0;
const scope = { sink: async () => { sinks++; alive++; maxAlive = Math.max(maxAlive, alive); const parts = []; return { write: async c => { written += c.length; parts.push(c.slice(0, 1)); }, finish: async () => { alive--; return new Blob([new Uint8Array(size)]); } }; } };
ok('SPILL_MIN exported', SPILL_MIN === 8 * MB);
ok('opfs-temp: no OPFS in node -> sink() is null (callers keep memory path)', await tempScope().sink(1) === null);
let err = null; try { await decryptArchive(null, null, { arc }, {}); } catch (e) { err = e; }
ok('no temp scope: 600 MiB unpacked is refused politely (old behaviour)', err?.code === 'too-big-unpacked', err?.code);
// with a scope the stub opfsAvailable() is false in node, so emulate a browser by defining navigator.storage.getDirectory
Object.defineProperty(globalThis, 'navigator', { value: { storage: { getDirectory() {} } }, configurable: true });
const blob = await decryptArchive(null, null, { arc }, { temp: scope });
ok('with a temp scope: 600 MiB unpacked archive is rebuilt', blob instanceof Blob && blob.size > 3 * size, String(blob.size));
ok('big members were written to temp files (3), small one stayed in memory', sinks === 3 && written === 3 * size, `${sinks} sinks, ${written} bytes`);
ok('one big member alive at a time', maxAlive === 1, String(maxAlive));
console.log(bad ? 'FAILED ' + bad : 'ALL PASSED'); process.exit(bad ? 1 : 0);
