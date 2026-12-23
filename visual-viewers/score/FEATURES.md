# Score editor feature checklist

Goal: nothing in a NoteWorthy Composer 2.75 file or in a Maestro-class editor file (Maestro Score, MagicScore Maestro, Finale, MuseScore, Guitar Pro) is lost. This list is the contract for phase 2.

Columns: **model** = representable in score-model.mjs, **format** = documented in FORMAT.md (v2), **engr** = engraved, **edit** = editable in the UI, **play** = played by score-midi.mjs. Values: y yes, p partial, n no, - not applicable. Model and format are `y` for every row as of format version 2 (kinds are in `KINDS`, articulations in `ARTICS`, noteheads in `HEADS`, barlines in `BARS`, extra fields in FORMAT.md). Engr/edit/play values describe the state at the end of phase 1. Owner = work package family in SCORE2/PLAN.md.

Engr column as of WP1 (rendering): checked on tests/all-features.hmpscore with `tests/engrave.test.mjs` (coverage + golden hashes) and headless-Firefox screenshots; `p` = drawn but with known gaps listed in SCORE2/WP1.md.

Converter coverage (nwctxt and MusicXML read/write) is checked by `vendor/score-convert/tests/run-tests.mjs`; model coverage by `score/tests/model.test.mjs`.

## A. Score, page and metadata

| id | feature | source | model | format | engr | edit | play | owner |
|---|---|---|---|---|---|---|---|---|
| A01 | Title, subtitle, composer, lyricist, arranger, copyright 1/2, comments | NWC SongInfo; Maestro | y | y | y | y | - | model/editor |
| A02 | Page setup: paper size, orientation, margins, mirror margins | NWC PgSetup/PgMargins; MagicScore | y | y | y | y | - | engrave/editor |
| A03 | Staff size, zoom, scale, justify systems, extend last system, duration padding | NWC PgSetup | y | y | p | y | - | engrave |
| A04 | Bar numbering: none / every system / every n, start number, per-measure override | NWC; Maestro | y | y | y | y | - | engrave/editor |
| A05 | Fonts per text role (title, lyric, text, tempo, chord, rehearsal, staff symbols) | NWC Font | y | y | p | y | - | engrave/editor |
| A06 | User-defined words (expression/dynamic vocabulary) | NWC User | y | y | n | y | - | editor |
| A07 | Text frames (free text blocks on a page), title page | Maestro; MagicScore | y | y | p | p | - | engrave/editor |
| A08 | System break, page break, no-break, measure spacing | NWC Bar SysBreak; Maestro | y | y | p | y | - | engrave/editor |
| A09 | Parts: extract part, score layout, transposed (written) vs concert pitch toggle | Maestro | y | y | y | p | p | engrave/editor |
| A10 | Staff groups and brackets (brace, bracket, bracket+brace, line, connected barlines) | NWC WithNextStaff; MusicXML part-group | y | y | y | p | - | engrave/convert |
| A11 | Lossless unknown-object carry (unk, fmark), ext payloads | all | y | y | - | y | - | model/convert |

## B. Staves

| id | feature | source | model | format | engr | edit | play | owner |
|---|---|---|---|---|---|---|---|---|
| B01 | Staff name, abbreviation, label | NWC AddStaff | y | y | y | y | - | engrave/editor |
| B02 | Visible / hidden staff, hide empty staves, boundary top/bottom, staff size | NWC StaffProperties | y | y | y | y | - | engrave |
| B03 | Staff style: standard, upper, lower (grand staff), layer, group, colour; overlay groups (`ovg`) and hidden objects (`hid`) | NWC StaffProperties | y | y | p | y | - | engrave/editor |
| B04 | Staff lines count (1-6+), ending bar style | NWC; MusicXML | y | y | y | y | - | engrave |
| B05 | Instrument: name, GM program, bank, port, channel, volume, pan, reverb, chorus, mute, solo | NWC StaffInstrument; Maestro | y | y | - | y | p | midi/editor |
| B06 | Dynamic velocity table (ppp..fff) per staff | NWC DynVel | y | y | - | y | n | midi |
| B07 | Transposing instruments: playback trans, written transposition (diatonic+chromatic+octave), concert pitch display | NWC Trans; MusicXML transpose | y | y | y | y | p | engrave/midi |
| B08 | Percussion staff with drum map (pitch -> GM note, notehead) | NWC Percussion clef; Maestro | y | y | y | y | p | engrave/midi |
| B09 | Tablature staff: tuning, capo, fret/string per note, rhythm stems | Maestro/Guitar Pro | y | y | p | y | n | engrave/editor |
| B10 | Rhythm / slash notation staff, chord chart staff | Maestro | y | y | p | y | n | engrave |
| B11 | Lyric lines per staff (1-8 NWC, 1-16 model), lyric alignment | NWC Lyrics | y | y | p | y | - | engrave/editor |
| B12 | Cue / small staff (ossia) | MusicXML staff-details | y | y | y | p | - | engrave |

