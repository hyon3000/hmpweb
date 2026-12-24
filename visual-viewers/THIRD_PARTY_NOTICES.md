# Sources and licenses for the visual viewers

Audit date: 2026-12-11. Claims were checked against files in this folder unless marked **UNVERIFIED**. The root [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md) has the summary table, the GPL-module section (FFmpeg core and LibreDWG) and the open questions. HMP-written files in this folder are under MIT OR Beerware (see the root [license](../license)); files from upstream keep their own licenses.

Integration (verified): `index_dev.html` loads the viewer scripts in this folder (`image-viewer`, `cad-viewer`, `kicad-viewer`, `pdf-viewer`; `*-dev2` file variants). `index_dev2.html` was removed; line numbers were not re-verified. The folder is still published with the repository, so the obligations below apply to what is in it.

## PDF.js 6.5.438 — Apache-2.0

- **Component:** Mozilla PDF.js, version 6.5.438 (build `0a4153349`, from `vendor/pdfjs/build/pdf.mjs`). Copyright Mozilla Foundation. License: Apache-2.0, full text in `vendor/pdfjs/LICENSE` (verified). Upstream: [v6.5.438](https://github.com/mozilla/pdf.js/releases/tag/v6.5.438).
- **Modified by HMP: yes.** HMP-modified upstream files:
  - `build/pdf.worker.mjs`: contains the PNG-predictor WASM (Up and Paeth filters). The embedded bytes are identical to `performance/png-predictor.wasm` (verified), which is built from `performance/png-predictor.c`. Rebuild command: `performance/REVIEW.md`.
  - `web/viewer.mjs`: contains the comment `// HMP: modified distribution; upstream source map omitted.`
  - `web/viewer.html`: references `hmp-viewer-bridge.mjs`.
  - `web/hmp-viewer-bridge.mjs`: new HMP file placed in the vendor folder; it is HMP code and is not upstream PDF.js.
  - `pdf-viewer.mjs` (outside `vendor/`) is HMP's adapter.
- **Open obligation:** Apache-2.0 section 4(b) requires modified files to carry prominent notices of the changes. `web/viewer.mjs` has one. `build/pdf.worker.mjs` and `web/viewer.html` do not (grep found no such notice). Add one to each before release.
- **Bundled assets (each keeps its own license):**
  - `wasm/openjpeg.wasm` and `wasm/openjpeg_nowasm_fallback.js`: JPEG 2000 decoder. License texts: `wasm/LICENSE_OPENJPEG` (2-clause BSD, UCL and Benoit Macq, 2002–2014) and `wasm/LICENSE_PDFJS_OPENJPEG` (2-clause BSD, Mozilla Foundation, 2024). Exact OpenJPEG version: UNVERIFIED.
  - `wasm/jbig2.wasm` and `wasm/jbig2_nowasm_fallback.js`: JBIG2 decoder from PDFium. License texts: `wasm/LICENSE_JBIG2` (BSD-style with the name clause, PDFium Authors, 2014) and `wasm/LICENSE_PDFJS_JBIG2` (Apache-2.0, Mozilla Foundation, 2026, for the wrapper).
  - `wasm/qcms_bg.wasm`: color management. License texts: `wasm/LICENSE_QCMS` (MIT; Mozilla Corporation and Marti Maria) and `wasm/LICENSE_PDFJS_QCMS` (MIT).
  - `wasm/quickjs-eval.wasm` and `wasm/quickjs-eval.js`: QuickJS. License texts: `wasm/LICENSE_QUICKJS` (MIT; Fabrice Bellard and Charlie Gordon) and `wasm/LICENSE_PDFJS_QUICKJS` (MIT, Mozilla Foundation). Per `performance/REVIEW.md`, QuickJS is packaged but scripting is disabled; that was not checked in code here.
  - `standard_fonts/`: Foxit fonts (`Foxit*.pfb`), license `standard_fonts/LICENSE_FOXIT` (BSD 3-Clause text, PDFium Authors, verified). Liberation Sans (`LiberationSans-*.ttf`, name table "Liberation Sans" version 1.07.4), license `standard_fonts/LICENSE_LIBERATION` (GPL-2.0 with two exceptions; see the root GPL section). `web/standard_fonts/` holds a second set (16 files each).
  - `cmaps/*.bcmap` (and `web/cmaps/`): Adobe character maps. License: `cmaps/LICENSE` (Adobe copyright, BSD-style permissive text; "Copyright 1990-2009 Adobe Systems Incorporated").
  - `iccs/CGATS001Compat-v2-micro.icc`: ICC profile, CC0 1.0 (`iccs/LICENSE`, verified).
  - `web/compressed.tracemonkey-pldi-09.pdf`: sample document shipped with the PDF.js viewer. The copyright of the paper belongs to its authors or publisher; no license for it is on disk. **UNVERIFIED:** remove it, or document its license, before release.

## UTIF.js 3.1.0 — MIT

- Copyright (c) 2017 Photopea. License: MIT, `vendor/UTIF.LICENSE` (verified). Upstream: https://github.com/photopea/UTIF.js.
- Version 3.1.0 is taken from the header comment of `vendor/tiff-libraries.js`, not from a version string in UTIF itself.
- Modified by HMP: no; the header says upstream browser sources are wrapped, not edited.

## pako 1.0.11 — MIT and zlib

- Copyright (C) 2014–2017 Vitaly Puzrin and Andrei Tuputcyn (MIT, `vendor/pako.LICENSE`, verified). The inflate code also carries the zlib license (`vendor/pako-zlib.LICENSE`: Copyright (C) 1995–2013 Jean-loup Gailly and Mark Adler; 2014–2017 Vitaly Puzrin and Andrey Tupitsin). Keep both notices.
- Upstream: https://github.com/nodeca/pako. Version 1.0.11 is taken from the header comment of `vendor/tiff-libraries.js` (UNVERIFIED against the file contents).
- Modified by HMP: no (wrapper only).

## CADView 0.5.0 and bundled rbush / quickselect

- `cad-assets/cadview/cadview.js`: MIT, Copyright (c) 2026 Wisnu Wicaksono (`cad-assets/cadview/LICENSE-core.txt`, verified). Upstream: https://github.com/wiscaksono/cadview. Version 0.5.0 comes from the earlier notes; the string "0.5.0" is not found in `cadview.js`: **UNVERIFIED**.
- `cad-assets/cadview/rbush.js`: rbush, MIT, Copyright (c) 2024 Volodymyr Agafonkin (`LICENSE-rbush.txt`, verified). Version not recorded: UNVERIFIED.
- `cad-assets/cadview/quickselect.js`: quickselect, ISC, Copyright (c) 2024 Vladimir Agafonkin (`LICENSE-quickselect.txt`, verified). Version not recorded: UNVERIFIED.
- CADView is imported on the main page by `cad-viewer.js` (line 85, `import(moduleUrl.href)`) for DXF files and for DWG files after conversion. STL files skip it.

## LibreDWG via `@mlightcad/libredwg-web` 0.9.11 — GPL-3.0

- Files: `cad-assets/libredwg/COPYING` (GPL-3.0 full text, verified), `cad-assets/libredwg/dist/libredwg-web.js`, `cad-assets/libredwg/wasm/libredwg-web.js` and `libredwg-web.wasm`. The HMP adapter is `cad-assets/dwg-to-dxf.js`, which is HMP code and is loaded as a separate Worker by `cad-viewer.js` (line 36).
- Version 0.9.11, the upstream commit `857217daa0341a87c3462b2c7fe44738fcabb469` and the GNU LibreDWG source version are from the earlier notes: **UNVERIFIED** on disk. The wrapper's own license is not on disk: **UNVERIFIED**.
- Upstream: https://github.com/mlightcad/libredwg-web (commit above, which includes submodules for the WebAssembly build).
- Obligations and the separate-module analysis: see the root [GPL modules](../THIRD_PARTY_NOTICES.md#gpl-modules-kept-separate-from-hmps-own-code) section.

## LibreOffice WASM (libreoffice-wasm v0.2.0) — MPL-2.0 binaries, MIT glue

- **Folder:** `vendor/office-wasm/`. Glue, build and test code: upstream [eze-paz/libreoffice-wasm v0.2.0](https://github.com/eze-paz/libreoffice-wasm/tree/v0.2.0) (commit `f01a182` per `HMP-UPSTREAM.txt`). License: MIT, Copyright (c) 2026 Ezequiel de Paz (`vendor/office-wasm/LICENSE`, verified).
- **LibreOffice binaries:** LibreOffice core commit `7528c0d406012e10c6ce34c3f24bf277302ec695` (per `HMP-UPSTREAM.txt` and `UPSTREAM-README.md`; no git metadata on disk: UNVERIFIED). License: Mozilla Public License 2.0, full text `vendor/office-wasm/licenses/LibreOffice-LICENSE.txt` (verified). Notices: `vendor/office-wasm/licenses/LibreOffice-NOTICE.txt` (Apache OpenOffice and Lucene notices, Oracle and IBM notices, BeanShell, redland, OpenSSL attribution). LibreOffice is a registered trademark of The Document Foundation; this project is not affiliated with it.
- **Files:** `bin/soffice.js.gz`, `bin/soffice.wasm.gz` (52,721,317 bytes), `bin/soffice.data.gz` (27,545,260 bytes) and `bin/soffice.data.js.metadata.gz`. The SHA-256 of each gzip matches `assets.json` (verified).
- **Modified by HMP:**
  - Binaries: built from the commit above with `build/autogen.input` and `build/lo-source.patch`. The patch changes `comphelper/source/crypto/Crypto_OpenSSL.cxx`, `solenv/gbuild/platform/EMSCRIPTEN_INTEL_GCC.mk` (adds `-sALLOW_TABLE_GROWTH`, `addFunction`) and `vcl/headless/svpinst.cxx`. Post-link rewrites are done by `build/coopwait.cjs` and `build/patchglue.cjs` (MIT, HMP-published in this folder).
  - `engine.html`: modified by HMP (Content Security Policy and same-origin message checks, per `HMP-UPSTREAM.txt`). It is upstream MIT code with HMP changes.
- **Integration (verified):** `visual-viewers/office-wasm.mjs` loads `vendor/office-wasm/engine.html` (line 48) in a hidden same-origin iframe, a separate page realm, and talks to it with messages. HMP code is not merged into the LibreOffice binary.
- **Obligations (maintainer's position):**
  - MPL-2.0: keep `lo-source.patch`, the build scripts and the upstream commit reference together with the binaries, and keep the MPL text. Tell recipients how to obtain the Source Code Form of the modified files (MPL 2.0 sections 3.1 and 3.2). HMP's own files are not made MPL by this.
  - MIT: keep `vendor/office-wasm/LICENSE` with the glue code.
- **Bundled fonts (`soffice.data`):** 126 font files, including families such as Alef, Amiri, Caladea, Carlito, DavidCLM, DavidLibre, DejaVu (Sans, Serif, Mono and condensed), Liberation (Sans, Sans Narrow, Serif, Mono), LinLibertine, Miriam, Nachlieli, Noto (many scripts), Rubik, ReemKufi and Open Symbol (`opens___`). The bundle contains no license texts for them: **UNVERIFIED** per family. The upstream README says "mostly SIL OFL"; that is not verified on disk. The Liberation fonts here may be a different version from the pdf.js copy and need their own check.
- **Open question:** `soffice.wasm` contains three GPL-style license-header strings (for example "GNU General Public License for more details"). The component that carries them is not identified; check the upstream LibreOffice third-party list.

## libvgcode 2.9.8 (PrusaSlicer G-code preview engine) — AGPL-3.0-or-later

- Files: `gcode-vg/libvgcode/` (upstream source, patched), `gcode-vg/vg-shim.cpp` (HMP wrapper, MIT OR Beerware), `gcode-vg/vg.wasm` and `gcode-vg/vg.mjs` (build outputs; `vg.mjs` is Emscripten glue, MIT / UIUC), `gcode-vg/LICENSE` (AGPL-3.0 text), `gcode-vg/patches/libvgcode-2.9.8-hmp.patch`, `gcode-vg/README.md`. Build: `build-vgcode-wasm.py` at the repository root.
- Upstream: https://github.com/prusa3d/PrusaSlicer, tag `version_2.9.8`, commit `ca1c257086565d7260d933e7258591ba7bdbf04e`, `src/libvgcode`. Copyright (c) Prusa Research. Licensed AGPL-3.0-or-later.
- Modified by HMP: two OpenGL ES / WebAssembly patches (see `gcode-vg/README.md`). Corresponding source: the `gcode-vg/` folder itself. The G-code viewer links to `gcode-vg/README.md` ("Source and licence").
- Details and obligations: see the root [libvgcode section](../THIRD_PARTY_NOTICES.md#libvgcode-298-agpl-30-or-later-g-code-preview-engine).

## Javascript Clipper 6.4.2.2 (npm `clipper-lib` 6.4.2) — BSL-1.0, includes JSBN (BSD-style)

- Copyright (c) Angus Johnson 2010–2017 (Clipper); JavaScript translation by Timo. It includes JSBN by Tom Wu under a BSD-style licence. Licence texts: `vendor/clipper/LICENSE` and `../licenses/clipper-lib-BSL-1.0.txt`. Upstream: https://github.com/junmer/clipper-lib (fork of http://sourceforge.net/projects/jsclipper/).
- Files: `vendor/clipper/clipper.mjs` (204,131 bytes). Used by Paint's path boolean operations (`paint/ext/paths/boolean.mjs`).
- Modified by HMP: made an ES module (`export default`) that sets no globals, per the file header. Nothing else is changed.

## fit-curve 0.2.0 — MIT

- JavaScript implementation of Philip J. Schneider's "An Algorithm for Automatically Fitting Digitized Curves" (Graphics Gems, 1990). Licence: MIT, `vendor/fit-curve/LICENSE` and `../licenses/fit-curve-MIT.txt`. Upstream: https://github.com/soswow/fit-curves.
- Files: `vendor/fit-curve/fit-curve.mjs` (21,864 bytes). Used by Paint's selection to path and path booleans (`paint/ext/paths/`).
- Modified by HMP: ES module exports instead of `module.exports`, per the file header. Nothing else is changed.

## Little CMS 2.16 — MIT

- Copyright (c) Marti Maria Saguer. Licence: MIT, `vendor/lcms2/LICENSE` and `../licenses/lcms2-MIT.txt`. Upstream: https://github.com/mm2/Little-CMS.
- Files: `vendor/lcms2/lcms2.wasm` (165,799 bytes), built from the unmodified sources plus `hmp-lcms2.c` by `vendor/lcms2/build.sh`; `lcms2.mjs` is HMP glue. Used by Paint for ICC profiles and CMYK (loaded on first use).

## Coated FOGRA39 ICC profile (colord `FOGRA39L_coated.icc`) — CC0-1.0

- Files: `vendor/icc/FOGRA39L_coated.icc` (122,044 bytes). Licence: CC0-1.0, `../licenses/CC0-1.0.txt`; see `vendor/icc/README.txt`. Used by Paint's CMYK proofing and export.

## libavif 1.4.2 and libaom 3.15.3 — BSD-2-Clause, AOM Patent License 1.0

- libavif: Copyright 2019 Joe Drago and others, BSD-2-Clause. Its `LICENSE` (`vendor/libavif/LICENSE`, copy `../licenses/libavif-BSD-2-Clause.txt`) also holds the notices of the parts it bundles: dav1d's `src/obu.c` (BSD-2-Clause) and `third_party/libyuv` (BSD-3-Clause). Upstream: https://github.com/AOMediaCodec/libavif.
- libaom: BSD-2-Clause (`LICENSE.libaom`) with the Alliance for Open Media Patent License 1.0 (`PATENTS.libaom`); its `third_party/fastfeat` (BSD-3-Clause) and `third_party/vector` (MIT) are compiled into the encoder. Copies: `../licenses/libaom-*.txt`. Upstream: https://aomedia.googlesource.com/aom.
- Files: `vendor/libavif/avif_enc.wasm` (2,366,818 bytes) and `avif_dec.wasm` (1,105,394 bytes), built by `vendor/libavif/build.sh` from the upstream sources plus `hmp-avif.c`.
- Modified by HMP: `aom-progress.patch` (a progress call, a few lines in libaom's `encodeframe.c`). Used by Paint to open and save AVIF where the browser cannot (loaded on first use).

## libhevc 1.8.8 — Apache-2.0

- Copyright (C) 2012 Ittiam Systems Pvt Ltd. Licence: Apache-2.0 with `NOTICE`, `vendor/libhevc/LICENSE` and `NOTICE`, copy `../licenses/libhevc-Apache-2.0.txt`. Upstream: https://github.com/ittiam-systems/libhevc.
- Files: `vendor/libhevc/hevc_dec.wasm` (521,336 bytes), built by `vendor/libhevc/build.sh` from the upstream decoder plus `hmp-hevc.c`. Used by Paint to open HEIC still pictures where the browser cannot (loaded on first use).
- HEVC is covered by patents that are licensed separately from this code licence.

## three.js EXRLoader decompressors — MIT, with OpenEXR / TinyEXR parts under BSD-3-Clause

- Files: `vendor/three-exr/exr-decompress.mjs` (51,869 bytes). Licences: `vendor/three-exr/LICENSE`, `../licenses/three-exr-MIT.txt` and `../licenses/three-exr-BSD-3-Clause.txt`. Upstream: https://github.com/mrdoob/three.js (`examples/jsm/loaders/EXRLoader.js`). Used by Paint's OpenEXR reader.

## GEGL color-to-alpha (port) — GPL-3.0-or-later

- `paint/ext/colour/colour-to-alpha.mjs` is a port of GEGL's color-to-alpha operation (the algorithm of GIMP 2.10's Colors > Color to Alpha), so it carries `SPDX-License-Identifier: GPL-3.0-or-later`. Licence text: `../licenses/GPL-3.0.txt`. Upstream: https://gitlab.gnome.org/GNOME/gegl.

## Release checklist for this folder

- Keep each license file listed above with the release (`vendor/pdfjs/LICENSE` and its subfolder licenses, `vendor/UTIF.LICENSE`, `vendor/pako*.LICENSE`, `cad-assets/cadview/LICENSE-*.txt`, `cad-assets/libredwg/COPYING`, `vendor/office-wasm/LICENSE` and `licenses/`).
- Add Apache-2.0 section 4(b) change notices to `vendor/pdfjs/build/pdf.worker.mjs` and `vendor/pdfjs/web/viewer.html`.
- Keep `gcode-vg/LICENSE`, `gcode-vg/patches/` and the `gcode-vg/libvgcode/` source with the AGPL binary `gcode-vg/vg.wasm`.
- Provide the corresponding source (or a written offer) for LibreDWG and the LibreOffice binaries, as the root GPL and MPL notes describe.
- Resolve the license of `web/compressed.tracemonkey-pldi-09.pdf` or remove it.
- Verify the license of each LibreOffice bundled font family.

## rHWP / @rhwp/core 0.8.7 — MIT

- Copyright (c) 2025-2026 Edward Kim. License text: `vendor/rhwp/LICENSE` (present). Upstream: https://github.com/edwardkim/rhwp and https://www.npmjs.com/package/@rhwp/core.
- Files: `vendor/rhwp/rhwp.js`, `rhwp_bg.wasm` (11,821,756 bytes), declarations, README, LICENSE, package.json and HMP-UPSTREAM.json. No vendor bytes changed in this patch; original upstream tarball comparison UNVERIFIED.
- HMP integration: `office-region/rhwp-worker-canvas.mjs` provides a worker-local OffscreenCanvas adapter; `rhwp-body-worker.mjs` loads the same-origin assets. Small-file compatibility only, not streaming. No bundled fonts or external font requests.
- Keep MIT copyright and license in distributions. Compiled Rust dependency notices, including encoding_rs BSD-3-Clause notice, remain **UNVERIFIED**; obtain the upstream version-specific THIRD_PARTY_LICENSES.md and missing notice texts before release. See root notice for details. rHWP is not affiliated with Hancom Inc.
