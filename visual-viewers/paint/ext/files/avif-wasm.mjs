// The WebAssembly codecs of Paint's AVIF and HEIC files, loaded on first use from HMP's own folders (no other sites):
//   'avif-enc'  visual-viewers/vendor/libavif/avif_enc.wasm   libavif 1.4.2 + libaom 3.15.3 encoder (8-bit)
//   'avif-dec'  visual-viewers/vendor/libavif/avif_dec.wasm   libavif 1.4.2 + libaom 3.15.3 decoder (8 to 12-bit)
//   'hevc'      visual-viewers/vendor/libhevc/hevc_dec.wasm   libhevc 1.8.8 decoder (Ittiam / Android, Apache-2.0)
// Each is a standalone module (built with emcc -sSTANDALONE_WASM, see the build folders): no Emscripten JavaScript glue, no
// SharedArrayBuffer, one thread. The few system calls the C library links in get harmless stand-ins here.
// loadCodec(name, { load }) -> { x: the exported functions, u8() / u16() / u32(): views of the memory (renewed after growth),
//   cstr(ptr), put(bytes) -> ptr, onProgress (set by the caller; the AVIF encoder reports 0..1 while it works), name }
const URLS = {
  'avif-enc': () => new URL('../../../vendor/libavif/avif_enc.wasm?v=f466e43f', import.meta.url),
  'avif-dec': () => new URL('../../../vendor/libavif/avif_dec.wasm?v=994ab76b', import.meta.url),
  hevc: () => new URL('../../../vendor/libhevc/hevc_dec.wasm?v=d2bdc805', import.meta.url),
};
const cache = new Map();

export function loadCodec(name, { load } = {}) {
  if (!URLS[name]) return Promise.reject(new Error('unknown codec ' + name));
  if (!cache.has(name)) cache.set(name, instantiate(name, load).catch(e => { cache.delete(name); throw e; }));
  return cache.get(name);
}
// Forgets a loaded codec (after an error, or to give a big memory back): the next loadCodec starts a fresh one.
export function dropCodec(name) { cache.delete(name); }

async function instantiate(name, load = defaultLoad) {
  let mem = null, views = {};
  const view = (T, k) => { if (!views[k] || views[k].buffer !== mem.buffer) views[k] = new T(mem.buffer); return views[k]; };
  const EBADF = 8, ESPIPE = 70;
  const codec = { name, onProgress: null };
  const wasi = {
    clock_time_get: (id, precision, out) => { new DataView(mem.buffer).setBigUint64(out, BigInt(Math.round((globalThis.performance?.now?.() ?? Date.now()) * 1e6)), true); return 0; },
    fd_write: (fd, iov, n, written) => { const dv = new DataView(mem.buffer); let total = 0; for (let i = 0; i < n; i++) total += dv.getUint32(iov + i * 8 + 4, true); dv.setUint32(written, total, true); return 0; },
    fd_read: () => EBADF, fd_close: () => 0, fd_seek: () => ESPIPE,
    environ_sizes_get: (count, size) => { const dv = new DataView(mem.buffer); dv.setUint32(count, 0, true); dv.setUint32(size, 0, true); return 0; },
    environ_get: () => 0, proc_exit: code => { throw new Error('the codec stopped (' + code + ')'); },
  };
  const env = { emscripten_notify_memory_growth: () => { views = {}; }, hmp_progress: v => { try { codec.onProgress?.(v); } catch { /* a progress bar must not stop the work */ } } };
  const bytes = await load(URLS[name]());
  const { instance } = await WebAssembly.instantiate(bytes, { wasi_snapshot_preview1: wasi, env });
  const x = instance.exports;
  mem = x.memory;
  x._initialize?.();
  const td = new TextDecoder();
  return Object.assign(codec, {
    x,
    u8: () => view(Uint8Array, 'u8'), u16: () => view(Uint16Array, 'u16'), u32: () => view(Uint32Array, 'u32'),
    memoryBytes: () => mem.buffer.byteLength,
    cstr(p) { if (!p) return ''; const u = view(Uint8Array, 'u8'); let e = p; while (u[e]) e++; return td.decode(u.subarray(p, e)); },
    // copies bytes into the module's memory; the caller frees the pointer with x.hmp_free
    put(b) { const p = x.hmp_malloc(b.length); if (!p) throw Object.assign(new Error('Not enough memory.'), { memory: true }); view(Uint8Array, 'u8').set(b, p); return p; },
  });
}

async function defaultLoad(url) {
  if (url.protocol === 'file:' && globalThis.process?.getBuiltinModule) return globalThis.process.getBuiltinModule('fs').readFileSync(new URL(url.href.split('?')[0])); // Node (tests)
  const r = await fetch(url);
  if (!r.ok) throw Object.assign(new Error('The codec file is missing.'), { missing: true });
  return r.arrayBuffer();
}

// Can this browser run the AVIF codecs? libaom uses WebAssembly exception handling (for its error jumps), which very old
// browsers lack (Chrome < 95, Firefox < 100, Safari < 15.2). A tiny module with a try block tells.
let ehOk = null;
export function canRunAvif() {
  if (ehOk !== null) return ehOk;
  try {
    // (module (tag) (func try catch_all end)) in the legacy exception-handling encoding
    ehOk = typeof WebAssembly === 'object' && WebAssembly.validate(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 4, 1, 96, 0, 0, 3, 2, 1, 0, 13, 3, 1, 0, 0, 10, 8, 1, 6, 0, 6, 64, 25, 11, 11]));
  } catch { ehOk = false; }
  return ehOk;
}
