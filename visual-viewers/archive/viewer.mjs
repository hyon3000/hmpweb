// MIT License. Copyright (c) HMP Web contributors.
// Plain archive browser for RAR, 7-Zip and ZIP files: a list of the files inside and a preview pane (text, pictures; anything else can be saved).
// Only the headers are read when the archive opens; a file's data is unpacked when you click it. Password-protected archives arrive here already
// unlocked (password/gate.mjs rebuilds them as an ordinary ZIP), so this viewer never sees a password.
// A file inside a big solid archive (over 512 MiB unpacked) is unpacked as a stream into a disk temp file (opfs-temp.mjs); the temp files are removed on close.
import { openArchive, ArchiveError } from './open.mjs?v=cdc8d198';
import { tempScope } from '../opfs-temp.mjs';
const IMG = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp', svg: 'image/svg+xml', avif: 'image/avif' };
const PREVIEW_MAX = 2 * 1024 * 1024;
const MSG = {
  'password-needed': 'This archive is password protected.',
  'wrong-password': "That password doesn't look right. Try again.",
  unsupported: 'This archive uses a packing method that cannot be opened here.',
  'too-big': 'This archive is too large to open here once unpacked.',
  'no-disk': 'There is not enough free disk space to unpack this file. Free some space and try again.',
  'window-too-big': 'This archive was packed in a way that needs more memory than this browser can give, so it cannot be unpacked here.',
};
const el = (t, p = {}, ...k) => { const e = document.createElement(t); Object.assign(e, p); e.append(...k); return e; };
const human = n => n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(1) + ' KB' : (n / 1048576).toFixed(1) + ' MB';
const isText = b => { const n = Math.min(b.length, 4096); let bad = 0; for (let i = 0; i < n; i++) { const c = b[i]; if (c === 0) return false; if (c < 9 || (c > 13 && c < 32)) bad++; } return bad / Math.max(1, n) < 0.02; };
export async function mountArchive(file, container, { signal } = {}) {
  const root = el('section', { className: 'hmparc' }); root.setAttribute('aria-label', 'Archive: ' + file.name);
  root.style.cssText = 'height:100%;display:flex;flex-direction:column;font:14px system-ui,sans-serif;color:inherit;background:inherit;min-height:0';
  container.append(root); let disposed = false, url = null; const temp = tempScope(); let status = null;
  const close = () => { disposed = true; temp.dispose(); if (url) URL.revokeObjectURL(url); root.remove(); delete container.hmpArchive; };
  signal?.addEventListener('abort', close, { once: true });
  const note = t => { root.replaceChildren(el('p', { textContent: t, role: 'status' })); root.firstChild.style.padding = '16px'; return close; };
  let arc;
  try { arc = await openArchive(file, { signal, temp, onProgress: p => { if (status?.isConnected) status.textContent = 'Unpacking… ' + Math.round(p * 100) + '%'; } }); }
  catch (e) { if (e?.name === 'AbortError') return close; return note(e instanceof ArchiveError && MSG[e.code] ? MSG[e.code] : 'This archive looks damaged, so it cannot be opened.'); }
  const files = arc.entries.filter(e => !e.dir);
  if (!files.length) return note('This archive has no files in it.');
  const list = el('ul'), pane = el('div'), head = el('div', { textContent: `${files.length} file${files.length === 1 ? '' : 's'} in ${file.name}` });
  Object.assign(list.style, { listStyle: 'none', margin: 0, padding: 0, overflow: 'auto', flex: '0 0 40%', minWidth: '180px', borderRight: '1px solid #8886' });
  Object.assign(pane.style, { flex: '1 1 auto', overflow: 'auto', padding: '8px', minWidth: 0 }); head.style.cssText = 'padding:6px 10px;border-bottom:1px solid #8886;font-weight:600';
  const body = el('div'); body.style.cssText = 'display:flex;flex:1 1 auto;min-height:0'; body.append(list, pane); root.append(head, body);
  let token = 0;
  async function show(e, btn) {
    const my = ++token; for (const b of list.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b === btn));
    status = el('p', { textContent: 'Opening…', role: 'status' }); pane.replaceChildren(status);
    if (url) { URL.revokeObjectURL(url); url = null; }
    try {
      const ext = (/\.([a-z0-9]+)$/i.exec(e.name) || [])[1]?.toLowerCase() || '', blob = await arc.blob(e.name, IMG[ext]); if (my !== token || disposed) return;
      const data = blob.size <= PREVIEW_MAX ? new Uint8Array(await blob.arrayBuffer()) : new Uint8Array(await blob.slice(0, 4096).arrayBuffer()); if (my !== token || disposed) return;
      if (IMG[ext]) { url = URL.createObjectURL(blob); const im = el('img', { src: url, alt: e.name }); im.style.cssText = 'max-width:100%;height:auto'; pane.replaceChildren(im); }
      else if (blob.size <= PREVIEW_MAX && isText(data)) { const pre = el('pre', { textContent: new TextDecoder().decode(data) }); pre.style.cssText = 'margin:0;white-space:pre-wrap;overflow-wrap:anywhere;font:13px ui-monospace,Consolas,monospace'; pane.replaceChildren(pre); }
      else { url = URL.createObjectURL(blob); const a = el('a', { href: url, download: e.name.split('/').pop(), textContent: 'Save ' + e.name.split('/').pop() + ' (' + human(e.size) + ')' }); pane.replaceChildren(el('p', { textContent: 'No preview for this kind of file.' }), a); }
    } catch (x) { if (my === token) pane.replaceChildren(el('p', { textContent: x instanceof ArchiveError && MSG[x.code] ? MSG[x.code] : 'This file could not be unpacked.', role: 'status' })); }
  }
  for (const e of files) { const b = el('button', { type: 'button', textContent: e.name + '  (' + human(e.size) + ')' }); b.style.cssText = 'display:block;width:100%;text-align:left;padding:5px 10px;border:0;background:transparent;color:inherit;font:inherit;cursor:pointer;overflow:hidden;text-overflow:ellipsis;white-space:nowrap'; b.addEventListener('click', () => show(e, b)); list.append(el('li', {}, b)); }
  pane.append(el('p', { textContent: 'Choose a file on the left to look inside it.' }));
  container.hmpArchive = { entries: files, show: n => { const i = files.findIndex(f => f.name === n); return show(files[i], list.querySelectorAll('button')[i]); }, root };
  return close;
}
