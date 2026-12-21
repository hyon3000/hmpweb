# Text recognition (OCR) for scanned PDFs

What the user sees: a PDF that looks scanned shows a slim bar ("Run text recognition (OCR)?"). On consent the page images are
recognised on the user's device (nothing is uploaded), the text becomes invisible, selectable, searchable text over the scan,
recognised words can be clicked and retyped, and the PDF viewer's save button writes a new copy of the file that contains the text.

## What runs where
| File | Runs in | Job |
|---|---|---|
| `ocr-ui.mjs` | page (lazy, imported by `pdf-viewer-dev2.mjs` after a PDF opens) | consent bar, progress chip, page loop (nearest page first, one page in flight, ~200 dpi, <= 16 MP), save hook, find adapter |
| `ocr-detect.mjs` | page | samples <= 6 pages: no text + a picture >= 60 % of the page (or almost no drawing) = scanned |
| `ocr-engine.mjs` | page | starts the worker, the one place to change the backend preference (`OCR_PREFER_BACKEND`) and download size |
| `ocr-worker.mjs` | Web Worker | downloads/caches models (Cache API `hmp-ocr-v1`), onnxruntime-web (WebGPU, else WASM SIMD+threads), detector, line crops, recogniser |
| `ocr-postprocess.mjs` | worker / node | DB box extraction, tilt fit, CTC decoding, reading order (XY-cut columns), compact page packing |
| `ocr-store.mjs` | page | per-page results in IndexedDB (`hmp-ocr`), key = name + size + hash of first 64 KB; only a 24-page window in RAM |
| `ocr-layer.mjs` | page (inside the viewer frame) | invisible DOM text layer + click-to-edit box; styles via CSSOM (the viewer CSP forbids style markup) |
| `ocr-pdf-write.mjs` | page | incremental-update writer (see below) |
| `tests/` | node / python | `node tests/postprocess.test.mjs`, `node tests/write-test.mjs in.pdf out.pdf`, `scangen.py`; browser test is `../../../test-ocr.py` |

Models and runtime are in `assets/ocr/` (about 41 MB) and are fetched only after consent: `paddle/det.onnx` (PP-OCRv5 mobile detector),
`paddle/rec-korean.onnx` + `dict-korean.txt` (PP-OCRv5 Korean recogniser, also reads English, digits, punctuation), `ort/*` (onnxruntime-web 1.23.2, jsep build).

## Saving
The original bytes are never touched: the output is `[original file][new objects][new xref]` (classic table or xref stream, matching the file).
Each recognised page gets a new content stream (invisible text, render mode 3, one shared non-embedded Type0/Identity-H font with a ToUnicode map)
and a new copy of its page object. An edited line gets a white box and the new words in an embedded NanumGothic subset (SIL OFL), and its old recognised text is dropped.
Limits: files up to 256 MB, not encrypted, not damaged; otherwise the normal copy is saved and a friendly sentence says why.

## Licences
PaddleOCR PP-OCRv5 models: Apache-2.0. onnxruntime-web: MIT. Details, URLs and sha256 are in `THIRD_PARTY_NOTICES.md`; texts in `licenses/`.

## Limits
Printed Korean and English text. Not handled: handwriting, vertical text, pages rotated by more than about 12 degrees (a tilt of a few degrees is fine),
other languages (the Latin-script and other PP-OCRv5 recognisers exist and can be swapped in), tables (cells are read row by row but not kept as a table),
formulas. Lines wider than 3200 px after scaling are compressed. WebGPU is used when the browser offers it; otherwise WASM (about 3 s per A4 page at 200 dpi on 4 threads).

## Swapping a model
Put a PP-OCR ONNX recogniser and its dictionary (one character per line, blank is index 0 and a trailing space is added by the worker) in `assets/ocr/paddle/`,
change `FILES`/`SIZES` at the top of `ocr-worker.mjs` and `OCR_DOWNLOAD_MB` in `ocr-engine.mjs`, bump the cache name `CACHE` so old copies are dropped,
update `THIRD_PARTY_NOTICES.md`, and run `test-ocr.py`.
