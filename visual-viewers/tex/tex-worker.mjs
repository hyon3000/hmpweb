// TeX build worker. Copies the .tex source into OPFS in 64 KB windows (never the whole file in memory),
// asks the TeX engine module (../vendor/tex-wasm/hmp-tex-engine.mjs) to build it, and hands back the PDF file.
// Replies: {id,stage,text} progress, {id,pdf} success, {id,fail:'unavailable'|'failed'|'storage',message,log}.
const MAX_BYTES = 64 * 1048576;
let busy = false, lastFull = '';
const post = (m) => self.postMessage(m);

async function logTail(dir, given) {
  let text = typeof given === 'string' ? given : '';
  if (!text) {
    try {
      const f = await (await dir.getFileHandle('main.log')).getFile();
      text = await f.slice(Math.max(0, f.size - 65536)).text();
    } catch { /* no log file */ }
  }
  lastFull = text.slice(-65536); // the whole tail, for the missing-file finder in tex-build.mjs
  return text.split(/\r?\n/).filter((l, i, a) => l.trim() || i < a.length - 1).slice(-20).join('\n').slice(-4000);
}

self.onmessage = async ({ data: m }) => {
  if (busy || m.type !== 'compile') return;
  busy = true;
  let dir = null;
  try {
    if (!navigator.storage?.getDirectory || !self.FileSystemFileHandle?.prototype?.createSyncAccessHandle) { post({ id: m.id, fail: 'storage' }); return; }
    if (!/^[a-z0-9-]{1,80}$/i.test(m.session) || m.file.size > MAX_BYTES) { post({ id: m.id, fail: 'failed', message: 'This file is too large to build in the browser.' }); return; }
    post({ id: m.id, stage: 'engine', text: 'Loading the TeX engine…' });
    let engine;
    try { engine = await import('../vendor/tex-wasm/hmp-tex-engine.mjs?v=4fa32745'); } catch { post({ id: m.id, fail: 'unavailable' }); return; }
    if (engine.HMP_TEX_DISK_API !== 1 || typeof engine.compile !== 'function') { post({ id: m.id, fail: 'unavailable' }); return; }
    const parent = await (await navigator.storage.getDirectory()).getDirectoryHandle('hmp-tex-temp', { create: true });
    try { // remove build folders left behind by closed tabs (older than an hour)
      for await (const [k, h] of parent.entries()) {
        if (k === m.session || h.kind !== 'directory') continue;
        let old = false;
        try { old = Date.now() - (await (await h.getFileHandle('main.tex')).getFile()).lastModified > 3600000; } catch { /* no source file */ }
        if (old) await parent.removeEntry(k, { recursive: true }).catch(() => {});
      }
    } catch { /* best effort */ }
    dir = await parent.getDirectoryHandle(m.session, { create: true });
    post({ id: m.id, stage: 'copy', text: 'Preparing the source…' });
    const handle = await (await dir.getFileHandle('main.tex', { create: true })).createSyncAccessHandle();
    try {
      handle.truncate(0);
      for (let p = 0; p < m.file.size;) {
        const b = new Uint8Array(await m.file.slice(p, Math.min(p + 65536, m.file.size)).arrayBuffer());
        if (handle.write(b, { at: p }) !== b.length) throw new Error('short write');
        p += b.length;
      }
      handle.flush();
    } finally { handle.close(); }
    post({ id: m.id, stage: 'build', text: 'Typesetting…' });
    let result;
    try {
      result = await engine.compile({ directory: dir, main: 'main.tex', engine: m.engine, passes: 2, extra: Array.isArray(m.extra) ? m.extra : [], shellEscape: false, maxWasmBytes: 128 * 1048576, onProgress: (t) => post({ id: m.id, stage: 'build', text: String(t).slice(0, 80) }) });
    } catch (e) { result = { success: false, message: String(e?.message ?? e) }; }
    if (!result?.success) { const log = await logTail(dir, result?.log); post({ id: m.id, fail: 'failed', log, full: lastFull }); return; }
    const pdf = await (await dir.getFileHandle('main.pdf')).getFile();
    if (String.fromCharCode(...new Uint8Array(await pdf.slice(0, 5).arrayBuffer())) !== '%PDF-') { post({ id: m.id, fail: 'failed', log: await logTail(dir) }); return; }
    post({ id: m.id, pdf });
  } catch (e) {
    post({ id: m.id, fail: 'failed', log: dir ? await logTail(dir).catch(() => '') : '' });
  } finally { busy = false; }
};
