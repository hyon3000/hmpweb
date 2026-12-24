# Third-party notices and redistribution notes

Audit date: 2026-12-11. Claims below were checked against files in this repository unless marked **UNVERIFIED**. UNVERIFIED means the claim could not be confirmed from files on disk; the item lists what is needed to confirm it. This is the maintainer's documentation, not a certification and not legal advice.

HMP-owned code is licensed under MIT OR Beerware (see [license](license)), except the FFmpeg glue module `ffmpeg/hmp-ffmpeg-module.js`, which is GPL-2.0-or-later (see the FFmpeg core section). It does not relicense third-party libraries, model weights, sound samples, fonts or other third-party assets; each keeps its own license, listed below. Keep the original copyright and license notices when redistributing HMP Web.

The visual viewers (PDF.js, LibreOffice WASM, CADView, UTIF.js, pako, LibreDWG) are documented in [visual-viewers/THIRD_PARTY_NOTICES.md](visual-viewers/THIRD_PARTY_NOTICES.md). License texts added by this audit are in [licenses/](licenses/): `GPL-2.0.txt`, `Apache-2.0.txt`, `ONNXRuntime-Web-MIT.txt`.

## Summary

> Variant note (checked at HEAD c168c43): `index.html` and `index_dev.html` were byte-identical after the v195 promotion (a third variant, `index_dev2.html`, has since been removed from the repository). Where this notice describes a difference between them, or cites line numbers for `index_dev*.html`, that text describes the older copies and is historical.

