// Loaded inside the locally bundled PDF.js generic viewer.
import { PDFDataRangeTransport } from '../build/pdf.mjs';

const CHUNK = 1024 * 1024;
export class FileRanges extends PDFDataRangeTransport {
  constructor(file) {
    super(file.size, new Uint8Array(0), true);
    this.file = file;
    this.closed = false;
    this.queue = [];
    this.active = 0;
  }
  requestDataRange(begin, end) {
    if (this.closed) return;
    this.queue.push([begin, end]);
    this.pump();
  }
  pump() {
    while (!this.closed && this.active < 2 && this.queue.length) {
      const [begin, end] = this.queue.shift();
      this.active++;
      this.read(begin, end).catch(error => {
        if (!this.closed) {
          this.abort();
          const app = window.PDFViewerApplication;
          app?.close().catch(console.error);
          window.dispatchEvent(new CustomEvent('hmp-pdf-error', {detail: String(error)}));
        }
      }).finally(() => { this.active--; this.pump(); });
    }
  }
  async read(begin, end) {
    if (!Number.isSafeInteger(begin) || !Number.isSafeInteger(end) || begin < 0 || end < begin || end > this.file.size) throw new RangeError('Invalid PDF byte range');
    // PDF.js expects one response per requested interval. Limit individual disk reads,
    // but exceptionally large ranges still require a contiguous response.
    if (end - begin <= CHUNK) {
      const bytes = new Uint8Array(await this.file.slice(begin, end).arrayBuffer()).slice(); // iframe-realm ArrayBuffer (PDF.js instanceof check)
      if (bytes.length !== end - begin) throw new Error('Incomplete PDF read');
      if (!this.closed) this.onDataRange(begin, bytes);
      return;
    }
    const result = new Uint8Array(end - begin);
    for (let p = begin; p < end && !this.closed; p += CHUNK) {
      const bytes = new Uint8Array(await this.file.slice(p, Math.min(p + CHUNK, end)).arrayBuffer());
      if (bytes.length !== Math.min(CHUNK, end - p)) throw new Error('Incomplete PDF read');
      result.set(bytes, p - begin);
    }
    if (!this.closed) this.onDataRange(begin, result);
  }
  abort() { this.closed = true; this.queue.length = 0; }
}
let objectUrl = null, generation = 0, activeFile = null;
let serial = Promise.resolve();
async function ready() {
  for (let i = 0; i < 300; i++) {
    const app = window.PDFViewerApplication;
    if (app?.initialized && document.getElementById('fileInput')) return app;
    await new Promise(r => setTimeout(r, 50));
  }
  throw new Error('PDF.js viewer initialization timed out');
}
// Password-protected PDFs: PDF.js does all the decryption (RC4, AES-128, AES-256, user and owner password); only the question is HMP's
// shared password dialog. The typed text goes straight to PDF.js and is not kept here.
let pwCancelled = false;
function installPrompt(app) {
  if (app.__hmpPw) return; app.__hmpPw = true;
  let cb = null, reason = 0;
  app.passwordPrompt = {
    async setUpdateCallback(c, r) { cb = c; reason = r; },
    async open() {
      const { askPassword } = await import('../../../password-prompt.mjs?v=5019913a');
      const pw = await askPassword({ fileName: activeFile?.name || '', wrong: reason === 2, doc: document });
      const c = cb; cb = null; if (!c) return;
      try { window.__hmpPdfPw = pw ?? undefined; } catch {} // in memory only: Save As of a password PDF with pictures needs it again
      if (pw != null) try { window.frameElement?.parentElement?.parentElement?.setAttribute('data-hmp-decrypted', '1'); } catch {}   // Save As: a password-opened PDF saves without one unless a new one is typed
      if (pw == null) { pwCancelled = true; c(new Error('PasswordPrompt cancelled.')); } else c(pw);
    },
    async close() {},
  };
}
function clearUrl() { if (objectUrl) URL.revokeObjectURL(objectUrl); objectUrl = null; activeFile = null; }
async function openFile(file) {
  if (!file || typeof file.slice !== 'function' || !Number.isSafeInteger(file.size) || !file.size) throw new Error('Select a nonempty PDF');
  const token = ++generation;
  const job = serial.catch(() => {}).then(async () => {
    const app = await ready();
    if (token !== generation) return;
    installPrompt(app); pwCancelled = false;
    try { window.frameElement?.parentElement?.parentElement?.removeAttribute('data-hmp-decrypted'); } catch {}
    await app.close();
    clearUrl();
    if (token !== generation) return;
    objectUrl = URL.createObjectURL(file);
    activeFile = file;
    const range = new FileRanges(file);
    // Suppress document-level scripts; this does not disable ordinary AcroForm input.
    window.PDFViewerApplicationOptions?.set('enableScripting', false);
    try {
      await app.open({url: objectUrl, originalUrl: encodeURIComponent(file.name || 'document.pdf'), range, length: file.size,
        rangeChunkSize: CHUNK, disableAutoFetch: true, disableStream: true, disableRange: false, useWasm: true, isEvalSupported: false});
    } catch (error) { range.abort(); clearUrl(); if (pwCancelled) throw new Error('This PDF is password protected, so it cannot be shown here. Open it again to type the password.'); throw error; }
  });
  serial = job;
  // Interrupt a password dialog or a slow previous load instead of waiting forever.
  const app = window.PDFViewerApplication;
  if (app?.pdfLoadingTask && !app.pdfDocument) app.close().catch(console.error);
  return job;
}
async function closeFile() {
  generation++;
  const app = await ready();
  await app.close();
  clearUrl();
}
window.HMPPdfBridge = {openFile, closeFile, getFile: () => activeFile};
// Route the bundled viewer's own Open File and drag/drop through the same reader.
document.addEventListener('change', event => {
  if (event.target?.id !== 'fileInput') return;
  const file = event.target.files?.[0];
  if (!file) return;
  event.stopImmediatePropagation();
  event.target.value = '';
  openFile(file).catch(error => window.dispatchEvent(new CustomEvent('hmp-pdf-error', {detail: String(error)})));
}, true);
document.addEventListener('drop', event => {
  const file = event.dataTransfer?.files?.[0];
  if (!file || !/\.pdf$/i.test(file.name)) return;
  event.preventDefault(); event.stopImmediatePropagation();
  openFile(file).catch(error => window.dispatchEvent(new CustomEvent('hmp-pdf-error', {detail: String(error)})));
}, true);
window.addEventListener('pagehide', clearUrl);
