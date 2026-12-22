// Builds encrypted test fixtures from plain ones (run after gen-password-fixtures-lo.py): node tools/gen-password-fixtures.mjs DIR
// Agile docx/xlsx and WinZip-AES zip use HMP's own writers (cross-checked against LibreOffice in test-password-docs.mjs);
// the Standard-encryption docx uses the independent writer below, written from MS-OFFCRYPTO 2.3.4.5-2.3.4.9.
import fs from 'node:fs';
import { encryptOoxml } from '../visual-viewers/password/ooxml-write.mjs?v=1';
import { writeCfb } from '../visual-viewers/password/cfb-write.mjs?v=1';
import { aesEcbEncrypt, utf16le, concat, hash } from '../visual-viewers/password/crypto.mjs?v=1';
const dir = process.argv[2], PW = 'p@ss wörd';
export async function encryptStandard(plain, password) {
  const salt = crypto.getRandomValues(new Uint8Array(16)), verifier = crypto.getRandomValues(new Uint8Array(16)), le = n => Uint8Array.of(n, 0, 0, 0);
  let h = await hash('sha1', concat(salt, utf16le(password)));
  for (let i = 0; i < 50000; i++) h = await hash('sha1', concat(Uint8Array.of(i & 255, (i >> 8) & 255, (i >> 16) & 255, i >>> 24), h));
  h = await hash('sha1', concat(h, le(0)));
  const x = c => hash('sha1', Uint8Array.from({ length: 64 }, (_, i) => c ^ (i < 20 ? h[i] : 0)));
  const key = concat(await x(0x36), await x(0x5c)).slice(0, 16);
  const pad = u => { const o = new Uint8Array(Math.ceil(u.length / 16) * 16); o.set(u); return o; };
  const ev = aesEcbEncrypt(key, verifier), evh = aesEcbEncrypt(key, pad(await hash('sha1', verifier)));
  const hdr = new Uint8Array(32 + 2 * 14), dv = new DataView(hdr.buffer); // CSP name "Microsoft Enhanced RSA and AES Cryptographic Provider" is optional text; short name is accepted by readers that skip it
  dv.setUint32(0, 0x24, true); dv.setUint32(8, 0x660e, true); dv.setUint32(12, 0x8004, true); dv.setUint32(16, 128, true); dv.setUint32(20, 0x18, true);
  const info = new Uint8Array(12 + hdr.length + 4 + 16 + 16 + 4 + 32), iv = new DataView(info.buffer);
  iv.setUint16(0, 4, true); iv.setUint16(2, 2, true); iv.setUint32(4, 0x24, true); iv.setUint32(8, hdr.length, true); info.set(hdr, 12);
  let o = 12 + hdr.length; iv.setUint32(o, 16, true); info.set(salt, o + 4); info.set(ev, o + 20); iv.setUint32(o + 36, 20, true); info.set(evh, o + 40);
  const body = new Uint8Array(8 + Math.ceil(plain.length / 16) * 16); new DataView(body.buffer).setUint32(0, plain.length, true);
  body.set(aesEcbEncrypt(key, pad(plain)), 8);
  return writeCfb([{ name: 'EncryptionInfo', data: info }, { name: 'EncryptedPackage', data: body }]);
}
if (dir && process.argv[1]?.endsWith("gen-password-fixtures.mjs")) {
  for (const [src, dst] of [['plain.docx', 'agile.docx'], ['plain.xlsx', 'agile.xlsx']]) fs.writeFileSync(`${dir}/${dst}`, Buffer.from(await (await encryptOoxml(new Uint8Array(fs.readFileSync(`${dir}/${src}`)), PW)).arrayBuffer()));
  fs.writeFileSync(`${dir}/standard.docx`, Buffer.from(await (await encryptStandard(new Uint8Array(fs.readFileSync(`${dir}/plain.docx`)), PW)).arrayBuffer()));
  console.log('fixtures written; password for agile/standard:', PW);
}
