// MIT License. Copyright (c) HMP Web contributors.
// WRITING an old-format .hwp with an ordinary password: the reverse of hwp-pw.mjs (same key derivation, same streams, DES-ECB).
// EXPERIMENTAL: round-trips with our own reader and follows the layout of the real sample, but has not been tried in Hancom Office.
//   FileHeader: password bit (bit 1) set, the compressed bit kept as written. DocInfo, BodyText/SectionN, Scripts/DefaultJScript and
//   Scripts/JScriptVersion = DES-ECB( raw deflate | zero pad to 8 | CRC-32 of the data + 4 zero | size + 4 zero ), as the sample stores them.
//   This format has NO seed and no per-stream header (unlike distribution documents): the only secret is the 8-byte key from the password.
// Same password as the source file: a stream whose content is unchanged keeps the source's own encrypted bytes (byte for byte).
import { desEcbEncrypt, desEcbDecrypt } from './des.mjs';
import { deriveKey, unlockHwpPw } from './hwp-pw.mjs?v=feef4754';
import { inspectHwpDist } from './hwp-dist.mjs?v=f2ae5404';
import { openCfb } from '../office-region/cfb-range.mjs?v=580cb335';
import { inflate, deflate } from '../office-region/flate.mjs?v=7806cbf2';
import { tidyDeflate } from './deflate-end.mjs';
import { writeCfb } from './cfb-write.mjs?v=2c524455';
import { PwError } from './ooxml.mjs?v=de6990de';
import { concat } from './crypto.mjs?v=ea39d5cf';
import { crc32 } from '../rebuild/hwp/hwp-records.mjs';
const LIMIT = 1 << 29, ENC = /^(DocInfo|BodyText\/Section\d+|Scripts\/(JScriptVersion|DefaultJScript))$/;
async function readAll(cfb, e) { const parts = []; let n = 0; for await (const c of cfb.bytes(e)) { n += c.length; if (n > LIMIT) throw new PwError('too-big'); parts.push(c); } return concat(...parts); }
async function streams(cfb, signal) {
  const out = [], walk = async (parent, prefix) => { for await (const e of cfb.children(parent)) { signal?.throwIfAborted(); const path = prefix + e.name; if (e.type === 1) await walk(e, path + '/'); else if (e.type === 2) out.push({ name: path, data: await readAll(cfb, e) }); } };
  await walk(cfb.root, ''); return out;
}
const same = (a, b) => { if (a.length !== b.length) return false; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false; return true; };
const pad8 = n => (8 - n % 8) % 8;
function seal(key, raw, z) {
  const a = z.length + pad8(z.length), out = new Uint8Array(a + 16), v = new DataView(out.buffer);
  out.set(z); v.setUint32(a, crc32(raw), true); v.setUint32(a + 8, raw.length >>> 0, true);
  return desEcbEncrypt(key, out);
}
// plain: a Blob of an ordinary .hwp. source (optional): {file} = the original password .hwp this document came from.
export async function buildHwpPw(plain, { password, source = null, signal } = {}) {
  if (!password) throw new PwError('need-password');
  const key = deriveKey(password), cfb = await openCfb(plain, signal), list = await streams(cfb, signal);
  const fh = list.find(s => s.name === 'FileHeader'); if (!fh || fh.data.length < 40) throw new PwError('corrupt');
  const flags = fh.data[36] | (fh.data[37] << 8);
  if (flags & ((1 << 1) | (1 << 2) | (1 << 4) | (1 << 8) | (1 << 10))) throw new PwError('unsupported');
  const compressed = !!(flags & 1);
  let old = null; // the source's encrypted streams, usable only when the same password opens it
  if (source?.file) { try { const ctx = await inspectHwpDist(source.file, signal); if (ctx?.kind === 'password' && await unlockHwpPw(ctx, password)) old = { ctx, list: await streams(ctx.cfb, signal) }; } catch (e) { if (e?.name === 'AbortError') throw e; old = null; } }
  const out = [];
  for (const s of list) {
    signal?.throwIfAborted();
    if (s.name === 'FileHeader') { const d = s.data.slice(); d[36] |= 2; out.push({ name: s.name, data: d }); continue; }
    if (!ENC.test(s.name)) { out.push(s); continue; }
    const raw = compressed ? await inflate(await tidyDeflate(s.data), { raw: true, max: LIMIT }) : s.data;
    const o = old?.list.find(x => x.name === s.name);
    if (o) { // unchanged since the source? then keep its bytes
      const n = o.data.length - o.data.length % 8;
      try { const before = await inflate(await tidyDeflate(desEcbDecrypt(key, o.data.subarray(0, n))), { raw: true, max: LIMIT }); if (same(before, raw)) { out.push({ name: s.name, data: o.data }); continue; } } catch { /* changed or unreadable: re-encrypt */ }
    }
    const z = await deflate(raw, { raw: true }); if (!z) throw new PwError('unsupported');
    out.push({ name: s.name, data: seal(key, raw, z) });
  }
  return new Blob([await writeCfb(out)], { type: 'application/x-hwp' });
}