## C. Clefs, keys, time

| id | feature | source | model | format | engr | edit | play | owner |
|---|---|---|---|---|---|---|---|---|
| C01 | Clefs treble, bass, alto, tenor, percussion | NWC Clef | y | y | y | y | - | engrave |
| C02 | Clef octave shifts (8va/8vb/15ma/15mb), explicit-line C/F/G clefs, tab clef, no clef | NWC OctaveShift; Maestro | y | y | y | y | y | engrave/editor |
| C03 | Mid-measure clef change (kind clef) | Maestro | y | y | y | p | - | engrave/editor |
| C04 | Key signature as fifths | NWC Key | y | y | y | y | y | engrave |
| C05 | Key tonic and mode (major, minor, modal) | NWC Tonic; MusicXML mode | y | y | p | y | - | engrave/editor |
| C06 | Non-traditional key signatures (explicit alteration per step, ka) | NWC Signature arbitrary; MusicXML key-step | y | y | y | y | y | engrave/editor |
| C07 | Naturals when the key changes, courtesy accidentals, hide key | Maestro | y | y | y | p | - | engrave |
| C08 | Time signature numeric | NWC TimeSig | y | y | y | y | y | engrave |
| C09 | Common time, cut time, single-number, note symbol, hidden time | NWC Common/AllaBreve; MusicXML symbol | y | y | p | y | - | engrave/editor |
| C10 | Additive / composite time signatures (3+2+3) | Maestro; MusicXML | y | y | y | y | p | engrave/editor |
| C11 | Mid-measure key/time change (kinds key, time) | Maestro | y | y | y | p | n | engrave/editor |

## D. Barlines, repeats, structure

| id | feature | source | model | format | engr | edit | play | owner |
|---|---|---|---|---|---|---|---|---|
| D01 | Single, double, final barlines | NWC Bar | y | y | y | y | - | engrave |
| D02 | Dashed, dotted, heavy, heavy-heavy, tick, short, invisible barlines | NWC Broken/Transparent; MusicXML | y | y | y | y | - | engrave/editor |
| D03 | Repeat start/end with repeat count (master and local) | NWC MasterRepeat/LocalRepeat | y | y | y | y | y | engrave/midi |
| D04 | Numbered endings (volta), ending text, open endings | NWC Ending | y | y | y | y | y | engrave/midi |
| D05 | Flow marks: Coda, Segno, To Coda, Fine, D.C., D.S., al Coda, al Fine, Capo | NWC Flow | y | y | y | y | n | engrave/midi |
| D06 | Playback of jumps (expandJumps) | NWC Flow | y | y | - | - | n | midi |
| D07 | Pickup (anacrusis) measure, implicit measures | Maestro | y | y | y | y | y | engrave |
| D08 | Multi-measure rests (mmr) | Maestro | y | y | y | y | - | engrave/editor |
| D09 | Measure number override / hide | Maestro | y | y | y | y | - | engrave |
| D10 | Rehearsal marks (letters, numbers, boxed) | Maestro | y | y | y | y | - | engrave/editor |
| D11 | Mid-measure barline (kind bar), repeat-bar / measure repeat signs | Maestro | y | y | p | p | n | engrave/editor |

## E. Notes, rests, chords

