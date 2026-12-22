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

## Open exceptions

| # | Where (file) | Cause | Behaviour today | Fixable? | Effort |
|---|---|---|---|---|---|
| 1 | `visual-viewers/password/gate.mjs` (`SIZE_LIMIT = 1 << 30`) password-protected documents | Decryption and the document reader take the whole file as bytes | Above 1 GiB: friendly "too large to unlock in the browser" note; below it the whole file is in memory (several copies at peak) | Partly: block ciphers (AES-CBC/CTR, RC4, ODF/OOXML segment ciphers) can be decrypted as a stream to an OPFS file and then opened by the normal segmented viewers. Agile OOXML and legacy BIFF/DOC RC4 need per-block keys, still streamable. | L |
| 2 | `visual-viewers/password/gate.mjs`, `archive/common.mjs` (`MAX_UNPACKED` 512 MiB) encrypted RAR / 7z | Whole archive is unpacked into memory (solid archives, wasm unpacker) | Above 512 MiB unpacked: friendly note. Peak is 4-6x the unpacked size (compressed + unpacked + copies) | Partly: needs a streaming unpacker that writes members to OPFS; solid 7z/RAR still must decode sequentially | L |
| 3 | `visual-viewers/password/pdf-encrypt.mjs` (`LIMIT = 256 MB`) saving a PDF with a password | The PDF writer rebuilds the file in memory | Above 256 MB the "Protect with a password" save refuses politely; the PDF itself still opens and views | Yes in principle (stream the object table, encrypt object by object into a file handle) | M-L |
| 4 | `visual-viewers/office-region/rhwp-body-worker.mjs` (`MAXFILE` 8 MiB) HWP "document view" (rhwp renderer) | rhwp needs the whole file in the wasm heap | Above 8 MiB the page-faithful view is skipped; the text region viewer (`hwp-region.mjs`) still opens it segmented | By design (fallback exists) | - |
| 5 | `visual-viewers/office-wasm.mjs` LibreOffice fallback (1 GiB wasm heap) | Fixed wasm heap | Over-budget documents show a friendly "ran out of memory" note; docx/xlsx/pptx/odf normally open through the region viewers instead | By design (last-resort path) | - |
| 6 | `visual-viewers/doc-edit*.mjs`, `rebuild/*` (Word 24 MB, PPT 48 MB, PDF 25 MB / 100 pages, `hwp-reader` limits) editing | The editors rebuild a whole object model | Above the limit: "too large to edit here, but you can still read it" (read-only) | By design (rule 2: a feature that cannot scale carries a limit) | - |
| 7 | `visual-viewers/ebook/zip-reader.mjs` `MAX_MEMBER` 256 MiB, epub images 40 MB, CSS 8 MB, XHTML/OPF 32 MB | Small supporting members are inflated whole | A single picture over 40 MB is skipped (text still shows); a book image/font over 64 MB or a stylesheet over 8 MB is dropped | Low value: such members do not occur in real books. A picture could be shown from the disk source of `member-source.mjs` | S |
| 8 | `visual-viewers/ebook/comic.mjs` / `archive.mjs` pages | One page (a picture) is inflated whole; `blob()` cap 200 MiB, `bytes()` 8 MiB | A comic page over the cap shows the friendly "too large" note; the other pages work | Low value (a page is a picture) | S |
| 9 | `visual-viewers/ebook/mobi.mjs` | Record list kept in memory (`MAX_RECORDS` 200000, a few bytes each) | Books with more records than that report "looks damaged" | No real-world case; raise if one appears | S |
| 9b | `visual-viewers/ebook/djvu-doc.mjs` (`MAX_FORM` 256 MiB per page, JB2 page 64 MP, directory 2 000 000 pages); `djvu.mjs` pages over 16 MP are averaged down | One page (not the file) is read and decoded whole; the file itself is only sliced (tested with a 3 GB sparse book) | A single DjVu page over 256 MiB or 64 MP reports a friendly "too large" note | No real-world case: scanned pages are a few hundred KB | S |
| 10 | `visual-viewers/tex/tex-worker.mjs` (`MAX_BYTES` 64 MiB), `tex-build.mjs` | The TeX engine needs the source and its aux files in its virtual disk | Over 64 MiB: "too large to build", source shown as text instead (segmented) | By design | - |
| 11 | `visual-viewers/cad-assets/exchange-worker.js` (`legacyBudget`, 48-256 MiB by device memory) STEP/IGES/BREP via stock OCCT | The kernel needs the whole input and the B-rep in memory | Over budget: friendly error, other CAD formats stay paged | Hard (needs a streaming B-rep reader) | L |
| 12 | `visual-viewers/cad-viewer-dev2.js` G-code without drawable moves over 64 MiB | Falls back to "show as text" which is only done below 64 MiB | Friendly note | Yes: route to the segmented text viewer | S |
| 13 | `visual-viewers/exe/exe-java.mjs` class files over 256 MB | Class parser is whole-file | Contents not parsed; bytes still readable in hex | No real-world case | - |
| 14 | `visual-viewers/raster-jpeg.js` progressive JPEG over 384 MiB when temp disk is refused | Progressive JPEG needs all coefficients | Friendly "needs temporary disk storage" note (the normal path uses OPFS) | Needs OPFS; none without it | - |
| 15 | `visual-viewers/raster-webp.js` huge animated WebP | Frames are decoded for playback | First frame shown with a note | Yes, windowed frame decode | M |
| 16 | `visual-viewers/ocr/ocr-pdf-write.mjs` (`SAVE_LIMIT_BYTES`) adding recognised text to a scanned PDF | Incremental save is built in memory | Text is still shown; saving into the file refuses above the limit | Same fix as #3 | M |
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
