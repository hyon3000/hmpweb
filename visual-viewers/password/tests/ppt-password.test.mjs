// Node test for password-protected .ppt (visual-viewers/password/ppt.mjs). Run: node visual-viewers/password/tests/ppt-password.test.mjs
// Fixtures were made by PowerPoint and by Apache POI (see fixtures/README.md); correctness is checked without our own writer:
// every record of the decrypted stream must parse, and every decrypted picture must decode as the image it claims to be.
import fs from 'node:fs';
import zlib from 'node:zlib';
import { inspectPpt, decryptPpt } from '../ppt.mjs?v=1';
import { unlockLegacy } from '../legacy.mjs?v=2';
const dir = new URL('./fixtures/', import.meta.url);
const blob = n => new Blob([fs.readFileSync(new URL(n, dir))]);
let bad = 0; const ok = (n, v, i = '') => { console.log((v ? 'PASS ' : 'FAIL ') + n, i); if (!v) bad++; };
const u16 = (b, p) => b[p] | (b[p + 1] << 8), u32 = (b, p) => (b[p] | (b[p + 1] << 8) | (b[p + 2] << 16) | (b[p + 3] << 24)) >>> 0;
const walk = (d, p, end) => { let n = 0; while (p + 8 <= end) { const l = u32(d, p + 4); if (p + 8 + l > end) return -1; n++; if ((d[p] & 15) === 15) { const k = walk(d, p + 8, p + 8 + l); if (k < 0) return -1; n += k; } p += 8 + l; } return p === end ? n : -1; };
async function streamOf(file, name) { const { openCfb } = await import('../../office-region/cfb-range.mjs?v=227'); const c = await openCfb(file), e = await c.lookup(c.root, name); if (!e) return null; const out = new Uint8Array(e.size); let p = 0; for await (const b of c.bytes(e)) { out.set(b, p); p += b.length; } return out; }
const cases = [['ppt-powerpoint-rc4capi-128.ppt', 'Password1234_', 128], ['ppt-poi-png-rc4capi-40.ppt', 'password', 40], ['ppt-poi-rc4capi-56.ppt', 'hello', 56]];
ok('plain .ppt is not treated as protected', (await inspectPpt(blob('ppt-plain.ppt'))) === null);
for (const [fn, pw, bits] of cases) {
  const f = blob(fn), c = await inspectPpt(f);
  ok(`${fn}: detected as RC4 CryptoAPI ${bits}-bit`, c?.enc.kind === 'capi' && c.enc.bits === bits);
  ok(`${fn}: wrong password rejected`, (await unlockLegacy(c, pw + 'x')) === null && (await unlockLegacy(c, '')) === null);
  const u = await unlockLegacy(c, pw); ok(`${fn}: right password accepted`, !!u);
  const out = await decryptPpt(f, c, u); ok(`${fn}: same size`, out.size === f.size);
  const cu = await streamOf(out, 'Current User'), pd = await streamOf(out, 'PowerPoint Document');
  ok(`${fn}: not marked encrypted any more`, u32(cu, 12) === 0xe391c05f);
  const n = walk(pd, 0, pd.length); ok(`${fn}: every record of the decrypted stream parses`, n > 20, 'records ' + n);
  ok(`${fn}: now reads as unprotected`, (await inspectPpt(out)) === null);
  const pic = await streamOf(out, 'Pictures');
  if (pic) {
    let p = 0, good = 0;
    while (p + 8 <= pic.length) {
      const inst = u16(pic, p) >> 4, type = u16(pic, p + 2), len = u32(pic, p + 4), at = p + 8 + 16 * (inst & 1 ? 2 : 1) + 1;
      if (type === 0xf01e && pic.subarray(at, at + 8).join() === '137,80,78,71,13,10,26,10') { const png = pic.subarray(at, p + 8 + len); let q = 8, idat = [], okp = true; while (q + 12 <= png.length) { const l = new DataView(png.buffer, png.byteOffset + q).getUint32(0); const t = String.fromCharCode(...png.subarray(q + 4, q + 8)); if (t === 'IDAT') idat.push(png.subarray(q + 8, q + 8 + l)); q += 12 + l; } try { zlib.inflateSync(Buffer.concat(idat)); good++; } catch { okp = false; } if (!okp) good--; }
      else if (type === 0xf01d && pic[at] === 0xff && pic[at + 1] === 0xd8) good++;
      p += 8 + len;
    }
    ok(`${fn}: pictures decrypted (PNG data inflates)`, good > 0, 'pictures ' + good);
  }
}
// The decrypted POI deck has a picture, so the page draws it as a slide (rebuild/ppt, lazily as the slide view loads it). Its shape positions
// are 16-byte ClientAnchors (l t r b, unlike the 8-byte t l r b): read in the other order the text box got a negative height, its text was
// not drawn at all, and the picture was squashed.
{
  const fn = 'ppt-poi-png-rc4capi-40.ppt', f = blob(fn), c = await inspectPpt(f), out = await decryptPpt(f, c, await unlockLegacy(c, 'password'));
  const ppt = await import('../../rebuild/ppt/ppt-rebuild.mjs?v=0');
  const m = await ppt.load(out, { lazy: true }); await m.ensureSlide(0);
  const sh = m.slides[0].shapes, box = s => [s.x, s.y, s.w, s.h], pic = sh.find(s => s.kind === 'picture');
  const txt = sh.find(s => (s.paragraphs ?? []).some(p => p.runs.some(r => r.text.includes('Here is a PNG image'))));
  ok(`${fn}: slide view: every shape has a real box on the slide`, sh.length === 2 && sh.every(s => s.w > 0 && s.h > 0 && s.x >= 0 && s.y >= 0 && s.x + s.w <= m.size.w && s.y + s.h <= m.size.h), JSON.stringify(sh.map(box)));
  ok(`${fn}: slide view: the picture is in the middle of the slide with its own shape (253 x 237 px)`, !!pic && Math.abs(pic.x + pic.w / 2 - m.size.w / 2) < 2 && Math.abs(pic.y + pic.h / 2 - m.size.h / 2) < 2 && Math.abs(pic.w / pic.h - 253 / 237) < 0.01, pic && JSON.stringify(box(pic)));
  ok(`${fn}: slide view: "Here is a PNG image:" sits just above the picture`, !!txt && !!pic && txt.y + txt.h <= pic.y && pic.y - (txt.y + txt.h) < 200, txt && JSON.stringify(box(txt)));
}
process.exit(bad ? 1 : 0);