| id | feature | source | model | format | engr | edit | play | owner |
|---|---|---|---|---|---|---|---|---|
| E01 | Durations whole to 64th | NWC Dur | y | y | y | y | y | engrave |
| E02 | Breve, longa, 128th, 256th | Maestro; MusicXML | y | y | y | y | y | engrave/editor |
| E03 | Dots, double dots, triple dots | NWC Dotted/DblDotted | y | y | y | y | y | engrave/editor |
| E04 | Triplets (First/Mid/End roles), quads, quintuplets, any ratio, bracket/number display | NWC Triplet/Quad; Maestro | y | y | y | y | y | engrave/editor |
| E05 | Pitch with accidentals: sharp, flat, natural, double sharp/flat | NWC Pos | y | y | y | y | y | engrave |
| E06 | Forced / hidden / parenthesized / courtesy accidental | Maestro | y | y | y | y | - | engrave/editor |
| E06a | Triple sharp/flat and quarter-tone signs (half sharp, three-quarter sharp, half flat, three-quarter flat; Stein-Zimmermann glyphs from Bravura), measure-local memory, accidental palette and keys `+ - * /` | MusicXML 3.1 | y | y | y | y | p | accidentals.test.mjs |
| E06b | Quarter-tone stem rule: one quarter-tone head makes every head of its stem microtone-mode (`nd[k].mt`); played via pitch bend on one channel per note, bend range RPN 0 = +-2, bend centred after each note; MusicXML `<alter>0.5</alter>` + `<accidental>`; MCP `addNote` accidental names. Limits: not read from MIDI/NWC (kept as the nearest semitone), no bend on grace notes, ornament notes and the piano panel | owner request | y | y | y | y | y | accidentals.test.mjs |
| E07 | Chords; noteheads per chord note | NWC Chord | y | y | y | y | y | engrave/editor |
| E08 | Rests (any value, vertical offset, whole-measure, hidden) | NWC Rest Pos | y | y | y | p | - | engrave/editor |
| E09 | Notehead styles: x, diamond, triangle, slash, square, circle-x, none | NWC Pos x/X/z; Maestro | y | y | y | y | - | engrave/editor |
| E10 | Ghost / parenthesized note, muted note | NWC Muted; Maestro | y | y | y | y | y | engrave/midi |
| E11 | Cue notes (small), cue label | Maestro | y | y | p | y | n | engrave/editor |
| E12 | Grace notes: acciaccatura (slashed), appoggiatura, after-grace, grace groups; Grace palette, Alt+G / Alt+Shift+G / Ctrl+Shift+G entry, Ctrl+G convert, slur to main note (`gsl`), Playback: appoggiatura half length, sound before the beat | NWC Grace; Maestro | y | y | y | y | p | engrave/midi |
| E13 | Multi-voice (up to 8 in the file, NWC Dur2/Pos2 second voice) | NWC; Maestro | y | y | p | y | y | engrave/editor |
| E14 | Cross-staff notes and beams (xst) | Maestro | y | y | y | y | y | engrave/editor |
| E15 | Stem direction up/down/none, manual beam roles first/mid/end/none, beam slant | NWC Opts Stem/Beam | y | y | y | y | - | engrave/editor |
| E16 | Ties (per chord note, direction), slurs (direction, dashed, nested), phrase slurs | NWC Pos ^, Slur= | y | y | y | y | y | engrave/editor |
| E17 | Manual offsets, colour | Maestro | y | y | y | p | - | engrave/editor |

## F. Articulations and ornaments

| id | feature | source | model | format | engr | edit | play | owner |
|---|---|---|---|---|---|---|---|---|
| F01 | Staccato, accent, tenuto, marcato (v1 ids) | NWC | y | y | y | y | p | engrave/midi |
| F02 | Staccatissimo, portato, stress/unstress, sforzando mark | NWC Staccatissimo; Maestro | y | y | y | y | p | engrave/midi |
| F03 | Fermata (short/normal/long, below) incl. playback hold | NWC Fermata | y | y | y | y | n | engrave/midi |
| F04 | Trills (with accidental), mordents, turns, schleifer, tremolo strokes 1-5 | Maestro | y | y | y | y | n | engrave/midi |
| F05 | Arpeggio up/down, non-arpeggio | Maestro | y | y | y | y | n | engrave/midi |
| F06 | Glissando, slides, falls, doits, scoops, plops | Maestro | y | y | y | y | n | engrave/midi |
| F07 | Breath mark, caesura | NWC TempoVariance Breath; Maestro | y | y | y | y | n | engrave/midi |
| F08 | Bow marks, open/stopped, snap pizzicato, harmonics, bends, tapping, palm mute, let ring | Maestro/GP | y | y | y | y | n | engrave/midi |
| F09 | Fingering, string numbers | Maestro | y | y | y | p | - | engrave/editor |
| F10 | Trill line, tremolo between notes, bracket line (spanners) | Maestro | y | y | y | y | n | engrave/midi |

