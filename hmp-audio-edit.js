/* promotion safety: a page that does not list hmp-editor-shortcuts.js yet gets it too */
if(typeof document!=='undefined'&&document.readyState==='loading'&&!globalThis.HmpEditorShortcuts)document.write('<script src="hmp-editor-shortcuts.js?v=d1f48738"><\/script>');
/* promotion safety: a page that does not list hmp-wav-header.js yet (older index.html) still gets it while the parser is running */
if(typeof document!=='undefined'&&document.readyState==='loading'&&!globalThis.HmpWavHeader)document.write('<script src="hmp-wav-header.js?v=5a8dee67"><\/script>');
if(typeof document!=='undefined'&&document.readyState==='loading'&&!globalThis.HmpEditorIcons)document.write('<script src="hmp-editor-icons.js?v=23f80476"><\/script>');
/* HMP audio editor panel (GoldWave/Audacity-style). Tools > Audio editor, and "Edit audio..." on a clip in the media editor.
 * All DSP lives in hmp-audio-dsp.js and runs in hmp-audio-edit-worker.js. Public API: hmpAudioEdit.open({channels, sampleRate, name, onApply}). */
(() => {
  'use strict';
  const D = globalThis.HmpAudioDsp; if (!D) return;
  const MAX_SAMPLES = 130e6, HISTORY_BYTES = 400e6, PEAK = 256;
  if (!document.querySelector('link[href^="hmp-editor-ui.css"]')) { const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = 'hmp-editor-ui.css?v=517adaa4'; document.head.appendChild(l); } // shared tokens/buttons/focus (older pages do not list it)
  const css = document.createElement('style');
  css.textContent = `#dlg-audio-editor{padding:0;border:1px solid var(--hmp-edge);background:var(--hmp-bg);color:var(--hmp-text);font:var(--hmp-font);width:min(1100px,96vw);height:min(92vh,900px);max-width:none}
#dlg-audio-editor[open]{display:flex;flex-direction:column;position:fixed;inset:32px 0 70px;margin:0;width:100%;height:auto;max-width:none;max-height:none;border-radius:0;border-width:1px 0;z-index:85;overflow:hidden}
#dlg-audio-editor .ae-head,#dlg-audio-editor .ae-bar{display:flex;flex-wrap:wrap;gap:6px;align-items:center;padding:6px 8px;background:var(--hmp-surface)}
#dlg-audio-editor h2{margin:0 auto 0 0;font-size:16px}#dlg-audio-editor .ae-head #ae-meter{flex:none}
#dlg-audio-editor .ae-main{flex:1;min-height:0;overflow:auto;padding:6px 8px;display:flex;flex-direction:column;gap:6px}
#dlg-audio-editor [hidden]{display:none!important}
#dlg-audio-editor canvas{position:static;inset:auto;flex:none;width:100%;height:clamp(150px,30vh,260px);background:var(--hmp-surface-sunken);display:block;touch-action:none;outline:none}
#dlg-audio-editor .ae-plot{display:flex;flex:none}#dlg-audio-editor .ae-plot #ae-axis{width:46px;flex:none;cursor:ns-resize;height:clamp(150px,30vh,260px)}#dlg-audio-editor .ae-plot #ae-canvas{flex:1;min-width:0;width:auto}
#dlg-audio-editor canvas:focus-visible{outline:2px solid var(--hmp-accent);outline-offset:-2px}
#dlg-audio-editor details{background:var(--hmp-surface);border-radius:var(--hmp-radius);padding:4px 10px}
#dlg-audio-editor summary{cursor:pointer;font-weight:600}
#dlg-audio-editor .ae-params{display:grid;grid-template-columns:repeat(auto-fill,minmax(250px,1fr));gap:4px 12px;margin:6px 0}
#dlg-audio-editor .ae-params label{display:flex;gap:6px;align-items:center;font-size:13px}
#dlg-audio-editor .ae-params input[type=range]{flex:1;min-width:60px}
#dlg-audio-editor .ae-params input[type=number]{width:72px}
#dlg-audio-editor .ae-dim{color:var(--hmp-text-dim);font-size:12px}
#dlg-audio-editor .ae-status{padding:3px 8px;background:var(--hmp-surface-sunken);font-size:13px;min-height:18px}
#dlg-audio-editor progress{width:120px}
#dlg-audio-editor pre{margin:4px 0;font-size:12px;white-space:pre-wrap}
#dlg-audio-editor #ae-meter:not(.on){visibility:hidden}
#dlg-audio-editor .ae-head{align-items:center}#dlg-audio-editor .ae-head-actions{display:flex;gap:var(--hmp-gap);align-items:center}
#dlg-audio-editor .ae-bar.hmp-toolbar{padding:6px 10px}
#dlg-audio-editor .ae-more{position:relative;background:none;padding:0}#dlg-audio-editor .ae-more>summary{list-style:none;display:inline-flex;align-items:center;min-height:var(--hmp-control-h);padding:4px 12px;border:1px solid var(--hmp-edge);border-radius:var(--hmp-radius);background:var(--hmp-surface-2);cursor:pointer;font-weight:400}
#dlg-audio-editor .ae-more>summary::-webkit-details-marker{display:none}#dlg-audio-editor .ae-more>summary::after{content:' \\25be'}
#dlg-audio-editor .ae-pop{position:absolute;z-index:20;top:calc(100% + 4px);left:0;display:flex;flex-wrap:wrap;gap:var(--hmp-gap);align-items:center;width:max-content;max-width:min(520px,92vw);padding:8px;background:var(--hmp-surface);border:1px solid var(--hmp-edge);border-radius:var(--hmp-radius);box-shadow:0 8px 24px #000a}
#dlg-audio-editor .ae-side:not(.ol-side){flex:none;max-height:45vh;overflow:auto;padding:6px 8px}#dlg-audio-editor .ae-side select{max-width:100%;box-sizing:border-box}#dlg-audio-editor .ol-side .ae-side-in,#dlg-audio-editor .ae-side details.ae-fx-d{margin:0}#dlg-audio-editor .ae-side .ae-params{grid-template-columns:minmax(0,1fr)}
#dlg-audio-editor .ae-help-d{background:none;padding:0}#dlg-audio-editor .ae-help-d>summary{font-weight:400;color:var(--hmp-text-dim);font-size:12px}
@media (max-width:600px){#dlg-audio-editor .ae-head{flex-wrap:wrap}#dlg-audio-editor .ae-head-actions{display:contents}#dlg-audio-editor h2{order:1}#dlg-audio-editor #ae-close{order:2}#dlg-audio-editor #ae-save,#dlg-audio-editor #ae-apply-clip{order:3;flex:1 1 40%}
#dlg-audio-editor #ae-meter:not(.on){display:none}#dlg-audio-editor .ae-pop{position:static;box-shadow:none;margin-top:6px;max-width:none}#dlg-audio-editor .ae-more{flex:1 1 100%}}`;
  document.head.appendChild(css);

  const dlg = document.createElement('dialog'); dlg.id = 'dlg-audio-editor'; dlg.className = 'hmp-editor'; dlg.setAttribute('aria-labelledby', 'ae-title');
  dlg.innerHTML = `<div class="ae-head"><h2 id="ae-title">Audio editor</h2>
<canvas id="ae-meter" width="240" height="30" style="width:200px;height:28px;display:inline-block" title="Live spectrum while playing" aria-hidden="true"></canvas>
<div class="ae-head-actions"><button id="ae-apply-clip" hidden>Use in video editor</button><button id="ae-save" class="hmp-btn-primary" disabled title="Save the sound as a WAV file. Bit depth and dithering are under Save options, further down.">Save as WAV…</button><button id="ae-close" class="hmp-btn-ghost" title="Close the audio editor (Esc)">Close</button></div></div>
<div class="ae-bar hmp-toolbar" role="toolbar" aria-label="Playback and editing">
<div class="hmp-group"><button id="ae-open" title="Open a sound or video file to edit">Open audio file…</button><input id="ae-file" type="file" accept="audio/*,video/*,.wav,.flac,.ogg,.opus,.mp3,.m4a,.aac" hidden>
<button id="ae-undo" disabled title="Undo the last change (Ctrl+Z)">Undo</button><button id="ae-redo" disabled title="Redo (Ctrl+Y)">Redo</button></div>
<div class="hmp-group"><button id="ae-play" disabled title="Play the selection, or from the cursor to the end (Space)">Play</button><button id="ae-stop" disabled title="Stop playing">Stop</button></div>
<div class="hmp-group"><button id="ae-cut" disabled title="Cut the selection (Ctrl+X)">Cut</button><button id="ae-copy" disabled title="Copy the selection (Ctrl+C)">Copy</button><button id="ae-paste" disabled title="Paste at the cursor, or over the selection (Ctrl+V)">Paste</button><button id="ae-del" disabled title="Delete the selection (Delete key)">Delete</button>
<details class="ae-more"><summary title="More ways to edit: mix paste, duplicate, silence">More edits</summary><div class="ae-pop"><button id="ae-mixpaste" disabled title="Ctrl+Shift+V: blend the copied sound with what is already there">Mix paste</button><button id="ae-dup" disabled title="Repeat the selected part right after itself">Duplicate</button>
<button id="ae-sil" disabled title="Replace the selection with silence (the length stays the same)">Make silent</button><label class="ae-dim">Add silence (s) <input id="ae-silen" type="number" min="0.01" max="600" step="0.1" value="1" style="width:72px"></label><button id="ae-inssil" disabled title="Insert the chosen length of silence at the cursor">Insert silence</button></div></details></div>
<div class="hmp-group"><button id="ae-all" disabled title="Select the whole sound (Ctrl+A)">Select all</button><button id="ae-crop" disabled title="Throw away everything except the selection">Keep only selection</button>
</div>
<span class="ae-dim" id="ae-chsel"></span></div>
<div class="ae-bar hmp-toolbar" role="toolbar" aria-label="View">
<div class="hmp-group"><button id="ae-zin" title="Zoom in (+ key, or the mouse wheel)">Zoom in</button><button id="ae-zout" title="Zoom out (- key, or the mouse wheel)">Zoom out</button><button id="ae-zfit" title="Fit the whole sound in the window">Show all</button><button id="ae-zsel" title="Zoom to the selected part">Zoom to selection</button><button id="ae-z1" title="Zoom until single samples are visible">Sample level</button></div>
<div class="hmp-group"><label class="ae-dim">View <select id="ae-view"><option value="wave">Waveform</option><option value="wavedb">Waveform (dB scale)</option><option value="spec">Spectrogram (pitch view)</option></select></label></div>
<label class="ae-dim"><input type="checkbox" id="ae-snap" checked> Snap to quiet points</label>
<span class="ae-dim" id="ae-pos" aria-live="off"></span></div>
<div class="ae-main"><div id="ae-empty"></div><div class="ae-stick"><div class="ae-plot"><canvas id="ae-axis" width="46" height="260" aria-label="Amplitude scale from -1 to 1. Wheel zooms the height, drag moves it, double-click resets."></canvas><canvas id="ae-canvas" tabindex="0" aria-label="Waveform. Drag to select. Arrow keys move, Shift+arrows select, plus and minus zoom."></canvas></div>
<input id="ae-scroll" type="range" min="0" max="1000" value="0" aria-label="Scroll position" style="width:calc(100% - 46px);margin:0 0 0 46px"></div>
<details class="ae-help-d"><summary>Help: mouse and keys</summary><p class="ae-dim" id="ae-help">Drag on the wave to select a part, or click to place the cursor. Mouse wheel zooms time and height. The wheel on the left scale zooms the height only, and on the time ruler the time only. Shift + wheel scrolls sideways. Double-click the left scale to reset the height.<br>Keys (click the wave first): Space = play or stop, arrows = move, Shift + arrows = select, + and - = zoom, Home and End = go to the start or end, Delete = delete, M = add a marker, Ctrl+X, C, V = cut, copy, paste (Ctrl+Shift+V mixes in), Ctrl+A = select all, Ctrl+D = duplicate, Alt + arrows = nudge by 10 ms, Ctrl+S = save, Ctrl+Z, Y = undo, redo. Press ? for the full list.</p></details>

<details><summary>Analyze (levels, loudness, spectrum)</summary><div class="ae-bar" style="background:none"><button id="ae-an-run" disabled>Analyze selection (or all)</button></div><pre id="ae-an-out">Not measured yet.</pre><canvas id="ae-an-canvas" style="height:140px" width="900" height="140" role="img" aria-label="Spectrum of the measured part: frequency from 20 Hz to 20 kHz"></canvas></details>
<details><summary>Markers</summary><div class="ae-bar" style="background:none"><button id="ae-mk-add" disabled>Add marker at cursor</button><button id="ae-mk-clear" disabled>Remove all markers</button><button id="ae-mk-export" disabled>Export markers (.txt)</button><span class="ae-dim">Markers are also saved inside the WAV file.</span><button id="ae-rg-add" disabled>Region from selection</button><button id="ae-lp-set" disabled>Loop from selection</button><button id="ae-lp-clear" disabled>Remove loop and regions</button><button id="ae-split" disabled>Split at silences into files (zip)…</button></div><div id="ae-mk-list" class="ae-dim"></div></details>
<details><summary>Generate</summary><div class="ae-bar" style="background:none"><select id="ae-gen-kind" aria-label="Kind of sound to make"></select><button id="ae-gen-go">Insert at cursor</button></div><div class="ae-params" id="ae-gen-params"></div></details>
<details><summary>Batch (apply the chain to many files)</summary><div class="ae-bar" style="background:none"><input id="ae-batch-files" type="file" accept="audio/*" multiple aria-label="Choose the files to process"><button id="ae-batch-go" disabled>Process and download each</button></div><pre id="ae-batch-out" class="ae-dim">Add effects to the chain first, then choose files.</pre></details>
<details><summary>Save options</summary><div class="ae-params"><label>Bit depth <select id="ae-bits"><option value="16">16-bit</option><option value="24">24-bit</option><option value="32">32-bit float</option><option value="8">8-bit</option></select></label><label><input type="checkbox" id="ae-dither" checked> Dither (smoother noise floor when going to lower bit depth)</label><label>Dither type <select id="ae-dkind"><option value="tpdf">Standard (TPDF)</option><option value="shaped">Noise-shaped (quieter in the mid range)</option></select></label></div></details>
</div><div class="ae-side" aria-label="Effects"><details class="ae-fx-d" open><summary>Effects</summary>
<div class="ae-bar" style="background:none;padding:2px 0"><select id="ae-fx" aria-label="Effect"></select><button id="ae-preview" disabled title="Listen to the effect on the first few seconds, without changing anything">Preview</button><button id="ae-hear-orig" disabled title="Listen to the same part without the effect, to compare">Hear original</button><button id="ae-fx-apply" disabled title="Apply the effect with the settings below. You can undo it.">Apply to selection</button><button id="ae-fx-learn" hidden disabled title="Pick a quiet part with only noise in it, then press this">Learn noise from selection</button><button id="ae-fx-chain" disabled title="Keep these settings as a step to run later with Apply chain, or on many files in Batch">Add to chain</button><button id="ae-fx-cancel" hidden title="Stop the running job. Nothing is changed.">Cancel</button><progress id="ae-prog" max="1" value="0" hidden aria-label="Progress"></progress></div>
<p class="ae-dim" id="ae-fx-desc"></p><div class="ae-params" id="ae-params"></div>
<div class="ae-bar" style="background:none;padding:2px 0"><select id="ae-preset" aria-label="Presets"></select><button id="ae-fx-reset" title="Put every setting of this effect back to its starting value">Reset settings</button><button id="ae-preset-load">Load preset</button><button id="ae-preset-save">Save preset…</button><button id="ae-preset-del">Delete preset</button></div>
<div class="ae-dim">Effect chain (applied in order): <span id="ae-chain-list">empty</span> <button id="ae-chain-run" disabled>Apply chain</button> <button id="ae-chain-clear" disabled>Clear chain</button></div></details></div><div class="ae-status" id="ae-status" role="status" aria-live="polite">Open an audio file to begin, or use Generate to make a sound.</div>`;
  document.body.appendChild(dlg);
  const $ = id => dlg.querySelector('#' + id);
  const initKeys = () => { // shortcut sheet (shared component hmp-editor-shortcuts.js) and the key in each tooltip
    const ES = globalThis.HmpEditorShortcuts;
    if (ES) {
      const keys = ES.attach({ dialog: dlg, title: 'Audio editor', groups: [
        { name: 'Playback and view', items: [['Space', 'Play or pause'], ['Home / End', 'Go to the start / end'], ['+ / -', 'Zoom in / out'], ['M', 'Add a marker at the cursor']] },
        { name: 'Edit', items: [['Ctrl+Z', 'Undo'], ['Ctrl+Shift+Z / Ctrl+Y', 'Redo'], ['Ctrl+X / Ctrl+C / Ctrl+V', 'Cut, copy, paste'], ['Ctrl+Shift+V', 'Mix paste'], ['Delete / Backspace', 'Delete the selection'], ['Ctrl+D', 'Duplicate the selection'], ['Ctrl+A', 'Select all'], ['Ctrl+S', 'Save as WAV']] },
        { name: 'Move and select', items: [['Left / Right', 'Move the cursor'], ['Shift+Left / Right', 'Extend the selection'], ['Ctrl+Left / Right', 'Move 10 times farther'], ['Alt+Left / Right', 'Nudge the selection by 10 ms']] },
        { name: 'Help', items: [['?', 'Show this list'], ['Esc', 'Close the editor']] }] });
      keys.button($('ae-chsel').parentNode);
      for (const [id, k] of [['ae-play', 'Space'], ['ae-save', 'Ctrl+S'], ['ae-dup', 'Ctrl+D'], ['ae-all', 'Ctrl+A'], ['ae-zin', '+'], ['ae-zout', '-'], ['ae-undo', 'Ctrl+Z'], ['ae-redo', 'Ctrl+Y']]) ES.tip($(id), k);
    }
  };
  const initIcons = () => globalThis.HmpEditorIcons?.applyAll(dlg, { 'ae-undo': 'undo', 'ae-redo': 'redo', 'ae-play': 'play', 'ae-stop': 'stop', 'ae-cut': 'cut', 'ae-copy': 'copy', 'ae-paste': 'paste', 'ae-del': 'delete', 'ae-dup': 'duplicate', 'ae-zin': 'zoomIn', 'ae-zout': 'zoomOut', 'ae-zfit': 'fit', 'ae-save': 'save', 'ae-mk-add': 'marker' }) || (() => { const l = $('ae-snap')?.closest('label'); if (l) globalThis.HmpEditorIcons?.applyLabel(l, 'snap'); })();
  if (globalThis.HmpEditorIcons) initIcons(); else document.addEventListener('DOMContentLoaded', initIcons, { once: true });
  if (globalThis.HmpEditorShortcuts) initKeys(); else document.addEventListener('DOMContentLoaded', initKeys, { once: true }); // the fallback script written above runs right after this file

  // ---------------------------------------------------------------- state
  const S = { regions: [], loop: null, chs: null, sr: 48000, name: 'audio', sel: [0, 0], selF: null, cursor: 0, start: 0, spp: 100, clip: null, markers: [], undo: [], redo: [], histBytes: 0, dirty: false, onApply: null, version: 0, peaks: null, peaksVer: -1, az: null, locked: false, profile: null, chain: [], worker: null, play: null, chOn: [] };
  let exprPanel = null, OL = null, SP = null, spKey = '';
  const say = t => { $('ae-status').textContent = t; };
  const len = () => S.chs ? S.chs[0].length : 0;
  const fmtT = s => D.formatClock(s, 3, { hours: false });   // hmp-audio-dsp.js: the one time label
  const W = () => $('ae-canvas').clientWidth || 800;

  // ---------------------------------------------------------------- history
  function pushUndo(rec) { if (OL) rec.ops = OL.snapshot(); S.undo.push(rec); S.histBytes += rec.bytes; for (const r of S.redo) S.histBytes -= r.bytes; S.redo.length = 0; while (S.histBytes > HISTORY_BYTES && S.undo.length > 1) { S.histBytes -= S.undo.shift().bytes; OL?.trimmed(1); } S.dirty = true; }
  const bytesOf = chs => chs ? chs.reduce((a, x) => a + x.length * 4, 0) : 0;
  // Replace samples [a,b) of every channel by `data` (array of Float32Array); returns nothing. Records undo.
  function replaceRange(a, b, data, opts = {}) {
    const old = S.chs.map(x => x.slice(a, b)), newLen = data[0].length, mk = S.markers.map(m => ({ ...m })), rg0 = S.regions.map(r => ({ ...r })), lp0 = S.loop ? { ...S.loop } : null;
    const L = len(), out = S.chs.map((x, c) => { const o = new Float32Array(L - (b - a) + newLen); o.set(x.subarray(0, a)); o.set(data[c] || data[0], a); o.set(x.subarray(b), a + newLen); return o; });
    S.chs = out; const delta = newLen - (b - a);
    S.markers = S.markers.map(m => m.pos >= b ? { ...m, pos: m.pos + delta } : m.pos > a ? { ...m, pos: a } : m);
    { const sh = p => p >= b ? p + delta : p > a ? a : p; S.regions = S.regions.map(r => ({ ...r, start: sh(r.start), end: sh(r.end) })).filter(r => r.end > r.start); if (S.loop) { const x = sh(S.loop.start), y = sh(S.loop.end); S.loop = y > x ? { start: x, end: y } : null; } }
    pushUndo({ a, oldLen: b - a, old, newLen, markers: mk, regions: rg0, loop: lp0, bytes: bytesOf(old) + 1000, sel: opts.sel });
    S.version++;
    if (OL) OL.record({ recipe: { t: 'edit', label: 'Edit', noReplay: true }, ...(opts.rec || {}), a: opts.rec?.a ?? a, b: opts.rec?.b ?? b, map: newLen !== b - a ? { at: a, removed: b - a, added: newLen } : null });
  }
  function wholeSnapshot(rec) { return rec; }
  function undoRedo(isUndo) {
    if (isUndo && OL?.canUndoMark()) { void OL.undoMark(); return; }
    if (S.worker) cancelWorker();
    const from = isUndo ? S.undo : S.redo, to = isUndo ? S.redo : S.undo, rec = from.pop(); if (!rec) return;
    S.histBytes -= rec.bytes;
    let swap;
    if (rec.whole) { swap = { whole: true, chs: S.chs, sr: S.sr, markers: S.markers, regions: S.regions, loop: S.loop, bytes: bytesOf(S.chs) }; S.chs = rec.chs; S.sr = rec.sr; S.markers = rec.markers; if (rec.regions) { S.regions = rec.regions; S.loop = rec.loop; } }
    else {
      const a = rec.a, cur = S.chs.map(x => x.slice(a, a + rec.newLen));
      const L = len(), out = S.chs.map((x, c) => { const o = new Float32Array(L - rec.newLen + rec.oldLen); o.set(x.subarray(0, a)); o.set(rec.old[c], a); o.set(x.subarray(a + rec.newLen), a + rec.oldLen); return o; });
      const mk = S.markers, rg1 = S.regions, lp1 = S.loop; S.chs = out; S.markers = rec.markers; if (rec.regions) { S.regions = rec.regions; S.loop = rec.loop; }
      swap = { a, oldLen: rec.newLen, old: cur, newLen: rec.oldLen, markers: mk, regions: rg1, loop: lp1, bytes: bytesOf(cur) + 1000 };
    }
    swap.ops = OL?.snapshot(); if (rec.ops) OL?.restore(rec.ops);
    to.push(swap); S.histBytes += swap.bytes; S.version++; S.dirty = true;
    S.sel = [0, 0]; S.cursor = Math.min(S.cursor, len()); refreshAll(); say(isUndo ? 'Undone.' : 'Redone.');
  }
  function setWhole(chs, sr) { pushUndo({ whole: true, chs: S.chs, sr: S.sr, markers: S.markers.map(m => ({ ...m })), regions: S.regions.map(r => ({ ...r })), loop: S.loop ? { ...S.loop } : null, bytes: bytesOf(S.chs) }); S.markers = S.markers.map(m => ({ ...m, pos: Math.round(m.pos * sr / S.sr) })); { const k = sr / S.sr; S.regions = S.regions.map(r => ({ ...r, start: Math.round(r.start * k), end: Math.round(r.end * k) })); if (S.loop) S.loop = { start: Math.round(S.loop.start * k), end: Math.round(S.loop.end * k) }; } S.chs = chs; S.sr = sr; S.version++; }

  // ---------------------------------------------------------------- selection helpers
  const hasSel = () => S.sel[1] > S.sel[0];
  const range = () => hasSel() ? [S.sel[0], S.sel[1]] : [0, len()];
  function snapZero(pos) {
    if (!$('ae-snap').checked || !S.chs) return pos;
    const x = S.chs[0], n = x.length, lim = Math.max(2, Math.round(S.spp * 6)); let best = pos, bd = Infinity;
    for (let d = 0; d <= lim; d++) for (const p of [pos - d, pos + d]) { if (p < 1 || p >= n) continue; if ((x[p - 1] <= 0 && x[p] > 0) || (x[p - 1] >= 0 && x[p] < 0)) { if (d < bd) { bd = d; best = p; } } }
    return best;
  }
  const activeChannels = () => { const a = []; S.chs.forEach((_, i) => { if (S.chOn[i] !== false) a.push(i); }); return a.length ? a : S.chs.map((_, i) => i); };

  // ---------------------------------------------------------------- peaks / drawing
  function buildPeaks() {
    if (S.peaksVer === S.version && S.peaks) return;
    S.peaks = S.chs.map(x => { const nb = Math.ceil(x.length / PEAK), mn = new Float32Array(nb), mx = new Float32Array(nb); for (let b = 0; b < nb; b++) { let lo = 1e9, hi = -1e9; const e = Math.min(x.length, (b + 1) * PEAK); for (let i = b * PEAK; i < e; i++) { const v = x[i]; if (v < lo) lo = v; if (v > hi) hi = v; } mn[b] = lo; mx[b] = hi; } return { mn, mx }; });
    S.peaksVer = S.version;
  }
  const dbMap = v => { const a = Math.abs(v); if (a < 1e-6) return 0; const d = Math.max(0, (D.lin2db(a) + 60) / 60); return Math.sign(v) * d; };
  function ampTicks(laneH, u0, u1) { const v0 = 2 * u0 - 1, v1 = 2 * u1 - 1, ppu = (laneH - 2) / (v1 - v0); let step = 1; for (const s of [1, .5, .25, .2, .1, .05, .025, .02, .01, .005, .0025, .002, .001]) { if (s * ppu >= 26) step = s; else break; } const out = [], k0 = Math.ceil(v0 / step - 1e-9), k1 = Math.floor(v1 / step + 1e-9); for (let k = k0; k <= k1; k++) out.push(Math.round(k * step * 1e6) / 1e6); return { out, step }; }
  function drawAxis(h, rulerH, laneH, nch, view) {
    const ax = $('ae-axis'), dpr = Math.min(2, devicePixelRatio || 1); if (ax.width !== 46 * dpr || ax.height !== h * dpr) { ax.width = 46 * dpr; ax.height = h * dpr; ax.style.height = h + 'px'; }
    const g = ax.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.fillStyle = '#14171c'; g.fillRect(0, 0, 46, h); g.fillStyle = '#1a1d22'; g.fillRect(0, 0, 46, rulerH); if (view !== 'wave') return;
    const [u0, u1] = S.az || [0, 1], LL = u1 - u0; g.font = '10px sans-serif'; g.textAlign = 'right';
    for (let c = 0; c < nch; c++) {
      const top = rulerH + c * laneH, yv = v => top + laneH - 2 - (((v + 1) / 2 - u0) / LL) * (laneH - 2), t = ampTicks(laneH, u0, u1), dec = (String(t.step).split('.')[1] || '').length;
      g.fillStyle = '#10131a'; g.fillRect(0, top, 46, laneH - 1); g.save(); g.beginPath(); g.rect(0, top, 46, laneH - 1); g.clip();
      for (const v of t.out) { const y = yv(v); g.fillStyle = '#7f90a8'; g.fillRect(40, y, 6, 1); g.fillStyle = v === 0 ? '#cde' : '#9ab'; g.fillText(v === 0 ? '0' : (v > 0 ? '' : '-') + Math.abs(v).toFixed(dec).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, ''), 37, Math.max(top + 9, Math.min(top + laneH - 3, y + 3.5))); }
      g.restore(); if (S.az) { g.fillStyle = '#fc6'; g.fillText(Math.round(1 / LL * 10) / 10 + 'x', 37, top + laneH - 3); }
    }
    g.textAlign = 'left';
  }
  let specCache = null;
  function draw() {
    const cv = $('ae-canvas'); if (!cv.isConnected || !dlg.open) return;
    const dpr = Math.min(2, devicePixelRatio || 1), w = Math.max(100, cv.clientWidth), h = Math.max(100, cv.clientHeight);
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
    const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.fillStyle = '#0d0f12'; g.fillRect(0, 0, w, h);
    if (!S.chs) { g.fillStyle = '#789'; g.font = '14px sans-serif'; g.fillText('No sound loaded', 12, 24); return; }
    const rulerH = 18, n = len(), nch = S.chs.length, laneH = (h - rulerH) / nch, view = $('ae-view').value, spp = S.spp, x0 = S.start;
    const sx = s => (s - x0) / spp;
    // ruler
    g.fillStyle = '#1a1d22'; g.fillRect(0, 0, w, rulerH); g.fillStyle = '#9ab'; g.font = '11px sans-serif';
    const secPerPx = spp / S.sr, steps = [0.001, 0.005, 0.01, 0.05, 0.1, 0.5, 1, 5, 10, 30, 60, 300, 600]; let stp = steps.find(s => s / secPerPx >= 70) || 600;
    for (let t = Math.ceil(x0 / S.sr / stp) * stp; t * S.sr < x0 + w * spp; t += stp) { const x = sx(t * S.sr); g.fillRect(x, 10, 1, 8); g.fillText(fmtT(t).replace(/0+$/, '').replace(/\.$/, ''), x + 3, 10); }
    if (view === 'spec') drawSpec(g, w, h, rulerH);
    else for (let c = 0; c < nch; c++) {
      const isDb = view === 'wavedb', top = rulerH + c * laneH, [u0, u1] = isDb || !S.az ? [0, 1] : S.az, LL = u1 - u0, mid = isDb ? top + laneH / 2 : top + laneH - 2 - ((0.5 - u0) / LL) * (laneH - 2), amp = isDb ? laneH / 2 - 2 : (laneH - 2) / (2 * LL), f = v => isDb ? dbMap(v) : v;
      g.fillStyle = S.chOn[c] === false ? '#15171b' : '#10131a'; g.fillRect(0, top, w, laneH - 1); g.save(); g.beginPath(); g.rect(0, top, w, laneH - 1); g.clip();
      if (!isDb) { g.fillStyle = '#1c222c'; for (const tv of ampTicks(laneH, u0, u1).out) g.fillRect(0, mid - tv * amp, w, 1); }
      g.strokeStyle = '#2a3140'; g.beginPath(); g.moveTo(0, mid); g.lineTo(w, mid); g.stroke();
      if (isDb) { g.fillStyle = '#566'; g.font = '10px sans-serif'; for (const d of [0, -6, -12, -24, -48]) { const y = mid - ((d + 60) / 60) * amp; g.fillRect(0, y, w, 0.5); g.fillText(d + ' dB', 2, y - 1); } }
      g.strokeStyle = S.chOn[c] === false ? '#566' : '#58d68d'; g.fillStyle = g.strokeStyle;
      const x = S.chs[c];
      if (spp >= PEAK) { buildPeaks(); const pk = S.peaks[c]; for (let px = 0; px < w; px++) { const a = Math.floor((x0 + px * spp) / PEAK), b = Math.max(a + 1, Math.floor((x0 + (px + 1) * spp) / PEAK)); if (a >= pk.mn.length) break; let lo = 1e9, hi = -1e9; for (let k = a; k < b && k < pk.mn.length; k++) { if (pk.mn[k] < lo) lo = pk.mn[k]; if (pk.mx[k] > hi) hi = pk.mx[k]; } g.fillRect(px, mid - f(Math.min(1, hi)) * amp, 1, Math.max(1, (f(Math.min(1, hi)) - f(Math.max(-1, lo))) * amp)); } }
      else if (spp >= 1 / 2) { for (let px = 0; px < w; px++) { const a = Math.max(0, Math.floor(x0 + px * spp)), b = Math.min(n, Math.max(a + 1, Math.floor(x0 + (px + 1) * spp))); if (a >= n) break; let lo = 1e9, hi = -1e9; for (let i = a; i < b; i++) { const v = x[i]; if (v < lo) lo = v; if (v > hi) hi = v; } g.fillRect(px, mid - f(Math.min(1, hi)) * amp, 1, Math.max(1, (f(Math.min(1, hi)) - f(Math.max(-1, lo))) * amp)); } }
      else { // sample level: connected line + dots
        g.beginPath(); const a = Math.max(0, Math.floor(x0) - 1), b = Math.min(n - 1, Math.ceil(x0 + w * spp) + 1); for (let i = a; i <= b; i++) { const px = sx(i), py = mid - f(Math.max(-1, Math.min(1, x[i]))) * amp; i === a ? g.moveTo(px, py) : g.lineTo(px, py); } g.stroke();
        if (1 / spp >= 6) for (let i = a; i <= b; i++) { g.beginPath(); g.arc(sx(i), mid - f(Math.max(-1, Math.min(1, x[i]))) * amp, 2.5, 0, 7); g.fill(); }
      }
      g.restore();
    }
    // selection, markers, cursor
    if (hasSel()) { g.fillStyle = 'rgba(90,140,255,.30)'; const a = sx(S.sel[0]), b = sx(S.sel[1]); g.fillRect(a, rulerH, b - a, h - rulerH); }
    OL?.paint(g, sx, rulerH, h);
    if (S.selF && view === 'spec' && hasSel()) { g.strokeStyle = '#ff0'; const y = f => rulerH + (h - rulerH) * (1 - f / (S.sr / 2)); g.strokeRect(sx(S.sel[0]), y(S.selF[1]), sx(S.sel[1]) - sx(S.sel[0]), y(S.selF[0]) - y(S.selF[1])); }
    for (const r of S.regions) { g.fillStyle = 'rgba(255,170,0,.16)'; g.fillRect(sx(r.start), rulerH, sx(r.end) - sx(r.start), h - rulerH); g.fillStyle = '#fa0'; g.fillText(r.label, sx(r.start) + 3, rulerH + 22); }
    if (S.loop) { g.fillStyle = 'rgba(80,220,120,.18)'; g.fillRect(sx(S.loop.start), rulerH, sx(S.loop.end) - sx(S.loop.start), 6); }
    g.font = '11px sans-serif'; for (const m of S.markers) { const x = sx(m.pos); if (x < -5 || x > w + 5) continue; g.fillStyle = '#f90'; g.fillRect(x, rulerH, 1, h - rulerH); g.fillText(m.label, x + 3, rulerH + 11); }
    g.fillStyle = '#fff'; const cx = sx(S.cursor); g.fillRect(cx, rulerH, 1, h - rulerH);
    if (S.play) { g.fillStyle = '#f55'; g.fillRect(sx(S.play.at()), rulerH, 1.5, h - rulerH); }
    globalThis.HmpAudioEnv?.draw(g, envCtl);
    $('ae-pos').textContent = (hasSel() ? 'Selection ' + fmtT(S.sel[0] / S.sr) + ' – ' + fmtT(S.sel[1] / S.sr) + ' (' + fmtT((S.sel[1] - S.sel[0]) / S.sr) + ')' : 'Cursor ' + fmtT(S.cursor / S.sr)) + '  |  length ' + fmtT(n / S.sr) + '  |  ' + S.sr + ' Hz, ' + nch + ' ch' + (spp < 1 ? '  |  ' + (1 / spp).toFixed(0) + ' px per sample' : '');
    drawAxis(h, rulerH, laneH, nch, view); if (SP) { const k = S.start + ',' + S.spp + ',' + S.version; if (k !== spKey) { spKey = k; SP.update(); } SP.paint(); }
    const sc = $('ae-scroll'); const maxStart = Math.max(0, n - w * spp); sc.disabled = maxStart <= 0; sc.value = maxStart > 0 ? Math.round(1000 * S.start / maxStart) : 0;
  }
  function drawSpec(g, w, h, top) {
    const cols = Math.min(w, 700), rows = 160, key = [S.version, S.start, S.spp, cols, rows].join(); const nSz = 1024;
    if (!specCache || specCache.key !== key) {
      const img = new ImageData(cols, rows), x = S.chs[0], re = new Float64Array(nSz), im = new Float64Array(nSz), win = D.hannWindow(nSz);
      for (let c = 0; c < cols; c++) {
        const center = Math.round(S.start + (c + 0.5) * w / cols * S.spp);
        for (let i = 0; i < nSz; i++) { const j = center - nSz / 2 + i; re[i] = j >= 0 && j < x.length ? x[j] * win[i] : 0; im[i] = 0; }
        D.fft(re, im);
        for (let r = 0; r < rows; r++) { const k = Math.min(nSz / 2 - 1, Math.floor((rows - 1 - r) / rows * nSz / 2)), m = Math.hypot(re[k], im[k]) * 4 / nSz, db = D.lin2db(m + 1e-9), t = Math.max(0, Math.min(1, (db + 100) / 100)), o = (r * cols + c) * 4;
          img.data[o] = 255 * Math.min(1, Math.max(0, 3 * t - 1.2)); img.data[o + 1] = 255 * Math.min(1, Math.max(0, 3 * t - 0.2)) * t; img.data[o + 2] = 255 * Math.min(1, 0.4 + 2 * t) * (t > 0.05 ? 1 : 0.2); img.data[o + 3] = 255; }
      }
      const off = document.createElement('canvas'); off.width = cols; off.height = rows; off.getContext('2d').putImageData(img, 0, 0); specCache = { key, off };
    }
    g.imageSmoothingEnabled = true; g.drawImage(specCache.off, 0, top, w, h - top);
    g.fillStyle = '#b4c2d6'; g.font = '11px sans-serif'; { let lastY = -1e9; for (const f of [1000, 2000, 5000, 10000, 20000].filter(f => f < S.sr / 2).reverse()) { const y = top + (h - top) * (1 - f / (S.sr / 2)); if (y - lastY < 13) continue; lastY = y; g.fillText(f / 1000 + 'k', 2, y); } } // skip a label that would touch the one below it
  }
  const fitSpp = () => Math.max(1 / 32, len() / W());
  function clampView() { const w = W(); S.spp = Math.min(Math.max(1 / 32, S.spp), Math.max(1 / 32, len() / w)); S.start = Math.max(0, Math.min(S.start, Math.max(0, len() - w * S.spp))); }
  function zoomAt(factor, centerSample) { const w = W(), c = centerSample ?? (S.start + w * S.spp / 2), px = (c - S.start) / S.spp; S.spp *= factor; clampView(); S.start = c - px * S.spp; clampView(); draw(); }
  const sampleAtX = x => Math.max(0, Math.min(len(), Math.round(S.start + x * S.spp)));

  // ---------------------------------------------------------------- UI state
  function syncButtons() {
    const has = !!S.chs, sel = has && hasSel(), busy = !!S.worker || S.locked;
    { const em = $('ae-empty'); if (em) { if (!em.firstChild && globalThis.HmpEmptyState) em.append(globalThis.HmpEmptyState.make({ hint: 'No sound is open yet. Open an audio or video file to edit it, or use Generate to make a sound.', accept: $('ae-file').accept, onFiles: f => void openFile(f[0]), onOpen: () => $('ae-open').click() })); em.hidden = has; } }
    for (const id of ['ae-play', 'ae-all', 'ae-sil', 'ae-inssil', 'ae-save', 'ae-an-run', 'ae-mk-add', 'ae-preview', 'ae-fx-apply', 'ae-fx-chain', 'ae-fx-learn', 'ae-hear-orig']) $(id).disabled = !has || busy;
    for (const id of ['ae-cut', 'ae-copy', 'ae-del', 'ae-crop', 'ae-dup']) $(id).disabled = !sel || busy;
    $('ae-sil').disabled = !sel || busy;
    $('ae-paste').disabled = !has || !S.clip || busy; $('ae-mixpaste').disabled = $('ae-paste').disabled;
    $('ae-stop').disabled = !S.play; $('ae-undo').disabled = !S.undo.length || busy; $('ae-redo').disabled = !S.redo.length || busy;
    $('ae-chain-run').disabled = !has || !S.chain.length || busy; $('ae-chain-clear').disabled = !S.chain.length; $('ae-batch-go').disabled = !S.chain.length || busy;
    $('ae-rg-add').disabled = !sel; $('ae-lp-set').disabled = !sel; $('ae-lp-clear').disabled = !S.loop && !S.regions.length; $('ae-split').disabled = !has || busy;
    $('ae-mk-clear').disabled = !S.markers.length; $('ae-mk-export').disabled = !S.markers.length;
    $('ae-fx-cancel').hidden = !busy; $('ae-prog').hidden = !busy;
    $('ae-apply-clip').hidden = !S.onApply; $('ae-apply-clip').disabled = !has || busy;
    $('ae-gen-go').disabled = busy; exprPanel?.sync();
    // say WHY a button is off (tooltip), and keep the Apply label honest about what it will touch
    { const wait = 'Please wait for the current job to finish', none = 'Open a sound first', why = (ids, msg) => { for (const id of ids) { const b = $(id); if (b.dataset.t === undefined) b.dataset.t = b.title || ''; b.title = b.disabled && msg ? (b.dataset.t ? b.dataset.t + '. ' + msg + '.' : msg + '.') : b.dataset.t; } };
      why(['ae-play', 'ae-all', 'ae-inssil', 'ae-save', 'ae-an-run', 'ae-mk-add', 'ae-preview', 'ae-fx-apply', 'ae-fx-chain', 'ae-fx-learn', 'ae-hear-orig', 'ae-split'], !has ? none : busy ? wait : '');
      why(['ae-cut', 'ae-copy', 'ae-del', 'ae-crop', 'ae-dup', 'ae-sil', 'ae-rg-add', 'ae-lp-set'], !has ? none : busy ? wait : 'Select a part of the sound first');
      why(['ae-paste', 'ae-mixpaste'], !has ? none : busy ? wait : 'Copy or cut something first');
      why(['ae-undo'], busy ? wait : 'Nothing to undo'); why(['ae-redo'], busy ? wait : 'Nothing to redo'); why(['ae-stop'], 'Nothing is playing');
      why(['ae-mk-clear', 'ae-mk-export'], 'There are no markers yet'); why(['ae-lp-clear'], 'There is no loop or region yet'); why(['ae-chain-clear'], 'The chain is empty');
      why(['ae-chain-run'], !has ? none : !S.chain.length ? 'Add an effect to the chain first' : busy ? wait : '');
      why(['ae-batch-go'], !S.chain.length ? 'Add an effect to the chain first' : busy ? wait : '');
      $('ae-fx-apply').textContent = D.EFFECTS[curId]?.wholeFile || (has && !sel) ? 'Apply to whole sound' : 'Apply to selection'; $('ae-meter').classList.toggle('on', !!S.play); }
    const cs = $('ae-chsel'); cs.textContent = ''; if (has && S.chs.length > 1) { cs.append('Edit channels: '); S.chs.forEach((_, i) => { const l = document.createElement('label'), c = document.createElement('input'); c.type = 'checkbox'; c.checked = S.chOn[i] !== false; c.onchange = () => { S.chOn[i] = c.checked; if (!S.chOn.some(v => v !== false)) { S.chOn[i] = true; c.checked = true; } draw(); }; l.append(c, S.chs.length === 2 ? (i ? ' Right ' : ' Left ') : ' Ch ' + (i + 1) + ' '); cs.append(l); }); }
    const ml = $('ae-mk-list'); ml.textContent = ''; S.markers.slice().sort((a, b) => a.pos - b.pos).forEach(m => { const b = document.createElement('button'); b.textContent = m.label + ' ' + fmtT(m.pos / S.sr); b.onclick = () => { S.cursor = m.pos; S.sel = [0, 0]; draw(); }; ml.append(b, ' '); });
  }
  const dock = () => { const st = document.getElementById('stage'); if (!st || !dlg.open) return; const b = st.getBoundingClientRect(); if (b.height < 120) return; dlg.style.inset = b.top + 'px auto auto 0'; dlg.style.width = document.documentElement.clientWidth + 'px'; dlg.style.height = b.height + 'px'; }; // fill the stage area between the menu bar and the transport bar, like the media editor
  function refreshAll() { dock(); clampView(); syncButtons(); draw(); }

  // ---------------------------------------------------------------- loading
  function load(chs, sr, name, opts = {}) {
    if (S.worker) cancelWorker();
    stopPlay(); S.chs = chs; S.sr = sr; S.name = name || 'audio'; S.sel = [0, 0]; S.cursor = 0; S.start = 0; S.undo = []; S.redo = []; S.histBytes = 0; S.az = null; OL?.reset(); S.markers = opts.markers || []; S.regions = opts.regions || []; S.loop = opts.loop || null; S.dirty = false; S.version++; S.chOn = []; S.onApply = opts.onApply || null; S.spp = fitSpp(); specCache = null;
    $('ae-title').textContent = 'Audio editor — ' + S.name; refreshAll(); say('Loaded ' + S.name + ': ' + fmtT(len() / sr) + ', ' + sr + ' Hz, ' + chs.length + ' channel(s).' + (S.onApply ? ' Note: this is the clip\'s original sound. When you press "Use in video editor", the new sound replaces the clip and its speed, pitch, volume curves and fades are kept (if the length changed, they are stretched in proportion).' : ''));
  }
  function wavRate(buf) { try { const v = new DataView(buf); if (v.getUint32(0) === 0x52494646 && v.getUint32(8) === 0x57415645) { let p = 12; while (p + 8 < v.byteLength) { if (v.getUint32(p) === 0x666d7420) return v.getUint32(p + 12, true); p += 8 + v.getUint32(p + 4, true) + (v.getUint32(p + 4, true) & 1); } } } catch { } return 0; }
  async function decodeFile(file, hintRate) {
    const buf = await file.arrayBuffer(), rate = wavRate(buf) || hintRate || 48000, meta0 = wavMeta(buf);
    const ctx = new OfflineAudioContext(2, 1, Math.min(96000, Math.max(8000, rate)));
    const ab = await ctx.decodeAudioData(buf);
    if (ab.length * ab.numberOfChannels > MAX_SAMPLES) throw new Error('This sound is very long (over about 20 minutes of stereo). Cut a shorter section first, for example in the media editor.');
    return { chs: Array.from({ length: ab.numberOfChannels }, (_, c) => Float32Array.from(ab.getChannelData(c))), sr: ab.sampleRate, meta: meta0 };
  }
  async function openFile(file) {
    if (S.worker) cancelWorker();
    if (globalThis.hmpAudioLong?.shouldHandle(file)) { dlg.close(); void globalThis.hmpAudioLong.open(file); return; }
    say('Reading ' + file.name + '…');
    try { const r = await decodeFile(file); load(r.chs, r.sr, file.name.replace(/\.[^.]+$/, ''), r.meta ? { markers: r.meta.markers, regions: r.meta.regions, loop: r.meta.loop } : {}); }
    catch (e) { if (/very long/.test(e.message) && globalThis.hmpAudioLong) { dlg.close(); void globalThis.hmpAudioLong.open(file); return; } say(/very long/.test(e.message) ? e.message : 'This file could not be opened as sound. Try converting it with File > Save As first.'); }
  }

  // ---------------------------------------------------------------- playback
  function stopPlay() { if (!S.play) return; try { S.play.stopMeter?.(); } catch { } try { S.play.src.stop(); } catch { } try { S.play.ctx.close(); } catch { } S.play = null; syncButtons(); draw(); }
  async function playBuffer(chs, sr, from, onEnd) {
    stopPlay(); globalThis.HmpAudioExpr?.pauseMain(); if (!chs.length || !chs[0].length) { say('Nothing to play here. Select some sound first.'); return; }
    let ctx; try { ctx = new AudioContext({ sampleRate: sr }); } catch { say('Sound playback is not available in this browser.'); return; }
    let ab; try { ab = ctx.createBuffer(chs.length, chs[0].length, sr); chs.forEach((x, c) => ab.copyToChannel(x, c)); } catch { try { ctx.close(); } catch { } say('This sound cannot be played here.'); return; }
    const src = ctx.createBufferSource(); src.buffer = ab; const an = ctx.createAnalyser(); an.fftSize = 2048; src.connect(an); an.connect(ctx.destination); const rec = { ctx, src, t0: 0, stopMeter: globalThis.HmpAudioMeter ? globalThis.HmpAudioMeter.start($('ae-meter'), an) : null, at: () => from + Math.max(0, (ctx.currentTime - rec.t0)) * sr };
    S.play = rec; src.onended = () => { if (S.play === rec) { S.play = null; try { rec.stopMeter?.(); } catch { } try { ctx.close(); } catch { } if (onEnd) onEnd(); syncButtons(); draw(); } };
    try { await Promise.race([ctx.resume(), new Promise(r => setTimeout(r, 1500))]); } catch { }
    rec.t0 = ctx.currentTime; src.start(); syncButtons(); const tick = () => { if (S.play === rec) { draw(); requestAnimationFrame(tick); } }; tick();
  }
  function play() {
    if (!S.chs) return; if (S.play) { stopPlay(); return; }
    let [a, b] = hasSel() ? S.sel : [S.cursor >= len() ? 0 : S.cursor, len()]; b = Math.min(b, a + Math.round(S.sr * 600));
    void playBuffer(S.chs.map(x => x.subarray(a, b)), S.sr, a).catch(() => say('This sound cannot be played here.'));
  }

  // ---------------------------------------------------------------- worker runs
  function runWorker(msg, transfer) {
    return new Promise((res, rej) => {
      if (S.worker) { rej(new Error('busy')); return; }
      const w = new Worker('hmp-audio-edit-worker.js?v=561000e1'); S.worker = { w, rej }; syncButtons(); $('ae-prog').value = 0;
      w.onmessage = e => { const m = e.data; if (m.type === 'progress') { $('ae-prog').value = m.f; S.progCb?.(m.f); return; } w.terminate(); S.worker = null; syncButtons(); m.type === 'error' ? rej(new Error(m.message)) : res(m); };
      w.onerror = e => { w.terminate(); S.worker = null; syncButtons(); rej(new Error('The effect could not run in this browser.')); };
      w.postMessage(msg, transfer);
    });
  }
  function cancelWorker() { if (S.worker) { const { w, rej } = S.worker; w.terminate(); S.worker = null; rej(Object.assign(new Error('Cancelled.'), { cancelled: true })); syncButtons(); } }
  const copyRange = (a, b, chIdx) => chIdx.map(i => S.chs[i].slice(a, b));

  async function applyEffect(id, params, quiet, ov) {
    const whole = !!D.EFFECTS[id].wholeFile, [a, b] = ov ? [ov.a, ov.b] : whole ? [0, len()] : range(), idx = ov ? ov.idx : whole ? S.chs.map((_, i) => i) : activeChannels(), fx = D.EFFECTS[id];
    const rc = { recipe: { t: 'effect', effect: id, params: { ...params }, run: (a2, b2) => applyEffect(id, params, true, { a: a2, b: b2, idx }) }, a, b, whole: whole || (ov ? !!ov.whole : !hasSel()), fixed: false };
    if (b - a < 2) { say('Select some sound first.'); return false; }
    say(fx.name + '…');
    const cps = copyRange(a, b, idx);
    let r;
    try { r = await runWorker({ type: 'run', effect: id, params, sr: S.sr, chs: cps, profile: S.profile }, cps.map(x => x.buffer)); }
    catch (e) { say(e.cancelled ? 'Cancelled. Nothing was changed.' : e.message === 'busy' ? 'Please wait for the current effect.' : friendly(e.message)); return false; }
    if (r.noChange) { S.markers.push(...r.markers.map(m => ({ pos: a + m.pos, label: m.label }))); refreshAll(); say('Added ' + r.markers.length + ' marker(s).'); return true; }
    if (r.whole) { if (idx.length !== S.chs.length && id !== 'toMono' && id !== 'toStereo') { } const full = id === 'resample' || id === 'toMono' || id === 'toStereo'; if (full) { const src = r; setWhole(id === 'resample' ? await resampleAll(params) : r.chs, r.sr || S.sr); OL?.record({ ...rc, whole: true, fixed: true, map: null }); S.sel = [0, 0]; refreshAll(); say(fx.name + ' done.'); return true; } }
    let data = r.chs; const n = b - a, tail = data[0].length - r.length;
    // same-length results for a channel subset are written into those channels only
    if (idx.length !== S.chs.length) {
      if (data[0].length !== n && !(tail > 0)) { say('This effect changes the length, so it needs all channels. Tick every channel and try again.'); return false; }
      const full = S.chs.map((x, c) => { const k = idx.indexOf(c); return k >= 0 ? data[k] : x.slice(a, a + data[0].length); }); data = full;
    }
    if (tail > 0 && r.length === n) { // let the tail ring over what follows (mixed), extend if needed
      const end = Math.min(len(), b + tail), follow = S.chs.map(x => x.slice(b, end)), body = data.map((x, c) => { const o = new Float32Array(Math.max(x.length, n + follow[0].length)); o.set(x.subarray(0, x.length)); for (let i = 0; i < follow[c].length; i++) o[n + i] += follow[c][i]; if (x.length > n + follow[0].length) { } return o; });
      replaceRange(a, end, body, { rec: { ...rc, whole: rc.whole } });
    } else replaceRange(a, b, data, { rec: rc });
    if (r.length !== data[0].length && tail <= 0) S.sel = [a, a + data[0].length];
    refreshAll();
    say(fx.name + ' done' + (r.info?.bad ? ' (' + r.info.bad + ' invalid values were replaced by silence)' : '') + (r.info?.removed ? ' (removed ' + fmtT(r.info.removed / S.sr) + ' of silence in ' + r.info.regions + ' places)' : r.info?.repaired !== undefined ? ' (' + r.info.repaired + ' spots repaired)' : '') + '. Undo is available.');
    return true;
  }
  async function resampleAll(p) { const cps = S.chs.map(x => x.slice()); const r = await runWorker({ type: 'run', effect: 'resample', params: p, sr: S.sr, chs: cps }, cps.map(x => x.buffer)); return r.chs; }
  const friendly = m => /typed array|out of memory|allocation/i.test(m) ? 'That setting is too large for this sound. Use a smaller value.' : /noise/i.test(m) ? m : /Cancelled/.test(m) ? m : m.length < 140 ? m : 'That effect could not be applied.';

  // ---------------------------------------------------------------- parameter UI
  let curParams = {}, curId = 'amplify';
  function buildFxSelect() { const sel = $('ae-fx'), groups = {}; for (const f of Object.values(D.EFFECTS)) if (!f.hidden) (groups[f.group] ||= []).push(f); for (const [g, list] of Object.entries(groups)) { const og = document.createElement('optgroup'); og.label = g; for (const f of list) og.append(new Option(f.name, f.id)); sel.append(og); } { const og = document.createElement('optgroup'); og.label = 'Formula'; og.append(new Option('Expression… (change the sound with a formula)', '__expr')); sel.append(og); } sel.value = 'amplify'; }
  function paramControls(container, params, values, onChange) {
    container.textContent = ''; const curves = [];
    for (const q of params) {
      if (q.hidden) continue; if (q.type === 'curve') { curves.push(q); continue; }
      if (q.type === 'eq' && globalThis.HmpEqEditor) { globalThis.HmpEqEditor.mountParam(container, values, 'ae-eq', onChange); continue; }
      const l = document.createElement('label'); l.title = q.hint || ''; l.append(q.label + ' ');
      let el;
      if (q.type === 'num') {
        const r = document.createElement('input'); r.type = 'range'; r.min = q.min; r.max = q.max; r.step = q.step; r.value = values[q.id];
        el = document.createElement('input'); el.type = 'number'; el.min = q.min; el.max = q.max; el.step = q.step; el.value = values[q.id];
        r.setAttribute('aria-label', q.label + ' (slider)'); el.setAttribute('aria-label', q.label);
        r.oninput = () => { el.value = r.value; values[q.id] = Number(r.value); onChange(); }; el.onchange = () => { let v = Number(el.value); if (!isFinite(v)) v = q.def; v = Math.min(q.max, Math.max(q.min, v)); el.value = v; r.value = v; values[q.id] = v; onChange(); };
        l.append(r, el);
      } else if (q.type === 'sel') { el = document.createElement('select'); for (const [v, t] of q.options) el.append(new Option(t, v)); el.value = values[q.id]; el.onchange = () => { values[q.id] = el.value; onChange(); }; l.append(el); }
      else if (q.type === 'bool') { el = document.createElement('input'); el.type = 'checkbox'; el.checked = !!values[q.id]; el.onchange = () => { values[q.id] = el.checked; onChange(); }; l.append(el); }
      else { el = document.createElement('input'); el.type = 'text'; el.value = values[q.id]; el.style.flex = '1'; el.onchange = () => { values[q.id] = el.value; onChange(); }; l.append(el); }
      container.append(l);
    }
    if (curves.length && globalThis.HmpCurveEditor) globalThis.HmpCurveEditor.mountSection(container, curves, values, { duration: selSeconds, onChange, idPrefix: 'ae-cv' });
  }
  const selSeconds = () => { if (!S.chs || !S.sr) return 0; const [a, b] = range(); return (b - a) / S.sr; };
  // Equalizer: while a preview is playing, re-render and replay it shortly after each change of the curve
  let eqLiveTimer = 0;
  function onFxChange() { if (curId !== 'eq') return; clearTimeout(eqLiveTimer); eqLiveTimer = setTimeout(() => { if (curId === 'eq' && S.play && S.play.fxPrev === 'eq' && !S.worker) void previewFx(false); }, 400); }
  function showFx(id, values) { curId = id; const fx = D.EFFECTS[id]; curParams = values || D.defaultsOf(id); $('ae-fx-desc').textContent = fx.desc; paramControls($('ae-params'), fx.params, curParams, onFxChange); $('ae-fx-learn').hidden = id !== 'noiseReduce'; listPresets();
    if (id === 'spectralEdit' && S.selF) { curParams.f1 = Math.round(S.selF[0]); curParams.f2 = Math.round(S.selF[1]); paramControls($('ae-params'), fx.params, curParams, onFxChange); } }
  // After the user picks an effect, bring its settings into view (the page can be scrolled far away from them).
  function revealFx() { requestAnimationFrame(() => { const main = dlg.querySelector('.ae-main'), box = $('ae-params'); if (!main || !box) return; const m = main.getBoundingClientRect(), r = box.getBoundingClientRect(); if (r.top >= Math.max(m.top, 0) && r.top < Math.min(m.bottom, innerHeight) - 40) return; $('ae-fx').scrollIntoView({ block: 'start', inline: 'nearest' }); }); }
  const presetKey = () => 'hmp-audio-presets-' + curId;
  const loadPresets = () => { try { return JSON.parse(localStorage.getItem(presetKey()) || '{}'); } catch { return {}; } };
  function listPresets() { const sel = $('ae-preset'); sel.textContent = ''; sel.append(new Option('Presets…', '')); for (const k of Object.keys(loadPresets())) sel.append(new Option(k, k)); }

  async function previewFx(original) {
    if (!S.chs) return; const [a0, b0] = range(), idx = activeChannels(), a = a0, b = Math.min(b0, a0 + Math.round(S.sr * 8));
    if (original) { playBuffer(S.chs.map(x => x.slice(a, b)), S.sr, a); return; }
    if (b - a < 2) return; say('Preparing preview of the first ' + ((b - a) / S.sr).toFixed(1) + ' seconds…');
    const cps = copyRange(a, b, idx); let r;
    try { r = await runWorker({ type: 'run', effect: curId, params: { ...curParams }, sr: S.sr, chs: cps, profile: S.profile }, cps.map(x => x.buffer)); } catch (e) { say(e.cancelled ? 'Preview cancelled.' : friendly(e.message)); return; }
    if (r.noChange || r.whole) { say('This one has no preview. Press Apply.'); return; }
    const out = S.chs.map((x, c) => { const k = idx.indexOf(c); return k >= 0 ? r.chs[k] : x.slice(a, a + r.chs[0].length); }); say('Playing the effect preview. Use "Hear original" to compare.'); await playBuffer(out, S.sr, a); if (S.play) S.play.fxPrev = curId;
  }

  // ---------------------------------------------------------------- analysis
  async function analyze() {
    const [a, b] = range(), cps = S.chs.map(x => x.slice(a, b)); say('Measuring…'); let r;
    try { r = await runWorker({ type: 'analyze', sr: S.sr, chs: cps }, cps.map(x => x.buffer)); } catch (e) { say(e.cancelled ? 'Cancelled.' : 'Measuring failed.'); return; }
    const f = v => isFinite(v) ? v.toFixed(2) : '-∞';
    let t = 'Range: ' + fmtT(a / S.sr) + ' – ' + fmtT(b / S.sr) + ' (' + (b - a) + ' samples), ' + S.sr + ' Hz, ' + S.chs.length + ' ch, decoded as 32-bit float\n';
    r.stats.forEach((s, i) => { t += 'Channel ' + (i + 1) + ': peak ' + f(s.peakDb) + ' dB at ' + fmtT((a + s.peakAt) / S.sr) + ', RMS ' + f(s.rmsDb) + ' dB, DC offset ' + (s.dc * 100).toFixed(3) + ' %, clipped samples ' + s.clipped + '\n'; });
    t += 'Loudness: integrated ' + f(r.loud.lufs) + ' LUFS, loudest 0.4 s ' + f(r.loud.momentaryMax) + ' LUFS, loudest 3 s ' + f(r.loud.shortTermMax) + ' LUFS, range ' + f(r.loud.lra) + ' LU';
    $('ae-an-out').textContent = t; S.lastAnalysis = r;
    const cv = $('ae-an-canvas'), g = cv.getContext('2d'), w = cv.width, h = cv.height; g.fillStyle = '#0d0f12'; g.fillRect(0, 0, w, h); g.strokeStyle = '#58d68d'; g.beginPath();
    const db = r.spectrum, nb = db.length; for (let px = 0; px < w; px++) { const f0 = 20 * Math.pow(1000, px / w), k = Math.min(nb - 1, Math.round(f0 / r.binHz)), y = h - Math.max(0, Math.min(1, (db[k] + 120) / 120)) * h; px ? g.lineTo(px, y) : g.moveTo(px, y); } g.stroke();
    g.fillStyle = '#9ab'; g.font = '10px sans-serif'; for (const hz of [50, 100, 500, 1000, 5000, 10000]) { const x = w * Math.log(hz / 20) / Math.log(1000); g.fillText(hz >= 1000 ? hz / 1000 + 'k' : hz, x, h - 2); g.fillRect(x, 0, 1, h); }
    say('Measured.');
  }

  // ---------------------------------------------------------------- WAV export (with markers)
  function encodeWav(chs, sr, bits, dither, markers, extra) {
    const n = chs[0].length, nc = chs.length, bps = bits / 8, dataBytes = n * nc * bps, float = bits === 32, parts = [];
    const meta = D.wavMetaChunks({ markers: markers || [], regions: extra?.regions || [], loop: extra?.loop || null, sr });
    parts.push(globalThis.HmpWavHeader.make({ frames: n, rate: sr, channels: nc, bits, float, extra: (dataBytes & 1) + meta.length }).buffer);   // hmp-wav-header.js
    const rand = D.rng(12345), CH = 1 << 16, nss = chs.map(() => ({ e1: 0, e2: 0 })), dm = dither && bits < 32 ? dither : false;
    for (let a = 0; a < n; a += CH) {
      const m = Math.min(CH, n - a), buf = D.packPcm(chs.map(x => x.subarray(a, a + m)), m, bits, dm, rand, nss);   // hmp-audio-dsp.js: the one PCM packing routine
      parts.push(buf);
    }
    if (dataBytes & 1) parts.push(new Uint8Array(1));
    if (meta.length) parts.push(meta);
    return new Blob(parts, { type: 'audio/wav' });
  }
  function wavMeta(buf) { try { const v = new DataView(buf), ch = []; if (v.getUint32(0) !== 0x52494646) return null; let p = 12; while (p + 8 <= v.byteLength) { const id = String.fromCharCode(v.getUint8(p), v.getUint8(p + 1), v.getUint8(p + 2), v.getUint8(p + 3)), sz = v.getUint32(p + 4, true); if (id === 'cue ' || id === 'LIST' || id === 'smpl') ch.push({ id, data: new Uint8Array(buf, p + 8, Math.min(sz, buf.byteLength - p - 8)) }); p += 8 + sz + (sz & 1); } return D.parseWavMeta(ch); } catch { return null; } }
  function download(blob, name) { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); }
  function saveWav() {
    const blob = encodeWav(S.chs, S.sr, +$('ae-bits').value, $('ae-dither').checked ? ($('ae-dkind').value === 'shaped' ? 'shaped' : true) : false, S.markers, { regions: S.regions, loop: S.loop }); const name = S.name.replace(/[\\/:*?"<>|]/g, '_') + '-edited.wav';
    download(blob, name); S.dirty = false; say('Saved ' + name + ' (' + (blob.size / 1048576).toFixed(1) + ' MB).');
    return blob;
  }

  // ---------------------------------------------------------------- editing commands
  const need = () => !!S.chs && !S.worker && !S.locked;
  function doCopy() { if (!need() || !hasSel()) return; S.clip = S.chs.map(x => x.slice(S.sel[0], S.sel[1])); syncButtons(); say('Copied ' + fmtT((S.sel[1] - S.sel[0]) / S.sr) + '.'); }
  function doDelete(isCut) { if (!need() || !hasSel()) return; const [a, b] = S.sel; const del = (a2, b2) => { replaceRange(a2, b2, S.chs.map(() => new Float32Array(0)), { rec: { recipe: { t: isCut === true ? 'cut' : 'delete', run: del }, a: a2, b: b2 } }); return true; }; del(a, b); S.sel = [0, 0]; S.cursor = a; refreshAll(); say('Deleted. Undo is available.'); }
  function doCut() { if (!need() || !hasSel()) return; doCopy(); doDelete(true); say('Cut. Undo is available.'); }
  function doPaste(mix) {
    if (!need() || !S.clip) return; const a = hasSel() ? S.sel[0] : S.cursor, b = hasSel() ? S.sel[1] : S.cursor, clip = S.clip, nc = S.chs.length;
    const data = S.chs.map((_, c) => clip[Math.min(c, clip.length - 1)]);
    if (mix) { const end = Math.min(len(), a + clip[0].length), n = Math.max(end - a, 0); if (!n) { say('Nothing to mix at the end of the sound.'); return; } const mx = (a2, b2) => { replaceRange(a2, b2, S.chs.map((x, c) => { const o = x.slice(a2, b2); for (let i = 0; i < o.length; i++) o[i] += data[c][i]; return o; }), { rec: { recipe: { t: 'mixpaste', run: mx }, a: a2, b: b2 } }); return true; }; mx(a, a + n); S.sel = [a, a + n]; }
    else { const pst = (a2, b2) => { replaceRange(a2, b2, data, { rec: { recipe: { t: 'paste', run: pst }, a: a2, b: b2 } }); return true; }; pst(a, b); S.sel = [a, a + clip[0].length]; S.cursor = a; }
    refreshAll(); say((mix ? 'Mixed in' : 'Pasted') + '. Undo is available.');
  }
  function doCrop() { if (!need() || !hasSel()) return; cropTo(S.sel[0], S.sel[1]); }
  function cropTo(a, b) { const L = len(); pushUndo({ whole: true, chs: S.chs, sr: S.sr, markers: S.markers.map(m => ({ ...m })), regions: S.regions.map(r => ({ ...r })), loop: S.loop ? { ...S.loop } : null, bytes: bytesOf(S.chs) }); S.chs = S.chs.map(x => x.slice(a, b)); S.markers = S.markers.filter(m => m.pos >= a && m.pos < b).map(m => ({ ...m, pos: m.pos - a })); S.regions = S.regions.filter(r => r.start >= a && r.end <= b).map(r => ({ ...r, start: r.start - a, end: r.end - a })); if (S.loop && !(S.loop.start >= a && S.loop.end <= b)) S.loop = null; else if (S.loop) S.loop = { start: S.loop.start - a, end: S.loop.end - a }; S.version++; OL?.record({ recipe: { t: 'crop', run: (a2, b2) => { cropTo(a2, b2); return true; } }, a, b, map: { crop: [a, b] } }); S.sel = [0, 0]; S.cursor = 0; S.start = 0; S.spp = fitSpp(); refreshAll(); say('Kept only the selection. Undo is available.'); }
  function doDup() { if (!need() || !hasSel()) return; const [a, b] = S.sel; const dup = (a2, b2) => { replaceRange(b2, b2, S.chs.map(x => x.slice(a2, b2)), { rec: { recipe: { t: 'duplicate', run: dup }, a: a2, b: b2 } }); return true; }; dup(a, b); S.sel = [b, b + (b - a)]; refreshAll(); say('Duplicated.'); }
  function doSilence() { if (!need() || !hasSel()) return; const [a, b] = S.sel; const sil = (a2, b2) => { replaceRange(a2, b2, S.chs.map(() => new Float32Array(b2 - a2)), { rec: { recipe: { t: 'silence', run: sil }, a: a2, b: b2 } }); return true; }; sil(a, b); refreshAll(); say('Selection silenced.'); }
  function doInsSil() { if (!need()) return; const n = Math.round(Math.min(600, Math.max(0.01, Number($('ae-silen').value) || 1)) * S.sr), a = hasSel() ? S.sel[0] : S.cursor; const ins = (a2) => { replaceRange(a2, a2, S.chs.map(() => new Float32Array(n)), { rec: { recipe: { t: 'insertSilence', n, run: ins }, a: a2, b: a2 } }); return true; }; ins(a); S.sel = [a, a + n]; refreshAll(); say('Inserted ' + fmtT(n / S.sr) + ' of silence.'); }

  // ---------------------------------------------------------------- events
  const cv = $('ae-canvas'); let drag = null;
  cv.addEventListener('pointerdown', e => {
    if (!S.chs) return; cv.focus(); cv.setPointerCapture(e.pointerId); const r = cv.getBoundingClientRect(), s = snapZero(sampleAtX(e.clientX - r.left)), fy = (r.bottom - e.clientY) / (r.height - 18);
    if (e.shiftKey && (hasSel() || S.cursor !== s)) { const anchor = hasSel() ? (Math.abs(s - S.sel[0]) < Math.abs(s - S.sel[1]) ? S.sel[1] : S.sel[0]) : S.cursor; drag = { anchor }; S.sel = [Math.min(anchor, s), Math.max(anchor, s)]; }
    else { drag = { anchor: s, y0: fy }; S.sel = [0, 0]; S.cursor = s; S.selF = null; }
    draw();
  });
  cv.addEventListener('pointermove', e => {
    if (!drag) return; const r = cv.getBoundingClientRect(), s = snapZero(sampleAtX(e.clientX - r.left)); if (Math.abs(s - drag.anchor) >= 1) { S.sel = [Math.min(drag.anchor, s), Math.max(drag.anchor, s)]; S.cursor = S.sel[0]; }
    if ($('ae-view').value === 'spec' && drag.y0 !== undefined) { const f1 = drag.y0 * S.sr / 2, f2 = (r.bottom - e.clientY) / (r.height - 18) * S.sr / 2; S.selF = [Math.max(0, Math.min(f1, f2)), Math.min(S.sr / 2, Math.max(f1, f2))]; }
    draw(); syncButtons();
  });
  cv.addEventListener('pointerup', () => { drag = null; if (curId === 'spectralEdit' && S.selF) showFx('spectralEdit'); syncButtons(); });
  const ampAt = (y, z) => { if ($('ae-view').value !== 'wave') return; const ch = cv.clientHeight || 260, laneH = (ch - 18) / S.chs.length, k = Math.max(0, Math.min(S.chs.length - 1, Math.floor((y - 18) / laneH))), frac = Math.max(0, Math.min(1, 1 - (y - 18 - k * laneH) / laneH)), [u0, u1] = S.az || [0, 1], L = u1 - u0, us = u0 + frac * L, nL = Math.max(1 / 64, Math.min(1, L / z)); let a = us - frac * nL, b = a + nL; if (a < 0) { b -= a; a = 0; } if (b > 1) { a = Math.max(0, a - (b - 1)); b = 1; } S.az = (a < 1e-6 && b > 1 - 1e-6) ? null : [a, b]; };
  const wheelDy = e => { let dy = e.deltaY; if (!dy && e.shiftKey) dy = e.deltaX; if (e.deltaMode === 1) dy *= 40; else if (e.deltaMode === 2) dy *= 400; return dy; };
  // same convention as the mp3 viewer: wheel on the picture zooms time and height at the pointer, on the left scale only height, on the ruler only time; Shift+wheel scrolls sideways
  cv.addEventListener('wheel', e => { e.preventDefault(); if (!S.chs) return; const dy = wheelDy(e); if (!dy) return; const r = cv.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
    if (e.shiftKey) { S.start += Math.sign(dy) * W() * S.spp * 0.15; clampView(); draw(); return; }
    const z = Math.exp(-Math.max(-300, Math.min(300, dy)) * .0016); if (y >= 18) ampAt(y, z); zoomAt(1 / z, S.start + x * S.spp); }, { passive: false });
  { const ax = $('ae-axis'); let dr = null;
    ax.addEventListener('wheel', e => { e.preventDefault(); if (!S.chs) return; const dy = wheelDy(e); if (!dy) return; const r = ax.getBoundingClientRect(); ampAt(Math.max(18, e.clientY - r.top), Math.exp(-Math.max(-300, Math.min(300, dy)) * .0016)); draw(); }, { passive: false });
    ax.addEventListener('dblclick', () => { S.az = null; draw(); });
    ax.addEventListener('pointerdown', e => { if (S.az) { dr = { y: e.clientY, az: [...S.az] }; try { ax.setPointerCapture(e.pointerId); } catch { } } });
    ax.addEventListener('pointermove', e => { if (!dr) return; const ch = cv.clientHeight || 260, L = dr.az[1] - dr.az[0], d = (e.clientY - dr.y) / ((ch - 18) / S.chs.length) * L; let a = dr.az[0] + d, b = a + L; if (a < 0) { a = 0; b = L; } if (b > 1) { b = 1; a = 1 - L; } S.az = [a, b]; draw(); });
    ax.addEventListener('pointerup', () => { dr = null; }); }
  $('ae-scroll').oninput = e => { const maxStart = Math.max(0, len() - W() * S.spp); S.start = maxStart * e.target.value / 1000; draw(); };
  const NUDGE_S = 0.01; // Alt+Left / Alt+Right move the selection (or the cursor) by 10 ms
  function nudge(dir) { const d = Math.max(1, Math.round(S.sr * NUDGE_S)) * dir, n = len(); if (hasSel()) { const w = S.sel[1] - S.sel[0], a = Math.max(0, Math.min(n - w, S.sel[0] + d)); S.sel = [a, a + w]; S.cursor = a; } else S.cursor = Math.max(0, Math.min(n, S.cursor + d)); if (S.cursor < S.start || S.cursor > S.start + W() * S.spp) S.start = Math.max(0, S.cursor - W() * S.spp / 2); clampView(); draw(); syncButtons(); }
  // One key table for the waveform and for the rest of the editor (see the dialog handler below). Returns true when it used the key.
  function editorKey(e) {
    if (!S.chs) return false; const k = e.key, kl = k.toLowerCase(), ctrl = e.ctrlKey || e.metaKey; let used = true;
    if (ctrl && kl === 'z' && !e.shiftKey) undoRedo(true); else if (ctrl && (kl === 'y' || (kl === 'z' && e.shiftKey))) undoRedo(false);
    else if (ctrl && kl === 's') { if (!$('ae-save').disabled) saveWav(); }
    else if (ctrl && kl === 'd') doDup();
    else if (ctrl && kl === 'x') doCut(); else if (ctrl && kl === 'c') doCopy(); else if (ctrl && kl === 'v') doPaste(e.shiftKey); else if (ctrl && kl === 'a') { S.sel = [0, len()]; refreshAll(); }
    else if (e.altKey && !ctrl && (k === 'ArrowLeft' || k === 'ArrowRight')) nudge(k === 'ArrowLeft' ? -1 : 1);
    else if (e.altKey || (ctrl && !/^Arrow/.test(k))) used = false;
    else if (k === 'Delete' || k === 'Backspace') doDelete(); else if (k === ' ') play(); else if (k === '+' || k === '=') zoomAt(0.5); else if (k === '-') zoomAt(2);
    else if (k === 'm' || k === 'M') addMarker(); else if (k === 'Home') { S.cursor = 0; S.sel = [0, 0]; S.start = 0; draw(); } else if (k === 'End') { S.cursor = len(); S.sel = [0, 0]; S.start = Math.max(0, len() - W() * S.spp); draw(); }
    else if (k === 'ArrowLeft' || k === 'ArrowRight') { const step = Math.max(1, Math.round(S.spp * (ctrl ? 100 : 10))) * (k === 'ArrowLeft' ? -1 : 1), np = Math.max(0, Math.min(len(), S.cursor + step));
      if (e.shiftKey) { const anchor = hasSel() ? (S.cursor === S.sel[0] ? S.sel[1] : S.sel[0]) : S.cursor; S.sel = [Math.min(anchor, np), Math.max(anchor, np)]; S.cursor = np; if (S.sel[0] === S.sel[1]) S.sel = [0, 0]; } else { S.sel = [0, 0]; S.cursor = np; }
      if (S.cursor < S.start || S.cursor > S.start + W() * S.spp) S.start = Math.max(0, S.cursor - W() * S.spp / 2); clampView(); draw(); syncButtons(); }
    else used = false;
    return used;
  }
  cv.addEventListener('keydown', e => { if (editorKey(e)) { e.preventDefault(); e.stopPropagation(); } });
  // The same keys work anywhere in the editor, except while typing in a field. A focused button / link / slider keeps its own Space, Enter and arrows.
  dlg.addEventListener('keydown', e => {
    if (e.defaultPrevented || e.isComposing || !S.chs || e.target === cv || (globalThis.HmpEditorShortcuts ? HmpEditorShortcuts.typing(e) : /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || e.target.isContentEditable)) return;
    const t = e.target, ctrl = e.ctrlKey || e.metaKey, kl = e.key.toLowerCase(), own = t.closest?.('button,summary,a,input,select,svg,.eq-param,.cv-box,#ae-axis,#ae-scroll');
    if (ctrl) { if (!['z', 'y', 's', 'd', 'x', 'c', 'v', 'a'].includes(kl)) return; if (['x', 'c', 'a'].includes(kl) && (t.closest?.('.eq-param,.cv-box') || String(getSelection()).length)) return; if (kl === 'v' && t.closest?.('.eq-param,.cv-box')) return; }
    else if (e.altKey) { if (!/^Arrow(Left|Right)$/.test(e.key) || own) return; }
    else if (own || !['Delete', 'Backspace', ' ', '+', '=', '-', 'Home', 'End'].includes(e.key)) return;
    if (editorKey(e)) e.preventDefault();
  });
  function addMarker() { if (!S.chs) return; S.markers.push({ pos: S.cursor, label: 'Marker ' + (S.markers.length + 1) }); S.version += 0; refreshAll(); say('Marker added at ' + fmtT(S.cursor / S.sr) + '.'); }
  $('ae-mk-add').onclick = addMarker; $('ae-mk-clear').onclick = () => { S.markers = []; refreshAll(); };
  $('ae-mk-export').onclick = () => download(new Blob([S.markers.slice().sort((a, b) => a.pos - b.pos).map(m => (m.pos / S.sr).toFixed(6) + '\t' + (m.pos / S.sr).toFixed(6) + '\t' + m.label).join('\n') + '\n'], { type: 'text/plain' }), S.name + '-markers.txt');
  $('ae-open').onclick = () => $('ae-file').click(); $('ae-file').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) void openFile(f); };
  $('ae-undo').onclick = () => undoRedo(true); $('ae-redo').onclick = () => undoRedo(false);
  $('ae-play').onclick = play; $('ae-stop').onclick = stopPlay; $('ae-cut').onclick = doCut; $('ae-copy').onclick = doCopy; $('ae-paste').onclick = () => doPaste(false); $('ae-mixpaste').onclick = () => doPaste(true);
  $('ae-del').onclick = doDelete; $('ae-crop').onclick = doCrop; $('ae-dup').onclick = doDup; $('ae-sil').onclick = doSilence; $('ae-inssil').onclick = doInsSil; $('ae-all').onclick = () => { S.sel = [0, len()]; refreshAll(); };
  $('ae-zin').onclick = () => zoomAt(0.5); $('ae-zout').onclick = () => zoomAt(2); $('ae-zfit').onclick = () => { S.spp = fitSpp(); S.start = 0; clampView(); draw(); };
  $('ae-zsel').onclick = () => { if (hasSel()) { S.spp = Math.max(1 / 32, (S.sel[1] - S.sel[0]) / W()); S.start = S.sel[0]; clampView(); draw(); } }; $('ae-z1').onclick = () => { S.spp = 1 / 24; const c = hasSel() ? S.sel[0] : S.cursor; S.start = c - W() * S.spp / 2; clampView(); draw(); };
  $('ae-view').onchange = draw; $('ae-save').onclick = saveWav; $('ae-an-run').onclick = analyze;
  $('ae-fx').onchange = () => { const v = $('ae-fx').value; if (v === '__expr') { $('ae-fx').value = curId; exprPanel?.focus('fx'); return; } showFx(v); revealFx(); };
  $('ae-preview').onclick = () => previewFx(false); $('ae-hear-orig').onclick = () => previewFx(true); $('ae-fx-cancel').onclick = cancelWorker;
  $('ae-fx-apply').onclick = () => applyEffect(curId, { ...curParams });
  $('ae-fx-learn').onclick = async () => { if (!hasSel()) { say('Select a quiet part that contains only the noise first.'); return; } const cps = S.chs.map(x => x.slice(S.sel[0], S.sel[1])); try { const r = await runWorker({ type: 'learn', sr: S.sr, chs: cps }, cps.map(x => x.buffer)); S.profile = r.profile; say('Noise learned from ' + fmtT((S.sel[1] - S.sel[0]) / S.sr) + '. Now select the sound to clean and press Apply.'); } catch (e) { say(e.cancelled ? 'Cancelled.' : e.message); } };
  const chainText = () => S.chain.length ? S.chain.map(c => D.EFFECTS[c.id].name).join(' → ') : 'empty';
  $('ae-fx-chain').onclick = () => { S.chain.push({ id: curId, params: { ...curParams } }); $('ae-chain-list').textContent = chainText(); syncButtons(); say('Added to the chain.'); };
  $('ae-chain-clear').onclick = () => { S.chain = []; $('ae-chain-list').textContent = 'empty'; syncButtons(); };
  $('ae-chain-run').onclick = async () => { for (const c of S.chain) { if (!await applyEffect(c.id, c.params)) return; } say('Chain applied (' + S.chain.length + ' steps).'); };
  $('ae-preset-save').onclick = () => { const name = prompt('Name for this preset'); if (!name) return; const p = loadPresets(); p[name] = { ...curParams }; localStorage.setItem(presetKey(), JSON.stringify(p)); listPresets(); $('ae-preset').value = name; };
  $('ae-preset-load').onclick = () => { const p = loadPresets()[$('ae-preset').value]; if (p) showFx(curId, { ...D.defaultsOf(curId), ...p }); else say('Choose a preset from the list first.'); };
  $('ae-preset-del').onclick = () => { const k = $('ae-preset').value; if (!k) { say('Choose a preset from the list first.'); return; } const p = loadPresets(); delete p[k]; localStorage.setItem(presetKey(), JSON.stringify(p)); listPresets(); say('Deleted the preset "' + k + '".'); };
  $('ae-fx-reset').onclick = () => { showFx(curId); $('ae-eq-reset')?.click(); say('Settings are back to their starting values.'); };
  const envCtl = { active: () => curId === 'envelope' && !!S.chs, range, view: () => ({ start: S.start, spp: S.spp, sr: S.sr, rulerH: 18, w: W(), h: $('ae-canvas').clientHeight }), getText: () => globalThis.HmpCurveEditor ? globalThis.HmpCurveEditor.toText(curParams.curve, selSeconds()) : (curParams.points || ''), setText: t => { curParams.points = t; curParams.curve = globalThis.HmpCurveEditor.fromText(t, selSeconds(), -60, 12); globalThis.HmpCurveEditor.refreshAll(); }, redraw: () => draw() };
  $('ae-canvas').addEventListener('pointerup', () => globalThis.HmpCurveEditor?.refreshAll()); // the graph's time axis follows the selection
  globalThis.HmpAudioEnv?.install($('ae-canvas'), envCtl);
  $('ae-rg-add').onclick = () => { if (!hasSel()) { say('Select a part first.'); return; } S.regions.push({ start: S.sel[0], end: S.sel[1], label: 'Region ' + (S.regions.length + 1) }); S.dirty = true; refreshAll(); say('Region added. It is saved inside the WAV file.'); };
  $('ae-lp-set').onclick = () => { if (!hasSel()) { say('Select a part first.'); return; } S.loop = { start: S.sel[0], end: S.sel[1] }; S.dirty = true; refreshAll(); say('Loop set. It is saved inside the WAV file (for samplers).'); };
  $('ae-lp-clear').onclick = () => { S.loop = null; S.regions = []; refreshAll(); };
  $('ae-split').onclick = async () => {
    if (!S.chs) return; const thr = Number(prompt('Split where the sound stays quieter than how many dB? (for example -50)', '-50')); if (!isFinite(thr)) return; const minMs = Number(prompt('...for at least how many milliseconds?', '800')); if (!isFinite(minMs) || minMs < 20) return;
    const spans = D.findSilence(S.chs, D.dbToLin(Math.min(-10, Math.max(-90, thr))), Math.round(minMs * S.sr / 1000)); if (!spans.length) { say('No silences found, so nothing to split. Try a higher dB value or a shorter time.'); return; }
    const cuts = [0, ...spans.map(([a, b]) => Math.round((a + b) / 2)), len()], files = []; for (let i = 0; i + 1 < cuts.length; i++) if (cuts[i + 1] - cuts[i] > S.sr * 0.3) { const blob = encodeWav(S.chs.map(x => x.subarray(cuts[i], cuts[i + 1])), S.sr, +$('ae-bits').value, $('ae-dither').checked ? ($('ae-dkind').value === 'shaped' ? 'shaped' : true) : false, null); files.push({ name: S.name.replace(/[\\/:*?"<>|]/g, '_') + '-part' + String(files.length + 1).padStart(3, '0') + '.wav', data: new Uint8Array(await blob.arrayBuffer()) }); }
    download(D.zipStore(files), S.name + '-split.zip'); say('Saved ' + files.length + ' files in one zip.');
  };
  // generators
  let genVals = {}, genKind = 'tone';
  for (const [k, g] of Object.entries(D.GENERATORS)) $('ae-gen-kind').append(new Option(g.name, k));
  function showGen() { genKind = $('ae-gen-kind').value; genVals = D.defaultsOf(genKind); paramControls($('ae-gen-params'), D.GENERATORS[genKind].params, genVals, () => { }); }
  $('ae-gen-kind').append(new Option('Expression… (make sound from a formula)', '__expr'));
  $('ae-gen-kind').onchange = () => { if ($('ae-gen-kind').value === '__expr') { $('ae-gen-kind').value = genKind; exprPanel?.focus('gen'); return; } showGen(); }; showGen();
  $('ae-gen-go').onclick = () => { const data = D.generate(genKind, S.sr || 48000, genVals, D.rng(Date.now() & 0xffff)); if (!S.chs) { load([data[0]], 48000, 'generated'); return; } const a = hasSel() ? S.sel[1] : S.cursor; const gen = (a2) => { replaceRange(a2, a2, S.chs.map((_, c) => data[Math.min(c, data.length - 1)]), { rec: { recipe: { t: 'generate', n: data[0].length, run: gen }, a: a2, b: a2 + data[0].length } }); return true; }; gen(a); S.sel = [a, a + data[0].length]; refreshAll(); say('Inserted ' + D.GENERATORS[genKind].name + '.'); };
  // batch
  $('ae-batch-files').onchange = async e => {
    const files = [...e.target.files]; e.target.value = ''; if (!files.length || !S.chain.length) { say('Add effects to the chain first.'); return; } const out = $('ae-batch-out'); out.textContent = '';
    for (const f of files) {
      try { out.textContent += f.name + ': working…\n'; const r = await decodeFile(f); let chs = r.chs, sr = r.sr;
        for (const step of S.chain) { const fx = D.EFFECTS[step.id]; if (fx.wholeFile && step.id === 'resample') { const rr = await runWorker({ type: 'run', effect: 'resample', params: step.params, sr, chs }, chs.map(x => x.buffer)); chs = rr.chs; sr = rr.sr; continue; }
          const sent = chs.map(x => x.slice()), rr = await runWorker({ type: 'run', effect: step.id, params: step.params, sr, chs: sent, profile: S.profile }, sent.map(x => x.buffer)); if (rr.chs) { const L = rr.length, tail = rr.chs[0].length - L; chs = rr.chs; } }
        download(encodeWav(chs, sr, +$('ae-bits').value, $('ae-dither').checked), f.name.replace(/\.[^.]+$/, '') + '-processed.wav'); out.textContent += '  done\n'; }
      catch (err) { out.textContent += '  skipped (' + (/very long/.test(err.message) ? err.message : 'could not be processed') + ')\n'; }
    }
  };

  // ---------------------------------------------------------------- open/close
  async function confirmClose() { return !S.dirty || confirm('You have unsaved changes in the audio editor. Close anyway?'); }
  $('ae-close').onclick = async () => { if (await confirmClose()) dlg.close(); };
  // The editor is a normal (non-modal) panel like the media editor: Escape closes it (asking first when there are unsaved edits), typing in a field only leaves the field.
  const requestClose = async () => { if (await confirmClose()) dlg.close(); };
  dlg.addEventListener('keydown', e => { if (e.key !== 'Escape' || e.defaultPrevented) return; e.preventDefault(); if (/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) { e.target.blur(); return; } void requestClose(); });
  document.addEventListener('keydown', e => { if (e.key !== 'Escape' || e.defaultPrevented || !dlg.open || dlg.contains(e.target) || e.target.closest?.('dialog')) return; e.preventDefault(); void requestClose(); });
  dlg.addEventListener('cancel', e => { if (S.dirty) { e.preventDefault(); void confirmClose().then(ok => { if (ok) dlg.close(); }); } });
  dlg.addEventListener('close', () => { stopPlay(); cancelWorker(); exprPanel?.stop(); if (!S.onApply) { /* keep standalone session for reopen */ } });
  $('ae-apply-clip').onclick = async () => { if (!S.onApply || !dlg.open || !S.chs) return; const blob = encodeWav(S.chs, S.sr, 32, false, null); say('Sending to the video editor…'); try { await S.onApply(new File([blob], S.name + '-edited.wav', { type: 'audio/wav' })); S.dirty = false; dlg.close(); } catch (e) { say('Could not send the sound to the video editor.'); } };
  window.addEventListener('resize', () => { if (dlg.open) refreshAll(); }); window.addEventListener('beforeunload', e => { if (dlg.open && S.dirty) e.preventDefault(); });
  // ---------------------------------------------------------------- Expression panel (formula effects and generator, see hmp-audio-expr.js)
  if (globalThis.HmpAudioExpr) {
    const exprParams = j => ({ expr: j.expr, gainDb: j.gainDb, seed: j.seed, clamp: j.clamp });
    const withProg = async (onProg, fn) => { S.progCb = onProg; try { return await fn(); } finally { S.progCb = null; } };
    const exprHost = {
      id: 'ae', say, hasDoc: () => !!S.chs, busy: () => !!S.worker, cancel: () => cancelWorker(),
      async run(j, onProg) {
        if (j.mode === 'fx') { const ok = await withProg(onProg, () => applyEffect('expr', exprParams(j))); return { ok }; }
        const noDoc = !S.chs, sr = noDoc ? j.sr : S.sr, nch = noDoc ? j.nch : S.chs.length; let n = Math.round(j.dur * sr), a = 0, b = 0;
        if (!noDoc) { const L = len(); a = hasSel() ? S.sel[0] : Math.min(S.cursor, L); if (hasSel() && j.place !== 'insert') n = S.sel[1] - S.sel[0]; b = j.place === 'insert' ? a : Math.min(L, a + n); }
        if (n * nch + (noDoc ? 0 : len() * nch) > MAX_SAMPLES) { say('That is too long for this editor. Use a shorter length, or open a long file in the long audio editor.'); return { ok: false }; }
        say('Making sound from the formula…');
        let r; try { r = await withProg(onProg, () => runWorker({ type: 'gen', ...exprParams(j), sr, nch, n })); } catch (e) { if (e.cancelled) { say('Cancelled. Nothing was changed.'); return { ok: false }; } throw e; }
        let data = r.chs;
        if (noDoc) { load(data, sr, 'generated'); say('Made ' + fmtT(n / sr) + ' of sound from the formula.'); return { ok: true, bad: r.bad }; }
        if (j.place === 'mix') data = S.chs.map((x, c) => { const o = x.slice(a, b), g = data[c]; for (let i = 0; i < o.length; i++) o[i] += g[i]; return o; });
        { const mixed = j.place === 'mix', raw = r.chs, gx = (a2, b2) => { replaceRange(a2, b2, mixed ? S.chs.map((x, c) => { const o = x.slice(a2, b2), g = raw[c]; for (let i = 0; i < o.length; i++) o[i] += g[i]; return o; }) : raw, { rec: { recipe: { t: 'generate', n: raw[0].length, run: gx }, a: a2, b: mixed || j.place === 'replace' ? b2 : a2 + raw[0].length } }); return true; }; gx(a, b); } S.sel = [a, a + data[0].length]; S.cursor = a; refreshAll();
        say((j.place === 'mix' ? 'Mixed in ' : j.place === 'replace' ? 'Replaced with ' : 'Inserted ') + fmtT(n / sr) + ' of sound from the formula' + (r.bad ? ' (' + r.bad + ' invalid values were replaced by silence)' : '') + '. Undo is available.');
        return { ok: true, bad: r.bad };
      },
      async preview(j, onProg) {
        const sr = S.chs ? S.sr : j.sr;
        if (j.mode === 'gen') { const nch = S.chs ? S.chs.length : j.nch, r = await withProg(onProg, () => runWorker({ type: 'gen', ...exprParams(j), sr, nch, n: Math.round(Math.min(2, j.dur) * sr) })); return { chs: r.chs, sr }; }
        const [a0, b0] = range(), idx = activeChannels(), b = Math.min(b0, a0 + Math.round(S.sr * 2)); if (b - a0 < 2) { say('Select some sound first.'); return null; }
        const cps = copyRange(a0, b, idx), r = await withProg(onProg, () => runWorker({ type: 'run', effect: 'expr', params: { ...D.defaultsOf('expr'), ...exprParams(j) }, sr: S.sr, chs: cps, total: b0 - a0, offset: 0 }, cps.map(x => x.buffer)));
        return { chs: S.chs.map((x, c) => { const k = idx.indexOf(c); return k >= 0 ? r.chs[k] : x.slice(a0, a0 + r.chs[0].length); }), sr: S.sr };
      },
    };
    exprPanel = globalThis.HmpAudioExpr.mount((() => { const h = document.createElement('div'); $('ae-an-run').closest('details').before(h); return h; })(), exprHost);
  }
  buildFxSelect(); showFx('amplify');

  globalThis.hmpTools?.register('audio-editor', { open() { refreshAll(); }, close() { stopPlay(); cancelWorker(); exprPanel?.stop(); }, beforeClose: () => confirmClose() });
  // test / integration surface
  globalThis.hmpAudioEdit = {
    open(o) { if (!dlg.open) dlg.show(); if (o?.channels) load(o.channels, o.sampleRate, o.name, { onApply: o.onApply }); refreshAll(); },
    decodeFile, state: S, refresh: refreshAll, encodeWav, applyEffect, replaceRange, undoRedo, runWorker, analyze, draw,
  };
  function load0() { }
  void load0;
  if (globalThis.HmpAudioOpLog) {
    OL = globalThis.HmpAudioOpLog.attach({
      dlg, mainSel: '.ae-main', sideSel: '.ae-side', sr: () => S.sr, say, depth: () => S.undo.length, frames: () => len(), busy: () => !!S.worker || S.locked, draw, refresh: () => refreshAll(),
      getMarks: () => ({ markers: S.markers, regions: S.regions, loop: S.loop }), setMarks: m => { S.markers = m.markers; S.regions = m.regions; S.loop = m.loop; draw(); },
      lock: b => { S.locked = b; syncButtons(); },
      async rollbackTo(d) { while (S.undo.length > d) undoRedo(true); },
      async replay(op, a, b) { OL.lastRec = null; let ok = false; try { ok = await op.recipe.run(a, b); } catch (e) { say(friendly(e.message || '')); } if (!ok) return null; return { map: OL.lastRec ? OL.lastRec.map : null }; },
    });
    if (globalThis.HmpAudioSpec) SP = globalThis.HmpAudioSpec.attach({ dlg, grid: OL.wrap, mount: dlg.querySelector('.ae-stick'), sr: () => S.sr, view: () => ({ start: S.start, spp: S.spp, w: W() }), frames: () => len(), read: async (a, n) => S.chs.map(x => x.subarray(a, a + n)), sel: () => S.sel, cursor: () => S.cursor, playAt: () => S.play?.at?.() ?? null, highlight: () => OL.highlight(), relayout: () => { dock(); draw(); } });
  }
})();
