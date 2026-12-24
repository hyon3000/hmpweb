// MIT License. Copyright (c) HMP Web contributors.
// PDF password WRITER: rewrites a plain PDF with the standard security handler, revision 6 (AES-256, ISO 32000-2 "AESV3", hardened hash
// of algorithm 2.B). The user password and the owner password are the same text. Every string and stream is encrypted except
// streams that name the /Identity crypt filter; object streams are unpacked and the cross-reference table is rewritten (classic table).
// Also holds the matching verifier (unlockPdf / decryptBytes), used by the tests and by anything that must check a protected file.
// Whole-file in memory: optional small/medium-file feature, refused politely above LIMIT. The password is never stored or logged.
import { PdfDoc, Ref, Str, Name, Stream, serValue } from '../rebuild/pdf/pdf-objs.mjs?v=d7a6faf0';
import { PdfWriter, latin1 } from '../rebuild/pdf/pdf-writer.mjs?v=ead3f090';
import { hash, concat, utf8, eq, aesCbcEncrypt, aesCbcDecrypt, aesEcbEncrypt, aesEcbDecrypt } from './crypto.mjs?v=ea39d5cf';

export const LIMIT = 256 * 1048576;
const subtle = globalThis.crypto?.subtle, rnd = n => globalThis.crypto.getRandomValues(new Uint8Array(n));
const hex = u => Array.from(u, b => b.toString(16).padStart(2, '0')).join('');
const ZERO16 = new Uint8Array(16);
// PDF 2.0 wants SASLprep; NFC + the first 127 UTF-8 bytes covers what people type.
export const pwBytes = pw => utf8(String(pw).normalize('NFC')).subarray(0, 127);

// ISO 32000-2 algorithm 2.B (revision 6); revision 5 is a single SHA-256.
export async function hash2B(pw, salt, udata, rev = 6) {
  let K = await hash('sha256', concat(pw, salt, udata));
  if (rev < 6) return K;
  for (let i = 0; ; i++) {
    const unit = concat(pw, K, udata), K1 = new Uint8Array(unit.length * 64);
    for (let j = 0; j < 64; j++) K1.set(unit, j * unit.length);
    const E = aesCbcEncrypt(K.subarray(0, 16), K.subarray(16, 32), K1);
    let m = 0; for (let j = 0; j < 16; j++) m += E[j];
    K = await hash(['sha256', 'sha384', 'sha512'][m % 3], E);
    if (i + 1 >= 64 && i + 1 >= E[E.length - 1] + 32) break;
  }
  return K.subarray(0, 32);
}

async function makeEncryption(password) {
  const pw = pwBytes(password), fileKey = rnd(32);
  const vs = rnd(8), ks = rnd(8), os = rnd(8), oks = rnd(8);
  const U = concat(await hash2B(pw, vs, new Uint8Array(0)), vs, ks);
  const UE = aesCbcEncrypt(await hash2B(pw, ks, new Uint8Array(0)), ZERO16, fileKey);
  const O = concat(await hash2B(pw, os, U), os, oks);
  const OE = aesCbcEncrypt(await hash2B(pw, oks, U), ZERO16, fileKey);
  const P = -4;   // every permission granted; the password only controls opening
  const perms = new Uint8Array(16); new DataView(perms.buffer).setInt32(0, P, true); perms.set([255, 255, 255, 255, 0x54, 0x61, 0x64, 0x62], 4); perms.set(rnd(4), 12);   // 'T' 'a' 'd' 'b' = metadata encrypted
  const Perms = aesEcbEncrypt(fileKey, perms);
  const dict = `<< /Filter /Standard /V 5 /R 6 /Length 256 /P ${P} /CF << /StdCF << /AuthEvent /DocOpen /CFM /AESV3 /Length 32 >> >> /StmF /StdCF /StrF /StdCF /O <${hex(O)}> /U <${hex(U)}> /OE <${hex(OE)}> /UE <${hex(UE)}> /Perms <${hex(Perms)}> >>`;
  return { fileKey, dict };
}

const isIdentityCrypt = (doc, d) => {
  const f = doc.resolve(d.Filter); const fl = Array.isArray(f) ? f.map(x => doc.resolve(x)) : f ? [f] : [];
  if (!fl.some(x => x instanceof Name && x.n === 'Crypt')) return false;
  let p = doc.resolve(d.DecodeParms ?? d.DP); p = Array.isArray(p) ? p.map(x => doc.resolve(x)) : [p];
  const hit = p.find(x => x && typeof x === 'object' && x.Name !== undefined); return !hit || doc.resolve(hit.Name)?.n === 'Identity';
};