## G. Dynamics, tempo, expression, performance

| id | feature | source | model | format | engr | edit | play | owner |
|---|---|---|---|---|---|---|---|---|
| G01 | Dynamics pppp..ffff, sf, sfz, fp, rfz (attached or standalone, vertical offset) | NWC Dynamic | y | y | y | y | y | engrave/midi |
| G02 | Hairpins crescendo/diminuendo as spanners with explicit length | NWC Crescendo=Begin; Maestro | y | y | y | y | p | engrave/editor/midi |
| G03 | Dynamic variance words (cresc., dim., sfz, rfz) | NWC DynamicVariance | y | y | y | p | n | engrave |
| G04 | Tempo mark: bpm, base note incl. dotted, text, visibility | NWC Tempo | y | y | y | y | y | engrave/midi |
| G05 | Tempo variance: rit., accel., a tempo, rubato, fermata delay (tempo kind with var) | NWC TempoVariance | y | y | y | y | n | engrave/midi |
| G06 | Mid-measure tempo change, metronome marks with note symbols | Maestro | y | y | y | y | n | engrave/midi |
| G07 | Text above/below, fonts per style, justification, wrap, visibility, vertical offset | NWC Text | y | y | y | p | - | engrave/editor |
| G08 | Performance style (Legato, Staccato, Ensemble, Rubato...) as playback hint | NWC PerformanceStyle | y | y | y | p | n | midi |
| G09 | Swing ratio, humanize | NWC; MagicScore | y | y | - | y | n | midi |
| G10 | Sustain pedal points and pedal lines (Ped. ... *) | NWC SustainPedal; Maestro | y | y | y | y | n | engrave/midi |
| G11 | MIDI controllers: any CC, pitch bend, program change, aftertouch, SysEx (MPC) | NWC MPC; Maestro | y | y | - | y | n | midi/editor |
| G12 | Instrument change inside a staff (instr) | NWC; Maestro | y | y | p | y | n | midi/editor |
| G13 | Ottava lines 8va/8vb/15ma/15mb/22 (spanners) and playback shift | Maestro | y | y | y | y | n | engrave/midi |
| G14 | Muting a staff, solo | NWC Muted | y | y | - | y | n | midi/editor |

## H. Lyrics, chords, figures, guitar

| id | feature | source | model | format | engr | edit | play | owner |
|---|---|---|---|---|---|---|---|---|
| H01 | Lyrics, one syllable per note, 8+ verses | NWC Lyric1..8 | y | y | y | y | - | engrave/editor |
| H02 | Hyphens, melisma (underscore extender), elision (~), per-verse alignment | Maestro | y | y | y | y | - | engrave/editor |
| H03 | Chord symbols (root/quality/bass, alterations, free text) | Maestro | y | y | y | y | n | engrave/editor |
| H04 | Guitar chord diagrams (frets, fingers, barre) | Maestro/GP | y | y | y | y | - | engrave/editor |
| H05 | Chord suggestion (read-only): recognises the chord of the selection, cursor or playing measure (triads, sus, sevenths, 6, add9, 9/11/13, alterations, slash chords; transposing staves, quarter tones approximate; names standard / jazz / Roman / Nashville) in a "Suggested chord" strip under the score; MCP `score-chords` scans a whole piece per beat or bar. Never edits the score or adds chord symbols | owner request | - | - | - | y | - | chords.test.mjs |
| H05 | Figured bass | MusicXML; Maestro | y | y | y | y | - | engrave/editor |
| H06 | Tab: fret numbers, techniques, capo, alternate tunings, bends | GP | y | y | p | y | n | engrave/editor |

## I. Input and editing methods (Maestro Score / MagicScore Maestro)

