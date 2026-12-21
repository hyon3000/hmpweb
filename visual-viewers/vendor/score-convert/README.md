# Optional score converter module (GPL-3.0-or-later, separate from the MIT app)

HMP Web can open scores from other programs when this folder is present: NoteWorthy Composer text (`.nwctxt`), MusicXML
(`.musicxml`, `.xml`, compressed `.mxl`), MuseScore (`.mscx`, `.mscz`), Guitar Pro (`.gp3` `.gp4` `.gp5` `.gp` `.gpx`), Finale `.musx` (only when it holds a MusicXML copy, otherwise a friendly "export MusicXML" message) and binary NoteWorthy (`.nwc`, best effort, see "Verified and unverified"). They are converted to
HMP's own `.hmpscore` text format (see `visual-viewers/score/FORMAT.md`), and `.hmpscore` can be exported back to `.nwctxt`, MusicXML and MuseScore 4 (`.mscx`, `.mscz`; `gpl/mscore-write.js`, format version 4.00; dropped items are listed in an `<!-- hmp-warnings: ... -->` comment and returned by `exportScoreBytes()`).
It is an **optional, replaceable module**: delete the whole `visual-viewers/vendor/score-convert/` folder and the app still starts and works;
the score viewer then shows that the converter is not installed (CONTRIBUTING.md, rule 5).

## Layout
- `hmp-score-convert.mjs` - the only file MIT code loads. **MIT OR Beerware**, no converter code. Starts `gpl/worker.js` in a module Worker and
  talks to it with plain messages. Importing it throws if `gpl/worker.js` is missing, so callers can show "not installed".
- `gpl/` - the converter, **GPL-3.0-or-later**, an SPDX header on every file, written fresh for HMP from public format documentation and from
  hand-made sample files. No existing GPL converter code (nwc2xml, nwc-conv, MuseScore, LilyPond, ...) was read, copied, translated or ported.
  - `worker.js` message loop (pull based: input chunks and output batches are requested, so memory stays flat)
  - `convert.js` pipeline: sniff -> reader -> neutral items -> per-staff spill -> `.hmpscore` lines
  - `nwctxt.js`, `musicxml.js` (+ `xml-sax.js`, `zip.js`), `mscore.js`, `guitarpro.js` (+ `tabcommon.js`), `gpif.js`, `nwc-binary.js` readers; `emit-hmpscore.js` writer; `export.js` exporters; `spill.js`; `common.js`
- `licenses/GPL-3.0.txt`, `SOURCE-OFFER.md`, `tests/`.

## Interface
```js
const m = await import('./hmp-score-convert.mjs');          // throws when the module is not installed
for await (const line of m.convert(input, 'nwctxt', { signal })) ...    // input: Uint8Array | Blob | ReadableStream<Uint8Array>; fromExt: nwctxt nwc musicxml xml mxl
// signal (optional AbortSignal): on abort the worker is terminated and the loop ends without an error, so check signal.aborted to tell a cancel from a finished score
for await (const line of m.exportScore(hmpscoreLines, 'musicxml')) ...   // toExt: nwctxt | musicxml | mscx | mscz (mscz = base64 lines of the ZIP; or use m.exportScoreBytes(lines, 'mscz') -> {bytes, warnings})
```
`convert` yields one `.hmpscore` line per string: the header line, one line per staff, then one line per measure. Errors surface as
`ScoreConvertError` with a short friendly English message ("This score file could not be read", "This NoteWorthy file version is not supported yet").
A module worker that cannot start (blocked by the browser or CSP, or failed to load) rejects with "The score converter could not start in this browser".
`HMP_SCORE_CONVERT_API = 1` is exported. Any module with the same two functions can replace this one.

## Memory (huge files)
Input is read as a stream and parsed line by line (`.nwctxt`) or tag by tag (MusicXML): only the current measure of the current staff and one
chunk are in memory. NoteWorthy and MusicXML store staff after staff, while `.hmpscore` is measure after measure, so converted measures are
spilled to one temporary file per staff (OPFS in the worker; the system temp folder under Node) and read back in step; scores below 8 MB of
converted text never touch the disk. Measured: peak RSS flat for 12, 105 and 420 MB inputs (see the report numbers in the repository notes).
Known exceptions, all small: the lyric text of the current `.nwctxt` staff is one line and is held while that staff is read; `.mxl` given as a
`ReadableStream` (not a Blob or bytes) is buffered up to 512 MB, because a ZIP has to be read from its end - hand `.mxl` files in as `Blob`/`File`
and they are streamed from the central directory; `exportScore` takes the `.hmpscore` lines as a list (export is for scores that fit in memory).
If the browser has no OPFS the spill falls back to memory up to 192 MB and then says the score is too large.

