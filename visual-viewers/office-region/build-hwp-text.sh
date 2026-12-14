#!/bin/sh
set -eu
cd "$(dirname "$0")"
for mode in scalar simd; do
 flags=''; [ "$mode" = scalar ] || flags='-msimd128'
 "${CC:-clang}" --target=wasm32 -O3 -nostdlib $flags -Wl,--no-entry -Wl,--export-memory -Wl,--initial-memory=524288 -Wl,--max-memory=524288 -Wl,--strip-all hwp-text-kernel.c -o "hwp-text-$mode.wasm"
done
