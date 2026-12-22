// MIT License. Copyright (c) HMP Web contributors.
// Entry point for e-books and comics: mountEbook(file, container, {signal}) picks the format from the file's first bytes (the extension
// is only a hint, a misnamed file still opens), loads only that format's reader, and turns every failure into a short friendly note.
import { looksLikeZip, openZipBook, BookError } from './zip-reader.mjs?v=657d68d4';

const el = (tag, props = {}, ...kids) => { const e = document.createElement(tag); Object.assign(e, props); e.append(...kids); return e; };
export function showNotice(container, heading, text, file) {
  const box = el('section', { className: 'hmpbk-notice' });
  box.style.cssText = 'height:100%;display:flex;align-items:center;justify-content:center;padding:24px;background:#1b1d22;color:#e6e6e6;font:15px "Segoe UI",system-ui,sans-serif;text-align:center';
  const inner = el('div'); inner.style.cssText = 'max-width:34em';
  inner.append(Object.assign(el('h2', { textContent: heading }), { style: 'margin:0 0 10px;font-size:20px' }), Object.assign(el('p', { textContent: text }), { style: 'margin:0 0 6px;line-height:1.5' }));
  if (file) inner.append(Object.assign(el('p', { textContent: file.name }), { style: 'margin:10px 0 0;opacity:.6;font-size:12px;overflow-wrap:anywhere' }));
  box.setAttribute('role', 'status'); box.append(inner); container.append(box);
  return () => box.remove();
}
const head = async (file, n = 512) => new Uint8Array(await file.slice(0, n).arrayBuffer());
const ascii = (b, a, z) => { let s = ''; for (let i = a; i < Math.min(z, b.length); i++) s += String.fromCharCode(b[i]); return s; };

// The main page of a zipped HTML book: index.html (calibre's HTMLZ) or, for a .htmlz file, the shallowest .html member. A zip of pictures is a comic, never this.
function htmlzMain(zip, ext) {
  const html = zip.names.filter(n => /\.x?html?$/i.test(n) && !/(^|\/)(__MACOSX|\.)/.test(n)).sort((a, b) => a.split('/').length - b.split('/').length || a.length - b.length);
  const idx = html.find(n => /(^|\/)index\.x?html?$/i.test(n) && n.split('/').length <= 2);
  if (idx) return idx;
  return ext === 'htmlz' ? html[0] || null : null;
}
export async function sniffBook(file) {
  const h = await head(file, 1024), ext = (/\.([^.\\/]+)$/.exec(file.name) || [])[1]?.toLowerCase() || '', low = file.name.toLowerCase();
  if (h[0] === 0x50 && h[1] === 0x4b) {
    const zip = await openZipBook(file);
    if (zip.has('META-INF/container.xml')) return { kind: 'epub', zip };
    const main = htmlzMain(zip, ext);   // HTMLZ: a zipped web page (index.html + pictures + style sheets, usually a calibre metadata.opf); it has no META-INF/container.xml
    if (main) return { kind: 'htmlz', zip, main };
    if (zip.names.some(n => /\.opf$/i.test(n))) return { kind: 'epub', zip };
    const fb = zip.names.find(n => /\.fb2$/i.test(n)); if (fb) return { kind: 'fb2zip', zip, entry: fb };
    return { kind: 'comic', zip };
  }
  const sig = ascii(h, 60, 68);
  if (sig === 'BOOKMOBI' || sig === 'TEXtREAd' || sig === 'TEXtREAD') return { kind: 'mobi' };
  if (ascii(h, 0, 4) === 'TPZ0' || ascii(h, 0, 4) === 'TPZ3') return { kind: 'drm', why: 'topaz' };
  if (ascii(h, 0, 4) === 'Rar!') return { kind: 'rar' };
  if (ascii(h, 0, 4) === '7z\xBC\xAF') return { kind: '7z' };
  if (ascii(h, 257, 262) === 'ustar' || (ext === 'cbt' && h.length >= 512)) return { kind: 'tar' };
  if (ascii(h, 0, 8) === 'AT&TFORM') return { kind: 'djvu' };
  const t = new TextDecoder('latin1').decode(h.subarray(0, 512)).replace(/\0/g, '');
  if (/<FictionBook\b/i.test(t) || (/<\?xml/i.test(t) && /fictionbook/i.test(new TextDecoder('latin1').decode(await head(file, 4096))))) return { kind: 'fb2' };
  if (h[0] === 0xff && h[1] === 0xfe || /<\?xml[^>]*utf-16/i.test(t)) return { kind: 'fb2' };
  if (ext === 'fb2' || /\.fb2\.zip$/.test(low)) return { kind: 'fb2' };
  return { kind: 'unknown' };
}

