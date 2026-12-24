// MIT License. Copyright (c) HMP Web contributors.
// Small stream stages shared by the 7z and RAR streaming decoders: read a file range in chunks, cut a stream to a size, decrypt AES-CBC chunk by chunk.
import { readBytes } from './common.mjs?v=8eefb130';
import { aesCbcDecrypt } from '../password/crypto.mjs?v=ea39d5cf';
export const CHUNK = 1 << 20;
export async function* fileChunks(file, a, b, signal) { for (let p = a; p < b; p += CHUNK) yield await readBytes(file, p, Math.min(b, p + CHUNK), signal); }
export async function* limitTo(it, size) { let left = size; for await (const c of it) { if (left <= 0) break; if (c.length >= left) { yield c.subarray(0, left); left = 0; break; } left -= c.length; yield c; } }
export async function* aesStage(it, key, iv, size) { // AES-256-CBC in 16-byte blocks; the last ciphertext block of a chunk is the IV of the next
  let carry = null, prev = iv, left = size;
  for await (const c of it) {
    let b = c; if (carry) { b = new Uint8Array(carry.length + c.length); b.set(carry); b.set(c, carry.length); carry = null; }
    const n = b.length - (b.length % 16); if (n < b.length) carry = b.slice(n); if (!n) continue;
    const blk = b.subarray(0, n), last = blk.slice(n - 16); aesCbcDecrypt(key, prev, blk, blk); prev = last; // b is our own copy
    const o = blk.subarray(0, Math.min(n, left)); left -= o.length; yield o; if (left <= 0) return;
  }
}
