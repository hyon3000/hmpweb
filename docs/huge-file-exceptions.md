# Huge-file exceptions

The axiom (CONTRIBUTING.md rules 1 and 2): every supported extension's huge file opens, segmented, with O(1) memory
(peak included), in any browser. This page lists the places where that is **not** true today, found by grepping the
code for size caps, "too large" messages, "unzip first" notes, whole-file reads, Blob joins and "in memory".
It is a working list, not a promise that nothing else exists: when you find a new exception, add it here.

Status words: **fixed** (was an exception, now removed), **open** (still an exception), **by design** (a feature that
needs the whole file and refuses politely above a limit; the plain viewer still opens the file).
Effort: S = hours, M = days, L = weeks.

## Fixed in this change (e-books)

| Where | Was | Now |
|---|---|---|
| `visual-viewers/ebook/fb2.mjs` `.fb2.zip` with an FB2 over 64 MB | "Please unpack the ZIP first" | The member is stream-inflated (`DecompressionStream`) into an OPFS temp file in small chunks and then opened exactly like a plain `.fb2` (4 MiB scan windows). Without OPFS or free space it is read through a forward-only cursor (8 MiB tail, still O(1) memory). Temp file is removed on close; files left by a crashed tab are swept after 6 h. Code: `ebook/member-source.mjs`. |
| `fb2.mjs` UTF-16 FB2 over 64 MB | "only supported for books under 64 MB" | Re-encoded to UTF-8 as a stream into the same temp file (needs OPFS; otherwise the friendly note stays). |
| `fb2.mjs` FB2 section over 48 MB | only its first 16 MB shown, rest lost | Any section over 4 MB is shown in 1 MB windows ("Title (part 3 of 40)"), cut at paragraph ends, all reachable from the table of contents. |
| `epub.mjs` EPUB chapter over 24 MB | only its first 12 MB shown | Any chapter over 4 MB is shown in 1 MB windows read through the same random-access source. |

Limits that remain in these paths: a link to an `#anchor` that lives in a later window of a split section opens the
first window; the first picture of a deflated 1 GB FB2 appears after the member has been inflated to disk (about 15 s
for 1.2 GB measured; the ZIP format does not allow random access into a deflated member); the OPFS temp file needs as
much free disk as the unpacked FB2 (otherwise the slower cursor path is used).

## Fixed: password documents, encrypted archives, packed G-code (disk temp files)

New shared helper `visual-viewers/opfs-temp.mjs` (`tempScope()` -> `sink(expect)` -> `write` / `finish` -> disk-backed `File`, `dispose()` on close; stale files swept after 6 h; no OPFS or no free space -> `sink()` is `null` and the caller keeps its old in-memory path). The crypto is untouched: only where the decrypted bytes go.

| Where | Was | Now |
|---|---|---|
| `visual-viewers/password/gate.mjs`, `ooxml.mjs` (`decryptPackage`) password DOCX/XLSX/PPTX (agile + standard) | The decrypted package was kept as Blob parts in memory; refused above 1 GiB | Decrypted 1 MiB steps are written to an OPFS temp file; the normal region viewers open the File. No size limit while there is free disk (checked before asking). Fallback without OPFS: old memory path, 1 GiB limit. |
| `password/zip.mjs` password ZIP / CBZ (ZipCrypto, WinZip AES) | Each decrypted member held in memory; refused above 1 GiB | A member over 8 MiB is decrypted straight into a temp file; compressed members of the rebuilt zip are slices of it. Limit now the rebuilt ZIP's 4 GiB (the writer has no ZIP64). |
| `password/archive.mjs` + gate: encrypted RAR / 7z | Refused when the total unpacked size was over 512 MiB | The total cap is gone while OPFS is available: each member is unpacked, written to a temp file and freed, so only the largest member is in memory. See open #2 for what remains. |
| `visual-viewers/cad-viewer-dev2.js` `gcodeAsText`: `.gcode.gz` / UFP package without drawable moves | Over 64 MiB unpacked: "too large to show as text" | Unpacked in chunks to a temp file, opened by the segmented text viewer at any size; temp file removed on close. Without OPFS the 64 MiB note stays (a plain, unpacked G-code always opened at any size). |

