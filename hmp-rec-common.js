/* HMP Web - shared helpers for the capture tools (record audio / record video / take photo).
 * SPDX-License-Identifier: MIT OR Beerware
 * Everything stays on this computer: nothing is ever uploaded. Recordings are written to a local file as they are made
 * (O(1) memory): File System Access picker when available, else OPFS, else a bounded in-memory Blob (warned above 200 MB).
 */
(() => {
  'use strict';
  const MEM_WARN = 200 * 1024 * 1024;
  const pad = n => String(n).padStart(2, '0');
  const fmtTime = s => { s = Math.max(0, Math.floor(s)); const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60); return (h ? h + ':' + pad(m) : m) + ':' + pad(s % 60); };
  const fmtSize = b => b < 1024 ? b + ' B' : b < 1048576 ? (b / 1024).toFixed(1) + ' KB' : b < 1073741824 ? (b / 1048576).toFixed(1) + ' MB' : (b / 1073741824).toFixed(2) + ' GB';
  const stamp = () => { const d = new Date(); return d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) + '-' + pad(d.getHours()) + pad(d.getMinutes()) + pad(d.getSeconds()); };
  // Friendly English text for the usual getUserMedia / getDisplayMedia / save failures. Never shows raw error text to the user.
  function friendlyError(e, what) {
    const n = e && e.name || '', w = what || 'the device';
    if (n === 'NotAllowedError' || n === 'SecurityError') return 'Permission was not given for ' + w + '. Allow it in the browser address bar and try again.';
    if (n === 'NotFoundError' || n === 'OverconstrainedError') return 'No ' + w + ' was found. Connect one and try again.';
    if (n === 'NotReadableError' || n === 'AbortError') return 'Could not start ' + w + '. Another app may be using it. Close it and try again.';
    if (n === 'NotSupportedError' || n === 'TypeError') return 'This browser cannot do that here. Please use a recent Chrome, Edge or Firefox.';
    if (n === 'QuotaExceededError') return 'The disk or browser storage is full. Free some space and try again.';
    return 'Something went wrong. Please try again.';
  }
  // Sink that writes chunks to a local file. opts: {suggestedName, mime, ext, description}. Returns a promise of
  // {write(blobOrBuffer), finish() -> Promise<{file:File, name, size, where}>, abort(), where}.
  // OPFS outputs this page made. The File returned to the playlist, the editor or a download reads the OPFS file,
  // so a name stays here while the page lives and is never swept. Other tabs' copies are kept for 24 hours.
  const inUse = new Set();
  const KEEP_MS = 24 * 3600 * 1000;
  // Remove old OPFS copies (hmp-rec-*) from earlier sessions: only files older than KEEP_MS and not in use here.
  async function sweepTemp(dir) {
    try {
      for await (const [name, handle] of dir.entries()) {
        if (!/^hmp-rec-/.test(name) || handle.kind !== 'file' || inUse.has(name)) continue;
        const file = await handle.getFile().catch(() => null);
        if (file && Date.now() - file.lastModified > KEEP_MS) await dir.removeEntry(name).catch(() => {});
      }
    } catch { /* best effort */ }
  }
  async function createSink(opts) {
    const name = opts.suggestedName || ('recording-' + stamp() + '.' + (opts.ext || 'webm'));
    const mime = opts.mime || 'application/octet-stream';
    let size = 0;
    // 1) Save picker: the user chooses where; chunks go straight to disk.
    if (!opts.skipPicker && typeof globalThis.showSaveFilePicker === 'function') {
      try {
        const h = await showSaveFilePicker({ suggestedName: name, types: [{ description: opts.description || 'Recording', accept: { [mime.split(';')[0]]: ['.' + (opts.ext || 'webm')] } }] });
        const w = await h.createWritable();
        return { where: 'disk', name: h.name, write: async c => { await w.write(c); size += c.size ?? c.byteLength ?? 0; },
          finish: async () => { await w.close(); const file = await h.getFile(); return { file, name: h.name, size: file.size, where: 'disk' }; },
          abort: async () => { try { await w.abort(); } catch {} } };
      } catch (e) { if (e && e.name === 'AbortError') throw e; /* picker failed: fall through */ }
    }
    // 2) OPFS: chunks go to browser storage, the file is offered as a download at the end.
    if (navigator.storage && navigator.storage.getDirectory) {
      try {
        const dir = await navigator.storage.getDirectory();
        sweepTemp(dir);
        const fh = await dir.getFileHandle('hmp-rec-' + stamp() + '-' + Math.random().toString(36).slice(2, 6), { create: true });
        inUse.add(fh.name);
        let w = null;
        try { w = typeof fh.createWritable === 'function' ? await fh.createWritable() : null; }
        catch (e) { inUse.delete(fh.name); await dir.removeEntry(fh.name).catch(() => {}); throw e; }   // no stray empty file when the writer cannot open
        if (w) return { where: 'browser', name, write: async c => { await w.write(c); size += c.size ?? c.byteLength ?? 0; },
          // The returned File reads this OPFS file, so it is kept (see KEEP_MS). Only an empty output is dropped at once.
          finish: async () => { await w.close(); const f = await fh.getFile(); const file = new File([f], name, { type: mime });
            if (!file.size) { inUse.delete(fh.name); await dir.removeEntry(fh.name).catch(() => {}); }
            if (!opts.deferDownload) download(file);
            return { file, name, size: file.size, where: opts.deferDownload ? 'browser' : 'download', cleanup: opts.deferDownload && file.size ? () => { inUse.delete(fh.name); return dir.removeEntry(fh.name); } : undefined }; },
          abort: async () => { try { await w.abort(); } catch {} inUse.delete(fh.name); try { await dir.removeEntry(fh.name); } catch {} } };
        inUse.delete(fh.name); await dir.removeEntry(fh.name).catch(() => {}); // no writable stream: nothing was written
      } catch { /* fall through */ }
    }
    if (opts.requireStreaming) throw new DOMException('Streaming file storage is unavailable.', 'NotSupportedError');
    // 3) Memory (bounded warning), then download.
    const parts = []; let warned = false;
    return { where: 'memory', name, warn: () => size > MEM_WARN, write: async c => { parts.push(c); size += c.size ?? c.byteLength ?? 0; if (!warned && size > MEM_WARN) { warned = true; opts.onWarn && opts.onWarn('This recording is getting large (' + fmtSize(size) + ') and is held in memory. Stop soon to save it.'); } },
      finish: async () => { const file = new File(parts, name, { type: mime }); download(file); return { file, name, size: file.size, where: 'download' }; }, abort: async () => { parts.length = 0; } };
  }
  function download(file) {
    const url = URL.createObjectURL(file), a = document.createElement('a');
    a.href = url; a.download = file.name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 60000);
  }
  // Save one finished Blob (photo): picker if available, else download. Returns {name,size,where} or null if cancelled.
  async function saveBlob(blob, suggestedName, ext, description) {
    const mime = (blob.type || 'application/octet-stream').split(';')[0];
    if (typeof globalThis.showSaveFilePicker === 'function') {
      try {
        const h = await showSaveFilePicker({ suggestedName, types: [{ description: description || 'File', accept: { [mime]: ['.' + ext] } }] });
        const w = await h.createWritable(); await w.write(blob); await w.close(); return { name: h.name, size: blob.size, where: 'disk' };
      } catch (e) { if (e && e.name === 'AbortError') return null; }
    }
    download(new File([blob], suggestedName, { type: mime })); return { name: suggestedName, size: blob.size, where: 'download' };
  }
  // First supported MediaRecorder mime type from a preference list, or '' (browser default).
  const pickMime = list => (list || []).find(t => globalThis.MediaRecorder && MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(t)) || '';
  const stopStream = s => { try { s && s.getTracks().forEach(t => t.stop()); } catch {} };
  globalThis.HMPRecCommon = { fmtTime, fmtSize, stamp, friendlyError, createSink, saveBlob, download, pickMime, stopStream };
})();
