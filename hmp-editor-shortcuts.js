/* HMP editor shortcut sheet: one shared component for the audio editor, the media/video editor and the score editor.
 *   const keys = HmpEditorShortcuts.attach({ dialog, title: 'Media editor', groups: [ { name: 'Playback', items: [['Space', 'Play or pause'], ...] }, ... ] });
 *   keys.button(parentElement)      adds a "Shortcuts (?)" button that opens the sheet
 *   keys.open() / keys.close()      the sheet is a small modal dialog; Esc closes it (and only it, not the editor underneath)
 *   HmpEditorShortcuts.tip(button, 'S')   appends " (S)" to the tooltip and sets aria-keyshortcuts (skips a tooltip that already shows the key)
 *   HmpEditorShortcuts.typing(event)      true while the key press belongs to a text field (input, textarea, select, contenteditable)
 * The "?" key opens the sheet while the focus is inside the editor dialog and not in a text field.
 * Styling comes from hmp-editor-ui.css (class hmp-editor). Nothing here changes any other key: editors keep their own handlers. */
(() => {
  'use strict';
  if (globalThis.HmpEditorShortcuts) return;
  const TEXT_INPUTS = new Set(['text', 'number', 'search', 'email', 'url', 'tel', 'password', 'date', 'time', 'datetime-local', 'month', 'week']);
  const typing = event => {
    const t = event.target;
    if (!t || t.nodeType !== 1) return false;
    if (t.isContentEditable || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT') return true;
    return t.tagName === 'INPUT' && (TEXT_INPUTS.has((t.getAttribute('type') || 'text').toLowerCase()));
  };
  const tip = (el, keys) => {
    if (!el || !keys) return el;
    const base = el.title || el.getAttribute('aria-label') || el.textContent.trim();
    if (!base.includes('(' + keys + ')') && !base.includes(keys)) el.title = base + ' (' + keys + ')';
    el.setAttribute('aria-keyshortcuts', keys.replace(/\s*\+\s*/g, '+'));
    return el;
  };
  let sheet = null, body = null, heading = null;
  function ensureSheet() {
    if (sheet) return sheet;
    sheet = document.createElement('dialog'); sheet.className = 'hmp-editor hmp-shortcuts'; sheet.setAttribute('aria-labelledby', 'hmp-shortcuts-title');
    const head = document.createElement('div'); head.className = 'hmp-shortcuts-head';
    heading = document.createElement('h2'); heading.id = 'hmp-shortcuts-title';
    const close = document.createElement('button'); close.type = 'button'; close.textContent = 'Close'; close.title = 'Close (Esc)';
    close.onclick = () => sheet.close();
    head.append(heading, close);
    body = document.createElement('div'); body.className = 'hmp-shortcuts-body';
    const note = document.createElement('p'); note.className = 'hmp-hint'; note.textContent = 'Keys work when the focus is not in a text box. Press Esc to close this list.';
    sheet.append(head, body, note);
    sheet.addEventListener('keydown', e => { if (e.key === 'Escape') e.stopPropagation(); }); // Esc closes only the sheet
    sheet.addEventListener('click', e => { if (e.target === sheet) sheet.close(); });
    document.body.appendChild(sheet);
    return sheet;
  }
  function fill(title, groups) {
    heading.textContent = title + ' keyboard shortcuts'; body.textContent = '';
    for (const g of groups) {
      const sec = document.createElement('section'); const h = document.createElement('h3'); h.textContent = g.name; sec.append(h);
      const dl = document.createElement('dl');
      for (const [k, what] of g.items) {
        const dt = document.createElement('dt');
        for (const [i, part] of String(k).split(' / ').entries()) { if (i) dt.append(' / '); const kbd = document.createElement('kbd'); kbd.textContent = part; dt.append(kbd); }
        const dd = document.createElement('dd'); dd.textContent = what; dl.append(dt, dd);
      }
      sec.append(dl); body.append(sec);
    }
  }
  function attach({ dialog, title = 'Editor', groups = [] }) {
    const api = {
      open() { ensureSheet(); fill(title, groups); if (!sheet.open) sheet.showModal(); sheet.querySelector('button')?.focus(); },
      close() { if (sheet?.open) sheet.close(); },
      button(parent) {
        const b = document.createElement('button'); b.type = 'button'; b.className = 'hmp-btn-ghost'; b.textContent = 'Shortcuts (?)';
        b.title = 'Show all keyboard shortcuts (?)'; b.onclick = () => api.open(); parent?.append(b); return b;
      },
    };
    dialog.addEventListener('keydown', e => {
      if (e.defaultPrevented || e.isComposing || typing(e) || e.ctrlKey || e.metaKey || e.altKey || e.key !== '?') return;
      e.preventDefault(); e.stopPropagation(); api.open();
    });
    return api;
  }
  globalThis.HmpEditorShortcuts = { attach, tip, typing };
})();
