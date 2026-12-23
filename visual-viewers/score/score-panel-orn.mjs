// 'Ornaments' palette and shortcut keys of the score editor panel (editor only). MIT.
export const ORN_GROUPS = [
  ['Trills and mordents', [['trill', 'tr', 'Trill (Alt+Shift+T)'], ['trill-sharp', 'tr #', 'Trill with a sharp above'], ['trill-flat', 'tr b', 'Trill with a flat above'], ['trill-nat', 'tr n', 'Trill with a natural above'], ['mord', 'Mordent', 'Lower mordent, with a line (Alt+Shift+M)'], ['prall', 'Upper mordent', 'Inverted mordent / prall, no line (Alt+Shift+P)'], ['mord-inv', 'Prall (line-less)', 'Same sign as the upper mordent']]],
  ['Turns and slides', [['turn', 'Turn', 'Turn (Alt+Shift+N)'], ['turn-inv', 'Inverted turn', 'Inverted turn (Alt+Shift+I)'], ['turn-slash', 'Turn with slash', 'Turn with a vertical slash'], ['slide-up', 'Slide up', 'Slide up into the note'], ['slide-down', 'Slide down', 'Slide down into the note']]],
  ['Tremolo and arpeggio', [['trem1', 'Tremolo 1', 'One stroke on the stem (Alt+Shift+E cycles 1, 2, 3 strokes, then off)'], ['trem2', 'Tremolo 2', 'Two strokes'], ['trem3', 'Tremolo 3', 'Three strokes'], ['arp', 'Arpeggio', 'Rolled chord, wavy line (Alt+Shift+A)'], ['arp-up', 'Arpeggio up', 'Wavy line with an arrow up'], ['arp-down', 'Arpeggio down', 'Wavy line with an arrow down'], ['nonarp', 'Non-arpeggio', 'Bracket: play the chord together']]],
  ['Jazz and brass', [['fall', 'Fall', 'Note falls away at the end'], ['doit', 'Doit', 'Note rises away at the end'], ['scoop', 'Scoop', 'Slides up into the note'], ['plop', 'Plop', 'Falls into the note']]],
  ['Fermatas and breaths', [['fer', 'Fermata', 'Fermata (Alt+Shift+F)'], ['fer-short', 'Short fermata', 'Short fermata'], ['fer-long', 'Long fermata', 'Long fermata'], ['fer-below', 'Fermata below', 'Fermata under the note'], ['breath', 'Breath', 'Breath mark: a short gap in playback (Alt+Shift+B)'], ['caesura', 'Caesura', 'Caesura // : a longer gap (Alt+Shift+C)']]],
  ['Articulation', [['stacc', 'Staccatissimo', 'Very short'], ['portato', 'Louré', 'Tenuto with staccato'], ['upbow', 'Up bow', 'Up bow'], ['downbow', 'Down bow', 'Down bow'], ['open', 'Open (o)', 'Open string / open note'], ['stopped', 'Stopped (+)', 'Stopped / muted'], ['snap', 'Snap pizz.', 'Bartok pizzicato'], ['harm', 'Harmonic', 'Harmonic circle']]],
];
export const ORN_LINES = [['trill', {}, 'Trill line', 'Select the notes it covers, then press: "tr" followed by a wavy line'], ['trill', { vib: 1 }, 'Vibrato line', 'A wavy line over the selected notes (no "tr")'], ['gliss', {}, 'Glissando line', 'Straight line from the first selected note to the last'], ['gliss', { wavy: 1 }, 'Wavy glissando', 'Wavy line, as for a portamento or harp gliss.'], ['gliss', { txt: 'gliss.' }, 'Gliss. line with text', 'Straight line with the word gliss.'], ['tremolo', { n: 3 }, 'Tremolo between two notes', 'Strokes between the first and last selected note']];
export function ornPalette(X) {
  const { p, ed, run, say, needSel, btn } = X;
  for (const [g, list] of ORN_GROUPS) {
    const row = document.createElement('div'); row.className = 'se-dim'; row.append(g + ': ');
    for (const [id, name, tip] of list) row.append(btn(name, () => { if (needSel()) run(() => ed().toggleOrn(id)); }, tip + '. Click again to remove it from the selected notes.'));
    p.append(row);
  }
  if (X.noLines) return;   // the lines are in the Text and lines tab
  const lr = document.createElement('div'); lr.className = 'se-dim'; lr.append('Lines (select the notes first): ');
  for (const [t, props, name, tip] of ORN_LINES) lr.append(btn(name, () => { if (needSel()) run(() => { if (!ed().addSpan(t, props)) say('Select the notes the line should cover.'); else say(name + ' added. Right-click it to change its length or look.'); }); }, tip));
  p.append(lr);
}
const KEYS = { KeyT: 'trill', KeyM: 'mord', KeyP: 'prall', KeyN: 'turn', KeyI: 'turn-inv', KeyA: 'arp', KeyF: 'fer', KeyB: 'breath', KeyC: 'caesura' };
// Alt+Shift+letter; returns true when handled. Taken: T M P N I A F B C, E (tremolo cycle), G (grace, graceKey). Alt+Shift+R stays 'repeat last' (score-panel.mjs).
export function ornKey(e, ed, run, say) {
  if (!e.altKey || !e.shiftKey || e.ctrlKey || e.metaKey) return false;
  if (e.code === 'KeyE') { run(() => { const ar = ['trem1', 'trem2', 'trem3'], cur = ed.selected().map(r => ed.eventAt(r)).find(x => x && x.ar)?.ar || [], k = ar.findIndex(a => cur.includes(a)); if (k === 2) ed.toggleOrn('trem3'); else ed.toggleOrn(ar[k + 1]); }); say('Tremolo strokes changed on the selected notes.'); return true; }
  const id = KEYS[e.code]; if (!id) return false;
  run(() => { if (!ed.toggleOrn(id)) say('Select a note first.'); }); return true;
}
