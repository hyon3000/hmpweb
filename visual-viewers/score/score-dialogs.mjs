// Score editor dialogs and the property inspector. Declarative field tables -> forms; no knowledge of the engraver. MIT.
import { KINDS, ARTICS, HEADS, BARS, STAFF_KINDS, DYNAMICS, DURATIONS, CLEFS, validateEvent, midiOf, parsePitch } from './score-model.mjs?v=ea6c3712';

// ------------------------------------------------------------------ generic helpers
export const getPath = (o, p) => p.split('.').reduce((a, k) => (a == null ? undefined : a[k]), o);
export function setPath(o, p, v) { const ks = p.split('.'); let a = o; for (let i = 0; i < ks.length - 1; i++) a = a[ks[i]] ??= {}; if (v === undefined) delete a[ks[ks.length - 1]]; else a[ks[ks.length - 1]] = v; }
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const clefName = c => ({ g: 'Treble', f: 'Bass', c: 'Alto', t: 'Tenor', p: 'Percussion', tab: 'Tablature', n: 'No clef' })[c] || c;
export const CLEF_IDS = ['g', 'f', 'c', 't', 'p', 'tab', 'n', 'g-8', 'g+8', 'g-15', 'g+15', 'f-8', 'f+8', 'c1', 'c2', 'c3', 'c4', 'c5', 'g1', 'f3', 'f5'];
export const GM = 'Acoustic Grand Piano,Bright Acoustic Piano,Electric Grand Piano,Honky-tonk Piano,Electric Piano 1,Electric Piano 2,Harpsichord,Clavinet,Celesta,Glockenspiel,Music Box,Vibraphone,Marimba,Xylophone,Tubular Bells,Dulcimer,Drawbar Organ,Percussive Organ,Rock Organ,Church Organ,Reed Organ,Accordion,Harmonica,Tango Accordion,Nylon Guitar,Steel Guitar,Jazz Guitar,Clean Guitar,Muted Guitar,Overdriven Guitar,Distortion Guitar,Guitar Harmonics,Acoustic Bass,Finger Bass,Pick Bass,Fretless Bass,Slap Bass 1,Slap Bass 2,Synth Bass 1,Synth Bass 2,Violin,Viola,Cello,Contrabass,Tremolo Strings,Pizzicato Strings,Orchestral Harp,Timpani,String Ensemble 1,String Ensemble 2,Synth Strings 1,Synth Strings 2,Choir Aahs,Voice Oohs,Synth Voice,Orchestra Hit,Trumpet,Trombone,Tuba,Muted Trumpet,French Horn,Brass Section,Synth Brass 1,Synth Brass 2,Soprano Sax,Alto Sax,Tenor Sax,Baritone Sax,Oboe,English Horn,Bassoon,Clarinet,Piccolo,Flute,Recorder,Pan Flute,Blown Bottle,Shakuhachi,Whistle,Ocarina,Square Lead,Sawtooth Lead,Calliope Lead,Chiff Lead,Charang Lead,Voice Lead,Fifths Lead,Bass + Lead,New Age Pad,Warm Pad,Polysynth Pad,Choir Pad,Bowed Pad,Metallic Pad,Halo Pad,Sweep Pad,Rain,Soundtrack,Crystal,Atmosphere,Brightness,Goblins,Echoes,Sci-fi,Sitar,Banjo,Shamisen,Koto,Kalimba,Bagpipe,Fiddle,Shanai,Tinkle Bell,Agogo,Steel Drums,Woodblock,Taiko Drum,Melodic Tom,Synth Drum,Reverse Cymbal,Guitar Fret Noise,Breath Noise,Seashore,Bird Tweet,Telephone Ring,Helicopter,Applause,Gunshot'.split(',');
const OPT = (arr, f = x => x) => arr.map(x => Array.isArray(x) ? x : [x, f(x)]);

