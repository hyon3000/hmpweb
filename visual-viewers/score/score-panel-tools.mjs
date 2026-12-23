// "Edit tools" tab of the score editor: friendly buttons for the one-step edit tools (score-edit-tools.mjs) and the Measure properties dialog. MIT.
import * as T from './score-edit-tools.mjs?v=f0de28be';
import * as P from './score-measure-props.mjs?v=e945bacb';
import { openForm } from './score-dialogs.mjs?v=5a0a45b9';

const WHY = {
  huge: 'This score is too big to fix all at once. Select the bars you want to fix (up to 4000) and try again.', notloaded: 'Part of that range is still loading. Please try again in a moment.', manualbars: 'This score draws its bar lines as separate objects, so there is nothing to fix.',
  select: 'Select some notes first: drag a box around them, or click one.', nochords: 'There are no chords to split here. Select a staff with chords.', staves: 'Not enough empty staves below. Add staves under this one first.',
  notempty: 'The staves below must be empty (rests only) in those measures.', nomatch: 'Nothing lines up to merge: the notes need the same start and length.', badact: 'Please use a length like 3/4 or 5/8.', badstretch: 'The stretch must be above zero.',
  notes: 'That bar has notes after that point. Delete them first, then make the bar shorter.', badlen: 'That length is not possible.', all: 'A score needs at least one measure.', same: 'Choose two different voices.',
};
const INTERVALS = [['M', 3, 'Major third'], ['m', 3, 'Minor third'], ['P', 4, 'Perfect fourth'], ['P', 5, 'Perfect fifth'], ['M', 2, 'Major second'], ['m', 2, 'Minor second'], ['M', 6, 'Major sixth'], ['m', 6, 'Minor sixth'], ['M', 7, 'Major seventh'], ['m', 7, 'Minor seventh'], ['P', 8, 'Octave'], ['A', 4, 'Augmented fourth'], ['d', 5, 'Diminished fifth']];
const ORD = ['', '', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th', '9th'];

export function mountEditTools({ dlg, getEd, run, say, needSel }) {
  const el = (tag, o = {}) => Object.assign(document.createElement(tag), o);
  const btn = (label, fn, tip) => { const b = el('button', { textContent: label, type: 'button' }); if (tip) b.title = tip; b.onclick = () => fn(); return b; };
  const report = (r, okMsg) => { if (!r) return; if (r.ok) say(typeof okMsg === 'function' ? okMsg(r) : okMsg); else say(WHY[r.reason] || 'That could not be done here.'); };
  const tool = (label, tip, fn, okMsg, sel = true) => btn(label, () => { const ed = getEd(); if (!ed || (sel && !needSel())) return; run(() => { report(fn(ed), okMsg); }); }, tip);
  const group = (p, title, ...kids) => { const g = el('span', { className: 'se-grp' }); g.style.cssText = 'display:inline-flex;gap:3px;align-items:center;flex-wrap:wrap;margin-right:10px;padding-right:8px;border-right:1px solid #888'; g.append(el('span', { className: 'se-dim', textContent: title }), ...kids); p.append(g); };
  const sel2 = (label, opts, fn, tip) => { const l = el('label', { className: 'se-dim', title: tip || '' }); l.append(label + ' '); const s = el('select'); s.append(el('option', { value: '', textContent: 'Choose…' })); opts.forEach(([v, n]) => s.append(el('option', { value: v, textContent: n }))); s.onchange = () => { const v = s.value; s.value = ''; if (v !== '') fn(v); }; l.append(s); return l; };
  const num = (id, v, min, max, w = 46) => el('input', { type: 'number', value: v, min, max, id, style: 'width:' + w + 'px' });

  async function measureDialog() {
    const ed = getEd(); if (!ed || !ed.store.has(ed.cur.m)) return; const refs = ed.selected(), a = refs.length ? Math.min(...refs.map(r => r[0])) : ed.cur.m, b = refs.length ? Math.max(...refs.map(r => r[0])) : ed.cur.m, M0 = ed.M(a);
    const vals = { act: M0.act, nocnt: M0.nocnt, mno: M0.mno, mst: M0.mst ?? 1, sb: M0.sb, pb: M0.pb, mmb: M0.mmb, rep: M0.rep ?? 2 };
    const r = await openForm(dlg, { title: a === b ? 'Measure ' + (a + 1) + ' properties' : 'Measures ' + (a + 1) + '–' + (b + 1) + ' properties', fields: P.MEASURE_PROP_FIELDS, values: vals, note: 'Settings for this bar (or every selected bar). One Undo takes them all back.' });
    if (!r || !Object.keys(r).length) return;
    const patch = {}; for (const k of Object.keys(r)) patch[k] = r[k];
    for (const k of ['nocnt', 'sb', 'pb', 'mmb']) if (k in patch && !patch[k]) patch[k] = null;
    if ('act' in patch && !patch.act) patch.act = null;
    run(() => report(P.setMeasureProps(ed, a, b, patch), 'Measure properties changed.'));
  }
  async function askNumber(title, label, def, min, max) { const r = await openForm(dlg, { title, fields: [{ k: 'n', l: label, t: 'number', min, max, step: 1 }], values: { n: def } }); return r && r.n !== undefined ? r.n : r && Object.keys(r).length === 0 ? def : null; }
  async function filterDialog() {
    const ed = getEd(); if (!ed) return;
    const fields = [{ sec: 'Voices' }, ...[1, 2, 3, 4].map(i => ({ k: 'v' + i, l: 'Voice ' + i, t: 'check' })), { sec: 'What to select' }, ...T.FILTER_KINDS.map(([k, n]) => ({ k: 'k_' + k, l: n, t: 'check' })), { sec: 'Where' }, { k: 'cur', l: 'Only the staff with the cursor', t: 'check' }];
    const values = { v1: 1, v2: 1, v3: 1, v4: 1, cur: undefined }; T.FILTER_KINDS.forEach(([k]) => { values['k_' + k] = 1; });
    const r = await openForm(dlg, { title: 'Select by kind', fields, values, ok: 'Select', note: 'Picks matching objects from your selection, or from the part of the score that is loaded when nothing is selected.' });
    if (r === null) return; const f = { ...values, ...r }; for (const k of Object.keys(r)) if (r[k] === undefined) f[k] = undefined;
    const n = T.filterSelection(ed, { voices: [0, 1, 2, 3].filter(i => f['v' + (i + 1)]), kinds: T.FILTER_KINDS.map(x => x[0]).filter(k => f['k_' + k]), staff: f.cur ? ed.cur.s : null });
    say(n ? n + ' selected.' : 'Nothing matched.');
  }
  const similar = (what, scope) => () => { const ed = getEd(); if (!ed || !needSel()) return; const n = T.selectSimilar(ed, what, scope); say(n + ' similar selected.'); };

  function palette(p) {
    p.style.flexShrink = '0'; p.style.maxHeight = '26vh'; p.style.overflowY = 'auto';   // all tool rows reachable on small screens
    p.append(el('span', { className: 'se-dim', textContent: 'Each tool is one step: Ctrl+Z takes it back. Select notes first (drag a box).' }), el('br'));
    const ints = []; for (let n = 2; n <= 9; n++) ints.push(btn(ORD[n] + ' ▲', () => { const ed = getEd(); if (ed && needSel()) run(() => report(T.addInterval(ed, n, 1), 'Added a note a ' + ORD[n] + ' above.')); }, 'Add a note a ' + ORD[n] + ' above each selected note, following the key (Ctrl+Alt+' + n + ')'));
    const ints2 = []; for (let n = 2; n <= 9; n++) ints2.push(btn(ORD[n] + ' ▼', () => { const ed = getEd(); if (ed && needSel()) run(() => report(T.addInterval(ed, n, -1), 'Added a note a ' + ORD[n] + ' below.')); }, 'Add a note a ' + ORD[n] + ' below each selected note (Ctrl+Alt+Shift+' + n + ')'));
    group(p, 'Add interval', ...ints, ...ints2);
    group(p, 'Pitch', sel2('Transpose by', INTERVALS.flatMap(([q, n, name]) => [[q + n + ':1', name + ' up'], [q + n + ':-1', name + ' down']]), v => { const ed = getEd(); if (!ed || !needSel()) return; const [qn, d] = v.split(':'); run(() => report(T.transposeInterval(ed, qn[0], +qn.slice(1), +d), 'Transposed.')); }, 'Moves the notes by an exact interval with correct note names'));
    group(p, 'Order', tool('Retrograde', 'Play the selected notes backwards (ties and slurs follow)', ed => T.retrograde(ed), 'Reversed.'), tool('Invert', 'Turn the melody upside down around its first note', ed => T.invert(ed), 'Inverted.'), tool('Retrograde inversion', 'Backwards and upside down', ed => T.retroInvert(ed), 'Reversed and inverted.'));
    group(p, 'Staves and voices', tool('Explode', 'Spread the notes of each chord over separate staves below', ed => T.explode(ed), r => 'Chords split over ' + r.staves + ' staves.', false), tool('Implode', 'Merge the selected staves (or voices) into chords', ed => T.implode(ed), r => r.merged + ' merged into chords.', false),
      sel2('Swap voices', [['0:1', '1 ↔ 2'], ['0:2', '1 ↔ 3'], ['0:3', '1 ↔ 4'], ['1:2', '2 ↔ 3'], ['1:3', '2 ↔ 4'], ['2:3', '3 ↔ 4']], v => { const ed = getEd(); if (!ed) return; const [x, y] = v.split(':').map(Number); run(() => report(T.swapVoices(ed, x, y), 'Voices swapped.')); }, 'Swap two voices in the selected bars (or this bar)'));
    group(p, 'Bar lines', tool('Fix bar lines', 'Re-bar the selection (or the whole score) into bars of the time-signature length, tying notes over the bar lines. Like NoteWorthy “Audit Bar Lines”.', ed => ed.fixBars(), 'Bar lines fixed. Ctrl+Z undoes it.', false));
    group(p, 'Rhythm', sel2('Force length', [['1:0', 'Whole'], ['2:0', 'Half'], ['2:1', 'Dotted half'], ['4:0', 'Quarter'], ['4:1', 'Dotted quarter'], ['8:0', 'Eighth'], ['16:0', 'Sixteenth']], v => { const ed = getEd(); if (!ed || !needSel()) return; const [d, dt] = v.split(':').map(Number); run(() => report(T.forceDuration(ed, d, dt), r => 'Length set.')); }, 'Give the selected notes this length; the rest of the bar is filled with rests'),
      btn('Repeat selection ×1', () => { const ed = getEd(); if (ed && needSel()) run(() => report(T.repeatSelection(ed, 1), 'Repeated.')); }, 'Copy the selection right after itself'), btn('Repeat ×…', async () => { const ed = getEd(); if (!ed || !needSel()) return; const n = await askNumber('Repeat selection', 'How many copies?', 3, 1, 64); if (n) run(() => report(T.repeatSelection(ed, n), 'Repeated ' + n + ' times.')); }, 'Copy the selection several times in a row'));
    group(p, 'Slashes', tool('Fill bars with slashes', 'Replace the bars with one slash per beat', ed => T.fillSlash(ed), 'Filled with slashes.', false), tool('Rhythm slashes', 'Turn the selected notes into slashes, keeping their rhythm', ed => T.rhythmSlashes(ed), 'Rhythm slashes made.'));
    group(p, 'Layout', tool('Reset positions', 'Forget hand-moved objects: they snap back to automatic places (Ctrl+R)', ed => T.resetPositions(ed), r => r.n ? 'Positions reset.' : 'Nothing was moved by hand.', false));
    group(p, 'Selection', sel2('Select similar', [['pitch', 'Same pitch'], ['length', 'Same length'], ['voice', 'Same voice'], ['kind', 'Same kind of object']], v => similar(v, 'all')(), 'Select every object like the selected one'), btn('Only this staff: same pitch', similar('pitch', 'staff')), btn('Select by kind…', filterDialog, 'Pick voices, dynamics, articulations, text, lyrics…'));
    group(p, 'Measures', btn('Measure…', measureDialog, 'Measure properties: actual length, numbering, stretch, repeats, line and page breaks (Ctrl+Alt+M)'),
      btn('Insert measures…', async () => { const ed = getEd(); if (!ed) return; const n = await askNumber('Insert measures', 'How many empty measures (after the cursor measure)?', 1, 1, 999); if (n) run(() => report(P.insertMeasures(ed, n, ed.cur.m), n + ' measure(s) inserted.')); }, 'Add empty measures after the cursor measure'),
      btn('Delete measures', () => { const ed = getEd(); if (!ed) return; const refs = ed.selected(), a = refs.length ? Math.min(...refs.map(r => r[0])) : ed.cur.m, b = refs.length ? Math.max(...refs.map(r => r[0])) : ed.cur.m; run(async () => report(await P.deleteMeasures(ed, a, b), 'Deleted.')); }, 'Delete the selected measures (or the cursor measure)'),
      btn('Insert time…', async () => { const ed = getEd(); if (!ed) return; const n = await askNumber('Insert time', 'How many beats (quarter notes)?', 2, 1, 64); if (n) run(() => report(P.insertTime(ed, n, 4, ed.cur.m), 'Inserted a short bar of ' + n + ' beats.')); }, 'Add a short bar of a few beats after the cursor measure'),
      btn('Delete time…', async () => { const ed = getEd(); if (!ed) return; const n = await askNumber('Delete time', 'How many beats to cut from the end of this bar? (only rests can be cut)', 1, 1, 64); if (n) run(() => report(P.deleteTime(ed, n, 4, ed.cur.m), 'Bar shortened.')); }, 'Make this bar shorter by cutting rests from its end'));
  }
  // Ctrl+Alt+2..9 add an interval above (Shift = below), Ctrl+Alt+M opens Measure properties, Ctrl+R resets positions (only while the score canvas has focus).
  dlg.addEventListener('keydown', e => {
    const ed = getEd(); if (!ed || e.target.tagName !== 'CANVAS') return; const k = e.key.toLowerCase();
    if (e.ctrlKey && e.altKey) { const d = /^Digit([2-9])$/.exec(e.code); if (d) { e.preventDefault(); e.stopPropagation(); if (needSel()) run(() => report(T.addInterval(ed, +d[1], e.shiftKey ? -1 : 1), 'Interval added.')); } else if (k === 'm') { e.preventDefault(); e.stopPropagation(); measureDialog(); } }
    else if (e.ctrlKey && !e.altKey && !e.shiftKey && k === 'r') { e.preventDefault(); e.stopPropagation(); run(() => report(T.resetPositions(ed), 'Positions reset.')); }
  }, true);
  return { palette, measureDialog };
}