## What is read
- `.nwctxt` version 2.x: song info, staves (`AddStaff`), instrument patch/transposition, clef (with octave shift), key, time signature,
  tempo, dynamics, text, notes, chords, rests, ties (`^`), accidentals (kept to the end of the measure), dotted and double-dotted values,
  triplets, grace notes, slurs (`Slur` option), staccato/accent/tenuto, brace grouping, bar styles (double, section close, repeat open/close), endings, lyrics `Lyric1..n`
  (syllables are matched to notes in order, hyphen = syllable break, `_` = skip, tied continuation notes are skipped).
- MusicXML partwise and timewise, `.mxl`: title/composer/lyricist/rights, parts and `<staves>`, divisions, key, time, clef (+octave change),
  transposition, notes/chords/rests/grace, dots, tuplets (`time-modification`), ties, voices, `backup`/`forward`, lyrics (verses and syllabic),
  dynamics, words, metronome and `sound tempo`, articulations, bar styles, repeats and endings.

## What is read (MuseScore, Guitar Pro, Finale)
| Extension | Reader | Notes |
|---|---|---|
| `.mscx` | `mscore.js`, streaming XML | parts/staves, brackets (-> `join` and header `groups`), transposing instruments (`tw`, `trans`), clefs, key, time, tempo, chords/rests/grace, dots, tuplets, ties, slurs, voices, lyrics, dynamics, articulations, text, rehearsal marks, chord symbols, repeats, voltas, barlines, hairpins/ottava/pedal (open-ended spans), multi-measure rests, layout breaks, fret/string |
| `.mscz` | same, ZIP container | the first `.mscx` inside |
| `.gp3` `.gp4` `.gp5` | `guitarpro.js`, binary | each track becomes a standard staff (treble 8vb / bass 8vb) plus a muted tab staff with `tab.strings`, string and fret on every note; ties, tuplets, dead notes, dynamics, repeats with counts, voltas, markers, key and time changes, tempo, GP5 second voice. Techniques: bend, harmonic, slide, trill as note flags. Whole file is held in memory (these files are small, limit 256 MB) |
| `.gp` (7/8) | `gpif.js`, ZIP + `score.gpif` | same mapping from the GPIF tables |
| `.gpx` (6) | `gpif.js`, BCFZ + BCFS container | same mapping |
| `.musx` | `convert.js` | the Finale score stream is a private encoded form and is not decoded; a MusicXML copy inside the archive is used if present, otherwise the message tells the user to export MusicXML from Finale |

MusicXML writer (phase 2): stop marks for spans with a fixed `len` (wedge, octave-shift, pedal; a stop inside a note is written after that note), part groups from `groups` or `join`, multiple voices with `backup`, whole-measure rests with the real measure length, `mmr`, page defaults (`scaling`, page size, margins; the reader converts tenths back to millimetres).

## Known gaps
`.nwctxt`: second voice inside a chord (`Dur2`), beam/stem options, multi-staff groups/brackets, fermatas and other markings are ignored.
MusicXML: fermatas, hairpins (`hp`), `fer` articulation, cross-staff beams, cue notes (read as normal notes), figured bass, multi-measure rests, `<print>`/layout. Export to `.nwctxt`
keeps voice 1 plus a voice 2 that starts together with a voice-1 note or rest (a voice 2 note starting inside a longer voice-1 note, and voices 3+, cannot be written). MuseScore/Guitar Pro readers: no chord diagrams, mix-table volume changes, bends and effects are only flagged, not drawn; GPIF tables are held in memory (limit 160 MB of XML); a Guitar Pro or MuseScore file written by a newer program than the layouts above may fail with a friendly message.

