// MIT License. Copyright (c) HMP Web contributors.
// Shared bits of the password-protected RAR / 7-Zip readers.
export class ArchiveError extends Error { constructor(code, message) { super(message || code); this.name = 'ArchiveError'; this.code = code; } }
// codes: 'password-needed', 'wrong-password', 'unsupported', 'corrupt', 'too-big'
export const MAX_UNPACKED = 512 * 1024 * 1024; // decompressed bytes kept in memory at once; above this the archive is refused politely
export const readBytes = async (file, a, b, signal) => { signal?.throwIfAborted(); return new Uint8Array(await file.slice(a, b).arrayBuffer()); };
export const u32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
export const u16 = (b, o) => b[o] | (b[o + 1] << 8);
export const u64 = (b, o) => u32(b, o) + u32(b, o + 4) * 4294967296;
const SEEN_UTF16 = new TextDecoder('utf-16le');
export const utf16 = (b, o, e) => SEEN_UTF16.decode(b.subarray(o, e));
