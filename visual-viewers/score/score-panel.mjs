// HMP score editor panel (non-modal, docked like the audio editor). MIT.
// Editing works on any score size: the file stays read-only, edits live in a sparse overlay (score-store.mjs) and Save streams a new file.
import { BLOCK, CLEFS, normalizeScore, resolveStates, emptyScore, midiOf, parsePitch, STEPS, KINDS, HEADS, DYNAMICS, cloneJSON, evTicks, keyAlters, beatTicks, capacity } from './score-model.mjs?v=ea6c3712';
import { migrateTempo } from './score-tempo.mjs?v=507b4aff';
import { mountKeys } from './score-panel-keys.mjs?v=079786fe';
import { QA_INFO } from './score-accidentals.mjs?v=d8381332';
import { ScoreEditor } from './score-editor.mjs?v=d46cf6e4';
import { ScoreStore } from './score-store.mjs?v=5e294033';
import { dialogKeys, shut } from './score-dialog-keys.mjs';
import { openForm, renderInspector, SCORE_FIELDS, PAGE_FIELDS, STAFF_FIELDS, MEASURE_FIELDS, ART_GROUPS, ART_NAMES, GM, CLEF_IDS, clefName, setPath, getPath } from './score-dialogs.mjs?v=5a0a45b9';
import { mountPiano } from './score-piano.mjs?v=dddff8bc';
import * as MIDI from './score-midi.mjs?v=f970a4e6';
import { createPlayback } from './score-play.mjs?v=99ac30b4';
import { startViewHost, MSG_INPAGE } from './score-view-host.mjs?v=f15c6928';
import { mountStaffTools } from './score-staves-ui.mjs?v=3f759a93';
import { mountAccPalette } from './score-panel-acc.mjs?v=3be9be4e';
import { DUR_ICON, durBox } from './score-acc-icons.mjs?v=9869a5d8';
import { mountControlsUi } from './score-panel-ctl.mjs?v=c71f464a';
import { mountChordStrip } from './score-panel-chords.mjs?v=d802a759';
import { mountEditTools } from './score-panel-tools.mjs?v=fe93a1b9';
import { mountObjectsUi } from './score-objects-ui.mjs?v=a4482f73';
import { scoreToXml } from './score-xml.mjs?v=61aac6c8';
import { gracePalette, graceKey } from './score-panel-grace.mjs?v=994eb582';
import { ornKey, ORN_GROUPS, ORN_LINES } from './score-panel-orn.mjs?v=2ffcce7c';
import { CONVERT_EXT, convertToHmpscore } from './score-convert.mjs?v=a24d7cf8';

const FONT_URL = new URL('../../assets/fonts/Bravura.woff2', import.meta.url).href;
const KEYS = ['C♭ (7♭)', 'G♭ (6♭)', 'D♭ (5♭)', 'A♭ (4♭)', 'E♭ (3♭)', 'B♭ (2♭)', 'F (1♭)', 'C (none)', 'G (1♯)', 'D (2♯)', 'A (3♯)', 'E (4♯)', 'B (5♯)', 'F♯ (6♯)', 'C♯ (7♯)'];
const TIMES = ['2/4', '3/4', '4/4', '5/4', '6/8', '9/8', '12/8', '2/2', '3/8', '7/8'];
const ICO = (k, h = 22) => { const ic = DUR_ICON[k], b = durBox(k, h); return `<span aria-hidden="true" style="display:inline-block;vertical-align:middle;height:${b.h}px;width:${b.w}px;background:currentColor;-webkit-mask:url('${ic[0]}') center/contain no-repeat;mask:url('${ic[0]}') center/contain no-repeat"></span>`; }; // images, not font glyphs
const DUR = [[64, '64th', '1'], [32, '32nd', '2'], [16, '16th', '3'], [8, 'Eighth', '4'], [4, 'Quarter', '5'], [2, 'Half', '6'], [1, 'Whole', '7']];
const MAX_EXPORT = 6000;
const TEMPI = [['Grave', 40], ['Largo', 50], ['Adagio', 66], ['Andante', 80], ['Moderato', 100], ['Allegretto', 112], ['Allegro', 132], ['Vivace', 160], ['Presto', 180]];
const WORDS = ['dolce', 'cantabile', 'legato', 'staccato', 'espressivo', 'cresc.', 'dim.', 'rit.', 'accel.', 'a tempo', 'pizz.', 'arco', 'tutti', 'solo', 'con sord.', 'senza sord.', 'simile', 'rall.', 'molto', 'poco a poco'];
const FLOW = [['coda', 'Coda'], ['segno', 'Segno'], ['tocoda', 'To Coda'], ['fine', 'Fine'], ['dc', 'D.C.'], ['ds', 'D.S.'], ['dcalfine', 'D.C. al Fine'], ['dsalfine', 'D.S. al Fine'], ['dcalcoda', 'D.C. al Coda'], ['dsalcoda', 'D.S. al Coda'], ['capo', 'Capo']];
const LINES = [['ottava', { n: 8 }, '8va'], ['ottava', { n: -8 }, '8vb'], ['ottava', { n: 15 }, '15ma'], ['ottava', { n: -15 }, '15mb'], ['hairpin', { dir: '<' }, 'Crescendo'], ['hairpin', { dir: '>' }, 'Diminuendo'], ['trill', {}, 'Trill line'], ['pedal', { style: 'ped' }, 'Pedal'], ['pedal', { style: 'line' }, 'Pedal line'], ['gliss', {}, 'Glissando'], ['gliss', { wavy: 1 }, 'Wavy glissando'], ['tremolo', { n: 3 }, 'Tremolo between notes'], ['bracket', { txt: '' }, 'Text bracket'], ['volta', { txt: '1.' }, 'Ending 1'], ['volta', { txt: '2.' }, 'Ending 2'], ['slurx', {}, 'Extra slur'], ['slurx', { phrase: 1 }, 'Phrase mark'], ['lyricx', {}, 'Lyric line']];
const ALL_DYN = ['ppp', 'pp', 'p', 'mp', 'mf', 'f', 'ff', 'fff', 'sf', 'sfz', 'sffz', 'fp', 'sfp', 'rfz', 'fz'];
const TUPLETS = [['', 'No tuplet'], ['3:2', 'Triplet'], ['5:4', 'Quintuplet'], ['6:4', 'Sextuplet'], ['7:4', 'Septuplet'], ['2:3', 'Duplet'], ['4:3', 'Quadruplet']];

const fmtMB = n => n < 1048576 ? Math.max(1, Math.round(n / 1024)) + ' KB' : (n / 1048576).toFixed(n > 1e7 ? 0 : 1) + ' MB';
const prune = o => { if (o && typeof o === 'object' && !Array.isArray(o)) { for (const k of Object.keys(o)) { prune(o[k]); if (o[k] && typeof o[k] === 'object' && !Array.isArray(o[k]) && !Object.keys(o[k]).length) delete o[k]; } } return o; };
// dotted-path patch -> top-level patch merged into copies of the old values
function groupPatch(patch, old) {
  const out = {}; for (const k of Object.keys(patch)) { const [top, ...rest] = k.split('.'); if (!rest.length) { out[top] = patch[k]; continue; } out[top] ??= cloneJSON(old[top] || {}); setPath(out[top], rest.join('.'), patch[k]); }
  for (const k of Object.keys(out)) { prune(out[k]); if (out[k] && typeof out[k] === 'object' && !Array.isArray(out[k]) && !Object.keys(out[k]).length) out[k] = undefined; }
  return out;
}

