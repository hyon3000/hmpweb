// Octave clefs (g-8, bass +8 ...): every converter must store the SOUNDING pitch in .hmpscore (the clef octave only shifts where a note is drawn;
// score-midi.mjs does not add it again). One tiny synthetic score per format. Run: node clef-octave-test.mjs
globalThis.HMP_SCORE_DEBUG = false;
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { convertLines } from '../gpl/convert.js';
const dir = path.dirname(fileURLToPath(import.meta.url));
let pass = 0, fail = 0;
const ok = (c, msg) => { if (c) pass++; else { fail++; console.log('FAIL:', msg); } };
const all = async g => { const a = []; for await (const l of g) a.push(l); return a; };
const run = async (text, ext) => (await all(convertLines(new TextEncoder().encode(text), ext))).map(l => JSON.parse(l));
const staffs = j => j.filter(o => o.staff !== undefined && o.v === undefined), pitches = (j, s) => j.filter(o => o.m !== undefined).flatMap(m => m.v[s].flat().filter(e => e.k === 'n').map(e => e.p));
// NoteWorthy text: position 0 = middle line. Treble + Octave Down: B4 written -> B3 sounds; bass + Octave Up: D3 written -> D4 sounds
{
  const t = clef => `!NoteWorthyComposer(2.75)\n|SongInfo|Title:"o"|Author:""|Lyricist:""|Copyright1:""|Copyright2:""\n|AddStaff|Name:"A"|Group:"Standard"\n|StaffProperties|EndingBar:Section Close|Visible:Y|BoundaryTop:12|BoundaryBottom:12|Lines:5\n|StaffProperties|Muted:N|Volume:127|StereoPan:64|Device:0|Channel:1\n|StaffInstrument|Patch:0|Trans:0|DynVel:10,30,45,60,75,92,108,127\n${clef}\n|Key|Signature:\n|TimeSig|Signature:4/4\n|Note|Dur:Whole|Pos:0\n|Bar\n`;
  const a = await run(t('|Clef|Type:Treble|OctaveShift:Octave Down'), 'nwctxt'), b = await run(t('|Clef|Type:Bass|OctaveShift:Octave Up'), 'nwctxt'), c = await run(t('|Clef|Type:Treble'), 'nwctxt');
  ok(staffs(a)[0].clef === 'g-8' && pitches(a, 0)[0] === 'B3', 'nwctxt treble octave down stores sounding B3: ' + staffs(a)[0].clef + ' ' + pitches(a, 0));
  ok(staffs(b)[0].clef === 'f+8' && pitches(b, 0)[0] === 'D4', 'nwctxt bass octave up stores sounding D4: ' + staffs(b)[0].clef + ' ' + pitches(b, 0));
  ok(pitches(c, 0)[0] === 'B4', 'nwctxt plain treble position 0 = B4');
}
// MusicXML: <pitch> is the sounding pitch; clef-octave-change only changes the clef
{
  const x = (sign, line, oc, step, oct) => `<?xml version="1.0"?><score-partwise version="3.1"><part-list><score-part id="P1"><part-name>A</part-name></score-part></part-list><part id="P1"><measure number="1"><attributes><divisions>1</divisions><key><fifths>0</fifths></key><time><beats>4</beats><beat-type>4</beat-type></time><clef><sign>${sign}</sign><line>${line}</line>${oc ? `<clef-octave-change>${oc}</clef-octave-change>` : ''}</clef></attributes><note><pitch><step>${step}</step><octave>${oct}</octave></pitch><duration>4</duration><type>whole</type></note></measure></part></score-partwise>`;
  const a = await run(x('G', 2, -1, 'C', 4), 'musicxml'), b = await run(x('F', 4, 1, 'C', 4), 'musicxml');
  ok(staffs(a)[0].clef === 'g-8' && pitches(a, 0)[0] === 'C4', 'musicxml treble8vb keeps pitch C4: ' + staffs(a)[0].clef + ' ' + pitches(a, 0));
  ok(staffs(b)[0].clef === 'f+8' && pitches(b, 0)[0] === 'C4', 'musicxml bass8va keeps pitch C4: ' + staffs(b)[0].clef + ' ' + pitches(b, 0));
}
// MuseScore: <pitch> is MIDI (sounding)
{
  const s = (clef, pitch) => `<?xml version="1.0"?><museScore version="3.01"><Score><Division>480</Division><Part><Staff id="1"><StaffType group="pitched"><name>stdNormal</name></StaffType></Staff><trackName>A</trackName><Instrument><longName>A</longName><trackName>A</trackName><Channel><program value="0"/></Channel></Instrument></Part><Staff id="1"><Measure><voice><Clef><concertClefType>${clef}</concertClefType></Clef><TimeSig><sigN>4</sigN><sigD>4</sigD></TimeSig><Chord><durationType>whole</durationType><Note><pitch>${pitch}</pitch><tpc>14</tpc></Note></Chord></voice></Measure></Staff></Score></museScore>`;
  const a = await run(s('G8vb', 60), 'mscx'), b = await run(s('F8va', 60), 'mscx');
  ok(staffs(a)[0].clef === 'g-8' && pitches(a, 0)[0] === 'C4', 'mscx G8vb keeps MIDI 60 = C4: ' + staffs(a)[0].clef + ' ' + pitches(a, 0));
  ok(staffs(b)[0].clef === 'f+8' && pitches(b, 0)[0] === 'C4', 'mscx F8va keeps MIDI 60 = C4: ' + staffs(b)[0].clef + ' ' + pitches(b, 0));
}
// Guitar Pro: staff 0 is notation with a g-8 clef, staff 1 the tab; both hold the same (sounding, MIDI) pitches
for (const f of ['sample.gp3', 'sample.gp4', 'sample.gp5', 'sample.gp', 'sample.gpx']) {
  const j = (await all(convertLines(new Uint8Array(fs.readFileSync(path.join(dir, f))), f.split('.')[1]))).map(l => JSON.parse(l)), st = staffs(j), i = st.findIndex(s => s.clef === 'g-8'), t = st.findIndex(s => s.kind === 'tab');
  if (i >= 0 && t >= 0) ok(JSON.stringify(pitches(j, i)) === JSON.stringify(pitches(j, t)) && pitches(j, i).length > 0, f + ': g-8 notation staff holds the same sounding pitches as its tab');
}
// old fixtures of the repo with octave clefs: every one must also draw / play the same pitch as its source
for (const f of fs.readdirSync(dir).filter(n => /\.(nwctxt|musicxml)$/.test(n))) {
  const txt = fs.readFileSync(path.join(dir, f), 'utf8'); if (!/Octave (Up|Down)|clef-octave-change/.test(txt)) continue;
  const j = await run(txt, f.endsWith('.nwctxt') ? 'nwctxt' : 'musicxml'); ok(staffs(j).some(s => /[+-](8|15)$/.test(s.clef)) || j.some(o => o.cl && Object.values(o.cl).some(c => /[+-](8|15)$/.test(c))) || /"t":"clef","c":"[a-z]+[+-](8|15)"/.test(JSON.stringify(j)), f + ': octave clef converted (staff or clef change)');
}
// mid-bar octave clef: stored as a clef id ('f-8'), and exported back as Octave Down
{ const j = (await all(convertLines(new Uint8Array(fs.readFileSync(path.join(dir, 'nwc-roundtrip-1.nwctxt'))), 'nwctxt'))), ev = j.join('\n').match(/"t":"clef","c":"([^"]+)"/);
  ok(ev && ev[1] === 'f-8', 'mid-bar clef event carries the clef id: ' + (ev && ev[1]));
  const { exportLines } = await import('../gpl/export.js'); const out = (await all(exportLines(j, 'nwctxt'))).join('\n'); ok(/\|Clef\|Type:Bass\|OctaveShift:Octave Down/.test(out), 'exports back as Bass / Octave Down'); }
console.log(fail ? 'FAILED ' : 'ok ', pass + ' passed, ' + fail + ' failed'); process.exit(fail ? 1 : 0);