| Component | Version | License (SPDX) | Location | Modified by HMP | Status |
|---|---|---|---|---|---|
| ONNX Runtime Web | 1.23.2 | MIT | `ort/` | No (per `ort/README.txt`) | Runtime-loaded; upstream ThirdPartyNotices UNVERIFIED |
| PaddleOCR PP-OCRv5 mobile text detection (`PP-OCRv5_mobile_det`) | PP-OCRv5 | Apache-2.0 | `assets/ocr/paddle/det.onnx` | No (ONNX file as published) | Downloaded 2026-12-21 from https://huggingface.co/PaddlePaddle/PP-OCRv5_mobile_det_onnx (revision e6f4fa85f00e168c862bc462aebca69eef9b3d3d, `inference.onnx`); sha256 `a431985659dc921974177a95adcfbb90fd9e51989a5e04d70d0b75f597b6e61d`; licence from the model card (`license: apache-2.0`), text in `licenses/Apache-2.0.txt`. Loaded only after the user agrees to text recognition. Upstream NOTICE file not found in the repository: UNVERIFIED |
| PaddleOCR PP-OCRv5 Korean/English text recognition (`korean_PP-OCRv5_mobile_rec`) | PP-OCRv5 | Apache-2.0 | `assets/ocr/paddle/rec-korean.onnx`, `assets/ocr/paddle/dict-korean.txt` | Dictionary only re-formatted (one character per line, taken from `inference.yml`) | Downloaded 2026-12-21 from https://huggingface.co/PaddlePaddle/korean_PP-OCRv5_mobile_rec_onnx (revision 5c6f574b8e2230adf4287b33e736d71b9fabd28e); sha256 `92f0b7785e64fc9090106a241cf4c1eb97472824558272751b88a2a4476d3a08` (dict file `a7872c929cd25cf615cdfea08579cf800db1943900fe683468df4dcff6f848bb`); `license: apache-2.0`, text in `licenses/Apache-2.0.txt`. Same lazy loading |
| ONNX Runtime Web (text recognition) | 1.23.2 | MIT | `assets/ocr/ort/` (`ort.all.min.mjs`, `ort-wasm-simd-threaded.jsep.mjs`, `ort-wasm-simd-threaded.jsep.wasm`) | No | From the `onnxruntime-web@1.23.2` npm package `dist/` (https://registry.npmjs.org/onnxruntime-web/-/onnxruntime-web-1.23.2.tgz); sha256 `2478830b...50e11` (.all.min.mjs), `c7b70c80...bfdbe` (jsep.mjs), `ac0d8f1c...d31d` (jsep.wasm; identical to the copy already used by `ort/`); MIT text in `licenses/ONNXRuntime-Web-MIT.txt`. Runs the OCR models with the WebGPU provider first and the WASM provider as fallback |
| ONNX Runtime Web (lyrics) | 1.31.0-dev.20260914-8d85527a0 | MIT | `assets/lyrics/` | No (per notes) | Version of the .mjs/.wasm UNVERIFIED on disk |
| Transformers.js | 4.3.2 | Apache-2.0 | `assets/lyrics/transformers.min.js` | No (per notes) | Verified |
| Dettato models and ONNX export | per Dettato | Apache-2.0 | not in repo tree; `transcriber-taps*.onnx`, `drums.onnx`, `grouper.onnx` are served from hmpweb_storage | `transcriber-taps-gpu.onnx`: yes | Upstream NOTICE UNVERIFIED |
| Whisper large-v3-turbo | per OpenAI | MIT (code); weights license UNVERIFIED | fetched at run time | n/a | Weights not in repo |
| HT-Demucs | htdemucs | MIT | `assets/demucs/` | Yes (fp16 re-export, 21 pieces) | Verified |
| CHiAKi voicebank | v1.8 | CHiAKi terms (not an open-source license); vocoder Apache-2.0 | `assets/chiaki/` | Parts unmodified (per notes) | Terms obligations apply |
| General MIDI SoundFont `assets/gm.sf2` (TimGM6mb, Tim Brechbill) | GPL-2.0 | see `assets/TimGM6mb-LICENSE.txt` | `assets/gm.sf2` | n/a | Fetched at run time by `index.html` and `index_dev.html`; not embedded |
| fast-formula-parser (spreadsheet formulas, one bundled file with its dependencies chevrotain, bessel, jstat, bahttext, regexp-to-ast, SSF) | 1.0.19 | MIT (fast-formula-parser, jstat, bahttext, regexp-to-ast); Apache-2.0 (chevrotain, bessel, SSF) | `visual-viewers/vendor/formula/fast-formula-parser.min.mjs`; licences in `licenses/fast-formula-parser-bundle-MIT.txt` and `licenses/fast-formula-parser-bundle-Apache-2.0.txt` | No (bundled unmodified with esbuild; a few extra functions live in `visual-viewers/sheet-formula.mjs`) | Verified; used only by the spreadsheet viewer |
| Bravura music font (score notation) | 1.482 (name table of the font); Copyright © 2026 Steinberg Media Technologies GmbH (the font's own copyright string; `assets/fonts/Bravura-OFL.txt` carries the older 2015 header of the licence file) | SIL OFL 1.1 (Reserved Font Name "Bravura") | `assets/fonts/Bravura.woff2`, licence `assets/fonts/Bravura-OFL.txt` | UNVERIFIED (not diffed against upstream) | OFL text on disk; see section below |
| NanumGothic Regular + Bold (fallback font for new letters when a PDF's own font lacks them; embedded only as a glyph subset, original name kept) | 3.020 (name table); Copyright (c) 2010 NHN Corporation, Reserved Font Names "Nanum", "NanumGothic" etc. | SIL OFL 1.1 | `assets/fonts/nanum/NanumGothic-Regular.ttf`, `NanumGothic-Bold.ttf`; licence `assets/fonts/nanum/OFL.txt` and `licenses/NanumGothic-OFL-1.1.txt` | No (unmodified files; subsetting at save time only) | Source https://github.com/google/fonts/tree/main/ofl/nanumgothic ; fetched at run time only when needed |
| FFmpeg core (ffmpeg.wasm) | 0.12.10 (FFmpeg 5.1 series) | GPL-2.0-or-later | `ffmpeg/` (core); `ffmpeg/hmp-ffmpeg-module.js` (GPL glue); `hmp-ffmpeg-worker.js` (MIT OR Beerware stub) | Core: No (hashes match README). Glue: HMP-written | GPL module, see below |
| LibreDWG (via libredwg-web) | 0.9.11 (per notes) | GPL-3.0 | `visual-viewers/cad-assets/libredwg/` | Adapter `dwg-to-dxf.js` is HMP code | GPL module, see below |
| libvgcode (PrusaSlicer G-code preview engine), compiled to WebAssembly with Emscripten | 2.9.8 (commit `ca1c257086565d7260d933e7258591ba7bdbf04e`) | AGPL-3.0-or-later (Emscripten glue: MIT/UIUC) | `visual-viewers/gcode-vg/` (`libvgcode/` source, `vg-shim.cpp`, `patches/`, `vg.wasm`, `vg.mjs`, `LICENSE`, `README.md`); built by `build-vgcode-wasm.py` | Yes: 2 patches (OpenGL ES texture-data types; GLAD loader for WebAssembly), `patches/libvgcode-2.9.8-hmp.patch` | AGPL module, see below |
| DjVu ZP-coder state tables (256-entry probability / threshold / next-state constants of the DjVu v3 specification) | per spec | MIT (as published in the `djvu-zp` crate, https://github.com/matyushkin/djvu-rs; the values are format constants of the public DjVu v3 specification) | `visual-viewers/ebook/djvu-zp.mjs` | Re-typed as hex strings; the decoders (ZP, BZZ, JB2) are HMP code written from the specification, with that MIT crate consulted as a cross-check. No djvulibre (GPL) code or tables used | Verified against a real third-party scanned DjVu file during development; not shipped |
| TeX engine module (SwiftLaTeX pdfTeX WASM + TeX Live 2021 subset) | release v20022022 (pdfTeX 1.40.21); TeX Live 2021 | AGPL-3.0 (engine, glue); LPPL, GPL, OFL, GUST Font Licence, others (TeX Live files) | `visual-viewers/vendor/tex-wasm/` (`hmp-tex-engine.mjs` is the MIT OR Beerware adapter); licences in `visual-viewers/vendor/tex-wasm/licenses/` and `licenses/` | Engine files unmodified; glue HMP-written; TeX tree flattened, see SOURCE-OFFER.md | Optional GPL/AGPL module, see below |
| Score converter module (NoteWorthy Composer `.nwctxt`/`.nwc`, MusicXML `.musicxml`/`.xml`/`.mxl` to `.hmpscore`, and export back) | HMP-written, no upstream version | GPL-3.0-or-later (`gpl/`); MIT OR Beerware (`hmp-score-convert.mjs` adapter) | `visual-viewers/vendor/score-convert/` (licence text in its `licenses/GPL-3.0.txt`) | Written fresh from public format documentation and hand-made samples; no third-party converter code | Optional GPL module, see below |
| js-yaml | 4.1.0 (per notes) | MIT | not in repo | n/a | Not referenced by shipped HTML |
| Visual viewers (PDF.js, LibreOffice WASM, CADView, UTIF.js, pako) | see visual-viewers notice | Apache-2.0, MPL-2.0, MIT, ISC, and others | `visual-viewers/` | Yes for PDF.js and LibreOffice WASM | See [visual-viewers notice](visual-viewers/THIRD_PARTY_NOTICES.md) |
| Capstone disassembly engine (executable viewer) | 5.0.6 | BSD-3-Clause (engine); LLVM-derived tables under the University of Illinois/NCSA licence | `visual-viewers/exe/hmp-dis-x86.wasm`, `hmp-dis-risc.wasm` (built from the release source by `visual-viewers/exe/build-exe-wasm.sh`, with HMP's MIT wrapper `hmp-dis.c`); licences in `licenses/Capstone-BSD-3-Clause.txt`, `licenses/Capstone-LLVM-NCSA.txt` | No (unmodified source, built with emsdk; x86 in one module, ARM/AArch64/MIPS/PowerPC/RISC-V in the other) | Verified; loaded only when an executable is opened. Programs are only disassembled as data, never run |
| Test archives for the RAR reader (`visual-viewers/archive/tests/fixtures/`, test data only, never loaded by the app) | n/a | ISC (rarfile test files, Copyright (c) Marko Kreen); BSD-2-Clause (libarchive test files, Copyright (c) the libarchive contributors) | `visual-viewers/archive/tests/fixtures/` | No | Verified; the RAR / 7z readers themselves are HMP-written clean-room code (no unrar or 7-Zip source used) |
| Test files for the .ppt password reader (`visual-viewers/password/tests/fixtures/`, test data only, never loaded by the app) | n/a | MIT (msoffcrypto-tool test inputs); Apache-2.0 (Apache POI test-data/slideshow) | `visual-viewers/password/tests/fixtures/` | No | Verified; see the README in that folder for the exact files |
| PDF.js standard-font width tables (numbers only) | PDF.js 6.5.438 | Apache-2.0 | `visual-viewers/rebuild/pdf/std-metrics.mjs` (generated by `tools/gen-std-metrics.mjs`) | Numbers selected and written as arrays; no code copied | Verified data origin in the bundle; upstream AFM origin UNVERIFIED. See section below |
| rHWP / @rhwp/core | 0.8.7 | MIT | `visual-viewers/vendor/rhwp/` | No (per maintainer; not diffed against upstream tarball) | Optional lazy WASM renderer; no bundled fonts; compiled-in crate license texts UNVERIFIED |

## GPL modules (kept separate from HMP's own code)

Maintainer's position: HMP's MIT OR Beerware code is not a derivative of the GPL components below. Each one is a separate file set in its own folder, is loaded only at run time when its feature is used, and runs in its own dedicated Web Worker. HMP code talks to it through `postMessage` (file bytes in, converted bytes or messages out). GPL code is not merged into HMP's bundle, and HMP code is not linked into the GPL binaries. The verification below shows where this holds and where the integration is closer than a pure message boundary; those points are listed as open questions.

### libvgcode 2.9.8 (AGPL-3.0-or-later): G-code preview engine

- **What:** PrusaSlicer's preview library (https://github.com/prusa3d/PrusaSlicer/tree/version_2.9.8/src/libvgcode, tag `version_2.9.8`, commit `ca1c257086565d7260d933e7258591ba7bdbf04e`, Copyright (c) Prusa Research), compiled to WebAssembly + WebGL2 by Emscripten. It draws the G-code / NC toolpath preview (layers, move range, colours by feature, speed, height, width, fan, temperature, flow, layer time, tool, colour change) and computes the estimated times.
- **Licence:** GNU Affero General Public License v3.0 or later. Text: `visual-viewers/gcode-vg/LICENSE`. The Emscripten runtime glue inside `vg.mjs` is MIT / UIUC (Emscripten contributors).
- **Corresponding source:** this repository, folder `visual-viewers/gcode-vg/`: the vendored library (`libvgcode/`, with our patches applied), HMP's wrapper `vg-shim.cpp`, the diff `patches/libvgcode-2.9.8-hmp.patch`, and the build script `build-vgcode-wasm.py` at the repository root. The viewer shows a "Source and licence" link to `visual-viewers/gcode-vg/README.md`.
- **Modified by HMP:** two patches for the OpenGL ES path (convert `Vec4` data to the `Vec3` the texture helpers take; replace the `dlopen`-based `gladLoaderLoadGLES2()` with `gladLoadGLES2(eglGetProcAddress)`), plus HMP's wrapper code (`vg-shim.cpp`, MIT OR Beerware) that is compiled into the same `.wasm`.
- **Separation:** the module is loaded at run time only for G-code / NC files, only through `visual-viewers/gcode-vg/vg-api.mjs`, and `createGcodeRenderer()` returns `null` (the old renderer is used) when WebGL2 or the build is missing. HMP's own code does not link against libvgcode source; the AGPL obligations (offer the source of the served binary, keep notices) are met by the folder above.

### FFmpeg core 0.12.10 (GPL-2.0-or-later)

- **Files:** `ffmpeg/ffmpeg-core.js` (112,059 bytes), `ffmpeg/ffmpeg-core.wasm` (32,232,419 bytes), `ffmpeg/README.txt`. SHA-256 values in `ffmpeg/README.txt` match the files on disk for `ffmpeg-core.js`; `ffmpeg-core.wasm` is not in this repository tree (removed in 17282ba and served from hmpweb_storage when hosted), so the hash match for the hosted copy is UNVERIFIED: `ffmpeg-core.js` `b266ab5b…a37ac2b21`, `ffmpeg-core.wasm` `9f57947a…a8656d0a6b7b7`. The upstream npm package `@ffmpeg/core@0.12.10` is not on disk, so "unmodified" is UNVERIFIED beyond the hash match.
  - `ffmpeg/hmp-ffmpeg-module.js` (205 lines, 11,277 bytes): HMP's own FFmpeg glue, not part of the upstream core. SPDX header `GPL-2.0-or-later`. It holds the calls to the core API (`createFFmpegCore`, `ff.FS`, `ff.exec`, WORKERFS, ffprobe, decode); `index.html` still contains an older copy of those calls (see Integration below). It is licensed GPL-2.0-or-later by HMP's maintainer. It is JavaScript shipped as-is, so the file itself is its corresponding source.
  - `hmp-ffmpeg-worker.js` (repo root, 5 lines): the worker entry stub. Its only statement is `importScripts('./ffmpeg/hmp-ffmpeg-module.js')`. It is HMP code under MIT OR Beerware, and the stub and the message API (the requests the page sends and the replies it reads) remain MIT OR Beerware.
- **What the binary is (verified from strings):** built with `--enable-gpl` and `--enable-libx264`, `--enable-libx265`, plus `--enable-libmp3lame`, `--enable-libfribidi`, `--enable-libvpx`, `--enable-libtheora`, `--enable-libfreetype`, `--enable-libass`, `--enable-libwebp`, `--enable-libopus`, `--enable-libvorbis`, `--enable-libzimg`, `--enable-zlib`. libavformat is `Lavf59.27.100` (FFmpeg 5.1 series). No `--enable-nonfree` flag was found. The exact FFmpeg tag and the per-library versions are UNVERIFIED on disk.
- **Integration (verified in code):**
  - The core is **not** embedded in any `index*.html`. The `embeddedAssets` map in `index.html` (line 107; `index_dev.html` line 123) holds only `assets/gm.sf2` and `wasm/core.wasm`, `wasm/stft.wasm`, `wasm/noise.wasm`. No `ffmpeg/core` key is in either map.
  - At use time, `hmpBundledCodecCore()` (`index.html` line 559; `index_dev.html` line 607; the `HMP_FFMPEG_FILES` table is at line 557 and line 605) fetches `ffmpeg/ffmpeg-core.js` and `.wasm` and checks their SHA-256 on the page side: inline in `index.html` (line 569), and through `hmpVerifiedRuntimeBytes` in `index_dev.html` (defined at `index_dev.html` line 199). The verified bytes are wrapped in Blobs, not URLs; `index_dev.html`'s `decodeFallback` sends them to the worker as `{js, wasm}`.
  - Worker path in `index_dev.html`: `decodeFallback` creates `new Worker(new URL('hmp-ffmpeg-worker.js', location.href))` (line 630) and posts `{op:'legacy', file, video, core}`. In the worker, the stub runs `importScripts('./ffmpeg/hmp-ffmpeg-module.js')`. The module runs `importScripts(jsURL)` on the core, then `self.createFFmpegCore`, and calls `ff.FS` and `ff.exec` directly. The stub, the module and the core share one worker JavaScript realm. The page and the worker communicate by message only. See open question 1.
  - `index.html` still carries the older in-page integration. Its codec fallback creates `makeWorker('codec-worker.js')` (call at `index.html` line 582; `makeWorker` is defined at lines 147 and 170). That worker's source is the older HMP glue, embedded as a string literal in the HTML (`index.html` line 108). It calls `importScripts(coreURL)`, then `createFFmpegCore`, `ff.FS` and `ff.exec` directly, in the same realm. `index_dev.html` no longer contains this string.
  - `hmp-segment-source.js` (HMP code) can also start the stub with a same-origin `coreURL` and no `core` blobs. That path skips the page-side SHA-256 check, because the module fetches the core itself. No call of `HMPSegmentSource.open` or `openVideo` was found in `index_dev.html` (the only reference is a `typeof` check), so this path is not reached from those pages, as far as a grep shows.
  - The ffmpeg.wasm JavaScript wrapper (`@ffmpeg/ffmpeg`, MIT) is **not** shipped: no reference to it exists in `index.html`, `index_dev.html` or `ffmpeg/hmp-ffmpeg-module.js`.
  - Caution: the loader has an `embeddedAssets['ffmpeg/core.js.gz']` branch (`index.html` line 562; `index_dev.html` line 610). If those keys were ever added to the map, the GPL core would be inlined into the HTML. Do not add them while this separation is claimed.
- **Obligations (maintainer's position):**
  - Keep the GPL-2.0 license text: [licenses/GPL-2.0.txt](licenses/GPL-2.0.txt) (added by this audit) and [ffmpeg/README.txt](ffmpeg/README.txt). Keep the SPDX header of `ffmpeg/hmp-ffmpeg-module.js` with the file, and ship the module as-is with the release (no build step).
  - Provide corresponding source, or a written offer, for the core as distributed: ffmpeg.wasm v0.12.10 [source and build scripts](https://github.com/ffmpegwasm/ffmpeg.wasm/tree/v0.12.10/build), the FFmpeg source of the matching release (exact tag to be recorded; [FFmpeg legal](https://ffmpeg.org/legal.html)), and the source of libx264, libx265 and the other linked libraries at the versions built. GPL-2.0 section 3 is the relevant clause.
  - Libraries inside the core under LGPL (for example libmp3lame and libfribidi) have their own notices, which are not on disk: UNVERIFIED.

### FFmpeg "extra" core (GPL-2.0-or-later): AV1, tracker modules, game music, JPEG 2000

- **Files:** `ffmpeg/ffmpeg-core-extra.js` (203,564 bytes, in this repository) and `ffmpeg-core-extra.wasm` (19,321,014 bytes, served from hmpweb_storage like `ffmpeg-core.wasm`; manifest row in `hmp-offline-assets.js`). SHA-256: `ffmpeg-core-extra.js` `7cecf476bdca2dd38568a03d605ac08562f6ad0d76753dca2bbbfc6fa8ac28c3`, `ffmpeg-core-extra.wasm` `d1a115dd68657e5f0a9b5c78938710eec06d8bc3a742c4d970ba480e645f71b2`. Same loader API as the main core (`hmp-ffmpeg-module.js` drives both); the page verifies both hashes before use. Loaded lazily, only when the main core cannot open a file (AV1 video, tracker/game-music files start on it).
- **What is inside (built by `ffmpeg/build/build-extra-core.sh`, single thread, no non-free code):** FFmpeg 5.1.4 (`--enable-gpl`, all native decoders, demuxers, parsers, bitstream filters, filters, native encoders and muxers) plus:

| Library | Version | Licence | Source (SHA-256 of the tarball the script fetches) |
| --- | --- | --- | --- |
| FFmpeg | 5.1.4 | GPL-2.0-or-later as configured | https://ffmpeg.org/releases/ffmpeg-5.1.4.tar.xz (`54383bb890a1cd62580e9f1eaa8081203196ed53bde9e98fb6b0004423f49063`) |
| ffmpeg.wasm fftools (browser-adapted `ffmpeg.c`, `cmdutils.c`, ...) | 0.12.10 | LGPL-2.1+/GPL as FFmpeg; wrapper patches MIT | https://github.com/ffmpegwasm/ffmpeg.wasm/archive/refs/tags/v0.12.10.tar.gz (`3f1c3f94143d11e3bbb322bd8a1a3189965f31162cf7e889fd3b7e21a928d1ea`) |
| libdav1d (AV1 decoder) | 1.5.1 | BSD-2-Clause | https://code.videolan.org/videolan/dav1d/-/archive/1.5.1/dav1d-1.5.1.tar.gz (`fa635e2bdb25147b1384007c83e15de44c589582bb3b9a53fc1579cb9d74b695`) |
| libopenmpt (tracker modules: mod xm s3m it 669 mptm and about 30 more) | 0.7.13 | BSD-3-Clause | https://lib.openmpt.org/files/libopenmpt/src/libopenmpt-0.7.13+release.autotools.tar.gz (`dcd7cde4f9c498eb496c4556e1c1b81353e2a74747e8270a42565117ea42e1f1`) |
| game-music-emu / libgme (vgm nsf spc gbs hes kss ay sap gym) | 0.6.3 | LGPL-2.1-or-later | https://github.com/libgme/game-music-emu/archive/refs/tags/0.6.3.tar.gz (`4c5a7614acaea44e5cb1423817d2889deb82674ddbc4e3e1291614304b86fca0`) |
| OpenJPEG (JPEG 2000 decode/encode) | 2.5.3 | BSD-2-Clause | https://github.com/uclouvain/openjpeg/archive/refs/tags/v2.5.3.tar.gz (`368fe0468228e767433c9ebdea82ad9d801a3ad1e4234421f352c8b06e7aa707`) |
| zlib, bzip2 | Emscripten 3.1.40 ports | zlib licence; bzip2 BSD-style | fetched by emcc (`-sUSE_ZLIB=1 -sUSE_BZIP2=1`) |

- **Toolchain:** Emscripten 3.1.40 (the version ffmpeg.wasm 0.12.10 used), meson 1.13 and ninja (PyPI, build tools only, not linked). `-O3 -fexceptions`, `-sWASM_BIGINT -sMODULARIZE -sALLOW_MEMORY_GROWTH -sMAXIMUM_MEMORY=2GB`. FFmpeg configure line (also written to the build output as `ffmpeg-config.txt`): `--target-os=none --arch=x86_32 --enable-cross-compile --disable-asm --disable-autodetect --disable-programs --disable-pthreads --enable-gpl --enable-zlib --enable-bzlib --enable-libdav1d --enable-libopenjpeg --enable-libopenmpt --enable-libgme --ld=em++`. No `--enable-nonfree`.
- **What it does not contain:** libx264, libx265, libvpx, libmp3lame, libopus, libvorbis, libtheora, libwebp, libass (the main core has them; the extra core therefore cannot encode H.264/HEVC/VP8/VP9/MP3 and cannot do the legacy "convert video to MP4" path; it reads video through the frame engine).
- **Why two cores:** the extra core is 19 MB. A single larger core would make every codec-fallback user download the AV1/tracker additions; the main core stays 32 MB.
- **GPL obligations (maintainer's position, as for the main core):** keep `ffmpeg/build/` with the shipped binary (it is the build script, the glue `bind.js` and `patch-fftools.py`; with the pinned tarballs above it reproduces the binary), keep `licenses/GPL-2.0.txt`. The glue module stays the only file that talks to the core. libgme is LGPL-2.1+: the corresponding source is the tarball above; relinking is possible with the script. libopenmpt, libdav1d and OpenJPEG need their copyright notices kept (in their tarballs; BSD licences).
- **Known limits:** experimental FFmpeg decoders (for example `sonic`) are off, as in every FFmpeg default build. HAP and VVC are not decodable (HAP needs snappy; VVC is not in FFmpeg 5.1).

### LibreDWG via `@mlightcad/libredwg-web` 0.9.11 (GPL-3.0)

- **Files:** `visual-viewers/cad-assets/libredwg/COPYING` (GPL-3.0 full text, on disk), `dist/libredwg-web.js` (308,449 bytes), `wasm/libredwg-web.js` (110,386 bytes), `wasm/libredwg-web.wasm` (7,879,291 bytes). No version string was found in the binary or the JavaScript; the version 0.9.11 and the upstream commit are from the earlier documentation pass and are UNVERIFIED on disk. The wrapper's own license (`@mlightcad/libredwg-web`) is not on disk: UNVERIFIED.
- **Integration (verified in code):**
  - `visual-viewers/cad-viewer.js` line 36 starts `new Worker(new URL('dwg-to-dxf.js', assets))`. `visual-viewers/cad-assets/dwg-to-dxf.js` (HMP adapter, line 2) imports `./libredwg/dist/libredwg-web.js`.
  - The main thread does not import LibreDWG. `cad-viewer.js` imports only CADView (`cadview/cadview.js`, MIT) at line 85. The direct DWG worker (`dwg-direct-worker.mjs`) does not import LibreDWG.
  - As with FFmpeg, inside the worker the HMP adapter calls the library directly. See open question 2.
  - The viewers are loaded by `index_dev.html` (and referenced from `index.html`) via script tags (`image-viewer`, `cad-viewer`, `kicad-viewer`, `pdf-viewer`; some as `*-dev2` variants inside `visual-viewers/`). Exact line numbers were not re-verified. The folder is still published with the repository, so the obligations below apply to what is in the repo.
- **Obligations (maintainer's position):** keep `COPYING` with the release. Provide the corresponding source of `libredwg-web.wasm` (LibreDWG source at the exact version used, plus the build scripts and the wrapper source), either with the release or via a written offer. The "or later" grant is not verifiable on disk.

### TeX engine module (AGPL-3.0 engine, mixed TeX Live licences), optional

`visual-viewers/vendor/tex-wasm/` builds `.tex` files to PDF in the browser. It is a separate module: the SwiftLaTeX pdfTeX engine (`swiftlatex/swiftlatexpdftex.js` / `.wasm`, AGPL-3.0, release v20022022, unmodified) and its glue (`swiftlatex/hmp-tex-glue.js`, AGPL-3.0-or-later, HMP-written) run in their own Worker; the TeX Live 2021 subset in `texlive/` (about 115 MB, kept in `hmpweb_storage`) is data with the licences listed in `TEXLIVE-PACKAGES.md`. The only HMP-side file is `hmp-tex-engine.mjs` (MIT OR Beerware, no engine code, messages and one `compile()` call). Deleting the folder leaves the app working (the `.tex` viewer shows the source and a note). Because the engine is AGPL-3.0 and the app is served over the network, the module folder carries its licence texts (`licenses/`), the written source offer and provenance (`SOURCE-OFFER.md`) and a README. Copies of the licence texts used: `licenses/AGPL-3.0.txt`, `licenses/LPPL-1.3c.txt`, `licenses/GPL-3.0.txt`, `licenses/LGPL-2.1.txt`, `licenses/OFL-1.1.txt`, `licenses/GUST-Font-License-1.0.txt`. Not verified: that every TeX Live package licence is correctly summarised by its catalogue field; the Nimbus/URW Type 1 files (times, helvetic, courier, symbol, zapfding) are listed as GPL by TeX Live (GPL with font exception for the fonts).

### Score converter module (GPL-3.0-or-later, code written by HMP), optional

`visual-viewers/vendor/score-convert/` converts NoteWorthy Composer text files (`.nwctxt`), MusicXML (`.musicxml`, `.xml`, compressed `.mxl`) and, as far as it can, binary `.nwc` to the `.hmpscore` format of the HMP score editor, and exports `.hmpscore` back to `.nwctxt` and MusicXML. It is a separate module: the converter (`gpl/*.js`, GPL-3.0-or-later, an SPDX header on every file) runs in its own module Worker (`gpl/worker.js`). The only file any MIT HMP code loads is `hmp-score-convert.mjs` (MIT OR Beerware; it holds no converter code, only messages to the worker). Deleting the folder leaves the app working; the score viewer then says the converter is not installed. The converter code was written by the HMP project from publicly available format documentation and from hand-made sample files; no existing GPL converter source (for example nwc2xml, nwc-conv, MuseScore or LilyPond code) was read, copied, translated or ported. The module carries its licence text (`licenses/GPL-3.0.txt`), a source offer (`SOURCE-OFFER.md`) and a README with what is verified and what is not. Not verified: reading of binary `.nwc` files (no sample file was available; the module then reports that the file version is not supported yet), and all behaviour on real-world `.nwctxt`/MusicXML files beyond the hand-made samples in `tests/`.

### Liberation fonts (GPL-2.0 with font exception): data, not a module

- **Files:** `visual-viewers/vendor/pdfjs/standard_fonts/LiberationSans-*.ttf` (name table: "Liberation Sans", version 1.07.4) and `LICENSE_LIBERATION` (GPL-2.0 with two exceptions). A copy of the fonts is also in `visual-viewers/vendor/pdfjs/web/standard_fonts/` (not compared byte for byte).
- **Obligations (maintainer's position):** keep `LICENSE_LIBERATION` with the fonts. Exception (a) covers documents that embed the font. Exception (b) concerns object-code distribution in a physical product and is not obviously relevant to a web distribution. Font source is not in the repo: UNVERIFIED.
- The LibreOffice bundle also contains Liberation fonts (see the [visual-viewers notice](visual-viewers/THIRD_PARTY_NOTICES.md)).

### Open questions for the GPL modules

1. **The FFmpeg core, its GPL glue and the MIT OR Beerware stub run in one worker realm.** The page-to-worker boundary is a message boundary, and the core is loaded as a separate file. Inside the worker, the stub loads the GPL module with `importScripts`, the module loads the core, and the module calls the core's API directly. In `index.html`, the older embedded glue does the same in its own worker. Whether this counts as a separate program or a combined work under GPL-2.0 is the maintainer's decision. A stricter option is to run the core in its own worker and exchange only file messages, or to keep the core behind a standalone program.
2. **LibreDWG has the same shape** (HMP adapter calls the library inside `dwg-to-dxf.js`'s worker). The same decision applies under GPL-3.0.
3. **Three GPL license-header strings appear in `soffice.wasm`** (for example "GNU General Public License for more details"). The component they come from is not identified; see the visual-viewers notice.
4. **Source offers** for the FFmpeg core, LibreDWG and the Liberation fonts must be prepared before distribution. Exact upstream versions are recorded above where verified; the rest is UNVERIFIED.

## Components

### ONNX Runtime Web 1.23.2 (`ort/`)

Copyright (c) Microsoft Corporation. License: MIT, text in [licenses/ONNXRuntime-Web-MIT.txt](licenses/ONNXRuntime-Web-MIT.txt) (added by this audit, because `ort/` had no license file). Verified: `ort.all.min.mjs` and `ort.webgpu.min.mjs` headers read "ONNX Runtime Web v1.23.2 ... Licensed under the MIT License"; the `jsep` WASM contains the string 1.23.2.

The files are loaded from `ort/` at run time and are not embedded in `index.html`; `index.html` line 9138 says so explicitly ("no longer embedded in the HTML"). The earlier text saying HMP "embeds" them was out of date.

- Files: `ort/ort.all.min.mjs`, `ort/ort.webgpu.min.mjs`, `ort/ort-wasm-simd-threaded.jsep.{mjs,wasm}`, `ort/ort-wasm-simd-threaded.asyncify.{mjs,wasm}`.
- Upstream: [source](https://github.com/microsoft/onnxruntime/tree/v1.23.2), [LICENSE](https://github.com/microsoft/onnxruntime/blob/v1.23.2/LICENSE), [ThirdPartyNotices](https://github.com/microsoft/onnxruntime/blob/v1.23.2/ThirdPartyNotices.txt).
- Obligation: retain the MIT notice. Before redistribution, obtain and keep the version-specific ThirdPartyNotices.txt. **UNVERIFIED:** it is not on disk.

### Dettato / Dettato ONNX

Original author: Nathan Mills / KobiMusic. Copyright 2026 KobiMusic, Apache-2.0 (the copyright line is in a code comment at `workers/reverse-worker.js` line 202). ONNX conversion: fpp-ableton. HMP uses the `transcriber-taps.onnx`, `grouper.onnx` and `drums.onnx` exports, with its own browser-side loading, inference orchestration and MIDI generation. The evidence-repair stage is not included. `transcriber-taps-gpu.onnx` is a modified version of `transcriber-taps.onnx` made by HMP: the GRU layers are unrolled into elementary operators and the first convolution's input is zero-padded from 9 to 12 channels; weights and outputs are unchanged (per the earlier notes; not re-verified). This is an independent integration, not an official Dettato release.

License: Apache-2.0. Text: [licenses/Apache-2.0.txt](licenses/Apache-2.0.txt) (added by this audit, because the Dettato LICENSE/NOTICE files are not on disk).

- Upstream: [Dettato source](https://github.com/kobimusic/dettato) / [LICENSE](https://github.com/kobimusic/dettato/blob/main/LICENSE) / [NOTICE](https://github.com/kobimusic/dettato/blob/main/NOTICE); [Dettato ONNX repository](https://huggingface.co/fpp-ableton/dettato-onnx) / [LICENSE](https://huggingface.co/fpp-ableton/dettato-onnx/blob/main/LICENSE) / [NOTICE](https://huggingface.co/fpp-ableton/dettato-onnx/blob/main/NOTICE); original models: [transcriber](https://huggingface.co/kobimusic/dettato), [drums](https://huggingface.co/kobimusic/dettato-drums), [grouper](https://huggingface.co/kobimusic/dettato-grouper).
- Before redistribution: retain the exact upstream NOTICE files, including conversion attribution and change notices. **UNVERIFIED:** not on disk. The model weights are present at the repo root.

### js-yaml 4.1.0 (not currently referenced)

Copyright (C) 2011–2015 by Vitaly Puzrin. License: MIT. [Upstream license](https://github.com/nodeca/js-yaml/blob/4.1.0/LICENSE).

The earlier note said the singing workflow loads js-yaml from jsDelivr. No `js-yaml`, `jsyaml` or `jsdelivr` reference exists in `index.html` or `index_dev.html`, and there is no js-yaml file in the repo. Treat this entry as inactive until a reference is found. If it is bundled later, include its complete license with the bundle.

### CHiAKi DiffSinger voicebank — v1.8 (companion assets)

Vocal: CHiAKi (DiffSinger), voice by Suzukaze Chiaki. Character design: Suzukaze Chiaki, ArmeCyan. Illustration: shONe.

HMP ships the parts of the official CHiAKi v1.8 `Chiaki.zip` that it needs for singing (`assets/chiaki/parts/`, slices of the compressed ZIP entry). The parts are loaded at run time only when singing is used, and the loader checks SHA-256 values. The voicebank is distributed embedded in HMP as the CHiAKi terms permit; it is not offered on its own. To get it by itself, use the [official download](https://huggingface.co/chiakic/chiaki-diffsinger).

- Terms: [assets/chiaki/legal/terms.txt](assets/chiaki/legal/terms.txt) (the English section, lines 115–133, is the relevant part) and [chiaki.ch](https://chiaki.ch/character/chiaki#chiaki-terms).
- Obligations from the terms (verified in `terms.txt`):
  - Credit the voicebank and its version in the work or its documentation, and include the terms or a link to them.
  - Do not modify the model files (`.onnx` and `embeds/`) or deliberately change the voice. Format conversion or optimization to run them is allowed.
  - If a work that embeds the voicebank charges its users, email voice@chiaki.ch with the work's name, publisher and a link.
  - Do not extract the weights for training, fine-tuning, merging or porting; do not sell or distribute the voicebank alone.
- The bundled vocoder `chiaki_vocoder 2026.12.1` is Apache-2.0: [assets/chiaki/legal/vocoder/LICENSE](assets/chiaki/legal/vocoder/LICENSE) and [NOTICE.txt](assets/chiaki/legal/vocoder/NOTICE.txt). Its training data (VocalSet, CC BY 4.0; NIT SONG070 F001, CC BY 3.0) is not redistributed.
- Source archive: `Chiaki.zip` v1.8, SHA-256 `ff2579d02554d253ee95b4e53d16a0918d82afeed23ad35b7a0ea904c8b9c89e` (as documented; the archive itself is not on disk, so UNVERIFIED here).

### Bravura music font — `assets/fonts/Bravura.woff2` (SIL OFL 1.1)

- **Copyright:** Copyright © 2026, Steinberg Media Technologies GmbH (http://www.steinberg.net/), with Reserved Font Name "Bravura" (version 1.482) - exactly the string in the name table (IDs 0 and 13) of the original `Bravura.woff2` and of `Bravura.otf`. The OFL text file keeps its own, older "Copyright © 2015" header line unchanged. Licence: SIL Open Font License 1.1, full text in [assets/fonts/Bravura-OFL.txt](assets/fonts/Bravura-OFL.txt). Keep that file with any redistribution.
- **Second file:** `assets/fonts/Bravura.otf` is the same font data unpacked from the WOFF2 container (tables unchanged, produced by `visual-viewers/score/tools/woff2-cff-to-otf.mjs`); it is only fetched by score PDF export, which embeds a glyph subset of it (OFL permits embedding; fsType 0). Same licence file.
- **Use in HMP:** loaded as the `HMP Bravura` FontFace for score notation (`__hmpScoreFontURL` in `index*.html`), with a vector-glyph fallback.
- **Modified:** UNVERIFIED (not diffed against the upstream release). OFL 1.1 does not allow a modified version to use the Reserved Font Name "Bravura".

### General MIDI SoundFont — `assets/gm.sf2` (TimGM6mb)

The default bank is TimGM6mb by Tim Brechbill, distributed under GPL-2.0 (full text and notice: [assets/TimGM6mb-LICENSE.txt](assets/TimGM6mb-LICENSE.txt)). Both pages (`index.html` and `index_dev.html`) fetch this bank at run time and no longer embed any earlier bank. It is a separate data asset and keeps its own license; keep the license file with any copy.

### Transformers.js 4.3.2 and Whisper large-v3-turbo (lyrics, optional)

Used only when the user ticks "Transcribe lyrics (vocals)". Speech recognition runs in the browser in a Web Worker; the audio never leaves the computer. Only the model weights are downloaded, once, from Hugging Face and kept in the browser cache.

- **Transformers.js** (`@huggingface/transformers` 4.3.2), Apache-2.0, © Hugging Face. `assets/lyrics/transformers.min.js` contains the 4.3.2 string and a bundled copy of onnxruntime-web (MIT). Full license text: `assets/lyrics/LICENSE-transformers.js.txt` (Apache-2.0). [Source](https://github.com/huggingface/transformers.js/tree/4.3.2) / [LICENSE](https://github.com/huggingface/transformers.js/blob/main/LICENSE). "Unmodified" is per the earlier notes; not compared with upstream.
- **ONNX Runtime Web** 1.31.0-dev.20260914-8d85527a0, MIT, © Microsoft Corporation. `assets/lyrics/ort-wasm-simd-threaded.asyncify.mjs` (53,057 bytes) and `.wasm` (26,861,777 bytes) are a second ONNX Runtime, next to the 1.23.2 one in `ort/`; the two are not interchangeable. Verified: `transformers.min.js` contains the string `1.31.0-dev` (two matches). **UNVERIFIED:** that the separate `.mjs`/`.wasm` are exactly build 8d85527a0, since they carry no version string on disk. License text: `assets/lyrics/LICENSE-onnxruntime-web.txt`. Upstream: [LICENSE](https://github.com/microsoft/onnxruntime/blob/main/LICENSE) / [ThirdPartyNotices](https://github.com/microsoft/onnxruntime/blob/main/ThirdPartyNotices.txt). The same caveat as for 1.23.2 applies.
- **Whisper large-v3-turbo**, OpenAI code and weights under MIT (© 2022 OpenAI). The q4 ONNX weights and required tokenizer/config files are mirrored in the separate [`hmpweb_storage`](https://github.com/hyon3000/hmpweb_storage) repository under `onnx-community/whisper-large-v3-turbo/resolve/main/`; the browser downloads them from that storage origin and caches them locally. They are a conversion of [openai/whisper-large-v3-turbo](https://huggingface.co/openai/whisper-large-v3-turbo) (about 760 MB). **UNVERIFIED:** the onnx-community model card was not on disk, so its license claim is taken from the earlier notes. Reference copy of the MIT text: `assets/lyrics/LICENSE-whisper.txt`.
- `assets/lyrics/lyrics-client.js` and `lyrics-worker.js` are HMP code (voice-activity detection, language detection, line timing and hallucination filtering around the model).

### HT-Demucs (MR making / vocal removal) — `assets/demucs/`

- Model: [facebookresearch/demucs](https://github.com/facebookresearch/demucs) `htdemucs`, MIT, © Meta Platforms, Inc. and affiliates.
- ONNX export: [monteslu/htdemucs-web-onnx](https://huggingface.co/monteslu/htdemucs-web-onnx), MIT (named in `assets/demucs/LICENSE.txt`).
- **Modified:** yes. `assets/demucs/MODEL_README.md` describes a mixed-precision re-export: fp16 everywhere except Conv/ConvTranspose, constants folded, and a dependency-bounded split into 21 pieces (`htdemucs_p00.onnx` to `htdemucs_p20.onnx`). The earlier wording "21 unmodified pieces" was wrong and is corrected here. Whether HMP or the upstream author made this conversion is not stated in the files.
- Pre/post-processing is documented as following [timcsy/demucs-web](https://github.com/timcsy/demucs-web), MIT.
- License text: `assets/demucs/LICENSE.txt` (MIT).

### HMP's own WebAssembly modules (not third-party)

These are HMP code, under MIT OR Beerware. Verified from the embedded binaries and build files:

- `index.html` line 107 embeds `wasm/core.wasm` (8,947 bytes), `wasm/stft.wasm` (938 bytes) and `wasm/noise.wasm` (1,103 bytes). All three are produced by clang 17.0.0 (swiftlang LLVM fork); no Rust producer was found. Their imports are only `math.log10`, `math.pow`, `math.sin` and `env.memset`, which HMP's JavaScript provides. **UNVERIFIED:** the source of these three modules is not in the repo.
- `hmp-pcm-scalar.wasm` and `hmp-pcm-simd.wasm` are built from `hmp-pcm-kernel.c` by `build-pcm-wasm.py` (clang, `nostdlib`).
- `performance/png-predictor.c` builds `performance/png-predictor.wasm` (1,938 bytes). The same bytes are embedded in `visual-viewers/vendor/pdfjs/build/pdf.worker.mjs` (verified byte for byte).

### Visual viewers

See [visual-viewers/THIRD_PARTY_NOTICES.md](visual-viewers/THIRD_PARTY_NOTICES.md) for PDF.js 6.5.438, LibreOffice WASM v0.2.0, CADView 0.5.0, UTIF.js, pako and the bundled PDF fonts, CMaps and ICC profile. LibreDWG is described in the GPL section above.

### PDF.js standard-font width tables — `visual-viewers/rebuild/pdf/std-metrics.mjs`

- **Data:** glyph advance widths (1/1000 em) for Helvetica, Helvetica-Bold, Helvetica-Oblique, Helvetica-BoldOblique, Times-Roman, Times-Bold, Times-Italic and Times-BoldItalic (WinAnsi codes 32–255), plus the single Courier width (600). The numbers are read from PDF.js 6.5.438 `src/core/metrics.js` by [`visual-viewers/rebuild/pdf/tools/gen-std-metrics.mjs`](visual-viewers/rebuild/pdf/tools/gen-std-metrics.mjs) at generation time, from the bundled `visual-viewers/vendor/pdfjs/build/pdf.worker.mjs`. Glyph names are mapped to byte codes with PDF.js's `WinAnsiEncoding` from the same bundle.
- **Licence:** Apache-2.0, Mozilla Foundation (PDF.js). Full text: `visual-viewers/vendor/pdfjs/LICENSE` (verified).
- **Derived tables, no code copied:** the output holds numbers and HMP's own helper functions. No PDF.js code is copied; the generator reads the bundle and does not include it. The generated file's header names PDF.js as the source.
- **Modified by HMP:** the values are unchanged; HMP selects the fonts and codes above and writes them as arrays.
- **Checks (verified, one-off script):** the `getMetrics` block in the bundle equals PDF.js's source-map copy of `metrics.js` except for comment lines, and the bundled `WinAnsiEncoding` equals the copy in `encodings.js`.
- **Not verified:** the PDF.js file does not say where its numbers come from. Whether they match Adobe's Core 14 AFM files is UNVERIFIED (the AFM files are not on disk).
- **Not included:** Symbol and ZapfDingbats (present in PDF.js; the rebuild never selects them).
- **Replaces:** the earlier Helvetica widths were measured from the bundled Liberation Sans (GPL-2.0 with font exception), and the Times values were partly approximated. `std-metrics.mjs` no longer uses Liberation data. `visual-viewers/rebuild/pdf/tests/gen-metrics.mjs` still measures Liberation Sans; nothing reads its output now.

### rHWP / @rhwp/core 0.8.7 (optional HWP/HWPX renderer)

Copyright (c) 2025-2026 Edward Kim. License: MIT. Text: [visual-viewers/vendor/rhwp/LICENSE](visual-viewers/vendor/rhwp/LICENSE) (verified on disk: copyright line and MIT text).

- **Files:** `visual-viewers/vendor/rhwp/`: `rhwp.js`, `rhwp_bg.wasm` (11,821,756 bytes; not in this repository tree since 17282ba, served from hmpweb_storage when hosted), `rhwp.d.ts`, `rhwp_bg.wasm.d.ts`, `README.md`, `LICENSE`, `package.json` (name `@rhwp/core`, version 0.8.7, license MIT), `HMP-UPSTREAM.json` (tarball SHA-256 `30e8a17400583570afec9169baeef3f0785e023e2a51344ed44eb8539a60e6a6`).
- **Upstream:** [edwardkim/rhwp](https://github.com/edwardkim/rhwp) and npm [@rhwp/core](https://www.npmjs.com/package/@rhwp/core). The npm integrity check of the tarball was done against the registry by the maintainer; the tarball is not on disk, so it was not re-run here.
- **Modified by HMP:** none, per the maintainer. **UNVERIFIED** against the upstream tarball, because the tarball is not on disk and `HMP-UPSTREAM.json` records only the tarball hash.
- **Use in HMP:** optional and same-origin only. `visual-viewers/office-region/rhwp-body-worker.mjs` loads `../vendor/rhwp/rhwp.js` and `rhwp_bg.wasm` inside a Worker. `mount-hwp-reader.mjs` automatically tries it for small files when applicable (HWPX saved-layout fallback, HWP body), and permits explicit body selection. Worker-local OffscreenCanvas compatibility adapter; vendor bytes unchanged.
- **Bundled fonts:** none. The vendor folder has no font files. The README only suggests optional external fonts (Noto Sans KR, Noto Serif KR, Nanum, Pretendard), and none of them are in the repo.
- **Third-party notices (from the README, not verified against the WASM):** the README lists these Rust crates as compiled into the WASM: wasm-bindgen / web-sys / js-sys (MIT OR Apache-2.0), quick-xml (MIT), cfb (MIT), flate2 (MIT OR Apache-2.0), encoding_rs ((Apache-2.0 OR MIT) AND BSD-3-Clause), usvg / svg2pdf (Apache-2.0 OR MIT), pdf-writer (MIT OR Apache-2.0), unicode-segmentation / unicode-width (MIT OR Apache-2.0), image (MIT OR Apache-2.0). The full list is in upstream `THIRD_PARTY_LICENSES.md`, which is not on disk: **UNVERIFIED**. The BSD-3-Clause term (encoding_rs) requires its copyright notice to be kept in redistribution; that notice text is not on disk: **UNVERIFIED**.
- **Trademarks (from the README):** "한글", "한컴", "HWP" and "HWPX" are registered trademarks of 주식회사 한글과컴퓨터 (Hancom Inc.). The README says rHWP has no affiliation with Hancom. Keep that statement if the package is redistributed.
- **Obligations:** keep `LICENSE` with the vendor folder (it is there). For a release, obtain upstream `THIRD_PARTY_LICENSES.md` for 0.8.7 and keep it with the release, and keep the BSD-3-Clause notice for encoding_rs.

## Release checklist

- Keep the root [license](license), the texts in [licenses/](licenses/) and each component's license text with the release.
- GPL modules: keep the GPL-2.0 and GPL-3.0 texts, and provide the corresponding source or written offer described above, including for the FFmpeg core and LibreDWG.
- Include the exact ONNX Runtime ThirdPartyNotices (1.23.2 and 1.31.0-dev) and the Dettato / ONNX export NOTICE files.
- CHiAKi: keep the credit and version line and the terms link in the work or its documentation. If a paid work embeds the voicebank, send the voice@chiaki.ch notice.
- Keep the FFmpeg codec fallback's embedded-asset map free of `ffmpeg/core.*` entries, so the GPL core stays a separate file.
- Re-check this file after any change to `ort/`, `ffmpeg/`, `assets/` or the visual-viewer folders.

## Format documentation
- HWP 5.x distribution documents (visual-viewers/password/hwp-dist.mjs): own code written from Hancom's public "한글 문서 파일 형식 – 배포용 문서" revision 1.2. No code vendored. Hancom asks products built from its HWP documents to state: "본 제품은 한글과컴퓨터의 한글 문서 파일(.hwp) 공개 문서를 참고하여 개발하였습니다."
- HWP 5.x password files, ordinary security level (visual-viewers/password/hwp-pw.mjs, des.mjs): own code. The key derivation and the check values follow the published paper Yun & Lee (SeoulTech), "보안수준 보통으로 암호화된 한글 문서 파일 구조 5.0에 대한 hwp 파일 복호화 방안 연구", Journal of Digital Forensics 18(5), 2024. The exact bit-level steps were pinned against a real file whose password is known. The user types their own password; nothing is guessed. The DES cipher (des.mjs) is clean-room code from the public FIPS 46-3 tables, checked against known-answer vectors; no third-party code is included (no pyhwp or other GPL code).

## Build tools (not distributed)
- Zig 0.17.1 (MIT, https://ziglang.org): downloaded by `make` into `native_glue/build/tools` to cross-compile the native apps; it is a build tool only and is not part of the repository or of the apps.
- Chrome for Testing 159.0.8154.112 (Chromium, BSD-3-Clause, plus the third-party licences shipped inside the download): fetched on demand on Linux, only after the user agrees, from Google's official storage into the user's own `~/.local/share/hmp-web`; downloaded on demand, not distributed in this repository.
