# Source offer and provenance

## Score converter (GPL-3.0-or-later)
- The converter in `gpl/` is original code written by the HMP project in 2026, licensed GPL-3.0-or-later (`licenses/GPL-3.0.txt`). It is JavaScript, so the
  files in this folder are their own corresponding source; nothing is minified, generated or compiled.
- Provenance: written from public descriptions of the MusicXML format and of the NoteWorthy Composer text format, and from hand-made sample files
  in `tests/`. No third-party GPL converter source (nwc2xml, nwc-conv, MuseScore, LilyPond or similar) was read, copied, translated or ported.
  No third-party code is included in this module.
- `hmp-score-convert.mjs` is the MIT OR Beerware adapter; it contains no converter code and is not a modification of any GPL file.
- **Offer:** anyone who receives or uses this module, including over a network, may obtain the complete corresponding source at no charge
  from this repository folder (https://github.com/hyon3000/hmpweb, `visual-viewers/vendor/score-convert/`). If that is unavailable, request a copy
  through the issues page of that repository; the source is kept for at least three years after the last distribution of this module.
