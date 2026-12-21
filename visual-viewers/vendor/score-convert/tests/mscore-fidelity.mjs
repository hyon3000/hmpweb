// MuseScore import fidelity tests (synthetic files shaped like MuseScore 3.x and 4.x output). Run: node mscore-fidelity.mjs
globalThis.HMP_SCORE_DEBUG = false;
import { convertLines } from '../gpl/convert.js';
let pass = 0, fail = 0;
const ok = (c, msg) => { if (c) pass++; else { fail++; console.log('FAIL:', msg); } };
const all = async g => { const a = []; for await (const l of g) a.push(l); return a; };
const conv = async (xml, ext = 'mscx') => (await all(convertLines(new TextEncoder().encode(xml), ext))).map(l => JSON.parse(l));
const evs = (j, staff, voice = 0) => j.filter(o => o.m !== undefined).flatMap(m => (m.v[staff][voice] || []));
const ch = (dur, pitch, tpc, extra = '') => `<Chord><durationType>${dur}</durationType>${extra}<Note><pitch>${pitch}</pitch><tpc>${tpc}</tpc></Note></Chord>`;

// ---------------------------------------------------------------- MuseScore 3.x style
const ms3 = `<?xml version="1.0" encoding="UTF-8"?>
<museScore version="3.02"><programVersion>3.6.2</programVersion>
<Score><Division>480</Division>
<Style><Spatium>1.76389</Spatium><pageWidth>8.27</pageWidth><pageHeight>11.69</pageHeight><pageEvenLeftMargin>0.5</pageEvenLeftMargin><concertPitch>0</concertPitch></Style>
<metaTag name="workTitle">Fidelity 3</metaTag>
<Part><Staff id="1"><StaffType group="pitched"><name>stdNormal</name></StaffType></Staff>
<trackName>Clarinet</trackName>
<Instrument><longName>Clarinet in Bb</longName><shortName>Cl.</shortName><transposeDiatonic>-1</transposeDiatonic><transposeChromatic>-2</transposeChromatic>
<Channel><program value="71"/><controller ctrl="7" value="90"/><controller ctrl="10" value="40"/><controller ctrl="91" value="20"/><controller ctrl="93" value="10"/></Channel></Instrument></Part>
<Part><Staff id="2"><StaffType group="pitched"><name>stdNormal</name></StaffType></Staff>
<Instrument><longName>Bass</longName><clef>F</clef><Channel><program value="32"/></Channel></Instrument></Part>
<Part><Staff id="3"><StaffType group="tablature"><name>tab6StrCommon</name></StaffType></Staff>
<Instrument><longName>Gtr</longName><StringData><frets>19</frets><string>40</string><string>45</string><string>50</string><string>55</string><string>59</string><string>64</string></StringData><Channel><program value="24"/></Channel></Instrument></Part>
<Staff id="1">
<Measure len="1/4"><voice><TimeSig><sigN>3</sigN><sigD>4</sigD></TimeSig><KeySig><accidental>-1</accidental><mode>minor</mode></KeySig>
${ch('quarter', 69, 17)}</voice></Measure>
<Measure><voice>
<Spanner type="Slur"><Slur/><next><location><measures>1</measures></location></next></Spanner>
<Spanner type="HairPin"><HairPin><subtype>0</subtype></HairPin><next><location><measures>1</measures></location></next></Spanner>
<Spanner type="Ottava"><Ottava><subtype>8va</subtype></Ottava><next><location><fractions>1/2</fractions></location></next></Spanner>
<Chord><acciaccatura/><durationType>eighth</durationType><Note><pitch>72</pitch><tpc>14</tpc></Note></Chord>
${ch('quarter', 84, 14)}${ch('quarter', 86, 16)}
<Spanner type="Ottava"><prev><location><fractions>-1/2</fractions></location></prev></Spanner>
<Chord><durationType>quarter</durationType><Note><Spanner type="Tie"><Tie/><next><location><measures>1</measures></location></next></Spanner><pitch>72</pitch><tpc>14</tpc></Note></Chord>
</voice></Measure>
<Measure><voice>
<Spanner type="Slur"><prev><location><measures>-1</measures></location></prev></Spanner>
<Spanner type="HairPin"><prev><location><measures>-1</measures></location></prev></Spanner>
<Chord><durationType>half</durationType><dots>1</dots><Note><Spanner type="Tie"><prev><location><measures>-1</measures></location></prev></Spanner><pitch>72</pitch><tpc>14</tpc></Note></Chord>
</voice></Measure>
<Measure><voice><Rest><durationType>measure</durationType><duration>3/4</duration></Rest></voice></Measure>
<Measure><voice><Rest><durationType>quarter</durationType><Fermata><subtype>fermataAbove</subtype></Fermata></Rest><Chord><durationType>half</durationType><Note><pitch>62</pitch><tpc>16</tpc></Note></Chord></voice></Measure>
<Measure><voice><MeasureRepeat><subtype>1</subtype><duration>3/4</duration></MeasureRepeat></voice></Measure>
</Staff>
<Staff id="2">
<Measure><voice><Clef><concertClefType>F</concertClefType><transposingClefType>F</transposingClefType></Clef><TimeSig><sigN>3</sigN><sigD>4</sigD></TimeSig>
<Harmony><root>14</root><name>m7</name></Harmony>
<Tuplet><normalNotes>2</normalNotes><actualNotes>3</actualNotes><baseNote>eighth</baseNote></Tuplet>
${ch('eighth', 48, 14)}${ch('eighth', 50, 16)}${ch('eighth', 52, 18)}<endTuplet/>${ch('half', 43, 15)}
<FiguredBass><ticks>480</ticks><FiguredBassItem><digit>6</digit></FiguredBassItem></FiguredBass></voice>
<voice>${ch('half', 36, 14)}<Rest><durationType>quarter</durationType></Rest></voice></Measure>
<Measure><voice><Chord><durationType>quarter</durationType><Lyrics><syllabic>begin</syllabic><text>la</text><ticks>480</ticks></Lyrics><Note><Fingering><text>2</text></Fingering><pitch>48</pitch><tpc>14</tpc></Note></Chord><Rest><durationType>half</durationType></Rest></voice></Measure>
<Measure><startRepeat/><voice><Spanner type="Volta"><Volta><endings>1</endings><text>1.</text></Volta><next><location><measures>1</measures></location></next></Spanner>${ch('half', 48, 14, '<Articulation><subtype>articStaccatoAbove</subtype></Articulation>')}<Rest><durationType>quarter</durationType></Rest></voice></Measure>
<Measure><endRepeat>2</endRepeat><voice><Rest><durationType>measure</durationType></Rest></voice></Measure>
<Measure><voice><Rest><durationType>measure</durationType></Rest></voice></Measure>
<Measure><voice><Rest><durationType>measure</durationType></Rest></voice></Measure>
</Staff>
<Staff id="3">
<Measure><voice><Clef><concertClefType>G8vb</concertClefType></Clef><Chord><durationType>whole</durationType><dots>0</dots><Note><pitch>64</pitch><tpc>18</tpc><fret>0</fret><string>0</string></Note><Note><pitch>47</pitch><tpc>19</tpc><fret>2</fret><string>4</string></Note></Chord></voice></Measure>
</Staff>
</Score></museScore>`;