// blob: a finished plain PDF. Returns a Blob (application/pdf) that asks for `password` to open.
export async function encryptPdf(blob, password, { onProgress } = {}) {
  if (!subtle) throw new Error('This browser cannot protect files with a password here.');
  if (!password) throw new Error('empty password');
  if (blob.size > LIMIT) { const e = new Error('This PDF is too large to protect with a password in the browser (the limit is 256 MB). Save it without a password, then protect it in a PDF tool.'); e.code = 'too-big'; throw e; }
  const doc = await PdfDoc.open(new Uint8Array(await blob.arrayBuffer()));
  if (doc.encrypted) throw new Error('This PDF already has a password.');
  const { fileKey, dict } = await makeEncryption(password);
  const key = await subtle.importKey('raw', fileKey, 'AES-CBC', false, ['encrypt']);
  const encBytes = async u8 => { const iv = rnd(16); return concat(iv, new Uint8Array(await subtle.encrypt({ name: 'AES-CBC', iv }, key, u8))); };
  const mapStr = async v => {
    if (v instanceof Str) return new Str(await encBytes(v.b));
    if (Array.isArray(v)) { const o = []; for (const x of v) o.push(await mapStr(x)); return o; }
    if (v && typeof v === 'object' && !(v instanceof Name) && !(v instanceof Ref)) { const o = Object.create(null); for (const k in v) o[k] = await mapStr(v[k]); return o; }
    return v;
  };
  // renumber: object streams and xref streams disappear, their members become ordinary objects
  const map = new Map(), nums = [];
  for (const [n, e] of doc.xref) {
    if (e.type !== 1 && e.type !== 2) continue;
    let o; try { o = doc.get(n); } catch { continue; }
    if (o === null || o === undefined) continue;
    if (o instanceof Stream && ['XRef', 'ObjStm'].includes(doc.resolve(o.dict.Type)?.n)) continue;
    nums.push(n);
  }
  nums.sort((a, b) => a - b);
  const w = new PdfWriter({ version: '1.7' });
  for (const n of nums) map.set(n, w.alloc());
  const ref = r => map.has(r.num) ? map.get(r.num) + ' 0 R' : 'null';
  const ser = v => serValue(v, ref);
  let done = 0;
  for (const n of nums) {
    const o = doc.get(n), id = map.get(n);
    if (o instanceof Stream) {
      const d = { ...o.dict }; delete d.Length;
      const s = ser(await mapStr(d));
      w.rawStream(id, s.slice(2, -2), isIdentityCrypt(doc, o.dict) ? o.raw : await encBytes(o.raw));
    } else w.obj(id, ser(await mapStr(o)));
    if (onProgress && (++done & 63) === 0) onProgress(done / nums.length);
  }
  const encId = w.alloc(); w.obj(encId, dict);
  const idv = doc.resolve(doc.trailer.ID), idHex = Array.isArray(idv) && idv[0] instanceof Str && idv[0].b.length ? hex(idv[0].b) : hex(rnd(16));
  const root = doc.trailer.Root, info = doc.trailer.Info;
  if (!(root instanceof Ref) || !map.has(root.num)) throw new Error('This PDF could not be read well enough to protect it.');
  const out = w.finish(map.get(root.num), info instanceof Ref && map.has(info.num) ? map.get(info.num) : 0, idHex, `/Encrypt ${encId} 0 R`);
  onProgress?.(1);
  return out;
}

// ---- verifier (also the reference for the tests) ----
// enc: the parsed /Encrypt dictionary (values resolved). Returns the 32-byte file key for the user OR owner password, or null when wrong.
export async function unlockPdf(enc, password) {
  const R = enc.R, pw = pwBytes(password), U = enc.U.b, O = enc.O.b;
  if (!(R === 5 || R === 6) || U.length < 48 || O.length < 48) throw new Error('unsupported');
  const U48 = U.subarray(0, 48), none = new Uint8Array(0);
  let kdata = null;
  if (eq(await hash2B(pw, U.subarray(32, 40), none, R), U.subarray(0, 32))) kdata = [await hash2B(pw, U.subarray(40, 48), none, R), enc.UE.b];
  else if (eq(await hash2B(pw, O.subarray(32, 40), U48, R), O.subarray(0, 32))) kdata = [await hash2B(pw, O.subarray(40, 48), U48, R), enc.OE.b];
  if (!kdata) return null;
  const fileKey = aesCbcDecrypt(kdata[0], ZERO16, kdata[1].subarray(0, 32));
  const perms = aesEcbDecrypt(fileKey, enc.Perms.b.subarray(0, 16));
  if (perms[9] !== 0x61 || perms[10] !== 0x64 || perms[11] !== 0x62) return null;   // 'adb'
  return fileKey;
}
// AESV3 string/stream: 16-byte IV, CBC, PKCS#7 padding.
export function decryptBytes(fileKey, data) {
  if (data.length < 32 || data.length % 16) throw new Error('bad ciphertext length');
  const out = aesCbcDecrypt(fileKey, data.subarray(0, 16), data.subarray(16)), pad = out[out.length - 1];
  if (pad < 1 || pad > 16) throw new Error('bad padding');
  return out.subarray(0, out.length - pad);
}
export { latin1 };
