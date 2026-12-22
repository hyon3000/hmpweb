// Keyboard behaviour shared by every dialog of the score editor (no dependencies, tiny). MIT.
//  - Tab / Shift+Tab cycle inside the dialog (the browser would otherwise leave it for the page behind)
//  - Enter in a box, list or slider = the main button (OK / Done / Close); Esc = cancel is the dialog's own 'cancel' event
//  - the keys never reach the staff behind, so letter keys do not enter notes while a dialog is open
//  - shut(d) closes it and puts the focus back on the staff (not on the toolbar button that opened it)
const FOCUSABLE = 'button,input,select,textarea,summary,[tabindex]';
const visible = x => !x.disabled && x.tabIndex >= 0 && x.type !== 'hidden' && x.getClientRects().length > 0 && !x.closest('[hidden]');
export function dialogKeys(d, { ok = null, canvas = null } = {}) {
  d._cv = canvas || d.parentElement?.querySelector?.('canvas') || document.querySelector('#dlg-score-editor canvas');
  d.addEventListener('keydown', e => {
    e.stopPropagation();
    if (e.key === 'Tab' && !e.ctrlKey && !e.altKey && !e.metaKey) {
      const f = [...d.querySelectorAll(FOCUSABLE)].filter(visible); if (!f.length) return;
      const i = f.indexOf(document.activeElement);
      if (e.shiftKey ? i <= 0 : i === f.length - 1) { e.preventDefault(); f[e.shiftKey ? f.length - 1 : 0].focus(); }
    } else if (ok && e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey && !e.isComposing && /^(INPUT|SELECT)$/.test(e.target.tagName) && !/^(button|file)$/.test(e.target.type)) { e.preventDefault(); ok.click(); }
  });
}
export function shut(d) {
  const cv = d._cv; try { d.close(); } catch { /* already closed */ } d.remove();
  const c = cv?.isConnected ? cv : document.querySelector('#dlg-score-editor canvas'); c?.focus();
}
