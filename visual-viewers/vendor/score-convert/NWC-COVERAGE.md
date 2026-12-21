# NWC coverage (owner files + public NWC 2.75 text grammar)

Files: **F1** binary-only NWC 2.02 (build 1), **F2**–**F6** further files. F2-F6 are `[NWZ]` files that embed the 2.75 `.nwctxt` text (their text is the reference); F1 has no text. Private; nothing of their content is stored in the repo, the tests use synthetic scores (`tests/nwc-roundtrip-1/2.nwctxt`, `tests/nwc-midi.nwctxt`).

## Round trip (nwctxt -> hmpscore -> nwctxt), normalised line multiset
F2, F3, F4, F5, F6: **0 differences** (also line order identical except a few same-position reorderings). Synthetic spec files 1 and 2 (every object type and option below): 0 differences, second pass stable. Normalisations (all neutral in the grammar): CRLF -> LF; the `|Key:value|` options of one object are an unordered set (sorted); the comma lists of `Dur`, `Dur2`, `Opts` are flag sets (sorted; `Pos` lists keep their order); decimals compare by value. StaffProperties lines are NOT merged and `Editor`/`PgSetup`/`PgMargins`/fonts are compared as written.
F1 (binary only): the header now parses (font charset byte, build-1 staff header), the record stream of that build diverges at the first text/instrument records (see NWC-BINARY-NOTES.md), so F1 is **not** fully decoded (warning "Some NWC items were skipped"); stability of the second pass and sanity checks for F1 are therefore not claimed.

## Inventory (occurs in -> model field -> drawn? -> editable? -> played?)
| Object / option | Files | Model field | Drawn | Editable | Played |
|---|---|---|---|---|---|
| Note, Chord, Rest, Dur (4th..64th, Dotted) | all | event `k n/c/r`, `d`, `dt`, `p` | yes | yes | yes |
| RestChord (voice-2 note on a rest) | F3 | voice 2 note + rest | yes | yes | yes |
| Dur flags Grace | F3, F5 | `gr` | yes | yes | yes (zero-length) |
| Triplet / Triplet=First/End | F3, F5 | `tp`, `tg` | yes | yes | yes |
| Dur flags Slur, Accent, Staccato... | F3, F5 | `sl`, `ar` | yes | yes | accent/staccato per Playback settings |
| Opts Stem=Up/Down, Beam=First/End | all | `st`, `bs` | yes | yes | no sound |
| Opts bare `Beam`, `StemLength=0`, `ArticulationsOnStem` | F2-F6 | bag `nwc.o` | beam: no (middle beam assumed), others no | kept with the note | no sound |
| Pos accidentals `# b n x v`, tie `^`, heads `x X z y` | F2-F5 | pitch, `tie`, `nd[].hd` | yes | yes | yes |
| Bar styles (single, Double, MasterRepeatOpen/Close, SectionClose, ...), `Repeat`, `SysBreak` | F2-F6 | `bar`, `rs`, `rep`, `sb`, bag `nwc.b/bo/xb` | yes | yes | repeats yes |
| Empty bars (`Bar` with no notes) | F4 | extra barline in bag `xb` (a zero-length bar in NWC) | no | no | n/a |
| Short bars (fewer beats than the time signature) | F2.. | measure `act:[n,d]` | yes (irregular bar) | yes | yes (no padding) |
| Clef (Treble/Bass/Percussion), OctaveShift | all | staff/measure `cl`, `o` clef object | yes | yes | pitch |
| Key (incl. mid-bar changes, per staff) | all | `ks`, `ka`, object `key u:1`, bag `nwc.k` | yes (global per bar) | yes | meta |
| TimeSig (Common, AllaBreve, n/d, per staff) | F2-F6 | `ts`, `tsd`, object `time`, bag `nwc.t` | yes | yes | meta |
| Tempo (Tempo, Base, Pos, Placement, Visibility) | all | `tmp`, `tmpb/d/n`, bag | yes | yes | yes (base note scaled) |
| Dynamic (+ Wide, Visibility) | F4, F6 | `dyn`, bag `dnwc` | yes | yes | yes (velocity from staff DynVel) |
| SustainPedal (Status, Pos, Wide, Visibility) | F4, F6 | `o pedalpt`, bag | yes | yes | yes (CC64) |
| Flow (Segno, Coda, ToCoda, DSalCoda, ...) + Placement/Justify | F3 | `o flow`, bag | yes | yes | yes (jumps) |
| Text (+ Font, Pos, Justify, Placement) | F3 | `x` event, bag | yes | yes | no |
| Instrument (mid-staff change) | F6 | `o instr`, bag | no | yes | yes (program change) |
| AddStaff (Name, Label, Group), StaffProperties (Boundary, Lines, Color, Muted, Volume, StereoPan, Channel, Device, EndingBar, Visible, WithNextStaff), StaffInstrument (Patch, Trans, DynVel, Bank) | all | staff record + bag `nwc` | partly (brace) | name/prog/trans/vol/pan/ch | channel, volume, pan, program, DynVel, transposition: yes |
| SongInfo, PgSetup, PgMargins, Font, Editor | all | header, `page`, `fonts`, bag | partly | partly | no |
| MPC, TempoVariance, DynamicVariance, PerformanceStyle, Ending, Lyric/Lyrics, User fonts | none of the files (covered by the synthetic spec files) | `o mpc/tempo/expr/pstyle`, `end`, `ly` | yes | yes | MPC / variances: not played |

