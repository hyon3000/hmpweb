#!/bin/sh
# Builds lcms2.wasm: Little CMS 2.16 (MIT, https://github.com/mm2/Little-CMS) + hmp-lcms2.c, with Emscripten.
# Source: https://github.com/mm2/Little-CMS/releases/download/lcms2.16/lcms2-2.16.tar.gz
#         sha256 d873d34ad8b9b4cea010631f1a6228d2087475e4dc5e763eb81acc23d9d45a51
# Usage:  LCMS=/path/to/lcms2-2.16 [EMCC=emcc] sh build.sh     (built with Emscripten 6.0.12)
# Output: lcms2.wasm next to this script (standalone: no JavaScript glue; lcms2.mjs instantiates it).
set -e
here=$(cd "$(dirname "$0")" && pwd)
: "${LCMS:?set LCMS to the unpacked lcms2-2.16 folder}"
EMCC=${EMCC:-emcc}
F=_hmp_init,_hmp_malloc,_hmp_free,_hmp_open,_hmp_srgb,_hmp_lab,_hmp_gray_srgb,_hmp_rgb,_hmp_close,_hmp_space,_hmp_pcs,_hmp_class,_hmp_is_matrix_shaper,_hmp_supports_intent,_hmp_desc,_hmp_set_desc,_hmp_set_version,_hmp_save,_hmp_white,_hmp_fmt,_hmp_transform,_hmp_proof,_hmp_alarm,_hmp_run,_hmp_free_transform
"$EMCC" -Oz -flto -DCMS_NO_PTHREADS=1 -DNDEBUG -I"$LCMS/include" -I"$LCMS/src" "$LCMS"/src/*.c "$here/hmp-lcms2.c" \
  -sSTANDALONE_WASM=1 --no-entry -sFILESYSTEM=0 -sMALLOC=emmalloc -sALLOW_MEMORY_GROWTH=1 -sINITIAL_MEMORY=4MB -sMAXIMUM_MEMORY=1GB \
  -sSTACK_SIZE=256KB -sERROR_ON_UNDEFINED_SYMBOLS=1 -sEXPORTED_FUNCTIONS="$F" -o "$here/lcms2.wasm"
ls -l "$here/lcms2.wasm"
