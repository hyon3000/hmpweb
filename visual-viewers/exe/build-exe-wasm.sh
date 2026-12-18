#!/bin/bash
# Builds hmp-dis-x86.wasm and hmp-dis-risc.wasm from Capstone 5.0.6 (BSD-3-Clause, fetched here) with emsdk.
# Usage: EMSDK=~/build/emsdk ./build-exe-wasm.sh   (needs python3>=3.10 as python3, cmake, curl)
set -e
cd "$(dirname "$0")"; HERE=$PWD; W=${WORK:-$(mktemp -d)}; cd $W
export PATH=$EMSDK/upstream/emscripten:$EMSDK/upstream/bin:$EMSDK/node/24.19.0_64bit/bin:$PATH
[ -d capstone-5.0.6 ] || { curl -sL -o cs.tgz https://github.com/capstone-engine/capstone/archive/refs/tags/5.0.6.tar.gz; tar xzf cs.tgz; }
build() { # name archflags...
  name=$1; shift; rm -rf b-$name; mkdir b-$name; (cd b-$name
  emcmake cmake ../capstone-5.0.6 -DCMAKE_BUILD_TYPE=MinSizeRel -DCAPSTONE_ARCHITECTURE_DEFAULT=OFF -DCAPSTONE_BUILD_TESTS=OFF -DCAPSTONE_BUILD_CSTOOL=OFF -DCAPSTONE_INSTALL=OFF -DBUILD_SHARED_LIBS=OFF "$@" -DCMAKE_C_FLAGS="-Oz" >/dev/null
  emmake make -j3 >/dev/null)
  emcc -Oz -I capstone-5.0.6/include $HERE/hmp-dis.c b-$name/libcapstone.a -o $HERE/hmp-dis-$name.wasm --no-entry -sSTANDALONE_WASM=1 -sALLOW_MEMORY_GROWTH=1 -sINITIAL_MEMORY=4194304 -sEXPORTED_FUNCTIONS=_hmp_alloc,_hmp_free,_hmp_open,_hmp_close,_hmp_disasm,_hmp_count -sERROR_ON_UNDEFINED_SYMBOLS=0 -sSTACK_SIZE=262144
}
build x86 -DCAPSTONE_X86_SUPPORT=ON
build risc -DCAPSTONE_ARM_SUPPORT=ON -DCAPSTONE_ARM64_SUPPORT=ON -DCAPSTONE_MIPS_SUPPORT=ON -DCAPSTONE_PPC_SUPPORT=ON -DCAPSTONE_RISCV_SUPPORT=ON
