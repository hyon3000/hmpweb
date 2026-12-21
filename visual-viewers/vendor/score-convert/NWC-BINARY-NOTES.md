# Binary NoteWorthy Composer (.nwc, 2.0x) - our own analysis

Clean-room notes for `gpl/nwc-binary.js`. Derived only from a set of private sample files (14 binary files, 3 `.nwctxt` files), the public
`.nwctxt` grammar and logic (bars must add up to the time signature, key signatures must match the notes, lyric counts must match).
No existing NWC code was read. The samples are not part of this repository and no sample content is quoted here.
"V" = checked against samples by a logical test, "I" = inferred and plausible, "?" = not known.

## Container
| What | Layout | Status |
|---|---|---|
| `[NWZ]` wrapper | `[NWZ]` + 0x00, then a zlib stream (starts `78 da`) at offset 6 | V (13 of 14 samples) |
| Raw classic | file starts `[NoteWorthy ArtWare]` and is not compressed | V (1 sample) |
| Inflated stream | `[NoteWorthy ArtWare]\0\0\0[NoteWorthy Composer]\0` then the header | V |
| Embedded text | some 2.02 files hold the full `.nwctxt` text (`!NoteWorthyComposer(2.75)` ... `-End`) after the header; passed through | V (2 samples) |

## Header (after `[NoteWorthy Composer]\0`)
Version bytes seen: `[b0][minor][2][0 0 0]` with minor 1 (2.01, b0 = 55, 70 or 75) and minor 2 (2.02, b0 = 0 or 75). Anything else (major != 2, minor > 2) is reported as "not supported yet".
Then: user string, key string, 10 bytes, song strings (2.01: title, author, copyright1, copyright2, comments; 2.02 adds lyricist after author), two small strings and 4 bytes (unused), a margins string, a fixed gap (36 bytes for 2.01, 37 for 2.02), staff size (u16), 10 or 12 fonts (`name\0` + style, size, 0, 0; counted by shape), 4 bytes (+1 for 2.02), staff count (u16). Status V, except the meaning of the skipped bytes (?).

## Staff header
`[4 bytes, 2.02 only] name\0 group\0 [11 bytes (one looks like a display order, ?)] patch u16, [8 DynVel bytes, 2.02 only], channel u16, top i16, bottom u16, [lines byte, 2 bytes in newer builds, 1 in old], [7 bytes: volume at +3, pan at +5, V], lyric header (7 bytes; 6 bytes in the oldest build), [lyric blocks], object count u16`.
Object count = records + 2 (V in newer files; the oldest sample has 2 spare bytes at the end, so the reader also stops quietly at end of file on the last staff).
Lyrics: header bytes 1-2 non-zero means present; count at +3, then `[x i16][block size u16][u16]`, then count blocks of size+4 bytes. A block is `00 01` followed by NUL-separated syllables; later syllables start with a space or `-`, a leading CR starts a new line (V).

## Records (size in bytes including the 2-byte type; V unless noted)
| Type | Name | Size | Fields |
|---|---|---|---|
| 0 | Clef | 7 | clef u16 at +3 (0 treble, 1 bass, 2 alto I, 3 tenor I), octave shift u16 at +5 (1 up I, 2 down V) |
| 1 | Key | 13 | flats mask u16 +3, sharps mask u16 +5; bit i = letter A+i |
| 2 | Bar | 5 | style byte +3 (low 7 bits: 0 single, 1 double, 3 section close, 4/5 local repeat open/close, 6/7 master repeat open/close: all I), count +4 |
| 3 | Ending | ? | never seen |
| 4 | Instrument | 11 | skipped |
| 5 | TimeSig | 9 | numerator u16 +3, denominator exponent u16 +5, style u16 +7 (1 common, 2 alla breve) |
| 6 | Tempo | 8 + string | tempo u16 +5, base byte +7 (2 = quarter V, others I), text, position i8 +3 |
| 7 | Dynamic | 10 | style +5 (0..7 ppp..fff), velocity u16 +6, position i8 +3 |
| 8 | Note | 11 (13 in builds below 75) | duration +3 (low 3 bits), flags +7 (0x04 dotted, 0x08 double dotted), stem bits +5 (0x10 up, 0x20 down), position i8 +9 (relative to the clef middle line), +10: bits 0-2 accidental (I), 0x40 tie start (V, followed by one extra byte) |
| 9 | Rest | 11 | duration +3, dotted +7 |
| 10 | Chord | 13 + count x note size (17 in 13-byte builds) | header = note-like, count u16 at +11 (+15); members are plain note records |
| 11 | Pedal | 6 | skipped |
| 12 | Flow | 7 (9 in oldest build) | meaning unverified (?) |
| 13 | MPC | 37 | skipped |
| 14 | TempoVariance | 7 | skipped |
| 15 | DynamicVariance | 6 | skipped |
| 16 | PerformanceStyle | 6 | skipped |
| 17 | Text | 6 + string | position +3, font +5 |

