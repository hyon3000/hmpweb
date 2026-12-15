#!/bin/sh
set -eu
cd "$(dirname "$0")"
CC=${CC:-clang}
for mode in scalar simd; do
 flags=''; [ "$mode" = scalar ] || flags='-msimd128'
 "$CC" --target=wasm32 -O3 -fno-strict-aliasing -nostdlib $flags -Wl,--no-entry -Wl,--export-memory -Wl,--initial-memory=524288 -Wl,--max-memory=524288 -Wl,--strip-all hotloops.c -o "hotloops-$mode.wasm"
done