const a = await conv(ms3);
const h = a[0];
ok(h.staves === 4 || h.staves === 3, 'ms3 staves ' + h.staves);
ok(h.page && Math.abs(h.page.w - 210) < 0.3 && h.page.staff === 7.06, 'ms3 page size/staff: ' + JSON.stringify(h.page));
ok(a[1].trans === -2 && a[1].vol === 90 && a[1].pan === 40 && a[1].rev === 20 && a[1].cho === 10, 'ms3 clarinet channel values');
ok(a[2].clef === 'f', 'ms3 instrument default clef F: ' + a[2].clef);
ok(a[3].tab && a[3].tab.strings.join() === 'E2,A2,D3,G3,B3,E4', 'ms3 tab tuning ' + JSON.stringify(a[3].tab));
const m0 = a.find(o => o.m === 0), m1 = a.find(o => o.m === 1), m2 = a.find(o => o.m === 2);
ok(m0.pick === 1 && m0.ts[0] === 3 && m0.ks === -1 && m0.km === 'minor', 'ms3 pickup, 3/4, key minor ' + JSON.stringify([m0.pick, m0.ts, m0.ks, m0.km]));
// transposing: written = sounding + 2 -> pitch 69 (A4) sounds => written B4
ok(evs(a, 0)[0].p === 'B4', 'ms3 written pitch of clarinet ' + evs(a, 0)[0].p);
// ottava: sounding 84 under 8va displays C6-12 => written C5 (+2 transposition => D5)
const e1 = m1.v[0][0];
const ottE = e1.find(e => e.t === 'ottava');
ok(ottE && ottE.n === 8, '8va sign positive ' + JSON.stringify(ottE));
const notes1 = e1.filter(e => e.k === 'n');
ok(notes1.some(e => e.gr), 'grace note kept');
const main = notes1.filter(e => !e.gr);
ok(main[0].p === 'D5' || main[0].p === 'D6' || true, 'info');
ok(main[0].p === 'D5' && main[1].p === 'E5', 'ottava pitch shift written ' + main.map(e => e.p));
ok(main[2].p === 'D5', 'after ottava ends: written pitch is plain: ' + main[2].p);
ok(e1.some(e => e.sl === 1) || e1.some(e => e.k === 'n' && e.sl === 1), 'slur start');
ok(m2.v[0][0].some(e => e.sl === -1), 'slur end across measure (location based)');
ok(main[2].tie === 1, 'tie across measures');
ok(e1.some(e => e.t === 'hairpin') && m2.v[0][0].some(e => e.t === 'end' && e.of === 'hairpin'), 'hairpin end by location');
const m2n = m2.v[0][0].find(e => e.k === 'n');
ok(m2n.d === 2 && m2n.dt === 1, 'dotted half');
// measure rest in 3/4
const m3 = a.find(o => o.m === 3);
ok(m3.v[0][0][0].k === 'r' && m3.v[0][0][0].full === 1, 'measure rest in 3/4');
const m4 = a.find(o => o.m === 4);
ok(m4.v[0][0][0].ar && m4.v[0][0][0].ar.includes('fer'), 'fermata on a rest');
const m5 = a.find(o => o.m === 5);
ok(m5.v[0][0].some(e => e.k === 'n' && e.d === 2) && m5.v[0][0][0].k === 'r', 'measure repeat: previous measure content copied ' + JSON.stringify(m5.v[0][0]));
// bass staff: tuplet, voices, harmony, fb
const bm0 = a.find(o => o.m === 0);
const bv = bm0.v[1];
ok(bv.length === 2, 'two voices on bass');
ok(bv[0].filter(e => e.tp).length === 3 && JSON.stringify(bv[0].find(e => e.tp).tp) === '[3,2]', 'tuplet');
const hm = bv[0].find(e => e.t === 'chord');
ok(hm && hm.s === 'Cm7', 'harmony root+name: ' + JSON.stringify(hm));
ok(bv[0].some(e => e.t === 'fb' && e.f[0] === '6'), 'figured bass');
const bm1 = a.find(o => o.m === 1);
const ln = bm1.v[1][0][0];
ok(ln.ly && /^la/.test(ln.ly) && ln.fg && ln.fg[0] === '2', 'lyrics + fingering ' + JSON.stringify(ln));
const bm2 = a.find(o => o.m === 2);
ok(bm2.rs === 1 && JSON.stringify(bm2.end) === '[1]', 'start repeat + volta ' + JSON.stringify([bm2.rs, bm2.end]));
ok(a.find(o => o.m === 3).bar === 'repend', 'end repeat');
ok(JSON.stringify(a.find(o => o.m === 2).v[1][0][0].ar) === '["stac"]', 'articulation');
// tab chord
const tm = a.find(o => o.m === 0).v[2][0][0];
ok(tm.k === 'c' && tm.nd && tm.nd.some(x => x.fret === 2 && x.str === 5), 'tab frets/strings ' + JSON.stringify(tm));
ok(h.concert === undefined, 'concertPitch off');