const SAD = 'This file could not be opened as a book. It may be damaged, or it may not be a book file.';
export async function mountEbook(file, container, opts = {}) {
  let cleanup = () => { };
  const fail = (heading, text) => { cleanup = showNotice(container, heading, text, file); container.dispatchEvent(new CustomEvent('hmp-ebook-note', { detail: text })); return () => cleanup(); };
  try {
    if (!file.size) return fail('This file is empty', 'There is nothing in this file to show.');
    const s = await sniffBook(file);
    opts.signal?.throwIfAborted();
    switch (s.kind) {
      case 'epub': { const { openEpub } = await import('./epub.mjs?v=8ebd0e84'); const { mountBook } = await import('./reader.mjs?v=6d4c2088'); const book = await openEpub(file, opts); return await mountBook(book, file, container, opts); }
      case 'htmlz': { const { openEpub } = await import('./epub.mjs?v=8ebd0e84'); const { mountBook } = await import('./reader.mjs?v=6d4c2088'); const book = await openEpub(file, { ...opts, htmlz: s.main }); return await mountBook(book, file, container, opts); }
      case 'mobi': { const { openMobi } = await import('./mobi.mjs?v=e909625f'); const { mountBook } = await import('./reader.mjs?v=6d4c2088'); const book = await openMobi(file, opts); return await mountBook(book, file, container, opts); }
      case 'fb2': case 'fb2zip': { const { openFb2 } = await import('./fb2.mjs?v=0f6b3b18'); const { mountBook } = await import('./reader.mjs?v=6d4c2088'); const book = await openFb2(file, { ...opts, zip: s.zip, entry: s.entry }); return await mountBook(book, file, container, opts); }
      case 'comic': case 'rar': case '7z': case 'tar': { const { mountComic } = await import('./comic.mjs?v=83f7b3ea'); return await mountComic(file, container, { ...opts, sniff: s }); }
      case 'djvu': { const { mountDjvu } = await import('./djvu.mjs'); return await mountDjvu(file, container, opts); }
      case 'drm': return fail('This book is protected by DRM', 'This book is protected by DRM and cannot be opened.');
      default: return fail('This is not a book file we can open', SAD);
    }
  } catch (e) {
    if (e?.name === 'AbortError') return () => cleanup();
    console.warn('[HMP] e-book failed', e);
    if (e instanceof BookError || e?.code) {
      if (e.code === 'drm') return fail('This book is protected by DRM', 'This book is protected by DRM and cannot be opened.');
      if (e.code === 'djvu-indirect') return fail('This DjVu book is in pieces', 'This DjVu book is stored as many separate files, so it cannot be opened from one file. If you have a single-file copy (a bundled DjVu), open that.');
      if (e.code === 'encrypted') return fail('This book is password protected', 'This file is protected with a password, so it cannot be opened.');
      if (e.code === 'rar-packed') return fail('Please convert this comic to CBZ', 'This comic uses a packing method that cannot be opened here. Please convert it to CBZ (a normal ZIP of pictures) and open that.');
      return fail('This book could not be opened', e.message && e instanceof BookError ? e.message : SAD);
    }
    return fail('This book could not be opened', SAD);
  }
}
