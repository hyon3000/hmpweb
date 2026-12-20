# Source offer and provenance

## SwiftLaTeX engine (AGPL-3.0)
- Upstream: https://github.com/SwiftLaTeX/SwiftLaTeX (licence: GNU AGPL-3.0, `licenses/AGPL-3.0.txt`).
- Files shipped unmodified: `swiftlatex/swiftlatexpdftex.js` (sha256 `019ccf66c2981cc3a371ca8983f8a0f191952e28b5df3c0b41c2e3ed80f9be65`) and
  `swiftlatex/swiftlatexpdftex.wasm` (sha256 `154d08cbb298191cefe1bdd9e47a909d60fc7a96fce5f2319bfc6878c5b61cf1`), taken from the GitHub release
  `v20022022` (asset `20-02-2022.zip`, sha256 `cf5535ffe9cdf42f7c4522e96bba4d33db10c418a7ceb24e5d80504be7de7150`), tag commit
  `912068d6f746a58c210eec69053ef72e2ed60b4c`.
- Corresponding source: that repository at that commit (directory `pdftex.wasm/`: pdfTeX C sources, `main.c`, `kpseemu.c`, `library.js`, `pre.js`,
  xpdf; zlib and libpng come from Emscripten ports). Build: Emscripten (upstream CI uses 3.1.46), `make -C pdftex.wasm`.
  The engine contains pdfTeX 1.40.21 (TeX Live), which is GPL-2.0-or-later, as released by the upstream project.
- **Offer:** anyone who receives or uses this module over a network may obtain the complete corresponding source of the engine and of the
  glue file, at no charge, from the upstream repository above (tag `v20022022`). If that is unavailable, request a copy through the issues page
  of this project's repository (https://github.com/hyon3000/hmpweb); the source is kept for at least three years after the last distribution of this module.
- `swiftlatex/hmp-tex-glue.js` is written by the HMP project, AGPL-3.0-or-later; it is JavaScript, so the file is its own source.

## TeX Live files (`texlive/`)
- Taken from the TeX Live 2021 "tlnet-final" archive (https://ftp.math.utah.edu/pub/tex/historic/systems/texlive/2021/tlnet-final/archive/ and
  other TeX Live historic mirrors). Package list, revisions and licences: `TEXLIVE-PACKAGES.md`. Corresponding sources: the `*.source.tar.xz` / the
  package archives on the same mirror (these are TeX/LaTeX macro files and fonts; the `.sty/.cls/.fd/.tfm/.pfb` files are shipped as they are in the archives).
- Changes made to the files: (1) files are flattened to `pdftex/<kpathsea format number>/<name>` by `build/build-tree.py`;
  (2) `language.dat` / `language.def` reduced to English (US), `dumylang`, `nohyphenation` so the format can be built without the other hyphenation packages;
  (3) `fonts/map/pdftex/pdftex.map` is the concatenation of the enabled `.map` files (amsfonts cm/cmextra/symbols/latxfont/euler, lm, lm-math, times, helvetic, courier,
  symbol, zapfding, cm-super T1/TS1, psnfss) with duplicates removed and `ptm*/phv*/pcr*` entries pointed at the matching URW Type 1 files;
  (4) `swiftlatexpdftex.fmt` (kpathsea format 10) is the pdfLaTeX format (LaTeX2e 2021-11-15 + l3 programming layer) built **by the shipped engine itself**
  (`compileformat`, source `*pdflatex.ini` from `tex-ini-files`), so it is derived data of the LaTeX Project Public Licence files; no other file is modified.
- TeX Live files that the LPPL covers are not modified by HMP. If you modify one, rename it as the LPPL requires.

## Build notes
1. Download the packages listed in `TEXLIVE-PACKAGES.md` (plus `l3kernel`, `l3backend`, `l3packages`, `ieeetran`, `dvips` for encodings) and extract them into one folder.
2. Apply change (2) and generate `pdftex.map` as in (3).
3. Build the format: start `swiftlatex/swiftlatexpdftex.js` as a Worker whose `texlive_endpoint` serves that folder, post `{cmd:'compileformat'}`, then read the `*.fmt` file from `/work` in the worker's file system.
4. `python3 build/build-tree.py <folder> <format file> texlive`.

## Change log of HMP's own glue file
- `swiftlatex/hmp-tex-glue.js` (v210): the `run` message accepts `extra: [{path, file}]`; those project files are written under `/work` next to `main.tex` before the build. The engine files themselves remain unmodified.
