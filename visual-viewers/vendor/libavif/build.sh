#!/bin/sh
# Builds avif_enc.wasm and avif_dec.wasm for Paint's AVIF files (visual-viewers/paint/ext/files/avif-codec.mjs):
#   libavif 1.4.2 (BSD-2-Clause, its bundled libyuv subset BSD-3-Clause) + libaom 3.15.3 (BSD-2-Clause, AOM patent licence 1.0)
#   + hmp-avif.c (MIT), compiled with Emscripten 6.0.12 as standalone WebAssembly modules (no JavaScript glue, one thread).
#   avif_enc.wasm: libaom's encoder only, 8-bit;  avif_dec.wasm: libaom's decoder only, 8 to 12-bit.
# Sources: https://github.com/AOMediaCodec/libavif/archive/refs/tags/v1.4.2.tar.gz
#            (sha256 2b645287340ba5a631d268b551dc2d72bd73ac33335962dd36dcdb6d8366921d)
#          https://aomedia.googlesource.com/aom/+archive/v3.15.3.tar.gz   (git tag v3.15.3)
# Usage:   AVIF=/path/to/libavif-1.4.2 AOM=/path/to/aom [EMCC=emcc] [WORK=/tmp/hmp-avif-build] sh build.sh
#          (needs emcmake, cmake 3.16+ and make). The libaom tree gets aom-progress.patch: a progress call after each row
#          of superblocks, compiled only with -DHMP_AOM_PROGRESS (the encoder build), so the worker can show progress.
# setjmp / longjmp (libaom's error handling) use WebAssembly exceptions (legacy encoding: Chrome 95, Firefox 100, Safari 15.2).
set -e
here=$(cd "$(dirname "$0")" && pwd)
: "${AVIF:?set AVIF to the unpacked libavif-1.4.2 folder}"
: "${AOM:?set AOM to the unpacked libaom v3.15.3 folder}"
EMCC=${EMCC:-emcc}
WORK=${WORK:-/tmp/hmp-avif-build}
JOBS=${JOBS:-8}
if ! grep -q HMP_AOM_PROGRESS "$AOM/av1/encoder/encodeframe.c"; then patch -d "$AOM" -p1 < "$here/aom-progress.patch"; fi
for KIND in enc dec; do
  FLAGS="-O2 -DNDEBUG -sSUPPORT_LONGJMP=wasm -sWASM_LEGACY_EXCEPTIONS=1"
  if [ "$KIND" = enc ]; then
    CODEC="-DCONFIG_AV1_DECODER=0 -DCONFIG_AV1_ENCODER=1 -DCONFIG_AV1_HIGHBITDEPTH=0"; FLAGS="$FLAGS -DHMP_AOM_PROGRESS"
    DEF="-DHMP_ENC -DAVIF_CODEC_AOM=1 -DAVIF_CODEC_AOM_ENCODE=1"; EXPORTS=_hmp_avif_encode
  else
    CODEC="-DCONFIG_AV1_DECODER=1 -DCONFIG_AV1_ENCODER=0 -DCONFIG_AV1_HIGHBITDEPTH=1"
    DEF="-DHMP_DEC -DAVIF_CODEC_AOM=1 -DAVIF_CODEC_AOM_DECODE=1"; EXPORTS=_hmp_avif_decode,_hmp_picture_free
  fi
  B="$WORK/aom-$KIND"; mkdir -p "$B"
  (cd "$B" && emcmake cmake "$AOM" -DCMAKE_BUILD_TYPE=Release -DCMAKE_C_FLAGS_RELEASE="$FLAGS" -DCMAKE_CXX_FLAGS_RELEASE="$FLAGS" \
    -DAOM_TARGET_CPU=generic -DCONFIG_RUNTIME_CPU_DETECT=0 -DCONFIG_MULTITHREAD=0 -DCONFIG_WEBM_IO=0 -DCONFIG_LIBYUV=0 \
    -DCONFIG_DENOISE=0 -DCONFIG_TUNE_VMAF=0 -DCONFIG_TUNE_BUTTERAUGLI=0 -DENABLE_DOCS=0 -DENABLE_TESTS=0 -DENABLE_EXAMPLES=0 \
    -DENABLE_TOOLS=0 -DENABLE_APPS=0 -DENABLE_TESTDATA=0 -DENABLE_CCACHE=0 $CODEC > cmake.log && make -j"$JOBS" aom > make.log)
  O="$WORK/avif-$KIND"; mkdir -p "$O"; OBJS=""
  for s in alpha avif colr colrconvert diag exif gainmap io mem obu properties rawdata read reformat reformat_libsharpyuv \
           reformat_libyuv sampletransform scale stream utils write codec_aom; do
    "$EMCC" $FLAGS $DEF -I"$AVIF/include" -I"$AVIF/third_party/libyuv/include" -I"$B" -I"$AOM" -c "$AVIF/src/$s.c" -o "$O/$s.o"; OBJS="$OBJS $O/$s.o"
  done
  for s in scale scale_common scale_any row_common planar_functions; do
    "$EMCC" $FLAGS -I"$AVIF/third_party/libyuv/include" -c "$AVIF/third_party/libyuv/source/$s.c" -o "$O/yuv_$s.o"; OBJS="$OBJS $O/yuv_$s.o"
  done
  "$EMCC" $FLAGS $DEF -I"$AVIF/include" -c "$here/hmp-avif.c" -o "$O/hmp-avif.o"
  "$EMCC" $FLAGS -o "$here/avif_$KIND.wasm" "$O/hmp-avif.o" $OBJS "$B/libaom.a" --no-entry -sSTANDALONE_WASM=1 -sALLOW_MEMORY_GROWTH=1 \
    -sINITIAL_MEMORY=16MB -sMAXIMUM_MEMORY=4GB -sSTACK_SIZE=1MB -sFILESYSTEM=0 -sERROR_ON_UNDEFINED_SYMBOLS=1 \
    -sEXPORTED_FUNCTIONS=_hmp_malloc,_hmp_free,_hmp_last_error,_hmp_version,$EXPORTS
done
ls -l "$here"/avif_enc.wasm "$here"/avif_dec.wasm
