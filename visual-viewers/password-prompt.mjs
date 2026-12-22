// MIT License. Copyright (c) HMP Web contributors.
// The ONE password dialog for every protected document format. A masked field with a Show toggle; Enter submits, Escape cancels.
// The typed text lives only in the returned promise: it is never stored, logged, put in a URL or kept in the page afterwards.
export const WRONG_PASSWORD = "That password doesn't look right. Try again.";
export function askPassword({ fileName = '', wrong = false, doc = document } = {}) {
  return new Promise(resolve => {
    const dlg = doc.createElement('dialog');
    dlg.setAttribute('aria-labelledby', 'hmp-pw-title'); dlg.setAttribute('aria-describedby', 'hmp-pw-msg'); dlg.dataset.hmpPassword = '1';
    Object.assign(dlg.style, { border: '1px solid #8886', borderRadius: '10px', padding: '18px 20px', maxWidth: '420px', width: '90vw', font: '14px system-ui,sans-serif', background: '#fff', color: '#111', boxShadow: '0 8px 30px rgba(0,0,0,.4)' });
    const el = (tag, props = {}, ...kids) => { const e = doc.createElement(tag); Object.assign(e, props); e.append(...kids); return e; };
    const title = el('h2', { id: 'hmp-pw-title', textContent: 'This file is password protected' }); Object.assign(title.style, { font: '600 17px system-ui,sans-serif', margin: '0 0 8px' });
    const msg = el('p', { id: 'hmp-pw-msg', textContent: fileName ? `Type the password to open "${fileName}".` : 'Type the password to open this file.' }); Object.assign(msg.style, { margin: '0 0 10px', overflowWrap: 'anywhere' });
    const err = el('p', { textContent: wrong ? WRONG_PASSWORD : '' }); err.setAttribute('role', 'alert'); Object.assign(err.style, { margin: '0 0 8px', color: '#b00020', minHeight: '1.2em' });
    const input = el('input', { type: 'password', autocomplete: 'off', spellcheck: false }); input.setAttribute('aria-label', 'Password'); input.setAttribute('autocapitalize', 'off');
    Object.assign(input.style, { flex: '1 1 auto', minWidth: '0', padding: '6px 8px', font: 'inherit', color: '#111', background: '#fff', border: '1px solid #888', borderRadius: '5px' });
    const show = el('button', { type: 'button', textContent: 'Show' }); show.setAttribute('aria-pressed', 'false');
    const row = el('div', {}, input, show); Object.assign(row.style, { display: 'flex', gap: '6px' });
    const ok = el('button', { type: 'submit', textContent: 'Open' }), cancel = el('button', { type: 'button', textContent: 'Cancel' });
    for (const b of [show, ok, cancel]) Object.assign(b.style, { padding: '6px 14px', font: 'inherit', cursor: 'pointer', color: '#111' });
    const btns = el('div', {}, cancel, ok); Object.assign(btns.style, { display: 'flex', gap: '8px', justifyContent: 'flex-end', marginTop: '14px' });
    const form = el('form', {}, title, msg, err, row, btns); form.method = 'dialog';
    dlg.append(form);
    let done = false;
    const finish = v => { if (done) return; done = true; input.value = ''; try { dlg.close(); } catch { /* already closed */ } dlg.remove(); resolve(v); };
    show.addEventListener('click', () => { const on = input.type === 'password'; input.type = on ? 'text' : 'password'; show.textContent = on ? 'Hide' : 'Show'; show.setAttribute('aria-pressed', String(on)); input.focus(); });
    form.addEventListener('submit', e => { e.preventDefault(); const v = input.value; if (v.length) finish(v); else input.focus(); });
    cancel.addEventListener('click', () => finish(null));
    dlg.addEventListener('cancel', e => { e.preventDefault(); finish(null); });
    dlg.addEventListener('close', () => finish(null));
    (doc.body || doc.documentElement).append(dlg);
    if (typeof dlg.showModal === 'function') dlg.showModal(); else dlg.setAttribute('open', '');
    input.focus();
  });
}
// Ask until the password is accepted or the user cancels. check(password) returns a result (truthy) or throws/returns null for a wrong password.
// A damaged file is reported by check() throwing an Error with code 'corrupt' (not a wrong password) and stops the loop.
export async function askUntil(check, { fileName = '', doc = document } = {}) {
  let wrong = false;
  for (;;) {
    const pw = await askPassword({ fileName, wrong, doc });
    if (pw == null) return null;
    let r = null;
    try { r = await check(pw); } finally { /* the password string is dropped with this frame */ }
    if (r) return r;
    wrong = true;
  }
}
