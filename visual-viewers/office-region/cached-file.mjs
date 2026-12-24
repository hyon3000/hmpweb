// ONE block-cached view of a File/Blob for random access readers (the CFB reader, DOC / HWP / PPT readers). Shared by office-region/cfb-range.mjs and rebuild/doc/doc-model.mjs.
/**
 * A file seen through a small block cache. The CFB reader asks for 512-byte sectors one by one, and in a browser every file read is a trip to
 * another process (milliseconds, much more on a busy machine): a part of a 350 MB file took thousands of reads. Reads are made in 64 KB
 * blocks instead, the last 256 kept; a big read (a picture) goes straight to the file.
 */
export function cachedFile(file) {
  if (file.hmpCached) return file;
  const B = 65536, MAX = 256, blocks = new Map();
  const block = async (i) => {
    let p = blocks.get(i);
    if (p) { blocks.delete(i); blocks.set(i, p); return p; }
    p = file.slice(i * B, Math.min(file.size, (i + 1) * B)).arrayBuffer().then((b) => new Uint8Array(b));
    blocks.set(i, p); p.catch(() => blocks.delete(i));
    if (blocks.size > MAX) blocks.delete(blocks.keys().next().value);
    return p;
  };
  return {
    size: file.size, name: file.name, hmpCached: true, reads: 0,
    slice(a, b) {
      b = Math.min(b ?? file.size, file.size);
      return { async arrayBuffer() {
        if (b - a > 2 * B) return file.slice(a, b).arrayBuffer();
        const out = new Uint8Array(Math.max(0, b - a));
        for (let i = Math.floor(a / B), pos = a; pos < b; i++) {
          const blk = await block(i), from = pos - i * B, take = Math.min(b - pos, blk.length - from);
          if (take <= 0) break;
          out.set(blk.subarray(from, from + take), pos - a); pos += take;
        }
        return out.buffer;
      } };
    },
  };
}
