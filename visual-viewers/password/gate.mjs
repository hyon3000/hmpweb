// MIT License. Copyright (c) HMP Web contributors.
// The ONE entry point that turns "password protected" into "ask, decrypt, open": wrap any viewer mount with openWithPassword().
// Detects protection by looking at the container only, asks with the shared dialog (password-prompt.mjs), checks the password with the
// format's own verifier, rebuilds the file as an ordinary one (original untouched) and hands it to the normal viewer.
import { askPassword } from '../password-prompt.mjs?v=5019913a';
import { tempScope, opfsAvailable } from '../opfs-temp.mjs';
import { remember, rememberDist, rememberPwSource } from './unlocked.mjs?v=07e223bd';
export const GATED = new Set('docx docm dotx dotm xlsx xlsm xltx xltm pptx pptm ppsx ppsm potx potm doc dot xls xlt ppt pps pot odt ott ods ots odp otp hwp hwpx cbz zip rar 7z cbr cb7'.split(' '));
const OOX = new Set('docx docm dotx dotm xlsx xlsm xltx xltm pptx pptm ppsx ppsm potx potm'.split(' ')), LEG = new Set(['doc', 'dot', 'xls', 'xlt']), PPT = new Set(['ppt', 'pps', 'pot']), ODFX = new Set('odt ott ods ots odp otp hwpx'.split(' '));
export const SIZE_LIMIT = 1 << 30; // in-memory path; every password kind (OOXML, ZIP, RAR / 7z, DOC / XLS / PPT, HWP, ODF) streams to a disk temp file (opfs-temp.mjs) and have no limit while there is free disk
const STREAMS = new Set(['ooxml', 'zip', 'archive', 'legacy', 'ppt', 'hwppw', 'odf']);
async function diskRoom(n) { try { const e = await navigator.storage.estimate(); return !e.quota || e.quota - (e.usage || 0) > n * 1.1 + 64 * 1024 * 1024; } catch { return true; } }
const MSG = {
  corrupt: 'This protected file looks damaged or incomplete, so it cannot be opened.',
  unsupported: 'This file uses a kind of password protection that is not supported here.',
  'unsupported-pack': 'This protected archive uses a packing method that cannot be opened here.',
  'too-big-unpacked': 'This protected archive is too large to unlock in the browser once it is unpacked (the limit is 512 MB). Please unpack it with its own application.',
  'no-disk': 'There is not enough free disk space to unlock this file. Free some space and try again.',
  'hwp-password': 'This HWP file is protected with Hancom\'s own password method for the older .hwp format, which cannot be opened here. In Hancom Office, save it as HWPX (with its password) or without a password, and open that file.',
  'hwpx-dist': 'This is a Hancom distribution document (HWPX). Its key is kept by Hancom Office, so it cannot be shown here. Open it in Hancom Office, or ask the author for a normal copy.',
  'too-big-zip': 'This protected file is too large to open once it is unlocked (the limit is 4 GB). Please unlock it in its own application first.',
  'too-big': 'This protected file is too large to unlock in the browser (the limit is 1 GB). Please unlock it in its own application first.',
};
const note = (container, text, button) => {
  const d = container.ownerDocument, el = d.createElement('div'); el.setAttribute('role', 'status'); el.dataset.hmpPwNote = '1';
  Object.assign(el.style, { padding: '16px', font: '14px system-ui,sans-serif', color: 'inherit' }); el.append(text);
  if (button) { const b = d.createElement('button'); b.type = 'button'; b.textContent = button.label; b.style.marginLeft = '10px'; b.addEventListener('click', button.run); el.append(b); }
  container.append(el); return el;
};
async function detect(file, ext, signal) {
  const h = new Uint8Array(await file.slice(0, 8).arrayBuffer());
  const cfbMagic = h[0] === 0xd0 && h[1] === 0xcf && h[2] === 0x11 && h[3] === 0xe0, zip = h[0] === 0x50 && h[1] === 0x4b;
  if (cfbMagic && OOX.has(ext)) { const m = await import('./ooxml.mjs?v=327ebc30'), c = await m.inspectOoxml(file, signal); if (c) return { kind: 'ooxml', m, c }; }
  if (cfbMagic && LEG.has(ext)) { const m = await import('./legacy.mjs?v=1aafb6b9'), c = await m.inspectLegacy(file, signal); if (c) return { kind: 'legacy', m, c }; }
  if (cfbMagic && PPT.has(ext)) { const m = await import('./ppt.mjs?v=84e02726'), c = await m.inspectPpt(file, signal); if (c) return { kind: 'ppt', m, c }; }
  if (zip && ODFX.has(ext)) { const m = await import('./odf.mjs?v=f50bbabf'), c = await m.inspectOdf(file, signal); if (c) return c.distribution ? { kind: 'hwpxdist', c } : { kind: 'odf', m, c }; }
  if (cfbMagic && ext === 'hwp') { const m = await import('./hwp-dist.mjs?v=6d215bb8'), c = await m.inspectHwpDist(file, signal); if (c?.kind === 'dist') return { kind: 'hwpdist', m, c }; if (c?.kind === 'password') return { kind: 'hwppw', m: await import('./hwp-pw.mjs?v=3b7af9c3'), c }; }
  if ((h[0] === 0x52 && h[1] === 0x61) || (h[0] === 0x37 && h[1] === 0x7a)) { const m = await import('./archive.mjs?v=5d668262'), c = await m.inspectArchive(file, signal); if (c) return { kind: 'archive', m, c }; }
  if (zip && (ext === 'cbz' || ext === 'zip')) { const m = await import('./zip.mjs?v=b0dafd27'), c = await m.inspectZip(file, signal); if (c) return { kind: 'zip', m, c }; }
  return null;
}
// Tries one password; returns the decrypted Blob, or null when the password is wrong.
async function tryPassword(d, file, pw, progress, signal, temp) {
  if (d.kind === 'hwppw') { const k = await d.m.unlockHwpPw(d.c, pw); return k ? d.m.decryptHwpPw(file, d.c, k, { signal, temp }) : null; }
  if (d.kind === 'ooxml') { const key = await d.m.deriveKey(d.c.info, pw, p => progress(p * 0.5)); if (!key) return null; return d.m.decryptPackage(file, d.c, key, { signal, temp, onProgress: p => progress(0.5 + p / 2) }); }
  if (d.kind === 'legacy') { const u = await d.m.unlockLegacy(d.c, pw); return u ? d.m.decryptLegacy(file, d.c, u, { signal, temp, onProgress: progress }) : null; }
  if (d.kind === 'ppt') { const l = await import('./legacy.mjs?v=1aafb6b9'), u = await l.unlockLegacy(d.c, pw); return u ? d.m.decryptPpt(file, d.c, u, { signal, temp, onProgress: progress }) : null; }
  if (d.kind === 'archive') { const u = await d.m.unlockArchive(file, d.c, pw, signal); return u ? d.m.decryptArchive(file, d.c, u, { signal, temp, onProgress: progress }) : null; }
  if (d.kind === 'odf') { const u = await d.m.unlockOdf(file, d.c, pw); return u ? d.m.decryptOdf(file, d.c, u, { signal, temp, onProgress: progress }) : null; }
  const u = await d.m.unlockZip(file, d.c, pw); return u ? d.m.decryptZip(file, d.c, u, { signal, temp, onProgress: progress }) : null;
}
// mount(file, container, opts) is the normal viewer; returns whatever it returns (the cleanup function).
export async function openWithPassword(mount, file, container, opts, ext) {
  let d = null;
  try { d = await detect(file, ext, opts?.signal); } catch (e) { if (e?.name === 'AbortError') throw e; d = e?.code ? { error: e.code } : null; }
  if (!d) return mount(file, container, opts);
  let cleanup = null, gone = false, scope = null;
  const bye = () => { gone = true; scope?.dispose(); container.querySelectorAll('[data-hmp-pw-note]').forEach(n => n.remove()); if (typeof cleanup === 'function') return cleanup(); };
  const attempt = async () => {
    container.querySelectorAll('[data-hmp-pw-note]').forEach(n => n.remove());
    if (d.kind === 'hwpxdist') { note(container, MSG['hwpx-dist']); return; }
    if (d.kind === 'hwpdist') { cleanup = await openDistribution(d, mount, file, container, opts); return; }
    if (d.error) { note(container, MSG[d.error] || MSG.corrupt); return; }
    if (file.size > SIZE_LIMIT && !(STREAMS.has(d.kind) && opfsAvailable() && await diskRoom(file.size))) { note(container, MSG['too-big']); return; }
    scope?.dispose(); scope = tempScope();
    let wrong = false, blob = null;
    for (;;) {
      let pw = await askPassword({ fileName: file.name, wrong, doc: container.ownerDocument });
      if (pw == null || gone) { if (!gone) note(container, 'This file is password protected, so it cannot be shown here.', { label: 'Enter password', run: attempt }); return; }
      const st = note(container, 'Unlocking…');
      try { blob = await tryPassword(d, file, pw, p => { st.firstChild.textContent = 'Unlocking… ' + Math.round(p * 100) + '%'; }, opts?.signal, scope); }
      catch (e) { st.remove(); scope.dispose(); if (e?.name === 'AbortError') throw e; note(container, MSG[e?.code] || MSG.corrupt); return; }
      finally { pw = null; }
      st.remove();
      if (blob) break; wrong = true;
    }
    const plain = new File([blob], file.name, { type: file.type, lastModified: file.lastModified });
    container.dataset.hmpDecrypted = '1'; remember(file, plain); if (d.kind === 'hwppw') { container.dataset.hmpDecryptedFrom = 'hwp'; rememberPwSource(file); } // lets the Save As password box offer "save as HWPX with a password" (save-password.mjs)
    cleanup = await mount(plain, container, opts);
    note(container, 'Decrypted view — the original file is unchanged.').style.cssText += ';position:absolute;right:8px;bottom:8px;padding:4px 8px;font-size:12px;background:rgba(0,0,0,.75);color:#fff;border-radius:4px;pointer-events:none;z-index:2';
  };
  await attempt();
  return bye;
}