The oldest build (b0 below 70) omits the byte after the type id in every record; the reader re-inserts it so one decoder serves all builds.
Duration check (V): in the samples about 90 percent of bars add up exactly; the rest are pick-up bars or bars split across a bar record.

## Not decoded yet
Triplets, grace notes, staccato/accent marks, slurs, fermatas, Ending, Flow semantics, multi-voice, page layout, staff order byte.
Unknown record types no longer end the score (`gpl/nwc-binary-ext.js`): the length is found by trying candidate lengths and keeping the shortest after which three valid records follow (else the stream is re-synchronised on the next valid chain); the header then carries `warnings:["Some NWC items were skipped"]`. Only when nothing at all was decoded the friendly "not supported yet" message is shown. Verified only with synthetic data (no sample contains an unknown record; the 14 samples convert byte-identically before and after).
Ending (type 3): unverified guess, the first data byte (+3) is a bit mask of endings (bit 0 = 1st); decoded to `|Ending|Endings:..`, length found as above.

## Support status (honest)
Supported binary: 2.01 (builds 55/70/75) and 2.02 (builds 0/75), plus any 2.0x file that embeds .nwctxt text. Anything else (major != 2, minor > 2) gives the friendly "not supported yet" message. Still undecoded (no sample pair to verify against, so nothing guessed into the output): triplet/grace/articulation/slur bits of the note flag bytes, instrument change, pedal, MPC, tempo/dynamic variance, performance style, staff properties beyond the verified ones, bar styles beyond the inferred ones. Evidence from samples (unverified): note byte +5 low 2 bits look like beam first/mid/end (1/2/3); +7 bit 0x08 is NOT a double dot (bars add up better without it).

## Memory
Records are read through a small pull buffer over the (de)compression stream and turned into `.nwctxt` lines in chunks of about 32 KB, so the reader itself holds one record at a time. Peak memory of a whole conversion is dominated by the shared downstream stages: a 5.6 MB constructed file peaks at about 349 MB RSS and a 34 MB one (60 staves, 72 MB of output) at about 549 MB, against 323 MB for a 36 MB `.nwctxt` through the same converter. Test: `NWC_BIG_OUT=file node tests/nwc-binary-test.mjs`, then `node tests/mem-test.mjs file`.

## Sample pair that would unlock the undecoded binary items (2-7, 9)
Needed: ONE small binary `.nwc` (2.01 or 2.02 build) and the `.nwctxt` exported by NoteWorthy from that same file, containing at least: a triplet group, a quad/quint tuplet, a slurred phrase, staccato / accent / tenuto / marcato / fermata notes, a grace note, a 1st and a 2nd ending, a D.S. / Coda / Segno / Fine, a cresc. and a rit., an instrument change, a dashed and a transparent barline, a second voice (Dur2) and a cue note, plus a hidden staff with a brace and a layer. With that pair each flag byte can be compared line by line with the text (note counts, durations per bar, ties, slurs, endings). A second pair saved by NoteWorthy 2.75 in binary form would settle the 2.75 question. Until then none of these are decoded (no guessing).

## Update (build 1 sample, verified by consistency only)
- Font records end with a character-set byte (0, or 2 for the symbol/music font): the font reader accepts 0..2 there (before, a file whose last font had charset 2 lost its font list and failed at the staff count).
- Earliest 2.02 build seen (version bytes `01 02 02`, one sample, no text pair): the staff header has no leading 4 bytes and, after the group string, one byte and a style word ("Hidden") before the usual 11 bytes + patch. With this the header and the first staff's DynVel/channel/volume/pan decode plausibly (DynVel table, channel 1, volume 127, pan 64). The record stream of that build still diverges at the first text/instrument records (text record before an instrument record carries extra bytes that are not understood yet), so such a file is converted only up to there and gets the "Some NWC items were skipped" warning. Needs a second sample of that build plus its .nwctxt to finish.