Measured with headless Firefox (RSS of the browser's process tree, peak minus idle), `test-huge-spill.py` + ad-hoc runs:

| Case | Size | Before | After |
|---|---|---|---|
| Password ZIP/CBZ (stored member) | 100 MB / 300 MB / 1.2 GB | +191 / +563 MB / refused | +91 / +99 / +329 MB |
| Password DOCX (agile) | 100 MB / 300 MB / 1.2 GB | +269 / +655 MB / refused | +211 / +362 / +343 MB |
| Packed G-code (.gcode.gz, no moves) | 60 MB / 300 MB / 1000 MB unpacked | +57 MB / refused / refused | +80 / +247 / +634 MB |

Part of the "after" figures is the viewers themselves (the text viewer's line index grows with the line count: a plain 300 MB G-code with no packing costs +208 MB), not the temp file.

## Fixed in v246 (December 2026): the remaining open rows

Every row that was still open in the table below was taken on. Numbers are peak minus idle RSS of the browser's process tree
(headless Firefox on a busy machine, roughly +/-100 MB of noise), "before" on the same file with the old code.

| Was row | Where | Now | Measured |
|---|---|---|---|
| 1 | `password/legacy.mjs`, `ppt.mjs`, `hwp-pw.mjs`, `odf.mjs` (+ `spill.mjs`, `deflate-end.mjs`): password DOC/XLS/PPT, HWP 5, ODF/HWPX | The original is copied to an OPFS temp file and the decrypted stream bytes are patched in place in 1 MiB steps (DOC/XLS/PPT); HWP streams are decrypted into their own temp files and the CFB is assembled from Blob slices; ODF members are decrypted in 1 MiB steps and HWPX parts inflated to a second temp file. No size limit while there is free disk (checked first). Crypto code unchanged; output byte-identical to the old path. | Five synthetic 1.1 GB files: +152 to +569 MB (before: refused). 300 MB: before +627 to +2640, after +120 to +677. |
| 2 | `visual-viewers/archive` (`lzma.mjs`, `rar-stream.mjs`, `stream-io.mjs`, `spill.mjs`), `password/archive.mjs`: RAR 3/4/5 and 7z (LZMA/LZMA2, BCJ, Delta, AES) | A member, solid run or 7z folder over 512 MiB unpacked is decoded as a stream through a dictionary-sized sliding window; every member of the run is written to an OPFS temp file during that one decode and opens as a disk-backed File (removed on close). Comic books (CBR/CB7) use the same path. | 1200 MiB 7z solid run: +108 MB (before: refused). Encrypted 600 MiB 7z: +281 MB (before: refused). |
| 3 | `password/pdf-encrypt.mjs` with `rebuild/pdf/pdf-lazy.mjs`: saving a PDF with a password | The original is read object by object through random-access slices (4 MiB read-ahead windows for small objects); strings and streams are encrypted piece by piece and, above 256 MB, written to a disk temp file that comes back as a disk-backed File. Small files: byte-identical output, same speed. | 1 GB: +143 to +168 MiB in node, +345 and +581 MiB in two Firefox runs (before: refused). |
| 16 | `ocr/ocr-pdf-write.mjs`: recognised text written into a scanned PDF | Incremental update read through the same random-access reader; the result is `Blob([original File, appended bytes])`, so the original stays on disk. No size limit. | 1 GB: +9 MiB in Firefox (before: refused). |
| 7 | `ebook/epub.mjs`, `ebook/member-source.mjs`: EPUB pictures, fonts, covers | Any image or font over 16 MiB, and a cover over 20 MB, is served from a disk file (a slice of the book when stored, an OPFS temp file when deflated); the last 8 stay on disk until the book closes. | 120 MB deflated picture: +235 to +262 MB, shown (before: skipped). |
| 8 | `ebook/archive.mjs`, `ebook/comic.mjs`: comic pages | ZIP pages over 16 MiB are served from disk (`diskBlob`), so the 200 MiB cap is gone; RAR/7z pages in a run over 512 MiB come from the streaming archive reader (row 2) as disk files, with "Unpacking this big comic… N%" while the run is unpacked; other RAR/7z pages over 16 MiB are moved to an OPFS temp file right after unpacking; TAR pages were already slices. | 250 MB CBZ page: +345 to +388 MB, shown (before: "too large"). CB7 with a 650 MiB solid run: +19 MiB, every page shown (before: refused). |
| 9 | `ebook/mobi.mjs` | The PalmDB record count is 16-bit (at most 65535), so the old 200000 cap could never trigger; the record table is now a Float64Array. A 65000-record book is tested. | - |
| 9b | `ebook/djvu-doc.mjs`, `djvu-jb2.mjs`, `djvu.mjs` | Only the INFO, Djbz, INCL and Sjbz chunks of a page are read, so photo layers no longer count toward a cap; a page over 64 MP is decoded straight into reduced cells (about 16 MP) and shown with a note. | 200 MP page: +125 to +132 MB, shown (before: error note). |
| 13 | `exe/exe-java.mjs` | Class files of any size are parsed with windowed reads; offsets are Float64, so files over 4 GiB work. | - |
| 15 | `raster-webp-anim.js`, `raster-webp-frame-worker.js` (with `raster-webp-ll.js` / `raster-webp-vp8.js` row decoders) | A huge animated WebP file already played. A canvas over 64 MP now plays at reduced size: frames over 16 MP are decoded by the row decoders in a worker and averaged down on the fly, so the browser never holds a full-size frame. | 100 MP and 268 MP canvases: +115 to +184 MB, playing (before: first frame only, +615 MB). |
| 11 | `cad-assets/exchange-worker.js` + `step-split.mjs`: STEP over the OCCT memory budget | Streaming index pass (entity id -> byte range, in an OPFS temp file above 32 MiB), then per-solid batches: closure of the referenced entities -> small STEP -> stock OCCT -> triangles moved to their assembly placement -> one disk STL; parts keep placement and colour; a fresh kernel after every 24 MiB of small STEP. A single part bigger than the budget is left out with a friendly note. Files under the budget keep the normal path. Over the paged viewer's 100,000-primitive detail budget the shown sample is spread evenly over the screen (`cad-visibility.mjs`) and sub-pixel triangles are drawn as 2 px dots (`cad-depth.js`), so the fitted overview shows the whole model; zooming in shows the parts. Models under the budget draw exactly as before. | 50 MB / 400 MB / 1.2 GB synthetic assemblies (6,144 / 46,592 / 135,680 parts): +1,076 / +1,078 / +1,233 MB; Open CASCADE alone takes a fixed 250-450 MB (before: refused). |

What these rows still leave (each with a friendly message, never a raw error):
- Without OPFS or free disk, rows 1, 2 and 3 keep their old memory paths and limits (1 GiB, 0.5 GiB for HWP; 512 MiB unpacked; 256 MB).
- Row 1: a rebuilt ODF/HWPX zip is capped at 4 GiB (no ZIP64 writer); a big plain HWP stream split into more than 65,536 runs falls back to the in-memory read (512 MB). Row 2: the password ZIP rebuild has the same cap; a dictionary over 1 GiB is refused; runs of 300-512 MiB still take the in-memory path; 7z Deflate, BCJ2, PPMd and BZip2 folders are not streamed. Row 3: output stays under about 10 GB (classic xref offsets). Row 16: a password-protected scanned PDF is still refused with a friendly message.
- Row 7: stylesheets over 8 MB are still dropped (they are sanitised and inlined as text); XHTML/OPF 32 MB unchanged; without OPFS the old picture limits stay (40 MB skipped, 64 MB cap).
- Row 9b: one JB2 stream over 256 MiB, or one JB2 symbol or region over 16 MP, still reports "too large".
- Row 11: IGES and BREP over the budget keep the friendly "too big" message (an IGES part would need its entries renumbered); the model appears when all parts are done; memory grows by a few hundred bytes per part; the overview of a model made of millions of tiny parts is a field of dots, not a filled picture.
- Row 15: if the worker path cannot decode frame 0, the first frame is shown through the old full-size browser decode.

## Open exceptions (all by design now)

The rows below need the whole input by the nature of the feature and refuse politely above a limit; the plain viewer still opens the file.

| # | Where (file) | Cause | Behaviour today | Fixable? | Effort |
|---|---|---|---|---|---|
| 4 | `visual-viewers/office-region/rhwp-body-worker.mjs` (`MAXFILE` 8 MiB) HWP "document view" (rhwp renderer) | rhwp needs the whole file in the wasm heap | Above 8 MiB the page-faithful view is skipped; the text region viewer (`hwp-region.mjs`) still opens it segmented | By design (fallback exists) | - |
| 5 | `visual-viewers/office-wasm.mjs` LibreOffice fallback (1 GiB wasm heap) | Fixed wasm heap | Over-budget documents show a friendly "ran out of memory" note; docx/xlsx/pptx/odf normally open through the region viewers instead | By design (last-resort path) | - |
| 6 | `visual-viewers/doc-edit*.mjs`, `rebuild/*` (Word 24 MB, PPT 48 MB, PDF 25 MB / 100 pages, `hwp-reader` limits) editing | The editors rebuild a whole object model | Above the limit: "too large to edit here, but you can still read it" (read-only) | By design (rule 2: a feature that cannot scale carries a limit) | - |
| 10 | `visual-viewers/tex/tex-worker.mjs` (`MAX_BYTES` 64 MiB), `tex-build.mjs` | The TeX engine needs the source and its aux files in its virtual disk | Over 64 MiB: "too large to build", source shown as text instead (segmented) | By design | - |
| 14 | `visual-viewers/raster-jpeg.js` progressive JPEG over 384 MiB when temp disk is refused | Progressive JPEG needs all coefficients | Friendly "needs temporary disk storage" note (the normal path uses OPFS) | Needs OPFS; none without it | - |
| 17 | `visual-viewers/notepad/notepad-ui.mjs` (`MAX_DRAFT`) draft backup | Backup is a string in storage | Above the limit the unsaved-changes backup is switched off with a "save soon" note | By design | - |
| 18 | `hmp-rec-common.js` recorder `MEM_WARN` | When OPFS is missing the recording is kept in memory | Warns and asks the user to stop soon | By design (no OPFS) | - |

## The "open and close 20 times" e-book test

Reported earlier: about 189 MB of RSS growth after opening and closing e-books 20 times.

Reproduced with `test-ebook.py`'s loop and with a longer one (8 x 20 opens, counting `URL.createObjectURL` / `revokeObjectURL`
and live iframes): **no leak in the e-book code was found.** Every created blob URL is revoked (counts equal after every
round, for EPUB, FB2.ZIP, MOBI and CBZ), no iframe or listener survives a close, and RSS moves up and down by about
+/-100 MB between rounds without a trend (Firefox garbage-collects late; a single before/after pair is dominated by that
noise, which is probably what the 189 MB figure was). What *does* grow by 4 DOM nodes per open is the app's
**playlist window** (every opened file is listed there, with its remove button); that is not the e-book viewer and is
left alone. See the numbers in the pull request / test output.

## Found while testing (not changed, outside this task's area)

`index_dev.html` registers every `HMP_CODE_EXT` extension, including `gcode`, `nc`, `g`, ..., on the code viewer, and the page routes a `.gcode.gz` name to the same entry. A packed `.gcode.gz` opened from the page therefore shows the compressed bytes as text instead of reaching the CAD viewer's unpack path fixed above (the CAD mount is still used for G-code inside a 3MF/UFP and for the `stl`/`dxf` registry entries). `test-huge-spill.py` calls that CAD mount directly. Decision for the owner of `index_dev.html`/the code viewer: let the code viewer unpack `.gz` through the same temp-file helper.
