# PDF rebuild-on-save (`visual-viewers/rebuild/pdf/`)

Reads a PDF with the app's bundled **PDF.js 6.5.438 (Apache-2.0, already recorded in `THIRD_PARTY_NOTICES.md`)**, exposes the text as an
editable model, and on save writes a **brand-new PDF from scratch** with our own writer (`pdf-writer.mjs`: objects, xref table, trailer,
Flate/DCT streams). The original file's bytes are never copied or patched. No new third-party code was added.

## API (all in `pdf-rebuild.mjs`, ES module, static, no build step)
| Export | Meaning |
|---|---|
| `load(fileOrBytes, {limits?, pdfjs?, docParams?})` | -> model. Above the limits nothing is read: `model.editable=false`, `model.note` = friendly line. |
| `applyEdits(model, edits)` | `[{id:'p3r12', text:'new'}]`, `[{id, remove:true}]`, `[{page:2, add:{x,y,size,text,color?,bold?,italic?,family?}}]` -> `{applied, missing}`. Run id = page number + run index in content order. |
| `save(model, {mode, cjkFont, faceIndex, fontProvider, rasterize, onProgress, compress})` | -> `{blob, warnings[], stats}`. `blob` is a new `application/pdf`. |
| `limits`, `outputExt='pdf'`, `outputMime='application/pdf'` | Edit limits (see below). |
| `describeChange(model)` | One friendly line: "Saving rebuilds this PDF from scratch: pictures, shapes and text positions are kept, but fonts may change, and links, bookmarks and form fields are not kept." (or the view-only note). |
| `findSystemFont(families?)` | Browser: reads an installed font (Local Font Access, user permission) for Korean/CJK. Returns bytes or null. |
| `browserRasterizer()` | Browser: page -> JPEG background for raster mode. |
| `model.needsFont` | true when some text needs a non-Latin font: ask the user for a font (file picker or `findSystemFont`) and pass it as `cjkFont`. |
| `model.close()` | Releases PDF.js. |

Model: `model.pages[i] = {number, view, rotate, runs[], unsupported{}, hasImages}`; run = `{id, str, orig, tf[6], x, y, size, width, family(sans|serif|mono), bold, italic, psName, color '#rrggbb', ord, invisible, edited}`.
Runs come from PDF.js `getTextContent` (one run per text line piece) and get their colour/order from the PDF.js operator list.

## How a page is rebuilt
* **Vector mode (default, best fidelity for normal documents).** The PDF.js operator list is re-emitted: paths (move/line/curve/quad, close,
  fill/stroke/even-odd/clip), colours, line width/cap/join/dash, alpha (`ca`/`CA`) and blend mode via ExtGState, form-XObject matrices and clips,
  images (RGB/gray/RGBA -> Flate Image XObject, alpha -> SMask; photos are re-encoded as JPEG in the browser). **All text is re-typeset from
  the model** at its original position/size/colour, in the right z-order (emitted where the original text was drawn). Latin text uses the
  standard-14 fonts (Helvetica/Times/Courier x bold/italic chosen from the original font name/flags) with `Tz` scaling so a line keeps
  its original width. Anything else (Korean, CJK, Cyrillic, Greek extended...) uses an **embedded CID font subset built by our own code**.
* **Raster mode** (`mode:'raster'`, or `auto` when a page uses effects vector mode cannot re-emit: shading/pattern fills, soft masks).
  The page is rendered to a JPEG background; the original words stay as invisible text (searchable); edited words get a cover rectangle
  and new visible text. Needs a browser (`browserRasterizer`); in Node it falls back to vector with a warning.

## Fonts for non-Latin text (documented, no licence claims)
* Nothing is bundled for Korean/CJK (the only bundled TTFs are Liberation Sans, see notices). The user provides one: the browser's installed font via
  `findSystemFont()` / a file picker / any `ArrayBuffer`. `.ttf`, `.otf` (CFF) and `.ttc` (`faceIndex`) are supported.
* Our subsetter (`sfnt-subset.mjs`, written from the OpenType/TrueType/CFF/PDF specs) keeps glyph numbering and empties unused glyphs
  (TrueType: `glyf` rewritten with composites followed; CFF: unused CharStrings replaced by `endchar`, layout preserved so padding compresses away).
  Output is a Type0/Identity-H font with `W` widths and a `ToUnicode` CMap, so text stays searchable/copyable.
* Fonts whose OS/2 `fsType` forbids embedding (bit 1) are refused with a friendly message; "preview/edit only" fonts produce a warning.
* Subset size: TrueType is tiny; a CFF CJK font keeps its subroutines, about 1.1 MB per file (Noto Sans CJK, measured).
* Glyphs missing from the chosen font are replaced by `?` and counted in `warnings` (e.g. a few maths symbols in Korean papers).
* Standard-14 fonts are referenced, not embedded (any PDF reader supplies them). The widths used for fitting (Helvetica, Times and Courier, all bold/italic variants) are PDF.js's standard-font width tables (Apache-2.0), copied as numbers into `std-metrics.mjs` by `tools/gen-std-metrics.mjs`, which reads the bundled `vendor/pdfjs/build/pdf.worker.mjs` (rerun it after a PDF.js upgrade; it stops if the layout changed). Symbol and ZapfDingbats are not used. Fitting is clamped to 40-200 % `Tz`.