// HWP 5 distribution document: shown at once (its key travels inside the file, as in Hancom's own viewer); the password only lifts the
// editing restriction. Copy is blocked while locked when the document asks for it. A wrong password keeps it locked.
async function openDistribution(d, mount, file, container, opts) {
  let plain;
  try { plain = new File([await d.m.decryptHwpDist(file, d.c, { signal: opts?.signal })], file.name, { type: file.type, lastModified: file.lastModified }); }
  catch (e) { if (e?.name === 'AbortError') throw e; note(container, MSG[e?.code] || MSG.corrupt); return null; }
  container.dataset.hmpDistribution = '1';
  const cleanup = await mount(plain, container, opts), d0 = container.ownerDocument;
  let locked = true;
  const block = e => { if (locked && d.c.copyBlocked) e.preventDefault(); };
  for (const t of ['copy', 'cut', 'dragstart']) container.addEventListener(t, block);
  if (d.c.copyBlocked) { container.dataset.hmpCopyLocked = '1'; container.style.userSelect = 'none'; }
  // Print lock: the Print command is greyed out with a short reason and Ctrl+P answers with a note (print-job.mjs reads hmpPrintLocked).
  const menu = d0.querySelector('details.menu'), printNote = 'The author has turned printing off for this document. Enter its password to print it.';
  const greyPrint = () => { const b = d0.getElementById('file-print'); if (b && container.dataset.hmpPrintLocked) { b.disabled = true; b.title = printNote; } };
  if (d.c.printBlocked) { container.dataset.hmpPrintLocked = '1'; menu?.addEventListener('toggle', greyPrint); greyPrint(); }
  const bar = note(container, 'This is a distribution document. Enter its password to edit it.', { label: 'Enter password', run: async () => {
    let wrong = false;
    for (;;) {
      let pw = await askPassword({ fileName: file.name, wrong, doc: d0 });
      if (pw == null) return;
      let ok = false; try { ok = await d.m.checkDistPassword(d.c, pw); } finally { pw = null; }
      if (ok) break; wrong = true;
    }
    locked = false; remember(file, plain); delete container.dataset.hmpCopyLocked; delete container.dataset.hmpPrintLocked; container.style.userSelect = '';
    { const b = d0.getElementById('file-print'); if (b) b.title = ''; menu?.removeEventListener('toggle', greyPrint); }
    const info = { copyBlock: !!d.c.copyBlocked, printBlock: !!d.c.printBlocked, flags: d.c.rec.flags }; rememberDist(file, info); rememberDist(plain, info); container.dataset.hmpDist = JSON.stringify(info); // Save As keeps these by default (save-password.mjs)
    bar.firstChild.textContent = 'Editing is unlocked. In Save As you can keep it as a distribution document, or save a normal document.'; bar.querySelector('button')?.remove();
  } });
  bar.style.cssText += ';position:absolute;right:8px;bottom:8px;padding:4px 8px;font-size:12px;background:rgba(0,0,0,.75);color:#fff;border-radius:4px;z-index:2';
  bar.querySelector('button').style.cssText += ';color:#111;background:#f2f2f2;border:1px solid #888;border-radius:3px;padding:2px 8px;cursor:pointer';
  return () => { menu?.removeEventListener('toggle', greyPrint); delete container.dataset.hmpDist; delete container.dataset.hmpPrintLocked; for (const t of ['copy', 'cut', 'dragstart']) container.removeEventListener(t, block); return typeof cleanup === 'function' ? cleanup() : undefined; };
}
