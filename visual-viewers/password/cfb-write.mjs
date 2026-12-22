// MIT License. Copyright (c) HMP Web contributors.
// Minimal OLE/CFB (version 3, 512-byte sectors) writer for flat storages of streams. Only used to wrap an encrypted Office package
// (EncryptionInfo + EncryptedPackage). Streams under 4096 bytes go to the mini stream as the format requires. Reading stays in
// office-region/cfb-range.mjs (the ONE reader); there was no writer in the repo.
const SS = 512, FREE = 0xffffffff, END = 0xfffffffe, FATSEC = 0xfffffffd, DIFSEC = 0xfffffffc;
const cmpName = (a, b) => a.length - b.length || (a.toUpperCase() < b.toUpperCase() ? -1 : a.toUpperCase() > b.toUpperCase() ? 1 : 0);
// streams: [{name, data: Uint8Array | Blob}] -> Blob
export async function writeCfb(streams) {
  const items = [];
  for (const s of streams) { const data = s.data instanceof Blob ? s.data : new Blob([s.data]); items.push({ name: s.name, data, size: data.size }); }
  const small = items.filter(i => i.size < 4096), big = items.filter(i => i.size >= 4096);
  // mini stream
  let miniBytes = 0; for (const i of small) { i.mini = miniBytes / 64; miniBytes += Math.ceil(i.size / 64) * 64; }
  const mini = new Uint8Array(miniBytes), miniFat = new Uint32Array(Math.max(1, Math.ceil(miniBytes / 64))).fill(FREE);
  for (const i of small) { mini.set(new Uint8Array(await i.data.arrayBuffer()), i.mini * 64); const n = Math.ceil(i.size / 64); for (let k = 0; k < n; k++) miniFat[i.mini + k] = k === n - 1 ? END : i.mini + k + 1; if (!n) i.mini = END; }
  const nMiniFatSec = miniBytes ? Math.ceil(miniFat.length * 4 / SS) : 0, nMiniSec = Math.ceil(miniBytes / SS);
  const dirCount = 1 + items.length, nDir = Math.ceil(dirCount / 4);
  let used = nMiniSec + nMiniFatSec + nDir; for (const i of big) { i.nsec = Math.ceil(i.size / SS); used += i.nsec; }
  let nFat = 1, nDif = 0;
  for (;;) { const need = Math.ceil((used + nFat + nDif) / 128), dif = need > 109 ? Math.ceil((need - 109) / 127) : 0; if (need === nFat && dif === nDif) break; nFat = need; nDif = dif; }
  const total = used + nFat + nDif, fat = new Uint32Array(nFat * 128).fill(FREE);
  let next = 0; const chain = (start, n) => { for (let k = 0; k < n; k++) fat[start + k] = k === n - 1 ? END : start + k + 1; };
  for (const i of big) { i.start = next; chain(next, i.nsec); next += i.nsec; }
  const miniStart = nMiniSec ? next : END; if (nMiniSec) { chain(next, nMiniSec); next += nMiniSec; }
  const mfStart = nMiniFatSec ? next : END; if (nMiniFatSec) { chain(next, nMiniFatSec); next += nMiniFatSec; }
  const dirStart = next; chain(next, nDir); next += nDir;
  const fatStart = next; for (let k = 0; k < nFat; k++) fat[next + k] = FATSEC; next += nFat;
  const difStart = next; for (let k = 0; k < nDif; k++) fat[next + k] = DIFSEC; next += nDif;
  // directory (siblings chained to the right in CFB order)
  const dir = new Uint8Array(nDir * SS), dv = new DataView(dir.buffer);
  const sorted = [...items].sort((a, b) => cmpName(a.name, b.name));
  const entry = (idx, name, type, left, right, child, start, size) => {
    const o = idx * 128; for (let k = 0; k < name.length; k++) dv.setUint16(o + 2 * k, name.charCodeAt(k), true);
    dv.setUint16(o + 64, name ? name.length * 2 + 2 : 0, true); dir[o + 66] = type; dir[o + 67] = 1;
    dv.setUint32(o + 68, left, true); dv.setUint32(o + 72, right, true); dv.setUint32(o + 76, child, true); dv.setUint32(o + 116, start, true); dv.setUint32(o + 120, size, true);
  };
  for (let k = dirCount; k < nDir * 4; k++) entry(k, '', 0, FREE, FREE, FREE, 0, 0);
  entry(0, 'Root Entry', 5, FREE, FREE, sorted.length ? 1 : FREE, miniStart, miniBytes);
  sorted.forEach((it, k) => entry(1 + k, it.name, 2, FREE, k + 1 < sorted.length ? 2 + k : FREE, FREE, it.size < 4096 ? (it.size ? it.mini : END) : it.start, it.size));
  // header
  const h = new Uint8Array(SS), hv = new DataView(h.buffer);
  h.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]); hv.setUint16(24, 0x3e, true); hv.setUint16(26, 3, true); hv.setUint16(28, 0xfffe, true); hv.setUint16(30, 9, true); hv.setUint16(32, 6, true);
  hv.setUint32(44, nFat, true); hv.setUint32(48, dirStart, true); hv.setUint32(56, 4096, true); hv.setUint32(60, mfStart, true); hv.setUint32(64, nMiniFatSec, true); hv.setUint32(68, nDif ? difStart : END, true); hv.setUint32(72, nDif, true);
  for (let k = 0; k < 109; k++) hv.setUint32(76 + 4 * k, k < nFat ? fatStart + k : FREE, true);
  const difData = new Uint32Array(nDif * 128).fill(FREE);
  for (let d = 0; d < nDif; d++) { for (let k = 0; k < 127; k++) { const f = 109 + d * 127 + k; if (f < nFat) difData[d * 128 + k] = fatStart + f; } difData[d * 128 + 127] = d + 1 < nDif ? difStart + d + 1 : END; }
  const miniFatBytes = new Uint8Array(nMiniFatSec * SS); new Uint32Array(miniFatBytes.buffer, 0, 0); { const v = new DataView(miniFatBytes.buffer); miniFat.forEach((x, k) => v.setUint32(4 * k, x, true)); for (let k = miniFat.length; k < nMiniFatSec * 128; k++) v.setUint32(4 * k, FREE, true); }
  const pad = n => new Uint8Array((SS - (n % SS)) % SS);
  const parts = [h];
  for (const i of big) { parts.push(i.data, pad(i.size)); }
  if (nMiniSec) { const m = new Uint8Array(nMiniSec * SS); m.set(mini); parts.push(m); }
  parts.push(miniFatBytes, dir, new Uint8Array(fat.buffer), new Uint8Array(difData.buffer));
  return new Blob(parts, { type: 'application/octet-stream' });
}
