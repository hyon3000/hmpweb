/* HMP editors: the one inline-SVG icon set for toolbar buttons (audio editor, long audio editor, media editor).
 * Icons are 18 px, drawn with currentColor and aria-hidden, so they follow the button colour and are never read twice.
 * Look: hmp-editor-ui.css (.hmp-ico, .hmp-has-ico). At 450 px wide and above the button keeps its text next to the icon;
 * below that only the icon shows and the title (tooltip) and aria-label carry the name.
 *   HmpEditorIcons.svg(name)                      -> '<svg ...>' string
 *   HmpEditorIcons.apply(button, name, opts)      -> icon + text span; name may be a function(text) -> icon name (for Play/Pause buttons)
 *        opts.iconOnly: never show the text (for + / - zoom buttons), opts.label: accessible name when the button had no text
 *   HmpEditorIcons.applyLabel(label, name)        -> same for a <label> that wraps a checkbox (Snap)
 *   HmpEditorIcons.applyAll(root, { buttonId: name, ... })
 */
(() => {
  'use strict';
  const P = {
    play: '<path d="M7 4.5v15l12-7.5z"/>',
    pause: '<path d="M8 5v14M16 5v14"/>',
    stop: '<rect x="6" y="6" width="12" height="12" rx="1.5"/>',
    undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>',
    redo: '<path d="m15 14 5-5-5-5"/><path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13"/>',
    cut: '<circle cx="6" cy="6" r="2.6"/><circle cx="6" cy="18" r="2.6"/><path d="M8 7.5 20 18M8 16.5 20 6"/>',
    copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h8"/>',
    paste: '<rect x="5" y="5" width="14" height="16" rx="2"/><path d="M9 5V3.5h6V5M9 11h6M9 15h6"/>',
    delete: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
    split: '<path d="M12 3v18"/><path d="M7 7 3 12l4 5M17 7l4 5-4 5"/>',
    snap: '<path d="M6 4v8a6 6 0 0 0 12 0V4"/><path d="M6 8h4M14 8h4"/>',
    zoomIn: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m20 20-4.9-4.9M10.5 7.5v6M7.5 10.5h6"/>',
    zoomOut: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m20 20-4.9-4.9M7.5 10.5h6"/>',
    fit: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/><path d="M9 12h6"/>',
    save: '<path d="M5 4h11l3 3v13H5z"/><path d="M8 4v5h7V4M8 20v-6h8v6"/>',
    marker: '<path d="M6 21V4h11l-2.5 4L17 12H6"/>',
    duplicate: '<rect x="3" y="7" width="10" height="13" rx="2"/><rect x="11" y="4" width="10" height="13" rx="2"/>',
  };
  const svg = name => '<svg class="hmp-ico" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false">' + (P[name] || P.marker) + '</svg>';
  const pickName = (name, text) => typeof name === 'function' ? name(text) : name;
  function build(btn, name, opts, text) {
    const holder = document.createElement('span'); holder.innerHTML = svg(pickName(name, text));
    btn.textContent = '';
    btn.append(holder.firstChild);
    if (text) { const t = document.createElement('span'); t.className = 'hmp-ico-text'; t.textContent = text; btn.append(t); }
  }
  function apply(btn, name, opts = {}) {
    if (!btn || btn.dataset.hmpIco) return btn;
    btn.dataset.hmpIco = '1'; btn.classList.add('hmp-has-ico'); if (opts.iconOnly) btn.classList.add('hmp-ico-only');
    const text = opts.iconOnly ? '' : btn.textContent.trim();
    const label = opts.label || btn.getAttribute('aria-label') || btn.textContent.trim() || btn.title;
    if (!btn.getAttribute('aria-label') && label) btn.setAttribute('aria-label', opts.label || label);
    if (!btn.title && label) btn.title = label; // below 450 px only the icon shows: the tooltip must exist
    build(btn, name, opts, text);
    // code elsewhere sets button.textContent (Play / Pause): put the icon back around the new text
    new MutationObserver(() => {
      const first = btn.firstElementChild; if (first && first.classList.contains('hmp-ico')) return;
      const t = opts.iconOnly ? '' : btn.textContent.trim(); build(btn, name, opts, t);
    }).observe(btn, { childList: true });
    return btn;
  }
  function applyLabel(label, name) {
    if (!label || label.dataset.hmpIco) return label;
    label.dataset.hmpIco = '1'; label.classList.add('hmp-has-ico-label');
    const holder = document.createElement('span'); holder.innerHTML = svg(name);
    const nodes = [...label.childNodes].filter(n => n.nodeType === 3 && n.textContent.trim());
    for (const n of nodes) { const t = document.createElement('span'); t.className = 'hmp-ico-text'; t.textContent = n.textContent; n.replaceWith(t); }
    label.prepend(holder.firstChild);
    return label;
  }
  function applyAll(root, map) { for (const [id, name] of Object.entries(map)) { const el = root.querySelector('#' + id); if (el) (el.tagName === 'LABEL' ? applyLabel : apply)(el, name); } }
  globalThis.HmpEditorIcons = { names: Object.keys(P), svg, apply, applyLabel, applyAll };
})();
