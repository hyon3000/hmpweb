// Loads lcms2.wasm: Little CMS 2.16 (MIT, see LICENSE) with HMP's small C surface hmp-lcms2.c, built by build.sh as a
// standalone module (no Emscripten JavaScript glue). The few system calls the C library links in (clock, files,
// environment) get harmless stand-ins here: lcms2 only uses the clock for the date in a saved profile.
// loadLcms2({ load }) -> { x: the exported functions, u8() / f64() / u16() / f32(): views of the memory (renewed after growth) }

let cache = null;
export function loadLcms2({ load } = {}) { return cache ||= instantiate(load).catch(e => { cache = null; throw e; }); }

async function instantiate(load = defaultLoad) {
  const url = new URL('./lcms2.wasm?v=eecc3c7f', import.meta.url);
  let mem = null, views = {};
  const view = (T, k) => { if (!views[k] || views[k].buffer !== mem.buffer) views[k] = new T(mem.buffer); return views[k]; };
  const ENOSYS = 52, EBADF = 8;
  const wasi = {
    clock_time_get: (id, precision, out) => { new DataView(mem.buffer).setBigUint64(out, BigInt(Date.now()) * 1000000n, true); return 0; },
    fd_write: (fd, iov, n, written) => { const dv = new DataView(mem.buffer); let total = 0; for (let i = 0; i < n; i++) total += dv.getUint32(iov + i * 8 + 4, true); dv.setUint32(written, total, true); return 0; },
    fd_read: () => EBADF, fd_close: () => 0, fd_seek: () => EBADF,
    environ_sizes_get: (count, size) => { const dv = new DataView(mem.buffer); dv.setUint32(count, 0, true); dv.setUint32(size, 0, true); return 0; },
    environ_get: () => 0,
  };
  const env = { emscripten_notify_memory_growth: () => { views = {}; }, __syscall_unlinkat: () => -ENOSYS, __syscall_rmdir: () => -ENOSYS };
  const bytes = await load(url);
  const { instance } = await WebAssembly.instantiate(bytes, { wasi_snapshot_preview1: wasi, env });
  const x = instance.exports;
  mem = x.memory;
  x._initialize?.();
  x.hmp_init();
  return { x, u8: () => view(Uint8Array, 'u8'), u16: () => view(Uint16Array, 'u16'), f32: () => view(Float32Array, 'f32'), f64: () => view(Float64Array, 'f64') };
}

async function defaultLoad(url) {
  if (url.protocol === 'file:' && globalThis.process?.getBuiltinModule) return globalThis.process.getBuiltinModule('fs').readFileSync(new URL(url.href.split('?')[0])); // Node (tests)
  const r = await fetch(url);
  if (!r.ok) throw new Error('lcms2.wasm is missing');
  return r.arrayBuffer();
}