export function mountPanel(dlg) {
  dlg.innerHTML = `<div class="se-top"><div class="se-bar"><h2 id="se-title">Score editor</h2>
<button id="se-new" title="Start a blank score (Ctrl+Alt+N)">New</button><button id="se-open" title="Open a score or a MIDI file (Ctrl+O)">Open score…</button><button id="se-midi-in">Import MIDI…</button><input id="se-file" type="file" hidden accept=".hmpscore,.mid,.midi,.kar,.nwc,.nwctxt,.mxl,.musicxml,.mscx,.mscz,.gp,.gp3,.gp4,.gp5,.gpx,.musx">
<button id="se-save" title="Save the score (Ctrl+S)">Save score…</button><select id="se-export" aria-label="Export" title="Export the score. Ctrl+E saves a MIDI file right away."><option value="">Export…</option><option value="mid">MIDI file (.mid)</option><option value="xml">MusicXML (.musicxml)</option><option value="mscz">MuseScore 4 (.mscz)</option><option value="mscx">MuseScore 4 (.mscx)</option><option value="doc">Export score… (PDF, pictures, audio)</option><option value="png">This page as PNG</option><option value="svg">This page as SVG</option></select>
<button id="se-info" title="Title, composer and other details">Score info…</button><button id="se-dyn" title="How loud p, mf, f ... play">Dynamics…</button><button id="se-page" title="Paper, margins, fonts, parts">Page setup…</button><button id="se-mixer" title="Volume, pan and sound of each staff">Mixer…</button><button id="se-standBtn" title="Full-screen page view for playing from the screen">Music stand</button><button id="se-pianoBtn" title="Play notes in with a piano, MIDI keyboard, drums or guitar frets (Alt+P)">Piano…</button><button id="se-inspBtn" class="on" title="Show or hide the panel with the details of the selection (Alt+I)">Details panel</button><button id="se-close">Close</button></div>
<div class="se-bar se-tools" role="toolbar" aria-label="Editing"><span class="se-grp" role="group" aria-label="Edit"><button id="se-undo" disabled title="Undo (Ctrl+Z)">↶ Undo</button><button id="se-redo" disabled title="Redo (Ctrl+Shift+Z or Ctrl+Y)">↷ Redo</button><button id="se-del" disabled title="Delete the selected objects (Delete)">Delete</button><button id="se-props" disabled title="Settings of the selected object (Menu key, Shift+F10, or right-click an object)">Object settings…</button></span>
<span class="se-grp" role="group" aria-label="Play"><button id="se-play" title="Play from the cursor (Space)">▶ Play</button><button id="se-pause" disabled title="Pause">❚❚ Pause</button><button id="se-stop" title="Stop">■ Stop</button></span>
<span class="se-grp" role="group" aria-label="Bars"><button id="se-bprev" title="Previous bar (Ctrl+Left)" aria-label="Previous bar">◀ Bar</button><button id="se-bnext" title="Next bar (Ctrl+Right)" aria-label="Next bar">Bar ▶</button><button id="se-barline" title="End the bar here (key |)" aria-label="Bar line">Bar line |</button><label class="se-dim" title="Typed: you end each bar yourself with the | key, like NoteWorthy. Automatic: bars start by themselves when one is full and long notes are split and tied."><span>Bar lines</span> <select id="se-barmode" aria-label="Bar lines"><option value="typed">Typed (| key)</option><option value="auto">Automatic</option></select></label></span>
<span class="se-grp" role="group" aria-label="Note length and rest"><span class="se-dim">Length</span>${DUR.map(([d, n, k]) => `<button data-dur="${d}" title="${n} (key ${k})" aria-label="${n}">${ICO(d)}</button>`).join('')}
<button id="se-dot" title="Dot: press again for a double dot (key .). Shift+1 to 7 give dotted lengths." aria-label="Dot">${ICO('dot', 10)}</button><button id="se-rest" title="Rest (key R)" aria-label="Rest">${ICO('rest', 20)}</button></span>
<span class="se-grp" role="group" aria-label="Accidentals"><button id="se-sharp" title="Sharp (key +)" aria-label="Sharp">♯</button><button id="se-flat" title="Flat (key -)" aria-label="Flat">♭</button><button id="se-nat" title="Natural (key =)" aria-label="Natural">♮</button><span id="se-accs" role="group" aria-label="More accidentals: double, triple and quarter-tone signs" style="display:inline-flex;gap:2px"></span></span>
<span class="se-grp" role="group" aria-label="Ties, tuplets, voice"><button id="se-tie" title="Tie to the next note (key T)">Tie</button><button id="se-slur" title="Slur (key S)">Slur</button>
<select id="se-tuplet" aria-label="Tuplet" title="Tuplet">${TUPLETS.map(([v, n]) => `<option value="${v}">${n}</option>`).join('')}</select>
<button id="se-over" title="Overwrite mode (Insert key): new notes replace the ones they land on">Overwrite</button>
<label class="se-dim" title="Voice (Alt+1 to Alt+8)">Voice <select id="se-voice">${[1, 2, 3, 4, 5, 6, 7, 8].map(i => `<option value="${i - 1}">${i}</option>`).join('')}</select></label>
<label class="se-dim" title="A single click on the staff puts a note there"><input id="se-click" type="checkbox"> Click adds notes</label><label class="se-dim" title="Draw notes with a pen or finger; resting your palm is ignored"><input id="se-pen" type="checkbox"> Pen draws notes</label><button id="se-keys" type="button" title="Keyboard shortcuts (?)" aria-label="Keyboard shortcuts">? Keys</button></span>
<span class="se-grp" role="group" aria-label="View"><button id="se-zoomout" title="Smaller score (Ctrl+-)" aria-label="Zoom out">−</button><span id="se-zoomlbl" class="se-dim" title="Size of the score on screen (Ctrl+wheel, Ctrl+= and Ctrl+- also zoom)">100%</span><button id="se-zoomin" title="Bigger score (Ctrl+=)" aria-label="Zoom in">+</button><button id="se-tabsBtn" type="button" aria-haspopup="true" aria-expanded="false" aria-controls="se-popup" title="More tools: notes and marks, dynamics and tempo, text and lines, bars and repeats, staff and voices, edit (Ctrl+K)">More tools ▾</button></span></div>
<div class="se-bar" id="se-stv" role="toolbar" aria-label="Staves and hidden objects"></div></div>
<style>#dlg-score-editor button.armed{background:#b8860b;color:#fff;box-shadow:inset 0 0 0 2px #ffd54a}</style><p class="se-dim" id="se-arm-hint" role="status" hidden style="margin:2px 8px;color:#ffd54a"></p>
<div class="se-main"><div class="se-wrap" id="se-wrap"><div id="se-empty" style="position:absolute;inset:0;z-index:2;display:flex;align-items:center;justify-content:center;background:inherit"></div><div class="se-band" id="se-band" hidden></div></div><input class="se-scroll" id="se-scroll" type="range" min="0" max="0" value="0" aria-label="Scroll through the score"><aside class="se-insp" id="se-insp" aria-label="Details of the selection"></aside></div>
<div class="se-piano" id="se-piano" hidden></div>
<div class="se-statusrow"><span class="se-mode" id="se-mode" title="What a click or a key does right now"></span><div class="se-status" id="se-status" role="status" aria-live="polite">Choose New to start a blank score, or Open score / Import MIDI to load one.</div><button type="button" id="se-cancel" hidden style="flex:none;margin:2px 6px">Cancel</button></div>
<div class="se-popup" id="se-popup" hidden><div class="se-tabs" role="tablist" aria-label="Tool groups">${[['marks', 'Notes and marks'], ['dyn', 'Dynamics and tempo'], ['words', 'Text and lines'], ['measure', 'Bars and repeats'], ['staff', 'Staff and voices'], ['edit', 'Edit']].map(([k, n]) => `<button role="tab" data-tab="${k}" aria-selected="false" aria-controls="se-pal">${n}</button>`).join('')}</div><div class="se-bar se-pal" id="se-pal" hidden></div></div>
<details class="se-help" id="se-help"><summary>Keyboard and mouse help</summary><div class="se-helpbody">
<div><b>Everything works from the keyboard.</b> Press ? for the full list, grouped by task. Ctrl+K opens the tools popup (notes and marks, dynamics and tempo, text and lines, bars and repeats, staff and voices, edit). Tab moves on to the next control as usual; Ctrl+Left / Right change bar.</div>
<div><b>Bar lines</b><br>Bars are typed, like in NoteWorthy: nothing makes a bar for you. Keep typing and press | to end the bar (on a Korean keyboard: Shift + ₩). In the middle of a bar, | cuts the bar there for all staves. Backspace at the start of a bar takes the bar line away. A bar is as long as what you typed (a bar that does not match the time signature shows its length in orange; this is only a hint and is never printed). Edit tools → Fix bar lines re-bars a selection by the time signature. Switch “Bar lines” to Automatic for the old way.</div>
<div><b>Enter notes</b><br>Type A–G (Shift+letter adds to a chord). 1–7 set the length (1 = 64th … 7 = whole), Shift+1–7 the dotted length, . dots it (twice = double dot), R or 0 = rest. ' and , (or Shift+PageUp / PageDown, or Up / Down when nothing is selected) change the octave of the next note. + / - = sharp / flat (the chip shows “next: ♯”), = natural, * and / = quarter tones. T ties the last note to the next one, S slur, Ctrl+3 triplet, Alt+1 to 8 voices, Alt+R repeats the last note.</div>
<div><b>Move and select</b><br>Left / Right move the cursor, Ctrl+Left / Right change bar, Ctrl+G goes to a bar, Alt+Up / Down change staff. Shift+Left / Right select from the cursor, Ctrl+A the staff, Ctrl+Shift+A the bar. The note you just typed is selected: Up / Down move it a step, Shift+Up / Down an octave. Drag a box (it may start on a note) to select with the mouse.</div>
<div><b>Change</b><br>Ctrl+Z undo, Ctrl+Y or Ctrl+Shift+Z redo, Ctrl+X / C / V cut, copy, paste (without a selection: the bar), Delete or Backspace removes, Ctrl+Insert / Ctrl+Delete add / remove a bar, Ctrl+Alt+D copies the bar, Ctrl+Shift+N adds a staff, Alt+T tempo, Alt+K key / time / clef, Alt+D loudness, Space plays, Ctrl+S saves, Ctrl+E exports MIDI.</div>
<div><b>Ornaments, grace notes, intervals</b><br>Alt+Shift+T trill, M mordent, P upper mordent, N turn, I inverted turn, E tremolo, A arpeggio, F fermata, B breath, C caesura. Alt+G grace-note entry (Alt+Shift+G appoggiatura, Ctrl+Shift+G after-grace), Ctrl+Alt+G turns the selection into grace notes. Ctrl+Alt+2 to 9 add a 2nd to 9th above (with Shift: below), Ctrl+Alt+M measure settings, Ctrl+R puts hand-moved objects back.</div>
<div><b>View</b><br>Ctrl+= / Ctrl+- / Ctrl+0 or Ctrl+wheel zoom, PageUp / PageDown or the wheel turn pages. Right-click an object, or press the Menu key / Shift+F10, for its settings.</div></div></details>`;
  const $ = id => dlg.querySelector('#' + id), wrap = $('se-wrap');
  const say = t => { $('se-status').textContent = t; };
  let lastSig = '';
  // default status line: where the cursor is and what is selected (shown again whenever the cursor or the selection moves)
  function statusText() {
    if (!ed || !ed.store.has(ed.cur.m)) return null; const c = ed.cur; const cc = ed.contentCount(); let t = c.m >= cc ? 'Bar ' + (c.m + 1) + ' (new bar, starts when you enter a note)' : 'Bar ' + (c.m + 1) + ' of ' + cc;
    try { const st = ed.state(c.m), b = ed.tickOf(c.m, c.s, c.v, c.i) / beatTicks(st.ts) + 1; t += ', beat ' + (Math.round(b * 100) / 100); } catch { /* not loaded yet */ }
    if (ed.staves.length > 1) t += ' · Staff ' + (c.s + 1) + (ed.staves[c.s]?.name ? ' (' + ed.staves[c.s].name + ')' : '');
    if (c.v) t += ' · Voice ' + (c.v + 1);
    const n = ed.sel.size; t += n ? ' · ' + n + (n === 1 ? ' object' : ' objects') + ' selected' : ' · nothing selected';
    try { const fit = ed.barFit(c.m); if (fit === 'long') { const M = ed.M(c.m), len = ed._barLen(c.m), ts = ed.state(c.m).ts, beats = Math.round(len / beatTicks(ts) * 100) / 100; t += '. Bar ' + (c.m + 1) + ' has ' + beats + ' beats; the time signature says ' + Math.round(capacity(ts) / beatTicks(ts) * 100) / 100 + (ed._typed() ? '. Press | to end the bar, or use Fix bar lines (Edit tools).' : '.'); void M; } } catch { /* not loaded yet */ }
    return t;
  }
  function refreshStatus() { if (!ed) { lastSig = ''; return; } const sig = ed.cur.m + ':' + ed.cur.s + ':' + ed.cur.v + ':' + ed.cur.i + ':' + ed.sel.size + ':' + ed.count; if (sig === lastSig) return; lastSig = sig; const t = statusText(); if (t) say(t); }
  let ed = null, srcFile = null, count = 0, top = 0, sp = 8, view = { next: 0, prev: 0, last: 0 }, hits = { events: [], measures: [], systems: [] };
  let spacingRefresh = () => {}, hold = false, host = null, startTok = 0, inPageNote = false, playM = null, canvas = null, seq = 0, rseq = 0, pending = new Map(), fontOK = true, rafId = 0, title = 'score', ready = null, sentIds = new Set(), sentRev = -1, fresh = true, inspRaf = 0, piano = null, busy = Promise.resolve(), tab = '', lastPen = 0;

  let stv = null, accPal = null, armed = false, restMode = false, ghost = null, zoomAnchor = null, wheelAcc = 0;
  // ------------------------------------------------------------ worker plumbing
  const call = (cmd, data = {}, tr = []) => new Promise((res, rej) => { if (!host) return rej(new Error('closed')); const id = ++seq; pending.set(id, { res, rej }); host.post({ cmd, id, ...data }, tr); });
  function onWorkerMessage(e) { const d = e.data; if (d.progress != null) { say('Reading the score… ' + Math.round(d.progress * 100) + '%'); return; } const p = pending.get(d.id); if (!p) return; pending.delete(d.id); d.err ? p.rej(Object.assign(new Error(d.err), { friendly: d.friendly })) : p.res(d.res); }
  function startView() {
    if (ready) return ready;
    canvas = document.createElement('canvas'); canvas.tabIndex = 0; canvas.setAttribute('aria-label', 'Music score. Click to place the cursor, type note letters to enter notes.');
    wrap.prepend(canvas);
    const tok = ++startTok, cv = canvas;
    ready = (async () => {
      const h = await startViewHost(onWorkerMessage, () => say('The score view had a problem. Close and reopen the editor.'));
      if (tok !== startTok) { h.terminate(); throw new Error('closed'); }
      host = h; inPageNote = h.mode === 'page'; if (inPageNote) say(MSG_INPAGE);
      const c = h.canvasFor(cv);
      const r = await call('init', { canvas: c.value, fontUrl: FONT_URL }, c.transfer); fontOK = r.font;
    })();
    ready.catch(() => {});
    bindCanvas(); return ready;
  }
  function stopView() {
    startTok++; if (host) { try { host.terminate(); } catch { } host = null; }
    for (const p of pending.values()) p.rej(new Error('closed')); pending.clear();
    canvas?.remove(); canvas = null; ready = null; cancelAnimationFrame(rafId); rafId = 0; sentIds = new Set(); sentRev = -1; fresh = !srcFile; piano?.destroy(); piano = null; $('se-piano').hidden = true; $('se-piano').textContent = '';
  }
  // Send the edits (overlay description) to the view worker; only changed measures travel.
  async function pushChanges() {
    if (!ed || !host) return; const st = ed.store; if (st.rev === sentRev && !fresh) return;
    const rev = st.rev, d = st.describe(sentIds); await call('overlay', { desc: d, fresh }); sentIds = new Set(d.ids); sentRev = rev; fresh = false; count = st.count;
  }
  function schedule() { if (rafId || !host) return; rafId = requestAnimationFrame(() => { rafId = 0; void render(); }); }
  async function render() {
    if (!host || hold || !(ed || srcFile)) return;
    const r = wrap.getBoundingClientRect(), W = Math.max(300, Math.floor(r.width)), H = Math.max(200, Math.floor(r.height)), my = ++rseq;
    try { await ready; if (ed) await pushChanges(); const res = await call('render', { top, W, H, dpr: Math.min(2, devicePixelRatio || 1), sp, sel: ed ? [...ed.sel] : [], cursor: ed ? ed.cur : null, hint: ed ? { skip: ed.cur.m } : null }); if (my !== rseq) return; hits = res.hits; view = res; top = res.top; count = res.total; paintSel(); if (zoomAnchor != null) { const am = zoomAnchor; zoomAnchor = null; if (am < res.top || am >= res.last) { top = am; schedule(); } } canvas.style.width = W + 'px'; canvas.style.height = H + 'px'; const sc = $('se-scroll'); sc.max = Math.max(0, count - 1); sc.value = top; syncUi(); placePlayCursor(); } catch (e) { if (e.message !== 'closed') console.warn('[score] render', e); }
  }
  // ------------------------------------------------------------ editing wrapper: operations run one at a time and load what they need
  function run(fn) {
    if (!ed) return Promise.resolve();
    busy = busy.then(async () => {
      for (let tries = 0; tries < 3; tries++) {
        try { const r = await fn(); if (ed) { await ed.focus(ed.cur.m, view.top, view.last); ensureVisible(); } return r; }
        catch (e) { if (e && e.nres) { try { if (e.m != null && !ed.store.has(e.m)) await ed.store.ensure(e.m, e.m + 1); else await ed.focus(ed.cur.m, view.top ?? ed.cur.m, view.last ?? ed.cur.m + 1); } catch { /* retry */ } continue; } console.warn('[score] edit', e); say('That change could not be made, so nothing was changed.'); return; }
      }
      say('Still loading that part of the score. Please try again in a moment.');
    });
    return busy;
  }
  const baseFor = () => ({
    count: 0, readBase: async (a, b) => (await call('baseRange', { from: a, to: b })).measures, firstOf: async (a, b) => (await call('baseFirst', { from: a, to: b })).measures,
  });
  // ------------------------------------------------------------ model helpers
  async function setModel(sc, name, opts = {}) {
    for (const m of sc.measures) migrateTempo(m);   // tempo marks live on staff 0 only (older scores kept a copy per staff)
    ed = new ScoreEditor({ hdr: sc.hdr, staves: sc.staves, measures: sc.measures }); hookEd(); if (opts.template) ed._keepTo = 0; srcFile = null; top = 0; title = name || 'score'; count = ed.count; fresh = true; sentIds = new Set(); sentRev = -1;
    $('se-title').textContent = 'Score editor — ' + (sc.hdr.title || title); say(opts.msg || 'Ready. Click on the staff and type notes.');
    await startView(); await pushChanges(); syncUi(); say(opts.msg || 'Ready. Click on the staff and type notes.'); schedule(); canvas.focus();
  }
  // Closing the panel forgets the document completely, so the next open (a different file) starts from a clean state and the
  // old score can never be sent to the new view by a late onOpen.
  function resetDoc() { lastSig = ''; ed = null; srcFile = null; count = 0; top = 0; title = 'score'; view = { next: 0, prev: 0, last: 0 }; hits = { events: [], measures: [], systems: [] }; fresh = true; sentIds = new Set(); sentRev = -1; playM = null; rseq++; $('se-title').textContent = 'Score editor'; try { syncUi(); } catch { /* panel is closing */ } }
  const BARKEY = 'hmp.score.barmode';
  const barPref = () => { try { return localStorage.getItem(BARKEY) === 'auto' ? 'auto' : 'typed'; } catch { return 'typed'; } };   // default: typed bar lines
  function hookEd() { ed.input.bars = barPref(); ed.onNotice = say; ed.onChange = () => { syncUi(); schedule(); }; ed.onHairpin = ctl.askHairpin; ctl.attach(); }
  let opening = 0;
  async function openFile(file) { opening++; try { return await openFile1(file); } finally { opening--; } }
  async function openFile1(file) {
    const ext = (file.name.split('.').pop() || '').toLowerCase();
    try {
      if (!(await confirmClose())) return;
      if (CONVERT_EXT.has(ext)) { say('Converting ' + file.name + '…'); const r = await convertToHmpscore(file); if (r.message) { say(r.message); return; } file = r.file; const o = await openFile1(file); if (r.warnings && r.warnings.length) say(r.warnings.join(' ')); return o; }
      if (/^(mid|midi|kar)$/.test(ext)) return importMidi(file);
      if (ext !== 'hmpscore') { say('This file is not a score. Use Import MIDI for MIDI files.'); return; }
      await startView(); say('Reading the score…');
      const r = await call('openFile', { file }); srcFile = file; title = file.name.replace(/\.[^.]*$/, ''); top = 0; count = r.count;
      const store = new ScoreStore({ hdr: r.hdr, staves: r.staves, base: { ...baseFor(), count: r.count } });
      ed = new ScoreEditor(store); hookEd(); fresh = false; sentIds = new Set(); sentRev = store.rev; await ed.focus(0, 0, 80);
      $('se-title').textContent = 'Score editor — ' + (r.hdr.title || file.name);
      say(count > 20000 ? 'Opened ' + file.name + ' (' + count.toLocaleString() + ' measures). It is large, so only the part you are working on is loaded; Save writes a new file.' : 'Opened ' + file.name + '.');
      syncUi(); schedule(); canvas.focus();
    } catch (e) { if (e.message === 'closed') return; console.warn('[score] open', e); say(e.friendly ? 'This file does not look like a score the editor can read.' : 'This score could not be opened. It may be damaged.'); }
  }
  async function importMidi(file) {
    if (file.size > 64 * 1048576) { say('This MIDI file is very large for the score editor, which works on files up to 64 MB. You can still play it in the main player.'); return; }
    const ac = new AbortController(), cancelBtn = $('se-cancel'); cancelBtn.hidden = false; cancelBtn.onclick = () => ac.abort();
    try {
      say('Turning the MIDI file into notes…'); const bytes = new Uint8Array(await file.arrayBuffer()); let r = null;
      /* the player's sheet engine (rhythm fitting incl. staccato / portato) when the host offers it; one implementation, no copy here. Cancel stops its worker. Big files use the plain reader. */
      const hook = globalThis.hmpMidiSheetScore, big = !!hook && file.size > (hook.maxBytes || Infinity);
      if (big) say('This MIDI file is large, so it is read in a simpler way (without the extra rhythm fitting)…');
      else if (hook) try { r = await hook(file, bytes, { signal: ac.signal, onProgress: p => say('Reading the notes… ' + Math.round(Math.max(0, Math.min(1, p?.progress || 0)) * 100) + '%') }); } catch { ac.signal.throwIfAborted(); r = null; }
      ac.signal.throwIfAborted(); r ||= MIDI.midiToScore(bytes, file.name); await startView(); await setModel(normalizeScore(r), file.name.replace(/\.[^.]*$/, ''), { msg: 'Imported ' + file.name + '. ' + (big ? 'It is large, so a simpler reading was used. ' : '') + (r.note || '') });
    }
    catch (e) { say(ac.signal.aborted ? 'Import cancelled. Nothing was changed.' : e.empty ? 'That MIDI file has no notes to show.' : 'That MIDI file could not be turned into a score.'); }
    finally { cancelBtn.hidden = true; cancelBtn.onclick = null; }
  }
  function newScore() {
    const typed = barPref() === 'typed', sc = emptyScore(); if (typed) { sc.measures.length = 1; if (sc.hdr.measures) sc.hdr.measures = 1; }   // typed bars: one empty bar, the rest is up to you
    startView().then(() => setModel(sc, 'Untitled', { template: true, msg: typed ? 'New score. Type A to G to enter notes (1–7 set the length) and press the | key to end each bar. Press ? for all keys.' : 'New score. Type A to G to enter notes (1–7 set the length). Bar lines appear by themselves; a note that runs over a bar line is split and tied. Press ? for all keys.' }));
  }
  async function confirmClose() { if (ed?.dirty && !confirm('This score has changes that are not saved. Close it anyway?')) return false; return true; }
  // ------------------------------------------------------------ playback + export
  const settle = () => { if (ed && ed.trimTail(true)) { lastSig = ''; schedule(); refreshStatus(); } };   // no empty bar at the end of what is saved, played or exported
  const readRange = (a, b) => call('range', { from: a, to: b }).then(r => r.measures);
  // whole score, any length (score-midi.mjs reads it in 64-measure blocks); `from` is the first measure played
  async function midiBlob(a = 0, b, prefs = false) {
    settle(); await pushChanges(); const n = count, to = Math.min(n, b ?? n);
    const r = await MIDI.scoreToMidiBlob({ staves: ed.staves, hdr: ed.hdr, count: n, read: readRange, from: a, to, opts: { title, ...(prefs ? { pbPrefs: true } : { pbOff: true }) } }); return r.blob;   // exported MIDI is deterministic: fixed defaults unless prefs=true (an explicit 'include playback options' choice)
  }
  const playCur = document.createElement('div'); playCur.className = 'se-playcur'; playCur.hidden = true; wrap.append(playCur);
  function placePlayCursor() {
    if (playM == null) { playCur.hidden = true; return; }
    const hm = hits.measures.find(x => x.m === playM), sy = hm && hits.systems[hm.sys];
    if (!hm || !sy) { playCur.hidden = true; return; }
    Object.assign(playCur.style, { left: hm.x0 + 'px', width: Math.max(4, hm.x1 - hm.x0) + 'px', top: sy.y0 + 'px', height: Math.max(8, sy.y1 - sy.y0) + 'px' }); playCur.hidden = false;
  }
  const pb = createPlayback({
    getDoc: () => ed && { staves: ed.staves, hdr: ed.hdr, count, read: readRange, title },
    say,
    onPos: m => { playM = m; if (m != null && (m < view.top || m >= view.last)) { top = m; schedule(); } else placePlayCursor(); },
    onState: st => { $('se-pause').disabled = st !== 'playing'; $('se-play').textContent = st === 'paused' ? 'Continue' : 'Play'; if (st === 'stopped') { playM = null; placePlayCursor(); } },
  });
  async function play() {
    if (!globalThis.hmpMidiBridge || !ed) { say('Playback is not available in this view.'); return; }
    if (pb.state === 'paused') { await pb.resume(); return; }
    try { settle(); await pushChanges(); await pb.play(ed.cur.m); } catch (e) { console.warn('[score] play', e); say('Playback could not start. Try again.'); }
  }
  function download(blob, name) {
    const a = document.createElement('a'), u = URL.createObjectURL(blob); a.href = u; a.download = name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 8000);
  }
  const safeName = () => (ed?.hdr.title || title).replace(/[\\/:*?"<>|]/g, '_') || 'score';
  async function saveScore() {
    if (!ed) { say('Open or create a score first.'); return; }
    try {
      let handle = null;
      if (globalThis.showSaveFilePicker) { try { handle = await showSaveFilePicker({ suggestedName: safeName() + '.hmpscore', types: [{ description: 'HMP score', accept: { 'application/x-ndjson': ['.hmpscore'] } }] }); } catch (e) { if (e?.name === 'AbortError') return; handle = null; } }
      say('Saving…'); await busy; settle(); await pushChanges();
      const r = await call('save', { target: handle ? { handle } : {} });
      if (r.kind === 'opfs') { const root = await navigator.storage.getDirectory(), f = await (await root.getFileHandle(r.name)).getFile(); download(f, safeName() + '.hmpscore'); setTimeout(() => root.removeEntry(r.name).catch(() => { }), 120000); say('Saved (' + fmtMB(r.size) + '). The file was written in one pass; your original was not touched.'); }
      else if (r.kind === 'blob') { download(r.blob, safeName() + '.hmpscore'); say('Saved. The file was written in one pass; your original was not touched.'); }
      else say('Saved.');
      ed.dirty = false;
    } catch (e) { console.warn('[score] save', e); say('The score could not be saved. Try again, or use Export for a smaller part.'); }
  }
  async function doExport(kind) {
    if (!ed) { say('Open or create a score first.'); return; }
    if (kind === 'doc') { try { await busy; settle(); await pushChanges(); const m = await import('./score-panel-export.mjs?v=580cb467'); m.openExportDialog({ host: dlg, doc: { hdr: ed.hdr, staves: ed.staves, count, read: readRange, title }, say, prepare: async () => { await busy; settle(); await pushChanges(); } }); } catch (e) { console.warn('[score] export dialog', e); say('The export window could not open. Try again.'); } return; }
    try {
      await busy; settle(); await pushChanges(); const name = safeName(), a = count > MAX_EXPORT ? ed.cur.m : 0, b = Math.min(count, a + MAX_EXPORT), part = count > MAX_EXPORT;
      if (kind === 'mid') { download(await midiBlob(a, b), name + '.mid'); say(part ? 'The score is very long, so the MIDI file holds ' + (b - a) + ' measures from measure ' + (a + 1) + '.' : 'Saved the MIDI file.'); }
      else if (kind === 'mscz' || kind === 'mscx') {
        const from = Math.floor(a / BLOCK) * BLOCK, ms = (await readRange(from, b)).slice(a - from);
        const lines = [JSON.stringify({ ...ed.hdr, hmpscore: 2, measures: ms.length, staves: ed.staves.length })].concat(ed.staves.map((s, i) => JSON.stringify({ ...s, staff: i })), ms.map((m, i) => JSON.stringify({ ...m, m: i })));
        let C = null; try { C = await import('../vendor/score-convert/hmp-score-convert.mjs?v=b08fd9f4'); } catch { C = null; }
        if (!C || !C.exportScoreBytes) { say('MuseScore export needs the optional score converter, which is not installed. MusicXML export works without it.'); return; }
        const r = await C.exportScoreBytes(lines, kind); download(new Blob([r.bytes], { type: kind === 'mscz' ? 'application/zip' : 'application/xml' }), name + '.' + kind);
        say(r.warnings.length ? 'Saved the MuseScore file. Some items were skipped (' + r.warnings.join(', ') + ').' : 'Saved the MuseScore file.');
      }
      else if (kind === 'xml') { const from = Math.floor(a / BLOCK) * BLOCK, ms = (await readRange(from, b)).slice(a - from), parts = []; for (const s of scoreToXml(ed.hdr, ed.staves, ms)) parts.push(s); download(new Blob(parts, { type: 'application/vnd.recordare.musicxml+xml' }), name + '.musicxml'); say(part ? 'The MusicXML file holds ' + ms.length + ' measures from measure ' + (a + 1) + '.' : 'Saved the MusicXML file.'); }
      else { const r = await call('export', { kind, from: view.top, to: Math.min(view.last, view.top + 64), width: 1100, sp }); if (r.tooBig) { say('This page is too tall for a picture. Scroll to a shorter part and try again.'); return; } download(kind === 'svg' ? new Blob([r.text], { type: 'image/svg+xml' }) : r.blob, name + '.' + kind); say('Saved the ' + kind.toUpperCase() + ' picture of this page.'); }
    } catch (e) { console.warn('[score] export', e); say('The export did not work. Try a smaller part of the score.'); }
  }
  // ------------------------------------------------------------ UI sync
  const KEEP_ENABLED = ['se-new', 'se-open', 'se-midi-in', 'se-close', 'se-export', 'se-play', 'se-pause', 'se-stop', 'se-standBtn', 'se-zoom', 'se-file', 'se-inspBtn'];
  function syncUi() {
    const can = !!ed;
    { const em = $('se-empty'); if (em) { if (!em.firstChild && globalThis.HmpEmptyState) em.append(globalThis.HmpEmptyState.make({ hint: 'No score is open yet. Choose New for a blank score, or open or import one.', accept: $('se-file').accept, onFiles: f => void openFile(f[0]), onOpen: () => $('se-open').click() })); em.hidden = can; } }
    for (const el of dlg.querySelectorAll('.se-bar button, .se-bar select, .se-bar input')) { if (KEEP_ENABLED.includes(el.id) || el.closest('.pn-bar')) continue; el.disabled = !can; }
    if (!can) { armed = false; restMode = false; paintArm(); $('se-save').disabled = true; paintMode(); return; }
    $('se-del').disabled = !ed.sel.size; $('se-props').disabled = ed.sel.size !== 1; $('se-undo').disabled = !ed.undoS.length; $('se-redo').disabled = !ed.redoS.length; $('se-save').disabled = false;
    for (const b of dlg.querySelectorAll('[data-dur]')) b.classList.toggle('on', +b.dataset.dur === ed.input.d); paintArm();
    $('se-dot').classList.toggle('on', !!ed.input.dt); $('se-rest').classList.toggle('on', !!ed.input.rest); $('se-over').classList.toggle('on', !!ed.input.overwrite); graceUp?.();
    $('se-sharp').classList.toggle('on', ed.input.alter === 1); $('se-flat').classList.toggle('on', ed.input.alter === -1); $('se-nat').classList.toggle('on', ed.input.alter === 0); accPal?.refresh();
    refreshStatus(); $('se-voice').value = String(ed.cur.v); $('se-tuplet').value = ed.input.tp ? ed.input.tp.join(':') : '';
    if (ed.store.has(ed.cur.m)) { try { const st = ed.state(ed.cur.m), m = ed.M(ed.cur.m); const set = (id, v) => { const el = dlg.querySelector('#' + id); if (el) el.value = v; }; set('se-key', String(st.ks)); set('se-time', st.ts[0] + '/' + st.ts[1]); set('se-tempo', st.tmp); set('se-clef', st.clefs[ed.cur.s]); set('se-prog', ed.staves[ed.cur.s]?.prog ?? 0); set('se-end', m.end ? String(m.end[0]) : ''); } catch { /* not loaded yet */ } }
    if (!inspRaf) inspRaf = requestAnimationFrame(() => { inspRaf = 0; if (!ed || $('se-insp').hidden) return; if ($('se-insp').contains(document.activeElement) && document.activeElement.tagName === 'TEXTAREA') return; try { renderInspector($('se-insp'), ed, inspApi); } catch (e) { if (!e.nres) console.warn('[score] inspector', e); } });
    piano?.refresh?.(); spacingRefresh(); stv?.refresh(); paintMode();
  }
  // always-visible chip beside the status line: what a click or a key does now
  const ACC_SYM = { '-2': '𝄫', '-1': '♭', 0: '♮', 1: '♯', 2: '𝄪' };
  const QA_SYM = { 4: '𝄪', 2: '♯', 0: '♮', '-2': '♭', '-4': '𝄫', 1: 'quarter-tone sharp', 3: 'three-quarter-tone sharp', '-1': 'quarter-tone flat', '-3': 'three-quarter-tone flat' };
  const accLabel = () => { const i = ed.input; if (i.qa != null) return QA_SYM[i.qa] || QA_INFO[i.qa]?.name || 'quarter tone'; return i.alter != null ? ACC_SYM[i.alter] : null; };
  function paintMode() {
    const c = $('se-mode'); if (!c) return; if (!ed) { c.textContent = 'No score'; return; }
    const i = ed.input, bits = [armed ? 'Adding ' + (DUR_NAME[i.d] || 'note') + (restMode ? ' rests' : i.grace ? ' grace notes' : ' notes') : $('se-click').checked || $('se-pen').checked ? 'Click adds notes' : 'Select / type'];
    bits.push('Length: ' + (i.dt === 2 ? 'double-dotted ' : i.dt ? 'dotted ' : '') + (DUR_NAME[i.d] || 'quarter'));
    if (i.oct != null) bits.push('Octave: ' + i.oct + ' (next note)');
    const al = accLabel(); if (al) bits.push('next: ' + al);
    if (i.tp) bits.push('Tuplet ' + i.tp.join(':'));
    if (ed.tieState()) bits.push('Tied to next note');
    bits.push(ed._typed() ? 'Bar lines: typed (| ends a bar)' : ed.hdr.bars === 'manual' ? 'Bar lines: free objects' : 'Bar lines: automatic');
    if (i.overwrite) bits.push('Overwrite'); if (i.grace && !armed) bits.push('Grace entry'); if (ed.staves.length > 1) bits.push('Staff ' + (ed.cur.s + 1)); if (ed.cur.v) bits.push('Voice ' + (ed.cur.v + 1));
    c.textContent = bits.join(' · ');
  }
  const inspApi = {
    say, apply: p => run(() => ed.patchSel(p)), setPitches: (ref, ps) => run(() => ed.setPitches(ref, ps)), setEvent: (ref, o) => run(() => ed.setEvent(ref, o)),
    measureApply: (m, patch) => run(async () => { const p = { ...patch }; for (const k of ['ks', 'ts', 'tmp']) if (k in p) { const v = p[k]; delete p[k]; if (v !== undefined) await ed.setAttr(k, v, m); } if (Object.keys(p).length) ed.setMeasure(m, p); }),
  };
  // ------------------------------------------------------------ palettes
  const btn = (label, fn, tip) => { const b = document.createElement('button'); b.textContent = label; if (tip) b.title = tip; b.onclick = () => { fn(); closePopup(); }; return b; };
  const sel2 = (label, opts, fn) => { const l = document.createElement('label'); l.className = 'se-dim'; l.append(label + ' '); const s = document.createElement('select'); for (const [v, n] of opts) { const o = document.createElement('option'); o.value = v; o.textContent = n; s.append(o); } let kb = false; s.onkeydown = e => { if (e.key === 'Enter' && s.value !== '') { e.preventDefault(); e.stopPropagation(); kb = false; const v = s.value; s.value = ''; fn(v); closePopup(); } else if (/^(Arrow|Home|End|Page)/.test(e.key) || e.key.length === 1) kb = true; }; s.onchange = () => { if (kb) { kb = false; return; } if (s.value !== '') fn(s.value); s.value = ''; closePopup(); }; l.append(s); return l; };   // keyboard: arrows only look at the choices, Enter applies one
  const needSel = () => { if (ed.sel.size) return true; say('Select some notes first: drag a box around them, or click one.'); return false; };
  async function ask(title, fields, values = {}) { const r = await openForm(dlg, { title, fields, values }); return r; }
  const ctl = mountControlsUi({ dlg, $, wrap, ed: () => ed, hits: () => hits, sp: () => sp, canvas: () => canvas, run, say, schedule: () => schedule(), fontUrl: FONT_URL, previewVel: v => globalThis.hmpMidiBridge?.previewNote(72, ed?.staves[ed.cur.s]?.prog || 0, 450, v, ed?.staves[ed.cur.s]?.ch) });
  const objs = mountObjectsUi({ dlg, wrap, ed: () => ed, hits: () => hits, sp: () => sp, canvas: () => canvas, run, say, schedule: () => schedule(), ctl, busy: () => armed || !!ctl.tool(), cut: () => { if (ed.sel.size) { copyOut(); run(() => ed.deleteSelection()); } }, copy: () => { if (ed.sel.size) copyOut(); }, paste: () => void pasteIn(), openStaff: () => staffDialog(), openMeasure: () => measureDialog() });
  let editTools = null;
  let graceUp = null;
  const B = {   // the builders of the palette sections; the six tabs (PALETTES below) put several of them together, every button exists once
    tools: p => (editTools ||= mountEditTools({ dlg, getEd: () => ed, run, say, needSel })).palette(p),
    controls: p => ctl.palette(p),
    // marks on notes: one row per topic. Ornament ids (ORN_GROUPS) use toggleOrn, the rest toggleArt; both write the same `ar` list of the note, nothing changes in the file format.
    marks: p => {
      const orn = new Map(ORN_GROUPS.flatMap(([, l]) => l.map(([id, name, tip]) => [id, { name, tip: tip + '. Click again to remove it from the selected notes.', f: () => ed.toggleOrn(id) }])));
      const art = id => orn.get(id) || { name: ART_NAMES[id] || id, tip: '', f: () => ed.toggleArt(id) };
      const TOPICS = [['Basic articulations', ['stac', 'acc', 'ten', 'marc', 'sfz-mark', 'stress', 'unstress', 'stacc', 'portato']], ['Fermatas and breaths', ['fer', 'fer-short', 'fer-long', 'fer-below', 'breath', 'caesura']],
        ['Trills and mordents', ['trill', 'trill-sharp', 'trill-flat', 'trill-nat', 'mord', 'prall', 'mord-inv']], ['Turns and slides', ['turn', 'turn-inv', 'turn-slash', 'slide-up', 'slide-down']], ['Tremolo', ['trem1', 'trem2', 'trem3', 'trem4', 'trem5', 'trem-z']],
        ['Arpeggio and glissando', ['arp', 'arp-up', 'arp-down', 'nonarp', 'gliss']], ['Jazz and brass', ['fall', 'doit', 'scoop', 'plop']], ['Strings and guitar', ['upbow', 'downbow', 'open', 'stopped', 'snap', 'harm', 'harm-art', 'harm-pinch', 'harm-tap', 'tap', 'slap', 'pop', 'pm', 'let-ring', 'dead', 'bend', 'release', 'dbl-bend', 'vib', 'vib-wide', 'sawtooth', 'dive', 'whammy', 'sul-pont', 'sul-tasto', 'toe', 'heel', 'thumb', 'tap-hand']], ['Wind', ['tongue-double', 'tongue-triple', 'ghost']]];
      const used = new Set(TOPICS.flatMap(t => t[1])), left = [...new Set([...orn.keys(), ...ART_GROUPS.flatMap(g => g[1])])].filter(id => !used.has(id));
      if (left.length) TOPICS.push(['More marks', left]);   // nothing is ever dropped
      for (const [g, ids] of TOPICS) { const row = document.createElement('div'); row.className = 'se-dim'; row.append(g + ': '); for (const id of ids) { const a = art(id); row.append(btn(a.name, () => { if (needSel()) run(() => a.f()); }, a.tip || undefined)); } p.append(row); }
    },
    shape: p => {

      p.append(sel2('Notehead', HEADS.map(h => [h, h]), v => { if (needSel()) run(() => ed.setHead(v)); }),
        sel2('Stem', [['u', 'Up'], ['d', 'Down'], ['n', 'None'], ['x', 'Automatic']], v => { if (needSel()) run(() => ed.patchSel({ st: v === 'x' ? undefined : v })); }), sel2('Beam', [['s', 'Start'], ['m', 'Middle'], ['e', 'End'], ['n', 'No beam'], ['x', 'Automatic']], v => { if (needSel()) run(() => ed.patchSel({ bs: v === 'x' ? undefined : v })); }),
        btn('Cue size', () => { if (needSel()) run(() => ed.toggleFlag('cue')); }), btn('Ghost note', () => { if (needSel()) run(() => ed.toggleFlag('ghost')); }));
    },
    grace: p => { graceUp = gracePalette({ p, ed: () => ed, run, say, needSel, btn }); },
    dyn: p => {
      for (const d of ALL_DYN) p.append(btn(d, () => run(() => { if (ed.sel.size) ed.setDynamic(d); else ed.insertKind('dyn', { v: d }); }), 'Loudness ' + d + ' (on the selected notes, or at the cursor)'));
      p.append(btn('No loudness', () => { if (needSel()) run(() => ed.setDynamic('')); }), btn('Crescendo', () => { if (needSel()) run(() => ed.addSpan('hairpin', { dir: '<' })); }), btn('Diminuendo', () => { if (needSel()) run(() => ed.addSpan('hairpin', { dir: '>' })); }));
      ctl.dynExtras(p);
      p.append(Object.assign(document.createElement('span'), { className: 'se-dim', textContent: 'How loud each mark plays: the Dynamics… button in the top toolbar.' }));
      p.append(sel2('Tempo mark', TEMPI.map(([n, b]) => [b, n + ' (' + b + ')']), v => run(() => ed.insertKind('tempo', { bpm: +v, txt: TEMPI.find(t => t[1] === +v)[0] }))), btn('Tempo…', async () => { const r = await ask('Tempo change', [{ k: 'bpm', l: 'Beats per minute', t: 'number', min: 10, max: 500 }, { k: 'txt', l: 'Words (optional)' }, { k: 'var', l: 'Gradual change', t: 'select', opts: [['', 'None'], ['rit', 'Slow down (rit.)'], ['accel', 'Speed up (accel.)'], ['a-tempo', 'Back to tempo'], ['fermata-delay', 'Pause']] }], { bpm: ed.state(ed.cur.m).tmp }); if (r) { const o = {}; for (const k in r) if (r[k] !== undefined) o[k] = r[k]; run(() => ed.insertKind('tempo', o)); } }));
    },
    words: p => {
      p.append(btn('Text…', async () => { const r = await ask('Text', [{ k: 'txt', l: 'Words' }, { k: 'pos', l: 'Place', t: 'select', opts: [['a', 'Above'], ['b', 'Below']] }], { pos: 'a' }); if (r?.txt) run(() => ed.insertKind('text', { txt: r.txt, pos: r.pos || 'a' })); }),
        btn('Chord symbol…', async () => { const r = await ask('Chord symbol', [{ k: 's', l: 'Chord (e.g. Cm7/E)' }], {}); if (r?.s) run(() => ed.insertKind('chord', { s: r.s })); }),
        btn('Rehearsal mark…', async () => { const r = await ask('Rehearsal mark', [{ k: 'txt', l: 'Letter or number' }, { k: 'box', l: 'Boxed', t: 'check' }], { box: 1 }); if (r?.txt) run(() => ed.insertKind('rehearsal', { txt: r.txt, ...(r.box ? { box: 1 } : {}) })); }),
        btn('Fingering…', async () => { const r = await ask('Fingering', [{ k: 'f', l: 'Fingers (e.g. 1 3 5)', t: 'list' }], {}); if (r?.f) run(() => ed.insertKind('fingering', { f: r.f })); }),
        btn('Figured bass…', async () => { const r = await ask('Figured bass', [{ k: 'f', l: 'Figures from top (e.g. 6 4)', t: 'list' }], {}); if (r?.f) run(() => ed.insertKind('fb', { f: r.f })); }),
        btn('Guitar diagram…', async () => { const r = await ask('Guitar chord diagram', [{ k: 's', l: 'Chord name' }, { k: 'fr', l: 'First fret', t: 'number', min: 1 }, { k: 'frets', l: 'Frets for each string, low to high (x = muted, 0 = open) e.g. x 3 2 0 1 0', t: 'list' }], { fr: 1 }); if (r?.frets) run(() => ed.insertKind('chord', { s: r.s || '', gd: { fr: r.fr || 1, frets: r.frets.map(f => (f === 'x' ? -1 : +f)) } })); }));
      p.append(sel2('Words', WORDS.map(w => [w, w]), v => run(() => ed.insertKind('expr', { txt: v }))), sel2('Flow mark', FLOW.map(([v, n]) => [v, n]), v => run(() => ed.insertKind('flow', { f: v }))));
      p.append(btn('Swing…', async () => { const r = await ask('Swing', [{ k: 'r', l: 'Ratio (0.5 = straight, 0.67 = triplet swing)', t: 'number', min: 0.5, max: 0.8, step: 0.01 }, { k: 'd', l: 'Applies to', t: 'select', opts: [[8, 'Eighth notes'], [16, 'Sixteenth notes']], num: true }], { r: 0.67, d: 8 }); if (r?.r) run(() => ed.insertKind('swing', { r: r.r, d: r.d || 8 })); }),
        btn('Instrument change…', async () => { const r = await ask('Change sound from here', [{ k: 'prog', l: 'Sound', t: 'select', opts: GM.map((n, i) => [i, i + 1 + ' ' + n]), num: true }, { k: 'vol', l: 'Volume', t: 'number', min: 0, max: 127 }, { k: 'pan', l: 'Pan', t: 'number', min: 0, max: 127 }], { prog: ed.staves[ed.cur.s].prog || 0 }); if (r) { const o = {}; for (const k in r) if (r[k] !== undefined) o[k] = r[k]; run(() => ed.insertKind('instr', o)); } }),
        btn('Controller…', async () => { const r = await ask('MIDI controller', [{ k: 'cc', l: 'Controller number 0-127, or pb (pitch bend), pc (program), at (aftertouch)' }, { k: 'val', l: 'Value', t: 'number' }], {}); if (r?.cc !== undefined) run(() => ed.insertKind('mpc', { cc: /^\d+$/.test(r.cc) ? +r.cc : r.cc, val: r.val ?? 0 })); }),
        btn('Pedal down', () => run(() => ed.insertKind('pedalpt', { s: 'down' }))), btn('Pedal up', () => run(() => ed.insertKind('pedalpt', { s: 'up' }))),
        btn('Other mark (any kind)…', async () => { const r = await ask('Insert any mark', [{ k: 't', l: 'Kind (' + Object.keys(KINDS).slice(0, 12).join(', ') + ' …)' }, { k: 'props', l: 'Fields as JSON (e.g. {"txt":"hi"})', t: 'json', w: 1 }], {}); if (r?.t) run(() => ed.insertKind(r.t, r.props || {})); }));
    },
    lines: p => {
      p.append(Object.assign(document.createElement('span'), { className: 'se-dim', textContent: 'Select the notes first (drag a box), then press:' }));
      const seen = new Set(LINES.map(([t, props]) => t + JSON.stringify(props)));
      for (const [t, props, n] of LINES) if (t !== 'hairpin') p.append(btn(n, () => { if (needSel()) run(() => ed.addSpan(t, props)); }));
      for (const [t, props, n, tip] of ORN_LINES) if (!seen.has(t + JSON.stringify(props))) p.append(btn(n, () => { if (needSel()) run(() => { if (!ed.addSpan(t, props)) say('Select the notes the line should cover.'); else say(n + ' added. Right-click it to change its length or look.'); }); }, tip));
    },
    measure: p => {
      p.append(Object.assign(document.createElement('span'), { className: 'se-dim', textContent: 'Settings apply from the cursor measure:' }));
      p.insertAdjacentHTML('beforeend', `<label class="se-dim">Key <select id="se-key">${KEYS.map((k, i) => `<option value="${i - 7}"${i === 7 ? ' selected' : ''}>${k}</option>`).join('')}</select></label>
<label class="se-dim">Time <select id="se-time">${TIMES.map(t => `<option${t === '4/4' ? ' selected' : ''}>${t}</option>`).join('')}</select></label>
<label class="se-dim">Tempo <input id="se-tempo" type="number" min="20" max="300" value="120" style="width:58px"></label>
<label class="se-dim">Clef <select id="se-clef">${CLEF_IDS.map(c => `<option value="${c}">${clefName(c)}</option>`).join('')}</select></label>
<label class="se-dim">Bar line <select id="se-bar"><option value="single">Single</option><option value="double">Double</option><option value="final">Final</option><option value="repend">Repeat end</option><option value="repboth">Repeat both</option><option value="dashed">Dashed</option><option value="dotted">Dotted</option><option value="heavy">Heavy</option><option value="none">Invisible</option><option value="rs">Toggle repeat start</option></select></label>
<label class="se-dim">Ending <select id="se-end"><option value="">None</option><option value="1">1.</option><option value="2">2.</option><option value="3">3.</option></select></label>`);
      p.append(btn('More about this measure…', measureDialog), btn('Add measure', () => run(() => ed.addMeasure())), btn('Remove measure', () => run(async () => { if (!(await ed.removeMeasure())) say('A score needs at least one measure.'); })), btn('Fill with rests', () => run(() => ed.fillRests())),
        btn('Multi-measure rest', () => run(() => mmr())), btn('New line here', () => run(() => ed.setMeasure(ed.cur.m, { sb: ed.M(ed.cur.m).sb ? null : 1 }))), btn('New page here', () => run(() => ed.setMeasure(ed.cur.m, { pb: ed.M(ed.cur.m).pb ? null : 1 }))), btn('Pickup measure', () => run(() => ed.setMeasure(ed.cur.m, { pick: ed.M(ed.cur.m).pick ? null : 1 }))));
      bindMeasureControls();
    },
    staff: p => {
      p.insertAdjacentHTML('beforeend', `<label class="se-dim">Sound <input id="se-prog" type="number" min="0" max="127" value="0" style="width:52px" title="General MIDI program number of this staff"></label>`);
      const num = (label, tip, get, set) => { const l = document.createElement('label'); l.className = 'se-dim'; l.title = tip; l.append(label + ' '); const i = document.createElement('input'); i.type = 'number'; i.min = 0; i.max = 40; i.step = 0.5; i.style.width = '58px'; i.placeholder = 'auto'; l.append(i); l.refresh = () => { try { const v = get(); i.value = v == null ? '' : v; } catch { /* not loaded yet */ } }; i.onchange = () => { const v = i.value === '' ? undefined : Math.max(0, Math.min(40, +i.value)); run(() => set(v)); }; return l; };
      const sp1 = num('Space between staves', 'Gap below each staff in staff heights. Empty = automatic.', () => ed?.hdr.page?.stgap, v => ed.setHdr(groupPatch({ 'page.stgap': v }, ed.hdr)));
      const sp2 = num('This staff: above', 'Extra space above the selected staff (staff heights). Empty = automatic.', () => ed?.staves[ed.cur.s]?.sa, v => ed.setStaff(ed.cur.s, { sa: v }));
      const sp3 = num('below', 'Extra space below the selected staff (staff heights). Empty = automatic.', () => ed?.staves[ed.cur.s]?.sb, v => ed.setStaff(ed.cur.s, { sb: v }));
      spacingRefresh = () => { sp1.refresh(); sp2.refresh(); sp3.refresh(); };
      p.append(sp1, sp2, sp3, btn('Reset spacing', () => run(() => { ed.setHdr(groupPatch({ 'page.stgap': undefined }, ed.hdr)); for (let i = 0; i < ed.staves.length; i++) ed.setStaff(i, { sa: undefined, sb: undefined }); say('Staff spacing is automatic again.'); }), 'Go back to automatic spacing for the whole score'), btn('Staff properties…', staffDialog), btn('Add staff', () => run(() => { if (!ed.addStaff()) say('Adding staves is available for scores that fit in memory.'); })), btn('Remove staff', () => run(() => { if (!ed.removeStaff()) say('A score needs at least one staff, and removing staves is available for scores that fit in memory.'); })), btn('Mixer…', mixerDialog),
        btn('Move to voice 2', () => { if (needSel()) run(() => ed.moveToVoice(1)); }), btn('Move to voice 1', () => { if (needSel()) run(() => ed.moveToVoice(0)); }), btn('Merge voice 2 into 1', () => run(() => { const n = ed.mergeVoices(ed.cur.m, ed.cur.s, 1); say(n ? 'Merged ' + n + ' note' + (n === 1 ? '' : 's') + ' into chords.' : 'Nothing lines up to merge.'); })),
        btn('Drawn on staff above', () => { if (needSel()) run(() => ed.setCrossStaff(-1)); }), btn('Drawn on staff below', () => { if (needSel()) run(() => ed.setCrossStaff(1)); }), btn('Drawn on own staff', () => { if (needSel()) run(() => ed.setCrossStaff(0)); }),
        btn('Concert pitch on/off', () => run(() => ed.setHdr({ concert: ed.hdr.concert ? undefined : 1 })), 'Show sounding pitch instead of written pitch'));
    },
    edit: p => {
      p.append(btn('Up a semitone', () => { if (needSel()) run(() => ed.transpose(1)); }), btn('Down a semitone', () => { if (needSel()) run(() => ed.transpose(-1)); }), btn('Up an octave', () => { if (needSel()) run(() => ed.transpose(12)); }), btn('Down an octave', () => { if (needSel()) run(() => ed.transpose(-12)); }),
        btn('Swap sharp / flat spelling', () => { if (needSel()) run(() => ed.respell()); }));   // Cut / Copy / Paste / Delete are the keys, the toolbar and the right-click menu; “Transpose by” is in Pitch below
      p.insertAdjacentHTML('beforeend', `<label class="se-dim">Lyric <input id="se-lyric" type="text" placeholder="words for selected notes" style="width:150px"></label><button id="se-lyric-set">Set</button><label class="se-dim" title="How big the score is drawn on screen (does not change printing)">Zoom <select id="se-zoom"><option value="6">Small</option><option value="8" selected>Normal</option><option value="10">Large</option><option value="13">Huge</option></select></label>`);
      $('se-lyric-set').onclick = () => run(() => { if (!ed.setLyric($('se-lyric').value)) say('Select some notes first, then type the words.'); });
      $('se-zoom').onchange = e => { setSp(+e.target.value, ed ? ed.cur.m : null); }; syncZoom();
    },
  };
  // The six tabs. Each one is a few titled sections (one section = one old builder), so a button lives in exactly one place. The old tab ids still open the right tab (TAB_ALIAS).
  const sec = (p, title) => { const d = document.createElement('div'); d.className = 'se-sec'; d.setAttribute('role', 'group'); d.setAttribute('aria-label', title); const h = document.createElement('b'); h.className = 'se-sechead'; h.textContent = title; d.append(h); p.append(d); return d; };
  const note = (p, t) => p.append(Object.assign(document.createElement('span'), { className: 'se-dim', textContent: t }));
  const PALETTES = {
    marks: p => { B.marks(sec(p, 'Marks on the selected notes')); B.shape(sec(p, 'Note shape')); B.grace(sec(p, 'Grace notes')); },
    dyn: p => { B.dyn(sec(p, 'Loudness and tempo')); },
    words: p => { B.words(sec(p, 'Text, chords and symbols')); B.lines(sec(p, 'Lines')); },
    measure: p => { B.measure(sec(p, 'This bar')); B.controls(sec(p, 'Place on the staff: bar lines, repeats, endings, jumps')); },
    staff: p => { B.staff(sec(p, 'Staff and voices')); },
    edit: p => { B.edit(sec(p, 'Quick edit')); B.tools(sec(p, 'Edit tools')); },
  };
  const TAB_ALIAS = { grace: 'marks', orn: 'marks', lines: 'words', controls: 'measure', tools: 'edit' };   // tab ids of older versions
  void note;
  editTools ||= mountEditTools({ dlg, getEd: () => ed, run, say, needSel });   // also binds the Ctrl+Alt+2..9 / Ctrl+Alt+M / Ctrl+R shortcuts
  // The tool palettes live in a popup over the score (they used to push the staff area down): Ctrl+K or the "More tools" button opens it.
  const popup = $('se-popup'), tabsBtn = $('se-tabsBtn');
  function placePopup() { const d = dlg.getBoundingClientRect(), b = tabsBtn.getBoundingClientRect(); popup.style.top = Math.max(0, b.bottom - d.top + 2) + 'px'; }
  function closePopup(focus = true) {
    if (popup.hidden && !tab) return; tab = ''; for (const b of dlg.querySelectorAll('[data-tab]')) { b.classList.remove('on'); b.setAttribute('aria-selected', 'false'); }
    const pal = $('se-pal'); pal.textContent = ''; pal.hidden = true; popup.hidden = true; tabsBtn.setAttribute('aria-expanded', 'false'); tabsBtn.classList.remove('on'); if (focus) canvas?.focus();
  }
  function openPopup() { if (!ed) return; popup.hidden = false; tabsBtn.setAttribute('aria-expanded', 'true'); tabsBtn.classList.add('on'); placePopup(); (dlg.querySelector('[data-tab].on') || dlg.querySelector('[data-tab]'))?.focus(); }
  function showTab(k) {
    k = TAB_ALIAS[k] || k; const pal = $('se-pal'); if (tab === k || !k) { closePopup(!!k); return; } tab = k;
    for (const b of dlg.querySelectorAll('[data-tab]')) { b.classList.toggle('on', b.dataset.tab === k); b.setAttribute('aria-selected', String(b.dataset.tab === k)); }
    pal.textContent = ''; pal.hidden = false; popup.hidden = false; tabsBtn.setAttribute('aria-expanded', 'true'); tabsBtn.classList.add('on'); placePopup(); PALETTES[k](pal); syncUi();
    const first = pal.querySelector('button, input, select, summary'); if (first && document.activeElement?.closest?.('.se-popup')) first.focus();
  }
  for (const b of dlg.querySelectorAll('[data-tab]')) b.onclick = () => showTab(b.dataset.tab);
  tabsBtn.onclick = () => { if (!popup.hidden) closePopup(); else openPopup(); };
  popup.addEventListener('keydown', e => {   // arrows move between the tool groups, Esc closes the popup
    if (e.target.closest('dialog.se-dlg')) return;
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closePopup(); return; }
    if (e.target.closest('.se-tabs') && /^Arrow/.test(e.key)) { e.preventDefault(); e.stopPropagation(); const bs = [...dlg.querySelectorAll('[data-tab]')], i = bs.indexOf(e.target), d = /Right|Down/.test(e.key) ? 1 : -1; bs[(i + d + bs.length) % bs.length]?.focus(); }
  });
  document.addEventListener('pointerdown', e => { if (!popup.hidden && !popup.contains(e.target) && !tabsBtn.contains(e.target) && !e.target.closest?.('dialog.se-dlg')) closePopup(false); }, true);
  function bindMeasureControls() {
    const on = (id, f) => { const e = dlg.querySelector('#' + id); if (e) e.onchange = f; };
    on('se-key', e => run(() => ed.setAttr('ks', +e.target.value))); on('se-time', e => run(() => ed.setAttr('ts', e.target.value.split('/').map(Number))));
    on('se-tempo', e => run(() => ed.setAttr('tmp', Math.max(20, Math.min(300, +e.target.value || 120))))); on('se-clef', e => run(() => ed.setAttr('clef', e.target.value)));
    on('se-bar', e => { const v = e.target.value; run(() => (v === 'rs' ? ed.setAttr('rs', 1) : ed.setAttr('bar', v))); }); on('se-end', e => run(() => ed.setAttr('end', e.target.value ? [+e.target.value] : null)));
    on('se-prog', e => run(() => ed.setStaffProp(ed.cur.s, 'prog', Math.max(0, Math.min(127, +e.target.value || 0)))));
  }
  async function mmr() {
    let n = 0; for (let m = ed.cur.m; m < ed.count && m < ed.cur.m + 200; m++) { if (!ed.store.has(m)) break; const M = ed.M(m); if (m > ed.cur.m && (M.ts || M.ks != null && !M.kf || M.rs || M.end || M.fl)) break; if (!M.v.every(sv => sv.every(v => v.every(e => e.k === 'r' || e.k === 'o' && !(e.t === 'text' || e.t === 'rehearsal'))))) break; n++; }
    if (ed.M(ed.cur.m).mmr) { ed.setMeasure(ed.cur.m, { mmr: null }); say('Multi-measure rest removed.'); } else if (n >= 2) { ed.setMeasure(ed.cur.m, { mmr: n }); say(n + ' empty measures are shown as one multi-measure rest.'); } else say('Put the cursor on the first of at least two measures that contain only rests.');
  }
  async function measureDialog() {
    if (!ed || !ed.store.has(ed.cur.m)) return; const m = ed.M(ed.cur.m), st = ed.state(ed.cur.m), vals = { ...m, ks: st.ks, ts: st.ts, tmp: st.tmp }; delete vals.v;
    const r = await openForm(dlg, { title: 'Measure ' + (ed.cur.m + 1), fields: MEASURE_FIELDS, values: vals }); if (r) inspApi.measureApply(ed.cur.m, r);
  }
  // Preview while a dialog is open: each preview is applied as one undo step and taken back before the next one, on cancel, and before the final OK is applied.
  function liveHook(apply) {
    let on = false, chain = Promise.resolve();
    const undoIt = async () => { if (on) { on = false; await ed.undo(); } };
    return {
      live: patch => { chain = chain.then(() => run(async () => { await undoIt(); if (patch && Object.keys(patch).length) { apply(patch); on = true; } })); },
      finish: () => chain.then(() => run(undoIt)),
    };
  }
  async function staffDialog() {
    if (!ed) return; const s = ed.cur.s, old = cloneJSON(ed.staves[s]); const lv = liveHook(p => ed.setStaff(s, groupPatch(p, old)));
    const r = await openForm(dlg, { title: 'Staff ' + (s + 1) + (old.name ? ' — ' + old.name : ''), fields: STAFF_FIELDS, values: old, note: 'Every setting of this staff. Leave a box empty to use the default.', live: lv.live });
    await lv.finish(); if (r && Object.keys(r).length) run(() => ed.setStaff(s, groupPatch(r, old)));
  }
  async function pageDialog() {
    if (!ed) return; const old = cloneJSON(ed.hdr), lv = liveHook(p => ed.setHdr(groupPatch(p, old)));
    const r = await openForm(dlg, { title: 'Page setup', fields: PAGE_FIELDS, values: old, note: 'Paper, margins, size, measure numbers, fonts, your own words, frames, parts and groups.', live: lv.live });
    await lv.finish(); if (r && Object.keys(r).length) run(() => ed.setHdr(groupPatch(r, old)));
  }
  async function infoDialog() { if (!ed) return; const r = await openForm(dlg, { title: 'Score info', fields: SCORE_FIELDS, values: ed.hdr }); if (r && Object.keys(r).length) { run(() => ed.setHdr(r)); if (r.title !== undefined) $('se-title').textContent = 'Score editor — ' + (r.title || title); } }
  function mixerDialog() {
    if (!ed) return; const d = document.createElement('dialog'); d.className = 'se-dlg wide'; d.innerHTML = '<h2>Mixer</h2><p class="se-dim">Volume, pan and sound for each staff. Changes play right away and can be undone.</p><div class="se-dlg-body"><table class="se-mix"><thead><tr><th>Staff</th><th>Sound</th><th>Volume</th><th>Pan</th><th>Mute</th><th>Solo</th></tr></thead><tbody></tbody></table></div><div class="se-bar"><button>Done</button></div>';
    const tb = d.querySelector('tbody');
    const draw = () => {
      tb.textContent = ''; ed.staves.forEach((s, i) => {
        const tr = document.createElement('tr'), cell = el => { const td = document.createElement('td'); td.append(el); tr.append(td); return el; };
        const nm = document.createElement('span'); nm.textContent = (i + 1) + '. ' + (s.name || 'Staff'); cell(nm);
        const pr = cell(document.createElement('select')); GM.forEach((n, k) => { const o = document.createElement('option'); o.value = k; o.textContent = k + 1 + ' ' + n; pr.append(o); }); pr.value = s.prog || 0; pr.onchange = () => { run(() => ed.setStaff(i, { prog: +pr.value })); globalThis.hmpMidiBridge?.previewNote(60, +pr.value); };
        const vol = cell(Object.assign(document.createElement('input'), { type: 'range', min: 0, max: 127, value: s.vol ?? 100, title: 'Volume' })); vol.onchange = () => run(() => ed.setStaff(i, { vol: +vol.value }));
        const pan = cell(Object.assign(document.createElement('input'), { type: 'range', min: 0, max: 127, value: s.pan ?? 64, title: 'Pan' })); pan.onchange = () => run(() => ed.setStaff(i, { pan: +pan.value }));
        const mu = cell(Object.assign(document.createElement('input'), { type: 'checkbox', checked: !!s.mute })); mu.onchange = () => run(() => ed.setStaff(i, { mute: mu.checked ? 1 : undefined }));
        const so = cell(Object.assign(document.createElement('input'), { type: 'checkbox', checked: !!s.solo })); so.onchange = () => run(() => ed.setStaff(i, { solo: so.checked ? 1 : undefined }));
        tb.append(tr);
      });
    };
    draw(); const done = d.querySelector('.se-bar button'); done.onclick = () => shut(d); d.addEventListener('cancel', e => { e.preventDefault(); shut(d); }); dlg.append(d); dialogKeys(d, { ok: done }); d.showModal(); done.focus();
  }
  // ------------------------------------------------------------ input
  function preview(midi, vel = 90, ch, cents = 0) { const s = ed.staves[ed.cur.s]; globalThis.hmpMidiBridge?.previewNote(Math.max(0, Math.min(127, midi + (ch === 9 ? 0 : s.trans || 0))), s.prog || 0, 450, vel, ch, cents); }  // cents (6th argument): quarter-tone bend; a bridge that ignores it plays the nearest semitone
  function enter(letter, chord) { const midi = ed.enterNote(letter, chord), mt = ed.lastMt; if (midi != null) preview(midi + (mt ? mt.semi : 0), 90, undefined, mt ? mt.cents : 0); }
  function ensureVisible() { if (!ed) return; const m = ed.cur.m; if (m < view.top || m >= view.last) { top = m; } schedule(); }
  // bar navigation and whole-bar selection (used by Ctrl+Left / Right, the Bar buttons and Ctrl+C without a selection)
  function endBar() {
    if (!ed) return; if (ed.hdr.bars === 'manual') { say('This score draws its bar lines as separate objects, so | does nothing here.'); return; }
    const r = ed.endBar(); say(r === 'split' ? 'Bar ended here. The rest moved to bar ' + (ed.cur.m + 1) + '.' : r === 'new' ? 'New bar ' + (ed.cur.m + 1) + '. Keep typing.' : r === 'next' ? 'Bar ' + (ed.cur.m + 1) + '.' : 'Click on the staff first.');
  }
  function barStep(dx) { run(() => ed.setCursor(ed.cur.m + dx, ed.cur.s, ed.cur.v, 0)); say('Bar ' + (ed.cur.m + 1) + '.'); }
  function selectBar() {
    if (!ed || !ed.store.has(ed.cur.m)) return; const { m, s } = ed.cur, keys = [];
    for (let v = 0; v < 8; v++) (ed.M(m).v[s]?.[v] || []).forEach((_, i) => keys.push(ed.keyOf(m, s, v, i)));
    if (keys.length) { ed.select(keys); say('Bar ' + (m + 1) + ' selected.'); }
  }
  function onKey(e) {
    if (!ed) return; const k = e.key, ctrl = e.ctrlKey || e.metaKey;
    const done = () => { e.preventDefault(); e.stopPropagation(); };
    // the | key ends the bar. e.key is "|" on most layouts; on Korean keyboards it is Shift+₩ (the physical backslash key), so that is accepted too
    if (k === '|' || k === '｜' || k === '¦' || (e.code === 'Backslash' && e.shiftKey && !ctrl && !e.altKey)) { if (!(ctrl && !e.altKey)) { done(); run(() => endBar()); return; } }
    if (keys.handle(e)) return;
    if ((ctrl || e.altKey) && graceKey(e, ed, run, say)) { done(); return; }
    if (e.altKey && e.shiftKey && ornKey(e, ed, run, say)) { done(); return; }
    if (ctrl) {
      const lk = k.toLowerCase();
      if (lk === 'z') { done(); run(() => (e.shiftKey ? ed.redo() : ed.undo())); } else if (lk === 'y') { done(); run(() => ed.redo()); } else if (lk === 'c') { if (!ed.sel.size) selectBar(); if (ed.sel.size) { done(); copyOut(); } } else if (lk === 'x') { if (ed.sel.size) { done(); copyOut(); run(() => ed.deleteSelection()); } } else if (lk === 'v') { done(); void pasteIn(); } else if (lk === 'a') { done(); run(() => ed.selectAllInStaff()); } else if (lk === 's') { done(); void saveScore(); }
      else if (k === 'ArrowUp') { done(); run(() => ed.transpose(12)); } else if (k === 'ArrowDown') { done(); run(() => ed.transpose(-12)); }
      return;
    }
    if (e.altKey) { if (/^[1-8]$/.test(k)) { done(); run(() => ed.setCursor(ed.cur.m, ed.cur.s, +k - 1, ed.voice(ed.cur.m, ed.cur.s, +k - 1).length)); } else if (k === 'r' || k === 'R') { done(); run(() => ed.repeatLast()); } return; }
    if (/^[a-gA-G]$/.test(k)) { done(); run(() => enter(k, e.shiftKey)); }
    else if (/^[1-7]$/.test(k)) { done(); run(() => ed.setDuration(DUR[+k - 1][0])); }
    else if (k === '.') { done(); run(() => ed.toggleDot()); } else if (k === 'r' || k === 'R' || k === '0') { done(); run(() => ed.enterRest()); }
    else if (k === '+') { done(); run(() => ed.stepAccidental(1)); } else if (k === '-') { done(); run(() => ed.stepAccidental(-1)); } else if (k === '=') { done(); run(() => ed.setAccidental(0)); }
    else if (k === '*') { done(); run(() => ed.stepAccidental(1, false)); } else if (k === '/') { done(); run(() => ed.stepAccidental(-1, false)); }
    else if (k === 'h' || k === 'H') { done(); if (stv) (e.shiftKey ? stv.hide(2) : stv.hide(1)); }
    else if (k === 't' || k === 'T') { done(); run(() => ed.toggleFlag('tie')); } else if (k === 's' || k === 'S') { done(); run(() => ed.toggleSlur()); }
    else if (k === 'Insert') { done(); ed.input.overwrite = !ed.input.overwrite; say(ed.input.overwrite ? 'Overwrite on: new notes replace the notes they land on.' : 'Overwrite off: new notes are inserted.'); syncUi(); }
    else if (k === 'Delete' || k === 'Backspace') { done(); run(() => ed.deleteSelection()); }
    else if (k === 'ArrowLeft') { done(); run(() => ed.moveCursor(-1)); } else if (k === 'ArrowRight') { done(); run(() => ed.moveCursor(1)); }
    else if (e.shiftKey && (k === 'ArrowUp' || k === 'ArrowDown')) { done(); if (ed.sel.size) run(() => ed.transpose(k === 'ArrowUp' ? 12 : -12)); else say('Select notes first, then Shift+Up / Shift+Down moves them an octave.'); }
    else if (k === 'ArrowUp') { done(); run(() => { if (ed.sel.size) ed.shiftStep(1); else ed.setCursor(ed.cur.m, ed.cur.s - 1, ed.cur.v, ed.cur.i); }); }
    else if (k === 'ArrowDown') { done(); run(() => { if (ed.sel.size) ed.shiftStep(-1); else ed.setCursor(ed.cur.m, ed.cur.s + 1, ed.cur.v, ed.cur.i); }); }
    else if (k === 'Enter') { done(); run(() => ed.setCursor(ed.cur.m + 1, ed.cur.s, ed.cur.v, 0)); }
    else if (k === 'Escape') { done(); if (drag && drag.mode !== 'arm') { try { canvas.releasePointerCapture(drag.id); } catch { /* ignore */ } drag = null; band().hidden = true; say('Drag cancelled, nothing changed.'); } else if (armed) disarm(); else ed.select([]); }   // Esc first cancels a drag in progress
    else if (k === ' ') { done(); void play(); }
    else if (k === 'PageDown') { done(); top = view.next; schedule(); } else if (k === 'PageUp') { done(); top = view.prev; schedule(); }
  }
  const band = () => $('se-band');
  // ------------------------------------------------------------ mouse note entry (armed tool), ghost note, wheel zoom
  const DUR_NAME = { 1: 'whole', 2: 'half', 4: 'quarter', 8: 'eighth', 16: '16th', 32: '32nd', 64: '64th' };
  function paintArm() {
    if (!ed) armed = false; if (!armed) restMode = false;
    for (const b of dlg.querySelectorAll('[data-dur]')) { const on = armed && !!ed && +b.dataset.dur === ed.input.d; b.classList.toggle('armed', on); b.setAttribute('aria-pressed', String(on)); }
    $('se-rest').classList.toggle('armed', armed && restMode); $('se-rest').setAttribute('aria-pressed', String(armed && restMode));
    const h = $('se-arm-hint'); h.hidden = !armed;
    if (armed && ed) h.textContent = 'Click a staff to add a ' + (ed.input.dt ? 'dotted ' : '') + (DUR_NAME[ed.input.d] || 'note') + (restMode ? ' rest' : ed.input.grace ? ' grace note' : ' note') + '. Right-click a note to remove it. Esc to stop.';
    if (!armed) hideGhost();
  }
  // highlight for selected text/dynamic/symbol objects (notes and rests are highlighted by the score drawing itself)
  let selLayer = null;
  function paintSel() {
    if (!selLayer) { selLayer = document.createElement('div'); selLayer.style.cssText = 'position:absolute;left:0;top:0;pointer-events:none;z-index:2'; wrap.append(selLayer); }
    let h = ''; if (ed && ed.sel.size) for (const q of hits.marks || []) if (ed.sel.has(q.key)) h += `<div style="position:absolute;left:${q.x}px;top:${q.y0}px;width:${q.w}px;height:${q.y1 - q.y0}px;border:1px solid #2f6fe0;background:rgba(47,111,224,.22);box-sizing:border-box"></div>`;
    if (ed && ed.barSel !== null && ed.barSel !== undefined) {   // a selected bar line: highlighted on every staff of its system
      const hm = hits.measures.find(q => q.m === (ed.barSel < 0 ? 0 : ed.barSel)), bx = hm && (ed.barSel < 0 ? hm.x0 : hm.x1);
      if (hm) for (const t of hm.staffs) h += `<div class="se-barsel" style="position:absolute;left:${bx - 3}px;top:${t - 3}px;width:6px;height:${4 * sp + 6}px;border:1px solid #2f6fe0;background:rgba(47,111,224,.35);border-radius:2px;box-sizing:border-box"></div>`;
    }
    selLayer.innerHTML = h;
  }
  // copy / cut / paste: in-memory block plus a text copy on the system clipboard so other score editors can paste it too
  const CLIP = 'hmpscore-clip:v1 '; let clipBlock = null;
  function copyOut() {
    const b = ed.copyBlock(); if (!b) return; clipBlock = b; say('Copied ' + b.g.reduce((a, g) => a + g.ev.length, 0) + ' object(s).');
    try { const t = CLIP + JSON.stringify(b); if (t.length < 4e6) navigator.clipboard?.writeText(t).catch(() => {}); } catch { /* the internal clipboard still works */ }
  }
  async function pasteIn() {
    let b = clipBlock;
    try { const t = await navigator.clipboard?.readText(); if (t && t.startsWith(CLIP)) { const o = JSON.parse(t.slice(CLIP.length)); if (o && Array.isArray(o.g)) b = o; } } catch { /* not allowed: use the internal one */ }
    if (!b) { say('Nothing to paste yet. Select some notes and press Ctrl+C first.'); return; }
    let r = null; await run(() => { r = ed.pasteBlock(b); });
    if (r) say(r.n ? 'Pasted ' + r.n + ' object(s).' + (r.skipped ? ' Some parts were left out because there was no staff or measure for them.' : '') : 'There is no room to paste here. Click a measure first.');
  }
  function disarm() { armed = false; restMode = false; paintArm(); }
  function hideGhost() { if (ghost) ghost.hidden = true; }
  // What a click at (x, y) would do: staff under the pointer, snapped pitch, and where in the measure the note goes.
  function target(x, y) {
    if (!ed || !hits.measures.length) return null;
    let best = null;
    for (const h of hits.measures) { if (x < h.x0 || x >= h.x1) continue; h.staffs.forEach((t, s) => { const dd = Math.abs(y - (t + 2 * sp)); if (dd <= 8.5 * sp && (!best || dd < best.dd)) best = { hm: h, s, dd }; }); }
    if (!best || !ed.store.has(best.hm.m)) return null;
    const { hm, s } = best, top0 = hm.staffs[s], clef = hm.clefs[s] || 'g', stf = ed.staves[s];
    if (!stf || stf.tab || String(clef)[0] === 'p') return null;
    const n = Math.round((y - top0) / (sp / 2)); if (n < -13 || n > 21) return null;
    const dia = (CLEFS[clef]?.top ?? 38) - n, step = ((dia % 7) + 7) % 7, oct = Math.floor(dia / 7);
    const v = +$('se-voice').value, evs = hits.events.filter(h => h.m === hm.m && h.s === s && h.v === v).sort((a, b) => a.x - b.x);
    const col = restMode ? null : evs.find(h => x >= h.x - 4 && x <= h.x + h.w);
    const colEv = col ? ed.eventAt([col.m, col.s, col.v, col.i]) : null, chord = !!colEv && (colEv.k === 'n' || colEv.k === 'c'), onRest = !!colEv && colEv.k === 'r';
    let i = 0, prev = null, next = null; for (const h of evs) { if (h.x + h.w / 2 <= x) { i = h.i + 1; prev = h; } else if (!next) next = h; }
    let gx; if (col) { gx = col.x; i = chord ? col.i + 1 : col.i; } else { const a = prev ? prev.x + prev.w : hm.cx, b = next ? next.x : a + 2 * sp; gx = Math.max(hm.cx, Math.min(hm.x1 - 1.6 * sp, next ? (a + b) / 2 - 0.6 * sp : a + 0.6 * sp)); }
    const alter = ed.input.alter ?? keyAlters(ed.state(hm.m).ks)[step];
    return { hm, m: hm.m, s, v, i, n, step, oct, alter, chord, onRest, gx, top: top0 };
  }
  function hover(e) {
    if (!canvas) return; const r = canvas.getBoundingClientRect(), t = target(e.clientX - r.left, e.clientY - r.top);
    if (!ghost) { ghost = document.createElement('div'); ghost.style.cssText = 'position:absolute;pointer-events:none;z-index:3;left:0;top:0'; wrap.append(ghost); }
    if (!t) { ghost.hidden = true; return; }
    const hy = t.top + t.n * sp / 2, hw = 1.3 * sp, solid = (ed.input.d || 4) >= 4, col = 'rgba(30,110,230,.75)';
    let h = '';
    for (let k = t.n < 0 ? Math.ceil(t.n / 2) * 2 : 10; t.n < 0 ? k <= -2 : k <= t.n; k += t.n < 0 ? 2 : 2) h += `<div style="position:absolute;left:${t.gx - 0.5 * sp}px;top:${t.top + k * sp / 2 - 0.5}px;width:${hw + sp}px;height:1px;background:${col}"></div>`;
    if (restMode) h += `<div style="position:absolute;left:${t.gx}px;top:${t.top + 1.5 * sp}px;width:${hw}px;height:${sp / 2}px;background:${col}"></div>`;
    else h += `<div style="position:absolute;left:${t.gx}px;top:${hy - sp / 2}px;width:${hw}px;height:${sp}px;box-sizing:border-box;border-radius:50%;transform:rotate(-20deg);border:2px solid ${col};background:${solid ? col : 'transparent'}"></div>`
      + `<div style="position:absolute;left:${t.gx + hw + 3}px;top:${hy - 8}px;font:11px system-ui,sans-serif;color:#1e6ee6;white-space:nowrap">${STEPS[t.step]}${t.alter === 1 ? '♯' : t.alter === -1 ? '♭' : ''}${t.oct}${t.chord ? ' (adds to chord)' : ''}</div>`;
    ghost.innerHTML = h; ghost.hidden = false;
  }
  function commit(x, y) {
    const t = target(x, y); hideGhost(); if (!t) return;
    run(() => {
      ed.setCursor(t.m, t.s, t.v, t.i); ed.select([]);
      if (restMode) { ed.enterRest(); return; }
      const ow = ed.input.overwrite; if (t.onRest) ed.input.overwrite = true;
      try { const midi = ed.enterNote(STEPS[t.step], t.chord, t.oct); if (midi != null) preview(midi); } finally { ed.input.overwrite = ow; }
    });
  }
  // Zoom: buttons, Ctrl+wheel, pinch and Ctrl+= / Ctrl+-. The cursor bar (or the bar under the pointer) stays in view.
  const SP_MIN = 5, SP_MAX = 20;
  function syncZoom() { const z = dlg.querySelector('#se-zoom'); if (z) { let b = z.options[0]; for (const o of z.options) if (Math.abs(+o.value - sp) < Math.abs(+b.value - sp)) b = o; z.value = b.value; } const l = $('se-zoomlbl'); if (l) l.textContent = Math.round(sp / 8 * 100) + '%'; }
  function setSp(ns, anchor) { ns = Math.max(SP_MIN, Math.min(SP_MAX, ns)); if (Math.abs(ns - sp) < 1e-3) return; zoomAnchor = anchor ?? null; sp = ns; syncZoom(); schedule(); }
  const zoomBy = f => { if (ed || srcFile) { setSp(sp * f, ed ? ed.cur.m : null); say('Zoom ' + Math.round(Math.max(SP_MIN, Math.min(SP_MAX, sp * f)) / 8 * 100) + '%.'); } };
  const zoomReset = () => { if (ed || srcFile) { setSp(8, ed ? ed.cur.m : null); say('Zoom 100%.'); } };
  // Wheel over the score turns pages; Ctrl+wheel (and a trackpad pinch) zooms, keeping the bar under the pointer in view.
  function onWheel(e) {
    e.preventDefault(); if (!ed && !srcFile) return;
    const px = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaMode === 2 ? e.deltaY * 400 : e.deltaY;
    if (!e.ctrlKey && !e.metaKey) { wheelAcc += px; if (Math.abs(wheelAcc) >= 40) { const next = wheelAcc > 0 ? view.next : view.prev; wheelAcc = 0; if (next !== top) { top = next; schedule(); } } return; }
    const f = Math.exp(-Math.max(-300, Math.min(300, px)) * (Number.isInteger(e.deltaY) ? 0.003 : 0.01));
    const r = canvas.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
    const hm = hits.measures.find(h => x >= h.x0 && x < h.x1 && y >= h.staffs[0] - 3 * sp && y <= h.staffs[h.staffs.length - 1] + 7 * sp);
    setSp(sp * f, hm ? hm.m : null);
  }
  let drag = null, barHint = false;
  // The bar line under the pointer: the bar number whose right-hand line it is (-1 = the line that opens the score), or null. A few pixels either side count, at every zoom.
  const BAR_HIT = 6;
  function barAt(x, y) {
    if (!ed) return null;
    for (const h of hits.measures) {
      const t0 = h.staffs[0] - 2, t1 = h.staffs[h.staffs.length - 1] + 4 * sp + 2; if (y < t0 || y > t1) continue;
      if (Math.abs(x - h.x1) <= BAR_HIT && h.m < ed.count) return h.m;
      if (h.m === 0 && Math.abs(x - h.x0) <= BAR_HIT) return -1;
    }
    return null;
  }
  function barHover(e) {
    const r = canvas.getBoundingClientRect(), b = barAt(e.clientX - r.left, e.clientY - r.top), hit = b !== null && !hits.events.some(h => { const x = e.clientX - r.left, y = e.clientY - r.top; return x >= h.x - 4 && x <= h.x + h.w && y >= h.y0 && y <= h.y1; });
    if (hit) { canvas.style.cursor = 'pointer'; canvas.title = 'Bar line: click to select it, then press Delete to remove it'; barHint = true; }
    else if (barHint) { canvas.style.cursor = ''; canvas.title = ''; barHint = false; }
  }
  function bindCanvas() {
    canvas.addEventListener('keydown', onKey);
    canvas.addEventListener('wheel', onWheel, { passive: false });
    canvas.addEventListener('pointerleave', () => { if (!drag) hideGhost(); });
    canvas.addEventListener('contextmenu', e => { if (!armed || !ed) return; e.preventDefault(); const r = canvas.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top, h = hits.events.find(q => x >= q.x - 4 && x <= q.x + q.w && y >= q.y0 && y <= q.y1); if (h) { ed.select([h.key]); run(() => ed.deleteSelection()); } });
    canvas.addEventListener('pointerdown', e => {
      canvas.focus(); if (!ed) return; const now = performance.now();
      if (e.pointerType === 'pen') lastPen = now; else if (e.pointerType === 'touch' && $('se-pen').checked && (now - lastPen < 1500 || (e.width > 40 && e.height > 40))) return; // palm rejection while drawing with a pen
      const r = canvas.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
      const hitE = hits.events.find(h => x >= h.x - 4 && x <= h.x + h.w && y >= h.y0 && y <= h.y1);
      if (armed && e.button !== 0) return;
      drag = { id: e.pointerId, x0: x, y0: y, hit: hitE, bar: !hitE && !armed && e.button === 0 ? barAt(x, y) : null, mode: armed ? 'arm' : null, add: e.ctrlKey || e.shiftKey, steps: 0, type: e.pointerType };
      if (armed) hover(e);   // a note that is not selected yet is selected when the button is released; dragging from it draws the selection box
      try { canvas.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    });
    canvas.addEventListener('pointermove', e => {
      if (armed && (!drag || drag.mode === 'arm')) { if (!drag || e.pointerId === drag.id) hover(e); return; }
      if (!drag && !armed && !ctl.tool()) barHover(e);
      if (!drag || e.pointerId !== drag.id) return; const r = canvas.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top, dx = x - drag.x0, dy = y - drag.y0;
      if (!drag.mode && Math.hypot(dx, dy) > 5) drag.mode = drag.hit && ed.sel.has(drag.hit.key) ? 'move' : ($('se-click').checked || ($('se-pen').checked && e.pointerType === 'pen') ? 'none' : 'band');
      if (drag.mode === 'band') { const b = band(); b.hidden = false; Object.assign(b.style, { left: Math.min(drag.x0, x) + 'px', top: Math.min(drag.y0, y) + 'px', width: Math.abs(dx) + 'px', height: Math.abs(dy) + 'px' }); }
      else if (drag.mode === 'move') { drag.steps = -Math.round(dy / (sp / 2)); drag.fine = e.shiftKey && !drag.add; say(drag.steps ? 'Moving ' + (drag.steps > 0 ? 'up ' : 'down ') + Math.abs(drag.steps) + (drag.fine ? ' semitone' : ' step') + (Math.abs(drag.steps) === 1 ? '' : 's') + '. Let go to apply, Esc to cancel.' : 'Drag up or down to change the pitch (hold Shift for semitones, Esc cancels).'); }
    });
    const finish = e => {
      if (!drag || e.pointerId !== drag.id) return; const d = drag; drag = null; band().hidden = true; const r = canvas.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
      if (e.type === 'pointercancel') { hideGhost(); return; }
      if (e.button === 2 && !d.hit && ed.barSel != null) return;   // right-click on a bar line: the menu keeps it selected
      if (d.mode === 'arm') { commit(x, y); return; }
      if (d.mode === 'band') { const x1 = Math.min(d.x0, x), x2 = Math.max(d.x0, x), y1 = Math.min(d.y0, y), y2 = Math.max(d.y0, y); const keys = [...hits.events, ...(hits.marks || [])].filter(h => h.x + h.w >= x1 && h.x <= x2 && h.y1 >= y1 && h.y0 <= y2).map(h => h.key); const old = d.add ? [...ed.sel] : []; ed.select([...old, ...keys.filter(k => !old.includes(k))]); say(keys.length ? keys.length + ' selected. Drag them up or down to change pitch, or use the Properties panel.' : 'Nothing in that box.'); return; }
      if (d.mode === 'move') { if (d.steps) { const keys = [...ed.sel], fine = d.fine; run(() => { if (fine) ed.transpose(d.steps); else ed.shiftStep(d.steps); say('Moved ' + Math.abs(d.steps) + (fine ? ' semitone' : ' step') + (Math.abs(d.steps) === 1 ? '' : 's') + (d.steps > 0 ? ' up.' : ' down.')); }).then(() => ed.select(keys)); } return; }
      if (d.mode === 'none') { /* fall through: click-adds mode treats a drag as a click */ }
      if (!d.hit && d.bar !== null && d.bar !== undefined && !d.add) {   // a click on a bar line selects it (Delete removes it, Esc lets go)
        if (ed.selectBarLine(d.bar)) { const c = ed.canDeleteBarLine(d.bar); say(c.ok ? 'Bar line selected. Press Delete to join bars ' + (d.bar + 1) + ' and ' + (d.bar + 2) + ', or Esc to let go.' : 'Bar line selected. ' + c.why); }
        return;
      }
      const hitE = d.hit;
      if (hitE) { run(() => { ed.setCursor(hitE.m, hitE.s, hitE.v, hitE.i + 1); if (d.add) ed.select([hitE.key], true); else ed.select([hitE.key]); const ev = ed.eventAt([hitE.m, hitE.s, hitE.v, hitE.i]); const p = ev?.k === 'n' ? ev.p : ev?.k === 'c' ? ev.p[0] : null; if (p) preview(midiOf(parsePitch(p))); }); return; }
      const hm = hits.measures.find(h => d.x0 >= h.x0 && d.x0 < h.x1 && d.y0 >= h.staffs[0] - 40 && d.y0 <= h.staffs[h.staffs.length - 1] + 4 * sp + 40);
      if (!hm) { if (!d.add) ed.select([]); return; }
      run(() => {
        let s = 0, best = 1e9; hm.staffs.forEach((t, i) => { const dd = Math.abs(d.y0 - (t + 2 * sp)); if (dd < best) { best = dd; s = i; } });
        const v = +$('se-voice').value, vv = ed.M(hm.m).v[s][v] || []; let i = 0; const here = hits.events.filter(h => h.m === hm.m && h.s === s && h.v === v); for (const h of here) if (h.x < d.x0 - 2) i = h.i + 1;
        if (i > vv.length) i = vv.length; ed.setCursor(hm.m, s, v, i); ed.select([]);
        const pen = $('se-pen').checked && d.type === 'pen';
        if ($('se-click').checked || pen) { const clef = hm.clefs[s], dia = CLEFS[clef].top - Math.round((d.y0 - hm.staffs[s]) / (sp / 2)), step = ((dia % 7) + 7) % 7, oct = Math.floor(dia / 7); const midi = ed.enterNote(STEPS[step], false, oct); if (midi != null) preview(midi); }
      });
    };
    canvas.addEventListener('pointerup', finish); canvas.addEventListener('pointercancel', finish);
  }
  // ------------------------------------------------------------ piano panel
  function togglePiano() {
    const host = $('se-piano'); if (!host.hidden) { host.hidden = true; $('se-pianoBtn').classList.remove('on'); return; }
    host.hidden = false; $('se-pianoBtn').classList.add('on'); if (piano) return;
    piano = mountPiano(host, { ed: () => ed, say, run, preview: (n, vel, ch) => globalThis.hmpMidiBridge?.previewNote(Math.max(0, Math.min(127, n)), ed?.staves[ed.cur.s]?.prog || 0, 450, vel, ch), hide: () => { host.hidden = true; $('se-pianoBtn').classList.remove('on'); } });
  }
  // ------------------------------------------------------------ keyboard layer (score-panel-keys.mjs)
  const togglePlay = () => { if (pb.state === 'playing') pb.stop(); else void play(); };
  const keys = mountKeys({ dlg, ed: () => ed, run, say, openForm, clefs: CLEF_IDS.map(c => [c, clefName(c)]), zoomBy, zoomReset, barStep, toggleInsp: () => toggleInsp(), togglePiano: () => togglePiano(), togglePlay, newScore: () => newScore(), openFileDialog: () => $('se-open').click(), openPalette: () => { if (ed) openPopup(); }, exportMidi: () => void doExport('mid') });
  // keys that must work wherever the focus is: Ctrl+Alt+N, Ctrl+O, Ctrl+K, Ctrl+E; and letters typed while a toolbar button has the focus go to the score
  dlg.addEventListener('keydown', e => {
    if (keys.globalKey(e)) return; if (e.defaultPrevented || !ed || !canvas || e.target === canvas) return;
    const t = e.target; if (t.closest?.('dialog.se-dlg, .se-popup, .se-insp, .se-piano, .se-chords, [role=menu]')) return;
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) && t.type !== 'checkbox') return;
    if (t.tagName === 'BUTTON' && (e.key === ' ' || e.key === 'Enter')) return;
    if (e.key === 'Tab' || e.key === 'Escape' || e.key === '?' || /^F\d+$/.test(e.key) || e.key === 'Shift' || e.key === 'Control' || e.key === 'Alt' || e.key === 'Meta') return;
    canvas.focus(); onKey(e);
  });
  // after a toolbar button or list was used the focus returns to the score, so letter keys keep entering notes
  const refocus = () => setTimeout(() => { if (!ed || !canvas || !popup.hidden || dlg.querySelector('dialog.se-dlg[open]') || document.querySelector('dialog.hmp-shortcuts[open]')) return; const a = document.activeElement; if (a && a !== canvas && dlg.contains(a) && !a.closest('.se-insp, .se-piano, .se-popup, .se-chords, dialog') && (a.tagName === 'BUTTON' || a.tagName === 'SELECT' || a.tagName === 'SUMMARY' || (a.tagName === 'INPUT' && a.type === 'checkbox'))) canvas.focus(); }, 80);
  $('se-popup').closest('dialog')?.addEventListener('click', e => { const b = e.target.closest?.('button'); if (b && !b.closest('dialog.se-dlg, .se-popup, .se-insp, .se-piano, .se-chords') && b.id !== 'se-tabsBtn' && b.id !== 'se-keys') refocus(); });
  dlg.addEventListener('change', e => { if (e.target.closest?.('.se-top')) refocus(); });
  // ------------------------------------------------------------ buttons
  $('se-new').onclick = newScore; $('se-open').onclick = () => { $('se-file').accept = '.hmpscore,.nwc,.nwctxt,.mxl,.musicxml,.mscx,.mscz,.mid,.midi,.kar'; $('se-file').click(); }; $('se-midi-in').onclick = () => { $('se-file').accept = '.mid,.midi,.kar'; $('se-file').click(); };
  $('se-file').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) void openFile(f); };
  $('se-close').onclick = () => { void globalThis.hmpTools.close('score-editor'); };
  $('se-save').onclick = () => void saveScore(); $('se-play').onclick = () => void play(); $('se-pause').onclick = () => pb.pause(); $('se-stop').onclick = () => pb.stop(); $('se-standBtn').onclick = () => void openStandFromPanel();
  $('se-export').onchange = e => { const v = e.target.value; e.target.value = ''; if (v) void doExport(v); };
  stv = mountStaffTools({ dlg, getEd: () => ed, run, say, call, schedule, clefs: CLEF_IDS.map(c => [c, clefName(c)]), gm: GM });
  $('se-info').onclick = infoDialog; $('se-dyn').onclick = () => ctl.dynamicsDialog(); $('se-page').onclick = pageDialog; $('se-mixer').onclick = mixerDialog; $('se-pianoBtn').onclick = togglePiano;
  function toggleInsp() { const a = $('se-insp'); a.hidden = !a.hidden; $('se-inspBtn').classList.toggle('on', !a.hidden); $('se-inspBtn').setAttribute('aria-pressed', String(!a.hidden)); syncUi(); schedule(); }
  $('se-inspBtn').onclick = toggleInsp;
  { const mq = globalThis.matchMedia?.('(max-width:640px)'); const fit = () => { if (!mq) return; const a = $('se-insp'); a.hidden = mq.matches; $('se-inspBtn').classList.toggle('on', !a.hidden); $('se-inspBtn').setAttribute('aria-pressed', String(!a.hidden)); }; let was = mq?.matches; fit(); const chg = () => { if (mq && mq.matches !== was) { was = mq.matches; fit(); } }; mq?.addEventListener?.('change', chg); window.addEventListener('resize', chg); }   // small screens: the details panel is a bottom sheet that starts closed
  $('se-zoomin').onclick = () => zoomBy(1.15); $('se-zoomout').onclick = () => zoomBy(1 / 1.15);
  $('se-del').onclick = () => { run(() => ed.deleteSelection()); canvas?.focus(); }; $('se-props').onclick = () => objs.props();
  $('se-barline').onclick = () => { if (ed) run(() => endBar()); canvas?.focus(); };
  $('se-barmode').value = barPref(); $('se-barmode').onchange = () => { const v = $('se-barmode').value === 'auto' ? 'auto' : 'typed'; try { localStorage.setItem(BARKEY, v); } catch { /* not remembered */ } if (ed) { ed.input.bars = v; syncUi(); } say(v === 'typed' ? 'Bar lines are typed now: press | to end a bar.' : 'Bar lines are automatic now: a full bar starts the next one by itself.'); canvas?.focus(); };
  $('se-bprev').onclick = () => { if (ed) barStep(-1); canvas?.focus(); }; $('se-bnext').onclick = () => { if (ed) barStep(1); canvas?.focus(); };
  const SC = globalThis.HmpEditorShortcuts;
  const keySheet = SC?.attach({ dialog: dlg, title: 'Score editor', groups: [
    { name: 'Start, open and save', items: [['Ctrl + Alt + N', 'New score (one empty bar; end each bar with |)'], ['Ctrl + O', 'Open a score or MIDI file'], ['Ctrl + S', 'Save score'], ['Ctrl + E', 'Export a MIDI file'], ['Ctrl + K', 'Tools popup (six tabs: notes and marks, dynamics and tempo, text and lines, bars and repeats, staff and voices, edit): arrows choose, Enter opens, Esc closes'], ['?', 'This list'], ['Esc', 'Stop a tool or clear the selection; at the end it leaves the editor (asks if unsaved)']] },
    { name: 'Enter notes', items: [['A–G', 'Note (nearest octave, or the octave you set)'], ['Shift + A–G', 'Add to the chord of the last note'], ["' / ,", 'Next note one octave higher / lower'], ['Shift + PageUp / PageDown', 'Same (octave of the next note, shown in the status chip)'], ['Up / Down', 'Nothing selected: octave of the next note. The note you just typed is selected, so Up / Down moves it a step'], ['Ctrl + Alt + 2–9', 'Add a 2nd … 9th above the selected notes (Shift: below)']] },
    { name: 'Lengths, rests and ties', items: [['1–7', 'Length: 1 = 64th, 2 = 32nd, 3 = 16th, 4 = eighth, 5 = quarter, 6 = half, 7 = whole'], ['Shift + 1–7', 'Dotted length (shown in the chip, e.g. “dotted 16th”)'], ['.', 'Dot on / double dot / off'], ['R / 0', 'Rest of the current length'], ['T', 'Tie the last note to the next one (or the selected notes)'], ['S', 'Slur over the selection'], ['Ctrl + 2–7 / Alt + Shift + 2–7', 'Duplet, triplet, quadruplet, quintuplet, sextuplet, septuplet (same key again stops); Ctrl + 0 / Alt + Shift + 0 = no tuplet'], ['Insert', 'Overwrite mode']] },
    { name: 'Accidentals', items: [['+ / -', 'Sharp / flat for the NEXT note (again: double). The chip shows “next: ♯”'], ['=', 'Natural'], ['* / /', 'Quarter tone up / down'], ['Alt + Shift + .  /  Alt + .  /  Alt + -', 'Accent / staccato / tenuto on the selection']] },
    { name: 'Move and select', items: [['Left / Right', 'Cursor by one note'], ['Home / End', 'Start / end of the bar'], ['Ctrl + Left / Right', 'Previous / next bar (Tab and Shift + Tab leave the score, as usual)'], ['Ctrl + Home / End', 'First / last bar'], ['Ctrl + G', 'Go to bar number …'], ['Enter', 'Next bar'], ['Alt + Up / Down', 'Staff above / below'], ['Alt + 1–8', 'Voice 1–8'], ['Shift + Left / Right', 'Select from the cursor, note by note'], ['Ctrl + A / Ctrl + Shift + A', 'Select the staff / the bar']] },
    { name: 'Change notes', items: [['Up / Down', 'Selected notes one step'], ['Shift + Up / Down  or  Ctrl + Up / Down', 'Selected notes one octave'], ['Ctrl + Shift + Up / Down', 'Selected notes one semitone'], ['Delete / Backspace', 'Delete (Backspace removes the note before the cursor; at the start of a bar it removes the bar line and joins the bars)'], ['Ctrl + Z / Ctrl + Shift + Z / Ctrl + Y', 'Undo / redo'], ['Ctrl + X / C / V', 'Cut / copy / paste (nothing selected: copies the bar)'], ['Alt + R', 'Repeat the last note'], ['H / Shift + H', 'Hide / hide and mute']] },
    { name: 'Bars, staves, key, tempo', items: [['|', 'End the bar here (Korean keyboard: Shift + ₩). At the end of a bar: start the next one. In the middle: cut the bar for all staves'], ['Backspace', 'At the start of a bar: remove the bar line (join with the bar before)'], ['Ctrl + Insert / Ctrl + Delete', 'Insert an empty bar after this one / delete this bar'], ['Ctrl + Alt + D', 'Copy this bar into a new bar after it'], ['Ctrl + Shift + N  or  Alt + Insert', 'Add a staff below (no dialog)'], ['Alt + Delete', 'Remove this staff'], ['Alt + T', 'Tempo from the cursor (type the number, Enter)'], ['Alt + K', 'Key, time signature, clef and tempo of this bar'], ['Ctrl + Alt + M', 'All settings of this bar']] },
    { name: 'Loudness, grace notes, ornaments', items: [['Alt + D', 'Loudness (pp … ff, sfz), cresc., dim. or any word'], ['Alt + G / Alt + Shift + G / Ctrl + Shift + G', 'Grace-note entry: slashed / appoggiatura / after-grace'], ['Ctrl + Alt + G', 'Turn the selection into grace notes'], ['Alt + Shift + T M P N I E A F B C', 'Trill, mordent, upper mordent, turn, inverted turn, tremolo, arpeggio, fermata, breath, caesura']] },
    { name: 'Play and view', items: [['Space', 'Play from the cursor / stop'], ['Ctrl + = / Ctrl + - / Ctrl + 0', 'Zoom in / out / 100% (Ctrl + wheel too)'], ['PageUp / PageDown', 'Scroll one page (the wheel too)'], ['Alt + I', 'Details panel on / off'], ['Alt + P', 'Piano / drum entry panel'], ['Menu key / Shift + F10', 'Settings of the selected object']] },
  ] });
  if (keySheet) {   // the shared "?" sheet: Tab stays on it, and the focus goes back to the staff when it closes
    const open0 = keySheet.open; keySheet.open = () => { open0(); const sh = document.querySelector('dialog.hmp-shortcuts'); if (sh && !sh._scoreKeys) { sh._scoreKeys = 1; dialogKeys(sh, { canvas }); sh.addEventListener('close', () => canvas?.focus()); } };
  }
  if (keySheet) $('se-keys').onclick = () => keySheet.open(); else $('se-keys').hidden = true;
  if (SC) for (const [id, k] of [['se-undo', 'Ctrl+Z'], ['se-redo', 'Ctrl+Shift+Z'], ['se-play', 'Space'], ['se-del', 'Delete'], ['se-tie', 'T'], ['se-slur', 'S'], ['se-rest', 'R'], ['se-dot', '.'], ['se-sharp', '+'], ['se-flat', '-'], ['se-nat', '=']]) SC.tip($(id), k);
  { const pk = globalThis.document; pk.addEventListener('close', e => { if (e.target?.classList?.contains('hmp-shortcuts') && ed && dlg.open) canvas?.focus(); }, true); }   // the shortcut sheet hands the focus back to the score
  $('se-undo').onclick = () => { run(() => ed.undo()); canvas?.focus(); }; $('se-redo').onclick = () => { run(() => ed.redo()); canvas?.focus(); };
  for (const b of dlg.querySelectorAll('[data-dur]')) b.onclick = () => { const d = +b.dataset.dur; if (armed && ed?.input.d === d) disarm(); else { armed = true; paintArm(); } run(() => ed.setDuration(d)); canvas?.focus(); };
  $('se-dot').onclick = () => run(() => ed.toggleDot()); $('se-rest').onclick = () => { if (armed) { restMode = !restMode; paintArm(); canvas?.focus(); } else run(() => ed.enterRest()); };
  $('se-sharp').onclick = () => run(() => ed.setAccidental(1)); $('se-flat').onclick = () => run(() => ed.setAccidental(-1)); $('se-nat').onclick = () => run(() => ed.setAccidental(0));
  accPal = mountAccPalette($('se-accs'), () => ed, run);
  mountChordStrip(dlg, { ed: () => ed, playM: () => playM }); // read-only "Suggested chord" strip under the score view
  $('se-tie').onclick = () => run(() => ed.toggleFlag('tie')); $('se-slur').onclick = () => run(() => ed.toggleSlur());
  $('se-tuplet').onchange = e => run(() => ed.setTuplet(e.target.value ? e.target.value.split(':').map(Number) : null));
  $('se-click').onchange = paintMode; $('se-pen').onchange = paintMode;
  $('se-over').onclick = () => { ed.input.overwrite = !ed.input.overwrite; say(ed.input.overwrite ? 'Overwrite on: new notes replace the notes they land on.' : 'Overwrite off: new notes are inserted.'); syncUi(); };
  $('se-voice').onchange = e => run(() => ed.setCursor(ed.cur.m, ed.cur.s, +e.target.value, ed.voice(ed.cur.m, ed.cur.s, +e.target.value).length));
  $('se-scroll').oninput = e => { top = +e.target.value; schedule(); };
  new ResizeObserver(() => schedule()).observe(wrap);
  // focus goes back to the score after any popup closes (keyboard users continue where they were)
  new MutationObserver(ms => { if (ms.some(m => [...m.removedNodes].some(n => n.classList?.contains('se-dlg'))) && !dlg.querySelector('dialog.se-dlg[open]')) canvas?.focus(); }).observe(dlg, { childList: true });
  dlg.addEventListener('keydown', e => { if (e.key !== 'Escape') return; if (e.target.closest?.('[role=menu]')) return; if (!popup.hidden && !e.target.closest?.('dialog.se-dlg')) { e.stopPropagation(); closePopup(); return; } /* the object menu closes itself */ e.stopPropagation(); if (drag && drag.mode !== 'arm') { try { canvas.releasePointerCapture(drag.id); } catch { /* ignore */ } drag = null; band().hidden = true; say('Drag cancelled, nothing changed.'); return; } if (ctl.cancelDrag()) return; if (/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return; if (ctl.tool()) { ctl.disarm(); say('Tool stopped.'); return; } if (armed) disarm(); else if (ed?.sel.size || ed?.barSel != null) ed.select([]); else if (e.target.closest?.('dialog') === dlg) void globalThis.hmpTools?.close('score-editor'); /* nothing left to cancel: Esc leaves the editor (asks first when there are unsaved changes) */ }, true);
  dlg.addEventListener('cancel', e => { if (ed?.dirty) { e.preventDefault(); void confirmClose().then(ok => { if (ok) globalThis.hmpTools.close('score-editor'); }); } });
  window.addEventListener('beforeunload', e => { if (ed?.dirty && dlg.open) { e.preventDefault(); e.returnValue = ''; } });
  // ------------------------------------------------------------ music stand (full-screen performance view, score-stand.mjs)
  let standApi = null;
  async function openStandFromPanel() {
    if (standApi) return;
    try {
      const { openStand } = await import('./score-stand.mjs?v=9503289f');
      const items = []; if (ed) { await pushChanges(); items.push({ name: title + '.hmpscore', file: srcFile || null, size: srcFile ? srcFile.size : 0, overlay: ed.store.describe(new Set()) }); }
      standApi = await openStand({ items, onClose: () => { standApi = null; if (host?.mode === 'page') { host.claim(); void api.onOpen(); } } });
    } catch (e) { console.warn('[score] stand', e); say('The music stand could not be opened. Try again.'); }
  }
  // ------------------------------------------------------------ lifecycle
  const api = {
    focus() { if (canvas) canvas.focus(); else $('se-new').focus(); }, openFile, saveScore, confirmClose, state: () => ({ ed, count, top, readOnly: false, fontOK }), ed: () => ed, importMidi,
    async onOpen() { hold = true; objs.attach(); try { await startView(); if (opening) { /* a file is being opened right now: it sets everything up itself */ } else if (srcFile && ed) { await call('openFile', { file: srcFile }); fresh = false; sentIds = new Set(); sentRev = -1; await pushChanges(); } else if (ed) { fresh = true; sentIds = new Set(); sentRev = -1; await pushChanges(); } else say('Choose New (Ctrl+Alt+N), Open score (Ctrl+O) or Import MIDI to begin.'); } finally { hold = false; } schedule(); syncUi(); if (ed) canvas?.focus(); else $('se-new').focus(); },
    onClose() { objs.dispose(); pb.stop(); globalThis.hmpMidiBridge?.release?.(); standApi?.close(); stopView(); resetDoc(); },
    _test: { call, midiBlob, doc: () => ed, windowMeasures: (a, b) => readRange(a, b), render, view: () => view, setTop: t => { top = t; }, hits: () => hits, run, showTab, openStaff: staffDialog, openPage: pageDialog },
  };
  syncUi();
  return api;
}
