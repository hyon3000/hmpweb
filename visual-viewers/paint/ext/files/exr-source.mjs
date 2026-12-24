// Paint: reading a File, Blob or bytes piece by piece, shared by the EXR and TGA readers. A big file is never read whole:
// only windows of it (8 MB by default) are fetched, as reads ask for them. Bytes already in memory are handed out as views.
//   sourceOf(input, windowBytes?) -> { size, read(offset, length) -> Promise<Uint8Array> }
// read() gives fewer bytes at the end of the file. What it returns stays valid after later reads (each window is a new
// buffer), so reads may overlap in time. No DOM: pages, workers and Node.
export const WINDOW = 8 << 20;
export function sourceOf(input, windowBytes = WINDOW) {
  if (input instanceof ArrayBuffer) input = new Uint8Array(input);
  if (input instanceof Uint8Array) { const b = input; return { size: b.length, read: async (off, len) => b.subarray(off, Math.min(b.length, off + len)) }; }
  const blob = input;
  let at = 0, win = new Uint8Array(0);
  return {
    size: blob.size,
    async read(off, len) {
      const end = Math.min(blob.size, off + len);
      if (off >= at && end <= at + win.length) return win.subarray(off - at, end - at);
      win = new Uint8Array(await blob.slice(off, Math.min(blob.size, Math.max(end, off + windowBytes))).arrayBuffer()); at = off;
      return win.subarray(0, end - off);
    },
  };
}
