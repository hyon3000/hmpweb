# Optional TeX engine module (GPL/AGPL, separate from the MIT app)

HMP Web shows `.tex` files as a typeset PDF when this folder is present. It is an **optional, replaceable module**:
delete the whole `visual-viewers/vendor/tex-wasm/` folder and the app still starts and works; opening a `.tex` file then
shows the LaTeX source with a note that the TeX engine is not installed (see CONTRIBUTING.md, rule 5).

## What it is
- `swiftlatex/swiftlatexpdftex.js` + `swiftlatex/swiftlatexpdftex.wasm` - the SwiftLaTeX pdfTeX engine (pdfTeX 1.40.21 compiled to
  WebAssembly), **AGPL-3.0**, unmodified release files. Licence: `licenses/AGPL-3.0.txt`.
- `swiftlatex/hmp-tex-glue.js` - small glue worker written for HMP, **AGPL-3.0-or-later** (it lives with the engine, so it follows the engine's licence).
  It answers the engine's "download this TeX Live file" requests from the static tree below, so no server is needed.
- `texlive/` - a static TeX Live 2021 subset (classes, packages, fonts, the pdfLaTeX format). Mixed free licences, see
  `TEXLIVE-PACKAGES.md` and `licenses/`. **Large companion files: this folder belongs in the `hmpweb_storage` repo (Git LFS), not in the
  main repo** (about 115 MB; `texlive/.gitignore` keeps it out of git here). It must appear at the same path in the deployed HMP folder.
- `hmp-tex-engine.mjs` - the thin **MIT OR Beerware** adapter used by `visual-viewers/tex/tex-worker.mjs`
  (`compile({directory, main, engine, passes}) -> {success, log}`). It contains no engine code and only starts the glue worker and
  passes it the source file; the engine runs in its own Worker. If any required file is missing, importing the adapter fails and the app
  shows the "engine not installed" note.
- `SOURCE-OFFER.md` - where the corresponding source is, versions, hashes, how the tree and format were made.

## Engines and packages
Only `pdflatex` is included. xelatex / lualatex (fontspec, Korean kotex, ...) are not part of this module; for those the app
shows its friendly "could not be built" note and the source. Included packages: article/report/book/letter/IEEEtran classes, amsmath/amssymb/amsfonts,
graphicx, hyperref, geometry, babel (English), xcolor, booktabs, tabularx, longtable, multirow, array, enumitem, fancyhdr, listings, verbatim,
url, float, caption, setspace, titlesec, natbib, mathtools, cite, balance, algorithm/algorithmicx, microtype, TikZ/PGF, pgfplots, psnfss
(Times, Helvetica, Courier), Latin Modern, Computer Modern (Type 1), cm-super. A document that needs another package builds with a
friendly "package not available" note.

## Replace or update
Any engine that exposes `HMP_TEX_DISK_API = 1` and `compile(...)` in `hmp-tex-engine.mjs` can replace this module. To add TeX packages, add files
to the tree with `build/build-tree.py` (layout: `texlive/pdftex/<kpathsea format number>/<file name>` and a `manifest.json` listing
every `<number>/<name>`). The format file `swiftlatexpdftex.fmt` must be rebuilt (see SOURCE-OFFER.md) when the base LaTeX files change.