## Verified and unverified
Verified with the hand-made samples in `tests/` (`node tests/run-tests.mjs`, 38 checks: parse, streaming with tiny chunks, disk spill path,
round trips `.hmpscore -> .nwctxt -> .hmpscore` and `-> MusicXML -> .hmpscore`, error messages) and in headless Firefox
(`tests/browser-test.py`: loads as a module Worker, converts bytes/Blob/ReadableStream, exports, and refuses to load when `gpl/` is absent). `tests/adapter-test.mjs` (node, 13 checks: start-up failure and abort, through a worker stand-in that runs the real `gpl/worker.js`) and `tests/adapter-browser-test.py` (headless Firefox: a worker blocked by CSP gives the friendly start-up error instead of hanging, and abort stops a running conversion).
**UNVERIFIED** (partly):
1. **Binary `.nwc` is decoded from a clean-room analysis of 14 private samples** (see `NWC-BINARY-NOTES.md`): 2.01 and 2.02 files, `[NWZ]` zlib and raw, notes, chords, rests, ties, bars, clef/key/time, tempo, dynamics, text, lyrics. Still unverified: accidental codes, repeat bar styles, tempo bases other than quarter, alto/tenor clef codes, and everything in the "Not decoded yet" list (triplets, grace notes, slurs, endings). Other builds may use record types we have not seen; those are skipped (header `warnings`: "Some NWC items were skipped", also `convert(...).warnings` in the adapter); a file with no readable record shows "This NoteWorthy file version is not supported yet". Tests use hand-made bytes only (`tests/nwc-binary-test.mjs`).
2. `.nwctxt` details guessed from memory of the public grammar, not from files: exact `Dur` option spellings (`Triplet=First|Mid|End`, `Grace`,
   `Dotted`, `DblDotted`), `Pos` accidental letters (`# b n x v`), clef middle-line pitches (treble B4, bass D3, alto C4, tenor A3), the shape of
   `|Lyric1|Text:"..."` lines, bar style names, `Key|Signature:` spelling and `Ending`. Real files may use other spellings; unknown fields are ignored.
3. Behaviour on large real-world MusicXML (Finale/Sibelius/MuseScore exports, `.mxl` with several rootfiles, ZIP64, encrypted ZIPs).
4. Mapping to the `.hmpscore` schema follows `visual-viewers/score/FORMAT.md` (version 1) and was only checked against the model helpers in
   `visual-viewers/score/`, not against the editor with real converted files; recheck if FORMAT.md changes.

## UNVERIFIED (phase 2 readers)
No real MuseScore, Guitar Pro or Finale files were available. `.mscx`, `.gp3-5`, `.gp`, `.gpx` were written from the documented structure and tested only against hand-made files in `tests/` (`sample.mscx/.mscz`, `sample.gp3/4/5` made by `tests/gen-gp.mjs`, `sample.gpif` -> `sample.gp/.gpx` by `tests/gen-gpx.mjs`). The Guitar Pro 5 layout differs between program versions, so the reader tries several known variants of the uncertain fields (measure-header order, blank bytes, chord diagram size) and accepts the first one that parses the file exactly to its end; an unreadable file gives a friendly message. Check against real files before trusting: MuseScore slur/tie end markers, `tpc2` for transposing instruments, GPIF string numbering (assumed 0 = lowest string), Guitar Pro mix-table and chord-diagram sizes.
Memory: the MuseScore reader streams (120 MB input: 471 MB RSS unconstrained but 235 MB with a 64 MB heap limit, so it is garbage-collector slack and not a leak; the existing `.nwctxt` path shows the same behaviour).

## Samples wanted (to finish `.nwc`)
Binary `.nwc` already opens (see above). To fill the "Not decoded yet" list, a small `.nwc` plus the same song saved as `.nwctxt` is most useful, ideally with triplets, grace notes, slurs, a first/second ending and a staccato note, and a pair where exactly one thing differs.

## Format version 2 mapping (phase 1)
Every `.nwctxt` object maps to `.hmpscore` v2 fields or registered kinds (`score/FEATURES.md`, table at the end); unknown objects are kept as `unk` events and written back verbatim. MusicXML read/write covers directions (words, rehearsal, wedge, octave-shift, pedal, segno/coda/jumps), ornaments, technical (fingering, string, fret), harmony, figured bass, staff details/tablature tuning, transpose, clef octave, key mode/explicit alterations, time symbols, barline styles, print breaks, midi-instrument, part groups, cue notes, noteheads, stems. Known limits: MusicXML export writes only the start of spans with a fixed `len` (open-ended `len:-1` spans and `end` events are written fully); `.nwctxt` export keeps voice 2 only where it starts together with a voice-1 note (Dur2/Pos2); PgMargins are assumed to be inches.
