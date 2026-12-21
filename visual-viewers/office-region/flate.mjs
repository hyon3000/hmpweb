// ONE inflate/deflate wrapper for every document path (HWP, DOCX/ZIP, PDF, DOC/PPT). Built on the browser's Decompression/CompressionStream.
//   inflate(bytes,{raw,max,partial,trimRetry})  raw:true = headerless deflate (ZIP members, HWP sections); default = zlib framing (PDF, DOC/PPT).
//     max      throws FlateLimit (code 'too-big') as soon as the output would exceed it; the stream is cancelled, nothing big is kept.
//     partial  on a corrupt/truncated stream return what was decoded so far (when anything was) instead of throwing.
//     trimRetry  PDFs often count the EOL before "endstream" in /Length, so the data ends with 1-4 stray bytes. Firefox then fails with
//                "Unexpected input after the end of stream" and yields nothing (node's zlib ignores them): retry without the last bytes.
//   deflate(bytes,{raw})  -> Uint8Array, or null when CompressionStream is missing or fails (callers then store the data uncompressed).
export class FlateLimit extends Error { constructor(){ super('Inflated data exceeds the limit'); this.name = 'FlateLimit'; this.code = 'too-big'; } }
async function run(u8, raw, max, partial, trim) {
  if (typeof DecompressionStream === 'undefined') throw new Error('No inflate support');
  const ds = new DecompressionStream(raw ? 'deflate-raw' : 'deflate');
  const wr = ds.writable.getWriter(); wr.write(u8).catch(() => {}); wr.close().catch(() => {});
  const rd = ds.readable.getReader(), parts = []; let n = 0;
  try {
    for (;;) {
      const { done, value } = await rd.read(); if (done) break;
      n += value.length;
      if (n > max) { rd.cancel().catch(() => {}); throw new FlateLimit(); }
      parts.push(value);
    }
  } catch (e) {
    if (e instanceof FlateLimit) throw e;
    if (!n && !trim) for (let t = 1; t <= 4 && u8.length > t + 2; t++) { try { return await run(u8.subarray(0, u8.length - t), raw, max, false, t); } catch (e2) { if (e2 instanceof FlateLimit) throw e2; } }
    if (!partial || !n) throw e;
  }
  const out = new Uint8Array(n); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
export const inflate = (u8, { raw = false, max = Infinity, partial = false, trimRetry = false } = {}) => run(u8, raw, max, partial, trimRetry ? 0 : 1);
export const inflateRaw = (u8, max = Infinity) => inflate(u8, { raw: true, max });
export async function deflate(u8, { raw = false } = {}) {
  if (typeof CompressionStream === 'undefined') return null;
  try { return new Uint8Array(await new Response(new Blob([u8]).stream().pipeThrough(new CompressionStream(raw ? 'deflate-raw' : 'deflate'))).arrayBuffer()); } catch { return null; }
}