## Limits (big PDFs)
Editing: file <= **25 MiB** and <= **100 pages** and <= 200 000 text runs; images above 16 Mpx are decimated. Above that, `load()` returns
`editable:false` with "This PDF is too large to edit here (limit: 25 MB and 100 pages), but you can still read it..." and the normal viewer keeps working
(the size check happens before reading a single byte; for page count only PDF.js's page tree is read). The writer streams: finished objects
fold into Blobs every 4 MiB, so output is never one big JS buffer.

## Honest fidelity losses
Fonts are replaced (standard-14 or the chosen CJK font; original glyph shapes are not kept in vector mode; raster mode keeps them as picture).
Not kept: links/annotations, form fields, bookmarks/outlines, tagged structure, metadata beyond Title, embedded files, JavaScript, optional-content layers
(all shown), colour profiles (everything becomes DeviceRGB/Gray), transparency groups/soft masks, shading and tiling patterns (vector mode drops them and warns;
raster mode keeps them), stencil image masks (dropped; a solid mask becomes a fill), overprint, text clipping modes. Text drawn inside Type3 glyph procedures
becomes ordinary text. Kerning inside a line is replaced by uniform scaling. Vertical writing is not special-cased. Encrypted PDFs that PDF.js cannot open stay view-only.
No hyphenation/reflow: editing text does not move neighbouring lines (a longer line simply grows to the right).

## Memory (measured, Node 24, `/usr/bin/time %M`, taskset 3 cores)
Not O(1) in editing mode, by design: the model and PDF.js hold the document, which is why editing is capped (the viewer itself is untouched).
| input | pages | peak RSS |
|---|---|---|
| synthetic text+image sample | 25 / 100 / 400 / 1600 | 117 / 157 / 279 / 484 MB (slope ~0.23 MB per page; 1600 pages is far above the cap) |
| IEEE paper, text+vectors | 13 | 146 MB |
| paper with 172 JPEG2000 pictures (5.7 MB) | 15 | 702 MB (image decode dominates) |
| 14.9 MB figure-heavy paper | 21 | 658 MB |
Writer buffering peak: 0.1-6 MB per save (4 MiB flush). `load({size:3e9})` returns view-only immediately (no read).

## Tests
Overlay edits (a run whose show operator cannot be identified): the old words are removed from the page when whole operators lie inside the run, and the box under them is covered by a REPLAY of the page's own graphics (text left out) clipped to the box, so coloured cells, gradients, patterns and pictures stay as they were (never a white box). `node tests/cover-bg-test.mjs` (poppler; 111 checks).
`node tests/run-tests.mjs` (17 checks: model, edits, save, re-open in PDF.js, limits, CFF/TTC Korean+Japanese, TrueType Cyrillic/Greek, no-font warning).
`tests/roundtrip.mjs in.pdf out.pdf [--edit] [--font=x.ttc]`, `tests/make-sample.mjs` (authors our own sample PDFs), `tests/browser-test.html` + `browser-server.mjs`
(headless Firefox run of load/save incl. raster mode). Also checked with poppler (`pdftotext`, `pdffonts`, `pdftoppm`) and Ghostscript (no errors).

## Known problems / not done
* Raster mode in headless Firefox 136 rendered Type1-font documents (e.g. NimbusRom/CM Type1 papers) with substituted fonts (CFF/CID and TrueType were correct);
  this is the PDF.js canvas render in that environment, not our code. For that reason `auto` only picks raster for shading/soft-mask pages.
* Not wired into the click-to-type editor (`doc-implicit.mjs`); no UI. Vertical text, annotations, stencil masks, shading re-emission, CFF subroutine pruning are not done.
* Time/memory for images in Node: JPEG-in-PDF cannot be decoded by PDF.js without a canvas, so those pictures are copied only in browsers.

## Original fonts and content kept (pdf-objs.mjs, pdf-hybrid.mjs)
`save()` first reads the ORIGINAL file with our own small reader (`pdf-objs.mjs`: xref tables/streams, object streams, Flate; no decryption, damaged xref is rebuilt by scanning).
For every page it can fully walk, the ORIGINAL content stream is kept and only the show-text operators of edited/removed runs are rewritten; the page's ORIGINAL /Resources graph
(font dictionaries, FontDescriptor, FontFile/2/3, ToUnicode, Encoding/Differences, Widths/W, CIDToGIDMap, images, shadings, patterns ...) is copied object for object with new numbers
(stream bytes untouched, subset prefix names kept). New letters are encoded with the original font when its subset has them (ToUnicode / Encoding inverse, glyph present in glyf/Widths/W);
letters it lacks use the user's font (`cjkFont`) or the built-in NanumGothic subset (SIL OFL 1.1, `assets/fonts/nanum/`, fetched only when needed via `hmpFetchAsset`/`hmpAssetUrl`);
a character no font has is left out (listed in `result.skipped` / a warning), never `?`. `result.notice` is set only when a fallback font was used. `checkFonts(model)` -> `{missing}` tells
the UI beforehand which letters the original fonts lack (ask only when non-empty). Pages that cannot be proven safe (edited text inside a form XObject, operator count/position mismatch, unsupported
stream filters, Type3/non-Identity CMap fonts for edited text) use the old re-typeset path for that page only; reasons are in `stats.log` (and `console.debug` when `globalThis.HMP_PDF_DEBUG`).
Encrypted files never use it. Annotations/links are still not kept. The whole source file is held in memory as before (<= 25 MiB cap); font streams are copied as views, not duplicated.
Tests: `node tests/font-reuse-test.mjs` (poppler + PIL), `node tests/run-tests.mjs`.
