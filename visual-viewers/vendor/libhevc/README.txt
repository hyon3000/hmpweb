libhevc 1.8.8 (https://github.com/ittiam-systems/libhevc, also https://android.googlesource.com/platform/external/libhevc),
the HEVC decoder of Ittiam Systems used by Android, Apache License 2.0 (LICENSE and NOTICE here; copy with the notice in
licenses/libhevc-Apache-2.0.txt), Copyright (C) 2012 Ittiam Systems Pvt Ltd, Bangalore.

hevc_dec.wasm is libhevc's decoder (its plain C functions, chosen as its riscv64 port chooses them; Main, Main 10 and the
format range extensions: 4:0:0, 4:2:0, 4:2:2, 4:4:4, up to 12-bit) plus hmp-hevc.c (HMP's small C surface: one still picture
from an Annex-B stream, its YUV planes and colour information out), compiled unmodified with Emscripten 6.0.12 by build.sh as
a standalone WebAssembly module (no Emscripten JavaScript glue, one thread). Rebuild: HEVC=<unpacked libhevc-1.8.8> sh build.sh

Used by visual-viewers/paint/ext/files/avif-codec.mjs (Paint: opening HEIC photos when the browser can't decode them; the
HEIF container is read by avif-heif.mjs). Loaded only then, in a worker (avif-worker.mjs), from this folder. Paint works
without this folder: HEIC photos then get a friendly note. HEVC is covered by patents in some countries; HMP already ships
an HEVC decoder (FFmpeg, for videos), so this adds no new kind of exposure.