| id | feature | source | model | format | engr | edit | play | owner |
|---|---|---|---|---|---|---|---|---|
| I01 | Keyboard step entry, click entry, select/move/delete/copy/paste, undo/redo | existing | y | y | - | y | - | editor |
| I02 | On-screen piano entry (click/touch, chords) | Maestro Score | y | y | - | y | - | editor |
| I03 | MIDI keyboard real-time and step entry (Web MIDI) | MagicScore | y | y | - | y | - | editor/midi |
| I04 | Computer keyboard as piano, note-name entry, mouse and touch (finger) entry, stylus | both | y | y | - | y | - | editor |
| I05 | Rubber-band and multi-staff selection, drag to move, transpose, enharmonic respell | both | y | y | - | y | - | editor |
| I06 | Insert vs overwrite mode, rhythm-first entry | both | y | y | - | p | - | editor |
| I07 | Copy/paste between staves and measures, repeat/fill, split/merge voices | both | y | y | - | y | - | editor |
| I08 | Property inspector for every object and kind | both | y | y | - | y | - | editor |
| I09 | Note and rest palette, symbol palette (articulations, ornaments, dynamics, text, lines) | both | y | y | - | y | - | editor |
| I10 | Huge-score editing in windows (no 5,000-measure / 8 MB cap) | HMP | y | y | - | y | - | editor/model |

## J. Playback, performance and music stand

| id | feature | source | model | format | engr | edit | play | owner |
|---|---|---|---|---|---|---|---|---|
| J01 | Whole-score playback via SMF path, repeats expanded | existing | y | y | - | - | y | midi |
| J02 | Playback of all kinds: dynamics, hairpins, tempo variance, pedal, mpc, instr, swing, grace, ornaments, tremolo, arpeggio, fermata | - | y | y | - | - | n | midi |
| J03 | Per-staff mixer: volume, pan, mute, solo, patch, bank (UI + model) | both | y | y | - | y | p | editor/midi |
| J04 | Music stand / performance mode: full screen page view, page turn by tap, key or Bluetooth pedal, auto-turn while playing, follow cursor | Maestro Score | y | y | p | n | - | engrave/editor |
| J05 | Metronome, count-in, loop range, playback speed | both | y | y | - | n | n | midi/editor |

## K. Import and export

| id | feature | source | model | format | engr | edit | play | owner |
|---|---|---|---|---|---|---|---|---|
| K01 | NWC text read/write with every object (nwctxt) | NWC | y | y | - | - | - | convert |
| K02 | NWC binary (.nwc) read | NWC | y | y | - | - | - | convert |
| K03 | MusicXML 3.1 read/write: directions, ornaments, technical, harmony, figured bass, staff details, transpose, midi-instrument | both | y | y | - | - | - | convert |
| K04 | Compressed MusicXML (.mxl) read | both | y | y | - | - | - | convert |
| K05 | MuseScore .mscx/.mscz: read MuseScore 3 and 4 (notes, voices, tuplets, ties/slurs, ottava, transposing instruments, repeats/voltas/jumps, lyrics, chord symbols, page size; first score only, parts/excerpts ignored; anything else dropped with a friendly note); write MuseScore 4 (format 4.00) .mscx/.mscz from Export… via the optional converter (spanners other than slur/tie/hairpin/ottava/pedal/volta, custom key signatures, 4+ voices are dropped with a note) | Maestro Score | y | y | - | - | - | convert |
| K06 | Guitar Pro .gp/.gp5/.gpx read | Maestro Score | y | y | - | - | - | convert |
| K07 | Finale .mus/.musx read (best effort, musx = zip+xml) | Maestro Score | y | y | - | - | - | convert |
| K08 | MIDI import with quantisation: tuplets, grace notes, voices, key/time/tempo, pedal, CC, lyrics, markers. Save As > HMP score from an open MIDI writes the Sheet view's own measures (rhythm, tuplets, voices, ties, beam roles `bs`/`bm`, stems `st`, dynamics; `(approx)` in hdr.meta) and falls back to this importer only when the sheet cannot be used | both | y | y | - | - | - | midi |
| K09 | KAR (karaoke MIDI) import with lyrics; SMF export with all playback kinds | MagicScore | y | y | - | - | - | midi |
| K10 | PDF/PNG/SVG print and export, page-accurate layout (page size, margins, scale, parts, page range, hidden objects omitted); WAV/MP3/OGG render (needs app synth bridge `renderPcm`, else MIDI fallback) | both | y | y | p | - | - | engrave/midi |
| K11 | Direct open of .nwc/.nwctxt/.hmpscore by drop or File>Open, friendly fallback | HMP | y | y | - | - | - | router/convert |

## nwctxt object coverage (converter)

