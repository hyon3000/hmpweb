libavif 1.4.2 (https://github.com/AOMediaCodec/libavif), BSD-2-Clause (LICENSE here, which also holds the notices of the
parts it bundles: src/obu.c from dav1d, BSD-2-Clause; third_party/libyuv, BSD-3-Clause), Copyright 2019 Joe Drago and others.
libaom 3.15.3 (https://aomedia.googlesource.com/aom), BSD-2-Clause (LICENSE.libaom) with the Alliance for Open Media Patent
License 1.0 (PATENTS.libaom); its third_party/fastfeat (BSD-3-Clause, LICENSE.libaom-fastfeat) and third_party/vector (MIT,
LICENSE.libaom-vector) are compiled into the encoder. Copies: licenses/libavif-BSD-2-Clause.txt, licenses/libaom-*.txt.

avif_enc.wasm  libavif + libaom's AV1 encoder (8-bit) + hmp-avif.c: RGBA in, .avif file out (quality, speed, lossless,
               alpha, 4:4:4 or 4:2:0), with a progress call (aom-progress.patch, a few lines in libaom's encodeframe.c).
avif_dec.wasm  libavif + libaom's AV1 decoder (8 to 12-bit) + hmp-avif.c: .avif file in, RGBA (8 or 16-bit) out, with the
               profile, colour numbers (CICP), crop, rotation and mirror for the page to apply.
Both are the unmodified sources (apart from that patch) compiled with Emscripten 6.0.12 by build.sh as standalone
WebAssembly modules (no Emscripten JavaScript glue, one thread, no SharedArrayBuffer). Rebuild:
AVIF=<unpacked libavif-1.4.2> AOM=<unpacked libaom v3.15.3> sh build.sh

Used by visual-viewers/paint/ext/files/avif-codec.mjs (Paint: AVIF save, and AVIF open when the browser can't decode it);
loaded only then, in a worker (avif-worker.mjs), from this folder.