// ------------------------------------------------------------------ form builder
// field: {k (dotted path), l label, t text|number|select|check|textarea|list|json|color|ts, opts, min, max, step, h help, w wide}
export function buildForm(fields, values) {
  const root = document.createElement('div'); root.className = 'se-form'; const reads = [];
  for (const f of fields) {
    if (f.sec) { const h = document.createElement('h3'); h.textContent = f.sec; root.append(h); continue; }
    const row = document.createElement('label'); row.className = 'se-row' + (f.w ? ' wide' : ''); const cap = document.createElement('span'); cap.textContent = f.l; row.append(cap);
    const v = getPath(values, f.k); let el, read;
    if (f.t === 'select') { el = document.createElement('select'); for (const [val, lab] of f.opts) { const o = document.createElement('option'); o.value = String(val); o.textContent = lab; el.append(o); } const cur = v === undefined ? (f.def ?? '') : v; if (![...el.options].some(o => o.value === String(cur))) { const o = document.createElement('option'); o.value = String(cur); o.textContent = String(cur); el.append(o); } el.value = String(cur); read = () => { const x = el.value; if (x === '') return undefined; return f.num ? +x : x; }; }
    else if (f.t === 'check') { el = document.createElement('input'); el.type = 'checkbox'; el.checked = !!v; read = () => (el.checked ? 1 : undefined); }
    else if (f.t === 'number') { el = document.createElement('input'); el.type = 'number'; if (f.min !== undefined) el.min = f.min; if (f.max !== undefined) el.max = f.max; if (f.step) el.step = f.step; el.value = v ?? ''; read = () => (el.value === '' ? undefined : +el.value); }
    else if (f.t === 'textarea' || f.t === 'json') { el = document.createElement('textarea'); el.rows = f.rows || 3; el.value = f.t === 'json' ? (v === undefined ? '' : JSON.stringify(v)) : (v ?? ''); read = () => { const x = el.value; if (x.trim() === '') return undefined; if (f.t === 'json') { try { return JSON.parse(x); } catch { el.classList.add('bad'); throw Object.assign(new Error('bad json'), { field: f.l }); } } return x; }; }
    else if (f.t === 'list') { el = document.createElement('input'); el.type = 'text'; el.value = Array.isArray(v) ? v.join(', ') : ''; read = () => { const x = el.value.split(/[,\s]+/).filter(Boolean); if (!x.length) return undefined; return f.num ? x.map(Number).filter(n => !isNaN(n)) : x; }; }
    else if (f.t === 'color') { el = document.createElement('input'); el.type = 'text'; el.placeholder = '#rrggbb'; el.value = v ?? ''; read = () => el.value.trim() || undefined; }
    else if (f.t === 'ts') { el = document.createElement('input'); el.type = 'text'; el.value = Array.isArray(v) ? v.join('/') : ''; el.placeholder = '3/4'; read = () => { const m = /^(\d+)\s*[/:]\s*(\d+)$/.exec(el.value.trim()); return m ? [+m[1], +m[2]] : undefined; }; }
    else { el = document.createElement('input'); el.type = 'text'; el.value = v ?? ''; read = () => el.value || undefined; }
    el.dataset.k = f.k; row.append(el); if (f.h) { const h = document.createElement('small'); h.textContent = f.h; row.append(h); } root.append(row); reads.push([f, read, getPath(values, f.k)]);
  }
  return { el: root, changes() { const out = {}; for (const [f, read, init] of reads) { const nv = read(); if (!same(nv, init)) out[f.k] = nv; } return out; } };
}
// Modal dialog around a form. Resolves with the dotted-path patch ({} when nothing changed) or null when cancelled.
// live(patch|null): optional preview hook, called (debounced) while editing with the current patch, and with null when cancelled so the caller can revert.
// Fields flagged auto:1 get a 'Reset to automatic' button that empties them.
export function openForm(host, { title, fields, values, ok = 'OK', note, live }) {
  return new Promise(res => {
    const d = document.createElement('dialog'); d.className = 'se-dlg'; const h = document.createElement('h2'); h.textContent = title; d.append(h);
    if (note) { const p = document.createElement('p'); p.className = 'se-dim'; p.textContent = note; d.append(p); }
    const form = buildForm(fields, values); const body = document.createElement('div'); body.className = 'se-dlg-body'; body.append(form.el); d.append(body);
    const bar = document.createElement('div'); bar.className = 'se-bar'; const b1 = document.createElement('button'), b2 = document.createElement('button'); b1.textContent = ok; b2.textContent = 'Cancel'; bar.append(b1, b2); d.append(bar);
    const msg = document.createElement('p'); msg.className = 'se-dim'; d.append(msg);
    let done = false, tm = 0, prev = false; const fin = v => { if (done) return; done = true; clearTimeout(tm); if (v === null && live && prev) live(null); d.close(); d.remove(); res(v); };
    const preview = () => { if (!live) return; clearTimeout(tm); tm = setTimeout(() => { try { live(form.changes()); prev = true; } catch { /* a box is mid-edit */ } }, 120); };
    body.addEventListener('input', preview); body.addEventListener('change', preview);
    const autos = [...body.querySelectorAll('input')].filter(el => fields.some(f => f.auto && f.k === el.dataset.k));
    if (autos.length) { const rb = document.createElement('button'); rb.textContent = 'Reset to automatic'; rb.title = 'Empty the spacing boxes so the program chooses the spacing'; rb.onclick = () => { for (const el of autos) el.value = ''; preview(); }; bar.append(rb); }
    b1.onclick = () => { try { fin(form.changes()); } catch (e) { msg.textContent = 'Please fix the highlighted box (' + (e.field || 'text') + ' is not valid).'; } };
    b2.onclick = () => fin(null); d.addEventListener('cancel', e => { e.preventDefault(); fin(null); });
    d.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.altKey && !e.isComposing && /^(INPUT|SELECT)$/.test(e.target.tagName) && e.target.type !== 'checkbox' && e.target.type !== 'button') { e.preventDefault(); b1.click(); } });   // Enter = OK (Esc = Cancel); the focus goes back to the score when the window closes
    host.append(d); d.showModal();
    const first = body.querySelector('input:not([type=checkbox]):not([type=button]),select'); if (first) { first.focus(); try { first.select?.(); } catch { /* not a text box */ } }   // typing replaces the old value
  });
}
// ------------------------------------------------------------------ field tables
const YN = [['', 'default'], ['u', 'up'], ['d', 'down']];
const FONT_ROLES = ['title', 'subtitle', 'composer', 'lyric', 'text', 'tempo', 'chord', 'rehearsal', 'dyn', 'measure', 'tab'];
export const SCORE_FIELDS = [
  { sec: 'Title and credits' }, { k: 'title', l: 'Title' }, { k: 'subtitle', l: 'Subtitle' }, { k: 'composer', l: 'Composer' }, { k: 'lyricist', l: 'Lyricist' }, { k: 'arranger', l: 'Arranger' },
  { k: 'copyright', l: 'Copyright line 1' }, { k: 'copyright2', l: 'Copyright line 2' }, { k: 'comments', l: 'Comments', t: 'textarea' },
  { sec: 'Bar lines' }, { k: 'bars', l: 'Bar lines', t: 'select', opts: [['', 'Automatic: a bar line at the end of every measure'], ['manual', 'Manual: only the bar lines you place yourself']], h: 'Manual lets you put single, double and repeat bar lines anywhere (Controls tab). Measures are then only used for counting time. Changing this never changes the notes.' },
  { k: 'nosplit', l: 'Do not split a note that runs over a bar line (otherwise it is split and tied)', t: 'check', h: 'With automatic bar lines, a note that does not fit in the bar is cut at the bar line and the parts are tied.' },
  { sec: 'Playing' }, { k: 'swing', l: 'Swing (0.5 = straight)', t: 'number', min: 0.5, max: 0.8, step: 0.01 }, { k: 'concert', l: 'Show concert pitch (sounding notes)', t: 'check' },
];
export const PAGE_FIELDS = [
  { sec: 'Paper' }, { k: 'page.size', l: 'Paper size', t: 'select', opts: [['', 'A4'], ['a4', 'A4'], ['letter', 'Letter'], ['legal', 'Legal'], ['a3', 'A3'], ['custom', 'Custom']] }, { k: 'page.orient', l: 'Direction', t: 'select', opts: [['', 'Portrait'], ['p', 'Portrait'], ['l', 'Landscape']] },
  { k: 'page.w', l: 'Custom width (mm)', t: 'number', min: 50, max: 2000 }, { k: 'page.h', l: 'Custom height (mm)', t: 'number', min: 50, max: 3000 },
  { k: 'page.mt', l: 'Top margin (mm)', t: 'number', min: 0, max: 100 }, { k: 'page.mb', l: 'Bottom margin (mm)', t: 'number', min: 0, max: 100 }, { k: 'page.ml', l: 'Left margin (mm)', t: 'number', min: 0, max: 100 }, { k: 'page.mr', l: 'Right margin (mm)', t: 'number', min: 0, max: 100 },
  { sec: 'Music size and spacing' }, { k: 'page.staff', l: 'Staff height (mm)', t: 'number', min: 3, max: 15, step: 0.5 }, { k: 'page.scale', l: 'Zoom (%)', t: 'number', min: 30, max: 300 }, { k: 'page.just', l: 'Stretch each line to the full width', t: 'check' },
  { k: 'page.stgap', auto: 1, l: 'Space between staves (staff heights; empty = automatic)', t: 'number', min: 0, max: 40, step: 0.5, h: 'Distance from one staff to the next. 0 = as tight as possible without overlaps.' }, { k: 'page.sysgap', auto: 1, l: 'Space between systems (staff heights; empty = automatic)', t: 'number', min: 0, max: 40, step: 0.5, h: 'Extra empty space between one line of music and the next.' }, { k: 'page.exact', l: 'Use these spaces exactly (notes may overlap)', t: 'check' },
  { sec: 'Measure numbers' }, { k: 'page.num', l: 'Show measure numbers', t: 'select', opts: [['', 'Never'], ['none', 'Never'], ['system', 'Start of each line'], ['every', 'Every measure']] }, { k: 'page.numstart', l: 'First number', t: 'number', min: 0 }, { k: 'page.firstpage', l: 'First page', t: 'select', opts: [['', 'Title and music'], ['title', 'Title page first'], ['none', 'Music only']] },
  { sec: 'Fonts (name, size)' },
  ...FONT_ROLES.flatMap(r => [{ k: 'fonts.' + r + '.face', l: r[0].toUpperCase() + r.slice(1) + ' font' }, { k: 'fonts.' + r + '.size', l: r[0].toUpperCase() + r.slice(1) + ' size', t: 'number', min: 4, max: 96 }]),
  { sec: 'Words, frames, parts and groups (advanced)' }, { k: 'words', l: 'Your own words (JSON list: [{"txt":"dolce","style":"expr"}])', t: 'json', w: 1 }, { k: 'frames', l: 'Text frames (JSON)', t: 'json', w: 1 },
  { k: 'parts', l: 'Parts (JSON: [{"name":"Flute","staves":[0]}])', t: 'json', w: 1 }, { k: 'groups', l: 'Staff groups (JSON: [{"name":"Strings","staves":[2,3],"style":"bracket"}])', t: 'json', w: 1 }, { k: 'meta', l: 'Extra information (JSON)', t: 'json', w: 1 },
];
export const STAFF_FIELDS = [
  { sec: 'Name' }, { k: 'name', l: 'Name' }, { k: 'abbr', l: 'Short name' }, { k: 'inst', l: 'Instrument name' }, { k: 'color', l: 'Colour', t: 'color' },
  { sec: 'Kind and clef' }, { k: 'kind', l: 'Kind of staff', t: 'select', opts: [['', 'Normal'], ['std', 'Normal'], ['perc', 'Drums / percussion'], ['tab', 'Guitar tablature'], ['rhythm', 'Rhythm slashes'], ['chordchart', 'Chord chart']] },
  { k: 'clef', l: 'Starting clef', t: 'select', opts: CLEF_IDS.map(c => [c, clefName(c)]) }, { k: 'lines', l: 'Staff lines', t: 'number', min: 1, max: 12 }, { k: 'size', l: 'Size (%)', t: 'number', min: 20, max: 300 },
  { k: 'vis', l: 'Visible', t: 'select', opts: [['', 'Yes'], [0, 'Hidden (still plays; shown in grey while you edit)']], num: true }, { k: 'hideEmpty', l: 'Hide when empty', t: 'check' }, { k: 'sa', auto: 1, l: 'Space above this staff (staff heights; empty = automatic)', t: 'number', min: 0, max: 40, step: 0.5 }, { k: 'sb', auto: 1, l: 'Space below this staff (staff heights; empty = automatic)', t: 'number', min: 0, max: 40, step: 0.5 },
  { sec: 'Grouping' }, { k: 'ovg', l: 'Overlay group (staves with the same group name share one set of staff lines)' }, { k: 'style', l: 'Grand-staff part', t: 'select', opts: [['', 'Single'], ['upper', 'Upper'], ['lower', 'Lower']] }, { k: 'join', l: 'Joined to next staff by', t: 'select', opts: [['', 'Nothing'], ['brace', 'Brace'], ['bracket', 'Bracket'], ['bracebracket', 'Brace and bracket']] }, { k: 'connect', l: 'Bar lines run through to the next staff', t: 'check' }, { k: 'group', l: 'Group name' }, { k: 'layer', l: 'Layer', t: 'number' }, { k: 'endbar', l: 'Last bar line', t: 'select', opts: [['', 'Final'], ['final', 'Final'], ['single', 'Single'], ['none', 'None'], ['open', 'Open']] },
  { sec: 'Lyrics' }, { k: 'lyric', l: 'Show lyrics', t: 'check' }, { k: 'lyn', l: 'Number of verses', t: 'number', min: 1, max: 16 }, { k: 'lyalign', l: 'Lyric alignment', t: 'select', opts: [['', 'Default'], ['l', 'Left'], ['c', 'Centre']] },
  { sec: 'Sound' }, { k: 'prog', l: 'Instrument sound', t: 'select', opts: GM.map((n, i) => [i, i + 1 + ' ' + n]), num: true, def: 0 }, { k: 'bank', l: 'Bank', t: 'number', min: 0, max: 16383 }, { k: 'port', l: 'Port', t: 'number', min: 0, max: 15 }, { k: 'ch', l: 'MIDI channel (0-15)', t: 'number', min: 0, max: 15 },
  { k: 'vol', l: 'Volume', t: 'number', min: 0, max: 127 }, { k: 'pan', l: 'Pan (0 left, 127 right)', t: 'number', min: 0, max: 127 }, { k: 'rev', l: 'Reverb', t: 'number', min: 0, max: 127 }, { k: 'cho', l: 'Chorus', t: 'number', min: 0, max: 127 }, { k: 'mute', l: 'Mute', t: 'check' }, { k: 'solo', l: 'Solo', t: 'check' },
  { k: 'dynvel', l: 'Loudness of ppp pp p mp mf f ff fff (8 numbers)', t: 'list', num: true, w: 1 }, { k: 'swing', l: 'Swing (0.5 = straight)', t: 'number', min: 0.5, max: 0.8, step: 0.01 },
  { sec: 'Transposing instrument' }, { k: 'trans', l: 'Playback transposition (semitones)', t: 'number', min: -48, max: 48 }, { k: 'tw.dia', l: 'Written transposition: steps', t: 'number', min: -14, max: 14 }, { k: 'tw.chr', l: 'Written transposition: semitones', t: 'number', min: -36, max: 36 }, { k: 'oct', l: 'Octave shift of the instrument', t: 'number', min: -3, max: 3 },
  { sec: 'Tablature' }, { k: 'tab.strings', l: 'Strings, high to low or low to high (e.g. E2 A2 D3 G3 B3 E4)', t: 'list', w: 1 }, { k: 'tab.capo', l: 'Capo fret', t: 'number', min: 0, max: 24 }, { k: 'tab.frets', l: 'Number of frets', t: 'number', min: 1, max: 36 }, { k: 'tab.stems', l: 'Show rhythm stems', t: 'check' }, { k: 'tab.notes', l: 'Show', t: 'select', opts: [['', 'Fret numbers'], ['fret', 'Fret numbers'], ['both', 'Fret numbers and notes']] },
  { sec: 'Drums / slashes' }, { k: 'perc.lines', l: 'Lines for the drum staff', t: 'number', min: 1, max: 5 }, { k: 'perc.map', l: 'Drum map (JSON: {"C5":{"midi":38,"name":"Snare","head":"x"}})', t: 'json', w: 1, rows: 4 }, { k: 'slash.beat', l: 'Slash beat (1 = quarter)', t: 'number', min: 0 },
];
export const MEASURE_FIELDS = [
  { sec: 'Key' }, { k: 'ks', l: 'Key (sharps +, flats -)', t: 'number', min: -7, max: 7 }, { k: 'kt', l: 'Key note', t: 'select', opts: [['', 'Automatic'], ...['C', 'C#', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'].map(x => [x, x])] }, { k: 'km', l: 'Mode', t: 'select', opts: [['', 'Automatic'], ...['major', 'minor', 'dorian', 'phrygian', 'lydian', 'mixolydian', 'locrian'].map(x => [x, x])] },
  { k: 'ka', l: 'Own key signature: 7 numbers for C D E F G A B (-2..2)', t: 'list', num: true, w: 1 }, { k: 'kd', l: 'Show the key signature', t: 'select', opts: [['', 'Yes'], [0, 'No']], num: true },
  { sec: 'Time and tempo' }, { k: 'ts', l: 'Time signature', t: 'ts' }, { k: 'tsd', l: 'Time signature looks like', t: 'select', opts: [['', 'Numbers'], ['c', 'Common time (C)'], ['cut', 'Cut time'], ['none', 'Hidden'], ['num', 'One number'], ['add', 'Added (3+2+3)']] }, { k: 'tsa', l: 'Added groups (e.g. 3 2 3)', t: 'list', num: true },
  { k: 'tmp', l: 'Tempo (quarter notes per minute)', t: 'number', min: 10, max: 500 }, { k: 'tmpt', l: 'Tempo words (e.g. Allegro)' }, { k: 'tmpb', l: 'Tempo note (4 = quarter)', t: 'number' }, { k: 'tmpd', l: 'Tempo note dots', t: 'number', min: 0, max: 2 },
  { sec: 'Bar lines and repeats' }, { k: 'bar', l: 'Bar line at the end', t: 'select', opts: [['', 'Single'], ...BARS.map(b => [b, b])] }, { k: 'bl', l: 'Bar line at the start', t: 'select', opts: [['', 'None'], ...BARS.map(b => [b, b])] }, { k: 'rs', l: 'Repeat starts here', t: 'check' }, { k: 'rep', l: 'Number of plays (repeat end)', t: 'number', min: 2, max: 20 },
  { k: 'end', l: 'Ending numbers (e.g. 1 or 1 2)', t: 'list', num: true }, { k: 'endt', l: 'Ending text (e.g. 1.-3.)' }, { k: 'endc', l: 'Ending without closing hook', t: 'check' },
  { sec: 'Layout' }, { k: 'pick', l: 'Pickup measure (starts the piece early)', t: 'check' }, { k: 'sb', l: 'Start a new line here', t: 'check' }, { k: 'pb', l: 'Start a new page here', t: 'check' }, { k: 'nosb', l: 'Never break the line here', t: 'check' }, { k: 'mmr', l: 'Join into one multi-measure rest of this many', t: 'number', min: 2 }, { k: 'nn', l: 'Measure number text (empty hides)' },
  { sec: 'Flow marks' }, { k: 'fl', l: 'At the start (coda, segno, tocoda, fine, dc, ds ...)', t: 'list' }, { k: 'fl2', l: 'At the end (fine, dc, ds, dcalfine ...)', t: 'list' },
];
// Note/rest properties for the inspector
const NOTE_FIELDS = [
  { k: 'd', l: 'Length', t: 'select', opts: DURATIONS.slice().reverse().map(d => [d, d === 0.125 ? 'Maxima' : d === 0.25 ? 'Longa' : d === 0.5 ? 'Breve' : d === 1 ? 'Whole' : d === 2 ? 'Half' : d === 4 ? 'Quarter' : '1/' + d]), num: true, def: 4 },
  { k: 'dt', l: 'Dots', t: 'select', opts: [['', 'none'], [1, '1'], [2, '2'], [3, '3']], num: true },
  { k: 'tp', l: 'Tuplet (actual:normal)', t: 'select', opts: [['', 'none'], ['3:2', 'Triplet 3:2'], ['5:4', 'Quintuplet 5:4'], ['6:4', 'Sextuplet 6:4'], ['7:4', 'Septuplet 7:4'], ['2:3', 'Duplet 2:3'], ['4:3', 'Quadruplet 4:3'], ['9:8', 'Nonuplet 9:8']] },
  { k: 'hd', l: 'Notehead', t: 'select', opts: [['', 'normal'], ...HEADS.filter(h => h !== 'normal').map(h => [h, h])] },
  { k: 'st', l: 'Stem', t: 'select', opts: [['', 'automatic'], ['u', 'up'], ['d', 'down'], ['n', 'none']] },
  { k: 'bs', l: 'Beam', t: 'select', opts: [['', 'automatic'], ['s', 'start'], ['m', 'middle'], ['e', 'end'], ['n', 'no beam']] },
  { k: 'acc', l: 'Accidental sign', t: 'select', opts: [['', 'automatic'], ['show', 'always show'], ['hide', 'hide'], ['par', 'in brackets'], ['cour', 'courtesy']] },
  { k: 'xst', l: 'Drawn on the', t: 'select', opts: [['', 'own staff'], [-1, 'staff above'], [1, 'staff below']], num: true },
  { k: 'gt', l: 'Grace note kind', t: 'select', opts: [['', 'not a grace note'], ['acc', 'Acciaccatura'], ['app', 'Appoggiatura'], ['after', 'After-grace']] },
  { k: 'dyn', l: 'Loudness', t: 'select', opts: [['', 'none'], ...DYNAMICS.map(x => [x, x])] },
  { k: 'sld', l: 'Slur / tie direction', t: 'select', opts: YN }, { k: 'slp', l: 'Slur style', t: 'select', opts: [['', 'solid'], ['s', 'solid'], ['d', 'dashed']] },
  { k: 'ly', l: 'Lyrics (verse 1)' }, { k: 'cs', l: 'Chord symbol' }, { k: 'col', l: 'Colour', t: 'color' }, { k: 'fret', l: 'Fret (tab)', t: 'number', min: 0, max: 36 }, { k: 'str', l: 'String (1 = highest)', t: 'number', min: 1, max: 12 },
  { k: 'vel', l: 'Loudness override (0-127)', t: 'number', min: 0, max: 127 },
];
const FLAGS = [['tie', 'Tied to the next note'], ['ghost', 'Ghost note (brackets)'], ['cue', 'Small cue note'], ['gr', 'Grace note'], ['full', 'Whole-measure rest'], ['ghostr', 'Hidden rest']];
export const ART_GROUPS = [['Basic', ['stac', 'acc', 'ten', 'marc', 'stacc', 'portato', 'unstress', 'stress']], ['Fermatas and breaths', ['fer', 'fer-short', 'fer-long', 'fer-below', 'breath', 'caesura', 'sfz-mark']], ['Ornaments', ['trill', 'trill-flat', 'trill-sharp', 'trill-nat', 'mord', 'mord-inv', 'turn', 'turn-inv', 'turn-slash', 'prall']], ['Tremolo', ['trem1', 'trem2', 'trem3', 'trem4', 'trem5', 'trem-z']], ['Arpeggio and glide', ['arp', 'arp-up', 'arp-down', 'nonarp', 'gliss', 'slide-up', 'slide-down', 'fall', 'doit', 'scoop', 'plop']], ['Strings and guitar', ['upbow', 'downbow', 'open', 'stopped', 'snap', 'harm', 'harm-art', 'harm-pinch', 'harm-tap', 'tap', 'slap', 'pop', 'pm', 'let-ring', 'dead', 'bend', 'release', 'dbl-bend', 'vib', 'vib-wide', 'sawtooth', 'dive', 'whammy', 'sul-pont', 'sul-tasto', 'toe', 'heel', 'thumb', 'tap-hand']], ['Wind', ['tongue-double', 'tongue-triple', 'ghost']]];
export const ART_NAMES = { stac: 'Staccato', acc: 'Accent', ten: 'Tenuto', marc: 'Marcato', stacc: 'Staccatissimo', portato: 'Portato', fer: 'Fermata', 'fer-short': 'Short fermata', 'fer-long': 'Long fermata', 'fer-below': 'Fermata below', breath: 'Breath', caesura: 'Caesura', 'sfz-mark': 'Sforzando mark', trill: 'Trill', 'trill-flat': 'Trill flat', 'trill-sharp': 'Trill sharp', 'trill-nat': 'Trill natural', mord: 'Mordent', 'mord-inv': 'Lower mordent', turn: 'Turn', 'turn-inv': 'Inverted turn', 'turn-slash': 'Turn with slash', prall: 'Prall trill', trem1: 'Tremolo 1', trem2: 'Tremolo 2', trem3: 'Tremolo 3', trem4: 'Tremolo 4', trem5: 'Tremolo 5', 'trem-z': 'Buzz roll', arp: 'Arpeggio', 'arp-up': 'Arpeggio up', 'arp-down': 'Arpeggio down', nonarp: 'Non-arpeggio', gliss: 'Glissando', 'slide-up': 'Slide up', 'slide-down': 'Slide down', fall: 'Fall', doit: 'Doit', scoop: 'Scoop', plop: 'Plop', upbow: 'Up bow', downbow: 'Down bow', open: 'Open string', stopped: 'Stopped', snap: 'Snap pizzicato', harm: 'Harmonic', 'harm-art': 'Artificial harmonic', 'harm-pinch': 'Pinch harmonic', 'harm-tap': 'Tapped harmonic', tap: 'Tap', slap: 'Slap', pop: 'Pop', pm: 'Palm mute', 'let-ring': 'Let ring', dead: 'Dead note', bend: 'Bend', release: 'Release', 'dbl-bend': 'Double bend', vib: 'Vibrato', 'vib-wide': 'Wide vibrato', sawtooth: 'Sawtooth', dive: 'Dive', whammy: 'Whammy bar', 'sul-pont': 'Sul ponticello', 'sul-tasto': 'Sul tasto', toe: 'Toe', heel: 'Heel', thumb: 'Thumb', 'tap-hand': 'Hand tap', 'tongue-double': 'Double tonguing', 'tongue-triple': 'Triple tonguing', ghost: 'Ghost', unstress: 'Unstressed', stress: 'Stressed' };

// ------------------------------------------------------------------ inspector
const guessType = v => typeof v === 'number' ? 'number' : typeof v === 'boolean' ? 'bool' : (v && typeof v === 'object') ? 'json' : 'text';
// Fill `host` for the current selection / cursor measure. `api` = { ed, apply(patchFn), measureApply(m, patch) , refresh() }.
import { pitchText, isMtEvent, isPitchText } from './score-accidentals.mjs?v=d8381332';
export function renderInspector(host, ed, api) {
  host.textContent = ''; const refs = ed.selected();
  const title = (t, sub) => { const h = document.createElement('h3'); h.textContent = t; host.append(h); if (sub) { const p = document.createElement('p'); p.className = 'se-dim'; p.textContent = sub; host.append(p); } };
  if (!refs.length) return measureInspector(host, ed, api, title);
  const evs = refs.map(r => ed.eventAt(r)).filter(Boolean); if (!evs.length) return;
  const e = evs[0], multi = evs.length > 1;
  const kind = e.k === 'o' ? e.t : e.k === 'n' ? 'Note' : e.k === 'c' ? 'Chord' : e.k === 'r' ? 'Rest' : e.k === 'x' ? 'Text' : 'Event ' + e.k;
  title(multi ? evs.length + ' items selected' : kind, multi ? 'Changes apply to every selected item.' : (e.k === 'o' && KINDS[e.t] ? KINDS[e.t].doc : e.k === 'x' ? 'Plain text above or below the staff.' : ''));
  const patchAll = p => api.apply(p);
  if (!multi && (e.k === 'n' || e.k === 'c')) {
    const f = buildForm([{ k: 'p', l: e.k === 'c' ? 'Pitches (comma separated)' : 'Pitch (e.g. C#4)', t: 'list' }], { p: (e.k === 'n' ? [e.p] : e.p).map((_, k) => pitchText(e, k)) }); host.append(f.el);
    if (isMtEvent(e)) { const n = document.createElement('p'); n.className = 'se-dim'; n.textContent = e.k === 'c' ? 'Quarter-tone chord: all notes in this chord use pitch bend' : 'Quarter-tone note: plays with pitch bend'; n.title = 'Every note on a stem with a quarter tone is played through its own pitch-bend channel, so the chord stays in tune. Signs: qs half sharp, tqs three-quarter sharp, qf half flat, tqf three-quarter flat, x double sharp, ### triple sharp.'; host.append(n); }
    const b = document.createElement('button'); b.textContent = 'Apply pitch'; b.onclick = () => { const ch = f.changes(); if (ch.p) { const ps = ch.p.filter(isPitchText); if (ps.length) api.setPitches(refs[0], ps); else api.say('Pitches look like C4, F#3, Bb5, Dqs3 (half sharp) or Ftqf4 (three-quarter flat).'); } }; host.append(b);
  }
  if (e.k === 'n' || e.k === 'c' || e.k === 'r') {
    const vals = { ...e, tp: e.tp ? e.tp[0] + ':' + e.tp[1] : undefined, ly: Array.isArray(e.ly) ? e.ly[0] : e.ly };
    const fields = (e.k === 'r' ? NOTE_FIELDS.filter(x => ['d', 'dt', 'tp', 'col'].includes(x.k)) : NOTE_FIELDS);
    const f = buildForm(fields, vals); host.append(f.el);
    for (const el of f.el.querySelectorAll('input,select,textarea')) el.onchange = () => { const ch = f.changes(); const p = {}; for (const k in ch) { let v = ch[k]; if (k === 'tp') v = v ? v.split(':').map(Number) : undefined; if (k === 'ly') v = v ? [v] : undefined; p[k] = v; } patchAll(p); };
    const fl = document.createElement('div'); fl.className = 'se-flags'; for (const [k, lab] of FLAGS) { const l = document.createElement('label'), c = document.createElement('input'); c.type = 'checkbox'; c.checked = !!e[k]; c.onchange = () => patchAll({ [k]: c.checked ? 1 : undefined }); l.append(c, ' ' + lab); fl.append(l); } host.append(fl);
    const det = document.createElement('details'); const sm = document.createElement('summary'); sm.textContent = 'Marks and ornaments'; det.append(sm);
    for (const [g, list] of ART_GROUPS) { const gh = document.createElement('div'); gh.className = 'se-flags'; const gt = document.createElement('b'); gt.textContent = g; gh.append(gt); for (const a of list) { const l = document.createElement('label'), c = document.createElement('input'); c.type = 'checkbox'; c.checked = !!e.ar?.includes(a); c.onchange = () => { const ar = new Set(e.ar || []); c.checked ? ar.add(a) : ar.delete(a); patchAll({ ar: ar.size ? [...ar] : undefined }); }; l.append(c, ' ' + (ART_NAMES[a] || a)); gh.append(l); } det.append(gh); }
    host.append(det);
  } else if (e.k === 'o') {
    const kd = KINDS[e.t]; const known = { t: 1, k: 1 };
    const rows = Object.keys(e).filter(k => !known[k]);
    const box = document.createElement('div'); box.className = 'se-form';
    for (const k of rows) {
      const v = e[k], ty = guessType(v), row = document.createElement('label'); row.className = 'se-row'; const cap = document.createElement('span'); cap.textContent = k + (kd?.req?.includes(k) ? ' *' : ''); row.append(cap);
      let el;
      if (ty === 'bool') { el = document.createElement('input'); el.type = 'checkbox'; el.checked = v; el.onchange = () => patchAll({ [k]: el.checked }); }
      else { el = document.createElement(ty === 'json' ? 'textarea' : 'input'); if (ty === 'number') el.type = 'number'; el.value = ty === 'json' ? JSON.stringify(v) : v; el.onchange = () => { let nv = el.value; if (ty === 'number') nv = el.value === '' ? undefined : +el.value; else if (ty === 'json') { try { nv = JSON.parse(el.value); } catch { api.say('That box needs a list or object in JSON form.'); return; } } else if (nv === '') nv = undefined; patchAll({ [k]: nv }); }; }
      row.append(el); box.append(row);
    }
    host.append(box);
    if (kd && !multi) { const miss = (kd.req || []).filter(r => e[r] === undefined); if (miss.length) { const p = document.createElement('p'); p.className = 'se-warn'; p.textContent = 'Needs: ' + miss.join(', '); host.append(p); } }
    const add = document.createElement('div'); add.className = 'se-bar'; const kk = document.createElement('input'), vv = document.createElement('input'), bb = document.createElement('button'); kk.placeholder = 'new field'; vv.placeholder = 'value'; bb.textContent = 'Add'; kk.size = 8; vv.size = 8;
    bb.onclick = () => { if (!kk.value) return; let v = vv.value; try { v = JSON.parse(v); } catch { /* text */ } patchAll({ [kk.value]: v }); }; add.append(kk, vv, bb); host.append(add);
  } else if (e.k === 'x') {
    const f = buildForm([{ k: 'txt', l: 'Text' }, { k: 'pos', l: 'Place', t: 'select', opts: [['a', 'above'], ['b', 'below']] }], e); host.append(f.el); for (const el of f.el.querySelectorAll('input,select')) el.onchange = () => patchAll(f.changes());
  }
  // every event: raw JSON (any field, any unknown kind)
  if (!multi) {
    const det = document.createElement('details'); const sm = document.createElement('summary'); sm.textContent = 'All fields (advanced)'; det.append(sm);
    const ta = document.createElement('textarea'); ta.rows = 5; ta.value = JSON.stringify(e, null, 1); ta.className = 'se-json'; det.append(ta);
    const ap = document.createElement('button'); ap.textContent = 'Apply'; ap.onclick = () => { try { const o = JSON.parse(ta.value); if (!o || typeof o !== 'object' || !o.k) throw 0; const bad = validateEvent(o, false); if (bad.length) { api.say('Not applied: ' + bad[0] + '.'); return; } api.setEvent(refs[0], o); } catch { api.say('That is not a valid event. It needs to be JSON with a "k" field.'); } };
    det.append(ap); host.append(det);
  }
}
function measureInspector(host, ed, api, title) {
  const m = ed.store.has(ed.cur.m) ? ed.M(ed.cur.m) : null; if (!m) { title('Measure ' + (ed.cur.m + 1), 'Loading…'); return; }
  const st = ed.state(ed.cur.m); title('Measure ' + (ed.cur.m + 1), 'Click a note to see its properties here. These are the settings of this measure.');
  const vals = { ...m, ks: st.ks, ts: st.ts, tmp: st.tmp }; delete vals.v;
  const f = buildForm(MEASURE_FIELDS, vals); host.append(f.el);
  const b = document.createElement('button'); b.textContent = 'Apply to this measure'; b.onclick = () => api.measureApply(ed.cur.m, f.changes()); host.append(b);
}
export const hasPitch = (s) => { try { return midiOf(parsePitch(s)); } catch { return null; } };
export { esc, clefName, CLEFS, ARTICS, STAFF_KINDS };
