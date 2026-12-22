/* First-run experience for HMP Web: friendly drop zone with example chips, a one-time welcome card,
   a shared empty state for the editors (HmpEmptyState), the "?" shortcut sheet and "Report a problem".
   Privacy: the report never contains file names, paths or contents - only the user's own text, the app
   version, the browser string and the file EXTENSION plus a size class. Nothing is sent automatically. */
(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const store = { get(k) { try { return localStorage.getItem(k); } catch { return null; } }, set(k, v) { try { localStorage.setItem(k, v); } catch { /* private mode: card may show again, that is fine */ } } };
  const WELCOME_KEY = 'hmp-welcome-dismissed';

  // ---- example kinds shown as chips (accept lists are only a filter in the system dialog; "All files" stays available there)
  const KINDS = [
    ['Music', '.mid,.midi,.kar,.mp3,.wav,.flac,.ogg,.oga,.opus,.m4a,.aac,.aif,.aiff,.wma'],
    ['Video', '.mp4,.m4v,.mkv,.webm,.mov,.avi,.wmv,.mpg,.mpeg,.ogv'],
    ['Documents', '.pdf,.doc,.docx,.odt,.rtf,.txt,.xls,.xlsx,.ods,.csv,.ppt,.pptx'],
    ['E-books', '.epub,.mobi,.azw3,.fb2,.cbz,.cbr,.cbt'],
    ['Scores', '.mid,.midi,.mxl,.musicxml,.hmpscore,.nwc,.nwctxt,.mscx,.mscz,.gp,.gp3,.gp4,.gp5,.gpx'],
    ['Code', '.js,.mjs,.ts,.py,.json,.html,.css,.c,.cpp,.h,.rs,.java,.go,.sh,.md,.xml,.yaml,.yml'],
  ];

  // Open the system file dialog filtered to `accept`; calls onFiles(array) when the user chose something.
  function pickFiles(accept, onFiles) {
    const input = document.createElement('input');
    input.type = 'file'; input.multiple = true; if (accept) input.accept = accept;
    input.addEventListener('change', () => { const f = [...input.files]; if (f.length) onFiles(f); });
    input.click();
  }
  // Hand files to the main player exactly like the Open button does.
  function openInPlayer(files) {
    const midi = $('midi'); if (!midi || !files.length) return;
    const dt = new DataTransfer(); for (const f of files) dt.items.add(f);
    midi.files = dt.files; midi.dispatchEvent(new Event('change', { bubbles: true }));
  }

  // ---- shared empty state: one hint line + a drop zone (same look in every editor)
  // opts: hint, accept, onFiles(files), onOpen() (overrides the file dialog), label, main (let the page-wide drop handler take drops)
  const HmpEmptyState = {
    make(opts) {
      const box = document.createElement('div'); box.className = 'hmp-empty';
      if (opts.hint) { const p = document.createElement('p'); p.className = 'hmp-empty-hint'; p.textContent = opts.hint; box.append(p); }
      const zone = document.createElement('button'); zone.type = 'button'; zone.className = 'hmp-dropzone';
      zone.innerHTML = '<b></b><small></small>';
      zone.firstChild.textContent = opts.label || 'Drop a file here or click to open';
      if (opts.sub) zone.lastChild.textContent = opts.sub; else zone.lastChild.remove();
      zone.addEventListener('click', () => { if (opts.onOpen) opts.onOpen(); else pickFiles(opts.accept, opts.onFiles || (() => {})); });
      if (!opts.main && opts.onFiles) {
        zone.addEventListener('dragover', e => { if ([...(e.dataTransfer?.types || [])].includes('Files')) { e.preventDefault(); e.stopPropagation(); zone.classList.add('hmp-over'); } });
        zone.addEventListener('dragleave', () => zone.classList.remove('hmp-over'));
        zone.addEventListener('drop', e => { zone.classList.remove('hmp-over'); const f = [...(e.dataTransfer?.files || [])]; if (!f.length) return; e.preventDefault(); e.stopPropagation(); opts.onFiles(f); });
      }
      box.append(zone);
      return box;
    },
  };
  globalThis.HmpEmptyState = HmpEmptyState;

  // ---- what the app knows about the current file: extension and size class only, never the name
  let current = null;
  const sizeClass = n => n < 1048576 ? 'under 1 MB' : n < 10485760 ? '1–10 MB' : n < 104857600 ? '10–100 MB' : n < 1073741824 ? '100 MB–1 GB' : 'over 1 GB';
  const extOf = name => { const m = /\.([A-Za-z0-9]{1,8})$/.exec(String(name || '')); return m ? '.' + m[1].toLowerCase() : 'no extension'; };
  function noteFile(file) {
    if (!file) return;
    current = { ext: extOf(file.name), size: sizeClass(+file.size || 0) };
    dismissWelcome(); // a file is open: the welcome is no longer needed
  }

  // ---- welcome card (once)
  function dismissWelcome() { store.set(WELCOME_KEY, '1'); const w = $('hmp-welcome'); if (w) w.hidden = true; }
  function buildWelcome(stage) {
    if (store.get(WELCOME_KEY) === '1' || $('hmp-welcome')) return;
    const w = document.createElement('aside'); w.id = 'hmp-welcome'; w.setAttribute('aria-label', 'Welcome');
    w.innerHTML = '<h3>Welcome to HMP</h3><ol><li>Drop a file here, or press Open. Huge files are fine.</li><li>Press Space to play or pause. The Play menu lists the other keys.</li><li>Try the File menu’s Tools for editing and recording.</li></ol><button type="button" id="hmp-welcome-ok">Got it</button>';
    w.querySelector('button').addEventListener('click', dismissWelcome);
    stage.append(w);
  }

  // ---- first-run drop zone on the empty player
  function buildFirstRun(stage) {
    if ($('hmp-first-run')) return;
    const wrap = document.createElement('div'); wrap.id = 'hmp-first-run';
    const zone = HmpEmptyState.make({ main: true, label: 'Drop a file here or click to open', sub: 'Music, video, documents, e-books, scores, code…', onOpen: () => $('midi')?.click() });
    zone.style.margin = '0'; zone.style.padding = '0';
    const chips = document.createElement('div'); chips.className = 'hmp-chips'; chips.setAttribute('aria-label', 'Open a kind of file');
    for (const [label, accept] of KINDS) {
      const b = document.createElement('button'); b.type = 'button'; b.className = 'hmp-chip'; b.textContent = label; b.dataset.accept = accept;
      b.title = 'Choose a ' + label.toLowerCase() + ' file to open';
      b.addEventListener('click', () => pickFiles(accept, openInPlayer));
      chips.append(b);
    }
    const hint = document.createElement('p'); hint.className = 'hmp-keyhint'; hint.innerHTML = 'Press <kbd>?</kbd> for keyboard shortcuts';
    wrap.append(zone, chips, hint);
    const note = $('start-note'); stage.insertBefore(wrap, note || null);
  }

  // ---- "?" shortcut sheet: only keys that the app really handles
  const SHORTCUTS = [
    ['Playback', [['Space', 'Play or pause'], ['P / A', 'Play / pause'], ['S or Esc', 'Stop'], ['R', 'Replay from the start'], ['← / →', 'Skip back / forward'], ['↑ / ↓', 'Volume up / down']]],
    ['Same keys on the number row', [['1 2 3 4', 'Play, pause, stop, replay'], ['5 / 6', 'Volume up / down'], ['7 / 8', 'Skip forward / back']]],
    ['Tuning', [['9 / 0', 'Pitch up / down'], ['- / =', 'Speed up / down']]],
    ['Windows', [['Ctrl+O', 'Open a file'], ['Ctrl+P', 'Print the open document'], ['G', 'Graphic settings'], ['I', 'Load a background image'], ['?', 'Show or hide this list']]],
  ];
  function openSheet() {
    let d = $('hmp-help-sheet');
    if (!d) {
      d = document.createElement('dialog'); d.id = 'hmp-help-sheet'; d.className = 'hmp-sheet'; d.setAttribute('aria-labelledby', 'hmp-help-title');
      const rows = SHORTCUTS.map(([h, list]) => '<h4>' + h + '</h4><table>' + list.map(([k, t]) => '<tr><td><kbd>' + k + '</kbd></td><td>' + t + '</td></tr>').join('') + '</table>').join('');
      d.innerHTML = '<div class="caption"><span id="hmp-help-title">Keyboard shortcuts</span><button type="button" data-close aria-label="Close">×</button></div><div class="dialogbody">' + rows + '<p class="hmp-keyhint">Editors list their own shortcuts inside their windows.</p></div>';
      d.querySelector('[data-close]').addEventListener('click', () => d.close());
      document.body.append(d);
    }
    if (!d.open) d.showModal();
  }
  document.addEventListener('keydown', e => {
    if (e.key !== '?' || e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
    const t = e.target;
    if (/INPUT|SELECT|TEXTAREA/.test(t?.tagName || '') || t?.isContentEditable) return;
    const sheet = $('hmp-help-sheet');
    if (sheet?.open) { e.preventDefault(); sheet.close(); return; }
    if (document.querySelector('dialog[open]:not(#playlist):not(.hmp-offline-banner)')) return; // editors and dialogs own their keys
    e.preventDefault(); openSheet();
  });

  // ---- Report a problem
  const appVersion = () => (/\bv\d+\b/.exec(document.querySelector('.titlebar')?.textContent || '') || ['unknown'])[0];
  function buildReport(text) {
    const user = String(text || '').trim().slice(0, 1500);
    const first = user.split(/\r?\n/)[0].slice(0, 70);
    const title = 'Problem report' + (first ? ': ' + first : '');
    const file = current ? current.ext + ', ' + current.size : 'none open';
    const body = (user || '(no description)') + '\n\n---\nApp version: ' + appVersion() + '\nBrowser: ' + navigator.userAgent + '\nFile: ' + file;
    const url = 'https://github.com/hyon3000/hmpweb/issues/new?' + new URLSearchParams({ title, body }).toString();
    return { title, body, url, user };
  }
  function openReport() {
    let d = $('hmp-report');
    if (!d) {
      d = document.createElement('dialog'); d.id = 'hmp-report'; d.className = 'hmp-report';
      d.innerHTML = '<div class="caption"><span>Report a problem</span><button type="button" data-close aria-label="Close">×</button></div><div class="dialogbody"><p><label for="hmp-report-text">What happened?</label></p><textarea id="hmp-report-text" maxlength="1500" placeholder="For example: I opened a video and the sound stopped after a minute."></textarea><p class="hmp-keyhint">This is exactly what will be put into the report. Nothing is sent from here: the button opens GitHub in a new tab, where you can read it again and decide whether to submit. File names and file contents are never included.</p><pre id="hmp-report-preview" aria-live="polite"></pre><div class="hmp-actions"><button type="button" id="hmp-report-cancel">Cancel</button><button type="button" id="hmp-report-go" disabled>Open report</button></div></div>';
      document.body.append(d);
      const ta = d.querySelector('textarea'), pre = d.querySelector('pre'), go = d.querySelector('#hmp-report-go');
      const sync = () => { const r = buildReport(ta.value); pre.textContent = 'Title: ' + r.title + '\n\n' + r.body; go.disabled = !r.user; };
      ta.addEventListener('input', sync); d._sync = sync;
      d.querySelector('[data-close]').addEventListener('click', () => d.close());
      d.querySelector('#hmp-report-cancel').addEventListener('click', () => d.close());
      go.addEventListener('click', () => { const r = buildReport(ta.value); if (!r.user) return; window.open(r.url, '_blank', 'noopener'); d.close(); });
    }
    d._sync(); if (!d.open) d.showModal(); d.querySelector('textarea').focus();
  }
  function hookMenu() {
    const closeMenu = el => { const m = el.closest('details'); if (m) m.open = false; };
    $('hmp-help-keys')?.addEventListener('click', e => { closeMenu(e.currentTarget); openSheet(); });
    $('hmp-help-report')?.addEventListener('click', e => { closeMenu(e.currentTarget); openReport(); });
  }

  function init() {
    const stage = $('stage');
    if (stage) { buildFirstRun(stage); buildWelcome(stage); }
    hookMenu();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
  globalThis.hmpFirstRun = { noteFile, openReport, openSheet, buildReport, dismissWelcome, KINDS };
})();
