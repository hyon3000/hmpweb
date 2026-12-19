// Plain (non-module) fallback worker: used only when module workers are blocked. Loads the converter pipeline with a dynamic import
// and streams the file through it; the output is built as disk-backed Blob parts, so memory stays flat for huge files.
self.onmessage = async e => {
  const { file, ext, url } = e.data;
  let mod;
  try { mod = await import(url); } catch { self.postMessage({ missing: true }); return; }
  try {
    const parts = []; let buf = '', size = 0, n = 0;
    const flush = () => { if (buf) { parts.push(new Blob([buf])); size += buf.length; buf = ''; } };
    for await (const ln of mod.convertLines(file, ext)) { buf += String(ln).replace(/\n$/, '') + '\n'; if (buf.length > 1 << 20) flush(); if (!(++n & 255)) self.postMessage({ progress: n }); }
    flush(); if (!size) throw new Error('empty');
    self.postMessage({ blob: new Blob(parts, { type: 'application/x-ndjson' }) });
  } catch (err) {
    // Only the converter's own friendly text travels on; any other error stays generic (no stack, no raw text).
    const msg = err && typeof err.friendly === 'string' ? err.friendly.slice(0, 200) : '';
    self.postMessage({ failed: true, message: msg });
  }
};
