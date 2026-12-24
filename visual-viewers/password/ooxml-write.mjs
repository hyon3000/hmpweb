// MIT License. Copyright (c) HMP Web contributors.
// Encrypts an Office Open XML package with Agile encryption (MS-OFFCRYPTO 2.3.4.10-14): AES-256-CBC, SHA-512, spinCount 100000,
// fresh random salts, verifier and data-integrity HMAC so Word / Excel / PowerPoint accept the file. The new password is used only
// to derive keys. The package is processed in memory (Save path: the document is already in memory when it is saved).
import { writeCfb } from './cfb-write.mjs?v=2c524455';
import { utf16le, concat, hash, hmac, aesCbcEncrypt } from './crypto.mjs?v=ea39d5cf';
import { iterHash, BK, fit, le32 } from './ooxml.mjs?v=327ebc30';
const b64 = u => { let s = ''; for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode(...u.subarray(i, i + 8192)); return btoa(s); };
const rnd = n => crypto.getRandomValues(new Uint8Array(n));
const padTo16 = u => { const o = new Uint8Array(Math.ceil(u.length / 16) * 16); o.set(u); return o; };
const HMAC_KEY_BLOCK = Uint8Array.of(0x5f, 0xb2, 0xad, 0x01, 0x0c, 0xb9, 0xe1, 0xf6), HMAC_VAL_BLOCK = Uint8Array.of(0xa0, 0x67, 0x7f, 0x02, 0xb2, 0x2c, 0x84, 0x33);
// pkg: Uint8Array | Blob (the plain .docx/.xlsx/.pptx zip) -> Blob (CFB container)
export async function encryptOoxml(pkg, password, { spin = 100000, onProgress } = {}) {
  const plain = pkg instanceof Uint8Array ? pkg : new Uint8Array(await pkg.arrayBuffer());
  const H = 'sha512', keySalt = rnd(16), salt = rnd(16), secret = rnd(32), vin = rnd(16);
  const h = await iterHash(H, salt, password, spin, onProgress);
  const dk = async bk => fit(await hash(H, concat(h, bk)), 32);
  const encKV = aesCbcEncrypt(await dk(Uint8Array.from(BK.key)), salt, secret);
  const encVin = aesCbcEncrypt(await dk(Uint8Array.from(BK.vin)), salt, vin);
  const encVval = aesCbcEncrypt(await dk(Uint8Array.from(BK.vval)), salt, padTo16(await hash(H, vin)));
  // data: size + segments
  const nSeg = Math.ceil(plain.length / 4096), body = new Uint8Array(8 + nSeg * 4096), bv = new DataView(body.buffer);
  bv.setUint32(0, plain.length % 4294967296, true); bv.setUint32(4, Math.floor(plain.length / 4294967296), true);
  for (let s = 0; s < nSeg; s++) {
    const iv = (await hash(H, concat(keySalt, le32(s)))).slice(0, 16), piece = padTo16(plain.subarray(s * 4096, Math.min(plain.length, (s + 1) * 4096)));
    body.set(aesCbcEncrypt(secret, iv, piece), 8 + s * 4096);
  }
  const body2 = body.subarray(0, 8 + nSeg * 4096 - (nSeg ? 4096 - Math.ceil((plain.length - (nSeg - 1) * 4096) / 16) * 16 : 0));
  const hSalt = rnd(64);
  const ivK = (await hash(H, concat(keySalt, HMAC_KEY_BLOCK))).slice(0, 16), ivV = (await hash(H, concat(keySalt, HMAC_VAL_BLOCK))).slice(0, 16);
  const mac = await hmac(H, hSalt, body2);
  const encHK = aesCbcEncrypt(secret, ivK, hSalt), encHV = aesCbcEncrypt(secret, ivV, mac);
  const xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n<encryption xmlns="http://schemas.microsoft.com/office/2006/encryption" xmlns:p="http://schemas.microsoft.com/office/2006/keyEncryptor/password" xmlns:c="http://schemas.microsoft.com/office/2006/keyEncryptor/certificate"><keyData saltSize="16" blockSize="16" keyBits="256" hashSize="64" cipherAlgorithm="AES" cipherChaining="ChainingModeCBC" hashAlgorithm="SHA512" saltValue="${b64(keySalt)}"/><dataIntegrity encryptedHmacKey="${b64(encHK)}" encryptedHmacValue="${b64(encHV)}"/><keyEncryptors><keyEncryptor uri="http://schemas.microsoft.com/office/2006/keyEncryptor/password"><p:encryptedKey spinCount="${spin}" saltSize="16" blockSize="16" keyBits="256" hashSize="64" cipherAlgorithm="AES" cipherChaining="ChainingModeCBC" hashAlgorithm="SHA512" saltValue="${b64(salt)}" encryptedVerifierHashInput="${b64(encVin)}" encryptedVerifierHashValue="${b64(encVval)}" encryptedKeyValue="${b64(encKV)}"/></keyEncryptor></keyEncryptors></encryption>`;
  const info = concat(Uint8Array.of(4, 0, 4, 0, 0x40, 0, 0, 0), new TextEncoder().encode(xml));
  return writeCfb([{ name: 'EncryptionInfo', data: info }, { name: 'EncryptedPackage', data: body2 }, { name: '\u0006DataSpaces', data: new Uint8Array(0) }].slice(0, 2));
}
