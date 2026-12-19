// Worker entry that applies the same shims before the real pdf.js worker loads.
import './pdfjs-compat.mjs';
await import('./vendor/pdfjs/build/pdf.worker.mjs');