## Gaps that remain (with reasons)
- Per-staff key/time/tempo/bar differences: the model keeps them global per bar; the bag restores them on export, but the engraver draws the global value.
- Staves share one bar grid in our model; NWC times every staff separately. Playback now gives every staff its own clock: pad rests `np:1` (bar-grid filler, also the whole rest of a bar without notes) take no time, so that staff's later bars start earlier exactly like in NWC (F2, F4 checked). Drawing still shows the shared grid.
- `Beam`, `StemLength`, `ArticulationsOnStem`, Device, Color, Placement, Visibility, Wide: kept in the bag only (no native engraver support).
- Grace notes: our player lets them steal 60 ticks from the following note; the reference skips them (NWC's grace timing is not known). F3 21, F5 2, F6 93 grace notes are the only on/off differences left besides Accent/Staccato.
- MPC / TempoVariance / DynamicVariance / PerformanceStyle playback: not implemented (no file uses them).
- F1 (binary build 1): record stream not fully decoded.

## MIDI oracle (Task 2)
`tests/nwc-ref-midi.mjs` is an independent reference generator written from the nwctxt grammar and NWC documentation (not from our player). **Real NWC-app MIDI files were not available.** `nwc2mid.exe`'s only public document (NWC2MID.TXT) just says it writes type 1 files (no semantics). Verified only against documentation/knowledge: tempo = Tempo x base-note length, DynVel velocity table per staff, channel = StaffProperties Channel, program = Patch, pedal -> CC64, ties merged, triplets exact, bars add up. Assumed: a staff starts at mf of its DynVel table; Trans is a playback transposition; velocity is not changed by articulation.
Independent check with the MIT-licensed `nwc2musicxml` (fetched into a scratch folder only, never vendored, deleted afterwards): for F2-F6 the note lists (staff, bar, position, MIDI pitch, duration) are **identical** to ours (5191/776/8200/1364/1861 notes).
Fixes on our side (all documented, regression test `tests/nwc-midi-test.mjs`): StaffProperties `Channel/Volume/StereoPan` were ignored (channel was assigned by staff order); a staff with a DynVel table starts at its own mf (was a global 80); bars shorter than the time signature are no longer padded for playback (`act`); `Dur:Grace,Half` (flag before the value) was read as a quarter note.
Whole-file comparison (events as (tick @960/quarter, channel, pitch, velocity), staves on distinct channels, graces and Accent/Staccato removed from BOTH sides): F2-F6 have 0 differences in note on/off, velocity, channel, program, tempo and CC64 (one redundant program re-send at a keyframe bar in F6, same value). Defects found this way and fixed on our side: the clef octave (`Octave Up/Down`, g-8 ...) was added a second time by the player (now once; golden `controls.test.mjs` MIDI hashes updated for the all-features score, which has g-8/g+8/f-8 staves); a tie on single heads of a chord tied the whole chord (`pt`, per-head `nd[].tie`); an empty or object-only bar made that staff 1 bar late; a whole rest in a 2/4 or 3/4 bar stretched the bar to 4 quarters; `Opts:Slur=` alone (older files) must stay a slur. Reference gaps fixed: `Dur2/Pos2`, `Instrument` program change, whole rest = bar, unmatched ties.
Still uncertain (not verifiable without NWC's own MIDI): (1) Grace notes: where NWC puts them and how long. (2) Accent: ours +20 velocity (F4 48 notes: 45->65, 10->30, 92->112); Staccato: ours half length (F5 12 notes). (3) A whole rest in a bar shorter than 4 quarters is taken as a bar rest (F2 about 12 bars; literal 4 quarters would put that staff 2 quarters ahead for the rest of the piece). (4) Initial dynamic mf, Trans as playback transposition, pedal -> CC64 (unchanged).
Files that would close the gap: "Save as MIDI" from the NWC app (NWC2MID output) for each of the owner's files.
