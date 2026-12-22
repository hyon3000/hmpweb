// MIT License. Copyright (c) HMP Web contributors.
// The ONE "set a password when saving" component, merged into the existing Save As dialog (no extra window), and the ONE
// switch that says which formats can be written with a password. The typed text is kept only in the field and cleared after saving.
export const OOXML = new Set('docx docm dotx dotm xlsx xlsm xltx xltm pptx pptm ppsx ppsm potx potm'.split(' '));
export const ODF = new Set('odt ott ods ots odp otp'.split(' '));
export const canEncrypt = ext => OOXML.has(ext) || ODF.has(ext) || ext === 'pdf' || ext === 'hwpx' || ext === 'hwp';
// .hwp is the odd one: its "password" is the author's distribution password (a distribution document, 배포용 문서: everybody can read it, the
// password lifts the editing lock). So for .hwp the box only appears after "Save as distribution document" is ticked, next to the copy / print locks.
const NEED = '\u0000need-password';
let hwpOpts = null; // {copyBlock, printBlock, flags}: read by value(), used by encryptBlob()
const distInfo = host => { try { return JSON.parse(host.ownerDocument.querySelector('[data-hmp-dist]')?.dataset.hmpDist || 'null'); } catch { return null; } }; // set by password/gate.mjs while an unlocked distribution document is open
// (re)builds the field inside `host` for the given file; call again whenever the format changes. Returns false when the format has no
// password writer (the host is hidden then: no box at all).
export function sync(host, { ext, decrypted = false }) {
  const ok = canEncrypt(ext); host.hidden = !ok;
  if (!ok) { clear(host); return false; }
  if (host.dataset.ready !== '1') {
    host.dataset.ready = '1';
    const d = host.ownerDocument, label = d.createElement('label'), input = d.createElement('input'), show = d.createElement('button'), hint = d.createElement('div');
    label.setAttribute('for', 'save-as-pw-input'); input.id = 'save-as-pw-input'; input.type = 'password'; input.autocomplete = 'new-password'; input.spellcheck = false; input.setAttribute('aria-describedby', 'save-as-pw-hint');
    show.type = 'button'; show.textContent = 'Show'; show.setAttribute('aria-pressed', 'false'); hint.id = 'save-as-pw-hint'; hint.setAttribute('role', 'note');
    show.addEventListener('click', () => { const on = input.type === 'password'; input.type = on ? 'text' : 'password'; show.textContent = on ? 'Hide' : 'Show'; show.setAttribute('aria-pressed', String(on)); });
    input.addEventListener('input', () => refresh(host));
    const box = (id, text) => { const l = d.createElement('label'), c = d.createElement('input'); c.type = 'checkbox'; c.id = id; l.append(c, ' ' + text); l.style.marginRight = '14px'; return [l, c]; };
    const dist = d.createElement('div'), [l1, c1] = box('save-as-dist', 'Save as distribution document (everybody can read it; a password is needed to edit it)'), [l2] = box('save-as-dist-copy', 'Block copying'), [l3] = box('save-as-dist-print', 'Block printing');
    dist.id = 'save-as-dist-box'; l1.style.display = 'block'; dist.style.marginTop = '6px'; dist.append(l1, l2, l3);
    c1.addEventListener('change', () => { host.dataset.hwpAsked = '1'; refresh(host); });
    host.append(label, ' ', input, ' ', show, hint, dist);
  }
  const isHwp = ext === 'hwp'; host.dataset.ext = ext; host.querySelector('#save-as-dist-box').hidden = !isHwp;
  if (isHwp) {
    const info = distInfo(host), key = JSON.stringify(info);
    if (host.dataset.hwpInit !== key) { // first time for this document (or after a save): an unlocked distribution document keeps its protection and its locks
      host.dataset.hwpInit = key; host.dataset.hwpAsked = '';
      host.querySelector('#save-as-dist').checked = !!info; host.querySelector('#save-as-dist-copy').checked = info ? !!info.copyBlock : true; host.querySelector('#save-as-dist-print').checked = info ? !!info.printBlock : true;
    }
  }
  host.dataset.decrypted = decrypted ? '1' : '';
  host.querySelector('label[for=save-as-pw-input]').textContent = isHwp ? 'Distribution password (required)' : decrypted ? 'Password for the saved file (leave empty to save without a password)' : 'Password (optional)';
  refresh(host); return true;
}
function refresh(host) {
  if (host.dataset.ext === 'hwp') {
    const on = host.querySelector('#save-as-dist').checked, has = host.querySelector('#save-as-pw-input').value.length > 0;
    for (const e of host.querySelectorAll('label[for=save-as-pw-input], #save-as-pw-input, #save-as-pw-input ~ button')) e.hidden = !on;
    host.querySelector('#save-as-dist-copy').parentNode.hidden = host.querySelector('#save-as-dist-print').parentNode.hidden = !on;
    host.querySelector('#save-as-pw-hint').textContent = !on ? 'The saved file will be a normal HWP document.' : has ? 'Anybody can read the saved file. This password is needed to edit it.' : 'Type a password to save as a distribution document.';
    return;
  }
  for (const e of host.querySelectorAll('label[for=save-as-pw-input], #save-as-pw-input, #save-as-pw-input ~ button')) e.hidden = false;
  const has = host.querySelector('#save-as-pw-input').value.length > 0, dec = host.dataset.decrypted === '1';
  host.querySelector('#save-as-pw-hint').textContent = has ? 'The saved file will need this password to open.' : dec ? 'The saved file will have no password.' : 'The saved file will not have a password.';
}
export function value(host) {
  if (host.hidden) return '';
  if (host.dataset.ext !== 'hwp') return host.querySelector('#save-as-pw-input')?.value || '';
  if (!host.querySelector('#save-as-dist').checked) { hwpOpts = null; return ''; }
  const info = distInfo(host), v = host.querySelector('#save-as-pw-input').value;
  hwpOpts = { copyBlock: host.querySelector('#save-as-dist-copy').checked, printBlock: host.querySelector('#save-as-dist-print').checked, flags: info?.flags };
  return v || NEED; // an empty password must never silently save a normal document: encryptBlob() answers with a friendly message
}
export function clear(host) { const i = host.querySelector('#save-as-pw-input'); host.dataset.hwpInit = ''; hwpOpts = null; if (i) { i.value = ''; refresh(host); } }
// Encrypts a finished plain file; returns a Blob.
export async function encryptBlob(blob, ext, pw, { onProgress } = {}) {
  if (ext === 'hwp') {
    if (pw === NEED || !pw) throw Object.assign(new Error('Type a password for the distribution document first, or untick "Save as distribution document".'), { hmpFriendly: true });
    const o = hwpOpts || { copyBlock: true, printBlock: true };
    try { return await (await import('./hwp-dist.mjs?v=7e40106d')).buildHwpDist(blob, { password: pw, copyBlock: o.copyBlock, printBlock: o.printBlock, baseFlags: o.flags }); }
    catch (e) { if (e?.name === 'AbortError') throw e; throw Object.assign(new Error('This document could not be saved as a distribution document.'), { hmpFriendly: true }); }
  }
  if (OOXML.has(ext)) return (await import('./ooxml-write.mjs?v=243e0d6c')).encryptOoxml(blob, pw, { onProgress });
  if (ODF.has(ext)) return (await import('./odf.mjs?v=20f90165')).encryptOdf(blob, pw, { onProgress });
  if (ext === 'hwpx') return (await import('./odf.mjs?v=20f90165')).encryptHwpx(blob, pw, { onProgress });
  if (ext === 'pdf') return (await import('./pdf-encrypt.mjs?v=2a4808be')).encryptPdf(blob, pw, { onProgress });
  throw new Error('no writer');
}
