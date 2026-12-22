// Keyboard layer of the score editor panel: every operation needed to copy a MIDI score has a key, no mouse needed. MIT.
// handle(e) is called first by the score view's key handler and returns true when it used the key. globalKey(e) is for keys that must also work
// when the focus is on a toolbar button or when no score is open yet.
import { addStaffAt, deleteStaffAt } from './score-staves.mjs?v=587e1d00';

const TUPLET = { 2: [2, 3], 3: [3, 2], 4: [4, 3], 5: [5, 4], 6: [6, 4], 7: [7, 4] };
const TUPLET_NAME = { 2: 'duplet', 3: 'triplet', 4: 'quadruplet', 5: 'quintuplet', 6: 'sextuplet', 7: 'septuplet' };
const DUR_OF = { 1: 64, 2: 32, 3: 16, 4: 8, 5: 4, 6: 2, 7: 1 };
const DYN = ['pppp', 'ppp', 'pp', 'p', 'mp', 'mf', 'f', 'ff', 'fff', 'ffff', 'sf', 'sfz', 'sffz', 'sfp', 'fp', 'fz', 'rfz'];
const KEY_FIELDS = [{ k: 'ks', l: 'Key: sharps (+) or flats (-), e.g. 2 = D major, -3 = E♭ major', t: 'number', min: -7, max: 7 }, { k: 'ts', l: 'Time signature, e.g. 3/4', t: 'ts' }, { k: 'clef', l: 'Clef of this staff', t: 'select', opts: [] }, { k: 'tmp', l: 'Tempo from this bar (beats per minute)', t: 'number', min: 10, max: 500 }];

