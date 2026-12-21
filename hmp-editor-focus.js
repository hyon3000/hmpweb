/* One play button at a time: while an editor with its own transport is open (score, audio, media), the main bottom bar is hidden
   and a slim "Back to player" bar takes its place. The flag lives in <html data-hmp-editor="score|audio|media"> and is recomputed from the
   dialogs' real `open` state, so it can never stay set after an editor closes, is removed, or the page is restored. API: hmpEditorFocus.enter(key[, dialog]) / .leave(key). MIT. */
(() => {
  'use strict';
  const H = document.documentElement, IDS = { score: 'dlg-score-editor', audio: 'dlg-audio-editor', media: 'dlg-media-editor' }, SEEN = new Set();
  let owner = '', bar = null, timer = 0, note = 0;
  const el = k => typeof IDS[k] === 'object' ? IDS[k] : document.getElementById(IDS[k]);
  const live = k => { const d = el(k); return !!(d && d.isConnected && d.open); };
  function ui() {
    if (bar) return bar;
    const s = document.createElement('style');
    s.textContent = 'html[data-hmp-editor] body>footer,html[data-hmp-editor] body footer:not(.ed-panel-head){display:none!important}' +
      'html[data-hmp-editor] dialog[open][id$="-editor"]{bottom:40px!important;height:auto!important;max-height:none!important}' +
      '#hmp-editor-bar{position:fixed;left:0;right:0;bottom:0;height:40px;z-index:90;box-sizing:border-box;display:none;align-items:center;gap:10px;padding:0 8px;background:#1b1d22;border-top:1px solid #667;color:#ddd;font:13px system-ui,sans-serif}' +
      'html[data-hmp-editor] #hmp-editor-bar{display:flex}#hmp-editor-bar button{font:inherit;padding:4px 12px;min-height:30px;background:#3a4150;color:#fff;border:1px solid #778;border-radius:3px;cursor:pointer}#hmp-editor-bar span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}';
    document.head.append(s);
    bar = document.createElement('div'); bar.id = 'hmp-editor-bar'; bar.setAttribute('role', 'region'); bar.setAttribute('aria-label', 'Editor');
    bar.innerHTML = '<button type="button" aria-label="Close the editor and go back to the player" title="Close the editor and go back to the player (Esc)">← Back to player</button><span role="status"></span>';
    bar.firstChild.onclick = () => { const k = owner; if (k && globalThis.hmpTools) globalThis.hmpTools.close(IDS[k] ? IDS[k].slice(4) : k).catch(() => {}); else if (k) el(k)?.close?.(); };
    document.body.append(bar); return bar;
  }
  const say = t => { ui().lastChild.textContent = t; clearTimeout(note); note = setTimeout(() => { if (bar) bar.lastChild.textContent = ''; }, 7000); };
  function sync() {
    const open = Object.keys(IDS).filter(live);
    if (!open.length) { owner = ''; delete H.dataset.hmpEditor; clearInterval(timer); timer = 0; return; }
    if (!open.includes(owner)) owner = open[open.length - 1];
    ui(); H.dataset.hmpEditor = owner;
    if (!timer) timer = setInterval(sync, 1000); // safety net: catches a dialog that was removed without an `open` change
  }
  function watch(k) {
    const d = el(k); if (!d || SEEN.has(d)) return;
    SEEN.add(d);
    let was = d.open;
    new MutationObserver(() => {
      if (d.open && !was) { // just opened: one play button only; the main player pauses (it is never resumed automatically)
        try { const b = globalThis.hmpMidiBridge; if (b?.position().playing) { b.pause(); ui(); say('The main player was paused. Use the editor’s Play button.'); } } catch { /* ignore */ }
      }
      was = d.open; sync();
    }).observe(d, { attributes: true, attributeFilter: ['open'] });
    if (d.open) sync();
  }
  const scan = () => { for (const k in IDS) watch(k); };
  globalThis.hmpEditorFocus = {
    enter(k, d) { if (d && !IDS[k]) IDS[k] = d; watch(k); sync(); },
    leave(k) { const d = el(k); if (d && d.open && d.isConnected) return; sync(); },
    owner: () => owner,
  };
  scan(); addEventListener('load', scan); addEventListener('pageshow', sync);
})();