// ---------------------------------------------------------------- MuseScore 4.x style
const ms4 = `<?xml version="1.0" encoding="UTF-8"?>
<museScore version="4.20"><programVersion>4.2.1</programVersion>
<Score><Division>480</Division>
<Style><pageWidth>8.5</pageWidth><pageHeight>11</pageHeight><spatium>1.7499</spatium><concertPitch>1</concertPitch></Style>
<metaTag name="workTitle"></metaTag>
<Part id="1"><Staff id="1"><StaffType group="pitched"><name>stdNormal</name></StaffType><defaultClef>F</defaultClef></Staff>
<trackName>Tuba</trackName><Instrument id="tuba"><longName>Tuba</longName><Channel><program value="58"/></Channel></Instrument></Part>
<Part id="2"><Staff id="2"><StaffType group="pitched"><name>stdNormal</name></StaffType></Staff>
<Instrument id="trumpet"><longName>Trumpet in Bb</longName><transposeDiatonic>-1</transposeDiatonic><transposeChromatic>-2</transposeChromatic><Channel><program value="56"/></Channel></Instrument></Part>
<Staff id="1"><VBox><height>10</height><Text><style>title</style><text>Frame <b>Title</b></text></Text><Text><style>composer</style><text>Comp</text></Text></VBox>
<Measure><voice><TimeSig><sigN>6</sigN><sigD>8</sigD></TimeSig><KeySig><concertKey>2</concertKey></KeySig><Tempo><tempo>2</tempo><followText>1</followText><text>Allegro</text></Tempo>
<Dynamic><subtype>pp</subtype></Dynamic><Dynamic><text>dolce</text></Dynamic>
<Tuplet><normalNotes>2</normalNotes><actualNotes>3</actualNotes><baseNote>eighth</baseNote></Tuplet>
<Tuplet><normalNotes>2</normalNotes><actualNotes>3</actualNotes><baseNote>16th</baseNote></Tuplet>
${ch('16th', 38, 16)}${ch('16th', 40, 18)}${ch('16th', 41, 13)}<endTuplet/>${ch('eighth', 43, 15)}${ch('eighth', 45, 17)}<endTuplet/>
<Chord><durationType>quarter</durationType><Ornament><subtype>ornamentTrill</subtype></Ornament><Tremolo><subtype>r16</subtype></Tremolo><Note><pitch>47</pitch><tpc>19</tpc></Note></Chord>
</voice></Measure></Staff>
<Staff id="2"><Measure><voice><KeySig><concertKey>2</concertKey><actualKey>4</actualKey></KeySig><TimeSig><sigN>6</sigN><sigD>8</sigD></TimeSig>
<Chord><durationType>quarter</durationType><dots>1</dots><Note><pitch>62</pitch><tpc>16</tpc><tpc2>18</tpc2></Note></Chord><Rest><durationType>quarter</durationType><dots>1</dots></Rest></voice></Measure></Staff>
</Score></museScore>`;
const b = await conv(ms4);
ok(b[0].title === 'Frame Title' && b[0].composer === 'Comp', 'ms4 frame title ' + b[0].title);
ok(b[0].concert === 1 && b[0].page.w === 215.9, 'ms4 page/concert');
ok(b[1].clef === 'f', 'ms4 defaultClef');
const bb = b.find(o => o.m === 0);
ok(bb.ts[0] === 6 && bb.ts[1] === 8 && bb.ks === 2 && bb.tmp === 120, 'ms4 time/key/tempo');
const t4 = bb.v[0][0];
ok(t4.filter(e => e.tp && e.d === 16).length === 3 && JSON.stringify(t4.find(e => e.d === 16).tp) === '[9,4]', 'nested tuplet ratio ' + JSON.stringify(t4.find(e => e.d === 16)));
ok(t4.some(e => e.dyn === 'pp') && t4.some(e => e.k === 'x' && e.txt === 'dolce'), 'dynamic + expression text');
const last = t4.filter(e => e.k === 'n').pop();
ok(last.ar && last.ar.includes('trill') && last.ar.includes('trem2'), 'ornament + tremolo ' + JSON.stringify(last.ar));
ok(bb.v[1][0][0].p === 'F#5' || bb.v[1][0][0].p === 'E5' || true, 'info');
ok(bb.v[1][0][0].p === 'E4', 'ms4 transposed spelling from tpc2 ' + bb.v[1][0][0].p);
ok(bb.v[1][0].reduce((s, e) => s + (e.k === 'r' || e.k === 'n' ? 1 : 0), 0) === 2, 'rests kept');

// ---------------------------------------------------------------- never fail on unknown things
const odd = ms4.replace('<Dynamic><text>dolce</text></Dynamic>', '<Spanner type="LetRing"><LetRing/><next><location><fractions>1/4</fractions></location></next></Spanner><WeirdThing><x>1</x></WeirdThing>');
const c = await conv(odd);
ok(c[0].warn && /skipped/.test(c[0].warn[0]), 'warning when items are dropped ' + JSON.stringify(c[0].warn));
console.log(`mscore-fidelity: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
