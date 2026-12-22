// MIT License. Copyright (c) HMP Web contributors.
// The ONE "set a password when saving" component, merged into the existing Save As dialog (no extra window), and the ONE
// switch that says which formats can be written with a password. The typed text is kept only in the field and cleared after saving.
export const OOXML = new Set('docx docm dotx dotm xlsx xlsm xltx xltm pptx pptm ppsx ppsm potx potm'.split(' '));
export const ODF = new Set('odt ott ods ots odp otp'.split(' '));
export const canEncrypt = ext => OOXML.has(ext) || ODF.has(ext) || ext === 'pdf' || ext === 'hwpx';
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
    host.append(label, ' ', input, ' ', show, hint);
  }
  host.dataset.decrypted = decrypted ? '1' : '';
  host.querySelector('label').textContent = decrypted ? 'Password for the saved file (leave empty to save without a password)' : 'Password (optional)';
  refresh(host); return true;
}
function refresh(host) {
  const has = host.querySelector('input').value.length > 0, dec = host.dataset.decrypted === '1';
  host.querySelector('#save-as-pw-hint').textContent = has ? 'The saved file will need this password to open.' : dec ? 'The saved file will have no password.' : 'The saved file will not have a password.';
}
export const value = host => (host.hidden ? '' : host.querySelector('input')?.value || '');
export function clear(host) { const i = host.querySelector('input'); if (i) { i.value = ''; refresh(host); } }
// Encrypts a finished plain file; returns a Blob.
export async function encryptBlob(blob, ext, pw, { onProgress } = {}) {
  if (OOXML.has(ext)) return (await import('./ooxml-write.mjs?v=1')).encryptOoxml(blob, pw, { onProgress });
  if (ODF.has(ext)) return (await import('./odf.mjs?v=1')).encryptOdf(blob, pw, { onProgress });
  if (ext === 'hwpx') return (await import('./odf.mjs?v=1')).encryptHwpx(blob, pw, { onProgress });
  if (ext === 'pdf') return (await import('./pdf-encrypt.mjs?v=1')).encryptPdf(blob, pw, { onProgress });
  throw new Error('no writer');
}