export function mountKeys(X) {
  const E = () => X.ed(), say = X.say, run = X.run;
  const stop = e => { e.preventDefault(); e.stopPropagation(); };
  const ask = (title, fields, values, note) => X.openForm(X.dlg, { title, fields, values, note, ok: 'OK' });
  const tickNow = ed => ed.tickOf(ed.cur.m, ed.cur.s, ed.cur.v, ed.cur.i);

  async function gotoBar() {
    const ed = E(); if (!ed) return; const r = await ask('Go to bar', [{ k: 'n', l: 'Bar number (1 to ' + ed.count + ')', t: 'number', min: 1, max: ed.count }], { n: ed.cur.m + 1 }, 'Type the number and press Enter.');
    if (r && r.n) { run(() => { const m = ed.gotoBar(r.n); say('Bar ' + (m + 1) + '.'); }); }
  }
  async function tempoPrompt() {
    const ed = E(); if (!ed) return; const st = ed.store.has(ed.cur.m) ? ed.state(ed.cur.m) : { tmp: 120 }, tick = tickNow(ed);
    const r = await ask('Tempo from the cursor', [{ k: 'bpm', l: 'Beats per minute (quarter notes)', t: 'number', min: 10, max: 500, step: 0.1 }, { k: 'txt', l: 'Words (optional, e.g. Allegro)' }], { bpm: st.tmp }, 'The tempo changes exactly at the cursor, for all staves. Press Enter to apply.');
    if (r && r.bpm > 0) run(async () => { const o = { bpm: r.bpm }; if (r.txt) o.txt = r.txt; await ed.insertKind('tempo', o); say(tick ? 'Tempo ' + r.bpm + ' from the cursor.' : 'Tempo ' + r.bpm + ' from the start of this bar.'); });
  }
  async function keyTimeClef() {
    const ed = E(); if (!ed || !ed.store.has(ed.cur.m)) return; const st = ed.state(ed.cur.m), s = ed.cur.s;
    const fields = KEY_FIELDS.map(f => f.k === 'clef' ? { ...f, opts: X.clefs } : f);
    const r = await ask('Key, time, clef and tempo of bar ' + (ed.cur.m + 1), fields, { ks: st.ks, ts: st.ts, clef: st.clefs[s], tmp: st.tmp }, 'Changes start at this bar. Press Enter to apply, Esc to cancel.');
    if (!r) return;
    run(async () => { for (const k of ['ks', 'ts', 'tmp', 'clef']) if (k in r && r[k] !== undefined) await ed.setAttr(k, r[k], ed.cur.m); say('Bar ' + (ed.cur.m + 1) + ' changed.'); });
  }
  async function dynPrompt() {
    const ed = E(); if (!ed) return;
    const r = await ask('Loudness or expression', [{ k: 'txt', l: 'Type pp, p, mp, mf, f, ff, sfz … or cresc. / dim. (on the selected notes), or any word (placed at the cursor)' }], {}, 'Press Enter to apply.');
    const t = (r?.txt || '').trim(); if (!t) return;
    run(() => {
      if (DYN.includes(t)) { if (ed.sel.size) ed.setDynamic(t); else ed.insertKind('dyn', { v: t }); say('Loudness ' + t + '.'); }
      else if (/^cresc/i.test(t) || t === '<') { if (ed.sel.size) { ed.addSpan('hairpin', { dir: '<' }); say('Crescendo.'); } else say('Select the notes first, then enter cresc.'); }
      else if (/^dim/i.test(t) || t === '>') { if (ed.sel.size) { ed.addSpan('hairpin', { dir: '>' }); say('Diminuendo.'); } else say('Select the notes first, then enter dim.'); }
      else { ed.insertKind('expr', { txt: t }); say('Word “' + t + '” placed at the cursor.'); }
    });
  }
  function addStaff() {
    const ed = E(); if (!ed) return; run(() => {
      const at = ed.cur.s + 1, clef = ed.state(ed.cur.m).clefs[ed.cur.s] || 'g';
      if (ed.store.huge) { say('Adding staves is available for scores that fit in memory.'); return; }
      addStaffAt(ed, at, { clef }); ed.setCursor(ed.cur.m, at, 0, 0); say('Added staff ' + (at + 1) + ' below. Alt+Up / Alt+Down move between staves.');
    });
  }
  function removeStaff() { const ed = E(); if (!ed) return; run(() => { if (ed.staves.length <= 1) { say('A score needs at least one staff.'); return; } const s = ed.cur.s; if (deleteStaffAt(ed, s)) say('Staff ' + (s + 1) + ' removed. Ctrl+Z brings it back.'); }); }
  function moveStaff(d) { const ed = E(); if (!ed) return; const s = Math.max(0, Math.min(ed.staves.length - 1, ed.cur.s + d)); if (s === ed.cur.s) { say(d < 0 ? 'This is the top staff.' : 'This is the bottom staff.'); return; } run(() => { ed.setCursor(ed.cur.m, s, ed.cur.v, Math.min(ed.cur.i, ed.voice(ed.cur.m, s, ed.cur.v)?.length ?? 0)); say('Staff ' + (s + 1) + (ed.staves[s].name ? ' — ' + ed.staves[s].name : '') + '.'); }); }
  function tuplet(n) {
    const ed = E(); if (!ed) return; if (n === 0) { run(() => ed.setTuplet(null)); say('No tuplet.'); return; }
    const tp = TUPLET[n], cur = ed.input.tp, same = cur && cur[0] === tp[0] && cur[1] === tp[1];
    run(() => ed.setTuplet(same ? null : tp)); say(same ? 'Tuplet off.' : 'Next notes are ' + TUPLET_NAME[n] + 's (' + tp.join(':') + '). Same key again to stop.');
  }
  const art = (a, name) => { const ed = E(); if (!ed) return; if (!ed.sel.size) { say('Select the notes first (Shift+Left / Right), then ' + name + '.'); return; } run(() => ed.toggleArt(a)); };

  // keys that need the score view focused (called before the older key handler)
  function handle(e) {
    const ed = E(); if (!ed) return false; const k = e.key, code = e.code, ctrl = e.ctrlKey || e.metaKey, alt = e.altKey, sh = e.shiftKey;
    const digit = /^Digit([0-9])$/.exec(code)?.[1];
    if (ctrl && !alt) {
      if (!sh && (k === 'g' || k === 'G')) { stop(e); void gotoBar(); return true; }
      if (sh && (k === 'a' || k === 'A')) { stop(e); run(() => { const n = ed.selectBar(); say(n ? 'Bar ' + (ed.cur.m + 1) + ' selected (' + n + ' objects).' : 'This bar is empty.'); }); return true; }
      if (sh && (k === 'n' || k === 'N')) { stop(e); addStaff(); return true; }
      if (code === 'Equal' || code === 'NumpadAdd' || k === '+' || k === '=') { stop(e); X.zoomBy(1.15); return true; }
      if (code === 'Minus' || code === 'NumpadSubtract' || k === '-' || k === '_') { stop(e); X.zoomBy(1 / 1.15); return true; }
      if (digit === '0' && !sh) { stop(e); X.zoomReset(); return true; }
      if (digit && TUPLET[digit] !== undefined && !sh) { stop(e); tuplet(+digit); return true; }
      if (digit === '0') return false;
      if (k === 'Insert') { stop(e); run(() => { ed.insertBarAfter(); say('Inserted an empty bar after bar ' + ed.cur.m + '.'); }); return true; }
      if (k === 'Delete') { stop(e); run(async () => { const m = ed.cur.m; if (await ed.removeMeasure(m)) say('Bar ' + (m + 1) + ' deleted. Ctrl+Z brings it back.'); else say('A score needs at least one bar.'); }); return true; }
      if (k === 'Home') { stop(e); run(() => ed.setCursor(0, ed.cur.s, ed.cur.v, 0)); say('First bar.'); return true; }
      if (k === 'End') { stop(e); run(() => ed.setCursor(ed.count - 1, ed.cur.s, ed.cur.v, 1e6)); say('Last bar.'); return true; }
      if (k === 'ArrowLeft') { stop(e); X.barStep(-1); return true; }
      if (k === 'ArrowRight') { stop(e); X.barStep(1); return true; }
      if (sh && (k === 'ArrowUp' || k === 'ArrowDown')) { stop(e); if (ed.sel.size) run(() => ed.transpose(k === 'ArrowUp' ? 1 : -1)); else say('Select notes first. Ctrl+Shift+Up / Down moves them a semitone.'); return true; }
      return false;
    }
    if (ctrl && alt) {
      if (k === 'g' || k === 'G') { stop(e); if (ed.sel.size) run(() => { try { const n = ed.toggleGraceSel('acc'); say(n + ' note(s) changed. Grace notes take no time in the bar.'); } catch (x) { say(x.message); } }); else say('Select notes first, then Ctrl+Alt+G turns them into grace notes.'); return true; }
      if (k === 'd' || k === 'D') { stop(e); run(() => { if (ed.duplicateBar()) say('Bar copied to the next bar.'); }); return true; }
      return false;
    }
    if (alt && !ctrl) {
      if (sh && digit && TUPLET[digit] !== undefined) { stop(e); tuplet(+digit); return true; }
      if (sh && digit === '0') { stop(e); tuplet(0); return true; }
      if (!sh && k === 'ArrowUp') { stop(e); moveStaff(-1); return true; }
      if (!sh && k === 'ArrowDown') { stop(e); moveStaff(1); return true; }
      if (!sh && k === 'Insert') { stop(e); addStaff(); return true; }
      if (!sh && k === 'Delete') { stop(e); removeStaff(); return true; }
      if (!sh && (k === 't' || k === 'T')) { stop(e); void tempoPrompt(); return true; }
      if (!sh && (k === 'k' || k === 'K')) { stop(e); void keyTimeClef(); return true; }
      if (!sh && (k === 'd' || k === 'D')) { stop(e); void dynPrompt(); return true; }
      if (!sh && code === 'Period') { stop(e); art('stac', 'Alt+. makes them staccato'); return true; }
      if (!sh && code === 'Minus') { stop(e); art('ten', 'Alt+- makes them tenuto'); return true; }
      if (sh && code === 'Period') { stop(e); art('acc', 'Alt+Shift+. adds an accent'); return true; }
      if (!sh && (k === 'i' || k === 'I')) { stop(e); X.toggleInsp(); return true; }
      if (!sh && (k === 'p' || k === 'P')) { stop(e); X.togglePiano(); return true; }
      return false;
    }
    // plain keys
    if (k === 'Home' && !sh) { stop(e); run(() => ed.setCursor(ed.cur.m, ed.cur.s, ed.cur.v, 0)); return true; }
    if (k === 'End' && !sh) { stop(e); run(() => ed.setCursor(ed.cur.m, ed.cur.s, ed.cur.v, 1e6)); return true; }
    if (sh && (k === 'ArrowLeft' || k === 'ArrowRight')) { stop(e); run(() => { ed.extendSel(k === 'ArrowRight' ? 1 : -1); }); return true; }
    if (sh && (k === 'PageUp' || k === 'PageDown')) { stop(e); run(() => { ed.shiftEntryOct(k === 'PageUp' ? 1 : -1); }); return true; }
    if (!sh && (k === "'" || k === ',') || (k === '"' && sh)) { stop(e); run(() => { ed.shiftEntryOct(k === ',' ? -1 : 1); }); return true; }
    if (digit && DUR_OF[digit] !== undefined && !ctrl && !alt) { stop(e); run(() => ed.setLength(DUR_OF[digit], sh ? 1 : 0)); return true; }
    if (!sh && (k === 'ArrowUp' || k === 'ArrowDown')) {
      stop(e);
      if (ed.sel.size) run(() => ed.shiftStep(k === 'ArrowUp' ? 1 : -1));
      else run(() => { ed.shiftEntryOct(k === 'ArrowUp' ? 1 : -1); });
      return true;
    }
    if (k === 't' || k === 'T') { stop(e); run(() => { if (!ed.tieNext()) say('Enter a note first, then T ties it to the next one.'); }); return true; }
    if (k === ' ') { stop(e); X.togglePlay(); return true; }
    if (k === '?' ) return false;
    return false;
  }
  // keys that also work when the focus is on a toolbar button, or before any score is open
  function globalKey(e) {
    const k = e.key, ctrl = e.ctrlKey || e.metaKey, alt = e.altKey, sh = e.shiftKey;
    if (ctrl && alt && !sh && (k === 'n' || k === 'N')) { stop(e); X.newScore(); return true; }
    if (ctrl && !alt && !sh && (k === 'o' || k === 'O')) { stop(e); X.openFileDialog(); return true; }
    if (ctrl && !alt && !sh && (k === 'k' || k === 'K')) { stop(e); X.openPalette(); return true; }
    if (ctrl && !alt && !sh && (k === 'e' || k === 'E') && E()) { stop(e); X.exportMidi(); return true; }
    return false;
  }
  return { handle, globalKey, gotoBar, tempoPrompt, keyTimeClef, dynPrompt, addStaff, removeStaff, tuplet };
}