| object | maps to |
|---|---|
| SongInfo | header title, composer, lyricist, copyright, copyright2, comments |
| PgSetup, PgMargins | header page |
| Font, User | header fonts, words |
| AddStaff | staff record (name, abbr, group) |
| StaffProperties | vis, bt, bb, lines, style, join/connect, layer, mute, endbar, color |
| StaffInstrument | prog, trans, dynvel, bank, pan, vol, ch, port, inst |
| Lyrics, Lyric1-8 | staff lyric flag/alignment, event ly |
| Clef | clef id with octave shift, perc kind |
| Key | ks, kt, ka |
| TimeSig | ts, tsd |
| Tempo | tmp, tmpb, tmpd, tmpn, tmpt or kind tempo |
| TempoVariance | kinds tempo(var), breath, fermata |
| Dynamic, DynamicVariance | dyn (+dyp), kind expr |
| Text | x event with font, y, just |
| PerformanceStyle | kind pstyle |
| Flow | kind flow |
| MPC | kind mpc |
| SustainPedal | kind pedalpt |
| Instrument/InstrumentChange | kind instr |
| Bar, Ending | bar, rs, rep, end, sb, barv |
| Note, Chord, Rest, RestChord | n, c, r with d, dt, tp, tg, gr, ar, st, bs, sld, tied, hp, hd, nd, tie, sl, ly, pos, ply, second voice (Dur2/Pos2) |
| anything else | kind unk with raw line (written back verbatim on nwctxt export) |

## Controls, bar lines and dynamics
Bars and repeats tab (the old Controls palette): pitch bend, tempo (with ramps), time signature (additive, common, cut, none), key signature (custom and quarter-tone signs), six bar line kinds, volta brackets, D.C./D.S./Coda/Segno/Fine/To Coda. Live engraved preview in each dialog; objects are selectable, draggable, deletable, undoable, copyable. Per-score Bar lines = Automatic or Manual. Playback and MIDI follow user repeats, voltas and jumps. Crescendo/diminuendo ask for start and end volume; the Dynamics dialog sets the velocity of each mark.

## Playback settings (score-playback-ext.mjs, "Playback..." button next to Play)
Metronome click (volume, sound, accent on beat 1, dotted-quarter clicks in 6/8, 9/8, 12/8), count-in 1-2 bars, loop range (set by numbers or by the selected measures), speed 50-200% (tempo only, pitch unchanged), swing 50-75% for eighths and/or sixteenths, humanize timing/loudness (seeded, so the same every time), fermata on/off and length factor, rit./accel./a tempo words as stepped tempo events, cresc./dim. words as volume ramps, switches for ornaments / sustain pedal / mid-staff sound changes, pitch-bend glissando, grace note length. Swing, humanize, fermata, ornaments, pedal, sound changes, tempo/dynamic words, glissando and grace length also apply to MIDI export; metronome, loop and speed never do; the count-in only when "Also put the count-in into exported MIDI files" is on. Already existing before this (always on): trill/mordent/turn/tremolo/arpeggio from articulations, CC64 pedal, instrument changes, reverb/chorus CC91/CC93, tempo ramps, hairpin ramps, dynamic reference table.
Not done: loop between markers, trill / tremolo-between spanners, glissando as a chromatic run, per-note `gliss` articulation (only the `gliss` span object is played), swing on triplets.

## Typed bar lines (editor default)
NoteWorthy-style entry: nothing makes a bar by itself. The | key (Shift+₩ on Korean keyboards) or the Bar line button ends the bar (at the end of a bar: starts the next one; in the middle: cuts the bar at the cursor for all staves and voices, notes over the cut are split and tied). Backspace at the start of a bar joins it to the bar before (refused with a message when the bar has its own key, time, tempo, clef, repeat or ending). Every bar's length is what is typed in it: after each edit the measure field `act` is set (none when it equals the time signature). Edit tools → Fix bar lines re-bars a selection (or the whole score) by the time signature, one undo step; huge streamed scores need a selection (up to 4000 bars). The switch “Bar lines: Typed / Automatic” (localStorage `hmp.score.barmode`) brings the old automatic rule back. Bars that do not match the time signature are marked in orange while editing (never in prints or exports). The header mode `hdr.bars: "manual"` is unchanged and separate. MCP / headless edit paths do not use this code and keep their own behaviour.
