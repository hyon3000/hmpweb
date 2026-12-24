# Rebuild-on-save modules (visual-viewers/rebuild)

Editing means: the file is read into a small document model, text is edited by paragraph id, and on save a NEW file is written
from scratch by our own writer (the original bytes are not patched). Pure ES modules, no DOM, no network, MIT (own code,
clean-room from the public RTF 1.9.1 / HWP 5.0 / KS X 6101 descriptions; no third-party code added). The click-to-type editor
(doc-implicit.mjs) will be wired to these by a later step.

## Common API (every format module)

| export | meaning |
|---|---|
| `load(fileOrBytes, {signal}) -> model` | Blob/File/ArrayBuffer/Uint8Array. Throws an error with `.code` (`'too-big'`, `'format'`, `'protected'`, `'corrupt'`) and a friendly one-line English `.message`. Reuses the app's own parsers. |
| `paragraphs(model) -> [{id, text}]` | editable paragraphs in document order (table cells included) |
| `applyEdits(model, edits) -> count` | `edits` = `{id, text}` (replace whole paragraph, keeps the first run's formatting) or `{id, offset, remove?, insert?}` (UTF-16 offsets in the paragraph text). Unknown id / bad range throws. |
| `save(model, opts) -> Promise<Blob>` / `saveChunks(model) -> async iterator` | writes the new file; `saveChunks` yields strings / Uint8Array |
| `limits` | max size for edit mode. Above it `load()` throws `code:'too-big'` with `tooBigNote` and the file stays view-only (the viewer is not affected) |
| `outputExt`, `outputMime` | `rtf`/`application/rtf`; `hwpx`/`application/hwp+zip` |
| `note` | the one-line "what will change" text to show before saving |

Paragraph ids: RTF `p<N>` (N counts every paragraph in order, table cells included). HWP and HWPX `<section>:<n>`
(identical to the existing HWPX editor's `partIndex:paragraphNumber`), so ids stay valid after a `.hwp` was saved as `.hwpx`.

## rtf/rtf-rebuild.mjs  (rtf -> rtf)
Model from `rtf/rtf-parser.mjs` (windowed read, 320 KB blocks). Output is 7-bit ASCII: all non-ASCII as `\uN?` (UTF-16 units, so
emoji and Korean are safe, no code-page dependence, CP949 input is decoded by the parser). Written: page size/margins, font table
(Hangul fonts get `\fcharset129`), colour table, paragraphs (alignment, indents, spacing, line spacing), runs (bold, italic,
underline, strike, super/sub, caps/small caps, size, font, colour, highlight), hyperlinks, tables (cell widths, borders, shading,
vertical align), page breaks, pictures (png, jpeg, emf, wmf). `limits`: 8 MB file, 400k runs, 200k paragraphs.
Lost: style sheet (formatting is written directly), list definitions (list labels become literal text), headers/footers,
footnotes, fields other than hyperlinks, OLE objects, drawing shapes, DIB pictures, merged-cell spans (merged cells become one
wide cell), `\info` except title.

## hwp/hwp-rebuild.mjs  (hwp 5.x binary -> hwpx)
Reader `hwp/hwp-reader.mjs` (own, uses the bounded CFB reader `office-region/cfb-range.mjs`): DocInfo fonts / character shapes /
paragraph shapes / embedded pictures, BodyText sections: paragraphs, runs by character-shape ranges, tables (cells, spans,
sizes), pictures (png/jpg/gif/bmp), page size and margins. Writer `hwp/hwpx-writer.mjs`: new KS X 6101 package (mimetype stored
first, version.xml, container, content.hpf, header.xml, section files, BinData, settings, PrvText) with its own ZIP writer.
Refused (friendly, view-only): password protected, DRM, distribution documents, files over `limits.maxBytes` (6 MB),
decompressed streams over 48 MB, over 150k paragraphs.
Lost: named styles (flattened into direct formatting), per-cell border/fill (tables get thin solid borders), headers/footers,
footnotes/endnotes, drawing shapes, text boxes, equations, OLE, fields, page numbers, change tracking, scripts, memos,
multi-column layout, saved line layout (the viewer / Hancom re-flow the text).

## hwp/hwpx-rebuild.mjs  (hwpx -> hwpx)
Uses the SAME scan / patch code and the same ZIP writer as `doc-edit.mjs` (same ids, same refusal of tab/line-break edits, same
locked paragraphs), so behaviour is identical; save writes a new zip (fresh local headers and central directory) and copies every
untouched part as compressed bytes. Nothing is lost. `limits`: 24 MB per part, 64 MB total.
`unsafeEdits(model)` lists edits the XML patcher cannot apply (they touch tabs/line breaks).

## Memory
Edit mode holds the document model in RAM (proportional to the edited document, capped by `limits`). Opening and viewing huge
files is unchanged (the viewers never call these modules). Measurements: see tests/ and the final report.

## Tests
`node tests/rtf-test.mjs`, `OUT=<dir> node tests/hwp-test.mjs` (authors `sample.hwp` with tests/make-hwp.mjs, converts,
edits, re-reads). Memory: `tests/rtf-mem.mjs`, `tests/hwp-mem.mjs`.

## PDF (pdf -> new PDF) — `pdf/pdf-rebuild.mjs`
`load(fileOrBytes)` (PDF.js, Apache-2.0, already bundled) -> model with text runs (`p<page>r<n>`: text, position, size, font family/bold/italic, colour);
`applyEdits(model, [{id, text}|{id, remove:true}|{page, add:{...}}])`; `await save(model, {cjkFont?, rasterize?})` -> `{blob, warnings, stats}` (new PDF from our own
writer; vector/images re-emitted, text re-typeset with standard-14 fonts or an embedded CID subset of a user-provided Korean/CJK font); `limits` (25 MiB / 100 pages,
above = view-only with a friendly note), `outputExt='pdf'`, `outputMime='application/pdf'`, `describeChange(model)` for the one-line note. Details, losses and measurements:
`pdf/README-PDF.md`. Tests: `node pdf/tests/run-tests.mjs`.

## Legacy Word / PowerPoint (doc -> docx, ppt -> pptx) — `doc/doc-rebuild.mjs`, `ppt/ppt-rebuild.mjs`
Same common API as above (`load`, `paragraphs`, `applyEdits`, `save`/`saveChunks`, `limits`, `note`, `tooBigNote`, `outputExt`, `outputMime`,
plus `inputExts` and `canEdit(fileOrSize) -> {ok, reason}`). Errors are `RebuildError` with `.code` `too-big | format | protected | corrupt`
(`id | range` from `applyEdits`) and a friendly one-line message; `friendlyError(e)` gives that line for any error.
Output: `.docx` / `.pptx` written from scratch (own OOXML writer + own streaming ZIP writer `common/zip-writer.mjs`, DEFLATE through the browser's
`CompressionStream`, STORE fallback). Inputs: the same extensions the viewer's legacy reader accepts (`doc dot`, `ppt pps`); `wps`/`pot` are not read by the
viewer, so they are not claimed. Password-protected files are refused (`protected`).
Ids: doc `p<N>` paragraphs (table cells included), runs `p<N>.r<M>`; ppt `s<slide>.sh<shape>.p<N>`, runs `….r<M>`. A run id as `id` edits just that run.

**doc** reuses the viewer's `cfb-range` (container), `legacy-doc-style` (CHPX/PAPX sprm decoding), `legacy-doc-inheritance` (style sheet),
`legacy-doc-resources` (sections, inline PNG/JPEG), `legacy-doc-dom` (paragraph/table block builder). New: FIB/CLX piece table walk, field handling
(hyperlink targets kept), list detection (`doc-lists.mjs`: own PAPX walk + PlfLst/PlfLfo -> bullet / decimal), model, writer. Written: page size/margins/
orientation/columns per section, paragraphs (alignment, indents, spacing, line spacing, keep-with-next, page break before, heading level), runs (font, east-Asian font,
size, bold, italic, underline, strike, super/sub, colour, hyperlink), tables (grid widths, thin borders), inline pictures (png/jpeg), page breaks, bullet/numbered lists.
`limits`: 24 MB file, 16 M characters, 48 MB pictures.
Lost: headers/footers, footnotes/endnotes, comments, text boxes and floating drawings, WordArt, equations, OLE objects, EMF/WMF/DIB pictures, number styles other than
plain `1.` (all become decimal), list level formats/restarts, tracked changes, form fields, macros, document properties, TDefTable cell margins/shading/borders/merged cells,
named styles are flattened into direct formatting (only Heading 1-9 / Title are kept as styles), piece-level PRM overrides, only the main story is read.

**ppt** reuses `cfb-range`. New (no viewer code did this): persist-directory chain (incremental saves), record walker, OfficeArt (Escher) shape tree with group transforms,
Opt properties (fill, line, picture, rotation, flip, anchor, wrap, round-rect radius), BSE picture store -> `Pictures` stream (png, jpeg, bmp from DIB, emf/wmf inflated), text atoms
(UTF-16 / ANSI, OutlineTextRef placeholders), StyleTextProp (bold/italic/underline/size/colour/font/script, alignment, bullets, margins), scheme colours, slide background (slide, else master).
Written: one blank master/layout/theme, slides with positioned shapes in the original geometry, preset autoshapes, lines, pictures, text with run formatting and bullets.
`limits`: 48 MB file, 500 slides, 2000 shapes/slide, 64 MB pictures.
Lost: slide master/layout shapes and master text styles (default sizes/bullets for placeholders are guessed: title 44 pt, body 32 pt minus 4 pt per level, bullets on body text),
placeholders without an anchor get a default box (flagged `defaultedBox`), notes, handouts, animations, transitions, hyperlinks, tables, charts, SmartArt, embedded OLE, WordArt,
gradient/pattern/picture fills, shadows, connectors become plain lines, freeform paths, text autofit, tabs, line/paragraph spacing other than percent line spacing, sections, comments, media.

Tests: `node tests/rebuild-doc-ppt.test.mjs` (fixtures in `tests/fixtures`, authored from hand-written HTML / flat-ODP with LibreOffice; also runs the viewer's own
`word-region` / `slide-package` readers on the output, plus 250 randomly corrupted files). Memory: edit mode holds source streams + model in RAM
(measured about 7 MB of process RSS per MB of source file on top of the runtime; 20 MB .doc -> about 0.4 GB peak, 42 MB .ppt -> about 0.4 GB peak, see final report); output is streamed.

## Pictures added by the user (all rebuild formats + the text family)
`save(model, {pictures})` / `saveChunks(model, {pictures})` on `rtf`, `hwp` (-> hwpx), `doc` (-> docx), `ppt` (-> pptx) write pictures the user dragged in
(PNG / JPEG bytes as given, never re-encoded). The shared shape (`Picture`, `normalizePictures`) is in `common/pictures.mjs`; the model is not changed by a save.
Apply text edits first, then pass the pictures. `at = {kind:'flow', para, after, page?, x?, y?}` (`para` = the module's own paragraph id) or `{kind:'page', page, x, y}` (slides).
- rtf: `{\pict\pngblip|\jpegblip \picw \pich \picwgoal \pichgoal hex}` in its own paragraph before / after `para` (always inline; RTF has no page anchor).
- hwp -> hwpx: with page/x/y a floating `hp:pic` in a run of the anchor paragraph (treatAsChar=0, PAPER/PAPER, offsets pt*100 HWPUNIT, IN_FRONT_OF_TEXT); otherwise inline in a new paragraph. Not available for binary "Save as HWP".
- doc -> docx: with page/x/y a floating `wp:anchor` (relativeFrom=page, wrapNone, in front of text) in the anchor paragraph; otherwise inline in a new paragraph.
- ppt -> pptx: a picture shape on slide `page` at x/y (pt), on top.
- `text/text-pictures.mjs` `saveTextWithPictures(kind, text, pictures, {name, encoding, bom})` for html / md / txt (-> docx) / tex (-> zip); the `para` ids (`line:<n>`, `line:<n>:<col>`, `byte:<b>`) are documented at its top.
Tests: `tests/test-rebuild-pictures.mjs`, `tests/test-text-pictures.mjs`.
