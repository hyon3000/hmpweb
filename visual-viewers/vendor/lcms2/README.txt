Little CMS 2.16 (https://www.littlecms.com, https://github.com/mm2/Little-CMS), MIT licence (LICENSE here and
licenses/lcms2-MIT.txt), Copyright (c) 1998-2023 Marti Maria Saguer.

lcms2.wasm is the unmodified Little CMS 2.16 source plus hmp-lcms2.c (HMP's small C surface: open / build profiles,
create and run transforms, soft proofs), compiled with Emscripten 6.0.12 by build.sh as a standalone WebAssembly module
(no Emscripten JavaScript glue). lcms2.mjs loads it. Source archive:
https://github.com/mm2/Little-CMS/releases/download/lcms2.16/lcms2-2.16.tar.gz
(sha256 d873d34ad8b9b4cea010631f1a6228d2087475e4dc5e763eb81acc23d9d45a51). Rebuild: LCMS=<unpacked folder> sh build.sh

Used by visual-viewers/paint/ext/colour/cms.mjs (Paint: ICC profiles on open and save, proof colours, CMYK export);
loaded only when a picture needs it.
